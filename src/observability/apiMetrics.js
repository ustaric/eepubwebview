/**
 * @file src/observability/apiMetrics.js
 * @description API 엔드포인트별 요청량, 동시 요청 수, 오류율 및 응답 지연시간(Avg/P50/P95/P99) 수집 모듈
 * - 🎯 [카디널리티 폭발 방어] 동적 도서·기기·파일명 경로를 정규화하고 미매칭 404 경로는 '[UNMATCHED_404]'로 통합 집계
 * - ⏱️ [멱등 요청 종료 가드] finish 및 close 이벤트 양쪽에 1회성 end()를 결속해 클라이언트 조기 단절 시에도 activeInFlight 누수 차단
 * - 🐢 [느린 응답 감지] 임계치(기본 2000ms) 초과 시 'api.response.slow' 이벤트 발행
 */

import { eventBus } from '../core/eventBus.js';
import { getCorrelationId } from '../core/requestContext.js';

const MAX_ROUTE_KEYS = 100;
const MAX_LATENCY_SAMPLES = 200;
const DEFAULT_SLOW_THRESHOLD_MS = 2000;

const EXACT_ROUTES = new Set([
  '/',
  '/api/health',
  '/api/access-token',
  '/auth/google',
  '/auth/google/callback',
  '/api/auth/device/register',
  '/api/auth/otp/issue',
  '/api/auth/otp/verify',
  '/api/storage/snapshot',
  '/api/storage/devices',
  '/api/storage/remote-library',
  '/api/storage/remote-library/import',
  '/api/storage/remote-library/download',
  '/api/storage/admin/shared-folders',
  '/admin',
  '/settings',
  '/admin/login',
  '/admin/logout',
  '/admin/save',
  '/admin/fs-tree',
  '/admin/test-folder',
  '/admin/logs/download',
  '/admin/logs/delete',
  '/admin/crash-reports/clear',
  '/admin/users/create',
  '/admin/users/reissue',
  '/admin/users/update-quota',
  '/admin/users/update-max-devices',
  '/admin/users/delete',
  '/admin/users/devices/block',
  '/admin/users/devices/unblock',
  '/admin/users/devices/delete',
  '/admin/users/library',
  '/admin/users/library/delete-asset',
  '/admin/users/tombstones/delete',
  '/api/admin/system-stats',
  '/api/admin/discord-webhook',
  '/api/admin/metrics',
  '/api/admin/events',
  '/api/admin/self-test'
]);

const PREFIX_PATTERNS = [
  { test: (p) => p.startsWith('/api/storage/books/') && p.endsWith('/epub'), route: '/api/storage/books/:id/epub' },
  { test: (p) => p.startsWith('/api/storage/books/'), route: '/api/storage/books/:id' },
  { test: (p) => p.startsWith('/api/storage/archive/'), route: '/api/storage/archive/:id' },
  { test: (p) => p.startsWith('/api/storage/covers/'), route: '/api/storage/covers/:fileName' },
  { test: (p) => p.startsWith('/api/storage/settings/'), route: '/api/storage/settings/:fileName' },
  { test: (p) => p.startsWith('/api/storage/crash-reports/'), route: '/api/storage/crash-reports/:fileName' },
  { test: (p) => p.startsWith('/api/storage/devices/'), route: '/api/storage/devices/:id' },
  { test: (p) => p.startsWith('/admin/crash-reports/download/'), route: '/admin/crash-reports/download/:name' },
  { test: (p) => p.startsWith('/admin/crash-reports/delete/'), route: '/admin/crash-reports/delete/:name' }
];

let activeInFlight = 0;
let totalRequests = 0;
let total4xx = 0;
let total5xx = 0;
let totalDurationMs = 0;
const globalSamples = [];
const routeMetricsMap = new Map();

/**
 * 실제 요청 URL 경로를 카디널리티가 제한된 라우트 패턴 문자열로 정규화합니다.
 * @param {string} [pathname='/'] - 정규화할 요청 pathname
 * @param {number} [status=200] - 응답 HTTP 상태 코드
 * @returns {string} 정규화된 라우트 패턴
 */
export function normalizeRoutePattern(pathname = '/', status = 200) {
  const clean = typeof pathname === 'string' && pathname ? pathname : '/';
  if (EXACT_ROUTES.has(clean)) {
    return clean;
  }
  for (const entry of PREFIX_PATTERNS) {
    if (entry.test(clean)) {
      return entry.route;
    }
  }
  if (status === 404) {
    return '[UNMATCHED_404]';
  }
  if (routeMetricsMap.size >= MAX_ROUTE_KEYS) {
    return '[OVERFLOW_OTHER]';
  }
  return clean.slice(0, 120);
}

/**
 * 정렬된 분위수(P50/P95/P99) 지연시간(ms)을 계산합니다.
 * @param {number[]} samples - 최근 지연시간 샘플 배열
 * @param {number} percentile - 백분위수 (0 ~ 1)
 * @returns {number} 소수점 둘째 자리까지 반올림된 지연시간(ms)
 */
function calculatePercentile(samples, percentile) {
  if (!samples || samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * percentile) - 1));
  return Number(sorted[idx].toFixed(2));
}

/**
 * 샘플 링버퍼에 지연시간을 추가합니다.
 * @param {number[]} buffer - 대상 샘플 배열
 * @param {number} value - 추가할 지연시간(ms)
 * @returns {void}
 */
function pushSample(buffer, value) {
  if (buffer.length >= MAX_LATENCY_SAMPLES) {
    buffer.shift();
  }
  buffer.push(value);
}

/**
 * 단일 HTTP 요청의 완료 메트릭을 집계하고 관제 이벤트를 발행합니다.
 * @param {Object} params - 요청 완료 데이터
 * @param {string} [params.method='GET'] - HTTP 메서드
 * @param {string} [params.pathname='/'] - 요청 경로
 * @param {number} [params.status=200] - HTTP 응답 상태 코드
 * @param {number} [params.durationMs=0] - 처리 소요시간(ms)
 * @param {boolean} [params.aborted=false] - 응답 완료 전 연결 중단 여부
 * @param {string|null} [params.correlationId=null] - 상관관계 ID
 * @returns {void}
 */
export function recordApiRequest({
  method = 'GET',
  pathname = '/',
  status = 200,
  durationMs = 0,
  aborted = false,
  correlationId = null
} = {}) {
  const safeMethod = String(method || 'GET').toUpperCase();
  const safeStatus = Number(status) || 0;
  const safeDuration = Math.max(0, Number(durationMs) || 0);
  const routePattern = normalizeRoutePattern(pathname, safeStatus);
  const key = `${safeMethod} ${routePattern}`;

  totalRequests += 1;
  totalDurationMs += safeDuration;
  pushSample(globalSamples, safeDuration);

  if (safeStatus >= 400 && safeStatus < 500) total4xx += 1;
  else if (safeStatus >= 500) total5xx += 1;

  let stat = routeMetricsMap.get(key);
  if (!stat) {
    if (routeMetricsMap.size >= MAX_ROUTE_KEYS) {
      const overflowKey = `${safeMethod} [OVERFLOW_OTHER]`;
      stat = routeMetricsMap.get(overflowKey);
      if (!stat) {
        stat = {
          key: overflowKey,
          method: safeMethod,
          route: '[OVERFLOW_OTHER]',
          count: 0,
          error4xx: 0,
          error5xx: 0,
          abortedCount: 0,
          totalMs: 0,
          maxMs: 0,
          samples: []
        };
        routeMetricsMap.set(overflowKey, stat);
      }
    } else {
      stat = {
        key,
        method: safeMethod,
        route: routePattern,
        count: 0,
        error4xx: 0,
        error5xx: 0,
        abortedCount: 0,
        totalMs: 0,
        maxMs: 0,
        samples: []
      };
      routeMetricsMap.set(key, stat);
    }
  }

  stat.count += 1;
  stat.totalMs += safeDuration;
  if (safeDuration > stat.maxMs) stat.maxMs = safeDuration;
  if (safeStatus >= 400 && safeStatus < 500) stat.error4xx += 1;
  else if (safeStatus >= 500) stat.error5xx += 1;
  if (aborted) stat.abortedCount += 1;
  pushSample(stat.samples, safeDuration);

  const cid = correlationId || getCorrelationId();
  const severity = safeStatus >= 500 ? 'high' : (safeStatus >= 400 ? 'warning' : 'info');

  eventBus.publish({
    eventType: 'api.request.completed',
    source: 'api',
    severity,
    correlationId: cid,
    metadata: {
      method: safeMethod,
      route: routePattern,
      status: safeStatus,
      durationMs: Number(safeDuration.toFixed(2)),
      aborted
    }
  });

  if (safeDuration >= DEFAULT_SLOW_THRESHOLD_MS) {
    eventBus.publish({
      eventType: 'api.response.slow',
      source: 'api',
      severity: 'warning',
      correlationId: cid,
      metadata: {
        method: safeMethod,
        route: routePattern,
        status: safeStatus,
        durationMs: Number(safeDuration.toFixed(2)),
        thresholdMs: DEFAULT_SLOW_THRESHOLD_MS
      }
    });
  }
}

/**
 * 요청 시작 시 호출되어 동시 실행 수를 추적하고, 1회만 실행되는 멱등 종료 콜백을 반환합니다.
 * @param {{ method?: string, pathname?: string, correlationId?: string|null }} [meta={}] - 요청 메타데이터
 * @returns {(statusCode: number, opts?: { aborted?: boolean }) => void} 멱등 요청 종료 함수
 */
export function beginRequest(meta = {}) {
  activeInFlight += 1;
  const startedAtNs = process.hrtime.bigint();
  const correlationId = meta.correlationId || getCorrelationId();
  let ended = false;

  return (statusCode, { aborted = false } = {}) => {
    if (ended) return;
    ended = true;
    activeInFlight = Math.max(0, activeInFlight - 1);
    const elapsedNs = process.hrtime.bigint() - startedAtNs;
    const durationMs = Number(elapsedNs) / 1e6;

    recordApiRequest({
      method: meta.method || 'GET',
      pathname: meta.pathname || '/',
      status: statusCode,
      durationMs,
      aborted,
      correlationId
    });
  };
}

/**
 * 전체 및 엔드포인트별 API 성능 메트릭 스냅샷을 반환합니다.
 * @returns {{ activeInFlight: number, totalRequests: number, error4xx: number, error5xx: number, errorRatePercent: number, avgMs: number, p50Ms: number, p95Ms: number, p99Ms: number, routes: Array<Object> }}
 */
export function getMetricsSnapshot() {
  const routes = Array.from(routeMetricsMap.values())
    .map((stat) => ({
      key: stat.key,
      method: stat.method,
      route: stat.route,
      count: stat.count,
      error4xx: stat.error4xx,
      error5xx: stat.error5xx,
      abortedCount: stat.abortedCount,
      avgMs: stat.count > 0 ? Number((stat.totalMs / stat.count).toFixed(2)) : 0,
      maxMs: Number(stat.maxMs.toFixed(2)),
      p50Ms: calculatePercentile(stat.samples, 0.5),
      p95Ms: calculatePercentile(stat.samples, 0.95),
      p99Ms: calculatePercentile(stat.samples, 0.99)
    }))
    .sort((a, b) => b.count - a.count);

  const totalErrors = total4xx + total5xx;
  return {
    activeInFlight,
    totalRequests,
    error4xx: total4xx,
    error5xx: total5xx,
    errorRatePercent: totalRequests > 0 ? Number(((totalErrors / totalRequests) * 100).toFixed(2)) : 0,
    avgMs: totalRequests > 0 ? Number((totalDurationMs / totalRequests).toFixed(2)) : 0,
    p50Ms: calculatePercentile(globalSamples, 0.5),
    p95Ms: calculatePercentile(globalSamples, 0.95),
    p99Ms: calculatePercentile(globalSamples, 0.99),
    routes
  };
}

/**
 * 누적된 API 메트릭을 초기화합니다. (테스트 격리 및 수동 리셋용)
 * @returns {void}
 */
export function resetApiMetrics() {
  activeInFlight = 0;
  totalRequests = 0;
  total4xx = 0;
  total5xx = 0;
  totalDurationMs = 0;
  globalSamples.length = 0;
  routeMetricsMap.clear();
}

export const apiMetrics = {
  normalizeRoutePattern,
  beginRequest,
  recordApiRequest,
  getMetricsSnapshot,
  resetApiMetrics
};