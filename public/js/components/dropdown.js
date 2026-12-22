// Dawn 风格下拉选择：把原生 <select> 包成统一的胶囊按钮 + 浮层选项面板
// 原生 select 仍留在 DOM 里（视觉隐藏），所以表单读取、change 事件、现有代码都不用改。
// 全站所有 select 统一走这一套（筛选栏 / 表单 / 状态内联），避免样式东一个西一个。
import { icon } from '../icons.js';

let cur = null;        // 当前打开的 { sel, btn, wrap, pop, opts, idx, lbl }
const doc = () => document;

function selectedOption(sel) {
  const i = sel.selectedIndex;
  return i >= 0 ? sel.options[i] : null;
}

function sync(sel, btn, lab) {
  const o = selectedOption(sel);
  lab.textContent = o ? o.textContent.trim() : '';
  btn.disabled = !!sel.disabled;
}

function close() {
  if (!cur) return;
  const c = cur;
  cur = null;
  c.pop.remove();
  c.wrap.classList.remove('open');
  c.btn.setAttribute('aria-expanded', 'false');
  doc().removeEventListener('pointerdown', onDocDown, true);
  doc().removeEventListener('keydown', onDocKey, true);
  window.removeEventListener('resize', close);
  window.removeEventListener('scroll', onScroll, true);
}

function onScroll(e) {
  if (cur && cur.pop.contains(e.target)) return;
  close();
}

function onDocDown(e) {
  if (!cur) return;
  if (cur.pop.contains(e.target) || cur.btn.contains(e.target)) return;
  close();
}

function highlight(i) {
  if (!cur || !cur.opts.length) return;
  const max = cur.opts.length - 1;
  cur.idx = Math.max(0, Math.min(max, i));
  cur.opts.forEach((o, k) => o.button.classList.toggle('hl', k === cur.idx));
  cur.opts[cur.idx].button.scrollIntoView({ block: 'nearest' });
}

function onDocKey(e) {
  if (!cur) return;
  if (e.key === 'Escape') { e.preventDefault(); const b = cur.btn; close(); b.focus(); return; }
  if (e.key === 'ArrowDown') { e.preventDefault(); highlight(cur.idx + 1); return; }
  if (e.key === 'ArrowUp') { e.preventDefault(); highlight(cur.idx - 1); return; }
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    const pick = cur.opts[cur.idx];
    if (pick) choose(pick.index);
  }
}

function choose(index) {
  if (!cur) return;
  const c = cur;
  const sel = c.sel;
  const btn = c.btn;
  const lab = c.lab;
  close();
  if (sel.selectedIndex !== index) {
    sel.selectedIndex = index;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
  sync(sel, btn, lab);
}

function buildPop(sel) {
  const pop = document.createElement('div');
  pop.className = 'ds-pop';
  pop.setAttribute('role', 'listbox');
  const opts = [];
  let idx = 0;
  const addOption = (o) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ds-opt' + (o.selected ? ' on' : '');
    button.setAttribute('role', 'option');
    if (o.disabled) button.disabled = true;
    const text = document.createElement('span');
    text.textContent = o.textContent.trim();
    button.append(text);
    const tick = document.createElement('span');
    tick.className = 'ds-tick';
    tick.innerHTML = icon('check', { size: 15, stroke: 2.2 });
    button.append(tick);
    button.addEventListener('click', () => choose(o.index));
    pop.append(button);
    opts.push({ button, index: o.index });
    if (o.selected) idx = opts.length - 1;
  };
  Array.from(sel.children).forEach((node) => {
    if (node.tagName === 'OPTGROUP') {
      const g = document.createElement('div');
      g.className = 'ds-grp';
      g.textContent = node.label || '';
      pop.append(g);
      Array.from(node.children).forEach((o) => { if (o.tagName === 'OPTION') addOption(o); });
    } else if (node.tagName === 'OPTION') {
      addOption(node);
    }
  });
  return { pop, opts, idx };
}

function openPanel(sel, btn, wrap) {
  close();
  const { pop, opts, idx } = buildPop(sel);
  doc().body.appendChild(pop);
  wrap.classList.add('open');
  btn.setAttribute('aria-expanded', 'true');
  // 定位：优先贴按钮左下；下方空间不足就往上弹；左右 clamp 在视口内
  const r = btn.getBoundingClientRect();
  pop.style.minWidth = Math.max(140, Math.min(320, r.width)) + 'px';
  pop.style.visibility = 'hidden';
  pop.style.left = '0px';
  pop.style.top = '0px';
  const gap = 6;
  const below = window.innerHeight - r.bottom - gap - 10;
  const above = r.top - gap - 10;
  pop.style.maxHeight = Math.max(140, Math.min(320, below)) + 'px';
  const pw = pop.offsetWidth;
  const ph = pop.offsetHeight;
  let left = r.left;
  if (left + pw > window.innerWidth - 8) left = window.innerWidth - 8 - pw;
  if (left < 8) left = 8;
  let top = r.bottom + gap;
  if (ph > below + 4 && above > below) {
    pop.style.maxHeight = Math.max(140, Math.min(320, above)) + 'px';
    top = Math.max(8, r.top - Math.min(pop.offsetHeight, above) - gap);
  }
  pop.style.left = left + 'px';
  pop.style.top = Math.max(8, Math.min(top, window.innerHeight - 16 - pop.offsetHeight)) + 'px';
  pop.style.visibility = '';
  cur = { sel, btn, wrap, pop, opts, idx, lab: btn.querySelector('.ds-lab') };
  highlight(idx);
  doc().addEventListener('pointerdown', onDocDown, true);
  doc().addEventListener('keydown', onDocKey, true);
  window.addEventListener('resize', close);
  window.addEventListener('scroll', onScroll, true);
}

export function enhanceSelect(sel) {
  if (!sel || sel.dataset.dsInit) return;
  if (sel.multiple || sel.size > 1) return;
  sel.dataset.dsInit = '1';
  const wrap = document.createElement('span');
  wrap.className = 'ds';
  if (sel.classList.contains('input')) wrap.classList.add('ds-block');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ds-btn ' + sel.className;
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  const lab = document.createElement('span');
  lab.className = 'ds-lab';
  const chev = document.createElement('span');
  chev.className = 'ds-chev';
  chev.innerHTML = icon('chevD', { size: 15, stroke: 2 });
  btn.append(lab, chev);
  // 原生 select 的自动宽度 = 最长选项宽度；用它锁住按钮的最小宽度，切换选项不抖动
  const nativeW = sel.offsetWidth;
  if (nativeW > 0 && !sel.classList.contains('input')) wrap.style.minWidth = nativeW + 'px';
  sel.parentNode.insertBefore(wrap, sel);
  wrap.append(sel, btn);
  sel.classList.add('ds-native');
  sel.tabIndex = -1;
  sync(sel, btn, lab);
  sel.addEventListener('change', () => sync(sel, btn, lab));
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    if (cur && cur.sel === sel) close();
    else openPanel(sel, btn, wrap);
  });
  // 代码里直接 sel.value = 'x' 时，按钮文字也跟着变
  try {
    const proto = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    Object.defineProperty(sel, 'value', {
      configurable: true,
      get() { return proto.get.call(sel); },
      set(v) { proto.set.call(sel, v); sync(sel, btn, lab); },
    });
  } catch (e) { /* 极旧浏览器忽略 */ }
}

export function initDropdowns() {
  const scan = (root) => {
    if (!root || root.nodeType !== 1) return;
    if (root.tagName === 'SELECT') enhanceSelect(root);
    else if (root.querySelectorAll) root.querySelectorAll('select').forEach(enhanceSelect);
  };
  scan(document.body);
  const obs = new MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType === 1) scan(n);
      }
    }
  });
  obs.observe(document.body, { childList: true, subtree: true });
}
