'use strict';

// 个人知识库：Markdown 笔记 + 分类 + 搜索 + 导入导出
import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { toast } from '../components/toast.js';
import { confirmDialog } from '../components/modal.js';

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

// ---------- Markdown 渲染 ----------
function mdToHtml(md) {
  const t = esc(md || '');
  const lines = t.split('\n');
  const out = [];
  let para = [];
  const flush = () => { if (para.length) { out.push('<p>' + para.join('<br>') + '</p>'); para = []; } };
  const inline = (s) => s
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank">$1</a>');
  lines.forEach((line, idx) => {
    const l = line.trim();
    if (!l) { flush(); return; }
    const h = l.match(/^(#{1,6})\s+(.*)$/);
    if (h) { flush(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); return; }
    const todo = l.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
    if (todo) {
      flush();
      const checked = todo[1].toLowerCase() === 'x';
      out.push(`<div class="md-todo" data-todo-idx="${idx}"><span class="md-todo-box ${checked ? 'done' : ''}" data-todo-toggle="${idx}">${checked ? '✓' : ''}</span><span class="md-todo-text ${checked ? 'done' : ''}">${inline(todo[2])}</span></div>`);
      return;
    }
    const li = l.match(/^[-*]\s+(.*)$/);
    if (li) { flush(); out.push(`<div class="md-li">• ${inline(li[1])}</div>`); return; }
    const quote = l.match(/^>\s+(.*)$/);
    if (quote) { flush(); out.push(`<blockquote>${inline(quote[1])}</blockquote>`); return; }
    const code = l.match(/^```/);
    if (code) { flush(); return; }
    para.push(inline(l));
  });
  flush();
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
function render() {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  injectStyle();
  const notes = state.kbNotes || [];
  const cats = state.kbCats || [];
  const filtered = notes.filter((n) => {
    if (ntCat !== '全部' && n.category !== ntCat) return false;
    if (ntQ) {
      const kw = ntQ.toLowerCase();
      return String(n.title || '').toLowerCase().includes(kw) || String(n.content || '').toLowerCase().includes(kw);
    }
    return true;
  });

  const sel = ntSelId ? notes.find((n) => n.id === ntSelId) : null;

  viewEl.innerHTML = `
    <div class="lif-page-head">
      <div class="lif-page-ic">📚</div>
      <div><div class="lif-page-tit">个人知识库</div><div class="lif-page-desc">Markdown 笔记 · 分类管理 · 导入导出</div></div>
      <div style="display:flex;gap:8px;margin-left:auto">
        <button class="btn btn-sm" id="ntExport">导出 MD</button>
        <button class="btn btn-sm" id="ntImport">导入 MD</button>
        <input type="file" id="ntImportFile" accept=".md,text/markdown" style="display:none">
        <button class="btn btn-primary btn-sm" id="ntNew">＋ 新建笔记</button>
      </div>
    </div>
    <div class="nt-cats">
      ${['全部', ...cats].map((c) => `<span class="nt-cat ${ntCat === c ? 'active' : ''}" data-nt-cat="${esc(c)}">${esc(c)}</span>`).join('')}
      <span class="nt-cat-add" id="ntAddCat">＋ 分类</span>
    </div>
    <div class="nt-layout">
      <div class="nt-list">
        <input class="input nt-search" id="ntSearch" placeholder="搜索标题/正文…" value="${esc(ntQ)}">
        <div class="nt-list-body">
          ${filtered.length ? filtered.map((n) => `
            <div class="nt-card ${sel && sel.id === n.id ? 'active' : ''}" data-nt-id="${n.id}">
              <div class="nt-card-tit">${esc(n.title || '未命名')}</div>
              <div class="nt-card-excerpt">${esc((n.content || '').slice(0, 60).replace(/[#*`>\-]/g, ''))}</div>
              <div class="nt-card-meta">${esc(n.category || '未分类')} · ${String(n.updated_at || '').slice(0, 10)}</div>
            </div>`).join('') : `<div class="lif-empty"><b>暂无笔记</b>点击「新建笔记」开始</div>`}
        </div>
      </div>
      <div class="nt-editor">
        ${sel ? renderEditor(sel) : (ntNew ? renderEditor(null) : `<div class="nt-empty"><div class="nt-empty-ic">📝</div><div>选择笔记查看，或新建笔记</div></div>`)}
      </div>
    </div>`;
  bind();
}

function renderEditor(n) {
  if (ntEdit || ntNew) {
    return `
      <div class="nt-edit-head">
        <input class="input nt-title-input" id="ntTitle" placeholder="笔记标题" value="${esc(n ? n.title : '')}">
        <div style="display:flex;gap:8px">
          <input class="input nt-cat-input" id="ntCatInput" placeholder="分类" value="${esc(n ? (n.category || '') : '')}" style="width:100px">
          <button class="btn btn-primary btn-sm" id="ntSave">保存</button>
          <button class="btn btn-sm" id="ntCancelEdit">取消</button>
        </div>
      </div>
      <div class="nt-toolbar">
        <button data-md-cmd="bold" title="加粗"><b>B</b></button>
        <button data-md-cmd="italic" title="斜体"><i>I</i></button>
        <button data-md-cmd="h1" title="标题">H1</button>
        <button data-md-cmd="h2" title="标题2">H2</button>
        <button data-md-cmd="ul" title="列表">• 列表</button>
        <button data-md-cmd="todo" title="待办">☐ 待办</button>
        <button data-md-cmd="link" title="链接">🔗</button>
        <button data-md-cmd="code" title="代码">{ }</button>
        <button data-md-cmd="quote" title="引用">❝</button>
      </div>
      <textarea class="input nt-body" id="ntBody" placeholder="用 Markdown 写笔记…">${esc(n ? n.content : '')}</textarea>
      <div class="nt-edit-hint">支持 Markdown：**加粗** *斜体* # 标题 - 列表 - [ ] 待办</div>`;
  }
  // 只读模式
  return `
    <div class="nt-read-head">
      <div>
        <div class="nt-read-tit">${esc(n.title || '未命名')}</div>
        <div class="nt-read-meta">${esc(n.category || '未分类')} · 更新于 ${String(n.updated_at || '').slice(0, 10)}</div>
      </div>
      <div style="display:flex;gap:6px">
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
  v.querySelector('#ntAddCat')?.addEventListener('click', () => {
    const name = window.prompt('新建分类名称');
    if (name && name.trim()) { ntCat = name.trim(); render(); }
  });
  // 搜索
  v.querySelector('#ntSearch')?.addEventListener('input', (e) => { ntQ = e.target.value; render(); });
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
function injectStyle() {
  if (document.getElementById('wk-notes-style')) return;
  const css = `
  .lif-page-head{display:flex;align-items:center;gap:14px;margin-bottom:16px;flex-wrap:wrap}
  .lif-page-ic{width:46px;height:46px;border-radius:13px;background:var(--primary-soft);color:var(--primary);display:flex;align-items:center;justify-content:center;flex:none;font-size:24px}
  .lif-page-tit{font-size:21px;font-weight:800;letter-spacing:.3px;line-height:1.25}
  .lif-page-desc{font-size:12.5px;color:var(--text-3);margin-top:3px}
  .lif-empty{padding:32px;text-align:center;color:var(--text-3)}
  .nt-cats{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
  .nt-cat{padding:5px 14px;border-radius:16px;background:var(--gray-bg);font-size:13px;cursor:pointer}
  .nt-cat.active{background:var(--primary);color:#fff}
  .nt-cat-add{padding:5px 10px;border-radius:16px;border:1px dashed var(--border);font-size:13px;cursor:pointer;color:var(--text-3)}
  .nt-layout{display:grid;grid-template-columns:320px 1fr;gap:16px}
  .nt-list{display:flex;flex-direction:column}
  .nt-search{margin-bottom:10px}
  .nt-list-body{flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:8px}
  .nt-card{padding:12px;border:1px solid var(--border);border-radius:8px;cursor:pointer}
  .nt-card:hover{border-color:var(--primary)}
  .nt-card.active{border-color:var(--primary);background:var(--primary-soft)}
  .nt-card-tit{font-weight:700;font-size:14px;margin-bottom:4px}
  .nt-card-excerpt{font-size:12px;color:var(--text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .nt-card-meta{font-size:11px;color:var(--text-3);margin-top:4px}
  .nt-editor{border:1px solid var(--border);border-radius:8px;padding:16px;min-height:500px;display:flex;flex-direction:column}
  .nt-edit-head{display:flex;gap:10px;margin-bottom:10px}
  .nt-title-input{flex:1;font-size:18px;font-weight:700}
  .nt-toolbar{display:flex;gap:4px;margin-bottom:10px;flex-wrap:wrap}
  .nt-toolbar button{padding:4px 10px;border:1px solid var(--border);background:var(--bg);border-radius:4px;cursor:pointer;font-size:13px}
  .nt-toolbar button:hover{background:var(--hover)}
  .nt-body{flex:1;resize:none;font-family:inherit;min-height:360px;line-height:1.7}
  .nt-edit-hint{font-size:12px;color:var(--text-3);margin-top:8px}
  .nt-read-head{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:14px;padding-bottom:12px;border-bottom:1px solid var(--border)}
  .nt-read-tit{font-size:20px;font-weight:700}
  .nt-read-meta{font-size:12px;color:var(--text-3);margin-top:4px}
  .nt-md{flex:1;overflow-y:auto;line-height:1.8}
  .nt-md h1{font-size:22px;font-weight:700;margin:16px 0 8px}
  .nt-md h2{font-size:18px;font-weight:700;margin:14px 0 6px}
  .nt-md p{margin:6px 0}
  .nt-md code{background:var(--gray-bg);padding:1px 5px;border-radius:3px;font-family:monospace;font-size:13px}
  .nt-md blockquote{border-left:3px solid var(--primary);padding-left:12px;color:var(--text-3);margin:8px 0}
  .md-todo{display:flex;align-items:center;gap:8px;margin:4px 0}
  .md-todo-box{width:18px;height:18px;border:2px solid var(--primary);border-radius:4px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;font-size:12px;color:var(--primary);flex-shrink:0}
  .md-todo-box.done{background:var(--primary);color:#fff}
  .md-todo-text.done{text-decoration:line-through;color:var(--text-3)}
  .nt-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;color:var(--text-3);gap:12px}
  .nt-empty-ic{font-size:48px}
  @media(max-width:900px){.nt-layout{grid-template-columns:1fr}.nt-editor{min-height:400px}}
  `;
  const style = document.createElement('style');
  style.id = 'wk-notes-style';
  style.textContent = css;
  (document.head || document.body).appendChild(style);
}

export { render };
