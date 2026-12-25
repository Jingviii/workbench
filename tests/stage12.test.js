'use strict';

// v3.1 新功能测试：缺资料口径 / 阶段完成后状态不自动改 / 运行规则可配置 /
// 回收站清空 / 首页月历 calendar 模式 / 清空示例数据含生活模块

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const { buildApp } = require('../server/index.js');
const d = require('../server/lib/date.js');

const PWD = 'test-pass-123';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-stage12-'));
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
  assert.strictEqual(r.statusCode, 200, JSON.stringify(r.json()));
  return r.json().id;
}

// ---------- Bug1：缺资料项目数不统计回收站 ----------
test('缺资料项目数：只统计未删除项目，回收站里的不算', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: '待收资料项目' });
  assert.ok(id);
  await app.inject({ method: 'POST', url: `/api/projects/${id}/docs`, headers: H(cookie), payload: { name: '施工合同', is_required: true } });

  let sum = await app.inject({ method: 'GET', url: '/api/home/summary', headers: H(cookie) });
  assert.strictEqual(sum.json().stats.missing_docs, 1, '有一份必需资料未收到');

  // 删除进回收站后，缺资料项目数应为 0（修复：此前把回收站项目也计入）
  await app.inject({ method: 'DELETE', url: `/api/projects/${id}`, headers: H(cookie) });
  sum = await app.inject({ method: 'GET', url: '/api/home/summary', headers: H(cookie) });
  assert.strictEqual(sum.json().stats.missing_docs, 0, '回收站项目不再计入缺资料');
  await app.close();
});

// ---------- Bug4：阶段完成后不自动改状态 ----------
test('阶段推进到最后一列：项目状态不自动变终态', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: '阶段推进项目' });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: H(cookie) });
  const last = det.json().stages[det.json().stages.length - 1];
  const r = await app.inject({ method: 'POST', url: `/api/projects/${id}/stage`, headers: H(cookie), payload: { stage_id: last.id } });
  assert.strictEqual(r.statusCode, 200, JSON.stringify(r.json()));
  const after = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: H(cookie) });
  assert.notStrictEqual(after.json().project.status, '已完结', '拖到最后一列不再自动改终态');
  await app.close();
});

// ---------- 新增2：运行规则可配置，状态切换被拦截/豁免 ----------
test('运行规则：默认拦截未完结/未收齐切换终态，坏账豁免，可整体关闭', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: '规则校验项目' });

  // 默认规则：阶段未完成 → 阻止切「待存档」
  let r = await app.inject({ method: 'PATCH', url: `/api/projects/${id}`, headers: H(cookie), payload: { status: '待存档' } });
  assert.strictEqual(r.statusCode, 400, '未完成阶段时不能切换待存档');
  assert.ok(String(r.json().error || '').includes('进度阶段'), r.json().error);

  // 坏账豁免：标记坏账后可切换
  await app.inject({ method: 'PATCH', url: `/api/projects/${id}/bad-debt`, headers: H(cookie), payload: { is_bad_debt: true } });
  r = await app.inject({ method: 'PATCH', url: `/api/projects/${id}`, headers: H(cookie), payload: { status: '已终止' } });
  assert.strictEqual(r.statusCode, 200, '坏账项目豁免拦截');

  // 关闭 stage_gate/fee_gate 后，另一个未完成阶段的项目可直接切换
  const id2 = await mkProject(app, cookie, { name: '规则关闭项目' });
  await app.inject({ method: 'POST', url: '/api/settings/rules', headers: H(cookie), payload: { stage_gate: false, fee_gate: false, bad_debt_exempt: true } });
  r = await app.inject({ method: 'PATCH', url: `/api/projects/${id2}`, headers: H(cookie), payload: { status: '待存档' } });
  assert.strictEqual(r.statusCode, 200, '规则关闭后不再拦截');

  // 关闭坏账豁免：坏账项目也被拦截
  const id3 = await mkProject(app, cookie, { name: '坏账不豁免项目' });
  await app.inject({ method: 'PATCH', url: `/api/projects/${id3}/bad-debt`, headers: H(cookie), payload: { is_bad_debt: true } });
  await app.inject({ method: 'POST', url: '/api/settings/rules', headers: H(cookie), payload: { stage_gate: true, fee_gate: true, bad_debt_exempt: false } });
  r = await app.inject({ method: 'PATCH', url: `/api/projects/${id3}`, headers: H(cookie), payload: { status: '已终止' } });
  assert.strictEqual(r.statusCode, 400, '关闭豁免后坏账项目也被拦截');

  // 规则读取接口
  const get = await app.inject({ method: 'GET', url: '/api/settings/rules', headers: H(cookie) });
  assert.deepStrictEqual(get.json().items, { stage_gate: true, fee_gate: true, bad_debt_exempt: false, stage_auto_advance: true, todo_writeback: true, defer_enabled: true });
  await app.close();
});

// ---------- 优化1：清空回收站（含关联数据） ----------
test('回收站清空：彻底删除全部已删项目及其关联数据', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: '要清空的项目' });
  await app.inject({ method: 'POST', url: '/api/todos', headers: H(cookie), payload: { title: '该项目的节点事项', plan_date: '2099-01-01' } });
  await app.inject({ method: 'DELETE', url: `/api/projects/${id}`, headers: H(cookie) });

  let rec = await app.inject({ method: 'GET', url: '/api/projects/recycle', headers: H(cookie) });
  assert.strictEqual(rec.json().items.length, 1);

  const clear = await app.inject({ method: 'POST', url: '/api/projects/recycle/clear', headers: H(cookie) });
  assert.strictEqual(clear.json().cleared, 1);
  rec = await app.inject({ method: 'GET', url: '/api/projects/recycle', headers: H(cookie) });
  assert.strictEqual(rec.json().items.length, 0, '回收站已清空');
  const gone = app.db.prepare(`SELECT COUNT(*) c FROM projects`).get().c;
  assert.strictEqual(gone, 0, '项目已彻底删除');
  await app.close();
});

// ---------- 修改密码二次确认 + 强度策略（≥8 位，含字母和数字） ----------
test('修改密码：二次确认不一致被拒，密码需 ≥8 位且含字母与数字', async () => {
  const { app, cookie } = await setup();
  // 两次输入不一致 → 拒绝
  let r = await app.inject({ method: 'PUT', url: '/api/auth/password', headers: H(cookie),
    payload: { oldPassword: PWD, newPassword: 'abcd1234', confirmPassword: 'abcd9999' } });
  assert.strictEqual(r.statusCode, 400, '两次输入不一致被拒');
  // 少于 8 位 → 拒绝
  r = await app.inject({ method: 'PUT', url: '/api/auth/password', headers: H(cookie),
    payload: { oldPassword: PWD, newPassword: '123', confirmPassword: '123' } });
  assert.strictEqual(r.statusCode, 400, '少于 8 位被拒');
  // 8 位但纯数字 → 拒绝（缺字母）
  r = await app.inject({ method: 'PUT', url: '/api/auth/password', headers: H(cookie),
    payload: { oldPassword: PWD, newPassword: '12345678', confirmPassword: '12345678' } });
  assert.strictEqual(r.statusCode, 400, '纯数字 8 位被拒');
  // ≥8 位含字母数字 → 正常生效
  r = await app.inject({ method: 'PUT', url: '/api/auth/password', headers: H(cookie),
    payload: { oldPassword: PWD, newPassword: 'abc12345', confirmPassword: 'abc12345' } });
  assert.strictEqual(r.statusCode, 200, '≥8 位含字母数字可修改成功');
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'abc12345' } });
  assert.strictEqual(login.statusCode, 200, '新密码可以登录');
  await app.close();
});
test('calendar 模式：只返回当月未完成事项，不含已完成与已删项目', async () => {
  const { app, cookie } = await setup();
  const today = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const month = `${today.getFullYear()}-${p2(today.getMonth() + 1)}`;
  const d1 = `${month}-${p2(Math.min(today.getDate(), 28))}`;

  await app.inject({ method: 'POST', url: '/api/todos', headers: H(cookie), payload: { title: '当月事项', plan_date: d1 } });
  await app.inject({ method: 'POST', url: '/api/todos', headers: H(cookie), payload: { title: '下月事项', plan_date: '2099-06-01' } });
  const done = await app.inject({ method: 'POST', url: '/api/todos', headers: H(cookie), payload: { title: '已完成事项', plan_date: d1 } });
  await app.inject({ method: 'PATCH', url: `/api/todos/${done.json().id}`, headers: H(cookie), payload: { done: true } });

  const cal = await app.inject({ method: 'GET', url: `/api/todos?mode=calendar&month=${month}`, headers: H(cookie) });
  const titles = cal.json().items.map((x) => x.title);
  assert.ok(titles.includes('当月事项'));
  assert.ok(!titles.includes('已完成事项'), '已完成不显示');
  assert.ok(!titles.includes('下月事项'), '其他月份不显示');
  await app.close();
});

// ---------- Bug2：清空示例数据含生活模块，且不误删自建数据 ----------
test('清空示例数据：生活模块示例一并清空，自建数据保留', async () => {
  const { app, cookie } = await setup();
  const seed = await app.inject({ method: 'POST', url: '/api/settings/seed-demo', headers: H(cookie) });
  assert.strictEqual(seed.statusCode, 200, JSON.stringify(seed.json()));

  const plans = await app.inject({ method: 'GET', url: '/api/fitness/plans', headers: H(cookie) });
  assert.ok(plans.json().items.length >= 3, '生活示例已生成');
  const events = await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) });
  assert.ok(events.json().items.length >= 4, '超级日历示例已生成');

  // 自建一条生活数据
  await app.inject({ method: 'POST', url: '/api/fitness/plans', headers: H(cookie), payload: { name: '我自己练的' } });

  // 模拟老版本无 demo_batch 标记的示例（升级前的残留数据）：特征匹配也应一并清除
  app.db.prepare(`INSERT INTO life_events(title,event_date,category,repeat_mode,note,sort_order,created_at)
                  VALUES('老大生日','1990-05-20','生日','yearly','',0,'2026-01-01 00:00:00')`).run();
  app.db.prepare(`INSERT INTO leisure_trips(title,plan_date,status,sort_order,created_at)
                  VALUES('国庆川西自驾','2099-10-01','pending',0,'2026-01-01 00:00:00')`).run();

  const cleared = await app.inject({ method: 'POST', url: '/api/settings/clear-demo', headers: H(cookie) });
  assert.ok(cleared.json().cleared > 50, '项目 + 生活示例数量');

  const afterPlans = await app.inject({ method: 'GET', url: '/api/fitness/plans', headers: H(cookie) });
  assert.strictEqual(afterPlans.json().items.length, 1, '只剩自建计划');
  assert.strictEqual(afterPlans.json().items[0].name, '我自己练的', '自建数据未被误删');
  const afterEvents = await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) });
  assert.strictEqual(afterEvents.json().items.length, 0, '示例事件（含旧版无标记的）已清空');
  const legacyTrip = app.db.prepare(`SELECT COUNT(*) c FROM leisure_trips`).get().c;
  assert.strictEqual(legacyTrip, 0, '旧版无标记的示例出游也被特征清除');
  await app.close();
});

// ---------- 项目编号自动生成 + 查重 ----------
test('项目编号：自动生成 XXXX-XXX、可手动改、重复拦截', async () => {
  const { app, cookie } = await setup();
  const nc = await app.inject({ method: 'GET', url: '/api/projects/next-code', headers: H(cookie) });
  const gen = nc.json().code;
  assert.ok(/^\d{4}-\d{3}$/.test(gen), '编号格式 年份-序号');

  // 新建不填编号 → 自动生成；再手动指定一个
  await mkProject(app, cookie, { name: '编号项目A' });
  const idB = await mkProject(app, cookie, { name: '编号项目B', code: '2026-999' });
  const detB = await app.inject({ method: 'GET', url: `/api/projects/${idB}`, headers: H(cookie) });
  assert.strictEqual(detB.json().project.code, '2026-999', '手动指定编号被采用');

  // 重复编号被拦截
  const dup = await app.inject({ method: 'POST', url: '/api/projects', headers: H(cookie), payload: { name: '编号重复', code: '2026-999' } });
  assert.strictEqual(dup.statusCode, 400, '重复编号被拦截');
  assert.ok(String(dup.json().error).includes('已存在'), dup.json().error);
  await app.close();
});

// ---------- 费用台账 last_pay_date ----------
test('费用台账：返回最新一笔收款流水时间', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: '流水时间项目' });
  const fr = app.db.prepare(`INSERT INTO fees(project_id,fee_name,calc_mode,fee_cents) VALUES(?,?,?,?)`).run(id, '咨询费', 'fixed', 100000);
  app.db.prepare(`INSERT INTO payments(fee_id,pay_date,amount_cents) VALUES(?,?,?)`).run(fr.lastInsertRowid, '2026-08-01', 30000);
  app.db.prepare(`INSERT INTO payments(fee_id,pay_date,amount_cents) VALUES(?,?,?)`).run(fr.lastInsertRowid, '2026-09-05', 70000);
  const led = await app.inject({ method: 'GET', url: '/api/fees/ledger', headers: H(cookie) });
  const row = led.json().items.find((x) => x.id === id);
  assert.ok(row, 'ledger 含该项目');
  assert.strictEqual(row.last_pay_date, '2026-09-05', '返回最新一笔收款时间');
  await app.close();
});
test('款项未收齐：阶段全完成后可切「待存档」，但禁止「已完结/已终止」', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: '款项未收齐项目' });
  // 直接把所有阶段标记完成，只剩款项未收齐这一条会触发的条件
  app.db.prepare(`UPDATE stages SET status='已完成' WHERE project_id=?`).run(id);
  // 一笔未收费用（1000 元 = 100000 分）
  app.db.prepare(`INSERT INTO fees(project_id,fee_name,calc_mode,fee_cents) VALUES(?,?,?,?)`).run(id, '咨询费', 'fixed', 100000);

  let r = await app.inject({ method: 'PATCH', url: `/api/projects/${id}`, headers: H(cookie), payload: { status: '待存档' } });
  assert.strictEqual(r.statusCode, 200, '阶段完成且款项未收齐：允许切「待存档」');

  r = await app.inject({ method: 'PATCH', url: `/api/projects/${id}`, headers: H(cookie), payload: { status: '已完结' } });
  assert.strictEqual(r.statusCode, 400, '款项未收齐：禁止切「已完结」');
  assert.ok(String(r.json().error).includes('收费尚未结清'), r.json().error);
  await app.close();
});

// ---------- 费用台账：最近未收到期日与到期状态 ----------
test('费用台账：返回最近未收到期日，已收清费用不参与到期日', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: '到期日项目' });
  const fr = app.db.prepare(`INSERT INTO fees(project_id,fee_name,calc_mode,fee_cents,due_date) VALUES(?,?,?,?,?)`)
    .run(id, '咨询费', 'fixed', 100000, d.addDays(d.today(), -10));
  // 另一笔较晚到期
  app.db.prepare(`INSERT INTO fees(project_id,fee_name,calc_mode,fee_cents,due_date) VALUES(?,?,?,?,?)`)
    .run(id, '咨询费', 'fixed', 50000, d.addDays(d.today(), 5));
  // 最早到期那笔已收清，则不应再作为“最近到期”
  app.db.prepare(`INSERT INTO payments(fee_id,pay_date,amount_cents) VALUES(?,?,?)`)
    .run(fr.lastInsertRowid, d.today(), 100000);
  let led = await app.inject({ method: 'GET', url: '/api/fees/ledger', headers: H(cookie) });
  let row = led.json().items.find((x) => x.id === id);
  assert.ok(row, 'ledger 含项目');
  assert.strictEqual(row.next_due_date, d.addDays(d.today(), 5), '取未收清费用中最早的到期日');
  assert.strictEqual(row.due_days, 5, '距今天数');
  assert.strictEqual(row.is_overdue, false);
  assert.strictEqual(row.due_soon, true);

  // 收清另一笔后项目已收清，不再有最近到期
  const fr2 = app.db.prepare(`SELECT id FROM fees WHERE project_id=? ORDER BY id DESC LIMIT 1`).get(id);
  app.db.prepare(`INSERT INTO payments(fee_id,pay_date,amount_cents) VALUES(?,?,?)`).run(fr2.id, d.today(), 50000);
  led = await app.inject({ method: 'GET', url: '/api/fees/ledger', headers: H(cookie) });
  row = led.json().items.find((x) => x.id === id);
  assert.strictEqual(row.next_due_date, null);
  assert.strictEqual(row.due_days, null);
  await app.close();
});
