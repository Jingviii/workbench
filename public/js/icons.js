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
  grip: '<circle cx="9" cy="7" r="1.15" fill="currentColor" stroke="none"/><circle cx="15" cy="7" r="1.15" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.15" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.15" fill="currentColor" stroke="none"/><circle cx="9" cy="17" r="1.15" fill="currentColor" stroke="none"/><circle cx="15" cy="17" r="1.15" fill="currentColor" stroke="none"/>',
  folder: 'M3.6 8.1A2.1 2.1 0 0 1 5.7 6h4.1l1.9 2.1h6.6a2.1 2.1 0 0 1 2.1 2.1v7.3a2.1 2.1 0 0 1-2.1 2.1H5.7a2.1 2.1 0 0 1-2.1-2.1V8.1z',
  folderOpen: 'M3.6 9.2V7.9A2.1 2.1 0 0 1 5.7 5.8h4l1.8 2h5.8a2.1 2.1 0 0 1 2.1 2.1v1.3M4.8 10.2h15.6a1.4 1.4 0 0 1 1.36 1.74l-1.4 6.1a2.1 2.1 0 0 1-2.05 1.62H5.9a2.1 2.1 0 0 1-2.05-1.62l-1.4-6.1A1.4 1.4 0 0 1 4.8 10.2z',
  lock: '<rect x="5" y="10.4" width="14" height="10" rx="2.4"/><path d="M8 10.4V7.8a4 4 0 0 1 8 0v2.6"/><circle cx="12" cy="15.4" r="1.1" fill="currentColor" stroke="none"/>',
  monitor: '<rect x="3.6" y="4.4" width="16.8" height="10.4" rx="3"/><path d="M12 14.8v3.1M7 20.1h10"/><path d="M7.4 8.9h4.3M7.4 11.7h2.7"/><circle cx="16" cy="9" r="1.15" fill="currentColor" stroke="none"/>',
  dashboard: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>',
  sofa: 'M5 11V8.2A2.2 2.2 0 0 1 7.2 6h9.6A2.2 2.2 0 0 1 19 8.2V11M3.6 12.8a2.2 2.2 0 0 1 4.4 0v2h8v-2a2.2 2.2 0 0 1 4.4 0v3.6a2 2 0 0 1-2 2H5.6a2 2 0 0 1-2-2v-3.6zM7.2 18.4v1.8M16.8 18.4v1.8',
  home: 'M3.8 10.6 12 4l8.2 6.6V18.8a1.7 1.7 0 0 1-1.7 1.7h-4.3v-5.1a2.2 2.2 0 0 0-4.4 0v5.1H5.5a1.7 1.7 0 0 1-1.7-1.7v-8.2z',
  plan: 'M7 3.2v2.6M17 3.2v2.6M4 8.6h16M6.2 5.4h11.6A1.8 1.8 0 0 1 19.6 7.2v11.6a1.8 1.8 0 0 1-1.8 1.8H6.2a1.8 1.8 0 0 1-1.8-1.8V7.2a1.8 1.8 0 0 1 1.8-1.8zM8.3 13l2.4 2.4 4.9-4.9',
  projects: 'M3.6 8.1A2.1 2.1 0 0 1 5.7 6h4.1l1.9 2.1h6.6a2.1 2.1 0 0 1 2.1 2.1v7.3a2.1 2.1 0 0 1-2.1 2.1H5.7a2.1 2.1 0 0 1-2.1-2.1V8.1zM8 11.8h8M8 15h4.8',
  fees: '<path d=\"M6.4 3.6h11.2A1.4 1.4 0 0 1 19 5v15.3l-2.4-1.4-2.3 1.4-2.3-1.4L9.7 20.3 7.4 18.9 5 20.3V5a1.4 1.4 0 0 1 1.4-1.4z\"/><path d=\"M8.8 8h6.4M8.8 11.5h6.4M8.8 15h3.8\"/>',
  settings: '<circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M12 2.8v2.4M12 18.8v2.4M4.2 7.5l2.1 1.2M17.7 15.3l2.1 1.2M4.2 16.5l2.1-1.2M17.7 8.7l2.1-1.2\"/><circle cx=\"12\" cy=\"12\" r=\"6.8\"/>',
  logout: 'M15 12H4m0 0 3.5-3.5M4 12l3.5 3.5M10 4h8a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-8',
  menu: 'M4 7h16M4 12h16M4 17h16',
  panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/><path d="M15 9l-3 3 3 3"/>',
  plus: 'M12 5v14M5 12h14',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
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
  eyeOff: 'M3 3l18 18M10.6 5.2A10.8 10.8 0 0 1 12 5c6.5 0 10 7 10 7a18.4 18.4 0 0 1-3.1 4.1M6.2 6.4A18.7 18.7 0 0 0 2 12s3.5 7 10 7a10.5 10.5 0 0 0 4.4-.9M9.9 9.9a3 3 0 0 0 4.2 4.2',
  money: '<rect x=\"3.5\" y=\"6\" width=\"17\" height=\"12\" rx=\"2.6\"/><path d=\"M3.5 10h17M15.6 14h1.8\"/>',
  clock: '<circle cx=\"12\" cy=\"13.2\" r=\"7.8\"/><path d=\"M12 9.2v4.2l2.7 1.6M9.6 3h4.8M12 3v2.4\"/>',
  doc: 'M8 4h8l4 4v12H8zM8 4v4h8M11 12h6M11 16h6',
  alert: 'M12 3 2.5 20h19L12 3zM12 9.5V14M12 17.2v.3',
  bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8M13.73 21a2 2 0 0 1-3.46 0',
  refresh: 'M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6',
  back: 'M14 6l-6 6 6 6',
  // 生活类占位图标
  fitness: 'M6.5 6.5 17.5 17.5M3 9l3 3-3 3M21 9l-3 3 3 3M9 3l3 3 3-3M9 21l3-3 3 3',
  food: 'M4.2 9h15.6l-1.3 9.1a2.2 2.2 0 0 1-2.2 1.9H7.7a2.2 2.2 0 0 1-2.2-1.9L4.2 9zM8.4 9V7.2a3.6 3.6 0 0 1 7.2 0V9M9.2 12.4v4M14.8 12.4v4',
  supplies: 'M4.2 9h15.6l-1.3 9.1a2.2 2.2 0 0 1-2.2 1.9H7.7a2.2 2.2 0 0 1-2.2-1.9L4.2 9zM8.4 9V7.2a3.6 3.6 0 0 1 7.2 0V9M9.2 12.4v4M14.8 12.4v4',
  equipment: '<rect x="4.8" y="3.4" width="14.4" height="17.2" rx="2.6"/><path d="M4.8 9.3h14.4M8.4 6.2v1.1M8.4 12.1v3.3"/>',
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
  tools: '<path d=\"M4 7.2h7.6M17.4 7.2H20M4 16.8h2.6M11.4 16.8H20\"/><circle cx=\"14.4\" cy=\"7.2\" r=\"2.4\"/><circle cx=\"9\" cy=\"16.8\" r=\"2.4\"/>',
  // 家居设备分类图标（家电 / 暖通 / 水暖 / 电子 / 工具 / 户外）
  fridge: '<rect x="6" y="3.2" width="12" height="17.6" rx="2.4"/><path d="M6 10h12M9 6.3v1.8M9 13.1v2.4"/>',
  ac: '<rect x="3.4" y="5.2" width="17.2" height="7.8" rx="2.4"/><path d="M6.4 10.4h11.2"/><path d="M8 16c0 1.6-.9 2.6-2.3 3.2M12 16c0 2-.5 3.1-1.1 4.1M16 16c0 1.6.9 2.6 2.3 3.2"/>',
  droplet: 'M12 3.4S6 9.4 6 13.9a6 6 0 0 0 12 0C18 9.4 12 3.4 12 3.4z',
  phone: '<rect x="7" y="2.8" width="10" height="18.4" rx="2.5"/><path d="M10.5 18.4h3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.8v2.4M12 18.8v2.4M4.2 7.5l2.1 1.2M17.7 15.3l2.1 1.2M4.2 16.5l2.1-1.2M17.7 8.7l2.1-1.2M2.8 12h2.4M18.8 12h2.4"/>',
  wrench: '<path d="M14.5 6.5a4.2 4.2 0 0 0-5.3 5.3L4 17l3 3 5.2-5.2a4.2 4.2 0 0 0 5.3-5.3l-2.6 2.6-2.2-.4-.4-2.2 2.2-2.4z"/>',
  custom: '<path d="M4.2 5.6v6.1c0 .5.2 1 .6 1.4l6.9 6.9a2 2 0 0 0 2.8 0l5.1-5.1a2 2 0 0 0 0-2.8L12.7 5.2a2 2 0 0 0-1.4-.6H5.2a1 1 0 0 0-1 1z"/><circle cx="8.3" cy="8.9" r="1.2"/>',
  calculator: '<rect x="5" y="3.5" width="14" height="17" rx="2.2"/><path d="M8 7.5h8M8 11.5h2M12 11.5h2M16 11.5h.01M8 15.5h2M12 15.5h2M16 15.5h.01"/><path d="M8 18.5h6"/>',
  percent: '<path d="M19 5 5 19"/><circle cx="7.5" cy="7.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/>',
  notes: '<rect x=\"5\" y=\"3.5\" width=\"14\" height=\"17\" rx=\"2.6\"/><path d=\"M9 3.5v17M12.4 8h3.8M12.4 11.6h3.8\"/>',
  passwords: '<circle cx=\"7.8\" cy=\"15.8\" r=\"3.8\"/><path d=\"M10.7 13.4 19 5M15.7 8.3l2.6 2.6M13.3 10.7l2 2\"/><circle cx=\"7.8\" cy=\"15.8\" r=\".7\" fill=\"currentColor\" stroke=\"none\"/>',
  links: 'M7.2 3.8h9.6a1.6 1.6 0 0 1 1.6 1.6V20l-6.4-4.1L5.6 20V5.4a1.6 1.6 0 0 1 1.6-1.6z',
  // 生活 / 休闲 / 日历类（2026-09-13 从三个 view 的本地表收归到这里）
  dumbbell: 'M6.5 7.5v9M17.5 7.5v9M3 9.5v5M21 9.5v5M6.5 12h11',
  chevL: 'M15 6l-6 6 6 6',
  chevR: 'M9 6l6 6-6 6',
  cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/>',
  archive: '<path d="M4 5h16v4H4zM5 9h14v10H5z"/><path d="M10 13h4"/>',
  run: '<circle cx="14.5" cy="4.5" r="1.8"/><path d="M8 21l2.5-5 3 2 1.5 3M9.5 12l2-3 2.5 1M9 16c-2-1-4-1-6-1M12.5 9c1.5 0 2.5-1 3.5-2l2 2-2 2.5"/>',
  flame: 'M12 3c1 3-1 4.5-1 7a3.5 3.5 0 0 0 7 .5c1.3 1.6 2 3.4 2 5.5A8 8 0 1 1 6 11c.6 1.8 2 3 3 3-1-4 1-7 3-11z',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.2 1 5.8L12 17l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5z',
  car: '<path d="M4 11.7 5.5 7.5A2 2 0 0 1 7.4 6.2h9.2a2 2 0 0 1 1.9 1.3L20 11.7"/><path d="M3.8 11.7h16.4v3.6a1.4 1.4 0 0 1-1.4 1.4h-1.2M6.4 16.7H4.8a1.4 1.4 0 0 1-1.4-1.4v-3.6"/><circle cx="7.2" cy="16.7" r="1.5"/><circle cx="16.8" cy="16.7" r="1.5"/><path d="M8.7 16.7h6.6"/>',
  medal: '<circle cx="12" cy="9" r="5.5"/><path d="M8.5 13.5L7 21l5-2.5L17 21l-1.5-7.5"/>',
  shield: '<path d="M12 3.5 5.5 6v5.4c0 4 2.7 7.1 6.5 9.1 3.8-2 6.5-5.1 6.5-9.1V6L12 3.5z"/><path d="M9 12.2l2.1 2.1 4-4.1"/>',
  users: '<circle cx="9" cy="8.2" r="3"/><path d="M3.6 19c0-3 2.4-5.1 5.4-5.1s5.4 2.1 5.4 5.1"/><path d="M15.2 5.7a2.8 2.8 0 0 1 0 5.2"/><path d="M16.8 14.1c2.3.6 3.6 2.4 3.6 4.9"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  // 计划视图（原 plan.js 的本地表 I）用到的四个
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 1116 0z"/><circle cx="12" cy="10" r="3"/>',
  chevD: 'M6 9l6 6 6-6',
  chevU: 'M6 15l6-6 6 6',
  arrowLeft: 'M19 12H5M11 18l-6-6 6-6',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
};
const FILLED = new Set();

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
