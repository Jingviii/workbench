'use strict';

// 番茄钟（工具模块）：设置 + 任务 + 历史统计
// pomodoro_state   单例（id=1）：设置、统计
// pomodoro_tasks   任务列表
// pomodoro_history 历史记录（统计图表用）

const d = require('../lib/date.js');

// 日期口径统一走 lib/date.js 的 today()（本地时间），与全站一致。
// 原先这里用自己的 new Date().toISOString().slice(0,10)，那是 UTC：
// 东八区下"今天"的分界点会变成本地 08:00，早上用会把记录算到前一天。

function ensureState(db) {
  const now = new Date().toISOString();
  const t = d.today();
  db.prepare(`INSERT OR IGNORE INTO pomodoro_state(id, updated_at) VALUES(1, ?)`).run(now);
  const row = db.prepare(`SELECT * FROM pomodoro_state WHERE id=1`).get();
  // 今日日期为空时初始化
  if (!row.today_date) {
    db.prepare(`UPDATE pomodoro_state SET today_date=?, updated_at=? WHERE id=1`).run(t, now);
    row.today_date = t;
  }
  return row;
}

const routes = async (app) => {
  // ---- 获取全部数据 ----
  app.get('/api/pomodoro', async () => {
    const db = app.db;
    const st = ensureState(db);
    // 跨日重置今日计数（按本地日期）
    const t = d.today();
    if (st.today_date !== t) {
      db.prepare(`UPDATE pomodoro_state SET today_count=0, today_date=? WHERE id=1`).run(t);
      st.today_count = 0;
      st.today_date = t;
    }
    const tasks = db.prepare(
      `SELECT * FROM pomodoro_tasks ORDER BY completed ASC, sort_order ASC, created_at DESC`
    ).all().map(r => ({
      ...r,
      tags: JSON.parse(r.tags || '[]'),
      completed: !!r.completed,
      completed_at: r.completed_at || null,
    }));
    return {
      settings: JSON.parse(st.settings || '{"focus":25,"short":5,"long":15}'),
      dailyGoal: st.daily_goal,
      totalFocus: st.total_focus,
      totalFocusMinutes: st.total_focus_minutes,
      completeRounds: st.complete_rounds,
      todayCount: st.today_count,
      todayDate: st.today_date,
      tasks,
    };
  });

  // ---- 更新设置/统计（整体替换） ----
  app.put('/api/pomodoro/state', async (req) => {
    const b = req.body || {};
    const db = app.db;
    ensureState(db);
    const fields = [];
    const vals = [];
    if (b.settings !== undefined) { fields.push('settings=?'); vals.push(JSON.stringify(b.settings)); }
    if (b.dailyGoal !== undefined) { fields.push('daily_goal=?'); vals.push(b.dailyGoal); }
    if (b.totalFocus !== undefined) { fields.push('total_focus=?'); vals.push(b.totalFocus); }
    if (b.totalFocusMinutes !== undefined) { fields.push('total_focus_minutes=?'); vals.push(b.totalFocusMinutes); }
    if (b.completeRounds !== undefined) { fields.push('complete_rounds=?'); vals.push(b.completeRounds); }
    if (b.todayCount !== undefined) { fields.push('today_count=?'); vals.push(b.todayCount); }
    if (fields.length) {
      vals.push(1);
      db.prepare(`UPDATE pomodoro_state SET ${fields.join(',')}, updated_at=? WHERE id=?`).run(...vals, new Date().toISOString());
    }
    return { ok: true };
  });

  // ---- 任务 CRUD ----
  app.post('/api/pomodoro/tasks', async (req, reply) => {
    const b = req.body || {};
    const title = String(b.title || '').trim();
    if (!title) return reply.code(400).send({ error: '任务名必填' });
    const db = app.db;
    const max = db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM pomodoro_tasks`).get().m;
    const now = new Date().toISOString();
    const info = db.prepare(
      `INSERT INTO pomodoro_tasks(title,estimate,done,priority,tags,note,active,completed,sort_order,created_at,updated_at)
       VALUES(?,?,0,?,?,?,0,0,?,?,?)`
    ).run(title, b.estimate || 1, b.priority || 'medium',
      JSON.stringify(Array.isArray(b.tags) ? b.tags : []),
      b.note || '', max + 1, now, now);
    return { id: info.lastInsertRowid };
  });

  app.put('/api/pomodoro/tasks/:id', async (req, reply) => {
    const { id } = req.params;
    const b = req.body || {};
    const db = app.db;
    const exist = db.prepare(`SELECT id FROM pomodoro_tasks WHERE id=?`).get(id);
    if (!exist) return reply.code(404).send({ error: '任务不存在' });
    const fields = [];
    const vals = [];
    if (b.title !== undefined) { fields.push('title=?'); vals.push(String(b.title).trim()); }
    if (b.estimate !== undefined) { fields.push('estimate=?'); vals.push(b.estimate); }
    if (b.done !== undefined) { fields.push('done=?'); vals.push(b.done); }
    if (b.priority !== undefined) { fields.push('priority=?'); vals.push(b.priority); }
    if (b.tags !== undefined) { fields.push('tags=?'); vals.push(JSON.stringify(Array.isArray(b.tags) ? b.tags : [])); }
    if (b.note !== undefined) { fields.push('note=?'); vals.push(b.note || ''); }
    if (b.completed !== undefined) {
      fields.push('completed=?'); vals.push(b.completed ? 1 : 0);
      fields.push('completed_at=?'); vals.push(b.completed ? new Date().toISOString() : null);
    }
    if (fields.length) { vals.push(id); db.prepare(`UPDATE pomodoro_tasks SET ${fields.join(',')}, updated_at=? WHERE id=?`).run(...vals, new Date().toISOString()); }
    return { ok: true };
  });

  app.delete('/api/pomodoro/tasks/:id', async (req) => {
    app.db.prepare(`DELETE FROM pomodoro_tasks WHERE id=?`).run(req.params.id);
    return { ok: true };
  });

  // ---- 完成一次专注（更新统计 + 写历史 + 更新任务 done） ----
  app.post('/api/pomodoro/complete', async (req) => {
    const b = req.body || {};
    const minutes = b.minutes || 25;
    const mode = b.mode || 'focus';
    const taskId = b.taskId || null;
    const taskTitle = b.taskTitle || null;
    const t = d.today();
    const now = new Date().toISOString();
    const db = app.db;
    const st = ensureState(db);
    // 跨日重置
    const todayCount = st.today_date === t ? st.today_count + 1 : 1;
    db.prepare(
      `UPDATE pomodoro_state SET total_focus=total_focus+1, total_focus_minutes=total_focus_minutes+?,
       today_count=?, today_date=?, updated_at=? WHERE id=1`
    ).run(minutes, todayCount, t, now);
    db.prepare(`INSERT INTO pomodoro_history(mode,minutes,task_id,task_title,ended_at) VALUES(?,?,?,?,?)`).run(mode, minutes, taskId, taskTitle, now);
    if (taskId) {
      db.prepare(`UPDATE pomodoro_tasks SET done=done+1, updated_at=? WHERE id=?`).run(now, taskId);
    }
    return { ok: true, todayCount };
  });

  // ---- 历史统计（按天） ----
  app.get('/api/pomodoro/history', async (req) => {
    const days = parseInt(req.query.days, 10) || 7;
    const db = app.db;
    // ended_at 存的是 UTC ISO 串，必须先用 'localtime' 转成本地日期再分组：
    // 否则和上面 d.today()（本地）不是一个口径，本地凌晨完成的专注会串到前一天。
    // 时间窗故意放宽整天数（days 而不是 days-1）：datetime('now','-N days') 是"同一钟点往前 N 天"，
    // 不放宽的话图表最早那一天会被截掉一大段（实测 UTC+8 下会丢掉本地 00:00–21:42 的全部记录）。
    const rows = db.prepare(
      `SELECT date(ended_at, 'localtime') as date, COUNT(*) as count, SUM(minutes) as minutes FROM pomodoro_history
       WHERE ended_at >= datetime('now', ?) GROUP BY date ORDER BY date`
    ).all(`-${days} days`);
    return { items: rows };
  });
};

module.exports = { routes };
