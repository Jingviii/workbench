'use strict';

// 首页总览（FR-HOME-*）

import { api } from '../api.js';
import { state } from '../state.js';
import { esc, dash } from '../util/dom.js';
import { fmtWan, fmtY } from '../util/money.js';
import { weekday } from '../util/date.js';
import { toast, err } from '../components/toast.js';

const refresh = () => window.__zj && window.__zj.refreshAll();
const reload = async () => { await load(); refresh(); };

export async function load() {
  state.home = await api('/api/home/summary');
}

function groupTitle(g) {
  return { overdue: '已超期', duetoday: '今天到期', manual: '手动事项', deferred: '已顺延' }[g] || g;
}

function renderTodoItem(t) {
  const isStage = t.source_type === 'stage';
  let badge = '';
  if (isStage && t.due_date) {
    const diff = Math.round((new Date(t.due_date) - new Date(state.today)) / 86400000);
    if (diff < 0) badge = `<span class="badge red">超期 ${-diff} 天</span>`;
    else if (diff === 0) badge = `<span class="badge orange">今天到期</span>`;
  }
  if (t.deferred_days > 0) badge = `<span class="badge gray">已顺延 ${t.deferred_days} 天</span>`;
  const proj = t.project_name ? `<div class="sub">${esc(t.project_name)}</div>` : '';
  return `<div class="todo-item" data-id="${t.id}">
    <input type="checkbox" data-done>
    <div class="todo-title"><div class="t">${esc(t.title)}</div>${proj}</div>
    ${badge}
  </div>`;
}

async function toggleTodo(el) {
  const id = Number(el.closest('.todo-item').dataset.id);
  await api(`/api/todos/${id}`, { method: 'PATCH', body: { done: el.checked } });
  reload();
}

export function render(viewEl) {
  const h = state.home;
  const s = h.stats;

  let groupsHtml = '';
  for (const g of ['overdue', 'duetoday', 'manual', 'deferred']) {
    const items = h.groups[g] || [];
    if (!items.length) continue;
    groupsHtml += `<div style="font-size:12px;color:var(--text-3);margin:10px 0 4px">${groupTitle(g)}</div>` +
      items.map(renderTodoItem).join('');
  }
  if (!groupsHtml) groupsHtml = `<div class="empty">今天没有待处理事项</div>`;

  const statsHtml = `
    <div class="stat-card" data-goto="projects?bad=0"><div class="stat-num">${s.in_progress}</div><div class="stat-label">进行中项目</div></div>
    <div class="stat-card" data-goto="fees"><div class="stat-num">${fmtWan(s.total_receivable)}<span style="font-size:13px">万</span></div><div class="stat-label">合计应收</div></div>
    <div class="stat-card" data-goto="fees?unpaid=1"><div class="stat-num red">${fmtWan(s.total_unpaid)}<span style="font-size:13px">万</span></div><div class="stat-label">未收合计</div></div>
    <div class="stat-card" data-goto="projects?missing=1"><div class="stat-num">${s.missing_docs}</div><div class="stat-label">缺资料项目</div></div>`;

  const recentHtml = (h.recent || []).map((r) =>
    `<div style="padding:6px 0;border-bottom:1px solid var(--border)">
      <a class="link" href="#/projects/${r.project_id}">${esc(r.project_name || '—')}</a>
      <span style="color:var(--text-3);font-size:12px;margin-left:8px">${esc(r.action || '')} · ${esc(String(r.created_at).slice(5, 16))}</span>
    </div>`).join('') || `<div class="empty">暂无最近动态</div>`;

  viewEl.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>${state.today} · ${weekday(state.today)}</h2></div>
      <div class="grid grid-4">${statsHtml}</div>
    </div>

    <div class="card">
      <div class="card-head"><h2>今天要处理</h2><a class="link" href="#/plan">去今日计划</a></div>
      ${groupsHtml}
    </div>

    <div class="card">
      <div class="card-head"><h2>快速备忘</h2></div>
      <input id="noteInput" class="input" placeholder="想到什么记一下…" maxlength="500">
      <div id="noteList" style="margin-top:10px"></div>
    </div>

    <div class="card">
      <div class="card-head"><h2>最近更新</h2></div>
      ${recentHtml}
    </div>`;

  viewEl.querySelectorAll('.stat-card').forEach((c) => {
    c.addEventListener('click', () => {
      const g = c.dataset.goto;
      if (g === 'fees') location.hash = '#/settings?fees=1';
      else if (g.startsWith('fees')) location.hash = '#/settings?fees=1&unpaid=1';
      else location.hash = '#/projects';
    });
  });

  viewEl.querySelectorAll('[data-done]').forEach((cb) => {
    cb.addEventListener('change', () => toggleTodo(cb).catch((e) => err(e.message)));
  });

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
