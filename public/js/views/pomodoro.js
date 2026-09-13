'use strict';

// 番茄钟（独立模块）—— 计时器 + 任务 + 统计
// 数据存储：后端 SQLite（pomodoro_state / pomodoro_tasks / pomodoro_history）
import { icon } from '../icons.js';
import { toast } from '../components/toast.js';
import { api } from '../api.js';

const MODES = [
  { key: 'focus', name: '专注', min: 25, cssVar: 'var(--pomo-focus)' },
  { key: 'short', name: '短休', min: 5,  cssVar: 'var(--pomo-short)' },
  { key: 'long',  name: '长休', min: 15, cssVar: 'var(--pomo-long)'  },
];

// 快捷预设（专注时长，单位：分钟）
const PRESETS = [
  { label: '15', min: 15 },
  { label: '25', min: 25 },
  { label: '50', min: 50 },
  { label: '90', min: 90 },
];

const PRIORITY = {
  high:   { label: '高', color: 'var(--pomo-prio-high)' },
  medium: { label: '中', color: 'var(--pomo-prio-med)'  },
  low:    { label: '低', color: 'var(--pomo-prio-low)'  },
};

// S 中的纯前端字段（不持久化到后端）：mode, remain, running, round, activeTaskId
// 持久化字段：settings, dailyGoal, totalFocus, totalFocusMinutes, completeRounds, todayCount, tasks
let S = {};
let timer = null;

/* ============ 状态管理（后端持久化） ============ */
export async function load() {
  try {
    const data = await api('/api/pomodoro');
    S = {
      settings: data.settings || { focus: 25, short: 5, long: 15 },
      dailyGoal: data.dailyGoal,
      totalFocus: data.totalFocus,
      totalFocusMinutes: data.totalFocusMinutes,
      completeRounds: data.completeRounds,
      todayCount: data.todayCount,
      todayDate: data.todayDate,
      tasks: data.tasks || [],
      // 前端运行时字段
      mode: 'focus',
      remain: (data.settings?.focus || 25) * 60,
      running: false,
      round: 1,
      activeTaskId: null,
    };
  } catch (e) {
    // API 失败时用默认值兜底
    S = {
      settings: { focus: 25, short: 5, long: 15 },
      dailyGoal: 8, totalFocus: 0, totalFocusMinutes: 0,
      completeRounds: 0, todayCount: 0, todayDate: '',
      tasks: [], mode: 'focus', remain: 25 * 60,
      running: false, round: 1, activeTaskId: null,
    };
  }
}

// 保存设置/统计到后端（节流）
function saveState() {
  clearTimeout(saveState._t);
  saveState._t = setTimeout(() => {
    api('/api/pomodoro/state', {
      method: 'PUT',
      body: {
        settings: S.settings,
        dailyGoal: S.dailyGoal,
        totalFocus: S.totalFocus,
        totalFocusMinutes: S.totalFocusMinutes,
        completeRounds: S.completeRounds,
        todayCount: S.todayCount,
      },
    }).catch(() => {});
  }, 200);
}

/* ============ 工具函数 ============ */
function modeCfg() { return MODES.find(m => m.key === S.mode) || MODES[0]; }
function fmtTime(s) {
  s = Math.max(0, Math.floor(s));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}
function fmtDuration(min) {
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function todayStr() { return new Date().toISOString().slice(0, 10); }
function dateStr(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}
function weekdayZh(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return ['日','一','二','三','四','五','六'][d.getDay()];
}

/* ============ 计时器逻辑 ============ */
function tick() {
  S.remain--;
  if (S.remain <= 0) {
    S.remain = 0;
    S.running = false;
    clearInterval(timer); timer = null;
    onPhaseComplete();
  }
  updateTimerUI();
  saveState();
}

function onPhaseComplete() {
  playDing();
  const cfg = modeCfg();
  const focusMin = S.settings.focus || 25;

  if (S.mode === 'focus') {
    S.totalFocus++;
    S.todayCount++;
    S.totalFocusMinutes += focusMin;
    // 记录到后端（历史 + 任务 done + 统计）
    api('/api/pomodoro/complete', { method: 'POST', body: { minutes: focusMin, taskId: S.activeTaskId } }).catch(() => {});
    if (S.activeTaskId) {
      const t = S.tasks.find(x => x.id === S.activeTaskId);
      if (t) t.done = (t.done || 0) + 1;
    }
    toast('🍅 专注完成，休息一下吧');
    if (S.round >= 4) {
      S.mode = 'long';
      S.completeRounds++;
      S.round = 1;
    } else {
      S.mode = 'short';
    }
  } else if (S.mode === 'short') {
    toast('短休结束，继续专注');
    S.mode = 'focus';
    S.round++;
  } else {
    toast('长休结束，开始新一轮');
    S.mode = 'focus';
    S.round = 1;
  }
  S.remain = (S.settings[S.mode] || modeCfg().min) * 60;
  saveState();
}

function playDing() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.frequency.value = 880; o.type = 'sine';
    g.gain.setValueAtTime(0.25, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.7);
    o.start(); o.stop(ctx.currentTime + 0.7);
  } catch (e) {}
}

/* ============ 任务管理（后端持久化） ============ */
async function addTask(data) {
  try {
    const r = await api('/api/pomodoro/tasks', { method: 'POST', body: data });
    const t = {
      id: r.id,
      title: data.title || '新任务',
      estimate: parseInt(data.estimate, 10) || 1,
      done: 0,
      priority: data.priority || 'medium',
      tags: Array.isArray(data.tags) ? data.tags : [],
      note: data.note || '',
      completed: false,
      createdAt: Date.now(),
      completedAt: null,
    };
    S.tasks.unshift(t);
    return t;
  } catch (e) { toast('添加失败'); }
}
function updateTask(id, patch) {
  const t = S.tasks.find(x => x.id === id);
  if (!t) return;
  Object.assign(t, patch);
  api(`/api/pomodoro/tasks/${id}`, { method: 'PUT', body: patch }).catch(() => {});
}
function deleteTask(id) {
  S.tasks = S.tasks.filter(x => x.id !== id);
  if (S.activeTaskId === id) S.activeTaskId = null;
  api(`/api/pomodoro/tasks/${id}`, { method: 'DELETE' }).catch(() => {});
}
function setActiveTask(id) {
  S.activeTaskId = S.activeTaskId === id ? null : id;
}
function toggleTaskComplete(id) {
  const t = S.tasks.find(x => x.id === id);
  if (!t) return;
  t.completed = !t.completed;
  t.completedAt = t.completed ? Date.now() : null;
  api(`/api/pomodoro/tasks/${id}`, { method: 'PUT', body: { completed: t.completed } }).catch(() => {});
}

/* ============ 统计计算（数据来自后端历史记录） ============ */
let historyCache = [];  // 渲染时拉取的历史数据缓存

async function loadHistory(days = 30) {
  try {
    const r = await api(`/api/pomodoro/history?days=${days}`);
    historyCache = r.items || [];
  } catch { historyCache = []; }
}

function getRangeData(days) {
  const daysArr = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = dateStr(-i);
    const rec = historyCache.find(h => h.date === date);
    daysArr.push({
      date,
      label: i === 0 ? '今天' : weekdayZh(-i),
      count: rec ? rec.count : 0,
      minutes: rec ? rec.minutes : 0,
      isToday: i === 0,
    });
  }
  return daysArr;
}
function getTaskRanking() {
  // 按已完成番茄数排序，取前5
  return [...S.tasks]
    .filter(t => (t.done || 0) > 0)
    .sort((a, b) => (b.done || 0) - (a.done || 0))
    .slice(0, 5);
}
function getTodayFocusMinutes() {
  const today = todayStr();
  const rec = historyCache.find(h => h.date === today);
  return rec ? rec.minutes : 0;
}

/* ============ UI 更新 ============ */
function updateTimerUI() {
  const t = document.querySelector('.pomo-big-time');
  if (t) {
    t.textContent = fmtTime(S.remain);
    t.classList.toggle('pomo-running', S.running);
  }
  const ring = document.querySelector('.pomo-big-ring circle.pomo-ring-progress');
  if (ring) {
    const cfg = modeCfg();
    const total = (S.settings[cfg.key] || cfg.min) * 60;
    const ratio = total > 0 ? 1 - S.remain / total : 0;
    const circ = 2 * Math.PI * 84;
    ring.setAttribute('stroke-dashoffset', circ * (1 - ratio));
    ring.setAttribute('stroke', cfg.cssVar);
  }
  const label = document.querySelector('.pomo-mode-label');
  if (label) {
    const cfg = modeCfg();
    label.textContent = cfg.name;
    label.style.color = cfg.cssVar;
  }
  const btn = document.querySelector('[data-pomo-toggle]');
  if (btn) {
    btn.textContent = S.running ? '暂停' : '开始';
    btn.setAttribute('data-running', S.running ? '1' : '0');
  }
  // 轮次圆点
  document.querySelectorAll('.pomo-round-dot').forEach((dot, i) => {
    dot.classList.toggle('active', i < S.round);
  });
  // 活跃任务
  const activeTask = S.tasks.find(t => t.id === S.activeTaskId);
  const activeEl = document.querySelector('.pomo-active-task');
  if (activeEl) {
    if (activeTask) {
      activeEl.innerHTML = `<span class="pomo-active-dot"></span>${activeTask.title} <span class="pomo-active-done">${activeTask.done}/${activeTask.estimate}</span>`;
      activeEl.style.display = '';
    } else {
      activeEl.style.display = 'none';
    }
  }
}

function updateStatsUI() {
  const set = (sel, val) => { const el = document.querySelector(sel); if (el) el.textContent = val; };
  set('[data-stat-today]', S.todayCount);
  set('[data-stat-goal]', S.dailyGoal);
  set('[data-stat-total]', S.totalFocus);
  set('[data-stat-complete]', S.completeRounds);
  set('[data-stat-minutes]', fmtDuration(S.totalFocusMinutes));
  set('[data-stat-today-min]', fmtDuration(getTodayFocusMinutes()));

  const todayBar = document.querySelector('.pomo-today-bar > span');
  if (todayBar) todayBar.style.width = Math.min(100, S.todayCount / S.dailyGoal * 100) + '%';
}

function renderTaskList() {
  const list = document.querySelector('.pomo-task-list');
  if (!list) return;
  if (S.tasks.length === 0) {
    list.innerHTML = `<div class="pomo-empty">暂无任务，点击上方「＋」添加</div>`;
    return;
  }
  list.innerHTML = S.tasks.map(t => `
    <div class="pomo-task ${t.completed ? 'is-done' : ''} ${t.id === S.activeTaskId ? 'is-active' : ''}" data-id="${t.id}">
      <div class="pomo-task-main">
        <button class="pomo-task-check" data-act="toggle" title="${t.completed ? '标记未完成' : '标记完成'}">${t.completed ? icon('check') : ''}</button>
        <div class="pomo-task-info" data-act="detail">
          <div class="pomo-task-title">${escapeHtml(t.title)}</div>
          <div class="pomo-task-meta">
            <span class="pomo-prio" style="color:${PRIORITY[t.priority].color}">● ${PRIORITY[t.priority].label}</span>
            <span class="pomo-task-tomato">🍅 ${t.done}/${t.estimate}</span>
            ${t.tags.length ? t.tags.map(tag => `<span class="pomo-tag">${escapeHtml(tag)}</span>`).join('') : ''}
          </div>
        </div>
      </div>
      <div class="pomo-task-actions">
        <button class="pomo-ico-btn" data-act="active" title="${t.id === S.activeTaskId ? '取消活跃' : '设为当前任务'}">${t.id === S.activeTaskId ? '⏸' : '▶'}</button>
        <button class="pomo-ico-btn" data-act="edit" title="编辑">✎</button>
        <button class="pomo-ico-btn pomo-danger" data-act="delete" title="删除">🗑</button>
      </div>
    </div>
  `).join('');
}

function renderStatsChart(range = 7) {
  const data = getRangeData(range);
  const max = Math.max(1, ...data.map(d => d.count));
  const chart = document.querySelector('.pomo-chart');
  if (!chart) return;
  chart.innerHTML = data.map(d => {
    const h = (d.count / max) * 100;
    return `
      <div class="pomo-bar-col ${d.isToday ? 'is-today' : ''}">
        <div class="pomo-bar" style="height:${Math.max(2, h)}%" title="${d.date}: ${d.count}个 · ${fmtDuration(d.minutes)}"></div>
        <div class="pomo-bar-label">${d.label}</div>
      </div>
    `;
  }).join('');
}

function renderTaskRanking() {
  const wrap = document.querySelector('.pomo-ranking');
  if (!wrap) return;
  const top = getTaskRanking();
  if (top.length === 0) {
    wrap.innerHTML = `<div class="pomo-empty-sm">暂无数据</div>`;
    return;
  }
  const max = Math.max(1, ...top.map(t => t.done || 0));
  wrap.innerHTML = top.map((t, i) => `
    <div class="pomo-rank-item">
      <span class="pomo-rank-no">${i + 1}</span>
      <span class="pomo-rank-name">${escapeHtml(t.title)}</span>
      <span class="pomo-rank-bar"><span style="width:${(t.done / max) * 100}%"></span></span>
      <span class="pomo-rank-count">${t.done}</span>
    </div>
  `).join('');
}

function escapeHtml(s) {
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}

/* ============ 主渲染 ============ */
export async function render() {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  injectStyle();
  if (!S.settings) await load();  // 首次渲染确保数据已加载

  // 拉取历史统计数据
  await loadHistory(30);

  const cfg = modeCfg();
  const total = (S.settings[cfg.key] || cfg.min) * 60;
  const ratio = total > 0 ? 1 - S.remain / total : 0;
  const circ = 2 * Math.PI * 84;
  const activeTask = S.tasks.find(t => t.id === S.activeTaskId);

  viewEl.innerHTML = `
    <div class="pomo-page">
      <div class="page-head">
        <div class="page-ic">${icon('clock')}</div>
        <div>
          <div class="page-tit">番茄钟</div>
          <div class="page-desc">专注 · 休息 · 循环</div>
        </div>
      </div>

      <div class="pomo-main">
        <!-- 左：计时器 -->
        <div class="pomo-timer-card card">
          <div class="pomo-mode-tabs">
            ${MODES.map(m => `<button class="pomo-mode-tab ${m.key === S.mode ? 'active' : ''}" data-mode="${m.key}" style="--mc:${m.cssVar}">${m.name}</button>`).join('')}
          </div>

          <div class="pomo-timer-wrap">
            <div class="pomo-big-ring">
              <svg viewBox="0 0 200 200">
                <circle cx="100" cy="100" r="84" fill="none" stroke="var(--pomo-ring-bg)" stroke-width="14"/>
                <circle class="pomo-ring-progress" cx="100" cy="100" r="84" fill="none"
                  stroke="${cfg.cssVar}" stroke-width="14" stroke-linecap="round"
                  stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - ratio)}"
                  transform="rotate(-90 100 100)"/>
              </svg>
              <div class="pomo-big-time">${fmtTime(S.remain)}</div>
            </div>
            <div class="pomo-mode-label" style="color:${cfg.cssVar}">${cfg.name}</div>
          </div>

          <div class="pomo-active-task" style="${activeTask ? '' : 'display:none'}">
            ${activeTask ? `<span class="pomo-active-dot"></span>${escapeHtml(activeTask.title)} <span class="pomo-active-done">${activeTask.done}/${activeTask.estimate}</span>` : ''}
          </div>

          <div class="pomo-quick-preset">
            ${PRESETS.map(p => `<button class="pomo-preset" data-preset="${p.min}">${p.label}</button>`).join('')}
          </div>

          <div class="pomo-controls">
            <button class="btn pomo-adj" data-adj="-1" title="减1分钟">−</button>
            <button class="btn primary pomo-toggle" data-pomo-toggle data-running="${S.running ? '1' : '0'}">${S.running ? '暂停' : '开始'}</button>
            <button class="btn pomo-adj" data-adj="1" title="加1分钟">+</button>
          </div>

          <div class="pomo-sub-controls">
            <button class="btn ghost" data-pomo-skip>跳过</button>
            <button class="btn ghost" data-pomo-reset>重置</button>
          </div>

          <div class="pomo-round-dots">
            ${[0,1,2,3].map(i => `<span class="pomo-round-dot ${i < S.round ? 'active' : ''}"></span>`).join('')}
            <span class="pomo-round-text">第 ${S.round} 轮 · 4 轮后长休</span>
          </div>
        </div>

        <!-- 右：任务 -->
        <div class="pomo-tasks-card card">
          <div class="pomo-section-head">
            <span>任务</span>
            <button class="btn primary pomo-add-btn" data-act="add-task">＋ 添加</button>
          </div>
          <div class="pomo-task-list"></div>
        </div>
      </div>

      <!-- 统计区 -->
      <div class="pomo-stats card">
        <div class="pomo-section-head">
          <span>统计</span>
          <div class="pomo-range-switch">
            <button class="pomo-range-btn active" data-range="7">近7天</button>
            <button class="pomo-range-btn" data-range="30">近30天</button>
          </div>
        </div>

        <div class="pomo-stats-grid">
          <div class="pomo-stat-item">
            <div class="pomo-stat-label">今日完成</div>
            <div class="pomo-stat-value"><span data-stat-today>${S.todayCount}</span><span class="pomo-stat-unit">/ <span data-stat-goal>${S.dailyGoal}</span></span></div>
            <div class="pomo-today-bar"><span style="width:${Math.min(100, S.todayCount / S.dailyGoal * 100)}%"></span></div>
          </div>
          <div class="pomo-stat-item">
            <div class="pomo-stat-label">今日专注</div>
            <div class="pomo-stat-value" data-stat-today-min>${fmtDuration(getTodayFocusMinutes())}</div>
          </div>
          <div class="pomo-stat-item">
            <div class="pomo-stat-label">总番茄数</div>
            <div class="pomo-stat-value" data-stat-total>${S.totalFocus}</div>
          </div>
          <div class="pomo-stat-item">
            <div class="pomo-stat-label">完整轮次</div>
            <div class="pomo-stat-value" data-stat-complete>${S.completeRounds}</div>
          </div>
          <div class="pomo-stat-item">
            <div class="pomo-stat-label">累计时长</div>
            <div class="pomo-stat-value pomo-stat-small" data-stat-minutes>${fmtDuration(S.totalFocusMinutes)}</div>
          </div>
        </div>

        <div class="pomo-chart-row">
          <div class="pomo-chart-card">
            <div class="pomo-chart-title">番茄数趋势</div>
            <div class="pomo-chart"></div>
          </div>
          <div class="pomo-ranking-card">
            <div class="pomo-chart-title">任务排行</div>
            <div class="pomo-ranking"></div>
          </div>
        </div>
      </div>

      <!-- 设置 -->
      <div class="pomo-settings card">
        <div class="pomo-section-head"><span>时间设置</span></div>
        <div class="pomo-settings-body">
          ${MODES.map(m => `
            <label class="pomo-set-item">
              <span class="pomo-set-name" style="color:${m.cssVar}">${m.name}</span>
              <input type="number" min="1" max="120" value="${S.settings[m.key] || m.min}" data-pomo-set="${m.key}" class="input pomo-set-input">
              <span class="pomo-set-unit">分钟</span>
            </label>
          `).join('')}
          <label class="pomo-set-item">
            <span class="pomo-set-name">每日目标</span>
            <input type="number" min="1" max="30" value="${S.dailyGoal}" data-pomo-goal class="input pomo-set-input">
            <span class="pomo-set-unit">个</span>
          </label>
        </div>
      </div>
    </div>
  `;

  bind();
  renderTaskList();
  renderStatsChart(7);
  renderTaskRanking();
  if (S.running && !timer) timer = setInterval(tick, 1000);
}

/* ============ 事件绑定 ============ */
function bind() {
  const view = document.getElementById('view');
  if (!view) return;

  // 模式切换
  view.querySelectorAll('[data-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (S.running) { toast('计时进行中，无法切换模式'); return; }
      S.mode = btn.dataset.mode;
      S.remain = (S.settings[S.mode] || modeCfg().min) * 60;
      render();
    });
  });

  // 开始/暂停
  const tog = view.querySelector('[data-pomo-toggle]');
  if (tog) tog.addEventListener('click', () => {
    S.running = !S.running;
    if (S.running) timer = setInterval(tick, 1000);
    else if (timer) { clearInterval(timer); timer = null; }
    updateTimerUI();
    saveState();
  });

  // 跳过（二次确认）
  const skip = view.querySelector('[data-pomo-skip]');
  if (skip) skip.addEventListener('click', () => {
    if (!confirm('确定跳过当前阶段？')) return;
    if (timer) { clearInterval(timer); timer = null; }
    S.running = false;
    onPhaseComplete();
    render();
    saveState();
  });

  // 重置（二次确认）
  const reset = view.querySelector('[data-pomo-reset]');
  if (reset) reset.addEventListener('click', () => {
    if (!confirm('确定重置当前计时？')) return;
    if (timer) { clearInterval(timer); timer = null; }
    S.running = false;
    const cfg = modeCfg();
    S.remain = (S.settings[cfg.key] || cfg.min) * 60;
    updateTimerUI();
    saveState();
  });

  // 快捷加减时间
  view.querySelectorAll('[data-adj]').forEach(btn => {
    btn.addEventListener('click', () => {
      const delta = parseInt(btn.dataset.adj, 10) * 60;
      const cfg = modeCfg();
      const max = (S.settings[cfg.key] || cfg.min) * 60;
      S.remain = Math.max(0, Math.min(max, S.remain + delta));
      updateTimerUI();
      saveState();
    });
  });

  // 预设
  view.querySelectorAll('[data-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (S.running) { toast('计时进行中'); return; }
      const min = parseInt(btn.dataset.preset, 10);
      S.settings.focus = min;
      S.remain = min * 60;
      updateTimerUI();
      saveState();
    });
  });

  // 任务列表事件（委托）
  const taskList = view.querySelector('.pomo-task-list');
  if (taskList) {
    taskList.addEventListener('click', (e) => {
      const taskEl = e.target.closest('.pomo-task');
      if (!taskEl) return;
      const id = Number(taskEl.dataset.id);
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      if (act === 'toggle') {
        toggleTaskComplete(id); renderTaskList(); saveState();
      } else if (act === 'active') {
        setActiveTask(id); renderTaskList(); updateTimerUI(); saveState();
      } else if (act === 'edit') {
        editTaskDialog(id);
      } else if (act === 'delete') {
        if (confirm('删除该任务？')) { deleteTask(id); renderTaskList(); saveState(); }
      } else if (act === 'detail') {
        editTaskDialog(id);
      }
    });
  }

  // 添加任务
  const addBtn = view.querySelector('[data-act="add-task"]');
  if (addBtn) addBtn.addEventListener('click', () => editTaskDialog(null));

  // 时间设置
  view.querySelectorAll('[data-pomo-set]').forEach(inp => {
    inp.addEventListener('change', () => {
      const k = inp.dataset.pomoSet;
      const v = parseInt(inp.value, 10);
      if (v > 0 && v <= 120) {
        S.settings[k] = v;
        if (S.mode === k && !S.running) {
          S.remain = v * 60;
          updateTimerUI();
        }
        saveState();
      }
    });
  });

  const goal = view.querySelector('[data-pomo-goal]');
  if (goal) goal.addEventListener('change', () => {
    const v = parseInt(goal.value, 10);
    if (v > 0 && v <= 30) { S.dailyGoal = v; updateStatsUI(); saveState(); }
  });

  // 统计范围切换
  view.querySelectorAll('[data-range]').forEach(btn => {
    btn.addEventListener('click', () => {
      view.querySelectorAll('[data-range]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderStatsChart(parseInt(btn.dataset.range, 10));
    });
  });
}

/* ============ 任务编辑弹窗 ============ */
function editTaskDialog(id) {
  const isEdit = !!id;
  const t = isEdit ? S.tasks.find(x => x.id === id) : { title: '', estimate: 1, priority: 'medium', tags: [], note: '' };
  if (isEdit && !t) return;

  const html = `
    <div class="pomo-modal-overlay" data-modal>
      <div class="pomo-modal card">
        <div class="pomo-modal-title">${isEdit ? '编辑任务' : '添加任务'}</div>
        <div class="pomo-field">
          <label>任务名称</label>
          <input type="text" class="input" id="pomo-f-title" value="${escapeHtml(t.title)}" placeholder="要专注做什么？">
        </div>
        <div class="pomo-field-row">
          <div class="pomo-field">
            <label>预估番茄</label>
            <input type="number" class="input" id="pomo-f-est" value="${t.estimate}" min="1" max="50">
          </div>
          <div class="pomo-field">
            <label>优先级</label>
            <select class="input" id="pomo-f-prio">
              <option value="high" ${t.priority==='high'?'selected':''}>高</option>
              <option value="medium" ${t.priority==='medium'?'selected':''}>中</option>
              <option value="low" ${t.priority==='low'?'selected':''}>低</option>
            </select>
          </div>
        </div>
        <div class="pomo-field">
          <label>标签（逗号分隔）</label>
          <input type="text" class="input" id="pomo-f-tags" value="${(t.tags||[]).join(', ')}" placeholder="工作, 学习">
        </div>
        <div class="pomo-field">
          <label>备注</label>
          <textarea class="input" id="pomo-f-note" rows="2" placeholder="可选">${escapeHtml(t.note||'')}</textarea>
        </div>
        <div class="pomo-modal-actions">
          <button class="btn ghost" data-modal-cancel>取消</button>
          <button class="btn primary" data-modal-ok>保存</button>
        </div>
      </div>
    </div>
  `;
  const wrap = document.createElement('div');
  wrap.innerHTML = html;
  document.body.appendChild(wrap.firstElementChild);
  const overlay = document.querySelector('[data-modal]');

  const close = () => overlay.remove();
  overlay.querySelector('[data-modal-cancel]').addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

  overlay.querySelector('[data-modal-ok]').addEventListener('click', async () => {
    const title = overlay.querySelector('#pomo-f-title').value.trim();
    if (!title) { toast('请输入任务名称'); return; }
    const estimate = parseInt(overlay.querySelector('#pomo-f-est').value, 10) || 1;
    const priority = overlay.querySelector('#pomo-f-prio').value;
    const tags = overlay.querySelector('#pomo-f-tags').value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
    const note = overlay.querySelector('#pomo-f-note').value.trim();
    if (isEdit) {
      updateTask(id, { title, estimate, priority, tags, note });
    } else {
      await addTask({ title, estimate, priority, tags, note });
    }
    close();
    renderTaskList();
    saveState();
  });
}

/* ============ 样式注入 ============ */
function injectStyle() {
  if (document.getElementById('pomo-style-v3')) return;
  const css = `
  :root {
    --pomo-focus: #E85D4A;
    --pomo-short: #3EA68F;
    --pomo-long:  #4A8FE8;
    --pomo-ring-bg: var(--border-hair, #C9B895);
    --pomo-prio-high: #E85D4A;
    --pomo-prio-med:  #E8A33D;
    --pomo-prio-low:  #6BA368;
  }
  html[data-mode="dark"] {
    --pomo-focus: #FF7A66;
    --pomo-short: #5CC9AE;
    --pomo-long:  #7AB4F5;
    --pomo-prio-high: #FF7A66;
    --pomo-prio-med:  #FFC04D;
    --pomo-prio-low:  #7DC97A;
  }
  .pomo-page { display: flex; flex-direction: column; gap: 16px; }

  .pomo-main { display: grid; grid-template-columns: 1.1fr 1fr; gap: 16px; }
  .pomo-timer-card, .pomo-tasks-card, .pomo-stats, .pomo-settings { padding: 20px; }

  /* 模式标签 */
  .pomo-mode-tabs { display: flex; gap: 6px; margin-bottom: 16px; }
  .pomo-mode-tab {
    flex: 1; padding: 8px 0; border: var(--border-w) solid var(--border);
    background: var(--card); font-size: 14px; font-weight: 600; cursor: pointer;
    border-radius: 0; transition: all .15s ease; touch-action: manipulation;
  }
  .pomo-mode-tab:hover { background: var(--card-hover); }
  .pomo-mode-tab.active { background: var(--mc); color: #fff; box-shadow: var(--shadow-1); }

  /* 计时器环 */
  .pomo-timer-wrap { display: flex; flex-direction: column; align-items: center; margin-bottom: 12px; }
  .pomo-big-ring { position: relative; width: 200px; height: 200px; display: flex; align-items: center; justify-content: center; }
  .pomo-big-ring svg { width: 100%; height: 100%; }
  .pomo-ring-progress { transition: stroke-dashoffset .5s linear, stroke .2s ease; }
  .pomo-big-time {
    position: absolute; font-size: 40px; font-weight: 800; letter-spacing: 1px;
    font-family: 'JetBrains Mono', monospace; transition: transform .15s ease;
  }
  .pomo-big-time.pomo-running { transform: scale(1.05); }
  .pomo-mode-label { font-size: 16px; font-weight: 700; margin-top: 8px; }

  /* 活跃任务 */
  .pomo-active-task {
    display: inline-flex; align-items: center; gap: 6px; align-self: center;
    padding: 6px 14px; background: var(--primary-soft); border: 1px solid var(--primary-light);
    font-size: 13px; margin-bottom: 12px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .pomo-active-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--primary); flex-shrink: 0; }
  .pomo-active-done { color: var(--text-3); font-size: 12px; }

  /* 预设 */
  .pomo-quick-preset { display: flex; gap: 8px; justify-content: center; margin-bottom: 16px; }
  .pomo-preset {
    padding: 6px 14px; border: var(--border-w) solid var(--border); background: var(--card);
    font-size: 13px; font-weight: 600; cursor: pointer; touch-action: manipulation;
  }
  .pomo-preset:hover { background: var(--card-hover); }

  /* 控制按钮 */
  .pomo-controls { display: flex; align-items: center; justify-content: center; gap: 12px; margin-bottom: 10px; }
  .pomo-toggle { min-width: 120px; padding: 12px 28px; font-size: 16px; font-weight: 700; }
  .pomo-adj {
    width: 40px; height: 40px; border-radius: 50%; padding: 0; font-size: 20px; font-weight: 700;
    border: var(--border-w) solid var(--border); background: var(--card); cursor: pointer; touch-action: manipulation;
  }
  .pomo-adj:hover { background: var(--card-hover); }
  .pomo-sub-controls { display: flex; justify-content: center; gap: 10px; margin-bottom: 16px; }

  /* 轮次圆点 */
  .pomo-round-dots { display: flex; align-items: center; justify-content: center; gap: 8px; }
  .pomo-round-dot {
    width: 10px; height: 10px; border-radius: 50%; background: var(--border-hair);
    transition: background .2s ease;
  }
  .pomo-round-dot.active { background: var(--pomo-focus); }
  .pomo-round-text { font-size: 12px; color: var(--text-3); margin-left: 6px; }

  /* 任务区 */
  .pomo-section-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
  .pomo-section-head > span { font-size: 15px; font-weight: 700; }
  .pomo-add-btn { padding: 6px 14px; font-size: 13px; }
  .pomo-task-list { display: flex; flex-direction: column; gap: 8px; max-height: 420px; overflow-y: auto; }
  .pomo-task {
    display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;
    padding: 10px 12px; border: var(--border-w) solid var(--border); background: var(--card);
    transition: all .15s ease;
  }
  .pomo-task:hover { background: var(--card-hover); }
  .pomo-task.is-active { border-color: var(--pomo-focus); box-shadow: 3px 3px 0 var(--pomo-focus); }
  .pomo-task.is-done { opacity: .5; }
  .pomo-task.is-done .pomo-task-title { text-decoration: line-through; }
  .pomo-task-main { display: flex; gap: 10px; align-items: flex-start; min-width: 0; flex: 1; }
  .pomo-task-check {
    width: 22px; height: 22px; border: 2px solid var(--border); background: var(--card);
    cursor: pointer; display: flex; align-items: center; justify-content: center; flex-shrink: 0;
    touch-action: manipulation; color: var(--primary);
  }
  .pomo-task-check svg { width: 14px; height: 14px; }
  .pomo-task-info { min-width: 0; flex: 1; cursor: pointer; }
  .pomo-task-title { font-size: 14px; font-weight: 600; line-height: 1.3; word-break: break-all; }
  .pomo-task-meta { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; align-items: center; }
  .pomo-prio { font-size: 11px; font-weight: 600; }
  .pomo-task-tomato { font-size: 12px; color: var(--text-2); }
  .pomo-tag { font-size: 11px; padding: 1px 6px; background: var(--primary-soft); color: var(--primary-dark); }
  .pomo-task-actions { display: flex; gap: 4px; flex-shrink: 0; }
  .pomo-ico-btn {
    width: 26px; height: 26px; border: 1px solid var(--border-hair); background: var(--card);
    cursor: pointer; font-size: 12px; touch-action: manipulation; display: flex; align-items: center; justify-content: center;
  }
  .pomo-ico-btn:hover { background: var(--card-hover); }
  .pomo-ico-btn.pomo-danger:hover { background: var(--danger-soft, #FEE); color: var(--danger, #C00); }
  .pomo-empty { text-align: center; color: var(--text-3); padding: 32px 0; font-size: 13px; }

  /* 统计 */
  .pomo-range-switch { display: flex; gap: 0; }
  .pomo-range-btn {
    padding: 4px 12px; border: var(--border-w) solid var(--border); background: var(--card);
    font-size: 12px; cursor: pointer; touch-action: manipulation;
  }
  .pomo-range-btn.active { background: var(--primary); color: #fff; }
  .pomo-stats-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; margin-bottom: 16px; }
  .pomo-stat-item { padding: 12px; border: 1px solid var(--border-hair); background: var(--card); }
  .pomo-stat-label { font-size: 12px; color: var(--text-3); margin-bottom: 4px; }
  .pomo-stat-value { font-size: 24px; font-weight: 800; line-height: 1.1; }
  .pomo-stat-unit { font-size: 14px; color: var(--text-3); font-weight: 500; }
  .pomo-stat-small { font-size: 16px; }
  .pomo-today-bar { height: 4px; background: var(--border-hair); margin-top: 6px; overflow: hidden; }
  .pomo-today-bar > span { display: block; height: 100%; background: var(--pomo-focus); transition: width .3s ease; }

  .pomo-chart-row { display: grid; grid-template-columns: 1.5fr 1fr; gap: 16px; }
  .pomo-chart-card, .pomo-ranking-card { padding: 12px; border: 1px solid var(--border-hair); }
  .pomo-chart-title { font-size: 13px; font-weight: 600; margin-bottom: 12px; color: var(--text-2); }
  .pomo-chart { display: flex; align-items: flex-end; gap: 8px; height: 120px; }
  .pomo-bar-col { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 4px; height: 100%; justify-content: flex-end; }
  .pomo-bar {
    width: 100%; max-width: 32px; background: var(--pomo-focus);
    transition: height .4s ease; min-height: 2px;
  }
  .pomo-bar-col.is-today .pomo-bar { background: var(--primary); }
  .pomo-bar-label { font-size: 11px; color: var(--text-3); }
  .pomo-ranking { display: flex; flex-direction: column; gap: 8px; }
  .pomo-rank-item { display: flex; align-items: center; gap: 8px; font-size: 13px; }
  .pomo-rank-no { width: 18px; font-weight: 700; color: var(--text-3); flex-shrink: 0; }
  .pomo-rank-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pomo-rank-bar { flex: 1; height: 6px; background: var(--border-hair); max-width: 80px; }
  .pomo-rank-bar > span { display: block; height: 100%; background: var(--pomo-focus); }
  .pomo-rank-count { font-weight: 700; flex-shrink: 0; }
  .pomo-empty-sm { text-align: center; color: var(--text-3); padding: 16px 0; font-size: 12px; }

  /* 设置 */
  .pomo-settings-body { display: flex; gap: 20px; flex-wrap: wrap; }
  .pomo-set-item { display: inline-flex; align-items: center; gap: 8px; }
  .pomo-set-name { font-size: 13px; font-weight: 600; min-width: 48px; }
  .pomo-set-input { width: 70px; height: 32px; padding: 0 8px; font-size: 13px; text-align: center; }
  .pomo-set-unit { font-size: 12px; color: var(--text-3); }

  /* 弹窗 */
  .pomo-modal-overlay {
    position: fixed; inset: 0; background: rgba(0,0,0,.4); z-index: 1000;
    display: flex; align-items: center; justify-content: center; padding: 16px;
  }
  .pomo-modal { padding: 20px; max-width: 420px; width: 100%; }
  .pomo-modal-title { font-size: 16px; font-weight: 700; margin-bottom: 16px; }
  .pomo-field { margin-bottom: 12px; }
  .pomo-field label { display: block; font-size: 12px; color: var(--text-2); margin-bottom: 4px; }
  .pomo-field .input { width: 100%; }
  .pomo-field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .pomo-modal-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }

  @media (max-width: 860px) {
    .pomo-main { grid-template-columns: 1fr; }
    .pomo-stats-grid { grid-template-columns: repeat(2, 1fr); }
    .pomo-chart-row { grid-template-columns: 1fr; }
  }
  @media (max-width: 500px) {
    .pomo-stats-grid { grid-template-columns: 1fr 1fr; }
    .pomo-big-ring { width: 180px; height: 180px; }
    .pomo-big-time { font-size: 34px; }
  }
  `;
  const s = document.createElement('style');
  s.id = 'pomo-style-v3';
  s.textContent = css;
  document.head.appendChild(s);
}
