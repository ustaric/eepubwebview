/**
 * @file config.js
 * @description 환경변수 검증 및 동적 리로드 지원 전역 설정 파사드 모듈
 * - 🐳 [Docker/NAS 무중단 부팅 지원] Google OAuth 미설정 상태에서도 개인 저장소 모드 및 /admin 초기 설정 진입 허용
 * - 🔄 [실시간 설정 동기화] /admin/save 등 writeEnvFile() 호출 시 서버 재시작 없이도 config.google/security 자동 최신화
 * - 📁 [통합 .env 경로 연동] envManager의 ENV_PATH(./data/.env 또는 루트 .env)와 동일 경로 로드
 */

import dotenv from 'dotenv';
import path from 'path';
import { ROOT_DIR, resolveDataPath } from './src/core/fsUtils.js';
import { ENV_PATH, readEnvFile, getEnvVersion, invalidateEnvCache } from './src/envManager.js';

// envManager가 결정한 .env 파일 로드 (컨테이너 환경에서는 ./data/.env 우선)
dotenv.config({ path: ENV_PATH });

/**
 * Google OAuth 및 암호화 환경변수 상태 점검 (미설정 시 종료하지 않고 안내 경고 출력)
 */
const GOOGLE_ENV_VARS = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REDIRECT_URI',
  'TOKEN_ENCRYPTION_KEY'
];

const initialEnv = readEnvFile();
const missingVars = GOOGLE_ENV_VARS.filter((key) => {
  const val = initialEnv[key] ?? process.env[key];
  return !val || String(val).trim() === '';
});

if (missingVars.length > 0) {
  console.warn('[Config Notice] 일부 Google OAuth 환경변수가 아직 설정되지 않았습니다 (스토리지 전용 모드 또는 /admin에서 나중에 설정 가능):');
  missingVars.forEach((v) => console.warn(`  - ${v}`));
}

let cachedSnapshot = null;
let cachedVersion = -1;

/**
 * 최신 envManager 상태를 기준으로 전역 설정 스냅샷을 생성합니다.
 * @returns {{ port: number, host: string, google: { clientId: string, clientSecret: string, redirectUri: string, scopes: string[] }, security: { encryptionKey: string, tokenFilePath: string, allowedOrigin: string, readerUrl: string } }}
 */
function buildConfigSnapshot() {
  const env = readEnvFile();
  const rawTokenFile = (env.TOKEN_FILE || process.env.TOKEN_FILE || '').trim();
  const tokenFilePath = rawTokenFile
    ? path.resolve(ROOT_DIR, rawTokenFile)
    : resolveDataPath('token.enc');

  const parsedPort = parseInt(env.PORT || process.env.PORT || '3001', 10);

  return {
    port: Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3001,
    host: (env.HOST || process.env.HOST || '127.0.0.1').trim(),
    google: {
      clientId: (env.GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || '').trim(),
      clientSecret: (env.GOOGLE_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET || '').trim(),
      redirectUri: (env.GOOGLE_REDIRECT_URI || process.env.GOOGLE_REDIRECT_URI || '').trim(),
      scopes: [
        'https://www.googleapis.com/auth/drive.file'
      ]
    },
    security: {
      encryptionKey: (env.TOKEN_ENCRYPTION_KEY || process.env.TOKEN_ENCRYPTION_KEY || '').trim(),
      tokenFilePath,
      allowedOrigin: (env.ALLOWED_ORIGIN || process.env.ALLOWED_ORIGIN || '*').trim() || '*',
      // 서재로 돌아가기 버튼 클릭 시 이동할 웹 뷰어 주소 (기본값: '/')
      readerUrl: (env.READER_URL || env.ALLOWED_ORIGIN || process.env.READER_URL || process.env.ALLOWED_ORIGIN || '/').trim()
    }
  };
}

/**
 * 현재 세대에 맞는 최신 설정 스냅샷을 반환합니다.
 * @returns {ReturnType<typeof buildConfigSnapshot>}
 */
function getConfigSnapshot() {
  const currentVersion = getEnvVersion();
  if (!cachedSnapshot || cachedVersion !== currentVersion) {
    cachedSnapshot = buildConfigSnapshot();
    cachedVersion = currentVersion;
  }
  return cachedSnapshot;
}

/**
 * 환경변수 캐시를 무효화하고 전역 설정 스냅샷을 즉시 강제 갱신합니다.
 * @returns {ReturnType<typeof buildConfigSnapshot>} 갱신된 설정 스냅샷
 */
export function reloadConfig() {
  invalidateEnvCache();
  cachedSnapshot = buildConfigSnapshot();
  cachedVersion = getEnvVersion();
  return cachedSnapshot;
}

/**
 * 동적 리로드 대응 전역 설정 파사드 객체 (기존 config.* 접근 계약 100% 호환)
 */
export const config = {
  get port() {
    return getConfigSnapshot().port;
  },
  get host() {
    return getConfigSnapshot().host;
  },
  get google() {
    return getConfigSnapshot().google;
  },
  get security() {
    return getConfigSnapshot().security;
  }
};