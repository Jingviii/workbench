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
  assert.strictEqual(svc.stageCategory('预算审核'), 'stage_tpl_audit');
  assert.strictEqual(svc.stageCategory('结算审核'), 'stage_tpl_audit');
  assert.strictEqual(svc.stageCategory('预算编制'), 'stage_tpl_compile');
  assert.strictEqual(svc.stageCategory('结算编制'), 'stage_tpl_compile');
  assert.strictEqual(svc.stageCategory('房屋鉴定'), 'stage_tpl_custom');
  assert.strictEqual(svc.stageCategory(''), 'stage_tpl_custom');
});

// ---------- 看板：按类别筛选 + 隐藏终态 ----------
test('看板：按类别筛选项目，且隐藏已完成/已终止/已完结/已结算', async () => {
  const { app, cookie } = await setup();
  const pAudit = await mkProject(app, cookie, { name: '审核A', project_type: '结算审核', status: '进行中' });
  const pCompile = await mkProject(app, cookie, { name: '编制B', project_type: '预算编制', status: '进行中' });
  const pCustom = await mkProject(app, cookie, { name: '自定C', project_type: '其他', status: '进行中' });
  await mkProject(app, cookie, { name: '审核已完成', project_type: '结算审核', status: '已完成' });
  await mkProject(app, cookie, { name: '审核已终止', project_type: '结算审核', status: '已终止' });
  await mkProject(app, cookie, { name: '审核已结算', project_type: '预算审核', status: '已结算' });
  await mkProject(app, cookie, { name: '审核已完结', project_type: '预算审核', status: '已完结' });

  const audit = await app.inject({ method: 'GET', url: '/api/projects/board?cat=audit', headers: H(cookie) });
  const ba = audit.json();
  assert.strictEqual(ba.cat, 'audit');
  const idsA = flatten(ba).map((p) => p.id);
  assert.ok(idsA.includes(pAudit), '应含审核类项目');
  assert.ok(!idsA.includes(pCompile), '不应含编制类项目');
  assert.ok(!idsA.includes(pCustom), '不应含自定义类项目');
  const namesA = flatten(ba).map((p) => p.name);
  for (const t of ['审核已完成', '审核已终止', '审核已结算', '审核已完结']) {
    assert.ok(!namesA.includes(t), `${t} 不应出现在看板`);
  }

  const compile = await app.inject({ method: 'GET', url: '/api/projects/board?cat=compile', headers: H(cookie) });
  const idsB = flatten(compile.json()).map((p) => p.id);
  assert.ok(idsB.includes(pCompile));
  assert.ok(!idsB.includes(pAudit) && !idsB.includes(pCustom));

  const custom = await app.inject({ method: 'GET', url: '/api/projects/board?cat=custom', headers: H(cookie) });
  const idsC = flatten(custom.json()).map((p) => p.id);
  assert.ok(idsC.includes(pCustom));
  assert.ok(!idsC.includes(pAudit) && !idsC.includes(pCompile));

  // 默认 cat=audit
  const dflt = await app.inject({ method: 'GET', url: '/api/projects/board', headers: H(cookie) });
  assert.ok(dflt.json().columns.length > 0, '看板应有阶段列');

  await app.close();
});

// ---------- 看板：缺件标注 ----------
test('看板：缺资料项目卡带 missing_docs 计数', async () => {
  const { app, cookie } = await setup();
  // 用自定义类别项目（无结算模板的默认资料），便于精确计数
  const id = await mkProject(app, cookie, { name: '缺件项目', project_type: '其他', status: '进行中' });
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