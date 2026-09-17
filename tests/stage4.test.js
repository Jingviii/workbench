'use strict';

// 阶段4 测试：今日计划 / 首页聚合 / 顺延 / 未来事项 / 坏账口径
// 覆盖 AC-2.1~2.10 / AC-3.1~3.12（可自动化部分）/ C1 / R1 / R2 / R3 / R6 / R11

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const { buildApp } = require('../server/index.js');
const dt = require('../server/lib/date.js');

const PWD = 'test-pass-123';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-stage4-'));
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

async function mkProject(app, cookie, body) {
  const r = await app.inject({ method: 'POST', url: '/api/projects', headers: H(cookie), payload: body });
  return r.json().id;
}

test('AC-3.1 新增手动事项出现在今日列表', async () => {
  const { app, cookie } = await setup();
  await app.inject({ method: 'POST', url: '/api/todos', headers: H(cookie), payload: { title: '写周报' } });
  const r = await app.inject({ method: 'GET', url: '/api/todos?mode=today', headers: H(cookie) });
  assert.strictEqual(r.json().items.length, 1);
  assert.strictEqual(r.json().items[0].title, '写周报');
  await app.close();
});

test('AC-3.2 从节点拉入今日，重复拉入不产生两条（R3）', async () => {
  const { app, cookie } = await setup();
  const pid = await mkProject(app, cookie, { name: 'P', entrust_date: dt.today(), deadline_days: 10 });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${pid}`, headers: H(cookie) });
  const stage = det.json().stages[0];
  const a = await app.inject({ method: 'POST', url: '/api/todos/from-stage', headers: H(cookie), payload: { stage_id: stage.id } });
  assert.strictEqual(a.json().duplicated, false);
  const b = await app.inject({ method: 'POST', url: '/api/todos/from-stage', headers: H(cookie), payload: { stage_id: stage.id } });
  assert.strictEqual(b.json().duplicated, true);
  assert.strictEqual(b.json().id, a.json().id);
  const r = await app.inject({ method: 'GET', url: '/api/todos?mode=today', headers: H(cookie) });
  assert.strictEqual(r.json().items.filter((t) => t.source_type === 'stage').length, 1);
  await app.close();
});

test('AC-3.3/3.4 勾选完成回写阶段推进，取消回退（R1/R2）', async () => {
  const { app, cookie } = await setup();
  const pid = await mkProject(app, cookie, { name: 'P', entrust_date: dt.today(), deadline_days: 10 });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${pid}`, headers: H(cookie) });
  const s0 = det.json().stages[0];
  const todo = await app.inject({ method: 'POST', url: '/api/todos/from-stage', headers: H(cookie), payload: { stage_id: s0.id } });

  await app.inject({ method: 'PATCH', url: `/api/todos/${todo.json().id}`, headers: H(cookie), payload: { done: true } });
  let det2 = await app.inject({ method: 'GET', url: `/api/projects/${pid}`, headers: H(cookie) });
  assert.strictEqual(det2.json().stages[0].status, '已完成');
  assert.strictEqual(det2.json().project.current_stage_id, det.json().stages[1].id, '推进到下一阶段');

  await app.inject({ method: 'PATCH', url: `/api/todos/${todo.json().id}`, headers: H(cookie), payload: { done: false } });
  det2 = await app.inject({ method: 'GET', url: `/api/projects/${pid}`, headers: H(cookie) });
  assert.strictEqual(det2.json().stages[0].status, '进行中', '回退');
  assert.strictEqual(det2.json().project.current_stage_id, s0.id);
  await app.close();
});

test('AC-3.5/3.6/2.1 顺延口径：昨天未完成今天仍显示并标天数；一键顺延=设为明天（C1）', async () => {
  const { app, cookie } = await setup();
  const y = dt.addDays(dt.today(), -1);
  await app.inject({ method: 'POST', url: '/api/todos', headers: H(cookie), payload: { title: '昨天没做完', plan_date: y } });
  await app.inject({ method: 'POST', url: '/api/todos', headers: H(cookie), payload: { title: '今天的事' } });

  const today = await app.inject({ method: 'GET', url: '/api/todos?mode=today', headers: H(cookie) });
  const deferred = today.json().items.find((t) => t.title === '昨天没做完');
  assert.ok(deferred, '昨天的事项今天仍存在');
  assert.strictEqual(deferred.deferred_days, 1, '标注顺延 1 天');

  // 一键顺延 -> 只移动今天的事项到明天，昨天的不动
  await app.inject({ method: 'POST', url: '/api/todos/postpone-all', headers: H(cookie) });
  const after = await app.inject({ method: 'GET', url: '/api/todos?mode=today', headers: H(cookie) });
  assert.strictEqual(after.json().items.length, 1, '昨天的事项仍在今日列表');
  assert.strictEqual(after.json().items[0].title, '昨天没做完', '昨天的事项未被顺延');
  const tomorrow = await app.inject({ method: 'GET', url: `/api/todos?mode=date&date=${dt.addDays(dt.today(), 1)}`, headers: H(cookie) });
  assert.strictEqual(tomorrow.json().items.length, 1, '今天的事项移到了明天');
  assert.strictEqual(tomorrow.json().items[0].title, '今天的事', '今天的事项被顺延到明天');
  await app.close();
});

test('AC-3.9/3.10/3.11 未来事项不进今日，改到今天自动出现（R11）', async () => {
  const { app, cookie } = await setup();
  const f = dt.addDays(dt.today(), 3);
  const created = await app.inject({ method: 'POST', url: '/api/todos', headers: H(cookie), payload: { title: '未来事项', plan_date: f } });
  const id = created.json().id;

  const today = await app.inject({ method: 'GET', url: '/api/todos?mode=today', headers: H(cookie) });
  assert.strictEqual(today.json().items.length, 0, '未来事项不进今日列表');
  const future = await app.inject({ method: 'GET', url: '/api/todos?mode=future', headers: H(cookie) });
  assert.strictEqual(future.json().items.length, 1);

  // 提前到今天（AC-3.11）
  await app.inject({ method: 'PATCH', url: `/api/todos/${id}`, headers: H(cookie), payload: { plan_date: dt.today() } });
  const today2 = await app.inject({ method: 'GET', url: '/api/todos?mode=today', headers: H(cookie) });
  assert.strictEqual(today2.json().items.length, 1, '改到今天后自动出现');
  await app.close();
});

test('往期日程：今天之前的事项（含已完成）按日期倒序返回', async () => {
  const { app, cookie } = await setup();
  const d2 = dt.addDays(dt.today(), -2);
  const d1 = dt.addDays(dt.today(), -1);
  const a = await app.inject({ method: 'POST', url: '/api/todos', headers: H(cookie), payload: { title: '前天的事', plan_date: d2 } });
  const b = await app.inject({ method: 'POST', url: '/api/todos', headers: H(cookie), payload: { title: '昨天的事', plan_date: d1 } });
  await app.inject({ method: 'POST', url: '/api/todos', headers: H(cookie), payload: { title: '今天的事' } });
  // 把昨天的标记完成
  await app.inject({ method: 'PATCH', url: `/api/todos/${b.json().id}`, headers: H(cookie), payload: { done: true } });

  const past = await app.inject({ method: 'GET', url: '/api/todos?mode=past', headers: H(cookie) });
  const items = past.json().items;
  assert.strictEqual(items.length, 2, '往期只含今天之前的');
  assert.deepStrictEqual(items.map((t) => t.title), ['昨天的事', '前天的事'], '日期倒序');
  assert.ok(items.some((t) => t.done === 1), '含已完成事项（历史记录）');

  // 今天的事不出现在往期
  assert.ok(!items.some((t) => t.title === '今天的事'));
  await app.close();
});

test('按精确日期查看（含已完成），便于回看往期某天', async () => {
  const { app, cookie } = await setup();
  const y = dt.addDays(dt.today(), -1);
  const t = await app.inject({ method: 'POST', url: '/api/todos', headers: H(cookie), payload: { title: '昨天完成项', plan_date: y } });
  await app.inject({ method: 'PATCH', url: `/api/todos/${t.json().id}`, headers: H(cookie), payload: { done: true } });

  const r = await app.inject({ method: 'GET', url: `/api/todos?mode=date&date=${y}`, headers: H(cookie) });
  assert.strictEqual(r.json().items.length, 1, '已完成项也能看到');
  assert.strictEqual(r.json().items[0].done, 1);
  await app.close();
});

test('AC-2.6/2.8/2.9/2.10 首页数字卡：合计应收/未收合计排除坏账', async () => {
  const { app, cookie } = await setup();
  // 3 个项目，各 1 万应收
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push(await mkProject(app, cookie, { name: `P${i}` }));
  const insFee = app.db.prepare(`INSERT INTO fees(project_id,fee_name,calc_mode,fee_cents) VALUES(?,?,?,?)`);
  ids.forEach((id) => insFee.run(id, '咨询费', 'fixed', 1000000));  // 10000 元

  let s = await app.inject({ method: 'GET', url: '/api/home/summary', headers: H(cookie) });
  assert.strictEqual(s.json().stats.total_receivable, 3000000, '合计应收 3 万');
  assert.strictEqual(s.json().stats.total_unpaid, 3000000);

  // 标记一个坏账（AC-2.8）
  await app.inject({ method: 'PATCH', url: `/api/projects/${ids[0]}/bad-debt`, headers: H(cookie), payload: { is_bad_debt: true } });
  s = await app.inject({ method: 'GET', url: '/api/home/summary', headers: H(cookie) });
  assert.strictEqual(s.json().stats.total_receivable, 2000000, '合计应收 2 万（不含坏账）');
  assert.strictEqual(s.json().stats.total_unpaid, 2000000);

  // 取消（AC-2.9）
  await app.inject({ method: 'PATCH', url: `/api/projects/${ids[0]}/bad-debt`, headers: H(cookie), payload: { is_bad_debt: false } });
  s = await app.inject({ method: 'GET', url: '/api/home/summary', headers: H(cookie) });
  assert.strictEqual(s.json().stats.total_receivable, 3000000, '取消后恢复 3 万');
  await app.close();
});

test('AC-2.2/2.3/2.1 首页分组：超期红/今天到期黄/手动/顺延', async () => {
  const { app, cookie } = await setup();
  const pid = await mkProject(app, cookie, { name: '超期项目', entrust_date: dt.addDays(dt.today(), -20), deadline_days: 5 });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${pid}`, headers: H(cookie) });
  const chugao = det.json().stages.find((s) => s.name === '初稿');   // 初稿 plan_date = deadline_date 已过期
  await app.inject({ method: 'POST', url: '/api/todos/from-stage', headers: H(cookie), payload: { stage_id: chugao.id } });
  await app.inject({ method: 'POST', url: '/api/todos', headers: H(cookie), payload: { title: '手动杂事' } });

  const s = await app.inject({ method: 'GET', url: '/api/home/summary', headers: H(cookie) });
  const g = s.json().groups;
  assert.ok(g.overdue.length >= 1, '存在超期项（节点期限已过）');
  assert.strictEqual(g.manual.length, 1, '手动事项归入普通组');
  await app.close();
});

test('AC-2.5/FR-HOME-04 快速备忘新增/列出/删除', async () => {
  const { app, cookie } = await setup();
  await app.inject({ method: 'POST', url: '/api/notes', headers: H(cookie), payload: { content: '张工说下周一补图纸' } });
  let r = await app.inject({ method: 'GET', url: '/api/notes', headers: H(cookie) });
  assert.strictEqual(r.json().items[0].content, '张工说下周一补图纸');
  const id = r.json().items[0].id;
  await app.inject({ method: 'DELETE', url: `/api/notes/${id}`, headers: H(cookie) });
  r = await app.inject({ method: 'GET', url: '/api/notes', headers: H(cookie) });
  assert.strictEqual(r.json().items.length, 0);
  await app.close();
});

test('AC-2.7/FR-HOME-07 空数据首页不崩', async () => {
  const { app, cookie } = await setup();
  const s = await app.inject({ method: 'GET', url: '/api/home/summary', headers: H(cookie) });
  assert.strictEqual(s.statusCode, 200);
  assert.strictEqual(s.json().stats.in_progress, 0);
  assert.strictEqual(s.json().groups.overdue.length, 0);
  await app.close();
});
