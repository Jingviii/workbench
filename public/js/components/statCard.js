'use strict';

// 生活区统计小卡（健身 / 休闲 / 超级日历 三处共用）
//
// 第 3 批收敛：原先 fitness.js / leisure.js / superCalendar.js 各自抄了一份
// **字节级完全相同**的 statCard 实现，改样式要改三处、极易漏改。
// 行为与样式类名（.lif-stat-*）保持原样，仅做去重。

import { esc } from '../util/dom.js';

/**
 * @param {string} icon  已生成的 svg 字符串（用 icons.js 的 icon()）
 * @param {string} color 主题色变量，如 '#3B6EF5'；底色自动取 10% 透明度
 * @param {string|number} num 主数值
 * @param {string} unit  数值单位（可空）
 * @param {string} label 主标签
 * @param {string} sub   副标签（可空）
 */
export function statCard(icon, color, num, unit, label, sub) {
  return `<div class="lif-stat-card">
    <div class="lif-stat-ic" style="background:${color}1A;color:${color}">${icon}</div>
    <div class="lif-stat-text"><div class="lif-stat-num">${num}${unit ? `<small>${unit}</small>` : ''}</div>
    <div class="lif-stat-label"><span>${esc(label)}</span>${sub ? `<span class="lif-stat-sub">${esc(sub)}</span>` : ''}</div></div>
  </div>`;
}
