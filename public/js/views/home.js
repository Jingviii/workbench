'use strict';

// 首页总览（FR-HOME-*）

import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { fmtWan } from '../util/money.js';
import { md, addDays, today as todayStr, weekday } from '../util/date.js';
import { toast, err } from '../components/toast.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { renderTodayModule, loadFlowRules, timeRangeHtml } from './plan.js';
import { icon } from '../icons.js';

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
  const FIELD_LABELS = { project_type: '项目类型', status: '项目状态', source: '项目来源', region: '项目区域', stage: '进度阶段' };
  const STAGE_NODES = ['接收', '进行中', '初稿', '调整稿', '完成'];
  const opts = Object.entries(FIELD_LABELS)
    .map(([v, l]) => `<option value="${v}"${isEdit && card.field === v ? ' selected' : ''}>${l}</option>`).join('');
  const footer = [
    { text: '取消', class: '' },
  ];
  if (isEdit) footer.push({ text: '删除', class: 'btn-danger', onClick: async (close) => {
    const ok = await confirmDialog({ title: '确认删除？', message: '将删除这张数据卡片，删除后不可恢复。', okText: '删除' });
    if (!ok) return;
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
      <div style="font-size:13.5px;color:var(--text-3)">卡片数字 = 该字段等于「匹配值」（且未坏账）的项目个数。选「进度阶段」时填阶段名（如：报告），统计当前停留在该阶段的项目数。</div>`,
    footer,
  });
}

let editMode = false;   // 工作区自定义卡片「编辑」态：显示删除 ✕

export function render(viewEl) {
  const h = state.home;
  const s = h.stats;

  // 数字滚动（DawnUI「滚轮计数器」思路）：首次渲染时从 0 滚到目标值
  const numSpan = (val, txt, unit = '') => `<span class="num-val" data-val="${val}"${unit ? ` data-unit="${unit}"` : ''}>${txt}</span>`;
  const riskOverdue = s.alert_overdue || 0;
  const riskDue = s.alert_due7 || 0;
  const riskMissing = s.missing_docs || 0;
  const riskKinds = (riskOverdue > 0 ? 1 : 0) + (riskDue > 0 ? 1 : 0) + (riskMissing > 0 ? 1 : 0);
  const hasRisk = riskKinds > 0;
  const riskItem = (n, label, goto, alert) => `
    <div class="risk-item${alert ? ' is-alert' : ''}" data-goto="${goto}" role="button" tabindex="0" title="点击查看${label}项目">
      <div class="risk-num">${n}</div><div class="risk-lab">${label}</div>
    </div>`;
  const statsHtml = `
    <div class="ov-top">
      <div class="stat-card stat-primary" data-goto="projects?status=进行中" role="button" tabindex="0" title="点击查看进行中项目">
        <div class="stat-label">进行中项目</div>
        <div class="stat-num">${numSpan(s.in_progress, s.in_progress)}</div>
        <span class="stat-go">${icon('arrowRight', { size: 16, stroke: 1.8 })}</span>
      </div>
      <div class="stat-card stat-risk ${hasRisk ? 'has-risk' : 'is-calm'}">
        <div class="risk-head">
          <div class="stat-label">风险提示</div>
          <span class="risk-state">${hasRisk ? `${riskKinds} 项需关注` : '全部正常'}</span>
        </div>
        <div class="risk-items">
          ${riskItem(riskOverdue, '已超期', 'projects?alert=overdue', riskOverdue > 0)}
          ${riskItem(riskDue, '7 天内', 'projects?alert=7d', riskDue > 0)}
          ${riskItem(riskMissing, '缺资料', 'projects?missing=1', riskMissing > 0)}
        </div>
      </div>
    </div>
    <div class="ov-minis">
      <div class="stat-card stat-mini" data-goto="projects?status=待结算" role="button" tabindex="0">
        <div class="mini-num">${numSpan(s.pending_settle || 0, s.pending_settle || 0)}</div><div class="mini-lab">待结算项目</div>
      </div>
      <div class="stat-card stat-mini" data-goto="projects?status=暂停中" role="button" tabindex="0">
        <div class="mini-num">${numSpan(s.pending_pause || 0, s.pending_pause || 0)}</div><div class="mini-lab">暂停中项目</div>
      </div>
      <div class="stat-card stat-mini" data-goto="projects?toarchive=1" role="button" tabindex="0">
        <div class="mini-num">${numSpan(s.to_archive || 0, s.to_archive || 0)}</div><div class="mini-lab">待存档项目</div>
      </div>
      <div class="stat-card stat-mini" data-goto="fees?filter=unpaid" role="button" tabindex="0">
        <div class="mini-num">${numSpan(s.total_unpaid, fmtWan(s.total_unpaid), 'wan')}<span class="mini-unit">万</span></div><div class="mini-lab">未收合计</div>
      </div>
      ${(h.customCards || []).map((c) => `
      <div class="stat-card stat-mini" data-ccedit="${c.id}" title="编辑/删除" role="button" tabindex="0">
        ${editMode ? `<button class="cc-del" data-ccdel="${c.id}" title="删除该卡">−</button>` : ''}
        <div class="mini-num">${c.count}</div><div class="mini-lab">${esc(c.name)}</div>
      </div>`).join('')}
    </div>`;

  // 操作动作 key → 中文标签
  const ACTION_LABEL = {
    create: '新建项目', edit: '编辑项目', delete: '删除项目', restore: '还原项目',
    stage: '推进阶段', bad_debt: '标记坏账', unbad: '取消坏账',
    fee: '新增应收费用', payment: '登记收款', upload: '上传附件', correspondence: '新增往来记录',
    notes: '快捷备忘',
  };

  // 未来 5 天日程卡片（首页今日计划下方）
  const future5DaysHtml = (() => {
    const today = todayStr();
    const items = (state.todos && state.todos.items) || [];
    const days = [];
    for (let i = 1; i <= 5; i++) {
      const d = addDays(today, i);
      const list = items.filter((x) => x.plan_date === d)
        .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
      days.push({ date: d, items: list });
    }
    const total = days.reduce((s, d) => s + d.items.length, 0);
    if (!total) {
      return `<div class="card"><div class="card-head"><h2>未来 5 天日程</h2><a class="link" href="#/plan">去日程计划</a></div>
        <div class="empty" style="padding:18px 0">未来 5 天暂无日程安排</div></div>`;
    }
    const cardHtml = days.map((d) => {
      const isTomorrow = d.date === addDays(today, 1);
      const wd = weekday(d.date);
      const m = Number(d.date.slice(5, 7)), day = Number(d.date.slice(8, 10));
      const itemsHtml = d.items.length
        ? d.items.map((x) => `<div class="fitem" style="padding:4px 0"><span class="ft-time num" style="min-width:42px;display:inline-block">${timeRangeHtml(x)}</span><span class="ft-title">${esc(x.title)}</span></div>`).join('')
        : '<div class="fday-empty" style="color:var(--text-3);font-size:13.5px;padding:4px 0">无安排</div>';
      return `<div class="fday" style="flex:1;min-width:0">
        <div class="fday-head" style="text-align:center;padding:6px 0;border-bottom:1px solid var(--border-hair)">
          <span class="fday-week" style="font-size:12.5px;color:var(--text-3);display:block">${wd}</span>
          <span class="fday-date num" style="font-size:19.5px;font-weight:700;margin-top:2px">${m}/${day}</span>${isTomorrow ? '<span class="fday-flag" style="font-size:12px;color:var(--primary);margin-left:4px;vertical-align:2px">明天</span>' : ''}
        </div>
        <div class="fday-items" style="padding:6px 8px;font-size:14.5px">${itemsHtml}</div>
      </div>`;
    }).join('');
    return `<div class="card"><div class="card-head"><h2>未来 5 天日程</h2><a class="link" href="#/plan">去日程计划</a></div>
      <div style="display:flex;gap:0;border:1px solid var(--border);border-radius:var(--radius);overflow:hidden">${cardHtml}</div></div>`;
  })();

  const recentAll = (h.recent || []).slice(0, 10);
  const recentHtml = (() => {
    if (!recentAll.length) return `<div class="empty">暂无最近动态</div>`;
    const rowHtml = (r) => {
      // 优先用后端 detail（含具体阶段名等），没有则用动作标签
      const label = r.detail || ACTION_LABEL[r.action] || r.action || '';
      return `<div style="padding:6px 0;border-bottom:1px solid var(--border)">
        <a class="link" href="#/projects/${r.project_id}">${esc(r.project_name || '—')}</a>
        <span style="color:var(--text-3);font-size:13.5px;margin-left:8px">${esc(label)} · ${esc(String(r.created_at).slice(5, 16))}</span>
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
        <div class="lif-r-meta"><span class="lif-trip-tag" style="display:inline-flex;align-items:center;gap:4px;font-size:12.5px;font-weight:700;color:${cc};background:${cc}1A;border:1px solid ${cc}33;border-radius:20px;padding:1px 7px">${esc(e.category)}</span>${isRepeat ? '下次 ' : ''}${esc(e.next_date.slice(5))}</div>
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
        ? `<div style="display:flex;align-items:baseline;gap:8px;margin-bottom:8px;padding:0 4px"><span style="font-size:30px;font-weight:800;color:var(--green)">${doneCount}<span style="font-size:15.5px;color:var(--text-3)">/${totalCount}</span></span><span style="color:var(--text-3);font-size:13.5px">今日已打卡</span><span style="margin-left:auto;color:var(--text-3);font-size:13.5px">本周 ${weekDone} 天</span></div>
           ${doneNames.length ? `<div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px">${doneNames.map((n) => `<span style="display:inline-flex;align-items:center;gap:3px;background:var(--green);color:#fff;font-size:12.5px;font-weight:700;border-radius:12px;padding:2px 9px">✓ ${esc(n)}</span>`).join('')}</div>` : ''}
           ${undoneNames.length ? `<div style="font-size:13.5px;color:var(--text-2)">未完成：${esc(undoneNames.join('、'))}</div>` : '<div style="font-size:13.5px;color:var(--green);font-weight:700">全部完成，棒！</div>'}`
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
                <div class="lif-r-title" style="font-size:14px"><span style="font-weight:700">${esc(r.condition_txt)}</span><span style="color:var(--text-3)">→</span><span class="badge">${esc(r.reward)}</span></div>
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

  // 首屏问候（参考 DawnUI Workspace 的大字号问候区）
  const now = new Date();
  const hr = now.getHours();
  const greet = hr < 5 ? '夜深了' : hr < 9 ? '早上好' : hr < 12 ? '上午好' : hr < 14 ? '中午好' : hr < 18 ? '下午好' : '晚上好';
  const weekZh = '日一二三四五六'[now.getDay()];
  const todayStr2 = todayStr();
  const todayOpen = ((state.todos && state.todos.items) || []).filter((x) => x.plan_date === todayStr2 && !x.done).length;
  const overdueN = s.alert_overdue || 0;
  const due7N = s.alert_due7 || 0;
  const missingN = s.missing_docs || 0;
  const riskBits2 = [];
  if (overdueN > 0) riskBits2.push(`${overdueN} 个已超期`);
  if (due7N > 0) riskBits2.push(`${due7N} 个 7 天内到期`);
  if (missingN > 0) riskBits2.push(`${missingN} 个缺资料`);
  const planPart = todayOpen > 0 ? `今天有 ${todayOpen} 项日程待办` : '今天没有日程安排';
  const heroSub = riskBits2.length
    ? `${planPart}，另有 ${riskBits2.join('、')}的项目，先去处理。`
    : `${planPart}，${s.in_progress} 个项目正在推进。`;

  // 工作区在上，生活区在下
  // 今日计划：直接复用日程计划的今日计划模块
  viewEl.innerHTML = `
    <div class="home-hero">
      <div class="hh-date">${now.getMonth() + 1} 月 ${now.getDate()} 日 · 周${weekZh}</div>
      <div class="hh-greet">${greet}</div>
      <div class="hh-sub">${heroSub}</div>
    </div>
    <div class="card">
      <div class="card-head"><h2>工作总览</h2><div class="ov-actions${editMode ? ' is-editing' : ''}"><button class="btn btn-sm" id="editCustomBtn">${editMode ? '完成' : '编辑'}</button><button class="btn btn-sm" id="addCustomBtn">＋ 添加自定义</button></div></div>
      <div class="ov-wrap">${statsHtml}</div>
    </div>

    <div class="card sch-view">
      <div class="card-head"><h2>今日计划</h2><a class="link" href="#/plan">去日程计划</a></div>
      <div id="home-today-plan"></div>
    </div>

    ${future5DaysHtml}

    <div class="card">
      <div class="card-head"><h2>快速备忘</h2></div>
      <input id="noteInput" class="input" placeholder="想到什么记一下…" maxlength="500">
      <div id="noteList" style="margin-top:10px"></div>
    </div>

    <div class="card">
      <div class="card-head"><h2>最近更新</h2></div>
      ${recentHtml}
    </div>

    <div class="grid grid-2" style="margin-bottom:18px">
      ${lifeCard}
      ${fitCard}
      ${tripCard}
      ${rewardCard}
    </div>`;

  // 今日计划模块渲染（复用日程计划的同一套渲染逻辑）
  const todayPlanEl = document.getElementById('home-today-plan');
  if (todayPlanEl) renderTodayModule(todayPlanEl);

  // 数字滚轮：从 0 滚到目标值（600ms，减少动效偏好下跳过）
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  viewEl.querySelectorAll('.stat-card .num-val').forEach((el) => {
    if (reduceMotion) return;
    const raw = Number(el.dataset.val);
    if (!Number.isFinite(raw)) return;
    const host = el.closest('.stat-num') || el.closest('.mini-num');
    const isWan = el.dataset.unit === 'wan' || (host && host.textContent.includes('万'));
    const target = isWan ? raw / 1000000 : raw;
    const decimals = isWan ? 2 : 0;
    const t0 = performance.now();
    const dur = 620;
    el.classList.add('rolling');
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);   // easeOutCubic
      const v = target * e;
      el.textContent = decimals ? v.toFixed(decimals) : String(Math.round(v));
      if (p < 1) requestAnimationFrame(step);
      else { el.textContent = decimals ? target.toFixed(decimals) : String(target); setTimeout(() => el.classList.remove('rolling'), 180); }
    };
    requestAnimationFrame(step);
  });

  viewEl.querySelectorAll('[data-goto]').forEach((c) => {
    c.addEventListener('click', () => { location.hash = '#/' + c.dataset.goto; });
    c.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); location.hash = '#/' + c.dataset.goto; }
    });
  });
  viewEl.querySelectorAll('[data-ccadd], #addCustomBtn').forEach((b) => b.addEventListener('click', () => openCustomCardModal(null)));
  // 编辑态：切换开关 + 删除自定义卡
  const editBtn = viewEl.querySelector('#editCustomBtn');
  if (editBtn) editBtn.addEventListener('click', () => { editMode = !editMode; render(viewEl); });
  viewEl.querySelectorAll('[data-ccdel]').forEach((b) => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!await confirmDialog({ title: '确认删除？', message: '将删除这张自定义卡片，删除后不可恢复。', okText: '删除' })) return;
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
    const PENCIL = icon('edit', { size: 15 });
    const TRASH = icon('trash', { size: 16 });
    const CHECK = icon('check', { size: 15, stroke: 2 });
    const X = icon('close', { size: 15, stroke: 2 });
    noteList.innerHTML = (state.homeNotes || []).map((n) => {
      const isEditing = editingNoteId === n.id;
      if (isEditing) {
        return `<div class="lif-row" style="flex-wrap:wrap">
          <input class="input lif-note-edit" data-noteinput="${n.id}" value="${esc(n.content)}" maxlength="500" style="flex:1;min-width:0">
          <div class="lif-r-ops" style="opacity:1">
            <button class="icon-btn icon-ok" data-savenote="${n.id}" title="保存">${CHECK}</button>
            <button class="icon-btn" data-cancelnote="${n.id}" title="取消">${X}</button>
          </div>
        </div>`;
      }
      return `<div class="lif-row">
        <div class="lif-r-main">
          <div class="lif-r-title" style="font-size:14.5px;font-weight:600">${esc(n.content)}</div>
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
