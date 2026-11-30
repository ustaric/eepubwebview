/**
 * @file src/routes/admin/adminSystemRoutes.js
 * @description 관리자 콘솔 파일 탐색기, 폴더 권한 검증, 감사 로그, 크래시 리포트, 통합 관제 API·자가진단 러너 및 .env 환경설정 저장 라우터
 * - 📊 [실시간 관제 & 통합 API] /api/admin/system-stats, /api/admin/metrics, /api/admin/events, /api/admin/discord-webhook 일원화
 * - 🧪 [격리 자가진단 API] GET/POST /api/admin/self-test 자식 프로세스 기반 계약 테스트 실행 및 결과 조회
 * - 📁 [디렉터리 브라우징 & 권한 실측] GET /admin/fs-tree, POST /admin/test-folder (readRequestBodyBuffer 64KB 제한)
 * - 📥 [감사 로그 & 크래시 리포트] ?preview=1 미리보기, 다운로드, 삭제/비우기 지원 (resolveDataPath('logs') 사용)
 * - 🛡️ [환경변수 무손실 저장] POST /admin/save (1MB 제한) 시 Discord 설정, STORAGE_API_KEY, ENABLE_CRASH_REPORTS 및 SHARED_BOOKS_DIR 보존
 */

import fs from 'fs';
import path from 'path';
import {
  readEnvFile,
  writeEnvFile,
  ensureStorageDirectories,
  isMaskedSecretValue,
  maskSecretValue
} from '../../envManager.js';
import { storageService } from '../../storageService.js';
import { auditLogger } from '../../auditLogger.js';
import { systemMonitor } from '../../systemMonitor.js';
import { validateSafePath } from '../../securityGuard.js';
import { renderAdminSettingsHtml } from '../../adminViews.js';
import { resolveDataPath } from '../../core/fsUtils.js';
import { eventBus } from '../../core/eventBus.js';
import { apiMetrics } from '../../observability/apiMetrics.js';
import { selfTestRunner } from '../../observability/selfTestRunner.js';
import { sendJsonResponse, readRequestBodyBuffer } from '../../httpUtils.js';

/**
 * 바디 한도 초과(413) 여부를 판별합니다.
 * @param {any} err - 발생한 예외
 * @returns {boolean} 413 여부
 */
function isPayloadTooLargeError(err) {
  return Boolean(err?.statusCode === 413 || err?.code === 'PAYLOAD_TOO_LARGE' || String(err?.message || '').includes('한도'));
}

/**
 * 관리자 콘솔의 파일 탐색, 감사 로그, 크래시 리포트, 통합 관제/자가진단 API 및 시스템 설정 저장 요청을 처리합니다.
 * @param {import('http').IncomingMessage} req - HTTP 요청 객체
 * @param {import('http').ServerResponse} res - HTTP 응답 객체
 * @param {string} pathname - 정규화된 요청 경로
 * @param {string} clientIp - 클라이언트 IP 주소
 * @param {string} userAgent - 요청 User-Agent 헤더
 * @param {{ isAdminAuthenticated?: boolean }} [options={}] - 인증 상태 컨텍스트
 * @returns {Promise<boolean>} 라우트 처리 여부
 */
export async function handleAdminSystemRoute(req, res, pathname, clientIp, userAgent, { isAdminAuthenticated = false } = {}) {
  // 1. 실시간 시스템 자원 사용량 (가로 게이지 바용 - 관리자 세션 필수)
  if (req.method === 'GET' && pathname === '/api/admin/system-stats') {
    if (!isAdminAuthenticated) {
      auditLogger.recordAccessLog({
        ip: clientIp,
        userAgent,
        action: '🔒 관리자 세션 만료/미인증 조회',
        target: pathname,
        status: 401,
        alertMinCount: 2,
        alertWindowMs: 60000
      });
      sendJsonResponse(req, res, 401, { error: 'UNAUTHORIZED: 관리자 로그인이 필요합니다.' });
      return true;
    }

    const stats = systemMonitor.getSystemStats();
    sendJsonResponse(req, res, 200, { ok: true, stats });
    return true;
  }

  // 2. API 성능·인프라·저장소 통합 메트릭 조회 (GET /api/admin/metrics)
  if (req.method === 'GET' && pathname === '/api/admin/metrics') {
    if (!isAdminAuthenticated) {
      auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '🚫 미인증 관제 메트릭 조회 차단', target: pathname, status: 401 });
      sendJsonResponse(req, res, 401, { error: 'UNAUTHORIZED: 관리자 로그인이 필요합니다.' });
      return true;
    }

    sendJsonResponse(req, res, 200, {
      ok: true,
      api: apiMetrics.getMetricsSnapshot(),
      infra: systemMonitor.getSystemStats(),
      storage: auditLogger.getStorageMetrics(),
      timestamp: new Date().toISOString()
    });
    return true;
  }

  // 3. 최근 eventBus 관제 이벤트 타임라인 조회 (GET /api/admin/events)
  if (req.method === 'GET' && pathname === '/api/admin/events') {
    if (!isAdminAuthenticated) {
      auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '🚫 미인증 이벤트 타임라인 조회 차단', target: pathname, status: 401 });
      sendJsonResponse(req, res, 401, { error: 'UNAUTHORIZED: 관리자 로그인이 필요합니다.' });
      return true;
    }

    const reqUrl = new URL(req.url, 'http://localhost');
    const limit = Number(reqUrl.searchParams.get('limit') || 30);
    const eventType = reqUrl.searchParams.get('eventType')?.trim() || '';
    const severity = reqUrl.searchParams.get('severity')?.trim() || '';
    const source = reqUrl.searchParams.get('source')?.trim() || '';
    const correlationId = reqUrl.searchParams.get('correlationId')?.trim() || '';

    const events = eventBus.getRecentEvents(limit, {
      ...(eventType ? { eventType } : {}),
      ...(severity ? { severity } : {}),
      ...(source ? { source } : {}),
      ...(correlationId ? { correlationId } : {})
    });

    sendJsonResponse(req, res, 200, {
      ok: true,
      total: events.length,
      events
    });
    return true;
  }

  // 4. 격리 자식 프로세스 기반 서버 자가진단 테스트 러너 (GET/POST /api/admin/self-test)
  if (pathname === '/api/admin/self-test') {
    if (!isAdminAuthenticated) {
      auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '🚫 미인증 자가진단 접근 차단', target: pathname, status: 401 });
      sendJsonResponse(req, res, 401, { error: 'UNAUTHORIZED: 관리자 로그인이 필요합니다.' });
      return true;
    }

    if (req.method === 'GET') {
      sendJsonResponse(req, res, 200, {
        ok: true,
        running: selfTestRunner.isRunning(),
        suites: selfTestRunner.getAvailableSuites(),
        lastResult: selfTestRunner.getLastResult()
      });
      return true;
    }

    if (req.method === 'POST') {
      try {
        const buffer = await readRequestBodyBuffer(req, 1024 * 16);
        const payload = JSON.parse(buffer.toString('utf-8') || '{}');
        const suite = typeof payload.suite === 'string' && payload.suite.trim() ? payload.suite.trim() : 'all';

        const result = await selfTestRunner.runSelfTest({ suite });
        if (result.statusCode === 400 || result.statusCode === 409 || result.statusCode === 404) {
          sendJsonResponse(req, res, result.statusCode, {
            ok: false,
            running: Boolean(result.running),
            error: result.error
          });
          return true;
        }

        auditLogger.recordAccessLog({
          ip: clientIp,
          userAgent,
          action: result.ok ? '🧪 서버 자가진단 통과' : '🧪 서버 자가진단 실패 감지',
          target: `${suite} (${result.pass}/${result.total} PASS, ${result.durationMs}ms)`,
          status: 200,
          user: 'Root Admin'
        });

        sendJsonResponse(req, res, 200, result);
        return true;
      } catch (err) {
        const isTooLarge = isPayloadTooLargeError(err);
        if (isTooLarge) res.setHeader('Connection', 'close');
        sendJsonResponse(req, res, isTooLarge ? 413 : 400, { ok: false, error: err.message });
        return true;
      }
    }
  }

  // 5. Discord 웹훅 URL 및 세부 알림 필터 조회, 저장 및 테스트 발송 (관리자 세션 필수)
  if (pathname === '/api/admin/discord-webhook') {
    if (!isAdminAuthenticated) {
      auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '🚫 미인증 웹훅 설정 접근 차단', target: pathname, status: 401 });
      sendJsonResponse(req, res, 401, { error: 'UNAUTHORIZED: 관리자 로그인이 필요합니다.' });
      return true;
    }

    if (req.method === 'GET') {
      const env = readEnvFile();
      const rawWebhookUrl = env.DISCORD_WEBHOOK_URL || '';
      sendJsonResponse(req, res, 200, {
        ok: true,
        webhookUrl: maskSecretValue(rawWebhookUrl),
        hasWebhook: Boolean(rawWebhookUrl),
        alertTypes: env.DISCORD_ALERT_TYPES || '500,RESOURCE',
        dailyDigest: env.DISCORD_DAILY_DIGEST === 'true'
      });
      return true;
    }

    if (req.method === 'POST') {
      try {
        const buffer = await readRequestBodyBuffer(req, 1024 * 64);
        const payload = JSON.parse(buffer.toString('utf-8') || '{}');
        const { webhookUrl, action, alertTypes, dailyDigest } = payload;

        if (action === 'test') {
          const env = readEnvFile();
          const rawInputUrl = typeof webhookUrl === 'string' ? webhookUrl.trim() : '';
          const targetWebhookUrl = isMaskedSecretValue(rawInputUrl)
            ? (env.DISCORD_WEBHOOK_URL || '').trim()
            : rawInputUrl;

          const targetAlertTypes = alertTypes !== undefined ? alertTypes : (env.DISCORD_ALERT_TYPES || '500,RESOURCE');
          const targetDailyDigest = dailyDigest !== undefined ? dailyDigest : (env.DISCORD_DAILY_DIGEST === 'true');

          const testResult = await systemMonitor.testDiscordWebhook(targetWebhookUrl, {
            alertTypes: targetAlertTypes,
            dailyDigest: targetDailyDigest
          });
          sendJsonResponse(req, res, testResult.ok ? 200 : 400, testResult);
          return true;
        }

        if (action === 'save') {
          const env = readEnvFile();
          const rawInputUrl = typeof webhookUrl === 'string' ? webhookUrl.trim() : '';
          let cleanUrl = rawInputUrl;

          if (isMaskedSecretValue(rawInputUrl)) {
            cleanUrl = (env.DISCORD_WEBHOOK_URL || '').trim();
          } else if (rawInputUrl !== '' && !rawInputUrl.startsWith('https://discord.com/api/webhooks/')) {
            sendJsonResponse(req, res, 400, {
              ok: false,
              error: '올바른 Discord 웹훅 URL 형식이 아닙니다. (https://discord.com/api/webhooks/...)'
            });
            return true;
          }

          let cleanAlertTypes = 'NONE';
          if (Array.isArray(alertTypes)) {
            const filtered = alertTypes.map((s) => String(s).trim()).filter(Boolean);
            cleanAlertTypes = filtered.length > 0 ? filtered.join(',') : 'NONE';
          } else if (typeof alertTypes === 'string') {
            const trimmedTypes = alertTypes.trim();
            cleanAlertTypes = trimmedTypes ? trimmedTypes : 'NONE';
          } else {
            cleanAlertTypes = env.DISCORD_ALERT_TYPES || '500,RESOURCE';
          }

          const isDailyDigest = dailyDigest === true || dailyDigest === 'true';

          writeEnvFile({
            DISCORD_WEBHOOK_URL: cleanUrl,
            DISCORD_ALERT_TYPES: cleanAlertTypes,
            DISCORD_DAILY_DIGEST: isDailyDigest ? 'true' : 'false'
          });

          auditLogger.recordAccessLog({
            ip: clientIp,
            userAgent,
            action: '⚙️ 디스코드 관제 설정 저장',
            target: cleanUrl ? `알림 필터(${cleanAlertTypes}), 정기보고(${isDailyDigest})` : '웹훅 제거',
            status: 200,
            user: 'Root Admin'
          });

          sendJsonResponse(req, res, 200, {
            ok: true,
            message: cleanUrl ? 'Discord 관제 알림 설정이 저장되었습니다.' : 'Discord 웹훅이 제거되었습니다.',
            webhookUrl: maskSecretValue(cleanUrl),
            hasWebhook: Boolean(cleanUrl),
            alertTypes: cleanAlertTypes,
            dailyDigest: isDailyDigest
          });
          return true;
        }

        sendJsonResponse(req, res, 400, { error: '잘못된 액션 요청입니다.' });
        return true;
      } catch (err) {
        const isTooLarge = isPayloadTooLargeError(err);
        if (isTooLarge) res.setHeader('Connection', 'close');
        sendJsonResponse(req, res, isTooLarge ? 413 : 500, { error: err.message });
        return true;
      }
    }
  }

  // 6. 간이 탐색기 디렉터리 트리 조회 API (GET /admin/fs-tree)
  if (req.method === 'GET' && pathname === '/admin/fs-tree') {
    if (!isAdminAuthenticated) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'UNAUTHORIZED' }));
      return true;
    }

    const reqUrl = new URL(req.url, 'http://localhost');
    const targetPath = reqUrl.searchParams.get('path') || '/';
    const treeData = storageService.getDirectoryTree(targetPath);

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(treeData));
    return true;
  }

  // 7. 폴더 권한 실측 검증 API (POST /admin/test-folder)
  if (req.method === 'POST' && pathname === '/admin/test-folder') {
    if (!isAdminAuthenticated) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'UNAUTHORIZED' }));
      return true;
    }

    try {
      const buffer = await readRequestBodyBuffer(req, 1024 * 64);
      const payload = JSON.parse(buffer.toString('utf-8') || '{}');
      const folderPath = payload.folderPath || '';
      const testResult = storageService.testDirectoryPermissions(folderPath);

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(testResult));
    } catch (err) {
      const isTooLarge = isPayloadTooLargeError(err);
      if (!res.headersSent && !res.writableEnded) {
        const headers = isTooLarge
          ? { 'Content-Type': 'application/json; charset=utf-8', Connection: 'close' }
          : { 'Content-Type': 'application/json; charset=utf-8' };
        res.writeHead(isTooLarge ? 413 : 400, headers);
        res.end(JSON.stringify({ error: err.message }));
      }
    }
    return true;
  }

  // 8. 일자별 보안 감사 로그 바로 보기(?preview=1) 및 다운로드 (GET /admin/logs/download)
  if (req.method === 'GET' && pathname === '/admin/logs/download') {
    const reqUrl = new URL(req.url, 'http://localhost');
    const isPreview = reqUrl.searchParams.get('preview') === '1';

    if (!isAdminAuthenticated) {
      if (isPreview) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'UNAUTHORIZED' }));
      } else {
        res.writeHead(302, { Location: '/admin' });
        res.end();
      }
      return true;
    }

    const relFile = reqUrl.searchParams.get('file');

    if (!relFile) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'file 파라미터 누락' }));
      return true;
    }

    const logsDir = resolveDataPath('logs');
    const pathCheck = validateSafePath(logsDir, relFile);
    if (!pathCheck.safe) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'FORBIDDEN' }));
      return true;
    }

    const formattedJson = auditLogger.getFormattedLogContent(relFile);
    if (!formattedJson) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '로그 파일 없음' }));
      return true;
    }

    if (isPreview) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(formattedJson);
      return true;
    }

    const downloadFileName = path.basename(relFile).replace(/\.jsonl$/i, '.json');
    auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '📥 감사 로그 다운로드', target: downloadFileName, status: 200, user: 'Root Admin' });

    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${encodeURIComponent(downloadFileName)}"`
    });
    res.end(formattedJson);
    return true;
  }

  // 9. 일자별 보안 감사 로그 삭제 (GET /admin/logs/delete)
  if (req.method === 'GET' && pathname === '/admin/logs/delete') {
    if (!isAdminAuthenticated) {
      res.writeHead(302, { Location: '/admin' });
      res.end();
      return true;
    }

    const reqUrl = new URL(req.url, 'http://localhost');
    const relFile = reqUrl.searchParams.get('file');

    if (relFile) {
      const logsDir = resolveDataPath('logs');
      const pathCheck = validateSafePath(logsDir, relFile);
      if (pathCheck.safe) {
        auditLogger.deleteLogFile(relFile);
        auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '🗑️ 감사 로그 삭제', target: relFile, status: 200, user: 'Root Admin' });
      }
    }

    res.writeHead(302, { Location: '/admin' });
    res.end();
    return true;
  }

  // 10. 크래시 리포트 바로 보기(?preview=1) 및 다운로드
  if (req.method === 'GET' && pathname.startsWith('/admin/crash-reports/download/')) {
    const reqUrl = new URL(req.url, 'http://localhost');
    const isPreview = reqUrl.searchParams.get('preview') === '1';

    if (!isAdminAuthenticated) {
      if (isPreview) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'UNAUTHORIZED' }));
      } else {
        res.writeHead(302, { Location: '/admin' });
        res.end();
      }
      return true;
    }

    const fileName = decodeURIComponent(pathname.replace('/admin/crash-reports/download/', ''));
    const info = storageService.getCrashReportPath(fileName);
    if (!info) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '리포트 파일 없음' }));
      return true;
    }

    if (isPreview) {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': info.size
      });
      const readStream = fs.createReadStream(info.filePath);
      readStream.pipe(res);
      return true;
    }

    auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '크래시 리포트 다운로드', target: fileName, status: 200, user: 'Root Admin' });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': info.size,
      'Content-Disposition': `attachment; filename="${encodeURIComponent(fileName)}"`
    });
    const readStream = fs.createReadStream(info.filePath);
    readStream.pipe(res);
    return true;
  }

  // 11. 크래시 리포트 단일 삭제
  if (req.method === 'GET' && pathname.startsWith('/admin/crash-reports/delete/')) {
    if (!isAdminAuthenticated) {
      res.writeHead(302, { Location: '/admin' });
      res.end();
      return true;
    }

    const fileName = decodeURIComponent(pathname.replace('/admin/crash-reports/delete/', ''));
    storageService.deleteCrashReport(fileName);
    auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '크래시 리포트 삭제', target: fileName, status: 200, user: 'Root Admin' });
    res.writeHead(302, { Location: '/admin' });
    res.end();
    return true;
  }

  // 12. 크래시 리포트 전체 비우기
  if (req.method === 'GET' && pathname === '/admin/crash-reports/clear') {
    if (!isAdminAuthenticated) {
      res.writeHead(302, { Location: '/admin' });
      res.end();
      return true;
    }

    storageService.clearAllCrashReports();
    auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '크래시 리포트 전체 삭제', target: 'all', status: 200, user: 'Root Admin' });
    res.writeHead(302, { Location: '/admin' });
    res.end();
    return true;
  }

  // 13. 환경변수 전체 파싱 및 영구 저장 (POST /admin/save)
  if (req.method === 'POST' && pathname === '/admin/save') {
    if (!isAdminAuthenticated) {
      res.writeHead(302, { Location: '/admin' });
      res.end();
      return true;
    }

    try {
      const buffer = await readRequestBodyBuffer(req, 1024 * 1024);
      const body = buffer.toString('utf-8');
      const params = new URLSearchParams(body);
      const updates = {};

      // 🌟 [무손실 보존] 기존 env에 저장되어 있던 Discord 관제 3대 설정, STORAGE_API_KEY, ENABLE_CRASH_REPORTS 및 SHARED_BOOKS_DIR 보존
      const currentEnv = readEnvFile();
      if (currentEnv.DISCORD_WEBHOOK_URL) {
        updates.DISCORD_WEBHOOK_URL = currentEnv.DISCORD_WEBHOOK_URL;
      }
      if (currentEnv.DISCORD_ALERT_TYPES !== undefined) {
        updates.DISCORD_ALERT_TYPES = currentEnv.DISCORD_ALERT_TYPES;
      }
      if (currentEnv.DISCORD_DAILY_DIGEST !== undefined) {
        updates.DISCORD_DAILY_DIGEST = currentEnv.DISCORD_DAILY_DIGEST;
      }
      if (currentEnv.STORAGE_API_KEY) {
        updates.STORAGE_API_KEY = currentEnv.STORAGE_API_KEY;
      }
      if (currentEnv.ENABLE_CRASH_REPORTS !== undefined) {
        updates.ENABLE_CRASH_REPORTS = currentEnv.ENABLE_CRASH_REPORTS;
      }
      if (currentEnv.SHARED_BOOKS_DIR !== undefined) {
        updates.SHARED_BOOKS_DIR = currentEnv.SHARED_BOOKS_DIR;
      }

      const port = params.get('PORT')?.trim();
      if (port) updates.PORT = port;

      const host = params.get('HOST')?.trim();
      if (host) updates.HOST = host;

      const tokenFile = params.get('TOKEN_FILE')?.trim();
      if (tokenFile) updates.TOKEN_FILE = tokenFile;

      const readerUrl = params.get('READER_URL')?.trim();
      if (readerUrl) updates.READER_URL = readerUrl;

      const isStorageMode = params.get('STORAGE_MODE') === 'true';
      updates.STORAGE_MODE = isStorageMode ? 'true' : 'false';

      // UI에서는 [공유 서재 관리] 탭으로 통합되었으나 직접 폼 전송 시에는 하위 호환 수용
      if (params.has('SHARED_BOOKS_DIR')) {
        updates.SHARED_BOOKS_DIR = params.get('SHARED_BOOKS_DIR')?.trim() || '';
      }

      const isEnableRootApiKey = params.get('ENABLE_ROOT_API_KEY') === 'true';
      updates.ENABLE_ROOT_API_KEY = isEnableRootApiKey ? 'true' : 'false';

      const isEnforceApiKey = params.get('ENFORCE_STORAGE_API_KEY') === 'true';
      updates.ENFORCE_STORAGE_API_KEY = isEnforceApiKey ? 'true' : 'false';

      const clientId = params.get('GOOGLE_CLIENT_ID')?.trim();
      if (clientId) updates.GOOGLE_CLIENT_ID = clientId;

      const clientSecret = params.get('GOOGLE_CLIENT_SECRET')?.trim();
      if (clientSecret) {
        if (isMaskedSecretValue(clientSecret)) {
          console.warn('🛡️ [AdminSave] 마스킹 문자열로 GOOGLE_CLIENT_SECRET 덮어쓰기 차단');
        } else {
          updates.GOOGLE_CLIENT_SECRET = clientSecret;
        }
      }

      const redirectUri = params.get('GOOGLE_REDIRECT_URI')?.trim();
      if (redirectUri) updates.GOOGLE_REDIRECT_URI = redirectUri;

      const encKey = params.get('TOKEN_ENCRYPTION_KEY')?.trim();
      if (encKey) {
        if (isMaskedSecretValue(encKey)) {
          console.warn('🛡️ [AdminSave] 마스킹 문자열로 TOKEN_ENCRYPTION_KEY 덮어쓰기 차단');
        } else {
          updates.TOKEN_ENCRYPTION_KEY = encKey;
        }
      }

      const origin = params.get('ALLOWED_ORIGIN')?.trim();
      if (origin) updates.ALLOWED_ORIGIN = origin;

      const newAdminPassword = params.get('NEW_ADMIN_PASSWORD')?.trim();
      if (newAdminPassword) {
        if (isMaskedSecretValue(newAdminPassword)) {
          console.warn('🛡️ [AdminSave] 마스킹 문자열로 ADMIN_PASSWORD 덮어쓰기 차단');
        } else {
          updates.ADMIN_PASSWORD = newAdminPassword;
        }
      }

      writeEnvFile(updates);

      if (isStorageMode) {
        ensureStorageDirectories();
      }

      auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '시스템 설정 저장', target: '.env 전체 갱신', status: 200, user: 'Root Admin' });

      const html = renderAdminSettingsHtml(req, '설정이 성공적으로 저장되었습니다!');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    } catch (err) {
      const isTooLarge = isPayloadTooLargeError(err);
      if (!res.headersSent && !res.writableEnded) {
        const html = renderAdminSettingsHtml(req, null, '설정 저장 오류: ' + err.message);
        const headers = isTooLarge
          ? { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' }
          : { 'Content-Type': 'text/html; charset=utf-8' };
        res.writeHead(isTooLarge ? 413 : 500, headers);
        res.end(html);
      }
    }
    return true;
  }

  return false;
}