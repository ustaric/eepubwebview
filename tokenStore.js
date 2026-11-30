/**
 * @file tokenStore.js
 * @description Refresh Token 암호화(AES-256-GCM) 영구 저장 및 복호화 관리 모듈
 * - 🔒 [빈 암호화 키 방어] TOKEN_ENCRYPTION_KEY 미설정 상태에서의 공백 키 암호화 원천 차단
 * - 🔄 [동적 설정 연동] /admin/save 이후 재시작 없이도 최신 encryptionKey 및 tokenFilePath 즉시 반영
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { config } from './config.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // GCM 권장 IV 길이 (96-bit)
const AUTH_TAG_LENGTH = 16;

/**
 * 설정된 비밀키 문자열로부터 32바이트 AES 키 유도
 * @param {string} secretKey - 유효한 비어 있지 않은 암호화 마스터 키
 * @returns {Buffer} 32바이트 버퍼
 */
function deriveEncryptionKey(secretKey) {
  if (!secretKey || typeof secretKey !== 'string' || !secretKey.trim()) {
    throw new Error('TOKEN_ENCRYPTION_KEY가 설정되지 않았습니다.');
  }
  return crypto.createHash('sha256').update(secretKey.trim()).digest();
}

/**
 * 저장 디렉터리가 없을 경우 자동 생성
 * @param {string} filePath - 대상 파일 절대 경로
 * @returns {void}
 */
function ensureDirectoryExistence(filePath) {
  const dirname = path.dirname(filePath);
  if (!fs.existsSync(dirname)) {
    fs.mkdirSync(dirname, { recursive: true });
  }
}

/**
 * 평문 Refresh Token을 AES-256-GCM으로 암호화하여 파일에 저장
 * @param {string} refreshToken - 저장할 Refresh Token 문자열
 * @returns {boolean} 저장 성공 여부
 */
export function saveRefreshToken(refreshToken) {
  if (!refreshToken || typeof refreshToken !== 'string') {
    throw new Error('유효하지 않은 Refresh Token 형식입니다.');
  }

  const encryptionKey = (config.security.encryptionKey || '').trim();
  if (!encryptionKey) {
    throw new Error('TOKEN_ENCRYPTION_KEY가 설정되지 않아 Refresh Token을 안전하게 암호화할 수 없습니다.');
  }

  const tokenFilePath = config.security.tokenFilePath;

  try {
    ensureDirectoryExistence(tokenFilePath);

    const key = deriveEncryptionKey(encryptionKey);
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });

    let ciphertext = cipher.update(refreshToken, 'utf8', 'base64');
    ciphertext += cipher.final('base64');

    const authTag = cipher.getAuthTag().toString('base64');

    const payload = {
      version: 1,
      createdAt: new Date().toISOString(),
      iv: iv.toString('base64'),
      authTag,
      ciphertext
    };

    fs.writeFileSync(tokenFilePath, JSON.stringify(payload, null, 2), 'utf8');
    console.log('[TokenStore] Refresh Token이 안전하게 암호화되어 저장되었습니다.');
    return true;
  } catch (err) {
    console.error('[TokenStore Error] Refresh Token 암호화 저장 중 오류 발생:', err.message);
    throw new Error('토큰 암호화 저장에 실패했습니다.');
  }
}

/**
 * 저장된 암호화 파일로부터 Refresh Token을 읽어 복호화
 * @returns {string|null} 복호화된 Refresh Token 문자열 (파일이 없거나 키 누락/손상 시 null)
 */
export function getRefreshToken() {
  const tokenFilePath = config.security.tokenFilePath;
  if (!fs.existsSync(tokenFilePath)) {
    return null;
  }

  const encryptionKey = (config.security.encryptionKey || '').trim();
  if (!encryptionKey) {
    console.error('[TokenStore Error] TOKEN_ENCRYPTION_KEY가 설정되지 않아 Refresh Token을 복호화할 수 없습니다.');
    return null;
  }

  try {
    const rawData = fs.readFileSync(tokenFilePath, 'utf8');
    const parsed = JSON.parse(rawData);

    if (!parsed.iv || !parsed.authTag || !parsed.ciphertext) {
      throw new Error('암호화 데이터 형식이 올바르지 않습니다.');
    }

    const key = deriveEncryptionKey(encryptionKey);
    const iv = Buffer.from(parsed.iv, 'base64');
    const authTag = Buffer.from(parsed.authTag, 'base64');

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(parsed.ciphertext, 'base64', 'utf8');
    decrypted += decipher.final('utf8');

    return decrypted;
  } catch (err) {
    console.error('[TokenStore Error] Refresh Token 복호화 실패 (키 불일치 또는 데이터 손상):', err.message);
    return null;
  }
}

/**
 * 저장된 Refresh Token 존재 여부 확인
 * @returns {boolean} 토큰 파일 존재 여부
 */
export function hasRefreshToken() {
  return fs.existsSync(config.security.tokenFilePath);
}

/**
 * 저장된 Refresh Token 파일 삭제
 * @returns {boolean} 삭제 성공 여부
 */
export function deleteRefreshToken() {
  const tokenFilePath = config.security.tokenFilePath;
  try {
    if (fs.existsSync(tokenFilePath)) {
      fs.unlinkSync(tokenFilePath);
      console.log('[TokenStore] 저장된 Refresh Token 파일이 삭제되었습니다.');
    }
    return true;
  } catch (err) {
    console.error('[TokenStore Error] 토큰 파일 삭제 중 오류 발생:', err.message);
    return false;
  }
}