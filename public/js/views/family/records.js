'use strict';

// 家庭·记录与提醒：保养计划 / 保修 / 服务记录（含资产详情里的表格）
import { esc } from '../../util/dom.js';
import { icon } from '../../icons.js';
import { today, diffDays } from '../../util/date.js';
import {
  S, REC_CATS, pageHead, homeTabs, providersBtn, empty, hintBox,
  relDate, mileageText, money,
} from './shared.js';

function currentType() {
  return ['PROPERTY', 'VEHICLE', 'EQUIPMENT'].includes(S.data.type) ? S.data.type : 'ALL';
}

function typedRows() {
  const rows = S.data.rows || [];
  const type = currentType();
  return type === 'ALL' ? rows : rows.filter((r) => r.asset_type === type);
}

export function recordsTableHtml(rows, withAsset) {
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

export function recordsContentHtml() {
  const all = S.data.rows || [];
  const rows = typedRows();
  const total = rows.reduce((s, r) => s + (r.cost_cents || 0), 0);
  const body = rows.length ? recordsTableHtml(rows, true)
    : `<div class="empty">${all.length ? '当前资产类型下没有服务记录' : '暂无记录'}</div>`;
  return `<div class="card">
      <div class="card-head"><h2>服务记录（${rows.length}）</h2><span class="fam-total">合计 ${money(total)}</span></div>
      <div class="card-body">${body}</div>
    </div>`;
}

export function warrantyTableHtml(rows, withAsset) {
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
export function summaryBar(items) {
  return `<div class="card" style="margin-bottom:12px"><div class="card-body" style="display:flex;gap:32px">
    ${items.map(([label, value, color]) => `<div><b style="font-size:24px;${color ? 'color:' + color : ''}">${value}</b>
      <div class="fam-row-meta">${label}</div></div>`).join('')}
  </div></div>`;
}

export function warrantiesContentHtml() {
  const all = S.data.rows || [];
  const rows = typedRows();
  const expired = rows.filter((w) => w.expiration_date && diffDays(today(), w.expiration_date) < 0).length;
  const soon = rows.filter((w) => {
    const n = w.expiration_date ? diffDays(today(), w.expiration_date) : null;
    return n !== null && n >= 0 && n <= 90;
  }).length;
  const body = rows.length ? warrantyTableHtml(rows, true)
    : `<div class="empty">${all.length ? '当前资产类型下没有保修' : '暂无保修'}</div>`;
  return `${summaryBar([['全部保修', rows.length], ['已过期', expired, 'var(--red)'], ['90 天内到期', soon, 'var(--orange)']])}
    <div class="card"><div class="card-head"><h2>保修（${rows.length}）</h2></div>
      <div class="card-body">${body}</div></div>`;
}

export function maintenanceBlockHtml(rows, assetType, assetId) {
  const hint = assetType === 'VEHICLE'
    ? '车辆可按天数或里程提醒，记一次自动顺延下次日期/里程。'
    : `这里只显示${assetType === 'PROPERTY' ? '房屋本身' : '设备本身'}的保养（按天数周期），车辆保养请到车辆详情里。`;
  return `${hintBox(hint)}
    <div class="card">
    <div class="card-head"><h2>保养计划（${rows.length}）</h2>
      <button class="btn btn-sm btn-primary" data-act="add-maintenance" data-asset-type="${assetType}" data-asset-id="${assetId}">新增计划</button></div>
    <div class="card-body">${maintenanceTableHtml(rows, false)}</div></div>`;
}

export function maintenanceTableHtml(rows, withAsset) {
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

export function maintenanceList() {
  const rows = S.data.rows || [];
  const type = currentType();
  return { rows, type, list: type === 'ALL' ? rows : rows.filter((r) => r.asset_type === type) };
}

export function maintenanceContentHtml() {
  const { rows, list } = maintenanceList();
  const expired = list.filter((s) => s.is_active && s.next_due_date && diffDays(today(), s.next_due_date) < 0).length;
  const soon = list.filter((s) => {
    if (!s.is_active || !s.next_due_date) return false;
    const n = diffDays(today(), s.next_due_date);
    return n >= 0 && n <= 30;
  }).length;
  const body = list.length ? maintenanceTableHtml(list, true)
    : `<div class="empty">${rows.length ? '当前资产类型下没有保养计划' : '暂无保养计划'}</div>`;
  return `${summaryBar([['计划总数', list.length], ['已过期', expired, 'var(--red)'], ['30 天内到期', soon, 'var(--orange)']])}
    <div class="card"><div class="card-head"><h2>保养计划（${list.length}）</h2></div>
      <div class="card-body">${body}</div></div>`;
}

// 记录与提醒：保养计划 / 保修 / 服务记录 三合一页，不再和资产类型抢顶层页签
export function recordsPageHtml() {
  const rtab = ['maintenance', 'warranties', 'records'].includes(S.rtab) ? S.rtab : 'records';
  const rows = S.data.rows || [];
  const type = currentType();
  const count = (k) => (k === 'ALL' ? rows.length : rows.filter((r) => r.asset_type === k).length);
  const opt = (k, t) => `<option value="${k}"${type === k ? ' selected' : ''}>${t}（${count(k)}）</option>`;
  const filter = `<select class="input fam-head-select" id="mtType">${opt('ALL', '全部资产')}${opt('PROPERTY', '房屋')}${opt('VEHICLE', '车辆')}${opt('EQUIPMENT', '设备')}</select>`;
  const typeQS = type === 'ALL' ? '' : `&type=${type}`;
  const typeOnlyQS = type === 'ALL' ? '' : `?type=${type}`;
  const tabs = [['maintenance', '保养计划'], ['warranties', '保修'], ['records', '服务记录']]
    .map(([k, t]) => `<a class="fam-filter${rtab === k ? ' on' : ''}" href="#/family/records${k === 'records' ? typeOnlyQS : `?view=${k}${typeQS}`}">${t}</a>`).join('');
  let iconName = 'file'; let desc = '保养、维修、检查统一在这里查'; let actions = ''; let body = '';
  if (rtab === 'maintenance') {
    iconName = 'clock';
    desc = '车辆按里程，房屋和设备按天数；可按资产类型筛选';
    actions = `<button class="btn btn-primary" data-act="add-maintenance">${icon('plus', { size: 16 })} 新增计划</button>`;
    body = maintenanceContentHtml();
  } else if (rtab === 'warranties') {
    iconName = 'shield'; desc = '家电、车辆、房屋相关保修到期提醒';
    actions = `<button class="btn btn-primary" data-act="add-warranty">${icon('plus', { size: 16 })} 新增保修</button>`;
    body = warrantiesContentHtml();
  } else {
    actions = `<button class="btn btn-primary" data-act="add-record">${icon('plus', { size: 16 })} 新增记录</button>`;
    body = recordsContentHtml();
  }
  return `${pageHead(iconName, '记录与提醒', desc, providersBtn() + actions)}
    ${homeTabs()}
    <div class="fam-subbar">
      <div class="fam-filter-bar">${tabs}</div>
      <div class="fam-subbar-filter">${filter}</div>
    </div>
    <div class="fam-subtab-body">${body}</div>`;
}
