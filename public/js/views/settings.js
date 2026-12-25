'use strict';

// 数据与设置（FR-SET-* / FR-IMP-* / 全局收费视图）

import { api, download } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { copyText } from '../util/clipboard.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { toast, err } from '../components/toast.js';
import { ensureDicts } from '../dicts.js';
import { icon } from '../icons.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

export async function load() {
  const [storage, backups, lifeCats, apiTokens] = await Promise.all([
    api('/api/settings/storage'),
    api('/api/settings/backups'),
    api('/api/life-categories').catch(() => ({ items: [] })),
    api('/api/settings/api-tokens').catch(() => ({ items: [] })),
  ]);
  await ensureDicts(true);   // 设置页是字典编辑入口，总是取最新
  state.storage = storage;
  state.backups = backups.items;
  state.lifeCategories = lifeCats.items || [];
  state.apiTokens = apiTokens.items || [];
}

async function reload() { await load(); refresh(); }

function bytes(n) { return n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : (n / 1024).toFixed(1) + ' KB'; }

export function render(viewEl, params) {
  // ---- 菜单合并：backup/import →「数据」(data)；storage/account →「账号与存储」(account)
  //           dict、recycle 保持不变。旧链接名做兼容映射。
  const LEGACY_MAP = { backup: 'data', import: 'data', storage: 'account', tools: 'modules', family: 'modules' };
  let section = params.section || 'theme';
  if (LEGACY_MAP[section]) section = LEGACY_MAP[section];

  const nav = [
    ['theme',   '界面主题', '自定义配色 · 明暗偏好'],
    ['dict',    '字典',     '下拉值 · 模板 · 分类 · 单位'],
    ['modules', '模块',     '工作 / 数据资料库 / 小工具 / 生活 / 家庭开关 · 导航排序'],
    ['notify',  '提醒通知', '顶部滚动提醒 · 临期条目'],
    ['data',    '数据',     '备份 · 恢复 · 导入 · 示例数据'],
    ['rules',   '运行规则', '状态切换限制 · 固定规则说明'],
    ['account', '账号与储存', '密码 · 存储用量 · 附件路径'],
    ['api',     'API 令牌',  '外部调用密钥 · 只读 / 读写'],
    ['recycle', '回收站',   '30 天内的已删除项目'],
  ];

  // ---------- 用"字符串先组装 + 一次性写入 + 真实 DOM 再渲染事件"的策略 ----------
  const tabsHTML = `
    <div class="page-head">
      <div class="page-ic">${icon('settings')}</div>
      <div><div class="page-tit">设置</div><div class="page-desc">主题外观 · 数据备份 · 字典与运行规则</div></div>
    </div>
    <div class="settings-tabs" role="tablist">
      ${nav.map(([key, label]) => `
        <a href="#/settings/${key}" class="${section === key ? 'active' : ''}" role="tab" aria-selected="${section === key}">${label}</a>
      `).join('')}
    </div>`;

  // 1) 先 capture 每个 section 的 body HTML（用于测试桩 fakeEl 的一次性断言）
  let bodyHTML;
  if (section === 'theme')   bodyHTML = captureHTML(renderTheme);
  else if (section === 'dict')    bodyHTML = captureHTML(renderDict);
  else if (section === 'modules') bodyHTML = captureHTML(renderModules);
  else if (section === 'notify')  bodyHTML = captureHTML(renderNotify);
  else if (section === 'rules')   bodyHTML = captureHTML(renderRules);
  else if (section === 'account') bodyHTML = captureHTML(renderAccountAndStorage);
  else if (section === 'api')     bodyHTML = captureHTML(renderApiTokens);
  else if (section === 'recycle') bodyHTML = captureHTML(renderRecycle);
  else                           bodyHTML = captureHTML(renderData);

  // 2) 一次性写入 viewEl：tabs + body 都写进同一根 innerHTML
  viewEl.innerHTML = `${tabsHTML}<div id="settingsBody">${bodyHTML}</div>`;

  // 3) 真实 DOM：取真实 settingsBody 再渲染一次 → 事件绑定落在真实节点上
  const bodyEl = viewEl.querySelector && viewEl.querySelector('#settingsBody');
  if (bodyEl && isDomNode(bodyEl)) {
    if (section === 'theme')   renderTheme(bodyEl);
    else if (section === 'dict')    renderDict(bodyEl);
    else if (section === 'modules') renderModules(bodyEl);
    else if (section === 'notify')  renderNotify(bodyEl);
    else if (section === 'rules')   renderRules(bodyEl);
    else if (section === 'account') renderAccountAndStorage(bodyEl);
    else if (section === 'api')     renderApiTokens(bodyEl);
    else if (section === 'recycle') renderRecycle(bodyEl);
    else                           renderData(bodyEl);
  }
}

// ---------- 合并后的「数据」面板：备份恢复 + 导入旧数据 + 示例数据 ----------
function renderData(el) {
  // ------------------------------------------------------------------
  // 渲染策略（同时兼容 浏览器 DOM / JSDOM / 测试桩 fakeEl）：
  //   1) 先用字符串模板生成「壳 + 占位容器」，一次性写入 el.innerHTML。
  //      这样 fakeEl / 测试桩直接能读到完整 innerHTML（因为是一次写入）。
  //   2) 然后尝试用 el.querySelector 拿到真实占位容器引用；如果能拿到
  //      （真实 DOM / JSDOM 场景），再把每个子版块 rerender 到真实引用上，
  //      这样事件绑定会直接落在真实 DOM 节点上（交互不丢）。
  // ------------------------------------------------------------------
  // 壳结构：分区标题 + <section class="__slot" data-slot="…"> 占位
  // 先渲染到内存字符串：每个子版块在 mirroringEl 上跑一次，捕获其生成的 HTML
  const htmlBackup  = captureHTML(renderBackup);
  const htmlImport  = captureHTML(renderImport);

  el.innerHTML = `
    <div class="section-title"><h2>备份与恢复</h2><span class="subtitle">数据只在 NAS 本地，没有云端副本</span></div>
    <section class="__slot" data-slot="backup">${htmlBackup}</section>
    <div class="section-title" style="margin-top:28px"><h2>导入旧项目数据</h2><span class="subtitle">Excel 批量导入，支持预览 · 校验 · 整批撤销</span></div>
    <section class="__slot" data-slot="import">${htmlImport}</section>
  `;

  // 真实 DOM 阶段：把事件重新绑到 section 里的真实节点。
  // 技巧：直接在真实占位 section 上重渲染一次（renderXxx 内部除了写 innerHTML 还会 addEventListener），
  //       这样事件落在真实节点上；同时 innerHTML 内容不变、完全相同。
  const realBackup  = el.querySelector && el.querySelector('section[data-slot="backup"]');
  const realImport  = el.querySelector && el.querySelector('section[data-slot="import"]');
  if (realBackup && isDomNode(realBackup)) renderBackup(realBackup);
  if (realImport && isDomNode(realImport)) renderImport(realImport);
}

// ---------- 合并后的「账号与存储」面板：主题/密码 + 存储用量/附件 ----------
function renderAccountAndStorage(el) {
  const htmlAccount = captureHTML(renderAccount);
  const htmlStorage = captureHTML(renderStorage);

  el.innerHTML = `
    <div class="section-title"><h2>账号设置</h2><span class="subtitle">登录密码</span></div>
    <section class="__slot" data-slot="account">${htmlAccount}</section>
    <div class="section-title" style="margin-top:28px"><h2>存储与附件</h2><span class="subtitle">用量统计 · 附件目录迁移</span></div>
    <section class="__slot" data-slot="storage">${htmlStorage}</section>
  `;

  const realAccount = el.querySelector && el.querySelector('section[data-slot="account"]');
  const realStorage = el.querySelector && el.querySelector('section[data-slot="storage"]');
  if (realAccount && isDomNode(realAccount)) { renderAccount(realAccount); initSecurity(realAccount); }
  if (realStorage && isDomNode(realStorage)) renderStorage(realStorage);
}

/* ----- 辅助 1：只捕获 renderXxx 写入节点的 innerHTML 字符串（不运行真实事件） ----- */
function captureHTML(renderFn) {
  const cap = { _h: '' };
  const sink = makeCaptureEl(cap);
  renderFn(sink);
  return cap._h;
}
function makeCaptureEl(cap) {
  const children = new Map();
  const self = {
    get innerHTML() { return cap._h; },
    set innerHTML(v) { cap._h = String(v || ''); },
    dataset: {}, value: '', checked: false, files: [], style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    querySelector(sel) {
      if (!children.has(sel)) children.set(sel, makeCaptureEl({ _h: '' }));
      return children.get(sel);
    },
    querySelectorAll() { return []; },
    addEventListener() {}, appendChild() {}, remove() {}, click() {},
    closest() { return self; },
  };
  return self;
}

/* ----- 辅助 2：判断是否为真实 DOM 节点（浏览器或 JSDOM 提供 Node） ----- */
function isDomNode(n) {
  if (typeof Node !== 'undefined' && n instanceof Node) return true;
  // JSDOM/SSR 有时没有全局 Node，但节点有 nodeType
  return n && typeof n.nodeType === 'number' && typeof n.addEventListener === 'function';
}

// DawnUI · Optimistic Switch 思路（Required Notice: Copyright 2026 清晨方白晓；见 LICENSE-DawnUI.md）
// 开关立即翻转、后台保存；超过 320ms 才显示「保存中」转圈；失败回弹并给原因 + 重试。
function bindOptimisticSwitch(inp, save, opts = {}) {
  if (!inp || inp._osBound) return;
  inp._osBound = true;
  const label = inp.closest('label.switch') || inp.closest('label') || inp.parentElement;
  let seq = 0;
  let slowTimer = 0;
  let savedTimer = 0;
  let errEl = null;
  const clearSaved = () => { clearTimeout(savedTimer); label?.classList.remove('sw-saved'); };
  const clearErr = () => {
    clearTimeout(slowTimer);
    clearSaved();
    if (errEl) { errEl.remove(); errEl = null; }
    label?.classList.remove('sw-error');
  };
  async function run(desired) {
    const my = ++seq;
    clearErr();
    label?.classList.remove('sw-saving');
    slowTimer = setTimeout(() => { if (my === seq) label?.classList.add('sw-saving'); }, 320);
    try {
      const res = await save(desired);
      if (my !== seq) return;
      clearTimeout(slowTimer);
      label?.classList.remove('sw-saving');
      label?.classList.add('sw-saved');
      savedTimer = setTimeout(() => label?.classList.remove('sw-saved'), 900);
      if (opts.onSuccess) opts.onSuccess(res, desired);
    } catch (e) {
      if (my !== seq) return;
      clearTimeout(slowTimer);
      label?.classList.remove('sw-saving');
      inp.checked = !desired;
      label?.classList.add('sw-error');
      if (opts.onRollback) opts.onRollback(e);
      const msg = (e && e.message) ? e.message : '保存失败';
      const host = label?.closest('.mod-row') || label;
      errEl = document.createElement('div');
      errEl.className = 'sw-err';
      errEl.setAttribute('role', 'alert');
      errEl.innerHTML = `<span>保存失败：${esc(msg)}</span><button type="button" class="sw-retry">重试</button>`;
      errEl.querySelector('button').addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        clearErr();
        const next = !inp.checked;
        inp.checked = next;
        run(next);
      });
      host?.insertAdjacentElement('afterend', errEl);
    }
  }
  inp.addEventListener('change', () => run(inp.checked));
}

// ---------- 备份恢复 ----------
function renderBackup(el) {
  const items = state.backups.map((b) => `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid var(--border)">
      <span>${esc(b.name)} <span style="color:var(--text-3);font-size:13.5px">${bytes(b.size)}</span></span>
      <span style="display:flex;gap:6px">
        <button class="btn btn-sm" data-dl="${esc(b.name)}">下载</button>
        <button class="btn btn-sm btn-danger" data-del="${esc(b.name)}">删除</button>
      </span>
    </div>`).join('') || '<div class="empty">暂无备份</div>';

  el.innerHTML = `<div class="card">
    <div class="card-head"><h2>备份</h2><button class="btn btn-primary btn-sm download-ring-btn" id="doBackup"><span class="dr-label">立即备份</span><span class="dr-ring" aria-hidden="true"></span><span class="dr-check" aria-hidden="true">${icon('check', { size: 16, stroke: 2.6 })}</span></button></div>
    <p style="color:var(--text-2);font-size:14.5px">数据只存在你的 NAS 上，没有云端副本。建议设置自动备份并定期把备份文件复制到移动硬盘或网盘。</p>
    <div id="backupList">${items}</div>
  </div>
  <div class="card">
    <div class="card-head"><h2>备份设置</h2></div>
    <div class="form-row"><label>自动备份时机（可多选）</label>
      <div style="display:flex;gap:14px;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:5px"><input type="checkbox" id="bkVisit"> 每次进入网页时</label>
        <label style="display:flex;align-items:center;gap:5px"><input type="checkbox" id="bkHourly"> 每整点自动一次</label>
        <label style="display:flex;align-items:center;gap:5px"><input type="checkbox" id="bkDaily"> 每天自动一次</label>
      </div></div>
    <div class="form-row"><label>备份文件保留总份数（自动+手动合计）</label>
      <input id="bkKeep" class="input" type="number" min="1" max="120" value="10" style="max-width:120px"></div>
    <button class="btn btn-primary" id="saveBkCfg">保存备份设置</button>
    <p id="bkCfgHint" style="color:var(--text-3);font-size:13.5px;margin-top:8px"></p>
  </div>
  <div class="card">
    <div class="card-head"><h2>恢复</h2></div>
    <input type="file" id="restoreInput" accept=".zip" style="display:none">
    <button class="btn" id="pickRestore">选择备份文件恢复</button>
    <p style="color:var(--red);font-size:14.5px;margin-top:8px">恢复会覆盖当前数据，操作前会自动做一次保护备份。</p>
  </div>

  <div class="card">
    <div class="card-head"><h2>示例数据</h2></div>
    <p style="color:var(--text-2);font-size:14.5px;margin-top:0">
      想先看看效果，可以生成 5 条示例项目（含超期、临期、坏账各一条）。看完一键清空，不会碰你自己录的数据。
    </p>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn" id="seedDemo">生成示例数据</button>
      <button class="btn btn-danger" id="clearDemo">清空示例数据</button>
    </div>
    <p id="demoHint" style="color:var(--text-3);font-size:13.5px;margin-bottom:0"></p>
  </div>`;

  el.querySelector('#seedDemo').addEventListener('click', async () => {
    const r = await api('/api/settings/seed-demo', { method: 'POST' });
    toast(r.seeded ? `已生成 ${r.seeded} 条示例` : '示例数据已存在，无需重复生成');
    reload();
  });
  el.querySelector('#clearDemo').addEventListener('click', async () => {
    if (!await confirmDialog({ message: '清空示例数据？（只删示例项目，你自己录的不受影响）' })) return;
    const r = await api('/api/settings/clear-demo', { method: 'POST' });
    toast(r.cleared ? `已清空 ${r.cleared} 条示例` : '当前没有示例数据');
    reload();
  });

  // DawnUI · Download Ring 思路（Required Notice: Copyright 2026 清晨方白晓；见 LICENSE-DawnUI.md）
  // 点备份后按钮收成进度环，完成后换成对勾确认；失败恢复按钮并提示。
  const backupBtn = el.querySelector('#doBackup');
  backupBtn.addEventListener('click', async () => {
    if (backupBtn.classList.contains('is-busy') || backupBtn.classList.contains('is-done')) return;
    backupBtn.classList.add('is-busy');
    backupBtn.disabled = true;
    backupBtn.setAttribute('aria-busy', 'true');
    const started = performance.now();
    try {
      await api('/api/settings/backup', { method: 'POST' });
      const wait = Math.max(0, 520 - (performance.now() - started));
      if (wait) await new Promise((r) => setTimeout(r, wait));
      backupBtn.classList.remove('is-busy');
      backupBtn.classList.add('is-done');
      backupBtn.disabled = false;
      backupBtn.setAttribute('aria-busy', 'false');
      toast('备份完成');
      await new Promise((r) => setTimeout(r, 620));
      reload();
    } catch (e) {
      backupBtn.classList.remove('is-busy', 'is-done');
      backupBtn.disabled = false;
      backupBtn.setAttribute('aria-busy', 'false');
      err(e.message);
    }
  });
  // 备份设置：载入当前值 + 保存
  el.querySelector('#saveBkCfg').addEventListener('click', async () => {
    try {
      const r = await api('/api/settings/backup-config', { method: 'PUT', body: {
        auto: {
          visit: el.querySelector('#bkVisit').checked,
          hourly: el.querySelector('#bkHourly').checked,
          daily: el.querySelector('#bkDaily').checked,
        },
        keep: Number(el.querySelector('#bkKeep').value),
      } });
      const tags = [];
      if (r.auto.visit) tags.push('每次进入网页');
      if (r.auto.hourly) tags.push('每整点');
      if (r.auto.daily) tags.push('每天');
      toast(`备份设置已保存：${tags.length ? tags.join('、') : '仅手动'} · 保留 ${r.keep} 份（总数）`);
    } catch (e) { err(e.message); }
  });
  api('/api/settings/backup-config').then((c) => {
    if (c && c.auto) {
      el.querySelector('#bkVisit').checked = !!c.auto.visit;
      el.querySelector('#bkHourly').checked = !!c.auto.hourly;
      el.querySelector('#bkDaily').checked = !!c.auto.daily;
      el.querySelector('#bkKeep').value = c.keep;
    }
  }).catch(() => {});
  el.querySelectorAll('[data-dl]').forEach((b) => b.addEventListener('click', () => download(`/api/settings/backups/${encodeURIComponent(b.dataset.dl)}`)));
  el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    await api(`/api/settings/backups/${encodeURIComponent(b.dataset.del)}`, { method: 'DELETE' }); reload();
  }));
  const ri = el.querySelector('#restoreInput');
  el.querySelector('#pickRestore').addEventListener('click', () => ri.click());
  ri.addEventListener('change', async () => {
    const fd = new FormData(); fd.append('file', ri.files[0]);
    try {
      const r = await api('/api/settings/restore', { method: 'POST', formData: fd });
      toast(`恢复完成：项目 ${r.counts.projects} 个、附件 ${r.attachments} 个`);
      location.hash = '#/home';
    } catch (e) { err(e.message); }
  });
}

// ---------- 字典（3a：各字段都能自定义添加，添加后同步出现在各处下拉） ----------
const DICT_CATS = [
  ['project_type',   '项目类型',       '新建/编辑项目、台账筛选、金额模式、默认资料模板'],
  ['project_status', '项目状态',       '项目状态下拉、看板列、筛选'],
  ['stage_tpl',      '阶段模板（自定义）', '自定义其他项目的阶段流程、看板列'],
  ['stage_tpl_compile', '编制阶段（主办）',  '编制项目（类型含「编制」）主办的阶段流程、看板列'],
  ['stage_tpl_compile_nonlead', '编制阶段（非主办）', '编制项目非主办的阶段流程、看板列'],
  ['stage_tpl_audit', '审核阶段（主办）',     '审核项目（类型含「审核」）主办的阶段流程、看板列'],
  ['stage_tpl_audit_nonlead', '审核阶段（非主办）', '审核项目非主办的阶段流程、看板列'],
  ['stage_tpl_custom','自定义阶段',       '无编制/审核标识项目的阶段流程、看板列'],
  ['major_type',     '专业类别',       '专业经办的专业类别'],
  ['source_category', '来源类别',       '项目来源的类别（公司/个人/其他）'],
  ['attach_cat',     '附件分类',       '附件的分类下拉'],
  ['doc_quick',      '快速添加资料',   '资料清单「快速添加」的可勾选字段'],
  ['corr_direction', '往来方向',       '往来记录的方向下拉'],
  ['corr_channel',   '往来渠道',       '往来记录的渠道下拉'],
];

// 家庭区字典：只放家居模块用到的分类，避免和工作区混在一起
const HOME_DICT_CATS = [
  ['supply_category', '用品分类', '家居用品的分类下拉（食品/药品/日用品…可自定义增减）'],
  ['equipment_category', '设备类别', '家居设备的类别下拉（家电/暖通/水暖/电子…可自定义增减）'],
];

const LIFE_COLORS = [
  ['red', '#D6336C'], ['orange', '#D97706'], ['green', '#6B8E23'],
  ['purple', '#8B5CF6'], ['blue', '#3B6EF5'], ['gray', '#8B6F4E'],
];
const lifeColorHex = (c) => {
  if (!c) return LIFE_COLORS[5][1];
  if (/^#/.test(c)) return c; // 自定义 hex
  return (LIFE_COLORS.find((x) => x[0] === c) || LIFE_COLORS[5])[1];
};

function renderLifeCatCard() {
  const list = state.lifeCategories || [];
  const rows = list.map((x, i, arr) => `
    <div class="dict-row" data-lcid="${x.id}">
      <span class="dict-idx">${i + 1}</span>
      <span class="life-cat-dot" style="background:${lifeColorHex(x.color)}"></span>
      <span class="dict-value" title="${esc(x.name)}">${esc(x.name)}</span>
      <div class="dict-actions">
        <button class="dict-btn" data-lcedit="${x.id}" title="修改">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M12 20h9M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button class="dict-btn dict-btn-del" data-lcdel="${x.id}" title="删除">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
      </div>
    </div>
  `).join('');
  const body = rows || `<div class="dict-empty">暂无分类，下面添加第一个</div>`;
  return `
    <section class="dict-card card">
      <header class="dict-card-head">
        <div class="dict-card-title">
          <h3>事件分类</h3>
          <span class="dict-count">${list.length} 项</span>
        </div>
        <p class="dict-card-hint">超级日历的快速筛选标签，支持自定义颜色</p>
      </header>
      <div class="dict-list">${body}</div>
      <footer class="dict-card-foot">
        <input class="input" id="lifeCatAdd" placeholder="新增分类名，回车添加" enterkeyhint="done">
        <button class="btn btn-primary btn-sm" id="lifeCatAddBtn">添加</button>
      </footer>
    </section>
  `;
}

function dictCardsHtml(cats) {
  return `<div class="dict-cats">
      ${cats.map(([cat, label, hint]) => {
        const list = (state.dicts[cat] || []);
        const rows = list.map((x, i, arr) => `
          <div class="dict-row" draggable="true" data-cat="${cat}" data-id="${x.id}">
            <span class="dict-idx">${i + 1}</span>
            <span class="dict-value" title="${esc(x.value)}">${esc(x.value)}</span>
            <div class="dict-actions">
              <button class="dict-btn"  data-topdict="${x.id}" title="置顶" ${i === 0 ? 'disabled' : ''}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M12 3l4 5h-3v8h-2V8H8l4-5z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 19h12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
              </button>
              <button class="dict-btn"  data-editdict="${x.id}" title="修改">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M12 20h9M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>
              <button class="dict-btn"  data-movedict="${x.id}" data-dir="up"   title="上移" ${i === 0 ? 'disabled' : ''}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M18 15l-6-6-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>
              <button class="dict-btn"  data-movedict="${x.id}" data-dir="down" title="下移" ${i === arr.length - 1 ? 'disabled' : ''}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>
              ${x.locked ? `<span class="dict-locked" title="系统固定项，不可删除">${icon('lock', { size: 13, stroke: 1.8 })}</span>` : `
              <button class="dict-btn dict-btn-del" data-deldict="${x.id}" title="删除">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>`}
            </div>
          </div>
        `).join('');

        const body = rows || `<div class="dict-empty">暂无字典值，下面添加第一个</div>`;

        return `
          <section class="dict-card card">
            <header class="dict-card-head">
              <div class="dict-card-title">
                <h3>${label}</h3>
                <span class="dict-count">${list.length} 项</span>
              </div>
              <p class="dict-card-hint">${hint}</p>
            </header>
            <div class="dict-list">${body}</div>
            <footer class="dict-card-foot">
              <input class="input" data-addinput="${cat}" placeholder="新增 ${label}，回车直接添加" enterkeyhint="done">
              <button class="btn btn-primary btn-sm" data-adddict="${cat}">添加</button>
            </footer>
          </section>
        `;
      }).join('')}
    </div>`;
}

function renderDict(el) {
  el.innerHTML = `
    <div class="section-title">
      <h2>工作区字典</h2>
      <span class="subtitle">在这里增删、排序的值会立即同步到所有下拉框、筛选项、导入模板</span>
    </div>
    ${dictCardsHtml(DICT_CATS)}

    <div class="section-title" style="margin-top:24px">
      <h2>家庭区字典</h2>
      <span class="subtitle">家居模块用到的分类，与「设置 → 模块」里的家庭模块配套</span>
    </div>
    ${dictCardsHtml(HOME_DICT_CATS)}

    <div class="section-title" style="margin-top:24px">
      <h2>生活区字典</h2>
      <span class="subtitle">超级日历的事件分类，仅此处维护的分类会显示为快速筛选标签；事件表单里临时输入的自定义分类为一次性使用</span>
    </div>
    <div class="dict-cats">
      ${renderLifeCatCard()}
    </div>
  `;

  el.querySelectorAll('[data-deldict]').forEach((b) => b.addEventListener('click', async () => {
    await api(`/api/dict/${b.dataset.deldict}`, { method: 'DELETE' });
    await ensureDicts(true);
    reload();
  }));

  // 修改字典值
  el.querySelectorAll('[data-editdict]').forEach((b) => b.addEventListener('click', () => {
    const item = Object.values(state.dicts).flat().find((x) => x.id === Number(b.dataset.editdict));
    if (!item) return;
    openModal({
      title: '修改字典值',
      body: `<div class="form-row"><label>新值 <span class="req">*</span></label><input id="dv" class="input" value="${esc(item.value)}"></div>`,
      footer: [{ text: '取消', class: '' }, { text: '保存', class: 'btn-primary', onClick: async (close) => {
        const v = document.getElementById('dv').value.trim();
        if (!v) { err('值不能为空'); return; }
        try {
          await api(`/api/dict/${item.id}`, { method: 'PATCH', body: { value: v } });
          close(); await ensureDicts(true); toast('已保存'); reload();
        } catch (e) { err(e.message); }
      } }],
    });
  }));

  // 上移 / 下移
  el.querySelectorAll('[data-movedict]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await api(`/api/dict/${b.dataset.movedict}/move`, { method: 'POST', body: { direction: b.dataset.dir } });
      await ensureDicts(true); reload();
    } catch (e) { err(e.message); }
  }));

  // 一键置顶
  el.querySelectorAll('[data-topdict]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await api(`/api/dict/${b.dataset.topdict}/top`, { method: 'POST' });
      await ensureDicts(true); reload();
    } catch (e) { err(e.message); }
  }));

  // 拖动排序（在同类别的 dict-list 内拖动）
  let dragCat = null, dragId = null;
  el.querySelectorAll('.dict-row').forEach((row) => {
    row.addEventListener('dragstart', () => { dragCat = row.dataset.cat; dragId = Number(row.dataset.id); row.classList.add('dragging'); });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
    row.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); row.classList.add('drag-over'); });
    row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
    row.addEventListener('drop', async (e) => {
      e.preventDefault(); e.stopPropagation(); row.classList.remove('drag-over');
      if (!dragCat || dragId == null || dragCat !== row.dataset.cat || Number(row.dataset.id) === dragId) return;
      const list = row.parentElement;
      const from = [...list.querySelectorAll('.dict-row')].find((r) => Number(r.dataset.id) === dragId);
      const to = row;
      if (!from || from === to) return;
      // 依据拖放目标在源元素之前/之后决定插入位置（Node 常量：preceding=2）
      list.insertBefore(from, (to.compareDocumentPosition(from) & 2) ? to.nextSibling : to);
      const ids = [...list.querySelectorAll('.dict-row')].map((r) => Number(r.dataset.id));
      const cat = dragCat; dragCat = null; dragId = null;
      try {
        await api('/api/dict/reorder', { method: 'POST', body: { category: cat, ids } });
        await ensureDicts(true); reload();
      } catch (e2) { err(e2.message); reload(); }
    });
  });

  const add = async (cat) => {
    const inp = el.querySelector(`[data-addinput="${cat}"]`);
    const v = (inp.value || '').trim();
    if (!v) return;
    await api('/api/settings/dict', { method: 'POST', body: { category: cat, value: v } });
    await ensureDicts(true);
    reload();
  };
  el.querySelectorAll('[data-adddict]').forEach((b) => b.addEventListener('click', () => add(b.dataset.adddict)));
  el.querySelectorAll('[data-addinput]').forEach((inp) => inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') add(e.target.dataset.addinput);
  }));

  // —— 生活区字典：事件分类 ——
  const reloadLifeCats = async () => { state.lifeCategories = (await api('/api/life-categories')).items || []; };
  const addLifeCat = async () => {
    const inp = el.querySelector('#lifeCatAdd');
    const v = (inp.value || '').trim();
    if (!v) return;
    try {
      await api('/api/life-categories', { method: 'POST', body: { name: v } });
      await reloadLifeCats(); toast('已添加'); reload();
    } catch (e) { err(e.message); }
  };
  const addBtn = el.querySelector('#lifeCatAddBtn');
  if (addBtn) addBtn.addEventListener('click', addLifeCat);
  const addInp = el.querySelector('#lifeCatAdd');
  if (addInp) addInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') addLifeCat(); });

  el.querySelectorAll('[data-lcdel]').forEach((b) => b.addEventListener('click', async () => {
    if (!await confirmDialog({ title: '确认删除？', message: '将删除该分类，已有事件不受影响。', okText: '删除' })) return;
    await api(`/api/life-categories/${b.dataset.lcdel}`, { method: 'DELETE' });
    await reloadLifeCats(); toast('已删除'); reload();
  }));

  el.querySelectorAll('[data-lcedit]').forEach((b) => b.addEventListener('click', () => {
    const item = (state.lifeCategories || []).find((x) => x.id === Number(b.dataset.lcedit));
    if (!item) return;
    const curHex = lifeColorHex(item.color);
    const presetHtml = LIFE_COLORS.map(([key, hex]) =>
      `<span class="lc-swatch" data-lccolor="${hex}" style="background:${hex};${curHex === hex ? 'outline:2px solid var(--primary);outline-offset:1px' : ''}" title="${key}"></span>`).join('');
    let bodyEl = null;
    openModal({
      title: '修改分类',
      body: `<div class="form-row"><label>名称 <span class="req">*</span></label><input id="lcName" class="input" value="${esc(item.name)}" maxlength="20"></div>
             <div class="form-row"><label>颜色</label>
               <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
                 ${presetHtml}
                 <input type="color" id="lcColor" value="${curHex}" style="width:36px;height:32px;border:1px solid var(--border);border-radius:6px;background:none;cursor:pointer;padding:2px">
                 <span id="lcColorVal" style="font-size:13.5px;color:var(--text-3);font-family:monospace">${curHex}</span>
               </div>
             </div>`,
      onMount: (el) => {
        bodyEl = el;
        const picker = el.querySelector('#lcColor');
        const val = el.querySelector('#lcColorVal');
        const swatches = el.querySelectorAll('.lc-swatch');
        const syncSwatches = (hex) => {
          swatches.forEach((s) => {
            s.style.outline = s.dataset.lccolor === hex ? '2px solid var(--primary)' : 'none';
            s.style.outlineOffset = s.dataset.lccolor === hex ? '1px' : '0';
          });
        };
        picker.addEventListener('input', () => { val.textContent = picker.value; syncSwatches(''); });
        swatches.forEach((s) => s.addEventListener('click', () => { picker.value = s.dataset.lccolor; val.textContent = s.dataset.lccolor; syncSwatches(s.dataset.lccolor); }));
      },
      footer: [{ text: '取消', class: '' }, { text: '保存', class: 'btn-primary', onClick: async (close) => {
        const v = bodyEl.querySelector('#lcName').value.trim();
        const color = bodyEl.querySelector('#lcColor').value;
        if (!v) { err('名称不能为空'); return; }
        try {
          await api(`/api/life-categories/${item.id}`, { method: 'PATCH', body: { name: v, color } });
          close(); await reloadLifeCats(); toast('已保存'); reload();
        } catch (e) { err(e.message); }
      } }],
    });
  }));
}

// ---------- 存储与附件 ----------
function renderStorage(el) {
  const s = state.storage;
  el.innerHTML = `<div class="card">
    <div class="card-head"><h2>存储用量</h2></div>
    <div class="grid grid-2">
      <div class="stat-card"><div class="stat-num">${bytes(s.dbSize)}</div><div class="stat-label">数据库（SSD）</div></div>
      <div class="stat-card"><div class="stat-num">${s.attach.human}</div><div class="stat-label">附件（${s.attach.files} 个）</div></div>
    </div>
    ${s.twoLocations ? '<p style="color:var(--orange);font-size:14.5px">检测到两处存储（数据 + 附件分离），备份时请确保两处都被保护。</p>' : ''}
  </div>
  <div class="card">
    <div class="card-head"><h2>附件存储位置</h2></div>
    <p style="color:var(--text-2);font-size:14.5px">当前：<code>${esc(s.attach.root)}</code></p>
    <div style="display:flex;gap:8px">
      <input id="newRoot" class="input" placeholder="新路径，如 /files" value="${esc(s.attach.root)}">
      <button class="btn" id="checkRoot">检测</button>
      <button class="btn btn-primary" id="migrate">迁移到此路径</button>
      <button class="btn" id="resetRoot" title="把附件目录改回默认位置（数据目录下的 files）">恢复默认</button>
    </div>
    <p style="color:var(--text-3);font-size:13.5px;margin-top:8px">迁移会先自动备份，搬完后清空原目录。附件多时耗时较长，请耐心等待。</p>
    <p style="color:var(--text-3);font-size:13.5px;margin-top:4px">若自定义路径填错已导致无法迁移，可用「恢复默认」回到默认位置重新配置。</p>
  </div>`;
  el.querySelector('#checkRoot').addEventListener('click', async () => {
    const r = await api('/api/settings/attach-root/check', { method: 'POST', body: { root: el.querySelector('#newRoot').value } });
    r.ok ? toast('目录可用') : err(r.reason);
  });
  el.querySelector('#migrate').addEventListener('click', async () => {
    if (!await confirmDialog({ message: '确认迁移附件目录？将自动备份并清空原目录。' })) return;
    try {
      const r = await api('/api/settings/migrate', { method: 'POST', body: { to_root: el.querySelector('#newRoot').value } });
      toast(`迁移完成，共 ${r.moved} 个文件`); reload();
    } catch (e) { err(e.message); }
  });
  el.querySelector('#resetRoot').addEventListener('click', async () => {
    if (!await confirmDialog({ message: '确认恢复到默认附件目录？将解除当前自定义路径，改为数据目录下的 files。' })) return;
    try {
      const r = await api('/api/settings/attach-root/reset', { method: 'POST' });
      toast('已恢复默认：' + r.root); reload();
    } catch (e) { err(e.message); }
  });
}

// ---------- 导入 ----------
function renderImport(el) {
  el.innerHTML = `<div class="card">
    <div class="card-head"><h2>导入旧项目数据</h2></div>
    <p style="color:var(--text-2);font-size:14.5px">下载模板（仅「说明 + 项目」两张表）→ 填好 → 上传 → 校验预览 → 确认导入。导入前会自动备份，可随时撤销整批。</p>
    <p style="color:var(--text-3);font-size:13.5px">模板里除了基础字段，还含「是否主办」和按你的阶段模板自动生成的各「XX完成日期」列。</p>
    <div style="display:flex;gap:8px;margin-bottom:12px">
      <button class="btn" id="dlTemplate">下载模板</button>
      <input type="file" id="importFile" accept=".xlsx,.csv" style="display:none">
      <button class="btn btn-primary" id="pickImport">上传文件</button>
    </div>
    <div id="importPreview"></div>
  </div>
  <div class="card"><div class="card-head"><h2>导入记录</h2></div><div id="importBatches"></div></div>`;

  el.querySelector('#dlTemplate').addEventListener('click', () => download('/api/import/template', 'zaojia-import-template.xlsx'));
  const fi = el.querySelector('#importFile');
  el.querySelector('#pickImport').addEventListener('click', () => fi.click());

  let pending = null;
  fi.addEventListener('change', async () => {
    const fd = new FormData(); fd.append('file', fi.files[0]);
    const name = fi.files[0].name;
    const p = await api(`/api/import/preview?name=${encodeURIComponent(name)}`, { method: 'POST', formData: fd }).catch((e) => { err(e.message); return null; });
    if (!p) return;
    pending = p;
    const errs = (p.errors || []).map((e) => `<div style="color:var(--red);font-size:14.5px">第 ${e.row} 行：${e.errors.map((x) => x.column + ' ' + x.reason).join('；')}</div>`).join('');
    el.querySelector('#importPreview').innerHTML = `
      <div style="padding:10px;background:#F3F5F8;border-radius:10px">
        <b>预览：</b>共 ${p.total} 行，可导入 <b>${p.okRows}</b> 行，有问题 <b style="color:var(--red)">${p.badRows}</b> 行
        ${p.subErrors.length ? `，子表问题 ${p.subErrors.length} 条` : ''}
        ${p.newDicts.length ? `<div style="font-size:13.5px;color:var(--orange);margin-top:4px">新字典值（将自动加入）：${p.newDicts.join('、')}</div>` : ''}
      </div>
      ${errs}
      ${p.allValid ? `<div style="margin-top:10px">
        <label>重复项目：</label><select id="dupStrategy" class="input" style="width:auto;min-height:36px"><option value="skip">跳过</option><option value="overwrite">覆盖</option><option value="import">仍然导入</option></select>
        <button class="btn btn-primary" id="confirmImport">确认导入</button>
      </div>` : `<div style="margin-top:10px;color:var(--text-3)">修正问题后重新上传</div>`}`;

    const cbtn = el.querySelector('#confirmImport');
    if (cbtn) cbtn.addEventListener('click', async () => {
      const strat = el.querySelector('#dupStrategy').value;
      const r = await api('/api/import/confirm', { method: 'POST', body: { rows: pending.rows, subSheets: pending.subSheets, duplicateStrategy: strat, addNewDicts: true } });
      toast(`导入成功 ${r.imported} 条，跳过 ${r.skipped} 条`);
      el.querySelector('#importPreview').innerHTML = '';
      loadBatches();
    });
  });

  const loadBatches = async () => {
    const r = await api('/api/import/batches');
    el.querySelector('#importBatches').innerHTML = r.items.map((b) => `
      <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border)">
        <span>${esc(b.batch_no)} · 导入 ${b.imported} / 跳过 ${b.skipped} ${b.revoked ? '<span class="badge gray">已撤销</span>' : ''}</span>
        ${!b.revoked ? `<button class="btn btn-sm btn-danger" data-revoke="${esc(b.batch_no)}">撤销</button>` : ''}
      </div>`).join('') || '<div class="empty">暂无导入记录</div>';
    el.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', () => {
      openModal({
        title: '撤销该批次导入',
        body: `<p style="margin:0 0 10px;color:var(--text-2)">撤销会把该批次导入的项目移入回收站，请验证登录密码：</p>
          <div class="form-row"><label>密码</label><input id="revPw" class="input" type="password" autocomplete="current-password" placeholder="登录密码"></div>`,
        footer: [
          { text: '取消', class: '' },
          { text: '确认撤销', class: 'btn-danger', onClick: async (close) => {
            const pw = document.getElementById('revPw').value;
            if (!pw) { err('请填写密码'); return; }
            try {
              await api(`/api/import/batches/${encodeURIComponent(b.dataset.revoke)}/revoke`, { method: 'POST', body: { password: pw } });
              close(); toast('已撤销'); loadBatches();
            } catch (e) { err(e.message); }
          } },
        ],
      });
    }));
  };
  loadBatches();
}

// ---------- 运行规则（可配置开关 + 固定规则说明） ----------
const RULE_DEFS = [
  { key: 'stage_gate', label: '阶段未完结，禁止切换至「待存档 / 待结算 / 已完结 / 已终止」', desc: '只要还有未完成的进度阶段，项目就不能切换成这几个状态。' },
  { key: 'fee_gate', label: '款项未收齐，禁止切换至「已完结 / 已终止」', desc: '应收金额大于已收金额时，项目不能切换成已完结/已终止（切到「待存档 / 待结算」不受此限）。' },
  { key: 'bad_debt_exempt', label: '坏账项目豁免上述限制', desc: '标记坏账后，上面两条规则不再拦截（否则坏账项目永远关不掉）。' },
  { key: 'stage_auto_advance', label: '看板拖拽自动推进阶段', desc: '拖到某个阶段时，之前的未完成阶段自动标记完成，目标阶段变为「进行中」，其后的阶段重置为「未开始」。关闭后拖拽只改当前阶段状态。' },
  { key: 'todo_writeback', label: '日程完成自动回写项目阶段', desc: '勾选完成来自项目阶段的日程时，自动回写并推进项目阶段；取消勾选则回退。关闭后只完成日程，不影响项目阶段。' },
  { key: 'defer_enabled', label: '允许日程顺延', desc: '开启后可使用单条顺延和一键顺延功能。关闭后顺延按钮隐藏，接口也会拒绝。' },
];
const FIXED_RULES = [
  // ---- 项目信息 ----
  { cat: '项目信息', items: [
    ['文号查重', '项目文号重复时仅提示，不阻止保存。'],
    ['项目编号查重', '手动填写的项目编号重复时直接拦截保存（区别于文号仅提示）；不填则按「年份-序号」自动生成。'],
    ['应完成日期', '委托时间 + 时限天数自动计算应完成日期；手动填过之后不再自动覆盖。应完成日期等于「初稿」阶段的计划日期，两者双向同步：改应完成日期会同步初稿计划日期，改初稿计划日期也会同步应完成日期。'],
    ['列表排序', '默认按状态分组，同状态下阶段越早越靠前；未超期的按应完成时间（=初稿计划日期）越临近越靠前，已超期或无应完成日期的按状态优先级、阶段顺序、编号排序。可切换为按编号/接收时间/应完成时间/新建时间排序。'],
  ]},
  // ---- 进度阶段 ----
  { cat: '进度阶段', items: [
    ['固定阶段节点', '「初稿」「报告」「完成」是所有阶段模板的固定节点，不可从字典中删除。新建项目时只有「初稿」设计划日期（=应完成日期），其余阶段计划日期留空，由用户自行填写。'],
    ['删除初稿节点', '用户可删除项目内的「初稿」阶段节点，删除后应完成日期仍然保留在项目信息中。此时超期判断：所有阶段都已完成则不算超期；有未完成阶段且已过应完成日期则算超期。'],
    ['实际完成日期', '填写实际完成日期后阶段自动变为「已完成」；清空日期则回到「进行中」。通过状态切换按钮改状态时，「已完成」自动记当天日期，切回「进行中 / 未开始」则清空日期。'],
    ['阶段推进（看板拖拽）', '拖到某个阶段：目标之前的未完成阶段自动标记完成，目标阶段变为「进行中」，其后的阶段重置为「未开始」。若目标阶段在该项目中不存在，则项目移回原位并提示。'],
    ['后置阶段完成联动前置', '为某个阶段明确填写实际完成日期时，自动将其之前所有未完成阶段标记为「已完成」，但这些前置阶段的完成日期留空，需手动补充。点「完成」按钮不触发此联动。'],
    ['阶段顺序约束', '同一项目不能同时有两个「进行中」阶段（开始新阶段会把旧的进行中重置为未开始）；上一阶段未完成时，不能开始下一阶段。'],
    ['阶段移动规则', '上下移动阶段时，顺序必须满足「已完成 → 进行中 → 未开始」，不允许交叉。已完成阶段不能移到进行中/未开始之后，进行中/未开始不能移到已完成之前。'],
    ['阶段按钮三态切换', '每个阶段可在「未开始 → 进行中 → 已完成」之间切换：未开始时点「开始」，进行中点「完成」，已完成点「撤销」回未开始。撤销时该阶段之后的所有阶段也会被重置为「未开始」，当前阶段指针回退到本阶段。'],
    ['当前阶段指针', '完成或撤销阶段后，当前阶段指针自动定位到第一个未完成阶段；全部完成则指向最后一个阶段。'],
  ]},
  // ---- 专业经办 ----
  { cat: '专业经办', items: [
    ['本人固定行', '每个项目固定一行「本人」经办（专业类别留空，代表本人），不可删除但可修改姓名、编制/审前金额、审后金额、备注。'],
    ['概览展示规则', '概览基础信息中的「专业经办」仅展示除「本人」以外的其他经办人。'],
    ['编制/审前、审后金额', '项目基本信息里的送审/审定造价是整个项目总造价；专业经办每行的编制/审前金额、审后金额是各经办拆分，均为选填、可不完整；编制类项目年度总结只读编制/审前金额，审核类项目才读审后金额并计算审核率；「本人」行是年度总结个人金额唯一来源，其他经办行不计入。'],
    ['合计金额', '专业经办表格底部显示合计行，分别汇总所有经办人的编制/审前金额、审后金额，未填显示—。'],
  ]},
  // ---- 项目状态与台账 ----
  { cat: '项目状态与台账', items: [
    ['阶段完成不自动改状态', '所有阶段都完成后，项目状态不会自动变成「待存档」等终态，需要手动切换（切换时受可配置规则校验）。'],
    ['主列表与完结台账分离', '项目主列表默认不含「已完结 / 已终止」，这两类单独归入完结台账。'],
    ['完结台账状态保护', '「待存档 / 待结算 / 已完结 / 已终止」是系统关键状态，不可从状态字典中删除。'],
    ['看板范围', '待存档 / 待结算 / 已完结 / 已终止 项目不进台账看板。'],
    ['看板阶段列', '看板列只展示阶段字典中配置的默认阶段（按字典顺序），不展示用户在项目里自行添加的自定义阶段。'],
    ['自定义阶段项目归属', '项目当前处于自定义阶段（不在字典默认阶段里）时，看板不单独成列，而是归到该项目第一个「未完成」的默认阶段列；若所有默认阶段都已完成，则归到最后一个默认阶段列。'],
    ['资料缺件统计', '所有已添加但未标记收到的资料都计入台账「缺件」统计；标记收到后不再计入。'],
  ]},
  // ---- 收费 ----
  { cat: '收费', items: [
    ['收费台账', '收款金额必须大于 0；合计应收 / 未收不含坏账项目；「本人收费」行不可删除，只能改金额。'],
  ]},
  // ---- 日程 ----
  { cat: '日程', items: [
    ['阶段事项回写', '勾完成来自项目阶段的事项会回写并推进项目阶段；取消勾选则回退。同一阶段只能加入计划一次。'],
    ['日程顺延', '单条顺延到明天；一键顺延只移动今天的未完成事项到明天，未来日期及之前未完成的事项不动。'],
    ['今日事项口径', '计划日期 ≤ 今天且未完成的事项（含历史顺延到今天的）都显示在今日列表。'],
  ]},
  // ---- 首页 ----
  { cat: '首页', items: [
    ['首页统计口径', '缺资料、超期预警、待存档等统计不含坏账与已删除项目。超期判断：有「初稿」节点时，初稿已完成则不计入超期，初稿未完成且已过应完成日期则计入。无「初稿」节点时，所有阶段已完成则不计入超期，有未完成阶段且已过应完成日期则计入。7天内预警同样以应完成日期为基准判断。'],
  ]},
  // ---- 知识库与书签 ----
  { cat: '知识库与书签', items: [
    ['笔记内容持久化', '笔记正文随列表接口一并返回，切换页面后重新加载不会丢失正文内容。'],
    ['书签列表布局', '书签以列表行展示，每行含网站图标、名称、域名、所属文件夹；操作按钮默认半透明，悬停时高亮。'],
    ['书签多选操作', '支持勾选单条或全选当前文件夹下的书签，可批量删除或批量移动到其他文件夹（含「未分类」）。'],
    ['书签批量删除', '批量删除前需二次确认，删除后不可恢复；切换文件夹会自动清空选中状态。'],
  ]},
  // ---- 密码管理 ----
  { cat: '密码管理', items: [
    ['账号标签与备注', '每条密码记录可包含多个账号，每个账号的标签（默认「账号1」「账号2」…）和备注均可修改，备注显示在账号名称后面。'],
  ]},
  // ---- 数据安全 ----
  { cat: '数据安全', items: [
    ['回收站', '删除项目进回收站保留 30 天，可还原；清空回收站后彻底删除（含附件文件），不可恢复。'],
    ['导入前自动备份', '批量导入项目 / 费用数据前会自动备份一次，导入出错可回滚。'],
  ]},
];

function renderRules(el) {
  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>可配置的运行规则</h2><button class="btn btn-primary" id="rulesSave">保存设置</button></div>
      <div style="color:var(--text-2);font-size:var(--fs-sm);margin-bottom:2px">控制项目状态切换、看板拖拽、日程联动等行为，保存后立即生效。</div>
      ${RULE_DEFS.map((r) => `
        <label class="switch" style="display:flex;justify-content:flex-start;gap:12px;padding:12px 0;border-bottom:1px solid var(--border-hair)">
          <input type="checkbox" data-rule="${r.key}" checked>
          <span class="slider"></span>
          <span style="flex:1;min-width:0">
            <span style="display:block;font-weight:600;font-size:var(--fs-base);color:var(--text);line-height:1.6">${r.label}</span>
            <span style="font-size:var(--fs-sm);color:var(--text-2);margin-top:4px;line-height:1.6">${r.desc}</span>
          </span>
        </label>`).join('')}
    </div>
    <div class="card" style="margin-top:16px">
      <div class="card-head"><h2>固定规则（不可修改，仅供了解）</h2></div>
      <div style="column-count:3;column-width:280px;column-gap:24px;padding:8px 12px 16px">
      ${FIXED_RULES.map((g) => `
        <div style="break-inside:avoid;margin-bottom:18px">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
            <span style="width:3px;height:15px;background:var(--primary);border-radius:2px;flex-shrink:0"></span>
            <span style="font-weight:700;font-size:var(--fs-sm);color:var(--text)">${g.cat}</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;padding-left:11px">
          ${g.items.map(([t, d]) => `
            <div>
              <div style="font-weight:600;font-size:13.5px;color:var(--text);line-height:1.5">${t}</div>
              <div style="font-size:13.5px;color:var(--text-2);margin-top:2px;line-height:1.6">${d}</div>
            </div>`).join('')}
          </div>
        </div>`).join('')}
      </div>
    </div>`;
  if (!isDomNode(el) || !el.querySelector) return;
  const saveBtn = el.querySelector('#rulesSave');
  const inputs = el.querySelectorAll('[data-rule]');
  api('/api/settings/rules').then((r) => {
    if (!el.querySelector) return;
    inputs.forEach((inp) => { inp.checked = !!r.items[inp.dataset.rule]; });
    if (saveBtn) saveBtn.addEventListener('click', async () => {
      const body = {};
      inputs.forEach((inp) => { body[inp.dataset.rule] = inp.checked; });
      try {
        await api('/api/settings/rules', { method: 'POST', body });
        toast('运行规则已保存');
      } catch (e) { err(e.message); }
    });
  }).catch(() => { /* 拉取失败时保持默认（全部开启）展示 */ });
}

// ---------- 模块：工作 / 工具 / 生活 / 家庭开关合并，外加导航排序 ----------
function renderModules(el) {
  const htmlWork = captureHTML(renderWorkModules);
  const htmlTools = captureHTML(renderToolModules);
  const htmlMini = captureHTML(renderMiniModules);
  const htmlLife = captureHTML(renderLifeModules);
  const htmlFamily = captureHTML(renderFamilyModules);
  const htmlNav = captureHTML(renderNavOrder);
  el.innerHTML = `
    <div class="section-title"><h2>导航排序</h2><span class="subtitle">工作 / 数据资料库 / 小工具 / 生活 / 家庭五个分组的位置</span></div>
    <section class="__slot" data-slot="nav">${htmlNav}</section>
    <div class="section-title" style="margin-top:24px"><h2>模块开关</h2><span class="subtitle">各模块是否出现在左侧导航，开关行右侧可调整子项顺序</span></div>
    <section class="__slot" data-slot="work">${htmlWork}</section>
    <section class="__slot" data-slot="tools">${htmlTools}</section>
    <section class="__slot" data-slot="mini">${htmlMini}</section>
    <section class="__slot" data-slot="life">${htmlLife}</section>
    <section class="__slot" data-slot="family">${htmlFamily}</section>
  `;
  if (!isDomNode(el) || !el.querySelector) return;
  const slot = (name) => {
    const n = el.querySelector(`section[data-slot="${name}"]`);
    return n && isDomNode(n) ? n : null;
  };
  const sw = slot('work'); if (sw) renderWorkModules(sw);
  const st = slot('tools'); if (st) renderToolModules(st);
  const sm = slot('mini'); if (sm) renderMiniModules(sm);
  const sl = slot('life'); if (sl) renderLifeModules(sl);
  const sf = slot('family'); if (sf) renderFamilyModules(sf);
  const sn = slot('nav'); if (sn) renderNavOrder(sn);

  bindItemMove(el);
}

// 子项上下移动（按钮直接放在各模块开关行里）
function bindItemMove(el) {
  if (!el || !el.querySelectorAll) return;
  const saveItems = async (g, next) => {
    const all = {};
    Object.keys(NAV_ITEM_DEFS).forEach((key) => { all[key] = itemOrderOf(key); });
    all[g] = next;
    try {
      const r = await api('/api/settings/nav-items', { method: 'PUT', body: { items: all } });
      state.navItems = r.items || all;
      window.__zj && window.__zj.refreshShell && window.__zj.refreshShell();
      renderModules(el);
    } catch (e) { err(e.message); }
  };
  const moveItem = (g, key, delta) => {
    if (g === 'family' && key === 'family-dashboard') return;   // 仪表盘固定在最前
    const cur = itemOrderOf(g);
    const i = cur.indexOf(key);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= cur.length) return;
    if (g === 'family' && j === 0) return;
    [cur[i], cur[j]] = [cur[j], cur[i]];
    saveItems(g, cur);
  };
  el.querySelectorAll('[data-item-up]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault();
    const [g, k] = b.dataset.itemUp.split('|');
    moveItem(g, k, -1);
  }));
  el.querySelectorAll('[data-item-down]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault();
    const [g, k] = b.dataset.itemDown.split('|');
    moveItem(g, k, 1);
  }));
}

const NAV_GROUP_DEFS = [
  ['work', '工作', '项目台账 · 年度总结 · 费用台账 · 工作日志'],
  ['tool', '数据资料库', '个人知识库 · 密码管理 · 书签管理'],
  ['mini', '小工具', '天数计算器 · 金额计算器 · 番茄钟 · 造价小工具'],
  ['life', '生活', '超级日历 · 健身 · 休闲娱乐'],
  ['family', '家庭', '仪表盘 · 家居 · 支出 · 健康'],
];

const NAV_ITEM_DEFS = {
  day: [['home', '首页总览'], ['plan', '日程计划']],
  work: [['projects', '项目台账'], ['annual', '年度总结'], ['fees', '费用台账'], ['worklog', '工作日志']],
  tool: [['notes', '个人知识库'], ['passwords', '密码管理'], ['links', '书签管理']],
  mini: [['mini-days', '天数计算器'], ['mini-rmb', '金额计算器'], ['mini-pomodoro', '番茄钟'], ['mini-cost', '造价小工具']],
  life: [['super-calendar', '超级日历'], ['fitness', '健身计划'], ['leisure', '休闲娱乐']],
  family: [['family-dashboard', '仪表盘'], ['family-home', '家居'], ['family-spend', '支出'], ['health', '健康']],
};

function itemOrderOf(g) {
  const known = NAV_ITEM_DEFS[g].map((x) => x[0]);
  const saved = (state.navItems || {})[g];
  const arr = Array.isArray(saved) ? saved.filter((k) => known.includes(k)) : [];
  known.forEach((k, i) => {
    if (arr.includes(k)) return;
    let pos = arr.length;
    for (let j = i + 1; j < known.length; j++) {
      const idx = arr.indexOf(known[j]);
      if (idx >= 0) { pos = idx; break; }
    }
    arr.splice(pos, 0, k);
  });
  return arr;
}

function renderNavOrder(el) {
  const order = Array.isArray(state.navOrder) && state.navOrder.length
    ? state.navOrder.slice() : ['work', 'tool', 'mini', 'life', 'family'];
  const def = (k) => NAV_GROUP_DEFS.find((x) => x[0] === k) || ['', k, ''];
  el.innerHTML = `
    <div class="card">
      <div style="color:var(--text-2);font-size:var(--fs-sm);margin-bottom:8px">
        「日常」「系统」固定在上下两端；工作、数据资料库、小工具、生活、家庭可用上移 / 下移调整，保存后左侧导航立即生效。
      </div>
      ${order.map((k, i) => `
        <div class="nav-order-row" data-nav-order-row="${k}">
          <span class="nav-order-handle" data-nav-drag="${k}" role="button" tabindex="0" title="拖动排序（↑↓ 键也可）" aria-label="拖动排序 ${def(k)[1]}">${icon('grip', { size: 16 })}</span>
          <span class="nav-order-idx">${i + 1}</span>
          <span class="nav-order-main"><b>${def(k)[1]}</b><span>${def(k)[2]}</span></span>
          <button class="icon-btn" data-nav-up="${k}" title="上移" ${i === 0 ? 'disabled' : ''}>${icon('chevU', { size: 16 })}</button>
          <button class="icon-btn" data-nav-down="${k}" title="下移" ${i === order.length - 1 ? 'disabled' : ''}>${icon('chevD', { size: 16 })}</button>
        </div>`).join('')}
    </div>`;
  if (!isDomNode(el) || !el.querySelector) return;

  const save = async (next) => {
    try {
      const r = await api('/api/settings/nav-order', { method: 'PUT', body: { order: next } });
      state.navOrder = r.order || next;
      window.__zj && window.__zj.refreshShell && window.__zj.refreshShell();
      renderNavOrder(el);
    } catch (e) { err(e.message); }
  };
  const move = (key, delta) => {
    const cur = (state.navOrder || order).slice();
    const i = cur.indexOf(key);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= cur.length) return;
    [cur[i], cur[j]] = [cur[j], cur[i]];
    save(cur);
  };
  el.querySelectorAll('[data-nav-up]').forEach((b) =>
    b.addEventListener('click', () => move(b.dataset.navUp, -1)));
  el.querySelectorAll('[data-nav-down]').forEach((b) =>
    b.addEventListener('click', () => move(b.dataset.navDown, 1)));

  // DawnUI · Snap Stack（磁吸排序）思路（Required Notice: Copyright 2026 清晨方白晓；见 LICENSE-DawnUI.md）
  // 拖动手柄排序：拖动行跟手，相邻行让位，松手后保存并重新吸附；键盘 ↑↓ 也可移动。
  let drag = null;
  el.querySelectorAll('[data-nav-drag]').forEach((h) => {
    const key = h.dataset.navDrag;
    h.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp') { e.preventDefault(); move(key, -1); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); move(key, 1); }
    });
    h.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      const row = h.closest('.nav-order-row');
      const rows = [...el.querySelectorAll('.nav-order-row')];
      const from = rows.indexOf(row);
      if (from < 0) return;
      e.preventDefault();
      const rects = rows.map((r) => r.getBoundingClientRect());
      const step = rows.length > 1 ? (rects[1].top - rects[0].top) : rects[0].height;
      drag = { row, rows, rects, from, to: from, startY: e.clientY, step, key };
      row.classList.add('dragging');
      if (h.setPointerCapture) { try { h.setPointerCapture(e.pointerId); } catch {} }
    });
    h.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dy = e.clientY - drag.startY;
      drag.row.style.transform = `translateY(${dy}px)`;
      const center = drag.rects[drag.from].top + drag.rects[drag.from].height / 2 + dy;
      let to = drag.from;
      for (let i = 0; i < drag.rows.length; i++) {
        if (i === drag.from) continue;
        const c = drag.rects[i].top + drag.rects[i].height / 2;
        if (i < drag.from && center < c) { to = i; break; }
        if (i > drag.from && center > c) to = i;
      }
      if (to !== drag.to) {
        drag.to = to;
        drag.rows.forEach((r, i) => {
          if (r === drag.row) return;
          let shift = 0;
          if (drag.from < to && i > drag.from && i <= to) shift = -drag.step;
          else if (drag.from > to && i >= to && i < drag.from) shift = drag.step;
          r.style.transform = shift ? `translateY(${shift}px)` : '';
        });
      }
    });
    const finish = async () => {
      if (!drag) return;
      const d = drag; drag = null;
      d.row.classList.remove('dragging');
      d.rows.forEach((r) => { r.style.transform = ''; });
      if (d.to !== d.from) {
        const cur = (state.navOrder || order).slice();
        const [item] = cur.splice(d.from, 1);
        cur.splice(d.to, 0, item);
        await save(cur);
      }
    };
    h.addEventListener('pointerup', finish);
    h.addEventListener('pointercancel', finish);
  });
}

// ---------- 工作模块开关（总开关 + 项目台账 / 年度总结 / 费用台账 / 工作日志） ----------
const WORK_MODULE_DEFS = [
  ['projects', '项目台账', '项目列表 · 进度 · 收支 · 资料'],
  ['annual',   '年度总结', '按委托 / 完成时间汇总年度'],
  ['fees',     '费用台账', '未收清 · 坏账 · 已收清'],
  ['worklog',  '工作日志', '按日期记录工作内容，可搜索追溯'],
];

function renderWorkModules(el) {
  const wm = { enabled: true, projects: true, annual: true, fees: true, worklog: true, ...(state.workModules || {}) };
  const order = itemOrderOf('work');
  const def = (k) => WORK_MODULE_DEFS.find((x) => x[0] === k) || [k, k, ''];
  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>工作模块</h2></div>
      <div class="card-hint">总开关关闭后整个「工作」分组从导航栏移除；子模块可单独开关，全部关闭时分组也会隐藏（仍可通过地址栏直接访问）。右侧箭头调整子项顺序。</div>
      <div class="mod-row">
        <label class="switch mod-switch">
          <input type="checkbox" data-work="enabled" ${wm.enabled !== false ? 'checked' : ''}>
          <span class="slider"></span>
          <span class="mod-main">
            <span class="mod-name">启用工作模块</span>
            <span class="mod-desc">关闭后「工作」分组整体隐藏</span>
          </span>
        </label>
      </div>
      ${order.map((k, i) => `
        <div class="mod-row">
          <label class="switch mod-switch">
            <input type="checkbox" data-work="${k}" ${wm[k] !== false ? 'checked' : ''} ${wm.enabled !== false ? '' : 'disabled'}>
            <span class="slider"></span>
            <span class="mod-main">
              <span class="mod-name">${def(k)[1]}</span>
              <span class="mod-desc">${def(k)[2]}</span>
            </span>
          </label>
          <button class="icon-btn" data-item-up="work|${k}" title="上移" ${i === 0 ? 'disabled' : ''}>${icon('chevU', { size: 14 })}</button>
          <button class="icon-btn" data-item-down="work|${k}" title="下移" ${i === order.length - 1 ? 'disabled' : ''}>${icon('chevD', { size: 14 })}</button>
        </div>`).join('')}
    </div>`;
  if (!isDomNode(el) || !el.querySelector) return;
  const master = el.querySelector('[data-work="enabled"]');
  const subs = [...el.querySelectorAll('[data-work]')].filter((i) => i.dataset.work !== 'enabled');
  const syncDisabled = () => subs.forEach((i) => { i.disabled = !master.checked; });
  syncDisabled();
  subs.forEach((inp) => {
    bindOptimisticSwitch(inp, (desired) => api('/api/settings/work-modules', { method: 'PUT', body: { [inp.dataset.work]: desired } }), {
      onSuccess: (r) => {
        state.workModules = r.modules || {};
        window.__zj && window.__zj.refreshShell && window.__zj.refreshShell();
      },
    });
  });
  bindOptimisticSwitch(master, (desired) => api('/api/settings/work-modules', { method: 'PUT', body: { enabled: desired } }), {
    onSuccess: (r) => {
      state.workModules = r.modules || {};
      syncDisabled();
      window.__zj && window.__zj.refreshShell && window.__zj.refreshShell();
    },
    onRollback: () => syncDisabled(),
  });
}

// ---------- 工具分类模块开关（总开关 + 5 个子模块） ----------
const TOOL_MODULE_DEFS = [
  ['notes',     '个人知识库', 'Markdown 笔记'],
  ['passwords', '密码管理',   '账号密码集中管理'],
  ['links',     '书签管理',   '网址收藏与导入'],
];

function renderToolModules(el) {
  const tm = { enabled: true, notes: true, passwords: true, links: true, ...(state.toolModules || {}) };
  const order = itemOrderOf('tool');
  const def = (k) => TOOL_MODULE_DEFS.find((x) => x[0] === k) || [k, k, ''];
  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>数据资料库模块</h2></div>
      <div class="card-hint">总开关关闭后整个「数据资料库」分组从导航栏移除；子模块可单独开关，全部关闭时分组也会隐藏（仍可通过地址栏直接访问）。右侧箭头调整子项顺序。</div>
      <div class="mod-row">
        <label class="switch mod-switch">
          <input type="checkbox" data-tool="enabled" ${tm.enabled !== false ? 'checked' : ''}>
          <span class="slider"></span>
          <span class="mod-main">
            <span class="mod-name">启用工具模块</span>
            <span class="mod-desc">关闭后「数据资料库」分组整体隐藏</span>
          </span>
        </label>
      </div>
      ${order.map((k, i) => `
        <div class="mod-row">
          <label class="switch mod-switch">
            <input type="checkbox" data-tool="${k}" ${tm[k] !== false ? 'checked' : ''} ${tm.enabled !== false ? '' : 'disabled'}>
            <span class="slider"></span>
            <span class="mod-main">
              <span class="mod-name">${def(k)[1]}</span>
              <span class="mod-desc">${def(k)[2]}</span>
            </span>
          </label>
          <button class="icon-btn" data-item-up="tool|${k}" title="上移" ${i === 0 ? 'disabled' : ''}>${icon('chevU', { size: 14 })}</button>
          <button class="icon-btn" data-item-down="tool|${k}" title="下移" ${i === order.length - 1 ? 'disabled' : ''}>${icon('chevD', { size: 14 })}</button>
        </div>`).join('')}
    </div>`;
  if (!isDomNode(el) || !el.querySelector) return;
  const master = el.querySelector('[data-tool="enabled"]');
  const subs = [...el.querySelectorAll('[data-tool]')].filter((i) => i.dataset.tool !== 'enabled');
  const syncDisabled = () => subs.forEach((i) => { i.disabled = !master.checked; });
  syncDisabled();
  subs.forEach((inp) => {
    bindOptimisticSwitch(inp, (desired) => api('/api/settings/tool-modules', { method: 'PUT', body: { [inp.dataset.tool]: desired } }), {
      onSuccess: (r) => {
        state.toolModules = r.modules || {};
        window.__zj && window.__zj.refreshShell && window.__zj.refreshShell();
      },
    });
  });
  bindOptimisticSwitch(master, (desired) => api('/api/settings/tool-modules', { method: 'PUT', body: { enabled: desired } }), {
    onSuccess: (r) => {
      state.toolModules = r.modules || {};
      syncDisabled();
      window.__zj && window.__zj.refreshShell && window.__zj.refreshShell();
    },
    onRollback: () => syncDisabled(),
  });
}

// ---------- 小工具模块开关（总开关 + 5 个小工具） ----------
const MINI_MODULE_DEFS = [
  ['mini-days',     '天数计算器', '起止日期相隔天数与工作日统计'],
  ['mini-rmb',      '金额计算器', '金额大写 · 下浮率 · 单方指标 · 折扣满减'],
  ['mini-pomodoro', '番茄钟',     '专注计时与任务统计'],
  ['mini-cost',     '造价小工具', '五金手册 · 造价计算 · 电缆转重量 · 冷媒剂换算'],
];

function renderMiniModules(el) {
  const mm = { enabled: true, 'mini-days': true, 'mini-rmb': true, 'mini-pomodoro': true, 'mini-cost': true, ...(state.miniModules || {}) };
  const order = itemOrderOf('mini');
  const def = (k) => MINI_MODULE_DEFS.find((x) => x[0] === k) || [k, k, ''];
  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>小工具模块</h2></div>
      <div class="card-hint">总开关关闭后整个「小工具」分组从导航栏移除；各小工具可单独开关，全部关闭时分组也会隐藏（仍可通过地址栏直接访问）。右侧箭头调整子项顺序。</div>
      <div class="mod-row">
        <label class="switch mod-switch">
          <input type="checkbox" data-mini="enabled" ${mm.enabled !== false ? 'checked' : ''}>
          <span class="slider"></span>
          <span class="mod-main">
            <span class="mod-name">启用小工具模块</span>
            <span class="mod-desc">关闭后「小工具」分组整体隐藏</span>
          </span>
        </label>
      </div>
      ${order.map((k, i) => `
        <div class="mod-row">
          <label class="switch mod-switch">
            <input type="checkbox" data-mini="${k}" ${mm[k] !== false ? 'checked' : ''} ${mm.enabled !== false ? '' : 'disabled'}>
            <span class="slider"></span>
            <span class="mod-main">
              <span class="mod-name">${def(k)[1]}</span>
              <span class="mod-desc">${def(k)[2]}</span>
            </span>
          </label>
          <button class="icon-btn" data-item-up="mini|${k}" title="上移" ${i === 0 ? 'disabled' : ''}>${icon('chevU', { size: 14 })}</button>
          <button class="icon-btn" data-item-down="mini|${k}" title="下移" ${i === order.length - 1 ? 'disabled' : ''}>${icon('chevD', { size: 14 })}</button>
        </div>`).join('')}
    </div>`;
  if (!isDomNode(el) || !el.querySelector) return;
  const master = el.querySelector('[data-mini="enabled"]');
  const subs = [...el.querySelectorAll('[data-mini]')].filter((i) => i.dataset.mini !== 'enabled');
  const syncDisabled = () => subs.forEach((i) => { i.disabled = !master.checked; });
  syncDisabled();
  subs.forEach((inp) => {
    bindOptimisticSwitch(inp, (desired) => api('/api/settings/mini-modules', { method: 'PUT', body: { [inp.dataset.mini]: desired } }), {
      onSuccess: (r) => {
        state.miniModules = r.modules || {};
        window.__zj && window.__zj.refreshShell && window.__zj.refreshShell();
      },
    });
  });
  bindOptimisticSwitch(master, (desired) => api('/api/settings/mini-modules', { method: 'PUT', body: { enabled: desired } }), {
    onSuccess: (r) => {
      state.miniModules = r.modules || {};
      syncDisabled();
      window.__zj && window.__zj.refreshShell && window.__zj.refreshShell();
    },
    onRollback: () => syncDisabled(),
  });
}

// ---------- 生活模块开关（总开关 + 超级日历 / 健身 / 休闲娱乐） ----------
const LIFE_MODULE_DEFS = [
  ['super-calendar', '超级日历', '日程 · 分类标记 · 一次性分类'],
  ['fitness',        '健身计划', '训练安排与打卡'],
  ['leisure',        '休闲娱乐', '出游计划与兴趣记录'],
];

function renderLifeModules(el) {
  const lm = { enabled: true, 'super-calendar': true, fitness: true, leisure: true, ...(state.lifeModules || {}) };
  const order = itemOrderOf('life');
  const def = (k) => LIFE_MODULE_DEFS.find((x) => x[0] === k) || [k, k, ''];
  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>生活模块</h2></div>
      <div class="card-hint">总开关关闭后整个「生活」分组从导航栏移除；子模块可单独开关，全部关闭时分组也会隐藏（仍可通过地址栏直接访问）。右侧箭头调整子项顺序。</div>
      <div class="mod-row">
        <label class="switch mod-switch">
          <input type="checkbox" data-life="enabled" ${lm.enabled !== false ? 'checked' : ''}>
          <span class="slider"></span>
          <span class="mod-main">
            <span class="mod-name">启用生活模块</span>
            <span class="mod-desc">关闭后「生活」分组整体隐藏</span>
          </span>
        </label>
      </div>
      ${order.map((k, i) => `
        <div class="mod-row">
          <label class="switch mod-switch">
            <input type="checkbox" data-life="${k}" ${lm[k] !== false ? 'checked' : ''} ${lm.enabled !== false ? '' : 'disabled'}>
            <span class="slider"></span>
            <span class="mod-main">
              <span class="mod-name">${def(k)[1]}</span>
              <span class="mod-desc">${def(k)[2]}</span>
            </span>
          </label>
          <button class="icon-btn" data-item-up="life|${k}" title="上移" ${i === 0 ? 'disabled' : ''}>${icon('chevU', { size: 14 })}</button>
          <button class="icon-btn" data-item-down="life|${k}" title="下移" ${i === order.length - 1 ? 'disabled' : ''}>${icon('chevD', { size: 14 })}</button>
        </div>`).join('')}
    </div>`;
  if (!isDomNode(el) || !el.querySelector) return;
  const master = el.querySelector('[data-life="enabled"]');
  const subs = [...el.querySelectorAll('[data-life]')].filter((i) => i.dataset.life !== 'enabled');
  const syncDisabled = () => subs.forEach((i) => { i.disabled = !master.checked; });
  syncDisabled();
  subs.forEach((inp) => {
    bindOptimisticSwitch(inp, (desired) => api('/api/settings/life-modules', { method: 'PUT', body: { [inp.dataset.life]: desired } }), {
      onSuccess: (r) => {
        state.lifeModules = r.modules || {};
        window.__zj && window.__zj.refreshShell && window.__zj.refreshShell();
      },
    });
  });
  bindOptimisticSwitch(master, (desired) => api('/api/settings/life-modules', { method: 'PUT', body: { enabled: desired } }), {
    onSuccess: (r) => {
      state.lifeModules = r.modules || {};
      syncDisabled();
      window.__zj && window.__zj.refreshShell && window.__zj.refreshShell();
    },
    onRollback: () => syncDisabled(),
  });
}

// ---------- 家庭模块开关（总开关 + 仪表盘 / 家居 / 支出 / 健康） ----------
const FAMILY_ITEM_DESC = {
  'family-dashboard': '家庭总览 · 保养 / 保修 / 保质期提醒',
  'family-home': '房屋 · 车辆 · 设备 · 用品 · 家政服务的保养、保修与记录',
  'family-spend': '资产购置、保养维修、医疗、保险合并统计',
  health: '家人、宠物的就诊、用药、疫苗与保险',
};

function renderFamilyModules(el) {
  const hm = { enabled: true, home: true, health: false, spend: true, ...(state.homeModules || {}) };
  const order = ['family-dashboard', ...itemOrderOf('family').filter((k) => k !== 'family-dashboard')];
  const labelOf = (k) => ({
    'family-dashboard': '仪表盘', 'family-home': '家居', 'family-spend': '支出', health: '健康',
  })[k] || k;
  // 导航项 key 与 homeModules 字段名不一致，开关要按模块字段存
  const HOME_KEY = { 'family-home': 'home', 'family-spend': 'spend', health: 'health' };
  // 仪表盘固定在最前，不参与开关和排序；其余子项都能单独开关、上下移动
  const LOCKED = new Set(['family-dashboard']);
  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>家庭模块</h2></div>
      <div class="card-hint">总开关关闭后整个「家庭」分组从导航栏移除（仍可通过地址栏直接访问）。「仪表盘」固定在最前、不可移动；「家居 / 支出 / 健康」可单独开关，右侧箭头调整顺序。</div>
      <div class="mod-row">
        <label class="switch mod-switch">
          <input type="checkbox" data-home="enabled" ${hm.enabled !== false ? 'checked' : ''}>
          <span class="slider"></span>
          <span class="mod-main">
            <span class="mod-name">启用家庭模块</span>
            <span class="mod-desc">关闭后「家庭」分组整体隐藏</span>
          </span>
        </label>
      </div>
      ${order.map((k, i) => {
        const arrows = `
          <button class="icon-btn" data-item-up="family|${k}" title="上移" ${i === 0 ? 'disabled' : ''}>${icon('chevU', { size: 14 })}</button>
          <button class="icon-btn" data-item-down="family|${k}" title="下移" ${i === order.length - 1 ? 'disabled' : ''}>${icon('chevD', { size: 14 })}</button>`;
        if (LOCKED.has(k)) {
          return `<div class="mod-row">
            <span class="mod-main">
              <span class="mod-name">${labelOf(k)} <span class="mod-tag">固定</span></span>
              <span class="mod-desc">${FAMILY_ITEM_DESC[k] || ''}</span>
            </span>
          </div>`;
        }
        const modKey = HOME_KEY[k] || k;
        return `<div class="mod-row">
          <label class="switch mod-switch">
            <input type="checkbox" data-home="${modKey}" ${hm[modKey] !== false ? 'checked' : ''} ${hm.enabled !== false ? '' : 'disabled'}>
            <span class="slider"></span>
            <span class="mod-main">
              <span class="mod-name">${labelOf(k)}</span>
              <span class="mod-desc">${FAMILY_ITEM_DESC[k] || ''}</span>
            </span>
          </label>${arrows}
        </div>`;
      }).join('')}
    </div>`;
  if (!isDomNode(el) || !el.querySelector) return;

  const master = el.querySelector('[data-home="enabled"]');
  const subs = [...el.querySelectorAll('[data-home]')].filter((i) => i.dataset.home !== 'enabled');
  const syncDisabled = () => subs.forEach((i) => { i.disabled = !master.checked; });

  subs.forEach((inp) => {
    bindOptimisticSwitch(inp, (desired) => api('/api/settings/home-modules', { method: 'PUT', body: { [inp.dataset.home]: desired } }), {
      onSuccess: (r) => {
        state.homeModules = r.modules || {};
        window.__zj && window.__zj.refreshShell && window.__zj.refreshShell();
      },
    });
  });
  bindOptimisticSwitch(master, (desired) => api('/api/settings/home-modules', { method: 'PUT', body: { enabled: desired } }), {
    onSuccess: (r) => {
      state.homeModules = r.modules || {};
      syncDisabled();
      window.__zj && window.__zj.refreshShell && window.__zj.refreshShell();
    },
    onRollback: () => syncDisabled(),
  });
}

// ---------- 顶部提醒通知 ----------
function renderNotify(el) {
  const nt = { ticker: true, ...(state.notify || {}) };
  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>顶部滚动提醒</h2></div>
      <div style="color:var(--text-2);font-size:var(--fs-sm);margin-bottom:4px">
        搜索框右侧会滚动显示 7 天内到期或已超期的项目应完成日、家庭保养 / 复诊 / 疫苗 / 保险缴费、食品保质期。点条目可直达对应页面。
      </div>
      <label class="switch" style="display:flex;justify-content:flex-start;gap:12px;padding:14px 0;border-bottom:1px solid var(--border-hair)">
        <input type="checkbox" data-notify="ticker" ${nt.ticker !== false ? 'checked' : ''}>
        <span class="slider"></span>
        <span style="flex:1;min-width:0">
          <span style="display:block;font-weight:600;font-size:var(--fs-base);color:var(--text);line-height:1.6">启用顶部滚动条</span>
          <span class="ticker-desc" style="font-size:var(--fs-sm);color:var(--text-2);margin-top:4px;line-height:1.6">关闭后只保留铃铛数字角标，不再滚动</span>
        </span>
      </label>
    </div>`;
  if (!isDomNode(el) || !el.querySelector) return;
  const inp = el.querySelector('[data-notify="ticker"]');
  bindOptimisticSwitch(inp, (desired) => api('/api/settings/notify', { method: 'PUT', body: { ticker: desired } }), {
    onSuccess: (r, desired) => {
      state.notify = r.notify || { ticker: desired };
      window.__zj && window.__zj.refreshTicker && window.__zj.refreshTicker();
    },
  });
}

// ---------- 回收站 ----------
async function renderRecycle(el) {
  el.innerHTML = `<div class="card">
    <div class="card-head"><h2>回收站（项目，30 天内可还原）</h2>
      <button class="btn btn-sm btn-danger hidden" id="clearRec">清空回收站</button>
    </div>
    <div id="recBody"><div class="empty">加载中…</div></div></div>`;
  const loadRec = async () => {
    const r = await api('/api/projects/recycle');
    const clearBtn = el.querySelector('#clearRec');
    if (clearBtn) clearBtn.classList.toggle('hidden', !r.items.length);
    el.querySelector('#recBody').innerHTML = r.items.map((p) => `
      <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border)">
        <span>${esc(p.name)} <span style="color:var(--text-3);font-size:13.5px">删除于 ${esc(String(p.deleted_at).slice(0, 16))}</span></span>
        <button class="btn btn-sm" data-restore="${p.id}">还原</button>
      </div>`).join('') || '<div class="empty">回收站为空</div>';
    el.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', async () => {
      await api(`/api/projects/${b.dataset.restore}/restore`, { method: 'POST' });
      toast('已还原'); loadRec();
    }));
    if (clearBtn) clearBtn.addEventListener('click', async () => {
      const n = r.items.length;
      const ok = await confirmDialog({
        title: '清空回收站',
        message: `将永久删除回收站里的 ${n} 个项目及其资料、费用、往来记录、附件文件，无法恢复。确定清空？`,
        okText: '永久删除',
      });
      if (!ok) return;
      try {
        const rr = await api('/api/projects/recycle/clear', { method: 'POST' });
        toast(`已彻底删除 ${rr.cleared} 个项目`); loadRec();
      } catch (e) { err(e.message); }
    });
  };
  loadRec();
}

// ---------- API 令牌（X-API-Key） ----------
function renderApiTokens(el) {
  const items = state.apiTokens || [];
  const isWrite = (s) => String(s || '').includes('write');
  const rows = items.map((t) => {
    const revoked = !!t.revoked_at;
    return `<tr style="${revoked ? 'opacity:.55' : ''}">
      <td>${esc(t.name)}</td>
      <td class="nw"><span class="badge ${isWrite(t.scopes) ? 'blue' : ''}">${isWrite(t.scopes) ? '读写' : '只读'}</span></td>
      <td class="nw">${esc(String(t.created_at || '').slice(0, 16))}</td>
      <td class="nw">${t.last_used_at ? esc(String(t.last_used_at).slice(0, 16)) : '<span style="color:var(--text-3)">—</span>'}</td>
      <td class="nw"><span class="badge ${revoked ? 'gray' : 'green'}">${revoked ? '已吊销' : '有效'}</span></td>
      <td class="nw" style="text-align:right">
        ${revoked
          ? `<button class="btn btn-sm btn-danger-fill" data-purge="${t.id}">删除</button>`
          : `<button class="btn btn-sm btn-danger" data-revoke="${t.id}">吊销</button>`}
      </td>
    </tr>`;
  }).join('');

  el.innerHTML = `<div class="card">
    <div class="card-head">
      <h2>API 令牌</h2>
      <div style="margin-left:auto"><button class="btn btn-primary btn-sm" data-new-token>新建令牌</button></div>
    </div>
    <div class="card-body">
      <div class="fam-hint" style="margin-bottom:12px">给脚本或第三方工具用：请求头带上 <code>X-API-Key: oa_xxx</code> 即可调用接口，不影响网页登录。明文只在创建时显示一次，库里只存哈希，忘了只能重新建。</div>
      ${items.length ? `<div class="table-wrap"><table class="table">
        <thead><tr><th>名称</th><th>权限</th><th>创建时间</th><th>最后使用</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : '<div class="empty">还没有 API 令牌</div>'}
    </div>
  </div>`;

  const newBtn = el.querySelector && el.querySelector('[data-new-token]');
  if (newBtn) newBtn.addEventListener('click', () => openTokenCreateModal());

  if (el.querySelectorAll) {
    el.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', async () => {
      const id = Number(b.dataset.revoke);
      const row = items.find((x) => Number(x.id) === id) || {};
      const ok = await confirmDialog({
        title: '确认吊销该令牌？',
        message: `吊销后「${row.name || ''}」立刻失效，用它的脚本会收到 401。记录会保留，不能恢复。`,
        okText: '吊销',
      });
      if (!ok) return;
      try {
        await api(`/api/settings/api-tokens/${id}`, { method: 'DELETE' });
        toast('已吊销');
        await reload();
      } catch (e) { err(e.message); }
    }));
    // 已吊销的令牌可以彻底删掉，避免列表里长期挂着
    el.querySelectorAll('[data-purge]').forEach((b) => b.addEventListener('click', async () => {
      const id = Number(b.dataset.purge);
      const row = items.find((x) => Number(x.id) === id) || {};
      const ok = await confirmDialog({
        title: '确认删除？',
        message: `将永久删除「${row.name || ''}」这条已吊销的令牌记录，删除后不可恢复。它已经失效，删除不影响任何调用。`,
        okText: '删除',
      });
      if (!ok) return;
      try {
        await api(`/api/settings/api-tokens/${id}/purge`, { method: 'DELETE' });
        toast('已删除');
        await reload();
      } catch (e) { err(e.message); }
    }));
  }
}

function openTokenCreateModal() {
  openModal({
    title: '新建 API 令牌',
    width: 520,
    body: `<div class="form-row"><label>名称</label><input id="tkName" class="input" maxlength="40" placeholder="如：NAS 备份脚本"></div>
      <div class="form-row" style="margin-top:12px"><label>权限</label>
        <div style="display:flex;gap:18px;align-items:center">
          <label style="display:flex;gap:6px;align-items:center;font-weight:400"><input type="radio" name="tkScope" value="read" checked>只读</label>
          <label style="display:flex;gap:6px;align-items:center;font-weight:400"><input type="radio" name="tkScope" value="read,write">读写</label>
        </div>
      </div>
      <div class="fam-hint" style="margin-top:12px">只读令牌只能查询（GET/HEAD）；读写令牌才能新增、修改、删除。</div>`,
    footer: [
      { text: '取消', class: '' },
      {
        text: '创建', class: 'btn-primary', onClick: async (close) => {
          const name = (document.getElementById('tkName').value || '').trim();
          if (!name) { err('请填写令牌名称'); return; }
          const picked = document.querySelector('input[name="tkScope"]:checked');
          const scopes = picked ? picked.value : 'read';
          try {
            const r = await api('/api/settings/api-tokens', { method: 'POST', body: { name, scopes } });
            close();
            await reload();
            showTokenPlain(r.token);
          } catch (e) { err(e.message); }
        },
      },
    ],
  });
}

// 明文只在这里显示一次；关闭后列表里没有任何地方能再看到
function showTokenPlain(token) {
  openModal({
    title: '令牌已创建',
    width: 560,
    body: `<div class="fam-hint" style="margin-bottom:10px">明文只显示这一次，关闭后无处可查，请马上复制保存。</div>
      <div style="display:flex;gap:8px">
        <input id="tkPlain" class="input" readonly value="${esc(token)}" style="font-family:monospace">
        <button class="btn btn-primary" id="tkCopy">复制</button>
      </div>`,
    onMount: (elm) => {
      const btn = elm.querySelector('#tkCopy');
      const inp = elm.querySelector('#tkPlain');
      if (!btn) return;
      btn.addEventListener('click', async () => {
        try {
          const ok = await copyText(token);
          if (ok) toast('已复制');
          else { if (inp && inp.select) inp.select(); err('复制失败，请手动选中复制'); }
        } catch { if (inp && inp.select) inp.select(); err('复制失败，请手动选中复制'); }
      });
    },
    footer: [{ text: '我已保存', class: 'btn-primary' }],
  });
}

// ---------- 账号 ----------
// ---------- 独立的「界面主题」面板（单列使用） ----------
function renderTheme(el) {
  // 测试/SSR 环境可能没有 localStorage，做兼容兜底
  const safeStorage = (typeof localStorage !== 'undefined') ? localStorage : { getItem: () => null };
  const currentTheme = safeStorage.getItem('theme') || 'paper';
  const currentMode  = ['light', 'dark', 'auto'].includes(safeStorage.getItem('mode')) ? safeStorage.getItem('mode') : 'light';
  const themeCards = [
    { id: 'paper', label: '晨雾微光', desc: '晨雾画布 · 毛玻璃卡片', swatch: '' },
    { id: 'apple', label: 'Aqua 蓝白', desc: '晴空蓝白 · 毛玻璃卡片', swatch: '' },
    { id: 'google', label: 'Google 极简', desc: 'Material 3 · 谷歌蓝 · 干净留白', swatch: '' },
  ].map((t) => `
    <label class="theme-card ${t.id === currentTheme ? 'is-active' : ''}" title="${t.desc}">
      <input type="radio" name="theme" value="${t.id}" ${t.id === currentTheme ? 'checked' : ''} hidden>
      <div class="theme-swatch sw-${t.id}"${t.swatch ? ` style="background:${t.swatch}"` : ''}></div>
      <div class="theme-meta">
        <div class="theme-name">${t.label}</div>
        <div class="theme-desc">${t.desc}</div>
      </div>
    </label>
  `).join('');

  // 明暗模式两段式切换按钮（仿 iOS Segmented）
  const modeSeg = `
    <div class="mode-seg" role="tablist" aria-label="明暗模式">
      <button class="mode-seg-btn ${currentMode === 'light' ? 'is-active' : ''}" data-mode="light">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="1.8"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        <span>明亮</span>
      </button>
      <button class="mode-seg-btn ${currentMode === 'dark' ? 'is-active' : ''}" data-mode="dark">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
        <span>暗黑</span>
      </button>
      <button class="mode-seg-btn ${currentMode === 'auto' ? 'is-active' : ''}" data-mode="auto">
        ${icon('monitor', { size: 16, stroke: 1.8 })}
        <span>跟随系统</span>
      </button>
    </div>`;

  // 顶栏品牌：自定义名字 + 图标（持久化 localStorage）
  const BRAND_ICON_LABELS = { workbench: '工作台', case: '公文包', book: '书', star: '星标', chart: '图表', bolt: '闪电', shield: '盾牌' };
  const brandIcons = (window.__zj && window.__zj.BRAND_ICONS) ? window.__zj.BRAND_ICONS : {};
  const currentBrandName = (localStorage.getItem('brandName') || '').trim() || '工作台';
  const currentBrandIcon = localStorage.getItem('brandIcon') || 'workbench';
  const brandIconBtns = Object.keys(brandIcons).length
    ? Object.entries(brandIcons).map(([id, svg]) => `
        <button class="brand-icon ${id === currentBrandIcon ? 'is-active' : ''}" data-bicon="${id}" title="${BRAND_ICON_LABELS[id] || id}">${svg}</button>`).join('')
    : '';

  el.innerHTML = `
    <div class="section-title"><h2>界面主题</h2><span class="subtitle">自定义配色 · 明暗模式</span></div>
    <div class="card">
      <div class="card-head"><h2>界面主题</h2></div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:16px">
        <p style="color:var(--text-2);font-size:14.5px;margin:0">3 种风格 × 明暗模式（明亮 / 暗黑 / 跟随系统），切换后即时生效并自动记住。</p>
        ${modeSeg}
      </div>
      <div class="theme-grid">${themeCards}</div>
    </div>
    <div class="card" style="margin-top:20px">
      <div class="card-head"><h2>命名你的工作台</h2></div>
      <p style="color:var(--text-2);font-size:14.5px;margin:0 0 12px">自定义顶栏左侧的图标与名字，修改后即时生效并记住。可上传一张自定义图片作为图标。</p>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <div class="brand-mark brand-mark-preview" id="brandPreview" aria-hidden="true"></div>
        <input id="brandName" class="input" maxlength="16" placeholder="工作台名字" value="${esc(currentBrandName)}" style="max-width:240px">
        <button class="btn btn-primary btn-sm" id="saveBrand">保存名字</button>
        <input type="file" id="brandFileInput" accept="image/*" class="hidden">
        <button class="btn btn-sm" id="pickBrandImage">上传图标</button>
        <button class="btn btn-sm" id="clearBrandImage" title="清除自定义图片，恢复预设图标">恢复预设</button>
      </div>
      <div class="brand-icons" style="margin-top:14px">${brandIconBtns}</div>
    </div>
    <div style="display:flex;justify-content:flex-end;margin-top:18px;user-select:none">
      <span style="color:var(--text-4);font-size:13.5px;letter-spacing:.4px">© 2026 ZHANG. All Rights Reserved.</span>
    </div>`;

  // 预览渲染：从服务器取自定义图标，取不到则显示预设图标
  const preview = el.querySelector('#brandPreview');
  const applyBrandTop = () => { if (window.__zj && window.__zj.applyBrand) window.__zj.applyBrand(); };
  const renderPreview = () => {
    preview.classList.remove('has-image');
    preview.style.backgroundImage = '';
    // 预设图标 id 从后端读（跨设备一致）
    fetch('/api/settings/brand-icon-id', { credentials: 'same-origin' })
      .then((r) => r.json())
      .then((j) => {
        const id = (j && j.id) || 'workbench';
        preview.innerHTML = (brandIcons[id] || brandIcons.workbench || '');
        localStorage.setItem('brandIcon', id);
        el.querySelectorAll('.brand-icon').forEach((b) => b.classList.toggle('is-active', b.dataset.bicon === id));
      })
      .catch(() => { preview.innerHTML = (brandIcons.workbench || ''); });
    fetch(`/api/settings/brand-icon?t=${Date.now()}`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('no-custom-icon'))))
      .then((blob) => {
        preview.classList.add('has-image');
        preview.style.backgroundImage = `url(${URL.createObjectURL(blob)})`;
        preview.innerHTML = '';
      })
      .catch(() => {});
  };
  renderPreview();

  // 名字：保存到服务器（跨设备同步），localStorage 仅作本地缓存
  const saveBrand = async () => {
    const v = (el.querySelector('#brandName').value || '').trim() || '工作台';
    try {
      await api('/api/settings/brand-name', { method: 'PUT', body: { name: v } });
      try { localStorage.setItem('brandName', v); } catch { /* ignore */ }
      applyBrandTop();
      toast('工作台名字已更新（跨设备同步）');
    } catch (e) { err(e.message); }
  };
  el.querySelector('#saveBrand').addEventListener('click', saveBrand);
  // 从服务器拉真实名字，覆盖输入框默认值
  fetch('/api/settings/brand-name', { credentials: 'same-origin' })
    .then((r) => r.json())
    .then((j) => { if (j && j.name) el.querySelector('#brandName').value = j.name; })
    .catch(() => {});

  // 上传图标：先本地裁剪/缩放，再传服务器（跨设备持久化，多次上传覆盖旧图）
  const fi = el.querySelector('#brandFileInput');
  el.querySelector('#pickBrandImage').addEventListener('click', () => fi.click());
  fi.addEventListener('change', () => {
    const file = fi.files && fi.files[0];
    fi.value = '';
    if (!file) return;
    if (!/^image\//.test(file.type)) { err('请选择图片文件'); return; }
    if (file.size > 15 * 1024 * 1024) { err('图片请控制在 15MB 以内'); return; }
    const reader = new FileReader();
    reader.onload = () => openBrandCrop(reader.result, async (dataURL) => {
      try {
        const blob = await (await fetch(dataURL)).blob();
        const fd = new FormData();
        fd.append('file', blob, 'brand-icon.png');
        await api('/api/settings/brand-icon', { method: 'PUT', formData: fd });
        toast('图标已上传，跨设备同步');
        applyBrandTop(); renderPreview();
      } catch (e) { err(e.message); }
    });
    reader.onerror = () => err('图片读取失败');
    reader.readAsDataURL(file);
  });

  // 恢复预设：删除服务器图 + 用当前预设
  el.querySelector('#clearBrandImage').addEventListener('click', async () => {
    try { await api('/api/settings/brand-icon', { method: 'DELETE' }); } catch { /* ignore */ }
    applyBrandTop(); renderPreview();
    toast('已恢复预设图标');
  });

  // 预设图标选择：切换预设并清除服务器自定义图，id 存后端（跨设备一致）
  el.querySelectorAll('[data-bicon]').forEach((b) => b.addEventListener('click', async () => {
    const iconId = b.dataset.bicon;
    try { await api('/api/settings/brand-icon-id', { method: 'PUT', body: { id: iconId } }); } catch (e) { err(e.message); }
    try { await api('/api/settings/brand-icon', { method: 'DELETE' }); } catch { /* ignore */ }
    el.querySelectorAll('[data-bicon]').forEach((x) => x.classList.toggle('is-active', x === b));
    renderPreview();
    applyBrandTop();
    toast('已切换预设图标');
  }));

  // 主题切换
  el.querySelectorAll('input[name="theme"]').forEach((radio) => radio.addEventListener('change', (e) => {
    if (window.__zj && window.__zj.applyTheme) window.__zj.applyTheme(e.target.value);
    // 同步卡片高亮态
    el.querySelectorAll('.theme-card').forEach((c) => c.classList.remove('is-active'));
    const target = el.querySelector(`input[name="theme"][value="${e.target.value}"]`);
    if (target) target.closest('.theme-card').classList.add('is-active');
  }));

  // 明暗切换
  el.querySelectorAll('.mode-seg-btn').forEach((b) => b.addEventListener('click', () => {
    if (window.__zj && window.__zj.applyMode) window.__zj.applyMode(b.dataset.mode);
    el.querySelectorAll('.mode-seg-btn').forEach((x) => x.classList.toggle('is-active', x === b));
  }));
}

// ---------- 图片裁剪弹窗：上传图标前可缩放/拖动选裁剪框 → 输出正方形 PNG ----------
function openBrandCrop(src, onCrop) {
  const B = 220;    // 裁剪框逻辑边长（CSS px）
  const OUT = 256;  // 输出图标边长（px），顶栏显示 22px，足够清晰
  const img = new Image();
  img.onload = () => {
    const W = img.naturalWidth, H = img.naturalHeight;
    const scale0 = Math.max(B / W, B / H);   // 初始"覆盖"整框
    let zoom = 1, ox = 0, oy = 0;
    let dragging = false, sx = 0, sy = 0;
    const clamp = () => {
      const dw = W * scale0 * zoom, dh = H * scale0 * zoom;
      ox = Math.max(B - dw, Math.min(0, ox));   // 图片始终盖满裁剪框
      oy = Math.max(B - dh, Math.min(0, oy));
    };
    const recenter = () => { ox = (B - W * scale0 * zoom) / 2; oy = (B - H * scale0 * zoom) / 2; clamp(); };
    recenter();

    let panel, imgEl, slider, label;
    const applyView = () => {
      const dw = W * scale0 * zoom, dh = H * scale0 * zoom;
      panel.style.width = dw + 'px'; panel.style.height = dh + 'px';
      panel.style.transform = `translate(${ox}px,${oy}px)`;
      imgEl.style.width = dw + 'px'; imgEl.style.height = dh + 'px';
      label.textContent = Math.round(zoom * 100) + '%';
      slider.value = zoom;
    };

    openModal({
      title: '裁剪工作台图标',
      body: `
        <div class="brand-crop-box" id="cropBox">
          <div class="brand-crop-panel" id="cropPanel"><img id="cropImg" alt=""></div>
        </div>
        <div class="brand-crop-ctrl">
          <button class="btn btn-sm" data-cz="-1">缩小</button>
          <input type="range" id="cropZoom" min="1" max="4" step="0.1" value="1">
          <span id="cropZoomLabel" style="font-variant-numeric:tabular-nums;min-width:44px;text-align:center">100%</span>
          <button class="btn btn-sm" data-cz="1">放大</button>
        </div>
        <p style="color:var(--text-3);font-size:13.5px;margin:8px 0 0;text-align:center">拖动图片调整位置，放大/缩小调整取景范围</p>`,
      footer: [
        { text: '取消', class: '' },
        { text: '裁剪并上传', class: 'btn-primary', onClick: (close) => {
            const dispScale = scale0 * zoom;              // CSS px / 图片px
            const sw = B / dispScale, sh = B / dispScale; // 取景范围（图片px）
            const srcX = -ox / dispScale, srcY = -oy / dispScale;
            const c = document.createElement('canvas'); c.width = OUT; c.height = OUT;
            c.getContext('2d').drawImage(img, srcX, srcY, sw, sh, 0, 0, OUT, OUT);
            close();
            onCrop(c.toDataURL('image/png'));
          } },
      ],
      onMount: (el) => {
        panel = el.querySelector('#cropPanel');
        imgEl = el.querySelector('#cropImg');
        slider = el.querySelector('#cropZoom');
        label = el.querySelector('#cropZoomLabel');
        imgEl.src = src;
        const box = el.querySelector('#cropBox');
        const setZoom = (z) => { zoom = Math.min(4, Math.max(1, z)); applyView(); };
        slider.addEventListener('input', () => setZoom(Number(slider.value)));
        el.querySelectorAll('[data-cz]').forEach((b) => b.addEventListener('click', () => setZoom(zoom + Number(b.dataset.cz) * 0.2)));
        box.addEventListener('wheel', (e) => { e.preventDefault(); setZoom(zoom + (e.deltaY < 0 ? 0.1 : -0.1)); }, { passive: false });
        box.addEventListener('pointerdown', (e) => {
          dragging = true; sx = e.clientX - ox; sy = e.clientY - oy;
          box.setPointerCapture(e.pointerId);
        });
        box.addEventListener('pointermove', (e) => { if (!dragging) return; ox = e.clientX - sx; oy = e.clientY - sy; clamp(); applyView(); });
        box.addEventListener('pointerup', () => { dragging = false; });
        applyView();
      },
    });
  };
  img.src = src;
}

// ---------- 账号设置（密码 / 安全） ----------
function renderAccount(el) {
  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>修改密码</h2></div>
      <div class="form-row"><label>原密码</label><input id="oldPw" class="input" type="password" autocomplete="current-password"></div>
      <div class="form-row"><label>新密码（至少 8 位，需包含字母和数字）</label><input id="newPw" class="input" type="password" autocomplete="new-password"></div>
      <div class="form-row"><label>确认新密码</label><input id="newPw2" class="input" type="password" autocomplete="new-password"></div>
      <button class="btn btn-primary" id="savePw">保存</button>
    </div>
    <div class="card">
      <div class="card-head"><h2>安全</h2></div>
      <label class="switch" style="display:flex;align-items:center;gap:12px;padding:12px 0">
        <input type="checkbox" id="securityLockBox" checked>
        <span class="slider"></span>
        <span style="flex:1;min-width:0;display:block;font-weight:600;font-size:var(--fs-base);color:var(--text);line-height:1.6">登录失败锁定（连错 5 次锁 10 分钟）</span>
      </label>
      <p class="hint" style="font-size:var(--fs-sm);color:var(--text-2);margin:0 0 12px;line-height:1.6">开启后，同一来源连错 5 次密码会临时锁定 10 分钟，防止暴力破解。关闭则无限流，仅建议对无风险网络使用。</p>
      <button class="btn btn-primary" id="saveSec">保存安全设置</button>
    </div>`;

  el.querySelector('#savePw').addEventListener('click', async () => {
    const newPw = el.querySelector('#newPw').value;
    const newPw2 = el.querySelector('#newPw2').value;
    if (newPw !== newPw2) { err('两次输入的新密码不一致'); return; }
    try {
      await api('/api/auth/password', { method: 'PUT', body: {
        oldPassword: el.querySelector('#oldPw').value,
        newPassword: newPw,
        confirmPassword: newPw2,
      } });
      toast('密码已修改');
      el.querySelector('#oldPw').value = '';
      el.querySelector('#newPw').value = '';
      el.querySelector('#newPw2').value = '';
    } catch (e) { err(e.message); }
  });

  el.querySelector('#saveSec').addEventListener('click', async () => {
    try {
      await api('/api/settings/security', { method: 'PUT', body: {
        securityLock: el.querySelector('#securityLockBox').checked,
      } });
      toast('安全设置已保存');
    } catch (e) { err(e.message); }
  });
}

// 加载安全开关当前状态
function initSecurity(el) {
  api('/api/settings/security').then((r) => {
    const box = el.querySelector('#securityLockBox');
    if (box) box.checked = r.securityLock !== false;
  }).catch(() => { /* 保持默认 */ });
}
