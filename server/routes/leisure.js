'use strict';

// 休闲娱乐（生活模块）：「出游计划」+「奖励计划」两个独立小模块
// - leisure_trips    出游计划：预排旅游时间 / 周末出游
// - leisure_rewards  奖励计划：满足条件 → 奖励自己（可自定义）

const d = require('../lib/date.js');

const TRIP_STATUS = ['pending', 'done', 'canceled'];
const REWARD_STATUS = ['pending', 'done'];
const REWARD_PRESET = ['money', 'days', 'count'];   // money/days/count 有预设语义，其余为自定义类型名

const str = (v, max) => (v == null ? null : String(v).trim().slice(0, max) || null);
const toNum = (v, dflt) => { const n = Number(v); return Number.isFinite(n) ? n : dflt; };
function normType(v, dflt) {
  const s = String(v || '').trim();
  if (!s) return dflt;
  if (s.length > 20) return dflt;
  return s;
}

const routes = async (app) => {
  // ============ 出游计划 ============
  app.get('/api/leisure/trips', async () => {
    const today = d.today();
    const rows = app.db.prepare(`SELECT * FROM leisure_trips WHERE deleted_at IS NULL ORDER BY sort_order, id`).all();
    // 待办在前（按日期升序，无日期的排在最后）；完成的归到下方
    const decorate = (r) => {
      let status = r.status;
      // pending 且日期已过 → 视为即将过期，仍 pending，若有日期则提示
      return { ...r, status };
    };
    const items = rows.map(decorate);
    const pending = items.filter((x) => x.status === 'pending')
      .sort((a, b) => {
        if (!a.plan_date && !b.plan_date) return a.id - b.id;
        if (!a.plan_date) return 1;
        if (!b.plan_date) return -1;
        return a.plan_date < b.plan_date ? -1 : a.plan_date > b.plan_date ? 1 : a.id - b.id;
      });
    const others = items.filter((x) => x.status !== 'pending');
    return { items: pending.concat(others), today };
  });

  app.post('/api/leisure/trips', async (req, reply) => {
    const b = req.body || {};
    const title = String(b.title || '').trim();
    if (!title) return reply.code(400).send({ error: '出游计划名必填' });
    if (title.length > 40) return reply.code(400).send({ error: '计划名不超过 40 字' });
    if (b.plan_date && !d.isValidDate(b.plan_date)) return reply.code(400).send({ error: '起始日期格式不正确' });
    if (b.end_date && !d.isValidDate(b.end_date)) return reply.code(400).send({ error: '结束日期格式不正确' });
    if (b.plan_date && b.end_date && b.end_date < b.plan_date) return reply.code(400).send({ error: '结束日期不能早于起始日期' });
    const status = TRIP_STATUS.includes(b.status) ? b.status : 'pending';
    const max = app.db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM leisure_trips`).get().m;
    const r = app.db.prepare(
      `INSERT INTO leisure_trips(title,plan_date,end_date,companions,transport,plan_txt,note,status,sort_order,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?)`
    ).run(title, b.plan_date || null, b.end_date || null, str(b.companions, 100), str(b.transport, 40), str(b.plan_txt, 500), str(b.note, 200), status, max + 1, d.nowStr());
    return { id: Number(r.lastInsertRowid) };
  });

  app.patch('/api/leisure/trips/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const t = app.db.prepare(`SELECT * FROM leisure_trips WHERE id=?`).get(id);
    if (!t) return reply.code(404).send({ error: '计划不存在' });
    const b = req.body || {};
    const next = {
      title: b.title !== undefined ? String(b.title).trim() : t.title,
      plan_date: b.plan_date !== undefined ? (b.plan_date || null) : t.plan_date,
      end_date: b.end_date !== undefined ? (b.end_date || null) : t.end_date,
      companions: b.companions !== undefined ? str(b.companions, 100) : t.companions,
      transport: b.transport !== undefined ? str(b.transport, 40) : t.transport,
      plan_txt: b.plan_txt !== undefined ? str(b.plan_txt, 500) : t.plan_txt,
      note: b.note !== undefined ? str(b.note, 200) : t.note,
      status: b.status !== undefined ? (TRIP_STATUS.includes(b.status) ? b.status : t.status) : t.status,
    };
    if (!next.title) return reply.code(400).send({ error: '计划名必填' });
    if (next.plan_date && !d.isValidDate(next.plan_date)) return reply.code(400).send({ error: '起始日期格式不正确' });
    if (next.end_date && !d.isValidDate(next.end_date)) return reply.code(400).send({ error: '结束日期格式不正确' });
    if (next.plan_date && next.end_date && next.end_date < next.plan_date) return reply.code(400).send({ error: '结束日期不能早于起始日期' });
    app.db.prepare(`UPDATE leisure_trips SET title=?,plan_date=?,end_date=?,companions=?,transport=?,plan_txt=?,note=?,status=? WHERE id=?`)
      .run(next.title, next.plan_date, next.end_date, next.companions, next.transport, next.plan_txt, next.note, next.status, id);
    return { ok: true };
  });

  app.delete('/api/leisure/trips/:id', async (req, reply) => {
    app.db.prepare(`UPDATE leisure_trips SET deleted_at=? WHERE id=?`).run(d.nowStr(), Number(req.params.id));
    return { ok: true };
  });

  // ============ 奖励计划 ============
  app.get('/api/leisure/rewards', async () => {
    const rows = app.db.prepare(`SELECT * FROM leisure_rewards WHERE deleted_at IS NULL ORDER BY sort_order, id`).all();
    const pending = rows.filter((x) => x.status === 'pending');
    const done = rows.filter((x) => x.status === 'done');
    return { items: pending.concat(done) };
  });

  app.post('/api/leisure/rewards', async (req, reply) => {
    const b = req.body || {};
    const cond = String(b.condition_txt || '').trim();
    const reward = String(b.reward || '').trim();
    if (!cond) return reply.code(400).send({ error: '达成条件必填' });
    if (!reward) return reply.code(400).send({ error: '奖励内容必填' });
    if (cond.length > 80) return reply.code(400).send({ error: '条件不超过 80 字' });
    if (reward.length > 80) return reply.code(400).send({ error: '奖励不超过 80 字' });
    const target_type = normType(b.target_type, 'days');
    if (!REWARD_PRESET.includes(target_type) && /[^\u4e00-\u9fa5A-Za-z0-9]/.test(target_type)) {
      return reply.code(400).send({ error: '进度类型只能包含中英文和数字' });
    }
    const unit = REWARD_PRESET.includes(target_type) ? (str(b.unit, 10) || (target_type === 'money' ? '元' : target_type === 'days' ? '天' : '次')) : str(b.unit, 10);
    if (!REWARD_PRESET.includes(target_type) && !unit) return reply.code(400).send({ error: '自定义进度类型需填写单位' });
    const target_value = toNum(b.target_value, 1);
    if (target_value <= 0) return reply.code(400).send({ error: '目标值须大于 0' });
    const progress = Math.min(target_value, Math.max(0, toNum(b.progress, 0)));
    const note = str(b.note, 200);
    const doneNow = progress >= target_value;
    const now = d.nowStr();
    const max = app.db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM leisure_rewards`).get().m;
    const r = app.db.prepare(
      `INSERT INTO leisure_rewards(condition_txt,reward,target_type,unit,target_value,progress,note,status,completed_at,sort_order,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`
    ).run(cond, reward, target_type, unit, target_value, progress, note, doneNow ? 'done' : 'pending', doneNow ? now : null, max + 1, now);
    return { id: Number(r.lastInsertRowid) };
  });

  app.patch('/api/leisure/rewards/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const rw = app.db.prepare(`SELECT * FROM leisure_rewards WHERE id=?`).get(id);
    if (!rw) return reply.code(404).send({ error: '奖励计划不存在' });
    const b = req.body || {};
    const next = {
      condition_txt: b.condition_txt !== undefined ? String(b.condition_txt).trim() : rw.condition_txt,
      reward: b.reward !== undefined ? String(b.reward).trim() : rw.reward,
      target_type: b.target_type !== undefined ? normType(b.target_type, rw.target_type) : rw.target_type,
      unit: b.unit !== undefined ? str(b.unit, 10) : rw.unit,
      target_value: b.target_value !== undefined ? toNum(b.target_value, rw.target_value) : rw.target_value,
      progress: b.progress !== undefined ? Math.min(toNum(b.progress, rw.progress), toNum(b.target_value, rw.target_value)) : rw.progress,
      note: b.note !== undefined ? str(b.note, 200) : rw.note,
      status: b.status !== undefined ? (REWARD_STATUS.includes(b.status) ? b.status : rw.status) : rw.status,
    };
    if (!next.condition_txt || !next.reward) return reply.code(400).send({ error: '条件与奖励均为必填' });
    if (!REWARD_PRESET.includes(next.target_type) && !next.unit) return reply.code(400).send({ error: '自定义进度类型需填写单位' });
    if (next.target_value <= 0) return reply.code(400).send({ error: '目标值须大于 0' });
    next.progress = Math.min(next.progress, next.target_value);
    // 进度达标自动归档；显式传 pending 视为重新打开
    let completedAt = rw.completed_at || null;
    if (next.status === 'pending' && next.progress >= next.target_value && b.status !== 'pending') next.status = 'done';
    if (next.status === 'done') {
      if (!completedAt) completedAt = d.nowStr();
    } else if (b.status !== undefined) {
      completedAt = null;
    }
    app.db.prepare(`UPDATE leisure_rewards SET condition_txt=?,reward=?,target_type=?,unit=?,target_value=?,progress=?,note=?,status=?,completed_at=? WHERE id=?`)
      .run(next.condition_txt, next.reward, next.target_type, next.unit, next.target_value, next.progress, next.note, next.status, completedAt, id);
    return { ok: true, status: next.status, completed_at: completedAt };
  });

  // 快捷累加进度（+amount，days/count 通常 +1）
  app.patch('/api/leisure/rewards/:id/progress', async (req, reply) => {
    const id = Number(req.params.id);
    const rw = app.db.prepare(`SELECT * FROM leisure_rewards WHERE id=?`).get(id);
    if (!rw) return reply.code(404).send({ error: '奖励计划不存在' });
    const add = toNum((req.body || {}).amount, 1);
    const progress = Math.min(rw.target_value, Math.max(0, rw.progress + Math.abs(add)));
    const done = progress >= rw.target_value;
    let completedAt = rw.completed_at || null;
    if (done) {
      if (!completedAt) completedAt = d.nowStr();
      app.db.prepare(`UPDATE leisure_rewards SET progress=?, status='done', completed_at=? WHERE id=?`).run(progress, completedAt, id);
    } else {
      app.db.prepare(`UPDATE leisure_rewards SET progress=? WHERE id=?`).run(progress, id);
    }
    return { ok: true, progress, done, status: done ? 'done' : rw.status, completed_at: completedAt };
  });

  app.delete('/api/leisure/rewards/:id', async (req, reply) => {
    app.db.prepare(`UPDATE leisure_rewards SET deleted_at=? WHERE id=?`).run(d.nowStr(), Number(req.params.id));
    return { ok: true };
  });

  // ============ 首页概览（下一个出游 + 进行中的奖励） ============
  app.get('/api/leisure/overview', async () => {
    const today = d.today();
    const nextTrips = app.db.prepare(
      `SELECT id,title,plan_date FROM leisure_trips WHERE status='pending' AND deleted_at IS NULL ORDER BY plan_date IS NULL, plan_date, id LIMIT 3`
    ).all().filter((x) => x.plan_date).map((x) => ({ ...x, days: d.diffDays(today, x.plan_date) }));
    const activeRewards = app.db.prepare(
      `SELECT id,condition_txt,reward FROM leisure_rewards WHERE status='pending' AND deleted_at IS NULL ORDER BY sort_order, id LIMIT 3`
    ).all();
    return { next_trips: nextTrips, active_rewards: activeRewards };
  });
};

module.exports = { routes };