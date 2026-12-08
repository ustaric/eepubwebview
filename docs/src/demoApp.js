/**
 * @file docs/src/demoApp.js
 * @description 정적 데모 관리자 대시보드 오케스트레이터 파사드 (ESM Component Facade)
 * - demoStore(SSOT)와 demoRenderers(Pure View)를 단방향으로 연결합니다.
 * - 탭 전환, 10초 게이지 시뮬레이션, 자가진단 비동기 락/실행, 이벤트 필터, 모달 상호작용,
 *   폼 제출 가로채기 및 Read-Only 안전 가드를 단일 파이프라인에서 제어합니다.
 */

import { createDemoStore } from './demoStore.js';
import {
  escapeHtml,
  copyTextToClipboard,
  formatMsValue,
  formatKstDateTime
} from './demoHtmlUtils.js';
import {
  renderAlertBannerHtml,
  renderDashboardTabHtml,
  renderUsersTabHtml,
  renderSharedFoldersTabHtml,
  renderSettingsTabHtml,
  renderAllModalsShellHtml,
  renderSelfTestRowsHtml,
  renderApiRouteRowsHtml,
  renderEventTimelineRowsHtml,
  renderUserDevicesModalBodyHtml,
  renderUserLibraryBooksHtml,
  renderUserLibraryTombstonesHtml,
  renderFolderPickerListHtml
} from './demoRenderers.js';

const VALID_TABS = ['dashboard', 'users', 'shared-folders', 'settings'];
const DEMO_TAB_STORAGE_KEY = 'epub_admin_demo_tab';

/**
 * 하단 플로팅 토스트 알림을 표출합니다.
 * @param {string} msg - 안내 문구
 */
function showFloatingToast(msg) {
  let toast = document.getElementById('admin-floating-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'admin-floating-toast';
    toast.style.cssText =
      'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#10b981;color:white;padding:10px 20px;border-radius:8px;font-size:13.5px;font-weight:600;box-shadow:0 10px 25px rgba(0,0,0,0.5);z-index:99999;transition:opacity 0.3s;max-width:90vw;text-align:center;';
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.style.opacity = '1';
  clearTimeout(window.__adminToastTimer);
  window.__adminToastTimer = setTimeout(() => {
    toast.style.opacity = '0';
  }, 2400);
}

/**
 * 데모 JSON 데이터를 브라우저 파일로 즉시 다운로드합니다.
 * @param {string} filename - 저장할 파일명
 * @param {string} jsonText - JSON 문자열
 */
function triggerDemoJsonDownload(filename, jsonText) {
  try {
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename || 'demo-sample.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showFloatingToast(`📥 데모 샘플 파일(${filename})을 내려받았습니다.`);
  } catch (_) {
    showFloatingToast('⚠️ 현재 브라우저 환경에서 다운로드를 시작할 수 없습니다.');
  }
}

/**
 * 정적 데모 애플리케이션을 부트스트랩하고 라이프사이클을 바인딩합니다.
 */
function initStaticAdminDemo() {
  const store = createDemoStore();

  const uiState = {
    activeTab: 'dashboard',
    alertBanner: null,
    selectedUserFolder: null,
    activeDeviceModalFolder: null,
    activeLibraryFolder: null,
    activeLibraryMemo: '',
    activeLibraryData: null,
    libModalTab: 'books',
    eventFilters: {
      severity: '',
      eventType: '',
      correlationId: '',
      hideRoutine: true
    },
    displayedEvents: [],
    isSelfTestInFlight: false,
    selfTestTimerId: null,
    systemStatsTimerId: null,
    fsNav: {
      currentPath: '/',
      parentPath: null,
      targetInputId: 'new-folder-path'
    }
  };

  /**
   * 상단 알림 배너 영역을 갱신합니다.
   * @param {{ type: 'success'|'error', message: string }|null} banner - 배너 객체
   */
  function setAlertBanner(banner) {
    uiState.alertBanner = banner;
    const bannerEl = document.getElementById('demo-alert-banner');
    if (bannerEl) {
      bannerEl.innerHTML = renderAlertBannerHtml(banner);
    }
  }

  /**
   * STORAGE_MODE 상태에 맞춰 상단 4단 탭 버튼 가시성을 동기화합니다.
   */
  function syncTabNavVisibility() {
    const isStorageMode = store.getState().env.STORAGE_MODE === 'true';
    const usersBtn = document.getElementById('tab-btn-users');
    const sharedBtn = document.getElementById('tab-btn-shared-folders');

    if (usersBtn) usersBtn.style.display = isStorageMode ? 'flex' : 'none';
    if (sharedBtn) sharedBtn.style.display = isStorageMode ? 'flex' : 'none';

    if (!isStorageMode && (uiState.activeTab === 'users' || uiState.activeTab === 'shared-folders')) {
      switchAdminTab('settings');
    }
  }

  /**
   * 지정한 탭으로 전환하고 상태를 안전하게 저장합니다.
   * @param {string} tabName - 'dashboard' | 'users' | 'shared-folders' | 'settings'
   */
  function switchAdminTab(tabName) {
    const targetTab = VALID_TABS.includes(tabName) ? tabName : 'dashboard';
    uiState.activeTab = targetTab;

    VALID_TABS.forEach((t) => {
      const btn = document.getElementById(`tab-btn-${t}`);
      const content = document.getElementById(`tab-content-${t}`);
      if (btn) btn.classList.toggle('active', t === targetTab);
      if (content) content.classList.toggle('active', t === targetTab);
    });

    try {
      localStorage.setItem(DEMO_TAB_STORAGE_KEY, targetTab);
    } catch (_) {}
  }

  /**
   * 대시보드 탭 전체를 렌더링하고 이벤트 뷰 상태를 동기화합니다.
   */
  function renderDashboardSection() {
    const container = document.getElementById('tab-content-dashboard');
    if (!container) return;
    const state = store.getState();
    const queryResult = store.queryEvents(uiState.eventFilters);
    uiState.displayedEvents = queryResult.events;
    container.innerHTML = renderDashboardTabHtml(state, {
      ...queryResult,
      filters: uiState.eventFilters
    });
  }

  /**
   * 사용자 관리 탭을 렌더링합니다.
   */
  function renderUsersSection() {
    const container = document.getElementById('tab-content-users');
    if (!container) return;
    const state = store.getState();
    if (
      uiState.selectedUserFolder &&
      !state.users.some((u) => u.folderName === uiState.selectedUserFolder)
    ) {
      uiState.selectedUserFolder = null;
    }
    container.innerHTML = renderUsersTabHtml(state, uiState.selectedUserFolder);
  }

  /**
   * 공유 서재 관리 탭을 렌더링합니다.
   */
  function renderSharedFoldersSection() {
    const container = document.getElementById('tab-content-shared-folders');
    if (!container) return;
    container.innerHTML = renderSharedFoldersTabHtml(store.getState());
  }

  /**
   * 시스템 설정 탭을 렌더링합니다.
   */
  function renderSettingsSection() {
    const container = document.getElementById('tab-content-settings');
    if (!container) return;
    container.innerHTML = renderSettingsTabHtml(store.getState());
  }

  /**
   * 전체 4개 탭 및 상단 탭바·배너를 최신 상태로 렌더링합니다.
   */
  function renderAllTabs() {
    syncTabNavVisibility();
    renderDashboardSection();
    renderUsersSection();
    renderSharedFoldersSection();
    renderSettingsSection();
  }

  /**
   * 모달을 엽니다.
   * @param {string} modalId - 모달 DOM ID
   */
  function openModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.add('active');
  }

  /**
   * 모달을 닫습니다.
   * @param {string} modalId - 모달 DOM ID
   */
  function closeModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.remove('active');
  }

  /**
   * JSON 미리보기 모달을 열어 내용을 표출합니다.
   * @param {string} title - 모달 헤더 제목
   * @param {string} content - JSON 문자열
   */
  function openJsonPreviewModal(title, content) {
    const titleEl = document.getElementById('json-preview-title');
    const preEl = document.getElementById('json-preview-content');
    if (titleEl) titleEl.textContent = title || '📄 JSON 바로 보기';
    if (preEl) preEl.textContent = content || '';
    openModal('modal-json-preview');
  }

  /**
   * 1회성 신규 API 키 발급 안내 모달을 열어 보여줍니다.
   * @param {{ memo: string, folderName: string, apiKey: string }} keyInfo - 발급 키 정보
   */
  function openNewKeyAlertModal(keyInfo) {
    const descEl = document.getElementById('new-key-alert-desc');
    const keyTextEl = document.getElementById('text-new-issued-key');
    const serverUrlEl = document.getElementById('new-key-server-url');
    const copyBtn = document.getElementById('btn-copy-new-issued-key');

    if (descEl) {
      descEl.innerHTML = `<strong>${escapeHtml(keyInfo.memo)}</strong> (${escapeHtml(keyInfo.folderName)}) 서재에 접근할 API 키입니다.`;
    }
    if (keyTextEl) keyTextEl.textContent = keyInfo.apiKey;
    if (copyBtn) copyBtn.dataset.copyValue = keyInfo.apiKey;
    if (serverUrlEl) serverUrlEl.textContent = store.getState().serverMeta.currentServerUrl;

    openModal('modal-new-key-alert');
  }

  /**
   * 상단 실시간 게이지 DOM만 경량으로 갱신합니다.
   */
  function updateSystemGaugeDom() {
    const stats = store.tickSystemStats();
    const applyBar = (barId, valId, percent) => {
      const bar = document.getElementById(barId);
      const val = document.getElementById(valId);
      if (!bar || !val) return;
      bar.style.width = `${percent}%`;
      val.textContent = `${percent}%`;
      if (percent >= 80) {
        bar.className = 'gauge-bar bar-alert';
        val.className = 'gauge-val gauge-alert';
      } else {
        bar.className = 'gauge-bar bar-normal';
        val.className = 'gauge-val';
      }
    };

    applyBar('gauge-cpu-bar', 'gauge-cpu-val', stats.cpu);
    applyBar('gauge-ram-bar', 'gauge-ram-val', stats.ram);
    applyBar('gauge-disk-bar', 'gauge-disk-val', stats.disk);

    const timeEl = document.getElementById('gauge-sync-time');
    if (timeEl) timeEl.textContent = `산출(KST): ${stats.lastCheckedAt}`;
  }

  /**
   * API 성능 위젯의 수치 및 라우트 테이블을 최신 상태로 갱신합니다.
   */
  function refreshApiMetricsView() {
    const api = store.refreshMetrics();
    const inflightEl = document.getElementById('obs-metrics-inflight');
    const totalEl = document.getElementById('obs-metrics-total');
    const errRateEl = document.getElementById('obs-metrics-error-rate');
    const errCntEl = document.getElementById('obs-metrics-error-counts');
    const avgEl = document.getElementById('obs-metrics-avg');
    const p95El = document.getElementById('obs-metrics-p95');
    const p99El = document.getElementById('obs-metrics-p99');
    const tbody = document.getElementById('obs-metrics-tbody');

    if (inflightEl) inflightEl.textContent = `동시 요청 ${Number(api.activeInFlight) || 0}`;
    if (totalEl) totalEl.textContent = String(Number(api.totalRequests) || 0);
    if (errRateEl) {
      errRateEl.textContent = `${formatMsValue(api.errorRatePercent)}%`;
      errRateEl.style.color = (Number(api.error5xx) || 0) > 0 ? '#f87171' : '#34d399';
    }
    if (errCntEl) errCntEl.textContent = `${Number(api.error4xx) || 0} / ${Number(api.error5xx) || 0}`;
    if (avgEl) avgEl.innerHTML = `${formatMsValue(api.avgMs)} <span style="font-size:11px;font-weight:normal;color:var(--text-muted);">ms</span>`;
    if (p95El) {
      p95El.innerHTML = `${formatMsValue(api.p95Ms)} <span style="font-size:11px;font-weight:normal;color:var(--text-muted);">ms</span>`;
      p95El.style.color = (Number(api.p95Ms) || 0) >= 2000 ? '#fbbf24' : '#38bdf8';
    }
    if (p99El) p99El.textContent = `P99: ${formatMsValue(api.p99Ms)} ms`;
    if (tbody) tbody.innerHTML = renderApiRouteRowsHtml(api.routes);
  }

  /**
   * 관제 이벤트 타임라인 필터를 읽고 테이블만 부분 갱신합니다.
   */
  function refreshEventsTimelineView() {
    const sevEl = document.getElementById('obs-events-severity');
    const typeEl = document.getElementById('obs-events-type');
    const cidEl = document.getElementById('obs-events-cid');
    const hideEl = document.getElementById('obs-events-hide-routine');

    uiState.eventFilters = {
      severity: sevEl ? sevEl.value : uiState.eventFilters.severity,
      eventType: typeEl ? typeEl.value : uiState.eventFilters.eventType,
      correlationId: cidEl ? cidEl.value.trim() : uiState.eventFilters.correlationId,
      hideRoutine: hideEl ? Boolean(hideEl.checked) : uiState.eventFilters.hideRoutine
    };

    const result = store.queryEvents(uiState.eventFilters);
    uiState.displayedEvents = result.events;

    const countBadge = document.getElementById('obs-events-count');
    if (countBadge) {
      countBadge.textContent = `표시 ${result.events.length}건 / 수신 ${result.totalCount}건`;
    }

    const tbody = document.getElementById('obs-events-tbody');
    if (tbody) {
      tbody.innerHTML = renderEventTimelineRowsHtml(result.events);
    }
  }

  /**
   * 자가진단 실행 UI 잠금 상태를 제어하고 결과를 반영합니다.
   */
  function runSimulatedSelfTest() {
    if (uiState.isSelfTestInFlight) {
      showFloatingToast('⏳ 이미 자가진단이 실행 중입니다.');
      return;
    }

    const suiteSelect = document.getElementById('obs-selftest-suite');
    const runBtn = document.getElementById('obs-selftest-run-btn');
    const badge = document.getElementById('obs-selftest-status-badge');
    const suiteKey = suiteSelect ? suiteSelect.value : 'all';

    uiState.isSelfTestInFlight = true;
    store.getState().selfTest.running = true;

    if (suiteSelect) suiteSelect.disabled = true;
    if (runBtn) {
      runBtn.disabled = true;
      runBtn.textContent = '⏳ 실행 중...';
    }
    if (badge) {
      badge.className = 'badge badge-warning';
      badge.textContent = '⏳ 실행 중...';
    }

    clearTimeout(uiState.selfTestTimerId);
    uiState.selfTestTimerId = setTimeout(() => {
      const result = store.completeSimulatedSelfTest(suiteKey);
      uiState.isSelfTestInFlight = false;

      if (suiteSelect) suiteSelect.disabled = false;
      if (runBtn) {
        runBtn.disabled = false;
        runBtn.textContent = '▶ 자가진단 실행';
      }
      if (badge) {
        badge.className = result.ok ? 'badge badge-success' : 'badge badge-error';
        badge.textContent = result.ok
          ? `✔ 통과 (${result.pass}/${result.total})`
          : `❌ 실패 (${result.fail}건)`;
      }

      const summaryEl = document.getElementById('obs-selftest-summary');
      const tbodyEl = document.getElementById('obs-selftest-tbody');
      const rawPreEl = document.getElementById('obs-selftest-raw-output');

      if (summaryEl) {
        summaryEl.textContent =
          `스위트: ${result.label || result.suite} | 통과 ${result.pass}/${result.total} · 실패 ${result.fail} · 스킵 ${result.skipped} | 소요 ${formatMsValue(result.durationMs)}ms | 완료(KST): ${formatKstDateTime(result.finishedAt, false)}`;
      }
      if (tbodyEl) tbodyEl.innerHTML = renderSelfTestRowsHtml(result);
      if (rawPreEl) rawPreEl.textContent = result.rawOutput || '';

      refreshApiMetricsView();
      refreshEventsTimelineView();
      showFloatingToast(`✔ 자가진단(${result.label}) 시뮬레이션 완료`);
    }, 900);
  }

  /**
   * 특정 사용자를 선택 상태로 지정하고 사용자 테이블 UI를 갱신합니다.
   * @param {string} folderName - 대상 폴더명
   */
  function selectUser(folderName) {
    uiState.selectedUserFolder = folderName;
    renderUsersSection();
  }

  /**
   * 등록 기기 관리 모달을 열고 기기 목록을 렌더링합니다.
   * @param {string} folderName - 대상 사용자 폴더명
   */
  function openUserDevicesModal(folderName) {
    const user = store.getState().users.find((u) => u.folderName === folderName);
    if (!user) return;
    uiState.activeDeviceModalFolder = folderName;

    const labelEl = document.getElementById('devices-user-label');
    const countEl = document.getElementById('devices-count-pill');
    const listEl = document.getElementById('devices-list-container');

    if (labelEl) labelEl.textContent = `${user.memo} (${user.folderName})`;
    if (countEl) countEl.textContent = `등록 ${(user.devices || []).length}대 / 최대 ${user.maxDevices || 6}대`;
    if (listEl) listEl.innerHTML = renderUserDevicesModalBodyHtml(user);

    openModal('modal-user-devices');
  }

  /**
   * 서재 도서·묘비 모달의 도서 및 묘비 리스트를 렌더링합니다.
   */
  function renderActiveUserLibraryViews() {
    const data = uiState.activeLibraryData;
    if (!data) return;

    const s = data.summary || {};
    const pillsEl = document.getElementById('lib-modal-summary-pills');
    const btnTomb = document.getElementById('lib-tab-btn-tombstones');
    const booksBox = document.getElementById('lib-books-container');
    const tombBox = document.getElementById('lib-tombstones-container');

    if (pillsEl) {
      pillsEl.innerHTML =
        `<span class="badge badge-info">활성 ${s.activeCount || 0}권</span>` +
        `<span class="badge badge-warning">보관 ${s.archivedCount || 0}권</span>` +
        `<span class="badge ${(s.anomalyCount || 0) + (s.orphanFileCount || 0) > 0 ? 'badge-error' : 'badge-success'}">이상 ${(s.anomalyCount || 0) + (s.orphanFileCount || 0)}건</span>` +
        `<span class="badge" style="background:rgba(148,163,184,0.15);color:#cbd5e1;border:1px solid rgba(148,163,184,0.3);">묘비 ${s.tombstoneCount || 0}개</span>`;
    }
    if (btnTomb) btnTomb.textContent = `🪦 삭제 묘비 (${s.tombstoneCount || 0})`;

    const qBooks = document.getElementById('lib-search-input')?.value || '';
    const onlyAnom = Boolean(document.getElementById('lib-only-anomalies-cb')?.checked);
    const qTomb = document.getElementById('lib-tombstone-search-input')?.value || '';

    if (booksBox) booksBox.innerHTML = renderUserLibraryBooksHtml(data, { query: qBooks, onlyAnomalies: onlyAnom });
    if (tombBox) tombBox.innerHTML = renderUserLibraryTombstonesHtml(data, qTomb);
  }

  /**
   * 서재 도서·묘비 모달 내부 탭을 전환합니다.
   * @param {'books'|'tombstones'} tab - 탭 이름
   */
  function switchUserLibraryTab(tab) {
    uiState.libModalTab = tab === 'tombstones' ? 'tombstones' : 'books';
    const btnBooks = document.getElementById('lib-tab-btn-books');
    const btnTomb = document.getElementById('lib-tab-btn-tombstones');
    const panelBooks = document.getElementById('lib-tab-panel-books');
    const panelTomb = document.getElementById('lib-tab-panel-tombstones');

    if (btnBooks) btnBooks.classList.toggle('active', uiState.libModalTab === 'books');
    if (btnTomb) btnTomb.classList.toggle('active', uiState.libModalTab === 'tombstones');
    if (panelBooks) panelBooks.style.display = uiState.libModalTab === 'books' ? 'block' : 'none';
    if (panelTomb) panelTomb.style.display = uiState.libModalTab === 'tombstones' ? 'block' : 'none';
  }

  /**
   * 사용자 서재 도서·오류파일·묘비 관리 모달을 엽니다.
   * @param {string} folderName - 대상 폴더명
   */
  function openUserLibraryModal(folderName) {
    const user = store.getState().users.find((u) => u.folderName === folderName);
    if (!user) return;
    const libData = store.getUserLibraryData(folderName);
    if (!libData) return;

    uiState.activeLibraryFolder = folderName;
    uiState.activeLibraryMemo = user.memo;
    uiState.activeLibraryData = libData;

    const labelEl = document.getElementById('lib-modal-user-label');
    if (labelEl) labelEl.textContent = `${user.memo} (${folderName})`;

    const searchInput = document.getElementById('lib-search-input');
    const tombSearch = document.getElementById('lib-tombstone-search-input');
    const onlyAnomCb = document.getElementById('lib-only-anomalies-cb');
    if (searchInput) searchInput.value = '';
    if (tombSearch) tombSearch.value = '';
    if (onlyAnomCb) onlyAnomCb.checked = false;

    switchUserLibraryTab('books');
    renderActiveUserLibraryViews();
    openModal('modal-user-library');
  }

  /**
   * 가상 폴더 탐색기 모달을 열고 지정 경로 트리를 불러옵니다.
   * @param {string} targetInputId - 선택 시 경로를 주입할 인풋 ID
   */
  function openFolderPickerModal(targetInputId = 'new-folder-path') {
    const targetInput = document.getElementById(targetInputId);
    const startPath = (targetInput?.value || '').trim() || '/home';
    uiState.fsNav.targetInputId = targetInputId;
    openModal('folder-picker-modal');
    loadVirtualDirectory(startPath);
  }

  /**
   * 가상 파일 시스템 경로를 탐색하여 모달 리스트를 갱신합니다.
   * @param {string} targetPath - 탐색할 경로
   */
  function loadVirtualDirectory(targetPath) {
    const data = store.browseVirtualDirectory(targetPath);
    uiState.fsNav.currentPath = data.currentPath;
    uiState.fsNav.parentPath = data.parentPath;

    const pathEl = document.getElementById('explorer-current-path');
    const upBtn = document.getElementById('btn-path-up');
    const listEl = document.getElementById('explorer-folder-list');
    const msgEl = document.getElementById('explorer-status-msg');

    if (pathEl) pathEl.textContent = data.currentPath;
    if (upBtn) upBtn.style.display = data.parentPath ? 'inline-block' : 'none';
    if (listEl) listEl.innerHTML = renderFolderPickerListHtml(data.directories);
    if (msgEl) msgEl.textContent = '';
  }

  /**
   * 문서 전역 클릭 위임 핸들러를 등록합니다.
   */
  function bindGlobalEvents() {
    document.addEventListener('click', (e) => {
      // 1. 모달 백드롭 클릭 닫기
      if (e.target.classList && e.target.classList.contains('modal-overlay')) {
        e.target.classList.remove('active');
        return;
      }

      // 2. 모달 닫기 버튼
      const closeModalBtn = e.target.closest('[data-close-modal]');
      if (closeModalBtn) {
        closeModal(closeModalBtn.getAttribute('data-close-modal'));
        return;
      }

      // 3. 상단 데모 배너 / 링크 액션
      const demoActionEl = e.target.closest('[data-demo-action]');
      if (demoActionEl) {
        const dAction = demoActionEl.getAttribute('data-demo-action');
        if (dAction === 'preview-new-key') {
          openNewKeyAlertModal(store.buildSampleIssuedKeyInfo('홍길동 서재 (체험)', 'user_hong01'));
        } else if (dAction === 'reset-demo') {
          store.reset();
          uiState.selectedUserFolder = null;
          uiState.eventFilters = { severity: '', eventType: '', correlationId: '', hideRoutine: true };
          setAlertBanner({ type: 'success', message: '모든 데모 데이터가 초기 가상 스냅샷으로 복원되었습니다.' });
          renderAllTabs();
          showFloatingToast('🔄 데모 데이터가 초기화되었습니다.');
        } else if (dAction === 'demo-logout') {
          e.preventDefault();
          showFloatingToast('🔒 정적 데모 모드에서는 로그아웃 인증 게이트로 이동하지 않습니다.');
        } else if (dAction === 'demo-return') {
          e.preventDefault();
          showFloatingToast('📖 실제 서버에서는 설정된 READER_URL 웹 뷰어로 이동합니다.');
        } else if (dAction === 'demo-oauth') {
          e.preventDefault();
          showFloatingToast('🔑 정적 데모 모드에서는 실제 Google OAuth 연동을 실행하지 않습니다.');
        }
        return;
      }

      // 4. 탭 전환 버튼
      const tabBtn = e.target.closest('[data-tab], [data-switch-tab]');
      if (tabBtn) {
        const nextTab = tabBtn.getAttribute('data-tab') || tabBtn.getAttribute('data-switch-tab');
        if (nextTab) switchAdminTab(nextTab);
        return;
      }

      // 5. 상관 ID / 이벤트 JSON 모달
      const cidBtn = e.target.closest('[data-obs-cid]');
      if (cidBtn) {
        const cid = cidBtn.getAttribute('data-obs-cid') || '';
        const cidInput = document.getElementById('obs-events-cid');
        if (cidInput) cidInput.value = cid;
        refreshEventsTimelineView();
        return;
      }

      const metaBtn = e.target.closest('[data-obs-event-idx]');
      if (metaBtn) {
        const idx = Number(metaBtn.getAttribute('data-obs-event-idx'));
        const evt = uiState.displayedEvents[idx];
        if (evt) {
          openJsonPreviewModal(`📡 이벤트 상세 (${evt.eventType || 'event'})`, JSON.stringify(evt, null, 2));
        }
        return;
      }

      // 6. 기기 관리 모달 내부 버튼
      const devBtn = e.target.closest('[data-dev-action]');
      if (devBtn && uiState.activeDeviceModalFolder) {
        const dAction = devBtn.getAttribute('data-dev-action');
        const deviceId = devBtn.getAttribute('data-dev-id') || '';
        if (dAction === 'block' || dAction === 'unblock') {
          const updated = store.toggleDeviceBlock(uiState.activeDeviceModalFolder, deviceId, dAction === 'block');
          if (updated) {
            openUserDevicesModal(uiState.activeDeviceModalFolder);
            renderUsersSection();
            showFloatingToast(dAction === 'block' ? '⛔ 기기가 차단되었습니다(데모).' : '🟢 기기 차단이 해제되었습니다(데모).');
          }
        } else if (dAction === 'delete') {
          if (confirm('이 기기를 등록 목록에서 삭제하시겠습니까?\n삭제 시 슬롯 1개가 즉시 확보됩니다.')) {
            const updated = store.deleteDevice(uiState.activeDeviceModalFolder, deviceId);
            if (updated) {
              openUserDevicesModal(uiState.activeDeviceModalFolder);
              renderUsersSection();
              renderSharedFoldersSection();
              showFloatingToast('🗑️ 기기가 삭제되었습니다(데모).');
            }
          }
        }
        return;
      }

      // 7. 서재 도서/고아파일/묘비 조작 버튼
      const libBtn = e.target.closest('[data-lib-action], [data-tomb-action]');
      if (libBtn && uiState.activeLibraryFolder) {
        const action = libBtn.getAttribute('data-lib-action') || libBtn.getAttribute('data-tomb-action');
        const bookId = libBtn.getAttribute('data-book-id') || '';
        const title = libBtn.getAttribute('data-title') || bookId;
        const fileName = libBtn.getAttribute('data-file-name') || '';
        const addToTombstone = Boolean(document.getElementById('lib-add-tombstone-cb')?.checked);

        let confirmMsg = '';
        if (action === 'delete-all') confirmMsg = `[${title}] 도서의 JSON·EPUB·표지 파일을 모두 삭제하시겠습니까?`;
        else if (action === 'reset-cfi') confirmMsg = `[${title}] 도서의 CFI와 진도율을 0.0%로 초기화하시겠습니까?`;
        else if (action === 'delete-json') confirmMsg = `[${title}] 도서의 메타데이터(.json)만 삭제하시겠습니까?`;
        else if (action === 'delete-epub') confirmMsg = `[${title}] 도서의 본문(.epub)만 삭제하시겠습니까?`;
        else if (action === 'delete-covers') confirmMsg = `[${title}] 도서의 서버 표지 파일을 모두 삭제하시겠습니까?`;
        else if (action === 'delete-single-file') confirmMsg = `파일 [${fileName}]을(를) 삭제하시겠습니까?`;
        else if (action === 'remove-tombstone') confirmMsg = `[${title}] 도서를 삭제 묘비에서 해제하시겠습니까?`;

        if (confirmMsg && !confirm(confirmMsg)) return;

        const res = store.executeLibraryAction({
          folderName: uiState.activeLibraryFolder,
          action,
          bookId,
          fileName,
          addToTombstone,
          title
        });
        if (res.ok && res.data) {
          uiState.activeLibraryData = res.data;
          renderActiveUserLibraryViews();
          renderUsersSection();
          renderDashboardSection();
          showFloatingToast(res.message);
        }
        return;
      }

      // 8. 폴더 탐색기 아이템 클릭
      const folderItemEl = e.target.closest('.folder-item[data-folder-path]');
      if (folderItemEl) {
        const targetPath = folderItemEl.getAttribute('data-folder-path') || '/';
        const readable = folderItemEl.getAttribute('data-folder-readable') === '1';
        if (!readable) {
          const msgEl = document.getElementById('explorer-status-msg');
          if (msgEl) msgEl.innerHTML = '<span style="color:var(--danger);">⚠️ 이 폴더는 서버 읽기 권한이 없습니다(데모 시뮬레이션).</span>';
          return;
        }
        loadVirtualDirectory(targetPath);
        return;
      }

      // 9. 사용자 행 직통 버튼 및 행 선택
      const directActionEl = e.target.closest('[data-action]');
      if (directActionEl) {
        handleDataActionClick(directActionEl);
        return;
      }

      const userRowEl = e.target.closest('tr[data-user-row]');
      if (userRowEl) {
        const folderName = userRowEl.getAttribute('data-user-row');
        if (folderName) selectUser(folderName);
      }
    });

    // change 이벤트 위임 (체크박스 / 셀렉트 / 라디오)
    document.addEventListener('change', (e) => {
      const target = e.target;
      if (target.id === 'obs-events-severity' || target.id === 'obs-events-type' || target.id === 'obs-events-hide-routine') {
        refreshEventsTimelineView();
        return;
      }
      if (target.id === 'lib-only-anomalies-cb') {
        renderActiveUserLibraryViews();
        return;
      }
      if (target.name === 'selectedUserRadio') {
        selectUser(target.value);
        return;
      }
      if (target.dataset.action === 'toggle-shared-master') {
        store.toggleSharedLibraryMaster(target.checked);
        showFloatingToast(target.checked ? '공유 라이브러리가 활성화되었습니다(데모).' : '공유 라이브러리가 비활성화되었습니다(데모).');
        return;
      }
      if (target.dataset.action === 'toggle-folder-enabled') {
        const updated = store.toggleSharedFolderEnabled(target.dataset.folderId, target.checked);
        if (updated) showFloatingToast(`'${updated.name}' 상태가 변경되었습니다(데모).`);
      }
    });

    // input 이벤트 위임 (도서/묘비 실시간 검색)
    document.addEventListener('input', (e) => {
      if (e.target.id === 'lib-search-input' || e.target.id === 'lib-tombstone-search-input') {
        renderActiveUserLibraryViews();
      }
    });

    // Enter 키 필터링 (상관 ID)
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.id === 'obs-events-cid') {
        e.preventDefault();
        refreshEventsTimelineView();
        return;
      }
      if (e.key === 'Escape') {
        const activeModals = document.querySelectorAll('.modal-overlay.active');
        if (activeModals.length > 0) {
          activeModals[activeModals.length - 1].classList.remove('active');
        }
      }
    });

    // Form submit 가로채기 (페이지 이탈 방지 + 인메모리 처리)
    document.addEventListener('submit', (e) => {
      e.preventDefault();
      const form = e.target;

      if (form.id === 'form-create-user') {
        const fd = new FormData(form);
        const res = store.createUser({
          memo: fd.get('memo'),
          quotaMb: fd.get('quotaMb'),
          maxDevices: fd.get('maxDevices')
        });
        if (!res.ok) {
          alert(res.error || '사용자 생성 실패');
          return;
        }
        form.reset();
        closeModal('modal-create-user');
        uiState.selectedUserFolder = res.user.folderName;
        renderUsersSection();
        renderSharedFoldersSection();
        openNewKeyAlertModal(res.newIssuedKeyInfo);
        return;
      }

      if (form.id === 'form-update-quota') {
        const fd = new FormData(form);
        const folderName = String(fd.get('folderName') || '');
        const quotaMb = Number(fd.get('quotaMb'));
        if (store.updateUserQuota(folderName, quotaMb)) {
          closeModal('modal-update-quota');
          renderUsersSection();
          showFloatingToast(`⚙️ 할당 용량이 ${quotaMb}MB로 변경되었습니다(데모).`);
        }
        return;
      }

      if (form.id === 'form-delete-user') {
        const fd = new FormData(form);
        const folderName = String(fd.get('folderName') || '');
        const deleteFolder = fd.get('deleteFolder') === 'true';
        const res = store.deleteUser(folderName, deleteFolder);
        closeModal('modal-delete-user');
        if (deleteFolder && uiState.selectedUserFolder === folderName) {
          uiState.selectedUserFolder = null;
        }
        renderDashboardSection();
        renderUsersSection();
        renderSharedFoldersSection();
        setAlertBanner({ type: res.ok ? 'success' : 'error', message: res.message });
        showFloatingToast(res.message);
        return;
      }

      if (form.id === 'form-env-settings') {
        const fd = new FormData(form);
        const payload = {
          STORAGE_MODE: form.querySelector('input[name="STORAGE_MODE"]')?.checked ? 'true' : 'false',
          ENFORCE_STORAGE_API_KEY: form.querySelector('input[name="ENFORCE_STORAGE_API_KEY"]')?.checked ? 'true' : 'false',
          ENABLE_ROOT_API_KEY: form.querySelector('input[name="ENABLE_ROOT_API_KEY"]')?.checked ? 'true' : 'false',
          PORT: fd.get('PORT'),
          HOST: fd.get('HOST'),
          READER_URL: fd.get('READER_URL'),
          TOKEN_FILE: fd.get('TOKEN_FILE'),
          ALLOWED_ORIGIN: fd.get('ALLOWED_ORIGIN'),
          GOOGLE_CLIENT_ID: fd.get('GOOGLE_CLIENT_ID'),
          GOOGLE_CLIENT_SECRET: fd.get('GOOGLE_CLIENT_SECRET'),
          GOOGLE_REDIRECT_URI: fd.get('GOOGLE_REDIRECT_URI'),
          TOKEN_ENCRYPTION_KEY: fd.get('TOKEN_ENCRYPTION_KEY')
        };
        const res = store.saveEnvSettings(payload);
        setAlertBanner({ type: 'success', message: res.message });
        renderAllTabs();
        showFloatingToast('💾 데모 환경 설정이 적용되었습니다.');
      }
    });
  }

  /**
   * data-action 속성을 가진 버튼/요소의 동작을 분기 처리합니다.
   * @param {HTMLElement} el - 트리거 요소
   */
  function handleDataActionClick(el) {
    const action = el.getAttribute('data-action');

    switch (action) {
      case 'preview-json': {
        const kind = el.getAttribute('data-preview-kind') || '';
        const key = el.getAttribute('data-preview-key') || '';
        const title = el.getAttribute('data-preview-title') || '📄 JSON 바로 보기';
        const res = store.getJsonPreview(kind, key);
        openJsonPreviewModal(title, res.content);
        break;
      }
      case 'download-demo-json': {
        const kind = el.getAttribute('data-preview-kind') || '';
        const key = el.getAttribute('data-preview-key') || '';
        const fileName = el.getAttribute('data-download-name') || 'demo.json';
        const res = store.getJsonPreview(kind, key);
        if (res.ok) triggerDemoJsonDownload(fileName, res.content);
        break;
      }
      case 'delete-log-file': {
        const filePath = el.getAttribute('data-file-path') || '';
        const fileDate = el.getAttribute('data-file-date') || '';
        if (confirm(`${fileDate} 일자의 데모 로그 파일을 목록에서 삭제하시겠습니까?`)) {
          store.deleteLogFile(filePath);
          renderDashboardSection();
          showFloatingToast(`🗑️ ${fileDate} 로그가 삭제되었습니다(데모).`);
        }
        break;
      }
      case 'delete-crash-report': {
        const fileName = el.getAttribute('data-file-name') || '';
        if (confirm(`리포트 [${fileName}]을(를) 삭제하시겠습니까?`)) {
          store.deleteCrashReport(fileName);
          renderDashboardSection();
          showFloatingToast('🗑️ 크래시 리포트가 삭제되었습니다(데모).');
        }
        break;
      }
      case 'clear-crash-reports': {
        if (confirm('수집된 모든 크래시 리포트를 일괄 삭제하시겠습니까?')) {
          const count = store.clearAllCrashReports();
          renderDashboardSection();
          showFloatingToast(`🧹 크래시 리포트 ${count}건이 비워졌습니다(데모).`);
        }
        break;
      }
      case 'copy-json-preview': {
        const preEl = document.getElementById('json-preview-content');
        if (preEl) copyTextToClipboard(preEl.textContent || '', el);
        break;
      }
      case 'copy-new-key': {
        const keyText = el.dataset.copyValue || document.getElementById('text-new-issued-key')?.textContent || '';
        copyTextToClipboard(keyText, el);
        break;
      }
      case 'copy-text': {
        const textVal = el.getAttribute('data-copy-value') || '';
        copyTextToClipboard(textVal, el);
        break;
      }
      case 'run-selftest': {
        runSimulatedSelfTest();
        break;
      }
      case 'refresh-selftest': {
        renderDashboardSection();
        showFloatingToast('🔄 자가진단 상태가 동기화되었습니다.');
        break;
      }
      case 'refresh-metrics': {
        refreshApiMetricsView();
        showFloatingToast('📊 API 성능 지표가 갱신되었습니다.');
        break;
      }
      case 'refresh-events': {
        refreshEventsTimelineView();
        showFloatingToast('📡 이벤트 타임라인이 갱신되었습니다.');
        break;
      }
      case 'clear-event-cid': {
        const cidInput = document.getElementById('obs-events-cid');
        if (cidInput) cidInput.value = '';
        refreshEventsTimelineView();
        break;
      }
      case 'open-create-user': {
        openModal('modal-create-user');
        setTimeout(() => document.getElementById('create-user-memo')?.focus(), 50);
        break;
      }
      case 'open-user-devices-direct': {
        const folder = el.getAttribute('data-folder-name');
        if (folder) {
          selectUser(folder);
          openUserDevicesModal(folder);
        }
        break;
      }
      case 'open-user-library-direct': {
        const folder = el.getAttribute('data-folder-name');
        if (folder) {
          selectUser(folder);
          openUserLibraryModal(folder);
        }
        break;
      }
      case 'toolbar-library': {
        if (uiState.selectedUserFolder) openUserLibraryModal(uiState.selectedUserFolder);
        break;
      }
      case 'toolbar-devices': {
        if (uiState.selectedUserFolder) openUserDevicesModal(uiState.selectedUserFolder);
        break;
      }
      case 'toolbar-quota': {
        const user = store.getState().users.find((u) => u.folderName === uiState.selectedUserFolder);
        if (!user) return;
        document.getElementById('quota-folder-input').value = user.folderName;
        document.getElementById('quota-user-label').textContent = `${user.memo} (${user.folderName})`;
        document.getElementById('quota-mb-input').value = user.quotaMb || 1024;
        openModal('modal-update-quota');
        break;
      }
      case 'toolbar-reissue': {
        const user = store.getState().users.find((u) => u.folderName === uiState.selectedUserFolder);
        if (!user) return;
        if (confirm(`${user.memo} (${user.folderName}) 사용자의 API 키를 재발급하시겠습니까?\n기존 책과 기기는 100% 안전하게 유지됩니다.`)) {
          const keyInfo = store.reissueUserKey(user.folderName);
          if (keyInfo) openNewKeyAlertModal(keyInfo);
        }
        break;
      }
      case 'toolbar-delete': {
        const user = store.getState().users.find((u) => u.folderName === uiState.selectedUserFolder);
        if (!user) return;
        document.getElementById('delete-folder-input').value = user.folderName;
        document.getElementById('delete-user-label').textContent = `${user.memo} (${user.folderName})`;
        document.getElementById('delete-book-count').textContent = String(user.bookCount || 0);
        openModal('modal-delete-user');
        break;
      }
      case 'change-max-devices': {
        const user = store.getState().users.find((u) => u.folderName === uiState.activeDeviceModalFolder);
        if (!user) return;
        const input = prompt('최대 허용 기기 수를 입력하세요 (1 ~ 50대):', String(user.maxDevices || 6));
        if (!input) return;
        const newLimit = parseInt(input.trim(), 10);
        if (Number.isNaN(newLimit) || newLimit < 1 || newLimit > 50) {
          alert('1부터 50 사이의 숫자를 입력해 주세요.');
          return;
        }
        store.updateUserMaxDevices(user.folderName, newLimit);
        openUserDevicesModal(user.folderName);
        renderUsersSection();
        showFloatingToast(`✔ 최대 기기 한도가 ${newLimit}대로 변경되었습니다(데모).`);
        break;
      }
      case 'switch-lib-tab': {
        switchUserLibraryTab(el.getAttribute('data-lib-tab') || 'books');
        break;
      }
      case 'open-folder-picker': {
        openFolderPickerModal(el.getAttribute('data-target-input') || 'new-folder-path');
        break;
      }
      case 'fs-go-up': {
        if (uiState.fsNav.parentPath) loadVirtualDirectory(uiState.fsNav.parentPath);
        break;
      }
      case 'fs-select-current': {
        const msgEl = document.getElementById('explorer-status-msg');
        const check = store.testVirtualDirectory(uiState.fsNav.currentPath);
        if (check.readable) {
          const targetInput = document.getElementById(uiState.fsNav.targetInputId);
          if (targetInput) {
            targetInput.value = uiState.fsNav.currentPath;
            targetInput.focus();
            targetInput.style.borderColor = '#38bdf8';
            setTimeout(() => { targetInput.style.borderColor = ''; }, 1500);
          }
          closeModal('folder-picker-modal');
        } else if (msgEl) {
          msgEl.innerHTML = `<span style="color:var(--danger);">❌ 지정 불가: ${escapeHtml(check.error || '권한 없음')}</span>`;
        }
        break;
      }
      case 'add-shared-folder': {
        const nameInput = document.getElementById('new-folder-name');
        const pathInput = document.getElementById('new-folder-path');
        const res = store.addSharedFolder({
          name: nameInput?.value || '',
          path: pathInput?.value || ''
        });
        if (!res.ok) {
          alert(res.message);
          return;
        }
        renderSharedFoldersSection();
        showFloatingToast(`📁 ${res.message}`);
        break;
      }
      case 'toggle-folder-global': {
        const folderId = el.getAttribute('data-folder-id') || '';
        const res = store.toggleSharedFolderGlobal(folderId);
        if (res) {
          renderSharedFoldersSection();
          showFloatingToast(
            res.isGlobal
              ? `'${res.folder.name}' 전체 기기 접근이 허용되었습니다(데모).`
              : `'${res.folder.name}' 지정 기기 전용으로 변경되었습니다(데모).`
          );
        }
        break;
      }
      case 'delete-shared-folder': {
        const folderId = el.getAttribute('data-folder-id') || '';
        if (confirm('이 공유 폴더를 데모 목록에서 삭제하시겠습니까?\n(실제 디스크 파일에는 영향이 없습니다)')) {
          store.deleteSharedFolder(folderId);
          renderSharedFoldersSection();
          showFloatingToast('🗑️ 공유 폴더가 목록에서 제거되었습니다.');
        }
        break;
      }
      case 'toggle-device-folder': {
        const folderId = el.getAttribute('data-folder-id') || '';
        const deviceId = el.getAttribute('data-device-id') || '';
        const res = store.toggleDeviceFolderAccess(folderId, deviceId);
        if (res.ok) {
          renderSharedFoldersSection();
          showFloatingToast(
            res.allowed
              ? `'${res.folderName}' 접근 권한이 부여되었습니다(데모).`
              : `'${res.folderName}' 접근 권한이 회수되었습니다(데모).`
          );
        }
        break;
      }
      case 'toggle-webhook-visibility': {
        const input = document.getElementById('input-discord-webhook');
        if (!input) return;
        if (input.type === 'password') {
          input.type = 'text';
          el.textContent = '🔒 숨기기';
        } else {
          input.type = 'password';
          el.textContent = '👁️ 보기';
        }
        break;
      }
      case 'test-discord-webhook': {
        const urlInput = document.getElementById('input-discord-webhook');
        const webhookUrl = (urlInput?.value || '').trim();
        if (!webhookUrl) {
          alert('웹훅 URL을 먼저 입력해 주세요.');
          urlInput?.focus();
          return;
        }
        const selectedTypes = Array.from(document.querySelectorAll('.discord-filter-cb:checked')).map((cb) => cb.value);
        const filterLabel = selectedTypes.length > 0 ? selectedTypes.join(', ') : 'NONE (알림 미수신)';
        const daily = document.getElementById('cb-discord-daily-digest')?.checked ? '활성' : '비활성';
        alert(`🧪 [데모 시뮬레이션] Discord 테스트 알림 전송 성공!\n• 선택 필터: ${filterLabel}\n• 일일 정기 보고: ${daily}\n(정적 데모에서는 실제 외부 웹훅을 호출하지 않습니다.)`);
        break;
      }
      case 'save-discord-settings': {
        const urlInput = document.getElementById('input-discord-webhook');
        const badge = document.getElementById('badge-discord-status');
        const selectedTypes = Array.from(document.querySelectorAll('.discord-filter-cb:checked')).map((cb) => cb.value);
        const res = store.saveDiscordSettings({
          webhookUrl: urlInput?.value || '',
          alertTypes: selectedTypes.length > 0 ? selectedTypes.join(',') : 'NONE',
          dailyDigest: Boolean(document.getElementById('cb-discord-daily-digest')?.checked)
        });
        if (urlInput) urlInput.value = res.webhookUrl;
        if (badge) {
          badge.textContent = res.hasWebhook ? '연동 중' : '미연동';
          badge.className = res.hasWebhook ? 'badge badge-success' : 'badge badge-warning';
        }
        showFloatingToast('✅ Discord 관제 설정이 데모 상태에 저장되었습니다.');
        break;
      }
      default:
        break;
    }
  }

  // 모달 컨테이너 마운트 및 초기 렌더링
  const modalsRoot = document.getElementById('demo-modals-root');
  if (modalsRoot) {
    modalsRoot.innerHTML = renderAllModalsShellHtml();
  }

  renderAllTabs();
  bindGlobalEvents();

  // 이전 데모 탭 복원 (안전 가드 포함)
  try {
    const savedTab = localStorage.getItem(DEMO_TAB_STORAGE_KEY);
    if (savedTab && VALID_TABS.includes(savedTab)) {
      const isStorageMode = store.getState().env.STORAGE_MODE === 'true';
      if (isStorageMode || savedTab === 'dashboard' || savedTab === 'settings') {
        switchAdminTab(savedTab);
      }
    }
  } catch (_) {}

  // 10초 주기 실시간 게이지 시뮬레이션 시작 및 이탈 시 자원 정리
  uiState.systemStatsTimerId = setInterval(updateSystemGaugeDom, 10000);
  window.addEventListener('pagehide', () => {
    clearInterval(uiState.systemStatsTimerId);
    clearTimeout(uiState.selfTestTimerId);
    clearTimeout(window.__adminToastTimer);
  });

  window.__EPUB_DEMO_BOOTED__ = true;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initStaticAdminDemo);
} else {
  initStaticAdminDemo();
}
