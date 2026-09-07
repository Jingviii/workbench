'use strict';

// 前端日期工具 —— 与后端 server/lib/date.js 同口径（UTC 毫秒运算）

const DAY_MS = 86400000;

export function parseDate(s) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const t = Date.UTC(y, mo - 1, d);
  const b = new Date(t);
  if (b.getUTCFullYear() !== y || b.getUTCMonth() !== mo - 1 || b.getUTCDate() !== d) return null;
  return t;
}

export function isValidDate(s) { return parseDate(s) !== null; }

export function addDays(s, n) {
  const t = parseDate(s);
  if (t === null) return s;
  return toDateStr(t + n * DAY_MS);
}

export function diffDays(a, b) {
  const ta = parseDate(a), tb = parseDate(b);
  if (ta === null || tb === null) return 0;
  return Math.round((tb - ta) / DAY_MS);
}

function toDateStr(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

export function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** '2026-09-03' -> '09月03日'（月日均补零，保证日期列对齐） */
export function md(s) {
  if (!s) return '';
  const parts = String(s).slice(0, 10).split('-');
  return `${parts[1]}月${parts[2]}日`;
}

export function weekday(s) {
  const names = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const t = parseDate(s);
  if (t === null) return '';
  return names[new Date(t).getUTCDay()];
}

/** 超期/临期文案（PRD 附录 B） */
export function deadlineBadge(deadline, refDate, isDone) {
  if (isDone) return { cls: 'badge green', text: '已完成' };
  if (!deadline) return null;
  const diff = diffDays(refDate, deadline);
  if (diff < 0) return { cls: 'badge red', text: `超期 ${-diff} 天` };
  if (diff === 0) return { cls: 'badge orange', text: '今天到期' };
  if (diff <= 3) return { cls: 'badge orange', text: `${diff} 天后到期` };
  return { cls: 'badge', text: `剩余 ${diff} 天` };
}
