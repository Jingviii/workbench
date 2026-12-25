'use strict';

// 家庭·家居（v35 重构）：房屋 / 房间 / 车辆 / 设备 / 服务商 / 记录 / 保修 / 保养 / 票据 / 用品 / 支出
// 约定：金额一律存分（*_cents）；日期 'YYYY-MM-DD'；附件只存相对路径

const fs = require('node:fs');
const d = require('../lib/date.js');
const filesLib = require('../lib/files.js');
const family = require('../lib/family.js');

const TYPES = ['PROPERTY', 'VEHICLE', 'EQUIPMENT', 'PERSON'];
const TABLE = { PROPERTY: 'properties', VEHICLE: 'vehicles', EQUIPMENT: 'equipment', PERSON: 'health_people' };
const ROUTE = { PROPERTY: 'properties', VEHICLE: 'vehicles', EQUIPMENT: 'equipment' };
const RECORD_CATEGORIES = ['ROUTINE', 'REPAIR', 'UPGRADE', 'INSPECTION', 'PARTS', 'OTHER'];
const EQUIP_LEGACY = { APPLIANCE: '家电', HVAC: '暖通', WATER: '水暖', ELECTRONICS: '电子', TOOL: '工具', OUTDOOR: '户外', SECURITY: '安防', OTHER: '其他' };
const EQUIP_CATEGORIES = ['家电', '暖通', '水暖', '电子', '工具', '户外', '安防', '其他'];
const SUPPLY_CATEGORIES = ['食品', '药品', '日用品', '其他'];

function str(v, max = 300) {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

function int(v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function real(v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function cleanDate(v) {
  const s = str(v, 10);
  if (s === undefined) return undefined;
  if (s === null) return null;
  return d.isValidDate(s) ? s : null;
}

function normType(v) {
  const s = String(v || '').toUpperCase();
  return TYPES.includes(s) ? s : null;
}

function tableOf(type) {
  return TABLE[type] || null;
}

function bad(reply, msg, code = 400) {
  reply.code(code).send({ error: msg });
  return null;
}

function requireAsset(db, type, id) {
  const table = tableOf(type);
  if (!table) return null;
  return db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(Number(id)) || null;
}

/** 批量取资产名：{ id -> name } */
function nameMap(db, type, ids) {
  const table = tableOf(type);
  const uniq = [...new Set(ids.filter((x) => x != null))];
  if (!table || !uniq.length) return new Map();
  const rows = db.prepare(
    `SELECT id, name FROM ${table} WHERE id IN (${uniq.map(() => '?').join(',')})`
  ).all(...uniq);
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** 给记录 / 保修 / 保养补上资产名与跳转地址 */
function withAsset(db, rows) {
  const cache = new Map();
  const mapFor = (type) => {
    if (!cache.has(type)) cache.set(type, nameMap(db, type, rows.filter((r) => r.asset_type === type).map((r) => r.asset_id)));
    return cache.get(type);
  };
  return rows.map((r) => {
    const map = mapFor(r.asset_type);
    return {
      ...r,
      asset_name: map.get(r.asset_id) || '（已删除）',
      asset_route: ROUTE[r.asset_type] ? `#/family/${ROUTE[r.asset_type]}/${r.asset_id}` : '#/health',
    };
  });
}

function vehicleMileageMap(db) {
  return new Map(db.prepare(`SELECT id, current_mileage FROM vehicles`).all().map((v) => [v.id, v.current_mileage]));
}

function attachmentRows(db, where, params) {
  return db.prepare(
    `SELECT * FROM home_attachments ${where ? 'WHERE ' + where : ''} ORDER BY uploaded_at DESC, id DESC`
  ).all(...params);
}

const routes = async (app) => {
  // ---------------- 总览 ----------------
  app.get('/api/home/overview', async () => {
    const db = app.db;
    const today = d.today();
    const in30 = d.addDays(today, 30);
    const in90 = d.addDays(today, 90);

    const schedules = db.prepare(
      `SELECT * FROM maintenance_schedules
        WHERE is_active=1 AND (snoozed_until IS NULL OR snoozed_until <= ?)
        ORDER BY next_due_date IS NULL, next_due_date, id`
    ).all(today);
    const mileage = vehicleMileageMap(db);
    const dueDate = withAsset(db, schedules.filter((s) => s.next_due_date && s.next_due_date <= in30));
    const dueMileage = withAsset(db, schedules.filter((s) => {
      if (!s.next_due_mileage || s.asset_type !== 'VEHICLE') return false;
      const cur = mileage.get(s.asset_id);
      if (cur == null) return false;
      return s.next_due_mileage - cur <= (s.reminder_miles_before || 500);
    })).map((s) => ({ ...s, remain_miles: s.next_due_mileage - (mileage.get(s.asset_id) || 0) }));

    const warranties = withAsset(db, db.prepare(
      `SELECT * FROM warranties WHERE expiration_date IS NOT NULL AND expiration_date >= ? AND expiration_date <= ?
        ORDER BY expiration_date`
    ).all(today, in90));

    const supplies = db.prepare(
      `SELECT * FROM supplies WHERE expire_date <= ? ORDER BY expire_date, id`
    ).all(d.addDays(today, 30));

    const records = withAsset(db, db.prepare(
      `SELECT * FROM service_records ORDER BY date DESC, id DESC LIMIT 6`
    ).all());

    // 健康待办：复诊 / 疫苗 / 保险缴费，前端仪表盘直接展示（替代原来的按里程卡片）
    const healthTodos = [
      ...db.prepare(
        `SELECT t.id, t.title, t.plan_date, t.time, t.place, v.person_id, p.name AS person_name, 'visit' AS kind
           FROM todos t JOIN health_visits v ON v.id=t.source_id JOIN health_people p ON p.id=v.person_id
          WHERE t.done=0 AND t.source_type='visit' AND t.plan_date<=?`
      ).all(in90).map((x) => ({ ...x, target: `#/health/person/${x.person_id}/visits` })),
      ...db.prepare(
        `SELECT t.id, t.title, t.plan_date, t.time, t.place, v.person_id, p.name AS person_name, 'vaccine' AS kind
           FROM todos t JOIN health_vaccines v ON v.id=t.source_id JOIN health_people p ON p.id=v.person_id
          WHERE t.done=0 AND t.source_type='vaccine' AND t.plan_date<=?`
      ).all(in90).map((x) => ({ ...x, target: `#/health/person/${x.person_id}/vaccines` })),
      ...db.prepare(
        `SELECT t.id, t.title, t.plan_date, t.time, t.place, v.person_id, p.name AS person_name, 'insurance' AS kind
           FROM todos t JOIN insurance_premiums v ON v.id=t.source_id JOIN health_people p ON p.id=v.person_id
          WHERE t.done=0 AND t.source_type='insurance_premium' AND t.plan_date<=?`
      ).all(in90).map((x) => ({ ...x, target: `#/health/person/${x.person_id}/insurance` })),
    ].sort((a, b) => a.plan_date.localeCompare(b.plan_date) || a.id - b.id).slice(0, 10);

    const year = today.slice(0, 4);
    const counts = {
      properties: db.prepare(`SELECT COUNT(*) c FROM properties WHERE archived=0`).get().c,
      vehicles: db.prepare(`SELECT COUNT(*) c FROM vehicles WHERE archived=0`).get().c,
      equipment: db.prepare(`SELECT COUNT(*) c FROM equipment WHERE archived=0`).get().c,
      supplies: db.prepare(`SELECT COUNT(*) c FROM supplies`).get().c,
      providers: db.prepare(`SELECT COUNT(*) c FROM providers`).get().c,
      activeWarranties: db.prepare(
        `SELECT COUNT(*) c FROM warranties WHERE expiration_date IS NOT NULL AND expiration_date >= ?`
      ).get(today).c,
      activeMaintenance: db.prepare(`SELECT COUNT(*) c FROM maintenance_schedules WHERE is_active=1`).get().c,
      recordsYear: db.prepare(`SELECT COUNT(*) c FROM service_records WHERE SUBSTR(date,1,4)=?`).get(year).c,
    };
    const spendTotal = db.prepare(
      `SELECT COALESCE(SUM(cost_cents),0) s FROM service_records WHERE SUBSTR(date,1,4)=?`
    ).get(year).s;
    const spendByType = { PROPERTY: 0, VEHICLE: 0, EQUIPMENT: 0 };
    db.prepare(`SELECT asset_type, COALESCE(SUM(cost_cents),0) s FROM service_records WHERE SUBSTR(date,1,4)=? GROUP BY asset_type`).all(year)
      .forEach((r) => { if (r.asset_type in spendByType) spendByType[r.asset_type] = r.s; });

    return { today, counts, dueDate, dueMileage, healthTodos, warranties, supplies, records, spend_total_cents: spendTotal, spend_by_type: spendByType };
  });

  // ---------------- 房屋 ----------------
  app.get('/api/home/properties', async (req) => {
    const db = app.db;
    const q = req.query || {};
    const archived = q.archived === '1' ? 1 : 0;
    const rows = db.prepare(
      `SELECT * FROM properties WHERE archived=? ORDER BY name COLLATE NOCASE, id`
    ).all(archived);
    const roomCount = db.prepare(`SELECT property_id, COUNT(*) c FROM rooms GROUP BY property_id`).all();
    const equipCount = db.prepare(`SELECT property_id, COUNT(*) c FROM equipment WHERE property_id IS NOT NULL GROUP BY property_id`).all();
    const supplyCount = db.prepare(`SELECT property_id, COUNT(*) c FROM supplies WHERE property_id IS NOT NULL GROUP BY property_id`).all();
    const recCount = db.prepare(`SELECT asset_id, COUNT(*) c FROM service_records WHERE asset_type='PROPERTY' GROUP BY asset_id`).all();
    const mtCount = db.prepare(`SELECT asset_id, COUNT(*) c FROM maintenance_schedules WHERE asset_type='PROPERTY' AND is_active=1 GROUP BY asset_id`).all();
    const toMap = (arr) => new Map(arr.map((r) => [r.property_id ?? r.asset_id, r.c]));
    const rc = toMap(roomCount); const ec = toMap(equipCount); const sc = toMap(supplyCount);
    const rcc = toMap(recCount); const mcc = toMap(mtCount);
    return rows.map((p) => ({
      ...p, rooms_count: rc.get(p.id) || 0, equipment_count: ec.get(p.id) || 0, supplies_count: sc.get(p.id) || 0,
      records_count: rcc.get(p.id) || 0, maintenance_count: mcc.get(p.id) || 0,
    }));
  });

  app.get('/api/home/properties/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    const property = db.prepare(`SELECT * FROM properties WHERE id=?`).get(id);
    if (!property) return bad(reply, '房屋不存在', 404);
    const rooms = db.prepare(`SELECT * FROM rooms WHERE property_id=? ORDER BY level, name, id`).all(id);
    const paints = db.prepare(
      `SELECT rp.* FROM room_paints rp JOIN rooms r ON r.id=rp.room_id WHERE r.property_id=? ORDER BY rp.sort_order, rp.id`
    ).all(id);
    const paintMap = new Map();
    for (const p of paints) {
      if (!paintMap.has(p.room_id)) paintMap.set(p.room_id, []);
      paintMap.get(p.room_id).push(p);
    }
    const equipment = db.prepare(
      `SELECT e.*, r.name AS room_name FROM equipment e LEFT JOIN rooms r ON r.id=e.room_id
        WHERE e.property_id=? AND e.archived=0 ORDER BY e.name COLLATE NOCASE`
    ).all(id);
    return {
      property,
      rooms: rooms.map((r) => ({ ...r, paints: paintMap.get(r.id) || [] })),
      equipment,
      records: withAsset(db, db.prepare(`SELECT * FROM service_records WHERE asset_type='PROPERTY' AND asset_id=? ORDER BY date DESC, id DESC`).all(id)),
      warranties: db.prepare(`SELECT * FROM warranties WHERE asset_type='PROPERTY' AND asset_id=? ORDER BY expiration_date IS NULL, expiration_date`).all(id),
      maintenance: db.prepare(`SELECT * FROM maintenance_schedules WHERE asset_type='PROPERTY' AND asset_id=? ORDER BY is_active DESC, next_due_date IS NULL, next_due_date`).all(id),
      supplies: db.prepare(`SELECT * FROM supplies WHERE property_id=? ORDER BY expire_date IS NULL, expire_date, id`).all(id),
      attachments: attachmentRows(db, `asset_type='PROPERTY' AND asset_id=?`, [id]),
    };
  });

  app.post('/api/home/properties', async (req, reply) => {
    const db = app.db;
    const b = req.body || {};
    const name = str(b.name);
    if (!name) return bad(reply, '房屋名称不能为空');
    const own = normOwnership(b.ownership);
    const isRent = own === 'RENT';
    const loanRate = !isRent && b.loan_rate !== undefined && b.loan_rate !== null && b.loan_rate !== '' ? real(b.loan_rate) : null;
    const r = db.prepare(
      `INSERT INTO properties(name,type,address,purchase_date,purchase_price_cents,year_built,area_sqm,notes,
        ownership,rent_cents,deposit_cents,lease_start,lease_end,landlord,landlord_phone,
        loan_bank,loan_total_cents,loan_balance_cents,mortgage_monthly_cents,loan_rate,loan_end_date,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(name, str(b.type) || 'HOUSE', str(b.address),
      isRent ? null : cleanDate(b.purchase_date), isRent ? null : int(b.purchase_price_cents),
      int(b.year_built), real(b.area_sqm), str(b.notes, 2000),
      own, isRent ? int(b.rent_cents) : null, isRent ? int(b.deposit_cents) : null,
      isRent ? cleanDate(b.lease_start) : null, isRent ? cleanDate(b.lease_end) : null,
      isRent ? str(b.landlord) : null, isRent ? str(b.landlord_phone) : null,
      isRent ? null : str(b.loan_bank), isRent ? null : int(b.loan_total_cents), isRent ? null : int(b.loan_balance_cents),
      isRent ? null : int(b.mortgage_monthly_cents), loanRate, isRent ? null : cleanDate(b.loan_end_date),
      d.nowStr(), d.nowStr());
    return { id: Number(r.lastInsertRowid) };
  });

  app.put('/api/home/properties/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!requireAsset(db, 'PROPERTY', id)) return bad(reply, '房屋不存在', 404);
    const b = req.body || {};
    const name = str(b.name);
    if (!name) return bad(reply, '房屋名称不能为空');
    const own = normOwnership(b.ownership);
    const isRent = own === 'RENT';
    const loanRate = !isRent && b.loan_rate !== undefined && b.loan_rate !== null && b.loan_rate !== '' ? real(b.loan_rate) : null;
    db.prepare(
      `UPDATE properties SET name=?,type=?,address=?,purchase_date=?,purchase_price_cents=?,year_built=?,area_sqm=?,notes=?,
        ownership=?,rent_cents=?,deposit_cents=?,lease_start=?,lease_end=?,landlord=?,landlord_phone=?,
        loan_bank=?,loan_total_cents=?,loan_balance_cents=?,mortgage_monthly_cents=?,loan_rate=?,loan_end_date=?,archived=?,updated_at=? WHERE id=?`
    ).run(name, str(b.type) || 'HOUSE', str(b.address),
      isRent ? null : cleanDate(b.purchase_date), isRent ? null : int(b.purchase_price_cents),
      int(b.year_built), real(b.area_sqm), str(b.notes, 2000),
      own, isRent ? int(b.rent_cents) : null, isRent ? int(b.deposit_cents) : null,
      isRent ? cleanDate(b.lease_start) : null, isRent ? cleanDate(b.lease_end) : null,
      isRent ? str(b.landlord) : null, isRent ? str(b.landlord_phone) : null,
      isRent ? null : str(b.loan_bank), isRent ? null : int(b.loan_total_cents), isRent ? null : int(b.loan_balance_cents),
      isRent ? null : int(b.mortgage_monthly_cents), loanRate, isRent ? null : cleanDate(b.loan_end_date),
      b.archived ? 1 : 0, d.nowStr(), id);
    return { ok: true };
  });

  app.delete('/api/home/properties/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!requireAsset(db, 'PROPERTY', id)) return bad(reply, '房屋不存在', 404);
    db.transaction(() => {
      // 房间内设备先解除归属，再删房屋（房间级联删墙漆）
      db.prepare(`UPDATE equipment SET property_id=NULL, room_id=NULL WHERE property_id=?`).run(id);
      db.prepare(`UPDATE home_attachments SET room_id=NULL WHERE room_id IN (SELECT id FROM rooms WHERE property_id=?)`).run(id);
      db.prepare(`DELETE FROM rooms WHERE property_id=?`).run(id);
      deleteAssetSideTables(db, 'PROPERTY', id);
      db.prepare(`DELETE FROM properties WHERE id=?`).run(id);
    })();
    return { ok: true };
  });

  // ---------------- 房间 ----------------
  app.post('/api/home/properties/:id/rooms', async (req, reply) => {
    const db = app.db;
    const pid = Number(req.params.id);
    if (!requireAsset(db, 'PROPERTY', pid)) return bad(reply, '房屋不存在', 404);
    const b = req.body || {};
    const name = str(b.name);
    if (!name) return bad(reply, '房间名称不能为空');
    const r = db.prepare(
      `INSERT INTO rooms(property_id,name,level,area,dimensions,flooring_type,flooring_product,flooring_installed,notes,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`
    ).run(pid, name, str(b.level), real(b.area), str(b.dimensions), str(b.flooring_type), str(b.flooring_product),
      cleanDate(b.flooring_installed), str(b.notes, 1000), d.nowStr(), d.nowStr());
    const id = Number(r.lastInsertRowid);
    if (Array.isArray(b.paints)) replacePaints(db, id, b.paints);
    return { id };
  });

  app.put('/api/home/rooms/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    const room = db.prepare(`SELECT * FROM rooms WHERE id=?`).get(id);
    if (!room) return bad(reply, '房间不存在', 404);
    const b = req.body || {};
    db.prepare(
      `UPDATE rooms SET name=?,level=?,area=?,dimensions=?,flooring_type=?,flooring_product=?,flooring_installed=?,notes=?,updated_at=? WHERE id=?`
    ).run(str(b.name) || room.name, str(b.level), real(b.area), str(b.dimensions), str(b.flooring_type),
      str(b.flooring_product), cleanDate(b.flooring_installed), str(b.notes, 1000), d.nowStr(), id);
    if (Array.isArray(b.paints)) replacePaints(db, id, b.paints);
    return { ok: true };
  });

  app.delete('/api/home/rooms/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!db.prepare(`SELECT id FROM rooms WHERE id=?`).get(id)) return bad(reply, '房间不存在', 404);
    db.transaction(() => {
      db.prepare(`UPDATE equipment SET room_id=NULL WHERE room_id=?`).run(id);
      db.prepare(`UPDATE home_attachments SET room_id=NULL WHERE room_id=?`).run(id);
      db.prepare(`DELETE FROM rooms WHERE id=?`).run(id);
    })();
    return { ok: true };
  });

  // ---------------- 车辆 ----------------
  app.get('/api/home/vehicles', async (req) => {
    const db = app.db;
    const archived = (req.query || {}).archived === '1' ? 1 : 0;
    const today = d.today();
    return db.prepare(`SELECT v.*,
        (SELECT COUNT(*) FROM service_records r WHERE r.asset_type='VEHICLE' AND r.asset_id=v.id) AS records_count,
        (SELECT COUNT(*) FROM maintenance_schedules m WHERE m.asset_type='VEHICLE' AND m.asset_id=v.id AND m.is_active=1) AS maintenance_count,
        (SELECT COUNT(*) FROM warranties w WHERE w.asset_type='VEHICLE' AND w.asset_id=v.id AND (w.expiration_date IS NULL OR w.expiration_date>=?)) AS warranties_count
      FROM vehicles v WHERE v.archived=? ORDER BY v.name COLLATE NOCASE, v.id`).all(today, archived);
  });

  app.get('/api/home/vehicles/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    const vehicle = db.prepare(`SELECT * FROM vehicles WHERE id=?`).get(id);
    if (!vehicle) return bad(reply, '车辆不存在', 404);
    return {
      vehicle,
      records: withAsset(db, db.prepare(`SELECT * FROM service_records WHERE asset_type='VEHICLE' AND asset_id=? ORDER BY date DESC, id DESC`).all(id)),
      warranties: db.prepare(`SELECT * FROM warranties WHERE asset_type='VEHICLE' AND asset_id=? ORDER BY expiration_date IS NULL, expiration_date`).all(id),
      maintenance: db.prepare(`SELECT * FROM maintenance_schedules WHERE asset_type='VEHICLE' AND asset_id=? ORDER BY is_active DESC, next_due_date IS NULL, next_due_date`).all(id),
      attachments: attachmentRows(db, `asset_type='VEHICLE' AND asset_id=?`, [id]),
    };
  });

  app.post('/api/home/vehicles', async (req, reply) => {
    const db = app.db;
    const b = req.body || {};
    const name = str(b.name);
    if (!name) return bad(reply, '车辆名称不能为空');
    const r = db.prepare(
      `INSERT INTO vehicles(name,make,model,year,plate,vin,color,purchase_date,purchase_price_cents,current_mileage,meter_unit,notes,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(name, str(b.make), str(b.model), int(b.year), str(b.plate), str(b.vin), str(b.color), cleanDate(b.purchase_date),
      int(b.purchase_price_cents), int(b.current_mileage), str(b.meter_unit) || 'KM', str(b.notes, 2000), d.nowStr(), d.nowStr());
    return { id: Number(r.lastInsertRowid) };
  });

  app.put('/api/home/vehicles/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!requireAsset(db, 'VEHICLE', id)) return bad(reply, '车辆不存在', 404);
    const b = req.body || {};
    const name = str(b.name);
    if (!name) return bad(reply, '车辆名称不能为空');
    db.prepare(
      `UPDATE vehicles SET name=?,make=?,model=?,year=?,plate=?,vin=?,color=?,purchase_date=?,purchase_price_cents=?,current_mileage=?,meter_unit=?,notes=?,archived=?,updated_at=? WHERE id=?`
    ).run(name, str(b.make), str(b.model), int(b.year), str(b.plate), str(b.vin), str(b.color), cleanDate(b.purchase_date),
      int(b.purchase_price_cents), int(b.current_mileage), str(b.meter_unit) || 'KM', str(b.notes, 2000),
      b.archived ? 1 : 0, d.nowStr(), id);
    return { ok: true };
  });

  app.delete('/api/home/vehicles/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!requireAsset(db, 'VEHICLE', id)) return bad(reply, '车辆不存在', 404);
    db.transaction(() => {
      deleteAssetSideTables(db, 'VEHICLE', id);
      db.prepare(`DELETE FROM vehicles WHERE id=?`).run(id);
    })();
    return { ok: true };
  });

  // ---------------- 设备 ----------------
  app.get('/api/home/equipment', async (req) => {
    const db = app.db;
    const q = req.query || {};
    const archived = q.archived === '1' ? 1 : 0;
    const args = [archived];
    let where = 'e.archived=?';
    if (q.property_id) { where += ' AND e.property_id=?'; args.push(Number(q.property_id)); }
    if (q.room_id) { where += ' AND e.room_id=?'; args.push(Number(q.room_id)); }
    if (q.category) {
      const rawCat = String(q.category);
      where += ' AND e.category=?';
      args.push(EQUIP_LEGACY[rawCat.toUpperCase()] || rawCat);
    }
    if (q.q) { where += ' AND (e.name LIKE ? OR e.manufacturer LIKE ? OR e.model_number LIKE ?)'; const k = `%${q.q}%`; args.push(k, k, k); }
    return db.prepare(
      `SELECT e.*, p.name AS property_name, r.name AS room_name
         FROM equipment e LEFT JOIN properties p ON p.id=e.property_id LEFT JOIN rooms r ON r.id=e.room_id
        WHERE ${where} ORDER BY e.name COLLATE NOCASE, e.id`
    ).all(...args);
  });

  app.get('/api/home/equipment/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    const equipment = db.prepare(
      `SELECT e.*, p.name AS property_name, r.name AS room_name
         FROM equipment e LEFT JOIN properties p ON p.id=e.property_id LEFT JOIN rooms r ON r.id=e.room_id
        WHERE e.id=?`
    ).get(id);
    if (!equipment) return bad(reply, '设备不存在', 404);
    return {
      equipment,
      records: withAsset(db, db.prepare(`SELECT * FROM service_records WHERE asset_type='EQUIPMENT' AND asset_id=? ORDER BY date DESC, id DESC`).all(id)),
      warranties: db.prepare(`SELECT * FROM warranties WHERE asset_type='EQUIPMENT' AND asset_id=? ORDER BY expiration_date IS NULL, expiration_date`).all(id),
      maintenance: db.prepare(`SELECT * FROM maintenance_schedules WHERE asset_type='EQUIPMENT' AND asset_id=? ORDER BY is_active DESC, next_due_date IS NULL, next_due_date`).all(id),
      attachments: attachmentRows(db, `asset_type='EQUIPMENT' AND asset_id=?`, [id]),
    };
  });

  app.post('/api/home/equipment', async (req, reply) => {
    const db = app.db;
    const b = req.body || {};
    const name = str(b.name);
    if (!name) return bad(reply, '设备名称不能为空');
    const r = db.prepare(
      `INSERT INTO equipment(name,category,manufacturer,model_number,serial_number,location,purchase_date,purchase_price_cents,install_date,property_id,room_id,notes,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(name, normEquipCategory(b.category), str(b.manufacturer), str(b.model_number), str(b.serial_number),
      str(b.location), cleanDate(b.purchase_date), int(b.purchase_price_cents), cleanDate(b.install_date),
      int(b.property_id), int(b.room_id), str(b.notes, 2000), d.nowStr(), d.nowStr());
    return { id: Number(r.lastInsertRowid) };
  });

  app.put('/api/home/equipment/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!requireAsset(db, 'EQUIPMENT', id)) return bad(reply, '设备不存在', 404);
    const b = req.body || {};
    const name = str(b.name);
    if (!name) return bad(reply, '设备名称不能为空');
    db.prepare(
      `UPDATE equipment SET name=?,category=?,manufacturer=?,model_number=?,serial_number=?,location=?,purchase_date=?,purchase_price_cents=?,install_date=?,property_id=?,room_id=?,notes=?,archived=?,updated_at=? WHERE id=?`
    ).run(name, normEquipCategory(b.category), str(b.manufacturer), str(b.model_number), str(b.serial_number),
      str(b.location), cleanDate(b.purchase_date), int(b.purchase_price_cents), cleanDate(b.install_date),
      int(b.property_id), int(b.room_id), str(b.notes, 2000), b.archived ? 1 : 0, d.nowStr(), id);
    return { ok: true };
  });

  app.delete('/api/home/equipment/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!requireAsset(db, 'EQUIPMENT', id)) return bad(reply, '设备不存在', 404);
    db.transaction(() => {
      deleteAssetSideTables(db, 'EQUIPMENT', id);
      db.prepare(`DELETE FROM equipment WHERE id=?`).run(id);
    })();
    return { ok: true };
  });

  // ---------------- 服务商 ----------------
  app.get('/api/home/providers', async (req) => {
    const db = app.db;
    const q = req.query || {};
    const args = [];
    let where = '';
    if (q.q) { where = `WHERE name LIKE ? OR specialty LIKE ? OR practice LIKE ?`; const k = `%${q.q}%`; args.push(k, k, k); }
    return db.prepare(`SELECT * FROM providers ${where} ORDER BY name COLLATE NOCASE, id`).all(...args);
  });

  app.post('/api/home/providers', async (req, reply) => {
    const db = app.db;
    const b = req.body || {};
    const name = str(b.name);
    if (!name) return bad(reply, '服务商名称不能为空');
    const r = db.prepare(
      `INSERT INTO providers(name,specialty,practice,phone,email,address,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`
    ).run(name, str(b.specialty), str(b.practice), str(b.phone), str(b.email), str(b.address), str(b.notes, 1000), d.nowStr(), d.nowStr());
    return { id: Number(r.lastInsertRowid) };
  });

  app.put('/api/home/providers/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!db.prepare(`SELECT id FROM providers WHERE id=?`).get(id)) return bad(reply, '服务商不存在', 404);
    const b = req.body || {};
    const name = str(b.name);
    if (!name) return bad(reply, '服务商名称不能为空');
    db.prepare(
      `UPDATE providers SET name=?,specialty=?,practice=?,phone=?,email=?,address=?,notes=?,updated_at=? WHERE id=?`
    ).run(name, str(b.specialty), str(b.practice), str(b.phone), str(b.email), str(b.address), str(b.notes, 1000), d.nowStr(), id);
    return { ok: true };
  });

  app.delete('/api/home/providers/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!db.prepare(`SELECT id FROM providers WHERE id=?`).get(id)) return bad(reply, '服务商不存在', 404);
    db.transaction(() => {
      db.prepare(`UPDATE service_records SET provider_id=NULL WHERE provider_id=?`).run(id);
      db.prepare(`UPDATE health_conditions SET provider_id=NULL WHERE provider_id=?`).run(id);
      db.prepare(`UPDATE health_people SET provider_id=NULL WHERE provider_id=?`).run(id);
      db.prepare(`DELETE FROM providers WHERE id=?`).run(id);
    })();
    return { ok: true };
  });

  // ---------------- 服务记录 ----------------
  app.get('/api/home/records', async (req) => {
    const db = app.db;
    const q = req.query || {};
    const args = [];
    const where = [];
    if (q.asset_type) { where.push('asset_type=?'); args.push(String(q.asset_type).toUpperCase()); }
    if (q.asset_id) { where.push('asset_id=?'); args.push(Number(q.asset_id)); }
    if (q.year) { where.push('SUBSTR(date,1,4)=?'); args.push(String(q.year).slice(0, 4)); }
    if (q.q) { where.push('(title LIKE ? OR description LIKE ? OR vendor LIKE ?)'); const k = `%${q.q}%`; args.push(k, k, k); }
    const limit = Math.min(Number(q.limit) || 500, 2000);
    const rows = db.prepare(
      `SELECT * FROM service_records ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY date DESC, id DESC LIMIT ${limit}`
    ).all(...args);
    return withAsset(db, rows);
  });

  app.post('/api/home/records', async (req, reply) => {
    const db = app.db;
    const b = req.body || {};
    const type = normType(b.asset_type);
    if (!type || type === 'PERSON') return bad(reply, '资产类型无效');
    if (!requireAsset(db, type, b.asset_id)) return bad(reply, '资产不存在');
    const date = cleanDate(b.date);
    if (!date) return bad(reply, '日期无效');
    const title = str(b.title);
    if (!title) return bad(reply, '记录标题不能为空');
    const r = db.prepare(
      `INSERT INTO service_records(asset_type,asset_id,date,title,description,vendor,provider_id,cost_cents,category,mileage_at_service,room_id,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(type, Number(b.asset_id), date, title, str(b.description, 2000), str(b.vendor), int(b.provider_id),
      int(b.cost_cents), str(b.category) || 'OTHER', type === 'VEHICLE' ? int(b.mileage_at_service) : null,
      int(b.room_id), d.nowStr(), d.nowStr());
    if (type === 'VEHICLE' && b.mileage_at_service != null) syncVehicleMileage(db, Number(b.asset_id), int(b.mileage_at_service));
    return { id: Number(r.lastInsertRowid) };
  });

  app.put('/api/home/records/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    const row = db.prepare(`SELECT * FROM service_records WHERE id=?`).get(id);
    if (!row) return bad(reply, '记录不存在', 404);
    const b = req.body || {};
    const date = cleanDate(b.date);
    if (!date) return bad(reply, '日期无效');
    const title = str(b.title);
    if (!title) return bad(reply, '记录标题不能为空');
    db.prepare(
      `UPDATE service_records SET date=?,title=?,description=?,vendor=?,provider_id=?,cost_cents=?,category=?,mileage_at_service=?,room_id=?,updated_at=? WHERE id=?`
    ).run(date, title, str(b.description, 2000), str(b.vendor), int(b.provider_id), int(b.cost_cents),
      str(b.category) || 'OTHER', row.asset_type === 'VEHICLE' ? int(b.mileage_at_service) : null,
      int(b.room_id), d.nowStr(), id);
    if (row.asset_type === 'VEHICLE' && b.mileage_at_service != null) syncVehicleMileage(db, row.asset_id, int(b.mileage_at_service));
    return { ok: true };
  });

  app.delete('/api/home/records/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!db.prepare(`SELECT id FROM service_records WHERE id=?`).get(id)) return bad(reply, '记录不存在', 404);
    db.transaction(() => {
      const files = db.prepare(`SELECT * FROM home_attachments WHERE service_record_id=?`).all(id);
      for (const f of files) { try { filesLib.deleteFile(f.stored_path); } catch { /* ignore */ } }
      db.prepare(`DELETE FROM home_attachments WHERE service_record_id=?`).run(id);
      db.prepare(`DELETE FROM service_records WHERE id=?`).run(id);
    })();
    return { ok: true };
  });

  // ---------------- 保修 ----------------
  app.get('/api/home/warranties', async (req) => {
    const db = app.db;
    const q = req.query || {};
    const where = [];
    const args = [];
    if (q.asset_type) { where.push('asset_type=?'); args.push(String(q.asset_type).toUpperCase()); }
    if (q.asset_id) { where.push('asset_id=?'); args.push(Number(q.asset_id)); }
    if (q.q) { where.push('(product_name LIKE ? OR vendor LIKE ?)'); const k = `%${q.q}%`; args.push(k, k); }
    if (q.year) { where.push('SUBSTR(expiration_date,1,4)=?'); args.push(String(q.year).slice(0, 4)); }
    const rows = db.prepare(
      `SELECT * FROM warranties ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY expiration_date IS NULL, expiration_date, id`
    ).all(...args);
    return withAsset(db, rows);
  });

  app.post('/api/home/warranties', async (req, reply) => {
    const db = app.db;
    const b = req.body || {};
    const type = normType(b.asset_type);
    if (!type || type === 'PERSON') return bad(reply, '资产类型无效');
    if (!requireAsset(db, type, b.asset_id)) return bad(reply, '资产不存在');
    const product = str(b.product_name);
    if (!product) return bad(reply, '产品名称不能为空');
    const r = db.prepare(
      `INSERT INTO warranties(asset_type,asset_id,product_name,purchase_date,expiration_date,vendor,vendor_phone,vendor_email,notes,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`
    ).run(type, Number(b.asset_id), product, cleanDate(b.purchase_date), cleanDate(b.expiration_date),
      str(b.vendor), str(b.vendor_phone), str(b.vendor_email), str(b.notes, 1000), d.nowStr(), d.nowStr());
    return { id: Number(r.lastInsertRowid) };
  });

  app.put('/api/home/warranties/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!db.prepare(`SELECT id FROM warranties WHERE id=?`).get(id)) return bad(reply, '保修不存在', 404);
    const b = req.body || {};
    const product = str(b.product_name);
    if (!product) return bad(reply, '产品名称不能为空');
    db.prepare(
      `UPDATE warranties SET product_name=?,purchase_date=?,expiration_date=?,vendor=?,vendor_phone=?,vendor_email=?,notes=?,updated_at=? WHERE id=?`
    ).run(product, cleanDate(b.purchase_date), cleanDate(b.expiration_date), str(b.vendor), str(b.vendor_phone),
      str(b.vendor_email), str(b.notes, 1000), d.nowStr(), id);
    return { ok: true };
  });

  app.delete('/api/home/warranties/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!db.prepare(`SELECT id FROM warranties WHERE id=?`).get(id)) return bad(reply, '保修不存在', 404);
    db.transaction(() => {
      const files = db.prepare(`SELECT * FROM home_attachments WHERE warranty_id=?`).all(id);
      for (const f of files) { try { filesLib.deleteFile(f.stored_path); } catch { /* ignore */ } }
      db.prepare(`DELETE FROM home_attachments WHERE warranty_id=?`).run(id);
      db.prepare(`DELETE FROM warranties WHERE id=?`).run(id);
    })();
    return { ok: true };
  });

  // ---------------- 保养计划 ----------------
  app.get('/api/home/maintenance', async (req) => {
    const db = app.db;
    const q = req.query || {};
    const where = [];
    const args = [];
    if (q.asset_type) { where.push('asset_type=?'); args.push(String(q.asset_type).toUpperCase()); }
    if (q.asset_id) { where.push('asset_id=?'); args.push(Number(q.asset_id)); }
    if (q.active === '1') where.push('is_active=1');
    const rows = db.prepare(
      `SELECT * FROM maintenance_schedules ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY is_active DESC, next_due_date IS NULL, next_due_date, id`
    ).all(...args);
    const mileage = vehicleMileageMap(db);
    return withAsset(db, rows).map((s) => ({
      ...s,
      current_mileage: s.asset_type === 'VEHICLE' ? (mileage.get(s.asset_id) ?? null) : null,
      remain_miles: s.asset_type === 'VEHICLE' && s.next_due_mileage != null && mileage.get(s.asset_id) != null
        ? s.next_due_mileage - mileage.get(s.asset_id) : null,
    }));
  });

  app.post('/api/home/maintenance', async (req, reply) => {
    const db = app.db;
    const b = req.body || {};
    const type = normType(b.asset_type);
    if (!type || type === 'PERSON') return bad(reply, '资产类型无效');
    if (!requireAsset(db, type, b.asset_id)) return bad(reply, '资产不存在');
    const title = str(b.title);
    if (!title) return bad(reply, '保养项目名称不能为空');
    const days = int(b.interval_days);
    const miles = int(b.interval_miles);
    if (!days && !miles) return bad(reply, '按日期或按里程至少要填一个周期');
    // 里程只对车辆成立：房屋/设备的计划一律不带里程字段，避免"房屋保养显示成车的保养"
    const isCar = type === 'VEHICLE';
    if (!isCar && !days) return bad(reply, '非车辆资产请填「每多少天」');
    const r = db.prepare(
      `INSERT INTO maintenance_schedules(asset_type,asset_id,title,description,interval_days,interval_miles,last_completed_date,last_completed_mileage,next_due_date,next_due_mileage,reminder_days_before,reminder_miles_before,is_active,room_id,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(type, Number(b.asset_id), title, str(b.description, 1000), days, isCar ? miles : null,
      cleanDate(b.last_completed_date), isCar ? int(b.last_completed_mileage) : null,
      cleanDate(b.next_due_date), isCar ? int(b.next_due_mileage) : null,
      int(b.reminder_days_before) ?? 14, isCar ? (int(b.reminder_miles_before) ?? 500) : 0,
      b.is_active === 0 ? 0 : 1, int(b.room_id), d.nowStr(), d.nowStr());
    const id = Number(r.lastInsertRowid);
    family.syncScheduleTodo(db, id);
    return { id };
  });

  app.put('/api/home/maintenance/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    const row = db.prepare(`SELECT * FROM maintenance_schedules WHERE id=?`).get(id);
    if (!row) return bad(reply, '保养计划不存在', 404);
    const b = req.body || {};
    const title = str(b.title);
    if (!title) return bad(reply, '保养项目名称不能为空');
    const days = int(b.interval_days);
    const miles = int(b.interval_miles);
    if (!days && !miles) return bad(reply, '按日期或按里程至少要填一个周期');
    const isCar = row.asset_type === 'VEHICLE';
    if (!isCar && !days) return bad(reply, '非车辆资产请填「每多少天」');
    db.prepare(
      `UPDATE maintenance_schedules SET title=?,description=?,interval_days=?,interval_miles=?,last_completed_date=?,last_completed_mileage=?,next_due_date=?,next_due_mileage=?,reminder_days_before=?,reminder_miles_before=?,is_active=?,snoozed_until=?,room_id=?,updated_at=? WHERE id=?`
    ).run(title, str(b.description, 1000), days, isCar ? miles : null, cleanDate(b.last_completed_date),
      isCar ? int(b.last_completed_mileage) : null, cleanDate(b.next_due_date), isCar ? int(b.next_due_mileage) : null,
      int(b.reminder_days_before) ?? 14, isCar ? (int(b.reminder_miles_before) ?? 500) : 0,
      b.is_active === 0 ? 0 : 1, cleanDate(b.snoozed_until), int(b.room_id), d.nowStr(), id);
    family.syncScheduleTodo(db, id);
    return { ok: true };
  });

  app.delete('/api/home/maintenance/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!db.prepare(`SELECT id FROM maintenance_schedules WHERE id=?`).get(id)) return bad(reply, '保养计划不存在', 404);
    db.transaction(() => {
      db.prepare(`DELETE FROM todos WHERE source_type='maintenance' AND source_id=?`).run(id);
      db.prepare(`UPDATE home_attachments SET maintenance_schedule_id=NULL WHERE maintenance_schedule_id=?`).run(id);
      db.prepare(`DELETE FROM maintenance_schedules WHERE id=?`).run(id);
    })();
    return { ok: true };
  });

  // 记一次保养：生成服务记录 + 顺延
  app.post('/api/home/maintenance/:id/complete', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    const s = db.prepare(`SELECT * FROM maintenance_schedules WHERE id=?`).get(id);
    if (!s) return bad(reply, '保养计划不存在', 404);
    const b = req.body || {};
    const date = cleanDate(b.date) || d.today();
    // 里程只有车辆才有意义，其他资产传了也忽略
    const mileage = s.asset_type === 'VEHICLE' ? int(b.mileage) : null;
    const result = db.transaction(() => {
      const rec = db.prepare(
        `INSERT INTO service_records(asset_type,asset_id,date,title,description,vendor,provider_id,cost_cents,category,mileage_at_service,room_id,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(s.asset_type, s.asset_id, date, s.title, str(b.note, 2000) || s.description || null,
        str(b.vendor), int(b.provider_id), int(b.cost_cents), 'ROUTINE', mileage, s.room_id, d.nowStr(), d.nowStr());
      if (s.asset_type === 'VEHICLE' && mileage != null) syncVehicleMileage(db, s.asset_id, mileage);
      const next = family.advanceSchedule(db, id, { date, mileage });
      return { record_id: Number(rec.lastInsertRowid), ...next };
    })();
    return result;
  });

  // ---------------- 附件 / 票据 / 文档 ----------------
  app.get('/api/home/attachments', async (req) => {
    const db = app.db;
    const q = req.query || {};
    const where = [];
    const args = [];
    if (q.asset_type) { where.push('asset_type=?'); args.push(String(q.asset_type).toUpperCase()); }
    if (q.asset_id) { where.push('asset_id=?'); args.push(Number(q.asset_id)); }
    if (q.room_id) { where.push('room_id=?'); args.push(Number(q.room_id)); }
    if (q.warranty_id) { where.push('warranty_id=?'); args.push(Number(q.warranty_id)); }
    if (q.service_record_id) { where.push('service_record_id=?'); args.push(Number(q.service_record_id)); }
    if (q.q) { where.push('(file_name LIKE ? OR doc_text LIKE ? OR category LIKE ?)'); const k = `%${q.q}%`; args.push(k, k, k); }
    return attachmentRows(db, where.join(' AND '), args);
  });

  app.post('/api/home/attachments', async (req, reply) => {
    const db = app.db;
    const root = filesLib.checkRoot();
    if (!root.ok) return bad(reply, `附件目录不可用：${root.reason}`, 500);

    const fields = {};
    let saved = null;
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        const check = filesLib.validateUpload({ filename: part.filename });
        if (!check.ok) { part.file.resume(); continue; }
        const type = normType(fields.asset_type || (req.query || {}).asset_type) || 'PROPERTY';
        const assetId = Number(fields.asset_id || (req.query || {}).asset_id) || 0;
        const ym = d.today().slice(0, 7).replace('-', '');
        const safe = filesLib.sanitizeName(part.filename);
        const rel = ['home', ROUTE[type] || 'other', String(assetId), ym,
          `${Date.now()}_${safe}`].join('/');
        const size = await filesLib.streamToFile(part.file, filesLib.absolute(rel));
        saved = { rel, size, name: safe, mime: part.mimetype || filesLib.contentTypeOf(safe) };
      } else {
        fields[part.fieldname] = part.value;
      }
    }
    if (!saved) return bad(reply, '没有收到文件');

    const r = db.prepare(
      `INSERT INTO home_attachments(record_type,asset_type,asset_id,service_record_id,warranty_id,maintenance_schedule_id,room_id,file_name,stored_path,file_size,file_type,category,doc_text,uploaded_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(str(fields.record_type) || 'DOCUMENT', normType(fields.asset_type), int(fields.asset_id),
      int(fields.service_record_id), int(fields.warranty_id), int(fields.maintenance_schedule_id), int(fields.room_id),
      saved.name, saved.rel, saved.size, saved.mime, str(fields.category) || '票据', str(fields.doc_text, 20000), d.nowStr());
    return { id: Number(r.lastInsertRowid), file_name: saved.name };
  });

  app.get('/api/home/attachments/:id/raw', async (req, reply) => {
    const db = app.db;
    const row = db.prepare(`SELECT * FROM home_attachments WHERE id=?`).get(Number(req.params.id));
    if (!row) return bad(reply, '附件不存在', 404);
    const abs = filesLib.absolute(row.stored_path);
    if (!fs.existsSync(abs)) return bad(reply, '文件已丢失', 404);
    const inline = String((req.query || {}).download || '') !== '1';
    return reply
      .header('Content-Type', row.file_type || filesLib.contentTypeOf(row.file_name))
      .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.file_name)}`)
      .send(fs.createReadStream(abs));
  });

  app.delete('/api/home/attachments/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    const row = db.prepare(`SELECT * FROM home_attachments WHERE id=?`).get(id);
    if (!row) return bad(reply, '附件不存在', 404);
    try { filesLib.deleteFile(row.stored_path); } catch { /* 文件已不在也允许删记录 */ }
    db.prepare(`DELETE FROM home_attachments WHERE id=?`).run(id);
    return { ok: true };
  });

  // 文档搜索：文件名 + 备注文本
  app.get('/api/home/documents/search', async (req) => {
    const db = app.db;
    const q = String((req.query || {}).q || '').trim();
    if (!q) return [];
    const k = `%${q}%`;
    const rows = attachmentRows(db, `(file_name LIKE ? OR doc_text LIKE ? OR category LIKE ?)`, [k, k, k]);
    return rows.map((r) => ({ ...r, asset_name: r.asset_type ? (nameMap(db, r.asset_type, [r.asset_id]).get(r.asset_id) || '') : '' }));
  });

  // ---------------- 用品 / 保质期 ----------------
  app.get('/api/home/supplies', async (req) => {
    const db = app.db;
    const q = req.query || {};
    const where = [];
    const args = [];
    if (q.q) { where.push('(s.name LIKE ? OR s.location LIKE ?)'); const k = `%${q.q}%`; args.push(k, k); }
    if (q.category) { where.push('s.category=?'); args.push(String(q.category)); }
    if (q.days) { where.push('s.expire_date <= ?'); args.push(d.addDays(d.today(), Number(q.days))); }
    if (q.property_id) { where.push('s.property_id=?'); args.push(Number(q.property_id)); }
    if (q.unassigned === '1') where.push('s.property_id IS NULL');
    return db.prepare(
      `SELECT s.*, p.name AS property_name FROM supplies s
        LEFT JOIN properties p ON p.id=s.property_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY s.expire_date IS NULL, s.expire_date, s.id`
    ).all(...args);
  });

  app.post('/api/home/supplies', async (req, reply) => {
    const db = app.db;
    const b = req.body || {};
    const name = str(b.name);
    const exp = cleanDate(b.expire_date);
    if (!name) return bad(reply, '名称不能为空');
    // 到期日可以不填（= 不设保质期）；填了但格式不对才报错
    if (String(b.expire_date || '').trim() && !exp) return bad(reply, '到期日期无效');
    const r = db.prepare(
      `INSERT INTO supplies(name,category,quantity,unit,expire_date,location,property_id,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)`
    ).run(name, normSupplyCategory(b.category), str(b.quantity, 20), str(b.unit, 10), exp || null, str(b.location), int(b.property_id),
      str(b.notes, 1000), d.nowStr(), d.nowStr());
    return { id: Number(r.lastInsertRowid) };
  });

  app.put('/api/home/supplies/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!db.prepare(`SELECT id FROM supplies WHERE id=?`).get(id)) return bad(reply, '用品不存在', 404);
    const b = req.body || {};
    const name = str(b.name);
    const exp = cleanDate(b.expire_date);
    if (!name) return bad(reply, '名称不能为空');
    if (String(b.expire_date || '').trim() && !exp) return bad(reply, '到期日期无效');
    db.prepare(
      `UPDATE supplies SET name=?,category=?,quantity=?,unit=?,expire_date=?,location=?,property_id=?,notes=?,updated_at=? WHERE id=?`
    ).run(name, normSupplyCategory(b.category), str(b.quantity, 20), str(b.unit, 10), exp || null, str(b.location), int(b.property_id),
      str(b.notes, 1000), d.nowStr(), id);
    return { ok: true };
  });

  // 卡片上的快捷加减：只改数量，单位不动
  // quantity 存数字（可能带小数），按数字增减；旧数据里混写的文字也能解析出第一段数字
  app.patch('/api/home/supplies/:id/quantity', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    const row = db.prepare(`SELECT * FROM supplies WHERE id=?`).get(id);
    if (!row) return bad(reply, '用品不存在', 404);
    const delta = Number((req.body || {}).delta);
    if (!Number.isInteger(delta) || delta === 0) return bad(reply, '增减值无效');

    const m = String(row.quantity || '').match(/(\d+(?:\.\d+)?)/);
    if (!m) return bad(reply, '这个用品的数量不是数字，无法快捷加减');
    const next = Number(m[1]) + delta;
    if (next < 0) return bad(reply, '数量不能小于 0');

    const quantity = String(next);
    db.prepare(`UPDATE supplies SET quantity=?, updated_at=? WHERE id=?`).run(quantity, d.nowStr(), id);
    return { quantity, unit: row.unit || '' };
  });

  app.delete('/api/home/supplies/:id', async (req, reply) => {
    const db = app.db;
    const id = Number(req.params.id);
    if (!db.prepare(`SELECT id FROM supplies WHERE id=?`).get(id)) return bad(reply, '用品不存在', 404);
    db.prepare(`DELETE FROM supplies WHERE id=?`).run(id);
    return { ok: true };
  });

  // ---------------- 支出统计 ----------------
  app.get('/api/home/spend', async (req) => {
    const db = app.db;
    const year = String((req.query || {}).year || d.today().slice(0, 4)).slice(0, 4);

    const buys = [
      ...db.prepare(
        `SELECT purchase_date AS date, name, '房屋' AS kind, purchase_price_cents AS cost_cents, id FROM properties
          WHERE purchase_date IS NOT NULL AND purchase_price_cents IS NOT NULL AND SUBSTR(purchase_date,1,4)=?`
      ).all(year).map((r) => ({ ...r, target: `#/family/properties/${r.id}` })),
      ...db.prepare(
        `SELECT purchase_date AS date, name, '车辆' AS kind, purchase_price_cents AS cost_cents, id FROM vehicles
          WHERE purchase_date IS NOT NULL AND purchase_price_cents IS NOT NULL AND SUBSTR(purchase_date,1,4)=?`
      ).all(year).map((r) => ({ ...r, target: `#/family/vehicles/${r.id}` })),
      ...db.prepare(
        `SELECT purchase_date AS date, name, '设备' AS kind, purchase_price_cents AS cost_cents, id FROM equipment
          WHERE purchase_date IS NOT NULL AND purchase_price_cents IS NOT NULL AND SUBSTR(purchase_date,1,4)=?`
      ).all(year).map((r) => ({ ...r, target: `#/family/equipment/${r.id}` })),
    ].sort((a, b) => String(b.date).localeCompare(String(a.date)));

    const maintains = withAsset(db, db.prepare(
      `SELECT * FROM service_records WHERE cost_cents IS NOT NULL AND SUBSTR(date,1,4)=? ORDER BY date DESC`
    ).all(year)).map((r) => ({ date: r.date, name: r.title, detail: r.asset_name, cost_cents: r.cost_cents, target: r.asset_route }));

    const medicals = db.prepare(
      `SELECT v.date, p.name AS person_name, v.hospital, v.department, v.cost_cents
         FROM health_visits v JOIN health_people p ON p.id=v.person_id
        WHERE v.cost_cents IS NOT NULL AND v.date IS NOT NULL AND SUBSTR(v.date,1,4)=? ORDER BY v.date DESC`
    ).all(year).map((r) => ({
      date: r.date, name: r.person_name, detail: [r.hospital, r.department].filter(Boolean).join(' · '),
      cost_cents: r.cost_cents, target: '#/health',
    }));

    const premiums = db.prepare(
      `SELECT pay.pay_date AS date, pr.name AS premium_name, h.name AS person_name, pay.amount_cents AS cost_cents
         FROM insurance_payments pay
         JOIN insurance_premiums pr ON pr.id=pay.premium_id
         JOIN health_people h ON h.id=pay.person_id
        WHERE pay.amount_cents IS NOT NULL AND SUBSTR(pay.pay_date,1,4)=? ORDER BY pay.pay_date DESC`
    ).all(year).map((r) => ({
      date: r.date, name: r.premium_name, detail: r.person_name, cost_cents: r.cost_cents, target: '#/health',
    }));

    const groups = [
      { key: 'purchase', label: '资产购置', items: buys },
      { key: 'maintain', label: '保养维修', items: maintains },
      { key: 'medical', label: '医疗就诊', items: medicals },
      { key: 'insurance', label: '保险缴费', items: premiums },
    ].map((g) => {
      g.items.sort((a, b) => String(b.date).localeCompare(String(a.date)));
      g.total_cents = g.items.reduce((s, x) => s + (x.cost_cents || 0), 0);
      return g;
    });

    const yearRows = db.prepare(
      `SELECT SUBSTR(purchase_date,1,4) y FROM properties WHERE purchase_date IS NOT NULL
       UNION SELECT SUBSTR(purchase_date,1,4) FROM vehicles WHERE purchase_date IS NOT NULL
       UNION SELECT SUBSTR(purchase_date,1,4) FROM equipment WHERE purchase_date IS NOT NULL
       UNION SELECT SUBSTR(date,1,4) FROM service_records
       UNION SELECT SUBSTR(date,1,4) FROM health_visits WHERE date IS NOT NULL
       UNION SELECT SUBSTR(pay_date,1,4) FROM insurance_payments`
    ).all().map((r) => r.y).filter(Boolean);
    const years = [...new Set(yearRows)].sort((a, b) => b.localeCompare(a));
    if (!years.includes(year)) years.unshift(year);

    return {
      year,
      years,
      total_cents: groups.reduce((s, g) => s + g.total_cents, 0),
      groups,
    };
  });
};

// ---------- 工具函数 ----------

function normOwnership(v) {
  const s = String(v || '').trim().toUpperCase();
  return (s === 'RENT' || s === '租赁' || s === '租') ? 'RENT' : 'OWN';
}

function normEquipCategory(v) {
  // 设备类别走字典 equipment_category（可自定义）：旧枚举码自动转中文，空值默认「家电」
  const raw = String(v || '').trim().slice(0, 20);
  if (!raw) return '家电';
  return EQUIP_LEGACY[raw.toUpperCase()] || raw;
}

function normSupplyCategory(v) {
  // 分类走字典 supply_category，可自定义：非空就保留，不再强制白名单
  const s = String(v || '').trim().slice(0, 20);
  return s || '其他';
}

/** 车辆里程只增不减，避免旧记录把当前里程改小 */
function syncVehicleMileage(db, id, mileage) {
  if (mileage == null) return;
  db.prepare(`UPDATE vehicles SET current_mileage=?, updated_at=? WHERE id=? AND (current_mileage IS NULL OR current_mileage < ?)`)
    .run(mileage, d.nowStr(), id, mileage);
}

/** 替换某个房间的全部墙漆（前端按房间整体提交） */
function replacePaints(db, roomId, paints) {
  db.prepare(`DELETE FROM room_paints WHERE room_id=?`).run(roomId);
  const ins = db.prepare(
    `INSERT INTO room_paints(room_id,surface,brand,color_name,color_code,finish,sort_order) VALUES(?,?,?,?,?,?,?)`
  );
  paints.forEach((p, i) => {
    const surface = str(p.surface);
    if (!surface) return;
    ins.run(roomId, surface, str(p.brand), str(p.color_name), str(p.color_code), str(p.finish), i);
  });
}

/** 删资产时清理挂在其上的记录 / 保修 / 保养 / 票据 / 日程 */
function deleteAssetSideTables(db, type, id) {
  const scheduleIds = db.prepare(`SELECT id FROM maintenance_schedules WHERE asset_type=? AND asset_id=?`).all(type, id).map((r) => r.id);
  for (const sid of scheduleIds) db.prepare(`DELETE FROM todos WHERE source_type='maintenance' AND source_id=?`).run(sid);
  const files = db.prepare(`SELECT * FROM home_attachments WHERE asset_type=? AND asset_id=?`).all(type, id);
  for (const f of files) { try { filesLib.deleteFile(f.stored_path); } catch { /* ignore */ } }
  db.prepare(`DELETE FROM home_attachments WHERE asset_type=? AND asset_id=?`).run(type, id);
  db.prepare(`DELETE FROM service_records WHERE asset_type=? AND asset_id=?`).run(type, id);
  db.prepare(`DELETE FROM warranties WHERE asset_type=? AND asset_id=?`).run(type, id);
  db.prepare(`DELETE FROM maintenance_schedules WHERE asset_type=? AND asset_id=?`).run(type, id);
}

module.exports = { routes, RECORD_CATEGORIES, EQUIP_CATEGORIES, SUPPLY_CATEGORIES };
