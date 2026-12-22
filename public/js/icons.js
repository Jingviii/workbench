// 内联 SVG 图标库 —— 禁止 emoji 当图标（开发计划 1.1）
//
// 全站图标唯一来源。禁止再在 view 里写本地 SVG 表或字面量 <svg>：
// 2026-09-13 之前 fitness / leisure / superCalendar 各自维护了一份本地 SVG 表，
// 导致 close / plus / edit / trash 等图标各有 4 份不同实现
// （线宽 1.7 vs 2、尺寸 15 vs 16、有的还少画两笔），改一处对不上另一处。
//
// 值有两种写法：
//   · 纯 path 的 d 字符串（绝大多数）
//   · 需要 rect / circle 时写完整子元素片段（cal / car / run / medal / users）
const P = {
  home: 'M4 11.5 12 4l8 7.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1v-8.5z',
  plan: 'M7 3v2M17 3v2M3.5 8.5h17M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 13l2.5 2.5L16 10',
  projects: 'M4 5h16v14H4zM4 9.5h16M9.5 9.5V19',
  fees: 'M3.5 7h17M3.5 12h17M3.5 17h9M17 13.5v7M13.5 17h7',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6h.09A1.7 1.7 0 0 0 10 3.05V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z',
  logout: 'M15 12H4m0 0 3.5-3.5M4 12l3.5 3.5M10 4h8a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-8',
  menu: 'M4 7h16M4 12h16M4 17h16',
  panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/><path d="M15 9l-3 3 3 3"/>',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  check: 'M5 13l4 4L19 7',
  close: 'M6 6l12 12M18 6L6 18',
  file: 'M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7l-4-4zM14 3v4h4',
  upload: 'M12 16V4m0 0 4 4m-4-4-4 4M4 20h16',
  download: 'M12 4v12m0 0 4-4m-4 4-4-4M4 20h16',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  edit: 'M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  money: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v10M9.5 9.5c0-1 1.1-1.8 2.5-1.8s2.5.8 2.5 1.8-1.1 1.7-2.5 2-2.5 1-2.5 2 1.1 1.8 2.5 1.8 2.5-.8 2.5-1.8',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.5 2',
  doc: 'M8 4h8l4 4v12H8zM8 4v4h8M11 12h6M11 16h6',
  alert: 'M12 3 2.5 20h19L12 3zM12 9.5V14M12 17.2v.3',
  bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8M13.73 21a2 2 0 0 1-3.46 0',
  refresh: 'M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6',
  back: 'M14 6l-6 6 6 6',
  // 生活类占位图标
  fitness: 'M6.5 6.5 17.5 17.5M3 9l3 3-3 3M21 9l-3 3 3 3M9 3l3 3 3-3M9 21l3-3 3 3',
  food: 'M4 3v8a4 4 0 0 0 4 4h0a4 4 0 0 0 4-4V3M12 3v12M6 3v3M10 3v3M17 3c-1.5 0-2.5 2-2.5 5s1 5 2.5 5M17 3v10',
  game: 'M6 8h12a3 3 0 0 1 3 3v2a4 4 0 0 1-7 2.6L13 15h-2l-1 1.6A4 4 0 0 1 3 13v-2a3 3 0 0 1 3-3zM8 11v2M7 12h2M15 12h.01M17 12h.01',
  // 超级日历（带心形的事件日历）
  calendarHeart: 'M7 3v2M17 3v2M3.5 8.5h17M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM12 17l-2.5-2.5a1.4 1.4 0 0 1 2-2l.5.5.5-.5a1.4 1.4 0 0 1 2 2L12 17z',
  // 休闲娱乐（出游地图钉）
  map: 'M9 4 3.5 6v14L9 18l6 2.5L21 18V4l-6 2.5L9 4zM9 4v14M15 6.5V21',
  // 底部分组导航
  work: 'M4 19V8a2 2 0 0 1 2-2h.5V4.5A1.5 1.5 0 0 1 8 3h8a1.5 1.5 0 0 1 1.5 1.5V6H18a2 2 0 0 1 2 2v11M4 19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2M8 6V4.5h8V6M4 13h16',
  user: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20a8 8 0 0 1 16 0',
  heart: 'M12 20s-7-4.35-9.5-8A5.7 5.7 0 0 1 12 6.5 5.7 5.7 0 0 1 21.5 12C19 15.65 12 20 12 20z',
  // 工具类
  tools: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2-2 2.5-2.5z',
  notes: 'M6 3h9l5 5v13H6zM15 3v5h5M9 13h6M9 17h4',
  passwords: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5zM12 15v2',
  links: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.5 1.5M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1.5-1.5',
  // 生活 / 休闲 / 日历类（2026-09-13 从三个 view 的本地表收归到这里）
  dumbbell: 'M6.5 7.5v9M17.5 7.5v9M3 9.5v5M21 9.5v5M6.5 12h11',
  chevL: 'M15 6l-6 6 6 6',
  chevR: 'M9 6l6 6-6 6',
  cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/>',
  archive: '<path d="M4 5h16v4H4zM5 9h14v10H5z"/><path d="M10 13h4"/>',
  run: '<circle cx="14.5" cy="4.5" r="1.8"/><path d="M8 21l2.5-5 3 2 1.5 3M9.5 12l2-3 2.5 1M9 16c-2-1-4-1-6-1M12.5 9c1.5 0 2.5-1 3.5-2l2 2-2 2.5"/>',
  flame: 'M12 3c1 3-1 4.5-1 7a3.5 3.5 0 0 0 7 .5c1.3 1.6 2 3.4 2 5.5A8 8 0 1 1 6 11c.6 1.8 2 3 3 3-1-4 1-7 3-11z',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.2 1 5.8L12 17l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5z',
  car: '<path d="M4 16l1.5-5A2 2 0 0 1 7.4 9.5h9.2a2 2 0 0 1 1.9 1.5L20 16"/><rect x="3.5" y="16" width="17" height="3" rx="1"/>',
  medal: '<circle cx="12" cy="9" r="5.5"/><path d="M8.5 13.5L7 21l5-2.5L17 21l-1.5-7.5"/>',
  users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19c1-2.6 3-4 5.5-4s4.5 1.4 5.5 4"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  // 计划视图（原 plan.js 的本地表 I）用到的四个
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 1116 0z"/><circle cx="12" cy="10" r="3"/>',
  chevD: 'M6 9l6 6 6-6',
  chevU: 'M6 15l6-6 6 6',
  arrowLeft: 'M19 12H5M11 18l-6-6 6-6',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
};
const FILLED = new Set(['home']);

/** 取图标主体：纯 d 字符串补成 <path>，已是片段则原样用 */
function iconBody(name) {
  const v = P[name];
  if (!v) return '';
  return v.includes('<') ? v : `<path d="${v}"/>`;
}

/**
 * 生成图标 SVG。
 * size / width / height 不传则不写尺寸属性（由 CSS 控制，这是绝大多数场景的现状）；
 * stroke 不传沿用 1.7。原来的本地图标表就是靠这两个参数体现差异的，
 * 所以收归后各处显式传参即可做到视觉零变化。
 */
export function icon(name, { size, width, height, stroke = 1.7 } = {}) {
  if (!P[name]) return '';
  const w = width || size;
  const h = height || size || w;
  const dim = w ? ` width="${w}" height="${h}"` : '';
  const fill = FILLED.has(name) ? 'currentColor' : 'none';
  return `<svg viewBox="0 0 24 24"${dim} fill="${fill}" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconBody(name)}</svg>`;
}

/** 把 HTML 中 data-ic 占位替换为真实图标 */
export function hydrateIcons(root = document) {
  root.querySelectorAll('[data-ic]').forEach((el) => {
    el.innerHTML = icon(el.dataset.ic);
  });
}
