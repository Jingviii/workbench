'use strict';

// 番茄钟（独立模块）—— 计时器 + 任务 + 统计
// 数据存储：后端 SQLite（pomodoro_state / pomodoro_tasks / pomodoro_history）
import { icon } from '../icons.js';
import { toast } from '../components/toast.js';
import { api } from '../api.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { today as _today, addDays } from '../util/date.js';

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
let phaseStartTs = 0;   // 当前阶段开始计时的时间戳（用于切窗口后校准剩余时间）
let phaseStartRemain = 0; // 开始计时时的剩余秒数

/* ============ 状态管理（后端持久化） ============ */
export async function load() {
  // 保留运行时状态（running/remain/mode/round），避免切页面回来后计时器被重置
  const keep = {
    mode: S.mode || 'focus',
    remain: typeof S.remain === 'number' ? S.remain : null,
    running: !!S.running,
    round: S.round || 1,
    activeTaskId: S.activeTaskId || null,
  };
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
      // 前端运行时字段：保留已有状态，仅在首次加载时用默认值
      mode: keep.mode,
      remain: keep.remain != null ? keep.remain : (data.settings?.focus || 25) * 60,
      running: keep.running,
      round: keep.round,
      activeTaskId: keep.activeTaskId,
    };
  } catch (e) {
    // API 失败时用默认值兜底
    S = {
      settings: { focus: 25, short: 5, long: 15 },
      dailyGoal: 8, totalFocus: 0, totalFocusMinutes: 0,
      completeRounds: 0, todayCount: 0, todayDate: '',
      tasks: [],
      mode: keep.mode,
      remain: keep.remain != null ? keep.remain : 25 * 60,
      running: keep.running,
      round: keep.round,
      activeTaskId: keep.activeTaskId,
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
// 日期一律用本地时间（走 util/date.js，与全站同口径）。
// 原先这里用 toISOString() 取日期，那是 UTC：东八区下本地 08:00 之前算的是前一天，
// 而下面的 weekdayZh() 用的是本地星期，两者会错位（日期是昨天、标签却写"今天"）。
function todayStr() { return _today(); }
function dateStr(offset = 0) {
  return offset === 0 ? _today() : addDays(_today(), offset);
}
function weekdayZh(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return ['日','一','二','三','四','五','六'][d.getDay()];
}

/* ============ 计时器逻辑 ============ */
function tick() {
  // 用时间戳校准：避免切窗口时 setInterval 被节流导致时间错乱
  const elapsed = Math.floor((Date.now() - phaseStartTs) / 1000);
  S.remain = Math.max(0, phaseStartRemain - elapsed);
  if (S.remain <= 0) {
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
    const circ = 2 * Math.PI * 76;
    ring.setAttribute('stroke-dashoffset', circ * (1 - ratio));
    ring.setAttribute('stroke', cfg.cssVar);
  }
  const wrap = document.querySelector('.pomo-timer-wrap');
  if (wrap) wrap.classList.toggle('is-running', !!S.running);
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
        <button class="pomo-ico-btn" data-act="edit" title="编辑">${icon('edit', { size: 15, stroke: 1.8 })}</button>
        <button class="pomo-ico-btn pomo-danger" data-act="delete" title="删除">${icon('trash', { size: 15, stroke: 1.8 })}</button>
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
  if (!S.settings) await load();  // 首次渲染确保数据已加载

  // 拉取历史统计数据
  await loadHistory(30);

  const cfg = modeCfg();
  const total = (S.settings[cfg.key] || cfg.min) * 60;
  const ratio = total > 0 ? 1 - S.remain / total : 0;
  const circ = 2 * Math.PI * 76;
  const activeTask = S.tasks.find(t => t.id === S.activeTaskId);

  viewEl.innerHTML = `
    <div class="pomo-page">
      <div class="mini-head">
        <div class="mini-head-ic">${icon('clock', { size: 24, stroke: 1.8 })}</div>
        <div><div class="mini-head-tit">番茄钟</div><div class="mini-head-sub">专注 · 休息 · 循环</div></div>
      </div>

      <div class="pomo-main">
        <!-- 左：计时器 -->
        <div class="pomo-timer-card card">
          <div class="pomo-mode-tabs">
            ${MODES.map(m => `<button class="pomo-mode-tab ${m.key === S.mode ? 'active' : ''}" data-mode="${m.key}" style="--mc:${m.cssVar}">${m.name}</button>`).join('')}
          </div>

          <div class="pomo-timer-wrap${S.running ? ' is-running' : ''}">
            <div class="pomo-big-ring">
              <svg viewBox="0 0 200 200">
                <g class="pomo-ticks" aria-hidden="true">
                  ${Array.from({ length: 60 }, (_, i) => {
                    const major = i % 5 === 0;
                    const a = (i * 6 - 90) * Math.PI / 180;
                    const r1 = major ? 86 : 90.5, r2 = 95;
                    const x1 = (100 + Math.cos(a) * r1).toFixed(2), y1 = (100 + Math.sin(a) * r1).toFixed(2);
                    const x2 = (100 + Math.cos(a) * r2).toFixed(2), y2 = (100 + Math.sin(a) * r2).toFixed(2);
                    return `<line class="${major ? 'major' : ''}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
                  }).join('')}
                </g>
                <circle class="pomo-ring-bg" cx="100" cy="100" r="76" fill="none" stroke-width="10"/>
                <circle class="pomo-ring-progress" cx="100" cy="100" r="76" fill="none"
                  stroke="${cfg.cssVar}" stroke-width="10" stroke-linecap="round"
                  stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${(circ * (1 - ratio)).toFixed(2)}"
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
            <button class="btn btn-ghost" data-pomo-skip>跳过</button>
            <button class="btn btn-ghost" data-pomo-reset>重置</button>
          </div>

          <div class="pomo-round-dots">
            ${[0,1,2,3].map(i => `<span class="pomo-round-dot ${i < S.round ? 'active' : ''}"></span>`).join('')}
            <span class="pomo-round-text">第 ${S.round} 轮 · 4 轮后长休</span>
          </div>
        </div>

        <!-- 右：任务 + 设置 -->
        <div class="pomo-side">
          <div class="pomo-tasks-card card">
            <div class="pomo-section-head">
              <span>任务</span>
              <button class="btn primary pomo-add-btn" data-act="add-task">＋ 添加</button>
            </div>
            <div class="pomo-task-list"></div>
          </div>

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
    </div>
  `;

  bind();
  renderTaskList();
  renderStatsChart(7);
  renderTaskRanking();
  if (S.running && !timer) {
    if (!phaseStartTs) { phaseStartTs = Date.now(); phaseStartRemain = S.remain; }
    timer = setInterval(tick, 1000);
  }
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
    if (S.running) {
      // 开始前先清理旧 timer，避免多个定时器同时跑导致时间闪烁
      if (timer) clearInterval(timer);
      phaseStartTs = Date.now();
      phaseStartRemain = S.remain;
      timer = setInterval(tick, 1000);
    } else if (timer) { clearInterval(timer); timer = null; }
    updateTimerUI();
    saveState();
  });

  // 跳过（二次确认）
  const skip = view.querySelector('[data-pomo-skip]');
  if (skip) skip.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: '确认跳过？',
      message: '当前阶段计时会立即结束，直接进入下一阶段。',
      danger: false,
      okText: '跳过',
    });
    if (!ok) return;
    if (timer) { clearInterval(timer); timer = null; }
    S.running = false;
    onPhaseComplete();
    render();
    saveState();
  });

  // 重置（二次确认）
  const reset = view.querySelector('[data-pomo-reset]');
  if (reset) reset.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: '确认重置？',
      message: '当前计时会回到本阶段的起步时长。',
      danger: false,
      okText: '重置',
    });
    if (!ok) return;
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
    taskList.addEventListener('click', async (e) => {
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
        const t = S.tasks.find(x => x.id === id);
        const ok = await confirmDialog({
          title: '确认删除？',
          message: `将删除任务「${t ? t.title : ''}」，删除后不可恢复。`,
          okText: '删除',
        });
        if (ok) { deleteTask(id); renderTaskList(); saveState(); }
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

  let bodyEl = null;      // onMount 里赋值，供底部「保存」按钮复用同一套字段读取
  let closeFn = null;

  const submit = async () => {
    const titleInput = bodyEl.querySelector('[data-pomo-title]');
    const title = titleInput.value.trim();
    if (!title) { toast('请输入任务名称'); titleInput.focus(); return; }
    const estimate = parseInt(bodyEl.querySelector('[data-pomo-est]').value, 10) || 1;
    const priority = bodyEl.querySelector('[data-pomo-prio]').value;
    const tags = bodyEl.querySelector('[data-pomo-tags]').value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
    const note = bodyEl.querySelector('[data-pomo-note]').value.trim();
    if (isEdit) updateTask(id, { title, estimate, priority, tags, note });
    else await addTask({ title, estimate, priority, tags, note });
    closeFn();
    renderTaskList();
    saveState();
  };

  openModal({
    title: isEdit ? '编辑任务' : '添加任务',
    width: '460px',
    body: `
      <div class="form-row">
        <label>任务名称</label>
        <input type="text" class="input" data-pomo-title maxlength="60"
               value="${escapeHtml(t.title)}" placeholder="要专注做什么？">
      </div>
      <div class="form-grid">
        <div class="form-row">
          <label>预估番茄</label>
          <input type="number" class="input" data-pomo-est value="${t.estimate}" min="1" max="50">
        </div>
        <div class="form-row">
          <label>优先级</label>
          <select class="input" data-pomo-prio>
            <option value="high" ${t.priority === 'high' ? 'selected' : ''}>高</option>
            <option value="medium" ${t.priority === 'medium' ? 'selected' : ''}>中</option>
            <option value="low" ${t.priority === 'low' ? 'selected' : ''}>低</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <label>标签（逗号分隔）</label>
        <input type="text" class="input" data-pomo-tags
               value="${escapeHtml((t.tags || []).join(', '))}" placeholder="工作, 学习">
      </div>
      <div class="form-row">
        <label>备注</label>
        <textarea class="input" data-pomo-note rows="2" placeholder="可选">${escapeHtml(t.note || '')}</textarea>
      </div>`,
    onMount(el, close) {
      bodyEl = el;
      closeFn = close;
      const titleInput = el.querySelector('[data-pomo-title]');
      titleInput.focus();
      titleInput.select();
      // 名称框回车 = 保存（沿用旧弹窗习惯）
      titleInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
      });
    },
    footer: [
      { text: '取消', class: 'btn-ghost', onClick: (close) => close() },
      { text: isEdit ? '保存' : '添加', class: 'btn-primary', onClick: () => submit() },
    ],
  });
}

/* ============ 样式注入 ============ */
// 页面样式已抽到 public/css/pages.css（第 4 批），不再由 JS 注入 <style>
// 好处：样式可被浏览器正常缓存、抽离时序不再影响优先级、也不会跨页互相覆盖。
