'use strict';

// 字典读写：各处下拉框/筛选项统一从这里取，
// 保证「设置 → 字典设置」里新增的值立即出现在所有该出现的地方

import { api } from './api.js';
import { state } from './state.js';

let loaded = false;

/** 加载字典（带缓存；force=true 用于字典改动后强制刷新） */
export async function ensureDicts(force) {
  if (loaded && !force) return;
  try {
    state.dicts = (await api('/api/settings/dict')).dict || {};
    loaded = true;
  } catch { /* 字典加载失败不阻塞页面 */ }
}

/** 某类别的字典项数组 [{id, value, ...}] */
export function dict(cat) {
  return (state.dicts && state.dicts[cat]) || [];
}

/** 某类别的值数组 ['预算编制', ...] */
export function values(cat) {
  return dict(cat).map((x) => x.value);
}

/** 生成一个 select 的 option 串（含空选项） */
export function options(cat, selected, emptyLabel) {
  const empty = emptyLabel === undefined ? '' : `<option value="">${emptyLabel}</option>`;
  return empty + dict(cat).map((x) =>
    `<option value="${x.value}"${String(selected) === String(x.value) ? ' selected' : ''}>${x.value}</option>`
  ).join('');
}

/** 生成一个 select 元素（用于筛选栏等） */
export function select(cat, selected, emptyLabel, extraAttrs) {
  return `<select class="input" ${extraAttrs || ''}>${options(cat, selected, emptyLabel)}</select>`;
}
