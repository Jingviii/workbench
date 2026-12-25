'use strict';

// Modal 弹窗（表单 / 确认 / 输入统一用它）
// 三个出口：openModal（自由表单）、confirmDialog（二次确认）、promptDialog（单输入框）
// 禁止再用浏览器原生 alert / confirm / prompt —— 见 tests/native-dialog.test.js 的防回归断言

import { esc } from '../util/dom.js';
import { icon } from '../icons.js';

// 当前打开的弹窗 close 函数，供 closeAllModals() 统一关闭
const activeClosers = new Set();

// 背景滚动锁定：弹窗打开时冻结 body 滚动，多弹窗叠加用计数器，
// 只有最后一个弹窗关闭时才恢复滚动。
let modalOpenCount = 0;
let savedBodyOverflow = '';
function lockBodyScroll() {
  if (modalOpenCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  modalOpenCount++;
}
function unlockBodyScroll() {
  modalOpenCount--;
  if (modalOpenCount <= 0) {
    modalOpenCount = 0;
    document.body.style.overflow = savedBodyOverflow;
  }
}

/* DawnUI · Field Check 思路：输入时下划线填充、有效画对勾、失焦/提交无效轻摇
   Required Notice: Copyright 2026 清晨方白晓；见 LICENSE-DawnUI.md */
function enhanceFieldChecks(bodyEl) {
  const wraps = [];
  const inputs = [...bodyEl.querySelectorAll('input.input, textarea.input')].filter((el) => {
    const t = (el.type || '').toLowerCase();
    if (['hidden', 'checkbox', 'radio', 'file', 'submit', 'button'].includes(t)) return false;
    return !!el.closest('.form-row');
  });
  for (const input of inputs) {
    const row = input.closest('.form-row');
    if (!row) continue;
    const req = !!input.required || !!row.querySelector('label .req');
    const wrap = document.createElement('div');
    wrap.className = 'fc-wrap' + (input.tagName === 'TEXTAREA' ? ' fc-area' : '');
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    const extra = document.createElement('span');
    extra.className = 'fc-extra';
    extra.innerHTML = `<i class="fc-line" aria-hidden="true"></i><span class="fc-ok" aria-hidden="true">${icon('check', { size: 13, stroke: 2.4 })}</span>`;
    wrap.appendChild(extra);
    const evaluate = (mode) => {
      const val = input.value.trim();
      const nativeOk = input.checkValidity();
      const valid = val !== '' && nativeOk;
      const bad = mode !== 'input' && ((req && val === '') || (val !== '' && !nativeOk));
      wrap.classList.toggle('is-typing', val !== '');
      wrap.classList.toggle('is-valid', valid);
      wrap.classList.toggle('is-invalid', bad);
      if (bad && mode === 'submit') {
        wrap.classList.remove('fc-shake');
        void wrap.offsetWidth;
        wrap.classList.add('fc-shake');
      }
    };
    input.addEventListener('input', () => evaluate('input'));
    input.addEventListener('focus', () => { wrap.classList.add('is-focus'); evaluate('input'); });
    input.addEventListener('blur', () => {
      wrap.classList.remove('is-focus');
      if (wrap.classList.contains('fc-shake')) {
        wrap.classList.remove('fc-shake');
        void wrap.offsetWidth;
      }
      evaluate('blur');
    });
    wrap.classList.remove('fc-shake');
    wraps.push({ wrap, evaluate });
  }
  const mask = bodyEl.closest('.modal-mask');
  if (mask && wraps.length && !mask.dataset.fcBound) {
    mask.dataset.fcBound = '1';
    mask.addEventListener('click', (e) => {
      const btn = e.target.closest('.modal-foot .btn');
      if (!btn || btn.classList.contains('hold-btn')) return;
      wraps.forEach((w) => w.evaluate('submit'));
    }, true);
  }
}

/**
 * openModal({ title, body(html), onMount(bodyEl, close), footer: [{text, class, onClick(close)}], width, onClose })
 * 返回 close 函数。
 *
 * 关闭出口唯一：✕ / 点遮罩 / footer 按钮 / 外部调 close，全部收敛到同一个 close，
 * 所以 onClose 只会触发一次。confirmDialog 与 promptDialog 靠它兜底 resolve，
 * 避免「用户点弹窗外关闭」时 Promise 永远挂起、调用方 await 卡死。
 */
export function openModal({ title, body = '', onMount, footer = [], width, onClose }) {
  const root = document.getElementById('modalRoot');
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  mask.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-head"><span>${esc(title)}</span>
        <button class="icon-btn" data-close aria-label="关闭">✕</button></div>
      <div class="modal-body"></div>
      ${footer.length ? '<div class="modal-foot"></div>' : ''}
    </div>`;
  if (width) mask.querySelector('.modal').style.maxWidth = width;
  // 关闭按钮的图标也走统一图标库（禁止 emoji、也禁止在这里写死 svg）
  mask.querySelector('[data-close]').innerHTML = icon('close', { size: 20 });

  const bodyEl = mask.querySelector('.modal-body');
  bodyEl.innerHTML = body;
  enhanceFieldChecks(bodyEl);
  const foot = mask.querySelector('.modal-foot');

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    activeClosers.delete(close);
    mask.remove();
    unlockBodyScroll();
    if (onClose) onClose();
  };
  activeClosers.add(close);
  lockBodyScroll();

  // 只在外层空白处"点一下"才关闭；若按下时点在弹窗内、拖到窗外松手，
  // 不当作关闭（避免拖拽/选文字时误关弹窗）
  let downInside = false;
  mask.addEventListener('pointerdown', (e) => { downInside = e.target !== mask; });
  mask.addEventListener('click', (e) => {
    if (e.target === mask && !downInside) close();
  });
  mask.querySelector('[data-close]').addEventListener('click', close);

  if (foot) for (const f of footer) {
    const btn = document.createElement('button');
    btn.className = `btn ${f.class || ''}`;
    if (f.hold) {
      // DawnUI Hold to Confirm：按住 0.8 秒才触发，松手即取消
      btn.classList.add('hold-btn');
      btn.innerHTML = `<span class="hold-label"></span><span class="hold-fill"></span><span class="hold-hint">按住</span>`;
      btn.querySelector('.hold-label').textContent = f.text;
      const holdMs = f.holdMs || 800;
      let raf = 0, timer = 0, startTs = 0, active = false, fired = false;
      const reset = () => {
        active = false; cancelAnimationFrame(raf); clearTimeout(timer);
        btn.classList.remove('holding'); btn.style.setProperty('--hp', '0');
      };
      const tick = () => {
        const p = Math.min(1, (performance.now() - startTs) / holdMs);
        btn.style.setProperty('--hp', p.toFixed(3));
        if (p < 1 && active) raf = requestAnimationFrame(tick);
      };
      const start = (ev) => {
        if (ev) ev.preventDefault();
        if (active || fired) return;
        active = true; startTs = performance.now();
        btn.classList.add('holding');
        raf = requestAnimationFrame(tick);
        timer = setTimeout(() => {
          if (!active) return;
          active = false; fired = true;
          btn.classList.remove('holding'); btn.classList.add('held');
          if (f.onClick) f.onClick(close); else close();
        }, holdMs);
      };
      btn.addEventListener('pointerdown', start);
      ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, () => { if (!fired) reset(); }));
      btn.addEventListener('keydown', (e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); start(); }
      });
      btn.addEventListener('keyup', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !fired) reset(); });
      btn.addEventListener('click', (e) => e.preventDefault());
    } else {
      btn.textContent = f.text;
      btn.addEventListener('click', () => f.onClick ? f.onClick(close) : close());
    }
    foot.appendChild(btn);
  }

  root.appendChild(mask);
  if (onMount) onMount(bodyEl, close);
  return close;
}

/** 关闭当前所有弹窗（视图切换 / 操作后跳转时用，替代直接 remove DOM 节点） */
export function closeAllModals() {
  [...activeClosers].forEach((close) => close());
}

/** 删除确认的碎纸退场：把当前弹窗切成 8 条横片落下，再走原 close */
function shredModalElement(el, done) {
  if (!el || !el.getBoundingClientRect) { if (done) done(); return; }
  const rect = el.getBoundingClientRect();
  const N = 8;
  const wrap = document.createElement('div');
  wrap.className = 'shred-wrap';
  Object.assign(wrap.style, {
    position: 'fixed', left: rect.left + 'px', top: rect.top + 'px',
    width: rect.width + 'px', height: rect.height + 'px',
    zIndex: '9999', pointerEvents: 'none',
  });
  for (let i = 0; i < N; i++) {
    const strip = document.createElement('div');
    strip.className = 'shred-strip';
    Object.assign(strip.style, {
      position: 'absolute', left: '0', top: '0', width: '100%', height: '100%',
      clipPath: `inset(${((i * 100) / N).toFixed(3)}% 0 ${(((N - 1 - i) * 100) / N).toFixed(3)}% 0)`,
    });
    const clone = el.cloneNode(true);
    Object.assign(clone.style, { position: 'absolute', left: '0', top: '0', width: rect.width + 'px', height: rect.height + 'px', maxWidth: 'none', margin: '0', boxShadow: 'none' });
    strip.appendChild(clone);
    wrap.appendChild(strip);
  }
  el.style.visibility = 'hidden';
  document.body.appendChild(wrap);
  requestAnimationFrame(() => {
    wrap.querySelectorAll('.shred-strip').forEach((s, i) => {
      const dir = i % 2 ? 1 : -1;
      s.style.transition = `transform .55s cubic-bezier(.3,.1,.5,1) ${(i * 0.025).toFixed(3)}s, opacity .5s ease ${(i * 0.025).toFixed(3)}s`;
      s.style.transform = `translate(${dir * (4 + i * 2)}px, ${20 + i * 13}px) rotate(${dir * (0.6 + i * 0.45)}deg)`;
      s.style.opacity = '0';
    });
  });
  setTimeout(() => { wrap.remove(); if (done) done(); }, 680);
}

/** 危险操作二次确认（FR-SET-08 / 恢复 / 清空示例数据） */
export function confirmDialog({ title = '确认操作', message, danger = true, okText = '确认' }) {
  const isDelete = danger && /删除|清空|移除|作废/.test(`${okText} ${title} ${message || ''}`);
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => { if (!settled) { settled = true; resolve(val); } };
    openModal({
      title,
      body: `<p style="margin:4px 0 0">${esc(message)}</p>`,
      footer: [
        // 先 done 再 close：close 会触发 onClose 里的兜底 done(false)，
        // settled 保证「先落地的结果」胜出，不会把 true 覆盖回 false
        { text: '取消', class: '', onClick: (close) => { done(false); close(); } },
        {
          text: okText,
          class: danger ? 'btn-danger' : 'btn-primary',
          hold: isDelete,
          holdMs: 800,
          onClick: (close) => {
            if (isDelete) {
              const modalEl = document.querySelector('#modalRoot .modal-mask:last-child .modal');
              shredModalElement(modalEl, () => { done(true); close(); });
            } else {
              done(true);
              close();
            }
          },
        },
      ],
      onClose: () => done(false),
    });
  });
}

/**
 * 单输入框弹窗：替代浏览器原生 prompt。
 * 返回 Promise<string|null> —— 确定得到 trim 后的文本；取消 / ✕ / 点遮罩得到 null。
 * validate(v) 返回非空字符串则拦截提交，并把该文案显示在输入框下方（弹窗不关闭）。
 */
export function promptDialog({
  title = '请输入', label = '', value = '', placeholder = '',
  okText = '确定', maxlength = 60, validate,
} = {}) {
  return new Promise((resolve) => {
    let inputEl = null;
    let errEl = null;
    let settled = false;
    const done = (val) => { if (!settled) { settled = true; resolve(val); } };

    const trySubmit = (close) => {
      const v = (inputEl.value || '').trim();
      if (!v) { errEl.textContent = '不能为空'; inputEl.focus(); return; }
      const msg = validate ? validate(v) : '';
      if (msg) { errEl.textContent = msg; inputEl.focus(); return; }
      done(v);
      close();
    };

    openModal({
      title,
      body: `<div class="form-row">
          ${label ? `<label>${esc(label)}</label>` : ''}
          <input class="input" data-pd-input maxlength="${maxlength}"
                 value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off">
        </div>
        <div data-pd-err style="min-height:18px;font-size:14.5px;color:var(--red)"></div>`,
      onMount(bodyEl, close) {
        inputEl = bodyEl.querySelector('[data-pd-input]');
        errEl = bodyEl.querySelector('[data-pd-err]');
        inputEl.focus();
        inputEl.select();
        // 回车 = 确定，保留原生 prompt 的肌肉记忆
        inputEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); trySubmit(close); }
        });
      },
      footer: [
        { text: '取消', class: '', onClick: (close) => { done(null); close(); } },
        { text: okText, class: 'btn-primary', onClick: (close) => trySubmit(close) },
      ],
      onClose: () => done(null),
    });
  });
}
