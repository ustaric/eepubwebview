/**
 * @file src/routes/authRoutes.js
 * @description Google OAuth 및 기기·OTP 인증 통합 파사드(Facade) 라우터
 * - 🏛️ [ESM 컴포넌트 파사드] identity(deviceAuthRoutes) + oauth(googleOAuthRoutes) 도메인 순차 위임
 * - 🔄 [100% 하위 호환] server.js가 호출하는 handleAuthRoute 공개 시그니처 및 동작 완전 보존
 */

import { handleDeviceAuthRoute } from '../domains/identity/deviceAuthRoutes.js';
import { handleGoogleOAuthRoute } from '../domains/oauth/googleOAuthRoutes.js';

/**
 * 인증(기기/OTP) 및 Google OAuth 관련 HTTP 요청을 도메인 라우터로 위임 처리합니다.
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
export async function handleAuthRoute(req, res, pathname, reqUrl, clientIp, userAgent, protocol, host) {
  if (await handleDeviceAuthRoute(req, res, pathname, reqUrl, clientIp, userAgent, protocol, host)) {
    return true;
  }

  if (await handleGoogleOAuthRoute(req, res, pathname, reqUrl, clientIp, userAgent)) {
    return true;
  }

  return false;
}