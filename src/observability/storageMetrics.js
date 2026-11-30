/**
 * @file src/observability/storageMetrics.js
 * @description 루트 및 다중 사용자 저장소(books, archive, crash-reports, users) 실측 도서 권수 및 디스크 사용량 집계 모듈
 * - ⚡ [60초 TTL 캐싱] 빈번한 대시보드 렌더링 시 디스크 재귀 스캔 부하 최소화
 * - 🔄 [경로 변경 자동 무효화] DATA_DIR 변경 시 캐시 자동 무효화 및 fsUtils/timeUtils 공용 유틸 사용
 */

import fs from 'fs';
import path from 'path';
import { readEnvFile } from '../envManager.js';
import { getDataDir, resolveDataPath, getDirectorySize } from '../core/fsUtils.js';
import { getKstDateParts } from '../core/timeUtils.js';

const METRICS_CACHE_TTL_MS = 60 * 1000;

let cachedStorageMetrics = null;
let cachedDataDir = '';
let lastMetricsCalculatedAt = 0;

/**
 * 특정 디렉터리 내 지정 확장자 파일 개수를 셉니다.
 * @param {string} dirPath - 탐색할 디렉터리 경로
 * @param {string} ext - 대상 확장자 (예: '.json')
 * @returns {number} 일치 파일 수
 */
function countFilesWithExt(dirPath, ext) {
  if (!fs.existsSync(dirPath)) return 0;
  try {
    const files = fs.readdirSync(dirPath);
    return files.filter((f) => f.endsWith(ext)).length;
  } catch (_) {
    return 0;
  }
}

/**
 * 💾 서버 저장소 실시간 현황을 집계합니다. (루트 및 다중 사용자 서재 합산, 60초 캐싱)
 * @param {boolean} [forceRefresh=false] - 캐시를 무시하고 즉시 디스크를 재집계할지 여부
 * @returns {{ activeBooksCount: number, archivedBooksCount: number, crashReportsCount: number, totalDataSizeMb: string, totalDataSizeBytes: number, lastCalculatedAt: string }}
 */
export function getStorageMetrics(forceRefresh = false) {
  const now = Date.now();
  const dataDir = getDataDir();

  if (
    !forceRefresh &&
    cachedStorageMetrics &&
    cachedDataDir === dataDir &&
    (now - lastMetricsCalculatedAt < METRICS_CACHE_TTL_MS)
  ) {
    return cachedStorageMetrics;
  }

  const env = readEnvFile();
  const isStorageMode = env.STORAGE_MODE === 'true';

  const booksDir = resolveDataPath('books');
  const archiveDir = resolveDataPath('archive');
  const crashReportsDir = resolveDataPath('crash-reports');
  const usersDir = resolveDataPath('users');

  let activeBooks = countFilesWithExt(booksDir, '.json');
  let archivedBooks = countFilesWithExt(archiveDir, '.json');
  let crashReports = countFilesWithExt(crashReportsDir, '.json');

  if (isStorageMode && fs.existsSync(usersDir)) {
    try {
      const userDirs = fs.readdirSync(usersDir, { withFileTypes: true });
      for (const u of userDirs) {
        if (u.isDirectory()) {
          activeBooks += countFilesWithExt(path.join(usersDir, u.name, 'books'), '.json');
          archivedBooks += countFilesWithExt(path.join(usersDir, u.name, 'archive'), '.json');
          crashReports += countFilesWithExt(path.join(usersDir, u.name, 'crash-reports'), '.json');
        }
      }
    } catch (_) {}
  }

  const totalBytes = getDirectorySize(dataDir);
  const sizeMb = (totalBytes / (1024 * 1024)).toFixed(1);

  cachedStorageMetrics = {
    activeBooksCount: activeBooks,
    archivedBooksCount: archivedBooks,
    crashReportsCount: crashReports,
    totalDataSizeMb: `${sizeMb} MB`,
    totalDataSizeBytes: totalBytes,
    lastCalculatedAt: getKstDateParts(now).timeStr
  };
  cachedDataDir = dataDir;
  lastMetricsCalculatedAt = now;

  return cachedStorageMetrics;
}

/**
 * 저장소 메트릭 캐시를 강제 무효화합니다. (테스트 격리용)
 * @returns {void}
 */
export function invalidateStorageMetricsCache() {
  cachedStorageMetrics = null;
  cachedDataDir = '';
  lastMetricsCalculatedAt = 0;
}