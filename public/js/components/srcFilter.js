'use strict';

import { esc } from '../util/dom.js';
import { icon } from '../icons.js';

// 来源多选筛选面板（项目台账 / 费用台账共用）
//
// 两个历史坑，改这里前务必先读：
// 1) 面板必须挂在 document.body 上，不能用 absolute 留在 .src-wrap 里。
//    原因：.card:hover 有 transform，任何带 transform 的祖先都会变成 position:fixed 的
//    定位参照物，面板就会被钉进卡片内部（表现为"出现在页面中间"），鼠标进出卡片时
//    transform 生效/失效 → 面板来回跳。挂到 body 同时也解决手机端横向滚动容器裁剪问题。
// 2) document 上的"点外部关闭"监听只能注册一次，且要判断"当前激活的那个 wrap"。
//    旧写法每次 render 都 addEventListener，闭包里攥着已被替换掉的旧 DOM，
//    旧闭包判断 contains() 必然 false → 把展开标记置为 false → 勾选项后面板自己消失。

const PANEL_MIN_W = 280;
let boundDoc = false;          // document 监听是否注册过
let active = null;             // 当前打开的面板：{ wrap, btn, panel, onClose }

function place(btn, panel) {
  const r = btn.getBoundingClientRect();
  const gap = 6;
  panel.style.position = 'fixed';
  panel.style.marginTop = '0';
  const maxLeft = Math.max(8, window.innerWidth - PANEL_MIN_W - 8);
  panel.style.left = Math.max(8, Math.min(r.left, maxLeft)) + 'px';
  // 下方空间不够时不硬上翻到屏幕顶：优先下方并限高滚动；上方确实更宽裕才上翻
  const below = window.innerHeight - r.bottom - gap - 10;
  const above = r.top - gap - 10;
  const goUp = below < 220 && above > below;
  panel.style.maxHeight = Math.max(160, Math.min(Math.round(window.innerHeight * 0.7), goUp ? above : below)) + 'px';
  if (goUp) {
    const h = Math.min(panel.scrollHeight || 0, above);
    panel.style.top = Math.max(8, r.top - h - gap) + 'px';
  } else {
    panel.style.top = (r.bottom + gap) + 'px';
  }
}

function closeActive() {
  if (!active) return;
  active.panel.hidden = true;
  if (active.wrap) active.wrap.classList.remove('open');
  if (active.btn) active.btn.setAttribute('aria-expanded', 'false');
  if (active.onClose) active.onClose();
  active = null;
}

if (typeof document !== 'undefined' && !boundDoc) {
  boundDoc = true;
  document.addEventListener('click', (e) => {
    if (!active) return;
    if (active.panel.contains(e.target) || active.btn.contains(e.target)) return;
    closeActive();
  });
  // 滚动/改窗口尺寸时跟着按钮重新定位（不关闭，避免"一滚就没了"）
  // 前端测试桩里可能没有 window，务必判空（否则模块一 import 就炸）
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const reposition = () => { if (active) place(active.btn, active.panel); };
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
  }
}

/** 面板挂到 body 上：彻底躲开祖先 transform 与滚动容器裁剪 */
function detachPanel(panel) {
  // 测试桩里没有真实 DOM，直接跳过（不影响渲染冒烟）
  if (typeof document === 'undefined' || !document.body || !panel) return;
  if (panel.parentNode === document.body) return;
  document.body.appendChild(panel);
}

/** 清掉上一次渲染遗留的浮层（面板已脱离页面 DOM，innerHTML 重建时不会被回收） */
function clearStalePanels() {
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
  document.querySelectorAll('body > [data-srcpanel]').forEach((p) => p.remove());
}

/**
 * 绑定一个来源筛选面板
 * @param {object} o
 * @param {HTMLElement} o.wrap   含 [data-srctoggle] 与 [data-srcpanel] 的容器（render 后是新元素，需重新调用）
 * @param {boolean}     o.open   是否保持展开（重渲染后恢复用）
 * @param {() => void}  o.onToggle   展开/收起变化时回调（用于把展开状态存到模块级变量）
 * @param {() => void}  o.onChange   勾选项变化后回调（通常是重新拉数据 + 重渲染）
 */
export function bindSrcFilter({ wrap, open = false, onToggle, onChange }) {
  if (!wrap) return;
  const btn = wrap.querySelector('[data-srctoggle]');
  const panel = wrap.querySelector('[data-srcpanel]');
  if (!btn || !panel) return;
  clearStalePanels();
  detachPanel(panel);

  const self = { wrap, btn, panel, onClose: () => { if (onToggle) onToggle(false); } };

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const willOpen = active !== self ? true : false;
    // 先关掉别的面板（同一页面可能有多个），再决定自己开不开
    if (active && active !== self) closeActive();
    if (!willOpen) { closeActive(); return; }
    panel.hidden = false;
    place(btn, panel);
    wrap.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    active = self;
    if (onToggle) onToggle(true);
  });

  if (open) {
    panel.hidden = false;
    place(btn, panel);
    wrap.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    active = self;
  } else {
    panel.hidden = true;
  }

  // 注意：下面一律用 panel 查询，不能用 wrap —— 面板已经挂到 body 上了，
  // 用 wrap.querySelectorAll 会什么都找不到（表现就是"点勾选没反应"）。
  // 类别行展开/收起具体名称
  panel.querySelectorAll('[data-caret]').forEach((c) => c.addEventListener('click', (e) => {
    e.stopPropagation();
    const names = panel.querySelector(`[data-srccat="${CSS.escape(c.dataset.caret)}"] .src-names`);
    if (names) { names.hidden = !names.hidden; c.textContent = names.hidden ? '▸' : '▾'; }
  }));

  // 「来源：全部」= 清空 + 关闭面板（唯一会自动收起面板的选项）
  const allBtn = panel.querySelector('[data-srcall]');
  if (allBtn) allBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (onChange) onChange({ clear: true });
    closeActive();
  });

  // 点类别行 = 全选/全不选该类别下的名称；不关闭面板，方便连续多选
  // stopPropagation 阻止冒泡到 document 的"点外部关闭"监听，避免被误关
  panel.querySelectorAll('[data-srccat]').forEach((cat) => cat.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target.closest('.src-names')) return;   // 勾具体名称时不算点类别
    const names = JSON.parse(cat.dataset.srcnames || '[]');
    if (onChange) onChange({ toggleCat: names });
  }));

  // 勾选单个名称：change 不冒泡 click，天然不会触发"点外部关闭"，保持展开
  panel.querySelectorAll('[data-srcname]').forEach((cb) => cb.addEventListener('change', () => {
    if (onChange) onChange({ toggleName: cb.dataset.srcname, checked: cb.checked });
  }));
}

/**
 * 生成面板 HTML（类别 + 名称多选）
 * @param {object} o
 * @param {string[]} o.names          全部来源名称
 * @param {object}   o.catOf          名称 -> 类别 映射（必须是后端全量映射，否则一筛选就变「未分类」）
 * @param {string[]} o.selected       已选名称
 */
export function srcFilterHtml({ names = [], catOf = {}, selected = [] }) {
  const byCat = {};
  names.forEach((s) => { const c = catOf[s] || '未分类'; (byCat[c] = byCat[c] || []).push(s); });
  const cats = Object.keys(byCat).sort();
  const items = cats.map((c) => {
    const ns = byCat[c] || [];
    const allSel = ns.length && ns.every((s) => selected.includes(s));
    return `<div class="src-cat" data-srccat="${esc(c)}" data-srcnames='${JSON.stringify(ns).replace(/'/g, '&#39;')}'>
      <div class="src-cat-head">
        <span class="src-cb ${allSel ? 'on' : ''}">${allSel ? '✓' : ''}</span>来源：${esc(c)} <span class="src-count">${ns.length} 个</span>
        <span class="src-caret" data-caret="${esc(c)}">▾</span>
      </div>
      <div class="src-names">${ns.map((s) => `<label title="${esc(s)}"><input type="checkbox" data-srcname="${esc(s)}" ${selected.includes(s) ? 'checked' : ''}> ${esc(s)}</label>`).join('')}</div>
    </div>`;
  }).join('');
  const label = selected.length ? `已选 ${selected.length}` : '全部';
  return `<div class="src-wrap">
    <button type="button" class="filter-btn ds-btn" data-srctoggle aria-haspopup="listbox" aria-expanded="false"><span class="ds-lab">来源：${label}</span><span class="ds-chev">${icon('chevD', { size: 15, stroke: 2 })}</span></button>
    <div class="src-panel" data-srcpanel hidden>
      <div class="src-item src-all" data-srcall>来源：全部</div>
      ${items || '<div class="src-empty">暂无来源</div>'}
    </div>
  </div>`;
}

// HTML 逃逸统一用 util/dom.js 的 esc（第 3 批收敛，本文件原先自带一份等价实现）
