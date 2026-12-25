'use strict';

// 费用台账：未收清 / 坏账 / 已收清 三页签
// 年份口径：委托时间（无委托时间用创建时间兜底）；收清/坏账年份分组同样按委托时间
// 金额来自「本人收费」及其他费用行；项目行点击直达项目详情「经办与费用」

import { api } from '../api.js';
import { srcFilterHtml, bindSrcFilter } from '../components/srcFilter.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { fmt } from '../util/money.js';
import { toast } from '../components/toast.js';
import { openDetailModal } from './projectDetail.js';
import { icon } from '../icons.js';

const refresh = () => window.__zj && window.__zj.refreshAll();
let srcPanelOpen = false;   // 来源面板是否保持展开（reload 重渲染后自动恢复）
let viewBound = false;      // #view 上的委托监听是否已绑定（防重复叠加）
let searchTimer = null;     // 搜索输入防抖
let restoreSearchFocus = false;

export async function load(params) {
  // 费用名称筛选走服务端（台账按项目聚合，前端无法按费用拆分不同名称）
  const fq = [];
  if (state.feeFilter && state.feeFilter.feeName) fq.push(`fee_name=${encodeURIComponent(state.feeFilter.feeName)}`);
  state.feesLedger = await api(`/api/fees/ledger${fq.length ? '?' + fq.join('&') : ''}`);
  if (!state.feeFilter || state.feeFilter.feeName === undefined) {
    state.feeFilter = {
      feeName: (state.feeFilter && state.feeFilter.feeName) || '',
      sourceCats: (state.feeFilter && state.feeFilter.sourceCats) || [],
      sourceNames: (state.feeFilter && state.feeFilter.sourceNames) || [],
    };
  }
  if (state.feeSearch === undefined) state.feeSearch = '';
  if (state.feeDue === undefined) state.feeDue = 'all';
  if (params && params.filter === 'unpaid') state.feeFilter.unpaid = true;
  if (params && params.filter === 'receivable') state.feeFilter.unpaid = false;
}

/** 年份键：委托时间优先，缺失时退到创建时间 */
function yearKey(r) {
  return String(r.entrust_date || '').slice(0, 4) || String(r.created_at || '').slice(0, 4) || '?';
}

function filtered() {
  const led = state.feesLedger || { items: [] };
  const f = state.feeFilter || {};
  const cats = f.sourceCats || [], names = f.sourceNames || [];
  const keyword = String(state.feeSearch || '').trim().toLowerCase();
  const dueFilter = state.feeDue || 'all';
  return led.items.filter((r) => {
    const inCat = cats.length
      ? (cats.includes(r.source_category) || (cats.includes('未分类') && !r.source_category))
      : true;
    if (!inCat) return false;
    if (names.length && !names.includes(r.source)) return false;
    if (keyword) {
      const hay = [r.code, r.name, r.project_type, r.source, r.source_category].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(keyword)) return false;
    }
    if (dueFilter === 'overdue' && !(r.due_days != null && r.due_days < 0)) return false;
    if (dueFilter === 'soon' && !(r.due_days != null && r.due_days >= 0 && r.due_days <= 7)) return false;
    if (dueFilter === 'unset' && r.due_days != null) return false;
    return true;
  });
}

function feeDueCell(r) {
  if (!r.next_due_date) return '<span class="fee-due-none">—</span>';
  const n = r.due_days;
  let badge = '';
  if (n != null && n < 0) badge = `<span class="badge red fee-due-badge">逾期 ${Math.abs(n)} 天</span>`;
  else if (n === 0) badge = '<span class="badge orange fee-due-badge">今天到期</span>';
  else if (n != null && n > 0 && n <= 7) badge = `<span class="badge orange fee-due-badge">${n} 天后</span>`;
  return `<span class="fee-due-box"><span class="fee-due-date">${esc(r.next_due_date)}</span>${badge}</span>`;
}

function statCard({ tone, ic, label, value, sub, action }) {
  const clickable = action ? ` data-goto-feeview="${action}" role="button" tabindex="0"` : '';
  return `<div class="fee-stat tone-${tone}${action ? ' is-clickable' : ''}"${clickable}>
    <span class="fee-stat-ic">${icon(ic, { size: 19, stroke: 1.9 })}</span>
    <div class="fee-stat-main">
      <div class="fee-stat-label">${esc(label)}</div>
      <div class="fee-stat-num">${value}</div>
      <div class="fee-stat-sub">${esc(sub || '')}</div>
    </div>
    ${action ? `<span class="fee-stat-arrow">${icon('chevR', { size: 16, stroke: 2 })}</span>` : ''}
  </div>`;
}

export function render(viewEl) {
  const led = state.feesLedger || { items: [], sources: [], sourceCats: [], feeNames: [], sourceCatMap: {} };
  const f = state.feeFilter || {};
  const selNames = f.sourceNames || [];
  const all = filtered();
  const viewBad = state.feeView === 'bad';
  const viewSettled = state.feeView === 'settled';

  // 年份筛选（委托时间）：作用于当前页签的汇总卡和列表
  const years = [...new Set(all.map((r) => yearKey(r)))].sort((a, b) => +b - +a);
  const activeYear = state.feeYear && years.includes(state.feeYear) ? state.feeYear : 'all';
  const base = (activeYear === 'all' ? all : all.filter((r) => yearKey(r) === activeYear)).sort((a, b) => b.unpaid - a.unpaid);

  const bad = base.filter((r) => r.is_bad_debt);
  const normal = base.filter((r) => !r.is_bad_debt);
  const topRows = normal.filter((r) => r.unpaid > 0);
  const settled = normal.filter((r) => r.unpaid <= 0);
  const sum = (k, list) => list.reduce((a, r) => a + r[k], 0);
  const n = { receivable: sum('receivable', normal), received: sum('received', normal), unpaid: sum('unpaid', normal) };
  const b = { receivable: sum('receivable', bad), received: sum('received', bad), unpaid: sum('unpaid', bad), count: bad.length };
  const shown = { receivable: sum('receivable', topRows), received: sum('received', topRows), unpaid: sum('unpaid', topRows) };
  const settledSum = { receivable: sum('receivable', settled), received: sum('received', settled) };
  const hasFilter = !!(String(state.feeSearch || '').trim() || state.feeDue !== 'all' || activeYear !== 'all'
    || selNames.length || f.feeName || (f.sourceCats || []).length);

  const rowHtml = (r) => `<tr class="fee-row" data-opendetail="${r.id}" data-opdetail-tab="ops" title="打开项目「经办与费用」">
    <td class="fee-code">${esc(r.code || '—')}</td>
    <td class="fee-name-cell"><a class="link fee-name-link" href="#/projects/${r.id}" data-opendetail="${r.id}" data-opdetail-tab="ops">${esc(r.name)}</a></td>
    <td class="fee-cell-ell" title="${esc(r.project_type || '—')}">${esc(r.project_type || '—')}</td>
    <td class="fee-cell-ell" title="${esc((r.source_category || '') + (r.source ? (r.source_category ? '·' : '') + r.source : ''))}">${esc(r.source_category || '')}${r.source ? (r.source_category ? '·' : '') + esc(r.source) : ''}</td>
    <td class="num num-ctr">${r.fee_count}</td>
    <td class="num">${r.receivable ? fmt(r.receivable) : '—'}</td>
    <td class="num">${r.received ? fmt(r.received) : '—'}</td>
    <td class="num${r.unpaid > 0 ? ' fee-unpaid-num' : ''}">${r.receivable ? fmt(r.unpaid) : '—'}</td>
    <td class="fee-due-td">${feeDueCell(r)}</td>
    <td class="fee-lastpay">${r.last_pay_date ? esc(String(r.last_pay_date).slice(0, 10)) : '—'}</td>
  </tr>`;

  const feeTable = (rows) => `<div class="table-wrap fee-table-wrap"><table class="table table-fees">
    <thead><tr>
      <th>编号</th><th>项目名称</th><th>类型</th><th>来源</th>
      <th class="num num-ctr">费用笔数</th><th class="num">应收</th><th class="num">已收</th><th class="num">未收</th>
      <th>最近到期</th><th>最近收款</th>
    </tr></thead>
    <tbody>${rows.map(rowHtml).join('')}</tbody>
  </table></div>`;

  // 来源名称 → 类别映射（用后端全量映射，避免筛选后变「未分类」）
  const catOf = Object.assign({}, led.sourceCatMap || {});
  (led.items || []).forEach((r) => { if (r.source && catOf[r.source] === undefined) catOf[r.source] = r.source_category || '未分类'; });
  const SELF = '本人收费';
  const feeNamesSorted = (led.feeNames || []).slice().sort((a, b) => {
    if (a === SELF) return -1;
    if (b === SELF) return 1;
    return a.localeCompare(b, 'zh-CN');
  });
  const feeNameOpts = ['<option value="">费用名称：全部</option>']
    .concat(feeNamesSorted.map((n) => `<option value="${esc(n)}"${f.feeName === n ? ' selected' : ''}>${esc(n)}</option>`)).join('');
  const yearOpts = ['<option value="all">委托年份：全部</option>']
    .concat(years.map((y) => `<option value="${y}"${activeYear === y ? ' selected' : ''}>${y} 年</option>`)).join('');
  const dueVal = state.feeDue || 'all';
  const dueOpts = [
    ['all', '到期：全部'],
    ['overdue', '已逾期'],
    ['soon', '7 天内到期'],
    ['unset', '未设到期日'],
  ].map(([v, t]) => `<option value="${v}"${dueVal === v ? ' selected' : ''}>${t}</option>`).join('');

  const showExpand = (viewBad || viewSettled) && activeYear === 'all' && (viewBad ? bad.length : settled.length) > 0;
  const filterBar = `
    <div class="card fee-filter-card">
      <div class="fee-filter-head">
        <span class="fee-filter-title">筛选</span>
        <span class="fee-filter-tip">年份按委托时间 · 最近到期取未收清费用最早的约定收款日</span>
      </div>
      <div class="ledger-filters fee-filter-row">
        <div class="fee-search-wrap">${icon('search', { size: 16, stroke: 1.9 })}<input id="feeSearch" class="input fee-search" type="search" placeholder="搜索项目 / 编号 / 来源" value="${esc(state.feeSearch || '')}" autocomplete="off"></div>
        <select class="filter-sel" data-feefilter="year" title="按委托年份筛选">${yearOpts}</select>
        <select class="filter-sel" data-feedue="due" title="按最近到期状态筛选">${dueOpts}</select>
        <select class="filter-sel" data-ffeefilter="feeName" title="按费用名称筛选（本人收费 / 其他名称）">${feeNameOpts}</select>
        ${srcFilterHtml({ names: led.sources || [], catOf, selected: selNames })}
        ${showExpand ? `<button class="btn btn-sm" data-yexpand>${state.yearsExpanded === true ? '全部收缩' : '全部展开'}</button>` : ''}
        <button class="btn btn-sm" id="clearFeeFilter">清除筛选</button>
      </div>
    </div>`;

  const countOf = (list) => list.length;
  const tabBtn = (key, label, cnt, on) => `<button class="wk-tab fee-tab${on ? ' on' : ''}" data-fview="${key}"><span>${label}</span><span class="fee-tab-count">${cnt}</span></button>`;
  const tabs = `
    <div class="wk-tabs fee-tabs">
      ${tabBtn('main', '未收清', countOf(topRows), !viewBad && !viewSettled)}
      ${tabBtn('bad', '坏账', countOf(bad), viewBad)}
      ${tabBtn('settled', '已收清', countOf(settled), viewSettled)}
    </div>`;

  const feeHead = `
    <div class="wk-pagehead fees-pagehead">
      <div class="wk-ic">${icon('fees', { size: 22 })}</div>
      <div><div class="wk-tit">费用台账</div><div class="wk-desc">项目费用收支 · 按委托时间查看未收、坏账与已收清</div></div>
      <div class="wk-ops">
        <button class="btn btn-sm" data-fee-refresh>${icon('refresh')}<span>刷新</span></button>
      </div>
    </div>`;

  const mainStats = `<div class="wk-stat-row fee-stat-grid">
    ${statCard({ tone: 'blue', ic: 'money', label: '合计应收', value: fmt(n.receivable), sub: '不含坏账' })}
    ${statCard({ tone: 'green', ic: 'check', label: '已收合计', value: fmt(n.received), sub: '不含坏账' })}
    ${statCard({ tone: 'red', ic: 'alert', label: '未收合计', value: `<span class="fee-num-red">${fmt(n.unpaid)}</span>`, sub: '不含坏账' })}
    ${statCard({ tone: 'orange', ic: 'archive', label: '坏账未收', value: fmt(b.unpaid), sub: `${b.count} 个坏账`, action: 'bad' })}
  </div>`;
  const badStats = `<div class="wk-stat-row fee-stat-grid">
    ${statCard({ tone: 'blue', ic: 'money', label: '坏账应收', value: fmt(b.receivable), sub: `${b.count} 个坏账项目` })}
    ${statCard({ tone: 'green', ic: 'check', label: '坏账已收', value: fmt(b.received), sub: '已收流水合计' })}
    ${statCard({ tone: 'red', ic: 'alert', label: '坏账未收', value: `<span class="fee-num-red">${fmt(b.unpaid)}</span>`, sub: `${b.count} 个坏账项目` })}
    ${statCard({ tone: 'orange', ic: 'file', label: '坏账项目', value: `${b.count}<small> 个</small>`, sub: '不含正常项目' })}
  </div>`;
  const settledStats = `<div class="wk-stat-row fee-stat-grid fee-stat-grid-3">
    ${statCard({ tone: 'blue', ic: 'money', label: '收清应收', value: fmt(settledSum.receivable), sub: '已收清项目合计' })}
    ${statCard({ tone: 'green', ic: 'check', label: '收清已收', value: fmt(settledSum.received), sub: '已全部收回' })}
    ${statCard({ tone: 'teal', ic: 'file', label: '收清项目', value: `${settled.length}<small> 个</small>`, sub: '按委托时间归档' })}
  </div>`;

  const mainHtml = `
    <div class="card fee-list-card">
      <div class="card-head"><h2>未收清项目</h2><span class="fee-list-count">${topRows.length} 个</span></div>
      <div class="fee-list-sub">当前范围：应收 ${fmt(shown.receivable)} · 已收 ${fmt(shown.received)} · 未收 <b class="fee-unpaid-num">${fmt(shown.unpaid)}</b></div>
      ${topRows.length
        ? feeTable(topRows)
        : `<div class="empty">${hasFilter ? '当前筛选下没有未收清项目' : '没有未收清的项目，全部已收清'}</div>`}
    </div>`;
  const badCardHtml = `
    <div class="card fee-list-card">
      <div class="card-head"><h2>坏账项目</h2><span class="fee-list-count">${bad.length} 个</span></div>
      <div id="badList"></div>
    </div>`;
  const settledHtml = `
    <div class="card fee-list-card">
      <div class="card-head"><h2>已收清项目</h2><span class="fee-list-count">${settled.length} 个</span></div>
      <div id="settledList"></div>
    </div>`;

  const statBar = viewBad ? badStats : (viewSettled ? settledStats : mainStats);
  viewEl.innerHTML = `<div class="wk-view fees-view">${feeHead + tabs + statBar + filterBar + (viewBad ? badCardHtml : (viewSettled ? settledHtml : mainHtml))}</div>`;

  // ---------- 事件 ----------
  viewEl.querySelectorAll('[data-fview]').forEach((btn) => btn.addEventListener('click', () => {
    state.feeView = btn.dataset.fview; refresh();
  }));
  const feeRf = viewEl.querySelector('[data-fee-refresh]');
  if (feeRf) feeRf.addEventListener('click', async () => {
    state.feeFilter = { feeName: '', sourceCats: [], sourceNames: [] };
    state.feeYear = 'all';
    state.feeDue = 'all';
    state.feeSearch = '';
    await load(); refresh();
    toast('已刷新');
  });
  const yexpand = viewEl.querySelector('[data-yexpand]');
  if (yexpand) yexpand.addEventListener('click', () => { state.yearsExpanded = state.yearsExpanded !== true; refresh(); });
  const clearFeeBtn = viewEl.querySelector('#clearFeeFilter');
  if (clearFeeBtn) clearFeeBtn.addEventListener('click', async () => {
    state.feeFilter = { feeName: '', sourceCats: [], sourceNames: [] };
    state.feeYear = 'all';
    state.feeDue = 'all';
    state.feeSearch = '';
    await load(); refresh();
  });
  viewEl.querySelectorAll('[data-feefilter]').forEach((el) => {
    el.addEventListener('change', () => { state.feeYear = el.value; refresh(); });
  });
  viewEl.querySelectorAll('[data-feedue]').forEach((el) => {
    el.addEventListener('change', () => { state.feeDue = el.value; refresh(); });
  });
  viewEl.querySelectorAll('[data-ffeefilter]').forEach((el) => {
    el.addEventListener('change', () => { state.feeFilter.feeName = el.value; load().then(refresh); });
  });
  const searchEl = viewEl.querySelector('#feeSearch');
  if (searchEl) {
    searchEl.addEventListener('input', () => {
      state.feeSearch = searchEl.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { restoreSearchFocus = true; refresh(); }, 240);
    });
    searchEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        clearTimeout(searchTimer);
        state.feeSearch = searchEl.value;
        restoreSearchFocus = true;
        refresh();
      }
    });
  }
  viewEl.querySelectorAll('[data-goto-feeview]').forEach((el) => {
    const go = () => { state.feeView = el.dataset.gotoFeeview; refresh(); };
    el.addEventListener('click', go);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
  bindSrcFilter({
    wrap: viewEl.querySelector('.src-wrap'),
    open: srcPanelOpen,
    onToggle: (v) => { srcPanelOpen = v; },
    onChange: (act) => {
      const nset = new Set(state.feeFilter.sourceNames || []);
      if (act.clear) { state.feeFilter.sourceCats = []; state.feeFilter.sourceNames = []; }
      else if (act.toggleCat) {
        const allOn = act.toggleCat.every((s) => nset.has(s));
        act.toggleCat.forEach((s) => (allOn ? nset.delete(s) : nset.add(s)));
        state.feeFilter.sourceNames = [...nset];
      } else if (act.toggleName) {
        if (act.checked) nset.add(act.toggleName); else nset.delete(act.toggleName);
        state.feeFilter.sourceNames = [...nset];
      }
      refresh();
    },
  });

  // 弹窗详情：行/项目名点击都直达「经办与费用」
  if (!viewBound) {
    viewBound = true;
    viewEl.addEventListener('click', (e) => {
      // #view 是跨页面复用的，委托监听必须限定在费用台账页面与自己的根节点内，
      // 否则离开费用页后仍会拦 `[data-opendetail]`（如项目台账点状态也会被它打开详情）。
      if (!state.route || state.route.name !== 'fees') return;
      if (!e.target.closest || !e.target.closest('.fees-view')) return;
      const a = e.target.closest('[data-opendetail]');
      if (a) { e.preventDefault(); openDetailModal(a.dataset.opendetail, a.dataset.opdetailTab || 'overview'); }
    });
  }

  const openFirst = state.yearsExpanded !== false; // 默认展开最近一年，点「全部收缩」后全收起
  const isOpen = (idx) => state.yearsExpanded === true || (openFirst && idx === 0);
  const bindYearToggles = (root) => {
    root.querySelectorAll('.past-month-head').forEach((h) => h.addEventListener('click', () => {
      const body = h.nextElementSibling; const o = body.classList.contains('hidden');
      body.classList.toggle('hidden', !o); h.classList.toggle('open', o);
    }));
  };
  const yearGroupHtml = (y, rows, idx, inner) => {
    const open = isOpen(idx);
    return `<div class="past-month fee-year-group">
      <div class="past-month-head ${open ? 'open' : ''}" data-fmy="${esc(y)}"><span>${esc(y)} 年</span><span class="past-month-count">${rows.length} 个</span><span class="past-month-caret">${icon('chevD', { size: 16, stroke: 2 })}</span></div>
      <div class="past-month-body ${open ? '' : 'hidden'}">${inner(rows)}</div>
    </div>`;
  };
  const flatTable = (rows) => `<div class="fee-single-group">${feeTable(rows)}</div>`;

  if (viewBad) {
    const badList = viewEl.querySelector('#badList');
    if (!bad.length) {
      badList.innerHTML = `<div class="empty">${hasFilter ? '当前筛选下没有坏账项目' : '该范围内暂无坏账项目'}</div>`;
    } else if (activeYear !== 'all') {
      badList.innerHTML = flatTable(bad);
    } else {
      const byY = {};
      bad.forEach((r) => { const y = yearKey(r); (byY[y] = byY[y] || []).push(r); });
      const yrs = Object.keys(byY).sort((a, b) => +b - +a);
      badList.innerHTML = yrs.map((y, idx) => yearGroupHtml(y, byY[y], idx, feeTable)).join('');
      bindYearToggles(badList);
    }
  }

  if (viewSettled) {
    const settledList = viewEl.querySelector('#settledList');
    if (!settled.length) {
      settledList.innerHTML = `<div class="empty">${hasFilter ? '当前筛选下没有已收清项目' : '该范围内暂无已收清项目'}</div>`;
    } else {
      const byY = {};
      settled.forEach((r) => { const y = yearKey(r); (byY[y] = byY[y] || []).push(r); });
      const yearsShown = activeYear === 'all' ? Object.keys(byY).sort((a, b) => +b - +a) : [activeYear].filter((y) => byY[y]);
      const byMonth = (recs) => {
        const byM = {};
        recs.forEach((r) => { const ym = String(r.entrust_date || '').slice(0, 7) || String(r.created_at || '').slice(0, 7); (byM[ym] = byM[ym] || []).push(r); });
        return Object.keys(byM).sort((a, b) => b.localeCompare(a)).map((ym) => `<div class="fee-month-group"><div class="hm-title">${esc(ym)}</div>${feeTable(byM[ym])}</div>`).join('');
      };
      if (activeYear !== 'all') {
        // 选中年份时按月分组（保持按委托时间口径）
        settledList.innerHTML = `<div class="fee-single-group">${byMonth(settled)}</div>`;
      } else {
        settledList.innerHTML = yearsShown.map((y, idx) => yearGroupHtml(y, byY[y], idx, byMonth)).join('');
        bindYearToggles(settledList);
      }
    }
  }

  // 搜索重绘后恢复输入光标
  if (restoreSearchFocus) {
    const se = viewEl.querySelector('#feeSearch');
    if (se) { se.focus(); const len = se.value.length; try { se.setSelectionRange(len, len); } catch { /* ignore */ } }
    restoreSearchFocus = false;
  }
}
