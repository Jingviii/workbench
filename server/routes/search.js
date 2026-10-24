'use strict';

// 全局搜索：搜索「全部数据字段」，每条结果只给 来源标签 + 命中片段 + 跳转目标
// 前端不再拼装台账信息（编号/类型/状态等），只负责展示 [来源] 命中句

/** 取关键词附近的上下文（前后各 24 字），便于一眼看出为什么命中 */
function snippet(text, q, len = 24) {
  const s = String(text ?? '');
  const i = s.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return s.slice(0, len * 2);
  const start = Math.max(0, i - len);
  const end = Math.min(s.length, i + q.length + len);
  return (start > 0 ? '…' : '') + s.slice(start, end) + (end < s.length ? '…' : '');
}

/** 剥掉 HTML 标签（备忘等字段已改存富文本，搜索/片段展示需去标签） */
function stripHtml(s) {
  return String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

const routes = async (app) => {
  app.get('/api/search', async (req) => {
    const q = String((req.query.q) || '').trim();
    if (!q) return { results: [] };
    const like = `%${q}%`;
    const out = [];

    // 统一的收集器：kind=来源标签，text=命中片段，target=跳转 hash，group=工作/生活
    const push = (group, kind, text, target) => {
      out.push({ group, kind, text: snippet(text, q), target });
    };

    // ---------- 工作：项目本体各字段（用 SQL LIKE 过滤，避免整表载入内存） ----------
    const projFields = [
      ['code', '项目编号'], ['name', '项目名称'], ['project_type', '项目类型'],
      ['report_no', '报告文号'], ['region', '项目区域'], ['source', '来源'],
      ['client_unit', '委托单位'], ['build_unit', '建设单位'], ['construct_unit', '施工单位'],
      ['remark', '项目备注'], ['notes', '项目备忘'], ['status', '状态'],
    ];
    const projCols = projFields.map(([f]) => f);
    const projWhere = projCols.map((c) => `${c} LIKE ?`).join(' OR ');
    const projArgs = projCols.map(() => like);
    const projs = app.db.prepare(
      `SELECT * FROM projects WHERE deleted_at IS NULL AND (${projWhere}) LIMIT 50`
    ).all(...projArgs);
    for (const p of projs) {
      for (const [f, label] of projFields) {
        const v = p[f];
        if (v == null) continue;
        // 备忘已存富文本 HTML，剥标签后再匹配与展示
        const s = f === 'notes' ? stripHtml(v) : String(v);
        if (s.toLowerCase().includes(q.toLowerCase())) {
          push('工作', `${label} · ${p.name}`, s, `#/projects/${p.id}/overview`);
          break;
        }
      }
    }

    // ---------- 工作：项目子表 ----------
    // 进度阶段备注
    for (const r of app.db.prepare(`SELECT s.*, p.name AS pname FROM stages s JOIN projects p ON p.id=s.project_id
      WHERE p.deleted_at IS NULL AND s.remark LIKE ? LIMIT 20`).all(like)) {
      push('工作', `阶段备注 · ${r.pname}`, r.remark, `#/projects/${r.project_id}/stages`);
    }
    // 资料清单
    for (const r of app.db.prepare(`SELECT d.*, p.name AS pname FROM doc_items d JOIN projects p ON p.id=d.project_id
      WHERE p.deleted_at IS NULL AND (d.name LIKE ? OR d.from_whom LIKE ? OR d.remark LIKE ?) LIMIT 20`).all(like, like, like)) {
      const hit = [r.name, r.from_whom, r.remark].find((x) => x && String(x).toLowerCase().includes(q.toLowerCase())) || r.name;
      push('工作', `资料清单 · ${r.pname}`, hit, `#/projects/${r.project_id}/docs`);
    }
    // 往来记录
    for (const r of app.db.prepare(`SELECT c.*, p.name AS pname FROM correspondences c JOIN projects p ON p.id=c.project_id
      WHERE p.deleted_at IS NULL AND (c.summary LIKE ? OR c.counterpart LIKE ? OR c.channel LIKE ? OR c.direction LIKE ?) LIMIT 20`).all(like, like, like, like)) {
      const hit = [r.summary, r.counterpart, r.channel, r.direction].find((x) => x && String(x).toLowerCase().includes(q.toLowerCase())) || r.summary;
      push('工作', `往来记录 · ${r.pname}`, hit, `#/projects/${r.project_id}/docs`);
    }
    // 联系人
    for (const r of app.db.prepare(`SELECT ct.*, p.name AS pname FROM contacts ct JOIN projects p ON p.id=ct.project_id
      WHERE p.deleted_at IS NULL AND (ct.name LIKE ? OR ct.unit LIKE ? OR ct.role LIKE ? OR ct.phone LIKE ? OR ct.wechat LIKE ? OR ct.email LIKE ?) LIMIT 20`).all(like, like, like, like, like, like)) {
      const hit = [r.name, r.unit, r.role, r.phone, r.wechat, r.email].find((x) => x && String(x).toLowerCase().includes(q.toLowerCase())) || r.name;
      push('工作', `联系人 · ${r.pname}`, hit, `#/projects/${r.project_id}/docs`);
    }
    // 其他专业经办
    for (const r of app.db.prepare(`SELECT h.*, p.name AS pname FROM other_handlers h JOIN projects p ON p.id=h.project_id
      WHERE p.deleted_at IS NULL AND (h.handler_name LIKE ? OR h.major_type LIKE ? OR h.remark LIKE ?) LIMIT 20`).all(like, like, like)) {
      const hit = [r.handler_name, r.major_type, r.remark].find((x) => x && String(x).toLowerCase().includes(q.toLowerCase())) || r.handler_name;
      push('工作', `专业经办 · ${r.pname}`, hit, `#/projects/${r.project_id}/ops`);
    }
    // 费用 / 收款流水
    for (const r of app.db.prepare(`SELECT f.*, p.name AS pname FROM fees f JOIN projects p ON p.id=f.project_id
      WHERE p.deleted_at IS NULL AND (f.fee_name LIKE ? OR f.remark LIKE ?) LIMIT 20`).all(like, like)) {
      const hit = [r.fee_name, r.remark].find((x) => x && String(x).toLowerCase().includes(q.toLowerCase())) || r.fee_name;
      push('工作', `收费 · ${r.pname}`, hit, `#/projects/${r.project_id}/ops`);
    }
    for (const r of app.db.prepare(`SELECT pm.*, p.id AS pid, p.name AS pname FROM payments pm
      JOIN fees f ON f.id=pm.fee_id JOIN projects p ON p.id=f.project_id
      WHERE p.deleted_at IS NULL AND (pm.method LIKE ? OR pm.remark LIKE ?) LIMIT 20`).all(like, like)) {
      const hit = [r.method, r.remark].find((x) => x && String(x).toLowerCase().includes(q.toLowerCase())) || r.method;
      push('工作', `收款流水 · ${r.pname}`, hit, `#/projects/${r.pid}/ops`);
    }
    // 附件（文件名 + 分类）
    for (const r of app.db.prepare(`SELECT a.*, p.name AS pname FROM attachments a JOIN projects p ON p.id=a.project_id
      WHERE p.deleted_at IS NULL AND (a.file_name LIKE ? OR a.category LIKE ?) LIMIT 20`).all(like, like)) {
      const hit = [r.file_name, r.category].find((x) => x && String(x).toLowerCase().includes(q.toLowerCase())) || r.file_name;
      push('工作', `附件 · ${r.pname}`, hit, `#/projects/${r.project_id}/docs`);
    }
    // 日程计划事项
    for (const r of app.db.prepare(`SELECT * FROM todos WHERE title LIKE ? ORDER BY plan_date DESC LIMIT 10`).all(like)) {
      push('工作', '日程计划', r.title, '#/plan');
    }
    // 快速备忘
    for (const r of app.db.prepare(`SELECT * FROM notes WHERE content LIKE ? ORDER BY id DESC LIMIT 10`).all(like)) {
      push('工作', '快速备忘', r.content, '#/home');
    }

    // ---------- 生活 ----------
    for (const r of app.db.prepare(`SELECT * FROM life_events WHERE deleted_at IS NULL AND (title LIKE ? OR note LIKE ? OR category LIKE ?) LIMIT 10`).all(like, like, like)) {
      const hit = [r.title, r.note, r.category].find((x) => x && String(x).toLowerCase().includes(q.toLowerCase())) || r.title;
      push('生活', '超级日历', hit, '#/super-calendar');
    }
    for (const r of app.db.prepare(`SELECT * FROM fitness_plans WHERE archived=0 AND (name LIKE ? OR detail LIKE ?) LIMIT 10`).all(like, like)) {
      const hit = [r.name, r.detail].find((x) => x && String(x).toLowerCase().includes(q.toLowerCase())) || r.name;
      push('生活', '健身计划', hit, '#/fitness');
    }
    for (const r of app.db.prepare(`SELECT * FROM leisure_trips WHERE (title LIKE ? OR companions LIKE ? OR transport LIKE ? OR plan_txt LIKE ? OR note LIKE ?) LIMIT 10`).all(like, like, like, like, like)) {
      const hit = [r.title, r.companions, r.transport, r.plan_txt, r.note].find((x) => x && String(x).toLowerCase().includes(q.toLowerCase())) || r.title;
      push('生活', '出游', hit, '#/leisure');
    }
    for (const r of app.db.prepare(`SELECT * FROM leisure_rewards WHERE (reward LIKE ? OR condition_txt LIKE ? OR note LIKE ?) LIMIT 10`).all(like, like, like)) {
      const hit = [r.reward, r.condition_txt, r.note].find((x) => x && String(x).toLowerCase().includes(q.toLowerCase())) || r.reward;
      push('生活', '奖励', hit, '#/leisure');
    }

    // ---------- 家庭：资产 / 保质期 / 健康 ----------
    for (const r of app.db.prepare(`SELECT * FROM assets WHERE archived=0 AND (name LIKE ? OR location LIKE ? OR note LIKE ?) LIMIT 10`).all(like, like, like)) {
      const hit = [r.name, r.location, r.note].find((x) => x && String(x).toLowerCase().includes(q.toLowerCase())) || r.name;
      push('生活', `家居资产 · ${r.name}`, hit, `#/family/asset/${r.id}`);
    }
    for (const r of app.db.prepare(`SELECT * FROM asset_expiry WHERE (name LIKE ? OR location LIKE ? OR note LIKE ? OR category LIKE ?) LIMIT 10`).all(like, like, like, like)) {
      const hit = [r.name, r.location, r.note, r.category].find((x) => x && String(x).toLowerCase().includes(q.toLowerCase())) || r.name;
      push('生活', `保质期 · ${r.expire_date}`, hit, '#/family/expiry');
    }
    for (const r of app.db.prepare(`SELECT * FROM health_people WHERE (name LIKE ? OR relation LIKE ? OR note LIKE ? OR blood_type LIKE ?) LIMIT 10`).all(like, like, like, like)) {
      const hit = [r.name, r.relation, r.note, r.blood_type].find((x) => x && String(x).toLowerCase().includes(q.toLowerCase())) || r.name;
      push('生活', `健康成员 · ${r.name}`, hit, `#/health/person/${r.id}/overview`);
    }

    // 工作类排在生活类前面
    out.sort((a, b) => (a.group === b.group ? 0 : (a.group === '工作' ? -1 : 1)));
    return { q, results: out.slice(0, 60) };
  });
};

module.exports = { routes };
