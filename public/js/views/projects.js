'use strict';

// 项目台账（FR-PRJ-*，列表/看板/筛选/搜索）

import { api } from '../api.js';
import { state } from '../state.js';
import { esc, dash, qs } from '../util/dom.js';
import { fmt } from '../util/money.js';
import { addDays, diffDays } from '../util/date.js';
import { openModal } from '../components/modal.js';
import { toast, err } from '../components/toast.js';
import { ensureDicts, options } from '../dicts.js';
import { toPicker } from '../components/datepicker.js';
import { srcFilterHtml, bindSrcFilter } from '../components/srcFilter.js';
import { openDetailModal, refreshIfOpen } from './projectDetail.js';
import { icon } from '../icons.js';

const refresh = () => window.__zj && window.__zj.refreshAll();
let srcPanelOpen = false;   // 来源面板是否保持展开（reload 重渲染后自动恢复）
let viewBound = false;      // #view 上的委托监听是否已绑定（防重复叠加）
let filtersRestored = false; // 上次筛选条件是否已从本地恢复

const PRJ_FILTER_KEY = 'zj_project_filters_v1';
const PRJ_HSORT_KEY = PRJ_FILTER_KEY + ':hsort';
const FILTER_KEYS = ['q', 'status', 'type', 'sourceCats', 'sourceNames', 'client', 'bad', 'unpaid', 'missing', 'year', 'alert', 'toarchive', 'sort', 'dir', 'done', 'view'];
// DawnUI · Sort Header 思路（Required Notice: Copyright 2026 清晨方白晓；见 LICENSE-DawnUI.md）
// 表头多列排序：新列排最前，上一次的列自动成为次级排序；点同一列 asc → desc → 取消。
const SORT_COLS = {
  name: { get: (p) => p.name || '' },
  type: { get: (p) => p.project_type || '' },
  stage: { get: (p) => p.current_stage_name || '' },
  deadline: { get: (p) => p.deadline_date || '9999-99-99' },
  amount: { get: (p) => Number(p.audit_cents ?? p.submit_cents ?? -1) },
  status: { get: (p) => p.status || '' },
};
let headerSort = [];
try {
  const raw = JSON.parse(localStorage.getItem(PRJ_HSORT_KEY) || '[]');
  if (Array.isArray(raw)) headerSort = raw.filter((x) => x && SORT_COLS[x.key] && (x.dir === 'asc' || x.dir === 'desc')).slice(0, 3);
} catch {}
function saveHeaderSort() {
  try { localStorage.setItem(PRJ_HSORT_KEY, JSON.stringify(headerSort)); } catch {}
}
function sortedByHeader(items) {
  if (!headerSort.length) return items;
  const arr = items.map((p, i) => ({ p, i }));
  arr.sort((a, b) => {
    for (const { key, dir } of headerSort) {
      const av = SORT_COLS[key].get(a.p);
      const bv = SORT_COLS[key].get(b.p);
      let cmp = 0;
      if (typeof av === 'number' && typeof bv === 'number') cmp = av - bv;
      else cmp = String(av).localeCompare(String(bv), 'zh-Hans-CN', { numeric: true });
      if (cmp) return dir === 'asc' ? cmp : -cmp;
    }
    return a.i - b.i;
  });
  return arr.map((x) => x.p);
}
function resetProjectFilters(q) {
  Object.assign(q, { q: '', status: '', type: '', source: '', sourceCats: [], sourceNames: [], client: '', bad: '', unpaid: '', missing: '', year: '', alert: '', toarchive: '', sort: '', dir: '', done: '' });
  headerSort = []; saveHeaderSort();
}
function saveProjectFilters() {
  try {
    const q = state.projectQuery;
    const o = {};
    FILTER_KEYS.forEach((k) => { o[k] = q[k]; });
    localStorage.setItem(PRJ_FILTER_KEY, JSON.stringify(o));
  } catch {}
}
function restoreProjectFilters() {
  if (filtersRestored) return;
  filtersRestored = true;
  try {
    const raw = localStorage.getItem(PRJ_FILTER_KEY);
    if (!raw) return;
    const o = JSON.parse(raw);
    const q = state.projectQuery;
    FILTER_KEYS.forEach((k) => {
      if (k in o) q[k] = Array.isArray(q[k]) ? (Array.isArray(o[k]) ? o[k] : []) : (o[k] == null ? '' : o[k]);
    });
    if (!['list', 'board'].includes(q.view)) q.view = 'list';
  } catch {}
}

// 注意：必须 export，否则导航切换时 app.js 的 navigate() 调不到，
// 列表会一直停在初始的空数据（这是"点台账显示 0 条"的根因）
export async function load(params) {
  await ensureDicts();   // 筛选项/编辑表单的下拉都依赖字典
  // 首页数字卡跳转带过来的筛选（#/projects?missing=1 等）。
  // 注意：必须存字符串 '1'（与页内复选框一致），否则 usp 会发出 "true" 而后端 === '1' 匹配失败
  const hasCardFilter = params && (
    params.missing === '1' || params.unpaid === '1' || params.alert ||
    params.toarchive === '1' || params.status || params.q
  );
  if (hasCardFilter) {
    // 从首页卡片点进来 = 只想看这一类，清空之前的所有筛选，避免叠加
    resetProjectFilters(state.projectQuery);
  } else {
    restoreProjectFilters();
  }
  if (params && params.missing === '1') state.projectQuery.missing = '1';
  if (params && params.unpaid === '1') state.projectQuery.unpaid = '1';
  if (params && params.alert) state.projectQuery.alert = params.alert;
  if (params && params.toarchive === '1') state.projectQuery.toarchive = '1';
  if (params && params.status) state.projectQuery.status = params.status;
  if (params && params.q) state.projectQuery.q = params.q;
  // 从首页状态卡/搜索带筛选跳进来 = 想看主台账 → 回到「项目台账」主视图
  if (hasCardFilter) state.projectView = 'main';
  const q = state.projectQuery;
  const usp = new URLSearchParams();
  if (q.q) usp.set('q', q.q);
  if (q.status) usp.set('status', q.status);
  if (q.type) usp.set('type', q.type);
  (q.sourceCats || []).forEach((c) => usp.append('source_cats', c));
  (q.sourceNames || []).forEach((s) => usp.append('source_names', s));
  if (q.unpaid) usp.set('unpaid', q.unpaid);
  if (q.missing) usp.set('missing', q.missing);
  if (q.alert) usp.set('alert', q.alert);
  if (q.year) usp.set('year', q.year);
  if (q.toarchive) usp.set('toarchive', q.toarchive);
  if (q.sort && q.sort !== 'default') usp.set('sort', q.sort);
  if (q.dir) usp.set('dir', q.dir);
  if (q.done) usp.set('done', q.done);
  if (state.projectView === 'archived') usp.set('archived', '1');
  state.projects = await api(`/api/projects?${usp}`);
  saveProjectFilters();
  // 来源筛选项：从后端取已用到的类别与名称
  state.projects.sourceCats = state.projects.sourceCats || [];
  state.projects.sourceNames = state.projects.sourceNames || [];
  state.projects.years = state.projects.years || [];
}

async function reload() { await load(); refresh(); }

// 状态列：内联下拉，点击可直接切换（不需要进编辑弹窗）
function statusBadge(p) {
  return `<select class="status-inline" data-status="${p.id}" title="点击切换状态">${options('project_status', p.status || '', '')}</select>`;
}

// 台账统计数字（基于当前筛选结果）；完结台账数字由后端返回，不受筛选影响
function computeStats(items, isArchived) {
  const yNow = String(new Date().getFullYear());
  // 在办项目 = 状态「进行中」；不按列表/台账条数计（待结算、待存档、暂停中不算在办）
  const activeCount = items.filter((p) => p.status === '进行中').length;
  const missingCount = items.filter((p) => (p.missing_docs || 0) > 0).length;
  const overdue = items.filter((p) => !p.stage_done && p.remaining_days != null && p.remaining_days < 0).length;
  const yearDone = items.filter((p) => {
    // 所有阶段已完成 + 最后完成阶段的实际日期在本年
    const d = String(p.last_stage_date || p.updated_at || '').slice(0, 4);
    return p.all_stages_done && d === yNow;
  }).length;
  return {
    activeCount, missingCount, overdue, yearDone,
    yearArchived: state.projects.yearArchived || 0,
    historyArchived: state.projects.historyArchived || 0,
  };
}

// 顶部统计卡 HTML（主视图 4 卡 / 完结台账 2 卡，横向：图标 + 数字 + 标签）
function statHtml(isArchived) {
  const s = computeStats(state.projects.items || [], isArchived);
  const q = state.projectQuery || {};
  const zeroCls = (n) => (Number(n) === 0 ? ' is-zero' : '');
  const actCls = (on) => (on ? ' is-active' : '');
  if (isArchived) {
    const curY = String(new Date().getFullYear());
    return `
      <div class="wk-stat-card${zeroCls(s.yearArchived)}${actCls(q.year === curY)}" data-stat-action="yearArchived" role="button" tabindex="0" title="查看本年完结项目"><span class="wk-stat-ic" style="background:var(--green-bg);color:var(--green)">${icon('check')}</span><div><div class="wk-stat-num" style="color:var(--green)">${s.yearArchived}<small> 个</small></div><div class="wk-stat-lbl">本年完结项目</div></div></div>
      <div class="wk-stat-card${zeroCls(s.historyArchived)}${actCls(!q.year)}" data-stat-action="historyArchived" role="button" tabindex="0" title="查看全部历史完结项目"><span class="wk-stat-ic" style="background:var(--bg-2);color:var(--text-2)">${icon('file')}</span><div><div class="wk-stat-num">${s.historyArchived}<small> 个</small></div><div class="wk-stat-lbl">历史完结项目</div></div></div>`;
  }
  return `
    <div class="wk-stat-card${zeroCls(s.activeCount)}${actCls(q.status === '进行中')}" data-stat-action="active" role="button" tabindex="0" title="只看状态为「进行中」的项目"><span class="wk-stat-ic" style="background:var(--primary-soft);color:var(--primary-dark)">${icon('doc')}</span><div><div class="wk-stat-num" style="color:var(--primary-dark)">${s.activeCount}<small> 个</small></div><div class="wk-stat-lbl">在办项目</div></div></div>
    <div class="wk-stat-card${zeroCls(s.missingCount)}${actCls(!!q.missing)}" data-stat-action="missing" role="button" tabindex="0" title="只看缺资料项目"><span class="wk-stat-ic" style="background:var(--red-bg);color:var(--red)">${icon('alert')}</span><div><div class="wk-stat-num" style="color:var(--red)">${s.missingCount}<small> 个</small></div><div class="wk-stat-lbl">缺件项目</div></div></div>
    <div class="wk-stat-card${zeroCls(s.overdue)}${actCls(q.alert === 'overdue')}" data-stat-action="overdue" role="button" tabindex="0" title="只看已超期项目"><span class="wk-stat-ic" style="background:var(--orange-bg);color:var(--orange)">${icon('clock')}</span><div><div class="wk-stat-num" style="color:var(--orange)">${s.overdue}<small> 个</small></div><div class="wk-stat-lbl">超期项目</div></div></div>
    <div class="wk-stat-card${zeroCls(s.yearDone)}${actCls(q.done === 'year')}" data-stat-action="yearDone" role="button" tabindex="0" title="只看本年已完成项目"><span class="wk-stat-ic" style="background:var(--green-bg);color:var(--green)">${icon('check')}</span><div><div class="wk-stat-num" style="color:var(--green)">${s.yearDone}<small> 个</small></div><div class="wk-stat-lbl">本年已完成</div></div></div>`;
}

// 统计卡点击 → 应用对应筛选 / 切到完结台账
function applyStatAction(action) {
  const q = state.projectQuery;
  const curY = String(new Date().getFullYear());
  if (action === 'active') {
    state.projectView = 'main';
    q.view = 'list';
    q.status = q.status === '进行中' ? '' : '进行中';
  } else if (action === 'missing') {
    state.projectView = 'main'; q.view = 'list';
    q.missing = q.missing ? '' : '1';
  } else if (action === 'overdue') {
    state.projectView = 'main'; q.view = 'list';
    q.alert = q.alert === 'overdue' ? '' : 'overdue';
  } else if (action === 'yearDone') {
    state.projectView = 'main'; q.view = 'list';
    q.done = q.done === 'year' ? '' : 'year';
  } else if (action === 'yearArchived') {
    state.projectView = 'archived'; q.view = 'list'; q.year = curY;
  } else if (action === 'historyArchived') {
    state.projectView = 'archived'; q.view = 'list'; q.year = '';
  }
  reload();
}

// DawnUI · Formation Switch 思路（Required Notice: Copyright 2026 清晨方白晓；见 LICENSE-DawnUI.md）
// 列表 ↔ 看板切换：按同一项目 id 把旧卡片位置带到新布局，沿各自弧线错峰落位。
let pendingFormation = null;
function captureProjectRects(viewEl) {
  const m = new Map();
  viewEl.querySelectorAll('tr.pj-row[data-opendetail]').forEach((tr) => m.set(String(tr.dataset.opendetail), tr.getBoundingClientRect()));
  viewEl.querySelectorAll('.board-card[data-id]').forEach((card) => m.set(String(card.dataset.id), card.getBoundingClientRect()));
  return m;
}
function playFormation(container) {
  if (!pendingFormation) return;
  const fm = pendingFormation;
  pendingFormation = null;
  if (!fm.old || !fm.old.size) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const els = [...container.querySelectorAll('tr.pj-row[data-opendetail], .board-card[data-id]')];
  let idx = 0;
  for (const el of els) {
    const id = el.dataset.id != null ? String(el.dataset.id) : String(el.dataset.opendetail);
    const or = fm.old.get(id);
    if (!or) continue;
    const nr = el.getBoundingClientRect();
    if (!nr.width || !nr.height) continue;
    const dx = or.left - nr.left;
    const dy = or.top - nr.top;
    if (Math.abs(dx) + Math.abs(dy) < 2) continue;
    const sx = Math.min(1.7, Math.max(0.42, or.width / nr.width));
    const sy = Math.min(1.7, Math.max(0.42, or.height / nr.height));
    const arc = (fm.to === 'board' ? -1 : 1) * (26 + (idx % 4) * 7);
    const delay = Math.min(260, idx * 18);
    if (fm.to === 'board') {
      // 切到看板：真实卡片保持静止可拖，只放一只 pointer-events:none 的飞行影子沿弧线落位
      const ghost = el.cloneNode(true);
      ghost.classList.add('board-ghost');
      ghost.classList.remove('dragging');
      ghost.removeAttribute('draggable');
      ghost.style.cssText = `position:fixed;left:${nr.left}px;top:${nr.top}px;width:${nr.width}px;height:${nr.height}px;margin:0;padding:${getComputedStyle(el).padding};box-sizing:border-box;pointer-events:none;z-index:90;transform-origin:top left;opacity:.88;box-shadow:var(--shadow-2);`;
      document.body.appendChild(ghost);
      const anim = ghost.animate([
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.5, offset: 0 },
        { transform: `translate(${dx * 0.52}px, ${dy * 0.52 + arc}px) scale(${(sx + 1) / 2}, ${(sy + 1) / 2})`, opacity: 0.82, offset: 0.55 },
        { transform: 'translate(0, 0) scale(1, 1)', opacity: 0.88 },
      ], { duration: 480, delay, easing: 'cubic-bezier(.2,.85,.25,1)', fill: 'backwards' });
      const kill = () => { if (ghost.isConnected) ghost.remove(); };
      anim.addEventListener('finish', kill);
      anim.addEventListener('cancel', kill);
      setTimeout(kill, 480 + delay + 120);
      idx += 1;
      continue;
    }
    // 切回列表：表格行本身不参与拖动，可直接做位移动画；结束/取消立即清理
    el.style.transformOrigin = 'top left';
    const anim = el.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.55, offset: 0 },
      { transform: `translate(${dx * 0.52}px, ${dy * 0.52 + arc}px) scale(${(sx + 1) / 2}, ${(sy + 1) / 2})`, opacity: 0.86, offset: 0.55 },
      { transform: 'translate(0, 0) scale(1, 1)', opacity: 1 },
    ], { duration: 520, delay, easing: 'cubic-bezier(.2,.85,.25,1)', fill: 'backwards' });
    let cleared = false;
    const clear = () => {
      if (cleared) return;
      cleared = true;
      el.style.transformOrigin = '';
      try { anim.cancel(); } catch {}
    };
    anim.addEventListener('finish', clear);
    anim.addEventListener('cancel', () => { if (!cleared) { cleared = true; el.style.transformOrigin = ''; } });
    // 兜底：即使 finish 事件没来，动画结束后也要清掉 transform-origin
    setTimeout(clear, 520 + delay + 100);
    idx += 1;
  }
}

// 内容区渲染分发：列表 / 阶段看板 / 完结台账
function renderContent(container) {
  if (state.projectView === 'archived') renderArchived(container);
  else if ((state.projectQuery.view || '') === 'board') renderBoard(container);
  else { renderList(container); playFormation(container); }
}

// 数据变更后的局部刷新：只重画「内容区 + 顶部统计」，页头/页签/筛选栏保持不动（保留滚动位置与焦点）
async function refreshContentOnly() {
  await load();
  const viewEl = qs('#view');
  if (!viewEl) return;
  const isArchived = state.projectView === 'archived';
  const items = state.projects.items || [];
  const statsEl = viewEl.querySelector('#prjStats');
  if (statsEl) statsEl.innerHTML = statHtml(isArchived);
  const descEl = viewEl.querySelector('#prjDesc');
  if (descEl) {
    descEl.textContent = isArchived
      ? '按接收年份归档 · 点击年份展开'
      : '状态可在列表内直接切换 · 点击统计卡可快速筛选';
  }
  const countEl = viewEl.querySelector('#prjCount');
  if (countEl) countEl.textContent = `共 ${items.length} 个项目`;
  const content = viewEl.querySelector('#projectContent');
  if (content) renderContent(content);
}

// 台账列表：全量渲染 + 自然行高（项目名过长时换行，不再锁死单行高度）
// 旧版虚拟滚动依赖固定 56px 行高，与「换行 + 行高自适应」冲突，已移除。

// 状态内联下拉（列表 / 完结台账共用）：借 #view 委托监听，避免虚拟滚动重建时反复绑定
async function onStatusDelegate(e) {
  const sel = e.target.closest && e.target.closest('[data-status]');
  if (!sel) return;
  e.stopPropagation();
  try {
    await api(`/api/projects/${sel.dataset.status}`, { method: 'PATCH', body: { status: sel.value } });
    toast('状态已更新');
  } catch (x) { err(x.message); }
  await refreshContentOnly();
}

// 当前生效的筛选条件 → 小标签（用于筛选栏下方展示与逐个移除）
function activeFilterList(q) {
  const list = [];
  if (q.q) list.push({ key: 'q', label: `搜索「${q.q}」` });
  if (q.year) list.push({ key: 'year', label: `${q.year} 年` });
  const names = q.sourceNames || [];
  if (names.length) {
    list.push({ key: 'source', label: `来源：${names.slice(0, 2).join('、')}${names.length > 2 ? ` 等 ${names.length} 项` : ''}` });
  }
  if (q.type) list.push({ key: 'type', label: `类型：${q.type}` });
  if (q.status) list.push({ key: 'status', label: `状态：${q.status}` });
  if (q.alert) list.push({ key: 'alert', label: q.alert === 'overdue' ? '已超期' : '7 天内到期' });
  if (q.missing) list.push({ key: 'missing', label: '缺资料' });
  if (q.unpaid) list.push({ key: 'unpaid', label: '未收' });
  if (q.toarchive) list.push({ key: 'toarchive', label: '待存档' });
  if (q.done === 'year') list.push({ key: 'done', label: '本年已完成' });
  if (q.sort && q.sort !== 'default') {
    const sortMap = { code: '编号大→小', entrust: '接收时间近→远', deadline: '应完成时间近→远', created: '新建时间近→远' };
    list.push({ key: 'sort', label: `排序：${sortMap[q.sort] || q.sort}` });
  }
  return list;
}

export function render(viewEl) {
  const items = state.projects.items || [];
  const q = state.projectQuery;
  const isArchived = state.projectView === 'archived';

  const statBar = `<div class="wk-stat-row" id="prjStats" style="margin-bottom:12px">${statHtml(isArchived)}</div>`;

  const s = computeStats(items, isArchived);
  const headDesc = isArchived
    ? '按接收年份归档 · 点击年份展开'
    : '状态可在列表内直接切换 · 点击统计卡可快速筛选';

  // 来源多选筛选
  const pNames = state.projectQuery.sourceNames || [];
  const catOf = Object.assign({}, state.projects.sourceCatMap || {});
  items.forEach((p) => { if (p.source && catOf[p.source] === undefined) catOf[p.source] = p.source_category || '未分类'; });
  const srcFilter = srcFilterHtml({ names: state.projects.sourceNames || [], catOf, selected: pNames });

  const projYears = (state.projects.years || []).filter((y) => /^\d{4}$/.test(y));
  const yearOpts = ['<option value="">年份：全部</option>']
    .concat(projYears.length > 1
      ? projYears.map((y) => `<option value="${y}"${q.year === y ? ' selected' : ''}>${y} 年</option>`)
      : []).join('');

  // 筛选栏：全部条件一行平铺；「缺资料」改为下拉，与其它筛选控件同风格
  const activeList = activeFilterList(q);
  const chipsHtml = activeList.length
    ? `<div class="active-filters" id="activeFilters"><span class="af-label">已筛选 ${activeList.length} 项</span>${activeList.map((c) => `<button type="button" class="af-chip" data-chip-remove="${c.key}" title="移除该筛选">${esc(c.label)}${icon('close', { size: 12, stroke: 2 })}</button>`).join('')}<button type="button" class="af-clear" id="clearFilter">清除全部</button></div>`
    : '';
  const filterCard = `
    <div class="card" style="margin-bottom:12px">
      <div class="ledger-filters" style="margin-bottom:${activeList.length ? '8px' : '0'}">
        <select class="filter-sel" data-filter="year">${yearOpts}</select>
        ${srcFilter}
        <select class="filter-sel" data-filter="type">${options('project_type', q.type, '类型：全部')}</select>
        ${isArchived ? '' : `<select class="filter-sel" data-filter="status">${options('project_status', q.status, '状态：全部')}</select>`}
        ${isArchived ? '' : `<select class="filter-sel" data-filter="alert" title="超期预警">
          <option value=""${!q.alert ? ' selected' : ''}>超期：全部</option>
          <option value="7d"${q.alert === '7d' ? ' selected' : ''}>7天内</option>
          <option value="overdue"${q.alert === 'overdue' ? ' selected' : ''}>已超期</option>
        </select>`}
        ${isArchived ? '' : `<select class="filter-sel" data-filter="sort" title="排序方式">
          <option value="default"${!q.sort || q.sort === 'default' ? ' selected' : ''}>排序：默认</option>
          <option value="code"${q.sort === 'code' ? ' selected' : ''}>编号大→小</option>
          <option value="entrust"${q.sort === 'entrust' ? ' selected' : ''}>接收时间近→远</option>
          <option value="deadline"${q.sort === 'deadline' ? ' selected' : ''}>应完成时间近→远</option>
          <option value="created"${q.sort === 'created' ? ' selected' : ''}>新建时间近→远</option>
        </select>`}
        ${isArchived ? '' : `<select class="filter-sel" data-filter="missing" title="缺资料筛选">
          <option value=""${!q.missing ? ' selected' : ''}>缺资料：全部</option>
          <option value="1"${q.missing ? ' selected' : ''}>缺资料：仅缺件</option>
        </select>`}
      </div>
      ${chipsHtml}
    </div>`;

  const curView = isArchived ? 'archive' : (q.view === 'board' ? 'board' : 'list');

  viewEl.innerHTML = `
    <div class="wk-view">
    <div class="wk-pagehead">
      <div class="wk-ic">${icon('projects')}</div>
      <div><div class="wk-tit">${isArchived ? '完结台账' : '项目台账'}</div><div class="wk-desc" id="prjDesc">${headDesc}</div></div>
      <div class="wk-ops">
        <span id="prjCount" class="prj-count">共 ${state.projects.items.length} 个项目</span>
        <a class="btn btn-sm" href="#/annual">${icon('archive', { size: 15 })}<span>年度总结</span></a>
        <button class="btn btn-sm" data-prj-refresh>${icon('refresh')}<span>刷新</span></button>
        ${isArchived ? '' : `<button class="btn btn-primary btn-sm" data-new>${icon('plus')}<span>新建项目</span></button>`}
      </div>
    </div>
    <div class="wk-tabs">
      <button class="wk-tab ${curView === 'list' ? 'on' : ''}" data-pv="list">台账列表</button>
      <button class="wk-tab ${curView === 'board' ? 'on' : ''}" data-pv="board">阶段看板</button>
      <button class="wk-tab ${curView === 'archive' ? 'on' : ''}" data-pv="archive">完结台账</button>
    </div>
    ${statBar}
    ${filterCard}
    <div class="card">
      <div id="projectContent"></div>
    </div>
    </div>`;

  const content = viewEl.querySelector('#projectContent');
  renderContent(content);

  if (!isArchived) viewEl.querySelectorAll('[data-new]').forEach((b) => b.addEventListener('click', () => openProjectModal()));
  // 视图切换：list / board / archive
  viewEl.querySelectorAll('[data-pv]').forEach((b) => b.addEventListener('click', async () => {
    const v = b.dataset.pv;
    const prevV = state.projectView === 'archived' ? 'archive' : (q.view || 'list');
    if ((v === 'list' || v === 'board') && (prevV === 'list' || prevV === 'board') && prevV !== v) {
      pendingFormation = { from: prevV, to: v, old: captureProjectRects(viewEl) };
    } else {
      pendingFormation = null;
    }
    if (v === 'archive') { state.projectView = 'archived'; q.view = 'list'; }
    else { state.projectView = 'main'; q.view = v; }
    await reload();
  }));
  // 刷新按钮：复位筛选并重载
  const rfBtn = viewEl.querySelector('[data-prj-refresh]');
  if (rfBtn) rfBtn.addEventListener('click', () => {
    resetProjectFilters(q);
    reload();
    toast('已刷新');
  });
  viewEl.querySelectorAll('[data-filter]').forEach((c) => c.addEventListener('change', () => {
    const k = c.dataset.filter;
    if (k === 'unpaid' || k === 'toarchive') q[k] = c.checked ? '1' : '';
    else q[k] = c.value;
    reload();
  }));
  // 清除所有筛选：一键恢复默认
  const clearBtn = viewEl.querySelector('#clearFilter');
  if (clearBtn) clearBtn.addEventListener('click', () => {
    resetProjectFilters(q);
    reload();
  });
  // 来源下拉面板（浮层挂在 body 上，不受卡片 transform 影响，也不会被滚动容器裁剪）
  bindSrcFilter({
    wrap: viewEl.querySelector('.src-wrap'),
    open: srcPanelOpen,                              // reload 重渲染后恢复展开，支持连续多选
    onToggle: (v) => { srcPanelOpen = v; },
    onChange: (act) => {
      const nset = new Set(q.sourceNames || []);
      if (act.clear) { q.sourceCats = []; q.sourceNames = []; }
      else if (act.toggleCat) {
        const all = act.toggleCat.every((s) => nset.has(s));
        act.toggleCat.forEach((s) => (all ? nset.delete(s) : nset.add(s)));
        q.sourceNames = [...nset];
      } else if (act.toggleName) {
        if (act.checked) nset.add(act.toggleName); else nset.delete(act.toggleName);
        q.sourceNames = [...nset];
      }
      reload();
    },
  });

  // 弹窗详情：点项目名弹开（委托事件，覆盖列表/看板/完结异步渲染出的内容）
  // 注意：#view 是常驻元素，委托只能绑一次，否则每次 render 叠加一层监听 → 点一次触发 N 次
  if (!viewBound) {
    viewBound = true;
    viewEl.addEventListener('click', (e) => {
      const ce = e.target.closest && e.target.closest('[data-clear-empty]');
      if (ce) { resetProjectFilters(state.projectQuery); reload(); return; }
      const chip = e.target.closest && e.target.closest('[data-chip-remove]');
      if (chip) {
        const k = chip.dataset.chipRemove;
        const q2 = state.projectQuery;
        if (k === 'source') { q2.sourceCats = []; q2.sourceNames = []; }
        else if (k === 'sort') { q2.sort = ''; }
        else { q2[k] = ''; }
        reload();
        return;
      }
      const st = e.target.closest && e.target.closest('[data-stat-action]');
      if (st) { applyStatAction(st.dataset.statAction); return; }
      // 状态列整格只用于切换状态：点空白也打开状态下拉，不再冒泡成「打开项目详情」
      const stCell = e.target.closest && e.target.closest('td.col-status');
      if (stCell) {
        if (!e.target.closest('.ds-btn')) stCell.querySelector('.ds-btn')?.click();
        return;
      }
      if (e.target.closest && e.target.closest('select, option, button, input, label, .ds, .ds-pop, .btn, th')) return;
      // 带 data-opendetail 的链接（完结台账/看板）也走浮层，避免整页跳转后返回丢滚动位置
      const a = e.target.closest && e.target.closest('[data-opendetail]');
      if (a) { e.preventDefault(); openDetailModal(a.dataset.opendetail); return; }
      if (e.target.closest && e.target.closest('a')) return;
    });
    viewEl.addEventListener('keydown', (e) => {
      const st = e.target.closest && e.target.closest('[data-stat-action]');
      if (st && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); applyStatAction(st.dataset.statAction); }
    });
    // 状态内联下拉（列表/完结台账共用）：委托到 #view，重绘时无需反复绑定
    viewEl.addEventListener('change', onStatusDelegate);
  }
}

function renderList(container) {
  const oldTops = new Map();
  container.querySelectorAll('tbody tr[data-opendetail]').forEach((tr) => oldTops.set(tr.dataset.opendetail, tr.getBoundingClientRect().top));
  if (!state.projects.items.length) {
    const filtered = activeFilterList(state.projectQuery).length > 0;
    container.innerHTML = filtered
      ? `<div class="empty empty-filtered"><div>没有符合当前筛选条件的项目</div><button type="button" class="btn btn-sm" data-clear-empty>${icon('refresh')}<span>清除全部筛选</span></button></div>`
      : `<div class="empty">暂无项目，点右上角「新建项目」开始</div>`;
    return;
  }
  // 造价金额按实际存在的值显示：无审定就不占第二行，避免空「—」把行高撑高
  const amountHtml = (p) => {
    const isAudit = String(p.project_type || '').includes('审核');
    const firstTag = isAudit ? '送审' : '编制';
    const lines = [];
    if (p.submit_cents != null) lines.push(`<div class="amt-line"><span class="amt-tag amt-tag-first">${firstTag}</span><span class="amt-num">${fmt(p.submit_cents)}</span></div>`);
    if (p.audit_cents != null) lines.push(`<div class="amt-line"><span class="amt-tag amt-tag-audit">审定</span><span class="amt-num">${fmt(p.audit_cents)}</span></div>`);
    if (!lines.length) return '<span class="amt-none">—</span>';
    return `<div class="amt-two">${lines.join('')}</div>`;
  };
  // 应完成日期 + 超期/临期 badge（日期与徽标分两行，避免长徽标顶宽单元格撑出横向滚动条）
  const deadlineHtml = (p) => {
    if (!p.deadline_date) return '<span style="color:var(--text-3)">—</span>';
    const d = p.remaining_days;
    let badge = '';
    let color = 'var(--text-3)';
    if (!p.stage_done && d != null) {
      if (d < 0) { badge = `<span class="badge red">已超期 ${-d} 天</span>`; color = 'var(--red)'; }
      else if (d === 0) { badge = `<span class="badge orange">今天到期</span>`; color = 'var(--orange)'; }
      else if (d <= 7) { badge = `<span class="badge orange">${d} 天内</span>`; color = 'var(--orange)'; }
    }
    const strong = d != null && d <= 7 && !p.stage_done ? 600 : 400;
    return `<div class="dl-cell"><span style="color:${color};font-weight:${strong}">${p.deadline_date}</span>${badge}</div>`;
  };
  const items = sortedByHeader(state.projects.items || []);
  // 行布局：项目名可换行（行高随内容自适应），其余列固定宽度、不换行
  const rowHtml = (p) => {
    const overdueRow = !p.stage_done && p.remaining_days != null && p.remaining_days < 0;
    const missingRow = (p.missing_docs || 0) > 0;
    const srcTxt = [p.source_category, p.source].filter(Boolean).join(' · ');
    return `
    <tr class="pj-row${overdueRow ? ' is-overdue' : ''}${missingRow ? ' is-missing' : ''}" data-opendetail="${p.id}">
      <td>
        <div class="pj-name" data-opendetail="${p.id}"${srcTxt ? ` title="来源：${esc(srcTxt)}"` : ''}>${esc(p.name)}</div>
        <div class="pj-meta">${esc(dash(p.code))}${p.is_lead ? '<span class="badge blue">主办</span>' : ''}${p.missing_docs > 0 ? `<span class="badge red">缺件 ${p.missing_docs}</span>` : ''}${p.project_type ? `<span class="pj-type-inline">${esc(p.project_type)}</span>` : ''}${p.deadline_date ? `<span class="pj-due-inline">应完成 ${esc(p.deadline_date)}</span>` : ''}</div>
      </td>
      <td class="col-ctr nw"><span class="pj-type">${esc(dash(p.project_type))}</span></td>
      <td class="col-ctr"><span class="badge ${p.current_stage_status === '已完成' ? 'green' : (p.current_stage_status === '进行中' ? 'blue' : '')}">${esc(dash(p.current_stage_name))}</span></td>
      <td class="nw">${deadlineHtml(p)}</td>
      <td class="num">${amountHtml(p)}</td>
      <td class="col-ctr nw col-status">${statusBadge(p)}
        ${p.is_bad_debt ? '<br><span class="badge gray" style="margin-top:3px">坏账</span>' : ''}</td>
    </tr>`;
  };
  // 列宽：来源列隐藏后，项目列吃掉释放的空间；其余列固定（table-layout: fixed）
  const colgroup = `<colgroup>
      <col><col class="col-type"><col class="col-stage"><col class="col-due">
      <col class="col-amount"><col class="col-status">
    </colgroup>`;
  const th = (key, label, cls = '') => {
    const idx = headerSort.findIndex((x) => x.key === key);
    const cur = idx >= 0 ? headerSort[idx] : null;
    const rank = cur && headerSort.length > 1 ? `<span class="th-rank">${idx + 1}</span>` : '';
    return `<th class="${cls}${cls ? ' ' : ''}sortable${cur ? ' sorted ' + cur.dir : ''}" data-sort="${key}" tabindex="0" role="button" aria-sort="${cur ? (cur.dir === 'asc' ? 'ascending' : 'descending') : 'none'}">${label}${rank}</th>`;
  };
  const theadHtml = `<thead><tr>
      ${th('name', '项目')}${th('type', '类型', 'col-ctr')}${th('stage', '当前阶段', 'col-ctr')}${th('deadline', '应完成')}
      ${th('amount', '造价（元）', 'num')}${th('status', '状态', 'col-ctr')}
    </tr></thead>`;
  container.innerHTML = `<div class="table-wrap table-wrap-project"><table class="table table-projects">${colgroup}${theadHtml}<tbody>${items.map(rowHtml).join('')}</tbody></table></div>`;
  // 行平滑移动（FLIP）：只在同一张表内重排时播；首次进入/整页重绘没有旧坐标
  if (oldTops.size && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    container.querySelectorAll('tbody tr[data-opendetail]').forEach((tr) => {
      const old = oldTops.get(tr.dataset.opendetail);
      if (old == null) return;
      const dy = old - tr.getBoundingClientRect().top;
      if (Math.abs(dy) > 2) tr.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], { duration: 280, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    });
  }
  // 表头点击/键盘：asc → desc → 取消；新列排最前，旧列降为次级排序
  container.querySelectorAll('th[data-sort]').forEach((el) => {
    const act = () => {
      const key = el.dataset.sort;
      const idx = headerSort.findIndex((x) => x.key === key);
      if (idx === -1) { headerSort.unshift({ key, dir: 'asc' }); if (headerSort.length > 3) headerSort.length = 3; }
      else if (headerSort[idx].dir === 'asc') headerSort[idx].dir = 'desc';
      else headerSort.splice(idx, 1);
      saveHeaderSort();
      if (state.projectQuery.sort) {
        state.projectQuery.sort = '';
        saveProjectFilters();
        const chip = document.querySelector('.wk-view [data-chip-remove="sort"]');
        if (chip) chip.remove();
      }
      renderList(container);
    };
    el.addEventListener('click', (e) => { e.stopPropagation(); act(); });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); act(); }
    });
  });
}

// 阶段看板：同一看板分组内全部卡片按最高那张统一高度（视觉整齐；窗口变窄换行后自动重算）
let boardRO = null;
function equalizeBoardCards(container) {
  if (!container) return;
  const cards = [...container.querySelectorAll('.board-card')];
  if (!cards.length) return;
  // 整个阶段看板所有分组共用一个高度：取全看板最高那张卡片
  container.style.removeProperty('--board-card-h');
  container.querySelectorAll('.board-cat').forEach((cat) => cat.style.removeProperty('--board-card-h'));
  let max = 0;
  cards.forEach((c) => { max = Math.max(max, c.getBoundingClientRect().height); });
  if (max > 0) container.style.setProperty('--board-card-h', `${Math.ceil(max)}px`);
  const cats = container.querySelectorAll('.board-cat');
  if (typeof ResizeObserver !== 'undefined' && cats.length) {
    if (boardRO) boardRO.disconnect();
    const widths = new WeakMap();
    boardRO = new ResizeObserver((entries) => {
      let need = false;
      entries.forEach((en) => {
        const w = Math.round(en.contentRect.width);
        if (widths.get(en.target) !== w) { widths.set(en.target, w); need = true; }
      });
      if (need) equalizeBoardCards(container);
    });
    cats.forEach((cat) => { widths.set(cat, Math.round(cat.getBoundingClientRect().width)); boardRO.observe(cat); });
  }
}

// 看板类别：对应6个阶段模板字典
const BOARD_CATS = [
  ['compile_lead',     '编制（主办）'],
  ['compile_nonlead',  '编制（非主办）'],
  ['audit_lead',       '审核（主办）'],
  ['audit_nonlead',    '审核（非主办）'],
  ['custom',           '自定义'],
  ['legacy',           '自定义阶段'],
];

// 已完结台账：按接收(委托)年份归档，月份分组
function renderArchived(container) {
  const items = (state.projects && state.projects.items) || [];
  if (!items.length) { container.innerHTML = `<div class="empty">暂无已完结项目</div>`; return; }
  const yearOf = (p) => String(p.entrust_date || '').slice(0, 4) || String(p.created_at || '').slice(0, 4) || '?';
  const byYear = {};
  items.forEach((p) => { const y = yearOf(p); (byYear[y] = byYear[y] || []).push(p); });
  const years = Object.keys(byYear).sort((a, b) => +b - +a);
  const monthBlock = (recs) => {
    const byM = {};
    recs.forEach((p) => { const ym = String(p.entrust_date || '').slice(0, 7) || String(p.created_at || '').slice(0, 7); (byM[ym] = byM[ym] || []).push(p); });
    return Object.keys(byM).sort((a, b) => b.localeCompare(a)).map((ym) => `<div class="hist-month"><div class="hm-title">${ym}</div>${byM[ym].map((p) => `
      <div class="hist-item">
        <span><a class="link" href="#/projects/${p.id}" data-opendetail="${p.id}">${esc(p.name)}</a>${p.audit_cents != null ? ` · 审定 ${fmt(p.audit_cents)}` : ''}</span>
        <span style="display:flex;align-items:center;gap:8px">
          <span style="color:var(--text-3);font-size:13.5px">${esc(dash(p.code))}</span>
          <select class="status-inline" data-status="${p.id}" title="移出归档请改为进行中">${options('project_status', p.status, '')}</select>
        </span>
      </div>`).join('')}</div>`).join('');
  };
  // 时间下拉统一在顶部筛选栏；此处按年份分组，默认收缩，可单组点开或「全部展开」
  const exp = !!state.yearsExpanded;
  container.innerHTML = years.map((y) => `
    <div class="past-month">
      <div class="past-month-head ${exp ? 'open' : ''}" data-bmy="${y}"><span>${y} 年</span><span class="past-month-count">${byYear[y].length} 个</span><span class="past-month-caret">${icon('chevD', { size: 16, stroke: 2 })}</span></div>
      <div class="past-month-body ${exp ? '' : 'hidden'}">${monthBlock(byYear[y])}</div>
    </div>`).join('');
  container.querySelectorAll('.past-month-head').forEach((h) => h.addEventListener('click', () => {
    const body = h.nextElementSibling; const o = body.classList.contains('hidden');
    body.classList.toggle('hidden', !o); h.classList.toggle('open', o);
  }));
  // 归档项也可改状态（改回非终态即移出归档）；监听在 #view 委托上，避免重复绑定
}

function renderBoard(container) {
  container.innerHTML = `<div class="empty">加载看板…</div>`;
  // 看板也带上筛选条件（状态/类型/年份/来源/缺资料/超期），与筛选栏联动
  const q = state.projectQuery;
  const usp = new URLSearchParams();
  if (q.status) usp.set('status', q.status);
  if (q.type) usp.set('type', q.type);
  if (q.year) usp.set('year', q.year);
  (q.sourceCats || []).forEach((c) => usp.append('source_cats', c));
  (q.sourceNames || []).forEach((s) => usp.append('source_names', s));
  if (q.missing) usp.set('missing', q.missing);
  if (q.alert) usp.set('alert', q.alert);
  const qs = usp.toString();
  Promise.all(BOARD_CATS.map(([key]) => api(`/api/projects/board?cat=${key}${qs ? '&' + qs : ''}`)))
    .then((results) => {
      const boards = results.map((b, ix) => {
        const [, catLabel] = BOARD_CATS[ix];
        const total = b.columns.reduce((n, c) => n + c.projects.length, 0);
        return { b, catLabel, total };
      }).filter((x) => x.total > 0);
      if (!boards.length) {
        pendingFormation = null;
        container.innerHTML = activeFilterList(q).length
          ? `<div class="empty empty-filtered"><div>当前筛选下没有可展示的看板项目</div><button type="button" class="btn btn-sm" data-clear-empty>${icon('refresh')}<span>清除全部筛选</span></button></div>`
          : `<div class="empty">暂无进行中的看板项目，去「台账列表」查看全部</div>`;
        return;
      }
      // 只展示有项目的看板组；每组一行四阶段网格铺满，多于四列时横向滚动
      container.innerHTML = `<div class="board-tip">${icon('grip', { size: 13 })}<span>拖动卡片到其它阶段列即可推进阶段</span></div>` + boards.map(({ b, catLabel, total }) => `
        <div class="board-cat">
          <div class="board-cat-head"><span>${catLabel}</span><span class="board-cnt">${total}</span></div>
          <div class="board">${b.columns.map((col) => `
            <div class="board-col" data-stage="${esc(col.name)}">
              <h3><span>${esc(col.name)}</span><span class="col-cnt">${col.projects.length}</span></h3>
              ${col.projects.map((p) => {
                const doOverdue = !p.stage_done && p.remaining_days < 0;
                const doDueSoon = !p.stage_done && p.remaining_days >= 0 && p.remaining_days <= 3;
                const dayTxt = (!p.stage_done && p.remaining_days != null)
                  ? (p.remaining_days < 0 ? `超 ${-p.remaining_days} 天` : `${p.remaining_days} 天`) : '';
                const cls = doOverdue ? 'overdue' : (doDueSoon ? 'duesoon' : '');
                const metaParts = [];
                if (p.code) metaParts.push(`<span class="board-code">${esc(p.code)}</span>`);
                if (p.client_unit) metaParts.push(`<span>${esc(p.client_unit)}</span>`);
                if (dayTxt) metaParts.push(`<span class="board-days${doOverdue ? ' overdue' : (doDueSoon ? ' soon' : '')}">${dayTxt}</span>`);
                if (p.missing_docs > 0) metaParts.push(`<span class="badge red">缺件 ${p.missing_docs}</span>`);
                return `
                <div class="board-card ${cls}" draggable="false" data-id="${p.id}" title="按住卡片拖到其它阶段列即可推进阶段">
                  <div class="name"><span class="board-grip">${icon('grip', { size: 13 })}</span><a class="link" href="#/projects/${p.id}" draggable="false" data-opendetail="${p.id}">${esc(p.name)}</a></div>
                  ${metaParts.length ? `<div class="meta">${metaParts.join('')}</div>` : ''}
                </div>`;
              }).join('')}
            </div>`).join('')}
          </div>
        </div>`).join('');
      equalizeBoardCards(container);
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => equalizeBoardCards(container));
      playFormation(container);

      // 拖拽推进阶段：指针事件自管，不依赖 HTML5 原生拖放（链接/嵌套节点下也能从卡片任意位置拖起）
      const moveCardToStage = async (cardId, stageName) => {
        try {
          const det = await api(`/api/projects/${cardId}`);
          const stage = det.stages.find((s) => s.name === stageName);
          if (!stage) { toast(`该项目无「${stageName}」阶段`); return; }
          await api(`/api/projects/${cardId}/stage`, { method: 'POST', body: { stage_id: stage.id } });
          toast('已推进阶段');
          await refreshContentOnly();
        } catch (e) {
          toast(e.message || '推进失败');
        }
      };
      container.querySelectorAll('.board-card').forEach((card) => {
        card.addEventListener('dragstart', (e) => e.preventDefault());
        card.addEventListener('pointerdown', (e) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          if (e.isPrimary === false) return;
          const startX = e.clientX, startY = e.clientY;
          const board = card.closest('.board');
          const srcCol = card.closest('.board-col');
          const cardId = card.dataset.id;
          let active = false, ghost = null, lastCol = null, startedTimer = 0;

          const clearHover = () => {
            if (lastCol) lastCol.classList.remove('drag-over');
            lastCol = null;
          };
          const cleanup = () => {
            document.removeEventListener('pointermove', onMove, true);
            document.removeEventListener('pointerup', onUp, true);
            document.removeEventListener('pointercancel', onCancel, true);
            clearHover();
            if (ghost) { ghost.remove(); ghost = null; }
            card.classList.remove('dragging');
            document.body.classList.remove('board-dragging');
          };
          const onMove = (ev) => {
            if (!active) {
              if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
              active = true;
              const r = card.getBoundingClientRect();
              ghost = card.cloneNode(true);
              ghost.classList.remove('dragging');
              ghost.classList.add('board-drag-ghost');
              ghost.removeAttribute('data-id');
              ghost.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;margin:0;padding:${getComputedStyle(card).padding};box-sizing:border-box;pointer-events:none;z-index:9999;opacity:.96;transition:none;box-shadow:var(--shadow-2);`;
              document.body.appendChild(ghost);
              card.classList.add('dragging');
              document.body.classList.add('board-dragging');
              try { card.setPointerCapture(e.pointerId); } catch {}
              window.getSelection()?.removeAllRanges?.();
            }
            ev.preventDefault();
            if (ghost) ghost.style.transform = `translate(${ev.clientX - startX}px, ${ev.clientY - startY}px) rotate(1.2deg) scale(1.02)`;
            const under = document.elementFromPoint(ev.clientX, ev.clientY);
            const col = under && under.closest ? under.closest('.board-col') : null;
            const valid = col && col.closest('.board') === board;
            if (lastCol && lastCol !== col) lastCol.classList.remove('drag-over');
            lastCol = valid ? col : null;
            if (lastCol) lastCol.classList.add('drag-over');
          };
          const swallowClick = () => {
            const swallow = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
            document.addEventListener('click', swallow, true);
            setTimeout(() => document.removeEventListener('click', swallow, true), 50);
          };
          const onUp = (ev) => {
            const wasActive = active;
            const col = lastCol;
            cleanup();
            if (!wasActive) return;
            swallowClick();
            if (col && col !== srcCol) moveCardToStage(cardId, col.dataset.stage);
          };
          const onCancel = () => { const wasActive = active; cleanup(); if (wasActive) swallowClick(); };
          document.addEventListener('pointermove', onMove, true);
          document.addEventListener('pointerup', onUp, true);
          document.addEventListener('pointercancel', onCancel, true);
        });
      });
    }).catch((e) => { container.innerHTML = `<div class="empty">看板加载失败：${e.message}</div>`; });
}
export function openProjectModal(id, forcedP) {
  const isEdit = !!id;
  const p = forcedP || state.projects.items.find((x) => x.id === id);
  // 归档项目不在列表数据里 → 实时拉取，避免编辑框内容全空
  if (isEdit && !p) {
    api(`/api/projects/${id}`).then((det) => openProjectModal(id, det.project)).catch((e) => err(e.message));
    return;
  }
  const f = (k) => (isEdit && p ? (p[k] ?? '') : '');
  openModal({
    title: isEdit ? '编辑项目' : '新建项目',
    body: `
      <div class="form-grid">
        <div class="form-row" style="grid-column:1/-1"><label>项目名称 <span class="req">*</span></label><input id="f_name" class="input" value="${esc(f('name'))}"></div>
        <div class="form-row"><label>项目编号（留空自动生成）</label><input id="f_code" class="input" value="${esc(f('code'))}"></div>
        <div class="form-row"><label>项目类型</label><select id="f_type" class="input">${options('project_type', f('project_type'), '—')}</select></div>
        <div class="form-row"><label>报告文号</label>
          <input id="f_report" class="input" value="${esc(f('report_no'))}">
          <span id="reportHint" style="font-size:13.5px;color:var(--orange);min-height:17px;display:block"></span>
        </div>
        <div class="form-row"><label>项目区域</label><input id="f_region" class="input" value="${esc(f('region'))}"></div>
        <div class="form-row"><label>委托单位</label><input id="f_client" class="input" value="${esc(f('client_unit'))}"></div>
        <div class="form-row"><label>委托时间</label><input id="f_entrust" class="input datepicker" type="text" readonly value="${f('entrust_date')}"></div>
        <div class="form-row"><label>时限（天）</label><input id="f_days" class="input" type="number" min="0" value="${f('deadline_days')}" placeholder="填天数"></div>
        <div class="form-row"><label>应完成日期</label><input id="f_deadline" class="input datepicker" type="text" readonly value="${f('deadline_date')}" placeholder="或直接选日期"></div>
        <div class="form-row"><label>来源类别</label><select id="f_source_cat" class="input">${options('source_category', f('source_category'), '—')}</select></div>
        <div class="form-row"><label>来源名称</label>
          <input id="f_source" class="input" value="${esc(f('source'))}" list="srcList" placeholder="公司名 / 人名等">
          <datalist id="srcList">${(state.projects.sourceNames || []).map((s) => `<option value="${esc(s)}">`).join('')}</datalist></div>
        <div class="form-row"><label>建设单位</label><input id="f_build" class="input" value="${esc(f('build_unit'))}"></div>
        <div class="form-row"><label>施工单位</label><input id="f_construct" class="input" value="${esc(f('construct_unit'))}"></div>
        <div class="form-row"><label id="f_submit_label">送审造价（元）· 对方编制送审</label><input id="f_submit" class="input" value="${p && p.submit_cents != null ? (p.submit_cents / 100) : ''}"></div>
        <div class="form-row"><label id="f_audit_label">审定造价（元）· 我方审核</label><input id="f_audit" class="input" value="${p && p.audit_cents != null ? (p.audit_cents / 100) : ''}"></div>
        <div id="f_amount_hint" style="grid-column:1/-1;font-size:13.5px;color:var(--text-3);margin:-8px 0 8px"></div>
        <div class="form-row" style="grid-column:1/-1"><label>建筑面积（m²）</label><input id="f_area" class="input" value="${f('area_m2')}"></div>
        <div class="form-row"><label>项目状态</label><select id="f_status" class="input">${options('project_status', f('status'), '')}</select></div>
        <div class="form-row"><label>是否主办</label>
          <label class="switch">
            <input type="checkbox" id="f_is_lead" ${f('is_lead') ? 'checked' : ''}>
            <span class="slider"></span>
            <span class="switch-label">本项目由我主办</span>
          </label></div>
        <div class="form-row" style="grid-column:1/-1"><label>备注</label><textarea id="f_remark" class="input">${esc(f('remark'))}</textarea></div>
      </div>`,
    footer: [
      { text: '取消', class: '' },
      { text: '保存', class: 'btn-primary', onClick: async (close) => {
        const body = {
          name: document.getElementById('f_name').value.trim(),
          code: document.getElementById('f_code').value.trim(),
          project_type: document.getElementById('f_type').value,
          report_no: document.getElementById('f_report').value.trim(),
          region: document.getElementById('f_region').value.trim(),
          client_unit: document.getElementById('f_client').value.trim(),
          build_unit: document.getElementById('f_build').value.trim(),
          construct_unit: document.getElementById('f_construct').value.trim(),
          entrust_date: document.getElementById('f_entrust').value,
          deadline_days: document.getElementById('f_days').value,
          deadline_date: document.getElementById('f_deadline').value,
          submit_amount: document.getElementById('f_submit').value,
          audit_amount: document.getElementById('f_audit').value,
          area_m2: document.getElementById('f_area').value,
          status: document.getElementById('f_status').value,
          is_lead: document.getElementById('f_is_lead').checked,
          source_category: document.getElementById('f_source_cat').value,
          source: document.getElementById('f_source').value.trim(),
          remark: document.getElementById('f_remark').value.trim(),
        };
        try {
          if (isEdit) await api(`/api/projects/${id}`, { method: 'PATCH', body });
          else await api('/api/projects', { method: 'POST', body });
          close(); toast('已保存');
          await refreshContentOnly();
          await refreshIfOpen();   // 详情浮层同步刷新（如「主办」徽章增减）
          // 整页详情（hash 路由）也通知自刷新（例如备注修改后要立即回显）
          window.dispatchEvent(new CustomEvent('zj:project-saved', { detail: { id } }));
        } catch (e) { err(e.message); }
      } },
    ],
    // 文号重复：仅提示，不阻止保存（PRD FR-PRJ-09）
    onMount: (bodyEl) => {
      // 委托时间 + 应完成日期：绑定模块化日期选择
      const entrustEl = bodyEl.querySelector('#f_entrust');
      const daysEl = bodyEl.querySelector('#f_days');
      const deadlineEl = bodyEl.querySelector('#f_deadline');
      toPicker(entrustEl);
      toPicker(deadlineEl);
      // 时限（天）与应完成日期联动：改天数→算日期；改日期→算天数
      const syncDeadlineFromDays = () => {
        const ed = entrustEl.value, dv = daysEl.value.trim();
        if (ed && dv !== '' && !isNaN(Number(dv))) deadlineEl.value = addDays(ed, Number(dv));
      };
      const syncDaysFromDeadline = () => {
        const ed = entrustEl.value, dd = deadlineEl.value;
        if (ed && dd) { const n = diffDays(ed, dd); daysEl.value = n >= 0 ? n : ''; }
      };
      daysEl.addEventListener('input', syncDeadlineFromDays);
      deadlineEl.addEventListener('change', syncDaysFromDeadline);
      entrustEl.addEventListener('change', () => {
        if (daysEl.value.trim() !== '') syncDeadlineFromDays();
        else if (deadlineEl.value) syncDaysFromDeadline();
      });
      // 新建时预填下一个可用编号（年份-序号）；手动改过以手动为准
      if (!isEdit) {
        api('/api/projects/next-code').then((r) => {
          const codeEl = bodyEl.querySelector('#f_code');
          if (codeEl && r && r.code) codeEl.value = r.code;
        }).catch(() => {});
      }
      // 金额字段随项目类型变化（2i，按关键字自动适配，新增类型无需改代码）：
      //   含"编制" → 第一栏显示「编制造价（我方编制）」，第二栏「审定造价（对方审核）」
      //   含"审核" → 第一栏显示「送审造价（对方编制送审）」，第二栏「审定造价（我方审核）」
      //   其余     → 默认按编制模式显示
      const typeSel = bodyEl.querySelector('#f_type');
      const firstLabel = bodyEl.querySelector('#f_submit_label');
      const submitRow = bodyEl.querySelector('#f_submit') && bodyEl.querySelector('#f_submit').closest('.form-row');
      const auditLabel = bodyEl.querySelector('#f_audit_label');
      const amountHint = bodyEl.querySelector('#f_amount_hint');
      const applyAmountMode = () => {
        if (!typeSel || !submitRow) return;
        const t = String(typeSel.value || '');
        const isAudit = t.includes('审核');
        if (auditLabel) auditLabel.textContent = isAudit ? '审定造价（元）· 我方审核' : '审定造价（元）· 对方审核';
        if (firstLabel) {
          firstLabel.textContent = isAudit ? '送审造价（元）· 对方编制送审' : '编制造价（元）· 我方编制';
        }
        if (amountHint) amountHint.textContent = isAudit
          ? '审核类：登记送审金额与审定金额后，自动计算核减额、核减率'
          : '编制类：第一栏填我方编制的造价，第二栏填对方审核后的审定金额（如有）';
      };
      if (typeSel) typeSel.addEventListener('change', applyAmountMode);
      applyAmountMode();

      const input = bodyEl.querySelector('#f_report');
      const hint = bodyEl.querySelector('#reportHint');
      if (!input || !hint) return;
      const check = async () => {
        const no = input.value.trim();
        if (!no) { hint.textContent = ''; return; }
        try {
          const r = await api(`/api/projects/check-report-no?no=${encodeURIComponent(no)}`);
          if (r.exists && r.project && Number(r.project.id) !== Number(id)) {
            hint.textContent = `注意：该文号已用于「${r.project.name}」`;
          } else if (r.exists) {
            hint.textContent = '注意：该文号已存在';
          } else {
            hint.textContent = '';
          }
        } catch { hint.textContent = ''; }
      };
      input.addEventListener('blur', check);
      input.addEventListener('change', check);
    },
  });
}
