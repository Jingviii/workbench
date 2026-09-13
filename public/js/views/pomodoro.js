'use strict';

// 番茄钟（独立模块）
// 番茄工作法：25min 专注 → 5min 短休，4 轮后 → 15min 长休
import { icon } from '../icons.js';
import { toast } from '../components/toast.js';

const STORAGE_KEY = 'zw_pomo_v2';

const MODES = [
  { key: 'focus', name: '专注', min: 25, color: '#C0392B' },
  { key: 'short', name: '短休', min: 5, color: '#0E8A8A' },
  { key: 'long', name: '长休', min: 15, color: '#3B6EF5' },
];

let S = {};
let timer = null;

function loadState() {
  try { S = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch { S = {}; }
  // 初始化默认值
  if (!S.settings) S.settings = { focus: 25, short: 5, long: 15 };
  if (typeof S.round !== 'number') S.round = 1;
  if (typeof S.totalFocus !== 'number') S.totalFocus = 0;
  if (typeof S.totalFocusMinutes !== 'number') S.totalFocusMinutes = 0;
  if (typeof S.completeRounds !== 'number') S.completeRounds = 0;
  if (typeof S.dailyGoal !== 'number') S.dailyGoal = 8;
  if (!S.mode) S.mode = 'focus';
  if (typeof S.remain !== 'number') S.remain = (S.settings.focus || 25) * 60;
  if (typeof S.running !== 'boolean') S.running = false;
  // 跨日重置今日计数
  const today = new Date().toISOString().slice(0, 10);
  if (S.todayDate !== today) { S.todayDate = today; S.todayCount = 0; }
  if (typeof S.todayCount !== 'number') S.todayCount = 0;
}
function saveState() {
  clearTimeout(saveState._t);
  saveState._t = setTimeout(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(S)), 200);
}

export async function load() {
  loadState();
}

function modeCfg() { return MODES.find(m => m.key === S.mode) || MODES[0]; }
function fmtTime(s) { return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
function fmtDuration(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return h > 0 ? `${h}小时 ${m}分钟` : `${m}分钟`;
}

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
  const cfg = modeCfg();
  // 提示音
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.frequency.value = 800; o.type = 'sine';
    g.gain.setValueAtTime(0.3, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    o.start(); o.stop(ctx.currentTime + 0.6);
  } catch (e) {}

  if (S.mode === 'focus') {
    S.totalFocus++;
    S.todayCount++;
    S.totalFocusMinutes += S.settings.focus || 25;
    toast('🍅 专注完成，休息一下吧');
    // 4 轮后长休，否则短休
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
  S.remain = (S.settings[S.mode] || 25) * 60;
}

function updateTimerUI() {
  const t = document.querySelector('.pomo-big-time');
  if (t) t.textContent = fmtTime(S.remain);
  const ring = document.querySelector('.pomo-big-ring circle:last-child');
  if (ring) {
    const cfg = modeCfg();
    const total = (S.settings[cfg.key] || cfg.min) * 60;
    const ratio = total > 0 ? 1 - S.remain / total : 0;
    const circ = 2 * Math.PI * 90;
    ring.setAttribute('stroke-dashoffset', circ * (1 - ratio));
  }
  const label = document.querySelector('.pomo-mode-label');
  if (label) {
    const cfg = modeCfg();
    label.textContent = cfg.name;
    label.style.color = cfg.color;
  }
  const btn = document.querySelector('[data-pomo-toggle]');
  if (btn) btn.textContent = S.running ? '暂停' : '开始';
}

function updateStatsUI() {
  const set = (sel, val) => { const el = document.querySelector(sel); if (el) el.textContent = val; };
  set('[data-stat-round]', S.round);
  set('[data-stat-total]', S.totalFocus);
  set('[data-stat-complete]', S.completeRounds);
  set('[data-stat-minutes]', fmtDuration(S.totalFocusMinutes));
  set('[data-stat-today]', S.todayCount);
  set('[data-stat-goal]', S.dailyGoal);
  // 进度条
  const bar = document.querySelector('.pomo-round-bar > span');
  if (bar) bar.style.width = (S.round / 4 * 100) + '%';
  const todayBar = document.querySelector('.pomo-today-bar > span');
  if (todayBar) todayBar.style.width = Math.min(100, S.todayCount / S.dailyGoal * 100) + '%';
}

export function render() {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  injectStyle();
  loadState();

  const cfg = modeCfg();
  const total = (S.settings[cfg.key] || cfg.min) * 60;
  const ratio = total > 0 ? 1 - S.remain / total : 0;
  const circ = 2 * Math.PI * 90;

  viewEl.innerHTML = `
    <div class="page-head">
      <div class="page-ic">${icon('clock')}</div>
      <div>
        <div class="page-tit">番茄钟</div>
        <div class="page-desc">25分钟专注 · 5分钟短休 · 4轮后长休</div>
      </div>
    </div>

    <div class="pomo-layout">
      <div class="card pomo-timer-card">
        <div class="pomo-timer-wrap">
          <div class="pomo-big-ring">
            <svg viewBox="0 0 200 200" width="220" height="220">
              <circle cx="100" cy="100" r="90" fill="none" stroke="var(--border-soft)" stroke-width="10"/>
              <circle cx="100" cy="100" r="90" fill="none" stroke="${cfg.color}" stroke-width="10" stroke-linecap="round"
                stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - ratio)}"
                transform="rotate(-90 100 100)"/>
            </svg>
            <div class="pomo-big-time">${fmtTime(S.remain)}</div>
          </div>
          <div class="pomo-mode-label" style="color:${cfg.color}">${cfg.name}</div>
        </div>
        <div class="pomo-controls">
          <button class="btn primary btn-lg" data-pomo-toggle>${S.running ? '暂停' : '开始'}</button>
          <button class="btn ghost btn-lg" data-pomo-skip>跳过</button>
          <button class="btn ghost btn-lg" data-pomo-reset>重置</button>
        </div>
        <div class="pomo-round-info">
          <div class="pomo-round-label">当前轮次进度 · ${S.round}/4</div>
          <div class="pomo-round-bar"><span style="width:${S.round / 4 * 100}%;background:${cfg.color}"></span></div>
          <div class="pomo-round-hint">还需 ${Math.max(0, 4 - S.round)} 个番茄钟即可长休息</div>
        </div>
      </div>

      <div class="pomo-stats">
        <div class="card pomo-stat-card">
          <div class="pomo-stat-label">今日目标</div>
          <div class="pomo-stat-value">${S.todayCount}<span class="pomo-stat-unit">/ ${S.dailyGoal}</span></div>
          <div class="pomo-today-bar"><span style="width:${Math.min(100, S.todayCount / S.dailyGoal * 100)}%"></span></div>
          <div class="pomo-stat-hint">推荐 8 个番茄钟</div>
        </div>
        <div class="card pomo-stat-card">
          <div class="pomo-stat-label">总完成数</div>
          <div class="pomo-stat-value" data-stat-total>${S.totalFocus}</div>
          <div class="pomo-stat-hint">累计专注番茄钟</div>
        </div>
        <div class="card pomo-stat-card">
          <div class="pomo-stat-label">完整轮次</div>
          <div class="pomo-stat-value" data-stat-complete>${S.completeRounds}</div>
          <div class="pomo-stat-hint">完成 4 轮 = 1 完整轮次</div>
        </div>
        <div class="card pomo-stat-card">
          <div class="pomo-stat-label">累计专注时长</div>
          <div class="pomo-stat-value pomo-stat-small" data-stat-minutes>${fmtDuration(S.totalFocusMinutes)}</div>
          <div class="pomo-stat-hint">所有专注时间合计</div>
        </div>
      </div>
    </div>

    <div class="card pomo-settings-card">
      <div class="card-head"><span>时间设置</span></div>
      <div class="card-body pomo-settings-body">
        ${MODES.map(m => `
          <label class="pomo-set-item">
            <span class="pomo-set-name" style="color:${m.color}">${m.name}</span>
            <input type="number" min="1" max="90" value="${S.settings[m.key] || m.min}" data-pomo-set="${m.key}" class="input pomo-set-input">
            <span class="pomo-set-unit">分钟</span>
          </label>
        `).join('')}
        <label class="pomo-set-item">
          <span class="pomo-set-name">每日目标</span>
          <input type="number" min="1" max="20" value="${S.dailyGoal}" data-pomo-goal class="input pomo-set-input">
          <span class="pomo-set-unit">个</span>
        </label>
      </div>
    </div>
  `;

  bind();
  if (S.running && !timer) timer = setInterval(tick, 1000);
}

function bind() {
  const view = document.getElementById('view');
  if (!view) return;

  const tog = view.querySelector('[data-pomo-toggle]');
  if (tog) tog.addEventListener('click', () => {
    S.running = !S.running;
    if (S.running) timer = setInterval(tick, 1000);
    else if (timer) { clearInterval(timer); timer = null; }
    updateTimerUI();
    saveState();
  });

  const skip = view.querySelector('[data-pomo-skip]');
  if (skip) skip.addEventListener('click', () => {
    if (timer) { clearInterval(timer); timer = null; }
    S.running = false;
    onPhaseComplete();
    updateTimerUI();
    updateStatsUI();
    saveState();
  });

  const reset = view.querySelector('[data-pomo-reset]');
  if (reset) reset.addEventListener('click', () => {
    if (timer) { clearInterval(timer); timer = null; }
    S.running = false;
    const cfg = modeCfg();
    S.remain = (S.settings[cfg.key] || cfg.min) * 60;
    updateTimerUI();
    saveState();
  });

  view.querySelectorAll('[data-pomo-set]').forEach(inp => {
    inp.addEventListener('change', () => {
      const k = inp.dataset.pomoSet;
      const v = parseInt(inp.value, 10);
      if (v > 0 && v <= 90) {
        S.settings[k] = v;
        // 如果当前模式匹配且未运行，重置剩余时间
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
    if (v > 0 && v <= 20) { S.dailyGoal = v; updateStatsUI(); saveState(); }
  });
}

function injectStyle() {
  if (document.getElementById('pomo-style')) return;
  const css = `
  .pomo-layout{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px}
  .pomo-timer-card .card-body{display:flex;flex-direction:column;align-items:center;padding:24px 20px}
  .pomo-timer-wrap{display:flex;flex-direction:column;align-items:center;margin-bottom:20px}
  .pomo-big-ring{position:relative;width:220px;height:220px;display:flex;align-items:center;justify-content:center}
  .pomo-big-time{position:absolute;font-size:42px;font-weight:700;letter-spacing:1px}
  .pomo-mode-label{font-size:18px;font-weight:700;margin-top:12px}
  .pomo-controls{display:flex;gap:10px;margin-bottom:20px}
  .pomo-controls .btn-lg{min-width:80px;padding:10px 20px;font-size:15px}
  .pomo-round-info{width:100%;max-width:320px}
  .pomo-round-label{font-size:12.5px;color:var(--text-3);margin-bottom:6px;text-align:center}
  .pomo-round-bar{height:6px;background:var(--border-soft);border-radius:3px;overflow:hidden}
  .pomo-round-bar > span{display:block;height:100%;border-radius:3px;transition:width .3s}
  .pomo-round-hint{font-size:11.5px;color:var(--text-3);margin-top:6px;text-align:center}
  .pomo-stats{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-content:start}
  .pomo-stat-card{padding:16px}
  .pomo-stat-card .card-body{padding:0}
  .pomo-stat-label{font-size:12.5px;color:var(--text-3);margin-bottom:6px}
  .pomo-stat-value{font-size:28px;font-weight:800;line-height:1.1}
  .pomo-stat-unit{font-size:15px;color:var(--text-3);font-weight:500;margin-left:2px}
  .pomo-stat-small{font-size:18px}
  .pomo-stat-hint{font-size:11.5px;color:var(--text-3);margin-top:4px}
  .pomo-today-bar{height:5px;background:var(--border-soft);border-radius:3px;overflow:hidden;margin:8px 0 4px}
  .pomo-today-bar > span{display:block;height:100%;background:var(--primary);border-radius:3px;transition:width .3s}
  .pomo-settings-card{max-width:680px}
  .pomo-settings-body{display:flex;gap:16px;flex-wrap:wrap;padding:16px}
  .pomo-set-item{display:inline-flex;align-items:center;gap:8px}
  .pomo-set-name{font-size:13px;font-weight:600;min-width:48px}
  .pomo-set-input{width:70px;height:32px;padding:0 8px;font-size:13px;text-align:center}
  .pomo-set-unit{font-size:12px;color:var(--text-3)}
  @media(max-width:760px){
    .pomo-layout{grid-template-columns:1fr}
    .pomo-stats{grid-template-columns:1fr 1fr}
  }
  `;
  const s = document.createElement('style');
  s.id = 'pomo-style';
  s.textContent = css;
  document.head.appendChild(s);
}
