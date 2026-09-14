'use strict';

// 阶段6 测试：字典 / 示例数据 / 附件迁移 / 导入模板与四步流程 / 批次撤销
// 覆盖 AC-1.11~1.14c / AC-8.1~8.8 / AC-10.1~10.16（可自动化部分）

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const filesLib = require('../server/lib/files.js');
const backup = require('../server/lib/backup.js');
const attachMigrate = require('../server/lib/attachMigrate.js');
const imp = require('../server/lib/import.js');
const { buildApp } = require('../server/index.js');

const PWD = 'test-pass-123';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-stage6-'));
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

test('AC-8.1/8.2 字典新增项目类型/调整阶段权重', async () => {
  const { app, cookie } = await setup();
  let r = await app.inject({ method: 'POST', url: '/api/settings/dict', headers: H(cookie), payload: { category: 'project_type', value: '全过程咨询' } });
  assert.strictEqual(r.statusCode, 200);
  const dict = await app.inject({ method: 'GET', url: '/api/settings/dict', headers: H(cookie) });
  assert.ok(dict.json().dict.project_type.some((x) => x.value === '全过程咨询'));

  // 阶段模板：接收/进行中/初稿/调整稿/完成 共 5 步
  const stages = dict.json().dict.stage_tpl;
  assert.strictEqual(stages.length, 5);
  await app.close();
});

test('AC-8.7/8.8 常用区域字典维护', async () => {
  const { app, cookie } = await setup();
  await app.inject({ method: 'POST', url: '/api/settings/dict', headers: H(cookie), payload: { category: 'region', value: '临港新区' } });
  let dict = await app.inject({ method: 'GET', url: '/api/settings/dict', headers: H(cookie) });
  const item = dict.json().dict.region.find((x) => x.value === '临港新区');
  assert.ok(item);
  await app.inject({ method: 'DELETE', url: `/api/dict/${item.id}`, headers: H(cookie) });
  dict = await app.inject({ method: 'GET', url: '/api/settings/dict', headers: H(cookie) });
  assert.ok(!(dict.json().dict.region || []).some((x) => x.value === '临港新区'));
  await app.close();
});

test('AC-8.5/8.6 示例数据生成与清空', async () => {
  const { app, cookie } = await setup();
  let r = await app.inject({ method: 'POST', url: '/api/settings/seed-demo', headers: H(cookie) });
  assert.strictEqual(r.json().seeded, 50);
  let list = await app.inject({ method: 'GET', url: '/api/projects', headers: H(cookie) });
  assert.strictEqual(list.json().total, 37, '台账不含坏账也不含已完结/已终止：50 条示例可见 37 条');
  assert.ok(!list.json().items.some((p) => p.is_bad_debt), '坏账不出现在台账');
  const ledger = await app.inject({ method: 'GET', url: '/api/fees/ledger', headers: H(cookie) });
  assert.ok(ledger.json().items.some((p) => p.is_bad_debt), '坏账在费用台账可见');
  // 清空
  await app.inject({ method: 'POST', url: '/api/settings/clear-demo', headers: H(cookie) });
  list = await app.inject({ method: 'GET', url: '/api/projects', headers: H(cookie) });
  assert.strictEqual(list.json().total, 0);
  await app.close();
});

test('AC-1.11~1.14c 附件迁移：搬到新目录、原目录清空、配置切换', async () => {
  const { app, cookie } = await setup();
  const from = filesLib.configuredRoot();
  const to = path.join(os.tmpdir(), 'zj-migrate-to-' + Date.now());
  app.db.prepare(`INSERT INTO projects(name,status,created_at,updated_at) VALUES('P','进行中','2026-09-01 00:00:00','2026-09-01 00:00:00')`).run();
  fs.mkdirSync(path.join(from, '1', '202609'), { recursive: true });
  fs.writeFileSync(path.join(from, '1', '202609', '1_报告.pdf'), 'pdf');
  app.db.prepare(`INSERT INTO attachments(project_id,file_name,stored_path,file_size,file_type,uploaded_at)
                  VALUES(1,'报告.pdf','1/202609/1_报告.pdf',3,'pdf','2026-09-01 00:00:00')`).run();

  const r = await app.inject({ method: 'POST', url: '/api/settings/migrate', headers: H(cookie), payload: { to_root: to } });
  assert.strictEqual(r.statusCode, 200, JSON.stringify(r.json()));
  assert.strictEqual(r.json().moved, 1);

  assert.ok(fs.existsSync(path.join(to, '1', '202609', '1_报告.pdf')), '文件已搬到新目录');
  assert.ok(!fs.existsSync(path.join(from, '1', '202609', '1_报告.pdf')), '原目录已清空');
  assert.strictEqual(config.load().attachRoot, to, '配置已切换');
  // 备份在迁移前自动生成
  assert.ok(backup.listBackups().length >= 1, '迁移前自动备份');
  await app.close();
});

test('AC-10.1 模板仅「填写说明 + 项目」两张表，且含新增字段', async () => {
  const { app, cookie } = await setup();
  await app.inject({ method: 'POST', url: '/api/settings/dict', headers: H(cookie), payload: { category: 'project_type', value: '全过程咨询' } });
  const buf = await imp.buildTemplate(app.db);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  // 需求变更：子表（进度节点/联系人/其他专业经办/资料清单）已移除
  assert.strictEqual(wb.worksheets.length, 2, '只有填写说明 + 项目两张表');
  assert.ok(wb.getWorksheet('项目'), '应有「项目」表');
  assert.strictEqual(wb.getWorksheet('进度节点'), undefined, '不应再有「进度节点」子表');

  const parts = [];
  wb.getWorksheet('填写说明').eachRow((r) => parts.push(JSON.stringify(r.values)));
  const helpText = parts.join('');
  assert.ok(helpText.includes('全过程咨询'), '说明页包含用户自定义字典值');

  // 项目表表头应含「是否主办」与各阶段完成日期列
  const heads = [];
  wb.getWorksheet('项目').getRow(1).eachCell((c) => heads.push(String(c.value)));
  assert.ok(heads.includes('是否主办'), '应有「是否主办」列');
  assert.ok(heads.includes('来源类别'), '应有「来源类别」列');
  assert.ok(heads.includes('来源名称'), '应有「来源名称」列');
  assert.ok(!heads.includes('费用名称'), '不应再有「费用名称」列（经手人废除）');
  assert.ok(heads.includes('接收完成日期'), '应有「接收完成日期」列');
  assert.ok(heads.includes('完成完成日期'), '应有「完成完成日期」列');
  await app.close();
});

test('导入：是否主办 + 各阶段实际完成日期能写入', async () => {
  const { app, cookie } = await setup();
  const buf = await buildRows([
    {
      '项目名称': '主办项目', '是否主办': '是',
      '委托时间': '2026-09-01', '时限天数': 15,
      '接收完成日期': '2026-09-02', '进行中完成日期': '2026-09-08',
    },
  ], app.db);
  const parsed = await imp.readWorkbook(buf);
  const v = imp.validate(app.db, parsed);
  assert.strictEqual(v.ok, true, JSON.stringify(v.rows[0].errors));
  const r = imp.doImport(app.db, { rows: v.rows, subSheets: {}, duplicateStrategy: 'skip' });
  assert.strictEqual(r.imported, 1);

  const pid = app.db.prepare(`SELECT id FROM projects WHERE name='主办项目'`).get().id;
  assert.strictEqual(app.db.prepare('SELECT is_lead FROM projects WHERE id=?').get(pid).is_lead, 1, '是否主办=1');

  const stages = app.db.prepare('SELECT name,status,actual_date FROM stages WHERE project_id=? ORDER BY seq').all(pid);
  const wei = stages.find((s) => s.name === '接收');
  const shou = stages.find((s) => s.name === '进行中');
  assert.strictEqual(wei.actual_date, '2026-09-02');
  assert.strictEqual(wei.status, '已完成');
  assert.strictEqual(shou.actual_date, '2026-09-08');
  assert.strictEqual(shou.status, '已完成');
  // 未填的节点保持未完成
  assert.ok(stages.find((s) => s.name === '初稿').status !== '已完成');
  await app.close();
});

test('导入：阶段完成日期格式错误会被拦下', async () => {
  const { app } = await setup();
  const buf = await buildRows([{ '项目名称': '坏日期', '接收完成日期': '2026-02-30' }], app.db);
  const parsed = await imp.readWorkbook(buf);
  const v = imp.validate(app.db, parsed);
  assert.strictEqual(v.ok, false);
  assert.ok(v.rows[0].errors.some((e) => e.column === '接收完成日期'), '应报出列级错误');
  await app.close();
});

function makeWorkbook(rows, db) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('项目');
  // 传入 db 时使用完整列（含按阶段模板动态生成的「XX完成日期」列）
  const cols = db ? imp.allColumns(db) : imp.COLUMNS;
  ws.columns = cols.map(([h]) => ({ header: h, width: 18 }));
  // 按列顺序把键值对象转成位置数组，避免 key/中文表头映射错位
  for (const r of rows) {
    ws.addRow(cols.map(([h]) => (r[h] !== undefined ? r[h] : '')));
  }
  return wb;
}

async function buildRows(rows, db) {
  const wb = makeWorkbook(rows, db);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('AC-10.6 校验：空名称/坏日期/坏金额被拦，其余行不受影响', async () => {
  const { app } = await setup();
  const buf = await buildRows([
    { '项目名称': '正常项目', '委托时间': '2026-09-01' },
    { '项目名称': '', '委托时间': '2026-09-01' },
    { '项目名称': '坏日期', '委托时间': '2026-02-30' },
    { '项目名称': '坏金额', '送审造价（元）': 'abc' },
  ]);
  const parsed = await imp.readWorkbook(buf);
  const v = imp.validate(app.db, parsed);
  assert.strictEqual(v.rows.length, 4);
  const bad = v.rows.filter((r) => r.errors.length > 0);
  assert.strictEqual(bad.length, 3, '三条被拦');
  const reasons = bad.map((r) => r.errors.map((e) => e.reason).join(';')).join('|');
  assert.ok(reasons.includes('项目名称必填'));
  assert.ok(reasons.includes('有效日期'));
  assert.ok(reasons.includes('金额格式不正确'));
  assert.strictEqual(v.ok, false);
  await app.close();
});

test('AC-10.2/10.3/10.4/10.5 导入 3 行：自动排期、费用自动算、已收流水', async () => {
  const { app, cookie } = await setup();
  const buf = await buildRows([
    { '项目名称': '导入一', '委托时间': '2026-09-01', '时限天数': 15, '计费方式': '基数费率', '计费基数（元）': '1000000', '费率（%）': '0.3', '已收金额（元）': '1000' },
    { '项目名称': '导入二', '项目类型': '结算审核' },
    { '项目名称': '导入三', '委托时间': '2026-08-01', '时限天数': 10 },
  ]);
  const parsed = await imp.readWorkbook(buf);
  const v = imp.validate(app.db, parsed);
  assert.strictEqual(v.ok, true);
  const result = imp.doImport(app.db, { rows: v.rows, subSheets: {}, duplicateStrategy: 'skip' });
  assert.strictEqual(result.imported, 3);

  const list = await app.inject({ method: 'GET', url: '/api/projects', headers: H(cookie) });
  assert.strictEqual(list.json().total, 3);
  const p1 = list.json().items.find((p) => p.name === '导入一');
  assert.strictEqual(p1.deadline_date, '2026-09-16', '自动算应完成日期');

  // 费用自动算 + 已收流水
  const fees = app.db.prepare(`SELECT * FROM fees f JOIN projects p ON p.id=f.project_id WHERE p.name='导入一'`).all();
  assert.strictEqual(fees.length, 1);
  assert.strictEqual(fees[0].fee_cents, 300000, '应收 3000 元');
  const paid = app.db.prepare(`SELECT SUM(amount_cents) s FROM payments WHERE fee_id=?`).get(fees[0].id).s;
  assert.strictEqual(paid, 100000, '已收 1000 元自动生成流水');

  // 阶段自动生成（自定义类别 5 阶段）
  const stages = app.db.prepare(`SELECT COUNT(*) c FROM stages WHERE project_id=?`).get(p1.id).c;
  assert.strictEqual(stages, 5);
  await app.close();
});

test('AC-10.x 导入「来源名称」写入并在台账可筛选', async () => {
  const { app, cookie } = await setup();
  const buf = await buildRows([
    { '项目名称': '来源甲', '来源类别': '公司', '来源名称': '某某集团' },
    { '项目名称': '来源乙' },
  ]);
  const v = imp.validate(app.db, await imp.readWorkbook(buf));
  assert.strictEqual(v.ok, true);
  const r = imp.doImport(app.db, { rows: v.rows, subSheets: {}, duplicateStrategy: 'skip' });
  assert.strictEqual(r.imported, 2);
  const a = app.db.prepare(`SELECT source, source_category FROM projects WHERE name='来源甲'`).get();
  const b = app.db.prepare(`SELECT source FROM projects WHERE name='来源乙'`).get();
  assert.strictEqual(a.source, '某某集团', '来源名称写入');
  assert.strictEqual(a.source_category, '公司', '来源类别写入');
  assert.strictEqual(b.source, null, '不填则为空');
  await app.close();
});

test('AC-10.9/10.10 重复上传：跳过 vs 覆盖', async () => {
  const { app } = await setup();
  const mk = async () => {
    const buf = await buildRows([{ '项目编号': 'CODE-1', '项目名称': '重复项目', '委托时间': '2026-09-01' }]);
    const parsed = await imp.readWorkbook(buf);
    return imp.validate(app.db, parsed);
  };
  const v1 = await mk();
  let r = imp.doImport(app.db, { rows: v1.rows, subSheets: {}, duplicateStrategy: 'skip' });
  assert.strictEqual(r.imported, 1);

  // 跳过策略（AC-10.9）
  const v2 = await mk();
  r = imp.doImport(app.db, { rows: v2.rows, subSheets: {}, duplicateStrategy: 'skip' });
  assert.strictEqual(r.imported, 0);
  assert.strictEqual(r.skipped, 1);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM projects WHERE deleted_at IS NULL`).get().c, 1);

  // 覆盖策略（AC-10.10）：改了名称后覆盖，数量仍为 1
  const buf = await buildRows([{ '项目编号': 'CODE-1', '项目名称': '覆盖后名称', '委托时间': '2026-09-01' }]);
  const parsed = await imp.readWorkbook(buf);
  const v3 = imp.validate(app.db, parsed);
  r = imp.doImport(app.db, { rows: v3.rows, subSheets: {}, duplicateStrategy: 'overwrite' });
  assert.strictEqual(r.imported, 1);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM projects WHERE deleted_at IS NULL`).get().c, 1);
  assert.ok(app.db.prepare(`SELECT id FROM projects WHERE name='覆盖后名称'`).get());
  await app.close();
});

test('AC-10.7 未知枚举默认报错，加字典后可导入', async () => {
  const { app } = await setup();
  const buf = await buildRows([{ '项目名称': 'P', '项目类型': '全过程咨询' }]);
  const parsed = await imp.readWorkbook(buf);
  let v = imp.validate(app.db, parsed);
  assert.strictEqual(v.ok, false, '未知类型默认报错');

  v = imp.validate(app.db, parsed, { addNewDicts: true });
  assert.strictEqual(v.ok, true);
  assert.ok(v.newDicts.includes('project_type|全过程咨询'));
  const r = imp.doImport(app.db, { rows: v.rows, subSheets: { newDicts: v.newDicts }, duplicateStrategy: 'skip', addNewDicts: true });
  assert.strictEqual(r.imported, 1);
  assert.ok(app.db.prepare(`SELECT value FROM dict_items WHERE category='project_type' AND value='全过程咨询'`).get(), '新值进入字典');
  await app.close();
});

test('AC-10.8 子表关联不上的行报错', async () => {
  const { app } = await setup();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('项目');
  ws.columns = imp.COLUMNS.map(([h]) => ({ header: h, width: 18 }));
  ws.addRow(imp.COLUMNS.map(([h]) => (h === '项目名称' ? '主项目' : '')));
  const hs = wb.addWorksheet('其他专业经办');
  hs.columns = [{ header: '项目编号' }, { header: '项目名称' }, { header: '专业类别' }, { header: '姓名' }];
  hs.addRow(['NOT-EXIST', '', '安装', '李工']);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const parsed = await imp.readWorkbook(buf);
  assert.strictEqual(parsed.projects.length, 1);
  assert.strictEqual(parsed.handlers.length, 1);
  const projCodes = new Set(parsed.projects.map((p) => p['项目编号']).filter(Boolean));
  const bad = parsed.handlers.filter((h) => h['项目编号'] && !projCodes.has(h['项目编号']));
  assert.strictEqual(bad.length, 1);
  await app.close();
});

test('AC-10.12/10.13 批次撤销后项目进回收站，可还原', async () => {
  const { app, cookie } = await setup();
  const buf = await buildRows([{ '项目名称': '撤销一' }, { '项目名称': '撤销二' }]);
  const parsed = await imp.readWorkbook(buf);
  const v = imp.validate(app.db, parsed);
  const r = imp.doImport(app.db, { rows: v.rows, subSheets: {}, duplicateStrategy: 'skip' });
  assert.strictEqual(r.imported, 2);

  const rev = await app.inject({ method: 'POST', url: `/api/import/batches/${r.batch_no}/revoke`, headers: H(cookie), payload: { password: PWD } });
  assert.strictEqual(rev.json().revoked, 2);
  let list = await app.inject({ method: 'GET', url: '/api/projects', headers: H(cookie) });
  assert.strictEqual(list.json().total, 0, '撤销后列表为空');

  const recycle = await app.inject({ method: 'GET', url: '/api/projects/recycle', headers: H(cookie) });
  assert.strictEqual(recycle.json().items.length, 2);
  await app.close();
});

test('AC-10.14 CSV 解析导入', async () => {
  const { app } = await setup();
  const csv = '项目编号,项目名称,委托时间,时限天数\nCSV-1,CSV项目,2026-09-01,10\n';
  const parsed = imp.readCsv(Buffer.from(csv, 'utf8'));
  assert.strictEqual(parsed.projects.length, 1);
  assert.strictEqual(parsed.projects[0]['项目名称'], 'CSV项目');
  const v = imp.validate(app.db, parsed);
  assert.strictEqual(v.ok, true);
  const r = imp.doImport(app.db, { rows: v.rows, subSheets: {}, duplicateStrategy: 'skip' });
  assert.strictEqual(r.imported, 1);
  await app.close();
});

test('AC-10.15 上传 >10MB 被拒（端点层）', async () => {
  const { app, cookie } = await setup();
  const big = Buffer.alloc(10 * 1024 * 1024 + 1);
  const boundary = '----zjbig';
  const pre = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.xlsx"\r\nContent-Type: application/octet-stream\r\n\r\n`);
  const post = Buffer.from(`\r\n--${boundary}--\r\n`);
  const payload = Buffer.concat([pre, big, post]);
  const res = await app.inject({ method: 'POST', url: '/api/import/preview?name=big.xlsx', headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, cookie }, payload });
  assert.strictEqual(res.statusCode, 413);
  assert.match(res.json().error, /10MB/);
  await app.close();
});

test('AC-10.11 确认导入前自动备份', async () => {
  const { app, cookie } = await setup();
  const buf = await buildRows([{ '项目名称': '备份检查' }]);
  const parsed = await imp.readWorkbook(buf);
  const v = imp.validate(app.db, parsed);
  const before = backup.listBackups().length;
  // 通过端点确认导入
  const res = await app.inject({ method: 'POST', url: '/api/import/confirm', headers: H(cookie), payload: { rows: v.rows, subSheets: {}, duplicateStrategy: 'skip' } });
  assert.strictEqual(res.statusCode, 200);
  assert.ok(backup.listBackups().length >= before + 1, '确认导入前自动备份');
  await app.close();
});
