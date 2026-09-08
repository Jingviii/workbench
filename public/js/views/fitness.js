'use strict';

// 健身计划（生活）：月历 + 排程（每日/每周/间隔N天/单次）+ 身体数据全字段 + 趋势折线

import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { toast, err } from '../components/toast.js';
import { toPicker } from '../components/datepicker.js';
import { confirmDialog } from '../components/modal.js';

const refresh = () => window.__zj && window.__zj.refreshAll();
export async function load() {
  const ym = state.fitnessYM || '';
  const months = state.fitnessMonths || 3;
  const [plans, cal, body] = await Promise.all([
    api('/api/fitness/plans'),
    api(`/api/fitness/calendar${ym ? `?month=${ym}` : ''}`),
    api(`/api/fitness/body?months=${months}`),
  ]);
  state.fitnessPlans = plans.items;
  state.fitnessToday = plans.today;
  state.fitnessCal = cal;
  state.fitnessBody = body.items || [];
  state.fitnessLatest = body.latest;
  state.fitnessFirstHeight = body.first_height;
}
const reload = async () => { await load(); refresh(); };

const DOW = ['日', '一', '二', '三', '四', '五', '六'];
const COLOR_BADGE = { green: 'badge green', red: 'badge red', blue: 'badge blue', orange: 'badge orange', purple: 'badge gray', gray: 'badge gray' };
const BODY_META = [
  ['height_cm', '身高 cm'] , ['weight_kg', '体重 kg'], ['body_fat', '体脂率 %'],
  ['muscle_kg', '肌肉量 kg'], ['muscle_rate', '肌肉率 %'], ['water', '身体水分 %'],
  ['protein_rate', '蛋白质率 %'], ['bone_rate', '骨盐率 %'], ['skeletal_muscle_kg', '骨骼肌量 kg'],
  ['visceral_fat', '内脏脂肪'], ['bmr', '基础代谢 kcal'], ['waist_hip', '推测腰臀比'],
  ['body_age', '身体年龄 岁'], ['lean_weight', '去脂体重 kg'],
];
const SVG = {
  edit: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 5v14M5 12h14"/></svg>`,
  close: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
};
const COLOR_MAP = { green: '#30A46C', red: '#E5484D', blue: '#3B6EF5', orange: '#F76B15', purple: '#8E4EC6', gray: '#9AA0A6' };
const p2 = (n) => String(n).padStart(2, '0');
const ds = (y, m, d) => `${y}-${p2(m)}-${p2(d)}`;
// 按 repeat_type 判断某计划在指定日期是否被安排
function isScheduled(p, y, m, d) {
  const date = ds(y, m, d);
  const t = p.repeat_type || 'daily';
  if (p.start_date && p.start_date > date) return false;
  if (t === 'once') return p.start_date === date;
  if (t === 'interval') {
    return diffDays(p.start_date || date, date) % Math.max(1, +p.interval_days || 1) === 0;
  }
  if (t === 'weekly') {
    return String(p.weekdays || '').split(',').map(Number).includes(new Date(y, m - 1, d).getDay());
  }
  return true; // daily
}
function diffDays(a, b) { const D = 86400000; return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / D); }
function bmiOf(w, h) { const ww = Number(w), hh = Number(h); if (!ww || !hh) return null; const m = hh / 100; return Math.round(ww / (m * m) * 10) / 10; }
function fatGrade(f) {
  const v = Number(f);
  if (!v) return null;
  if (v < 6) return ['必需脂肪', 'blue'];
  if (v < 14) return ['运动员', 'green'];
  if (v < 18) return ['健康', 'green'];
  if (v < 25) return ['平均', 'orange'];
  return ['偏高', 'red'];
}

export function render(viewEl) {
  const cal = state.fitnessCal || {};
  const y = cal.year || new Date().getFullYear(), m = cal.month || new Date().getMonth() + 1;
  const today = state.fitnessToday || '';
  const plans = (state.fitnessPlans || []).filter((p) => !p.archived);
  const checkinKeys = new Set((cal.checkins || []).map((c) => `${c.checkin_date}:${c.plan_id}`));

  let cells = '';
  const first = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  // 星期表头（日一二三四五六），7 列，与日期格对齐
  cells += DOW.map((w) => `<div class="cal-dow">${w}</div>`).join('');
  for (let i = 0; i < first; i++) cells += `<div class="cal-cell cal-other"></div>`;
  for (let d = 1; d <= days; d++) {
    const dd = ds(y, m, d);
    const isToday = dd === today;
    const chips = plans.filter((p) => isScheduled(p, y, m, d)).map((p) => {
      const done = checkinKeys.has(`${dd}:${p.id}`);
      const c = COLOR_MAP[p.color] || p.color || '#30A46C';
      return `<button class="cal-chip ${done ? 'done' : ''}" style="background:${c}" data-chip="${dd}:${p.id}">${done ? '✓ ' : ''}${esc(p.name)}</button>`;
    }).join('');
    cells += `<div class="cal-cell ${isToday ? 'today' : ''}"><div class="cal-num">${d}${isToday ? '·今' : ''}</div><div class="cal-chips">${chips}</div></div>`;
  }

  const lb = state.fitnessLatest;
  const bodyTop = lb ? renderLatestBody(lb) : `<div class="empty" style="padding:18px">还没有身体数据，点「记录」开始。</div>`;

  viewEl.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>健身日历</h2>
        <div style="display:flex;gap:8px;align-items:center">
          <button class="btn btn-sm" id="calPrev">‹ 上月</button>
          <span style="font-weight:700;min-width:86px;text-align:center">${y}年 ${m}月</span>
          <button class="btn btn-sm" id="calNext">下月 ›</button>
        </div>
      </div>
      <div class="cal-grid">${cells}</div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head"><h2>健身计划</h2><button class="btn btn-primary" id="addBtn">${SVG.plus}<span>添加计划</span></button></div>
      <div style="color:var(--text-2);font-size:13px;margin-bottom:8px">排程支持：每日 / 每周 / 间隔N天 / 单次，日历上点计划名即打卡。</div>
      <div>${(plans.length ? plans.map(planRow) : []).join('') || `<div class="empty" style="padding:20px">还没有健身计划。</div>`}</div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head"><h2>身体数据</h2><button class="btn btn-primary" id="bodyBtn">${SVG.plus}<span>记录</span></button></div>
      <div style="color:var(--text-2);font-size:13px;margin-bottom:10px">记录体重体脂等指标（可删改），BMI 自动测算。</div>
      ${bodyTop}
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head"><h2>健康趋势</h2>
        <div style="display:flex;gap:6px;align-items:center">
          <button class="btn btn-sm" id="tPrev">−1月</button>
          <span style="font-weight:600;min-width:96px;text-align:center" id="tLabel"></span>
          <button class="btn btn-sm" id="tNext">+1月</button>
        </div>
      </div>
      <div id="trend"></div>
    </div>
    ${(state.fitnessBody || []).length ? `<div class="card" style="margin-top:16px"><div class="card-head"><h2>身体历史数据</h2><div id="histYears"></div></div><div id="histList"></div></div>` : ''}
    <div id="modalSlot"></div>
  `;

  viewEl.querySelector('#calPrev').addEventListener('click', () => shiftMonth(-1));
  viewEl.querySelector('#calNext').addEventListener('click', () => shiftMonth(1));
  function shiftMonth(dm) { let mm = m + dm, yy = y; if (mm < 1) { mm = 12; yy--; } if (mm > 12) { mm = 1; yy++; } state.fitnessYM = `${yy}-${p2(mm)}`; load().then(refresh); }

  viewEl.querySelectorAll('.icon-btn[data-edit]').forEach((b) => { b.innerHTML = SVG.edit; });
  viewEl.querySelectorAll('.icon-btn[data-del]').forEach((b) => { b.innerHTML = SVG.trash; });
  viewEl.querySelector('#addBtn').addEventListener('click', () => openPlanModal(viewEl));
  viewEl.querySelector('#bodyBtn').addEventListener('click', () => openBodyModal(viewEl));
  viewEl.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { const p = plans.find((x) => x.id === Number(b.dataset.edit)); if (p) openPlanModal(viewEl, p); }));
  viewEl.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const p = plans.find((x) => x.id === Number(b.dataset.del)); if (!p) return;
    if (!await confirmDialog({ message: `删除「${p.name}」？其打卡记录一并清除。` })) return;
    try { await api(`/api/fitness/plans/${p.id}`, { method: 'DELETE' }); toast('已删除'); await reload(); } catch (e) { err(e.message); }
  }));
  // 历史记录 编辑/删除
  const bodyItems = state.fitnessBody || [];
  viewEl.querySelectorAll('[data-bedit]').forEach((b) => b.addEventListener('click', () => { const r = bodyItems.find((x) => x.id === Number(b.dataset.bedit)); if (r) openBodyModal(viewEl, r); }));
  viewEl.querySelectorAll('[data-bdel]').forEach((b) => b.addEventListener('click', async () => { const r = bodyItems.find((x) => x.id === Number(b.dataset.bdel)); if (!r) return; if (!await confirmDialog({ message: `删除 ${r.record_date} 的身体记录？` })) return; try { await api(`/api/fitness/body/${r.id}`, { method: 'DELETE' }); toast('已删除'); await reload(); } catch (e) { err(e.message); } }));
  // 日历打卡/取消
  viewEl.querySelectorAll('[data-chip]').forEach((b) => b.addEventListener('click', async () => {
    const [date, pid] = b.dataset.chip.split(':');
    const wasDone = b.classList.contains('done');
    try {
      if (wasDone) { const r = await api(`/api/fitness/plans/${pid}/checkin`, { method: 'POST', body: { date } }); if (r.id) await api(`/api/fitness/checkins/${r.id}`, { method: 'DELETE' }); }
      else await api(`/api/fitness/plans/${pid}/checkin`, { method: 'POST', body: { date } });
      await reload();
    } catch (e) { err(e.message); }
  }));
  // 趋势时间范围
  bindTrend(viewEl);
  renderHistory(viewEl);
}

function planLabel(p) {
  const t = p.repeat_type || 'daily';
  const base = p.start_date ? `，自${p.start_date}` : '';
  if (t === 'daily') return p.start_date ? `每日自${p.start_date}` : '每日';
  if (t === 'weekly') {
    const ds = String(p.weekdays || '').split(',').filter(Boolean).map((x) => '周' + DOW[Number(x)]).join('、');
    return '每周' + (ds || '（未选）') + base;
  }
  if (t === 'interval') return `每${p.interval_days}天一次` + base;
  return `单次（${p.start_date || '未定日期'}）`;
}
function planRow(p) {
  return `<div class="life-event-row" style="display:flex;align-items:center;gap:12px;padding:12px;border-bottom:1px solid var(--border-hair)">
    <div style="flex:1;min-width:0">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span class="${COLOR_BADGE[p.color] || 'badge gray'}">${esc(p.name)}</span><span class="badge gray">${esc(planLabel(p))}</span>${p.streak > 0 ? `<span class="badge green">连 ${p.streak} 天</span>` : ''}</div>
      <div style="margin-top:4px;color:var(--text-3);font-size:12px">累计 ${p.total} 次</div>
    </div>
    <button class="icon-btn" data-edit="${p.id}"></button><button class="icon-btn icon-del" data-del="${p.id}"></button>
  </div>`;
}

function renderLatestBody(lb) {
  const bmi = bmiOf(lb.weight_kg, lb.height_cm);
  const grade = fatGrade(lb.body_fat);
  const m = (v, suf) => v != null ? `${v}${suf}` : '—';
  const bmiBadge = bmi != null ? `<span class="badge ${bmi < 18.5 ? 'blue' : bmi < 24 ? 'green' : bmi < 28 ? 'orange' : 'red'}">BMI ${bmi}</span>` : '';
  const fatBadge = grade ? `<span class="badge ${grade[1]}">体脂 ${grade[0]}</span>` : '';
  return `<div class="body-metrics">
    <div class="bm"><span>体重</span><b>${m(lb.weight_kg, ' kg')}</b></div>
    <div class="bm"><span>体脂率</span><b>${m(lb.body_fat, '%')}</b></div>
    <div class="bm"><span>BMI</span><b>${m(bmi, '')}</b></div>
    <div class="bm"><span>肌肉量</span><b>${m(lb.muscle_kg, ' kg')}</b></div>
    <div class="bm"><span>基础代谢</span><b>${m(lb.bmr, '')}</b></div>
    <div class="bm"><span>去脂体重</span><b>${m(lb.lean_weight, ' kg')}</b></div>
  </div>
  <div class="body-badges" style="margin-top:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">${bmiBadge}${fatBadge}${lb.record_date ? `<span style="color:var(--text-3);font-size:12px">· 更新于 ${lb.record_date}</span>` : ''}</div>`;
}
// 趋势：默认 3 个月；每个指标都预留折线位，未填数据则空占位
const TREND_META = [
  ['weight_kg', '体重 kg', '#30A46C'], ['bmi', 'BMI', '#8E4EC6'],
  ['body_fat', '体脂率 %', '#F76B15'], ['muscle_kg', '肌肉量 kg', '#E5484D'], ['muscle_rate', '肌肉率 %', '#C86DD7'],
  ['water', '身体水分 %', '#17A2B8'], ['protein_rate', '蛋白质率 %', '#6F42C1'], ['bone_rate', '骨盐率 %', '#96726c'],
  ['skeletal_muscle_kg', '骨骼肌量 kg', '#dc8a00'], ['visceral_fat', '内脏脂肪', '#7a4ba3'], ['bmr', '基础代谢 kcal', '#2d9cdb'],
  ['waist_hip', '推测腰臀比', '#1f6f5c'], ['body_age', '身体年龄 岁', '#c0392b'], ['lean_weight', '去脂体重 kg', '#16a085'],
];
function bindTrend(viewEl) {
  const div = viewEl.querySelector('#trend');
  const label = viewEl.querySelector('#tLabel');
  let months = state.fitnessMonths || 3;
  let dataItems = [];
  const metaByKey = new Map(TREND_META.map((x) => [x[0], x]));
  // 自定义排序：读 localStorage，未设置则用默认顺序
  function loadOrder() {
    try {
      const o = JSON.parse(localStorage.getItem('trendOrder') || '[]');
      if (Array.isArray(o) && o.length && o.every((k) => metaByKey.has(k))) return o;
    } catch { /* ignore */ }
    return TREND_META.map((x) => x[0]);
  }
  let order = loadOrder();
  function saveOrder() { try { localStorage.setItem('trendOrder', JSON.stringify(order)); } catch { /* ignore */ } }
  function setDom() {
    let html = '';
    order.forEach((key, idx) => {
      const meta = metaByKey.get(key);
      if (!meta) return;
      const [k, name, color] = meta;
      const pt = (x) => (k === 'bmi' ? x.bmi : x[k]);
      const pts = dataItems.filter((x) => pt(x) != null).map((x) => ({ label: String(x.record_date || '').slice(5), value: pt(x) }));
      const ctx = pts.length >= 2 ? lineChart(pts, color) : `<div class="empty" style="padding:12px">暂无数据</div>`;
      const up = idx > 0 ? `<button class="t-btn" data-dir="-1" data-k="${key}" title="上移">↑</button>` : '';
      const down = idx < order.length - 1 ? `<button class="t-btn" data-dir="1" data-k="${key}" title="下移">↓</button>` : '';
      html += `<div class="chart-block" style="margin-top:10px">
        <div class="chart-title" style="display:flex;justify-content:space-between;align-items:center"><span>${name}</span><span style="display:flex;gap:2px">${up}${down}</span></div>${ctx}</div>`;
    });
    div.innerHTML = html;
    div.querySelectorAll('.t-btn').forEach((b) => {
      b.addEventListener('click', () => {
        const i = order.indexOf(b.dataset.k);
        const j = i + Number(b.dataset.dir);
        if (i < 0 || j < 0 || j >= order.length) return;
        [order[i], order[j]] = [order[j], order[i]];
        saveOrder();
        setDom();
      });
    });
  }
  function renderTrend() {
    state.fitnessMonths = months;
    label.textContent = months >= 120 ? '全部' : `近${months}个月`;
    api(`/api/fitness/body?months=${months}`).then((r) => {
      dataItems = (r.items || []).slice().reverse();
      setDom();
    }).catch((e) => { div.innerHTML = `<div class="empty">${esc(e.message)}</div>`; });
  }
  viewEl.querySelector('#tPrev').addEventListener('click', () => { months = Math.max(3, months - 3); renderTrend(); });
  viewEl.querySelector('#tNext').addEventListener('click', () => { months = Math.min(120, months + 3); renderTrend(); });
  renderTrend();
}
function lineChart(pts, color) {
  const W = 560, H = 140, P = 26;
  const vals = pts.map((p) => p.value);
  const min = Math.min(...vals), max = Math.max(...vals), range = max - min || 1;
  const x = (i) => P + i * (W - P * 2) / (pts.length - 1);
  const y = (v) => H - P - (v - min) / range * (H - P * 2);
  const line = pts.map((p, i) => `${x(i)},${y(p.value)}`).join(' ');
  const dots = pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.value)}" r="3" fill="${color}"><title>${esc(p.label)}: ${p.value}</title></circle>`).join('');
  const last = pts[pts.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" width="100%"><polyline points="${line}" fill="none" stroke="${color}" stroke-width="2" opacity=".85" stroke-linejoin="round"/>${dots}<text x="${x(pts.length - 1) - 10}" y="${Math.max(12, y(last.value) - 8)}" font-size="11" fill="${color}">${last.value}</text></svg>`;
}

// ---- 计划表单：排程四选一 ----
const REPEAT_OPTIONS = [['daily', '每日'], ['weekly', '每周'], ['interval', '间隔N天'], ['once', '单次']];
function openPlanModal(viewEl, plan = null) {
  const isEdit = !!plan;
  const slot = viewEl.querySelector('#modalSlot');
  const data = plan || { name: '', detail: '', color: 'green', repeat_type: 'daily', weekdays: '', interval_days: 3, start_date: '' };
  const rt = REPEAT_OPTIONS.map(([v, l]) => `<button type="button" class="rt-seg ${data.repeat_type === v ? 'on' : ''}" data-rt="${v}">${l}</button>`).join('');
  const wd = [0, 1, 2, 3, 4, 5, 6].map((d) => `<label class="wd-chip ${String(data.weekdays || '').split(',').includes(String(d)) ? 'on' : ''}" data-wd="${d}">${DOW[d]}</label>`).join('');
  const sws = [['green', '#30A46C'], ['red', '#E5484D'], ['blue', '#3B6EF5'], ['orange', '#F76B15'], ['purple', '#8E4EC6'], ['gray', '#9AA0A6']];
  const sw = sws.map(([name, hex]) => `<button type="button" class="sw ${data.color === name || data.color === hex ? 'on' : ''}" data-hex="${hex}" data-name="${name}" style="background:${hex}"></button>`).join('')
    + `<input type="color" id="fColorCustom" title="自定义颜色" style="width:34px;height:34px;border:none;padding:0;background:none;cursor:pointer" value="${COLOR_MAP[data.color] || data.color || '#30A46C'}">`;
  slot.innerHTML = `<div class="modal-mask" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px">
    <div class="card" style="width:100%;max-width:480px;margin:0;max-height:92vh;overflow-y:auto">
      <div class="card-head"><h2>${isEdit ? '编辑计划' : '添加计划'}</h2><button class="icon-btn" id="mClose"></button></div>
      <div style="display:flex;flex-direction:column;gap:12px">
        <div><label class="lb">计划名称</label><input id="fName" class="input" placeholder="如：打羽毛球、晨跑" maxlength="40" value="${esc(data.name)}"></div>
        <div><label class="lb">日期安排</label><div class="rt-row">${rt}</div></div>
        <div id="repeatFields">
          <div data-f="daily" class="rt-field ${data.repeat_type === 'daily' ? 'show' : ''}"><span class="rt-hint">每天均安排</span></div>
          <div data-f="weekly" class="rt-field ${data.repeat_type === 'weekly' ? 'show' : ''}"><div class="rt-hint">每周哪天安排（可多选）：</div><div class="wd-row">${wd}</div></div>
          <div data-f="interval" class="rt-field ${data.repeat_type === 'interval' ? 'show' : ''}">每 <input id="fInterval" type="number" min="1" max="365" class="input rt-in" value="${data.interval_days || 3}"> 天一次</div>
          <div data-f="once" class="rt-field ${data.repeat_type === 'once' ? 'show' : ''}">单次安排日期：<input id="fOnce" type="text" class="input datepicker" readonly maxlength="10" style="width:auto;margin-left:6px" value="${esc(data.start_date || '')}"></div>
        </div>
        <div><label class="lb">起始日期（周/间隔基准，可改）</label><input id="fBase" type="text" class="input datepicker" readonly value="${esc(data.start_date || '')}"></div>
        <div><label class="lb">说明 / 目标（可选）</label><input id="fDetail" class="input" maxlength="120" value="${esc(data.detail || '')}" placeholder="如：每天 3 组 · 20 个"></div>
        <div><label class="lb">配色</label>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            ${sw}
            <input id="fColor" type="hidden" value="${COLOR_MAP[data.color] ? data.color : (data.color || 'green')}">
          </div>
        </div>
        <div id="mErr" style="color:var(--red);font-size:13px;min-height:12px"></div>
        <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn" id="mCancel">取消</button><button class="btn btn-primary" id="mSave">${isEdit ? '保存' : '添加'}</button></div>
      </div>
    </div></div>`;
  const close = () => { slot.innerHTML = ''; };
  slot.querySelector('#mClose').innerHTML = SVG.close;
  slot.querySelector('#mClose').addEventListener('click', close);
  slot.querySelector('#mCancel').addEventListener('click', close);
  toPicker(slot.querySelector('#fBase'));
  toPicker(slot.querySelector('#fOnce'));
  let rtVal = data.repeat_type;
  viewEl.querySelectorAll('#modalSlot').forEach;
  slot.querySelector('.rt-row').addEventListener('click', (e) => {
    const s = e.target.closest('.rt-seg'); if (!s) return;
    slot.querySelectorAll('.rt-seg').forEach((x) => x.classList.toggle('on', x === s));
    rtVal = s.dataset.rt;
    slot.querySelectorAll('.rt-field').forEach((f) => f.classList.toggle('show', f.dataset.f === rtVal));
  });
  slot.querySelector('.wd-row') && slot.querySelector('.wd-row').addEventListener('click', (e) => { const c = e.target.closest('.wd-chip'); if (c) c.classList.toggle('on'); });
  // 色盘：点预设 / 自定义色
  slot.querySelectorAll('.sw').forEach((b) => b.addEventListener('click', () => {
    slot.querySelectorAll('.sw').forEach((x) => x.classList.toggle('on', x === b));
    slot.querySelector('#fColor').value = b.dataset.name;
    slot.querySelector('#fColorCustom').value = b.dataset.hex;
  }));
  slot.querySelector('#fColorCustom').addEventListener('input', (e) => {
    slot.querySelectorAll('.sw').forEach((x) => x.classList.remove('on'));
    slot.querySelector('#fColor').value = e.target.value;
  });
  slot.querySelector('#mSave').addEventListener('click', async () => {
    const start_date = rtVal === 'once' ? slot.querySelector('#fOnce').value : slot.querySelector('#fBase').value;
    const body = {
      name: slot.querySelector('#fName').value, detail: slot.querySelector('#fDetail').value, color: slot.querySelector('#fColor').value,
      repeat_type: rtVal,
      weekdays: rtVal === 'weekly' ? Array.from(slot.querySelectorAll('.wd-chip.on')).map((c) => c.dataset.wd).join(',') : '',
      interval_days: rtVal === 'interval' ? slot.querySelector('#fInterval').value : data.interval_days,
      start_date,
    };
    const errEl = slot.querySelector('#mErr'); errEl.textContent = '';
    try {
      if (isEdit) await api(`/api/fitness/plans/${plan.id}`, { method: 'PATCH', body });
      else await api('/api/fitness/plans', { method: 'POST', body });
      toast(isEdit ? '已保存' : '已添加'); close(); await reload();
    } catch (e) { errEl.textContent = e.message; }
  });
  slot.querySelector('#fName').focus();
}

// ---- 身体数据录入（全字段可选填） ----
function openBodyModal(viewEl, rec = null) {
  const slot = viewEl.querySelector('#modalSlot');
  const isNew = !rec;
  const defaultH = state.fitnessFirstHeight != null ? state.fitnessFirstHeight : '';
  const data = rec || { record_date: state.fitnessToday || '', height_cm: defaultH, note: '' };
  const half = Math.ceil(BODY_META.length / 2);
  const inputsL = BODY_META.slice(0, half).map(([k, lb]) => `<div><label class="lb">${lb}</label><input class="input bf" data-k="${k}" type="number" step="any" value="${data[k] != null ? data[k] : ''}"></div>`).join('');
  const inputsR = BODY_META.slice(half).map(([k, lb]) => `<div><label class="lb">${lb}</label><input class="input bf" data-k="${k}" type="number" step="any" value="${data[k] != null ? data[k] : ''}"></div>`).join('');
  slot.innerHTML = `<div class="modal-mask" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px">
    <div class="card" style="width:100%;max-width:520px;margin:0;max-height:92vh;overflow-y:auto">
      <div class="card-head"><h2>记录身体数据 ${rec ? '· 编辑' : ''}</h2><button class="icon-btn" id="mClose"></button></div>
      <div style="display:flex;flex-direction:column;gap:12px">
        <div><label class="lb">日期</label><input id="fDate" type="text" class="input datepicker" readonly value="${esc(data.record_date || '')}"></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">${inputsL}${inputsR}</div>
        <div><label class="lb">备注（可选）</label><input id="fNote" class="input" maxlength="200" value="${esc(data.note || '')}"></div>
        <div style="font-size:12px;color:var(--text-3)">BMI 与体脂分级会自动测算。</div>
        <div id="mErr" style="color:var(--red);font-size:13px;min-height:12px"></div>
        <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn" id="mCancel">取消</button><button class="btn btn-primary" id="mSave">保存</button></div>
      </div>
    </div></div>`;
  const close = () => { slot.innerHTML = ''; };
  slot.querySelector('#mClose').innerHTML = SVG.close;
  slot.querySelector('#mClose').addEventListener('click', close);
  slot.querySelector('#mCancel').addEventListener('click', close);
  toPicker(slot.querySelector('#fDate'));
  slot.querySelector('#mSave').addEventListener('click', async () => {
    const body = { record_date: slot.querySelector('#fDate').value, note: slot.querySelector('#fNote').value };
    slot.querySelectorAll('.bf').forEach((i) => { body[i.dataset.k] = i.value; });
    const errEl = slot.querySelector('#mErr'); errEl.textContent = '';
    if (!body.record_date) { errEl.textContent = '请选择日期'; return; }
    try { const r = await api('/api/fitness/body', { method: 'POST', body }); toast(r.bmi != null ? `已保存，BMI ${r.bmi}` : '已保存'); close(); await reload(); }
    catch (e) { errEl.textContent = e.message; }
  });
}

// 身体历史：按年份 + 月份分类切换
function renderHistory(viewEl) {
  const yearsEl = viewEl.querySelector('#histYears');
  const listEl = viewEl.querySelector('#histList');
  if (!yearsEl || !listEl) return;
  const items = state.fitnessBody || [];
  if (!items.length) return;
  const byYear = {};
  items.forEach((r) => { const y = String(r.record_date || '').slice(0, 4) || '?'; (byYear[y] = byYear[y] || []).push(r); });
  const years = Object.keys(byYear).sort((a, b) => +b - +a);
  let activeYear = state.histYear && byYear[state.histYear] ? state.histYear : years[0];
  const render = () => {
    state.histYear = activeYear;
    yearsEl.innerHTML = years.map((y) => `<button type="button" class="yr-chip ${y === activeYear ? 'on' : ''}" data-yr="${y}">${y}</button>`).join('');
    const recs = byYear[activeYear] || [];
    const byM = {};
    recs.forEach((r) => { const ym = r.record_date.slice(0, 7); (byM[ym] = byM[ym] || []).push(r); });
    const months = Object.keys(byM).sort((a, b) => (b < a ? -1 : b > a ? 1 : 0));
    listEl.innerHTML = months.map((ym) => {
      const rows = byM[ym].map((r) => `<div class="hist-item">${esc(r.record_date)}${r.bmi != null ? ` · BMI ${r.bmi}` : ''}<span>
        <button class="icon-btn" data-bedit="${r.id}" title="编辑"></button>
        <button class="icon-btn icon-del" data-bdel="${r.id}" title="删除"></button></span></div>`).join('');
      return `<div class="hist-month"><div class="hm-title">${ym}</div>${rows}</div>`;
    }).join('');
    yearsEl.querySelectorAll('[data-yr]').forEach((b) => b.addEventListener('click', () => { activeYear = b.dataset.yr; render(); }));
    listEl.querySelectorAll('[data-bedit]').forEach((b) => {
      b.innerHTML = SVG.edit;
      b.addEventListener('click', () => { const r = (byYear[activeYear] || []).find((x) => x.id === Number(b.dataset.bedit)); if (r) openBodyModal(viewEl, r); });
    });
    listEl.querySelectorAll('[data-bdel]').forEach((b) => {
      b.innerHTML = SVG.trash;
      b.addEventListener('click', async () => {
        const r = (byYear[activeYear] || []).find((x) => x.id === Number(b.dataset.bdel));
        if (!r) return;
        if (!await confirmDialog({ message: `删除 ${r.record_date} 的身体记录？` })) return;
        try { await api(`/api/fitness/body/${r.id}`, { method: 'DELETE' }); toast('已删除'); await reload(); } catch (e) { err(e.message); }
      });
    });
  };
  render();
}