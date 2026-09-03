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

  // 3) 重新打开 -> 自动迁移到 v2
  db = dbm.open();
  assert.strictEqual(dbm.schemaVersion(db), 2, '应已迁移到 v2');

  // 列与表都回来
  const cols = db.prepare(`PRAGMA table_info(projects)`).all().map((c) => c.name);
  assert.ok(cols.includes('is_lead'), 'is_lead 列应已添加');
  const tbl = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='correspondence_images'`).get();
  assert.ok(tbl, 'correspondence_images 表应已创建');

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
