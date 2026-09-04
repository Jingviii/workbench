'use strict';

// 数据库连接与初始化：WAL、外键、建表、迁移

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const config = require('../config.js');

let db = null;

function dbPath() {
  return path.join(config.dataDir(), 'app.db');
}

function open() {
  if (db) return db;
  if (!fs.existsSync(config.dataDir())) fs.mkdirSync(config.dataDir(), { recursive: true });
  db = new Database(dbPath());
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

/** 关闭当前连接并按现有数据目录重开（恢复数据后使用） */
function reopen() {
  close();
  return open();
}

function get() {
  if (!db) throw new Error('数据库尚未初始化');
  return db;
}

function schemaVersion(db) {
  const row = db.prepare(`SELECT value FROM meta WHERE key='schema_version'`).get();
  return row ? Number(row.value) : 0;
}

function setSchemaVersion(db, v) {
  db.prepare(`INSERT INTO meta(key,value) VALUES('schema_version',?)
              ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(String(v));
}

function ensureBase(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
}

function migrate(db) {
  ensureBase(db);
  const current = schemaVersion(db);
  const LATEST = 5;
  if (current >= LATEST) return { from: current, to: current, migrated: false };

  if (current === 0) {
    // 全新库：直接执行完整 schema
    const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    db.exec(sql);
    setSchemaVersion(db, LATEST);
    return { from: 0, to: LATEST, migrated: true, fresh: true };
  }

  // 增量迁移：后续版本在此追加 { 2: [sql...], 3: [sql...] }
  const steps = [];
  for (let v = current + 1; v <= LATEST; v++) steps.push(v);
  const run = db.transaction(() => {
    for (const v of steps) {
      const fns = MIGRATIONS[v] || [];
      for (const fn of fns) fn(db);
      setSchemaVersion(db, v);
    }
  });
  run();
  return { from: current, to: LATEST, migrated: true };
}

/**
 * 加列（列已存在时跳过）。
 * 必须幂等：迁移中断后重试、或不同库结构不完全一致时，
 * 直接 ALTER TABLE ADD COLUMN 会报 duplicate column name 而启动失败。
 */
function addColumnIfMissing(db, table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (cols.includes(column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  return true;
}

// 每一步都是「可重复执行」的函数，而不是裸 SQL
const MIGRATIONS = {
  // v1 -> v2：项目「是否主办」字段 + 往来记录截图
  2: [
    (db) => addColumnIfMissing(db, 'projects', 'is_lead', 'is_lead INTEGER NOT NULL DEFAULT 0'),
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS correspondence_images (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        correspondence_id INTEGER NOT NULL REFERENCES correspondences(id) ON DELETE CASCADE,
        file_name         TEXT NOT NULL,
        stored_path       TEXT NOT NULL,
        file_size         INTEGER NOT NULL,
        uploaded_at       TEXT NOT NULL
      )`),
    (db) => db.exec(`CREATE INDEX IF NOT EXISTS idx_corimg ON correspondence_images(correspondence_id)`),
  ],
  // v2 -> v3：进度节点备注
  3: [
    (db) => addColumnIfMissing(db, 'stages', 'remark', 'remark TEXT'),
  ],
  // v3 -> v4：项目来源 + 其他专业经办涉及金额
  4: [
    (db) => addColumnIfMissing(db, 'projects', 'source', 'source TEXT'),
    (db) => addColumnIfMissing(db, 'other_handlers', 'amount_cents', 'amount_cents INTEGER'),
  ],
  // v4 -> v5：项目备忘（markdown）+ 清理旧阶段模板字典值
  5: [
    (db) => addColumnIfMissing(db, 'projects', 'notes', 'notes TEXT'),
    (db) => {
      // 阶段模板改为「接收/进行中/初稿/调整稿/报告/归档/完成」后，
      // 老库升级时把旧默认阶段从字典里清掉（归档新旧同名，保留）。
      // 只动字典，不动各项目已有的阶段行，避免破坏真实数据。
      db.prepare(`DELETE FROM dict_items WHERE category='stage_tpl' AND value IN (?,?,?,?,?)`)
        .run('委托', '收资', '编制', '复核', '出具');

      // 若剩余阶段恰好就是新 7 阶段（顺序可能乱），按规范顺序重排
      const CANON = ['接收', '进行中', '初稿', '调整稿', '报告', '归档', '完成'];
      const cur = db.prepare(`SELECT id,value FROM dict_items WHERE category='stage_tpl' ORDER BY sort_order,id`).all();
      const vals = cur.map((x) => x.value).sort().join('|');
      if (vals === [...CANON].sort().join('|')) {
        const upd = db.prepare(`UPDATE dict_items SET sort_order=? WHERE id=?`);
        db.transaction(() => {
          CANON.forEach((name, i) => {
            const hit = cur.find((x) => x.value === name);
            if (hit) upd.run(i, hit.id);
          });
        })();
      }

      // 旧状态「已归档」不在新状态列表里，且没有项目在用时清掉
      const used = db.prepare(`SELECT COUNT(*) c FROM projects WHERE status='已归档'`).get().c;
      if (!used) {
        db.prepare(`DELETE FROM dict_items WHERE category='project_status' AND value='已归档'`).run();
      }
    },
  ],
};

function close() {
  if (db) { db.close(); db = null; }
}

/** 供测试使用：内存库 + 完整 schema */
function openMemory() {
  const mem = new Database(':memory:');
  mem.pragma('foreign_keys = ON');
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  mem.exec(sql);
  mem.prepare(`INSERT INTO meta(key,value) VALUES('schema_version','1')`).run();
  return mem;
}

module.exports = { open, reopen, get, close, openMemory, migrate, schemaVersion };
