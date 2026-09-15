'use strict';

// 通用自定义日期选择（替代原生 <input type="date">）
// 用法：attachDatepicker(inputEl) / toPicker(inputEl)
// - 输入框仍是 'YYYY-MM-DD' 的 value，选择后回填并触发 change/input 事件，不影响既有提交逻辑。
// - 视觉跟随主题变量（--card/--primary/--border-hair/--text 等），明暗自动适配。
// - 支持三种面板：日（默认月历）/ 年（点标题年份快速选年）/ 月（点标题月份快速选月）。
// - 弹窗固定统一宽度，避免因输入框宽窄不同导致有的日历大有的小。
// - 全局事件（点击外部/滚动/ESC 关闭）仅惰性绑定一次。

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const POP_W = 300;

let active = null;   // { root, input }
let globalBound = false;

function parseDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), da = Number(m[3]);
  if (mo < 1 || mo > 12 || da < 1 || da > 31) return null;
  const t = new Date(y, mo - 1, da);
  if (t.getFullYear() !== y || t.getMonth() !== mo - 1 || t.getDate() !== da) return null;
  return { y, mo, d: da };
}
function fmt(y, mo, d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${y}-${p(mo)}-${p(d)}`;
}
function todayLocal() {
  const t = new Date();
  return fmt(t.getFullYear(), t.getMonth() + 1, t.getDate());
}
function closeActive() {
  if (active) { active.root.remove(); active = null; }
}
function bindGlobal() {
  if (globalBound) return;
  globalBound = true;
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('pointerdown', (e) => {
      if (active && e.target !== active.input && !active.root.contains(e.target)) closeActive();
    }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeActive(); });
  }
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('scroll', closeActive, true);
    window.addEventListener('resize', closeActive);
  }
}

export function attachDatepicker(input, _opts = {}) {
  if (!input || input.dataset.dp) return;
  input.dataset.dp = '1';
  if (input.readOnly !== undefined) input.readOnly = true;
  if (input.classList) input.classList.add('datepicker');
  input.autocomplete = 'off';
  bindGlobal();

  let viewY = 0, viewM = 0, mode = 'day';

  function open() {
    const sel = parseDate(input.value);
    const base = sel || parseDate(todayLocal());
    viewY = base ? base.y : new Date().getFullYear();
    viewM = base ? base.mo : new Date().getMonth() + 1;
    mode = 'day';
    closeActive();
    build();
    render();
    position();
  }
  function build() {
    const root = document.createElement('div');
    root.className = 'datepicker-pop';
    root.innerHTML = `
      <div class="dp-head">
        <button type="button" class="dp-nav" data-dir="-1"></button>
        <div class="dp-title"></div>
        <button type="button" class="dp-nav" data-dir="1"></button>
      </div>
      <div class="dp-body"></div>
      <div class="dp-foot">
        <button type="button" class="btn btn-sm dp-clear">清空</button>
        <button type="button" class="btn btn-sm dp-today"></button>
      </div>`;
    document.body.appendChild(root);
    active = { input, root };
    root.querySelector('.dp-nav[data-dir="-1"]').textContent = '‹';
    root.querySelector('.dp-nav[data-dir="1"]').textContent = '›';
    root.querySelector('.dp-nav[data-dir="-1"]').addEventListener('click', (e) => { e.stopPropagation(); step(-1); });
    root.querySelector('.dp-nav[data-dir="1"]').addEventListener('click', (e) => { e.stopPropagation(); step(1); });
    root.querySelector('.dp-today').addEventListener('click', (e) => {
      e.stopPropagation();
      if (mode !== 'day') { mode = 'day'; }
      else pick(todayLocal());
      render();
    });
    const clearBtn = root.querySelector('.dp-clear');
    if (clearBtn) clearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      input.value = '';
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      closeActive();
      try { input.dispatchEvent(new CustomEvent('datechange', { detail: { date: '' }, bubbles: true })); } catch { /* ignore */ }
    });
    root.addEventListener('click', (e) => handleBodyClick(e));
  }
  function step(dir) {
    if (mode === 'month') { viewY += dir; }
    else if (mode === 'year') { viewY += dir * 12; }
    else { viewM += dir; if (viewM < 1) { viewM = 12; viewY--; } if (viewM > 12) { viewM = 1; viewY++; } }
    render();
  }
  function handleBodyClick(e) {
    if (!active) return;
    const dcell = e.target.closest('.dp-cell');
    if (dcell && dcell.dataset.date) { pick(dcell.dataset.date); return; }
    const mo = e.target.closest('.dp-month');
    if (mo && mo.dataset.m) { viewM = Number(mo.dataset.m); mode = 'day'; render(); return; }
    const yr = e.target.closest('.dp-year');
    if (yr && yr.dataset.y) { viewY = Number(yr.dataset.y); mode = 'day'; render(); }
  }
  function render() {
    const root = active ? active.root : null;
    if (!root) return;
    const title = root.querySelector('.dp-title');
    const body = root.querySelector('.dp-body');
    const todayBtn = root.querySelector('.dp-today');
    body.innerHTML = '';

    if (mode === 'year') {
      title.innerHTML = '选择年份';
      todayBtn.textContent = '返回';
      const grid = document.createElement('div');
      grid.className = 'dp-grid';
      grid.style.gridTemplateColumns = 'repeat(4, 1fr)';
      const startY = viewY - 6;
      for (let i = 0; i < 12; i++) {
        const y = startY + i;
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'dp-year'; b.dataset.y = y; b.textContent = String(y);
        if (y === viewY) b.classList.add('dp-selected');
        grid.appendChild(b);
      }
      body.appendChild(grid);
      return;
    }
    if (mode === 'month') {
      title.innerHTML = `<button type="button" class="dp-y">${viewY}年</button>`;
      todayBtn.textContent = '返回';
      const grid = document.createElement('div');
      grid.className = 'dp-grid';
      grid.style.gridTemplateColumns = 'repeat(4, 1fr)';
      for (let m = 1; m <= 12; m++) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'dp-month'; b.dataset.m = m; b.textContent = `${m}月`;
        if (m === viewM) b.classList.add('dp-selected');
        grid.appendChild(b);
      }
      body.appendChild(grid);
      return;
    }
    // day
    title.innerHTML = `<button type="button" class="dp-y">${viewY}年</button> <button type="button" class="dp-m">${viewM}月</button>`;
    todayBtn.textContent = '今天';
    const grid = document.createElement('div');
    grid.className = 'dp-grid';
    WEEKDAYS.forEach((w) => { const d = document.createElement('div'); d.className = 'dp-dow'; d.textContent = w; grid.appendChild(d); });
    const sel = parseDate(input.value);
    const today = parseDate(todayLocal());
    const first = new Date(viewY, viewM - 1, 1).getDay();
    const daysInMonth = new Date(viewY, viewM, 0).getDate();
    const prevDays = new Date(viewY, viewM - 1, 0).getDate();
    for (let i = first - 1; i >= 0; i--) {
      const y = viewM === 1 ? viewY - 1 : viewY;
      const m = viewM === 1 ? 12 : viewM - 1;
      grid.insertAdjacentHTML('beforeend', `<div class="dp-cell dp-other" data-date="${fmt(y, m, prevDays - i)}">${prevDays - i}</div>`);
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const date = fmt(viewY, viewM, d);
      const cls = ['dp-cell'];
      if (sel && date === fmt(sel.y, sel.mo, sel.d)) cls.push('dp-selected');
      if (today && date === fmt(today.y, today.mo, today.d)) cls.push('dp-today');
      grid.insertAdjacentHTML('beforeend', `<div class="${cls.join(' ')}" data-date="${date}">${d}</div>`);
    }
    for (let i = 1, need = 42 - grid.querySelectorAll('.dp-cell').length; i <= need; i++) {
      const y = viewM === 12 ? viewY + 1 : viewY;
      const m = viewM === 12 ? 1 : viewM + 1;
      grid.insertAdjacentHTML('beforeend', `<div class="dp-cell dp-other" data-date="${fmt(y, m, i)}">${i}</div>`);
    }
    body.appendChild(grid);
    title.querySelector('.dp-y').addEventListener('click', (e) => { e.stopPropagation(); mode = 'year'; render(); });
    title.querySelector('.dp-m').addEventListener('click', (e) => { e.stopPropagation(); mode = 'month'; render(); });
  }
  function position() {
    const root = active ? active.root : null;
    if (!root) return;
    const rect = input.getBoundingClientRect();
    const PH = root.offsetHeight || 360;
    let top = rect.bottom + 6;
    if (top + PH > window.innerHeight - 8) top = Math.max(8, rect.top - PH - 6);
    let left = rect.left;
    if (left + POP_W + 8 > window.innerWidth) left = Math.max(8, window.innerWidth - POP_W - 8);
    root.style.top = top + 'px';
    root.style.left = left + 'px';
    root.style.width = POP_W + 'px';
  }
  function pick(date) {
    input.value = date;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    closeActive();
    try {
      input.dispatchEvent(new CustomEvent('datechange', { detail: { date }, bubbles: true }));
    } catch { /* ignore */ }
  }

  input.addEventListener('click', (e) => { e.stopPropagation(); open(); });
}

/** 若 input 还是原生 type=date，转成只读文本型（组件接管） */
export function toPicker(input) {
  if (!input) return;
  if (input.type && input.type === 'date') input.type = 'text';
  attachDatepicker(input);
}