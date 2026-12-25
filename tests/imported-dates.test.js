'use strict';

// 2026-12 数据修复：旧导入项目实际完成日期改用阶段计划日期；手动改过的整个项目不动；
// 导入已完结项目不再把完成日期写成导入当天；阶段字典锁定报告/完成；专业类别增加钢筋。

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const { fixImportedStageDates } = require('../server/lib/importedDates.js');
const imp = require('../server/lib/import.js');
const { buildApp } = require('../server/index.js');

const PWD = 'test-pass-123';
const IMPORT_AT = '2026-09-15 02:27:00';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-imfix-'));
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

function addImportedProject(db, { name, entrust, createdAt = IMPORT_AT, importBatch = 'IMP-TEST', stages }) {
  const ins = db.prepare(`INSERT INTO projects(name,project_type,status,entrust_date,import_batch,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?)`).run(name, '预算编制', '已完结', entrust, importBatch, createdAt, createdAt);
  const pid = Number(ins.lastInsertRowid);
  const si = db.prepare(`INSERT INTO stages(project_id,name,seq,plan_date,actual_date,status) VALUES(?,?,?,?,?,?)`);
  stages.forEach((s, i) => si.run(pid, s.name || `阶段${i + 1}`, i + 1, s.plan, s.actual, '已完成'));
  return pid;
}

function stagesOf(db, pid) {
  return db.prepare(`SELECT name,plan_date,actual_date FROM stages WHERE project_id=? ORDER BY seq`).all(pid);
}

test('旧导入修复：按阶段计划日期改实际日期；手动改过/2026年/非导入项目不动', async () => {
  const { app } = await setup();
  const db = app.db;

  const okPid = addImportedProject(db, {
    name: '旧导入正常', entrust: '2024-01-05',
    stages: [
      { plan: '2024-01-05', actual: '2026-09-15' },
      { plan: '2024-02-01', actual: '2026-09-15' },
    ],
  });
  const manualPid = addImportedProject(db, {
    name: '有一个手动改过', entrust: '2024-01-05',
    stages: [
      { plan: '2024-01-05', actual: '2026-09-15' },
      { plan: '2024-02-01', actual: '2024-03-01' },
    ],
  });
  const y2026Pid = addImportedProject(db, {
    name: '2026年项目', entrust: '2026-02-01',
    stages: [{ plan: '2026-02-01', actual: '2026-09-15' }],
  });
  const nonImportPid = addImportedProject(db, {
    name: '非导入项目', entrust: '2024-01-05', importBatch: null,
    stages: [{ plan: '2024-01-05', actual: '2026-09-15' }],
  });

  const r1 = fixImportedStageDates(db);
  assert.deepStrictEqual(r1, { projects: 1, stages: 2, skipped_changed: 1, skipped_no_plan: 0 });
  assert.deepStrictEqual(stagesOf(db, okPid).map((s) => s.actual_date), ['2024-01-05', '2024-02-01'], '正常项目改用各阶段计划日期');
  assert.deepStrictEqual(stagesOf(db, manualPid).map((s) => s.actual_date), ['2026-09-15', '2024-03-01'], '有一处手动改过整个项目不动');
  assert.deepStrictEqual(stagesOf(db, y2026Pid).map((s) => s.actual_date), ['2026-09-15'], '2026 年项目不动');
  assert.deepStrictEqual(stagesOf(db, nonImportPid).map((s) => s.actual_date), ['2026-09-15'], '非导入项目不动');

  const r2 = fixImportedStageDates(db);
  assert.strictEqual(r2.projects, 0, '重复执行为空操作');
  await app.close();
});

test('迁移 42：专业类别插入钢筋（其他之前），并执行旧导入日期修复；字典锁定报告/完成', async () => {
  const { app, cookie } = await setup();
  const db = app.db;

  // 模拟旧版字典（无钢筋）与 schema 41，验证迁移补入
  db.prepare(`DELETE FROM dict_items WHERE category='major_type' AND value='钢筋'`).run();
  const oldOther = db.prepare(`SELECT sort_order FROM dict_items WHERE category='major_type' AND value='其他'`).get();
  const pid = addImportedProject(db, {
    name: '迁移修复', entrust: '2023-03-01',
    stages: [{ plan: '2023-03-01', actual: '2026-09-15' }, { plan: '2023-04-01', actual: '2026-09-15' }],
  });
  db.prepare(`UPDATE meta SET value='41' WHERE key='schema_version'`).run();
  const m = dbm.migrate(db);
  assert.strictEqual(m.from, 41);
  assert.strictEqual(m.to, dbm.LATEST_VERSION);
  assert.strictEqual(dbm.schemaVersion(db), dbm.LATEST_VERSION);
  assert.deepStrictEqual(stagesOf(db, pid).map((s) => s.actual_date), ['2023-03-01', '2023-04-01']);

  const dictRes = await app.inject({ method: 'GET', url: '/api/settings/dict', headers: { cookie } });
  const dict = dictRes.json().dict;
  const majors = dict.major_type.map((x) => x.value);
  assert.ok(majors.includes('钢筋'));
  assert.ok(majors.indexOf('钢筋') < majors.indexOf('其他'), '钢筋放在其他之前');
  const steel = dict.major_type.find((x) => x.value === '钢筋');
  assert.strictEqual(steel.sort_order, oldOther.sort_order);

  for (const [cat, value] of [['stage_tpl', '初稿'], ['stage_tpl', '完成'], ['stage_tpl_compile', '报告'], ['stage_tpl_audit', '报告'], ['stage_tpl_compile_nonlead', '完成']]) {
    const it = dict[cat].find((x) => x.value === value);
    assert.ok(it, `应有阶段 ${cat}/${value}`);
    assert.strictEqual(it.locked, 1, `${cat}/${value} 应锁定`);
    const del = await app.inject({ method: 'DELETE', url: `/api/dict/${it.id}`, headers: { cookie } });
    assert.strictEqual(del.statusCode, 400, '锁定阶段不可删除');
    assert.ok(del.json().error.includes(value), '错误信息标出阶段名');
  }
  await app.close();
});

test('导入已完结项目：阶段立即完成，实际日期用计划日期，计划日期空则留空（不写导入当天）', async () => {
  const { app } = await setup();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('项目');
  const cols = imp.allColumns(app.db);
  ws.columns = cols.map(([h]) => ({ header: h, width: 18 }));
  const row = { '项目名称': '旧完结导入', '项目状态': '已完结', '委托时间': '2024-05-01', '时限天数': 30 };
  ws.addRow(cols.map(([h]) => (row[h] !== undefined ? row[h] : '')));
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const v = imp.validate(app.db, await imp.readWorkbook(buf));
  assert.strictEqual(v.ok, true, JSON.stringify(v.rows[0].errors));
  const r = imp.doImport(app.db, { rows: v.rows, subSheets: {}, duplicateStrategy: 'skip' });
  assert.strictEqual(r.imported, 1);
  const p = app.db.prepare(`SELECT id FROM projects WHERE name='旧完结导入'`).get();
  const stages = app.db.prepare(`SELECT name,plan_date,actual_date,status FROM stages WHERE project_id=? ORDER BY seq`).all(p.id);
  assert.ok(stages.length > 0);
  for (const s of stages) {
    assert.strictEqual(s.status, '已完成');
    assert.strictEqual(s.actual_date, s.plan_date, '有计划的用计划日期，没有计划的留空');
  }
  assert.strictEqual(stages.find((s) => s.name === '初稿').actual_date, '2024-05-31');
  await app.close();
});
