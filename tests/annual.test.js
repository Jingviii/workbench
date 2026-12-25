'use strict';

// 年度总结：阶段全部完成；年份口径默认按委托时间，可切换按完成日期归年；个人审前/审后金额存专业经办「本人」行；审核率 = (审前-审后)/审前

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-annual-'));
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

async function createProject(app, cookie, body) {
  const res = await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie }, payload: body });
  assert.strictEqual(res.statusCode, 200, JSON.stringify(res.json()));
  return res.json().id;
}

async function finishStages(app, id, actualDate) {
  app.db.prepare(`UPDATE stages SET status='已完成', actual_date=? WHERE project_id=?`).run(actualDate, id);
}

async function setPersonal(app, cookie, id, before, after) {
  const det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie } });
  const self = det.json().handlers.find((h) => h.handler_name === '本人');
  assert.ok(self, '每个项目应有本人专业经办行');
  const r = await app.inject({
    method: 'PATCH', url: `/api/handlers/${self.id}`, headers: { cookie },
    payload: { before_amount: before, after_amount: after },
  });
  assert.strictEqual(r.statusCode, 200, r.body);
}

test('专业经办：个人审前/审后金额可空保存、清空与非法值校验', async () => {
  const { app, cookie } = await setup();
  const id = await createProject(app, cookie, { name: '经办金额测试', project_type: '结算审核' });
  let det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie } });
  let self = det.json().handlers.find((h) => h.handler_name === '本人');
  assert.strictEqual(self.before_cents, null, '新建自建经办金额默认留空');
  assert.strictEqual(self.after_cents, null);

  await setPersonal(app, cookie, id, '1234.56', '');
  det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie } });
  self = det.json().handlers.find((h) => h.handler_name === '本人');
  assert.strictEqual(self.before_cents, 123456);
  assert.strictEqual(self.after_cents, null, '审后可空');

  await setPersonal(app, cookie, id, '', '200.5');
  det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie } });
  self = det.json().handlers.find((h) => h.handler_name === '本人');
  assert.strictEqual(self.before_cents, null);
  assert.strictEqual(self.after_cents, 20050);

  const bad = await app.inject({
    method: 'PATCH', url: `/api/handlers/${self.id}`, headers: { cookie },
    payload: { before_amount: '-1' },
  });
  assert.strictEqual(bad.statusCode, 400);
  await app.close();
});

test('年度总结：按阶段完成日期归年，所有项目类型计入，个人金额与审核率汇总', async () => {
  const { app, cookie } = await setup();

  const a = await createProject(app, cookie, {
    name: '结算审核A', project_type: '结算审核', source_category: '财政', source: '市财政',
    region: '鼓楼', client_unit: '某局', entrust_date: '2025-12-01', submit_amount: 99999,
  });
  await finishStages(app, a, '2026-03-15');
  await setPersonal(app, cookie, a, '10000', '9000');

  const b = await createProject(app, cookie, {
    name: '预算编制B', project_type: '预算编制', source_category: '个人', source: '老客户',
    region: '仓山', client_unit: '某私企', entrust_date: '2026-05-01',
  });
  await finishStages(app, b, '2026-07-01');
  await setPersonal(app, cookie, b, '5000', '4000');

  const e = await createProject(app, cookie, {
    name: '投标套价E', project_type: '投标套价', source_category: '公司', source: '某公司',
    region: '台江', client_unit: '某公司',
  });
  await finishStages(app, e, '2026-08-01'); // 没有填个人金额，仍计入完成项目数

  const c = await createProject(app, cookie, { name: '去年结算C', project_type: '结算审核', source_category: '财政' });
  await finishStages(app, c, '2025-12-20');
  await setPersonal(app, cookie, c, '20000', '10000');

  const d = await createProject(app, cookie, { name: '未完成D', project_type: '结算审核', source_category: '财政' });
  // 只完成部分阶段：不算完成
  const st = app.db.prepare(`SELECT id FROM stages WHERE project_id=? ORDER BY seq`).all(d);
  app.db.prepare(`UPDATE stages SET status='已完成', actual_date='2026-09-01' WHERE id=?`).run(st[0].id);
  await setPersonal(app, cookie, d, '9999', '9999');

  const r = await app.inject({ method: 'GET', url: '/api/projects/annual?year=2026&year_basis=completed', headers: { cookie } });
  assert.strictEqual(r.statusCode, 200, r.body);
  const j = r.json();
  assert.strictEqual(j.year, '2026');
  assert.strictEqual(j.query.year_basis, 'completed');
  assert.strictEqual(j.totals.projects, 3, '所有项目类型都计入年度完成项目');
  assert.strictEqual(j.totals.filled_projects, 2);
  assert.strictEqual(j.totals.filled_compile, 1);
  assert.strictEqual(j.totals.filled_before, 1, '审前金额只统计审核类');
  assert.strictEqual(j.totals.filled_after, 1, '只有审核类读取审后金额');
  assert.strictEqual(j.totals.compile_cents, 500000, '个人编制金额单列');
  assert.strictEqual(j.totals.before_cents, 1000000, '个人审前金额只含审核类，不含编制');
  assert.strictEqual(j.totals.after_cents, 900000);
  assert.strictEqual(j.totals.cut_cents, 100000);
  assert.strictEqual(j.totals.audit_rate, 10);
  assert.strictEqual(j.totals.incomplete_count, 0, '编制/非审核类不提示信息不完整');
  assert.deepStrictEqual(j.items.map((x) => x.name), ['投标套价E', '预算编制B', '结算审核A']);
  const itE = j.items[0]; const itB = j.items[1]; const itA = j.items[2];
  assert.strictEqual(itE.audit_rate, null);
  assert.strictEqual(itE.incomplete, false, '投标套价非审核类不提示信息不完整');
  assert.strictEqual(itE.compile_cents, null);
  assert.strictEqual(itA.audit_rate, 10);
  assert.strictEqual(itA.incomplete, false);
  assert.strictEqual(itA.before_cents, 1000000);
  assert.strictEqual(itA.compile_cents, null);
  assert.strictEqual(itB.audit_rate, null, '编制类不参与审核率');
  assert.strictEqual(itB.before_cents, null, '编制类金额不进个人审前金额');
  assert.strictEqual(itB.after_cents, null, '编制类不读取审后金额');
  assert.strictEqual(itB.compile_cents, 500000, '编制类金额进个人编制金额');
  assert.strictEqual(itB.incomplete, false, '编制类只读编制/审前金额，不提示不完整');

  const g = j.groups.find((x) => x.key === '结算审核');
  assert.strictEqual(g.projects, 1);
  assert.strictEqual(g.before_cents, 1000000);
  assert.strictEqual(g.audit_rate, 10);
  const gb = j.groups.find((x) => x.key === '预算编制');
  assert.strictEqual(gb.compile_cents, 500000);
  assert.strictEqual(gb.before_cents, null);
  assert.strictEqual(gb.after_cents, null);
  assert.strictEqual(gb.audit_rate, null);
  assert.strictEqual(j.groups.length, 3);

  const byType = await app.inject({ method: 'GET', url: '/api/projects/annual?year=2026&year_basis=completed&type=' + encodeURIComponent('预算编制'), headers: { cookie } });
  const jt = byType.json();
  assert.strictEqual(jt.totals.projects, 1);
  assert.strictEqual(jt.totals.compile_cents, 500000);
  assert.strictEqual(jt.totals.before_cents, null);
  assert.strictEqual(jt.totals.after_cents, null);
  assert.strictEqual(jt.totals.audit_rate, null);

  const byCat = await app.inject({ method: 'GET', url: '/api/projects/annual?year=2026&year_basis=completed&source_cat=' + encodeURIComponent('个人') + '&group=source_category', headers: { cookie } });
  const jc = byCat.json();
  assert.strictEqual(jc.totals.projects, 1);
  assert.strictEqual(jc.totals.compile_cents, 500000);
  assert.strictEqual(jc.totals.before_cents, null);
  assert.strictEqual(jc.totals.audit_rate, null);
  assert.deepStrictEqual(jc.groups.map((x) => x.key), ['个人']);

  const y25 = await app.inject({ method: 'GET', url: '/api/projects/annual?year=2025&year_basis=completed', headers: { cookie } });
  const j25 = y25.json();
  assert.strictEqual(j25.totals.projects, 1);
  assert.strictEqual(j25.totals.compile_cents, null);
  assert.strictEqual(j25.totals.before_cents, 2000000);
  assert.strictEqual(j25.totals.audit_rate, 50);
  assert.strictEqual(j25.items[0].name, '去年结算C');

  // 只填一端：计入已填金额，但审核率只按两端齐全项目计算
  const onlyOne = await createProject(app, cookie, { name: '只填审前F', project_type: '结算审核', source_category: '公司' });
  await finishStages(app, onlyOne, '2024-06-01');
  await setPersonal(app, cookie, onlyOne, '8000', '');
  const y24 = (await app.inject({ method: 'GET', url: '/api/projects/annual?year=2024&year_basis=completed', headers: { cookie } })).json();
  assert.strictEqual(y24.totals.projects, 1);
  assert.strictEqual(y24.totals.before_cents, 800000, '编制/审前只填一项仍计入金额汇总');
  assert.strictEqual(y24.totals.after_cents, null);
  assert.strictEqual(y24.totals.audit_rate, null, '只填一项不参与审核率');
  assert.strictEqual(y24.totals.incomplete_count, 1);
  assert.strictEqual(y24.items[0].incomplete, true);
  assert.strictEqual(y24.items[0].is_audit, true);
  await app.close();
});


test('年度总结：年份口径默认按委托时间，可切换按阶段完成时间', async () => {
  const { app, cookie } = await setup();

  // 2026 委托、2027 才完成 → 默认按委托时间应进 2026；按完成时间进 2027
  const a = await createProject(app, cookie, {
    name: '委托2026完成2027', project_type: '预算编制', entrust_date: '2026-01-10',
  });
  await finishStages(app, a, '2027-02-01');
  // 2025 委托、2026 完成 → 默认按委托时间进 2025；按完成时间进 2026
  const b = await createProject(app, cookie, {
    name: '委托2025完成2026', project_type: '结算审核', entrust_date: '2025-12-01',
  });
  await finishStages(app, b, '2026-03-15');
  // 2026 委托但还有阶段未完成 → 两种口径都不进（年度总结仍只统计阶段全部完成）
  const c = await createProject(app, cookie, {
    name: '2026未完成', project_type: '预算编制', entrust_date: '2026-04-01',
  });
  const st = app.db.prepare(`SELECT id FROM stages WHERE project_id=? ORDER BY seq`).all(c);
  app.db.prepare(`UPDATE stages SET status='已完成', actual_date='2026-05-01' WHERE id=?`).run(st[0].id);

  const rDefault = await app.inject({ method: 'GET', url: '/api/projects/annual?year=2026', headers: { cookie } });
  const jd = rDefault.json();
  assert.strictEqual(jd.query.year_basis, 'entrust', '默认委托时间口径');
  assert.strictEqual(jd.totals.projects, 1, '2026 委托且已完成只有 A');
  assert.deepStrictEqual(jd.items.map((x) => x.name), ['委托2026完成2027']);
  assert.ok(jd.years.includes('2025') && jd.years.includes('2026') && jd.years.includes('2027'), '年份选项包含两种口径的年份');

  const rComp = await app.inject({ method: 'GET', url: '/api/projects/annual?year=2026&year_basis=completed', headers: { cookie } });
  const jc = rComp.json();
  assert.strictEqual(jc.query.year_basis, 'completed');
  assert.strictEqual(jc.totals.projects, 1, '2026 完成且已完成只有 B');
  assert.deepStrictEqual(jc.items.map((x) => x.name), ['委托2025完成2026']);

  const r25 = (await app.inject({ method: 'GET', url: '/api/projects/annual?year=2025', headers: { cookie } })).json();
  assert.strictEqual(r25.query.year_basis, 'entrust');
  assert.deepStrictEqual(r25.items.map((x) => x.name), ['委托2025完成2026'], '2025 委托的按委托时间归 2025');

  const r27 = (await app.inject({ method: 'GET', url: '/api/projects/annual?year=2027', headers: { cookie } })).json();
  assert.strictEqual(r27.totals.projects, 0, '默认委托口径 2027 没有项目');

  await app.close();
});
