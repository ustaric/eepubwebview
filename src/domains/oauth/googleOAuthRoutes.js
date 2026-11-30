/**
 * @file src/domains/oauth/googleOAuthRoutes.js
 * @description Google OAuth2 로그인 점프, 콜백 토큰 교환 및 Access Token 갱신 발급 전담 라우터
 * - ⚡ [구글 공식 로그인 0초 직통 점프] GET /auth/google 클릭 즉시 302 구글 계정 선택 화면으로 다이렉트 이동
 * - 🔄 [Google OAuth 콜백 & 토큰 교환] GET /auth/google/callback 승인 코드 수신 및 암호화 보관
 * - 🕒 [백그라운드 자동 갱신] GET /api/access-token 호출 시 ENFORCE_STORAGE_API_KEY·기기 화이트리스트·X-Device-Token·출처 검증 후 토큰 발급
 * - 🔌 [역참조 차단] adminController 대신 src/core/adminSession.js 직접 참조
 */

import { generateAuthUrl, verifyState, exchangeCodeForTokens, getFreshAccessToken } from '../../../googleAuth.js';
import { apiKeyManager } from '../../apiKeyManager.js';
import { auditLogger } from '../../auditLogger.js';
import { readEnvFile } from '../../envManager.js';
import { isAuthenticated } from '../../core/adminSession.js';
import {
  resolveDeviceErrorMessage,
  resolveApiKeyErrorMessage,
  verifyApiKeyIdentity
} from '../identity/apiKeyAuthHelper.js';
import {
  extractApiKey,
  extractDeviceInfo,
  isAllowedClientOrigin,
  sendJsonResponse,
  sendHtmlResponse,
  checkRateLimit
} from '../../httpUtils.js';

/**
 * Google OAuth 로그인, 콜백 및 Access Token 발급 요청을 처리합니다.
 * @param {import('http').IncomingMessage} req - HTTP 요청 객체
 * @param {import('http').ServerResponse} res - HTTP 응답 객체
 * @param {string} pathname - 정규화된 요청 경로
 * @param {URL} reqUrl - 파싱된 요청 URL 객체
 * @param {string} clientIp - 클라이언트 IP 주소
 * @param {string} userAgent - 요청 User-Agent 헤더
 * @returns {Promise<boolean>} 라우트 처리 여부
 */
export async function handleGoogleOAuthRoute(req, res, pathname, reqUrl, clientIp, userAgent) {
  // 1. Google OAuth 로그인 점프 (중간 HTML 없이 302 다이렉트 이동)
  if (req.method === 'GET' && pathname === '/auth/google') {
    try {
      const authUrl = generateAuthUrl();
      auditLogger.recordAccessLog({
        ip: clientIp,
        userAgent,
        action: '구글 계정 연동 시작',
        target: '구글 공식 인증 창으로 즉시 이동',
        status: 302,
        user: 'Root Admin'
      });
      res.writeHead(302, { Location: authUrl });
      res.end();
      return true;
    } catch (err) {
      console.error('[OAuth Init Error]', err.message);
      sendHtmlResponse(req, res, 500, '로그인 시작 오류', 'Google 로그인 URL을 생성하지 못했습니다. Google Client ID 및 Secret 설정을 확인해 주세요.', false);
      return true;
    }
  }

  // 2. Google OAuth 콜백 처리
  if (req.method === 'GET' && pathname === '/auth/google/callback') {
    const code = reqUrl.searchParams.get('code');
    const state = reqUrl.searchParams.get('state');
    const error = reqUrl.searchParams.get('error');

    if (error) {
      sendHtmlResponse(req, res, 400, 'Google 승인 거부', `Google 인증이 거부되었습니다: ${error}`, false);
      return true;
    }

    if (!state || !verifyState(state)) {
      sendHtmlResponse(req, res, 400, '인증 실패 (State 검증 실패)', '보안 검증(State)에 실패했습니다. 다시 시도해 주세요.', false);
      return true;
    }

    if (!code) {
      sendHtmlResponse(req, res, 400, '인증 코드 누락', 'Google로부터 Authorization Code를 수신하지 못했습니다.', false);
      return true;
    }

    try {
      await exchangeCodeForTokens(code);
      auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: 'Google OAuth 토큰 교환 성공', target: '토큰 암호화 저장 완료', status: 200, user: 'Root Admin' });
      sendHtmlResponse(
        req,
        res,
        200,
        'Google Drive 연동 성공',
        'Google Drive 인증 정보가 서버에 안전하게 암호화되어 저장되었습니다. 이제 웹 뷰어에서 클라우드 동기화 기능을 사용할 수 있습니다.',
        true
      );
      return true;
    } catch (err) {
      sendHtmlResponse(req, res, 500, '토큰 교환 실패', `인증 토큰을 저장하지 못했습니다: ${err.message}`, false);
      return true;
    }
  }

  // 3. Google Access Token 갱신 발급
  if (req.method === 'GET' && pathname === '/api/access-token') {
    if (!checkRateLimit(req, 60)) {
      auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '토큰 발급 횟수 초과', target: '/api/access-token', status: 429 });
      sendJsonResponse(req, res, 429, { error: '요청 횟수가 초과되었습니다. 잠시 후 다시 시도해 주세요.' });
      return true;
    }

    const providedApiKey = extractApiKey(req, reqUrl);
    const { deviceId, deviceName, deviceToken } = extractDeviceInfo(req, reqUrl);
    const env = readEnvFile();
    const isEnforceApiKey = env.ENFORCE_STORAGE_API_KEY === 'true';
    let isAuthorizedTokenRequest = false;

    if (providedApiKey !== null) {
      if (!providedApiKey) {
        auditLogger.recordAccessLog({
          ip: clientIp,
          userAgent,
          action: '🚫 토큰 발급 빈 API 키 차단',
          target: pathname,
          status: 401,
          method: req.method,
          deviceId,
          deviceName
        });
        sendJsonResponse(req, res, 401, { error: 'UNAUTHORIZED_API_KEY: 유효한 API 키가 필요합니다.' });
        return true;
      }

      const identity = verifyApiKeyIdentity(providedApiKey, {
        activatePending: Boolean(deviceId && deviceToken)
      });

      if (!identity.ok) {
        const errMessage = resolveApiKeyErrorMessage(identity.reason);
        auditLogger.recordAccessLog({
          ip: clientIp,
          userAgent,
          action: '🚫 토큰 발급 API 키 인증 실패',
          target: identity.reason || pathname,
          status: 401,
          method: req.method,
          deviceId,
          deviceName
        });
        sendJsonResponse(req, res, 401, { error: errMessage });
        return true;
      }

      if (identity.isRoot) {
        isAuthorizedTokenRequest = true;
      } else if (identity.user) {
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
            action: `🚫 토큰 발급 기기 차단 (${reason})`,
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

        isAuthorizedTokenRequest = true;
      }
    } else if (isAuthenticated(req)) {
      isAuthorizedTokenRequest = true;
    }

    if (!isAuthorizedTokenRequest) {
      if (isEnforceApiKey) {
        auditLogger.recordAccessLog({
          ip: clientIp,
          userAgent,
          action: '🚫 토큰 발급 API 키 누락 차단',
          target: pathname,
          status: 401,
          method: req.method,
          deviceId,
          deviceName
        });
        sendJsonResponse(req, res, 401, { error: 'UNAUTHORIZED_API_KEY: X-API-KEY 헤더가 누락되었습니다.' });
        return true;
      }

      const configuredOrigin = (env.ALLOWED_ORIGIN || '').trim();
      const hasBrowserSourceHeader = Boolean(req.headers.origin || req.headers.referer || req.headers['sec-fetch-site']);

      if (!isAllowedClientOrigin(req) || ((!configuredOrigin || configuredOrigin === '*') && !hasBrowserSourceHeader)) {
        auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '🚫 미인가 토큰 발급 차단', target: pathname, status: 403 });
        sendJsonResponse(req, res, 403, { error: 'FORBIDDEN: 허용된 웹뷰어 출처 또는 유효한 인증 정보가 필요합니다.' });
        return true;
      }
    }

    try {
      const tokenPayload = await getFreshAccessToken();
      sendJsonResponse(req, res, 200, tokenPayload);
      return true;
    } catch (err) {
      const statusCode = err.status || 500;
      const clientMessage = statusCode === 401
        ? 'Google 계정 연동이 필요합니다. 먼저 /auth/google 을 통해 Google 계정을 연동해 주세요.'
        : 'Access Token 발급에 실패했습니다.';

      auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '토큰 발급 실패', target: clientMessage, status: statusCode });
      sendJsonResponse(req, res, statusCode, { error: clientMessage });
      return true;
    }
  }

  return false;
}