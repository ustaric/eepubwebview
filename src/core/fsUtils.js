/**
 * @file src/core/fsUtils.js
 * @description 프로젝트 루트/데이터 경로 해석, 원자적 JSON 쓰기 및 디렉터리 용량 집계 공용 유틸리티(SSOT)
 * - 📁 [경로 일원화] 실행 위치(process.cwd)와 무관하게 ROOT_DIR 기반 절대 경로 보장
 * - 🧪 [테스트 격리 지원] process.env.DATA_DIR 지정 시에만 테스트용 격리 데이터 루트 사용
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** 프로젝트 루트 디렉터리 절대 경로 */
export const ROOT_DIR = path.resolve(__dirname, '../..');

/**
 * 데이터 루트 디렉터리 경로를 반환합니다.
 * @returns {string} data 디렉터리 절대 경로
 */
export function getDataDir() {
  const override = process.env.DATA_DIR;
  if (override && typeof override === 'string' && override.trim()) {
    return path.resolve(ROOT_DIR, override.trim());
  }
  return path.resolve(ROOT_DIR, 'data');
}

/**
 * 데이터 루트 기준 하위 경로를 절대 경로로 결합합니다.
 * @param {...string} segments - data 기준 하위 경로 조각
 * @returns {string} 결합된 절대 경로
 */
export function resolveDataPath(...segments) {
  return path.join(getDataDir(), ...segments);
}

/**
 * 디렉터리가 없을 경우 재귀적으로 자동 생성합니다.
 * @param {string} dirPath - 생성할 디렉터리 경로
 * @returns {void}
 */
export function ensureDir(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return;
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o755 });
  }
}

/**
 * 특정 디렉터리의 실측 용량(Byte)을 재귀적으로 합산합니다.
 * @param {string} dirPath - 측정할 디렉터리 경로
 * @returns {number} 총 바이트 수
 */
export function getDirectorySize(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return 0;
  let totalBytes = 0;

  try {
    const files = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const f of files) {
      const fullPath = path.join(dirPath, f.name);
      try {
        if (f.isDirectory()) {
          totalBytes += getDirectorySize(fullPath);
        } else if (f.isFile()) {
          totalBytes += fs.statSync(fullPath).size;
        }
      } catch (_) {}
    }
  } catch (_) {}

  return totalBytes;
}

/**
 * JSON 파일을 안전하게 읽어 파싱합니다. (없거나 손상 시 null 반환)
 * @param {string} filePath - 읽을 JSON 파일 경로
 * @returns {any|null} 파싱된 객체 또는 null
 */
export function readJsonSafely(filePath) {
  if (!filePath || typeof filePath !== 'string') return null;
  try {
    if (!fs.existsSync(filePath)) return null;
    const content = fs.readFileSync(filePath, 'utf-8');
    if (!content || !content.trim()) return null;
    return JSON.parse(content);
  } catch (err) {
    console.warn(`⚠️ [FsUtils] JSON 파싱 경고 ('${path.basename(filePath)}'):`, err.message);
    return null;
  }
}

/**
 * 임시 파일 작성 후 rename으로 원자적 JSON 저장을 수행합니다.
 * @param {string} filePath - 저장할 대상 JSON 파일 경로
 * @param {any} data - 직렬화할 객체 또는 JSON 문자열
 * @returns {void}
 */
export function writeJsonSafely(filePath, data) {
  if (!filePath || typeof filePath !== 'string') {
    throw new Error('유효하지 않은 저장 파일 경로입니다.');
  }
  ensureDir(path.dirname(filePath));
  const tempPath = `${filePath}.tmp_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const jsonStr = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  try {
    fs.writeFileSync(tempPath, jsonStr, 'utf-8');
    fs.renameSync(tempPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch (_) {}
    throw err;
  }
}