'use strict';

// v20 迁移测试：旧默认阶段模板 → 新模板，用户自定义节点保留

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const { buildApp } = require('../server/index.js');

const PWD = 'test-pass-123';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-stage13-'));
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
const H = (cookie) => ({ cookie });

// 插入一个项目 + 旧 7 阶段模板（接收/进行中/初稿/调整稿/报告/归档/完成）
function insertOldTemplateProject(db, { name, projectType, isLead, extraStages = [] }) {
  const r = db.prepare(`INSERT INTO projects(name,project_type,is_lead,status,created_at,updated_at)
                        VALUES(?,?,?,?,?,?)`).run(name, projectType, isLead ? 1 : 0, '进行中', '2026-01-01', '2026-01-01');
  const pid = Number(r.lastInsertRowid);
  const old = ['接收', '进行中', '初稿', '调整稿', '报告', '归档', '完成'];
  const names = [...old, ...extraStages];
  const ins = db.prepare(`INSERT INTO stages(project_id,name,seq,status,is_key) VALUES(?,?,?,?,?)`);
  names.forEach((n, i) => ins.run(pid, n, i + 1, i === 0 ? '进行中' : '未开始', 1));
  // current_stage 指向第一阶段
  const first = db.prepare(`SELECT id FROM stages WHERE project_id=? ORDER BY seq LIMIT 1`).get(pid);
  db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(first.id, pid);
  return pid;
}

// ---------- 测试 1：编制主办项目从旧 7 阶段迁到新 5 阶段（报告）----------
test('编制主办：旧 7 阶段 → 新模板（接收/进行中/初稿/调整稿/报告），归档和完成被删', async () => {
  const { app, cookie } = await setup();
  const db = app.db;

  // 手动把 schema_version 降回 19，再触发迁移
  db.prepare(`UPDATE meta SET value='19' WHERE key='schema_version'`).run();
  const pid = insertOldTemplateProject(db, { name: '旧编制主办', projectType: '预算编制', isLead: true });

  // 关闭并重开以触发迁移
  dbm.close();
  const app2 = buildApp();
  await app2.ready();

  const stages = app2.db.prepare(`SELECT name FROM stages WHERE project_id=? ORDER BY seq`).all(pid);
  const names = stages.map((s) => s.name);
  assert.deepStrictEqual(names, ['接收', '进行中', '初稿', '调整稿', '报告'], '编制主办新模板应为 5 阶段');
  assert.ok(!names.includes('归档'), '归档阶段已删除');
  assert.ok(!names.includes('完成'), '完成阶段已删除（主办用报告）');

  await app2.close();
});

// ---------- 测试 2：编制非主办项目从旧 7 阶段迁到新 5 阶段（完成）----------
test('编制非主办：旧 7 阶段 → 新模板（接收/进行中/初稿/调整稿/完成），报告和归档被删', async () => {
  const { app } = await setup();
  const db = app.db;

  db.prepare(`UPDATE meta SET value='19' WHERE key='schema_version'`).run();
  const pid = insertOldTemplateProject(db, { name: '旧编制非主办', projectType: '预算编制', isLead: false });

  dbm.close();
  const app2 = buildApp();
  await app2.ready();

  const stages = app2.db.prepare(`SELECT name FROM stages WHERE project_id=? ORDER BY seq`).all(pid);
  const names = stages.map((s) => s.name);
  assert.deepStrictEqual(names, ['接收', '进行中', '初稿', '调整稿', '完成'], '编制非主办新模板应为 5 阶段');
  assert.ok(!names.includes('归档'), '归档阶段已删除');
  assert.ok(!names.includes('报告'), '报告阶段已删除（非主办用完成）');

  await app2.close();
});

// ---------- 测试 3：审核主办项目迁移后新增「看现场」阶段 ----------
test('审核主办：旧 7 阶段 → 新模板含「看现场」，归档和完成被删', async () => {
  const { app } = await setup();
  const db = app.db;

  db.prepare(`UPDATE meta SET value='19' WHERE key='schema_version'`).run();
  const pid = insertOldTemplateProject(db, { name: '旧审核主办', projectType: '结算审核', isLead: true });

  dbm.close();
  const app2 = buildApp();
  await app2.ready();

  const stages = app2.db.prepare(`SELECT name FROM stages WHERE project_id=? ORDER BY seq`).all(pid);
  const names = stages.map((s) => s.name);
  assert.deepStrictEqual(names, ['接收', '进行中', '初稿', '看现场', '调整稿', '报告'], '审核主办新模板应为 6 阶段');
  assert.ok(names.includes('看现场'), '看现场阶段已补上');
  assert.ok(!names.includes('归档'), '归档阶段已删除');

  await app2.close();
});

// ---------- 测试 4：用户自定义节点保留 ----------
test('用户自定义节点：迁移后保留在新模板阶段之后', async () => {
  const { app } = await setup();
  const db = app.db;

  db.prepare(`UPDATE meta SET value='19' WHERE key='schema_version'`).run();
  const pid = insertOldTemplateProject(db, {
    name: '带自定义节点',
    projectType: '预算编制',
    isLead: true,
    extraStages: ['甲方确认', '成果提交'],
  });

  dbm.close();
  const app2 = buildApp();
  await app2.ready();

  const stages = app2.db.prepare(`SELECT name FROM stages WHERE project_id=? ORDER BY seq`).all(pid);
  const names = stages.map((s) => s.name);
  // 新模板 5 阶段 + 自定义 2 阶段
  assert.strictEqual(names.length, 7, '新模板 5 + 自定义 2 = 7');
  assert.deepStrictEqual(names.slice(0, 5), ['接收', '进行中', '初稿', '调整稿', '报告'], '新模板阶段在前');
  assert.deepStrictEqual(names.slice(5), ['甲方确认', '成果提交'], '自定义节点保留在后');

  await app2.close();
});

// ---------- 测试 5：已完成阶段的状态和日期保留 ----------
test('已完成阶段：状态和实际完成日期在迁移后保留', async () => {
  const { app } = await setup();
  const db = app.db;

  db.prepare(`UPDATE meta SET value='19' WHERE key='schema_version'`).run();
  const pid = insertOldTemplateProject(db, { name: '有已完成阶段', projectType: '预算编制', isLead: true });

  // 把「初稿」标记为已完成并设置日期
  const chugao = db.prepare(`SELECT id FROM stages WHERE project_id=? AND name='初稿'`).get(pid);
  db.prepare(`UPDATE stages SET status='已完成', actual_date='2026-03-01' WHERE id=?`).run(chugao.id);

  dbm.close();
  const app2 = buildApp();
  await app2.ready();

  const row = app2.db.prepare(`SELECT status, actual_date FROM stages WHERE project_id=? AND name='初稿'`).get(pid);
  assert.strictEqual(row.status, '已完成', '初稿状态保留');
  assert.strictEqual(row.actual_date, '2026-03-01', '初稿完成日期保留');

  await app2.close();
});

// ---------- 测试 6：不包含废弃阶段的项目不受影响 ----------
test('无废弃阶段的项目：迁移不改动', async () => {
  const { app } = await setup();
  const db = app.db;

  db.prepare(`UPDATE meta SET value='19' WHERE key='schema_version'`).run();
  // 插入一个已经用新模板的项目（不含归档等废弃阶段）
  const r = db.prepare(`INSERT INTO projects(name,project_type,is_lead,status,created_at,updated_at)
                        VALUES(?,?,?,?,?,?)`).run('已用新模板', '预算编制', 1, '进行中', '2026-01-01', '2026-01-01');
  const pid = Number(r.lastInsertRowid);
  const names = ['接收', '进行中', '初稿', '调整稿', '报告'];
  const ins = db.prepare(`INSERT INTO stages(project_id,name,seq,status,is_key) VALUES(?,?,?,?,?)`);
  names.forEach((n, i) => ins.run(pid, n, i + 1, i === 0 ? '进行中' : '未开始', 1));
  const first = db.prepare(`SELECT id FROM stages WHERE project_id=? ORDER BY seq LIMIT 1`).get(pid);
  db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(first.id, pid);

  dbm.close();
  const app2 = buildApp();
  await app2.ready();

  const stages = app2.db.prepare(`SELECT name FROM stages WHERE project_id=? ORDER BY seq`).all(pid);
  assert.deepStrictEqual(stages.map((s) => s.name), names, '已用新模板的项目不被改动');

  await app2.close();
});

// ---------- 测试 7：更旧模板（委托/收资/编制/复核/出具）也能迁移 ----------
test('更旧模板（委托/收资/编制/复核/出具）：迁移到新模板', async () => {
  const { app } = await setup();
  const db = app.db;

  db.prepare(`UPDATE meta SET value='19' WHERE key='schema_version'`).run();
  const r = db.prepare(`INSERT INTO projects(name,project_type,is_lead,status,created_at,updated_at)
                        VALUES(?,?,?,?,?,?)`).run('更旧模板项目', '结算审核', 1, '进行中', '2026-01-01', '2026-01-01');
  const pid = Number(r.lastInsertRowid);
  const old = ['委托', '收资', '编制', '复核', '出具'];
  const ins = db.prepare(`INSERT INTO stages(project_id,name,seq,status,is_key) VALUES(?,?,?,?,?)`);
  old.forEach((n, i) => ins.run(pid, n, i + 1, i === 0 ? '进行中' : '未开始', 1));
  const first = db.prepare(`SELECT id FROM stages WHERE project_id=? ORDER BY seq LIMIT 1`).get(pid);
  db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(first.id, pid);

  dbm.close();
  const app2 = buildApp();
  await app2.ready();

  const stages = app2.db.prepare(`SELECT name FROM stages WHERE project_id=? ORDER BY seq`).all(pid);
  const names = stages.map((s) => s.name);
  assert.deepStrictEqual(names, ['接收', '进行中', '初稿', '看现场', '调整稿', '报告'], '更旧模板也迁到审核主办新模板');

  await app2.close();
});

// ---------- 测试 8：后置阶段已完成时，新增阶段自动设为已完成 ----------
test('后置已完成联动前置：迁移时新增的「看现场」若后置「调整稿」已完成，则自动设为已完成', async () => {
  const { app } = await setup();
  const db = app.db;

  db.prepare(`UPDATE meta SET value='19' WHERE key='schema_version'`).run();
  const r = db.prepare(`INSERT INTO projects(name,project_type,is_lead,status,created_at,updated_at)
                        VALUES(?,?,?,?,?,?)`).run('后置已完成项目', '结算审核', 1, '进行中', '2026-01-01', '2026-01-01');
  const pid = Number(r.lastInsertRowid);
  // 旧 7 阶段：把「调整稿」及之后标记为已完成
  const old = ['接收', '进行中', '初稿', '调整稿', '报告', '归档', '完成'];
  const ins = db.prepare(`INSERT INTO stages(project_id,name,seq,status,actual_date,is_key) VALUES(?,?,?,?,?,?)`);
  old.forEach((n, i) => {
    const done = i >= 3; // 调整稿(3)、报告(4)、归档(5)、完成(6) 已完成
    ins.run(pid, n, i + 1, done ? '已完成' : '进行中', done ? '2026-03-01' : null, 1);
  });
  const first = db.prepare(`SELECT id FROM stages WHERE project_id=? ORDER BY seq LIMIT 1`).get(pid);
  db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(first.id, pid);

  dbm.close();
  const app2 = buildApp();
  await app2.ready();

  // 新模板：接收、进行中、初稿、看现场、调整稿、报告
  // 看现场是新增的，其后置「调整稿」已完成 → 看现场也应自动为已完成
  const kxc = app2.db.prepare(`SELECT status FROM stages WHERE project_id=? AND name='看现场'`).get(pid);
  assert.strictEqual(kxc.status, '已完成', '看现场因后置调整稿已完成而自动标记已完成');

  // 接收、进行中、初稿也应因后置已完成而被设为已完成
  const all = app2.db.prepare(`SELECT name, status FROM stages WHERE project_id=? ORDER BY seq`).all(pid);
  const chugao = all.find((s) => s.name === '初稿');
  assert.strictEqual(chugao.status, '已完成', '初稿因后置已完成而联动为已完成');

  await app2.close();
});

// ---------- 测试 9：v21 迁移修复存量数据——后置已完成则前置自动完成 ----------
test('v21 迁移：存量项目「报告已完成但看现场未开始」自动修复为看现场也已完成', async () => {
  const { app } = await setup();
  const db = app.db;

  // 模拟已升级到 v20 但存在后置联动缺失的存量数据
  db.prepare(`UPDATE meta SET value='20' WHERE key='schema_version'`).run();
  const r = db.prepare(`INSERT INTO projects(name,project_type,is_lead,status,created_at,updated_at)
                        VALUES(?,?,?,?,?,?)`).run('存量修复项目', '结算审核', 1, '进行中', '2026-01-01', '2026-01-01');
  const pid = Number(r.lastInsertRowid);
  // 审核主办新模板：接收、进行中、初稿、看现场、调整稿、报告
  // 故意制造：报告已完成，但看现场未开始（违反后置联动规则）
  const names = ['接收', '进行中', '初稿', '看现场', '调整稿', '报告'];
  const statuses = ['已完成', '已完成', '已完成', '未开始', '已完成', '已完成'];
  const ins = db.prepare(`INSERT INTO stages(project_id,name,seq,status,actual_date,is_key) VALUES(?,?,?,?,?,?)`);
  names.forEach((n, i) => ins.run(pid, n, i + 1, statuses[i], statuses[i] === '已完成' ? '2026-03-01' : null, 1));
  const first = db.prepare(`SELECT id FROM stages WHERE project_id=? ORDER BY seq LIMIT 1`).get(pid);
  db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(first.id, pid);

  dbm.close();
  const app2 = buildApp();
  await app2.ready();

  // v21 迁移后，看现场应自动变为已完成
  const kxc = app2.db.prepare(`SELECT status FROM stages WHERE project_id=? AND name='看现场'`).get(pid);
  assert.strictEqual(kxc.status, '已完成', 'v21 迁移修复：看现场因后置调整稿/报告已完成而自动标记已完成');

  await app2.close();
});

// ---------- 测试 10：v22 迁移修复多个「进行中」阶段 ----------
test('v22 迁移：多个进行中阶段只保留最靠前的一个，后置无已完成时其余重置为未开始', async () => {
  const { app } = await setup();
  const db = app.db;

  // 模拟已升级到 v21 但存在多个进行中的存量数据
  db.prepare(`UPDATE meta SET value='21' WHERE key='schema_version'`).run();
  const r = db.prepare(`INSERT INTO projects(name,project_type,is_lead,status,created_at,updated_at)
                        VALUES(?,?,?,?,?,?)`).run('多进行中项目', '预算编制', 1, '进行中', '2026-01-01', '2026-01-01');
  const pid = Number(r.lastInsertRowid);
  // 编制主办新模板：接收、进行中、初稿、调整稿、报告
  // 故意制造：接收和初稿都是「进行中」，后置无已完成
  const names = ['接收', '进行中', '初稿', '调整稿', '报告'];
  const statuses = ['进行中', '未开始', '进行中', '未开始', '未开始'];
  const ins = db.prepare(`INSERT INTO stages(project_id,name,seq,status,actual_date,is_key) VALUES(?,?,?,?,?,?)`);
  names.forEach((n, i) => ins.run(pid, n, i + 1, statuses[i], null, 1));
  const first = db.prepare(`SELECT id FROM stages WHERE project_id=? ORDER BY seq LIMIT 1`).get(pid);
  db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(first.id, pid);

  dbm.close();
  const app2 = buildApp();
  await app2.ready();

  const rows = app2.db.prepare(`SELECT name, status FROM stages WHERE project_id=? ORDER BY seq`).all(pid);
  const inProgress = rows.filter((s) => s.status === '进行中');
  assert.strictEqual(inProgress.length, 1, '迁移后只有一个进行中阶段');
  assert.strictEqual(inProgress[0].name, '接收', '保留最靠前的进行中阶段');

  const chugao = rows.find((s) => s.name === '初稿');
  assert.strictEqual(chugao.status, '未开始', '靠后的进行中阶段被重置为未开始');

  await app2.close();
});

// ---------- 测试 11：v23 迁移修复「看现场未开始但调整稿进行中」 ----------
test('v23 迁移：进行中联动前置——调整稿进行中则看现场自动设为已完成', async () => {
  const { app } = await setup();
  const db = app.db;

  // 模拟已升级到 v22 但存在前置未完成、后置进行中的存量数据
  db.prepare(`UPDATE meta SET value='22' WHERE key='schema_version'`).run();
  const r = db.prepare(`INSERT INTO projects(name,project_type,is_lead,status,created_at,updated_at)
                        VALUES(?,?,?,?,?,?)`).run('前置未完成项目', '结算审核', 1, '进行中', '2026-01-01', '2026-01-01');
  const pid = Number(r.lastInsertRowid);
  // 审核主办新模板：接收、进行中、初稿、看现场、调整稿、报告
  // 故意制造：看现场未开始，但调整稿进行中（违反前置未完成不能开始后置）
  const names = ['接收', '进行中', '初稿', '看现场', '调整稿', '报告'];
  const statuses = ['已完成', '已完成', '已完成', '未开始', '进行中', '未开始'];
  const ins = db.prepare(`INSERT INTO stages(project_id,name,seq,status,actual_date,is_key) VALUES(?,?,?,?,?,?)`);
  names.forEach((n, i) => ins.run(pid, n, i + 1, statuses[i], statuses[i] === '已完成' ? '2026-03-01' : null, 1));
  const tiaozheng = db.prepare(`SELECT id FROM stages WHERE project_id=? AND name='调整稿'`).get(pid);
  db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(tiaozheng.id, pid);

  dbm.close();
  const app2 = buildApp();
  await app2.ready();

  const rows = app2.db.prepare(`SELECT name, status FROM stages WHERE project_id=? ORDER BY seq`).all(pid);
  const kxc = rows.find((s) => s.name === '看现场');
  assert.strictEqual(kxc.status, '已完成', '看现场因后置调整稿进行中而自动设为已完成');
  const tiaozheng2 = rows.find((s) => s.name === '调整稿');
  assert.strictEqual(tiaozheng2.status, '进行中', '调整稿保持进行中');

  await app2.close();
});
