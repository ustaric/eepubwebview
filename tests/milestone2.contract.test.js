/**
 * @file tests/milestone2.contract.test.js
 * @description Milestone 2 도메인 분리 · 파사드 경계 · 관리자 라우트 일원화 · 바디 크기 제한 통합 계약 테스트 스위트
 * - 🛡️ [실데이터·로그 격리] DATA_DIR/ENV_FILE_PATH 임시 디렉터리 격리 + auditLogger 스파이 치환으로 운영 ./data 및 ./data/logs 무침범 보장
 */

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-server-m2-'));
const TEST_ENV_PATH = path.join(TEST_DATA_DIR, '.env');
const TEST_SHARED_DIR = path.join(TEST_DATA_DIR, 'shared-library');

process.env.DATA_DIR = TEST_DATA_DIR;
process.env.ENV_FILE_PATH = TEST_ENV_PATH;

/** @type {Awaited<ReturnType<typeof loadAllModules>>} */
let mods;
let origRecordAccessLog;
let origRecordApiKeyUsage;
const recordedAuditLogs = [];

/**
 * 격리 경로 주입 후 Milestone 2 검증 대상 모듈들을 동적 로드합니다.
 * @returns {Promise<Object>} 로드된 모듈 맵
 */
async function loadAllModules() {
  const envManager = await import('../src/envManager.js');
  const storageServiceMod = await import('../src/storageService.js');
  const apiKeyManagerMod = await import('../src/apiKeyManager.js');
  const auditLoggerMod = await import('../src/auditLogger.js');
  const adminSession = await import('../src/core/adminSession.js');
  const systemRoutes = await import('../src/routes/systemRoutes.js');
  const authRoutes = await import('../src/routes/authRoutes.js');
  const storageRoutes = await import('../src/routes/storageRoutes.js');
  const adminController = await import('../src/adminController.js');
  const adminSharedFoldersTab = await import('../src/views/adminSharedFoldersTab.js');

  return {
    envManager,
    storageService: storageServiceMod.storageService,
    storageExports: storageServiceMod,
    apiKeyManager: apiKeyManagerMod.apiKeyManager,
    auditLogger: auditLoggerMod.auditLogger,
    adminSession,
    systemRoutes,
    authRoutes,
    storageRoutes,
    adminController,
    adminSharedFoldersTab
  };
}

/**
 * 실제 라우터 체인을 연결한 경량 테스트 HTTP 서버를 임시 포트로 기동합니다.
 * @returns {Promise<{ server: http.Server, port: number }>}
 */
async function startTestDispatcherServer() {
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    const pathname = reqUrl.pathname;
    const clientIp = '127.0.0.1';
    const userAgent = req.headers['user-agent'] || 'node-test-agent';

    try {
      if (await mods.systemRoutes.handleSystemRoute(req, res, pathname, reqUrl, clientIp, userAgent)) return;
      if (await mods.authRoutes.handleAuthRoute(req, res, pathname, reqUrl, clientIp, userAgent, 'http', `127.0.0.1`)) return;
      if (pathname.startsWith('/admin') || pathname.startsWith('/api/admin/') || pathname === '/api/admin' || pathname === '/settings') {
        if (await mods.adminController.handleAdminRoute(req, res, pathname, clientIp, userAgent)) return;
      }
      if (await mods.storageRoutes.handleStorageRoute(req, res, pathname, reqUrl, clientIp, userAgent)) return;

      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Not Found' }));
    } catch (err) {
      if (!res.headersSent && !res.writableEnded) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { server, port };
}

/**
 * HTTP 요청 전송 헬퍼
 * @param {number} port - 대상 포트
 * @param {string} reqPath - 요청 경로
 * @param {{ method?: string, headers?: Record<string, string>, body?: string | Buffer }} [options={}] - 요청 옵션
 * @returns {Promise<{ status: number, headers: http.IncomingHttpHeaders, body: string }>}
 */
function requestHttp(port, reqPath, { method = 'GET', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode || 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf-8')
        });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

before(async () => {
  mods = await loadAllModules();
  mods.envManager.ensureStorageDirectories();
  fs.mkdirSync(TEST_SHARED_DIR, { recursive: true });
  fs.writeFileSync(path.join(TEST_SHARED_DIR, 'sample_book.epub'), Buffer.from('PK\x03\x04dummy-epub-content'));

  origRecordAccessLog = mods.auditLogger.recordAccessLog;
  origRecordApiKeyUsage = mods.auditLogger.recordApiKeyUsage;
  mods.auditLogger.recordAccessLog = (entry) => {
    recordedAuditLogs.push(entry);
  };
  mods.auditLogger.recordApiKeyUsage = () => {};
});

after(() => {
  if (mods?.auditLogger) {
    if (origRecordAccessLog) mods.auditLogger.recordAccessLog = origRecordAccessLog;
    if (origRecordApiKeyUsage) mods.auditLogger.recordApiKeyUsage = origRecordApiKeyUsage;
  }
  try {
    mods?.apiKeyManager?.flushPendingChanges();
  } catch (_) {}
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

test('1. 아키텍처 경계 감사: 파사드 우회 import, adminController 역참조 및 ./data 상대경로 0건 검증', () => {
  const storageFacadeCheckFiles = [
    'src/routes/storage/storageBookRoutes.js',
    'src/routes/storage/storageRemoteLibraryRoutes.js',
    'src/routes/storage/storageSystemDataRoutes.js',
    'src/routes/systemRoutes.js',
    'src/views/adminSharedFoldersTab.js'
  ];

  for (const relPath of storageFacadeCheckFiles) {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, relPath), 'utf-8');
    assert.equal(
      content.includes('services/storage/'),
      false,
      `${relPath} 파일이 storageService.js 파사드를 우회하고 있습니다.`
    );
  }

  const noAdminControllerImportFiles = [
    'src/domains/identity/apiKeyAuthHelper.js',
    'src/domains/identity/deviceAuthRoutes.js',
    'src/domains/oauth/googleOAuthRoutes.js',
    'src/routes/systemRoutes.js',
    'src/routes/storage/storageAuthGuard.js'
  ];

  for (const relPath of noAdminControllerImportFiles) {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, relPath), 'utf-8');
    assert.equal(
      content.includes('adminController.js'),
      false,
      `${relPath} 파일이 adminController.js를 역참조하고 있습니다.`
    );
  }

  const noRelativeDataFiles = [
    'src/services/storage/remoteLibraryEngine.js',
    'src/views/adminSharedFoldersTab.js'
  ];

  for (const relPath of noRelativeDataFiles) {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, relPath), 'utf-8');
    assert.equal(content.includes('./data/shared_folders.json'), false, `${relPath}에 상대경로 잔존`);
    assert.equal(content.includes("'./data/users'"), false, `${relPath}에 상대경로 잔존`);
  }
});

test('2. storageService 파사드 공유 폴더 설정 격리 저장 및 직렬화 락 검증', async () => {
  mods.storageExports.saveSharedFoldersConfig({
    enabled: true,
    folders: [
      { id: 'f_test', name: '테스트<서재>', path: TEST_SHARED_DIR, enabled: true, allowedDevices: ['*'] }
    ]
  });

  assert.equal(fs.existsSync(path.join(TEST_DATA_DIR, 'shared_folders.json')), true);
  const loaded = mods.storageExports.getSharedFoldersConfig({ STORAGE_MODE: 'true' });
  assert.equal(loaded.folders.length, 1);
  assert.equal(
    mods.storageExports.checkRemoteLibraryAccessible({ STORAGE_MODE: 'true' }, { isRootAdmin: false, deviceId: 'dev_1' }),
    true
  );
  assert.equal(
    mods.storageExports.checkRemoteLibraryAccessible({ STORAGE_MODE: 'false' }, { isRootAdmin: true }),
    false
  );

  // withUserStorageLock 동시 작업 직렬 실행 순서 보장 확인
  const trace = [];
  await Promise.all([
    mods.storageExports.withUserStorageLock('user_lock_test', async () => {
      trace.push('start_1');
      await new Promise((r) => setTimeout(r, 20));
      trace.push('end_1');
    }),
    mods.storageExports.withUserStorageLock('user_lock_test', async () => {
      trace.push('start_2');
      trace.push('end_2');
    })
  ]);
  assert.deepEqual(trace, ['start_1', 'end_1', 'start_2', 'end_2']);
});

test('3. adminSharedFoldersTab XSS 이스케이프 및 storageService 연동 렌더링 검증', () => {
  const html = mods.adminSharedFoldersTab.renderSharedFoldersTab({ STORAGE_MODE: 'true' });
  assert.equal(html.includes('테스트&lt;서재&gt;'), true);
  assert.equal(html.includes('테스트<서재>'), false);
});

test('4. authRoutes (기기 마스터 등록 + 6자리 OTP 발급/교환/재사용 차단) & googleOAuthRoutes 계약 검증', async () => {
  mods.envManager.writeEnvFile({
    STORAGE_MODE: 'true',
    ENFORCE_STORAGE_API_KEY: 'true',
    ENABLE_ROOT_API_KEY: 'false',
    GOOGLE_CLIENT_ID: 'm2-client.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'GOCSPX-m2secret',
    GOOGLE_REDIRECT_URI: 'http://127.0.0.1:3001/auth/google/callback',
    READER_URL: 'https://reader.m2.test'
  });

  const issued = mods.apiKeyManager.issueApiKey({ memo: 'M2독자', quotaMb: 50, maxDevices: 2 });
  const { server, port } = await startTestDispatcherServer();

  try {
    // (a) 1호기 마스터 등록 -> deviceToken 발급
    const regRes = await requestHttp(port, '/api/auth/device/register', {
      method: 'POST',
      headers: {
        'X-API-KEY': issued.apiKey,
        'X-Device-Id': 'master_device_01',
        'X-Device-Name': 'MasterTab'
      }
    });
    assert.equal(regRes.status, 200);
    const regData = JSON.parse(regRes.body);
    assert.equal(regData.ok, true);
    assert.equal(regData.newlyRegistered, true);
    assert.ok(regData.deviceToken && regData.deviceToken.startsWith('dt_'));

    // (b) 6자리 OTP 발급
    const issueRes = await requestHttp(port, '/api/auth/otp/issue', {
      method: 'POST',
      headers: {
        'X-API-KEY': issued.apiKey,
        'X-Device-Id': 'master_device_01',
        'X-Device-Token': regData.deviceToken
      }
    });
    assert.equal(issueRes.status, 200);
    const issueData = JSON.parse(issueRes.body);
    assert.equal(issueData.ok, true);
    assert.equal(issueData.code.length, 6);

    // (c) 게스트 기기 OTP 교환 및 재사용 차단
    const verifyRes = await requestHttp(port, '/api/auth/otp/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: issueData.code,
        deviceId: 'guest_device_02',
        deviceName: 'GuestPhone'
      })
    });
    assert.equal(verifyRes.status, 200);
    const verifyData = JSON.parse(verifyRes.body);
    assert.equal(verifyData.apiKey, issued.apiKey);
    assert.ok(verifyData.deviceToken && verifyData.deviceToken.startsWith('dt_'));

    const replayRes = await requestHttp(port, '/api/auth/otp/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: issueData.code, deviceId: 'guest_device_03' })
    });
    assert.equal(replayRes.status, 400);

    // (d) googleOAuthRoutes: /auth/google 302 리디렉트 & 콜백 XSS 방어 & /api/access-token 키 누락 401
    const oauthJump = await requestHttp(port, '/auth/google');
    assert.equal(oauthJump.status, 302);
    assert.ok(oauthJump.headers.location.includes('accounts.google.com'));

    const oauthErr = await requestHttp(port, '/auth/google/callback?error=%3Cscript%3Ealert(1)%3C/script%3E');
    assert.equal(oauthErr.status, 400);
    assert.equal(oauthErr.body.includes('<script>alert(1)</script>'), false);
    assert.equal(oauthErr.body.includes('&lt;script&gt;'), true);

    const tokenUnauth = await requestHttp(port, '/api/access-token');
    assert.equal(tokenUnauth.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('5. storageRoutes + systemRoutes + adminController 통합 라우팅, 파사드 및 바디 상한(413) 검증', async () => {
  mods.envManager.writeEnvFile({
    ADMIN_PASSWORD: 'm2-admin-password',
    STORAGE_MODE: 'true',
    ENFORCE_STORAGE_API_KEY: 'true',
    ENABLE_CRASH_REPORTS: 'false',
    DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/99999/secretwebhook1234'
  });

  const user = mods.apiKeyManager.issueApiKey({ memo: 'M2스토리지', quotaMb: 50, maxDevices: 2 });
  const { server, port } = await startTestDispatcherServer();

  try {
    // 1) 미인증 스토리지 접근 차단 (401)
    const unauthSnap = await requestHttp(port, '/api/storage/snapshot');
    assert.equal(unauthSnap.status, 401);

    // 2) 마스터 기기 등록 후 도서 메타/EPUB/설정/스냅샷/공유서재 왕복
    const regRes = await requestHttp(port, '/api/auth/device/register', {
      method: 'POST',
      headers: { 'X-API-KEY': user.apiKey, 'X-Device-Id': 'storage_dev_001', 'X-Device-Name': 'ReaderPC' }
    });
    const { deviceToken } = JSON.parse(regRes.body);
    const userHeaders = {
      'X-API-KEY': user.apiKey,
      'X-Device-Id': 'storage_dev_001',
      'X-Device-Token': deviceToken
    };

    const metaPost = await requestHttp(port, '/api/storage/books/test_book_1', {
      method: 'POST',
      headers: { ...userHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookId: 'test_book_1', title: 'M2 테스트 도서', progress: '12.5%', isArchived: false })
    });
    assert.equal(metaPost.status, 200);

    const epubPost = await requestHttp(port, '/api/storage/books/test_book_1/epub', {
      method: 'POST',
      headers: userHeaders,
      body: Buffer.from('PK\x03\x04epub-bytes')
    });
    assert.equal(epubPost.status, 200);

    const snapRes = await requestHttp(port, '/api/storage/snapshot', { headers: userHeaders });
    assert.equal(snapRes.status, 200);
    const snapJson = JSON.parse(snapRes.body);
    assert.equal(snapJson.cloudBooks.length, 1);
    assert.equal(snapJson.remoteLibraryAccessible, true);

    const remoteList = await requestHttp(port, '/api/storage/remote-library', { headers: userHeaders });
    assert.equal(remoteList.status, 200);
    assert.equal(JSON.parse(remoteList.body).totalBooks, 1);

    // 3) systemRoutes /api/health 검증
    const publicHealth = await requestHttp(port, '/api/health');
    assert.equal(publicHealth.status, 200);
    assert.equal(JSON.parse(publicHealth.body).remoteLibraryAccessible, null);

    const authedHealth = await requestHttp(port, '/api/health', { headers: userHeaders });
    assert.equal(authedHealth.status, 200);
    const authedHealthJson = JSON.parse(authedHealth.body);
    assert.equal(authedHealthJson.apiKeyValid, true);
    assert.equal(authedHealthJson.deviceAuthorized, true);
    assert.equal(authedHealthJson.remoteLibraryAccessible, true);

    // 4) 관리자 로그인 ➔ /api/admin/system-stats, /api/admin/discord-webhook, /admin/save & 413 가드
    const unauthStats = await requestHttp(port, '/api/admin/system-stats');
    assert.equal(unauthStats.status, 401);

    const adminToken = mods.adminSession.createAdminSession();
    const adminCookie = `admin_session=${adminToken}`;

    const statsRes = await requestHttp(port, '/api/admin/system-stats', { headers: { Cookie: adminCookie } });
    assert.equal(statsRes.status, 200);
    assert.equal(JSON.parse(statsRes.body).ok, true);

    const webhookGet = await requestHttp(port, '/api/admin/discord-webhook', { headers: { Cookie: adminCookie } });
    assert.equal(webhookGet.status, 200);
    const webhookData = JSON.parse(webhookGet.body);
    assert.equal(webhookData.hasWebhook, true);
    assert.equal(webhookData.webhookUrl.includes('secretwebhook1234'), false);
    assert.equal(webhookData.webhookUrl.includes('••••'), true);

    // 5) POST /admin/save 호출 시 ENABLE_CRASH_REPORTS=false 보존 확인
    const saveRes = await requestHttp(port, '/admin/save', {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'PORT=3001&HOST=127.0.0.1&STORAGE_MODE=true'
    });
    assert.equal(saveRes.status, 200);
    assert.equal(mods.envManager.readEnvFile().ENABLE_CRASH_REPORTS, 'false');

    // 6) adminUserRoutes /admin/users/create 1MB 초과 413 바디 제한 검증
    const oversized = 'memo=' + 'A'.repeat(1024 * 1024 + 128);
    const oversizeRes = await requestHttp(port, '/admin/users/create', {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: oversized
    });
    assert.equal(oversizeRes.status, 413);

    assert.ok(recordedAuditLogs.some((l) => l.status === 401));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});