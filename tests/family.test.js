'use strict';

// 家庭模块（v35 重构）：房屋 / 房间 / 车辆 / 设备 / 服务商 / 记录 / 保修 / 保养 / 票据 / 用品 / 支出
// 以及健康扩展（慢病 / 过敏 / 观察）与设置类开关

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const filesLib = require('../server/lib/files.js');
const { buildApp } = require('../server/index.js');
const d = require('../server/lib/date.js');

const PWD = 'test-pass-123';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-family-'));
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
const json = (r) => JSON.parse(r.body);

async function req(app, cookie, method, url, payload) {
  return app.inject({ method, url, headers: H(cookie), payload });
}

async function okJson(app, cookie, method, url, payload) {
  const r = await req(app, cookie, method, url, payload);
  assert.strictEqual(r.statusCode, 200, `${method} ${url} => ${r.statusCode} ${r.body}`);
  return json(r);
}

async function mk(app, cookie, url, payload) {
  return (await okJson(app, cookie, 'POST', url, payload)).id;
}

function multipartBody(fields, files) {
  const boundary = '----zj-family';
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

async function upload(app, cookie, fields, files) {
  const { body, boundary } = multipartBody(fields, files);
  return app.inject({
    method: 'POST', url: '/api/home/attachments',
    headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body,
  });
}

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

// ---------- v35 迁移：旧资产模型 -> 新家居模型 ----------
test('v35 迁移：旧资产/记录/提醒/票据/日程正确映射到新表', async () => {
  fresh();
  let db = dbm.open();
  const T = '2026-09-01 10:00:00';
  const soon = d.addDays(d.today(), 20);

  // 旧表仍保留在 schema.sql，这里用最小结构兜底（若已被删除也能建起来）
  db.exec(`
    CREATE TABLE IF NOT EXISTS assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT '设备',
      location TEXT, buy_date TEXT, price_cents INTEGER, warranty_until TEXT, mileage_km INTEGER,
      address TEXT, area_sqm REAL, year_built INTEGER, brand TEXT, model_no TEXT, serial_no TEXT,
      property_id INTEGER, expire_date TEXT, quantity TEXT, note TEXT,
      archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS asset_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT, asset_id INTEGER NOT NULL, date TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT '保养', cost_cents INTEGER, vendor TEXT, mileage_km INTEGER,
      note TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS asset_reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, asset_id INTEGER NOT NULL, title TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'date', next_date TEXT, interval_days INTEGER,
      next_mileage INTEGER, interval_km INTEGER, active INTEGER NOT NULL DEFAULT 1,
      note TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS asset_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT, asset_id INTEGER NOT NULL, file_name TEXT NOT NULL,
      stored_path TEXT NOT NULL, file_size INTEGER NOT NULL, file_type TEXT NOT NULL,
      category TEXT, uploaded_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS asset_providers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT '维修',
      phone TEXT, address TEXT, note TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `);

  const insAsset = db.prepare(
    `INSERT INTO assets(id,name,category,location,buy_date,price_cents,mileage_km,address,area_sqm,year_built,
       brand,model_no,serial_no,property_id,expire_date,quantity,note,archived,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  );
  insAsset.run(1, '城南的房子', '房屋', '城南', '2020-05-01', 20000000, null, '城南路 1 号', 89.5, 2015,
    null, null, null, null, null, null, '自住', 0, T, T);
  insAsset.run(2, '卡罗拉', '车辆', null, '2021-06-01', 12800000, 12000,
    null, null, 2021, null, '双擎精英版', 'VIN2021', null, null, null, null, 0, T, T);
  insAsset.run(3, '客厅空调', '设备', '客厅', '2022-07-01', 500000, null,
    null, null, null, '格力', 'KFR-35', 'SN2024001', 1, null, null, null, 0, T, T);
  insAsset.run(4, '纯牛奶', '食品', '冰箱', null, null, null,
    null, null, null, null, null, null, null, soon, '2 盒', null, 0, T, T);

  const insRec = db.prepare(
    `INSERT INTO asset_records(asset_id,date,type,cost_cents,vendor,mileage_km,note,created_at)
     VALUES(?,?,?,?,?,?,?,?)`
  );
  insRec.run(2, '2026-08-01', '保养', 58000, '4S 店', 15000, '换机油', T);
  insRec.run(2, '2026-08-02', '维修', 12000, '修理厂', 16000, null, T);
  insRec.run(2, '2026-08-03', '年检', null, null, null, null, T);
  insRec.run(2, '2026-08-04', '其他', null, null, null, null, T);

  const insRm = db.prepare(
    `INSERT INTO asset_reminders(id,asset_id,title,mode,next_date,interval_days,next_mileage,interval_km,active,note,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`
  );
  insRm.run(1, 2, '换机油', 'date', d.addDays(d.today(), 5), 180, null, null, 1, '按日期', T);
  insRm.run(2, 2, '小保养', 'mileage', null, null, 20000, 5000, 1, '按里程', T);

  db.prepare(
    `INSERT INTO asset_files(asset_id,file_name,stored_path,file_size,file_type,category,uploaded_at)
     VALUES(?,?,?,?,?,?,?)`
  ).run(1, '发票.pdf', 'home/properties/1/202609/发票.pdf', 1024, 'application/pdf', '票据', T);

  db.prepare(
    `INSERT INTO todos(title,plan_date,time,type,source_type,source_id,done,sort_order)
     VALUES(?,?,?,?,?,?,?,?)`
  ).run('卡罗拉 · 换机油', d.addDays(d.today(), 5), '全天', 'life', 'asset', 1, 0, 0);

  // 降回 v34 并清掉迁移标记
  db.prepare(`UPDATE meta SET value='34' WHERE key='schema_version'`).run();
  db.prepare(`DELETE FROM meta WHERE key='home_rebuild_v35'`).run();
  db.close();
  dbm.close();

  db = dbm.open();
  assert.strictEqual(dbm.schemaVersion(db), dbm.LATEST_VERSION);
  assert.ok(db.prepare(`SELECT value FROM meta WHERE key='home_rebuild_v35'`).get(), '迁移应打标记');

  // 房屋 / 车辆 / 设备 / 用品
  const props = db.prepare(`SELECT * FROM properties`).all();
  assert.strictEqual(props.length, 1);
  assert.strictEqual(props[0].name, '城南的房子');
  assert.strictEqual(props[0].type, 'HOUSE');
  assert.strictEqual(props[0].address, '城南路 1 号');
  assert.strictEqual(props[0].purchase_date, '2020-05-01');
  assert.strictEqual(props[0].purchase_price_cents, 20000000);
  assert.strictEqual(props[0].year_built, 2015);
  assert.strictEqual(props[0].area_sqm, 89.5);
  assert.strictEqual(props[0].notes, '自住');

  const vehicles = db.prepare(`SELECT * FROM vehicles`).all();
  assert.strictEqual(vehicles.length, 1);
  assert.strictEqual(vehicles[0].name, '卡罗拉');
  assert.strictEqual(vehicles[0].current_mileage, 12000);
  assert.strictEqual(vehicles[0].purchase_price_cents, 12800000);
  assert.strictEqual(vehicles[0].model, '双擎精英版', '旧 model_no 进 vehicles.model');

  const equip = db.prepare(`SELECT * FROM equipment`).all();
  assert.strictEqual(equip.length, 1);
  assert.strictEqual(equip[0].name, '客厅空调');
  assert.strictEqual(equip[0].category, '家电');
  assert.strictEqual(equip[0].manufacturer, '格力');
  assert.strictEqual(equip[0].model_number, 'KFR-35');
  assert.strictEqual(equip[0].serial_number, 'SN2024001');
  assert.strictEqual(equip[0].property_id, props[0].id, '设备应挂到映射后的房屋 id');

  const supplies = db.prepare(`SELECT * FROM supplies`).all();
  assert.strictEqual(supplies.length, 1);
  assert.strictEqual(supplies[0].name, '纯牛奶');
  assert.strictEqual(supplies[0].category, '食品');
  // v39：旧「2 盒」自动拆成数量 + 单位
  assert.strictEqual(supplies[0].quantity, '2');
  assert.strictEqual(supplies[0].unit, '盒');
  assert.strictEqual(supplies[0].expire_date, soon);

  // 记录：类别映射
  const recs = db.prepare(`SELECT * FROM service_records ORDER BY id`).all();
  assert.strictEqual(recs.length, 4);
  assert.deepStrictEqual(recs.map((r) => r.category), ['ROUTINE', 'REPAIR', 'INSPECTION', 'OTHER']);
  recs.forEach((r) => {
    assert.strictEqual(r.asset_type, 'VEHICLE');
    assert.strictEqual(r.asset_id, vehicles[0].id);
  });
  assert.strictEqual(recs[0].title, '保养');
  assert.strictEqual(recs[0].cost_cents, 58000);
  assert.strictEqual(recs[0].vendor, '4S 店');
  assert.strictEqual(recs[0].mileage_at_service, 15000);

  // 保养计划：日期 / 里程
  const scheds = db.prepare(`SELECT * FROM maintenance_schedules ORDER BY id`).all();
  assert.strictEqual(scheds.length, 2);
  const dateSched = scheds.find((s) => s.title === '换机油');
  assert.ok(dateSched, '按日期提醒应变成保养计划');
  assert.strictEqual(dateSched.asset_type, 'VEHICLE');
  assert.strictEqual(dateSched.asset_id, vehicles[0].id);
  assert.strictEqual(dateSched.interval_days, 180);
  assert.strictEqual(dateSched.next_due_date, d.addDays(d.today(), 5));
  assert.strictEqual(dateSched.is_active, 1);
  const mileSched = scheds.find((s) => s.title === '小保养');
  assert.strictEqual(mileSched.interval_miles, 5000);
  assert.strictEqual(mileSched.next_due_mileage, 20000);
  assert.strictEqual(mileSched.interval_days, null);

  // 票据
  const atts = db.prepare(`SELECT * FROM home_attachments`).all();
  assert.strictEqual(atts.length, 1);
  assert.strictEqual(atts[0].asset_type, 'PROPERTY');
  assert.strictEqual(atts[0].asset_id, props[0].id);
  assert.strictEqual(atts[0].file_name, '发票.pdf');
  assert.strictEqual(atts[0].category, '票据');
  assert.strictEqual(atts[0].record_type, 'DOCUMENT');

  // 旧日程改挂到新保养计划
  const todos = db.prepare(`SELECT * FROM todos`).all();
  assert.strictEqual(todos.length, 1);
  assert.strictEqual(todos[0].source_type, 'maintenance');
  assert.strictEqual(todos[0].source_id, dateSched.id);

  // 幂等：版本已是最新时再迁移为空跑；强行回退到 34 时靠标记不重复写入
  assert.deepStrictEqual(dbm.migrate(db), { from: dbm.LATEST_VERSION, to: dbm.LATEST_VERSION, migrated: false });
  db.prepare(`UPDATE meta SET value='34' WHERE key='schema_version'`).run();
  const again = dbm.migrate(db);
  assert.strictEqual(again.migrated, true);
  assert.strictEqual(dbm.schemaVersion(db), dbm.LATEST_VERSION);
  assert.strictEqual(db.prepare(`SELECT COUNT(*) c FROM properties`).get().c, 1);
  assert.strictEqual(db.prepare(`SELECT COUNT(*) c FROM service_records`).get().c, 4);
  assert.strictEqual(db.prepare(`SELECT COUNT(*) c FROM maintenance_schedules`).get().c, 2);
  assert.strictEqual(db.prepare(`SELECT COUNT(*) c FROM home_attachments`).get().c, 1);
  dbm.close();
});

test('v35 迁移·旧服务商映射：按名称去重、type 存 specialty、电话地址备注保留', async () => {
  fresh();
  let db = dbm.open();
  const T = '2026-09-01 10:00:00';
  db.exec(`
    CREATE TABLE IF NOT EXISTS asset_providers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT '维修',
      phone TEXT, address TEXT, note TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `);
  const ins = db.prepare(
    `INSERT INTO asset_providers(name,type,phone,address,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`
  );
  ins.run('王师傅', '维修', '13800000000', '城南', '水电维修', T, T);
  ins.run('王师傅', '保洁', '13900000000', null, '重复名字', T, T);
  ins.run('李阿姨', '保洁', '13700000000', '城北', '每周一次', T, T);
  db.prepare(`UPDATE meta SET value='34' WHERE key='schema_version'`).run();
  db.prepare(`DELETE FROM meta WHERE key='home_rebuild_v35'`).run();
  dbm.close();

  db = dbm.open();
  assert.strictEqual(dbm.schemaVersion(db), dbm.LATEST_VERSION, '应已迁移到最新版');
  const rows = db.prepare(`SELECT * FROM providers ORDER BY id`).all();
  assert.strictEqual(rows.length, 2, '同名服务商只保留一条');
  const wang = rows.find((r) => r.name === '王师傅');
  assert.strictEqual(wang.specialty, '维修');
  assert.strictEqual(wang.phone, '13800000000', '电话不能丢');
  assert.strictEqual(wang.address, '城南');
  assert.strictEqual(wang.notes, '水电维修');
  assert.ok(rows.some((r) => r.name === '李阿姨' && r.specialty === '保洁'));
  dbm.close();
});

// ---------- 房屋 ----------
test('房屋：增删改查、计数、删除后设备解绑且记录/保修/保养/附件清空', async () => {
  const { app, cookie } = await setup();
  const dirWeek = d.addDays(d.today(), 10);

  const pid = await mk(app, cookie, '/api/home/properties', {
    name: '城南的房子', type: 'HOUSE', address: '城南路 1 号', purchase_date: '2020-05-01',
    purchase_price_cents: 20000000, year_built: 2015, area_sqm: 89.5, notes: '自住',
  });

  let list = await okJson(app, cookie, 'GET', '/api/home/properties');
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].rooms_count, 0);
  assert.strictEqual(list[0].equipment_count, 0);

  const rid = await mk(app, cookie, `/api/home/properties/${pid}/rooms`, { name: '客厅', level: '1F', area: 20.5 });
  const eid = await mk(app, cookie, '/api/home/equipment', {
    name: '客厅空调', category: 'HVAC', manufacturer: '格力', property_id: pid, room_id: rid, location: '角落',
  });

  list = await okJson(app, cookie, 'GET', '/api/home/properties');
  assert.strictEqual(list[0].rooms_count, 1);
  assert.strictEqual(list[0].equipment_count, 1);

  const det = await okJson(app, cookie, 'GET', `/api/home/properties/${pid}`);
  assert.strictEqual(det.property.name, '城南的房子');
  assert.strictEqual(det.property.area_sqm, 89.5);
  assert.strictEqual(det.rooms.length, 1);
  assert.strictEqual(det.rooms[0].name, '客厅');
  assert.strictEqual(det.equipment.length, 1);
  assert.strictEqual(det.equipment[0].room_name, '客厅');

  await okJson(app, cookie, 'PUT', `/api/home/properties/${pid}`, {
    name: '城南新居', type: 'HOUSE', address: '城南路 2 号', purchase_date: '2020-05-01',
    purchase_price_cents: 21000000, year_built: 2016, area_sqm: 95, notes: '翻新',
  });
  const det2 = await okJson(app, cookie, 'GET', `/api/home/properties/${pid}`);
  assert.strictEqual(det2.property.name, '城南新居');
  assert.strictEqual(det2.property.address, '城南路 2 号');
  assert.strictEqual(det2.property.area_sqm, 95);

  // 房屋下挂的记录 / 保修 / 保养 / 附件
  const recId = await mk(app, cookie, '/api/home/records', {
    asset_type: 'PROPERTY', asset_id: pid, date: d.today(), title: '屋顶补漏', cost_cents: 30000,
  });
  const warId = await mk(app, cookie, '/api/home/warranties', {
    asset_type: 'PROPERTY', asset_id: pid, product_name: '屋顶防水', expiration_date: dirWeek,
  });
  await mk(app, cookie, '/api/home/maintenance', {
    asset_type: 'PROPERTY', asset_id: pid, title: '清理雨水管', interval_days: 180, next_due_date: dirWeek,
  });
  const up = await upload(app, cookie, { asset_type: 'PROPERTY', asset_id: pid, category: '票据' }, [
    { name: '房产证.pdf', type: 'application/pdf', data: Buffer.from('proof') },
  ]);
  assert.strictEqual(up.statusCode, 200, up.body);
  const att = json(up);
  const storedAbs = filesLib.absolute(
    app.db.prepare(`SELECT stored_path FROM home_attachments WHERE id=?`).get(att.id).stored_path
  );
  assert.ok(fs.existsSync(storedAbs), '附件文件应已落盘');

  assert.ok(recId && warId);

  // 删除房屋
  await okJson(app, cookie, 'DELETE', `/api/home/properties/${pid}`);
  assert.strictEqual((await req(app, cookie, 'GET', `/api/home/properties/${pid}`)).statusCode, 404);

  const e = app.db.prepare(`SELECT * FROM equipment WHERE id=?`).get(eid);
  assert.strictEqual(e.property_id, null, '设备所属房屋应置空');
  assert.strictEqual(e.room_id, null, '设备所属房间应置空');
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM rooms WHERE property_id=?`).get(pid).c, 0);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM service_records WHERE asset_type='PROPERTY' AND asset_id=?`).get(pid).c, 0);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM warranties WHERE asset_type='PROPERTY' AND asset_id=?`).get(pid).c, 0);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM maintenance_schedules WHERE asset_type='PROPERTY' AND asset_id=?`).get(pid).c, 0);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM home_attachments WHERE asset_type='PROPERTY' AND asset_id=?`).get(pid).c, 0);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM todos WHERE source_type='maintenance'`).get().c, 0);
  assert.ok(!fs.existsSync(storedAbs), '删除房屋应删掉附件文件');

  // 必填校验
  assert.strictEqual((await req(app, cookie, 'POST', '/api/home/properties', { name: '' })).statusCode, 400);
  assert.strictEqual((await req(app, cookie, 'DELETE', '/api/home/properties/9999')).statusCode, 404);
});

// ---------- 房间 + 墙漆 ----------
test('房间墙漆整体替换，删房间后设备房间归属置空', async () => {
  const { app, cookie } = await setup();
  const pid = await mk(app, cookie, '/api/home/properties', { name: '老房子' });

  const rid = await mk(app, cookie, `/api/home/properties/${pid}/rooms`, {
    name: '客厅', level: '1F', area: 22, flooring_type: '木地板', flooring_product: '圣象',
    paints: [
      { surface: '墙面', brand: '立邦', color_name: '暖白', color_code: 'N-01', finish: '哑光' },
      { surface: '顶面', brand: '多乐士', color_name: '纯白' },
      { surface: '', color_name: '无表面应忽略' },
    ],
  });

  let det = await okJson(app, cookie, 'GET', `/api/home/properties/${pid}`);
  assert.strictEqual(det.rooms.length, 1);
  assert.strictEqual(det.rooms[0].paints.length, 2, '缺 surface 的墙漆应被忽略');
  assert.deepStrictEqual(det.rooms[0].paints.map((p) => p.sort_order), [0, 1]);
  assert.strictEqual(det.rooms[0].paints[0].color_name, '暖白');

  // 整体替换：旧墙漆被删、新墙漆入库
  await okJson(app, cookie, 'PUT', `/api/home/rooms/${rid}`, {
    name: '起居室', paints: [{ surface: '墙面', color_name: '米白', sort_order: 9 }],
  });
  det = await okJson(app, cookie, 'GET', `/api/home/properties/${pid}`);
  assert.strictEqual(det.rooms[0].name, '起居室');
  assert.strictEqual(det.rooms[0].paints.length, 1);
  assert.strictEqual(det.rooms[0].paints[0].color_name, '米白');
  assert.strictEqual(det.rooms[0].paints[0].sort_order, 0, 'sort_order 按提交顺序从 0 递增');

  // 再换两条
  await okJson(app, cookie, 'PUT', `/api/home/rooms/${rid}`, {
    name: '起居室',
    paints: [{ surface: '墙面', color_name: '雾霾蓝' }, { surface: '顶面', color_name: '奶油白' }],
  });
  const paints = app.db.prepare(`SELECT * FROM room_paints WHERE room_id=? ORDER BY sort_order, id`).all(rid);
  assert.strictEqual(paints.length, 2);
  assert.deepStrictEqual(paints.map((p) => p.sort_order), [0, 1]);
  assert.strictEqual(paints[0].color_name, '雾霾蓝');

  // 删房间：设备 room_id 置空，墙漆级联删除
  const eid = await mk(app, cookie, '/api/home/equipment', { name: '吊灯', category: 'ELECTRONICS', property_id: pid, room_id: rid });
  await okJson(app, cookie, 'DELETE', `/api/home/rooms/${rid}`);
  assert.strictEqual(app.db.prepare(`SELECT room_id FROM equipment WHERE id=?`).get(eid).room_id, null);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM room_paints WHERE room_id=?`).get(rid).c, 0);
  assert.strictEqual((await req(app, cookie, 'DELETE', `/api/home/rooms/${rid}`)).statusCode, 404);
  assert.strictEqual((await req(app, cookie, 'POST', `/api/home/properties/9999/rooms`, { name: 'x' })).statusCode, 404);
  assert.strictEqual((await req(app, cookie, 'POST', `/api/home/properties/${pid}/rooms`, { name: '' })).statusCode, 400);
});

// ---------- 车辆 ----------
test('车辆：增改删，记录里程只增不减', async () => {
  const { app, cookie } = await setup();
  const vid = await mk(app, cookie, '/api/home/vehicles', {
    name: '卡罗拉', make: '丰田', model: '双擎', year: 2020, vin: 'VIN001', color: '白',
    purchase_date: '2021-06-01', purchase_price_cents: 12800000, current_mileage: 10000, meter_unit: 'KM',
  });

  let list = await okJson(app, cookie, 'GET', '/api/home/vehicles');
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].name, '卡罗拉');
  assert.strictEqual(list[0].current_mileage, 10000);

  await okJson(app, cookie, 'PUT', `/api/home/vehicles/${vid}`, {
    name: '卡罗拉双擎', model: '双擎', current_mileage: 12000, color: '银',
  });
  let det = await okJson(app, cookie, 'GET', `/api/home/vehicles/${vid}`);
  assert.strictEqual(det.vehicle.name, '卡罗拉双擎');
  assert.strictEqual(det.vehicle.current_mileage, 12000);
  assert.strictEqual(det.vehicle.color, '银');

  // 记录里程更大 -> 当前里程同步变大
  await mk(app, cookie, '/api/home/records', {
    asset_type: 'VEHICLE', asset_id: vid, date: d.today(), title: '换机油', mileage_at_service: 15000, cost_cents: 58000,
  });
  det = await okJson(app, cookie, 'GET', `/api/home/vehicles/${vid}`);
  assert.strictEqual(det.vehicle.current_mileage, 15000);
  assert.strictEqual(det.records.length, 1);
  assert.strictEqual(det.records[0].asset_route, `#/family/vehicles/${vid}`);

  // 更小里程不会把车改小
  await mk(app, cookie, '/api/home/records', {
    asset_type: 'VEHICLE', asset_id: vid, date: d.addDays(d.today(), -1), title: '补录旧维修', mileage_at_service: 12000,
  });
  det = await okJson(app, cookie, 'GET', `/api/home/vehicles/${vid}`);
  assert.strictEqual(det.vehicle.current_mileage, 15000, '里程只增不减');

  assert.strictEqual((await req(app, cookie, 'PUT', `/api/home/vehicles/${vid}`, { name: '' })).statusCode, 400);

  await okJson(app, cookie, 'DELETE', `/api/home/vehicles/${vid}`);
  assert.strictEqual((await req(app, cookie, 'GET', `/api/home/vehicles/${vid}`)).statusCode, 404);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM service_records WHERE asset_type='VEHICLE' AND asset_id=?`).get(vid).c, 0);
  assert.strictEqual((await req(app, cookie, 'DELETE', `/api/home/vehicles/${vid}`)).statusCode, 404);
});

// ---------- 设备 ----------
test('设备：新增、按房屋/房间/分类/关键词过滤、详情带名称、删除', async () => {
  const { app, cookie } = await setup();
  const pid = await mk(app, cookie, '/api/home/properties', { name: '城南的房子' });
  const rid = await mk(app, cookie, `/api/home/properties/${pid}/rooms`, { name: '客厅' });

  const acId = await mk(app, cookie, '/api/home/equipment', {
    name: '客厅空调', category: 'hvac', manufacturer: '格力', model_number: 'KFR-35',
    serial_number: 'SN1', property_id: pid, room_id: rid, purchase_date: d.today(), purchase_price_cents: 350000,
  });
  const waterId = await mk(app, cookie, '/api/home/equipment', {
    name: '净水器', category: 'WATER', manufacturer: '美的',
  });
  await mk(app, cookie, '/api/home/equipment', { name: '杂项', category: '宠物电器' });

  const all = await okJson(app, cookie, 'GET', '/api/home/equipment');
  assert.strictEqual(all.length, 3);
  const bad = all.find((e) => e.name === '杂项');
  assert.strictEqual(bad.category, '宠物电器', '自定义类别按字典可自由保存');

  assert.strictEqual((await okJson(app, cookie, 'GET', `/api/home/equipment?property_id=${pid}`)).length, 1);
  assert.strictEqual((await okJson(app, cookie, 'GET', `/api/home/equipment?room_id=${rid}`)).length, 1);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/equipment?category=HVAC')).length, 1);
  assert.strictEqual((await okJson(app, cookie, 'GET', `/api/home/equipment?category=${encodeURIComponent('暖通')}`)).length, 1);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/equipment?q=格力')).length, 1);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/equipment?q=不存在的名字')).length, 0);

  const det = await okJson(app, cookie, 'GET', `/api/home/equipment/${acId}`);
  assert.strictEqual(det.equipment.name, '客厅空调');
  assert.strictEqual(det.equipment.category, '暖通');
  assert.strictEqual(det.equipment.property_name, '城南的房子');
  assert.strictEqual(det.equipment.room_name, '客厅');

  await okJson(app, cookie, 'DELETE', `/api/home/equipment/${acId}`);
  assert.strictEqual((await req(app, cookie, 'GET', `/api/home/equipment/${acId}`)).statusCode, 404);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/equipment')).length, 2);
  assert.ok(waterId);
});

// ---------- 服务记录 ----------
test('服务记录：校验、按类型/资产/年份/关键词过滤、名与跳转、修改删除', async () => {
  const { app, cookie } = await setup();
  const pid = await mk(app, cookie, '/api/home/properties', { name: '城南的房子' });
  const vid = await mk(app, cookie, '/api/home/vehicles', { name: '卡罗拉', current_mileage: 10000 });
  const eid = await mk(app, cookie, '/api/home/equipment', { name: '空调' });

  // 校验
  assert.strictEqual((await req(app, cookie, 'POST', '/api/home/records', {
    asset_type: 'PERSON', asset_id: pid, date: d.today(), title: 'x',
  })).statusCode, 400, 'PERSON 不能记服务记录');
  assert.strictEqual((await req(app, cookie, 'POST', '/api/home/records', {
    asset_type: 'NOPE', asset_id: pid, date: d.today(), title: 'x',
  })).statusCode, 400);
  assert.strictEqual((await req(app, cookie, 'POST', '/api/home/records', {
    asset_type: 'VEHICLE', asset_id: 9999, date: d.today(), title: 'x',
  })).statusCode, 400, '资产不存在应 400');
  assert.strictEqual((await req(app, cookie, 'POST', '/api/home/records', {
    asset_type: 'PROPERTY', asset_id: pid, date: d.today(), title: '   ',
  })).statusCode, 400, '空标题应 400');
  assert.strictEqual((await req(app, cookie, 'POST', '/api/home/records', {
    asset_type: 'PROPERTY', asset_id: pid, date: '2026-13-40', title: '补漏',
  })).statusCode, 400, '非法日期应 400');
  assert.strictEqual((await req(app, cookie, 'POST', '/api/home/records', {
    asset_type: 'PROPERTY', asset_id: pid, title: '补漏',
  })).statusCode, 400, '缺日期应 400');

  const oldYear = '2024-06-01';
  const rid1 = await mk(app, cookie, '/api/home/records', {
    asset_type: 'VEHICLE', asset_id: vid, date: oldYear, title: '换机油', description: '机油滤芯全换',
    vendor: '4S 店', cost_cents: 58000, category: 'ROUTINE', mileage_at_service: 15000,
  });
  await mk(app, cookie, '/api/home/records', {
    asset_type: 'PROPERTY', asset_id: pid, date: d.today(), title: '屋顶补漏', vendor: '张师傅', cost_cents: 30000,
  });
  await mk(app, cookie, '/api/home/records', { asset_type: 'EQUIPMENT', asset_id: eid, date: d.today(), title: '清洗滤网' });

  const byType = await okJson(app, cookie, 'GET', '/api/home/records?asset_type=vehicle');
  assert.strictEqual(byType.length, 1);
  assert.strictEqual(byType[0].id, rid1);
  assert.strictEqual(byType[0].asset_name, '卡罗拉');
  assert.strictEqual(byType[0].asset_route, `#/family/vehicles/${vid}`);

  assert.strictEqual((await okJson(app, cookie, 'GET', `/api/home/records?asset_type=PROPERTY&asset_id=${pid}`)).length, 1,
    '资产 id 在各表内独立编号，必须配合 asset_type 过滤');
  assert.strictEqual((await okJson(app, cookie, 'GET', `/api/home/records?asset_type=VEHICLE&asset_id=${vid}`)).length, 1);
  assert.strictEqual((await okJson(app, cookie, 'GET', `/api/home/records?year=2024`)).length, 1);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/records?q=机油')).length, 1);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/records?q=4S')).length, 1);
  assert.strictEqual((await okJson(app, cookie, 'GET', `/api/home/records?asset_type=PROPERTY&year=${d.today().slice(0, 4)}`)).length, 1);

  await okJson(app, cookie, 'PUT', `/api/home/records/${rid1}`, {
    date: '2024-07-01', title: '大保养', description: '全合成', vendor: '修理厂', cost_cents: 70000, category: 'REPAIR',
  });
  const after = await okJson(app, cookie, 'GET', `/api/home/records?asset_type=VEHICLE`);
  assert.strictEqual(after[0].title, '大保养');
  assert.strictEqual(after[0].date, '2024-07-01');
  assert.strictEqual(after[0].cost_cents, 70000);

  await okJson(app, cookie, 'DELETE', `/api/home/records/${rid1}`);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/records?asset_type=VEHICLE')).length, 0);
  assert.strictEqual((await req(app, cookie, 'DELETE', `/api/home/records/${rid1}`)).statusCode, 404);
  assert.strictEqual((await req(app, cookie, 'PUT', `/api/home/records/${rid1}`, { date: d.today(), title: 'x' })).statusCode, 404);
});

// ---------- 保修 ----------
test('保修：增删改查、关键词过滤、返回资产名', async () => {
  const { app, cookie } = await setup();
  const pid = await mk(app, cookie, '/api/home/properties', { name: '城南的房子' });
  const exp = d.addDays(d.today(), 60);

  assert.strictEqual((await req(app, cookie, 'POST', '/api/home/warranties', {
    asset_type: 'PROPERTY', asset_id: pid, product_name: '',
  })).statusCode, 400);
  assert.strictEqual((await req(app, cookie, 'POST', '/api/home/warranties', {
    asset_type: 'VEHICLE', asset_id: 9999, product_name: '热水器',
  })).statusCode, 400);

  const wid = await mk(app, cookie, '/api/home/warranties', {
    asset_type: 'PROPERTY', asset_id: pid, product_name: '热水器', purchase_date: d.today(),
    expiration_date: exp, vendor: '苏宁', vendor_phone: '400', notes: '整机三年',
  });

  const all = await okJson(app, cookie, 'GET', '/api/home/warranties');
  assert.strictEqual(all.length, 1);
  assert.strictEqual(all[0].product_name, '热水器');
  assert.strictEqual(all[0].asset_name, '城南的房子');
  assert.strictEqual(all[0].asset_route, `#/family/properties/${pid}`);

  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/warranties?q=苏宁')).length, 1);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/warranties?q=不存在')).length, 0);
  assert.strictEqual((await okJson(app, cookie, 'GET', `/api/home/warranties?asset_type=PROPERTY&asset_id=${pid}`)).length, 1);

  await okJson(app, cookie, 'PUT', `/api/home/warranties/${wid}`, {
    product_name: '燃气热水器', expiration_date: d.addDays(d.today(), 90), vendor: '京东',
  });
  const upd = await okJson(app, cookie, 'GET', `/api/home/warranties?asset_type=PROPERTY`);
  assert.strictEqual(upd[0].product_name, '燃气热水器');
  assert.strictEqual(upd[0].vendor, '京东');

  await okJson(app, cookie, 'DELETE', `/api/home/warranties/${wid}`);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/warranties')).length, 0);
  assert.strictEqual((await req(app, cookie, 'DELETE', `/api/home/warranties/${wid}`)).statusCode, 404);
});

// ---------- 保养计划 ----------
test('保养计划：日程同步、完成顺延、按里程顺延、停用与删除清理日程', async () => {
  const { app, cookie } = await setup();
  const vid = await mk(app, cookie, '/api/home/vehicles', { name: '小车', current_mileage: 10000 });
  const day1 = d.addDays(d.today(), 5);

  // 必填校验
  assert.strictEqual((await req(app, cookie, 'POST', '/api/home/maintenance', {
    asset_type: 'VEHICLE', asset_id: vid, title: '换机油',
  })).statusCode, 400, '日期/里程至少填一个');

  // 非车辆资产：里程字段传了也不落库，避免房屋保养显示成车的保养
  const pid = await mk(app, cookie, '/api/home/properties', { name: '房子' });
  const hid = await mk(app, cookie, '/api/home/maintenance', {
    asset_type: 'PROPERTY', asset_id: pid, title: '外墙检查', interval_days: 365,
    interval_miles: 5000, next_due_date: day1, next_due_mileage: 6000,
  });
  const hrow = app.db.prepare(`SELECT * FROM maintenance_schedules WHERE id=?`).get(hid);
  assert.strictEqual(hrow.interval_miles, null);
  assert.strictEqual(hrow.next_due_mileage, null);
  assert.strictEqual(hrow.reminder_miles_before, 0);

  const sid = await mk(app, cookie, '/api/home/maintenance', {
    asset_type: 'VEHICLE', asset_id: vid, title: '换机油', interval_days: 90, next_due_date: day1,
    reminder_days_before: 7,
  });
  let todos = app.db.prepare(`SELECT * FROM todos WHERE source_type='maintenance' AND source_id=?`).all(sid);
  assert.strictEqual(todos.length, 1);
  assert.strictEqual(todos[0].title, '小车 · 换机油');
  assert.strictEqual(todos[0].plan_date, day1);
  assert.strictEqual(todos[0].done, 0);
  assert.strictEqual(todos[0].type, 'life');

  // PUT 改日期 -> 日程同步
  const day2 = d.addDays(d.today(), 9);
  await okJson(app, cookie, 'PUT', `/api/home/maintenance/${sid}`, {
    title: '换机油', interval_days: 90, next_due_date: day2,
  });
  todos = app.db.prepare(`SELECT * FROM todos WHERE source_type='maintenance' AND source_id=?`).all(sid);
  assert.strictEqual(todos.length, 1, '同步不应产生第二条日程');
  assert.strictEqual(todos[0].plan_date, day2);

  assert.strictEqual((await req(app, cookie, 'PUT', `/api/home/maintenance/${sid}`, { title: '换机油' })).statusCode, 400);

  // 完成：写 ROUTINE 记录 + 顺延 + 旧日程换新
  const doneDay = d.today();
  const done = await okJson(app, cookie, 'POST', `/api/home/maintenance/${sid}/complete`, {
    date: doneDay, mileage: 15000, cost_cents: 40000, vendor: '4S 店', note: '全合成',
  });
  assert.ok(done.record_id);
  assert.strictEqual(done.next_due_date, d.addDays(doneDay, 90));
  const rec = app.db.prepare(`SELECT * FROM service_records WHERE id=?`).get(done.record_id);
  assert.strictEqual(rec.category, 'ROUTINE');
  assert.strictEqual(rec.asset_type, 'VEHICLE');
  assert.strictEqual(rec.asset_id, vid);
  assert.strictEqual(rec.title, '换机油');
  assert.strictEqual(rec.cost_cents, 40000);
  assert.strictEqual(rec.mileage_at_service, 15000);
  const sched = app.db.prepare(`SELECT * FROM maintenance_schedules WHERE id=?`).get(sid);
  assert.strictEqual(sched.last_completed_date, doneDay);
  assert.strictEqual(sched.last_completed_mileage, 15000);
  assert.strictEqual(sched.next_due_date, d.addDays(doneDay, 90));
  todos = app.db.prepare(`SELECT * FROM todos WHERE source_type='maintenance' AND source_id=?`).all(sid);
  assert.strictEqual(todos.length, 1, '旧日程删掉，只留新的一条');
  assert.strictEqual(todos[0].plan_date, d.addDays(doneDay, 90));
  assert.strictEqual(todos[0].done, 0);
  assert.strictEqual(app.db.prepare(`SELECT current_mileage m FROM vehicles WHERE id=?`).get(vid).m, 15000);

  // 按里程计划
  const msid = await mk(app, cookie, '/api/home/maintenance', {
    asset_type: 'VEHICLE', asset_id: vid, title: '小保养', interval_miles: 5000, next_due_mileage: 20000,
  });
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM todos WHERE source_type='maintenance' AND source_id=?`).get(msid).c, 0,
    '按里程计划没有日期，不生成日程');
  const mdone = await okJson(app, cookie, 'POST', `/api/home/maintenance/${msid}/complete`, { date: d.today(), mileage: 20000 });
  assert.strictEqual(mdone.next_due_mileage, 25000, '下次里程 = 本次 + 间隔');
  assert.strictEqual(app.db.prepare(`SELECT next_due_mileage n FROM maintenance_schedules WHERE id=?`).get(msid).n, 25000);

  // 列表按资产过滤并带 remain_miles
  const list = await okJson(app, cookie, 'GET', `/api/home/maintenance?asset_type=VEHICLE&asset_id=${vid}`);
  assert.strictEqual(list.length, 2);
  const m2 = list.find((s) => s.id === msid);
  assert.strictEqual(m2.current_mileage, 20000);
  assert.strictEqual(m2.remain_miles, 5000);

  // 停用 -> 日程清掉
  await okJson(app, cookie, 'PUT', `/api/home/maintenance/${sid}`, {
    title: '换机油', interval_days: 90, next_due_date: day2, is_active: 0,
  });
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM todos WHERE source_type='maintenance' AND source_id=?`).get(sid).c, 0);

  // 删除 -> 日程清掉
  await okJson(app, cookie, 'DELETE', `/api/home/maintenance/${msid}`);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM todos WHERE source_type='maintenance' AND source_id=?`).get(msid).c, 0);
  assert.strictEqual((await req(app, cookie, 'DELETE', `/api/home/maintenance/${msid}`)).statusCode, 404);
  assert.strictEqual((await req(app, cookie, 'POST', `/api/home/maintenance/9999/complete`, {})).statusCode, 404);
});

// ---------- 附件 ----------
test('附件：multipart 上传到房屋、列表、raw 预览/下载、删除后文件不存在、无文件 400', async () => {
  const { app, cookie } = await setup();
  const pid = await mk(app, cookie, '/api/home/properties', { name: '城南的房子' });

  assert.strictEqual((await upload(app, cookie, { asset_type: 'PROPERTY', asset_id: pid }, [])).statusCode, 400);

  const up = await upload(app, cookie, { asset_type: 'PROPERTY', asset_id: pid, category: '票据', doc_text: '物业费发票' }, [
    { name: '物业费.png', type: 'image/png', data: PNG },
  ]);
  assert.strictEqual(up.statusCode, 200, up.body);
  const att = json(up);
  assert.strictEqual(att.file_name, '物业费.png');

  const list = await okJson(app, cookie, 'GET', `/api/home/attachments?asset_type=PROPERTY&asset_id=${pid}`);
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].file_size, PNG.length);
  assert.strictEqual(list[0].category, '票据');
  assert.ok(list[0].stored_path.startsWith(`home/properties/${pid}/`));

  const raw = await req(app, cookie, 'GET', `/api/home/attachments/${att.id}/raw`);
  assert.strictEqual(raw.statusCode, 200);
  assert.match(raw.headers['content-type'], /image\/png/);
  assert.match(raw.headers['content-disposition'], /^inline/);
  assert.strictEqual(Buffer.compare(raw.rawPayload, PNG), 0, 'raw 返回原文件内容');

  const dl = await req(app, cookie, 'GET', `/api/home/attachments/${att.id}/raw?download=1`);
  assert.strictEqual(dl.statusCode, 200);
  assert.match(dl.headers['content-disposition'], /^attachment/);

  const abs = filesLib.absolute(list[0].stored_path);
  assert.ok(fs.existsSync(abs));

  await okJson(app, cookie, 'DELETE', `/api/home/attachments/${att.id}`);
  assert.strictEqual((await okJson(app, cookie, 'GET', `/api/home/attachments?asset_type=PROPERTY`)).length, 0);
  assert.ok(!fs.existsSync(abs), '删除记录时应删盘上文件');
  assert.strictEqual((await req(app, cookie, 'GET', `/api/home/attachments/${att.id}/raw`)).statusCode, 404);
});

// ---------- 用品 / 保质期 ----------
test('用品：到期日可空（不设保质期）、自定义分类保留、卡片快捷加减数量', async () => {
  const { app, cookie } = await setup();
  const soon = d.addDays(d.today(), 10);
  const far = d.addDays(d.today(), 200);

  assert.strictEqual((await req(app, cookie, 'POST', '/api/home/supplies', { name: '', expire_date: soon })).statusCode, 400);
  assert.strictEqual((await req(app, cookie, 'POST', '/api/home/supplies', { name: '牛奶', expire_date: '2026-02-30' })).statusCode, 400);

  // 不填到期日 = 不设保质期，正常保存
  const noExpId = await mk(app, cookie, '/api/home/supplies', { name: '保险膜', category: '厨房耗材', quantity: '2', unit: '卷' });
  const noExp = app.db.prepare(`SELECT * FROM supplies WHERE id=?`).get(noExpId);
  assert.strictEqual(noExp.expire_date, null, '到期日留空应存 NULL');
  assert.strictEqual(noExp.category, '厨房耗材', '自定义分类不应被强制改成「其他」');
  assert.strictEqual(noExp.quantity, '2');
  assert.strictEqual(noExp.unit, '卷');

  const milkId = await mk(app, cookie, '/api/home/supplies', {
    name: '牛奶', category: '食品', quantity: '2', unit: '盒', expire_date: soon, location: '冰箱',
  });
  await mk(app, cookie, '/api/home/supplies', { name: '洗衣液', category: '日用品', expire_date: far });
  const oddId = await mk(app, cookie, '/api/home/supplies', { name: '电池', category: '奇怪分类', expire_date: far });

  const all = await okJson(app, cookie, 'GET', '/api/home/supplies');
  assert.strictEqual(all.length, 4);
  assert.strictEqual(all[0].name, '牛奶', '按到期日升序');
  assert.strictEqual(all[all.length - 1].id, noExpId, '没有到期日的排最后');
  assert.strictEqual(app.db.prepare(`SELECT category FROM supplies WHERE id=?`).get(oddId).category, '奇怪分类');

  const near = await okJson(app, cookie, 'GET', '/api/home/supplies?days=30');
  assert.strictEqual(near.length, 1, '不设保质期的不进临期统计');
  assert.strictEqual(near[0].id, milkId);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/supplies?q=洗衣')).length, 1);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/supplies?category=食品')).length, 1);

  // 卡片快捷加减：只改数量、单位不动
  const inc = await req(app, cookie, 'PATCH', `/api/home/supplies/${milkId}/quantity`, { delta: 1 });
  assert.strictEqual(inc.statusCode, 200);
  assert.deepStrictEqual(JSON.parse(inc.body), { quantity: '3', unit: '盒' });
  const dec = await req(app, cookie, 'PATCH', `/api/home/supplies/${milkId}/quantity`, { delta: -3 });
  assert.strictEqual(JSON.parse(dec.body).quantity, '0');
  assert.strictEqual(JSON.parse(dec.body).unit, '盒', '加减不应改动单位');
  const neg = await req(app, cookie, 'PATCH', `/api/home/supplies/${milkId}/quantity`, { delta: -1 });
  assert.strictEqual(neg.statusCode, 400, '数量不能减到负数');
  const noNumId = await mk(app, cookie, '/api/home/supplies', { name: '散装米', quantity: '若干' });
  assert.strictEqual((await req(app, cookie, 'PATCH', `/api/home/supplies/${noNumId}/quantity`, { delta: 1 })).statusCode, 400);
  await okJson(app, cookie, 'DELETE', `/api/home/supplies/${noNumId}`);

  // 用品归属房屋：房屋详情能看到本房屋用品，一级列表按 property_id 过滤，置空后回到汇总
  const pid = await mk(app, cookie, '/api/home/properties', { name: '主屋' });
  const scopedId = await mk(app, cookie, '/api/home/supplies', { name: '酱油', expire_date: far, property_id: pid });
  const scoped = await okJson(app, cookie, 'GET', `/api/home/supplies?property_id=${pid}`);
  assert.strictEqual(scoped.length, 1);
  assert.strictEqual(scoped[0].property_name, '主屋');
  const pdetail = await okJson(app, cookie, 'GET', `/api/home/properties/${pid}`);
  assert.ok(pdetail.supplies.some((s) => s.name === '酱油'), '房屋详情应返回本房屋用品');
  await okJson(app, cookie, 'PUT', `/api/home/supplies/${scopedId}`, { name: '酱油', expire_date: far, property_id: null });
  assert.strictEqual((await okJson(app, cookie, 'GET', `/api/home/supplies?property_id=${pid}`)).length, 0);
  await okJson(app, cookie, 'DELETE', `/api/home/supplies/${scopedId}`);

  // 编辑时把到期日清空 = 改为不设保质期
  await okJson(app, cookie, 'PUT', `/api/home/supplies/${milkId}`, {
    name: '纯牛奶', category: '食品', quantity: '1', unit: '盒', expire_date: '',
  });
  const upd = await okJson(app, cookie, 'GET', '/api/home/supplies?q=纯牛奶');
  assert.strictEqual(upd.length, 1);
  assert.strictEqual(upd[0].quantity, '1');
  assert.strictEqual(upd[0].unit, '盒');
  assert.strictEqual(upd[0].expire_date, null);

  await okJson(app, cookie, 'DELETE', `/api/home/supplies/${milkId}`);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/supplies')).length, 3);
  assert.strictEqual((await req(app, cookie, 'DELETE', `/api/home/supplies/${milkId}`)).statusCode, 404);
});

// ---------- 支出 ----------
test('支出：四分组汇总金额与年份下拉、无数据年份为 0', async () => {
  const { app, cookie } = await setup();
  const today = d.today();
  const year = today.slice(0, 4);

  const pid = await mk(app, cookie, '/api/home/properties', {
    name: '房子', purchase_date: today, purchase_price_cents: 300000,
  });
  await mk(app, cookie, '/api/home/vehicles', { name: '车', purchase_date: today, purchase_price_cents: 1000000 });
  await mk(app, cookie, '/api/home/records', {
    asset_type: 'PROPERTY', asset_id: pid, date: today, title: '维修', cost_cents: 50000, category: 'REPAIR',
  });

  const personId = await mk(app, cookie, '/api/health-people', { name: '妈妈' });
  await mk(app, cookie, `/api/health-people/${personId}/visits`, {
    date: today, hospital: '市医院', department: '内科', cost_cents: 120000,
  });

  const premId = await mk(app, cookie, '/api/insurance-premiums', {
    person_id: personId, name: '医疗险', amount_cents: 26000, interval_days: 365, next_date: d.addDays(today, 30),
  });
  await okJson(app, cookie, 'POST', `/api/insurance-premiums/${premId}/pay`, { pay_date: today, amount_cents: 26000 });

  const sp = await okJson(app, cookie, 'GET', `/api/home/spend?year=${year}`);
  assert.strictEqual(sp.year, year);
  assert.deepStrictEqual(sp.groups.map((g) => g.key), ['purchase', 'maintain', 'medical', 'insurance']);
  const totals = Object.fromEntries(sp.groups.map((g) => [g.key, g.total_cents]));
  assert.deepStrictEqual(totals, { purchase: 1300000, maintain: 50000, medical: 120000, insurance: 26000 });
  assert.strictEqual(sp.total_cents, 1496000);
  assert.ok(sp.years.includes(year), '年份下拉应含当年');
  const purchase = sp.groups[0];
  assert.strictEqual(purchase.items.length, 2);
  assert.ok(purchase.items.some((i) => i.target === `#/family/properties/${pid}`));
  assert.strictEqual(sp.groups[1].items[0].target, `#/family/properties/${pid}`);

  const old = await okJson(app, cookie, 'GET', '/api/home/spend?year=2000');
  assert.strictEqual(old.year, '2000');
  assert.strictEqual(old.total_cents, 0);
  assert.deepStrictEqual(old.groups.map((g) => g.total_cents), [0, 0, 0, 0]);
  assert.ok(old.years.includes('2000'));
});

// ---------- 总览 ----------
test('总览：计数、30 天日期/里程到期、90 天保修、用品临期、最近记录与当年支出', async () => {
  const { app, cookie } = await setup();
  const today = d.today();

  const pid = await mk(app, cookie, '/api/home/properties', { name: '城南的房子' });
  const vid = await mk(app, cookie, '/api/home/vehicles', { name: '小车', current_mileage: 10000 });
  await mk(app, cookie, '/api/home/equipment', { name: '空调', property_id: pid });
  await mk(app, cookie, '/api/home/providers', { name: '王师傅' });
  await mk(app, cookie, '/api/home/supplies', { name: '牛奶', expire_date: d.addDays(today, 20) });
  await mk(app, cookie, '/api/home/supplies', { name: '洗衣液', expire_date: d.addDays(today, 200) });
  await mk(app, cookie, '/api/home/warranties', {
    asset_type: 'PROPERTY', asset_id: pid, product_name: '热水器', expiration_date: d.addDays(today, 30),
  });

  await mk(app, cookie, '/api/home/maintenance', {
    asset_type: 'PROPERTY', asset_id: pid, title: '清理雨水管', interval_days: 180, next_due_date: d.addDays(today, 10),
  });
  await mk(app, cookie, '/api/home/maintenance', {
    asset_type: 'VEHICLE', asset_id: vid, title: '小保养', interval_miles: 5000, next_due_mileage: 10300,
  });

  await mk(app, cookie, '/api/home/records', { asset_type: 'VEHICLE', asset_id: vid, date: today, title: '换机油', cost_cents: 50000 });
  await mk(app, cookie, '/api/home/records', {
    asset_type: 'PROPERTY', asset_id: pid, date: d.addDays(today, -1), title: '补漏', cost_cents: 20000,
  });

  const ov = await okJson(app, cookie, 'GET', '/api/home/overview');
  assert.strictEqual(ov.today, today);
  assert.strictEqual(ov.counts.properties, 1);
  assert.strictEqual(ov.counts.vehicles, 1);
  assert.strictEqual(ov.counts.equipment, 1);
  assert.strictEqual(ov.counts.supplies, 2);
  assert.strictEqual(ov.counts.providers, 1);
  assert.strictEqual(ov.counts.activeWarranties, 1);

  assert.strictEqual(ov.dueDate.length, 1);
  assert.strictEqual(ov.dueDate[0].title, '清理雨水管');
  assert.strictEqual(ov.dueDate[0].asset_name, '城南的房子');
  assert.strictEqual(ov.dueDate[0].asset_route, `#/family/properties/${pid}`);

  assert.strictEqual(ov.dueMileage.length, 1);
  assert.strictEqual(ov.dueMileage[0].title, '小保养');
  assert.strictEqual(ov.dueMileage[0].remain_miles, 300);

  assert.strictEqual(ov.warranties.length, 1);
  assert.strictEqual(ov.warranties[0].product_name, '热水器');
  assert.strictEqual(ov.supplies.length, 1, '30 天内到期的才进用品临期');
  assert.strictEqual(ov.supplies[0].name, '牛奶');

  assert.strictEqual(ov.records.length, 2);
  assert.strictEqual(ov.records[0].title, '换机油', '记录按日期倒序');
  assert.strictEqual(ov.records[0].asset_name, '小车');
  assert.strictEqual(ov.spend_total_cents, 70000);
});

// ---------- 通知联动 ----------
test('顶部提醒：保养日程 kind=asset 指向资产保养页，用品临期 kind=expiry', async () => {
  const { app, cookie } = await setup();
  const today = d.today();
  const vid = await mk(app, cookie, '/api/home/vehicles', { name: '小车', current_mileage: 10000 });
  await mk(app, cookie, '/api/home/maintenance', {
    asset_type: 'VEHICLE', asset_id: vid, title: '换机油', interval_days: 90, next_due_date: d.addDays(today, 3),
  });
  await mk(app, cookie, '/api/home/supplies', { name: '牛奶', expire_date: d.addDays(today, 3) });

  const r = await okJson(app, cookie, 'GET', '/api/notifications/upcoming');
  assert.strictEqual(r.today, today);
  assert.strictEqual(r.overdue, 0);
  const asset = r.items.find((x) => x.kind === 'asset');
  assert.ok(asset, '保养应进顶部提醒');
  assert.strictEqual(asset.title, '小车 · 换机油');
  assert.strictEqual(asset.target, `#/family/vehicles/${vid}/maintenance`);
  assert.strictEqual(asset.level, 'soon');

  const expiry = r.items.find((x) => x.kind === 'expiry');
  assert.ok(expiry, '用品临期应进顶部提醒');
  assert.strictEqual(expiry.title, '牛奶 到期');
  assert.strictEqual(expiry.target, '#/family/supplies');
});

// ---------- 搜索联动 ----------
test('全局搜索命中房屋 / 车辆 / 设备 / 用品 / 服务商并指向新路由', async () => {
  const { app, cookie } = await setup();
  const pid = await mk(app, cookie, '/api/home/properties', { name: '城南的房子', address: '城南路 1 号' });
  const vid = await mk(app, cookie, '/api/home/vehicles', { name: '卡罗拉双擎' });
  const eid = await mk(app, cookie, '/api/home/equipment', { name: '客厅空调', manufacturer: '格力' });
  const exp = d.addDays(d.today(), 30);
  await mk(app, cookie, '/api/home/supplies', { name: '纯牛奶', expire_date: exp });
  await mk(app, cookie, '/api/home/providers', { name: '王师傅', specialty: '水电维修' });

  const q = async (kw) => okJson(app, cookie, 'GET', `/api/search?q=${encodeURIComponent(kw)}`);

  const r1 = await q('城南的房子');
  assert.ok(r1.results.some((r) => r.target === `#/family/properties/${pid}`), '命中房屋');
  const r2 = await q('卡罗拉双擎');
  assert.ok(r2.results.some((r) => r.target === `#/family/vehicles/${vid}`), '命中车辆');
  const r3 = await q('客厅空调');
  assert.ok(r3.results.some((r) => r.target === `#/family/equipment/${eid}`), '命中设备');
  const r4 = await q('纯牛奶');
  assert.ok(r4.results.some((r) => r.target === '#/family/supplies'), '命中用品');
  const r5 = await q('王师傅');
  assert.ok(r5.results.some((r) => r.target === '#/family/providers'), '命中服务商');
  assert.ok(r5.results.some((r) => r.kind.startsWith('家政服务 · ')));
});

// ---------- 健康扩展 ----------
test('健康扩展：慢病 / 过敏 / 观察记录 CRUD、必填校验、成员详情返回、provider_id 可设', async () => {
  const { app, cookie } = await setup();
  const pid = await mk(app, cookie, '/api/health-people', { name: '妈妈', relation: '母亲' });
  const provId = await mk(app, cookie, '/api/home/providers', { name: '李医生', specialty: '内科' });

  // 必填
  assert.strictEqual((await req(app, cookie, 'POST', `/api/health-people/${pid}/conditions`, { status: 'ACTIVE' })).statusCode, 400);
  assert.strictEqual((await req(app, cookie, 'POST', `/api/health-people/${pid}/allergies`, { reaction: '红疹' })).statusCode, 400);
  assert.strictEqual((await req(app, cookie, 'POST', `/api/health-people/${pid}/observations`, { type: '血压' })).statusCode, 400);
  assert.strictEqual((await req(app, cookie, 'POST', `/api/health-people/${pid}/observations`, { date: d.today() })).statusCode, 400);
  assert.strictEqual((await req(app, cookie, 'POST', '/api/health-people/9999/conditions', { name: '高血压' })).statusCode, 404);

  const cid = (await okJson(app, cookie, 'POST', `/api/health-people/${pid}/conditions`, {
    name: '高血压', diagnosed_date: '2020-01-01', provider_id: provId, notes: '每日服药',
  })).id;
  const aid = (await okJson(app, cookie, 'POST', `/api/health-people/${pid}/allergies`, {
    substance: '花粉', reaction: '打喷嚏',
  })).id;
  const oid = (await okJson(app, cookie, 'POST', `/api/health-people/${pid}/observations`, {
    date: d.today(), time: '08:30', type: '血压', severity: 2, duration_minutes: 5, tags: '晨起', notes: '偏高',
  })).id;
  assert.ok(cid && aid && oid);
  // 未填的默认值必须兜住 NOT NULL：慢病默认治疗中、过敏默认中度、updated_at 自动补
  const c0 = app.db.prepare(`SELECT * FROM health_conditions WHERE id=?`).get(cid);
  assert.strictEqual(c0.status, 'ACTIVE');
  assert.ok(c0.updated_at, '慢病要写 updated_at');
  const a0 = app.db.prepare(`SELECT * FROM health_allergies WHERE id=?`).get(aid);
  assert.strictEqual(a0.severity, 'MODERATE');
  assert.ok(a0.updated_at, '过敏要写 updated_at');
  assert.ok(app.db.prepare(`SELECT updated_at FROM health_observations WHERE id=?`).get(oid).updated_at);

  let det = await okJson(app, cookie, 'GET', `/api/health-people/${pid}`);
  assert.strictEqual(det.conditions.length, 1);
  assert.strictEqual(det.conditions[0].name, '高血压');
  assert.strictEqual(det.conditions[0].provider_id, provId);
  assert.strictEqual(det.allergies.length, 1);
  assert.strictEqual(det.allergies[0].substance, '花粉');
  assert.strictEqual(det.observations.length, 1);
  assert.strictEqual(det.observations[0].type, '血压');

  await okJson(app, cookie, 'PUT', `/api/health/conditions/${cid}`, { status: 'RESOLVED', resolved_date: d.today() });
  await okJson(app, cookie, 'PUT', `/api/health/allergies/${aid}`, { severity: 'SEVERE' });
  await okJson(app, cookie, 'PUT', `/api/health/observations/${oid}`, { notes: '复查正常' });
  det = await okJson(app, cookie, 'GET', `/api/health-people/${pid}`);
  assert.strictEqual(det.conditions[0].status, 'RESOLVED');
  assert.strictEqual(det.conditions[0].resolved_date, d.today());
  assert.strictEqual(det.allergies[0].severity, 'SEVERE');
  assert.strictEqual(det.observations[0].notes, '复查正常');

  // 成员可设服务商
  await okJson(app, cookie, 'PUT', `/api/health-people/${pid}`, { provider_id: provId });
  det = await okJson(app, cookie, 'GET', `/api/health-people/${pid}`);
  assert.strictEqual(det.person.provider_id, provId);

  await okJson(app, cookie, 'DELETE', `/api/health/conditions/${cid}`);
  await okJson(app, cookie, 'DELETE', `/api/health/allergies/${aid}`);
  await okJson(app, cookie, 'DELETE', `/api/health/observations/${oid}`);
  det = await okJson(app, cookie, 'GET', `/api/health-people/${pid}`);
  assert.strictEqual(det.conditions.length, 0);
  assert.strictEqual(det.allergies.length, 0);
  assert.strictEqual(det.observations.length, 0);
  assert.strictEqual((await req(app, cookie, 'DELETE', `/api/health/conditions/${cid}`)).statusCode, 404);
});

// ---------- 服务商 ----------
test('服务商：增删改查、关键词过滤、删除时清空三处 provider_id', async () => {
  const { app, cookie } = await setup();
  const pid = await mk(app, cookie, '/api/health-people', { name: '妈妈' });
  const provId = await mk(app, cookie, '/api/home/providers', { name: '王师傅', specialty: '维修', phone: '13800000000' });
  const otherId = await mk(app, cookie, '/api/home/providers', { name: '李医生', specialty: '内科' });

  assert.strictEqual((await req(app, cookie, 'POST', '/api/home/providers', { name: '' })).statusCode, 400);
  assert.strictEqual((await req(app, cookie, 'PUT', '/api/home/providers/9999', { name: 'x' })).statusCode, 404);

  await mk(app, cookie, '/api/home/properties', { name: '房子' });
  await mk(app, cookie, '/api/home/records', {
    asset_type: 'PROPERTY', asset_id: 1, date: d.today(), title: '补漏', provider_id: provId,
  });
  await mk(app, cookie, '/api/health-people/' + pid + '/conditions', { name: '高血压', provider_id: provId });
  await okJson(app, cookie, 'PUT', `/api/health-people/${pid}`, { provider_id: provId });

  const list = await okJson(app, cookie, 'GET', '/api/home/providers');
  assert.strictEqual(list.length, 2);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/providers?q=王')).length, 1);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/providers?q=内科')).length, 1, '按 specialty 也能搜');

  await okJson(app, cookie, 'PUT', `/api/home/providers/${provId}`, {
    name: '王师傅（新）', specialty: '水电', phone: '13900000000', address: '城南',
  });
  const upd = await okJson(app, cookie, 'GET', '/api/home/providers?q=水电');
  assert.strictEqual(upd.length, 1);
  assert.strictEqual(upd[0].name, '王师傅（新）');
  assert.strictEqual(upd[0].phone, '13900000000');

  await okJson(app, cookie, 'DELETE', `/api/home/providers/${provId}`);
  assert.strictEqual(app.db.prepare(`SELECT provider_id FROM service_records`).get().provider_id, null);
  assert.strictEqual(app.db.prepare(`SELECT provider_id FROM health_conditions`).get().provider_id, null);
  assert.strictEqual(app.db.prepare(`SELECT provider_id FROM health_people WHERE id=?`).get(pid).provider_id, null);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/home/providers')).length, 1);
  assert.strictEqual((await req(app, cookie, 'DELETE', `/api/home/providers/${provId}`)).statusCode, 404);
  assert.ok(otherId);
});

// ---------- 保留的通用功能 ----------

// 家庭模块开关
test('家庭模块开关默认：总开、家居开、支出开、健康关，可按项切换', async () => {
  const { app, cookie } = await setup();

  const def = await okJson(app, cookie, 'GET', '/api/settings/home-modules');
  assert.deepStrictEqual(def.modules, { enabled: true, home: true, health: false, spend: true });

  const put = await okJson(app, cookie, 'PUT', '/api/settings/home-modules', { health: true, spend: false });
  assert.deepStrictEqual(put.modules, { enabled: true, home: true, health: true, spend: false });

  await okJson(app, cookie, 'PUT', '/api/settings/home-modules', { enabled: false });
  const off = await okJson(app, cookie, 'GET', '/api/settings/home-modules');
  assert.strictEqual(off.modules.enabled, false);
  assert.strictEqual(off.modules.home, true, '总开关不影响子开关取值');
});

// 保险定期缴费
test('保险定期缴费：生成日程、缴费后顺延并留流水、停用后清理日程', async () => {
  const { app, cookie } = await setup();
  const pid = await mk(app, cookie, '/api/health-people', { name: '爸爸' });

  const next = d.addDays(d.today(), 5);
  const id = await mk(app, cookie, '/api/insurance-premiums', {
    person_id: pid, name: '重疾险年缴', amount_cents: 520000, interval_days: 365, next_date: next,
  });

  const todo = app.db.prepare(`SELECT * FROM todos WHERE source_type='insurance_premium' AND source_id=?`).all(id);
  assert.strictEqual(todo.length, 1, '缴费提醒应生成 1 条日程');
  assert.strictEqual(todo[0].plan_date, next);
  assert.ok(todo[0].title.includes('缴保费'));

  const detail = await okJson(app, cookie, 'GET', `/api/health-people/${pid}`);
  assert.strictEqual(detail.premiums.length, 1, '成员详情应带缴费提醒');

  const pay = await okJson(app, cookie, 'POST', `/api/insurance-premiums/${id}/pay`, {
    pay_date: d.today(), amount_cents: 520000,
  });
  assert.strictEqual(pay.next_date, d.addDays(next, 365), '下次缴费日期按间隔顺延');

  const after = await okJson(app, cookie, 'GET', `/api/health-people/${pid}`);
  assert.strictEqual(after.payments.length, 1, '应留下 1 条缴费流水');
  assert.strictEqual(after.payments[0].amount_cents, 520000);
  const reTodo = app.db.prepare(`SELECT * FROM todos WHERE source_type='insurance_premium' AND source_id=? AND done=0`).all(id);
  assert.strictEqual(reTodo.length, 1);
  assert.strictEqual(reTodo[0].plan_date, d.addDays(next, 365));

  await okJson(app, cookie, 'PUT', `/api/insurance-premiums/${id}`, { active: 0 });
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM todos WHERE source_type='insurance_premium' AND source_id=?`).get(id).c, 0);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM insurance_payments WHERE premium_id=?`).get(id).c, 1);

  await okJson(app, cookie, 'DELETE', `/api/insurance-premiums/${id}`);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM insurance_premiums`).get().c, 0);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM insurance_payments`).get().c, 0, '缴费流水随提醒级联删除');
});

// 顶部提醒开关
test('顶部提醒开关：默认开启，可关闭再打开', async () => {
  const { app, cookie } = await setup();
  const def = await okJson(app, cookie, 'GET', '/api/settings/notify');
  assert.deepStrictEqual(def.notify, { ticker: true });

  const off = await okJson(app, cookie, 'PUT', '/api/settings/notify', { ticker: false });
  assert.strictEqual(off.notify.ticker, false);
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/settings/notify')).notify.ticker, false);

  await okJson(app, cookie, 'PUT', '/api/settings/notify', { ticker: true });
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/settings/notify')).notify.ticker, true);
});

// 导航分组排序
test('导航分组排序：默认顺序、可调整、拒绝残缺数据', async () => {
  const { app, cookie } = await setup();
  const def = await okJson(app, cookie, 'GET', '/api/settings/nav-order');
  assert.deepStrictEqual(def.order, ['work', 'tool', 'mini', 'life', 'family']);

  const put = await okJson(app, cookie, 'PUT', '/api/settings/nav-order', {
    order: ['family', 'life', 'mini', 'tool', 'work'],
  });
  assert.deepStrictEqual(put.order, ['family', 'life', 'mini', 'tool', 'work']);
  assert.deepStrictEqual((await okJson(app, cookie, 'GET', '/api/settings/nav-order')).order,
    ['family', 'life', 'mini', 'tool', 'work']);

  assert.strictEqual((await req(app, cookie, 'PUT', '/api/settings/nav-order', {
    order: ['work', 'work', 'mini', 'life', 'family'],
  })).statusCode, 400, '重复分组应拒绝');
  assert.strictEqual((await req(app, cookie, 'PUT', '/api/settings/nav-order', { order: ['work'] })).statusCode, 400,
    '缺分组应拒绝');
});

// 导航子项排序
test('导航子项排序：默认完整、可调整、拒绝残缺', async () => {
  const { app, cookie } = await setup();
  const def = (await okJson(app, cookie, 'GET', '/api/settings/nav-items')).items;
  assert.deepStrictEqual(def.work, ['projects', 'annual', 'fees', 'worklog']);
  assert.deepStrictEqual(def.family, ['family-dashboard', 'family-home', 'family-spend', 'health']);
  assert.strictEqual(def.tool.length, 3);
  assert.deepStrictEqual(def.mini, ['mini-days', 'mini-rmb', 'mini-pomodoro', 'mini-cost', 'mini-date', 'mini-percent']);

  const items = {
    ...def,
    tool: ['links', 'notes', 'passwords'],
    mini: ['mini-percent', 'mini-days', 'mini-rmb', 'mini-pomodoro', 'mini-cost', 'mini-date'],
    family: ['family-dashboard', 'family-spend', 'family-home', 'health'],
  };
  const put = await okJson(app, cookie, 'PUT', '/api/settings/nav-items', { items });
  assert.deepStrictEqual(put.items.tool, ['links', 'notes', 'passwords']);
  assert.deepStrictEqual(put.items.family, ['family-dashboard', 'family-spend', 'family-home', 'health'],
    '支出子项要能调整顺序');
  assert.deepStrictEqual((await okJson(app, cookie, 'GET', '/api/settings/nav-items')).items.tool,
    ['links', 'notes', 'passwords']);
  assert.deepStrictEqual(put.items.mini, ['mini-percent', 'mini-days', 'mini-rmb', 'mini-pomodoro', 'mini-cost', 'mini-date'],
    '小工具子项要能调整顺序');
  assert.deepStrictEqual((await okJson(app, cookie, 'GET', '/api/settings/nav-items')).items.mini,
    ['mini-percent', 'mini-days', 'mini-rmb', 'mini-pomodoro', 'mini-cost', 'mini-date']);
  assert.deepStrictEqual((await okJson(app, cookie, 'GET', '/api/settings/nav-items')).items.family,
    ['family-dashboard', 'family-spend', 'family-home', 'health']);

  assert.strictEqual((await req(app, cookie, 'PUT', '/api/settings/nav-items', {
    items: { ...def, tool: ['links'] },
  })).statusCode, 400, '子项缺失应拒绝');
  assert.strictEqual((await req(app, cookie, 'PUT', '/api/settings/nav-items', {
    items: { ...def, work: ['projects', 'projects'] },
  })).statusCode, 400, '子项重复应拒绝');
});

// 生活模块开关
test('生活模块开关：默认全开、可关闭、忽略非法键', async () => {
  const { app, cookie } = await setup();
  const def = (await okJson(app, cookie, 'GET', '/api/settings/life-modules')).modules;
  assert.deepStrictEqual(def, { enabled: true, 'super-calendar': true, fitness: true, leisure: true });

  const put = await okJson(app, cookie, 'PUT', '/api/settings/life-modules', {
    fitness: false, bogus: false,
  });
  assert.strictEqual(put.modules.fitness, false);
  assert.strictEqual(put.modules.leisure, true);
  assert.strictEqual(put.modules.bogus, undefined, '非法键应被忽略');

  const got = (await okJson(app, cookie, 'GET', '/api/settings/life-modules')).modules;
  assert.strictEqual(got.fitness, false);
  assert.strictEqual(got['super-calendar'], true);
});

// 宠物档案：与家人同一个列表、同一套记录
test('宠物档案：并入成员列表、与人同一套记录、删除清理', async () => {
  const { app, cookie } = await setup();
  const humanId = await mk(app, cookie, '/api/health-people', { name: '妈妈' });
  const petId = await mk(app, cookie, '/api/health-people', {
    name: '豆豆', kind: 'pet', relation: '猫', birthday: '2022-05-01',
  });

  const people = (await okJson(app, cookie, 'GET', '/api/health-people')).people;
  assert.deepStrictEqual(people.map((p) => p.id).sort((a, b) => a - b), [humanId, petId].sort((a, b) => a - b), '宠物和家人在同一个列表');
  const petRow = people.find((p) => p.id === petId);
  assert.strictEqual(petRow.kind, 'pet');

  const nextVac = d.addDays(d.today(), 10);
  await mk(app, cookie, `/api/health-people/${petId}/visits`, {
    date: d.today(), hospital: '宠物医院', cost_cents: 30000,
  });
  await mk(app, cookie, `/api/health-people/${petId}/vaccines`, {
    name: '猫三联', date: d.today(), next_date: nextVac,
  });
  // 宠物和家人一样可以用全部记录类型（用药、慢病、过敏、保险、观察）
  await mk(app, cookie, `/api/health-people/${petId}/meds`, { name: '驱虫药', active: true });

  const pets = (await okJson(app, cookie, 'GET', '/api/health-people')).people.filter((p) => p.kind === 'pet');
  assert.strictEqual(pets.length, 1);
  assert.strictEqual(pets[0].id, petId);
  assert.strictEqual(pets[0].visit_count, 1);
  assert.strictEqual(pets[0].vaccine_count, 1);
  assert.strictEqual(pets[0].next_date, nextVac, '待办日期取就诊复诊 / 下次疫苗的最近一条');

  // 编辑时可以把家人改成宠物（添加/编辑共用同一个开关）
  await okJson(app, cookie, 'PUT', `/api/health-people/${humanId}`, { kind: 'pet' });
  assert.strictEqual(app.db.prepare(`SELECT kind FROM health_people WHERE id=?`).get(humanId).kind, 'pet');

  const detail = await okJson(app, cookie, 'GET', `/api/health-people/${petId}`);
  assert.strictEqual(detail.person.kind, 'pet');
  assert.strictEqual(detail.visits.length, 1);
  assert.strictEqual(detail.vaccines.length, 1);
  assert.strictEqual(detail.meds.length, 1, '宠物也能记用药，和人共用一套记录');

  await okJson(app, cookie, 'DELETE', `/api/health-people/${petId}`);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM health_vaccines WHERE person_id=?`).get(petId).c, 0);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM todos WHERE source_type='vaccine' AND done=0`).get().c, 0);
});

test('房屋租赁信息：租赁字段保存、切换自有后清空、默认自有', async () => {
  const { app, cookie } = await setup();
  const cols = app.db.prepare(`PRAGMA table_info(properties)`).all().map((c) => c.name);
  for (const k of ['ownership', 'rent_cents', 'deposit_cents', 'lease_start', 'lease_end', 'landlord', 'landlord_phone', 'loan_bank', 'loan_total_cents', 'loan_balance_cents', 'mortgage_monthly_cents', 'loan_rate', 'loan_end_date']) {
    assert.ok(cols.includes(k), `properties 应有 ${k}`);
  }
  const pid = await mk(app, cookie, '/api/home/properties', {
    name: '出租屋', type: 'CONDO', ownership: 'RENT', rent_cents: 350000, deposit_cents: 700000,
    lease_start: '2026-01-01', lease_end: '2027-01-01', landlord: '王房东', landlord_phone: '13900001111',
    purchase_date: '2020-01-01', purchase_price_cents: 999,
  });
  let p = (await okJson(app, cookie, 'GET', '/api/home/properties')).find((x) => x.id === pid);
  assert.strictEqual(p.ownership, 'RENT');
  assert.strictEqual(p.rent_cents, 350000);
  assert.strictEqual(p.deposit_cents, 700000);
  assert.strictEqual(p.lease_start, '2026-01-01');
  assert.strictEqual(p.lease_end, '2027-01-01');
  assert.strictEqual(p.landlord, '王房东');
  assert.strictEqual(p.landlord_phone, '13900001111');
  assert.strictEqual(p.purchase_date, null, '租赁时不保留购买日期');
  assert.strictEqual(p.purchase_price_cents, null, '租赁时不保留购买价格');

  await okJson(app, cookie, 'PUT', `/api/home/properties/${pid}`, {
    name: '出租屋', type: 'CONDO', ownership: 'OWN', purchase_date: '2024-05-01', purchase_price_cents: 1200000,
    rent_cents: 999, lease_start: '2026-01-01', landlord: '残留',
    loan_bank: '建设银行', loan_total_cents: 80000000, loan_balance_cents: 60000000,
    mortgage_monthly_cents: 350000, loan_rate: 3.1, loan_end_date: '2044-05-01',
  });
  p = (await okJson(app, cookie, 'GET', '/api/home/properties')).find((x) => x.id === pid);
  assert.strictEqual(p.ownership, 'OWN');
  assert.strictEqual(p.purchase_price_cents, 1200000);
  assert.strictEqual(p.purchase_date, '2024-05-01');
  assert.strictEqual(p.rent_cents, null);
  assert.strictEqual(p.lease_start, null);
  assert.strictEqual(p.landlord, null);
  assert.strictEqual(p.loan_bank, '建设银行');
  assert.strictEqual(p.loan_total_cents, 80000000);
  assert.strictEqual(p.loan_balance_cents, 60000000);
  assert.strictEqual(p.mortgage_monthly_cents, 350000);
  assert.strictEqual(p.loan_rate, 3.1);
  assert.strictEqual(p.loan_end_date, '2044-05-01');

  // 切回租赁：购买与贷款字段一起清空
  await okJson(app, cookie, 'PUT', `/api/home/properties/${pid}`, {
    name: '出租屋', type: 'CONDO', ownership: 'RENT', rent_cents: 300000, purchase_date: '2024-05-01',
    purchase_price_cents: 1200000, loan_total_cents: 80000000, loan_balance_cents: 60000000, mortgage_monthly_cents: 350000,
  });
  p = (await okJson(app, cookie, 'GET', '/api/home/properties')).find((x) => x.id === pid);
  assert.strictEqual(p.ownership, 'RENT');
  assert.strictEqual(p.rent_cents, 300000);
  assert.strictEqual(p.purchase_date, null);
  assert.strictEqual(p.purchase_price_cents, null);
  assert.strictEqual(p.loan_total_cents, null);
  assert.strictEqual(p.loan_balance_cents, null);
  assert.strictEqual(p.mortgage_monthly_cents, null);

  const p2 = await mk(app, cookie, '/api/home/properties', { name: '自住房' });
  const row = (await okJson(app, cookie, 'GET', '/api/home/properties')).find((x) => x.id === p2);
  assert.strictEqual(row.ownership, 'OWN', '不填居住方式默认自有');
  await app.close();
});
