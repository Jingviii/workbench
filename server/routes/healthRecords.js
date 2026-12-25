'use strict';

// 家庭·健康记录：成员 / 就诊 / 用药 / 疫苗 / 保险
// 就诊的复诊日期、疫苗的下次接种日期会同步为日程事项（source_type = visit / vaccine）

const d = require('../lib/date.js');
const family = require('../lib/family.js');

const KINDS = {
  visits: {
    table: 'health_visits',
    fields: {
      date: 'date', hospital: 'str', department: 'str', doctor: 'str',
      diagnosis: 'str', cost_cents: 'int', next_date: 'date', note: 'text',
    },
    required: ['date'],
    todo: 'visit',
  },
  meds: {
    table: 'health_meds',
    fields: {
      name: 'str', dose: 'str', frequency: 'str', start_date: 'date',
      end_date: 'date', active: 'bool', note: 'text',
    },
    required: ['name'],
  },
  vaccines: {
    table: 'health_vaccines',
    fields: { name: 'str', date: 'date', dose_no: 'str', next_date: 'date', note: 'text' },
    required: ['name'],
    todo: 'vaccine',
  },
  insurance: {
    table: 'health_insurance',
    fields: {
      type: 'str', provider: 'str', policy_no: 'str', start_date: 'date',
      end_date: 'date', amount_cents: 'int', note: 'text',
    },
    required: [],
  },
  conditions: {
    table: 'health_conditions',
    fields: {
      name: 'str', status: 'str', diagnosed_date: 'date', resolved_date: 'date',
      provider_id: 'int', notes: 'text',
    },
    required: ['name'],
    updatedAt: true,
  },
  allergies: {
    table: 'health_allergies',
    fields: { substance: 'str', reaction: 'str', severity: 'str', notes: 'text' },
    required: ['substance'],
    updatedAt: true,
  },
  observations: {
    table: 'health_observations',
    fields: {
      date: 'date', time: 'str', type: 'str', severity: 'int',
      duration_minutes: 'int', tags: 'str', notes: 'text',
    },
    required: ['date', 'type'],
    updatedAt: true,
  },
};

function norm(type, v) {
  if (type === 'str') {
    if (v === undefined) return undefined;
    if (v === null) return null;
    const s = String(v).trim();
    return s ? s.slice(0, 200) : null;
  }
  if (type === 'text') {
    if (v === undefined) return undefined;
    if (v === null) return null;
    const s = String(v).trim();
    return s ? s.slice(0, 4000) : null;
  }
  if (type === 'int') {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n) : null;
  }
  if (type === 'date') {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    const s = String(v).slice(0, 10);
    return d.isValidDate(s) ? s : null;
  }
  if (type === 'bool') {
    if (v === undefined) return undefined;
    return v ? 1 : 0;
  }
  return v;
}

function valuesOf(kind, body, existing) {
  const out = {};
  for (const [f, t] of Object.entries(KINDS[kind].fields)) {
    if (body[f] === undefined) {
      out[f] = existing ? existing[f] : null;
    } else {
      out[f] = norm(t, body[f]);
    }
  }
  return out;
}

// 生日：公历走正常日期校验；农历存 'YYYY-MM-DD'（MM-DD 是农历月日），
// 会出现 02-30 这类公历不存在的日期，所以只校验月 1~12、日 1~30。
function normBirthday(v, isLunar) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const s = String(v).slice(0, 10);
  if (!isLunar) return d.isValidDate(s) ? s : null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const mo = Number(m[2]);
  const dd = Number(m[3]);
  if (!(mo >= 1 && mo <= 12) || !(dd >= 1 && dd <= 30)) return null;
  return s;
}

function personOr404(app, reply, id) {
  const p = app.db.prepare(`SELECT * FROM health_people WHERE id=?`).get(Number(id));
  if (!p) { reply.code(404).send({ error: '成员不存在' }); return null; }
  return p;
}

const routes = async (app) => {
  // 成员列表：家人和宠物放在一起（宠物 kind='pet'，只记就诊 / 疫苗）
  app.get('/api/health-people', async () => {
    const db = app.db;
    const people = db.prepare(`SELECT * FROM health_people ORDER BY kind, id`).all();
    const today = d.today();
    return {
      today,
      people: people.map((p) => {
        const isPet = p.kind === 'pet';
        const visits = db.prepare(`SELECT COUNT(*) c FROM health_visits WHERE person_id=?`).get(p.id).c;
        const vaccines = db.prepare(`SELECT COUNT(*) c FROM health_vaccines WHERE person_id=?`).get(p.id).c;
        const activeMeds = isPet ? 0 : db.prepare(`SELECT COUNT(*) c FROM health_meds WHERE person_id=? AND active=1`).get(p.id).c;
        const nextVisit = db.prepare(
          `SELECT next_date, hospital FROM health_visits WHERE person_id=? AND next_date IS NOT NULL AND next_date>=? ORDER BY next_date, id LIMIT 1`
        ).get(p.id, today);
        const nextVac = db.prepare(
          `SELECT next_date, name FROM health_vaccines WHERE person_id=? AND next_date IS NOT NULL AND next_date>=? ORDER BY next_date, id LIMIT 1`
        ).get(p.id, today);
        const nextPremium = isPet ? null : db.prepare(
          `SELECT next_date, name FROM insurance_premiums WHERE person_id=? AND active=1 AND next_date IS NOT NULL ORDER BY next_date, id LIMIT 1`
        ).get(p.id);
        const ups = [];
        if (nextVisit) ups.push({ date: nextVisit.next_date, label: `复诊 · ${nextVisit.hospital || '医院'}` });
        if (nextVac) ups.push({ date: nextVac.next_date, label: `接种 · ${nextVac.name}` });
        if (nextPremium) ups.push({ date: nextPremium.next_date, label: `缴费 · ${nextPremium.name || '保费'}` });
        ups.sort((a, b) => a.date.localeCompare(b.date));
        return {
          ...p, visit_count: visits, vaccine_count: vaccines,
          active_meds: activeMeds, next_date: ups[0] ? ups[0].date : null,
          next_label: ups[0] ? ups[0].label : null,
        };
      }),
    };
  });

  app.post('/api/health-people', async (req, reply) => {
    const b = req.body || {};
    const name = norm('str', b.name);
    if (!name) return reply.code(400).send({ error: '姓名不能为空' });
    const kind = b.kind === 'pet' ? 'pet' : 'human';
    const btype = b.birthday_type === 'lunar' ? 'lunar' : 'solar';
    const now = d.nowStr();
    const r = app.db.prepare(
      `INSERT INTO health_people(name,kind,relation,birthday,birthday_type,sex,blood_type,allergies,chronic,provider_id,note,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      name, kind, norm('str', b.relation), normBirthday(b.birthday, btype === 'lunar'),
      btype, norm('str', b.sex),
      norm('str', b.blood_type), norm('text', b.allergies), norm('text', b.chronic),
      norm('int', b.provider_id), norm('text', b.note), now, now
    );
    return { ok: true, id: Number(r.lastInsertRowid) };
  });

  app.get('/api/health-people/:id', async (req, reply) => {
    const p = personOr404(app, reply, req.params.id);
    if (!p) return;
    const db = app.db;
    return {
      person: p,
      visits: db.prepare(`SELECT * FROM health_visits WHERE person_id=? ORDER BY date DESC, id DESC`).all(p.id),
      meds: db.prepare(`SELECT * FROM health_meds WHERE person_id=? ORDER BY active DESC, start_date DESC, id DESC`).all(p.id),
      vaccines: db.prepare(`SELECT * FROM health_vaccines WHERE person_id=? ORDER BY date DESC, id DESC`).all(p.id),
      insurance: db.prepare(`SELECT * FROM health_insurance WHERE person_id=? ORDER BY end_date, id`).all(p.id),
      premiums: db.prepare(`SELECT * FROM insurance_premiums WHERE person_id=? ORDER BY active DESC, next_date, id`).all(p.id),
      conditions: db.prepare(`SELECT * FROM health_conditions WHERE person_id=? ORDER BY status, id`).all(p.id),
      allergies: db.prepare(`SELECT * FROM health_allergies WHERE person_id=? ORDER BY id`).all(p.id),
      observations: db.prepare(`SELECT * FROM health_observations WHERE person_id=? ORDER BY date DESC, time DESC, id DESC`).all(p.id),
      payments: db.prepare(
        `SELECT pay.*, pr.name AS premium_name
           FROM insurance_payments pay JOIN insurance_premiums pr ON pr.id=pay.premium_id
          WHERE pay.person_id=? ORDER BY pay.pay_date DESC, pay.id DESC`
      ).all(p.id),
    };
  });

  app.put('/api/health-people/:id', async (req, reply) => {
    const p = personOr404(app, reply, req.params.id);
    if (!p) return;
    const b = req.body || {};
    const name = b.name !== undefined ? norm('str', b.name) : p.name;
    if (!name) return reply.code(400).send({ error: '姓名不能为空' });
    const btype = b.birthday_type !== undefined
      ? (b.birthday_type === 'lunar' ? 'lunar' : 'solar')
      : p.birthday_type;
    // 公历/农历互相切换时，旧日期格式可能不再合法（如农历 02-30），按新类型重新校验
    const birthday = b.birthday !== undefined
      ? normBirthday(b.birthday, btype === 'lunar')
      : normBirthday(p.birthday, btype === 'lunar');
    const kind = b.kind !== undefined ? (b.kind === 'pet' ? 'pet' : 'human') : p.kind;
    app.db.prepare(
      `UPDATE health_people SET name=?, kind=?, relation=?, birthday=?, birthday_type=?, sex=?, blood_type=?,
        allergies=?, chronic=?, provider_id=?, note=?, updated_at=? WHERE id=?`
    ).run(
      name,
      kind,
      b.relation !== undefined ? norm('str', b.relation) : p.relation,
      birthday,
      btype,
      b.sex !== undefined ? norm('str', b.sex) : p.sex,
      b.blood_type !== undefined ? norm('str', b.blood_type) : p.blood_type,
      b.allergies !== undefined ? norm('text', b.allergies) : p.allergies,
      b.chronic !== undefined ? norm('text', b.chronic) : p.chronic,
      b.provider_id !== undefined ? norm('int', b.provider_id) : p.provider_id,
      b.note !== undefined ? norm('text', b.note) : p.note,
      d.nowStr(), p.id
    );
    const vac = app.db.prepare(`SELECT id FROM health_vaccines WHERE person_id=?`).all(p.id);
    const vis = app.db.prepare(`SELECT id FROM health_visits WHERE person_id=?`).all(p.id);
    const prems = app.db.prepare(`SELECT id FROM insurance_premiums WHERE person_id=?`).all(p.id);
    for (const v of vac) family.syncHealthTodo(app.db, 'vaccine', v.id);
    for (const v of vis) family.syncHealthTodo(app.db, 'visit', v.id);
    for (const v of prems) family.syncInsurancePremiumTodo(app.db, v.id);
    return { ok: true };
  });

  app.delete('/api/health-people/:id', async (req, reply) => {
    const p = personOr404(app, reply, req.params.id);
    if (!p) return;
    const db = app.db;
    const vacIds = db.prepare(`SELECT id FROM health_vaccines WHERE person_id=?`).all(p.id).map((r) => r.id);
    const visIds = db.prepare(`SELECT id FROM health_visits WHERE person_id=?`).all(p.id).map((r) => r.id);
    const premIds = db.prepare(`SELECT id FROM insurance_premiums WHERE person_id=?`).all(p.id).map((r) => r.id);
    db.prepare(`DELETE FROM health_people WHERE id=?`).run(p.id);
    family.dropFamilyTodos(db, 'vaccine', vacIds);
    family.dropFamilyTodos(db, 'visit', visIds);
    family.dropFamilyTodos(db, 'insurance_premium', premIds);
    return { ok: true };
  });

  // 子记录统一入口：visits / meds / vaccines / insurance
  app.post('/api/health-people/:id/:kind', async (req, reply) => {
    const kind = req.params.kind;
    if (!KINDS[kind]) return reply.code(404).send({ error: '未知记录类型' });
    const p = personOr404(app, reply, req.params.id);
    if (!p) return;
    const b = req.body || {};
    for (const f of KINDS[kind].required) {
      if (!norm(KINDS[kind].fields[f], b[f])) return reply.code(400).send({ error: '缺少必填项：' + f });
    }
    const vals = valuesOf(kind, b, null);
    // 用药默认「在服用」，避免前端不传 active 时撞 NOT NULL 约束
    if (kind === 'meds' && vals.active == null) vals.active = 1;
    if (kind === 'conditions' && vals.status == null) vals.status = 'ACTIVE';
    if (kind === 'allergies' && vals.severity == null) vals.severity = 'MODERATE';
    const cols = Object.keys(vals);
    const args = cols.map((c) => vals[c]);
    cols.push('created_at');
    args.push(d.nowStr());
    if (KINDS[kind].updatedAt) { cols.push('updated_at'); args.push(d.nowStr()); }
    const marks = cols.map(() => '?').join(',');
    const r = app.db.prepare(
      `INSERT INTO ${KINDS[kind].table}(person_id,${cols.join(',')})
       VALUES(?,${marks})`
    ).run(p.id, ...args);
    const newId = Number(r.lastInsertRowid);
    if (KINDS[kind].todo) family.syncHealthTodo(app.db, KINDS[kind].todo, newId);
    return { ok: true, id: newId };
  });

  app.put('/api/health/:kind/:id', async (req, reply) => {
    const kind = req.params.kind;
    if (!KINDS[kind]) return reply.code(404).send({ error: '未知记录类型' });
    const row = app.db.prepare(`SELECT * FROM ${KINDS[kind].table} WHERE id=?`).get(Number(req.params.id));
    if (!row) return reply.code(404).send({ error: '记录不存在' });
    const vals = valuesOf(kind, req.body || {}, row);
    const cols = Object.keys(vals);
    const args = cols.map((c) => vals[c]);
    if (KINDS[kind].updatedAt) { cols.push('updated_at'); args.push(d.nowStr()); }
    app.db.prepare(
      `UPDATE ${KINDS[kind].table} SET ${cols.map((c) => `${c}=?`).join(',')} WHERE id=?`
    ).run(...args, row.id);
    if (KINDS[kind].todo) family.syncHealthTodo(app.db, KINDS[kind].todo, row.id);
    return { ok: true };
  });

  app.delete('/api/health/:kind/:id', async (req, reply) => {
    const kind = req.params.kind;
    if (!KINDS[kind]) return reply.code(404).send({ error: '未知记录类型' });
    const row = app.db.prepare(`SELECT * FROM ${KINDS[kind].table} WHERE id=?`).get(Number(req.params.id));
    if (!row) return reply.code(404).send({ error: '记录不存在' });
    app.db.prepare(`DELETE FROM ${KINDS[kind].table} WHERE id=?`).run(row.id);
    if (KINDS[kind].todo) family.dropFamilyTodos(app.db, KINDS[kind].todo, [row.id]);
    return { ok: true };
  });

  // ---------- 保险定期缴费 ----------
  // 长期保险（年缴/月缴）单独建提醒，到期写入日程；记一次缴费会顺延并留下流水
  app.post('/api/insurance-premiums', async (req, reply) => {
    const b = req.body || {};
    const p = personOr404(app, reply, b.person_id);
    if (!p) return;
    const name = norm('str', b.name);
    const next = norm('date', b.next_date);
    if (!name) return reply.code(400).send({ error: '缴费项目不能为空' });
    if (!next) return reply.code(400).send({ error: '下次缴费日期不正确' });
    const interval = Number(b.interval_days) > 0 ? Math.round(Number(b.interval_days)) : 365;
    const now = d.nowStr();
    const r = app.db.prepare(
      `INSERT INTO insurance_premiums(person_id,insurance_id,name,amount_cents,interval_days,next_date,active,note,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?)`
    ).run(
      p.id,
      b.insurance_id ? Number(b.insurance_id) : null,
      name,
      norm('int', b.amount_cents),
      interval,
      next,
      b.active === false || b.active === 0 ? 0 : 1,
      norm('text', b.note),
      now, now
    );
    const id = Number(r.lastInsertRowid);
    family.syncInsurancePremiumTodo(app.db, id);
    return { ok: true, id };
  });

  app.put('/api/insurance-premiums/:id', async (req, reply) => {
    const row = app.db.prepare(`SELECT * FROM insurance_premiums WHERE id=?`).get(Number(req.params.id));
    if (!row) return reply.code(404).send({ error: '缴费提醒不存在' });
    const b = req.body || {};
    const name = b.name !== undefined ? norm('str', b.name) : row.name;
    if (!name) return reply.code(400).send({ error: '缴费项目不能为空' });
    const next = b.next_date !== undefined ? norm('date', b.next_date) : row.next_date;
    if (!next) return reply.code(400).send({ error: '下次缴费日期不正确' });
    app.db.prepare(
      `UPDATE insurance_premiums SET insurance_id=?, name=?, amount_cents=?, interval_days=?,
        next_date=?, active=?, note=?, updated_at=? WHERE id=?`
    ).run(
      b.insurance_id !== undefined ? (b.insurance_id ? Number(b.insurance_id) : null) : row.insurance_id,
      name,
      b.amount_cents !== undefined ? norm('int', b.amount_cents) : row.amount_cents,
      b.interval_days !== undefined && Number(b.interval_days) > 0 ? Math.round(Number(b.interval_days)) : row.interval_days,
      next,
      b.active !== undefined ? (b.active ? 1 : 0) : row.active,
      b.note !== undefined ? norm('text', b.note) : row.note,
      d.nowStr(), row.id
    );
    family.syncInsurancePremiumTodo(app.db, row.id);
    return { ok: true };
  });

  app.delete('/api/insurance-premiums/:id', async (req, reply) => {
    const row = app.db.prepare(`SELECT id FROM insurance_premiums WHERE id=?`).get(Number(req.params.id));
    if (!row) return reply.code(404).send({ error: '缴费提醒不存在' });
    app.db.prepare(`DELETE FROM insurance_premiums WHERE id=?`).run(row.id);
    family.dropFamilyTodos(app.db, 'insurance_premium', [row.id]);
    return { ok: true };
  });

  // 记一次缴费：写流水 + 顺延下次日期
  app.post('/api/insurance-premiums/:id/pay', async (req, reply) => {
    const row = app.db.prepare(`SELECT * FROM insurance_premiums WHERE id=?`).get(Number(req.params.id));
    if (!row) return reply.code(404).send({ error: '缴费提醒不存在' });
    const b = req.body || {};
    const payDate = norm('date', b.pay_date) || d.today();
    const amount = b.amount_cents !== undefined ? norm('int', b.amount_cents) : row.amount_cents;
    app.db.prepare(
      `INSERT INTO insurance_payments(premium_id,person_id,pay_date,amount_cents,note,created_at)
       VALUES(?,?,?,?,?,?)`
    ).run(row.id, row.person_id, payDate, amount, norm('text', b.note), d.nowStr());
    const next = family.advanceInsurancePremium(app.db, row.id);
    return { ok: true, next_date: next };
  });

  app.delete('/api/insurance-payments/:id', async (req, reply) => {
    const row = app.db.prepare(`SELECT id FROM insurance_payments WHERE id=?`).get(Number(req.params.id));
    if (!row) return reply.code(404).send({ error: '缴费记录不存在' });
    app.db.prepare(`DELETE FROM insurance_payments WHERE id=?`).run(row.id);
    return { ok: true };
  });
};

module.exports = { routes };

