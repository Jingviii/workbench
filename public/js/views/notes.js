'use strict';

// 个人知识库：Markdown 笔记 + 分类 / 标签 / 置顶 + 搜索高亮 + 自动保存 + 预览 + 导入导出
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { toast, err } from '../components/toast.js';
import { confirmDialog, promptDialog } from '../components/modal.js';
import { icon } from '../icons.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

let ntCat = '全部';
let ntTag = '';
let ntQ = '';
let ntSelId = null;     // 当前选中笔记 id（null = 不显示编辑区）
let ntEdit = false;     // 是否处于编辑态
let ntNew = false;      // 是否新建空笔记
let ntPreviewOn = false;
let ntAutoTimer = null;
let ntDirty = false;
let ntSaving = false;

export async function load() {
  const r = await api('/api/kb/notes');
  state.kbNotes = r.items || [];
  state.kbCats = r.categories || [];
}
const reload = async () => { await load(); refresh(); };

// ---------- 标签 / 搜索高亮 ----------
function parseTags(raw) {
  return [...new Set(String(raw || '').split(/[,，;；]+/).map((s) => s.trim()).filter(Boolean))].slice(0, 16);
}
function tagsOf(n) { return parseTags(n && n.tags); }
function allTags(notes) {
  const out = new Set();
  (notes || []).forEach((n) => tagsOf(n).forEach((t) => out.add(t)));
  return [...out].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}
function markText(text, q) {
  const s = String(text || '');
  if (!q) return esc(s);
  const lower = s.toLowerCase(), ql = String(q).toLowerCase();
  let out = '', last = 0, idx;
  while ((idx = lower.indexOf(ql, last)) >= 0) {
    out += esc(s.slice(last, idx)) + '<mark>' + esc(s.slice(idx, idx + q.length)) + '</mark>';
    last = idx + q.length;
  }
  return out + esc(s.slice(last));
}
function excerptOf(n, q) {
  const clean = String(n.content || '').replace(/[#*`>|_[\]()!-]/g, ' ').replace(/\s+/g, ' ').trim();
  const max = 72;
  if (!q) return clean.slice(0, max) + (clean.length > max ? '…' : '');
  const i = clean.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return clean.slice(0, max) + (clean.length > max ? '…' : '');
  const start = Math.max(0, i - 26);
  const end = Math.min(clean.length, i + q.length + 44);
  return (start > 0 ? '…' : '') + clean.slice(start, end) + (end < clean.length ? '…' : '');
}
function extractHeadings(md) {
  const out = [];
  let inCode = false;
  for (const raw of String(md || '').split('\n')) {
    const l = raw.trim();
    if (l.startsWith('```')) { inCode = !inCode; continue; }
    if (inCode) continue;
    const m = l.match(/^(#{1,4})\s+(.+)$/);
    if (m) out.push({ level: m[1].length, text: m[2].replace(/[*`_~]/g, '').trim() });
  }
  return out;
}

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
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

// ---------- 过滤 ----------
function getFiltered() {
  const notes = (state.kbNotes || []).slice().sort((a, b) => {
    const pa = a.pinned ? 1 : 0, pb = b.pinned ? 1 : 0;
    if (pa !== pb) return pb - pa;
    const ut = String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    return ut !== 0 ? ut : (b.id - a.id);
  });
  return notes.filter((n) => {
    if (ntCat !== '全部' && n.category !== ntCat) return false;
    if (ntTag && !tagsOf(n).includes(ntTag)) return false;
    if (ntQ) {
      const kw = ntQ.toLowerCase();
      return String(n.title || '').toLowerCase().includes(kw)
        || String(n.content || '').toLowerCase().includes(kw)
        || String(n.tags || '').toLowerCase().includes(kw)
        || String(n.category || '').toLowerCase().includes(kw);
    }
    return true;
  });
}

function listCardsHtml(filtered, selId) {
  if (!filtered.length) {
    const filtering = ntQ || ntTag || ntCat !== '全部';
    return `<div class="lif-empty"><b>${filtering ? '没有匹配的笔记' : '暂无笔记'}</b>${filtering ? '换个关键词或标签试试' : '点击「新建笔记」开始'}</div>`;
  }
  return filtered.map((n) => {
    const tags = tagsOf(n).slice(0, 2);
    return `
    <div class="nt-card ${selId === n.id ? 'active' : ''}${n.pinned ? ' is-pinned' : ''}" data-nt-id="${n.id}">
      <div class="nt-card-top">
        <div class="nt-card-tit">${markText(n.title || '未命名', ntQ)}</div>
        <button type="button" class="nt-pin-btn${n.pinned ? ' on' : ''}" data-nt-pin="${n.id}" title="${n.pinned ? '取消置顶' : '置顶'}" aria-label="${n.pinned ? '取消置顶' : '置顶'}">${icon('star', { size: 14, stroke: 1.9 })}</button>
      </div>
      <div class="nt-card-excerpt">${markText(excerptOf(n, ntQ), ntQ) || '无内容'}</div>
      ${tags.length ? `<div class="nt-card-tags">${tags.map((t) => `<span class="nt-tag">${esc(t)}</span>`).join('')}</div>` : ''}
      <div class="nt-card-foot">
        <span class="nt-card-cat">${esc(n.category || '未分类')}</span>
        <span class="nt-card-date">${String(n.updated_at || '').slice(0, 10)}</span>
      </div>
    </div>`;
  }).join('');
}

function render() {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  const cats = state.kbCats || [];
  const tags = allTags(state.kbNotes || []);
  if (ntTag && !tags.includes(ntTag)) ntTag = '';
  const filtered = getFiltered();
  const sel = ntSelId ? (state.kbNotes || []).find((n) => n.id === ntSelId) : null;

  viewEl.innerHTML = `
    <div class="kb-head">
      <div class="kb-head-ic">${icon("notes", { size: 24, stroke: 1.8 })}</div>
      <div class="kb-head-text">
        <div class="kb-head-tit">个人知识库</div>
        <div class="kb-head-sub">Markdown 笔记 · 自动保存 · 标签 · 导入导出</div>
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
    ${tags.length ? `<div class="kb-tagbar">
      <span class="kb-tagbar-label">${icon('star', { size: 13, stroke: 1.8 })}标签</span>
      ${tags.map((t) => `<button type="button" class="kb-tag-chip${ntTag === t ? ' on' : ''}" data-nt-tag="${esc(t)}">${esc(t)}</button>`).join('')}
      ${ntTag ? '<button type="button" class="kb-tag-clear" data-nt-tag="">清除标签</button>' : ''}
    </div>` : ''}
    <div class="kb-layout">
      <aside class="kb-side">
        <div class="kb-search-box">
          <span class="kb-search-ic">${icon('search', { size: 15, stroke: 2 })}</span>
          <input class="kb-search" id="ntSearch" placeholder="搜索标题 / 正文 / 标签…" value="${esc(ntQ)}">
          ${ntQ ? '<button class="kb-search-clear" id="ntSearchClear" title="清空">×</button>' : ''}
        </div>
        <div class="kb-side-count">${filtered.length} 篇笔记${ntQ ? ` · 搜索「${esc(ntQ)}」` : ''}</div>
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
  if (cnt) cnt.textContent = `${filtered.length} 篇笔记${ntQ ? ` · 搜索「${ntQ}」` : ''}`;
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
  bindListActions(body);
}

function bindListActions(root) {
  if (!root) return;
  root.querySelectorAll('[data-nt-id]').forEach((c) => c.addEventListener('click', async (e) => {
    if (e.target.closest && e.target.closest('[data-nt-pin]')) return;
    if (ntEdit || ntNew) await flushAutoSave();
    ntSelId = Number(c.dataset.ntId); ntEdit = false; ntNew = false; render();
  }));
  root.querySelectorAll('[data-nt-pin]').forEach((b) => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    const id = Number(b.dataset.ntPin);
    const n = (state.kbNotes || []).find((x) => x.id === id);
    if (!n) return;
    try {
      const updated = await api(`/api/kb/notes/${id}`, { method: 'PUT', body: { pinned: !n.pinned } });
      const i = (state.kbNotes || []).findIndex((x) => x.id === id);
      if (i >= 0) state.kbNotes[i] = updated;
      renderList();
      toast(updated.pinned ? '已置顶' : '已取消置顶');
    } catch (e2) { err(e2.message); }
  }));
}

function renderEditor(n) {
  if (ntEdit || ntNew) {
    const previewHtml = mdToHtml(n ? n.content : '');
    return `
      <div class="nt-edit-head">
        <input class="nt-title-input" id="ntTitle" placeholder="笔记标题" value="${esc(n ? n.title : '')}">
      </div>
      <div class="nt-edit-bar">
        <input class="nt-cat-input" id="ntCatInput" placeholder="分类（可选）" value="${esc(n ? (n.category || '') : '')}">
        <input class="nt-cat-input nt-tags-input" id="ntTagsInput" placeholder="标签（逗号分隔，可选）" value="${esc(n ? tagsOf(n).join(', ') : '')}">
        <div class="nt-edit-actions">
          <span class="nt-save-state" id="ntSaveState">${n ? '自动保存已开启' : '输入后自动保存'}</span>
          <button type="button" class="btn btn-sm" id="ntPreviewToggle">${ntPreviewOn ? '收起预览' : '预览'}</button>
          <button type="button" class="btn btn-sm" id="ntCancelEdit">取消</button>
          <button type="button" class="btn btn-primary btn-sm" id="ntSave">保存</button>
        </div>
      </div>
      <div class="nt-toolbar">
        <button type="button" data-md-cmd="bold" title="加粗"><b>B</b></button>
        <button type="button" data-md-cmd="italic" title="斜体"><i>I</i></button>
        <button type="button" data-md-cmd="h1" title="标题">H1</button>
        <button type="button" data-md-cmd="h2" title="标题2">H2</button>
        <button type="button" data-md-cmd="ul" title="列表">• 列表</button>
        <button type="button" data-md-cmd="todo" title="待办">☐</button>
        <button type="button" data-md-cmd="link" title="链接">🔗</button>
        <button type="button" data-md-cmd="code" title="代码">{ }</button>
        <button type="button" data-md-cmd="quote" title="引用">❝</button>
      </div>
      <div class="nt-edit-split${ntPreviewOn ? ' preview-on' : ''}" id="ntSplit">
        <textarea class="nt-body" id="ntBody" placeholder="用 Markdown 写点什么…">${esc(n ? n.content : '')}</textarea>
        <div class="nt-md nt-edit-preview" id="ntPreview">${previewHtml}</div>
      </div>
      <div class="nt-edit-hint">支持 Markdown：**加粗** *斜体* # 标题 - 列表 - [ ] 待办；输入自动保存，可点「预览」边写边看。</div>`;
  }
  // 只读模式
  const headings = extractHeadings(n.content);
  const tags = tagsOf(n);
  return `
    <div class="nt-read-head">
      <div class="nt-read-tit-block">
        <div class="nt-read-tit">${esc(n.title || '未命名')}</div>
        <div class="nt-read-meta">
          <span class="nt-read-cat">${esc(n.category || '未分类')}</span>
          ${tags.map((t) => `<span class="nt-tag">${esc(t)}</span>`).join('')}
          <span class="nt-read-sep">·</span>
          <span>更新于 ${String(n.updated_at || '').slice(0, 10)}</span>
        </div>
      </div>
      <div class="nt-read-actions">
        <button type="button" class="btn btn-sm nt-pin-btn-text${n.pinned ? ' on' : ''}" id="ntPin" title="${n.pinned ? '取消置顶' : '置顶'}">${icon('star', { size: 14, stroke: 1.9 })}<span>${n.pinned ? '已置顶' : '置顶'}</span></button>
        <button class="btn btn-sm" id="ntEdit">编辑</button>
        <button class="btn btn-sm btn-danger" id="ntDel">删除</button>
      </div>
    </div>
    <div class="nt-read-body${headings.length >= 2 ? ' has-outline' : ''}">
      ${headings.length >= 2 ? `<aside class="nt-outline" aria-label="目录"><div class="nt-outline-title">目录</div>${headings.map((h, i) => `<button type="button" class="nt-outline-item lv${h.level}" data-nt-h="${i}">${esc(h.text)}</button>`).join('')}</aside>` : ''}
      <div class="nt-md" id="ntMd">${mdToHtml(n.content || '')}</div>
    </div>`;
}

// ---------- 自动保存 ----------
function setSaveState(text, tone = '') {
  const el = document.querySelector('#ntSaveState');
  if (!el) return;
  el.textContent = text;
  el.className = 'nt-save-state' + (tone ? ' ' + tone : '');
}
function noteFormValues() {
  const v = document.getElementById('view');
  return {
    title: v.querySelector('#ntTitle')?.value?.trim() || '',
    content: v.querySelector('#ntBody')?.value || '',
    category: v.querySelector('#ntCatInput')?.value?.trim() || '',
    tags: parseTags(v.querySelector('#ntTagsInput')?.value || '').join(', '),
  };
}
function recomputeCats() {
  state.kbCats = [...new Set((state.kbNotes || []).map((n) => n.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

async function saveNoteData({ auto = false } = {}) {
  if (ntSaving) return null;
  const vals = noteFormValues();
  if (!ntSelId && !vals.title && !vals.content.trim()) {
    if (!auto) toast('请先写点内容再保存');
    return null;
  }
  const title = vals.title || '未命名笔记';
  const payload = { title, content: vals.content, category: vals.category || null, tags: vals.tags || null };
  ntSaving = true;
  setSaveState('正在保存…', 'saving');
  try {
    let row;
    if (ntSelId) {
      row = await api(`/api/kb/notes/${ntSelId}`, { method: 'PUT', body: payload });
      const idx = (state.kbNotes || []).findIndex((x) => x.id === ntSelId);
      if (idx >= 0) state.kbNotes[idx] = row; else state.kbNotes = [row, ...(state.kbNotes || [])];
    } else {
      row = await api('/api/kb/notes', { method: 'POST', body: payload });
      ntSelId = row.id;
      ntNew = false;
      state.kbNotes = [row, ...(state.kbNotes || []).filter((x) => x.id !== row.id)];
    }
    ntDirty = false;
    recomputeCats();
    setSaveState('已自动保存 ' + new Date().toTimeString().slice(0, 5), 'saved');
    renderList();
    return row;
  } catch (e) {
    setSaveState('保存失败：' + e.message, 'error');
    err(e.message);
    return null;
  } finally {
    ntSaving = false;
  }
}

async function flushAutoSave() {
  if (!(ntEdit || ntNew) || !ntDirty) return;
  if (ntAutoTimer) { clearTimeout(ntAutoTimer); ntAutoTimer = null; }
  await saveNoteData({ auto: true });
}

function scheduleAutoSave() {
  ntDirty = true;
  setSaveState('有修改，等待保存…', 'dirty');
  if (ntAutoTimer) clearTimeout(ntAutoTimer);
  ntAutoTimer = setTimeout(() => {
    ntAutoTimer = null;
    saveNoteData({ auto: true });
  }, 650);
}

// ---------- 事件绑定 ----------
function bind() {
  const v = document.getElementById('view');
  if (!v) return;
  // 分类 / 标签筛选
  v.querySelectorAll('[data-nt-cat]').forEach((s) => s.addEventListener('click', async () => {
    await flushAutoSave();
    ntCat = s.dataset.ntCat; render();
  }));
  v.querySelector('#ntAddCat')?.addEventListener('click', async () => {
    const name = await promptDialog({ title: '新建分类', label: '分类名称', placeholder: '如：计价依据' });
    if (name) { await flushAutoSave(); ntCat = name; render(); }
  });
  v.querySelectorAll('[data-nt-tag]').forEach((b) => b.addEventListener('click', async () => {
    await flushAutoSave();
    const t = b.dataset.ntTag;
    ntTag = (!t || t === ntTag) ? '' : t;
    render();
  }));
  // 搜索（只刷新列表，保留输入框焦点）
  const searchInput = v.querySelector('#ntSearch');
  searchInput?.addEventListener('input', (e) => { ntQ = e.target.value; renderList(); });
  v.querySelector('#ntSearchClear')?.addEventListener('click', () => {
    if (searchInput) { searchInput.value = ''; ntQ = ''; renderList(); searchInput.focus(); }
  });
  // 卡片选中 / 置顶
  bindListActions(v.querySelector('.nt-list-body'));
  // 新建
  v.querySelector('#ntNew')?.addEventListener('click', async () => {
    await flushAutoSave();
    ntSelId = null; ntNew = true; ntEdit = true; ntPreviewOn = false; ntDirty = false;
    render();
    setTimeout(() => v.querySelector('#ntTitle')?.focus(), 0);
  });
  // 详情操作
  v.querySelector('#ntEdit')?.addEventListener('click', () => { ntEdit = true; render(); });
  v.querySelector('#ntPin')?.addEventListener('click', async () => {
    const n = (state.kbNotes || []).find((x) => x.id === ntSelId);
    if (!n) return;
    try {
      const updated = await api(`/api/kb/notes/${n.id}`, { method: 'PUT', body: { pinned: !n.pinned } });
      await load();
      render();
      toast(updated.pinned ? '已置顶' : '已取消置顶');
    } catch (e) { err(e.message); }
  });
  v.querySelector('#ntDel')?.addEventListener('click', async () => {
    if (!ntSelId) return;
    const ok = await confirmDialog({ title: '确认删除？', message: '删除这篇笔记后不可恢复', okText: '删除' });
    if (!ok) return;
    await api(`/api/kb/notes/${ntSelId}`, { method: 'DELETE' });
    ntSelId = null;
    await reload();
  });
  v.querySelector('#ntCancelEdit')?.addEventListener('click', () => {
    if (ntAutoTimer) { clearTimeout(ntAutoTimer); ntAutoTimer = null; }
    ntDirty = false; ntEdit = false; ntNew = false;
    if (!ntSelId) ntSelId = null;
    render();
  });
  // 保存（显式）
  v.querySelector('#ntSave')?.addEventListener('click', async () => {
    if (ntAutoTimer) { clearTimeout(ntAutoTimer); ntAutoTimer = null; }
    const row = await saveNoteData({ auto: false });
    if (!row) return;
    ntEdit = false; ntNew = false;
    toast('已保存');
    await load();
    render();
  });
  // 编辑区输入：自动保存 + 实时预览
  const body = v.querySelector('#ntBody');
  const preview = v.querySelector('#ntPreview');
  const markDirty = () => {
    scheduleAutoSave();
    if (preview && ntPreviewOn) preview.innerHTML = mdToHtml(body ? body.value : '');
  };
  ['#ntTitle', '#ntCatInput', '#ntTagsInput', '#ntBody'].forEach((sel) => {
    const el = v.querySelector(sel);
    el?.addEventListener('input', markDirty);
  });
  v.querySelector('#ntPreviewToggle')?.addEventListener('click', () => {
    ntPreviewOn = !ntPreviewOn;
    const split = v.querySelector('#ntSplit');
    if (split) split.classList.toggle('preview-on', ntPreviewOn);
    const btn = v.querySelector('#ntPreviewToggle');
    if (btn) btn.textContent = ntPreviewOn ? '收起预览' : '预览';
    if (preview) preview.innerHTML = mdToHtml(body ? body.value : '');
  });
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
  // 目录大纲
  v.querySelectorAll('[data-nt-h]').forEach((b) => b.addEventListener('click', () => {
    const hs = v.querySelectorAll('#ntMd h1, #ntMd h2, #ntMd h3, #ntMd h4');
    const target = hs[Number(b.dataset.ntH)];
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
  v.querySelector('#ntExport')?.addEventListener('click', async () => {
    await flushAutoSave();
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
  // 导入（同名提醒 + 重置文件输入）
  v.querySelector('#ntImport')?.addEventListener('click', () => v.querySelector('#ntImportFile')?.click());
  v.querySelector('#ntImportFile')?.addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const inputEl = e.target;
    const rd = new FileReader();
    rd.onload = async () => {
      const txt = String(rd.result || '');
      const t = txt.match(/^\s*#\s+(.+)$/m);
      const body2 = txt.replace(/^\s*#\s+.+$/m, '').trim();
      const title = t ? t[1].trim() : f.name.replace(/\.md$/i, '');
      const dup = (state.kbNotes || []).some((n) => String(n.title || '').trim() === title);
      if (dup) {
        const ok = await confirmDialog({
          title: '发现同名笔记',
          message: `已有同名笔记「${title}」，继续导入会新建一篇同名笔记，是否继续？`,
          danger: false,
          okText: '继续导入',
        });
        if (!ok) { inputEl.value = ''; return; }
      }
      await flushAutoSave();
      await api('/api/kb/notes', { method: 'POST', body: { title, content: body2, category: ntCat === '全部' ? null : ntCat } });
      toast('已导入');
      inputEl.value = '';
      await reload();
    };
    rd.readAsText(f, 'UTF-8');
  });
}

// ---------- 样式 ----------
// 页面样式已抽到 public/css/pages.css（第 4 批），不再由 JS 注入 <style>
// 好处：样式可被浏览器正常缓存、抽离时序不再影响优先级、也不会跨页互相覆盖。

export { render };
