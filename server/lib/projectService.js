'use strict';

// 项目业务服务：编号生成、阶段自动排期、资料模板套用、派生字段
// 供 projects 路由与导入模块复用（保持口径唯一）

const d = require('./date.js');
const m = require('./money.js');
const { SELF_FEE_NAME } = require('./fee.js');

/** 生成项目编号 XM-YYYYMM-NNN（PRD 5.1 / 附录 D Q1） */
function nextCode(db) {
  // 编号规则：年份-序号，如 2026-001（每年从 001 重新开始）
  const year = d.today().slice(0, 4);
  const row = db.prepare(`
    SELECT code FROM projects
    WHERE code LIKE ? ORDER BY code DESC LIMIT 1`).get(`${year}-%`);
  let n = 1;
  if (row && row.code) {
    const last = Number(row.code.split('-').pop());
    if (Number.isFinite(last)) n = last + 1;
  }
  return `${year}-${String(n).padStart(3, '0')}`;
}

/** 阶段模板（含权重，按 sort_order）。category 默认历史口径 stage_tpl */
function stageTemplate(db, category) {
  return db.prepare(`SELECT value, weight FROM dict_items
                     WHERE category=? ORDER BY sort_order`).all(category || 'stage_tpl');
}

/** 按项目类型归属到对应阶段类别字典（编制/审核/自定义），区分主办/非主办 */
const STAGE_CATEGORIES = {
  audit:    'stage_tpl_audit',
  compile:  'stage_tpl_compile',
  custom:   'stage_tpl_custom',
};
const STAGE_CATEGORIES_NONLEAD = {
  audit:    'stage_tpl_audit_nonlead',
  compile:  'stage_tpl_compile_nonlead',
  custom:   'stage_tpl_custom',   // 自定义不分主办/非主办
};

/** 系统默认阶段（固定显示在看板，即使无项目）——按阶段模板字典区分 */
const DEFAULT_STAGES = {
  stage_tpl_compile:          new Set(['接收', '进行中', '初稿', '调整稿', '报告', '完成']),
  stage_tpl_compile_nonlead:  new Set(['接收', '进行中', '初稿', '调整稿', '报告', '完成']),
  stage_tpl_audit:            new Set(['接收', '进行中', '初稿', '看现场', '调整稿', '报告', '完成']),
  stage_tpl_audit_nonlead:    new Set(['接收', '进行中', '初稿', '看现场', '调整稿', '报告', '完成']),
  stage_tpl_custom:           new Set(['接收', '进行中', '初稿', '调整稿', '完成']),
  stage_tpl:                  new Set(['接收', '进行中', '初稿', '调整稿', '报告', '归档', '完成']),
};

function stageCategory(projectType, isLead) {
  const t = String(projectType || '');
  const map = isLead ? STAGE_CATEGORIES : STAGE_CATEGORIES_NONLEAD;
  if (t.includes('审核')) return map.audit;
  if (t.includes('编制')) return map.compile;
  return map.custom;
}

/**
 * 按项目类别阶段模板生成阶段并排期
 * 业务规则：应完成日期 = 「初稿」阶段的计划日期；初稿之后的阶段计划日期留空，由用户自行填写
 * projectType + isLead 决定用哪套阶段字典（主办末节点「报告」、非主办末节点「完成」）
 */
function generateStages(db, projectId, entrustDate, deadlineDays, projectType, isLead, deadlineDate) {
  const tpl = stageTemplate(db, stageCategory(projectType, !!isLead));
  if (tpl.length === 0) return [];
  const ins = db.prepare(`INSERT INTO stages(project_id,name,seq,plan_date,status,is_key)
                          VALUES(?,?,?,?,?,?)`);
  const out = [];
  tpl.forEach((s, i) => {
    // 只有「初稿」阶段设计划日期 = 应完成日期，其余阶段留空（用户自行填写）
    const plan = s.value === '初稿' && deadlineDate ? deadlineDate : null;
    const r = ins.run(projectId, s.value, i + 1, plan, i === 0 ? '进行中' : '未开始', 1);
    out.push({ id: Number(r.lastInsertRowid), name: s.value, seq: i + 1, plan_date: plan });
  });
  return out;
}

/** 派生字段（PRD 5.1）：核减额/核减率/单方造价/剩余天数 */
function derived(p, refDate) {
  const cut = m.calcCut(p.submit_cents, p.audit_cents);
  return {
    cut_cents: cut.cut_cents,
    cut_rate: cut.cut_rate,
    unit_price: m.unitPricePerM2(p.audit_cents, p.area_m2),
    remaining_days: p.deadline_date && d.isValidDate(p.deadline_date)
      ? d.diffDays(refDate, p.deadline_date) : null,
  };
}

/** 汇总专业经办为摘要（排除「本人」固定行，FR-PRJ-01） */
function handlerSummary(handlers) {
  if (!handlers || handlers.length === 0) return null;
  const others = handlers.filter((h) => h.handler_name !== '本人');
  if (!others.length) return null;
  return others.map((h) => `${h.major_type || ''}:${h.handler_name}`.replace(/^:/, '')).join('、');
}

/**
 * 保证项目有一条「本人收费」（金额 0，fixed 模式）
 * 新建项目 / 导入 / 打开老项目详情时都调它，保证收费区永远有这一行可改
 * @returns {number} 本人收费的 fee id
 */
function ensureSelfFee(db, projectId) {
  const row = db.prepare(`SELECT id FROM fees WHERE project_id=? AND fee_name=?`).get(projectId, SELF_FEE_NAME);
  if (row) return Number(row.id);
  const r = db.prepare(`INSERT INTO fees(project_id,fee_name,calc_mode,fee_cents) VALUES(?,?,'fixed',0)`)
    .run(projectId, SELF_FEE_NAME);
  return Number(r.lastInsertRowid);
}

const SELF_HANDLER_NAME = '本人';

/**
 * 保证项目有一条「本人」专业经办行（专业类别留空，个人审前/审后金额默认留空）
 * 新建项目 / 导入 / 打开老项目详情时都调它
 * @param {number} projectId
 * @param {number|null} submitCents 编制类=编制金额 / 审核类=送审金额
 * @returns {number} 本人经办行的 id
 */
function ensureSelfHandler(db, projectId, submitCents) {
  const row = db.prepare(`SELECT id FROM other_handlers WHERE project_id=? AND handler_name=?`).get(projectId, SELF_HANDLER_NAME);
  if (row) return Number(row.id);
  const max = db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM other_handlers WHERE project_id=?`).get(projectId).m;
  // 个人审前/审后金额改为专业经办里可空填写，不再自动把项目送审金额当作个人金额
  const r = db.prepare(`INSERT INTO other_handlers(project_id,major_type,handler_name,before_cents,after_cents,remark,sort_order)
                        VALUES(?,?,?,?,?,?,?)`).run(projectId, null, SELF_HANDLER_NAME, null, null, null, max + 1);
  return Number(r.lastInsertRowid);
}

/** 当前阶段名 */
function stageName(stages, currentStageId) {
  const s = stages.find((x) => x.id === currentStageId);
  return s ? s.name : (stages[0] ? stages[0].name : '—');
}

module.exports = {
  nextCode,
  stageTemplate,
  STAGE_CATEGORIES,
  STAGE_CATEGORIES_NONLEAD,
  stageCategory,
  generateStages,
  derived,
  handlerSummary,
  stageName,
  ensureSelfFee,
  ensureSelfHandler,
  SELF_HANDLER_NAME,
  SELF_FEE_NAME,
  DEFAULT_STAGES,
};
