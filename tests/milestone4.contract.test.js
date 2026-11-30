/**
 * @file tests/milestone4.contract.test.js
 * @description Milestone 4 통합 관제 API · 격리 자가진단 러너 · 관제 대시보드 위젯 UI 계약 테스트 스위트
 * - 🛡️ [실데이터·로그 격리] os.tmpdir() 임시 DATA_DIR/ENV_FILE_PATH 격리 + auditLogger 스파이로 운영 데이터 무침범 보장
 * - 🔁 [재귀 실행 양립] CLI 직접 실행 시 실물 스위트/409 락 검증, SELF_TEST_CHILD=1 내부 실행 시 재귀 차단(400) 계약 검증
 */

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-server-m4-'));
const TEST_ENV_PATH = path.join(TEST_DATA_DIR, '.env');

process.env.DATA_DIR = TEST_DATA_DIR;
process.env.ENV_FILE_PATH = TEST_ENV_PATH;

/** @type {Awaited<ReturnType<typeof loadTargetModules>>} */
let mods;
let origRecordAccessLog;
const recordedAuditLogs = [];

/**
 * 격리 경로 주입 후 Milestone 4 대상 모듈들을 동적 로드합니다.
 * @returns {Promise<Object>} 로드된 모듈 맵
 */
async function loadTargetModules() {
  const envManager = await import('../src/envManager.js');
  const eventBusMod = await import('../src/core/eventBus.js');
  const apiMetricsMod = await import('../src/observability/apiMetrics.js');
  const selfTestRunnerMod = await import('../src/observability/selfTestRunner.js');
  const auditLoggerMod = await import('../src/auditLogger.js');
  const adminSession = await import('../src/core/adminSession.js');
  const adminController = await import('../src/adminController.js');
  const adminDashboardTab = await import('../src/views/adminDashboardTab.js');
  const adminObservabilityWidgets = await import('../src/views/adminObservabilityWidgets.js');
  const adminViews = await import('../src/adminViews.js');

  return {
    envManager,
    eventBus: eventBusMod.eventBus,
    apiMetrics: apiMetricsMod.apiMetrics,
    selfTestRunner: selfTestRunnerMod.selfTestRunner,
    auditLogger: auditLoggerMod.auditLogger,
    adminSession,
    adminController,
    adminDashboardTab,
    adminObservabilityWidgets,
    adminViews
  };
}

/**
 * 테스트용 HTTP 요청 전송 헬퍼 (413 조기 소켓 종료 시 응답 우선 회수)
 * @param {number} port - 서버 포트
 * @param {string} reqPath - 요청 경로
 * @param {{ method?: string, headers?: Record<string, string>, body?: string | Buffer }} [options={}] - 요청 옵션
 * @returns {Promise<{ status: number, headers: http.IncomingHttpHeaders, body: string }>}
 */
function requestHttp(port, reqPath, { method = 'GET', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        if (settled) return;
        settled = true;
        resolve({
          status: res.statusCode || 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf-8')
        });
      });
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    if (body) req.write(body);
    req.end();
  });
}

before(async () => {
  mods = await loadTargetModules();
  mods.envManager.ensureStorageDirectories();
  origRecordAccessLog = mods.auditLogger.recordAccessLog;
  mods.auditLogger.recordAccessLog = (entry) => {
    recordedAuditLogs.push(entry);
  };
});

after(() => {
  if (mods?.auditLogger && origRecordAccessLog) {
    mods.auditLogger.recordAccessLog = origRecordAccessLog;
  }
  try {
    mods?.apiMetrics?.resetApiMetrics();
    mods?.eventBus?.clearRecentEvents();
  } catch (_) {}
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

test('1. 아키텍처 경계 감사: 단방향 ESM 컴포넌트 및 대시보드 핀포인트 연결 검증', () => {
  const widgetSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'src/views/adminObservabilityWidgets.js'), 'utf-8');
  assert.equal(widgetSrc.includes('adminDashboardTab'), false, '위젯이 상위 대시보드 탭을 역참조해서는 안 됩니다.');
  assert.equal(widgetSrc.includes('adminViews'), false, '위젯이 adminViews를 역참조해서는 안 됩니다.');

  const dashboardSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'src/views/adminDashboardTab.js'), 'utf-8');
  assert.equal(dashboardSrc.includes("from './adminObservabilityWidgets.js'"), true);
  assert.equal(dashboardSrc.includes('renderObservabilityWidgetsSection()'), true);
  assert.equal(dashboardSrc.includes('gauge-cpu-val'), true);
  assert.equal(dashboardSrc.includes('modal-json-preview'), true);

  const routesSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'src/routes/admin/adminSystemRoutes.js'), 'utf-8');
  assert.equal(routesSrc.includes('/api/admin/metrics'), true);
  assert.equal(routesSrc.includes('/api/admin/events'), true);
  assert.equal(routesSrc.includes('/api/admin/self-test'), true);
});

test('2. selfTestRunner.parseTapOutput TAP 파싱 및 getAvailableSuites 스위트 목록 계약 검증', () => {
  const sampleTap = [
    'TAP version 13',
    '# Subtest: tests/milestone1.contract.test.js',
    'ok 1 - 1. 코어 유틸 통과',
    '  ---',
    '  duration_ms: 12.345',
    '  ...',
    'ok 2 - tests/milestone1.contract.test.js',
    'not ok 3 - 2. 의도된 실패 항목',
    '  ---',
    '  duration_ms: 5.6',
    '  error: AssertionError [ERR_ASSERTION]: expected 1 to equal 2',
    '  ...',
    'ok 4 - 3. 스킵 항목 # SKIP temporary skip',
    '1..4',
    '# tests 3',
    '# pass 1',
    '# fail 1',
    '# skipped 1',
    '# duration_ms 45.678'
  ].join('\n');

  const parsed = mods.selfTestRunner.parseTapOutput(sampleTap);
  assert.equal(parsed.total, 3);
  assert.equal(parsed.pass, 1);
  assert.equal(parsed.fail, 1);
  assert.equal(parsed.skipped, 1);
  assert.equal(parsed.durationMs, 45.68);
  assert.equal(parsed.tests.length, 3);
  assert.equal(parsed.tests[0].durationMs, 12.35);
  assert.equal(parsed.tests[1].status, 'fail');
  assert.ok(parsed.tests[1].error && parsed.tests[1].error.includes('AssertionError'));
  assert.equal(parsed.tests[2].status, 'skip');
  assert.equal(parsed.tests[2].name, '3. 스킵 항목');

  const suites = mods.selfTestRunner.getAvailableSuites();
  assert.ok(Array.isArray(suites) && suites.length >= 5);
  const m4 = suites.find((s) => s.key === 'milestone4');
  assert.ok(m4);
  assert.equal(m4.availableCount, 1);
});

test('3. selfTestRunner 재귀 실행(SELF_TEST_CHILD=1) 차단 및 잘못된 스위트 방어 검증', async () => {
  const prevChildFlag = process.env.SELF_TEST_CHILD;
  try {
    process.env.SELF_TEST_CHILD = '1';
    const blocked = await mods.selfTestRunner.runSelfTest({ suite: 'milestone1' });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.statusCode, 400);
    assert.ok(blocked.error.includes('SELF_TEST_RECURSION_BLOCKED'));
  } finally {
    if (prevChildFlag === undefined) {
      delete process.env.SELF_TEST_CHILD;
    } else {
      process.env.SELF_TEST_CHILD = prevChildFlag;
    }
  }

  if (process.env.SELF_TEST_CHILD !== '1') {
    const invalid = await mods.selfTestRunner.runSelfTest({ suite: 'unknown_suite_xyz' });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.statusCode, 400);
    assert.ok(invalid.error.includes('INVALID_SUITE'));
  }
});

test('4. 관제 위젯 및 대시보드 탭 SSR 렌더링, XSS 이스케이프 및 인라인 스크립트 안전성 검증', () => {
  mods.apiMetrics.resetApiMetrics();
  mods.eventBus.clearRecentEvents();

  mods.apiMetrics.recordApiRequest({
    method: 'GET',
    pathname: '/api/probe/<script>alert("xss")</script>',
    status: 500,
    durationMs: 2450,
    correlationId: 'cid_xss_probe'
  });

  mods.eventBus.publish({
    eventType: 'security.probe',
    source: 'guard',
    severity: 'high',
    correlationId: 'cid_<img src=x onerror=alert(1)>',
    metadata: { payload: '</script><script>alert(2)</script>' }
  });

  mods.envManager.writeEnvFile({ STORAGE_MODE: 'true', ALLOWED_ORIGIN: 'https://reader.test' });
  const tabHtml = mods.adminDashboardTab.renderDashboardTab(
    { activeBooksCount: 3, archivedBooksCount: 1, totalDataSizeMb: '12.5 MB', lastCalculatedAt: '2026-01-01 12:00:00' },
    [],
    [],
    { ALLOWED_ORIGIN: 'https://reader.test' }
  );

  // 기존 대시보드 및 신규 위젯 핵심 ID/요소 보존 확인
  assert.equal(tabHtml.includes('id="gauge-cpu-val"'), true);
  assert.equal(tabHtml.includes('id="modal-json-preview"'), true);
  assert.equal(tabHtml.includes('id="obs-selftest-suite"'), true);
  assert.equal(tabHtml.includes('id="obs-selftest-run-btn"'), true);
  assert.equal(tabHtml.includes('id="obs-metrics-tbody"'), true);
  assert.equal(tabHtml.includes('id="obs-events-tbody"'), true);

  // 비이스케이프 XSS 및 인라인 </script> 조기 종료 문자열 부재 검증
  assert.equal(tabHtml.includes('<script>alert("xss")</script>'), false);
  assert.equal(tabHtml.includes('<script>alert(2)</script>'), false);
  assert.equal(tabHtml.includes('<img src=x onerror=alert(1)>'), false);
  assert.equal(tabHtml.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'), true);

  // 전체 adminViews 오케스트레이터 렌더링 무결성 확인
  const fullHtml = mods.adminViews.renderAdminSettingsHtml({
    headers: { host: '127.0.0.1:3001' }
  });
  assert.equal(fullHtml.includes('id="obs-selftest-card"'), true);
  assert.equal(fullHtml.includes('id="obs-metrics-card"'), true);
  assert.equal(fullHtml.includes('id="obs-events-card"'), true);
});

test('5. HTTP 계약 테스트: /api/admin/metrics, /api/admin/events, /api/admin/self-test 인증·필터·413·실행 검증', async () => {
  mods.envManager.writeEnvFile({
    ADMIN_PASSWORD: 'm4-admin-password',
    STORAGE_MODE: 'true'
  });

  mods.apiMetrics.resetApiMetrics();
  mods.eventBus.clearRecentEvents();

  mods.apiMetrics.recordApiRequest({
    method: 'POST',
    pathname: '/api/storage/books/slow_book',
    status: 200,
    durationMs: 2600,
    correlationId: 'cid_slow_1'
  });

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    const pathname = reqUrl.pathname;
    const endMetric = mods.apiMetrics.beginRequest({ method: req.method, pathname });
    let closedEarly = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        closedEarly = true;
        endMetric(res.statusCode || 499, { aborted: true });
      }
    });
    res.on('finish', () => {
      endMetric(res.statusCode || 200, { aborted: closedEarly });
    });

    try {
      const handled = await mods.adminController.handleAdminRoute(req, res, pathname, '127.0.0.1', 'node-test');
      if (!handled && !res.headersSent && !res.writableEnded) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Not Found' }));
      }
    } catch (err) {
      if (!res.headersSent && !res.writableEnded) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    // 1) 미인증 접근 모두 401 차단 확인
    assert.equal((await requestHttp(port, '/api/admin/metrics')).status, 401);
    assert.equal((await requestHttp(port, '/api/admin/events')).status, 401);
    assert.equal((await requestHttp(port, '/api/admin/self-test')).status, 401);
    assert.equal(
      (await requestHttp(port, '/api/admin/self-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ suite: 'milestone1' })
      })).status,
      401
    );

    const token = mods.adminSession.createAdminSession();
    const authHeaders = { Cookie: `admin_session=${token}` };

    // 2) GET /api/admin/metrics 구조 검증
    const metricsRes = await requestHttp(port, '/api/admin/metrics', { headers: authHeaders });
    assert.equal(metricsRes.status, 200);
    const metricsJson = JSON.parse(metricsRes.body);
    assert.equal(metricsJson.ok, true);
    assert.ok(metricsJson.api && Array.isArray(metricsJson.api.routes));
    assert.ok(metricsJson.infra && typeof metricsJson.infra.cpu === 'number');
    assert.ok(metricsJson.storage && typeof metricsJson.storage.activeBooksCount === 'number');

    // 3) GET /api/admin/events 필터링 검증
    const slowEventsRes = await requestHttp(
      port,
      '/api/admin/events?eventType=api.response.slow&severity=warning&correlationId=cid_slow_1',
      { headers: authHeaders }
    );
    assert.equal(slowEventsRes.status, 200);
    const slowEventsJson = JSON.parse(slowEventsRes.body);
    assert.equal(slowEventsJson.ok, true);
    assert.equal(slowEventsJson.events.length, 1);
    assert.equal(slowEventsJson.events[0].eventType, 'api.response.slow');
    assert.equal(slowEventsJson.events[0].correlationId, 'cid_slow_1');

    // 4) GET /api/admin/self-test 및 잘못된 JSON / 16KB 초과 바디(413) 검증
    const selfTestGet = await requestHttp(port, '/api/admin/self-test', { headers: authHeaders });
    assert.equal(selfTestGet.status, 200);
    const selfTestGetJson = JSON.parse(selfTestGet.body);
    assert.equal(selfTestGetJson.ok, true);
    assert.equal(selfTestGetJson.running, false);
    assert.ok(Array.isArray(selfTestGetJson.suites));

    const badJsonRes = await requestHttp(port, '/api/admin/self-test', {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: '{invalid-json'
    });
    assert.equal(badJsonRes.status, 400);

    const oversizedBody = JSON.stringify({ suite: 'milestone1', pad: 'X'.repeat(17 * 1024) });
    const tooLargeRes = await requestHttp(port, '/api/admin/self-test', {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: oversizedBody
    });
    assert.equal(tooLargeRes.status, 413);

    // 5) POST /api/admin/self-test 실행 검증 (자식 프로세스 내부 vs CLI 직접 실행 분기)
    if (process.env.SELF_TEST_CHILD === '1') {
      const recursiveRes = await requestHttp(port, '/api/admin/self-test', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ suite: 'milestone1' })
      });
      assert.equal(recursiveRes.status, 400);
      const recursiveJson = JSON.parse(recursiveRes.body);
      assert.ok(recursiveJson.error.includes('SELF_TEST_RECURSION_BLOCKED'));
    } else {
      const invalidSuiteRes = await requestHttp(port, '/api/admin/self-test', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ suite: 'not_existing_suite' })
      });
      assert.equal(invalidSuiteRes.status, 400);

      const firstRunPromise = requestHttp(port, '/api/admin/self-test', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ suite: 'milestone1' })
      });

      await new Promise((r) => setTimeout(r, 25));

      const concurrentRes = await requestHttp(port, '/api/admin/self-test', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ suite: 'milestone1' })
      });
      assert.equal(concurrentRes.status, 409);
      const concurrentJson = JSON.parse(concurrentRes.body);
      assert.equal(concurrentJson.running, true);

      const firstRunRes = await firstRunPromise;
      assert.equal(firstRunRes.status, 200);
      const firstRunJson = JSON.parse(firstRunRes.body);
      assert.equal(firstRunJson.ok, true);
      assert.equal(firstRunJson.suite, 'milestone1');
      assert.equal(firstRunJson.fail, 0);
      assert.ok(firstRunJson.pass >= 8);

      const afterGet = await requestHttp(port, '/api/admin/self-test', { headers: authHeaders });
      const afterGetJson = JSON.parse(afterGet.body);
      assert.equal(afterGetJson.running, false);
      assert.equal(afterGetJson.lastResult.suite, 'milestone1');

      const completedEvents = mods.eventBus.getRecentEvents(10, { eventType: 'admin.selftest.completed' });
      assert.ok(completedEvents.length >= 1);
    }

    assert.ok(recordedAuditLogs.some((l) => l.status === 401));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});