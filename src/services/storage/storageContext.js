/**
 * @file src/services/storage/storageContext.js
 * @description 스토리지 엔진 기반 컨텍스트, 경로 소독, 사용자 샌드박스 격리 및 공통 디스크 I/O 헬퍼 모듈
 * - 🛡️ [경로 소독 & 웹뷰 규격 일치] sanitizeFileName으로 대소괄호 보존 및 공백의 언더바(_) 치환
 * - 🎯 [6대 지능형 다중 후보군] generateFilenameCandidates로 NFC/NFD 유니코드 및 구버전 하위 호환 탐색 지원
 * - 👥 [다중 사용자 샌드박스 스코핑] resolveStorageContext로 data/users/{userFolder} 완전 격리 (crash-reports 포함)
 * - 📊 [사용자 용량 한도 실측] checkUserStorageQuota로 덮어쓰기 순증가분 기반 할당량 통제 및 withUserStorageLock 동시성 직렬화
 * - 🔒 [보안 경로 검증] resolveSafeRelativePath로 심볼릭 링크 및 Path Traversal 실측 차단
 * - 📁 [fsUtils 공용 연동] ensureDir, readJsonSafely, writeJsonSafely, getDirectorySize 및 DATA_DIR 격리 지원 통합
 */

import fs from 'fs';
import path from 'path';
import { validateSafePath } from '../../securityGuard.js';
import {
  ROOT_DIR,
  resolveDataPath,
  ensureDir,
  readJsonSafely,
  writeJsonSafely,
  getDirectorySize
} from '../../core/fsUtils.js';

export { ROOT_DIR, ensureDir, readJsonSafely, writeJsonSafely };

// 기본 최상위 디렉터리 (루트 관리자 및 Fallback용)
export const BASE_BOOKS_DIR = resolveDataPath('books');
export const BASE_SETTINGS_DIR = resolveDataPath('settings');
export const BASE_ARCHIVE_DIR = resolveDataPath('archive');
export const CRASH_REPORTS_DIR = resolveDataPath('crash-reports');
export const USERS_DIR = resolveDataPath('users');

// 🔒 사용자별 쓰기/쿼터 검사 직렬화 큐 (동시 업로드 레이스 컨디션 방어)
const userWriteQueues = new Map();

/**
 * 🛡️ [경로 소독 및 언더바(_) 웹뷰 규격 일치화 헬퍼]
 * OS 파일시스템 금지 문자(< > : " / \ | ? *) 및 Path Traversal을 방어하면서,
 * 대괄호([]) 및 소괄호(())를 보존하고 공백(\s+)만 언더바(_)로 치환하여 웹뷰 규격과 100% 일치시킵니다.
 * @param {string} [rawName=''] - 원본 파일명 또는 도서 ID
 * @returns {string} 소독 및 언더바 처리된 표준 파일명
 */
export function sanitizeFileName(rawName = '') {
  if (!rawName || typeof rawName !== 'string') return '';
  return path.basename(rawName)
    .replace(/\s+/g, '_')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .trim();
}

/**
 * 🎯 [지능형 다중 후보 생성기]
 * 1. 신규 웹뷰 표준 규격 (대괄호 유지 + 공백만 언더바)
 * 2. 원본 공백 규격
 * 3. 과거 서버 구버전 규격 (대괄호가 _ 로 치환되어 남아있던 찌꺼기 파일 하위 호환)
 * 4. Linux NFD / NFC 자모 분리 방어 후보
 * @param {string} [baseName=''] - 기준 파일명 또는 도서 ID
 * @returns {Array<string>} 교차 탐색용 파일명 후보군
 */
export function generateFilenameCandidates(baseName = '') {
  if (!baseName) return [];
  const rawBase = baseName.trim();
  const sanitized = sanitizeFileName(rawBase);
  const withSpaces = sanitized.replace(/_+/g, ' ');

  // 🌟 과거 서버가 대괄호/특수문자를 전부 언더바로 치환했던 구버전 실물 파일 하위 호환 탐색 후보
  const legacySanitized = path.basename(rawBase)
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9가-힣._-]/g, '_')
    .trim();

  const set = new Set([
    sanitized,
    rawBase,
    withSpaces,
    legacySanitized,
    sanitized.normalize('NFC'),
    sanitized.normalize('NFD'),
    rawBase.normalize('NFC'),
    rawBase.normalize('NFD'),
    withSpaces.normalize('NFC'),
    withSpaces.normalize('NFD'),
    legacySanitized.normalize('NFC'),
    legacySanitized.normalize('NFD')
  ]);
  return Array.from(set).filter(Boolean);
}

/**
 * 🛡️ [상대 경로 안전 검증 헬퍼 - securityGuard 연동 실측]
 * 공유 폴더 내부 상대 경로가 심볼릭 링크나 상위 탐색을 통해 루트를 벗어나지 못하도록 실물 realpath 검증
 * @param {string} baseDir - 기준 루트 디렉터리
 * @param {string} [relativePath=''] - 검증할 상대 경로
 * @returns {string|null} 유효한 절대 실물 경로 또는 null
 */
export function resolveSafeRelativePath(baseDir, relativePath = '') {
  if (!baseDir || !relativePath) return null;
  const guardResult = validateSafePath(baseDir, relativePath);
  if (!guardResult.safe) {
    console.warn(`⛔ [SecurityGuard Blocked] 경로 이탈 또는 심볼릭 링크 탈출 차단: '${relativePath}' (사유: ${guardResult.reason})`);
    return null;
  }
  return guardResult.realPath;
}

/**
 * 특정 디렉터리의 실측 용량(Byte) 계산 (fsUtils.getDirectorySize 위임)
 * @param {string} dirPath - 측정할 디렉터리 경로
 * @returns {number} 총 바이트 수
 */
export function calculateDirSizeBytes(dirPath) {
  return getDirectorySize(dirPath);
}

/**
 * 👥 [사용자 전용 디렉터리 경로 동적 해석 헬퍼]
 * userFolder가 지정되면 data/users/{userFolder}/books, settings, archive, crash-reports 반환
 * userFolder가 없으면 기존 최상위 data/books, settings, archive, crash-reports 반환 (관리자 호환)
 * @param {string|null} [userFolder=null] - 사용자 폴더명
 * @returns {{ booksDir: string, settingsDir: string, archiveDir: string, crashReportsDir: string, userRoot: string }}
 */
export function resolveStorageContext(userFolder = null) {
  if (!userFolder || typeof userFolder !== 'string') {
    return {
      booksDir: resolveDataPath('books'),
      settingsDir: resolveDataPath('settings'),
      archiveDir: resolveDataPath('archive'),
      crashReportsDir: resolveDataPath('crash-reports'),
      userRoot: ROOT_DIR
    };
  }

  const usersDir = resolveDataPath('users');
  const cleanFolder = path.basename(userFolder.trim());
  if (!cleanFolder || cleanFolder === '.' || cleanFolder === '..') {
    console.warn(`⛔ [SecurityGuard Blocked] 허용되지 않은 사용자 폴더명: '${userFolder}'`);
    throw new Error('UNAUTHORIZED_USER_STORAGE_PATH');
  }

  const safeCheck = validateSafePath(usersDir, cleanFolder);
  const resolvedUsersDir = fs.existsSync(usersDir) ? fs.realpathSync(usersDir) : path.resolve(usersDir);
  if (!safeCheck.safe || !safeCheck.realPath || safeCheck.realPath === resolvedUsersDir) {
    console.warn(`⛔ [SecurityGuard Blocked] 유효하지 않은 사용자 폴더 접근: '${userFolder}'`);
    throw new Error('UNAUTHORIZED_USER_STORAGE_PATH');
  }

  const userRoot = safeCheck.realPath;
  const booksDir = path.join(userRoot, 'books');
  const settingsDir = path.join(userRoot, 'settings');
  const archiveDir = path.join(userRoot, 'archive');
  const crashReportsDir = path.join(userRoot, 'crash-reports');

  ensureDir(booksDir);
  ensureDir(settingsDir);
  ensureDir(archiveDir);

  return { booksDir, settingsDir, archiveDir, crashReportsDir, userRoot };
}

/**
 * 🔒 [사용자별 디스크 쓰기·쿼터 검증 직렬화 락]
 * 동일 사용자 폴더의 동시 업로드 요청이 용량 검사를 동시 통과하는 레이스 컨디션을 방지합니다.
 * @template T
 * @param {string|null} userFolder - 사용자 폴더명
 * @param {() => (T | Promise<T>)} taskFn - 직렬 실행할 작업 함수
 * @returns {Promise<T>} 작업 반환값
 */
export async function withUserStorageLock(userFolder, taskFn) {
  if (!userFolder || typeof userFolder !== 'string') {
    return await taskFn();
  }

  const lockKey = path.basename(userFolder.trim());
  const prev = userWriteQueues.get(lockKey) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current, () => current);
  userWriteQueues.set(lockKey, chained);

  await prev.catch(() => {});
  try {
    return await taskFn();
  } finally {
    release();
    if (userWriteQueues.get(lockKey) === chained) {
      userWriteQueues.delete(lockKey);
    }
  }
}

/**
 * 📊 [사용자 저장 용량 한도 실측 검사]
 * 기존 파일을 덮어쓰는 경우(existingFilePath / existingPaths) 실제 순증가분만 반영해 오탐을 방지합니다.
 * @param {string} userFolder - 사용자 폴더명
 * @param {number} [incomingBytes=0] - 저장하려는 파일 바이트 수
 * @param {number} [quotaBytes=1073741824] - 사용자 할당 용량 바이트 수
 * @param {{ existingFilePath?: string|null, existingPaths?: string[] }} [options={}] - 덮어쓰기 대상 기존 파일 경로 옵션
 * @returns {{ allowed: boolean, currentBytes: number, quotaBytes: number, remainingBytes: number, netIncomingBytes?: number }}
 */
export function checkUserStorageQuota(userFolder, incomingBytes = 0, quotaBytes = 1073741824, options = {}) {
  if (!userFolder) {
    return { allowed: true, currentBytes: 0, quotaBytes, remainingBytes: quotaBytes, netIncomingBytes: 0 };
  }

  const ctx = resolveStorageContext(userFolder);
  const candidatePaths = [
    ...(options?.existingFilePath ? [options.existingFilePath] : []),
    ...(Array.isArray(options?.existingPaths) ? options.existingPaths : [])
  ];

  let existingBytes = 0;
  for (const candidatePath of candidatePaths) {
    if (candidatePath && fs.existsSync(candidatePath)) {
      try {
        const stat = fs.statSync(candidatePath);
        if (stat.isFile()) {
          existingBytes = stat.size;
          break;
        }
      } catch (_) {}
    }
  }

  const rawIncoming = Math.max(0, Number(incomingBytes || 0));
  const netIncomingBytes = Math.max(0, rawIncoming - existingBytes);
  const currentBytes = calculateDirSizeBytes(ctx.userRoot);
  const willUseBytes = currentBytes + netIncomingBytes;
  const allowed = (existingBytes > 0 && rawIncoming <= existingBytes) || (willUseBytes <= quotaBytes);

  return {
    allowed,
    currentBytes,
    quotaBytes,
    remainingBytes: Math.max(0, quotaBytes - currentBytes),
    netIncomingBytes
  };
}