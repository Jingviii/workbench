'use strict';

// 阶段5 测试：收费（三种计费/收款/汇总/坏账口径）+ 扫描件（上传/预览/删除/类型大小）
// 覆盖 AC-5.2~5.4 / AC-6.1~6.19

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const filesLib = require('../server/lib/files.js');
const { buildApp } = require('../server/index.js');

const PWD = 'test-pass-123';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-stage5-'));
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

function multipartBody(fields, file) {
  const boundary = '----zjatt';
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  if (file) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`));
    parts.push(file.data);
    parts.push(Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), boundary };
}

test('AC-6.1 基数费率：基数 1000000、费率 0.3% -> 3000 元', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: 'P' });
  const r = await app.inject({ method: 'POST', url: `/api/projects/${id}/fees`, headers: H(cookie), payload: { fee_name: '咨询费', calc_mode: 'base_rate', base_cents: '1000000', rate: 0.3 } });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.json().fee_cents, 300000);   // 3000 元 = 300000 分
  await app.close();
});

test('AC-6.2 核减提成：送审120万、审定100万、提成5% -> 10000 元', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: 'P', submit_amount: 1200000, audit_amount: 1000000 });
  const r = await app.inject({ method: 'POST', url: `/api/projects/${id}/fees`, headers: H(cookie), payload: { fee_name: '结算审核费', calc_mode: 'cut_rate', rate: 5 } });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.json().fee_cents, 1000000);  // 10000 元
  await app.close();
});

test('AC-6.3/6.4/6.15 收款流水：应收/已收/未收/状态机 + 删流水', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: 'P' });
  const fee = await app.inject({ method: 'POST', url: `/api/projects/${id}/fees`, headers: H(cookie), payload: { fee_name: '费', calc_mode: 'fixed', fee_cents: 3000 } });
  const fid = fee.json().id;

  await app.inject({ method: 'POST', url: `/api/fees/${fid}/payments`, headers: H(cookie), payload: { amount: 1000 } });
  await app.inject({ method: 'POST', url: `/api/fees/${fid}/payments`, headers: H(cookie), payload: { amount: 2000 } });

  let s = await app.inject({ method: 'GET', url: `/api/projects/${id}/fees/summary`, headers: H(cookie) });
  assert.strictEqual(s.json().received, 300000);
  assert.strictEqual(s.json().unpaid, 0);
  assert.strictEqual(s.json().status, '已收');

  // 删掉 2000 那笔（AC-6.15）
  const pm = s.json().payments.find((p) => p.amount_cents === 200000);
  await app.inject({ method: 'DELETE', url: `/api/payments/${pm.id}`, headers: H(cookie) });
  s = await app.inject({ method: 'GET', url: `/api/projects/${id}/fees/summary`, headers: H(cookie) });
  assert.strictEqual(s.json().received, 100000);
  assert.strictEqual(s.json().unpaid, 200000);
  assert.strictEqual(s.json().status, '部分收');
  await app.close();
});

test('AC-6.5/6.16~6.18 全局收费视图：未收筛选 + 坏账开关 + 其中坏账小计', async () => {
  const { app, cookie } = await setup();
  const a = await mkProject(app, cookie, { name: 'A' });
  const b = await mkProject(app, cookie, { name: 'B' });
  const fa = await app.inject({ method: 'POST', url: `/api/projects/${a}/fees`, headers: H(cookie), payload: { fee_name: '费', calc_mode: 'fixed', fee_cents: 10000 } });
  const fb = await app.inject({ method: 'POST', url: `/api/projects/${b}/fees`, headers: H(cookie), payload: { fee_name: '费', calc_mode: 'fixed', fee_cents: 20000 } });

  // A 收 4000（未收 6000），B 标记坏账
  await app.inject({ method: 'POST', url: `/api/fees/${fa.json().id}/payments`, headers: H(cookie), payload: { amount: 4000 } });
  await app.inject({ method: 'PATCH', url: `/api/projects/${b}/bad-debt`, headers: H(cookie), payload: { is_bad_debt: true } });

  // 默认不含坏账：只有 A，应收 1 万，已收 4000，未收 6000
  let o = await app.inject({ method: 'GET', url: '/api/fees/overview', headers: H(cookie) });
  assert.strictEqual(o.json().items.length, 1);
  assert.strictEqual(o.json().total.receivable, 1000000);
  assert.strictEqual(o.json().total.unpaid, 600000);

  // 含坏账：2 个项目，坏账小计 = B 的 2 万
  o = await app.inject({ method: 'GET', url: '/api/fees/overview?includeBadDebt=1', headers: H(cookie) });
  assert.strictEqual(o.json().items.length, 2);
  assert.strictEqual(o.json().bad.receivable, 2000000);

  // 筛选有未收款（不含坏账）
  o = await app.inject({ method: 'GET', url: '/api/fees/overview?onlyUnpaid=1', headers: H(cookie) });
  assert.strictEqual(o.json().items.length, 1, 'A 有未收款，坏账 B 被排除');

  // 一致性：首页合计应收与 overview 一致
  const home = await app.inject({ method: 'GET', url: '/api/home/summary', headers: H(cookie) });
  assert.strictEqual(home.json().stats.total_receivable, o.json().total.receivable);
  await app.close();
});

test('AC-6.14 收费相关接口不含发票字段', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: 'P' });
  await app.inject({ method: 'POST', url: `/api/projects/${id}/fees`, headers: H(cookie), payload: { fee_name: '费', calc_mode: 'fixed', fee_cents: 1000 } });
  const s = await app.inject({ method: 'GET', url: `/api/projects/${id}/fees/summary`, headers: H(cookie) });
  const j = JSON.stringify(s.json());
  assert.ok(!/invoice|发票|开票/.test(j), '收费数据结构无发票字段');
  await app.close();
});

test('AC-6.6~6.8/6.11/6.12 扫描件上传/预览/路径/删除', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: 'P' });
  const pdf = Buffer.from('%PDF-1.4 fake');
  const { body, boundary } = multipartBody({}, { name: '报告.pdf', type: 'application/pdf', data: pdf });

  const up = await app.inject({ method: 'POST', url: `/api/projects/${id}/attachments`, headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, cookie }, payload: body });
  assert.strictEqual(up.statusCode, 200);
  const att = up.json().results[0];
  assert.strictEqual(att.file_name, '报告.pdf');

  // 相对路径落盘（AC-6.11）
  const row = app.db.prepare(`SELECT * FROM attachments WHERE id=?`).get(att.id);
  assert.ok(!path.isAbsolute(row.stored_path), 'stored_path 为相对路径');
  assert.ok(fs.existsSync(filesLib.absolute(row.stored_path)), '文件真实落盘');

  // 预览（AC-6.7）
  const raw = await app.inject({ method: 'GET', url: `/api/attachments/${att.id}/raw`, headers: H(cookie) });
  assert.strictEqual(raw.statusCode, 200);
  assert.match(raw.headers['content-type'], /application\/pdf/);

  // 删除（AC-6.12）
  await app.inject({ method: 'DELETE', url: `/api/attachments/${att.id}`, headers: H(cookie) });
  assert.ok(!fs.existsSync(filesLib.absolute(row.stored_path)), '磁盘文件已删');
  assert.strictEqual(app.db.prepare('SELECT COUNT(*) c FROM attachments').get().c, 0);
  await app.close();
});

test('附件上传：放开任意文件类型，且不限大小（仅保留 20GB 防失控硬顶）', () => {
  // 需求变更：不再限制 PDF/JPG/PNG，任何文件都能传；也不设 50MB 硬限
  for (const f of ['a.docx', 'a.xlsx', 'a.zip', 'a.dwg', 'a.pdf', 'a.png', 'a.jpg']) {
    assert.strictEqual(filesLib.validateUpload({ filename: f, size: 100 }).ok, true, `${f} 应允许上传`);
  }
  // 不再按 size 拒绝：即使十几 MB / 超大，validateUpload 也只校验文件名
  assert.strictEqual(filesLib.validateUpload({ filename: 'a.pdf', size: 60 * 1024 * 1024 }).ok, true, '不设 50MB 限制');
  assert.strictEqual(filesLib.validateUpload({ filename: 'a.pdf', size: 1024 }).ok, true);
  assert.strictEqual(filesLib.validateUpload({ filename: '.', size: 5 }).ok, false, '只有分隔符仍算无效');
});

test('AC-5.2 资料勾选已收到自动填日期，缺资料筛选消失', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: 'P' });
  await app.inject({ method: 'POST', url: `/api/projects/${id}/docs`, headers: H(cookie), payload: { name: '合同', is_required: true } });
  let det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: H(cookie) });
  const doc = det.json().docItems[0];
  assert.strictEqual(doc.received, 0);
  await app.inject({ method: 'PATCH', url: `/api/docs/${doc.id}`, headers: H(cookie), payload: { received: true } });
  det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: H(cookie) });
  assert.strictEqual(det.json().docItems[0].received, 1);
  assert.ok(det.json().docItems[0].received_date, '收到日期自动填今天');
  await app.close();
});

test('AC-5.3 往来记录新增并倒序', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: 'P' });
  await app.inject({ method: 'POST', url: `/api/projects/${id}/correspondences`, headers: H(cookie), payload: { summary: '第一条', direction: '发文', channel: '电话', need_reply: true } });
  await app.inject({ method: 'POST', url: `/api/projects/${id}/correspondences`, headers: H(cookie), payload: { summary: '第二条', direction: '收文' } });
  const det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: H(cookie) });
  assert.strictEqual(det.json().correspondences.length, 2);
  assert.strictEqual(det.json().correspondences[0].summary, '第二条', '时间倒序，最新在前');
  await app.close();
});
