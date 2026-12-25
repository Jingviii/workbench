'use strict';

// 小工具：天数计算器 / 金额大写 / 日期推算 / 百分比计算（番茄钟、造价小工具各自独立模块）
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
  'mini-date': { title: '日期推算', desc: '从指定日期往后 / 往前推 N 天，算出对应日期与星期', ic: 'calendarHeart' },
  'mini-percent': { title: '百分比计算', desc: '占比、涨跌幅、求部分三类常用百分比计算', ic: 'percent' },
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
  else if (name === 'mini-date') renderDateAdd(body);
  else if (name === 'mini-percent') renderPercent(body);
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
const fmtNum = (v) => { const n = Number(v); if (!Number.isFinite(n)) return ''; return String(Number(n.toPrecision(10))); };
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

/* ---------------- 日期推算 ---------------- */
function renderDateAdd(body) {
  const st = S.dateAdd || (S.dateAdd = { start: _today(), n: '30', dir: 'after' });
  const calc = () => {
    const d = parseDate(st.start);
    const n = Math.floor(Number(st.n));
    if (!d) return { err: '请选择起始日期' };
    if (!Number.isFinite(n)) return { err: '请输入整数天数' };
    const out = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    out.setDate(out.getDate() + (st.dir === 'before' ? -n : n));
    const wd = ['日', '一', '二', '三', '四', '五', '六'][out.getDay()];
    return { out: ymd(out), wd, raw: out };
  };
  body.innerHTML = `
    <div class="card mini-card">
      <div class="mini-grid mini-grid-3">
        <div class="mini-field"><label>起始日期</label><input class="input datepicker" id="daStart" readonly value="${esc(st.start)}"></div>
        <div class="mini-field"><label>天数</label><input class="input" id="daN" inputmode="numeric" value="${esc(st.n)}" placeholder="如 30"></div>
        <div class="mini-field"><label>方向</label>
          <div class="seg-row">
            <button type="button" class="seg ${st.dir !== 'before' ? 'on' : ''}" data-date-dir="after">往后推</button>
            <button type="button" class="seg ${st.dir === 'before' ? 'on' : ''}" data-date-dir="before">往前推</button>
          </div>
        </div>
      </div>
      <div class="mini-result" id="daResult"></div>
      <div class="mini-note">常用于倒排计划、算到期日 / 开工前日期；只按自然日计算，自动处理月长与闰年。</div>
    </div>`;
  const startEl = body.querySelector('#daStart'), nEl = body.querySelector('#daN'), res = body.querySelector('#daResult');
  toPicker(startEl);
  const refresh = () => {
    const r = calc();
    if (r.err) { res.textContent = r.err; res.classList.add('is-err'); return; }
    res.classList.remove('is-err');
    res.innerHTML = `${r.out} <small>星期${r.wd}</small>`;
  };
  startEl.addEventListener('change', () => { st.start = startEl.value; saveState(); refresh(); });
  nEl.addEventListener('input', () => { st.n = nEl.value; saveState(); refresh(); });
  body.querySelectorAll('[data-date-dir]').forEach((b) => b.addEventListener('click', () => {
    st.dir = b.dataset.dateDir; saveState();
    body.querySelectorAll('[data-date-dir]').forEach((x) => x.classList.toggle('on', x === b));
    refresh();
  }));
  refresh();
}

/* ---------------- 百分比计算 ---------------- */
function renderPercent(body) {
  const st = S.percent || (S.percent = { mode: 'share', a: '30', b: '200', p: '15' });
  body.innerHTML = `
    <div class="card mini-card">
      <div class="seg-row mini-seg">
        <button class="seg ${st.mode === 'share' ? 'on' : ''}" data-pct-mode="share">A 占 B 的比例</button>
        <button class="seg ${st.mode === 'change' ? 'on' : ''}" data-pct-mode="change">从 A 到 B 涨跌幅</button>
        <button class="seg ${st.mode === 'part' ? 'on' : ''}" data-pct-mode="part">求 B 的 P%</button>
      </div>
      <div id="pctFields"></div>
      <div class="mini-result" id="pctResult"></div>
      <div class="mini-note" id="pctNote"></div>
    </div>`;
  const fields = body.querySelector('#pctFields'), res = body.querySelector('#pctResult'), note = body.querySelector('#pctNote');
  const sub = (s) => '<small>%</small>';
  const fieldsHtml = () => {
    if (st.mode === 'share') return `<div class="mini-grid mini-grid-2">
      <div class="mini-field"><label>A（部分）</label><input class="input" data-pct="a" inputmode="decimal" value="${esc(st.a)}"></div>
      <div class="mini-field"><label>B（总量）</label><input class="input" data-pct="b" inputmode="decimal" value="${esc(st.b)}"></div>
    </div>`;
    if (st.mode === 'change') return `<div class="mini-grid mini-grid-2">
      <div class="mini-field"><label>A（原值）</label><input class="input" data-pct="a" inputmode="decimal" value="${esc(st.a)}"></div>
      <div class="mini-field"><label>B（新值）</label><input class="input" data-pct="b" inputmode="decimal" value="${esc(st.b)}"></div>
    </div>`;
    return `<div class="mini-grid mini-grid-2">
      <div class="mini-field"><label>B（基数）</label><input class="input" data-pct="b" inputmode="decimal" value="${esc(st.b)}"></div>
      <div class="mini-field"><label>P（百分比）</label><input class="input" data-pct="p" inputmode="decimal" value="${esc(st.p)}"></div>
    </div>`;
  };
  const refresh = () => {
    const a = parseFloat(st.a), b = parseFloat(st.b), p = parseFloat(st.p);
    const err = (m) => { res.textContent = m; res.classList.add('is-err'); note.textContent = ''; };
    if (st.mode === 'share') {
      if (!Number.isFinite(a) || !Number.isFinite(b)) return err('请输入 A 和 B');
      if (b === 0) return err('B 不能为 0');
      res.classList.remove('is-err');
      res.innerHTML = `${fmtNum(a / b * 100)}${sub('')}`;
      note.textContent = `${fmtNum(a)} 是 ${fmtNum(b)} 的 ${fmtNum(a / b * 100)}%`;
    } else if (st.mode === 'change') {
      if (!Number.isFinite(a) || !Number.isFinite(b)) return err('请输入 A 和 B');
      if (a === 0) return err('A 不能为 0');
      const pct = (b - a) / a * 100;
      res.classList.remove('is-err');
      res.innerHTML = `${pct > 0 ? '+' : ''}${fmtNum(pct)}${sub('')}`;
      note.textContent = `从 ${fmtNum(a)} 到 ${fmtNum(b)}，${pct >= 0 ? '上涨' : '下降'} ${fmtNum(Math.abs(pct))}%`;
    } else {
      if (!Number.isFinite(b) || !Number.isFinite(p)) return err('请输入 B 和百分比 P');
      res.classList.remove('is-err');
      res.innerHTML = `${fmtNum(b * p / 100)}`;
      note.textContent = `${fmtNum(b)} × ${fmtNum(p)}% = ${fmtNum(b * p / 100)}`;
    }
  };
  const bindFields = () => {
    fields.querySelectorAll('[data-pct]').forEach((inp) => inp.addEventListener('input', () => {
      st[inp.dataset.pct] = inp.value; saveState(); refresh();
    }));
  };
  const build = () => { fields.innerHTML = fieldsHtml(); bindFields(); refresh(); };
  body.querySelectorAll('[data-pct-mode]').forEach((b) => b.addEventListener('click', () => {
    st.mode = b.dataset.pctMode; saveState();
    body.querySelectorAll('[data-pct-mode]').forEach((x) => x.classList.toggle('on', x === b));
    build();
  }));
  build();
}
