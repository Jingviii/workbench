'use strict';

// 家庭总览：待处理提醒 + 资产摘要 + 最近服务记录
import { esc } from '../../util/dom.js';
import { icon } from '../../icons.js';
import { S, pageHead, relDate, money } from './shared.js';

export function dashboardHtml() {
  const o = S.data.overview || {};
  const c = o.counts || {};
  const cards = [
    ['properties', '房屋', c.properties || 0, 'home'],
    ['vehicles', '车辆', c.vehicles || 0, 'car'],
    ['equipment', '设备', c.equipment || 0, 'equipment'],
    ['supplies', '用品', c.supplies || 0, 'supplies'],
  ].map(([k, label, n, ic]) => `
    <a class="stat-card" href="#/family/${k}">
      <span class="stat-ic">${icon(ic, { size: 20 })}</span>
      <span class="stat-num">${n}</span>
      <span class="stat-label">${label}</span>
    </a>`).join('');

  // 所有到期事项合成一条「待处理提醒」，按日期从近到远排，不再分四块空卡片
  const HEALTH_KIND = { visit: '复诊', vaccine: '疫苗', insurance: '保险' };
  const reminders = [];
  (o.dueDate || []).forEach((s) => reminders.push({
    kind: '保养', date: s.next_due_date, title: `${s.asset_name} · ${s.title}`, sub: '保养计划',
    target: `${s.asset_route}?sub=maintenance`,
  }));
  (o.warranties || []).forEach((w) => reminders.push({
    kind: '保修', date: w.expiration_date, title: w.product_name, sub: w.asset_name,
    target: `${w.asset_route}?sub=warranties`,
  }));
  (o.supplies || []).forEach((s) => reminders.push({
    kind: '用品', date: s.expire_date, title: s.name,
    sub: [s.category, s.location].filter(Boolean).join(' · '),
    target: '#/family/supplies',
  }));
  (o.healthTodos || []).forEach((t) => reminders.push({
    kind: '健康', date: t.plan_date, title: t.title,
    sub: [HEALTH_KIND[t.kind] || '', t.place].filter(Boolean).join(' · '),
    target: t.target,
  }));
  reminders.sort((a, b) => String(a.date || '9999-12-31').localeCompare(String(b.date || '9999-12-31')));
  const remRows = reminders.map((r) => `
    <a class="fam-alert-row" href="${esc(r.target)}">
      <span class="fam-rem-type">${esc(r.kind)}</span>
      <span class="fam-alert-main"><b>${esc(r.title)}</b><span>${esc(r.sub || '')}</span></span>
      ${relDate(r.date)}
    </a>`).join('') || '<div class="empty" style="padding:20px 0">近 30 天没有待处理事项</div>';

  const assets = [
    ['properties', '房屋', c.properties || 0, 'home'],
    ['vehicles', '车辆', c.vehicles || 0, 'car'],
    ['equipment', '设备', c.equipment || 0, 'equipment'],
    ['supplies', '用品', c.supplies || 0, 'supplies'],
  ];
  const totalAssets = assets.reduce((sum, x) => sum + x[2], 0);
  const assetRows = assets.map(([k, label, n, ic]) => `
    <a class="fam-asset-row" href="#/family/${k}">
      <span class="fam-asset-ic">${icon(ic, { size: 16 })}</span>
      <span class="fam-asset-name">${label}</span>
      <b class="fam-asset-num">${n}</b>
      <span class="fam-asset-arrow">${icon('chevR', { size: 14 })}</span>
    </a>`).join('') + (totalAssets ? '' : `
    <div class="fam-asset-empty">
      <div>还没有登记资产，从第一项开始：</div>
      <div class="fam-quick-add">
        <button class="btn btn-sm" data-act="add-property">添加房屋</button>
        <button class="btn btn-sm" data-act="add-vehicle">添加车辆</button>
        <button class="btn btn-sm" data-act="add-equipment">添加设备</button>
        <button class="btn btn-sm" data-act="add-supply">添加用品</button>
      </div>
    </div>`);

  const recordRows = (o.records || []).map((r) => `
    <a class="fam-alert-row" href="${esc(r.asset_route)}?sub=records">
      <span class="fam-alert-main"><b>${esc(r.title)}</b><span>${esc(r.asset_name)} · ${esc(r.date)}</span></span>
      <span class="fam-amount">${money(r.cost_cents)}</span>
    </a>`).join('') || '<div class="empty" style="padding:20px 0">还没有服务记录</div>';

  return `
    ${pageHead('home', '家庭总览', '待处理提醒、家庭资产和最近动态，一屏看全',
      '<a class="btn" href="#/family/properties">进入家居</a>')}
    <div class="fam-dash">
      <div class="stat-grid">${cards}</div>
      <div class="fam-dash-top">
        <div class="card">
          <div class="card-head"><h2>待处理提醒</h2><span class="fam-total">${reminders.length ? reminders.length + ' 项' : '暂无'}</span></div>
          <div class="card-body fam-dash-body">${remRows}</div>
        </div>
        <div class="card">
          <div class="card-head"><h2>我的资产</h2><a class="btn btn-sm" href="#/family/providers">服务商</a></div>
          <div class="card-body fam-dash-body fam-asset-list">${assetRows}</div>
        </div>
      </div>
      <div class="card">
        <div class="card-head">
          <h2>最近服务记录</h2>
          <span class="fam-total">今年保养维修支出 ${money(o.spend_total_cents)}</span>
        </div>
        <div class="card-body">${recordRows}</div>
      </div>
    </div>`;
}
