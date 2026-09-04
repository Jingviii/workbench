// 内联 SVG 图标库 —— 禁止 emoji 当图标（开发计划 1.1）
const P = {
  home: 'M4 11.5 12 4l8 7.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1v-8.5z',
  plan: 'M7 3v2M17 3v2M3.5 8.5h17M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 13l2.5 2.5L16 10',
  projects: 'M4 5h16v14H4zM4 9.5h16M9.5 9.5V19',
  fees: 'M3.5 7h17M3.5 12h17M3.5 17h9M17 13.5v7M13.5 17h7',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6h.09A1.7 1.7 0 0 0 10 3.05V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z',
  logout: 'M15 12H4m0 0 3.5-3.5M4 12l3.5 3.5M10 4h8a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-8',
  menu: 'M4 7h16M4 12h16M4 17h16',
  plus: 'M12 5v14M5 12h14',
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
};
const FILLED = new Set(['home']);

export function icon(name) {
  const d = P[name];
  if (!d) return '';
  const fill = FILLED.has(name) ? 'currentColor' : 'none';
  return `<svg viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
}

/** 把 HTML 中 data-ic 占位替换为真实图标 */
export function hydrateIcons(root = document) {
  root.querySelectorAll('[data-ic]').forEach((el) => {
    el.innerHTML = icon(el.dataset.ic);
  });
}
