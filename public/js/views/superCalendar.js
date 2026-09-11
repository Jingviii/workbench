'use strict';

// 超级日历：月历 + 事件列表 + 自定义分类（生活模块重设计）
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { today as _today, md, weekday } from '../util/date.js';
import { toast, err } from '../components/toast.js';
import { toPicker } from '../components/datepicker.js';
import { confirmDialog } from '../components/modal.js';

const refresh = () => window.__zj && window.__zj.refreshAll();
const reload = async () => { await load(); refresh(); };

// 视图内状态（纯前端，不落库）
let calMonth = null;        // {y, m}
let calFilter = 'all';      // 分类筛选
let calYear = '';           // 归档年份
let calSel = null;          // 选中日期

export async function load() {
  const r = await api('/api/life-events');
  state.lifeEvents = r.items;
  state.lifeToday = r.today;
  state.lifeCategories = r.categories || [];
  if (!calYear) calYear = String(new Date().getFullYear());
}

// 语义色 → hex
const COLOR_HEX = { red: '#D6336C', orange: '#D97706', green: '#6B8E23', purple: '#8B5CF6', blue: '#3B6EF5', teal: '#0E8A8A', gray: '#8B6F4E' };
const catColor = (name) => {
  const c = (state.lifeCategories || []).find((x) => x.name === name);
  return COLOR_HEX[c && c.color] || COLOR_HEX.gray;
};
const catBadge = (name) => {
  const hex = catColor(name);
  return `<span class="lif-cat-tag" style="background:${hex}1A;color:${hex};border-color:${hex}40"><i></i>${esc(name)}</span>`;
};

const REPEAT_LABEL = { none: '倒计时', daily: '每日', weekday: '工作日', weekend: '周末', weekly: '每周', monthly: '每月', yearly: '每年' };
const REPEAT_OPTIONS = [
  ['none', '倒计时 · 一次性'], ['daily', '每日'], ['weekday', '工作日 · 周一至周五'],
  ['weekend', '周末 · 周六周日'], ['weekly', '每周'], ['monthly', '每月'], ['yearly', '每年'],
];
const p2 = (n) => String(n).padStart(2, '0');

// SVG 图标
const SVG = {
  cal: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>`,
  edit: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>`,
  close: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  chevL: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 6l-6 6 6 6"/></svg>`,
  chevR: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M9 6l6 6-6 6"/></svg>`,
  archive: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5h16v4H4zM5 9h14v10H5z"/><path d="M10 13h4"/></svg>`,
  clock: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>`,
  flame: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3c1 3-1 4.5-1 7a3.5 3.5 0 0 0 7 .5c1.3 1.6 2 3.4 2 5.5A8 8 0 1 1 6 11c.6 1.8 2 3 3 3-1-4 1-7 3-11z"/></svg>`,
};

const injectStyle = () => {
  if (document.getElementById('lif-cal-style')) return;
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
.lif-cal-layout{display:grid;grid-template-columns:7fr 5fr;gap:16px;margin-bottom:16px}
.lif-cal-card{padding-bottom:8px}
.lif-cal-toolbar{display:flex;align-items:center;justify-content:space-between;padding:14px 16px 0;margin-bottom:10px;flex-wrap:wrap;gap:8px}
.lif-cal-month-nav{display:flex;align-items:center;gap:8px}
.lif-cal-month-nav .mn-btn{width:28px;height:28px;border-radius:8px;border:1px solid var(--border);background:var(--card);display:flex;align-items:center;justify-content:center;color:var(--text-2);cursor:pointer}
.lif-cal-month-nav .mn-btn:hover{background:var(--card-hover)}
.lif-cal-ym{font-weight:800;font-size:14.5px;min-width:96px;text-align:center}
.lif-cal-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:3px;padding:0 12px}
.lif-cal-dow{padding:4px 0 8px;text-align:center;font-size:11px;font-weight:800;color:var(--text-3)}
.lif-cal-dow.wk{color:var(--red)}
.lif-cal-cell{min-height:72px;min-width:0;border:1px solid var(--border-hair);border-radius:9px;background:var(--card-2);padding:4px 5px;display:flex;flex-direction:column;gap:2px;cursor:pointer;transition:all .12s}
.lif-cal-cell:hover{border-color:var(--border-strong);background:var(--card-hover)}
.lif-cal-cell.out{background:transparent;border-color:transparent;cursor:default}
.lif-cal-cell.today{border-color:var(--primary);box-shadow:inset 0 0 0 1px var(--primary);background:var(--primary-soft)}
.lif-cal-cell.sel{border-color:var(--primary-dark);box-shadow:inset 0 0 0 2px var(--primary)}
.lif-cal-num{font-size:11.5px;font-weight:800;color:var(--text-2)}
.lif-cal-cell.today .lif-cal-num{color:var(--primary)}
.lif-cal-cell.out .lif-cal-num{color:var(--text-4)}
.lif-cal-dayev{font-size:9.5px;font-weight:700;padding:1px 4px;border-radius:4px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.lif-cal-more{font-size:9px;font-weight:800;color:var(--text-3);line-height:1.2}
.lif-cat-tag{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:800;line-height:1.7;border:1px solid;white-space:nowrap}
.lif-cat-tag i{width:6px;height:6px;border-radius:50%;flex:none;background:currentColor}
.lif-filter-row{display:flex;flex-wrap:wrap;gap:6px}
.lif-filter-chip{padding:5px 12px;border-radius:8px;font-size:12px;font-weight:700;border:1px solid var(--border);background:var(--card);color:var(--text-2);cursor:pointer;transition:all .15s}
.lif-filter-chip:hover{border-color:var(--border-strong)}
.lif-filter-chip.on{background:var(--text);border-color:var(--text);color:var(--card)}
.lif-row{display:flex;align-items:center;gap:12px;padding:12px 14px;border-bottom:1px solid var(--border-hair);transition:background .12s}
.lif-row:last-child{border-bottom:none}
.lif-row:hover{background:var(--card-hover)}
.lif-row .lif-r-main{flex:1;min-width:0}
.lif-row .lif-r-title{display:flex;align-items:center;gap:7px;flex-wrap:wrap;font-weight:700;font-size:13.5px}
.lif-row .lif-r-meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:4px;font-size:12px;color:var(--text-3)}
.lif-row .lif-r-note{margin-top:5px;font-size:12px;color:var(--text-3);line-height:1.5}
.lif-row .lif-r-ops{display:flex;align-items:center;gap:2px;flex:none;opacity:0;transition:opacity .15s}
.lif-row:hover .lif-r-ops{opacity:1}
.lif-cat-bar{width:3px;align-self:stretch;border-radius:3px;flex:none}
.lif-days-num{font-size:15px;font-weight:800;font-variant-numeric:tabular-nums}
.lif-days-num.red{color:var(--red)}.lif-days-num.orange{color:var(--orange)}.lif-days-num.green{color:var(--green)}.lif-days-num.dim{color:var(--text-3)}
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
.lif-archive-body{padding:4px 6px 8px}
@media(max-width:1080px){.lif-cal-layout{grid-template-columns:1fr}}
@media(max-width:860px){.lif-stat-row{grid-template-columns:repeat(2,1fr)}}
`;
  const style = document.createElement('style');
  style.id = 'lif-cal-style';
  style.textContent = css;
  (document.head || document.body).appendChild(style);
};

// 月历事件发生日
function calOccurrences(ev, y, m) {
  const out = [];
  const mode = ev.repeat_mode || 'none';
  const dt = ev.event_date;
  if (mode === 'monthly') {
    const last = new Date(y, m, 0).getDate();
    const day = Math.min(28, last);
    out.push(`${y}-${p2(m)}-${p2(day)}`);
    return out;
  }
  if (mode === 'weekly') {
    for (let d = 1; d <= new Date(y, m, 0).getDate(); d++) {
      if (new Date(y, m - 1, d).getDay() === new Date(dt + 'T00:00:00').getDay()) out.push(`${y}-${p2(m)}-${p2(d)}`);
    }
    return out;
  }
  if (mode === 'yearly') {
    const mm = Number(dt.slice(5, 7)), dd = Number(dt.slice(8, 10));
    if (mm === m) out.push(`${y}-${p2(m)}-${p2(dd)}`);
    return out;
  }
  if (mode === 'daily' || mode === 'weekday' || mode === 'weekend') {
    for (let d = 1; d <= new Date(y, m, 0).getDate(); d++) {
      const dow = new Date(y, m - 1, d).getDay();
      const isWknd = dow === 0 || dow === 6;
      if (mode === 'daily' || (mode === 'weekday' && !isWknd) || (mode === 'weekend' && isWknd)) out.push(`${y}-${p2(m)}-${p2(d)}`);
    }
    return out;
  }
  if (Number(dt.slice(0, 4)) === y && Number(dt.slice(5, 7)) === m) out.push(dt);
  return out;
}

function calMonthGrid(y, m) {
  const first = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  const items = state.lifeEvents || [];
  const byDay = {};
  items.forEach((ev) => calOccurrences(ev, y, m).forEach((dt) => { (byDay[dt] = byDay[dt] || []).push(ev); }));
  let html = '<div class="lif-cal-grid">';
  ['日', '一', '二', '三', '四', '五', '六'].forEach((w, i) => { html += `<div class="lif-cal-dow ${i === 0 || i === 6 ? 'wk' : ''}">${w}</div>`; });
  for (let i = 0; i < first; i++) html += `<div class="lif-cal-cell out"></div>`;
  for (let d = 1; d <= days; d++) {
    const dt = `${y}-${p2(m)}-${p2(d)}`;
    const isToday = dt === (state.lifeToday || _today());
    const isSel = dt === calSel;
    const list = byDay[dt] || [];
    let inner = '';
    list.slice(0, 3).forEach((ev) => { inner += `<span class="lif-cal-dayev" style="background:${catColor(ev.category)}">${esc(ev.title)}</span>`; });
    if (list.length > 3) inner += `<span class="lif-cal-more">+${list.length - 3}</span>`;
    html += `<div class="lif-cal-cell ${isToday ? 'today' : ''} ${isSel ? 'sel' : ''}" data-day="${dt}">
      <div class="lif-cal-num">${d}${isToday ? ' ·今' : ''}</div>${inner}</div>`;
  }
  html += '</div>';
  return html;
}

function yearList() {
  const years = {};
  (state.lifeEvents || []).forEach((e) => {
    const yr = Number((e.event_date || '').slice(0, 4));
    if (!yr) return;
    years[yr] = (years[yr] || 0) + 1;
  });
  const keys = Object.keys(years).map(Number).sort((a, b) => b - a);
  return keys.map((k) => ({ key: String(k), label: String(k), cnt: years[k] }));
}

function statCard(icon, color, num, unit, label, sub) {
  return `<div class="lif-stat-card">
    <div class="lif-stat-ic" style="background:${color}1A;color:${color}">${icon}</div>
    <div><div class="lif-stat-num">${num}${unit ? `<small>${unit}</small>` : ''}</div>
    <div class="lif-stat-label">${esc(label)}</div>${sub ? `<div class="lif-stat-label" style="font-size:10.5px;opacity:.8">${sub}</div>` : ''}</div>
  </div>`;
}

function eventRow(ev, archived) {
  const days = ev.days_left;
  const daysCls = days === 0 ? 'red' : days > 0 && days <= 7 ? 'orange' : days > 0 ? 'green' : 'dim';
  const daysText = days > 0 ? '还有 ' + days + ' 天' : days === 0 ? '今天' : '已过 ' + Math.abs(days) + ' 天';
  const dateStr = ev.repeat_mode === 'none' ? `${ev.event_date} · ${weekday(ev.event_date)}` : `下次 ${md(ev.next_date)} · ${weekday(ev.next_date)}`;
  return `<div class="lif-row ${archived ? 'lif-archive-row' : ''}">
    <div class="lif-cat-bar" style="background:${catColor(ev.category)}"></div>
    <div class="lif-r-main">
      <div class="lif-r-title">${esc(ev.title)}${catBadge(ev.category)}<span class="badge gray">${REPEAT_LABEL[ev.repeat_mode] || '倒计时'}</span>${archived ? '<span class="lif-archive-tag">已归档</span>' : ''}</div>
      <div class="lif-r-meta">${esc(dateStr)}</div>
      ${ev.note ? `<div class="lif-r-note">${esc(ev.note)}</div>` : ''}
    </div>
    <div class="lif-days-num ${daysCls}">${daysText}</div>
    <div class="lif-r-ops"><button class="icon-btn" data-edit="${ev.id}" title="编辑">${SVG.edit}</button><button class="icon-btn icon-del" data-del="${ev.id}" title="删除">${SVG.trash}</button></div>
  </div>`;
}

export function render(viewEl) {
  injectStyle();
  const items = state.lifeEvents || [];
  const todayStr = state.lifeToday || _today();
  const now = new Date();
  const y = calMonth ? calMonth.y : now.getFullYear();
  const m = calMonth ? calMonth.m : now.getMonth() + 1;

  const filterFn = (e) => calFilter === 'all' || e.category === calFilter;
  const upcoming = items.filter((e) => e.days_left !== null && e.days_left >= 0).sort((a, b) => a.days_left - b.days_left);
  const upList = upcoming.filter(filterFn);
  const cats = state.lifeCategories || [];
  const years = yearList();
  if (!years.find((x) => x.key === calYear)) calYear = years[0] ? years[0].key : String(now.getFullYear());
  const yearItems = items.filter((e) => (e.event_date || '').slice(0, 4) === calYear).filter(filterFn);
  const isArchivedYear = calYear !== String(now.getFullYear());

  const totalCnt = items.length;
  const up30 = items.filter((e) => e.days_left !== null && e.days_left >= 0 && e.days_left <= 30).length;
  const todayCnt = items.filter((e) => e.days_left === 0).length;
  const archCnt = items.filter((e) => Number((e.event_date || '').slice(0, 4)) < now.getFullYear()).length;

  const selEvs = calSel ? items.filter((e) => calOccurrences(e, y, m).includes(calSel)) : [];

  viewEl.innerHTML = `
    <div class="lif-page-head">
      <div class="lif-page-ic">${SVG.cal}</div>
      <div><div class="lif-page-tit">超级日历</div><div class="lif-page-desc">纪念日 · 倒数日 · 周期性提醒，月历 + 列表双视图</div></div>
      <div class="lif-page-actions"><button class="btn btn-primary" data-add>${SVG.plus}添加事件</button></div>
    </div>
    <div class="lif-stat-row">
      ${statCard(SVG.cal, '#D6336C', totalCnt, '', '事件总数', '含历史年份')}
      ${statCard(SVG.clock, '#D97706', up30, '', '未来 30 天', upList.length ? `最近：${upList[0].title} ${upList[0].days_left} 天` : '近期无安排')}
      ${statCard(SVG.flame, '#C92A2A', todayCnt, '', '今日到期', todayCnt ? '今天有安排' : '今天暂无')}
      ${statCard(SVG.archive, '#8B6F4E', archCnt, '', '已归档事件', '按年份折叠查看')}
    </div>
    <div class="lif-cal-layout">
      <div class="card lif-cal-card">
        <div class="lif-cal-toolbar">
          <div class="lif-filter-row">
            <button class="lif-filter-chip ${calFilter === 'all' ? 'on' : ''}" data-filter="all">全部</button>
            ${cats.map((c) => `<button class="lif-filter-chip ${calFilter === c.name ? 'on' : ''}" data-filter="${esc(c.name)}" style="${calFilter === c.name ? '' : `border-color:${catColor(c.name)}44;color:${catColor(c.name)}`}">${esc(c.name)}</button>`).join('')}
          </div>
          <div class="lif-cal-month-nav">
            <button class="mn-btn" data-prev>${SVG.chevL}</button>
            <span class="lif-cal-ym">${y} 年 ${m} 月</span>
            <button class="mn-btn" data-next>${SVG.chevR}</button>
          </div>
        </div>
        ${calMonthGrid(y, m)}
        <div style="padding:10px 14px 8px;font-size:11px;color:var(--text-3);display:flex;gap:12px;flex-wrap:wrap;align-items:center">
          <span>图例：</span>${cats.map((c) => `<span style="display:inline-flex;align-items:center;gap:4px"><span style="width:8px;height:8px;border-radius:50%;background:${catColor(c.name)};display:inline-block"></span>${esc(c.name)}</span>`).join('')}
          <span style="margin-left:auto">点击日期查看当天事件</span>
        </div>
      </div>
      <div>
        <div class="card">
          <div class="card-head"><h3>即将到来</h3><div style="margin-left:auto;font-size:12px;color:var(--text-3)">${upList.length} 条</div></div>
          <div class="card-body">${upList.length ? upList.map((e) => eventRow(e, false)).join('') : '<div class="lif-empty"><b>该筛选下暂无即将到来事件</b>点日历任意日期查看当天安排</div>'}</div>
        </div>
        ${calSel ? `
        <div class="card" style="margin-top:12px">
          <div class="card-head"><h3>${calSel.replace('-', '年').replace('-', '月')}日</h3>
            <div style="margin-left:auto"><button class="icon-btn" data-clear-sel title="关闭">${SVG.close}</button></div></div>
          <div class="card-body">
            ${selEvs.length ? selEvs.map((e) => `<div class="lif-row"><div class="lif-cat-bar" style="background:${catColor(e.category)}"></div><div class="lif-r-main"><div class="lif-r-title">${esc(e.title)}${catBadge(e.category)}</div><div class="lif-r-meta">${REPEAT_LABEL[e.repeat_mode] || '倒计时'}${e.note ? ' · ' + esc(e.note) : ''}</div></div></div>`).join('')
            : '<div class="lif-empty" style="padding:16px"><b>当天没有安排</b>选个有彩色标记的日子看看</div>'}
          </div>
        </div>` : ''}
      </div>
    </div>
    <div class="card" style="overflow:hidden">
      <div class="lif-archive-head">
        <span class="lif-archive-tag" style="padding:6px 10px">${SVG.archive}</span>
        <div><h3>全部事件 · 按年份归档</h3><span class="lif-ah-sub">历史事件按年折叠，默认查看当年</span></div>
        <div style="margin-left:auto"><div class="lif-yr-tabs">${years.map((yr) => `<button class="lif-yr-tab ${calYear === yr.key ? 'on' : ''}" data-yr="${yr.key}">${yr.label}<span class="lif-cnt">${yr.cnt}</span></button>`).join('')}</div></div>
      </div>
      <div class="lif-archive-body">
        ${yearItems.length ? yearItems.map((e) => eventRow(e, isArchivedYear)).join('') : '<div class="lif-empty" style="margin:8px 10px"><b>该分类下暂无事件</b></div>'}
      </div>
    </div>
    <div id="calModalSlot"></div>
  `;
  bind(viewEl);
}

function bind(viewEl) {
  viewEl.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { calFilter = b.dataset.filter; render(viewEl); }));
  const prev = viewEl.querySelector('[data-prev]'), next = viewEl.querySelector('[data-next]');
  const curY = calMonth ? calMonth.y : new Date().getFullYear();
  const curM = calMonth ? calMonth.m : new Date().getMonth() + 1;
  if (prev) prev.addEventListener('click', () => { let mm = curM - 1, yy = curY; if (mm < 1) { mm = 12; yy--; } calMonth = { y: yy, m: mm }; calSel = null; render(viewEl); });
  if (next) next.addEventListener('click', () => { let mm = curM + 1, yy = curY; if (mm > 12) { mm = 1; yy++; } calMonth = { y: yy, m: mm }; calSel = null; render(viewEl); });
  viewEl.querySelectorAll('.lif-cal-cell[data-day]').forEach((c) => c.addEventListener('click', () => { calSel = calSel === c.dataset.day ? null : c.dataset.day; render(viewEl); }));
  const clearSel = viewEl.querySelector('[data-clear-sel]'); if (clearSel) clearSel.addEventListener('click', () => { calSel = null; render(viewEl); });
  viewEl.querySelectorAll('[data-yr]').forEach((b) => b.addEventListener('click', () => { calYear = b.dataset.yr; render(viewEl); }));
  const addBtn = viewEl.querySelector('[data-add]'); if (addBtn) addBtn.addEventListener('click', () => openModal(viewEl, null));
  viewEl.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { const ev = (state.lifeEvents || []).find((x) => x.id === Number(b.dataset.edit)); if (ev) openModal(viewEl, ev); }));
  viewEl.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const ev = (state.lifeEvents || []).find((x) => x.id === Number(b.dataset.del)); if (!ev) return;
    if (!await confirmDialog({ title: '确认删除？', message: `将删除事件「${ev.title}」，删除后不可恢复。`, okText: '删除' })) return;
    try { await api(`/api/life-events/${ev.id}`, { method: 'DELETE' }); toast('已删除'); await reload(); } catch (e) { err(e.message); }
  }));
}

function openModal(viewEl, ev = null) {
  const isEdit = !!ev;
  const slot = viewEl.querySelector('#calModalSlot');
  const cats = state.lifeCategories || [];
  const data = ev || { title: '', event_date: state.lifeToday || _today(), category: (cats[0] && cats[0].name) || '', repeat_mode: 'none', note: '' };
  const catOptions = cats.map((c) => `<option value="${esc(c.name)}" ${data.category === c.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const repeatHtml = REPEAT_OPTIONS.map(([v, label]) => `<option value="${v}" ${(ev ? ev.repeat_mode : 'none') === v ? 'selected' : ''}>${label}</option>`).join('');

  slot.innerHTML = `
    <div class="modal-mask" id="calModal" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px">
      <div class="card" style="width:100%;max-width:480px;margin:0;max-height:90vh;overflow-y:auto">
        <div class="card-head"><h2>${isEdit ? '编辑事件' : '添加事件'}</h2><button class="icon-btn" id="mClose"></button></div>
        <div style="display:flex;flex-direction:column;gap:14px">
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">事件名称</label>
            <input id="fTitle" class="input" placeholder="如：妈妈的生日、一级建造师考试" maxlength="60" value="${esc(data.title)}"></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">日期</label>
              <input id="fDate" type="text" class="input datepicker" readonly value="${esc(data.event_date)}"></div>
            <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">重复方式</label>
              <select id="fMode" class="input">${repeatHtml}</select></div>
          </div>
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">分类</label>
            <select id="fCat" class="input">${catOptions}<option value="__custom">＋ 新建分类…</option></select></div>
          <div id="newCatWrap" class="hidden"><label style="display:block;font-size:12px;color:var(--text-2);margin:4px 0 5px;font-weight:600">新分类名称</label>
            <input id="fNewCat" class="input" placeholder="输入新分类名" maxlength="20"></div>
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">备注（可选）</label>
            <textarea id="fNote" class="input" maxlength="200" style="min-height:60px">${esc(data.note || '')}</textarea></div>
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
  const mask = slot.querySelector('#calModal');
  mask.addEventListener('click', (e) => { if (e.target.id === 'calModal') close(); });
  const catSel = slot.querySelector('#fCat');
  const newCatWrap = slot.querySelector('#newCatWrap');
  const toggle = () => newCatWrap.classList.toggle('hidden', catSel.value !== '__custom');
  catSel.addEventListener('change', toggle); toggle();
  slot.querySelector('#mSave').addEventListener('click', async () => {
    let category = catSel.value;
    if (category === '__custom') {
      const name = slot.querySelector('#fNewCat').value.trim();
      if (!name) { slot.querySelector('#mErr').textContent = '请填写新分类名称'; return; }
      try { const c = await api('/api/life-categories', { method: 'POST', body: { name } }); category = c.name; }
      catch (e) { if (!/已存在/.test(e.message)) { slot.querySelector('#mErr').textContent = e.message; return; } category = name; }
    }
    const body = { title: slot.querySelector('#fTitle').value, event_date: slot.querySelector('#fDate').value, category, repeat_mode: slot.querySelector('#fMode').value, note: slot.querySelector('#fNote').value };
    slot.querySelector('#mErr').textContent = '';
    try {
      if (isEdit) await api(`/api/life-events/${ev.id}`, { method: 'PATCH', body });
      else await api('/api/life-events', { method: 'POST', body });
      toast(isEdit ? '已保存' : '已添加'); close(); await reload();
    } catch (e) { slot.querySelector('#mErr').textContent = e.message; }
  });
  toPicker(slot.querySelector('#fDate'));
  slot.querySelector('#fTitle').focus();
}
