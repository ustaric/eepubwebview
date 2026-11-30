/**
 * @file server.js
 * @description 개인용 Google Drive Refresh Token 및 다중 사용자 자체 스토리지 제어 통합 HTTP 서버
 * - 🚀 [초슬림 ESM 파사드 아키텍처] 모든 도메인 로직을 서브 라우터(system, auth, admin, storage)로 100% 위임
 * - 🧵 [요청 추적 & API 계측] runWithRequestContext(X-Correlation-Id) + apiMetrics.beginRequest(finish/close 멱등) 연결
 * - 🛡️ [글로벌 보안 가드] ALLOWED_HTTP_METHODS(5대 메서드) 405 감사 로그 기록, securityGuard 보안 헤더 주입 및 OPTIONS 프리플라이트 처리
 * - 🧯 [최상위 비동기 예외 방어] 프록시 프로토콜 정규화, 예외 URL 마스킹 및 미포착 라우트 예외 500 JSON 안전 응답 처리
 * - 📊 [백그라운드 자원 감시 & 안전 종료] systemMonitor 가동 및 SIGTERM/SIGINT 수신 시 API 키 접속 이력 플러시·모니터링 정지
 */

import http from 'http';
import { URL } from 'url';
import { config } from './config.js';
import { hasRefreshToken } from './tokenStore.js';
import { injectSecurityHeaders, maskSensitiveLog } from './src/securityGuard.js';
import { systemMonitor } from './src/systemMonitor.js';
import { handleAdminRoute } from './src/adminController.js';
import { auditLogger } from './src/auditLogger.js';
import { apiKeyManager } from './src/apiKeyManager.js';

// 🌟 분리된 도메인 전담 모듈, 관제 코어 및 라우터 import
import { getClientIp, setCorsHeaders, sendJsonResponse } from './src/httpUtils.js';
import { runWithRequestContext, getCorrelationId } from './src/core/requestContext.js';
import { apiMetrics } from './src/observability/apiMetrics.js';
import { handleSystemRoute } from './src/routes/systemRoutes.js';
import { handleAuthRoute } from './src/routes/authRoutes.js';
import { handleStorageRoute } from './src/routes/storageRoutes.js';

// 허용된 정규 HTTP 메서드 목록
const ALLOWED_HTTP_METHODS = new Set(['GET', 'HEAD', 'POST', 'DELETE', 'OPTIONS']);

const server = http.createServer((req, res) => {
  const rawPathname = String(req.url || '/').split('?')[0] || '/';
  const clientIp = getClientIp(req);

  runWithRequestContext(
    {
      correlationId: req.headers['x-correlation-id'],
      method: req.method,
      path: rawPathname,
      ip: clientIp
    },
    async () => {
      const correlationId = getCorrelationId();
      if (correlationId && !res.headersSent) {
        res.setHeader('X-Correlation-Id', correlationId);
      }

      const endMetrics = apiMetrics.beginRequest({
        method: req.method,
        pathname: rawPathname,
        correlationId
      });

      res.once('finish', () => {
        endMetrics(res.statusCode || 200, { aborted: false });
      });
      res.once('close', () => {
        if (!res.writableEnded) {
          endMetrics(res.statusCode || 499, { aborted: true });
        }
      });

      // 1. 글로벌 보안 헤더 주입
      injectSecurityHeaders(res);

      // 2. 비인가 변칙 HTTP 메서드 차단 (405) 및 감사 로그 기록
      if (!ALLOWED_HTTP_METHODS.has(req.method)) {
        const userAgent = req.headers['user-agent'] || '';
        const safeMethod = maskSensitiveLog(String(req.method || 'UNKNOWN').slice(0, 24));
        const safePath = maskSensitiveLog(rawPathname.slice(0, 200));

        auditLogger.recordAccessLog({
          ip: clientIp,
          userAgent,
          action: '🚫 비인가 HTTP 메서드 차단',
          target: `${safeMethod} ${safePath}`,
          status: 405,
          method: safeMethod,
          alertMinCount: 2,
          alertWindowMs: 60000
        });

        res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: `METHOD_NOT_ALLOWED: 지원하지 않는 HTTP 메서드입니다 (${req.method})` }));
        return;
      }

      // 3. CORS 프리플라이트(OPTIONS) 0초 즉시 응답
      if (req.method === 'OPTIONS') {
        setCorsHeaders(req, res);
        res.writeHead(204);
        res.end();
        return;
      }

      try {
        const rawProto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim().toLowerCase();
        const protocol = (rawProto === 'https' || rawProto === 'http') ? rawProto : 'http';
        const host = req.headers.host || `${config.host}:${config.port}`;
        const reqUrl = new URL(req.url, `${protocol}://${host}`);
        const pathname = reqUrl.pathname;
        const userAgent = req.headers['user-agent'] || '';

        console.log(`[Request:${correlationId}] ${req.method} ${pathname} (IP: ${clientIp})`);

        // =========================================================================
        // 🧭 도메인 책임별 서브 라우터 순차 디스패치 위임
        // =========================================================================

        // [도메인 1] 시스템 헬스체크 라우터 (/api/health)
        if (await handleSystemRoute(req, res, pathname, reqUrl, clientIp, userAgent)) {
          return;
        }

        // [도메인 2] Google OAuth & 기기/OTP 인증 라우터 (/auth/google/*, /api/auth/*, /api/access-token)
        if (await handleAuthRoute(req, res, pathname, reqUrl, clientIp, userAgent, protocol, host)) {
          return;
        }

        // [도메인 3] 관리자 인증·관제·대시보드 라우터 (/admin/*, /api/admin/*, /settings)
        if (
          pathname.startsWith('/admin') ||
          pathname.startsWith('/api/admin/') ||
          pathname === '/api/admin' ||
          pathname === '/settings'
        ) {
          const handled = await handleAdminRoute(req, res, pathname, clientIp, userAgent);
          if (handled) return;
        }

        // [도메인 4] 자체 스토리지 REST API 라우터 (/api/storage/*)
        if (await handleStorageRoute(req, res, pathname, reqUrl, clientIp, userAgent)) {
          return;
        }

        // 기본 루트(/) 접속 시 관리자 대시보드로 302 이동
        if (req.method === 'GET' && pathname === '/') {
          res.writeHead(302, { Location: '/admin' });
          res.end();
          return;
        }

        // 매칭되는 라우트가 없는 경우 404
        return sendJsonResponse(req, res, 404, { error: 'Not Found' });
      } catch (err) {
        const safeUrl = maskSensitiveLog(String(req.url || ''));
        console.error(`❌ [Server Unhandled Error:${correlationId}] ${req.method} ${safeUrl}:`, err);
        if (!res.headersSent && !res.writableEnded) {
          try {
            sendJsonResponse(req, res, 500, {
              error: 'INTERNAL_SERVER_ERROR',
              message: err?.message || '서버 요청 처리 중 예기치 않은 오류가 발생했습니다.'
            });
          } catch (_) {
            if (!res.writableEnded) res.end();
          }
        } else if (!res.writableEnded) {
          res.end();
        }
      }
    }
  );
});

let isShuttingDown = false;

/**
 * 🛑 프로세스 종료 시그널(SIGTERM/SIGINT) 수신 시 지연된 API 키 접속 이력을 플러시하고 서버를 안전 종료합니다.
 * @param {string} signal - 수신된 OS 시그널명
 * @returns {void}
 */
function handleGracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;

  console.log(`🛑 [Server Shutdown] ${signal} 수신 ➔ API 키 접속 이력 디스크 반영 및 서버 종료 중...`);
  try {
    systemMonitor.stopMonitoring();
    apiKeyManager.flushPendingChanges();
  } catch (e) {
    console.warn('⚠️ [Server Shutdown] 정리 작업 경고:', e.message);
  }

  const forceExitTimer = setTimeout(() => {
    process.exit(0);
  }, 3000);
  if (forceExitTimer.unref) forceExitTimer.unref();

  server.close(() => {
    clearTimeout(forceExitTimer);
    process.exit(0);
  });

  if (typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }
}

process.on('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
process.on('SIGINT', () => handleGracefulShutdown('SIGINT'));

// 서버 구동 및 백그라운드 자원 감시 루프 시작
server.listen(config.port, config.host, () => {
  console.log('====================================================');
  console.log('🚀 Personal EPUB Server 가 구동되었습니다.');
  console.log(`   - 바인딩: http://${config.host}:${config.port}`);
  console.log(`   - 제어 센터: http://${config.host}:${config.port}/admin`);
  console.log(`   - 허용 출처: ${config.security.allowedOrigin}`);
  console.log(`   - 토큰 상태: ${hasRefreshToken() ? '저장됨 ✅' : '미등록 (로그인 필요 ⚠️)'}`);
  console.log('====================================================');

  // 📊 시스템 자원(CPU 1분 평균/RAM/DISK) 감시 엔진 자동 가동
  systemMonitor.startMonitoring();
});