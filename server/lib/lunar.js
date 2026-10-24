'use strict';

// 农历换算（服务端）——查表法，覆盖 1900 ~ 2100。
// 与 public/js/util/lunar.js 使用同一份 lunarInfo，保证前后端结果一致。

const lunarInfo = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2,
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977,
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970,
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950,
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557,
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0,
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0,
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6,
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570,
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0,
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5,
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530,
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0,
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0,
  0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4,
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0,
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160,
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252,
  0x0d520,
];

const MIN_YEAR = 1900;
const DAY_MS = 86400000;
const BASE_UTC = Date.UTC(1900, 0, 31); // 农历 1900 年正月初一

function lYearDays(y) {
  let sum = 348;
  for (let i = 0x8000; i > 0x8; i >>= 1) sum += (lunarInfo[y - MIN_YEAR] & i) ? 1 : 0;
  return sum + leapDays(y);
}
function leapMonth(y) { return lunarInfo[y - MIN_YEAR] & 0xf; }
function leapDays(y) {
  if (leapMonth(y)) return (lunarInfo[y - MIN_YEAR] & 0x10000) ? 30 : 29;
  return 0;
}
function monthDays(y, m) {
  return (lunarInfo[y - MIN_YEAR] & (0x10000 >> m)) ? 30 : 29;
}

function toDateStr(ts) {
  const dt = new Date(ts);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 公历 → 农历：返回 { year, leap, month, day }；越界返回 null */
function solar2lunar(y, m, day) {
  if (y < MIN_YEAR || y > 2100) return null;
  let offset = Math.round((Date.UTC(y, m - 1, day) - BASE_UTC) / DAY_MS);
  if (offset < 0) return null;
  let cy = MIN_YEAR;
  for (;;) {
    const lyd = lYearDays(cy);
    if (offset < lyd) break;
    offset -= lyd;
    cy++;
    if (cy > 2100) return null;
  }
  const leap = leapMonth(cy);
  let isLeap = false;
  let i;
  for (i = 1; i < 13; i++) {
    let temp;
    if (leap > 0 && i === leap + 1 && !isLeap) {
      --i;
      isLeap = true;
      temp = leapDays(cy);
    } else {
      temp = monthDays(cy, i);
    }
    // 闰月只插在「leap 月」之后一次，处理完当轮即解除标记
    if (isLeap && i === leap + 1) isLeap = false;
    if (offset < temp) break;
    offset -= temp;
  }
  return { year: cy, leap: isLeap, month: isLeap ? leap : i, day: offset + 1 };
}

/** 农历 → 公历 'YYYY-MM-DD'；isLeap 表示闰月。非法返回 null */
function lunar2solar(y, m, day, isLeap = false) {
  if (y < MIN_YEAR || y > 2100) return null;
  if (m < 1 || m > 12) return null;
  const leap = leapMonth(y);
  if (isLeap && leap !== m) return null;
  if (day < 1 || day > monthDays(y, m)) return null;
  let offset = 0;
  for (let i = MIN_YEAR; i < y; i++) offset += lYearDays(i);
  for (let i = 1; i < m; i++) {
    offset += monthDays(y, i);
    if (leap && i === leap) offset += leapDays(y);
  }
  if (isLeap) offset += monthDays(y, m);
  offset += day - 1;
  return toDateStr(BASE_UTC + offset * DAY_MS);
}

/**
 * 下一个农历月日对应的公历日期（从 todayStr 起算）。
 * 农历月日在不同农历年对应不同公历日，按农历年逐年找。
 */
function nextLunarDate(month, day, todayStr) {
  const today = String(todayStr || '').slice(0, 10);
  const baseY = Number(today.slice(0, 4));
  const cands = [];
  for (let y = baseY - 1; y <= baseY + 2; y++) {
    const s = lunar2solar(y, month, day);
    if (s) cands.push(s);
  }
  cands.sort();
  return cands.find((s) => s >= today) || cands[cands.length - 1] || null;
}

module.exports = { solar2lunar, lunar2solar, nextLunarDate, monthDays, leapMonth };
