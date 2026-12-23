'use strict';

// 家庭·家居：仪表盘 / 房屋 / 车辆 / 设备 / 用品 / 家政服务
// 二级视图：记录 / 保修 / 保养 / 保质期；支出为家庭分组下独立入口
// 约定：视图只读 S（load 阶段拉好的数据），事件 → 调接口 → reloadAndRefresh()

import { api } from '../api.js';
import { esc } from '../util/dom.js';
import { icon } from '../icons.js';
import { toast } from '../components/toast.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { toPicker } from '../components/datepicker.js';
import { ensureDicts, values } from '../dicts.js';
import { today, diffDays } from '../util/date.js';

const TYPES = {
  PROPERTY: { label: '房屋', route: 'properties', icon: 'home' },
  VEHICLE: { label: '车辆', route: 'vehicles', icon: 'car' },
  EQUIPMENT: { label: '设备', route: 'equipment', icon: 'tools' },
};
const PROPERTY_TYPES = { HOUSE: '住宅', CONDO: '公寓', TOWNHOUSE: '联排', LOT: '地块', OTHER: '其他' };
const EQ_CATS = { APPLIANCE: '家电', HVAC: '暖通', WATER: '水暖', ELECTRONICS: '电子', TOOL: '工具', OUTDOOR: '户外', SECURITY: '安防', OTHER: '其他' };
const REC_CATS = { ROUTINE: '保养', REPAIR: '维修', UPGRADE: '升级', INSPECTION: '检查', PARTS: '配件', OTHER: '其他' };
const SUP_CATS = ['食品', '药品', '日用品', '其他'];   // 字典为空时的兜底
const supplyCats = () => values('supply_category').length ? values('supply_category') : SUP_CATS;
// 常用单位：datalist 里可点选，也能直接手填
const SUP_UNITS = ['瓶', '盒', '袋', '包', '个', '卷', '罐', '桶', '箱', '提', '条', '块', '片', '支', '双', '公斤', '斤', '升', '毫升'];
// 「项目」输入示例按资产类型给，别拿车辆保养的词套房屋
const TITLE_PH = {
  PROPERTY: '如 空调清洗 / 管道疏通',
  VEHICLE: '如 更换机油 / 轮胎换位',
  EQUIPMENT: '如 滤芯更换 / 深度清洁',
};

const S = { tab: 'dashboard', id: null, sub: 'overview', data: {} };

// ---------- 小工具 ----------

const money = (cents) => (cents == null || cents === ''
  ? '—'
  : '¥' + (Number(cents) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

function yuanToCents(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}
const centsToYuan = (c) => (c == null ? '' : String(Number(c) / 100));

function relDate(date) {
  if (!date) return '<span class="fam-dim">未设置</span>';
  const n = diffDays(today(), date);
  if (n < 0) return `<span class="badge red">超期 ${-n} 天</span>`;
  if (n === 0) return '<span class="badge orange">今天</span>';
  if (n <= 30) return `<span class="badge orange">还剩 ${n} 天</span>`;
  return `<span class="fam-dim">还剩 ${n} 天</span>`;
}

function mileageText(n) {
  return n == null ? '—' : Number(n).toLocaleString('zh-CN') + ' 公里';
}

function opts(map, cur) {
  return Object.entries(map).map(([k, v]) => `<option value="${esc(k)}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
}

function dateInput(name, value = '', ph = '') {
  return `<input class="input" name="${name}" data-date value="${esc(value || '')}" placeholder="${esc(ph || '选择日期')}">`;
}

function bindDates(root) {
  root.querySelectorAll('[data-date]').forEach((el) => toPicker(el));
}

function val(root, name) {
  const el = root.querySelector(`[name="${name}"]`);
  return el ? String(el.value || '').trim() : '';
}

function pageHead(ic, title, desc, actions = '') {
  return `<div class="page-head">
    <span class="page-ic">${icon(ic, { size: 22 })}</span>
    <div style="min-width:0">
      <div class="page-tit">${esc(title)}</div>
      <div class="page-desc">${esc(desc)}</div>
    </div>
    <div class="btn-cluster" style="margin-left:auto">${actions}</div>
  </div>`;
}

function homeTabs() {
  const first = [
    ['properties', '房屋'], ['vehicles', '车辆'], ['equipment', '全部设备'],
    ['supplies', '全部用品'], ['providers', '家政服务'],
  ].map(([k, t]) => `<a class="wk-tab${S.tab === k ? ' on' : ''}" href="#/family/${k}">${t}</a>`).join('');
  const second = [
    ['records', '记录'], ['warranties', '保修'], ['maintenance', '保养'], ['expiry', '保质期'],
  ].map(([k, t]) => `<a class="wk-tab${S.tab === k ? ' on' : ''}" href="#/family/${k}">${t}</a>`).join('');
  return `<div class="wk-tabs">${first}</div><div class="wk-tabs sub">${second}</div>`;
}

function empty(text) {
  return `<div class="empty">${esc(text)}</div>`;
}

// ---------- 数据加载 ----------

export async function load(params = {}) {
  const tab = params.tab || 'dashboard';
  const id = Number(params.id) || null;
  S.tab = tab;
  S.id = id;
  S.sub = params.sub || 'overview';
  S.data = {};

  if (tab === 'dashboard') {
    S.data.overview = await api('/api/home/overview');
  } else if (tab === 'properties') {
    if (id) S.data.detail = await api(`/api/home/properties/${id}`);
    else S.data.list = await api('/api/home/properties');
  } else if (tab === 'vehicles') {
    if (id) S.data.detail = await api(`/api/home/vehicles/${id}`);
    else S.data.list = await api('/api/home/vehicles');
  } else if (tab === 'equipment') {
    if (id) S.data.detail = await api(`/api/home/equipment/${id}`);
    else S.data.list = await api('/api/home/equipment');
  } else if (tab === 'records') {
    S.data.rows = await api('/api/home/records');
  } else if (tab === 'warranties') {
    S.data.rows = await api('/api/home/warranties');
  } else if (tab === 'maintenance') {
    S.data.rows = await api('/api/home/maintenance');
    S.data.type = String(params.type || 'ALL').toUpperCase();
  } else if (tab === 'spend') {
    S.data.spend = await api(`/api/home/spend${params.year ? '?year=' + encodeURIComponent(params.year) : ''}`);
  } else if (tab === 'supplies' || tab === 'expiry') {
    S.data.rows = await api('/api/home/supplies');
  } else if (tab === 'providers') {
    S.data.rows = await api('/api/home/providers');
  }
}

// ---------- 渲染 ----------

export function render(viewEl, params) {
  S.tab = (params || {}).tab || S.tab;
  S.id = Number((params || {}).id) || null;
  S.sub = (params || {}).sub || 'overview';

  let html = '';
  if (S.tab === 'dashboard') html = dashboardHtml();
  else if (S.tab === 'properties') html = S.id ? propertyDetailHtml() : propertyListHtml();
  else if (S.tab === 'vehicles') html = S.id ? vehicleDetailHtml() : vehicleListHtml();
  else if (S.tab === 'equipment') html = S.id ? equipmentDetailHtml() : equipmentListHtml();
  else if (S.tab === 'records') html = recordsHtml();
  else if (S.tab === 'warranties') html = warrantiesHtml();
  else if (S.tab === 'maintenance') html = maintenanceHtml();
  else if (S.tab === 'spend') html = spendHtml();
  else if (S.tab === 'supplies') html = suppliesHtml();
  else if (S.tab === 'expiry') html = expiryHtml();
  else if (S.tab === 'providers') html = providersHtml();
  else html = dashboardHtml();

  viewEl.innerHTML = html;
  if (!viewEl.dataset.famBound) {
    viewEl.dataset.famBound = '1';
    viewEl.addEventListener('click', onClick);
    viewEl.addEventListener('change', onChange);
  }
}

async function onChange(e) {
  if (!e.target) return;
  if (e.target.id === 'spendYear') {
    location.hash = `#/family/spend?year=${encodeURIComponent(e.target.value)}`;
  } else if (e.target.id === 'mtType') {
    const v = e.target.value;
    location.hash = '#/family/maintenance' + (v === 'ALL' ? '' : `?type=${v}`);
  }
}

async function onClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  const id = Number(btn.dataset.id) || null;
  const type = btn.dataset.type || null;
  try {
    switch (act) {
      case 'add-property': await propertyForm(null); break;
      case 'edit-property': await propertyForm(S.data.detail.property); break;
      case 'del-property': await delAsset('properties', id, '房屋'); break;
      case 'add-room': await roomForm(S.data.detail.property.id, null); break;
      case 'edit-room': await roomForm(S.data.detail.property.id, (S.data.detail.rooms || []).find((r) => r.id === id)); break;
      case 'del-room': await delRoom(id); break;
      case 'add-vehicle': await vehicleForm(null); break;
      case 'edit-vehicle': await vehicleForm(S.data.detail.vehicle); break;
      case 'del-vehicle': await delAsset('vehicles', id, '车辆'); break;
      case 'add-equipment': await equipmentForm(null, type, id); break;
      case 'edit-equipment': await equipmentForm(findAsset('equipment', id)); break;
      case 'del-equipment': await delAsset('equipment', id, '设备'); break;
      case 'add-record': await recordForm(null, btn.dataset.assetType, Number(btn.dataset.assetId) || null); break;
      case 'edit-record': await recordForm(findInDetail('records', id), null, null); break;
      case 'del-record': await delRow('records', id, '记录'); break;
      case 'add-warranty': await warrantyForm(null, btn.dataset.assetType, Number(btn.dataset.assetId) || null); break;
      case 'edit-warranty': await warrantyForm(findInDetail('warranties', id), null, null); break;
      case 'del-warranty': await delRow('warranties', id, '保修'); break;
      case 'add-maintenance': await maintenanceForm(null, btn.dataset.assetType, Number(btn.dataset.assetId) || null); break;
      case 'edit-maintenance': await maintenanceForm(findInDetail('maintenance', id), null, null); break;
      case 'del-maintenance': await delRow('maintenance', id, '保养计划'); break;
      case 'complete-maintenance': await completeForm(id); break;
      case 'add-supply': await supplyForm(null, btn.dataset.propertyId); break;
      case 'edit-supply': await supplyForm(findAsset('supplies', id) || (S.data.rows || []).find((r) => r.id === id)); break;
      case 'del-supply': await delRow('supplies', id, '用品'); break;
      case 'qty-inc': await quickQty(id, 1); break;
      case 'qty-dec': await quickQty(id, -1); break;
      case 'add-provider': await providerForm(null); break;
      case 'edit-provider': await providerForm(S.data.rows.find((r) => r.id === id)); break;
      case 'del-provider': await delRow('providers', id, '家政服务'); break;
      case 'upload': await uploadAttachment(btn.dataset.assetType, Number(btn.dataset.assetId), btn.dataset.category); break;
      case 'del-attachment': await delAttachment(id); break;
      default: break;
    }
  } catch (err) {
    toast(err.message || '操作失败');
  }
}

function findInDetail(key, id) {
  return (S.data.detail && (S.data.detail[key] || []).find((r) => r.id === id)) || null;
}

/** 全部用品卡片上的快捷加减：只调数量接口，成功后原地刷新 */
async function quickQty(id, delta) {
  const r = await api(`/api/home/supplies/${id}/quantity`, { method: 'PATCH', body: { delta } });
  toast(`数量已改为 ${r.quantity}`);
  await window.__zj.reloadAndRefresh();
}

/** 详情里的资产可能是数组（房屋详情带设备列表），也可能是单个对象（设备详情） */
function findAsset(key, id) {
  const v = S.data.detail && S.data.detail[key];
  if (Array.isArray(v)) return v.find((x) => x.id === id) || null;
  return v && v.id === id ? v : null;
}

// ---------- 仪表盘 ----------

function dashboardHtml() {
  const o = S.data.overview || {};
  const c = o.counts || {};
  const cards = [
    ['properties', '房屋', c.properties || 0, 'home'],
    ['vehicles', '车辆', c.vehicles || 0, 'car'],
    ['equipment', '设备', c.equipment || 0, 'tools'],
    ['supplies', '用品', c.supplies || 0, 'food'],
  ].map(([k, label, n, ic]) => `
    <a class="stat-card" href="#/family/${k}">
      <span class="stat-ic">${icon(ic, { size: 20 })}</span>
      <span class="stat-num">${n}</span>
      <span class="stat-label">${label}</span>
    </a>`).join('');

  const dueRows = (o.dueDate || []).map((s) => `
    <a class="fam-alert-row" href="${esc(s.asset_route)}?sub=maintenance">
      <span class="fam-dot" style="background:${diffDays(today(), s.next_due_date) < 0 ? 'var(--red)' : 'var(--orange)'}"></span>
      <span class="fam-alert-main"><b>${esc(s.asset_name)} · ${esc(s.title)}</b><span>${esc(s.next_due_date)}</span></span>
      ${relDate(s.next_due_date)}
    </a>`).join('') || '<div class="empty" style="padding:20px 0">暂无到期的保养</div>';

  const HEALTH_KIND = { visit: '复诊', vaccine: '疫苗', insurance: '保险' };
  const healthRows = (o.healthTodos || []).map((t) => `
    <a class="fam-alert-row" href="${esc(t.target)}">
      <span class="fam-dot" style="background:${diffDays(today(), t.plan_date) < 0 ? 'var(--red)' : 'var(--orange)'}"></span>
      <span class="fam-alert-main"><b>${esc(t.title)}</b><span>${HEALTH_KIND[t.kind] || ''} · ${esc(t.plan_date)}${t.place ? ' · ' + esc(t.place) : ''}</span></span>
      ${relDate(t.plan_date)}
    </a>`).join('') || '<div class="empty" style="padding:20px 0">近期没有复诊、疫苗或保险待办</div>';

  const warrantyRows = (o.warranties || []).map((w) => `
    <a class="fam-alert-row" href="${esc(w.asset_route)}?sub=warranties">
      <span class="fam-alert-main"><b>${esc(w.product_name)}</b><span>${esc(w.asset_name)}</span></span>
      ${relDate(w.expiration_date)}
    </a>`).join('') || '<div class="empty" style="padding:20px 0">近 90 天没有到期的保修</div>';

  const supplyRows = (o.supplies || []).map((s) => `
    <a class="fam-alert-row" href="#/family/supplies">
      <span class="fam-alert-main"><b>${esc(s.name)}</b><span>${esc(s.category)}${s.location ? ' · ' + esc(s.location) : ''}</span></span>
      ${relDate(s.expire_date)}
    </a>`).join('') || '<div class="empty" style="padding:20px 0">近 30 天没有到期的用品</div>';

  const recordRows = (o.records || []).map((r) => `
    <a class="fam-alert-row" href="${esc(r.asset_route)}?sub=records">
      <span class="fam-alert-main"><b>${esc(r.title)}</b><span>${esc(r.asset_name)} · ${esc(r.date)}</span></span>
      <span class="fam-amount">${money(r.cost_cents)}</span>
    </a>`).join('') || '<div class="empty" style="padding:20px 0">还没有服务记录</div>';

  return `
    ${pageHead('home', '家庭仪表盘', '房屋、车辆的保养保修、用品到期与健康待办，一屏看全',
      '<a class="btn" href="#/family/properties">进入家居</a>')}
    <div class="fam-dash">
      <div class="stat-grid">${cards}</div>
      <div class="fam-two">
        <div class="card">
          <div class="card-head"><h2>用品临期（30 天）</h2><a class="btn btn-sm" href="#/family/supplies">全部</a></div>
          <div class="card-body fam-dash-body">${supplyRows}</div>
        </div>
        <div class="card">
          <div class="card-head"><h2>健康待办</h2><a class="btn btn-sm" href="#/health">全部</a></div>
          <div class="card-body fam-dash-body">${healthRows}</div>
        </div>
      </div>
      <div class="fam-two">
        <div class="card">
          <div class="card-head"><h2>保修临期（90 天）</h2><a class="btn btn-sm" href="#/family/warranties">全部</a></div>
          <div class="card-body fam-dash-body">${warrantyRows}</div>
        </div>
        <div class="card">
          <div class="card-head"><h2>待办保养</h2><a class="btn btn-sm" href="#/family/maintenance">全部</a></div>
          <div class="card-body fam-dash-body">${dueRows}</div>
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

// ---------- 房屋 ----------

function propertyListHtml() {
  const rows = S.data.list || [];
  const cards = rows.map((p) => `
    <a class="fam-card" href="#/family/properties/${p.id}">
      <div class="fam-card-top">
        <div class="fam-card-name">${esc(p.name)}</div>
        <span class="badge gray">${esc(PROPERTY_TYPES[p.type] || p.type || '房屋')}</span>
      </div>
      <div class="fam-card-meta">
        ${p.address ? esc(p.address) : '未填地址'}<br>
        ${p.area_sqm ? esc(p.area_sqm) + ' ㎡ · ' : ''}${p.rooms_count} 个房间 · ${p.equipment_count} 台设备
      </div>
      <div class="fam-card-price">${money(p.purchase_price_cents)}</div>
    </a>`).join('') || empty('还没有房屋，点右上角新增');
  return `${pageHead('home', '房屋', '房屋信息、房间、墙漆、设备归属与保养记录',
    '<button class="btn btn-primary" data-act="add-property">' + icon('plus', { size: 16 }) + ' 新增房屋</button>')}
    ${homeTabs()}
    <div class="fam-grid">${cards}</div>`;
}

function assetSubTabs(extra) {
  const items = [
    ['overview', '概览'], ...(extra || []), ['records', '记录'], ['warranties', '保修'],
    ['maintenance', '保养'], ['attachments', '票据'],
  ];
  const base = `#/family/${TYPES[S.data.detail.property ? 'PROPERTY' : S.data.detail.vehicle ? 'VEHICLE' : 'EQUIPMENT'].route}/${S.id}`;
  return `<div class="detail-tabs">${items.map(([k, t]) => `
    <a class="detail-tab${S.sub === k ? ' active' : ''}" href="${base}?sub=${k}">${esc(t)}</a>`).join('')}</div>`;
}

// 详情页页签说明：统一放进固定高度的方框，切换页签时内容不会上下弹跳
function hintBox(text) {
  return `<div class="card" style="margin-bottom:12px"><div class="card-body" style="min-height:40px;display:flex;align-items:center"><div class="fam-row-meta">${esc(text)}</div></div></div>`;
}

function propertyDetailHtml() {
  const d = S.data.detail || {};
  const p = d.property || {};
  const body = (() => {
    switch (S.sub) {
      case 'rooms':
        return `${hintBox('按房间登记面积、地板和墙漆色号，方便以后补漆对色、算用量。')}
          <div class="card">
          <div class="card-head"><h2>房间（${(d.rooms || []).length}）</h2>
            <button class="btn btn-sm btn-primary" data-act="add-room">${icon('plus', { size: 15 })} 新增房间</button></div>
          <div class="card-body">${roomsHtml(d.rooms || [])}</div></div>`;
      case 'equipment':
        return `${hintBox('安装或摆放在这间房屋里的家电、家具等；每台设备的保修、保养和票据在设备详情里单独记。')}
          <div class="card">
          <div class="card-head"><h2>本房屋的设备（${(d.equipment || []).length}）</h2>
            <button class="btn btn-sm" data-act="add-equipment" data-type="PROPERTY" data-id="${p.id}">新增设备</button></div>
          <div class="card-body">${equipmentTableHtml(d.equipment || [])}</div></div>`;
      case 'supplies':
        return `${hintBox('放在这间房屋里的食品、药品、日用品，按到期日排序；家居一级的「用品」是全部房屋加起来的汇总。')}
          <div class="card">
          <div class="card-head"><h2>本房屋的用品（${(d.supplies || []).length}）</h2>
            <button class="btn btn-sm btn-primary" data-act="add-supply" data-property-id="${p.id}">${icon('plus', { size: 15 })} 新增用品</button></div>
          <div class="card-body">${supplyTableHtml(d.supplies || [])}</div></div>`;
      case 'records':
        return `${hintBox('这间房屋的维修、保养、检查等记录，车辆记录不会出现在这里。')}
          <div class="card"><div class="card-head"><h2>服务记录</h2>
          <button class="btn btn-sm btn-primary" data-act="add-record" data-asset-type="PROPERTY" data-asset-id="${p.id}">新增记录</button></div>
          <div class="card-body">${recordsTableHtml(d.records || [], false)}</div></div>`;
      case 'warranties':
        return `${hintBox('这里只放房屋本身的保修（防水、门窗、结构等）；家电设备的保修在对应设备详情里，两者是同一套保修记录，按所属资产区分。')}
          <div class="card"><div class="card-head"><h2>保修</h2>
          <button class="btn btn-sm btn-primary" data-act="add-warranty" data-asset-type="PROPERTY" data-asset-id="${p.id}">新增保修</button></div>
          <div class="card-body">${warrantyTableHtml(d.warranties || [], false)}</div></div>`;
      case 'maintenance':
        return maintenanceBlockHtml(d.maintenance || [], 'PROPERTY', p.id);
      case 'attachments':
        return `${hintBox('合同、发票、说明书、验收单等文件，传上来就能随时下载。')}
          <div class="card"><div class="card-head"><h2>票据与文档</h2>
          <button class="btn btn-sm btn-primary" data-act="upload" data-asset-type="PROPERTY" data-asset-id="${p.id}">上传文件</button></div>
          <div class="card-body">${attachmentsHtml(d.attachments || [])}</div></div>`;
      default:
        return `${hintBox('概览：这间房屋的基本信息、房间一览、设备数量，以及票据份数。')}
          <div class="fam-two">
          <div class="card"><div class="card-head"><h2>基本信息</h2></div><div class="card-body">
            <div class="fam-info">
              <div><span>类型</span><b>${esc(PROPERTY_TYPES[p.type] || p.type || '—')}</b></div>
              <div><span>地址</span><b>${esc(p.address || '—')}</b></div>
              <div><span>购买日期</span><b>${esc(p.purchase_date || '—')}</b></div>
              <div><span>购买价格</span><b>${money(p.purchase_price_cents)}</b></div>
              <div><span>建成年份</span><b>${esc(p.year_built || '—')}</b></div>
              <div><span>面积</span><b>${p.area_sqm ? esc(p.area_sqm) + ' ㎡' : '—'}</b></div>
              <div><span>票据</span><b><a href="#/family/properties/${p.id}?sub=attachments">${(d.attachments || []).length} 份</a></b></div>
            </div>
            ${p.notes ? `<div class="fam-note">${esc(p.notes)}</div>` : ''}
          </div></div>
          <div class="card"><div class="card-head"><h2>房间</h2></div><div class="card-body">
            ${(d.rooms || []).length ? (d.rooms || []).map((r) => `<div class="fam-row">
              <div class="fam-row-main"><div class="fam-row-title">${esc(r.name)}</div>
              <div class="fam-row-meta">${[r.level, r.area ? r.area + ' ㎡' : '', r.dimensions, r.flooring_type].filter(Boolean).map(esc).join(' · ') || '—'}</div></div>
            </div>`).join('') : '<div class="empty">还没有房间</div>'}
          </div></div>
        </div>`;
    }
  })();

  return `${pageHead('home', p.name || '房屋详情', p.address || '房屋档案',
    `<a class="btn" href="#/family/properties">返回列表</a>
     <button class="btn" data-act="edit-property" data-id="${p.id}">编辑</button>
     <button class="btn btn-danger" data-act="del-property" data-id="${p.id}">删除</button>`)}
    ${homeTabs()}
    ${assetSubTabs([['rooms', '房间'], ['equipment', '设备'], ['supplies', '用品']])}
    <div style="margin-top:14px">${body}</div>`;
}

function roomsHtml(rooms) {
  if (!rooms.length) return '<div class="empty">还没有房间，先新增房间再记录墙漆</div>';
  return rooms.map((r) => {
    const paints = r.paints || [];
    return `<div class="fam-row">
      <div class="fam-row-main">
        <div class="fam-row-title">${esc(r.name)}
          ${r.level ? `<span class="badge gray">${esc(r.level)}</span>` : ''}
          ${r.area ? `<span class="fam-dim">${esc(r.area)} ㎡</span>` : ''}</div>
        <div class="fam-row-meta">${[r.dimensions, r.flooring_type, r.flooring_product, r.flooring_installed].filter(Boolean).map(esc).join(' · ') || '未填地板信息'}</div>
        ${paints.length ? `<div class="fam-row-meta" style="margin-top:6px">${paints.map((p) => `
          <span class="badge gray" style="margin:2px 4px 2px 0">${esc(p.surface)}${p.color_name ? ' · ' + esc(p.color_name) : ''}${p.color_code ? ' · ' + esc(p.color_code) : ''}</span>`).join('')}</div>` : ''}
        ${r.notes ? `<div class="fam-row-meta">${esc(r.notes)}</div>` : ''}
      </div>
      <button class="icon-btn" data-act="edit-room" data-id="${r.id}" title="编辑">${icon('edit', { size: 16 })}</button>
      <button class="icon-btn icon-del" data-act="del-room" data-id="${r.id}" title="删除">${icon('trash', { size: 16 })}</button>
    </div>`;
  }).join('');
}

// ---------- 车辆 ----------

function vehicleListHtml() {
  const rows = S.data.list || [];
  const cards = rows.map((v) => {
    const info = [`里程 ${v.current_mileage != null ? esc(mileageText(v.current_mileage)) : '未填'}`];
    if (v.color) info.push(esc(v.color));
    return `
    <a class="fam-card" href="#/family/vehicles/${v.id}">
      <div class="fam-card-top">
        <div class="fam-card-name">${esc(v.name)}</div>
        ${v.year ? `<span class="badge gray">${esc(v.year)} 年</span>` : ''}
      </div>
      <div class="fam-card-meta fam-veh-meta">
        <div class="fam-veh-plate${v.plate ? '' : ' is-empty'}">${v.plate ? esc(v.plate) : '未填车牌'}</div>
        <div class="fam-veh-info">${info.map((x) => `<span>${x}</span>`).join('')}</div>
      </div>
      <div class="fam-card-price">${money(v.purchase_price_cents)}</div>
    </a>`;
  }).join('') || empty('还没有车辆，点右上角新增');
  return `${pageHead('car', '车辆', '里程、保养、维修与保修记录',
    '<button class="btn btn-primary" data-act="add-vehicle">' + icon('plus', { size: 16 }) + ' 新增车辆</button>')}
    ${homeTabs()}
    <div class="fam-grid">${cards}</div>`;
}

function vehicleDetailHtml() {
  const d = S.data.detail || {};
  const v = d.vehicle || {};
  const body = (() => {
    switch (S.sub) {
      case 'records':
        return `<div class="card"><div class="card-head"><h2>服务记录</h2>
          <button class="btn btn-sm btn-primary" data-act="add-record" data-asset-type="VEHICLE" data-asset-id="${v.id}">新增记录</button></div>
          <div class="card-body">${recordsTableHtml(d.records || [], false)}</div></div>`;
      case 'warranties':
        return `<div class="card"><div class="card-head"><h2>保修</h2>
          <button class="btn btn-sm btn-primary" data-act="add-warranty" data-asset-type="VEHICLE" data-asset-id="${v.id}">新增保修</button></div>
          <div class="card-body">${warrantyTableHtml(d.warranties || [], false)}</div></div>`;
      case 'maintenance':
        return maintenanceBlockHtml(d.maintenance || [], 'VEHICLE', v.id);
      case 'attachments':
        return `<div class="card"><div class="card-head"><h2>票据与文档</h2>
          <button class="btn btn-sm btn-primary" data-act="upload" data-asset-type="VEHICLE" data-asset-id="${v.id}">上传文件</button></div>
          <div class="card-body">${attachmentsHtml(d.attachments || [])}</div></div>`;
      default:
        return `<div class="fam-two">
          <div class="card"><div class="card-head"><h2>基本信息</h2></div><div class="card-body">
            <div class="fam-info">
              <div><span>品牌</span><b>${esc(v.make || '—')}</b></div>
              <div><span>型号</span><b>${esc(v.model || '—')}</b></div>
              <div><span>年份</span><b>${esc(v.year || '—')}</b></div>
              <div><span>颜色</span><b>${esc(v.color || '—')}</b></div>
              <div><span>车牌号</span><b>${esc(v.plate || '—')}</b></div>
              <div><span>车架号</span><b>${esc(v.vin || '—')}</b></div>
              <div><span>当前里程</span><b>${mileageText(v.current_mileage)}</b></div>
              <div><span>购买日期</span><b>${esc(v.purchase_date || '—')}</b></div>
              <div><span>购买价格</span><b>${money(v.purchase_price_cents)}</b></div>
            </div>
            ${v.notes ? `<div class="fam-note">${esc(v.notes)}</div>` : ''}
          </div></div>
          <div class="card"><div class="card-head"><h2>保养计划</h2></div><div class="card-body">
            ${(d.maintenance || []).length ? (d.maintenance || []).map((s) => `<div class="fam-row">
              <div class="fam-row-main"><div class="fam-row-title">${esc(s.title)}</div>
                <div class="fam-row-meta">${s.next_due_date ? '下次 ' + esc(s.next_due_date) : ''}${s.next_due_mileage ? ' · ' + mileageText(s.next_due_mileage) : ''}</div></div>
              ${relDate(s.next_due_date)}
            </div>`).join('') : '<div class="empty">还没有保养计划</div>'}
          </div></div>
        </div>`;
    }
  })();

  return `${pageHead('car', v.name || '车辆详情', [v.make, v.model, v.year].filter(Boolean).join(' ') || '车辆档案',
    `<a class="btn" href="#/family/vehicles">返回列表</a>
     <button class="btn" data-act="edit-vehicle" data-id="${v.id}">编辑</button>
     <button class="btn btn-danger" data-act="del-vehicle" data-id="${v.id}">删除</button>`)}
    ${homeTabs()}
    ${assetSubTabs()}
    <div style="margin-top:14px">${body}</div>`;
}

// ---------- 设备 ----------

function equipmentListHtml() {
  const rows = S.data.list || [];
  const cards = rows.map((x) => `
    <a class="fam-card" href="#/family/equipment/${x.id}">
      <div class="fam-card-top">
        <div class="fam-card-name">${esc(x.name)}</div>
        <span class="badge gray">${esc(EQ_CATS[x.category] || x.category)}</span>
      </div>
      <div class="fam-card-meta">${[x.manufacturer, x.model_number].filter(Boolean).map(esc).join(' ') || '—'}
        ${x.property_name ? '<br>' + esc(x.property_name) + (x.room_name ? ' · ' + esc(x.room_name) : '') : ''}</div>
      <div class="fam-card-price">${money(x.purchase_price_cents)}</div>
    </a>`).join('') || empty('还没有设备，点右上角新增');
  return `${pageHead('tools', '全部设备', '所有房屋里的家电、暖通、工具等设备汇总，按资产类型查看',
    '<button class="btn btn-primary" data-act="add-equipment">' + icon('plus', { size: 16 }) + ' 新增设备</button>')}
    ${homeTabs()}
    <div class="fam-grid">${cards}</div>`;
}

function equipmentDetailHtml() {
  const d = S.data.detail || {};
  const x = d.equipment || {};
  const body = (() => {
    switch (S.sub) {
      case 'records':
        return `<div class="card"><div class="card-head"><h2>服务记录</h2>
          <button class="btn btn-sm btn-primary" data-act="add-record" data-asset-type="EQUIPMENT" data-asset-id="${x.id}">新增记录</button></div>
          <div class="card-body">${recordsTableHtml(d.records || [], false)}</div></div>`;
      case 'warranties':
        return `<div class="card"><div class="card-head"><h2>保修</h2>
          <button class="btn btn-sm btn-primary" data-act="add-warranty" data-asset-type="EQUIPMENT" data-asset-id="${x.id}">新增保修</button></div>
          <div class="card-body">${warrantyTableHtml(d.warranties || [], false)}</div></div>`;
      case 'maintenance':
        return maintenanceBlockHtml(d.maintenance || [], 'EQUIPMENT', x.id);
      case 'attachments':
        return `<div class="card"><div class="card-head"><h2>票据与文档</h2>
          <button class="btn btn-sm btn-primary" data-act="upload" data-asset-type="EQUIPMENT" data-asset-id="${x.id}">上传文件</button></div>
          <div class="card-body">${attachmentsHtml(d.attachments || [])}</div></div>`;
      default:
        return `<div class="fam-two">
          <div class="card"><div class="card-head"><h2>基本信息</h2></div><div class="card-body">
            <div class="fam-info">
              <div><span>类别</span><b>${esc(EQ_CATS[x.category] || x.category || '—')}</b></div>
              <div><span>品牌</span><b>${esc(x.manufacturer || '—')}</b></div>
              <div><span>型号</span><b>${esc(x.model_number || '—')}</b></div>
              <div><span>序列号</span><b>${esc(x.serial_number || '—')}</b></div>
              <div><span>安装位置</span><b>${esc([x.property_name, x.room_name, x.location].filter(Boolean).join(' · ') || '—')}</b></div>
              <div><span>安装日期</span><b>${esc(x.install_date || '—')}</b></div>
              <div><span>购买日期</span><b>${esc(x.purchase_date || '—')}</b></div>
              <div><span>购买价格</span><b>${money(x.purchase_price_cents)}</b></div>
            </div>
            ${x.notes ? `<div class="fam-note">${esc(x.notes)}</div>` : ''}
          </div></div>
          <div class="card"><div class="card-head"><h2>保修</h2></div><div class="card-body">
            ${(d.warranties || []).length ? (d.warranties || []).map((w) => `<div class="fam-row">
              <div class="fam-row-main"><div class="fam-row-title">${esc(w.product_name)}</div>
                <div class="fam-row-meta">${esc(w.vendor || '')}${w.vendor_phone ? ' · ' + esc(w.vendor_phone) : ''}</div></div>
              ${relDate(w.expiration_date)}
            </div>`).join('') : '<div class="empty">还没有保修记录</div>'}
          </div></div>
        </div>`;
    }
  })();

  return `${pageHead('tools', x.name || '设备详情', [x.manufacturer, x.model_number].filter(Boolean).join(' ') || '设备档案',
    `<a class="btn" href="#/family/equipment">返回列表</a>
     <button class="btn" data-act="edit-equipment" data-id="${x.id}">编辑</button>
     <button class="btn btn-danger" data-act="del-equipment" data-id="${x.id}">删除</button>`)}
    ${homeTabs()}
    ${assetSubTabs()}
    <div style="margin-top:14px">${body}</div>`;
}

// ---------- 记录 / 保修 / 保养 ----------

function equipmentTableHtml(rows) {
  if (!rows.length) return '<div class="empty">这间房屋下还没有设备</div>';
  return `<div class="table-wrap"><table class="table">
    <thead><tr><th>设备</th><th>类别</th><th>安装位置</th><th>购买日期</th><th class="num">价格</th><th></th></tr></thead>
    <tbody>${rows.map((x) => `<tr>
      <td><a href="#/family/equipment/${x.id}">${esc(x.name)}</a>
        ${x.manufacturer || x.model_number ? `<div class="fam-row-meta">${esc([x.manufacturer, x.model_number].filter(Boolean).join(' '))}</div>` : ''}</td>
      <td><span class="badge gray">${esc(EQ_CATS[x.category] || x.category || '其他')}</span></td>
      <td>${esc(x.room_name || x.location || '—')}</td>
      <td class="nw">${esc(x.purchase_date || '—')}</td>
      <td class="num">${money(x.purchase_price_cents)}</td>
      <td class="nw">
        <button class="icon-btn" data-act="edit-equipment" data-id="${x.id}" title="编辑">${icon('edit', { size: 15 })}</button>
        <button class="icon-btn icon-del" data-act="del-equipment" data-id="${x.id}" title="删除">${icon('trash', { size: 15 })}</button>
      </td>
    </tr>`).join('')}</tbody></table></div>`;
}

function recordsTableHtml(rows, withAsset) {
  if (!rows.length) return '<div class="empty">暂无记录</div>';
  return `<div class="table-wrap"><table class="table">
    <thead><tr><th>日期</th>${withAsset ? '<th>资产</th>' : ''}<th>项目</th><th>类别</th><th class="num">费用</th><th>商家</th><th></th></tr></thead>
    <tbody>${rows.map((r) => `<tr>
      <td class="nw">${esc(r.date)}</td>
      ${withAsset ? `<td><a href="${esc(r.asset_route)}">${esc(r.asset_name)}</a></td>` : ''}
      <td>${esc(r.title)}${r.description ? `<div class="fam-row-meta">${esc(r.description)}</div>` : ''}</td>
      <td><span class="badge gray">${esc(REC_CATS[r.category] || r.category || '其他')}</span></td>
      <td class="num">${money(r.cost_cents)}</td>
      <td>${esc(r.vendor || '—')}</td>
      <td class="nw">
        <button class="icon-btn" data-act="edit-record" data-id="${r.id}" title="编辑">${icon('edit', { size: 15 })}</button>
        <button class="icon-btn icon-del" data-act="del-record" data-id="${r.id}" title="删除">${icon('trash', { size: 15 })}</button>
      </td>
    </tr>`).join('')}</tbody></table></div>`;
}

function recordsHtml() {
  const rows = S.data.rows || [];
  const total = rows.reduce((s, r) => s + (r.cost_cents || 0), 0);
  return `${pageHead('file', '服务记录', '保养、维修、检查统一在这里查',
    '<button class="btn btn-primary" data-act="add-record">' + icon('plus', { size: 16 }) + ' 新增记录</button>')}
    ${homeTabs()}
    <div class="card">
      <div class="card-head"><h2>全部记录（${rows.length}）</h2><span class="fam-total">合计 ${money(total)}</span></div>
      <div class="card-body">${recordsTableHtml(rows, true)}</div>
    </div>`;
}

function warrantyTableHtml(rows, withAsset) {
  if (!rows.length) return '<div class="empty">暂无保修</div>';
  return `<div class="table-wrap"><table class="table">
    <thead><tr><th>产品</th>${withAsset ? '<th>资产</th>' : ''}<th>购买日期</th><th>到期日期</th><th>剩余</th><th>商家</th><th></th></tr></thead>
    <tbody>${rows.map((w) => `<tr>
      <td>${esc(w.product_name)}</td>
      ${withAsset ? `<td><a href="${esc(w.asset_route)}">${esc(w.asset_name)}</a></td>` : ''}
      <td class="nw">${esc(w.purchase_date || '—')}</td>
      <td class="nw">${esc(w.expiration_date || '—')}</td>
      <td>${relDate(w.expiration_date)}</td>
      <td>${esc(w.vendor || '—')}${w.vendor_phone ? `<div class="fam-row-meta">${esc(w.vendor_phone)}</div>` : ''}</td>
      <td class="nw">
        <button class="icon-btn" data-act="edit-warranty" data-id="${w.id}" title="编辑">${icon('edit', { size: 15 })}</button>
        <button class="icon-btn icon-del" data-act="del-warranty" data-id="${w.id}" title="删除">${icon('trash', { size: 15 })}</button>
      </td>
    </tr>`).join('')}</tbody></table></div>`;
}

// 统计条：与「保质期」页一致的样式，给保修 / 保养用
function summaryBar(items) {
  return `<div class="card" style="margin-bottom:12px"><div class="card-body" style="display:flex;gap:32px">
    ${items.map(([label, value, color]) => `<div><b style="font-size:24px;${color ? 'color:' + color : ''}">${value}</b>
      <div class="fam-row-meta">${label}</div></div>`).join('')}
  </div></div>`;
}

function warrantiesHtml() {
  const rows = S.data.rows || [];
  const expired = rows.filter((w) => w.expiration_date && diffDays(today(), w.expiration_date) < 0).length;
  const soon = rows.filter((w) => {
    const n = w.expiration_date ? diffDays(today(), w.expiration_date) : null;
    return n !== null && n >= 0 && n <= 90;
  }).length;
  return `${pageHead('shield', '保修', '家电、车辆、房屋相关保修到期提醒',
    '<button class="btn btn-primary" data-act="add-warranty">' + icon('plus', { size: 16 }) + ' 新增保修</button>')}
    ${homeTabs()}
    ${summaryBar([['全部保修', rows.length], ['已过期', expired, 'var(--red)'], ['90 天内到期', soon, 'var(--orange)']])}
    <div class="card"><div class="card-head"><h2>全部保修（${rows.length}）</h2></div>
      <div class="card-body">${warrantyTableHtml(rows, true)}</div></div>`;
}

function maintenanceBlockHtml(rows, assetType, assetId) {
  const hint = assetType === 'VEHICLE'
    ? '车辆可按天数或里程提醒，记一次自动顺延下次日期/里程。'
    : `这里只显示${assetType === 'PROPERTY' ? '房屋本身' : '设备本身'}的保养（按天数周期），车辆保养请到车辆详情里。`;
  return `${hintBox(hint)}
    <div class="card">
    <div class="card-head"><h2>保养计划（${rows.length}）</h2>
      <button class="btn btn-sm btn-primary" data-act="add-maintenance" data-asset-type="${assetType}" data-asset-id="${assetId}">新增计划</button></div>
    <div class="card-body">${maintenanceTableHtml(rows, false)}</div></div>`;
}

function maintenanceTableHtml(rows, withAsset) {
  if (!rows.length) return '<div class="empty">暂无保养计划</div>';
  return `<div class="table-wrap"><table class="table">
    <thead><tr><th>项目</th>${withAsset ? '<th>资产</th>' : ''}<th>周期</th><th>上次</th><th>下次</th><th>状态</th><th></th></tr></thead>
    <tbody>${rows.map((s) => {
      // 里程只属于车辆；房屋/设备即使库里残留了里程字段也不显示
      const isCar = s.asset_type === 'VEHICLE';
      const cyc = [s.interval_days ? `每 ${s.interval_days} 天` : '', isCar && s.interval_miles ? `每 ${Number(s.interval_miles).toLocaleString('zh-CN')} 公里` : ''].filter(Boolean).join(' / ');
      const last = [s.last_completed_date || '', isCar && s.last_completed_mileage != null ? mileageText(s.last_completed_mileage) : ''].filter(Boolean).join(' · ');
      const next = [s.next_due_date || '', isCar && s.next_due_mileage != null ? mileageText(s.next_due_mileage) : ''].filter(Boolean).join(' · ');
      return `<tr>
        <td>${esc(s.title)}${s.description ? `<div class="fam-row-meta">${esc(s.description)}</div>` : ''}</td>
        ${withAsset ? `<td><a href="${esc(s.asset_route)}">${esc(s.asset_name)}</a></td>` : ''}
        <td>${esc(cyc || '—')}</td>
        <td class="nw">${esc(last || '—')}</td>
        <td class="nw">${esc(next || '—')}</td>
        <td>${s.is_active ? (s.next_due_date ? relDate(s.next_due_date) : (isCar && s.remain_miles != null ? `<span class="badge ${s.remain_miles < 0 ? 'red' : 'orange'}">${s.remain_miles < 0 ? '已超' : '还剩'} ${Math.abs(s.remain_miles).toLocaleString('zh-CN')} 公里</span>` : '<span class="fam-dim">—</span>')) : '<span class="badge gray">已停用</span>'}</td>
        <td class="nw"><span class="table-actions">
          <button class="btn btn-sm btn-primary" data-act="complete-maintenance" data-id="${s.id}">记一次</button>
          <button class="icon-btn" data-act="edit-maintenance" data-id="${s.id}" title="编辑">${icon('edit', { size: 15 })}</button>
          <button class="icon-btn icon-del" data-act="del-maintenance" data-id="${s.id}" title="删除">${icon('trash', { size: 15 })}</button>
        </span></td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

function maintenanceHtml() {
  const rows = S.data.rows || [];
  const type = ['PROPERTY', 'VEHICLE', 'EQUIPMENT'].includes(S.data.type) ? S.data.type : 'ALL';
  const list = type === 'ALL' ? rows : rows.filter((r) => r.asset_type === type);
  const count = (k) => (k === 'ALL' ? rows.length : rows.filter((r) => r.asset_type === k).length);
  const opt = (k, t) => `<option value="${k}"${type === k ? ' selected' : ''}>${t}（${count(k)}）</option>`;
  const expired = list.filter((s) => s.is_active && s.next_due_date && diffDays(today(), s.next_due_date) < 0).length;
  const soon = list.filter((s) => {
    if (!s.is_active || !s.next_due_date) return false;
    const n = diffDays(today(), s.next_due_date);
    return n >= 0 && n <= 30;
  }).length;
  return `${pageHead('clock', '保养', '车辆按里程，房屋和设备按天数；默认显示全部资产',
    `<select class="input" id="mtType" style="width:140px">${opt('ALL', '全部资产')}${opt('PROPERTY', '房屋')}${opt('VEHICLE', '车辆')}${opt('EQUIPMENT', '设备')}</select>
     <button class="btn btn-primary" data-act="add-maintenance">${icon('plus', { size: 16 })} 新增计划</button>`)}
    ${homeTabs()}
    ${summaryBar([['计划总数', list.length], ['已过期', expired, 'var(--red)'], ['30 天内到期', soon, 'var(--orange)']])}
    <div class="card"><div class="card-head"><h2>保养计划（${list.length}）</h2></div>
      <div class="card-body">${maintenanceTableHtml(list, true)}</div></div>`;
}

// ---------- 支出 ----------

function spendHtml() {
  const sp = S.data.spend || { groups: [], years: [], year: '' };
  const yearOpts = (sp.years || []).map((y) => `<option value="${esc(y)}"${y === sp.year ? ' selected' : ''}>${esc(y)} 年</option>`).join('');
  const cards = (sp.groups || []).map((g) => `
    <div class="fam-spend-card">
      <div class="fam-spend-label">${esc(g.label)}</div>
      <div class="fam-spend-num">${money(g.total_cents)}</div>
      <div class="fam-spend-pct">${sp.total_cents ? Math.round((g.total_cents / sp.total_cents) * 100) : 0}% · ${g.items.length} 笔</div>
    </div>`).join('');
  const tables = (sp.groups || []).map((g) => `
    <div class="card" style="margin-top:12px">
      <div class="card-head"><h2>${esc(g.label)}</h2><span class="fam-total">${money(g.total_cents)}</span></div>
      <div class="card-body">${g.items.length ? `<div class="table-wrap"><table class="table">
        <thead><tr><th>日期</th><th>项目</th><th>说明</th><th class="num">金额</th></tr></thead>
        <tbody>${g.items.map((x) => `<tr>
          <td class="nw">${esc(x.date || '—')}</td>
          <td>${x.target ? `<a href="${esc(x.target)}">${esc(x.name)}</a>` : esc(x.name)}</td>
          <td>${esc(x.detail || x.kind || '—')}</td>
          <td class="num">${money(x.cost_cents)}</td>
        </tr>`).join('')}</tbody></table></div>` : '<div class="empty">这一年没有记录</div>'}</div>
    </div>`).join('');

  return `${pageHead('money', '家庭支出', '资产购置、保养维修、医疗、保险合并统计',
    `<select class="input" data-act="year" style="width:120px" id="spendYear">${yearOpts}</select>`)}
    <div class="fam-spend-cards">${cards}</div>
    <div class="card"><div class="card-head"><h2>${esc(sp.year)} 年合计</h2><span class="fam-total">${money(sp.total_cents)}</span></div></div>
    ${tables}`;
}

// ---------- 用品 ----------

function supplyCardsHtml(rows, showProperty = true) {
  return rows.map((s) => {
    // 数量与单位分开存；能解析出数字的才显示快捷加减
    const qtyText = `${s.quantity || ''}${s.unit || ''}`;
    const hasQty = /\d/.test(String(s.quantity || ''));
    const qtyRow = hasQty
      ? `<div class="sup-qty">
          <button class="icon-btn" data-act="qty-dec" data-id="${s.id}" title="数量减 1">${icon('minus', { size: 14, stroke: 2 })}</button>
          <span class="sup-qty-val">${esc(qtyText)}</span>
          <button class="icon-btn" data-act="qty-inc" data-id="${s.id}" title="数量加 1">${icon('plus', { size: 14, stroke: 2 })}</button>
        </div>`
      : (qtyText.trim() ? `<div class="sup-qty"><span class="sup-qty-val">${esc(qtyText)}</span></div>` : '');
    return `
    <div class="fam-card" style="cursor:pointer" data-act="edit-supply" data-id="${s.id}">
      <div class="fam-card-top">
        <div class="fam-card-name">${esc(s.name)}</div>
        <span class="btn-cluster">
          <span class="badge gray">${esc(s.category || '其他')}</span>
          <button class="icon-btn icon-del" data-act="del-supply" data-id="${s.id}" title="删除">${icon('trash', { size: 15 })}</button>
        </span>
      </div>
      <div class="fam-card-meta">${[s.location].filter(Boolean).map(esc).join(' · ') || '未填存放位置'}
        ${showProperty && s.property_name ? '<br>' + esc(s.property_name) : ''}</div>
      ${qtyRow}
      <div class="fam-card-price">${s.expire_date ? esc(s.expire_date) + ' · ' + relDate(s.expire_date) : '<span class="fam-inf" title="不设保质期">∞</span>'}</div>
    </div>`;
  }).join('') || empty('还没有用品，点右上角新增');
}

function supplyTableHtml(rows) {
  if (!rows.length) return '<div class="empty">这间房屋下还没有用品</div>';
  return `<div class="table-wrap"><table class="table">
    <thead><tr><th>用品</th><th>分类</th><th class="num">数量</th><th>存放位置</th><th>到期日</th><th>剩余</th><th></th></tr></thead>
    <tbody>${rows.map((s) => `<tr>
      <td>${esc(s.name)}${s.notes ? `<div class="fam-row-meta">${esc(s.notes)}</div>` : ''}</td>
      <td><span class="badge gray">${esc(s.category || '其他')}</span></td>
      <td class="num">${esc(`${s.quantity || ''}${s.unit || ''}`) || '—'}</td>
      <td>${esc(s.location || '—')}</td>
      <td class="nw">${esc(s.expire_date || '—')}</td>
      <td>${s.expire_date ? relDate(s.expire_date) : '<span class="fam-inf" title="不设保质期">∞</span>'}</td>
      <td class="nw"><span class="table-actions">
        <button class="icon-btn" data-act="edit-supply" data-id="${s.id}" title="编辑">${icon('edit', { size: 15 })}</button>
        <button class="icon-btn icon-del" data-act="del-supply" data-id="${s.id}" title="删除">${icon('trash', { size: 15 })}</button>
      </span></td>
    </tr>`).join('')}</tbody></table></div>`;
}

function suppliesHtml() {
  return `${pageHead('food', '全部用品', '所有房屋的食品、药品、日用品汇总，按保质期提醒',
    '<button class="btn btn-primary" data-act="add-supply">' + icon('plus', { size: 16 }) + ' 新增用品</button>')}
    ${homeTabs()}
    <div class="fam-grid">${supplyCardsHtml(S.data.rows || [])}</div>`;
}

// ---------- 保质期 ----------

function expiryHtml() {
  const rows = (S.data.rows || []).slice().sort((a, b) =>
    String(a.expire_date || '9999-12-31').localeCompare(String(b.expire_date || '9999-12-31')));
  const left = (s) => (s.expire_date ? diffDays(today(), s.expire_date) : null);
  const expired = rows.filter((s) => left(s) !== null && left(s) < 0).length;
  const soon = rows.filter((s) => { const n = left(s); return n !== null && n >= 0 && n <= 30; }).length;
  const body = rows.length ? `<div class="table-wrap"><table class="table">
    <thead><tr><th>名称</th><th>分类</th><th>到期日</th><th>剩余</th><th>存放位置</th><th></th></tr></thead>
    <tbody>${rows.map((s) => {
      const n = left(s);
      const level = n === null ? 'gray' : n < 0 ? 'red' : n <= 30 ? 'orange' : 'gray';
      return `<tr>
        <td>${esc(s.name)}${s.notes ? `<div class="fam-row-meta">${esc(s.notes)}</div>` : ''}</td>
        <td><span class="badge gray">${esc(s.category || '其他')}</span></td>
        <td class="nw">${esc(s.expire_date || '—')}</td>
        <td class="nw"><span class="badge ${level}">${n === null ? '不设保质期' : n < 0 ? `超期 ${-n} 天` : n === 0 ? '今天到期' : `还剩 ${n} 天`}</span></td>
        <td>${esc(s.location || '—')}</td>
        <td class="nw">
          <button class="icon-btn" data-act="edit-supply" data-id="${s.id}" title="编辑">${icon('edit', { size: 15 })}</button>
          <button class="icon-btn icon-del" data-act="del-supply" data-id="${s.id}" title="删除">${icon('trash', { size: 15 })}</button>
        </td>
      </tr>`;
    }).join('')}</tbody></table></div>` : empty('还没有登记保质期');
  return `${pageHead('cal', '保质期', '按到期日排序，临期 30 天内和已超期的排在最前面',
    '<button class="btn btn-primary" data-act="add-supply">' + icon('plus', { size: 16 }) + ' 新增用品</button>')}
    ${homeTabs()}
    <div class="card"><div class="card-body" style="display:flex;gap:32px">
      <div><b style="font-size:24px">${rows.length}</b><div class="fam-row-meta">登记物品</div></div>
      <div><b style="font-size:24px;color:var(--red)">${expired}</b><div class="fam-row-meta">已超期</div></div>
      <div><b style="font-size:24px;color:var(--orange)">${soon}</b><div class="fam-row-meta">30 天内到期</div></div>
    </div></div>
    <div style="margin-top:16px">${body}</div>`;
}

// ---------- 家政服务 ----------

function providersHtml() {
  const rows = S.data.rows || [];
  const cards = rows.map((p) => `
    <div class="fam-card" style="cursor:default">
      <div class="fam-card-top">
        <div class="fam-card-name">${esc(p.name)}</div>
        <span class="btn-cluster">
          <button class="icon-btn" data-act="edit-provider" data-id="${p.id}" title="编辑">${icon('edit', { size: 15 })}</button>
          <button class="icon-btn icon-del" data-act="del-provider" data-id="${p.id}" title="删除">${icon('trash', { size: 15 })}</button>
        </span>
      </div>
      <div class="fam-card-meta">${esc([p.specialty, p.practice].filter(Boolean).join(' · ') || '—')}
        ${p.phone ? '<br>' + esc(p.phone) : ''}${p.address ? '<br>' + esc(p.address) : ''}</div>
    </div>`).join('') || empty('还没有家政服务记录');
  return `${pageHead('users', '家政服务', '维修、保洁、医疗等常用上门服务目录',
    '<button class="btn btn-primary" data-act="add-provider">' + icon('plus', { size: 16 }) + ' 新增家政服务</button>')}
    ${homeTabs()}
    <div class="fam-grid">${cards}</div>`;
}

function attachmentsHtml(rows) {
  if (!rows.length) return '<div class="empty">还没有上传票据或文档</div>';
  return rows.map((f) => `<div class="fam-row">
    <span class="fam-row-main">
      <div class="fam-row-title">${esc(f.file_name)} <span class="badge gray">${esc(f.category || '文档')}</span></div>
      <div class="fam-row-meta">${(f.file_size / 1024).toFixed(0)} KB · ${esc(String(f.uploaded_at).slice(0, 10))}</div>
    </span>
    <a class="icon-btn" href="/api/home/attachments/${f.id}/raw" target="_blank" rel="noopener" title="预览">${icon('eye', { size: 16 })}</a>
    <a class="icon-btn" href="/api/home/attachments/${f.id}/raw?download=1" title="下载">${icon('download', { size: 16 })}</a>
    <button class="icon-btn icon-del" data-act="del-attachment" data-id="${f.id}" title="删除">${icon('trash', { size: 16 })}</button>
  </div>`).join('');
}

// ---------- 表单 ----------

async function assetOptions() {
  const [ps, vs, es] = await Promise.all([
    api('/api/home/properties'), api('/api/home/vehicles'), api('/api/home/equipment'),
  ]);
  return [
    ...ps.map((x) => ({ type: 'PROPERTY', id: x.id, name: x.name, label: `房屋 · ${x.name}` })),
    ...vs.map((x) => ({ type: 'VEHICLE', id: x.id, name: x.name, label: `车辆 · ${x.name}` })),
    ...es.map((x) => ({ type: 'EQUIPMENT', id: x.id, name: x.name, label: `设备 · ${x.name}` })),
  ];
}

function submitFooter(text, onSubmit) {
  return [
    { text: '取消', class: '' },
    { text, class: 'btn-primary', onClick: (close) => onSubmit(close) },
  ];
}

function propertyForm(p) {
  openModal({
    title: p ? '编辑房屋' : '新增房屋',
    width: '640px',
    body: `<div class="form-grid">
      <div class="form-row"><label>房屋名称<span class="req">*</span></label><input class="input" name="name" value="${esc(p?.name || '')}"></div>
      <div class="form-row"><label>类型</label><select class="input" name="type">${opts(PROPERTY_TYPES, p?.type || 'HOUSE')}</select></div>
      <div class="form-row"><label>购买日期</label>${dateInput('purchase_date', p?.purchase_date)}</div>
      <div class="form-row"><label>购买价格（元）</label><input class="input" name="purchase_price" type="number" step="0.01" value="${esc(centsToYuan(p?.purchase_price_cents))}"></div>
      <div class="form-row"><label>建成年份</label><input class="input" name="year_built" type="number" value="${esc(p?.year_built || '')}"></div>
      <div class="form-row"><label>面积（㎡）</label><input class="input" name="area_sqm" type="number" step="0.01" value="${esc(p?.area_sqm || '')}"></div>
    </div>
    <div class="form-row"><label>地址</label><input class="input" name="address" value="${esc(p?.address || '')}"></div>
    <div class="form-row"><label>备注</label><textarea class="input" name="notes" rows="3">${esc(p?.notes || '')}</textarea></div>`,
    onMount: bindDates,
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const body = {
        name: val(el, 'name'), type: val(el, 'type'), address: val(el, 'address'),
        purchase_date: val(el, 'purchase_date'), purchase_price_cents: yuanToCents(val(el, 'purchase_price')),
        year_built: val(el, 'year_built') || null, area_sqm: val(el, 'area_sqm') || null, notes: val(el, 'notes'),
      };
      if (!body.name) return toast('房屋名称不能为空');
      if (p) await api(`/api/home/properties/${p.id}`, { method: 'PUT', body });
      else await api('/api/home/properties', { method: 'POST', body });
      close();
      toast(p ? '已保存' : '已新增');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

async function roomForm(propertyId, r) {
  const paints = (r?.paints || []).slice();
  const rowHtml = (p = {}) => `<div class="form-grid" data-paint-row style="margin-bottom:6px">
    <div class="form-row"><label>墙面</label><input class="input" data-p="surface" value="${esc(p.surface || '')}" placeholder="如 客厅墙面"></div>
    <div class="form-row"><label>色号/颜色</label><input class="input" data-p="color_name" value="${esc(p.color_name || '')}"></div>
    <div class="form-row"><label>品牌</label><input class="input" data-p="brand" value="${esc(p.brand || '')}"></div>
    <div class="form-row"><label>色值/编号</label><input class="input" data-p="color_code" value="${esc(p.color_code || '')}"></div>
  </div>`;

  openModal({
    title: r ? '编辑房间' : '新增房间',
    width: '660px',
    body: `<div class="form-grid">
      <div class="form-row"><label>房间名称<span class="req">*</span></label><input class="input" name="name" value="${esc(r?.name || '')}"></div>
      <div class="form-row"><label>楼层</label><input class="input" name="level" value="${esc(r?.level || '')}" placeholder="如 1F / 2F"></div>
      <div class="form-row"><label>面积（㎡）</label><input class="input" name="area" type="number" step="0.01" value="${esc(r?.area || '')}"></div>
      <div class="form-row"><label>尺寸</label><input class="input" name="dimensions" value="${esc(r?.dimensions || '')}" placeholder="如 4.2m × 3.6m"></div>
      <div class="form-row"><label>地板类型</label><input class="input" name="flooring_type" value="${esc(r?.flooring_type || '')}" placeholder="木地板 / 瓷砖"></div>
      <div class="form-row"><label>地板品牌/型号</label><input class="input" name="flooring_product" value="${esc(r?.flooring_product || '')}"></div>
      <div class="form-row"><label>地板铺装日期</label>${dateInput('flooring_installed', r?.flooring_installed)}</div>
    </div>
    <div class="form-row"><label>备注</label><textarea class="input" name="notes" rows="2">${esc(r?.notes || '')}</textarea></div>
    <div class="form-row"><label>墙面漆</label><div data-paints>${paints.map((x) => rowHtml(x)).join('')}</div>
      <button class="btn btn-sm" type="button" data-add-paint style="margin-top:4px">${icon('plus', { size: 14 })} 加一行墙漆</button></div>`,
    onMount(bodyEl) {
      bindDates(bodyEl);
      const box = bodyEl.querySelector('[data-paints]');
      bodyEl.querySelector('[data-add-paint]').addEventListener('click', () => {
        box.insertAdjacentHTML('beforeend', rowHtml({}));
      });
    },
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const body = {
        name: val(el, 'name'), level: val(el, 'level'), area: val(el, 'area') || null,
        dimensions: val(el, 'dimensions'), flooring_type: val(el, 'flooring_type'),
        flooring_product: val(el, 'flooring_product'), flooring_installed: val(el, 'flooring_installed'),
        notes: val(el, 'notes'),
        paints: [...el.querySelectorAll('[data-paint-row]')].map((row) => ({
          surface: row.querySelector('[data-p="surface"]').value.trim(),
          brand: row.querySelector('[data-p="brand"]').value.trim(),
          color_name: row.querySelector('[data-p="color_name"]').value.trim(),
          color_code: row.querySelector('[data-p="color_code"]').value.trim(),
        })).filter((x) => x.surface),
      };
      if (!body.name) return toast('房间名称不能为空');
      if (r) await api(`/api/home/rooms/${r.id}`, { method: 'PUT', body });
      else await api(`/api/home/properties/${propertyId}/rooms`, { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

function vehicleForm(v) {
  openModal({
    title: v ? '编辑车辆' : '新增车辆',
    width: '640px',
    body: `<div class="form-grid">
      <div class="form-row"><label>名称<span class="req">*</span></label><input class="input" name="name" value="${esc(v?.name || '')}" placeholder="如 家用车"></div>
      <div class="form-row"><label>品牌</label><input class="input" name="make" value="${esc(v?.make || '')}"></div>
      <div class="form-row"><label>型号</label><input class="input" name="model" value="${esc(v?.model || '')}"></div>
      <div class="form-row"><label>年份</label><input class="input" name="year" type="number" value="${esc(v?.year || '')}"></div>
      <div class="form-row"><label>颜色</label><input class="input" name="color" value="${esc(v?.color || '')}"></div>
      <div class="form-row"><label>车牌号</label><input class="input" name="plate" value="${esc(v?.plate || '')}" placeholder="如 闽A6Z23L"></div>
      <div class="form-row"><label>车架号</label><input class="input" name="vin" value="${esc(v?.vin || '')}" placeholder="17 位 VIN，可留空"></div>
      <div class="form-row"><label>购买日期</label>${dateInput('purchase_date', v?.purchase_date)}</div>
      <div class="form-row"><label>购买价格（元）</label><input class="input" name="purchase_price" type="number" step="0.01" value="${esc(centsToYuan(v?.purchase_price_cents))}"></div>
      <div class="form-row"><label>当前里程（公里）</label><input class="input" name="current_mileage" type="number" value="${esc(v?.current_mileage ?? '')}"></div>
    </div>
    <div class="form-row"><label>备注</label><textarea class="input" name="notes" rows="3">${esc(v?.notes || '')}</textarea></div>`,
    onMount: bindDates,
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const body = {
        name: val(el, 'name'), make: val(el, 'make'), model: val(el, 'model'), year: val(el, 'year') || null,
        color: val(el, 'color'), plate: val(el, 'plate'), vin: val(el, 'vin'), purchase_date: val(el, 'purchase_date'),
        purchase_price_cents: yuanToCents(val(el, 'purchase_price')),
        current_mileage: val(el, 'current_mileage') || null, meter_unit: 'KM', notes: val(el, 'notes'),
      };
      if (!body.name) return toast('车辆名称不能为空');
      if (v) await api(`/api/home/vehicles/${v.id}`, { method: 'PUT', body });
      else await api('/api/home/vehicles', { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

async function equipmentForm(x, presetType, presetId) {
  const props = await api('/api/home/properties');
  // 只有一处房屋时直接选中它，免得用户每次手动选
  const initialPid = x?.property_id || (presetType === 'PROPERTY' ? presetId : null)
    || (props.length === 1 ? props[0].id : null);
  let rooms = [];
  if (initialPid) {
    try { rooms = (await api(`/api/home/properties/${initialPid}`)).rooms || []; } catch { rooms = []; }
  }
  // 房间只有一个就直接选中；多个才给「未指定」
  const roomOpts = (list, cur) => {
    if (!list || !list.length) return '<option value="">未指定</option>';
    const sel = (cur !== null && cur !== undefined && cur !== '') ? Number(cur)
      : (list.length === 1 ? list[0].id : null);
    const head = list.length === 1 ? '' : '<option value="">未指定</option>';
    return head + list.map((r) => `<option value="${r.id}"${sel === r.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('');
  };
  openModal({
    title: x ? '编辑设备' : '新增设备',
    width: '680px',
    body: `<div class="form-grid">
      <div class="form-row"><label>设备名称<span class="req">*</span></label><input class="input" name="name" value="${esc(x?.name || '')}"></div>
      <div class="form-row"><label>类别</label><select class="input" name="category">${opts(EQ_CATS, x?.category || 'APPLIANCE')}</select></div>
      <div class="form-row"><label>品牌</label><input class="input" name="manufacturer" value="${esc(x?.manufacturer || '')}"></div>
      <div class="form-row"><label>型号</label><input class="input" name="model_number" value="${esc(x?.model_number || '')}"></div>
      <div class="form-row"><label>序列号</label><input class="input" name="serial_number" value="${esc(x?.serial_number || '')}"></div>
      <div class="form-row"><label>具体位置</label><input class="input" name="location" value="${esc(x?.location || '')}" placeholder="如 厨房 / 阳台"></div>
      <div class="form-row"><label>所属房屋</label><select class="input" name="property_id">
        <option value="">未指定</option>${props.map((p) => `<option value="${p.id}"${Number(initialPid) === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select></div>
      <div class="form-row"><label>所属房间</label><select class="input" name="room_id" data-room-select>${roomOpts(rooms, x?.room_id)}</select></div>
      <div class="form-row"><label>购买日期</label>${dateInput('purchase_date', x?.purchase_date)}</div>
      <div class="form-row"><label>安装日期</label>${dateInput('install_date', x?.install_date)}</div>
      <div class="form-row"><label>购买价格（元）</label><input class="input" name="purchase_price" type="number" step="0.01" value="${esc(centsToYuan(x?.purchase_price_cents))}"></div>
    </div>
    <div class="form-row"><label>备注</label><textarea class="input" name="notes" rows="3">${esc(x?.notes || '')}</textarea></div>`,
    onMount(bodyEl) {
      bindDates(bodyEl);
      const pSel = bodyEl.querySelector('[name="property_id"]');
      const rSel = bodyEl.querySelector('[data-room-select]');
      pSel.addEventListener('change', async () => {
        rSel.innerHTML = '<option value="">未指定</option>';
        if (!pSel.value) return;
        try {
          const d = await api(`/api/home/properties/${pSel.value}`);
          rSel.innerHTML = roomOpts(d.rooms, null);
        } catch { /* ignore */ }
      });
    },
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const body = {
        name: val(el, 'name'), category: val(el, 'category'), manufacturer: val(el, 'manufacturer'),
        model_number: val(el, 'model_number'), serial_number: val(el, 'serial_number'), location: val(el, 'location'),
        property_id: val(el, 'property_id') || null, room_id: val(el, 'room_id') || null,
        purchase_date: val(el, 'purchase_date'), install_date: val(el, 'install_date'),
        purchase_price_cents: yuanToCents(val(el, 'purchase_price')), notes: val(el, 'notes'),
      };
      if (!body.name) return toast('设备名称不能为空');
      if (x) await api(`/api/home/equipment/${x.id}`, { method: 'PUT', body });
      else await api('/api/home/equipment', { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

async function recordForm(r, presetType, presetId) {
  const list = await assetOptions();
  const providers = await api('/api/home/providers').catch(() => []);
  const curType = r?.asset_type || presetType || (list[0] ? list[0].type : 'PROPERTY');
  const curId = r?.asset_id || presetId || (list[0] ? list[0].id : '');
  const options = (type, cur) => list.filter((x) => x.type === type)
    .map((x) => `<option value="${x.id}"${Number(cur) === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
  openModal({
    title: r ? '编辑记录' : '新增服务记录',
    width: '660px',
    body: `<div class="form-grid">
      <div class="form-row"><label>资产类型</label><select class="input" name="asset_type">
        ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}"${k === curType ? ' selected' : ''}>${v.label}</option>`).join('')}
      </select></div>
      <div class="form-row"><label>资产</label><select class="input" name="asset_id" data-asset-select>${options(curType, curId)}</select></div>
      <div class="form-row"><label>日期<span class="req">*</span></label>${dateInput('date', r?.date || today())}</div>
      <div class="form-row"><label>类别</label><select class="input" name="category">${opts(REC_CATS, r?.category || 'ROUTINE')}</select></div>
      <div class="form-row"><label>项目<span class="req">*</span></label><input class="input" name="title" value="${esc(r?.title || '')}" placeholder="${esc(TITLE_PH[curType] || '')}"></div>
      <div class="form-row"><label>商家</label><input class="input" name="vendor" value="${esc(r?.vendor || '')}"></div>
      <div class="form-row"><label>家政服务</label><select class="input" name="provider_id">
        <option value="">未指定</option>${providers.map((p) => `<option value="${p.id}"${Number(r?.provider_id) === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select></div>
      <div class="form-row"><label>费用（元）</label><input class="input" name="cost" type="number" step="0.01" value="${esc(centsToYuan(r?.cost_cents))}"></div>
      <div class="form-row" data-mileage-row><label>里程（公里）</label><input class="input" name="mileage_at_service" type="number" value="${esc(r?.mileage_at_service ?? '')}"></div>
    </div>
    <div class="form-row"><label>说明</label><textarea class="input" name="description" rows="3">${esc(r?.description || '')}</textarea></div>`,
    onMount(bodyEl) {
      bindDates(bodyEl);
      const tSel = bodyEl.querySelector('[name="asset_type"]');
      const aSel = bodyEl.querySelector('[data-asset-select]');
      const mRow = bodyEl.querySelector('[data-mileage-row]');
      const titleInput = bodyEl.querySelector('[name="title"]');
      const refresh = () => {
        aSel.innerHTML = options(tSel.value, null);
        mRow.style.display = tSel.value === 'VEHICLE' ? '' : 'none';
        titleInput.placeholder = TITLE_PH[tSel.value] || '';
      };
      tSel.addEventListener('change', refresh);
      refresh();
    },
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const body = {
        asset_type: val(el, 'asset_type'), asset_id: Number(val(el, 'asset_id')),
        date: val(el, 'date'), category: val(el, 'category'), title: val(el, 'title'),
        vendor: val(el, 'vendor'), provider_id: val(el, 'provider_id') || null,
        cost_cents: yuanToCents(val(el, 'cost')), description: val(el, 'description'),
        mileage_at_service: val(el, 'asset_type') === 'VEHICLE' ? (val(el, 'mileage_at_service') || null) : null,
      };
      if (!body.asset_id) return toast('请选择资产');
      if (!body.date) return toast('日期无效');
      if (!body.title) return toast('项目不能为空');
      if (r) await api(`/api/home/records/${r.id}`, { method: 'PUT', body });
      else await api('/api/home/records', { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

async function warrantyForm(w, presetType, presetId) {
  const list = await assetOptions();
  const curType = w?.asset_type || presetType || (list[0] ? list[0].type : 'PROPERTY');
  const curId = w?.asset_id || presetId || (list[0] ? list[0].id : '');
  const assetName = (type, id) => (list.find((x) => x.type === type && Number(x.id) === Number(id)) || {}).name || '';
  // 新增时产品名称直接带出资产名称，用户不用再手填；想区分具体型号可以改
  const initProduct = w ? (w.product_name || '') : assetName(curType, curId);
  const options = (type, cur) => list.filter((x) => x.type === type)
    .map((x) => `<option value="${x.id}"${Number(cur) === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
  openModal({
    title: w ? '编辑保修' : '新增保修',
    width: '620px',
    body: `<div class="form-grid">
      <div class="form-row"><label>资产类型</label><select class="input" name="asset_type">
        ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}"${k === curType ? ' selected' : ''}>${v.label}</option>`).join('')}
      </select></div>
      <div class="form-row"><label>资产</label><select class="input" name="asset_id" data-asset-select>${options(curType, curId)}</select></div>
      <div class="form-row"><label>保修对象</label><input class="input" name="product_name" value="${esc(initProduct)}" placeholder="默认用资产名称，可改成具体型号"></div>
      <div class="form-row"><label>商家</label><input class="input" name="vendor" value="${esc(w?.vendor || '')}"></div>
      <div class="form-row"><label>购买日期</label>${dateInput('purchase_date', w?.purchase_date)}</div>
      <div class="form-row"><label>到期日期</label>${dateInput('expiration_date', w?.expiration_date)}</div>
      <div class="form-row"><label>商家电话</label><input class="input" name="vendor_phone" value="${esc(w?.vendor_phone || '')}"></div>
      <div class="form-row"><label>商家邮箱</label><input class="input" name="vendor_email" value="${esc(w?.vendor_email || '')}"></div>
    </div>
    <div class="form-row"><label>备注</label><textarea class="input" name="notes" rows="2">${esc(w?.notes || '')}</textarea></div>`,
    onMount(bodyEl) {
      bindDates(bodyEl);
      const tSel = bodyEl.querySelector('[name="asset_type"]');
      const aSel = bodyEl.querySelector('[data-asset-select]');
      const pInput = bodyEl.querySelector('[name="product_name"]');
      let auto = !w;   // 用户没手动改过就一直跟着资产名走
      pInput.addEventListener('input', () => { auto = false; });
      const syncName = () => { if (auto) pInput.value = assetName(tSel.value, aSel.value); };
      tSel.addEventListener('change', () => { aSel.innerHTML = options(tSel.value, null); syncName(); });
      aSel.addEventListener('change', syncName);
    },
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const assetType = val(el, 'asset_type');
      const assetId = Number(val(el, 'asset_id'));
      const body = {
        asset_type: assetType, asset_id: assetId,
        product_name: val(el, 'product_name') || assetName(assetType, assetId),
        vendor: val(el, 'vendor'),
        purchase_date: val(el, 'purchase_date'), expiration_date: val(el, 'expiration_date'),
        vendor_phone: val(el, 'vendor_phone'), vendor_email: val(el, 'vendor_email'), notes: val(el, 'notes'),
      };
      if (!body.asset_id) return toast('请选择资产');
      if (!body.product_name) return toast('保修对象不能为空');
      if (w) await api(`/api/home/warranties/${w.id}`, { method: 'PUT', body });
      else await api('/api/home/warranties', { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

async function maintenanceForm(s, presetType, presetId) {
  const list = await assetOptions();
  const curType = s?.asset_type || presetType || (list[0] ? list[0].type : 'PROPERTY');
  const curId = s?.asset_id || presetId || (list[0] ? list[0].id : '');
  const options = (type, cur) => list.filter((x) => x.type === type)
    .map((x) => `<option value="${x.id}"${Number(cur) === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
  openModal({
    title: s ? '编辑保养计划' : '新增保养计划',
    width: '660px',
    body: `<div class="form-grid">
      <div class="form-row"><label>资产类型</label><select class="input" name="asset_type">
        ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}"${k === curType ? ' selected' : ''}>${v.label}</option>`).join('')}
      </select></div>
      <div class="form-row"><label>资产</label><select class="input" name="asset_id" data-asset-select>${options(curType, curId)}</select></div>
      <div class="form-row"><label>项目<span class="req">*</span></label><input class="input" name="title" value="${esc(s?.title || '')}" placeholder="${esc(TITLE_PH[curType] || '')}"></div>
      <div class="form-row"><label>每多少天</label><input class="input" name="interval_days" type="number" value="${esc(s?.interval_days ?? '')}" placeholder="如 180"></div>
      <div class="form-row" data-mileage-row><label>每多少公里</label><input class="input" name="interval_miles" type="number" value="${esc(s?.interval_miles ?? '')}" placeholder="车辆专用，如 5000"></div>
      <div class="form-row"><label>下次到期日</label>${dateInput('next_due_date', s?.next_due_date)}</div>
      <div class="form-row" data-mileage-row><label>下次到期里程</label><input class="input" name="next_due_mileage" type="number" value="${esc(s?.next_due_mileage ?? '')}"></div>
      <div class="form-row"><label>提前多少天提醒</label><input class="input" name="reminder_days_before" type="number" value="${esc(s?.reminder_days_before ?? 14)}"></div>
      <div class="form-row" data-mileage-row><label>提前多少公里提醒</label><input class="input" name="reminder_miles_before" type="number" value="${esc(s?.reminder_miles_before ?? 500)}"></div>
      <div class="form-row"><label>状态</label><select class="input" name="is_active">
        <option value="1"${s?.is_active !== 0 ? ' selected' : ''}>启用</option>
        <option value="0"${s?.is_active === 0 ? ' selected' : ''}>停用</option>
      </select></div>
    </div>
    <div class="form-row"><label>说明</label><textarea class="input" name="description" rows="2">${esc(s?.description || '')}</textarea></div>`,
    onMount(bodyEl) {
      bindDates(bodyEl);
      const tSel = bodyEl.querySelector('[name="asset_type"]');
      const aSel = bodyEl.querySelector('[data-asset-select]');
      const titleInput = bodyEl.querySelector('[name="title"]');
      const sync = () => {
        aSel.innerHTML = options(tSel.value, null);
        const isCar = tSel.value === 'VEHICLE';
        bodyEl.querySelectorAll('[data-mileage-row]').forEach((row) => { row.style.display = isCar ? '' : 'none'; });
        titleInput.placeholder = TITLE_PH[tSel.value] || '';
      };
      tSel.addEventListener('change', sync);
      sync();
    },
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const body = {
        asset_type: val(el, 'asset_type'), asset_id: Number(val(el, 'asset_id')),
        title: val(el, 'title'), description: val(el, 'description'),
        interval_days: val(el, 'interval_days') || null, interval_miles: val(el, 'interval_miles') || null,
        next_due_date: val(el, 'next_due_date'), next_due_mileage: val(el, 'next_due_mileage') || null,
        reminder_days_before: val(el, 'reminder_days_before') || 14,
        reminder_miles_before: val(el, 'reminder_miles_before') || 500,
        is_active: val(el, 'is_active') === '0' ? 0 : 1,
      };
      if (!body.asset_id) return toast('请选择资产');
      if (!body.title) return toast('项目不能为空');
      if (!body.interval_days && !body.interval_miles) return toast('按日期或按里程至少要填一个周期');
      if (body.asset_type !== 'VEHICLE' && !body.interval_days) return toast('非车辆资产请填「每多少天」');
      if (s) await api(`/api/home/maintenance/${s.id}`, { method: 'PUT', body });
      else await api('/api/home/maintenance', { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

async function completeForm(id) {
  const s = (S.data.detail?.maintenance || S.data.rows || []).find((x) => x.id === id);
  if (!s) return;
  const isVehicle = s.asset_type === 'VEHICLE';
  openModal({
    title: `记一次：${s.title}`,
    width: '520px',
    body: `<div class="form-grid">
      <div class="form-row"><label>完成日期</label>${dateInput('date', today())}</div>
      ${isVehicle ? `<div class="form-row"><label>当前里程（公里）</label><input class="input" name="mileage" type="number" value="${esc(s.current_mileage ?? '')}"></div>` : ''}
      <div class="form-row"><label>费用（元）</label><input class="input" name="cost" type="number" step="0.01"></div>
      <div class="form-row"><label>商家</label><input class="input" name="vendor"></div>
    </div>
    <div class="form-row"><label>备注</label><textarea class="input" name="note" rows="2"></textarea></div>
    <div class="fam-hint">保存后会自动生成一条服务记录，并按周期顺延下次日期/里程。</div>`,
    onMount: bindDates,
    footer: submitFooter('完成并顺延', async (close) => {
      const el = document.querySelector('.modal-body');
      await api(`/api/home/maintenance/${id}/complete`, {
        method: 'POST',
        body: {
          date: val(el, 'date'), mileage: isVehicle ? (val(el, 'mileage') || null) : null,
          cost_cents: yuanToCents(val(el, 'cost')), vendor: val(el, 'vendor'), note: val(el, 'note'),
        },
      });
      close();
      toast('已记录并顺延');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

async function supplyForm(s, presetPropertyId) {
  let props = [];
  try { props = await api('/api/home/properties'); } catch { props = []; }
  // 分类走字典 supply_category；强制取最新，保证「字典里刚加的分类」立刻能选
  try { await ensureDicts(true); } catch { /* 字典拉取失败就用兜底 */ }
  const cats = supplyCats();
  const curCat = (s && s.category) || cats[0] || '食品';
  const catList = cats.includes(curCat) ? cats : cats.concat([curCat]);
  // 只有一处房屋时默认挂到它；多处房屋默认"不指定"，只进全部汇总
  const pid = s?.property_id || presetPropertyId || (props.length === 1 ? props[0].id : null);

  const catSelectHtml = () => `<select class="input" name="category" id="supCat">${catList.map((x) => `<option value="${esc(x)}"${x === curCat ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
    <button type="button" class="btn btn-sm" id="addSupCat" style="flex:none">＋ 新分类</button>`;

  openModal({
    title: s ? '编辑用品' : '新增用品',
    width: '560px',
    body: `<div class="form-grid">
      <div class="form-row"><label>名称<span class="req">*</span></label><input class="input" name="name" value="${esc(s?.name || '')}"></div>
      <div class="form-row"><label>分类</label>
        <div id="catBox" style="display:flex;gap:8px;align-items:center;width:100%">${catSelectHtml()}</div>
      </div>
      <div class="form-row"><label>数量</label><input class="input" name="quantity" value="${esc(s?.quantity || '')}" placeholder="如 2" inputmode="decimal"></div>
      <div class="form-row"><label>单位</label><input class="input" name="unit" value="${esc(s?.unit || '')}" list="supUnits" placeholder="选或直接填，如 瓶"></div>
      <div class="form-row"><label>到期日期</label>${dateInput('expire_date', s?.expire_date)}</div>
      <div class="form-row"><label>存放位置</label><input class="input" name="location" value="${esc(s?.location || '')}" placeholder="如 厨房吊柜"></div>
      <div class="form-row"><label>所属房屋</label><select class="input" name="property_id">
        <option value="">不指定（只进全部汇总）</option>
        ${props.map((p) => `<option value="${p.id}"${Number(pid) === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select></div>
    </div>
    <datalist id="supUnits">${SUP_UNITS.map((u) => `<option value="${u}">`).join('')}</datalist>
    <div class="fam-hint" style="margin-top:10px">到期日期留空 = 不设保质期，不参与临期提醒；卡片上的 ± 只改数量，单位不动。</div>
    <div class="form-row"><label>备注</label><textarea class="input" name="notes" rows="2">${esc(s?.notes || '')}</textarea></div>`,
    onMount: (el) => {
      bindDates(el);
      const box = el.querySelector('#catBox');
      // 点「＋ 新分类」直接把下拉框换成填写框，不出现两个分类输入
      const bindCatBox = () => {
        const addBtn = box.querySelector('#addSupCat');
        if (!addBtn) return;
        addBtn.addEventListener('click', () => {
          box.innerHTML = `<input class="input" id="newCatName" maxlength="20" placeholder="输入新分类，如 饮料" style="flex:1">
            <button type="button" class="btn btn-sm" id="cancelCat" style="flex:none">取消</button>`;
          const inp = box.querySelector('#newCatName');
          inp.focus();
          box.querySelector('#cancelCat').addEventListener('click', () => {
            box.innerHTML = catSelectHtml();
            bindCatBox();
          });
        });
      };
      bindCatBox();
    },
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const propId = val(el, 'property_id');
      // 新分类框有内容就当作本条分类，同时写入字典方便下次选择
      const newCatEl = el.querySelector('#newCatName');
      const newCat = newCatEl ? newCatEl.value.trim() : '';
      let category = val(el, 'category');
      if (newCat) {
        category = newCat;
        try {
          await api('/api/settings/dict', { method: 'POST', body: { category: 'supply_category', value: newCat } });
          await ensureDicts(true);
        } catch { /* 已存在或写失败：仍用这条新分类保存，不阻塞 */ }
      }
      const body = {
        name: val(el, 'name'), category, quantity: val(el, 'quantity'), unit: val(el, 'unit'),
        expire_date: val(el, 'expire_date'), location: val(el, 'location'),
        property_id: propId ? Number(propId) : null, notes: val(el, 'notes'),
      };
      if (!body.name) return toast('名称不能为空');
      if (body.quantity && !/^\d+(\.\d+)?$/.test(body.quantity)) return toast('数量请填数字，单位单独填');
      if (body.expire_date && !/^\d{4}-\d{2}-\d{2}$/.test(body.expire_date)) return toast('到期日期格式不正确');
      if (s) await api(`/api/home/supplies/${s.id}`, { method: 'PUT', body });
      else await api('/api/home/supplies', { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

function providerForm(p) {
  openModal({
    title: p ? '编辑家政服务' : '新增家政服务',
    width: '560px',
    body: `<div class="form-grid">
      <div class="form-row"><label>名称<span class="req">*</span></label><input class="input" name="name" value="${esc(p?.name || '')}"></div>
      <div class="form-row"><label>专长</label><input class="input" name="specialty" value="${esc(p?.specialty || '')}" placeholder="如 空调维修 / 儿科"></div>
      <div class="form-row"><label>单位/诊所</label><input class="input" name="practice" value="${esc(p?.practice || '')}"></div>
      <div class="form-row"><label>电话</label><input class="input" name="phone" value="${esc(p?.phone || '')}"></div>
      <div class="form-row"><label>邮箱</label><input class="input" name="email" value="${esc(p?.email || '')}"></div>
      <div class="form-row"><label>地址</label><input class="input" name="address" value="${esc(p?.address || '')}"></div>
    </div>
    <div class="form-row"><label>备注</label><textarea class="input" name="notes" rows="2">${esc(p?.notes || '')}</textarea></div>`,
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const body = {
        name: val(el, 'name'), specialty: val(el, 'specialty'), practice: val(el, 'practice'),
        phone: val(el, 'phone'), email: val(el, 'email'), address: val(el, 'address'), notes: val(el, 'notes'),
      };
      if (!body.name) return toast('名称不能为空');
      if (p) await api(`/api/home/providers/${p.id}`, { method: 'PUT', body });
      else await api('/api/home/providers', { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

// ---------- 删除 / 上传 ----------

async function delAsset(route, id, label) {
  if (!id) return;
  if (!(await confirmDialog({ title: '确认删除？', message: '删除后该' + label + '下的记录、保修、保养、票据也会一起删除，且不可恢复。', okText: '删除' }))) return;
  await api(`/api/home/${route}/${id}`, { method: 'DELETE' });
  toast('已删除');
  location.hash = `#/family/${route}`;
  await window.__zj.reloadAndRefresh();
}

async function delRoom(id) {
  if (!(await confirmDialog({ title: '确认删除？', message: '房间里的墙漆信息会一起删除，设备会变成未分配房间。', okText: '删除' }))) return;
  await api(`/api/home/rooms/${id}`, { method: 'DELETE' });
  toast('已删除');
  await window.__zj.reloadAndRefresh();
}

async function delRow(kind, id, label) {
  if (!(await confirmDialog({ title: '确认删除？', message: '删除该' + label + '后不可恢复。', okText: '删除' }))) return;
  const map = { records: 'records', warranties: 'warranties', maintenance: 'maintenance', supplies: 'supplies', providers: 'providers' };
  await api(`/api/home/${map[kind]}/${id}`, { method: 'DELETE' });
  toast('已删除');
  await window.__zj.reloadAndRefresh();
}

async function delAttachment(id) {
  if (!(await confirmDialog({ title: '确认删除？', message: '文件会一并删除，不可恢复。', okText: '删除' }))) return;
  await api(`/api/home/attachments/${id}`, { method: 'DELETE' });
  toast('已删除');
  await window.__zj.reloadAndRefresh();
}

function uploadAttachment(assetType, assetId, category) {
  if (!assetType || !assetId) return toast('缺少归属资产');
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.xls,.xlsx,.txt';
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('asset_type', assetType);
    fd.append('asset_id', String(assetId));
    fd.append('category', category || '票据');
    fd.append('file', file);
    try {
      await api(`/api/home/attachments?asset_type=${encodeURIComponent(assetType)}&asset_id=${assetId}`, { method: 'POST', formData: fd });
      toast('已上传');
      await window.__zj.reloadAndRefresh();
    } catch (e) {
      toast('上传失败：' + e.message);
    }
  });
  input.click();
}
