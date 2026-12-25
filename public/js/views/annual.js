'use strict';

// 年度总结：按「阶段全部完成 + 完成日期在本年度」统计所有项目，金额取专业经办「本人」行的个人审前/审后金额
import { api } from '../api.js';
import { esc } from '../util/dom.js';
import { icon } from '../icons.js';

const GROUP_LABEL = {
  project_type: '项目类型',
  source_category: '来源类型',
  source: '具体来源',
  region: '区域',
  client_unit: '委托单位',
};
const QKEYS = ['year', 'year_basis', 'type', 'source_cat', 'source', 'region', 'group'];

let data = null;

function qsOf(q) {
  const p = new URLSearchParams();
  for (const k of QKEYS) if (q && q[k]) p.set(k, q[k]);
  const s = p.toString();
  return s ? `?${s}` : '';
}
function hrefOf(q) { return `#/annual${qsOf(q)}`; }
function yuanText(cents) {
  if (cents == null) return '—';
  return '¥' + (cents / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function wanHtml(cents) {
  if (cents == null) return '—';
  return '¥' + (cents / 1000000).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '<small> 万</small>';
}
function rateHtml(rate) {
  return rate == null ? '—' : `${Number(rate).toFixed(2)}<small>%</small>`;
}
function rateText(rate) { return rate == null ? '—' : `${Number(rate).toFixed(2)}%`; }

export async function load(params = {}) {
  const q = {};
  for (const k of QKEYS) q[k] = params[k] || '';
  data = await api('/api/projects/annual' + qsOf(q));
}

function statCard({ tone, ic, title, sub, valueHtml, note, valueTitle }) {
  return `<div class="ent-card spend-card ann-stat tone-${tone}">
    <div class="ent-top">
      <span class="ent-ic" aria-hidden="true">${icon(ic, { size: 21, stroke: 1.9 })}</span>
      <div class="ent-head">
        <div class="ent-titleline"><div class="ent-name">${esc(title)}</div></div>
        <div class="ent-sub">${esc(sub)}</div>
      </div>
    </div>
    <div class="spend-num"${valueTitle ? ` title="${esc(valueTitle)}"` : ''}>${valueHtml}</div>
    <div class="ent-foot"><span class="ent-foot-note">${esc(note)}</span></div>
  </div>`;
}

export function render(viewEl) {
  if (!data) { viewEl.innerHTML = '<div class="empty">暂无年度数据</div>'; return; }
  const q = data.query;
  const t = data.totals;
  const o = data.options;

  const sel = (key, values, cur, ph) => `<select class="filter-sel" data-ann-filter="${key}" title="${esc(ph)}">
    <option value="">${esc(ph)}</option>
    ${(values || []).map((v) => `<option value="${esc(v)}"${String(v) === String(cur || '') ? ' selected' : ''}>${esc(v)}</option>`).join('')}
  </select>`;
  const basis = q.year_basis === 'completed' ? 'completed' : 'entrust';
  const basisSel = `<select class="filter-sel" data-ann-filter="year_basis" title="年份口径">
    <option value="entrust"${basis === 'entrust' ? ' selected' : ''}>按委托时间</option>
    <option value="completed"${basis === 'completed' ? ' selected' : ''}>按阶段全部完成时间</option>
  </select>`;
  const yearSel = `<select class="filter-sel" data-ann-filter="year" title="${basis === 'entrust' ? '委托年份' : '完成年份'}">
    ${(data.years || []).map((y) => `<option value="${esc(y)}"${String(y) === String(data.year) ? ' selected' : ''}>${esc(y)} 年</option>`).join('')}
  </select>`;
  const dateCol = basis === 'entrust'
    ? { label: '委托日期', field: 'entrust_date' }
    : { label: '完成日期', field: 'completed_on' };

  const stats = `<div class="fam-spend-cards ann-stats">
    ${statCard({
      tone: 'blue', ic: 'archive', title: '完成项目', sub: `个人金额已填 ${t.filled_projects} 个 · 两端齐全 ${t.paired_count} 个`,
      valueHtml: `${t.projects}<small> 个</small>`,
      note: basis === 'entrust' ? '阶段全部完成且委托时间在本年度' : '阶段全部完成且完成时间在本年度',
    })}
    ${statCard({
      tone: 'orange', ic: 'file', title: '个人编制金额', sub: `编制/非审核类 · 已填 ${t.filled_compile} 项`,
      valueHtml: wanHtml(t.compile_cents), valueTitle: yuanText(t.compile_cents), note: '编制/非审核类拆分金额（不含审核类）',
    })}
    ${statCard({
      tone: 'teal', ic: 'money', title: '个人审前金额', sub: `仅审核类 · 已填 ${t.filled_before} 项`,
      valueHtml: wanHtml(t.before_cents), valueTitle: yuanText(t.before_cents), note: '审核类审前拆分金额（不含编制）',
    })}
    ${statCard({
      tone: 'green', ic: 'check', title: '个人审后金额', sub: `仅审核类 · 已填 ${t.filled_after} 项`,
      valueHtml: wanHtml(t.after_cents), valueTitle: yuanText(t.after_cents), note: '审核类审后拆分金额',
    })}
    ${statCard({
      tone: 'red', ic: 'minus', title: '核减金额', sub: `审核类两端齐全 ${t.paired_count} 项`,
      valueHtml: wanHtml(t.cut_cents), valueTitle: yuanText(t.cut_cents), note: '审核类：个人审前 − 个人审后',
    })}
    ${statCard({
      tone: 'purple', ic: 'shield', title: '审核率', sub: `按 ${t.paired_count} 个两端已填项目 · ${t.incomplete_count} 个未参与`,
      valueHtml: rateHtml(t.audit_rate), valueTitle: t.audit_rate == null ? '暂无数据' : `${t.audit_rate.toFixed(2)}%`,
      note: '(个人审前 − 个人审后) ÷ 个人审前',
    })}
  </div>`;

  const tabs = Object.entries(GROUP_LABEL).map(([k, label]) => `<a class="ann-tab${data.group === k ? ' on' : ''}" href="${esc(hrefOf({ ...q, group: k }))}">${esc(label)}</a>`).join('');
  const groupRows = (data.groups || []).map((g) => `<tr>
    <td>${esc(g.key)}</td>
    <td class="num">${g.projects}</td>
    <td class="num" title="${esc(yuanText(g.compile_cents))}">${g.compile_cents != null ? yuanText(g.compile_cents) : '—'}</td>
    <td class="num" title="${esc(yuanText(g.before_cents))}">${g.before_cents != null ? yuanText(g.before_cents) : '—'}</td>
    <td class="num" title="${esc(yuanText(g.after_cents))}">${g.after_cents != null ? yuanText(g.after_cents) : '—'}</td>
    <td class="num">${g.cut_cents != null ? yuanText(g.cut_cents) : '—'}</td>
    <td class="num">${rateText(g.audit_rate)}</td>
  </tr>`).join('');
  const totalRow = `<tr class="ann-total-row">
    <td>合计</td>
    <td class="num">${t.projects}</td>
    <td class="num">${t.compile_cents != null ? yuanText(t.compile_cents) : '—'}</td>
    <td class="num">${t.before_cents != null ? yuanText(t.before_cents) : '—'}</td>
    <td class="num">${t.after_cents != null ? yuanText(t.after_cents) : '—'}</td>
    <td class="num">${t.cut_cents != null ? yuanText(t.cut_cents) : '—'}</td>
    <td class="num">${rateText(t.audit_rate)}</td>
  </tr>`;

  const itemRows = (data.items || []).map((it) => {
    const c = it.compile_cents != null ? yuanText(it.compile_cents) : '—';
    const b = it.before_cents != null ? yuanText(it.before_cents) : '—';
    const a = it.after_cents != null ? yuanText(it.after_cents) : '—';
    return `<tr>
    <td class="nw">${esc(it[dateCol.field] || '—')}</td>
    <td class="ann-proj-cell"><a class="ann-proj-name" href="#/projects/${it.id}">${esc(it.name)}</a>${it.incomplete ? '<span class="badge orange ann-incomplete" title="本人行的编制/审前、审后金额未同时填写，未参与审核率计算">信息不完整，未参与计算</span>' : ''}</td>
    <td class="ann-cell-ell" title="${esc(it.project_type || '—')}">${esc(it.project_type || '—')}</td>
    <td class="ann-cell-ell" title="${esc(it.source_category || '—')}">${esc(it.source_category || '—')}</td>
    <td class="ann-cell-ell" title="${esc(it.source || '—')}">${esc(it.source || '—')}</td>
    <td class="ann-cell-ell" title="${esc(it.region || '—')}">${esc(it.region || '—')}</td>
    <td class="num" title="${esc(c)}">${c}</td>
    <td class="num" title="${esc(b)}">${b}</td>
    <td class="num" title="${esc(a)}">${a}</td>
    <td class="num">${rateText(it.audit_rate)}</td>
  </tr>`;
  }).join('');

  viewEl.innerHTML = `
    <div class="wk-pagehead">
      <div class="wk-ic">${icon('archive', { size: 22 })}</div>
      <div><div class="wk-tit">年度总结</div><div class="wk-desc">阶段完成项目 · 默认按委托时间归年，可切换按阶段全部完成时间 · 个人编制金额、审前/审后金额与审核率 · 可按项目类型、来源等分组</div></div>
      <div class="wk-ops"><a class="btn btn-sm" href="#/projects">${icon('projects', { size: 15 })}<span>项目台账</span></a></div>
    </div>
    <div class="card ann-toolbar">
      <span class="ann-toolbar-label">筛选</span>
      ${basisSel}
      ${yearSel}
      ${sel('type', o.types, q.type, '项目类型：全部')}
      ${sel('source_cat', o.sourceCats, q.source_cat, '来源类型：全部')}
      ${sel('source', o.sources, q.source, '具体来源：全部')}
      ${sel('region', o.regions, q.region, '区域：全部')}
      <a class="btn btn-sm ann-reset" href="#/annual">重置</a>
    </div>
    ${stats}
    <div class="card ann-groups">
      <div class="card-head"><h2>分组汇总</h2><div class="ann-gtabs">${tabs}</div></div>
      <div class="card-body">
        ${(data.groups || []).length
          ? `<div class="table-wrap"><table class="table">
              <thead><tr><th>分组</th><th class="num">项目数</th><th class="num">个人编制金额</th><th class="num">个人审前金额</th><th class="num">个人审后金额</th><th class="num">核减金额</th><th class="num">审核率</th></tr></thead>
              <tbody>${groupRows}${totalRow}</tbody>
            </table></div>`
          : '<div class="empty">当前筛选下没有完成的个人项目</div>'}
      </div>
    </div>
    <div class="card ann-details">
      <div class="card-head"><h2>完成项目明细（${(data.items || []).length}）</h2></div>
      <div class="card-body">
        ${(data.items || []).length
          ? `<div class="table-wrap"><table class="table">
              <thead><tr><th>${dateCol.label}</th><th>项目</th><th>项目类型</th><th>来源类型</th><th>来源</th><th>区域</th><th class="num">个人编制金额</th><th class="num">个人审前金额</th><th class="num">个人审后金额</th><th class="num">审核率</th></tr></thead>
              <tbody>${itemRows}</tbody>
            </table></div>`
          : '<div class="empty">还没有本年度完成的项目</div>'}
      </div>
    </div>
    <div class="ann-note">口径：只统计进度阶段全部完成的项目；当前年份口径为「${basis === 'entrust' ? '委托时间' : '阶段全部完成时间'}」，筛选年份内的项目（可在上方切换口径）。金额取项目「专业经办」中「本人」行的拆分金额（不是项目总造价，其他经办行不计）。编制/非审核类只读取编制/审前金额，计入「个人编制金额」；审核类（预算审核/结算审核）读取审前、审后金额，分别计入「个人审前金额」「个人审后金额」，审核率 =（个人审前 − 个人审后）÷ 个人审前，两类金额不混在一起。审核类本人行未填或只填一项时，明细标「信息不完整，未参与计算」，不参与审核率，已填金额仍计入对应金额合计。</div>`;

  viewEl.querySelectorAll('[data-ann-filter]').forEach((el) => el.addEventListener('change', () => {
    const next = { ...data.query };
    next[el.dataset.annFilter] = el.value;
    location.hash = hrefOf(next);
  }));
}
