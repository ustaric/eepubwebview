/**
 * @file src/domains/identity/deviceAuthRoutes.js
 * @description 1호기 마스터 기기 등록 및 6자리 단기 연결 번호(OTP) 인증 전담 라우터
 * - 📱 [최초 마스터 기기 등록] POST /api/auth/device/register 등록 기기 0대/재발급 상태에서만 1호기 deviceToken 발급
 * - 🔢 [6자리 OTP 번호 발급] POST /api/auth/otp/issue Rate Limit, 기기 화이트리스트 및 X-Device-Token 검증 후 3분 유효 번호 생성
 * - ✨ [6자리 OTP 기기 등록 & 교환] POST /api/auth/otp/verify 무차별 대입 차단(5회 10분 락) 및 1회성 토큰 발급
 */

import { apiKeyManager } from '../../apiKeyManager.js';
import { auditLogger } from '../../auditLogger.js';
import {
  resolveDeviceErrorMessage,
  resolveApiKeyErrorMessage,
  verifyApiKeyIdentity
} from './apiKeyAuthHelper.js';
import {
  extractApiKey,
  extractDeviceInfo,
  checkOtpRateLimit,
  recordOtpFailure,
  clearOtpFailure,
  sendJsonResponse,
  readRequestBodyBuffer,
  checkRateLimit
} from '../../httpUtils.js';

/**
 * 기기 등록 및 6자리 OTP 연결 인증 HTTP 요청을 처리합니다.
 * @param {import('http').IncomingMessage} req - HTTP 요청 객체
 * @param {import('http').ServerResponse} res - HTTP 응답 객체
 * @param {string} pathname - 정규화된 요청 경로
 * @param {URL} reqUrl - 파싱된 요청 URL 객체
 * @param {string} clientIp - 클라이언트 IP 주소
 * @param {string} userAgent - 요청 User-Agent 헤더
 * @param {string} protocol - 요청 프로토콜 ('http' | 'https')
 * @param {string} host - 요청 Host 헤더
 * @returns {Promise<boolean>} 라우트 처리 여부
 */
export async function handleDeviceAuthRoute(req, res, pathname, reqUrl, clientIp, userAgent, protocol, host) {
  // 1. 최초 1호기(Master) 기기 등록 및 기기 토큰 검증 (POST /api/auth/device/register)
  if (req.method === 'POST' && pathname === '/api/auth/device/register') {
    if (!checkRateLimit(req, 30)) {
      auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '기기 등록 횟수 초과 차단', target: pathname, status: 429 });
      sendJsonResponse(req, res, 429, { error: 'RATE_LIMIT_EXCEEDED: 요청 횟수가 초과되었습니다. 잠시 후 다시 시도해 주세요.' });
      return true;
    }

    const providedApiKey = extractApiKey(req, reqUrl);
    if (providedApiKey === null || !providedApiKey) {
      sendJsonResponse(req, res, 401, { error: 'UNAUTHORIZED_API_KEY: 유효한 API 키가 필요합니다.' });
      return true;
    }

    const { deviceId, deviceName, deviceToken } = extractDeviceInfo(req, reqUrl);
    const identity = verifyApiKeyIdentity(providedApiKey, { activatePending: Boolean(deviceId) });

    if (!identity.ok) {
      sendJsonResponse(req, res, 401, {
        error: resolveApiKeyErrorMessage(identity.reason),
        reason: identity.reason
      });
      return true;
    }

    if (identity.isRoot) {
      sendJsonResponse(req, res, 200, {
        ok: true,
        role: 'root',
        newlyRegistered: false,
        deviceToken: null
      });
      return true;
    }

    const authUser = identity.user;
    const regResult = apiKeyManager.registerOrVerifyDevice(authUser.folderName, {
      deviceId,
      deviceName,
      deviceToken,
      clientIp
    });

    if (!regResult.allowed) {
      const reason = regResult.reason || 'DEVICE_UNAUTHORIZED';
      auditLogger.recordAccessLog({
        ip: clientIp,
        userAgent,
        action: `🚫 마스터 기기 등록 거부 (${reason})`,
        target: `${deviceName || deviceId || 'missing-device-id'} (${authUser.memo})`,
        status: 403,
        user: `${authUser.memo} (${authUser.folderName})`,
        method: req.method,
        deviceId,
        deviceName
      });
      sendJsonResponse(req, res, 403, { error: resolveDeviceErrorMessage(reason), reason, deviceId });
      return true;
    }

    auditLogger.recordAccessLog({
      ip: clientIp,
      userAgent,
      action: regResult.newlyRegistered ? '📱 1호기 마스터 기기 등록' : '📱 등록 기기 재확인',
      target: `${deviceName || deviceId} (${authUser.memo})`,
      status: 200,
      user: `${authUser.memo} (${authUser.folderName})`
    });

    sendJsonResponse(req, res, 200, {
      ok: true,
      role: authUser.role || 'user',
      newlyRegistered: Boolean(regResult.newlyRegistered),
      deviceToken: regResult.deviceToken || null
    });
    return true;
  }

  // 2. 6자리 일회용 연결 번호(OTP) 발급 (POST /api/auth/otp/issue)
  if (req.method === 'POST' && pathname === '/api/auth/otp/issue') {
    if (!checkRateLimit(req, 60)) {
      auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: 'OTP 발급 횟수 초과', target: pathname, status: 429 });
      sendJsonResponse(req, res, 429, { error: 'RATE_LIMIT_EXCEEDED: 요청 횟수가 초과되었습니다. 잠시 후 다시 시도해 주세요.' });
      return true;
    }

    const providedApiKey = extractApiKey(req, reqUrl);
    if (providedApiKey === null || !providedApiKey) {
      sendJsonResponse(req, res, 401, { error: 'API 키가 필요합니다.' });
      return true;
    }

    const { deviceId, deviceName, deviceToken } = extractDeviceInfo(req, reqUrl);
    const identity = verifyApiKeyIdentity(providedApiKey, { activatePending: Boolean(deviceId) });

    if (!identity.ok) {
      sendJsonResponse(req, res, 401, {
        error: resolveApiKeyErrorMessage(identity.reason, '유효하지 않은 API 키입니다.')
      });
      return true;
    }

    let folderName = 'root';
    if (!identity.isRoot && identity.user) {
      const authUser = identity.user;
      const deviceResult = apiKeyManager.verifyAndTouchDevice(authUser.folderName, {
        deviceId,
        deviceName,
        deviceToken,
        clientIp
      });
      if (!deviceResult.allowed) {
        const reason = deviceResult.reason || 'DEVICE_UNAUTHORIZED';
        auditLogger.recordAccessLog({
          ip: clientIp,
          userAgent,
          action: `🚫 OTP 발급 기기 차단 (${reason})`,
          target: `${deviceName || deviceId || 'missing-device-id'} (${authUser.memo})`,
          status: 403,
          user: `${authUser.memo} (${authUser.folderName})`,
          method: req.method,
          deviceId,
          deviceName
        });
        sendJsonResponse(req, res, 403, { error: resolveDeviceErrorMessage(reason), reason, deviceId });
        return true;
      }

      folderName = authUser.folderName;
    }

    const otpResult = apiKeyManager.issueDeviceOtp(folderName, providedApiKey);
    if (!otpResult.success) {
      sendJsonResponse(req, res, 500, { error: otpResult.error });
      return true;
    }

    auditLogger.recordAccessLog({
      ip: clientIp,
      userAgent,
      action: '🔢 기기 연결 번호 발급',
      target: otpResult.displayCode,
      status: 200,
      user: folderName
    });

    sendJsonResponse(req, res, 200, {
      ok: true,
      code: otpResult.code,
      displayCode: otpResult.displayCode,
      expiresInSeconds: otpResult.expiresInSeconds
    });
    return true;
  }

  // 3. 6자리 일회용 연결 번호(OTP) 검증 및 정식 기기 등록 + deviceToken 발급 (POST /api/auth/otp/verify)
  if (req.method === 'POST' && pathname === '/api/auth/otp/verify') {
    const otpGuard = checkOtpRateLimit(clientIp);
    if (!otpGuard.allowed) {
      sendJsonResponse(req, res, 429, {
        error: `시도 횟수가 초과되었습니다. ${otpGuard.waitMinutes}분 후에 다시 시도해 주세요.`
      });
      return true;
    }

    try {
      const buffer = await readRequestBodyBuffer(req, 1024 * 1024);
      const payload = JSON.parse(buffer.toString('utf-8') || '{}');
      const inputCode = payload.code;

      const headerDevice = extractDeviceInfo(req, reqUrl);
      const guestDeviceId = payload.deviceId || headerDevice.deviceId || '';
      const guestDeviceName = payload.deviceName || headerDevice.deviceName || '';

      const exchangeResult = apiKeyManager.verifyAndExchangeDeviceOtp(inputCode, {
        deviceId: guestDeviceId,
        deviceName: guestDeviceName,
        clientIp
      });

      if (!exchangeResult.success) {
        recordOtpFailure(clientIp);
        sendJsonResponse(req, res, 400, { error: exchangeResult.error });
        return true;
      }

      clearOtpFailure(clientIp);

      const currentServerUrl = `${protocol}://${host}`;
      auditLogger.recordAccessLog({
        ip: clientIp,
        userAgent,
        action: '✨ 기기 연결 번호 인증 성공',
        target: `${inputCode} (${guestDeviceName || guestDeviceId || '신규 기기'})`,
        status: 200,
        user: exchangeResult.folderName
      });

      sendJsonResponse(req, res, 200, {
        ok: true,
        serverUrl: currentServerUrl,
        apiKey: exchangeResult.apiKey,
        deviceToken: exchangeResult.deviceToken || null,
        folderName: exchangeResult.folderName
      });
      return true;
    } catch (_) {
      sendJsonResponse(req, res, 400, { error: '잘못된 요청 형식입니다.' });
      return true;
    }
  }

  return false;
}