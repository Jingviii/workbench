'use strict';

// 旧项目数据导入（PRD 5.11，FR-IMP-*，AC-10.x）
// 模板 6 张工作表；上传→校验预览(不写库)→确认导入(单事务+自动备份+批次号)

const ExcelJS = require('exceljs');
const d = require('./date.js');
const m = require('./money.js');
const svc = require('./projectService.js');

// 项目表基础列（匹配现有字段：来源拆「类别/名称」；「费用名称」列已随经手人废除而移除）
const COLUMNS = [
  ['项目编号', 'code'], ['项目名称', 'name'], ['项目类型', 'project_type'], ['报告文号', 'report_no'],
  ['来源类别', 'source_category'], ['来源名称', 'source'],
  ['项目区域', 'region'], ['委托单位', 'client_unit'], ['建设单位', 'build_unit'], ['施工单位', 'construct_unit'],
  ['委托时间', 'entrust_date'], ['时限天数', 'deadline_days'], ['应完成日期', 'deadline_date'],
  ['送审造价（元）', 'submit'], ['审定造价（元）', 'audit'], ['建筑面积（m²）', 'area_m2'],
  ['项目状态', 'status'], ['是否主办', 'is_lead'], ['当前阶段', 'current_stage'],
  ['计费方式', 'calc_mode'],
  ['计费基数（元）', 'base'], ['费率（%）', 'rate'], ['应收金额（元）', 'fee'], ['约定收款日期', 'due_date'],
  ['已收金额（元）', 'paid'], ['坏账', 'is_bad_debt'], ['备注', 'remark'],
];

function dictValues(db, cat) {
  return db.prepare(`SELECT value FROM dict_items WHERE category=? ORDER BY sort_order`).all(cat).map((r) => r.value);
}

/** 所有阶段模板的并集（编制主办/非主办、审核主办/非主办、自定义），用于导入模板列和识别 */
function allStageNames(db) {
  const cats = ['stage_tpl_compile', 'stage_tpl_compile_nonlead', 'stage_tpl_audit', 'stage_tpl_audit_nonlead', 'stage_tpl_custom', 'stage_tpl'];
  const seen = new Set();
  const out = [];
  for (const cat of cats) {
    const vals = db.prepare(`SELECT value FROM dict_items WHERE category=? ORDER BY sort_order`).all(cat).map((r) => r.value);
    for (const v of vals) { if (!seen.has(v)) { seen.add(v); out.push(v); } }
  }
  return out;
}

/** 各阶段的「实际完成日期」列（按所有阶段模板的并集生成） */
function stageDoneColumns(db) {
  return allStageNames(db).map((s) => [`${s}完成日期`]);
}

/** 模板完整列 = 基础列 + 各阶段完成日期列 */
function allColumns(db) {
  return [...COLUMNS, ...stageDoneColumns(db)];
}

/** 判断某表头是否为「XX完成日期」列，返回阶段名 */
function stageOfColumn(header, db) {
  const stages = allStageNames(db);
  return stages.find((s) => header === `${s}完成日期`) || null;
}

/**
 * 生成模板（FR-IMP-01 / AC-10.1）
 * 只有两张表：「填写说明」+「项目」（其余子表已按需求移除）
 */
async function buildTemplate(db) {
  const wb = new ExcelJS.Workbook();
  wb.creator = '造价个人工作台';

  const help = wb.addWorksheet('填写说明');
  help.columns = [{ width: 30 }, { width: 66 }];
  help.addRow(['字段', '说明']);
  help.addRow(['项目名称', '必填。其余字段均可留空。']);
  help.addRow(['项目类型', `可选值：${dictValues(db, 'project_type').join(' / ')}（可在「设置→字典设置」里增删）`]);
  help.addRow(['项目状态', `可选值：${dictValues(db, 'project_status').join(' / ')}（留空默认"待接收"）`]);
  help.addRow(['是否主办', '填"是"或"1"表示你是主办方，留空默认否']);
  help.addRow(['当前阶段', `可选值：${allStageNames(db).join(' / ')}`]);
  help.addRow(['计费方式', '基数费率 / 核减提成 / 固定金额']);
  help.addRow(['应收金额（元）', '统一记入该项目的「本人收费」；已收金额记入同一笔的收款流水']);
  help.addRow(['委托时间 / 应完成日期', '格式 YYYY-MM-DD，如 2026-09-01。填了委托时间+时限天数会自动算应完成日期']);
  help.addRow(['金额', '单位：元，可带千分位，如 1,200,000']);
  help.addRow(['坏账', '填"是"或"1"表示坏账，留空默认否']);
  help.addRow(['各「XX完成日期」列', '对应各进度阶段的实际完成日期，格式 YYYY-MM-DD。填了会自动把该阶段标记为已完成']);
  help.addRow(['来源类别', `可选值：${dictValues(db, 'source_category').join(' / ')}（可在「设置→字典设置」里增删）`]);
  help.addRow(['来源名称', '自由填写（公司名或其他来源），导入后可在项目台账按来源筛选']);
  help.addRow(['示例', '下方「项目」页已含 2 行示例，导入前请删除或修改。']);

  const cols = allColumns(db);
  const ws = wb.addWorksheet('项目');
  ws.columns = cols.map(([header]) => ({ header, width: Math.max(12, header.length * 2 + 4) }));
  // 按位置写入，避免 key/中文表头映射错位
  const row = (vals) => cols.map(([h]) => vals[h] ?? '');
  ws.addRow(row({ '项目名称': '示例项目一', '项目类型': '结算审核', '项目区域': '高新区', '委托单位': '示例单位', '委托时间': '2026-09-01', '时限天数': 15 }));
  ws.addRow(row({ '项目名称': '示例项目二', '项目类型': '预算编制', '委托时间': '2026-08-20', '时限天数': 20 }));

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** 单元格值归一化（开发计划 7.10：Date/Number/字符串 统一处理） */
function cellText(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const p = (n) => String(n).padStart(2, '0');
    return `${v.getUTCFullYear()}-${p(v.getUTCMonth() + 1)}-${p(v.getUTCDate())}`;
  }
  if (v && typeof v === 'object') {
    // exceljs 富文本/公式对象
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if (v.result !== undefined) return String(v.result);
    if (v.text !== undefined) return String(v.text);
    return '';
  }
  return String(v).trim();
}

async function readWorkbook(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const out = { projects: [], stages: [], contacts: [], handlers: [], docs: [] };
  const read = (sheetName, mapFn) => {
    const ws = wb.getWorksheet(sheetName);
    if (!ws) return;
    const headers = [];
    ws.eachRow((row, n) => {
      const vals = row.values;   // 1-based 位置数组，避免 RichText/key 映射问题
      if (n === 1) {
        for (let i = 1; i < vals.length; i++) headers[i] = cellText(vals[i]);
        return;
      }
      const rec = {};
      let empty = true;
      for (let i = 1; i < vals.length; i++) {
        const h = headers[i] || `col${i}`;
        const t = cellText(vals[i]);
        rec[h] = t;
        if (t !== '') empty = false;
      }
      if (!empty) mapFn(rec);
    });
  };
  read('项目', (rec) => out.projects.push(rec));
  // 兼容旧模板「进度节点」和新模板「进度阶段」两种 sheet 名
  read(wb.getWorksheet('进度阶段') ? '进度阶段' : '进度节点', (rec) => out.stages.push(rec));
  read('联系人', (rec) => out.contacts.push(rec));
  read('其他专业经办', (rec) => out.handlers.push(rec));
  read('资料清单', (rec) => out.docs.push(rec));
  return out;
}

function decodeCsv(buf) {
  // BOM 优先 UTF-8
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) {
    return buf.subarray(3).toString('utf8');
  }
  // 先按 UTF-8 试解；出现替换符（U+FFFD）说明大概率是 GBK（Windows Excel 常见）
  const utf8 = buf.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8;
  try { return new TextDecoder('gbk').decode(buf); }
  catch { return utf8; }
}

function parseCsvLine(line) {
  const out = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQ) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
      else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

function readCsv(buffer) {
  const text = decodeCsv(buffer).replace(/\r/g, '');
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  if (lines.length < 2) return { projects: [] };
  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const projects = lines.slice(1).map((l) => {
    const cells = parseCsvLine(l);
    const rec = {};
    headers.forEach((h, i) => { rec[h] = (cells[i] || '').trim(); });
    return rec;
  });
  return { projects };
}

const CALC_MODES = ['base_rate', 'cut_rate', 'fixed'];
const CALC_LABEL = { '基数费率': 'base_rate', '核减提成': 'cut_rate', '固定金额': 'fixed' };

/** 解析坏账标记 */
function parseBad(v) {
  const s = String(v || '').trim().toLowerCase();
  return s === '是' || s === '1' || s === 'true' || s === 'yes';
}

function enumSet(db, cat) { return new Set(dictValues(db, cat)); }

/**
 * 校验并归一化。返回 { rows:[{data, errors:[{column,reason}]}], ok:boolean }
 * 每个 error 带 rowNumber（从 2 开始，与 Excel 一致）
 */
function validate(db, parsed, { addNewDicts = false } = {}) {
  const typeSet = enumSet(db, 'project_type');
  const statusSet = enumSet(db, 'project_status');
  const stageSet = new Set(allStageNames(db));
  const srcCatSet = enumSet(db, 'source_category');
  const newDicts = new Set();
  const rows = [];

  const projectKeys = new Map();  // code/name+client -> row index

  parsed.projects.forEach((rec, i) => {
    const rowNo = i + 2;
    const errors = [];
    const data = {};

    if (!rec['项目名称']) errors.push({ column: '项目名称', reason: '项目名称必填' });
    data.name = rec['项目名称'] || '';

    // 枚举
    if (rec['项目类型']) {
      if (!typeSet.has(rec['项目类型']) && !addNewDicts) errors.push({ column: '项目类型', reason: `"${rec['项目类型']}" 不在字典中` });
      else if (!typeSet.has(rec['项目类型'])) newDicts.add('project_type|' + rec['项目类型']);
    }
    data.project_type = rec['项目类型'] || null;

    if (rec['项目状态']) {
      if (!statusSet.has(rec['项目状态']) && !addNewDicts) errors.push({ column: '项目状态', reason: `"${rec['项目状态']}" 不在字典中` });
      else if (!statusSet.has(rec['项目状态'])) newDicts.add('project_status|' + rec['项目状态']);
    }
    data.status = rec['项目状态'] || '待接收';

    if (rec['来源类别']) {
      if (!srcCatSet.has(rec['来源类别']) && !addNewDicts) errors.push({ column: '来源类别', reason: `"${rec['来源类别']}" 不在字典中` });
      else if (!srcCatSet.has(rec['来源类别'])) newDicts.add('source_category|' + rec['来源类别']);
    }
    data.source_category = rec['来源类别'] || null;

    if (rec['计费方式']) {
      const cm = CALC_LABEL[rec['计费方式']] || rec['计费方式'];
      if (!CALC_MODES.includes(cm)) errors.push({ column: '计费方式', reason: `"${rec['计费方式']}" 不是有效计费方式` });
      data.calc_mode = cm;
    }

    if (rec['当前阶段'] && !stageSet.has(rec['当前阶段'])) {
      if (!addNewDicts) errors.push({ column: '当前阶段', reason: `"${rec['当前阶段']}" 不在阶段模板中` });
      else newDicts.add('stage_tpl|' + rec['当前阶段']);
    }
    data.current_stage = rec['当前阶段'] || null;

    // 日期
    for (const [col, key] of [['委托时间', 'entrust_date'], ['应完成日期', 'deadline_date'], ['约定收款日期', 'due_date']]) {
      const v = rec[col];
      if (v && !d.isValidDate(v)) errors.push({ column: col, reason: `"${v}" 不是有效日期（应为 YYYY-MM-DD）` });
      data[key] = v || null;
    }

    // 金额
    for (const [col, key] of [['送审造价（元）', 'submit'], ['审定造价（元）', 'audit'], ['计费基数（元）', 'base'], ['应收金额（元）', 'fee'], ['已收金额（元）', 'paid']]) {
      const v = rec[col];
      if (v !== undefined && v !== '') {
        try { data[key] = m.parseYuan(v); } catch (e) { errors.push({ column: col, reason: e.message }); }
      } else data[key] = null;
    }

    if (rec['时限天数'] !== undefined && rec['时限天数'] !== '') {
      const n = Number(rec['时限天数']);
      if (!Number.isInteger(n) || n < 0) errors.push({ column: '时限天数', reason: '应为非负整数' });
      data.deadline_days = Number.isInteger(n) && n >= 0 ? n : null;
    } else data.deadline_days = null;

    if (rec['费率（%）'] !== undefined && rec['费率（%）'] !== '') {
      const n = Number(rec['费率（%）']);
      if (!Number.isFinite(n) || n < 0) errors.push({ column: '费率（%）', reason: '应为非负数字' });
      data.rate = Number.isFinite(n) && n >= 0 ? n : null;
    } else data.rate = null;

    if (rec['建筑面积（m²）'] !== undefined && rec['建筑面积（m²）'] !== '') {
      const n = Number(rec['建筑面积（m²）']);
      if (!Number.isFinite(n) || n < 0) errors.push({ column: '建筑面积（m²）', reason: '应为非负数字' });
      data.area_m2 = Number.isFinite(n) && n >= 0 ? n : null;
    } else data.area_m2 = null;

    data.code = rec['项目编号'] || null;
    data.report_no = rec['报告文号'] || null;
    data.source = (rec['来源名称'] || '').trim() || null;
    data.region = rec['项目区域'] || null;
    data.client_unit = rec['委托单位'] || null;
    data.build_unit = rec['建设单位'] || null;
    data.construct_unit = rec['施工单位'] || null;
    data.is_bad_debt = parseBad(rec['坏账']);
    data.is_lead = parseBad(rec['是否主办']);

    // 各进度节点的实际完成日期（列如「委托完成日期」）
    data.stage_done = {};
    for (const s of stageSet) {
      const key = `${s}完成日期`;
      const v = rec[key];
      if (!v) continue;
      if (!d.isValidDate(v)) errors.push({ column: key, reason: `"${v}" 不是有效日期（应为 YYYY-MM-DD）` });
      else data.stage_done[s] = v;
    }

    // 文件内重复判重（2g：同名不同型不算重复）
    const key = data.code || `${data.name}|${data.client_unit || ''}|${data.project_type || ''}`;
    if (projectKeys.has(key)) errors.push({ column: '项目编号', reason: '文件内存在重复项目（编号或同名称同类型同委托单位）' });
    else projectKeys.set(key, rowNo);

    rows.push({ row: rowNo, data, errors });
  });

  return { rows, newDicts: [...newDicts], ok: rows.every((r) => r.errors.length === 0) };
}

/** 确认导入（FR-IMP-06/07/08） */
function doImport(db, { rows, subSheets, duplicateStrategy = 'skip', addNewDicts = false }) {
  const now = d.nowStr();
  const batchNo = 'IMP-' + Date.now();

  // 先落新增字典
  if (addNewDicts) {
    const ins = db.prepare(`INSERT INTO dict_items(category,value,sort_order,created_at) VALUES(?,?,?,?)`);
    for (const nd of (subSheets.newDicts || [])) {
      const [cat, val] = nd.split('|');
      const max = db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM dict_items WHERE category=?`).get(cat).m;
      ins.run(cat, val, max + 1, now);
    }
  }

  const existing = (code, name, client, type) => {
    if (code) return db.prepare(`SELECT * FROM projects WHERE code=? AND deleted_at IS NULL`).get(code);
    // 2g：同名不同「类型」视为不同项目，允许重复导入
    return db.prepare(`SELECT * FROM projects WHERE name=? AND COALESCE(client_unit,'')=COALESCE(?,'') AND project_type=? AND deleted_at IS NULL`).get(name, client || '', type || '');
  };

  let imported = 0, skipped = 0;
  db.transaction(() => {
    for (const row of rows) {
      const b = row.data;
      const dup = existing(b.code, b.name, b.client_unit, b.project_type);
      if (dup) {
        if (duplicateStrategy === 'skip') { skipped++; continue; }
        if (duplicateStrategy === 'overwrite') {
          db.prepare(`DELETE FROM projects WHERE id=?`).run(dup.id);
        }
        // 'import' 策略：仍然新建
      }

      let deadline = b.deadline_date;
      if (!deadline && b.entrust_date && b.deadline_days != null) {
        deadline = d.calcDeadline(b.entrust_date, b.deadline_days);
      }
      const code = b.code || svc.nextCode(db);
      const insRes = db.prepare(`INSERT INTO projects(code,name,project_type,report_no,source_category,source,region,client_unit,build_unit,construct_unit,
          entrust_date,deadline_days,deadline_date,submit_cents,audit_cents,area_m2,status,is_lead,is_bad_debt,bad_debt_at,import_batch,remark,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(code, b.name, b.project_type, b.report_no, b.source_category || null, b.source || null, b.region, b.client_unit, b.build_unit, b.construct_unit,
          b.entrust_date, b.deadline_days, deadline, b.submit, b.audit, b.area_m2,
          b.status, b.is_lead ? 1 : 0, b.is_bad_debt ? 1 : 0, b.is_bad_debt ? now : null, batchNo, b.remark || null, now, now);
      const pid = Number(insRes.lastInsertRowid);

      // 回填各节点的实际完成日期（导入模板里的「XX完成日期」列）
      if (b.stage_done && Object.keys(b.stage_done).length) {
        const updStage = db.prepare(`UPDATE stages SET actual_date=?, status='已完成' WHERE project_id=? AND name=?`);
        for (const [stageName, doneDate] of Object.entries(b.stage_done)) {
          const n = updStage.run(doneDate, pid, stageName).changes;
          if (!n) {
            // 模板里没有这个节点（用户自定义阶段）→ 追加一条已完成节点
            const maxSeq = db.prepare(`SELECT COALESCE(MAX(seq),0) m FROM stages WHERE project_id=?`).get(pid).m;
            db.prepare(`INSERT INTO stages(project_id,name,seq,plan_date,status,actual_date,is_key) VALUES(?,?,?,?,?,?,?)`)
              .run(pid, stageName, maxSeq + 1, null, '已完成', doneDate, 0);
          }
        }
      }

      // 阶段：子表提供则用，否则按模板生成
      const stageRows = (subSheets.stages || []).filter((s) => matches(s, b));
      if (stageRows.length) {
        const insS = db.prepare(`INSERT INTO stages(project_id,name,seq,plan_date,status,is_key) VALUES(?,?,?,?,?,?)`);
        stageRows.forEach((s, i) => insS.run(pid, s['阶段名称'] || s['节点名称'], i + 1, s['计划日期'] || null, i === 0 ? '进行中' : '未开始', 1));
        const first = db.prepare(`SELECT id FROM stages WHERE project_id=? ORDER BY seq LIMIT 1`).get(pid);
        if (first) db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(first.id, pid);
        // 指定当前阶段
        if (b.current_stage) {
          const st = db.prepare(`SELECT * FROM stages WHERE project_id=? AND name=?`).get(pid, b.current_stage);
          if (st) db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(st.id, pid);
        }
      } else {
        const stages = svc.generateStages(db, pid, b.entrust_date, b.deadline_days, b.project_type, b.is_lead ? 1 : 0, deadline);
        if (stages.length) db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(stages[0].id, pid);
        if (b.current_stage) {
          const st = stages.find((s) => s.name === b.current_stage);
          if (st) db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(st.id, pid);
        }
      }

      // 2h：已完结/已终止项目默认完成全部节点（旧数据存档，省去逐节点填写）
      // 实际完成日期优先用该阶段计划日期；没有计划日期就留空，不再写导入当天
      if (b.status === '已完结' || b.status === '已终止') {
        db.prepare(`UPDATE stages SET status='已完成', actual_date=COALESCE(actual_date, plan_date) WHERE project_id=?`).run(pid);
        const last = db.prepare(`SELECT id FROM stages WHERE project_id=? ORDER BY seq DESC LIMIT 1`).get(pid);
        if (last) db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(last.id, pid);
      }

      // 自动完成前置阶段：已完成阶段或当前阶段之前的未完成阶段统一标记为已完成（actual_date 留空）
      // 避免出现"当前阶段在初稿之后但初稿未完成 → 误判超期"的情况
      const doneStages = db.prepare(`SELECT seq FROM stages WHERE project_id=? AND status='已完成'`).all(pid);
      const curStage = db.prepare(`SELECT seq FROM stages WHERE id=(SELECT current_stage_id FROM projects WHERE id=?)`).get(pid);
      const cutoffSeq = Math.max(
        ...doneStages.map((s) => s.seq),
        curStage ? curStage.seq : 0
      );
      if (cutoffSeq > 0) {
        db.prepare(`UPDATE stages SET status='已完成' WHERE project_id=? AND seq < ? AND status <> '已完成'`).run(pid, cutoffSeq);
      }

      // 资料：子表提供则导入，否则不自动生成
      const docRows = (subSheets.docs || []).filter((s) => matches(s, b));
      if (docRows.length) {
        const insD = db.prepare(`INSERT INTO doc_items(project_id,name,is_required,sort_order) VALUES(?,?,?,?)`);
        docRows.forEach((s, i) => insD.run(pid, s['资料名称'], (s['必需'] === '否' || s['必需'] === '0') ? 0 : 1, i));
      }

      // 联系人 / 经办
      const insC = db.prepare(`INSERT INTO contacts(project_id,name,unit,role,phone) VALUES(?,?,?,?,?)`);
      (subSheets.contacts || []).filter((s) => matches(s, b)).forEach((s) => insC.run(pid, s['姓名'], s['单位'] || null, s['角色'] || null, s['电话'] || null));
      const insH = db.prepare(`INSERT INTO other_handlers(project_id,major_type,handler_name,remark,sort_order) VALUES(?,?,?,?,?)`);
      (subSheets.handlers || []).filter((s) => matches(s, b)).forEach((s, i) => insH.run(pid, s['专业类别'] || null, s['姓名'], s['备注'] || null, i));
      // 保证导入的项目也有「本人」固定经办行
      svc.ensureSelfHandler(db, pid, b.submit);

      // 费用（应收/已收金额统一记入「本人收费」）
      if (b.fee !== null || b.paid !== null) {
        let feeCents = b.fee;
        if (feeCents == null && b.calc_mode && b.calc_mode !== 'fixed') {
          try {
            feeCents = m.calcFeeCents({
              calc_mode: b.calc_mode, base_cents: b.base, rate: b.rate,
              submit_cents: b.submit, audit_cents: b.audit,
            });
          } catch { feeCents = null; }
        }
        if (b.calc_mode === 'fixed' && feeCents == null) feeCents = b.fee || 0;
        if (feeCents != null) {
          // 收费/费用一律记入「本人收费」这条常驻费用（经手人字段已废除）
          const fid = svc.ensureSelfFee(db, pid);
          if (feeCents > 0) {
            db.prepare(`UPDATE fees SET fee_cents=fee_cents+?, due_date=COALESCE(?,due_date) WHERE id=?`)
              .run(feeCents, b.due_date || null, fid);
          }
          if (b.paid != null && b.paid > 0) {
            db.prepare(`INSERT INTO payments(fee_id,pay_date,amount_cents) VALUES(?,?,?)`).run(fid, d.today(), b.paid);
          }
        }
      }

      imported++;
    }
  })();

  db.prepare(`INSERT INTO import_batches(batch_no,file_name,imported,skipped,created_at) VALUES(?,?,?,?,?)`)
    .run(batchNo, subSheets.fileName || '', imported, skipped, now);
  return { batch_no: batchNo, imported, skipped };
}

function matches(subRow, project) {
  if (subRow['项目编号'] && project.code === subRow['项目编号']) return true;
  if (subRow['项目名称'] && project.name === subRow['项目名称']) return true;
  return false;
}

module.exports = {
  COLUMNS,
  allColumns,
  stageDoneColumns,
  stageOfColumn,
  buildTemplate,
  readWorkbook,
  readCsv,
  validate,
  doImport,
  cellText,
};
