'use strict';

// 字典默认值（PRD 附录 A）

const now = require('../lib/date.js').nowStr;

const DEFAULT_DICT = [
  // 项目类型
  ['project_type', '预算编制'],
  ['project_type', '预算审核'],
  ['project_type', '结算编制'],
  ['project_type', '结算审核'],
  // 项目状态（待存档/待结算/已完结/已终止 不可删除；待接收为新建默认）
  ['project_status', '待接收'],
  ['project_status', '进行中'],
  ['project_status', '暂停中'],
  ['project_status', '待存档'],
  ['project_status', '待结算'],
  ['project_status', '已完结'],
  ['project_status', '已终止'],
  // 专业类别（Q6）
  ['major_type', '土建'],
  ['major_type', '安装'],
  ['major_type', '市政'],
  ['major_type', '园林'],
  ['major_type', '装饰'],
  ['major_type', '智能化'],
  ['major_type', '钢筋'],
  ['major_type', '其他'],
  // 来源类别（编辑项目内的来源类别，可自定义增减）
  ['source_category', '公司'],
  ['source_category', '个人'],
  ['source_category', '其他'],
  // 用品分类（家居·用品，可自定义增减）
  ['supply_category', '食品'],
  ['supply_category', '药品'],
  ['supply_category', '日用品'],
  ['supply_category', '其他'],
  // 设备类别（家居·设备，可自定义增减）
  ['equipment_category', '家电'],
  ['equipment_category', '暖通'],
  ['equipment_category', '水暖'],
  ['equipment_category', '电子'],
  ['equipment_category', '工具'],
  ['equipment_category', '户外'],
  ['equipment_category', '安防'],
  ['equipment_category', '其他'],
  // 统一阶段模板（通用兜底）
  ['stage_tpl', '接收', 5],
  ['stage_tpl', '进行中', 30],
  ['stage_tpl', '初稿', 25],
  ['stage_tpl', '调整稿', 20],
  ['stage_tpl', '完成', 20],
  // 阶段模板按项目类别分套，且区分主办 / 非主办（主办末节点为「报告」，非主办末节点为「完成」）
  ['stage_tpl_compile', '接收', 5],
  ['stage_tpl_compile', '进行中', 35],
  ['stage_tpl_compile', '初稿', 25],
  ['stage_tpl_compile', '调整稿', 20],
  ['stage_tpl_compile', '报告', 15],
  ['stage_tpl_compile_nonlead', '接收', 5],
  ['stage_tpl_compile_nonlead', '进行中', 35],
  ['stage_tpl_compile_nonlead', '初稿', 25],
  ['stage_tpl_compile_nonlead', '调整稿', 20],
  ['stage_tpl_compile_nonlead', '完成', 15],
  ['stage_tpl_audit', '接收', 5],
  ['stage_tpl_audit', '进行中', 25],
  ['stage_tpl_audit', '初稿', 20],
  ['stage_tpl_audit', '看现场', 15],
  ['stage_tpl_audit', '调整稿', 20],
  ['stage_tpl_audit', '报告', 15],
  ['stage_tpl_audit_nonlead', '接收', 5],
  ['stage_tpl_audit_nonlead', '进行中', 25],
  ['stage_tpl_audit_nonlead', '初稿', 20],
  ['stage_tpl_audit_nonlead', '看现场', 15],
  ['stage_tpl_audit_nonlead', '调整稿', 20],
  ['stage_tpl_audit_nonlead', '完成', 15],
  // 自定义阶段（不分主办/非主办）
  ['stage_tpl_custom', '接收', 5],
  ['stage_tpl_custom', '进行中', 30],
  ['stage_tpl_custom', '初稿', 25],
  ['stage_tpl_custom', '调整稿', 20],
  ['stage_tpl_custom', '完成', 20],
  // 资料「快速添加」常用字段（资料清单页勾选快捷添加，可在字典里自定义增减）
  ['doc_quick', '施工图'],
  ['doc_quick', '竣工图'],
  ['doc_quick', '合同'],
  ['doc_quick', '变更签证'],
  ['doc_quick', '开竣工报告'],
  ['doc_quick', '运距卡'],
  ['doc_quick', '会议纪要'],
  ['doc_quick', '结算书'],
  ['doc_quick', '计算式'],
  ['doc_quick', '计价文件'],
  ['doc_quick', '询价记录'],
  ['doc_quick', '现场照片'],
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
];

/**
 * 写入字典默认值。
 * 3a：按「大类」维度判断——若某字典大类已存在任意一条，则该大类整体跳过默认导入
 *（镜像升级不覆盖用户已在数据库里维护的小类；只有全新空类才写入整套默认）。
 * 版本机制：DICT_VERSION 每次 +1；某版若需「全覆盖」某个大类（如改状态顺序），
 * 在 DICT_OVERRIDE[版本号] 里登记该大类，升级时清空该大类并重导默认；
 * 未登记的大类一律不改小类（保持用户已维护的值）。
 */
const DICT_VERSION = 3;
const DICT_OVERRIDE = {
  2: ['project_status'],
  3: ['project_status', 'stage_tpl', 'stage_tpl_compile', 'stage_tpl_compile_nonlead', 'stage_tpl_audit', 'stage_tpl_audit_nonlead', 'stage_tpl_custom'],
};

function seedDict(db) {
  const ins = db.prepare(`INSERT INTO dict_items(category,value,weight,sort_order,created_at)
                          VALUES(?,?,?,?,?)`);
  const existCat = db.prepare(`SELECT COUNT(*) c FROM dict_items WHERE category=?`);
  const delCat = db.prepare(`DELETE FROM dict_items WHERE category=?`);

  // 读当前字典版本，汇总本次升级需「全覆盖」的大类
  const vrow = db.prepare(`SELECT value FROM meta WHERE key='dict_version'`).get();
  const curVer = vrow ? Number(vrow.value) : 0;
  const override = new Set();
  for (let v = curVer + 1; v <= DICT_VERSION; v++) (DICT_OVERRIDE[v] || []).forEach((c) => override.add(c));

  let i = 0;
  const known = {};
  const tx = db.transaction(() => {
    for (const cat of override) { delCat.run(cat); known[cat] = false; }   // 清空重导
    for (const row of DEFAULT_DICT) {
      const cat = row[0];
      if (known[cat] === undefined) known[cat] = existCat.get(cat).c > 0;
      if (known[cat]) continue;   // 该大类已有用户维护的数据 → 整类不导入默认
      ins.run(cat, row[1], row[2] ?? null, i++, now());
    }
  });
  tx();

  db.prepare(`INSERT INTO meta(key,value) VALUES('dict_version',?)
              ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(String(DICT_VERSION));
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

/**
 * 首次启动无项目时生成 50 条示例：覆盖 4 类型、8 状态、坏账、超期/临期、缺资料、
 * 来源仅用现有「公司/个人/其它」，年份跨 2023~2026，铺满各子表，另造生活模块数据。
 * 金额一律用「万元」记（W() 转分）；日期用绝对 'YYYY-MM-DD'（保证跨年）。
 */
function seedDemo(db) {
  const { addDays, today, nowStr } = require('../lib/date.js');
  const svc = require('../lib/projectService.js');
  const exist = db.prepare(`SELECT COUNT(*) c FROM projects WHERE import_batch=?`).get(DEMO_BATCH).c;
  if (exist > 0) return 0;

  const T = today();
  const off = (n) => addDays(T, n);          // 生活模块用（相对今天）
  const W = (x) => Math.round((x || 0) * 1e6); // 万元 -> 分

  // —— 备忘富文本（HTML，已按白名单字段构造）——
  const NOTE_FULL = '<h2>阶段安排</h2><p>已进入<strong>初稿</strong>阶段，重点核对工程量清单。</p><ul><li>施工图已收齐</li><li>结算书待对方送审</li></ul><div><input type="checkbox" checked>&nbsp;催办变更签证</div><div><input type="checkbox">&nbsp;补充运距卡</div>';
  const NOTE_TABLE = '<h2>对接要点</h2><table><tbody><tr><td>甲方</td><td>张科长</td><td>每周二例会</td></tr><tr><td>设计</td><td>李工</td><td>图纸答疑</td></tr></tbody></table>';
  const NOTE_SIMPLE = '<p>按图核对一遍清单，<strong>重点</strong>看土方与钢筋量。</p>';

  // 50 条项目：n=名称 t=类型 r=区域 c=委托单位 sc=来源类别 s=来源名称 e=委托日期 days=时限
  //            sub=送审/编制造价(万) aud=审定造价(万) area=面积 st=状态 lead=主办 bad=坏账
  //            覆盖：4 类型 × 主办/非主办 × 全部 7 状态 × 来源类别 × 年份 2023~2026
  const demo = [
    // —— 2023 年（8 条，多为已完结/已终止）——
    { n: '老城区道路改造预算编制', t: '预算编制', r: '经开区', c: '市政建设公司', sc: '公司', s: '市政建设公司', e: '2023-03-12', days: 25, sub: 4200, aud: 4150, area: 6000, st: '已完结', lead: 1 },
    { n: '政府办公楼结算审核', t: '结算审核', r: '高新区', c: '机关事务局', sc: '其他', s: '机关事务局', e: '2023-05-08', days: 40, sub: 8600, aud: 7980, area: 32000, st: '已完结', lead: 1, selfFee: 39.9, selfPays: [{ d: '2023-09-20', amt: 39.9, method: '对公转账' }], notes: '<p>项目已完结归档。</p>' },
    { n: '商业广场结算审核（坏账）', t: '结算审核', r: '高新区', c: '某置业公司', sc: '公司', s: '某置业公司', e: '2023-02-01', days: 60, sub: 15000, aud: 13500, area: 80000, st: '已终止', lead: 1, bad: 1, remark: '甲方资金链断裂，标记坏账', notes: '<p>项目已终止，费用无法收回，转坏账处理。</p>', selfFee: 67.5 },
    { n: '住宅小区预算审核', t: '预算审核', r: '高新区', c: '某开发商', sc: '公司', s: '某开发商', e: '2023-06-15', days: 20, sub: 5200, aud: 5150, area: 34000, st: '已完结', lead: 0, selfFee: 25.75, selfPays: [{ d: '2023-08-01', amt: 25.75, method: '对公转账' }] },
    { n: '学校宿舍楼结算编制', t: '结算编制', r: '城东片区', c: '教育局', sc: '其他', s: '教育局', e: '2023-04-20', days: 28, sub: 3100, aud: 3050, area: 12000, st: '已完结', lead: 1, selfFee: 15.25, selfPays: [{ d: '2023-07-10', amt: 15.25, method: '对公转账' }] },
    { n: '工业园道路预算编制', t: '预算编制', r: '经开区', c: '园区开发公司', sc: '公司', s: '园区开发公司', e: '2023-07-05', days: 22, sub: 3800, aud: 3760, area: 5000, st: '已完结', lead: 1, selfFee: 18.8, selfPays: [{ d: '2023-09-01', amt: 18.8, method: '对公转账' }] },
    { n: '酒店改造预算审核', t: '预算审核', r: '高新区', c: '张老板', sc: '个人', s: '张老板', e: '2023-08-18', days: 25, sub: 2800, aud: 2600, area: 16000, st: '已终止', lead: 1, remark: '酒店项目整体取消' },
    { n: '桥梁维修结算审核', t: '结算审核', r: '经开区', c: '桥梁管理处', sc: '其他', s: '桥梁管理处', e: '2023-09-10', days: 35, sub: 2300, aud: 2210, area: 2000, st: '已完结', lead: 1, selfFee: 11.05, selfPays: [{ d: '2023-12-15', amt: 11.05, method: '对公转账' }] },

    // —— 2024 年（12 条）——
    { n: '人民医院综合楼结算审核', t: '结算审核', r: '高新区', c: '市人民医院', sc: '公司', s: '市人民医院基建科', e: '2024-01-15', days: 40, sub: 9800, aud: 9120, area: 45000, st: '待结算', lead: 1, selfFee: 45.6, selfPays: [{ d: '2024-04-20', amt: 45.6, method: '对公转账' }], notes: NOTE_TABLE, contacts: [{ name: '张科长', unit: '市人民医院', role: '甲方对接', phone: '13800000001', wechat: 'zhangke' }] },
    { n: '市政管网改造预算编制', t: '预算编制', r: '城西片区', c: '水务集团', sc: '其他', s: '水务集团', e: '2024-02-20', days: 18, sub: 2100, aud: 2080, area: 0, st: '待存档', lead: 1, selfFee: 10.4, selfPays: [{ d: '2024-04-01', amt: 10.4, method: '对公转账' }] },
    { n: '学校教学楼预算审核', t: '预算审核', r: '城东片区', c: '教育局', sc: '其他', s: '教育局', e: '2024-03-05', days: 20, sub: 4000, aud: 3750, area: 15000, st: '待存档', lead: 0, selfFee: 18.75, selfPays: [{ d: '2024-05-01', amt: 18.75, method: '对公转账' }] },
    { n: '机械厂厂房结算编制', t: '结算编制', r: '经开区', c: '机械厂', sc: '公司', s: '机械厂', e: '2024-03-25', days: 30, sub: 2400, aud: 2350, area: 18000, st: '待结算', lead: 1, selfFee: 11.75, selfPays: [{ d: '2024-05-10', amt: 8, method: '对公转账', remark: '进度款' }, { d: '2024-07-01', amt: 3.75, method: '对公转账', remark: '尾款' }], fees: [{ name: '外聘专家咨询（刘工）', mode: 'rate', rate: 0.5, amt: 1.175, remark: '按结算额 0.5%' }], contacts: [{ name: '周厂长', unit: '机械厂', role: '负责人', phone: '13800000005' }] },
    { n: '商业街区结算审核', t: '结算审核', r: '城西片区', c: '王总', sc: '个人', s: '王总', e: '2024-04-12', days: 35, sub: 7200, aud: 6800, area: 38000, st: '待结算', lead: 1, selfFee: 34, selfPays: [{ d: '2024-07-01', amt: 34, method: '对公转账' }] },
    { n: '安置房预算编制', t: '预算编制', r: '经开区', c: '安置房建设办', sc: '公司', s: '安置房建设办', e: '2024-05-06', days: 25, sub: 4600, aud: 4550, area: 30000, st: '待存档', lead: 1, selfFee: 22.75, selfPays: [{ d: '2024-07-15', amt: 22.75, method: '对公转账' }] },
    { n: '政务中心办公大楼结算审核', t: '结算审核', r: '高新区', c: '机关事务局', sc: '公司', s: '机关事务局', e: '2024-05-20', days: 45, sub: 9500, aud: 8800, area: 46000, st: '已完结', lead: 1, selfFee: 44, selfPays: [{ d: '2024-10-01', amt: 44, method: '对公转账' }] },
    { n: '滨江公园景观预算编制', t: '预算编制', r: '城东片区', c: '园林局', sc: '其他', s: '园林局', e: '2024-06-10', days: 22, sub: 1800, aud: 1760, area: 25000, st: '待存档', lead: 1, selfFee: 8.8, selfPays: [{ d: '2024-08-01', amt: 8.8, method: '对公转账' }] },
    { n: '体育馆预算审核', t: '预算审核', r: '城东片区', c: '教育局', sc: '其他', s: '教育局', e: '2024-07-01', days: 18, sub: 3200, aud: 3000, area: 12000, st: '待存档', lead: 0, selfFee: 15, selfPays: [{ d: '2024-08-20', amt: 15, method: '对公转账' }] },
    { n: '道路桥梁结算编制', t: '结算编制', r: '经开区', c: '路桥公司', sc: '公司', s: '路桥公司', e: '2024-08-15', days: 28, sub: 2600, aud: 2540, area: 4000, st: '待结算', lead: 1, selfFee: 12.7, selfPays: [{ d: '2024-10-10', amt: 12.7, method: '对公转账' }] },
    { n: '商场装修预算审核', t: '预算审核', r: '高新区', c: '李总', sc: '个人', s: '李总', e: '2024-09-05', days: 20, sub: 1500, aud: 1420, area: 9000, st: '已终止', lead: 1, remark: '商场整体转租，项目取消' },
    { n: '地铁配套用房结算审核', t: '结算审核', r: '经开区', c: '轨道公司', sc: '公司', s: '轨道公司', e: '2024-10-12', days: 38, sub: 4100, aud: 3900, area: 20000, st: '待结算', lead: 1, selfFee: 19.5, selfPays: [{ d: '2025-01-01', amt: 19.5, method: '对公转账' }], contacts: [{ name: '褚工', unit: '轨道公司', role: '合约部', phone: '13800000008' }] },

    // —— 2025 年（15 条）——
    { n: '高新产业园厂房结算审核', t: '结算审核', r: '高新区', c: '产业园投资公司', sc: '公司', s: '产业园投资公司', e: '2025-01-10', days: 40, sub: 8800, aud: 7920, area: 50000, st: '暂停中', lead: 1, selfFee: 39.6, selfPays: [{ d: '2025-03-01', amt: 20, method: '对公转账', remark: '首款' }], handlers: [{ major: '土建', name: '赵工', amt: 1.2 }, { major: '市政', name: '钱工', amt: 0.9, remark: '室外配套' }], contacts: [{ name: '孙经理', unit: '产业园投资公司', role: '成本总监', phone: '13800000004', wechat: 'sunm' }], corr: [{ d: '2025-02-15', dir: '收文', ch: '现场', cp: '孙经理', sum: '对数会议纪要', reply: 0 }, { d: '2025-03-20', dir: '发文', ch: '微信', cp: '孙经理', sum: '发初稿对数版', reply: 1 }], notes: NOTE_TABLE },
    { n: '安置房项目结算审核', t: '结算审核', r: '经开区', c: '安置房建设办', sc: '其他', s: '安置房建设办', e: '2025-02-08', days: 35, sub: 6600, aud: 6100, area: 42000, st: '待结算', lead: 0, selfFee: 30.5, selfPays: [{ d: '2025-04-01', amt: 15, method: '对公转账' }] },
    { n: '机械厂二期结算编制', t: '结算编制', r: '经开区', c: '机械厂', sc: '公司', s: '机械厂', e: '2025-02-20', days: 30, sub: 2800, aud: 2740, area: 20000, st: '待结算', lead: 1, selfFee: 13.7, selfPays: [{ d: '2025-05-01', amt: 13.7, method: '对公转账' }] },
    { n: '老旧小区改造概算审核', t: '预算审核', r: '城西片区', c: '住建局', sc: '其他', s: '住建局', e: '2025-03-05', days: 15, sub: 3000, aud: 2860, area: 22000, st: '待存档', lead: 0, selfFee: 14.3, selfPays: [{ d: '2025-04-10', amt: 14.3, method: '对公转账' }] },
    { n: '环城路改造预算编制', t: '预算编制', r: '经开区', c: '交通局', sc: '其他', s: '交通局', e: '2025-03-18', days: 20, sub: 3500, aud: 3450, area: 8000, st: '待存档', lead: 1, selfFee: 17.25, selfPays: [{ d: '2025-05-01', amt: 17.25, method: '对公转账' }] },
    { n: '政务二期结算审核', t: '结算审核', r: '高新区', c: '机关事务局', sc: '公司', s: '机关事务局', e: '2025-04-01', days: 45, sub: 6800, aud: 6350, area: 38000, st: '已完结', lead: 1, selfFee: 31.75, selfPays: [{ d: '2025-08-01', amt: 31.75, method: '对公转账' }] },
    { n: '滨江公园二期预算编制', t: '预算编制', r: '城东片区', c: '园林局', sc: '其他', s: '园林局', e: '2025-04-15', days: 22, sub: 2000, aud: null, area: 28000, st: '进行中', lead: 1, remark: '设计方案调整，暂缓推进' },
    { n: '老街商业街区结算审核', t: '结算审核', r: '城西片区', c: '文旅集团', sc: '个人', s: '文旅集团吴总', e: '2025-05-06', days: 30, sub: 7200, aud: 6800, area: 38000, st: '进行中', lead: 1, selfFee: 34, selfPays: [{ d: '2025-06-20', amt: 15, method: '对公转账', remark: '进度款' }], attachments: [{ file: '老街结算初稿.pdf', cat: '报告' }, { file: '古建图纸.zip', cat: '图纸' }, { file: '施工合同.pdf', cat: '合同' }], contacts: [{ name: '吴总', unit: '文旅集团', role: '分管副总', phone: '13800000006' }], corr: [{ d: '2025-06-10', dir: '收文', ch: '邮件', cp: '吴总', sum: '发来结算对账电子版', reply: 0 }], notes: NOTE_TABLE },
    { n: '学校体育馆预算审核', t: '预算审核', r: '城东片区', c: '教育局', sc: '其他', s: '教育局', e: '2025-06-01', days: 18, sub: 4000, aud: 3750, area: 12000, st: '进行中', lead: 0, selfFee: 18.75 },
    { n: '印刷厂厂房改造结算编制', t: '结算编制', r: '经开区', c: '印刷厂', sc: '公司', s: '印刷厂', e: '2025-06-20', days: 28, sub: 1500, aud: 1470, area: 9000, st: '待存档', lead: 1, selfFee: 7.35, selfPays: [{ d: '2025-08-01', amt: 7.35, method: '对公转账' }] },
    { n: '住宅小区预算编制', t: '预算编制', r: '高新区', c: '某开发商', sc: '公司', s: '某开发商', e: '2025-07-08', days: 20, sub: 5200, aud: 5150, area: 34000, st: '待存档', lead: 0, selfFee: 25.75, selfPays: [{ d: '2025-08-20', amt: 25.75, method: '对公转账' }] },
    { n: '跨江大桥加固结算编制', t: '结算编制', r: '经开区', c: '桥梁管理处', sc: '其他', s: '桥梁管理处', e: '2025-08-01', days: 26, sub: 3000, aud: null, area: 6000, st: '进行中', lead: 1, selfFee: 15, handlers: [{ major: '市政', name: '冯工', amt: 1, remark: '桥梁加固专项' }] },
    { n: '烂尾商业广场结算审核（坏账）', t: '结算审核', r: '高新区', c: '某地产公司', sc: '公司', s: '某地产公司', e: '2025-08-20', days: 60, sub: 15000, aud: 13500, area: 80000, st: '暂停中', lead: 1, bad: 1, remark: '对方长期不配合对数，已提坏账', selfFee: 67.5 },
    { n: '酒店装修预算审核', t: '预算审核', r: '高新区', c: '陈老板', sc: '个人', s: '陈老板', e: '2025-09-10', days: 25, sub: 2800, aud: 2600, area: 16000, st: '已终止', lead: 1, remark: '酒店转让，项目终止' },
    { n: '地铁二期配套结算审核', t: '结算审核', r: '经开区', c: '轨道公司', sc: '公司', s: '轨道公司', e: '2025-10-15', days: 38, sub: 4600, aud: 4350, area: 22000, st: '待结算', lead: 1, selfFee: 21.75, selfPays: [{ d: '2025-12-20', amt: 21.75, method: '对公转账' }] },

    // —— 2026 年（15 条，进行中/超期/临期/缺资料）——
    { n: '人民医院综合楼结算审核', t: '结算审核', r: '高新区', c: '市人民医院', sc: '公司', s: '市人民医院基建科', e: '2026-01-08', days: 30, sub: 5800, aud: 5120, area: 32000, st: '进行中', lead: 1, remark: '超期项目，催办中', notes: NOTE_FULL, selfFee: 25.6, selfPays: [{ d: '2026-02-01', amt: 25.6, method: '对公转账', remark: '全额结清' }], fees: [{ name: '外聘专家咨询（王工）', mode: 'fixed', amt: 3, due: '2026-03-01', remark: '结算疑难问题咨询', pays: [{ d: '2026-02-15', amt: 1.5, method: '微信', remark: '预付一半' }] }], handlers: [{ major: '土建', name: '李工', amt: 0.8, remark: '主体部分' }, { major: '安装', name: '陈工', amt: 0.6, remark: '机电部分' }], contacts: [{ name: '张科长', unit: '市人民医院', role: '甲方对接', phone: '13800000001', wechat: 'zhangke', email: 'zk@yy.com' }], corr: [{ d: '2026-02-10', dir: '收文', ch: '微信', cp: '张科长', sum: '送来变更签证扫描件', reply: 1 }, { d: '2026-02-20', dir: '发文', ch: '邮件', cp: '张科长', sum: '初稿已发出，请审核', reply: 0 }], attachments: [{ file: '结算书.pdf', cat: '报告' }, { file: '施工图-建筑.zip', cat: '图纸' }], docReceived: { '施工图': 1, '竣工图': 1, '合同': 1, '结算书': 1 }, stageRemarks: { '初稿': '核减额偏大，需再核实土方量' } },
    { n: '市政道路工程预算编制', t: '预算编制', r: '经开区', c: '城投集团', sc: '其他', s: '城投集团工程部', e: '2026-03-01', days: 6, sub: null, aud: null, area: null, st: '进行中', lead: 1, remark: '临期，资料未齐', notes: NOTE_SIMPLE, contacts: [{ name: '王主任', unit: '城投集团', role: '甲方对接', phone: '13800000002' }], docReceived: { '施工图': 1, '合同': 0 } },
    { n: '学校教学楼结算编制', t: '结算编制', r: '城东片区', c: '教育局', sc: '其他', s: '教育局基建办', e: '2026-03-10', days: 25, sub: 4500, aud: 4380, area: 15000, st: '进行中', lead: 1, notes: NOTE_SIMPLE, selfFee: 21.9, contacts: [{ name: '刘老师', unit: '教育局', role: '经办人', phone: '13800000003' }] },
    { n: '商业综合体预算审核', t: '预算审核', r: '高新区', c: '某置业公司', sc: '公司', s: '某置业公司成本部', e: '2026-03-15', days: 30, sub: 12000, aud: 10800, area: 60000, st: '进行中', lead: 1, selfFee: 54, selfPays: [{ d: '2026-04-01', amt: 30, method: '对公转账', remark: '首款' }] },
    { n: '高新区厂房结算审核', t: '结算审核', r: '高新区', c: '产业园投资公司', sc: '公司', s: '产业园投资公司', e: '2026-03-22', days: 35, sub: 6200, aud: 5800, area: 35000, st: '进行中', lead: 1, selfFee: 29 },
    { n: '市政管网改造预算编制', t: '预算编制', r: '城西片区', c: '水务集团', sc: '其他', s: '水务集团', e: '2026-04-01', days: 15, sub: null, aud: null, area: null, st: '进行中', lead: 1, remark: '管网图纸待提供', notes: NOTE_SIMPLE, docReceived: {}, contacts: [{ name: '郑工', unit: '水务集团', role: '技术负责', phone: '13800000007' }] },
    { n: '学校体育馆预算审核', t: '预算审核', r: '城东片区', c: '教育局', sc: '其他', s: '教育局', e: '2026-04-10', days: 18, sub: 4000, aud: 3750, area: 12000, st: '进行中', lead: 0, selfFee: 18.75 },
    { n: '安置房结算审核', t: '结算审核', r: '经开区', c: '安置房建设办', sc: '公司', s: '安置房建设办', e: '2026-04-20', days: 30, sub: 5600, aud: 5200, area: 36000, st: '暂停中', lead: 1, selfFee: 26, selfPays: [{ d: '2026-05-15', amt: 13, method: '对公转账' }] },
    { n: '道路改造预算编制', t: '预算编制', r: '经开区', c: '交通局', sc: '公司', s: '交通局', e: '2026-05-01', days: 20, sub: 3000, aud: null, area: 7000, st: '待接收', lead: 1 },
    { n: '厂房结算编制', t: '结算编制', r: '经开区', c: '赵老板', sc: '个人', s: '赵老板', e: '2026-05-10', days: 28, sub: 1600, aud: null, area: 10000, st: '进行中', lead: 1 },
    { n: '桥梁加固结算编制', t: '结算编制', r: '经开区', c: '桥梁管理处', sc: '其他', s: '桥梁管理处', e: '2026-05-18', days: 26, sub: 2200, aud: null, area: 4000, st: '进行中', lead: 1, notes: NOTE_SIMPLE, handlers: [{ major: '市政', name: '冯工', amt: 1, remark: '桥梁加固专项' }] },
    { n: '商业街预算审核', t: '预算审核', r: '城西片区', c: '文旅集团', sc: '个人', s: '文旅集团', e: '2026-06-01', days: 20, sub: 2600, aud: 2440, area: 15000, st: '进行中', lead: 0, selfFee: 12.2 },
    { n: '医院新楼预算编制', t: '预算编制', r: '高新区', c: '市人民医院', sc: '公司', s: '市人民医院', e: '2026-06-10', days: 25, sub: 6800, aud: null, area: 40000, st: '进行中', lead: 1 },
    { n: '学校宿舍结算审核', t: '结算审核', r: '城东片区', c: '教育局', sc: '其他', s: '教育局', e: '2026-06-20', days: 32, sub: 3400, aud: 3180, area: 13000, st: '待结算', lead: 1, selfFee: 15.9 },
    { n: '产业园预算编制', t: '预算编制', r: '高新区', c: '产业园投资公司', sc: '公司', s: '产业园投资公司', e: '2026-07-01', days: 22, sub: 5000, aud: null, area: 30000, st: '待接收', lead: 1 },
  ];

  // 预编译语句
  const insP = db.prepare(`INSERT INTO projects(code,name,project_type,report_no,region,client_unit,build_unit,construct_unit,
      entrust_date,deadline_days,deadline_date,submit_cents,audit_cents,area_m2,status,is_lead,is_bad_debt,bad_debt_at,
      source_category,source,remark,notes,import_batch,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insDoc = db.prepare(`INSERT INTO doc_items(project_id,name,is_required,received,sort_order) VALUES(?,?,1,0,?)`);
  const insFee = db.prepare(`INSERT INTO fees(project_id,fee_name,calc_mode,base_cents,rate,fee_cents,due_date,remark) VALUES(?,?,?,?,?,?,?,?)`);
  const insPay = db.prepare(`INSERT INTO payments(fee_id,pay_date,amount_cents,method,remark) VALUES(?,?,?,?,?)`);
  const insHandler = db.prepare(`INSERT INTO other_handlers(project_id,major_type,handler_name,amount_cents,remark,sort_order) VALUES(?,?,?,?,?,?)`);
  const insContact = db.prepare(`INSERT INTO contacts(project_id,name,unit,role,phone,wechat,email) VALUES(?,?,?,?,?,?,?)`);
  const insCorr = db.prepare(`INSERT INTO correspondences(project_id,occur_at,direction,channel,counterpart,summary,need_reply) VALUES(?,?,?,?,?,?,?)`);
  const insAtt = db.prepare(`INSERT INTO attachments(project_id,file_name,stored_path,file_size,file_type,category,uploaded_at) VALUES(?,?,?,?,?,?,?)`);
  const updDoc = db.prepare(`UPDATE doc_items SET received=1, received_date=?, from_whom=? WHERE id=?`);
  const updStage = db.prepare(`UPDATE stages SET status=?, actual_date=? WHERE id=?`);
  const updStageRemark = db.prepare(`UPDATE stages SET remark=? WHERE id=?`);

  /** 按项目状态推进阶段（已完成数 + 当前进行中），返回当前阶段 id */
  function applyProgress(pid, stages, status, remarks) {
    const total = stages.length;
    let done = 0;
    if (status === '待存档' || status === '待结算') done = Math.max(0, total - 1);
    else if (status === '已完结' || status === '已终止') done = total;
    // 待接收：阶段全部「未开始」；进行中/暂停中：0 完成，第一阶段「进行中」
    const isNew = status === '待接收';
    let currentId = stages[0] ? stages[0].id : null;
    stages.forEach((s, i) => {
      if (i < done) updStage.run('已完成', s.plan_date, s.id);
      else if (i === done && done < total && !isNew) { updStage.run('进行中', null, s.id); currentId = s.id; }
      else if (isNew && i === 0) { updStage.run('未开始', null, s.id); currentId = s.id; }
      if (remarks && remarks[s.name]) updStageRemark.run(remarks[s.name], s.id);
    });
    if (done >= total && total) currentId = stages[total - 1].id;
    return currentId;
  }

  let n = 0;
  db.transaction(() => {
    for (const s of demo) {
      const code = svc.nextCode(db);
      const entrust = s.e;
      const deadline = entrust && s.days ? addDays(entrust, s.days) : null;
      const r = insP.run(code, s.n, s.t, null, s.r, s.c, null, null,
        entrust, s.days, deadline,
        s.sub != null ? W(s.sub) : null, s.aud != null ? W(s.aud) : null, s.area || null,
        s.st, s.lead ? 1 : 0, s.bad ? 1 : 0, s.bad ? nowStr() : null,
        s.sc || null, s.s || null, s.remark || null, s.notes || null, DEMO_BATCH, nowStr(), nowStr());
      const pid = Number(r.lastInsertRowid);

      // 阶段生成 + 按状态推进 + 备注（区分主办/非主办）
      const stages = svc.generateStages(db, pid, entrust, s.days, s.t, s.lead ? 1 : 0);
      const curId = applyProgress(pid, stages, s.st, s.stageRemarks);
      if (curId) db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(curId, pid);

      // 资料清单：按示例数据 docReceived 直接生成（key=资料名，value=1已收/0缺资料）
      const got = s.docReceived || {};
      Object.entries(got).forEach(([name, received], i) => {
        const r = insDoc.run(pid, name, i);
        if (received) updDoc.run(entrust, s.c, Number(r.lastInsertRowid));
      });

      // 本人收费（万元） + 其收款流水
      const selfId = svc.ensureSelfFee(db, pid);
      if (s.selfFee != null) db.prepare(`UPDATE fees SET fee_cents=? WHERE id=?`).run(W(s.selfFee), selfId);
      for (const pay of (s.selfPays || [])) insPay.run(selfId, pay.d, W(pay.amt), pay.method || null, pay.remark || null);

      // 其他费用（他人/外聘等）+ 各自收款
      for (const f of (s.fees || [])) {
        const fr = insFee.run(pid, f.name, f.mode, f.base != null ? W(f.base) : null, f.rate != null ? f.rate : null,
          f.amt != null ? W(f.amt) : 0, f.due || null, f.remark || null);
        const fid = Number(fr.lastInsertRowid);
        for (const pay of (f.pays || [])) insPay.run(fid, pay.d, W(pay.amt), pay.method || null, pay.remark || null);
      }

      // 其他专业经办 / 联系人 / 往来 / 附件
      (s.handlers || []).forEach((h, i) => insHandler.run(pid, h.major, h.name, h.amt != null ? W(h.amt) : null, h.remark || null, i));
      (s.contacts || []).forEach((c) => insContact.run(pid, c.name, c.unit, c.role, c.phone, c.wechat || null, c.email || null));
      (s.corr || []).forEach((c) => insCorr.run(pid, c.d, c.dir, c.ch, c.cp, c.sum, c.reply ? 1 : 0));
      (s.attachments || []).forEach((a) => insAtt.run(pid, a.file, `demo/${a.file}`, 1024, a.file.split('.').pop() || 'bin', a.cat, nowStr()));

      n++;
    }
  })();

  // 日程计划示例：把 3 个进行中示例项目的当前阶段拉入日程（source_type=stage），
  // 另加手动事项（计划/生活类），带 demo_batch 标记随清空示例一并删除
  const insTodo = db.prepare(`INSERT INTO todos(title,plan_date,time,type,place,source_type,source_id,project_id,due_date,done,demo_batch,sort_order)
                              VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
  const curStages = db.prepare(`SELECT p.id pid, p.name pname, s.id sid, s.name sname
    FROM projects p JOIN stages s ON s.id=p.current_stage_id
    WHERE p.import_batch=? AND p.status='进行中' ORDER BY p.id LIMIT 3`).all(DEMO_BATCH);
  curStages.forEach((t, i) => {
    insTodo.run(`${t.pname} - ${t.sname}`, addDays(T, 1 + i), '上午', 'work', null, 'stage', t.sid, t.pid, null, 0, DEMO_BATCH, i);
  });
  insTodo.run('整理本周项目台账', addDays(T, 2), '下午', 'work', '办公室', 'manual', null, null, null, 0, DEMO_BATCH, 3);
  insTodo.run('和甲方核对变更签证清单', addDays(T, 0), '晚上', 'work', null, 'manual', null, null, null, 0, DEMO_BATCH, 4);
  insTodo.run('周末去超市采购', addDays(T, 1), '上午', 'life', null, 'manual', null, null, null, 0, DEMO_BATCH, 5);
  insTodo.run('上次健身打卡', addDays(T, -2), '晚上', 'life', null, 'manual', null, null, null, 1, DEMO_BATCH, 6);

  seedLife(db, T, off);
  return n;
}

/** 生活模块示例：超级日历 / 健身计划+打卡+身体数据 / 出游 / 奖励（带 demo_batch 标记，清空示例时一并删除） */
function seedLife(db, T, off) {
  const { nowStr } = require('../lib/date.js');
  const DB = DEMO_BATCH;
  // 超级日历事件（生日/纪念日/考试倒数，每年重复）
  const insEv = db.prepare(`INSERT INTO life_events(title,event_date,category,repeat_mode,note,sort_order,demo_batch,created_at) VALUES(?,?,?,?,?,?,?,?)`);
  const existEv = db.prepare(`SELECT COUNT(*) c FROM life_events WHERE deleted_at IS NULL`).get().c;
  if (existEv === 0) {
    [
      ['家人生日', '1990-01-01', '生日', 'yearly', '记得提前准备', 0],
      ['结婚纪念日', '2018-10-01', '纪念日', 'yearly', '', 1],
      ['一级造价师考试', `${T.slice(0, 4)}-10-19`, '考试', 'none', '距考试还有 N 天', 2],
      ['爸妈结婚纪念日', '1985-12-28', '纪念日', 'yearly', '', 3],
    ].forEach((e) => insEv.run(e[0], e[1], e[2], e[3], e[4], e[5], DB, nowStr()));
  }

  // 健身计划 + 打卡 + 身体数据
  const insPlan = db.prepare(`INSERT INTO fitness_plans(name,detail,color,repeat_type,weekdays,interval_days,start_date,archived,sort_order,demo_batch,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  const existPlan = db.prepare(`SELECT COUNT(*) c FROM fitness_plans`).get().c;
  if (existPlan === 0) {
    const p1 = insPlan.run('晨跑 5 公里', '绕公园一圈，配速 6min/km', 'green', 'daily', null, 1, off(-30), 0, 0, DB, nowStr());
    const p2 = insPlan.run('力量训练', '俯卧撑 + 深蹲 + 平板支撑', 'purple', 'weekly', '1,3,5', 1, off(-30), 0, 1, DB, nowStr());
    const p3 = insPlan.run('周末骑行', '绿道骑行 30km', 'orange', 'weekly', '6,0', 1, off(-30), 0, 2, DB, nowStr());
    const insCk = db.prepare(`INSERT OR IGNORE INTO fitness_checkins(plan_id,checkin_date,note,demo_batch,created_at) VALUES(?,?,?,?,?)`);
    for (let i = 7; i >= 1; i--) insCk.run(Number(p1.lastInsertRowid), off(-i), i % 3 === 0 ? '状态不错' : null, DB, nowStr());
    insCk.run(Number(p2.lastInsertRowid), off(-1), '练了腿', DB, nowStr());
    insCk.run(Number(p2.lastInsertRowid), off(-3), null, DB, nowStr());
    insCk.run(Number(p3.lastInsertRowid), off(-6), '骑了 28km', DB, nowStr());
    const insBody = db.prepare(`INSERT OR IGNORE INTO body_records(record_date,height_cm,weight_kg,body_fat,muscle_kg,note,demo_batch,created_at) VALUES(?,?,?,?,?,?,?,?)`);
    insBody.run(off(-30), 175, 78.5, 22.1, 58.0, '开始记录', DB, nowStr());
    insBody.run(off(-15), 175, 77.0, 21.5, 58.6, '跑步见效', DB, nowStr());
    insBody.run(off(-1), 175, 76.2, 21.0, 59.0, '继续坚持', DB, nowStr());
  }

  // 出游计划
  const insTrip = db.prepare(`INSERT INTO leisure_trips(title,plan_date,end_date,companions,transport,plan_txt,note,status,sort_order,demo_batch,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  const existTrip = db.prepare(`SELECT COUNT(*) c FROM leisure_trips`).get().c;
  if (existTrip === 0) {
    insTrip.run('假期山野自驾', off(23), off(29), '和家人', '自驾', '出发地→山间小镇→返程', '提前订酒店', 'pending', 0, DB, nowStr());
    insTrip.run('周末公园徒步', off(3), off(3), '和家人', '公交', '环湖步道往返', '带水和干粮', 'pending', 1, DB, nowStr());
    insTrip.run('周末海边两日游', off(-130), off(-128), '全家', '动车', '老城→海边栈道→返程', '已回程', 'done', 2, DB, nowStr());
  }

  // 奖励计划
  const insRew = db.prepare(`INSERT INTO leisure_rewards(condition_txt,reward,target_type,unit,target_value,progress,note,status,sort_order,demo_batch,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  const existRew = db.prepare(`SELECT COUNT(*) c FROM leisure_rewards`).get().c;
  if (existRew === 0) {
    insRew.run('坚持晨跑 30 天', '奖励一双新跑鞋', 'days', '天', 30, 12, '已经坚持 12 天', 'pending', 0, DB, nowStr());
    insRew.run('减重到 70kg', '奖励一顿大餐', 'weight', 'kg', 70, 76.2, '从 78.5 起', 'pending', 1, DB, nowStr());
    insRew.run('本月读完 2 本书', '奖励一台新游戏', 'count', '本', 2, 2, '已完成，随时可兑换', 'done', 2, DB, nowStr());
  }
}

function clearDemo(db) {
  let cleared = 0;
  cleared += db.prepare(`SELECT COUNT(*) c FROM projects WHERE import_batch=?`).get(DEMO_BATCH).c;
  db.prepare(`DELETE FROM projects WHERE import_batch=?`).run(DEMO_BATCH);
  // 生活模块示例一并清空（demo_batch 标记；打卡随示例计划级联删除兜底，这里先清再删计划）
  cleared += db.prepare(`SELECT COUNT(*) c FROM life_events WHERE demo_batch=?`).get(DEMO_BATCH).c;
  db.prepare(`DELETE FROM life_events WHERE demo_batch=?`).run(DEMO_BATCH);
  cleared += db.prepare(`SELECT COUNT(*) c FROM fitness_checkins
    WHERE demo_batch=? OR plan_id IN (SELECT id FROM fitness_plans WHERE demo_batch=?)`).get(DEMO_BATCH, DEMO_BATCH).c;
  db.prepare(`DELETE FROM fitness_checkins WHERE demo_batch=? OR plan_id IN (SELECT id FROM fitness_plans WHERE demo_batch=?)`)
    .run(DEMO_BATCH, DEMO_BATCH);
  cleared += db.prepare(`SELECT COUNT(*) c FROM fitness_plans WHERE demo_batch=?`).get(DEMO_BATCH).c;
  db.prepare(`DELETE FROM fitness_plans WHERE demo_batch=?`).run(DEMO_BATCH);
  cleared += db.prepare(`SELECT COUNT(*) c FROM body_records WHERE demo_batch=?`).get(DEMO_BATCH).c;
  db.prepare(`DELETE FROM body_records WHERE demo_batch=?`).run(DEMO_BATCH);
  cleared += db.prepare(`SELECT COUNT(*) c FROM leisure_trips WHERE demo_batch=?`).get(DEMO_BATCH).c;
  db.prepare(`DELETE FROM leisure_trips WHERE demo_batch=?`).run(DEMO_BATCH);
  cleared += db.prepare(`SELECT COUNT(*) c FROM leisure_rewards WHERE demo_batch=?`).get(DEMO_BATCH).c;
  db.prepare(`DELETE FROM leisure_rewards WHERE demo_batch=?`).run(DEMO_BATCH);
  // 日程计划示例（demo_batch 标记；手动事项与阶段事项一并清空）
  cleared += db.prepare(`SELECT COUNT(*) c FROM todos WHERE demo_batch=?`).get(DEMO_BATCH).c;
  db.prepare(`DELETE FROM todos WHERE demo_batch=?`).run(DEMO_BATCH);

  // 兜底：老版本生成的示例没有 demo_batch 标记（升级前的数据），按示例内容特征清除，
  // 自建数据（改过名/内容不一致）不受影响
  cleared += clearLegacyDemo(db);
  return cleared;
}

const LEGACY_DEMO = {
  life_events: ['老大生日', '结婚纪念日', '一级造价师考试', '爸妈结婚纪念日'],
  fitness_plans: ['晨跑 5 公里', '力量训练', '周末骑行'],
  leisure_trips: ['国庆川西自驾', '周末鼓山徒步', '五一厦门三日游'],
  leisure_rewards: ['坚持晨跑 30 天', '减重到 70kg', '本月读完 2 本书'],
};
function clearLegacyDemo(db) {
  let n = 0;
  const phEvent = LEGACY_DEMO.life_events.map(() => '?').join(',');
  n += db.prepare(`SELECT COUNT(*) c FROM life_events WHERE demo_batch IS NULL AND title IN (${phEvent})`)
    .get(...LEGACY_DEMO.life_events).c;
  db.prepare(`DELETE FROM life_events WHERE demo_batch IS NULL AND title IN (${phEvent})`)
    .run(...LEGACY_DEMO.life_events);

  // 老示例计划（demo_batch 为空但名称命中示例）
  let legacyPlanIds = db.prepare(`
    SELECT id FROM fitness_plans WHERE demo_batch IS NULL AND name IN (${['晨跑 5 公里', '力量训练', '周末骑行'].map(() => '?').join(',')})`)
    .all('晨跑 5 公里', '力量训练', '周末骑行').map((r) => r.id);
  if (legacyPlanIds.length) {
    const phPlans = legacyPlanIds.map(() => '?').join(',');
    n += db.prepare(`SELECT COUNT(*) c FROM fitness_checkins WHERE plan_id IN (${phPlans})`).get(...legacyPlanIds).c;
    db.prepare(`DELETE FROM fitness_checkins WHERE plan_id IN (${phPlans})`).run(...legacyPlanIds);
    n += legacyPlanIds.length;
    db.prepare(`DELETE FROM fitness_plans WHERE id IN (${phPlans})`).run(...legacyPlanIds);
  }

  // 老示例身体数据：身高/体重/备注与示例完全一致的组合
  const legacyBody = db.prepare(`
    SELECT id FROM body_records WHERE demo_batch IS NULL AND height_cm=175
      AND ((weight_kg=78.5 AND note='开始记录') OR (weight_kg=77.0 AND note='跑步见效') OR (weight_kg=76.2 AND note='继续坚持'))`)
    .all();
  if (legacyBody.length) {
    n += legacyBody.length;
    const phBody = legacyBody.map(() => '?').join(',');
    db.prepare(`DELETE FROM body_records WHERE id IN (${phBody})`).run(...legacyBody.map((r) => r.id));
  }

  const phTrip = LEGACY_DEMO.leisure_trips.map(() => '?').join(',');
  n += db.prepare(`SELECT COUNT(*) c FROM leisure_trips WHERE demo_batch IS NULL AND title IN (${phTrip})`)
    .get(...LEGACY_DEMO.leisure_trips).c;
  db.prepare(`DELETE FROM leisure_trips WHERE demo_batch IS NULL AND title IN (${phTrip})`)
    .run(...LEGACY_DEMO.leisure_trips);

  const phRew = LEGACY_DEMO.leisure_rewards.map(() => '?').join(',');
  n += db.prepare(`SELECT COUNT(*) c FROM leisure_rewards WHERE demo_batch IS NULL AND condition_txt IN (${phRew})`)
    .get(...LEGACY_DEMO.leisure_rewards).c;
  db.prepare(`DELETE FROM leisure_rewards WHERE demo_batch IS NULL AND condition_txt IN (${phRew})`)
    .run(...LEGACY_DEMO.leisure_rewards);
  return n;
}

module.exports = { DEFAULT_DICT, seedDict, planStageDates, seedDemo, clearDemo, DEMO_BATCH };
