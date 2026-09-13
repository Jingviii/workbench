'use strict';

// 进度节点（FR-STG-01~06 / AC-3.8 改日期同步 Todo 属阶段4 由 todos 路由处理）

const d = require('../lib/date.js');

const routes = async (app) => {
  // 新增节点（FR-STG-04）
  app.post('/api/projects/:id/stages', async (req, reply) => {
    const id = Number(req.params.id);
    const p = app.db.prepare(`SELECT * FROM projects WHERE id=?`).get(id);
    if (!p || p.deleted_at) return reply.code(404).send({ error: '项目不存在' });
    const b = req.body || {};
    if (!b.name || !String(b.name).trim()) return reply.code(400).send({ error: '节点名称必填' });
    if (b.plan_date && !d.isValidDate(b.plan_date)) return reply.code(400).send({ error: '计划日期格式不正确' });
    const maxSeq = app.db.prepare(`SELECT COALESCE(MAX(seq),0) m FROM stages WHERE project_id=?`).get(id).m;
    const r = app.db.prepare(`INSERT INTO stages(project_id,name,seq,plan_date,status,is_key,remark)
                              VALUES(?,?,?,?,?,?,?)`).run(id, b.name.trim(), maxSeq + 1, b.plan_date || null, '未开始', b.is_key ? 1 : 0, b.remark || null);
    return { id: Number(r.lastInsertRowid) };
  });

  // 编辑节点：改日期 / 标记完成 / 改名（FR-STG-02/03）
  app.patch('/api/stages/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const s = app.db.prepare(`SELECT * FROM stages WHERE id=?`).get(id);
    if (!s) return reply.code(404).send({ error: '节点不存在' });
    const b = req.body || {};
    const now = d.nowStr();
    const next = {
      name: b.name !== undefined ? String(b.name).trim() : s.name,
      plan_date: b.plan_date !== undefined ? b.plan_date : s.plan_date,
      status: b.status !== undefined ? b.status : s.status,
      actual_date: b.actual_date !== undefined ? b.actual_date : s.actual_date,
      remark: b.remark !== undefined ? (b.remark || null) : (s.remark || null),
    };
    if (!next.name) return reply.code(400).send({ error: '节点名称必填' });
    if (next.plan_date && !d.isValidDate(next.plan_date)) return reply.code(400).send({ error: '计划日期格式不正确' });
    // 状态与完成日期联动
    if (b.status === '已完成' && !next.actual_date) next.actual_date = d.today();
    if (b.status === '进行中' || b.status === '未开始') next.actual_date = null;
    app.db.prepare(`UPDATE stages SET name=?,plan_date=?,status=?,actual_date=?,remark=? WHERE id=?`)
      .run(next.name, next.plan_date, next.status, next.actual_date, next.remark, id);
    // 运行规则：后置节点标记为「已完成」时，所有前置节点自动标记为「已完成」，
    // 但 actual_date 留空（保留原有值，无值则为 null），需用户手动编辑。
    if (next.status === '已完成') {
      const prevs = app.db.prepare(`SELECT id FROM stages WHERE project_id=? AND seq < ? AND status <> '已完成'`).all(s.project_id, s.seq);
      for (const prev of prevs) {
        app.db.prepare(`UPDATE stages SET status='已完成' WHERE id=?`).run(prev.id);
      }
    }
    // 若该节点是项目当前阶段且被标记完成，推进 current_stage 到下一未完成阶段（R1 简化）。
    // 注意：不再自动把项目状态改成「已完成」——状态一律手动切换，由运行规则校验（PATCH /api/projects）。
    const proj = app.db.prepare(`SELECT * FROM projects WHERE id=?`).get(s.project_id);
    if (proj && proj.current_stage_id === id && next.status === '已完成') {
      const nxt = app.db.prepare(`SELECT * FROM stages WHERE project_id=? AND seq > ? AND status <> '已完成' ORDER BY seq LIMIT 1`)
        .get(s.project_id, s.seq);
      if (nxt) app.db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(nxt.id, s.project_id);
    }
    return { ok: true };
  });

  // 删除节点（FR-STG-04）
  app.delete('/api/stages/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const s = app.db.prepare(`SELECT * FROM stages WHERE id=?`).get(id);
    if (!s) return reply.code(404).send({ error: '节点不存在' });
    app.db.prepare(`DELETE FROM stages WHERE id=?`).run(id);
    // 若删除的是当前阶段，指回第一个未完成阶段
    const proj = app.db.prepare(`SELECT * FROM projects WHERE id=?`).get(s.project_id);
    if (proj && proj.current_stage_id === id) {
      const nxt = app.db.prepare(`SELECT * FROM stages WHERE project_id=? ORDER BY seq LIMIT 1`).get(s.project_id);
      app.db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(nxt ? nxt.id : null, s.project_id);
    }
    return { ok: true };
  });
};

module.exports = { routes };
