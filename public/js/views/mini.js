'use strict';

// 小工具：天数计算器 / 金额大写 / 单位换算 / 贷款月供 / 计算器
// 每个小工具是一条独立路由（mini-days 等），共用本模块，状态存 localStorage
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { toast } from '../components/toast.js';
import { copyText } from '../util/clipboard.js';
import { icon } from '../icons.js';
import { toPicker } from '../components/datepicker.js';
import { today as _today } from '../util/date.js';

const STORE_KEY = 'oa_mini_tools_v1';
let S = {};

function loadState() {
  try { S = JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {}; } catch { S = {}; }
}
function saveState() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch { /* 忽略隐私模式 */ }
}
export async function load() { loadState(); }

const TOOLS = {
  'mini-days': { title: '天数计算器', desc: '计算两个日期相隔天数，附带工作日 / 周末统计', ic: 'cal' },
  'mini-rmb': { title: '金额大写', desc: '人民币金额转中文大写，适合填写单据、合同', ic: 'money' },
  'mini-convert': { title: '单位换算', desc: '长度 / 重量 / 面积 / 体积常用单位互换', ic: 'refresh' },
  'mini-mortgage': { title: '贷款月供', desc: '等额本息 / 等额本金：月供、总利息、还款总额测算', ic: 'home' },
  'mini-calc': { title: '计算器', desc: '四则运算与括号，支持键盘输入', ic: 'calculator' },
};

function pageHead(meta) {
  return `<div class="mini-head">
    <div class="mini-head-ic">${icon(meta.ic, { size: 24, stroke: 1.8 })}</div>
    <div><div class="mini-head-tit">${meta.title}</div><div class="mini-head-sub">${meta.desc}</div></div>
  </div>`;
}

export function render(viewEl) {
  const name = (state.route && state.route.name) || 'mini-days';
  const meta = TOOLS[name] || TOOLS['mini-days'];
  viewEl.innerHTML = `<div class="mini-page">${pageHead(meta)}<div id="miniBody"></div></div>`;
  const body = viewEl.querySelector('#miniBody');
  if (name === 'mini-rmb') renderRmb(body);
  else if (name === 'mini-convert') renderConvert(body);
  else if (name === 'mini-mortgage') renderMortgage(body);
  else if (name === 'mini-calc') renderCalc(body);
  else renderDays(body);
}

/* ---------------- 天数计算器 ---------------- */
function parseDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt;
}
const p2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

function daysCalc(st) {
  const d1 = parseDate(st.start), d2 = parseDate(st.end);
  if (!d1 || !d2) return { err: '请选择起止日期' };
  if (d2 < d1) return { err: '结束日期不能早于起始日期' };
  const total = Math.round((d2 - d1) / 86400000) + (st.inc ? 1 : 0);
  let work = 0, rest = 0;
  const cur = new Date(d1.getFullYear(), d1.getMonth(), d1.getDate());
  if (!st.inc) cur.setDate(cur.getDate() + 1);
  let guard = 0;
  while (cur <= d2 && guard < 200000) {
    const w = cur.getDay();
    if (w === 0 || w === 6) rest++; else work++;
    cur.setDate(cur.getDate() + 1);
    guard++;
  }
  return { total, work, rest };
}

function renderDays(body) {
  const st = S.days || (S.days = { start: _today(), end: _today(), inc: true });
  body.innerHTML = `
    <div class="card mini-card">
      <div class="mini-grid mini-grid-2">
        <div class="mini-field"><label>起始日期</label><input class="input datepicker" id="mdStart" readonly value="${esc(st.start)}"></div>
        <div class="mini-field"><label>结束日期</label><input class="input datepicker" id="mdEnd" readonly value="${esc(st.end)}"></div>
      </div>
      <label class="mini-check"><input type="checkbox" id="mdInc" ${st.inc ? 'checked' : ''}> 包含起始当天</label>
      <div class="mini-result" id="mdResult"></div>
      <div class="mini-note" id="mdNote"></div>
    </div>`;
  const startEl = body.querySelector('#mdStart'), endEl = body.querySelector('#mdEnd'), incEl = body.querySelector('#mdInc');
  toPicker(startEl); toPicker(endEl);
  const refresh = () => {
    const r = daysCalc(st);
    const res = body.querySelector('#mdResult'), note = body.querySelector('#mdNote');
    if (r.err) {
      res.textContent = r.err;
      res.classList.add('is-err');
      note.textContent = '选择两个日期后自动计算';
      return;
    }
    res.classList.remove('is-err');
    res.innerHTML = `共 ${r.total} 天 <small>${st.inc ? '含起始当天' : '不含起始当天'}</small>`;
    note.textContent = `其中工作日 ${r.work} 天 · 周末 ${r.rest} 天`;
  };
  startEl.addEventListener('change', () => { st.start = startEl.value; saveState(); refresh(); });
  endEl.addEventListener('change', () => { st.end = endEl.value; saveState(); refresh(); });
  incEl.addEventListener('change', () => { st.inc = incEl.checked; saveState(); refresh(); });
  refresh();
}

/* ---------------- 金额大写 ---------------- */
const CN_D = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const CN_U = ['', '拾', '佰', '仟'];
const CN_G = ['', '万', '亿'];
function int2cn(n) {
  if (n === 0) return '零';
  let s = String(n), res = '', gi = 0;
  while (s.length > 0) {
    const seg = s.slice(-4);
    s = s.slice(0, -4);
    let segStr = '';
    const z = seg.padStart(4, '0');
    for (let i = 0; i < 4; i++) {
      const d = +z[i];
      if (d) {
        if (segStr && segStr.endsWith('零')) segStr = segStr.slice(0, -1);
        segStr += CN_D[d] + CN_U[3 - i];
      } else if (segStr && !segStr.endsWith('零') && !(i === 3 && !seg.replace(/^0+/, ''))) {
        segStr += '零';
      }
    }
    if (segStr && seg !== '0000') segStr += CN_G[gi];
    res = segStr + res;
    gi++;
  }
  return res || '零';
}
function rmbUpper(amount) {
  const n = Math.floor(amount * 100 + 0.5);
  const yuan = Math.floor(n / 100), fen = n % 100;
  let res = int2cn(yuan) + '元';
  const j = Math.floor(fen / 10), f = fen % 10;
  if (j && f) res += CN_D[j] + '角' + CN_D[f] + '分';
  else if (j && !f) res += CN_D[j] + '角整';
  else if (!j && f) res += '零' + CN_D[f] + '分';
  else res += '整';
  return res;
}

function renderRmb(body) {
  if (S.rmb === undefined) S.rmb = '';
  body.innerHTML = `
    <div class="card mini-card">
      <div class="mini-field"><label>金额（元）</label><input class="input mini-rmb-input" id="rmbInput" inputmode="decimal" placeholder="输入金额，如 123456.78" value="${esc(S.rmb)}"></div>
      <div class="mini-result mini-rmb-result" id="rmbResult"></div>
      <div class="mini-actions"><button class="btn btn-primary btn-sm" id="rmbCopy">${icon('copy', { size: 15 })} 复制大写</button></div>
      <div class="mini-note">支持两位小数，自动四舍五入到分；最大 1 万亿元以内。</div>
    </div>`;
  const inp = body.querySelector('#rmbInput'), res = body.querySelector('#rmbResult'), copy = body.querySelector('#rmbCopy');
  const refresh = () => {
    const raw = inp.value.trim();
    const num = parseFloat(raw);
    const ok = raw !== '' && Number.isFinite(num) && num >= 0 && num < 1e12 && /^\d+(\.\d+)?$/.test(raw);
    if (raw === '') { res.textContent = '输入金额后自动生成中文大写'; res.classList.add('is-empty'); res.classList.remove('is-err'); }
    else if (!ok) { res.textContent = '请输入有效的非负金额（最多两位小数）'; res.classList.add('is-err'); res.classList.remove('is-empty'); }
    else { res.textContent = rmbUpper(num); res.classList.remove('is-empty', 'is-err'); }
  };
  inp.addEventListener('input', () => { S.rmb = inp.value; saveState(); refresh(); });
  copy.addEventListener('click', () => {
    const raw = inp.value.trim();
    const num = parseFloat(raw);
    if (!(raw !== '' && Number.isFinite(num) && num >= 0 && num < 1e12 && /^\d+(\.\d+)?$/.test(raw))) { toast('请输入有效金额'); return; }
    copyText(rmbUpper(num)).then((ok) => { if (ok) toast('大写金额已复制'); else toast('复制失败，请手动选择'); });
  });
  refresh();
}

/* ---------------- 单位换算 ---------------- */
const UNITS = {
  '长度': { u: ['米', '千米', '厘米', '毫米'], f: [1, 0.001, 100, 1000] },
  '重量': { u: ['千克', '克', '吨', '斤'], f: [1, 1000, 0.001, 2] },
  '面积': { u: ['平方米', '平方千米', '亩', '公顷'], f: [1, 0.000001, 0.0015, 0.0001] },
  '体积': { u: ['立方米', '升', '毫升', '立方厘米'], f: [1, 1000, 1000000, 1000000] },
};
const fmtNum = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  return String(Number(n.toPrecision(10)));
};

function renderConvert(body) {
  const cv = S.conv || (S.conv = { g: '长度', i: 0, j: 1, v: '1' });
  if (!UNITS[cv.g]) cv.g = '长度';
  const grp = UNITS[cv.g];
  if (cv.i >= grp.u.length) cv.i = 0;
  if (cv.j >= grp.u.length) cv.j = 1;
  if (cv.i === cv.j) cv.j = (cv.i + 1) % grp.u.length;
  const calc = () => {
    const val = parseFloat(cv.v);
    if (!Number.isFinite(val)) return '';
    return fmtNum(val * (grp.f[cv.j] / grp.f[cv.i]));
  };
  body.innerHTML = `
    <div class="card mini-card">
      <div class="seg-row mini-seg">
        ${Object.keys(UNITS).map((g) => `<button class="seg ${cv.g === g ? 'on' : ''}" data-conv-g="${g}">${g}</button>`).join('')}
      </div>
      <div class="mini-conv-grid">
        <div class="mini-field">
          <label>从</label>
          <div class="mini-conv-row">
            <input class="input" id="cvInput" inputmode="decimal" value="${esc(cv.v)}">
            <select class="input" id="cvFrom">${grp.u.map((u, i) => `<option value="${i}" ${i === cv.i ? 'selected' : ''}>${u}</option>`).join('')}</select>
          </div>
        </div>
        <button type="button" class="btn btn-sm mini-swap" id="cvSwap" title="互换单位">${icon('refresh', { size: 15 })}</button>
        <div class="mini-field">
          <label>到</label>
          <div class="mini-conv-row">
            <input class="input mini-conv-res" id="cvResult" readonly value="${esc(calc())}">
            <select class="input" id="cvTo">${grp.u.map((u, i) => `<option value="${i}" ${i === cv.j ? 'selected' : ''}>${u}</option>`).join('')}</select>
          </div>
        </div>
      </div>
      <div class="mini-note" id="cvFormula"></div>
    </div>`;
  const inp = body.querySelector('#cvInput'), fromSel = body.querySelector('#cvFrom'), toSel = body.querySelector('#cvTo');
  const resEl = body.querySelector('#cvResult'), formula = body.querySelector('#cvFormula');
  const refresh = () => {
    const out = calc();
    resEl.value = out;
    const val = parseFloat(cv.v);
    formula.textContent = Number.isFinite(val) && out
      ? `${val} ${grp.u[cv.i]} = ${out} ${grp.u[cv.j]}`
      : '输入数值后自动换算';
  };
  inp.addEventListener('input', () => { cv.v = inp.value; saveState(); refresh(); });
  fromSel.addEventListener('change', () => { cv.i = Number(fromSel.value); if (cv.i === cv.j) cv.j = (cv.i + 1) % grp.u.length; saveState(); renderConvert(body); });
  toSel.addEventListener('change', () => { cv.j = Number(toSel.value); if (cv.i === cv.j) cv.i = (cv.j + 1) % grp.u.length; saveState(); renderConvert(body); });
  body.querySelector('#cvSwap').addEventListener('click', () => { const t = cv.i; cv.i = cv.j; cv.j = t; saveState(); renderConvert(body); });
  body.querySelectorAll('[data-conv-g]').forEach((b) => b.addEventListener('click', () => { cv.g = b.dataset.convG; cv.i = 0; cv.j = 1; saveState(); renderConvert(body); }));
  refresh();
}

/* ---------------- 贷款月供 ---------------- */
const fmtMoney = (n) => (Number.isFinite(n) ? '¥' + Number(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—');

function loanCalc(st) {
  const amount = parseFloat(st.amount), rate = parseFloat(st.rate), years = parseFloat(st.years);
  if (!Number.isFinite(amount) || amount <= 0) return { err: '请输入大于 0 的贷款总额' };
  if (!Number.isFinite(rate) || rate < 0 || rate > 50) return { err: '年利率需在 0–50% 之间' };
  if (!Number.isFinite(years) || years <= 0 || years > 50) return { err: '贷款年限需在 0–50 年之间' };
  const n = Math.round(years * 12);
  const r = rate / 100 / 12;
  if (st.mode === 'principal') {
    const principal = amount / n;
    const first = principal + amount * r;
    const decrease = principal * r;
    const interest = amount * r * (n + 1) / 2;
    return { principal, first, decrease, last: principal + principal * r, interest, total: amount + interest, months: n };
  }
  const monthly = r === 0 ? amount / n : amount * r * Math.pow(1 + r, n) / (Math.pow(1 + r, n) - 1);
  const total = monthly * n;
  return { monthly, interest: total - amount, total, months: n };
}

function renderMortgage(body) {
  const st = S.loan || (S.loan = { amount: '1000000', rate: '3.1', years: '30', mode: 'equal' });
  body.innerHTML = `
    <div class="card mini-card">
      <div class="seg-row mini-seg">
        <button class="seg ${st.mode !== 'principal' ? 'on' : ''}" data-loan-mode="equal">等额本息</button>
        <button class="seg ${st.mode === 'principal' ? 'on' : ''}" data-loan-mode="principal">等额本金</button>
      </div>
      <div class="mini-grid mini-grid-3">
        <div class="mini-field"><label>贷款总额（元）</label><input class="input" id="mlAmount" inputmode="decimal" value="${esc(st.amount)}"></div>
        <div class="mini-field"><label>年利率（%）</label><input class="input" id="mlRate" inputmode="decimal" value="${esc(st.rate)}"></div>
        <div class="mini-field"><label>贷款年限（年）</label><input class="input" id="mlYears" inputmode="decimal" value="${esc(st.years)}"></div>
      </div>
      <div id="mlResult"></div>
      <div class="mini-note">等额本息每月还款额相同；等额本金每月归还相同本金、利息逐月减少。结果仅供参考，实际以银行还款计划为准。</div>
    </div>`;
  const amountEl = body.querySelector('#mlAmount'), rateEl = body.querySelector('#mlRate'), yearsEl = body.querySelector('#mlYears');
  const out = body.querySelector('#mlResult');
  const refresh = () => {
    const r = loanCalc(st);
    if (r.err) { out.innerHTML = `<div class="mini-result is-err">${esc(r.err)}</div>`; return; }
    const cards = st.mode === 'principal'
      ? [['首月月供', fmtMoney(r.first)], ['每月递减', fmtMoney(r.decrease)], ['总利息', fmtMoney(r.interest)], ['还款总额', fmtMoney(r.total)]]
      : [['每月月供', fmtMoney(r.monthly)], ['总利息', fmtMoney(r.interest)], ['还款总额', fmtMoney(r.total)], ['贷款本金', fmtMoney(parseFloat(st.amount))]];
    out.innerHTML = `<div class="mini-metrics">${cards.map(([k, v]) => `<div class="mini-metric"><span>${k}</span><b>${v}</b></div>`).join('')}</div>`;
  };
  amountEl.addEventListener('input', () => { st.amount = amountEl.value; saveState(); refresh(); });
  rateEl.addEventListener('input', () => { st.rate = rateEl.value; saveState(); refresh(); });
  yearsEl.addEventListener('input', () => { st.years = yearsEl.value; saveState(); refresh(); });
  body.querySelectorAll('[data-loan-mode]').forEach((b) => b.addEventListener('click', () => {
    st.mode = b.dataset.loanMode; saveState();
    body.querySelectorAll('[data-loan-mode]').forEach((x) => x.classList.toggle('on', x === b));
    refresh();
  }));
  refresh();
}

/* ---------------- 计算器 ---------------- */
function evalExpr(expr) {
  let s = String(expr || '').trim();
  if (!s) return null;
  s = s.replace(/[（]/g, '(').replace(/[）]/g, ')')
    .replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xFEE0))
    .replace(/＋/g, '+').replace(/－/g, '-').replace(/＊|×/g, '*').replace(/／|÷/g, '/').replace(/．/g, '.');
  if (!/^[\d+\-*/().%\s]+$/.test(s)) throw new Error('表达式只能包含数字和 + - × ÷ ( ) %');
  const v = Function(`"use strict"; return (${s});`)();
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('无法计算');
  return v;
}
function fmtCalcResult(v) {
  if (v === null) return '';
  const rounded = Math.round(v * 1e10) / 1e10;
  return String(rounded);
}

function renderCalc(body) {
  const st = S.calc || (S.calc = { expr: '' });
  const keys = [
    ['C', 'cls-alt'], ['⌫', 'cls-alt'], ['(', 'cls-alt'], [')', 'cls-alt'],
    ['7', ''], ['8', ''], ['9', ''], ['÷', 'cls-op'],
    ['4', ''], ['5', ''], ['6', ''], ['×', 'cls-op'],
    ['1', ''], ['2', ''], ['3', ''], ['−', 'cls-op'],
    ['0', ''], ['.', ''], ['%', ''], ['+', 'cls-op'],
  ];
  body.innerHTML = `
    <div class="card mini-card">
      <div class="mini-calc-display">
        <input class="input mini-calc-expr" id="mcExpr" placeholder="输入算式，如 (1200+300)×0.9" value="${esc(st.expr)}" autocomplete="off">
        <div class="mini-calc-res" id="mcRes"></div>
      </div>
      <div class="mini-calc-keys">
        ${keys.map(([k, cls]) => `<button type="button" class="mini-key ${cls}" data-calc-key="${k}">${k}</button>`).join('')}
      </div>
      <button type="button" class="mini-key cls-eq mini-key-eq" data-calc-key="=">=</button>
      <div class="mini-note">支持 + − × ÷ 与括号；结果实时预览，按回车或「=」把结果填回输入框。% 为取余运算。</div>
    </div>`;
  const inp = body.querySelector('#mcExpr'), res = body.querySelector('#mcRes');
  const preview = () => {
    try {
      const v = evalExpr(inp.value);
      if (v === null) { res.textContent = ''; res.classList.remove('is-err'); return null; }
      const txt = fmtCalcResult(v);
      res.textContent = '= ' + txt;
      res.classList.remove('is-err');
      return txt;
    } catch (e) {
      res.textContent = e.message;
      res.classList.add('is-err');
      return null;
    }
  };
  const setExpr = (v) => { inp.value = v; st.expr = v; saveState(); };
  inp.addEventListener('input', () => { st.expr = inp.value; saveState(); preview(); });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const v = preview();
      if (v !== null) setExpr(v);
    }
  });
  body.querySelectorAll('[data-calc-key]').forEach((btn) => btn.addEventListener('click', () => {
    const k = btn.dataset.calcKey;
    const start = inp.selectionStart == null ? inp.value.length : inp.selectionStart;
    const end = inp.selectionEnd == null ? inp.value.length : inp.selectionEnd;
    if (k === 'C') { setExpr(''); res.textContent = ''; res.classList.remove('is-err'); inp.focus(); return; }
    if (k === '⌫') {
      if (start === end && start > 0) setExpr(inp.value.slice(0, start - 1) + inp.value.slice(end));
      else if (start !== end) setExpr(inp.value.slice(0, start) + inp.value.slice(end));
      inp.focus(); try { inp.setSelectionRange(Math.max(0, start - (start === end ? 1 : 0)), Math.max(0, start - (start === end ? 1 : 0))); } catch {}
      preview(); return;
    }
    if (k === '=') { const v = preview(); if (v !== null) { setExpr(v); inp.focus(); try { inp.setSelectionRange(v.length, v.length); } catch {} } return; }
    const ins = k === '×' ? '*' : k === '÷' ? '/' : k === '−' ? '-' : k;
    setExpr(inp.value.slice(0, start) + ins + inp.value.slice(end));
    inp.focus(); try { inp.setSelectionRange(start + ins.length, start + ins.length); } catch {}
    preview();
  }));
  preview();
}
