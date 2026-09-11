'use strict';

// 休闲娱乐：出游计划 + 奖励计划 + 档案室（生活模块重设计）
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { md } from '../util/date.js';
import { toast, err } from '../components/toast.js';
import { toPicker } from '../components/datepicker.js';
import { confirmDialog } from '../components/modal.js';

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
    (r.items || []).forEach((x) => { if (x.status === 'done' && x.created_at) yrs.add(String(x.created_at).slice(0, 4)); });
    leisYear = [...yrs].sort((a, b) => b.localeCompare(a))[0] || String(new Date().getFullYear());
  }
}

const SVG = {
  star: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.2 1 5.8L12 17l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5z"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>`,
  edit: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>`,
  close: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  check: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>`,
  car: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 16l1.5-5A2 2 0 0 1 7.4 9.5h9.2a2 2 0 0 1 1.9 1.5L20 16"/><rect x="3.5" y="16" width="17" height="3" rx="1"/></svg>`,
  medal: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="9" r="5.5"/><path d="M8.5 13.5L7 21l5-2.5L17 21l-1.5-7.5"/></svg>`,
  cal: `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/></svg>`,
  users: `<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19c1-2.6 3-4 5.5-4s4.5 1.4 5.5 4"/></svg>`,
  archive: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5h16v4H4zM5 9h14v10H5z"/><path d="M10 13h4"/></svg>`,
  undo: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>`,
};

const injectStyle = () => {
  if (document.getElementById('lif-leis-style')) return;
  const css = `
.lif-page-head{display:flex;align-items:center;gap:14px;margin-bottom:16px;flex-wrap:wrap}
.lif-page-ic{width:46px;height:46px;border-radius:13px;background:var(--primary-soft);color:var(--primary);display:flex;align-items:center;justify-content:center;flex:none}
.lif-page-tit{font-size:21px;font-weight:800;letter-spacing:.3px;line-height:1.25}
.lif-page-desc{font-size:12.5px;color:var(--text-3);margin-top:3px}
.lif-page-actions{margin-left:auto;display:flex;gap:8px;flex-wrap:wrap}
.lif-stat-row{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:16px}
.lif-stat-card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:14px 16px;display:flex;align-items:center;gap:13px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
.lif-stat-ic{width:40px;height:40px;border-radius:11px;display:flex;align-items:center;justify-content:center;flex:none}
.lif-stat-num{font-size:22px;font-weight:800;line-height:1.15}
.lif-stat-num small{font-size:12px;font-weight:700;color:var(--text-3);margin-left:2px}
.lif-stat-label{font-size:11.5px;color:var(--text-3);font-weight:600;margin-top:1px}
.lif-leis-layout{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px;align-items:start}
.lif-row{display:flex;align-items:flex-start;gap:12px;padding:12px 14px;border-bottom:1px solid var(--border-hair);transition:background .12s}
.lif-row:last-child{border-bottom:none}
.lif-row:hover{background:var(--card-hover)}
.lif-row .lif-r-main{flex:1;min-width:0}
.lif-row .lif-r-title{display:flex;align-items:center;gap:7px;flex-wrap:wrap;font-weight:700;font-size:13.5px}
.lif-row .lif-r-meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:4px;font-size:12px;color:var(--text-3)}
.lif-row .lif-r-ops{display:flex;align-items:center;gap:2px;flex:none;opacity:0;transition:opacity .15s}
.lif-row:hover .lif-r-ops{opacity:1}
.lif-cat-bar{width:3px;align-self:stretch;border-radius:3px;flex:none}
.lif-yr-tabs{display:flex;flex-wrap:wrap;gap:6px}
.lif-yr-tab{padding:5px 13px;border-radius:20px;border:1px solid var(--border);background:var(--card);font-size:12px;font-weight:700;color:var(--text-2);cursor:pointer;display:inline-flex;align-items:center;gap:6px}
.lif-yr-tab:hover{border-color:var(--border-strong)}
.lif-yr-tab.on{background:var(--primary);border-color:var(--primary);color:#fff}
.lif-yr-tab .lif-cnt{font-size:10.5px;font-weight:800;background:rgba(0,0,0,.12);border-radius:20px;padding:0 6px;line-height:16px}
.lif-yr-tab.on .lif-cnt{background:rgba(255,255,255,.28)}
.lif-archive-tag{display:inline-flex;align-items:center;gap:4px;font-size:10.5px;font-weight:800;color:var(--text-3);background:var(--gray-bg);border:1px solid var(--border);padding:1px 7px;border-radius:20px}
.lif-archive-row{opacity:.72}
.lif-archive-row:hover{opacity:1}
.lif-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:30px 16px;color:var(--text-3);font-size:12.5px;border:1.5px dashed var(--border-strong);border-radius:10px;background:var(--card-2)}
.lif-empty b{color:var(--text-2);font-size:13px}
.lif-archive-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:14px 16px 10px}
.lif-archive-head h3{font-size:15.5px;font-weight:800;display:flex;align-items:center;gap:8px;margin:0}
.lif-archive-head .lif-ah-sub{font-size:11.5px;color:var(--text-3);font-weight:600}
.lif-archive-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:0 16px 12px;border-bottom:1px solid var(--border-hair)}
.lif-archive-body{padding:4px 6px 8px}
.lif-trip-date-line{display:flex;align-items:center;gap:5px;font-size:12px;font-weight:700;color:var(--blue);font-variant-numeric:tabular-nums}
.lif-trip-tag{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:700;color:var(--text-2);background:var(--gray-bg);border:1px solid var(--border);border-radius:20px;padding:1.5px 8px}
.lif-trip-plan{font-size:12px;color:var(--text-3);background:var(--card-2);border:1px dashed var(--border-strong);border-radius:8px;padding:7px 10px;margin-top:6px;white-space:pre-line;line-height:1.6}
.lif-reward-prog{margin-top:7px}
.lif-reward-bar{height:9px;border-radius:6px;background:var(--gray-bg);overflow:hidden;border:1px solid var(--border)}
.lif-reward-bar i{display:block;height:100%;border-radius:6px;transition:width .3s}
.lif-reward-txt{margin-top:4px;font-size:12px;font-weight:600;color:var(--text-3)}
.lif-reward-txt b{color:var(--text);font-weight:800}
.lif-reward-txt .pct{float:right;font-weight:800}
.lif-filter-row{display:flex;flex-wrap:wrap;gap:6px}
.lif-filter-chip{padding:5px 12px;border-radius:8px;font-size:12px;font-weight:700;border:1px solid var(--border);background:var(--card);color:var(--text-2);cursor:pointer;transition:all .15s}
.lif-filter-chip:hover{border-color:var(--border-strong)}
.lif-filter-chip.on{background:var(--text);border-color:var(--text);color:var(--card)}
.lif-fold-btn{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:700;color:var(--text-3);padding:5px 10px;border-radius:8px;cursor:pointer}
.lif-fold-btn:hover{color:var(--primary);background:var(--primary-soft)}
@media(max-width:1080px){.lif-leis-layout{grid-template-columns:1fr}}
@media(max-width:860px){.lif-stat-row{grid-template-columns:repeat(2,1fr)}}
`;
  const style = document.createElement('style');
  style.id = 'lif-leis-style';
  style.textContent = css;
  (document.head || document.body).appendChild(style);
};

function statCard(icon, color, num, unit, label, sub) {
  return `<div class="lif-stat-card">
    <div class="lif-stat-ic" style="background:${color}1A;color:${color}">${icon}</div>
    <div><div class="lif-stat-num">${num}${unit ? `<small>${unit}</small>` : ''}</div>
    <div class="lif-stat-label">${esc(label)}</div>${sub ? `<div class="lif-stat-label" style="font-size:10.5px;opacity:.8">${sub}</div>` : ''}</div>
  </div>`;
}

function tripRow(tr) {
  const range = tr.plan_date ? (tr.end_date && tr.end_date !== tr.plan_date ? `${md(tr.plan_date)} ~ ${md(tr.end_date)}` : md(tr.plan_date)) : '待定日期';
  return `<div class="lif-row">
    <div class="lif-cat-bar" style="background:var(--blue)"></div>
    <div class="lif-r-main">
      <div class="lif-r-title">${esc(tr.title)}<span class="badge blue">${tr.status === 'pending' ? '待出发' : tr.status === 'done' ? '已出游' : '已取消'}</span></div>
      <div class="lif-r-meta"><span class="lif-trip-date-line">${SVG.cal}${range}</span>${tr.companions ? `<span class="lif-trip-tag">${SVG.users}${esc(tr.companions)}</span>` : ''}${tr.transport ? `<span class="lif-trip-tag">${SVG.car}${esc(tr.transport)}</span>` : ''}</div>
      ${tr.plan_txt ? `<div class="lif-trip-plan">${esc(tr.plan_txt)}</div>` : ''}
    </div>
    ${tr.status === 'pending' ? `<button class="btn btn-sm" data-trip-done="${tr.id}" style="flex:none;color:var(--green);border-color:var(--green)">${SVG.check}已出游</button>` : ''}
    <div class="lif-r-ops"><button class="icon-btn" data-edit-trip="${tr.id}" title="编辑">${SVG.edit}</button><button class="icon-btn icon-del" data-del-trip="${tr.id}" title="删除">${SVG.trash}</button></div>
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
      <div class="lif-r-title"><span style="font-weight:700">${esc(rw.condition_txt)}</span><span style="color:var(--text-3);font-weight:600">→</span><span class="badge soft">${esc(rw.reward)}</span></div>
      <div class="lif-reward-prog">
        <div class="lif-reward-bar"><i style="width:${pct}%;background:${color}"></i></div>
        <div class="lif-reward-txt"><span>${verb} <b>${rw.progress}${rw.unit}</b>，还差 ${left}${rw.unit}</span><span class="pct" style="color:${color}">${pct}%</span></div>
      </div>
    </div>
    <button class="btn btn-sm" data-reward-plus="${rw.id}" style="flex:none">${rw.target_type === 'money' ? '记金额' : '＋1'}</button>
    <div class="lif-r-ops"><button class="icon-btn" data-edit-reward="${rw.id}" title="编辑">${SVG.edit}</button><button class="icon-btn icon-del" data-del-reward="${rw.id}" title="删除">${SVG.trash}</button></div>
  </div>`;
}

export function render(viewEl) {
  injectStyle();
  const trips = state.leisureTrips || [];
  const rewards = state.leisureRewards || [];
  const now = new Date();
  const curYear = String(now.getFullYear());

  const pendTrips = trips.filter((t) => t.status === 'pending').sort((a, b) => (a.plan_date || '9999') < (b.plan_date || '9999') ? -1 : 1);
  const nextTrip = pendTrips[0];
  const activeRewards = rewards.filter((r) => r.status === 'pending');
  const bestReward = activeRewards.length ? Math.max(...activeRewards.map((r) => Math.round(r.progress / r.target_value * 100))) : 0;
  const doneTripsY = trips.filter((t) => t.status === 'done' && (t.plan_date || '').slice(0, 4) === curYear).length;
  const doneRewardsY = rewards.filter((r) => r.status === 'done' && (r.created_at ? String(r.created_at).slice(0, 4) === curYear : true)).length;

  // 归档数据
  const archTrips = trips.filter((t) => t.status !== 'pending');
  const archRewards = rewards.filter((r) => r.status === 'done');
  const allArch = [
    ...archTrips.map((t) => ({ kind: 'trip', id: t.id, title: t.title, plan_date: t.plan_date, end_date: t.end_date, companions: t.companions, transport: t.transport, status: t.status, year: (t.plan_date || '').slice(0, 4) || curYear })),
    ...archRewards.map((r) => ({ kind: 'reward', id: r.id, condition_txt: r.condition_txt, reward: r.reward, year: (r.created_at ? String(r.created_at).slice(0, 4) : curYear) })),
  ];
  const years = [...new Set(allArch.map((x) => x.year))].sort((a, b) => b.localeCompare(a));
  if (!years.includes(leisYear)) leisYear = years[0] || curYear;
  const yearItems = allArch.filter((x) => x.year === leisYear && (leisType === 'all' || x.kind === leisType));
  const show = yearItems.slice(0, leisOpen ? 99 : 4);
  const rest = yearItems.length - show.length;

  viewEl.innerHTML = `
    <div class="lif-page-head">
      <div class="lif-page-ic">${SVG.star}</div>
      <div><div class="lif-page-tit">休闲娱乐</div><div class="lif-page-desc">出游规划 · 奖励目标，完成后自动进入档案室归档</div></div>
      <div class="lif-page-actions"><button class="btn" data-add-trip>${SVG.plus}添加出游</button><button class="btn btn-primary" data-add-reward>${SVG.plus}添加奖励</button></div>
    </div>
    <div class="lif-stat-row">
      ${statCard(SVG.car, '#3B6EF5', pendTrips.length, '', '待出游', nextTrip ? `最近：${nextTrip.title} ${nextTrip.plan_date ? md(nextTrip.plan_date) : '待定'}` : '暂无待出发')}
      ${statCard(SVG.medal, '#D6336C', activeRewards.length, '', '进行中奖励', `最高进度 ${bestReward}%`)}
      ${statCard(SVG.check, '#6B8E23', doneTripsY, '', '今年已出游', `${curYear} 累计 ${doneTripsY} 次`)}
      ${statCard(SVG.star, '#D97706', doneRewardsY, '', '今年已达成', '已入档案室')}
    </div>
    <div class="lif-leis-layout">
      <div class="card">
        <div class="card-head"><h3>出游计划</h3><div style="margin-left:auto"><button class="btn btn-sm" data-add-trip>${SVG.plus}添加</button></div></div>
        <div class="card-body">${pendTrips.length ? pendTrips.map(tripRow).join('') : '<div class="lif-empty"><b>暂无待出游计划</b>点击「添加出游」安排下一次出行</div>'}</div>
      </div>
      <div class="card">
        <div class="card-head"><h3>奖励计划</h3><div style="margin-left:auto"><button class="btn btn-sm" data-add-reward>${SVG.plus}添加</button></div></div>
        <div class="card-body">${activeRewards.length ? activeRewards.map(rewardRow).join('') : '<div class="lif-empty"><b>暂无进行中的奖励</b>设置一个目标奖励自己吧</div>'}</div>
      </div>
    </div>
    <div class="card" style="overflow:hidden">
      <div class="lif-archive-head">
        <span class="lif-archive-tag" style="padding:6px 10px">${SVG.archive}</span>
        <div><h3>档案室 · 已结束 / 已完成</h3><span class="lif-ah-sub">出游与奖励统一归档，按年查看</span></div>
      </div>
      <div class="lif-archive-toolbar">
        <div class="lif-yr-tabs">${years.length ? years.map((yr) => `<button class="lif-yr-tab ${leisYear === yr ? 'on' : ''}" data-yr="${yr}">${yr}<span class="lif-cnt">${allArch.filter((x) => x.year === yr).length}</span></button>`).join('') : '<span style="font-size:12px;color:var(--text-3)">暂无归档</span>'}</div>
        <div style="flex:1"></div>
        <div class="lif-filter-row">
          <button class="lif-filter-chip ${leisType === 'all' ? 'on' : ''}" data-ltype="all">全部</button>
          <button class="lif-filter-chip ${leisType === 'trip' ? 'on' : ''}" data-ltype="trip">仅出游</button>
          <button class="lif-filter-chip ${leisType === 'reward' ? 'on' : ''}" data-ltype="reward">仅奖励</button>
        </div>
      </div>
      <div class="lif-archive-body">
        <div style="font-size:11.5px;color:var(--text-3);font-weight:700;margin:10px 10px 2px;display:flex;align-items:center;gap:6px">${leisYear} 年共 ${yearItems.length} 条${leisType !== 'all' ? '（' + (leisType === 'trip' ? '仅出游' : '仅奖励') + '）' : ''}</div>
        ${show.map((it) => archiveRow(it)).join('') || '<div class="lif-empty" style="margin:8px 10px"><b>该年份暂无归档数据</b></div>'}
        ${rest > 0 ? `<div style="padding:8px 12px"><button class="lif-fold-btn" data-fold>${leisOpen ? '收起' : '展开全部'}</button><span style="font-size:11.5px;color:var(--text-3);margin-left:8px">还有 ${rest} 条</span></div>` : ''}
      </div>
    </div>
    <div id="leisModalSlot"></div>
  `;
  bind(viewEl);
}

function archiveRow(it) {
  if (it.kind === 'trip') {
    const range = it.plan_date ? (it.end_date && it.end_date !== it.plan_date ? `${md(it.plan_date)} ~ ${md(it.end_date)}` : md(it.plan_date)) : '待定日期';
    return `<div class="lif-row lif-archive-row">
      <div class="lif-cat-bar" style="background:var(--blue)"></div>
      <div class="lif-r-main">
        <div class="lif-r-title" style="font-size:13px">${esc(it.title)}<span class="badge gray">${it.status === 'done' ? '已出游' : '已取消'}</span></div>
        <div class="lif-r-meta">${range}${[it.companions, it.transport].filter(Boolean).join(' · ') ? ' · ' + [it.companions, it.transport].filter(Boolean).join(' · ') : ''}</div>
      </div>
      <div class="lif-r-ops">
        ${it.status === 'done' ? `<button class="icon-btn" data-undo-trip="${it.id}" title="撤销出游">${SVG.undo}</button>` : ''}
        <button class="icon-btn icon-del" data-del-trip="${it.id}" title="删除">${SVG.trash}</button>
      </div>
    </div>`;
  }
  return `<div class="lif-row lif-archive-row">
    <div class="lif-cat-bar" style="background:var(--primary)"></div>
    <div class="lif-r-main">
      <div class="lif-r-title" style="font-size:13px"><span style="font-weight:700">${esc(it.condition_txt)}</span><span style="color:var(--text-3)">→</span><span class="badge soft">${esc(it.reward)}</span></div>
      <div class="lif-r-meta">已达成</div>
    </div>
    <div class="lif-r-ops"><button class="icon-btn icon-del" data-del-reward="${it.id}" title="删除">${SVG.trash}</button></div>
  </div>`;
}

function bind(viewEl) {
  viewEl.querySelectorAll('[data-yr]').forEach((b) => b.addEventListener('click', () => { leisYear = b.dataset.yr; leisOpen = false; render(viewEl); }));
  viewEl.querySelectorAll('[data-ltype]').forEach((b) => b.addEventListener('click', () => { leisType = b.dataset.ltype; leisOpen = false; render(viewEl); }));
  viewEl.querySelector('[data-fold]')?.addEventListener('click', () => { leisOpen = !leisOpen; render(viewEl); });
  viewEl.querySelectorAll('[data-reward-plus]').forEach((b) => b.addEventListener('click', async () => {
    const rw = (state.leisureRewards || []).find((x) => x.id === Number(b.dataset.rewardPlus));
    if (!rw) return;
    if (rw.target_type === 'money') { rewardPlusModal(viewEl, rw); return; }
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
  viewEl.querySelectorAll('[data-add-trip]').forEach((b) => b.addEventListener('click', () => tripModal(viewEl, null)));
  viewEl.querySelectorAll('[data-edit-trip]').forEach((b) => b.addEventListener('click', () => { const t = (state.leisureTrips || []).find((x) => x.id === Number(b.dataset.editTrip)); if (t) tripModal(viewEl, t); }));
  viewEl.querySelectorAll('[data-add-reward]').forEach((b) => b.addEventListener('click', () => rewardModal(viewEl, null)));
  viewEl.querySelectorAll('[data-edit-reward]').forEach((b) => b.addEventListener('click', () => { const r = (state.leisureRewards || []).find((x) => x.id === Number(b.dataset.editReward)); if (r) rewardModal(viewEl, r); }));
}

function tripModal(viewEl, trip) {
  const isEdit = !!trip;
  const slot = viewEl.querySelector('#leisModalSlot');
  const data = trip || { title: '', plan_date: '', end_date: '', companions: '', transport: '', plan_txt: '', note: '' };
  slot.innerHTML = `
    <div class="modal-mask" id="tripModal" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px">
      <div class="card" style="width:100%;max-width:480px;margin:0;max-height:90vh;overflow-y:auto">
        <div class="card-head"><h2>${isEdit ? '编辑出游计划' : '添加出游计划'}</h2><button class="icon-btn" id="mClose"></button></div>
        <div style="display:flex;flex-direction:column;gap:14px">
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">出游名称</label>
            <input id="fTitle" class="input" placeholder="如：国庆云南行、周末露营" maxlength="40" value="${esc(data.title)}"></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">开始日期</label>
              <input id="fStart" type="text" class="input datepicker" readonly value="${data.plan_date || ''}"></div>
            <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">结束日期（可选）</label>
              <input id="fEnd" type="text" class="input datepicker" readonly value="${data.end_date || ''}"></div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">同行人</label>
              <input id="fCompanions" class="input" maxlength="100" placeholder="如：小明、小红" value="${esc(data.companions || '')}"></div>
            <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">交通工具</label>
              <input id="fTransport" class="input" maxlength="40" placeholder="如：自驾 / 高铁" value="${esc(data.transport || '')}"></div>
          </div>
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">计划安排（行程）</label>
            <textarea id="fPlan" class="input" maxlength="500" placeholder="如：D1 到达入住 · D2 景点A → 景点B" style="min-height:72px">${esc(data.plan_txt || '')}</textarea></div>
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">备注（可选）</label>
            <textarea id="fNote" class="input" maxlength="200" style="min-height:48px">${esc(data.note || '')}</textarea></div>
          <div id="mErr" style="color:var(--red);font-size:13px;min-height:18px"></div>
          <div style="display:flex;gap:8px;justify-content:flex-end">
            <button class="btn" id="mCancel">取消</button>
            <button class="btn btn-primary" id="mSave">${isEdit ? '保存' : '添加'}</button>
          </div>
        </div>
      </div>
    </div>`;
  slot.querySelector('#mClose').innerHTML = SVG.close;
  const close = () => { slot.innerHTML = ''; };
  slot.querySelector('#mClose').addEventListener('click', close);
  slot.querySelector('#mCancel').addEventListener('click', close);
  slot.querySelector('#tripModal').addEventListener('click', (e) => { if (e.target.id === 'tripModal') close(); });
  slot.querySelector('#mSave').addEventListener('click', async () => {
    const title = slot.querySelector('#fTitle').value.trim();
    if (!title) { slot.querySelector('#mErr').textContent = '出游名称必填'; return; }
    const s = slot.querySelector('#fStart').value, e = slot.querySelector('#fEnd').value;
    if (s && e && e < s) { slot.querySelector('#mErr').textContent = '结束日期不能早于开始日期'; return; }
    const body = { title, plan_date: s || null, end_date: e || null, companions: slot.querySelector('#fCompanions').value, transport: slot.querySelector('#fTransport').value, plan_txt: slot.querySelector('#fPlan').value, note: slot.querySelector('#fNote').value };
    try {
      if (isEdit) await api(`/api/leisure/trips/${trip.id}`, { method: 'PATCH', body });
      else await api('/api/leisure/trips', { method: 'POST', body });
      toast(isEdit ? '已保存' : '已添加'); close(); await reload();
    } catch (e) { slot.querySelector('#mErr').textContent = e.message; }
  });
  toPicker(slot.querySelector('#fStart'));
  toPicker(slot.querySelector('#fEnd'));
  slot.querySelector('#fTitle').focus();
}

function rewardPlusModal(viewEl, rw) {
  const slot = viewEl.querySelector('#leisModalSlot');
  const rest = Math.max(0, rw.target_value - rw.progress);
  slot.innerHTML = `
    <div class="modal-mask" id="plusModal" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px">
      <div class="card" style="width:100%;max-width:400px;margin:0">
        <div class="card-head"><h2>记一笔金额</h2><button class="icon-btn" id="mClose"></button></div>
        <div style="display:flex;flex-direction:column;gap:14px;padding:0 16px 16px">
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">本次金额</label>
            <input id="fAmt" type="number" min="0.01" step="0.01" class="input" placeholder="如：850"></div>
          <div style="font-size:11px;color:var(--text-3)">「${esc(rw.condition_txt)}」当前已攒 ${rw.progress}${rw.unit}，还差 ${rest}${rw.unit} 达成「${esc(rw.reward)}」。</div>
          <div id="mErr" style="color:var(--red);font-size:13px;min-height:18px"></div>
          <div style="display:flex;gap:8px;justify-content:flex-end">
            <button class="btn" id="mCancel">取消</button>
            <button class="btn btn-primary" id="mSave">记录</button>
          </div>
        </div>
      </div>
    </div>`;
  slot.querySelector('#mClose').innerHTML = SVG.close;
  const close = () => { slot.innerHTML = ''; };
  slot.querySelector('#mClose').addEventListener('click', close);
  slot.querySelector('#mCancel').addEventListener('click', close);
  slot.querySelector('#plusModal').addEventListener('click', (e) => { if (e.target.id === 'plusModal') close(); });
  slot.querySelector('#mSave').addEventListener('click', async () => {
    const v = Number(slot.querySelector('#fAmt').value);
    if (!v || v <= 0) { slot.querySelector('#mErr').textContent = '请输入有效金额'; return; }
    try {
      const r = await api(`/api/leisure/rewards/${rw.id}/progress`, { method: 'PATCH', body: { amount: v } });
      toast(r.done ? `达成！${rw.reward}` : `${rw.condition_txt}：${rw.progress}${rw.unit} → ${r.progress}${rw.unit}`);
      close(); await reload();
    } catch (e) { slot.querySelector('#mErr').textContent = e.message; }
  });
  slot.querySelector('#fAmt').focus();
}

function rewardModal(viewEl, rw) {
  const isEdit = !!rw;
  const slot = viewEl.querySelector('#leisModalSlot');
  const data = rw || { condition_txt: '', reward: '', target_type: 'days', unit: '', target_value: '', progress: '', note: '' };
  const isCustom = data.target_type && !['money', 'days', 'count'].includes(data.target_type);
  const typeOpts = [['money', '金额'], ['days', '天数'], ['count', '次数']].map(([v, l]) => `<option value="${v}" ${!isCustom && data.target_type === v ? 'selected' : ''}>${l}</option>`).join('')
    + `<option value="__custom" ${isCustom ? 'selected' : ''}>自定义…</option>`;
  slot.innerHTML = `
    <div class="modal-mask" id="rwModal" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px">
      <div class="card" style="width:100%;max-width:480px;margin:0;max-height:90vh;overflow-y:auto">
        <div class="card-head"><h2>${isEdit ? '编辑奖励计划' : '添加奖励计划'}</h2><button class="icon-btn" id="mClose"></button></div>
        <div style="display:flex;flex-direction:column;gap:14px">
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">奖励内容</label>
            <input id="fReward" class="input" maxlength="80" placeholder="如：买那款游戏 / 吃一顿大餐" value="${esc(data.reward || '')}"></div>
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">达成条件</label>
            <input id="fCond" class="input" maxlength="80" placeholder="如：赚够 2000 块给自己买新游戏" value="${esc(data.condition_txt || '')}"></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">进度类型</label>
              <select id="fType" class="input">${typeOpts}</select></div>
            <div id="fTypeNameWrap" style="${isCustom ? '' : 'display:none'}"><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">自定义类型名</label>
              <input id="fTypeName" class="input" maxlength="20" placeholder="如：公里、打卡、课时" value="${isCustom ? esc(data.target_type === 'custom' ? '' : data.target_type) : ''}"></div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px">
            <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">目标值</label>
              <input id="fTarget" type="number" min="0" step="any" class="input" value="${data.target_value || ''}"></div>
            <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">当前进度</label>
              <input id="fProgress" type="number" min="0" step="any" class="input" value="${data.progress || ''}"></div>
            <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">单位</label>
              <input id="fUnit" class="input" maxlength="10" placeholder="元 / 天 / 次" value="${esc(data.unit || '')}"></div>
          </div>
          <div><label style="display:block;font-size:12px;color:var(--text-2);margin-bottom:5px;font-weight:600">备注（可选）</label>
            <textarea id="fNote" class="input" maxlength="200" style="min-height:48px">${esc(data.note || '')}</textarea></div>
          <div id="mErr" style="color:var(--red);font-size:13px;min-height:18px"></div>
          <div style="display:flex;gap:8px;justify-content:flex-end">
            <button class="btn" id="mCancel">取消</button>
            <button class="btn btn-primary" id="mSave">${isEdit ? '保存' : '添加'}</button>
          </div>
        </div>
      </div>
    </div>`;
  slot.querySelector('#mClose').innerHTML = SVG.close;
  const close = () => { slot.innerHTML = ''; };
  slot.querySelector('#mClose').addEventListener('click', close);
  slot.querySelector('#mCancel').addEventListener('click', close);
  slot.querySelector('#rwModal').addEventListener('click', (e) => { if (e.target.id === 'rwModal') close(); });
  const typeSel = slot.querySelector('#fType');
  const typeWrap = slot.querySelector('#fTypeNameWrap');
  typeSel.addEventListener('change', () => { typeWrap.style.display = typeSel.value === '__custom' ? '' : 'none'; });
  slot.querySelector('#mSave').addEventListener('click', async () => {
    const reward = slot.querySelector('#fReward').value.trim();
    const cond = slot.querySelector('#fCond').value.trim();
    if (!reward) { slot.querySelector('#mErr').textContent = '奖励内容必填'; return; }
    if (!cond) { slot.querySelector('#mErr').textContent = '达成条件必填'; return; }
    let type = typeSel.value;
    let unit = slot.querySelector('#fUnit').value.trim();
    if (type === '__custom') { type = slot.querySelector('#fTypeName').value.trim(); if (!type) { slot.querySelector('#mErr').textContent = '请填写自定义类型名'; return; } if (!unit) { slot.querySelector('#mErr').textContent = '自定义类型需填写单位'; return; } }
    else if (!unit) { unit = type === 'money' ? '元' : type === 'days' ? '天' : '次'; }
    const target = Number(slot.querySelector('#fTarget').value);
    if (!(target > 0)) { slot.querySelector('#mErr').textContent = '目标值须大于 0'; return; }
    const progress = Math.min(target, Number(slot.querySelector('#fProgress').value) || 0);
    const body = { condition_txt: cond, reward, target_type: type, unit, target_value: target, progress, note: slot.querySelector('#fNote').value };
    try {
      if (isEdit) await api(`/api/leisure/rewards/${rw.id}`, { method: 'PATCH', body });
      else await api('/api/leisure/rewards', { method: 'POST', body });
      toast(isEdit ? '已保存' : '已添加'); close(); await reload();
    } catch (e) { slot.querySelector('#mErr').textContent = e.message; }
  });
  slot.querySelector('#fReward').focus();
}
