/**
 * @file src/observability/alertDispatcher.js
 * @description Discord 웹훅 알림 전송 및 단일 쿨다운·반복 임계치(SSOT) 전담 구독자 모듈
 * - 🔔 [단일 쿨다운 SSOT] 기존 auditLogger(repeatAlertMap)와 systemMonitor(errorAlertHistory)에 분산되어 있던 임계치·쿨다운 상태 통합 관리
 * - 📦 [1KB 페이로드 분기] 1KB 이하 본문 Embed codeblock / 1KB 초과 시 .json 파일 첨부 발송
 * - 📡 [eventBus 구독 격리] audit.access(400+), system.resource.threshold, system.daily.digest 이벤트 구독 및 비동기 네트워크 오류 격리
 */

import { readEnvFile } from '../envManager.js';
import { eventBus } from '../core/eventBus.js';

const RESOURCE_ALERT_COOLDOWN_MS = 30 * 60 * 1000; // 30분
const ERROR_ALERT_COOLDOWN_MS = 5 * 60 * 1000;      // 동일 에러 5분

const repeatAlertMap = new Map();
const errorAlertHistory = new Map();
let lastResourceAlertTime = 0;

let unsubscribeAudit = null;
let unsubscribeResource = null;
let unsubscribeDigest = null;

/**
 * ⏱️ 지정된 시간 창 내에 동일 이벤트가 최소 횟수(minCount) 이상 반복되었는지 판별합니다.
 * @param {string} alertKey - 반복 카운트 식별 키
 * @param {number} windowMs - 집계 시간 창(ms)
 * @param {number} minCount - 알림 발송 최소 누적 횟수
 * @returns {boolean} Discord 알림 발송 임계치 도달 여부
 */
export function checkRepeatAlertThreshold(alertKey, windowMs, minCount) {
  const threshold = Number(minCount) || 1;
  if (threshold <= 1) return true;

  const now = Date.now();
  const safeWindowMs = Math.max(1000, Number(windowMs) || 60000);

  if (repeatAlertMap.size > 200) {
    for (const [k, v] of repeatAlertMap.entries()) {
      if (now > v.expiresAt) {
        repeatAlertMap.delete(k);
      }
    }
  }

  let record = repeatAlertMap.get(alertKey);
  if (!record || now > record.expiresAt) {
    record = { count: 1, expiresAt: now + safeWindowMs };
  } else {
    record.count += 1;
  }

  repeatAlertMap.set(alertKey, record);
  return record.count >= threshold;
}

/**
 * 상태 코드·액션과 DISCORD_ALERT_TYPES 설정이 일치하는지 판별합니다.
 * @param {number} statusCode - HTTP 상태 코드
 * @param {string} sanitizedAction - 마스킹된 동작 라벨
 * @param {string[]} alertTypes - 활성화된 알림 필터 배열
 * @returns {boolean} 알림 발송 대상 여부
 */
export function shouldAlertForStatus(statusCode, sanitizedAction, alertTypes) {
  if (!Array.isArray(alertTypes) || alertTypes.length === 0) return false;
  if (statusCode >= 500 && alertTypes.includes('500')) return true;
  if (statusCode === 401 && alertTypes.includes('401')) return true;
  if (statusCode === 403 && alertTypes.includes('403')) return true;
  if (statusCode === 429 && alertTypes.includes('429')) return true;
  if (
    (statusCode === 405 || statusCode === 400 || sanitizedAction.includes('차단') || sanitizedAction.includes('침입')) &&
    alertTypes.includes('ATTACK')
  ) {
    return true;
  }
  return false;
}

/**
 * 📦 Discord Incoming Webhook 비동기 발송 헬퍼 (1KB 분기 파일 첨부 및 Fail-Safe 탑재)
 * @param {string} webhookUrl - 디스코드 웹훅 주소
 * @param {Object} embedPayload - 디스코드 임베드 카드 객체
 * @param {string|null} [fileContent=null] - 1KB 초과 시 첨부할 JSON 텍스트
 * @param {string} [fileName='error_log.json'] - 첨부 파일명
 * @returns {Promise<boolean>} 발송 성공 여부
 */
export async function postToDiscord(webhookUrl, embedPayload, fileContent = null, fileName = 'error_log.json') {
  if (!webhookUrl || typeof webhookUrl !== 'string' || !webhookUrl.startsWith('https://discord.com/api/webhooks/')) {
    return false;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 6000);

  try {
    let res;
    if (fileContent && typeof fileContent === 'string') {
      const form = new FormData();
      form.append('payload_json', JSON.stringify(embedPayload));
      const blob = new Blob([fileContent], { type: 'application/json' });
      form.append('files[0]', blob, fileName);

      res = await fetch(webhookUrl, {
        method: 'POST',
        body: form,
        signal: controller.signal
      });
    } else {
      res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(embedPayload),
        signal: controller.signal
      });
    }

    clearTimeout(timeoutId);
    return res.ok;
  } catch (err) {
    clearTimeout(timeoutId);
    console.warn(`⚠️ [AlertDispatcher:DiscordWarn] 디스코드 웹훅 전송 실패: ${err.message}`);
    return false;
  }
}

/**
 * 서버 보안 위협 및 에러 발생 시 Discord 웹훅 알림을 발송합니다. (5분 쿨다운 적용)
 * @param {Object} params - 보안 알림 파라미터
 * @param {string} [params.path='-'] - 대상 엔드포인트 또는 이벤트 라벨
 * @param {string} [params.action=''] - 동작 설명
 * @param {any} [params.error='Security Event'] - 오류·대상 상세 정보
 * @param {string} [params.user='-'] - 사용자 식별 라벨
 * @param {number} [params.status=500] - HTTP 상태 코드
 * @param {string} [params.ip='127.0.0.1'] - 클라이언트 IP
 * @param {any} [params.detailData=null] - 상세 로그 엔트리 객체
 * @param {string|null} [params.correlationId=null] - 요청 상관관계 ID
 * @returns {Promise<boolean>} 실제 발송 수행 여부
 */
export async function sendSecurityAlert({
  path = '-',
  action = '',
  error = 'Security Event',
  user = '-',
  status = 500,
  ip = '127.0.0.1',
  detailData = null,
  correlationId = null
} = {}) {
  const env = readEnvFile();
  const webhookUrl = env.DISCORD_WEBHOOK_URL;
  if (!webhookUrl) return false;

  const eventLabel = action || path || '-';
  const errorKey = `${status}:${eventLabel}:${ip}`;
  const now = Date.now();
  const lastSent = errorAlertHistory.get(errorKey) || 0;

  if (now - lastSent < ERROR_ALERT_COOLDOWN_MS) {
    return false;
  }

  errorAlertHistory.set(errorKey, now);

  for (const [key, timestamp] of errorAlertHistory.entries()) {
    if (now - timestamp > 10 * 60 * 1000) {
      errorAlertHistory.delete(key);
    }
  }

  const timeStr = new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
  const rawErrorString = typeof error === 'object' ? JSON.stringify(error, null, 2) : String(error);
  const errorByteLength = Buffer.byteLength(rawErrorString, 'utf-8');

  let color = 0xdc2626;
  let title = `🚨 [서버 오류 감지] HTTP ${status}`;

  if (status === 401) {
    color = 0xf59e0b;
    title = '🔒 [인증 실패 감지] HTTP 401 Unauthorized';
  } else if (status === 403) {
    color = 0xef4444;
    title = '⛔ [접근 권한 거부] HTTP 403 Forbidden';
  } else if (status === 429) {
    color = 0x8b5cf6;
    title = '🚦 [요청 제한 초과] HTTP 429 Too Many Requests';
  } else if (status === 405 || status === 400) {
    color = 0xec4899;
    title = `🛡️ [비정상 접근 차단] HTTP ${status}`;
  }

  const fields = [
    { name: '🎯 이벤트 / 동작', value: `\`${eventLabel}\``, inline: false },
    { name: '👤 사용자 식별', value: user || 'Unknown', inline: true },
    { name: '📡 접속 IP', value: ip || '127.0.0.1', inline: true }
  ];

  const resolvedCid = correlationId || detailData?.correlationId || null;
  if (resolvedCid) {
    fields.push({ name: '🧵 추적 ID', value: `\`${resolvedCid}\``, inline: true });
  }

  let fileContentToSend = null;
  const fileName = `incident_${Date.now()}.json`;

  if (errorByteLength <= 1024) {
    fields.push({
      name: '📋 대상 / 로그 내용 (1KB 이하 본문)',
      value: `\`\`\`json\n${rawErrorString.substring(0, 950)}\n\`\`\``,
      inline: false
    });
  } else {
    fields.push({
      name: '📁 상세 로그 파일 첨부 (1KB 초과)',
      value: `로그 크기가 \`${(errorByteLength / 1024).toFixed(1)} KB\`로 첨부 파일로 제공됩니다.`,
      inline: false
    });

    fileContentToSend = JSON.stringify(
      {
        timestamp: timeStr,
        status,
        action: eventLabel,
        correlationId: resolvedCid,
        user,
        ip,
        error: detailData || error
      },
      null,
      2
    );
  }

  const payload = {
    username: 'EPUB Server Guard',
    embeds: [
      {
        title,
        color,
        fields,
        footer: { text: `발생 시각: ${timeStr} • 동일 요청은 5분간 쿨다운됩니다.` }
      }
    ]
  };

  return await postToDiscord(webhookUrl, payload, fileContentToSend, fileName);
}

/**
 * CPU/RAM/DISK 80% 초과 자원 임계치 알림을 발송합니다. (30분 쿨다운 적용)
 * @param {{ cpu: number, ram: number, disk: number, details: { memUsedMb: string, memTotalMb: string, diskFreeGb: string, diskTotalGb: string } }} stats - 시스템 자원 통계
 * @returns {Promise<boolean>} 실제 발송 수행 여부
 */
export async function sendResourceAlert(stats) {
  const env = readEnvFile();
  const webhookUrl = env.DISCORD_WEBHOOK_URL;
  if (!webhookUrl) return false;

  const alertTypes = (env.DISCORD_ALERT_TYPES || '500,RESOURCE').split(',').map((s) => s.trim());
  if (!alertTypes.includes('RESOURCE')) return false;

  const now = Date.now();
  if (now - lastResourceAlertTime < RESOURCE_ALERT_COOLDOWN_MS) {
    return false;
  }

  lastResourceAlertTime = now;

  const timeStr = new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
  const warnings = [];
  if (stats.cpu >= 80) warnings.push(`• **CPU 사용률**: \`${stats.cpu}%\` (임계치 80% 초과)`);
  if (stats.ram >= 80) warnings.push(`• **RAM 점유율**: \`${stats.ram}%\` (${stats.details.memUsedMb}MB / ${stats.details.memTotalMb}MB)`);
  if (stats.disk >= 80) warnings.push(`• **DISK 점유율**: \`${stats.disk}%\` (여유: ${stats.details.diskFreeGb}GB / 총: ${stats.details.diskTotalGb}GB)`);

  const payload = {
    username: 'EPUB Server Guard',
    embeds: [
      {
        title: '⚠️ [서버 자원 경고] 시스템 부하 80% 임계치 도달',
        description: `서버 자원 점유율이 80%를 초과했습니다. 조치가 필요할 수 있습니다.\n\n${warnings.join('\n')}`,
        color: 0xef4444,
        fields: [
          { name: '🖥️ CPU (1분 평균)', value: `${stats.cpu}%`, inline: true },
          { name: '🧠 RAM', value: `${stats.ram}%`, inline: true },
          { name: '💾 DISK', value: `${stats.disk}%`, inline: true }
        ],
        footer: { text: `발생 시각: ${timeStr} • 다음 알림은 30분 후에 발송됩니다.` }
      }
    ]
  };

  const sent = await postToDiscord(webhookUrl, payload);
  if (sent) {
    console.warn(`🚨 [AlertDispatcher] 서버 자원 80% 초과 디스코드 알림 발송 완료 (CPU:${stats.cpu}% / RAM:${stats.ram}% / DISK:${stats.disk}%)`);
  }
  return sent;
}

/**
 * 일일 보안 정기 보고 Discord 알림을 발송합니다.
 * @param {{ dateStr: string, linesCount: number, stats: Object }} params - 일일 보고 정보
 * @returns {Promise<boolean>} 발송 성공 여부
 */
export async function sendDailyDigestAlert({ dateStr, linesCount, stats }) {
  const env = readEnvFile();
  const webhookUrl = env.DISCORD_WEBHOOK_URL;
  if (!webhookUrl || env.DISCORD_DAILY_DIGEST !== 'true') return false;

  const timeStr = new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
  const payload = {
    username: 'EPUB Server Guard',
    embeds: [
      {
        title: `📊 [보안 감사 정기 보고] ${dateStr}`,
        description: `당일 발생한 보안 위협 및 오류 로그가 집계되어 보고서를 발송합니다.\n(총 차단/오류 발생: **${linesCount}건**)`,
        color: 0x3b82f6,
        fields: [
          { name: '🛡️ 당일 차단 로그', value: `\`${linesCount}건\``, inline: true },
          { name: '🖥️ CPU 평균', value: `${stats.cpu}%`, inline: true },
          { name: '🧠 RAM 점유율', value: `${stats.ram}%`, inline: true },
          { name: '💾 DISK 여유', value: `${stats.details?.diskFreeGb || '0.0'}GB 남음`, inline: true }
        ],
        footer: { text: `보고 시각: ${timeStr} • 위협이 없는 날은 발송되지 않습니다.` }
      }
    ]
  };

  const sent = await postToDiscord(webhookUrl, payload);
  if (sent) {
    console.log(`📊 [AlertDispatcher] 일일 보안 정기보고 발송 완료 (${linesCount}건 감지)`);
  }
  return sent;
}

/**
 * 🧪 [고도화된 테스트 웹훅] 체크된 6대 항목 및 정기보고 On/Off 상태를 포함하여 테스트 전송합니다.
 * @param {string} webhookUrl - 테스트할 웹훅 URL
 * @param {Object} [options={}] - 선택된 알림 필터, 정기보고 및 현재 시스템 통계
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
export async function testDiscordWebhook(webhookUrl, { alertTypes = '500,RESOURCE', dailyDigest = false, stats = null } = {}) {
  if (!webhookUrl || !webhookUrl.startsWith('https://discord.com/api/webhooks/')) {
    return { ok: false, message: '올바른 Discord 웹훅 URL 형식이 아닙니다.' };
  }

  const timeStr = new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
  const resolvedStats = stats || { cpu: 0, ram: 0, disk: 0 };

  let typesList = [];
  if (Array.isArray(alertTypes)) {
    typesList = alertTypes.map((s) => String(s).trim());
  } else if (typeof alertTypes === 'string') {
    typesList = alertTypes.split(',').map((s) => s.trim());
  }

  const rules = [
    { key: '500', label: 'HTTP 500 서버 내부 오류' },
    { key: '401', label: 'HTTP 401 인증 실패 (키 오류)' },
    { key: '403', label: 'HTTP 403 접근 권한 거부' },
    { key: '429', label: 'HTTP 429 요청 제한 초과' },
    { key: 'ATTACK', label: '비정상 접근 및 변칙 메서드 차단' },
    { key: 'RESOURCE', label: 'CPU/RAM/DISK 80% 초과 경고' }
  ];

  const rulesFormatted = rules.map((r) => {
    const isEnabled = typesList.includes(r.key);
    return `${isEnabled ? '✅' : '❌'} **${r.label}** ${isEnabled ? '`(수신)`' : '*(제외)*'}`;
  }).join('\n');

  const isDailyDigestActive = dailyDigest === true || dailyDigest === 'true';
  const dailyDigestText = isDailyDigestActive
    ? '✅ **활성화** (당일 위협 1건 이상 감지 시에만 정기 발송)'
    : '❌ **비활성화** (정기 보고 미발송)';

  const payload = {
    username: 'EPUB Server Guard',
    embeds: [
      {
        title: '✅ [테스트 성공] Discord 관제 채널 연동 확인 완료!',
        description: '서버 모니터링 및 보안 알림이 정상 연결되었습니다.\n현재 설정된 관제 규칙 및 알림 수신 상태는 다음과 같습니다.',
        color: 0x10b981,
        fields: [
          { name: '🎯 실시간 감시 규칙 설정 현황 (6대 필터)', value: rulesFormatted, inline: false },
          { name: '📊 일일 보안 정기 보고', value: dailyDigestText, inline: false },
          {
            name: '📦 페이로드 분기 정책',
            value: '• `1KB 이하`: 디스코드 임베드 본문에 즉시 표시\n• `1KB 초과`: `error_log.json` 파일 자동 첨부 발송',
            inline: false
          },
          { name: '🖥️ CPU', value: `${resolvedStats.cpu}%`, inline: true },
          { name: '🧠 RAM', value: `${resolvedStats.ram}%`, inline: true },
          { name: '💾 DISK', value: `${resolvedStats.disk}%`, inline: true }
        ],
        footer: { text: `테스트 발송 시각: ${timeStr} • Personal EPUB Server Guard` }
      }
    ]
  };

  const success = await postToDiscord(webhookUrl, payload);
  if (success) {
    return { ok: true, message: '설정된 관제 규칙이 포함된 테스트 알림 카드가 디스코드로 정상 발송되었습니다!' };
  }
  return { ok: false, message: '웹훅 전송에 실패했습니다. URL 주소와 채널 권한을 확인해 주세요.' };
}

/**
 * eventBus의 감사·자원·일일보고 이벤트 구독을 등록합니다.
 * @returns {void}
 */
export function initAlertDispatcherSubscription() {
  if (unsubscribeAudit) unsubscribeAudit();
  if (unsubscribeResource) unsubscribeResource();
  if (unsubscribeDigest) unsubscribeDigest();

  unsubscribeAudit = eventBus.subscribe(
    'audit.access',
    (event) => {
      const entry = event?.metadata?.entry;
      if (!entry || Number(entry.status) < 400) return;

      const env = readEnvFile();
      if (!env.DISCORD_WEBHOOK_URL) return;

      const alertTypes = (env.DISCORD_ALERT_TYPES || '500,RESOURCE').split(',').map((s) => s.trim());
      if (!shouldAlertForStatus(entry.status, entry.action, alertTypes)) return;

      const alertMinCount = event?.metadata?.alertMinCount ?? 1;
      const alertWindowMs = event?.metadata?.alertWindowMs ?? 60000;
      const repeatKey = `${entry.status}:${entry.target}:${entry.ip || '127.0.0.1'}`;

      if (!checkRepeatAlertThreshold(repeatKey, alertWindowMs, alertMinCount)) {
        console.log(`ℹ️ [AuditTrace:AlertSuppressed] 단발성 이벤트 알림 보류 | key: ${repeatKey} | minCount: ${alertMinCount} | 기록은 정상 저장`);
        return;
      }

      if (alertMinCount > 1) {
        console.warn(`🚨 [AuditTrace:AlertEscalated] 반복 임계치 도달 | key: ${repeatKey} | minCount: ${alertMinCount} | Discord 알림 발송`);
      }

      sendSecurityAlert({
        path: entry.target,
        action: entry.action,
        error: entry.target,
        user: entry.user || 'Root Admin',
        status: entry.status,
        ip: entry.ip || '127.0.0.1',
        detailData: entry,
        correlationId: entry.correlationId || event.correlationId || null
      }).catch(() => {});
    },
    { name: 'alertDispatcher.audit' }
  );

  unsubscribeResource = eventBus.subscribe(
    'system.resource.threshold',
    (event) => {
      const stats = event?.metadata;
      if (!stats) return;
      sendResourceAlert(stats).catch(() => {});
    },
    { name: 'alertDispatcher.resource' }
  );

  unsubscribeDigest = eventBus.subscribe(
    'system.daily.digest',
    (event) => {
      const digest = event?.metadata;
      if (!digest) return;
      sendDailyDigestAlert(digest).catch(() => {});
    },
    { name: 'alertDispatcher.digest' }
  );
}

/**
 * 테스트 격리를 위해 알림 쿨다운·임계치 맵 상태를 초기화합니다.
 * @returns {void}
 */
export function resetAlertDispatcherState() {
  repeatAlertMap.clear();
  errorAlertHistory.clear();
  lastResourceAlertTime = 0;
}

// 기본 구독 활성화
initAlertDispatcherSubscription();

export const alertDispatcher = {
  checkRepeatAlertThreshold,
  shouldAlertForStatus,
  postToDiscord,
  sendSecurityAlert,
  sendResourceAlert,
  sendDailyDigestAlert,
  testDiscordWebhook,
  initAlertDispatcherSubscription,
  resetAlertDispatcherState
};