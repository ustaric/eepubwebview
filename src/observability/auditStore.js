/**
 * @file src/observability/auditStore.js
 * @description 서버 접근·보안 감사 로그 링버퍼(RAM 30건), KST 일별 JSONL 저장소 및 아카이브 관리 모듈
 * - 🇰🇷 [한국 표준시(KST) 통일] core/timeUtils.js getKstDateParts 기반 일자·시각 및 로그 경로 생성
 * - 📁 [절대·격리 경로] core/fsUtils.js resolveDataPath('logs') 연동으로 테스트 격리 및 경로 일관성 보장
 * - 🛡️ [선별 영구 저장] status >= 400(실패·차단)만 디스크 .jsonl에 기록해 정상 트래픽 디스크 낭비 차단
 * - 🔗 [상관관계 추적] 요청별 correlationId를 로그 엔트리에 자동 첨부
 */

import fs from 'fs';
import path from 'path';
import { resolveDataPath, ensureDir } from '../core/fsUtils.js';
import { getKstDateParts } from '../core/timeUtils.js';
import { maskSensitiveLog, validateSafePath } from '../securityGuard.js';
import { eventBus } from '../core/eventBus.js';
import { getCorrelationId } from '../core/requestContext.js';

const MAX_LOGS_LIMIT = 30;

/** @type {Array<Object>} */
const accessLogBuffer = [];
let lastApiKeyUsage = null;
let unsubscribeAuditBus = null;

/**
 * User-Agent 헤더를 분석하여 한눈에 알아보기 쉬운 기기/브라우저 명칭으로 압축 정규화합니다.
 * @param {string} [ua=''] - User-Agent 문자열
 * @returns {string} 정규화된 기기/브라우저 라벨
 */
export function parseDeviceLabel(ua = '') {
  if (!ua || typeof ua !== 'string') return 'Direct API / curl';

  const lower = ua.toLowerCase();

  let os = 'Device';
  if (lower.includes('win')) os = 'Windows';
  else if (lower.includes('android')) os = 'Android';
  else if (lower.includes('iphone')) os = 'iPhone';
  else if (lower.includes('ipad')) os = 'iPad';
  else if (lower.includes('mac')) os = 'Mac';
  else if (lower.includes('linux')) os = 'Linux';

  let browser = 'Web';
  if (lower.includes('samsungbrowser')) browser = 'Samsung Internet';
  else if (lower.includes('whale')) browser = 'Naver Whale';
  else if (lower.includes('edg')) browser = 'Edge';
  else if (lower.includes('chrome') && !lower.includes('chromium')) browser = 'Chrome';
  else if (lower.includes('safari') && !lower.includes('chrome')) browser = 'Safari';
  else if (lower.includes('firefox')) browser = 'Firefox';
  else if (lower.includes('curl')) return 'Terminal (curl)';

  return `${os} (${browser})`;
}

/**
 * 📁 KST 년/월/일 계층형 로그 디렉터리에 1줄(JSONL) 안전 추가
 * @param {Object} entry - 감사 로그 엔트리
 * @returns {void}
 */
function appendLogToDailyFile(entry) {
  try {
    const { year, month, day } = getKstDateParts();
    const targetDir = path.join(resolveDataPath('logs'), year, month, day);
    ensureDir(targetDir);

    const logFileName = `audit-${entry.date}.jsonl`;
    const targetFile = path.join(targetDir, logFileName);
    fs.appendFileSync(targetFile, JSON.stringify(entry) + '\n', 'utf-8');
  } catch (err) {
    console.warn('⚠️ [AuditStore:DiskWriteWarn] 일자별 로그 파일 저장 실패:', err.message);
  }
}

/**
 * 입력 파라미터를 마스킹·정규화된 감사 로그 엔트리 객체로 생성합니다.
 * @param {Object} params - 감사 로그 원시 입력값
 * @returns {Object} 정규화된 AccessLogEntry
 */
export function buildAccessLogEntry({
  ip,
  userAgent = '',
  action,
  target = '-',
  status = 200,
  user = '-',
  method = '',
  deviceId = '',
  deviceName = '',
  origin = '',
  authState = '',
  correlationId = null
} = {}) {
  const { timeStr, dateStr } = getKstDateParts();
  const sanitizedAction = maskSensitiveLog(action || '요청');
  const sanitizedTarget = maskSensitiveLog(target || '-');
  const statusCode = Number(status) || 200;
  const resolvedCid = correlationId !== undefined && correlationId !== null
    ? correlationId
    : getCorrelationId();

  return {
    id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
    timestamp: timeStr,
    date: dateStr,
    ip: ip || '127.0.0.1',
    device: parseDeviceLabel(userAgent),
    user: user || '-',
    action: sanitizedAction,
    target: sanitizedTarget,
    status: statusCode,
    ...(resolvedCid ? { correlationId: resolvedCid } : {}),
    ...(method ? { method: maskSensitiveLog(String(method).toUpperCase()) } : {}),
    ...(deviceId ? { deviceId: maskSensitiveLog(String(deviceId)) } : {}),
    ...(deviceName ? { deviceName: maskSensitiveLog(String(deviceName)) } : {}),
    ...(origin ? { origin: maskSensitiveLog(String(origin)) } : {}),
    ...(authState ? { authState: maskSensitiveLog(String(authState)) } : {})
  };
}

/**
 * 정규화된 로그 엔트리를 RAM 링버퍼에 저장하고 status >= 400이면 일별 JSONL 디스크에 영구 기록합니다.
 * @param {Object} entry - buildAccessLogEntry로 생성된 감사 로그 엔트리
 * @returns {void}
 */
export function persistAccessLogEntry(entry) {
  if (!entry) return;
  if (accessLogBuffer.length >= MAX_LOGS_LIMIT) {
    accessLogBuffer.shift();
  }
  accessLogBuffer.push(entry);

  if (Number(entry.status) >= 400) {
    appendLogToDailyFile(entry);
  }
}

/**
 * eventBus의 'audit.access' 이벤트를 구독해 동기식으로 로그 저장을 처리합니다.
 * @returns {() => void} 구독 해제 함수
 */
export function initAuditStoreSubscription() {
  if (unsubscribeAuditBus) {
    unsubscribeAuditBus();
  }
  unsubscribeAuditBus = eventBus.subscribe(
    'audit.access',
    (event) => {
      const entry = event?.metadata?.entry;
      if (entry) {
        persistAccessLogEntry(entry);
      }
    },
    { name: 'auditStore' }
  );
  return unsubscribeAuditBus;
}

// 기본 구독 즉시 활성화
initAuditStoreSubscription();

export const auditStore = {
  /**
   * 🔑 유효한 API 키로 인증에 성공한 최근 요청 정보를 기록합니다. (KST)
   * @param {Object} params - 접속 정보
   * @returns {void}
   */
  recordApiKeyUsage({ ip, userAgent = '', path: reqPath = '', method = 'GET', userMemo = '' }) {
    const { timeStr, dateStr, fullTime } = getKstDateParts();

    lastApiKeyUsage = {
      timestamp: timeStr,
      date: dateStr,
      fullTime,
      ip: ip || '127.0.0.1',
      device: parseDeviceLabel(userAgent),
      path: reqPath || '/api/storage/...',
      method: method || 'GET',
      userMemo: userMemo || '일반 사용자'
    };
  },

  /**
   * 🔑 가장 최근에 API 키를 사용해 접속한 기기 정보를 반환합니다.
   * @returns {Object|null} 최근 API 키 사용 정보
   */
  getLastApiKeyUsage() {
    return lastApiKeyUsage;
  },

  /**
   * 최근 보관된 로그 목록을 최신순(역순)으로 반환합니다.
   * @returns {Array<Object>} 최근 감사 로그 목록
   */
  getRecentLogs() {
    return [...accessLogBuffer].reverse();
  },

  /**
   * 📁 data/logs/ 내에 저장된 모든 일자별 침입/장애 로그 파일 목록을 반환합니다.
   * @returns {Array<{ date: string, fileName: string, relativePath: string, sizeBytes: number, sizeKb: string, linesCount: number }>}
   */
  getLogFilesList() {
    const logsDir = resolveDataPath('logs');
    if (!fs.existsSync(logsDir)) return [];

    const results = [];

    function scanDirRecursively(currentDir) {
      try {
        const entries = fs.readdirSync(currentDir, { withFileTypes: true });
        for (const entry of entries) {
          const fullPath = path.join(currentDir, entry.name);
          if (entry.isDirectory()) {
            scanDirRecursively(fullPath);
          } else if (entry.isFile() && entry.name.startsWith('audit-') && (entry.name.endsWith('.jsonl') || entry.name.endsWith('.json'))) {
            try {
              const stat = fs.statSync(fullPath);
              const relPath = path.relative(logsDir, fullPath).replace(/\\/g, '/');
              const dateMatch = entry.name.match(/audit-(\d{4}-\d{2}-\d{2})/);
              const dateStr = dateMatch ? dateMatch[1] : entry.name;

              const content = fs.readFileSync(fullPath, 'utf-8');
              const linesCount = content.trim().split('\n').filter(Boolean).length;

              results.push({
                date: dateStr,
                fileName: entry.name,
                relativePath: relPath,
                sizeBytes: stat.size,
                sizeKb: (stat.size / 1024).toFixed(1) + ' KB',
                linesCount
              });
            } catch (_) {}
          }
        }
      } catch (_) {}
    }

    scanDirRecursively(logsDir);
    results.sort((a, b) => b.date.localeCompare(a.date));
    return results;
  },

  /**
   * 📥 지정 상대 경로의 .jsonl 로그 파일을 파싱하여 포맷팅된 JSON 배열 문자열로 반환합니다.
   * @param {string} relativePath - logs 디렉터리 기준 상대 경로
   * @returns {string|null} 포맷팅된 JSON 문자열 또는 null
   */
  getFormattedLogContent(relativePath) {
    const logsDir = resolveDataPath('logs');
    if (!relativePath || !fs.existsSync(logsDir)) return null;

    const pathCheck = validateSafePath(logsDir, relativePath);
    if (!pathCheck.safe || !pathCheck.realPath || !fs.existsSync(pathCheck.realPath)) {
      return null;
    }

    try {
      if (!fs.statSync(pathCheck.realPath).isFile()) {
        return null;
      }
      const content = fs.readFileSync(pathCheck.realPath, 'utf-8');
      const lines = content.trim().split('\n').filter(Boolean);
      const parsedArray = lines.map((line) => {
        try {
          return JSON.parse(line);
        } catch (_) {
          return { raw: line };
        }
      });
      return JSON.stringify(parsedArray, null, 2);
    } catch (err) {
      console.warn('⚠️ [AuditStore] 로그 내용 파싱 실패:', err.message);
      return null;
    }
  },

  /**
   * 🗑️ 지정 상대 경로의 일자별 로그 파일을 삭제합니다.
   * @param {string} relativePath - logs 디렉터리 기준 상대 경로
   * @returns {boolean} 삭제 성공 여부
   */
  deleteLogFile(relativePath) {
    const logsDir = resolveDataPath('logs');
    if (!relativePath || !fs.existsSync(logsDir)) return false;

    const pathCheck = validateSafePath(logsDir, relativePath);
    if (!pathCheck.safe || !pathCheck.realPath || !fs.existsSync(pathCheck.realPath)) {
      return false;
    }

    try {
      if (!fs.statSync(pathCheck.realPath).isFile()) {
        return false;
      }
      fs.unlinkSync(pathCheck.realPath);
      console.log(`🗑️ [AuditStore] 일자별 로그 파일 삭제 완료: '${relativePath}'`);
      return true;
    } catch (_) {
      return false;
    }
  },

  /**
   * RAM 링버퍼 및 최근 API 키 사용 기록을 초기화합니다. (테스트 격리용)
   * @returns {void}
   */
  resetInMemoryLogs() {
    accessLogBuffer.length = 0;
    lastApiKeyUsage = null;
  }
};