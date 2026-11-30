/**
 * @file src/views/adminObservabilityWidgets.js
 * @description 관리자 관제 대시보드용 통합 관제 & 자가진단 위젯 컴포넌트 (ESM Component)
 * - 🧪 [서버 자가진단 러너] 화이트리스트 기반 스위트 실행, 409/새로고침 폴링 복구 및 TAP 결과 시각화
 * - 📊 [API별 성능 & 지연시간] 동시 요청 수, 오류율(4xx/5xx), Avg/P95/P99 및 라우트별 2D 스크롤 표 제공
 * - 📡 [관제 이벤트 타임라인] eventBus 최근 100건 기반 등급·유형·상관ID 필터, 정상 API 소음 숨김 토글 및 상세 JSON 모달 연동
 * - 🛡️ [이중 XSS 방어] SSR(escapeHtml + serializeJsonForInlineScript) 및 브라우저 DOM 갱신(escapeClientHtml / textContent) 분리 적용
 */

import { apiMetrics } from '../observability/apiMetrics.js';
import { selfTestRunner } from '../observability/selfTestRunner.js';
import { eventBus } from '../core/eventBus.js';
import { escapeHtml, serializeJsonForInlineScript } from '../core/htmlUtils.js';

const DEFAULT_EVENTS_DISPLAY_LIMIT = 30;
const ROUTINE_API_EVENT_TYPE = 'api.request.completed';

/**
 * ISO 타임스탬프를 한국 표준시(Asia/Seoul) 문자열로 안전하게 변환합니다.
 * @param {string|null|undefined} isoStr - ISO-8601 시각 문자열
 * @returns {string} KST 포맷 문자열 또는 '-'
 */
function formatKstDateTime(isoStr) {
  if (!isoStr) return '-';
  try {
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return '-';
    return dt.toLocaleString('ko-KR', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
  } catch (_) {
    return '-';
  }
}

/**
 * 숫자를 고정 소수점 ms 표기 문자열로 포맷합니다.
 * @param {number|string|null|undefined} value - 지연시간(ms)
 * @returns {string} 포맷된 ms 문자열
 */
function formatMsValue(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return '0.00';
  return num.toFixed(2);
}

/**
 * HTTP 메서드별 배지 클래스를 반환합니다.
 * @param {string} method - HTTP 메서드 문자열
 * @returns {string} CSS 클래스명
 */
function getMethodPillClass(method) {
  const upper = String(method || 'GET').toUpperCase();
  if (upper === 'POST' || upper === 'PUT') return 'obs-method-write';
  if (upper === 'DELETE') return 'obs-method-delete';
  return 'obs-method-read';
}

/**
 * 이벤트 등급(severity)별 배지 CSS 클래스를 반환합니다.
 * @param {string} severity - 이벤트 심각도 ('info'|'warning'|'high'|'critical')
 * @returns {string} CSS 클래스명
 */
function getSeverityClass(severity) {
  if (severity === 'critical') return 'obs-sev-critical';
  if (severity === 'high') return 'obs-sev-high';
  if (severity === 'warning') return 'obs-sev-warning';
  return 'obs-sev-info';
}

/**
 * 이벤트 metadata 객체를 표출용 요약 문자열로 변환합니다.
 * @param {Record<string, any>|null|undefined} metadata - 이벤트 메타데이터 객체
 * @returns {string} 길이 제한된 요약 문자열
 */
function summarizeMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object') return '-';
  const keys = Object.keys(metadata);
  if (keys.length === 0) return '-';
  try {
    const compact = JSON.stringify(metadata);
    return compact.length > 140 ? `${compact.slice(0, 140)}…` : compact;
  } catch (_) {
    return '[unserializable metadata]';
  }
}

/**
 * 자가진단 테스트 결과 행들의 HTML을 생성합니다.
 * @param {Object|null} result - selfTestRunner 결과 객체
 * @returns {string} tbody 내부 HTML 또는 빈 상태 안내 HTML
 */
function renderSelfTestRowsHtml(result) {
  if (!result) {
    return `
      <tr>
        <td colspan="4" class="obs-empty-cell">
          아직 실행된 서버 자가진단 이력이 없습니다. 위에서 스위트를 선택해 실행하세요.
        </td>
      </tr>
    `;
  }

  const tests = Array.isArray(result.tests) ? result.tests : [];
  if (tests.length === 0) {
    return `
      <tr>
        <td colspan="4" class="obs-empty-cell">
          개별 테스트 항목이 파싱되지 않았습니다. 아래 원문 TAP 로그를 확인하세요.
        </td>
      </tr>
    `;
  }

  return tests.map((t, idx) => {
    const status = t.status === 'pass' || t.status === 'fail' || t.status === 'skip' ? t.status : 'fail';
    const badgeHtml = status === 'pass'
      ? '<span class="status-pill status-200">PASS</span>'
      : (status === 'skip'
        ? '<span class="status-pill status-404">SKIP</span>'
        : '<span class="status-pill status-500">FAIL</span>');
    const errorHtml = t.error
      ? `<div class="obs-test-err">${escapeHtml(t.error)}</div>`
      : '';
    const durText = t.durationMs !== null && t.durationMs !== undefined ? `${formatMsValue(t.durationMs)} ms` : '-';

    return `
      <tr>
        <td style="font-family: monospace; font-size: 11.5px; color: var(--text-muted); white-space: nowrap;">${Number(t.index) || idx + 1}</td>
        <td style="font-size: 12px; color: #e2e8f0; word-break: break-word;">
          <div>${escapeHtml(t.name || '-')}</div>
          ${errorHtml}
        </td>
        <td style="text-align: center; white-space: nowrap;">${badgeHtml}</td>
        <td style="font-family: monospace; font-size: 11.5px; color: var(--text-muted); text-align: right; white-space: nowrap;">${escapeHtml(durText)}</td>
      </tr>
    `;
  }).join('');
}

/**
 * API 라우트별 성능 테이블 행 HTML을 생성합니다.
 * @param {Array<Object>} routes - getMetricsSnapshot().routes 배열
 * @returns {string} tbody 내부 HTML
 */
function renderApiRouteRowsHtml(routes = []) {
  if (!Array.isArray(routes) || routes.length === 0) {
    return `
      <tr>
        <td colspan="7" class="obs-empty-cell">
          아직 누적된 API 요청 메트릭이 없습니다. (요청 발생 시 자동 집계)
        </td>
      </tr>
    `;
  }

  return routes.map((r) => {
    const err4xx = Number(r.error4xx) || 0;
    const err5xx = Number(r.error5xx) || 0;
    const p95 = Number(r.p95Ms) || 0;
    const isSlow = p95 >= 2000;
    const errHtml = err5xx > 0
      ? `<span style="color:#f87171; font-weight:700;">${err4xx} / ${err5xx}</span>`
      : (err4xx > 0
        ? `<span style="color:#fbbf24; font-weight:600;">${err4xx} / 0</span>`
        : '<span style="color:var(--text-muted);">0 / 0</span>');

    return `
      <tr>
        <td style="white-space: nowrap;">
          <span class="obs-method-pill ${getMethodPillClass(r.method)}">${escapeHtml(r.method || 'GET')}</span>
        </td>
        <td style="font-family: monospace; font-size: 11.5px; color: #93c5fd; white-space: nowrap;" title="${escapeHtml(r.route || '')}">
          ${escapeHtml(r.route || '/')}
        </td>
        <td style="font-family: monospace; font-size: 12px; font-weight: 700; text-align: right; white-space: nowrap;">${Number(r.count) || 0}</td>
        <td style="font-family: monospace; font-size: 11.5px; text-align: right; white-space: nowrap;">${errHtml}</td>
        <td style="font-family: monospace; font-size: 11.5px; text-align: right; white-space: nowrap;">${formatMsValue(r.avgMs)}</td>
        <td style="font-family: monospace; font-size: 11.5px; text-align: right; white-space: nowrap; ${isSlow ? 'color:#fbbf24;font-weight:700;' : ''}">
          ${formatMsValue(p95)}${isSlow ? ' 🐢' : ''}
        </td>
        <td style="font-family: monospace; font-size: 11.5px; color: var(--text-muted); text-align: right; white-space: nowrap;">${formatMsValue(r.maxMs)}</td>
      </tr>
    `;
  }).join('');
}

/**
 * 관제 이벤트 타임라인 테이블 행 HTML을 생성합니다.
 * @param {Array<Object>} events - eventBus.getRecentEvents() 배열
 * @param {boolean} [hideRoutineApi=true] - 정상(info) api.request.completed 숨김 여부
 * @returns {{ rowsHtml: string, visibleCount: number, totalCount: number }} 렌더링 결과 및 건수
 */
function renderEventRowsHtml(events = [], hideRoutineApi = true) {
  const list = Array.isArray(events) ? events : [];
  const filtered = list.filter((evt) => {
    if (hideRoutineApi && evt?.eventType === ROUTINE_API_EVENT_TYPE && evt?.severity === 'info') {
      return false;
    }
    return true;
  }).slice(0, DEFAULT_EVENTS_DISPLAY_LIMIT);

  if (filtered.length === 0) {
    return {
      rowsHtml: `
        <tr>
          <td colspan="5" class="obs-empty-cell">
            표시할 관제 이벤트가 없습니다. (필터를 변경하거나 정상 API 숨김을 해제해 보세요)
          </td>
        </tr>
      `,
      visibleCount: 0,
      totalCount: list.length
    };
  }

  const rowsHtml = filtered.map((evt, idx) => {
    const cid = evt.correlationId ? String(evt.correlationId) : '';
    const cidHtml = cid
      ? `<button type="button" class="obs-cid-btn" data-obs-cid="${escapeHtml(cid)}" title="클릭하여 이 상관 ID로 필터링">${escapeHtml(cid)}</button>`
      : '<span style="color:var(--text-muted); font-size:11px;">-</span>';
    const metaText = summarizeMetadata(evt.metadata);

    return `
      <tr>
        <td style="font-family: monospace; font-size: 11px; color: var(--text-muted); white-space: nowrap;">
          ${escapeHtml(formatKstDateTime(evt.timestamp))}
        </td>
        <td style="white-space: nowrap;">
          <span class="obs-sev-pill ${getSeverityClass(evt.severity)}">${escapeHtml(evt.severity || 'info')}</span>
        </td>
        <td style="white-space: nowrap;">
          <div style="font-family: monospace; font-size: 11.5px; color: #e2e8f0; font-weight: 600;">${escapeHtml(evt.eventType || 'unknown')}</div>
          <div style="font-size: 10.5px; color: var(--text-muted);">${escapeHtml(evt.source || 'core')}</div>
        </td>
        <td style="white-space: nowrap;">${cidHtml}</td>
        <td style="font-family: monospace; font-size: 11px; color: #cbd5e1; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
          <button type="button" class="obs-meta-btn" data-obs-event-idx="${idx}" title="${escapeHtml(metaText)}">👁️ ${escapeHtml(metaText)}</button>
        </td>
      </tr>
    `;
  }).join('');

  return {
    rowsHtml,
    visibleCount: filtered.length,
    totalCount: list.length
  };
}

/**
 * 🧪📊📡 관리자 관제 대시보드 하단 통합 관제 · 자가진단 위젯 HTML 섹션을 렌더링합니다.
 * @returns {string} 위젯 카드 3종 + 전용 CSS + 클라이언트 상호작용 스크립트 HTML
 */
export function renderObservabilityWidgetsSection() {
  const suites = selfTestRunner.getAvailableSuites() || [];
  const running = Boolean(selfTestRunner.isRunning());
  const lastResult = selfTestRunner.getLastResult() || null;
  const metricsSnap = apiMetrics.getMetricsSnapshot() || {
    activeInFlight: 0,
    totalRequests: 0,
    error4xx: 0,
    error5xx: 0,
    errorRatePercent: 0,
    avgMs: 0,
    p50Ms: 0,
    p95Ms: 0,
    p99Ms: 0,
    routes: []
  };
  const recentRawEvents = eventBus.getRecentEvents(100) || [];

  const suiteOptionsHtml = suites.map((s) => {
    const selected = s.key === 'all' ? ' selected' : '';
    const countLabel = s.availableCount > 0 ? `${s.availableCount}개 파일` : '파일 없음';
    return `<option value="${escapeHtml(s.key)}"${selected}>${escapeHtml(s.label)} (${escapeHtml(countLabel)})</option>`;
  }).join('');

  let initialBadgeHtml = '<span id="obs-selftest-status-badge" class="badge badge-info">대기 중</span>';
  if (running) {
    initialBadgeHtml = '<span id="obs-selftest-status-badge" class="badge badge-warning">⏳ 실행 중...</span>';
  } else if (lastResult) {
    initialBadgeHtml = lastResult.ok
      ? `<span id="obs-selftest-status-badge" class="badge badge-success">✔ 통과 (${Number(lastResult.pass) || 0}/${Number(lastResult.total) || 0})</span>`
      : `<span id="obs-selftest-status-badge" class="badge badge-error">❌ 실패 (${Number(lastResult.fail) || 0}건)</span>`;
  }

  const initialSummaryText = lastResult
    ? `스위트: ${lastResult.label || lastResult.suite} | 통과 ${lastResult.pass}/${lastResult.total} · 실패 ${lastResult.fail} · 스킵 ${lastResult.skipped} | 소요 ${formatMsValue(lastResult.durationMs)}ms | 완료(KST): ${formatKstDateTime(lastResult.finishedAt)}`
    : '서버 본 데이터(./data)와 완전히 격리된 자식 프로세스(node --test)로 계약 테스트를 실행합니다.';

  const eventRender = renderEventRowsHtml(recentRawEvents, true);
  const initialDisplayedEvents = recentRawEvents
    .filter((evt) => !(evt?.eventType === ROUTINE_API_EVENT_TYPE && evt?.severity === 'info'))
    .slice(0, DEFAULT_EVENTS_DISPLAY_LIMIT);

  const initialStatePayload = {
    running,
    suites,
    lastResult,
    events: initialDisplayedEvents
  };

  return `
    <!-- 6. 🧪 서버 자가진단 테스트 러너 카드 -->
    <div class="card" id="obs-selftest-card">
      <div class="section-title">
        <span>🧪 서버 자가진단 테스트 러너</span>
        ${initialBadgeHtml}
      </div>

      <div class="obs-toolbar">
        <select id="obs-selftest-suite" class="obs-select" aria-label="자가진단 스위트 선택" ${running ? 'disabled' : ''}>
          ${suiteOptionsHtml}
        </select>
        <button type="button" id="obs-selftest-run-btn" class="btn-modal-select obs-btn-run" ${running ? 'disabled' : ''}>
          ${running ? '⏳ 실행 중...' : '▶ 자가진단 실행'}
        </button>
        <button type="button" id="obs-selftest-refresh-btn" class="btn-action btn-download" title="자가진단 상태 새로고침">
          🔄 상태 확인
        </button>
      </div>

      <div id="obs-selftest-summary" class="obs-summary-bar">${escapeHtml(initialSummaryText)}</div>
      <div id="obs-selftest-error" class="obs-error-box" style="display: none;"></div>

      <div class="obs-table-wrap" style="max-height: 280px;">
        <table class="data-table" style="min-width: 580px; border-collapse: separate; border-spacing: 0;">
          <thead>
            <tr>
              <th style="width: 44px;">#</th>
              <th>테스트 항목</th>
              <th style="text-align: center; width: 84px;">결과</th>
              <th style="text-align: right; width: 92px;">소요</th>
            </tr>
          </thead>
          <tbody id="obs-selftest-tbody">
            ${renderSelfTestRowsHtml(lastResult)}
          </tbody>
        </table>
      </div>

      <details class="obs-details" id="obs-selftest-raw-wrap" style="margin-top: 10px;">
        <summary>📄 원문 TAP 로그 보기</summary>
        <pre id="obs-selftest-raw-output" class="obs-pre">${escapeHtml(lastResult?.rawOutput || '실행된 로그가 없습니다.')}</pre>
      </details>
    </div>

    <!-- 7. 📊 API별 성능 & 지연시간 카드 -->
    <div class="card" id="obs-metrics-card">
      <div class="section-title">
        <span>📊 API별 성능 &amp; 지연시간</span>
        <div style="display: flex; align-items: center; gap: 8px;">
          <span id="obs-metrics-inflight" class="badge badge-info">동시 요청 ${Number(metricsSnap.activeInFlight) || 0}</span>
          <button type="button" id="obs-metrics-refresh-btn" class="btn-action btn-download" style="border: none; cursor: pointer;">🔄 새로고침</button>
        </div>
      </div>

      <div class="stat-grid obs-stat-grid-4">
        <div class="stat-card">
          <div class="stat-label">총 요청 수</div>
          <div id="obs-metrics-total" class="stat-value">${Number(metricsSnap.totalRequests) || 0}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">오류율 (4xx / 5xx)</div>
          <div id="obs-metrics-error-rate" class="stat-value" style="color: ${(Number(metricsSnap.error5xx) || 0) > 0 ? '#f87171' : '#34d399'};">
            ${formatMsValue(metricsSnap.errorRatePercent)}%
          </div>
          <div id="obs-metrics-error-counts" style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">
            ${Number(metricsSnap.error4xx) || 0} / ${Number(metricsSnap.error5xx) || 0}
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-label">평균 응답</div>
          <div id="obs-metrics-avg" class="stat-value">${formatMsValue(metricsSnap.avgMs)} <span style="font-size: 11px; font-weight: normal; color: var(--text-muted);">ms</span></div>
        </div>
        <div class="stat-card">
          <div class="stat-label">P95 / P99 지연</div>
          <div id="obs-metrics-p95" class="stat-value" style="color: ${(Number(metricsSnap.p95Ms) || 0) >= 2000 ? '#fbbf24' : '#38bdf8'};">
            ${formatMsValue(metricsSnap.p95Ms)} <span style="font-size: 11px; font-weight: normal; color: var(--text-muted);">ms</span>
          </div>
          <div id="obs-metrics-p99" style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">
            P99: ${formatMsValue(metricsSnap.p99Ms)} ms
          </div>
        </div>
      </div>

      <div class="obs-table-wrap" style="max-height: 320px;">
        <table class="data-table" style="min-width: 660px; border-collapse: separate; border-spacing: 0;">
          <thead>
            <tr>
              <th style="width: 72px;">메서드</th>
              <th>라우트 패턴</th>
              <th style="text-align: right; width: 64px;">호출</th>
              <th style="text-align: right; width: 84px;">4xx / 5xx</th>
              <th style="text-align: right; width: 80px;">평균(ms)</th>
              <th style="text-align: right; width: 84px;">P95(ms)</th>
              <th style="text-align: right; width: 80px;">최대(ms)</th>
            </tr>
          </thead>
          <tbody id="obs-metrics-tbody">
            ${renderApiRouteRowsHtml(metricsSnap.routes)}
          </tbody>
        </table>
      </div>
    </div>

    <!-- 8. 📡 최근 관제 이벤트 타임라인 카드 -->
    <div class="card" id="obs-events-card">
      <div class="section-title">
        <span>📡 최근 관제 이벤트 타임라인</span>
        <div style="display: flex; align-items: center; gap: 8px;">
          <span id="obs-events-count" class="badge badge-info">표시 ${eventRender.visibleCount}건 / 수신 ${eventRender.totalCount}건</span>
          <button type="button" id="obs-events-refresh-btn" class="btn-action btn-download" style="border: none; cursor: pointer;">🔄 새로고침</button>
        </div>
      </div>

      <div class="obs-toolbar" style="margin-bottom: 8px;">
        <select id="obs-events-severity" class="obs-select" style="flex: 0 0 120px;" aria-label="이벤트 등급 필터">
          <option value="">등급: 전체</option>
          <option value="warning">warning</option>
          <option value="high">high</option>
          <option value="critical">critical</option>
          <option value="info">info</option>
        </select>

        <select id="obs-events-type" class="obs-select" style="flex: 0 0 175px;" aria-label="이벤트 유형 필터">
          <option value="">유형: 전체</option>
          <option value="api.response.slow">api.response.slow (지연)</option>
          <option value="api.*">api.* (API 전체)</option>
          <option value="security.*">security.* (보안)</option>
          <option value="audit.*">audit.* (감사)</option>
          <option value="system.*">system.* (자원/시스템)</option>
          <option value="admin.*">admin.* (관리자)</option>
        </select>

        <div style="display: flex; flex: 1; min-width: 150px; gap: 4px;">
          <input type="text" id="obs-events-cid" class="obs-input" placeholder="상관 ID (req_...)" aria-label="상관 ID 필터">
          <button type="button" id="obs-events-cid-clear" class="btn-action btn-delete" style="border: none; padding: 0 10px;" title="상관 ID 초기화">✕</button>
        </div>
      </div>

      <label class="obs-checkbox-row">
        <input type="checkbox" id="obs-events-hide-routine" checked>
        <span>정상 API 완료 이벤트(<code>api.request.completed</code> info) 숨기기</span>
      </label>

      <div class="obs-table-wrap" style="max-height: 340px;">
        <table class="data-table" style="min-width: 700px; border-collapse: separate; border-spacing: 0;">
          <thead>
            <tr>
              <th style="width: 145px;">시각 (KST)</th>
              <th style="width: 82px;">등급</th>
              <th style="width: 185px;">유형 / 출처</th>
              <th style="width: 145px;">상관 ID</th>
              <th>요약 메타데이터</th>
            </tr>
          </thead>
          <tbody id="obs-events-tbody">
            ${eventRender.rowsHtml}
          </tbody>
        </table>
      </div>
    </div>

    <style>
      .obs-toolbar {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
        margin-bottom: 10px;
      }
      .obs-select {
        flex: 1;
        min-width: 160px;
        background: #0f172a;
        border: 1px solid var(--border);
        border-radius: 8px;
        color: var(--text);
        padding: 8px 10px;
        font-size: 12.5px;
        outline: none;
      }
      .obs-select:focus {
        border-color: var(--primary);
      }
      .obs-input {
        padding: 7px 10px !important;
        font-size: 12px !important;
        font-family: monospace;
      }
      .obs-btn-run {
        white-space: nowrap;
        padding: 8px 14px;
      }
      .obs-btn-run:disabled, .obs-select:disabled {
        opacity: 0.55;
        cursor: not-allowed;
      }
      .obs-summary-bar {
        background: #0f172a;
        border: 1px solid var(--border);
        border-radius: 8px;
        padding: 9px 12px;
        font-size: 12px;
        color: #cbd5e1;
        margin-bottom: 10px;
      }
      .obs-error-box {
        background: rgba(239, 68, 68, 0.14);
        border: 1px solid rgba(239, 68, 68, 0.4);
        color: #fca5a5;
        border-radius: 8px;
        padding: 9px 12px;
        font-size: 12px;
        margin-bottom: 10px;
      }
      .obs-table-wrap {
        overflow: auto;
        border: 1px solid var(--border);
        border-radius: 8px;
        background: #0f172a;
      }
      .obs-table-wrap thead {
        position: sticky;
        top: 0;
        background: #1e293b;
        z-index: 2;
      }
      .obs-table-wrap th {
        background: #1e293b;
      }
      .obs-empty-cell {
        text-align: center;
        padding: 22px 12px !important;
        color: var(--text-muted);
        font-size: 12.5px;
      }
      .obs-test-err {
        margin-top: 4px;
        font-family: monospace;
        font-size: 11px;
        color: #fca5a5;
        background: rgba(239, 68, 68, 0.1);
        padding: 4px 6px;
        border-radius: 4px;
      }
      .obs-details summary {
        cursor: pointer;
        font-size: 12px;
        color: #38bdf8;
        font-weight: 600;
        user-select: none;
      }
      .obs-pre {
        margin: 8px 0 0 0;
        padding: 12px;
        background: #090d16;
        border: 1px solid var(--border);
        border-radius: 8px;
        color: #cbd5e1;
        font-family: monospace;
        font-size: 11.5px;
        line-height: 1.45;
        max-height: 260px;
        overflow: auto;
        white-space: pre-wrap;
        word-break: break-word;
      }
      .obs-stat-grid-4 {
        grid-template-columns: repeat(4, 1fr);
        margin-bottom: 14px;
      }
      .obs-method-pill {
        display: inline-block;
        font-family: monospace;
        font-size: 10.5px;
        font-weight: 700;
        padding: 2px 6px;
        border-radius: 4px;
      }
      .obs-method-read {
        background: rgba(59, 130, 246, 0.16);
        color: #60a5fa;
        border: 1px solid rgba(59, 130, 246, 0.35);
      }
      .obs-method-write {
        background: rgba(16, 185, 129, 0.16);
        color: #34d399;
        border: 1px solid rgba(16, 185, 129, 0.35);
      }
      .obs-method-delete {
        background: rgba(239, 68, 68, 0.16);
        color: #f87171;
        border: 1px solid rgba(239, 68, 68, 0.35);
      }
      .obs-sev-pill {
        display: inline-block;
        font-size: 10.5px;
        font-weight: 700;
        padding: 2px 7px;
        border-radius: 9999px;
        text-transform: uppercase;
      }
      .obs-sev-info {
        background: rgba(59, 130, 246, 0.15);
        color: #93c5fd;
        border: 1px solid rgba(59, 130, 246, 0.3);
      }
      .obs-sev-warning {
        background: rgba(245, 158, 11, 0.18);
        color: #fbbf24;
        border: 1px solid rgba(245, 158, 11, 0.35);
      }
      .obs-sev-high {
        background: rgba(239, 68, 68, 0.2);
        color: #f87171;
        border: 1px solid rgba(239, 68, 68, 0.4);
      }
      .obs-sev-critical {
        background: rgba(220, 38, 38, 0.35);
        color: #fecaca;
        border: 1px solid #ef4444;
      }
      .obs-checkbox-row {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 12px;
        color: var(--text-muted);
        margin: 0 0 10px 0;
        cursor: pointer;
      }
      .obs-cid-btn, .obs-meta-btn {
        background: transparent;
        border: none;
        padding: 0;
        font-family: monospace;
        font-size: 11px;
        color: #38bdf8;
        cursor: pointer;
        text-align: left;
      }
      .obs-cid-btn:hover, .obs-meta-btn:hover {
        text-decoration: underline;
      }
      .obs-meta-btn {
        color: #cbd5e1;
        max-width: 230px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        display: inline-block;
      }
      @media (max-width: 680px) {
        .obs-stat-grid-4 {
          grid-template-columns: repeat(2, 1fr);
        }
      }
    </style>

    <script>
      (function() {
        var initialState = (${serializeJsonForInlineScript(initialStatePayload)}) || {};
        var displayedEvents = Array.isArray(initialState.events) ? initialState.events : [];
        var isTestRequestInFlight = false;
        var selfTestPollTimer = null;
        var selfTestPollCount = 0;
        var MAX_POLL_COUNT = 45;

        function escapeClientHtml(val) {
          return String(val == null ? '' : val)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
        }

        function formatMsClient(val) {
          var n = Number(val);
          if (!Number.isFinite(n) || n < 0) return '0.00';
          return n.toFixed(2);
        }

        function formatKstClient(isoStr) {
          if (!isoStr) return '-';
          try {
            var dt = new Date(isoStr);
            if (Number.isNaN(dt.getTime())) return '-';
            return dt.toLocaleString('ko-KR', {
              timeZone: 'Asia/Seoul',
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
              hour12: false
            });
          } catch (e) {
            return '-';
          }
        }

        function stopSelfTestPolling() {
          if (selfTestPollTimer !== null) {
            clearInterval(selfTestPollTimer);
            selfTestPollTimer = null;
          }
          selfTestPollCount = 0;
        }

        function showSelfTestError(msg) {
          var box = document.getElementById('obs-selftest-error');
          if (!box) return;
          if (!msg) {
            box.style.display = 'none';
            box.textContent = '';
            return;
          }
          box.textContent = msg;
          box.style.display = 'block';
        }

        function setSelfTestRunningUi(isRunningNow) {
          var runBtn = document.getElementById('obs-selftest-run-btn');
          var suiteSelect = document.getElementById('obs-selftest-suite');
          var badge = document.getElementById('obs-selftest-status-badge');
          if (runBtn) {
            runBtn.disabled = Boolean(isRunningNow);
            runBtn.textContent = isRunningNow ? '⏳ 실행 중...' : '▶ 자가진단 실행';
          }
          if (suiteSelect) {
            suiteSelect.disabled = Boolean(isRunningNow);
          }
          if (isRunningNow && badge) {
            badge.className = 'badge badge-warning';
            badge.textContent = '⏳ 실행 중...';
          }
        }

        function renderSelfTestResultClient(result) {
          var badge = document.getElementById('obs-selftest-status-badge');
          var summary = document.getElementById('obs-selftest-summary');
          var tbody = document.getElementById('obs-selftest-tbody');
          var rawPre = document.getElementById('obs-selftest-raw-output');

          if (!result) {
            if (badge) {
              badge.className = 'badge badge-info';
              badge.textContent = '대기 중';
            }
            return;
          }

          if (badge) {
            if (result.ok) {
              badge.className = 'badge badge-success';
              badge.textContent = '✔ 통과 (' + (Number(result.pass) || 0) + '/' + (Number(result.total) || 0) + ')';
            } else {
              badge.className = 'badge badge-error';
              badge.textContent = '❌ 실패 (' + (Number(result.fail) || 0) + '건)';
            }
          }

          if (summary) {
            summary.textContent =
              '스위트: ' + (result.label || result.suite || '-') +
              ' | 통과 ' + (Number(result.pass) || 0) + '/' + (Number(result.total) || 0) +
              ' · 실패 ' + (Number(result.fail) || 0) +
              ' · 스킵 ' + (Number(result.skipped) || 0) +
              ' | 소요 ' + formatMsClient(result.durationMs) + 'ms' +
              ' | 완료(KST): ' + formatKstClient(result.finishedAt);
          }

          if (tbody) {
            var tests = Array.isArray(result.tests) ? result.tests : [];
            if (tests.length === 0) {
              tbody.innerHTML = '<tr><td colspan="4" class="obs-empty-cell">개별 테스트 항목이 파싱되지 않았습니다. 아래 원문 TAP 로그를 확인하세요.</td></tr>';
            } else {
              var rowsHtml = '';
              for (var i = 0; i < tests.length; i++) {
                var t = tests[i] || {};
                var st = (t.status === 'pass' || t.status === 'fail' || t.status === 'skip') ? t.status : 'fail';
                var pill = st === 'pass'
                  ? '<span class="status-pill status-200">PASS</span>'
                  : (st === 'skip' ? '<span class="status-pill status-404">SKIP</span>' : '<span class="status-pill status-500">FAIL</span>');
                var errBlock = t.error ? '<div class="obs-test-err">' + escapeClientHtml(t.error) + '</div>' : '';
                var durLabel = (t.durationMs !== null && t.durationMs !== undefined) ? (formatMsClient(t.durationMs) + ' ms') : '-';
                rowsHtml += '<tr>' +
                  '<td style="font-family:monospace;font-size:11.5px;color:var(--text-muted);white-space:nowrap;">' + (Number(t.index) || (i + 1)) + '</td>' +
                  '<td style="font-size:12px;color:#e2e8f0;word-break:break-word;"><div>' + escapeClientHtml(t.name || '-') + '</div>' + errBlock + '</td>' +
                  '<td style="text-align:center;white-space:nowrap;">' + pill + '</td>' +
                  '<td style="font-family:monospace;font-size:11.5px;color:var(--text-muted);text-align:right;white-space:nowrap;">' + escapeClientHtml(durLabel) + '</td>' +
                  '</tr>';
              }
              tbody.innerHTML = rowsHtml;
            }
          }

          if (rawPre) {
            rawPre.textContent = result.rawOutput || '실행된 로그가 없습니다.';
          }
        }

        async function fetchSelfTestStatus() {
          try {
            var res = await fetch('/api/admin/self-test');
            if (res.status === 401) {
              stopSelfTestPolling();
              setSelfTestRunningUi(false);
              showSelfTestError('🔒 관리자 세션이 만료되었습니다. 새로고침 후 재인증해 주세요.');
              return null;
            }
            if (!res.ok) return null;
            var data = await res.json();
            if (!data || !data.ok) return null;

            if (data.running) {
              setSelfTestRunningUi(true);
            } else {
              stopSelfTestPolling();
              setSelfTestRunningUi(false);
              showSelfTestError('');
              if (data.lastResult) {
                renderSelfTestResultClient(data.lastResult);
              }
            }
            return data;
          } catch (e) {
            return null;
          }
        }

        function startSelfTestPolling() {
          if (selfTestPollTimer !== null) return;
          selfTestPollCount = 0;
          selfTestPollTimer = setInterval(async function() {
            selfTestPollCount += 1;
            if (selfTestPollCount > MAX_POLL_COUNT) {
              stopSelfTestPolling();
              setSelfTestRunningUi(false);
              showSelfTestError('⏱️ 상태 폴링 대기 시간이 초과되었습니다. 상태 확인 버튼으로 다시 조회하세요.');
              return;
            }
            var data = await fetchSelfTestStatus();
            if (data && !data.running) {
              refreshMetrics();
              refreshEvents();
            }
          }, 1500);
        }

        async function runSelectedSelfTest() {
          if (isTestRequestInFlight) return;
          var suiteEl = document.getElementById('obs-selftest-suite');
          var suiteKey = suiteEl ? suiteEl.value : 'all';

          isTestRequestInFlight = true;
          var handedOverToPolling = false;
          showSelfTestError('');
          setSelfTestRunningUi(true);

          try {
            var res = await fetch('/api/admin/self-test', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ suite: suiteKey })
            });

            if (res.status === 401) {
              showSelfTestError('🔒 관리자 세션이 만료되었습니다. 새로고침 후 재인증해 주세요.');
              return;
            }

            var data = await res.json().catch(function() { return {}; });

            if (res.status === 409) {
              handedOverToPolling = true;
              showSelfTestError('⏳ 이미 다른 자가진단이 실행 중입니다. 완료 결과를 자동으로 수신합니다.');
              startSelfTestPolling();
              return;
            }

            if (!res.ok) {
              showSelfTestError('❌ 실행 실패 (HTTP ' + res.status + '): ' + (data.error || '알 수 없는 오류'));
              return;
            }

            renderSelfTestResultClient(data);
            refreshMetrics();
            refreshEvents();
          } catch (err) {
            showSelfTestError('❌ 통신 오류: ' + (err && err.message ? err.message : '요청 실패'));
          } finally {
            isTestRequestInFlight = false;
            if (!handedOverToPolling) {
              setSelfTestRunningUi(false);
            }
          }
        }

        async function refreshMetrics() {
          try {
            var res = await fetch('/api/admin/metrics');
            if (res.status === 401) return;
            if (!res.ok) return;
            var data = await res.json();
            if (!data || !data.ok || !data.api) return;
            var api = data.api;

            var inflightEl = document.getElementById('obs-metrics-inflight');
            var totalEl = document.getElementById('obs-metrics-total');
            var errRateEl = document.getElementById('obs-metrics-error-rate');
            var errCntEl = document.getElementById('obs-metrics-error-counts');
            var avgEl = document.getElementById('obs-metrics-avg');
            var p95El = document.getElementById('obs-metrics-p95');
            var p99El = document.getElementById('obs-metrics-p99');
            var tbody = document.getElementById('obs-metrics-tbody');

            if (inflightEl) inflightEl.textContent = '동시 요청 ' + (Number(api.activeInFlight) || 0);
            if (totalEl) totalEl.textContent = String(Number(api.totalRequests) || 0);
            if (errRateEl) {
              errRateEl.textContent = formatMsClient(api.errorRatePercent) + '%';
              errRateEl.style.color = (Number(api.error5xx) || 0) > 0 ? '#f87171' : '#34d399';
            }
            if (errCntEl) errCntEl.textContent = (Number(api.error4xx) || 0) + ' / ' + (Number(api.error5xx) || 0);
            if (avgEl) avgEl.innerHTML = formatMsClient(api.avgMs) + ' <span style="font-size:11px;font-weight:normal;color:var(--text-muted);">ms</span>';
            if (p95El) {
              p95El.innerHTML = formatMsClient(api.p95Ms) + ' <span style="font-size:11px;font-weight:normal;color:var(--text-muted);">ms</span>';
              p95El.style.color = (Number(api.p95Ms) || 0) >= 2000 ? '#fbbf24' : '#38bdf8';
            }
            if (p99El) p99El.textContent = 'P99: ' + formatMsClient(api.p99Ms) + ' ms';

            if (tbody) {
              var routes = Array.isArray(api.routes) ? api.routes : [];
              if (routes.length === 0) {
                tbody.innerHTML = '<tr><td colspan="7" class="obs-empty-cell">아직 누적된 API 요청 메트릭이 없습니다. (요청 발생 시 자동 집계)</td></tr>';
              } else {
                var html = '';
                for (var i = 0; i < routes.length; i++) {
                  var r = routes[i] || {};
                  var mUpper = String(r.method || 'GET').toUpperCase();
                  var mCls = (mUpper === 'POST' || mUpper === 'PUT') ? 'obs-method-write' : (mUpper === 'DELETE' ? 'obs-method-delete' : 'obs-method-read');
                  var e4 = Number(r.error4xx) || 0;
                  var e5 = Number(r.error5xx) || 0;
                  var errCell = e5 > 0
                    ? '<span style="color:#f87171;font-weight:700;">' + e4 + ' / ' + e5 + '</span>'
                    : (e4 > 0 ? '<span style="color:#fbbf24;font-weight:600;">' + e4 + ' / 0</span>' : '<span style="color:var(--text-muted);">0 / 0</span>');
                  var p95Num = Number(r.p95Ms) || 0;
                  var slowStyle = p95Num >= 2000 ? 'color:#fbbf24;font-weight:700;' : '';

                  html += '<tr>' +
                    '<td style="white-space:nowrap;"><span class="obs-method-pill ' + mCls + '">' + escapeClientHtml(mUpper) + '</span></td>' +
                    '<td style="font-family:monospace;font-size:11.5px;color:#93c5fd;white-space:nowrap;" title="' + escapeClientHtml(r.route || '') + '">' + escapeClientHtml(r.route || '/') + '</td>' +
                    '<td style="font-family:monospace;font-size:12px;font-weight:700;text-align:right;white-space:nowrap;">' + (Number(r.count) || 0) + '</td>' +
                    '<td style="font-family:monospace;font-size:11.5px;text-align:right;white-space:nowrap;">' + errCell + '</td>' +
                    '<td style="font-family:monospace;font-size:11.5px;text-align:right;white-space:nowrap;">' + formatMsClient(r.avgMs) + '</td>' +
                    '<td style="font-family:monospace;font-size:11.5px;text-align:right;white-space:nowrap;' + slowStyle + '">' + formatMsClient(p95Num) + (p95Num >= 2000 ? ' 🐢' : '') + '</td>' +
                    '<td style="font-family:monospace;font-size:11.5px;color:var(--text-muted);text-align:right;white-space:nowrap;">' + formatMsClient(r.maxMs) + '</td>' +
                    '</tr>';
                }
                tbody.innerHTML = html;
              }
            }
          } catch (e) {}
        }

        function summarizeMetaClient(meta) {
          if (!meta || typeof meta !== 'object') return '-';
          if (Object.keys(meta).length === 0) return '-';
          try {
            var s = JSON.stringify(meta);
            return s.length > 140 ? (s.slice(0, 140) + '…') : s;
          } catch (e) {
            return '[unserializable metadata]';
          }
        }

        async function refreshEvents() {
          try {
            var sevEl = document.getElementById('obs-events-severity');
            var typeEl = document.getElementById('obs-events-type');
            var cidEl = document.getElementById('obs-events-cid');
            var hideEl = document.getElementById('obs-events-hide-routine');

            var qs = new URLSearchParams();
            qs.set('limit', '100');
            if (sevEl && sevEl.value) qs.set('severity', sevEl.value);
            if (typeEl && typeEl.value) qs.set('eventType', typeEl.value);
            if (cidEl && cidEl.value.trim()) qs.set('correlationId', cidEl.value.trim());

            var res = await fetch('/api/admin/events?' + qs.toString());
            if (res.status === 401) return;
            if (!res.ok) return;
            var data = await res.json();
            if (!data || !data.ok) return;

            var hideRoutine = hideEl ? Boolean(hideEl.checked) : true;
            var rawList = Array.isArray(data.events) ? data.events : [];
            var filtered = [];
            for (var i = 0; i < rawList.length; i++) {
              var ev = rawList[i];
              if (hideRoutine && ev && ev.eventType === 'api.request.completed' && ev.severity === 'info') {
                continue;
              }
              filtered.push(ev);
              if (filtered.length >= ${DEFAULT_EVENTS_DISPLAY_LIMIT}) break;
            }

            displayedEvents = filtered;

            var countBadge = document.getElementById('obs-events-count');
            if (countBadge) {
              countBadge.textContent = '표시 ' + filtered.length + '건 / 수신 ' + rawList.length + '건';
            }

            var tbody = document.getElementById('obs-events-tbody');
            if (!tbody) return;

            if (filtered.length === 0) {
              tbody.innerHTML = '<tr><td colspan="5" class="obs-empty-cell">표시할 관제 이벤트가 없습니다. (필터를 변경하거나 정상 API 숨김을 해제해 보세요)</td></tr>';
              return;
            }

            var html = '';
            for (var j = 0; j < filtered.length; j++) {
              var item = filtered[j] || {};
              var sev = item.severity || 'info';
              var sevCls = sev === 'critical' ? 'obs-sev-critical' : (sev === 'high' ? 'obs-sev-high' : (sev === 'warning' ? 'obs-sev-warning' : 'obs-sev-info'));
              var cid = item.correlationId ? String(item.correlationId) : '';
              var cidCell = cid
                ? '<button type="button" class="obs-cid-btn" data-obs-cid="' + escapeClientHtml(cid) + '" title="클릭하여 이 상관 ID로 필터링">' + escapeClientHtml(cid) + '</button>'
                : '<span style="color:var(--text-muted);font-size:11px;">-</span>';
              var metaPreview = summarizeMetaClient(item.metadata);

              html += '<tr>' +
                '<td style="font-family:monospace;font-size:11px;color:var(--text-muted);white-space:nowrap;">' + escapeClientHtml(formatKstClient(item.timestamp)) + '</td>' +
                '<td style="white-space:nowrap;"><span class="obs-sev-pill ' + sevCls + '">' + escapeClientHtml(sev) + '</span></td>' +
                '<td style="white-space:nowrap;"><div style="font-family:monospace;font-size:11.5px;color:#e2e8f0;font-weight:600;">' + escapeClientHtml(item.eventType || 'unknown') + '</div><div style="font-size:10.5px;color:var(--text-muted);">' + escapeClientHtml(item.source || 'core') + '</div></td>' +
                '<td style="white-space:nowrap;">' + cidCell + '</td>' +
                '<td style="font-family:monospace;font-size:11px;color:#cbd5e1;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><button type="button" class="obs-meta-btn" data-obs-event-idx="' + j + '" title="' + escapeClientHtml(metaPreview) + '">👁️ ' + escapeClientHtml(metaPreview) + '</button></td>' +
                '</tr>';
            }
            tbody.innerHTML = html;
          } catch (e) {}
        }

        var runBtn = document.getElementById('obs-selftest-run-btn');
        if (runBtn) runBtn.addEventListener('click', runSelectedSelfTest);

        var testRefreshBtn = document.getElementById('obs-selftest-refresh-btn');
        if (testRefreshBtn) {
          testRefreshBtn.addEventListener('click', async function() {
            var data = await fetchSelfTestStatus();
            if (data && !data.running) {
              refreshMetrics();
              refreshEvents();
            }
          });
        }

        var metricsRefreshBtn = document.getElementById('obs-metrics-refresh-btn');
        if (metricsRefreshBtn) metricsRefreshBtn.addEventListener('click', refreshMetrics);

        var eventsRefreshBtn = document.getElementById('obs-events-refresh-btn');
        if (eventsRefreshBtn) eventsRefreshBtn.addEventListener('click', refreshEvents);

        var sevFilter = document.getElementById('obs-events-severity');
        if (sevFilter) sevFilter.addEventListener('change', refreshEvents);

        var typeFilter = document.getElementById('obs-events-type');
        if (typeFilter) typeFilter.addEventListener('change', refreshEvents);

        var hideRoutineCheck = document.getElementById('obs-events-hide-routine');
        if (hideRoutineCheck) hideRoutineCheck.addEventListener('change', refreshEvents);

        var cidInput = document.getElementById('obs-events-cid');
        if (cidInput) {
          cidInput.addEventListener('keydown', function(e) {
            if (e.key === 'Enter') {
              e.preventDefault();
              refreshEvents();
            }
          });
        }

        var cidClearBtn = document.getElementById('obs-events-cid-clear');
        if (cidClearBtn) {
          cidClearBtn.addEventListener('click', function() {
            if (cidInput) cidInput.value = '';
            refreshEvents();
          });
        }

        var eventsTbody = document.getElementById('obs-events-tbody');
        if (eventsTbody) {
          eventsTbody.addEventListener('click', function(e) {
            var cidBtn = e.target.closest('[data-obs-cid]');
            if (cidBtn) {
              var cid = cidBtn.getAttribute('data-obs-cid') || '';
              if (cidInput) cidInput.value = cid;
              refreshEvents();
              return;
            }

            var metaBtn = e.target.closest('[data-obs-event-idx]');
            if (metaBtn) {
              var idx = Number(metaBtn.getAttribute('data-obs-event-idx'));
              var evt = displayedEvents[idx];
              if (!evt) return;
              var modal = document.getElementById('modal-json-preview');
              var titleEl = document.getElementById('json-preview-title');
              var preEl = document.getElementById('json-preview-content');
              if (modal && preEl) {
                if (titleEl) titleEl.textContent = '📡 이벤트 상세 (' + (evt.eventType || 'event') + ')';
                preEl.textContent = JSON.stringify(evt, null, 2);
                modal.classList.add('active');
              }
            }
          });
        }

        if (initialState.running) {
          startSelfTestPolling();
        }
      })();
    </script>
  `;
}