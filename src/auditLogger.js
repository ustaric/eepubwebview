/**
 * @file src/auditLogger.js
 * @description 서버 활동·보안 감사 로거 및 저장소 실측 통합 파사드(Facade)
 * - 🏛️ [ESM 컴포넌트 파사드] core/eventBus.js + observability/auditStore.js + observability/storageMetrics.js + observability/alertDispatcher.js 조립
 * - 📡 [이벤트 기반 분리] recordAccessLog는 eventBus에 'audit.access' 이벤트를 발행해 로그 저장과 비동기 Discord 알림을 독립 실행
 * - 🔄 [100% 하위 호환] 기존 parseDeviceLabel 및 auditLogger 8대 공개 메서드 계약 그대로 보존
 */

import { eventBus } from './core/eventBus.js';
import {
  parseDeviceLabel,
  buildAccessLogEntry,
  initAuditStoreSubscription,
  auditStore
} from './observability/auditStore.js';
import { getStorageMetrics } from './observability/storageMetrics.js';
import { initAlertDispatcherSubscription } from './observability/alertDispatcher.js';

// 구독자 등록 보장
initAuditStoreSubscription();
initAlertDispatcherSubscription();

export { parseDeviceLabel };

export const auditLogger = {
  /**
   * 🔑 유효한 API 키로 인증에 성공한 최근 요청 정보를 기록합니다. (KST)
   * @param {Object} params - 접속 정보
   * @returns {void}
   */
  recordApiKeyUsage(params) {
    auditStore.recordApiKeyUsage(params);
  },

  /**
   * 🔑 가장 최근에 API 키를 사용해 접속한 기기 정보를 반환합니다.
   * @returns {Object|null}
   */
  getLastApiKeyUsage() {
    return auditStore.getLastApiKeyUsage();
  },

  /**
   * 새로운 서버 접근 및 동기화 활동 1건을 eventBus를 통해 기록/전파합니다. (KST 기준)
   * @param {Object} params - 감사 로그 파라미터
   * @returns {void}
   */
  recordAccessLog(params = {}) {
    const entry = buildAccessLogEntry(params);

    eventBus.publish({
      eventType: 'audit.access',
      source: 'audit',
      severity: entry.status >= 500 ? 'high' : (entry.status >= 400 ? 'warning' : 'info'),
      correlationId: entry.correlationId || null,
      userId: entry.user && entry.user !== '-' ? entry.user : null,
      metadata: {
        entry,
        alertMinCount: params?.alertMinCount ?? 1,
        alertWindowMs: params?.alertWindowMs ?? 60000
      }
    });
  },

  /**
   * 최근 보관된 로그 목록 반환 (최신순 역순 정렬 - RAM)
   * @returns {Array<Object>}
   */
  getRecentLogs() {
    return auditStore.getRecentLogs();
  },

  /**
   * 📁 data/logs/ 내에 저장된 모든 일자별 침입/장애 로그 파일 목록 반환
   * @returns {Array<Object>}
   */
  getLogFilesList() {
    return auditStore.getLogFilesList();
  },

  /**
   * 📥 특정 상대 경로의 침입/실패 .jsonl 파일을 파싱하여 JSON 배열 문자열로 반환
   * @param {string} relativePath - logs 기준 상대 경로
   * @returns {string|null}
   */
  getFormattedLogContent(relativePath) {
    return auditStore.getFormattedLogContent(relativePath);
  },

  /**
   * 🗑️ 단일 일자 로그 파일 삭제
   * @param {string} relativePath - logs 기준 상대 경로
   * @returns {boolean}
   */
  deleteLogFile(relativePath) {
    return auditStore.deleteLogFile(relativePath);
  },

  /**
   * 💾 서버 저장소 실시간 현황 집계 (60초 캐싱 및 KST 시각 지원)
   * @param {boolean} [forceRefresh=false] - 캐시 무시 강제 재집계 여부
   * @returns {ReturnType<typeof getStorageMetrics>}
   */
  getStorageMetrics(forceRefresh = false) {
    return getStorageMetrics(forceRefresh);
  }
};