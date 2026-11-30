/**
 * @file src/core/requestContext.js
 * @description AsyncLocalStorage 기반 요청 단위 추적 컨텍스트 및 correlationId 전파 모듈
 * - 🧵 [비동기 컨텍스트 전파] HTTP 요청 진입부터 라우터·스토리지·감사로그·이벤트버스까지 correlationId 자동 전달
 * - 🛡️ [입력 헤더 위생 가드] 외부 X-Correlation-Id 헤더는 영숫자/하이픈/언더바(4~64자) 규격만 수용해 CRLF·로그 인젝션 차단
 */

import crypto from 'crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

const requestStorage = new AsyncLocalStorage();
const SAFE_CORRELATION_REGEX = /^[a-zA-Z0-9_-]{4,64}$/;

/**
 * 외부 전달 correlationId를 검증하거나 안전한 신규 ID를 발급합니다.
 * @param {string|string[]|undefined} rawId - 요청 헤더 등에서 추출한 원본 ID
 * @returns {string} 검증 또는 신규 생성된 correlationId
 */
export function sanitizeCorrelationId(rawId) {
  const candidate = Array.isArray(rawId) ? rawId[0] : rawId;
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (SAFE_CORRELATION_REGEX.test(trimmed)) {
      return trimmed;
    }
  }
  return `req_${crypto.randomBytes(6).toString('hex')}`;
}

/**
 * 요청 컨텍스트 스코프 내에서 콜백을 실행합니다.
 * @template T
 * @param {Object} [initialContext={}] - 초기 컨텍스트 정보
 * @param {string|string[]} [initialContext.correlationId] - 상관관계 ID
 * @param {string} [initialContext.method] - HTTP 메서드
 * @param {string} [initialContext.path] - 요청 경로
 * @param {string} [initialContext.ip] - 클라이언트 IP
 * @param {() => T} fn - 컨텍스트 내부에서 실행할 함수
 * @returns {T} 콜백 반환값
 */
export function runWithRequestContext(initialContext = {}, fn) {
  const correlationId = sanitizeCorrelationId(initialContext.correlationId);
  const store = {
    correlationId,
    method: initialContext.method || '',
    path: initialContext.path || '',
    ip: initialContext.ip || '',
    user: initialContext.user || '',
    startedAtNs: process.hrtime.bigint()
  };
  return requestStorage.run(store, fn);
}

/**
 * 현재 비동기 실행 흐름에 바인딩된 요청 컨텍스트를 반환합니다.
 * @returns {{ correlationId: string, method: string, path: string, ip: string, user: string, startedAtNs: bigint } | null}
 */
export function getRequestContext() {
  return requestStorage.getStore() || null;
}

/**
 * 현재 요청의 correlationId를 반환합니다. (컨텍스트 외부일 경우 null)
 * @returns {string|null} 현재 correlationId
 */
export function getCorrelationId() {
  return requestStorage.getStore()?.correlationId || null;
}

/**
 * 현재 요청 컨텍스트에 사용자 정보 등 부가 메타데이터를 보강합니다.
 * @param {Record<string, any>} [partial={}] - 병합할 컨텍스트 메타 필드
 * @returns {void}
 */
export function setRequestContextMeta(partial = {}) {
  const store = requestStorage.getStore();
  if (!store || !partial || typeof partial !== 'object') return;
  if (typeof partial.user === 'string' && partial.user) {
    store.user = partial.user;
  }
  if (typeof partial.path === 'string' && partial.path) {
    store.path = partial.path;
  }
}