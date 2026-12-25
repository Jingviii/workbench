'use strict';

// 进度阶段（FR-STG-01~06 / AC-3.8 改日期同步 Todo 属阶段4 由 todos 路由处理）

const d = require('../lib/date.js');
const activity = require('../lib/activity.js');

const routes = async (app) => {
  // 新增阶段（FR-STG-04）
  app.post('/api/projects/:id/stages', async (req, reply) => {
    const id = Number(req.params.id);
    const p = app.db.prepare(`SELECT * FROM projects WHERE id=?`).get(id);
    if (!p || p.deleted_at) return reply.code(404).send({ error: '项目不存在' });
    const b = req.body || {};
    if (!b.name || !String(b.name).trim()) return reply.code(400).send({ error: '阶段名称必填' });
    if (b.plan_date && !d.isValidDate(b.plan_date)) return reply.code(400).send({ error: '计划日期格式不正确' });
    const maxSeq = app.db.prepare(`SELECT COALESCE(MAX(seq),0) m FROM stages WHERE project_id=?`).get(id).m;
    const r = app.db.prepare(`INSERT INTO stages(project_id,name,seq,plan_date,status,is_key,remark)
                              VALUES(?,?,?,?,?,?,?)`).run(id, b.name.trim(), maxSeq + 1, b.plan_date || null, '未开始', b.is_key ? 1 : 0, b.remark || null);
    const sid = Number(r.lastInsertRowid);
    activity.log(app.db, id, 'stage', `新增阶段「${b.name.trim()}」`, { mergeKey: `stage:${sid}`, mergeSec: activity.MERGE_SEC });
    return { id: sid };
  });

  // 编辑阶段：改日期 / 标记状态（未开始/进行中/已完成） / 改名（FR-STG-02/03）
  app.patch('/api/stages/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const s = app.db.prepare(`SELECT * FROM stages WHERE id=?`).get(id);
    if (!s) return reply.code(404).send({ error: '阶段不存在' });
    const b = req.body || {};
    const now = d.nowStr();
    const next = {
      name: b.name !== undefined ? String(b.name).trim() : s.name,
      plan_date: b.plan_date !== undefined ? b.plan_date : s.plan_date,
      status: b.status !== undefined ? b.status : s.status,
      actual_date: b.actual_date !== undefined ? b.actual_date : s.actual_date,
      remark: b.remark !== undefined ? (b.remark || null) : (s.remark || null),
    };
    if (!next.name) return reply.code(400).send({ error: '阶段名称必填' });
    if (next.plan_date && !d.isValidDate(next.plan_date)) return reply.code(400).send({ error: '计划日期格式不正确' });

    // 规则：上一阶段未完成不能开始下一阶段——切到「进行中」时，前置阶段必须全部「已完成」
    if (next.status === '进行中' && s.status !== '进行中') {
      const unfinishedPrev = app.db.prepare(
        `SELECT COUNT(*) c FROM stages WHERE project_id=? AND seq < ? AND status <> '已完成'`
      ).get(s.project_id, s.seq).c;
      if (unfinishedPrev > 0) {
        return reply.code(400).send({ error: '前置阶段尚未完成，不能开始本阶段' });
      }
      // 规则：同一项目不能同时有两个「进行中」——把其他进行中的阶段重置为未开始
      app.db.prepare(`UPDATE stages SET status='未开始', actual_date=NULL
                      WHERE project_id=? AND id <> ? AND status='进行中'`).run(s.project_id, id);
    }

    // 状态与完成日期联动：点「完成」按钮时自动记当天；填日期则用填的值
    if (next.status === '已完成' && !next.actual_date) next.actual_date = d.today();
    if (next.status === '进行中' || next.status === '未开始') next.actual_date = null;

    app.db.prepare(`UPDATE stages SET name=?,plan_date=?,status=?,actual_date=?,remark=? WHERE id=?`)
      .run(next.name, next.plan_date, next.status, next.actual_date, next.remark, id);

    // 阶段变更日志：状态变化优先；否则记录改名/计划日期/完成日期/备注（同阶段 10 分钟内合并为最终一条）
    let stageDetail = null;
    if (next.status !== s.status) {
      if (next.status === '已完成') stageDetail = `「${next.name}」阶段完成`;
      else if (next.status === '进行中') stageDetail = `「${next.name}」阶段进行中`;
      else stageDetail = `「${next.name}」阶段重置为未开始`;
    } else {
      const parts = [];
      if (next.name !== s.name) parts.push(`改名为「${next.name}」`);
      if (next.plan_date !== s.plan_date) parts.push(`计划日期 ${next.plan_date || '清空'}`);
      if (next.actual_date !== s.actual_date) parts.push(`完成日期 ${next.actual_date || '清空'}`);
      if ((next.remark || '') !== (s.remark || '')) parts.push('备注');
      if (parts.length) stageDetail = `修改阶段「${next.name}」：${parts.join('、')}`;
    }
    if (stageDetail) {
      activity.log(app.db, s.project_id, 'stage', stageDetail, { mergeKey: `stage:${id}`, mergeSec: activity.MERGE_SEC });
    }

    // 应完成日期与初稿计划日期双向同步：改了初稿的 plan_date → 同步项目的 deadline_date
    if (s.name === '初稿' && b.plan_date !== undefined) {
      app.db.prepare(`UPDATE projects SET deadline_date=? WHERE id=?`).run(next.plan_date, s.project_id);
    }

    // 规则：后置阶段完成联动前置——仅当用户明确填写实际完成日期时触发。
    // 将该阶段之前所有未完成阶段标记为「已完成」，但完成日期留空，需手动补充。
    // （点「完成」按钮不触发此联动，仅正常推进当前阶段）
    const explicitDate = b.actual_date !== undefined && b.actual_date;
    if (next.status === '已完成' && explicitDate) {
      const prevs = app.db.prepare(`SELECT id FROM stages WHERE project_id=? AND seq < ? AND status <> '已完成'`).all(s.project_id, s.seq);
      for (const prev of prevs) {
        app.db.prepare(`UPDATE stages SET status='已完成' WHERE id=?`).run(prev.id);
      }
    }

    // 撤销（已完成 → 未开始）：该阶段重置为未开始，后续阶段全部重置为未开始，current_stage 指回本阶段
    if (s.status === '已完成' && next.status === '未开始') {
      app.db.prepare(`UPDATE stages SET status='未开始', actual_date=NULL WHERE project_id=? AND seq > ?`).run(s.project_id, s.seq);
      app.db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(id, s.project_id);
    }

    // 完成后重新定位 current_stage_id：指向第一个未完成阶段；全部完成则指向最后一个阶段
    // （解决：完成非当前阶段时 current_stage 不更新、全部完成后停在中间阶段的问题）
    if (next.status === '已完成' || (s.status === '已完成' && next.status === '未开始')) {
      const nxt = app.db.prepare(
        `SELECT id FROM stages WHERE project_id=? AND status <> '已完成' ORDER BY seq LIMIT 1`
      ).get(s.project_id);
      if (nxt) {
        app.db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(nxt.id, s.project_id);
      } else {
        const last = app.db.prepare(
          `SELECT id FROM stages WHERE project_id=? ORDER BY seq DESC LIMIT 1`
        ).get(s.project_id);
        if (last) app.db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(last.id, s.project_id);
      }
    }
    return { ok: true };
  });

  // 删除阶段（FR-STG-04）
  app.delete('/api/stages/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const s = app.db.prepare(`SELECT * FROM stages WHERE id=?`).get(id);
    if (!s) return reply.code(404).send({ error: '阶段不存在' });
    app.db.prepare(`DELETE FROM stages WHERE id=?`).run(id);
    activity.log(app.db, s.project_id, 'stage', `删除阶段「${s.name}」`, { mergeKey: `stage:${id}`, mergeSec: activity.MERGE_SEC });
    // 删除后重新定位 current_stage_id：指向第一个未完成阶段；全部完成则指向最后一个阶段
    const nxt = app.db.prepare(
      `SELECT id FROM stages WHERE project_id=? AND status <> '已完成' ORDER BY seq LIMIT 1`
    ).get(s.project_id);
    if (nxt) {
      app.db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(nxt.id, s.project_id);
    } else {
      const last = app.db.prepare(
        `SELECT id FROM stages WHERE project_id=? ORDER BY seq DESC LIMIT 1`
      ).get(s.project_id);
      app.db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(last ? last.id : null, s.project_id);
    }
    return { ok: true };
  });
};

module.exports = { routes };
