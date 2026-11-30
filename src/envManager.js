/**
 * @file src/envManager.js
 * @description .env 환경 설정 파일 파싱, 메모리 캐싱, 민감정보 마스킹/덮어쓰기 방어 및 로컬 스토리지 필수 디렉터리 생성 전담 모듈
 * - 🐳 [Docker 볼륨 영속성 지원] ENV_FILE_PATH 지정 또는 루트 .env 미존재 시 ./data/.env 자동 사용으로 컨테이너 업데이트 시 설정 보존
 * - ⚡ [동기 디스크 I/O 절감] mtimeMs + writeEnvFile 동기 캐시 갱신 및 envVersion 세대 추적으로 중복 파일 읽기 제거
 * - 🛡️ [환경변수 무누락 보존] ENABLE_ROOT_API_KEY, ENABLE_CRASH_REPORTS, DISCORD_ALERT_TYPES, DISCORD_DAILY_DIGEST 포함 전 19대 환경변수 영구 보존
 * - 🔒 [민감정보 마스킹 및 덮어쓰기 방어] maskSecretValue / isMaskedSecretValue 제공 및 writeEnvFile 내 마스킹/빈값 덮어쓰기 원천 차단
 * - 📁 [저장소 디렉터리 세팅] fsUtils 기반 DATA_DIR 격리 및 0o755 권한 자동 생성
 */

import fs from 'fs';
import path from 'path';
import { ROOT_DIR, resolveDataPath, ensureDir } from './core/fsUtils.js';

const ROOT_ENV_PATH = path.resolve(ROOT_DIR, '.env');
const DISCORD_WEBHOOK_PREFIX = 'https://discord.com/api/webhooks/';

const KNOWN_ENV_KEYS = [
  'PORT',
  'HOST',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REDIRECT_URI',
  'TOKEN_ENCRYPTION_KEY',
  'TOKEN_FILE',
  'ALLOWED_ORIGIN',
  'STORAGE_MODE',
  'SHARED_BOOKS_DIR',
  'ADMIN_PASSWORD',
  'READER_URL',
  'STORAGE_API_KEY',
  'ENABLE_ROOT_API_KEY',
  'ENFORCE_STORAGE_API_KEY',
  'ENABLE_CRASH_REPORTS',
  'DISCORD_WEBHOOK_URL',
  'DISCORD_ALERT_TYPES',
  'DISCORD_DAILY_DIGEST'
];

// 마스킹 문자열로 덮어쓰기를 차단할 민감 환경변수 목록
const PROTECTED_SECRET_KEYS = new Set([
  'ADMIN_PASSWORD',
  'GOOGLE_CLIENT_SECRET',
  'TOKEN_ENCRYPTION_KEY',
  'STORAGE_API_KEY',
  'DISCORD_WEBHOOK_URL'
]);

// 명시적 초기화 옵션 없이는 빈 문자열('')로 덮어쓰기를 허용하지 않을 비밀키 목록
const NON_EMPTY_SECRET_KEYS = new Set([
  'ADMIN_PASSWORD',
  'GOOGLE_CLIENT_SECRET',
  'TOKEN_ENCRYPTION_KEY',
  'STORAGE_API_KEY'
]);

/** @type {Record<string, string>|null} */
let cachedFileEnv = null;
let cachedEnvPath = '';
let cachedMtimeMs = -1;
let envVersion = 0;

/**
 * 🐳 실행 환경에 맞는 .env 파일 경로를 결정합니다.
 * - ENV_FILE_PATH 환경변수 지정 시 최우선
 * - DATA_DIR 테스트 격리 환경 시 DATA_DIR/.env 사용
 * - 기존 루트 .env가 파일로 존재하면 하위 호환을 위해 유지
 * - 그 외(신규 Docker 컨테이너 등)는 볼륨 마운트 대상인 ./data/.env 사용
 * @returns {string} 해석된 .env 절대 경로
 */
export function resolveEnvPath() {
  if (process.env.ENV_FILE_PATH && process.env.ENV_FILE_PATH.trim()) {
    return path.resolve(ROOT_DIR, process.env.ENV_FILE_PATH.trim());
  }
  if (process.env.DATA_DIR && process.env.DATA_DIR.trim()) {
    return resolveDataPath('.env');
  }
  try {
    if (fs.existsSync(ROOT_ENV_PATH) && fs.statSync(ROOT_ENV_PATH).isFile()) {
      return ROOT_ENV_PATH;
    }
  } catch (_) {}
  return resolveDataPath('.env');
}

export const ENV_PATH = resolveEnvPath();

/**
 * 현재 환경설정 캐시의 단조 증가 세대 번호를 반환합니다.
 * @returns {number} 환경설정 변경 세대 번호
 */
export function getEnvVersion() {
  return envVersion;
}

/**
 * 인메모리 환경변수 캐시를 즉시 무효화합니다. (테스트 또는 외부 파일 수정 직후용)
 * @returns {void}
 */
export function invalidateEnvCache() {
  cachedFileEnv = null;
  cachedEnvPath = '';
  cachedMtimeMs = -1;
  envVersion += 1;
}

/**
 * 🔒 민감 값(웹훅 URL, API 키, 비밀키)을 화면/API 응답 표시용으로 안전하게 마스킹합니다.
 * @param {string} value - 원본 문자열
 * @returns {string} 마스킹된 문자열 (빈 값이면 '')
 */
export function maskSecretValue(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';

  if (trimmed.startsWith(DISCORD_WEBHOOK_PREFIX)) {
    const rest = trimmed.slice(DISCORD_WEBHOOK_PREFIX.length);
    if (rest.length <= 8) {
      return `${DISCORD_WEBHOOK_PREFIX}••••••••`;
    }
    return `${DISCORD_WEBHOOK_PREFIX}••••••••${rest.slice(-4)}`;
  }

  if (trimmed.length <= 8) {
    return '••••••••';
  }
  return `${trimmed.slice(0, 4)}••••••••${trimmed.slice(-4)}`;
}

/**
 * 🛡️ 전달된 문자열이 마스킹된 플레이스홀더인지 판별합니다.
 * @param {string} value - 검사할 문자열
 * @returns {boolean} 마스킹 값 여부
 */
export function isMaskedSecretValue(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;

  if (trimmed.includes('••••')) return true;
  if (/^[•*]{4,}$/.test(trimmed)) return true;

  return false;
}

/**
 * .env 파일 텍스트를 파싱해 키-값 맵으로 변환합니다.
 * @param {string} content - .env 파일 원문
 * @returns {Record<string, string>} 파싱된 환경변수 맵
 */
function parseEnvContent(content) {
  const parsed = {};
  content.split('\n').forEach((line) => {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
      const idx = trimmed.indexOf('=');
      const key = trimmed.substring(0, idx).trim();
      const val = trimmed.substring(idx + 1).trim().replace(/^['"]|['"]$/g, '');
      parsed[key] = val;
    }
  });
  return parsed;
}

/**
 * 📁 .env 파일 읽기 헬퍼 (mtime 기반 RAM 캐싱 + 미정의 항목 Docker/OS process.env fallback 지원)
 * @returns {Record<string, string>} 현재 유효 환경변수 맵 복사본
 */
export function readEnvFile() {
  const targetEnvPath = resolveEnvPath();
  let fileExists = false;
  let currentMtimeMs = -1;

  try {
    if (fs.existsSync(targetEnvPath)) {
      const stat = fs.statSync(targetEnvPath);
      if (stat.isFile()) {
        fileExists = true;
        currentMtimeMs = stat.mtimeMs;
      }
    }
  } catch (_) {}

  const isCacheValid = Boolean(
    cachedFileEnv !== null &&
    cachedEnvPath === targetEnvPath &&
    ((!fileExists && cachedMtimeMs === -1) || (fileExists && cachedMtimeMs === currentMtimeMs))
  );

  if (!isCacheValid) {
    if (fileExists) {
      const content = fs.readFileSync(targetEnvPath, 'utf-8');
      cachedFileEnv = parseEnvContent(content);
      cachedMtimeMs = currentMtimeMs;
    } else {
      cachedFileEnv = {};
      cachedMtimeMs = -1;
    }
    cachedEnvPath = targetEnvPath;
  }

  const envData = { ...cachedFileEnv };

  for (const key of KNOWN_ENV_KEYS) {
    if (!(key in envData) && process.env[key] !== undefined && process.env[key] !== '') {
      envData[key] = String(process.env[key]).trim();
    }
  }

  return envData;
}

/**
 * 📁 .env 파일 안전 덮어쓰기 헬퍼 (디스코드 알림 상세 필터·크래시 리포트 토글 및 민감정보 덮어쓰기 방어 포함 19대 항목 무손실 영구 보존)
 * @param {Record<string, string>} [newValues={}] - 갱신할 환경변수 키-값 맵
 * @param {{ allowClearKeys?: string[] }} [options={}] - 빈 값 덮어쓰기를 명시적으로 허용할 키 목록
 * @returns {void}
 */
export function writeEnvFile(newValues = {}, options = {}) {
  const targetEnvPath = resolveEnvPath();
  const current = readEnvFile();
  const sanitizedUpdates = {};
  const allowClearKeys = new Set(Array.isArray(options.allowClearKeys) ? options.allowClearKeys : []);

  for (const [key, rawVal] of Object.entries(newValues || {})) {
    if (rawVal === undefined || rawVal === null) continue;
    const val = typeof rawVal === 'string' ? rawVal.trim() : String(rawVal);

    if (PROTECTED_SECRET_KEYS.has(key)) {
      if (isMaskedSecretValue(val)) {
        console.warn(`🛡️ [EnvGuard] 마스킹된 문자열로 '${key}' 덮어쓰기 시도가 차단되어 기존 값을 유지합니다.`);
        continue;
      }
      if (NON_EMPTY_SECRET_KEYS.has(key) && val === '' && current[key] && !allowClearKeys.has(key)) {
        console.warn(`🛡️ [EnvGuard] 빈 값으로 '${key}' 덮어쓰기 시도가 차단되어 기존 값을 유지합니다.`);
        continue;
      }
    }

    sanitizedUpdates[key] = val;
  }

  const merged = { ...current, ...sanitizedUpdates };
  const resolvedAlertTypes = sanitizedUpdates.DISCORD_ALERT_TYPES === ''
    ? 'NONE'
    : (merged.DISCORD_ALERT_TYPES || '500,RESOURCE');

  const finalRecord = {
    PORT: merged.PORT || process.env.PORT || '3001',
    HOST: merged.HOST || process.env.HOST || '127.0.0.1',
    GOOGLE_CLIENT_ID: merged.GOOGLE_CLIENT_ID || '',
    GOOGLE_CLIENT_SECRET: merged.GOOGLE_CLIENT_SECRET || '',
    GOOGLE_REDIRECT_URI: merged.GOOGLE_REDIRECT_URI || '',
    TOKEN_ENCRYPTION_KEY: merged.TOKEN_ENCRYPTION_KEY || '',
    TOKEN_FILE: merged.TOKEN_FILE || './data/token.enc',
    ALLOWED_ORIGIN: merged.ALLOWED_ORIGIN || '*',
    STORAGE_MODE: merged.STORAGE_MODE === 'true' ? 'true' : 'false',
    SHARED_BOOKS_DIR: merged.SHARED_BOOKS_DIR || '',
    ADMIN_PASSWORD: merged.ADMIN_PASSWORD || '',
    READER_URL: merged.READER_URL || 'https://epubwebview.vercel.app',
    STORAGE_API_KEY: merged.STORAGE_API_KEY || '',
    ENABLE_ROOT_API_KEY: merged.ENABLE_ROOT_API_KEY === 'true' ? 'true' : 'false',
    ENFORCE_STORAGE_API_KEY: merged.ENFORCE_STORAGE_API_KEY === 'true' ? 'true' : 'false',
    ENABLE_CRASH_REPORTS: merged.ENABLE_CRASH_REPORTS === 'false' ? 'false' : 'true',
    DISCORD_WEBHOOK_URL: merged.DISCORD_WEBHOOK_URL || '',
    DISCORD_ALERT_TYPES: resolvedAlertTypes,
    DISCORD_DAILY_DIGEST: merged.DISCORD_DAILY_DIGEST === 'true' ? 'true' : 'false'
  };

  ensureDir(path.dirname(targetEnvPath));

  const lines = KNOWN_ENV_KEYS.map((key) => `${key}=${finalRecord[key]}`);
  fs.writeFileSync(targetEnvPath, lines.join('\n') + '\n', 'utf-8');

  // 동일 1ms 내 연속 write 시 mtimeMs 해상도 한계를 넘기 위해 메모리 캐시 즉시 동기 갱신
  cachedFileEnv = { ...finalRecord };
  cachedEnvPath = targetEnvPath;
  try {
    cachedMtimeMs = fs.statSync(targetEnvPath).mtimeMs;
  } catch (_) {
    cachedMtimeMs = -1;
  }
  envVersion += 1;
}

/**
 * 📦 저장소 모드 필수 디렉터리 자동 생성 및 권한 세팅 (다중 사용자 폴더 data/users, data/api 포함)
 * @returns {void}
 */
export function ensureStorageDirectories() {
  const dirs = [
    resolveDataPath(),
    resolveDataPath('books'),
    resolveDataPath('settings'),
    resolveDataPath('archive'),
    resolveDataPath('crash-reports'),
    resolveDataPath('logs'),
    resolveDataPath('users'),
    resolveDataPath('api')
  ];

  dirs.forEach((dir) => {
    ensureDir(dir);
  });
  console.log('📁 [StorageMode] 필수 저장소 디렉터리 검증 및 권한 세팅 완료 (books, settings, archive, crash-reports, logs, users, api)');
}