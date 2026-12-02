/**
 * @file src/routes/storage/storageSystemDataRoutes.js
 * @description 자체 스토리지 시스템 데이터·기기 슬롯·크래시 리포트(/api/storage/crash-reports*, /devices*, /settings*) 라우터
 * - 🛑 [크래시 리포트 수신] ENABLE_CRASH_REPORTS=false 시 403 차단, 사용자 crash-reports/ 샌드박스 저장 및 용량 통제
 * - 📱 [등록 기기 관리] GET /api/storage/devices 및 DELETE /api/storage/devices/:id 슬롯 반환
 * - ⚙️ [설정 파일 I/O] GET/POST/DELETE /api/storage/settings/:fileName 동기화 처리 및 용량 통제 (묘비 동기화 데드락 예외 포함)
 * - 🏛️ [파사드 경계 준수] 모든 스토리지 엔진 호출은 src/storageService.js 단일 창구를 경유
 */

import path from 'path';
import {
  storageService,
  resolveStorageContext,
  sanitizeFileName,
  withUserStorageLock
} from '../../storageService.js';
import { auditLogger } from '../../auditLogger.js';
import { apiKeyManager } from '../../apiKeyManager.js';
import {
  sendJsonResponse,
  readRequestBodyBuffer
} from '../../httpUtils.js';

/**
 * 크래시 리포트, 기기 관리 및 설정 파일 관련 HTTP 요청을 처리합니다.
 * @param {import('http').IncomingMessage} req - HTTP 요청 객체
 * @param {import('http').ServerResponse} res - HTTP 응답 객체
 * @param {string} pathname - 정규화된 요청 경로
 * @param {string} clientIp - 클라이언트 IP 주소
 * @param {string} userAgent - 요청 User-Agent 헤더
 * @param {Object} context - storageAuthGuard에서 검증된 인증 컨텍스트
 * @returns {Promise<boolean>} 라우트 처리 여부
 */
export async function handleStorageSystemDataRoute(req, res, pathname, clientIp, userAgent, context) {
  const {
    env,
    targetUserFolder,
    userQuotaBytes,
    userMaxDevices,
    authenticatedUserMemo
  } = context;

  // 4. 크래시 리포트 수신 (거버넌스 가드: ENABLE_CRASH_REPORTS=false 시 안전 차단)
  if (req.method === 'POST' && pathname.startsWith('/api/storage/crash-reports/')) {
    if (env.ENABLE_CRASH_REPORTS === 'false') {
      sendJsonResponse(req, res, 403, { error: 'CRASH_REPORTS_DISABLED: 크래시 리포트 수신이 비활성화되어 있습니다.' });
      return true;
    }

    const fileName = decodeURIComponent(pathname.replace('/api/storage/crash-reports/', ''));
    const safeCrashName = sanitizeFileName(fileName);
    const existingCrashPath = (targetUserFolder && safeCrashName)
      ? path.join(resolveStorageContext(targetUserFolder).crashReportsDir, safeCrashName)
      : null;

    const contentLength = Number(req.headers['content-length'] || 0);
    if (targetUserFolder && contentLength > 0) {
      const preQuotaCheck = storageService.checkUserStorageQuota(targetUserFolder, contentLength, userQuotaBytes, {
        existingFilePath: existingCrashPath
      });
      if (!preQuotaCheck.allowed) {
        auditLogger.recordAccessLog({
          ip: clientIp,
          userAgent,
          action: '용량 초과 크래시 리포트 차단',
          target: `${fileName} (${targetUserFolder})`,
          status: 413,
          user: authenticatedUserMemo
        });
        sendJsonResponse(req, res, 413, { error: 'STORAGE_QUOTA_EXCEEDED: 저장 용량을 초과했습니다.' });
        return true;
      }
    }

    try {
      const buffer = await readRequestBodyBuffer(req, 5 * 1024 * 1024);
      const reportData = JSON.parse(buffer.toString('utf-8'));

      const writeResult = await withUserStorageLock(targetUserFolder, () => {
        if (targetUserFolder) {
          const quotaCheck = storageService.checkUserStorageQuota(targetUserFolder, buffer.length, userQuotaBytes, {
            existingFilePath: existingCrashPath
          });
          if (!quotaCheck.allowed) {
            return { quotaExceeded: true };
          }
        }

        storageService.saveCrashReport(fileName, reportData, targetUserFolder);
        return { quotaExceeded: false };
      });

      if (writeResult.quotaExceeded) {
        auditLogger.recordAccessLog({
          ip: clientIp,
          userAgent,
          action: '용량 초과 크래시 리포트 차단 (실측)',
          target: `${fileName} (${targetUserFolder})`,
          status: 413,
          user: authenticatedUserMemo
        });
        sendJsonResponse(req, res, 413, { error: 'STORAGE_QUOTA_EXCEEDED: 저장 용량을 초과했습니다.' });
        return true;
      }

      auditLogger.recordAccessLog({
        ip: clientIp,
        userAgent,
        action: '크래시 리포트 수신',
        target: `${fileName} (${targetUserFolder || 'root'})`,
        status: 200,
        user: authenticatedUserMemo
      });
      sendJsonResponse(req, res, 200, { ok: true, fileName, status: 'saved' });
      return true;
    } catch (err) {
      auditLogger.recordAccessLog({
        ip: clientIp,
        userAgent,
        action: '크래시 리포트 저장 실패',
        target: fileName,
        status: 500,
        user: authenticatedUserMemo
      });
      sendJsonResponse(req, res, 500, { error: err.message });
      return true;
    }
  }

  // 5. 등록된 기기 목록 조회 (GET /api/storage/devices)
  if (req.method === 'GET' && pathname === '/api/storage/devices') {
    const devices = targetUserFolder ? apiKeyManager.getUserDevices(targetUserFolder) : [];
    sendJsonResponse(req, res, 200, {
      ok: true,
      maxDevices: userMaxDevices,
      totalDevices: devices.length,
      devices
    });
    return true;
  }

  // 6. 안 쓰는 기기 슬롯 삭제 및 반환 (DELETE /api/storage/devices/:deviceId)
  if (req.method === 'DELETE' && pathname.startsWith('/api/storage/devices/')) {
    const targetDeviceId = decodeURIComponent(pathname.replace('/api/storage/devices/', ''));
    if (!targetUserFolder) {
      sendJsonResponse(req, res, 400, { error: '루트 관리자 계정은 기기 관리가 지원되지 않습니다.' });
      return true;
    }

    const deleteResult = apiKeyManager.deleteDevice(targetUserFolder, targetDeviceId);
    if (!deleteResult.success) {
      sendJsonResponse(req, res, 400, { error: deleteResult.error || '기기 삭제에 실패했습니다.' });
      return true;
    }

    auditLogger.recordAccessLog({
      ip: clientIp,
      userAgent,
      action: '📱 기기 슬롯 반환(삭제)',
      target: targetDeviceId,
      status: 200,
      user: authenticatedUserMemo
    });

    sendJsonResponse(req, res, 200, { ok: true, message: '기기가 성공적으로 삭제되었습니다.', deviceId: targetDeviceId });
    return true;
  }

  // 15. 시스템 및 동기화 설정 파일 관리 (/api/storage/settings/:fileName)
  if (pathname.startsWith('/api/storage/settings/')) {
    const fileName = decodeURIComponent(pathname.replace('/api/storage/settings/', ''));
    if (!fileName || !fileName.trim()) {
      sendJsonResponse(req, res, 400, { error: '유효하지 않은 설정 파일명입니다.' });
      return true;
    }

    if (req.method === 'POST') {
      const safeSettingsName = sanitizeFileName(fileName);
      const existingSettingsPath = (targetUserFolder && safeSettingsName)
        ? path.join(resolveStorageContext(targetUserFolder).settingsDir, safeSettingsName)
        : null;

      const contentLength = Number(req.headers['content-length'] || 0);
      const isPreTombstoneAllow = safeSettingsName === 'deleted-books.json' && contentLength <= 512 * 1024;
      if (targetUserFolder && contentLength > 0 && !isPreTombstoneAllow) {
        const preQuotaCheck = storageService.checkUserStorageQuota(targetUserFolder, contentLength, userQuotaBytes, {
          existingFilePath: existingSettingsPath
        });
        if (!preQuotaCheck.allowed) {
          auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '용량 초과 설정 동기화 차단', target: `${fileName} (${targetUserFolder})`, status: 413, user: authenticatedUserMemo });
          sendJsonResponse(req, res, 413, { error: 'STORAGE_QUOTA_EXCEEDED: 저장 용량을 초과했습니다.' });
          return true;
        }
      }

      try {
        const buffer = await readRequestBodyBuffer(req, 5 * 1024 * 1024);
        const data = JSON.parse(buffer.toString('utf-8'));

        const writeResult = await withUserStorageLock(targetUserFolder, () => {
          if (targetUserFolder) {
            const isTombstoneAllow = safeSettingsName === 'deleted-books.json' && buffer.length <= 512 * 1024;
            const quotaCheck = storageService.checkUserStorageQuota(targetUserFolder, buffer.length, userQuotaBytes, {
              existingFilePath: existingSettingsPath
            });
            if (!quotaCheck.allowed && !isTombstoneAllow) {
              return { quotaExceeded: true };
            }
          }

          storageService.saveSettingsFile(fileName, data, targetUserFolder);
          return { quotaExceeded: false };
        });

        if (writeResult.quotaExceeded) {
          auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '용량 초과 설정 동기화 차단 (실측)', target: `${fileName} (${targetUserFolder})`, status: 413, user: authenticatedUserMemo });
          sendJsonResponse(req, res, 413, { error: 'STORAGE_QUOTA_EXCEEDED: 저장 용량을 초과했습니다.' });
          return true;
        }

        auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '⚙️ 시스템 데이터 동기화', target: `${fileName} (${targetUserFolder || 'root'})`, status: 200, user: authenticatedUserMemo });
        sendJsonResponse(req, res, 200, { ok: true, fileName });
        return true;
      } catch (err) {
        auditLogger.recordAccessLog({ ip: clientIp, userAgent, action: '시스템 동기화 실패', target: fileName, status: 500, user: authenticatedUserMemo });
        sendJsonResponse(req, res, 500, { error: err.message });
        return true;
      }
    }

    if (req.method === 'GET') {
      const data = storageService.getSettingsFile(fileName, targetUserFolder);
      if (!data) {
        sendJsonResponse(req, res, 404, { error: '설정 파일을 찾을 수 없습니다.' });
        return true;
      }
      sendJsonResponse(req, res, 200, data);
      return true;
    }

    if (req.method === 'DELETE') {
      const deleted = await withUserStorageLock(targetUserFolder, () =>
        storageService.deleteSettingsFile(fileName, targetUserFolder)
      );
      auditLogger.recordAccessLog({
        ip: clientIp,
        userAgent,
        action: '🗑️ 시스템 설정 파일 삭제',
        target: `${fileName} (${targetUserFolder || 'root'})`,
        status: 200,
        user: authenticatedUserMemo
      });
      sendJsonResponse(req, res, 200, { ok: true, fileName, deleted });
      return true;
    }
  }

  return false;
}