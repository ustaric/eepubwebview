/**
 * @file src/systemMonitor.js
 * @description 서버 시스템 자원 감시 및 Discord 알림 통합 파사드(Facade)
 * - 🏛️ [ESM 컴포넌트 파사드] observability/infraMonitor.js + observability/alertDispatcher.js 결합
 * - 🔄 [100% 하위 호환] 기존 startMonitoring, getSystemStats, checkAndTriggerResourceAlert, sendSecurityAlert, checkAndSendDailyDigest, testDiscordWebhook 계약 그대로 유지
 */

import { infraMonitor } from './observability/infraMonitor.js';
import { alertDispatcher } from './observability/alertDispatcher.js';

export const systemMonitor = {
  /**
   * 백그라운드 자원 샘플링 및 감시 타이머를 시작합니다.
   * @returns {void}
   */
  startMonitoring() {
    infraMonitor.startMonitoring();
  },

  /**
   * 가동 중인 백그라운드 자원 감시 타이머를 정지합니다.
   * @returns {void}
   */
  stopMonitoring() {
    infraMonitor.stopMonitoring();
  },

  /**
   * 실시간 CPU/RAM/DISK 점유율 메트릭을 반환합니다.
   * @returns {ReturnType<typeof infraMonitor.getSystemStats>}
   */
  getSystemStats() {
    return infraMonitor.getSystemStats();
  },

  /**
   * 자원 임계치(80%) 초과 여부를 검사하고 이벤트를 발행합니다.
   * @returns {Promise<boolean>}
   */
  async checkAndTriggerResourceAlert() {
    return await infraMonitor.checkAndTriggerResourceAlert();
  },

  /**
   * 보안 위협 또는 서버 오류 발생 시 Discord 알림을 발송합니다.
   * @param {Object} params - 보안 알림 파라미터
   * @returns {Promise<boolean>}
   */
  async sendSecurityAlert(params) {
    return await alertDispatcher.sendSecurityAlert(params);
  },

  /**
   * KST 당일 감사 로그가 1건 이상 존재할 때 일일 보고 이벤트를 발행합니다.
   * @returns {Promise<boolean>}
   */
  async checkAndSendDailyDigest() {
    return await infraMonitor.checkAndSendDailyDigest();
  },

  /**
   * 현재 관제 규칙이 반영된 테스트 웹훅 카드를 Discord로 발송합니다.
   * @param {string} webhookUrl - 테스트할 웹훅 URL
   * @param {Object} [options={}] - 알림 필터 및 정기보고 옵션
   * @returns {Promise<{ ok: boolean, message: string }>}
   */
  async testDiscordWebhook(webhookUrl, options = {}) {
    return await alertDispatcher.testDiscordWebhook(webhookUrl, {
      ...options,
      stats: infraMonitor.getSystemStats()
    });
  }
};