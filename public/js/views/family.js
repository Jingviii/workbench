'use strict';

// 家庭模块入口：路由加载 / 渲染 / 事件分发
// 页面拆分：shared（状态与工具）/ dashboard（总览）/ records（记录与提醒）/ forms（表单操作）
import { api } from '../api.js';
import { esc } from '../util/dom.js';
import { icon } from '../icons.js';
import { ensureDicts } from '../dicts.js';
import { toast } from '../components/toast.js';
import { today, diffDays } from '../util/date.js';
import {
  S, TYPES, PROPERTY_TYPES, EQ_CATS, REC_CATS, SUP_UNITS, TITLE_PH,
  money, yuanToCents, centsToYuan, relDate, mileageText, opts, dateInput, bindDates, val,
  pageHead, homeTabs, providersBtn, empty, findInDetail, findAsset, hintBox, supplyCats, equipmentCats, eqCatLabel,
} from './family/shared.js';
import { dashboardHtml } from './family/dashboard.js';
import {
  recordsTableHtml, warrantyTableHtml, maintenanceBlockHtml, recordsPageHtml, summaryBar,
} from './family/records.js';
import {
  propertyForm, roomForm, vehicleForm, equipmentForm, recordForm, warrantyForm,
  maintenanceForm, completeForm, supplyForm, providerForm, delAsset, delRoom, delRow,
  delAttachment, uploadAttachment,
} from './family/forms.js';

// ---------- 数据加载 ----------

export async function load(params = {}) {
  const rawTab = params.tab || 'dashboard';
  let tab = rawTab;
  let view = null;
  let filter = ['all', 'expiring', 'expired'].includes(params.filter) ? params.filter : 'all';
  // 兼容旧地址：#/family/expiry 并入用品；#/family/maintenance|warranties 并入记录与提醒
  if (rawTab === 'expiry') { tab = 'supplies'; filter = 'all'; }
  else if (rawTab === 'maintenance') { tab = 'records'; view = 'maintenance'; }
  else if (rawTab === 'warranties') { tab = 'records'; view = 'warranties'; }
  else if (rawTab === 'records') { view = ['maintenance', 'warranties', 'records'].includes(params.view) ? params.view : 'records'; }
  const id = Number(params.id) || null;
  S.tab = tab;
  S.id = id;
  S.sub = params.sub || 'overview';
  S.filter = filter;
  S.supCat = params.cat ? String(params.cat) : '';
  S.eqCat = params.cat ? String(params.cat) : '';
  S.rtab = view;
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
    else {
      try { await ensureDicts(); } catch { /* 字典拉不到用兜底类别 */ }
      S.data.list = await api('/api/home/equipment');
    }
  } else if (tab === 'records') {
    S.rtab = view || 'records';
    const at = String(params.type || 'ALL').toUpperCase();
    S.data.type = ['PROPERTY', 'VEHICLE', 'EQUIPMENT'].includes(at) ? at : 'ALL';
    if (S.rtab === 'maintenance') {
      S.data.rows = await api('/api/home/maintenance');
    } else if (S.rtab === 'warranties') {
      S.data.rows = await api('/api/home/warranties');
    } else {
      S.data.rows = await api('/api/home/records');
    }
  } else if (tab === 'spend') {
    S.data.spend = await api(`/api/home/spend${params.year ? '?year=' + encodeURIComponent(params.year) : ''}`);
  } else if (tab === 'supplies') {
    try { await ensureDicts(); } catch { /* 字典拉不到就用兜底分类 */ }
    S.data.rows = await api('/api/home/supplies');
  } else if (tab === 'providers') {
    S.data.rows = await api('/api/home/providers');
  }
}

// ---------- 渲染 ----------

export function render(viewEl, params) {
  // S.tab / S.rtab / S.filter 已在 load() 里归一化（含旧地址别名），这里不覆盖
  S.id = Number((params || {}).id) || null;
  S.sub = (params || {}).sub || 'overview';

  let html = '';
  if (S.tab === 'dashboard') html = dashboardHtml();
  else if (S.tab === 'properties') html = S.id ? propertyDetailHtml() : propertyListHtml();
  else if (S.tab === 'vehicles') html = S.id ? vehicleDetailHtml() : vehicleListHtml();
  else if (S.tab === 'equipment') html = S.id ? equipmentDetailHtml() : equipmentListHtml();
  else if (S.tab === 'records') html = recordsPageHtml();
  else if (S.tab === 'spend') html = spendHtml();
  else if (S.tab === 'supplies') html = suppliesHtml();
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
  if (!state.route || state.route.name !== 'family') return;
  if (!e.target) return;
  if (e.target.id === 'spendYear') {
    location.hash = `#/family/spend?year=${encodeURIComponent(e.target.value)}`;
  } else if (e.target.id === 'mtType') {
    const v = e.target.value;
    const rtab = ['maintenance', 'warranties', 'records'].includes(S.rtab) ? S.rtab : 'records';
    const parts = [];
    if (rtab !== 'records') parts.push('view=' + rtab);
    if (v !== 'ALL') parts.push('type=' + encodeURIComponent(v));
    location.hash = '#/family/records' + (parts.length ? '?' + parts.join('&') : '');
  }
}

async function onClick(e) {
  if (!state.route || state.route.name !== 'family') return;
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
      case 'del-provider': await delRow('providers', id, '服务商'); break;
      case 'upload': await uploadAttachment(btn.dataset.assetType, Number(btn.dataset.assetId), btn.dataset.category); break;
      case 'del-attachment': await delAttachment(id); break;
      default: break;
    }
  } catch (err) {
    toast(err.message || '操作失败');
  }
}


/** 全部用品卡片上的快捷加减：只调数量接口，成功后原地刷新 */
async function quickQty(id, delta) {
  const r = await api(`/api/home/supplies/${id}/quantity`, { method: 'PATCH', body: { delta } });
  toast(`数量已改为 ${r.quantity}`);
  await window.__zj.reloadAndRefresh();
}

/** 详情里的资产可能是数组（房屋详情带设备列表），也可能是单个对象（设备详情） */

// ---------- 仪表盘 ----------

// ---------- 房屋 ----------

function propertyListHtml() {
  const rows = S.data.list || [];
  const toneOf = (type) => ({ HOUSE: 'orange', CONDO: 'blue', TOWNHOUSE: 'green', LOT: 'teal' }[type] || 'purple');
  const cards = rows.map((p) => {
    const typeLabel = PROPERTY_TYPES[p.type] || p.type || '房屋';
    const isRent = p.ownership === 'RENT';
    const areaText = p.area_sqm != null ? `${Number(p.area_sqm).toLocaleString('zh-CN', { maximumFractionDigits: 2 })} ㎡` : '—';
    const yearText = p.year_built ? `${p.year_built} 年` : '—';
    const leaseRange = [p.lease_start, p.lease_end].filter(Boolean).join(' ~ ') || '—';
    const hasLoan = !isRent && [p.loan_bank, p.loan_total_cents, p.loan_balance_cents, p.mortgage_monthly_cents, p.loan_rate, p.loan_end_date]
      .some((x) => x !== null && x !== undefined && x !== '');
    const loanRows = [];
    if (p.mortgage_monthly_cents != null) loanRows.push(`<div><span>月供</span><b>${money(p.mortgage_monthly_cents)}/月</b></div>`);
    if (p.loan_balance_cents != null) loanRows.push(`<div><span>贷款余额</span><b>${money(p.loan_balance_cents)}</b></div>`);
    if (p.loan_total_cents != null) loanRows.push(`<div><span>贷款总额</span><b>${money(p.loan_total_cents)}</b></div>`);
    if (p.loan_rate != null && p.loan_rate !== '') loanRows.push(`<div><span>年利率</span><b>${esc(p.loan_rate)}%</b></div>`);
    if (p.loan_end_date) loanRows.push(`<div><span>还款截止</span><b>${esc(p.loan_end_date)}</b></div>`);
    if (p.loan_bank) loanRows.push(`<div><span>贷款银行</span><b>${esc(p.loan_bank)}</b></div>`);
    const moneyHtml = isRent ? `
      <div class="asset-money is-rent">
        <div class="asset-money-main"><span>月租</span><b>${p.rent_cents != null ? `${money(p.rent_cents)}/月` : '—'}</b></div>
        <div class="asset-money-sub">
          <span>押金 ${p.deposit_cents != null ? money(p.deposit_cents) : '—'}</span>
          <span>租期 ${esc(leaseRange)}</span>
        </div>
        ${(p.landlord || p.landlord_phone) ? `<div class="asset-money-line">${icon('user', { size: 15 })} <b>${esc(p.landlord || '房东未填')}</b>${p.landlord_phone ? ` · ${esc(p.landlord_phone)}` : ''}</div>` : ''}
      </div>` : `
      <div class="asset-money">
        <div class="asset-money-main"><span>购入价</span><b>${p.purchase_price_cents != null ? money(p.purchase_price_cents) : '—'}</b></div>
        <div class="asset-money-sub"><span>购入日期 ${p.purchase_date || '—'}</span></div>
        ${hasLoan ? `<div class="asset-loan">
          <div class="asset-loan-title">贷款情况</div>
          <div class="asset-loan-grid">${loanRows.join('')}</div>
        </div>` : ''}
      </div>`;
    return `
    <a class="asset-card tone-${toneOf(p.type)}" href="#/family/properties/${p.id}">
      <div class="asset-head">
        <span class="asset-avatar" aria-hidden="true">${icon('home', { size: 26, stroke: 1.8 })}</span>
        <div class="asset-title">
          <div class="asset-name">${esc(p.name)}<span class="asset-badge">${esc(typeLabel)}</span>${isRent ? '<span class="asset-badge rent">租赁</span>' : ''}</div>
          <div class="asset-sub" title="${esc(p.address || '未填地址')}">${esc(p.address || '未填地址')}</div>
        </div>
        <span class="asset-arrow">${icon('chevR', { size: 18 })}</span>
      </div>
      <div class="asset-kv-grid">
        <div class="asset-kv"><span>建成年份</span><b>${esc(yearText)}</b></div>
        <div class="asset-kv"><span>面积</span><b>${esc(areaText)}</b></div>
        <div class="asset-kv"><span>房间 / 设备</span><b>${p.rooms_count || 0} 间 · ${p.equipment_count || 0} 台</b></div>
        <div class="asset-kv"><span>用品 / 服务记录</span><b>${p.supplies_count || 0} 件 · ${p.records_count || 0} 条</b></div>
      </div>
      ${moneyHtml}
      ${p.notes ? `<div class="asset-note">${icon('notes', { size: 15 })}<span>${esc(p.notes)}</span></div>` : ''}
      <div class="asset-foot">
        <span class="asset-foot-left">保养计划 ${p.maintenance_count || 0} 项</span>
        <span class="asset-foot-right">查看房屋档案 ${icon('chevR', { size: 14 })}</span>
      </div>
    </a>`;
  }).join('') || empty('还没有房屋，点右上角新增');
  return `${pageHead('home', '房屋', '房屋信息、房间、墙漆、设备归属与保养记录',
    providersBtn() + '<button class="btn btn-primary" data-act="add-property">' + icon('plus', { size: 16 }) + ' 新增房屋</button>')}
    ${homeTabs()}
    <div class="asset-grid">${cards}</div>`;
}

function detailHead(ic, title, desc, backHref, actions) {
  return `<div class="page-head fam-detail-head">
    <span class="page-ic">${icon(ic, { size: 22 })}</span>
    <div class="fam-detail-headmain">
      <div class="fam-detail-titleline">
        <div class="page-tit">${esc(title)}</div>
        <a class="fam-back-btn" href="${esc(backHref)}" title="返回列表">${icon('chevL', { size: 13, stroke: 2.2 })}<span>返回列表</span></a>
      </div>
      <div class="page-desc">${esc(desc)}</div>
    </div>
    <div class="btn-cluster" style="margin-left:auto">${actions}</div>
  </div>`;
}

function assetSubTabs(extra) {
  const items = [
    ['overview', '概览'], ...(extra || []), ['records', '服务记录'], ['warranties', '保修'],
    ['maintenance', '保养'], ['attachments', '票据'],
  ];
  const base = `#/family/${TYPES[S.data.detail.property ? 'PROPERTY' : S.data.detail.vehicle ? 'VEHICLE' : 'EQUIPMENT'].route}/${S.id}`;
  return `<div class="detail-tabs">${items.map(([k, t]) => `
    <a class="detail-tab${S.sub === k ? ' active' : ''}" href="${base}?sub=${k}">${esc(t)}</a>`).join('')}</div>`;
}

// 详情页页签说明：统一放进固定高度的方框，切换页签时内容不会上下弹跳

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
          <div class="fam-two fam-prop-overview">
          <div class="card"><div class="card-head"><h2>基本信息</h2></div><div class="card-body">
            <div class="fam-info">
              <div><span>类型</span><b>${esc(PROPERTY_TYPES[p.type] || p.type || '—')}</b></div>
              <div><span>居住方式</span><b>${p.ownership === 'RENT' ? '租赁' : '自有'}</b></div>
              <div><span>地址</span><b>${esc(p.address || '—')}</b></div>
              ${p.ownership === 'RENT' ? `
                <div><span>月租</span><b>${p.rent_cents != null ? money(p.rent_cents) : '—'}</b></div>
                <div><span>押金</span><b>${p.deposit_cents != null ? money(p.deposit_cents) : '—'}</b></div>
                <div><span>租期</span><b>${esc([p.lease_start, p.lease_end].filter(Boolean).join(' ~ ') || '—')}</b></div>
                <div><span>房东</span><b>${esc(p.landlord || '—')}</b></div>
                <div><span>房东电话</span><b>${esc(p.landlord_phone || '—')}</b></div>
              ` : `
                <div><span>购买日期</span><b>${esc(p.purchase_date || '—')}</b></div>
                <div><span>购买价格</span><b>${money(p.purchase_price_cents)}</b></div>
                ${p.loan_bank ? `<div><span>贷款银行</span><b>${esc(p.loan_bank)}</b></div>` : ''}
                ${p.loan_total_cents != null ? `<div><span>贷款总额</span><b>${money(p.loan_total_cents)}</b></div>` : ''}
                ${p.loan_balance_cents != null ? `<div><span>贷款余额</span><b>${money(p.loan_balance_cents)}</b></div>` : ''}
                ${p.mortgage_monthly_cents != null ? `<div><span>月供</span><b>${money(p.mortgage_monthly_cents)}</b></div>` : ''}
                ${p.loan_rate != null && p.loan_rate !== '' ? `<div><span>年利率</span><b>${esc(p.loan_rate)}%</b></div>` : ''}
                ${p.loan_end_date ? `<div><span>还款截止</span><b>${esc(p.loan_end_date)}</b></div>` : ''}
              `}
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

  return `${detailHead('home', p.name || '房屋详情', p.address || '房屋档案', '#/family/properties',
    `<button class="btn" data-act="edit-property" data-id="${p.id}">编辑</button>
     <button class="btn btn-danger" data-act="del-property" data-id="${p.id}">删除</button>`)}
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
    const modelText = [v.make, v.model].filter(Boolean).join(' ');
    const subParts = [modelText, v.color].filter(Boolean);
    const mile = v.current_mileage != null ? `${Number(v.current_mileage).toLocaleString('zh-CN')} 公里` : '—';
    const purchaseDate = v.purchase_date ? String(v.purchase_date).slice(0, 10) : '—';
    return `
    <a class="asset-card tone-blue" href="#/family/vehicles/${v.id}">
      <div class="asset-head">
        <span class="asset-avatar" aria-hidden="true">${icon('car', { size: 26, stroke: 1.8 })}</span>
        <div class="asset-title">
          <div class="asset-name">${esc(v.name)}${v.year ? `<span class="asset-badge">${esc(v.year)} 年款</span>` : ''}</div>
          <div class="asset-sub" title="${esc(subParts.join(' · ') || '未填品牌型号')}">${esc(subParts.join(' · ') || '未填品牌型号')}</div>
        </div>
        <span class="asset-arrow">${icon('chevR', { size: 18 })}</span>
      </div>
      <div class="asset-plate-row">
        <span class="asset-plate${v.plate ? '' : ' is-empty'}">${esc(v.plate || '未填车牌')}</span>
        ${v.vin ? `<span class="asset-vin" title="${esc(v.vin)}">VIN ${esc(v.vin)}</span>` : ''}
      </div>
      <div class="asset-kv-grid">
        <div class="asset-kv"><span>购入价</span><b>${v.purchase_price_cents != null ? money(v.purchase_price_cents) : '—'}</b></div>
        <div class="asset-kv"><span>购入日期</span><b>${esc(purchaseDate)}</b></div>
        <div class="asset-kv"><span>当前里程</span><b>${esc(mile)}</b></div>
        <div class="asset-kv"><span>车身颜色</span><b>${esc(v.color || '—')}</b></div>
      </div>
      ${v.notes ? `<div class="asset-note">${icon('notes', { size: 15 })}<span>${esc(v.notes)}</span></div>` : ''}
      <div class="asset-foot">
        <span class="asset-foot-left">保养 ${v.maintenance_count || 0} 项 · 保修 ${v.warranties_count || 0} 份 · 记录 ${v.records_count || 0} 条</span>
        <span class="asset-foot-right">查看车辆档案 ${icon('chevR', { size: 14 })}</span>
      </div>
    </a>`;
  }).join('') || empty('还没有车辆，点右上角新增');
  return `${pageHead('car', '车辆', '里程、保养、维修与保修记录',
    providersBtn() + '<button class="btn btn-primary" data-act="add-vehicle">' + icon('plus', { size: 16 }) + ' 新增车辆</button>')}
    ${homeTabs()}
    <div class="asset-grid">${cards}</div>`;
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

  return `${detailHead('car', v.name || '车辆详情', [v.make, v.model, v.year].filter(Boolean).join(' ') || '车辆档案', '#/family/vehicles',
    `<button class="btn" data-act="edit-vehicle" data-id="${v.id}">编辑</button>
     <button class="btn btn-danger" data-act="del-vehicle" data-id="${v.id}">删除</button>`)}
    ${assetSubTabs()}
    <div style="margin-top:14px">${body}</div>`;
}

// ---------- 设备 ----------

function equipmentListHtml() {
  const allRows = S.data.list || [];
  const cat = S.eqCat || '';
  const cats = [...new Set([...equipmentCats(), ...allRows.map((x) => eqCatLabel(x.category))])];
  const rows = cat ? allRows.filter((x) => eqCatLabel(x.category) === cat) : allRows;
  const toneOf = { 家电: 'orange', 暖通: 'blue', 水暖: 'teal', 电子: 'purple', 工具: 'green', 户外: 'green', 安防: 'red', 其他: 'purple' };
  const iconOf = { 家电: 'fridge', 暖通: 'ac', 水暖: 'droplet', 电子: 'phone', 工具: 'wrench', 户外: 'sun', 安防: 'shield', 其他: 'equipment' };
  const hrefFor = (c) => `#/family/equipment${c ? `?cat=${encodeURIComponent(c)}` : ''}`;
  const catBar = cats.length ? `<div class="fam-filter-bar sup-cat-bar">
      <a class="fam-filter sup-cat-all${!cat ? ' on' : ''}" href="${hrefFor('')}">全部类别<span class="fam-filter-n">${allRows.length}</span></a>
      ${cats.map((c) => {
        const n = allRows.filter((x) => eqCatLabel(x.category) === c).length;
        return `<a class="fam-filter sup-cat${cat === c ? ' on' : ''}" href="${hrefFor(c)}">${esc(c)}<span class="fam-filter-n">${n}</span></a>`;
      }).join('')}
    </div>` : '';
  const cards = rows.map((x) => {
    const catName = eqCatLabel(x.category);
    const tone = toneOf[catName] || 'purple';
    const icn = iconOf[catName] || 'custom';
    const makeModel = [x.manufacturer, x.model_number].filter(Boolean).join(' ');
    const loc = [...new Set([x.property_name, x.room_name, x.location].filter(Boolean))].join(' · ');
    return `
    <a class="ent-card eq-card tone-${tone}" href="#/family/equipment/${x.id}">
      <div class="ent-top">
        <span class="ent-ic" aria-hidden="true">${icon(icn, { size: 23, stroke: 1.8 })}</span>
        <div class="ent-head">
          <div class="ent-titleline">
            <div class="ent-name" title="${esc(x.name)}">${esc(x.name)}</div>
            <span class="ent-tag">${esc(catName)}</span>
          </div>
          <div class="ent-sub ent-sub-2" title="${esc(makeModel || '未填品牌型号')}">${esc(makeModel || '未填品牌型号')}</div>
        </div>
      </div>
      <div class="ent-strip">
        <span class="ent-strip-label">安装于</span>
        <span class="ent-strip-val${loc ? '' : ' is-empty'}" title="${esc(loc || '未绑定房屋')}">${esc(loc || '未绑定房屋')}</span>
      </div>
      <div class="ent-foot">
        <span class="ent-foot-ic" aria-hidden="true">${icon('money', { size: 15 })}</span>
        <span class="ent-foot-note">${x.purchase_date ? esc(x.purchase_date) + ' 购入' : '购入价'}</span>
        <span class="ent-price">${money(x.purchase_price_cents)}</span>
      </div>
    </a>`;
  }).join('') || empty(allRows.length ? '当前筛选下没有设备' : '还没有设备，点右上角新增');
  return `${pageHead('equipment', '设备', '所有房屋里的家电、暖通、工具等设备汇总，可按类别筛选',
    providersBtn() + '<button class="btn btn-primary" data-act="add-equipment">' + icon('plus', { size: 16 }) + ' 新增设备</button>')}
    ${homeTabs()}
    ${catBar}
    ${rows.length ? `<div class="fam-grid ent-grid">${cards}</div>` : cards}`;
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
              <div><span>类别</span><b>${esc(eqCatLabel(x.category))}</b></div>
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

  return `${detailHead('equipment', x.name || '设备详情', [x.manufacturer, x.model_number].filter(Boolean).join(' ') || '设备档案', '#/family/equipment',
    `<button class="btn" data-act="edit-equipment" data-id="${x.id}">编辑</button>
     <button class="btn btn-danger" data-act="del-equipment" data-id="${x.id}">删除</button>`)}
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
      <td><span class="badge gray">${esc(eqCatLabel(x.category))}</span></td>
      <td>${esc(x.room_name || x.location || '—')}</td>
      <td class="nw">${esc(x.purchase_date || '—')}</td>
      <td class="num">${money(x.purchase_price_cents)}</td>
      <td class="nw">
        <button class="icon-btn" data-act="edit-equipment" data-id="${x.id}" title="编辑">${icon('edit', { size: 15 })}</button>
        <button class="icon-btn icon-del" data-act="del-equipment" data-id="${x.id}" title="删除">${icon('trash', { size: 15 })}</button>
      </td>
    </tr>`).join('')}</tbody></table></div>`;
}

// ---------- 支出 ----------

function spendHtml() {
  const sp = S.data.spend || { groups: [], years: [], year: '' };
  const meta = { purchase: ['home', 'orange'], maintain: ['tools', 'blue'], medical: ['heart', 'green'], insurance: ['shield', 'purple'] };
  const yearOpts = (sp.years || []).map((y) => `<option value="${esc(y)}"${y === sp.year ? ' selected' : ''}>${esc(y)} 年</option>`).join('');
  const cards = (sp.groups || []).map((g) => {
    const [ic, tone] = meta[g.key] || ['money', 'blue'];
    const pct = sp.total_cents ? Math.round((g.total_cents / sp.total_cents) * 100) : 0;
    return `
    <div class="ent-card spend-card tone-${tone}">
      <div class="ent-top">
        <span class="ent-ic" aria-hidden="true">${icon(ic, { size: 21, stroke: 1.9 })}</span>
        <div class="ent-head">
          <div class="ent-titleline"><div class="ent-name">${esc(g.label)}</div></div>
          <div class="ent-sub">${g.items.length} 笔支出</div>
        </div>
      </div>
      <div class="spend-num">${money(g.total_cents)}</div>
      <div class="spend-meter"><span style="width:${pct}%"></span></div>
      <div class="ent-foot">
        <span class="ent-foot-note">占全年支出 ${pct}%</span>
      </div>
    </div>`;
  }).join('');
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
  const toneOf = (cat) => {
    const c = String(cat || '');
    if (/药|医|保健|维生素/.test(c)) return 'med';
    if (/食|饮|零食|茶|酒|奶/.test(c)) return 'food';
    if (/日用|清洁|洗护|纸|家居/.test(c)) return 'daily';
    return 'other';
  };
  const iconOf = { food: 'food', med: 'heart', daily: 'supplies', other: 'custom' };
  return rows.map((s) => {
    const tone = toneOf(s.category);
    const cat = s.category || '其他';
    const left = s.expire_date ? diffDays(today(), s.expire_date) : null;
    const expState = left == null ? 'none' : left < 0 ? 'expired' : left === 0 ? 'today' : left <= 30 ? 'soon' : 'ok';
    const expBadge = left == null
      ? '<span class="sup-pill none">不设保质期</span>'
      : left < 0 ? `<span class="sup-pill expired">已过期 ${-left} 天</span>`
      : left === 0 ? '<span class="sup-pill today">今天到期</span>'
      : left <= 30 ? `<span class="sup-pill soon">还剩 ${left} 天</span>`
      : `<span class="sup-pill ok">还剩 ${left} 天</span>`;
    const dateText = s.expire_date || '长期有效';
    const hasQty = /^\d+(\.\d+)?$/.test(String(s.quantity || '').trim());
    const rawQty = `${s.quantity || ''}${s.unit || ''}`.trim();
    const qtyRow = hasQty
      ? `<div class="sup-qty-row">
          <span class="sup-qty-cap">数量</span>
          <div class="sup-qty-ctl">
            <button class="icon-btn sup-step" data-act="qty-dec" data-id="${s.id}" title="数量减 1">${icon('minus', { size: 14, stroke: 2.2 })}</button>
            <span class="sup-qty-val">${esc(s.quantity)}<small>${esc(s.unit || '')}</small></span>
            <button class="icon-btn sup-step" data-act="qty-inc" data-id="${s.id}" title="数量加 1">${icon('plus', { size: 14, stroke: 2.2 })}</button>
          </div>
        </div>`
      : `<div class="sup-qty-row">
          <span class="sup-qty-cap">数量</span>
          <span class="sup-qty-val sup-qty-static">${esc(rawQty || '未填写')}</span>
        </div>`;
    const metaParts = [cat, s.location || '未填存放位置'];
    if (showProperty && s.property_name) metaParts.push(s.property_name);
    return `
    <div class="sup-card tone-${tone} is-${expState}" style="cursor:pointer" data-act="edit-supply" data-id="${s.id}">
      <div class="sup-top">
        <span class="sup-ic" aria-hidden="true">${icon(iconOf[tone], { size: 21, stroke: 1.9 })}</span>
        <div class="sup-head">
          <div class="sup-name" title="${esc(s.name)}">${esc(s.name)}</div>
          <div class="sup-meta" title="${esc(metaParts.join(' · '))}">${metaParts.map(esc).join(' · ')}</div>
        </div>
        <button class="icon-btn icon-del sup-del" data-act="del-supply" data-id="${s.id}" title="删除">${icon('trash', { size: 15 })}</button>
      </div>
      ${qtyRow}
      ${s.notes ? `<div class="sup-note" title="${esc(s.notes)}">${esc(s.notes)}</div>` : ''}
      <div class="sup-foot">
        <span class="sup-exp-ic" aria-hidden="true">${icon('clock', { size: 15 })}</span>
        <span class="sup-exp-date">${esc(dateText)}</span>
        ${expBadge}
      </div>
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
  const all = (S.data.rows || []).slice().sort((a, b) =>
    String(a.expire_date || '9999-12-31').localeCompare(String(b.expire_date || '9999-12-31')));
  const left = (x) => (x.expire_date ? diffDays(today(), x.expire_date) : null);
  const expired = all.filter((x) => left(x) !== null && left(x) < 0).length;
  const soon = all.filter((x) => { const n = left(x); return n !== null && n >= 0 && n <= 30; }).length;
  const filter = ['expiring', 'expired'].includes(S.filter) ? S.filter : 'all';
  const supCat = S.supCat || '';
  const cats = [...new Set([...supplyCats(), ...all.map((x) => x.category).filter(Boolean)])];
  const base = filter === 'expired' ? all.filter((x) => left(x) !== null && left(x) < 0)
    : filter === 'expiring' ? all.filter((x) => { const n = left(x); return n !== null && n >= 0 && n <= 30; })
    : all;
  const list = supCat ? base.filter((x) => (x.category || '其他') === supCat) : base;
  const hrefFor = (f, c) => {
    const qs = new URLSearchParams();
    if (f && f !== 'all') qs.set('filter', f);
    if (c) qs.set('cat', c);
    return '#/family/supplies' + (qs.toString() ? `?${qs.toString()}` : '');
  };
  const chip = (k, label, n) => {
    const tone = k === 'expiring' ? ' fam-filter-warn' : k === 'expired' ? ' fam-filter-danger' : '';
    return `<a class="fam-filter${tone}${filter === k ? ' on' : ''}" href="${hrefFor(k, supCat)}">${label}<span class="fam-filter-n">${n}</span></a>`;
  };
  const catBar = cats.length ? `<div class="fam-filter-bar sup-cat-bar">
      <a class="fam-filter sup-cat-all${!supCat ? ' on' : ''}" href="${hrefFor(filter, '')}">全部种类<span class="fam-filter-n">${base.length}</span></a>
      ${cats.map((c) => {
        const n = base.filter((x) => (x.category || '其他') === c).length;
        return `<a class="fam-filter sup-cat${supCat === c ? ' on' : ''}" href="${hrefFor(filter, c)}">${esc(c)}<span class="fam-filter-n">${n}</span></a>`;
      }).join('')}
    </div>` : '';
  return `${pageHead('supplies', '用品', '食品、药品、日用品汇总，可按分类和保质期筛选',
    providersBtn() + '<button class="btn btn-primary" data-act="add-supply">' + icon('plus', { size: 16 }) + ' 新增用品</button>')}
    ${homeTabs()}
    <div class="fam-filter-bar">
      ${chip('all', '全部', all.length)}${chip('expiring', '30 天内到期', soon)}${chip('expired', '已过期', expired)}
    </div>
    ${catBar}
    ${list.length ? `<div class="fam-grid sup-grid">${supplyCardsHtml(list)}</div>` : empty(all.length ? '当前筛选下没有用品' : '还没有用品，点右上角新增')}`;
}

// ---------- 家政服务 ----------

function providersHtml() {
  const rows = S.data.rows || [];
  const cards = rows.map((p) => `
    <div class="ent-card tone-purple" style="cursor:default">
      <div class="ent-top">
        <span class="ent-ic" aria-hidden="true">${icon('users', { size: 21, stroke: 1.9 })}</span>
        <div class="ent-head">
          <div class="ent-titleline"><div class="ent-name" title="${esc(p.name)}">${esc(p.name)}</div></div>
          <div class="ent-sub" title="${esc([p.specialty, p.practice].filter(Boolean).join(' · ') || '未填服务范围')}">${esc([p.specialty, p.practice].filter(Boolean).join(' · ') || '未填服务范围')}</div>
        </div>
        <span class="ent-actions">
          <button class="icon-btn" data-act="edit-provider" data-id="${p.id}" title="编辑">${icon('edit', { size: 15 })}</button>
          <button class="icon-btn icon-del" data-act="del-provider" data-id="${p.id}" title="删除">${icon('trash', { size: 15 })}</button>
        </span>
      </div>
      ${p.notes ? `<div class="ent-note" title="${esc(p.notes)}">${esc(p.notes)}</div>` : ''}
      <div class="ent-strip">
        <span class="ent-strip-label">电话</span>
        ${p.phone ? `<a class="ent-phone" href="tel:${esc(p.phone)}">${esc(p.phone)}</a>` : '<span class="ent-strip-val is-empty">未填电话</span>'}
      </div>
      <div class="ent-foot">
        <span class="ent-foot-ic" aria-hidden="true">${icon('pin', { size: 15 })}</span>
        <span class="ent-foot-addr" title="${esc(p.address || '未填地址')}">${esc(p.address || '未填地址')}</span>
      </div>
    </div>`).join('') || empty('还没有服务商，点右上角新增');
  return `${pageHead('users', '服务商', '维修、保洁、医疗等常用上门服务目录',
    '<a class="btn" href="#/family/properties">返回家居</a>' + '<button class="btn btn-primary" data-act="add-provider">' + icon('plus', { size: 16 }) + ' 新增服务商</button>')}
    <div class="fam-grid ent-grid">${cards}</div>`;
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

