'use strict';

// 首页总览（FR-HOME-*）

import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { fmtWan, fmtY } from '../util/money.js';
import { md, today, weekday } from '../util/date.js';
import { toast, err } from '../components/toast.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { ensureStyle as ensureSchStyle, renderTodayModule, loadFlowRules } from './plan.js';

const refresh = () => window.__zj && window.__zj.refreshAll();
const reload = async () => { await load(); refresh(); };

export async function load() {
  const [home, fit, leisure, todos, ct] = await Promise.all([
    api('/api/home/summary'),
    api('/api/fitness/overview'),
    api('/api/leisure/overview'),
    api('/api/todos?mode=all'),
    api('/api/todos/custom-types'),
  ]);
  state.home = home;
  state.fitnessOverview = fit;
  state.leisureOverview = leisure;
  state.todos = { items: todos.items || [], customTypes: ct.items || [] };
  await loadFlowRules();
}

// 首页自定义数据卡片：添加/编辑/删除
function openCustomCardModal(card) {
  const isEdit = !!card;
  const FIELD_LABELS = { project_type: '项目类型', status: '项目状态', source: '项目来源', region: '项目区域', stage: '进度节点' };
  const STAGE_NODES = ['接收', '进行中', '初稿', '调整稿', '报告', '归档', '完成'];
  const opts = Object.entries(FIELD_LABELS)
    .map(([v, l]) => `<option value="${v}"${isEdit && card.field === v ? ' selected' : ''}>${l}</option>`).join('');
  const footer = [
    { text: '取消', class: '' },
  ];
  if (isEdit) footer.push({ text: '删除', class: 'btn-danger', onClick: async (close) => {
    if (!await confirmDialog({ message: '删除该卡片？' })) return;
    await api(`/api/custom-cards/${card.id}`, { method: 'DELETE' }); close(); toast('已删除'); reload();
  } });
  footer.push({ text: isEdit ? '保存' : '添加', class: 'btn-primary', onClick: async (close) => {
    const name = document.getElementById('ccName').value.trim();
    const field = document.getElementById('ccField').value;
    const value = document.getElementById('ccValue').value.trim();
    if (!name || !value) { err('卡片名称和匹配值必填'); return; }
    if (isEdit) await api(`/api/custom-cards/${card.id}`, { method: 'PATCH', body: { name, field, value } });
    else await api('/api/custom-cards', { method: 'POST', body: { name, field, value } });
    close(); toast('已保存'); reload();
  } });
  openModal({
    title: isEdit ? '编辑自定义卡片' : '添加自定义卡片',
    body: `
      <div class="form-row"><label>卡片名称</label><input id="ccName" class="input" maxlength="20" value="${esc(card ? card.name : '')}" placeholder="如：预算编制项目"></div>
      <div class="form-row"><label style="width:88px">统计字段</label><select id="ccField" class="input">${opts}</select></div>
      <div class="form-row"><label>匹配值</label><input id="ccValue" class="input" maxlength="40" list="ccStages" value="${esc(card ? card.value : '')}" placeholder="需与字段值完全一致"></div>
      <datalist id="ccStages">${STAGE_NODES.map((n) => `<option value="${n}">`).join('')}</datalist>
      <div style="font-size:12px;color:var(--text-3)">卡片数字 = 该字段等于「匹配值」（且未坏账）的项目个数。选「进度节点」时填节点名（如：报告），统计当前停留在该节点的项目数。</div>`,
    footer,
  });
}

let editMode = false;   // 工作区自定义卡片「编辑」态：显示删除 ✕

export function render(viewEl) {
  const h = state.home;
  const s = h.stats;

  const statsHtml = `
    <div class="stat-card" data-goto="projects"><div class="stat-num">${s.in_progress}</div><div class="stat-label">进行中项目</div></div>
    <div class="stat-card" data-goto="projects?alert=overdue"><div class="stat-num red">${s.alert_overdue || 0}</div><div class="stat-label">已超期项目</div></div>
    <div class="stat-card" data-goto="projects?alert=7d"><div class="stat-num">${s.alert_due7 || 0}</div>
      <div class="stat-label">超期预警项目<div class="stat-sub">7天及7天内</div></div></div>
    <div class="stat-card" data-goto="projects?missing=1"><div class="stat-num">${s.missing_docs}</div><div class="stat-label">缺资料项目</div></div>
    <div class="stat-card" data-goto="projects?status=待结算"><div class="stat-num">${s.pending_settle || 0}</div><div class="stat-label">待结算项目</div></div>
    <div class="stat-card" data-goto="projects?status=待对数"><div class="stat-num">${s.pending_log || 0}</div><div class="stat-label">待对数项目</div></div>
    <div class="stat-card" data-goto="projects?toarchive=1"><div class="stat-num">${s.to_archive || 0}</div><div class="stat-label">待归档项目</div></div>
    <div class="stat-card" data-goto="fees?unpaid=1"><div class="stat-num red">${fmtWan(s.total_unpaid)}<span style="font-size:13px">万</span></div><div class="stat-label">未收合计</div></div>
    ${(h.customCards || []).map((c) => `
      <div class="stat-card" data-ccedit="${c.id}" title="编辑/删除" style="position:relative">
        ${editMode ? `<button class="cc-del" data-ccdel="${c.id}" title="删除该卡">−</button>` : ''}
        <div class="stat-num">${c.count}</div><div class="stat-label">${esc(c.name)}</div>
      </div>`).join('')}`;

  // 操作动作 key → 中文标签
  const ACTION_LABEL = {
    create: '新建项目', edit: '编辑项目', delete: '删除项目', restore: '还原项目',
    stage: '推进阶段', bad_debt: '标记坏账', unbad: '取消坏账',
    fee: '新增应收费用', payment: '登记收款', upload: '上传附件', correspondence: '新增往来记录',
    notes: '快捷备忘',
  };
  const recentAll = (h.recent || []).slice(0, 10);
  const recentHtml = (() => {
    if (!recentAll.length) return `<div class="empty">暂无最近动态</div>`;
    const rowHtml = (r) => {
      const label = ACTION_LABEL[r.action] || r.action || '';
      return `<div style="padding:6px 0;border-bottom:1px solid var(--border)">
        <a class="link" href="#/projects/${r.project_id}">${esc(r.project_name || '—')}</a>
        <span style="color:var(--text-3);font-size:12px;margin-left:8px">${esc(label)} · ${esc(String(r.created_at).slice(5, 16))}</span>
      </div>`;
    };
    // 双栏：每栏最多 5 条，先左后右
    const half = 5;
    const colL = recentAll.slice(0, half).map(rowHtml).join('');
    const colR = recentAll.slice(half, half * 2).map(rowHtml).join('');
    return `<div class="recent-cols">
      <div class="recent-col">${colL}</div>
      <div class="recent-col">${colR}</div>
    </div>`;
  })();

  // 超级日历·即将到来的生活事件
  const CAT_COLOR = { red: '#C92A2A', orange: '#D97706', green: '#6B8E23', purple: '#8B5CF6', blue: '#3B6EF5', gray: '#8B6F4E' };
  const catColor = (c) => {
    if (!c) return CAT_COLOR.blue;
    if (/^#/.test(c)) return c;
    return CAT_COLOR[c] || CAT_COLOR.blue;
  };
  const REP_LABEL = { daily: '每日', weekday: '工作日', weekend: '周末', weekly: '每周', monthly: '每月', yearly: '每年' };
  const lifeItems = (h.lifeUpcoming || []);
  const lifeHtml = lifeItems.length ? lifeItems.map((e) => {
    const leftText = e.days_left === 0 ? '今天' : `还有 ${e.days_left} 天`;
    const leftCls = e.days_left === 0 ? 'red' : (e.days_left <= 3 ? 'orange' : 'gray');
    const typeLabel = REP_LABEL[e.repeat_mode] || '倒计时';
    const isRepeat = e.repeat_mode && e.repeat_mode !== 'none';
    const cc = catColor(e.color);
    return `<div class="lif-row">
      <div class="lif-cat-bar" style="background:${cc}"></div>
      <div class="lif-r-main">
        <div class="lif-r-title">${esc(e.title)}<span class="badge gray">${typeLabel}</span></div>
        <div class="lif-r-meta"><span class="lif-trip-tag" style="display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:700;color:${cc};background:${cc}1A;border:1px solid ${cc}33;border-radius:20px;padding:1px 7px">${esc(e.category)}</span>${isRepeat ? '下次 ' : ''}${esc(e.next_date.slice(5))}</div>
      </div>
      <span class="badge ${leftCls}" style="flex:none">${leftText}</span>
    </div>`;
  }).join('') : `<div class="lif-empty"><b>暂无即将到来的事件</b></div>`;

  // —— 生活区数据 ——
  const fit = state.fitnessOverview || {};
  const leisureOv = state.leisureOverview || { next_trips: [], active_rewards: [] };
  const doneCount = fit.done_count || 0, totalCount = fit.plans_total || 0, weekDone = fit.week_done || 0;
  const undoneNames = (fit.today_todo || []).map((p) => p.name);
  const doneNames = (fit.today_done || []).map((p) => p.name);
  const actRewards = leisureOv.active_rewards || [];
  const nextTrips = leisureOv.next_trips || [];

  const fitCard = `
    <div class="card" style="margin:0">
      <div class="card-head"><h2>健身打卡</h2><a class="link" href="#/fitness">去健身</a></div>
      ${totalCount
        ? `<div style="display:flex;align-items:baseline;gap:8px;margin-bottom:8px;padding:0 4px"><span style="font-size:30px;font-weight:800;color:var(--green)">${doneCount}<span style="font-size:14px;color:var(--text-3)">/${totalCount}</span></span><span style="color:var(--text-3);font-size:12px">今日已打卡</span><span style="margin-left:auto;color:var(--text-3);font-size:12px">本周 ${weekDone} 天</span></div>
           ${doneNames.length ? `<div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px">${doneNames.map((n) => `<span style="display:inline-flex;align-items:center;gap:3px;background:var(--green);color:#fff;font-size:11px;font-weight:700;border-radius:12px;padding:2px 9px">✓ ${esc(n)}</span>`).join('')}</div>` : ''}
           ${undoneNames.length ? `<div style="font-size:12px;color:var(--text-2)">未完成：${esc(undoneNames.join('、'))}</div>` : '<div style="font-size:12px;color:var(--green);font-weight:700">全部完成，棒！</div>'}`
        : `<div class="lif-empty"><b>暂无健身计划</b></div>`}
    </div>`;

  const tripCard = `
    <div class="card" style="margin:0">
      <div class="card-head"><h2>出游计划</h2><a class="link" href="#/leisure">去休闲</a></div>
      ${nextTrips.length
        ? nextTrips.map((t) => `<div class="lif-row">
            <div class="lif-cat-bar" style="background:var(--blue)"></div>
            <div class="lif-r-main">
              <div class="lif-r-title">${esc(t.title)}</div>
              <div class="lif-r-meta">${md(t.plan_date)} · ${t.days === 0 ? '就是今天' : `还有 ${t.days} 天`}</div>
            </div>
          </div>`).join('')
        : `<div class="lif-empty"><b>暂无出游安排</b></div>`}
    </div>`;

  const RW_COLORS = ['#D6336C', '#6B8E23', '#3B6EF5', '#D97706'];
  const rewardCard = `
    <div class="card" style="margin:0">
      <div class="card-head"><h2>奖励计划</h2><a class="link" href="#/leisure">去休闲</a></div>
      ${actRewards.length
        ? actRewards.map((r, i) => {
            const c = RW_COLORS[i % RW_COLORS.length];
            return `<div class="lif-row">
              <div class="lif-cat-bar" style="background:${c}"></div>
              <div class="lif-r-main">
                <div class="lif-r-title" style="font-size:12.5px"><span style="font-weight:700">${esc(r.condition_txt)}</span><span style="color:var(--text-3)">→</span><span class="badge soft">${esc(r.reward)}</span></div>
              </div>
            </div>`;
          }).join('')
        : `<div class="lif-empty"><b>暂无进行中的奖励</b></div>`}
    </div>`;

  const lifeCard = `
    <div class="card" style="margin:0">
      <div class="card-head"><h2>即将到来</h2><a class="link" href="#/super-calendar">超级日历</a></div>
      ${lifeHtml}
    </div>`;

  // 工作区在上，生活区在下
  // 今日计划：直接复用日程计划的今日计划模块
  ensureSchStyle();

  const todayStr = state.today || today();
  const t = new Date(todayStr);
  const homeDesc = `${t.getMonth() + 1}月${t.getDate()}日 ${weekday(todayStr)} · 工作 · 日程 · 生活一站式总览`;
  const HOME_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7"/><path d="M5 10v9a1 1 0 001 1h12a1 1 0 001-1v-9"/><path d="M10 20v-5h4v5"/></svg>`;

  viewEl.innerHTML = `
    <div class="lif-page-head">
      <div class="lif-page-ic">${HOME_ICON}</div>
      <div>
        <div class="lif-page-tit">首页总览</div>
        <div class="lif-page-desc">${homeDesc}</div>
      </div>
    </div>
    <div class="section-divider"><span class="section-tag">工作</span></div>
    <div class="card">
      <div class="card-head"><h2>工作总览</h2><div style="display:flex;gap:8px"><button class="btn btn-sm" id="editCustomBtn">${editMode ? '完成' : '编辑'}</button><button class="btn btn-sm" id="addCustomBtn">＋ 添加自定义</button></div></div>
      <div class="grid grid-4">${statsHtml}</div>
    </div>

    <div class="card sch-view">
      <div class="card-head"><h2>今日计划</h2><a class="link" href="#/plan">去日程计划</a></div>
      <div id="home-today-plan"></div>
    </div>

    <div class="card">
      <div class="card-head"><h2>快速备忘</h2></div>
      <input id="noteInput" class="input" placeholder="想到什么记一下…" maxlength="500">
      <div id="noteList" style="margin-top:10px"></div>
    </div>

    <div class="card">
      <div class="card-head"><h2>最近更新</h2></div>
      ${recentHtml}
    </div>

    <div class="section-divider"><span class="section-tag">生活</span></div>
    <div class="grid grid-2" style="margin-bottom:18px">
      ${lifeCard}
      ${fitCard}
      ${tripCard}
      ${rewardCard}
    </div>`;

  // 今日计划模块渲染（复用日程计划的同一套渲染逻辑）
  const todayPlanEl = document.getElementById('home-today-plan');
  if (todayPlanEl) renderTodayModule(todayPlanEl);

  viewEl.querySelectorAll('.stat-card[data-goto]').forEach((c) => {
    c.addEventListener('click', () => { location.hash = '#/' + c.dataset.goto; });
  });
  viewEl.querySelectorAll('[data-ccadd], #addCustomBtn').forEach((b) => b.addEventListener('click', () => openCustomCardModal(null)));
  // 编辑态：切换开关 + 删除自定义卡
  const editBtn = viewEl.querySelector('#editCustomBtn');
  if (editBtn) editBtn.addEventListener('click', () => { editMode = !editMode; render(viewEl); });
  viewEl.querySelectorAll('[data-ccdel]').forEach((b) => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!await confirmDialog({ message: '删除该自定义卡片？' })) return;
    await api(`/api/custom-cards/${b.dataset.ccdel}`, { method: 'DELETE' });
    toast('已删除'); editMode = false; reload();
  }));
  viewEl.querySelectorAll('[data-ccedit]').forEach((b) => b.addEventListener('click', () => {
    const c = (h.customCards || []).find((x) => x.id === Number(b.dataset.ccedit));
    if (c) openCustomCardModal(c);
  }));

  // 备忘
  const noteList = viewEl.querySelector('#noteList');
  let editingNoteId = null;
  const renderNotes = () => {
    const PENCIL = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z"/></svg>`;
    const TRASH = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>`;
    const CHECK = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12l5 5L20 7"/></svg>`;
    const X = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18"/></svg>`;
    noteList.innerHTML = (state.homeNotes || []).map((n) => {
      const isEditing = editingNoteId === n.id;
      if (isEditing) {
        return `<div class="lif-row" style="flex-wrap:wrap">
          <input class="input lif-note-edit" data-noteinput="${n.id}" value="${esc(n.content)}" maxlength="500" style="flex:1;min-width:0">
          <div class="lif-r-ops" style="opacity:1">
            <button class="icon-btn" data-savenote="${n.id}" title="保存" style="color:var(--green)">${CHECK}</button>
            <button class="icon-btn" data-cancelnote="${n.id}" title="取消">${X}</button>
          </div>
        </div>`;
      }
      return `<div class="lif-row">
        <div class="lif-r-main">
          <div class="lif-r-title" style="font-size:13px;font-weight:600">${esc(n.content)}</div>
          <div class="lif-r-meta">${esc(String(n.created_at).slice(5, 16))}</div>
        </div>
        <div class="lif-r-ops">
          <button class="icon-btn" data-editnote="${n.id}" title="编辑">${PENCIL}</button>
          <button class="icon-btn icon-del" data-delnote="${n.id}" title="删除">${TRASH}</button>
        </div>
      </div>`;
    }).join('') || `<div class="lif-empty"><b>暂无备忘</b>输入内容回车添加</div>`;

    noteList.querySelectorAll('[data-editnote]').forEach((b) => b.addEventListener('click', () => {
      editingNoteId = Number(b.dataset.editnote); renderNotes();
      const inp = noteList.querySelector(`[data-noteinput="${editingNoteId}"]`);
      if (inp) { inp.focus(); inp.select(); }
    }));

    noteList.querySelectorAll('[data-savenote]').forEach((b) => b.addEventListener('click', async () => {
      const id = Number(b.dataset.savenote);
      const inp = noteList.querySelector(`[data-noteinput="${id}"]`);
      const c = (inp.value || '').trim();
      if (!c) { toast('内容不能为空'); return; }
      await api(`/api/notes/${id}`, { method: 'PUT', body: { content: c } });
      editingNoteId = null;
      await loadNotes(); renderNotes();
    }));

    noteList.querySelectorAll('[data-cancelnote]').forEach((b) => b.addEventListener('click', () => {
      editingNoteId = null; renderNotes();
    }));

    noteList.querySelectorAll('.lif-note-edit').forEach((inp) => {
      inp.addEventListener('keydown', async (e) => {
        if (e.key === 'Enter') { e.preventDefault(); noteList.querySelector(`[data-savenote="${inp.dataset.noteinput}"]`)?.click(); }
        if (e.key === 'Escape') { editingNoteId = null; renderNotes(); }
      });
    });

    noteList.querySelectorAll('[data-delnote]').forEach((b) => b.addEventListener('click', async () => {
      await api(`/api/notes/${b.dataset.delnote}`, { method: 'DELETE' });
      await loadNotes(); renderNotes();
    }));
  };
  const loadNotes = async () => { state.homeNotes = (await api('/api/notes')).items; };
  loadNotes().then(renderNotes);
  viewEl.querySelector('#noteInput').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    const v = e.target.value.trim();
    if (!v) return;
    await api('/api/notes', { method: 'POST', body: { content: v } });
    e.target.value = '';
    await loadNotes(); renderNotes(); toast('已记录');
  });
}
