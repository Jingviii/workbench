'use strict';

// 今日计划（FR-PLAN-*，R1/R2/R3/R4/R6/R11/R12/R13，C1 一键顺延=设为明天）

const d = require('../lib/date.js');

const BASE_SELECT = `
  SELECT t.*, p.name AS project_name
  FROM todos t LEFT JOIN projects p ON p.id = t.project_id`;

/** 完成一个来自项目节点的事项 → 回写阶段并推进（R1） */
function completeStageTodo(db, todo, done) {
  if (!todo.source_id) return;
  const stage = db.prepare(`SELECT * FROM stages WHERE id=?`).get(todo.source_id);
  if (!stage) return;
  db.transaction(() => {
    if (done) {
      db.prepare(`UPDATE stages SET status='已完成', actual_date=? WHERE id=?`).run(d.today(), stage.id);
      const next = db.prepare(`SELECT * FROM stages WHERE project_id=? AND seq > ? AND status <> '已完成' ORDER BY seq LIMIT 1`)
        .get(stage.project_id, stage.seq);
      // 只回写推进阶段指针，不自动改项目状态（状态手动切换，由运行规则校验）
      if (next) db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(next.id, stage.project_id);
    } else {
      // R2 回退
      db.prepare(`UPDATE stages SET status='进行中', actual_date=NULL WHERE id=?`).run(stage.id);
      db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(stage.id, stage.project_id);
    }
  })();
}

function decorate(items, today) {
  return items.map((t) => ({
    ...t,
    deferred_days: t.plan_date < today ? d.diffDays(t.plan_date, today) : 0,
  }));
}

const routes = async (app) => {
  // 列表：mode=today(含顺延) | date(精确某天) | future(未来日程)
  app.get('/api/todos', async (req) => {
    const today = d.today();
    const { mode, date } = req.query;
    let rows;
    if (mode === 'future') {
      // 含已完成：误勾选的未来事项仍要留在列表里，方便取消勾选恢复
      rows = app.db.prepare(`${BASE_SELECT} WHERE t.plan_date > ? ORDER BY t.plan_date, t.sort_order, t.id`).all(today);
    } else if (mode === 'past') {
      // 往期日程：今天之前的事项（含已完成，作为历史记录）；另含今天已完成的事项
      //（否则"从节点加入今天"的事项今天勾完就看不见了）
      rows = app.db.prepare(
        `${BASE_SELECT} WHERE (t.plan_date < ? OR (t.plan_date = ? AND t.done = 1))
         ORDER BY t.plan_date DESC, t.sort_order, t.id`).all(today, today);
    } else if (mode === 'date') {
      const day = date || today;
      rows = app.db.prepare(`${BASE_SELECT} WHERE t.plan_date = ? ORDER BY t.sort_order, t.id`).all(day);
    } else if (mode === 'calendar') {
      // 首页月历：某月内所有未完成事项（含顺延/超期遗留在当月的），不含已删项目的事项
      const month = /^\d{4}-\d{2}$/.test(String(date || '')) ? date : today.slice(0, 7);
      rows = app.db.prepare(`
        ${BASE_SELECT}
        WHERE t.done=0 AND t.plan_date LIKE ? AND (p.deleted_at IS NULL OR t.project_id IS NULL)
        ORDER BY t.plan_date, t.sort_order, t.id`).all(month + '-%');
    } else {
      // 今日列表：plan_date <= today 且未完成（含顺延，R6/R11）
      rows = app.db.prepare(`${BASE_SELECT} WHERE t.done=0 AND t.plan_date <= ? ORDER BY t.plan_date, t.sort_order, t.id`).all(today);
    }
    return { items: decorate(rows, today), today };
  });

  // 新增手动事项（FR-PLAN-02/09：可选未来日期，默认今天）
  app.post('/api/todos', async (req, reply) => {
    const b = req.body || {};
    if (!b.title || !String(b.title).trim()) return reply.code(400).send({ error: '事项标题必填' });
    const plan = b.plan_date || d.today();
    if (!d.isValidDate(plan)) return reply.code(400).send({ error: '日期格式不正确' });
    const max = app.db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM todos WHERE plan_date=?`).get(plan).m;
    const r = app.db.prepare(`INSERT INTO todos(title,plan_date,source_type,source_id,project_id,due_date,sort_order)
                              VALUES(?,?,?,?,?,?,?)`)
      .run(b.title.trim(), plan, 'manual', null, null, b.due_date || null, max + 1);
    return { id: Number(r.lastInsertRowid) };
  });

  // 从项目节点拉入（FR-PLAN-03 / R3：唯一索引防重复）
  app.post('/api/todos/from-stage', async (req, reply) => {
    const b = req.body || {};
    const stage = app.db.prepare(`SELECT * FROM stages WHERE id=?`).get(Number(b.stage_id));
    if (!stage) return reply.code(404).send({ error: '节点不存在' });
    const plan = b.plan_date || d.today();
    const dup = app.db.prepare(`SELECT id FROM todos WHERE source_type='stage' AND source_id=?`).get(stage.id);
    if (dup) return { id: dup.id, duplicated: true };
    const r = app.db.prepare(`INSERT INTO todos(title,plan_date,source_type,source_id,project_id,due_date,sort_order)
                              VALUES(?,?,?,?,?,?,0)`)
      .run(stage.name, plan, 'stage', stage.id, stage.project_id, stage.plan_date);
    return { id: Number(r.lastInsertRowid), duplicated: false };
  });

  // 编辑/完成/改期（FR-PLAN-04/07）
  app.patch('/api/todos/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const t = app.db.prepare(`SELECT * FROM todos WHERE id=?`).get(id);
    if (!t) return reply.code(404).send({ error: '事项不存在' });
    const b = req.body || {};
    const next = {
      title: b.title !== undefined ? String(b.title).trim() : t.title,
      plan_date: b.plan_date !== undefined ? b.plan_date : t.plan_date,
      done: b.done !== undefined ? (b.done ? 1 : 0) : t.done,
    };
    if (next.plan_date && !d.isValidDate(next.plan_date)) return reply.code(400).send({ error: '日期格式不正确' });
    const doneAt = b.done ? (t.done_at || d.nowStr()) : null;
    app.db.prepare(`UPDATE todos SET title=?,plan_date=?,done=?,done_at=? WHERE id=?`)
      .run(next.title, next.plan_date, next.done, doneAt, id);
    if (t.source_type === 'stage') completeStageTodo(app.db, t, b.done === true);
    return { ok: true };
  });

  // 单条顺延到明天（FR-PLAN-05 / C1）
  app.post('/api/todos/:id/postpone', async (req, reply) => {
    const id = Number(req.params.id);
    const t = app.db.prepare(`SELECT * FROM todos WHERE id=?`).get(id);
    if (!t) return reply.code(404).send({ error: '事项不存在' });
    app.db.prepare(`UPDATE todos SET plan_date=? WHERE id=?`).run(d.addDays(d.today(), 1), id);
    return { ok: true };
  });

  // 一键顺延全部（FR-PLAN-05 / C1：今天及更早的未完成 -> 明天；未来事项不动）
  app.post('/api/todos/postpone-all', async () => {
    const today = d.today();
    const tomorrow = d.addDays(today, 1);
    const r = app.db.prepare(`UPDATE todos SET plan_date=? WHERE done=0 AND plan_date <= ?`).run(tomorrow, today);
    return { ok: true, moved: r.changes };
  });

  // 删除（FR-PLAN-07）
  app.delete('/api/todos/:id', async (req, reply) => {
    app.db.prepare(`DELETE FROM todos WHERE id=?`).run(Number(req.params.id));
    return { ok: true };
  });
};

module.exports = { routes };
