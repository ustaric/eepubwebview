/**
 * @file tests/milestone3.contract.test.js
 * @description Milestone 3 경량 관제 코어 & 공유 서재 UI 통합 계약 테스트
 * - 🛡️ [실데이터·외부 네트워크 격리] DATA_DIR/ENV_FILE_PATH 임시 디렉터리 격리 및 globalThis.fetch 목킹으로 외부 전송 0건 보장
 */

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-server-m3-'));
const TEST_ENV_PATH = path.join(TEST_DATA_DIR, '.env');
const TEST_LEGACY_SHARED_DIR = path.join(TEST_DATA_DIR, 'legacy-shared');

process.env.DATA_DIR = TEST_DATA_DIR;
process.env.ENV_FILE_PATH = TEST_ENV_PATH;

/** @type {Awaited<ReturnType<typeof loadTargetModules>>} */
let mods;

/**
 * 격리 경로 설정 후 Milestone 3 모듈들을 동적 로드합니다.
 * @returns {Promise<Object>} 로드된 모듈 맵
 */
async function loadTargetModules() {
  const envManager = await import('../src/envManager.js');
  const requestContext = await import('../src/core/requestContext.js');
  const eventBusMod = await import('../src/core/eventBus.js');
  const apiMetricsMod = await import('../src/observability/apiMetrics.js');
  const storageMetricsMod = await import('../src/observability/storageMetrics.js');
  const auditStoreMod = await import('../src/observability/auditStore.js');
  const alertDispatcherMod = await import('../src/observability/alertDispatcher.js');
  const infraMonitorMod = await import('../src/observability/infraMonitor.js');
  const auditLoggerMod = await import('../src/auditLogger.js');
  const systemMonitorMod = await import('../src/systemMonitor.js');
  const storageServiceMod = await import('../src/storageService.js');
  const adminSession = await import('../src/core/adminSession.js');
  const adminController = await import('../src/adminController.js');
  const adminViews = await import('../src/adminViews.js');

  return {
    envManager,
    requestContext,
    eventBus: eventBusMod.eventBus,
    apiMetrics: apiMetricsMod.apiMetrics,
    storageMetricsMod,
    auditStore: auditStoreMod.auditStore,
    auditStoreMod,
    alertDispatcher: alertDispatcherMod.alertDispatcher,
    infraMonitor: infraMonitorMod.infraMonitor,
    auditLogger: auditLoggerMod.auditLogger,
    systemMonitor: systemMonitorMod.systemMonitor,
    storageExports: storageServiceMod,
    adminSession,
    adminController,
    adminViews
  };
}

before(async () => {
  mods = await loadTargetModules();
  mods.envManager.ensureStorageDirectories();
  fs.mkdirSync(TEST_LEGACY_SHARED_DIR, { recursive: true });
});

after(() => {
  try {
    mods?.systemMonitor?.stopMonitoring();
  } catch (_) {}
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

test('1. requestContext correlationId 위생 검증 및 비동기 await 전파 검증', async () => {
  const { runWithRequestContext, getCorrelationId, setRequestContextMeta, getRequestContext } = mods.requestContext;

  assert.equal(getCorrelationId(), null);

  await runWithRequestContext({ correlationId: 'bad\r\ninjection<script>' }, async () => {
    const cid = getCorrelationId();
    assert.ok(cid && cid.startsWith('req_'));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(getCorrelationId(), cid);
  });

  await runWithRequestContext({ correlationId: 'trace_abc_1234', method: 'GET', path: '/api/health' }, async () => {
    setRequestContextMeta({ user: 'Tester' });
    await Promise.resolve();
    assert.equal(getCorrelationId(), 'trace_abc_1234');
    assert.equal(getRequestContext()?.user, 'Tester');
  });
});

test('2. eventBus 구독자 장애 격리 및 최근 이벤트 타임라인 링버퍼 검증', async () => {
  const { eventBus } = mods;
  eventBus.clearRecentEvents();

  // 의도적 장애 주입 테스트 중에는 예상 경고 로그를 캡처하여 검증
  const origWarn = console.warn;
  const capturedWarns = [];
  console.warn = (...args) => capturedWarns.push(args.map(String).join(' '));

  let siblingCalled = false;
  const unsub1 = eventBus.subscribe('test.*', () => {
    throw new Error('sync subscriber failure');
  }, { name: 'brokenSync' });

  const unsub2 = eventBus.subscribe('test.*', async () => {
    throw new Error('async subscriber failure');
  }, { name: 'brokenAsync' });

  const unsub3 = eventBus.subscribe('test.ok', (evt) => {
    siblingCalled = evt.metadata.value === 42;
  }, { name: 'healthySibling' });

  try {
    const published = eventBus.publish({
      eventType: 'test.ok',
      source: 'unit',
      severity: 'info',
      metadata: { value: 42 }
    });

    assert.ok(published.eventId.startsWith('evt_'));
    assert.equal(siblingCalled, true);

    const recent = eventBus.getRecentEvents(10, { eventType: 'test.*' });
    assert.equal(recent.length, 1);
    assert.equal(recent[0].eventType, 'test.ok');

    await new Promise((r) => setTimeout(r, 10));
    assert.ok(capturedWarns.some((w) => w.includes('brokenSync')));
    assert.ok(capturedWarns.some((w) => w.includes('brokenAsync')));
  } finally {
    unsub1();
    unsub2();
    unsub3();
    console.warn = origWarn;
  }
});

test('3. apiMetrics 경로 정규화(카디널리티 방어), 멱등 end() 및 지연시간 분위수 검증', () => {
  const { apiMetrics } = mods;
  apiMetrics.resetApiMetrics();

  assert.equal(apiMetrics.normalizeRoutePattern('/api/storage/books/book_123/epub', 200), '/api/storage/books/:id/epub');
  assert.equal(apiMetrics.normalizeRoutePattern('/wp-login.php', 404), '[UNMATCHED_404]');

  const end1 = apiMetrics.beginRequest({ method: 'GET', pathname: '/api/storage/books/alpha', correlationId: 'cid_1' });
  end1(200);
  end1(500);

  apiMetrics.recordApiRequest({ method: 'GET', pathname: '/api/storage/books/beta', status: 500, durationMs: 2500 });
  apiMetrics.recordApiRequest({ method: 'GET', pathname: '/unknown-bot-scan', status: 404, durationMs: 5 });

  const snap = apiMetrics.getMetricsSnapshot();
  assert.equal(snap.activeInFlight, 0);
  assert.equal(snap.totalRequests, 3);
  assert.equal(snap.error4xx, 1);
  assert.equal(snap.error5xx, 1);

  const bookRoute = snap.routes.find((r) => r.route === '/api/storage/books/:id');
  assert.ok(bookRoute);
  assert.equal(bookRoute.count, 2);
  assert.equal(bookRoute.error5xx, 1);
  assert.ok(bookRoute.p95Ms >= 2500);
});

test('4. auditLogger + auditStore + storageMetrics 격리 데이터 저장/조회/삭제 및 correlationId 추적 검증', async () => {
  mods.auditStore.resetInMemoryLogs();
  mods.storageMetricsMod.invalidateStorageMetricsCache();
  mods.envManager.writeEnvFile({ STORAGE_MODE: 'true', DISCORD_WEBHOOK_URL: '' });

  await mods.requestContext.runWithRequestContext({ correlationId: 'cid_audit_200' }, () => {
    mods.auditLogger.recordAccessLog({
      ip: '127.0.0.1',
      action: '정상 조회',
      target: 'token=secret123456',
      status: 200,
      user: 'Tester'
    });
  });
  assert.equal(mods.auditLogger.getLogFilesList().length, 0);

  await mods.requestContext.runWithRequestContext({ correlationId: 'cid_audit_403' }, () => {
    mods.auditLogger.recordAccessLog({
      ip: '10.0.0.1',
      action: '비인가 차단',
      target: '/etc/passwd',
      status: 403,
      user: 'Attacker'
    });
  });

  const recent = mods.auditLogger.getRecentLogs();
  assert.equal(recent.length, 2);
  assert.equal(recent[0].correlationId, 'cid_audit_403');
  assert.equal(recent[1].correlationId, 'cid_audit_200');
  assert.equal(recent[1].target.includes('secret123456'), false);

  const files = mods.auditLogger.getLogFilesList();
  assert.equal(files.length, 1);
  const jsonContent = mods.auditLogger.getFormattedLogContent(files[0].relativePath);
  const parsed = JSON.parse(jsonContent);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].correlationId, 'cid_audit_403');

  assert.equal(mods.auditLogger.deleteLogFile(files[0].relativePath), true);
  assert.equal(mods.auditLogger.getLogFilesList().length, 0);

  fs.writeFileSync(path.join(TEST_DATA_DIR, 'books', 'sample_b1.json'), JSON.stringify({ bookId: 'sample_b1' }));
  const metrics = mods.auditLogger.getStorageMetrics(true);
  assert.equal(metrics.activeBooksCount, 1);
});

test('5. alertDispatcher 단일 쿨다운·임계치 및 1KB 초과 첨부 분기 검증 (mock fetch)', async () => {
  const origFetch = globalThis.fetch;
  const fetchCalls = [];
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    return { ok: true, status: 204 };
  };

  try {
    mods.alertDispatcher.resetAlertDispatcherState();
    mods.envManager.writeEnvFile({
      DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/111111/testtoken9999',
      DISCORD_ALERT_TYPES: '403,500,RESOURCE',
      DISCORD_DAILY_DIGEST: 'true'
    });

    mods.auditLogger.recordAccessLog({
      ip: '203.0.113.9',
      action: '반복 차단',
      target: '/admin/secret',
      status: 403,
      alertMinCount: 2,
      alertWindowMs: 60000
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(fetchCalls.length, 0);

    mods.auditLogger.recordAccessLog({
      ip: '203.0.113.9',
      action: '반복 차단',
      target: '/admin/secret',
      status: 403,
      alertMinCount: 2,
      alertWindowMs: 60000
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(fetchCalls.length, 1);

    const payloadSmall = JSON.parse(fetchCalls[0].init.body);
    assert.equal(payloadSmall.embeds[0].fields[0].name, '🎯 이벤트 / 동작');

    await mods.systemMonitor.sendSecurityAlert({
      path: '/api/storage/books/big',
      error: 'E'.repeat(1500),
      status: 500,
      ip: '203.0.113.10'
    });
    assert.equal(fetchCalls.length, 2);
    assert.equal(fetchCalls[1].init.body instanceof FormData, true);

    const dupSent = await mods.systemMonitor.sendSecurityAlert({
      path: '/api/storage/books/big',
      error: 'E'.repeat(1500),
      status: 500,
      ip: '203.0.113.10'
    });
    assert.equal(dupSent, false);
    assert.equal(fetchCalls.length, 2);

    mods.systemMonitor.startMonitoring();
    const stats = mods.systemMonitor.getSystemStats();
    assert.equal(typeof stats.cpu, 'number');
    assert.equal(typeof stats.ram, 'number');
    const testResult = await mods.systemMonitor.testDiscordWebhook(
      'https://discord.com/api/webhooks/111111/testtoken9999',
      { alertTypes: '500,RESOURCE', dailyDigest: true }
    );
    assert.equal(testResult.ok, true);
    mods.systemMonitor.stopMonitoring();
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('6. SHARED_BOOKS_DIR 1회성 마이그레이션(삭제 후 재부활 방지) 및 시스템 설정 UI 통합 검증', async () => {
  const sharedCfgPath = path.join(TEST_DATA_DIR, 'shared_folders.json');
  if (fs.existsSync(sharedCfgPath)) fs.unlinkSync(sharedCfgPath);

  // 1) shared_folders.json 미존재 시 최초 1회만 SHARED_BOOKS_DIR 자동 이관
  const migrated = mods.storageExports.getSharedFoldersConfig({ SHARED_BOOKS_DIR: TEST_LEGACY_SHARED_DIR });
  assert.equal(migrated.folders.length, 1);
  assert.equal(migrated.folders[0].id, 'default');
  assert.equal(fs.existsSync(sharedCfgPath), true);

  // 2) 관리자가 모든 폴더를 비워 저장하면 재호출 시에도 default 폴더가 부활하지 않아야 함
  mods.storageExports.saveSharedFoldersConfig({ enabled: true, folders: [] });
  const afterClear = mods.storageExports.getSharedFoldersConfig({ SHARED_BOOKS_DIR: TEST_LEGACY_SHARED_DIR });
  assert.equal(afterClear.folders.length, 0);

  // 3) 시스템 설정 탭에 중복 SHARED_BOOKS_DIR 입력칸이 제거되고 공유 서재 이동 안내가 표시됨
  mods.envManager.writeEnvFile({
    ADMIN_PASSWORD: 'm3-password',
    STORAGE_MODE: 'true',
    SHARED_BOOKS_DIR: TEST_LEGACY_SHARED_DIR
  });

  const html = mods.adminViews.renderAdminSettingsHtml({
    headers: { host: '127.0.0.1:3001' }
  });
  assert.equal(html.includes('input-shared-books-dir'), false);
  assert.equal(html.includes('공유 서재로 이동'), true);

  // 4) POST /admin/save 호출 시 폼에 SHARED_BOOKS_DIR이 없어도 기존 .env 값 보존
  const token = mods.adminSession.createAdminSession();
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    await mods.adminController.handleAdminRoute(req, res, reqUrl.pathname, '127.0.0.1', 'node-test');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const saveRes = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/admin/save',
          method: 'POST',
          headers: {
            Cookie: `admin_session=${token}`,
            'Content-Type': 'application/x-www-form-urlencoded'
          }
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf-8') }));
        }
      );
      req.on('error', reject);
      req.write('PORT=3001&HOST=127.0.0.1&STORAGE_MODE=true');
      req.end();
    });

    assert.equal(saveRes.status, 200);
    assert.equal(mods.envManager.readEnvFile().SHARED_BOOKS_DIR, TEST_LEGACY_SHARED_DIR);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});