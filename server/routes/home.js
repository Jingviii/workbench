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

// 首页自定义卡片：只在白名单字段上按值统计项目数（不含坏账/已删）
const CARD_FIELDS = ['project_type', 'status', 'source', 'region', 'stage'];
function cardCount(app, c) {
  if (c.field === 'stage') {
    // 进度节点：统计当前停留在该节点（current_stage）且未完成的项目
    return app.db.prepare(`SELECT COUNT(*) c FROM projects p
      LEFT JOIN stages s ON s.id = p.current_stage_id
      WHERE p.deleted_at IS NULL AND p.is_bad_debt=0 AND p.status NOT IN ('已完结','已终止') AND s.name=?`).get(c.value).c;
  }
  const col = CARD_FIELDS.includes(c.field) ? c.field : 'status';
  return app.db.prepare(`SELECT COUNT(*) c FROM projects
                         WHERE deleted_at IS NULL AND is_bad_debt=0 AND ${col}=?`).get(c.value).c;
}
function listCards(app) {
  return app.db.prepare(`SELECT * FROM custom_cards ORDER BY sort_order, id`).all()
    .map((c) => ({ id: c.id, name: c.name, field: c.field, value: c.value, count: cardCount(app, c) }));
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
    const groups = groupTodos(items, today);
    // 今天已完成的事项：勾选后不消失，归入"已完成"组（可再取消）
    groups.done = app.db.prepare(`
      SELECT t.*, p.name AS project_name FROM todos t
      LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.done=1 AND t.plan_date=? ORDER BY t.sort_order, t.id`).all(today)
      .map((t) => ({ ...t, deferred_days: 0 }));

    // 4 张数字卡
    const inProgress = app.db.prepare(`SELECT COUNT(*) c FROM projects WHERE deleted_at IS NULL AND status='进行中'`).get().c;
    const fees = app.db.prepare(`SELECT f.id, f.project_id, f.fee_cents FROM fees f JOIN projects p ON p.id=f.project_id WHERE p.deleted_at IS NULL`).all();
    const payments = app.db.prepare(`
      SELECT pm.fee_id, pm.amount_cents FROM payments pm
      JOIN fees f ON f.id=pm.fee_id JOIN projects p ON p.id=f.project_id WHERE p.deleted_at IS NULL`).all();
    const badMap = new Map(app.db.prepare(`SELECT id, is_bad_debt FROM projects WHERE deleted_at IS NULL`).all().map((r) => [r.id, r.is_bad_debt === 1]));
    const totals = totalsByProject(fees, payments, badMap);

    // 缺资料项目：只统计未删除项目（否则回收站里的项目资料会虚增数量）
    const missingDocs = app.db.prepare(`
      SELECT COUNT(DISTINCT di.project_id) c FROM doc_items di
      JOIN projects p ON p.id = di.project_id
      WHERE di.is_required=1 AND di.received=0 AND p.deleted_at IS NULL`).get().c;

    // 超期预警：
    // - 有初稿节点：初稿已完成 → 不算超期；初稿未完成且过了应完成日 → 超期
    // - 无初稿节点：所有阶段完成 → 不算超期；有未完成阶段且过了应完成日 → 超期
    const hasChugao = `EXISTS(SELECT 1 FROM stages st WHERE st.project_id=p.id AND st.name='初稿')`;
    const chugaoDone = `EXISTS(SELECT 1 FROM stages st WHERE st.project_id=p.id AND st.name='初稿' AND st.status='已完成')`;
    const hasUnfinished = `EXISTS(SELECT 1 FROM stages st WHERE st.project_id=p.id AND st.status != '已完成')`;
    const notDone = `((${hasChugao} AND NOT ${chugaoDone}) OR (NOT ${hasChugao} AND ${hasUnfinished}))`;
    const alertBound = d.addDays(today, 7);
    const alertOverdue = app.db.prepare(
      `SELECT COUNT(*) c FROM projects p WHERE p.deleted_at IS NULL AND p.is_bad_debt=0
         AND p.deadline_date IS NOT NULL AND p.deadline_date < ? AND ${notDone}`).get(today).c;
    const alertDue7 = app.db.prepare(
      `SELECT COUNT(*) c FROM projects p WHERE p.deleted_at IS NULL AND p.is_bad_debt=0
         AND p.deadline_date IS NOT NULL AND p.deadline_date >= ? AND p.deadline_date <= ? AND ${notDone}`)
      .get(today, alertBound).c;
    const pendingSettle = app.db.prepare(
      `SELECT COUNT(*) c FROM projects p WHERE p.deleted_at IS NULL AND p.is_bad_debt=0 AND p.status='待结算'`).get().c;
    const pendingPause = app.db.prepare(
      `SELECT COUNT(*) c FROM projects p WHERE p.deleted_at IS NULL AND p.is_bad_debt=0 AND p.status='暂停中'`).get().c;
    // 待存档：项目状态为「待存档」
    const toArchive = app.db.prepare(
      `SELECT COUNT(*) c FROM projects p WHERE p.deleted_at IS NULL AND p.is_bad_debt=0 AND p.status='待存档'`).get().c;

    // 即将到来的生活事件（超级日历，未来 30 天内最多 5 条）
    const lifeRows = app.db.prepare(
      `SELECT le.*, lc.color AS color FROM life_events le
       LEFT JOIN life_categories lc ON lc.name = le.category
       WHERE le.deleted_at IS NULL ORDER BY le.event_date, le.sort_order, le.id`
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
      groups,
      stats: {
        in_progress: inProgress,
        total_receivable: totals.receivable,      // 合计应收（不含坏账）
        total_unpaid: totals.unpaid,              // 未收合计（不含坏账）
        missing_docs: missingDocs,
        alert_overdue: alertOverdue,              // 已超期项目数
        alert_due7: alertDue7,                    // 到期 7 天及7天内项目数
        pending_settle: pendingSettle,            // 待结算项目数
        pending_pause: pendingPause,              // 暂停中项目数
        to_archive: toArchive,                    // 待存档项目数
      },
      customCards: listCards(app),                // 首页自定义数据卡片
      recent: activity.recent(app.db),
      lifeUpcoming,                               // 超级日历·即将到来
    };
  });

  // ---------- 首页自定义数据卡片 ----------
  app.post('/api/custom-cards', async (req, reply) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const field = String(b.field || '').trim();
    const value = String(b.value || '').trim();
    if (!name || !value) return reply.code(400).send({ error: '卡片名称和匹配值必填' });
    if (!CARD_FIELDS.includes(field)) return reply.code(400).send({ error: '字段不受支持' });
    const max = app.db.prepare(`SELECT COALESCE(MAX(sort_order), -1) m FROM custom_cards`).get().m;
    const r = app.db.prepare(`INSERT INTO custom_cards(name, field, value, sort_order, created_at)
                              VALUES(?,?,?,?,?)`).run(name, field, value, max + 1, d.nowStr());
    return { ok: true, id: Number(r.lastInsertRowid) };
  });
  app.get('/api/custom-cards', async () => ({ items: listCards(app) }));
  app.patch('/api/custom-cards/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const row = app.db.prepare(`SELECT * FROM custom_cards WHERE id=?`).get(id);
    if (!row) return reply.code(404).send({ error: '卡片不存在' });
    const b = req.body || {};
    const name = b.name !== undefined ? String(b.name).trim() : row.name;
    const field = b.field !== undefined ? String(b.field).trim() : row.field;
    const value = b.value !== undefined ? String(b.value).trim() : row.value;
    if (!name || !value) return reply.code(400).send({ error: '卡片名称和匹配值必填' });
    if (!CARD_FIELDS.includes(field)) return reply.code(400).send({ error: '字段不受支持' });
    app.db.prepare(`UPDATE custom_cards SET name=?, field=?, value=? WHERE id=?`).run(name, field, value, id);
    return { ok: true };
  });
  app.delete('/api/custom-cards/:id', async (req) => {
    app.db.prepare(`DELETE FROM custom_cards WHERE id=?`).run(Number(req.params.id));
    return { ok: true };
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
  app.put('/api/notes/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const c = String((req.body || {}).content || '').trim();
    if (!c) return reply.code(400).send({ error: '备忘内容不能为空' });
    if (c.length > 500) return reply.code(400).send({ error: '备忘不超过 500 字' });
    app.db.prepare(`UPDATE notes SET content=? WHERE id=?`).run(c, id);
    return { ok: true };
  });
};

module.exports = { routes };
