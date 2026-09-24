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
    const q = state.projectQuery;
    q.q = ''; q.status = ''; q.type = ''; q.source = '';
    q.sourceCats = []; q.sourceNames = []; q.client = ''; q.bad = '';
    q.unpaid = ''; q.missing = ''; q.year = ''; q.toarchive = ''; q.alert = ''; q.sort = ''; q.dir = '';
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
  if (state.projectView === 'archived') usp.set('archived', '1');
  state.projects = await api(`/api/projects?${usp}`);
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
  const TERMINAL = ['已完结', '已终止'];
  const yNow = String(new Date().getFullYear());
  const activeCount = items.filter((p) => !TERMINAL.includes(p.status || '')).length;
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
  if (isArchived) {
    return `
      <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--green-bg);color:var(--green)">${icon('check')}</span><div><div class="wk-stat-num" style="color:var(--green)">${s.yearArchived}<small> 个</small></div><div class="wk-stat-lbl">本年完结项目</div></div></div>
      <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--bg-2);color:var(--text-2)">${icon('file')}</span><div><div class="wk-stat-num">${s.historyArchived}<small> 个</small></div><div class="wk-stat-lbl">历史完结项目</div></div></div>`;
  }
  return `
    <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--primary-soft);color:var(--primary-dark)">${icon('doc')}</span><div><div class="wk-stat-num" style="color:var(--primary-dark)">${s.activeCount}<small> 个</small></div><div class="wk-stat-lbl">在办项目</div></div></div>
    <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--red-bg);color:var(--red)">${icon('alert')}</span><div><div class="wk-stat-num" style="color:var(--red)">${s.missingCount}<small> 个</small></div><div class="wk-stat-lbl">缺件项目</div></div></div>
    <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--orange-bg);color:var(--orange)">${icon('clock')}</span><div><div class="wk-stat-num" style="color:var(--orange)">${s.overdue}<small> 个</small></div><div class="wk-stat-lbl">超期项目</div></div></div>
    <div class="wk-stat-card"><span class="wk-stat-ic" style="background:var(--green-bg);color:var(--green)">${icon('check')}</span><div><div class="wk-stat-num" style="color:var(--green)">${s.yearDone}<small> 个</small></div><div class="wk-stat-lbl">本年已完成</div></div></div>`;
}

// 内容区渲染分发：列表 / 阶段看板 / 完结台账
function renderContent(container) {
  if (state.projectView === 'archived') renderArchived(container);
  else if ((state.projectQuery.view || '') === 'board') renderBoard(container);
  else renderList(container);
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
    const nd = computeStats(items, isArchived);
    descEl.textContent = isArchived
      ? `完结归档 ${items.length} 个项目 · 按年折叠查看`
      : `在办 ${nd.activeCount} 个 · 缺件 ${nd.missingCount} 个 · 超期 ${nd.overdue} 个 · 本年已完成 ${nd.yearDone} 个`;
  }
  const countEl = viewEl.querySelector('#prjCount');
  if (countEl) countEl.textContent = `共 ${items.length} 个项目`;
  const content = viewEl.querySelector('#projectContent');
  if (content) renderContent(content);
}

// ---- 列表虚拟滚动（台账主列表桌面端）：只渲染可视区行，滚动/缩放时重算窗口 ----
// 用「顶部占位 + 可视行 + 底部占位」保持表格总高度与真实数据一致，滚动条不跳变。
// 列对齐由真实 <table> 布局保证；固定行高需与下面 .virtual 表格行的 height 一致。
const VIRT_ROW_H = 56;        // 桌面行高（px）
const VIRT_OVERSCAN = 8;      // 可视区外额外预渲染行数（补偿行高误差）
const VIRT_MIN_ROWS = 30;     // 行数低于该值走全量渲染（小列表虚拟化反而更慢）
let vtb = null;               // 当前虚拟 tbody（null = 当前不是虚拟列表）
let vtRows = [];              // 行 HTML 数组
let vtLen = 0;
let vtStart = -1;
let vtEnd = -1;
let vtRaf = 0;
let vtBound = false;

function vtClear() { vtb = null; vtRows = []; vtLen = 0; vtStart = -1; vtEnd = -1; }

// 移动端卡片布局（<768）判断：依赖 matchMedia，单测环境无则按窄屏返回 false
function isMobileView() {
  return !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 767px)').matches);
}

// 仅宽屏桌面启虚拟滚动：手机/平板走全量渲染（自然行高，杜绝重叠）。依赖 matchMedia，单测环境无则按窄屏处理
function isWideDesktop() {
  return !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(min-width: 1024px)').matches);
}

// 断点跨越监听：窗口缩放跨过 767/1024 时，即时重渲染台账内容区，
// 让「表格<->卡片」「虚拟<->全量」切换干净（其余模块由纯 CSS 媒体查询自动响应，无需 JS）
let bpBound = false;
let bpMobile = false;
let bpDesktop = false;
function bindBreakpointRerender() {
  if (bpBound || typeof window === 'undefined' || !window.addEventListener) return;
  bpBound = true;
  bpMobile = isMobileView();
  bpDesktop = isWideDesktop();
  window.addEventListener('resize', () => {
    const m = isMobileView();
    const d = isWideDesktop();
    if (m === bpMobile && d === bpDesktop) return;   // 没跨断点，忽略连续 resize
    bpMobile = m; bpDesktop = d;
    const viewEl = qs('#view');
    const content = viewEl && viewEl.querySelector('#projectContent');
    if (content) { vtClear(); renderContent(content); }
  });
}

// 计算当前可视行窗口 [start, end)
function vtWindow() {
  if (!vtb || !vtb.isConnected) return [0, 0];
  const top = vtb.getBoundingClientRect().top;   // tbody 顶相对视口
  const vh = window.innerHeight;
  const start = Math.max(0, Math.floor(-top / VIRT_ROW_H) - VIRT_OVERSCAN);
  const end = Math.min(vtLen, Math.ceil((vh - top) / VIRT_ROW_H) + VIRT_OVERSCAN);
  return [start, Math.max(start + 1, end)];
}

function vtRender() {
  if (!vtb || !vtb.isConnected) return;
  const [start, end] = vtWindow();
  if (start === vtStart && end === vtEnd) return;   // 窗口未变，不重建
  vtStart = start; vtEnd = end;
  const spacer = (n) => (n > 0 ? `<tr class="vpad" style="height:${n * VIRT_ROW_H}px"><td colspan="8"></td></tr>` : '');
  vtb.innerHTML = spacer(start) + vtRows.slice(start, end).join('') + spacer(vtLen - end);
}

function vtOnScroll() {
  if (!vtb || !vtb.isConnected || vtRaf) return;
  vtRaf = requestAnimationFrame(() => { vtRaf = 0; vtRender(); });
}

function vtBindOnce() {
  if (vtBound) return;
  vtBound = true;
  window.addEventListener('scroll', vtOnScroll, { passive: true });
  window.addEventListener('resize', vtOnScroll);
}

// 状态内联下拉（列表 / 完结台账共用）：借 #view 委托监听，避免虚拟滚动重建时反复绑定
async function onStatusDelegate(e) {
  const sel = e.target.closest && e.target.closest('[data-status]');
  if (!sel) return;
  try {
    await api(`/api/projects/${sel.dataset.status}`, { method: 'PATCH', body: { status: sel.value } });
    toast('状态已更新');
  } catch (x) { err(x.message); }
  await refreshContentOnly();
}

export function render(viewEl) {
  const items = state.projects.items || [];
  const q = state.projectQuery;
  const isArchived = state.projectView === 'archived';

  const statBar = `<div class="wk-stat-row" id="prjStats" style="margin-bottom:12px">${statHtml(isArchived)}</div>`;

  const s = computeStats(items, isArchived);
  const headDesc = isArchived
    ? `完结归档 ${items.length} 个项目 · 按年折叠查看`
    : `在办 ${s.activeCount} 个 · 缺件 ${s.missingCount} 个 · 超期 ${s.overdue} 个 · 本年已完成 ${s.yearDone} 个`;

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

  // 筛选栏：年份 → 来源 → 类型 → 状态 → 超期 → 排序 → 缺资料 → 清除筛选 → 计数
  const filterCard = `
    <div class="card" style="margin-bottom:12px">
      <div class="ledger-filters" style="margin-bottom:0">
        <select class="filter-sel" data-filter="year">${yearOpts}</select>
        ${srcFilter}
        <select class="filter-sel" data-filter="type">${options('project_type', q.type, '类型：全部')}</select>
        ${isArchived ? '' : `<select class="filter-sel" data-filter="status">${options('project_status', q.status, '状态：全部')}</select>`}
        ${isArchived ? '' : `<select class="filter-sel" data-filter="alert" title="超期预警">
          <option value=""${!q.alert ? ' selected' : ''}>超期：全部</option>
          <option value="7d"${q.alert === '7d' ? ' selected' : ''}>7天内</option>
          <option value="overdue"${q.alert === 'overdue' ? ' selected' : ''}>已超期</option>
        </select>`}
        ${isArchived ? '' : `<select class="filter-sel" data-filter="sort" title="排序方式" style="width:96px">
          <option value="default"${!q.sort || q.sort === 'default' ? ' selected' : ''}>排序：默认</option>
          <option value="code"${q.sort === 'code' ? ' selected' : ''}>编号大→小</option>
          <option value="entrust"${q.sort === 'entrust' ? ' selected' : ''}>接收时间近→远</option>
          <option value="deadline"${q.sort === 'deadline' ? ' selected' : ''}>应完成时间近→远</option>
          <option value="created"${q.sort === 'created' ? ' selected' : ''}>新建时间近→远</option>
        </select>`}
        ${isArchived ? '' : `<label class="chk-label"><input type="checkbox" data-filter="missing" ${q.missing ? 'checked' : ''}>缺资料</label>`}
        <button class="btn btn-sm" id="clearFilter">清除筛选</button>
        <span id="prjCount" style="margin-left:auto;font-size:12px;color:var(--text-3);white-space:nowrap">共 ${state.projects.items.length} 个项目</span>
      </div>
    </div>`;

  const curView = isArchived ? 'archive' : (q.view === 'board' ? 'board' : 'list');

  viewEl.innerHTML = `
    <div class="wk-view">
    <div class="wk-pagehead">
      <div class="wk-ic" style="background:var(--primary-soft);color:var(--primary-dark)">${icon('projects')}</div>
      <div><div class="wk-tit">${isArchived ? '完结台账' : '项目台账'}</div><div class="wk-desc" id="prjDesc">${headDesc}</div></div>
      <div class="wk-ops">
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
  viewEl.querySelectorAll('[data-pv]').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.pv;
    if (v === 'archive') { state.projectView = 'archived'; q.view = 'list'; }
    else { state.projectView = 'main'; q.view = v; }
    reload();
  }));
  // 刷新按钮：复位筛选并重载
  const rfBtn = viewEl.querySelector('[data-prj-refresh]');
  if (rfBtn) rfBtn.addEventListener('click', () => {
    Object.assign(q, { q: '', status: '', type: '', source: '', sourceCats: [], sourceNames: [], client: '', bad: '', unpaid: '', missing: '', year: '', alert: '', toarchive: '', sort: '', dir: '' });
    reload();
    toast('已刷新');
  });
  viewEl.querySelectorAll('[data-filter]').forEach((c) => c.addEventListener('change', () => {
    const k = c.dataset.filter;
    if (k === 'unpaid' || k === 'missing' || k === 'toarchive') q[k] = c.checked ? '1' : '';
    else q[k] = c.value;
    reload();
  }));
  // 清除所有筛选：一键恢复默认
  const clearBtn = viewEl.querySelector('#clearFilter');
  if (clearBtn) clearBtn.addEventListener('click', () => {
    Object.assign(q, { q: '', status: '', type: '', source: '', sourceCats: [], sourceNames: [], client: '', bad: '', unpaid: '', missing: '', year: '', alert: '', toarchive: '', sort: '', dir: '' });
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
      const a = e.target.closest && e.target.closest('[data-opendetail]');
      if (a) { e.preventDefault(); openDetailModal(a.dataset.opendetail); }
    });
    // 状态内联下拉（列表/完结台账/虚拟列表共用）：委托到 #view，虚拟滚动重建时无需反复绑定
    viewEl.addEventListener('change', onStatusDelegate);
    // 断点跨越时即时重渲染台账，保证表格<->卡片、虚拟<->全量切换干净
    bindBreakpointRerender();
  }
}

function renderList(container) {
  if (!state.projects.items.length) {
    container.innerHTML = `<div class="empty">暂无项目，点右上角「新建项目」开始</div>`;
    return;
  }
  // 造价金额两行显示：预算/编制类上面「编制」下面「审定」，审核类上面「送审」下面「审定」
  const amountHtml = (p) => {
    const isAudit = String(p.project_type || '').includes('审核');
    const firstTag = isAudit ? '送审' : '编制';
    const first = p.submit_cents != null ? fmt(p.submit_cents) : '—';
    const second = p.audit_cents != null ? fmt(p.audit_cents) : '—';
    return `<div class="amt-two">
      <div class="amt-line"><span class="amt-tag">${firstTag}</span><span class="amt-num">${first}</span></div>
      <div class="amt-line"><span class="amt-tag">审定</span><span class="amt-num">${second}</span></div>
    </div>`;
  };
  // 应完成日期 + 超期/临期 badge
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
    return `<span style="color:${color};font-weight:${d != null && d <= 7 && !p.stage_done ? 600 : 400}">${p.deadline_date} ${badge}</span>`;
  };
  const items = state.projects.items || [];
  // 虚拟模式元信息单行：编号 + 主办 + 缺件徽标（与普通列表同一行布局，主办不放到名称后）
  const vainline = (p) => `${esc(dash(p.code))}${p.is_lead ? ' <span class="badge blue">主办</span>' : ''}${p.missing_docs > 0 ? ` <span class="badge red">缺件 ${p.missing_docs}</span>` : ''}`;
  // virt=true 时强制名称单行省略 + 单元格不换行：保证每行恒定行高，虚拟滚动窗口计算才准确
  const rowHtml = (p, virt) => `
    <tr>
      <td style="width:22%">
        ${virt
          ? `<div style="font-weight:600;color:var(--text);cursor:pointer;display:flex;align-items:center;white-space:nowrap;overflow:hidden" title="${esc(p.name)}" data-opendetail="${p.id}"><span style="overflow:hidden;text-overflow:ellipsis">${esc(p.name)}</span></div>`
          : `<div style="font-weight:600;color:var(--text);cursor:pointer;display:flex;align-items:center;gap:6px;flex-wrap:wrap" data-opendetail="${p.id}">${esc(p.name)}</div>`}
        <div style="font-size:11px;color:var(--text-3);margin-top:3px;display:flex;align-items:center;gap:5px;flex-wrap:wrap">${virt ? vainline(p) : ''}${virt ? '' : `
          ${esc(dash(p.code))}
          ${p.is_lead ? '<span class="badge blue">主办</span>' : ''}
          ${p.missing_docs > 0 ? `<span class="badge red">缺件 ${p.missing_docs}</span>` : ''}`}
        </div>
      </td>
      <td class="col-ctr" data-label="类型" style="width:92px"><span class="badge" style="background:var(--bg-2);color:var(--text-2)">${esc(dash(p.project_type))}</span></td>
      <td data-label="来源" style="width:17%;font-size:12px;color:var(--text-2)">${esc(dash(p.source_category))}${p.source ? (p.source_category ? '·' : '') + esc(p.source) : ''}</td>
      <td class="col-ctr" data-label="当前阶段"><span class="badge ${p.current_stage_status === '已完成' ? 'green' : (p.current_stage_status === '进行中' ? 'blue' : '')}">${esc(dash(p.current_stage_name))}</span></td>
      <td data-label="应完成" style="width:128px;white-space:nowrap">${deadlineHtml(p)}</td>
      <td class="num" data-label="造价（元）" style="width:160px">${amountHtml(p)}</td>
      <td class="col-ctr" data-label="状态" style="width:104px">${statusBadge(p)}
        ${p.is_bad_debt ? '<br><span class="badge gray" style="margin-top:3px">坏账</span>' : ''}</td>
      <td style="width:64px;text-align:right"><button class="btn btn-sm" data-opendetail="${p.id}">详情</button></td>
    </tr>`;
  const theadHtml = `<thead><tr>
      <th style="width:22%">项目</th><th class="col-ctr" style="width:92px">类型</th><th style="width:17%">来源</th><th class="col-ctr">当前阶段</th><th style="width:128px">应完成</th>
      <th class="num" style="width:160px">造价（元）</th><th class="col-ctr" style="width:104px">状态</th><th style="width:64px"></th>
    </tr></thead>`;
  // 非宽屏桌面（手机/平板）或行数不多 → 全量渲染（自然行高，杜绝重叠）；否则宽屏虚拟滚动
  if (!isWideDesktop() || items.length < VIRT_MIN_ROWS) {
    vtClear();
    container.innerHTML = `<div class="table-wrap"><table class="table table-projects">${theadHtml}<tbody>${items.map((p) => rowHtml(p, false)).join('')}</tbody></table></div>`;
    return;
  }
  container.innerHTML = `<div class="table-wrap"><table class="table table-projects virtual">${theadHtml}<tbody></tbody></table></div>`;
  vtb = container.querySelector('.virtual tbody');
  vtRows = items.map((p) => rowHtml(p, true));
  vtLen = items.length;
  vtStart = -1; vtEnd = -1;
  vtBindOnce();
  vtRender();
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
  container.innerHTML = `<div class="empty">加载中…</div>`;
  const q = state.projectQuery;
  const usp = new URLSearchParams();
  usp.set('archived', '1');
  if (q.year) usp.set('year', q.year);
  if (q.type) usp.set('type', q.type);
  (q.sourceCats || []).forEach((c) => usp.append('source_cats', c));
  (q.sourceNames || []).forEach((s) => usp.append('source_names', s));
  api(`/api/projects?${usp}`).then((b) => {
    const items = b.items || [];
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
            <span style="color:var(--text-3);font-size:12px">${esc(dash(p.code))}</span>
            <select class="status-inline" data-status="${p.id}" title="移出归档请改为进行中">${options('project_status', p.status, '')}</select>
          </span>
        </div>`).join('')}</div>`).join('');
    };
    // 时间下拉统一在顶部筛选栏；此处按年份分组，默认收缩，可单组点开或「全部展开」
    const exp = !!state.yearsExpanded;
    container.innerHTML = years.map((y) => `
      <div class="past-month">
        <div class="past-month-head" data-bmy="${y}"><span>${y} 年</span><span class="past-month-count">${byYear[y].length} 个</span><span class="past-month-caret">${exp ? '▾' : '▸'}</span></div>
        <div class="past-month-body ${exp ? '' : 'hidden'}">${monthBlock(byYear[y])}</div>
      </div>`).join('');
    container.querySelectorAll('.past-month-head').forEach((h) => h.addEventListener('click', () => {
      const body = h.nextElementSibling; const o = body.classList.contains('hidden');
      body.classList.toggle('hidden', !o); h.querySelector('.past-month-caret').textContent = o ? '▾' : '▸';
    }));
    // 归档项也可改状态（改回非终态即移出归档）；监听在 #view 委托上，避免重复绑定
  }).catch((e) => { container.innerHTML = `<div class="empty">已完结加载失败：${e.message}</div>`; });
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
      // 三类（编制/审核/自定义）同时平铺展示，各自一个可横向看板
      container.innerHTML = results.map((b, ix) => {
        const [, catLabel] = BOARD_CATS[ix];
        return `<div class="board-cat">
          <div class="board-cat-head">${catLabel}</div>
          <div class="board">${b.columns.map((col) => `
            <div class="board-col" data-stage="${esc(col.name)}">
              <h3>${esc(col.name)} <span style="color:var(--text-3)">${col.projects.length}</span></h3>
              ${col.projects.map((p) => {
                const doOverdue = !p.stage_done && p.remaining_days < 0;
                const doDueSoon = !p.stage_done && p.remaining_days >= 0 && p.remaining_days <= 3;
                const dayTxt = (!p.stage_done && p.remaining_days != null)
                  ? ` · ${p.remaining_days < 0 ? '超' + -p.remaining_days + '天' : p.remaining_days + '天'}` : '';
                const cls = doOverdue ? 'overdue' : (doDueSoon ? 'duesoon' : '');
                return `
                <div class="board-card ${cls}" draggable="true" data-id="${p.id}">
                  <div class="name"><a class="link" href="#/projects/${p.id}" data-opendetail="${p.id}">${esc(p.name)}</a></div>
                  <div class="meta">${esc(dash(p.client_unit))}${dayTxt}
                    ${p.missing_docs > 0 ? ` <span class="badge red">缺件 ${p.missing_docs}</span>` : ''}</div>
                </div>`;
              }).join('')}
            </div>`).join('')}
          </div></div>`;
      }).join('');

      // 拖拽推进阶段：仅在同一看板组内
      let dragId = null, dragBoard = null;
      container.querySelectorAll('.board-card').forEach((card) => {
        card.addEventListener('dragstart', () => { dragId = card.dataset.id; dragBoard = card.closest('.board'); });
      });
      container.querySelectorAll('.board-col').forEach((col) => {
        col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drag-over'); });
        col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
        col.addEventListener('drop', async (e) => {
          e.preventDefault(); col.classList.remove('drag-over');
          if (!dragId || col.closest('.board') !== dragBoard) { dragId = null; return; }
          const stageName = col.dataset.stage;
          const det = await api(`/api/projects/${dragId}`);
          const stage = det.stages.find((s) => s.name === stageName);
          if (!stage) {
            toast(`该项目无「${stageName}」阶段`);
            dragId = null;
            return;
          }
          try {
            await api(`/api/projects/${dragId}/stage`, { method: 'POST', body: { stage_id: stage.id } });
            toast('已推进阶段');
            await refreshContentOnly();
          } catch (e) {
            toast(e.message || '推进失败');
          }
          dragId = null;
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
          <span id="reportHint" style="font-size:12px;color:var(--orange);min-height:17px;display:block"></span>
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
        <div id="f_amount_hint" style="grid-column:1/-1;font-size:12px;color:var(--text-3);margin:-8px 0 8px"></div>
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
