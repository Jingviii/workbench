'use strict';

// 工具三件套重构：知识库置顶/标签、书签置顶/文件夹排序/导入去重、项目详情动态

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-tools-'));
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
async function req(app, cookie, method, url, payload) {
  return app.inject({ method, url, headers: { cookie }, payload });
}
async function okJson(app, cookie, method, url, payload) {
  const r = await req(app, cookie, method, url, payload);
  assert.ok(r.statusCode >= 200 && r.statusCode < 300, `${method} ${url} -> ${r.statusCode} ${r.body}`);
  return r.json();
}

test('迁移 44：旧库补 kb_notes.pinned 与 links.pinned 列', async () => {
  const { app } = await setup();
  const db = app.db;
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  assert.ok(cols('kb_notes').includes('pinned'));
  assert.ok(cols('links').includes('pinned'));
  // 模拟 43 版旧库：删掉两列后重跑迁移
  db.exec(`ALTER TABLE kb_notes DROP COLUMN pinned`);
  db.exec(`ALTER TABLE links DROP COLUMN pinned`);
  db.prepare(`UPDATE meta SET value='43' WHERE key='schema_version'`).run();
  const m = dbm.migrate(db);
  assert.strictEqual(m.from, 43);
  assert.strictEqual(m.to, dbm.LATEST_VERSION);
  assert.ok(cols('kb_notes').includes('pinned'));
  assert.ok(cols('links').includes('pinned'));
  await app.close();
});

test('个人知识库：置顶排序、标签保存与搜索返回', async () => {
  const { app, cookie } = await setup();
  const a = await okJson(app, cookie, 'POST', '/api/kb/notes', { title: 'A 笔记', content: '内容 A', tags: '计价, 规范' });
  const b = await okJson(app, cookie, 'POST', '/api/kb/notes', { title: 'B 笔记', content: '内容 B', tags: '审核' });
  assert.strictEqual(a.pinned, 0);
  assert.strictEqual(a.tags, '计价, 规范');

  const pinned = await okJson(app, cookie, 'PUT', `/api/kb/notes/${a.id}`, { pinned: true });
  assert.strictEqual(pinned.pinned, 1);
  let items = (await okJson(app, cookie, 'GET', '/api/kb/notes')).items;
  assert.strictEqual(items[0].id, a.id, '置顶笔记排在前面');
  assert.strictEqual(items[0].pinned, 1);

  await okJson(app, cookie, 'PUT', `/api/kb/notes/${a.id}`, { pinned: false });
  items = (await okJson(app, cookie, 'GET', '/api/kb/notes')).items;
  assert.strictEqual(items[0].id, b.id, '取消置顶后按更新时间排序');
  assert.strictEqual(items.find((x) => x.id === a.id).tags, '计价, 规范');
  assert.ok((await okJson(app, cookie, 'GET', `/api/kb/notes?q=${encodeURIComponent('计价')}`)).items.some((x) => x.id === a.id));
  await app.close();
});

test('书签：置顶排序、文件夹重命名/排序、导入预览去重', async () => {
  const { app, cookie } = await setup();
  const f1 = await okJson(app, cookie, 'POST', '/api/links/folders', { name: '工作' });
  const f2 = await okJson(app, cookie, 'POST', '/api/links/folders', { name: '生活' });
  const folders = (await okJson(app, cookie, 'GET', '/api/links/folders')).items;
  assert.deepStrictEqual(folders.map((f) => f.name), ['全部', '工作', '生活']);

  // 重命名 + 自定义文件夹排序（id=1「全部」不参与）
  await okJson(app, cookie, 'PUT', `/api/links/folders/${f1.id}`, { name: '工作常用' });
  await okJson(app, cookie, 'POST', '/api/links/folders/reorder', { ids: [f2.id, f1.id] });
  assert.deepStrictEqual((await okJson(app, cookie, 'GET', '/api/links/folders')).items.map((f) => f.name), ['全部', '生活', '工作常用']);
  assert.strictEqual((await req(app, cookie, 'POST', '/api/links/folders/reorder', { ids: [f2.id] })).statusCode, 400);

  // 书签置顶
  const l1 = await okJson(app, cookie, 'POST', '/api/links', { name: '站 A', url: 'https://a.example.com', folder_id: f1.id });
  const l2 = await okJson(app, cookie, 'POST', '/api/links', { name: '站 B', url: 'https://b.example.com', folder_id: f2.id });
  assert.strictEqual(l1.pinned, 0);
  await okJson(app, cookie, 'PUT', `/api/links/${l1.id}`, { pinned: true });
  let items = (await okJson(app, cookie, 'GET', '/api/links')).items;
  assert.strictEqual(items[0].id, l1.id);
  assert.strictEqual(items[0].pinned, 1);

  // 导入：重复 URL 跳过，新 URL 入库，返回 skipped
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>
    <DT><H3>工作常用</H3><DL><p>
      <DT><A HREF="https://a.example.com">重复站</A>
      <DT><A HREF="https://new.example.com">新站</A>
    </DL><p></DL><p>`;
  const imp = await okJson(app, cookie, 'POST', '/api/links/import', { html });
  assert.strictEqual(imp.count, 1);
  assert.strictEqual(imp.skipped, 1);
  items = (await okJson(app, cookie, 'GET', '/api/links')).items;
  assert.strictEqual(items.filter((x) => x.url === 'https://a.example.com').length, 1, '重复网址不重复入库');
  assert.ok(items.some((x) => x.url === 'https://new.example.com'));
  await app.close();
});

test('项目详情：返回最近动态，编辑后追加日志', async () => {
  const { app, cookie } = await setup();
  const created = await okJson(app, cookie, 'POST', '/api/projects', { name: '动态测试项目', project_type: '预算编制', is_lead: true });
  await okJson(app, cookie, 'PATCH', `/api/projects/${created.id}`, { name: '动态测试项目（改）' });
  const detail = await okJson(app, cookie, 'GET', `/api/projects/${created.id}`);
  assert.ok(Array.isArray(detail.activity), '详情应带 activity 数组');
  assert.ok(detail.activity.length >= 2);
  assert.ok(detail.activity.some((a) => a.action === 'create'));
  assert.ok(detail.activity.some((a) => a.action === 'edit' && a.detail.includes('编辑项目')));
  assert.ok(detail.activity[0].created_at >= detail.activity[detail.activity.length - 1].created_at);
  await app.close();
});

test('最近动态：备忘保存记为更新备忘，短时间重复保存合并一条', async () => {
  const { app, cookie } = await setup();
  const p = await okJson(app, cookie, 'POST', '/api/projects', { name: '动态合并测试', project_type: '预算编制' });
  await okJson(app, cookie, 'PATCH', `/api/projects/${p.id}`, { notes: '<p>第一次备忘</p>' });
  await okJson(app, cookie, 'PATCH', `/api/projects/${p.id}`, { notes: '<p>第二次备忘</p>' });
  let acts = (await okJson(app, cookie, 'GET', `/api/projects/${p.id}`)).activity;
  let notesActs = acts.filter((a) => a.action === 'notes');
  assert.strictEqual(notesActs.length, 1, '10 分钟内重复保存备忘只保留一条');
  assert.strictEqual(notesActs[0].detail, '更新备忘');
  assert.ok(!acts.some((a) => a.action === 'edit'), '只改备忘不记成编辑项目');

  // 超过 10 分钟后再保存 → 另起一条；紧接着再存 → 仍合并
  app.db.prepare(`UPDATE activity_logs SET created_at='2020-01-01 00:00:00' WHERE id=?`).run(notesActs[0].id);
  await okJson(app, cookie, 'PATCH', `/api/projects/${p.id}`, { notes: '<p>隔了很久再改</p>' });
  await okJson(app, cookie, 'PATCH', `/api/projects/${p.id}`, { notes: '<p>又改一次</p>' });
  acts = (await okJson(app, cookie, 'GET', `/api/projects/${p.id}`)).activity;
  notesActs = acts.filter((a) => a.action === 'notes');
  assert.strictEqual(notesActs.length, 2, '超过合并窗口新开一条');
  assert.ok(notesActs[0].created_at >= notesActs[1].created_at);

  // 其他字段编辑仍记「编辑项目」，短时间内也合并
  await okJson(app, cookie, 'PATCH', `/api/projects/${p.id}`, { remark: '备注一' });
  await okJson(app, cookie, 'PATCH', `/api/projects/${p.id}`, { remark: '备注二' });
  acts = (await okJson(app, cookie, 'GET', `/api/projects/${p.id}`)).activity;
  assert.strictEqual(acts.filter((a) => a.action === 'edit' && a.detail === '编辑项目').length, 1, '短时间连续编辑项目合并一条');
  await app.close();
});

test('最近动态：全量操作覆盖、同项短时间合并为最终值、查看全部接口', async () => {
  const { app, cookie } = await setup();
  const p = await okJson(app, cookie, 'POST', '/api/projects', { name: '全量动态测试', project_type: '预算编制' });
  const d0 = await okJson(app, cookie, 'GET', `/api/projects/${p.id}`);
  const stage = d0.stages[0];

  // 联系人：电话填错再改，只留最终值
  const ct = await okJson(app, cookie, 'POST', `/api/projects/${p.id}/contacts`, { name: '张三', phone: '13800000000' });
  await okJson(app, cookie, 'PATCH', `/api/contacts/${ct.id}`, { phone: '13811111111' });
  let acts = (await okJson(app, cookie, 'GET', `/api/projects/${p.id}`)).activity;
  let contactActs = acts.filter((a) => a.action === 'contact');
  assert.strictEqual(contactActs.length, 1, '联系人改两次只留一条');
  assert.ok(contactActs[0].detail.includes('13811111111') && !contactActs[0].detail.includes('13800000000'), '只保留最终电话');

  // 阶段：改计划日期两次，只留最终日期
  await okJson(app, cookie, 'PATCH', `/api/stages/${stage.id}`, { plan_date: '2026-12-30' });
  await okJson(app, cookie, 'PATCH', `/api/stages/${stage.id}`, { plan_date: '2026-12-31' });
  acts = (await okJson(app, cookie, 'GET', `/api/projects/${p.id}`)).activity;
  const stageActs = acts.filter((a) => a.action === 'stage');
  assert.strictEqual(stageActs.length, 1, '阶段改期两次只留一条');
  assert.ok(stageActs[0].detail.includes('2026-12-31'));

  // 费用改金额 + 收款登记/改/删（同项合并为最终删除）
  const fee = await okJson(app, cookie, 'POST', `/api/projects/${p.id}/fees`, { fee_name: '编制费', calc_mode: 'fixed', fee_cents: '1000' });
  await okJson(app, cookie, 'PATCH', `/api/fees/${fee.id}`, { fee_name: '编制费', calc_mode: 'fixed', fee_cents: '1200' });
  const pm = await okJson(app, cookie, 'POST', `/api/fees/${fee.id}/payments`, { amount: '300' });
  await okJson(app, cookie, 'PATCH', `/api/payments/${pm.id}`, { amount: '400' });
  await okJson(app, cookie, 'DELETE', `/api/payments/${pm.id}`);
  acts = (await okJson(app, cookie, 'GET', `/api/projects/${p.id}`)).activity;
  const feeActs = acts.filter((a) => a.action === 'fee');
  assert.strictEqual(feeActs.length, 1);
  assert.ok(feeActs[0].detail.includes('1200.00'));
  const payActs = acts.filter((a) => a.action === 'payment');
  assert.strictEqual(payActs.length, 1, '同一笔收款新增→修改→删除合并为最终删除一条');
  assert.ok(payActs[0].detail.includes('删除收款') && payActs[0].detail.includes('400.00'));

  // 资料清单新增→收到→删除，合并为最终删除
  const doc = await okJson(app, cookie, 'POST', `/api/projects/${p.id}/docs`, { name: '营业执照' });
  await okJson(app, cookie, 'PATCH', `/api/docs/${doc.id}`, { received: true });
  await okJson(app, cookie, 'DELETE', `/api/docs/${doc.id}`);
  acts = (await okJson(app, cookie, 'GET', `/api/projects/${p.id}`)).activity;
  const docActs = acts.filter((a) => a.action === 'doc');
  assert.strictEqual(docActs.length, 1);
  assert.ok(docActs[0].detail.includes('删除资料'));

  // 往来新增→改→删
  const cor = await okJson(app, cookie, 'POST', `/api/projects/${p.id}/correspondences`, { summary: '第一次沟通' });
  await okJson(app, cookie, 'PATCH', `/api/correspondences/${cor.id}`, { summary: '第二次沟通' });
  await okJson(app, cookie, 'DELETE', `/api/correspondences/${cor.id}`);
  acts = (await okJson(app, cookie, 'GET', `/api/projects/${p.id}`)).activity;
  const corActs = acts.filter((a) => a.action === 'correspondence');
  assert.strictEqual(corActs.length, 1);
  assert.ok(corActs[0].detail.includes('第二次沟通') && corActs[0].detail.includes('删除往来'));

  // 专业经办新增→改→删
  const hd = await okJson(app, cookie, 'POST', `/api/projects/${p.id}/handlers`, { handler_name: '李四', major_type: '土建' });
  await okJson(app, cookie, 'PATCH', `/api/handlers/${hd.id}`, { handler_name: '李四改' });
  await okJson(app, cookie, 'DELETE', `/api/handlers/${hd.id}`);
  acts = (await okJson(app, cookie, 'GET', `/api/projects/${p.id}`)).activity;
  const handlerActs = acts.filter((a) => a.action === 'handler');
  assert.strictEqual(handlerActs.length, 1);
  assert.ok(handlerActs[0].detail.includes('删除经办'));

  // 附件：改名两次 → 删除，合并为最终删除一条
  const attId = Number(app.db.prepare(`INSERT INTO attachments(project_id,file_name,stored_path,file_size,file_type,category,uploaded_at)
    VALUES(?,?,?,?,?,?,?)`).run(p.id, '旧附件.pdf', 'not/exist/old.pdf', 10, 'pdf', '其他', '2026-01-01 00:00:00').lastInsertRowid);
  await okJson(app, cookie, 'PATCH', `/api/attachments/${attId}`, { file_name: '改名中.pdf' });
  await okJson(app, cookie, 'PATCH', `/api/attachments/${attId}`, { file_name: '最终附件.pdf' });
  await okJson(app, cookie, 'DELETE', `/api/attachments/${attId}`);
  acts = (await okJson(app, cookie, 'GET', `/api/projects/${p.id}`)).activity;
  const attActs = acts.filter((a) => a.action === 'upload');
  assert.strictEqual(attActs.length, 1);
  assert.ok(attActs[0].detail.includes('最终附件.pdf') && attActs[0].detail.includes('删除附件'));

  // 查看全部：接口返回完整条数，详情只带最近 30 条
  const activity = require('../server/lib/activity.js');
  for (let i = 0; i < 35; i++) activity.log(app.db, p.id, 'doc', `补充记录 ${i}`);
  const full = await okJson(app, cookie, 'GET', `/api/projects/${p.id}/activity`);
  assert.strictEqual(full.items.length, full.total);
  assert.ok(full.total > 30);
  const detail = await okJson(app, cookie, 'GET', `/api/projects/${p.id}`);
  assert.strictEqual(detail.activity.length, 30);
  assert.strictEqual(detail.activityTotal, full.total);
  await app.close();
});
