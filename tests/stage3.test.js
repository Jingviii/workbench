'use strict';

// 阶段3 测试：项目 CRUD / 派生字段 / 搜索筛选排序 / 看板跳跃 / 软删除还原 / 经办子表 / 坏账开关
// 覆盖 AC-4.1~4.20（不含需要字典接口的 AC-4.20，其字典在阶段6）与 R14/R15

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-stage3-'));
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

test('AC-4.1 委托 2026-09-01 + 时限 15 天 -> 应完成日期 2026-09-16，且自动生成七阶段', async () => {
  const { app, cookie } = await setup();
  const id = await createProject(app, cookie, { name: '测试项目A', entrust_date: '2026-09-01', deadline_days: 15 });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie } });
  const p = det.json().project;
  assert.strictEqual(p.deadline_date, '2026-09-16');
  assert.strictEqual(det.json().stages.length, 7, '按新阶段模板自动生成七阶段');
  assert.strictEqual(det.json().stages[0].name, '接收', '首节点为接收');
  const y = new Date().getFullYear();
  assert.ok(new RegExp('^' + y + '-001$').test(p.code), `编号规则 年份-001，实际 ${p.code}`);
  // 阶段已按权重排期
  const last = det.json().stages[6];
  assert.strictEqual(last.plan_date, '2026-09-16', '最后阶段与应完成日对齐');
  await app.close();
});

test('AC-4.2 派生字段：核减额/核减率/单方造价', async () => {
  const { app, cookie } = await setup();
  const id = await createProject(app, cookie, {
    name: '项目B', submit_amount: 1200000, audit_amount: 1000000, area_m2: 5000,
  });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie } });
  const p = det.json().project;
  assert.strictEqual(p.cut_cents, 20000000, '核减额 20 万元 = 20000000 分');
  assert.strictEqual(p.cut_rate, 16.67);
  assert.strictEqual(p.unit_price, 200);
  await app.close();
});

test('AC-4.3/4.4 跨月与闰年（接口层）', async () => {
  const { app, cookie } = await setup();
  const a = await createProject(app, cookie, { name: '跨月', entrust_date: '2026-01-20', deadline_days: 20 });
  let det = await app.inject({ method: 'GET', url: `/api/projects/${a}`, headers: { cookie } });
  assert.strictEqual(det.json().project.deadline_date, '2026-02-09');

  const b = await createProject(app, cookie, { name: '闰年', entrust_date: '2028-02-27', deadline_days: 3 });
  det = await app.inject({ method: 'GET', url: `/api/projects/${b}`, headers: { cookie } });
  assert.strictEqual(det.json().project.deadline_date, '2028-03-01');
  await app.close();
});

test('AC-4.5 看板跳跃推进：中间阶段一并标记完成（C3/R15）', async () => {
  const { app, cookie } = await setup();
  const id = await createProject(app, cookie, { name: '跳跃', entrust_date: '2026-09-01', deadline_days: 15 });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie } });
  const stages = det.json().stages;
  const target = stages.find((s) => s.name === '调整稿');
  const res = await app.inject({ method: 'POST', url: `/api/projects/${id}/stage`, headers: { cookie }, payload: { stage_id: target.id } });
  assert.strictEqual(res.statusCode, 200);
  const det2 = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie } });
  const st2 = det2.json().stages;
  const done = st2.filter((s) => s.status === '已完成');
  assert.deepStrictEqual(done.map((s) => s.name).sort(), ['接收', '进行中', '初稿'].sort(), '中间阶段一并完成');
  assert.strictEqual(st2.find((s) => s.id === target.id).status, '进行中');
  assert.strictEqual(det2.json().project.current_stage_id, target.id);
  await app.close();
});

test('AC-4.6/4.13/4.14 搜索单位/区域/文号', async () => {
  const { app, cookie } = await setup();
  await createProject(app, cookie, { name: 'P1', client_unit: '某某集团', region: '高新区', report_no: 'ZA-2026-001' });
  await createProject(app, cookie, { name: 'P2', client_unit: '另一个公司', region: '经开区' });

  let r = await app.inject({ method: 'GET', url: '/api/projects?q=' + encodeURIComponent('某某集团'), headers: { cookie } });
  assert.strictEqual(r.json().items.length, 1);
  r = await app.inject({ method: 'GET', url: '/api/projects?region=' + encodeURIComponent('高新区'), headers: { cookie } });
  assert.strictEqual(r.json().items.length, 1);
  r = await app.inject({ method: 'GET', url: '/api/projects?q=' + encodeURIComponent('ZA-2026-001'), headers: { cookie } });
  assert.strictEqual(r.json().items.length, 1);
  await app.close();
});

test('AC-4.9 排序：审定造价空值排末尾', async () => {
  const { app, cookie } = await setup();
  await createProject(app, cookie, { name: '有价', audit_amount: 1000 });
  await createProject(app, cookie, { name: '无价' });
  const r = await app.inject({ method: 'GET', url: '/api/projects?sort=audit_amount&dir=desc', headers: { cookie } });
  const items = r.json().items;
  assert.strictEqual(items[0].name, '有价');
  assert.strictEqual(items[1].name, '无价', '空值排末尾');
  await app.close();
});

test('AC-4.8/4.19 软删除→回收站→还原（级联数据与经办顺序不丢）', async () => {
  const { app, cookie } = await setup();
  const id = await createProject(app, cookie, { name: '要删的项目' });
  await app.inject({ method: 'POST', url: `/api/projects/${id}/handlers`, headers: { cookie }, payload: { major_type: '安装', handler_name: '李工' } });
  await app.inject({ method: 'POST', url: `/api/projects/${id}/handlers`, headers: { cookie }, payload: { major_type: '市政', handler_name: '王工' } });

  await app.inject({ method: 'DELETE', url: `/api/projects/${id}`, headers: { cookie } });
  let list = await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie } });
  assert.strictEqual(list.json().items.length, 0, '软删除后列表不可见');

  const recycle = await app.inject({ method: 'GET', url: '/api/projects/recycle', headers: { cookie } });
  assert.strictEqual(recycle.json().items.length, 1);

  await app.inject({ method: 'POST', url: `/api/projects/${id}/restore`, headers: { cookie } });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie } });
  assert.strictEqual(det.json().handlers.length, 2, '经办两行恢复');
  assert.deepStrictEqual(det.json().handlers.map((h) => h.handler_name), ['李工', '王工'], '顺序不变');
  assert.strictEqual(det.json().stages.length, 7, '阶段级联恢复');
  await app.close();
});

test('AC-4.10 三个新字段留空显示破折号（列表返回 null 由前端渲染 —）', async () => {
  const { app, cookie } = await setup();
  const id = await createProject(app, cookie, { name: '空字段' });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie } });
  const p = det.json().project;
  assert.strictEqual(p.report_no, null);
  assert.strictEqual(p.region, null);
  await app.close();
});

test('AC-4.11 报告文号重复仅提示不拦截', async () => {
  const { app, cookie } = await setup();
  await createProject(app, cookie, { name: 'A', report_no: 'ZA-2026-088' });
  const chk = await app.inject({ method: 'GET', url: '/api/projects/check-report-no?no=' + encodeURIComponent('ZA-2026-088'), headers: { cookie } });
  assert.strictEqual(chk.json().exists, true);
  // 仍能再建一个同文号项目
  const id = await createProject(app, cookie, { name: 'B', report_no: 'ZA-2026-088' });
  assert.ok(id);
  await app.close();
});

test('AC-4.12 区域自动补全候选', async () => {
  const { app, cookie } = await setup();
  await createProject(app, cookie, { name: 'A', region: '高新区' });
  await createProject(app, cookie, { name: 'B', region: '经开区' });
  const r = await app.inject({ method: 'GET', url: '/api/projects/autocomplete?field=region&q=' + encodeURIComponent('高'), headers: { cookie } });
  assert.ok(r.json().items.includes('高新区'));
  await app.close();
});

test('AC-4.17 按专业类别/姓名搜索经办人', async () => {
  const { app, cookie } = await setup();
  const id = await createProject(app, cookie, { name: '有经办' });
  await app.inject({ method: 'POST', url: `/api/projects/${id}/handlers`, headers: { cookie }, payload: { major_type: '安装', handler_name: '李工' } });
  const r1 = await app.inject({ method: 'GET', url: '/api/projects?q=' + encodeURIComponent('李工'), headers: { cookie } });
  assert.strictEqual(r1.json().items.length, 1);
  const r2 = await app.inject({ method: 'GET', url: '/api/projects?q=' + encodeURIComponent('安装'), headers: { cookie } });
  assert.strictEqual(r2.json().items.length, 1);
  await app.close();
});

test('AC-4.18 删除其中一行经办', async () => {
  const { app, cookie } = await setup();
  const id = await createProject(app, cookie, { name: 'X' });
  const h1 = await app.inject({ method: 'POST', url: `/api/projects/${id}/handlers`, headers: { cookie }, payload: { major_type: '安装', handler_name: '李工' } });
  await app.inject({ method: 'POST', url: `/api/projects/${id}/handlers`, headers: { cookie }, payload: { major_type: '市政', handler_name: '王工' } });
  await app.inject({ method: 'DELETE', url: `/api/handlers/${h1.json().id}`, headers: { cookie } });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie } });
  assert.strictEqual(det.json().handlers.length, 1);
  assert.strictEqual(det.json().handlers[0].handler_name, '王工');
  await app.close();
});

test('AC-6.16/R14 标记坏账：项目自身金额不变，列表可筛', async () => {
  const { app, cookie } = await setup();
  const id = await createProject(app, cookie, { name: '坏账项目' });
  await app.inject({ method: 'PATCH', url: `/api/projects/${id}/bad-debt`, headers: { cookie }, payload: { is_bad_debt: true } });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie } });
  assert.strictEqual(det.json().project.is_bad_debt, true);
  assert.ok(det.json().project.bad_debt_at, '记录坏账时间');

  const r = await app.inject({ method: 'GET', url: '/api/projects?bad=1', headers: { cookie } });
  assert.strictEqual(r.json().items.length, 1);
  // 取消
  await app.inject({ method: 'PATCH', url: `/api/projects/${id}/bad-debt`, headers: { cookie }, payload: { is_bad_debt: false } });
  const r2 = await app.inject({ method: 'GET', url: '/api/projects?bad=1', headers: { cookie } });
  assert.strictEqual(r2.json().items.length, 0);
  await app.close();
});

test('AC-5.1 套用资料模板 + 新建自动放入默认资料（2d）', async () => {
  const { app, cookie } = await setup();
  // 新建结算审核项目：自动按 doc_tpl_settle 放入 11 项默认资料
  const id = await createProject(app, cookie, { name: '结算项目', project_type: '结算审核' });
  let det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie } });
  assert.strictEqual(det.json().docItems.length, 11, '结算类自动放入 11 项默认资料');
  assert.ok(det.json().docItems.some((d) => d.name === '结算送审光盘'), '含结算送审光盘');

  // 套用 doc_tpl 模板继续追加
  app.db.prepare(`INSERT INTO dict_items(category,value,parent,sort_order,created_at) VALUES('doc_tpl','送审结算书','结算审核',0,'2026-09-01 00:00:00')`).run();
  app.db.prepare(`INSERT INTO dict_items(category,value,parent,sort_order,created_at) VALUES('doc_tpl','竣工图纸','结算审核',1,'2026-09-01 00:00:00')`).run();
  const r = await app.inject({ method: 'POST', url: `/api/projects/${id}/docs/apply-template`, headers: { cookie } });
  assert.strictEqual(r.json().applied, 2);
  det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie } });
  assert.strictEqual(det.json().docItems.length, 13, '追加后共 13 项');

  // 预算类只自动放施工图 1 项；其他类型留空
  const b = await createProject(app, cookie, { name: '预算项目', project_type: '预算编制' });
  const detB = await app.inject({ method: 'GET', url: `/api/projects/${b}`, headers: { cookie } });
  assert.strictEqual(detB.json().docItems.length, 1, '预算类默认只有施工图');
  const o = await createProject(app, cookie, { name: '其他类型项目', project_type: '全过程咨询' });
  const detO = await app.inject({ method: 'GET', url: `/api/projects/${o}`, headers: { cookie } });
  assert.strictEqual(detO.json().docItems.length, 0, '其他类型默认不放资料');
  await app.close();
});

test('AC-4.7 筛选缺资料', async () => {
  const { app, cookie } = await setup();
  const a = await createProject(app, cookie, { name: '缺资料' });
  await createProject(app, cookie, { name: '不缺' });
  await app.inject({ method: 'POST', url: `/api/projects/${a}/docs`, headers: { cookie }, payload: { name: '施工合同', is_required: true } });
  const r = await app.inject({ method: 'GET', url: '/api/projects?missing=1', headers: { cookie } });
  assert.strictEqual(r.json().items.length, 1);
  assert.strictEqual(r.json().items[0].name, '缺资料');
  // 勾选收到后消失
  const docs = await app.inject({ method: 'GET', url: `/api/projects/${a}`, headers: { cookie } });
  await app.inject({ method: 'PATCH', url: `/api/docs/${docs.json().docItems[0].id}`, headers: { cookie }, payload: { received: true } });
  const r2 = await app.inject({ method: 'GET', url: '/api/projects?missing=1', headers: { cookie } });
  assert.strictEqual(r2.json().items.length, 0);
  await app.close();
});
