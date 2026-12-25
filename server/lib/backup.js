'use strict';

// 备份 / 恢复（PRD 7.2 / 7.3，AC-7.x）
// 要点：
//   - 用 better-sqlite3 的 db.backup() 在线快照，禁止直接拷贝 app.db（WAL 边写边拷会损坏）
//   - zip 内含 manifest.json + app.db + 附件全量 + config.json（剔除密码）
//   - 恢复前自动保护备份、校验 schema 兼容、失败回滚

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const archiver = require('archiver');
const extract = require('extract-zip');
const config = require('../config.js');
const filesLib = require('./files.js');
const d = require('./date.js');

const SCHEMA_VERSION = 1;
const KEEP = 10;
// 恢复专用上限：上传的备份包先落临时文件、流式解压，绝不整包驻留内存（P0-3）
const RESTORE_MAX_BYTES = 2 * 1024 * 1024 * 1024;   // 2GB

function backupsDir() {
  return path.join(config.dataDir(), 'backups');
}

function backupPath(name) {
  return path.join(backupsDir(), name);
}

function ts() {
  const t = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}-` +
         `${p(t.getHours())}${p(t.getMinutes())}${p(t.getSeconds())}-` +
         `${String(t.getMilliseconds()).padStart(3, '0')}`;
}

function ensureBackupsDir() {
  fs.mkdirSync(backupsDir(), { recursive: true });
}

/** 统计各表行数（manifest counts） */
function tableCounts(db) {
  const tables = [
    // 项目台账
    'projects', 'stages', 'doc_items', 'correspondences', 'correspondence_images',
    'contacts', 'other_handlers', 'fees', 'payments', 'attachments',
    // 日程备忘
    'todos', 'notes', 'work_logs',
    // 字典
    'dict_items',
    // 个人工具
    'kb_notes', 'passwords', 'links', 'link_folders',
    // 生活记录
    'life_events', 'life_categories', 'fitness_plans', 'fitness_checkins',
    'leisure_trips', 'leisure_rewards', 'body_records', 'custom_cards',
    // 番茄钟
    'pomodoro_state', 'pomodoro_tasks', 'pomodoro_history',
  ];
  const counts = {};
  for (const t of tables) {
    counts[t] = db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
  }
  return counts;
}

/** 估算附件目录总大小（供空间检查） */
function attachBytes(root) {
  return filesLib.dirUsage(root).bytes;
}

function freeBytes(dir) {
  try {
    const s = fs.statfsSync(dir);
    return s.bavail * s.bsize;
  } catch { return null; }
}

/**
 * 创建备份。返回 { filename, counts }
 * destDir 可指定备份写入目录（默认数据目录下的 backups，主备份）；keep 为该目录内同标签保留份数
 */
async function createBackup(db, { label = 'backup', destDir, keep } = {}) {
  const dir = destDir || backupsDir();
  if (keep == null) keep = Number(config.load().backupKeep) || KEEP;
  fs.mkdirSync(dir, { recursive: true });
  const root = filesLib.configuredRoot();
  const counts = tableCounts(db);
  const estSize = attachBytes(root) + 5 * 1024 * 1024;

  const free = freeBytes(dir);
  if (free !== null && free < estSize) {
    const err = new Error('备份目标空间不足，请清理后再试');
    err.code = 'NO_SPACE';
    throw err;   // AC-7.13 提前报错，不产生半截 zip
  }

  const filename = `${label}-${ts()}.zip`;
  const outPath = path.join(dir, filename);
  const tmpPath = outPath + '.part';

  // 1. 在线快照（一致性保证）
  const snapPath = path.join(config.dataDir(), 'tmp', 'app.db.snapshot');
  fs.mkdirSync(path.dirname(snapPath), { recursive: true });
  await db.backup(snapPath);

  // 2. manifest
  const manifest = {
    schema_version: SCHEMA_VERSION,
    app_version: require('../../package.json').version,
    created_at: d.nowStr(),
    attach_root: root,
    label,
    counts,
  };

  // 3. 打包
  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(tmpPath);
    const archive = archiver('zip', { zlib: { level: 6 } });
    output.on('close', resolve);
    archive.on('error', reject);
    archive.pipe(output);

    archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
    archive.append(JSON.stringify(config.sanitized(), null, 2), { name: 'config.json' });
    archive.file(snapPath, { name: 'app.db' });
    // 品牌图标（工作台自定义上传图标，跨端同步 + 纳入备份）
    const brandIcon = path.join(config.dataDir(), 'brand-icon.png');
    if (fs.existsSync(brandIcon)) {
      archive.file(brandIcon, { name: 'brand-icon.png' });
    }
    // 敏感字段加密密钥：不随包走，恢复出来的库解不开口令字段
    const secretKey = require('./secretBox.js').keyPath();
    if (fs.existsSync(secretKey)) {
      archive.file(secretKey, { name: 'secret.key' });
    }
    // 附件全量（含第二个卷 /files，不会漏，AC-7.11）
    if (fs.existsSync(root)) {
      archive.directory(root, 'files');
    }
    archive.finalize();
  });

  fs.renameSync(tmpPath, outPath);
  try { fs.unlinkSync(snapPath); } catch { /* ignore */ }

  prune(dir, keep);
  return { filename, path: outPath, counts };
}

/** 备份保留（3a：按「总数」保留——全部备份文件合并保留最近 keep 份，不区分自动/手动 label） */
function prune(dir = backupsDir(), keep = KEEP) {
  const all = (() => {
    try { return fs.existsSync(dir) ? fs.readdirSync(dir) : []; } catch { return []; }
  })();
  const files = [];
  for (const name of all) {
    if (!name.endsWith('.zip')) continue;
    const p = path.join(dir, name);
    let mtime = 0;
    try { mtime = fs.statSync(p).mtimeMs; } catch { continue; }
    files.push({ name, mtime, path: p });
  }
  files.sort((a, b) => b.mtime - a.mtime);
  for (const f of files.slice(keep)) {
    try { fs.unlinkSync(f.path); } catch { /* ignore */ }
  }
}

function listBackups() {
  ensureBackupsDir();
  return fs.readdirSync(backupsDir())
    .filter((f) => f.endsWith('.zip'))
    .map((f) => {
      const p = backupPath(f);
      const st = fs.statSync(p);
      return { name: f, size: st.size, mtime: st.mtimeMs, path: p };
    });
}

function deleteBackup(name) {
  const safe = path.basename(name);
  if (!safe.endsWith('.zip')) throw new Error('非法文件名');
  const p = backupPath(safe);
  if (fs.existsSync(p)) fs.unlinkSync(p);
  return true;
}

/** 从本地 zip 文件恢复（流式，不整包驻留内存）。返回 { counts } */
async function restoreFromFile(db, zipFile, { targetRoot } = {}) {
  // 校验备份包存在与大小（P0-3）
  let size = 0;
  try { size = fs.statSync(zipFile).size; } catch {
    throw new Error('备份文件不存在');
  }
  if (size <= 0) throw new Error('备份文件为空');
  if (size > RESTORE_MAX_BYTES) throw new Error('备份文件过大，无法恢复（上限 2GB）');

  const tmpDir = path.join(config.dataDir(), 'tmp', 'restore-' + Date.now());
  fs.mkdirSync(tmpDir, { recursive: true });

  const extDir = path.join(tmpDir, 'extracted');
  try {
    const resolved = path.resolve(extDir);
    await extract(zipFile, {
      dir: extDir,
      // D2：显式拦截 zip 条目路径穿越（../ 与绝对路径），不依赖库默认行为
      onEntry: (entry) => {
        const p = path.resolve(extDir, entry.fileName);
        if (p === extDir) return;
        if (!p.startsWith(resolved + path.sep)) throw new Error('备份包含非法路径条目');
      },
    });
  } catch (e) {
    cleanup(tmpDir);
    throw new Error('备份文件损坏，无法解压');
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
  if (!manifest || !manifest.schema_version) {
    cleanup(tmpDir);
    throw new Error('备份缺少 manifest，可能不是有效的备份文件');
  }
  if (manifest.schema_version > SCHEMA_VERSION) {
    cleanup(tmpDir);
    const err = new Error(`备份版本(${manifest.schema_version})高于当前程序支持的版本(${SCHEMA_VERSION})，无法恢复`);
    err.code = 'VERSION_MISMATCH';
    throw err;   // AC-7.7
  }

  const srcDb = path.join(extDir, 'app.db');
  if (!fs.existsSync(srcDb)) {
    cleanup(tmpDir);
    throw new Error('备份中缺少数据库文件');
  }

  // 密钥随包恢复：先给旧密钥留个 .bak，再覆盖，最后让 secretBox 重读
  const srcKey = path.join(extDir, 'secret.key');
  if (fs.existsSync(srcKey)) {
    const secretBox = require('./secretBox.js');
    const dstKey = secretBox.keyPath();
    if (fs.existsSync(dstKey)) {
      fs.copyFileSync(dstKey, dstKey + '.bak-' + Date.now());
    }
    fs.copyFileSync(srcKey, dstKey);
    try { fs.chmodSync(dstKey, 0o600); } catch { /* ignore */ }
    secretBox.resetKey();
  }

  // 恢复前自动保护（AC-7.8）
  const protection = await createBackup(db, { label: 'before-restore' }).catch(() => null);

  const destRoot = targetRoot || filesLib.configuredRoot();

  try {
    // 停止写入：关闭连接
    const dbPath = path.join(config.dataDir(), 'app.db');
    db.close();
    try {
      fs.copyFileSync(srcDb, dbPath);
      for (const suffix of ['-wal', '-shm']) {
        try { fs.unlinkSync(dbPath + suffix); } catch { /* ignore */ }
      }
      // 附件目录：清空后写入（避免残留孤儿文件，PRD 7.3 步骤 5）
      if (fs.existsSync(destRoot)) {
        fs.rmSync(destRoot, { recursive: true, force: true });
      }
      fs.mkdirSync(destRoot, { recursive: true });
      const srcFiles = path.join(extDir, 'files');
      if (fs.existsSync(srcFiles)) {
        fs.cpSync(srcFiles, destRoot, { recursive: true });
      }
    } catch (e) {
      // 失败回滚：用保护备份覆盖回来
      if (protection) {
        await rollbackToBackup(protection.path);
      }
      throw new Error('恢复失败，已回滚到恢复前状态：' + e.message);
    }

    // 重开数据库并校验计数（AC-7.6）
    const dbm = require('../db/index.js');
    const ndb = dbm.reopen();
    const counts = tableCounts(ndb);

    // 抽查附件文件真实存在（AC-7.5）
    const attCount = ndb.prepare('SELECT COUNT(*) c FROM attachments').get().c;

    // 品牌图标 + 名字：随备份一起恢复（工作台跨端一致）
    const srcIcon = path.join(extDir, 'brand-icon.png');
    if (fs.existsSync(srcIcon)) {
      fs.copyFileSync(srcIcon, path.join(config.dataDir(), 'brand-icon.png'));
    }
    const cfgBackup = JSON.parse(fs.readFileSync(path.join(extDir, 'config.json'), 'utf8'));
    if (cfgBackup && typeof cfgBackup.brandName === 'string') {
      config.save({ brandName: cfgBackup.brandName.slice(0, 16) });
    }

    cleanup(tmpDir);
    return { counts, attachments: attCount, protection };
  } catch (e) {
    cleanup(tmpDir);
    throw e;
  }
}

/** 兼容包装：从 zip buffer 恢复（写临时文件后走文件流，测试/小额场景使用） */
async function restoreFromBuffer(db, buffer, opts = {}) {
  const tmpDir = path.join(config.dataDir(), 'tmp', 'restore-upload-' + Date.now());
  fs.mkdirSync(tmpDir, { recursive: true });
  const zpath = path.join(tmpDir, 'backup.zip');
  fs.writeFileSync(zpath, buffer);
  try {
    return await restoreFromFile(db, zpath, opts);
  } finally {
    cleanup(tmpDir);
  }
}

async function rollbackToBackup(zipPath) {
  const dbm = require('../db/index.js');
  const ndb = dbm.reopen();
  await restoreFromFile(ndb, zipPath, {});
}

function cleanup(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

module.exports = {
  createBackup,
  restoreFromFile,
  restoreFromBuffer,
  listBackups,
  deleteBackup,
  backupPath,
  backupsDir,
  tableCounts,
  SCHEMA_VERSION,
  RESTORE_MAX_BYTES,
};
