'use strict';

// 家庭·健康：成员 / 就诊 / 用药 / 疫苗 / 保险
// 路由：#/health、#/health/person/:id/:tab
// 就诊的复诊日期、疫苗的下次接种日期会自动生成日程事项（后端 lib/family.js）
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { today, diffDays } from '../util/date.js';
import { cnLunarDate, lunarMonthDays } from '../util/lunar.js';
import { statCard } from '../components/statCard.js';
import { toast, err } from '../components/toast.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { toPicker } from '../components/datepicker.js';
import { icon } from '../icons.js';

const refresh = () => window.__zj && window.__zj.refreshAll();
const ymd = (s) => (s ? String(s).slice(0, 10) : '');

const TABS = [
  ['overview', '概览'],
  ['visits', '就诊'],
  ['meds', '用药'],
  ['vaccines', '疫苗'],
  ['conditions', '慢病'],
  ['allergies', '过敏'],
  ['observations', '观察'],
  ['insurance', '保险'],
];

const KIND_LABEL = {
  visits: '就诊', meds: '用药', vaccines: '疫苗', insurance: '保险',
  conditions: '慢病', allergies: '过敏', observations: '观察',
};
const CONDITION_STATUS = { ACTIVE: '治疗中', MANAGED: '已控制', RESOLVED: '已痊愈' };
const ALLERGY_LEVEL = { MILD: '轻微', MODERATE: '中度', SEVERE: '严重' };

function yuan(cents) {
  if (cents === null || cents === undefined || cents === '') return '—';
  return '¥' + (Number(cents) / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function ageOf(birthday) {
  if (!birthday) return '';
  const y = Number(String(birthday).slice(0, 4));
  if (!y) return '';
  return `${new Date().getFullYear() - y} 岁`;
}

// 农历生日的展示文本（公历生日直接显示日期）
function birthdayText(p) {
  if (!p.birthday) return '';
  const mm = Number(String(p.birthday).slice(5, 7));
  const dd = Number(String(p.birthday).slice(8, 10));
  if (p.birthday_type === 'lunar') return `农历 ${cnLunarDate(mm, dd)}`;
  return String(p.birthday).slice(0, 10);
}

function dayLeft(dateStr) {
  if (!dateStr) return '';
  const n = diffDays(today(), dateStr);
  if (n < 0) return `已超期 ${-n} 天`;
  if (n === 0) return '今天';
  return `还剩 ${n} 天`;
}

function cutTxt(s, n = 24) {
  const t = String(s || '').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

export async function load(params = {}) {
  if (params.personId) {
    const [person, providers] = await Promise.all([
      api(`/api/health-people/${params.personId}`),
      api('/api/home/providers').catch(() => []),
    ]);
    state.healthPerson = person;
    state.healthProviders = providers;
    return;
  }
  const r = await api('/api/health-people');
  state.healthToday = r.today;
  state.healthPeople = r.people || [];
}

export function render(viewEl, params = {}) {
  if (params.personId) { renderPerson(viewEl, params); return; }

  const people = state.healthPeople || [];
  viewEl.innerHTML = `
    <div class="wk-pagehead">
      <div class="wk-ic">${icon('heart', { size: 24 })}</div>
      <div>
        <div class="wk-tit">健康记录</div>
        <div class="wk-desc">家人和宠物的就诊、用药、疫苗与保险</div>
      </div>
      <div class="wk-ops">
        <button class="btn btn-primary btn-sm" data-add-person>${icon('plus', { size: 15, stroke: 2 })}添加成员</button>
      </div>
    </div>
    <div class="wk-stat-row">
      ${statCard(icon('users', { size: 15, stroke: 1.8 }), '#3B6EF5', people.length, '个', '成员与宠物', '')}
      ${statCard(icon('cal', { size: 15, stroke: 1.8 }), '#D97706', people.filter((p) => p.next_date).length, '', '有待办日期', '复诊 / 疫苗')}
      ${statCard(icon('heart', { size: 15, stroke: 1.8 }), '#D6336C', people.reduce((s, p) => s + (p.active_meds || 0), 0), '', '在服用药物', '仅家人')}
      ${statCard(icon('file', { size: 15, stroke: 1.8 }), '#6B8E23', people.reduce((s, p) => s + (p.visit_count || 0), 0), '', '累计就诊', '')}
    </div>
    ${people.length ? `<div class="health-grid">${people.map((p) => {
      const isPet = p.kind === 'pet';
      const color = isPet ? '#D97706' : '#D6336C';
      const href = `#/health/person/${p.id}/overview`;
      const metaParts = [];
      if (p.birthday) metaParts.push(p.birthday_type === 'lunar' ? birthdayText(p) : `${p.birthday}（${ageOf(p.birthday)}）`);
      if (!isPet && p.sex) metaParts.push(esc(p.sex));
      if (!isPet && p.blood_type) metaParts.push(`${esc(p.blood_type)} 型`);
      const meta = metaParts.join(' · ') || '基础资料待补充';
      const stats = [];
      stats.push([p.visit_count || 0, '就诊次数']);
      if (!isPet) stats.push([p.active_meds || 0, '在用药']);
      stats.push([p.vaccine_count || 0, '疫苗针数']);
      const tags = [];
      if (p.allergies) tags.push(`<span class="hc-tag hc-tag-warn">${icon('alert', { size: 12, stroke: 2 })}过敏 · ${esc(cutTxt(p.allergies, 20))}</span>`);
      if (p.chronic) tags.push(`<span class="hc-tag hc-tag-chronic">${icon('heart', { size: 12, stroke: 2 })}慢病 · ${esc(cutTxt(p.chronic, 20))}</span>`);
      if (!tags.length) tags.push(`<span class="hc-tag hc-tag-muted">${isPet ? '过敏 / 慢病未登记' : '过敏史 / 慢病未登记'}</span>`);
      return `
      <a class="health-card" href="${href}" style="--hc:${color}">
        <div class="hc-head">
          <span class="hc-avatar">${icon(isPet ? 'heart' : 'user', { size: 26 })}</span>
          <div class="hc-title">
            <div class="hc-name">${esc(p.name)}<span class="hc-badge">${isPet ? `宠物${p.relation ? ' · ' + esc(p.relation) : ''}` : esc(p.relation || '家人')}</span></div>
            <div class="hc-sub">${meta}</div>
          </div>
          <span class="hc-arrow">${icon('chevR', { size: 18 })}</span>
        </div>
        <div class="hc-stats" style="grid-template-columns:repeat(${stats.length}, minmax(0, 1fr))">
          ${stats.map(([num, label]) => `<div class="hc-stat"><b>${num}</b><span>${label}</span></div>`).join('')}
        </div>
        ${p.next_date
          ? `<div class="hc-next"><span class="hc-next-ic">${icon('cal', { size: 16 })}</span><div><b>${esc(p.next_label || '最近安排')}</b><small>${ymd(p.next_date)} · ${dayLeft(p.next_date)}</small></div></div>`
          : `<div class="hc-next is-empty"><span class="hc-next-ic">${icon('cal', { size: 16 })}</span><span>暂无复诊 / 接种 / 缴费安排</span></div>`}
        <div class="hc-tags">${tags.join('')}</div>
        ${p.note ? `<div class="hc-note">${esc(cutTxt(p.note, 60))}</div>` : ''}
        <div class="hc-foot">查看健康档案 ${icon('chevR', { size: 14 })}</div>
      </a>`;
    }).join('')}</div>` : '<div class="card"><div class="empty">还没有家庭成员，点击右上角「添加成员」开始记录</div></div>'}`;

  bindList(viewEl);
}

// ---------- 成员页 ----------
function renderPerson(viewEl, params) {
  const data = state.healthPerson;
  if (!data || !data.person) { viewEl.innerHTML = '<div class="card"><div class="empty">成员不存在或已删除</div></div>'; return; }
  const p = data.person;
  const tab = params.tab || 'overview';
  const isPet = p.kind === 'pet';
  const color = isPet ? '#D97706' : '#D6336C';

  viewEl.innerHTML = `
    <div class="wk-pagehead">
      <div class="wk-ic">${icon(isPet ? 'heart' : 'user', { size: 24 })}</div>
      <div>
        <div class="wk-tit">${esc(p.name)}</div>
        <div class="wk-desc">${[isPet ? '宠物' : '', p.relation, p.birthday ? ageOf(p.birthday) : ''].filter(Boolean).join(' · ') || '家庭成员'}</div>
      </div>
      <div class="wk-ops">
        <a class="btn btn-sm" href="#/health">${icon('back', { size: 14 })}返回列表</a>
        <button class="btn btn-sm" data-edit-person="${p.id}">${icon('edit', { size: 14 })}编辑资料</button>
        <button class="btn btn-sm btn-danger" data-del-person="${p.id}">${icon('trash', { size: 14 })}删除</button>
      </div>
    </div>
    <div class="wk-tabs">
      ${TABS.map(([k, label]) => `<a class="wk-tab ${tab === k ? 'on' : ''}" href="#/health/person/${p.id}/${k}">${label}</a>`).join('')}
    </div>
    <div id="hBody"></div>`;

  const body = viewEl.querySelector('#hBody');
  if (tab === 'visits') body.innerHTML = renderKind('visits', data.visits, p.id);
  else if (tab === 'meds') body.innerHTML = renderKind('meds', data.meds, p.id);
  else if (tab === 'vaccines') body.innerHTML = renderKind('vaccines', data.vaccines, p.id);
  else if (tab === 'conditions') body.innerHTML = renderSimpleKind('conditions', data.conditions, p.id);
  else if (tab === 'allergies') body.innerHTML = renderSimpleKind('allergies', data.allergies, p.id);
  else if (tab === 'observations') body.innerHTML = renderSimpleKind('observations', data.observations, p.id);
  else if (tab === 'insurance') body.innerHTML = renderInsurance(data, p.id);
  else body.innerHTML = renderPersonOverview(data);

  bindPerson(viewEl, body);
}

function renderPersonOverview(data) {
  const p = data.person;
  const info = [
    ['关系', p.relation || '—'],
    ['生日', p.birthday
      ? (p.birthday_type === 'lunar'
        ? `${birthdayText(p)}（${String(p.birthday).slice(0, 4)} 年生）`
        : `${p.birthday}（${ageOf(p.birthday)}）`)
      : '—'],
    ['性别', p.sex || '—'],
    ['血型', p.blood_type ? `${p.blood_type} 型` : '—'],
    ['过敏史', p.allergies || '—'],
    ['慢性病', p.chronic || '—'],
  ];
  const nexts = [];
  (data.visits || []).forEach((v) => { if (v.next_date && v.next_date >= today()) nexts.push({ date: v.next_date, text: `复诊 · ${v.hospital || '医院'}` }); });
  (data.vaccines || []).forEach((v) => { if (v.next_date && v.next_date >= today()) nexts.push({ date: v.next_date, text: `接种 · ${v.name}` }); });
  nexts.sort((a, b) => a.date.localeCompare(b.date));

  return `
    <div class="card">
      <div class="card-head"><h2>基础资料</h2></div>
      <div class="card-body">
        <div class="fam-info">${info.map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join('')}</div>
        ${p.note ? `<div class="fam-note">${esc(p.note)}</div>` : ''}
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h2>近期安排</h2><span class="fam-count">${nexts.length} 条</span></div>
      <div class="card-body">${nexts.length ? nexts.map((n) => `
        <div class="fam-row">
          <span class="fam-dot" style="background:var(--orange)"></span>
          <div class="fam-row-main"><div class="fam-row-title">${esc(n.text)}</div>
            <div class="fam-row-meta">${ymd(n.date)} · ${dayLeft(n.date)}</div></div>
        </div>`).join('') : '<div class="empty">暂无待办安排（复诊日期、下次接种会自动生成日程事项）</div>'}</div>
    </div>`;
}

// ---------- 各记录类型列表 ----------
function renderKind(kind, rows, personId) {
  const list = rows || [];
  const btn = `<button class="btn btn-sm" data-add-kind="${kind}" data-person="${personId}">${icon('plus', { size: 14 })}添加${KIND_LABEL[kind]}</button>`;
  if (!list.length) return `<div class="card"><div class="card-head"><h2>${KIND_LABEL[kind]}记录</h2>${btn}</div><div class="empty">暂无${KIND_LABEL[kind]}记录</div></div>`;

  const line = (r) => {
    if (kind === 'visits') {
      return rowOf(r.id, kind, `${r.date ? ymd(r.date) : '未填日期'} · ${r.hospital || '医院'}${r.department ? ' ' + r.department : ''}`, [r.doctor, r.diagnosis].filter(Boolean).join(' · '), r.next_date ? `复诊 ${ymd(r.next_date)}` : '', yuan(r.cost_cents));
    }
    if (kind === 'meds') {
      return rowOf(r.id, kind, `${r.name}${r.dose ? ' · ' + r.dose : ''}`, [r.frequency, r.start_date ? `${r.start_date} 起` : '', r.end_date ? `至 ${r.end_date}` : ''].filter(Boolean).join(' · '), r.active ? '在服用' : '已停用', '');
    }
    if (kind === 'vaccines') {
      return rowOf(r.id, kind, `${r.name}${r.dose_no ? ' · ' + r.dose_no : ''}`, r.date ? ymd(r.date) : '', r.next_date ? `下次 ${ymd(r.next_date)}` : '', '');
    }
    return rowOf(r.id, kind, `${r.type || '保险'}${r.provider ? ' · ' + r.provider : ''}`, [r.policy_no ? `保单 ${r.policy_no}` : '', r.end_date ? `至 ${r.end_date}` : ''].filter(Boolean).join(' · '), '', yuan(r.amount_cents));
  };

  return `<div class="card"><div class="card-head"><h2>${KIND_LABEL[kind]}记录</h2>${btn}</div>
    <div class="card-body">${list.map(line).join('')}</div></div>`;
}

// 慢病 / 过敏 / 观察：结构与普通记录一致
function renderSimpleKind(kind, rows, personId) {
  const list = rows || [];
  const btn = `<button class="btn btn-sm" data-add-kind="${kind}" data-person="${personId}">${icon('plus', { size: 14 })}添加${KIND_LABEL[kind]}</button>`;
  if (!list.length) return `<div class="card"><div class="card-head"><h2>${KIND_LABEL[kind]}记录</h2>${btn}</div><div class="empty">暂无${KIND_LABEL[kind]}记录</div></div>`;
  const line = (r) => {
    if (kind === 'conditions') {
      return rowOf(r.id, kind, r.name,
        [r.diagnosed_date ? `确诊 ${r.diagnosed_date}` : '', r.resolved_date ? `痊愈 ${r.resolved_date}` : '', r.notes || ''].filter(Boolean).join(' · '),
        CONDITION_STATUS[r.status] || r.status || '', '');
    }
    if (kind === 'allergies') {
      return rowOf(r.id, kind, r.substance,
        [r.reaction || '', r.notes || ''].filter(Boolean).join(' · '),
        ALLERGY_LEVEL[r.severity] || r.severity || '', '');
    }
    return rowOf(r.id, kind, `${r.type} · ${r.date}${r.time ? ' ' + r.time : ''}`,
      [r.severity != null ? `严重度 ${r.severity}` : '', r.duration_minutes ? `${r.duration_minutes} 分钟` : '', r.tags || '', r.notes || ''].filter(Boolean).join(' · '),
      '', '');
  };
  return `<div class="card"><div class="card-head"><h2>${KIND_LABEL[kind]}记录</h2>${btn}</div>
    <div class="card-body">${list.map(line).join('')}</div></div>`;
}

function rowOf(id, kind, title, meta, tail, amount) {
  return `<div class="fam-row">
    <div class="fam-row-main">
      <div class="fam-row-title">${esc(title)}${tail ? ` <span class="fam-dim">${esc(tail)}</span>` : ''}</div>
      ${meta ? `<div class="fam-row-meta">${esc(meta)}</div>` : ''}
    </div>
    ${amount ? `<b class="fam-amount">${amount}</b>` : ''}
    <button class="icon-btn" data-edit-kind="${id}" data-kind="${kind}" title="编辑">${icon('edit', { size: 16 })}</button>
    <button class="icon-btn icon-del" data-del-kind="${id}" data-kind="${kind}" title="删除">${icon('trash', { size: 16 })}</button>
  </div>`;
}

// ---------- 保险（保单 + 定期缴费 + 缴费流水） ----------
function renderInsurance(data, personId) {
  const policies = data.insurance || [];
  const premiums = data.premiums || [];
  const payments = data.payments || [];

  const policyCard = `<div class="card">
    <div class="card-head"><h2>保单</h2>
      <button class="btn btn-sm" data-add-kind="insurance" data-person="${personId}">${icon('plus', { size: 14 })}添加保单</button></div>
    <div class="card-body">${policies.length ? policies.map((r) => rowOf(r.id, 'insurance',
      `${r.type || '保险'}${r.provider ? ' · ' + r.provider : ''}`,
      [r.policy_no ? `保单 ${r.policy_no}` : '', r.end_date ? `至 ${r.end_date}` : ''].filter(Boolean).join(' · '), '', yuan(r.amount_cents))).join('')
      : '<div class="empty">暂无保单</div>'}</div>
  </div>`;

  const premiumCard = `<div class="card">
    <div class="card-head"><h2>定期缴费提醒</h2>
      <button class="btn btn-sm" data-add-premium="${personId}">${icon('plus', { size: 14 })}添加缴费提醒</button></div>
    <div class="card-body">${premiums.length ? premiums.map((r) => {
      const left = r.next_date ? diffDays(today(), r.next_date) : null;
      const tail = !r.active ? '<span class="badge gray">已停用</span>'
        : left == null ? ''
        : left < 0 ? `<span class="badge" style="border-color:var(--red);color:var(--red)">已超期 ${-left} 天</span>`
        : `<span class="badge blue">还剩 ${left} 天</span>`;
      return `<div class="fam-row ${r.active ? '' : 'is-off'}">
        <div class="fam-row-main">
          <div class="fam-row-title">${esc(r.name)} ${tail}</div>
          <div class="fam-row-meta">下次 ${r.next_date ? ymd(r.next_date) : '—'}${r.amount_cents != null ? ` · ${yuan(r.amount_cents)}` : ''} · 每 ${r.interval_days} 天${r.note ? ` · ${esc(r.note)}` : ''}</div>
        </div>
        <button class="icon-btn" data-pay-premium="${r.id}" title="记一次缴费">${icon('check', { size: 16, stroke: 2.2 })}</button>
        <button class="icon-btn" data-edit-premium="${r.id}" title="编辑">${icon('edit', { size: 16 })}</button>
        <button class="icon-btn icon-del" data-del-premium="${r.id}" title="删除">${icon('trash', { size: 16 })}</button>
      </div>`;
    }).join('') : '<div class="empty">年缴 / 月缴的长期保险加在这里，到期会进日程和顶部提醒</div>'}</div>
  </div>`;

  const paymentCard = `<div class="card">
    <div class="card-head"><h2>缴费流水</h2><span class="fam-count">${payments.length} 笔</span></div>
    <div class="card-body">${payments.length ? payments.map((r) => `
      <div class="fam-row">
        <div class="fam-row-main">
          <div class="fam-row-title">${esc(r.premium_name)}</div>
          <div class="fam-row-meta">${ymd(r.pay_date)}${r.note ? ` · ${esc(r.note)}` : ''}</div>
        </div>
        <b class="fam-amount">${yuan(r.amount_cents)}</b>
        <button class="icon-btn icon-del" data-del-payment="${r.id}" title="删除">${icon('trash', { size: 16 })}</button>
      </div>`).join('') : '<div class="empty">还没有缴费记录</div>'}</div>
  </div>`;

  return `${policyCard}${premiumCard}${paymentCard}`;
}

// ---------- 事件 ----------
function bindList(viewEl) {
  viewEl.querySelectorAll('[data-add-person]').forEach((b) => b.addEventListener('click', async () => {
    personModal(null, async () => { await load({}); refresh(); });
  }));
}

function bindPerson(viewEl, body, detail) {
  const root = body || viewEl;
  const data = detail || state.healthPerson || {};
  const after = async () => { await load(state.route.params); refresh(); };

  root.querySelectorAll('[data-add-kind]').forEach((b) => b.addEventListener('click', () => {
    kindModal(b.dataset.addKind, Number(b.dataset.person), null, after);
  }));
  root.querySelectorAll('[data-edit-kind]').forEach((b) => b.addEventListener('click', () => {
    const kind = b.dataset.kind;
    const row = (data[kind] || []).find((x) => x.id === Number(b.dataset.editKind));
    if (row) kindModal(kind, data.person.id, row, after);
  }));
  root.querySelectorAll('[data-del-kind]').forEach((b) => b.addEventListener('click', async () => {
    if (!await confirmDialog({ title: '删除记录', message: `确定删除这条${KIND_LABEL[b.dataset.kind]}记录？` })) return;
    try {
      await api(`/api/health/${b.dataset.kind}/${b.dataset.delKind}`, { method: 'DELETE' });
      toast('已删除'); await after();
    } catch (e) { err(e.message); }
  }));

  // 保险定期缴费
  const premiumOf = (id) => (data.premiums || []).find((r) => r.id === Number(id));
  root.querySelectorAll('[data-add-premium]').forEach((b) => b.addEventListener('click', () => {
    premiumModal(Number(b.dataset.addPremium), null, after);
  }));
  root.querySelectorAll('[data-edit-premium]').forEach((b) => b.addEventListener('click', () => {
    const r = premiumOf(b.dataset.editPremium);
    if (r) premiumModal(r.person_id, r, after);
  }));
  root.querySelectorAll('[data-del-premium]').forEach((b) => b.addEventListener('click', async () => {
    const r = premiumOf(b.dataset.delPremium);
    if (!await confirmDialog({ title: '删除缴费提醒', message: `确定删除「${r ? r.name : ''}」？已生成的日程提醒和缴费流水都会一起删除。` })) return;
    try { await api(`/api/insurance-premiums/${b.dataset.delPremium}`, { method: 'DELETE' }); toast('已删除'); await after(); } catch (e) { err(e.message); }
  }));
  root.querySelectorAll('[data-pay-premium]').forEach((b) => b.addEventListener('click', () => {
    const r = premiumOf(b.dataset.payPremium);
    if (r) payPremiumModal(r, after);
  }));
  root.querySelectorAll('[data-del-payment]').forEach((b) => b.addEventListener('click', async () => {
    if (!await confirmDialog({ title: '删除缴费记录', message: '确定删除这条缴费流水？' })) return;
    try { await api(`/api/insurance-payments/${b.dataset.delPayment}`, { method: 'DELETE' }); toast('已删除'); await after(); } catch (e) { err(e.message); }
  }));

  const isPet = data.person && data.person.kind === 'pet';
  // 编辑 / 删除按钮在页头，不在正文 body 里，必须从整个视图查找（否则点了没反应）
  const editBtn = viewEl.querySelector('[data-edit-person]');
  if (editBtn) editBtn.addEventListener('click', () => personModal(data.person, after));
  const delBtn = viewEl.querySelector('[data-del-person]');
  if (delBtn) delBtn.addEventListener('click', async () => {
    const what = isPet ? '宠物' : '成员';
    if (!await confirmDialog({ title: `删除${what}`, message: `确定删除「${data.person.name}」及其全部${isPet ? '就诊、疫苗' : '健康'}记录？对应日程事项也会移除。` })) return;
    try {
      await api(`/api/health-people/${data.person.id}`, { method: 'DELETE' });
      toast('已删除');
      location.hash = '#/health';
    } catch (e) { err(e.message); }
  });
}

// ---------- 表单 ----------
const field = (label, html) => `<div class="form-row"><label>${label}</label>${html}</div>`;
const textInput = (name, value, placeholder = '') =>
  `<input class="input" data-f="${name}" value="${esc(value ?? '')}" placeholder="${esc(placeholder)}">`;
const dateInput = (name, value) => `<input class="input" data-f="${name}" data-date value="${esc(value ?? '')}" placeholder="YYYY-MM-DD">`;
const moneyInput = (name, cents) =>
  `<input class="input" data-f="${name}" type="number" step="0.01" value="${cents != null ? (cents / 100).toFixed(2) : ''}" placeholder="元">`;
const textArea = (name, value) => `<textarea class="input" data-f="${name}" rows="2">${esc(value ?? '')}</textarea>`;

function attachPickers(el) { el.querySelectorAll('[data-date]').forEach((i) => toPicker(i)); }
function fv(el, name) { const i = el.querySelector(`[data-f="${name}"]`); return i ? String(i.value || '').trim() : ''; }
function intOf(v) { if (v === '' || v === null || v === undefined) return null; const n = Number(v); return Number.isFinite(n) ? Math.round(n) : null; }
function centsOf(v) { if (v === '' || v === null || v === undefined) return null; const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) : null; }

function personModal(person, after) {
  const p = person || {};
  let bodyEl = null;
  const isLunar = p.birthday_type === 'lunar';
  const bY = p.birthday ? Number(String(p.birthday).slice(0, 4)) : 1990;
  const bM = p.birthday ? Number(String(p.birthday).slice(5, 7)) : 1;
  const bD = p.birthday ? Number(String(p.birthday).slice(8, 10)) : 1;
  const years = [];
  for (let y = new Date().getFullYear(); y >= 1900; y--) years.push(y);
  const monthOpts = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊']
    .map((name, i) => `<option value="${i + 1}" ${bM === i + 1 ? 'selected' : ''}>${name}月</option>`).join('');
  const dayOpts = Array.from({ length: 30 }, (_, i) => `<option value="${i + 1}" ${bD === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('');

  openModal({
    title: person ? '编辑成员资料' : '添加家庭成员',
    width: 560,
    body: `<div class="form-grid">
      ${field('姓名', textInput('name', p.name, '如：妈妈'))}
      ${field('关系', textInput('relation', p.relation, '如：本人 / 配偶 / 子女'))}
      ${field('生日类型', `<select class="input" data-f="birthday_type">
        <option value="solar" ${isLunar ? '' : 'selected'}>公历</option>
        <option value="lunar" ${isLunar ? 'selected' : ''}>农历</option>
      </select>`)}
      <div data-bday-solar style="${isLunar ? 'display:none' : ''}">${field('生日（公历）', dateInput('birthday', isLunar ? '' : p.birthday))}</div>
      <div class="form-row" data-bday-lunar style="${isLunar ? '' : 'display:none'}">
        <label>农历生日（按每年农历月日循环）</label>
        <div style="display:flex;gap:6px">
          <select class="input" data-f="lunar_year" title="出生农历年（用于算年龄）">${years.map((y) => `<option value="${y}" ${bY === y ? 'selected' : ''}>${y} 年</option>`).join('')}</select>
          <select class="input" data-f="lunar_month">${monthOpts}</select>
          <select class="input" data-f="lunar_day">${dayOpts}</select>
        </div>
      </div>
      ${field('性别', textInput('sex', p.sex, '男 / 女'))}
      <div class="form-row"><label>血型</label>${textInput('blood_type', p.blood_type, 'A / B / O / AB')}</div>
      ${field('过敏史', textInput('allergies', p.allergies, '如：青霉素'))}
      <div class="form-row">
        <label>类型</label>
        <label class="switch">
          <input type="checkbox" data-kind-pet ${p.kind === 'pet' ? 'checked' : ''}>
          <span class="slider"></span>
          <span class="switch-label">这是宠物</span>
        </label>
      </div>
      <div class="form-row" style="grid-column:1/-1"><label>慢性病</label>${textInput('chronic', p.chronic, '如：高血压')}</div>
      <div class="form-row" style="grid-column:1/-1"><label>备注</label>${textArea('note', p.note)}</div>
    </div>`,
    onMount: (el) => {
      bodyEl = el;
      attachPickers(el);
      const typeSel = el.querySelector('[data-f="birthday_type"]');
      const solarBox = el.querySelector('[data-bday-solar]');
      const lunarBox = el.querySelector('[data-bday-lunar]');
      const ySel = el.querySelector('[data-f="lunar_year"]');
      const mSel = el.querySelector('[data-f="lunar_month"]');
      const dSel = el.querySelector('[data-f="lunar_day"]');
      const syncDays = () => {
        const max = lunarMonthDays(Number(ySel.value), Number(mSel.value));
        const cur = Number(dSel.value) || 1;
        dSel.innerHTML = Array.from({ length: max }, (_, i) => `<option value="${i + 1}" ${cur === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('');
      };
      typeSel.addEventListener('change', () => {
        const lunarOn = typeSel.value === 'lunar';
        solarBox.style.display = lunarOn ? 'none' : '';
        lunarBox.style.display = lunarOn ? '' : 'none';
        if (lunarOn) syncDays();
      });
      ySel.addEventListener('change', syncDays);
      mSel.addEventListener('change', syncDays);

      // 宠物开关：只换关系/性别的示例文案（血型等字段宠物同样要填，不能隐藏）
      const petBox = el.querySelector('[data-kind-pet]');
      const relInput = el.querySelector('[data-f="relation"]');
      const sexInput = el.querySelector('[data-f="sex"]');
      const syncPet = () => {
        const pet = petBox.checked;
        if (relInput) relInput.placeholder = pet ? '猫 / 狗 / 鸟 / 兔' : '如：本人 / 配偶 / 子女';
        if (sexInput) sexInput.placeholder = pet ? '公 / 母' : '男 / 女';
      };
      petBox.addEventListener('change', syncPet);
      syncPet();
    },
    footer: [
      { text: '取消', class: '' },
      {
        text: '保存', class: 'btn-primary', onClick: async (close) => {
          const type = fv(bodyEl, 'birthday_type') || 'solar';
          const p2 = (n) => String(n).padStart(2, '0');
          const birthday = type === 'lunar'
            ? `${fv(bodyEl, 'lunar_year') || 1900}-${p2(fv(bodyEl, 'lunar_month'))}-${p2(fv(bodyEl, 'lunar_day'))}`
            : fv(bodyEl, 'birthday');
          const body = {
            name: fv(bodyEl, 'name'), relation: fv(bodyEl, 'relation'),
            birthday, birthday_type: type,
            sex: fv(bodyEl, 'sex'), blood_type: fv(bodyEl, 'blood_type'),
            allergies: fv(bodyEl, 'allergies'), chronic: fv(bodyEl, 'chronic'), note: fv(bodyEl, 'note'),
            kind: bodyEl.querySelector('[data-kind-pet]').checked ? 'pet' : 'human',
          };
          if (!body.name) { err('姓名不能为空'); return; }
          try {
            if (person) await api(`/api/health-people/${person.id}`, { method: 'PUT', body });
            else await api('/api/health-people', { method: 'POST', body });
            close(); toast('已保存'); await after();
          } catch (e) { err(e.message); }
        },
      },
    ],
  });
}

function premiumModal(personId, row, after) {
  const r = row || {};
  let bodyEl = null;
  openModal({
    title: row ? '编辑缴费提醒' : '添加缴费提醒',
    width: 520,
    body: `<div class="form-grid">
      ${field('缴费项目', textInput('name', r.name, '如：重疾险年缴'))}
      ${field('每次金额', moneyInput('amount_cents', r.amount_cents))}
      ${field('下次缴费日', dateInput('next_date', r.next_date || today()))}
      ${field('间隔天数', textInput('interval_days', r.interval_days ?? 365, '年缴 365 / 月缴 30'))}
    </div>
    <label class="fam-check"><input type="checkbox" data-f="active" ${r.id && r.active === 0 ? '' : 'checked'}> 启用（到期自动生成日程提醒）</label>
    ${field('备注', textArea('note', r.note))}`,
    onMount: (el) => { bodyEl = el; attachPickers(el); },
    footer: [
      { text: '取消', class: '' },
      {
        text: '保存', class: 'btn-primary', onClick: async (close) => {
          const body = {
            name: fv(bodyEl, 'name'),
            amount_cents: fv(bodyEl, 'amount_cents') !== '' ? Math.round(Number(fv(bodyEl, 'amount_cents')) * 100) : null,
            next_date: fv(bodyEl, 'next_date'),
            interval_days: fv(bodyEl, 'interval_days') ? Math.round(Number(fv(bodyEl, 'interval_days'))) : 365,
            active: bodyEl.querySelector('[data-f="active"]').checked,
            note: fv(bodyEl, 'note'),
          };
          if (!body.name) { err('缴费项目不能为空'); return; }
          if (!body.next_date) { err('请选择下次缴费日'); return; }
          try {
            if (row) await api(`/api/insurance-premiums/${row.id}`, { method: 'PUT', body });
            else await api('/api/insurance-premiums', { method: 'POST', body: { ...body, person_id: personId } });
            close(); toast('已保存'); await after();
          } catch (e) { err(e.message); }
        },
      },
    ],
  });
}

function payPremiumModal(premium, after) {
  let bodyEl = null;
  openModal({
    title: `记一次缴费：${premium.name}`,
    width: 480,
    body: `<div class="form-grid">
      ${field('缴费日期', dateInput('pay_date', today()))}
      ${field('金额', moneyInput('amount_cents', premium.amount_cents))}
    </div>
    <div class="fam-hint">保存后会把下次缴费日顺延 ${premium.interval_days} 天，并写入缴费流水（计入家庭支出）。</div>
    ${field('备注', textArea('note', ''))}`,
    onMount: (el) => { bodyEl = el; attachPickers(el); },
    footer: [
      { text: '取消', class: '' },
      {
        text: '保存', class: 'btn-primary', onClick: async (close) => {
          const body = {
            pay_date: fv(bodyEl, 'pay_date') || today(),
            amount_cents: fv(bodyEl, 'amount_cents') !== '' ? Math.round(Number(fv(bodyEl, 'amount_cents')) * 100) : null,
            note: fv(bodyEl, 'note'),
          };
          try {
            await api(`/api/insurance-premiums/${premium.id}/pay`, { method: 'POST', body });
            close(); toast('已记录缴费'); await after();
          } catch (e) { err(e.message); }
        },
      },
    ],
  });
}

function kindModal(kind, personId, row, after) {
  const r = row || {};
  let bodyHTML = '';
  if (kind === 'visits') {
    bodyHTML = `<div class="form-grid">
      ${field('就诊日期', dateInput('date', r.date || today()))}
      ${field('医院', textInput('hospital', r.hospital))}
      ${field('科室', textInput('department', r.department))}
      ${field('医生', textInput('doctor', r.doctor))}
      ${field('诊断', textInput('diagnosis', r.diagnosis))}
      ${field('费用', moneyInput('cost_cents', r.cost_cents))}
    </div>
    ${field('复诊日期（会自动生成日程）', dateInput('next_date', r.next_date))}
    ${field('备注', textArea('note', r.note))}`;
  } else if (kind === 'meds') {
    bodyHTML = `<div class="form-grid">
      ${field('药品名称', textInput('name', r.name))}
      ${field('剂量', textInput('dose', r.dose, '如：1 片'))}
      ${field('频次', textInput('frequency', r.frequency, '如：每日两次'))}
      ${field('开始日期', dateInput('start_date', r.start_date))}
      ${field('结束日期', dateInput('end_date', r.end_date))}
    </div>
    <label class="fam-check"><input type="checkbox" data-f="active" ${r.id && r.active === 0 ? '' : 'checked'}> 在服用</label>
    ${field('备注', textArea('note', r.note))}`;
  } else if (kind === 'vaccines') {
    bodyHTML = `<div class="form-grid">
      ${field('疫苗名称', textInput('name', r.name))}
      ${field('接种日期', dateInput('date', r.date))}
      ${field('剂次', textInput('dose_no', r.dose_no, '如：第 2 针'))}
    </div>
    ${field('下次接种（会自动生成日程）', dateInput('next_date', r.next_date))}
    ${field('备注', textArea('note', r.note))}`;
  } else if (kind === 'conditions') {
    bodyHTML = `<div class="form-grid">
      ${field('疾病名称', textInput('name', r.name, '如：高血压'))}
      ${field('状态', `<select class="input" data-f="status">${Object.entries(CONDITION_STATUS).map(([k, v]) => `<option value="${k}" ${r.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
      ${field('确诊日期', dateInput('diagnosed_date', r.diagnosed_date))}
      ${field('痊愈日期', dateInput('resolved_date', r.resolved_date))}
      ${field('主诊服务商', `<select class="input" data-f="provider_id"><option value="">未指定</option>
        ${(state.healthProviders || []).map((x) => `<option value="${x.id}" ${Number(r.provider_id) === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`)}
    </div>
    ${field('备注', textArea('notes', r.notes))}`;
  } else if (kind === 'allergies') {
    bodyHTML = `<div class="form-grid">
      ${field('过敏原', textInput('substance', r.substance, '如：花生 / 青霉素'))}
      ${field('反应', textInput('reaction', r.reaction, '如：皮疹 / 呼吸困难'))}
      ${field('严重程度', `<select class="input" data-f="severity">${Object.entries(ALLERGY_LEVEL).map(([k, v]) => `<option value="${k}" ${r.severity === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
    </div>
    ${field('备注', textArea('notes', r.notes))}`;
  } else if (kind === 'observations') {
    bodyHTML = `<div class="form-grid">
      ${field('观察日期', dateInput('date', r.date || today()))}
      ${field('时间', textInput('time', r.time, '如：08:30'))}
      ${field('类型', textInput('type', r.type, '如：血压 / 血糖 / 体温 / 症状'))}
      ${field('严重度（1-10）', textInput('severity', r.severity, '不填可留空'))}
      ${field('持续分钟', textInput('duration_minutes', r.duration_minutes))}
      ${field('标签', textInput('tags', r.tags, '用逗号分隔'))}
    </div>
    ${field('备注', textArea('notes', r.notes))}`;
  } else {
    bodyHTML = `<div class="form-grid">
      ${field('险种', textInput('type', r.type, '如：医疗险'))}
      ${field('保险公司', textInput('provider', r.provider))}
      ${field('保单号', textInput('policy_no', r.policy_no))}
      ${field('保费', moneyInput('amount_cents', r.amount_cents))}
      ${field('生效日期', dateInput('start_date', r.start_date))}
      ${field('到期日期', dateInput('end_date', r.end_date))}
    </div>
    ${field('备注', textArea('note', r.note))}`;
  }

  let bodyEl = null;
  openModal({
    title: (row ? '编辑' : '添加') + KIND_LABEL[kind],
    width: 560,
    body: bodyHTML,
    onMount: (el) => { bodyEl = el; attachPickers(el); },
    footer: [
      { text: '取消', class: '' },
      {
        text: '保存', class: 'btn-primary', onClick: async (close) => {
          const body = {};
          bodyEl.querySelectorAll('[data-f]').forEach((i) => {
            const k = i.dataset.f;
            if (i.type === 'checkbox') body[k] = i.checked;
            else body[k] = i.value.trim();
          });
          const req = {
            visits: 'date', meds: 'name', vaccines: 'name', insurance: null,
            conditions: 'name', allergies: 'substance', observations: 'date',
          }[kind];
          if (req && !body[req]) { err('请填写必填项'); return; }
          try {
            if (row) await api(`/api/health/${kind}/${row.id}`, { method: 'PUT', body });
            else await api(`/api/health-people/${personId}/${kind}`, { method: 'POST', body });
            close(); toast('已保存'); await after();
          } catch (e) { err(e.message); }
        },
      },
    ],
  });
}
