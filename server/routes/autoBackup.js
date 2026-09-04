'use strict';

// 自动备份（打开网页 / 内容修改后由前端无感触发，实现"改了就兜底"）
// - 节流：距上次自动备份 < AUTO_INTERVAL_MS 则跳过，避免连点/连续保存刷屏写盘
// - 误报不阻塞业务：备份失败（空间不足/IO）静默降级，不影响正在进行的操作
// - 文件以 label='auto' 命名，与手动 'backup' 各自保留最近 10 份，互不挤占

const backup = require('../lib/backup.js');

const AUTO_INTERVAL_MS = 60 * 1000;
let lastAutoAt = 0;

const routes = async (app) => {
  app.post('/api/backups/auto', async () => {
    const now = Date.now();
    if (now - lastAutoAt < AUTO_INTERVAL_MS) {
      return { ok: true, skipped: true };
    }
    lastAutoAt = now;
    try {
      const r = await backup.createBackup(app.db, { label: 'auto' });
      app.log.info(`自动备份完成: ${r.filename}`);
      return { ok: true, filename: r.filename };
    } catch (e) {
      app.log.warn(`自动备份失败(已忽略): ${e.message}`);
      return { ok: true, skipped: true, error: e.message };
    }
  });
};

module.exports = { routes };