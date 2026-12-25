'use strict';

// 收费（FR-FEE-*，PRD 5.6，坏账口径 3.1 / 7.8）
// 应收 / 已收 / 未收；未收为派生不入库；无发票

const d = require('../lib/date.js');
const m = require('../lib/money.js');
const { feeSummary } = require('../lib/fee.js');
const activity = require('../lib/activity.js');

function parseRate(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function yuan(cents) {
  return cents == null ? '—' : (Number(cents) / 100).toFixed(2);
}

const routes = async (app) => {
  // 新增应收费用（FR-FEE-01 / AC-6.1/6.2）
  app.post('/api/projects/:id/fees', async (req, reply) => {
    const id = Number(req.params.id);
    const p = app.db.prepare(`SELECT * FROM projects WHERE id=? AND deleted_at IS NULL`).get(id);
    if (!p) return reply.code(404).send({ error: '项目不存在' });
    const b = req.body || {};
    if (!b.fee_name || !String(b.fee_name).trim()) return reply.code(400).send({ error: '费用名称必填' });

    let feeCents;
    if (b.calc_mode === 'fixed') {
      feeCents = m.parseYuan(b.fee_cents);
    } else {
      try {
        feeCents = m.calcFeeCents({
          calc_mode: b.calc_mode,
          base_cents: b.calc_mode === 'base_rate' ? m.parseYuan(b.base_cents) : null,
          rate: parseRate(b.rate),
          submit_cents: p.submit_cents,
          audit_cents: p.audit_cents,
        });
      } catch (e) {
        return reply.code(400).send({ error: e.message });
      }
    }
    if (feeCents == null) return reply.code(400).send({ error: '无法确定应收金额' });

    const r = app.db.prepare(`INSERT INTO fees(project_id,fee_name,calc_mode,base_cents,rate,fee_cents,due_date,remark)
                              VALUES(?,?,?,?,?,?,?,?)`)
      .run(id, b.fee_name.trim(), b.calc_mode, m.parseYuan(b.base_cents), parseRate(b.rate), feeCents, b.due_date || null, b.remark || null);
    const fid = Number(r.lastInsertRowid);
    activity.log(app.db, id, 'fee', `新增应收费用「${b.fee_name.trim()}」¥${yuan(feeCents)}`,
      { mergeKey: `fee:${fid}`, mergeSec: activity.MERGE_SEC });
    return { id: fid, fee_cents: feeCents };
  });

  app.patch('/api/fees/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const f = app.db.prepare(`SELECT * FROM fees WHERE id=?`).get(id);
    if (!f) return reply.code(404).send({ error: '费用不存在' });
    const b = req.body || {};
    const p = app.db.prepare(`SELECT * FROM projects WHERE id=?`).get(f.project_id);
    let feeCents = f.fee_cents;
    if (b.fee_cents !== undefined && b.calc_mode === undefined) {
      // 直接改应收金额（修改弹窗），不重算
      feeCents = m.parseYuan(b.fee_cents);
    } else if (b.calc_mode === 'fixed' && b.fee_cents !== undefined) {
      feeCents = m.parseYuan(b.fee_cents);
    } else if (b.calc_mode && b.calc_mode !== 'fixed') {
      try {
        feeCents = m.calcFeeCents({
          calc_mode: b.calc_mode,
          base_cents: b.calc_mode === 'base_rate' ? m.parseYuan(b.base_cents ?? f.base_cents) : null,
          rate: parseRate(b.rate ?? f.rate),
          submit_cents: p.submit_cents, audit_cents: p.audit_cents,
        });
      } catch (e) { return reply.code(400).send({ error: e.message }); }
    }
    const nextName = String(b.fee_name ?? f.fee_name).trim();
    app.db.prepare(`UPDATE fees SET fee_name=?,calc_mode=?,base_cents=?,rate=?,fee_cents=?,due_date=?,remark=? WHERE id=?`)
      .run(nextName, b.calc_mode ?? f.calc_mode, m.parseYuan(b.base_cents ?? f.base_cents),
        parseRate(b.rate ?? f.rate), feeCents, b.due_date ?? f.due_date, b.remark ?? f.remark, id);
    activity.log(app.db, f.project_id, 'fee', `修改应收费用「${nextName}」¥${yuan(feeCents)}`,
      { mergeKey: `fee:${id}`, mergeSec: activity.MERGE_SEC });
    return { ok: true, fee_cents: feeCents };
  });

  app.delete('/api/fees/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const f = app.db.prepare(`SELECT * FROM fees WHERE id=?`).get(id);
    app.db.prepare(`DELETE FROM fees WHERE id=?`).run(id);
    if (f) {
      activity.log(app.db, f.project_id, 'fee', `删除应收费用「${f.fee_name}」¥${yuan(f.fee_cents)}`,
        { mergeKey: `fee:${id}`, mergeSec: activity.MERGE_SEC });
    }
    return { ok: true };
  });

  // 收款流水（FR-FEE-02 / AC-6.3/6.4/6.15）
  app.post('/api/fees/:id/payments', async (req, reply) => {
    const id = Number(req.params.id);
    const f = app.db.prepare(`SELECT * FROM fees WHERE id=?`).get(id);
    if (!f) return reply.code(404).send({ error: '费用不存在' });
    const b = req.body || {};
    const amt = m.parseYuan(b.amount);
    if (amt == null || amt <= 0) return reply.code(400).send({ error: '收款金额必须大于 0' });
    const r = app.db.prepare(`INSERT INTO payments(fee_id,pay_date,amount_cents,method,remark) VALUES(?,?,?,?,?)`)
      .run(id, b.pay_date || d.today(), amt, b.method || null, b.remark || null);
    const pmid = Number(r.lastInsertRowid);
    activity.log(app.db, f.project_id, 'payment', `登记收款「${f.fee_name}」¥${yuan(amt)}`,
      { mergeKey: `payment:${pmid}`, mergeSec: activity.MERGE_SEC });
    return { id: pmid };
  });

  app.delete('/api/payments/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const pm = app.db.prepare(`SELECT * FROM payments WHERE id=?`).get(id);
    const f = pm ? app.db.prepare(`SELECT * FROM fees WHERE id=?`).get(pm.fee_id) : null;
    app.db.prepare(`DELETE FROM payments WHERE id=?`).run(id);
    if (pm && f) {
      activity.log(app.db, f.project_id, 'payment', `删除收款「${f.fee_name}」¥${yuan(pm.amount_cents)}`,
        { mergeKey: `payment:${id}`, mergeSec: activity.MERGE_SEC });
    }
    return { ok: true };
  });

  // 编辑收款流水（日期/金额/方式/备注）
  app.patch('/api/payments/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const pm = app.db.prepare(`SELECT * FROM payments WHERE id=?`).get(id);
    if (!pm) return reply.code(404).send({ error: '收款记录不存在' });
    const b = req.body || {};
    const next = {
      pay_date: b.pay_date !== undefined ? (b.pay_date || null) : pm.pay_date,
      amount_cents: b.amount !== undefined ? m.parseYuan(b.amount) : pm.amount_cents,
      method: b.method !== undefined ? (b.method || null) : pm.method,
      remark: b.remark !== undefined ? (b.remark || null) : pm.remark,
    };
    if (next.pay_date && !d.isValidDate(next.pay_date)) return reply.code(400).send({ error: '日期格式不正确' });
    if (next.amount_cents == null || next.amount_cents <= 0) return reply.code(400).send({ error: '收款金额必须大于 0' });
    app.db.prepare(`UPDATE payments SET pay_date=?,amount_cents=?,method=?,remark=? WHERE id=?`)
      .run(next.pay_date, next.amount_cents, next.method, next.remark, id);
    const f = app.db.prepare(`SELECT * FROM fees WHERE id=?`).get(pm.fee_id);
    if (f) {
      activity.log(app.db, f.project_id, 'payment', `修改收款「${f.fee_name}」¥${yuan(next.amount_cents)}`,
        { mergeKey: `payment:${id}`, mergeSec: activity.MERGE_SEC });
    }
    return { ok: true };
  });

  // 单项目收费视图（FR-FEE-03/04）
  app.get('/api/projects/:id/fees/summary', async (req, reply) => {
    const id = Number(req.params.id);
    const fees = app.db.prepare(`SELECT * FROM fees WHERE project_id=?`).all(id);
    const payments = app.db.prepare(`
      SELECT pm.* FROM payments pm JOIN fees f ON f.id=pm.fee_id WHERE f.project_id=?`).all(id);
    const s = feeSummary(fees, payments);
    return { ...s, fees: fees.map((f) => ({ ...f, ...feeSummary(fees, payments, f.id) })), payments };
  });

  // 全局收费视图（FR-FEE-05/06/07 / AC-6.5/6.16~6.18）
  app.get('/api/fees/overview', async (req) => {
    const { onlyUnpaid, includeBadDebt } = req.query;
    const fees = app.db.prepare(`
      SELECT f.id, f.project_id, f.fee_name, f.fee_cents, p.name AS project_name, p.is_bad_debt
      FROM fees f JOIN projects p ON p.id=f.project_id WHERE p.deleted_at IS NULL`).all();
    const payments = app.db.prepare(`
      SELECT pm.fee_id, pm.amount_cents FROM payments pm
      JOIN fees f ON f.id=pm.fee_id JOIN projects p ON p.id=f.project_id WHERE p.deleted_at IS NULL`).all();

    // 每项目汇总
    const byProj = new Map();
    for (const f of fees) {
      if (!byProj.has(f.project_id)) byProj.set(f.project_id, { project_id: f.project_id, project_name: f.project_name, is_bad_debt: f.is_bad_debt === 1, fee_cents: 0, received: 0 });
      byProj.get(f.project_id).fee_cents += f.fee_cents;
    }
    for (const pm of payments) {
      const fee = fees.find((f) => f.id === pm.fee_id);
      if (fee && byProj.has(fee.project_id)) byProj.get(fee.project_id).received += pm.amount_cents;
    }
    let rows = [...byProj.values()].map((r) => ({ ...r, unpaid: r.fee_cents - r.received }));

    const includeBad = includeBadDebt === '1';
    if (!includeBad) rows = rows.filter((r) => !r.is_bad_debt);
    if (onlyUnpaid === '1') rows = rows.filter((r) => r.unpaid > 0);

    const badRows = includeBad ? rows.filter((r) => r.is_bad_debt) : [];
    const receivable = rows.reduce((a, r) => a + r.fee_cents, 0);
    const received = rows.reduce((a, r) => a + r.received, 0);
    const unpaid = receivable - received;

    return {
      items: rows,
      total: { receivable, received, unpaid },
      bad: includeBad ? { receivable: badRows.reduce((a, r) => a + r.fee_cents, 0), unpaid: badRows.reduce((a, r) => a + r.unpaid, 0) } : undefined,
    };
  });

  // ---------- 费用台账（需求1：全项目应收/未收/坏账总览，坏账项目在此呈现） ----------
  app.get('/api/fees/ledger', async (req) => {
    const feeName = (req.query && req.query.fee_name) || '';        // '' = 全部费用名称（本人收费 / 其他名称）
    const srcCats = [].concat(req.query.source_cats || []).filter(Boolean);
    const srcNames = [].concat(req.query.source_names || []).filter(Boolean);

    const projects = app.db.prepare(`
      SELECT id, code, name, project_type, source_category, source, is_bad_debt, status, entrust_date, created_at
      FROM projects WHERE deleted_at IS NULL`).all();
    const fees = app.db.prepare(`SELECT id, project_id, fee_name, fee_cents, due_date FROM fees`).all();
    const payments = app.db.prepare(`SELECT pm.fee_id, pm.amount_cents, pm.pay_date FROM payments pm JOIN fees f ON f.id=pm.fee_id`).all();

    const feeById = new Map();                        // fee_id -> fee
    for (const f of fees) feeById.set(f.id, f);
    const paidByFee = new Map();                      // fee_id -> 已收合计
    for (const pm of payments) paidByFee.set(pm.fee_id, (paidByFee.get(pm.fee_id) || 0) + pm.amount_cents);

    // 项目聚合（按当前费用名称筛选）
    const byProj = new Map();
    for (const p of projects) {
      byProj.set(p.id, { ...p, receivable: 0, received: 0, fee_count: 0, last_pay_date: null, next_due_date: null });
    }
    for (const f of fees) {
      if (feeName && f.fee_name !== feeName) continue;
      const pr = byProj.get(f.project_id);
      if (!pr) continue;
      pr.receivable += f.fee_cents;
      pr.fee_count += 1;
      // 未收清的这笔费用若填了约定收款日期，则取最早到期日作为该项目的催收日期
      const unpaidFee = f.fee_cents - (paidByFee.get(f.id) || 0);
      if (unpaidFee > 0 && f.due_date && d.isValidDate(f.due_date)) {
        if (!pr.next_due_date || f.due_date < pr.next_due_date) pr.next_due_date = f.due_date;
      }
    }
    for (const pm of payments) {
      const fid = pm.fee_id;
      const nf = feeById.get(fid);
      if (!nf) continue;
      if (feeName && nf.fee_name !== feeName) continue;
      const pr = byProj.get(nf.project_id);
      if (pr) {
        pr.received += pm.amount_cents;
        if (pm.pay_date && (!pr.last_pay_date || pm.pay_date > pr.last_pay_date)) pr.last_pay_date = pm.pay_date;
      }
    }
    // 每个项目都有 0 元的「本人收费」占位行，0 元项目不该出现在费用台账/收清台账里
    let items = [...byProj.values()].filter((r) => r.fee_count > 0 && (r.receivable > 0 || r.received > 0));
    if (srcCats.length) items = items.filter((r) => srcCats.includes(r.source_category));
    if (srcNames.length) items = items.filter((r) => srcNames.includes(r.source));
    const today = d.today();
    items = items.map((r) => {
      const dueDays = r.next_due_date ? d.diffDays(today, r.next_due_date) : null;
      return {
        ...r,
        unpaid: r.receivable - r.received,
        is_bad_debt: r.is_bad_debt === 1,
        due_days: dueDays,
        is_overdue: dueDays != null && dueDays < 0,
        due_soon: dueDays != null && dueDays >= 0 && dueDays <= 7,
      };
    });

    // 来源/费用名称 选项（源数据全局，不受筛选影响）
    const feeNames = [...new Set(fees.map((f) => f.fee_name).filter(Boolean))].sort();
    const sourceCats = [...new Set(projects.map((p) => p.source_category).filter(Boolean))];
    const sourceNames = [...new Set(projects.map((p) => p.source).filter(Boolean))].sort();
    const sourceCatMap = {};
    for (const p of projects) if (p.source) sourceCatMap[p.source] = p.source_category || '';

    const sum = (key, list) => list.reduce((a, r) => a + r[key], 0);
    const normal = items.filter((r) => !r.is_bad_debt);
    const bad = items.filter((r) => r.is_bad_debt);
    return {
      items,
      feeNames,
      sourceCats,
      sources: sourceNames,
      sourceCatMap,
      total: {
        receivable: sum('receivable', items), received: sum('received', items), unpaid: sum('unpaid', items),
      },
      normal: {
        count: normal.length, receivable: sum('receivable', normal), unpaid: sum('unpaid', normal),
      },
      bad: {
        count: bad.length, receivable: sum('receivable', bad), received: sum('received', bad), unpaid: sum('unpaid', bad),
      },
    };
  });
};

module.exports = { routes };
