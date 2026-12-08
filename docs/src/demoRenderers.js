/**
 * @file docs/src/demoRenderers.js
 * @description 정적 데모용 4개 탭 및 전체 모달 순수 HTML 렌더러 모듈 (ESM Component)
 * - 원본 8개 뷰 모듈(adminViews, adminDashboardTab, adminObservabilityWidgets, adminUsersTab,
 *   adminUserLibraryModal, adminSharedFoldersTab, adminFolderModal, adminSettingsTab)의
 *   마크업과 시각 구조를 동일하게 재현합니다.
 * - 모든 동적 텍스트는 escapeHtml()을 통해 XSS 안전하게 이스케이프됩니다.
 */

import {
  escapeHtml,
  formatKstDateTime,
  formatMsValue,
  formatBytes
} from './demoHtmlUtils.js';

const ANOMALY_LABELS = {
  JSON_CORRUPTED: '🚨 JSON 파손',
  JSON_MISSING: '⚠️ 메타(.json) 없음',
  EPUB_MISSING: '⚠️ EPUB 누락',
  ZERO_BYTE_EPUB: '🚨 0KB EPUB',
  DUPLICATE_LOCATION: '⚠️ books/archive 중복',
  ORPHAN_COVER_REF: '⚠️ 표지 실물 없음'
};

/**
 * HTTP 메서드에 따른 CSS 배지 클래스를 반환합니다.
 * @param {string} method - HTTP 메서드
 * @returns {string} CSS 클래스명
 */
function getMethodPillClass(method) {
  const upper = String(method || 'GET').toUpperCase();
  if (upper === 'POST' || upper === 'PUT') return 'obs-method-write';
  if (upper === 'DELETE') return 'obs-method-delete';
  return 'obs-method-read';
}

/**
 * 이벤트 심각도에 따른 CSS 배지 클래스를 반환합니다.
 * @param {string} severity - 심각도
 * @returns {string} CSS 클래스명
 */
function getSeverityClass(severity) {
  if (severity === 'critical') return 'obs-sev-critical';
  if (severity === 'high') return 'obs-sev-high';
  if (severity === 'warning') return 'obs-sev-warning';
  return 'obs-sev-info';
}

/**
 * 이벤트 metadata 객체를 짧은 요약 문자열로 변환합니다.
 * @param {Record<string, any>|null|undefined} metadata - 메타데이터
 * @returns {string} 요약 문자열
 */
function summarizeMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object') return '-';
  if (Object.keys(metadata).length === 0) return '-';
  try {
    const compact = JSON.stringify(metadata);
    return compact.length > 140 ? `${compact.slice(0, 140)}…` : compact;
  } catch (_) {
    return '[unserializable metadata]';
  }
}

/**
 * 상단 알림 배너 HTML을 생성합니다.
 * @param {{ type: 'success'|'error', message: string }|null} banner - 배너 상태
 * @returns {string} 배너 HTML 문자열
 */
export function renderAlertBannerHtml(banner) {
  if (!banner || !banner.message) return '';
  if (banner.type === 'error') {
    return `<div class="alert alert-error">❌ ${escapeHtml(banner.message)}</div>`;
  }
  return `<div class="alert alert-success">✔ ${escapeHtml(banner.message)}</div>`;
}

/**
 * 자가진단 테스트 항목 테이블 행 HTML을 생성합니다.
 * @param {Object|null} result - 자가진단 결과 객체
 * @returns {string} tbody 내부 HTML
 */
export function renderSelfTestRowsHtml(result) {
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
    const errorHtml = t.error ? `<div class="obs-test-err">${escapeHtml(t.error)}</div>` : '';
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
 * @param {Array<Object>} routes - 라우트 메트릭 목록
 * @returns {string} tbody 내부 HTML
 */
export function renderApiRouteRowsHtml(routes = []) {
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
 * 관제 이벤트 타임라인 행 HTML을 생성합니다.
 * @param {Array<Object>} events - 표시할 이벤트 배열
 * @returns {string} tbody 내부 HTML
 */
export function renderEventTimelineRowsHtml(events = []) {
  if (!Array.isArray(events) || events.length === 0) {
    return `
      <tr>
        <td colspan="5" class="obs-empty-cell">
          표시할 관제 이벤트가 없습니다. (필터를 변경하거나 정상 API 숨김을 해제해 보세요)
        </td>
      </tr>
    `;
  }

  return events.map((evt, idx) => {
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
}

/**
 * 📊 [탭 1] 관제 대시보드 및 통합 관제·자가진단 위젯 HTML을 생성합니다.
 * @param {Object} state - 데모 전체 상태 객체
 * @param {Object} eventView - 필터링된 이벤트 뷰 데이터 ({ totalCount, events, filters })
 * @returns {string} 탭 1 HTML 문자열
 */
export function renderDashboardTabHtml(state, eventView) {
  const { systemStats, storageMetrics, recentLogs, logFiles, crashReports, env, selfTest, apiMetrics } = state;
  const allowedOrigin = env.ALLOWED_ORIGIN || '*';
  const isOriginStrict = allowedOrigin !== '*';

  const count403 = recentLogs.filter((l) => l.status === 403 || l.status === 405).length;
  const count429 = recentLogs.filter((l) => l.status === 429).length;
  const count500 = recentLogs.filter((l) => l.status >= 500).length;
  const totalThreats = count403 + count429;

  let securityBadgeHtml = '<span class="badge badge-success">✔ 실시간 보호 중 (위협 0건)</span>';
  if (totalThreats > 0) {
    securityBadgeHtml = `<span class="badge badge-error" style="background:rgba(239,68,68,0.25);color:#f87171;border:1px solid #ef4444;font-weight:700;">🚨 최근 차단 ${totalThreats}건 감지</span>`;
  } else if (count500 > 0) {
    securityBadgeHtml = `<span class="badge badge-warning">⚠️ 서버 오류 ${count500}건 발생</span>`;
  }

  let activityLogsHtml = '';
  if (!recentLogs || recentLogs.length === 0) {
    activityLogsHtml = `
      <div style="text-align: center; padding: 24px 12px; color: var(--text-muted); font-size: 13px;">
        <span style="font-size: 20px; display: block; margin-bottom: 4px;">📡</span>
        아직 기록된 서버 활동 로그가 없습니다. (대기 중)
      </div>
    `;
  } else {
    const logRows = recentLogs.map((l) => {
      let statusBadge = '<span class="status-pill status-200">200 OK</span>';
      if (l.status === 401) statusBadge = '<span class="status-pill status-403">401 미인증</span>';
      else if (l.status === 403) statusBadge = '<span class="status-pill status-403">403 차단</span>';
      else if (l.status === 405) statusBadge = '<span class="status-pill status-403">405 불가</span>';
      else if (l.status === 429) statusBadge = '<span class="status-pill status-429">429 락</span>';
      else if (l.status === 404) statusBadge = '<span class="status-pill status-404">404 없음</span>';
      else if (l.status >= 500) statusBadge = `<span class="status-pill status-500">${l.status} 에러</span>`;

      const safeUser = escapeHtml(l.user || '-');
      const userBadge = safeUser.includes('Root') || safeUser === '-'
        ? `<span style="color:var(--text-muted); font-size:11.5px;">${safeUser}</span>`
        : `<span style="color:#38bdf8; font-weight:600; font-size:12px;">👤 ${safeUser}</span>`;

      return `
        <tr>
          <td style="font-family: monospace; font-size: 11.5px; color: var(--text-muted); white-space: nowrap;">${escapeHtml(l.timestamp)}</td>
          <td style="font-family: monospace; font-size: 11.5px; color: #a78bfa; white-space: nowrap;">${escapeHtml(l.ip)}</td>
          <td style="white-space: nowrap;">${userBadge}</td>
          <td style="font-size: 11.5px; color: #e2e8f0; white-space: nowrap;">${escapeHtml(l.device)}</td>
          <td style="font-size: 12px; font-weight: 600; white-space: nowrap;">${escapeHtml(l.action)}</td>
          <td style="font-size: 11.5px; color: var(--text-muted); max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${escapeHtml(l.target)}">${escapeHtml(l.target)}</td>
          <td style="text-align: right; white-space: nowrap;">${statusBadge}</td>
        </tr>
      `;
    }).join('');

    activityLogsHtml = `
      <div style="max-height: 400px; overflow: auto; margin-top: 8px; border: 1px solid var(--border); border-radius: 8px; background: #0f172a;">
        <table class="data-table" style="min-width: 720px; border-collapse: separate; border-spacing: 0;">
          <thead style="position: sticky; top: 0; background: #1e293b; z-index: 2;">
            <tr>
              <th style="background: #1e293b;">시각 (KST)</th>
              <th style="background: #1e293b;">IP</th>
              <th style="background: #1e293b;">사용자 (서재)</th>
              <th style="background: #1e293b;">기기 / 환경</th>
              <th style="background: #1e293b;">동작</th>
              <th style="background: #1e293b;">대상</th>
              <th style="background: #1e293b; text-align: right;">상태</th>
            </tr>
          </thead>
          <tbody>${logRows}</tbody>
        </table>
      </div>
    `;
  }

  let logFilesHtml = '';
  if (!logFiles || logFiles.length === 0) {
    logFilesHtml = `
      <div style="text-align: center; padding: 24px 12px; color: var(--text-muted); font-size: 13px;">
        <span style="font-size: 20px; display: block; margin-bottom: 4px;">📂</span>
        누적된 일자별 로그 파일이 없습니다.
      </div>
    `;
  } else {
    const fileRows = logFiles.map((f) => {
      const safeDate = escapeHtml(f.date);
      const safeRelPath = escapeHtml(f.relativePath);
      const previewTitle = `📁 감사 로그 (${safeDate})`;

      return `
        <tr>
          <td style="font-family: monospace; font-size: 12.5px; font-weight: 600; color: #38bdf8; white-space: nowrap; cursor: pointer;"
              data-action="preview-json" data-preview-kind="log" data-preview-key="${safeRelPath}" data-preview-title="${previewTitle}" title="클릭하여 JSON 바로 보기">
            📅 ${safeDate}
          </td>
          <td style="font-family: monospace; font-size: 11.5px; color: #93c5fd; white-space: nowrap; cursor: pointer; text-decoration: underline dotted;"
              data-action="preview-json" data-preview-kind="log" data-preview-key="${safeRelPath}" data-preview-title="${previewTitle}" title="클릭하여 JSON 바로 보기">
            ${safeRelPath}
          </td>
          <td style="text-align: center; white-space: nowrap;">
            <span style="background: rgba(59,130,246,0.15); color: #60a5fa; border: 1px solid rgba(59,130,246,0.3); font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 4px;">
              ${Number(f.linesCount) || 0}건 기록
            </span>
          </td>
          <td style="font-size: 11.5px; color: var(--text-muted); text-align: right; white-space: nowrap;">${escapeHtml(f.sizeKb)}</td>
          <td style="text-align: right; white-space: nowrap;">
            <button type="button" class="btn-action btn-download" style="margin-right: 4px; border: none; cursor: pointer;"
                    data-action="preview-json" data-preview-kind="log" data-preview-key="${safeRelPath}" data-preview-title="${previewTitle}" title="JSON 바로 보기">👁️</button>
            <button type="button" class="btn-action btn-download" style="margin-right: 4px; border: none; cursor: pointer;"
                    data-action="download-demo-json" data-preview-kind="log" data-preview-key="${safeRelPath}" data-download-name="access-${safeDate}.json" title="샘플 JSON 다운로드">📥</button>
            <button type="button" class="btn-action btn-delete"
                    data-action="delete-log-file" data-file-path="${safeRelPath}" data-file-date="${safeDate}" title="삭제">🗑️</button>
          </td>
        </tr>
      `;
    }).join('');

    logFilesHtml = `
      <div style="max-height: 380px; overflow: auto; margin-top: 8px; border: 1px solid var(--border); border-radius: 8px; background: #0f172a;">
        <table class="data-table" style="min-width: 600px; border-collapse: separate; border-spacing: 0;">
          <thead style="position: sticky; top: 0; background: #1e293b; z-index: 2;">
            <tr>
              <th style="background: #1e293b;">기록 일자</th>
              <th style="background: #1e293b;">저장 경로 (클릭 바로보기)</th>
              <th style="background: #1e293b; text-align: center;">활동/접근 수</th>
              <th style="background: #1e293b; text-align: right;">용량</th>
              <th style="background: #1e293b; text-align: right;">작업</th>
            </tr>
          </thead>
          <tbody>${fileRows}</tbody>
        </table>
      </div>
    `;
  }

  let crashReportsHtml = '';
  if (!crashReports || crashReports.length === 0) {
    crashReportsHtml = `
      <div style="text-align: center; padding: 24px 12px; color: var(--text-muted); font-size: 13px;">
        <span style="font-size: 20px; display: block; margin-bottom: 4px;">✨</span>
        수집된 조판 결함 리포트가 없습니다. (정상 상태)
      </div>
    `;
  } else {
    const crashRows = crashReports.map((r) => {
      const dateStr = formatKstDateTime(r.createdAt, false);
      const safeName = escapeHtml(r.fileName);
      const rawUserFolder = r.userFolder || 'root';
      const safeUserFolder = escapeHtml(rawUserFolder);
      const userFolderBadge = rawUserFolder === 'root'
        ? '<span style="color:var(--text-muted); font-size:11.5px; font-family:monospace;">root</span>'
        : `<span style="color:#38bdf8; font-weight:600; font-size:11.5px; font-family:monospace;">👤 ${safeUserFolder}</span>`;
      const previewTitle = `🔬 조판 리포트 (${safeName} · ${safeUserFolder})`;

      return `
        <tr>
          <td style="font-family: monospace; font-size: 11.5px; color: #38bdf8; white-space: nowrap; cursor: pointer; text-decoration: underline dotted;"
              data-action="preview-json" data-preview-kind="crash" data-preview-key="${safeName}" data-preview-title="${previewTitle}" title="클릭하여 JSON 바로 보기">
            ${safeName}
          </td>
          <td style="white-space: nowrap;">${userFolderBadge}</td>
          <td style="font-size: 12px; color: var(--text-muted); white-space: nowrap;">${escapeHtml(dateStr)}</td>
          <td style="text-align: center; white-space: nowrap;">
            <span style="background: rgba(239,68,68,0.15); color: #f87171; border: 1px solid rgba(239,68,68,0.3); font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 4px;">
              ${Number(r.totalAnomalies) || 0}건
            </span>
          </td>
          <td style="font-size: 11.5px; color: var(--text-muted); text-align: right; white-space: nowrap;">${escapeHtml(r.sizeKb)}</td>
          <td style="text-align: right; white-space: nowrap;">
            <button type="button" class="btn-action btn-download" style="margin-right: 4px; border: none; cursor: pointer;"
                    data-action="preview-json" data-preview-kind="crash" data-preview-key="${safeName}" data-preview-title="${previewTitle}" title="JSON 바로 보기">👁️</button>
            <button type="button" class="btn-action btn-download" style="margin-right: 4px; border: none; cursor: pointer;"
                    data-action="download-demo-json" data-preview-kind="crash" data-preview-key="${safeName}" data-download-name="${safeName}" title="샘플 JSON 다운로드">📥</button>
            <button type="button" class="btn-action btn-delete"
                    data-action="delete-crash-report" data-file-name="${safeName}" title="삭제">🗑️</button>
          </td>
        </tr>
      `;
    }).join('');

    crashReportsHtml = `
      <div style="max-height: 380px; overflow: auto; margin-top: 8px; border: 1px solid var(--border); border-radius: 8px; background: #0f172a;">
        <table class="data-table" style="min-width: 660px; border-collapse: separate; border-spacing: 0;">
          <thead style="position: sticky; top: 0; background: #1e293b; z-index: 2;">
            <tr>
              <th style="background: #1e293b;">파일명 (클릭 바로보기)</th>
              <th style="background: #1e293b;">소유 (폴더)</th>
              <th style="background: #1e293b;">발생 시각 (KST)</th>
              <th style="background: #1e293b; text-align: center;">결함 수</th>
              <th style="background: #1e293b; text-align: right;">크기</th>
              <th style="background: #1e293b; text-align: right;">작업</th>
            </tr>
          </thead>
          <tbody>${crashRows}</tbody>
        </table>
      </div>
    `;
  }

  const suites = selfTest.suites || [];
  const lastResult = selfTest.lastResult || null;
  const suiteOptionsHtml = suites.map((s) => {
    const selected = s.key === (lastResult?.suite || 'all') ? ' selected' : '';
    const countLabel = s.availableCount > 0 ? `${s.availableCount}개 파일` : '파일 없음';
    return `<option value="${escapeHtml(s.key)}"${selected}>${escapeHtml(s.label)} (${escapeHtml(countLabel)})</option>`;
  }).join('');

  const selfTestBadgeHtml = selfTest.running
    ? '<span id="obs-selftest-status-badge" class="badge badge-warning">⏳ 실행 중...</span>'
    : (lastResult
      ? (lastResult.ok
        ? `<span id="obs-selftest-status-badge" class="badge badge-success">✔ 통과 (${Number(lastResult.pass) || 0}/${Number(lastResult.total) || 0})</span>`
        : `<span id="obs-selftest-status-badge" class="badge badge-error">❌ 실패 (${Number(lastResult.fail) || 0}건)</span>`)
      : '<span id="obs-selftest-status-badge" class="badge badge-info">대기 중</span>');

  const selfTestSummaryText = lastResult
    ? `스위트: ${lastResult.label || lastResult.suite} | 통과 ${lastResult.pass}/${lastResult.total} · 실패 ${lastResult.fail} · 스킵 ${lastResult.skipped} | 소요 ${formatMsValue(lastResult.durationMs)}ms | 완료(KST): ${formatKstDateTime(lastResult.finishedAt)}`
    : '서버 본 데이터(./data)와 완전히 격리된 자식 프로세스(node --test)로 계약 테스트를 실행합니다.';

  const filters = eventView.filters || {};

  return `
    <!-- 상단 가로 1줄 실시간 시스템 자원 게이지 바 -->
    <div class="card" style="padding: 14px 18px; margin-bottom: 16px; background: #0f172a; border: 1px solid var(--border);">
      <div class="system-gauge-container">
        <div class="gauge-item">
          <div class="gauge-label-row">
            <span class="gauge-title">🖥️ CPU (1분 평균)</span>
            <span id="gauge-cpu-val" class="gauge-val ${systemStats.cpu >= 80 ? 'gauge-alert' : ''}">${systemStats.cpu}%</span>
          </div>
          <div class="gauge-track">
            <div id="gauge-cpu-bar" class="gauge-bar ${systemStats.cpu >= 80 ? 'bar-alert' : 'bar-normal'}" style="width: ${systemStats.cpu}%;"></div>
          </div>
        </div>

        <div class="gauge-divider"></div>

        <div class="gauge-item">
          <div class="gauge-label-row">
            <span class="gauge-title">🧠 RAM 사용량</span>
            <span id="gauge-ram-val" class="gauge-val ${systemStats.ram >= 80 ? 'gauge-alert' : ''}">${systemStats.ram}%</span>
          </div>
          <div class="gauge-track">
            <div id="gauge-ram-bar" class="gauge-bar ${systemStats.ram >= 80 ? 'bar-alert' : 'bar-normal'}" style="width: ${systemStats.ram}%;"></div>
          </div>
        </div>

        <div class="gauge-divider"></div>

        <div class="gauge-item">
          <div class="gauge-label-row">
            <span class="gauge-title">💾 DISK 스토리지</span>
            <span id="gauge-disk-val" class="gauge-val ${systemStats.disk >= 80 ? 'gauge-alert' : ''}">${systemStats.disk}%</span>
          </div>
          <div class="gauge-track">
            <div id="gauge-disk-bar" class="gauge-bar ${systemStats.disk >= 80 ? 'bar-alert' : 'bar-normal'}" style="width: ${systemStats.disk}%;"></div>
          </div>
        </div>
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; font-size:11px; color:var(--text-muted);">
        <span>⚡ 10초 주기 실시간 관제 시뮬레이션 중 (자원 80% 초과 시 Discord 자동 통지)</span>
        <span id="gauge-sync-time">산출(KST): ${escapeHtml(systemStats.lastCheckedAt)}</span>
      </div>
    </div>

    <!-- 1. 실시간 디스크 & 도서 현황 카드 -->
    <div class="card">
      <div class="section-title">
        <span>💾 실시간 저장소 및 도서 현황</span>
        <span class="badge badge-info">60초 자동 갱신</span>
      </div>
      <div class="stat-grid">
        <div class="stat-card">
          <div class="stat-label">활성 도서 (books)</div>
          <div class="stat-value">${Number(storageMetrics.activeBooksCount) || 0} <span style="font-size: 12px; font-weight: normal; color: var(--text-muted);">권</span></div>
        </div>
        <div class="stat-card">
          <div class="stat-label">보관 도서 (archive)</div>
          <div class="stat-value" style="color: #a78bfa;">${Number(storageMetrics.archivedBooksCount) || 0} <span style="font-size: 12px; font-weight: normal; color: var(--text-muted);">권</span></div>
        </div>
        <div class="stat-card">
          <div class="stat-label">데이터 총 용량</div>
          <div class="stat-value" style="color: #34d399;">${escapeHtml(storageMetrics.totalDataSizeMb || '0.0 MB')}</div>
        </div>
      </div>
      <p style="font-size: 12px; color: var(--text-muted); margin: 0; text-align: right;">
        최근 산출 시각(KST): ${escapeHtml(storageMetrics.lastCalculatedAt || '-')}
      </p>
    </div>

    <!-- 2. 서버 보안 거버넌스 및 방어선 상태 카드 -->
    <div class="card">
      <div class="section-title">
        <span>🛡️ 서버 보안 거버넌스 및 방어선 상태</span>
        ${securityBadgeHtml}
      </div>
      <div class="stat-grid" style="grid-template-columns: repeat(2, 1fr); gap: 10px; margin-bottom: 12px;">
        <div class="stat-card" style="text-align: left; padding: 10px 14px;">
          <div style="display: flex; align-items: center; justify-content: space-between;">
            <span style="font-size: 12.5px; font-weight: 600;">심볼릭 링크 &amp; 경로 격리</span>
            <span class="badge ${count403 > 0 ? 'badge-error' : 'badge-success'}" style="font-size: 10.5px;">
              ${count403 > 0 ? `${count403}건 차단됨` : 'realpath 실측'}
            </span>
          </div>
          <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 4px;">시스템 루트(/etc) 탈출 차단</div>
        </div>

        <div class="stat-card" style="text-align: left; padding: 10px 14px;">
          <div style="display: flex; align-items: center; justify-content: space-between;">
            <span style="font-size: 12.5px; font-weight: 600;">도서 확장자 보호</span>
            <span class="badge badge-success" style="font-size: 10.5px;">화이트리스트</span>
          </div>
          <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 4px;">.epub, .txt, .webp, .json 만 허용</div>
        </div>

        <div class="stat-card" style="text-align: left; padding: 10px 14px;">
          <div style="display: flex; align-items: center; justify-content: space-between;">
            <span style="font-size: 12.5px; font-weight: 600;">요청 폭주 제한 (Rate Limit)</span>
            <span class="badge ${count429 > 0 ? 'badge-warning' : 'badge-info'}" style="font-size: 10.5px;">
              ${count429 > 0 ? `${count429}건 초과 락` : '600회 / 분'}
            </span>
          </div>
          <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 4px;">IP 기반 비정상 트래픽 방어</div>
        </div>

        <div class="stat-card" style="text-align: left; padding: 10px 14px;">
          <div style="display: flex; align-items: center; justify-content: space-between;">
            <span style="font-size: 12.5px; font-weight: 600;">로그 민감정보 마스킹</span>
            <span class="badge badge-success" style="font-size: 10.5px;">실시간 소독</span>
          </div>
          <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 4px;">토큰/비밀번호 디스크 노출 차단</div>
        </div>
      </div>

      <div style="display: flex; align-items: center; justify-content: space-between; background: #0f172a; padding: 10px 14px; border-radius: 8px; border: 1px solid var(--border); font-size: 12px;">
        <span style="color: var(--text-muted);">웹 뷰어 출처(CORS) 방어 상태:</span>
        <span class="badge ${isOriginStrict ? 'badge-success' : 'badge-warning'}">
          ${isOriginStrict ? '지정 도메인 한정 허용' : '전체 허용 (*) - 주의'}
        </span>
      </div>
    </div>

    <!-- 3. 일자별 보안 감사 로그 다운로드 센터 -->
    <div class="card">
      <div class="section-title">
        <span>📁 일자별 보안 감사 로그 다운로드 센터 (${logFiles.length}일분 보관 중)</span>
      </div>
      <p style="font-size: 12.5px; color: var(--text-muted); margin: 0 0 10px 0;">
        파일명 또는 <strong>👁️</strong> 버튼을 클릭하면 브라우저에서 JSON 내용을 바로 볼 수 있습니다.
      </p>
      ${logFilesHtml}
    </div>

    <!-- 4. 최근 30건 실시간 기기/IP 활동 로그 위젯 -->
    <div class="card">
      <div class="section-title">
        <span>📋 최근 실시간 활동 로그 (최근 30건 FIFO 링 버퍼)</span>
        <span class="badge badge-success">실시간 관제 중 (KST)</span>
      </div>
      <p style="font-size: 12.5px; color: var(--text-muted); margin: 0 0 10px 0;">
        사용자별 도서 동기화, 다운로드 및 접근 이력이 한국 표준시(KST) 기준으로 표출됩니다.
      </p>
      ${activityLogsHtml}
    </div>

    <!-- 5. 조판 결함 및 크래시 리포트 다운로드 센터 -->
    <div class="card">
      <div class="section-title">
        <span>🔬 조판 결함 및 크래시 리포트 (${crashReports ? crashReports.length : 0}건)</span>
        ${crashReports && crashReports.length > 0 ? '<button type="button" class="btn-clear-all" style="border:none;cursor:pointer;" data-action="clear-crash-reports">🧹 전체 비우기</button>' : ''}
      </div>
      <p style="font-size: 12.5px; color: var(--text-muted); margin: 0 0 10px 0;">
        파일명 또는 <strong>👁️</strong> 버튼을 클릭하면 진단 JSON 내용을 바로 확인할 수 있습니다.
      </p>
      ${crashReportsHtml}
    </div>

    <!-- 6. 🧪 서버 자가진단 테스트 러너 카드 -->
    <div class="card" id="obs-selftest-card">
      <div class="section-title">
        <span>🧪 서버 자가진단 테스트 러너</span>
        ${selfTestBadgeHtml}
      </div>

      <div class="obs-toolbar">
        <select id="obs-selftest-suite" class="obs-select" aria-label="자가진단 스위트 선택">
          ${suiteOptionsHtml}
        </select>
        <button type="button" id="obs-selftest-run-btn" class="btn-modal-select obs-btn-run" data-action="run-selftest">
          ▶ 자가진단 실행
        </button>
        <button type="button" id="obs-selftest-refresh-btn" class="btn-action btn-download" style="border: none; cursor: pointer;" data-action="refresh-selftest" title="자가진단 상태 새로고침">
          🔄 상태 확인
        </button>
      </div>

      <div id="obs-selftest-summary" class="obs-summary-bar">${escapeHtml(selfTestSummaryText)}</div>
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
          <span id="obs-metrics-inflight" class="badge badge-info">동시 요청 ${Number(apiMetrics.activeInFlight) || 0}</span>
          <button type="button" id="obs-metrics-refresh-btn" class="btn-action btn-download" style="border: none; cursor: pointer;" data-action="refresh-metrics">🔄 새로고침</button>
        </div>
      </div>

      <div class="stat-grid obs-stat-grid-4">
        <div class="stat-card">
          <div class="stat-label">총 요청 수</div>
          <div id="obs-metrics-total" class="stat-value">${Number(apiMetrics.totalRequests) || 0}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">오류율 (4xx / 5xx)</div>
          <div id="obs-metrics-error-rate" class="stat-value" style="color: ${(Number(apiMetrics.error5xx) || 0) > 0 ? '#f87171' : '#34d399'};">
            ${formatMsValue(apiMetrics.errorRatePercent)}%
          </div>
          <div id="obs-metrics-error-counts" style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">
            ${Number(apiMetrics.error4xx) || 0} / ${Number(apiMetrics.error5xx) || 0}
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-label">평균 응답</div>
          <div id="obs-metrics-avg" class="stat-value">${formatMsValue(apiMetrics.avgMs)} <span style="font-size: 11px; font-weight: normal; color: var(--text-muted);">ms</span></div>
        </div>
        <div class="stat-card">
          <div class="stat-label">P95 / P99 지연</div>
          <div id="obs-metrics-p95" class="stat-value" style="color: ${(Number(apiMetrics.p95Ms) || 0) >= 2000 ? '#fbbf24' : '#38bdf8'};">
            ${formatMsValue(apiMetrics.p95Ms)} <span style="font-size: 11px; font-weight: normal; color: var(--text-muted);">ms</span>
          </div>
          <div id="obs-metrics-p99" style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">
            P99: ${formatMsValue(apiMetrics.p99Ms)} ms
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
            ${renderApiRouteRowsHtml(apiMetrics.routes)}
          </tbody>
        </table>
      </div>
    </div>

    <!-- 8. 📡 최근 관제 이벤트 타임라인 카드 -->
    <div class="card" id="obs-events-card">
      <div class="section-title">
        <span>📡 최근 관제 이벤트 타임라인</span>
        <div style="display: flex; align-items: center; gap: 8px;">
          <span id="obs-events-count" class="badge badge-info">표시 ${eventView.events.length}건 / 수신 ${eventView.totalCount}건</span>
          <button type="button" id="obs-events-refresh-btn" class="btn-action btn-download" style="border: none; cursor: pointer;" data-action="refresh-events">🔄 새로고침</button>
        </div>
      </div>

      <div class="obs-toolbar" style="margin-bottom: 8px;">
        <select id="obs-events-severity" class="obs-select" style="flex: 0 0 120px;" aria-label="이벤트 등급 필터">
          <option value="" ${!filters.severity ? 'selected' : ''}>등급: 전체</option>
          <option value="warning" ${filters.severity === 'warning' ? 'selected' : ''}>warning</option>
          <option value="high" ${filters.severity === 'high' ? 'selected' : ''}>high</option>
          <option value="critical" ${filters.severity === 'critical' ? 'selected' : ''}>critical</option>
          <option value="info" ${filters.severity === 'info' ? 'selected' : ''}>info</option>
        </select>

        <select id="obs-events-type" class="obs-select" style="flex: 0 0 175px;" aria-label="이벤트 유형 필터">
          <option value="" ${!filters.eventType ? 'selected' : ''}>유형: 전체</option>
          <option value="api.response.slow" ${filters.eventType === 'api.response.slow' ? 'selected' : ''}>api.response.slow (지연)</option>
          <option value="api.*" ${filters.eventType === 'api.*' ? 'selected' : ''}>api.* (API 전체)</option>
          <option value="security.*" ${filters.eventType === 'security.*' ? 'selected' : ''}>security.* (보안)</option>
          <option value="audit.*" ${filters.eventType === 'audit.*' ? 'selected' : ''}>audit.* (감사)</option>
          <option value="system.*" ${filters.eventType === 'system.*' ? 'selected' : ''}>system.* (자원/시스템)</option>
          <option value="admin.*" ${filters.eventType === 'admin.*' ? 'selected' : ''}>admin.* (관리자)</option>
        </select>

        <div style="display: flex; flex: 1; min-width: 150px; gap: 4px;">
          <input type="text" id="obs-events-cid" class="obs-input" value="${escapeHtml(filters.correlationId || '')}" placeholder="상관 ID (req_...)" aria-label="상관 ID 필터">
          <button type="button" id="obs-events-cid-clear" class="btn-action btn-delete" style="border: none; padding: 0 10px;" data-action="clear-event-cid" title="상관 ID 초기화">✕</button>
        </div>
      </div>

      <label class="obs-checkbox-row">
        <input type="checkbox" id="obs-events-hide-routine" ${filters.hideRoutine !== false ? 'checked' : ''}>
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
            ${renderEventTimelineRowsHtml(eventView.events)}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

/**
 * 👥 [탭 2] 다중 사용자 서재 & API 키 관제 HTML을 생성합니다.
 * @param {Object} state - 데모 상태 객체
 * @param {string|null} selectedFolder - 현재 선택된 사용자 폴더명
 * @returns {string} 탭 2 HTML 문자열
 */
export function renderUsersTabHtml(state, selectedFolder = null) {
  const isStorageMode = state.env.STORAGE_MODE === 'true';

  if (!isStorageMode) {
    return `
      <div class="card" style="text-align: center; padding: 40px 20px;">
        <div style="font-size: 40px; margin-bottom: 12px;">🔒</div>
        <h3 style="margin: 0 0 8px 0; color: #f8fafc;">개인 서버 저장소 모드 비활성</h3>
        <p style="color: var(--text-muted); font-size: 13.5px; margin: 0 0 20px 0;">
          다중 사용자 서재 기능은 [⚙️ 시스템 설정] 탭에서 <strong>개인 서버 저장소 모드(STORAGE_MODE)</strong>를 켰을 때만 작동합니다.
        </p>
        <button type="button" class="btn-submit" style="max-width: 240px; margin: 0 auto;" data-switch-tab="settings">
          ⚙️ 시스템 설정으로 이동
        </button>
      </div>
    `;
  }

  const users = state.users || [];
  const selectedUser = users.find((u) => u.folderName === selectedFolder) || null;
  const hasSelection = Boolean(selectedUser);

  let userRowsHtml = '';
  if (users.length === 0) {
    userRowsHtml = `
      <tr>
        <td colspan="8" style="text-align: center; padding: 32px 12px; color: var(--text-muted); font-size: 13px;">
          <span style="font-size: 24px; display: block; margin-bottom: 6px;">👥</span>
          아직 등록된 사용자가 없습니다. 상단 <strong>[🎲 새 사용자 발급]</strong>을 눌러 가족이나 친구를 초대하세요.
        </td>
      </tr>
    `;
  } else {
    userRowsHtml = users.map((u) => {
      let statusBadge = '<span class="status-pill status-200">🟢 활성</span>';
      if (u.status === 'PENDING') {
        statusBadge = `<span class="status-pill status-429" style="background:rgba(245,158,11,0.2);color:#fbbf24;border:1px solid #f59e0b;">⏳ 대기 (${u.remainingHours || 0}h)</span>`;
      } else if (u.status === 'EXPIRED') {
        statusBadge = '<span class="status-pill status-404">⌛ 만료됨</span>';
      } else if (u.status === 'REVOKED') {
        statusBadge = '<span class="status-pill status-403">⛔ 폐기됨</span>';
      }

      const barColor = u.percent >= 90 ? '#ef4444' : (u.percent >= 75 ? '#f59e0b' : '#38bdf8');
      const safeFolder = escapeHtml(u.folderName);
      const safeMemo = escapeHtml(u.memo);
      const maxDev = u.maxDevices || 6;
      const devCount = u.deviceCount || 0;
      const blockedCount = u.blockedDeviceCount || 0;
      const isSelected = selectedUser && selectedUser.folderName === u.folderName;

      const lastAccessedText = u.lastAccessedAt ? formatKstDateTime(u.lastAccessedAt, true) : '미접속';

      return `
        <tr id="row-user-${safeFolder}" data-user-row="${safeFolder}" style="cursor: pointer; background: ${isSelected ? 'rgba(56, 189, 248, 0.08)' : 'transparent'};">
          <td style="text-align: center; width: 36px;">
            <input type="radio" name="selectedUserRadio" id="radio-${safeFolder}" value="${safeFolder}" ${isSelected ? 'checked' : ''}
                   style="cursor: pointer; width: 16px; height: 16px; accent-color: #38bdf8;">
          </td>
          <td style="font-family: monospace; font-size: 12.5px; font-weight: 700; color: #38bdf8; white-space: nowrap;">
            📁 ${safeFolder}
          </td>
          <td style="font-size: 13px; font-weight: 600; color: #f8fafc; white-space: nowrap;">
            ${safeMemo}
          </td>
          <td style="text-align: center; white-space: nowrap;">
            ${statusBadge}
          </td>
          <td style="text-align: center; white-space: nowrap;">
            <div class="device-click-pill" id="user-device-pill-${safeFolder}" data-action="open-user-devices-direct" data-folder-name="${safeFolder}"
                 title="클릭하여 '${safeMemo}' 사용자의 기기 목록 관리"
                 style="cursor: pointer; display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 6px; background: rgba(56, 189, 248, 0.12); border: 1px solid rgba(56, 189, 248, 0.3); transition: all 0.2s;">
              <span style="font-size: 12px; font-weight: 700; color: #38bdf8;">📱 ${devCount}/${maxDev}대</span>
              ${blockedCount > 0 ? `<span style="font-size: 10px; padding: 1px 4px; border-radius: 4px; background: #ef4444; color: white; font-weight: 700;">${blockedCount}차단</span>` : ''}
            </div>
          </td>
          <td style="text-align: center; font-size: 12.5px; white-space: nowrap;">
            <div class="device-click-pill" id="user-book-pill-${safeFolder}" data-action="open-user-library-direct" data-folder-name="${safeFolder}"
                 title="클릭하여 '${safeMemo}' 서재의 도서·오류파일·묘비 관리"
                 style="cursor: pointer; display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 6px; background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.3); transition: all 0.2s;">
              <span style="font-size: 12px; font-weight: 700; color: #34d399;">📚 ${u.bookCount || 0}권</span>
            </div>
          </td>
          <td style="min-width: 130px;">
            <div style="display: flex; justify-content: space-between; font-size: 11px; color: var(--text-muted); margin-bottom: 4px;">
              <span>${u.usedMb}MB</span>
              <span>${u.quotaMb}MB (${u.percent}%)</span>
            </div>
            <div style="background: #0f172a; height: 6px; border-radius: 999px; overflow: hidden; border: 1px solid var(--border);">
              <div style="background: ${barColor}; width: ${u.percent}%; height: 100%;"></div>
            </div>
          </td>
          <td style="font-size: 11px; color: var(--text-muted); white-space: nowrap; text-align: right;">
            ${escapeHtml(lastAccessedText)}
          </td>
        </tr>
      `;
    }).join('');
  }

  const toolbarLabel = selectedUser
    ? `<span style="color:#38bdf8;">${escapeHtml(selectedUser.memo)}</span> (${escapeHtml(selectedUser.folderName)})`
    : '목록에서 사용자를 선택하세요';
  const btnDisabledAttr = hasSelection ? '' : 'disabled';
  const btnStyleState = hasSelection ? 'cursor: pointer; opacity: 1;' : 'cursor: not-allowed; opacity: 0.4;';

  return `
    <div class="card">
      <div class="section-title">
        <span>👥 다중 사용자 서재 &amp; API 키 관제</span>
        <span class="badge badge-success">샌드박스 격리 중</span>
      </div>

      <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; background: #0f172a; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); margin-bottom: 14px;">
        <div style="font-size: 12.5px; color: var(--text-muted); display: flex; align-items: center; gap: 6px;">
          <span>선택:</span>
          <strong id="toolbar-selected-label" style="color: #f8fafc;">${toolbarLabel}</strong>
        </div>

        <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
          <button type="button" class="btn-action btn-download" style="padding: 6px 10px; font-size: 12px; border: none; cursor: pointer;" data-action="open-create-user">
            🎲 새 사용자 발급
          </button>
          <button type="button" id="btn-toolbar-library" class="btn-action" style="background: #059669; color: white; padding: 6px 10px; font-size: 12px; border: none; ${btnStyleState}" data-action="toolbar-library" ${btnDisabledAttr}>
            📚 도서 관리
          </button>
          <button type="button" id="btn-toolbar-devices" class="btn-action" style="background: #0d9488; color: white; padding: 6px 10px; font-size: 12px; border: none; ${btnStyleState}" data-action="toolbar-devices" ${btnDisabledAttr}>
            📱 기기 관리
          </button>
          <button type="button" id="btn-toolbar-quota" class="btn-action" style="background: #334155; color: #38bdf8; padding: 6px 10px; font-size: 12px; border: none; ${btnStyleState}" data-action="toolbar-quota" ${btnDisabledAttr}>
            ⚙️ 용량 변경
          </button>
          <button type="button" id="btn-toolbar-reissue" class="btn-action" style="background: #0369a1; color: white; padding: 6px 10px; font-size: 12px; border: none; ${btnStyleState}" data-action="toolbar-reissue" ${btnDisabledAttr}>
            🔄 키 재발급
          </button>
          <button type="button" id="btn-toolbar-delete" class="btn-action btn-delete" style="padding: 6px 10px; font-size: 12px; ${btnStyleState}" data-action="toolbar-delete" ${btnDisabledAttr}>
            🗑️ 서재 삭제
          </button>
        </div>
      </div>

      <div style="overflow-x: auto; border: 1px solid var(--border); border-radius: 8px;">
        <table class="data-table" style="margin: 0; min-width: 680px;">
          <thead>
            <tr>
              <th style="width: 36px; text-align: center;">선택</th>
              <th>서재 폴더명</th>
              <th>사용자 메모</th>
              <th style="text-align: center;">상태</th>
              <th style="text-align: center;">기기 수 (클릭 관리)</th>
              <th style="text-align: center;">도서 수 (클릭 관리)</th>
              <th>저장 용량</th>
              <th style="text-align: right;">최근 접속 (KST)</th>
            </tr>
          </thead>
          <tbody>
            ${userRowsHtml}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

/**
 * 📁 [탭 3] 공유 서재 다중 폴더 및 기기별 폴더 칩(Tag) 권한 관리 HTML을 생성합니다.
 * @param {Object} state - 데모 상태 객체
 * @returns {string} 탭 3 HTML 문자열
 */
export function renderSharedFoldersTabHtml(state) {
  if (state.env.STORAGE_MODE !== 'true') {
    return `
      <div class="card" style="text-align: center; padding: 40px 20px;">
        <div style="font-size: 40px; margin-bottom: 12px;">📁</div>
        <h3 style="margin: 0 0 8px 0; color: #f8fafc;">공유 서재 기능 비활성</h3>
        <p style="color: var(--text-muted); font-size: 13.5px; margin: 0 0 20px 0;">
          공유 서재 기능은 [⚙️ 시스템 설정]에서 <strong>개인 서버 저장소 모드(STORAGE_MODE)</strong>를 켰을 때만 활성화됩니다.
        </p>
        <button type="button" class="btn-submit" style="max-width: 240px; margin: 0 auto;" data-switch-tab="settings">
          ⚙️ 시스템 설정으로 이동
        </button>
      </div>
    `;
  }

  const cfg = state.sharedFolders || { enabled: true, folders: [] };
  const usersWithDevices = state.users || [];

  const foldersListHtml = cfg.folders.map((f) => {
    const badgeHtml = f.readable
      ? '<span class="badge badge-success">정상 (읽기 가능)</span>'
      : `<span class="badge badge-error">접근 오류 (${escapeHtml(f.error || '권한 부족')})</span>`;
    const isGlobal = Array.isArray(f.allowedDevices) && f.allowedDevices.includes('*');
    const safeId = escapeHtml(f.id);
    const safeName = escapeHtml(f.name);
    const safePath = escapeHtml(f.path);

    return `
      <div style="background: #0f172a; border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; margin-bottom: 12px; display: flex; align-items: center; justify-content: space-between; gap: 12px;">
        <div style="flex: 1; min-width: 0;">
          <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 4px;">
            <strong style="font-size: 14.5px; color: #38bdf8;">📁 ${safeName}</strong>
            ${badgeHtml}
            <button type="button" class="folder-chip ${isGlobal ? 'active' : ''}"
                    style="padding: 2px 10px; font-size: 11px;"
                    data-action="toggle-folder-global" data-folder-id="${safeId}"
                    title="클릭하여 전체 기기 접근 허용/차단 토글">
              <span>${isGlobal ? '🌐 전체 허용 중' : '🔒 지정 기기만'}</span>
            </button>
          </div>
          <div style="font-size: 12px; color: var(--text-muted); font-family: monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
            ${safePath}
          </div>
        </div>
        <div style="display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
          <label class="switch" title="이 폴더 활성화/비활성화">
            <input type="checkbox" ${f.enabled ? 'checked' : ''} data-action="toggle-folder-enabled" data-folder-id="${safeId}">
            <span class="slider"></span>
          </label>
          <button type="button" class="btn-action btn-delete" style="padding: 6px 10px;" data-action="delete-shared-folder" data-folder-id="${safeId}" title="폴더 삭제">삭제</button>
        </div>
      </div>
    `;
  }).join('') || '<div style="color: var(--text-muted); font-size: 13px; text-align: center; padding: 20px;">등록된 공유 폴더가 없습니다. 아래 폼에서 폴더를 추가해 주세요.</div>';

  let totalDeviceCount = 0;
  usersWithDevices.forEach((u) => { totalDeviceCount += (u.devices?.length || 0); });

  let deviceChipsSectionHtml = '';
  if (usersWithDevices.length === 0 && totalDeviceCount === 0) {
    deviceChipsSectionHtml = `
      <div style="background: #090d16; border: 1px dashed var(--border); border-radius: 8px; padding: 18px; text-align: center;">
        <span style="font-size: 24px; display: block; margin-bottom: 6px;">📱</span>
        <div style="color: #f8fafc; font-size: 13.5px; font-weight: 600; margin-bottom: 4px;">아직 연결된 기기가 없습니다</div>
        <div style="color: var(--text-muted); font-size: 12px; line-height: 1.5;">
          현재 모든 폴더는 상단의 <strong style="color:#38bdf8;">[🌐 전체 허용 중]</strong> 상태로 웹 뷰어에서 바로 이용하실 수 있습니다.
        </div>
      </div>
    `;
  } else {
    deviceChipsSectionHtml = usersWithDevices.map((u) => {
      const devices = u.devices || [];
      const safeUserMemo = escapeHtml(u.memo);
      const safeUserFolder = escapeHtml(u.folderName);

      const devicesHtml = devices.length === 0
        ? '<div style="font-size: 12px; color: var(--text-muted); padding: 6px 0;">(연결된 기기 대기 중 - 6자리 번호 로그인 시 자동 감지)</div>'
        : devices.map((d) => {
            const safeDevId = escapeHtml(d.deviceId);
            const safeDevName = escapeHtml(d.deviceName || d.deviceId);
            const seenAt = d.lastSeen || null;
            const seenText = seenAt ? formatKstDateTime(seenAt, false) : '기록 없음';

            const chipsHtml = cfg.folders.map((f) => {
              const allowedList = Array.isArray(f.allowedDevices) ? f.allowedDevices : [];
              const isAllowed = allowedList.includes('*') || allowedList.includes(d.deviceId);
              const chipClass = isAllowed ? 'folder-chip active' : 'folder-chip';
              const safeFolderId = escapeHtml(f.id);
              const safeFolderName = escapeHtml(f.name);
              return `
                <button type="button" class="${chipClass}"
                        data-action="toggle-device-folder"
                        data-folder-id="${safeFolderId}"
                        data-device-id="${safeDevId}"
                        title="클릭하여 '${safeDevName}' (${safeUserMemo}) 기기에 '${safeFolderName}' 접근 권한 토글">
                  <span>${isAllowed ? '✔' : '+'}</span>
                  <span>📁 ${safeFolderName}</span>
                </button>
              `;
            }).join('');

            return `
              <div style="background: #090d16; border: 1px solid rgba(255,255,255,0.06); border-radius: 8px; padding: 10px 12px; margin-top: 8px;">
                <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; margin-bottom: 8px;">
                  <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 6px;">
                    <span style="font-size: 13px; font-weight: 600; color: #f8fafc;">📱 ${safeDevName}</span>
                    <span class="badge badge-info" style="font-size: 10.5px; padding: 2px 7px;">👤 ${safeUserMemo}</span>
                  </div>
                  <span style="font-size: 11px; color: var(--text-muted); white-space: nowrap;">최근(KST): ${escapeHtml(seenText)}</span>
                </div>
                <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                  ${chipsHtml || '<span style="font-size: 11.5px; color: var(--text-muted);">부여할 수 있는 공유 폴더가 없습니다.</span>'}
                </div>
              </div>
            `;
          }).join('');

      return `
        <div style="background: #0f172a; border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; margin-bottom: 14px;">
          <div style="display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid rgba(255,255,255,0.06); padding-bottom: 8px;">
            <strong style="font-size: 14px; color: #38bdf8;">👤 ${safeUserMemo}</strong>
            <span style="font-size: 12px; color: var(--text-muted); font-family: monospace;">(${safeUserFolder})</span>
          </div>
          ${devicesHtml}
        </div>
      `;
    }).join('');
  }

  return `
    <!-- 1. 전체 기능 On/Off 스위치 카드 -->
    <div class="card">
      <div class="toggle-row" style="margin-bottom: 0;">
        <div class="toggle-info">
          <h4 style="color: #38bdf8; font-size: 15px;">📚 공유 도서 라이브러리 전체 기능 활성화</h4>
          <p>비활성화 시 모든 사용자의 웹 뷰어에서 [공유 서재] 버튼이 숨겨지고 외부 도서 접근이 즉각 차단됩니다.</p>
        </div>
        <label class="switch">
          <input type="checkbox" id="toggle-shared-lib-master" ${cfg.enabled ? 'checked' : ''} data-action="toggle-shared-master">
          <span class="slider"></span>
        </label>
      </div>
    </div>

    <!-- 2. 등록된 공유 폴더 목록 카드 -->
    <div class="card">
      <div class="section-title">
        <span>📁 등록된 공유 도서 폴더 (${cfg.folders.length}개)</span>
        <span style="font-size: 12px; color: var(--text-muted);">서버 디스크의 실제 폴더를 연결합니다</span>
      </div>
      ${foldersListHtml}

      <div style="background: #090d16; border: 1px dashed var(--border); border-radius: 10px; padding: 16px; margin-top: 14px;">
        <h4 style="margin: 0 0 12px 0; font-size: 13.5px; color: #38bdf8;">➕ 새 공유 도서 폴더 등록</h4>
        <div class="form-row" style="margin-bottom: 10px;">
          <div class="form-group" style="flex: 1;">
            <label>폴더 표시 이름</label>
            <input type="text" id="new-folder-name" placeholder="예: 판타지 소설 (데모)" autocomplete="off">
          </div>
          <div class="form-group" style="flex: 2;">
            <label>서버 실제 절대 경로 (우분투 /home/demo/...)</label>
            <div class="input-btn-group">
              <input type="text" id="new-folder-path" placeholder="/home/demo/books/essays" autocomplete="off">
              <button type="button" class="btn-browse" data-action="open-folder-picker" data-target-input="new-folder-path">🔍 찾아보기</button>
            </div>
          </div>
        </div>
        <button type="button" id="btn-add-shared-folder" class="btn-submit" style="background: #0d9488; height: 42px; font-size: 14px; padding: 0 16px;" data-action="add-shared-folder">
          ➕ 공유 폴더 등록
        </button>
      </div>
    </div>

    <!-- 3. 기기별 폴더 칩(Tag) 권한 매핑 카드 -->
    <div class="card">
      <div class="section-title">
        <span>📱 기기별 폴더 칩(Tag) 접근 권한 설정</span>
        <span style="font-size: 12px; color: #a78bfa;">은닉화(Stealth): 권한 없는 폴더는 클라이언트에 아예 안 뜸</span>
      </div>
      <p style="font-size: 12.5px; color: var(--text-muted); margin: 0 0 14px 0; line-height: 1.5;">
        각 기기 카드에 표출된 <strong>폴더 칩을 클릭</strong>하면 권한이 즉시 부여/회수됩니다.<br>
        <span style="color:#38bdf8; font-weight:600;">[✔ 칩 활성]</span> 상태인 폴더만 해당 기기의 웹 뷰어에서 깔끔하게 노출됩니다.
      </p>
      ${deviceChipsSectionHtml}
    </div>
  `;
}

/**
 * ⚙️ [탭 4] 시스템 설정 HTML을 생성합니다.
 * @param {Object} state - 데모 상태 객체
 * @returns {string} 탭 4 HTML 문자열
 */
export function renderSettingsTabHtml(state) {
  const { env, serverMeta } = state;
  const isStorageMode = env.STORAGE_MODE === 'true';
  const isEnableRootApiKey = env.ENABLE_ROOT_API_KEY === 'true';
  const isEnforceApiKey = env.ENFORCE_STORAGE_API_KEY === 'true';
  const alertTypes = String(env.DISCORD_ALERT_TYPES || 'NONE').split(',').map((s) => s.trim());
  const isDailyDigest = env.DISCORD_DAILY_DIGEST === 'true';

  return `
    <!-- 1. 주요 접속 정보 원클릭 복사 카드 -->
    <div class="card">
      <div class="section-title">
        <span>📋 주요 접속 정보 원클릭 복사</span>
        <span class="badge badge-info">빠른 복사 지원</span>
      </div>

      <div class="form-group">
        <label>🐙 프로젝트 공식 GitHub 저장소</label>
        <div class="copy-box">
          <span class="copy-text" id="text-github">${escapeHtml(serverMeta.githubRepoUrl)}</span>
          <button type="button" class="btn-copy" data-action="copy-text" data-copy-value="${escapeHtml(serverMeta.githubRepoUrl)}">복사</button>
        </div>
      </div>

      <div class="form-group">
        <label>🌐 현재 서버 주소 (데모 샘플 주소)</label>
        <div class="copy-box">
          <span class="copy-text" id="text-server">${escapeHtml(serverMeta.currentServerUrl)}</span>
          <button type="button" class="btn-copy" data-action="copy-text" data-copy-value="${escapeHtml(serverMeta.currentServerUrl)}">복사</button>
        </div>
      </div>

      <div class="form-group">
        <label>🔗 구글 콘솔에 등록할 리디렉션 URI (Redirect URI)</label>
        <div class="copy-box">
          <span class="copy-text" id="text-redirect">${escapeHtml(serverMeta.redirectUri)}</span>
          <button type="button" class="btn-copy" data-action="copy-text" data-copy-value="${escapeHtml(serverMeta.redirectUri)}">복사</button>
        </div>
      </div>
    </div>

    <!-- 2. 🔔 Discord 실시간 관제 및 보안 알림 센터 -->
    <div class="card" id="card-discord-settings">
      <div class="section-title">
        <span>🔔 Discord 실시간 관제 및 보안 알림</span>
        <span class="badge ${env.hasDiscordWebhook ? 'badge-success' : 'badge-warning'}" id="badge-discord-status">
          ${env.hasDiscordWebhook ? '연동 중' : '미연동'}
        </span>
      </div>
      <p style="font-size: 13px; color: var(--text-muted); margin: 0 0 14px 0;">
        서버 내부 장애, 침입 차단 및 자원 과부하 발생 시 디스코드 채널로 실시간 알림 카드를 발송합니다.<br>
        <span style="color: var(--primary); font-size: 12px;">ℹ️ 로그가 1KB 이하인 경우 본문에 즉시 출력되며, 1KB 초과 시 .json 파일로 자동 첨부됩니다. 등록된 웹훅은 마스킹되어 표시됩니다.</span>
      </p>

      <div class="form-group">
        <label>Discord 웹훅 URL (Incoming Webhook URL)</label>
        <div class="input-btn-group">
          <input type="password" id="input-discord-webhook" value="${escapeHtml(env.DISCORD_WEBHOOK_URL || '')}" placeholder="https://discord.com/api/webhooks/..." autocomplete="new-password">
          <button type="button" class="btn-copy" data-action="toggle-webhook-visibility">👁️ 보기</button>
          <button type="button" class="btn-browse" id="btn-test-discord" data-action="test-discord-webhook">🧪 연결 테스트</button>
        </div>
      </div>

      <div style="margin-top: 16px; padding: 14px; background: rgba(0,0,0,0.2); border-radius: 8px; border: 1px solid var(--border-color);">
        <label style="font-weight: 600; font-size: 13.5px; display: block; margin-bottom: 10px;">
          🎯 수신할 알림 이벤트 선택 (6대 필터 · 전부 해제 시 미수신)
        </label>
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; font-size: 13px;">
          <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
            <input type="checkbox" class="discord-filter-cb" value="500" ${alertTypes.includes('500') ? 'checked' : ''}>
            <span>🚨 <strong>HTTP 500</strong> 서버 내부 오류</span>
          </label>
          <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
            <input type="checkbox" class="discord-filter-cb" value="401" ${alertTypes.includes('401') ? 'checked' : ''}>
            <span>🔒 <strong>HTTP 401</strong> 인증 실패 (키 오류)</span>
          </label>
          <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
            <input type="checkbox" class="discord-filter-cb" value="403" ${alertTypes.includes('403') ? 'checked' : ''}>
            <span>⛔ <strong>HTTP 403</strong> 접근 권한 거부</span>
          </label>
          <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
            <input type="checkbox" class="discord-filter-cb" value="429" ${alertTypes.includes('429') ? 'checked' : ''}>
            <span>🚦 <strong>HTTP 429</strong> 요청 제한 초과</span>
          </label>
          <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
            <input type="checkbox" class="discord-filter-cb" value="ATTACK" ${alertTypes.includes('ATTACK') ? 'checked' : ''}>
            <span>🛡️ 비정상 접근 및 변칙 메서드 차단</span>
          </label>
          <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
            <input type="checkbox" class="discord-filter-cb" value="RESOURCE" ${alertTypes.includes('RESOURCE') ? 'checked' : ''}>
            <span>⚠️ CPU / RAM / DISK 80% 초과</span>
          </label>
        </div>

        <div style="margin-top: 14px; border-top: 1px dashed rgba(255,255,255,0.1); padding-top: 10px;">
          <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
            <input type="checkbox" id="cb-discord-daily-digest" ${isDailyDigest ? 'checked' : ''}>
            <span>📊 <strong>일일 보안 정기 보고</strong> (당일 차단/오류 로그가 1건 이상 있을 때만 발송)</span>
          </label>
          <p style="font-size: 11.5px; color: var(--text-muted); margin: 4px 0 0 24px;">
            ※ 위협이 0건인 날에는 알림을 울리지 않고 침묵합니다.
          </p>
        </div>
      </div>

      <div style="margin-top: 14px; display: flex; justify-content: flex-end;">
        <button type="button" class="btn-submit" id="btn-save-discord" style="margin: 0; width: auto; padding: 8px 18px; font-size: 13px;" data-action="save-discord-settings">
          💾 디스코드 관제 설정 저장
        </button>
      </div>
    </div>

    <form id="form-env-settings">
      <!-- 3. Google OAuth 토큰 상태 -->
      <div class="card">
        <div class="section-title">
          <span>🔑 Google OAuth 토큰 상태</span>
          <span class="badge ${serverMeta.hasToken ? 'badge-success' : 'badge-warning'}">
            ${serverMeta.hasToken ? '토큰 보유 (정상)' : '미인증 (연동 필요)'}
          </span>
        </div>
        <p style="font-size: 13px; color: var(--text-muted); margin: 0 0 12px 0;">
          Google Drive 연동용 Refresh Token이 서버에 암호화되어 안전하게 보관되고 있는지 나타냅니다.
        </p>
        <a href="#oauth-demo" class="oauth-btn" data-demo-action="demo-oauth">🔗 Google 계정 로그인 / 재인증 시작</a>
      </div>

      <!-- 4. 개인 서버 저장소 모드 스위치 -->
      <div class="card">
        <div class="section-title">
          <span>📁 개인 서버 저장소 모드 (Self-Hosted Storage)</span>
          <span class="badge ${isStorageMode ? 'badge-success' : 'badge-info'}">
            ${isStorageMode ? '로컬 저장소 활성' : '인증 프록시 모드'}
          </span>
        </div>

        <div class="toggle-row">
          <div class="toggle-info">
            <h4>개인 서버에 책/설정 직접 저장</h4>
            <p>체크 시 Google Drive 대신 이 서버의 디스크(./data/books 및 ./data/users)에 책과 진도율을 동기화합니다.</p>
          </div>
          <label class="switch">
            <input type="checkbox" name="STORAGE_MODE" value="true" ${isStorageMode ? 'checked' : ''}>
            <span class="slider"></span>
          </label>
        </div>

        <div style="margin-top: 10px; padding: 10px 12px; background: #0f172a; border: 1px dashed var(--border); border-radius: 8px; display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12px; color: var(--text-muted);">
          ${isStorageMode
            ? `<span>📚 공유 도서 폴더 지정 및 기기별 권한은 <strong>[📁 공유 서재 관리]</strong> 탭에서 통합 관리합니다.</span>
               <button type="button" class="btn-copy" style="margin-left: 0; background: #0d9488;" data-switch-tab="shared-folders">공유 서재로 이동</button>`
            : '<span>📚 공유 도서 라이브러리 폴더 지정은 저장소 모드를 켜고 저장하면 <strong>[📁 공유 서재 관리]</strong> 탭에서 관리할 수 있습니다.</span>'
          }
        </div>
      </div>

      <!-- 5. 🛡️ 서버 API 보안 방어선 -->
      <div class="card">
        <div class="section-title">
          <span>🛡️ 서버 API 보안 방어선</span>
          <span class="badge ${isEnforceApiKey ? 'badge-success' : 'badge-warning'}">
            ${isEnforceApiKey ? '엄격 키 검증 활성' : '호환 모드'}
          </span>
        </div>
        <p style="font-size: 12.5px; color: var(--text-muted); margin: 0 0 14px 0;">
          ※ 개별 사용자 API 키 발급 및 기기 관리는 상단 <strong>[👥 사용자 관리]</strong> 탭에서 전담합니다.
        </p>

        <div class="toggle-row">
          <div class="toggle-info">
            <h4>엄격 API 키 검증 강제 (ENFORCE_STORAGE_API_KEY)</h4>
            <p style="margin-bottom: 4px;">체크 시 올바른 API 키가 없는 모든 스토리지 요청을 즉시 401로 차단합니다.</p>
            <p style="color: var(--warning); font-size: 11.5px; margin: 0;">
              ※ 주의: 웹 뷰어에 키를 등록하기 전에는 체크를 해제해 두세요. (체크 해제 시 기존 뷰어 100% 정상 작동)
            </p>
          </div>
          <label class="switch">
            <input type="checkbox" name="ENFORCE_STORAGE_API_KEY" value="true" ${isEnforceApiKey ? 'checked' : ''}>
            <span class="slider"></span>
          </label>
        </div>

        <div class="toggle-row" style="margin-top: 12px;">
          <div class="toggle-info">
            <h4>루트 마스터 API 키 허용 (ENABLE_ROOT_API_KEY)</h4>
            <p style="margin-bottom: 4px;">
              체크 해제 시(권장) .env의 <code>STORAGE_API_KEY</code> 인증 경로를 끄고 <strong>[👥 사용자 관리]</strong> 개별 <code>X-API-KEY</code>만 허용합니다.
            </p>
            <p style="color: var(--text-muted); font-size: 11.5px; margin: 0;">
              현재: ${isEnableRootApiKey ? '<span style="color: var(--warning); font-weight: 600;">활성 (루트 키 우회 허용)</span>' : '<span style="color: var(--success); font-weight: 600;">비활성 (유저 키 전용)</span>'}
              · ${env.hasRootApiKey ? '.env 루트 키 등록됨 (원문 비노출)' : '.env 루트 키 미설정'}
            </p>
          </div>
          <label class="switch">
            <input type="checkbox" name="ENABLE_ROOT_API_KEY" value="true" ${isEnableRootApiKey ? 'checked' : ''}>
            <span class="slider"></span>
          </label>
        </div>
      </div>

      <!-- 6. 상세 환경변수 설정 -->
      <div class="card">
        <div class="section-title">
          <span>🛠️ 시스템 상세 설정 (.env 환경변수)</span>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label>포트 (PORT)</label>
            <input type="text" name="PORT" value="${escapeHtml(env.PORT)}" placeholder="3001">
          </div>
          <div class="form-group">
            <label>바인딩 호스트 (HOST)</label>
            <input type="text" name="HOST" value="${escapeHtml(env.HOST)}" placeholder="127.0.0.1">
          </div>
        </div>

        <div class="form-group">
          <label>웹 서재 주소 (READER_URL - 서재로 돌아가기 버튼 대상)</label>
          <input type="text" name="READER_URL" value="${escapeHtml(env.READER_URL)}" placeholder="https://epubwebview.vercel.app">
        </div>

        <div class="form-group">
          <label>암호화 토큰 파일 경로 (TOKEN_FILE)</label>
          <input type="text" name="TOKEN_FILE" value="${escapeHtml(env.TOKEN_FILE)}" placeholder="./data/token.enc">
        </div>

        <div class="form-group">
          <label>허용 웹 뷰어 Origin (ALLOWED_ORIGIN - CORS 및 방화벽 화이트리스트)</label>
          <input type="text" name="ALLOWED_ORIGIN" value="${escapeHtml(env.ALLOWED_ORIGIN)}" placeholder="https://내뷰어주소.vercel.app,http://localhost:5173">
        </div>

        <div class="form-group">
          <label>Google Client ID</label>
          <input type="text" name="GOOGLE_CLIENT_ID" value="${escapeHtml(env.GOOGLE_CLIENT_ID)}" placeholder="your-client-id.apps.googleusercontent.com">
        </div>

        <div class="form-group">
          <label>Google Client Secret ${env.hasGoogleSecret ? '<span style="color:var(--success); font-size:11px;">(현재 등록됨)</span>' : ''}</label>
          <input type="password" name="GOOGLE_CLIENT_SECRET" placeholder="${env.hasGoogleSecret ? '•••••••• (변경 시에만 새로 입력)' : 'GOCSPX-...'}" autocomplete="new-password">
        </div>

        <div class="form-group">
          <label>Google Redirect URI</label>
          <input type="text" name="GOOGLE_REDIRECT_URI" value="${escapeHtml(env.GOOGLE_REDIRECT_URI)}" placeholder="https://내서버도메인/auth/google/callback">
        </div>

        <div class="form-group">
          <label>토큰 암호화 마스터 키 (TOKEN_ENCRYPTION_KEY) ${env.hasEncryptionKey ? '<span style="color:var(--success); font-size:11px;">(현재 등록됨)</span>' : ''}</label>
          <input type="password" name="TOKEN_ENCRYPTION_KEY" placeholder="${env.hasEncryptionKey ? '•••••••• (변경 시에만 새로 입력)' : '32자 이상의 무작위 비밀키'}" autocomplete="new-password">
        </div>

        <div class="form-group">
          <label>🔒 관리자 페이지 비밀번호 변경 (ADMIN_PASSWORD)</label>
          <input type="password" name="NEW_ADMIN_PASSWORD" placeholder="•••••••• (비밀번호 변경 시에만 새 비밀번호 입력)" autocomplete="new-password">
        </div>
      </div>

      <button type="submit" class="btn-submit">💾 설정 저장 및 환경 적용</button>
    </form>
  `;
}

/**
 * 전체 모달 컨테이너 마크업(JSON 프리뷰, 신규 키 알림, 사용자 생성/용량/삭제, 기기 관리, 서재/묘비, 폴더 선택기)을 생성합니다.
 * @returns {string} 모달 루트 HTML 문자열
 */
export function renderAllModalsShellHtml() {
  return `
    <!-- 🔍 JSON 바로 보기 모달 -->
    <div class="modal-overlay" id="modal-json-preview">
      <div class="modal-box" style="max-width: 780px; width: 100%;">
        <div class="modal-header">
          <h3 id="json-preview-title" style="color: #38bdf8; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">📄 JSON 바로 보기</h3>
          <button type="button" class="modal-close-btn" data-close-modal="modal-json-preview">&times;</button>
        </div>
        <div class="modal-body" style="padding: 14px 16px;">
          <pre id="json-preview-content" style="margin: 0; padding: 14px; background: #090d16; border: 1px solid var(--border); border-radius: 8px; color: #e2e8f0; font-family: monospace; font-size: 12px; line-height: 1.5; max-height: 60vh; overflow: auto; white-space: pre-wrap; word-break: break-word;"></pre>
        </div>
        <div class="modal-footer" style="justify-content: space-between;">
          <button type="button" class="btn-modal-cancel" id="btn-copy-json-preview" data-action="copy-json-preview">📋 내용 복사</button>
          <button type="button" class="btn-modal-select" data-close-modal="modal-json-preview">닫기</button>
        </div>
      </div>
    </div>

    <!-- 🎉 새 API 키 발급 완료 모달 -->
    <div class="modal-overlay" id="modal-new-key-alert">
      <div class="modal-box" style="max-width: 480px; text-align: center;">
        <div class="modal-header">
          <h3 style="color: #10b981;">🎉 새 API 키 발급 완료</h3>
          <button type="button" class="modal-close-btn" data-close-modal="modal-new-key-alert">&times;</button>
        </div>
        <div class="modal-body" style="padding: 24px 20px;">
          <p id="new-key-alert-desc" style="font-size: 13.5px; color: #f8fafc; margin: 0 0 10px 0;"></p>
          <p style="font-size: 12px; color: var(--warning); margin: 0 0 16px 0;">
            ⚠️ 보안을 위해 이 창을 닫으면 키 원문을 다시 확인할 수 없습니다.<br>반드시 지금 복사하여 사용자에게 전달하세요!
          </p>
          <div class="copy-box" style="margin-bottom: 16px; background: #0b1120; border-color: #38bdf8;">
            <span class="copy-text" id="text-new-issued-key" style="font-size: 14px; font-weight: 700; color: #38bdf8;"></span>
            <button type="button" class="btn-copy" id="btn-copy-new-issued-key" style="background: #0284c7;" data-action="copy-new-key">키 복사</button>
          </div>
          <div style="font-size: 11.5px; color: var(--text-muted); text-align: left; background: #0f172a; padding: 10px; border-radius: 6px; border: 1px solid var(--border);">
            • 서버 주소: <strong id="new-key-server-url">https://demo-server.example.com</strong><br>
            • 유효 시간: 24시간 내 웹 뷰어에서 1회 인증 시 영구 활성화 (데모 체험용 키)
          </div>
        </div>
        <div class="modal-footer" style="justify-content: center;">
          <button type="button" class="btn-modal-select" style="min-width: 120px;" data-close-modal="modal-new-key-alert">확인 완료</button>
        </div>
      </div>
    </div>

    <!-- 1. 신규 사용자 발급 모달 -->
    <div class="modal-overlay" id="modal-create-user">
      <div class="modal-box" style="max-width: 440px;">
        <div class="modal-header">
          <h3>🎲 새 사용자 API 키 발급</h3>
          <button type="button" class="modal-close-btn" data-close-modal="modal-create-user">&times;</button>
        </div>
        <form id="form-create-user">
          <div class="modal-body">
            <p style="font-size: 12.5px; color: var(--text-muted); margin: 0 0 14px 0;">
              사용자 식별용 메모, 도서 용량 및 허용할 기기 수를 설정하세요.
            </p>
            <div class="form-group">
              <label>사용자 메모 / 이름 (예: 철수 태블릿, 동생)</label>
              <input type="text" id="create-user-memo" name="memo" placeholder="예: 홍길동 서재" required>
            </div>
            <div class="form-row" style="margin-top: 12px;">
              <div class="form-group">
                <label>할당 저장 용량 (MB 단위)</label>
                <input type="number" name="quotaMb" value="1024" min="50" max="102400" required>
                <div style="font-size: 11px; color: var(--text-muted); margin-top: 4px;">기본: 1024 MB (1GB)</div>
              </div>
              <div class="form-group">
                <label>최대 허용 기기 수 (대)</label>
                <input type="number" name="maxDevices" value="6" min="1" max="50" required>
                <div style="font-size: 11px; color: var(--text-muted); margin-top: 4px;">기본: 6대</div>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn-modal-cancel" data-close-modal="modal-create-user">취소</button>
            <button type="submit" class="btn-modal-select">✔ 키 발급하기</button>
          </div>
        </form>
      </div>
    </div>

    <!-- 2. 사용자 저장 용량 변경 모달 -->
    <div class="modal-overlay" id="modal-update-quota">
      <div class="modal-box" style="max-width: 420px;">
        <div class="modal-header">
          <h3 style="color: #38bdf8;">⚙️ 서재 저장 용량 변경</h3>
          <button type="button" class="modal-close-btn" data-close-modal="modal-update-quota">&times;</button>
        </div>
        <form id="form-update-quota">
          <input type="hidden" id="quota-folder-input" name="folderName" value="">
          <div class="modal-body">
            <p style="font-size: 13px; color: #f8fafc; margin: 0 0 12px 0;">
              대상 서재: <strong id="quota-user-label" style="color: #38bdf8;"></strong>
            </p>
            <div class="form-group">
              <label>새 할당 용량 (MB 단위)</label>
              <input type="number" id="quota-mb-input" name="quotaMb" min="50" max="1024000" required>
              <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 6px;">
                • 1 GB = 1024 MB | 2 GB = 2048 MB | 5 GB = 5120 MB
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn-modal-cancel" data-close-modal="modal-update-quota">취소</button>
            <button type="submit" class="btn-modal-select">변경 저장</button>
          </div>
        </form>
      </div>
    </div>

    <!-- 3. 사용자 삭제 선택 모달 -->
    <div class="modal-overlay" id="modal-delete-user">
      <div class="modal-box" style="max-width: 460px;">
        <div class="modal-header">
          <h3 style="color: var(--danger);">🗑️ 사용자 서재 삭제 선택</h3>
          <button type="button" class="modal-close-btn" data-close-modal="modal-delete-user">&times;</button>
        </div>
        <form id="form-delete-user">
          <input type="hidden" id="delete-folder-input" name="folderName" value="">
          <div class="modal-body">
            <p style="font-size: 13px; color: #f8fafc; margin: 0 0 8px 0;">
              대상 서재: <strong id="delete-user-label" style="color: #38bdf8;"></strong>
            </p>
            <p style="font-size: 12px; color: var(--text-muted); margin: 0 0 16px 0;">
              현재 저장된 책: <span id="delete-book-count" style="font-weight: 700; color: #f87171;"></span>권
            </p>

            <div style="background: #0f172a; padding: 12px; border-radius: 8px; border: 1px solid var(--border); margin-bottom: 12px;">
              <label style="display: flex; align-items: flex-start; gap: 8px; cursor: pointer; margin: 0;">
                <input type="radio" name="deleteFolder" value="false" checked style="margin-top: 2px;">
                <div>
                  <strong style="font-size: 13px; color: #f8fafc;">API 키만 폐기 (권장)</strong>
                  <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 2px;">
                    접속만 즉시 차단하고, 디스크의 도서 파일은 안전하게 보존합니다. 나중에 재발급 가능합니다.
                  </div>
                </div>
              </label>
            </div>

            <div style="background: #0f172a; padding: 12px; border-radius: 8px; border: 1px solid rgba(239,68,68,0.3);">
              <label style="display: flex; align-items: flex-start; gap: 8px; cursor: pointer; margin: 0;">
                <input type="radio" name="deleteFolder" value="true" style="margin-top: 2px;">
                <div>
                  <strong style="font-size: 13px; color: #f87171;">도서 및 폴더 영구 완전 파쇄</strong>
                  <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 2px;">
                    이 사용자의 모든 EPUB, 표지, 진도율 데이터를 디스크에서 영구 삭제합니다. (복구 불가)
                  </div>
                </div>
              </label>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn-modal-cancel" data-close-modal="modal-delete-user">취소</button>
            <button type="submit" class="btn-modal-select" style="background: var(--danger);">삭제 확인</button>
          </div>
        </form>
      </div>
    </div>

    <!-- 4. 📱 등록 기기 관리 및 개별 차단 모달 -->
    <div class="modal-overlay" id="modal-user-devices">
      <div class="modal-box" style="max-width: 620px;">
        <div class="modal-header">
          <h3 style="color: #2dd4bf; display: flex; align-items: center; gap: 6px;">
            <span>📱</span> 등록 기기 관제 &amp; 차단 (Ban)
          </h3>
          <button type="button" class="modal-close-btn" data-close-modal="modal-user-devices">&times;</button>
        </div>
        <div class="modal-body">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; background: #0f172a; padding: 10px 14px; border-radius: 8px; border: 1px solid var(--border);">
            <div>
              <span style="font-size: 13px; color: var(--text-muted);">대상:</span>
              <strong id="devices-user-label" style="color: #38bdf8; font-size: 13.5px; margin-left: 4px;"></strong>
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
              <span id="devices-count-pill" style="font-size: 12px; font-weight: 700; color: #2dd4bf;"></span>
              <button type="button" class="btn-action" style="background: #334155; color: #f8fafc; padding: 3px 8px; font-size: 11px; border: none; cursor: pointer;" data-action="change-max-devices">
                ⚙️ 한도 변경
              </button>
            </div>
          </div>
          <div id="devices-list-container" style="max-height: 320px; overflow-y: auto; border: 1px solid var(--border); border-radius: 8px;"></div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn-modal-select" data-close-modal="modal-user-devices">확인 완료</button>
        </div>
      </div>
    </div>

    <!-- 5. 📚 사용자 서재 도서 · 오류파일 · 묘비 관리 모달 -->
    <div class="modal-overlay" id="modal-user-library">
      <div class="modal-box" style="max-width: 780px; width: 100%;">
        <div class="modal-header">
          <h3 style="color: #38bdf8; display: flex; align-items: center; gap: 8px;">
            <span>📚</span> 사용자 서재 &amp; 묘비 관리
          </h3>
          <button type="button" class="modal-close-btn" data-close-modal="modal-user-library">&times;</button>
        </div>

        <div class="modal-body">
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 12px; background: #0f172a; padding: 10px 14px; border-radius: 8px; border: 1px solid var(--border);">
            <div>
              <span style="font-size: 12.5px; color: var(--text-muted);">대상 서재:</span>
              <strong id="lib-modal-user-label" style="color: #38bdf8; font-size: 13.5px; margin-left: 4px;"></strong>
            </div>
            <div id="lib-modal-summary-pills" style="display: flex; flex-wrap: wrap; gap: 6px; font-size: 11.5px;"></div>
          </div>

          <div style="display: flex; gap: 6px; margin-bottom: 12px;">
            <button type="button" id="lib-tab-btn-books" class="folder-chip active" style="padding: 7px 14px; font-size: 12.5px;" data-action="switch-lib-tab" data-lib-tab="books">
              📚 도서 &amp; 파일 목록
            </button>
            <button type="button" id="lib-tab-btn-tombstones" class="folder-chip" style="padding: 7px 14px; font-size: 12.5px;" data-action="switch-lib-tab" data-lib-tab="tombstones">
              🪦 삭제 묘비 (deleted-books.json)
            </button>
          </div>

          <div id="lib-tab-panel-books">
            <div style="display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; margin-bottom: 10px;">
              <input type="text" id="lib-search-input" placeholder="도서 제목 또는 bookId 검색..." style="flex: 1; min-width: 200px; padding: 8px 10px; font-size: 12.5px;">
              <div style="display: flex; flex-wrap: wrap; gap: 12px; align-items: center; font-size: 12px; color: var(--text-muted);">
                <label style="display: inline-flex; align-items: center; gap: 5px; margin: 0; cursor: pointer; color: #fbbf24;">
                  <input type="checkbox" id="lib-only-anomalies-cb">
                  <span>⚠️ 오류/고아 파일만 보기</span>
                </label>
                <label style="display: inline-flex; align-items: center; gap: 5px; margin: 0; cursor: pointer; color: #f87171;" title="체크 시 전체 삭제할 때 deleted-books.json 묘비에도 등록합니다.">
                  <input type="checkbox" id="lib-add-tombstone-cb">
                  <span>전체삭제 시 기기 동기화 묘비 등록</span>
                </label>
              </div>
            </div>
            <div id="lib-books-container" style="max-height: 380px; overflow-y: auto; border: 1px solid var(--border); border-radius: 8px; background: #090d16; padding: 8px;"></div>
          </div>

          <div id="lib-tab-panel-tombstones" style="display: none;">
            <div style="display: flex; gap: 8px; align-items: center; margin-bottom: 10px;">
              <input type="text" id="lib-tombstone-search-input" placeholder="묘비 도서 제목 또는 bookId 검색..." style="flex: 1; padding: 8px 10px; font-size: 12.5px;">
            </div>
            <div id="lib-tombstones-container" style="max-height: 380px; overflow-y: auto; border: 1px solid var(--border); border-radius: 8px; background: #090d16; padding: 8px;"></div>
          </div>
        </div>

        <div class="modal-footer" style="justify-content: space-between;">
          <span style="font-size: 11.5px; color: var(--text-muted);">
            ※ 표지 삭제·CFI 초기화는 서버 수정 시각을 갱신해 재접속 시 반영되며, EPUB 재업로드 유도는 메타(.json) 삭제를 권장합니다.
          </span>
          <button type="button" class="btn-modal-select" data-close-modal="modal-user-library">닫기</button>
        </div>
      </div>
    </div>

    <!-- 6. 📁 간이 파일 탐색기 모달 다이얼로그 -->
    <div class="modal-overlay" id="folder-picker-modal">
      <div class="modal-box">
        <div class="modal-header">
          <h3>📁 서버 도서 폴더 선택</h3>
          <button type="button" class="modal-close-btn" data-close-modal="folder-picker-modal">&times;</button>
        </div>
        <div class="modal-body">
          <div class="explorer-path-bar">
            <button type="button" class="btn-up" id="btn-path-up" data-action="fs-go-up">⬆️ 상위</button>
            <span class="explorer-path-text" id="explorer-current-path">/</span>
          </div>
          <div class="folder-list" id="explorer-folder-list"></div>
          <div id="explorer-status-msg" style="margin-top: 10px; font-size: 12px; min-height: 18px;"></div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn-modal-cancel" data-close-modal="folder-picker-modal">취소</button>
          <button type="button" class="btn-modal-select" data-action="fs-select-current">✔ 현재 폴더로 지정</button>
        </div>
      </div>
    </div>
  `;
}

/**
 * 📱 등록 기기 목록 모달 내부 테이블 HTML을 생성합니다.
 * @param {Object} user - 대상 사용자 객체
 * @returns {string} 기기 테이블 또는 빈 상태 HTML
 */
export function renderUserDevicesModalBodyHtml(user) {
  const devices = user?.devices || [];
  if (devices.length === 0) {
    return '<div style="padding:24px; text-align:center; color:var(--text-muted); font-size:12.5px;">등록된 기기가 없습니다.<br><span style="font-size:11.5px; opacity:0.8;">웹 뷰어에서 처음 접속할 때 기기가 자동 등록됩니다.</span></div>';
  }

  const rowsHtml = devices.map((d) => {
    const isBlocked = d.status === 'blocked';
    const statusBadge = isBlocked
      ? '<span class="status-pill status-403">⛔ 차단됨</span>'
      : '<span class="status-pill status-200">🟢 정상</span>';

    const safeDevId = escapeHtml(d.deviceId);
    const toggleActionBtn = isBlocked
      ? `<button type="button" class="btn-action btn-download" style="background:#10b981;border:none;cursor:pointer;" data-dev-action="unblock" data-dev-id="${safeDevId}">해제</button>`
      : `<button type="button" class="btn-action btn-delete" data-dev-action="block" data-dev-id="${safeDevId}">차단</button>`;

    const lastSeenDate = d.lastSeen ? formatKstDateTime(d.lastSeen, true) : '-';

    return `
      <tr id="row-device-${safeDevId}">
        <td style="font-weight:600; font-size:12.5px; color:#f8fafc; white-space:nowrap;">
          ${escapeHtml(d.deviceName || '알 수 없는 기기')}
          <div style="font-size:10px; color:var(--text-muted); font-family:monospace;">${escapeHtml((d.deviceId || '').substring(0, 16))}...</div>
        </td>
        <td style="font-family:monospace; font-size:11.5px; color:#a78bfa; white-space:nowrap;">${escapeHtml(d.lastIp || '-')}</td>
        <td style="font-size:11.5px; color:var(--text-muted); white-space:nowrap;">${escapeHtml(lastSeenDate)}</td>
        <td style="text-align:center; white-space:nowrap;">${statusBadge}</td>
        <td style="text-align:right; white-space:nowrap;">
          ${toggleActionBtn}
          <button type="button" class="btn-action" style="background:#334155; color:#f87171; border:none; cursor:pointer; margin-left:4px;" data-dev-action="delete" data-dev-id="${safeDevId}">🗑️</button>
        </td>
      </tr>
    `;
  }).join('');

  return `
    <table class="data-table" style="margin:0;">
      <thead>
        <tr>
          <th>기기명 / 식별자</th>
          <th>접속 IP</th>
          <th>최근 접속 (KST)</th>
          <th style="text-align:center;">상태</th>
          <th style="text-align:right;">제어</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;
}

/**
 * 📚 사용자 서재 도서 및 고아 파일 목록 HTML을 생성합니다.
 * @param {Object} libData - getUserLibraryData() 반환 객체
 * @param {{ query?: string, onlyAnomalies?: boolean }} [filters={}] - 검색/필터 옵션
 * @returns {string} 도서 목록 HTML
 */
export function renderUserLibraryBooksHtml(libData, { query = '', onlyAnomalies = false } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const orphanFiles = (libData?.orphanFiles || []).filter((f) => !q || String(f.fileName || '').toLowerCase().includes(q));
  const books = (libData?.books || []).filter((b) => {
    if (onlyAnomalies && (!b.anomalies || b.anomalies.length === 0)) return false;
    if (!q) return true;
    return String(b.title || '').toLowerCase().includes(q) || String(b.bookId || '').toLowerCase().includes(q);
  });

  if (books.length === 0 && orphanFiles.length === 0) {
    return '<div style="padding:28px;text-align:center;color:var(--text-muted);font-size:12.5px;">조건에 맞는 도서 또는 파일이 없습니다.</div>';
  }

  let html = '';

  if (orphanFiles.length > 0) {
    html += `<div style="margin-bottom:10px;padding:8px 10px;border-radius:8px;background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.3);">
      <div style="font-size:12px;font-weight:700;color:#f87171;margin-bottom:6px;">🚨 규칙 외 잔여/임시 파일 (${orphanFiles.length}건)</div>`;

    orphanFiles.forEach((of) => {
      html += `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;background:#0f172a;border-radius:6px;margin-top:4px;">
        <div style="min-width:0;flex:1;">
          <div style="font-family:monospace;font-size:12px;color:#f8fafc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(of.fileName)}</div>
          <div style="font-size:11px;color:var(--text-muted);">폴더: ${escapeHtml(of.location)}/ · ${formatBytes(of.sizeBytes)} · ${escapeHtml(of.reason)}</div>
        </div>
        <button type="button" class="btn-action btn-delete" data-lib-action="delete-single-file" data-file-name="${escapeHtml(of.fileName)}" data-location="${escapeHtml(of.location)}">🧹 파일 삭제</button>
      </div>`;
    });
    html += '</div>';
  }

  books.forEach((b) => {
    const locBadge = b.location === 'both'
      ? '<span class="status-pill status-429">⚠️ books+archive 중복</span>'
      : (b.location === 'archive'
        ? '<span class="status-pill" style="background:rgba(167,139,250,0.15);color:#c4b5fd;border:1px solid rgba(167,139,250,0.3);">보관함</span>'
        : '<span class="status-pill status-200">활성서재</span>');

    const anomalyBadges = (b.anomalies || []).map((code) => (
      `<span class="status-pill status-403" style="font-size:10.5px;">${escapeHtml(ANOMALY_LABELS[code] || code)}</span>`
    )).join(' ');

    const epubTotalBytes = (b.epubFiles || []).reduce((sum, f) => sum + (f.sizeBytes || 0), 0);
    const jsonTag = b.jsonFiles && b.jsonFiles.length > 0
      ? (b.jsonFiles.some((j) => j.corrupted) ? '📄 JSON 파손' : `📄 JSON (${escapeHtml(b.progress)})`)
      : '📄 JSON 없음';
    const epubTag = b.epubFiles && b.epubFiles.length > 0
      ? `📦 EPUB (${formatBytes(epubTotalBytes)})`
      : (b.isRecordOnly ? '📦 기록전용' : '📦 EPUB 없음');
    const coverTag = `🖼️ 표지 ${b.coverFiles ? b.coverFiles.length : 0}개`;

    const hasValidJson = b.jsonFiles && b.jsonFiles.length > 0 && (!b.anomalies || !b.anomalies.includes('JSON_CORRUPTED'));
    const hasAnyJson = b.jsonFiles && b.jsonFiles.length > 0;
    const hasAnyEpub = b.epubFiles && b.epubFiles.length > 0;
    const hasAnyCover = (b.coverFiles && b.coverFiles.length > 0) || Boolean(b.cloudCoverFileName);

    html += `<div style="background:#0f172a;border:1px solid ${(b.anomalies && b.anomalies.length > 0) ? 'rgba(239,68,68,0.45)' : 'var(--border)'};border-radius:8px;padding:10px 12px;margin-bottom:8px;">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;">
        <div style="min-width:0;flex:1;">
          <div style="font-size:13px;font-weight:700;color:#f8fafc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(b.title)}">${escapeHtml(b.title)}</div>
          <div style="font-family:monospace;font-size:11px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(b.bookId)}">${escapeHtml(b.bookId)}</div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;align-items:center;">${locBadge} ${anomalyBadges}</div>
      </div>
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding-top:6px;border-top:1px solid rgba(255,255,255,0.05);">
        <div style="display:flex;flex-wrap:wrap;gap:6px;font-size:11px;color:#cbd5e1;">
          <span style="background:#1e293b;padding:2px 7px;border-radius:4px;">${jsonTag}</span>
          <span style="background:#1e293b;padding:2px 7px;border-radius:4px;">${epubTag}</span>
          <span style="background:#1e293b;padding:2px 7px;border-radius:4px;">${coverTag}</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;">
          ${hasValidJson ? `<button type="button" class="btn-action" style="background:#334155;color:#38bdf8;border:none;cursor:pointer;" data-lib-action="reset-cfi" data-book-id="${escapeHtml(b.bookId)}" data-title="${escapeHtml(b.title)}">🔄 CFI초기화</button>` : ''}
          ${hasAnyJson ? `<button type="button" class="btn-action" style="background:#334155;color:#fbbf24;border:none;cursor:pointer;" data-lib-action="delete-json" data-book-id="${escapeHtml(b.bookId)}" data-title="${escapeHtml(b.title)}">📄 메타만</button>` : ''}
          ${hasAnyEpub ? `<button type="button" class="btn-action" style="background:#334155;color:#fb923c;border:none;cursor:pointer;" data-lib-action="delete-epub" data-book-id="${escapeHtml(b.bookId)}" data-title="${escapeHtml(b.title)}">📦 EPUB만</button>` : ''}
          ${hasAnyCover ? `<button type="button" class="btn-action" style="background:#334155;color:#c084fc;border:none;cursor:pointer;" data-lib-action="delete-covers" data-book-id="${escapeHtml(b.bookId)}" data-title="${escapeHtml(b.title)}">🖼️ 표지만</button>` : ''}
          <button type="button" class="btn-action btn-delete" data-lib-action="delete-all" data-book-id="${escapeHtml(b.bookId)}" data-title="${escapeHtml(b.title)}">💥 전체삭제</button>
        </div>
      </div>
    </div>`;
  });

  return html;
}

/**
 * 🪦 사용자 삭제 묘비(deleted-books.json) 목록 HTML을 생성합니다.
 * @param {Object} libData - getUserLibraryData() 반환 객체
 * @param {string} [query=''] - 검색어
 * @returns {string} 묘비 목록 HTML
 */
export function renderUserLibraryTombstonesHtml(libData, query = '') {
  const q = String(query || '').trim().toLowerCase();
  const filtered = (libData?.tombstones || []).filter((t) => {
    if (!q) return true;
    return String(t.title || '').toLowerCase().includes(q) || String(t.bookId || '').toLowerCase().includes(q);
  });

  if (filtered.length === 0) {
    return '<div style="padding:28px;text-align:center;color:var(--text-muted);font-size:12.5px;">등록된 삭제 묘비가 없습니다.</div>';
  }

  return filtered.map((t) => {
    const dateStr = t.deletedAt ? formatKstDateTime(t.deletedAt, false) : '-';
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;background:#0f172a;border:1px solid var(--border);border-radius:8px;padding:9px 12px;margin-bottom:6px;">
        <div style="min-width:0;flex:1;">
          <div style="font-size:13px;font-weight:600;color:#f8fafc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">🪦 ${escapeHtml(t.title || t.bookId)}</div>
          <div style="font-family:monospace;font-size:11px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(t.bookId)} · ${escapeHtml(dateStr)}${t.deviceName ? ` · ${escapeHtml(t.deviceName)}` : ''}</div>
        </div>
        <button type="button" class="btn-action btn-download" style="border:none;cursor:pointer;" data-tomb-action="remove-tombstone" data-book-id="${escapeHtml(t.bookId)}" data-title="${escapeHtml(t.title || t.bookId)}">🔓 묘비 해제</button>
      </div>
    `;
  }).join('');
}

/**
 * 📁 가상 파일 탐색기 폴더 목록 HTML을 생성합니다.
 * @param {Array<Object>} directories - 하위 디렉터리 목록
 * @returns {string} 폴더 아이템 HTML
 */
export function renderFolderPickerListHtml(directories = []) {
  if (!Array.isArray(directories) || directories.length === 0) {
    return '<div style="padding:16px;text-align:center;color:var(--text-muted);font-size:12px;">하위 폴더가 없습니다.</div>';
  }

  return directories.map((d) => {
    const accessClass = d.readable ? '' : 'no-access';
    const icon = d.readable ? '📁' : '🔒';
    const badge = d.readable ? '' : '<span style="font-size:10px;color:var(--danger);margin-left:auto;">(권한 없음)</span>';
    const safePath = String(d.path || '').replace(/\\/g, '/');
    return `
      <div class="folder-item ${accessClass}" data-folder-path="${escapeHtml(safePath)}" data-folder-readable="${d.readable ? '1' : '0'}">
        <span class="folder-name"><span>${icon}</span> ${escapeHtml(d.name)}</span>
        ${badge}
      </div>
    `;
  }).join('');
}