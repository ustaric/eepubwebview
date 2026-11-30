/**
 * @file src/core/eventBus.js
 * @description 중앙 집중형 경량 인프로세스 이벤트 발행/구독(Pub/Sub) 코어 모듈
 * - 📡 [표준 이벤트 규격] eventId, eventType, source, severity, timestamp, serverId, correlationId, userId, metadata 강제 정규화
 * - 🛡️ [구독자 장애 격리] 각 구독자 실행을 개별 try/catch 및 비동기 catch로 감싸 알림/통계 장애가 본 요청 흐름을 절대 깨뜨리지 않음
 * - 🧾 [최근 이벤트 타임라인 버퍼] 최대 100건 유한 링버퍼 유지로 관제 조회 지원 및 메모리 누수 방지
 */

import crypto from 'crypto';
import os from 'os';
import { getCorrelationId } from './requestContext.js';

const MAX_EVENT_HISTORY = 100;
const DEFAULT_SERVER_ID = process.env.SERVER_ID?.trim() || os.hostname() || 'refresh-server';

const ALLOWED_SEVERITIES = new Set(['info', 'warning', 'high', 'critical']);

/**
 * @typedef {Object} StandardEventEnvelope
 * @property {string} eventId - 이벤트 고유 식별자
 * @property {string} eventType - 이벤트 유형 (예: 'audit.access', 'api.request.completed', 'system.resource.threshold')
 * @property {string} source - 발행 출처 모듈 (예: 'http', 'auth', 'storage', 'infra', 'audit')
 * @property {'info'|'warning'|'high'|'critical'} severity - 위험 등급
 * @property {string} timestamp - ISO-8601 발생 시각
 * @property {string} serverId - 서버 식별자
 * @property {string|null} correlationId - 요청 추적 ID
 * @property {string|null} userId - 관련 사용자 식별자
 * @property {Record<string, any>} metadata - 부가 페이로드
 */

/** @type {Map<string, Array<{ id: string, pattern: string, name: string, filter: Function|null, handler: Function }>>} */
const subscriberRegistry = new Map();

/** @type {Array<StandardEventEnvelope>} */
const recentEventsBuffer = [];

/**
 * 이벤트 유형이 구독 패턴과 일치하는지 판별합니다.
 * @param {string} pattern - 구독 패턴 ('*', 'prefix.*', 또는 정확 일치 'audit.access')
 * @param {string} eventType - 실제 발행된 이벤트 유형
 * @returns {boolean} 매칭 여부
 */
function isPatternMatch(pattern, eventType) {
  if (!pattern || !eventType) return false;
  if (pattern === '*') return true;
  if (pattern === eventType) return true;
  if (pattern.endsWith('.*')) {
    const prefix = pattern.slice(0, -1);
    return eventType.startsWith(prefix);
  }
  return false;
}

/**
 * 입력 이벤트를 표준 규격 엔벨로프로 정규화합니다.
 * @param {Partial<StandardEventEnvelope>} rawEvent - 원본 이벤트 입력 객체
 * @returns {StandardEventEnvelope} 정규화된 표준 이벤트 객체
 */
function normalizeEvent(rawEvent = {}) {
  const severity = ALLOWED_SEVERITIES.has(rawEvent.severity) ? rawEvent.severity : 'info';
  return {
    eventId: rawEvent.eventId || `evt_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    eventType: String(rawEvent.eventType || 'system.unknown').trim(),
    source: String(rawEvent.source || 'core').trim(),
    severity,
    timestamp: rawEvent.timestamp || new Date().toISOString(),
    serverId: String(rawEvent.serverId || DEFAULT_SERVER_ID),
    correlationId: rawEvent.correlationId !== undefined ? rawEvent.correlationId : getCorrelationId(),
    userId: rawEvent.userId || null,
    metadata: rawEvent.metadata && typeof rawEvent.metadata === 'object' ? rawEvent.metadata : {}
  };
}

/**
 * 지정한 이벤트 패턴에 구독자 핸들러를 등록합니다.
 * @param {string} pattern - 구독할 이벤트 패턴 ('*', 'security.*', 'audit.access' 등)
 * @param {(event: StandardEventEnvelope) => (void|Promise<void>)} handler - 실행할 콜백 함수
 * @param {{ name?: string, filter?: ((event: StandardEventEnvelope) => boolean)|null }} [options={}] - 구독 옵션
 * @returns {() => void} 구독 해제 함수
 */
export function subscribe(pattern, handler, { name = 'anonymous', filter = null } = {}) {
  if (!pattern || typeof pattern !== 'string') {
    throw new TypeError('[EventBus] pattern string is required');
  }
  if (typeof handler !== 'function') {
    throw new TypeError('[EventBus] handler function is required');
  }

  const subId = `sub_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const list = subscriberRegistry.get(pattern) || [];
  list.push({
    id: subId,
    pattern,
    name,
    filter: typeof filter === 'function' ? filter : null,
    handler
  });
  subscriberRegistry.set(pattern, list);

  return () => {
    const current = subscriberRegistry.get(pattern);
    if (!current) return;
    const next = current.filter((item) => item.id !== subId);
    if (next.length === 0) {
      subscriberRegistry.delete(pattern);
    } else {
      subscriberRegistry.set(pattern, next);
    }
  };
}

/**
 * 표준 이벤트를 발행하고 일치하는 모든 구독자에게 장애 격리 상태로 전파합니다.
 * @param {Partial<StandardEventEnvelope>} rawEvent - 발행할 이벤트 객체
 * @returns {StandardEventEnvelope} 정규화되어 전파된 이벤트 객체
 */
export function publish(rawEvent) {
  const event = normalizeEvent(rawEvent);

  if (recentEventsBuffer.length >= MAX_EVENT_HISTORY) {
    recentEventsBuffer.shift();
  }
  recentEventsBuffer.push(event);

  for (const [pattern, subscribers] of subscriberRegistry.entries()) {
    if (!isPatternMatch(pattern, event.eventType)) continue;

    for (const sub of [...subscribers]) {
      try {
        if (sub.filter && !sub.filter(event)) continue;
        const result = sub.handler(event);
        if (result && typeof result.then === 'function') {
          result.catch((asyncErr) => {
            console.warn(`⚠️ [EventBus:AsyncSubscriberError] (${sub.name} @ ${event.eventType}):`, asyncErr?.message || asyncErr);
          });
        }
      } catch (syncErr) {
        console.warn(`⚠️ [EventBus:SubscriberError] (${sub.name} @ ${event.eventType}):`, syncErr?.message || syncErr);
      }
    }
  }

  return event;
}

/**
 * 최근 발행된 이벤트 타임라인을 최신순으로 조회합니다.
 * @param {number} [limit=50] - 최대 조회 건수
 * @param {{ eventType?: string, severity?: string, source?: string, correlationId?: string }} [filters={}] - 선택 필터 조건
 * @returns {Array<StandardEventEnvelope>} 필터링된 최근 이벤트 목록 (최신순)
 */
export function getRecentEvents(limit = 50, filters = {}) {
  const maxCount = Math.max(1, Math.min(MAX_EVENT_HISTORY, Number(limit) || 50));
  const reversed = [...recentEventsBuffer].reverse();

  const filtered = reversed.filter((evt) => {
    if (filters.eventType && !isPatternMatch(filters.eventType, evt.eventType)) return false;
    if (filters.severity && evt.severity !== filters.severity) return false;
    if (filters.source && evt.source !== filters.source) return false;
    if (filters.correlationId && evt.correlationId !== filters.correlationId) return false;
    return true;
  });

  return filtered.slice(0, maxCount);
}

/**
 * 등록된 모든 구독자를 제거합니다. (테스트 격리용)
 * @returns {void}
 */
export function clearSubscribers() {
  subscriberRegistry.clear();
}

/**
 * 메모리에 보관된 최근 이벤트 버퍼를 비웁니다. (테스트 격리용)
 * @returns {void}
 */
export function clearRecentEvents() {
  recentEventsBuffer.length = 0;
}

export const eventBus = {
  subscribe,
  publish,
  getRecentEvents,
  clearSubscribers,
  clearRecentEvents
};