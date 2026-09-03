'use strict';

// 金额工具 —— 数据库与业务计算一律使用「分」(INTEGER)
// 见开发计划 7.1：杜绝浮点误差（FR-QUA-03 / AC-6.13）

/**
 * 元字符串/数字 -> 分 (INTEGER)
 * 支持 "1,200.50" / "1200.5" / 1200.5 / "¥1,200.50"
 * 非法输入抛错；负数抛错（本系统金额不为负）
 */
function parseYuan(input) {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new Error('金额格式不正确');
    if (input < 0) throw new Error('金额不能为负数');
    return Math.round(input * 100);
  }
  let s = String(input).trim().replace(/[¥￥,\s，_]/g, '');
  if (s === '') return null;
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`金额格式不正确: ${input}`);
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`金额格式不正确: ${input}`);
  if (n < 0) throw new Error('金额不能为负数');
  return Math.round(n * 100);
}

/** 分 -> "1,200.50"（元，两位小数，千分位） */
function fmtYuan(cents) {
  if (cents === null || cents === undefined) return '';
  return (cents / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** 分 -> "1.20"（万元，两位小数），首页数字卡用 */
function fmtWan(cents) {
  if (cents === null || cents === undefined) return '';
  return (cents / 1000000).toFixed(2);
}

/** 分 -> "1200.50"（纯数字字符串，导出/导入用） */
function yuanPlain(cents) {
  if (cents === null || cents === undefined) return '';
  return (cents / 100).toFixed(2);
}

/**
 * 三种计费方式 -> 应收（分）
 * PRD 5.6 / AC-6.1 / AC-6.2
 *   base_rate : 基数费率  fee = base × rate / 100
 *   cut_rate  : 核减提成  fee = (submit − audit) × rate / 100
 *   fixed     : 固定金额  fee = 显式给定
 * 结果一律 Math.round() 到分
 */
function calcFeeCents({ calc_mode, base_cents, rate, submit_cents, audit_cents, explicit_cents }) {
  switch (calc_mode) {
    case 'base_rate': {
      if (base_cents == null) throw new Error('按基数费率需要计费基数');
      const r = Number(rate);
      if (!Number.isFinite(r) || r < 0) throw new Error('费率不正确');
      return Math.round(base_cents * r / 100);
    }
    case 'cut_rate': {
      if (submit_cents == null || audit_cents == null) throw new Error('按核减提成需要送审与审定造价');
      const cut = submit_cents - audit_cents;
      const r = Number(rate);
      if (!Number.isFinite(r) || r < 0) throw new Error('提成比例不正确');
      return Math.round(cut * r / 100);
    }
    case 'fixed': {
      if (explicit_cents == null) throw new Error('固定金额需要金额');
      return explicit_cents;
    }
    default:
      throw new Error(`未知计费方式: ${calc_mode}`);
  }
}

/** 一组金额求和（分），忽略 null */
function sumCents(arr) {
  return arr.reduce((acc, v) => acc + (v || 0), 0);
}

/**
 * 核减额/核减率（PRD 5.1 派生字段）
 * 返回 { cut_cents, cut_rate }；送审为 0 或缺失时 cut_rate 为 null
 */
function calcCut(submit_cents, audit_cents) {
  if (submit_cents == null || audit_cents == null) return { cut_cents: null, cut_rate: null };
  const cut = submit_cents - audit_cents;
  const rate = submit_cents > 0 ? Math.round(cut / submit_cents * 10000) / 100 : null; // 百分比保留2位
  return { cut_cents: cut, cut_rate: rate };
}

/** 单方造价（分/m²）-> 返回元每平米，保留 2 位 */
function unitPricePerM2(audit_cents, area_m2) {
  if (audit_cents == null || !area_m2 || area_m2 <= 0) return null;
  return Math.round((audit_cents / 100) / area_m2 * 100) / 100;
}

module.exports = {
  parseYuan,
  fmtYuan,
  fmtWan,
  yuanPlain,
  calcFeeCents,
  sumCents,
  calcCut,
  unitPricePerM2,
};
