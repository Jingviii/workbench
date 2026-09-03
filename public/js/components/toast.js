'use strict';

// Toast 轻提示

let timer = null;

export function toast(msg, type = 'ok') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast${type === 'err' ? ' err' : ''}`;
  clearTimeout(timer);
  timer = setTimeout(() => el.classList.add('hidden'), type === 'err' ? 4200 : 2400);
}

export const err = (msg) => toast(msg, 'err');
