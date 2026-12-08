/**
 * @file docs/src/demoStore.js
 * @description 정적 데모 단일 상태 저장소(SSOT) 및 인메모리 Mock 백엔드 엔진 (ESM Component)
 * - 모든 상태 읽기·쓰기·시뮬레이션은 이 모듈을 단일 창구로 거칩니다.
 * - window.location.reload() 대신 메모리 상태만 갱신하고, 변경 내역을 반환해 UI 부분 재렌더링을 지원합니다.
 */

import { createInitialDemoData } from './demoData.js';
import { deepClone, getNowKstString, maskDemoSecret } from './demoHtmlUtils.js';

/**
 * 경로 문자열을 유닉스 표준 슬래시 형태로 정규화합니다.
 * @param {string} rawPath - 입력 경로
 * @returns {string} 정규화된 경로
 */
function normalizeVirtualPath(rawPath) {
  const cleaned = String(rawPath || '/').replace(/\\/g, '/').replace(/\/+/g, '/').trim();
  if (!cleaned || cleaned === '/') return '/';
  return cleaned.endsWith('/') ? cleaned.slice(0, -1) : cleaned;
}

/**
 * 데모용 단일 상태 저장소 인스턴스를 생성합니다.
 * @returns {Object} DemoStore 공개 API 객체
 */
export function createDemoStore() {
  let state = createInitialDemoData();

  /**
   * 특정 사용자 폴더의 요약 집계와 목록 카운트를 동기화합니다.
   * @param {string} folderName - 대상 사용자 폴더명
   * @returns {Object|null} 계산된 요약 객체
   */
  function syncUserSummary(folderName) {
    const user = state.users.find((u) => u.folderName === folderName);
    if (!user) return null;

    const lib = state.userLibraries[folderName] || { books: [], orphanFiles: [], tombstones: [] };
    const activeCount = lib.books.filter((b) => b.location === 'books' || b.location === 'both').length;
    const archivedCount = lib.books.filter((b) => b.location === 'archive').length;
    const anomalyCount = lib.books.filter((b) => Array.isArray(b.anomalies) && b.anomalies.length > 0).length;
    const orphanFileCount = lib.orphanFiles.length;
    const tombstoneCount = lib.tombstones.length;
    const totalBooks = lib.books.length;

    user.bookCount = totalBooks;
    user.deviceCount = user.devices.length;
    user.blockedDeviceCount = user.devices.filter((d) => d.status === 'blocked').length;

    return {
      activeCount,
      archivedCount,
      anomalyCount,
      orphanFileCount,
      tombstoneCount,
      totalBooks
    };
  }

  /**
   * 감사 로그(recentLogs)와 저장소 도서 카운트를 최신 상태로 맞춥니다.
   */
  function syncStorageCountsFromLibraries() {
    let activeTotal = 0;
    let archivedTotal = 0;

    state.users.forEach((u) => {
      const lib = state.userLibraries[u.folderName];
      if (!lib) return;
      activeTotal += lib.books.filter((b) => b.location === 'books' || b.location === 'both').length;
      archivedTotal += lib.books.filter((b) => b.location === 'archive').length;
    });

    state.storageMetrics.activeBooksCount = Math.max(activeTotal, 0);
    state.storageMetrics.archivedBooksCount = Math.max(archivedTotal, 0);
    state.storageMetrics.lastCalculatedAt = getNowKstString();
  }

  return {
    /**
     * 현재 데모 상태의 스냅샷을 반환합니다.
     * @returns {Object} 상태 객체 참조
     */
    getState() {
      return state;
    },

    /**
     * 데모 상태를 초기 Mock 데이터로 완전 복원합니다.
     * @returns {Object} 초기화된 상태 객체
     */
    reset() {
      state = createInitialDemoData();
      return state;
    },

    /**
     * 10초 주기 실시간 게이지 변동(CPU/RAM/DISK)을 시뮬레이션합니다.
     * @returns {{ cpu: number, ram: number, disk: number, lastCheckedAt: string }} 최신 게이지 상태
     */
    tickSystemStats() {
      const clamp = (val, min, max) => Math.max(min, Math.min(max, Math.round(val)));
      const deltaCpu = Math.floor(Math.random() * 11) - 5;
      const deltaRam = Math.floor(Math.random() * 5) - 2;
      state.systemStats = {
        cpu: clamp(state.systemStats.cpu + deltaCpu, 12, 86),
        ram: clamp(state.systemStats.ram + deltaRam, 38, 74),
        disk: state.systemStats.disk,
        lastCheckedAt: getNowKstString()
      };
      return deepClone(state.systemStats);
    },

    /**
     * 감사 로그 또는 크래시 리포트의 JSON 프리뷰 데이터를 조회합니다.
     * @param {string} kind - 'log' | 'crash'
     * @param {string} key - 파일 경로 또는 파일명
     * @returns {{ ok: boolean, content: string }} 조회 결과
     */
    getJsonPreview(kind, key) {
      if (kind === 'log') {
        const found = state.logFiles.find((f) => f.relativePath === key);
        if (!found) return { ok: false, content: '❌ 데모 로그 파일을 찾을 수 없습니다.' };
        return { ok: true, content: JSON.stringify(found.previewJson, null, 2) };
      }
      if (kind === 'crash') {
        const found = state.crashReports.find((r) => r.fileName === key);
        if (!found) return { ok: false, content: '❌ 데모 크래시 리포트를 찾을 수 없습니다.' };
        return { ok: true, content: JSON.stringify(found.previewJson, null, 2) };
      }
      return { ok: false, content: '❌ 알 수 없는 미리보기 요청입니다.' };
    },

    /**
     * 데모 감사 로그 아카이브 항목을 메모리에서 삭제합니다.
     * @param {string} relativePath - 대상 상대 경로
     * @returns {boolean} 삭제 성공 여부
     */
    deleteLogFile(relativePath) {
      const prevLen = state.logFiles.length;
      state.logFiles = state.logFiles.filter((f) => f.relativePath !== relativePath);
      return state.logFiles.length !== prevLen;
    },

    /**
     * 데모 크래시 리포트 단건을 메모리에서 삭제합니다.
     * @param {string} fileName - 대상 파일명
     * @returns {boolean} 삭제 성공 여부
     */
    deleteCrashReport(fileName) {
      const prevLen = state.crashReports.length;
      state.crashReports = state.crashReports.filter((r) => r.fileName !== fileName);
      return state.crashReports.length !== prevLen;
    },

    /**
     * 모든 데모 크래시 리포트를 비웁니다.
     * @returns {number} 삭제된 건수
     */
    clearAllCrashReports() {
      const count = state.crashReports.length;
      state.crashReports = [];
      return count;
    },

    /**
     * API 메트릭 새로고침 시 요청 수 및 지연 지표를 소폭 갱신합니다.
     * @returns {Object} 최신 API 메트릭 스냅샷
     */
    refreshMetrics() {
      const snap = state.apiMetrics;
      const bump = Math.floor(Math.random() * 4) + 1;
      snap.totalRequests += bump;
      snap.activeInFlight = Math.floor(Math.random() * 3);
      if (snap.routes.length > 0) {
        snap.routes[0].count += bump;
      }
      snap.errorRatePercent = Number((((snap.error4xx + snap.error5xx) / Math.max(snap.totalRequests, 1)) * 100).toFixed(2));
      return deepClone(snap);
    },

    /**
     * 필터 조건에 맞는 관제 이벤트 목록을 조회합니다.
     * @param {Object} [filters={}] - 필터 옵션
     * @returns {{ totalCount: number, events: Array<Object> }} 필터링된 이벤트 목록
     */
    queryEvents({ severity = '', eventType = '', correlationId = '', hideRoutine = true } = {}) {
      const sevFilter = String(severity || '').trim();
      const typeFilter = String(eventType || '').trim();
      const cidFilter = String(correlationId || '').trim().toLowerCase();

      const matched = state.events.filter((evt) => {
        if (hideRoutine && evt.eventType === 'api.request.completed' && evt.severity === 'info') {
          return false;
        }
        if (sevFilter && evt.severity !== sevFilter) {
          return false;
        }
        if (typeFilter) {
          if (typeFilter.endsWith('.*')) {
            const prefix = typeFilter.slice(0, -1);
            if (!String(evt.eventType || '').startsWith(prefix)) return false;
          } else if (evt.eventType !== typeFilter) {
            return false;
          }
        }
        if (cidFilter && !String(evt.correlationId || '').toLowerCase().includes(cidFilter)) {
          return false;
        }
        return true;
      });

      return {
        totalCount: state.events.length,
        events: deepClone(matched.slice(0, 30))
      };
    },

    /**
     * 선택된 자가진단 스위트 실행을 시뮬레이션하고 이벤트 타임라인에 기록합니다.
     * @param {string} suiteKey - 스위트 키 ('all'|'security'|'storage'|'observability')
     * @returns {Object} 완료된 자가진단 결과 객체
     */
    completeSimulatedSelfTest(suiteKey) {
      const key = state.selfTest.suiteCatalog[suiteKey] ? suiteKey : 'all';
      let result;

      if (key === 'all') {
        const allTests = [
          ...state.selfTest.suiteCatalog.security.tests,
          ...state.selfTest.suiteCatalog.storage.tests,
          ...state.selfTest.suiteCatalog.observability.tests
        ].map((t, idx) => ({ ...t, index: idx + 1 }));

        const totalMs = allTests.reduce((acc, item) => acc + item.durationMs, 0);
        result = {
          ok: true,
          suite: 'all',
          label: '전체 계약 통합 자가진단',
          total: allTests.length,
          pass: allTests.length,
          fail: 0,
          skipped: 0,
          durationMs: Number(totalMs.toFixed(2)),
          finishedAt: new Date().toISOString(),
          tests: allTests,
          rawOutput:
            'TAP version 13\n' +
            allTests.map((t) => `ok ${t.index} - ${t.name} (${t.durationMs.toFixed(2)}ms)`).join('\n') +
            `\n1..${allTests.length}\n# tests ${allTests.length}\n# pass ${allTests.length}\n# fail 0\n`
        };
      } else {
        const entry = state.selfTest.suiteCatalog[key];
        const tests = entry.tests.map((t, idx) => ({ ...t, index: idx + 1 }));
        const totalMs = tests.reduce((acc, item) => acc + item.durationMs, 0);
        result = {
          ok: true,
          suite: key,
          label: entry.label,
          total: tests.length,
          pass: tests.length,
          fail: 0,
          skipped: 0,
          durationMs: Number(totalMs.toFixed(2)),
          finishedAt: new Date().toISOString(),
          tests,
          rawOutput:
            'TAP version 13\n' +
            tests.map((t) => `ok ${t.index} - ${t.name} (${t.durationMs.toFixed(2)}ms)`).join('\n') +
            `\n1..${tests.length}\n# tests ${tests.length}\n# pass ${tests.length}\n# fail 0\n`
        };
      }

      state.selfTest.running = false;
      state.selfTest.lastResult = result;

      state.events.unshift({
        timestamp: new Date().toISOString(),
        severity: 'info',
        eventType: 'admin.selftest.completed',
        source: 'selfTestRunner',
        correlationId: `req_demo_${Date.now().toString(36).slice(-4)}`,
        metadata: { suite: result.suite, pass: result.pass, total: result.total, durationMs: result.durationMs }
      });

      return deepClone(result);
    },

    /**
     * 샘플 신규 키 발급 알림 데이터를 생성합니다.
     * @param {string} [memo='신규 체험 사용자'] - 사용자 메모
     * @param {string} [folderName='user_demo_preview'] - 서재 폴더명
     * @returns {Object} 신규 키 모달 표시 객체
     */
    buildSampleIssuedKeyInfo(memo = '데모 샘플 사용자', folderName = 'user_demo_preview') {
      const randSuffix = Math.random().toString(36).slice(2, 10);
      return {
        memo,
        folderName,
        apiKey: `demo_epub_key_${randSuffix}_readonly`
      };
    },

    /**
     * 신규 데모 사용자를 추가하고 1회성 발급 키 모달 정보를 반환합니다.
     * @param {{ memo: string, quotaMb: number, maxDevices: number }} payload - 생성 입력값
     * @returns {{ ok: boolean, error?: string, user?: Object, newIssuedKeyInfo?: Object }}
     */
    createUser({ memo, quotaMb, maxDevices }) {
      const cleanMemo = String(memo || '').trim();
      if (!cleanMemo) return { ok: false, error: '사용자 메모를 입력해 주세요.' };

      const quota = Math.max(50, Math.min(102400, Number(quotaMb) || 1024));
      const maxDev = Math.max(1, Math.min(50, Number(maxDevices) || 6));
      const folderName = `user_demo_${Date.now().toString(36).slice(-5)}`;

      const newUser = {
        folderName,
        memo: cleanMemo,
        status: 'PENDING',
        remainingHours: 24,
        quotaMb: quota,
        usedMb: 0,
        percent: 0,
        bookCount: 0,
        maxDevices: maxDev,
        deviceCount: 0,
        blockedDeviceCount: 0,
        lastAccessedAt: null,
        devices: []
      };

      state.users.unshift(newUser);
      state.userLibraries[folderName] = { books: [], orphanFiles: [], tombstones: [] };

      return {
        ok: true,
        user: deepClone(newUser),
        newIssuedKeyInfo: this.buildSampleIssuedKeyInfo(cleanMemo, folderName)
      };
    },

    /**
     * 사용자의 저장 용량 한도를 변경합니다.
     * @param {string} folderName - 대상 폴더명
     * @param {number} quotaMb - 새 용량(MB)
     * @returns {boolean} 변경 성공 여부
     */
    updateUserQuota(folderName, quotaMb) {
      const user = state.users.find((u) => u.folderName === folderName);
      if (!user) return false;
      const safeQuota = Math.max(50, Math.min(1024000, Number(quotaMb) || 1024));
      user.quotaMb = safeQuota;
      user.percent = Math.min(100, Math.round((user.usedMb / safeQuota) * 100));
      return true;
    },

    /**
     * 기존 사용자의 API 키 재발급 모달 정보를 반환합니다.
     * @param {string} folderName - 대상 폴더명
     * @returns {Object|null} 발급 키 정보 또는 null
     */
    reissueUserKey(folderName) {
      const user = state.users.find((u) => u.folderName === folderName);
      if (!user) return null;
      return this.buildSampleIssuedKeyInfo(user.memo, user.folderName);
    },

    /**
     * 사용자를 폐기 또는 완전 삭제합니다.
     * @param {string} folderName - 대상 폴더명
     * @param {boolean} deleteFolder - 폴더까지 완전 삭제 여부
     * @returns {{ ok: boolean, message: string }}
     */
    deleteUser(folderName, deleteFolder) {
      const user = state.users.find((u) => u.folderName === folderName);
      if (!user) return { ok: false, message: '대상 사용자를 찾을 수 없습니다.' };

      if (deleteFolder) {
        state.users = state.users.filter((u) => u.folderName !== folderName);
        delete state.userLibraries[folderName];
        syncStorageCountsFromLibraries();
        return { ok: true, message: `'${user.memo}' 서재 및 도서가 데모 상태에서 삭제되었습니다.` };
      }

      user.status = 'REVOKED';
      return { ok: true, message: `'${user.memo}' 사용자의 API 키가 폐기되었습니다. (도서 파일 유지)` };
    },

    /**
     * 특정 기기의 차단 상태를 변경합니다.
     * @param {string} folderName - 사용자 폴더명
     * @param {string} deviceId - 기기 ID
     * @param {boolean} shouldBlock - 차단 여부
     * @returns {Object|null} 갱신된 사용자 객체
     */
    toggleDeviceBlock(folderName, deviceId, shouldBlock) {
      const user = state.users.find((u) => u.folderName === folderName);
      if (!user) return null;
      const device = user.devices.find((d) => d.deviceId === deviceId);
      if (!device) return null;
      device.status = shouldBlock ? 'blocked' : 'active';
      syncUserSummary(folderName);
      return deepClone(user);
    },

    /**
     * 특정 기기를 사용자 목록에서 제거합니다.
     * @param {string} folderName - 사용자 폴더명
     * @param {string} deviceId - 기기 ID
     * @returns {Object|null} 갱신된 사용자 객체
     */
    deleteDevice(folderName, deviceId) {
      const user = state.users.find((u) => u.folderName === folderName);
      if (!user) return null;
      user.devices = user.devices.filter((d) => d.deviceId !== deviceId);
      syncUserSummary(folderName);
      return deepClone(user);
    },

    /**
     * 사용자 최대 허용 기기 한도를 변경합니다.
     * @param {string} folderName - 사용자 폴더명
     * @param {number} maxDevices - 새 최대 기기 수
     * @returns {Object|null} 갱신된 사용자 객체
     */
    updateUserMaxDevices(folderName, maxDevices) {
      const user = state.users.find((u) => u.folderName === folderName);
      if (!user) return null;
      user.maxDevices = Math.max(1, Math.min(50, Number(maxDevices) || 6));
      syncUserSummary(folderName);
      return deepClone(user);
    },

    /**
     * 사용자 서재 상세 모달 데이터를 반환합니다.
     * @param {string} folderName - 대상 폴더명
     * @returns {Object|null} 서재 데이터 스냅샷
     */
    getUserLibraryData(folderName) {
      const user = state.users.find((u) => u.folderName === folderName);
      if (!user) return null;
      const summary = syncUserSummary(folderName);
      const lib = state.userLibraries[folderName] || { books: [], orphanFiles: [], tombstones: [] };
      return {
        ok: true,
        summary,
        books: deepClone(lib.books),
        orphanFiles: deepClone(lib.orphanFiles),
        tombstones: deepClone(lib.tombstones)
      };
    },

    /**
     * 사용자 서재 도서/고아파일/묘비 조작 액션을 인메모리에서 실행합니다.
     * @param {Object} params - 액션 파라미터
     * @returns {{ ok: boolean, message: string, data?: Object }}
     */
    executeLibraryAction({ folderName, action, bookId = '', fileName = '', addToTombstone = false, title = '' }) {
      const lib = state.userLibraries[folderName];
      if (!lib) return { ok: false, message: '대상 서재를 찾을 수 없습니다.' };

      let message = '처리가 완료되었습니다.';

      if (action === 'delete-single-file') {
        lib.orphanFiles = lib.orphanFiles.filter((f) => f.fileName !== fileName);
        message = `임시/잔여 파일 [${fileName}]이(가) 제거되었습니다.`;
      } else if (action === 'remove-tombstone') {
        lib.tombstones = lib.tombstones.filter((t) => t.bookId !== bookId);
        message = `[${title || bookId}] 도서가 삭제 묘비에서 해제되었습니다.`;
      } else {
        const targetBook = lib.books.find((b) => b.bookId === bookId);
        if (!targetBook) return { ok: false, message: '대상 도서를 찾을 수 없습니다.' };

        if (action === 'reset-cfi') {
          targetBook.progress = '0.0%';
          message = `[${targetBook.title}] CFI 및 진도율이 0.0%로 초기화되었습니다.`;
        } else if (action === 'delete-json') {
          targetBook.jsonFiles = [];
          targetBook.anomalies = Array.from(new Set([...(targetBook.anomalies || []), 'JSON_MISSING']));
          message = `[${targetBook.title}] 메타데이터(.json)가 삭제되었습니다.`;
        } else if (action === 'delete-epub') {
          targetBook.epubFiles = [];
          targetBook.anomalies = Array.from(new Set([...(targetBook.anomalies || []), 'EPUB_MISSING']));
          message = `[${targetBook.title}] 본문(.epub) 파일이 삭제되었습니다.`;
        } else if (action === 'delete-covers') {
          targetBook.coverFiles = [];
          targetBook.cloudCoverFileName = '';
          targetBook.anomalies = (targetBook.anomalies || []).filter((a) => a !== 'ORPHAN_COVER_REF');
          message = `[${targetBook.title}] 서버 표지 파일이 삭제되었습니다.`;
        } else if (action === 'delete-all') {
          lib.books = lib.books.filter((b) => b.bookId !== bookId);
          if (addToTombstone) {
            lib.tombstones.unshift({
              bookId,
              title: targetBook.title,
              deletedAt: new Date().toISOString(),
              deviceName: 'Admin Console (Demo)'
            });
          }
          message = `[${targetBook.title}] 도서가 전체 삭제되었습니다.`;
        }
      }

      syncStorageCountsFromLibraries();
      return {
        ok: true,
        message,
        data: this.getUserLibraryData(folderName)
      };
    },

    /**
     * 공유 라이브러리 마스터 스위치를 토글합니다.
     * @param {boolean} enabled - 활성화 여부
     */
    toggleSharedLibraryMaster(enabled) {
      state.sharedFolders.enabled = Boolean(enabled);
    },

    /**
     * 공유 폴더를 추가합니다.
     * @param {{ name: string, path: string }} input - 폴더명 및 경로
     * @returns {{ ok: boolean, message: string }}
     */
    addSharedFolder({ name, path }) {
      const cleanName = String(name || '').trim();
      const cleanPath = normalizeVirtualPath(path);
      if (!cleanName || !cleanPath) {
        return { ok: false, message: '폴더 표시 이름과 서버 실제 경로를 모두 입력해 주세요.' };
      }

      const vfsResult = this.testVirtualDirectory(cleanPath);
      state.sharedFolders.folders.push({
        id: `folder_${Date.now().toString(36)}`,
        name: cleanName,
        path: cleanPath,
        enabled: true,
        readable: vfsResult.readable,
        error: vfsResult.error || '',
        allowedDevices: ['*']
      });
      return { ok: true, message: `'${cleanName}' 공유 폴더가 데모 목록에 등록되었습니다.` };
    },

    /**
     * 공유 폴더의 개별 활성화 스위치를 변경합니다.
     * @param {string} folderId - 폴더 ID
     * @param {boolean} enabled - 활성화 여부
     * @returns {Object|null} 대상 폴더
     */
    toggleSharedFolderEnabled(folderId, enabled) {
      const folder = state.sharedFolders.folders.find((f) => f.id === folderId);
      if (!folder) return null;
      folder.enabled = Boolean(enabled);
      return deepClone(folder);
    },

    /**
     * 공유 폴더의 전체 기기 허용/지정 기기 전용 상태를 토글합니다.
     * @param {string} folderId - 폴더 ID
     * @returns {Object|null} 변경된 폴더 상태
     */
    toggleSharedFolderGlobal(folderId) {
      const folder = state.sharedFolders.folders.find((f) => f.id === folderId);
      if (!folder) return null;
      const isCurrentlyGlobal = Array.isArray(folder.allowedDevices) && folder.allowedDevices.includes('*');
      folder.allowedDevices = isCurrentlyGlobal ? [] : ['*'];
      return {
        folder: deepClone(folder),
        isGlobal: !isCurrentlyGlobal
      };
    },

    /**
     * 공유 폴더를 목록에서 제거합니다.
     * @param {string} folderId - 폴더 ID
     * @returns {boolean} 삭제 성공 여부
     */
    deleteSharedFolder(folderId) {
      const prev = state.sharedFolders.folders.length;
      state.sharedFolders.folders = state.sharedFolders.folders.filter((f) => f.id !== folderId);
      return state.sharedFolders.folders.length !== prev;
    },

    /**
     * 특정 기기에 대한 공유 폴더 접근 권한 칩을 토글합니다.
     * @param {string} folderId - 폴더 ID
     * @param {string} deviceId - 기기 ID
     * @returns {{ ok: boolean, allowed?: boolean, folderName?: string }}
     */
    toggleDeviceFolderAccess(folderId, deviceId) {
      const folder = state.sharedFolders.folders.find((f) => f.id === folderId);
      if (!folder) return { ok: false };

      if (folder.allowedDevices.includes('*')) {
        const allDeviceIds = [];
        state.users.forEach((u) => {
          (u.devices || []).forEach((d) => {
            if (d.deviceId && !allDeviceIds.includes(d.deviceId)) {
              allDeviceIds.push(d.deviceId);
            }
          });
        });
        folder.allowedDevices = allDeviceIds;
      }

      const idx = folder.allowedDevices.indexOf(deviceId);
      const willAllow = idx === -1;
      if (willAllow) folder.allowedDevices.push(deviceId);
      else folder.allowedDevices.splice(idx, 1);

      return { ok: true, allowed: willAllow, folderName: folder.name };
    },

    /**
     * 가상 디렉터리 탐색기에서 특정 경로의 하위 폴더 목록을 조회합니다.
     * @param {string} rawPath - 조회할 가상 경로
     * @returns {{ currentPath: string, parentPath: string|null, directories: Array<Object> }}
     */
    browseVirtualDirectory(rawPath) {
      const normalized = normalizeVirtualPath(rawPath);
      const node = state.virtualFsTree[normalized] || state.virtualFsTree['/'];
      const actualPath = state.virtualFsTree[normalized] ? normalized : '/';
      return {
        currentPath: actualPath,
        parentPath: node.parentPath,
        directories: deepClone(node.directories)
      };
    },

    /**
     * 가상 디렉터리 읽기 권한을 검증합니다.
     * @param {string} rawPath - 검증할 경로
     * @returns {{ readable: boolean, error?: string }}
     */
    testVirtualDirectory(rawPath) {
      const normalized = normalizeVirtualPath(rawPath);
      if (normalized === '/etc' || normalized.endsWith('/restricted')) {
        return { readable: false, error: 'EACCES: 읽기 권한이 없는 시스템/제한 경로입니다(데모 시뮬레이션).' };
      }
      return { readable: true };
    },

    /**
     * Discord 관제 설정을 메모리에 저장합니다.
     * @param {{ webhookUrl: string, alertTypes: string, dailyDigest: boolean }} params - 설정 값
     * @returns {{ ok: boolean, webhookUrl: string, hasWebhook: boolean }}
     */
    saveDiscordSettings({ webhookUrl, alertTypes, dailyDigest }) {
      const trimmed = String(webhookUrl || '').trim();
      const masked = trimmed ? maskDemoSecret(trimmed) : '';
      state.env.DISCORD_WEBHOOK_URL = masked;
      state.env.hasDiscordWebhook = Boolean(trimmed);
      state.env.DISCORD_ALERT_TYPES = String(alertTypes || 'NONE');
      state.env.DISCORD_DAILY_DIGEST = dailyDigest ? 'true' : 'false';

      return {
        ok: true,
        webhookUrl: masked,
        hasWebhook: state.env.hasDiscordWebhook
      };
    },

    /**
     * 주요 `.env` 시스템 설정 폼 저장을 시뮬레이션합니다.
     * @param {Record<string, string>} formValues - 제출된 폼 값
     * @returns {{ ok: boolean, message: string }}
     */
    saveEnvSettings(formValues) {
      state.env.STORAGE_MODE = formValues.STORAGE_MODE === 'true' ? 'true' : 'false';
      state.env.ENFORCE_STORAGE_API_KEY = formValues.ENFORCE_STORAGE_API_KEY === 'true' ? 'true' : 'false';
      state.env.ENABLE_ROOT_API_KEY = formValues.ENABLE_ROOT_API_KEY === 'true' ? 'true' : 'false';
      state.env.PORT = String(formValues.PORT || '3001').trim() || '3001';
      state.env.HOST = String(formValues.HOST || '127.0.0.1').trim() || '127.0.0.1';
      state.env.READER_URL = String(formValues.READER_URL || state.serverMeta.readerUrl).trim();
      state.env.TOKEN_FILE = String(formValues.TOKEN_FILE || './data/token.enc').trim();
      state.env.ALLOWED_ORIGIN = String(formValues.ALLOWED_ORIGIN || '*').trim() || '*';
      state.env.GOOGLE_CLIENT_ID = String(formValues.GOOGLE_CLIENT_ID || '').trim();
      state.env.GOOGLE_REDIRECT_URI = String(formValues.GOOGLE_REDIRECT_URI || state.serverMeta.redirectUri).trim();
      state.serverMeta.redirectUri = state.env.GOOGLE_REDIRECT_URI;
      state.serverMeta.readerUrl = state.env.READER_URL;

      if (formValues.GOOGLE_CLIENT_SECRET) state.env.hasGoogleSecret = true;
      if (formValues.TOKEN_ENCRYPTION_KEY) state.env.hasEncryptionKey = true;

      return {
        ok: true,
        message: '데모 환경 설정이 메모리 상태에 반영되었습니다. (실제 .env 파일에는 쓰지 않음)'
      };
    }
  };
}