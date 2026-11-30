/**
 * @file src/core/adminSession.js
 * @description 관리자 쿠키 파싱, 세션 토큰 수명주기 및 로그인 브루트포스 차단 단일 진실 공급원(SSOT)
 * - 🔌 [순환 참조 절단] authRoutes, systemRoutes, storageAuthGuard가 adminController 대신 이 모듈만 참조 가능하도록 독립 분리
 * - 🧹 [타이머 자가 정리] 5분 주기 만료 기록 소독 타이머에 .unref() 적용으로 테스트/종료 블로킹 차단
 */

import crypto from 'crypto';
import { readEnvFile } from '../envManager.js';

// 🔒 [관리자 인증 세션] 유효 세션 토큰 저장소 (메모리 격리)
const adminSessionTokens = new Set();

// 🔒 [관리자 로그인 전용 브루트포스 차단 맵] (1분 내 5회 실패 시 15분 락)
const loginAttemptMap = new Map();

// 5분마다 만료된 로그인 차단 기록 정리 (.unref() 적용)
const loginAttemptCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [ip, data] of loginAttemptMap.entries()) {
    if (now > data.resetTime && (!data.blockedUntil || now > data.blockedUntil)) {
      loginAttemptMap.delete(ip);
    }
  }
}, 5 * 60 * 1000);
if (loginAttemptCleanupTimer.unref) {
  loginAttemptCleanupTimer.unref();
}

/**
 * 🔒 [관리자 로그인 브루트포스 검사]
 * @param {string} ip - 클라이언트 IP 주소
 * @returns {{ allowed: boolean, remainingAttempts: number, waitMinutes?: number }}
 */
export function checkLoginRateLimit(ip) {
  const now = Date.now();
  const record = loginAttemptMap.get(ip);

  if (!record) return { allowed: true, remainingAttempts: 5 };

  if (record.blockedUntil && now < record.blockedUntil) {
    const waitMinutes = Math.ceil((record.blockedUntil - now) / (60 * 1000));
    return { allowed: false, remainingAttempts: 0, waitMinutes };
  }

  if (now > record.resetTime) {
    loginAttemptMap.delete(ip);
    return { allowed: true, remainingAttempts: 5 };
  }

  if (record.failCount >= 5) {
    record.blockedUntil = now + (15 * 60 * 1000);
    return { allowed: false, remainingAttempts: 0, waitMinutes: 15 };
  }

  return { allowed: true, remainingAttempts: 5 - record.failCount };
}

/**
 * 로그인 실패 횟수를 1회 누적합니다.
 * @param {string} ip - 클라이언트 IP 주소
 * @returns {number} 현재 누적 실패 횟수
 */
export function recordLoginFailure(ip) {
  const now = Date.now();
  let record = loginAttemptMap.get(ip);
  if (!record || now > record.resetTime) {
    record = { failCount: 1, resetTime: now + (60 * 1000), blockedUntil: 0 };
  } else {
    record.failCount += 1;
  }
  loginAttemptMap.set(ip, record);
  return record.failCount;
}

/**
 * 지정된 IP의 남은 로그인 시도 횟수를 조회합니다.
 * @param {string} ip - 클라이언트 IP 주소
 * @returns {number} 남은 허용 횟수 (0 ~ 5)
 */
export function getLoginRemainingAttempts(ip) {
  const failCount = loginAttemptMap.get(ip)?.failCount || 0;
  return Math.max(0, 5 - failCount);
}

/**
 * 로그인 성공 시 해당 IP의 실패 이력을 초기화합니다.
 * @param {string} ip - 클라이언트 IP 주소
 * @returns {void}
 */
export function clearLoginFailure(ip) {
  loginAttemptMap.delete(ip);
}

/**
 * 🍪 HTTP 요청 헤더에서 쿠키를 안전하게 파싱합니다. (비정상 퍼센트 인코딩 방어 포함)
 * @param {import('http').IncomingMessage} req - HTTP 요청 객체
 * @returns {Record<string, string>} 파싱된 쿠키 키-값 맵
 */
export function parseCookies(req) {
  const list = {};
  const cookieHeader = req?.headers?.cookie;
  if (!cookieHeader || typeof cookieHeader !== 'string') return list;

  cookieHeader.split(';').forEach((cookie) => {
    const [rawName, ...rest] = cookie.split('=');
    const name = rawName?.trim();
    if (!name) return;
    const rawValue = rest.join('=').trim();
    try {
      list[name] = decodeURIComponent(rawValue);
    } catch (_) {
      list[name] = rawValue;
    }
  });
  return list;
}

/**
 * 🔒 관리자 인증 쿠키 세션 유효성을 검사합니다.
 * @param {import('http').IncomingMessage} req - HTTP 요청 객체
 * @returns {boolean} 유효한 관리자 세션 보유 여부
 */
export function isAuthenticated(req) {
  const env = readEnvFile();
  const adminPassword = env.ADMIN_PASSWORD;

  if (!adminPassword || adminPassword.trim() === '') {
    return false;
  }

  const cookies = parseCookies(req);
  const sessionToken = cookies['admin_session'];
  return Boolean(sessionToken && adminSessionTokens.has(sessionToken));
}

/**
 * 새 관리자 세션 토큰을 발급하고 저장소에 등록합니다.
 * @returns {string} 발급된 64자리 hex 세션 토큰
 */
export function createAdminSession() {
  const token = crypto.randomBytes(32).toString('hex');
  adminSessionTokens.add(token);
  return token;
}

/**
 * 지정된 관리자 세션 토큰을 즉시 파기합니다.
 * @param {string} token - 파기할 세션 토큰
 * @returns {void}
 */
export function destroyAdminSession(token) {
  if (token) {
    adminSessionTokens.delete(token);
  }
}