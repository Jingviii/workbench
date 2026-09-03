'use strict';

// 今日计划（FR-PLAN-*）

import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { addDays, today as _today } from '../util/date.js';
import { toast, err } from '../components/toast.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

export async function load() {
  state.today = _today();
  if (!state.planDate) state.planDate = state.today;
  const [todayList, futureList] = await Promise.all([
    api('/api/todos?mode=today'),
    api('/api/todos?mode=future'),
  ]);
  state.todos.today = todayList.items;
  state.todos.future = futureList.items;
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

export function render(viewEl) {
  const isToday = state.planDate === state.today;
  const items = isToday ? state.todos.today : [];
  const future = state.todos.future;

  viewEl.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h2>今日计划</h2>
        <div style="display:flex;gap:8px;align-items:center">
          <button class="btn btn-sm" data-navday="-1">昨天</button>
          <span data-daylabel style="font-weight:500">${isToday ? '今天' : state.planDate}</span>
          <button class="btn btn-sm" data-navday="1">明天</button>
          <button class="btn btn-sm" data-today>回到今天</button>
        </div>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:10px">
        <input id="todoInput" class="input" placeholder="加一件事…（可填未来日期：2026-09-10）">
        <button class="btn btn-primary" id="todoAdd">添加</button>
      </div>
      <div id="todoList"></div>
      <div style="margin-top:12px;display:flex;gap:8px">
        <button class="btn" id="postponeAll">一键顺延全部到明天</button>
        <a class="btn" href="#/projects" style="text-decoration:none">从项目节点拉入</a>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h2>未来日程</h2><span style="color:var(--text-3);font-size:12px">${future.length} 项待办</span></div>
      <div id="futureList"></div>
    </div>`;

  const todoList = viewEl.querySelector('#todoList');
  const futureList = viewEl.querySelector('#futureList');

  const renderList = () => {
    todoList.innerHTML = items.length ? items.map(itemHtml).join('') : `<div class="empty">今天没有待处理事项</div>`;
    futureList.innerHTML = future.length
      ? future.map((t) => `<div class="todo-item" data-id="${t.id}">
          <span class="todo-title"><span class="t">${esc(t.title)}</span>
          <span class="sub" style="margin-left:8px">${esc(t.plan_date)}</span></span>
          <button class="btn btn-sm" data-bring="${t.id}">提前到今天</button>
        </div>`).join('')
      : `<div class="empty">暂无未来安排</div>`;
    bindList(todoList); bindFuture(futureList);
  };

  const bindList = (root) => {
    root.querySelectorAll('[data-done]').forEach((cb) => cb.addEventListener('change', async () => {
      const id = cb.closest('.todo-item').dataset.id;
      await api(`/api/todos/${id}`, { method: 'PATCH', body: { done: cb.checked } });
      reload();
    }));
    root.querySelectorAll('[data-postpone]').forEach((b) => {
      b.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 5v14M5 12h14M17 9l3 3-3 3M7 9l-3 3 3 3"/></svg>`;
      b.addEventListener('click', async () => {
        await api(`/api/todos/${b.closest('.todo-item').dataset.id}/postpone`, { method: 'POST' });
        reload();
      });
    });
    root.querySelectorAll('[data-del]').forEach((b) => {
      b.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>`;
      b.addEventListener('click', async () => {
        await api(`/api/todos/${b.closest('.todo-item').dataset.id}`, { method: 'DELETE' });
        reload();
      });
    });
  };
  const bindFuture = (root) => root.querySelectorAll('[data-bring]').forEach((b) => b.addEventListener('click', async () => {
    await api(`/api/todos/${b.dataset.bring}`, { method: 'PATCH', body: { plan_date: state.today } });
    reload();
  }));

  renderList();

  // 新增事项
  const add = async () => {
    const inp = viewEl.querySelector('#todoInput');
    const raw = inp.value.trim();
    if (!raw) return;
    // 支持 "事项 2026-09-10" 或纯 "事项"
    const m = raw.match(/^(.*?)\s+(\d{4}-\d{2}-\d{2})$/);
    const title = m ? m[1] : raw;
    const planDate = m ? m[2] : state.planDate;
    await api('/api/todos', { method: 'POST', body: { title, plan_date: planDate } });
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

  viewEl.querySelectorAll('[data-navday]').forEach((b) => b.addEventListener('click', () => {
    state.planDate = addDays(state.planDate, Number(b.dataset.navday));
    refresh();
  }));
  viewEl.querySelector('[data-today]').addEventListener('click', () => { state.planDate = state.today; refresh(); });
}
