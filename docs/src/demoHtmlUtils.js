/**
 * @file docs/src/demoHtmlUtils.js
 * @description 정적 데모 전용 공용 포맷 · XSS 이스케이프 · 클립보드 유틸리티 (ESM Component)
 */

/**
 * HTML 특수문자를 안전하게 이스케이프합니다.
 * @param {*} value - 이스케이프할 원본 값
 * @returns {string} 이스케이프된 문자열
 */
export function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * ISO 또는 Date 값을 한국 표준시(Asia/Seoul) 문자열로 포맷합니다.
 * @param {string|number|Date|null|undefined} input - 시각 입력값
 * @param {boolean} [compact=false] - 연도 생략(MM. DD. HH:MM) 여부
 * @returns {string} KST 포맷 문자열 또는 '-'
 */
export function formatKstDateTime(input, compact = false) {
  if (!input) return '-';
  try {
    const dt = new Date(input);
    if (Number.isNaN(dt.getTime())) return '-';
    const options = compact
      ? {
          timeZone: 'Asia/Seoul',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        }
      : {
          timeZone: 'Asia/Seoul',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false
        };
    return dt.toLocaleString('ko-KR', options);
  } catch (_) {
    return '-';
  }
}

/**
 * 현재 KST 타임스탬프 문자열을 반환합니다.
 * @returns {string} KST 시각 문자열
 */
export function getNowKstString() {
  return formatKstDateTime(new Date(), false);
}

/**
 * 숫자(ms 등)를 소수점 둘째 자리 고정 문자열로 변환합니다.
 * @param {number|string|null|undefined} value - 변환 대상 숫자
 * @returns {string} 포맷된 문자열
 */
export function formatMsValue(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return '0.00';
  return num.toFixed(2);
}

/**
 * 바이트 크기를 읽기 쉬운 단위(B / KB / MB)로 변환합니다.
 * @param {number|string} bytes - 바이트 수
 * @returns {string} 포맷된 용량 문자열
 */
export function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n < 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 객체 상태를 안전하게 깊은 복사합니다.
 * @template T
 * @param {T} data - 원본 객체
 * @returns {T} 깊은 복사된 객체
 */
export function deepClone(data) {
  if (typeof structuredClone === 'function') {
    return structuredClone(data);
  }
  return JSON.parse(JSON.stringify(data));
}

/**
 * 민감 설정 문자열을 마스킹 표기로 변환합니다.
 * @param {string} rawValue - 원본 문자열
 * @returns {string} 마스킹 문자열
 */
export function maskDemoSecret(rawValue) {
  const text = String(rawValue || '').trim();
  if (!text) return '';
  if (text.length <= 12) return '••••••••';
  return `${text.slice(0, 32)}••••${text.slice(-6)}`;
}

/**
 * 텍스트를 클립보드에 복사하고 버튼 시각 피드백을 제공합니다.
 * @param {string} text - 복사할 텍스트
 * @param {HTMLElement|null} [btnElement=null] - 클릭된 버튼 엘리먼트
 * @returns {Promise<boolean>} 복사 성공 여부
 */
export async function copyTextToClipboard(text, btnElement = null) {
  const value = String(text ?? '');
  let copied = false;

  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(value);
      copied = true;
    }
  } catch (_) {
    copied = false;
  }

  if (!copied) {
    try {
      const tempInput = document.createElement('textarea');
      tempInput.value = value;
      tempInput.style.position = 'fixed';
      tempInput.style.opacity = '0';
      document.body.appendChild(tempInput);
      tempInput.select();
      copied = document.execCommand('copy');
      document.body.removeChild(tempInput);
    } catch (_) {
      copied = false;
    }
  }

  if (btnElement && copied) {
    const originalText = btnElement.dataset.originalLabel || btnElement.textContent;
    btnElement.dataset.originalLabel = originalText;
    btnElement.textContent = '✔ 복사됨!';
    btnElement.classList.add('copied');
    clearTimeout(btnElement.__copyTimer);
    btnElement.__copyTimer = setTimeout(() => {
      btnElement.textContent = originalText;
      btnElement.classList.remove('copied');
    }, 1800);
  }

  return copied;
}