'use strict';

// 书签管理器：文件夹分组 + 导入导出
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { toast } from '../components/toast.js';
import { openModal, confirmDialog } from '../components/modal.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

let linkFolder = 'all'; // 'all' 或 文件夹 id
let linkQ = '';

export async function load() {
  const [f, l] = await Promise.all([
    api('/api/links/folders'),
    api('/api/links'),
  ]);
  state.linkFolders = f.items || [];
  state.links = l.items || [];
}
const reload = async () => { await load(); refresh(); };

function render() {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  injectStyle();
  const folders = state.linkFolders || [];
  const links = state.links || [];
  const filtered = links.filter((l) => {
    if (linkFolder !== 'all' && String(l.folder_id) !== String(linkFolder)) return false;
    if (linkQ) {
      const kw = linkQ.toLowerCase();
      return String(l.name || '').toLowerCase().includes(kw) || String(l.url || '').toLowerCase().includes(kw);
    }
    return true;
  });
  const curFolder = linkFolder === 'all' ? null : folders.find((f) => f.id === Number(linkFolder));

  viewEl.innerHTML = `
    <div class="lif-page-head">
      <div class="lif-page-ic">🔗</div>
      <div><div class="lif-page-tit">书签管理</div><div class="lif-page-desc">文件夹分组 · 快速收藏 · 导入导出</div></div>
      <div style="display:flex;gap:8px;margin-left:auto">
        <button class="btn btn-sm" id="linkExport">导出</button>
        <button class="btn btn-sm" id="linkImport">导入</button>
        <input type="file" id="linkImportFile" accept=".html,text/html,.json" style="display:none">
        <button class="btn btn-sm" id="linkNewFolder">＋ 文件夹</button>
        <button class="btn btn-primary btn-sm" id="linkNew">＋ 新增书签</button>
      </div>
    </div>
    <div class="link-layout">
      <div class="link-folders">
        <div class="link-folder ${linkFolder === 'all' ? 'active' : ''}" data-folder="all">
          <span>📁</span> 全部书签 <span class="link-cnt">${links.length}</span>
        </div>
        ${folders.map((f) => {
          const cnt = links.filter((l) => l.folder_id === f.id).length;
          return `<div class="link-folder ${linkFolder === String(f.id) ? 'active' : ''}" data-folder="${f.id}">
            <span>📂</span> ${esc(f.name)} <span class="link-cnt">${cnt}</span>
            <button class="link-folder-del" data-del-folder="${f.id}" title="删除文件夹">×</button>
          </div>`;
        }).join('')}
      </div>
      <div class="link-main">
        <div class="link-main-head">
          <input class="input link-search" id="linkSearch" placeholder="搜索书签…" value="${esc(linkQ)}">
        </div>
        <div class="link-grid">
          ${filtered.length ? filtered.map((l) => `
            <div class="link-card" data-link-id="${l.id}">
              <a class="link-card-main" href="${esc(l.url)}" target="_blank">
                <div class="link-ic">${esc((l.icon || l.name || '?').slice(0, 1).toUpperCase())}</div>
                <div style="flex:1;min-width:0">
                  <div class="link-name">${esc(l.name || '未命名')}</div>
                  <div class="link-url">${esc(l.url || '')}</div>
                </div>
              </a>
              <div class="link-actions">
                <button class="btn btn-xs" data-edit-link="${l.id}">编辑</button>
                <button class="btn btn-xs btn-danger" data-del-link="${l.id}">删</button>
              </div>
            </div>`).join('') : `<div class="lif-empty"><b>暂无书签</b>${curFolder ? '此文件夹为空' : '点击「新增书签」开始'}</div>`}
        </div>
      </div>
    </div>`;
  bind();
}

function bind() {
  const v = document.getElementById('view');
  if (!v) return;
  v.querySelectorAll('[data-folder]').forEach((f) => f.addEventListener('click', (e) => {
    if (e.target.classList.contains('link-folder-del')) return;
    linkFolder = f.dataset.folder; render();
  }));
  v.querySelector('#linkSearch')?.addEventListener('input', (e) => { linkQ = e.target.value; render(); });
  v.querySelector('#linkNew')?.addEventListener('click', () => openLinkModal(null));
  v.querySelectorAll('[data-edit-link]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const id = Number(b.dataset.editLink);
    openLinkModal(state.links.find((l) => l.id === id));
  }));
  v.querySelectorAll('[data-del-link]').forEach((b) => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    const id = Number(b.dataset.delLink);
    const ok = await confirmDialog({ title: '确认删除？', message: '删除此书签后不可恢复', okText: '删除' });
    if (!ok) return;
    await api(`/api/links/${id}`, { method: 'DELETE' });
    await reload();
  }));
  // 文件夹
  v.querySelector('#linkNewFolder')?.addEventListener('click', () => {
    const name = window.prompt('文件夹名称');
    if (name && name.trim()) api('/api/links/folders', { method: 'POST', body: { name: name.trim() } }).then(() => { toast('已创建'); reload(); });
  });
  v.querySelectorAll('[data-del-folder]').forEach((b) => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    const id = Number(b.dataset.delFolder);
    const ok = await confirmDialog({ title: '确认删除文件夹？', message: '文件夹内书签也会被删除', okText: '删除' });
    if (!ok) return;
    await api(`/api/links/folders/${id}`, { method: 'DELETE' });
    linkFolder = 'all';
    await reload();
  }));
  // 导出
  v.querySelector('#linkExport')?.addEventListener('click', exportLinks);
  v.querySelector('#linkImport')?.addEventListener('click', () => v.querySelector('#linkImportFile')?.click());
  v.querySelector('#linkImportFile')?.addEventListener('change', importLinks);
}

function openLinkModal(link) {
  const folders = state.linkFolders || [];
  const body = `
    <div class="link-form">
      <label>名称 *</label>
      <input class="input" id="lf-name" value="${esc(link ? link.name : '')}" placeholder="书签名称">
      <label>网址 *</label>
      <input class="input" id="lf-url" value="${esc(link ? link.url : '')}" placeholder="https://">
      <label>图标（首字母）</label>
      <input class="input" id="lf-icon" value="${esc(link ? (link.icon || '') : '')}" placeholder="可选" style="width:60px">
      <label>文件夹</label>
      <select class="input" id="lf-folder">
        <option value="">未分类</option>
        ${folders.map((f) => `<option value="${f.id}" ${link && link.folder_id === f.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}
      </select>
    </div>`;
  openModal({
    title: link ? '编辑书签' : '新增书签',
    body,
    footer: [
      { text: '取消', class: '', onClick: (close) => close() },
      { text: '保存', class: 'btn-primary', onClick: async (close) => {
        const scope = document.getElementById('modal-body') || document.querySelector('.modal-body');
        const name = scope?.querySelector('#lf-name')?.value?.trim();
        const url = scope?.querySelector('#lf-url')?.value?.trim();
        const icon = scope?.querySelector('#lf-icon')?.value?.trim() || null;
        const folder_id = scope?.querySelector('#lf-folder')?.value ? Number(scope.querySelector('#lf-folder').value) : null;
        if (!name || !url) { toast('请填写名称和网址'); return; }
        const payload = { name, url, icon, folder_id };
        if (link) await api(`/api/links/${link.id}`, { method: 'PUT', body: payload });
        else await api('/api/links', { method: 'POST', body: payload });
        close();
        toast('已保存');
        await reload();
      } },
    ],
  });
}

function exportLinks() {
  const folders = state.linkFolders || [];
  const links = state.links || [];
  // 导出为 Netscape HTML 格式（浏览器书签通用格式）
  let html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n`;
  // 未分类
  const unfiled = links.filter((l) => !l.folder_id);
  unfiled.forEach((l) => {
    html += `  <DT><A HREF="${esc(l.url)}" ADD_DATE="${Math.floor(new Date(l.created_at || Date.now()).getTime() / 1000)}">${esc(l.name)}</A>\n`;
  });
  folders.forEach((f) => {
    html += `  <DT><H3>${esc(f.name)}</H3>\n  <DL><p>\n`;
    links.filter((l) => l.folder_id === f.id).forEach((l) => {
      html += `    <DT><A HREF="${esc(l.url)}" ADD_DATE="${Math.floor(new Date(l.created_at || Date.now()).getTime() / 1000)}">${esc(l.name)}</A>\n`;
    });
    html += `  </DL><p>\n`;
  });
  html += `</DL><p>\n`;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'bookmarks.html';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  toast('已导出 bookmarks.html');
}

function importLinks(e) {
  const f = e.target.files[0];
  if (!f) return;
  const rd = new FileReader();
  rd.onload = async () => {
    const txt = String(rd.result || '');
    const created = await api('/api/links/import', { method: 'POST', body: { html: txt } });
    toast(`已导入 ${created.count || 0} 条书签`);
    await reload();
  };
  rd.readAsText(f, 'UTF-8');
}

// ---------- 样式 ----------
function injectStyle() {
  if (document.getElementById('wk-link-style')) return;
  const css = `
  .lif-page-head{display:flex;align-items:center;gap:14px;margin-bottom:16px;flex-wrap:wrap}
  .lif-page-ic{width:46px;height:46px;border-radius:13px;background:var(--primary-soft);color:var(--primary);display:flex;align-items:center;justify-content:center;flex:none;font-size:24px}
  .lif-page-tit{font-size:21px;font-weight:800;letter-spacing:.3px;line-height:1.25}
  .lif-page-desc{font-size:12.5px;color:var(--text-3);margin-top:3px}
  .lif-empty{padding:32px;text-align:center;color:var(--text-3)}
  .link-layout{display:grid;grid-template-columns:220px 1fr;gap:16px}
  .link-folders{display:flex;flex-direction:column;gap:4px}
  .link-folder{display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:8px;cursor:pointer;font-size:14px;position:relative}
  .link-folder:hover{background:var(--hover)}
  .link-folder.active{background:var(--primary-soft);color:var(--primary)}
  .link-cnt{margin-left:auto;font-size:12px;color:var(--text-3)}
  .link-folder-del{background:none;border:none;cursor:pointer;opacity:0;font-size:16px;color:var(--danger);padding:0 4px}
  .link-folder:hover .link-folder-del{opacity:1}
  .link-main-head{margin-bottom:12px}
  .link-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
  .link-card{border:1px solid var(--border);border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px}
  .link-card:hover{border-color:var(--primary)}
  .link-card-main{display:flex;align-items:center;gap:10px;text-decoration:none;color:inherit}
  .link-ic{width:36px;height:36px;border-radius:8px;background:var(--primary-soft);color:var(--primary);display:flex;align-items:center;justify-content:center;font-weight:700;flex-shrink:0}
  .link-name{font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .link-url{font-size:12px;color:var(--text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .link-actions{display:flex;gap:6px;justify-content:flex-end}
  .link-form{display:flex;flex-direction:column;gap:10px}
  .link-form label{font-size:13px;font-weight:600}
  @media(max-width:900px){.link-layout{grid-template-columns:1fr}.link-folders{flex-direction:row;flex-wrap:wrap}}
  `;
  const style = document.createElement('style');
  style.id = 'wk-link-style';
  style.textContent = css;
  (document.head || document.body).appendChild(style);
}

export { render };
