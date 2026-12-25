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
const LATEST_VERSION = 49;
// openMemory() 构造"结构完整但版本落后"的库，供测试从该版本一路补迁到最新（D4）。
// 需始终 < LATEST_VERSION，否则迁移成为空跑而掩盖缺陷。
const MIGRATE_SEED_VERSION = 7;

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

/** 口令字段落地加密（幂等）：历史明文行转成 enc:v1:… ；失败只告警不阻断启动 */
function encryptLegacySecrets(db) {
  try {
    const secretBox = require('../lib/secretBox.js');
    const rows = db.prepare(
      `SELECT id, accounts FROM passwords WHERE accounts IS NOT NULL AND accounts NOT LIKE 'enc:v1:%'`
    ).all();
    if (!rows.length) return;
    const upd = db.prepare('UPDATE passwords SET accounts=? WHERE id=?');
    const tx = db.transaction((list) => {
      for (const r of list) upd.run(secretBox.encrypt(r.accounts), r.id);
    });
    tx(rows);
    console.log(`[迁移] 口令字段已加密 ${rows.length} 条`);
  } catch (e) {
    console.warn('[迁移] 口令字段加密失败（不影响启动）：', e.message);
  }
}

function open() {
  if (db) return db;
  if (!fs.existsSync(config.dataDir())) fs.mkdirSync(config.dataDir(), { recursive: true });
  db = new Database(dbPath());
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  encryptLegacySecrets(db);
  // 每 2 小时 checkpoint 一次，避免 WAL 堆积（被动 checkpoint 在并发读取时会跳过）
  checkpointTimer = setInterval(checkpoint, 2 * 60 * 60 * 1000);
  checkpointTimer.unref();
  // 启动时也做一次，把上次残留的 WAL 合并回主库
  checkpoint();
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

  // 增量迁移前自动备份（D3）：老库升级前先做一致性快照，迁移出错可回滚
  backupBeforeMigrate(db, current);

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

// 迁移前保护备份：快照到 <data>/backups/migrate-v{from}-{ts}.db，保留最近 5 份（D3）
function backupBeforeMigrate(db, from) {
  const dir = path.join(config.dataDir(), 'backups');
  try { fs.mkdirSync(dir, { recursive: true }); } catch { return; }
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, `migrate-v${from}-${ts}.db`);
  try {
    // VACUUM INTO 生成一致性快照（同步完成，WAL 安全）
    // 路径必须用参数绑定：Windows 路径里的反斜杠直接拼进 SQL 会被当成标识符而不是字符串
    db.prepare('VACUUM INTO ?').run(file);
  } catch (e) {
    console.warn(`[db] 迁移前备份失败，已跳过：${e.message}`);
    return;
  }
  let files;
  try { files = fs.readdirSync(dir).filter((f) => /^migrate-v\d+-.*\.db$/.test(f)); } catch { return; }
  files.sort();
  for (const old of files.slice(0, Math.max(0, files.length - 5))) {
    try { fs.unlinkSync(path.join(dir, old)); } catch { /* ignore */ }
  }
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
      // 阶段模板改为「接收/进行中/初稿/调整稿/完成」后，
      // 老库升级时把旧默认阶段从字典里清掉。
      // 只动字典，不动各项目已有的阶段行，避免破坏真实数据。
      db.prepare(`DELETE FROM dict_items WHERE category='stage_tpl' AND value IN (?,?,?,?,?,?)`)
        .run('委托', '收资', '编制', '复核', '出具', '归档');

      // 若剩余阶段恰好就是新 5 阶段（顺序可能乱），按规范顺序重排
      const CANON = ['接收', '进行中', '初稿', '调整稿', '完成'];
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
  // v19 -> v20：阶段模板升级——把用旧默认模板的项目统一迁到新模板，用户自定义节点保留
  20: [
    // 兼容极旧库：确保后续查询用到的列都存在（这些列在 schema.sql 里有，但老库升级可能缺）
    (db) => addColumnIfMissing(db, 'projects', 'deleted_at', 'deleted_at TEXT'),
    (db) => addColumnIfMissing(db, 'projects', 'is_lead', 'is_lead INTEGER NOT NULL DEFAULT 0'),
    (db) => addColumnIfMissing(db, 'projects', 'current_stage_id', 'current_stage_id INTEGER'),
    (db) => addColumnIfMissing(db, 'stages', 'remark', 'remark TEXT'),
    (db) => {
      // 旧默认模板的全部阶段名（用于判断某阶段是不是「旧模板自带的」）
      // 包括更旧的「委托/收资/编制/复核/出具」和上一版 7 阶段「接收/进行中/初稿/调整稿/报告/归档/完成」
      const OLD_TEMPLATE = new Set([
        '委托', '收资', '编制', '复核', '出具',
        '接收', '进行中', '初稿', '调整稿', '报告', '归档', '完成',
      ]);
      // 这些是旧模板特有、新模板肯定不用的，用于快速判断项目是否需要迁移
      const OBSOLETE = new Set(['委托', '收资', '编制', '复核', '出具', '归档']);

      // 新模板硬编码兜底（与 seed.js DEFAULT_DICT 保持一致）
      // 迁移在 seedDict 之前执行，字典里可能还没有这些分类，必须用兜底避免跳过
      const DEFAULT_TEMPLATES = {
        'stage_tpl_compile':         ['接收', '进行中', '初稿', '调整稿', '报告'],
        'stage_tpl_compile_nonlead': ['接收', '进行中', '初稿', '调整稿', '完成'],
        'stage_tpl_audit':           ['接收', '进行中', '初稿', '看现场', '调整稿', '报告'],
        'stage_tpl_audit_nonlead':   ['接收', '进行中', '初稿', '看现场', '调整稿', '完成'],
        'stage_tpl_custom':          ['接收', '进行中', '初稿', '调整稿', '完成'],
      };

      // 按项目类型 + 主办标识取新模板阶段名（与 projectService.stageCategory 对齐）
      // 优先读字典（尊重用户自定义），字典为空时用硬编码兜底
      function newTemplate(projectType, isLead) {
        const t = String(projectType || '');
        let cat;
        if (t.includes('审核')) cat = isLead ? 'stage_tpl_audit' : 'stage_tpl_audit_nonlead';
        else if (t.includes('编制')) cat = isLead ? 'stage_tpl_compile' : 'stage_tpl_compile_nonlead';
        else cat = 'stage_tpl_custom';
        const fromDict = db.prepare(`SELECT value FROM dict_items WHERE category=? ORDER BY sort_order`).all(cat).map((r) => r.value);
        return fromDict.length > 0 ? fromDict : DEFAULT_TEMPLATES[cat];
      }

      const projects = db.prepare(`SELECT id, project_type, is_lead, current_stage_id FROM projects WHERE deleted_at IS NULL`).all();
      const stageList = db.prepare(`SELECT id, name, seq, status, actual_date, remark FROM stages WHERE project_id=? ORDER BY seq`);
      const delStage = db.prepare(`DELETE FROM stages WHERE id=?`);
      const addStage = db.prepare(`INSERT INTO stages(project_id,name,seq,plan_date,status,is_key,remark) VALUES(?,?,?,?,?,?,?)`);
      const updSeq = db.prepare(`UPDATE stages SET seq=? WHERE id=?`);
      const updCurrent = db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`);

      for (const p of projects) {
        const stages = stageList.all(p.id);
        if (stages.length === 0) continue;
        // 只有包含废弃阶段的项目才需要迁移
        const hasObsolete = stages.some((s) => OBSOLETE.has(s.name));
        if (!hasObsolete) continue;

        const tpl = newTemplate(p.project_type, p.is_lead);
        if (tpl.length === 0) continue;
        const tplSet = new Set(tpl);

        // 1) 删掉「旧模板自带但新模板不用」的阶段；用户自定义阶段（不在旧模板里）一律保留
        const kept = [];
        for (const s of stages) {
          const isOldBuiltin = OLD_TEMPLATE.has(s.name);
          const inNewTpl = tplSet.has(s.name);
          if (isOldBuiltin && !inNewTpl) {
            delStage.run(s.id);
          } else {
            kept.push(s);
          }
        }

        // 2) 补上新模板里缺失的阶段
        const keptNames = new Set(kept.map((s) => s.name));
        for (const name of tpl) {
          if (!keptNames.has(name)) {
            const r = addStage.run(p.id, name, 0, null, '未开始', 1, null);
            kept.push({ id: Number(r.lastInsertRowid), name, seq: 0, status: '未开始' });
            keptNames.add(name);
          }
        }

        // 3) 重新排序：新模板阶段按模板顺序在前，用户自定义阶段接在后面（保持原有相对顺序）
        const customStages = kept.filter((s) => !tplSet.has(s.name));
        const ordered = [];
        for (const name of tpl) {
          const hit = kept.find((s) => s.name === name);
          if (hit) ordered.push(hit);
        }
        ordered.push(...customStages);

        ordered.forEach((s, i) => {
          const newSeq = i + 1;
          if (s.seq !== newSeq) updSeq.run(newSeq, s.id);
        });

        // 3.5) 后置完成联动前置：如果某个阶段之后有「已完成」的阶段，则该阶段也应设为「已完成」
        //      （新增阶段如果后置已完成，自动标记完成，与业务规则一致）
        const hasDoneAfter = (idx) => ordered.slice(idx + 1).some((x) => x.status === '已完成');
        const updStatus = db.prepare(`UPDATE stages SET status='已完成' WHERE id=?`);
        ordered.forEach((s, i) => {
          if (s.status !== '已完成' && hasDoneAfter(i)) {
            updStatus.run(s.id);
            s.status = '已完成';
          }
        });

        // 3.6) 不能同时两个进行中：只保留最靠前的一个「进行中」，其余重置为「未开始」
        let seenInProgress = false;
        const updPending = db.prepare(`UPDATE stages SET status='未开始', actual_date=NULL WHERE id=?`);
        for (const s of ordered) {
          if (s.status === '进行中') {
            if (seenInProgress) {
              updPending.run(s.id);
              s.status = '未开始';
            } else {
              seenInProgress = true;
            }
          }
        }

        // 3.7) 进行中联动前置：第一个「进行中」之前的所有阶段必须「已完成」
        for (const s of ordered) {
          if (s.status === '进行中') break;
          if (s.status !== '已完成') {
            updStatus.run(s.id);
            s.status = '已完成';
          }
        }

        // 4) 修正 current_stage_id：若原当前阶段被删或已完成，指向第一个未完成阶段；都完成则指最后一个
        const cur = ordered.find((s) => s.id === p.current_stage_id);
        if (!cur || cur.status === '已完成') {
          const firstNotDone = ordered.find((s) => s.status !== '已完成');
          const target = firstNotDone || ordered[ordered.length - 1];
          if (target) updCurrent.run(target.id, p.id);
        }
      }
    },
  ],
  // v20 -> v21：修复存量数据——所有项目执行「后置完成联动前置」+「不能同时两个进行中」
  // （v20 迁移增加的联动逻辑是在首次迁移之后才补上的，已升级的库需要补跑一次）
  21: [
    (db) => {
      const projects = db.prepare(`SELECT id FROM projects WHERE deleted_at IS NULL`).all();
      const stageList = db.prepare(`SELECT id, name, seq, status FROM stages WHERE project_id=? ORDER BY seq`);
      const updDone = db.prepare(`UPDATE stages SET status='已完成' WHERE id=?`);
      const updPending = db.prepare(`UPDATE stages SET status='未开始', actual_date=NULL WHERE id=?`);

      for (const p of projects) {
        const stages = stageList.all(p.id);
        if (stages.length === 0) continue;

        // 1) 后置完成联动前置：从后往前，后置有已完成则当前也设为已完成
        let seenDone = false;
        for (let i = stages.length - 1; i >= 0; i--) {
          const s = stages[i];
          if (s.status === '已完成') {
            seenDone = true;
          } else if (seenDone) {
            updDone.run(s.id);
            s.status = '已完成';
          }
        }

        // 2) 不能同时两个进行中：从前往后，只保留最靠前的一个「进行中」，其余重置为「未开始」
        let seenInProgress = false;
        for (const s of stages) {
          if (s.status === '进行中') {
            if (seenInProgress) {
              updPending.run(s.id);
            } else {
              seenInProgress = true;
            }
          }
        }

        // 3) 进行中联动前置：第一个「进行中」之前的所有阶段必须「已完成」
        for (const s of stages) {
          if (s.status === '进行中') break;
          if (s.status !== '已完成') { updDone.run(s.id); s.status = '已完成'; }
        }
      }
    },
  ],
  // v21 -> v22：再次执行存量修复——确保「后置联动」+「单一进行中」+「前置必须已完成」规则对所有项目生效
  22: [
    (db) => {
      const projects = db.prepare(`SELECT id FROM projects WHERE deleted_at IS NULL`).all();
      const stageList = db.prepare(`SELECT id, name, seq, status FROM stages WHERE project_id=? ORDER BY seq`);
      const updDone = db.prepare(`UPDATE stages SET status='已完成' WHERE id=?`);
      const updPending = db.prepare(`UPDATE stages SET status='未开始', actual_date=NULL WHERE id=?`);

      for (const p of projects) {
        const stages = stageList.all(p.id);
        if (stages.length === 0) continue;

        // 1) 后置完成联动前置：后置有已完成则前置也设为已完成
        let seenDone = false;
        for (let i = stages.length - 1; i >= 0; i--) {
          const s = stages[i];
          if (s.status === '已完成') seenDone = true;
          else if (seenDone) { updDone.run(s.id); s.status = '已完成'; }
        }

        // 2) 只保留最靠前的一个「进行中」，其余重置为「未开始」
        let seenInProgress = false;
        for (const s of stages) {
          if (s.status === '进行中') {
            if (seenInProgress) { updPending.run(s.id); s.status = '未开始'; }
            else { seenInProgress = true; }
          }
        }

        // 3) 进行中联动前置：第一个「进行中」之前的所有阶段必须「已完成」
        //    （例：看现场未开始 + 调整稿进行中 → 看现场自动设为已完成）
        for (const s of stages) {
          if (s.status === '进行中') break;
          if (s.status !== '已完成') { updDone.run(s.id); s.status = '已完成'; }
        }
      }
    },
  ],
  // v22 -> v23：补跑「进行中联动前置」修复（已升 v22 的库需要补这一步）
  23: [
    (db) => {
      const projects = db.prepare(`SELECT id FROM projects WHERE deleted_at IS NULL`).all();
      const stageList = db.prepare(`SELECT id, name, seq, status FROM stages WHERE project_id=? ORDER BY seq`);
      const updDone = db.prepare(`UPDATE stages SET status='已完成' WHERE id=?`);
      const updPending = db.prepare(`UPDATE stages SET status='未开始', actual_date=NULL WHERE id=?`);

      for (const p of projects) {
        const stages = stageList.all(p.id);
        if (stages.length === 0) continue;

        // 1) 后置完成联动前置
        let seenDone = false;
        for (let i = stages.length - 1; i >= 0; i--) {
          const s = stages[i];
          if (s.status === '已完成') seenDone = true;
          else if (seenDone) { updDone.run(s.id); s.status = '已完成'; }
        }

        // 2) 单一进行中
        let seenInProgress = false;
        for (const s of stages) {
          if (s.status === '进行中') {
            if (seenInProgress) { updPending.run(s.id); s.status = '未开始'; }
            else { seenInProgress = true; }
          }
        }

        // 3) 进行中联动前置：第一个进行中之前的全部设为已完成
        for (const s of stages) {
          if (s.status === '进行中') break;
          if (s.status !== '已完成') { updDone.run(s.id); s.status = '已完成'; }
        }
      }
    },
  ],
  // v23 -> v24：修复 current_stage_id 指向——全部完成时应指向最后一个阶段，否则指向第一个未完成阶段
  24: [
    (db) => {
      const projects = db.prepare(`SELECT id FROM projects WHERE deleted_at IS NULL`).all();
      const stageList = db.prepare(`SELECT id, name, seq, status FROM stages WHERE project_id=? ORDER BY seq`);
      const updCurrent = db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`);

      for (const p of projects) {
        const stages = stageList.all(p.id);
        if (stages.length === 0) continue;

        const firstNotDone = stages.find((s) => s.status !== '已完成');
        const target = firstNotDone || stages[stages.length - 1];
        if (target) updCurrent.run(target.id, p.id);
      }
    },
  ],
  // v24 -> v25：旧项目状态值迁移到新状态字典 + 补全可能缺失的字段
  // 旧状态「已完成/已结算/已接收/待对数」等不再存在，需映射到新状态
  25: [
    (db) => {
      // 1. 补全可能缺失的字段（旧库升级兼容）
      const add = (table, column, ddl) => addColumnIfMissing(db, table, column, ddl);
      add('projects', 'deleted_at', 'deleted_at TEXT');
      add('projects', 'is_lead', 'is_lead INTEGER NOT NULL DEFAULT 0');
      add('projects', 'current_stage_id', 'current_stage_id INTEGER');
      add('projects', 'source_category', 'source_category TEXT');
      add('projects', 'source', 'source TEXT');
      add('projects', 'notes', 'notes TEXT');
      add('stages', 'is_key', 'is_key INTEGER NOT NULL DEFAULT 1');
      add('stages', 'remark', 'remark TEXT');
      add('stages', 'actual_date', 'actual_date TEXT');
      add('doc_items', 'is_required', 'is_required INTEGER NOT NULL DEFAULT 1');
      add('doc_items', 'received', 'received INTEGER NOT NULL DEFAULT 0');
      add('doc_items', 'received_date', 'received_date TEXT');
      add('doc_items', 'from_whom', 'from_whom TEXT');
      add('doc_items', 'sort_order', 'sort_order INTEGER NOT NULL DEFAULT 0');
      add('correspondences', 'direction', 'direction TEXT');
      add('correspondences', 'channel', 'channel TEXT');
      add('correspondences', 'counterpart', 'counterpart TEXT');
      add('correspondences', 'need_reply', 'need_reply INTEGER NOT NULL DEFAULT 0');

      // 2. 旧状态值映射到新状态字典
      const map = {
        '已接收': '进行中',
        '已完成': '待存档',
        '已结算': '已完结',
        '待对数': '进行中',
      };
      const upd = db.prepare(`UPDATE projects SET status=? WHERE status=?`);
      for (const [old, neu] of Object.entries(map)) {
        upd.run(neu, old);
      }

      // 3. 其余不在新状态字典里的旧状态，统一映射为「进行中」（仅本次升级有效，后续不重复映射）
      const validStatuses = new Set(
        db.prepare(`SELECT value FROM dict_items WHERE category='project_status'`).all().map((r) => r.value)
      );
      const allStatuses = db.prepare(`SELECT DISTINCT status FROM projects WHERE deleted_at IS NULL`).all().map((r) => r.status);
      for (const st of allStatuses) {
        if (!validStatuses.has(st)) upd.run('进行中', st);
      }
    },
  ],
  // v25 -> v26：登录失败锁定用表（老库升级补建，新库由 schema.sql 已建，幂等）
  26: [
    (db) => db.exec(`CREATE TABLE IF NOT EXISTS login_attempts (
        ip           TEXT PRIMARY KEY,
        fail_count   INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        updated_at   TEXT NOT NULL
      )`),
  ],
  // v26 -> v27：日程计划加 demo_batch 标记（示例日程随「清空示例」一并删除）
  27: [
    (db) => addColumnIfMissing(db, 'todos', 'demo_batch', 'demo_batch TEXT'),
  ],
  // v27 -> v28：日程「指定时间」支持时间区间（结束时间；面板显示/排序仍按开始时间 time）
  28: [
    (db) => addColumnIfMissing(db, 'todos', 'end_time', 'end_time TEXT'),
  ],
  // v28 -> v29：家庭模块（家居资产 + 健康记录）
  29: [
    (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS assets (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        name           TEXT NOT NULL,
        category       TEXT NOT NULL DEFAULT '设备',
        location       TEXT,
        buy_date       TEXT,
        price_cents    INTEGER,
        warranty_until TEXT,
        mileage_km     INTEGER,
        note           TEXT,
        archived       INTEGER NOT NULL DEFAULT 0,
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_assets_cat ON assets(archived, category);

      CREATE TABLE IF NOT EXISTS asset_records (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_id    INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        date        TEXT NOT NULL,
        type        TEXT NOT NULL DEFAULT '保养',
        cost_cents  INTEGER,
        vendor      TEXT,
        mileage_km  INTEGER,
        note        TEXT,
        created_at  TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_asset_rec ON asset_records(asset_id, date DESC);

      CREATE TABLE IF NOT EXISTS asset_reminders (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_id      INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        title         TEXT NOT NULL,
        mode          TEXT NOT NULL DEFAULT 'date',
        next_date     TEXT,
        interval_days INTEGER,
        next_mileage  INTEGER,
        interval_km   INTEGER,
        active        INTEGER NOT NULL DEFAULT 1,
        note          TEXT,
        created_at    TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_asset_rm ON asset_reminders(asset_id, active);

      CREATE TABLE IF NOT EXISTS asset_files (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_id    INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        file_name   TEXT NOT NULL,
        stored_path TEXT NOT NULL,
        file_size   INTEGER NOT NULL,
        file_type   TEXT NOT NULL,
        category    TEXT,
        uploaded_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_asset_files ON asset_files(asset_id, uploaded_at DESC);

      CREATE TABLE IF NOT EXISTS health_people (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        name       TEXT NOT NULL,
        relation   TEXT,
        birthday   TEXT,
        sex        TEXT,
        blood_type TEXT,
        allergies  TEXT,
        chronic    TEXT,
        note       TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS health_visits (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        person_id   INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
        date        TEXT NOT NULL,
        hospital    TEXT,
        department  TEXT,
        doctor      TEXT,
        diagnosis   TEXT,
        cost_cents  INTEGER,
        next_date   TEXT,
        note        TEXT,
        created_at  TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hv_person ON health_visits(person_id, date DESC);

      CREATE TABLE IF NOT EXISTS health_meds (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        person_id  INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
        name       TEXT NOT NULL,
        dose       TEXT,
        frequency  TEXT,
        start_date TEXT,
        end_date   TEXT,
        active     INTEGER NOT NULL DEFAULT 1,
        note       TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hm_person ON health_meds(person_id, active);

      CREATE TABLE IF NOT EXISTS health_vaccines (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        person_id  INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
        name       TEXT NOT NULL,
        date       TEXT,
        dose_no    TEXT,
        next_date  TEXT,
        note       TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hvac_person ON health_vaccines(person_id, date DESC);

      CREATE TABLE IF NOT EXISTS health_insurance (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        person_id    INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
        type         TEXT,
        provider     TEXT,
        policy_no    TEXT,
        start_date   TEXT,
        end_date     TEXT,
        amount_cents INTEGER,
        note         TEXT,
        created_at   TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hins_person ON health_insurance(person_id);

      CREATE INDEX IF NOT EXISTS idx_todo_family ON todos(source_type, source_id);
    `),
  ],

  // v30：保质期跟踪 + 服务商
  30: [(db) => db.exec(`
    CREATE TABLE IF NOT EXISTS asset_expiry (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT NOT NULL,
      category    TEXT NOT NULL DEFAULT '食品',
      quantity    TEXT,
      expire_date TEXT NOT NULL,
      location    TEXT,
      note        TEXT,
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_expiry_date ON asset_expiry(expire_date);

    CREATE TABLE IF NOT EXISTS asset_providers (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      type       TEXT NOT NULL DEFAULT '维修',
      phone      TEXT,
      address    TEXT,
      note       TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `)],

  // v31：长期保险定期缴费提醒 + 缴费流水（支出统计用）
  31: [(db) => db.exec(`
    CREATE TABLE IF NOT EXISTS insurance_premiums (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      person_id     INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
      insurance_id  INTEGER,
      name          TEXT NOT NULL,
      amount_cents  INTEGER,
      interval_days INTEGER NOT NULL DEFAULT 365,
      next_date     TEXT NOT NULL,
      active        INTEGER NOT NULL DEFAULT 1,
      note          TEXT,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ip_person ON insurance_premiums(person_id);
    CREATE INDEX IF NOT EXISTS idx_ip_next ON insurance_premiums(active, next_date);

    CREATE TABLE IF NOT EXISTS insurance_payments (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      premium_id   INTEGER NOT NULL REFERENCES insurance_premiums(id) ON DELETE CASCADE,
      person_id    INTEGER NOT NULL,
      pay_date     TEXT NOT NULL,
      amount_cents INTEGER,
      note         TEXT,
      created_at   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ipay_premium ON insurance_payments(premium_id);
    CREATE INDEX IF NOT EXISTS idx_ipay_date ON insurance_payments(pay_date);
  `)],

  // v32：健康记录支持宠物（同一张健康档案表，用 kind 区分家人 / 宠物）
  32: [(db) => {
    const cols = db.prepare(`PRAGMA table_info(health_people)`).all();
    if (!cols.some((c) => c.name === 'kind')) {
      db.exec(`ALTER TABLE health_people ADD COLUMN kind TEXT NOT NULL DEFAULT 'human'`);
    }
  }],

  // v33：农历生日 + 日历农历事件
  33: [(db) => {
    const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
    if (!cols('health_people').includes('birthday_type')) {
      db.exec(`ALTER TABLE health_people ADD COLUMN birthday_type TEXT NOT NULL DEFAULT 'solar'`);
    }
    const evCols = cols('life_events');
    if (!evCols.includes('lunar_month')) db.exec(`ALTER TABLE life_events ADD COLUMN lunar_month INTEGER`);
    if (!evCols.includes('lunar_day')) db.exec(`ALTER TABLE life_events ADD COLUMN lunar_day INTEGER`);
  }],

  // v34：家居资产按类型分字段（房屋/车辆/设备），保质期并入资产
  34: [(db) => {
    const cols = db.prepare(`PRAGMA table_info(assets)`).all().map((c) => c.name);
    const add = (name, def) => { if (!cols.includes(name)) db.exec(`ALTER TABLE assets ADD COLUMN ${name} ${def}`); };
    add('address', 'TEXT');          // 房屋地址
    add('area_sqm', 'REAL');         // 房屋面积
    add('year_built', 'INTEGER');    // 房屋建成年份
    add('brand', 'TEXT');            // 设备品牌
    add('model_no', 'TEXT');         // 设备型号
    add('serial_no', 'TEXT');        // 设备序列号
    add('property_id', 'INTEGER');   // 设备所属房屋
    add('expire_date', 'TEXT');      // 保质期到期日
    add('quantity', 'TEXT');         // 数量 / 规格

    // 独立保质期记录一次性并入资产（用 meta 打标记，重复执行不会重复插入）
    const flag = db.prepare(`SELECT value FROM meta WHERE key='expiry_merged_v34'`).get();
    if (!flag) {
      const rows = db.prepare(`SELECT * FROM asset_expiry`).all();
      const ins = db.prepare(
        `INSERT INTO assets(name,category,location,expire_date,quantity,note,archived,created_at,updated_at)
         VALUES(?,?,?,?,?,?,0,?,?)`
      );
      for (const r of rows) {
        ins.run(r.name, r.category || '食品', r.location, r.expire_date, r.quantity, r.note, r.created_at, r.updated_at);
      }
      db.prepare(`INSERT OR REPLACE INTO meta(key,value) VALUES('expiry_merged_v34','1')`).run();
    }
  }],

  // v35：家庭模块重构——房屋/车辆/设备分表 + 记录/保修/保养/票据/用品/服务商 + 健康扩展
  35: [
    (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS properties (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        name                TEXT NOT NULL,
        type                TEXT NOT NULL DEFAULT 'HOUSE',
        address             TEXT,
        purchase_date       TEXT,
        purchase_price_cents INTEGER,
        year_built          INTEGER,
        area_sqm            REAL,
        notes               TEXT,
        image_filename      TEXT,
        archived            INTEGER NOT NULL DEFAULT 0,
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_properties_archived ON properties(archived);

      CREATE TABLE IF NOT EXISTS rooms (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        property_id       INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
        name              TEXT NOT NULL,
        level             TEXT,
        area              REAL,
        dimensions        TEXT,
        flooring_type     TEXT,
        flooring_product  TEXT,
        flooring_installed TEXT,
        notes             TEXT,
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_rooms_property ON rooms(property_id);

      CREATE TABLE IF NOT EXISTS room_paints (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id     INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        surface     TEXT NOT NULL,
        brand       TEXT,
        color_name  TEXT,
        color_code  TEXT,
        finish      TEXT,
        sort_order  INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_room_paints ON room_paints(room_id, sort_order);

      CREATE TABLE IF NOT EXISTS vehicles (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        name                TEXT NOT NULL,
        make                TEXT,
        model               TEXT,
        year                INTEGER,
        vin                 TEXT,
        color               TEXT,
        purchase_date       TEXT,
        purchase_price_cents INTEGER,
        current_mileage     INTEGER,
        meter_unit          TEXT NOT NULL DEFAULT 'KM',
        notes               TEXT,
        image_filename      TEXT,
        archived            INTEGER NOT NULL DEFAULT 0,
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_vehicles_archived ON vehicles(archived);

      CREATE TABLE IF NOT EXISTS equipment (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        name                TEXT NOT NULL,
        category            TEXT NOT NULL DEFAULT 'APPLIANCE',
        manufacturer        TEXT,
        model_number        TEXT,
        serial_number       TEXT,
        location            TEXT,
        purchase_date       TEXT,
        purchase_price_cents INTEGER,
        install_date        TEXT,
        property_id         INTEGER,
        room_id             INTEGER,
        notes               TEXT,
        image_filename      TEXT,
        archived            INTEGER NOT NULL DEFAULT 0,
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_equipment_archived ON equipment(archived);
      CREATE INDEX IF NOT EXISTS idx_equipment_property ON equipment(property_id);
      CREATE INDEX IF NOT EXISTS idx_equipment_room ON equipment(room_id);

      CREATE TABLE IF NOT EXISTS providers (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        name       TEXT NOT NULL,
        specialty  TEXT,
        practice   TEXT,
        phone      TEXT,
        email      TEXT,
        address    TEXT,
        notes      TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS service_records (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_type         TEXT NOT NULL,
        asset_id           INTEGER NOT NULL,
        date               TEXT NOT NULL,
        title              TEXT NOT NULL,
        description        TEXT,
        vendor             TEXT,
        provider_id        INTEGER,
        cost_cents         INTEGER,
        category           TEXT,
        mileage_at_service INTEGER,
        room_id            INTEGER,
        created_at         TEXT NOT NULL,
        updated_at         TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_service_asset ON service_records(asset_type, asset_id, date DESC);
      CREATE INDEX IF NOT EXISTS idx_service_date ON service_records(date DESC);

      CREATE TABLE IF NOT EXISTS warranties (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_type      TEXT NOT NULL,
        asset_id        INTEGER NOT NULL,
        product_name    TEXT NOT NULL,
        purchase_date   TEXT,
        expiration_date TEXT,
        vendor          TEXT,
        vendor_phone    TEXT,
        vendor_email    TEXT,
        notes           TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_warranties_asset ON warranties(asset_type, asset_id);
      CREATE INDEX IF NOT EXISTS idx_warranties_exp ON warranties(expiration_date);

      CREATE TABLE IF NOT EXISTS maintenance_schedules (
        id                    INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_type            TEXT NOT NULL,
        asset_id              INTEGER NOT NULL,
        title                 TEXT NOT NULL,
        description           TEXT,
        interval_days         INTEGER,
        interval_miles        INTEGER,
        last_completed_date   TEXT,
        last_completed_mileage INTEGER,
        next_due_date         TEXT,
        next_due_mileage      INTEGER,
        reminder_days_before  INTEGER NOT NULL DEFAULT 14,
        reminder_miles_before INTEGER NOT NULL DEFAULT 500,
        is_active             INTEGER NOT NULL DEFAULT 1,
        snoozed_until         TEXT,
        room_id               INTEGER,
        created_at            TEXT NOT NULL,
        updated_at            TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_maint_asset ON maintenance_schedules(asset_type, asset_id);
      CREATE INDEX IF NOT EXISTS idx_maint_due ON maintenance_schedules(is_active, next_due_date);

      CREATE TABLE IF NOT EXISTS home_attachments (
        id                     INTEGER PRIMARY KEY AUTOINCREMENT,
        record_type            TEXT NOT NULL DEFAULT 'DOCUMENT',
        asset_type             TEXT,
        asset_id               INTEGER,
        service_record_id      INTEGER,
        warranty_id            INTEGER,
        maintenance_schedule_id INTEGER,
        room_id                INTEGER,
        file_name              TEXT NOT NULL,
        stored_path            TEXT NOT NULL,
        file_size              INTEGER NOT NULL,
        file_type              TEXT NOT NULL,
        category               TEXT,
        doc_text               TEXT,
        uploaded_at            TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_home_att_asset ON home_attachments(asset_type, asset_id, uploaded_at DESC);
      CREATE INDEX IF NOT EXISTS idx_home_att_room ON home_attachments(room_id);

      CREATE TABLE IF NOT EXISTS supplies (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT NOT NULL,
        category    TEXT NOT NULL DEFAULT '食品',
        quantity    TEXT,
        expire_date TEXT NOT NULL,
        location    TEXT,
        notes       TEXT,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_supplies_expire ON supplies(expire_date);

      CREATE TABLE IF NOT EXISTS health_conditions (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        person_id      INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
        name           TEXT NOT NULL,
        status         TEXT NOT NULL DEFAULT 'ACTIVE',
        diagnosed_date TEXT,
        resolved_date  TEXT,
        provider_id    INTEGER,
        notes          TEXT,
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hcond_person ON health_conditions(person_id);

      CREATE TABLE IF NOT EXISTS health_allergies (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        person_id  INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
        substance  TEXT NOT NULL,
        reaction   TEXT,
        severity   TEXT NOT NULL DEFAULT 'MODERATE',
        notes      TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hallergy_person ON health_allergies(person_id);

      CREATE TABLE IF NOT EXISTS health_observations (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        person_id        INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
        date             TEXT NOT NULL,
        time             TEXT,
        type             TEXT NOT NULL,
        severity         INTEGER,
        duration_minutes INTEGER,
        tags             TEXT,
        notes            TEXT,
        created_at       TEXT NOT NULL,
        updated_at       TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hobs_person ON health_observations(person_id, date DESC);
    `),
    (db) => addColumnIfMissing(db, 'health_people', 'provider_id', 'provider_id INTEGER'),
    // 旧数据迁移：只跑一次（meta 打标记），失败则整个事务回滚
    (db) => {
      const flag = db.prepare(`SELECT value FROM meta WHERE key='home_rebuild_v35'`).get();
      if (flag) return;

      const old = db.prepare(`SELECT * FROM assets ORDER BY id`).all();
      const map = new Map();       // 旧资产 id -> { type, id }
      const propMap = new Map();   // 旧房屋资产 id -> 新 properties.id

      const now = new Date().toISOString();
      const insProp = db.prepare(
        `INSERT INTO properties(name,type,address,purchase_date,purchase_price_cents,year_built,area_sqm,notes,archived,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`
      );
      const insVehicle = db.prepare(
        `INSERT INTO vehicles(name,make,model,year,vin,color,purchase_date,purchase_price_cents,current_mileage,meter_unit,notes,archived,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );
      const insEquip = db.prepare(
        `INSERT INTO equipment(name,category,manufacturer,model_number,serial_number,location,purchase_date,purchase_price_cents,property_id,notes,archived,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );
      const insSupply = db.prepare(
        `INSERT INTO supplies(name,category,quantity,expire_date,location,notes,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?)`
      );

      for (const a of old) {
        const created = a.created_at || now;
        const updated = a.updated_at || now;
        if (a.category === '房屋') {
          const r = insProp.run(a.name, 'HOUSE', a.address || null, a.buy_date || null, a.price_cents || null,
            a.year_built || null, a.area_sqm || null, a.note || null, a.archived ? 1 : 0, created, updated);
          const id = Number(r.lastInsertRowid);
          map.set(a.id, { type: 'PROPERTY', id });
          propMap.set(a.id, id);
        } else if (a.category === '车辆') {
          const r = insVehicle.run(a.name, null, a.model_no || null, a.year_built || null, a.serial_no || null, null,
            a.buy_date || null, a.price_cents || null, a.mileage_km || null, 'KM', a.note || null,
            a.archived ? 1 : 0, created, updated);
          map.set(a.id, { type: 'VEHICLE', id: Number(r.lastInsertRowid) });
        } else if (a.expire_date) {
          const r = insSupply.run(a.name, a.category || '其他', a.quantity || null, a.expire_date,
            a.location || null, a.note || null, created, updated);
          map.set(a.id, { type: 'SUPPLY', id: Number(r.lastInsertRowid) });
        } else {
          const r = insEquip.run(a.name, a.category === '其他' ? '其他' : '家电',
            a.brand || null, a.model_no || null, a.serial_no || null, a.location || null,
            a.buy_date || null, a.price_cents || null, a.property_id || null, a.note || null,
            a.archived ? 1 : 0, created, updated);
          map.set(a.id, { type: 'EQUIPMENT', id: Number(r.lastInsertRowid) });
        }
      }

      // 设备所属房屋：旧 id -> 新 properties.id（房屋可能排在设备后面，故二次回填）
      const updEquipProp = db.prepare(`UPDATE equipment SET property_id=? WHERE id=?`);
      for (const a of old) {
        if (a.category === '房屋' || a.expire_date) continue;
        const m = map.get(a.id);
        if (!m || m.type !== 'EQUIPMENT' || !a.property_id) continue;
        const pid = propMap.get(a.property_id);
        if (pid) updEquipProp.run(pid, m.id);
      }

      // 以下三表只处理成功映射到 PROPERTY / VEHICLE / EQUIPMENT 的资产
      const assetOf = (oldId) => {
        const m = map.get(oldId);
        return m && m.type !== 'SUPPLY' ? m : null;
      };

      const insRecord = db.prepare(
        `INSERT INTO service_records(asset_type,asset_id,date,title,description,vendor,cost_cents,category,mileage_at_service,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`
      );
      const CATEGORY_MAP = { 保养: 'ROUTINE', 维修: 'REPAIR', 年检: 'INSPECTION', 其他: 'OTHER' };
      for (const r of db.prepare(`SELECT * FROM asset_records ORDER BY id`).all()) {
        const m = assetOf(r.asset_id);
        if (!m) continue;
        insRecord.run(m.type, m.id, r.date, r.type || '保养', r.note || null, r.vendor || null,
          r.cost_cents || null, CATEGORY_MAP[r.type] || 'OTHER', r.mileage_km || null,
          r.created_at || now, r.created_at || now);
      }

      const insSchedule = db.prepare(
        `INSERT INTO maintenance_schedules(asset_type,asset_id,title,description,interval_days,interval_miles,
           next_due_date,next_due_mileage,reminder_days_before,reminder_miles_before,is_active,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );
      const scheduleMap = new Map();   // 旧提醒 id -> 新保养计划 id
      for (const r of db.prepare(`SELECT * FROM asset_reminders ORDER BY id`).all()) {
        const m = assetOf(r.asset_id);
        if (!m) continue;
        const isMileage = r.mode === 'mileage';
        const res = insSchedule.run(
          m.type, m.id, r.title, r.note || null,
          isMileage ? null : (r.interval_days || null),
          isMileage ? (r.interval_km || null) : null,
          isMileage ? null : (r.next_date || null),
          isMileage ? (r.next_mileage || null) : null,
          14, 500, r.active ? 1 : 0, r.created_at || now, r.created_at || now
        );
        scheduleMap.set(r.id, Number(res.lastInsertRowid));
      }

      const insFile = db.prepare(
        `INSERT INTO home_attachments(record_type,asset_type,asset_id,file_name,stored_path,file_size,file_type,category,uploaded_at)
         VALUES('DOCUMENT',?,?,?,?,?,?,?,?)`
      );
      for (const f of db.prepare(`SELECT * FROM asset_files ORDER BY id`).all()) {
        const m = assetOf(f.asset_id);
        if (!m) continue;
        insFile.run(m.type, m.id, f.file_name, f.stored_path, f.file_size, f.file_type,
          f.category || '票据', f.uploaded_at || now);
      }

      // 服务商：按名称去重，旧 type 存进 specialty
      const existingProvider = db.prepare(`SELECT id FROM providers WHERE name=?`);
      const insProvider = db.prepare(
        `INSERT INTO providers(name,specialty,phone,address,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`
      );
      for (const p of db.prepare(`SELECT * FROM asset_providers ORDER BY id`).all()) {
        if (existingProvider.get(p.name)) continue;
        insProvider.run(p.name, p.type || null, p.phone || null, p.address || null, p.note || null,
          p.created_at || now, p.updated_at || now);
      }

      // 旧保养提醒对应的日程事项改挂到新保养计划；找不到对应关系的删掉，避免悬空
      const updTodo = db.prepare(
        `UPDATE todos SET source_type='maintenance', source_id=? WHERE source_type='asset' AND source_id=?`
      );
      const delTodo = db.prepare(`DELETE FROM todos WHERE source_type='asset' AND source_id=?`);
      for (const t of db.prepare(`SELECT DISTINCT source_id FROM todos WHERE source_type='asset'`).all()) {
        const nid = scheduleMap.get(t.source_id);
        if (nid) updTodo.run(nid, t.source_id);
        else delTodo.run(t.source_id);
      }

      db.prepare(`INSERT OR REPLACE INTO meta(key,value) VALUES('home_rebuild_v35','1')`).run();
    },
  ],

  // 36：用品归属房屋（房屋详情里也有「用品」，一级「用品」仍是全部汇总）
  [36]: [(db) => {
    addColumnIfMissing(db, 'supplies', 'property_id', 'property_id INTEGER');
    db.exec('CREATE INDEX IF NOT EXISTS idx_supplies_property ON supplies(property_id)');
    // 只有一处房屋时，把没有归属的旧用品直接挂到这处房屋上，避免房屋里看不到
    const props = db.prepare('SELECT id FROM properties ORDER BY id').all();
    if (props.length === 1) {
      db.prepare('UPDATE supplies SET property_id=? WHERE property_id IS NULL').run(props[0].id);
    }
  }],
  // 37：API 令牌（X-API-Key 认证），只存 sha256 哈希
  [37]: [(db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS api_tokens (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      name          TEXT NOT NULL,
      token_hash    TEXT NOT NULL UNIQUE,
      scopes        TEXT NOT NULL DEFAULT 'read',
      created_at    TEXT NOT NULL,
      last_used_at  TEXT,
      revoked_at    TEXT
    )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_api_tokens_hash ON api_tokens(token_hash)');
  }],

  // 38：用品到期日可空（不设保质期）。SQLite 不能直接去掉 NOT NULL，只能重建表
  // 用品分类改为可自定义，默认值由 seedDict 写入字典 supply_category
  [38]: [(db) => {
    const cols = db.prepare(`PRAGMA table_info(supplies)`).all();
    const exp = cols.find((c) => c.name === 'expire_date');
    // 已经是可空列（新库/重试）就跳过重建
    if (exp && exp.notnull === 0) return;
    db.exec('DROP TABLE IF EXISTS supplies_new');
    db.exec(`CREATE TABLE supplies_new (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      name          TEXT NOT NULL,
      category      TEXT NOT NULL DEFAULT '食品',
      quantity      TEXT,
      expire_date   TEXT,
      location      TEXT,
      property_id   INTEGER,
      notes         TEXT,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL
    )`);
    db.exec(`INSERT INTO supplies_new(id,name,category,quantity,expire_date,location,property_id,notes,created_at,updated_at)
             SELECT id,name,category,quantity,expire_date,location,property_id,notes,created_at,updated_at FROM supplies`);
    db.exec('DROP TABLE supplies');
    db.exec('ALTER TABLE supplies_new RENAME TO supplies');
    db.exec('CREATE INDEX IF NOT EXISTS idx_supplies_expire ON supplies(expire_date)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_supplies_property ON supplies(property_id)');
  }],

  // 39：用品数量与单位拆开：quantity 只存数字，单位单独存 unit
  // 旧数据「2 盒」→ quantity='2'、unit='盒'；解析不出数字的原样保留
  [39]: [(db) => {
    addColumnIfMissing(db, 'supplies', 'unit', 'unit TEXT');
    const rows = db.prepare(`SELECT id, quantity, unit FROM supplies`).all();
    const upd = db.prepare(`UPDATE supplies SET quantity=?, unit=? WHERE id=?`);
    for (const r of rows) {
      const s = String(r.quantity || '').trim();
      if (!s || r.unit) continue;
      const m = s.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
      if (!m) continue;
      const unit = (m[2] || '').trim();
      upd.run(m[1], unit || null, r.id);
    }
  }],

  // 40：车辆车牌号与车架号分开：新增 plate（车牌号），vin 只存车架号
  [40]: [(db) => {
    addColumnIfMissing(db, 'vehicles', 'plate', 'plate TEXT');
  }],
  // 41：专业经办改记个人审前/审后金额（原「涉及金额」不再作为统计口径；两项均可空）
  [41]: [(db) => {
    addColumnIfMissing(db, 'other_handlers', 'before_cents', 'before_cents INTEGER');
    addColumnIfMissing(db, 'other_handlers', 'after_cents', 'after_cents INTEGER');
  }],
  // 42：专业类别增加「钢筋」（放在「其他」前）；修正 2026 年前导入项目的自动完成日期（导入日 → 阶段计划日期，手动改过整项目跳过）
  [42]: [(db) => {
    const has = db.prepare(`SELECT 1 FROM dict_items WHERE category='major_type' AND value='钢筋'`).get();
    if (!has) {
      const other = db.prepare(`SELECT id, sort_order FROM dict_items WHERE category='major_type' AND value='其他'`).get();
      let order;
      if (other) {
        order = other.sort_order;
        db.prepare(`UPDATE dict_items SET sort_order=sort_order+1 WHERE category='major_type' AND sort_order>=?`).run(order);
      } else {
        order = db.prepare(`SELECT COALESCE(MAX(sort_order),-1)+1 m FROM dict_items WHERE category='major_type'`).get().m;
      }
      db.prepare(`INSERT INTO dict_items(category,value,parent,weight,sort_order,created_at) VALUES('major_type','钢筋',NULL,NULL,?,?)`)
        .run(order, new Date().toISOString());
    }
    require('../lib/importedDates.js').fixImportedStageDates(db);
  }],
  // 43：工作日志（按日期记录，一天一篇；重复保存同一天为更新）
  [43]: [(db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS work_logs (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      log_date   TEXT NOT NULL UNIQUE,
      content    TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_work_logs_date ON work_logs(log_date DESC)`);
  }],
  // 44：个人知识库笔记置顶 + 书签置顶
  [44]: [(db) => {
    addColumnIfMissing(db, 'kb_notes', 'pinned', 'pinned INTEGER NOT NULL DEFAULT 0');
    addColumnIfMissing(db, 'links', 'pinned', 'pinned INTEGER NOT NULL DEFAULT 0');
  }],
  // 45：操作日志合并键（同项短时间操作只留最终一条）
  [45]: [(db) => {
    addColumnIfMissing(db, 'activity_logs', 'merge_key', 'merge_key TEXT');
    db.exec(`CREATE INDEX IF NOT EXISTS idx_act_proj_time ON activity_logs(project_id, created_at DESC)`);
  }],
  // 46：设备类别改走字典 equipment_category（旧枚举码迁成中文；默认值由 seedDict 写入）
  [46]: [(db) => {
    const map = { APPLIANCE: '家电', HVAC: '暖通', WATER: '水暖', ELECTRONICS: '电子', TOOL: '工具', OUTDOOR: '户外', SECURITY: '安防', OTHER: '其他' };
    const upd = db.prepare(`UPDATE equipment SET category=? WHERE category=?`);
    for (const [code, label] of Object.entries(map)) upd.run(label, code);
  }],
  // 47：房屋支持租赁（居住方式 / 月租 / 押金 / 租期 / 房东）
  [47]: [(db) => {
    addColumnIfMissing(db, 'properties', 'ownership', "ownership TEXT NOT NULL DEFAULT 'OWN'");
    addColumnIfMissing(db, 'properties', 'rent_cents', 'rent_cents INTEGER');
    addColumnIfMissing(db, 'properties', 'deposit_cents', 'deposit_cents INTEGER');
    addColumnIfMissing(db, 'properties', 'lease_start', 'lease_start TEXT');
    addColumnIfMissing(db, 'properties', 'lease_end', 'lease_end TEXT');
    addColumnIfMissing(db, 'properties', 'landlord', 'landlord TEXT');
    addColumnIfMissing(db, 'properties', 'landlord_phone', 'landlord_phone TEXT');
  }],
  // 48：自有房屋贷款信息（贷款银行 / 贷款总额 / 贷款余额 / 月供 / 年利率 / 还款截止）
  [48]: [(db) => {
    addColumnIfMissing(db, 'properties', 'loan_bank', 'loan_bank TEXT');
    addColumnIfMissing(db, 'properties', 'loan_total_cents', 'loan_total_cents INTEGER');
    addColumnIfMissing(db, 'properties', 'loan_balance_cents', 'loan_balance_cents INTEGER');
    addColumnIfMissing(db, 'properties', 'mortgage_monthly_cents', 'mortgage_monthly_cents INTEGER');
    addColumnIfMissing(db, 'properties', 'loan_rate', 'loan_rate REAL');
    addColumnIfMissing(db, 'properties', 'loan_end_date', 'loan_end_date TEXT');
  }],
  // 49：奖励计划完成时间（达标自动归档按完成年统计；历史已完成记录用 created_at 兜底）
  [49]: [(db) => {
    addColumnIfMissing(db, 'leisure_rewards', 'completed_at', 'completed_at TEXT');
    db.prepare(`UPDATE leisure_rewards SET completed_at=COALESCE(completed_at, created_at) WHERE status='done'`).run();
  }],
};

function close() {
  if (checkpointTimer) { clearInterval(checkpointTimer); checkpointTimer = null; }
  if (db) {
    // 关闭前把 WAL 合并回主库并截断 WAL 文件
    try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch {}
    db.close();
    db = null;
  }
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
  mem.prepare(`INSERT INTO meta(key,value) VALUES('schema_version',?)`)
    .run(String(MIGRATE_SEED_VERSION < LATEST_VERSION ? MIGRATE_SEED_VERSION : LATEST_VERSION));
  return mem;
}

module.exports = { open, reopen, get, close, openMemory, migrate, schemaVersion, LATEST_VERSION };
