'use strict';

// 个人知识库：Markdown 笔记 + 分类 + 搜索 + 导入导出
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { toast } from '../components/toast.js';
import { confirmDialog, promptDialog } from '../components/modal.js';
import { icon } from '../icons.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

let ntCat = '全部';
let ntQ = '';
let ntSelId = null;     // 当前选中笔记 id（null = 不显示编辑区）
let ntEdit = false;     // 是否处于编辑态
let ntNew = false;      // 是否新建空笔记
let saveTimer = null;

export async function load() {
  const r = await api('/api/kb/notes');
  state.kbNotes = r.items || [];
  state.kbCats = r.categories || [];
}
const reload = async () => { await load(); refresh(); };

// ---------- Markdown 渲染（Obsidian 风格：代码块/表格/有序列表/嵌套列表/分隔线/删除线） ----------
function mdToHtml(md) {
  const src = String(md || '').replace(/\r\n/g, '\n');
  const lines = src.split('\n');
  const out = [];
  let para = [];
  let inCode = false;
  let codeBuf = [];
  const listStack = [];       // { tag, indent } 嵌套列表栈
  let tableBuf = [];          // 表格行（cell 数组）

  const flushPara = () => { if (para.length) { out.push('<p>' + para.join('<br>') + '</p>'); para = []; } };
  const closeLists = (minIndent = -1) => {
    while (listStack.length && listStack[listStack.length - 1].indent > minIndent) {
      out.push('</' + listStack.pop().tag + '>');
    }
  };
  const isSepRow = (r) => r.length && /^:?-{3,}:?$/.test(r[0]) && (r.length === 1 || r.every((c) => /^:?-{3,}:?$/.test(c)));
  const flushTable = () => {
    if (!tableBuf.length) return;
    const rows = tableBuf;
    let header = rows[0];
    let body = rows.slice(1);
    if (body.length && isSepRow(body[0])) body = body.slice(1);
    if (!body.length) body = [header];
    out.push('<table><thead><tr>' + header.map((c) => '<th>' + inline(c) + '</th>').join('') +
      '</tr></thead><tbody>' + body.map((r) => '<tr>' + r.map((c) => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>');
    tableBuf = [];
  };
  const flushAll = () => { flushPara(); flushTable(); closeLists(); };
  const cellOf = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((s) => s.trim());

  const inline = (s) => s
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1" loading="lazy">')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank">$1</a>');

  lines.forEach((raw, idx) => {
    const l = raw.trim();

    // 代码块：整段原样保留缩进
    if (l.startsWith('```')) {
      if (inCode) {
        inCode = false;
        out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>');
        codeBuf = [];
      } else {
        flushAll();
        inCode = true;
      }
      return;
    }
    if (inCode) { codeBuf.push(raw); return; }

    // 表格行：| a | b | 或 | --- | --- |
    if (l.startsWith('|') && l.endsWith('|')) { flushPara(); flushTable(); closeLists(); tableBuf.push(cellOf(l)); return; }

    if (!l) {
      flushPara();
      return;   // 空行：空表格边界已在 flushTable 判断，不打断
    }

    // 分隔线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(l)) { flushAll(); out.push('<hr>'); return; }

    // 标题
    const h = l.match(/^(#{1,6})\s+(.*)$/);
    if (h) { flushAll(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); return; }

    // 待办（勾选可交互，修改 MD 原文）
    const todo = l.match(/^[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (todo) {
      flushPara(); flushTable();
      const checked = todo[1].toLowerCase() === 'x';
      out.push(`<div class="md-todo" data-todo-idx="${idx}"><span class="md-todo-box ${checked ? 'done' : ''}" data-todo-toggle="${idx}">${checked ? '✓' : ''}</span><span class="md-todo-text ${checked ? 'done' : ''}">${inline(todo[2])}</span></div>`);
      return;
    }

    // 列表（支持缩进嵌套；有序/无序）
    const li = l.match(/^(\s*)([-*+]+|\d+[.)])\s+(.*)$/);
    if (li) {
      flushPara(); flushTable();
      const indent = Math.floor(raw.replace(/\t/g, '    ').match(/^(\s*)/)[1].length / 2);
      const tag = /\d/.test(li[2]) ? 'ol' : 'ul';
      // 层级比栈顶深 → 开新层；浅 → 关掉多余层
      const top = listStack[listStack.length - 1];
      if (!top || indent > top.indent) {
        listStack.push({ tag, indent });
        out.push(`<${tag}>`);
      } else if (indent < top.indent) {
        closeLists(indent - 1);
        if (!listStack.length || listStack[listStack.length - 1].tag !== tag) {
          listStack.push({ tag, indent });
          out.push(`<${tag}>`);
        }
      } else if (top.tag !== tag) {
        listStack.pop(); out.push('</' + top.tag + '>');
        listStack.push({ tag, indent });
        out.push(`<${tag}>`);
      }
      out.push(`<li>${inline(li[3])}</li>`);
      return;
    }

    // 引用
    const quote = l.match(/^>\s?(.*)$/);
    if (quote) { flushPara(); flushTable(); out.push(`<blockquote>${inline(quote[1])}</blockquote>`); return; }

    para.push(inline(l));
  });
  if (inCode) out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>');
  flushAll();
  return out.join('\n');
}

// 切换待办勾选（修改 MD 原文）
function toggleTodo(md, idx) {
  const lines = (md || '').split('\n');
  let count = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([-*]\s+\[)([ xX])(\]\s+.*)$/);
    if (m) {
      if (count === idx) {
        lines[i] = m[1] + (m[2].toLowerCase() === 'x' ? ' ' : 'x') + m[3];
        return lines.join('\n');
      }
      count++;
    }
  }
  return md;
}

// ---------- 工具栏插入 ----------
function insertMd(textarea, prefix, suffix = '') {
  const s = textarea.selectionStart, e = textarea.selectionEnd;
  const sel = textarea.value.slice(s, e) || '文字';
  textarea.value = textarea.value.slice(0, s) + prefix + sel + suffix + textarea.value.slice(e);
  textarea.focus();
  textarea.selectionStart = s + prefix.length;
  textarea.selectionEnd = s + prefix.length + sel.length;
}

// ---------- 渲染 ----------
function getFiltered() {
  const notes = state.kbNotes || [];
  return notes.filter((n) => {
    if (ntCat !== '全部' && n.category !== ntCat) return false;
    if (ntQ) {
      const kw = ntQ.toLowerCase();
      return String(n.title || '').toLowerCase().includes(kw) || String(n.content || '').toLowerCase().includes(kw);
    }
    return true;
  });
}

function listCardsHtml(filtered, selId) {
  if (!filtered.length) return `<div class="lif-empty"><b>暂无笔记</b>点击「新建笔记」开始</div>`;
  return filtered.map((n) => `
    <div class="nt-card ${selId === n.id ? 'active' : ''}" data-nt-id="${n.id}">
      <div class="nt-card-tit">${esc(n.title || '未命名')}</div>
      <div class="nt-card-excerpt">${esc((n.content || '').slice(0, 70).replace(/[#*`>\-]/g, '')) || '无内容'}</div>
      <div class="nt-card-foot">
        <span class="nt-card-cat">${esc(n.category || '未分类')}</span>
        <span class="nt-card-date">${String(n.updated_at || '').slice(0, 10)}</span>
      </div>
    </div>`).join('');
}

function render() {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  const cats = state.kbCats || [];
  const filtered = getFiltered();
  const sel = ntSelId ? (state.kbNotes || []).find((n) => n.id === ntSelId) : null;

  viewEl.innerHTML = `
    <div class="kb-head">
      <div class="kb-head-ic">${icon("notes", { size: 24, stroke: 1.8 })}</div>
      <div class="kb-head-text">
        <div class="kb-head-tit">个人知识库</div>
        <div class="kb-head-sub">Markdown 笔记 · 分类管理 · 导入导出</div>
      </div>
      <div class="kb-head-actions">
        <button class="btn btn-sm btn-ghost" id="ntExport">导出 MD</button>
        <button class="btn btn-sm btn-ghost" id="ntImport">导入 MD</button>
        <input type="file" id="ntImportFile" accept=".md,text/markdown" style="display:none">
        <button class="btn btn-primary btn-sm" id="ntNew">${icon('plus', { size: 15, stroke: 2 })}新建笔记</button>
      </div>
    </div>
    <div class="kb-catbar">
      ${['全部', ...cats].map((c) => `<span class="kb-chip ${ntCat === c ? 'on' : ''}" data-nt-cat="${esc(c)}">${esc(c)}</span>`).join('')}
      <span class="kb-chip kb-chip-add" id="ntAddCat">＋ 分类</span>
    </div>
    <div class="kb-layout">
      <aside class="kb-side">
        <div class="kb-search-box">
          <span class="kb-search-ic">${icon('search', { size: 15, stroke: 2 })}</span>
          <input class="kb-search" id="ntSearch" placeholder="搜索标题 / 正文…" value="${esc(ntQ)}">
          ${ntQ ? `<button class="kb-search-clear" id="ntSearchClear" title="清空">×</button>` : ''}
        </div>
        <div class="kb-side-count">${filtered.length} 篇笔记</div>
        <div class="nt-list-body">
          ${listCardsHtml(filtered, ntSelId)}
        </div>
      </aside>
      <section class="kb-main">
        ${sel ? renderEditor(sel) : (ntNew ? renderEditor(null) : `<div class="nt-empty"><div class="nt-empty-ic">${icon('notes', { size: 28, stroke: 1.8 })}</div><div class="nt-empty-tit">还没有选中笔记</div><div class="nt-empty-sub">从左侧选择一篇笔记查看，或点击「新建笔记」开始记录</div></div>`)}
      </section>
    </div>`;
  bind();
}

// 只刷新列表（搜索时用，避免重建整个 DOM 导致输入框失焦）
function renderList() {
  const body = document.querySelector('.nt-list-body');
  if (!body) return;
  const filtered = getFiltered();
  body.innerHTML = listCardsHtml(filtered, ntSelId);
  const cnt = document.querySelector('.kb-side-count');
  if (cnt) cnt.textContent = `${filtered.length} 篇笔记`;
  const clear = document.querySelector('#ntSearchClear');
  if (clear && !ntQ) clear.remove();
  else if (!clear && ntQ) {
    const box = document.querySelector('.kb-search-box');
    if (box) {
      const b = document.createElement('button');
      b.className = 'kb-search-clear'; b.id = 'ntSearchClear'; b.title = '清空'; b.textContent = '×';
      b.addEventListener('click', () => { const i = document.querySelector('#ntSearch'); if (i) { i.value = ''; ntQ = ''; renderList(); i.focus(); } });
      box.appendChild(b);
    }
  }
  // 重新绑定卡片点击
  body.querySelectorAll('[data-nt-id]').forEach((c) => c.addEventListener('click', () => {
    ntSelId = Number(c.dataset.ntId); ntEdit = false; ntNew = false; render();
  }));
}

function renderEditor(n) {
  if (ntEdit || ntNew) {
    return `
      <div class="nt-edit-head">
        <input class="nt-title-input" id="ntTitle" placeholder="笔记标题" value="${esc(n ? n.title : '')}">
      </div>
      <div class="nt-edit-bar">
        <input class="nt-cat-input" id="ntCatInput" placeholder="分类（可选）" value="${esc(n ? (n.category || '') : '')}">
        <div class="nt-edit-actions">
          <button class="btn btn-sm" id="ntCancelEdit">取消</button>
          <button class="btn btn-primary btn-sm" id="ntSave">保存</button>
        </div>
      </div>
      <div class="nt-toolbar">
        <button data-md-cmd="bold" title="加粗"><b>B</b></button>
        <button data-md-cmd="italic" title="斜体"><i>I</i></button>
        <button data-md-cmd="h1" title="标题">H1</button>
        <button data-md-cmd="h2" title="标题2">H2</button>
        <button data-md-cmd="ul" title="列表">• 列表</button>
        <button data-md-cmd="todo" title="待办">☐</button>
        <button data-md-cmd="link" title="链接">🔗</button>
        <button data-md-cmd="code" title="代码">{ }</button>
        <button data-md-cmd="quote" title="引用">❝</button>
      </div>
      <textarea class="nt-body" id="ntBody" placeholder="用 Markdown 写点什么…">${esc(n ? n.content : '')}</textarea>
      <div class="nt-edit-hint">支持 Markdown：**加粗** *斜体* # 标题 - 列表 - [ ] 待办</div>`;
  }
  // 只读模式
  return `
    <div class="nt-read-head">
      <div class="nt-read-tit-block">
        <div class="nt-read-tit">${esc(n.title || '未命名')}</div>
        <div class="nt-read-meta">
          <span class="nt-read-cat">${esc(n.category || '未分类')}</span>
          <span class="nt-read-sep">·</span>
          <span>更新于 ${String(n.updated_at || '').slice(0, 10)}</span>
        </div>
      </div>
      <div class="nt-read-actions">
        <button class="btn btn-sm" id="ntEdit">编辑</button>
        <button class="btn btn-sm btn-danger" id="ntDel">删除</button>
      </div>
    </div>
    <div class="nt-md" id="ntMd">${mdToHtml(n.content || '')}</div>`;
}

// ---------- 事件绑定 ----------
function bind() {
  const v = document.getElementById('view');
  if (!v) return;
  // 分类
  v.querySelectorAll('[data-nt-cat]').forEach((s) => s.addEventListener('click', () => { ntCat = s.dataset.ntCat; render(); }));
  v.querySelector('#ntAddCat')?.addEventListener('click', async () => {
    const name = await promptDialog({ title: '新建分类', label: '分类名称', placeholder: '如：计价依据' });
    if (name) { ntCat = name; render(); }
  });
  // 搜索（只刷新列表，保留输入框焦点）
  const searchInput = v.querySelector('#ntSearch');
  searchInput?.addEventListener('input', (e) => { ntQ = e.target.value; renderList(); });
  v.querySelector('#ntSearchClear')?.addEventListener('click', () => {
    if (searchInput) { searchInput.value = ''; ntQ = ''; renderList(); searchInput.focus(); }
  });
  // 选中笔记
  v.querySelectorAll('[data-nt-id]').forEach((c) => c.addEventListener('click', () => {
    ntSelId = Number(c.dataset.ntId); ntEdit = false; ntNew = false; render();
  }));
  // 新建
  v.querySelector('#ntNew')?.addEventListener('click', () => { ntSelId = null; ntNew = true; ntEdit = true; render(); });
  // 编辑/删除
  v.querySelector('#ntEdit')?.addEventListener('click', () => { ntEdit = true; render(); });
  v.querySelector('#ntDel')?.addEventListener('click', async () => {
    if (!ntSelId) return;
    const ok = await confirmDialog({ title: '确认删除？', message: '删除这篇笔记后不可恢复', okText: '删除' });
    if (!ok) return;
    await api(`/api/kb/notes/${ntSelId}`, { method: 'DELETE' });
    ntSelId = null;
    await reload();
  });
  v.querySelector('#ntCancelEdit')?.addEventListener('click', () => { ntEdit = false; ntNew = false; if (ntNew) ntSelId = null; render(); });
  // 保存
  v.querySelector('#ntSave')?.addEventListener('click', saveNote);
  // 工具栏
  v.querySelectorAll('[data-md-cmd]').forEach((b) => b.addEventListener('click', () => {
    const ta = v.querySelector('#ntBody');
    if (!ta) return;
    const cmd = b.dataset.mdCmd;
    if (cmd === 'bold') insertMd(ta, '**', '**');
    else if (cmd === 'italic') insertMd(ta, '*', '*');
    else if (cmd === 'h1') insertMd(ta, '# ');
    else if (cmd === 'h2') insertMd(ta, '## ');
    else if (cmd === 'ul') insertMd(ta, '- ');
    else if (cmd === 'todo') insertMd(ta, '- [ ] ');
    else if (cmd === 'link') insertMd(ta, '[', '](url)');
    else if (cmd === 'code') insertMd(ta, '`', '`');
    else if (cmd === 'quote') insertMd(ta, '> ');
  }));
  // 待办勾选（只读模式）
  v.querySelectorAll('[data-todo-toggle]').forEach((sp) => sp.addEventListener('click', async () => {
    if (!ntSelId) return;
    const n = (state.kbNotes || []).find((x) => x.id === ntSelId);
    if (!n) return;
    const idx = Number(sp.dataset.todoToggle);
    const newContent = toggleTodo(n.content, idx);
    const updated = await api(`/api/kb/notes/${ntSelId}`, { method: 'PUT', body: { content: newContent } });
    n.content = updated.content;
    n.updated_at = updated.updated_at;
    render();
  }));
  // 导出
  v.querySelector('#ntExport')?.addEventListener('click', () => {
    const n = ntSelId ? (state.kbNotes || []).find((x) => x.id === ntSelId) : null;
    if (!n) { toast('请先选择一篇笔记'); return; }
    const md = '# ' + n.title + '\n\n' + (n.content || '') + '\n';
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (n.title || '笔记').replace(/[\\/:*?"<>|]/g, '_') + '.md';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast('已导出');
  });
  // 导入
  v.querySelector('#ntImport')?.addEventListener('click', () => v.querySelector('#ntImportFile')?.click());
  v.querySelector('#ntImportFile')?.addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = async () => {
      const txt = String(rd.result || '');
      const t = txt.match(/^\s*#\s+(.+)$/m);
      const body = txt.replace(/^\s*#\s+.+$/m, '').trim();
      const title = t ? t[1].trim() : f.name.replace(/\.md$/i, '');
      await api('/api/kb/notes', { method: 'POST', body: { title, content: body, category: ntCat === '全部' ? null : ntCat } });
      toast('已导入');
      await reload();
    };
    rd.readAsText(f, 'UTF-8');
  });
}

async function saveNote() {
  const v = document.getElementById('view');
  const title = v.querySelector('#ntTitle')?.value?.trim() || '未命名笔记';
  const content = v.querySelector('#ntBody')?.value || '';
  const category = v.querySelector('#ntCatInput')?.value?.trim() || null;
  if (ntSelId) {
    const updated = await api(`/api/kb/notes/${ntSelId}`, { method: 'PUT', body: { title, content, category } });
    const idx = (state.kbNotes || []).findIndex((x) => x.id === ntSelId);
    if (idx >= 0) state.kbNotes[idx] = updated;
  } else {
    const created = await api('/api/kb/notes', { method: 'POST', body: { title, content, category } });
    ntSelId = created.id;
    state.kbNotes = [created, ...(state.kbNotes || [])];
  }
  ntEdit = false; ntNew = false;
  toast('已保存');
  // 刷新分类列表
  const r = await api('/api/kb/notes');
  state.kbCats = r.categories || [];
  render();
}

// ---------- 样式 ----------
// 页面样式已抽到 public/css/pages.css（第 4 批），不再由 JS 注入 <style>
// 好处：样式可被浏览器正常缓存、抽离时序不再影响优先级、也不会跨页互相覆盖。

export { render };
