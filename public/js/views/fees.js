'use strict';

// 费用台账：费用汇总 / 坏账台账 / 收清台账 三页签
// 费用名称 + 来源多选筛选；本人收费卡片（本人 = 费用名称「本人收费」，经手人字段已废除）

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
  if (params && params.filter === 'unpaid') state.feeFilter.unpaid = true;
  if (params && params.filter === 'receivable') state.feeFilter.unpaid = false;
}

function filtered() {
  const led = state.feesLedger || { items: [] };
  const f = state.feeFilter || {};
  const cats = f.sourceCats || [], names = f.sourceNames || [];
  return led.items.filter((r) => {
    const inCat = cats.length
      ? (cats.includes(r.source_category) || (cats.includes('未分类') && !r.source_category))
      : true;
    if (!inCat) return false;
    if (names.length && !names.includes(r.source)) return false;
    return true;
  });
}

export function render(viewEl) {
  const led = state.feesLedger || { items: [], total: {}, normal: {}, bad: {}, sources: [], sourceCats: [], feeNames: [], me: {} };
  const f = state.feeFilter || {};
  const selCats = f.sourceCats || [];
  const selNames = f.sourceNames || [];
  const all = filtered();

  // 接收年份统一筛选（作用于汇总卡 + 坏账 + 未收清列表）
  const yKey = (r) => String((r.entrust_date || '') || '').slice(0, 4) || String((r.created_at || '') || '').slice(0, 4) || '?';
  const years = [...new Set(all.map((r) => yKey(r)))].sort((a, b) => +b - +a);
  const activeYear = state.feeYear && years.includes(state.feeYear) ? state.feeYear : 'all';
  const base = (activeYear === 'all' ? all : all.filter((r) => yKey(r) === activeYear)).sort((a, b) => b.unpaid - a.unpaid);

  const bad = base.filter((r) => r.is_bad_debt);
  const normal = base.filter((r) => !r.is_bad_debt);
  const topRows = normal.filter((r) => r.unpaid > 0);
  const settled = normal.filter((r) => r.unpaid <= 0);
  const sum = (k, list) => list.reduce((a, r) => a + r[k], 0);
  const n = { receivable: sum('receivable', normal), received: sum('received', normal), unpaid: sum('unpaid', normal) };
  const b = { receivable: sum('receivable', bad), received: sum('received', bad), unpaid: sum('unpaid', bad), count: bad.length };
  const shown = { receivable: sum('receivable', topRows), received: sum('received', topRows), unpaid: sum('unpaid', topRows) };

  const rowHtml = (r) => `<tr>
    <td data-label="编号">${esc(r.code || '—')}</td>
    <td data-label="名称"><a class="link" href="#/projects/${r.id}" data-opendetail="${r.id}">${esc(r.name)}</a></td>
    <td data-label="类型">${esc(r.project_type || '—')}</td>
    <td data-label="来源">${esc(r.source_category || '')}${r.source ? (r.source_category ? '·' : '') + esc(r.source) : ''}</td>
    <td class="num num-ctr" data-label="笔数">${r.fee_count}</td>
    <td class="num" data-label="应收">${r.receivable ? fmt(r.receivable) : '—'}</td>
    <td class="num" data-label="已收">${r.received ? fmt(r.received) : '—'}</td>
    <td class="num" data-label="未收" style="${r.unpaid > 0 ? 'color:var(--red);font-weight:500' : ''}">${r.receivable ? fmt(r.unpaid) : '—'}</td>
    <td data-label="上次流水">${r.last_pay_date ? esc(String(r.last_pay_date).slice(0, 10)) : '—'}</td>
  </tr>`;

  // ---------- 筛选工具栏（时间 + 费用名称 + 来源多选） ----------
  // 来源名称 → 类别映射（用后端全量映射，避免筛选后变「未分类」）
  const catOf = Object.assign({}, led.sourceCatMap || {});
  (led.items || []).forEach((r) => { if (r.source && catOf[r.source] === undefined) catOf[r.source] = r.source_category || '未分类'; });
  // 费用名称：本人收费固定排「全部」后第一行，其余按 A~Z（拼音）排序
  const SELF = '本人收费';
  const feeNamesSorted = (led.feeNames || []).slice().sort((a, b) => {
    if (a === SELF) return -1;
    if (b === SELF) return 1;
    return a.localeCompare(b, 'zh-CN');
  });
  const feeNameOpts = ['<option value="">费用名称：全部</option>']
    .concat(feeNamesSorted.map((n) => `<option value="${esc(n)}"${f.feeName === n ? ' selected' : ''}>${esc(n)}</option>`)).join('');
  // 时间筛选下拉（默认全部，展开显示各接收年份）；放最左边，三个页签共用。单一年份时不单独列年份
  const yearOpts = ['<option value="all">时间：全部</option>']
    .concat(years.length > 1
      ? years.map((y) => `<option value="${y}"${activeYear === y ? ' selected' : ''}>${y} 年</option>`)
      : []).join('');

  const filterBar = `
    <div class="card" style="margin-bottom:12px">
      <div class="ledger-filters" style="margin-bottom:0">
        <select class="filter-sel" data-feefilter="year" title="按接收年份筛选">${yearOpts}</select>
        <select class="filter-sel" data-ffeefilter="feeName" title="按费用名称筛选（本人收费 / 其他名称）">${feeNameOpts}</select>
        ${srcFilterHtml({ names: led.sources || [], catOf, selected: selNames })}
        ${(state.feeView === 'bad' || state.feeView === 'settled') ? `<button class="btn btn-sm" data-yexpand>${state.yearsExpanded ? '全部收缩' : '全部展开'}</button>` : ''}
        <button class="btn btn-sm" id="clearFeeFilter">清除筛选</button>
      </div>
    </div>`;

  // ---------- 页签 ----------
  const viewBad = state.feeView === 'bad';
  const viewSettled = state.feeView === 'settled';
  const feeHead = `
    <div class="wk-pagehead">
      <div class="wk-ic" style="background:var(--green-soft,#E4F2E6);color:#2E7D43">${icon('fees')}</div>
      <div><div class="wk-tit">费用台账</div><div class="wk-desc">项目费用收支 · 按年归档</div></div>
      <div class="wk-ops">
        <button class="btn btn-sm" data-fee-refresh>${icon('refresh')}<span>刷新</span></button>
      </div>
    </div>`;
  const tabs = `
    <div class="wk-tabs">
      <button class="wk-tab ${!viewBad && !viewSettled ? 'on' : ''}" data-fview="main">费用台账</button>
      <button class="wk-tab ${viewBad ? 'on' : ''}" data-fview="bad">坏账台账</button>
      <button class="wk-tab ${viewSettled ? 'on' : ''}" data-fview="settled">收清台账</button>
    </div>`;

  const yearSub = activeYear === 'all' ? '全部年份' : `${activeYear} 年`;

  // 收清合计：跟着时间/来源/费用名称筛选汇总
  const settledSum = { receivable: sum('receivable', settled), received: sum('received', settled) };

  // ---------- 统计卡片（放在筛选框上方，与项目台账布局一致） ----------
  const mainStatBar = `
    <div class="wk-stat-row" style="grid-template-columns:repeat(3,1fr);margin-bottom:12px">
      <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--primary-soft);color:var(--primary-dark)">${icon('money')}</span><div><div class="wk-stat-num">${fmt(n.receivable)}</div><div class="wk-stat-lbl">合计应收</div></div></div>
      <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--green-bg);color:var(--green)">${icon('check')}</span><div><div class="wk-stat-num">${fmt(n.received)}</div><div class="wk-stat-lbl">已收合计</div></div></div>
      <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--red-bg);color:var(--red)">${icon('alert')}</span><div><div class="wk-stat-num" style="color:var(--red)">${fmt(n.unpaid)}</div><div class="wk-stat-lbl">未收合计</div></div></div>
    </div>`;

  const badStatBar = `
    <div class="wk-stat-row" style="margin-bottom:12px">
      <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--primary-soft);color:var(--primary-dark)">${icon('money')}</span><div><div class="wk-stat-num">${fmt(b.receivable)}</div><div class="wk-stat-lbl">坏账应收</div></div></div>
      <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--green-bg);color:var(--green)">${icon('check')}</span><div><div class="wk-stat-num">${fmt(b.received)}</div><div class="wk-stat-lbl">坏账已收</div></div></div>
      <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--red-bg);color:var(--red)">${icon('alert')}</span><div><div class="wk-stat-num" style="color:var(--red)">${fmt(b.unpaid)}</div><div class="wk-stat-lbl">坏账未收</div></div></div>
      <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--bg-2);color:var(--text-2)">${icon('file')}</span><div><div class="wk-stat-num">${b.count}<small> 个</small></div><div class="wk-stat-lbl">坏账项目</div></div></div>
    </div>`;

  const settledStatBar = `
    <div class="wk-stat-row" style="grid-template-columns:repeat(3,1fr);margin-bottom:12px">
      <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--primary-soft);color:var(--primary-dark)">${icon('money')}</span><div><div class="wk-stat-num">${fmt(settledSum.receivable)}</div><div class="wk-stat-lbl">收清应收</div></div></div>
      <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--green-bg);color:var(--green)">${icon('check')}</span><div><div class="wk-stat-num">${fmt(settledSum.received)}</div><div class="wk-stat-lbl">收清已收</div></div></div>
      <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--bg-2);color:var(--text-2)">${icon('file')}</span><div><div class="wk-stat-num">${settled.length}<small> 个</small></div><div class="wk-stat-lbl">收清项目</div></div></div>
    </div>`;

  const statBar = viewBad ? badStatBar : (viewSettled ? settledStatBar : mainStatBar);

  // ---------- 内容区（表格/明细，不含统计卡） ----------
  const badCardHtml = `
    <div class="card" style="margin-top:12px">
      <div class="card-head"><h2>坏账项目明细</h2></div>
      <div id="badList"></div>
    </div>`;

  const mainHtml = `
    <div class="card" style="margin-top:12px">
      <div class="card-head"><h2>未收清费用台账</h2></div>
      <div style="font-size:12px;color:var(--text-3);margin-bottom:6px">
        当前：${topRows.length} 个项目 · 应收 ${fmt(shown.receivable)} · 未收 <b style="color:var(--red)">${fmt(shown.unpaid)}</b>
      </div>
      <div class="table-wrap"><table class="table table-fees">
        <thead><tr>
          <th>编号</th><th>项目名称</th><th>类型</th><th>来源</th>
          <th class="num num-ctr">费用笔数</th><th class="num">应收</th><th class="num">已收</th><th class="num">未收</th><th>上次流水</th>
        </tr></thead>
        <tbody>
          ${topRows.length ? topRows.map(rowHtml).join('') : '<tr><td colspan="9"><div class="empty">没有未收清的项目，全部已收清</div></td></tr>'}
        </tbody>
      </table></div>
    </div>`;

  // 收清合计：跟着时间/来源/费用名称筛选汇总（已在上方定义 settledSum）
  const settledHtml = `
    <div id="settledList" style="margin-top:12px"></div>`;

  viewEl.innerHTML = `<div class="wk-view">${feeHead + tabs + statBar + filterBar + (viewBad ? badCardHtml : (viewSettled ? settledHtml : mainHtml))}</div>`;

  // ---------- 事件 ----------
  viewEl.querySelectorAll('[data-fview]').forEach((btn) => btn.addEventListener('click', () => {
    state.feeView = btn.dataset.fview; refresh();
  }));

  // 刷新按钮：复位筛选并重载
  const feeRf = viewEl.querySelector('[data-fee-refresh]');
  if (feeRf) feeRf.addEventListener('click', async () => {
    state.feeFilter = { feeName: '', sourceCats: [], sourceNames: [] };
    state.feeYear = 'all';
    await load(); refresh();
    toast('已刷新');
  });

  // 全部展开/收缩（坏账/收清台账的年份分组）
  const yexpand = viewEl.querySelector('[data-yexpand]');
  if (yexpand) yexpand.addEventListener('click', () => { state.yearsExpanded = !state.yearsExpanded; refresh(); });

  // 清除所有筛选：一键恢复默认
  const clearFeeBtn = viewEl.querySelector('#clearFeeFilter');
  if (clearFeeBtn) clearFeeBtn.addEventListener('click', async () => {
    state.feeFilter = { feeName: '', sourceCats: [], sourceNames: [] };
    state.feeYear = 'all';
    await load(); refresh();
  });

  // 时间筛选（接收年份）：前端过滤，切年份即重画（费用名称才需重拉服务端）
  viewEl.querySelectorAll('[data-feefilter]').forEach((el) => {
    el.addEventListener('change', () => { state.feeYear = el.value; refresh(); });
  });

  // 费用名称筛选：重拉服务端
  viewEl.querySelectorAll('[data-ffeefilter]').forEach((el) => {
    el.addEventListener('change', () => { state.feeFilter[el.dataset.ffeefilter] = el.value; load().then(refresh); });
  });
  // 来源下拉面板（浮层挂在 body 上）
  bindSrcFilter({
    wrap: viewEl.querySelector('.src-wrap'),
    open: srcPanelOpen,
    onToggle: (v) => { srcPanelOpen = v; },
    onChange: (act) => {
      const nset = new Set(state.feeFilter.sourceNames || []);
      if (act.clear) { state.feeFilter.sourceCats = []; state.feeFilter.sourceNames = []; }
      else if (act.toggleCat) {
        const all = act.toggleCat.every((s) => nset.has(s));
        act.toggleCat.forEach((s) => (all ? nset.delete(s) : nset.add(s)));
        state.feeFilter.sourceNames = [...nset];
      } else if (act.toggleName) {
        if (act.checked) nset.add(act.toggleName); else nset.delete(act.toggleName);
        state.feeFilter.sourceNames = [...nset];
      }
      refresh();
    },
  });

  // 弹窗详情：点项目名弹开（委托事件，覆盖坏账/收清异步渲染的内容）
  if (!viewBound) {
    viewBound = true;
    viewEl.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('[data-opendetail]');
      if (a) { e.preventDefault(); openDetailModal(a.dataset.opendetail); }
    });
  }

  // 坏账项目明细：选中年份则平铺；"全部"时按年折叠、只展开最近一年
  if (viewBad) {
    const badList = viewEl.querySelector('#badList');
    const badRow = (r) => `<div class="hist-item">
      <span><a class="link" href="#/projects/${r.id}" data-opendetail="${r.id}">${esc(r.name)}</a><span style="margin-left:8px;color:var(--text-3)">${esc(r.project_type || '—')}</span></span>
      <span style="color:var(--text-3);font-size:12px">应收 ${fmt(r.receivable)} · 已收 ${fmt(r.received)} · 未收 <b style="color:var(--red)">${fmt(r.unpaid)}</b></span>
    </div>`;
    if (!bad.length) {
      badList.innerHTML = `<div class="empty">该范围内暂无坏账项目</div>`;
    } else if (activeYear !== 'all') {
      badList.innerHTML = bad.map(badRow).join('');
    } else {
      const byY = {};
      bad.forEach((r) => { const y = yKey(r); (byY[y] = byY[y] || []).push(r); });
      const yrs = Object.keys(byY).sort((a, b) => +b - +a);
      const exp = !!state.yearsExpanded;
      badList.innerHTML = yrs.map((y) => `
        <div class="past-month">
          <div class="past-month-head" data-bmy="${y}"><span>${y} 年</span><span class="past-month-count">${byY[y].length} 个</span><span class="past-month-caret">${exp ? '▾' : '▸'}</span></div>
          <div class="past-month-body ${exp ? '' : 'hidden'}">${byY[y].map(badRow).join('')}</div>
        </div>`).join('');
      badList.querySelectorAll('.past-month-head').forEach((h) => h.addEventListener('click', () => {
        const body = h.nextElementSibling; const o = body.classList.contains('hidden');
        body.classList.toggle('hidden', !o); h.querySelector('.past-month-caret').textContent = o ? '▾' : '▸';
      }));
    }
  }

  // 收清台账：跟随顶部时间下拉；"全部"时按年份分组平铺，选某年只显示该年
  if (viewSettled) {
    const settledList = viewEl.querySelector('#settledList');
    if (!settled.length) {
      settledList.innerHTML = `<div class="empty">暂无已收清项目</div>`;
    } else {
      const byYear = {};
      settled.forEach((r) => { const y = yKey(r); (byYear[y] = byYear[y] || []).push(r); });
      const yearsShown = (activeYear === 'all'
        ? Object.keys(byYear).sort((a, b) => +b - +a)
        : [activeYear]).filter((y) => byYear[y]);
      const monthBlock = (recs) => {
        const byM = {};
        recs.forEach((r) => { const ym = String(r.entrust_date || '').slice(0, 7) || String(r.created_at || '').slice(0, 7); (byM[ym] = byM[ym] || []).push(r); });
        return Object.keys(byM).sort((a, b) => b.localeCompare(a)).map((ym) => `<div class="hist-month"><div class="hm-title">${ym}</div>${byM[ym].map((r) => `
          <div class="hist-item">
            <span><a class="link" href="#/projects/${r.id}" data-opendetail="${r.id}" style="font-weight:600">${esc(r.name)}</a><span style="margin-left:8px;color:var(--text-3)">${esc(r.project_type || '—')}</span></span>
            <span class="badge green">已收清 · ${esc(r.received ? fmt(r.received) : '—')}</span>
          </div>`).join('')}</div>`).join('');
      };
      const exp = !!state.yearsExpanded;
      settledList.innerHTML = yearsShown.map((y) => `
        <div class="past-month">
          <div class="past-month-head" data-bmy="${y}"><span>${y} 年</span><span class="past-month-count">${byYear[y].length} 个</span><span class="past-month-caret">${exp ? '▾' : '▸'}</span></div>
          <div class="past-month-body ${exp ? '' : 'hidden'}">${monthBlock(byYear[y])}</div>
        </div>`).join('') || `<div class="empty">该范围内暂无已收清项目</div>`;
      settledList.querySelectorAll('.past-month-head').forEach((h) => h.addEventListener('click', () => {
        const body = h.nextElementSibling; const o = body.classList.contains('hidden');
        body.classList.toggle('hidden', !o); h.querySelector('.past-month-caret').textContent = o ? '▾' : '▸';
      }));
    }
  }
}