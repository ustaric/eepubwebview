/**
 * @file tests/milestone1.contract.test.js
 * @description Milestone 1 공통 코어·설정·세션·OAuth·API 키/OTP 격리 회귀 계약 테스트 스위트 (Node 내장 node:test 사용)
 * - 🛡️ [실데이터 격리] os.tmpdir() 임시 디렉터리에 DATA_DIR 및 ENV_FILE_PATH를 격리하여 운영 ./data 무침범 보장
 * - ⏱️ [타이머 누수 검증] 백그라운드 setInterval .unref() 적용으로 테스트 완료 즉시 프로세스 정상 종료 보장
 */

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { EventEmitter } from 'node:events';

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-server-m1-'));
const TEST_ENV_PATH = path.join(TEST_DATA_DIR, '.env');

// 실제 운영 ./data 및 .env를 건드리지 않도록 모듈 로드 전 격리 경로 주입
process.env.DATA_DIR = TEST_DATA_DIR;
process.env.ENV_FILE_PATH = TEST_ENV_PATH;

/** @type {Awaited<ReturnType<typeof loadTargetModules>>} */
let mods;

/**
 * 격리 환경변수 적용 후 테스트 대상 모듈들을 동적 로드합니다.
 * @returns {Promise<Object>} 로드된 테스트 대상 모듈 모음
 */
async function loadTargetModules() {
  const timeUtils = await import('../src/core/timeUtils.js');
  const fsUtils = await import('../src/core/fsUtils.js');
  const htmlUtils = await import('../src/core/htmlUtils.js');
  const envManager = await import('../src/envManager.js');
  const configMod = await import('../config.js');
  const tokenStore = await import('../tokenStore.js');
  const googleAuth = await import('../googleAuth.js');
  const adminSession = await import('../src/core/adminSession.js');
  const httpUtils = await import('../src/httpUtils.js');
  const apiKeyStore = await import('../src/services/apiKey/apiKeyStore.js');
  const apiKeyUserService = await import('../src/services/apiKey/apiKeyUserService.js');
  const apiKeyOtpService = await import('../src/services/apiKey/apiKeyOtpService.js');
  const adminAuthRoutes = await import('../src/routes/admin/adminAuthRoutes.js');

  return {
    timeUtils,
    fsUtils,
    htmlUtils,
    envManager,
    configMod,
    tokenStore,
    googleAuth,
    adminSession,
    httpUtils,
    apiKeyStore,
    apiKeyUserService,
    apiKeyOtpService,
    adminAuthRoutes
  };
}

/**
 * HTTP 테스트 요청 전송 헬퍼
 * @param {number} port - 서버 포트
 * @param {string} reqPath - 요청 경로
 * @param {{ method?: string, headers?: Record<string, string>, body?: string }} [options={}] - 요청 옵션
 * @returns {Promise<{ status: number, headers: http.IncomingHttpHeaders, body: string }>}
 */
function requestHttp(port, reqPath, { method = 'GET', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf-8')
          });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

before(async () => {
  mods = await loadTargetModules();
  mods.envManager.ensureStorageDirectories();
});

after(() => {
  try {
    mods?.apiKeyStore?.flushDirtyApiKeys(true);
  } catch (_) {}
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

test('1. timeUtils / htmlUtils / fsUtils 공용 코어 계약 검증', () => {
  const kst = mods.timeUtils.getKstDateParts(new Date('2026-01-01T15:30:45.000Z'));
  assert.equal(kst.dateStr, '2026-01-02');
  assert.equal(kst.timeStr, '00:30:45');

  const escaped = mods.htmlUtils.escapeHtml(`<script>alert("x&'y")</script>`);
  assert.equal(escaped, '&lt;script&gt;alert(&quot;x&amp;&#39;y&quot;)&lt;/script&gt;');

  const inlineJson = mods.htmlUtils.serializeJsonForInlineScript({ text: '</script>' });
  assert.equal(inlineJson.includes('</script>'), false);

  const sampleJsonPath = mods.fsUtils.resolveDataPath('settings', 'sample.json');
  mods.fsUtils.writeJsonSafely(sampleJsonPath, { ok: true });
  assert.deepEqual(mods.fsUtils.readJsonSafely(sampleJsonPath), { ok: true });
  assert.ok(mods.fsUtils.getDirectorySize(mods.fsUtils.getDataDir()) > 0);
});

test('2. envManager 캐시 동기화, ENABLE_CRASH_REPORTS 보존 및 마스킹 덮어쓰기 차단 검증', () => {
  const { writeEnvFile, readEnvFile, maskSecretValue, getEnvVersion } = mods.envManager;

  const v0 = getEnvVersion();
  writeEnvFile({
    ADMIN_PASSWORD: 'super-secret-password',
    ENABLE_CRASH_REPORTS: 'false',
    DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/123456/abcdefg12345',
    READER_URL: 'https://reader.example.com'
  });

  assert.equal(getEnvVersion(), v0 + 1);
  const env1 = readEnvFile();
  assert.equal(env1.ENABLE_CRASH_REPORTS, 'false');
  assert.equal(env1.ADMIN_PASSWORD, 'super-secret-password');

  // 동일 ms 내 재저장 및 마스킹 문자열 덮어쓰기 방어 검증
  const maskedWebhook = maskSecretValue(env1.DISCORD_WEBHOOK_URL);
  writeEnvFile({
    ADMIN_PASSWORD: '••••••••',
    DISCORD_WEBHOOK_URL: maskedWebhook,
    PORT: '4000'
  });

  const env2 = readEnvFile();
  assert.equal(env2.PORT, '4000');
  assert.equal(env2.ADMIN_PASSWORD, 'super-secret-password');
  assert.equal(env2.DISCORD_WEBHOOK_URL, 'https://discord.com/api/webhooks/123456/abcdefg12345');
  assert.equal(env2.ENABLE_CRASH_REPORTS, 'false');
});

test('3. config 동적 동기화 및 tokenStore 빈 키 방어 / AES-256-GCM 왕복 검증', () => {
  const { writeEnvFile } = mods.envManager;
  const { config } = mods.configMod;
  const { saveRefreshToken, getRefreshToken, hasRefreshToken, deleteRefreshToken } = mods.tokenStore;

  writeEnvFile({ TOKEN_ENCRYPTION_KEY: '' }, { allowClearKeys: ['TOKEN_ENCRYPTION_KEY'] });
  assert.equal(config.security.encryptionKey, '');
  assert.throws(() => saveRefreshToken('1//dummy-refresh-token'), /TOKEN_ENCRYPTION_KEY/);

  writeEnvFile({
    TOKEN_ENCRYPTION_KEY: 'my-strong-test-encryption-key-32bytes',
    GOOGLE_CLIENT_ID: 'client-1.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'GOCSPX-secret1',
    GOOGLE_REDIRECT_URI: 'http://127.0.0.1:3001/auth/google/callback'
  });

  assert.equal(config.google.clientId, 'client-1.apps.googleusercontent.com');
  assert.equal(saveRefreshToken('1//valid-refresh-token'), true);
  assert.equal(hasRefreshToken(), true);
  assert.equal(getRefreshToken(), '1//valid-refresh-token');

  assert.equal(deleteRefreshToken(), true);
  assert.equal(hasRefreshToken(), false);
});

test('4. googleAuth state 1회성 검증 및 동적 자격증명 변경 반영 검증', () => {
  const { writeEnvFile } = mods.envManager;
  const { generateAuthUrl, verifyState } = mods.googleAuth;

  writeEnvFile({
    GOOGLE_CLIENT_ID: 'client-A.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'GOCSPX-secretA',
    GOOGLE_REDIRECT_URI: 'http://127.0.0.1:3001/auth/google/callback'
  });

  const urlA = generateAuthUrl();
  const parsedA = new URL(urlA);
  assert.equal(parsedA.searchParams.get('client_id'), 'client-A.apps.googleusercontent.com');
  const stateA = parsedA.searchParams.get('state');
  assert.equal(verifyState(stateA), true);
  assert.equal(verifyState(stateA), false); // Replay Attack 차단

  writeEnvFile({
    GOOGLE_CLIENT_ID: 'client-B.apps.googleusercontent.com'
  });
  const urlB = generateAuthUrl();
  assert.equal(new URL(urlB).searchParams.get('client_id'), 'client-B.apps.googleusercontent.com');
});

test('5. httpUtils 상수 시간 대조, 동적 READER_URL/XSS 이스케이프 및 바디 상한 검증', async () => {
  const { safeCompareSecret, sendHtmlResponse, readRequestBodyBuffer } = mods.httpUtils;

  assert.equal(safeCompareSecret('abc-123', 'abc-123'), true);
  assert.equal(safeCompareSecret('abc-123', 'abc-124'), false);
  assert.equal(safeCompareSecret('short', 'much-longer-secret'), false);

  mods.envManager.writeEnvFile({ READER_URL: 'https://dynamic-reader.example.com' });

  let statusCaptured = 0;
  let htmlCaptured = '';
  const mockReq = { headers: {} };
  const mockRes = {
    headersSent: false,
    setHeader() {},
    writeHead(code) { statusCaptured = code; },
    end(chunk) { htmlCaptured = String(chunk || ''); }
  };

  sendHtmlResponse(mockReq, mockRes, 400, '<Alert>', '<img src=x onerror=alert(1)>', false);
  assert.equal(statusCaptured, 400);
  assert.equal(htmlCaptured.includes('https://dynamic-reader.example.com'), true);
  assert.equal(htmlCaptured.includes('<img src=x'), false);
  assert.equal(htmlCaptured.includes('&lt;img src=x onerror=alert(1)&gt;'), true);

  // readRequestBodyBuffer 용량 한도 초과 거부 검증
  const fakeReq = new EventEmitter();
  fakeReq.destroy = () => {};
  const bodyPromise = readRequestBodyBuffer(fakeReq, 10);
  fakeReq.emit('data', Buffer.from('0123456789ABCDEF'));
  await assert.rejects(bodyPromise, /초과/);
});

test('6. adminSession 쿠키, 잘못된 인코딩 방어 및 5회 실패 잠금 검증', () => {
  const {
    parseCookies,
    createAdminSession,
    isAuthenticated,
    destroyAdminSession,
    checkLoginRateLimit,
    recordLoginFailure,
    clearLoginFailure
  } = mods.adminSession;

  mods.envManager.writeEnvFile({ ADMIN_PASSWORD: 'admin-pass-123' });

  const malformed = parseCookies({ headers: { cookie: 'bad=%E0%A4%A; admin_session=abc' } });
  assert.equal(malformed.admin_session, 'abc');

  const token = createAdminSession();
  const authedReq = { headers: { cookie: `admin_session=${token}` } };
  assert.equal(isAuthenticated(authedReq), true);
  destroyAdminSession(token);
  assert.equal(isAuthenticated(authedReq), false);

  const testIp = '192.0.2.55';
  clearLoginFailure(testIp);
  for (let i = 0; i < 5; i++) {
    recordLoginFailure(testIp);
  }
  const locked = checkLoginRateLimit(testIp);
  assert.equal(locked.allowed, false);
  assert.equal(locked.waitMinutes, 15);
  clearLoginFailure(testIp);
});

test('7. apiKeyUserService & apiKeyOtpService 격리 스토리지 발급/교환/1회성 파기 검증', () => {
  const { issueApiKey, authenticateApiKey } = mods.apiKeyUserService;
  const { issueDeviceOtp, verifyAndExchangeDeviceOtp } = mods.apiKeyOtpService;

  const issued = issueApiKey({ memo: 'M1테스터', quotaMb: 512, maxDevices: 3 });
  assert.ok(issued.apiKey.startsWith('sk_live_'));
  assert.ok(fs.existsSync(path.join(TEST_DATA_DIR, 'users', issued.folderName, 'books')));

  const auth = authenticateApiKey(issued.apiKey, { activatePending: false });
  assert.equal(auth.authenticated, true);
  assert.equal(auth.user.folderName, issued.folderName);

  const otp = issueDeviceOtp(issued.folderName, issued.apiKey);
  assert.equal(otp.success, true);

  const exchanged = verifyAndExchangeDeviceOtp(otp.code, {
    deviceId: 'dev_test_0001',
    deviceName: 'Test Browser',
    clientIp: '127.0.0.1'
  });
  assert.equal(exchanged.success, true);
  assert.equal(exchanged.apiKey, issued.apiKey);
  assert.ok(exchanged.deviceToken && exchanged.deviceToken.startsWith('dt_'));

  // 동일 OTP 재사용 차단 검증
  const replay = verifyAndExchangeDeviceOtp(otp.code, {
    deviceId: 'dev_test_0002',
    deviceName: 'Attacker',
    clientIp: '127.0.0.1'
  });
  assert.equal(replay.success, false);
});

test('8. adminAuthRoutes HTTP 로그인 ➔ 대시보드 ➔ 로그아웃 계약 검증', async () => {
  mods.envManager.writeEnvFile({
    ADMIN_PASSWORD: 'admin-http-password',
    STORAGE_MODE: 'true'
  });

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    const handled = await mods.adminAuthRoutes.handleAdminAuthRoute(
      req,
      res,
      reqUrl.pathname,
      '127.0.0.1',
      'node-test-agent'
    );
    if (!handled) {
      res.writeHead(404);
      res.end('Not Found');
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const loginPage = await requestHttp(port, '/admin');
    assert.equal(loginPage.status, 200);
    assert.equal(loginPage.body.includes('/admin/login'), true);

    const loginRes = await requestHttp(port, '/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'password=admin-http-password'
    });
    assert.equal(loginRes.status, 302);
    assert.equal(loginRes.headers.location, '/admin');

    const rawSetCookie = Array.isArray(loginRes.headers['set-cookie'])
      ? loginRes.headers['set-cookie'][0]
      : loginRes.headers['set-cookie'];
    assert.ok(rawSetCookie && rawSetCookie.startsWith('admin_session='));
    const sessionCookie = rawSetCookie.split(';')[0];

    const dashboardRes = await requestHttp(port, '/admin', {
      headers: { Cookie: sessionCookie }
    });
    assert.equal(dashboardRes.status, 200);
    assert.equal(dashboardRes.body.includes('EPUB Server 제어 센터'), true);

    const logoutRes = await requestHttp(port, '/admin/logout', {
      headers: { Cookie: sessionCookie }
    });
    assert.equal(logoutRes.status, 302);

    const afterLogout = await requestHttp(port, '/admin', {
      headers: { Cookie: sessionCookie }
    });
    assert.equal(afterLogout.status, 200);
    assert.equal(afterLogout.body.includes('/admin/login'), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});