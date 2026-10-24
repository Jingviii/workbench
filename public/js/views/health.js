'use strict';

// 家庭·健康：成员 / 就诊 / 用药 / 疫苗 / 保险
// 路由：#/health、#/health/person/:id/:tab
// 就诊的复诊日期、疫苗的下次接种日期会自动生成日程事项（后端 lib/family.js）
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { today, diffDays } from '../util/date.js';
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
  ['insurance', '保险'],
];

const KIND_LABEL = { visits: '就诊', meds: '用药', vaccines: '疫苗', insurance: '保险' };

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

function dayLeft(dateStr) {
  if (!dateStr) return '';
  const n = diffDays(today(), dateStr);
  if (n < 0) return `已超期 ${-n} 天`;
  if (n === 0) return '今天';
  return `还剩 ${n} 天`;
}

export async function load(params = {}) {
  if (params.personId) {
    state.healthPerson = await api(`/api/health-people/${params.personId}`);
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
      <div class="wk-ic" style="background:#D6336C1A;color:#D6336C">${icon('heart', { size: 24 })}</div>
      <div>
        <div class="wk-tit">健康记录</div>
        <div class="wk-desc">家庭成员的就诊、用药、疫苗与保险</div>
      </div>
      <div class="wk-ops">
        <button class="btn btn-primary btn-sm" data-add-person>${icon('plus', { size: 15, stroke: 2 })}添加成员</button>
      </div>
    </div>
    <div class="wk-stat-row">
      ${statCard(icon('users', { size: 15, stroke: 1.8 }), '#3B6EF5', people.length, '人', '家庭成员', '')}
      ${statCard(icon('cal', { size: 15, stroke: 1.8 }), '#D97706', people.filter((p) => p.next_date).length, '', '有待办日期', '复诊 / 疫苗')}
      ${statCard(icon('heart', { size: 15, stroke: 1.8 }), '#D6336C', people.reduce((s, p) => s + (p.active_meds || 0), 0), '', '在服用药物', '')}
      ${statCard(icon('file', { size: 15, stroke: 1.8 }), '#6B8E23', people.reduce((s, p) => s + (p.visit_count || 0), 0), '', '累计就诊', '')}
    </div>
    ${people.length ? `<div class="fam-grid">${people.map((p) => `
      <a class="fam-card" href="#/health/person/${p.id}/overview">
        <div class="fam-card-top">
          <span class="fam-card-ic" style="background:#D6336C1A;color:#D6336C">${icon('user', { size: 20 })}</span>
          ${p.relation ? `<span class="badge" style="border-color:#D6336C;color:#D6336C">${esc(p.relation)}</span>` : ''}
        </div>
        <div class="fam-card-name">${esc(p.name)}</div>
        <div class="fam-card-meta">${[p.birthday ? `${ageOf(p.birthday)}` : '', p.blood_type ? `${esc(p.blood_type)}型` : ''].filter(Boolean).join(' · ') || '暂无基础信息'}</div>
        <div class="fam-card-meta">就诊 ${p.visit_count || 0} 次 · 在用药 ${p.active_meds || 0} 种</div>
        ${p.next_date ? `<div class="fam-card-price" style="color:#D97706">${ymd(p.next_date)} · ${dayLeft(p.next_date)}</div>` : ''}
      </a>`).join('')}</div>` : '<div class="card"><div class="empty">还没有家庭成员，点击右上角「添加成员」开始记录</div></div>'}`;

  bindList(viewEl);
}

// ---------- 成员页 ----------
function renderPerson(viewEl, params) {
  const data = state.healthPerson;
  if (!data || !data.person) { viewEl.innerHTML = '<div class="card"><div class="empty">成员不存在或已删除</div></div>'; return; }
  const p = data.person;
  const tab = params.tab || 'overview';

  viewEl.innerHTML = `
    <div class="wk-pagehead">
      <div class="wk-ic" style="background:#D6336C1A;color:#D6336C">${icon('user', { size: 24 })}</div>
      <div>
        <div class="wk-tit">${esc(p.name)}</div>
        <div class="wk-desc">${[p.relation, p.birthday ? ageOf(p.birthday) : ''].filter(Boolean).join(' · ') || '家庭成员'}</div>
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
  else if (tab === 'insurance') body.innerHTML = renderInsurance(data, p.id);
  else body.innerHTML = renderPersonOverview(data);

  bindPerson(viewEl, body);
}

function renderPersonOverview(data) {
  const p = data.person;
  const info = [
    ['关系', p.relation || '—'],
    ['生日', p.birthday ? `${p.birthday}（${ageOf(p.birthday)}）` : '—'],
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

function bindPerson(viewEl, body) {
  const root = body || viewEl;
  const after = async () => { await load(state.route.params); refresh(); };
  const data = state.healthPerson || {};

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

  const editBtn = root.querySelector('[data-edit-person]');
  if (editBtn) editBtn.addEventListener('click', () => personModal(data.person, after));
  const delBtn = root.querySelector('[data-del-person]');
  if (delBtn) delBtn.addEventListener('click', async () => {
    if (!await confirmDialog({ title: '删除成员', message: `确定删除「${data.person.name}」及其全部健康记录？对应日程事项也会移除。` })) return;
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
  openModal({
    title: person ? '编辑成员资料' : '添加家庭成员',
    width: 560,
    body: `<div class="form-grid">
      ${field('姓名', textInput('name', p.name, '如：妈妈'))}
      ${field('关系', textInput('relation', p.relation, '如：本人 / 配偶 / 子女'))}
      ${field('生日', dateInput('birthday', p.birthday))}
      ${field('性别', textInput('sex', p.sex, '男 / 女'))}
      ${field('血型', textInput('blood_type', p.blood_type, 'A / B / O / AB'))}
      ${field('过敏史', textInput('allergies', p.allergies, '如：青霉素'))}
    </div>
    ${field('慢性病', textInput('chronic', p.chronic, '如：高血压'))}
    ${field('备注', textArea('note', p.note))}`,
    onMount: (el) => { bodyEl = el; attachPickers(el); },
    footer: [
      { text: '取消', class: '' },
      {
        text: '保存', class: 'btn-primary', onClick: async (close) => {
          const body = {
            name: fv(bodyEl, 'name'), relation: fv(bodyEl, 'relation'), birthday: fv(bodyEl, 'birthday'),
            sex: fv(bodyEl, 'sex'), blood_type: fv(bodyEl, 'blood_type'),
            allergies: fv(bodyEl, 'allergies'), chronic: fv(bodyEl, 'chronic'), note: fv(bodyEl, 'note'),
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
          const req = { visits: 'date', meds: 'name', vaccines: 'name', insurance: null }[kind];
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
