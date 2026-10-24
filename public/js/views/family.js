'use strict';

// 家庭·家居
// 路由：#/family（仪表板）、#/family/assets|maintenance|warranty|expiry|spend|providers、#/family/asset/:id
// 仪表板是独立入口，家居下面的页签只放资产相关的东西
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { today, diffDays } from '../util/date.js';
import { statCard } from '../components/statCard.js';
import { toast, err } from '../components/toast.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { toPicker } from '../components/datepicker.js';
import { icon } from '../icons.js';

const refresh = () => window.__zj && window.__zj.refreshAll();
const ymd = (s) => (s ? String(s).slice(0, 10) : '');

// 家居页签：保养不再单独一栏，放到各资产详情里（用户口径：车的事归车）
const TABS = [
  ['assets', '资产'],
  ['warranty', '保修'],
  ['expiry', '保质期'],
  ['spend', '支出'],
  ['providers', '服务商'],
];

const CATEGORIES = ['房屋', '车辆', '设备', '其他'];
const RECORD_TYPES = ['保养', '维修', '年检', '其他'];
const EXPIRY_CATEGORIES = ['食品', '药品', '日用品', '其他'];
const PROVIDER_TYPES = ['维修', '保洁', '家政', '安装', '其他'];
const CAT_GLYPH = { 房屋: 'home', 车辆: 'car', 设备: 'tools', 其他: 'archive' };
const CAT_COLOR = { 房屋: '#3B6EF5', 车辆: '#0E8A8A', 设备: '#8B5CF6', 其他: '#D97706' };
const ASSET_FILTERS = ['全部', ...CATEGORIES, '已归档'];

let spendYear = '';
let assetFilter = '全部';
let expiryFilter = '全部';

/** 分 -> '¥1,234.56'（无金额显示 —） */
function yuan(cents) {
  if (cents === null || cents === undefined || cents === '') return '—';
  const n = Number(cents) / 100;
  return '¥' + n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

/** 距今天数文案（正数 = 还剩） */
function dayLeft(dateStr) {
  if (!dateStr) return '';
  const n = diffDays(today(), dateStr);
  if (n < 0) return `已超期 ${-n} 天`;
  if (n === 0) return '今天';
  return `还剩 ${n} 天`;
}

/** 保质期等级：过期红、7 天内橙、30 天内黄、其余灰 */
function expiryLevel(dateStr) {
  const n = diffDays(today(), dateStr);
  if (n < 0) return { color: 'var(--red)', label: `已过期 ${-n} 天` };
  if (n === 0) return { color: 'var(--red)', label: '今天到期' };
  if (n <= 7) return { color: 'var(--orange)', label: `还剩 ${n} 天` };
  if (n <= 30) return { color: '#D97706', label: `还剩 ${n} 天` };
  return { color: 'var(--text-3)', label: `还剩 ${n} 天` };
}

/** 健康子模块是否开启（仪表板用它决定是否拉成员数据） */
function healthOn() {
  const hm = state.homeModules || {};
  return hm.enabled !== false && hm.health === true;
}

export async function load(params = {}) {
  if (params.id) {
    state.assetDetail = await api(`/api/assets/${params.id}`);
    return;
  }
  const tab = params.tab === 'maintenance' ? 'assets' : (params.tab || '');
  state.assetOverview = await api('/api/assets/overview');

  if (tab === 'assets') {
    const [active, archived] = await Promise.all([api('/api/assets'), api('/api/assets?archived=1')]);
    state.assets = active.assets || [];
    state.assetsArchived = archived.assets || [];
    return;
  }

  if (tab === 'spend') {
    state.familySpend = await api('/api/family/spend' + (spendYear ? `?year=${encodeURIComponent(spendYear)}` : ''));
    return;
  }
  if (tab === 'expiry') {
    state.expiryItems = (await api('/api/expiry')).items || [];
    return;
  }
  if (tab === 'providers') {
    state.providers = (await api('/api/providers')).providers || [];
    return;
  }

  // 仪表板
  state.assets = (state.assetOverview && state.assetOverview.assets) || [];
  state.familySpend = await api('/api/family/spend');
  state.healthPeople = [];
  if (healthOn()) {
    try { state.healthPeople = (await api('/api/health-people')).people || []; }
    catch { state.healthPeople = []; }
  }
}

export function render(viewEl, params = {}) {
  if (params.id) { renderAssetDetail(viewEl); return; }
  const tab = params.tab === 'maintenance' ? 'assets' : (params.tab || '');
  const ov = state.assetOverview
    || { counts: {}, assets: [], upcoming: [], overdue: [], mileage: [], warranty: [], expirySoon: [], recentRecords: [] };

  viewEl.innerHTML = `
    <div class="wk-pagehead">
      <div class="wk-ic" style="background:${CAT_COLOR.房屋}1A;color:${CAT_COLOR.房屋}">${icon(tab ? 'home' : 'projects', { size: 24 })}</div>
      <div>
        <div class="wk-tit">${tab ? '家居资产' : '仪表盘'}</div>
        <div class="wk-desc">${tab ? '房屋 · 车辆 · 设备，保养、保修、保质期集中管理' : '资产、保养、保修、保质期一屏掌握'}</div>
      </div>
      <div class="wk-ops">
        ${tab ? '' : `<button class="btn btn-sm" data-add-expiry>${icon('plus', { size: 14, stroke: 2 })}添加保质期</button>`}
        <button class="btn btn-primary btn-sm" data-add-asset>${icon('plus', { size: 15, stroke: 2 })}添加资产</button>
      </div>
    </div>
    ${tab ? `<div class="wk-tabs">${TABS.map(([k, label]) => `<a class="wk-tab ${tab === k ? 'on' : ''}" href="#/family/${k}">${label}</a>`).join('')}</div>` : ''}
    <div id="famBody"></div>`;

  const body = viewEl.querySelector('#famBody');
  if (!tab) body.innerHTML = renderDashboard(ov);
  else if (tab === 'assets') body.innerHTML = renderAssets();
  else if (tab === 'warranty') body.innerHTML = renderWarranty();
  else if (tab === 'expiry') body.innerHTML = renderExpiry();
  else if (tab === 'spend') body.innerHTML = renderSpend();
  else if (tab === 'providers') body.innerHTML = renderProviders();
  else body.innerHTML = '<div class="card"><div class="empty">未知页签</div></div>';

  bind(viewEl);
}

// ---------- 仪表板 ----------
function renderDashboard(ov) {
  const c = ov.counts || {};
  const upcoming = ov.upcoming || [];
  const overdue = ov.overdue || [];
  const km = ov.mileage || [];
  const nearKm = km.filter((r) => r.remain_km != null && r.remain_km <= 1000);
  const warranty = ov.warranty || [];
  const expiry = ov.expirySoon || [];
  const recent = ov.recentRecords || [];
  const dueCount = upcoming.length + overdue.length + nearKm.length;
  const expired = expiry.filter((x) => diffDays(today(), x.expire_date) < 0).length;

  const alertRow = (r, kind) => {
    const color = kind === 'overdue' ? 'var(--red)' : kind === 'mileage' ? '#0E8A8A' : 'var(--orange)';
    const tail = kind === 'mileage'
      ? `距下次 ${Number(r.next_mileage).toLocaleString()} km（还差 ${Math.max(0, r.remain_km).toLocaleString()} km）`
      : `${ymd(r.next_date)} · ${dayLeft(r.next_date)}`;
    return `<div class="fam-alert-row">
      <span class="fam-dot" style="background:${color}"></span>
      <div class="fam-alert-main">
        <b>${esc(r.asset_name)} · ${esc(r.title)}</b>
        <span>${tail}</span>
      </div>
      <a class="btn btn-sm" href="#/family/asset/${r.asset_id}">查看</a>
    </div>`;
  };

  const alerts = [
    ...overdue.map((r) => alertRow(r, 'overdue')),
    ...upcoming.map((r) => alertRow(r, 'upcoming')),
    ...nearKm.map((r) => alertRow(r, 'mileage')),
  ];

  const expiryRow = (x) => {
    const lv = expiryLevel(x.expire_date);
    return `<div class="fam-alert-row">
      <span class="fam-dot" style="background:${lv.color}"></span>
      <div class="fam-alert-main">
        <b>${esc(x.name)}${x.quantity ? ` <span class="fam-dim">${esc(x.quantity)}</span>` : ''}</b>
        <span>${ymd(x.expire_date)} · ${lv.label}${x.location ? ' · ' + esc(x.location) : ''}</span>
      </div>
      <a class="btn btn-sm" href="#/family/expiry">管理</a>
    </div>`;
  };

  const healthCard = healthOn() ? (() => {
    const people = state.healthPeople || [];
    const rows = people.slice().sort((a, b) => String(a.next_date || '9999').localeCompare(String(b.next_date || '9999')));
    return `<div class="card">
      <div class="card-head"><h2>健康摘要</h2><a class="btn btn-sm" href="#/health">进入健康</a></div>
      <div class="card-body">${rows.length ? rows.map((p) => `
        <div class="fam-row">
          <span class="fam-dot" style="background:#D6336C"></span>
          <div class="fam-row-main">
            <div class="fam-row-title">${esc(p.name)}${p.relation ? ` <span class="fam-dim">${esc(p.relation)}</span>` : ''}</div>
            <div class="fam-row-meta">就诊 ${p.visit_count || 0} 次 · 在用药 ${p.active_meds || 0} 种${p.next_date ? ` · 下次 ${ymd(p.next_date)}（${dayLeft(p.next_date)}）` : ''}</div>
          </div>
          <a class="btn btn-sm" href="#/health/person/${p.id}/overview">详情</a>
        </div>`).join('') : '<div class="empty">还没有家庭成员，点「进入健康」添加</div>'}</div>
    </div>`;
  })() : '';

  return `
    <div class="wk-stat-row cols-5">
      ${statCard(icon('home', { size: 15, stroke: 1.8 }), '#3B6EF5', c.total || 0, '', '资产总数', `房屋 ${c.house || 0} · 车辆 ${c.car || 0}`)}
      ${statCard(icon('alert', { size: 15, stroke: 1.8 }), '#D97706', dueCount, '', '待办保养', `超期 ${overdue.length} 条`)}
      ${statCard(icon('car', { size: 15, stroke: 1.8 }), '#0E8A8A', warranty.length, '', '保修临期', '90 天内')}
      ${statCard(icon('food', { size: 15, stroke: 1.8 }), '#D6336C', expiry.length, '', '保质期临期', `已过期 ${expired} 项`)}
      ${statCard(icon('money', { size: 15, stroke: 1.8 }), '#6B8E23', yuan((state.familySpend || {}).total_cents || 0), '', '今年支出', '购置 · 保养 · 医疗 · 保险')}
    </div>
    <div class="fam-two">
      <div class="card">
        <div class="card-head"><h2>保养提醒</h2><span class="fam-count">${alerts.length} 条</span></div>
        <div class="card-body fam-dash-body">${alerts.length ? alerts.join('') : '<div class="empty">暂无临期或超期提醒</div>'}</div>
      </div>
      <div class="card">
        <div class="card-head"><h2>保修临期（90 天内）</h2><div class="fam-chips"><span class="fam-count">${warranty.length} 条</span><a class="btn btn-sm" href="#/family/warranty">全部</a></div></div>
        <div class="card-body fam-dash-body">${warranty.length ? warranty.map((a) => `
          <div class="fam-alert-row">
            <span class="fam-dot" style="background:${CAT_COLOR[a.category] || CAT_COLOR.其他}"></span>
            <div class="fam-alert-main"><b>${esc(a.name)}</b><span>保修至 ${ymd(a.warranty_until)} · ${dayLeft(a.warranty_until)}</span></div>
            <a class="btn btn-sm" href="#/family/asset/${a.id}">查看</a>
          </div>`).join('') : '<div class="empty">暂无临期保修</div>'}</div>
      </div>
    </div>
    <div class="fam-two">
      <div class="card">
        <div class="card-head"><h2>保质期临期（30 天内）</h2><div class="fam-chips"><span class="fam-count">${expiry.length} 项</span><a class="btn btn-sm" href="#/family/expiry">全部</a></div></div>
        <div class="card-body fam-dash-body">${expiry.length ? expiry.map(expiryRow).join('') : '<div class="empty">暂无临期食品 / 物品</div>'}</div>
      </div>
      <div class="card">
        <div class="card-head"><h2>最近保养 / 维修</h2><span class="fam-count">${recent.length} 条</span></div>
        <div class="card-body fam-dash-body">${recent.length ? recent.map((r) => `
          <div class="fam-row">
            <span class="fam-dot" style="background:${r.type === '维修' ? 'var(--orange)' : CAT_COLOR[r.category] || CAT_COLOR.其他}"></span>
            <div class="fam-row-main">
              <div class="fam-row-title">${esc(r.asset_name)} · ${esc(r.type)}${r.vendor ? ` <span class="fam-dim">${esc(r.vendor)}</span>` : ''}</div>
              <div class="fam-row-meta">${ymd(r.date)}${r.note ? ` · ${esc(r.note)}` : ''}</div>
            </div>
            <b class="fam-amount">${yuan(r.cost_cents)}</b>
          </div>`).join('') : '<div class="empty">暂无记录</div>'}</div>
      </div>
    </div>
    ${healthCard}`;
}

// ---------- 资产列表 ----------
function renderAssets() {
  const archivedView = assetFilter === '已归档';
  const source = archivedView ? (state.assetsArchived || []) : (state.assets || []);
  const list = assetFilter === '全部' || archivedView ? source : source.filter((a) => a.category === assetFilter);
  const chips = `<div class="fam-filter-bar">
    <span class="fam-filter-label">筛选</span>
    ${ASSET_FILTERS.map((f) => `<button class="fam-filter ${assetFilter === f ? 'on' : ''}" data-asset-filter="${esc(f)}">${esc(f)}</button>`).join('')}
  </div>`;
  if (!list.length) {
    return `${chips}<div class="card"><div class="empty">${archivedView ? '没有已归档的资产' : '还没有资产，点击右上角「添加资产」开始记录'}</div></div>`;
  }
  return `${chips}<div class="fam-grid">${list.map((a) => {
    const color = CAT_COLOR[a.category] || CAT_COLOR.其他;
    const meta = [a.location, a.mileage_km != null ? `${Number(a.mileage_km).toLocaleString()} km` : '', a.warranty_until ? `保修至 ${a.warranty_until}` : ''].filter(Boolean);
    return `<a class="fam-card" href="#/family/asset/${a.id}">
      <div class="fam-card-top">
        <span class="fam-card-ic" style="background:${color}1A;color:${color}">${icon(CAT_GLYPH[a.category] || 'archive', { size: 20 })}</span>
        ${a.archived ? '<span class="badge gray">已归档</span>' : `<span class="badge" style="border-color:${color};color:${color}">${esc(a.category)}</span>`}
      </div>
      <div class="fam-card-name">${esc(a.name)}</div>
      <div class="fam-card-meta">${meta.length ? meta.map(esc).join(' · ') : '暂无补充信息'}</div>
      ${a.price_cents != null ? `<div class="fam-card-price">${yuan(a.price_cents)}</div>` : ''}
    </a>`;
  }).join('')}</div>`;
}

// ---------- 保修 ----------
function renderWarranty() {
  const ov = state.assetOverview || {};
  const list = (ov.assets || state.assets || []).filter((a) => a.warranty_until).slice()
    .sort((a, b) => String(a.warranty_until).localeCompare(String(b.warranty_until)));
  if (!list.length) return '<div class="card"><div class="empty">还没有登记保修期。在资产详情里填写「保修至」即可</div></div>';
  return `<div class="card"><div class="card-body">${list.map((a) => {
    const color = CAT_COLOR[a.category] || CAT_COLOR.其他;
    const left = diffDays(today(), a.warranty_until);
    const state0 = left < 0 ? '已过保' : left <= 90 ? `临期 · 还剩 ${left} 天` : `还剩 ${left} 天`;
    return `<div class="fam-row">
      <span class="fam-dot" style="background:${left < 0 ? 'var(--text-3)' : color}"></span>
      <div class="fam-row-main">
        <div class="fam-row-title">${esc(a.name)} <span class="badge" style="border-color:${color};color:${color}">${esc(a.category)}</span></div>
        <div class="fam-row-meta">保修至 ${ymd(a.warranty_until)} · ${state0}</div>
      </div>
      <a class="btn btn-sm" href="#/family/asset/${a.id}">详情</a>
    </div>`;
  }).join('')}</div></div>`;
}

// ---------- 保质期 ----------
function renderExpiry() {
  const all = state.expiryItems || [];
  const expired = all.filter((x) => diffDays(today(), x.expire_date) < 0).length;
  const in7 = all.filter((x) => { const n = diffDays(today(), x.expire_date); return n >= 0 && n <= 7; }).length;
  const in30 = all.filter((x) => { const n = diffDays(today(), x.expire_date); return n > 7 && n <= 30; }).length;
  const list = (expiryFilter === '全部' ? all : all.filter((x) => x.category === expiryFilter))
    .slice().sort((a, b) => String(a.expire_date).localeCompare(String(b.expire_date)));

  const chips = `<div class="fam-filter-bar">
    <span class="fam-filter-label">筛选</span>
    ${['全部', ...EXPIRY_CATEGORIES].map((f) => `<button class="fam-filter ${expiryFilter === f ? 'on' : ''}" data-expiry-filter="${esc(f)}">${esc(f)}</button>`).join('')}
    <span class="fam-total">已过期 ${expired} · 7 天内 ${in7} · 30 天内 ${in30}</span>
  </div>`;

  return `${chips}
    <div class="card">
      <div class="card-head"><h2>食品 / 物品保质期</h2>
        <button class="btn btn-sm" data-add-expiry>${icon('plus', { size: 14 })}添加</button></div>
      <div class="card-body">${list.length ? list.map((x) => {
        const lv = expiryLevel(x.expire_date);
        return `<div class="fam-row">
          <span class="fam-dot" style="background:${lv.color}"></span>
          <div class="fam-row-main">
            <div class="fam-row-title">${esc(x.name)}
              <span class="badge" style="border-color:${lv.color};color:${lv.color}">${esc(x.category)}</span>
              ${x.quantity ? `<span class="fam-dim">${esc(x.quantity)}</span>` : ''}</div>
            <div class="fam-row-meta">到期 ${ymd(x.expire_date)} · ${lv.label}${x.location ? ` · 存放 ${esc(x.location)}` : ''}${x.note ? ` · ${esc(x.note)}` : ''}</div>
          </div>
          <button class="icon-btn" data-edit-expiry="${x.id}" title="编辑">${icon('edit', { size: 16 })}</button>
          <button class="icon-btn icon-del" data-del-expiry="${x.id}" title="删除">${icon('trash', { size: 16 })}</button>
        </div>`;
      }).join('') : '<div class="empty">还没有记录。添加后按到期日排序，过期和临期会标红</div>'}</div>
    </div>`;
}

// ---------- 支出（家庭全口径） ----------
const SPEND_COLOR = { asset: '#3B6EF5', maintain: '#0E8A8A', medical: '#D6336C', insurance: '#6B8E23' };

function renderSpend() {
  const data = state.familySpend || { year: '', years: [], total_cents: 0, groups: [] };
  const years = data.years || [];
  const year = data.year || '';
  const groups = data.groups || [];
  const total = data.total_cents || 0;

  const yearChips = `<div class="fam-filter-bar">
    <span class="fam-filter-label">年份</span>
    ${years.map((y) => `<button class="fam-filter ${y === year ? 'on' : ''}" data-spend-year="${y}">${y} 年</button>`).join('')}
    <span class="fam-total">全年合计 ${yuan(total)}</span>
  </div>`;

  const cards = `<div class="fam-spend-cards">${groups.map((g) => `
    <div class="fam-spend-card">
      <div class="fam-spend-label"><span class="fam-dot" style="background:${SPEND_COLOR[g.key] || '#8A9BA8'}"></span>${esc(g.label)}</div>
      <div class="fam-spend-num">${yuan(g.total_cents)}</div>
      <div class="fam-spend-pct">${total ? Math.round((g.total_cents / total) * 100) : 0}%</div>
    </div>`).join('')}</div>`;

  const sections = groups.map((g) => `
    <div class="card">
      <div class="card-head">
        <h2>${esc(g.label)}</h2>
        <div class="fam-chips"><span class="fam-count">${g.items.length} 笔</span><span class="fam-total">${yuan(g.total_cents)}</span></div>
      </div>
      <div class="card-body">${g.items.length ? g.items.slice(0, 20).map((x) => `
        <div class="fam-row">
          <span class="fam-dot" style="background:${SPEND_COLOR[g.key] || '#8A9BA8'}"></span>
          <div class="fam-row-main">
            <div class="fam-row-title">${esc(x.name)}</div>
            <div class="fam-row-meta">${ymd(x.date)}${x.detail ? ` · ${esc(x.detail)}` : ''}</div>
          </div>
          <b class="fam-amount">${yuan(x.cost_cents)}</b>
        </div>`).join('') : '<div class="empty">该年份暂无此类支出</div>'}</div>
    </div>`).join('');

  return `${yearChips}${cards}${sections}`;
}

// ---------- 服务商 ----------
function renderProviders() {
  const rows = state.providers || [];
  return `<div class="card">
    <div class="card-head"><h2>常用服务商</h2>
      <button class="btn btn-sm" data-add-provider>${icon('plus', { size: 14 })}添加服务商</button></div>
    <div class="card-body">${rows.length ? rows.map((p) => `
      <div class="fam-row">
        <span class="fam-dot" style="background:#3B6EF5"></span>
        <div class="fam-row-main">
          <div class="fam-row-title">${esc(p.name)} <span class="badge blue">${esc(p.type)}</span></div>
          <div class="fam-row-meta">${p.phone ? `电话 ${esc(p.phone)}` : '未留电话'}${p.address ? ` · ${esc(p.address)}` : ''}${p.note ? ` · ${esc(p.note)}` : ''}</div>
        </div>
        <button class="icon-btn" data-edit-provider="${p.id}" title="编辑">${icon('edit', { size: 16 })}</button>
        <button class="icon-btn icon-del" data-del-provider="${p.id}" title="删除">${icon('trash', { size: 16 })}</button>
      </div>`).join('') : '<div class="empty">还没有服务商。把常约的维修、保洁、家政记下来，要用时不用翻手机</div>'}</div>
  </div>`;
}

// ---------- 资产详情 ----------
function renderAssetDetail(viewEl) {
  const detail = state.assetDetail;
  if (!detail || !detail.asset) { viewEl.innerHTML = '<div class="card"><div class="empty">资产不存在或已删除</div></div>'; return; }
  const a = detail.asset;
  const color = CAT_COLOR[a.category] || CAT_COLOR.其他;
  const info = [
    ['分类', a.category],
    ['位置', a.location || '—'],
    ['购入日期', a.buy_date ? ymd(a.buy_date) : '—'],
    ['购入价格', yuan(a.price_cents)],
    ['保修至', a.warranty_until ? `${ymd(a.warranty_until)}（${dayLeft(a.warranty_until)}）` : '—'],
    ['当前里程', a.mileage_km != null ? `${Number(a.mileage_km).toLocaleString()} km` : '—'],
  ];

  viewEl.innerHTML = `
    <div class="wk-pagehead">
      <div class="wk-ic" style="background:${color}1A;color:${color}">${icon(CAT_GLYPH[a.category] || 'archive', { size: 24 })}</div>
      <div>
        <div class="wk-tit">${esc(a.name)} ${a.archived ? '<span class="badge gray">已归档</span>' : ''}</div>
        <div class="wk-desc">${esc(a.category)}${a.location ? ' · ' + esc(a.location) : ''}</div>
      </div>
      <div class="wk-ops">
        <a class="btn btn-sm" href="#/family/assets">${icon('back', { size: 14 })}返回列表</a>
        <button class="btn btn-sm" data-edit-asset="${a.id}">${icon('edit', { size: 14 })}编辑</button>
        <button class="btn btn-sm btn-danger" data-del-asset="${a.id}">${icon('trash', { size: 14 })}删除</button>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h2>基本信息</h2></div>
      <div class="card-body"><div class="fam-info">${info.map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join('')}</div>
        ${a.note ? `<div class="fam-note">${esc(a.note)}</div>` : ''}</div>
    </div>
    <div class="card">
      <div class="card-head"><h2>保养提醒</h2>
        <button class="btn btn-sm" data-add-reminder="${a.id}">${icon('plus', { size: 14 })}添加提醒</button></div>
      <div class="card-body">${(detail.reminders || []).length ? (detail.reminders || []).map((r) => `
        <div class="fam-row ${r.active ? '' : 'is-off'}">
          <div class="fam-row-main">
            <div class="fam-row-title">${esc(r.title)} ${r.mode === 'mileage' ? '<span class="badge" style="border-color:#0E8A8A;color:#0E8A8A">按里程</span>' : '<span class="badge blue">按日期</span>'}${r.active ? '' : '<span class="badge gray">已停用</span>'}</div>
            <div class="fam-row-meta">${r.mode === 'date'
              ? (r.next_date ? `下次 ${ymd(r.next_date)}（${dayLeft(r.next_date)}）` : '未设置下次日期') + (r.interval_days ? ` · 每 ${r.interval_days} 天` : '')
              : (r.next_mileage != null ? `下次 ${Number(r.next_mileage).toLocaleString()} km` : '未设置下次里程') + (r.interval_km ? ` · 每 ${Number(r.interval_km).toLocaleString()} km` : '')}</div>
          </div>
          <button class="icon-btn" data-rec-reminder="${r.id}" title="记一次保养">${icon('check', { size: 16, stroke: 2.2 })}</button>
          <button class="icon-btn" data-edit-reminder="${r.id}" title="编辑">${icon('edit', { size: 16 })}</button>
          <button class="icon-btn icon-del" data-del-reminder="${r.id}" title="删除">${icon('trash', { size: 16 })}</button>
        </div>`).join('') : '<div class="empty">暂无保养提醒</div>'}</div>
    </div>
    <div class="card">
      <div class="card-head"><h2>保养 / 维修记录</h2>
        <button class="btn btn-sm" data-add-record="${a.id}">${icon('plus', { size: 14 })}添加记录</button></div>
      <div class="card-body">${(detail.records || []).length ? (detail.records || []).map((r) => `
        <div class="fam-row">
          <div class="fam-row-main">
            <div class="fam-row-title">${esc(r.type)}${r.vendor ? ` <span class="fam-dim">${esc(r.vendor)}</span>` : ''}</div>
            <div class="fam-row-meta">${ymd(r.date)}${r.mileage_km != null ? ` · ${Number(r.mileage_km).toLocaleString()} km` : ''}${r.note ? ` · ${esc(r.note)}` : ''}</div>
          </div>
          <b class="fam-amount">${yuan(r.cost_cents)}</b>
          <button class="icon-btn" data-edit-record="${r.id}" title="编辑">${icon('edit', { size: 16 })}</button>
          <button class="icon-btn icon-del" data-del-record="${r.id}" title="删除">${icon('trash', { size: 16 })}</button>
        </div>`).join('') : '<div class="empty">暂无记录</div>'}</div>
    </div>
    <div class="card">
      <div class="card-head"><h2>票据 / 说明书</h2>
        <label class="btn btn-sm" style="cursor:pointer">${icon('upload', { size: 14 })}上传
          <input type="file" hidden multiple data-file-input="${a.id}"></label></div>
      <div class="card-body">${(detail.files || []).length ? (detail.files || []).map((f) => `
        <div class="fam-row">
          <div class="fam-row-main">
            <div class="fam-row-title">${esc(f.file_name)}</div>
            <div class="fam-row-meta">${(f.file_size / 1024).toFixed(0)} KB · ${String(f.uploaded_at || '').slice(0, 10)}</div>
          </div>
          <a class="icon-btn" href="/api/assets/files/${f.id}/raw" target="_blank" title="预览">${icon('eye', { size: 16 })}</a>
          <a class="icon-btn" href="/api/assets/files/${f.id}/raw?download=1" title="下载">${icon('download', { size: 16 })}</a>
          <button class="icon-btn icon-del" data-del-file="${f.id}" title="删除">${icon('trash', { size: 16 })}</button>
        </div>`).join('') : '<div class="empty">暂无票据文件</div>'}</div>
    </div>`;

  bind(viewEl);
}

// ---------- 事件 ----------
function bind(viewEl) {
  // 必须从整页找按钮：页头里的「添加资产」不在 #famBody 里
  const root = viewEl;
  const after = async () => { await load(state.route.params); refresh(); };
  const on = (sel, fn) => root.querySelectorAll(sel).forEach((b) => b.addEventListener('click', () => fn(b)));

  const reminderOf = (id) => {
    const d = state.assetDetail;
    if (!d) return null;
    const r = (d.reminders || []).find((x) => x.id === Number(id));
    return r ? { ...r, asset_name: d.asset.name, category: d.asset.category, mileage_km: d.asset.mileage_km } : null;
  };
  const recordOf = (id) => ((state.assetDetail || {}).records || []).find((r) => r.id === Number(id));
  const expiryOf = (id) => (state.expiryItems || []).find((x) => x.id === Number(id));
  const providerOf = (id) => (state.providers || []).find((x) => x.id === Number(id));

  on('[data-spend-year]', async (b) => {
    spendYear = b.dataset.spendYear;
    await load(state.route.params);
    refresh();
  });
  on('[data-asset-filter]', (b) => { assetFilter = b.dataset.assetFilter; refresh(); });
  on('[data-expiry-filter]', (b) => { expiryFilter = b.dataset.expiryFilter; refresh(); });
  on('[data-add-asset]', () => assetModal(null, after));
  on('[data-edit-asset]', (b) => {
    const fromDetail = (state.assetDetail || {}).asset;
    const fromList = [...(state.assets || []), ...(state.assetsArchived || [])]
      .find((a) => a.id === Number(b.dataset.editAsset));
    assetModal(fromDetail || fromList || null, after);
  });
  on('[data-del-asset]', async (b) => {
    const a = (state.assetDetail || {}).asset;
    if (!await confirmDialog({ title: '删除资产', message: `确定删除「${a ? a.name : ''}」？相关保养记录、提醒和票据会一并删除。` })) return;
    try {
      await api(`/api/assets/${b.dataset.delAsset}`, { method: 'DELETE' });
      toast('已删除');
      location.hash = '#/family/assets';
    } catch (e) { err(e.message); }
  });
  on('[data-add-record]', (b) => recordModal(Number(b.dataset.addRecord), null, null, after));
  on('[data-rec-reminder]', (b) => {
    const rm = reminderOf(b.dataset.recReminder);
    if (!rm) return;
    recordModal(rm.asset_id, rm, null, after);
  });
  on('[data-edit-record]', (b) => {
    const rec = recordOf(b.dataset.editRecord);
    const a = (state.assetDetail || {}).asset;
    if (rec && a) recordModal(a.id, null, rec, after);
  });
  on('[data-del-record]', async (b) => {
    if (!await confirmDialog({ title: '删除记录', message: '确定删除这条保养 / 维修记录？' })) return;
    try { await api(`/api/assets/records/${b.dataset.delRecord}`, { method: 'DELETE' }); toast('已删除'); await after(); } catch (e) { err(e.message); }
  });
  on('[data-add-reminder]', (b) => reminderModal(Number(b.dataset.addReminder), null, after));
  on('[data-edit-reminder]', (b) => {
    const rm = reminderOf(b.dataset.editReminder);
    const a = (state.assetDetail || {}).asset;
    if (rm && a) reminderModal(a.id, rm, after);
  });
  on('[data-del-reminder]', async (b) => {
    if (!await confirmDialog({ title: '删除提醒', message: '确定删除这条保养提醒？对应日程事项也会移除。' })) return;
    try { await api(`/api/assets/reminders/${b.dataset.delReminder}`, { method: 'DELETE' }); toast('已删除'); await after(); } catch (e) { err(e.message); }
  });
  on('[data-del-file]', async (b) => {
    if (!await confirmDialog({ title: '删除文件', message: '确定删除这个票据文件？' })) return;
    try { await api(`/api/assets/files/${b.dataset.delFile}`, { method: 'DELETE' }); toast('已删除'); await after(); } catch (e) { err(e.message); }
  });

  // 保质期
  on('[data-add-expiry]', () => expiryModal(null, after));
  on('[data-edit-expiry]', (b) => { const x = expiryOf(b.dataset.editExpiry); if (x) expiryModal(x, after); });
  on('[data-del-expiry]', async (b) => {
    const x = expiryOf(b.dataset.delExpiry);
    if (!await confirmDialog({ title: '删除保质期记录', message: `确定删除「${x ? x.name : ''}」？` })) return;
    try { await api(`/api/expiry/${b.dataset.delExpiry}`, { method: 'DELETE' }); toast('已删除'); await after(); } catch (e) { err(e.message); }
  });

  // 服务商
  on('[data-add-provider]', () => providerModal(null, after));
  on('[data-edit-provider]', (b) => { const p = providerOf(b.dataset.editProvider); if (p) providerModal(p, after); });
  on('[data-del-provider]', async (b) => {
    const p = providerOf(b.dataset.delProvider);
    if (!await confirmDialog({ title: '删除服务商', message: `确定删除「${p ? p.name : ''}」？` })) return;
    try { await api(`/api/providers/${b.dataset.delProvider}`, { method: 'DELETE' }); toast('已删除'); await after(); } catch (e) { err(e.message); }
  });

  root.querySelectorAll('[data-file-input]').forEach((inp) => inp.addEventListener('change', async () => {
    const assetId = inp.dataset.fileInput;
    const files = [...inp.files];
    if (!files.length) return;
    const fd = new FormData();
    files.forEach((f) => fd.append('file', f));
    try {
      const r = await api(`/api/assets/${assetId}/files`, { method: 'POST', formData: fd });
      const bad = (r.results || []).find((x) => x.error);
      if (bad) err(bad.error); else toast('已上传');
      await after();
    } catch (e) { err(e.message); }
  }));
}

// ---------- 表单 ----------
const field = (label, html) => `<div class="form-row"><label>${label}</label>${html}</div>`;
const textInput = (name, value, placeholder = '') =>
  `<input class="input" data-f="${name}" value="${esc(value ?? '')}" placeholder="${esc(placeholder)}">`;
const dateInput = (name, value) => `<input class="input" data-f="${name}" data-date value="${esc(value ?? '')}" placeholder="YYYY-MM-DD">`;
const moneyInput = (name, cents) =>
  `<input class="input" data-f="${name}" type="number" step="0.01" value="${cents != null ? (cents / 100).toFixed(2) : ''}" placeholder="元">`;
const selectInput = (name, options, value) =>
  `<select class="input" data-f="${name}">${options.map((o) => `<option ${o === value ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;

function attachPickers(el) {
  el.querySelectorAll('[data-date]').forEach((i) => toPicker(i));
}
function fv(el, name) {
  const i = el.querySelector(`[data-f="${name}"]`);
  return i ? String(i.value || '').trim() : '';
}
function centsOf(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}
function intOf(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function assetModal(asset, after) {
  const a = asset || {};
  let bodyEl = null;
  openModal({
    title: asset ? '编辑资产' : '添加资产',
    width: 560,
    body: `<div class="form-grid">
      ${field('名称', textInput('name', a.name, '如：家里的小车'))}
      ${field('分类', selectInput('category', CATEGORIES, a.category || '设备'))}
      ${field('位置', textInput('location', a.location, '如：主卧 / 车库'))}
      ${field('购入日期', dateInput('buy_date', a.buy_date))}
      ${field('购入价格', moneyInput('price_cents', a.price_cents))}
      ${field('保修至', dateInput('warranty_until', a.warranty_until))}
      ${field('当前里程（km）', textInput('mileage_km', a.mileage_km, '仅车辆需要'))}
    </div>
    ${field('备注', `<textarea class="input" data-f="note" rows="3">${esc(a.note ?? '')}</textarea>`)}
    ${asset ? `<label class="fam-check"><input type="checkbox" data-f="archived" ${a.archived ? 'checked' : ''}> 归档（不在资产列表显示，资料保留）</label>` : ''}`,
    onMount: (el) => { bodyEl = el; attachPickers(el); },
    footer: [
      { text: '取消', class: '' },
      {
        text: '保存', class: 'btn-primary', onClick: async (close) => {
          const body = {
            name: fv(bodyEl, 'name'),
            category: fv(bodyEl, 'category'),
            location: fv(bodyEl, 'location'),
            buy_date: fv(bodyEl, 'buy_date'),
            price_cents: centsOf(fv(bodyEl, 'price_cents')),
            warranty_until: fv(bodyEl, 'warranty_until'),
            mileage_km: intOf(fv(bodyEl, 'mileage_km')),
            note: fv(bodyEl, 'note'),
          };
          if (asset) {
            const box = bodyEl.querySelector('[data-f="archived"]');
            body.archived = box && box.checked ? 1 : 0;
          }
          if (!body.name) { err('名称不能为空'); return; }
          try {
            if (asset) await api(`/api/assets/${asset.id}`, { method: 'PUT', body });
            else await api('/api/assets', { method: 'POST', body });
            close(); toast(asset ? '已保存' : '已添加'); await after();
          } catch (e) { err(e.message); }
        },
      },
    ],
  });
}

function recordModal(assetId, reminder, record, after) {
  const r = record || {};
  const rmId = reminder ? reminder.id : '';
  let bodyEl = null;
  openModal({
    title: record ? '编辑记录' : (reminder ? `记录保养：${reminder.title}` : '添加保养 / 维修记录'),
    width: 560,
    body: `<div class="form-grid">
      ${field('日期', dateInput('date', r.date || today()))}
      ${field('类型', selectInput('type', RECORD_TYPES, r.type || '保养'))}
      ${field('金额', moneyInput('cost_cents', r.cost_cents))}
      ${field('商家', textInput('vendor', r.vendor, '如：4S 店 / 物业'))}
      ${field('里程（km）', textInput('mileage_km', r.mileage_km))}
    </div>
    ${reminder ? `<div class="fam-hint">保存后会按「${esc(reminder.title)}」的间隔顺延${reminder.mode === 'mileage' ? '里程' : '日期'}提醒。</div>` : ''}
    ${field('备注', `<textarea class="input" data-f="note" rows="3">${esc(r.note ?? '')}</textarea>`)}`,
    onMount: (el) => { bodyEl = el; attachPickers(el); },
    footer: [
      { text: '取消', class: '' },
      {
        text: '保存', class: 'btn-primary', onClick: async (close) => {
          const body = {
            date: fv(bodyEl, 'date') || today(),
            type: fv(bodyEl, 'type'),
            cost_cents: centsOf(fv(bodyEl, 'cost_cents')),
            vendor: fv(bodyEl, 'vendor'),
            mileage_km: intOf(fv(bodyEl, 'mileage_km')),
            note: fv(bodyEl, 'note'),
          };
          if (rmId) body.reminder_id = rmId;
          try {
            if (record) await api(`/api/assets/records/${record.id}`, { method: 'PUT', body });
            else await api(`/api/assets/${assetId}/records`, { method: 'POST', body });
            close(); toast('已保存'); await after();
          } catch (e) { err(e.message); }
        },
      },
    ],
  });
}

function reminderModal(assetId, reminder, after) {
  const r = reminder || {};
  let bodyEl = null;
  openModal({
    title: reminder ? '编辑保养提醒' : '添加保养提醒',
    width: 560,
    body: `<div class="form-grid">
      ${field('提醒名称', textInput('title', r.title, '如：换机油 / 清洗空调'))}
      ${field('方式', selectInput('mode', ['按日期', '按里程'], r.mode === 'mileage' ? '按里程' : '按日期'))}
      ${field('下次日期', dateInput('next_date', r.next_date))}
      ${field('间隔天数', textInput('interval_days', r.interval_days, '完成后顺延的天数'))}
      ${field('下次里程（km）', textInput('next_mileage', r.next_mileage))}
      ${field('间隔里程（km）', textInput('interval_km', r.interval_km, '完成后顺延的里程'))}
    </div>
    <label class="fam-check"><input type="checkbox" data-f="active" ${r.active === 0 ? '' : 'checked'}> 启用（按日期提醒会生成日程事项）</label>
    ${field('备注', `<textarea class="input" data-f="note" rows="2">${esc(r.note ?? '')}</textarea>`)}`,
    onMount: (el) => { bodyEl = el; attachPickers(el); },
    footer: [
      { text: '取消', class: '' },
      {
        text: '保存', class: 'btn-primary', onClick: async (close) => {
          const mode = fv(bodyEl, 'mode') === '按里程' ? 'mileage' : 'date';
          const body = {
            title: fv(bodyEl, 'title'),
            mode,
            next_date: fv(bodyEl, 'next_date'),
            interval_days: intOf(fv(bodyEl, 'interval_days')),
            next_mileage: intOf(fv(bodyEl, 'next_mileage')),
            interval_km: intOf(fv(bodyEl, 'interval_km')),
            active: bodyEl.querySelector('[data-f="active"]').checked ? 1 : 0,
            note: fv(bodyEl, 'note'),
          };
          if (!body.title) { err('提醒名称不能为空'); return; }
          try {
            if (reminder) await api(`/api/assets/reminders/${reminder.id}`, { method: 'PUT', body });
            else await api(`/api/assets/${assetId}/reminders`, { method: 'POST', body });
            close(); toast('已保存'); await after();
          } catch (e) { err(e.message); }
        },
      },
    ],
  });
}

function expiryModal(item, after) {
  const x = item || {};
  let bodyEl = null;
  openModal({
    title: item ? '编辑保质期' : '添加保质期',
    width: 520,
    body: `<div class="form-grid">
      ${field('名称', textInput('name', x.name, '如：牛奶 / 降压药'))}
      ${field('分类', selectInput('category', EXPIRY_CATEGORIES, x.category || '食品'))}
      ${field('数量', textInput('quantity', x.quantity, '如：2 盒 / 500g'))}
      ${field('到期日', dateInput('expire_date', x.expire_date || today()))}
      ${field('存放位置', textInput('location', x.location, '如：冰箱冷藏 / 药箱'))}
    </div>
    ${field('备注', `<textarea class="input" data-f="note" rows="2">${esc(x.note ?? '')}</textarea>`)}`,
    onMount: (el) => { bodyEl = el; attachPickers(el); },
    footer: [
      { text: '取消', class: '' },
      {
        text: '保存', class: 'btn-primary', onClick: async (close) => {
          const body = {
            name: fv(bodyEl, 'name'),
            category: fv(bodyEl, 'category'),
            quantity: fv(bodyEl, 'quantity'),
            expire_date: fv(bodyEl, 'expire_date'),
            location: fv(bodyEl, 'location'),
            note: fv(bodyEl, 'note'),
          };
          if (!body.name) { err('名称不能为空'); return; }
          if (!body.expire_date) { err('请填写到期日'); return; }
          try {
            if (item) await api(`/api/expiry/${item.id}`, { method: 'PUT', body });
            else await api('/api/expiry', { method: 'POST', body });
            close(); toast('已保存'); await after();
          } catch (e) { err(e.message); }
        },
      },
    ],
  });
}

function providerModal(provider, after) {
  const p = provider || {};
  let bodyEl = null;
  openModal({
    title: provider ? '编辑服务商' : '添加服务商',
    width: 520,
    body: `<div class="form-grid">
      ${field('名称', textInput('name', p.name, '如：王师傅 / 某某保洁'))}
      ${field('类型', selectInput('type', PROVIDER_TYPES, p.type || '维修'))}
      ${field('电话', textInput('phone', p.phone, '联系电话'))}
      ${field('地址', textInput('address', p.address, '店铺 / 上门地址'))}
    </div>
    ${field('备注', `<textarea class="input" data-f="note" rows="2">${esc(p.note ?? '')}</textarea>`)}`,
    onMount: (el) => { bodyEl = el; },
    footer: [
      { text: '取消', class: '' },
      {
        text: '保存', class: 'btn-primary', onClick: async (close) => {
          const body = {
            name: fv(bodyEl, 'name'),
            type: fv(bodyEl, 'type'),
            phone: fv(bodyEl, 'phone'),
            address: fv(bodyEl, 'address'),
            note: fv(bodyEl, 'note'),
          };
          if (!body.name) { err('名称不能为空'); return; }
          try {
            if (provider) await api(`/api/providers/${provider.id}`, { method: 'PUT', body });
            else await api('/api/providers', { method: 'POST', body });
            close(); toast('已保存'); await after();
          } catch (e) { err(e.message); }
        },
      },
    ],
  });
}
