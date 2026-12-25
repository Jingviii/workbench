'use strict';

// 健身计划（生活模块）：项目 + 每周安排 + 每日打卡；身体数据记录（BMI 自动测算）
// - fitness_plans      健身计划项（含 weekdays 周安排 / start_date）
// - fitness_checkins   每日打卡
// - body_records       身体数据（身高/体重/体脂），BMI = 体重kg ÷ (身高m)²

const d = require('../lib/date.js');

const COLORS = ['green', 'red', 'blue', 'orange', 'purple', 'gray'];
const REPEAT_TYPES = ['daily', 'weekly', 'interval', 'once'];
// 身体数据全字段（含 BMI 推导字段）
const BODY_FIELDS = {
  height_cm: 'REAL', weight_kg: 'REAL', body_fat: 'REAL',
  muscle_kg: 'REAL', muscle_rate: 'REAL', water: 'REAL', protein_rate: 'REAL', bone_rate: 'REAL',
  skeletal_muscle_kg: 'REAL', visceral_fat: 'REAL', bmr: 'REAL', waist_hip: 'REAL', body_age: 'REAL', lean_weight: 'REAL',
};
function clampInt(v, min, max) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function bmiOf(weightKg, heightCm) {
  const w = Number(weightKg), h = Number(heightCm);
  if (!w || !h || w <= 0 || h <= 0) return null;
  const m = h / 100;
  return Math.round((w / (m * m)) * 10) / 10;
}
function todayCheckin(db, planId, dateStr) {
  return db.prepare(`SELECT id FROM fitness_checkins WHERE plan_id=? AND checkin_date=?`).get(planId, dateStr);
}
function totalOf(db, planId) {
  return db.prepare(`SELECT COUNT(*) c FROM fitness_checkins WHERE plan_id=?`).get(planId).c;
}
function streakOf(db, planId, todayStr) {
  const rows = db.prepare(`SELECT checkin_date FROM fitness_checkins WHERE plan_id=? ORDER BY checkin_date`).all(planId);
  const set = new Set(rows.map((r) => r.checkin_date));
  const start = set.has(todayStr) ? todayStr : d.addDays(todayStr, -1);
  let n = 0, cur = start;
  while (set.has(cur)) { n++; cur = d.addDays(cur, -1); }
  return n;
}
function mondayOf(todayStr) {
  const t = d.parseDate(todayStr);
  const dow = new Date(t).getUTCDay();
  const diff = dow === 0 ? 6 : dow - 1;
  return d.toDateStr(t - diff * d.DAY_MS);
}
function decorate(db, p, todayStr) {
  const ck = todayCheckin(db, p.id, todayStr);
  return { ...p, today_done: Boolean(ck), today_checkin_id: ck ? ck.id : null, streak: streakOf(db, p.id, todayStr), total: totalOf(db, p.id) };
}

const routes = async (app) => {
  // ---- 计划列表 ----
  app.get('/api/fitness/plans', async () => {
    const today = d.today();
    const rows = app.db.prepare(`SELECT * FROM fitness_plans WHERE deleted_at IS NULL ORDER BY archived ASC, sort_order, id`).all();
    const items = rows.map((r) => decorate(app.db, r, today));
    return { items, today };
  });

  app.post('/api/fitness/plans', async (req, reply) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) return reply.code(400).send({ error: '计划名必填' });
    if (name.length > 40) return reply.code(400).send({ error: '计划名不超过 40 字' });
    const color = COLORS.includes(b.color) ? b.color : 'green';
    const detail = b.detail ? String(b.detail).trim().slice(0, 120) : null;
    const repeat_type = REPEAT_TYPES.includes(b.repeat_type) ? b.repeat_type : 'daily';
    const weekdays = normWeekdays(b.weekdays);
    const interval_days = clampInt(b.interval_days, 1, 365);
    if (!weekdays && repeat_type === 'weekly') return reply.code(400).send({ error: '每周需选择至少一天' });
    const hasStart = b.start_date && d.isValidDate(b.start_date);
    const start_date = hasStart ? b.start_date : (repeat_type === 'interval' || repeat_type === 'once' ? d.today() : (b.start_date || null));
    const max = app.db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM fitness_plans`).get().m;
    const r = app.db.prepare(
      `INSERT INTO fitness_plans(name,detail,color,repeat_type,weekdays,interval_days,start_date,archived,sort_order,created_at)
       VALUES(?,?,?,?,?,?,?,0,?,?)`
    ).run(name, detail, color, repeat_type, weekdays, interval_days, start_date, max + 1, d.nowStr());
    return { id: Number(r.lastInsertRowid) };
  });

  app.patch('/api/fitness/plans/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const p = app.db.prepare(`SELECT * FROM fitness_plans WHERE id=?`).get(id);
    if (!p) return reply.code(404).send({ error: '计划不存在' });
    const b = req.body || {};
    const repeat_type = b.repeat_type !== undefined ? (REPEAT_TYPES.includes(b.repeat_type) ? b.repeat_type : p.repeat_type) : p.repeat_type;
    const weekdays = b.weekdays !== undefined ? normWeekdays(b.weekdays) : p.weekdays;
    if (repeat_type === 'weekly' && !weekdays) return reply.code(400).send({ error: '每周需选择至少一天' });
    const interval_days = b.interval_days !== undefined ? clampInt(b.interval_days, 1, 365) : p.interval_days;
    const hasStart = b.start_date !== undefined ? (b.start_date && d.isValidDate(b.start_date) ? b.start_date : null) : p.start_date;
    const start_date = hasStart || (repeat_type === 'interval' || repeat_type === 'once' ? (hasStart ? hasStart : (p.start_date || d.today())) : hasStart);
    const next = {
      name: b.name !== undefined ? String(b.name).trim() : p.name,
      detail: b.detail !== undefined ? (b.detail ? String(b.detail).trim().slice(0, 120) : null) : p.detail,
      color: b.color !== undefined ? (COLORS.includes(b.color) ? b.color : p.color) : p.color,
      archived: b.archived !== undefined ? (b.archived ? 1 : 0) : p.archived,
    };
    if (!next.name) return reply.code(400).send({ error: '计划名必填' });
    app.db.prepare(`UPDATE fitness_plans SET name=?,detail=?,color=?,repeat_type=?,weekdays=?,interval_days=?,start_date=?,archived=? WHERE id=?`)
      .run(next.name, next.detail, next.color, repeat_type, weekdays, interval_days, start_date, next.archived, id);
    return { ok: true };
  });

  app.delete('/api/fitness/plans/:id', async (req, reply) => {
    app.db.prepare(`UPDATE fitness_plans SET deleted_at=? WHERE id=?`).run(d.nowStr(), Number(req.params.id));
    return { ok: true };
  });

  // ---- 打卡 ----
  app.post('/api/fitness/plans/:id/checkin', async (req, reply) => {
    const id = Number(req.params.id);
    if (!app.db.prepare(`SELECT id FROM fitness_plans WHERE id=?`).get(id)) {
      return reply.code(404).send({ error: '计划不存在' });
    }
    const date = (req.body && req.body.date) ? String(req.body.date) : d.today();
    if (!d.isValidDate(date)) return reply.code(400).send({ error: '日期格式不正确' });
    const exist = app.db.prepare(`SELECT id FROM fitness_checkins WHERE plan_id=? AND checkin_date=?`).get(id, date);
    if (exist) return { id: exist.id, done: true };
    const r = app.db.prepare(`INSERT INTO fitness_checkins(plan_id,checkin_date,note,created_at) VALUES(?,?,?,?)`)
      .run(id, date, null, d.nowStr());
    return { id: Number(r.lastInsertRowid), done: true };
  });
  app.delete('/api/fitness/checkins/:id', async (req, reply) => {
    app.db.prepare(`DELETE FROM fitness_checkins WHERE id=?`).run(Number(req.params.id));
    return { ok: true };
  });

  // ---- 月历聚合（某月 + 前后补首尾） ----
  app.get('/api/fitness/calendar', async (req) => {
    const ym = String(req.query.month || '');
    const today = d.today();
    let y, m;
    if (/^\d{4}-\d{2}$/.test(ym)) { y = Number(ym.slice(0, 4)); m = Number(ym.slice(5)); }
    else { const t = new Date(); y = t.getFullYear(); m = t.getMonth() + 1; }
    const plans = app.db.prepare(`SELECT id,name,color,repeat_type,weekdays,interval_days,start_date FROM fitness_plans WHERE archived=0 AND deleted_at IS NULL ORDER BY sort_order,id`).all();
    const checkins = app.db.prepare(`SELECT id,plan_id,checkin_date FROM fitness_checkins WHERE checkin_date LIKE ?`).all(`${y}-${String(m).padStart(2, '0')}-%`);
    return { year: y, month: m, today, plans, checkins, bmi: latestBody(app.db) };
  });

  // ---- 身体数据 ----
  app.get('/api/fitness/body', async (req) => {
    // 不传 months = 全部历史；传了才按最近 N 个月过滤（原先 Math.max(1,0) 导致永远只看 30 天）
    const months = Math.max(0, Number(String(req.query.months || '')) || 0);
    let rows;
    if (months > 0) {
      const since = d.addDays(d.today(), -months * 30);
      rows = app.db.prepare(`SELECT * FROM body_records WHERE deleted_at IS NULL AND record_date>=? ORDER BY record_date DESC`).all(since);
    } else {
      rows = app.db.prepare(`SELECT * FROM body_records WHERE deleted_at IS NULL ORDER BY record_date DESC`).all();
    }
    const items = rows.map((r) => decorateBody(r));
    return { items, latest: latestBody(app.db), first_height: firstHeight(app.db) };
  });
  app.post('/api/fitness/body', async (req, reply) => {
    const b = req.body || {};
    const date = String(b.record_date || '');
    if (!d.isValidDate(date)) return reply.code(400).send({ error: '记录日期必填' });
    const vals = {};
    for (const k of Object.keys(BODY_FIELDS)) {
      const v = b[k];
      vals[k] = (v === '' || v == null) ? null : Math.round(Number(v) * 10) / 10;
    }
    const note = b.note ? String(b.note).trim().slice(0, 200) : null;
    const cols = Object.keys(BODY_FIELDS);
    const placeholders = cols.map(() => '?').join(',');
    const exist = app.db.prepare(`SELECT id FROM body_records WHERE record_date=?`).get(date);
    if (exist) {
      const set = cols.map((k) => `${k}=?`).join(',');
      app.db.prepare(`UPDATE body_records SET ${set},note=?,deleted_at=NULL WHERE id=?`)
        .run(...cols.map((k) => vals[k]), note, exist.id);
      return { id: exist.id, updated: true, bmi: bmiOf(vals.weight_kg, vals.height_cm) };
    }
    const r = app.db.prepare(`INSERT INTO body_records(record_date,${cols.join(',')},note,created_at) VALUES(?,${placeholders},?,?)`)
      .run(date, ...cols.map((k) => vals[k]), note, d.nowStr());
    return { id: Number(r.lastInsertRowid), bmi: bmiOf(vals.weight_kg, vals.height_cm) };
  });
  app.delete('/api/fitness/body/:id', async (req, reply) => {
    app.db.prepare(`UPDATE body_records SET deleted_at=? WHERE id=?`).run(d.nowStr(), Number(req.params.id));
    return { ok: true };
  });

  // ---- 首页概览 ----
  app.get('/api/fitness/overview', async () => {
    const today = d.today();
    const monday = mondayOf(today);
    const plans = app.db.prepare(`SELECT id,name FROM fitness_plans WHERE archived=0 AND deleted_at IS NULL ORDER BY sort_order,id`).all();
    const doneSet = new Set(app.db.prepare(`SELECT plan_id FROM fitness_checkins WHERE checkin_date=?`).all(today).map((r) => r.plan_id));
    const today_done = plans.filter((p) => doneSet.has(p.id));
    const today_todo = plans.filter((p) => !doneSet.has(p.id));
    const week_done = app.db.prepare(`SELECT COUNT(DISTINCT checkin_date) c FROM fitness_checkins WHERE checkin_date>=? AND checkin_date<=?`).get(monday, today).c;
    const body = latestBody(app.db);
    return {
      plans_total: plans.length,
      today_done: today_done.map((p) => ({ id: p.id, name: p.name })),
      today_todo: today_todo.map((p) => ({ id: p.id, name: p.name })),
      done_count: today_done.length, todo_count: today_todo.length,
      week_done,
      body,
    };
  });
};

function latestBody(db) {
  const row = db.prepare(`SELECT * FROM body_records WHERE deleted_at IS NULL ORDER BY record_date DESC LIMIT 1`).get();
  return row ? decorateBody(row) : null;
}
function firstHeight(db) {
  const row = db.prepare(`SELECT height_cm FROM body_records WHERE deleted_at IS NULL AND height_cm IS NOT NULL ORDER BY record_date ASC LIMIT 1`).get();
  return row ? row.height_cm : null;
}
function decorateBody(r) {
  return { ...r, bmi: bmiOf(r.weight_kg, r.height_cm) };
}
function normWeekdays(v) {
  if (v === undefined || v === null || v === '' ) return null;
  const days = String(v).split(',').map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  if (!days.length) return null;
  return [...new Set(days)].sort((a, b) => a - b).join(',');
}

module.exports = { routes };