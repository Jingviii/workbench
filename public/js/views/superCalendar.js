'use strict';

// 超级日历：月历 + 事件列表 + 自定义分类（生活模块重设计）
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { statCard } from '../components/statCard.js';
import { today as _today, md, weekday, diffDays } from '../util/date.js';
import { solar2lunar, lunar2solar, lunarMonthDays, cnLunarDate } from '../util/lunar.js';
import { toast, err } from '../components/toast.js';
import { toPicker } from '../components/datepicker.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { icon } from '../icons.js';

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
  state.lifeBirthdays = r.birthdays || [];
  if (!calYear) calYear = String(new Date().getFullYear());
}

// 语义色 → hex
const COLOR_HEX = { red: '#D6336C', orange: '#D97706', green: '#6B8E23', purple: '#8B5CF6', blue: '#3B6EF5', teal: '#0E8A8A', gray: '#8B6F4E' };
const catColor = (name) => {
  const c = (state.lifeCategories || []).find((x) => x.name === name);
  if (c && c.color) {
    if (/^#/.test(c.color)) return c.color; // 自定义 hex
    if (COLOR_HEX[c.color]) return COLOR_HEX[c.color];
  }
  return COLOR_HEX.blue; // 未在字典中的一次性分类默认蓝色
};
const catBadge = (name) => {
  const hex = catColor(name);
  return `<span class="lif-cat-tag" style="background:${hex}1A;color:${hex};border-color:${hex}40"><i></i>${esc(name)}</span>`;
};

const REPEAT_LABEL = { none: '倒计时', daily: '每日', weekday: '工作日', weekend: '周末', weekly: '每周', monthly: '每月', yearly: '每年', yearly_lunar: '每年 · 农历' };
const REPEAT_OPTIONS = [
  ['none', '倒计时 · 一次性'], ['daily', '每日'], ['weekday', '工作日 · 周一至周五'],
  ['weekend', '周末 · 周六周日'], ['weekly', '每周'], ['monthly', '每月'], ['yearly', '每年'],
  ['yearly_lunar', '每年 · 农历日期'],
];
const p2 = (n) => String(n).padStart(2, '0');

// 某个农历月日在公历某年某月里对应的日期（可能跨农历年）
function lunarDatesInMonth(mm, dd, y, m) {
  const out = [];
  for (let ly = y - 1; ly <= y + 1; ly++) {
    const s = lunar2solar(ly, mm, dd);
    if (s && Number(s.slice(0, 4)) === y && Number(s.slice(5, 7)) === m) out.push(s);
  }
  return out;
}

// 当天有哪些家庭成员生日（公历按 MM-DD，农历按当年换算出的公历日）
function birthdaysOn(dt) {
  const y = Number(dt.slice(0, 4)), m = Number(dt.slice(5, 7)), d = Number(dt.slice(8, 10));
  return (state.lifeBirthdays || []).filter((b) => (
    b.type === 'lunar' ? lunarDatesInMonth(b.month, b.day, y, m).includes(dt) : (b.month === m && b.day === d)
  ));
}

// 页面样式已抽到 public/css/pages.css（第 4 批），不再由 JS 注入 <style>
// 好处：样式可被浏览器正常缓存、抽离时序不再影响优先级、也不会跨页互相覆盖。

// 月历事件发生日
function calOccurrences(ev, y, m) {
  const out = [];
  const mode = ev.repeat_mode || 'none';
  const dt = ev.event_date;
  if (mode === 'monthly') {
    const last = new Date(y, m, 0).getDate();
    const day = Math.min(Number(dt.slice(8, 10)) || 1, last);
    out.push(`${y}-${p2(m)}-${p2(day)}`);
    return out;
  }
  if (mode === 'weekly') {
    for (let d = 1; d <= new Date(y, m, 0).getDate(); d++) {
      if (new Date(y, m - 1, d).getDay() === new Date(dt + 'T00:00:00').getDay()) out.push(`${y}-${p2(m)}-${p2(d)}`);
    }
    return out;
  }
  if (mode === 'yearly_lunar') {
    const mm = Number(ev.lunar_month || 0), dd = Number(ev.lunar_day || 0);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 30) return lunarDatesInMonth(mm, dd, y, m);
    return out;
  }
  if (mode === 'yearly') {
    const mm = Number(dt.slice(5, 7)), dd = Number(dt.slice(8, 10));
    if (mm === m) {
      const last = new Date(y, m, 0).getDate();
      out.push(`${y}-${p2(m)}-${p2(Math.min(dd, last))}`);
    }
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

function calMonthGrid(y, m, filterFn) {
  const first = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  const items = (state.lifeEvents || []).filter(filterFn || (() => true));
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
    const lunarInfo = solar2lunar(y, m, d);
    const lunarText = lunarInfo ? (lunarInfo.day === 1 ? lunarInfo.cnMonth : lunarInfo.cnDay) : '';
    const bds = birthdaysOn(dt);
    let inner = `<div class="lif-cal-lunar">${lunarText}</div>`;
    if (bds.length) inner += `<span class="lif-cal-bday">生日 · ${esc(bds[0].name)}${bds.length > 1 ? ' +' + (bds.length - 1) : ''}</span>`;
    list.slice(0, 3).forEach((ev) => { inner += `<span class="lif-cal-dayev" style="background:${catColor(ev.category)}">${esc(ev.title)}</span>`; });
    if (list.length > 3) inner += `<span class="lif-cal-more">+${list.length - 3}</span>`;
    html += `<div class="lif-cal-cell ${isToday ? 'today' : ''} ${isSel ? 'sel' : ''}" data-day="${dt}">
      <div class="lif-cal-num">${d}${isToday ? ' ·今' : ''}</div>${inner}</div>`;
  }
  html += '</div>';
  return html;
}

const isRecurring = (ev) => (ev.repeat_mode || 'none') !== 'none';
// 归档年份：一次性事件按发生年；重复事件不归档，归到当年（仍生效）
function archiveYearOf(ev, curYear) {
  return isRecurring(ev) ? String(curYear) : String((ev.event_date || '').slice(0, 4));
}

function yearList(curYear) {
  const years = {};
  (state.lifeEvents || []).forEach((e) => {
    const yr = archiveYearOf(e, curYear);
    if (!yr || yr === 'undefined') return;
    years[yr] = (years[yr] || 0) + 1;
  });
  const keys = Object.keys(years).map(Number).sort((a, b) => b - a);
  return keys.map((k) => ({ key: String(k), label: String(k), cnt: years[k] }));
}

function eventRow(ev, archived) {
  const days = ev.days_left;
  const daysCls = days === 0 ? 'red' : days > 0 && days <= 7 ? 'orange' : days > 0 ? 'green' : 'dim';
  const daysText = days > 0 ? '还有 ' + days + ' 天' : days === 0 ? '今天' : '已过 ' + Math.abs(days) + ' 天';
  // 纪念日额外显示「已经 N 天」：从最初日期累计到今天（提醒时间逻辑不变）
  const since = ev.category === '纪念日' && ev.event_date
    ? diffDays(ev.event_date, state.lifeToday || _today()) : null;
  const sinceHtml = since !== null && since >= 0
    ? `<span class="lif-days-since">已 ${since} 天</span>` : '';
  const dateStr = ev.repeat_mode === 'none' ? `${ev.event_date} · ${weekday(ev.event_date)}` : `下次 ${md(ev.next_date)} · ${weekday(ev.next_date)}`;
  return `<div class="lif-row ${archived ? 'lif-archive-row' : ''}">
    <div class="lif-cat-bar" style="background:${catColor(ev.category)}"></div>
    <div class="lif-r-main">
      <div class="lif-r-title">${esc(ev.title)}${catBadge(ev.category)}<span class="badge gray">${REPEAT_LABEL[ev.repeat_mode] || '倒计时'}</span>${archived ? '<span class="lif-archive-tag">已归档</span>' : ''}</div>
      <div class="lif-r-meta">${esc(dateStr)}</div>
      ${ev.note ? `<div class="lif-r-note">${esc(ev.note)}</div>` : ''}
    </div>
    <div class="lif-days-num ${daysCls}">${daysText}${sinceHtml}</div>
    <div class="lif-r-ops"><button class="icon-btn" data-edit="${ev.id}" title="编辑">${icon('edit', { size: 16 })}</button><button class="icon-btn icon-del" data-del="${ev.id}" title="删除">${icon('trash', { size: 16 })}</button></div>
  </div>`;
}

export function render(viewEl) {
  const items = state.lifeEvents || [];
  const todayStr = state.lifeToday || _today();
  const now = new Date();
  const y = calMonth ? calMonth.y : now.getFullYear();
  const m = calMonth ? calMonth.m : now.getMonth() + 1;

  const filterFn = (e) => calFilter === 'all' || e.category === calFilter;
  const curYear = String(now.getFullYear());
  const upcoming = items.filter((e) => e.days_left !== null && e.days_left >= 0).sort((a, b) => a.days_left - b.days_left);
  const upList = upcoming.filter(filterFn);
  const cats = state.lifeCategories || [];
  const years = yearList(curYear);
  if (!years.find((x) => x.key === calYear)) calYear = years[0] ? years[0].key : curYear;
  const yearItems = items.filter((e) => archiveYearOf(e, curYear) === calYear).filter(filterFn);
  const isArchivedYear = calYear !== curYear;

  const totalCnt = items.length;
  const up30 = items.filter((e) => e.days_left !== null && e.days_left >= 0 && e.days_left <= 30).length;
  const todayCnt = items.filter((e) => e.days_left === 0).length;
  const archCnt = items.filter((e) => !isRecurring(e) && Number((e.event_date || '').slice(0, 4)) < now.getFullYear()).length;

  const selEvs = calSel ? items.filter(filterFn).filter((e) => calOccurrences(e, y, m).includes(calSel)) : [];
  const selBds = calSel ? birthdaysOn(calSel) : [];

  viewEl.innerHTML = `
    <div class="lif-page-head">
      <div class="lif-page-ic">${icon('cal', { size: 22 })}</div>
      <div><div class="lif-page-tit">超级日历</div><div class="lif-page-desc">纪念日 · 倒数日 · 周期性提醒，月历 + 列表双视图</div></div>
      <div class="lif-page-actions"><button class="btn btn-primary btn-sm" data-add>${icon('plus', { size: 15, stroke: 2 })}添加事件</button></div>
    </div>
    <div class="lif-stat-row">
      ${statCard(icon('cal', { size: 22 }), '#D6336C', totalCnt, '', '事件总数', '含历史年份')}
      ${statCard(icon('clock', { size: 20, stroke: 1.8 }), '#D97706', up30, '', '未来 30 天', upList.length ? (upList[0].days_left <= 30 ? `最近：${upList[0].title} ${upList[0].days_left} 天` : `30 天内无 · 下个 ${upList[0].days_left} 天后`) : '近期无安排')}
      ${statCard(icon('flame', { size: 20, stroke: 1.8 }), '#C92A2A', todayCnt, '', '今日到期', todayCnt ? '今天有安排' : '今天暂无')}
      ${statCard(icon('archive', { size: 15, stroke: 1.8 }), '#8B6F4E', archCnt, '', '已归档事件', '按年份折叠查看')}
    </div>
    <div class="lif-cal-layout">
      <div class="card lif-cal-card">
        <div class="lif-cal-toolbar">
          <div class="lif-filter-row">
            <button class="lif-filter-chip ${calFilter === 'all' ? 'on' : ''}" data-filter="all">全部</button>
            ${cats.map((c) => `<button class="lif-filter-chip ${calFilter === c.name ? 'on' : ''}" data-filter="${esc(c.name)}" style="${calFilter === c.name ? '' : `border-color:${catColor(c.name)}44;color:${catColor(c.name)}`}">${esc(c.name)}</button>`).join('')}
          </div>
          <div class="lif-cal-month-nav">
            <button class="mn-btn" data-prev>${icon('chevL', { size: 14, stroke: 2.2 })}</button>
            <span class="lif-cal-ym">${y} 年 ${m} 月</span>
            <button class="mn-btn" data-next>${icon('chevR', { size: 14, stroke: 2.2 })}</button>
          </div>
        </div>
        ${calMonthGrid(y, m, filterFn)}
        <div style="padding:10px 14px 8px;font-size:12.5px;color:var(--text-3);display:flex;gap:12px;flex-wrap:wrap;align-items:center">
          <span>图例：</span>${cats.map((c) => `<span style="display:inline-flex;align-items:center;gap:4px"><span style="width:8px;height:8px;border-radius:50%;background:${catColor(c.name)};display:inline-block"></span>${esc(c.name)}</span>`).join('')}
          <span style="margin-left:auto">点击日期查看当天事件</span>
        </div>
      </div>
      <div>
        <div class="card">
          <div class="card-head"><h3>即将到来</h3><div style="margin-left:auto;font-size:13.5px;color:var(--text-3)">${upList.length} 条</div></div>
          <div class="card-body">${upList.length ? upList.map((e) => eventRow(e, false)).join('') : '<div class="lif-empty"><b>该筛选下暂无即将到来事件</b>点日历任意日期查看当天安排</div>'}</div>
        </div>
        ${calSel ? `
        <div class="card" style="margin-top:12px">
          <div class="card-head"><h3>${calSel.replace('-', '年').replace('-', '月')}日</h3>
            <div style="margin-left:auto"><button class="icon-btn" data-clear-sel title="关闭">${icon('close', { size: 16, stroke: 2 })}</button></div></div>
          <div class="card-body">
            ${selBds.map((b) => `<div class="lif-row lif-bday-row"><div class="lif-cat-bar" style="background:#D6336C"></div><div class="lif-r-main"><div class="lif-r-title">${esc(b.name)} 生日<span class="badge" style="border-color:#D6336C;color:#D6336C">${b.type === 'lunar' ? '农历' : '公历'}</span></div><div class="lif-r-meta">${b.type === 'lunar' ? cnLunarDate(b.month, b.day) : `${b.month} 月 ${b.day} 日`}</div></div></div>`).join('')}
            ${selEvs.length ? selEvs.map((e) => `<div class="lif-row"><div class="lif-cat-bar" style="background:${catColor(e.category)}"></div><div class="lif-r-main"><div class="lif-r-title">${esc(e.title)}${catBadge(e.category)}</div><div class="lif-r-meta">${REPEAT_LABEL[e.repeat_mode] || '倒计时'}${e.note ? ' · ' + esc(e.note) : ''}</div></div></div>`).join('')
            : (selBds.length ? '' : '<div class="lif-empty" style="padding:16px"><b>当天没有安排</b>选个有彩色标记的日子看看</div>')}
          </div>
        </div>` : ''}
      </div>
    </div>
    <div class="card" style="overflow:hidden">
      <div class="lif-archive-head">
        <span class="lif-archive-tag" style="padding:6px 10px">${icon('archive', { size: 15, stroke: 1.8 })}</span>
        <div><h3>全部事件 · 按年份归档</h3><span class="lif-ah-sub">历史事件按年折叠，默认查看当年</span></div>
        <div style="margin-left:auto"><div class="lif-yr-tabs">${years.map((yr) => `<button class="lif-yr-tab ${calYear === yr.key ? 'on' : ''}" data-yr="${yr.key}">${yr.label}<span class="lif-cnt">${yr.cnt}</span></button>`).join('')}</div></div>
      </div>
      <div class="lif-archive-body">
        ${yearItems.length ? yearItems.map((e) => eventRow(e, isArchivedYear && !isRecurring(e))).join('') : '<div class="lif-empty" style="margin:8px 10px"><b>该分类下暂无事件</b></div>'}
      </div>
    </div>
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
  const addBtn = viewEl.querySelector('[data-add]'); if (addBtn) addBtn.addEventListener('click', () => openEventModal(null));
  viewEl.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { const ev = (state.lifeEvents || []).find((x) => x.id === Number(b.dataset.edit)); if (ev) openEventModal(ev); }));
  viewEl.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const ev = (state.lifeEvents || []).find((x) => x.id === Number(b.dataset.del)); if (!ev) return;
    if (!await confirmDialog({ title: '确认删除？', message: `将删除事件「${ev.title}」，删除后不可恢复。`, okText: '删除' })) return;
    try { await api(`/api/life-events/${ev.id}`, { method: 'DELETE' }); toast('已删除'); await reload(); } catch (e) { err(e.message); }
  }));
}

/**
 * 事件编辑弹窗：改用公共 components/modal.js，不再自建弹层与内联遮罩。
 * 自定义分类为一次性使用（只写本条事件的 category 文本，不落入分类字典）。
 */
function openEventModal(ev = null) {
  const isEdit = !!ev;
  const cats = state.lifeCategories || [];
  const data = ev || { title: '', event_date: state.lifeToday || _today(), category: (cats[0] && cats[0].name) || '', repeat_mode: 'none', note: '' };
  const catOptions = cats.map((c) => `<option value="${esc(c.name)}" ${data.category === c.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const repeatHtml = REPEAT_OPTIONS.map(([v, label]) => `<option value="${v}" ${(ev ? ev.repeat_mode : 'none') === v ? 'selected' : ''}>${label}</option>`).join('');

  // 农历月日：编辑农历事件时取原值，否则按当前日期的农历月日预填
  const baseLunar = solar2lunar(
    Number(String(data.event_date).slice(0, 4)),
    Number(String(data.event_date).slice(5, 7)),
    Number(String(data.event_date).slice(8, 10)),
  ) || { month: 1, day: 1 };
  const lmnt = ev && ev.lunar_month ? ev.lunar_month : baseLunar.month;
  const lday = ev && ev.lunar_day ? ev.lunar_day : baseLunar.day;
  const monthOpts = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊']
    .map((name, i) => `<option value="${i + 1}" ${lmnt === i + 1 ? 'selected' : ''}>${name}月</option>`).join('');
  const dayOpts = Array.from({ length: 30 }, (_, i) => `<option value="${i + 1}" ${lday === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('');
  const isLunarMode = (ev ? ev.repeat_mode : 'none') === 'yearly_lunar';

  let bodyEl = null;
  let closeFn = null;
  const errOf = () => bodyEl.querySelector('[data-f-err]');

  const submit = async () => {
    const catSel = bodyEl.querySelector('[data-f-cat]');
    let category = catSel.value;
    let saveCat = false;
    if (category === '__custom') {
      const name = bodyEl.querySelector('[data-f-newcat]').value.trim();
      if (!name) { errOf().textContent = '请填写新分类名称'; return; }
      category = name;
      const sc = bodyEl.querySelector('[data-f-savecat]');
      saveCat = !!(sc && sc.checked);
    }
    const mode = bodyEl.querySelector('[data-f-mode]').value;
    const body = {
      title: bodyEl.querySelector('[data-f-title]').value,
      category,
      repeat_mode: mode,
      note: bodyEl.querySelector('[data-f-note]').value,
    };
    if (mode === 'yearly_lunar') {
      const mm = Number(bodyEl.querySelector('[data-f-lmonth]').value);
      const dd = Number(bodyEl.querySelector('[data-f-lday]').value);
      const curLunarYear = (solar2lunar(
        Number(_today().slice(0, 4)), Number(_today().slice(5, 7)), Number(_today().slice(8, 10))
      ) || { year: Number(_today().slice(0, 4)) }).year;
      body.lunar_month = mm;
      body.lunar_day = dd;
      body.event_date = lunar2solar(curLunarYear, mm, dd) || bodyEl.querySelector('[data-f-date]').value;
    } else {
      body.event_date = bodyEl.querySelector('[data-f-date]').value;
    }
    errOf().textContent = '';
    try {
      if (isEdit) await api(`/api/life-events/${ev.id}`, { method: 'PATCH', body });
      else await api('/api/life-events', { method: 'POST', body });
      if (saveCat) {
        try { await api('/api/life-categories', { method: 'POST', body: { name: category } }); } catch { /* 已存在则跳过 */ }
      }
      toast(isEdit ? '已保存' : '已添加');
      closeFn();
      await reload();
    } catch (e) { errOf().textContent = e.message; }
  };

  openModal({
    title: isEdit ? '编辑事件' : '添加事件',
    width: '480px',
    body: `
      <div class="form-row">
        <label>事件名称</label>
        <input class="input" data-f-title maxlength="60" value="${esc(data.title)}"
               placeholder="如：妈妈的生日、一级建造师考试">
      </div>
      <div class="form-grid">
        <div class="form-row" data-f-date-row style="${isLunarMode ? 'display:none' : ''}">
          <label>日期</label>
          <input type="text" class="input datepicker" data-f-date readonly value="${esc(data.event_date)}">
        </div>
        <div class="form-row">
          <label>重复方式</label>
          <select class="input" data-f-mode>${repeatHtml}</select>
        </div>
      </div>
      <div class="form-row" data-f-lunar-row style="${isLunarMode ? '' : 'display:none'}">
        <label>农历日期（每年按农历循环）</label>
        <div style="display:flex;gap:6px">
          <select class="input" data-f-lmonth>${monthOpts}</select>
          <select class="input" data-f-lday>${dayOpts}</select>
        </div>
        <div class="lif-hint" style="font-size:13.5px;color:var(--text-3);margin-top:4px">农历日期每年对应的公历日不同，日历会自动换算。</div>
      </div>
      <div class="form-row">
        <label>分类</label>
        <select class="input" data-f-cat>${catOptions}<option value="__custom">＋ 新建一次性分类…</option></select>
      </div>
      <div class="form-row hidden" data-f-newcat-wrap>
        <label>新分类名称</label>
        <input class="input" data-f-newcat maxlength="20" placeholder="输入新分类名">
        <label style="display:flex;align-items:center;gap:7px;margin-top:8px;font-size:13.5px;color:var(--text-2);font-weight:500">
          <input type="checkbox" data-f-savecat checked> 保存为常用分类（下次可直接选择、参与筛选）
        </label>
      </div>
      <div class="form-row">
        <label>备注（可选）</label>
        <textarea class="input" data-f-note maxlength="200" style="min-height:60px">${esc(data.note || '')}</textarea>
      </div>
      <div data-f-err style="min-height:18px;font-size:14.5px;color:var(--red)"></div>`,
    onMount(el, close) {
      bodyEl = el;
      closeFn = close;
      const catSel = el.querySelector('[data-f-cat]');
      const newCatWrap = el.querySelector('[data-f-newcat-wrap]');
      const toggle = () => newCatWrap.classList.toggle('hidden', catSel.value !== '__custom');
      catSel.addEventListener('change', toggle);
      toggle();
      const modeSel = el.querySelector('[data-f-mode]');
      const dateRow = el.querySelector('[data-f-date-row]');
      const lunarRow = el.querySelector('[data-f-lunar-row]');
      const lmSel = el.querySelector('[data-f-lmonth]');
      const ldSel = el.querySelector('[data-f-lday]');
      const syncDays = () => {
        const y = new Date().getFullYear();
        const max = lunarMonthDays(y, Number(lmSel.value));
        const cur = Number(ldSel.value) || 1;
        ldSel.innerHTML = Array.from({ length: max }, (_, i) => `<option value="${i + 1}" ${cur === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('');
      };
      modeSel.addEventListener('change', () => {
        const lunarOn = modeSel.value === 'yearly_lunar';
        dateRow.style.display = lunarOn ? 'none' : '';
        lunarRow.style.display = lunarOn ? '' : 'none';
        if (lunarOn) syncDays();
      });
      lmSel.addEventListener('change', syncDays);
      if (isLunarMode) syncDays();
      toPicker(el.querySelector('[data-f-date]'));
      el.querySelector('[data-f-title]').focus();
    },
    footer: [
      { text: '取消', class: 'btn-ghost', onClick: (close) => close() },
      { text: isEdit ? '保存' : '添加', class: 'btn-primary', onClick: () => submit() },
    ],
  });
}
