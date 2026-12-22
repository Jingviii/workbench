'use strict';

// Toast 轻提示 —— 顶部居中堆叠（DawnUI「通知堆叠」思路重写）
// 新通知从上方落入，最多同时保留 3 条；旧的自动退场，点击可立即关闭。
// 对外仍只有 toast(msg, type) 与 err(msg)，调用方不用改。

import { icon } from '../icons.js';

const MAX_VISIBLE = 3;

function stackEl() {
  let box = document.getElementById('toastStack');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toastStack';
    box.setAttribute('aria-live', 'polite');
    document.body.appendChild(box);
  }
  return box;
}

function toastIcon(type) {
  return type === 'err'
    ? icon('alert', { size: 13, stroke: 2.2 })
    : icon('check', { size: 13, stroke: 2.6 });
}

function dismiss(el) {
  if (!el || el.classList.contains('leaving')) return;
  el.classList.add('leaving');
  setTimeout(() => el.remove(), 220);
}

export function toast(msg, type = 'ok') {
  const box = stackEl();
  const el = document.createElement('div');
  const isErr = type === 'err';
  const life = isErr ? 4200 : 2400;
  el.className = `toast t-${isErr ? 'err' : 'ok'}`;
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="toast-ic">${toastIcon(isErr ? 'err' : 'ok')}</span>`
    + `<span class="toast-msg"></span>`
    + `<span class="toast-bar" style="animation-duration:${life}ms"></span>`;
  el.querySelector('.toast-msg').textContent = String(msg ?? '');
  el.addEventListener('click', () => dismiss(el));
  box.appendChild(el);

  // 超过上限：把最早的挤出去（先退场再删）
  const alive = [...box.querySelectorAll('.toast:not(.leaving)')];
  if (alive.length > MAX_VISIBLE) {
    alive.slice(0, alive.length - MAX_VISIBLE).forEach(dismiss);
  }
  el._timer = setTimeout(() => dismiss(el), life);
  return el;
}

export const err = (msg) => toast(msg, 'err');
