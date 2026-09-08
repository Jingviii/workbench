'use strict';

// 首页总览（FR-HOME-*）

import { api } from '../api.js';
import { state } from '../state.js';
import { esc, dash } from '../util/dom.js';
import { fmtWan, fmtY } from '../util/money.js';
import { weekday, md, today } from '../util/date.js';
import { toast, err } from '../components/toast.js';
import { openModal, confirmDialog } from '../components/modal.js';

const refresh = () => window.__zj && window.__zj.refreshAll();
const reload = async () => { await load(); refresh(); };

const P2 = (n) => String(n).padStart(2, '0');

export async function load() {
  const ym = state.calMonth || today().slice(0, 7);
  const [home, fit, leisure, cal] = await Promise.all([
    api('/api/home/summary'),
    api('/api/fitness/overview'),
    api('/api/leisure/overview'),
    api(`/api/todos?mode=calendar&month=${ym}`),
  ]);
  state.home = home;
  state.fitnessOverview = fit;
  state.leisureOverview = leisure;
  state.calItems = cal.items || [];
}

function groupTitle(g) {
  return { overdue: '已超期', duetoday: '今天到期', manual: '手动事项', deferred: '已顺延', done: '已完成' }[g] || g;
}

function renderTodoItem(t) {
  const isStage = t.source_type === 'stage';
  const isDone = !!t.done;
  let badge = '';
  if (isStage && t.due_date && !isDone) {
    const diff = Math.round((new Date(t.due_date) - new Date(state.today)) / 86400000);
    if (diff < 0) badge = `<span class="badge red">超期 ${-diff} 天</span>`;
    else if (diff === 0) badge = `<span class="badge orange">今天到期</span>`;
  }
  if (t.deferred_days > 0) badge = `<span class="badge gray">已顺延 ${t.deferred_days} 天</span>`;
  if (isDone) badge = `<span class="badge green">已完成</span>`;
  const proj = t.project_name ? `<div class="sub">${esc(t.project_name)}</div>` : '';
  return `<div class="todo-item ${isDone ? 'is-done' : ''}" data-id="${t.id}">
    <input type="checkbox" data-done ${isDone ? 'checked' : ''}>
    <div class="todo-title"><div class="t">${esc(t.title)}</div>${proj}</div>
    ${badge}
  </div>`;
}

async function toggleTodo(el) {
  const id = Number(el.closest('.todo-item').dataset.id);
  await api(`/api/todos/${id}`, { method: 'PATCH', body: { done: el.checked } });
  reload();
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

// ---------- 首页日程日历 ----------
function goPlanOn(date) {
  state.planDate = date;          // 今日计划按此日期展示
  location.hash = '#/plan';
}

/** 点红点：弹出当天安排列表，点条目跳到今日计划对应日期 */
function openCalDay(date) {
  const items = (state.calItems || []).filter((i) => i.plan_date === date);
  const listHtml = items.map((i) => `
    <div class="cal-row" data-date="${date}" style="display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid var(--border-hair);cursor:pointer">
      <span class="hcal-item-dot"></span>
      <span style="flex:1">${esc(i.title)}${i.project_name ? `<span style="color:var(--text-3);font-size:12px;margin-left:6px">${esc(i.project_name)}</span>` : ''}</span>
      <span style="color:var(--primary);font-size:12px">去今日计划 ›</span>
    </div>`).join('');
  openModal({
    title: `${date} ${weekday(date)} · 共 ${items.length} 项安排`,
    body: listHtml,
    onMount: (bodyEl, close) => {
      bodyEl.querySelectorAll('.cal-row').forEach((r) => {
        r.addEventListener('click', () => { close(); goPlanOn(r.dataset.date); });
      });
    },
    footer: [{ text: '关闭', class: 'btn-primary' }],
  });
}

/** 组装月历 HTML：仅当月日期；今日背景框、有安排右上红点 */
function buildHomeCal() {
  const ym = state.calMonth || today().slice(0, 7);
  const [y, m] = ym.split('-').map(Number);
  const t = today();
  const byDate = {};
  (state.calItems || []).forEach((i) => { byDate[i.plan_date] = (byDate[i.plan_date] || 0) + 1; });
  const first = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  let cells = '';
  for (let i = 0; i < first; i++) cells += '<div class="hcal-cell hcal-empty"></div>';
  for (let d = 1; d <= days; d++) {
    const date = `${y}-${P2(m)}-${P2(d)}`;
    const isToday = date === t;
    const cnt = byDate[date] || 0;
    const dot = cnt ? `<button type="button" class="hcal-dot" data-calday="${date}" data-count="${cnt}" title="${cnt} 项安排">${cnt > 99 ? '99+' : cnt}</button>` : '';
    cells += `<div class="hcal-cell ${isToday ? 'is-today' : ''}">
      ${isToday ? `<button type="button" class="hcal-num hcal-num-link" data-goplan="${date}" title="跳到今日计划">${d}</button>`
                : `<span class="hcal-num">${d}</span>`}
      ${dot}
    </div>`;
  }
  return { title: `${y}年${m}月`, cells };
}

/** 翻月/翻年：切换日历显示的月份，回到当前月则清空 state.calMonth */
function shiftCalMonth(dir) {
  const t = today();
  const cur = state.calMonth || t.slice(0, 7);
  const [y, m] = cur.split('-').map(Number);
  const d0 = new Date(y, m - 1 + dir, 1);
  const next = `${d0.getFullYear()}-${P2(d0.getMonth() + 1)}`;
  state.calMonth = next === t.slice(0, 7) ? '' : next;
  reload();
}

/** 直接跳到某年某月 */
function setCalYm(y, m) {
  const t = today();
  const next = `${y}-${P2(m)}`;
  state.calMonth = next === t.slice(0, 7) ? '' : next;
  reload();
}

/** 点标题弹出年月选择 */
function openCalPicker() {
  const t = today();
  const cur = state.calMonth || t.slice(0, 7);
  const [cy, cm] = cur.split('-').map(Number);
  const yearNow = Number(t.slice(0, 4));
  const years = [];
  for (let i = -5; i <= 5; i++) years.push(yearNow + i);
  const months = Array.from({ length: 12 }, (_, i) => i + 1);
  openModal({
    title: '选择年月',
    body: `
      <div style="font-size:12px;color:var(--text-3);margin-bottom:6px">年份</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">${years.map((y) => `<button type="button" class="btn btn-sm ${y === cy ? 'btn-primary' : ''}" data-cal-y="${y}">${y}</button>`).join('')}</div>
      <div style="font-size:12px;color:var(--text-3);margin:14px 0 6px">月份</div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px">${months.map((m) => `<button type="button" class="btn btn-sm ${m === cm ? 'btn-primary' : ''}" data-cal-m="${m}">${m}月</button>`).join('')}</div>`,
    onMount: (bodyEl, close) => {
      bodyEl.querySelectorAll('[data-cal-y]').forEach((b) => b.addEventListener('click', () => { setCalYm(Number(b.dataset.calY), cm); close(); }));
      bodyEl.querySelectorAll('[data-cal-m]').forEach((b) => b.addEventListener('click', () => { setCalYm(cy, Number(b.dataset.calM)); close(); }));
    },
    footer: [{ text: '关闭', class: '' }],
  });
}

export function render(viewEl) {
  const h = state.home;
  const s = h.stats;

  let groupsHtml = '';
  for (const g of ['overdue', 'duetoday', 'manual', 'deferred', 'done']) {
    const items = h.groups[g] || [];
    if (!items.length) continue;
    groupsHtml += `<div style="font-size:12px;color:var(--text-3);margin:10px 0 4px">${groupTitle(g)}</div>` +
      items.map(renderTodoItem).join('');
  }
  if (!groupsHtml) groupsHtml = `<div class="empty">今天没有待处理事项</div>`;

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
  const lifeColorBadge = { red: 'badge red', orange: 'badge orange', green: 'badge green', purple: 'badge gray', blue: 'badge gray', gray: 'badge gray' };
  const REP_LABEL = { daily: '每日', weekday: '工作日', weekend: '周末', weekly: '每周', monthly: '每月', yearly: '每年' };
  const lifeHtml = (h.lifeUpcoming || []).map((e) => {
    const leftText = e.days_left === 0 ? '今天' : `还有 ${e.days_left} 天`;
    const leftCls = e.days_left === 0 ? 'badge red' : (e.days_left <= 3 ? 'badge orange' : 'badge gray');
    const typeLabel = REP_LABEL[e.repeat_mode] || '倒计时';
    const isRepeat = e.repeat_mode && e.repeat_mode !== 'none';
    return `<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border-hair)">
      <span class="badge gray">${typeLabel}</span>
      <span class="${lifeColorBadge[e.color || 'gray']}">${esc(e.category)}</span>
      <span style="flex:1;font-weight:600">${esc(e.title)}</span>
      <span style="color:var(--text-3);font-size:12px">${isRepeat ? '下次 ' : ''}${esc(e.next_date.slice(5))}</span>
      <span class="${leftCls}">${leftText}</span>
    </div>`;
  }).join('') || `<div class="empty" style="padding:12px">暂无即将到来的事件</div>`;

  // —— 生活区数据 ——
  const fit = state.fitnessOverview || {};
  const leisureOv = state.leisureOverview || { next_trips: [], active_rewards: [] };
  const doneCount = fit.done_count || 0, totalCount = fit.plans_total || 0, weekDone = fit.week_done || 0;
  const undoneNames = (fit.today_todo || []).map((p) => p.name);
  const actRewards = leisureOv.active_rewards || [];
  const nextTrip = (leisureOv.next_trips || [])[0];

  const fitCard = `
    <div class="card" style="margin:0">
      <div class="card-head"><h2>健身打卡</h2><a class="link" href="#/fitness">去健身</a></div>
      ${totalCount
        ? `<div style="display:flex;align-items:baseline;gap:8px;margin-bottom:4px"><span style="font-size:30px;font-weight:700">${doneCount}<span style="font-size:14px;color:var(--text-3)">/${totalCount}</span></span><span style="color:var(--text-3);font-size:12px">今日已打卡</span></div>
           <div style="font-size:12px;color:var(--text-2)">${undoneNames.length ? `未完成：${esc(undoneNames.join('、'))}` : '全部完成，棒！'}<span style="color:var(--text-3);margin-left:6px">本周打卡 ${weekDone} 天</span></div>`
        : `<div class="empty" style="padding:14px">暂无健身计划</div>`}
    </div>`;

  const tripCard = `
    <div class="card" style="margin:0">
      <div class="card-head"><h2>出游计划</h2><a class="link" href="#/leisure">去休闲</a></div>
      ${nextTrip
        ? `<div style="font-weight:600">${esc(nextTrip.title)}</div>
           <div style="margin-top:6px"><span class="badge blue">${md(nextTrip.plan_date)} · ${nextTrip.days === 0 ? '就是今天' : `还有 ${nextTrip.days} 天`}</span></div>`
        : `<div class="empty" style="padding:14px">暂无出游安排</div>`}
    </div>`;

  const rewardCard = `
    <div class="card" style="margin:0">
      <div class="card-head"><h2>奖励计划</h2><a class="link" href="#/leisure">去休闲</a></div>
      ${actRewards.length
        ? actRewards.slice(0, 2).map((r) => `<div style="display:flex;gap:6px;align-items:center;padding:6px 0;border-bottom:1px solid var(--border-hair)"><span style="flex:1;min-width:0">${esc(r.condition_txt)}</span><span class="badge orange">${esc(r.reward)}</span></div>`).join('')
        : `<div class="empty" style="padding:14px">暂无进行中的奖励</div>`}
    </div>`;

  const lifeCard = `
    <div class="card" style="margin:0">
      <div class="card-head"><h2>即将到来</h2><a class="link" href="#/super-calendar">超级日历</a></div>
      ${lifeHtml}
    </div>`;

  // 工作区在上，生活区在下
  // 今天要处理 + 右侧日程日历（等高二栏；日历行高不足时同步加高左侧卡片）
  const cal = buildHomeCal();
  const calHtml = `
    <div class="hcal-dow">${['日', '一', '二', '三', '四', '五', '六'].map((w) => `<span>${w}</span>`).join('')}</div>
    <div class="hcal-grid">${cal.cells}</div>`;

  viewEl.innerHTML = `
    <div class="section-divider"><span class="section-tag">工作</span></div>
    <div class="card">
      <div class="card-head"><h2>工作总览</h2><div style="display:flex;gap:8px"><button class="btn btn-sm" id="editCustomBtn">${editMode ? '完成' : '编辑'}</button><button class="btn btn-sm" id="addCustomBtn">＋ 添加自定义</button></div></div>
      <div class="grid grid-4">${statsHtml}</div>
    </div>

    <div class="grid grid-2 home-todos-cal">
      <div class="card">
        <div class="card-head"><h2>今天要处理</h2><a class="link" href="#/plan">去今日计划</a></div>
        ${groupsHtml}
      </div>
      <div class="card">
        <div class="card-head"><h2>日程日历</h2>
          <div class="cal-navbar">
            <button class="btn btn-sm cal-nav" id="calPrev" title="上一月" aria-label="上一月"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg></button>
            <button class="cal-ym" id="calTitle" title="点击选择年月">${cal.title}</button>
            <button class="btn btn-sm cal-nav" id="calNext" title="下一月" aria-label="下一月"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg></button>
          </div>
        </div>
        ${calHtml}
        <div style="font-size:12px;color:var(--text-3);margin-top:8px">红点 = 有安排，点击查看；点「今天」数字直接去今日计划</div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h2>最近更新</h2></div>
      ${recentHtml}
    </div>

    <div class="section-divider"><span class="section-tag">生活</span></div>
    <div class="card">
      <div class="card-head"><h2>快速备忘</h2></div>
      <input id="noteInput" class="input" placeholder="想到什么记一下…" maxlength="500">
      <div id="noteList" style="margin-top:10px"></div>
    </div>
    <div class="grid grid-2" style="margin-bottom:18px">
      ${lifeCard}
      ${fitCard}
      ${tripCard}
      ${rewardCard}
    </div>`;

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

  viewEl.querySelectorAll('[data-done]').forEach((cb) => {
    cb.addEventListener('change', () => toggleTodo(cb).catch((e) => err(e.message)));
  });

  // 日程日历：翻月 + 点标题选年月 + 红点查看当天安排 + 今日数字跳今日计划
  const calPrev = viewEl.querySelector('#calPrev');
  const calNext = viewEl.querySelector('#calNext');
  const calTitle = viewEl.querySelector('#calTitle');
  if (calPrev) calPrev.addEventListener('click', () => shiftCalMonth(-1));
  if (calNext) calNext.addEventListener('click', () => shiftCalMonth(1));
  if (calTitle) calTitle.addEventListener('click', () => openCalPicker());
  viewEl.querySelectorAll('[data-calday]').forEach((b) => b.addEventListener('click', () => openCalDay(b.dataset.calday)));
  viewEl.querySelectorAll('[data-goplan]').forEach((b) => b.addEventListener('click', () => goPlanOn(b.dataset.goplan)));

  // 备忘
  const noteList = viewEl.querySelector('#noteList');
  const renderNotes = () => {
    noteList.innerHTML = (state.homeNotes || []).map((n) =>
      `<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;border-bottom:1px solid var(--border)">
        <span>${esc(n.content)}<span style="color:var(--text-3);font-size:12px;margin-left:8px">${esc(String(n.created_at).slice(5, 16))}</span></span>
        <button class="icon-btn" data-delnote="${n.id}" title="删除"></button>
      </div>`).join('') || `<div class="empty" style="padding:8px">暂无备忘</div>`;
    noteList.querySelectorAll('[data-delnote]').forEach((b) => {
      b.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>`;
      b.addEventListener('click', async () => {
        await api(`/api/notes/${b.dataset.delnote}`, { method: 'DELETE' });
        await loadNotes(); renderNotes();
      });
    });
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
