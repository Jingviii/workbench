'use strict';

// v2 新功能测试：是否主办 / 往来多图 / 附件任意类型 / 数据库迁移 v1->v2

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const filesLib = require('../server/lib/files.js');
const { buildApp } = require('../server/index.js');

const PWD = 'test-pass-123';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-stage7-'));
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

function multipartBody(fields, files) {
  const boundary = '----zj7';
  const parts = [];
  for (const [k, v] of Object.entries(fields || {})) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  for (const f of files || []) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`));
    parts.push(f.data);
    parts.push(Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), boundary };
}

// ---------- 数据库迁移 ----------
test('迁移 v1->v2：新增是否主办字段与往来截图表，且原有数据不丢', async () => {
  const dir = fresh();
  // 1) 先用当前 schema 建库（v2），写入一条数据
  let db = dbm.open();
  db.prepare(`INSERT INTO projects(name,status,created_at,updated_at) VALUES('老项目','进行中','2026-09-01 00:00:00','2026-09-01 00:00:00')`).run();

  // 2) 手工降回 v1：去掉 is_lead 列、删掉截图表、版本改回 1
  db.exec(`ALTER TABLE projects DROP COLUMN is_lead`);
  db.exec(`DROP TABLE IF EXISTS correspondence_images`);
  db.prepare(`UPDATE meta SET value='1' WHERE key='schema_version'`).run();
  const beforeCount = db.prepare('SELECT COUNT(*) c FROM projects').get().c;
  assert.strictEqual(beforeCount, 1);
  dbm.close();

  // 3) 重新打开 -> 自动迁移到最新版
  db = dbm.open();
  // 不写死版本号：引用 db 模块导出的目标版本，新增迁移时测试不会因此失效
  assert.strictEqual(dbm.schemaVersion(db), dbm.LATEST_VERSION, `应已迁移到最新版 v${dbm.LATEST_VERSION}`);

  // 列与表都回来
  const cols = db.prepare(`PRAGMA table_info(projects)`).all().map((c) => c.name);
  assert.ok(cols.includes('is_lead'), 'is_lead 列应已添加');
  const tbl = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='correspondence_images'`).get();
  assert.ok(tbl, 'correspondence_images 表应已创建');
  // v3 的进度节点备注
  const stageCols = db.prepare(`PRAGMA table_info(stages)`).all().map((c) => c.name);
  assert.ok(stageCols.includes('remark'), 'stages.remark 列应已添加');
  // v17 的日程计划新字段
  const todoCols = db.prepare(`PRAGMA table_info(todos)`).all().map((c) => c.name);
  assert.ok(todoCols.includes('time'), 'todos.time 列应已添加');
  assert.ok(todoCols.includes('type'), 'todos.type 列应已添加');
  assert.ok(todoCols.includes('place'), 'todos.place 列应已添加');

  // 幂等性：再迁移一次不应报错（列已存在时必须跳过）
  assert.doesNotThrow(() => dbm.migrate(db));

  // 原有数据完好，且新列有默认值
  const row = db.prepare(`SELECT * FROM projects WHERE name='老项目'`).get();
  assert.ok(row, '原有项目仍在');
  assert.strictEqual(row.is_lead, 0, '默认值 0');
  assert.strictEqual(row.status, '进行中');
  await dbm.close();
  void dir;
});

// ---------- 是否主办 ----------
test('是否主办：新建、修改、列表与详情都能读写', async () => {
  const { app, cookie } = await setup();
  const id = await mkProject(app, cookie, { name: '主办项目A', is_lead: true });
  let det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: H(cookie) });
  assert.strictEqual(det.json().project.is_lead, 1, '新建时 is_lead=1');

  await app.inject({ method: 'PATCH', url: `/api/projects/${id}`, headers: H(cookie), payload: { is_lead: false } });
  det = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: H(cookie) });
  assert.strictEqual(det.json().project.is_lead, 0, '改为 0');

  // 默认不填是 0
  const id2 = await mkProject(app, cookie, { name: '普通项目B' });
  det = await app.inject({ method: 'GET', url: `/api/projects/${id2}`, headers: H(cookie) });
  assert.strictEqual(det.json().project.is_lead, 0, '默认 0');
  await app.close();
});

// ---------- 往来记录多图 ----------
test('往来记录：可上传多张截图，详情返回，删除后文件也清掉', async () => {
  const { app, cookie } = await setup();
  const pid = await mkProject(app, cookie, { name: '往来项目' });
  const cor = await app.inject({ method: 'POST', url: `/api/projects/${pid}/correspondences`, headers: H(cookie), payload: { summary: '对方发来截图' } });
  const cid = cor.json().id;

  const png = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  const { body, boundary } = multipartBody({}, [
    { name: '截图1.png', type: 'image/png', data: png },
    { name: '截图2.png', type: 'image/png', data: png },
  ]);
  const up = await app.inject({
    method: 'POST', url: `/api/correspondences/${cid}/images`,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, cookie },
    payload: body,
  });
  assert.strictEqual(up.statusCode, 200);
  assert.strictEqual(up.json().results.length, 2, '一次上传两张');

  // 详情里应带出图片
  let det = await app.inject({ method: 'GET', url: `/api/projects/${pid}`, headers: H(cookie) });
  const c = det.json().correspondences[0];
  assert.strictEqual(c.images.length, 2, '详情返回两张截图');

  // 图片可访问
  const raw = await app.inject({ method: 'GET', url: `/api/correspondence-images/${c.images[0].id}/raw`, headers: H(cookie) });
  assert.strictEqual(raw.statusCode, 200);
  assert.match(raw.headers['content-type'], /image\/png/);

  // 删除单张 -> 只剩一张，磁盘文件也删了
  const storedPath = c.images[0].stored_path;
  await app.inject({ method: 'DELETE', url: `/api/correspondence-images/${c.images[0].id}`, headers: H(cookie) });
  det = await app.inject({ method: 'GET', url: `/api/projects/${pid}`, headers: H(cookie) });
  assert.strictEqual(det.json().correspondences[0].images.length, 1);
  assert.ok(!fs.existsSync(filesLib.absolute(storedPath)), '磁盘文件应已删除');

  // 删除往来记录 -> 剩余截图一并清理
  const remainPath = det.json().correspondences[0].images[0].stored_path;
  await app.inject({ method: 'DELETE', url: `/api/correspondences/${cid}`, headers: H(cookie) });
  assert.ok(!fs.existsSync(filesLib.absolute(remainPath)), '随记录一并清理');
  assert.strictEqual(app.db.prepare('SELECT COUNT(*) c FROM correspondence_images').get().c, 0);
  await app.close();
});

// ---------- 附件任意类型 ----------
test('附件上传：docx/xlsx/zip 等任意类型都能传', async () => {
  const { app, cookie } = await setup();
  const pid = await mkProject(app, cookie, { name: '任意附件' });
  for (const name of ['结算书.docx', '清单.xlsx', '图纸包.zip']) {
    const { body, boundary } = multipartBody({}, [{ name, type: 'application/octet-stream', data: Buffer.from('x') }]);
    const r = await app.inject({
      method: 'POST', url: `/api/projects/${pid}/attachments`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, cookie },
      payload: body,
    });
    assert.strictEqual(r.statusCode, 200, name);
    assert.strictEqual(r.json().results[0].file_name, name, `${name} 应上传成功`);
  }
  const det = await app.inject({ method: 'GET', url: `/api/projects/${pid}`, headers: H(cookie) });
  assert.strictEqual(det.json().attachments.length, 3);
  await app.close();
});

// ---------- 进度节点备注（优化 2） ----------
test('进度节点备注可保存与清空', async () => {
  const { app, cookie } = await setup();
  const pid = await mkProject(app, cookie, { name: '备注项目', entrust_date: '2026-09-01', deadline_days: 15 });
  let det = await app.inject({ method: 'GET', url: `/api/projects/${pid}`, headers: H(cookie) });
  const sid = det.json().stages[0].id;

  await app.inject({ method: 'PATCH', url: `/api/stages/${sid}`, headers: H(cookie), payload: { remark: '甲方要求加急' } });
  det = await app.inject({ method: 'GET', url: `/api/projects/${pid}`, headers: H(cookie) });
  assert.strictEqual(det.json().stages[0].remark, '甲方要求加急');

  // 改实际完成日期时备注不应被清掉
  await app.inject({ method: 'PATCH', url: `/api/stages/${sid}`, headers: H(cookie), payload: { actual_date: '2026-09-03', status: '已完成' } });
  det = await app.inject({ method: 'GET', url: `/api/projects/${pid}`, headers: H(cookie) });
  assert.strictEqual(det.json().stages[0].remark, '甲方要求加急', '改日期不该冲掉备注');
  assert.strictEqual(det.json().stages[0].actual_date, '2026-09-03');

  await app.inject({ method: 'PATCH', url: `/api/stages/${sid}`, headers: H(cookie), payload: { remark: '' } });
  det = await app.inject({ method: 'GET', url: `/api/projects/${pid}`, headers: H(cookie) });
  assert.ok(!det.json().stages[0].remark, '可清空备注');
  await app.close();
});

// ---------- 未来日程含已完成（bug 4） ----------
test('未来日程：误勾选完成后仍留在列表里，可取消恢复', async () => {
  const { app, cookie } = await setup();
  const f = '2099-01-01';
  const t = await app.inject({ method: 'POST', url: '/api/todos', headers: H(cookie), payload: { title: '未来的事', plan_date: f } });
  const id = t.json().id;

  let fut = await app.inject({ method: 'GET', url: '/api/todos?mode=future', headers: H(cookie) });
  assert.strictEqual(fut.json().items.length, 1, '未来能看到');

  // 误勾选完成
  await app.inject({ method: 'PATCH', url: `/api/todos/${id}`, headers: H(cookie), payload: { done: true } });
  fut = await app.inject({ method: 'GET', url: '/api/todos?mode=future', headers: H(cookie) });
  assert.strictEqual(fut.json().items.length, 1, '完成后仍要在未来日程里（否则无处取消）');
  assert.strictEqual(fut.json().items[0].done, 1);

  // 取消勾选 -> 恢复
  await app.inject({ method: 'PATCH', url: `/api/todos/${id}`, headers: H(cookie), payload: { done: false } });
  fut = await app.inject({ method: 'GET', url: '/api/todos?mode=future', headers: H(cookie) });
  assert.strictEqual(fut.json().items.length, 1);
  assert.strictEqual(fut.json().items[0].done, 0, '已恢复为未完成');

  // 未来事项不应出现在今日
  const today = await app.inject({ method: 'GET', url: '/api/todos?mode=today', headers: H(cookie) });
  assert.strictEqual(today.json().items.length, 0);
  await app.close();
});

// ---------- 收费删除（bug 2） ----------
test('收费：可删除费用，连带收款流水一起清掉', async () => {
  const { app, cookie } = await setup();
  const pid = await mkProject(app, cookie, { name: '删除费用' });
  const fee = await app.inject({ method: 'POST', url: `/api/projects/${pid}/fees`, headers: H(cookie), payload: { fee_name: '咨询费', calc_mode: 'fixed', fee_cents: 5000 } });
  const fid = fee.json().fee ? fee.json().fee.id : fee.json().id;
  await app.inject({ method: 'POST', url: `/api/fees/${fid}/payments`, headers: H(cookie), payload: { amount: 2000 } });
  assert.strictEqual(app.db.prepare('SELECT COUNT(*) c FROM payments').get().c, 1);

  const del = await app.inject({ method: 'DELETE', url: `/api/fees/${fid}`, headers: H(cookie) });
  assert.strictEqual(del.statusCode, 200);
  // 项目自带一条「本人收费」常驻行，删掉的应该是新建的那条「咨询费」
  assert.strictEqual(app.db.prepare('SELECT COUNT(*) c FROM fees WHERE id=?').get(fid).c, 0, '费用已删');
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM fees WHERE fee_name='本人收费'`).get().c, 1, '本人收费保留');
  assert.strictEqual(app.db.prepare('SELECT COUNT(*) c FROM payments').get().c, 0, '流水级联删除');
  await app.close();
});

// ---------- 本人收费常驻行（v13） ----------
test('每个项目自动生成一条「本人收费」（金额 0），老项目打开详情时补建', async () => {
  const { app, cookie } = await setup();
  const pid = await mkProject(app, cookie, { name: '本人收费' });
  const rows = app.db.prepare(`SELECT fee_name, fee_cents FROM fees WHERE project_id=?`).all(pid);
  assert.strictEqual(rows.length, 1, '新建项目自带一条本人收费');
  assert.strictEqual(rows[0].fee_name, '本人收费');
  assert.strictEqual(rows[0].fee_cents, 0, '金额默认 0');

  // 老项目（没有本人收费）→ 打开详情自动补一条
  const old = app.db.prepare(`INSERT INTO projects(name,status,created_at,updated_at) VALUES('老项目','进行中','2026-01-01 00:00:00','2026-01-01 00:00:00')`).run();
  const oldId = Number(old.lastInsertRowid);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM fees WHERE project_id=?`).get(oldId).c, 0);
  const det = await app.inject({ url: `/api/projects/${oldId}`, headers: H(cookie) });
  assert.strictEqual(det.statusCode, 200);
  assert.strictEqual(det.json().fees.length, 1, '老项目打开详情后补建');
  assert.strictEqual(det.json().fees[0].fee_name, '本人收费');
  await app.close();
});

test('费用台账：0 元的「本人收费」不会让项目凭空出现', async () => {
  const { app, cookie } = await setup();
  const pid = await mkProject(app, cookie, { name: '零费用项目' });
  let led = (await app.inject({ url: '/api/fees/ledger', headers: H(cookie) })).json();
  assert.strictEqual(led.items.filter((r) => r.id === pid).length, 0, '0 元项目不进台账');
  // 给本人收费填金额后应出现
  const fee = app.db.prepare(`SELECT id FROM fees WHERE project_id=? AND fee_name='本人收费'`).get(pid);
  await app.inject({ method: 'PATCH', url: `/api/fees/${fee.id}`, headers: H(cookie), payload: { fee_cents: 5000 } });
  led = (await app.inject({ url: '/api/fees/ledger', headers: H(cookie) })).json();
  const row = led.items.find((r) => r.id === pid);
  assert.ok(row, '有金额后应出现');
  assert.strictEqual(row.receivable, 500000);
  await app.close();
});

// ---------- 往来记录删除（bug 3） ----------
test('往来记录：可删除，截图一并清理', async () => {
  const { app, cookie } = await setup();
  const pid = await mkProject(app, cookie, { name: '往来删除' });
  const cor = await app.inject({ method: 'POST', url: `/api/projects/${pid}/correspondences`, headers: H(cookie), payload: { summary: '待删除' } });
  const cid = cor.json().id;
  const png = Buffer.from([0x89, 0x50, 0x4E, 0x47]);
  const { body, boundary } = multipartBody({}, [{ name: 'a.png', type: 'image/png', data: png }]);
  await app.inject({ method: 'POST', url: `/api/correspondences/${cid}/images`, headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, cookie }, payload: body });
  assert.strictEqual(app.db.prepare('SELECT COUNT(*) c FROM correspondence_images').get().c, 1);

  await app.inject({ method: 'DELETE', url: `/api/correspondences/${cid}`, headers: H(cookie) });
  assert.strictEqual(app.db.prepare('SELECT COUNT(*) c FROM correspondences').get().c, 0);
  assert.strictEqual(app.db.prepare('SELECT COUNT(*) c FROM correspondence_images').get().c, 0, '截图级联清理');
  await app.close();
});

// ---------- 示例数据 ----------
test('示例数据：可生成、可清空，且不会误删真实项目', async () => {
  const { app, cookie } = await setup();
  // 先建一条真实项目
  await mkProject(app, cookie, { name: '我自己的项目' });

  const seed = await app.inject({ method: 'POST', url: '/api/settings/seed-demo', headers: H(cookie) });
  assert.strictEqual(seed.json().seeded, 50, '应生成 50 条示例');
  let list = await app.inject({ method: 'GET', url: '/api/projects', headers: H(cookie) });
  // 台账主列表不含坏账项目（2h）也不含"已完结/已终止"（进已完结档案）；已完成仍在主列表
  // 示例 50 条里 2 坏账 + 8 已完结 + 4 已终止(其一与坏账重叠)= 排除 13 条，可见 37 条 + 真实 1 = 38
  assert.strictEqual(list.json().total, 38, '真实项目 1 + 示例可见 37（坏账/已完结/已终止在别处）');

  // 重复点不应叠加
  const seed2 = await app.inject({ method: 'POST', url: '/api/settings/seed-demo', headers: H(cookie) });
  assert.strictEqual(seed2.json().seeded, 0, '已存在则不重复生成');
  list = await app.inject({ method: 'GET', url: '/api/projects', headers: H(cookie) });
  assert.strictEqual(list.json().total, 38, '数量不变');

  // 清空示例（50 个项目 + 生活模块示例 + 日程示例一并清空）
  const cleared = await app.inject({ method: 'POST', url: '/api/settings/clear-demo', headers: H(cookie) });
  assert.strictEqual(cleared.json().cleared, 83, '项目 50 + 生活示例 26（事件4/计划3/打卡10/身体3/出游3/奖励3）+ 日程 7');
  list = await app.inject({ method: 'GET', url: '/api/projects', headers: H(cookie) });
  assert.strictEqual(list.json().total, 1, '只剩自己的项目');
  assert.strictEqual(list.json().items[0].name, '我自己的项目', '真实数据未被误删');
  await app.close();
});

// ---------- 导入模板结构 ----------
test('导入模板：仅两张表，且阶段完成日期列随字典变化', async () => {
  const { app, cookie } = await setup();
  // 加一个自定义阶段后，模板应多出一列
  await app.inject({ method: 'POST', url: '/api/settings/dict', headers: H(cookie), payload: { category: 'stage_tpl', value: '对量' } });
  const buf = await (await import('../server/lib/import.js')).buildTemplate(app.db);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  assert.strictEqual(wb.worksheets.length, 2);
  const heads = [];
  wb.getWorksheet('项目').getRow(1).eachCell((c) => heads.push(String(c.value)));
  assert.ok(heads.includes('对量完成日期'), '自定义阶段应出现在模板列里');
  await app.close();
});
