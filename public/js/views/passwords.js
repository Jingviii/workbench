'use strict';

// 密码管理器：分组 + 多账号 + 搜索
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { toast } from '../components/toast.js';
import { openModal, confirmDialog } from '../components/modal.js';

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

function render() {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  injectStyle();
  const items = state.passwords || [];
  const cats = state.pwCats || [];
  const filtered = items.filter((p) => {
    if (pwCat !== '全部' && p.category !== pwCat) return false;
    if (pwQ) {
      const kw = pwQ.toLowerCase();
      const accounts = Array.isArray(p.accounts) ? p.accounts : [];
      return String(p.name || '').toLowerCase().includes(kw)
        || String(p.remark || '').toLowerCase().includes(kw)
        || String(p.url || '').toLowerCase().includes(kw)
        || accounts.some((a) => String(a.username || '').toLowerCase().includes(kw));
    }
    return true;
  });
  const sel = pwSelId ? items.find((p) => p.id === pwSelId) : null;

  viewEl.innerHTML = `
    <div class="lif-page-head">
      <div class="lif-page-ic">🔐</div>
      <div><div class="lif-page-tit">密码管理</div><div class="lif-page-desc">集中管理账号密码 · 分类分组 · 一键复制</div></div>
      <button class="btn btn-primary btn-sm" id="pwNew" style="margin-left:auto">＋ 新增密码</button>
    </div>
    <div class="pw-cats">
      ${['全部', ...cats].map((c) => `<span class="pw-cat ${pwCat === c ? 'active' : ''}" data-pw-cat="${esc(c)}">${esc(c)}</span>`).join('')}
    </div>
    <div class="pw-grid">
      <div class="pw-list">
        <input class="input pw-search" id="pwSearch" placeholder="搜索名称/账号…" value="${esc(pwQ)}">
        <div class="pw-list-body">
          ${filtered.length ? filtered.map((p) => `
            <div class="pw-card ${sel && sel.id === p.id ? 'active' : ''}" data-pw-id="${p.id}">
              <div class="pw-card-ic">${esc(String(p.name || '?').slice(0, 1).toUpperCase())}</div>
              <div style="flex:1;min-width:0">
                <div class="pw-card-name">${esc(p.name || '未命名')}</div>
                <div class="pw-card-sub">${esc(p.category || '')} · ${(Array.isArray(p.accounts) ? p.accounts.length : 0)} 个账号</div>
              </div>
            </div>`).join('') : `<div class="lif-empty"><b>暂无密码</b>点击「新增密码」开始</div>`}
        </div>
      </div>
      <div class="pw-detail">
        ${sel ? renderDetail(sel) : `<div class="pw-empty"><div class="pw-empty-ic">🔑</div><div>选择左侧账号查看详情</div></div>`}
      </div>
    </div>`;
  bind();
}

function renderDetail(p) {
  const accounts = Array.isArray(p.accounts) ? p.accounts : [];
  return `
    <div class="pw-d-head">
      <div class="pw-d-ic">${esc(String(p.name || '?').slice(0, 1).toUpperCase())}</div>
      <div style="flex:1">
        <div class="pw-d-name">${esc(p.name || '未命名')}</div>
        ${p.url ? `<div class="pw-d-url"><a href="${esc(p.url)}" target="_blank">${esc(p.url)}</a></div>` : ''}
        <div class="pw-d-meta">${esc(p.category || '未分类')}</div>
      </div>
      <div style="display:flex;gap:6px">
        <button class="btn btn-sm" id="pwEdit">编辑</button>
        <button class="btn btn-sm btn-danger" id="pwDel">删除</button>
      </div>
    </div>
    ${p.remark ? `<div class="pw-d-remark">${esc(p.remark)}</div>` : ''}
    <div class="pw-d-title">账号列表</div>
    <div class="pw-accounts">
      ${accounts.length ? accounts.map((a, i) => `
        <div class="pw-acc">
          <div class="pw-acc-row">
            <span class="pw-acc-label">账号</span>
            <span class="pw-acc-val">${esc(a.username || '')}</span>
            <button class="btn btn-xs" data-copy="${esc(a.username || '')}">复制</button>
          </div>
          <div class="pw-acc-row">
            <span class="pw-acc-label">密码</span>
            <span class="pw-acc-val pw-acc-pw" data-pw="${esc(a.password || '')}">••••••</span>
            <button class="btn btn-xs" data-copy="${esc(a.password || '')}">复制</button>
            <button class="btn btn-xs" data-toggle-pw>显示</button>
          </div>
        </div>`).join('') : '<div style="color:var(--text-3)">暂无账号</div>'}
    </div>`;
}

function bind() {
  const v = document.getElementById('view');
  if (!v) return;
  v.querySelectorAll('[data-pw-cat]').forEach((s) => s.addEventListener('click', () => { pwCat = s.dataset.pwCat; render(); }));
  v.querySelector('#pwSearch')?.addEventListener('input', (e) => { pwQ = e.target.value; render(); });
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
  v.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async (e) => {
    const txt = b.dataset.copy;
    try { await navigator.clipboard.writeText(txt); toast('已复制'); }
    catch { toast('复制失败，请手动选择'); }
  }));
  v.querySelectorAll('[data-toggle-pw]').forEach((b) => b.addEventListener('click', () => {
    const val = b.closest('.pw-acc-row').querySelector('.pw-acc-pw');
    if (val.textContent === '••••••') { val.textContent = val.dataset.pw; b.textContent = '隐藏'; }
    else { val.textContent = '••••••'; b.textContent = '显示'; }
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
      <button class="btn btn-sm" id="pwf-add-acc" style="margin-top:8px">＋ 添加账号</button>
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
    });
    bindAccRemove(v);
  }, 50);
}

function accRow(a, i) {
  return `<div class="pw-acc-row">
    <span class="pw-acc-label">账号 ${i + 1}</span>
    <input class="input pwf-acc-u" value="${esc(a.username || '')}" placeholder="用户名/邮箱">
    <input class="input pwf-acc-p" value="${esc(a.password || '')}" placeholder="密码">
    <button class="btn btn-xs btn-danger pwf-acc-del">×</button>
  </div>`;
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
  scope?.querySelectorAll('.pw-acc-row').forEach((row) => {
    const u = row.querySelector('.pwf-acc-u')?.value?.trim();
    const pwd = row.querySelector('.pwf-acc-p')?.value?.trim();
    if (u || pwd) accs.push({ username: u || '', password: pwd || '' });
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
function injectStyle() {
  if (document.getElementById('wk-pw-style')) return;
  const css = `
  .lif-page-head{display:flex;align-items:center;gap:14px;margin-bottom:16px;flex-wrap:wrap}
  .lif-page-ic{width:46px;height:46px;border-radius:13px;background:var(--primary-soft);color:var(--primary);display:flex;align-items:center;justify-content:center;flex:none;font-size:24px}
  .lif-page-tit{font-size:21px;font-weight:800;letter-spacing:.3px;line-height:1.25}
  .lif-page-desc{font-size:12.5px;color:var(--text-3);margin-top:3px}
  .lif-empty{padding:32px;text-align:center;color:var(--text-3)}
  .pw-cats{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
  .pw-cat{padding:5px 14px;border-radius:16px;background:var(--gray-bg);font-size:13px;cursor:pointer}
  .pw-cat.active{background:var(--primary);color:#fff}
  .pw-grid{display:grid;grid-template-columns:320px 1fr;gap:16px}
  .pw-list{display:flex;flex-direction:column}
  .pw-search{margin-bottom:10px}
  .pw-list-body{flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:8px}
  .pw-card{display:flex;align-items:center;gap:12px;padding:10px;border:1px solid var(--border);border-radius:8px;cursor:pointer}
  .pw-card:hover{border-color:var(--primary)}
  .pw-card.active{border-color:var(--primary);background:var(--primary-soft)}
  .pw-card-ic{width:36px;height:36px;border-radius:50%;background:var(--primary);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;flex-shrink:0}
  .pw-card-name{font-weight:600;font-size:14px}
  .pw-card-sub{font-size:12px;color:var(--text-3);margin-top:2px}
  .pw-detail{border:1px solid var(--border);border-radius:8px;padding:20px;min-height:500px}
  .pw-d-head{display:flex;gap:14px;align-items:center;margin-bottom:16px}
  .pw-d-ic{width:54px;height:54px;border-radius:12px;background:var(--primary);color:#fff;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:700;flex-shrink:0}
  .pw-d-name{font-size:20px;font-weight:700}
  .pw-d-url{font-size:13px;color:var(--primary);margin-top:2px}
  .pw-d-meta{font-size:12px;color:var(--text-3);margin-top:2px}
  .pw-d-remark{background:var(--gray-bg);padding:10px 12px;border-radius:6px;font-size:13px;margin-bottom:16px}
  .pw-d-title{font-weight:700;margin-bottom:10px}
  .pw-accounts{display:flex;flex-direction:column;gap:12px}
  .pw-acc{background:var(--gray-bg);padding:12px;border-radius:8px}
  .pw-acc-row{display:flex;align-items:center;gap:8px;padding:4px 0}
  .pw-acc-label{width:54px;font-size:13px;color:var(--text-3);flex-shrink:0}
  .pw-acc-val{flex:1;font-family:monospace;font-size:14px}
  .pw-acc-pw{letter-spacing:2px}
  .pw-form{display:flex;flex-direction:column;gap:10px}
  .pw-form label{font-size:13px;font-weight:600}
  .pw-form .pw-acc-row{display:flex;gap:8px;margin-bottom:8px}
  .pw-form .pw-acc-label{width:auto}
  .pw-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;color:var(--text-3);gap:12px;min-height:400px}
  .pw-empty-ic{font-size:48px}
  @media(max-width:900px){.pw-grid{grid-template-columns:1fr}}
  `;
  const style = document.createElement('style');
  style.id = 'wk-pw-style';
  style.textContent = css;
  (document.head || document.body).appendChild(style);
}

export { render };
