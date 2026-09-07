'use strict';

// Modal 弹窗（表单/确认统一用它）

import { esc } from '../util/dom.js';

/**
 * openModal({ title, body(html), onMount(bodyEl), footer: [{text, class, onClick(close)}], width })
 * 返回 close 函数
 */
export function openModal({ title, body = '', onMount, footer = [], width }) {
  const root = document.getElementById('modalRoot');
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  mask.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-head"><span>${esc(title)}</span>
        <button class="icon-btn" data-close aria-label="关闭">✕</button></div>
      <div class="modal-body"></div>
      <div class="modal-foot"></div>
    </div>`;
  if (width) mask.querySelector('.modal').style.maxWidth = width;
  // 关闭按钮用 SVG 而非字符（禁止 emoji 当图标）
  mask.querySelector('[data-close]').innerHTML =
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" width="20" height="20"><path d="M6 6l12 12M18 6L6 18"/></svg>`;

  const bodyEl = mask.querySelector('.modal-body');
  bodyEl.innerHTML = body;
  const foot = mask.querySelector('.modal-foot');

  const close = () => mask.remove();
  // 只在外层空白处"点一下"才关闭；若按下时点在弹窗内、拖到窗外松手，
  // 不当作关闭（避免拖拽/选文字时误关弹窗）
  let downInside = false;
  mask.addEventListener('pointerdown', (e) => { downInside = e.target !== mask; });
  mask.addEventListener('click', (e) => {
    if (e.target === mask && !downInside) close();
  });
  mask.querySelector('[data-close]').addEventListener('click', close);

  for (const f of footer) {
    const btn = document.createElement('button');
    btn.className = `btn ${f.class || ''}`;
    btn.textContent = f.text;
    btn.addEventListener('click', () => f.onClick ? f.onClick(close) : close());
    foot.appendChild(btn);
  }

  root.appendChild(mask);
  if (onMount) onMount(bodyEl, close);
  return close;
}

/** 危险操作二次确认（FR-SET-08 / 恢复 / 清空示例数据） */
export function confirmDialog({ title = '确认操作', message, danger = true, okText = '确认' }) {
  return new Promise((resolve) => {
    openModal({
      title,
      body: `<p style="margin:4px 0 0">${esc(message)}</p>`,
      footer: [
        { text: '取消', class: '', onClick: (close) => { close(); resolve(false); } },
        { text: okText, class: danger ? 'btn-danger' : 'btn-primary', onClick: (close) => { close(); resolve(true); } },
      ],
    });
  });
}
