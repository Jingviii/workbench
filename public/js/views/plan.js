'use strict';

// 日程计划（原"今日计划"重做）：按 today-planner 设计，对接 todos 真实数据
// 三区：今日计划（时间轴）+ 未来日程（30 天卡片 + 更远折叠）+ 往期日程（搜索 + 按年/月归档）

import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { addDays, today as _today, weekday } from '../util/date.js';
import { toast, err } from '../components/toast.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { toPicker } from '../components/datepicker.js';
import { icon } from '../icons.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const SLOTS = ['全天', '上午', '下午', '晚上', '指定时间'];
const BUILTIN_TYPES = [
  { key: 'all', label: '全部' },
  { key: 'work', label: '工作' },
  { key: 'life', label: '生活' },
];
const TYPE_LABEL_MAP = { work: '工作', life: '生活' };

// 供其他模块复用：时间段选项 + 类型选项（含自定义）
export function getTimeSlots() { return SLOTS; }
export function getTodoTypeOptions() {
  return BUILTIN_TYPES.filter((t) => t.key !== 'all').concat(customTypes());
}

/* ---------- 视图局部状态（不进全局 state） ---------- */
const view = {
  search: '',
  type: 'all',
  expanded: {},          // 月份展开 {monthKey: true}
  yearExpanded: {},      // 年份展开 {year: true}
  futureExpanded: {},    // 更远日程月份展开
  viewDate: null,        // 今日面板查看的日期
};

// 运行规则缓存（顺延按钮是否显示等）
let flowRules = { defer_enabled: true };

// 获取运行规则（供首页和日程页调用）
export async function loadFlowRules() {
  try {
    const r = await api('/api/settings/rules');
    if (r.items) flowRules = r.items;
  } catch { /* 拉取失败保持默认 */ }
}

/* ---------- 样式注入（仅注入一次） ---------- */
// 页面样式已抽到 public/css/pages.css（第 4 批），不再由 JS 注入 <style>
// 好处：样式可被浏览器正常缓存、抽离时序不再影响优先级、也不会跨页互相覆盖。

/* ---------- 数据加载 ---------- */
export async function load() {
  const all = await api('/api/todos?mode=all');
  const ct = await api('/api/todos/custom-types');
  state.todos = { items: all.items || [], customTypes: ct.items || [] };
  state.today = _today();
  await loadFlowRules();
  // 首页日历跳转时会设置 state.planDate，优先采用
  if (state.planDate) { view.viewDate = state.planDate; state.planDate = null; }
  else if (!view.viewDate) view.viewDate = state.today;
}

async function reload() { await load(); refresh(); }

/* ---------- 数据分区 ---------- */
function allItems() { return state.todos && state.todos.items ? state.todos.items : []; }
function customTypes() { return state.todos && state.todos.customTypes ? state.todos.customTypes : []; }
function typeLabel(t) {
  if (TYPE_LABEL_MAP[t]) return TYPE_LABEL_MAP[t];
  const c = customTypes().find((x) => x.key === t);
  return c ? c.label : t;
}
function typeTagClass(t) {
  if (t === 'work') return 'tag-work';
  if (t === 'life') return 'tag-life';
  return 'tag-cust';
}
function todayItems() { return allItems().filter((x) => x.plan_date === state.today); }
function futureItems() { return allItems().filter((x) => x.plan_date > state.today); }
function pastItems() { return allItems().filter((x) => x.plan_date < state.today); }
function itemsOfDate(ds) { return allItems().filter((x) => x.plan_date === ds); }

/* ---------- 工具 ---------- */
function monthKey(s) { return s.slice(0, 7); }
function monthLabel(k) { const p = k.split('-'); return `${p[0]}年${Number(p[1])}月`; }
function sortTime(t) {
  if (t === '全天') return 0;
  if (t === '上午') return 540;
  if (t === '下午') return 840;
  if (t === '晚上') return 1200;
  const p = String(t || '').split(':');
  return ((+p[0]) || 0) * 60 + ((+p[1]) || 0);
}
function asc(a, b) { return sortTime(a.time) - sortTime(b.time); }
function byDayDesc(a, b) { if (a.plan_date !== b.plan_date) return a.plan_date < b.plan_date ? 1 : -1; return sortTime(a.time) - sortTime(b.time); }
/** 时间显示：主显示仍是开始时间，设了结束时间时在下面补一行小字（不占用原时间列宽度） */
export function timeRangeHtml(x) {
  const start = esc((x && x.time) || '');
  return x && x.end_time ? `${start}<span class="tr-end">-${esc(x.end_time)}</span>` : start;
}
function groupOf(t) {
  if (t === '全天') return 'all';
  if (t === '上午') return 'am';
  if (t === '下午') return 'pm';
  if (t === '晚上') return 'ev';
  const h = +String(t || '').slice(0, 2);
  return h < 12 ? 'am' : h < 18 ? 'pm' : 'ev';
}
function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function hl(text, q) { const e = esc(text); if (!q) return e; try { return e.replace(new RegExp('(' + escRe(esc(q)) + ')', 'gi'), '<mark>$1</mark>'); } catch { return e; } }
function slotOf(time) { return SLOTS.includes(time) ? time : '指定时间'; }

/* ---------- 渲染主入口 ---------- */
export function render(viewEl) {
  const today = state.today;
  const td = todayItems();
  const dt = new Date(today);
  const m = dt.getMonth() + 1, d = dt.getDate(), wn = WEEK[dt.getDay()];

  viewEl.innerHTML = `
  <div class="sch-view">
  <div class="lif-page-head">
    <div class="lif-page-ic">${icon('cal', { size: 22 })}</div>
    <div>
      <div class="lif-page-tit">日程计划</div>
      <div class="lif-page-desc">${m}月${d}日 ${wn} · 今日共 <b id="sch-metaCount">${td.length}</b> 项安排</div>
    </div>
    <div class="lif-page-actions">
      <button class="btn btn-primary btn-sm" id="sch-btnNew">${icon('plus', { size: 15, stroke: 2 })}新建日程</button>
    </div>
  </div>

    <section class="panel" id="sch-todayPanel">
      <div class="panel-head">
        <h2 id="sch-t-title">今日计划</h2>
        <span class="panel-meta" id="sch-todayMeta2"></span>
        <input type="text" id="sch-jumpDate" class="jump-date" readonly aria-label="跳转到日期" title="跳转到日期">
        <button type="button" class="back-today" id="sch-backToday" ${view.viewDate === today ? 'hidden' : ''}>${icon('arrowLeft', { stroke: 2.2 })}回到今天</button>
      </div>
      <div class="today-body">
        <div class="tl-body" id="sch-todayList"></div>
        <aside class="today-side" id="sch-todaySide"></aside>
      </div>
      <div class="today-week hidden" id="sch-todayWeek"></div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>未来日程</h2>
        <span class="panel-meta" id="sch-futureMeta"></span>
      </div>
      <div id="sch-futureList"></div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>往期日程</h2>
        <span class="panel-meta">渐进回顾 · 最近 → 按月归档</span>
      </div>
      <div class="past-tools">
        <div class="search-box">${icon('search', { stroke: 2 })}<input id="sch-searchInput" type="text" placeholder="搜索历史日程，如「评审」「取快递」…" autocomplete="off" value="${esc(view.search)}"></div>
        <div class="chips" id="sch-typeChips"></div>
      </div>
      <div class="past-list" id="sch-pastList"></div>
    </section>
  </div>`;

  renderToday();
  renderFuture();
  renderChips();
  renderPast();
  bindEvents(viewEl);
}

/* ---------- 今日计划渲染 ---------- */
// 渲染今日计划的主体内容（时间轴 + 侧边栏），可被 plan 页和首页复用
function renderTodayContent(vd) {
  const items = itemsOfDate(vd).sort(asc);
  const list = document.getElementById('sch-todayList');
  if (!list) return;
  const groups = { all: [], am: [], pm: [], ev: [] };
  items.forEach((x) => groups[groupOf(x.time)].push(x));
  let html = '';
  if (groups.all.length) html += '<div class="tl-group-head">全天</div>' + groups.all.map((x) => itemCard(x, true)).join('');
  if (groups.am.length) html += '<div class="tl-group-head">上午</div>' + groups.am.map((x) => itemCard(x, true)).join('');
  if (groups.pm.length) html += '<div class="tl-group-head">下午</div>' + groups.pm.map((x) => itemCard(x, true)).join('');
  if (groups.ev.length) html += '<div class="tl-group-head">晚上</div>' + groups.ev.map((x) => itemCard(x, true)).join('');
  if (!items.length) {
    html += '<div class="tl-group-head">全天</div><div class="tl-row"><span class="tl-time"></span><span class="tl-dot" aria-hidden="true"></span><div class="tl-card tl-empty-card"><div class="tl-info"><div class="tl-title">摸鱼的一天~</div><div class="tl-sub">可点击右上角「新建日程」添加</div></div></div></div>';
  }
  list.innerHTML = html;

  const vdone = items.filter((x) => x.done).length;
  renderTodaySide(vdone, items, vd);
  return { items, vdone };
}

function renderToday() {
  const vd = view.viewDate;
  const { items, vdone } = renderTodayContent(vd) || { items: [], vdone: 0 };
  const isToday = vd === state.today;
  const tTitle = document.getElementById('sch-t-title');
  if (tTitle) tTitle.textContent = isToday ? '今日计划' : `今日计划 · ${Number(vd.slice(5, 7))}月${Number(vd.slice(8, 10))}日`;
  const meta2 = document.getElementById('sch-todayMeta2');
  if (meta2) meta2.textContent = `${vdone} 项已完成 · 剩 ${items.length - vdone} 项`;
  const bt = document.getElementById('sch-backToday');
  if (bt) bt.hidden = isToday;
  const jd = document.getElementById('sch-jumpDate');
  if (jd && jd.value !== vd) jd.value = vd;

  // 顶部统计保持「今天」口径
  const td = todayItems();
  const mc = document.getElementById('sch-metaCount'); if (mc) mc.textContent = td.length;
}

/**
 * 今日计划模块：可被首页等其他视图复用。
 * 将今日计划的时间轴 + 侧边栏渲染进 containerEl，并绑定日程操作事件。
 */
export function renderTodayModule(containerEl) {
  containerEl.innerHTML = `
    <div class="today-body">
      <div class="tl-body" id="sch-todayList"></div>
      <aside class="today-side" id="sch-todaySide"></aside>
    </div>
    <div class="today-week hidden" id="sch-todayWeek"></div>`;
  renderTodayContent(state.today);
  bindTodayEvents(containerEl);
}

function itemCard(x, interactive) {
  const doneCls = x.done ? 'done' : '';
  let check, actions = '';
  if (interactive) {
    check = `<button class="tl-check" data-sch-check="${x.id}" aria-label="标记完成">${icon('check', { stroke: 3.2 })}</button>`;
    actions = `<span class="tl-actions">
      <button class="tl-act edit-btn" data-sch-edit="${x.id}" title="编辑该日程" aria-label="编辑该日程">${icon('edit', { stroke: 2 })}</button>
      ${flowRules.defer_enabled ? `<button class="tl-act mv-btn" data-sch-mvtomorrow="${x.id}" title="顺延" aria-label="顺延">${icon('clock', { stroke: 2 })}</button>` : ''}
      <button class="tl-act del-btn" data-sch-deltoday="${x.id}" title="删除该日程" aria-label="删除该日程">${icon('trash', { stroke: 2 })}</button>
    </span>`;
  } else {
    check = `<span class="item-status${x.done ? '' : ' undone'}">${x.done ? '已完成' : '未完成'}</span>`;
  }
  const place = x.place ? `<span class="tl-place">${icon('pin', { stroke: 2 })}${esc(x.place)}</span>` : '';
  return `<div class="tl-row ${doneCls}">
    <span class="tl-time num">${timeRangeHtml(x)}</span>
    <span class="tl-dot" aria-hidden="true"></span>
    <div class="tl-card">${check}
      <div class="tl-info">
        <div class="tl-title">${esc(x.title)}</div>
        <div class="tl-sub"><span class="tag ${typeTagClass(x.type)}">${esc(typeLabel(x.type))}</span>${place}</div>
      </div>${actions}
    </div>
  </div>`;
}

function renderTodaySide(done, items, vd) {
  const side = document.getElementById('sch-todaySide');
  if (!side) return;
  const isToday = vd === state.today;
  let html = '';
  if (!items.length) {
    html += `<div class="side-card"><h3>${isToday ? '今日安排' : '当日安排'}</h3><div class="empty-state" style="padding:12px 0">这一天暂无安排<br>可点击右上角「新建日程」添加</div></div>`;
  } else {
    const next = items.filter((x) => !x.done).sort((a, b) => sortTime(a.time) - sortTime(b.time))[0];
    const undoneMinutes = items.filter((x) => !x.done).length * 45;
    const h = Math.floor(undoneMinutes / 60), m = undoneMinutes % 60;
    // 右栏只留一张进度卡；「下一项」合并到卡底，不再单独占一张卡
    const nextHtml = next
      ? `<div class="side-next"><span class="sn-tag">下一项</span><span class="n-time num">${timeRangeHtml(next)}</span><span class="n-title">${esc(next.title)}</span>${next.place ? `<span class="n-sub">${esc(next.place)}</span>` : ''}</div>`
      : `<div class="side-next is-done"><span class="sn-tag">下一项</span><span>当天安排已全部完成</span></div>`;
    html += `<div class="side-card side-card-progress"><h3>${isToday ? '今日进度' : '当日进度'}</h3><div class="side-ring">
      <div class="ring"><svg width="64" height="64" viewBox="0 0 64 64"><circle class="ring-bg" cx="32" cy="32" r="26"/><circle class="ring-fg" cx="32" cy="32" r="26" stroke-dasharray="163.4" stroke-dashoffset="${163.4 * (1 - done / items.length)}"/></svg><b class="num">${Math.round(done / items.length * 100)}%</b></div>
      <div class="ring-num"><b class="num">${done} / ${items.length}</b>已完成<br>预计剩余 ${h} 小时 ${m} 分</div>
    </div>${nextHtml}</div>`;
  }
  let weekHtml = '';
  if (isToday) {
    // 本周概览：从右栏移到今日计划底部，做横向一条
    const t = new Date(state.today);
    const dow = t.getDay();
    const diffToMon = dow === 0 ? 6 : dow - 1;
    const monday = addDays(state.today, -diffToMon);
    const sunday = addDays(monday, 6);
    let weekAll = 0, weekDone = 0;
    allItems().forEach((x) => {
      if (x.plan_date >= monday && x.plan_date <= sunday) { weekAll++; if (x.done) weekDone++; }
    });
    const wpct = weekAll ? Math.round(weekDone / weekAll * 100) : 0;
    const ml = `${Number(monday.slice(5, 7))}.${monday.slice(8)}`, sl = `${Number(sunday.slice(5, 7))}.${sunday.slice(8)}`;
    weekHtml = `<div class="today-week-card">
      <div class="tw-head"><h3>本周概览（${ml} – ${sl}）</h3><span class="tw-pct">完成 ${wpct}%</span></div>
      <div class="tw-stats"><span>已完成 <b class="num">${weekDone} 项</b></span><span>本周共安排 <b class="num">${weekAll} 项</b></span></div>
      <div class="ws-bar"><i style="width:${wpct}%"></i></div>
    </div>`;
    if (flowRules.defer_enabled) {
      html += `<button type="button" class="defer-all" data-sch-deferall>${icon('arrowRight', { stroke: 2.2 })}一键顺延全部计划到明天</button>`;
    }
  } else {
    html += `<div class="side-card back-tip">${icon('arrowLeft', { stroke: 2.2 })}正在查看 ${Number(vd.slice(5, 7))}月${Number(vd.slice(8, 10))}日 · 点击「回到今天」返回</div>`;
  }
  side.innerHTML = html;
  const weekEl = document.getElementById('sch-todayWeek');
  if (weekEl) {
    weekEl.innerHTML = weekHtml;
    weekEl.classList.toggle('hidden', !weekHtml);
  }
}

/* ---------- 未来日程渲染 ---------- */
function renderFuture() {
  const el = document.getElementById('sch-futureList');
  if (!el) return;
  const future = futureItems();
  let html = '';
  const end = addDays(state.today, 30);

  if (!future.length) {
    const fm = document.getElementById('sch-futureMeta');
    if (fm) fm.textContent = '暂无未来日程';
    html += '<div class="future-all"><div class="empty-state" style="padding:20px"><b>暂无未来日程</b>点击右上角「新建日程」安排第一项</div></div>';
    el.innerHTML = html;
    return;
  }

  let strip = '';
  for (let i = 1; i <= 30; i++) {
    const d = addDays(state.today, i);
    const items = future.filter((x) => x.plan_date === d).sort(asc);
    strip += `<div class="fday${i === 1 ? ' tomorrow' : ''}${view.viewDate === d ? ' viewing' : ''}" data-sch-goto="${d}">
      <div class="fday-head"><span class="fday-week">${weekday(d)}</span><span class="fday-date num">${Number(d.slice(8, 10))}</span>${i === 1 ? '<span class="fday-flag">明天</span>' : ''}</div>
      <div class="fday-items">${items.length ? items.map((x) => `<div class="fitem"><span class="ft-time num">${timeRangeHtml(x)}</span><span class="ft-title">${esc(x.title)}</span>
        <button type="button" class="f-mv edit-f" data-sch-edit="${x.id}" title="编辑该日程" aria-label="编辑该日程">${icon('edit', { stroke: 2 })}</button>
        <button type="button" class="f-mv mv-today" data-sch-mvtoday="${x.id}" title="移到今日" aria-label="移到今日">${icon('arrowRight', { stroke: 2.2 })}</button>
        <button type="button" class="f-mv del-f" data-sch-delfuture="${x.id}" title="删除该日程" aria-label="删除该日程">${icon('trash', { stroke: 2 })}</button></div>`).join('') : '<div class="fday-empty">无安排</div>'}</div>
    </div>`;
  }
  html += `<div class="future-strip">${strip}</div>`;

  // 更远日程
  const beyond = {}, bKeys = [];
  future.forEach((x) => {
    if (x.plan_date <= end) return;
    const k = monthKey(x.plan_date);
    if (!beyond[k]) { beyond[k] = { key: k, label: monthLabel(k), items: [] }; bKeys.push(k); }
    beyond[k].items.push(x);
  });
  bKeys.sort((a, b) => a > b ? 1 : -1);
  const beyondTotal = bKeys.reduce((s, k) => s + beyond[k].items.length, 0);
  html += `<div class="future-beyond"><h3>更远日程（第 31 天起）· <span class="cnt">${beyondTotal} 条</span></h3>`;
  if (bKeys.length) {
    html += bKeys.map((k) => {
      const g = beyond[k];
      const open = view.futureExpanded[k] === true;
      const days = {}, dorder = [];
      g.items.forEach((x) => { if (!days[x.plan_date]) { days[x.plan_date] = []; dorder.push(x.plan_date); } days[x.plan_date].push(x); });
      dorder.sort((a, b) => a > b ? 1 : -1);
      return `<div class="arch-block${open ? ' open' : ''}">
        <button class="arch-head" data-sch-fmonth="${k}" aria-expanded="${open}">
          <span class="arch-month">${g.label}</span>
          <span class="arch-count">${dorder.length} 天 · ${g.items.length} 条</span>
          <span class="arch-rate" style="max-width:150px"><span class="ar-pct" style="color:var(--lake)">${Number(dorder[0].slice(5, 7))}月${Number(dorder[0].slice(8, 10))}日起</span></span>
          <svg class="arch-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
        </button>
        ${open ? `<div class="arch-body"><div class="arch-body-inner">${dorder.map((d) => dayBlockHtml(d, days[d], null, false, true)).join('')}</div></div>` : '<div class="arch-body"></div>'}
      </div>`;
    }).join('');
  } else {
    html += '<div class="empty-state" style="padding:16px">30 天之外暂无安排</div>';
  }
  html += '</div>';

  const fm = document.getElementById('sch-futureMeta');
  if (fm) fm.textContent = `未来 30 天速览 · 全部未来日程共 ${future.length} 条 · 至 ${Number(end.slice(5, 7))}月${Number(end.slice(8, 10))}日`;
  el.innerHTML = html;
}

/* ---------- 往期日程渲染 ---------- */
function matchType(x) { return view.type === 'all' || x.type === view.type; }

function rowHtml(x, q, recheck, actions) {
  let st;
  if (actions) {
    st = `<span class="st-group">
      <button class="st-btn mv-today" data-sch-mvtoday="${x.id}" aria-label="移到今日">${icon('arrowRight', { stroke: 2.2 })}移到今日</button>
      <button class="st-edit del-f" data-sch-delfuture="${x.id}" title="删除该日程" aria-label="删除该日程">${icon('trash', { stroke: 2 })}</button>
    </span>`;
  } else if (recheck) {
    st = `<span class="st-group">
      <button class="st-btn${x.done ? ' is-done' : ''}" data-sch-stbtn="${x.id}" aria-label="${x.done ? '取消完成' : '补记完成'}">${x.done ? icon('check', { stroke: 3.2 }) + '已完成' : '补记完成'}</button>
      <button class="st-edit del-f" data-sch-delfuture="${x.id}" title="删除该日程" aria-label="删除该日程">${icon('trash', { stroke: 2 })}</button>
    </span>`;
  } else {
    st = `<span class="st-group">
      <span class="item-status${x.done ? '' : ' undone'}">${x.done ? '已完成' : '未完成'}</span>
      <button class="st-edit del-f" data-sch-delfuture="${x.id}" title="删除该日程" aria-label="删除该日程">${icon('trash', { stroke: 2 })}</button>
    </span>`;
  }
  const editBtn = `<button class="st-edit" data-sch-edit="${x.id}" title="编辑该日程" aria-label="编辑该日程">${icon('edit', { stroke: 2 })}</button>`;
  return `<div class="item-row">
    <span class="item-time num">${timeRangeHtml(x)}</span>
    <span class="tag ${typeTagClass(x.type)}">${esc(typeLabel(x.type))}</span>
    <span class="item-title">${hl(x.title, q)}</span>
    <span class="item-place">${esc(x.place || '')}</span>
    ${st}${editBtn}
  </div>`;
}

function dayBlockHtml(day, items, q, recheck, actions) {
  return `<div class="day-block"><div class="day-head">
    <span class="d-date num">${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日</span>
    <span class="d-week">${weekday(day)}</span>
    <span class="d-count">${items.length} 条</span>
  </div>${items.map((x) => rowHtml(x, q, recheck, actions)).join('')}</div>`;
}

function recentDays() {
  const out = [];
  const cut = addDays(state.today, -30);
  for (let d = addDays(state.today, -1); d >= cut; d = addDays(d, -1)) {
    const items = pastItems().filter((x) => x.plan_date === d);
    if (items.length) out.push({ date: d, items });
  }
  return out;
}

function archiveYears() {
  const cut = addDays(state.today, -30);
  const ymap = {}, yorder = [];
  pastItems().forEach((x) => {
    if (x.plan_date >= cut) return;
    const yk = x.plan_date.slice(0, 4);
    if (!ymap[yk]) { ymap[yk] = { year: yk, label: yk + '年', months: {}, morder: [] }; yorder.push(yk); }
    const mk = monthKey(x.plan_date);
    if (!ymap[yk].months[mk]) { ymap[yk].months[mk] = { key: mk, label: monthLabel(mk), items: [] }; ymap[yk].morder.push(mk); }
    ymap[yk].months[mk].items.push(x);
  });
  yorder.sort((a, b) => a > b ? -1 : 1);
  return yorder.map((yk) => {
    const g = ymap[yk];
    g.morder.sort((a, b) => a > b ? -1 : 1);
    return { year: yk, label: g.label, months: g.morder.map((mk) => g.months[mk]) };
  });
}

function renderPast() {
  const el = document.getElementById('sch-pastList');
  if (!el) return;
  const q = view.search.trim();

  if (q) {
    const re = new RegExp(escRe(esc(q)), 'i');
    const hits = pastItems().filter((x) => matchType(x) && (re.test(x.title) || re.test(x.place || '') || re.test(typeLabel(x.type))));
    if (!hits.length) { el.innerHTML = '<div class="empty-state"><b>没有找到匹配的历史日程</b>换个关键词或筛选试试</div>'; return; }
    hits.sort(byDayDesc);
    const byMonth = {}, order = [];
    hits.forEach((x) => { const k = monthKey(x.plan_date); if (!byMonth[k]) { byMonth[k] = { key: k, label: monthLabel(k), items: [] }; order.push(k); } byMonth[k].items.push(x); });
    order.sort((a, b) => a > b ? -1 : 1);
    let html = `<div class="result-line">找到 <b>${hits.length}</b> 条与「${esc(q)}」相关的日程</div>`;
    html += order.map((k) => {
      const items = byMonth[k].items.slice().sort(byDayDesc);
      return `<div class="arch-block open"><div class="arch-head" style="cursor:default"><span class="arch-month">${monthLabel(k)}</span><span class="arch-count">${items.length} 条</span></div><div class="arch-body"><div class="arch-body-inner">${items.map((x) => dayBlockHtml(x.plan_date, [x], q, true)).join('')}</div></div></div>`;
    }).join('');
    el.innerHTML = html;
    return;
  }

  let html = '';
  const recent = recentDays();
  let recentItems = 0;
  recent.forEach((g) => { recentItems += g.items.filter(matchType).length; });

  html += '<div><h3>最近 30 天 · <span class="cnt">' + recentItems + ' 条</span></h3>';
  let recentShown = 0;
  recent.forEach((g) => {
    const items = g.items.filter(matchType).slice().sort(asc);
    if (!items.length) return;
    recentShown++;
    html += dayBlockHtml(g.date, items, null, true);
  });
  if (!recentShown) html += '<div class="empty-state" style="padding:18px">近 30 天暂无历史日程</div>';
  html += '</div>';

  const years = archiveYears();
  html += '<div><h3>按年归档 · 共 <span class="cnt">' + years.length + '</span> 年</h3>';
  let anyArch = false;
  years.forEach((y) => {
    const months = y.months.filter((m) => m.items.filter(matchType).length);
    if (!months.length) return;
    anyArch = true;
    const yItems = y.months.reduce((s, m) => s + m.items.filter(matchType).length, 0);
    const yOpen = view.yearExpanded[y.year] === true;
    html += `<div class="arch-block${yOpen ? ' open' : ''}">
      <button class="arch-head arch-year" data-sch-year="${y.year}" aria-expanded="${yOpen}">
        <span class="arch-month">${y.label}</span>
        <span class="arch-count">${months.length} 个月 · ${yItems} 条</span>
        <span class="arch-rate"><span class="ar-pct" style="color:var(--ink-3)">最近 30 天之外</span></span>
        <svg class="arch-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
      </button>
      ${yOpen ? `<div class="arch-body"><div class="arch-body-inner">${months.map((g) => {
        const items = g.items.filter(matchType).slice().sort(byDayDesc);
        const mOpen = view.expanded[g.key] === true;
        const doneN = items.filter((x) => x.done).length;
        const rate = items.length ? Math.round(doneN / items.length * 100) : 0;
        const byDay = {}, order2 = [];
        items.forEach((x) => { if (!byDay[x.plan_date]) { byDay[x.plan_date] = []; order2.push(x.plan_date); } byDay[x.plan_date].push(x); });
        order2.sort((a, b) => a > b ? -1 : 1);
        return `<div class="arch-block${mOpen ? ' open' : ''}" data-mkey="${g.key}">
          <button class="arch-head" data-sch-month="${g.key}" aria-expanded="${mOpen}">
            <span class="arch-month">${g.label}</span>
            <span class="arch-count">${items.length} 条</span>
            <span class="arch-rate"><span class="ar-bar"><i style="width:${rate}%"></i></span><span class="ar-pct">${rate}% 完成</span></span>
            <svg class="arch-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
          </button>
          ${mOpen ? `<div class="arch-body"><div class="arch-body-inner">${order2.map((d) => dayBlockHtml(d, byDay[d], null, true)).join('')}</div></div>` : '<div class="arch-body"></div>'}
        </div>`;
      }).join('')}</div></div>` : '<div class="arch-body"></div>'}
    </div>`;
  });
  if (!anyArch) html += '<div class="empty-state" style="padding:18px">更早日程暂无可展示</div>';
  html += '</div>';

  if (years.some((y) => y.months.some((m) => m.items.filter(matchType).length))) {
    const allOpen = years.every((y) => {
      const ms = y.months.filter((m) => m.items.filter(matchType).length);
      return !ms.length || (view.yearExpanded[y.year] === true && ms.every((m) => view.expanded[m.key] === true));
    });
    html += `<div class="load-more-wrap"><button class="load-more" data-sch-expandall>${allOpen ? '全部收起' : '全部展开'}归档</button></div>`;
  }
  el.innerHTML = html;
}

function renderChips() {
  const el = document.getElementById('sch-typeChips');
  if (!el) return;
  const all = BUILTIN_TYPES.concat(customTypes());
  el.innerHTML = all.map((t) => `<button class="chip${view.type === t.key ? ' active' : ''}" data-sch-type="${t.key}">${esc(t.label)}</button>`).join('');
}

/* ---------- 新建 / 编辑日程 ---------- */
let modalState = { editId: null, newType: 'work', newSlot: '全天' };

function openScheduleModal(editId) {
  modalState.editId = editId || null;
  const isEdit = !!editId;
  let x = null;
  if (isEdit) x = allItems().find((t) => t.id === editId) || null;

  modalState.newType = x ? x.type : 'work';
  modalState.newSlot = x ? slotOf(x.time) : '全天';

  // 「指定时间」的初始值：编辑时回填已存的开始/结束时间（库里存的是 'HH:mm'）
  const isClock = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
  const startClock = x && isClock(x.time) ? x.time : '09:00';
  const endClock = x && isClock(x.end_time) ? x.end_time : '';

  const body = `
    <div class="sch-form">
    <div class="field" style="margin-bottom:16px">
      <label style="display:block;font-size:14px;font-weight:600;color:var(--text-2);margin-bottom:7px">标题 <i style="color:var(--red);font-style:normal">*</i></label>
      <input id="sch-fTitle" type="text" class="input" placeholder="例如：项目周会" maxlength="40" autocomplete="off" value="${esc(x ? x.title : '')}">
    </div>
    <div class="field" style="margin-bottom:16px">
      <label style="display:block;font-size:14px;font-weight:600;color:var(--text-2);margin-bottom:7px">日期</label>
      <input id="sch-fDate" type="text" class="input datepicker" readonly value="${esc(x ? x.plan_date : view.viewDate)}">
    </div>
    <div class="field" style="margin-bottom:16px">
      <label style="display:block;font-size:14px;font-weight:600;color:var(--text-2);margin-bottom:8px">时间</label>
      <div class="chips sch-modal-chips" id="sch-fTimeSlot"></div>
      <div id="sch-fTimeRange" style="margin-top:10px;display:none;align-items:center;gap:8px">
        <input id="sch-fTime" type="time" class="input" value="${startClock}">
        <span style="font-size:14px;color:var(--text-3)">至</span>
        <input id="sch-fTimeEnd" type="time" class="input" value="${endClock}">
        <span style="font-size:13px;color:var(--text-3)">结束时间可不填</span>
      </div>
    </div>
    <div class="field" style="margin-bottom:16px">
      <label style="display:block;font-size:14px;font-weight:600;color:var(--text-2);margin-bottom:8px">类型</label>
      <div class="chips sch-modal-chips" id="sch-fType"></div>
      <div class="custom-type-add" id="sch-customTypeAdd" style="margin-top:10px">
        <input id="sch-newTypeInput" type="text" class="input" placeholder="输入类型名称（8 字以内）" maxlength="8" autocomplete="off">
        <button type="button" class="btn btn-sm btn-primary" id="sch-btnAddTypeOk">添加</button>
      </div>
    </div>
    <div class="field">
      <label style="display:block;font-size:14px;font-weight:600;color:var(--text-2);margin-bottom:7px">地点</label>
      <input id="sch-fPlace" type="text" class="input" placeholder="选填" autocomplete="off" value="${esc(x && x.place ? x.place : '')}">
    </div>
    <div id="sch-fErr" style="color:var(--red);font-size:14.5px;min-height:18px"></div>
    </div>`;

  const close = openModal({
    title: isEdit ? '编辑日程' : '新建日程',
    body,
    footer: [
      { text: '取消', class: '' },
      { text: isEdit ? '保存修改' : '保存日程', class: 'btn-primary', onClick: (c) => saveSchedule(c) },
    ],
    onMount: (bodyEl) => {
      renderModalChips(bodyEl);
      renderModalSlots(bodyEl);
      toPicker(bodyEl.querySelector('#sch-fDate'));
      const ti = bodyEl.querySelector('#sch-fTitle');
      if (ti) setTimeout(() => ti.focus(), 80);
    },
  });
  modalState._close = close;
}

function renderModalChips(root) {
  const el = root.querySelector('#sch-fType');
  if (!el) return;
  let html = '';
  BUILTIN_TYPES.filter((t) => t.key !== 'all').forEach((t) => {
    html += `<button type="button" class="chip${modalState.newType === t.key ? ' active' : ''}" data-sch-mtype="${t.key}">${esc(t.label)}</button>`;
  });
  customTypes().forEach((t) => {
    html += `<span class="chip-wrap${modalState.newType === t.key ? ' active' : ''}">
      <button type="button" class="chip${modalState.newType === t.key ? ' active' : ''}" data-sch-mtype="${t.key}">${esc(t.label)}</button>
      <button type="button" class="chip-del" data-sch-deltype="${t.key}" title="删除该类型" aria-label="删除该类型">×</button>
    </span>`;
  });
  html += `<button type="button" class="chip chip-add" data-sch-addtype="1">+ 自定义</button>`;
  el.innerHTML = html;

  el.querySelectorAll('[data-sch-mtype]').forEach((b) => b.addEventListener('click', () => { modalState.newType = b.dataset.schMtype; renderModalChips(root); }));
  el.querySelectorAll('[data-sch-deltype]').forEach((b) => b.addEventListener('click', () => deleteCustomType(b.dataset.schDeltype, root)));
  el.querySelectorAll('[data-sch-addtype]').forEach((b) => b.addEventListener('click', () => {
    const ca = root.querySelector('#sch-customTypeAdd');
    if (ca) { ca.classList.add('show'); const inp = ca.querySelector('#sch-newTypeInput'); if (inp) inp.focus(); }
  }));
  const addOk = root.querySelector('#sch-btnAddTypeOk');
  if (addOk) addOk.onclick = async () => {
    const inp = root.querySelector('#sch-newTypeInput');
    const label = (inp ? inp.value : '').trim();
    if (!label || label.length > 8) { toast('请输入 1-8 个字的类型名称'); return; }
    if (/[<>&"'`]/.test(label)) { toast('类型名称不能包含特殊符号'); return; }
    if (customTypes().some((t) => t.label === label) || Object.values(TYPE_LABEL_MAP).includes(label)) { toast('该类型已存在'); return; }
    const key = 'c' + Date.now().toString(36) + customTypes().length;
    const next = [...customTypes(), { key, label }];
    try {
      await api('/api/todos/custom-types', { method: 'PUT', body: { items: next } });
      state.todos.customTypes = next;
      modalState.newType = key;
      if (inp) inp.value = '';
      const ca = root.querySelector('#sch-customTypeAdd');
      if (ca) ca.classList.remove('show');
      renderChips();
      renderModalChips(root);
      toast('已添加类型');
    } catch (e) { err(e.message); }
  };
}

function renderModalSlots(root) {
  const el = root.querySelector('#sch-fTimeSlot');
  if (!el) return;
  el.innerHTML = SLOTS.map((s) => `<button type="button" class="chip${modalState.newSlot === s ? ' active' : ''}" data-sch-mslot="${s}">${s}</button>`).join('');
  const rangeRow = root.querySelector('#sch-fTimeRange');
  if (rangeRow) rangeRow.style.display = modalState.newSlot === '指定时间' ? 'flex' : 'none';
  const startInput = root.querySelector('#sch-fTime');
  if (startInput && !startInput.value) startInput.value = '09:00';
  el.querySelectorAll('[data-sch-mslot]').forEach((b) => b.addEventListener('click', () => { modalState.newSlot = b.dataset.schMslot; renderModalSlots(root); }));
}

async function deleteCustomType(key, root) {
  const t = customTypes().find((x) => x.key === key);
  if (!t) return;
  if (!await confirmDialog({ title: '确认删除？', message: `将删除类型「${t.label}」，该类型下的日程会归入「生活」。`, okText: '删除' })) return;
  // 把该类型已有事项降级为 life
  const affected = allItems().filter((x) => x.type === key);
  await Promise.all(affected.map((x) => api(`/api/todos/${x.id}`, { method: 'PATCH', body: { type: 'life' } })));
  const next = customTypes().filter((x) => x.key !== key);
  try {
    await api('/api/todos/custom-types', { method: 'PUT', body: { items: next } });
    state.todos.customTypes = next;
    if (modalState.newType === key) modalState.newType = 'work';
    renderChips();
    if (root) renderModalChips(root);
    await reload();
    toast(`已删除类型「${t.label}」`);
  } catch (e) { err(e.message); }
}

async function saveSchedule(close) {
  const root = document.querySelector('.modal-body');
  if (!root) return;
  const showErr = (msg) => { const e = root.querySelector('#sch-fErr'); if (e) e.textContent = msg; };
  showErr('');
  const title = (root.querySelector('#sch-fTitle') || {}).value?.trim() || '';
  const date = (root.querySelector('#sch-fDate') || {}).value || state.today;
  // 时间：非「指定时间」用槽位名；「指定时间」用 'HH:mm'，另可带结束时间（面板仍按开始时间显示/排序）
  const isClockSlot = modalState.newSlot === '指定时间';
  const time = isClockSlot ? ((root.querySelector('#sch-fTime') || {}).value || '09:00') : modalState.newSlot;
  const endTime = isClockSlot ? ((root.querySelector('#sch-fTimeEnd') || {}).value || null) : null;
  const place = (root.querySelector('#sch-fPlace') || {}).value?.trim() || null;
  if (!title) { const ti = root.querySelector('#sch-fTitle'); if (ti) { ti.focus(); ti.style.borderColor = 'var(--coral)'; setTimeout(() => { ti.style.borderColor = ''; }, 1200); } return; }
  if (endTime && endTime <= time) { showErr('结束时间需晚于开始时间'); return; }

  try {
    if (modalState.editId) {
      await api(`/api/todos/${modalState.editId}`, { method: 'PATCH', body: { title, plan_date: date, time, end_time: endTime, type: modalState.newType, place } });
    } else {
      await api('/api/todos', { method: 'POST', body: { title, plan_date: date, time, end_time: endTime, type: modalState.newType, place } });
    }
    close();
    await reload();
    toast(modalState.editId ? '已保存修改' : '已添加日程');
  } catch (e) { showErr(e.message); }
}

let _delegatedBound = false;   // 委托事件只绑定一次

/* ---------- 顺延（DawnUI · Snooze Picker 思路；Required Notice: Copyright 2026 清晨方白晓，见 LICENSE-DawnUI.md） ---------- */
let snoozeCleanup = null;
function closeSnooze() {
  if (snoozeCleanup) { snoozeCleanup(); snoozeCleanup = null; }
}
function showSnoozeUndo(todo, oldDate, newDate) {
  document.querySelector('.snooze-undo')?.remove();
  const bar = document.createElement('div');
  bar.className = 'snooze-undo';
  bar.innerHTML = `<span>已顺延到 ${esc(newDate.slice(5))}</span><button type="button" class="snooze-undo-btn">撤销</button><kbd>Z</kbd>`;
  document.body.appendChild(bar);
  let timer = 0;
  const onKey = (e) => {
    if (document.querySelector('.snooze-pop')) return;
    if (e.key === 'z' || e.key === 'Z') { e.preventDefault(); undo(); }
  };
  const cleanup = () => { clearTimeout(timer); bar.remove(); document.removeEventListener('keydown', onKey); };
  const undo = async () => {
    cleanup();
    try {
      await api(`/api/todos/${todo.id}`, { method: 'PATCH', body: { plan_date: oldDate } });
      await reload();
      toast('已撤销顺延');
    } catch (e) { err(e.message || '撤销失败'); }
  };
  bar.querySelector('.snooze-undo-btn').addEventListener('click', undo);
  document.addEventListener('keydown', onKey);
  timer = setTimeout(cleanup, 6500);
}
function openSnoozePicker(anchor, todo) {
  closeSnooze();
  const dates = Array.from({ length: 7 }, (_, i) => addDays(state.today, i + 1));
  const shortWeek = (d) => weekday(d).replace('星期', '周');
  const ticks = dates.map((d, i) => {
    const dt = new Date(d + 'T00:00:00');
    const wd = dt.getDay();
    const label = i === 0 ? '明天' : i === 1 ? '后天' : shortWeek(d);
    return `<span class="snooze-tick${wd === 0 || wd === 6 ? ' weekend' : ''}" data-i="${i}" style="left:${(i / 6) * 100}%"><b>${label}</b><em>${esc(d.slice(5))}</em></span>`;
  }).join('');
  const pop = document.createElement('div');
  pop.className = 'snooze-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', '顺延日程');
  pop.innerHTML = `<div class="snooze-head"><b>顺延日程</b><span class="snooze-sub">${esc(todo.title)}</span></div>
    <div class="snooze-ruler" tabindex="0" role="slider" aria-label="顺延日期" aria-valuemin="0" aria-valuemax="6" aria-valuenow="0">
      <div class="snooze-lane">
        <div class="snooze-track"><i class="snooze-fill"></i></div>
        <div class="snooze-ticks">${ticks}</div>
        <span class="snooze-thumb" aria-hidden="true">${icon('bell', { size: 15, stroke: 1.9 })}</span>
      </div>
    </div>
    <div class="snooze-foot"><span class="snooze-pick-label"></span><span class="snooze-hint">拖铃铛松手顺延 · Esc 取消</span></div>`;
  document.body.appendChild(pop);
  const ruler = pop.querySelector('.snooze-ruler');
  const lane = pop.querySelector('.snooze-lane');
  const thumb = pop.querySelector('.snooze-thumb');
  const fill = pop.querySelector('.snooze-fill');
  const labelEl = pop.querySelector('.snooze-pick-label');
  const tickEls = [...pop.querySelectorAll('.snooze-tick')];
  let sel = 0;
  const setSel = (i, animate = true) => {
    sel = Math.max(0, Math.min(6, i));
    thumb.style.transition = animate ? '' : 'none';
    thumb.style.left = `${(sel / 6) * 100}%`;
    fill.style.width = `${(sel / 6) * 100}%`;
    tickEls.forEach((el, idx) => el.classList.toggle('on', idx === sel));
    labelEl.textContent = `${sel === 0 ? '明天' : sel === 1 ? '后天' : shortWeek(dates[sel])} · ${dates[sel]}`;
    ruler.setAttribute('aria-valuenow', String(sel));
    ruler.setAttribute('aria-valuetext', labelEl.textContent);
  };
  const posToIdx = (clientX) => {
    const r = lane.getBoundingClientRect();
    return Math.round(((clientX - r.left) / Math.max(1, r.width)) * 6);
  };
  let dragging = false;
  const commit = async () => {
    const nd = dates[sel];
    closeSnooze();
    if (nd === todo.plan_date) return;
    const old = todo.plan_date;
    try {
      await api(`/api/todos/${todo.id}`, { method: 'PATCH', body: { plan_date: nd } });
      await reload();
      showSnoozeUndo(todo, old, nd);
    } catch (e) { err(e.message || '顺延失败'); }
  };
  const onMove = (e) => { if (dragging) setSel(posToIdx(e.clientX), false); };
  const onUp = (e) => {
    if (!dragging) return;
    dragging = false;
    thumb.classList.remove('dragging');
    setSel(posToIdx(e.clientX), true);
    commit();
  };
  const onDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    dragging = true;
    thumb.classList.add('dragging');
    setSel(posToIdx(e.clientX), false);
    if (thumb.setPointerCapture) { try { thumb.setPointerCapture(e.pointerId); } catch {} }
  };
  const onDocDown = (e) => {
    if (!pop.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) closeSnooze();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeSnooze(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); setSel(sel - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); setSel(sel + 1); }
    else if (e.key === 'Enter') { e.preventDefault(); commit(); }
  };
  const onResize = () => closeSnooze();
  lane.addEventListener('pointerdown', onDown);
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointerdown', onDocDown, true);
  pop.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);
  snoozeCleanup = () => {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointerdown', onDocDown, true);
    window.removeEventListener('resize', onResize);
    pop.remove();
  };
  // 定位到按钮下方（空间不够就放上方）
  const r = anchor.getBoundingClientRect();
  const pr = pop.getBoundingClientRect();
  const left = Math.min(window.innerWidth - pr.width - 12, Math.max(12, r.left + r.width / 2 - pr.width / 2));
  let top = r.bottom + 8;
  if (top + pr.height > window.innerHeight - 12) top = Math.max(12, r.top - pr.height - 8);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  setSel(0, false);
  ruler.focus();
}

/** 日程操作的统一点击处理（今日 / 未来 / 往期共用） */
async function handleSchClick(e) {
  // 勾选
  const check = e.target.closest('[data-sch-check]');
  if (check) {
    const id = Number(check.dataset.schCheck);
    const x = allItems().find((t) => t.id === id);
    if (x) {
      await api(`/api/todos/${id}`, { method: 'PATCH', body: { done: !x.done } });
      await reload();
    }
    return;
  }
  // 编辑
  const edit = e.target.closest('[data-sch-edit]');
  if (edit) { openScheduleModal(Number(edit.dataset.schEdit)); return; }
  // 顺延（DawnUI · Snooze Picker 思路：沿标尺拖铃铛，松手顺延）
  const mvT = e.target.closest('[data-sch-mvtomorrow]');
  if (mvT) {
    const id = Number(mvT.dataset.schMvtomorrow);
    const x = allItems().find((t) => t.id === id);
    if (x) openSnoozePicker(mvT, x);
    return;
  }
  // 今日删除
  const delT = e.target.closest('[data-sch-deltoday]');
  if (delT) {
    const id = Number(delT.dataset.schDeltoday);
    const x = allItems().find((t) => t.id === id);
    if (x && await confirmDialog({ title: '确认删除？', message: `将删除「${x.title}」，删除后不可恢复。`, okText: '删除' })) {
      await api(`/api/todos/${id}`, { method: 'DELETE' });
      await reload();
      toast('已删除');
    }
    return;
  }
  // 未来删除
  const delF = e.target.closest('[data-sch-delfuture]');
  if (delF) {
    const id = Number(delF.dataset.schDelfuture);
    const x = allItems().find((t) => t.id === id);
    if (x && await confirmDialog({ title: '确认删除？', message: `将删除「${x.title}」，删除后不可恢复。`, okText: '删除' })) {
      await api(`/api/todos/${id}`, { method: 'DELETE' });
      await reload();
      toast('已删除');
    }
    return;
  }
  // 移到今日
  const mvToday = e.target.closest('[data-sch-mvtoday]');
  if (mvToday) {
    const id = Number(mvToday.dataset.schMvtoday);
    const x = allItems().find((t) => t.id === id);
    if (x) {
      await api(`/api/todos/${id}`, { method: 'PATCH', body: { plan_date: state.today, done: false } });
      await reload();
      toast(`已移到今日：「${x.title}」`);
    }
    return;
  }
  // 往期补勾选
  const st = e.target.closest('[data-sch-stbtn]');
  if (st) {
    const id = Number(st.dataset.schStbtn);
    const x = allItems().find((t) => t.id === id);
    if (x) {
      await api(`/api/todos/${id}`, { method: 'PATCH', body: { done: !x.done } });
      await reload();
    }
    return;
  }
  // 未来卡片跳转日期
  const gd = e.target.closest('[data-sch-goto]');
  if (gd && !e.target.closest('.f-mv')) {
    view.viewDate = gd.dataset.schGoto;
    renderToday();
    renderFuture();
    return;
  }
  // 归档年份折叠
  const yh = e.target.closest('[data-sch-year]');
  if (yh) { view.yearExpanded[yh.dataset.schYear] = !view.yearExpanded[yh.dataset.schYear]; renderPast(); return; }
  // 归档月份折叠
  const mh = e.target.closest('[data-sch-month]');
  if (mh) { view.expanded[mh.dataset.schMonth] = !view.expanded[mh.dataset.schMonth]; renderPast(); return; }
  // 更远日程月份折叠
  const fh = e.target.closest('[data-sch-fmonth]');
  if (fh) { view.futureExpanded[fh.dataset.schFmonth] = !view.futureExpanded[fh.dataset.schFmonth]; renderFuture(); return; }
  // 全部展开/收起
  const ea = e.target.closest('[data-sch-expandall]');
  if (ea) {
    const ys = archiveYears();
    const allOpen = ys.every((y) => {
      const ms = y.months.filter((m) => m.items.filter(matchType).length);
      return !ms.length || (view.yearExpanded[y.year] === true && ms.every((m) => view.expanded[m.key] === true));
    });
    ys.forEach((y) => {
      view.yearExpanded[y.year] = !allOpen;
      y.months.forEach((m) => { view.expanded[m.key] = !allOpen; });
    });
    renderPast();
    return;
  }
  // 类型筛选
  const chip = e.target.closest('[data-sch-type]');
  if (chip) { view.type = chip.dataset.schType; renderChips(); renderPast(); return; }
  // 一键顺延全部
  const da = e.target.closest('[data-sch-deferall]');
  if (da) {
    const undone = todayItems().filter((x) => !x.done);
    if (!undone.length) { toast('今日计划已全部完成，无需顺延'); return; }
    if (!await confirmDialog({ title: '确认顺延？', message: `将今日 ${undone.length} 项未完成计划顺延到明天。`, danger: false, okText: '顺延' })) return;
    const r = await api('/api/todos/postpone-all', { method: 'POST' });
    await reload();
    toast(`已顺延 ${r.moved} 项到明天`);
    return;
  }
}

/** 为今日计划模块绑定操作事件（供首页等复用场景调用） */
function bindTodayEvents(containerEl) {
  containerEl.addEventListener('click', (e) => { handleSchClick(e).catch((err) => console.error(err)); });
}

/* ---------- 事件绑定 ---------- */
function bindEvents(viewEl) {
  // 新建
  const btnNew = document.getElementById('sch-btnNew');
  if (btnNew) btnNew.addEventListener('click', () => openScheduleModal());

  // 日期跳转（模块化日期选择器）
  const jd = document.getElementById('sch-jumpDate');
  if (jd) {
    toPicker(jd);
    jd.addEventListener('change', () => {
      if (!jd.value) return;
      view.viewDate = jd.value;
      renderToday();
      renderFuture();
    });
  }

  // 回到今天
  const bt = document.getElementById('sch-backToday');
  if (bt) bt.addEventListener('click', () => {
    view.viewDate = state.today;
    renderToday();
    renderFuture();
  });

  // 搜索
  const si = document.getElementById('sch-searchInput');
  let timer = null;
  if (si) si.addEventListener('input', (e) => {
    clearTimeout(timer);
    const v = e.target.value;
    timer = setTimeout(() => { view.search = v; renderPast(); }, 160);
  });

  // 委托：今日 / 未来 / 往期的所有按钮（只绑定一次，避免重复弹窗）
  if (!_delegatedBound) {
    _delegatedBound = true;
    viewEl.addEventListener('click', (e) => {
      // #view 跨页面复用：只处理当前计划页自己的 .sch-view 内点击
      if (!e.target.closest || !e.target.closest('.sch-view')) return;
      handleSchClick(e).catch((err) => console.error(err));
    });
  }
}
