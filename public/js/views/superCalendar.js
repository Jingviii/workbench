'use strict';

// 超级日历·生活事件（生日/纪念日/考试倒数等）
// 与工程数据完全独立，仅生活类别，首页总览可展示即将到来事件

import { api } from '../api.js';
import { state } from '../state.js';
import { esc, dash } from '../util/dom.js';
import { today as _today, md, weekday } from '../util/date.js';
import { toast, err } from '../components/toast.js';
import { toPicker } from '../components/datepicker.js';
import { confirmDialog } from '../components/modal.js';

const refresh = () => window.__zj && window.__zj.refreshAll();
const reload = async () => { await load(); refresh(); };

export async function load() {
  const r = await api('/api/life-events');
  state.lifeEvents = r.items;
  state.lifeToday = r.today;
  state.lifeCategories = r.categories || [];
}

// 分类颜色 → 徽章 class（purple/blue 等自定义色兜底到 gray）
const COLOR_BADGE = {
  red: 'badge red',
  orange: 'badge orange',
  green: 'badge green',
  purple: 'badge gray',
  blue: 'badge gray',
  gray: 'badge gray',
};

// 重复模式 → 中文标签 / 说明 / 弹窗选项
const REPEAT_LABEL = {
  none: '倒计时', daily: '每日', weekday: '工作日', weekend: '周末',
  weekly: '每周', monthly: '每月', yearly: '每年',
};
const REPEAT_TIP = {
  none: '一次性事件，倒计时到点即结束',
  daily: '每天都重复',
  weekday: '仅工作日（周一~周五）',
  weekend: '仅周末（周六~周日）',
  weekly: '按每周周期重复',
  monthly: '按每月周期重复',
  yearly: '每年同一天重复',
};
const REPEAT_OPTIONS = [
  ['none', '倒计时 · 一次性'],
  ['daily', '每日'],
  ['weekday', '工作日 · 周一至周五'],
  ['weekend', '周末 · 周六周日'],
  ['weekly', '每周'],
  ['monthly', '每月'],
  ['yearly', '每年'],
];
function repeatLabel(mode) { return REPEAT_LABEL[mode] || '重复提醒'; }

// 事件类型徽章：区分「倒计时」vs 各类「重复提醒」
function typeBadge(ev) {
  return `<span class="badge gray" title="${REPEAT_TIP[ev.repeat_mode] || ''}">${repeatLabel(ev.repeat_mode)}</span>`;
}

function daysLeftText(ev) {
  if (ev.days_left === null || ev.days_left === undefined) return '';
  if (ev.days_left === 0) return '今天';
  if (ev.days_left > 0) return `还有 ${ev.days_left} 天`;
  return `已过 ${-ev.days_left} 天`;
}

function daysLeftBadge(ev) {
  if (ev.days_left === null || ev.days_left === undefined) return '';
  let cls = 'badge gray';
  if (ev.days_left === 0) cls = 'badge red';
  else if (ev.days_left > 0 && ev.days_left <= 3) cls = 'badge orange';
  else if (ev.days_left > 3 && ev.days_left <= 7) cls = 'badge orange';
  else if (ev.days_left < 0) cls = 'badge gray';
  return `<span class="${cls}">${daysLeftText(ev)}</span>`;
}

function eventRow(ev) {
  const catBadge = `<span class="${COLOR_BADGE[ev.color || 'gray']}">${esc(ev.category)}</span>`;
  const noteHtml = ev.note ? `<div class="sub" style="color:var(--text-3);margin-top:3px">${esc(ev.note)}</div>` : '';
  const nextDateStr = ev.repeat_mode === 'none'
    ? `${ev.event_date} · ${weekday(ev.event_date)}`
    : `下次：${md(ev.next_date)} · ${weekday(ev.next_date)}`;
  return `<div class="life-event-row" data-id="${ev.id}" style="display:flex;align-items:center;gap:12px;padding:14px;border-bottom:1px solid var(--border-hair)">
    <div style="flex:1;min-width:0">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span style="font-weight:600;font-size:15px">${esc(ev.title)}</span>
        ${typeBadge(ev)}
        ${catBadge}
        ${daysLeftBadge(ev)}
      </div>
      <div class="sub" style="color:var(--text-2);margin-top:4px;font-size:12px">${esc(nextDateStr)}</div>
      ${noteHtml}
    </div>
    <button class="icon-btn" data-edit="${ev.id}" title="编辑"></button>
    <button class="icon-btn icon-del" data-del="${ev.id}" title="删除"></button>
  </div>`;
}

const SVG_EDIT = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z"/></svg>`;
const SVG_TRASH = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>`;
const SVG_PLUS = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 5v14M5 12h14"/></svg>`;

export function render(viewEl) {
  const items = state.lifeEvents || [];
  const todayStr = state.lifeToday || _today();

  // 两个方框：重复提醒 / 倒计时
  const repeatItems = items.filter((x) => x.repeat_mode && x.repeat_mode !== 'none');
  const countItems = items.filter((x) => !x.repeat_mode || x.repeat_mode === 'none');

  const box = (label, desc, list, btnId) => {
    const upcoming = list.filter((x) => x.days_left !== null && x.days_left >= 0);
    const past = list.filter((x) => x.days_left !== null && x.days_left < 0);
    const upHtml = upcoming.length
      ? upcoming.map(eventRow).join('')
      : `<div class="empty" style="padding:24px">暂无${label}事件</div>`;
    const pastHtml = past.length
      ? `<div style="font-size:12px;color:var(--text-3);margin:18px 0 6px;padding:0 14px">已过事件</div>${past.map(eventRow).join('')}`
      : '';
    return `
      <div class="card" style="margin:0">
        <div class="card-head">
          <h2>${label}</h2>
          <button class="btn btn-primary" id="${btnId}">${SVG_PLUS}<span>添加${label}</span></button>
        </div>
        <div style="color:var(--text-2);font-size:13px;margin-bottom:14px">${desc}</div>
        <div>${upHtml}${pastHtml}</div>
      </div>`;
  };

  viewEl.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>超级日历</h2></div>
      <div style="color:var(--text-2);font-size:13px">管理纪念日、倒数日等生活事件，自动算下一次并倒数提醒。</div>
    </div>
    <div class="sc-two">
      ${box('重复提醒', '每日 / 工作日 / 周末 / 每周 / 每月 / 每年，到点自动算下一次。', repeatItems, 'addRepeatBtn')}
      ${box('倒计时', '一次性事件，到点即结束，显示剩余天数。', countItems, 'addCountBtn')}
    </div>
    <div id="modalSlot"></div>
  `;

  // 图标填充
  viewEl.querySelectorAll('[data-edit]').forEach((b) => { b.innerHTML = SVG_EDIT; });
  viewEl.querySelectorAll('[data-del]').forEach((b) => { b.innerHTML = SVG_TRASH; });

  // 添加事件（分入口，预设类型）
  viewEl.querySelector('#addCountBtn').addEventListener('click', () => openModal(viewEl, null, 'none'));
  viewEl.querySelector('#addRepeatBtn').addEventListener('click', () => openModal(viewEl, null, 'yearly'));

  // 编辑
  viewEl.querySelectorAll('[data-edit]').forEach((b) => {
    b.addEventListener('click', () => {
      const id = Number(b.dataset.edit);
      const ev = items.find((x) => x.id === id);
      if (ev) openModal(viewEl, ev);
    });
  });

  // 删除
  viewEl.querySelectorAll('[data-del]').forEach((b) => {
    b.addEventListener('click', async () => {
      const id = Number(b.dataset.del);
      const ev = items.find((x) => x.id === id);
      if (!ev) return;
      if (!await confirmDialog({ message: `确定删除「${ev.title}」？` })) return;
      try {
        await api(`/api/life-events/${id}`, { method: 'DELETE' });
        toast('已删除');
        await reload();
      } catch (e) { err(e.message); }
    });
  });
}

function openModal(viewEl, ev = null, presetType = null) {
  const isEdit = !!ev;
  const slot = viewEl.querySelector('#modalSlot');
  const todayStr = state.lifeToday || _today();
  const cats = state.lifeCategories || [];
  const defaultMode = presetType || (ev ? ev.repeat_mode || 'none' : 'none');
  // 默认：不重复（倒计时）事件用今天；若已有事件沿用其值
  const data = ev || { title: '', event_date: todayStr, category: (cats[0] && cats[0].name) || '其他', repeat_mode: defaultMode, note: '' };
  const catOptions = cats.map((c) => `<option value="${esc(c.name)}" ${data.category === c.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  // 按入口收窄重复方式选项：倒计时只给一次性，重复提醒只给重复方式；编辑给全部以便切换
  let repeatOptions = REPEAT_OPTIONS;
  if (presetType === 'none') {
    repeatOptions = REPEAT_OPTIONS.filter(([v]) => v === 'none');
  } else if (presetType) {
    repeatOptions = REPEAT_OPTIONS.filter(([v]) => v !== 'none');
  }
  const repeatOptionsHtml = repeatOptions.map(([v, label]) =>
    `<option value="${v}" ${(ev ? ev.repeat_mode : defaultMode) === v ? 'selected' : ''}>${label}</option>`).join('');

  slot.innerHTML = `
    <div class="modal-mask" id="lifeModal" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px">
      <div class="card" style="width:100%;max-width:480px;margin:0;max-height:90vh;overflow-y:auto">
        <div class="card-head">
          <h2>${isEdit ? '编辑事件' : '添加事件'}</h2>
          <button class="icon-btn" id="modalClose" title="关闭"></button>
        </div>
        <div style="display:flex;flex-direction:column;gap:14px">
          <div>
            <label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">事件名称</label>
            <input id="fTitle" class="input" placeholder="如：妈妈的生日、结婚纪念日、一级建造师考试" maxlength="60" value="${esc(data.title)}">
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <div>
              <label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">重复方式</label>
              <select id="fRepeat" class="input">
                ${repeatOptionsHtml}
              </select>
            </div>
            <div>
              <label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">日期</label>
              <input id="fDate" type="text" class="input datepicker" readonly value="${esc(data.event_date)}">
            </div>
          </div>
          <div>
            <label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">分类</label>
            <select id="fCategory" class="input">
              ${catOptions}
              <option value="__new__">＋ 新建分类…</option>
            </select>
          </div>
          <div id="newCatWrap" class="hidden">
            <label style="display:block;font-size:12px;color:var(--text-2);margin:4px 0 5px;font-weight:600">新分类名称</label>
            <input id="fNewCat" class="input" placeholder="输入新的分类名，如：宝宝成长、出书日" maxlength="20">
          </div>
          <div>
            <label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">备注（可选）</label>
            <textarea id="fNote" class="input" placeholder="补充说明，如"妈妈的70大寿"" maxlength="200" style="min-height:60px">${esc(data.note || '')}</textarea>
          </div>
          <div id="modalError" style="color:var(--red);font-size:13px;min-height:18px"></div>
          <div style="display:flex;gap:8px;justify-content:flex-end">
            <button class="btn" id="modalCancel">取消</button>
            <button class="btn btn-primary" id="modalSave">${isEdit ? '保存' : '添加'}</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const SVG_CLOSE = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M6 6l12 12M18 6L6 18"/></svg>`;
  slot.querySelector('#modalClose').innerHTML = SVG_CLOSE;

  const closeModal = () => { slot.innerHTML = ''; };
  slot.querySelector('#modalClose').addEventListener('click', closeModal);
  slot.querySelector('#modalCancel').addEventListener('click', closeModal);
  // 点遮罩关闭：仅当"按下和松开都在遮罩（外部）"才关闭；在框内按下拖到框外不关
  let downInside = false;
  const lifeModal = slot.querySelector('#lifeModal');
  lifeModal.addEventListener('pointerdown', (e) => { downInside = e.target !== e.currentTarget; });
  lifeModal.addEventListener('click', (e) => {
    if (e.target.id === 'lifeModal' && !downInside) closeModal();
  });

  // 分类下拉：选「新建分类」时显示输入框
  const catSel = slot.querySelector('#fCategory');
  const newCatWrap = slot.querySelector('#newCatWrap');
  const toggleNewCat = () => newCatWrap.classList.toggle('hidden', catSel.value !== '__new__');
  if (catSel) { catSel.addEventListener('change', toggleNewCat); toggleNewCat(); }

  slot.querySelector('#modalSave').addEventListener('click', async () => {
    // 新分类：先登记到分类表
    let category = catSel.value;
    if (category === '__new__') {
      const name = slot.querySelector('#fNewCat').value.trim();
      if (!name) { slot.querySelector('#modalError').textContent = '请输入新分类名称'; return; }
      try {
        const c = await api('/api/life-categories', { method: 'POST', body: { name } });
        category = c.name;
      } catch (e) {
        // 409 已存在视为成功，直接沿用该名
        if (!/已存在/.test(e.message)) { slot.querySelector('#modalError').textContent = e.message; return; }
        category = name;
      }
    }
    const body = {
      title: slot.querySelector('#fTitle').value,
      event_date: slot.querySelector('#fDate').value,
      category,
      repeat_mode: slot.querySelector('#fRepeat').value,
      note: slot.querySelector('#fNote').value,
    };
    const errEl = slot.querySelector('#modalError');
    errEl.textContent = '';
    try {
      if (isEdit) {
        await api(`/api/life-events/${ev.id}`, { method: 'PATCH', body });
      } else {
        await api('/api/life-events', { method: 'POST', body });
      }
      toast(isEdit ? '已保存' : '已添加');
      closeModal();
      await reload();
    } catch (e) {
      errEl.textContent = e.message;
    }
  });

  toPicker(slot.querySelector('#fDate'));
  slot.querySelector('#fTitle').focus();
}
