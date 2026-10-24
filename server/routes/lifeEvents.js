'use strict';

// 超级日历·生活事件（生日/纪念日/考试倒数等）
// 与工程数据完全独立，仅生活类别使用，可展示在首页总览
//
// 语义约定：
//   repeat_mode = 'none'   -> 倒计时（一次性，考试倒数等，到点即结束）
//   repeat_mode = 'yearly' -> 每年提醒（生日/纪念日等，每年自动算下一次）
// 两者在 UI 上明确区分，但底层用同一张表、同一套自动倒计时。

const d = require('../lib/date.js');
const lunar = require('../lib/lunar.js');

// 家庭成员生日：只返回「月 + 日 + 类型」，由前端按显示年份换算成公历日期
function getBirthdays(db) {
  return db.prepare(
    `SELECT id, name, birthday, birthday_type FROM health_people
     WHERE kind='human' AND birthday IS NOT NULL AND birthday<>'' ORDER BY id`
  ).all().map((p) => {
    const mm = Number(String(p.birthday).slice(5, 7));
    const dd = Number(String(p.birthday).slice(8, 10));
    if (!mm || !dd) return null;
    return { personId: p.id, name: p.name, type: p.birthday_type === 'lunar' ? 'lunar' : 'solar', month: mm, day: dd };
  }).filter(Boolean);
}

// 新自定义分类的默认配色（按轮转分配，避免全灰）
const COLOR_WHEEL = ['red', 'orange', 'green', 'purple', 'blue', 'gray'];

function getCategories(db) {
  return db.prepare(`SELECT id,name,color FROM life_categories ORDER BY sort_order,id`).all();
}

function colorByName(db, name) {
  const hit = db.prepare(`SELECT color FROM life_categories WHERE name=?`).get(name);
  return hit ? hit.color : 'gray';
}

// 登记分类：不存在则按轮转色自动新增（支持用户自定义分类）
function ensureCategory(db, name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return;
  const exists = db.prepare(`SELECT id FROM life_categories WHERE name=?`).get(trimmed);
  if (exists) return;
  const max = db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM life_categories`).get().m;
  const nextColor = COLOR_WHEEL[max % COLOR_WHEEL.length];
  db.prepare(`INSERT INTO life_categories(name,color,sort_order,created_at) VALUES(?,?,?,?)`)
    .run(trimmed, nextColor, max + 1, d.nowStr());
}

function checkCategoryExists(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return '分类必填';
  if (trimmed.length > 20) return '分类不超过 20 字';
  return null;
}

/**
 * 计算事件的「下一次到来日期」与「距今剩余天数」。
 *
 * 重复模式 repeat_mode：
 *   'none'    倒计时（一次性，直接以 event_date 计）
 *   'daily'   每日
 *   'weekday' 工作日（周一~周五）
 *   'weekend' 周末（周六~周日）
 *   'weekly'  每周（按 event_date 周期，7 天一步）
 *   'monthly' 每月（按 event_date 周期，30 天一步）
 *   'yearly'  每年（找下一个周年日）
 */
function nextOccurrence(ev, todayStr) {
  const base = d.parseDate(ev.event_date);
  if (base === null) return { next_date: ev.event_date, days_left: null };
  const today = d.parseDate(todayStr);
  if (today === null) return { next_date: ev.event_date, days_left: null };

  const mode = ev.repeat_mode || 'none';

  // 倒计时（一次性）：直接用原始日期
  if (mode === 'none') {
    return { next_date: ev.event_date, days_left: d.diffDays(todayStr, ev.event_date) };
  }

  // 每日：每天都发生，下一次就是今天
  if (mode === 'daily') {
    return { next_date: todayStr, days_left: 0 };
  }

  // 工作日 / 周末：找下一个符合条件的星期几
  if (mode === 'weekday' || mode === 'weekend') {
    for (let i = 0; i < 7; i++) {
      const ts = today + i * d.DAY_MS;
      const dow = new Date(ts).getUTCDay(); // 0=周日
      const isWeekend = (dow === 0 || dow === 6);
      if (isWeekend === (mode === 'weekend')) {
        const nextDate = d.toDateStr(ts);
        return { next_date: nextDate, days_left: d.diffDays(todayStr, nextDate) };
      }
    }
  }

  // 每周 / 每月：从 event_date 起按周期步进，取 >= 今天最近的一个周期点
  if (mode === 'weekly' || mode === 'monthly') {
    const stepDays = mode === 'weekly' ? 7 : 30;
    const total = Math.round((today - base) / d.DAY_MS);
    const rem = ((total % stepDays) + stepDays) % stepDays;
    const nextMs = today + (rem === 0 ? 0 : stepDays - rem) * d.DAY_MS;
    const nextDate = d.toDateStr(nextMs);
    return { next_date: nextDate, days_left: d.diffDays(todayStr, nextDate) };
  }

  // 农历每年：按农历月日找下一个对应的公历日期
  if (mode === 'yearly_lunar') {
    const mm = Number(ev.lunar_month || 0);
    const dd = Number(ev.lunar_day || 0);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 30) {
      const nextDate = lunar.nextLunarDate(mm, dd, todayStr);
      if (nextDate) return { next_date: nextDate, days_left: d.diffDays(todayStr, nextDate) };
    }
    return { next_date: ev.event_date, days_left: d.diffDays(todayStr, ev.event_date) };
  }

  // 每年：找下一个周年日
  const baseY = new Date(base).getUTCFullYear();
  const todayY = new Date(today).getUTCFullYear();
  const mo = new Date(base).getUTCMonth();
  const day = new Date(base).getUTCDate();
  let candidate = Date.UTC(todayY, mo, day);
  if (candidate < today) candidate = Date.UTC(todayY + 1, mo, day);
  const nextDate = d.toDateStr(candidate);
  return { next_date: nextDate, days_left: d.diffDays(todayStr, nextDate) };
}

function decorate(db, ev, todayStr) {
  const { next_date, days_left } = nextOccurrence(ev, todayStr);
  return { ...ev, next_date, days_left, color: colorByName(db, ev.category) };
}

function validate(b) {
  const title = String(b.title || '').trim();
  if (!title) return '标题必填';
  if (title.length > 60) return '标题不超过 60 字';
  if (!d.isValidDate(b.event_date)) return '日期格式不正确';
  const cat = checkCategoryExists(b.category);
  if (cat) return cat;
  const rep = String(b.repeat_mode || 'none');
  if (!['none', 'daily', 'weekday', 'weekend', 'weekly', 'monthly', 'yearly', 'yearly_lunar'].includes(rep)) return '重复类型不合法';
  if (rep === 'yearly_lunar') {
    const mm = Number(b.lunar_month);
    const dd = Number(b.lunar_day);
    if (!(mm >= 1 && mm <= 12)) return '农历月份不合法';
    if (!(dd >= 1 && dd <= 30)) return '农历日期不合法';
  }
  return null;
}

const routes = async (app) => {
  // ---- 分类 ----
  app.get('/api/life-categories', async () => {
    return { items: getCategories(app.db) };
  });

  // 新增分类（自定义）
  app.post('/api/life-categories', async (req, reply) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) return reply.code(400).send({ error: '分类名必填' });
    if (name.length > 20) return reply.code(400).send({ error: '分类不超过 20 字' });
    if (app.db.prepare(`SELECT id FROM life_categories WHERE name=?`).get(name)) {
      return reply.code(409).send({ error: '分类已存在' });
    }
    const max = app.db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM life_categories`).get().m;
    const color = COLOR_WHEEL[max % COLOR_WHEEL.length];
    const r = app.db.prepare(`INSERT INTO life_categories(name,color,sort_order,created_at) VALUES(?,?,?,?)`)
      .run(name, color, max + 1, d.nowStr());
    return { id: Number(r.lastInsertRowid), name, color };
  });

  // 删除分类（仅从可选分类移除，不清任已有事件）
  app.delete('/api/life-categories/:id', async (req, reply) => {
    const id = Number(req.params.id);
    app.db.prepare(`DELETE FROM life_categories WHERE id=?`).run(id);
    return { ok: true };
  });

  // 重命名 / 改色
  app.patch('/api/life-categories/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    const row = app.db.prepare(`SELECT * FROM life_categories WHERE id=?`).get(id);
    if (!row) return reply.code(404).send({ error: '分类不存在' });
    const name = b.name !== undefined ? String(b.name).trim() : row.name;
    const color = b.color || row.color;
    if (!name) return reply.code(400).send({ error: '分类名不能为空' });
    if (name.length > 20) return reply.code(400).send({ error: '分类不超过 20 字' });
    const dup = app.db.prepare(`SELECT id FROM life_categories WHERE name=? AND id<>?`).get(name, id);
    if (dup) return reply.code(409).send({ error: '分类名已存在' });
    const isNamed = COLOR_WHEEL.includes(color);
    const isHex = /^#[0-9a-fA-F]{6}$/.test(color);
    if (!isNamed && !isHex) return reply.code(400).send({ error: '颜色无效' });
    app.db.prepare(`UPDATE life_categories SET name=?, color=? WHERE id=?`).run(name, color, id);
    return { ok: true };
  });

  // ---- 事件 ----
  // 列表（按下一次到来日期升序，已过的非重复事件排最后）
  app.get('/api/life-events', async () => {
    const today = d.today();
    const rows = app.db.prepare(
      `SELECT * FROM life_events WHERE deleted_at IS NULL ORDER BY event_date, sort_order, id`
    ).all();
    const items = rows.map((r) => decorate(app.db, r, today));
    // 排序：未到的在前（days_left >= 0 升序），已过的在后（days_left < 0 降序）
    items.sort((a, b) => {
      const aPast = a.days_left < 0 ? 1 : 0;
      const bPast = b.days_left < 0 ? 1 : 0;
      if (aPast !== bPast) return aPast - bPast;
      if (aPast === 0) return a.days_left - b.days_left;   // 未到：天数少的在前
      return b.days_left - a.days_left;                     // 已过：刚过不久的在前
    });
    return { items, today, categories: getCategories(app.db), birthdays: getBirthdays(app.db) };
  });

  // 即将到来（首页用，默认未来 30 天内，最多 5 条）
  app.get('/api/life-events/upcoming', async (req) => {
    const today = d.today();
    const days = Number(req.query.days) || 30;
    const limit = Number(req.query.limit) || 5;
    const rows = app.db.prepare(
      `SELECT * FROM life_events WHERE deleted_at IS NULL ORDER BY event_date, sort_order, id`
    ).all();
    const items = rows.map((r) => decorate(app.db, r, today));
    const upcoming = items
      .filter((x) => x.days_left !== null && x.days_left >= 0 && x.days_left <= days)
      .sort((a, b) => a.days_left - b.days_left)
      .slice(0, limit);
    return { items: upcoming, today };
  });

  // 新增
  app.post('/api/life-events', async (req, reply) => {
    const b = req.body || {};
    const err = validate(b);
    if (err) return reply.code(400).send({ error: err });
    const max = app.db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM life_events WHERE deleted_at IS NULL`).get().m;
    const r = app.db.prepare(
      `INSERT INTO life_events(title,event_date,category,repeat_mode,lunar_month,lunar_day,note,sort_order,created_at)
       VALUES(?,?,?,?,?,?,?,?,?)`
    ).run(
      String(b.title).trim(),
      b.event_date,
      String(b.category).trim(),
      String(b.repeat_mode || 'none'),
      String(b.repeat_mode) === 'yearly_lunar' ? Number(b.lunar_month) : null,
      String(b.repeat_mode) === 'yearly_lunar' ? Number(b.lunar_day) : null,
      b.note ? String(b.note).trim().slice(0, 200) : null,
      max + 1,
      d.nowStr()
    );
    return { id: Number(r.lastInsertRowid) };
  });

  // 编辑
  app.patch('/api/life-events/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const ev = app.db.prepare(`SELECT * FROM life_events WHERE id=? AND deleted_at IS NULL`).get(id);
    if (!ev) return reply.code(404).send({ error: '事件不存在' });
    const b = req.body || {};
    const next = {
      title: b.title !== undefined ? String(b.title).trim() : ev.title,
      event_date: b.event_date !== undefined ? b.event_date : ev.event_date,
      category: b.category !== undefined ? String(b.category).trim() : ev.category,
      repeat_mode: b.repeat_mode !== undefined ? String(b.repeat_mode) : ev.repeat_mode,
      lunar_month: b.lunar_month !== undefined ? Number(b.lunar_month) : ev.lunar_month,
      lunar_day: b.lunar_day !== undefined ? Number(b.lunar_day) : ev.lunar_day,
      note: b.note !== undefined ? (b.note ? String(b.note).trim().slice(0, 200) : null) : ev.note,
    };
    const err = validate(next);
    if (err) return reply.code(400).send({ error: err });
    const isLunar = next.repeat_mode === 'yearly_lunar';
    app.db.prepare(
      `UPDATE life_events SET title=?,event_date=?,category=?,repeat_mode=?,lunar_month=?,lunar_day=?,note=? WHERE id=?`
    ).run(next.title, next.event_date, next.category, next.repeat_mode,
      isLunar ? next.lunar_month : null, isLunar ? next.lunar_day : null, next.note, id);
    return { ok: true };
  });

  // 删除（软删除）
  app.delete('/api/life-events/:id', async (req, reply) => {
    const id = Number(req.params.id);
    app.db.prepare(`UPDATE life_events SET deleted_at=? WHERE id=?`).run(d.nowStr(), id);
    return { ok: true };
  });
};

module.exports = { routes, nextOccurrence };