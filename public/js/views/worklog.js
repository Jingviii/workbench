'use strict';

// 工作日志：按日期记录工作内容（一天一篇），支持搜索与按日期追溯
// 布局：统计卡 + 左侧按月份分组的日志索引 / 右侧当天日志编辑区
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { toast, err } from '../components/toast.js';
import { confirmDialog } from '../components/modal.js';
import { icon } from '../icons.js';
import { today, md, weekday, isValidDate } from '../util/date.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

let wlQuery = '';
let wlDate = null;          // 当前编辑的日期
let wlDraft = '';           // 当前编辑器内容
let wlDraftDate = null;     // wlDraft 对应的日期（切日期时重载）
let wlDirty = false;        // 是否有未保存修改
let restoreSearchFocus = false;
let searchTimer = null;

function entryOf(date) {
  return (state.worklogs || []).find((x) => x.log_date === date) || null;
}

function syncDraftFromItems() {
  const e = entryOf(wlDate);
  wlDraft = e ? e.content : '';
  wlDraftDate = wlDate;
  wlDirty = false;
}

export async function load(params) {
  const r = await api('/api/worklogs');
  state.worklogs = r.items || [];
  if (!wlDate) wlDate = today();
  if (params && params.date && isValidDate(params.date) && params.date !== wlDate) {
    // 从全局搜索 / 提醒等链接跳转到指定日期
    wlDate = params.date;
    wlDraftDate = null;
    wlDirty = false;
  }
  if (wlDraftDate !== wlDate) syncDraftFromItems();
  else if (!wlDirty) {
    const e = entryOf(wlDate);
    wlDraft = e ? e.content : '';
  }
}

function fullDate(s) {
  if (!s) return '';
  const [y, m, d] = String(s).split('-');
  return `${y}年${m}月${d}日`;
}

function excerptOf(content, q) {
  const clean = String(content || '').replace(/\s+/g, ' ').trim();
  const max = 150;
  if (!q) return clean.length > max ? clean.slice(0, max) + '…' : clean;
  const i = clean.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return clean.slice(0, max) + (clean.length > max ? '…' : '');
  const start = Math.max(0, i - 46);
  const end = Math.min(clean.length, i + q.length + 86);
  return (start > 0 ? '…' : '') + clean.slice(start, end) + (end < clean.length ? '…' : '');
}

/** 搜索词高亮（先转义再包 mark，避免注入） */
function markExcerpt(text, q) {
  if (!q) return esc(text);
  const lower = text.toLowerCase();
  const ql = q.toLowerCase();
  let out = '', last = 0, idx;
  while ((idx = lower.indexOf(ql, last)) >= 0) {
    out += esc(text.slice(last, idx)) + '<mark>' + esc(text.slice(idx, idx + q.length)) + '</mark>';
    last = idx + q.length;
    if (!ql) break;
  }
  return out + esc(text.slice(last));
}

function filteredItems() {
  const q = String(wlQuery || '').trim().toLowerCase();
  const items = (state.worklogs || []).slice().sort((a, b) => String(b.log_date).localeCompare(String(a.log_date)));
  if (!q) return items;
  return items.filter((x) => String(x.log_date).includes(q) || String(x.content || '').toLowerCase().includes(q));
}

function statCard({ tone, ic, label, value, sub }) {
  return `<div class="wl-stat tone-${tone}">
    <span class="wl-stat-ic">${icon(ic, { size: 19, stroke: 1.9 })}</span>
    <div class="wl-stat-main">
      <div class="wl-stat-label">${esc(label)}</div>
      <div class="wl-stat-num">${value}</div>
      <div class="wl-stat-sub">${esc(sub || '')}</div>
    </div>
  </div>`;
}

export function render(viewEl) {
  if (!wlDate) wlDate = today();
  if (wlDraftDate !== wlDate) syncDraftFromItems();
  const all = (state.worklogs || []).slice().sort((a, b) => String(b.log_date).localeCompare(String(a.log_date)));
  const items = filteredItems();
  const qRaw = String(wlQuery || '').trim();
  const cur = entryOf(wlDate);
  const t0 = today();
  const curMonth = t0.slice(0, 7);
  const thisMonth = all.filter((x) => String(x.log_date).startsWith(curMonth)).length;
  const latest = all[0] ? all[0].log_date : '—';

  // 按月份分组
  const groups = [];
  const gmap = new Map();
  items.forEach((it) => {
    const ym = String(it.log_date).slice(0, 7);
    if (!gmap.has(ym)) { gmap.set(ym, []); groups.push([ym, gmap.get(ym)]); }
    gmap.get(ym).push(it);
  });
  const listHtml = !items.length
    ? `<div class="empty">${qRaw ? `没有找到包含「${esc(qRaw)}」的日志` : '还没有工作日志，从右侧开始写第一篇'}</div>`
    : groups.map(([ym, rows]) => {
      const [y, m] = ym.split('-');
      return `<div class="wl-month">
        <div class="wl-month-head"><span>${y}年${m}月</span><span>${rows.length} 篇</span></div>
        ${rows.map((it) => {
          const dd = String(it.log_date).slice(8, 10);
          const on = it.log_date === wlDate;
          return `<button type="button" class="wl-item${on ? ' on' : ''}" data-wl-date="${esc(it.log_date)}">
            <span class="wl-item-date"><b>${dd}</b><span>${m}月</span></span>
            <span class="wl-item-main">
              <span class="wl-item-head"><span>${md(it.log_date)} · ${weekday(it.log_date)}</span>${it.log_date === t0 ? '<span class="badge green">今天</span>' : ''}</span>
              <span class="wl-item-ex">${markExcerpt(excerptOf(it.content, qRaw), qRaw)}</span>
            </span>
            <span class="wl-item-arrow">${icon('chevR', { size: 15, stroke: 1.9 })}</span>
          </button>`;
        }).join('')}
      </div>`;
    }).join('');

  const stats = `<div class="wl-stats">
    ${statCard({ tone: 'blue', ic: 'doc', label: '日志总数', value: `${all.length}<small> 篇</small>`, sub: '按日期记录' })}
    ${statCard({ tone: 'green', ic: 'calendarHeart', label: '本月记录', value: `${thisMonth}<small> 篇</small>`, sub: `${curMonth.replace('-', ' 年 ')} 月` })}
    ${statCard({ tone: 'orange', ic: 'clock', label: '最近记录', value: latest === '—' ? '—' : `<span class="wl-latest-date">${esc(latest)}</span>`, sub: latest === '—' ? '还没有日志' : weekday(latest) })}
  </div>`;

  const savedTime = cur && cur.updated_at ? new Date(cur.updated_at) : null;
  const savedText = savedTime && !Number.isNaN(savedTime.getTime())
    ? `已保存 ${String(savedTime.getHours()).padStart(2, '0')}:${String(savedTime.getMinutes()).padStart(2, '0')}`
    : '';

  const editor = `<div class="card wl-editor-card">
    <div class="wl-editor-head">
      <div>
        <h2>${cur ? '编辑日志' : '写日志'}</h2>
        <div class="wl-editor-hint">每天一篇 · 同一天再次保存会更新当天内容</div>
      </div>
      <label class="wl-date-pick" title="选择日期">
        ${icon('calendarHeart', { size: 16, stroke: 1.9 })}
        <input type="date" id="wlDate" class="input wl-date-input" value="${esc(wlDate)}">
      </label>
    </div>
    <div class="wl-date-line">
      <span class="wl-bigdate">${esc(fullDate(wlDate))}</span>
      <span class="wl-weekday">${weekday(wlDate)}</span>
      ${cur ? `<span class="badge green wl-saved-badge">${esc(savedText || '已保存')}</span>` : '<span class="badge">未记录</span>'}
      ${wlDate === t0 ? '<span class="badge blue">今天</span>' : ''}
    </div>
    <textarea id="wlContent" class="input wl-textarea" placeholder="记录今天做了什么、进展、待跟进…" spellcheck="false">${esc(wlDraft)}</textarea>
    <div class="wl-editor-foot">
      <span class="wl-dirty${wlDirty ? ' show' : ''}" id="wlDirty">有未保存修改</span>
      <span class="wl-save-tip">Ctrl + S 保存</span>
      <button class="btn btn-sm btn-danger" id="wlDel" ${cur ? '' : 'disabled'}>${icon('trash', { size: 14 })}<span>删除</span></button>
      <button class="btn btn-sm btn-primary" id="wlSave">${icon('check', { size: 14, stroke: 2.4 })}<span>保存日志</span></button>
    </div>
  </div>`;

  viewEl.innerHTML = `<div class="wk-view wl-view">
    <div class="wk-pagehead wl-pagehead">
      <div class="wk-ic">${icon('doc', { size: 22 })}</div>
      <div><div class="wk-tit">工作日志</div><div class="wk-desc">按日期记录工作内容 · 搜索追溯每一天</div></div>
      <div class="wk-ops"><button class="btn btn-sm" id="wlToday">${icon('calendarHeart', { size: 15 })}<span>回到今天</span></button></div>
    </div>
    ${stats}
    <div class="wl-layout">
      <div class="card wl-list-card">
        <div class="wl-list-head">
          <div class="wl-list-title">日志索引<span class="wl-list-count">${items.length} 篇</span></div>
          <div class="wl-search-wrap">${icon('search', { size: 16, stroke: 1.9 })}<input id="wlSearch" class="input wl-search" type="search" placeholder="搜索日期 / 内容" value="${esc(wlQuery)}" autocomplete="off"></div>
        </div>
        <div class="wl-list" id="wlList">${listHtml}</div>
      </div>
      ${editor}
    </div>
  </div>`;

  // ---------- 事件 ----------
  const ta = viewEl.querySelector('#wlContent');
  const dirtyEl = viewEl.querySelector('#wlDirty');
  const syncDirty = () => {
    const base = cur ? cur.content : '';
    wlDirty = ta.value !== base;
    if (dirtyEl) dirtyEl.classList.toggle('show', wlDirty);
  };
  if (ta) {
    ta.addEventListener('input', () => { wlDraft = ta.value; syncDirty(); });
    ta.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveDraft(); }
    });
  }

  async function trySelect(date) {
    if (!isValidDate(date) || date === wlDate) return;
    if (wlDirty) {
      const ok = await confirmDialog({
        title: '有未保存的修改',
        message: '切换日期会丢弃当前未保存的内容，确定继续吗？',
        danger: false,
        okText: '继续切换',
      });
      if (!ok) {
        const di = viewEl.querySelector('#wlDate');
        if (di) di.value = wlDate;
        return;
      }
    }
    wlDate = date;
    wlDraftDate = null;
    wlDirty = false;
    syncDraftFromItems();
    refresh();
  }

  async function saveDraft() {
    if (!wlDirty && cur) { toast('没有需要保存的修改'); return; }
    const content = String(wlDraft || '').trim();
    if (!content) { toast('请先写下今天的工作内容'); ta && ta.focus(); return; }
    try {
      await api('/api/worklogs', { method: 'POST', body: { log_date: wlDate, content } });
      wlDirty = false;
      await load();
      refresh();
      toast('工作日志已保存');
    } catch (e) { err(e.message); }
  }

  const saveBtn = viewEl.querySelector('#wlSave');
  if (saveBtn) saveBtn.addEventListener('click', saveDraft);

  const delBtn = viewEl.querySelector('#wlDel');
  if (delBtn) delBtn.addEventListener('click', async () => {
    if (!cur) return;
    const ok = await confirmDialog({
      title: '确认删除？',
      message: `确定删除 ${fullDate(wlDate)} 的工作日志吗？删除后无法恢复。`,
      danger: true,
      okText: '删除',
    });
    if (!ok) return;
    try {
      await api(`/api/worklogs/${cur.id}`, { method: 'DELETE' });
      wlDate = wlDate;
      wlDirty = false;
      wlDraftDate = null;
      await load();
      refresh();
      toast('已删除当天日志');
    } catch (e) { err(e.message); }
  });

  const dateInput = viewEl.querySelector('#wlDate');
  if (dateInput) dateInput.addEventListener('change', () => { trySelect(dateInput.value); });
  const todayBtn = viewEl.querySelector('#wlToday');
  if (todayBtn) todayBtn.addEventListener('click', () => { trySelect(today()); });
  viewEl.querySelectorAll('[data-wl-date]').forEach((btn) => btn.addEventListener('click', () => {
    trySelect(btn.dataset.wlDate);
  }));

  const searchEl = viewEl.querySelector('#wlSearch');
  if (searchEl) {
    searchEl.addEventListener('input', () => {
      wlQuery = searchEl.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { restoreSearchFocus = true; refresh(); }, 180);
    });
    searchEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        clearTimeout(searchTimer);
        wlQuery = searchEl.value;
        restoreSearchFocus = true;
        refresh();
      }
    });
  }

  if (restoreSearchFocus) {
    const se = viewEl.querySelector('#wlSearch');
    if (se) { se.focus(); const len = se.value.length; try { se.setSelectionRange(len, len); } catch { /* ignore */ } }
    restoreSearchFocus = false;
  }
}
