'use strict';

// 简化 Markdown 书写：给 textarea 加快捷工具栏，点击按钮自动在光标处插入对应语法，无需手打符号。
// 用法：markdownToolbar(textarea) —— 在 textarea 上方插入工具栏，返回工具栏元素。

function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** 行内包裹：在选中文本（或占位符）前后加 before/after */
function inline(before, after, placeholder) {
  return (ta) => {
    const s = ta.selectionStart ?? ta.value.length;
    const e = ta.selectionEnd ?? s;
    const sel = ta.value.slice(s, e) || placeholder;
    const v = ta.value;
    ta.value = v.slice(0, s) + before + sel + after + v.slice(e);
    const caret = sel === placeholder ? s + before.length : s + before.length + sel.length;
    ta.focus();
    try { ta.setSelectionRange(caret, caret); } catch { /* ignore */ }
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  };
}

/** 取选中区域覆盖的完整行块 */
function selectedBlock(ta) {
  const s = ta.selectionStart ?? 0, e = ta.selectionEnd ?? ta.value.length;
  const v = ta.value;
  const start = v.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
  const nl = v.indexOf('\n', e);
  const end = nl === -1 ? v.length : nl;
  return { start, end, block: v.slice(start, end) };
}
/** 对选中区域每一行应用 fn，空选时用占位符 */
function applyLines(ta, fn, phIfEmpty) {
  const { start, end, block } = selectedBlock(ta);
  const text = block || (phIfEmpty || '');
  const out = text.split('\n').map((ln, i) => fn(ln, i)).join('\n');
  ta.value = ta.value.slice(0, start) + out + ta.value.slice(end);
  const caret = start + out.length;
  ta.focus();
  try { ta.setSelectionRange(caret, caret); } catch { /* ignore */ }
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

/** 行首前缀切换（标题 / 列表 / 待办 / 引用） */
function prefixToggle(prefix, ph) {
  const re = new RegExp('^' + escRe(prefix));
  return (ta) => applyLines(ta, (ln) => (re.test(ln) ? ln.replace(re, '') : prefix + ln), ph);
}

/** 多行插入（带前后空行，用于代码块/分割线/表格等） */
function blockInsert(lines, caretLine) {
  return (ta) => {
    const s = ta.selectionStart ?? ta.value.length;
    const v = ta.value;
    const pre = s > 0 && v[s - 1] !== '\n' ? '\n' : '';
    const post = s < v.length && v[s] !== '\n' ? '\n' : '';
    const text = lines.join('\n');
    ta.value = v.slice(0, s) + pre + text + post + v.slice(s);
    const caret = s + pre + (text.split('\n').slice(0, caretLine).join('\n').length) + 1;
    ta.focus();
    try { ta.setSelectionRange(caret, caret); } catch { /* ignore */ }
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  };
}

const BTNS = [
  { title: '加粗', label: '<b>B</b>', run: inline('**', '**', '加粗文字') },
  { title: '斜体', label: '<i>I</i>', run: inline('*', '*', '斜体文字') },
  { title: '删除线', label: '<s>S</s>', run: inline('~~', '~~', '删除文字') },
  { title: '行内代码', label: '代码', run: inline('`', '`', 'code') },
  { title: '引用', label: '>', run: prefixToggle('> ', '引用内容') },
  { sep: true },
  { title: '标题 1', label: 'H1', run: prefixToggle('# ', '大标题') },
  { title: '标题 2', label: 'H2', run: prefixToggle('## ', '小标题') },
  { title: '标题 3', label: 'H3', run: prefixToggle('### ', '三级标题') },
  { title: '无序列表', label: '• 列表', run: prefixToggle('- ', '列表项') },
  { title: '有序列表', label: '1. 列表', run: prefixToggle('1. ', '列表项') },
  { title: '待办勾选', label: '☐ 待办', run: prefixToggle('- [ ] ', '待办事项') },
  { title: '已完成勾选', label: '☑ 完成', run: prefixToggle('- [x] ', '已完成事项') },
  { sep: true },
  { title: '分割线', label: '分隔线', run: blockInsert(['---'], 0) },
];

export function markdownToolbar(textarea) {
  if (!textarea) return null;
  if (textarea.dataset.mdtb) return textarea.dataset.mdtbEl;
  // 容错：极简/测试 DOM 缺少 createElement 完整能力时静默跳过，真实浏览器不受影响
  const makeBtn = (btn) => {
    const b = document.createElement('button');
    if (typeof b.addEventListener !== 'function') return null;
    b.type = 'button';
    b.className = 'md-tb-btn';
    b.title = btn.title;
    b.innerHTML = btn.label;
    b.addEventListener('click', (e) => { e.preventDefault(); btn.run(textarea); });
    return b;
  };
  try {
    textarea.dataset.mdtb = '1';
    const bar = document.createElement('div');
    bar.className = 'md-toolbar';
    for (const btn of BTNS) {
      if (btn.sep) {
        if (typeof document.createElement('div').setAttribute === 'function') {
          const sep = document.createElement('div'); sep.className = 'md-tb-sep'; bar.appendChild(sep);
        }
        continue;
      }
      const b = makeBtn(btn);
      if (b) bar.appendChild(b);
    }
    if (!textarea.parentNode) return null;
    textarea.parentNode.insertBefore(bar, textarea);
    textarea.dataset.mdtbEl = bar;
    return bar;
  } catch {
    return null;
  }
}