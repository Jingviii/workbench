'use strict';

// 日期工具 —— 全部走 UTC 毫秒数做加减，绝不允许 new Date('YYYY-MM-DD') 直接运算
// （时区偏移会导致跨月/跨年少一天，见开发计划 7.2）

const DAY_MS = 86400000;

/** 'YYYY-MM-DD' -> UTC 毫秒数。非法返回 null */
function parseDate(s) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const t = Date.UTC(y, mo - 1, d);
  // 反解校验：处理 2026-02-30 这类不存在日期
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t;
}

/** 是否合法日期字符串 */
function isValidDate(s) {
  return parseDate(s) !== null;
}

/** UTC 毫秒 -> 'YYYY-MM-DD' */
function toDateStr(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

/** 加 n 天，n 可为负。入参/出参均为 'YYYY-MM-DD' */
function addDays(s, n) {
  const t = parseDate(s);
  if (t === null) throw new Error(`非法日期: ${s}`);
  return toDateStr(t + n * DAY_MS);
}

/** b - a 的天数（b 晚于 a 为正） */
function diffDays(a, b) {
  const ta = parseDate(a), tb = parseDate(b);
  if (ta === null || tb === null) throw new Error(`非法日期: ${a} / ${b}`);
  return Math.round((tb - ta) / DAY_MS);
}

/** 今天的本地日期字符串（依赖运行环境的时区，容器内设 TZ=Asia/Shanghai） */
function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 当前本地时间 'YYYY-MM-DD HH:mm:ss' */
function nowStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ` +
         `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * 委托时间 + 时限天数 -> 应完成日期
 * 口径（PRD AC-4.1）：2026-09-01 + 15 天 = 2026-09-16
 */
function calcDeadline(entrustDate, days) {
  const t = parseDate(entrustDate);
  if (t === null) throw new Error(`非法委托时间: ${entrustDate}`);
  const n = Number(days);
  if (!Number.isFinite(n) || n < 0) throw new Error(`非法时限: ${days}`);
  return toDateStr(t + Math.round(n) * DAY_MS);
}

/** 临期/超期判定。返回 'overdue' | 'due_soon' | 'normal' | 'done' */
function deadlineLevel(deadlineDate, refDate, isDone) {
  if (isDone) return 'done';
  const d = parseDate(deadlineDate);
  if (d === null) return 'normal';
  const todayT = parseDate(refDate);
  if (d < todayT) return 'overdue';
  if (diffDays(refDate, deadlineDate) <= 3) return 'due_soon';
  return 'normal';
}

module.exports = {
  DAY_MS,
  parseDate,
  isValidDate,
  toDateStr,
  addDays,
  diffDays,
  today,
  nowStr,
  calcDeadline,
  deadlineLevel,
};
