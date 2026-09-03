'use strict';

// 前端金额工具 —— 与后端同口径：分(INTEGER) 为唯一真值

/** 元输入 -> 分 */
export function toCents(input) {
  if (input === null || input === undefined || input === '') return null;
  let s = String(input).trim().replace(/[¥￥,\s，]/g, '');
  if (s === '') return null;
  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
  return Math.round(Number(s) * 100);
}

/** 分 -> '1,200.50' */
export function fmt(cents) {
  if (cents === null || cents === undefined || isNaN(cents)) return '';
  return (cents / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 分 -> '¥1,200.50' */
export function fmtY(cents) {
  const v = fmt(cents);
  return v === '' ? '' : `¥${v}`;
}

/** 分 -> 万元两位小数（数字卡） */
export function fmtWan(cents) {
  if (cents === null || cents === undefined || isNaN(cents)) return '';
  return (cents / 1000000).toFixed(2);
}

/** 分 -> '1200.50'（表单回填用） */
export function plain(cents) {
  if (cents === null || cents === undefined || isNaN(cents)) return '';
  return (cents / 100).toFixed(2);
}
