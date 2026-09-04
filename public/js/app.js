'use strict';

// 前端入口：路由 + 统一刷新入口 refreshAll()（开发计划 5.2 单向架构）
// 调用方向：事件 → 改数据 → state.reload() → refreshAll() → 当前视图渲染
// 三禁令：视图 render 内部不得调用其他视图 render / 不得发请求 / 不得调 refreshAll

import { api } from './api.js';
import { state } from './state.js';
import { icon, hydrateIcons } from './icons.js';
import { qs, qsa, delegate } from './util/dom.js';
import { today } from './util/date.js';
import { parseHash } from './router.js';

import * as homeView from './views/home.js';
import * as planView from './views/plan.js';
import * as projectsView from './views/projects.js';
import * as feesView from './views/fees.js';
import * as projectDetailView from './views/projectDetail.js';
import * as settingsView from './views/settings.js';

const views = {
  home: homeView,
  plan: planView,
  projects: projectsView,
  fees: feesView,
  projectDetail: projectDetailView,
  settings: settingsView,
};

function renderShell() {
  const r = state.route;
  const navKey = r.name === 'projectDetail' ? 'projects' : r.name;
  qsa('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === navKey));

  // 附件目录不可用横幅（FR-BASE-10）
  const banner = qs('#attachBanner');
  if (state.attach && state.attach.ok === false) banner.classList.remove('hidden');
  else banner.classList.add('hidden');
}

/** 统一刷新入口 —— 同步渲染（只读 state，不发请求、不互调，见开发计划 5.2） */
export function refreshAll() {
  state.route = parseHash();
  renderShell();
  const view = views[state.route.name];
  const viewEl = qs('#view');
  viewEl.innerHTML = '';
  try {
    view.render(viewEl, state.route.params);
  } catch (e) {
    viewEl.innerHTML = `<div class="card"><div class="empty">页面渲染出错：${e.message}</div></div>`;
    console.error(e);
  }
  window.scrollTo(0, 0);
}

// 暴露给视图事件回调使用（避免 app<->view 循环 import）
window.__zj = { refreshAll };

/** 导航：先按需加载数据，再渲染 */
async function navigate() {
  state.route = parseHash();
  const view = views[state.route.name];
  const viewEl = qs('#view');
  viewEl.innerHTML = `<div class="empty">加载中…</div>`;
  try {
    if (view.load) await view.load(state.route.params);
    state.route = parseHash();
    refreshAll();
  } catch (e) {
    viewEl.innerHTML = `<div class="card"><div class="empty">加载失败：${e.message}</div></div>`;
  }
}

// ---------- 认证覆盖层 ----------

function showAuthOverlay(mode) {
  const ov = qs('#authOverlay');
  const title = qs('#authTitle');
  const hint = qs('#authHint');
  const btn = qs('#authSubmit');
  const p2 = qs('#authPassword2');
  qs('#authError').textContent = '';
  if (mode === 'setup') {
    title.textContent = '设置密码';   // 之前漏了这行，标题一直停在静态的「造价个人工作台」
    hint.textContent = '首次使用，请设置登录密码（至少 8 位）';
    btn.textContent = '设置密码并进入';
    p2.classList.remove('hidden');
  } else {
    title.textContent = '登录';
    hint.textContent = '请输入密码登录';
    btn.textContent = '登录';
    p2.classList.add('hidden');
  }
  ov.dataset.mode = mode;
  ov.classList.remove('hidden');
  qs('#authPassword').focus();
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
        await api('/api/auth/setup', { method: 'POST', body: { password: pw } });
      } else {
        await api('/api/auth/login', { method: 'POST', body: { password: pw } });
      }
      await bootstrap();
    } catch (e) {
      errEl.textContent = e.message;
    }
  };
  qs('#authSubmit').addEventListener('click', submit);
  qs('#authPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  qs('#authPassword2').addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
}

// ---------- 初始化 ----------

async function loadBootstrap() {
  const h = await api('/api/health');
  state.attach = h.attach || { ok: true };
  state.today = today();
}

async function bootstrap() {
  await loadBootstrap();
  hideAuthOverlay();
  state.planDate = state.planDate || today();
  hydrateIcons();
  await navigate();
}

async function init() {
  // 注入图标占位
  qsa('[data-ic]').forEach((el) => { el.innerHTML = icon(el.dataset.ic); });
  qs('#menuBtn').innerHTML = icon('menu');
  qs('#logoutBtn').innerHTML = icon('logout');

  const st = await api('/api/auth/status').catch(() => ({ initialized: false }));
  state.initialized = st.initialized;
  bindAuth();

  if (st.initialized) {
    // 已有 session 时直接进入；否则由 401 事件唤起登录层
    try {
      await api('/api/__ping');
      await bootstrap();
    } catch {
      showAuthOverlay('login');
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
    showAuthOverlay('login');
  });

  // 移动端侧边栏
  qs('#menuBtn').addEventListener('click', () => qs('#sidebar').classList.toggle('open'));
  delegate(qs('#sidebar'), 'click', '.nav-item', () => qs('#sidebar').classList.remove('open'));

  // 路由变化
  window.addEventListener('hashchange', navigate);

  // 全局搜索 → 台账（FR-PRJ-05）
  let searchTimer = null;
  qs('#globalSearch').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.projectQuery.q = e.target.value.trim();
      if (state.route.name !== 'projects' && state.route.name !== 'projectDetail') {
        location.hash = '#/projects';
      } else {
        navigate();
      }
    }, 300);
  });
}

init();
