/**
 * @file src/domains/identity/apiKeyAuthHelper.js
 * @description Root/User API 키 통합 인증 및 기기 검증 오류 메시지 정규화 공용 헬퍼
 * - 🔒 [단일 인증 판별 SSOT] ENABLE_ROOT_API_KEY 스위치, safeCompareSecret 및 apiKeyManager.authenticateApiKey 통합 수행
 * - 🧭 [단방향 의존성] oauth 및 identity 도메인이 참조할 수 있으며 adminController를 역참조하지 않음
 */

import { apiKeyManager } from '../../apiKeyManager.js';
import { readEnvFile } from '../../envManager.js';
import { safeCompareSecret } from '../../httpUtils.js';

/**
 * 기기 검증 실패 사유 코드에 따른 표준 403 오류 메시지를 반환합니다.
 * @param {string} reason - 기기 검증 실패 사유 코드
 * @returns {string} 클라이언트 반환용 표준 오류 메시지
 */
export function resolveDeviceErrorMessage(reason) {
  if (reason === 'DEVICE_BLOCKED') {
    return 'DEVICE_BLOCKED: 관리자에 의해 차단된 기기입니다.';
  }
  if (reason === 'DEVICE_ID_REQUIRED') {
    return 'DEVICE_ID_REQUIRED: 기기 식별자(X-Device-Id)가 필요합니다.';
  }
  if (reason === 'DEVICE_TOKEN_REQUIRED') {
    return 'DEVICE_TOKEN_REQUIRED: 보안 기기 토큰이 필요합니다. 6자리 번호로 다시 로그인하거나 관리자 화면에서 기기 슬롯을 초기화한 뒤 다시 연결해 주세요.';
  }
  if (reason === 'DEVICE_TOKEN_INVALID') {
    return 'DEVICE_TOKEN_INVALID: 기기 보안 토큰이 유효하지 않습니다. 다시 로그인해 주세요.';
  }
  if (reason === 'MASTER_DEVICE_REGISTRATION_REQUIRED') {
    return 'MASTER_DEVICE_REGISTRATION_REQUIRED: 최초 마스터 기기 등록이 필요합니다. 설정에서 [연결] 버튼을 눌러 기기를 등록해 주세요.';
  }
  return 'DEVICE_UNREGISTERED: 등록되지 않았거나 삭제된 기기입니다. 6자리 번호로 다시 로그인해 주세요.';
}

/**
 * API 키 실패 사유 코드에 따른 표준 401 메시지를 반환합니다.
 * @param {string} reason - API 키 인증 실패 사유 코드
 * @param {string} [defaultMessage='UNAUTHORIZED_API_KEY: 유효한 API 키가 필요합니다.'] - 기본 실패 메시지
 * @returns {string} 표준 오류 메시지
 */
export function resolveApiKeyErrorMessage(reason, defaultMessage = 'UNAUTHORIZED_API_KEY: 유효한 API 키가 필요합니다.') {
  if (reason === 'API_KEY_EXPIRED') {
    return 'API_KEY_EXPIRED: 사용 기간이 종료된 키입니다.';
  }
  if (reason === 'API_KEY_REVOKED') {
    return 'API_KEY_REVOKED: 폐기된 API 키입니다.';
  }
  return defaultMessage;
}

/**
 * 전달된 API 키가 루트 마스터 키 또는 유효한 일반 사용자 키인지 판별합니다.
 * @param {string} providedApiKey - 클라이언트가 전달한 원문 API 키
 * @param {{ activatePending?: boolean }} [options={}] - PENDING 키 즉시 활성화 여부
 * @returns {{ ok: boolean, isRoot?: boolean, folderName?: string, user?: Object|null, reason?: string }}
 */
export function verifyApiKeyIdentity(providedApiKey, { activatePending = false } = {}) {
  if (!providedApiKey || typeof providedApiKey !== 'string' || !providedApiKey.trim()) {
    return { ok: false, reason: 'API_KEY_EMPTY' };
  }

  const env = readEnvFile();
  const isRootApiKeyEnabled = env.ENABLE_ROOT_API_KEY === 'true';
  const rootMasterKey = env.STORAGE_API_KEY?.trim();

  if (isRootApiKeyEnabled && rootMasterKey && safeCompareSecret(providedApiKey, rootMasterKey)) {
    return {
      ok: true,
      isRoot: true,
      folderName: 'root',
      user: null
    };
  }

  const auth = apiKeyManager.authenticateApiKey(providedApiKey, { activatePending });
  if (!auth.authenticated || !auth.user) {
    return {
      ok: false,
      reason: auth.reason || 'API_KEY_NOT_FOUND'
    };
  }

  return {
    ok: true,
    isRoot: false,
    folderName: auth.user.folderName,
    user: auth.user
  };
}