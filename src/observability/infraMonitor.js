/**
 * @file src/observability/infraMonitor.js
 * @description 서버 하드웨어 자원(CPU 1분 이동평균, RAM, DISK) 계측 및 임계치·일일보고 이벤트 발행 전담 모듈
 * - 🖥️ [크로스 플랫폼 CPU 1분 이동평균] 10초 주기 틱 샘플링 연산 및 stopMonitoring() 완전 정리 지원
 * - 💾 [격리/안전 디스크 연산] fsUtils.getDataDir() 기반 statfsSync 점유율 산출
 * - 📡 [eventBus 발행 분리] 자원 80% 초과 및 일일 다이제스트 조건 충족 시 eventBus 이벤트 발행으로 Discord 전송과 결합 분리
 */

import os from 'os';
import fs from 'fs';
import path from 'path';
import { readEnvFile } from '../envManager.js';
import { getDataDir, resolveDataPath, ROOT_DIR } from '../core/fsUtils.js';
import { getKstDateParts } from '../core/timeUtils.js';
import { eventBus } from '../core/eventBus.js';

let lastCpuMeasure = null;
const cpuUsageBuffer = [];
let currentCpuPercent = 0;
let lastDailyDigestDate = '';

let sampleIntervalId = null;
let monitorIntervalId = null;
let dailyDigestIntervalId = null;

/**
 * 전체 CPU 코어의 유휴(idle) 시간 및 총(total) 틱 시간 합산
 * @returns {{ idle: number, total: number }}
 */
function getCpuTicks() {
  const cpus = os.cpus();
  let totalIdle = 0;
  let totalTick = 0;

  for (const core of cpus) {
    for (const type in core.times) {
      totalTick += core.times[type];
    }
    totalIdle += core.times.idle;
  }

  return { idle: totalIdle, total: totalTick };
}

/**
 * 10초 주기로 CPU 틱 차이를 계산하여 1분 이동 평균 버퍼 갱신
 * @returns {void}
 */
function sampleCpuTick() {
  const current = getCpuTicks();

  if (lastCpuMeasure) {
    const idleDelta = current.idle - lastCpuMeasure.idle;
    const totalDelta = current.total - lastCpuMeasure.total;

    if (totalDelta > 0) {
      const usage = Math.max(0, Math.min(100, Math.round((1 - idleDelta / totalDelta) * 100)));
      cpuUsageBuffer.push(usage);
      if (cpuUsageBuffer.length > 6) {
        cpuUsageBuffer.shift();
      }
      const sum = cpuUsageBuffer.reduce((acc, cur) => acc + cur, 0);
      currentCpuPercent = Math.round(sum / cpuUsageBuffer.length);
    }
  }

  lastCpuMeasure = current;
}

/**
 * 디스크 사용량(%) 산출 (Node.js 18.15+ statfsSync 사용, 미지원 시 0 반환)
 * @returns {{ percent: number, totalGb: string, freeGb: string }}
 */
function getDiskMetrics() {
  try {
    if (typeof fs.statfsSync === 'function') {
      const dataDir = getDataDir();
      const targetPath = fs.existsSync(dataDir) ? dataDir : ROOT_DIR;
      const stats = fs.statfsSync(targetPath);
      const totalBytes = stats.bsize * stats.blocks;
      const freeBytes = stats.bsize * stats.bfree;
      const usedBytes = totalBytes - freeBytes;

      const percent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0;
      return {
        percent: Math.max(0, Math.min(100, percent)),
        totalGb: (totalBytes / (1024 ** 3)).toFixed(1),
        freeGb: (freeBytes / (1024 ** 3)).toFixed(1)
      };
    }
  } catch (_) {}

  return { percent: 0, totalGb: '0.0', freeGb: '0.0' };
}

/**
 * RAM 사용량(%) 산출
 * @returns {{ percent: number, usedMb: string, totalMb: string }}
 */
function getMemoryMetrics() {
  const total = os.totalmem();
  const free = os.freemem();
  const used = total - free;

  const percent = total > 0 ? Math.round((used / total) * 100) : 0;
  return {
    percent: Math.max(0, Math.min(100, percent)),
    usedMb: (used / (1024 * 1024)).toFixed(0),
    totalMb: (total / (1024 * 1024)).toFixed(0)
  };
}

export const infraMonitor = {
  /**
   * 백그라운드 틱 수집, 30초 임계치 감시 및 1시간 일일 다이제스트 타이머를 가동합니다.
   * @returns {void}
   */
  startMonitoring() {
    if (sampleIntervalId) return;

    sampleCpuTick();

    sampleIntervalId = setInterval(() => {
      sampleCpuTick();
    }, 10 * 1000);

    monitorIntervalId = setInterval(() => {
      this.checkAndTriggerResourceAlert();
    }, 30 * 1000);

    dailyDigestIntervalId = setInterval(() => {
      this.checkAndSendDailyDigest();
    }, 60 * 60 * 1000);

    if (sampleIntervalId.unref) sampleIntervalId.unref();
    if (monitorIntervalId.unref) monitorIntervalId.unref();
    if (dailyDigestIntervalId.unref) dailyDigestIntervalId.unref();

    console.log('📊 [SystemMonitor] 시스템 자원 감시 및 디스코드 관제 엔진이 가동되었습니다.');
  },

  /**
   * 가동 중인 백그라운드 감시 타이머를 모두 정리합니다.
   * @returns {void}
   */
  stopMonitoring() {
    if (sampleIntervalId) {
      clearInterval(sampleIntervalId);
      sampleIntervalId = null;
    }
    if (monitorIntervalId) {
      clearInterval(monitorIntervalId);
      monitorIntervalId = null;
    }
    if (dailyDigestIntervalId) {
      clearInterval(dailyDigestIntervalId);
      dailyDigestIntervalId = null;
    }
  },

  /**
   * 관리자 대시보드 가로 게이지 바용 실시간 메트릭을 반환합니다. (KST 시각)
   * @returns {{ cpu: number, ram: number, disk: number, details: { memUsedMb: string, memTotalMb: string, diskTotalGb: string, diskFreeGb: string }, lastCheckedAt: string }}
   */
  getSystemStats() {
    const mem = getMemoryMetrics();
    const disk = getDiskMetrics();
    const { timeStr } = getKstDateParts();

    return {
      cpu: currentCpuPercent,
      ram: mem.percent,
      disk: disk.percent,
      details: {
        memUsedMb: mem.usedMb,
        memTotalMb: mem.totalMb,
        diskTotalGb: disk.totalGb,
        diskFreeGb: disk.freeGb
      },
      lastCheckedAt: timeStr
    };
  },

  /**
   * 자원(CPU, RAM, DISK) 80% 초과 여부 감시 후 eventBus에 임계치 초과 이벤트를 발행합니다.
   * @returns {Promise<boolean>} 임계치 초과 감지 여부
   */
  async checkAndTriggerResourceAlert() {
    const env = readEnvFile();
    if (!env.DISCORD_WEBHOOK_URL) return false;

    const alertTypes = (env.DISCORD_ALERT_TYPES || '500,RESOURCE').split(',').map((s) => s.trim());
    if (!alertTypes.includes('RESOURCE')) return false;

    const stats = this.getSystemStats();
    const isOverloaded = stats.cpu >= 80 || stats.ram >= 80 || stats.disk >= 80;
    if (!isOverloaded) return false;

    eventBus.publish({
      eventType: 'system.resource.threshold',
      source: 'infra',
      severity: 'high',
      metadata: stats
    });
    return true;
  },

  /**
   * 📅 KST 당일 감사 로그가 1건 이상 존재할 때만 일일 보안 정기 보고 이벤트를 발행합니다.
   * @returns {Promise<boolean>} 보고 이벤트 발행 여부
   */
  async checkAndSendDailyDigest() {
    const env = readEnvFile();
    if (!env.DISCORD_WEBHOOK_URL || env.DISCORD_DAILY_DIGEST !== 'true') return false;

    const { year, month, day, dateStr } = getKstDateParts();
    if (lastDailyDigestDate === dateStr) return false;

    const dailyLogPath = path.join(resolveDataPath('logs'), year, month, day, `audit-${dateStr}.jsonl`);
    if (!fs.existsSync(dailyLogPath)) return false;

    let linesCount = 0;
    try {
      const content = fs.readFileSync(dailyLogPath, 'utf-8');
      linesCount = content.trim().split('\n').filter(Boolean).length;
    } catch (_) {
      return false;
    }

    if (linesCount === 0) return false;

    lastDailyDigestDate = dateStr;
    const stats = this.getSystemStats();

    eventBus.publish({
      eventType: 'system.daily.digest',
      source: 'infra',
      severity: 'info',
      metadata: {
        dateStr,
        linesCount,
        stats
      }
    });
    return true;
  }
};