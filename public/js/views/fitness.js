'use strict';

// 健身计划：打卡月历 + 当日清单 + 身体数据与趋势（生活模块重设计）
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { today as _today } from '../util/date.js';
import { toast, err } from '../components/toast.js';
import { toPicker } from '../components/datepicker.js';
import { confirmDialog } from '../components/modal.js';

const refresh = () => window.__zj && window.__zj.refreshAll();
const reload = async () => { await load(); refresh(); };

// 视图内状态
let fitMonth = null;
let fitSel = null;
let fitMetric = 'weight_kg';
let fitHistOpen = false;
let fitPlanYear = '';

const COLOR_HEX = { green: '#6B8E23', red: '#C92A2A', blue: '#3B6EF5', orange: '#D97706', purple: '#8B5CF6', teal: '#0E8A8A', gray: '#8B6F4E' };
const PLAN_COLORS = [['green', '绿'], ['blue', '蓝'], ['orange', '橙'], ['red', '红'], ['purple', '紫'], ['teal', '青'], ['gray', '灰']];

export async function load() {
  const ym = fitMonth ? `${fitMonth.y}-${String(fitMonth.m).padStart(2, '0')}` : '';
  const [plans, cal, body] = await Promise.all([
    api('/api/fitness/plans'),
    api(`/api/fitness/calendar${ym ? `?month=${ym}` : ''}`),
    api('/api/fitness/body'),
  ]);
  state.fitnessPlans = plans.items;
  state.fitnessToday = plans.today;
  state.fitnessCal = cal;
  state.fitnessBody = body.items || [];
  state.fitnessLatest = body.latest;
  if (!fitPlanYear) {
    const yrs = [...new Set((body.items || []).map((r) => (r.record_date || '').slice(0, 4)).filter(Boolean))].sort((a, b) => b.localeCompare(a));
    fitPlanYear = yrs[0] || String(new Date().getFullYear());
  }
}

const BODY_META = [
  ['height_cm', '身高 cm'], ['weight_kg', '体重 kg'], ['body_fat', '体脂率 %'],
  ['muscle_kg', '肌肉量 kg'], ['muscle_rate', '肌肉率 %'], ['water', '身体水分 %'],
  ['protein_rate', '蛋白质率 %'], ['bone_rate', '骨盐率 %'], ['skeletal_muscle_kg', '骨骼肌量 kg'],
  ['visceral_fat', '内脏脂肪'], ['bmr', '基础代谢 kcal'], ['waist_hip', '推测腰臀比'],
  ['body_age', '身体年龄 岁'], ['lean_weight', '去脂体重 kg'],
];
const UNIT_OF = { height_cm: 'cm', weight_kg: 'kg', body_fat: '%', muscle_kg: 'kg', muscle_rate: '%', water: '%', protein_rate: '%', bone_rate: '%', skeletal_muscle_kg: 'kg', visceral_fat: '', bmr: 'kcal', waist_hip: '', body_age: '岁', lean_weight: 'kg' };
const METRIC_COLORS = { weight_kg: '#6B8E23', body_fat: '#D97706', bmi: '#8B5CF6', muscle_kg: '#3B6EF5', bmr: '#0E8A8A', lean_weight: '#C92A2A', height_cm: '#2F9E8F', water: '#3B6EF5', skeletal_muscle_kg: '#D6336C', protein_rate: '#D97706', bone_rate: '#8B6F4E', visceral_fat: '#C92A2A', waist_hip: '#8B5CF6', body_age: '#0E8A8A', muscle_rate: '#6B8E23' };

const SVG = {
  dumbbell: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M6.5 7.5v9M17.5 7.5v9M3 9.5v5M21 9.5v5M6.5 12h11"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>`,
  edit: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>`,
  close: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  chevL: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 6l-6 6 6 6"/></svg>`,
  chevR: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M9 6l6 6-6 6"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>`,
  cal: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/></svg>`,
  archive: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5h16v4H4zM5 9h14v10H5z"/><path d="M10 13h4"/></svg>`,
  heart: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 20s-7-4.4-9-9c-1.2-2.8 1-6 4-6 2 0 3.5 1 5 3 1.5-2 3-3 5-3 3 0 5.2 3.2 4 6-2 4.6-9 9-9 9z"/></svg>`,
  run: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="14.5" cy="4.5" r="1.8"/><path d="M8 21l2.5-5 3 2 1.5 3M9.5 12l2-3 2.5 1M9 16c-2-1-4-1-6-1M12.5 9c1.5 0 2.5-1 3.5-2l2 2-2 2.5"/></svg>`,
  flame: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3c1 3-1 4.5-1 7a3.5 3.5 0 0 0 7 .5c1.3 1.6 2 3.4 2 5.5A8 8 0 1 1 6 11c.6 1.8 2 3 3 3-1-4 1-7 3-11z"/></svg>`,
};

const p2 = (n) => String(n).padStart(2, '0');
const ds = (y, m, d) => `${y}-${p2(m)}-${p2(d)}`;

const injectStyle = () => {
  if (document.getElementById('lif-fit-style')) return;
  const css = `
.lif-page-head{display:flex;align-items:center;gap:14px;margin-bottom:16px;flex-wrap:wrap}
.lif-page-ic{width:46px;height:46px;border-radius:13px;background:var(--primary-soft);color:var(--primary);display:flex;align-items:center;justify-content:center;flex:none}
.lif-page-tit{font-size:21px;font-weight:800;letter-spacing:.3px;line-height:1.25}
.lif-page-desc{font-size:12.5px;color:var(--text-3);margin-top:3px}
.lif-page-actions{margin-left:auto;display:flex;gap:8px;flex-wrap:wrap}
.lif-stat-row{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:16px}
.lif-stat-card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:14px 16px;display:flex;align-items:center;gap:13px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
.lif-stat-ic{width:40px;height:40px;border-radius:11px;display:flex;align-items:center;justify-content:center;flex:none}
.lif-stat-num{font-size:22px;font-weight:800;line-height:1.15}
.lif-stat-num small{font-size:12px;font-weight:700;color:var(--text-3);margin-left:2px}
.lif-stat-label{font-size:11.5px;color:var(--text-3);font-weight:600;margin-top:1px}
.lif-fit-layout{display:grid;grid-template-columns:7fr 5fr;gap:16px;margin-bottom:16px}
.lif-cal-toolbar{display:flex;align-items:center;justify-content:space-between;padding:14px 16px 0;margin-bottom:10px}
.lif-cal-month-nav{display:flex;align-items:center;gap:8px}
.lif-cal-month-nav .mn-btn{width:28px;height:28px;border-radius:8px;border:1px solid var(--border);background:var(--card);display:flex;align-items:center;justify-content:center;color:var(--text-2);cursor:pointer}
.lif-cal-month-nav .mn-btn:hover{background:var(--card-hover)}
.lif-cal-ym{font-weight:800;font-size:14.5px;min-width:96px;text-align:center}
.lif-cal-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:3px;padding:0 12px}
.lif-cal-dow{padding:4px 0 8px;text-align:center;font-size:11px;font-weight:800;color:var(--text-3)}
.lif-cal-dow.wk{color:var(--red)}
.lif-cal-cell{min-height:86px;min-width:0;border:1px solid var(--border-hair);border-radius:9px;background:var(--card-2);padding:4px 5px;display:flex;flex-direction:column;gap:2px;cursor:pointer;transition:all .12s}
.lif-cal-cell:hover{border-color:var(--border-strong);background:var(--card-hover)}
.lif-cal-cell.out{background:transparent;border-color:transparent;cursor:default}
.lif-cal-cell.today{border-color:var(--primary);box-shadow:inset 0 0 0 1px var(--primary);background:var(--primary-soft)}
.lif-cal-cell.sel{border-color:var(--primary-dark);box-shadow:inset 0 0 0 2px var(--primary)}
.lif-cal-num{font-size:11.5px;font-weight:800;color:var(--text-2)}
.lif-cal-cell.today .lif-cal-num{color:var(--primary)}
.lif-cal-cell.out .lif-cal-num{color:var(--text-4)}
.lif-cal-chips{display:flex;flex-direction:column;gap:2px;min-width:0}
.lif-fit-chip{font-size:10px;font-weight:700;color:#fff;border-radius:5px;padding:1.5px 5px;line-height:1.55;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.lif-fit-chip.done{opacity:.45;text-decoration:line-through}
.lif-fit-chip-more{font-size:9.5px;font-weight:800;color:var(--text-3)}
.lif-todo-check{width:22px;height:22px;border-radius:50%;border:2px solid var(--border-strong);display:flex;align-items:center;justify-content:center;color:transparent;flex:none;cursor:pointer;transition:all .15s}
.lif-todo-check svg{width:12px;height:12px}
.lif-todo-check:hover{border-color:var(--green);color:var(--green)}
.lif-todo-check.done{border-color:var(--green);background:var(--green);color:#fff}
.lif-today-summary{margin-top:10px;padding-top:10px;border-top:1px dashed var(--border-strong);display:flex;justify-content:space-between;font-size:12px;color:var(--text-3);font-weight:600}
.lif-metrics-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.lif-metric{background:var(--card-2);border:1px solid var(--border-hair);border-radius:10px;padding:10px 12px}
.lif-metric .m-label{font-size:11px;color:var(--text-3);font-weight:700}
.lif-metric .m-val{font-size:17px;font-weight:800;margin-top:2px;font-variant-numeric:tabular-nums}
.lif-metric .m-val small{font-size:11px;color:var(--text-3);font-weight:700}
.lif-metric .m-delta{font-size:10.5px;font-weight:700;margin-top:1px}
.lif-delta-down{color:var(--green)}.lif-delta-up{color:var(--red)}.lif-delta-flat{color:var(--text-3)}
.lif-trend-tabs{display:flex;gap:5px;flex-wrap:wrap}
.lif-trend-tab{padding:4px 11px;border-radius:8px;font-size:11.5px;font-weight:700;border:1px solid var(--border);background:var(--card);color:var(--text-2);cursor:pointer}
.lif-trend-tab:hover{border-color:var(--border-strong)}
.lif-trend-tab.on{background:var(--text);border-color:var(--text);color:var(--card)}
.lif-trend-chart{width:100%;height:210px;margin-top:10px;border:1px solid var(--border-hair);border-radius:10px;background:var(--card-2);padding:8px 6px 0}
.lif-trend-chart svg{width:100%;height:100%}
.lif-trend-meta{display:flex;justify-content:space-between;align-items:baseline;margin-top:8px;font-size:11.5px;color:var(--text-3);font-weight:600}
.lif-trend-meta .cur{font-size:16px;font-weight:800;color:var(--text)}
.lif-row{display:flex;align-items:center;gap:12px;padding:12px 14px;border-bottom:1px solid var(--border-hair);transition:background .12s}
.lif-row:last-child{border-bottom:none}
.lif-row:hover{background:var(--card-hover)}
.lif-row .lif-r-main{flex:1;min-width:0}
.lif-row .lif-r-title{display:flex;align-items:center;gap:7px;flex-wrap:wrap;font-weight:700;font-size:13.5px}
.lif-row .lif-r-meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:4px;font-size:12px;color:var(--text-3)}
.lif-row .lif-r-ops{display:flex;align-items:center;gap:2px;flex:none;opacity:0;transition:opacity .15s}
.lif-row:hover .lif-r-ops{opacity:1}
.lif-cat-bar{width:3px;align-self:stretch;border-radius:3px;flex:none}
.lif-yr-tabs{display:flex;flex-wrap:wrap;gap:6px}
.lif-yr-tab{padding:5px 13px;border-radius:20px;border:1px solid var(--border);background:var(--card);font-size:12px;font-weight:700;color:var(--text-2);cursor:pointer;display:inline-flex;align-items:center;gap:6px}
.lif-yr-tab:hover{border-color:var(--border-strong)}
.lif-yr-tab.on{background:var(--primary);border-color:var(--primary);color:#fff}
.lif-yr-tab .lif-cnt{font-size:10.5px;font-weight:800;background:rgba(0,0,0,.12);border-radius:20px;padding:0 6px;line-height:16px}
.lif-yr-tab.on .lif-cnt{background:rgba(255,255,255,.28)}
.lif-archive-tag{display:inline-flex;align-items:center;gap:4px;font-size:10.5px;font-weight:800;color:var(--text-3);background:var(--gray-bg);border:1px solid var(--border);padding:1px 7px;border-radius:20px}
.lif-archive-row{opacity:.72}
.lif-archive-row:hover{opacity:1}
.lif-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:30px 16px;color:var(--text-3);font-size:12.5px;border:1.5px dashed var(--border-strong);border-radius:10px;background:var(--card-2)}
.lif-empty b{color:var(--text-2);font-size:13px}
.lif-archive-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:14px 16px 10px}
.lif-archive-head h3{font-size:15.5px;font-weight:800;display:flex;align-items:center;gap:8px;margin:0}
.lif-archive-head .lif-ah-sub{font-size:11.5px;color:var(--text-3);font-weight:600}
.lif-hist-item{display:flex;align-items:center;gap:10px;padding:7px 12px;border-radius:8px;font-size:12.5px;color:var(--text-2)}
.lif-hist-item:hover{background:var(--card-hover)}
.lif-hist-item .h-date{font-weight:700;min-width:96px;font-variant-numeric:tabular-nums}
.lif-hist-item .h-val{color:var(--text-3);font-weight:600}
.lif-hist-item .h-ops{margin-left:auto;opacity:0;transition:opacity .15s;display:flex;gap:2px}
.lif-hist-item:hover .h-ops{opacity:1}
.lif-fold-btn{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:700;color:var(--text-3);padding:5px 10px;border-radius:8px;cursor:pointer}
.lif-fold-btn:hover{color:var(--primary);background:var(--primary-soft)}
@media(max-width:1080px){.lif-fit-layout{grid-template-columns:1fr}}
@media(max-width:860px){.lif-stat-row{grid-template-columns:repeat(2,1fr)}.lif-metrics-grid{grid-template-columns:repeat(2,1fr)}}
`;
  const style = document.createElement('style');
  style.id = 'lif-fit-style';
  style.textContent = css;
  (document.head || document.body).appendChild(style);
};

// 某计划在指定日期是否被安排
function isScheduled(p, y, m, d) {
  const date = ds(y, m, d);
  const t = p.repeat_type || 'daily';
  if (p.start_date && p.start_date > date) return false;
  if (t === 'once') return p.start_date === date;
  if (t === 'interval') {
    const base = p.start_date || date;
    const diff = Math.round((new Date(date) - new Date(base)) / 86400000);
    return diff >= 0 && diff % Math.max(1, +p.interval_days || 1) === 0;
  }
  if (t === 'weekly') return String(p.weekdays || '').split(',').map(Number).includes(new Date(y, m - 1, d).getDay());
  return true;
}

function dayPlans(y, m, d) {
  const plans = state.fitnessCal?.plans || state.fitnessPlans || [];
  return plans.filter((p) => !p.archived && isScheduled(p, y, m, d)).map((p) => ({ id: p.id, name: p.name, color: COLOR_HEX[p.color] || COLOR_HEX.gray }));
}

function isDone(dateStr, planId) {
  const cals = state.fitnessCal?.checkins || [];
  return cals.some((c) => c.plan_id === planId && c.checkin_date === dateStr);
}

function fitMonthGrid(y, m) {
  const first = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  let html = '<div class="lif-cal-grid">';
  ['日', '一', '二', '三', '四', '五', '六'].forEach((w, i) => { html += `<div class="lif-cal-dow ${i === 0 || i === 6 ? 'wk' : ''}">${w}</div>`; });
  for (let i = 0; i < first; i++) html += '<div class="lif-cal-cell out"></div>';
  for (let d = 1; d <= days; d++) {
    const dt = ds(y, m, d);
    const isToday = dt === (state.fitnessToday || _today());
    const isSel = dt === fitSel;
    const list = dayPlans(y, m, d);
    const show = list.slice(0, 3);
    html += `<div class="lif-cal-cell ${isToday ? 'today' : ''} ${isSel ? 'sel' : ''}" data-day="${dt}">
      <div class="lif-cal-num">${d}${isToday ? ' ·今' : ''}</div>
      <div class="lif-cal-chips">
        ${show.map((c) => `<span class="lif-fit-chip ${isDone(dt, c.id) ? 'done' : ''}" style="background:${c.color}">${isDone(dt, c.id) ? '✓ ' : ''}${esc(c.name)}</span>`).join('')}
        ${list.length > 3 ? `<span class="lif-fit-chip-more">+${list.length - 3} 项</span>` : ''}
      </div>
    </div>`;
  }
  html += '</div>';
  return html;
}

function statCard(icon, color, num, unit, label, sub) {
  return `<div class="lif-stat-card">
    <div class="lif-stat-ic" style="background:${color}1A;color:${color}">${icon}</div>
    <div><div class="lif-stat-num">${num}${unit ? `<small>${unit}</small>` : ''}</div>
    <div class="lif-stat-label">${esc(label)}</div>${sub ? `<div class="lif-stat-label" style="font-size:10.5px;opacity:.8">${sub}</div>` : ''}</div>
  </div>`;
}

function bodyMetricsOf(cur, prev) {
  const cards = [['体重', 'weight_kg', 'kg'], ['体脂率', 'body_fat', '%'], ['BMI', 'bmi', ''], ['肌肉量', 'muscle_kg', 'kg'], ['基础代谢', 'bmr', 'kcal'], ['去脂体重', 'lean_weight', 'kg']];
  return cards.map(([label, k, unit]) => {
    const curV = cur ? (k === 'bmi' ? cur.bmi : cur[k]) : null;
    const preV = prev ? (k === 'bmi' ? prev.bmi : prev[k]) : null;
    let delta = '—', dir = 'flat';
    if (curV != null && preV != null) {
      const d = Math.round((curV - preV) * 10) / 10;
      if (d > 0) { delta = '+' + d; dir = 'up'; }
      else if (d < 0) { delta = String(d); dir = 'down'; }
      else delta = '持平';
    } else if (curV != null) delta = '新记录';
    return { label, val: curV != null ? curV : '—', unit, color: METRIC_COLORS[k] || '#8B6F4E', delta, dir };
  });
}

function trendFromHist() {
  const list = state.fitnessBody || [];
  const series = {};
  list.forEach((r) => {
    const mLabel = Number((r.record_date || '').slice(5, 7)) + '月';
    if (!mLabel) return;
    BODY_META.forEach(([k]) => {
      const v = k === 'bmi' ? r.bmi : r[k];
      if (v === '' || v === null || v === undefined) return;
      const num = Number(v);
      if (isNaN(num)) return;
      series[k] = series[k] || { label: BODY_META.find((x) => x[0] === k)[1].split(' ')[0], color: METRIC_COLORS[k] || '#8B6F4E', unit: UNIT_OF[k] || '', pts: {} };
      series[k].pts[mLabel] = num;
    });
  });
  const months = [...new Set(list.map((r) => Number((r.record_date || '').slice(5, 7)) + '月').filter(Boolean))].sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
  return Object.keys(series).map((k) => ({ key: k, label: series[k].label, color: series[k].color, unit: series[k].unit, data: months.map((m) => [m, series[k].pts[m] ?? null]) }));
}

function trendSVG(meta) {
  const data = meta.data.filter((p) => p[1] != null);
  if (!data.length) return '';
  const W = 660, H = 170, PL = 34, PR = 14, PT = 14, PB = 26;
  const vals = data.map((x) => x[1]);
  const min = Math.min(...vals), max = Math.max(...vals);
  const pad = (max - min) * 0.15 || 1;
  const lo = min - pad, hi = max + pad;
  const x = (i) => data.length === 1 ? PL + (W - PL - PR) / 2 : PL + i * (W - PL - PR) / (data.length - 1);
  const yv = (v) => PT + (hi - v) / (hi - lo) * (H - PT - PB);
  const pts = data.map((p, i) => `${x(i).toFixed(1)},${yv(p[1]).toFixed(1)}`).join(' ');
  let grid = '';
  for (let g = 0; g <= 4; g++) {
    const gy = PT + g * (H - PT - PB) / 4;
    const gv = (hi - (hi - lo) * g / 4).toFixed(1);
    grid += `<line x1="${PL}" y1="${gy}" x2="${W - PR}" y2="${gy}" stroke="#E4D7BC" stroke-width="1"/>`;
    grid += `<text x="${PL - 6}" y="${gy + 3.5}" text-anchor="end" font-size="10" fill="#A08E70">${gv}</text>`;
  }
  const dots = data.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${yv(p[1]).toFixed(1)}" r="3" fill="${meta.color}"><title>${esc(p[0])}: ${p[1]}${meta.unit}</title></circle>`).join('');
  const labels = data.map((p, i) => `<text x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#A08E70">${p[0]}</text>`).join('');
  const last = data[data.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
    ${grid}<polyline points="${pts}" fill="none" stroke="${meta.color}" stroke-width="2.2" opacity=".85" stroke-linejoin="round" stroke-linecap="round"/>
    ${dots}${labels}
    <text x="${x(data.length - 1) - 6}" y="${Math.max(16, yv(last[1]) - 9)}" text-anchor="end" font-size="12" font-weight="800" fill="${meta.color}">${last[1]}${meta.unit}</text>
  </svg>`;
}

const fmtDateCn = (dt) => `${dt.slice(0, 4)}年${+dt.slice(5, 7)}月${+dt.slice(8, 10)}日`;

export function render(viewEl) {
  injectStyle();
  const now = new Date();
  const y = fitMonth ? fitMonth.y : now.getFullYear();
  const m = fitMonth ? fitMonth.m : now.getMonth() + 1;
  const todayStr = state.fitnessToday || _today();
  const trends = trendFromHist();
  const metric = trends.find((t) => t.key === fitMetric) || trends[0] || null;
  if (metric) fitMetric = metric.key;

  const listDate = fitSel || todayStr;
  const [ly, lm, ld] = listDate.split('-').map(Number);
  const listPlans = dayPlans(ly, lm, ld);
  const listDone = listPlans.filter((p) => isDone(listDate, p.id)).length;

  const todayPlans = dayPlans(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const doneToday = todayPlans.filter((p) => isDone(todayStr, p.id)).length;

  const bodyList = state.fitnessBody || [];
  const latest = state.fitnessLatest || bodyList[0] || null;
  const prev = bodyList[1] || null;
  const histYears = [...new Set(bodyList.map((r) => (r.record_date || '').slice(0, 4)).filter(Boolean))].sort((a, b) => b.localeCompare(a));
  if (!histYears.includes(fitPlanYear)) fitPlanYear = histYears[0] || String(now.getFullYear());
  const histYearList = bodyList.filter((r) => (r.record_date || '').slice(0, 4) === fitPlanYear);
  const histShow = histYearList.slice(0, fitHistOpen ? 99 : 4);
  const histRest = histYearList.length - histShow.length;

  const plans = state.fitnessPlans || [];
  const activePlans = plans.filter((p) => !p.archived);

  viewEl.innerHTML = `
    <div class="lif-page-head">
      <div class="lif-page-ic">${SVG.dumbbell}</div>
      <div><div class="lif-page-tit">健身计划</div><div class="lif-page-desc">打卡月历 · 计划排程 · 身体数据与趋势</div></div>
      <div class="lif-page-actions"><button class="btn" data-add-plan>${SVG.plus}添加计划</button><button class="btn btn-primary" data-add-body>${SVG.plus}记录身体</button></div>
    </div>
    <div class="lif-stat-row">
      ${statCard(SVG.check, '#6B8E23', doneToday, `/ ${todayPlans.length}`, '今日打卡', todayPlans.filter((p) => isDone(todayStr, p.id)).map((p) => p.name.split(' ')[0]).join('、') || '今日无计划')}
      ${statCard(SVG.cal, '#3B6EF5', activePlans.filter((p) => p.today_done).length, '项', '今日已完成', `${activePlans.length} 项进行中`)}
      ${statCard(SVG.flame, '#D97706', Math.max(0, ...activePlans.map((p) => p.streak || 0)), '天', '连续坚持', '最长连续纪录')}
      ${statCard(SVG.heart, '#D6336C', latest && latest.weight_kg != null ? latest.weight_kg : '—', 'kg', '最新体重', `BMI ${latest && latest.bmi != null ? latest.bmi : '—'} · ${latest ? latest.record_date.slice(5) : '—'}`)}
    </div>
    <div class="lif-fit-layout">
      <div class="card">
        <div class="lif-cal-toolbar" style="padding-bottom:8px">
          <div style="font-weight:800;font-size:15px;display:flex;align-items:center;gap:8px"><span class="lif-archive-tag" style="padding:6px 8px">${SVG.cal}</span>打卡月历</div>
          <div class="lif-cal-month-nav">
            <button class="mn-btn" data-prev>${SVG.chevL}</button>
            <span class="lif-cal-ym">${y} 年 ${m} 月</span>
            <button class="mn-btn" data-next>${SVG.chevR}</button>
          </div>
        </div>
        ${fitMonthGrid(y, m)}
        <div style="padding:10px 14px 8px;font-size:11px;color:var(--text-3)">每天最多展示 3 项计划，超出「+N」；打勾表示当天已完成。<b style="color:var(--text-2)">点击日期查看当天明细</b></div>
      </div>
      <div class="card">
        <div class="card-head"><h3>${fitSel ? fmtDateCn(listDate) + ' · 计划' : '今日清单'}</h3>
          <div style="margin-left:auto">${fitSel ? '<button class="btn btn-sm" data-clear-fit>回到今天</button>' : `<span style="font-size:12px;color:var(--text-3)">${doneToday}/${todayPlans.length} 已完成</span>`}</div></div>
        <div class="card-body">
          ${listPlans.length ? listPlans.map((p) => `
            <div class="lif-row">
              <button class="lif-todo-check ${isDone(listDate, p.id) ? 'done' : ''}" data-todo="${p.id}" data-tdate="${listDate}">${SVG.check}</button>
              <div class="lif-r-main"><div class="lif-r-title" style="font-size:13px"><span style="width:8px;height:8px;border-radius:50%;background:${p.color};display:inline-block"></span>${esc(p.name)}</div></div>
              <span style="font-size:11.5px;color:var(--text-3);font-weight:700">${isDone(listDate, p.id) ? '✓ 已完成' : '未打卡'}</span>
            </div>`).join('')
          : '<div class="lif-empty" style="padding:16px"><b>当天没有安排的计划</b>点左侧月历其它日期查看明细</div>'}
          <div class="lif-today-summary"><span>${listPlans.length} 项安排</span><span>${listDone} 项已完成</span><span>${fmtDateCn(listDate)}</span></div>
        </div>
      </div>
    </div>
    <div class="card" style="margin-bottom:16px">
      <div class="card-head"><h3>健身计划</h3><div style="margin-left:auto"><button class="btn btn-sm" data-add-plan>${SVG.plus}添加计划</button></div></div>
      <div class="card-body">
        ${activePlans.map((p) => `
          <div class="lif-row">
            <div class="lif-cat-bar" style="background:${COLOR_HEX[p.color] || COLOR_HEX.gray}"></div>
            <div class="lif-r-main">
              <div class="lif-r-title"><span style="width:8px;height:8px;border-radius:50%;background:${COLOR_HEX[p.color] || COLOR_HEX.gray};display:inline-block"></span>${esc(p.name)}<span class="badge gray">${scheduleLabel(p)}</span></div>
              <div style="display:flex;gap:14px;margin-top:4px;font-size:12px;color:var(--text-3);font-weight:600;flex-wrap:wrap"><span>累计 <b style="color:var(--text-2)">${p.total || 0}</b> 次</span>${p.streak ? `<span>连续 <b style="color:var(--text-2)">${p.streak}</b> 天</span>` : ''}</div>
            </div>
            <div class="lif-r-ops"><button class="icon-btn" data-edit-plan="${p.id}" title="编辑">${SVG.edit}</button><button class="icon-btn icon-del" data-del-plan="${p.id}" title="删除">${SVG.trash}</button></div>
          </div>`).join('') || '<div class="lif-empty"><b>暂无健身计划</b>点击「添加计划」开始</div>'}
      </div>
    </div>
    <div class="card" style="margin-bottom:16px">
      <div class="card-head"><h3>身体数据 · 最新</h3><div style="margin-left:auto"><span style="font-size:12px;color:var(--text-3)">${latest ? '更新于 ' + latest.record_date : '暂无记录'}</span> <button class="btn btn-sm" data-add-body>${SVG.plus}记录</button></div></div>
      <div class="card-body">
        <div class="lif-metrics-grid">
          ${bodyMetricsOf(latest, prev).map((mm) => `<div class="lif-metric">
            <div class="m-label">${mm.label}</div>
            <div class="m-val" style="color:${mm.color}">${mm.val}<small> ${mm.unit}</small></div>
            <div class="m-delta ${mm.dir === 'up' ? 'lif-delta-up' : mm.dir === 'down' ? 'lif-delta-down' : 'lif-delta-flat'}">${mm.delta} 较上次</div>
          </div>`).join('')}
        </div>
        ${trends.length && metric ? `
        <div style="margin-top:14px">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:4px">
            <span style="font-size:13px;font-weight:800">健康趋势</span>
            <div class="lif-trend-tabs">${trends.map((t) => `<button class="lif-trend-tab ${metric.key === t.key ? 'on' : ''}" data-metric="${t.key}">${t.label}</button>`).join('')}</div>
          </div>
          <div class="lif-trend-chart">${trendSVG(metric)}</div>
          <div class="lif-trend-meta"><span>基于 ${bodyList.length} 条身体记录 · 每月取末次</span><span class="cur">当前 ${metric.data[metric.data.length - 1][1]}${metric.unit}</span></div>
        </div>`
        : '<div class="lif-empty" style="margin-top:14px"><b>暂无趋势数据</b>记录身体数据后，按填写的指标自动生成趋势</div>'}
      </div>
    </div>
    <div class="card" style="overflow:hidden">
      <div class="lif-archive-head">
        <span class="lif-archive-tag" style="padding:6px 10px">${SVG.archive}</span>
        <div><h3>身体历史记录 · 按年份归档</h3><span class="lif-ah-sub">全部折叠在年份页签后</span></div>
        <div style="margin-left:auto"><div class="lif-yr-tabs">${histYears.length ? histYears.map((yr) => `<button class="lif-yr-tab ${fitPlanYear === yr ? 'on' : ''}" data-yr="${yr}">${yr}<span class="lif-cnt">${bodyList.filter((r) => (r.record_date || '').slice(0, 4) === yr).length}</span></button>`).join('') : '<span style="font-size:12px;color:var(--text-3)">暂无记录</span>'}</div></div>
      </div>
      <div class="card-body">
        ${histShow.map((r) => `<div class="lif-hist-item"><span class="h-date">${r.record_date}</span><span class="h-val">${bodyText(r)}</span><span class="h-ops"><button class="icon-btn" data-bedit="${r.id}" title="编辑">${SVG.edit}</button><button class="icon-btn icon-del" data-bdel="${r.id}" title="删除">${SVG.trash}</button></span></div>`).join('') || '<div class="lif-empty" style="margin:8px 10px"><b>该年份暂无身体记录</b></div>'}
        ${histRest > 0 ? `<div style="padding:8px 12px"><button class="lif-fold-btn" data-fold>${fitHistOpen ? '收起' : '展开全部'}</button><span style="font-size:11.5px;color:var(--text-3);margin-left:8px">还有 ${histRest} 条</span></div>` : ''}
      </div>
    </div>
    <div id="fitModalSlot"></div>
  `;
  bind(viewEl);
}

function scheduleLabel(p) {
  const t = p.repeat_type || 'daily';
  if (t === 'daily') return '每日';
  if (t === 'weekly') {
    const wds = String(p.weekdays || '').split(',').map(Number).filter((n) => !isNaN(n));
    return '每周 ' + wds.map((d) => '日一二三四五六'[d]).join('·');
  }
  if (t === 'interval') return `每 ${p.interval_days || 1} 天`;
  if (t === 'once') return `单次（${p.start_date || '—'}）`;
  return '每日';
}

function bodyText(r) {
  const parts = [];
  if (r.weight_kg != null) parts.push(r.weight_kg + 'kg');
  if (r.body_fat != null) parts.push('体脂' + r.body_fat);
  if (r.bmi != null) parts.push('BMI ' + r.bmi);
  if (parts.length) return parts.join(' · ');
  for (const [k, label] of BODY_META) {
    if (r[k] != null) return `${label.split(' ')[0]} ${r[k]}`;
  }
  return '仅备注';
}

function bind(viewEl) {
  viewEl.querySelectorAll('[data-metric]').forEach((b) => b.addEventListener('click', () => { fitMetric = b.dataset.metric; render(viewEl); }));
  const prev = viewEl.querySelector('[data-prev]'), next = viewEl.querySelector('[data-next]');
  const curY = fitMonth ? fitMonth.y : new Date().getFullYear();
  const curM = fitMonth ? fitMonth.m : new Date().getMonth() + 1;
  if (prev) prev.addEventListener('click', () => { let mm = curM - 1, yy = curY; if (mm < 1) { mm = 12; yy--; } fitMonth = { y: yy, m: mm }; fitSel = null; reload(); });
  if (next) next.addEventListener('click', () => { let mm = curM + 1, yy = curY; if (mm > 12) { mm = 1; yy++; } fitMonth = { y: yy, m: mm }; fitSel = null; reload(); });
  viewEl.querySelectorAll('[data-yr]').forEach((b) => b.addEventListener('click', () => { fitPlanYear = b.dataset.yr; fitHistOpen = false; render(viewEl); }));
  viewEl.querySelectorAll('.lif-cal-cell[data-day]').forEach((c) => c.addEventListener('click', () => { fitSel = fitSel === c.dataset.day ? null : c.dataset.day; render(viewEl); }));
  const clearFit = viewEl.querySelector('[data-clear-fit]'); if (clearFit) clearFit.addEventListener('click', () => { fitSel = null; render(viewEl); });
  viewEl.querySelectorAll('[data-todo]').forEach((b) => b.addEventListener('click', async () => {
    const planId = Number(b.dataset.todo), dt = b.dataset.tdate;
    const done = isDone(dt, planId);
    try {
      if (done) {
        const ci = (state.fitnessCal?.checkins || []).find((c) => c.plan_id === planId && c.checkin_date === dt);
        if (ci) await api(`/api/fitness/checkins/${ci.id}`, { method: 'DELETE' });
      } else {
        await api(`/api/fitness/plans/${planId}/checkin`, { method: 'POST', body: { date: dt } });
      }
      toast(done ? '已取消打卡' : '已打卡');
      await reload();
    } catch (e) { err(e.message); }
  }));
  viewEl.querySelector('[data-fold]')?.addEventListener('click', () => { fitHistOpen = !fitHistOpen; render(viewEl); });
  viewEl.querySelectorAll('[data-add-plan]').forEach((b) => b.addEventListener('click', () => planModal(viewEl, null)));
  viewEl.querySelectorAll('[data-edit-plan]').forEach((b) => b.addEventListener('click', () => { const p = (state.fitnessPlans || []).find((x) => x.id === Number(b.dataset.editPlan)); if (p) planModal(viewEl, p); }));
  viewEl.querySelectorAll('[data-del-plan]').forEach((b) => b.addEventListener('click', async () => {
    const p = (state.fitnessPlans || []).find((x) => x.id === Number(b.dataset.delPlan)); if (!p) return;
    if (!await confirmDialog({ title: '确认删除？', message: `将删除计划「${p.name}」，其打卡记录一并清除。`, okText: '删除' })) return;
    try { await api(`/api/fitness/plans/${p.id}`, { method: 'DELETE' }); toast('已删除'); await reload(); } catch (e) { err(e.message); }
  }));
  viewEl.querySelectorAll('[data-add-body]').forEach((b) => b.addEventListener('click', () => bodyModal(viewEl, null)));
  viewEl.querySelectorAll('[data-bedit]').forEach((b) => b.addEventListener('click', () => { const r = (state.fitnessBody || []).find((x) => x.id === Number(b.dataset.bedit)); if (r) bodyModal(viewEl, r); }));
  viewEl.querySelectorAll('[data-bdel]').forEach((b) => b.addEventListener('click', async () => {
    const r = (state.fitnessBody || []).find((x) => x.id === Number(b.dataset.bdel)); if (!r) return;
    if (!await confirmDialog({ title: '确认删除？', message: `将删除 ${r.record_date} 的身体记录，删除后不可恢复。`, okText: '删除' })) return;
    try { await api(`/api/fitness/body/${r.id}`, { method: 'DELETE' }); toast('已删除'); await reload(); } catch (e) { err(e.message); }
  }));
}

function planModal(viewEl, plan) {
  const isEdit = !!plan;
  const slot = viewEl.querySelector('#fitModalSlot');
  const data = plan || { name: '', detail: '', color: 'green', repeat_type: 'daily', weekdays: '', interval_days: 3, start_date: '' };
  const rt = data.repeat_type || 'daily';
  const wds = String(data.weekdays || '').split(',').map(Number).filter((n) => !isNaN(n));

  slot.innerHTML = `
    <div class="modal-mask" id="planModal" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px">
      <div class="card" style="width:100%;max-width:480px;margin:0;max-height:90vh;overflow-y:auto">
        <div class="card-head"><h2>${isEdit ? '编辑计划' : '添加计划'}</h2><button class="icon-btn" id="mClose"></button></div>
        <div style="display:flex;flex-direction:column;gap:14px">
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">计划名称</label>
            <input id="fName" class="input" placeholder="如：晨跑、羽毛球" maxlength="40" value="${esc(data.name)}"></div>
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">日期安排</label>
            <div style="display:flex;border:1px solid var(--border);border-radius:9px;overflow:hidden">
              ${[['daily', '每日'], ['weekly', '每周'], ['interval', '间隔N天'], ['once', '单次']].map(([v, l]) => `<button type="button" data-rt="${v}" style="flex:1;padding:8px 0;font-size:12.5px;font-weight:700;border:none;background:${rt === v ? 'var(--primary)' : 'var(--card)'};color:${rt === v ? '#fff' : 'var(--text-2)'};cursor:pointer;border-right:1px solid var(--border-hair)">${l}</button>`).join('')}
            </div></div>
          <div id="rtFields">
            <div data-f="daily" style="${rt === 'daily' ? '' : 'display:none'}"><div style="font-size:11px;color:var(--text-3)">每天都安排</div></div>
            <div data-f="weekly" style="${rt === 'weekly' ? '' : 'display:none'}">
              <div style="display:flex;gap:6px" id="wdRow">${[0, 1, 2, 3, 4, 5, 6].map((dd) => `<span data-wd="${dd}" style="flex:1;text-align:center;padding:7px 0;border-radius:8px;border:1px solid var(--border);background:var(--card);font-size:12.5px;font-weight:700;color:var(--text-2);cursor:pointer;${wds.includes(dd) ? 'background:var(--primary);border-color:var(--primary);color:#fff' : ''}">${'日一二三四五六'[dd]}</span>`).join('')}</div>
            </div>
            <div data-f="interval" style="${rt === 'interval' ? '' : 'display:none'}">
              <div style="display:flex;align-items:center;gap:8px"><span style="font-size:12px;font-weight:600">每</span><input id="fInterval" type="number" min="1" max="365" class="input" style="width:90px" value="${data.interval_days || 3}"><span style="font-size:12px;font-weight:600">天一次</span></div>
            </div>
            <div data-f="once" style="${rt === 'once' ? '' : 'display:none'}">
              <input id="fOnce" type="text" class="input datepicker" readonly value="${data.start_date || ''}">
            </div>
          </div>
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">起始日期（可选）</label>
            <input id="fBase" type="text" class="input datepicker" readonly value="${data.start_date || ''}"></div>
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">说明 / 目标（可选）</label>
            <input id="fDetail" class="input" maxlength="120" placeholder="如：每天 3 组 · 20 个" value="${esc(data.detail || '')}"></div>
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">配色</label>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap" id="swRow">
              ${PLAN_COLORS.map(([hex, name]) => `<button type="button" data-color="${hex}" style="width:30px;height:30px;border-radius:50%;border:3px solid var(--card);box-shadow:0 0 0 1.5px var(--border);cursor:pointer;background:${COLOR_HEX[hex]};${data.color === hex ? 'box-shadow:0 0 0 2.5px var(--primary)' : ''}" title="${name}"></button>`).join('')}
            </div></div>
          <div id="mErr" style="color:var(--red);font-size:13px;min-height:18px"></div>
          <div style="display:flex;gap:8px;justify-content:flex-end">
            <button class="btn" id="mCancel">取消</button>
            <button class="btn btn-primary" id="mSave">${isEdit ? '保存' : '添加'}</button>
          </div>
        </div>
      </div>
    </div>`;
  slot.querySelector('#mClose').innerHTML = SVG.close;
  const close = () => { slot.innerHTML = ''; };
  slot.querySelector('#mClose').addEventListener('click', close);
  slot.querySelector('#mCancel').addEventListener('click', close);
  const mask = slot.querySelector('#planModal');
  mask.addEventListener('click', (e) => { if (e.target.id === 'planModal') close(); });

  let curRt = rt, curWds = [...wds], curColor = data.color;
  slot.querySelector('#rtFields').parentElement.querySelectorAll('[data-rt]').forEach((b) => b.addEventListener('click', () => {
    curRt = b.dataset.rt;
    slot.querySelectorAll('#rtFields [data-f]').forEach((x) => { x.style.display = x.dataset.f === curRt ? '' : 'none'; });
    slot.querySelectorAll('[data-rt]').forEach((x) => { x.style.background = x === b ? 'var(--primary)' : 'var(--card)'; x.style.color = x === b ? '#fff' : 'var(--text-2)'; });
  }));
  slot.querySelectorAll('#wdRow [data-wd]').forEach((c) => c.addEventListener('click', () => {
    const d = Number(c.dataset.wd);
    if (curWds.includes(d)) curWds = curWds.filter((x) => x !== d); else curWds.push(d);
    c.style.background = curWds.includes(d) ? 'var(--primary)' : 'var(--card)';
    c.style.color = curWds.includes(d) ? '#fff' : 'var(--text-2)';
    c.style.borderColor = curWds.includes(d) ? 'var(--primary)' : 'var(--border)';
  }));
  slot.querySelectorAll('#swRow [data-color]').forEach((c) => c.addEventListener('click', () => {
    curColor = c.dataset.color;
    slot.querySelectorAll('#swRow [data-color]').forEach((x) => { x.style.boxShadow = x === c ? '0 0 0 2.5px var(--primary)' : '0 0 0 1.5px var(--border)'; });
  }));

  slot.querySelector('#mSave').addEventListener('click', async () => {
    const name = slot.querySelector('#fName').value.trim();
    if (!name) { slot.querySelector('#mErr').textContent = '计划名必填'; return; }
    let body = { name, detail: slot.querySelector('#fDetail').value, color: curColor, repeat_type: curRt, start_date: slot.querySelector('#fBase').value || null };
    if (curRt === 'weekly') { if (!curWds.length) { slot.querySelector('#mErr').textContent = '每周需选择至少一天'; return; } body.weekdays = curWds.sort((a, b) => a - b).join(','); }
    if (curRt === 'interval') body.interval_days = Number(slot.querySelector('#fInterval').value) || 3;
    if (curRt === 'once') { const d = slot.querySelector('#fOnce').value; if (!d) { slot.querySelector('#mErr').textContent = '请选择单次日期'; return; } body.start_date = d; }
    try {
      if (isEdit) await api(`/api/fitness/plans/${plan.id}`, { method: 'PATCH', body });
      else await api('/api/fitness/plans', { method: 'POST', body });
      toast(isEdit ? '已保存' : '已添加'); close(); await reload();
    } catch (e) { slot.querySelector('#mErr').textContent = e.message; }
  });
  toPicker(slot.querySelector('#fBase'));
  toPicker(slot.querySelector('#fOnce'));
  slot.querySelector('#fName').focus();
}

function bodyModal(viewEl, rec) {
  const isEdit = !!rec;
  const slot = viewEl.querySelector('#fitModalSlot');
  const half = Math.ceil(BODY_META.length / 2);
  const grid = (arr) => arr.map(([k, lb]) => `<div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">${lb}</label><input class="input bf" data-k="${k}" type="number" step="any" value="${rec && rec[k] != null ? rec[k] : ''}"></div>`).join('');

  slot.innerHTML = `
    <div class="modal-mask" id="bodyModal" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px">
      <div class="card" style="width:100%;max-width:600px;margin:0;max-height:90vh;overflow-y:auto">
        <div class="card-head"><h2>${isEdit ? '编辑身体记录' : '记录身体数据'}</h2><button class="icon-btn" id="mClose"></button></div>
        <div style="display:flex;flex-direction:column;gap:14px">
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">日期</label>
            <input id="fDate" type="text" class="input datepicker" readonly value="${rec ? rec.record_date : (state.fitnessToday || _today())}"></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">${grid(BODY_META.slice(0, half))}</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">${grid(BODY_META.slice(half))}</div>
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">备注（可选）</label>
            <input id="fNote" class="input" maxlength="200" placeholder="如：晨起空腹测量" value="${esc(rec?.note || '')}"></div>
          <div style="font-size:11px;color:var(--text-3)">BMI 与体脂分级自动测算；已填指标保存后进入身体历史，趋势图按填写内容自动生成。</div>
          <div id="mErr" style="color:var(--red);font-size:13px;min-height:18px"></div>
          <div style="display:flex;gap:8px;justify-content:flex-end">
            <button class="btn" id="mCancel">取消</button>
            <button class="btn btn-primary" id="mSave">保存</button>
          </div>
        </div>
      </div>
    </div>`;
  slot.querySelector('#mClose').innerHTML = SVG.close;
  const close = () => { slot.innerHTML = ''; };
  slot.querySelector('#mClose').addEventListener('click', close);
  slot.querySelector('#mCancel').addEventListener('click', close);
  const mask = slot.querySelector('#bodyModal');
  mask.addEventListener('click', (e) => { if (e.target.id === 'bodyModal') close(); });

  slot.querySelector('#mSave').addEventListener('click', async () => {
    const record_date = slot.querySelector('#fDate').value;
    if (!record_date) { slot.querySelector('#mErr').textContent = '请选择日期'; return; }
    const vals = { record_date };
    slot.querySelectorAll('.bf').forEach((i) => { const v = i.value.trim(); if (v !== '') vals[i.dataset.k] = v; });
    vals.note = slot.querySelector('#fNote').value;
    try {
      await api('/api/fitness/body', { method: 'POST', body: vals });
      toast('已保存'); close(); await reload();
    } catch (e) { slot.querySelector('#mErr').textContent = e.message; }
  });
  toPicker(slot.querySelector('#fDate'));
}
