'use strict';

// 家庭·家居资产：资产 / 保养维修记录 / 保养提醒（按日期或按里程）/ 票据文件

const fs = require('node:fs');
const d = require('../lib/date.js');
const filesLib = require('../lib/files.js');
const family = require('../lib/family.js');

const CATEGORIES = ['房屋', '车辆', '设备', '其他'];
const RECORD_TYPES = ['保养', '维修', '年检', '其他'];

function str(v, max = 200) {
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

function cleanDate(v) {
  const s = str(v, 10);
  if (s === undefined) return undefined;
  if (s === null) return null;
  return d.isValidDate(s) ? s : null;
}

// 记录改动后按「记录里的最大里程」回算资产里程，避免编辑/删除后数据对不上
function syncAssetMileage(db, assetId) {
  const row = db.prepare(`SELECT MAX(mileage_km) m FROM asset_records WHERE asset_id=? AND mileage_km IS NOT NULL`).get(assetId);
  if (row && row.m != null) db.prepare(`UPDATE assets SET mileage_km=? WHERE id=?`).run(row.m, assetId);
}

function assetOr404(app, reply, id) {
  const a = app.db.prepare(`SELECT * FROM assets WHERE id=?`).get(Number(id));
  if (!a) { reply.code(404).send({ error: '资产不存在' }); return null; }
  return a;
}

const routes = async (app) => {
  // 总览：资产数、临期/超期提醒、保修临期、今年支出
  app.get('/api/assets/overview', async () => {
    const db = app.db;
    const today = d.today();
    const in30 = d.addDays(today, 30);
    const in90 = d.addDays(today, 90);
    const assets = db.prepare(`SELECT * FROM assets WHERE archived=0 ORDER BY category, name`).all();
    const reminders = db.prepare(
      `SELECT r.*, a.name AS asset_name, a.location, a.mileage_km
         FROM asset_reminders r JOIN assets a ON a.id=r.asset_id
        WHERE r.active=1 AND a.archived=0
        ORDER BY r.next_date IS NULL, r.next_date, r.id`
    ).all();
    const upcoming = reminders.filter((r) => r.mode === 'date' && r.next_date && r.next_date >= today && r.next_date <= in30);
    const overdue = reminders.filter((r) => r.mode === 'date' && r.next_date && r.next_date < today);
    const mileage = reminders.filter((r) => r.mode === 'mileage' && r.next_mileage != null && r.mileage_km != null)
      .map((r) => ({ ...r, remain_km: r.next_mileage - r.mileage_km }));
    const warranty = assets.filter((a) => a.warranty_until && a.warranty_until >= today && a.warranty_until <= in90);
    // 保质期：已过期 + 30 天内到期
    const expirySoon = db.prepare(
      `SELECT * FROM asset_expiry WHERE expire_date <= ? ORDER BY expire_date, id`
    ).all(d.addDays(today, 30));
    const recentRecords = db.prepare(
      `SELECT r.*, a.name AS asset_name, a.category FROM asset_records r
         JOIN assets a ON a.id=r.asset_id
        WHERE a.archived=0 ORDER BY r.date DESC, r.id DESC LIMIT 5`
    ).all();
    return {
      today,
      assets,
      upcoming,
      overdue,
      mileage,
      warranty,
      expirySoon,
      recentRecords,
      counts: {
        total: assets.length,
        house: assets.filter((a) => a.category === '房屋').length,
        car: assets.filter((a) => a.category === '车辆').length,
        device: assets.filter((a) => a.category === '设备').length,
        other: assets.filter((a) => a.category === '其他').length,
      },
    };
  });

  // 家庭支出总览：设备购置 / 保养维修 / 医疗就诊 / 保险缴费，四类合并按年统计
  app.get('/api/family/spend', async (req) => {
    const db = app.db;
    const q = req.query || {};
    const year = String(q.year || d.today().slice(0, 4)).slice(0, 4);

    const buys = db.prepare(
      `SELECT buy_date AS date, name, category, price_cents AS cost_cents
         FROM assets WHERE buy_date IS NOT NULL AND price_cents IS NOT NULL AND SUBSTR(buy_date,1,4)=?`
    ).all(year);
    const maintains = db.prepare(
      `SELECT r.date, a.name AS asset_name, r.type, r.vendor, r.cost_cents
         FROM asset_records r JOIN assets a ON a.id=r.asset_id
        WHERE r.cost_cents IS NOT NULL AND SUBSTR(r.date,1,4)=?`
    ).all(year);
    const medicals = db.prepare(
      `SELECT v.date, p.name AS person_name, v.hospital, v.department, v.cost_cents
         FROM health_visits v JOIN health_people p ON p.id=v.person_id
        WHERE v.cost_cents IS NOT NULL AND v.date IS NOT NULL AND SUBSTR(v.date,1,4)=?`
    ).all(year);
    const premiums = db.prepare(
      `SELECT pay.pay_date AS date, pr.name AS premium_name, h.name AS person_name, pay.amount_cents AS cost_cents
         FROM insurance_payments pay
         JOIN insurance_premiums pr ON pr.id=pay.premium_id
         JOIN health_people h ON h.id=pay.person_id
        WHERE pay.amount_cents IS NOT NULL AND SUBSTR(pay.pay_date,1,4)=?`
    ).all(year);

    const toItem = (date, name, detail, cost_cents, target) => ({ date, name, detail, cost_cents, target });
    const groups = [
      {
        key: 'asset',
        label: '设备购置',
        items: buys.map((r) => toItem(r.date, r.name, r.category, r.cost_cents, '#/family/assets')),
      },
      {
        key: 'maintain',
        label: '保养维修',
        items: maintains.map((r) => toItem(r.date, r.asset_name, [r.type, r.vendor].filter(Boolean).join(' · '), r.cost_cents, '#/family/assets')),
      },
      {
        key: 'medical',
        label: '医疗就诊',
        items: medicals.map((r) => toItem(r.date, r.person_name, [r.hospital, r.department].filter(Boolean).join(' · '), r.cost_cents, '#/health')),
      },
      {
        key: 'insurance',
        label: '保险缴费',
        items: premiums.map((r) => toItem(r.date, r.premium_name, r.person_name, r.cost_cents, '#/health')),
      },
    ].map((g) => {
      g.items.sort((a, b) => String(b.date).localeCompare(String(a.date)));
      g.total_cents = g.items.reduce((s, x) => s + (x.cost_cents || 0), 0);
      return g;
    });

    const yearRows = db.prepare(
      `SELECT SUBSTR(buy_date,1,4) y FROM assets WHERE buy_date IS NOT NULL
       UNION SELECT SUBSTR(date,1,4) FROM asset_records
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

  // 全部保养提醒（跨资产，用于仪表板 / 保养卡片）
  app.get('/api/assets/reminders', async () => {
    const rows = app.db.prepare(
      `SELECT r.*, a.name AS asset_name, a.category, a.mileage_km
         FROM asset_reminders r JOIN assets a ON a.id=r.asset_id
        WHERE a.archived=0
        ORDER BY r.active DESC, r.mode, r.next_date IS NULL, r.next_date, r.id`
    ).all();
    return { today: d.today(), reminders: rows };
  });

  // 全部保养/维修记录（跨资产，用于「支出」选项卡）
  app.get('/api/assets/records', async (req) => {
    const q = req.query || {};
    const where = ['a.archived=0'];
    const params = [];
    if (q.year) { where.push('SUBSTR(r.date,1,4)=?'); params.push(String(q.year).slice(0, 4)); }
    if (q.type) { where.push('r.type=?'); params.push(q.type); }
    const rows = app.db.prepare(
      `SELECT r.*, a.name AS asset_name, a.category
         FROM asset_records r JOIN assets a ON a.id=r.asset_id
        WHERE ${where.join(' AND ')}
        ORDER BY r.date DESC, r.id DESC`
    ).all(...params);
    const total = rows.reduce((s, r) => s + (r.cost_cents || 0), 0);
    return { records: rows, total_cents: total };
  });

  // 资产列表（archived=1 查看已归档）
  app.get('/api/assets', async (req) => {
    const q = req.query || {};
    const where = [q.archived === '1' ? 'archived=1' : 'archived=0'];
    const params = [];
    if (q.category) { where.push('category=?'); params.push(q.category); }
    if (q.q) { where.push('(name LIKE ? OR location LIKE ?)'); params.push(`%${q.q}%`, `%${q.q}%`); }
    const rows = app.db.prepare(`SELECT * FROM assets WHERE ${where.join(' AND ')} ORDER BY category, name`).all(...params);
    return { assets: rows };
  });

  app.post('/api/assets', async (req, reply) => {
    const b = req.body || {};
    const name = str(b.name, 100);
    if (!name) return reply.code(400).send({ error: '资产名称不能为空' });
    const now = d.nowStr();
    const r = app.db.prepare(
      `INSERT INTO assets(name,category,location,buy_date,price_cents,warranty_until,mileage_km,note,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?)`
    ).run(
      name,
      CATEGORIES.includes(b.category) ? b.category : '设备',
      str(b.location, 100) ?? null,
      cleanDate(b.buy_date) ?? null,
      int(b.price_cents) ?? null,
      cleanDate(b.warranty_until) ?? null,
      int(b.mileage_km) ?? null,
      str(b.note, 2000) ?? null,
      now, now
    );
    return { ok: true, id: Number(r.lastInsertRowid) };
  });

  // 资产详情：基本信息 + 记录 + 提醒 + 票据
  app.get('/api/assets/:id', async (req, reply) => {
    const a = assetOr404(app, reply, req.params.id);
    if (!a) return;
    const db = app.db;
    return {
      asset: a,
      records: db.prepare(`SELECT * FROM asset_records WHERE asset_id=? ORDER BY date DESC, id DESC`).all(a.id),
      reminders: db.prepare(`SELECT * FROM asset_reminders WHERE asset_id=? ORDER BY active DESC, id`).all(a.id),
      files: db.prepare(`SELECT id,file_name,file_size,file_type,category,uploaded_at FROM asset_files WHERE asset_id=? ORDER BY uploaded_at DESC`).all(a.id),
    };
  });

  app.put('/api/assets/:id', async (req, reply) => {
    const a = assetOr404(app, reply, req.params.id);
    if (!a) return;
    const b = req.body || {};
    const name = b.name !== undefined ? str(b.name, 100) : a.name;
    if (!name) return reply.code(400).send({ error: '资产名称不能为空' });
    app.db.prepare(
      `UPDATE assets SET name=?, category=?, location=?, buy_date=?, price_cents=?,
        warranty_until=?, mileage_km=?, note=?, archived=?, updated_at=? WHERE id=?`
    ).run(
      name,
      b.category !== undefined ? (CATEGORIES.includes(b.category) ? b.category : a.category) : a.category,
      b.location !== undefined ? str(b.location, 100) : a.location,
      b.buy_date !== undefined ? cleanDate(b.buy_date) : a.buy_date,
      b.price_cents !== undefined ? int(b.price_cents) : a.price_cents,
      b.warranty_until !== undefined ? cleanDate(b.warranty_until) : a.warranty_until,
      b.mileage_km !== undefined ? int(b.mileage_km) : a.mileage_km,
      b.note !== undefined ? str(b.note, 2000) : a.note,
      b.archived !== undefined ? (b.archived ? 1 : 0) : a.archived,
      d.nowStr(), a.id
    );
    // 资产名或地址变化时，同步相关日程标题
    const rms = app.db.prepare(`SELECT id FROM asset_reminders WHERE asset_id=?`).all(a.id);
    for (const rm of rms) family.syncAssetReminderTodo(app.db, rm.id);
    return { ok: true };
  });

  app.delete('/api/assets/:id', async (req, reply) => {
    const a = assetOr404(app, reply, req.params.id);
    if (!a) return;
    const db = app.db;
    const rmIds = db.prepare(`SELECT id FROM asset_reminders WHERE asset_id=?`).all(a.id).map((r) => r.id);
    const files = db.prepare(`SELECT stored_path FROM asset_files WHERE asset_id=?`).all(a.id);
    db.prepare(`DELETE FROM assets WHERE id=?`).run(a.id);
    family.dropFamilyTodos(db, 'asset', rmIds);
    for (const f of files) { try { filesLib.deleteFile(f.stored_path); } catch { /* 文件已丢失忽略 */ } }
    return { ok: true };
  });

  // ---- 保养/维修记录 ----
  app.post('/api/assets/:id/records', async (req, reply) => {
    const a = assetOr404(app, reply, req.params.id);
    if (!a) return;
    const b = req.body || {};
    const date = cleanDate(b.date) || d.today();
    const r = app.db.prepare(
      `INSERT INTO asset_records(asset_id,date,type,cost_cents,vendor,mileage_km,note,created_at)
       VALUES(?,?,?,?,?,?,?,?)`
    ).run(
      a.id, date,
      RECORD_TYPES.includes(b.type) ? b.type : '保养',
      int(b.cost_cents), str(b.vendor, 100) ?? null, int(b.mileage_km), str(b.note, 2000) ?? null,
      d.nowStr()
    );
    // 车辆里程只增不减
    const km = int(b.mileage_km);
    if (km != null && (a.mileage_km == null || km > a.mileage_km)) {
      app.db.prepare(`UPDATE assets SET mileage_km=?, updated_at=? WHERE id=?`).run(km, d.nowStr(), a.id);
    }
    // 记录关联到某条保养提醒时，按里程的提醒自动顺延
    const rmId = int(b.reminder_id);
    if (rmId) {
      const rm = app.db.prepare(`SELECT * FROM asset_reminders WHERE id=? AND asset_id=?`).get(rmId, a.id);
      if (rm && rm.mode === 'mileage' && rm.interval_km) {
        const baseKm = km != null ? km : a.mileage_km;
        if (baseKm != null) {
          app.db.prepare(`UPDATE asset_reminders SET next_mileage=? WHERE id=?`).run(baseKm + rm.interval_km, rm.id);
        }
      }
    }
    return { ok: true, id: Number(r.lastInsertRowid) };
  });

  app.put('/api/assets/records/:id', async (req, reply) => {
    const rec = app.db.prepare(`SELECT * FROM asset_records WHERE id=?`).get(Number(req.params.id));
    if (!rec) return reply.code(404).send({ error: '记录不存在' });
    const b = req.body || {};
    app.db.prepare(
      `UPDATE asset_records SET date=?, type=?, cost_cents=?, vendor=?, mileage_km=?, note=? WHERE id=?`
    ).run(
      b.date !== undefined ? (cleanDate(b.date) || rec.date) : rec.date,
      b.type !== undefined ? (RECORD_TYPES.includes(b.type) ? b.type : rec.type) : rec.type,
      b.cost_cents !== undefined ? int(b.cost_cents) : rec.cost_cents,
      b.vendor !== undefined ? str(b.vendor, 100) : rec.vendor,
      b.mileage_km !== undefined ? int(b.mileage_km) : rec.mileage_km,
      b.note !== undefined ? str(b.note, 2000) : rec.note,
      rec.id
    );
    syncAssetMileage(app.db, rec.asset_id);
    return { ok: true };
  });

  app.delete('/api/assets/records/:id', async (req, reply) => {
    const rec = app.db.prepare(`SELECT * FROM asset_records WHERE id=?`).get(Number(req.params.id));
    if (!rec) return reply.code(404).send({ error: '记录不存在' });
    app.db.prepare(`DELETE FROM asset_records WHERE id=?`).run(rec.id);
    syncAssetMileage(app.db, rec.asset_id);
    return { ok: true };
  });

  // ---- 保养提醒 ----
  app.post('/api/assets/:id/reminders', async (req, reply) => {
    const a = assetOr404(app, reply, req.params.id);
    if (!a) return;
    const b = req.body || {};
    const title = str(b.title, 100);
    if (!title) return reply.code(400).send({ error: '提醒名称不能为空' });
    const mode = b.mode === 'mileage' ? 'mileage' : 'date';
    const r = app.db.prepare(
      `INSERT INTO asset_reminders(asset_id,title,mode,next_date,interval_days,next_mileage,interval_km,active,note,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?)`
    ).run(
      a.id, title, mode,
      mode === 'date' ? (cleanDate(b.next_date) ?? null) : null,
      mode === 'date' ? int(b.interval_days) : null,
      mode === 'mileage' ? int(b.next_mileage) : null,
      mode === 'mileage' ? int(b.interval_km) : null,
      b.active === 0 ? 0 : 1,
      str(b.note, 1000) ?? null,
      d.nowStr()
    );
    family.syncAssetReminderTodo(app.db, Number(r.lastInsertRowid));
    return { ok: true, id: Number(r.lastInsertRowid) };
  });

  app.put('/api/assets/reminders/:id', async (req, reply) => {
    const rm = app.db.prepare(`SELECT * FROM asset_reminders WHERE id=?`).get(Number(req.params.id));
    if (!rm) return reply.code(404).send({ error: '提醒不存在' });
    const b = req.body || {};
    const mode = b.mode === 'mileage' ? 'mileage' : b.mode === 'date' ? 'date' : rm.mode;
    app.db.prepare(
      `UPDATE asset_reminders SET title=?, mode=?, next_date=?, interval_days=?,
        next_mileage=?, interval_km=?, active=?, note=? WHERE id=?`
    ).run(
      b.title !== undefined ? (str(b.title, 100) || rm.title) : rm.title,
      mode,
      mode === 'date' ? (b.next_date !== undefined ? cleanDate(b.next_date) : rm.next_date) : null,
      mode === 'date' ? (b.interval_days !== undefined ? int(b.interval_days) : rm.interval_days) : null,
      mode === 'mileage' ? (b.next_mileage !== undefined ? int(b.next_mileage) : rm.next_mileage) : null,
      mode === 'mileage' ? (b.interval_km !== undefined ? int(b.interval_km) : rm.interval_km) : null,
      b.active !== undefined ? (b.active ? 1 : 0) : rm.active,
      b.note !== undefined ? str(b.note, 1000) : rm.note,
      rm.id
    );
    family.syncAssetReminderTodo(app.db, rm.id);
    return { ok: true };
  });

  app.delete('/api/assets/reminders/:id', async (req, reply) => {
    const rm = app.db.prepare(`SELECT * FROM asset_reminders WHERE id=?`).get(Number(req.params.id));
    if (!rm) return reply.code(404).send({ error: '提醒不存在' });
    app.db.prepare(`DELETE FROM asset_reminders WHERE id=?`).run(rm.id);
    family.dropFamilyTodos(app.db, 'asset', [rm.id]);
    return { ok: true };
  });

  // ---- 票据 / 说明书 ----
  app.post('/api/assets/:id/files', async (req, reply) => {
    const a = assetOr404(app, reply, req.params.id);
    if (!a) return;
    const chk = filesLib.checkRoot();
    if (!chk.ok) return reply.code(503).send({ error: '附件目录不可用：' + chk.reason });
    const results = [];
    for await (const part of req.parts()) {
      if (part.type !== 'file') continue;
      const v = filesLib.validateUpload({ filename: part.filename });
      if (!v.ok) { part.file.resume(); results.push({ error: v.reason }); continue; }
      const fileId = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const rel = filesLib.relativePath(`homes/${a.id}`, d.today(), fileId, part.filename);
      const abs = filesLib.absolute(rel);
      const size = await filesLib.streamToFile(part.file, abs);
      if (size > filesLib.MAX_SIZE) {
        fs.unlinkSync(abs);
        results.push({ error: '附件过大' });
        continue;
      }
      const r = app.db.prepare(
        `INSERT INTO asset_files(asset_id,file_name,stored_path,file_size,file_type,category,uploaded_at)
         VALUES(?,?,?,?,?,?,?)`
      ).run(a.id, part.filename, rel, size, v.ext.slice(1), '票据', d.nowStr());
      results.push({ id: Number(r.lastInsertRowid), file_name: part.filename, file_size: size });
    }
    return { results };
  });

  app.get('/api/assets/files/:id/raw', async (req, reply) => {
    const f = app.db.prepare(`SELECT * FROM asset_files WHERE id=?`).get(Number(req.params.id));
    if (!f) return reply.code(404).send({ error: '文件不存在' });
    const abs = filesLib.absolute(f.stored_path);
    if (!fs.existsSync(abs)) return reply.code(404).send({ error: '文件已丢失' });
    const ct = filesLib.contentTypeOf(f.file_name);
    const canInline = /^(image\/|application\/pdf|text\/plain)/.test(ct);
    const disposition = (req.query.download === '1' || !canInline) ? 'attachment' : 'inline';
    reply.type(ct).header('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(f.file_name)}`);
    return reply.send(fs.createReadStream(abs));
  });

  app.delete('/api/assets/files/:id', async (req, reply) => {
    const f = app.db.prepare(`SELECT * FROM asset_files WHERE id=?`).get(Number(req.params.id));
    if (!f) return reply.code(404).send({ error: '文件不存在' });
    try { filesLib.deleteFile(f.stored_path); } catch { /* 文件已丢失忽略 */ }
    app.db.prepare(`DELETE FROM asset_files WHERE id=?`).run(f.id);
    return { ok: true };
  });

  // ---------- 保质期跟踪 ----------
  app.get('/api/expiry', async (req) => {
    const q = req.query || {};
    const where = [];
    const params = [];
    if (q.category) { where.push('category=?'); params.push(q.category); }
    if (q.days) { where.push('expire_date <= ?'); params.push(d.addDays(d.today(), Number(q.days) || 0)); }
    const rows = app.db.prepare(
      `SELECT * FROM asset_expiry ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY expire_date, id`
    ).all(...params);
    return { today: d.today(), items: rows };
  });

  app.post('/api/expiry', async (req, reply) => {
    const b = req.body || {};
    const name = str(b.name, 60);
    const expire = cleanDate(b.expire_date);
    if (!name) return reply.code(400).send({ error: '名称不能为空' });
    if (!expire) return reply.code(400).send({ error: '请填写正确的保质期日期' });
    const r = app.db.prepare(
      `INSERT INTO asset_expiry(name,category,quantity,expire_date,location,note,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?)`
    ).run(name, str(b.category, 20) || '食品', str(b.quantity, 40), expire, str(b.location, 60), str(b.note, 500), d.nowStr(), d.nowStr());
    return { id: Number(r.lastInsertRowid) };
  });

  app.put('/api/expiry/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const cur = app.db.prepare(`SELECT * FROM asset_expiry WHERE id=?`).get(id);
    if (!cur) return reply.code(404).send({ error: '记录不存在' });
    const b = req.body || {};
    const name = b.name === undefined ? cur.name : str(b.name, 60);
    const expire = b.expire_date === undefined ? cur.expire_date : cleanDate(b.expire_date);
    if (!name) return reply.code(400).send({ error: '名称不能为空' });
    if (!expire) return reply.code(400).send({ error: '请填写正确的保质期日期' });
    app.db.prepare(
      `UPDATE asset_expiry SET name=?,category=?,quantity=?,expire_date=?,location=?,note=?,updated_at=? WHERE id=?`
    ).run(
      name,
      b.category === undefined ? cur.category : (str(b.category, 20) || '食品'),
      b.quantity === undefined ? cur.quantity : str(b.quantity, 40),
      expire,
      b.location === undefined ? cur.location : str(b.location, 60),
      b.note === undefined ? cur.note : str(b.note, 500),
      d.nowStr(), id
    );
    return { ok: true };
  });

  app.delete('/api/expiry/:id', async (req) => {
    app.db.prepare(`DELETE FROM asset_expiry WHERE id=?`).run(Number(req.params.id));
    return { ok: true };
  });

  // ---------- 服务商 ----------
  app.get('/api/providers', async () => {
    const rows = app.db.prepare(`SELECT * FROM asset_providers ORDER BY type, name`).all();
    return { providers: rows };
  });

  app.post('/api/providers', async (req, reply) => {
    const b = req.body || {};
    const name = str(b.name, 60);
    if (!name) return reply.code(400).send({ error: '名称不能为空' });
    const r = app.db.prepare(
      `INSERT INTO asset_providers(name,type,phone,address,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`
    ).run(name, str(b.type, 20) || '维修', str(b.phone, 40), str(b.address, 120), str(b.note, 500), d.nowStr(), d.nowStr());
    return { id: Number(r.lastInsertRowid) };
  });

  app.put('/api/providers/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const cur = app.db.prepare(`SELECT * FROM asset_providers WHERE id=?`).get(id);
    if (!cur) return reply.code(404).send({ error: '服务商不存在' });
    const b = req.body || {};
    const name = b.name === undefined ? cur.name : str(b.name, 60);
    if (!name) return reply.code(400).send({ error: '名称不能为空' });
    app.db.prepare(
      `UPDATE asset_providers SET name=?,type=?,phone=?,address=?,note=?,updated_at=? WHERE id=?`
    ).run(
      name,
      b.type === undefined ? cur.type : (str(b.type, 20) || '维修'),
      b.phone === undefined ? cur.phone : str(b.phone, 40),
      b.address === undefined ? cur.address : str(b.address, 120),
      b.note === undefined ? cur.note : str(b.note, 500),
      d.nowStr(), id
    );
    return { ok: true };
  });

  app.delete('/api/providers/:id', async (req) => {
    app.db.prepare(`DELETE FROM asset_providers WHERE id=?`).run(Number(req.params.id));
    return { ok: true };
  });
};

module.exports = { routes };
