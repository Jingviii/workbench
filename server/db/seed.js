'use strict';

// 字典默认值（PRD 附录 A）

const now = require('../lib/date.js').nowStr;

const DEFAULT_DICT = [
  // 项目类型
  ['project_type', '预算编制'],
  ['project_type', '预算审核'],
  ['project_type', '结算编制'],
  ['project_type', '结算审核'],
  // 项目状态（已完结/已终止为最终状态，仅约定不做强制）
  ['project_status', '进行中'],
  ['project_status', '已完成'],
  ['project_status', '暂停'],
  ['project_status', '待对数'],
  ['project_status', '待结算'],
  ['project_status', '已结算'],
  ['project_status', '已完结'],
  ['project_status', '已终止'],
  // 专业类别（Q6）
  ['major_type', '土建'],
  ['major_type', '安装'],
  ['major_type', '市政'],
  ['major_type', '园林'],
  ['major_type', '装饰'],
  ['major_type', '智能化'],
  ['major_type', '其他'],
  // 统一阶段模板（通用，Excel 导入模板 & 兜底用）
  ['stage_tpl', '接收', 5],
  ['stage_tpl', '进行中', 30],
  ['stage_tpl', '初稿', 25],
  ['stage_tpl', '调整稿', 15],
  ['stage_tpl', '报告', 10],
  ['stage_tpl', '归档', 10],
  ['stage_tpl', '完成', 5],
  // 阶段模板按项目类别分三套（含工期权重 C3；与 stageCategory() 对应）：
  //   编制阶段（去掉调整稿）/ 审核阶段（含调整稿 / 其他 自定义
  ['stage_tpl_compile', '接收', 5],
  ['stage_tpl_compile', '进行中', 35],
  ['stage_tpl_compile', '初稿', 25],
  ['stage_tpl_compile', '报告', 15],
  ['stage_tpl_compile', '归档', 10],
  ['stage_tpl_compile', '完成', 10],
  ['stage_tpl_audit', '接收', 5],
  ['stage_tpl_audit', '进行中', 30],
  ['stage_tpl_audit', '初稿', 25],
  ['stage_tpl_audit', '调整稿', 15],
  ['stage_tpl_audit', '报告', 10],
  ['stage_tpl_audit', '归档', 10],
  ['stage_tpl_audit', '完成', 5],
  // 其他/自定义 类别阶段（默认通用 7 节点，与历史一致；可在字典里自由增删）
  ['stage_tpl_custom', '接收', 5],
  ['stage_tpl_custom', '进行中', 30],
  ['stage_tpl_custom', '初稿', 25],
  ['stage_tpl_custom', '调整稿', 15],
  ['stage_tpl_custom', '报告', 10],
  ['stage_tpl_custom', '归档', 10],
  ['stage_tpl_custom', '完成', 5],
  // 默认资料模板（按类型关键字匹配：含"预算"用 budget，含"结算"用 settle，其余不放）
  ['doc_tpl_budget', '施工图'],
  ['doc_tpl_settle', '施工图'],
  ['doc_tpl_settle', '竣工图'],
  ['doc_tpl_settle', '合同'],
  ['doc_tpl_settle', '变更签证'],
  ['doc_tpl_settle', '开竣工报告'],
  ['doc_tpl_settle', '运距卡'],
  ['doc_tpl_settle', '会议纪要'],
  ['doc_tpl_settle', '结算书'],
  ['doc_tpl_settle', '计算式'],
  ['doc_tpl_settle', '计价文件'],
  ['doc_tpl_settle', '结算送审光盘'],
  // 附件分类
  ['attach_cat', '报告'],
  ['attach_cat', '合同'],
  ['attach_cat', '图纸'],
  ['attach_cat', '资料'],
  ['attach_cat', '其他'],
  // 往来记录
  ['corr_direction', '收文'],
  ['corr_direction', '发文'],
  ['corr_channel', '电话'],
  ['corr_channel', '微信'],
  ['corr_channel', '邮件'],
  ['corr_channel', '现场'],
  ['corr_channel', '其他'],
  // 费用名称
  ['fee_name', '咨询费'],
  ['fee_name', '编制费'],
  ['fee_name', '审核费'],
];

/**
 * 写入字典默认值。
 * 采用"缺哪个补哪个"而不是"有数据就跳过"，这样存量库升级时
 * 新增的字典类别也能自动补齐（不覆盖用户已改过的项）。
 */
function seedDict(db) {
  const ins = db.prepare(`INSERT INTO dict_items(category,value,weight,sort_order,created_at)
                          VALUES(?,?,?,?,?)`);
  const exists = db.prepare(`SELECT id FROM dict_items WHERE category=? AND value=?`);
  let i = 0;
  const tx = db.transaction(() => {
    for (const row of DEFAULT_DICT) {
      const [cat, val, weight] = row;
      if (exists.get(cat, val)) continue;
      ins.run(cat, val, weight ?? null, i++, now());
    }
  });
  tx();
}

/** 按阶段模板权重把总工期分配到各阶段（PRD 5.2 / 附录 A） */
function planStageDates(entrustDate, deadlineDays, stages) {
  const { addDays } = require('../lib/date.js');
  const total = stages.reduce((a, s) => a + (s.weight || 0), 0);
  let acc = 0;
  return stages.map((s) => {
    acc += s.weight || 0;
    const days = total > 0 ? Math.round(deadlineDays * acc / total) : 0;
    return { ...s, plan_date: addDays(entrustDate, days) };
  });
}

// ---------- 示例数据（FR-SET-09 / AC-8.5/8.6） ----------
const DEMO_BATCH = '__demo__';

/** 首次启动无项目时生成 5 条示例：1 超期 / 1 临期 / 1 坏账 / 2 常规 */
function seedDemo(db) {
  const { addDays, today, nowStr } = require('../lib/date.js');
  const svc = require('../lib/projectService.js');
  const exist = db.prepare(`SELECT COUNT(*) c FROM projects WHERE import_batch=?`).get(DEMO_BATCH).c;
  if (exist > 0) return 0;

  const demo = [
    { name: '示例·人民医院综合楼结算审核', type: '结算审核', region: '高新区', client: '市人民医院', entrust: addDays(today(), -25), days: 20, submit: 58000000, audit: 51200000, area: 32000, status: '进行中' },
    { name: '示例·市政道路工程预算编制', type: '预算编制', region: '经开区', client: '城投集团', entrust: addDays(today(), -3), days: 12, submit: null, audit: null, area: null, status: '进行中' },
    { name: '示例·商业综合体预算审核（坏账）', type: '预算审核', region: '高新区', client: '某置业公司', entrust: addDays(today(), -60), days: 30, submit: 120000000, audit: 108000000, area: 60000, status: '已终止', bad: true },
    { name: '示例·学校教学楼结算编制', type: '结算编制', region: '城东片区', client: '教育局', entrust: addDays(today(), -10), days: 25, submit: null, audit: null, area: 15000, status: '进行中' },
    { name: '示例·老旧小区改造概算审核', type: '预算审核', region: '城西片区', client: '住建局', entrust: addDays(today(), -40), days: 15, submit: 30000000, audit: 28600000, area: 22000, status: '已完成' },
  ];

  const insP = db.prepare(`INSERT INTO projects(code,name,project_type,region,client_unit,entrust_date,deadline_days,deadline_date,
      submit_cents,audit_cents,area_m2,status,is_bad_debt,bad_debt_at,import_batch,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insFee = db.prepare(`INSERT INTO fees(project_id,fee_name,calc_mode,fee_cents) VALUES(?,?,?,?)`);

  let n = 0;
  db.transaction(() => {
    for (const s of demo) {
      const code = svc.nextCode(db);
      const deadline = s.entrust && s.days ? addDays(s.entrust, s.days) : null;
      const r = insP.run(code, s.name, s.type, s.region, s.client, s.entrust, s.days, deadline,
        s.submit != null ? s.submit * 100 : null, s.audit != null ? s.audit * 100 : null, s.area,
        s.status, s.bad ? 1 : 0, s.bad ? nowStr() : null, DEMO_BATCH, nowStr(), nowStr());
      const pid = Number(r.lastInsertRowid);
      const stages = svc.generateStages(db, pid, s.entrust, s.days, s.type);
      if (stages.length) db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(stages[0].id, pid);
      if (s.audit != null) {
        // 示例收费：结算/预算审核按核减提成 5% 计一笔
        const cut = (s.submit - s.audit) * 100;
        insFee.run(pid, s.type.includes('编制') ? '编制咨询费' : '审核咨询费', 'cut_rate', Math.round(cut * 0.05));
      }
      n++;
    }
  })();
  return n;
}

function clearDemo(db) {
  const n = db.prepare(`SELECT COUNT(*) c FROM projects WHERE import_batch=?`).get(DEMO_BATCH).c;
  db.prepare(`DELETE FROM projects WHERE import_batch=?`).run(DEMO_BATCH);
  return n;
}

module.exports = { DEFAULT_DICT, seedDict, planStageDates, seedDemo, clearDemo, DEMO_BATCH };
