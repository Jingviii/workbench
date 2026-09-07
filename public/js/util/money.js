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

/** 分 -> 人民币大写（如 壹佰贰拾叁万肆仟伍佰陆拾柒元捌角玖分），金额卡片副标题用 */
export function fmtCn(cents) {
  if (cents === null || cents === undefined || isNaN(cents)) return '';
  const n = Math.round(cents);          // 以分为单位
  if (n < 0) return '';
  const D = '零壹贰叁肆伍陆柒捌玖';
  const U = ['', '拾', '佰', '仟'];
  const B = ['', '万', '亿', '万亿'];

  const yuan = Math.floor(n / 100);
  const jiao = Math.floor((n % 100) / 10);
  const fen = n % 10;

  // 整数部分：每 4 位一节（个/万/亿），节内按 仟佰拾 处理，节间补零
  let int = '';
  if (yuan === 0) {
    int = '零';
  } else {
    const parts = [];
    let tmp = yuan;
    while (tmp > 0) { parts.push(tmp % 10000); tmp = Math.floor(tmp / 10000); }
    let out = '';
    let prevZero = false;   // 上一节是否为空（需在下节前补零）
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      if (p === 0) { prevZero = true; continue; }
      let g = '';
      let ps = String(p);
      if (i < parts.length - 1) ps = ps.padStart(4, '0');   // 非最高节补足 4 位
      let zero = false;
      for (let j = 0; j < ps.length; j++) {
        const d = Number(ps[j]);
        const pos = ps.length - 1 - j;
        if (d === 0) { zero = true; }
        else {
          if (zero) { g += '零'; zero = false; }
          g += D[d] + U[pos];
        }
      }
      if (prevZero) g = '零' + g;   // 节间补零（如 壹亿零贰万）
      out += g + B[i];
      prevZero = false;
    }
    int = out.replace(/零{2,}/g, '零');   // 合并连续零（节间空组 + 节内前导零会叠加）
  }

  // 小数部分（角 / 分）
  let dec = '';
  if (jiao === 0 && fen === 0) {
    dec = '整';
  } else {
    if (jiao > 0) dec += D[jiao] + '角';
    else dec += '零';
    if (fen > 0) dec += D[fen] + '分';
  }
  return int + '元' + dec;
}
