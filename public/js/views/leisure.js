'use strict';

// 休闲娱乐：出游计划 + 奖励计划 + 档案室（生活模块重设计）
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { statCard } from '../components/statCard.js';
import { md } from '../util/date.js';
import { toast, err } from '../components/toast.js';
import { toPicker } from '../components/datepicker.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { icon } from '../icons.js';

const refresh = () => window.__zj && window.__zj.refreshAll();
const reload = async () => { await load(); refresh(); };

let leisYear = '';
let leisType = 'all';
let leisOpen = false;

const RW_COLORS = ['#D6336C', '#6B8E23', '#3B6EF5', '#D97706', '#8B5CF6', '#0E8A8A', '#C92A2A'];

export async function load() {
  const [t, r] = await Promise.all([api('/api/leisure/trips'), api('/api/leisure/rewards')]);
  state.leisureTrips = t.items;
  state.leisureRewards = r.items;
  if (!leisYear) {
    const yrs = new Set();
    (t.items || []).forEach((x) => { if (x.plan_date) yrs.add(x.plan_date.slice(0, 4)); });
    (r.items || []).forEach((x) => { if (x.status === 'done') { const y = String(x.completed_at || x.created_at || '').slice(0, 4); if (y) yrs.add(y); } });
    leisYear = [...yrs].sort((a, b) => b.localeCompare(a))[0] || String(new Date().getFullYear());
  }
}

// 页面样式已抽到 public/css/pages.css（第 4 批），不再由 JS 注入 <style>
// 好处：样式可被浏览器正常缓存、抽离时序不再影响优先级、也不会跨页互相覆盖。

function tripRow(tr) {
  const range = tr.plan_date ? (tr.end_date && tr.end_date !== tr.plan_date ? `${md(tr.plan_date)} ~ ${md(tr.end_date)}` : md(tr.plan_date)) : '待定日期';
  return `<div class="lif-row">
    <div class="lif-cat-bar" style="background:var(--blue)"></div>
    <div class="lif-r-main">
      <div class="lif-r-title">${esc(tr.title)}<span class="badge blue">${tr.status === 'pending' ? '待出发' : tr.status === 'done' ? '已出游' : '已取消'}</span></div>
      <div class="lif-r-meta"><span class="lif-trip-date-line">${icon('cal', { size: 13, stroke: 1.8 })}${range}</span>${tr.companions ? `<span class="lif-trip-tag">${icon('users', { size: 11, stroke: 1.8 })}${esc(tr.companions)}</span>` : ''}${tr.transport ? `<span class="lif-trip-tag">${icon('car', { size: 15, stroke: 1.8 })}${esc(tr.transport)}</span>` : ''}</div>
      ${tr.plan_txt ? `<div class="lif-trip-plan">${esc(tr.plan_txt)}</div>` : ''}
    </div>
    ${tr.status === 'pending' ? `<button class="btn btn-sm btn-ok flex-none" data-trip-done="${tr.id}">${icon('check', { size: 14, stroke: 2.4 })}已出游</button>` : ''}
    <div class="lif-r-ops"><button class="icon-btn" data-edit-trip="${tr.id}" title="编辑">${icon('edit', { size: 16 })}</button><button class="icon-btn icon-del" data-del-trip="${tr.id}" title="删除">${icon('trash', { size: 16 })}</button></div>
  </div>`;
}

function rewardRow(rw) {
  const pct = Math.min(100, Math.round((rw.progress / rw.target_value) * 100));
  const left = Math.max(0, rw.target_value - rw.progress);
  const verb = rw.target_type === 'money' ? '已赚' : rw.target_type === 'days' ? '已坚持' : '已完成';
  const color = RW_COLORS[rw.id % RW_COLORS.length];
  return `<div class="lif-row">
    <div class="lif-cat-bar" style="background:${color}"></div>
    <div class="lif-r-main">
      <div class="lif-r-title"><span style="font-weight:700">${esc(rw.condition_txt)}</span><span style="color:var(--text-3);font-weight:600">→</span><span class="badge">${esc(rw.reward)}</span></div>
      <div class="lif-reward-prog">
        <div class="lif-reward-bar"><i style="width:${pct}%;background:${color}"></i></div>
        <div class="lif-reward-txt"><span>${verb} <b>${rw.progress}${rw.unit}</b>，还差 ${left}${rw.unit}</span><span class="pct" style="color:${color}">${pct}%</span></div>
      </div>
    </div>
    <button class="btn btn-sm flex-none" data-reward-plus="${rw.id}">${rw.target_type === 'money' ? '记金额' : '＋1'}</button>
    <div class="lif-r-ops"><button class="icon-btn" data-edit-reward="${rw.id}" title="编辑">${icon('edit', { size: 16 })}</button><button class="icon-btn icon-del" data-del-reward="${rw.id}" title="删除">${icon('trash', { size: 16 })}</button></div>
  </div>`;
}

export function render(viewEl) {
  const trips = state.leisureTrips || [];
  const rewards = state.leisureRewards || [];
  const now = new Date();
  const curYear = String(now.getFullYear());

  const pendTrips = trips.filter((t) => t.status === 'pending').sort((a, b) => (a.plan_date || '9999') < (b.plan_date || '9999') ? -1 : 1);
  const nextTrip = pendTrips[0];
  const activeRewards = rewards.filter((r) => r.status === 'pending');
  const bestReward = activeRewards.length ? Math.max(...activeRewards.map((r) => Math.round(r.progress / r.target_value * 100))) : 0;
  const doneTripsY = trips.filter((t) => t.status === 'done' && (t.plan_date || '').slice(0, 4) === curYear).length;
  const doneRewardsY = rewards.filter((r) => r.status === 'done' && String(r.completed_at || r.created_at || curYear).slice(0, 4) === curYear).length;

  // 归档数据
  const archTrips = trips.filter((t) => t.status !== 'pending');
  const archRewards = rewards.filter((r) => r.status === 'done');
  const allArch = [
    ...archTrips.map((t) => ({ kind: 'trip', id: t.id, title: t.title, plan_date: t.plan_date, end_date: t.end_date, companions: t.companions, transport: t.transport, status: t.status, year: (t.plan_date || '').slice(0, 4) || curYear })),
    ...archRewards.map((r) => ({ kind: 'reward', id: r.id, condition_txt: r.condition_txt, reward: r.reward, completed_at: r.completed_at, year: String(r.completed_at || r.created_at || curYear).slice(0, 4) || curYear })),
  ];
  const years = [...new Set(allArch.map((x) => x.year))].sort((a, b) => b.localeCompare(a));
  if (!years.includes(leisYear)) leisYear = years[0] || curYear;
  const yearItems = allArch.filter((x) => x.year === leisYear && (leisType === 'all' || x.kind === leisType));
  const show = yearItems.slice(0, leisOpen ? 99 : 4);
  const rest = yearItems.length - show.length;

  viewEl.innerHTML = `
    <div class="lif-page-head">
      <div class="lif-page-ic">${icon('star', { size: 22 })}</div>
      <div><div class="lif-page-tit">休闲娱乐</div><div class="lif-page-desc">出游规划 · 奖励目标，完成后自动进入档案室归档</div></div>
      <div class="lif-page-actions"><button class="btn btn-sm" data-add-trip>${icon('plus', { size: 15, stroke: 2 })}添加出游</button><button class="btn btn-primary btn-sm" data-add-reward>${icon('plus', { size: 15, stroke: 2 })}添加奖励</button></div>
    </div>
    <div class="lif-stat-row">
      ${statCard(icon('car', { size: 15, stroke: 1.8 }), '#3B6EF5', pendTrips.length, '', '待出游', nextTrip ? `最近：${nextTrip.title} ${nextTrip.plan_date ? md(nextTrip.plan_date) : '待定'}` : '暂无待出发')}
      ${statCard(icon('medal', { size: 15, stroke: 1.8 }), '#D6336C', activeRewards.length, '', '进行中奖励', `最高进度 ${bestReward}%`)}
      ${statCard(icon('check', { size: 14, stroke: 2.4 }), '#6B8E23', doneTripsY, '', '今年已出游', `${curYear} 累计 ${doneTripsY} 次`)}
      ${statCard(icon('star', { size: 22 }), '#D97706', doneRewardsY, '', '今年已达成', '已入档案室')}
    </div>
    <div class="lif-leis-layout">
      <div class="card">
        <div class="card-head"><h3>出游计划</h3><div style="margin-left:auto"><button class="btn btn-sm" data-add-trip>${icon('plus', { size: 15, stroke: 2 })}添加</button></div></div>
        <div class="card-body">${pendTrips.length ? pendTrips.map(tripRow).join('') : '<div class="lif-empty"><b>暂无待出游计划</b>点击「添加出游」安排下一次出行</div>'}</div>
      </div>
      <div class="card">
        <div class="card-head"><h3>奖励计划</h3><div style="margin-left:auto"><button class="btn btn-sm" data-add-reward>${icon('plus', { size: 15, stroke: 2 })}添加</button></div></div>
        <div class="card-body">${activeRewards.length ? activeRewards.map(rewardRow).join('') : '<div class="lif-empty"><b>暂无进行中的奖励</b>设置一个目标奖励自己吧</div>'}</div>
      </div>
    </div>
    <div class="card" style="overflow:hidden">
      <div class="lif-archive-head">
        <span class="lif-archive-tag" style="padding:6px 10px">${icon('archive', { size: 15, stroke: 1.8 })}</span>
        <div><h3>档案室 · 已结束 / 已完成</h3><span class="lif-ah-sub">出游与奖励统一归档，按年查看</span></div>
      </div>
      <div class="lif-archive-toolbar">
        <div class="lif-yr-tabs">${years.length ? years.map((yr) => `<button class="lif-yr-tab ${leisYear === yr ? 'on' : ''}" data-yr="${yr}">${yr}<span class="lif-cnt">${allArch.filter((x) => x.year === yr).length}</span></button>`).join('') : '<span style="font-size:13.5px;color:var(--text-3)">暂无归档</span>'}</div>
        <div style="flex:1"></div>
        <div class="lif-filter-row">
          <button class="lif-filter-chip ${leisType === 'all' ? 'on' : ''}" data-ltype="all">全部</button>
          <button class="lif-filter-chip ${leisType === 'trip' ? 'on' : ''}" data-ltype="trip">仅出游</button>
          <button class="lif-filter-chip ${leisType === 'reward' ? 'on' : ''}" data-ltype="reward">仅奖励</button>
        </div>
      </div>
      <div class="lif-archive-body">
        <div style="font-size:13px;color:var(--text-3);font-weight:700;margin:10px 10px 2px;display:flex;align-items:center;gap:6px">${leisYear} 年共 ${yearItems.length} 条${leisType !== 'all' ? '（' + (leisType === 'trip' ? '仅出游' : '仅奖励') + '）' : ''}</div>
        ${show.map((it) => archiveRow(it)).join('') || '<div class="lif-empty" style="margin:8px 10px"><b>该年份暂无归档数据</b></div>'}
        ${rest > 0 ? `<div style="padding:8px 12px"><button class="lif-fold-btn" data-fold>${leisOpen ? '收起' : '展开全部'}</button><span style="font-size:13px;color:var(--text-3);margin-left:8px">还有 ${rest} 条</span></div>` : ''}
      </div>
    </div>
  `;
  bind(viewEl);
}

function archiveRow(it) {
  if (it.kind === 'trip') {
    const range = it.plan_date ? (it.end_date && it.end_date !== it.plan_date ? `${md(it.plan_date)} ~ ${md(it.end_date)}` : md(it.plan_date)) : '待定日期';
    return `<div class="lif-row lif-archive-row" data-view-trip-row="${it.id}" style="cursor:pointer" title="点击查看详情">
      <div class="lif-cat-bar" style="background:var(--blue)"></div>
      <div class="lif-r-main">
        <div class="lif-r-title" style="font-size:14.5px">${esc(it.title)}<span class="badge gray">${it.status === 'done' ? '已出游' : '已取消'}</span></div>
        <div class="lif-r-meta">${range}${[it.companions, it.transport].filter(Boolean).join(' · ') ? ' · ' + [it.companions, it.transport].filter(Boolean).join(' · ') : ''}</div>
      </div>
      <div class="lif-r-ops">
        <button class="icon-btn" data-view-trip="${it.id}" title="查看详情">${icon('eye', { size: 16, stroke: 1.8 })}</button>
        ${it.status === 'done' ? `<button class="icon-btn" data-undo-trip="${it.id}" title="撤销出游">${icon('undo', { size: 16, stroke: 1.8 })}</button>` : ''}
        <button class="icon-btn icon-del" data-del-trip="${it.id}" title="删除">${icon('trash', { size: 16 })}</button>
      </div>
    </div>`;
  }
  return `<div class="lif-row lif-archive-row" data-view-reward-row="${it.id}" style="cursor:pointer" title="点击查看详情">
    <div class="lif-cat-bar" style="background:var(--primary)"></div>
    <div class="lif-r-main">
      <div class="lif-r-title" style="font-size:14.5px"><span style="font-weight:700">${esc(it.condition_txt)}</span><span style="color:var(--text-3)">→</span><span class="badge">${esc(it.reward)}</span></div>
      <div class="lif-r-meta">已达成${it.completed_at ? ' · ' + esc(String(it.completed_at).slice(0, 10)) : ''}</div>
    </div>
    <div class="lif-r-ops">
      <button class="icon-btn" data-view-reward="${it.id}" title="查看详情">${icon('eye', { size: 16, stroke: 1.8 })}</button>
      <button class="icon-btn icon-del" data-del-reward="${it.id}" title="删除">${icon('trash', { size: 16 })}</button>
    </div>
  </div>`;
}

function bind(viewEl) {
  viewEl.querySelectorAll('[data-yr]').forEach((b) => b.addEventListener('click', () => { leisYear = b.dataset.yr; leisOpen = false; render(viewEl); }));
  viewEl.querySelectorAll('[data-ltype]').forEach((b) => b.addEventListener('click', () => { leisType = b.dataset.ltype; leisOpen = false; render(viewEl); }));
  viewEl.querySelector('[data-fold]')?.addEventListener('click', () => { leisOpen = !leisOpen; render(viewEl); });
  viewEl.querySelectorAll('[data-reward-plus]').forEach((b) => b.addEventListener('click', async () => {
    const rw = (state.leisureRewards || []).find((x) => x.id === Number(b.dataset.rewardPlus));
    if (!rw) return;
    if (rw.target_type === 'money') { rewardPlusModal(rw); return; }
    try {
      const r = await api(`/api/leisure/rewards/${rw.id}/progress`, { method: 'PATCH', body: { amount: 1 } });
      toast(r.done ? `达成！${rw.reward}` : `${rw.condition_txt}：${rw.progress}${rw.unit} → ${r.progress}${rw.unit}`);
      await reload();
    } catch (e) { err(e.message); }
  }));
  viewEl.querySelectorAll('[data-trip-done]').forEach((b) => b.addEventListener('click', async () => {
    const t = (state.leisureTrips || []).find((x) => x.id === Number(b.dataset.tripDone));
    if (!t) return;
    try {
      await api(`/api/leisure/trips/${t.id}`, { method: 'PATCH', body: { status: 'done' } });
      toast(`「${t.title}」已出游，移入档案室`);
      await reload();
    } catch (e) { err(e.message); }
  }));
  viewEl.querySelectorAll('[data-undo-trip]').forEach((b) => b.addEventListener('click', async () => {
    const t = (state.leisureTrips || []).find((x) => x.id === Number(b.dataset.undoTrip));
    if (!t) return;
    try {
      await api(`/api/leisure/trips/${t.id}`, { method: 'PATCH', body: { status: 'pending' } });
      toast(`「${t.title}」已撤销出游，移回待出游`);
      await reload();
    } catch (e) { err(e.message); }
  }));
  viewEl.querySelectorAll('[data-view-trip]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const t = (state.leisureTrips || []).find((x) => x.id === Number(b.dataset.viewTrip));
    if (t) tripDetailModal(t);
  }));
  // 整行点击也能看详情（点里面的按钮 / 图标时不触发，避免误开）
  viewEl.querySelectorAll('[data-view-trip-row]').forEach((row) => row.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    const t = (state.leisureTrips || []).find((x) => x.id === Number(row.dataset.viewTripRow));
    if (t) tripDetailModal(t);
  }));
  viewEl.querySelectorAll('[data-view-reward]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const rw = (state.leisureRewards || []).find((x) => x.id === Number(b.dataset.viewReward));
    if (rw) rewardDetailModal(rw);
  }));
  viewEl.querySelectorAll('[data-view-reward-row]').forEach((row) => row.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    const rw = (state.leisureRewards || []).find((x) => x.id === Number(row.dataset.viewRewardRow));
    if (rw) rewardDetailModal(rw);
  }));
  viewEl.querySelectorAll('[data-del-trip]').forEach((b) => b.addEventListener('click', async () => {
    const t = (state.leisureTrips || []).find((x) => x.id === Number(b.dataset.delTrip));
    if (!t) return;
    if (!await confirmDialog({ title: '确认删除？', message: `将删除出游计划「${t.title}」，删除后不可恢复。`, okText: '删除' })) return;
    try { await api(`/api/leisure/trips/${t.id}`, { method: 'DELETE' }); toast('已删除'); await reload(); } catch (e) { err(e.message); }
  }));
  viewEl.querySelectorAll('[data-del-reward]').forEach((b) => b.addEventListener('click', async () => {
    const r = (state.leisureRewards || []).find((x) => x.id === Number(b.dataset.delReward));
    if (!r) return;
    if (!await confirmDialog({ title: '确认删除？', message: `将删除奖励计划「${r.reward}」，删除后不可恢复。`, okText: '删除' })) return;
    try { await api(`/api/leisure/rewards/${r.id}`, { method: 'DELETE' }); toast('已删除'); await reload(); } catch (e) { err(e.message); }
  }));
  viewEl.querySelectorAll('[data-add-trip]').forEach((b) => b.addEventListener('click', () => tripModal(null)));
  viewEl.querySelectorAll('[data-edit-trip]').forEach((b) => b.addEventListener('click', () => { const t = (state.leisureTrips || []).find((x) => x.id === Number(b.dataset.editTrip)); if (t) tripModal(t); }));
  viewEl.querySelectorAll('[data-add-reward]').forEach((b) => b.addEventListener('click', () => rewardModal(null)));
  viewEl.querySelectorAll('[data-edit-reward]').forEach((b) => b.addEventListener('click', () => { const r = (state.leisureRewards || []).find((x) => x.id === Number(b.dataset.editReward)); if (r) rewardModal(r); }));
}

function tripModal(trip) {
  const isEdit = !!trip;
  const data = trip || { title: '', plan_date: '', end_date: '', companions: '', transport: '', plan_txt: '', note: '' };
  let bodyEl = null;

  openModal({
    title: isEdit ? '编辑出游计划' : '添加出游计划',
    width: '480px',
    body: `
      <div class="form-row"><label>出游名称 <span class="req">*</span></label>
        <input id="fTitle" class="input" placeholder="如：国庆云南行、周末露营" maxlength="40" value="${esc(data.title)}"></div>
      <div class="form-grid">
        <div class="form-row"><label>开始日期</label>
          <input id="fStart" type="text" class="input datepicker" readonly value="${data.plan_date || ''}"></div>
        <div class="form-row"><label>结束日期（可选）</label>
          <input id="fEnd" type="text" class="input datepicker" readonly value="${data.end_date || ''}"></div>
      </div>
      <div class="form-grid">
        <div class="form-row"><label>同行人</label>
          <input id="fCompanions" class="input" maxlength="100" placeholder="如：小明、小红" value="${esc(data.companions || '')}"></div>
        <div class="form-row"><label>交通工具</label>
          <input id="fTransport" class="input" maxlength="40" placeholder="如：自驾 / 高铁" value="${esc(data.transport || '')}"></div>
      </div>
      <div class="form-row"><label>计划安排（行程）</label>
        <textarea id="fPlan" class="input" maxlength="500" placeholder="如：D1 到达入住 · D2 景点A → 景点B" style="min-height:72px">${esc(data.plan_txt || '')}</textarea></div>
      <div class="form-row"><label>备注（可选）</label>
        <textarea id="fNote" class="input" maxlength="200" style="min-height:48px">${esc(data.note || '')}</textarea></div>
      <div data-mErr style="color:var(--red);font-size:14.5px;min-height:18px"></div>`,
    onMount(el) {
      bodyEl = el;
      toPicker(el.querySelector('#fStart'));
      toPicker(el.querySelector('#fEnd'));
      el.querySelector('#fTitle').focus();
    },
    footer: [
      { text: '取消', class: '' },
      { text: isEdit ? '保存' : '添加', class: 'btn-primary', onClick: async (close) => {
        const mErr = bodyEl.querySelector('[data-mErr]');
        const title = bodyEl.querySelector('#fTitle').value.trim();
        if (!title) { mErr.textContent = '出游名称必填'; return; }
        const s = bodyEl.querySelector('#fStart').value;
        const e = bodyEl.querySelector('#fEnd').value;
        if (s && e && e < s) { mErr.textContent = '结束日期不能早于开始日期'; return; }
        const payload = {
          title,
          plan_date: s || null,
          end_date: e || null,
          companions: bodyEl.querySelector('#fCompanions').value,
          transport: bodyEl.querySelector('#fTransport').value,
          plan_txt: bodyEl.querySelector('#fPlan').value,
          note: bodyEl.querySelector('#fNote').value,
        };
        try {
          if (isEdit) await api(`/api/leisure/trips/${trip.id}`, { method: 'PATCH', body: payload });
          else await api('/api/leisure/trips', { method: 'POST', body: payload });
          toast(isEdit ? '已保存' : '已添加');
          close();
          await reload();
        } catch (ex) { mErr.textContent = ex.message; }
      } },
    ],
  });
}

// 详情行：标签 + 值（pre = 保留换行）；出游 / 奖励详情共用
function dl(label, val, pre) {
  return `<div style="display:flex;gap:10px;padding:7px 0;border-bottom:1px solid var(--border-hair)">
      <span style="flex:0 0 74px;font-size:14px;color:var(--text-3)">${label}</span>
      <span style="flex:1;font-size:14.5px;color:var(--text)${pre ? ';white-space:pre-wrap' : ''};word-break:break-word">${val ? esc(String(val)) : '—'}</span>
    </div>`;
}

// 出游详情（只读）：档案室里「已出游 / 已取消」的记录也能查看完整信息
function tripDetailModal(tr) {
  const range = tr.plan_date
    ? (tr.end_date && tr.end_date !== tr.plan_date ? `${md(tr.plan_date)} ~ ${md(tr.end_date)}` : md(tr.plan_date))
    : '待定日期';
  const badgeTxt = tr.status === 'done' ? '已出游' : tr.status === 'canceled' ? '已取消' : '待出发';

  openModal({
    title: '出游详情',
    width: '480px',
    body: `
      <div style="font-size:16.5px;font-weight:700;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        ${esc(tr.title)}<span class="badge ${tr.status === 'done' ? 'blue' : 'gray'}">${badgeTxt}</span>
      </div>
      <div style="margin-top:6px">
        ${dl('日期', range)}
        ${dl('同行人', tr.companions)}
        ${dl('交通工具', tr.transport)}
        ${dl('计划安排', tr.plan_txt, true)}
        ${dl('备注', tr.note, true)}
      </div>`,
    footer: [{ text: '关闭', class: 'btn-primary' }],
  });
}

// 奖励详情（只读）：档案室里已达成的奖励也能查看完整信息
function rewardDetailModal(rw) {
  const pct = Math.min(100, Math.round((rw.progress / rw.target_value) * 100));
  const typeLabel = rw.target_type === 'money' ? '金额' : rw.target_type === 'days' ? '天数' : rw.target_type === 'count' ? '次数' : '自定义';
  const unit = rw.unit || '';

  openModal({
    title: '奖励详情',
    width: '480px',
    body: `
      <div style="font-size:16.5px;font-weight:700;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        ${esc(rw.condition_txt)}<span style="color:var(--text-3);font-weight:600">→</span><span class="badge">${esc(rw.reward)}</span>
        <span class="badge ${rw.status === 'done' ? 'blue' : 'gray'}">${rw.status === 'done' ? '已达成' : '进行中'}</span>
      </div>
      <div style="margin-top:6px">
        ${dl('统计方式', typeLabel)}
        ${dl('进度', `${rw.progress}${unit} / ${rw.target_value}${unit}（${pct}%）`)}
        ${dl('备注', rw.note, true)}
        ${dl('建立时间', rw.created_at)}
        ${rw.status === 'done' ? dl('完成时间', rw.completed_at) : ''}
      </div>`,
    footer: [{ text: '关闭', class: 'btn-primary' }],
  });
}

function rewardPlusModal(rw) {
  const rest = Math.max(0, rw.target_value - rw.progress);
  let bodyEl = null;

  openModal({
    title: '记一笔金额',
    width: '400px',
    body: `
      <div class="form-row"><label>本次金额</label>
        <input id="fAmt" type="number" min="0.01" step="0.01" class="input" placeholder="如：850"></div>
      <div style="font-size:12.5px;color:var(--text-3)">「${esc(rw.condition_txt)}」当前已攒 ${rw.progress}${rw.unit}，还差 ${rest}${rw.unit} 达成「${esc(rw.reward)}」。</div>
      <div data-mErr style="color:var(--red);font-size:14.5px;min-height:18px;margin-top:8px"></div>`,
    onMount(el) {
      bodyEl = el;
      el.querySelector('#fAmt').focus();
    },
    footer: [
      { text: '取消', class: '' },
      { text: '记录', class: 'btn-primary', onClick: async (close) => {
        const mErr = bodyEl.querySelector('[data-mErr]');
        const v = Number(bodyEl.querySelector('#fAmt').value);
        if (!v || v <= 0) { mErr.textContent = '请输入有效金额'; return; }
        try {
          const r = await api(`/api/leisure/rewards/${rw.id}/progress`, { method: 'PATCH', body: { amount: v } });
          toast(r.done ? `达成！${rw.reward}` : `${rw.condition_txt}：${rw.progress}${rw.unit} → ${r.progress}${rw.unit}`);
          close();
          await reload();
        } catch (ex) { mErr.textContent = ex.message; }
      } },
    ],
  });
}

function rewardModal(rw) {
  const isEdit = !!rw;
  const data = rw || { condition_txt: '', reward: '', target_type: 'days', unit: '', target_value: '', progress: '', note: '' };
  const isCustom = data.target_type && !['money', 'days', 'count'].includes(data.target_type);
  const typeOpts = [['money', '金额'], ['days', '天数'], ['count', '次数']].map(([v, l]) => `<option value="${v}" ${!isCustom && data.target_type === v ? 'selected' : ''}>${l}</option>`).join('')
    + `<option value="__custom" ${isCustom ? 'selected' : ''}>自定义…</option>`;
  let bodyEl = null;

  openModal({
    title: isEdit ? '编辑奖励计划' : '添加奖励计划',
    width: '480px',
    body: `
      <div class="form-row"><label>奖励内容 <span class="req">*</span></label>
        <input id="fReward" class="input" maxlength="80" placeholder="如：买那款游戏 / 吃一顿大餐" value="${esc(data.reward || '')}"></div>
      <div class="form-row"><label>达成条件 <span class="req">*</span></label>
        <input id="fCond" class="input" maxlength="80" placeholder="如：赚够 2000 块给自己买新游戏" value="${esc(data.condition_txt || '')}"></div>
      <div class="form-grid">
        <div class="form-row"><label>进度类型</label>
          <select id="fType" class="input">${typeOpts}</select></div>
        <div class="form-row" id="fTypeNameWrap" style="${isCustom ? '' : 'display:none'}"><label>自定义类型名</label>
          <input id="fTypeName" class="input" maxlength="20" placeholder="如：公里、打卡、课时" value="${isCustom ? esc(data.target_type === 'custom' ? '' : data.target_type) : ''}"></div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:0 16px">
        <div class="form-row"><label>目标值</label>
          <input id="fTarget" type="number" min="0" step="any" class="input" value="${data.target_value || ''}"></div>
        <div class="form-row"><label>当前进度</label>
          <input id="fProgress" type="number" min="0" step="any" class="input" value="${data.progress || ''}"></div>
        <div class="form-row"><label>单位</label>
          <input id="fUnit" class="input" maxlength="10" placeholder="元 / 天 / 次" value="${esc(data.unit || '')}"></div>
      </div>
      <div class="form-row"><label>备注（可选）</label>
        <textarea id="fNote" class="input" maxlength="200" style="min-height:48px">${esc(data.note || '')}</textarea></div>
      <div data-mErr style="color:var(--red);font-size:14.5px;min-height:18px"></div>`,
    onMount(el) {
      bodyEl = el;
      const typeSel = el.querySelector('#fType');
      const typeWrap = el.querySelector('#fTypeNameWrap');
      typeSel.addEventListener('change', () => { typeWrap.style.display = typeSel.value === '__custom' ? '' : 'none'; });
      el.querySelector('#fReward').focus();
    },
    footer: [
      { text: '取消', class: '' },
      { text: isEdit ? '保存' : '添加', class: 'btn-primary', onClick: async (close) => {
        const mErr = bodyEl.querySelector('[data-mErr]');
        const reward = bodyEl.querySelector('#fReward').value.trim();
        const cond = bodyEl.querySelector('#fCond').value.trim();
        if (!reward) { mErr.textContent = '奖励内容必填'; return; }
        if (!cond) { mErr.textContent = '达成条件必填'; return; }
        let type = bodyEl.querySelector('#fType').value;
        let unit = bodyEl.querySelector('#fUnit').value.trim();
        if (type === '__custom') {
          type = bodyEl.querySelector('#fTypeName').value.trim();
          if (!type) { mErr.textContent = '请填写自定义类型名'; return; }
          if (!unit) { mErr.textContent = '自定义类型需填写单位'; return; }
        } else if (!unit) {
          unit = type === 'money' ? '元' : type === 'days' ? '天' : '次';
        }
        const target = Number(bodyEl.querySelector('#fTarget').value);
        if (!(target > 0)) { mErr.textContent = '目标值须大于 0'; return; }
        const progress = Math.min(target, Number(bodyEl.querySelector('#fProgress').value) || 0);
        const payload = { condition_txt: cond, reward, target_type: type, unit, target_value: target, progress, note: bodyEl.querySelector('#fNote').value };
        try {
          if (isEdit) await api(`/api/leisure/rewards/${rw.id}`, { method: 'PATCH', body: payload });
          else await api('/api/leisure/rewards', { method: 'POST', body: payload });
          toast(isEdit ? '已保存' : '已添加');
          close();
          await reload();
        } catch (ex) { mErr.textContent = ex.message; }
      } },
    ],
  });
}
