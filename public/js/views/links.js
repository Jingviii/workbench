'use strict';

// 书签管理器：文件夹分组 + 导入导出
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { toast } from '../components/toast.js';
import { openModal, confirmDialog, promptDialog } from '../components/modal.js';
import { icon } from '../icons.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

let linkFolder = 'all'; // 'all' 或 文件夹 id
let linkQ = '';
let selectedLinks = new Set();
let linkPage = 1;
const PAGE_SIZE = 60;

export async function load() {
  const [f, l] = await Promise.all([
    api('/api/links/folders'),
    api('/api/links'),
  ]);
  state.linkFolders = f.items || [];
  state.links = l.items || [];
}
const reload = async () => { await load(); refresh(); };

function getFiltered() {
  const links = (state.links || []).slice().sort((a, b) => {
    const pa = a.pinned ? 1 : 0, pb = b.pinned ? 1 : 0;
    if (pa !== pb) return pb - pa;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  });
  return links.filter((l) => {
    if (linkFolder !== 'all' && String(l.folder_id) !== String(linkFolder)) return false;
    if (linkQ) {
      const kw = linkQ.toLowerCase();
      return String(l.name || '').toLowerCase().includes(kw) || String(l.url || '').toLowerCase().includes(kw);
    }
    return true;
  });
}

function pageInfo() {
  const filtered = getFiltered();
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (linkPage > totalPages) linkPage = totalPages;
  if (linkPage < 1) linkPage = 1;
  const start = (linkPage - 1) * PAGE_SIZE;
  return { filtered, items: filtered.slice(start, start + PAGE_SIZE), total: filtered.length, totalPages };
}

function pagerHtml({ total, totalPages }) {
  if (totalPages <= 1) return '';
  return `<div class="link-pager">
    <span class="link-pager-info">共 ${total} 条 · 第 ${linkPage} / ${totalPages} 页</span>
    <div class="link-pager-btns">
      <button class="btn btn-xs" data-link-page="${linkPage - 1}" ${linkPage <= 1 ? 'disabled' : ''}>上一页</button>
      <button class="btn btn-xs" data-link-page="${linkPage + 1}" ${linkPage >= totalPages ? 'disabled' : ''}>下一页</button>
    </div>
  </div>`;
}

function gridHtml(filtered) {
  if (!filtered.length) {
    const curFolder = linkFolder === 'all' ? null : (state.linkFolders || []).find((f) => f.id === Number(linkFolder));
    return `<div class="lif-empty"><b>暂无书签</b>${curFolder ? '此文件夹为空' : '点击「新增书签」开始'}</div>`;
  }
  const folders = (state.linkFolders || []).filter((f) => f.id !== 1);
  return filtered.map((l) => {
    const f = folders.find((x) => x.id === l.folder_id);
    const host = (() => { try { return new URL(l.url).hostname.replace(/^www\./, ''); } catch { return l.url; } })();
    const checked = selectedLinks.has(l.id) ? 'checked' : '';
    const letter = String(l.icon || l.name || host || '?').trim().slice(0, 1).toUpperCase() || '?';
    return `
    <div class="link-row ${selectedLinks.has(l.id) ? 'selected' : ''}${l.pinned ? ' is-pinned' : ''}" data-link-id="${l.id}">
      <label class="link-check" onclick="event.stopPropagation()">
        <input type="checkbox" data-link-check="${l.id}" ${checked}>
      </label>
      <a class="link-row-main" href="${esc(l.url)}" target="_blank" rel="noopener">
        <div class="link-ic"><span>${esc(letter)}</span></div>
        <div class="link-row-body">
          <div class="link-name">${esc(l.name || '未命名')}</div>
          <div class="link-url">${esc(host)}</div>
        </div>
        ${l.pinned ? '<span class="link-pin-tag">置顶</span>' : ''}
        ${f ? `<span class="link-folder-tag">${esc(f.name)}</span>` : ''}
      </a>
      <div class="link-actions">
        <button class="btn btn-xs link-pin-btn${l.pinned ? ' on' : ''}" data-pin-link="${l.id}" title="${l.pinned ? '取消置顶' : '置顶'}" aria-label="${l.pinned ? '取消置顶' : '置顶'}" aria-pressed="${l.pinned ? 'true' : 'false'}">${icon('star', { size: 13, stroke: 1.8 })}</button>
        <button class="btn btn-xs" data-edit-link="${l.id}" title="编辑">编辑</button>
        <button class="btn btn-xs btn-danger" data-del-link="${l.id}" title="删除">删除</button>
      </div>
    </div>`;
  }).join('');
}

function render() {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  const folders = (state.linkFolders || []).filter((f) => f.id !== 1);
  const links = state.links || [];
  const pg = pageInfo();
  const allChecked = pg.items.length > 0 && pg.items.every((l) => selectedLinks.has(l.id));
  const selCount = selectedLinks.size;

  viewEl.innerHTML = `
    <div class="kb-head">
      <div class="kb-head-ic">${icon("links", { size: 24, stroke: 1.8 })}</div>
      <div class="kb-head-text">
        <div class="kb-head-tit">书签管理</div>
        <div class="kb-head-sub">文件夹分组 · 快速收藏 · 导入导出</div>
      </div>
      <div class="kb-head-actions">
        <button class="btn btn-sm btn-ghost" id="linkExport">导出</button>
        <button class="btn btn-sm btn-ghost" id="linkImport">导入</button>
        <input type="file" id="linkImportFile" accept=".html,text/html,.json" style="display:none">
        <button class="btn btn-sm btn-ghost" id="linkNewFolder">${icon('plus', { size: 15, stroke: 2 })}文件夹</button>
        <button class="btn btn-primary btn-sm" id="linkNew">${icon('plus', { size: 15, stroke: 2 })}新增书签</button>
      </div>
    </div>
    <div class="link-layout">
      <aside class="link-folders-col">
        <div class="link-folder ${linkFolder === 'all' ? 'active' : ''}" data-folder="all">
          <span class="link-folder-ic">${icon('folder', { size: 15, stroke: 1.8 })}</span>
          <span class="link-folder-name">全部书签</span>
          <span class="link-cnt">${links.length}</span>
        </div>
        ${folders.map((f, fi) => {
          const cnt = links.filter((l) => l.folder_id === f.id).length;
          return `<div class="link-folder ${linkFolder === String(f.id) ? 'active' : ''}" data-folder="${f.id}">
            <span class="link-folder-ic">${icon('folderOpen', { size: 15, stroke: 1.8 })}</span>
            <span class="link-folder-name">${esc(f.name)}</span>
            <span class="link-cnt">${cnt}</span>
            <button type="button" class="link-folder-more" data-folder-menu="${f.id}" title="文件夹操作" aria-label="文件夹操作">⋯</button>
          </div>`;
        }).join('')}
      </aside>
      <section class="link-main">
        <div class="link-main-head">
          <div class="kb-search-box">
            <span class="kb-search-ic">${icon('search', { size: 15, stroke: 2 })}</span>
            <input class="kb-search" id="linkSearch" placeholder="搜索书签…" value="${esc(linkQ)}">
            ${linkQ ? `<button class="kb-search-clear" id="linkSearchClear" title="清空">×</button>` : ''}
          </div>
        </div>
        ${pg.total ? `
        <div class="link-batch-bar">
          <label class="link-check-all">
            <input type="checkbox" id="linkCheckAll" ${allChecked ? 'checked' : ''}>
            <span>全选本页</span>
          </label>
          <div class="link-batch-actions ${selCount ? 'show' : ''}">
            <span class="link-batch-count">已选 ${selCount} 项</span>
            <select class="input link-move-select" id="linkMoveSelect" style="width:auto">
              <option value="">移动到…</option>
              <option value="none">未分类</option>
              ${folders.map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join('')}
            </select>
            <button class="btn btn-xs btn-danger" id="linkBatchDel">批量删除</button>
          </div>
        </div>` : ''}
        <div class="link-grid">
          ${gridHtml(pg.items)}
        </div>
        <div id="linkPager">${pagerHtml(pg)}</div>
      </section>
    </div>`;
  bind();
}

function renderGrid() {
  const grid = document.querySelector('.link-grid');
  if (!grid) return;
  const pg = pageInfo();
  grid.innerHTML = gridHtml(pg.items);
  const pager = document.querySelector('#linkPager');
  if (pager) pager.innerHTML = pagerHtml(pg);
  const clear = document.querySelector('#linkSearchClear');
  if (clear && !linkQ) clear.remove();
  else if (!clear && linkQ) {
    const box = document.querySelector('.kb-search-box');
    if (box) {
      const b = document.createElement('button');
      b.className = 'kb-search-clear'; b.id = 'linkSearchClear'; b.title = '清空'; b.textContent = '×';
      b.addEventListener('click', () => { const i = document.querySelector('#linkSearch'); if (i) { i.value = ''; linkQ = ''; linkPage = 1; renderGrid(); i.focus(); } });
      box.appendChild(b);
    }
  }
  updateBatchBar();
  bindLinkActions();
  bindPager();
}

function bindPager() {
  document.querySelectorAll('#linkPager [data-link-page]').forEach((btn) => btn.addEventListener('click', () => {
    const next = Number(btn.dataset.linkPage);
    if (!next || next < 1) return;
    linkPage = next;
    renderGrid();
    const main = document.querySelector('.link-main');
    if (main) main.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }));
}

function updateBatchBar() {
  const pg = pageInfo();
  const allChecked = pg.items.length > 0 && pg.items.every((l) => selectedLinks.has(l.id));
  const selCount = selectedLinks.size;
  const cb = document.getElementById('linkCheckAll');
  if (cb) cb.checked = allChecked;
  const actions = document.querySelector('.link-batch-actions');
  if (actions) actions.classList.toggle('show', selCount > 0);
  const cnt = document.querySelector('.link-batch-count');
  if (cnt) cnt.textContent = `已选 ${selCount} 项`;
}

function bindLinkActions() {
  const grid = document.querySelector('.link-grid');
  if (!grid) return;
  grid.querySelectorAll('[data-link-check]').forEach((cb) => cb.addEventListener('change', (e) => {
    const id = Number(cb.dataset.linkCheck);
    if (cb.checked) selectedLinks.add(id);
    else selectedLinks.delete(id);
    const row = cb.closest('.link-row');
    if (row) row.classList.toggle('selected', cb.checked);
    updateBatchBar();
  }));
  grid.querySelectorAll('[data-edit-link]').forEach((btn) => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const id = Number(btn.dataset.editLink);
    openLinkModal((state.links || []).find((l) => l.id === id));
  }));
  grid.querySelectorAll('[data-pin-link]').forEach((btn) => btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const id = Number(btn.dataset.pinLink);
    const l = (state.links || []).find((x) => x.id === id);
    if (!l) return;
    try {
      await api(`/api/links/${id}`, { method: 'PUT', body: { pinned: !l.pinned } });
      toast(l.pinned ? '已取消置顶' : '已置顶');
      await reload();
    } catch (err) { toast(err.message); }
  }));
  grid.querySelectorAll('[data-del-link]').forEach((btn) => btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const id = Number(btn.dataset.delLink);
    const ok = await confirmDialog({ title: '确认删除？', message: '将删除该书签，删除后不可恢复。', okText: '删除' });
    if (!ok) return;
    await api(`/api/links/${id}`, { method: 'DELETE' });
    selectedLinks.delete(id);
    await reload();
  }));
}

function bind() {
  const v = document.getElementById('view');
  if (!v) return;
  v.querySelectorAll('[data-folder]').forEach((f) => f.addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('.link-folder-more')) return;
    linkFolder = f.dataset.folder;
    linkPage = 1;
    selectedLinks.clear();
    render();
  }));
  const linkSearchInput = v.querySelector('#linkSearch');
  linkSearchInput?.addEventListener('input', (e) => { linkQ = e.target.value; linkPage = 1; renderGrid(); });
  v.querySelector('#linkSearchClear')?.addEventListener('click', () => {
    if (linkSearchInput) { linkSearchInput.value = ''; linkQ = ''; linkPage = 1; renderGrid(); linkSearchInput.focus(); }
  });
  v.querySelector('#linkNew')?.addEventListener('click', () => openLinkModal(null));
  // 书签编辑/删除
  bindLinkActions();
  bindPager();
  // 全选
  v.querySelector('#linkCheckAll')?.addEventListener('change', (e) => {
    const pg = pageInfo();
    if (e.target.checked) pg.items.forEach((l) => selectedLinks.add(l.id));
    else pg.items.forEach((l) => selectedLinks.delete(l.id));
    renderGrid();
  });
  // 批量删除
  v.querySelector('#linkBatchDel')?.addEventListener('click', async () => {
    if (!selectedLinks.size) return;
    const ok = await confirmDialog({ title: '确认批量删除？', message: `将删除选中的 ${selectedLinks.size} 条书签，删除后不可恢复。`, okText: '删除' });
    if (!ok) return;
    const ids = [...selectedLinks];
    await Promise.all(ids.map((id) => api(`/api/links/${id}`, { method: 'DELETE' })));
    selectedLinks.clear();
    toast(`已删除 ${ids.length} 条`);
    await reload();
  });
  // 批量移动
  v.querySelector('#linkMoveSelect')?.addEventListener('change', async (e) => {
    const val = e.target.value;
    if (!val || !selectedLinks.size) { e.target.value = ''; return; }
    const folder_id = val === 'none' ? null : Number(val);
    const folderName = val === 'none' ? '未分类' : ((state.linkFolders || []).find((f) => f.id === folder_id)?.name || '');
    const ok = await confirmDialog({ title: '确认移动？', message: `将选中的 ${selectedLinks.size} 条书签移动到「${folderName}」。`, okText: '移动' });
    if (!ok) { e.target.value = ''; return; }
    const ids = [...selectedLinks];
    await Promise.all(ids.map((id) => api(`/api/links/${id}`, { method: 'PUT', body: { folder_id } })));
    selectedLinks.clear();
    toast(`已移动 ${ids.length} 条到「${folderName}」`);
    e.target.value = '';
    await reload();
  });
  // 文件夹
  v.querySelector('#linkNewFolder')?.addEventListener('click', async () => {
    const name = await promptDialog({ title: '新建文件夹', label: '文件夹名称', placeholder: '如：常用工具' });
    if (!name) return;
    try {
      await api('/api/links/folders', { method: 'POST', body: { name } });
      toast('已创建');
      reload();
    } catch (e) { toast(e.message, 'err'); }
  });
  const customFolders = () => (state.linkFolders || []).filter((f) => f.id !== 1);
  const moveFolder = async (id, delta) => {
    const arr = customFolders().map((f) => f.id);
    const i = arr.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    try {
      await api('/api/links/folders/reorder', { method: 'POST', body: { ids: arr } });
      await reload();
    } catch (err) { toast(err.message); }
  };
  const renameFolder = async (f) => {
    const name = await promptDialog({ title: '重命名文件夹', label: '文件夹名称', value: f.name, placeholder: '文件夹名称' });
    if (!name || name === f.name) return;
    try {
      await api(`/api/links/folders/${f.id}`, { method: 'PUT', body: { name } });
      toast('已重命名');
      await reload();
    } catch (err) { toast(err.message); }
  };
  const deleteFolder = async (f) => {
    const ok = await confirmDialog({ title: '确认删除？', message: '将删除该文件夹，夹内的书签也会一并删除。', okText: '删除' });
    if (!ok) return;
    await api(`/api/links/folders/${f.id}`, { method: 'DELETE' });
    linkFolder = 'all';
    await reload();
  };
  v.querySelectorAll('[data-folder-menu]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const id = Number(b.dataset.folderMenu);
    const list = customFolders();
    const fi = list.findIndex((x) => x.id === id);
    const f = list[fi];
    if (!f) return;
    openModal({
      title: `文件夹 · ${f.name}`, width: 340,
      body: `<div class="stage-act-list">
        <button type="button" class="btn" data-fa="rename">${icon('edit', { size: 15, stroke: 1.9 })}<span>重命名</span></button>
        <button type="button" class="btn" data-fa="up" ${fi <= 0 ? 'disabled' : ''}>${icon('chevU', { size: 15, stroke: 2 })}<span>上移</span></button>
        <button type="button" class="btn" data-fa="down" ${fi >= list.length - 1 ? 'disabled' : ''}>${icon('chevD', { size: 15, stroke: 2 })}<span>下移</span></button>
        <button type="button" class="btn btn-danger" data-fa="del">${icon('trash', { size: 15, stroke: 1.9 })}<span>删除文件夹</span></button>
      </div>`,
      footer: [{ text: '关闭', class: '' }],
      onMount: (bodyEl, close) => {
        bodyEl.querySelectorAll('[data-fa]').forEach((btn) => btn.addEventListener('click', async () => {
          const act = btn.dataset.fa;
          close();
          if (act === 'rename') await renameFolder(f);
          else if (act === 'up') await moveFolder(f.id, -1);
          else if (act === 'down') await moveFolder(f.id, 1);
          else if (act === 'del') await deleteFolder(f);
        }));
      },
    });
  }));
  // 导出
  v.querySelector('#linkExport')?.addEventListener('click', exportLinks);
  v.querySelector('#linkImport')?.addEventListener('click', () => v.querySelector('#linkImportFile')?.click());
  v.querySelector('#linkImportFile')?.addEventListener('change', importLinks);
}

function openLinkModal(link) {
  const folders = (state.linkFolders || []).filter((f) => f.id !== 1);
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
  const folders = (state.linkFolders || []).filter((f) => f.id !== 1);
  const links = state.links || [];
  // 导出为 Netscape HTML 格式（浏览器书签通用格式）
  let html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n`;
  // 未分类
  const unfiled = links.filter((l) => !l.folder_id || l.folder_id === 1);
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
  const inputEl = e.target;
  const rd = new FileReader();
  rd.onload = async () => {
    const txt = String(rd.result || '');
    const matches = txt.match(/<A\s+HREF=/gi) || [];
    if (!matches.length) { toast('未在文件中识别到书签'); inputEl.value = ''; return; }
    const ok = await confirmDialog({
      title: '导入书签',
      message: `识别到约 ${matches.length} 条书签，将按原文件夹结构导入；已存在的相同网址会自动跳过。是否继续？`,
      danger: false,
      okText: '开始导入',
    });
    if (!ok) { inputEl.value = ''; return; }
    try {
      const created = await api('/api/links/import', { method: 'POST', body: { html: txt } });
      toast(`已导入 ${created.count || 0} 条${created.skipped ? `，跳过重复 ${created.skipped} 条` : ''}`);
      inputEl.value = '';
      await reload();
    } catch (err) { toast(err.message); inputEl.value = ''; }
  };
  rd.readAsText(f, 'UTF-8');
}

// ---------- 样式 ----------
// 页面样式已抽到 public/css/pages.css（第 4 批），不再由 JS 注入 <style>
// 好处：样式可被浏览器正常缓存、抽离时序不再影响优先级、也不会跨页互相覆盖。

export { render };
