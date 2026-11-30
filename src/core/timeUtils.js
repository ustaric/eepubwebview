/**
 * @file src/core/timeUtils.js
 * @description 한국 표준시(KST, Asia/Seoul) 날짜·시각 포맷팅 단일 진실 공급원(SSOT) 유틸리티
 */

/**
 * 🇰🇷 주어진 시각을 한국 표준시(Asia/Seoul) 기준 연/월/일/시분초 문자열로 변환합니다.
 * @param {Date|number|string} [input=new Date()] - 변환할 날짜 객체, epoch ms 또는 날짜 문자열
 * @returns {{ year: string, month: string, day: string, dateStr: string, timeStr: string, fullTime: string }}
 */
export function getKstDateParts(input = new Date()) {
  let dateObj = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(dateObj.getTime())) {
    dateObj = new Date();
  }

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(dateObj);

  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = p.value;
    }
  }

  const year = map.year;
  const month = map.month;
  const day = map.day;
  const hour = map.hour === '24' ? '00' : map.hour;
  const minute = map.minute;
  const second = map.second;
  const dateStr = `${year}-${month}-${day}`;
  const timeStr = `${hour}:${minute}:${second}`;

  return {
    year,
    month,
    day,
    dateStr,
    timeStr,
    fullTime: `${dateStr} ${timeStr}`
  };
}