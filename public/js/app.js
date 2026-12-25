'use strict';

// 前端入口：路由 + 统一刷新入口 refreshAll()（开发计划 5.2 单向架构）
// 调用方向：事件 → 改数据 → state.reload() → refreshAll() → 当前视图渲染
// 三禁令：视图 render 内部不得调用其他视图 render / 不得发请求 / 不得调 refreshAll

import { api } from './api.js';
import { state } from './state.js';
import { icon, hydrateIcons } from './icons.js';
import { initDropdowns } from './components/dropdown.js';
import { qs, qsa, esc } from './util/dom.js';
import { today } from './util/date.js';
import { solar2lunar } from './util/lunar.js';
// 模块引用一律不带 ?v= 版本号：缓存在服务端用 Cache-Control: no-cache + ETag 管理
// （见 server/index.js 的静态兜底 与 tests/asset-cache.test.js）。手写版本号既加不匀也易漏。
import { parseHash } from './router.js';
import { toast } from './components/toast.js';
import { openModal } from './components/modal.js';

import * as homeView from './views/home.js';
import * as planView from './views/plan.js';
import * as projectsView from './views/projects.js';
import * as annualView from './views/annual.js';
import * as feesView from './views/fees.js';
import * as worklogView from './views/worklog.js';
import * as projectDetailView from './views/projectDetail.js';
import * as settingsView from './views/settings.js';
import * as superCalendarView from './views/superCalendar.js';
import * as fitnessView from './views/fitness.js';
import * as leisureView from './views/leisure.js';
import * as familyView from './views/family.js';
import * as healthView from './views/health.js';
import * as notesView from './views/notes.js';
import * as passwordsView from './views/passwords.js';
import * as linksView from './views/links.js';
import * as miniView from './views/mini.js';
import * as costToolsView from './views/costTools.js';
import * as pomodoroView from './views/pomodoro.js';

const views = {
  home: homeView,
  plan: planView,
  projects: projectsView,
  annual: annualView,
  fees: feesView,
  worklog: worklogView,
  projectDetail: projectDetailView,
  settings: settingsView,
  'super-calendar': superCalendarView,
  fitness: fitnessView,
  leisure: leisureView,
  family: familyView,
  health: healthView,
  notes: notesView,
  passwords: passwordsView,
  links: linksView,
  'mini-days': miniView,
  'mini-rmb': miniView,
  'mini-pomodoro': pomodoroView,
  'mini-cost': costToolsView,
};

function renderShell() {
  const r = state.route;
  const navKey = r.name === 'projectDetail' ? 'projects' : r.name;
  // 家庭分「仪表板 / 家居 / 支出」三个入口，靠 data-nav-sub 区分高亮
  const tab = r.params && r.params.tab;
  const sub = tab === 'spend' ? 'spend' : ((tab || (r.params && r.params.id != null)) ? 'home' : 'dashboard');
  qsa('[data-nav]').forEach((a) => {
    let on = a.dataset.nav === navKey;
    if (on && a.dataset.navSub) on = a.dataset.navSub === sub;
    a.classList.toggle('active', on);
  });

  // 工作模块开关：总开关 + 子模块，全部关闭时整个「工作」分组隐藏
  const wm = state.workModules || {};
  const workOn = wm.enabled !== false;
  let anyWorkVisible = false;
  ['projects', 'annual', 'fees', 'worklog'].forEach((k) => {
    const show = workOn && wm[k] !== false;
    if (show) anyWorkVisible = true;
    qsa(`[data-work-mod="${k}"]`).forEach((a) => a.classList.toggle('hidden', !show));
  });
  qsa('[data-nav-group="work"]').forEach((g) => g.classList.toggle('hidden', !anyWorkVisible));

  // 工具分类模块开关：总开关 + 子模块；全部关闭时隐藏整个工具分组
  const tm = state.toolModules || {};
  const toolOn = tm.enabled !== false;
  const toolKeys = ['notes', 'passwords', 'links'];
  let anyToolVisible = false;
  toolKeys.forEach((k) => {
    const show = toolOn && tm[k] !== false;
    if (show) anyToolVisible = true;
    qsa(`[data-nav="${k}"]`).forEach((a) => a.classList.toggle('hidden', !show));
  });
  qsa('[data-nav-group="tool"]').forEach((g) => g.classList.toggle('hidden', !anyToolVisible));

  // 小工具模块开关：总开关 + 5 个工具；全部关闭时隐藏整个小工具分组
  const mm = state.miniModules || {};
  const miniOn = mm.enabled !== false;
  let anyMiniVisible = false;
  ['mini-days', 'mini-rmb', 'mini-pomodoro', 'mini-cost'].forEach((k) => {
    const show = miniOn && mm[k] !== false;
    if (show) anyMiniVisible = true;
    qsa(`[data-nav="${k}"]`).forEach((a) => a.classList.toggle('hidden', !show));
  });
  qsa('[data-nav-group="mini"]').forEach((g) => g.classList.toggle('hidden', !anyMiniVisible));

  // 家庭模块开关：总开关关闭时整组隐藏；子开关分别控制「家居」「支出」「健康」
  const hm = state.homeModules || {};
  const familyOn = hm.enabled !== false;
  const showHome = familyOn && hm.home !== false;
  const showSpend = familyOn && hm.spend !== false;
  const showHealth = familyOn && hm.health === true;   // 健康默认关闭
  qsa('[data-home-mod="home"]').forEach((a) => a.classList.toggle('hidden', !showHome));
  qsa('[data-home-mod="spend"]').forEach((a) => a.classList.toggle('hidden', !showSpend));
  qsa('[data-home-mod="health"]').forEach((a) => a.classList.toggle('hidden', !showHealth));
  // 仪表板不受子开关影响，整个家庭分组只跟总开关走
  qsa('[data-home-group="family"]').forEach((g) => g.classList.toggle('hidden', !familyOn));

  // 生活模块开关：总开关 + 「超级日历 / 健身 / 休闲娱乐」，全部关闭时整个分组隐藏
  const lm = state.lifeModules || {};
  const lifeOn = lm.enabled !== false;
  let anyLife = false;
  ['super-calendar', 'fitness', 'leisure'].forEach((k) => {
    const show = lifeOn && lm[k] !== false;
    if (show) anyLife = true;
    qsa(`[data-life-mod="${k}"]`).forEach((a) => a.classList.toggle('hidden', !show));
  });
  qsa('[data-nav-group="life"]').forEach((g) => g.classList.toggle('hidden', !anyLife));

  // 附件目录不可用横幅（FR-BASE-10）
  const banner = qs('#attachBanner');
  if (state.attach && state.attach.ok === false) banner.classList.remove('hidden');
  else banner.classList.add('hidden');

  applyNavOrder();
}

// 左侧分组排序：工作 / 工具 / 生活 / 家庭（设置里可调，日常与系统固定不动）
function applyNavOrder() {
  const nav = qs('.sidebar-nav');
  if (!nav) return;
  // 排序本身会搬动 DOM 节点，搬动会把 #sidebarScroll 的滚动位置弹回顶部；
  // 只有顺序真的不对时才重排，且重排前后保住滚动位置。
  const sbScroll = qs('#sidebarScroll');
  const sbTop = sbScroll ? sbScroll.scrollTop : 0;
  const anchor = nav.querySelector('[data-nav-anchor]');
  const order = Array.isArray(state.navOrder) && state.navOrder.length
    ? state.navOrder : ['work', 'tool', 'mini', 'life', 'family'];
  const groups = order.map((k) => nav.querySelector(`.nav-group[data-nav-group="${k}"]`)).filter((g) => g && g !== anchor);
  const curGroups = [...nav.children].filter((el) => groups.includes(el));
  if (groups.length && (curGroups.length !== groups.length || groups.some((g, i) => curGroups[i] !== g))) {
    groups.forEach((g) => nav.insertBefore(g, anchor));
  }
  // 分组内子项顺序
  const itemOrder = state.navItems || {};
  Object.keys(itemOrder).forEach((g) => {
    const group = nav.querySelector(`.nav-group[data-nav-group="${g}"]`);
    if (!group) return;
    const items = itemOrder[g].map((k) => group.querySelector(`[data-nav-key="${k}"]`)).filter(Boolean);
    const curItems = [...group.children].filter((el) => items.includes(el));
    if (items.length && (curItems.length !== items.length || items.some((it, i) => curItems[i] !== it))) {
      items.forEach((item) => group.appendChild(item));
    }
  });
  // 家庭分组：仪表盘固定排在最前，不参与排序
  const famGroup = nav.querySelector('.nav-group[data-nav-group="family"]');
  const dashItem = famGroup && famGroup.querySelector('[data-nav-key="family-dashboard"]');
  const firstItem = famGroup && famGroup.querySelector('[data-nav-key]');
  if (dashItem && firstItem && dashItem !== firstItem) famGroup.insertBefore(dashItem, firstItem);
  if (sbScroll && sbScroll.scrollTop !== sbTop) sbScroll.scrollTop = sbTop;
}

// DawnUI · Underline Tabs 思路（Required Notice: Copyright 2026 清晨方白晓；见 LICENSE-DawnUI.md）
// 详情页签底部下划线用独立滑块：切换时从旧页签拉伸滑到新页签，并贴合文字宽度。
function syncDetailTabs(root = document) {
  if (!root || !root.querySelectorAll) return;
  const groups = root.matches && root.matches('.detail-tabs') ? [root] : [...root.querySelectorAll('.detail-tabs')];
  for (const tabs of groups) {
    let ink = tabs.querySelector('.detail-tab-ink');
    if (!ink) {
      ink = document.createElement('span');
      ink.className = 'detail-tab-ink';
      ink.setAttribute('aria-hidden', 'true');
      tabs.appendChild(ink);
      ink.style.transition = 'none';
    }
    const act = tabs.querySelector('.detail-tab.active');
    if (!act) { ink.style.opacity = '0'; continue; }
    ink.style.opacity = '1';
    ink.style.width = act.offsetWidth + 'px';
    ink.style.transform = `translate(${act.offsetLeft}px, ${act.offsetTop + act.offsetHeight - 1}px)`;
    if (ink.style.transition === 'none') {
      requestAnimationFrame(() => { ink.style.transition = ''; });
    }
  }
}

/** 统一刷新入口 —— 同步渲染（只读 state，不发请求、不互调，见开发计划 5.2） */
export function refreshAll() {
  state.route = parseHash();
  // 侧栏导航重绘/排序不能把用户滚到的位置弹回顶部（切页面保留侧栏滚动）
  const sbScroll = qs('#sidebarScroll');
  const sbTop = sbScroll ? sbScroll.scrollTop : 0;
  renderShell();
  const view = views[state.route.name];
  const viewEl = qs('#view');
  const viewTop = viewEl ? viewEl.scrollTop : 0;   // 数据刷新也保留主区滚动位置
  viewEl.innerHTML = '';
  try {
    view.render(viewEl, state.route.params);
  } catch (e) {
    viewEl.innerHTML = `<div class="card"><div class="empty">页面渲染出错：${e.message}</div></div>`;
    console.error(e);
  }
  if (sbScroll && sbScroll.scrollTop !== sbTop) sbScroll.scrollTop = sbTop;
  if (viewEl) viewEl.scrollTop = viewTop;
  syncDetailTabs(viewEl);
  // 注意：这里不再 scrollTo(0,0)。数据变更后的刷新要保持滚动位置
  // （否则删一条记录页面就弹回顶部）；回到顶部的动作统一放在 navigate()（切换页面时）。
}

/** 带数据重载的刷新：先调当前视图的 load() 拉取最新数据，再渲染（关闭弹窗等场景用） */
export async function reloadAndRefresh() {
  state.route = parseHash();
  const view = views[state.route.name];
  if (view && typeof view.load === 'function') {
    try { await view.load(state.route.params); }
    catch (e) { toast('数据刷新失败：' + e.message); }   // 不再只打 console，用户能看到
  }
  refreshAll();
  refreshTicker();
}

// ---------- 顶部临期提醒（项目 + 家庭） ----------
// DawnUI · Bell Toggle 思路（Required Notice: Copyright 2026 清晨方白晓；见 LICENSE-DawnUI.md）
let lastNoticeTotal = null;
function ringNoticeBell(btn, badge) {
  if (!btn) return;
  btn.classList.remove('ringing');
  if (badge) badge.classList.remove('popping');
  void btn.offsetWidth;
  btn.classList.add('ringing');
  if (badge) badge.classList.add('popping');
  clearTimeout(ringNoticeBell._t);
  ringNoticeBell._t = setTimeout(() => {
    btn.classList.remove('ringing');
    if (badge) badge.classList.remove('popping');
  }, 1100);
}
/** 拉取临期提醒并渲染成可点击的滚动条；开关关闭时只留铃铛数字 */
export async function refreshTicker() {
  const box = qs('#noticeTicker');
  const track = qs('#tickerTrack');
  const badge = qs('#noticeCount');
  if (!box || !track) return;
  let data;
  try { data = await api('/api/notifications/upcoming'); }
  catch {
    box.classList.add('hidden');
    if (badge) badge.classList.add('hidden');
    return;
  }
  const items = (data.items || []).slice(0, 30);
  state.notices = data.items || [];
  const total = Number(data.total || 0);
  if (badge) {
    badge.textContent = total > 99 ? '99+' : String(total);
    badge.classList.toggle('hidden', !(total > 0));
    badge.classList.toggle('overdue', (data.overdue || 0) > 0);
  }
  // 新提醒到来（数量首次出现或比上次多）时摇铃、角标弹一下；数量不变不重复打扰
  const noticeBtn = qs('#noticeBtn');
  if (noticeBtn && total > 0 && (lastNoticeTotal === null || total > lastNoticeTotal)) {
    ringNoticeBell(noticeBtn, badge);
  }
  lastNoticeTotal = total;
  if (!items.length || (state.notify || {}).ticker === false) {
    box.classList.add('hidden');
    track.innerHTML = '';
    return;
  }
  const one = (n) => {
    const when = n.days < 0 ? `超期 ${-n.days} 天` : n.days === 0 ? '今天' : `还剩 ${n.days} 天`;
    return `<a class="ticker-item ${n.level}" href="${esc(n.target)}">
      <span class="ticker-tag">${n.level === 'overdue' ? '超期' : '临期'}</span>
      <span class="ticker-title">${esc(n.title)}</span>
      <span class="ticker-days">${when}</span>
    </a>`;
  };
  const html = items.map(one).join('');
  // 先只放一份，量一下实际宽度：装得下就静态完整显示，不要原地滚动把开头裁掉；
  // 装不下才复制一份首尾相接做无缝滚动。
  track.classList.remove('is-static');
  track.style.animation = 'none';
  track.innerHTML = html;
  box.classList.remove('hidden');
  const viewport = box.querySelector('.ticker-viewport');
  const vpW = (viewport || box).clientWidth;
  const oneW = track.scrollWidth;
  if (!oneW || oneW <= vpW - 12) {
    track.classList.add('is-static');
    track.style.animationDuration = '';
  } else {
    track.innerHTML = html + html;
    const dur = Math.max(18, Math.round(oneW / 26));
    track.style.animationDuration = dur + 's';
    track.style.animation = '';
    void track.offsetWidth;   // 重新触发动画，从 0 开始
  }
}

// 铃铛：点开看全部提醒（顶部滚动条只是概览，这里能看到每一条）
function noticeWhen(n) {
  return n.days < 0 ? `超期 ${-n.days} 天` : n.days === 0 ? '今天' : `还剩 ${n.days} 天`;
}

export async function showNoticePanel() {
  await refreshTicker();
  const items = state.notices || [];
  const rows = items.map((n) => `
    <a class="notice-row ${n.level}" href="${esc(n.target)}" data-notice-target="${esc(n.target)}">
      <span class="ticker-tag">${n.level === 'overdue' ? '超期' : '临期'}</span>
      <span class="notice-row-main">
        <b>${esc(n.title)}</b>
        <span>${esc(n.date || '')} · ${noticeWhen(n)}</span>
      </span>
      <span class="notice-row-arrow">${icon('chevR', { size: 14 })}</span>
    </a>`).join('');
  openModal({
    title: items.length ? `全部提醒（${items.length} 条）` : '全部提醒',
    width: 540,
    body: items.length ? `<div class="notice-list">${rows}</div>` : '<div class="empty">暂无临期或超期提醒</div>',
    onMount: (el, close) => {
      el.querySelectorAll('[data-notice-target]').forEach((a) => a.addEventListener('click', (e) => {
        e.preventDefault();
        close();
        location.hash = a.dataset.noticeTarget;
      }));
    },
    footer: [
      { text: '提醒设置', class: '', onClick: (close) => { close(); location.hash = '#/settings/notify'; } },
      { text: '关闭', class: 'btn-primary' },
    ],
  });
}

// 暴露给视图事件回调使用（避免 app<->view 循环 import）
window.__zj = { refreshAll, reloadAndRefresh, refreshShell: renderShell, refreshTicker, showNoticePanel, syncDetailTabs };

// ---------- 主题切换 + 明暗模式 ----------
// 每个主题对应的明/暗主题色（用于 PWA 顶栏色 + 浏览器 UI）
// 必须与 applyTheme 里的 VALID_THEMES、settings 页的主题卡片三处保持一致，
// 否则新主题取不到颜色（回退到 paper），老主题则成了永远选不到的死配置。
const THEME_PALETTES = {
  paper: { light: '#E85D3D', dark: '#FF7A59' },  // 晨雾微光（默认）
  apple: { light: '#2F6FED', dark: '#7AB3FF' },  // Aqua 蓝白
  google: { light: '#1A73E8', dark: '#8AB4F8' },  // Google 极简
};

function refreshThemeColor() {
  const theme = document.documentElement.dataset.theme || 'paper';
  const mode  = document.documentElement.dataset.mode  || 'light';
  const meta  = qs('meta[name="theme-color"]');
  if (!meta) return;
  const palette = THEME_PALETTES[theme] || THEME_PALETTES.paper;
  meta.content = palette[mode] || palette.light;
}

// 手动切换主题/模式时，临时挂 transition 实现平滑过渡；启动时不挂避免闪烁
let _switchTimer = null;
function pulseThemeTransition() {
  const root = document.documentElement;
  root.classList.add('theme-switching');
  if (_switchTimer) clearTimeout(_switchTimer);
  _switchTimer = setTimeout(() => root.classList.remove('theme-switching'), 320);
}

export function applyTheme(themeId) {
  if (themeId === 'skeuo') themeId = 'google';   // 旧拟物主题兼容映射
  // 有效主题白名单（晨雾微光 / Aqua 蓝白 / Google 极简，旧主题自动回退到 paper）
  const VALID_THEMES = ['paper', 'apple', 'google'];
  if (!themeId || VALID_THEMES.indexOf(themeId) < 0) themeId = 'paper';
  const link = qs('#themeLink');
  document.documentElement.dataset.theme = themeId;
  if (link) link.href = '/css/themes/' + themeId + '.css';
  localStorage.setItem('theme', themeId);
  refreshThemeColor();
  pulseThemeTransition();
  // 同步到后端（跨设备）
  fetch('/api/settings/theme', { method: 'PUT', credentials: 'same-origin', headers: authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ theme: themeId }) }).catch(() => {});
}

const VALID_MODES = ['light', 'dark', 'auto'];
function systemPrefersDark() {
  return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}
function resolveDisplayMode(modeId) {
  if (modeId === 'auto') return systemPrefersDark() ? 'dark' : 'light';
  return modeId === 'dark' ? 'dark' : 'light';
}
export function applyMode(modeId) {
  modeId = VALID_MODES.includes(modeId) ? modeId : 'light';
  localStorage.setItem('mode', modeId);
  document.documentElement.dataset.mode = resolveDisplayMode(modeId);
  document.documentElement.dataset.modePref = modeId;
  refreshThemeColor();
  pulseThemeTransition();
  // 同步到后端（跨设备）
  fetch('/api/settings/theme', { method: 'PUT', credentials: 'same-origin', headers: authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ mode: modeId }) }).catch(() => {});
}

export function toggleMode() {
  // 顶栏图标仍是明亮/暗黑两态快捷切换：若当前「跟随系统」，按当前实际明暗切到相反的手动模式
  const pref = localStorage.getItem('mode') || 'light';
  const actual = resolveDisplayMode(pref);
  applyMode(actual === 'dark' ? 'light' : 'dark');
}

// 「跟随系统」：系统切换浅/深色时即时刷新（仅 auto 模式响应；不改 localStorage 偏好）
if (typeof window !== 'undefined' && window.matchMedia) {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onSystemModeChange = () => {
    if ((localStorage.getItem('mode') || 'light') !== 'auto') return;
    document.documentElement.dataset.mode = systemPrefersDark() ? 'dark' : 'light';
    refreshThemeColor();
  };
  if (mq.addEventListener) mq.addEventListener('change', onSystemModeChange);
  else if (mq.addListener) mq.addListener(onSystemModeChange);
}

// ---- 顶部工作台品牌：自定义图标 + 名字（持久化到 localStorage） ----
// 注：图标只画"字形"（currentColor），发色由 .brand-mark 的背景色提供，
// 避免做成白色方块导致字形白底看不见、切换后看不出变化。
// 顶栏品牌图标：新「工作台」主标 + 原有六个预设全部重画（Dawn 风格线性圆角）
const brandSvg = (body) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const BRAND_ICONS = {
  workbench: brandSvg('<rect x="3.6" y="4.4" width="16.8" height="10.4" rx="3"/><path d="M12 14.8v3.1M7 20.1h10"/><path d="M7.4 8.9h4.3M7.4 11.7h2.7"/><circle cx="16" cy="9" r="1.15" fill="currentColor" stroke="none"/>'),
  case: brandSvg('<rect x="3.5" y="7.4" width="17" height="12.1" rx="3"/><path d="M9 7.4V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.4"/><path d="M3.5 12.5h17"/><path d="M10.2 12.5v1.7h3.6v-1.7"/>'),
  book: brandSvg('<path d="M12 6.5C10.4 5.1 8.4 4.4 6.2 4.8L4 5.4v13l2.2-.6c2.2-.4 4.2.3 5.8 1.7 1.6-1.4 3.6-2.1 5.8-1.7l2.2.6v-13l-2.2-.6C15.6 4.4 13.6 5.1 12 6.5z"/><path d="M12 6.5v13"/>'),
  star: brandSvg('<path d="M12 3.4c.6 4.5 2.3 6.2 6.8 6.8-4.5.6-6.2 2.3-6.8 6.8-.6-4.5-2.3-6.2-6.8-6.8 4.5-.6 6.2-2.3 6.8-6.8z"/><path d="M18.7 15.7c.25 1.5.9 2.15 2.4 2.4-1.5.25-2.15.9-2.4 2.4-.25-1.5-.9-2.15-2.4-2.4 1.5-.25 2.15-.9 2.4-2.4z"/>'),
  chart: brandSvg('<path d="M4 19.6h16"/><rect x="6" y="12" width="3" height="5.6" rx="1.5"/><rect x="10.5" y="8.4" width="3" height="9.2" rx="1.5"/><rect x="15" y="4.8" width="3" height="12.8" rx="1.5"/>'),
  bolt: brandSvg('<path d="M13.2 3.6 6.4 13.1h4.4l-1 7.3 6.8-9.5h-4.4l1-7.3z"/>'),
  shield: brandSvg('<path d="M12 3.5 5.5 6v5.4c0 4 2.7 7.1 6.5 9.1 3.8-2 6.5-5.1 6.5-9.1V6L12 3.5z"/><path d="M9 12.2l2.1 2.1 4-4.1"/>'),
};

export // cookie 被浏览器清掉/拦截时，裸 fetch 会 401 → 品牌/搜索回退默认。
// 统一带上 localStorage token（与 api() 同源），2026-11-05
function authHeaders(extra) {
  const t = localStorage.getItem('oa_token');
  return t ? Object.assign({}, extra || {}, { Authorization: `Bearer ${t}` }) : (extra || {});
}

async function applyBrand() {
  const text = qs('#brandText');
  const mark = qs('#brandMark');
  // 名字与图标 id 都以后端（config.json / 自定义图）为准，跨设备、换浏览器、镜像升级都不变
  let sname = '';
  let iconId = 'workbench';
  try {
    const r = await fetch('/api/settings/brand-name', { credentials: 'same-origin', headers: authHeaders() });
    const j = await r.json();
    sname = (j && j.name) || '工作台';
  } catch { /* 拉取失败用默认名 */ }
  try {
    const r = await fetch('/api/settings/brand-icon-id', { credentials: 'same-origin', headers: authHeaders() });
    const j = await r.json();
    iconId = (j && j.id) || 'workbench';
  } catch { /* 拉取失败用默认图标 */ }
  if (text) text.textContent = sname || '工作台';

  if (!mark) return;
  mark.classList.remove('has-image');
  mark.style.backgroundImage = '';
  // 有自定义图片时用图片，否则用预设图标
  try {
    const r = await fetch(`/api/settings/brand-icon?t=${Date.now()}`, { credentials: 'same-origin', headers: authHeaders() });
    if (r.ok) {
      const blob = await r.blob();
      const data = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.readAsDataURL(blob);
      });
      if (data) {
        mark.classList.add('has-image');
        mark.style.backgroundImage = `url(${data})`;
        mark.innerHTML = '';
      }
      return;
    }
  } catch { /* 无自定义图 */ }
  mark.innerHTML = BRAND_ICONS[iconId] || BRAND_ICONS.workbench;
}

window.__zj.applyTheme = applyTheme;
window.__zj.applyMode  = applyMode;
window.__zj.toggleMode = toggleMode;
window.__zj.applyBrand = applyBrand;
window.__zj.BRAND_ICONS = BRAND_ICONS;

/** 导航：先按需加载数据，再渲染 */
function skeletonHtml() {
  return `<div class="skel-page" aria-hidden="true">
    <div class="skel skel-title"></div>
    <div class="skel-row"><div class="skel skel-card"></div><div class="skel skel-card"></div><div class="skel skel-card"></div><div class="skel skel-card"></div></div>
    <div class="skel skel-block"></div>
    <div class="skel skel-block short"></div>
  </div>`;
}

async function navigate() {
  const prevName = state.route && state.route.name;
  const nextRoute = parseHash();
  state.route = nextRoute;
  const view = views[nextRoute.name];
  const viewEl = qs('#view');
  // 同一视图内切标签（家居各页签 / 记录子页签 / 详情子页签等）保留旧页面直到新数据就绪，
  // 不先清空成“加载中…”再重绘，避免整页闪白。
  const sameView = prevName === nextRoute.name;
  let skelTimer = 0;
  if (!sameView) {
    viewEl.innerHTML = `<div class="empty">加载中…</div>`;
    // 慢页面超过 150ms 还没回来 → 换成 DawnUI 式骨架屏；快页面不闪
    skelTimer = setTimeout(() => { viewEl.innerHTML = skeletonHtml(); }, 150);
  }
  try {
    if (view.load) await view.load(nextRoute.params);
    clearTimeout(skelTimer);
    state.route = parseHash();
    refreshAll();
    if (!sameView) pulseViewEnter();   // 同视图切标签不播进场动画，避免页面淡出闪一下
    refreshTicker();   // 顶栏临期提醒随手刷新，不阻塞页面渲染
    // 主内容区是独立滚动容器（见 app.css 的 .view），切换页面要重置它的滚动位置；
    // 数据刷新（refreshAll）本身不回顶部，删一条记录不会弹回顶端。
    viewEl.scrollTop = 0;
  } catch (e) {
    clearTimeout(skelTimer);
    viewEl.innerHTML = `<div class="card"><div class="empty">加载失败：${e.message}</div></div>`;
  }
}
window.__zj.navigate = navigate;   // 供删除项目等操作后「重新加载当前路由数据 + 刷新」

// ---------- 认证覆盖层 ----------

function ensureConfirmInput() {
  let p2 = qs('#authPassword2');
  if (!p2) {
    const wrap = document.createElement('div');
    wrap.id = 'authPassword2Wrap';
    wrap.className = 'auth-field auth-field-confirm';
    wrap.innerHTML = `<span class="auth-field-ic">${icon('lock', { size: 17 })}</span>`;
    p2 = document.createElement('input');
    p2.id = 'authPassword2';
    p2.className = 'auth-input';
    p2.type = 'password';
    p2.placeholder = '再次输入登录密码';
    p2.autocomplete = 'new-password';
    p2.addEventListener('keydown', (e) => { if (e.key === 'Enter') qs('#authSubmit').click(); });
    wrap.appendChild(p2);
    qs('#authPasswordWrap').after(wrap);
  }
  return p2;
}

function setAuthPwVisible(show) {
  const pw = qs('#authPassword');
  const p2 = qs('#authPassword2');
  const eye = qs('#authEye');
  if (!pw || !eye) return;
  const type = show ? 'text' : 'password';
  pw.type = type;
  if (p2) p2.type = type;
  eye.setAttribute('aria-pressed', show ? 'true' : 'false');
  eye.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
  const ic = eye.querySelector('.auth-eye-ic') || eye;
  ic.innerHTML = icon(show ? 'eyeOff' : 'eye');
}

function showAuthOverlay(mode) {
  const ov = qs('#authOverlay');
  const title = qs('#authTitle');
  const hint = qs('#authHint');
  const btnText = qs('#authSubmitText') || qs('#authSubmit');
  const eyebrow = qs('#authEyebrow');
  const label = qs('#authPwLabel');
  const pw = qs('#authPassword');
  qs('#authError').textContent = '';
  setAuthPwVisible(false);
  if (mode === 'setup') {
    if (eyebrow) eyebrow.textContent = 'FIRST TIME SETUP';
    title.textContent = '设置密码';
    hint.textContent = '首次使用，请设置登录密码（至少 8 位，需包含字母和数字）';
    if (label) label.textContent = '设置登录密码';
    btnText.textContent = '设置密码并进入';
    // 只有设置密码时才出现第二个框；登录时它不能留在 DOM 里，
    // 否则 Chrome/Edge 会把整个表单当成「改密码」→ 不填充、不提示保存（2026-11-05）
    const p2 = ensureConfirmInput();
    if (p2.closest('.auth-field-confirm')) p2.closest('.auth-field-confirm').classList.remove('hidden');
    pw.placeholder = '输入登录密码';
    pw.autocomplete = 'new-password';
  } else {
    if (eyebrow) eyebrow.textContent = 'WELCOME BACK';
    title.textContent = '欢迎回来';
    hint.textContent = '输入登录密码，继续进入你的工作台。';
    if (label) label.textContent = '登录密码';
    btnText.textContent = '进入工作台';
    const p2 = qs('#authPassword2');
    const wrap = qs('#authPassword2Wrap');
    if (p2) p2.remove();
    if (wrap) wrap.remove();
    pw.placeholder = '输入登录密码';
    pw.autocomplete = 'current-password';
  }
  ov.dataset.mode = mode;
  ov.classList.remove('hidden');
  pw.focus();
}

function hideAuthOverlay() {
  qs('#authOverlay').classList.add('hidden');
}

function bindAuth() {
  const submit = async () => {
    const ov = qs('#authOverlay');
    const pw = qs('#authPassword').value;
    const errEl = qs('#authError');
    errEl.textContent = '';
    try {
      if (ov.dataset.mode === 'setup') {
        const pw2 = qs('#authPassword2').value;
        if (pw !== pw2) throw new Error('两次输入的密码不一致');
        const r = await api('/api/auth/setup', { method: 'POST', body: { password: pw } });
        if (r && r.token) localStorage.setItem('oa_token', r.token);
      } else {
        const r = await api('/api/auth/login', { method: 'POST', body: { password: pw } });
        if (r && r.token) localStorage.setItem('oa_token', r.token);
      }
      await bootstrap();
    } catch (e) {
      errEl.textContent = e.message;
    }
  };
  qs('#authSubmit').addEventListener('click', submit);
  qs('#authPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  const eye = qs('#authEye');
  if (eye) eye.addEventListener('click', () => setAuthPwVisible(qs('#authPassword').type === 'password'));
}

// ---------- 初始化 ----------

async function loadBootstrap() {
  const h = await api('/api/health');
  state.attach = h.attach || { ok: true };
  state.today = today();
  // 工作模块开关（导航栏显隐）
  try {
    const wm = await api('/api/settings/work-modules');
    state.workModules = wm.modules || {};
  } catch { state.workModules = { enabled: true, projects: true, annual: true, fees: true, worklog: true }; }
  // 工具分类模块开关（导航栏显隐）
  try {
    const tm = await api('/api/settings/tool-modules');
    state.toolModules = tm.modules || {};
  } catch { state.toolModules = { enabled: true }; }
  // 小工具模块开关（导航栏显隐）
  try {
    const mm = await api('/api/settings/mini-modules');
    state.miniModules = mm.modules || {};
  } catch { state.miniModules = { enabled: true }; }
  // 家庭模块开关（导航栏「家庭」分组显隐）
  try {
    const hm = await api('/api/settings/home-modules');
    state.homeModules = hm.modules || {};
  } catch { state.homeModules = {}; }
  // 顶部滚动提醒开关
  try {
    const nt = await api('/api/settings/notify');
    state.notify = nt.notify || { ticker: true };
  } catch { state.notify = { ticker: true }; }
  // 左侧分组排序
  try {
    const no = await api('/api/settings/nav-order');
    state.navOrder = Array.isArray(no.order) && no.order.length ? no.order : state.navOrder;
  } catch { /* 用默认顺序 */ }
  // 分组内子项排序
  try {
    const ni = await api('/api/settings/nav-items');
    if (ni.items && typeof ni.items === 'object') state.navItems = ni.items;
  } catch { /* 用默认顺序 */ }
  // 生活模块开关
  try {
    const li = await api('/api/settings/life-modules');
    state.lifeModules = li.modules || { enabled: true, 'super-calendar': true, fitness: true, leisure: true };
  } catch { state.lifeModules = { enabled: true, 'super-calendar': true, fitness: true, leisure: true }; }
}

async function bootstrap() {
  await loadBootstrap();
  await applyBrand();   // 登录成功后重新载入品牌（名字+图标）
  hideAuthOverlay();
  state.planDate = state.planDate || today();
  hydrateIcons();
  // 导航栏左下角版本号
  try {
    const h = await api('/api/health');
    const el = qs('#verNum');
    if (el && h.version) el.textContent = h.version;
  } catch { /* 忽略，版本号保持 — */ }
  // 点击版本号查看历史更新记录
  const verBox = qs('#sidebarVersion');
  if (verBox) verBox.addEventListener('click', showChangelog);
  // 顶栏铃铛 → 弹出全部临期提醒
  const noticeBtn = qs('#noticeBtn');
  if (noticeBtn && !noticeBtn.dataset.bound) {
    noticeBtn.dataset.bound = '1';
    noticeBtn.addEventListener('click', () => { showNoticePanel(); });
  }
  await navigate();
  // 每 10 分钟刷一次临期提醒（页面切回来也刷）
  if (!window.__tickerTimer) {
    window.__tickerTimer = setInterval(refreshTicker, 10 * 60 * 1000);
  }
  // 打开网页/登录成功 → 无感触发一次自动备份（后端有节流，不会频繁）
  fetch('/api/backups/auto', { method: 'POST', credentials: 'same-origin', headers: authHeaders() }).catch(() => {});
}

// 点击左下角版本号 → 弹出历史更新记录
async function showChangelog() {
  const current = (qs('#verNum').textContent || '').trim();
  let data;
  try {
    data = await api('/api/changelog');
  } catch {
    data = { version: current, changelog: [] };
  }
  const items = (data.changelog || []).map((v) => `\
    <div class="cl-item">
      <div class="cl-head">v${v.version}</div>
      <ul class="cl-list">${v.changes.map((c) => `<li>${c}</li>`).join('')}</ul>
    </div>`).join('');
  const noData = items ? '' : '<div class="cl-empty">暂无更新记录</div>';
  openModal({
    title: '更新历史',
    width: 560,
    body: `<div class="changelog">${items}${noData}</div>`,
    footer: [{ text: '关闭', class: 'btn', onClick: (close) => close() }],
  });
}

// ============================================================
// DawnUI 风格交互增强（v5.9 预览）
// 1) 侧栏收起  2) Ctrl+K 快捷指令  3) 路由进场  4) 明暗切换图标动画
// ============================================================

let _viewEnterTimer = null;
function pulseViewEnter() {
  const el = qs('#view');
  if (!el) return;
  el.classList.remove('view-enter');
  void el.offsetWidth;            // 强制回流，让动画可以重新播放
  el.classList.add('view-enter');
  if (_viewEnterTimer) clearTimeout(_viewEnterTimer);
  _viewEnterTimer = setTimeout(() => el.classList.remove('view-enter'), 380);
}

function initSidebarCollapse() {
  const layout = qs('.layout');
  const btn = qs('#sidebarToggle');
  if (!layout || !btn) return;
  // 侧栏收起/展开（按钮只留图标，名称放 title / aria-label）
  const apply = (collapsed) => {
    layout.classList.toggle('side-collapsed', collapsed);
    btn.setAttribute('aria-pressed', collapsed ? 'true' : 'false');
    btn.title = collapsed ? '展开侧栏' : '收起侧栏';
    btn.setAttribute('aria-label', btn.title);
  };
  // 默认收起成图标栏，点一下展开完整导航；状态记本机
  apply(localStorage.getItem('sidebarCollapsed') !== '0');
  btn.addEventListener('click', () => {
    const next = !layout.classList.contains('side-collapsed');
    localStorage.setItem('sidebarCollapsed', next ? '1' : '0');
    apply(next);
  });
  // 收起后的悬停气泡文字 = 导航标题
  qsa('.sidebar .nav-item').forEach((a) => {
    const t = a.querySelector('.nav-title');
    if (t) a.dataset.tip = t.textContent.trim();
  });
  initNavTooltip();
}

// 收起态导航的浮层名称：用挂在 body 的 fixed 气泡，侧栏可滚动后也不会被 overflow 裁掉
function initNavTooltip() {
  let tip = qs('#navTip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'navTip';
    tip.className = 'nav-tip';
    tip.setAttribute('role', 'tooltip');
    document.body.appendChild(tip);
  }
  const layout = qs('.layout');
  if (!layout) return;
  const hide = () => tip.classList.remove('show');
  const show = (a) => {
    if (!layout.classList.contains('side-collapsed')) { hide(); return; }
    const text = a.dataset.tip;
    if (!text) { hide(); return; }
    const r = a.getBoundingClientRect();
    tip.textContent = text;
    tip.style.left = (r.right + 12) + 'px';
    tip.style.top = (r.top + r.height / 2) + 'px';
    tip.classList.add('show');
  };
  document.addEventListener('mouseover', (e) => {
    const a = e.target && e.target.closest && e.target.closest('.sidebar .nav-item');
    if (a) show(a);
    else if (!(e.target && e.target.closest && e.target.closest('#navTip'))) hide();
  });
  document.addEventListener('mouseout', (e) => {
    const a = e.target && e.target.closest && e.target.closest('.sidebar .nav-item');
    if (a && !(a.contains(e.relatedTarget))) hide();
  });
  document.addEventListener('focusin', (e) => {
    const a = e.target && e.target.closest && e.target.closest('.sidebar .nav-item');
    if (a) show(a);
  });
  document.addEventListener('focusout', hide);
  document.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);
}

// ---------- Ctrl+K 快捷指令（页面跳转 + 全局搜索） ----------
const cmdk = { open: false, items: [], index: 0, reqId: 0, timer: null };
const cmdkEsc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function cmdkHl(s, kw) {
  const t = cmdkEsc(s);
  if (!kw) return t;
  const k = cmdkEsc(kw).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try { return t.replace(new RegExp(k, 'gi'), (m) => `<mark>${m}</mark>`); } catch { return t; }
}
function cmdkNavItems() {
  return qsa('.sidebar .nav-item').filter((a) => a.offsetParent !== null).map((a) => ({
    sec: '页面',
    label: (a.querySelector('.nav-title') || {}).textContent || '',
    sub: '',
    ic: (a.querySelector('.nav-ic') || {}).innerHTML || '',
    go: a.getAttribute('href') || '#/home',
  }));
}
function cmdkRender() {
  const list = qs('#cmdkList');
  if (!list) return;
  // DawnUI · Command Search 思路（Required Notice: Copyright 2026 清晨方白晓；见 LICENSE-DawnUI.md）
  // 选中项：左侧光标滑块跟手移动，回车箭头滑入；保留原有输入筛选 / 方向键 / Enter 执行。
  let cursor = list.querySelector('.cmdk-cursor');
  if (!cursor) {
    cursor = document.createElement('span');
    cursor.className = 'cmdk-cursor';
    cursor.setAttribute('aria-hidden', 'true');
  }
  if (!cmdk.items.length) {
    list.innerHTML = '<div class="cmdk-empty">没有匹配的内容</div>';
    return;
  }
  let html = '';
  let lastSec = '';
  cmdk.items.forEach((it, i) => {
    if (it.sec !== lastSec) { lastSec = it.sec; html += `<div class="cmdk-sec">${cmdkEsc(it.sec)}</div>`; }
    html += `<div class="cmdk-item${i === cmdk.index ? ' active' : ''}" data-i="${i}">
      <span class="cmdk-ic">${it.ic || icon('search', { size: 16 })}</span>
      <span class="cmdk-label">${it.html || cmdkEsc(it.label)}</span>
      ${it.sub ? `<span class="cmdk-sub">${cmdkEsc(it.sub)}</span>` : ''}
      <span class="cmdk-go" aria-hidden="true">${icon('arrowRight', { size: 15, stroke: 2 })}</span>
    </div>`;
  });
  list.innerHTML = html;
  list.appendChild(cursor);
  const act = list.querySelector('.cmdk-item.active');
  if (act) {
    const top = act.offsetTop + (act.offsetHeight - 22) / 2;
    cursor.style.transform = `translateY(${top}px)`;
    cursor.style.opacity = '1';
  } else {
    cursor.style.opacity = '0';
  }
  const count = qs('#cmdkCount');
  if (count) count.textContent = `${cmdk.items.length} 项`;
  if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' });
}
async function cmdkSearch(q) {
  const id = ++cmdk.reqId;
  const nav = cmdkNavItems();
  if (!q) {
    cmdk.items = nav; cmdk.index = 0; cmdkRender();
    const card = qs('#cmdkRoot .cmdk'); if (card) card.classList.remove('is-searching');
    return;
  }
  const kw = q.toLowerCase();
  const navHit = nav.filter((it) => it.label.toLowerCase().includes(kw));
  try {
    const r = await (await fetch(`/api/search?q=${encodeURIComponent(q)}`, { credentials: 'same-origin', headers: authHeaders() })).json();
    if (id !== cmdk.reqId) return;
    const rows = (r.results || []).slice(0, 20).map((it) => ({
      sec: '搜索结果', label: it.text, html: cmdkHl(it.text, q),
      sub: String(it.kind || '').split(' · ')[0],
      ic: icon('search', { size: 16 }), go: it.target,
    }));
    cmdk.items = [...navHit, ...rows];
  } catch {
    if (id !== cmdk.reqId) return;
    cmdk.items = navHit;
  }
  if (id === cmdk.reqId) {
    cmdk.index = 0;
    cmdkRender();
    const card = qs('#cmdkRoot .cmdk'); if (card) card.classList.remove('is-searching');
  }
}
function closeCmdk() {
  cmdk.open = false;
  const root = qs('#cmdkRoot');
  if (root) root.innerHTML = '';
}
function cmdkExec(it) {
  if (!it) return;
  closeCmdk();
  if (!it.go) return;
  const go = String(it.go);
  if (go.startsWith('#')) location.hash = go;
  else location.hash = '#/' + go.replace(/^\/+/, '');
}
function openCmdk() {
  const root = qs('#cmdkRoot');
  if (!root || cmdk.open) return;
  cmdk.open = true;
  root.innerHTML = `<div class="cmdk-mask">
    <div class="cmdk" role="dialog" aria-modal="true" aria-label="快捷指令">
      <div class="cmdk-input-row"><i class="cmdk-scan" aria-hidden="true"></i>${icon('search', { size: 18 })}
        <input id="cmdkInput" placeholder="跳转页面，或输入关键词搜索项目 / 生活记录…" autocomplete="off" spellcheck="false">
      </div>
      <div class="cmdk-list" id="cmdkList"></div>
      <div class="cmdk-foot"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 打开</span><span><kbd>Esc</kbd> 关闭</span><span class="cmdk-count" id="cmdkCount"></span></div>
    </div>
  </div>`;
  cmdk.items = cmdkNavItems();
  cmdk.index = 0;
  cmdkRender();
  const input = qs('#cmdkInput');
  input.focus();
  input.addEventListener('input', () => {
    clearTimeout(cmdk.timer);
    const q = input.value.trim();
    const card = root.querySelector('.cmdk');
    if (card) card.classList.toggle('is-searching', !!q);
    if (!q) { cmdkSearch(q); return; }
    cmdk.timer = setTimeout(() => cmdkSearch(q), 180);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); cmdk.index = Math.min(cmdk.items.length - 1, cmdk.index + 1); cmdkRender(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); cmdk.index = Math.max(0, cmdk.index - 1); cmdkRender(); }
    else if (e.key === 'Enter') { e.preventDefault(); cmdkExec(cmdk.items[cmdk.index]); }
    else if (e.key === 'Escape') { e.preventDefault(); closeCmdk(); }
  });
  const mask = root.querySelector('.cmdk-mask');
  mask.addEventListener('mousedown', (e) => { if (e.target === mask) closeCmdk(); });
  const list = root.querySelector('#cmdkList');
  list.addEventListener('click', (e) => {
    const el = e.target.closest('.cmdk-item');
    if (!el) return;
    cmdkExec(cmdk.items[Number(el.dataset.i)]);
  });
  list.addEventListener('mousemove', (e) => {
    const el = e.target.closest('.cmdk-item');
    if (!el) return;
    const i = Number(el.dataset.i);
    if (i === cmdk.index) return;
    cmdk.index = i;
    list.querySelectorAll('.cmdk-item').forEach((n, k) => n.classList.toggle('active', k === i));
  });
}
function initCommandPalette() {
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if (cmdk.open) closeCmdk(); else openCmdk();
    } else if (e.key === 'Escape' && cmdk.open && !qs('#cmdkInput')) {
      closeCmdk();
    }
  });
  window.__zj.openCmdk = openCmdk;
}

function initRipple() {
  document.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary) return;
    const t = e.target && e.target.closest && e.target.closest('.btn, .icon-btn, .detail-tab, .cmdk-item');
    if (!t || t.classList.contains('hold-btn')) return;
    const r = t.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 1.1;
    const s = document.createElement('span');
    s.className = 'z-ripple';
    s.style.width = s.style.height = size + 'px';
    s.style.left = (e.clientX - r.left - size / 2) + 'px';
    s.style.top = (e.clientY - r.top - size / 2) + 'px';
    t.appendChild(s);
    setTimeout(() => s.remove(), 560);
  }, { passive: true });
}

// 全局滚动条：滚动时才显示（给正在滚动的容器临时挂 .is-scrolling，样式里控制滑块显隐）
function initLazyScrollbars() {
  if (window.__lazyScrollbarsBound) return;
  window.__lazyScrollbarsBound = true;
  const timers = new WeakMap();
  const mark = (el) => {
    if (!el || el.nodeType !== 1) return;
    el.classList.add('is-scrolling');
    const old = timers.get(el);
    if (old) clearTimeout(old);
    timers.set(el, setTimeout(() => {
      el.classList.remove('is-scrolling');
      timers.delete(el);
    }, 900));
  };
  document.addEventListener('scroll', (e) => {
    if (e.target === document) mark(document.scrollingElement || document.documentElement);
    else mark(e.target);
  }, true);
  // 滚轮刚按下时 scroll 事件可能还没派发，同步把正在滚的容器标出来，滑块即时出现
  const scrollableAncestor = (node) => {
    let n = node && node.nodeType === 1 ? node : node && node.parentElement;
    while (n && n !== document.body) {
      const cs = getComputedStyle(n);
      if (/(auto|scroll|overlay)/.test(cs.overflowY + ' ' + cs.overflowX) &&
          (n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1)) return n;
      n = n.parentElement;
    }
    return null;
  };
  document.addEventListener('wheel', (e) => {
    const el = scrollableAncestor(e.target);
    if (el) mark(el);
  }, { capture: true, passive: true });
}

async function init() {
  // 注入图标占位
  qsa('[data-ic]').forEach((el) => { el.innerHTML = icon(el.dataset.ic); });
  qs('#logoutBtn').innerHTML = icon('logout');
  initSidebarCollapse();
  initLazyScrollbars();
  initCommandPalette();
  initRipple();
  initDropdowns();
  applyBrand();   // 顶栏自定义图标 + 名字

  // status 接口失败时不能当成「未初始化」——那会弹「设置密码」层，
  // 用户输入老密码被后端 400 拒绝，观感就是「又让我重输密码」（2026-11-05）
  let st = null;
  try { st = await api('/api/auth/status'); } catch { st = null; }
  state.initialized = st ? !!st.initialized : true;
  bindAuth();

  if (st === null) {
    // 接口挂了：先按登录层处理（不弹设置密码），后面 bootstrap 成功会自动隐藏
    showAuthOverlay('login');
  } else if (st.initialized) {
    // 只有真 401 才算掉线；404/5xx/网络抖动一律不弹登录层
    let unauthorized = false;
    try {
      await api('/api/__ping');
    } catch (e) {
      if (e && e.status === 401) unauthorized = true;
      else console.warn('[init] __ping 异常（不视为未登录）:', e && e.message);
    }
    if (unauthorized) {
      showAuthOverlay('login');
    } else {
      try {
        await bootstrap();
      } catch (e) {
        // bootstrap 失败不等于未登录：保持页面，只记日志
        console.warn('[init] bootstrap 失败:', e && e.message);
      }
    }
  } else {
    // 未初始化：只弹设置密码层。
    // 注意：这里**绝对不能 return**（历史 bug）——后面的 hashchange 等监听必须无条件注册，
    // 否则首次设置密码后不刷新页面的话，点任何导航都不会响应。
    showAuthOverlay('setup');
  }

  document.addEventListener('auth:required', () => showAuthOverlay('login'));

  // 退出登录
  qs('#logoutBtn').addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    localStorage.removeItem('oa_token');
    showAuthOverlay('login');
  });

  // 明/暗模式切换（顶栏按钮；图标靠 html[data-mode] 选择器自动切换）
  const modeBtn = qs('#modeToggle');
  if (modeBtn) modeBtn.addEventListener('click', () => {
    toggleMode();
    modeBtn.classList.remove('mode-pulse');
    void modeBtn.offsetWidth;
    modeBtn.classList.add('mode-pulse');
    setTimeout(() => modeBtn.classList.remove('mode-pulse'), 520);
  });

  // 顶栏日期 / 农历（上下两行，跨分钟后仍一致，故每 30s 刷一次）
  const clockEl = qs('#topClock');
  if (clockEl) {
    const updateClock = () => {
      const d = new Date();
      const wk = '日一二三四五六'[d.getDay()];
      const p = (n) => String(n).padStart(2, '0');
      const solar = `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} 周${wk} ${p(d.getHours())}:${p(d.getMinutes())}`;
      const lu = solar2lunar(d.getFullYear(), d.getMonth() + 1, d.getDate());
      const lunar = lu ? `${lu.cnYear}${lu.zodiac}年 ${lu.cnMonth}${lu.cnDay}` : '';
      clockEl.querySelector('.tc-solar').textContent = solar;
      clockEl.querySelector('.tc-lunar').textContent = lunar;
    };
    updateClock();
    setInterval(updateClock, 30000);
  }

  // 「开发中」占位项：拦截点击 + Enter 键，提示开发中，不跳转
  const comingHandler = (e) => {
    e.preventDefault();
    e.stopPropagation();
    toast('该功能开发中，敬请期待');
  };
  qsa('.nav-item-coming').forEach((el) => {
    el.addEventListener('click', comingHandler);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); comingHandler(e); }
    });
  });

  // 路由变化
  window.addEventListener('hashchange', navigate);

  // 全局搜索（1b）：工作类(项目)优先，生活类(日历/健身/休闲/备忘)其后，回车回落项目台账
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 命中关键词高亮：先转义再插 <mark>，避免把用户输入当 HTML 执行
  const hl = (s, kw) => {
    const t = esc(s);
    if (!kw) return t;
    const k = esc(kw).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try { return t.replace(new RegExp(k, 'gi'), (m) => `<mark>${m}</mark>`); } catch { return t; }
  };
  let searchTimer = null;
  const searchInput = qs('#globalSearch');
  const searchBox = qs('#searchResults');
  const hideSearch = () => { if (searchBox) searchBox.hidden = true; };
  document.addEventListener('click', (e) => { if (e.target !== searchInput && e.target.closest && !e.target.closest('#searchResults')) hideSearch(); });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault(); hideSearch();
      state.projectQuery.q = searchInput.value.trim();
      location.hash = '#/projects';
      navigate();
    } else if (e.key === 'Escape') {
      hideSearch();
    }
  });
  searchInput.addEventListener('input', (e) => {
    const kw = e.target.value.trim();
    if (!kw) { hideSearch(); return; }
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      try {
        const r = await (await fetch(`/api/search?q=${encodeURIComponent(kw)}`, { credentials: 'same-origin', headers: authHeaders() })).json();
        // 结果只标「来源」+ 命中的那一句，不再拼装项目台账信息（编号/类型/状态）
        const rows = (r.results || []).map((it) => {
          const cls = it.group === '生活' ? 'life' : 'work';
          return `<a class="sr-item" data-goto="${esc(it.target)}" title="${esc(it.text)}">
            <span class="sr-tag ${cls}">${esc(it.kind)}</span>
            <span class="sr-text">${hl(it.text, kw)}</span></a>`;
        });
        searchBox.innerHTML = rows.length ? rows.join('') : '<div class="sr-empty">无匹配结果</div>';
        searchBox.hidden = false;
        searchBox.querySelectorAll('a').forEach((a) => a.addEventListener('click', (ev) => {
          ev.preventDefault();
          location.hash = a.dataset.goto;
          hideSearch(); searchInput.value = '';
        }));
      } catch { hideSearch(); }
    }, 250);
  });
}

init();
