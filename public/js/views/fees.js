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
  return led.items.filter((r) =>
    (f.bad === 'all' || String(r.is_bad_debt ? 1 : 0) === f.bad) &&
    (!f.unpaid || r.unpaid > 0) &&
    (!f.source || r.source === f.source));
}

export function render(viewEl) {
  const led = state.feesLedger || { items: [], total: {}, normal: {}, bad: {}, sources: [] };
  const f = state.feeFilter;
  const rows = filtered().slice().sort((a, b) => b.unpaid - a.unpaid);
  const sum = (k, list) => list.reduce((a, r) => a + r[k], 0);
  const shown = { receivable: sum('receivable', rows), received: sum('received', rows), unpaid: sum('unpaid', rows) };

  const sourceOpts = ['<option value="">来源：全部</option>']
    .concat((led.sources || []).map((s) => `<option value="${esc(s)}"${f.source === s ? ' selected' : ''}>${esc(s)}</option>`)).join('');

  viewEl.innerHTML = `
    <div class="grid grid-4">
      <div class="card stat"><div class="stat-label">合计应收</div><div class="stat-num">${fmt(led.total.receivable || 0)}</div>
        <div class="stat-sub">其中坏账 ${fmt((led.bad && led.bad.receivable) || 0)}</div></div>
      <div class="card stat"><div class="stat-label">已收合计</div><div class="stat-num">${fmt(led.total.received || 0)}</div>
        <div class="stat-sub">正常项目 ${fmt((led.normal && led.normal.receivable) || 0)} 应收</div></div>
      <div class="card stat"><div class="stat-label">未收合计</div><div class="stat-num" style="color:var(--red)">${fmt(led.total.unpaid || 0)}</div>
        <div class="stat-sub">其中坏账 ${fmt((led.bad && led.bad.unpaid) || 0)}</div></div>
      <div class="card stat"><div class="stat-label">坏账项目</div><div class="stat-num">${(led.bad && led.bad.count) || 0} 个</div>
        <div class="stat-sub">正常项目 ${(led.normal && led.normal.count) || 0} 个</div></div>
    </div>

    <div class="card">
      <div class="card-head"><h2>费用台账</h2>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <select class="input" data-ffeefilter="bad" style="width:auto;min-height:36px">
            <option value="all"${f.bad === 'all' ? ' selected' : ''}>坏账：全部</option>
            <option value="0"${f.bad === '0' ? ' selected' : ''}>不含坏账</option>
            <option value="1"${f.bad === '1' ? ' selected' : ''}>仅坏账</option>
          </select>
          <select class="input" data-ffeefilter="source" style="width:auto;min-height:36px">${sourceOpts}</select>
          <label style="display:flex;align-items:center;gap:4px"><input type="checkbox" data-ffeefilter="unpaid"${f.unpaid ? ' checked' : ''}>只看未收清</label>
        </div>
      </div>
      <div style="font-size:12px;color:var(--text-3);margin-bottom:6px">
        当前筛选：${rows.length} 个项目 · 应收 ${fmt(shown.receivable)} · 未收 <b style="color:var(--red)">${fmt(shown.unpaid)}</b>
      </div>
      <div class="table-wrap"><table class="table">
        <thead><tr>
          <th>编号</th><th>项目名称</th><th>类型</th><th>来源</th>
          <th class="num">费用笔数</th><th class="num">应收</th><th class="num">已收</th><th class="num">未收</th><th>标记</th>
        </tr></thead>
        <tbody>
          ${rows.length ? rows.map((r) => `<tr>
            <td>${esc(r.code || '—')}</td>
            <td><a class="link" href="#/projects/${r.id}">${esc(r.name)}</a></td>
            <td>${esc(r.project_type || '—')}</td>
            <td>${esc(r.source || '—')}</td>
            <td class="num">${r.fee_count}</td>
            <td class="num">${r.receivable ? fmt(r.receivable) : '—'}</td>
            <td class="num">${r.received ? fmt(r.received) : '—'}</td>
            <td class="num" style="${r.unpaid > 0 ? 'color:var(--red);font-weight:500' : ''}">${r.receivable ? fmt(r.unpaid) : '—'}</td>
            <td>${r.is_bad_debt ? '<span class="badge gray">坏账</span>' : ''}${r.unpaid > 0 && !r.is_bad_debt ? '<span class="badge orange">未收清</span>' : ''}</td>
          </tr>`).join('') : '<tr><td colspan="9"><div class="empty">没有符合筛选的项目</div></td></tr>'}
        </tbody>
      </table></div>
    </div>`;

  viewEl.querySelectorAll('[data-ffeefilter]').forEach((el) => {
    const key = el.dataset.ffeefilter;
    const ev = el.type === 'checkbox' ? 'change' : 'change';
    el.addEventListener(ev, () => {
      state.feeFilter[key] = el.type === 'checkbox' ? el.checked : el.value;
      refresh();
    });
  });
}
