/**
 * @file src/observability/selfTestRunner.js
 * @description 관리자 제어 센터용 격리 자식 프로세스 기반 서버 자가진단(Milestone 계약 테스트) 실행기 및 TAP 파서
 * - 🛡️ [실운영 완전 격리] child_process.spawn으로 별도 node --test --test-reporter=tap 프로세스를 구동해 운영 DATA_DIR/메모리 무침범
 * - 🔐 [시크릿·환경변수 격리] 부모 서버의 .env 시크릿/설정 환경변수 및 NODE_TEST_CONTEXT를 자식 환경에서 제거해 오염·누출 차단
 * - 🔒 [화이트리스트 & 재귀 차단] 허용된 스위트 키만 실행, shell: false 고정, SELF_TEST_CHILD=1 가드로 재귀 Fork Bomb 차단
 * - 🚦 [단일 실행 락 & 타임아웃] 동시 중복 실행 시 409 반환, 45초 초과 시 강제 회수 및 512KB 출력 상한 적용
 * - 📊 [Node TAP 서브테스트 정밀 집계] 파일 단위 래퍼(# tests 1/# tests 4)에 가리지 않고 실제 서브테스트 pass/fail/skip 건수를 정확히 집계
 */

import { spawn } from 'node:child_process';
import fs from 'fs';
import path from 'path';
import { ROOT_DIR } from '../core/fsUtils.js';
import { eventBus } from '../core/eventBus.js';
import { readEnvFile } from '../envManager.js';

const MAX_OUTPUT_BYTES = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 45 * 1000;

const PROTECTED_RUNTIME_ENV_KEYS = new Set([
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'TMPDIR',
  'TEMP',
  'TMP',
  'SYSTEMROOT',
  'COMSPEC',
  'WINDIR',
  'APPDATA',
  'LOCALAPPDATA',
  'NODE_OPTIONS',
  'TERM'
]);

const SERVER_ENV_KEYS_TO_STRIP = [
  'NODE_TEST_CONTEXT',
  'DATA_DIR',
  'ENV_FILE_PATH',
  'PORT',
  'HOST',
  'TOKEN_FILE',
  'READER_URL',
  'ALLOWED_ORIGIN',
  'ADMIN_PASSWORD',
  'TOKEN_ENCRYPTION_KEY',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REDIRECT_URI',
  'STORAGE_MODE',
  'STORAGE_API_KEY',
  'ENABLE_ROOT_API_KEY',
  'ENFORCE_STORAGE_API_KEY',
  'ENABLE_CRASH_REPORTS',
  'SHARED_BOOKS_DIR',
  'DISCORD_WEBHOOK_URL',
  'DISCORD_ALERT_TYPES',
  'DISCORD_DAILY_DIGEST',
  'SERVER_ID'
];

const SUITE_DEFINITIONS = {
  all: {
    key: 'all',
    label: '전체 통합 자가진단 (M1 ~ M4)',
    files: [
      'tests/milestone1.contract.test.js',
      'tests/milestone2.contract.test.js',
      'tests/milestone3.contract.test.js',
      'tests/milestone4.contract.test.js'
    ]
  },
  milestone1: {
    key: 'milestone1',
    label: 'Milestone 1 (공용 코어 · 설정 · 세션)',
    files: ['tests/milestone1.contract.test.js']
  },
  milestone2: {
    key: 'milestone2',
    label: 'Milestone 2 (도메인 · 파사드 · 보안 가드)',
    files: ['tests/milestone2.contract.test.js']
  },
  milestone3: {
    key: 'milestone3',
    label: 'Milestone 3 (관제 코어 · 이벤트 · 알림)',
    files: ['tests/milestone3.contract.test.js']
  },
  milestone4: {
    key: 'milestone4',
    label: 'Milestone 4 (통합 관제 API · 자가진단)',
    files: ['tests/milestone4.contract.test.js']
  }
};

let activeRunPromise = null;
let lastRunResult = null;

/**
 * 테스트 자식 프로세스용 격리 환경변수 맵을 생성합니다.
 * - OS/Node 필수 런타임 변수는 보존하고, 실운영 서버의 .env 시크릿·설정 변수와 NODE_TEST_CONTEXT를 제거합니다.
 * @returns {NodeJS.ProcessEnv} 격리된 자식 프로세스 환경변수 객체
 */
function buildIsolatedChildEnv() {
  const childEnv = { ...process.env };

  for (const key of SERVER_ENV_KEYS_TO_STRIP) {
    delete childEnv[key];
  }

  try {
    const envMap = readEnvFile();
    if (envMap && typeof envMap === 'object') {
      for (const key of Object.keys(envMap)) {
        if (!PROTECTED_RUNTIME_ENV_KEYS.has(key)) {
          delete childEnv[key];
        }
      }
    }
  } catch (_) {
    // .env 조회 실패 시에도 정적 서버 키 제거 상태로 안전하게 진행
  }

  childEnv.SELF_TEST_CHILD = '1';
  childEnv.NO_COLOR = '1';
  return childEnv;
}

/**
 * Node.js `--test-reporter=tap` 출력 텍스트를 구조화된 테스트 결과 배열 및 요약으로 파싱합니다.
 * - 파일 단위 래퍼 요약(# tests 1 등) 대신 실제 실행된 서브테스트 항목의 통과/실패/스킵 합계를 우선 반영합니다.
 * @param {string} [tapText=''] - TAP 표준 출력 원문
 * @returns {{ total: number, pass: number, fail: number, skipped: number, durationMs: number|null, tests: Array<{ index: number, name: string, status: 'pass'|'fail'|'skip', durationMs: number|null, error: string|null }> }}
 */
export function parseTapOutput(tapText = '') {
  const lines = String(tapText || '').split(/\r?\n/);
  const items = [];
  let summaryTotal = null;
  let summaryPass = null;
  let summaryFail = null;
  let summarySkipped = null;
  let summaryDurationMs = null;

  let lastItem = null;
  let inYaml = false;
  let yamlErrorLines = [];
  let subtestFailsInCurrentFile = 0;
  let skippedFileWrappersCount = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (trimmed === '---') {
      inYaml = true;
      yamlErrorLines = [];
      continue;
    }

    if (inYaml) {
      if (trimmed === '...') {
        inYaml = false;
        if (lastItem && yamlErrorLines.length > 0 && !lastItem.error) {
          lastItem.error = yamlErrorLines.join(' ').slice(0, 300);
        }
        continue;
      }
      const durMatch = trimmed.match(/^duration_ms:\s*([\d.]+)/);
      if (durMatch && lastItem) {
        lastItem.durationMs = Number(Number(durMatch[1]).toFixed(2));
      }
      if (trimmed.startsWith('error:') || trimmed.startsWith('message:') || trimmed.startsWith('code:')) {
        yamlErrorLines.push(trimmed);
      }
      continue;
    }

    const fileHeaderMatch = trimmed.match(/^#\s*Subtest:\s*(tests[\\/].*\.test\.js)$/i);
    if (fileHeaderMatch && rawLine === trimmed) {
      subtestFailsInCurrentFile = 0;
      continue;
    }

    const totalMatch = trimmed.match(/^#\s*tests\s+(\d+)$/);
    if (totalMatch) { summaryTotal = Number(totalMatch[1]); continue; }

    const passMatch = trimmed.match(/^#\s*pass\s+(\d+)$/);
    if (passMatch) { summaryPass = Number(passMatch[1]); continue; }

    const failMatch = trimmed.match(/^#\s*fail\s+(\d+)$/);
    if (failMatch) { summaryFail = Number(failMatch[1]); continue; }

    const skipMatch = trimmed.match(/^#\s*skipped\s+(\d+)$/);
    if (skipMatch) { summarySkipped = Number(skipMatch[1]); continue; }

    const durSummaryMatch = trimmed.match(/^#\s*duration_ms\s+([\d.]+)$/);
    if (durSummaryMatch) { summaryDurationMs = Number(Number(durSummaryMatch[1]).toFixed(2)); continue; }

    const testMatch = trimmed.match(/^(ok|not ok)\s+(\d+)\s+-\s+(.+)$/);
    if (testMatch) {
      const isOk = testMatch[1] === 'ok';
      const idx = Number(testMatch[2]);
      let rawName = testMatch[3].trim();
      let status = isOk ? 'pass' : 'fail';

      if (/#\s*(SKIP|TODO)\b/i.test(rawName)) {
        status = 'skip';
        rawName = rawName.replace(/#\s*(SKIP|TODO).*$/i, '').trim();
      }

      // 다중 파일 실행 시 파일 단위 래퍼 행(tests/milestoneX.contract.test.js)은 하위 항목과 중복 집계를 방지하고,
      // 임포트 크래시 등 하위 실패가 0건인 파일 단위 실패만 보존합니다.
      const isFileWrapper = /^tests[\\/].*\.test\.js$/i.test(rawName);
      if (isFileWrapper) {
        const hasSubtestFail = subtestFailsInCurrentFile > 0;
        subtestFailsInCurrentFile = 0;
        if (status === 'pass' || hasSubtestFail) {
          skippedFileWrappersCount += 1;
          lastItem = null;
          continue;
        }
      } else if (status === 'fail') {
        subtestFailsInCurrentFile += 1;
      }

      const item = {
        index: idx,
        name: rawName,
        status,
        durationMs: null,
        error: null
      };
      items.push(item);
      lastItem = item;
    }
  }

  const countedPass = items.filter((t) => t.status === 'pass').length;
  const countedFail = items.filter((t) => t.status === 'fail').length;
  const countedSkip = items.filter((t) => t.status === 'skip').length;

  const useSubtestCounts =
    items.length > 0 &&
    (summaryTotal === null ||
      items.length > summaryTotal ||
      (skippedFileWrappersCount > 0 && items.length !== summaryTotal));

  return {
    total: useSubtestCounts ? items.length : (summaryTotal !== null ? summaryTotal : items.length),
    pass: useSubtestCounts ? countedPass : (summaryPass !== null ? summaryPass : countedPass),
    fail: useSubtestCounts ? countedFail : (summaryFail !== null ? summaryFail : countedFail),
    skipped: useSubtestCounts ? countedSkip : (summarySkipped !== null ? summarySkipped : countedSkip),
    durationMs: summaryDurationMs,
    tests: items
  };
}

/**
 * 선택 가능한 자가진단 스위트 목록과 실제 파일 존재 여부를 반환합니다.
 * @returns {Array<{ key: string, label: string, files: string[], availableCount: number }>}
 */
export function getAvailableSuites() {
  return Object.values(SUITE_DEFINITIONS).map((def) => {
    const existingFiles = def.files.filter((rel) => fs.existsSync(path.join(ROOT_DIR, rel)));
    return {
      key: def.key,
      label: def.label,
      files: existingFiles,
      availableCount: existingFiles.length
    };
  });
}

/**
 * 현재 자가진단 자식 프로세스가 실행 중인지 여부를 반환합니다.
 * @returns {boolean} 실행 중 여부
 */
export function isRunning() {
  return Boolean(activeRunPromise);
}

/**
 * 가장 최근 실행된 자가진단 결과 요약을 반환합니다.
 * @returns {Object|null} 최근 실행 결과 객체
 */
export function getLastResult() {
  return lastRunResult;
}

/**
 * 화이트리스트에 등록된 스위트를 독립 자식 프로세스(`node --test --test-reporter=tap`)로 실행합니다.
 * @param {{ suite?: string, timeoutMs?: number }} [options={}] - 실행 옵션
 * @returns {Promise<Object>} 구조화된 실행 결과
 */
export async function runSelfTest({ suite = 'all', timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (process.env.SELF_TEST_CHILD === '1') {
    return {
      ok: false,
      statusCode: 400,
      error: 'SELF_TEST_RECURSION_BLOCKED: 자가진단 자식 프로세스 내부에서 중첩 실행할 수 없습니다.'
    };
  }

  const cleanKey = typeof suite === 'string' ? suite.trim() : 'all';
  const def = Object.hasOwn(SUITE_DEFINITIONS, cleanKey) ? SUITE_DEFINITIONS[cleanKey] : null;
  if (!def) {
    return {
      ok: false,
      statusCode: 400,
      error: `INVALID_SUITE: 지원하지 않는 테스트 스위트입니다 (${cleanKey}).`
    };
  }

  if (activeRunPromise) {
    return {
      ok: false,
      statusCode: 409,
      running: true,
      error: '이미 서버 자가진단이 실행 중입니다. 완료 후 다시 시도해 주세요.'
    };
  }

  const targetFiles = def.files.filter((rel) => fs.existsSync(path.join(ROOT_DIR, rel)));
  if (targetFiles.length === 0) {
    return {
      ok: false,
      statusCode: 404,
      error: '실행 가능한 테스트 파일을 찾을 수 없습니다.'
    };
  }

  const startedAt = new Date().toISOString();
  const startNs = process.hrtime.bigint();
  const safeTimeout = Math.max(3000, Math.min(120000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
  const childEnv = buildIsolatedChildEnv();

  const runTask = new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ['--test', '--test-reporter=tap', ...targetFiles],
      {
        cwd: ROOT_DIR,
        shell: false,
        env: childEnv
      }
    );

    const stdoutChunks = [];
    const stderrChunks = [];
    let totalBytes = 0;
    let truncated = false;
    let timedOut = false;

    const killTimer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGTERM');
      } catch (_) {}
      const forceKill = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch (_) {}
      }, 2000);
      if (forceKill.unref) forceKill.unref();
    }, safeTimeout);

    const appendChunk = (targetArray, chunk) => {
      if (totalBytes >= MAX_OUTPUT_BYTES) {
        truncated = true;
        return;
      }
      const remaining = MAX_OUTPUT_BYTES - totalBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      targetArray.push(slice);
      totalBytes += slice.length;
      if (chunk.length > remaining) truncated = true;
    };

    child.stdout.on('data', (chunk) => appendChunk(stdoutChunks, chunk));
    child.stderr.on('data', (chunk) => appendChunk(stderrChunks, chunk));

    child.on('error', (err) => {
      clearTimeout(killTimer);
      const finishedAt = new Date().toISOString();
      const elapsedMs = Number((Number(process.hrtime.bigint() - startNs) / 1e6).toFixed(2));
      const result = {
        ok: false,
        statusCode: 500,
        suite: def.key,
        label: def.label,
        files: targetFiles,
        exitCode: -1,
        timedOut: false,
        total: 0,
        pass: 0,
        fail: 1,
        skipped: 0,
        durationMs: elapsedMs,
        startedAt,
        finishedAt,
        tests: [],
        rawOutput: err.message
      };
      lastRunResult = result;
      resolve(result);
    });

    child.on('close', (code) => {
      clearTimeout(killTimer);
      const finishedAt = new Date().toISOString();
      const elapsedMs = Number((Number(process.hrtime.bigint() - startNs) / 1e6).toFixed(2));
      const stdoutText = Buffer.concat(stdoutChunks).toString('utf-8');
      const stderrText = Buffer.concat(stderrChunks).toString('utf-8');
      const parsed = parseTapOutput(stdoutText);

      const ok = !timedOut && code === 0 && parsed.fail === 0 && parsed.total > 0;
      const combinedLog = (stdoutText + (stderrText ? `\n[stderr]\n${stderrText}` : '') + (truncated ? '\n... (truncated)' : '')).trim();

      const result = {
        ok,
        statusCode: 200,
        suite: def.key,
        label: def.label,
        files: targetFiles,
        exitCode: typeof code === 'number' ? code : -1,
        timedOut,
        total: parsed.total,
        pass: parsed.pass,
        fail: parsed.fail,
        skipped: parsed.skipped,
        durationMs: parsed.durationMs !== null ? parsed.durationMs : elapsedMs,
        startedAt,
        finishedAt,
        tests: parsed.tests,
        rawOutput: combinedLog.slice(0, 24000)
      };

      lastRunResult = result;
      eventBus.publish({
        eventType: 'admin.selftest.completed',
        source: 'admin',
        severity: ok ? 'info' : 'warning',
        metadata: {
          suite: def.key,
          ok,
          total: result.total,
          pass: result.pass,
          fail: result.fail,
          durationMs: result.durationMs
        }
      });
      resolve(result);
    });
  });

  activeRunPromise = runTask;
  try {
    return await runTask;
  } finally {
    if (activeRunPromise === runTask) {
      activeRunPromise = null;
    }
  }
}

export const selfTestRunner = {
  parseTapOutput,
  getAvailableSuites,
  isRunning,
  getLastResult,
  runSelfTest
};