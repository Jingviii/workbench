'use strict';

// 项目详情（FR-DET-* / FR-STG-* / FR-DOC-* / FR-FEE-* / FR-ATT-*）

import { api } from '../api.js';
import { state } from '../state.js';
import { esc, dash } from '../util/dom.js';
import { icon } from '../icons.js';
import { fmt, fmtY } from '../util/money.js';
import { md, today } from '../util/date.js';
import { openModal, confirmDialog, closeAllModals } from '../components/modal.js';
import { toast, err } from '../components/toast.js';
import { ensureDicts, options, dict } from '../dicts.js';
import { markdownToHtml } from '../util/markdown.js';
import { toPicker } from '../components/datepicker.js';
import { getTimeSlots, getTodoTypeOptions } from './plan.js';
import { mountWysiwyg } from '../components/wysiwyg.js';

const refresh = () => window.__zj && window.__zj.refreshAll();
const reloadAndRefresh = () => window.__zj && window.__zj.reloadAndRefresh && window.__zj.reloadAndRefresh();

// 每个项目常驻的「本人收费」（后端自动建，金额默认 0；经手人字段已废除）
const SELF_FEE_NAME = '本人收费';

// 操作日志动作 → 中文标签（概览「最近动态」与「查看全部」共用）
const ACT_LABELS = {
  create: '新建项目', edit: '编辑项目', notes: '更新备忘', stage: '进度变更', fee: '收费调整',
  payment: '收款记录', upload: '附件', correspondence: '往来记录', contact: '联系人', doc: '资料清单',
  handler: '专业经办', delete: '删除项目', restore: '还原项目', bad_debt: '标记坏账', unbad: '取消坏账',
};
function actRowHtml(a) {
  const label = ACT_LABELS[a.action] || a.action || '操作';
  const detail = a.detail && a.detail !== label ? a.detail : '';
  return `<div class="dt-act-item">
    <span class="dt-act-dot" aria-hidden="true"></span>
    <div class="dt-act-main">
      <div class="dt-act-text"><b>${esc(label)}</b>${detail ? `<span>${esc(detail)}</span>` : ''}</div>
      <div class="dt-act-time">${esc(String(a.created_at || '').slice(0, 16))}</div>
    </div>
  </div>`;
}
async function openActivityHistory(id, name) {
  try {
    const data = await api(`/api/projects/${id}/activity`);
    const items = data.items || [];
    const rows = items.length ? items.map(actRowHtml).join('') : '<div class="dt-act-empty">暂无操作记录</div>';
    openModal({
      title: `最近动态 · ${name || '项目'}（共 ${data.total ?? items.length} 条）`, width: 580,
      body: `<div class="dt-act-history">${rows}</div>`,
      footer: [{ text: '关闭', class: '' }],
    });
  } catch (e) { toast(e.message); }
}

// ---------- 自刷新（关键框架修复） ----------
// 详情有两种宿主：① 台账里点项目名弹出的浮层（不在 hash 路由里）② 整页 #/projects/:id/:tab
// 之前所有改数据后都调全局 refreshAll()，而它只重画「当前路由」= 项目台账，
// 弹窗内容压根不在路由里 → 表现为"改了不刷新，要关掉重开"。
// 所以这里记住自己的宿主容器和当前页签，改完数据优先只重画自己那一块。
let selfHost = null;   // { el, id, tab }
let selfDirty = false; // 弹窗内是否改过数据（改过才在关闭后刷新台账/归档，避免无谓重绘跳顶部）
let dtDocsPane = 'att';  // 窄屏「资料与往来」当前子卡：附件/联系人/资料清单/往来

// 整页详情（非浮层）时，项目编辑表单保存后收到通知 → 重新拉取当前项目并重画
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('zj:project-saved', (e) => {
    if (selfHost) return;              // 浮层已由 refreshIfOpen 处理
    const r = state.route;
    const rid = r && r.params && r.params.id;
    if (r && r.name === 'projectDetail' && Number(rid) === Number(e.detail && e.detail.id)) reload(e.detail.id);
  });
}

function renderSelf() {
  if (!selfHost) return false;
  const { el, id, tab } = selfHost;
  // 浮层已被关掉（DOM 移除）→ 交回全局刷新
  if (!el || !document.body.contains(el)) { selfHost = null; return false; }
  render(el, { id, tab });
  return true;
}

/** 数据变更后统一走这里：优先局部重画自己，失败/非浮层才整页刷新 */
async function reload(id) {
  if (selfHost) selfDirty = true;
  await load({ id });
  if (!renderSelf()) refresh();
}

/** 项目信息被外部修改（如台账编辑弹窗保存）后，同步刷新已打开的项目详情浮层 */
export function refreshIfOpen() {
  if (selfHost) return reload(selfHost.id);
  return Promise.resolve();
}

// 进度阶段"加入计划"：选日期 + 时间段 + 类型（与新建日程模板同步）
function isoDate(n) {
  const d = new Date(); d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function openJoinPlanModal(stageId) {
  const slots = getTimeSlots();
  const types = getTodoTypeOptions();
  let selSlot = '全天';
  let selType = 'work';
  let selTime = '09:00';
  let selEnd = '';

  const renderBody = () => `
    <div class="sch-form">
      <div class="field" style="margin-bottom:14px">
        <label style="display:block;font-size:14px;font-weight:600;color:var(--text-2);margin-bottom:7px">加入日期</label>
        <input id="joinDate" type="text" class="input datepicker" readonly value="${isoDate(0)}">
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
          <button type="button" class="btn btn-sm" data-jt="0">今天</button>
          <button type="button" class="btn btn-sm" data-jt="1">明天</button>
          <button type="button" class="btn btn-sm" data-jt="2">后天</button>
          <button type="button" class="btn btn-sm" data-jt="7">下周</button>
        </div>
      </div>
      <div class="field" style="margin-bottom:14px">
        <label style="display:block;font-size:14px;font-weight:600;color:var(--text-2);margin-bottom:8px">时间</label>
        <div class="chips sch-modal-chips" id="joinSlots">
          ${slots.map((s) => `<button type="button" class="chip${selSlot === s ? ' active' : ''}" data-slot="${s}">${s}</button>`).join('')}
        </div>
        <div id="joinTimeRange" style="margin-top:10px;display:${selSlot === '指定时间' ? 'flex' : 'none'};align-items:center;gap:8px">
          <input id="joinTime" type="time" class="input" value="${selTime}">
          <span style="font-size:14px;color:var(--text-3)">至</span>
          <input id="joinTimeEnd" type="time" class="input" value="${selEnd}">
          <span style="font-size:13px;color:var(--text-3)">结束时间可不填</span>
        </div>
      </div>
      <div class="field">
        <label style="display:block;font-size:14px;font-weight:600;color:var(--text-2);margin-bottom:8px">类型</label>
        <div class="chips sch-modal-chips" id="joinTypes">
          ${types.map((t) => `<button type="button" class="chip${selType === t.key ? ' active' : ''}" data-type="${t.key}">${esc(t.label)}</button>`).join('')}
        </div>
      </div>
    </div>`;

  const close = openModal({
    title: '加入计划',
    body: renderBody(),
    footer: [
      { text: '取消', class: '' },
      { text: '加入计划', class: 'btn-primary', onClick: async (c) => {
        const dateEl = document.getElementById('joinDate');
        const plan = dateEl ? dateEl.value : '';
        if (!plan) { err('请选择日期'); return; }
        const time = selSlot === '指定时间' ? (document.getElementById('joinTime')?.value || '09:00') : selSlot;
        const endTime = selSlot === '指定时间' ? (document.getElementById('joinTimeEnd')?.value || null) : null;
        if (endTime && endTime <= time) { err('结束时间需晚于开始时间'); return; }
        try {
          const r = await api('/api/todos/from-stage', { method: 'POST', body: { stage_id: stageId, plan_date: plan, time, end_time: endTime, type: selType } });
          c(); toast(r.duplicated ? '该阶段已在计划中' : `已加入 ${plan} 计划`);
        } catch (e) { err(e.message); }
      } },
    ],
    onMount: (bodyEl) => {
      const inp = bodyEl.querySelector('#joinDate');
      toPicker(inp);
      bodyEl.querySelectorAll('[data-jt]').forEach((b) => b.addEventListener('click', () => {
        inp.value = isoDate(Number(b.dataset.jt));
      }));
      bodyEl.querySelectorAll('[data-slot]').forEach((b) => b.addEventListener('click', () => {
        selSlot = b.dataset.slot;
        bodyEl.querySelectorAll('[data-slot]').forEach((x) => x.classList.toggle('active', x.dataset.slot === selSlot));
        const timeEl = bodyEl.querySelector('#joinTimeRange');
        if (timeEl) timeEl.style.display = selSlot === '指定时间' ? 'flex' : 'none';
      }));
      bodyEl.querySelectorAll('[data-type]').forEach((b) => b.addEventListener('click', () => {
        selType = b.dataset.type;
        bodyEl.querySelectorAll('[data-type]').forEach((x) => x.classList.toggle('active', x.dataset.type === selType));
      }));
    },
  });
}

export async function load(params) {
  await ensureDicts();
  state.currentProject = await api(`/api/projects/${params.id}`);
  // 确保自定义日程类型已加载（加入计划弹窗用到）
  if (!state.todos || !state.todos.customTypes) {
    try {
      const ct = await api('/api/todos/custom-types');
      state.todos = state.todos || { items: [] };
      state.todos.customTypes = ct.items || [];
    } catch { /* 忽略 */ }
  }
}

// 弹窗式项目详情（2a）：台账点项目名弹开，可查可改，关闭后留在台账
export function openDetailModal(id, initialTab = 'overview') {
  const startTab = ['overview', 'stages', 'docs', 'ops'].includes(initialTab) ? initialTab : 'overview';
  // 打开前先收起已存在的弹窗，避免堆叠导致要点多次关闭
  closeAllModals();
  selfDirty = false;
  openModal({
    title: '项目详情',
    width: '1180px',
    body: `<div id="detailModalWrap" style="height:100%;overflow:auto;padding-right:2px"></div>`,
    onMount: (bodyEl) => {
      // 固定弹窗高度，切换页签时不随内容变化
      const modal = bodyEl.closest('.modal');
      if (modal) modal.classList.add('detail-modal');
      const wrap = bodyEl.querySelector('#detailModalWrap');
      // 登记宿主：此后改数据只重画这个 wrap，并停在当前页签（不跳回概览、不整页刷新）
      selfHost = { el: wrap, id, tab: startTab };
      load({ id }).then(() => {
        try { render(wrap, { id, tab: startTab }); }
        catch (e) { wrap.innerHTML = `<div class="empty">渲染失败：${e.message}</div>`; }
      }).catch((e) => { wrap.innerHTML = `<div class="empty">加载失败：${e.message}</div>`; });
    },
    // 宿主标记统一在 onClose 清：不管点「关闭」、✕、遮罩，还是被 closeAllModals 收掉，
    // 都不会留下指向已消失浮层的 selfHost（否则下次改数据会画到空气里）
    onClose: () => {
      const dirty = selfDirty;
      selfHost = null;
      selfDirty = false;
      if (dirty) reloadAndRefresh();   // 只是查看没改动 → 不刷新，留在原位不跳顶
    },
    footer: [{ text: '关闭', class: 'btn-primary', onClick: (close) => close() }],
  });
}

export function render(viewEl, params) {
  const d = state.currentProject;
  if (!d) { viewEl.innerHTML = `<div class="empty">项目不存在</div>`; return; }
  const p = d.project;
  // 弹窗宿主：保留当前页签（局部重画时不能跳回概览）
  const inSelf = selfHost && selfHost.el === viewEl;
  const tab = (params && params.tab) || (inSelf ? selfHost.tab : 'overview');
  if (inSelf) selfHost.tab = tab;

  // 顶部摘要：状态 / 应完成倒计时 / 当前阶段 / 收费概览
  const stages = d.stages || [];
  const curStage = stages.find((s) => s.id === p.current_stage_id)
    || stages.find((s) => s.status === '进行中')
    || stages.find((s) => s.status !== '已完成');
  const feeReceivable = (d.fees || []).reduce((a, f) => a + (f.fee_cents || 0), 0);
  const feeReceived = (d.payments || []).reduce((a, pm) => a + (pm.amount_cents || 0), 0);
  const feeUnpaid = Math.max(0, feeReceivable - feeReceived);
  const deadline = p.deadline_date ? String(p.deadline_date).slice(0, 10) : '';
  const rem = p.remaining_days;
  const allStagesDone = stages.length > 0 && stages.every((s) => s.status === '已完成');
  const draftDone = stages.some((s) => s.name === '初稿' && s.status === '已完成');
  const doneLike = ['已完成', '已完结', '待存档', '待结算', '已归档', '已终止'].includes(String(p.status || ''))
    || allStagesDone || draftDone;
  let dueBadge = '';
  if (deadline && !doneLike && rem != null) {
    if (rem < 0) dueBadge = `<span class="dt-due overdue">已逾期 ${-rem} 天</span>`;
    else if (rem === 0) dueBadge = '<span class="dt-due today">今天到期</span>';
    else if (rem <= 7) dueBadge = `<span class="dt-due soon">剩 ${rem} 天</span>`;
    else dueBadge = `<span class="dt-due">剩 ${rem} 天</span>`;
  }
  const stCls = String(p.status || '').includes('完成') ? 'green'
    : (String(p.status || '').includes('终止') ? 'gray' : 'blue');
  const feeText = feeReceivable > 0
    ? `应收 ${fmt(feeReceivable)} · 未收 ${feeUnpaid > 0 ? `<b class="dt-unpaid">${fmt(feeUnpaid)}</b>` : fmt(feeUnpaid)}`
    : '暂无收费';

  viewEl.innerHTML = `
    <div class="card dt-head">
      <div class="dt-head-top">
        <div class="dt-head-main">
          <div class="dt-head-title-row">
            <span class="dt-title">${esc(p.name)}</span>
            ${p.is_lead ? '<span class="badge" style="background:var(--primary-light);color:var(--primary-dark)">主办</span>' : ''}
            ${p.is_bad_debt ? '<span class="badge gray">坏账</span>' : ''}
          </div>
          <div class="dt-head-sub">${esc(dash(p.code))} · ${esc(dash(p.project_type))} · ${esc(dash(p.region))}</div>
        </div>
        <div class="btn-cluster dt-head-ops">
          <button class="btn btn-xs" data-action="edit">编辑</button>
          <button class="btn btn-xs" data-action="baddebt">${p.is_bad_debt ? '取消坏账' : '标记坏账'}</button>
          <button class="btn btn-xs btn-danger-fill" data-action="delete">删除</button>
        </div>
      </div>
      <div class="dt-summary">
        <span class="dt-sum-item"><span class="k">状态</span><span class="badge ${stCls}">${esc(p.status || '进行中')}</span></span>
        <span class="dt-sum-item"><span class="k">应完成</span>${deadline ? `<span class="dt-sum-val">${esc(deadline)}</span>${dueBadge}` : '<span class="dt-sum-muted">未设置</span>'}</span>
        <span class="dt-sum-item"><span class="k">当前阶段</span><span class="dt-sum-val">${curStage ? esc(curStage.name) : '—'}</span></span>
        <button type="button" class="dt-sum-item dt-sum-link" data-jump-tab="ops" title="查看经办与费用">
          <span class="k">收费</span><span class="dt-sum-val">${feeText}</span><span class="dt-sum-arrow">${icon('chevR', { size: 14 })}</span>
        </button>
      </div>
      <div class="detail-tabs">
        ${[['overview', '概览'], ['stages', '进度阶段'], ['docs', '资料与往来'], ['ops', '经办与费用']]
          .map(([k, label]) => `<a class="detail-tab${tab === k ? ' active' : ''}" data-tab="${k}" href="#/projects/${p.id}/${k}">${label}</a>`).join('')}
      </div>
    </div>
    <div id="tabBody"></div>`;

  const tabBody = viewEl.querySelector('#tabBody');
  const renderTab = (k) => {
    if (k === 'stages') renderStages(tabBody, p, d);
    else if (k === 'docs') renderDocsGroup(tabBody, p, d);
    else if (k === 'ops') renderOpsGroup(tabBody, p, d);
    else renderOverview(tabBody, p, d);
  };
  renderTab(tab);
  window.__zj?.syncDetailTabs?.(viewEl);
  const tabLinks = [...viewEl.querySelectorAll('.detail-tabs [data-tab]')];
  const activateTab = (k) => {
    if (selfHost) selfHost.tab = k;
    tabLinks.forEach((x) => x.classList.toggle('active', x.dataset.tab === k));
    window.__zj?.syncDetailTabs?.(viewEl);
    renderTab(k);
  };
  // 弹窗式详情（2a）：在弹窗内点标签只切换弹窗内容，不触发 hash 路由
  tabLinks.forEach((a) => {
    a.addEventListener('click', (e) => {
      if (!inSelf) return;   // 整页模式走原 hash 路由
      e.preventDefault();
      activateTab(a.dataset.tab);
    });
  });
  // 页签内容里的跳转按钮（如概览「查看全部阶段」）：容器上委托一次，切页签后仍有效
  tabBody.addEventListener('click', (e) => {
    const el = e.target.closest ? e.target.closest('[data-jump-tab]') : null;
    if (!el) return;
    e.preventDefault();
    const k = el.dataset.jumpTab;
    if (inSelf) activateTab(k);
    else location.hash = `#/projects/${p.id}/${k}`;
  });
  // 顶部摘要快捷入口（收费 → 经办与费用）
  viewEl.querySelectorAll('[data-jump-tab]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      const k = el.dataset.jumpTab;
      if (inSelf) activateTab(k);
      else location.hash = `#/projects/${p.id}/${k}`;
    });
  });

  viewEl.querySelector('[data-action="edit"]').addEventListener('click', async () => {
    const { openProjectModal } = await import('./projects.js');
    openProjectModal(p.id);
  });
  viewEl.querySelector('[data-action="baddebt"]').addEventListener('click', async () => {
    await api(`/api/projects/${p.id}/bad-debt`, { method: 'PATCH', body: { is_bad_debt: !p.is_bad_debt } });
    toast('已更新坏账标记'); reload(p.id);
  });
  viewEl.querySelector('[data-action="delete"]').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: '确认删除？',
      message: `将删除《${p.name}》并移入回收站，可到「设置与数据 → 回收站」还原。`,
      okText: '删除',
    });
    if (!ok) return;
    await api(`/api/projects/${p.id}`, { method: 'DELETE' });
    const wasModal = !!selfHost;
    selfHost = null;
    if (wasModal) {
      // 弹窗模式：关闭详情弹窗 + 重新加载台账数据并刷新（否则弹窗不关、台账不更新）
      closeAllModals();
      if (window.__zj.navigate) window.__zj.navigate();
    } else {
      // 整页模式：跳回台账，hashchange 触发 navigate 重新加载
      location.hash = '#/projects';
    }
  });
}

// DawnUI · Step Progress 思路（Required Notice: Copyright 2026 清晨方白晓；见 LICENSE-DawnUI.md）
// 完成阶段增加时，连线从已完成节点依次填到下一节点，每完成一个节点打勾弹出。
let progPrev = { id: null, done: 0 };
function progressBar(p, stages) {
  if (!stages.length) return '<div class="pg-empty">暂无阶段</div>';
  const cls = (s) => s.status === '已完成' ? 'done' : (s.status === '进行中' ? 'current' : '');
  const done = stages.filter((s) => s.status === '已完成').length;
  const prevDone = progPrev.id === p.id ? progPrev.done : null;
  const animate = prevDone != null && done > prevDone;
  progPrev = { id: p.id, done };
  const many = stages.length > 6;   // 阶段多：改可换行胶囊，名字全显示不挤压
  const steps = stages.map((s, i) => {
    const mark = s.status === '已完成' ? icon('check', { size: many ? 9 : 11, stroke: 3 }) : '';
    return `<div class="pg-step ${cls(s)}${s.id === p.current_stage_id ? ' is-cur' : ''}" style="--i:${i}">
      <span class="pg-dot" aria-hidden="true">${mark}</span>
      <span class="pg-name" title="${esc(s.name)}">${esc(s.name)}</span>
    </div>`;
  }).join('');
  return `<div class="pg-steps${animate ? ' pg-animate' : ''}${many ? ' pg-many' : ''}" style="--n:${stages.length}">${steps}</div>`;
}

/** 备忘内容渲染：新数据是 HTML（后端已清洗）直接展示；旧数据是 Markdown 则先转 HTML（一次性迁移） */
function notesToHtml(notes) {
  const s = String(notes || '').trim();
  if (!s) return '';
  // 含 HTML 标签 → 已是富文本，直接返回（后端 sanitize 已保证安全）
  if (/<\/?[a-z][^>]*>/i.test(s)) return s;
  // 否则按旧 Markdown 转 HTML
  return markdownToHtml(s);
}

function renderOverview(el, p, d) {
  // 核减额/核减率在此函数内计算（此前在 render() 里定义，此处引用会 ReferenceError）
  const cut = p.cut_cents != null ? fmt(p.cut_cents) : '—';
  const cutRate = p.cut_rate != null ? p.cut_rate + '%' : '—';
  const row = (label, val) => `<div class="kv"><span class="k">${label}</span><span class="v">${val}</span></div>`;

  // 金额字段随类型适配：
  //   编制类（含"编制"）→ 编制造价 + 审定造价 + 核减额 + 核减率
  //   审核类（含"审核"）→ 送审造价 + 审定造价 + 核减额 + 核减率
  //   其余类型默认按编制类显示
  const isAudit = String(p.project_type || '').includes('审核');
  const fmtAmt = (cents) => (cents != null ? fmtY(cents) : '—');
  const amountRows = isAudit
    ? `${row('送审造价', fmtAmt(p.submit_cents))}
       ${row('审定造价', fmtAmt(p.audit_cents))}
       ${row('被核减额', cut)}
       ${row('被核减率', cutRate)}`
    : `${row('编制造价', fmtAmt(p.submit_cents))}
       ${row('审定造价', fmtAmt(p.audit_cents))}
       ${row('被核减额', cut)}
       ${row('被核减率', cutRate)}`;
  const handlers = d.handlers.length ? d.handlers.filter((h) => h.handler_name !== '本人').map((h) => `${esc(dash(h.major_type))}:${esc(h.handler_name)}`).join('、') : '—';
  const acts = (d.activity || []);
  const actTotal = d.activityTotal != null ? d.activityTotal : acts.length;
  const stageTotal = (d.stages || []).length;
  const shownStages = stageTotal > 12 ? d.stages.slice(0, 10) : d.stages;
  const hiddenStages = stageTotal > 12 ? stageTotal - 10 : 0;
  const actHtml = acts.length ? acts.map(actRowHtml).join('') : '<div class="dt-act-empty">暂无操作记录</div>';
  el.innerHTML = `<div class="dt-grid">
    <div class="card dt-col">
      <div class="card-head"><h2>基础信息</h2></div>
      <div class="dt-body">
        ${row('报告文号', esc(dash(p.report_no)))}
        ${row('委托单位', esc(dash(p.client_unit)))}
        ${row('建设单位', esc(dash(p.build_unit)))}
        ${row('施工单位', esc(dash(p.construct_unit)))}
        ${row('委托时间', md(p.entrust_date))}
        ${row('应完成日期', md(p.deadline_date))}
        ${row('专业经办', handlers)}
      </div>
    </div>
    <div class="card dt-col">
      <div class="card-head"><h2>造价数据</h2></div>
      <div class="dt-body">
        ${amountRows}
        ${row('单方造价', p.unit_price != null ? p.unit_price + ' 元/m²' : '—')}
        ${row('建筑面积', p.area_m2 != null ? p.area_m2 + ' m²' : '—')}
      </div>
    </div>
    <div class="dt-third-col">
      <div class="card dt-col dt-progress-card">
        <div class="card-head"><h2>进度</h2><span class="dt-prog-meta">已完成 <b>${d.stages.filter((s) => s.status === '已完成').length}/${d.stages.length}</b>${(() => { const cur = d.stages.find((s) => s.id === p.current_stage_id) || d.stages.find((s) => s.status === '进行中'); return cur ? ` · 当前 <b>${esc(cur.name)}</b>` : ''; })()}</span></div>
        <div class="dt-body dt-progress-body">
          <div class="dt-progress-compact">${progressBar(p, shownStages)}${hiddenStages ? `<button type="button" class="dt-more-stages" data-jump-tab="stages">另有 ${hiddenStages} 个阶段 · 查看全部</button>` : ''}</div>
        </div>
      </div>
      <div class="card dt-col dt-remark-col">
        <div class="card-head"><h2>备注</h2><button class="btn btn-xs dt-remark-edit" data-editremark title="在项目编辑表单中修改">修改</button></div>
        <div class="dt-note-text">${p.remark ? esc(p.remark) : '<span style="color:var(--text-3)">—</span>'}</div>
      </div>
    </div>
    <div class="dt-bottom-row">
      <div class="card dt-col dt-activity-card">
        <div class="card-head"><h2>最近动态</h2><span class="dt-act-head-right"><span class="dt-act-count">共 ${actTotal} 条</span>${actTotal ? '<button type="button" class="dt-act-all" id="dtActAll">查看全部</button>' : ''}</span></div>
        <div class="dt-body dt-act-body">${actHtml}</div>
      </div>
      <div class="card dt-col memo-col dt-memo-card">
        <div class="card-head"><h2>备忘 <span class="dt-memo-hint">随手记 · 自动保存 · 待办可勾选</span></h2></div>
        <div class="dt-body">
          <div id="notesEdit"></div>
        </div>
      </div>
    </div>
  </div>`;

  const actAllBtn = el.querySelector('#dtActAll');
  if (actAllBtn) actAllBtn.addEventListener('click', () => openActivityHistory(p.id, p.name));

  // 备注（projects.remark）：详情只读展示，点「修改」走同一张项目编辑表单，保存后自动回显
  const remarkBtn = el.querySelector('[data-editremark]');
  if (remarkBtn) {
    remarkBtn.addEventListener('click', async () => {
      const { openProjectModal } = await import('./projects.js');
      openProjectModal(p.id);
    });
  }

  // 备忘：富文本自动保存（输入防抖 600ms；失焦立即保存；清空也会保存）
  const notesEdit = el.querySelector('#notesEdit');
  let saveTimer = null;
  let hideStatusTimer = null;
  let saving = false;
  let lastSaved = notesToHtml(p.notes).trim();
  const wys = mountWysiwyg(notesEdit, lastSaved);
  if (wys && wys.editor) {
    const showStatus = (text, holdMs = 0) => {
      if (hideStatusTimer) { clearTimeout(hideStatusTimer); hideStatusTimer = null; }
      wys.status.textContent = text;
      wys.status.classList.add('show');
      if (holdMs) hideStatusTimer = setTimeout(() => wys.status.classList.remove('show'), holdMs);
    };
    const saveNow = async () => {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      if (saving) return;
      const html = wys.getHtml().trim();
      if (html === lastSaved) return;
      saving = true;
      showStatus('正在保存…');
      try {
        await api(`/api/projects/${p.id}`, { method: 'PATCH', body: { notes: html } });
        lastSaved = html;
        showStatus('已自动保存', 1800);
      } catch (e) {
        showStatus('保存失败');
        err(e.message);
      } finally {
        saving = false;
        // 保存期间又有输入时，补一次保存
        if (wys.getHtml().trim() !== lastSaved) {
          if (saveTimer) clearTimeout(saveTimer);
          saveTimer = setTimeout(saveNow, 500);
        }
      }
    };
    wys.editor.addEventListener('input', () => {
      showStatus('未保存…');
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(saveNow, 600);
    });
    wys.editor.addEventListener('blur', () => { if (saveTimer) saveNow(); });
  }
}

function renderStages(el, p, d) {
  // 实际完成日期：可直接编辑，并显示完整年份（YYYY-MM-DD，不省略年）
  const DATE_STYLE = 'min-height:30px;font-size:14.5px;padding:2px 6px;width:132px';
  const todayStr = today();
  const rows = d.stages.map((s, idx) => {
    // 「开始」按钮：仅当前置阶段全部已完成时可用
    const prevAllDone = idx === 0 || d.stages.slice(0, idx).every((x) => x.status === '已完成');
    const canStart = s.status === '未开始' ? prevAllDone : true;
    const btnLabel = s.status === '已完成' ? '撤销' : (s.status === '进行中' ? '完成' : '开始');
    const overdue = !!(s.plan_date && s.status !== '已完成' && s.plan_date < todayStr);
    return `
    <tr class="${overdue ? 'dt-stage-overdue' : ''}">
      <td>${esc(s.name)}</td>
      <td class="dt-stage-plan">${s.plan_date ? `<span class="dt-stage-date">${esc(s.plan_date)}</span>${overdue ? '<span class="badge red">逾期</span>' : ''}` : '—'}</td>
      <td>
        <input type="text" class="input datepicker" readonly style="${DATE_STYLE}" data-actual="${s.id}" value="${esc(s.actual_date || '')}">
      </td>
      <td>
        <input class="input" style="min-height:30px;font-size:14.5px;padding:2px 8px;min-width:140px"
               data-remark="${s.id}" value="${esc(s.remark || '')}" placeholder="随手记录…">
      </td>
      <td><span class="badge ${s.status === '已完成' ? 'green' : (s.status === '进行中' ? 'blue' : '')}">${esc(s.status)}</span></td>
      <td class="dt-stage-ops">
        <button type="button" class="btn btn-sm${s.status === '进行中' ? ' btn-primary' : ''}" data-stage-toggle="${s.id}" data-status="${s.status}" ${canStart ? '' : 'disabled title="前置阶段未完成"'}>${btnLabel}</button>
        <button type="button" class="btn btn-sm" data-stage-more="${s.id}" title="更多操作">更多${icon('chevD', { size: 12, stroke: 2 })}</button>
      </td>
    </tr>`;
  }).join('');
  el.innerHTML = `<div class="card dt-stages-card">
    <div class="card-head"><h2>进度阶段</h2><button class="btn btn-sm" data-add>+ 阶段</button></div>
    <div class="dt-stages-hint">阶段操作收在「更多」里（上移 / 下移 / 加入计划 / 修改 / 删除）；看板列顺序仍以字典设置为准。</div>
    <div class="table-wrap"><table class="table"><thead><tr>
      <th>阶段</th><th>计划日期</th><th>实际完成（可编辑）</th><th>备注</th><th>状态</th><th style="text-align:right">操作</th>
    </tr></thead><tbody>${rows}</tbody></table></div>
  </div>`;

  // 备注随手记（失焦即存）
  el.querySelectorAll('[data-remark]').forEach((inp) => inp.addEventListener('change', async () => {
    await api(`/api/stages/${inp.dataset.remark}`, { method: 'PATCH', body: { remark: inp.value.trim() } });
    toast('备注已保存'); reload(p.id);
  }));

  // 阶段上下移动（2j：仅本项目顺序，不影响看板）
  const reorder = async (dir, id) => {
    const arr = d.stages.slice();
    const i = arr.findIndex((s) => s.id === Number(id));
    const j = i + dir;
    if (i < 0 || j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    try {
      await api(`/api/projects/${p.id}/stages/reorder`, { method: 'POST', body: { ids: arr.map((s) => s.id) } });
      reload(p.id);
    } catch (e) { err(e.message); }
  };

  // 修改实际完成日期：有值即视为已完成，清空则回退为进行中
  el.querySelectorAll('[data-actual]').forEach((inp) => {
    toPicker(inp);
    inp.addEventListener('change', async () => {
      const v = inp.value || null;
      await api(`/api/stages/${inp.dataset.actual}`, {
        method: 'PATCH',
        body: v ? { actual_date: v, status: '已完成' } : { actual_date: null, status: '进行中' },
      });
      toast(v ? '已记录完成日期' : '已清空完成日期');
      reload(p.id);
    });
  });

  // 阶段三态切换：未开始 → 进行中 → 已完成 → 未开始（按钮：开始/完成/撤销）
  el.querySelectorAll('[data-stage-toggle]').forEach((b) => b.addEventListener('click', async () => {
    const cur = b.dataset.status;
    let next;
    if (cur === '已完成') next = '未开始';        // 撤销
    else if (cur === '进行中') next = '已完成';     // 完成
    else next = '进行中';                           // 开始
    try {
      await api(`/api/stages/${b.dataset.stageToggle}`, { method: 'PATCH', body: { status: next } });
      reload(p.id);
    } catch (e) {
      toast(e.message || '操作失败');
    }
  }));

  // 每行操作收进「更多」弹窗：上移 / 下移 / 加入计划 / 修改 / 删除
  const openStageActions = (s, idx) => {
    const canUp = idx > 0;
    const canDown = idx < d.stages.length - 1;
    openModal({
      title: `阶段操作 · ${s.name}`, width: 360,
      body: `<div class="stage-act-list">
        <button type="button" class="btn" data-sa="up" ${canUp ? '' : 'disabled'}>${icon('chevU', { size: 15, stroke: 2 })}<span>上移</span></button>
        <button type="button" class="btn" data-sa="down" ${canDown ? '' : 'disabled'}>${icon('chevD', { size: 15, stroke: 2 })}<span>下移</span></button>
        <button type="button" class="btn" data-sa="join">${icon('calendarHeart', { size: 15, stroke: 1.9 })}<span>加入计划</span></button>
        <button type="button" class="btn" data-sa="edit">${icon('edit', { size: 15, stroke: 1.9 })}<span>修改阶段</span></button>
        <button type="button" class="btn btn-danger" data-sa="del">${icon('trash', { size: 15, stroke: 1.9 })}<span>删除阶段</span></button>
      </div>`,
      footer: [{ text: '关闭', class: '' }],
      onMount: (bodyEl, close) => {
        bodyEl.querySelectorAll('[data-sa]').forEach((b) => b.addEventListener('click', async () => {
          const act = b.dataset.sa;
          if (act === 'up') { close(); await reorder(-1, s.id); return; }
          if (act === 'down') { close(); await reorder(1, s.id); return; }
          if (act === 'join') { close(); openJoinPlanModal(s.id); return; }
          if (act === 'edit') { close(); stageModal(s); return; }
          if (act === 'del') {
            close();
            const ok = await confirmDialog({
              title: '确认删除？',
              message: `将删除阶段「${s.name}」，删除后不可恢复。`,
              okText: '删除',
            });
            if (!ok) return;
            try {
              await api(`/api/stages/${s.id}`, { method: 'DELETE' });
              toast('已删除'); reload(p.id);
            } catch (e) { err(e.message); }
          }
        }));
      },
    });
  };
  el.querySelectorAll('[data-stage-more]').forEach((b) => b.addEventListener('click', () => {
    const idx = d.stages.findIndex((x) => x.id === Number(b.dataset.stageMore));
    const s = d.stages[idx];
    if (s) openStageActions(s, idx);
  }));

  el.querySelector('[data-add]').addEventListener('click', () => {
    stageModal();
  });

  function stageModal(s) {
    openModal({
      title: s ? '修改阶段' : '新增阶段',
      onMount: (bodyEl) => { toPicker(bodyEl.querySelector('#s_date')); },
      body: `<div class="form-row"><label>阶段名称 <span class="req">*</span></label><input id="s_name" class="input" value="${esc(s ? s.name : '')}"></div>
             <div class="form-row"><label>计划日期</label><input id="s_date" class="input datepicker" type="text" readonly value="${esc(s ? (s.plan_date || '') : '')}"></div>`,
      footer: [{ text: '取消', class: '' }, { text: s ? '保存' : '添加', class: 'btn-primary', onClick: async (close) => {
        const name = document.getElementById('s_name').value.trim();
        if (!name) { err('阶段名称必填'); return; }
        try {
          if (s) await api(`/api/stages/${s.id}`, { method: 'PATCH', body: { name, plan_date: document.getElementById('s_date').value } });
          else await api(`/api/projects/${p.id}/stages`, { method: 'POST', body: { name, plan_date: document.getElementById('s_date').value } });
          close(); toast('已保存'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  }
}

function renderDocsCore(el, p, d) {
  const docs = d.docItems.map((x) => `
    <tr><td>${esc(x.name)}</td>
    <td>${x.received ? '<span class="badge green">已收到</span>' : '<span class="badge orange">缺</span>'}</td>
    <td style="text-align:right;white-space:nowrap">
      <button class="btn btn-sm" data-doc="${x.id}" data-r="${x.received}">${x.received ? '取消' : '标记收到'}</button>
      <button class="btn btn-sm" data-editdoc="${x.id}">修改</button>
      <button class="btn btn-sm btn-danger" data-deldoc="${x.id}">删除</button>
    </td></tr>`).join('');

  el.innerHTML = `<div class="card docs-card">
    <div class="card-head"><h2>资料清单</h2>
      <span class="docs-actions">
        <button class="btn btn-sm" data-quickdoc>快速添加</button>
        <button class="btn btn-sm" data-adddoc>+ 增加资料</button>
      </span>
    </div>
    <div class="docs-body">${docs
      ? `<div class="table-wrap"><table class="table"><thead><tr><th>资料</th><th>状态</th><th></th></tr></thead><tbody>${docs}</tbody></table></div>`
      : `<div class="docs-empty"><span class="docs-empty-ic">${icon('folder', { size: 20, stroke: 1.7 })}</span><b>暂无资料</b><span>点右上「快速添加」批量建，或「+ 增加资料」自己填</span></div>`}
    </div>
  </div>`;

  el.querySelectorAll('[data-doc]').forEach((b) => b.addEventListener('click', async () => {
    await api(`/api/docs/${b.dataset.doc}`, { method: 'PATCH', body: { received: b.dataset.r === '0' } });
    reload(p.id);
  }));
  el.querySelectorAll('[data-deldoc]').forEach((b) => b.addEventListener('click', async () => {
    if (!await confirmDialog({ title: '确认删除？', message: '将删除这项资料，删除后不可恢复。', okText: '删除' })) return;
    await api(`/api/docs/${b.dataset.deldoc}`, { method: 'DELETE' });
    toast('已删除'); reload(p.id);
  }));
  el.querySelectorAll('[data-editdoc]').forEach((b) => b.addEventListener('click', () => {
    const x = d.docItems.find((t) => t.id === Number(b.dataset.editdoc));
    if (!x) return;
    openModal({
      title: '修改资料',
      body: `<div class="form-row"><label>资料名称 <span class="req">*</span></label><input id="d_name" class="input" value="${esc(x.name)}"></div>`,
      footer: [{ text: '取消', class: '' }, { text: '保存', class: 'btn-primary', onClick: async (close) => {
        const name = document.getElementById('d_name').value.trim();
        if (!name) { err('资料名称必填'); return; }
        try {
          await api(`/api/docs/${x.id}`, { method: 'PATCH', body: { name } });
          close(); toast('已保存'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  }));

  // 快速添加资料：勾选常用字段批量加入（字段来自字典 doc_quick，可自定义）
  el.querySelector('[data-quickdoc]').addEventListener('click', () => {
    const quicks = dict('doc_quick').map((x) => x.value);
    if (!quicks.length) { err('暂无快速添加字段，可到「设置 → 字典设置」里添加'); return; }
    const opts = quicks.map((q) => `<label style="display:flex;align-items:center;gap:9px;padding:7px 2px;cursor:pointer;border-bottom:1px solid var(--border-hair)">
      <input type="checkbox" class="qk-item" value="${esc(q)}" style="width:17px;height:17px"> ${esc(q)}</label>`).join('');
    openModal({
      title: '快速添加资料',
      body: `<div style="max-height:52vh;overflow:auto">${opts}</div>`,
      footer: [{ text: '取消', class: '' }, { text: '添加所选', class: 'btn-primary', onClick: async (close) => {
        const checked = [...document.querySelectorAll('.qk-item:checked')].map((c) => c.value);
        if (!checked.length) { err('请至少勾选一项'); return; }
        try {
          for (const name of checked) {
            // 未收到的资料即计入台账「缺件」统计；标记收到后消失
            await api(`/api/projects/${p.id}/docs`, { method: 'POST', body: { name } });
          }
          close(); toast(`已添加 ${checked.length} 项资料`); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  });

  // 自定义增加资料（替代原来无效的「套用模板」）
  el.querySelector('[data-adddoc]').addEventListener('click', () => {
    openModal({
      title: '增加资料',
      body: `<div class="form-row"><label>资料名称 <span class="req">*</span></label>
               <input id="d_name" class="input" placeholder="如：施工合同 / 竣工图纸 / 询价记录">
             </div>`,
      footer: [{ text: '取消', class: '' }, { text: '添加', class: 'btn-primary', onClick: async (close) => {
        const name = document.getElementById('d_name').value.trim();
        if (!name) { err('资料名称必填'); return; }
        try {
          await api(`/api/projects/${p.id}/docs`, { method: 'POST', body: { name } });
          close(); toast('已添加'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  });
}

// 往来记录：独立卡片（2×2 右下）
function renderCorr(el, p, d) {
  const corr = d.correspondences.slice(0, 20).map((c) => {
    const imgs = (c.images || []).map((im) =>
      `<button class="corr-img" type="button" data-img="${im.id}" title="点击预览：${esc(im.file_name)}">
         <img src="/api/correspondence-images/${im.id}/raw" loading="lazy" alt="${esc(im.file_name)}">
       </button>`).join('');
    return `<div class="corr-item">
      <div class="corr-top">
        <div class="corr-who">
          <span class="badge">${esc(c.direction || '')}</span>
          ${c.channel ? `<span class="badge">${esc(c.channel)}</span>` : ''}
          ${c.counterpart ? `<span class="corr-name">${esc(c.counterpart)}</span>` : ''}
          <span class="corr-time">${esc(String(c.occur_at).slice(0, 16))}</span>
        </div>
        <span class="btn-cluster">
          <button class="btn btn-sm" data-editcorr="${c.id}">修改</button>
          <button class="btn btn-sm btn-danger" data-delcorr="${c.id}">删除</button>
        </span>
      </div>
      <div class="corr-sum">${esc(c.summary)}</div>
      ${imgs ? `<div class="corr-imgs">${imgs}</div>` : ''}
    </div>`;
  }).join('');

  el.innerHTML = `<div class="card docs-card">
    <div class="card-head"><h2>往来记录</h2><button class="btn btn-sm" data-corr title="新增记录，可直接 Ctrl+V 粘贴截图">+ 记录</button></div>
    <div class="docs-body">${corr
      ? `<div class="corr-list">${corr}</div>`
      : `<div class="docs-empty"><span class="docs-empty-ic">${icon('file', { size: 20, stroke: 1.7 })}</span><b>暂无往来记录</b><span>点右上「+ 记录」，可直接 Ctrl+V 粘贴截图</span></div>`}
    </div>
  </div>`;

  // 修改往来记录（方向/渠道/对方/摘要）
  el.querySelectorAll('[data-editcorr]').forEach((b) => b.addEventListener('click', () => {
    const c = d.correspondences.find((x) => x.id === Number(b.dataset.editcorr));
    if (!c) return;
    openModal({
      title: '修改往来记录',
      body: `<div class="form-row"><label>方向</label><select id="c_dir" class="input">${options('corr_direction', c.direction, '')}</select></div>
        <div class="form-row"><label>渠道</label><select id="c_ch" class="input">${options('corr_channel', c.channel, '')}</select></div>
        <div class="form-row"><label>对方</label><input id="c_who" class="input" value="${esc(c.counterpart || '')}"></div>
        <div class="form-row"><label>内容摘要 <span class="req">*</span></label><textarea id="c_sum" class="input">${esc(c.summary || '')}</textarea></div>`,
      footer: [{ text: '取消', class: '' }, { text: '保存', class: 'btn-primary', onClick: async (close) => {
        const summary = document.getElementById('c_sum').value.trim();
        if (!summary) { err('内容摘要必填'); return; }
        try {
          await api(`/api/correspondences/${c.id}`, { method: 'PATCH', body: {
            direction: document.getElementById('c_dir').value,
            channel: document.getElementById('c_ch').value,
            counterpart: document.getElementById('c_who').value.trim(),
            summary,
          } });
          close(); toast('已保存'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  }));

  // 删除往来记录（含其截图）
  el.querySelectorAll('[data-delcorr]').forEach((b) => b.addEventListener('click', async () => {
    if (!await confirmDialog({ title: '确认删除？', message: '将删除这条往来记录，其中的截图也会一并删除。', okText: '删除' })) return;
    await api(`/api/correspondences/${b.dataset.delcorr}`, { method: 'DELETE' });
    toast('已删除'); reload(p.id);
  }));

  // 截图点击：页内放大预览（不再新开网页）
  el.querySelectorAll('[data-img]').forEach((b) => b.addEventListener('click', () => {
    openModal({
      title: '往来截图预览',
      width: '90vw',
      body: `<div style="text-align:center">
        <img src="/api/correspondence-images/${b.dataset.img}/raw"
             style="max-width:100%;max-height:72vh;border-radius:8px;box-shadow:var(--shadow-2)" alt="往来截图">
      </div>`,
      footer: [{ text: '关闭', class: 'btn-primary' }],
    });
  }));

  // 往来记录：支持粘贴/选择多张截图
  el.querySelector('[data-corr]').addEventListener('click', () => {
    // 关键：pendingFiles 必须在 openModal 之前声明，
    // 否则 onMount 里访问它会触发 TDZ 报错（Cannot access before initialization）
    let pendingFiles = [];

    openModal({
      title: '新增往来记录',
      body: `
        <div class="form-row"><label>方向</label><select id="c_dir" class="input">${options('corr_direction', '收文', '')}</select></div>
        <div class="form-row"><label>渠道</label><select id="c_ch" class="input">${options('corr_channel', '电话', '')}</select></div>
        <div class="form-row"><label>对方</label><input id="c_who" class="input"></div>
        <div class="form-row"><label>内容摘要 <span class="req">*</span></label><textarea id="c_sum" class="input"></textarea></div>
        <div class="form-row">
          <label>截图（可粘贴多张）</label>
          <div id="c_paste" contenteditable="true" class="input"
               style="min-height:60px;background:#FAFBFC;color:var(--text-3)">点这里，按 Ctrl+V 粘贴截图</div>
          <input type="file" id="c_files" multiple accept="image/*" style="margin-top:8px">
          <div id="c_thumbs" style="display:flex;flex-wrap:wrap;margin-top:8px"></div>
        </div>`,
      footer: [{ text: '取消', class: '' }, { text: '保存', class: 'btn-primary', onClick: saveCorr }],
      onMount: (bodyEl) => bindImagePicker(bodyEl),
    });

    function renderThumbs(bodyEl) {
      const box = bodyEl.querySelector('#c_thumbs');
      box.innerHTML = '';
      pendingFiles.forEach((f, i) => {
        const wrap = document.createElement('div');
        wrap.style.cssText = 'position:relative;margin:0 8px 8px 0';
        const img = document.createElement('img');
        img.src = URL.createObjectURL(f);
        img.style.cssText = 'width:64px;height:64px;object-fit:cover;border-radius:6px;border:1px solid #E3E6EA';
        const del = document.createElement('button');
        del.textContent = '×';
        del.style.cssText = 'position:absolute;top:-6px;right:-6px;width:22px;height:22px;border-radius:50%;border:none;background:#C0392B;color:#fff;cursor:pointer;line-height:1';
        del.addEventListener('click', () => { pendingFiles.splice(i, 1); renderThumbs(bodyEl); });
        wrap.appendChild(img); wrap.appendChild(del);
        box.appendChild(wrap);
      });
    }
    function bindImagePicker(bodyEl) {
      const pick = (files) => {
        for (const f of files) if (f.type.startsWith('image/')) pendingFiles.push(f);
        renderThumbs(bodyEl);
      };
      bodyEl.querySelector('#c_paste').addEventListener('paste', (e) => {
        const items = (e.clipboardData && e.clipboardData.items) || [];
        const files = [];
        for (const it of items) {
          if (it.type.startsWith('image/')) { const f = it.getAsFile(); if (f) files.push(f); }
        }
        if (files.length) { pick(files); e.preventDefault(); }
      });
      bodyEl.querySelector('#c_files').addEventListener('change', (e) => pick(e.target.files));
      renderThumbs(bodyEl);
    }
    async function saveCorr(close) {
      const summary = document.getElementById('c_sum').value.trim();
      if (!summary) { err('内容摘要必填'); return; }
      try {
        const r = await api(`/api/projects/${p.id}/correspondences`, {
          method: 'POST',
          body: {
            direction: document.getElementById('c_dir').value,
            channel: document.getElementById('c_ch').value,
            counterpart: document.getElementById('c_who').value.trim(),
            summary,
          },
        });
        // 上传截图
        if (pendingFiles.length) {
          const fd = new FormData();
          for (const f of pendingFiles) fd.append('file', f);
          await api(`/api/correspondences/${r.id}/images`, { method: 'POST', formData: fd }).catch((e) => err(e.message));
        }
        close(); toast('已保存'); reload(p.id);
      } catch (e) { err(e.message); }
    }
  });
}

// 资料与往来（2e）：附件上传 + 联系人 + 资料清单 + 往来记录
// 宽屏 2×2 等高一屏；≤920px 改为四页签单卡，避免每卡被压窄
function renderDocsGroup(el, p, d) {
  const panes = [
    ['att', '附件', (d.attachments || []).length],
    ['con', '联系人', (d.contacts || []).length],
    ['docs', '资料清单', (d.docItems || []).length],
    ['corr', '往来记录', (d.correspondences || []).length],
  ];
  if (!panes.some(([k]) => k === dtDocsPane)) dtDocsPane = 'att';
  el.innerHTML = `<div class="docs-tabs" role="tablist" aria-label="资料与往来">
      ${panes.map(([k, label, cnt]) => `<button type="button" class="docs-tab${dtDocsPane === k ? ' active' : ''}" role="tab" aria-selected="${dtDocsPane === k}" data-docs-pane="${k}">${label}<span class="docs-tab-cnt">${cnt}</span></button>`).join('')}
    </div>
    <div class="docs-grid" data-active-pane="${dtDocsPane}">
      <div id="dsAtt" class="docs-cell" data-docs-pane="att"></div>
      <div id="dsCon" class="docs-cell" data-docs-pane="con"></div>
      <div id="dsDocs" class="docs-cell" data-docs-pane="docs"></div>
      <div id="dsCorr" class="docs-cell" data-docs-pane="corr"></div>
    </div>`;
  renderAttachments(el.querySelector('#dsAtt'), p, d);
  renderContacts(el.querySelector('#dsCon'), p, d);
  renderDocsCore(el.querySelector('#dsDocs'), p, d);
  renderCorr(el.querySelector('#dsCorr'), p, d);
  el.querySelectorAll('.docs-tab').forEach((btn) => btn.addEventListener('click', () => {
    dtDocsPane = btn.dataset.docsPane;
    el.querySelectorAll('.docs-tab').forEach((x) => {
      const on = x.dataset.docsPane === dtDocsPane;
      x.classList.toggle('active', on);
      x.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const grid = el.querySelector('.docs-grid');
    if (grid) grid.dataset.activePane = dtDocsPane;
  }));
}

// 经办与费用（2e）：其他专业经办 + 收费
function renderOpsGroup(el, p, d) {
  el.innerHTML = `<div id="opHan"></div>
    <div id="opFee"></div>`;
  renderHandlers(el.querySelector('#opHan'), p, d);
  renderFeesCore(el.querySelector('#opFee'), p, d);
}

// 参与方：联系人 + 其他专业经办（此前后端有接口、界面却无法增删，属功能缺口）
function renderContacts(el, p, d) {
  const contacts = (d.contacts || []).map((c) => `
    <tr>
      <td>${esc(c.name)}</td><td>${esc(c.unit || '—')}</td>
      <td>${esc(c.role || '—')}</td><td>${esc(c.phone || '—')}</td>
      <td style="white-space:nowrap">
        <button class="btn btn-sm" data-editcon="${c.id}">修改</button>
        <button class="btn btn-sm btn-danger" data-delcon="${c.id}">删除</button>
      </td>
    </tr>`).join('');

  el.innerHTML = `<div class="card docs-card">
    <div class="card-head"><h2>联系人</h2><button class="btn btn-sm" data-addcon>+ 联系人</button></div>
    <div class="docs-body">${contacts
      ? `<div class="table-wrap"><table class="table">
          <thead><tr><th>姓名</th><th>单位</th><th>角色</th><th>电话</th><th>操作</th></tr></thead>
          <tbody>${contacts}</tbody></table></div>`
      : `<div class="docs-empty"><span class="docs-empty-ic">${icon('user', { size: 20, stroke: 1.7 })}</span><b>暂无联系人</b><span>点右上「+ 联系人」添加参与方</span></div>`}
    </div>
  </div>`;

  el.querySelectorAll('[data-editcon]').forEach((b) => b.addEventListener('click', () => {
    const c = (d.contacts || []).find((x) => x.id === Number(b.dataset.editcon));
    if (c) contactCon(c);
  }));
  el.querySelectorAll('[data-delcon]').forEach((b) => b.addEventListener('click', async () => {
    if (!await confirmDialog({ title: '确认删除？', message: '将删除该联系人，删除后不可恢复。', okText: '删除' })) return;
    await api(`/api/contacts/${b.dataset.delcon}`, { method: 'DELETE' });
    reload(p.id);
  }));

  function contactCon(c) {
    openModal({
      title: c ? '修改联系人' : '新增联系人',
      body: `<div class="form-row"><label>姓名 <span class="req">*</span></label><input id="cn_name" class="input" value="${esc(c ? c.name : '')}"></div>
        <div class="form-row"><label>单位</label><input id="cn_unit" class="input" value="${esc(c ? (c.unit || '') : '')}"></div>
        <div class="form-row"><label>角色</label><input id="cn_role" class="input" value="${esc(c ? (c.role || '') : '')}" placeholder="如：甲方造价负责人"></div>
        <div class="form-row"><label>电话</label><input id="cn_phone" class="input" value="${esc(c ? (c.phone || '') : '')}"></div>`,
      footer: [{ text: '取消', class: '' }, { text: c ? '保存' : '添加', class: 'btn-primary', onClick: async (close) => {
        const name = document.getElementById('cn_name').value.trim();
        if (!name) { err('姓名必填'); return; }
        const body = {
          name, unit: document.getElementById('cn_unit').value.trim(),
          role: document.getElementById('cn_role').value.trim(),
          phone: document.getElementById('cn_phone').value.trim(),
        };
        try {
          if (c) await api(`/api/contacts/${c.id}`, { method: 'PATCH', body });
          else await api(`/api/projects/${p.id}/contacts`, { method: 'POST', body });
          close(); toast('已保存'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  }
  el.querySelector('[data-addcon]').addEventListener('click', () => contactCon(null));
}

function renderHandlers(el, p, d) {
  const list = d.handlers || [];
  const hasBefore = list.some((h) => h.before_cents != null);
  const hasAfter = list.some((h) => h.after_cents != null);
  const totalBefore = list.reduce((sum, h) => sum + (h.before_cents || 0), 0);
  const totalAfter = list.reduce((sum, h) => sum + (h.after_cents || 0), 0);
  const handlers = list.map((h) => {
    const isSelf = h.handler_name === '本人';
    const tip = isSelf ? ' <span style="color:var(--text-3);font-size:13.5px">(固定行，不可删除)</span>' : '';
    return `<tr>
      <td>${esc(h.major_type || '—')}</td><td>${esc(h.handler_name)}${tip}</td>
      <td class="num">${h.before_cents != null ? fmt(h.before_cents) : '—'}</td>
      <td class="num">${h.after_cents != null ? fmt(h.after_cents) : '—'}</td>
      <td>${esc(h.remark || '—')}</td>
      <td style="text-align:right;white-space:nowrap">
        <button class="btn btn-sm" data-edithan="${h.id}">修改</button>
        ${isSelf ? '' : `<button class="btn btn-sm btn-danger" data-delhan="${h.id}">删除</button>`}
      </td>
    </tr>`;
  }).join('') || '<tr><td colspan="6"><div class="empty">暂无专业经办</div></td></tr>';
  const totalRow = list.length
    ? `<tr style="font-weight:600;background:var(--border-hair, rgba(0,0,0,.03))"><td colspan="2">合计</td>
        <td class="num">${hasBefore ? fmt(totalBefore) : '—'}</td>
        <td class="num">${hasAfter ? fmt(totalAfter) : '—'}</td>
        <td></td><td></td></tr>`
    : '';

  el.innerHTML = `<div class="card">
    <div class="card-head"><h2>专业经办</h2><button class="btn btn-sm" data-addhan>+ 经办</button></div>
    <div class="table-wrap"><table class="table">
      <thead><tr><th>专业类别</th><th>姓名</th><th class="num">编制/审前金额</th><th class="num">审后金额</th><th>备注</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${handlers}${totalRow}</tbody></table></div>
  </div>`;

  el.querySelectorAll('[data-edithan]').forEach((b) => b.addEventListener('click', () => {
    const h = (d.handlers || []).find((x) => x.id === Number(b.dataset.edithan));
    if (h) handlerHan(h);
  }));
  el.querySelectorAll('[data-delhan]').forEach((b) => b.addEventListener('click', async () => {
    if (!await confirmDialog({ title: '确认删除？', message: '将删除该经办人，删除后不可恢复。', okText: '删除' })) return;
    await api(`/api/handlers/${b.dataset.delhan}`, { method: 'DELETE' });
    reload(p.id);
  }));

  function handlerHan(h) {
    openModal({
      title: h ? '修改专业经办' : '新增专业经办',
      body: `<div style="font-size:13px;color:var(--text-3);line-height:1.6;margin:-2px 0 10px">项目造价是项目总造价；这里填各经办拆分的编制/审前、审后金额，可留空、可不完整；编制项目可只填编制/审前金额。</div>
        <div class="form-row"><label>专业类别</label><select id="hn_major" class="input">${options('major_type', h ? h.major_type : '', '—')}</select></div>
        <div class="form-row"><label>姓名 <span class="req">*</span></label><input id="hn_name" class="input" value="${esc(h ? h.handler_name : '')}"></div>
        <div class="form-row"><label>编制/审前金额（元）</label><input id="hn_before" class="input" value="${h && h.before_cents != null ? (h.before_cents / 100) : ''}" placeholder="该经办拆分的编制/审前金额，可留空"></div>
        <div class="form-row"><label>审后金额（元）</label><input id="hn_after" class="input" value="${h && h.after_cents != null ? (h.after_cents / 100) : ''}" placeholder="该经办拆分的审后金额，可留空"></div>
        <div class="form-row"><label>备注</label><input id="hn_remark" class="input" value="${esc(h ? (h.remark || '') : '')}"></div>`,
      footer: [{ text: '取消', class: '' }, { text: h ? '保存' : '添加', class: 'btn-primary', onClick: async (close) => {
        const name = document.getElementById('hn_name').value.trim();
        if (!name) { err('姓名必填'); return; }
        const body = {
          major_type: document.getElementById('hn_major').value || null,
          handler_name: name,
          before_amount: document.getElementById('hn_before').value,
          after_amount: document.getElementById('hn_after').value,
          remark: document.getElementById('hn_remark').value.trim(),
        };
        try {
          if (h) await api(`/api/handlers/${h.id}`, { method: 'PATCH', body });
          else await api(`/api/projects/${p.id}/handlers`, { method: 'POST', body });
          close(); toast('已保存'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  }
  el.querySelector('[data-addhan]').addEventListener('click', () => handlerHan(null));
}

function renderFeesCore(el, p, d) {
  const feeRows = d.fees.map((f) => {
    const received = d.payments.filter((pm) => pm.fee_id === f.id).reduce((a, pm) => a + pm.amount_cents, 0);
    const unpaid = f.fee_cents - received;
    return { f, received, unpaid };
  });
  const tReceivable = feeRows.reduce((a, x) => a + x.f.fee_cents, 0);
  const tReceived = feeRows.reduce((a, x) => a + x.received, 0);
  const tUnpaid = tReceivable - tReceived;
  const fees = feeRows.map(({ f, received, unpaid }) => {
    // 「本人收费」是常驻行（新建项目自动生成，金额默认 0）：只能改金额，不给删除
    const isSelf = f.fee_name === SELF_FEE_NAME;
    const tip = isSelf ? ' <span style="color:var(--text-3);font-size:13.5px">(本人收费，默认 0，可改)</span>' : '';
    return '<tr><td>' + esc(f.fee_name) + (f.remark ? ' <span style="color:var(--text-3);font-size:13.5px">· ' + esc(f.remark) + '</span>' : '') + tip + '</td>'
      + '<td class="num">' + fmt(f.fee_cents) + '</td><td class="num">' + fmt(received) + '</td><td class="num" style="color:var(--red)">' + fmt(unpaid) + '</td>' +
      '<td style="text-align:right;white-space:nowrap"><span class="btn-cluster">' +
      '<button class="btn btn-sm" data-pay="' + f.id + '">收款</button>' +
      '<button class="btn btn-sm" data-flow="' + f.id + '">流水(' + d.payments.filter((x) => x.fee_id === f.id).length + ')</button>' +
      '<button class="btn btn-sm" data-editfee="' + f.id + '">修改</button>' +
      (isSelf ? '' : '<button class="btn btn-sm btn-danger" data-delfee="' + f.id + '">删除</button>') +
      '</span></td></tr>';
  }).join('');
  el.innerHTML = `<div class="card"><div class="card-head"><h2>收费</h2><button class="btn btn-sm" data-addfee>+ 费用</button></div>
    <div class="table-wrap"><table class="table"><thead><tr><th>费用</th><th class="num">应收</th><th class="num">已收</th><th class="num">未收</th><th style="text-align:right">操作</th></tr></thead>
    <tbody>${fees || `<tr><td>${SELF_FEE_NAME} <span style="color:var(--text-3);font-size:13.5px">(默认 0，点「修改」填金额)</span></td><td class="num">${fmt(0)}</td><td class="num">—</td><td class="num">—</td><td></td></tr>`}${feeRows.length ? `<tr style="font-weight:600;background:var(--border-hair, rgba(0,0,0,.03))"><td>合计</td><td class="num">${fmt(tReceivable)}</td><td class="num">${fmt(tReceived)}</td><td class="num" style="color:var(--red)">${fmt(tUnpaid)}</td><td></td></tr>` : ''}</tbody></table></div>
  </div>`;

  el.querySelectorAll('[data-pay]').forEach((b) => b.addEventListener('click', () => {
    openModal({
      title: '登记收款',
      body: `<div class="form-row"><label>金额（元）</label><input id="p_amt" class="input" type="number" step="0.01"></div>
        <div class="form-row"><label>收款日期</label><input id="p_date" class="input datepicker" type="text" readonly value="${today()}"></div>
        <div class="form-row"><label>方式</label><select id="p_m" class="input">${['转账', '现金', '其他'].map((s) => `<option>${s}</option>`).join('')}</select></div>
        <div class="form-row"><label>备注</label><input id="p_remark" class="input"></div>`,
      onMount: (bodyEl) => { toPicker(bodyEl.querySelector('#p_date')); },
      footer: [{ text: '取消', class: '' }, { text: '登记', class: 'btn-primary', onClick: async (close) => {
        const amount = document.getElementById('p_amt').value;
        if (!amount) { err('请填写收款金额'); return; }
        try {
          await api(`/api/fees/${b.dataset.pay}/payments`, { method: 'POST', body: { amount, pay_date: document.getElementById('p_date').value, method: document.getElementById('p_m').value, remark: document.getElementById('p_remark').value.trim() } });
          close(); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  }));
  // 删除费用（连同其收款流水）
  el.querySelectorAll('[data-delfee]').forEach((b) => b.addEventListener('click', async () => {
    if (!await confirmDialog({ title: '确认删除？', message: '将删除这笔费用，已登记的收款流水也会一并删除。', okText: '删除' })) return;
    await api(`/api/fees/${b.dataset.delfee}`, { method: 'DELETE' });
    toast('已删除'); reload(p.id);
  }));

  // 修改费用：名称/应收金额/约定收款日期/备注
  el.querySelectorAll('[data-editfee]').forEach((b) => b.addEventListener('click', () => {
    const fee = (d.fees || []).find((x) => x.id === Number(b.dataset.editfee));
    if (!fee) return;
    openModal({
      title: '修改费用',
      body: `<div class="form-row"><label>费用名称 <span class="req">*</span></label>
          <input id="ef_name" class="input" value="${esc(fee.fee_name)}"></div>
        <div class="form-row"><label>计费方式</label><select id="ef_mode" class="input">
          ${[['fixed', '固定金额'], ['base_rate', '基数费率'], ['cut_rate', '核减提成']]
            .map(([v, t]) => `<option value="${v}"${fee.calc_mode === v ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
        <div id="ef_mode_fields"></div>
        <div class="form-row"><label>约定收款日期</label><input id="ef_due" class="input datepicker" type="text" readonly value="${esc(fee.due_date || '')}"></div>
        <div class="form-row"><label>备注</label><input id="ef_remark" class="input" value="${esc(fee.remark || '')}"></div>`,
      onMount: (bodyEl) => {
        toPicker(bodyEl.querySelector('#ef_due'));
        const modeSel = bodyEl.querySelector('#ef_mode');
        const box = bodyEl.querySelector('#ef_mode_fields');
        // 计费方式改回可切换（之前是 disabled 只读，改不了）：切换后显示对应字段并回填原值
        const apply = () => {
          const mode = modeSel.value;
          if (mode === 'base_rate') {
            box.innerHTML = `
              <div class="form-row"><label>计费基数（元）</label><input id="ef_base" class="input" type="number" step="0.01" value="${fee.base_cents != null ? (fee.base_cents / 100) : ''}"></div>
              <div class="form-row"><label>费率（%）</label><input id="ef_rate" class="input" type="number" step="0.01" value="${fee.rate != null ? fee.rate : ''}"></div>
              <div style="font-size:13.5px;color:var(--text-3);margin:-4px 0 8px">应收 = 基数 × 费率%</div>`;
          } else if (mode === 'cut_rate') {
            box.innerHTML = `
              <div class="form-row"><label>费率（%）</label><input id="ef_rate" class="input" type="number" step="0.01" value="${fee.rate != null ? fee.rate : ''}"></div>
              <div style="font-size:13.5px;color:var(--text-3);margin:-4px 0 8px">应收 = 核减额 × 费率%（核减额 = 该项目的送审 − 审定）</div>`;
          } else {
            box.innerHTML = `<div class="form-row"><label>应收金额（元）</label><input id="ef_amount" class="input" type="number" step="0.01" value="${fee.fee_cents != null ? (fee.fee_cents / 100) : ''}"></div>`;
          }
        };
        modeSel.addEventListener('change', apply);
        apply();
      },
      footer: [{ text: '取消', class: '' }, { text: '保存', class: 'btn-primary', onClick: async (close) => {
        const name = document.getElementById('ef_name').value.trim();
        if (!name) { err('费用名称必填'); return; }
        const mode = document.getElementById('ef_mode').value;
        const body = {
          fee_name: name,
          calc_mode: mode,
          due_date: document.getElementById('ef_due').value || null,
          remark: document.getElementById('ef_remark').value.trim() || null,
        };
        // 提交前按所选方式校验，避免后端 400 变成未处理异常把弹窗卡住
        if (mode === 'base_rate') {
          const base = document.getElementById('ef_base').value;
          const rate = document.getElementById('ef_rate').value;
          if (!base || !rate) { err('基数费率方式：请同时填写「计费基数」和「费率」'); return; }
          body.base_cents = base; body.rate = rate;
        } else if (mode === 'cut_rate') {
          const rate = document.getElementById('ef_rate').value;
          if (!rate) { err('核减提成方式：请填写「费率」'); return; }
          body.rate = rate;
        } else {
          const amt = document.getElementById('ef_amount').value;
          if (amt === '') { err('请填写应收金额（可为 0）'); return; }
          body.fee_cents = amt;
        }
        try {
          await api(`/api/fees/${fee.id}`, { method: 'PATCH', body });
          close(); toast('已保存'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  }));

  // 收款流水：可单笔编辑/删除
  el.querySelectorAll('[data-flow]').forEach((b) => b.addEventListener('click', async () => {
    const fid = Number(b.dataset.flow);
    const list = (d.payments || []).filter((x) => x.fee_id === fid);
    openModal({
      title: '收款流水',
      body: list.length
        ? `<div class="table-wrap"><table class="table"><thead><tr><th>日期</th><th class="num">金额</th><th>方式</th><th>备注</th><th></th></tr></thead><tbody>
            ${list.map((pm) => `<tr><td>${esc(pm.pay_date)}</td><td class="num">${fmt(pm.amount_cents)}</td>
              <td>${esc(pm.method || '—')}</td>
              <td>${esc(pm.remark || '—')}</td>
              <td style="text-align:right;white-space:nowrap"><button class="btn btn-sm" data-editpay="${pm.id}">编辑</button> <button class="btn btn-sm btn-danger" data-delpay="${pm.id}">删除</button></td></tr>`).join('')}
           </tbody></table></div>`
        : '<div class="empty">还没有收款流水</div>',
      footer: [{ text: '关闭', class: '' }],
      onMount: (bodyEl, close) => {
        bodyEl.querySelectorAll('[data-delpay]').forEach((x) => x.addEventListener('click', async () => {
          if (!await confirmDialog({ title: '确认删除？', message: '将删除这笔收款记录，删除后不可恢复。', okText: '删除' })) return;
          await api(`/api/payments/${x.dataset.delpay}`, { method: 'DELETE' });
          close(); toast('已删除'); reload(p.id);
        }));
        bodyEl.querySelectorAll('[data-editpay]').forEach((x) => x.addEventListener('click', () => {
          const pm = list.find((y) => y.id === Number(x.dataset.editpay));
          if (!pm) return;
          openModal({
            title: '编辑收款',
            body: `<div class="form-row"><label>金额（元）</label><input id="ep_amt" class="input" type="number" step="0.01" value="${(pm.amount_cents / 100).toFixed(2)}"></div>
              <div class="form-row"><label>收款日期</label><input id="ep_date" class="input datepicker" type="text" readonly value="${esc(pm.pay_date || '')}"></div>
              <div class="form-row"><label>方式</label><select id="ep_m" class="input">${['转账', '现金', '其他'].map((s) => `<option${pm.method === s ? ' selected' : ''}>${s}</option>`).join('')}</select></div>
              <div class="form-row"><label>备注</label><input id="ep_remark" class="input" value="${esc(pm.remark || '')}"></div>`,
            onMount: (bodyEl2) => { toPicker(bodyEl2.querySelector('#ep_date')); },
            footer: [{ text: '取消', class: '' }, { text: '保存', class: 'btn-primary', onClick: async (close2) => {
              const amount = document.getElementById('ep_amt').value;
              if (!amount) { err('请填写收款金额'); return; }
              try {
                await api(`/api/payments/${pm.id}`, { method: 'PATCH', body: { amount, pay_date: document.getElementById('ep_date').value, method: document.getElementById('ep_m').value, remark: document.getElementById('ep_remark').value.trim() } });
                close2(); close(); toast('已保存'); reload(p.id);
              } catch (e) { err(e.message); }
            } }],
          });
        }));
      },
    });
  }));

  el.querySelector('[data-addfee]').addEventListener('click', () => {
    openModal({
      title: '新增应收费用',
      body: `<div class="form-row"><label>费用名称 <span class="req">*</span></label>
        <input id="f_name" class="input" value="" placeholder="手动填写，如：外聘专家咨询（王工）"></div>
        <div class="form-row"><label>计费方式</label><select id="f_mode" class="input">
          <option value="fixed" selected>固定金额</option><option value="base_rate">基数费率</option><option value="cut_rate">核减提成</option></select></div>
        <div class="form-row"><label>计费基数（元，基数费率时填）</label><input id="f_base" class="input" type="number" step="0.01"></div>
        <div class="form-row"><label>费率（%，如 0.3）</label><input id="f_rate" class="input" type="number" step="0.01"></div>
        <div class="form-row"><label>固定金额（元，固定金额时填）</label><input id="f_fixed" class="input" type="number" step="0.01"></div>
        <div class="form-row"><label>约定收款日期</label><input id="f_due" class="input datepicker" type="text" readonly></div>
        <div class="form-row"><label>备注</label><input id="f_remark" class="input" placeholder="如：王工外聘费用，备注说明"></div>`,
      onMount: (bodyEl) => { toPicker(bodyEl.querySelector('#f_due')); },
      footer: [{ text: '取消', class: '' }, { text: '保存', class: 'btn-primary', onClick: async (close) => {
        const mode = document.getElementById('f_mode').value;
        const body = {
          fee_name: document.getElementById('f_name').value,
          calc_mode: mode,
          due_date: document.getElementById('f_due').value || null,
          remark: document.getElementById('f_remark').value.trim() || null,
        };
        // 提交前先按所选计费方式校验，避免后端 400 变成未处理异常把弹窗卡住
        if (mode === 'base_rate') {
          const base = document.getElementById('f_base').value;
          const rate = document.getElementById('f_rate').value;
          if (!base || !rate) { err('基数费率方式：请同时填写「计费基数」和「费率」'); return; }
          body.base_cents = base; body.rate = rate;
        } else if (mode === 'cut_rate') {
          const rate = document.getElementById('f_rate').value;
          if (!rate) { err('核减提成方式：请填写「费率」'); return; }
          body.rate = rate;
        } else {
          const fixed = document.getElementById('f_fixed').value;
          if (!fixed) { err('请填写固定金额'); return; }
          body.fee_cents = fixed;
        }
        try {
          await api(`/api/projects/${p.id}/fees`, { method: 'POST', body });
          close(); toast('已保存'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  });
}

function renderAttachments(el, p, d) {
  const atts = d.attachments.map((a) => `<tr><td><a class="link" href="/api/attachments/${a.id}/raw" target="_blank">${esc(a.file_name)}</a></td>
    <td><select class="input" data-cat="${a.id}" style="min-height:30px;font-size:14.5px">${options('attach_cat', a.category, '未分类')}</select></td>
    <td>${(a.file_size / 1024).toFixed(1)}KB</td>
    <td><button class="btn btn-sm" data-attdel="${a.id}">删除</button></td></tr>`).join('');
  el.innerHTML = `<div class="card docs-card">
    <div class="card-head"><h2>附件上传</h2>
      <span class="docs-actions">
        <input type="file" id="attInput" multiple style="display:none">
        <button class="btn btn-sm" data-upload>上传任意文件</button>
      </span>
    </div>
    <div class="docs-body">
      <div class="att-drop" data-dropzone tabindex="0" role="button" aria-label="拖放或点击上传附件">
        <span class="att-drop-ic">${icon('upload', { size: 18 })}</span>
        <span class="att-drop-main"><b>把文件拖到这里</b><span>或点击选择，不限格式</span></span>
      </div>
      ${atts
        ? `<div class="table-wrap"><table class="table"><thead><tr><th>文件</th><th>分类</th><th>大小</th><th></th></tr></thead><tbody>${atts}</tbody></table></div>`
        : `<div class="docs-empty"><span class="docs-empty-ic">${icon('file', { size: 20, stroke: 1.7 })}</span><b>暂无附件</b><span>拖入文件或点上方按钮上传，分类可随手改</span></div>`}
    </div>
  </div>`;
  const attInput = el.querySelector('#attInput');
  const drop = el.querySelector('[data-dropzone]');
  const uploadFiles = async (files) => {
    if (!files || !files.length) return;
    for (const file of files) {
      const fd = new FormData(); fd.append('file', file);
      await api(`/api/projects/${p.id}/attachments`, { method: 'POST', formData: fd }).catch((e) => err(e.message));
    }
    toast('上传完成'); reload(p.id);
  };
  el.querySelector('[data-upload]').addEventListener('click', () => attInput.click());
  attInput.addEventListener('change', () => uploadFiles(attInput.files));
  // DawnUI · Drop Zone 思路（Required Notice: Copyright 2026 清晨方白晓；见 LICENSE-DawnUI.md）
  if (drop) {
    drop.addEventListener('click', () => attInput.click());
    drop.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); attInput.click(); }
    });
    let dragDepth = 0;
    const setOver = (on) => drop.classList.toggle('is-over', on);
    drop.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth += 1; setOver(true); });
    drop.addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; setOver(true); });
    drop.addEventListener('dragleave', (e) => { e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) setOver(false); });
    drop.addEventListener('drop', (e) => {
      e.preventDefault(); dragDepth = 0; setOver(false);
      drop.classList.add('is-done');
      setTimeout(() => drop.classList.remove('is-done'), 620);
      uploadFiles(e.dataTransfer ? e.dataTransfer.files : null);
    });
  }
  el.querySelectorAll('[data-attdel]').forEach((b) => b.addEventListener('click', async () => {
    if (!await confirmDialog({ title: '确认删除？', message: '将删除该附件，删除后不可恢复。', okText: '删除' })) return;
    await api(`/api/attachments/${b.dataset.attdel}`, { method: 'DELETE' });
    reload(p.id);
  }));
  el.querySelectorAll('[data-cat]').forEach((s) => s.addEventListener('change', async () => {
    await api(`/api/attachments/${s.dataset.cat}`, { method: 'PATCH', body: { category: s.value } });
    reload(p.id);
  }));
}
