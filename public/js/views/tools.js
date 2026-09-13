'use strict';

// 快捷工具：番茄钟 / 单位换算 / 金额大写 / 计算器 / 五金手册 / 造价计算
// 设计还原自 work-modules-redesign/_w_notes.js 的 renderTools + bindToolUI
import { esc } from '../util/dom.js';
import { toast } from '../components/toast.js';
import { icon } from '../icons.js';
import { METAL, METAL_RHO, METAL_INSUL } from '../data/metalData.js?v=100';
import { ZXJ, ZJ_TABS } from '../data/zaojiaData.js?v=101';
import { toPicker } from '../components/datepicker.js';

const STORAGE_KEY = 'zw_tools_v1';

// ---------- 本地状态 ----------
let S = {};
function loadState() {
  try { S = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch { S = {}; }
}
let saveTimer = null;
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(S)), 300);
}

export async function load() { loadState(); }

// ---------- 常量 ----------
const UNIT_GROUPS = {
  '长度': { u: ['米', '千米', '厘米', '毫米'], f: ['1', '0.001', '100', '1000'] },
  '重量': { u: ['千克', '克', '吨'], f: ['1', '1000', '0.001'] },
  '面积': { u: ['平方米', '平方千米', '亩', '公顷'], f: ['1', '0.000001', '0.0015', '0.0001'] },
  '体积': { u: ['立方米', '升', '毫升', '立方厘米'], f: ['1', '1000', '1000000', '1000000'] },
};
const CN_D = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const CN_U = ['', '拾', '佰', '仟'];
const CN_G = ['', '万', '亿'];
const CALC_TPL = ['(', ')', '+', '-', '*', '/', '^2', '^3'];

// ---------- 工具函数 ----------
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
const calcS = (expr) => {
  let s2 = expr
    .replace(/[（]/g, '(').replace(/[）]/g, ')')
    .replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xFEE0))
    .replace(/＋/g, '+').replace(/－/g, '-').replace(/＊/g, '*').replace(/／/g, '/').replace(/％/g, '%').replace(/．/g, '.')
    .replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  s2 = s2.replace(/sqrt\(/g, 'Math.sqrt(').replace(/sin\(/g, 'dsin(').replace(/cos\(/g, 'dcos(').replace(/\^2/g, '**2').replace(/\^3/g, '**3');
  if (s2.indexOf('#') >= 0) throw new Error('请填写模板中的 # 占位');
  const clean = s2.replace(/dsin\(|dcos\(|Math\.sqrt\(|\*\*/g, '');
  if (!/^[\d+\-*/().%\s]+$/.test(clean)) throw new Error('表达式不合法');
  const dsin = (x) => Math.sin(x * Math.PI / 180);
  const dcos = (x) => Math.cos(x * Math.PI / 180);
  return Function('dsin', 'dcos', '"use strict"; return (' + s2 + ');')(dsin, dcos);
};
const fmtCalc = (n, d) => { const v = Number(n); if (!isFinite(v)) return '错误'; const dd = d == null ? 2 : d; return v.toFixed(dd); };
const mcCalc = (m) => {
  const w = parseFloat(m.mw), d = parseFloat(m.md);
  const rho = parseFloat(m.mrho) || 7.85;
  if (isNaN(w) || isNaN(d) || w <= 0 || d <= 0) return null;
  const perM = 0.001 * w * d * rho;
  const l = parseFloat(m.ml);
  const tot = (isNaN(l) || l < 0) ? null : perM * l;
  return { perM, tot };
};
const mcCalcInsul = (m) => {
  const D = parseFloat(m.iw), t = parseFloat(m.it), rho = parseFloat(m.irho) || 80;
  if (isNaN(D) || isNaN(t) || D <= 0 || t <= 0) return null;
  const perM = Math.PI * t * (D + t) / 1e6;
  const l = parseFloat(m.il);
  const vol = (isNaN(l) || l < 0) ? null : perM * l;
  const wt = (vol == null || isNaN(rho)) ? null : vol * rho;
  return { perM, vol, wt };
};
const metalTotal = (m, t) => {
  if (!m || m.sel < 0 || !t || !t.r[m.sel]) return '—';
  const w = parseFloat(t.r[m.sel][t.r[m.sel].length - 1]);
  if (isNaN(w)) return '—';
  const len = parseFloat(m.len);
  if (isNaN(len) || len < 0) return '—';
  return (w * t.u * len).toFixed(2);
};
const metalSelInfo = (m, t) => {
  if (!m || m.sel < 0 || !t || !t.r[m.sel]) return '<span style="color:var(--text-3)">点击规格行选中，输入长度计算总重</span>';
  const rr = t.r[m.sel];
  return `已选 <b>${esc(rr[0])}</b> · 理论重量 <b>${esc(rr[rr.length - 1])}</b> ${esc(t.ul)}`;
};
const tcRes = (tc) => {
  const d1 = tc.s ? new Date(tc.s) : null, d2 = tc.e ? new Date(tc.e) : null;
  if (!d1 || !d2 || isNaN(d1.getTime()) || isNaN(d2.getTime())) return '请选择起止日期';
  if (d2 < d1) return '止日期需晚于起日期';
  const days = Math.round((d2 - d1) / 86400000) + (tc.inc ? 1 : 0);
  return '共 ' + days + ' 天' + (tc.inc ? '（含起始当天）' : '');
};

// ---------- 造价计算 ----------
function zaojiaCard() {
  const z = S.zxj || (S.zxj = { tab: 0, pk: 0, q: {}, price: {} });
  if (!z.q) z.q = {}; if (!z.price) z.price = {};
  const escv = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const pipeKeys = Object.keys(ZXJ.pipeRows);
  const paintKeys = Object.keys(ZXJ.paint);
  const bridgeKeys = Object.keys(ZXJ.bridge);
  const wireKeys = Object.keys(ZXJ.wire);
  const plateKeys = Object.keys(ZXJ.plate);
  const row = (key, spec, coef, unit) => `<tr><td>${spec}</td><td>${coef ? coef : '—'}</td><td><input class="zj-q" data-zj-q="${key}" value="${escv(z.q[key])}" placeholder="0"></td><td class="zj-sub" data-zj-sub="${key}">—</td></tr>`;
  const rowM = (key, spec, coef) => `<tr><td>${spec}</td><td>${coef ? coef : '—'}</td><td><input class="zj-q" data-zj-price="${key}" value="${escv(z.price[key])}" placeholder="0"></td><td><input class="zj-q" data-zj-q="${key}" value="${escv(z.q[key])}" placeholder="0"></td><td class="zj-sub" data-zj-sub="${key}">—</td><td class="zj-sub" data-zj-subw="${key}">—</td></tr>`;
  const gr = ZXJ.groove[z.gs ? 'js' : 'xf'][z.gd] || ZXJ.groove.xf[65];
  const grSum = gr.w.reduce((a, b) => a + b, 0);
  const grPrice = grSum > 0 ? gr.w.reduce((a, w, i) => a + w * gr.p[i], 0) / grSum : 0;
  const grN = parseFloat(z.gn);
  const grTot = !isNaN(grN) && grN > 0 ? grPrice * grN : null;
  const f = (x, d) => (x == null ? '—' : Number(x.toFixed(d == null ? 3 : d)));
  const opt = (arr, sel) => arr.map(v => `<option value="${v}" ${String(sel) === String(v) ? 'selected' : ''}>${v}</option>`).join('');
  return `
      <div class="card zj-card">
        <div class="card-head zj-head"><span>造价计算</span><span class="zj-head-r"><span class="metal-src">新定额支架 · 沟槽管件 · 板材型材计价</span><button class="btn sm zj-clear" data-zj-clear title="清空全部输入与结果">清除计算</button></span></div>
        <div class="zj-tabs">
          ${ZJ_TABS.map((t, i) => `<button class="seg ${z.tab === i ? 'on' : ''}" data-zj-tab="${i}">${t}</button>`).join('')}
        </div>
        <div class="card-body zj-body">
          ${z.tab === 0 ? `
          <div class="zj-grid">
            <div class="zj-item">
              <div class="zj-t">管道支架 · 全规格重量</div>
              <div class="seg-row">
                ${ZXJ.pipeLabels.map((t, i) => `<button class="seg ${z.pk === i ? 'on' : ''}" data-zj-pk="${i}">${t}</button>`).join('')}
              </div>
              <div class="zj-note">系数 = 每米支架重量(kg/m)，输入各规格长度自动合计</div>
              <table class="zj-tbl"><thead><tr><th>公称直径</th><th>系数(kg/m)</th><th>长度(m)</th><th>重量(kg)</th></tr></thead><tbody>
                ${pipeKeys.map(sk => row('p' + sk, 'DN' + sk, ZXJ.pipeRows[sk][z.pk || 0] || 0)).join('')}
              </tbody></table>
              <div class="zj-totrow">合计 <b data-zj-tot="p">0</b> kg</div>
            </div>
            <div class="zj-item">
              <div class="zj-t">管道刷漆 · 全规格面积</div>
              <div class="zj-note">表面积 = 每米刷漆面积(m²/m)，输入各规格长度自动合计</div>
              <table class="zj-tbl"><thead><tr><th>管径</th><th>表面积(m²/m)</th><th>长度(m)</th><th>刷漆面积(m²)</th></tr></thead><tbody>
                ${paintKeys.map(sk => row('x' + sk, 'DN' + sk, ZXJ.paint[sk])).join('')}
              </tbody></table>
              <div class="zj-totrow">合计 <b data-zj-tot="x">0</b> m²</div>
            </div>
          </div>` : z.tab === 1 ? `
          <div class="zj-grid">
            <div class="zj-item">
              <div class="zj-t">桥架支撑架 · 全规格重量</div>
              <div class="zj-note">系数 = 每米支架重量(kg/m)，输入各规格长度自动合计</div>
              <table class="zj-tbl"><thead><tr><th>桥架宽(mm)</th><th>系数(kg/m)</th><th>长度(m)</th><th>重量(kg)</th></tr></thead><tbody>
                ${bridgeKeys.map(sk => row('b' + sk, sk, ZXJ.bridge[sk])).join('')}
              </tbody></table>
              <div class="zj-totrow">合计 <b data-zj-tot="b">0</b> kg</div>
            </div>
            <div class="zj-item">
              <div class="zj-t">明管（电管）支架 · 全规格重量</div>
              <div class="zj-note">系数 = 每米管架重量(kg/m)</div>
              <table class="zj-tbl"><thead><tr><th>公称直径</th><th>系数(kg/m)</th><th>长度(m)</th><th>重量(kg)</th></tr></thead><tbody>
                ${wireKeys.map(sk => row('w' + sk, 'DN' + sk, ZXJ.wire[sk])).join('')}
              </tbody></table>
              <div class="zj-totrow">合计 <b data-zj-tot="w">0</b> kg</div>
            </div>
          </div>` : z.tab === 2 ? `
          <div class="zj-grid">
            <div class="zj-item zj-wide">
              <div class="zj-t">室内沟槽管件计价（加权平均单价）</div>
              <div class="seg-row">
                <button class="seg ${!z.gs ? 'on' : ''}" data-zj-gs="0">消防 2017</button>
                <button class="seg ${z.gs ? 'on' : ''}" data-zj-gs="1">给水 2017</button>
              </div>
              <div class="zj-line"><label>管径</label><select class="input" data-zj-gd>${opt(Object.keys(ZXJ.groove.xf), z.gd)}</select></div>
              <div class="zj-line"><label>数量(个)</label><input class="input" type="number" min="0" step="any" value="${escv(z.gn)}" data-zj-gn placeholder="如 100"></div>
              <div class="zj-res">加权单价 <b>${f(grPrice)}</b> 元/个　总价 <b>${f(grTot)}</b> 元</div>
              <div class="zj-note">单价 = Σ(件数占比 × 价格)，按 ${ZXJ.groLabs.join(' / ')} 权重折算</div>
            </div>
          </div>` : z.tab === 3 ? `
          <div class="zj-grid">
            <div class="zj-item zj-wide">
              <div class="zj-t">镀锌钢板 · 全规格计价</div>
              <div class="zj-note">单价可改（元/t），输入各规格面积自动合计；重量 = 理论重量 × 面积</div>
              <table class="zj-tbl zj-tbl-wide"><thead><tr><th>厚度(mm)</th><th>理论重量(kg/m²)</th><th>单价(元/t)</th><th>面积(m²)</th><th>金额(元)</th><th>重量(kg)</th></tr></thead><tbody>
                ${plateKeys.map(sk => rowM('l' + sk, sk, ZXJ.plate[sk][0])).join('')}
              </tbody></table>
              <div class="zj-totrow">合计　金额 <b data-zj-tot="l">0</b> 元　重量 <b data-zj-totw="l">0</b> kg</div>
            </div>
          </div>` : z.tab === 4 ? `
          <div class="zj-grid">
            <div class="zj-item zj-wide">
              <div class="zj-t">圆钢 / 镀锌扁钢 · 全规格计价</div>
              <div class="zj-note">单价可改（元/kg），输入各规格长度自动合计；重量 = 理论重量 × 长度</div>
              <table class="zj-tbl zj-tbl-wide"><thead><tr><th>材料</th><th>理论重量(kg/m)</th><th>单价(元/kg)</th><th>长度(m)</th><th>金额(元)</th><th>重量(kg)</th></tr></thead><tbody>
                ${ZXJ.bar.map((b, i) => rowM('a' + i, b[0], b[1])).join('')}
              </tbody></table>
              <div class="zj-totrow">合计　金额 <b data-zj-tot="a">0</b> 元　重量 <b data-zj-totw="a">0</b> kg</div>
            </div>
          </div>` : `
          <div class="zj-grid">
            <div class="zj-item zj-wide">
              <div class="zj-t">紫铜管 · 全规格计价</div>
              <div class="zj-note">按原表以 m² 计价，单价可改（元/m²），输入各规格数量自动合计；重量 = 理论重量 × 数量</div>
              <table class="zj-tbl zj-tbl-wide"><thead><tr><th>规格</th><th>理论重量(kg/m²)</th><th>单价(元/m²)</th><th>数量(m²)</th><th>金额(元)</th><th>重量(kg)</th></tr></thead><tbody>
                ${ZXJ.cu.map((c, i) => rowM('c' + i, c[0], c[1])).join('')}
              </tbody></table>
              <div class="zj-totrow">合计　金额 <b data-zj-tot="c">0</b> 元　重量 <b data-zj-totw="c">0</b> kg</div>
            </div>
          </div>`}
        </div>
      </div>`;
}

function zjCalc() {
  const z = S.zxj || (S.zxj = {});
  if (!z.q) z.q = {}; if (!z.price) z.price = {};
  const q = (k) => parseFloat(z.q[k] || '0') || 0;
  const pr = (k, d) => { const v = parseFloat(z.price[k]); return isNaN(v) ? d : v; };
  const f3 = (x) => Number(x.toFixed(3));
  const set = (k, v) => { const el = document.querySelector(`[data-zj-sub="${k}"]`); if (el) el.textContent = f3(v); };
  const setw = (k, v) => { const el = document.querySelector(`[data-zj-subw="${k}"]`); if (el) el.textContent = f3(v); };
  const tot = (k) => document.querySelector(`[data-zj-tot="${k}"]`);
  const totw = (k) => document.querySelector(`[data-zj-totw="${k}"]`);
  let pTot = 0;
  for (const sk in ZXJ.pipeRows) { const c = ZXJ.pipeRows[sk][z.pk || 0] || 0; const s = c * q('p' + sk); pTot += s; set('p' + sk, s); }
  const pe = tot('p'); if (pe) pe.textContent = f3(pTot);
  let xTot = 0;
  for (const sk in ZXJ.paint) { const s = ZXJ.paint[sk] * q('x' + sk); xTot += s; set('x' + sk, s); }
  const xe = tot('x'); if (xe) xe.textContent = f3(xTot);
  let bTot = 0;
  for (const sk in ZXJ.bridge) { const s = ZXJ.bridge[sk] * q('b' + sk); bTot += s; set('b' + sk, s); }
  const be = tot('b'); if (be) be.textContent = f3(bTot);
  let wTot = 0;
  for (const sk in ZXJ.wire) { const s = ZXJ.wire[sk] * q('w' + sk); wTot += s; set('w' + sk, s); }
  const we = tot('w'); if (we) we.textContent = f3(wTot);
  let lTot = 0, lW = 0;
  for (const sk in ZXJ.plate) {
    const d = ZXJ.plate[sk], a = q('l' + sk), p2 = pr('l' + sk, d[1] || 0);
    const wt = d[0] * a, amt = d[0] * (p2 || 0) / 1000 * a;
    lTot += amt; lW += wt; set('l' + sk, amt); setw('l' + sk, wt);
  }
  const le = tot('l'); if (le) le.textContent = f3(lTot);
  const lew = totw('l'); if (lew) lew.textContent = f3(lW);
  let aTot = 0, aW = 0;
  ZXJ.bar.forEach((bb, i) => {
    const L = q('a' + i), p2 = pr('a' + i, bb[2]);
    const wt = bb[1] * L, amt = bb[1] * (p2 || 0) * L;
    aTot += amt; aW += wt; set('a' + i, amt); setw('a' + i, wt);
  });
  const ae = tot('a'); if (ae) ae.textContent = f3(aTot);
  const aew = totw('a'); if (aew) aew.textContent = f3(aW);
  let cTot = 0, cW = 0;
  ZXJ.cu.forEach((cc, i) => {
    const L = q('c' + i), p2 = pr('c' + i, cc[2] || 0);
    const wt = cc[1] * L, amt = (p2 || 0) * L;
    cTot += amt; cW += wt; set('c' + i, amt); setw('c' + i, wt);
  });
  const ce = tot('c'); if (ce) ce.textContent = f3(cTot);
  const cew = totw('c'); if (cew) cew.textContent = f3(cW);
}

// ---------- 主渲染 ----------
export function render() {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  injectStyle();

  const conv = S.conv || (S.conv = { g: '长度', i: 0, j: 1, v: '1' });
  const cap = S.cap === undefined ? (S.cap = '') : S.cap;
  const calc = S.calc || (S.calc = { s1: '', s2: '', r1: '', r2: '', digits: 2, active: 1 });
  const tc = S.tc || (S.tc = { s: '2026-03-01', e: '2026-03-10', inc: true });
  const convGroup = UNIT_GROUPS[conv.g];
  const val = parseFloat(conv.v) || 0;
  const convRes = val * (parseFloat(convGroup.f[conv.j]) / parseFloat(convGroup.f[conv.i]));
  const capNum = parseFloat(cap);
  const capOk = !isNaN(capNum) && capNum >= 0 && capNum < 1e12;
  // 五金手册
  const metal = S.metal || (S.metal = { t: Object.keys(METAL.db)[0], q: '', len: 1, sel: -1, mw: '', md: '', ml: '', mrho: '7.85', iw: '', it: '', il: '', irho: '80' });
  const mt = METAL.db[metal.t] || METAL.db[Object.keys(METAL.db)[0]];
  const mq = (metal.q || '').toLowerCase();
  const mrows = mt.r.map((r, i) => ({ r, i })).filter(x => !mq || x.r[0].toLowerCase().indexOf(mq) >= 0);

  viewEl.innerHTML = `
    <div class="page-head">
      <div class="page-ic">${icon('tools')}</div>
      <div><div class="page-tit">快捷工具</div><div class="page-desc">单位换算 · 金额大写 · 计算器 · 五金手册 · 造价计算</div></div>
    </div>
    <div class="tools-grid">
      <div class="card">
        <div class="card-head"><span>单位换算</span></div>
        <div class="card-body">
          <div class="seg-row">
            ${Object.keys(UNIT_GROUPS).map(g => `<button class="seg ${conv.g === g ? 'on' : ''}" data-conv-g="${g}">${g}</button>`).join('')}
          </div>
          <div class="conv-row">
            <input class="input" value="${esc(conv.v)}" data-conv-v>
            <select class="input" data-conv-i>${convGroup.u.map((u, idx) => `<option value="${idx}" ${idx === conv.i ? 'selected' : ''}>${u}</option>`).join('')}</select>
          </div>
          <div class="conv-row">
            <span class="conv-eq">=</span>
            <input class="input conv-res" readonly value="${isNaN(convRes) ? '' : Number(convRes.toFixed(6))}">
            <select class="input" data-conv-j>${convGroup.u.map((u, idx) => `<option value="${idx}" ${idx === conv.j ? 'selected' : ''}>${u}</option>`).join('')}</select>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><span>天数计算器</span></div>
        <div class="card-body tc-body">
          <div class="tc-row"><label>起</label><input type="text" class="input datepicker" id="tcStart" value="${esc(tc.s)}" readonly></div>
          <div class="tc-row"><label>止</label><input type="text" class="input datepicker" id="tcEnd" value="${esc(tc.e)}" readonly></div>
          <div class="tc-inc"><label class="chk"><input type="checkbox" id="tcInc" ${tc.inc ? 'checked' : ''}>包含起始当天</label></div>
          <div class="tc-res" id="tcRes">${esc(tcRes(tc))}</div>
        </div>
      </div>
      <div class="card cap-card">
        <div class="card-head"><span>金额大写转换器</span></div>
        <div class="card-body">
          <input class="input" id="capInput" value="${esc(cap)}" placeholder="输入金额，如 123456.78" data-cap-v>
          <div class="cap-box" id="capBox">${capOk && cap !== '' ? rmbUpper(capNum) : (cap === '' ? '<span style="color:var(--text-3)">输入数字后自动生成中文大写</span>' : '<span style="color:var(--red)">请输入有效金额</span>')}</div>
          <button class="btn primary" data-cap-copy>复制结果</button>
        </div>
      </div>
      <div class="card metal-card">
        <div class="card-head"><span>五金手册</span><span class="metal-src">型材理论重量 · 长度换算总重</span></div>
        <div class="card-body metal-body">
          <div class="metal-bar">
            <select class="input metal-sel" data-metal-type>
              ${Object.keys(METAL.groups).map(g => `<optgroup label="${g}">${METAL.groups[g].map(n => `<option value="${n}" ${metal.t === n ? 'selected' : ''}>${n}</option>`).join('')}</optgroup>`).join('')}
            </select>
            <input class="input metal-q" placeholder="搜索规格，如 40*4 / HW / DN50 / ∠20（* 为乘号）" value="${esc(metal.q || '')}" data-metal-q>
          </div>
          ${mt.calc === 'insul' ? `
          <div class="metal-calc-panel">
            <div class="mc-grid">
              <label>管道外径 D(mm)<input class="input" data-mc-iw value="${esc(metal.iw)}" placeholder="如 108" spellcheck="false"></label>
              <label>保温厚度 t(mm)<input class="input" data-mc-it value="${esc(metal.it)}" placeholder="如 50" spellcheck="false"></label>
              <label>长度 l(m)<input class="input" data-mc-il value="${esc(metal.il)}" placeholder="如 100" spellcheck="false"></label>
              <label>保温材料密度 (kg/m³)
                <select class="input" data-mc-irho>${METAL_INSUL.map(x => `<option value="${x[1]}" ${(metal.irho || '80') === x[1] ? 'selected' : ''}>${x[0]} ${x[1]}</option>`).join('')}</select>
              </label>
            </div>
            <div class="mc-res" id="mcRes">
              <div>每米体积 <b id="mcInsulPer">${(() => { const r = mcCalcInsul(metal); return r ? r.perM.toFixed(4) : '—'; })()}</b> m³/m</div>
              <div>总体积 <b id="mcInsulVol">${(() => { const r = mcCalcInsul(metal); return r && r.vol != null ? r.vol.toFixed(3) : '—'; })()}</b> m³</div>
              <div>保温重量 <b id="mcInsulWt">${(() => { const r = mcCalcInsul(metal); return r && r.wt != null ? r.wt.toFixed(1) : '—'; })()}</b> kg</div>
            </div>
          </div>
          <div class="metal-foot">
            <span class="metal-selinfo">保温层体积 = π × 厚 × (外径 + 厚) × 长 ÷ 10⁶，密度可选岩棉/玻璃棉等</span>
          </div>` : mt.calc ? `
          <div class="metal-calc-panel">
            <div class="mc-grid">
              <label>宽度 w(mm)<input class="input" data-mc-w value="${esc(metal.mw)}" placeholder="如 40" spellcheck="false"></label>
              <label>厚度 d(mm)<input class="input" data-mc-d value="${esc(metal.md)}" placeholder="如 4" spellcheck="false"></label>
              <label>长度 l(m)<input class="input" data-mc-l value="${esc(metal.ml)}" placeholder="如 6" spellcheck="false"></label>
              <label>材料密度 (g/cm³)
                <select class="input" data-mc-rho>${METAL_RHO.map(x => `<option value="${x[1]}" ${(metal.mrho || '7.85') === x[1] ? 'selected' : ''}>${x[0]} ${x[1]}</option>`).join('')}</select>
              </label>
            </div>
            <div class="mc-res" id="mcRes">
              <div>理论重量 <b id="mcWt">${(() => { const r = mcCalc(metal); return r ? r.perM.toFixed(3) : '—'; })()}</b> kg/m</div>
              <div>总重 <b id="mcTot">${(() => { const r = mcCalc(metal); return r && r.tot != null ? r.tot.toFixed(2) : '—'; })()}</b> kg</div>
            </div>
          </div>
          <div class="metal-foot">
            <span class="metal-selinfo">理论重量 = 0.001 × 宽 × 厚 × 密度（默认钢材 7.85，可换铜、铝母线等）</span>
          </div>` : `
          <div class="metal-table-wrap">
            <table class="metal-table">
              <thead><tr>${mt.h.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
              <tbody>
                ${mrows.map(({r, i}) => `<tr class="${metal.sel === i ? 'on' : ''}" data-metal-row="${i}" data-spec="${esc(r[0].toLowerCase())}">${r.map((c, ci) => `<td class="${ci === 0 ? 'spec' : ''}${ci === r.length - 1 ? 'wt' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('')}
              </tbody>
            </table>
            ${!mrows.length ? '<div class="empty metal-empty">没有匹配的规格</div>' : ''}
          </div>
          <div class="metal-foot">
            <div class="metal-foot-row1">
              <div class="metal-selinfo">${metalSelInfo(metal, mt)}</div>
              <div class="metal-len"><label>长度</label><input class="input" type="number" min="0" step="any" value="${esc(metal.len)}" data-metal-len><label>m</label></div>
            </div>
            <div class="metal-foot-row2">
              <div class="metal-total">总重 <b id="metalTotal">${metalTotal(metal, mt)}</b> kg</div>
            </div>
          </div>`}
        </div>
      </div>
      <div class="card">
        <div class="card-head"><span>多功能计算器</span>
          <label class="calc-digits"><span>位数</span>
            <select class="input" data-calc-digits>${[0,1,2,3,4,6,8].map(d => `<option value="${d}" ${(calc.digits == null ? 2 : calc.digits) === d ? 'selected' : ''}>${d}</option>`).join('')}</select>
          </label>
        </div>
        <div class="card-body calc-body">
          <div class="calc-tpl">
            ${CALC_TPL.map(t => `<button class="calc-tpl-btn" data-calc-tpl="${esc(t)}" title="插入到光标处">${esc(t)}</button>`).join('')}
          </div>
          <div class="calc-fn">
            <button class="btn ghost sm" data-calc-key="C">C 清空</button>
            <button class="btn ghost sm" data-calc-key="⌫">退格</button>
            <button class="btn ghost sm" data-calc-key="±">± 取反</button>
          </div>
          <div class="calc-box"><textarea class="calc-expr" id="calcExpr1" rows="3" placeholder="计算式 1，如 (3+2)^2" spellcheck="false" autocomplete="off">${esc(calc.s1 || '')}</textarea><span class="calc-res" id="calcRes1">= ${esc(calc.r1 || '')}</span></div>
          <div class="calc-box"><textarea class="calc-expr" id="calcExpr2" rows="3" placeholder="计算式 2，如 2*3+5" spellcheck="false" autocomplete="off">${esc(calc.s2 || '')}</textarea><span class="calc-res" id="calcRes2">= ${esc(calc.r2 || '')}</span></div>
        </div>
      </div>
      ${zaojiaCard()}
    </div>`;
  zjCalc();
  bindToolUI();
}

// ---------- 事件绑定（定向 DOM 更新，不全量重渲染） ----------
function bindToolUI() {
  const view = document.getElementById('view');
  if (!view) return;

  // 单位换算
  view.querySelectorAll('[data-conv-g]').forEach(b => b.addEventListener('click', () => { S.conv.g = b.dataset.convG; S.conv.i = 0; S.conv.j = 1; render(); }));
  view.querySelectorAll('[data-conv-v]').forEach(b => b.addEventListener('input', () => {
    S.conv.v = b.value;
    const convGroup = UNIT_GROUPS[S.conv.g];
    const val = parseFloat(S.conv.v) || 0;
    const convRes = val * (parseFloat(convGroup.f[S.conv.j]) / parseFloat(convGroup.f[S.conv.i]));
    const resEl = b.closest('.card-body').querySelector('.conv-res');
    if (resEl) resEl.value = isNaN(convRes) ? '' : Number(convRes.toFixed(6));
    saveState();
  }));
  view.querySelectorAll('[data-conv-i]').forEach(b => b.addEventListener('change', () => { S.conv.i = Number(b.value); render(); }));
  view.querySelectorAll('[data-conv-j]').forEach(b => b.addEventListener('change', () => { S.conv.j = Number(b.value); render(); }));

  // 天数计算器
  const tcs = document.getElementById('tcStart'), tce = document.getElementById('tcEnd'), tci = document.getElementById('tcInc');
  if (tcs) { toPicker(tcs); tcs.addEventListener('change', () => { S.tc.s = tcs.value; const r = document.getElementById('tcRes'); if (r) r.textContent = tcRes(S.tc); saveState(); }); }
  if (tce) { toPicker(tce); tce.addEventListener('change', () => { S.tc.e = tce.value; const r = document.getElementById('tcRes'); if (r) r.textContent = tcRes(S.tc); saveState(); }); }
  if (tci) tci.addEventListener('change', () => { S.tc.inc = tci.checked; const r = document.getElementById('tcRes'); if (r) r.textContent = tcRes(S.tc); saveState(); });

  // 金额大写 —— 只更新结果块，不重渲染（避免输入光标被重置）
  view.querySelectorAll('[data-cap-v]').forEach(b => b.addEventListener('input', () => {
    S.cap = b.value;
    const num = parseFloat(S.cap);
    const ok = !isNaN(num) && num >= 0 && num < 1e12;
    const box = document.getElementById('capBox');
    if (box) box.innerHTML = !ok ? (S.cap === '' ? '<span style="color:var(--text-3)">输入数字后自动生成中文大写</span>' : '<span style="color:var(--red)">请输入有效金额</span>') : rmbUpper(num);
    saveState();
  }));
  view.querySelectorAll('[data-cap-copy]').forEach(b => b.addEventListener('click', () => {
    const n = parseFloat(S.cap);
    if (isNaN(n)) { toast('请输入有效金额'); return; }
    (navigator.clipboard ? navigator.clipboard.writeText(rmbUpper(n)) : Promise.reject()).then(() => toast('大写金额已复制')).catch(() => toast('复制失败'));
  }));

  // 多功能计算器
  const calcLine = (i) => document.getElementById('calcExpr' + i);
  const calcSelOf = (c, i) => { const inp = calcLine(i); const s = c['s' + i]; const p = inp ? (inp.selectionStart == null ? s.length : inp.selectionStart) : s.length; const e = inp && inp.selectionEnd != null ? inp.selectionEnd : p; return { p, e }; };
  const calcEval = (i) => {
    const c = S.calc, s = (c['s' + i] || '').trim();
    const resEl = document.getElementById('calcRes' + i);
    if (!s) { c['r' + i] = ''; if (resEl) resEl.textContent = '= '; return; }
    try { c['r' + i] = fmtCalc(calcS(s), c.digits); if (resEl) resEl.textContent = '= ' + c['r' + i]; }
    catch (e) { c['r' + i] = '错误'; if (resEl) resEl.textContent = '= 错误'; }
  };
  [1, 2].forEach(i => {
    const inp = calcLine(i);
    if (inp) {
      inp.addEventListener('input', () => { S.calc['s' + i] = inp.value; calcEval(i); saveState(); });
      inp.addEventListener('focus', () => { S.calc.active = i; });
      inp.addEventListener('click', () => { S.calc.active = i; });
    }
  });
  view.querySelectorAll('[data-calc-tpl]').forEach(b => b.addEventListener('click', () => {
    const t = b.dataset.calcTpl, c = S.calc;
    const i = c.active === 2 ? 2 : 1;
    const { p, e } = calcSelOf(c, i);
    c['s' + i] = c['s' + i].slice(0, p) + t + c['s' + i].slice(e);
    const inp = calcLine(i);
    if (inp) {
      inp.value = c['s' + i];
      const star = t.indexOf('#');
      const pos = p + (star >= 0 ? star + 1 : t.length);
      inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (err) {}
    }
    calcEval(i);
  }));
  view.querySelectorAll('[data-calc-digits]').forEach(b => b.addEventListener('change', () => {
    const c = S.calc; c.digits = Number(b.value);
    [1, 2].forEach(i => calcEval(i));
  }));
  view.querySelectorAll('[data-calc-key]').forEach(b => b.addEventListener('click', () => {
    const k2 = b.dataset.calcKey, c = S.calc;
    const i = c.active === 2 ? 2 : 1;
    try {
      if (k2 === 'C') { c['s' + i] = ''; c['r' + i] = ''; }
      else if (k2 === '⌫') { c['s' + i] = c['s' + i].slice(0, -1); }
      else if (k2 === '±') { if (c['s' + i].trim()) { c['s' + i] = String(-calcS(c['s' + i])); } }
      else if (k2 === '%') { if (c['s' + i].trim()) { c['s' + i] = String(calcS(c['s' + i]) / 100); } }
    } catch (err) { c['r' + i] = '错误'; }
    const inp = calcLine(i);
    if (inp) { inp.value = c['s' + i]; calcEval(i); const l = inp.value.length; inp.focus(); try { inp.setSelectionRange(l, l); } catch (err) {} }
  }));

  // 五金手册
  const mSel = view.querySelector('[data-metal-type]');
  if (mSel) mSel.addEventListener('change', () => { S.metal.t = mSel.value; S.metal.sel = -1; S.metal.q = ''; render(); });
  view.querySelectorAll('[data-metal-q]').forEach(b => b.addEventListener('input', () => {
    S.metal.q = b.value;
    const q = b.value.toLowerCase().replace(/\*/g, '×');
    let shown = 0;
    document.querySelectorAll('.metal-table tbody tr[data-metal-row]').forEach(tr => {
      const ok = !q || tr.dataset.spec.indexOf(q) >= 0;
      tr.style.display = ok ? '' : 'none';
      if (ok) shown++;
    });
    const e = document.querySelector('.metal-empty');
    if (e) e.style.display = shown ? 'none' : '';
  }));
  view.querySelectorAll('[data-metal-row]').forEach(r => r.addEventListener('click', () => {
    const i = Number(r.dataset.metalRow);
    S.metal.sel = i;
    document.querySelectorAll('.metal-table tbody tr[data-metal-row]').forEach(x => x.classList.toggle('on', Number(x.dataset.metalRow) === i));
    const t = METAL.db[S.metal.t];
    const info = document.querySelector('.metal-selinfo');
    if (info) info.innerHTML = metalSelInfo(S.metal, t);
    const el = document.getElementById('metalTotal');
    if (el) el.textContent = metalTotal(S.metal, t);
  }));
  const mLen = view.querySelector('[data-metal-len]');
  if (mLen) {
    const upd = () => {
      S.metal.len = mLen.value;
      const t = METAL.db[S.metal.t];
      const el = document.getElementById('metalTotal');
      if (el) el.textContent = metalTotal(S.metal, t);
    };
    mLen.addEventListener('input', upd);
    mLen.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        mLen.blur();
        upd();
        const t = METAL.db[S.metal.t];
        if (S.metal.sel >= 0 && t && t.r[S.metal.sel]) {
          toast('已按长度 ' + (S.metal.len || 0) + ' m 计算总重');
        } else {
          toast('请先点击规格行选中');
        }
      }
    });
  }
  // 扁钢、带钢计算面板
  const mcUpd = () => {
    S.metal.mw = (document.querySelector('[data-mc-w]') || {}).value || '';
    S.metal.md = (document.querySelector('[data-mc-d]') || {}).value || '';
    S.metal.ml = (document.querySelector('[data-mc-l]') || {}).value || '';
    S.metal.mrho = (document.querySelector('[data-mc-rho]') || {}).value || '7.85';
    const r = mcCalc(S.metal);
    const wt = document.getElementById('mcWt');
    const tot = document.getElementById('mcTot');
    if (wt) wt.textContent = r ? r.perM.toFixed(3) : '—';
    if (tot) tot.textContent = r && r.tot != null ? r.tot.toFixed(2) : '—';
    saveState();
  };
  view.querySelectorAll('[data-mc-w], [data-mc-d], [data-mc-l]').forEach(b => b.addEventListener('input', mcUpd));
  view.querySelectorAll('[data-mc-rho]').forEach(b => b.addEventListener('change', mcUpd));
  const insulUpd = () => {
    S.metal.iw = (document.querySelector('[data-mc-iw]') || {}).value || '';
    S.metal.it = (document.querySelector('[data-mc-it]') || {}).value || '';
    S.metal.il = (document.querySelector('[data-mc-il]') || {}).value || '';
    S.metal.irho = (document.querySelector('[data-mc-irho]') || {}).value || '80';
    const r = mcCalcInsul(S.metal);
    const p = document.getElementById('mcInsulPer');
    const v = document.getElementById('mcInsulVol');
    const w = document.getElementById('mcInsulWt');
    if (p) p.textContent = r ? r.perM.toFixed(4) : '—';
    if (v) v.textContent = r && r.vol != null ? r.vol.toFixed(3) : '—';
    if (w) w.textContent = r && r.wt != null ? r.wt.toFixed(1) : '—';
    saveState();
  };
  view.querySelectorAll('[data-mc-iw], [data-mc-it], [data-mc-il]').forEach(b => b.addEventListener('input', insulUpd));
  view.querySelectorAll('[data-mc-irho]').forEach(b => b.addEventListener('change', insulUpd));

  // 造价计算
  view.querySelectorAll('[data-zj-tab]').forEach(b => b.addEventListener('click', () => { S.zxj.tab = Number(b.dataset.zjTab); render(); }));
  view.querySelectorAll('[data-zj-pk]').forEach(b => b.addEventListener('click', () => { S.zxj.pk = Number(b.dataset.zjPk); render(); }));
  view.querySelectorAll('[data-zj-gs]').forEach(b => b.addEventListener('click', () => { S.zxj.gs = Number(b.dataset.zjGs); render(); }));
  view.querySelectorAll('[data-zj-gd]').forEach(b => b.addEventListener('change', () => { S.zxj.gd = b.value; render(); }));
  view.querySelectorAll('[data-zj-gn]').forEach(b => b.addEventListener('input', () => { S.zxj.gn = b.value; render(); }));
  view.querySelectorAll('[data-zj-clear]').forEach(b => b.addEventListener('click', () => { S.zxj.q = {}; S.zxj.price = {}; S.zxj.gn = ''; render(); }));

  // 造价输入：事件委托（数量 / 单价即时重算）
  view.addEventListener('input', (e) => {
    const t = e.target;
    if (t.matches('[data-zj-q]')) {
      S.zxj.q[t.dataset.zjQ] = t.value;
      zjCalc();
      saveState();
    } else if (t.matches('[data-zj-price]')) {
      S.zxj.price[t.dataset.zjPrice] = t.value;
      zjCalc();
      saveState();
    }
  });
}

// ---------- 样式注入 ----------
function injectStyle() {
  if (document.getElementById('wk-tools-style')) return;
  const css = `
  .page-head{display:flex;align-items:center;gap:14px;margin-bottom:16px;flex-wrap:wrap;justify-content:flex-start}
  .page-ic{width:46px;height:46px;border-radius:13px;background:var(--primary-soft);color:var(--primary);display:flex;align-items:center;justify-content:center;flex:none}
  .page-ic svg{width:24px;height:24px}
  .page-tit{font-size:21px;font-weight:800;letter-spacing:.3px;line-height:1.25}
  .page-desc{font-size:12.5px;color:var(--text-3);margin-top:3px}

  /* ==== 布局：3 + 1 + 2 ==== */
  .tools-grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:16px;grid-auto-rows:auto}
  .tools-grid .card{display:flex;flex-direction:column;min-height:0;margin:0}
  .tools-grid .card .card-body{flex:1;display:flex;flex-direction:column;padding:14px 16px;gap:12px}
  .tools-grid > .card:nth-child(1){grid-column:1;grid-row:1}
  .tools-grid > .card:nth-child(2){grid-column:2;grid-row:1}
  .tools-grid > .card:nth-child(3){grid-column:3;grid-row:1}
  .tools-grid > .card:nth-child(4){grid-column:1/4;grid-row:2}
  .tools-grid > .card:nth-child(5){grid-column:1/2;grid-row:3}
  .tools-grid > .card:nth-child(6){grid-column:2/4;grid-row:3}

  /* ==== 统一控件尺寸 ==== */
  .tools-grid .input{height:34px;padding:0 12px;font-size:13px;box-sizing:border-box}
  .tools-grid select.input{padding:0 8px}
  .btn-primary,.btn.primary{height:34px;font-size:13px;padding:0 18px}

  /* ==== 辅助按钮统一 30px ==== */
  .seg{height:30px;display:inline-flex;align-items:center;justify-content:center;padding:0 12px;border-radius:8px;font-size:12.5px;font-weight:600;color:var(--text-2);background:var(--card);border:1px solid var(--border);cursor:pointer;transition:all .15s;flex:none;font-family:inherit;box-sizing:border-box}
  .seg:hover{border-color:var(--primary-light);color:var(--primary-dark)}
  .seg.on{background:var(--primary-soft);color:var(--primary-dark);border-color:var(--primary-light);font-weight:700}
  .seg:disabled{opacity:.45;cursor:not-allowed;box-shadow:none}
  .seg-row{display:flex;flex-wrap:wrap;gap:6px;align-items:center}

  /* ==== 单位换算 ==== */
  .conv-row{display:flex;align-items:center;gap:8px}
  .conv-row select{flex:1;min-width:0}
  .conv-row .conv-eq{width:34px;flex:none;text-align:center;color:var(--text-3);font-weight:700;font-size:16px}
  .conv-row .input{width:96px;flex:none}
  .conv-res{flex:1;min-width:0;font-weight:700;color:var(--primary-dark)}

  /* ==== 金额大写 ==== */
  .cap-box{font-size:13.5px;font-weight:800;color:var(--primary-dark);background:var(--bg);border:1px solid var(--border-soft);border-radius:9px;padding:10px 12px;min-height:48px;word-break:break-all;line-height:1.6;flex:1;display:flex;align-items:center}
  .cap-card .btn{align-self:center;min-width:120px;justify-content:center}

  /* ==== 天数计算器 ==== */
  .tc-row{display:flex;align-items:center;gap:8px}
  .tc-row label{font-size:12.5px;color:var(--text-3);width:24px;flex:none}
  .tc-row .input{flex:1;min-width:0}
  .tc-inc{margin:0}
  .tc-inc .chk{font-size:12.5px;color:var(--text-2);display:inline-flex;align-items:center;gap:5px;cursor:pointer}
  .tc-res{font-size:13.5px;font-weight:700;color:var(--primary-dark)}

  /* ==== 计算器 ==== */
  .calc-digits{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:var(--text-3);flex:none}
  .calc-digits .input{width:56px;height:30px;padding:0 6px;font-size:12px}
  .calc-tpl{display:flex;flex-wrap:wrap;gap:5px;margin:0}
  .calc-tpl-btn{height:30px;display:inline-flex;align-items:center;font-size:12px;font-weight:600;color:var(--primary-dark);background:var(--primary-soft);border:1px solid transparent;border-radius:8px;padding:0 10px;cursor:pointer;transition:all .12s;font-family:Consolas,Menlo,monospace;box-sizing:border-box}
  .calc-tpl-btn:hover{border-color:var(--primary-light);background:#fff}
  .calc-fn{display:flex;gap:6px;flex-wrap:wrap}
  .calc-fn .btn{height:30px;font-size:12.5px;padding:0 12px}
  .calc-box{position:relative;margin:0}
  .calc-box .calc-expr{display:block;width:100%;box-sizing:border-box;height:76px;min-height:76px;max-height:130px;padding:14px 16px 34px;font-size:15px;text-align:left;font-family:Consolas,Menlo,monospace;color:var(--text-2);border:1px solid var(--border-soft);background:var(--bg);border-radius:10px;outline:none;transition:border-color .12s;resize:none;overflow-y:auto;white-space:pre-wrap;word-break:break-all;line-height:1.5}
  .calc-box .calc-expr::placeholder{color:var(--text-3);font-size:13px}
  .calc-box .calc-expr:focus{border-color:var(--primary-light)}
  .calc-box .calc-res{position:absolute;right:14px;bottom:9px;font-size:15px;font-weight:800;color:var(--primary-dark);pointer-events:none;max-width:70%}

  /* ==== 五金手册 ==== */
  .metal-src{font-size:11.5px;color:var(--text-3);font-weight:400}
  .metal-body{display:flex;flex-direction:column;gap:12px;justify-content:flex-start!important}
  .metal-bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
  .metal-sel{width:200px;flex:none}
  .metal-q{flex:1;min-width:200px}
  .metal-table-wrap{max-height:250px;overflow:auto;border:1px solid var(--border-soft);border-radius:10px;background:var(--bg)}
  .metal-table{width:100%;border-collapse:collapse;font-size:12.5px}
  .metal-table th{position:sticky;top:0;background:var(--card);color:var(--text-2);font-weight:700;text-align:center;padding:7px 12px;border-bottom:1px solid var(--border-soft);white-space:nowrap;z-index:1}
  .metal-table th:first-child{text-align:left}
  .metal-table td{padding:6px 12px;border-bottom:1px solid var(--hair);white-space:nowrap;color:var(--text-2);text-align:center}
  .metal-table td:first-child{text-align:left}
  .metal-table td.spec{font-weight:700;color:var(--text)}
  .metal-table td.wt{font-weight:700;color:var(--primary-dark);font-family:Consolas,Menlo,monospace}
  .metal-table tbody tr{cursor:pointer;transition:background .1s}
  .metal-table tbody tr:hover{background:var(--primary-light)}
  .metal-table tbody tr.on{background:var(--primary-soft);outline:1px solid var(--primary)}

  /* 五金底部：两行分离，不重叠 */
  .metal-foot{display:flex;flex-direction:column;gap:10px;padding-top:12px;border-top:1px solid var(--border-soft)}
  .metal-foot-row1{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
  .metal-selinfo{font-size:12.5px;color:var(--text-2);flex:1;min-width:0}
  .metal-selinfo b{color:var(--text);font-weight:700}
  .metal-len{display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--text-3);flex:none}
  .metal-len .input{width:96px}
  .metal-len label{font-size:12.5px;color:var(--text-3)}
  /* 去掉数字输入框的上下箭头 */
  .metal-len input[type=number]::-webkit-inner-spin-button,
  .metal-len input[type=number]::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
  .metal-len input[type=number]{-moz-appearance:textfield;appearance:textfield}
  .metal-foot-row2{display:flex;align-items:center;justify-content:flex-end}
  .metal-total{font-size:13px;color:var(--text-2)}
  .metal-total b{font-size:18px;color:var(--primary-dark);font-weight:900}

  /* 计算面板模式 */
  .metal-calc-panel{display:flex;flex-direction:column;gap:12px;padding:14px;border:1px solid var(--border-soft);border-radius:10px;background:var(--bg)}
  .mc-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
  .mc-grid label{display:flex;flex-direction:column;gap:5px;font-size:12px;color:var(--text-3);font-weight:600}
  .mc-grid .input{width:100%}
  .mc-res{display:flex;gap:28px;align-items:center;font-size:12.5px;color:var(--text-2);flex-wrap:wrap}
  .mc-res b{font-size:16px;color:var(--primary-dark);font-weight:900}

  /* ==== 造价计算器 ==== */
  .zj-card{grid-column:2/4;grid-row:3;display:flex;flex-direction:column}
  .zj-head{justify-content:space-between}
  .zj-tabs{display:flex;gap:6px;flex-wrap:wrap;padding:14px 16px 0}
  .zj-body{padding:12px 16px 16px;gap:12px}
  .zj-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
  .zj-item{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border:1px solid var(--border-soft);border-radius:10px;background:var(--bg)}
  .zj-item.zj-wide{grid-column:1/3}
  .zj-t{font-size:13px;font-weight:800;color:var(--text);margin-bottom:2px}
  .zj-line{display:flex;align-items:center;gap:8px}
  .zj-line label{font-size:12.5px;color:var(--text-3);width:96px;flex:none}
  .zj-line .input{flex:1;min-width:0}
  .zj-res{font-size:13px;color:var(--text-2);padding-top:2px}
  .zj-res b{font-size:16px;color:var(--primary-dark);font-weight:900;font-family:Consolas,Menlo,monospace}
  .zj-note{font-size:11px;color:var(--text-3)}
  .zj-tbl{width:100%;border-collapse:collapse;font-size:12px;margin-top:2px}
  .zj-tbl th{font-size:11px;color:var(--text-3);font-weight:600;text-align:left;padding:3px 6px;border-bottom:1px solid var(--border-soft);white-space:nowrap}
  .zj-tbl td{padding:3px 6px;border-bottom:1px solid var(--line-soft,#f2efe8);white-space:nowrap}
  .zj-tbl tbody{max-height:210px;overflow-y:auto;display:block}
  .zj-tbl thead,.zj-tbl tbody tr{display:table;width:100%;table-layout:fixed}
  .zj-tbl td:nth-child(1){width:34%}
  .zj-tbl td:nth-child(2){width:22%}
  .zj-tbl td:nth-child(3){width:20%}
  .zj-tbl td:nth-child(4){width:24%;text-align:right}
  .zj-tbl-wide td:nth-child(1){width:16%}
  .zj-tbl-wide td:nth-child(2){width:14%}
  .zj-tbl-wide td:nth-child(3){width:18%}
  .zj-tbl-wide td:nth-child(4){width:15%}
  .zj-tbl-wide td:nth-child(5){width:17%;text-align:right}
  .zj-tbl-wide td:nth-child(6){width:20%;text-align:right}
  .zj-q{height:30px;font-size:12px;border:1px solid var(--border-soft);border-radius:6px;padding:0 6px;background:var(--card);color:var(--text)}
  .zj-q:focus{outline:none;border-color:var(--primary)}
  .zj-sub{font-family:Consolas,Menlo,monospace;font-weight:700;color:var(--primary-dark)}
  .zj-totrow{display:flex;align-items:center;gap:6px;justify-content:flex-end;margin-top:8px;padding-top:6px;border-top:2px solid var(--primary-light,#f3c7cd);font-size:13px;font-weight:800;color:var(--text)}
  .zj-totrow b{font-size:16px;color:var(--primary-dark);font-weight:900;font-family:Consolas,Menlo,monospace}
  .zj-head-r{display:inline-flex;align-items:center;gap:10px}
  .zj-clear{height:34px;flex:none;background:var(--primary-light);border-color:var(--primary-light);color:var(--primary-dark);font-weight:800;font-size:13px;padding:0 16px}
  .zj-clear:hover{background:var(--primary);border-color:var(--primary);color:#fff}
  .metal-empty{padding:16px;text-align:center;color:var(--text-3)}

  @media(max-width:900px){
    .tools-grid{grid-template-columns:1fr}
    .tools-grid > .card:nth-child(n){grid-column:1;grid-row:auto}
    .mc-grid{grid-template-columns:1fr}
  }
  `;
  const s = document.createElement('style');
  s.id = 'wk-tools-style';
  s.textContent = css;
  document.head.appendChild(s);
}
