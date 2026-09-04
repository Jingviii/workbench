'use strict';

// 首页聚合（FR-HOME-*）+ 快速备忘（FR-HOME-04）
// 数字卡口径：合计应收/未收合计 均排除坏账（PRD 3.1 / 7.8）

const d = require('../lib/date.js');
const activity = require('../lib/activity.js');
const { feeSummary, totalsByProject } = require('../lib/fee.js');

function groupTodos(items, today) {
  const groups = { overdue: [], duetoday: [], manual: [], deferred: [] };
  for (const t of items) {
    if (t.source_type === 'stage') {
      if (t.due_date && t.due_date < today) groups.overdue.push(t);
      else if (t.due_date === today) groups.duetoday.push(t);
      else groups.manual.push(t); // 无期限或未来的节点事项归入普通组
    } else {
      if (t.plan_date < today) groups.deferred.push(t);
      else groups.manual.push(t);
    }
  }
  return groups;
}

const routes = async (app) => {
  app.get('/api/home/summary', async () => {
    const today = d.today();

    // 今日要处理（含顺延）
    const todos = app.db.prepare(`
      SELECT t.*, p.name AS project_name
      FROM todos t LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.done=0 AND t.plan_date <= ? AND (p.deleted_at IS NULL OR t.project_id IS NULL)
      ORDER BY t.plan_date, t.sort_order, t.id`).all(today);
    const items = todos.map((t) => ({
      ...t,
      deferred_days: t.plan_date < today ? d.diffDays(t.plan_date, today) : 0,
    }));

    // 4 张数字卡
    const inProgress = app.db.prepare(`SELECT COUNT(*) c FROM projects WHERE deleted_at IS NULL AND status='进行中'`).get().c;
    const fees = app.db.prepare(`SELECT f.id, f.project_id, f.fee_cents FROM fees f JOIN projects p ON p.id=f.project_id WHERE p.deleted_at IS NULL`).all();
    const payments = app.db.prepare(`
      SELECT pm.fee_id, pm.amount_cents FROM payments pm
      JOIN fees f ON f.id=pm.fee_id JOIN projects p ON p.id=f.project_id WHERE p.deleted_at IS NULL`).all();
    const badMap = new Map(app.db.prepare(`SELECT id, is_bad_debt FROM projects WHERE deleted_at IS NULL`).all().map((r) => [r.id, r.is_bad_debt === 1]));
    const totals = totalsByProject(fees, payments, badMap);

    const missingDocs = app.db.prepare(`SELECT COUNT(DISTINCT project_id) c FROM doc_items WHERE is_required=1 AND received=0`).get().c;

    // 即将到来的生活事件（超级日历，未来 30 天内最多 5 条）
    const lifeRows = app.db.prepare(
      `SELECT * FROM life_events WHERE deleted_at IS NULL ORDER BY event_date, sort_order, id`
    ).all();
    const lifeUpcoming = lifeRows
      .map((r) => {
        const { nextOccurrence } = require('./lifeEvents.js');
        return { ...r, ...nextOccurrence(r, today) };
      })
      .filter((x) => x.days_left !== null && x.days_left >= 0 && x.days_left <= 30)
      .sort((a, b) => a.days_left - b.days_left)
      .slice(0, 5);

    return {
      today,
      groups: groupTodos(items, today),
      stats: {
        in_progress: inProgress,
        total_receivable: totals.receivable,      // 合计应收（不含坏账）
        total_unpaid: totals.unpaid,              // 未收合计（不含坏账）
        missing_docs: missingDocs,
      },
      recent: activity.recent(app.db),
      lifeUpcoming,                               // 超级日历·即将到来
    };
  });

  // 快速备忘（FR-HOME-04）
  app.get('/api/notes', async () => {
    return { items: app.db.prepare(`SELECT * FROM notes ORDER BY created_at DESC, id DESC LIMIT 5`).all() };
  });
  app.get('/api/notes/all', async () => {
    return { items: app.db.prepare(`SELECT * FROM notes ORDER BY created_at DESC, id DESC`).all() };
  });
  app.post('/api/notes', async (req, reply) => {
    const b = req.body || {};
    const c = String(b.content || '').trim();
    if (!c) return reply.code(400).send({ error: '备忘内容不能为空' });
    if (c.length > 500) return reply.code(400).send({ error: '备忘不超过 500 字' });
    const r = app.db.prepare(`INSERT INTO notes(content,created_at) VALUES(?,?)`).run(c, d.nowStr());
    return { id: Number(r.lastInsertRowid) };
  });
  app.delete('/api/notes/:id', async (req, reply) => {
    app.db.prepare(`DELETE FROM notes WHERE id=?`).run(Number(req.params.id));
    return { ok: true };
  });
};

module.exports = { routes };
