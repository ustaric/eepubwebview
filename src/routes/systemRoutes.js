/**
 * @file src/routes/systemRoutes.js
 * @description 시스템 헬스체크 및 경량 인증 상태 검증 라우터 (/api/health)
 * - 🩺 [서버 헬스체크 & 최소 노출 검증] GET /api/health Rate Limit 적용, ENABLE_ROOT_API_KEY 스위치 기반 Root 키 제어, needsDeviceRegistration 및 remoteLibraryAccessible 플래그 제공
 * - 🔌 [역참조 & 파사드 경계 준수] adminController 대신 core/adminSession.js, remoteLibraryEngine 대신 storageService.js 파사드만 참조
 * - 🧭 [책임 분리] 관리자 전용 관제 엔드포인트(/api/admin/*)는 src/routes/admin/adminSystemRoutes.js로 이관 완료
 */

import { hasRefreshToken } from '../../tokenStore.js';
import { apiKeyManager } from '../apiKeyManager.js';
import { auditLogger } from '../auditLogger.js';
import { readEnvFile } from '../envManager.js';
import { isAuthenticated } from '../core/adminSession.js';
import { checkRemoteLibraryAccessible } from '../storageService.js';
import {
  extractApiKey,
  extractDeviceInfo,
  checkRateLimit,
  safeCompareSecret,
  sendJsonResponse
} from '../httpUtils.js';

/**
 * 시스템 헬스체크(/api/health) HTTP 요청을 처리합니다.
 * @param {import('http').IncomingMessage} req - HTTP 요청 객체
 * @param {import('http').ServerResponse} res - HTTP 응답 객체
 * @param {string} pathname - 정규화된 요청 경로
 * @param {URL} reqUrl - 파싱된 요청 URL 객체
 * @param {string} clientIp - 클라이언트 IP 주소
 * @param {string} userAgent - 요청 User-Agent 헤더
 * @returns {Promise<boolean>} 라우트 처리 여부
 */
export async function handleSystemRoute(req, res, pathname, reqUrl, clientIp, userAgent) {
  if (req.method === 'GET' && pathname === '/api/health') {
    if (!checkRateLimit(req, 120)) {
      auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '헬스체크 요청 초과 차단', target: pathname, status: 429 });
      sendJsonResponse(req, res, 429, { error: 'RATE_LIMIT_EXCEEDED: 요청 횟수가 초과되었습니다. 잠시 후 다시 시도해 주세요.' });
      return true;
    }

    const env = readEnvFile();
    const providedApiKey = extractApiKey(req, reqUrl);
    const { deviceId, deviceName, deviceToken } = extractDeviceInfo(req, reqUrl);
    const hasAdminSession = isAuthenticated(req);
    const isRootApiKeyEnabled = env.ENABLE_ROOT_API_KEY === 'true';
    const rootMasterKey = env.STORAGE_API_KEY?.trim();

    let isAuthorizedHealth = false;
    let isRootHealth = false;
    let apiKeyValid = null;
    let authReason = null;
    let deviceAuthorized = null;
    let deviceReason = null;
    let needsDeviceRegistration = false;
    let userRole = null;

    if (providedApiKey !== null) {
      if (!providedApiKey) {
        apiKeyValid = false;
        authReason = 'API_KEY_EMPTY';
      } else if (isRootApiKeyEnabled && rootMasterKey && safeCompareSecret(providedApiKey, rootMasterKey)) {
        isAuthorizedHealth = true;
        isRootHealth = true;
        apiKeyValid = true;
        authReason = 'ROOT_KEY';
        deviceAuthorized = true;
        userRole = 'root';
        auditLogger.recordApiKeyUsage({ ip: clientIp, userAgent, path: pathname, method: req.method, userMemo: 'Root Admin' });
      } else {
        // /api/health 조회만으로는 PENDING 키를 ACTIVE로 전이하지 않음
        const auth = apiKeyManager.authenticateApiKey(providedApiKey, { activatePending: false });
        if (auth.authenticated && auth.user) {
          apiKeyValid = true;
          authReason = 'VALID';

          const deviceResult = apiKeyManager.verifyAndTouchDevice(auth.user.folderName, {
            deviceId,
            deviceName,
            deviceToken,
            clientIp
          });
          deviceAuthorized = Boolean(deviceResult.allowed);
          deviceReason = deviceResult.allowed ? null : (deviceResult.reason || 'DEVICE_UNAUTHORIZED');

          // 등록 기기 0대이거나 재발급 직후라 마스터 등록이 필요한 상태임을 명시 전달
          if (deviceResult.reason === 'MASTER_DEVICE_REGISTRATION_REQUIRED') {
            needsDeviceRegistration = true;
          }

          if (deviceResult.allowed) {
            isAuthorizedHealth = true;
            userRole = auth.user.role || 'user';
            auditLogger.recordApiKeyUsage({ ip: clientIp, userAgent, path: pathname, method: req.method, userMemo: auth.user.memo });
          }
        } else {
          apiKeyValid = false;
          authReason = auth.reason || 'API_KEY_NOT_FOUND';
        }
      }
    } else if (hasAdminSession) {
      isAuthorizedHealth = true;
      isRootHealth = true;
      apiKeyValid = true;
      authReason = 'ADMIN_SESSION';
      deviceAuthorized = true;
      userRole = 'admin';
    }

    const remoteLibraryAccessible = (isAuthorizedHealth && env.STORAGE_MODE === 'true')
      ? checkRemoteLibraryAccessible(env, { isRootAdmin: isRootHealth, deviceId })
      : null;

    sendJsonResponse(req, res, 200, {
      ok: true,
      service: 'gdrive-refresh-server',
      hasToken: hasRefreshToken(),
      storageMode: env.STORAGE_MODE === 'true',
      multiUserReady: true,
      sharedBooksDir: isAuthorizedHealth ? (env.SHARED_BOOKS_DIR || null) : null,
      remoteLibraryAccessible,
      hasStorageApiKey: Boolean(isRootApiKeyEnabled && rootMasterKey),
      rootApiKeyEnabled: isRootApiKeyEnabled,
      enforceApiKey: env.ENFORCE_STORAGE_API_KEY === 'true',
      apiKeyValid,
      authReason,
      deviceAuthorized,
      deviceReason,
      needsDeviceRegistration,
      userRole: isAuthorizedHealth ? userRole : null,
      timestamp: new Date().toISOString()
    });
    return true;
  }

  return false;
}