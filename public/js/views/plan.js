'use strict';

// 今日计划（FR-PLAN-*）
// 日期切换：日历直接选（不再只有昨天/明天）；下方分「未来日程」与「往期日程」

import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { addDays, today as _today, weekday, md } from '../util/date.js';
import { toast } from '../components/toast.js';
import { toPicker } from '../components/datepicker.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

export async function load() {
  state.today = _today();
  if (!state.planDate) state.planDate = state.today;
  const isToday = state.planDate === state.today;

  const [main, future, past] = await Promise.all([
    // 今天用聚合模式（含顺延过来的逾期项）；其它日期按精确日期取（含已完成，便于回看）
    api(isToday ? '/api/todos?mode=today' : `/api/todos?mode=date&date=${state.planDate}`),
    api('/api/todos?mode=future'),
    api('/api/todos?mode=past'),
  ]);
  state.todos.current = main.items;
  state.todos.future = future.items;
  state.todos.past = past.items;
}

async function reload() { await load(); refresh(); }

function itemHtml(t) {
  const sub = t.project_name ? `<div class="sub">${esc(t.project_name)}</div>` : '';
  const defer = t.deferred_days > 0 ? `<span class="badge gray">顺延 ${t.deferred_days} 天</span>` : '';
  return `<div class="todo-item" data-id="${t.id}">
    <input type="checkbox" data-done>
    <div class="todo-title"><div class="t">${esc(t.title)}</div>${sub}</div>
    ${defer}
    <button class="icon-btn" data-postpone title="顺延到明天"></button>
    <button class="icon-btn" data-del title="删除"></button>
  </div>`;
}

const SVG_CLOCK = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 5v14M5 12h14M17 9l3 3-3 3M7 9l-3 3 3 3"/></svg>`;
const SVG_TRASH = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>`;

export function render(viewEl) {
  const isToday = state.planDate === state.today;
  const items = state.todos.current || [];
  const future = state.todos.future || [];
  const past = state.todos.past || [];

  viewEl.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h2>今日计划</h2>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <input type="text" id="datePicker" class="input datepicker" readonly style="width:auto;min-height:36px" value="${state.planDate}">
          <span id="dateLabel" style="color:var(--text-2);font-size:13px">${isToday ? '今天' : `${md(state.planDate)} · ${weekday(state.planDate)}`}</span>
          ${isToday ? '' : '<button class="btn btn-sm" id="backToday">回到今天</button>'}
        </div>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:10px">
        <input id="todoInput" class="input" placeholder="加一件事…">
        <button class="btn btn-primary" id="todoAdd">添加</button>
      </div>
      <div id="todoList"></div>
      <div style="margin-top:12px;display:flex;gap:8px">
        <button class="btn" id="postponeAll">一键顺延全部到明天</button>
        <a class="btn" href="#/projects" style="text-decoration:none">从项目节点拉入</a>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h2>未来日程</h2><span style="color:var(--text-3);font-size:12px">${future.length} 项</span></div>
      <div id="futureList"></div>
    </div>

    <div class="card">
      <div class="card-head"><h2>往期日程</h2><span style="color:var(--text-3);font-size:12px">${past.length} 项</span></div>
      <div id="pastList"></div>
    </div>`;

  // ---------- 选中日期的事项 ----------
  const todoList = viewEl.querySelector('#todoList');
  todoList.innerHTML = items.length
    ? items.map(itemHtml).join('')
    : `<div class="empty">${isToday ? '今天没有待处理事项' : '该日期没有事项'}</div>`;
  todoList.querySelectorAll('[data-done]').forEach((cb) => cb.addEventListener('change', async () => {
    await api(`/api/todos/${cb.closest('.todo-item').dataset.id}`, { method: 'PATCH', body: { done: cb.checked } });
    reload();
  }));
  todoList.querySelectorAll('[data-postpone]').forEach((b) => {
    b.innerHTML = SVG_CLOCK;
    b.addEventListener('click', async () => {
      await api(`/api/todos/${b.closest('.todo-item').dataset.id}/postpone`, { method: 'POST' });
      reload();
    });
  });
  todoList.querySelectorAll('[data-del]').forEach((b) => {
    b.innerHTML = SVG_TRASH;
    b.addEventListener('click', async () => {
      await api(`/api/todos/${b.closest('.todo-item').dataset.id}`, { method: 'DELETE' });
      reload();
    });
  });

  // ---------- 未来日程 ----------
  const futureList = viewEl.querySelector('#futureList');
  futureList.innerHTML = future.length
    ? future.map((t) => `<div class="todo-item" data-id="${t.id}">
        <input type="checkbox" data-fdone ${t.done ? 'checked' : ''}>
        <span class="todo-title ${t.done ? 'strikethrough' : ''}"><span class="t">${esc(t.title)}</span>
          <span class="sub" style="margin-left:8px">${esc(t.plan_date)} · ${weekday(t.plan_date)}</span></span>
        ${t.done ? '<span class="badge green">已完成</span>' : ''}
        <button class="btn btn-sm" data-bring="${t.id}">移到今天</button>
        <button class="icon-btn" data-fdel title="删除"></button>
      </div>`).join('')
    : `<div class="empty">暂无未来安排</div>`;
  futureList.querySelectorAll('[data-bring]').forEach((b) => b.addEventListener('click', async () => {
    await api(`/api/todos/${b.dataset.bring}`, { method: 'PATCH', body: { plan_date: state.today } });
    reload();
  }));
  // 取消勾选即可恢复（误勾选的补救入口）
  futureList.querySelectorAll('[data-fdone]').forEach((cb) => cb.addEventListener('change', async () => {
    await api(`/api/todos/${cb.closest('.todo-item').dataset.id}`, { method: 'PATCH', body: { done: cb.checked } });
    toast(cb.checked ? '已标记完成' : '已恢复');
    reload();
  }));
  futureList.querySelectorAll('[data-fdel]').forEach((b) => {
    b.innerHTML = SVG_TRASH;
    b.addEventListener('click', async () => {
      await api(`/api/todos/${b.closest('.todo-item').dataset.id}`, { method: 'DELETE' });
      reload();
    });
  });

  // ---------- 往期日程（按年份 chip 切换 + 月份分组，避免越堆越高） ----------
  const pastList = viewEl.querySelector('#pastList');
  const rowHtml = (t) => `
    <div class="todo-item" data-id="${t.id}">
      <span class="todo-title ${t.done ? 'strikethrough' : ''}">
        <span class="t">${esc(t.title)}</span>
        ${t.project_name ? `<span class="sub">${esc(t.project_name)}</span>` : ''}
      </span>
      ${t.done ? '<span class="badge green">已完成</span>' : '<span class="badge orange">未完成</span>'}
      <button class="btn btn-sm" data-bring="${t.id}">移回今天</button>
    </div>`;
  if (!past.length) {
    pastList.innerHTML = `<div class="empty">暂无往期记录</div>`;
  } else {
    const byYear = {};
    past.forEach((t) => { const y = t.plan_date.slice(0, 4); (byYear[y] = byYear[y] || []).push(t); });
    const years = Object.keys(byYear).sort((a, b) => +b - +a);
    let activeYear = state.histYearPlan && byYear[state.histYearPlan] ? state.histYearPlan : years[0];
    const renderPast = () => {
      state.histYearPlan = activeYear;
      const recs = byYear[activeYear] || [];
      const byM = {};
      recs.forEach((t) => { const ym = t.plan_date.slice(0, 7); (byM[ym] = byM[ym] || []).push(t); });
      const months = Object.keys(byM).sort((a, b) => b.localeCompare(a));
      pastList.innerHTML = `
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">
          ${years.map((y) => `<button type="button" class="yr-chip ${y === activeYear ? 'on' : ''}" data-yr="${y}">${y}</button>`).join('')}
        </div>
        ${months.map((ym) => `<div class="hist-month"><div class="hm-title">${ym}</div>${byM[ym].map(rowHtml).join('')}</div>`).join('')}`;
      pastList.querySelectorAll('.yr-chip').forEach((chip) => chip.addEventListener('click', () => { activeYear = chip.dataset.yr; renderPast(); }));
      pastList.querySelectorAll('[data-bring]').forEach((b) => b.addEventListener('click', async () => {
        // 移回今天时一并恢复为未完成，否则完成事项移回今天仍留在往期、看起来"没反应"
        await api(`/api/todos/${b.dataset.bring}`, { method: 'PATCH', body: { plan_date: state.today, done: false } });
        reload();
      }));
    };
    renderPast();
  }

  // ---------- 日历切换 ----------
  toPicker(viewEl.querySelector('#datePicker'));
  viewEl.querySelector('#datePicker').addEventListener('change', (e) => {
    state.planDate = e.target.value || state.today;
    reload();
  });
  const backToday = viewEl.querySelector('#backToday');
  if (backToday) backToday.addEventListener('click', () => { state.planDate = state.today; reload(); });

  // ---------- 新增事项 ----------
  const add = async () => {
    const inp = viewEl.querySelector('#todoInput');
    const v = inp.value.trim();
    if (!v) return;
    await api('/api/todos', { method: 'POST', body: { title: v, plan_date: state.planDate } });
    inp.value = '';
    await reload();
  };
  viewEl.querySelector('#todoAdd').addEventListener('click', add);
  viewEl.querySelector('#todoInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });

  viewEl.querySelector('#postponeAll').addEventListener('click', async () => {
    const r = await api('/api/todos/postpone-all', { method: 'POST' });
    toast(`已顺延 ${r.moved} 项到明天`);
    reload();
  });
}
