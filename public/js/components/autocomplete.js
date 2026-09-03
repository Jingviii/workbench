'use strict';

// 自动补全（FR-PRJ-10 项目区域 / FR-SET-05 单位）
// 候选来自接口 /api/projects/autocomplete，允许直接输入新值（不强制选择）

import { api } from '../api.js';
import { esc } from '../util/dom.js';

export function attachAutocomplete(input, { field, extra = {} }) {
  let listEl = null;
  let items = [];
  let active = -1;

  const close = () => { if (listEl) { listEl.remove(); listEl = null; active = -1; } };

  const render = () => {
    if (!listEl) return;
    listEl.innerHTML = items.length
      ? items.map((v, i) => `<div class="ac-item${i === active ? ' active' : ''}" data-i="${i}">${esc(v)}</div>`).join('')
      : '';
    listEl.style.display = items.length ? 'block' : 'none';
  };

  listEl = document.createElement('div');
  listEl.className = 'ac-list';
  listEl.style.cssText = 'position:absolute;display:none;z-index:60;background:#fff;border:1px solid #E3E6EA;border-radius:10px;box-shadow:0 4px 14px rgba(16,24,40,.12);max-height:200px;overflow:auto;min-width:200px;';
  listEl.addEventListener('mousedown', (e) => {
    const item = e.target.closest('.ac-item');
    if (!item) return;
    input.value = items[Number(item.dataset.i)];
    input.dispatchEvent(new Event('change', { bubbles: true }));
    close();
  });
  document.body.appendChild(listEl);

  const move = () => {
    const r = input.getBoundingClientRect();
    listEl.style.left = `${r.left + window.scrollX}px`;
    listEl.style.top = `${r.bottom + window.scrollY + 4}px`;
    listEl.style.width = `${r.width}px`;
  };

  let timer = null;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = input.value.trim();
      if (!q) { close(); return; }
      try {
        const usp = new URLSearchParams({ field, q, ...extra });
        const res = await api(`/api/projects/autocomplete?${usp}`);
        items = res.items || [];
        active = -1;
        move(); render();
      } catch { close(); }
    }, 180);
  });
  input.addEventListener('blur', () => setTimeout(close, 140));
  input.addEventListener('keydown', (e) => {
    if (!listEl || !items.length) return;
    if (e.key === 'ArrowDown') { active = Math.min(active + 1, items.length - 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(active - 1, 0); render(); e.preventDefault(); }
    else if (e.key === 'Enter' && active >= 0) { input.value = items[active]; close(); e.preventDefault(); }
  });
  window.addEventListener('resize', close, { once: true });
}
