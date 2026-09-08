'use strict';

// 休闲娱乐（生活）——「出游计划」+「奖励计划」两个分区
//  出游计划：日期区间 / 同行人 / 交通 / 计划安排
//  奖励计划：目标类型(金额/天数/次数) + 目标值 + 当前进度，显示「已X，还差X」

import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { md, weekday } from '../util/date.js';
import { toast, err } from '../components/toast.js';
import { toPicker } from '../components/datepicker.js';
import { confirmDialog } from '../components/modal.js';

const refresh = () => window.__zj && window.__zj.refreshAll();
const reload = async () => { await load(); refresh(); };
const endedYears = {};   // 「已结束/已完成」各列表当前查看的年份 { trip: '2026', reward: '2025' }

export async function load() {
  const [t, r] = await Promise.all([
    api('/api/leisure/trips'),
    api('/api/leisure/rewards'),
  ]);
  state.leisureTrips = t.items;
  state.leisureToday = t.today;
  state.leisureRewards = r.items;
}

const SVG_EDIT = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z"/></svg>`;
const SVG_TRASH = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>`;
const SVG_PLUS = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 5v14M5 12h14"/></svg>`;
const SVG_CLOSE = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M6 6l12 12M18 6L6 18"/></svg>`;
const SVG_CHECK = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>`;
const SVG_CIRCLE = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/></svg>`;

function rangeText(tr, today) {
  const s = tr.plan_date, e = tr.end_date;
  if (!s) return `<span class="badge gray">待定日期</span>`;
  const d1 = md(s);
  const isMulti = e && e !== s;
  const label = isMulti ? `${d1} ~ ${md(e)}` : d1;
  let cls = 'blue';
  if (s <= today) cls = tr.status === 'pending' ? 'orange' : 'gray';
  const near = s > today ? (e ? weekday(s) : '') : '';
  return `<span class="badge ${cls}">${label}${near ? ' · 起' : ''}</span>`;
}

function tripRow(tr, today) {
  const statusBadge = tr.status === 'done' ? `<span class="badge gray">已出游</span>`
    : tr.status === 'canceled' ? `<span class="badge gray">已取消</span>` : '';
  const infos = [];
  if (tr.companions) infos.push(`<span>同行：${esc(tr.companions)}</span>`);
  if (tr.transport) infos.push(`<span>交通：${esc(tr.transport)}</span>`);
  const dim = tr.status !== 'pending' ? 'opacity:.55' : '';
  const plan_txt = tr.plan_txt ? `<div class="sub" style="color:var(--text-2);margin-top:6px;font-size:12.5px;white-space:pre-wrap">${esc(tr.plan_txt)}</div>` : '';
  return `<div class="life-event-row" style="display:flex;align-items:flex-start;gap:12px;padding:14px;border-bottom:1px solid var(--border-hair);${dim}">
    <div style="flex:1;min-width:0">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span style="font-weight:600">${esc(tr.title)}</span>${statusBadge}</div>
      <div style="margin:4px 0 0;display:flex;align-items:center;gap:6px;flex-wrap:wrap">${rangeText(tr, today)}</div>
      ${infos.length ? `<div style="margin-top:5px;display:flex;gap:12px;flex-wrap:wrap;font-size:12.5px;color:var(--text-3)">${infos.join('')}</div>` : ''}
      ${plan_txt}
    </div>
    ${tr.status === 'pending' ? `<button class="icon-btn" data-trip-done="${tr.id}" title="标记已出游" style="color:var(--green);flex:none"></button>` : ''}
    <button class="icon-btn" data-trip-edit="${tr.id}" title="编辑" style="flex:none"></button>
    <button class="icon-btn icon-del" data-trip-del="${tr.id}" title="删除" style="flex:none"></button>
  </div>`;
}

const UNIT = { money: '元', days: '天', count: '次' };
const VERB = { money: '已赚', days: '已坚持', count: '已完成' };
function fmtNum(n, type) { return type === 'money' ? (Math.round(n * 100) / 100) : String(Math.round(n)); }

function rewardRow(rw) {
  const dim = rw.status === 'done' ? 'opacity:.6' : '';
  const p = Math.max(0, +rw.progress || 0);
  const t = Math.max(1, +rw.target_value || 1);
  const left = Math.max(0, t - p);
  const pct = Math.min(100, Math.round((p / t) * 100));
  const unit = rw.unit || UNIT[rw.target_type] || '';
  const verb = VERB[rw.target_type] || '已完成';
  const progressText = `<b>${verb} ${fmtNum(p, rw.target_type)}${unit}</b>，还差 ${fmtNum(left, rw.target_type)}${unit}`;
  return `<div class="life-event-row reward-row" style="display:flex;align-items:center;gap:12px;padding:14px;border-bottom:1px solid var(--border-hair);${dim}">
    <button class="icon-btn" data-reward-done="${rw.id}" title="${rw.status === 'pending' ? '标记已达成' : '恢复进行中'}" style="color:${rw.status === 'done' ? 'var(--green)' : 'var(--text-3)'};flex:none"></button>
    <div style="flex:1;min-width:0">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span style="font-weight:600">${esc(rw.condition_txt)}</span>
        <span style="color:var(--text-3)">→</span>
        <span class="badge ${rw.status === 'done' ? 'gray' : 'orange'}">${esc(rw.reward)}</span>
      </div>
      <div class="r-progress" style="margin-top:8px">
        <div class="r-progress-bar"><i style="width:${pct}%"></i></div>
        <div style="margin-top:5px;font-size:12.5px;color:${rw.status === 'done' ? 'var(--green)' : 'var(--text-2)'}">${progressText}</div>
      </div>
      ${rw.note ? `<div class="sub" style="color:var(--text-3);margin-top:4px;font-size:12px">${esc(rw.note)}</div>` : ''}
    </div>
    ${rw.status === 'pending' ? `<button class="btn btn-sm" data-reward-plus="${rw.id}" style="flex:none">${rw.target_type === 'money' ? '记金额' : '＋1'}</button>` : ''}
    <button class="icon-btn" data-reward-edit="${rw.id}" title="编辑" style="flex:none"></button>
    <button class="icon-btn icon-del" data-reward-del="${rw.id}" title="删除" style="flex:none"></button>
  </div>`;
}

export function render(viewEl) {
  const trips = state.leisureTrips || [];
  const rewards = state.leisureRewards || [];
  const today = state.leisureToday || '';

  // 分离「进行中」与「已结束」：已完成/已取消出游、已达成奖励 收进独立「已结束」模块
  const activeTrips = trips.filter((t) => t.status === 'pending');
  const endedTrips = trips.filter((t) => t.status !== 'pending');
  const activeRewards = rewards.filter((r) => r.status === 'pending');
  const endedRewards = rewards.filter((r) => r.status === 'done');

  const activeTripsHtml = activeTrips.length
    ? activeTrips.map((t) => tripRow(t, today)).join('')
    : `<div class="empty" style="padding:20px">暂无待出游计划</div>`;
  const activeRewardsHtml = activeRewards.length
    ? activeRewards.map(rewardRow).join('')
    : `<div class="empty" style="padding:20px">暂无进行中的奖励</div>`;

  viewEl.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>休闲娱乐</h2></div>
      <div style="color:var(--text-2);font-size:13px">规划出游的日期、同行人和交通；设定奖励目标并记录进度。已完成的事项会自动收进下方「已结束 / 已完成」。</div>
    </div>
    <div class="grid grid-2" style="margin-top:16px">
      <div class="card" style="margin:0"><div class="card-head"><h2>出游计划</h2><button class="btn btn-primary" id="addTripBtn">${SVG_PLUS}<span>添加出游</span></button></div><div>${activeTripsHtml}</div></div>
      <div class="card" style="margin:0"><div class="card-head"><h2>奖励计划</h2><button class="btn btn-primary" id="addRewardBtn">${SVG_PLUS}<span>添加奖励</span></button></div><div>${activeRewardsHtml}</div></div>
    </div>
    <div class="grid grid-2" style="margin-top:16px;align-items:start">
      <div class="card" style="margin:0"><div class="card-head"><h2>出游 · 已结束（${endedTrips.length}）</h2></div><div id="endedTripsList"></div></div>
      <div class="card" style="margin:0"><div class="card-head"><h2>奖励 · 已完成（${endedRewards.length}）</h2></div><div id="endedRewardsList"></div></div>
    </div>
    <div id="modalSlot"></div>
  `;

  // 已结束 / 已完成：两个列表独立按年分组 + 年份 chip 切换（默认最近一年）
  renderEndedList(viewEl.querySelector('#endedTripsList'), endedTrips, (t) => (t.plan_date || t.created_at || ''), (t) => tripRow(t, today), 'trip');
  renderEndedList(viewEl.querySelector('#endedRewardsList'), endedRewards, (r) => (r.created_at || ''), rewardRow, 'reward');

  viewEl.querySelectorAll('[data-trip-done]').forEach((b) => { b.innerHTML = SVG_CHECK; });
  viewEl.querySelectorAll('[data-trip-edit]').forEach((b) => { b.innerHTML = SVG_EDIT; });
  viewEl.querySelectorAll('[data-trip-del]').forEach((b) => { b.innerHTML = SVG_TRASH; });
  viewEl.querySelectorAll('[data-reward-done]').forEach((b) => {
    const r = rewards.find((x) => x.id === Number(b.dataset.rewardDone));
    b.innerHTML = r && r.status === 'done' ? SVG_CHECK : SVG_CIRCLE;
  });
  viewEl.querySelectorAll('[data-reward-edit]').forEach((b) => { b.innerHTML = SVG_EDIT; });
  viewEl.querySelectorAll('[data-reward-del]').forEach((b) => { b.innerHTML = SVG_TRASH; });

  viewEl.querySelector('#addTripBtn').addEventListener('click', () => openTripModal(viewEl));
  viewEl.querySelector('#addRewardBtn').addEventListener('click', () => openRewardModal(viewEl));

  viewEl.querySelectorAll('[data-trip-done]').forEach((b) => {
    b.addEventListener('click', async () => {
      try { await api(`/api/leisure/trips/${b.dataset.tripDone}`, { method: 'PATCH', body: { status: 'done' } }); await reload(); }
      catch (e) { err(e.message); }
    });
  });
  viewEl.querySelectorAll('[data-trip-edit]').forEach((b) => {
    b.addEventListener('click', () => {
      const t = trips.find((x) => x.id === Number(b.dataset.tripEdit));
      if (t) openTripModal(viewEl, t);
    });
  });
  viewEl.querySelectorAll('[data-trip-del]').forEach((b) => {
    b.addEventListener('click', async () => {
      const t = trips.find((x) => x.id === Number(b.dataset.tripDel));
      if (!t) return;
      if (!await confirmDialog({ message: `确定删除出游计划「${t.title}」？` })) return;
      try { await api(`/api/leisure/trips/${t.id}`, { method: 'DELETE' }); toast('已删除'); await reload(); }
      catch (e) { err(e.message); }
    });
  });

  // 奖励：记录进度（days/count +1；money 弹窗输金额）
  viewEl.querySelectorAll('[data-reward-plus]').forEach((b) => {
    b.addEventListener('click', async () => {
      const id = Number(b.dataset.rewardPlus);
      const r = rewards.find((x) => x.id === id);
      if (!r) return;
      try {
        if (r.target_type === 'money') {
          const raw = window.prompt('本次赚了多少（元）？输入增加金额', '100');
          if (raw === null) return;
          const v = Number(raw);
          if (!Number.isFinite(v) || v <= 0) { err('请输入有效金额'); return; }
          await api(`/api/leisure/rewards/${id}/progress`, { method: 'PATCH', body: { amount: v } });
        } else {
          await api(`/api/leisure/rewards/${id}/progress`, { method: 'PATCH', body: { amount: 1 } });
        }
        toast('进度已更新'); await reload();
      } catch (e) { err(e.message); }
    });
  });
  viewEl.querySelectorAll('[data-reward-done]').forEach((b) => {
    b.addEventListener('click', async () => {
      const id = Number(b.dataset.rewardDone);
      const r = rewards.find((x) => x.id === id);
      if (!r) return;
      try {
        await api(`/api/leisure/rewards/${id}`, { method: 'PATCH', body: { status: r.status === 'done' ? 'pending' : 'done' } });
        await reload();
      } catch (e) { err(e.message); }
    });
  });
  viewEl.querySelectorAll('[data-reward-edit]').forEach((b) => {
    b.addEventListener('click', () => {
      const r = rewards.find((x) => x.id === Number(b.dataset.rewardEdit));
      if (r) openRewardModal(viewEl, r);
    });
  });
  viewEl.querySelectorAll('[data-reward-del]').forEach((b) => {
    b.addEventListener('click', async () => {
      const r = rewards.find((x) => x.id === Number(b.dataset.rewardDel));
      if (!r) return;
      if (!await confirmDialog({ message: `确定删除奖励「${r.reward}」？` })) return;
      try { await api(`/api/leisure/rewards/${r.id}`, { method: 'DELETE' }); toast('已删除'); await reload(); }
      catch (e) { err(e.message); }
    });
  });
}

// 「已结束 / 已完成」列表：按年分组 + 年份 chip 切换（默认最近一年），切年份走整页刷新以重新绑定图标/事件
function renderEndedList(el, items, keyOf, rowFn, storeKey) {
  const list = items.filter((x) => keyOf(x));
  if (!list.length) { el.innerHTML = `<div class="empty" style="padding:16px">暂无</div>`; return; }
  const byYear = {};
  list.forEach((x) => { const y = keyOf(x).slice(0, 4) || '?'; (byYear[y] = byYear[y] || []).push(x); });
  const years = Object.keys(byYear).sort((a, b) => +b - +a);
  let active = endedYears[storeKey] && byYear[endedYears[storeKey]] ? endedYears[storeKey] : years[0];
  endedYears[storeKey] = active;
  const render = () => {
    const recs = byYear[active] || [];
    const byM = {};
    recs.forEach((x) => { const m = keyOf(x).slice(0, 7) || '?'; (byM[m] = byM[m] || []).push(x); });
    const months = Object.keys(byM).sort((a, b) => b.localeCompare(a));
    el.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">
        ${years.map((y) => `<button type="button" class="yr-chip ${y === active ? 'on' : ''}" data-yr="${y}">${y} 年</button>`).join('')}
      </div>
      ${months.map((m) => `<div class="hist-month"><div class="hm-title">${m}</div>${byM[m].map(rowFn).join('')}</div>`).join('')}`;
    el.querySelectorAll('[data-yr]').forEach((chip) => chip.addEventListener('click', () => {
      endedYears[storeKey] = chip.dataset.yr;
      refresh();
    }));
  };
  render();
}

function openTripModal(viewEl, tr = null) {
  const slot = viewEl.querySelector('#modalSlot');
  const data = tr || { title: '', plan_date: '', end_date: '', companions: '', transport: '', plan_txt: '', note: '' };
  slot.innerHTML = `
    <div class="modal-mask" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px">
      <div class="card" style="width:100%;max-width:460px;margin:0;max-height:92vh;overflow-y:auto">
        <div class="card-head"><h2>${tr ? '编辑出游计划' : '添加出游计划'}</h2><button class="icon-btn" id="mClose"></button></div>
        <div style="display:flex;flex-direction:column;gap:12px">
          <div><label class="lb">出游名称</label><input id="fTitle" class="input" placeholder="如：国庆云南行、周末露营" maxlength="40" value="${esc(data.title)}"></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <div><label class="lb">开始日期</label><input id="fStart" type="text" class="input datepicker" readonly value="${esc(data.plan_date || '')}"></div>
            <div><label class="lb">结束日期（可选）</label><input id="fEnd" type="text" class="input datepicker" readonly value="${esc(data.end_date || '')}"></div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <div><label class="lb">同行人</label><input id="fCompanions" class="input" placeholder="如：小明、小红" maxlength="100" value="${esc(data.companions || '')}"></div>
            <div><label class="lb">交通工具</label><input id="fTransport" class="input" placeholder="如：自驾/高铁" maxlength="40" value="${esc(data.transport || '')}"></div>
          </div>
          <div><label class="lb">计划安排（行程）</label><textarea id="fPlan" class="input" style="min-height:80px" maxlength="500" placeholder="如：D1 到达入住 · D2 景点A → 景点B">${esc(data.plan_txt || '')}</textarea></div>
          <div><label class="lb">备注（可选）</label><textarea id="fNote" class="input" style="min-height:48px" maxlength="200">${esc(data.note || '')}</textarea></div>
          <div id="mErr" style="color:var(--red);font-size:13px;min-height:16px"></div>
          <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn" id="mCancel">取消</button><button class="btn btn-primary" id="mSave">${tr ? '保存' : '添加'}</button></div>
        </div>
      </div>
    </div>`;
  const close = () => { slot.innerHTML = ''; };
  slot.querySelector('#mClose').innerHTML = SVG_CLOSE;
  slot.querySelector('#mClose').addEventListener('click', close);
  slot.querySelector('#mCancel').addEventListener('click', close);
  toPicker(slot.querySelector('#fStart'));
  toPicker(slot.querySelector('#fEnd'));
  slot.querySelector('#mSave').addEventListener('click', async () => {
    const body = {
      title: slot.querySelector('#fTitle').value,
      plan_date: slot.querySelector('#fStart').value,
      end_date: slot.querySelector('#fEnd').value,
      companions: slot.querySelector('#fCompanions').value,
      transport: slot.querySelector('#fTransport').value,
      plan_txt: slot.querySelector('#fPlan').value,
      note: slot.querySelector('#fNote').value,
    };
    const errEl = slot.querySelector('#mErr'); errEl.textContent = '';
    try {
      if (tr) await api(`/api/leisure/trips/${tr.id}`, { method: 'PATCH', body });
      else await api('/api/leisure/trips', { method: 'POST', body });
      toast(tr ? '已保存' : '已添加'); close(); await reload();
    } catch (e) { errEl.textContent = e.message; }
  });
  slot.querySelector('#fTitle').focus();
}

function openRewardModal(viewEl, rw = null) {
  const slot = viewEl.querySelector('#modalSlot');
  const data = rw || { condition_txt: '', reward: '', target_type: 'days', target_value: '', progress: '', note: '', unit: '' };
  const preset = (!data.target_type || ['money', 'days', 'count'].includes(data.target_type)) ? (data.target_type || 'days') : '__custom';
  const typeOpts = [['money', '金额'], ['days', '天数'], ['count', '次数']]
    .map(([v, l]) => `<option value="${v}" ${preset === v ? 'selected' : ''}>${l}</option>`).join('')
    + `<option value="__custom" ${preset === '__custom' ? 'selected' : ''}>自定义…</option>`;
  const customName = preset === '__custom' ? data.target_type : '';
  slot.innerHTML = `
    <div class="modal-mask" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px">
      <div class="card" style="width:100%;max-width:460px;margin:0">
        <div class="card-head"><h2>${rw ? '编辑奖励计划' : '添加奖励计划'}</h2><button class="icon-btn" id="mClose"></button></div>
        <div style="display:flex;flex-direction:column;gap:12px">
          <div><label class="lb">奖励内容</label><input id="fReward" class="input" placeholder="如：买那款游戏 / 吃一顿大餐" maxlength="80" value="${esc(data.reward)}"></div>
          <div><label class="lb">达成条件（说明文字）</label><input id="fCond" class="input" placeholder="如：赚够 2000 块给自己买新游戏 / 坚持运动打卡" maxlength="80" value="${esc(data.condition_txt)}"></div>
          <div><label class="lb">进度类型</label><select id="fType" class="input">${typeOpts}</select>
            <div id="customWrap" class="${preset === '__custom' ? '' : 'hidden'}" style="margin-top:6px"><input id="fTypeName" class="input" maxlength="20" placeholder="自定义类型名，如：公里、打卡、课时" value="${esc(customName)}"></div></div>
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px">
            <div><label class="lb">目标值</label><input id="fTarget" class="input" type="number" min="0" step="any" value="${data.target_value == null ? '' : data.target_value}"></div>
            <div><label class="lb">当前进度</label><input id="fProgress" class="input" type="number" min="0" step="any" value="${data.progress == null ? '' : data.progress}"></div>
            <div><label class="lb">单位</label><input id="fUnit" class="input" maxlength="10" placeholder="元/天/次" value="${esc(data.unit || '')}"></div>
          </div>
          <div style="font-size:12px;color:var(--text-3)">金额用「记金额」累加；选择「自定义」需填写类型名和单位，进度按 ＋1 记录。</div>
          <div><label class="lb">备注（可选）</label><textarea id="fNote" class="input" style="min-height:48px" maxlength="200">${esc(data.note || '')}</textarea></div>
          <div id="mErr" style="color:var(--red);font-size:13px;min-height:16px"></div>
          <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn" id="mCancel">取消</button><button class="btn btn-primary" id="mSave">${rw ? '保存' : '添加'}</button></div>
        </div>
      </div>
    </div>`;
  const close = () => { slot.innerHTML = ''; };
  slot.querySelector('#mClose').innerHTML = SVG_CLOSE;
  slot.querySelector('#mClose').addEventListener('click', close);
  slot.querySelector('#mCancel').addEventListener('click', close);
  slot.querySelector('#fType').addEventListener('change', () => {
    const cw = slot.querySelector('#customWrap');
    if (cw) cw.classList.toggle('hidden', slot.querySelector('#fType').value !== '__custom');
  });
  slot.querySelector('#mSave').addEventListener('click', async () => {
    let target_type = slot.querySelector('#fType').value;
    if (target_type === '__custom') target_type = (slot.querySelector('#fTypeName').value || '').trim();
    const body = {
      reward: slot.querySelector('#fReward').value,
      condition_txt: slot.querySelector('#fCond').value,
      target_type,
      unit: (slot.querySelector('#fUnit').value || '').trim(),
      target_value: slot.querySelector('#fTarget').value,
      progress: slot.querySelector('#fProgress').value || 0,
      note: slot.querySelector('#fNote').value,
    };
    const errEl = slot.querySelector('#mErr'); errEl.textContent = '';
    try {
      if (rw) await api(`/api/leisure/rewards/${rw.id}`, { method: 'PATCH', body });
      else await api('/api/leisure/rewards', { method: 'POST', body });
      toast(rw ? '已保存' : '已添加'); close(); await reload();
    } catch (e) { errEl.textContent = e.message; }
  });
  slot.querySelector('#fReward').focus();
}