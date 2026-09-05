'use strict';

// 费用台账（需求1）：全项目应收/未收/坏账总览
// 坏账项目只在这里呈现（2h），台账不再显示；首页合计应收/未收合计可跳转进来并自动带筛选

import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { fmt } from '../util/money.js';
import { toast } from '../components/toast.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

export async function load(params) {
  state.feesLedger = await api('/api/fees/ledger');
  // 从首页跳转时带筛选：#/fees?filter=unpaid / ?filter=receivable
  state.feeFilter = {
    bad: (params && params.bad) || 'all',        // all | 0 | 1
    unpaid: (params && params.unpaid) === '1',
    source: (params && params.source) || '',
  };
  if (params && params.filter === 'unpaid') state.feeFilter.unpaid = true;
  if (params && params.filter === 'receivable') state.feeFilter.unpaid = false;
}

function filtered() {
  const led = state.feesLedger || { items: [] };
  const f = state.feeFilter;
  // 这里只按"来源"筛；坏账是否纳入由 render 的 normal/bad 划分决定
  return led.items.filter((r) => (!f.source || r.source === f.source));
}

export function render(viewEl) {
  const led = state.feesLedger || { items: [], total: {}, normal: {}, bad: {}, sources: [] };
  const f = state.feeFilter;
  const all = filtered();

  // 接收年份统一筛选（作用于汇总卡 + 坏账 + 未收清列表）
  const yKey = (r) => String((r.entrust_date || '') || '').slice(0, 4) || String((r.created_at || '') || '').slice(0, 4) || '?';
  const years = [...new Set(all.map((r) => yKey(r)))].sort((a, b) => +b - +a);
  const activeYear = state.feeYear && years.includes(state.feeYear) ? state.feeYear : 'all';
  const base = (activeYear === 'all' ? all : all.filter((r) => yKey(r) === activeYear)).sort((a, b) => b.unpaid - a.unpaid);

  const bad = base.filter((r) => r.is_bad_debt);          // 坏账单独成行
  const normal = base.filter((r) => !r.is_bad_debt);      // 汇总不含坏账
  const topRows = normal.filter((r) => r.unpaid > 0);     // 未收清
  const settled = normal.filter((r) => r.unpaid <= 0);    // 已收清
  const sum = (k, list) => list.reduce((a, r) => a + r[k], 0);
  const n = { receivable: sum('receivable', normal), received: sum('received', normal), unpaid: sum('unpaid', normal) };
  const b = { receivable: sum('receivable', bad), received: sum('received', bad), unpaid: sum('unpaid', bad), count: bad.length };
  const shown = { receivable: sum('receivable', topRows), received: sum('received', topRows), unpaid: sum('unpaid', topRows) };

  const sourceOpts = ['<option value="">来源：全部</option>']
    .concat((led.sources || []).map((s) => `<option value="${esc(s)}"${f.source === s ? ' selected' : ''}>${esc(s)}</option>`)).join('');

  const rowHtml = (r) => `<tr>
    <td data-label="编号">${esc(r.code || '—')}</td>
    <td data-label="名称"><a class="link" href="#/projects/${r.id}">${esc(r.name)}</a></td>
    <td data-label="类型">${esc(r.project_type || '—')}</td>
    <td data-label="来源">${esc(r.source || '—')}</td>
    <td class="num" data-label="笔数">${r.fee_count}</td>
    <td class="num" data-label="应收">${r.receivable ? fmt(r.receivable) : '—'}</td>
    <td class="num" data-label="已收">${r.received ? fmt(r.received) : '—'}</td>
    <td class="num" data-label="未收" style="${r.unpaid > 0 ? 'color:var(--red);font-weight:500' : ''}">${r.receivable ? fmt(r.unpaid) : '—'}</td>
    <td data-label="标记">${r.is_bad_debt ? '<span class="badge gray">坏账</span>' : ''}${r.unpaid > 0 && !r.is_bad_debt ? '<span class="badge orange">未收清</span>' : ''}</td>
  </tr>`;

  const yearChips = `
    <div id="feeYearChips" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">
      <button type="button" class="yr-chip ${activeYear === 'all' ? 'on' : ''}" data-yr="all">全部</button>
      ${years.map((y) => `<button type="button" class="yr-chip ${y === activeYear ? 'on' : ''}" data-yr="${y}">${y}</button>`).join('')}
    </div>`;

  const viewBad = state.feeView === 'bad';
  const badCardHtml = `
    <div class="grid grid-4">
      <div class="card stat"><div class="stat-label">坏账应收</div><div class="stat-num">${fmt(b.receivable)}</div><div class="stat-sub">不含正常</div></div>
      <div class="card stat"><div class="stat-label">坏账已收</div><div class="stat-num">${fmt(b.received)}</div><div class="stat-sub">含正常</div></div>
      <div class="card stat"><div class="stat-label">坏账未收</div><div class="stat-num" style="color:var(--red)">${fmt(b.unpaid)}</div><div class="stat-sub">含正常</div></div>
      <div class="card stat"><div class="stat-label">坏账项目</div><div class="stat-num">${b.count} 个</div><div class="stat-sub">${years.length} 年可选</div></div>
    </div>
    <div class="card" style="margin-top:12px">
      <div class="card-head"><h2>坏账项目明细（${bad.length}）</h2></div>
      <div id="badList"></div>
    </div>`;

  viewEl.innerHTML = `
    <div style="display:flex;gap:8px;margin-bottom:12px">
      <button class="btn btn-sm ${!viewBad ? 'btn-primary' : ''}" data-fview="main">费用台账</button>
      <button class="btn btn-sm ${viewBad ? 'btn-primary' : ''}" data-fview="bad">坏账台账</button>
    </div>
    ${viewBad ? (yearChips + badCardHtml) : `
      <div class="card">
        <div class="card-head"><h2>费用汇总</h2></div>
        ${yearChips}
        <div class="grid grid-4">
          <div class="card stat"><div class="stat-label">合计应收</div><div class="stat-num">${fmt(n.receivable)}</div><div class="stat-sub">不含坏账</div></div>
          <div class="card stat"><div class="stat-label">已收合计</div><div class="stat-num">${fmt(n.received)}</div><div class="stat-sub">不含坏账</div></div>
          <div class="card stat"><div class="stat-label">未收合计</div><div class="stat-num" style="color:var(--red)">${fmt(n.unpaid)}</div><div class="stat-sub">不含坏账</div></div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h2>未收清费用台账</h2>
          <select class="input" data-ffeefilter="source" style="width:auto;min-height:36px">${sourceOpts}</select>
        </div>
        <div style="font-size:12px;color:var(--text-3);margin-bottom:6px">
          当前：${topRows.length} 个项目 · 应收 ${fmt(shown.receivable)} · 未收 <b style="color:var(--red)">${fmt(shown.unpaid)}</b>
        </div>
        <div class="table-wrap"><table class="table table-fees">
          <thead><tr>
            <th>编号</th><th>项目名称</th><th>类型</th><th>来源</th>
            <th class="num">费用笔数</th><th class="num">应收</th><th class="num">已收</th><th class="num">未收</th><th>标记</th>
          </tr></thead>
          <tbody>
            ${topRows.length ? topRows.map(rowHtml).join('') : '<tr><td colspan="9"><div class="empty">没有未收清的项目，全部已收清</div></td></tr>'}
          </tbody>
        </table></div>
      </div>

      <div class="card" style="margin-top:16px">
        <div class="card-head"><h2>已收清项目（${settled.length}）</h2></div>
        <div id="settledList"></div>
      </div>`}`;

  // 页内切换：费用台账 / 坏账台账
  viewEl.querySelectorAll('[data-fview]').forEach((btn) => btn.addEventListener('click', () => {
    state.feeView = btn.dataset.fview; refresh();
  }));
  // 汇总/坏账按年份筛选（限定在顶部全局筛选条内，避免与已收清内部年份切换冲突）
  const feeYrChips = viewEl.querySelector('#feeYearChips');
  if (feeYrChips) feeYrChips.querySelectorAll('[data-yr]').forEach((chip) => chip.addEventListener('click', () => {
    state.feeYear = chip.dataset.yr; refresh();
  }));
  viewEl.querySelectorAll('[data-ffeefilter]').forEach((el) => {
    const key = el.dataset.ffeefilter;
    el.addEventListener('change', () => { state.feeFilter[key] = el.value; refresh(); });
  });

  // 坏账项目明细：选中年份则平铺；"全部"时按年折叠、只展开最近一年
  if (viewBad) {
    const badList = viewEl.querySelector('#badList');
    const badRow = (r) => `<div class="hist-item">
      <span><a class="link" href="#/projects/${r.id}">${esc(r.name)}</a><span style="margin-left:8px;color:var(--text-3)">${esc(r.project_type || '—')}</span></span>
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
      badList.innerHTML = yrs.map((y, i) => `
        <div class="past-month">
          <div class="past-month-head" data-bmy="${y}"><span>${y} 年</span><span class="past-month-count">${byY[y].length} 个</span><span class="past-month-caret">${i === 0 ? '▾' : '▸'}</span></div>
          <div class="past-month-body ${i === 0 ? '' : 'hidden'}">${byY[y].map(badRow).join('')}</div>
        </div>`).join('');
      badList.querySelectorAll('.past-month-head').forEach((h) => h.addEventListener('click', () => {
        const body = h.nextElementSibling; const o = body.classList.contains('hidden');
        body.classList.toggle('hidden', !o); h.querySelector('.past-month-caret').textContent = o ? '▾' : '▸';
      }));
    }
  }

  // 已收清项目（仅费用台账页）按接收年份 chip 切换 + 月份分组
  if (!viewBad) {
    const settledList = viewEl.querySelector('#settledList');
    if (!settled.length) {
      settledList.innerHTML = `<div class="empty">暂无已收清项目</div>`;
    } else {
      const byYear = {};
      settled.forEach((r) => { const y = yKey(r); (byYear[y] = byYear[y] || []).push(r); });
      const years2 = Object.keys(byYear).sort((a, b) => +b - +a);
      let activeYear2 = years2[0];
      const renderSettled = () => {
        const recs = byYear[activeYear2] || [];
        const byM = {};
        recs.forEach((r) => { const ym = String(r.entrust_date || '').slice(0, 7) || String(r.created_at || '').slice(0, 7); (byM[ym] = byM[ym] || []).push(r); });
        const months = Object.keys(byM).sort((a, b) => b.localeCompare(a));
        settledList.innerHTML = `
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">
            ${years2.map((y) => `<button type="button" class="yr-chip ${y === activeYear2 ? 'on' : ''}" data-yr="${y}">${y}</button>`).join('')}
          </div>
          ${months.length ? months.map((ym) => `<div class="hist-month"><div class="hm-title">${ym}</div>${byM[ym].map((r) => `
            <div class="hist-item">
              <span><a class="link" href="#/projects/${r.id}" style="font-weight:600">${esc(r.name)}</a><span style="margin-left:8px;color:var(--text-3)">${esc(r.project_type || '—')}</span></span>
              <span class="badge green">已收清 · ${esc(r.received ? fmt(r.received) : '—')}</span>
            </div>`).join('')}</div>`).join('') : `<div class="empty">该年暂无已收清项目</div>`}`;
        settledList.querySelectorAll('[data-yr]').forEach((chip) => chip.addEventListener('click', () => { activeYear2 = chip.dataset.yr; renderSettled(); }));
      };
      renderSettled();
    }
  }
}
