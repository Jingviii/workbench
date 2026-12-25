'use strict';

// 密码管理器：分组 + 多账号 + 搜索
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { toast, err } from '../components/toast.js';
import { copyText } from '../util/clipboard.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { icon } from '../icons.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

let pwCat = '全部';
let pwQ = '';
let pwSelId = null;

export async function load() {
  const r = await api('/api/passwords');
  state.passwords = r.items || [];
  state.pwCats = r.categories || [];
}
const reload = async () => { await load(); refresh(); };

function getFiltered() {
  const items = state.passwords || [];
  return items.filter((p) => {
    if (pwCat !== '全部' && p.category !== pwCat) return false;
    if (pwQ) {
      const kw = pwQ.toLowerCase();
      const accounts = Array.isArray(p.accounts) ? p.accounts : [];
      return String(p.name || '').toLowerCase().includes(kw)
        || String(p.remark || '').toLowerCase().includes(kw)
        || String(p.url || '').toLowerCase().includes(kw)
        || accounts.some((a) => String(a.username || '').toLowerCase().includes(kw)
          || String(a.label || '').toLowerCase().includes(kw)
          || String(a.remark || '').toLowerCase().includes(kw));
    }
    return true;
  });
}

function listCardsHtml(filtered, selId) {
  if (!filtered.length) return `<div class="lif-empty"><b>暂无密码</b>点击「新增密码」开始</div>`;
  return filtered.map((p) => `
    <div class="pw-card ${selId === p.id ? 'active' : ''}" data-pw-id="${p.id}">
      <div class="pw-card-ic" style="${p.color ? `background:${p.color}` : ''}">${esc(String(p.name || '?').slice(0, 1).toUpperCase())}</div>
      <div class="pw-card-body">
        <div class="pw-card-name">${esc(p.name || '未命名')}</div>
        <div class="pw-card-sub">
          <span class="pw-card-cat">${esc(p.category || '未分类')}</span>
          <span class="pw-card-dot">·</span>
          <span>${(Array.isArray(p.accounts) ? p.accounts.length : 0)} 个账号</span>
        </div>
      </div>
    </div>`).join('');
}

function render() {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  const cats = state.pwCats || [];
  const filtered = getFiltered();
  const sel = pwSelId ? (state.passwords || []).find((p) => p.id === pwSelId) : null;

  viewEl.innerHTML = `
    <div class="kb-head">
      <div class="kb-head-ic">${icon("passwords", { size: 24, stroke: 1.8 })}</div>
      <div class="kb-head-text">
        <div class="kb-head-tit">密码管理</div>
        <div class="kb-head-sub">集中管理账号密码 · 分类分组 · 一键复制</div>
      </div>
      <div class="kb-head-actions">
        <button class="btn btn-primary btn-sm" id="pwNew">${icon('plus', { size: 15, stroke: 2 })}新增密码</button>
      </div>
    </div>
    <div class="kb-catbar">
      ${['全部', ...cats].map((c) => `<span class="kb-chip ${pwCat === c ? 'on' : ''}" data-pw-cat="${esc(c)}">${esc(c)}</span>`).join('')}
    </div>
    <div class="kb-layout">
      <aside class="kb-side">
        <div class="kb-search-box">
          <span class="kb-search-ic">${icon('search', { size: 15, stroke: 2 })}</span>
          <input class="kb-search" id="pwSearch" placeholder="搜索名称 / 账号…" value="${esc(pwQ)}">
          ${pwQ ? `<button class="kb-search-clear" id="pwSearchClear" title="清空">×</button>` : ''}
        </div>
        <div class="kb-side-count">${filtered.length} 条记录</div>
        <div class="pw-list-body">
          ${listCardsHtml(filtered, pwSelId)}
        </div>
      </aside>
      <section class="kb-main">
        ${sel ? renderDetail(sel) : `<div class="pw-empty"><div class="pw-empty-ic">${icon('passwords', { size: 28, stroke: 1.8 })}</div><div class="nt-empty-tit">还没有选中账号</div><div class="nt-empty-sub">从左侧选择一条记录查看详情</div></div>`}
      </section>
    </div>`;
  bind();
}

function renderList() {
  const body = document.querySelector('.pw-list-body');
  if (!body) return;
  const filtered = getFiltered();
  body.innerHTML = listCardsHtml(filtered, pwSelId);
  const cnt = document.querySelector('.kb-side-count');
  if (cnt) cnt.textContent = `${filtered.length} 条记录`;
  const clear = document.querySelector('#pwSearchClear');
  if (clear && !pwQ) clear.remove();
  else if (!clear && pwQ) {
    const box = document.querySelector('.kb-search-box');
    if (box) {
      const b = document.createElement('button');
      b.className = 'kb-search-clear'; b.id = 'pwSearchClear'; b.title = '清空'; b.textContent = '×';
      b.addEventListener('click', () => { const i = document.querySelector('#pwSearch'); if (i) { i.value = ''; pwQ = ''; renderList(); i.focus(); } });
      box.appendChild(b);
    }
  }
  body.querySelectorAll('[data-pw-id]').forEach((c) => c.addEventListener('click', () => {
    pwSelId = Number(c.dataset.pwId); render();
  }));
}

function renderDetail(p) {
  const accounts = Array.isArray(p.accounts) ? p.accounts : [];
  return `
    <div class="pw-d-head">
      <div class="pw-d-ic">${esc(String(p.name || '?').slice(0, 1).toUpperCase())}</div>
      <div class="pw-d-info">
        <div class="pw-d-name">${esc(p.name || '未命名')}</div>
        ${p.url ? `<div class="pw-d-url"><a href="${esc(p.url)}" target="_blank">${esc(p.url)}</a></div>` : ''}
        <div class="pw-d-meta">${esc(p.category || '未分类')}</div>
      </div>
      <div class="pw-d-actions">
        <button class="btn btn-sm" id="pwEdit">编辑</button>
        <button class="btn btn-sm btn-danger" id="pwDel">删除</button>
      </div>
    </div>
    ${p.remark ? `<div class="pw-d-remark">${esc(p.remark)}</div>` : ''}
    <div class="pw-d-section">
      <div class="pw-d-sec-title">账号列表</div>
      <div class="pw-accounts">
        ${accounts.length ? accounts.map((a, i) => `
          <div class="pw-acc">
            <div class="pw-acc-row">
              <span class="pw-acc-label">${esc(a.label || '账号' + (i + 1))}</span>
              <span class="pw-acc-val">${esc(a.username || '')}</span>
              ${a.remark ? `<span class="pw-acc-remark" style="color:var(--text-3);font-size:13.5px;margin-left:8px">${esc(a.remark)}</span>` : ''}
              <button class="btn btn-xs copy-done-btn" data-copy-acc="u" data-acc-idx="${i}" title="复制账号">
                <span class="cd-roll"><span class="cd-face cd-idle">${icon('copy', { size: 13, stroke: 1.8 })}<span>复制</span></span><span class="cd-face cd-done">${icon('check', { size: 13, stroke: 2.2 })}<span>已复制</span></span></span>
              </button>
            </div>
            <div class="pw-acc-row">
              <span class="pw-acc-label">密码</span>
              <span class="pw-acc-val pw-acc-pw">
                <span class="pw-pw-dots">••••••</span><span class="pw-pw-plain"></span>
              </span>
              <span class="pw-acc-btns">
                <button class="btn btn-xs pw-eye-btn" data-toggle-pw="${i}" title="显示密码（15 秒后自动隐藏）" aria-label="显示密码" aria-pressed="false">
                  <span class="pw-eye-ic">${icon('eye', { size: 15, stroke: 1.8 })}<i class="pw-eye-slash" aria-hidden="true"></i></span>
                  <span class="pw-eye-txt">显示</span>
                </button>
                <button class="btn btn-xs copy-done-btn" data-copy-acc="p" data-acc-idx="${i}" title="复制密码">
                  <span class="cd-roll"><span class="cd-face cd-idle">${icon('copy', { size: 13, stroke: 1.8 })}<span>复制</span></span><span class="cd-face cd-done">${icon('check', { size: 13, stroke: 2.2 })}<span>已复制</span></span></span>
                </button>
              </span>
            </div>
          </div>`).join('') : '<div style="color:var(--text-3);padding:12px 0">暂无账号</div>'}
      </div>
    </div>`;
}

function bind() {
  const v = document.getElementById('view');
  if (!v) return;
  v.querySelectorAll('[data-pw-cat]').forEach((s) => s.addEventListener('click', () => { pwCat = s.dataset.pwCat; render(); }));
  const pwSearchInput = v.querySelector('#pwSearch');
  pwSearchInput?.addEventListener('input', (e) => { pwQ = e.target.value; renderList(); });
  v.querySelector('#pwSearchClear')?.addEventListener('click', () => {
    if (pwSearchInput) { pwSearchInput.value = ''; pwQ = ''; renderList(); pwSearchInput.focus(); }
  });
  v.querySelectorAll('[data-pw-id]').forEach((c) => c.addEventListener('click', () => { pwSelId = Number(c.dataset.pwId); render(); }));
  v.querySelector('#pwNew')?.addEventListener('click', () => openPwModal(null));
  v.querySelector('#pwEdit')?.addEventListener('click', () => { if (pwSelId) openPwModal(state.passwords.find((p) => p.id === pwSelId)); });
  v.querySelector('#pwDel')?.addEventListener('click', async () => {
    if (!pwSelId) return;
    const ok = await confirmDialog({ title: '确认删除？', message: '删除此密码后不可恢复', okText: '删除' });
    if (!ok) return;
    await api(`/api/passwords/${pwSelId}`, { method: 'DELETE' });
    pwSelId = null;
    await reload();
  });
  // DawnUI · Copy Done 思路（Required Notice: Copyright 2026 清晨方白晓；见 LICENSE-DawnUI.md）
  const markCopied = (b) => {
    b.classList.remove('is-copied');
    void b.offsetWidth;
    b.classList.add('is-copied');
    clearTimeout(b._copyT);
    b._copyT = setTimeout(() => b.classList.remove('is-copied'), 1700);
  };
  const currentPw = () => (state.passwords || []).find((x) => x.id === pwSelId) || null;
  const accOf = (idx) => {
    const p = currentPw();
    return p && Array.isArray(p.accounts) ? p.accounts[idx] : null;
  };
  v.querySelectorAll('[data-copy-acc]').forEach((b) => b.addEventListener('click', async (e) => {
    e.preventDefault();
    const kind = b.dataset.copyAcc;
    const a = accOf(Number(b.dataset.accIdx));
    const txt = kind === 'p' ? String(a && a.password || '') : String(a && a.username || '');
    if (!txt) { toast(kind === 'p' ? '该账号未填写密码' : '该账号未填写用户名'); return; }
    try {
      const ok = await copyText(txt);
      if (ok) {
        markCopied(b);
        if (kind === 'p') toast('密码已复制');
      } else err('复制失败，请手动选择');
    } catch { err('复制失败，请手动选择'); }
  }));
  // DawnUI · Eye Reveal 思路（Required Notice: Copyright 2026 清晨方白晓；见 LICENSE-DawnUI.md）
  // 安全：密码明文默认不进 DOM；点显示才从 state 取出填入，15 秒后自动隐藏并清空明文节点。
  const setEyeUi = (b, shown) => {
    b.classList.toggle('is-shown', shown);
    b.setAttribute('aria-pressed', shown ? 'true' : 'false');
    b.title = shown ? '隐藏密码' : '显示密码（15 秒后自动隐藏）';
    b.setAttribute('aria-label', shown ? '隐藏密码' : '显示密码');
    const txt = b.querySelector('.pw-eye-txt');
    if (txt) txt.textContent = shown ? '隐藏' : '显示';
  };
  const hidePwRow = (row) => {
    if (!row) return;
    const val = row.querySelector('.pw-acc-pw');
    const plain = row.querySelector('.pw-pw-plain');
    const btn = row.querySelector('[data-toggle-pw]');
    if (val) {
      if (val._hideT) { clearTimeout(val._hideT); val._hideT = null; }
      val.classList.remove('shown');
    }
    if (plain) plain.textContent = '';
    if (btn) setEyeUi(btn, false);
  };
  v.querySelectorAll('[data-toggle-pw]').forEach((b) => b.addEventListener('click', () => {
    const row = b.closest('.pw-acc-row');
    const val = row.querySelector('.pw-acc-pw');
    const show = !val.classList.contains('shown');
    if (!show) { hidePwRow(row); return; }
    const a = accOf(Number(b.dataset.togglePw));
    const plain = row.querySelector('.pw-pw-plain');
    if (plain) plain.textContent = (a && a.password) ? a.password : '（未填写）';
    val.classList.add('shown');
    setEyeUi(b, true);
    const ic = b.querySelector('.pw-eye-ic');
    if (ic) { ic.classList.remove('blink'); void ic.offsetWidth; ic.classList.add('blink'); }
    if (val._hideT) clearTimeout(val._hideT);
    val._hideT = setTimeout(() => hidePwRow(row), 15000);
  }));
}

function openPwModal(p) {
  const accounts = (p && Array.isArray(p.accounts) && p.accounts.length) ? p.accounts : [{ username: '', password: '' }];
  const body = `
    <div class="pw-form">
      <label>名称 *</label>
      <input class="input" id="pwf-name" value="${esc(p ? p.name : '')}" placeholder="如：GitHub">
      <label>分类</label>
      <input class="input" id="pwf-cat" value="${esc(p ? (p.category || '') : '')}" placeholder="如：工作/社交">
      <label>网址</label>
      <input class="input" id="pwf-url" value="${esc(p ? (p.url || '') : '')}" placeholder="https://">
      <label>备注</label>
      <textarea class="input" id="pwf-remark" style="height:60px" placeholder="可选">${esc(p ? (p.remark || '') : '')}</textarea>
      <div class="pw-form-accs" id="pwf-accs">
        ${accounts.map((a, i) => accRow(a, i)).join('')}
      </div>
      <button class="btn btn-sm mt-8" id="pwf-add-acc">＋ 添加账号</button>
    </div>`;
  openModal({
    title: p ? '编辑密码' : '新增密码',
    body,
    footer: [
      { text: '取消', class: '', onClick: (close) => close() },
      { text: '保存', class: 'btn-primary', onClick: async (close) => { await savePw(p); close(); await reload(); } },
    ],
  });
  // 绑定
  setTimeout(() => {
    const v = document.getElementById('modal-body') || document.querySelector('.modal-body');
    v?.querySelector('#pwf-add-acc')?.addEventListener('click', () => {
      const box = v.querySelector('#pwf-accs');
      if (!box) return;
      const div = document.createElement('div');
      const idx = box.querySelectorAll('.pw-acc-row').length;
      div.innerHTML = accRow({ username: '', password: '' }, idx);
      box.appendChild(div.firstElementChild);
      bindAccRemove(box);
      bindAccStrength(box);
      bindAccGen(box);
    });
    bindAccRemove(v);
    bindAccStrength(v);
    bindAccGen(v);
  }, 50);
}

function accRow(a, i) {
  return `<div class="pw-acc-row">
    <input class="input pwf-acc-label" value="${esc(a.label || '账号' + (i + 1))}" placeholder="账号标签" style="width:90px">
    <input class="input pwf-acc-u" value="${esc(a.username || '')}" placeholder="用户名/邮箱">
    <div class="pw-acc-pwbox">
      <div class="pwf-pw-row">
        <input class="input pwf-acc-p" value="${esc(a.password || '')}" placeholder="密码">
        <button type="button" class="btn btn-xs pwf-acc-gen" title="生成 16 位随机密码">生成</button>
      </div>
      <span class="pw-strength" data-level="0" role="img" aria-label="密码强度：无" title="密码强度"><i></i><i></i><i></i><i></i></span>
    </div>
    <input class="input pwf-acc-r" value="${esc(a.remark || '')}" placeholder="备注" style="width:120px">
    <button class="btn btn-xs btn-danger pwf-acc-del">×</button>
  </div>`;
}

/** 生成随机密码（crypto.getRandomValues；每类至少一位后打乱） */
function genPassword(len = 16) {
  const pools = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%^&*-_=+'];
  const all = pools.join('');
  const rnd = () => {
    const a = new Uint32Array(1);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(a);
    else a[0] = Math.floor(Math.random() * 0xffffffff);
    return a[0];
  };
  const pick = (chars) => chars[rnd() % chars.length];
  const chars = pools.map(pick);
  while (chars.length < len) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rnd() % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('').slice(0, len);
}

function bindAccGen(scope) {
  if (!scope) return;
  scope.querySelectorAll('.pwf-acc-gen').forEach((b) => {
    if (b._genBound) return;
    b._genBound = true;
    b.onclick = () => {
      const box = b.closest('.pw-acc-pwbox');
      const inp = box?.querySelector('.pwf-acc-p');
      if (!inp) return;
      inp.value = genPassword(16);
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      toast('已生成随机密码（16 位）');
    };
  });
}

// DawnUI · Password Strength 思路（Required Notice: Copyright 2026 清晨方白晓；见 LICENSE-DawnUI.md）
// 密码变长 / 变复杂时强度段逐段填满，颜色由红→橙→主色→绿逐渐变亮。
function pwStrengthLevel(v) {
  const s = String(v || '');
  if (!s) return 0;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(s)).length;
  let lv = 1;
  if (s.length >= 8 || classes >= 2) lv = 2;
  if ((s.length >= 10 && classes >= 2) || (s.length >= 8 && classes >= 3)) lv = 3;
  if (s.length >= 12 && classes >= 3) lv = 4;
  return lv;
}
function bindAccStrength(scope) {
  if (!scope) return;
  scope.querySelectorAll('.pwf-acc-p').forEach((inp) => {
    if (inp._stBound) return;
    inp._stBound = true;
    const meter = inp.closest('.pw-acc-pwbox')?.querySelector('.pw-strength');
    if (!meter) return;
    const update = () => {
      const lv = pwStrengthLevel(inp.value);
      meter.dataset.level = String(lv);
      const label = ['无', '弱', '中', '强', '很强'][lv];
      meter.setAttribute('aria-label', `密码强度：${label}`);
    };
    inp.addEventListener('input', update);
    update();
  });
}

function bindAccRemove(scope) {
  if (!scope) return;
  scope.querySelectorAll('.pwf-acc-del').forEach((b) => {
    b.onclick = () => { b.closest('.pw-acc-row').remove(); };
  });
}

async function savePw(p) {
  const scope = document.getElementById('modal-body') || document.querySelector('.modal-body');
  const name = scope?.querySelector('#pwf-name')?.value?.trim();
  if (!name) { toast('请填写名称'); return; }
  const category = scope?.querySelector('#pwf-cat')?.value?.trim() || null;
  const url = scope?.querySelector('#pwf-url')?.value?.trim() || null;
  const remark = scope?.querySelector('#pwf-remark')?.value?.trim() || null;
  const accs = [];
  scope?.querySelectorAll('.pw-acc-row').forEach((row, i) => {
    const label = row.querySelector('.pwf-acc-label')?.value?.trim() || `账号${i + 1}`;
    const u = row.querySelector('.pwf-acc-u')?.value?.trim();
    const pwd = row.querySelector('.pwf-acc-p')?.value?.trim();
    const r = row.querySelector('.pwf-acc-r')?.value?.trim();
    if (u || pwd) accs.push({ label, username: u || '', password: pwd || '', remark: r || '' });
  });
  const payload = { name, category, url, remark, accounts: accs };
  if (p) {
    await api(`/api/passwords/${p.id}`, { method: 'PUT', body: payload });
    toast('已更新');
  } else {
    await api('/api/passwords', { method: 'POST', body: payload });
    toast('已创建');
  }
}

// ---------- 样式 ----------
// 页面样式已抽到 public/css/pages.css（第 4 批），不再由 JS 注入 <style>
// 好处：样式可被浏览器正常缓存、抽离时序不再影响优先级、也不会跨页互相覆盖。

export { render };
