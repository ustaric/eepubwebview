/**
 * @file src/routes/admin/adminAuthRoutes.js
 * @description 관리자 로그인, 로그아웃 및 대시보드 HTML 화면 라우터
 * - 🔒 [SSOT 위임] 세션·쿠키·로그인 브루트포스 상태는 src/core/adminSession.js가 단독 소유하고 하위 호환 재수출만 유지
 * - 🛡️ [상수 시간 비교 & 바디 제한] safeCompareSecret 및 readRequestBodyBuffer(1MB)로 타이밍/메모리 공격 방어 (413 Connection: close)
 * - 🖥️ [화면 렌더링] GET /admin, /settings 요청 시 로그인 페이지 또는 관리자 콘솔 HTML 반환
 */

import { readEnvFile, writeEnvFile } from '../../envManager.js';
import { auditLogger } from '../../auditLogger.js';
import { renderLoginPageHtml, renderAdminSettingsHtml } from '../../adminViews.js';
import { safeCompareSecret, readRequestBodyBuffer } from '../../httpUtils.js';
import {
  parseCookies,
  isAuthenticated,
  createAdminSession,
  destroyAdminSession,
  checkLoginRateLimit,
  recordLoginFailure,
  clearLoginFailure,
  getLoginRemainingAttempts
} from '../../core/adminSession.js';

export {
  parseCookies,
  isAuthenticated,
  createAdminSession,
  destroyAdminSession
};

/**
 * 관리자 로그인, 로그아웃 및 메인 대시보드 HTML 화면 요청을 처리합니다.
 * @param {import('http').IncomingMessage} req - HTTP 요청 객체
 * @param {import('http').ServerResponse} res - HTTP 응답 객체
 * @param {string} pathname - 정규화된 요청 경로
 * @param {string} clientIp - 클라이언트 IP 주소
 * @param {string} userAgent - 요청 User-Agent 헤더
 * @returns {Promise<boolean>} 라우트 처리 여부
 */
export async function handleAdminAuthRoute(req, res, pathname, clientIp, userAgent) {
  // 1. 관리자 로그인 처리 (POST /admin/login)
  if (req.method === 'POST' && pathname === '/admin/login') {
    const loginGuard = checkLoginRateLimit(clientIp);
    if (!loginGuard.allowed) {
      console.warn(`⛔ [Login Lock] 무차별 대입 방어로 IP ${clientIp} 차단 중 (${loginGuard.waitMinutes}분 남음)`);
      auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '관리자 로그인 시도', target: '차단 잠금', status: 429, user: 'Root Admin' });
      const html = renderLoginPageHtml(`로그인 시도 횟수가 초과되었습니다. ${loginGuard.waitMinutes}분 후에 다시 시도해 주세요.`, false);
      res.writeHead(429, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return true;
    }

    try {
      const buffer = await readRequestBodyBuffer(req, 1024 * 1024);
      const body = buffer.toString('utf-8');
      const params = new URLSearchParams(body);
      const inputPass = params.get('password')?.trim() || '';
      const env = readEnvFile();
      const currentPass = env.ADMIN_PASSWORD;

      if (!currentPass || currentPass.trim() === '') {
        if (!inputPass) {
          const html = renderLoginPageHtml('비밀번호를 입력해 주세요.', true);
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(html);
          return true;
        }

        writeEnvFile({ ADMIN_PASSWORD: inputPass });
        clearLoginFailure(clientIp);
        auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '관리자 비밀번호 설정', target: '최초 등록', status: 200, user: 'Root Admin' });

        const sessionToken = createAdminSession();
        res.writeHead(302, {
          'Set-Cookie': `admin_session=${sessionToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`,
          'Location': '/admin'
        });
        res.end();
        return true;
      }

      if (safeCompareSecret(inputPass, currentPass)) {
        clearLoginFailure(clientIp);
        auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '관리자 로그인 성공', target: '대시보드 진입', status: 200, user: 'Root Admin' });
        const sessionToken = createAdminSession();
        res.writeHead(302, {
          'Set-Cookie': `admin_session=${sessionToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`,
          'Location': '/admin'
        });
        res.end();
        return true;
      }

      recordLoginFailure(clientIp);
      const remaining = getLoginRemainingAttempts(clientIp);
      console.warn(`🔒 [AuthTrace:AdminLogin] 비번 오류 | 호출자: [POST /admin/login] | IP: ${clientIp} | 남은시도: ${remaining} | auditLogger 401 기록 전달`);
      auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '관리자 로그인 실패', target: `비번 오류 (남은시도: ${remaining})`, status: 401, user: 'Root Admin' });
      const html = renderLoginPageHtml(`비밀번호가 올바르지 않습니다. (남은 시도: ${remaining}회)`, false);
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return true;
    } catch (err) {
      const isPayloadTooLarge = Boolean(err?.statusCode === 413 || err?.code === 'PAYLOAD_TOO_LARGE' || String(err?.message || '').includes('한도'));
      console.error('❌ [AdminController:LoginError] 로그인 처리 중 예외 발생:', err);
      if (!res.headersSent && !res.writableEnded) {
        const statusCode = isPayloadTooLarge ? 413 : 500;
        const message = isPayloadTooLarge
          ? '요청 크기가 허용 한도(1MB)를 초과했습니다.'
          : '로그인 처리 중 서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
        const html = renderLoginPageHtml(message, false);
        const headers = isPayloadTooLarge
          ? { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' }
          : { 'Content-Type': 'text/html; charset=utf-8' };
        res.writeHead(statusCode, headers);
        res.end(html);
      }
      return true;
    }
  }

  // 2. 관리자 로그아웃 처리 (GET /admin/logout)
  if (req.method === 'GET' && pathname === '/admin/logout') {
    const cookies = parseCookies(req);
    destroyAdminSession(cookies['admin_session']);
    auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '관리자 로그아웃', target: '세션 파기', status: 200, user: 'Root Admin' });
    res.writeHead(302, {
      'Set-Cookie': 'admin_session=; Path=/; HttpOnly; Max-Age=0',
      'Location': '/admin'
    });
    res.end();
    return true;
  }

  // 3. 관리자 메인 화면 렌더링 (GET /admin 또는 /settings)
  if (req.method === 'GET' && (pathname === '/admin' || pathname === '/settings')) {
    const env = readEnvFile();
    const isInitialSetup = !env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.trim() === '';

    if (!isAuthenticated(req)) {
      const html = renderLoginPageHtml(null, isInitialSetup);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate, private',
        'Pragma': 'no-cache',
        'Expires': '0'
      });
      res.end(html);
      return true;
    }

    const html = renderAdminSettingsHtml(req);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      'Pragma': 'no-cache',
      'Expires': '0'
    });
    res.end(html);
    return true;
  }

  return false;
}