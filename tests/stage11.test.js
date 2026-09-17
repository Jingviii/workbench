'use strict';

// v11 相关：阶段字典按类别拆三套 + 看板按类别切换/隐藏终态/缺件标注；字典置顶/拖动排序

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const svc = require('../server/lib/projectService.js');
const d = require('../server/lib/date.js');
const { buildApp } = require('../server/index.js');

const PWD = 'test-pass-123';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-stage11-'));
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

function pngBody(bytes) {
  const boundary = '----zj11';
  const parts = [];
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="icon.png"\r\nContent-Type: image/png\r\n\r\n`));
  parts.push(Buffer.from(bytes));
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

async function mkProject(app, cookie, body) {
  const r = await app.inject({ method: 'POST', url: '/api/projects', headers: H(cookie), payload: body });
  assert.strictEqual(r.statusCode, 200, JSON.stringify(r.json()));
  return r.json().id;
}

const flatten = (b) => b.columns.flatMap((c) => c.projects);

// ---------- 阶段归属 ----------
test('stageCategory：预算审核→audit / 结算编制→compile / 未知→custom', () => {
  assert.strictEqual(svc.stageCategory('预算审核', true), 'stage_tpl_audit');
  assert.strictEqual(svc.stageCategory('结算审核', true), 'stage_tpl_audit');
  assert.strictEqual(svc.stageCategory('预算编制', true), 'stage_tpl_compile');
  assert.strictEqual(svc.stageCategory('结算编制', true), 'stage_tpl_compile');
  assert.strictEqual(svc.stageCategory('房屋鉴定', true), 'stage_tpl_custom');
  assert.strictEqual(svc.stageCategory('', true), 'stage_tpl_custom');
  // 非主办：编制/审核用 nonlead 模板，自定义不变
  assert.strictEqual(svc.stageCategory('预算审核', false), 'stage_tpl_audit_nonlead');
  assert.strictEqual(svc.stageCategory('预算编制', false), 'stage_tpl_compile_nonlead');
  assert.strictEqual(svc.stageCategory('房屋鉴定', false), 'stage_tpl_custom');
});

// ---------- 看板：按类别筛选 + 隐藏终态 ----------
test('看板：按类别筛选项目，且隐藏待存档/待结算/已完结/已终止', async () => {
  const { app, cookie } = await setup();
  const pAudit = await mkProject(app, cookie, { name: '审核A', project_type: '结算审核', status: '进行中', is_lead: 1 });
  const pCompile = await mkProject(app, cookie, { name: '编制B', project_type: '预算编制', status: '进行中', is_lead: 1 });
  const pCustom = await mkProject(app, cookie, { name: '自定C', project_type: '其他', status: '进行中', is_lead: 1 });
  await mkProject(app, cookie, { name: '审核待存档', project_type: '结算审核', status: '待存档', is_lead: 1 });
  await mkProject(app, cookie, { name: '审核已终止', project_type: '结算审核', status: '已终止', is_lead: 1 });
  await mkProject(app, cookie, { name: '审核待结算', project_type: '预算审核', status: '待结算', is_lead: 1 });
  await mkProject(app, cookie, { name: '审核已完结', project_type: '预算审核', status: '已完结', is_lead: 1 });

  const audit = await app.inject({ method: 'GET', url: '/api/projects/board?cat=audit_lead', headers: H(cookie) });
  const ba = audit.json();
  assert.strictEqual(ba.cat, 'audit_lead');
  const idsA = flatten(ba).map((p) => p.id);
  assert.ok(idsA.includes(pAudit), '应含审核类项目');
  assert.ok(!idsA.includes(pCompile), '不应含编制类项目');
  assert.ok(!idsA.includes(pCustom), '不应含自定义类项目');
  const namesA = flatten(ba).map((p) => p.name);
  // 待存档/待结算/已完结/已终止 都不进看板
  for (const t of ['审核已终止', '审核已完结', '审核待存档', '审核待结算']) {
    assert.ok(!namesA.includes(t), `${t} 不应出现在看板`);
  }

  const compile = await app.inject({ method: 'GET', url: '/api/projects/board?cat=compile_lead', headers: H(cookie) });
  const idsB = flatten(compile.json()).map((p) => p.id);
  assert.ok(idsB.includes(pCompile));
  assert.ok(!idsB.includes(pAudit) && !idsB.includes(pCustom));

  const custom = await app.inject({ method: 'GET', url: '/api/projects/board?cat=custom', headers: H(cookie) });
  const idsC = flatten(custom.json()).map((p) => p.id);
  assert.ok(idsC.includes(pCustom));
  assert.ok(!idsC.includes(pAudit) && !idsC.includes(pCompile));

  // 默认 cat=audit_lead
  const dflt = await app.inject({ method: 'GET', url: '/api/projects/board', headers: H(cookie) });
  assert.ok(dflt.json().columns.length > 0, '看板应有阶段列');

  await app.close();
});

// ---------- 看板：缺件标注 ----------
test('看板：缺资料项目卡带 missing_docs 计数', async () => {
  const { app, cookie } = await setup();
  // 用自定义类别项目（无结算模板的默认资料），便于精确计数
  const id = await mkProject(app, cookie, { name: '缺件项目', project_type: '其他', status: '进行中', is_lead: 1 });
  await app.inject({ method: 'POST', url: `/api/projects/${id}/docs`, headers: H(cookie), payload: { name: '合同', is_required: true } });
  const r = await app.inject({ method: 'GET', url: '/api/projects/board?cat=custom', headers: H(cookie) });
  const item = flatten(r.json()).find((p) => p.id === id);
  assert.ok(item, '项目应在看板内');
  assert.strictEqual(item.missing_docs, 1, '缺件应为 1');
  await app.close();
});

// ---------- 字典：一键置顶 ----------
test('字典：一键置顶把该项移到同类别的队首', async () => {
  const { app, cookie } = await setup();
  const cat = 'region';
  for (const v of ['A', 'B', 'C', 'D']) {
    await app.inject({ method: 'POST', url: '/api/settings/dict', headers: H(cookie), payload: { category: cat, value: v } });
  }
  const order0 = app.db.prepare(`SELECT id,value FROM dict_items WHERE category=? ORDER BY sort_order,id`).all(cat)
    .map((x) => x.value);
  assert.deepStrictEqual(order0, ['A', 'B', 'C', 'D']);
  const d = app.db.prepare(`SELECT id FROM dict_items WHERE category=? AND value='D'`).get(cat);

  const r = await app.inject({ method: 'POST', url: `/api/dict/${d.id}/top`, headers: H(cookie) });
  assert.strictEqual(r.statusCode, 200);
  const order1 = app.db.prepare(`SELECT value FROM dict_items WHERE category=? ORDER BY sort_order,id`).all(cat)
    .map((x) => x.value);
  assert.deepStrictEqual(order1, ['D', 'A', 'B', 'C']);

  // 已在队首再置顶：顺序不变
  await app.inject({ method: 'POST', url: `/api/dict/${d.id}/top`, headers: H(cookie) });
  const order2 = app.db.prepare(`SELECT value FROM dict_items WHERE category=? ORDER BY sort_order,id`).all(cat)
    .map((x) => x.value);
  assert.deepStrictEqual(order2, ['D', 'A', 'B', 'C']);
  await app.close();
});

// ---------- 字典：拖动排序（批量 reorder） ----------
test('字典：reorder 按给定顺序批量重写 sort_order', async () => {
  const { app, cookie } = await setup();
  const cat = 'region';
  for (const v of ['A', 'B', 'C', 'D']) {
    await app.inject({ method: 'POST', url: '/api/settings/dict', headers: H(cookie), payload: { category: cat, value: v } });
  }
  const rows = app.db.prepare(`SELECT id,value FROM dict_items WHERE category=? ORDER BY sort_order,id`).all(cat);
  const by = (v) => rows.find((x) => x.value === v).id;
  // 目标顺序 C,D,A,B
  const ids = [by('C'), by('D'), by('A'), by('B')];
  const r = await app.inject({ method: 'POST', url: '/api/dict/reorder', headers: H(cookie), payload: { category: cat, ids } });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.json().count, 4);
  const after = app.db.prepare(`SELECT value FROM dict_items WHERE category=? ORDER BY sort_order,id`).all(cat)
    .map((x) => x.value);
  assert.deepStrictEqual(after, ['C', 'D', 'A', 'B']);

  // 混入不属于该类别的 id 应被拒绝
  const otherCat = app.db.prepare(`SELECT id FROM dict_items WHERE category='project_status'`).get();
  const bad = await app.inject({ method: 'POST', url: '/api/dict/reorder', headers: H(cookie),
    payload: { category: cat, ids: [...ids, otherCat.id] } });
  assert.strictEqual(bad.statusCode, 400);
  await app.close();
});

// ---------- 工作台品牌图标：上传到服务器、覆盖旧图、删除 ----------
test('品牌图标：上传到服务器、重复上传覆盖旧图、删除后不可读', async () => {
  const { app, cookie } = await setup();
  const one = Buffer.from('PNGDATA-one');
  const two = Buffer.from('PNGDATA-two');

  let r = await app.inject({ method: 'GET', url: '/api/settings/brand-icon', headers: H(cookie) });
  assert.strictEqual(r.statusCode, 404, '未上传时不可读');

  const up1 = pngBody(one);
  r = await app.inject({ method: 'PUT', url: '/api/settings/brand-icon', headers: { ...H(cookie), 'content-type': up1.contentType }, payload: up1.body });
  assert.strictEqual(r.statusCode, 200);

  r = await app.inject({ method: 'GET', url: '/api/settings/brand-icon', headers: H(cookie) });
  assert.strictEqual(r.statusCode, 200);
  assert.ok((r.headers['content-type'] || '').includes('image/png'));
  assert.strictEqual(r.rawPayload.toString(), one.toString(), '读到上传的图标');

  // 再次上传 → 覆盖旧图
  const up2 = pngBody(two);
  await app.inject({ method: 'PUT', url: '/api/settings/brand-icon', headers: { ...H(cookie), 'content-type': up2.contentType }, payload: up2.body });
  r = await app.inject({ method: 'GET', url: '/api/settings/brand-icon', headers: H(cookie) });
  assert.strictEqual(r.rawPayload.toString(), two.toString(), '重复上传覆盖旧图');

  r = await app.inject({ method: 'DELETE', url: '/api/settings/brand-icon', headers: H(cookie) });
  assert.strictEqual(r.statusCode, 200);
  r = await app.inject({ method: 'GET', url: '/api/settings/brand-icon', headers: H(cookie) });
  assert.strictEqual(r.statusCode, 404, '删除后不可读');
  await app.close();
});

// ---------- 业务规则：初稿已完成 → 不再标超期 ----------
test('业务规则：初稿阶段已完成 → stage_done=1；未完成 → 0', async () => {
  const { app, cookie } = await setup();
  const done = await mkProject(app, cookie, { name: '初稿已完成项目', project_type: '结算审核', status: '进行中', is_lead: 1 });
  const notDone = await mkProject(app, cookie, { name: '初稿未完成项目', project_type: '结算审核', status: '进行中', is_lead: 1 });

  const det = await app.inject({ method: 'GET', url: `/api/projects/${done}`, headers: H(cookie) });
  const init = det.json().stages.find((s) => s.name === '初稿');
  await app.inject({ method: 'PATCH', url: `/api/stages/${init.id}`, headers: H(cookie), payload: { status: '已完成' } });

  const list = await app.inject({ method: 'GET', url: '/api/projects', headers: H(cookie) });
  const items = list.json().items;
  assert.strictEqual(items.find((x) => x.id === done).stage_done, 1, '初稿已完成 → stage_done=1');
  assert.strictEqual(items.find((x) => x.id === notDone).stage_done, 0, '初稿未完成 → stage_done=0');

  // 看板同样带 stage_done
  const board = await app.inject({ method: 'GET', url: '/api/projects/board?cat=audit_lead', headers: H(cookie) });
  const bd = flatten(board.json()).find((p) => p.id === done);
  assert.strictEqual(bd.stage_done, 1);
  await app.close();
});

// ---------- 超期预警：筛选 + 首页计数 ----------
test('超期预警：7天内与已超期筛选及首页计数（初稿已完成不算）', async () => {
  const { app, cookie } = await setup();
  const today = d.today();
  await mkProject(app, cookie, { name: '超期项目', project_type: '结算审核', deadline_date: d.addDays(today, -2), status: '进行中' });
  await mkProject(app, cookie, { name: '近到期项目', project_type: '结算审核', deadline_date: d.addDays(today, 3), status: '进行中' });
  await mkProject(app, cookie, { name: '远期项目', project_type: '结算审核', deadline_date: d.addDays(today, 10), status: '进行中' });
  // 超期但初稿已完成 → 不算预警（即使完成日晚于应完成日也不算）
  const doneId = await mkProject(app, cookie, { name: '超期但初稿已完成', project_type: '结算审核', deadline_date: d.addDays(today, -2), status: '进行中' });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${doneId}`, headers: H(cookie) });
  const chugao = det.json().stages.find((s) => s.name === '初稿');
  await app.inject({ method: 'PATCH', url: `/api/stages/${chugao.id}`, headers: H(cookie), payload: { status: '已完成', actual_date: today } });

  // 无初稿节点、过了应完成日、但所有阶段已完成 → 不算超期
  const noChugaoId = await mkProject(app, cookie, { name: '无初稿但全完成', project_type: '结算审核', deadline_date: d.addDays(today, -2), status: '进行中' });
  const noChugaoDet = await app.inject({ method: 'GET', url: `/api/projects/${noChugaoId}`, headers: H(cookie) });
  const noChugaoStages = noChugaoDet.json().stages;
  const noChugao = noChugaoStages.find((s) => s.name === '初稿');
  // 先把所有非初稿阶段标记完成
  for (const s of noChugaoStages) {
    if (s.name !== '初稿') {
      await app.inject({ method: 'PATCH', url: `/api/stages/${s.id}`, headers: H(cookie), payload: { status: '已完成', actual_date: d.addDays(today, -3) } });
    }
  }
  // 再删除初稿节点
  await app.inject({ method: 'DELETE', url: `/api/stages/${noChugao.id}`, headers: H(cookie) });

  const overdue = await app.inject({ method: 'GET', url: '/api/projects?alert=overdue', headers: H(cookie) });
  const onames = overdue.json().items.map((x) => x.name);
  assert.ok(onames.includes('超期项目'), '已超期筛选应含超期项目');
  assert.ok(!onames.includes('近到期项目'), '已超期不含近到期');
  assert.ok(!onames.includes('超期但初稿已完成'), '初稿已完成的不算已超期');
  assert.ok(!onames.includes('无初稿但全完成'), '无初稿但全部阶段完成不算已超期');

  const due7 = await app.inject({ method: 'GET', url: '/api/projects?alert=7d', headers: H(cookie) });
  const dnames = due7.json().items.map((x) => x.name);
  assert.ok(dnames.includes('近到期项目'), '7天内筛选应含近到期');
  assert.ok(!dnames.includes('超期项目') && !dnames.includes('远期项目'), '7天内不含已超期/远期');

  const summary = await app.inject({ method: 'GET', url: '/api/home/summary', headers: H(cookie) });
  const st = summary.json().stats;
  assert.strictEqual(st.alert_overdue, 1, '已超期=1（exclude初稿已完成、无初稿全完成）');
  assert.strictEqual(st.alert_due7, 1, '7天内=1');
  await app.close();
});

// ---------- 自定义数据卡片：CRUD + 自动计数 ----------
test('自定义数据卡片：新增/修改/删除并自动统计项目数', async () => {
  const { app, cookie } = await setup();
  await mkProject(app, cookie, { name: '预1', project_type: '预算编制', status: '进行中' });
  await mkProject(app, cookie, { name: '预2', project_type: '预算编制', status: '进行中' });
  await mkProject(app, cookie, { name: '审1', project_type: '预算审核', status: '进行中' });

  const add = await app.inject({ method: 'POST', url: '/api/custom-cards', headers: H(cookie), payload: { name: '预算编制项目', field: 'project_type', value: '预算编制' } });
  assert.strictEqual(add.statusCode, 200);
  const id = add.json().id;

  const list = await app.inject({ method: 'GET', url: '/api/custom-cards', headers: H(cookie) });
  const card = list.json().items.find((x) => x.id === id);
  assert.strictEqual(card.count, 2, '自动统计字段匹配的项目数');

  const summary = await app.inject({ method: 'GET', url: '/api/home/summary', headers: H(cookie) });
  assert.strictEqual(summary.json().customCards.find((x) => x.id === id).count, 2);

  await app.inject({ method: 'PATCH', url: `/api/custom-cards/${id}`, headers: H(cookie), payload: { name: '预算类', field: 'project_type', value: '预算审核' } });
  let l2 = await app.inject({ method: 'GET', url: '/api/custom-cards', headers: H(cookie) });
  assert.strictEqual(l2.json().items.find((x) => x.id === id).count, 1);

  await app.inject({ method: 'DELETE', url: `/api/custom-cards/${id}`, headers: H(cookie) });
  l2 = await app.inject({ method: 'GET', url: '/api/custom-cards', headers: H(cookie) });
  assert.ok(!l2.json().items.some((x) => x.id === id), '删除后列表不含');
  await app.close();
});

// ---------- 今天要处理：完成后仍保留在已完成组 ----------
test('首页今天要处理：完成事项保留在 done 组（可取消）', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: '计划P', project_type: '结算审核', status: '进行中' });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: H(cookie) });
  const stage = det.json().stages[0];
  await app.inject({ method: 'POST', url: '/api/todos/from-stage', headers: H(cookie), payload: { stage_id: stage.id, plan_date: d.today() } });

  let sum = await app.inject({ method: 'GET', url: '/api/home/summary', headers: H(cookie) });
  const all = [...Object.values(sum.json().groups).flat()];
  const t = all.find((x) => x.source_id === stage.id);
  assert.ok(t && t.done === 0, '未完成时在待处理');

  await app.inject({ method: 'PATCH', url: `/api/todos/${t.id}`, headers: H(cookie), payload: { done: true } });
  sum = await app.inject({ method: 'GET', url: '/api/home/summary', headers: H(cookie) });
  assert.strictEqual(sum.json().groups.done.length, 1, '完成后保留在已完成组');
  await app.close();
});

// ---------- 进度节点加入计划：可选某一天 ----------
test('加入计划：from-stage 支持 plan_date', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: '计划P2', project_type: '结算审核', status: '进行中' });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: H(cookie) });
  const stage = det.json().stages[0];
  const plan = d.addDays(d.today(), 3);
  const r = await app.inject({ method: 'POST', url: '/api/todos/from-stage', headers: H(cookie), payload: { stage_id: stage.id, plan_date: plan } });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.json().duplicated, false);
  const todo = app.db.prepare(`SELECT * FROM todos WHERE source_id=?`).get(stage.id);
  assert.strictEqual(todo.plan_date, plan, '计划日期写入指定天数');
  await app.close();
});

// ---------- 节点事项当天完成进入往期 ----------
test('往期日程：节点事项今天勾选完成也会出现在往期', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: '今日节点事项', project_type: '结算审核', status: '进行中' });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: H(cookie) });
  const stage = det.json().stages[0];
  await app.inject({ method: 'POST', url: '/api/todos/from-stage', headers: H(cookie), payload: { stage_id: stage.id, plan_date: d.today() } });
  const t = app.db.prepare(`SELECT id FROM todos WHERE source_id=?`).get(stage.id);
  await app.inject({ method: 'PATCH', url: `/api/todos/${t.id}`, headers: H(cookie), payload: { done: true } });

  const past = await app.inject({ method: 'GET', url: '/api/todos?mode=past', headers: H(cookie) });
  const inPast = past.json().items.some((x) => x.source_id === stage.id && x.done === 1);
  assert.ok(inPast, '完成后的节点事项应出现在往期日程');
  await app.close();
});

// ---------- 待存档：项目状态为「待存档」 ----------
test('待存档：状态为待存档计入，其他状态不算', async () => {
  const { app, cookie } = await setup();
  const make = async (name, status) => {
    return await mkProject(app, cookie, { name, project_type: '结算审核', status });
  };
  const idArch = await make('待存档项目', '待存档');
  const idDone = await make('进行中项目', '进行中');

  const summary = await app.inject({ method: 'GET', url: '/api/home/summary', headers: H(cookie) });
  assert.strictEqual(summary.json().stats.to_archive, 1, '待存档=1');

  const r = await app.inject({ method: 'GET', url: '/api/projects?toarchive=1', headers: H(cookie) });
  const ids = r.json().items.map((x) => x.id);
  assert.ok(ids.includes(idArch), '筛选应含待存档项目');
  assert.ok(!ids.includes(idDone), '筛选不含进行中项目');
  await app.close();
});

// ---------- 自定义卡片：进度节点字段 ----------
test('自定义卡片：进度节点字段统计当前停留节点', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: '报告节点项目', project_type: '结算审核', status: '进行中', is_lead: 1 });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: H(cookie) });
  const baogao = det.json().stages.find((s) => s.name === '报告');
  app.db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(baogao.id, id);
  await app.inject({ method: 'POST', url: '/api/custom-cards', headers: H(cookie), payload: { name: '报告节点', field: 'stage', value: '报告' } });
  const list = await app.inject({ method: 'GET', url: '/api/custom-cards', headers: H(cookie) });
  const card = list.json().items.find((x) => x.field === 'stage');
  assert.strictEqual(card.count, 1, '统计当前停在报告节点的项目数=1');
  await app.close();
});

// ---------- 费用台账：只显示有费用记录的项目 ----------
test('费用台账：只显示填过费用的项目；收清后 unpaid=0', async () => {
  const { app, cookie } = await setup();
  await mkProject(app, cookie, { name: '无费用', project_type: '结算审核', status: '进行中' });
  const withFee = await mkProject(app, cookie, { name: '有费用', project_type: '结算审核', status: '进行中' });
  await app.inject({ method: 'POST', url: `/api/projects/${withFee}/fees`, headers: H(cookie), payload: { fee_name: '咨询费', calc_mode: 'fixed', fee_cents: 100 } });

  let ledger = (await app.inject({ method: 'GET', url: '/api/fees/ledger', headers: H(cookie) })).json();
  const names = ledger.items.map((x) => x.name);
  assert.ok(names.includes('有费用'), '含填过费用的项目');
  assert.ok(!names.includes('无费用'), '不显示未填费用的项目');

  const fee = app.db.prepare('SELECT id FROM fees WHERE project_id=?').get(withFee);
  await app.inject({ method: 'POST', url: `/api/fees/${fee.id}/payments`, headers: H(cookie), payload: { amount: 100, pay_date: d.today() } });
  ledger = (await app.inject({ method: 'GET', url: '/api/fees/ledger', headers: H(cookie) })).json();
  assert.strictEqual(ledger.items.find((x) => x.id === withFee).unpaid, 0, '收清后 unpaid=0');
  await app.close();
});

// ---------- 已完结台账：只收"已完结/已终止"，待存档不进档案 ----------
test('已完结：待存档留在主列表，?archived=1 只含已完结/已终止', async () => {
  const { app, cookie } = await setup();
  await mkProject(app, cookie, { name: '已完结项目', project_type: '结算审核', status: '已完结' });
  await mkProject(app, cookie, { name: '进行中项目', project_type: '结算审核', status: '进行中' });
  await mkProject(app, cookie, { name: '待存档项目', project_type: '结算审核', status: '待存档' });
  const list = (await app.inject({ method: 'GET', url: '/api/projects', headers: H(cookie) })).json();
  const names = list.items.map((x) => x.name);
  assert.ok(names.includes('进行中项目'), '主列表含进行中');
  assert.ok(names.includes('待存档项目'), '待存档仍在主列表');
  assert.ok(!names.includes('已完结项目'), '主列表不含已完结');

  const arc = (await app.inject({ method: 'GET', url: '/api/projects?archived=1', headers: H(cookie) })).json();
  const anames = arc.items.map((x) => x.name);
  assert.ok(anames.includes('已完结项目'), 'archived=1 含已完结');
  assert.ok(!anames.includes('进行中项目'), 'archived=1 不含进行中');
  assert.ok(!anames.includes('待存档项目'), 'archived=1 不含待存档');
  await app.close();
});

// ---------- 已完结/已终止 限制：有未完成节点或未结清收费禁止，除非标记坏账 ----------
test('已完结/已终止：未完成/未结清禁止，标记坏账后可转', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: '未完成项目', project_type: '结算审核', status: '进行中' });
  // 有未完成阶段 → 不能转已完结 / 已终止
  let r = await app.inject({ method: 'PATCH', url: `/api/projects/${id}`, headers: H(cookie), payload: { status: '已完结' } });
  assert.strictEqual(r.statusCode, 400, '有未完成节点不能转已完结');
  assert.ok(r.json().error.includes('坏账'), '提示先标记坏账');
  r = await app.inject({ method: 'PATCH', url: `/api/projects/${id}`, headers: H(cookie), payload: { status: '已终止' } });
  assert.strictEqual(r.statusCode, 400, '有未完成节点不能转已终止');

  // 标记坏账（坏账金额 = 应收 - 已收 由费用派生）后即可转
  await app.inject({ method: 'PATCH', url: `/api/projects/${id}/bad-debt`, headers: H(cookie), payload: { is_bad_debt: true } });
  r = await app.inject({ method: 'PATCH', url: `/api/projects/${id}`, headers: H(cookie), payload: { status: '已终止' } });
  assert.strictEqual(r.statusCode, 200, '标记坏账后可转已终止');
  const g = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: H(cookie) });
  assert.strictEqual(g.json().project.status, '已终止');
  await app.close();
});