'use strict';

// 自动备份调度（4c 备份重构：单一备份目录，无 offsite 双备份）
// 策略由 config.backupMode 决定：
//   visit  —— 每次进入网页时（前端打开页面后触发，节流 60s）
//   hourly —— 每整点自动一次
//   daily  —— 每天自动一次
//   manual —— 仅手动「立即备份」，不做任何定时/页面自动备份
// 保留份数由 config.backupKeep 控制（全部备份文件合并保留最近 keep 份，见 backup.prune）。

const backup = require('../lib/backup.js');
const config = require('../config.js');

const AUTO_INTERVAL_MS = 60 * 1000;   // visit 节流
const HOUR_MS = 3600 * 1000;

let lastAutoAt = 0;      // 本次进程内最近一次自动备份时间（visit 节流基准）
let lastSchedKey = '';   // 定时触发的去重键（hourly/daily）

const auto = () => {
  const c = config.load();
  const a = c.backupAuto || {};
  return { visit: !!a.visit, hourly: !!a.hourly, daily: !!a.daily, keep: Number(c.backupKeep) || 10 };
};

/** 真正执行自动备份（失败静默降级，不阻塞业务）；成功返回文件名，失败返回 null */
async function runAuto(app, label) {
  try {
    const r = await backup.createBackup(app.db, { label });
    lastAutoAt = Date.now();
    app.log.info(`自动备份完成: ${r.filename}`);
    return r.filename;
  } catch (e) {
    app.log.warn(`自动备份失败(已忽略): ${e.message}`);
    return null;
  }
}

const routes = async (app) => {
  // 页面进入/写入后由前端无感触发（勾选了「每次进入网页时」才生效）
  app.post('/api/backups/auto', async () => {
    const a = auto();
    if (!a.visit) return { ok: true, skipped: true };
    const now = Date.now();
    if (now - lastAutoAt < AUTO_INTERVAL_MS) return { ok: true, skipped: true };
    const filename = await runAuto(app, 'auto');
    return filename ? { ok: true, filename } : { ok: true, skipped: true };
  });

  // 备份设置读写
  app.get('/api/settings/backup-config', async () => {
    const c = config.load();
    const a = c.backupAuto || {};
    return { auto: { visit: !!a.visit, hourly: !!a.hourly, daily: !!a.daily }, keep: Number(c.backupKeep) || 10 };
  });
  app.put('/api/settings/backup-config', async (req, reply) => {
    const b = req.body || {};
    const src = b.auto || {};
    const autoCfg = { visit: !!src.visit, hourly: !!src.hourly, daily: !!src.daily };
    const keep = Math.max(1, Math.min(120, Number(b.keep) || 10));
    config.save({ backupAuto: autoCfg, backupKeep: keep });
    return { ok: true, auto: autoCfg, keep };
  });
};

/** 启动定时调度（app 启动时调用）。勾选了按时/按天才跑定时，visit 由前端触发 */
function startScheduler(app) {
  const tick = async () => {
    const a = auto();
    if (!a.hourly && !a.daily) return;
    const now = new Date();
    let key = '';
    if (a.daily) key = 'daily-' + `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    if (a.hourly) key = (key ? key + '|' : '') + 'hourly-' + `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}-${now.getHours()}`;
    if (key && lastSchedKey === key) return;
    await runAuto(app, 'backup');
    lastSchedKey = key;
  };
  tick();
  setInterval(tick, 60 * 60 * 1000);
}

module.exports = { routes, startScheduler };