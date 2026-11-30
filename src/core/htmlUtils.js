/**
 * @file src/core/htmlUtils.js
 * @description 관리자 뷰 템플릿 공용 HTML 이스케이프 및 인라인 스크립트 JSON 직렬화 유틸리티(SSOT)
 */

/**
 * HTML 특수문자 이스케이프 헬퍼 (XSS 방지)
 * @param {any} [str=''] - 이스케이프할 문자열 또는 값
 * @returns {string} 안전하게 이스케이프된 HTML 문자열
 */
export function escapeHtml(str = '') {
  if (str === null || str === undefined) return '';
  const text = typeof str === 'string' ? str : String(str);
  if (!text) return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * HTML <script> 인라인 블록에 안전하게 삽입할 수 있도록 JSON 문자열을 직렬화합니다.
 * @param {any} data - 직렬화할 데이터
 * @returns {string} 스크립트 태그 탈출 문자가 이스케이프된 JSON 문자열
 */
export function serializeJsonForInlineScript(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}