'use strict';

// 项目台账：列表/搜索/筛选/排序/看板/CRUD/软删除/还原/阶段推进/坏账/补全/文号查重
// 对应 FR-PRJ-* / FR-DET-*（概览字段） / R14 / R15

const d = require('../lib/date.js');
const m = require('../lib/money.js');
const svc = require('../lib/projectService.js');
const activity = require('../lib/activity.js');
const { sanitizeHtml } = require('../lib/sanitize.js');

const SORTS = {
  entrust_date: 'entrust_date',
  deadline_date: 'deadline_date',
  audit_amount: 'audit_cents',
  region: 'region',
  created: 'id',
};

function mapProject(row, handlersMap) {
  const der = svc.derived(row, d.today());
  return {
    ...row,
    cut_cents: der.cut_cents,
    cut_rate: der.cut_rate,
    unit_price: der.unit_price,
    remaining_days: der.remaining_days,
    is_bad_debt: row.is_bad_debt === 1,
    handlers: handlersMap ? (handlersMap.get(row.id) || []) : undefined,
    handler_summary: handlersMap ? svc.handlerSummary(handlersMap.get(row.id) || []) : undefined,
  };
}

const routes = async (app) => {
  // ---------- 列表（FR-PRJ-01/05/06/07/08/12） ----------
  app.get('/api/projects', async (req) => {
    const q = req.query;
    const where = ['p.deleted_at IS NULL'];
    const params = [];
    const add = (sql, ...values) => { where.push(sql); params.push(...values); };

    if (q.q) {
      const like = `%${q.q}%`;
      add(`(p.name LIKE ? OR p.code LIKE ? OR p.report_no LIKE ? OR p.client_unit LIKE ?
            OR p.build_unit LIKE ? OR p.construct_unit LIKE ? OR p.region LIKE ? OR p.source LIKE ?
            OR p.id IN (SELECT project_id FROM other_handlers WHERE handler_name LIKE ? OR major_type LIKE ?))`,
        ...new Array(10).fill(like));
    }
    if (q.status) add('p.status = ?', q.status);
    if (q.type) add('p.project_type = ?', q.type);
    if (q.region) add('p.region = ?', q.region);
    // 来源：类别(公司/个人/其他) 与 具体名称 均支持多选
    const cats = [].concat(q.source_cats || []).filter(Boolean);
    if (cats.length) add(`p.source_category IN (${cats.map(() => '?').join(',')})`, ...cats);
    const names = [].concat(q.source_names || []).filter(Boolean);
    if (names.length) add(`p.source IN (${names.map(() => '?').join(',')})`, ...names);
    if (q.client) add('p.client_unit = ?', q.client);
    // 时间（接收年份）筛选：按 entrust_date 年份
    if (q.year) add(`substr(p.entrust_date,1,4) = ?`, q.year);
    // 坏账项目默认不出现在台账（2h），只在费用台账里呈现；API 保留 bad 参数以便费用台账复用
    if (q.bad === '1') where.push('p.is_bad_debt = 1');
    else if (q.bad === '0') where.push('p.is_bad_debt = 0');
    else where.push('p.is_bad_debt = 0');
    if (q.unpaid === '1') {
      where.push(`p.id IN (SELECT f.project_id FROM fees f GROUP BY f.project_id
            HAVING SUM(f.fee_cents) > COALESCE((SELECT SUM(pm.amount_cents) FROM payments pm
              JOIN fees f2 ON f2.id=pm.fee_id WHERE f2.project_id=f.project_id),0))`);
    }
    if (q.missing === '1') {
      where.push(`p.id IN (SELECT project_id FROM doc_items WHERE received=0)`);
    }
    // 超期预警：
    // - 有初稿节点：初稿已完成 → 不算超期；初稿未完成且过了应完成日 → 超期
    // - 无初稿节点：所有阶段完成 → 不算超期；有未完成阶段且过了应完成日 → 超期
    if (q.alert === '7d' || q.alert === 'overdue') {
      const hasChugao = `EXISTS(SELECT 1 FROM stages st WHERE st.project_id=p.id AND st.name='初稿')`;
      const chugaoDone = `EXISTS(SELECT 1 FROM stages st WHERE st.project_id=p.id AND st.name='初稿' AND st.status='已完成')`;
      const hasUnfinished = `EXISTS(SELECT 1 FROM stages st WHERE st.project_id=p.id AND st.status != '已完成')`;
      const notDone = `((${hasChugao} AND NOT ${chugaoDone}) OR (NOT ${hasChugao} AND ${hasUnfinished}))`;
      if (q.alert === '7d') {
        where.push(`p.deadline_date IS NOT NULL AND p.deadline_date >= ? AND p.deadline_date <= ? AND ${notDone}`);
        params.push(d.today(), d.addDays(d.today(), 7));
      } else {
        where.push(`p.deadline_date IS NOT NULL AND p.deadline_date < ? AND ${notDone}`);
        params.push(d.today());
      }
    }
    // 待存档：项目状态为「待存档」
    if (q.toarchive === '1') {
      where.push(`p.status='待存档'`);
    }
    // 本年已完成：所有阶段已完成 + 最后完成阶段实际日期在本年（与统计卡 yearDone 同口径）
    if (q.done === 'year') {
      const yNow = d.today().slice(0, 4);
      where.push(`(SELECT COUNT(*) FROM stages st WHERE st.project_id=p.id AND st.status <> '已完成') = 0
        AND substr((SELECT MAX(actual_date) FROM stages st WHERE st.project_id=p.id AND st.status='已完成'),1,4) = ?`);
      params.push(yNow);
    }
    // 已完结台账：只归"已完结/已终止"；主列表默认不含这两者
    const TERMINAL = ['已完结', '已终止'];
    if (q.archived === '1') {
      where.push(`p.status IN ('${TERMINAL.join("','")}')`);
    } else if (!q.status) {
      where.push(`p.status NOT IN ('${TERMINAL.join("','")}')`);
    }
    const whereSql = where.join(' AND ');
    let orderBy;
    if (!q.sort || q.sort === 'default') {
      // 默认排序：状态优先级（待接收→待结算）→ 同状态下阶段越早越靠前 →
      // 同阶段内临期（7天内）按应完成时间越临近越靠前 → 其余（已超期/无日期）按编号大到小
      const today = d.today();
      const today7 = d.addDays(today, 7);
      orderBy = `CASE p.status
          WHEN '待接收' THEN 1
          WHEN '进行中' THEN 2
          WHEN '暂停中' THEN 3
          WHEN '待存档' THEN 4
          WHEN '待结算' THEN 5
          ELSE 99
        END ASC,
        COALESCE(s.seq, 999999) ASC,
        CASE WHEN p.deadline_date IS NOT NULL AND p.deadline_date >= '${today}' AND p.deadline_date <= '${today7}' THEN 0 ELSE 1 END ASC,
        CASE WHEN p.deadline_date IS NOT NULL AND p.deadline_date >= '${today}' AND p.deadline_date <= '${today7}' THEN p.deadline_date END ASC,
        CAST(SUBSTR(p.code, INSTR(p.code, '-') + 1) AS INTEGER) DESC`;
    } else if (q.sort === 'code') {
      orderBy = `CAST(SUBSTR(p.code, INSTR(p.code, '-') + 1) AS INTEGER) DESC`;
    } else if (q.sort === 'entrust') {
      orderBy = `p.entrust_date DESC, p.id DESC`;
    } else if (q.sort === 'deadline') {
      orderBy = `CASE WHEN p.deadline_date IS NOT NULL THEN 0 ELSE 1 END, p.deadline_date ASC, p.id DESC`;
    } else if (q.sort === 'created') {
      orderBy = `p.id DESC`;
    } else {
      const sc = SORTS[q.sort] || 'entrust_date';
      const dir = q.dir === 'asc' ? 'ASC' : 'DESC';
      orderBy = `p.${sc} ${dir}, p.id DESC`;
    }
    const total = app.db.prepare(`SELECT COUNT(*) c FROM projects p WHERE ${whereSql}`).get(...params).c;

    const rows = app.db.prepare(`
      SELECT p.*, s.name AS current_stage_name, s.status AS current_stage_status,
        (SELECT COUNT(*) FROM doc_items di
          WHERE di.project_id = p.id AND di.received = 0) AS missing_docs,
        EXISTS(SELECT 1 FROM stages st WHERE st.project_id = p.id AND st.name = '初稿' AND st.status = '已完成') AS stage_done,
        (SELECT COUNT(*) FROM stages st WHERE st.project_id = p.id AND st.status <> '已完成') = 0 AS all_stages_done,
        (SELECT MAX(actual_date) FROM stages st WHERE st.project_id = p.id AND st.status = '已完成') AS last_stage_date
      FROM projects p
      LEFT JOIN stages s ON s.id = p.current_stage_id
      WHERE ${whereSql}
      ORDER BY ${orderBy}
    `).all(...params);

    const ids = rows.map((r) => r.id);
    const handlersMap = new Map();
    if (ids.length) {
      const hs = app.db.prepare(
        `SELECT * FROM other_handlers WHERE project_id IN (${ids.map(() => '?').join(',')}) ORDER BY sort_order`
      ).all(...ids);
      for (const h of hs) {
        if (!handlersMap.has(h.project_id)) handlersMap.set(h.project_id, []);
        handlersMap.get(h.project_id).push(h);
      }
    }
    // 来源筛选选项：已用到的来源类别与名称 + 「名称→类别」全量映射（不受当前筛选影响）
    const sourceCats = app.db.prepare(`SELECT DISTINCT source_category v FROM projects WHERE deleted_at IS NULL AND source_category<>''`).all().map((r) => r.v);
    const sourceNames = app.db.prepare(`SELECT DISTINCT source v FROM projects WHERE deleted_at IS NULL AND source<>'' ORDER BY v`).all().map((r) => r.v);
    const sourceCatMap = {};
    for (const r of app.db.prepare(`SELECT source, source_category FROM projects WHERE deleted_at IS NULL AND source<>'' GROUP BY source, source_category`).all()) {
      sourceCatMap[r.source] = r.source_category || '';
    }
    // 接收年份选项（时间筛选下拉用）；只取 4 位数字年份，排除空/异常日期
    const years = app.db.prepare(`SELECT DISTINCT substr(entrust_date,1,4) y FROM projects WHERE deleted_at IS NULL AND entrust_date IS NOT NULL AND substr(entrust_date,1,4) GLOB '[0-9][0-9][0-9][0-9]' ORDER BY y DESC`).all().map((r) => r.y);
    const result = { items: rows.map((r) => mapProject(r, handlersMap)), total, sourceCats, sourceNames, sourceCatMap, years };
    // 完结台账统计：基于全量完结项目（不受列表筛选影响），其中本年完结按年份筛选计取
    if (q.archived === '1') {
      const allArchived = app.db.prepare(`
        SELECT entrust_date FROM projects
        WHERE deleted_at IS NULL AND is_bad_debt=0 AND status IN ('已完结','已终止')
      `).all();
      // 本年完结：有年份筛选时按筛选年份，否则取当前年份
      const yNow = q.year || String(new Date().getFullYear());
      result.yearArchived = allArchived.filter((r) => String(r.entrust_date || '').slice(0, 4) === yNow).length;
      result.historyArchived = allArchived.length;
    }
    return result;
  });

  // ---------- 看板（FR-PRJ-02 / AC-4.5）；按6个阶段模板区分，隐藏终态项目 ----------
  // 看板 cat → 阶段模板字典 + 项目筛选条件
  const BOARD_TPLS = {
    compile_lead:    { tpl: 'stage_tpl_compile',          typeLike: '编制', isLead: 1 },
    compile_nonlead: { tpl: 'stage_tpl_compile_nonlead',  typeLike: '编制', isLead: 0 },
    audit_lead:      { tpl: 'stage_tpl_audit',            typeLike: '审核', isLead: 1 },
    audit_nonlead:   { tpl: 'stage_tpl_audit_nonlead',    typeLike: '审核', isLead: 0 },
    custom:          { tpl: 'stage_tpl_custom',           typeLike: null,   isLead: 1 },  // 非编制非审核
    legacy:          { tpl: 'stage_tpl',                  typeLike: null,   isLead: 0 },  // 非编制非审核
  };
  app.get('/api/projects/board', async (req) => {
    const q = req.query;
    const cat = BOARD_TPLS[q.cat] ? q.cat : 'audit_lead';
    const cfg = BOARD_TPLS[cat];
    // 看板列：默认阶段（字典里的固定阶段）始终显示
    // 自定义阶段来自该类型所有项目的 stages 表（用户在项目详情里添加的），有项目时才显示
    const allTplCols = svc.stageTemplate(app.db, cfg.tpl).map((t) => t.value);
    const defaultSet = svc.DEFAULT_STAGES[cfg.tpl] || new Set();
    const defaultCols = allTplCols.filter((n) => defaultSet.has(n));
    // 终态项目不进看板；再叠加 状态/类型/年份/来源/缺资料/超期 筛选
    const where = [`p.deleted_at IS NULL`];
    const params = [];
    if (cfg.typeLike) {
      where.push(`p.project_type LIKE ?`);
      params.push(`%${cfg.typeLike}%`);
    } else {
      where.push(`(p.project_type NOT LIKE ? AND p.project_type NOT LIKE ?)`);
      params.push('%编制%', '%审核%');
    }
    where.push(`p.is_lead = ?`);
    params.push(cfg.isLead);
    if (q.status) { where.push(`p.status = ?`); params.push(q.status); }
    else { where.push(`p.status NOT IN ('待存档','待结算','已完结','已终止')`); }
    if (q.year) { where.push(`substr(p.entrust_date,1,4) = ?`); params.push(q.year); }
    const cats = [].concat(q.source_cats || []).filter(Boolean);
    if (cats.length) { where.push(`p.source_category IN (${cats.map(() => '?').join(',')})`); params.push(...cats); }
    const names = [].concat(q.source_names || []).filter(Boolean);
    if (names.length) { where.push(`p.source IN (${names.map(() => '?').join(',')})`); params.push(...names); }
    if (q.missing === '1') where.push(`p.id IN (SELECT project_id FROM doc_items WHERE received=0)`);
    if (q.alert === '7d' || q.alert === 'overdue') {
      const hasChugao = `EXISTS(SELECT 1 FROM stages st WHERE st.project_id=p.id AND st.name='初稿')`;
      const chugaoDone = `EXISTS(SELECT 1 FROM stages st WHERE st.project_id=p.id AND st.name='初稿' AND st.status='已完成')`;
      const hasUnfinished = `EXISTS(SELECT 1 FROM stages st WHERE st.project_id=p.id AND st.status != '已完成')`;
      const notDone = `((${hasChugao} AND NOT ${chugaoDone}) OR (NOT ${hasChugao} AND ${hasUnfinished}))`;
      if (q.alert === '7d') {
        where.push(`p.deadline_date IS NOT NULL AND p.deadline_date >= ? AND p.deadline_date <= ? AND ${notDone}`);
        params.push(d.today(), d.addDays(d.today(), 7));
      } else {
        where.push(`p.deadline_date IS NOT NULL AND p.deadline_date < ? AND ${notDone}`);
        params.push(d.today());
      }
    }
    const rows = app.db.prepare(`
      SELECT p.*, s.name AS current_stage_name,
        (SELECT COUNT(*) FROM doc_items di
          WHERE di.project_id = p.id AND di.received = 0) AS missing_docs,
        EXISTS(SELECT 1 FROM stages st WHERE st.project_id = p.id AND st.name = '初稿' AND st.status = '已完成') AS stage_done,
        (SELECT COUNT(*) FROM stages st WHERE st.project_id = p.id AND st.status <> '已完成') = 0 AS all_stages_done,
        (SELECT MAX(actual_date) FROM stages st WHERE st.project_id = p.id AND st.status = '已完成') AS last_stage_date
      FROM projects p LEFT JOIN stages s ON s.id = p.current_stage_id
      WHERE ${where.join(' AND ')}
      ORDER BY p.updated_at DESC`).all(...params);
    // 批量查询所有项目的阶段状态，用于处理"当前在自定义阶段"的项目归属
    const projIds = rows.map((r) => r.id);
    const stageMap = new Map(); // project_id -> [{name, status, seq}]
    if (projIds.length) {
      const placeholders = projIds.map(() => '?').join(',');
      const stRows = app.db.prepare(`
        SELECT project_id, name, status, seq FROM stages
        WHERE project_id IN (${placeholders})
        ORDER BY project_id, seq`).all(...projIds);
      for (const s of stRows) {
        if (!stageMap.has(s.project_id)) stageMap.set(s.project_id, []);
        stageMap.get(s.project_id).push(s);
      }
    }
    // 用 Map 收集各阶段的项目
    const stageProjects = new Map();
    for (const r of rows) {
      const der = svc.derived(r, d.today());
      const item = { ...r, remaining_days: der.remaining_days, is_bad_debt: r.is_bad_debt === 1 };
      let sn = r.current_stage_name || allTplCols[0] || '';
      // 当前阶段是自定义阶段（不在看板列里）：归到第一个未完成的看板列阶段
      if (!defaultCols.includes(sn)) {
        const stages = (stageMap.get(r.id) || []).slice().sort((a, b) => a.seq - b.seq);
        let fallback = defaultCols[defaultCols.length - 1];
        for (const st of stages) {
          if (defaultCols.includes(st.name) && st.status !== '已完成') { fallback = st.name; break; }
        }
        sn = fallback;
      }
      if (!stageProjects.has(sn)) stageProjects.set(sn, []);
      stageProjects.get(sn).push(item);
    }
    // 看板只展示字典里的默认阶段，自定义阶段不单独成列
    const columns = defaultCols.map((name) => ({ name, projects: stageProjects.get(name) || [] }));
    return { cat, columns };
  });

  // ---------- 自动补全候选（FR-PRJ-10 / FR-SET-05/10） ----------
  app.get('/api/projects/autocomplete', async (req) => {
    const { field, q } = req.query;
    const like = `%${q || ''}%`;
    let dictCat = null, col = null;
    if (field === 'region') { dictCat = 'region'; col = 'region'; }
    else if (field === 'unit') { dictCat = 'unit'; col = null; }
    else if (field === 'client') col = 'client_unit';
    else if (field === 'build') col = 'build_unit';
    else if (field === 'construct') col = 'construct_unit';

    const set = new Set();
    if (dictCat) {
      for (const r of app.db.prepare(`SELECT value FROM dict_items WHERE category=? AND value LIKE ? ORDER BY sort_order`).all(dictCat, like)) {
        set.add(r.value);
      }
    }
    if (col) {
      const sql = `SELECT DISTINCT ${col} v FROM projects WHERE deleted_at IS NULL AND ${col} IS NOT NULL AND ${col} <> '' AND ${col} LIKE ? ORDER BY 1 LIMIT 20`;
      for (const r of app.db.prepare(sql).all(like)) set.add(r.v);
    }
    return { items: [...set].slice(0, 20) };
  });

  // ---------- 文号查重（FR-PRJ-09：仅提示不拦截） ----------
  app.get('/api/projects/check-report-no', async (req) => {
    const no = (req.query.no || '').trim();
    if (!no) return { exists: false };
    const row = app.db.prepare(`SELECT id, name FROM projects WHERE report_no=? AND deleted_at IS NULL LIMIT 1`).get(no);
    return { exists: !!row, project: row ? { id: row.id, name: row.name } : null };
  });

  // ---------- 下一个可用项目编号（XXXX-XXX：年份-序号，供新建表单预填） ----------
  app.get('/api/projects/next-code', async () => ({ code: svc.nextCode(app.db) }));

  // ---------- 详情（FR-DET-01~07） ----------
  // ---------- 年度总结：本年度内阶段全部完成的项目（含所有类型），按个人金额汇总 ----------
  app.get('/api/projects/annual', async (req) => {
    const q = req.query || {};
    const db = app.db;
    const raw = db.prepare(`
      SELECT p.id, p.code, p.name, p.project_type, p.source_category, p.source, p.region,
             p.client_unit, p.entrust_date,
             (SELECT COUNT(*) FROM stages st WHERE st.project_id=p.id) AS stage_count,
             (SELECT COUNT(*) FROM stages st WHERE st.project_id=p.id AND st.status <> '已完成') AS unfinished_stages,
             (SELECT MAX(st.actual_date) FROM stages st WHERE st.project_id=p.id AND st.status='已完成') AS completed_on,
             (SELECT h.before_cents FROM other_handlers h WHERE h.project_id=p.id AND h.handler_name='本人' ORDER BY h.id LIMIT 1) AS before_cents,
             (SELECT h.after_cents FROM other_handlers h WHERE h.project_id=p.id AND h.handler_name='本人' ORDER BY h.id LIMIT 1) AS after_cents
        FROM projects p
       WHERE p.deleted_at IS NULL
       ORDER BY p.id
    `).all();
    const completed = raw.filter((r) => r.unfinished_stages === 0 && r.completed_on);
    const curYear = d.today().slice(0, 4);
    // 年份口径：entrust=按委托时间（默认）；completed=按进度阶段全部完成的结束时间
    const yearBasis = String(q.year_basis || '').trim() === 'completed' ? 'completed' : 'entrust';
    const yearOf = (r) => yearBasis === 'entrust'
      ? String(r.entrust_date || '').slice(0, 4)
      : String(r.completed_on || '').slice(0, 4);
    const yearSet = new Set();
    for (const r of completed) {
      const cy = String(r.completed_on || '').slice(0, 4);
      const ey = String(r.entrust_date || '').slice(0, 4);
      if (/^\d{4}$/.test(cy)) yearSet.add(cy);
      if (/^\d{4}$/.test(ey)) yearSet.add(ey);
    }
    yearSet.add(curYear);
    const reqYear = String(q.year || '').trim();
    const year = /^\d{4}$/.test(reqYear) ? reqYear : curYear;
    if (/^\d{4}$/.test(year)) yearSet.add(year);
    const years = [...yearSet].sort((a, b) => b.localeCompare(a));

    const uniq = (field) => [...new Set(completed.map((r) => String(r[field] || '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'zh-CN'));
    const options = {
      types: uniq('project_type'),
      sourceCats: uniq('source_category'),
      sources: uniq('source'),
      regions: uniq('region'),
      clientUnits: uniq('client_unit'),
    };
    const keepSel = (arr, v) => (v && !arr.includes(v) ? [v, ...arr] : arr);

    const fType = String(q.type || '').trim();
    const fCat = String(q.source_cat || '').trim();
    const fSource = String(q.source || '').trim();
    const fRegion = String(q.region || '').trim();
    const groupAllowed = ['project_type', 'source_category', 'source', 'region', 'client_unit'];
    const group = groupAllowed.includes(q.group) ? q.group : 'project_type';

    const inYear = completed.filter((r) => yearOf(r) === year);
    const filtered = inYear.filter((r) =>
      (!fType || String(r.project_type || '') === fType)
      && (!fCat || String(r.source_category || '') === fCat)
      && (!fSource || String(r.source || '') === fSource)
      && (!fRegion || String(r.region || '') === fRegion));

    const isAuditType = (r) => /审核/.test(String(r.project_type || ''));
    const moneyFacts = (r) => {
      const audit = isAuditType(r);
      const b = r.before_cents != null ? Number(r.before_cents) : null;
      // 编制/非审核类只读编制/审前金额；审核类才读审后并参与审核率
      const a = audit && r.after_cents != null ? Number(r.after_cents) : null;
      return { audit, b, a, incomplete: audit && (b == null || a == null) };
    };
    const rateOf = (before, after) => (before != null && after != null && before > 0
      ? Math.round(((before - after) / before) * 10000) / 100 : null);
    const roll = (rows) => {
      let compile = 0, compileN = 0, before = 0, beforeN = 0, after = 0, afterN = 0;
      let filledAny = 0, paired = 0, pairedBefore = 0, pairedAfter = 0, incomplete = 0;
      for (const r of rows) {
        const f = moneyFacts(r);
        if (f.audit) {
          if (f.b != null) { before += f.b; beforeN += 1; }
          if (f.a != null) { after += f.a; afterN += 1; }
          if (f.b != null || f.a != null) filledAny += 1;
          if (f.incomplete) incomplete += 1;
          if (f.b != null && f.a != null) { paired += 1; pairedBefore += f.b; pairedAfter += f.a; }
        } else if (f.b != null) {
          compile += f.b; compileN += 1; filledAny += 1;
        }
      }
      return {
        projects: rows.length,
        filled_projects: filledAny,
        filled_compile: compileN,
        filled_before: beforeN,
        filled_after: afterN,
        incomplete_count: incomplete,
        compile_cents: compileN ? compile : null,
        before_cents: beforeN ? before : null,
        after_cents: afterN ? after : null,
        paired_count: paired,
        paired_before_cents: paired ? pairedBefore : null,
        paired_after_cents: paired ? pairedAfter : null,
        cut_cents: paired ? pairedBefore - pairedAfter : null,
        audit_rate: paired && pairedBefore > 0
          ? Math.round(((pairedBefore - pairedAfter) / pairedBefore) * 10000) / 100 : null,
      };
    };

    const sortField = yearBasis === 'entrust' ? 'entrust_date' : 'completed_on';
    const items = filtered
      .slice()
      .sort((a, b) => String(b[sortField] || '').localeCompare(String(a[sortField] || '')) || b.id - a.id)
      .map((r) => {
        const f = moneyFacts(r);
        return {
          id: r.id, code: r.code, name: r.name, project_type: r.project_type,
          is_audit: f.audit,
          source_category: r.source_category, source: r.source, region: r.region,
          client_unit: r.client_unit, entrust_date: r.entrust_date, completed_on: r.completed_on,
          compile_cents: f.audit ? null : f.b,
          before_cents: f.audit ? f.b : null,
          after_cents: f.audit ? f.a : null,
          incomplete: f.incomplete,
          audit_rate: f.audit ? rateOf(f.b, f.a) : null,
        };
      });

    const bucket = new Map();
    for (const r of filtered) {
      const key = String(r[group] || '').trim() || '未填';
      if (!bucket.has(key)) bucket.set(key, []);
      bucket.get(key).push(r);
    }
    const groups = [...bucket.entries()].map(([key, rows]) => ({ key, ...roll(rows) }))
      .sort((a, b) => ((b.before_cents || 0) - (a.before_cents || 0)) || (b.projects - a.projects) || a.key.localeCompare(b.key, 'zh-CN'));

    return {
      year, group,
      query: { year, year_basis: yearBasis, type: fType, source_cat: fCat, source: fSource, region: fRegion, group },
      years,
      options: {
        types: keepSel(options.types, fType),
        sourceCats: keepSel(options.sourceCats, fCat),
        sources: keepSel(options.sources, fSource),
        regions: keepSel(options.regions, fRegion),
        clientUnits: options.clientUnits,
      },
      totals: roll(filtered),
      groups,
      items,
    };
  });

  app.get('/api/projects/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const p = app.db.prepare(`SELECT * FROM projects WHERE id=?`).get(id);
    if (!p || p.deleted_at) return reply.code(404).send({ error: '项目不存在' });
    const stages = app.db.prepare(`SELECT * FROM stages WHERE project_id=? ORDER BY seq`).all(id);
    const docItems = app.db.prepare(`SELECT * FROM doc_items WHERE project_id=? ORDER BY sort_order, id`).all(id);
    const correspondences = app.db.prepare(`SELECT * FROM correspondences WHERE project_id=? ORDER BY occur_at DESC, id DESC`).all(id);
    // 往来记录附带截图
    const corImages = app.db.prepare(`
      SELECT ci.* FROM correspondence_images ci
      JOIN correspondences c ON c.id = ci.correspondence_id
      WHERE c.project_id=? ORDER BY ci.id`).all(id);
    const imgMap = new Map();
    for (const im of corImages) {
      if (!imgMap.has(im.correspondence_id)) imgMap.set(im.correspondence_id, []);
      imgMap.get(im.correspondence_id).push(im);
    }
    for (const c of correspondences) c.images = imgMap.get(c.id) || [];
    const contacts = app.db.prepare(`SELECT * FROM contacts WHERE project_id=? ORDER BY id`).all(id);
    // 老项目可能没有「本人收费」和「本人」专业经办行 → 打开详情时补一条
    svc.ensureSelfFee(app.db, id);
    svc.ensureSelfHandler(app.db, id, p.submit_cents);
    const handlers = app.db.prepare(`SELECT * FROM other_handlers WHERE project_id=? ORDER BY sort_order, id`).all(id);
    const fees = app.db.prepare(`SELECT * FROM fees WHERE project_id=? ORDER BY id`).all(id);
    const payments = app.db.prepare(`
      SELECT pm.* FROM payments pm JOIN fees f ON f.id=pm.fee_id WHERE f.project_id=? ORDER BY pm.pay_date DESC`).all(id);
    const attachments = app.db.prepare(`SELECT * FROM attachments WHERE project_id=? ORDER BY uploaded_at DESC`).all(id);
    const activity = app.db.prepare(`SELECT id, action, detail, created_at FROM activity_logs WHERE project_id=? ORDER BY created_at DESC, id DESC LIMIT 30`).all(id);
    const activityTotal = app.db.prepare(`SELECT COUNT(*) c FROM activity_logs WHERE project_id=?`).get(id).c;

    return { project: mapProject(p, new Map([[p.id, handlers]])), stages, docItems, correspondences, contacts, handlers, fees, payments, attachments, activity, activityTotal };
  });

  // 项目完整操作动态（“查看全部”，不截断）
  app.get('/api/projects/:id/activity', async (req, reply) => {
    const id = Number(req.params.id);
    const p = app.db.prepare(`SELECT id FROM projects WHERE id=?`).get(id);
    if (!p) return reply.code(404).send({ error: '项目不存在' });
    const items = app.db.prepare(`SELECT id, action, detail, created_at FROM activity_logs WHERE project_id=? ORDER BY created_at DESC, id DESC`).all(id);
    return { items, total: items.length };
  });

  // ---------- 新建（FR-PRJ-03，AC-4.1 委托+时限自动算） ----------
  app.post('/api/projects', async (req, reply) => {
    const b = req.body || {};
    if (!b.name || !String(b.name).trim()) return reply.code(400).send({ error: '项目名称必填' });
    if (b.entrust_date && !d.isValidDate(b.entrust_date)) return reply.code(400).send({ error: '委托时间格式不正确' });
    if (b.deadline_date && !d.isValidDate(b.deadline_date)) return reply.code(400).send({ error: '应完成日期格式不正确' });

    const now = d.nowStr();
    let deadline = b.deadline_date || null;
    const days = b.deadline_days != null && b.deadline_days !== '' ? Number(b.deadline_days) : null;
    if (!deadline && b.entrust_date && days != null) {
      deadline = d.calcDeadline(b.entrust_date, days);   // AC-4.1
    }

    // 编号：手动给出用给出的，否则按 年份-序号 自动生成；并查重，重复即拦截
    const code = (b.code && String(b.code).trim()) ? String(b.code).trim() : svc.nextCode(app.db);
    if (code) {
      const dup = app.db.prepare(`SELECT id FROM projects WHERE code=? AND deleted_at IS NULL`).get(code);
      if (dup) return reply.code(400).send({ error: '项目编号已存在，请修改' });
    }
    const id = app.db.transaction(() => {
      const r = app.db.prepare(`
        INSERT INTO projects(code,name,project_type,report_no,region,client_unit,build_unit,construct_unit,
          entrust_date,deadline_days,deadline_date,submit_cents,audit_cents,area_m2,status,is_lead,is_bad_debt,source_category,source,remark,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        code, b.name.trim(), b.project_type || null, b.report_no || null, b.region || null,
        b.client_unit || null, b.build_unit || null, b.construct_unit || null,
        b.entrust_date || null, days, deadline,
        m.parseYuan(b.submit_amount) , m.parseYuan(b.audit_amount), b.area_m2 != null && b.area_m2 !== '' ? Number(b.area_m2) : null,
        b.status || '待接收', b.is_lead ? 1 : 0, b.is_bad_debt ? 1 : 0,
        b.source_category || null, (b.source || '').trim() || null, b.remark || null, now, now);

      const pid = Number(r.lastInsertRowid);
      // 按项目类别自动生成阶段并排期（区分主办/非主办）；应完成日期 = 初稿计划日期
      const stages = svc.generateStages(app.db, pid, b.entrust_date || null, days, b.project_type, b.is_lead ? 1 : 0, deadline);
      if (stages.length) {
        app.db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(stages[0].id, pid);
      }
      // 每个项目固定一条「本人收费」（金额 0，可改）——收费区的常驻行
      svc.ensureSelfFee(app.db, pid);
      // 每个项目固定一条「本人」专业经办行（专业类别留空；个人审前/审后金额为选填，默认留空）
      svc.ensureSelfHandler(app.db, pid, m.parseYuan(b.submit_amount));
      // 2h：新建即为已完结/已终止 → 默认完成全部节点（旧数据存档）
      if ((b.status === '已完结' || b.status === '已终止') && stages.length) {
        app.db.prepare(`UPDATE stages SET status='已完成', actual_date=COALESCE(actual_date,?) WHERE project_id=?`).run(d.today(), pid);
        app.db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(stages[stages.length - 1].id, pid);
      }
      activity.log(app.db, pid, 'create', '新建项目');
      return pid;
    })();

    return { id };
  });

  // ---------- 编辑（PRJ-04 / DET-04） ----------
  app.patch('/api/projects/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const p = app.db.prepare(`SELECT * FROM projects WHERE id=?`).get(id);
    if (!p || p.deleted_at) return reply.code(404).send({ error: '项目不存在' });
    const b = req.body || {};
    if (b.entrust_date && !d.isValidDate(b.entrust_date)) return reply.code(400).send({ error: '委托时间格式不正确' });
    const now = d.nowStr();
    const cur = p;
    const next = {
      name: b.name !== undefined ? String(b.name).trim() : cur.name,
      project_type: b.project_type !== undefined ? b.project_type : cur.project_type,
      report_no: b.report_no !== undefined ? b.report_no : cur.report_no,
      region: b.region !== undefined ? b.region : cur.region,
      client_unit: b.client_unit !== undefined ? b.client_unit : cur.client_unit,
      build_unit: b.build_unit !== undefined ? b.build_unit : cur.build_unit,
      construct_unit: b.construct_unit !== undefined ? b.construct_unit : cur.construct_unit,
      entrust_date: b.entrust_date !== undefined ? b.entrust_date : cur.entrust_date,
      deadline_days: b.deadline_days !== undefined ? (b.deadline_days === '' ? null : Number(b.deadline_days)) : cur.deadline_days,
      submit_cents: b.submit_amount !== undefined ? m.parseYuan(b.submit_amount) : cur.submit_cents,
      audit_cents: b.audit_amount !== undefined ? m.parseYuan(b.audit_amount) : cur.audit_cents,
      area_m2: b.area_m2 !== undefined ? (b.area_m2 === '' ? null : Number(b.area_m2)) : cur.area_m2,
      status: b.status !== undefined ? b.status : cur.status,
      is_lead: b.is_lead !== undefined ? (b.is_lead ? 1 : 0) : cur.is_lead,
      source_category: b.source_category !== undefined ? (b.source_category || null) : cur.source_category,
      source: b.source !== undefined ? ((b.source || '').trim() || null) : cur.source,
      remark: b.remark !== undefined ? b.remark : cur.remark,
      notes: b.notes !== undefined ? sanitizeHtml(b.notes) : cur.notes,
      code: b.code !== undefined ? (b.code === '' ? null : String(b.code).trim()) : cur.code,
      updated_at: now,
    };
    if (!next.name) return reply.code(400).send({ error: '项目名称必填' });
    // 项目编号查重（排除自身）
    if (next.code && next.code !== cur.code) {
      const dup = app.db.prepare(`SELECT id FROM projects WHERE code=? AND deleted_at IS NULL AND id<>?`).get(next.code, id);
      if (dup) return reply.code(400).send({ error: '项目编号已存在，请修改' });
    }
    // 运行规则校验（设置 → 运行规则，可配置）：
    // 状态发生切换且目标为终态时，按规则拦截；坏账项目默认豁免（bad_debt_exempt）。
    // stage_gate（阶段未完结）：拦「待存档 / 待结算 / 已完结 / 已终止」
    // fee_gate（款项未收齐）：只拦「已完结 / 已终止」，不拦「待存档 / 待结算」。
    const FINAL_ALL = ['待存档', '待结算', '已完结', '已终止'];
    const FINAL_SETTLE = ['已完结', '已终止'];
    if (next.status !== cur.status && FINAL_ALL.includes(next.status)) {
      const rules = require('../lib/rules.js').get(app.db);
      const exempt = rules.bad_debt_exempt && cur.is_bad_debt === 1;
      if (!exempt) {
        const reasons = [];
        if (rules.stage_gate) {
          const unfinished = app.db.prepare(`SELECT COUNT(*) c FROM stages WHERE project_id=? AND status<>'已完成'`).get(id).c;
          if (unfinished > 0) reasons.push('还有进度阶段未完成');
        }
        // 款项未收齐仅拦已完结/已终止，切到「待存档 / 待结算」不受此限
        if (rules.fee_gate && FINAL_SETTLE.includes(next.status)) {
          const sums = app.db.prepare(`
            SELECT COALESCE((SELECT SUM(fee_cents) FROM fees WHERE project_id=?),0) AS recv,
                   COALESCE((SELECT SUM(pm.amount_cents) FROM payments pm JOIN fees f2 ON f2.id=pm.fee_id WHERE f2.project_id=?),0) AS paid
          `).get(id, id);
          if (sums.recv - sums.paid > 0) reasons.push('收费尚未结清');
        }
        if (reasons.length) {
          return reply.code(400).send({
            error: `不能切换为「${next.status}」：${reasons.join('、')}。${rules.bad_debt_exempt ? '如需强行关闭，请先标记坏账。' : ''}`,
          });
        }
      }
    }
    // 时限重算
    if (b.deadline_date !== undefined) {
      next.deadline_date = b.deadline_date || null;
    } else if (next.entrust_date && next.deadline_days != null && (b.entrust_date !== undefined || b.deadline_days !== undefined)) {
      next.deadline_date = d.calcDeadline(next.entrust_date, next.deadline_days);
    } else if (b.deadline_date === undefined) {
      next.deadline_date = cur.deadline_date;
    }
    app.db.prepare(`
      UPDATE projects SET code=?,name=?,project_type=?,report_no=?,region=?,client_unit=?,build_unit=?,construct_unit=?,
        entrust_date=?,deadline_days=?,deadline_date=?,submit_cents=?,audit_cents=?,area_m2=?,status=?,is_lead=?,source_category=?,source=?,remark=?,notes=?,updated_at=?
      WHERE id=?`).run(next.code, next.name, next.project_type, next.report_no, next.region, next.client_unit, next.build_unit,
        next.construct_unit, next.entrust_date, next.deadline_days, next.deadline_date, next.submit_cents, next.audit_cents,
        next.area_m2, next.status, next.is_lead, next.source_category, next.source, next.remark, next.notes, now, id);
    // 应完成日期与初稿计划日期双向同步：改了应完成日期 → 同步初稿的 plan_date
    if (b.deadline_date !== undefined) {
      app.db.prepare(`UPDATE stages SET plan_date=? WHERE project_id=? AND name='初稿'`)
        .run(next.deadline_date, id);
    }
    const keys = Object.keys(b || {});
    const onlyNotes = keys.length > 0 && keys.every((k) => k === 'notes');
    activity.log(app.db, id, onlyNotes ? 'notes' : 'edit', onlyNotes ? '更新备忘' : '编辑项目',
      { mergeKey: onlyNotes ? 'project:notes' : 'project:edit', mergeSec: activity.MERGE_SEC });
    return { ok: true };
  });

  // ---------- 软删除 / 还原（FR-PRJ-04 / FR-SET-08 / R5） ----------
  app.delete('/api/projects/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const p = app.db.prepare(`SELECT * FROM projects WHERE id=?`).get(id);
    if (!p || p.deleted_at) return reply.code(404).send({ error: '项目不存在' });
    app.db.prepare(`UPDATE projects SET deleted_at=? WHERE id=?`).run(d.nowStr(), id);
    activity.log(app.db, id, 'delete', '删除项目（进回收站）');
    return { ok: true };
  });

  app.post('/api/projects/:id/restore', async (req, reply) => {
    const id = Number(req.params.id);
    const p = app.db.prepare(`SELECT * FROM projects WHERE id=?`).get(id);
    if (!p) return reply.code(404).send({ error: '项目不存在' });
    app.db.prepare(`UPDATE projects SET deleted_at=NULL, updated_at=? WHERE id=?`).run(d.nowStr(), id);
    activity.log(app.db, id, 'restore', '还原项目');
    return { ok: true };
  });

  // ---------- 阶段推进（看板拖拽，FR-PRJ-02 / R15 / AC-4.5） ----------
  app.post('/api/projects/:id/stage', async (req, reply) => {
    const id = Number(req.params.id);
    const targetId = Number((req.body || {}).stage_id);
    const p = app.db.prepare(`SELECT * FROM projects WHERE id=?`).get(id);
    if (!p || p.deleted_at) return reply.code(404).send({ error: '项目不存在' });
    const target = app.db.prepare(`SELECT * FROM stages WHERE id=? AND project_id=?`).get(targetId, id);
    if (!target) return reply.code(400).send({ error: '目标阶段不存在' });

    const rules = require('../lib/rules.js').get(app.db);
    try {
      app.db.transaction(() => {
        const tseq = target.seq;
        if (rules.stage_auto_advance) {
          // C3：目标之前的未完成阶段一并标记完成；目标本身进行中；其后未开始
          app.db.prepare(`UPDATE stages SET status='已完成', actual_date=?
                          WHERE project_id=? AND seq < ? AND status <> '已完成'`).run(d.today(), id, tseq);
          app.db.prepare(`UPDATE stages SET status='进行中', actual_date=NULL WHERE id=?`).run(targetId);
          app.db.prepare(`UPDATE stages SET status='未开始', actual_date=NULL
                          WHERE project_id=? AND seq > ?`).run(id, tseq);
        } else {
          // 关闭自动推进：仍需遵守「前置未完成不能开始下一阶段」
          const unfinishedPrev = app.db.prepare(
            `SELECT COUNT(*) c FROM stages WHERE project_id=? AND seq < ? AND status <> '已完成'`
          ).get(id, tseq).c;
          if (unfinishedPrev > 0) {
            throw new Error('前置阶段尚未完成，不能推进到本阶段');
          }
          app.db.prepare(`UPDATE stages SET status='进行中', actual_date=NULL WHERE id=?`).run(targetId);
          // 同一项目不能同时有两个「进行中」
          app.db.prepare(`UPDATE stages SET status='未开始', actual_date=NULL
                          WHERE project_id=? AND id <> ? AND status='进行中'`).run(id, targetId);
        }
        app.db.prepare(`UPDATE projects SET current_stage_id=?, updated_at=? WHERE id=?`).run(targetId, d.nowStr(), id);
      })();
    } catch (e) {
      return reply.code(400).send({ error: e.message });
    }
    activity.log(app.db, id, 'stage', `推进到「${target.name}」`, { mergeKey: `stage:${targetId}`, mergeSec: activity.MERGE_SEC });
    return { ok: true };
  });

  // 阶段节点自定义排序（2j）：只改本项目阶段的 seq，不影响看板列顺序（看板以字典为准）
  app.post('/api/projects/:id/stages/reorder', async (req, reply) => {
    const id = Number(req.params.id);
    const p = app.db.prepare(`SELECT id FROM projects WHERE id=? AND deleted_at IS NULL`).get(id);
    if (!p) return reply.code(404).send({ error: '项目不存在' });
    const ids = [].concat((req.body || {}).ids || []).map(Number);
    if (!ids.length) return reply.code(400).send({ error: '参数不完整' });
    const stages = app.db.prepare(`SELECT id, status FROM stages WHERE project_id=?`).all(id);
    const valid = new Set(stages.map((s) => s.id));
    const ok = ids.filter((i) => valid.has(i));
    if (ok.length !== ids.length) return reply.code(400).send({ error: '包含不存在的阶段' });

    // 规则：移动后顺序必须满足「已完成 → 进行中 → 未开始」，不允许交叉。
    // 即：未开始/进行中 不能放到已完成前面；未开始 不能放到进行中前面。
    const statusMap = new Map(stages.map((s) => [s.id, s.status]));
    const order = ok.map((sid) => statusMap.get(sid));
    const rank = { '已完成': 0, '进行中': 1, '未开始': 2 };
    let maxRank = -1;
    for (const st of order) {
      const r = rank[st] ?? 0;
      if (r < maxRank) {
        return reply.code(400).send({ error: '阶段顺序不合法：已完成阶段必须在前，进行中次之，未开始在后' });
      }
      maxRank = r;
    }

    const upd = app.db.prepare(`UPDATE stages SET seq=? WHERE id=?`);
    app.db.transaction(() => { ok.forEach((sid, i) => upd.run(i + 1, sid)); })();
    activity.log(app.db, id, 'stage', '调整阶段顺序', { mergeKey: 'stage:order', mergeSec: activity.MERGE_SEC });
    return { ok: true };
  });

  // ---------- 坏账开关（FR-PRJ-13 / DET-09 / R14 / AC-2.8~2.10） ----------
  app.patch('/api/projects/:id/bad-debt', async (req, reply) => {
    const id = Number(req.params.id);
    const p = app.db.prepare(`SELECT * FROM projects WHERE id=?`).get(id);
    if (!p || p.deleted_at) return reply.code(404).send({ error: '项目不存在' });
    const flag = (req.body || {}).is_bad_debt ? 1 : 0;
    app.db.prepare(`UPDATE projects SET is_bad_debt=?, bad_debt_at=?, updated_at=? WHERE id=?`)
      .run(flag, flag ? d.nowStr() : null, d.nowStr(), id);
    activity.log(app.db, id, flag ? 'bad_debt' : 'unbad', flag ? '标记坏账' : '取消坏账');
    return { ok: true, is_bad_debt: flag === 1 };
  });

  // ---------- 回收站（FR-SET-08） ----------
  app.get('/api/projects/recycle', async () => {
    const rows = app.db.prepare(`SELECT id,name,code,deleted_at FROM projects WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`).all();
    return { items: rows };
  });

  // 清空回收站：彻底删除所有已删项目（含关联数据与磁盘附件文件），不可恢复
  app.post('/api/projects/recycle/clear', async () => {
    const ids = app.db.prepare(`SELECT id FROM projects WHERE deleted_at IS NOT NULL`).all().map((r) => r.id);
    if (!ids.length) return { ok: true, cleared: 0 };
    const ph = ids.map(() => '?').join(',');
    // 先收集磁盘文件路径（attachments + 往来记录截图），删库后再删文件
    const files = app.db.prepare(`SELECT stored_path FROM attachments WHERE project_id IN (${ph})`).all(...ids)
      .map((r) => r.stored_path)
      .concat(app.db.prepare(`
        SELECT ci.stored_path FROM correspondence_images ci
        JOIN correspondences c ON c.id = ci.correspondence_id
        WHERE c.project_id IN (${ph})`).all(...ids).map((r) => r.stored_path));
    app.db.transaction(() => {
      // todos / activity_logs 没有外键关联，手动清；其余子表随 projects 级联删除
      app.db.prepare(`DELETE FROM todos WHERE project_id IN (${ph})`).run(...ids);
      app.db.prepare(`DELETE FROM activity_logs WHERE project_id IN (${ph})`).run(...ids);
      app.db.prepare(`DELETE FROM projects WHERE id IN (${ph})`).run(...ids);
    })();
    files.forEach((rel) => { try { filesLib.deleteFile(rel); } catch { /* 文件已不存在等情况忽略 */ } });
    return { ok: true, cleared: ids.length };
  });
};

module.exports = { routes };
