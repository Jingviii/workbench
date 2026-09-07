'use strict';

// 收费汇总逻辑 —— 应收 / 已收 / 未收 的唯一口径（PRD 5.6）
// 纯函数，不碰数据库；数据库聚合在 routes/fees.js 里做完后交给这里定性

const { sumCents } = require('./money.js');

// 每个项目固定一条「本人收费」：新建项目自动生成（金额 0），导入与手工登记都落到这条
// （v13 起废除 fees.owner 经手人字段，本人/他人改由费用名称区分）
const SELF_FEE_NAME = '本人收费';

/**
 * 单个项目（或单笔费用）的三项金额与状态
 * @param {Array<{fee_cents:number}>} fees
 * @param {Array<{fee_id:number, amount_cents:number}>} payments
 * @param {number} feeId 可选：只统计某笔费用
 */
function feeSummary(fees, payments, feeId) {
  const fs = feeId ? fees.filter(f => f.id === feeId) : fees;
  const ps = feeId ? payments.filter(p => p.fee_id === feeId) : payments;
  const receivable = sumCents(fs.map(f => f.fee_cents));
  const received = sumCents(ps.map(p => p.amount_cents));
  return {
    receivable,             // 应收（分）
    received,               // 已收（分）
    unpaid: receivable - received,   // 未收（分），派生不入库
    status: feeStatus(receivable, received),
  };
}

/** 状态机：未收 / 部分收 / 已收（PRD AC-6.3 / AC-6.4） */
function feeStatus(receivable, received) {
  if (receivable <= 0) return received > 0 ? '已收' : '未收';
  if (received <= 0) return '未收';
  if (received >= receivable) return '已收';
  return '部分收';
}

/**
 * 跨项目合计（PRD 3.1 坏账口径）
 * 默认排除坏账项目；includeBadDebt = true 时含
 * @param {Array<{project_id:number, fee_cents:number}>} fees
 * @param {Array<{fee_id:number, amount_cents:number}>} payments
 * @param {Map<number, boolean>} badDebtByProject  project_id -> is_bad_debt
 */
function totalsByProject(fees, payments, badDebtByProject, { includeBadDebt = false } = {}) {
  const feeIdsOfBad = new Set(
    fees.filter(f => badDebtByProject.get(f.project_id) === true).map(f => f.id)
  );
  const keep = includeBadDebt
    ? () => true
    : (f) => badDebtByProject.get(f.project_id) !== true;

  const feesIn = fees.filter(keep);
  const payIn = payments.filter(p => {
    const fee = fees.find(f => f.id === p.fee_id);
    if (!fee) return false;
    return includeBadDebt ? true : !feeIdsOfBad.has(p.fee_id);
  });

  const receivable = sumCents(feesIn.map(f => f.fee_cents));
  const received = sumCents(payIn.map(p => p.amount_cents));
  const out = {
    receivable,
    received,
    unpaid: receivable - received,
  };
  if (includeBadDebt) {
    const badFeeIds = new Set(feeIdsOfBad);
    const badReceivable = sumCents(fees.filter(f => badFeeIds.has(f.id)).map(f => f.fee_cents));
    const badReceived = sumCents(payments.filter(p => badFeeIds.has(p.fee_id)).map(p => p.amount_cents));
    out.bad_receivable = badReceivable;
    out.bad_unpaid = badReceivable - badReceived;
  }
  return out;
}

module.exports = { feeSummary, feeStatus, totalsByProject, SELF_FEE_NAME };
