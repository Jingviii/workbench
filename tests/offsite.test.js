'use strict';

// 备用备份（offsiteBackup）：每晚 0 点把完整备份写入附件根目录下 backups 子目录，与主备份双份
// 覆盖：无附件目录跳过 / 有附件目录写入 offsite 业务备份 / 主备份目录不受影响 / createBackup destDir+keep

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const backup = require('../server/lib/backup.js');
const offsite = require('../server/lib/offsiteBackup.js');
const { buildApp } = require('../server/index.js');

const PWD = 'test-pass-123';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-offsite-'));
  config.setDataDir(dir);
  dbm.close();
  return dir;
}

async function setup() {
  fresh();
  const app = buildApp();
  await app.ready();
  await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { password: PWD } });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PWD } });
  const sc = login.headers['set-cookie'];
  const cookie = (Array.isArray(sc) ? sc[0] : sc).split(';')[0];
  return { app, cookie };
}

test('无附件目录时备用备份跳过（不执行）', async () => {
  const { app } = await setup();
  // 默认附件根 = dataDir/files，且此处未创建 → 应跳过
  const r = await offsite.runOnce(app);
  assert.strictEqual(r.skipped, true, '附件目录不存在时应跳过');
  const dir = offsite.destDir();
  assert.strictEqual(fs.existsSync(dir), false, '不应在附件目录写入任何备份');
});

test('有附件目录：写入 offsite 业务备份，主备份目录不受影响', async () => {
  const { app } = await setup();
  const root = path.join(config.dataDir(), 'files');
  fs.mkdirSync(root, { recursive: true });   // 模拟附件目录存在
  const mainBefore = fs.existsSync(backup.backupsDir())
    ? fs.readdirSync(backup.backupsDir()).length : 0;

  const r = await offsite.runOnce(app);
  assert.strictEqual(r.skipped, undefined);
  assert.ok(r.ok && r.filename, '应生成备用备份文件');
  assert.ok(String(r.filename).startsWith('offsite-'), '备用备份应为 offsite- 开头');

  const dest = offsite.destDir();
  assert.ok(fs.existsSync(dest), '附件目录下应出现 backups 子目录');
  assert.ok(fs.existsSync(path.join(dest, r.filename)), '备用备份应落在附件目录/backups 下');

  // 主备份目录不产生 offsite 文件（互不影响）
  const mainAfter = backup.backupsDir() && fs.existsSync(backup.backupsDir())
    ? fs.readdirSync(backup.backupsDir()).filter((f) => f.startsWith('offsite-')).length : 0;
  assert.strictEqual(mainAfter, 0, '主备份目录不应混入备用备份');

  // 同一天再触发应跳过（防重复）
  const again = await offsite.runOnce(app);
  assert.strictEqual(again.skipped, true, '当天已执行应跳过');
  assert.ok(mainBefore >= 0);
});

test('createBackup 支持 destDir/keep：备用仅保留最近 keep 份', async () => {
  const { app } = await setup();
  const outDir = path.join(os.tmpdir(), 'zj-offsite-keep-' + Date.now());
  for (let i = 0; i < 5; i++) {
    await backup.createBackup(app.db, { label: 'offsite', destDir: outDir, keep: 3 });
  }
  const files = fs.readdirSync(outDir).filter((f) => f.endsWith('.zip'));
  assert.strictEqual(files.length, 3, '应只保留最近 3 份');
  fs.rmSync(outDir, { recursive: true, force: true });
});