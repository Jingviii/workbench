'use strict';

// 备用备份（异地双本地策略的第二份）
// 默认每天 00:00 自动把一份完整备份写入「附件根目录」下的 backups 子目录，
// 与数据目录下主备份（data/backups）形成双备份（两个卷各一份）。
// - 附件根目录不存在（独立 /files 卷未挂载）则跳过本次，不执行（用户要求）
// - 同一天只执行一次（防重启/时钟跳变重复跑）
// - 失败静默降级，不影响服务；占用的是附件所在卷，故备份保留较少（3 份），避免撑爆

const fs = require('node:fs');
const path = require('node:path');
const backup = require('./backup.js');
const filesLib = require('./files.js');

const KEEP = 10;             // 备用备份同标签保留份数
const LABEL = 'offsite';     // 与主备份(auto/backup/before-restore)区分

let timer = null;
let started = false;
let lastDay = null;

function dateKey(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 备用备份写入目录：附件根目录/backups */
function destDir() {
  return path.join(filesLib.configuredRoot(), 'backups');
}

/**
 * 执行一次备用备份。
 * - 附件根目录不存在 → { skipped:true }（用户要求：没有 file 目录就不执行）
 * - 当天已执行 → { skipped:true }
 */
async function runOnce(app) {
  const root = filesLib.configuredRoot();
  try {
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      app.log.info('备用备份跳过：附件目录不存在');
      return { skipped: true };
    }
  } catch {
    app.log.info('备用备份跳过：附件目录不可访问');
    return { skipped: true };
  }

  const todayKey = dateKey(new Date());
  if (todayKey === lastDay) {
    app.log.info('备用备份跳过：今天已执行过');
    return { skipped: true };
  }

  try {
    const r = await backup.createBackup(app.db, { label: LABEL, destDir: destDir(), keep: KEEP });
    lastDay = todayKey;
    app.log.info(`备用备份完成: ${r.filename}`);
    return { ok: true, filename: r.filename };
  } catch (e) {
    app.log.warn(`备用备份失败(已忽略): ${e.message}`);
    return { ok: false, error: e.message };
  }
}

function msUntilNextMidnight() {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
  return next.getTime() - now.getTime();
}

function schedule(app) {
  timer = setTimeout(async () => {
    await runOnce(app);
    schedule(app);
  }, msUntilNextMidnight());
  if (timer.unref) timer.unref();
}

/** 启动每日定时（幂等）。仅在正式启动时调用；测试不调用以免泄漏定时器 */
function start(app) {
  if (started) return;
  started = true;
  schedule(app);
  app.log.info('备用备份定时器已启动：每天 00:00 执行');
}

function stop() {
  if (timer) clearTimeout(timer);
  timer = null;
  started = false;
  lastDay = null;
}

module.exports = { start, stop, runOnce, destDir, LABEL, KEEP };