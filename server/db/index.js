'use strict';

// 数据库连接与初始化：WAL、外键、建表、迁移

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const config = require('../config.js');

let db = null;
let checkpointTimer = null;

// 当前 schema 目标版本（单一来源）：新增迁移时同步 +1，并在 MIGRATIONS 里补对应步骤。
// 测试断言引用它，避免把版本号写死后每次加迁移都要改测试。
const LATEST_VERSION = 19;

function dbPath() {
  return path.join(config.dataDir(), 'app.db');
}

/** 强制把 WAL 合并回主库并截断 WAL 文件（防止 WAL 无限增长） */
function checkpoint() {
  if (!db) return;
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch { /* ignore */ }
}

function open() {
  if (db) return db;
  if (!fs.existsSync(config.dataDir())) fs.mkdirSync(config.dataDir(), { recursive: true });
  db = new Database(dbPath());
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  // 每天强制 checkpoint 一次，避免 WAL 堆积（被动 checkpoint 在并发读取时会跳过）
  checkpointTimer = setInterval(checkpoint, 24 * 60 * 60 * 1000);
  checkpointTimer.unref();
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

/** 预置超级日历默认生活分类（幂等：已存在则跳过） */
function seedLifeCategories(db) {
  const seeds = [['生日', 'red'], ['纪念日', 'orange'], ['考试', 'green'], ['其他', 'gray']];
  const ins = db.prepare(`INSERT OR IGNORE INTO life_categories(name,color,sort_order,created_at) VALUES(?,?,?,?)`);
  seeds.forEach(([name, color], i) => ins.run(name, color, i, new Date().toISOString()));
}

function seedDefaultLinkFolder(db) {
  // 预置「全部」文件夹（id 固定为 1，便于前端识别）
  const exists = db.prepare(`SELECT id FROM link_folders WHERE id=1`).get();
  if (!exists) {
    db.prepare(`INSERT INTO link_folders(id,name,sort_order,created_at) VALUES(1,'全部',0,?)`).run(new Date().toISOString());
  }
}

function ensureBase(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
}

function migrate(db) {
  ensureBase(db);
  const current = schemaVersion(db);
  const LATEST = LATEST_VERSION;
  if (current >= LATEST) return { from: current, to: current, migrated: false };

  if (current === 0) {
    // 全新库：直接执行完整 schema
    const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    db.exec(sql);
    seedLifeCategories(db);
    seedDefaultLinkFolder(db);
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

/**
 * 删列（列不存在时跳过）。同样必须幂等。
 * SQLite 3.35+ 才支持 DROP COLUMN，且列被索引/约束引用时会报错 —— 用 try/catch 兜住，
 * 删不掉也不影响启动（列留着只是不再写入）。
 */
function dropColumnIfExists(db, table, column) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) return false;
  try {
    db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    return true;
  } catch (e) {
    console.warn(`[db] 删除 ${table}.${column} 失败，已跳过：${e.message}`);
    return false;
  }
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
  // v5 -> v6：超级日历·生活事件表（生日/纪念日/考试倒数，与工程数据独立）
  6: [
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS life_events (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        title       TEXT NOT NULL,
        event_date  TEXT NOT NULL,
        category    TEXT NOT NULL DEFAULT '其他',
        repeat_mode TEXT NOT NULL DEFAULT 'none',
        note        TEXT,
        sort_order  INTEGER NOT NULL DEFAULT 0,
        deleted_at  TEXT,
        created_at  TEXT NOT NULL
      )`),
    (db) => db.exec(`CREATE INDEX IF NOT EXISTS idx_life_cat ON life_events(category, deleted_at)`),
    (db) => db.exec(`CREATE INDEX IF NOT EXISTS idx_life_date ON life_events(event_date)`),
  ],
  // v6 -> v7：超级日历·事件分类（可自定义）
  7: [
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS life_categories (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT NOT NULL UNIQUE,
        color       TEXT NOT NULL DEFAULT 'gray',
        sort_order  INTEGER NOT NULL DEFAULT 0,
        created_at  TEXT NOT NULL
      )`),
    (db) => db.exec(`CREATE INDEX IF NOT EXISTS idx_life_cat_name ON life_categories(name)`),
    (db) => seedLifeCategories(db),
  ],
  // v7 -> v8：健身计划 + 休闲娱乐（出游/奖励）
  8: [
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS fitness_plans (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT NOT NULL,
        detail      TEXT,
        color       TEXT NOT NULL DEFAULT 'green',
        archived    INTEGER NOT NULL DEFAULT 0,
        sort_order  INTEGER NOT NULL DEFAULT 0,
        created_at  TEXT NOT NULL
      )`),
    (db) => db.exec(`CREATE INDEX IF NOT EXISTS idx_fitness_plan ON fitness_plans(archived, sort_order)`),
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS fitness_checkins (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        plan_id      INTEGER NOT NULL REFERENCES fitness_plans(id) ON DELETE CASCADE,
        checkin_date TEXT NOT NULL,
        note         TEXT,
        created_at   TEXT NOT NULL
      )`),
    (db) => db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_fitness_ck ON fitness_checkins(plan_id, checkin_date)`),
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS leisure_trips (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        title      TEXT NOT NULL,
        plan_date  TEXT,
        note       TEXT,
        status     TEXT NOT NULL DEFAULT 'pending',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      )`),
    (db) => db.exec(`CREATE INDEX IF NOT EXISTS idx_trip_date ON leisure_trips(status, plan_date)`),
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS leisure_rewards (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        condition_txt TEXT NOT NULL,
        reward        TEXT NOT NULL,
        note          TEXT,
        status        TEXT NOT NULL DEFAULT 'pending',
        sort_order    INTEGER NOT NULL DEFAULT 0,
        created_at    TEXT NOT NULL
      )`),
  ],
  // v8 -> v9：出游支持区间/同行人/交通/安排；奖励目标+进度；健身周安排；身体数据表
  9: [
    (db) => addColumnIfMissing(db, 'fitness_plans', 'weekdays', 'weekdays TEXT'),
    (db) => addColumnIfMissing(db, 'fitness_plans', 'start_date', 'start_date TEXT'),
    (db) => {
      const cols = db.prepare(`PRAGMA table_info(leisure_trips)`).all().map((c) => c.name);
      const add = (col, ddl) => { if (!cols.includes(col)) db.exec(`ALTER TABLE leisure_trips ADD COLUMN ${ddl}`); };
      add('end_date', 'end_date TEXT');
      add('companions', 'companions TEXT');
      add('transport', 'transport TEXT');
      add('plan_txt', 'plan_txt TEXT');
    },
    (db) => {
      const cols = db.prepare(`PRAGMA table_info(leisure_rewards)`).all().map((c) => c.name);
      const add = (col, ddl) => { if (!cols.includes(col)) db.exec(`ALTER TABLE leisure_rewards ADD COLUMN ${ddl}`); };
      add('target_type', "target_type TEXT NOT NULL DEFAULT 'days'");
      add('target_value', 'target_value REAL NOT NULL DEFAULT 1');
      add('progress', 'progress REAL NOT NULL DEFAULT 0');
    },
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS body_records (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        record_date  TEXT NOT NULL UNIQUE,
        height_cm    REAL,
        weight_kg    REAL,
        body_fat     REAL,
        note         TEXT,
        created_at   TEXT NOT NULL
      )`),
  ],
  // v9 -> v10：奖励自定义类型/单位；身体数据全字段；健身计划 repeat_type/interval 排程
  10: [
    (db) => addColumnIfMissing(db, 'fitness_plans', 'repeat_type', "repeat_type TEXT NOT NULL DEFAULT 'daily'"),
    (db) => addColumnIfMissing(db, 'fitness_plans', 'interval_days', 'interval_days INTEGER NOT NULL DEFAULT 1'),
    (db) => addColumnIfMissing(db, 'leisure_rewards', 'unit', 'unit TEXT'),
    (db) => {
      const cols = db.prepare(`PRAGMA table_info(body_records)`).all().map((c) => c.name);
      const add = (col, ddl) => { if (!cols.includes(col)) db.exec(`ALTER TABLE body_records ADD COLUMN ${ddl}`); };
      const fields = [
        ['muscle_kg', 'muscle_kg REAL'], ['muscle_rate', 'muscle_rate REAL'], ['water', 'water REAL'],
        ['protein_rate', 'protein_rate REAL'], ['bone_rate', 'bone_rate REAL'], ['skeletal_muscle_kg', 'skeletal_muscle_kg REAL'],
        ['visceral_fat', 'visceral_fat REAL'], ['bmr', 'bmr REAL'], ['waist_hip', 'waist_hip REAL'],
        ['body_age', 'body_age REAL'], ['lean_weight', 'lean_weight REAL'],
      ];
      fields.forEach(([c, ddl]) => add(c, ddl));
    },
  ],
  // v10 -> v11：首页自定义数据卡片表
  11: [
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS custom_cards (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        name       TEXT NOT NULL,
        field      TEXT NOT NULL,
        value      TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      )`),
    (db) => db.exec(`CREATE INDEX IF NOT EXISTS idx_cc ON custom_cards(field, value)`),
  ],
  // v11 -> v12：项目来源类别（经手人字段已废弃）
  12: [
    (db) => addColumnIfMissing(db, 'projects', 'source_category', 'source_category TEXT'),
  ],
  // v12 -> v13：废除 fees.owner（错误加入的经手人字段），改由费用名称「本人收费」区分本人
  13: [
    (db) => dropColumnIfExists(db, 'fees', 'owner'),
  ],
  // v13 -> v14：生活模块表加 demo_batch 标记（修复清空示例数据漏清生活类示例）
  14: [
    (db) => addColumnIfMissing(db, 'life_events', 'demo_batch', 'demo_batch TEXT'),
    (db) => addColumnIfMissing(db, 'fitness_plans', 'demo_batch', 'demo_batch TEXT'),
    (db) => addColumnIfMissing(db, 'fitness_checkins', 'demo_batch', 'demo_batch TEXT'),
    (db) => addColumnIfMissing(db, 'body_records', 'demo_batch', 'demo_batch TEXT'),
    (db) => addColumnIfMissing(db, 'leisure_trips', 'demo_batch', 'demo_batch TEXT'),
    (db) => addColumnIfMissing(db, 'leisure_rewards', 'demo_batch', 'demo_batch TEXT'),
  ],
  // v14 -> v15：生活模块主数据支持软删除（删除进回收站、可还原）
  15: [
    (db) => addColumnIfMissing(db, 'fitness_plans', 'deleted_at', 'deleted_at TEXT'),
    (db) => addColumnIfMissing(db, 'leisure_trips', 'deleted_at', 'deleted_at TEXT'),
    (db) => addColumnIfMissing(db, 'leisure_rewards', 'deleted_at', 'deleted_at TEXT'),
  ],
  // v15 -> v16：身体数据也支持软删除进回收站
  16: [
    (db) => addColumnIfMissing(db, 'body_records', 'deleted_at', 'deleted_at TEXT'),
  ],
  // v16 -> v17：日程事项增加时段/类型/地点（日程计划模块重做）
  17: [
    (db) => addColumnIfMissing(db, 'todos', 'time', "time TEXT NOT NULL DEFAULT '全天'"),
    (db) => addColumnIfMissing(db, 'todos', 'type', "type TEXT NOT NULL DEFAULT 'work'"),
    (db) => addColumnIfMissing(db, 'todos', 'place', 'place TEXT'),
  ],
  // v17 -> v18：工具模块（知识库笔记 / 密码 / 书签）
  18: [
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS kb_notes (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        title      TEXT NOT NULL DEFAULT '',
        content    TEXT NOT NULL DEFAULT '',
        category   TEXT,
        tags       TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      )`),
    (db) => db.exec(`CREATE INDEX IF NOT EXISTS idx_kb_notes_cat ON kb_notes(category, deleted_at)`),
    (db) => db.exec(`CREATE INDEX IF NOT EXISTS idx_kb_notes_time ON kb_notes(updated_at DESC)`),
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS passwords (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        name       TEXT NOT NULL,
        category   TEXT,
        url        TEXT,
        remark     TEXT,
        accounts   TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      )`),
    (db) => db.exec(`CREATE INDEX IF NOT EXISTS idx_pwd_name ON passwords(name, deleted_at)`),
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS link_folders (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        name       TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      )`),
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS links (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        folder_id  INTEGER REFERENCES link_folders(id) ON DELETE SET NULL,
        name       TEXT NOT NULL,
        url        TEXT NOT NULL,
        icon       TEXT,
        created_at TEXT NOT NULL,
        deleted_at TEXT
      )`),
    (db) => db.exec(`CREATE INDEX IF NOT EXISTS idx_links_folder ON links(folder_id, deleted_at)`),
    (db) => {
      // 预置「全部」文件夹（id 固定为 1，便于前端识别）
      const exists = db.prepare(`SELECT id FROM link_folders WHERE id=1`).get();
      if (!exists) {
        db.prepare(`INSERT INTO link_folders(id,name,sort_order,created_at) VALUES(1,'全部',0,?)`).run(new Date().toISOString());
      }
    },
  ],
  19: [
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS pomodoro_state (
      id                   INTEGER PRIMARY KEY CHECK(id=1),
      settings             TEXT NOT NULL DEFAULT '{"focus":25,"short":5,"long":15}',
      daily_goal           INTEGER NOT NULL DEFAULT 8,
      total_focus          INTEGER NOT NULL DEFAULT 0,
      total_focus_minutes  INTEGER NOT NULL DEFAULT 0,
      complete_rounds      INTEGER NOT NULL DEFAULT 0,
      today_count          INTEGER NOT NULL DEFAULT 0,
      today_date           TEXT NOT NULL DEFAULT '',
      updated_at           TEXT NOT NULL
    )`),
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS pomodoro_tasks (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      title        TEXT NOT NULL,
      estimate     INTEGER NOT NULL DEFAULT 0,
      done         INTEGER NOT NULL DEFAULT 0,
      priority     TEXT NOT NULL DEFAULT 'medium',
      tags         TEXT NOT NULL DEFAULT '[]',
      note         TEXT NOT NULL DEFAULT '',
      active       INTEGER NOT NULL DEFAULT 0,
      completed    INTEGER NOT NULL DEFAULT 0,
      sort_order   INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT,
      created_at   TEXT NOT NULL,
      updated_at   TEXT NOT NULL
    )`),
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS pomodoro_history (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      mode        TEXT NOT NULL,
      minutes     INTEGER NOT NULL,
      task_id     INTEGER,
      task_title  TEXT,
      ended_at    TEXT NOT NULL
    )`),
    (db) => db.exec(`CREATE INDEX IF NOT EXISTS idx_pomo_hist_date ON pomodoro_history(ended_at)`),
  ],
};

function close() {
  if (checkpointTimer) { clearInterval(checkpointTimer); checkpointTimer = null; }
  if (db) { db.close(); db = null; }
}

/** 供测试使用：内存库 + 完整 schema */
function openMemory() {
  const mem = new Database(':memory:');
  mem.pragma('foreign_keys = ON');
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  mem.exec(sql);
  // 预置默认生活分类
  const seeds = [['生日', 'red'], ['纪念日', 'orange'], ['考试', 'green'], ['其他', 'gray']];
  const ins = mem.prepare(`INSERT OR IGNORE INTO life_categories(name,color,sort_order,created_at) VALUES(?,?,?,?)`);
  seeds.forEach(([name, color], i) => ins.run(name, color, i, new Date().toISOString()));
  mem.prepare(`INSERT INTO meta(key,value) VALUES('schema_version','7')`).run();
  return mem;
}

module.exports = { open, reopen, get, close, openMemory, migrate, schemaVersion, LATEST_VERSION };
