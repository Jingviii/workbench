'use strict';

// 家庭模块共享：常量、状态、通用小工具（页面 / 总览 / 记录与提醒 / 表单共用）
import { esc } from '../../util/dom.js';
import { icon } from '../../icons.js';
import { toPicker } from '../../components/datepicker.js';
import { values } from '../../dicts.js';
import { today, diffDays } from '../../util/date.js';

export const TYPES = {
  PROPERTY: { label: '房屋', route: 'properties', icon: 'home' },
  VEHICLE: { label: '车辆', route: 'vehicles', icon: 'car' },
  EQUIPMENT: { label: '设备', route: 'equipment', icon: 'equipment' },
};
export const PROPERTY_TYPES = { HOUSE: '住宅', CONDO: '公寓', TOWNHOUSE: '联排', LOT: '地块', OTHER: '其他' };
export const EQ_CATS = { APPLIANCE: '家电', HVAC: '暖通', WATER: '水暖', ELECTRONICS: '电子', TOOL: '工具', OUTDOOR: '户外', SECURITY: '安防', OTHER: '其他' };
export const REC_CATS = { ROUTINE: '保养', REPAIR: '维修', UPGRADE: '升级', INSPECTION: '检查', PARTS: '配件', OTHER: '其他' };
export const SUP_CATS = ['食品', '药品', '日用品', '其他'];   // 字典为空时的兜底
export const supplyCats = () => values('supply_category').length ? values('supply_category') : SUP_CATS;
export const eqCatLabel = (c) => (c && EQ_CATS[c]) ? EQ_CATS[c] : (c || '其他');
export const equipmentCats = () => values('equipment_category').length ? values('equipment_category') : Object.values(EQ_CATS);
// 常用单位：datalist 里可点选，也能直接手填
export const SUP_UNITS = ['瓶', '盒', '袋', '包', '个', '卷', '罐', '桶', '箱', '提', '条', '块', '片', '支', '双', '公斤', '斤', '升', '毫升'];
// 「项目」输入示例按资产类型给，别拿车辆保养的词套房屋
export const TITLE_PH = {
  PROPERTY: '如 空调清洗 / 管道疏通',
  VEHICLE: '如 更换机油 / 轮胎换位',
  EQUIPMENT: '如 滤芯更换 / 深度清洁',
};

export const S = { tab: 'dashboard', id: null, sub: 'overview', data: {} };

// ---------- 小工具 ----------

export const money = (cents) => (cents == null || cents === ''
  ? '—'
  : '¥' + (Number(cents) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

export function yuanToCents(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}
export const centsToYuan = (c) => (c == null ? '' : String(Number(c) / 100));

export function relDate(date) {
  if (!date) return '<span class="fam-dim">未设置</span>';
  const n = diffDays(today(), date);
  if (n < 0) return `<span class="badge red">超期 ${-n} 天</span>`;
  if (n === 0) return '<span class="badge orange">今天</span>';
  if (n <= 30) return `<span class="badge orange">还剩 ${n} 天</span>`;
  return `<span class="fam-dim">还剩 ${n} 天</span>`;
}

export function mileageText(n) {
  return n == null ? '—' : Number(n).toLocaleString('zh-CN') + ' 公里';
}

export function opts(map, cur) {
  return Object.entries(map).map(([k, v]) => `<option value="${esc(k)}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
}

export function dateInput(name, value = '', ph = '') {
  return `<input class="input" name="${name}" data-date value="${esc(value || '')}" placeholder="${esc(ph || '选择日期')}">`;
}

export function bindDates(root) {
  root.querySelectorAll('[data-date]').forEach((el) => toPicker(el));
}

export function val(root, name) {
  const el = root.querySelector(`[name="${name}"]`);
  return el ? String(el.value || '').trim() : '';
}

export function pageHead(ic, title, desc, actions = '') {
  return `<div class="page-head">
    <span class="page-ic">${icon(ic, { size: 22 })}</span>
    <div style="min-width:0">
      <div class="page-tit">${esc(title)}</div>
      <div class="page-desc">${esc(desc)}</div>
    </div>
    <div class="btn-cluster" style="margin-left:auto">${actions}</div>
  </div>`;
}

export function homeTabs() {
  const tabs = [
    ['properties', '房屋'], ['vehicles', '车辆'], ['equipment', '设备'],
    ['supplies', '用品'], ['records', '记录与提醒'],
  ].map(([k, t]) => `<a class="wk-tab${S.tab === k ? ' on' : ''}" href="#/family/${k}">${t}</a>`).join('');
  return `<div class="wk-tabs">${tabs}</div>`;
}

export const providersBtn = () => '<a class="btn btn-sm" href="#/family/providers">服务商</a>';

export function empty(text) {
  return `<div class="empty">${esc(text)}</div>`;
}



export function findInDetail(key, id) {
  return (S.data.detail && (S.data.detail[key] || []).find((r) => r.id === id)) || null;
}

export function findAsset(key, id) {
  const v = S.data.detail && S.data.detail[key];
  if (Array.isArray(v)) return v.find((x) => x.id === id) || null;
  return v && v.id === id ? v : null;
}

export function hintBox(text) {
  return `<div class="card" style="margin-bottom:12px"><div class="card-body" style="min-height:40px;display:flex;align-items:center"><div class="fam-row-meta">${esc(text)}</div></div></div>`;
}
