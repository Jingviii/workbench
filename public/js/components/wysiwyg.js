'use strict';

// 真·所见即所得富文本编辑器（零外链、零依赖）
// 基于 contenteditable + 浏览器内建 document.execCommand，不引任何库。
// 支持：标题 / 加粗 / 斜体 / 下划线 / 删除线 / 无序·有序列表 / 待办勾选 /
//       引用 / 代码块 / 链接 / 分隔线 / 表格 / 清除格式
// 产出 HTML（由后端 sanitize 白名单清洗后落库）。

// 工具栏按钮用 mousedown + preventDefault 触发，避免点击按钮夺走编辑区焦点导致选区丢失。

function exec(editor, command, value) {
  editor.focus();
  try { document.execCommand(command, false, value); } catch { /* ignore */ }
}

function insertHtml(editor, html) {
  editor.focus();
  try { document.execCommand('insertHTML', false, html); } catch { /* ignore */ }
}

const BTNS = [
  { title: '加粗', label: '<b>B</b>', run: (ed) => exec(ed, 'bold') },
  { title: '斜体', label: '<i>I</i>', run: (ed) => exec(ed, 'italic') },
  { title: '下划线', label: '<u>U</u>', run: (ed) => exec(ed, 'underline') },
  { title: '删除线', label: '<s>S</s>', run: (ed) => exec(ed, 'strikeThrough') },
  { sep: true },
  { title: '标题 1', label: 'H1', run: (ed) => exec(ed, 'formatBlock', 'h1') },
  { title: '标题 2', label: 'H2', run: (ed) => exec(ed, 'formatBlock', 'h2') },
  { title: '标题 3', label: 'H3', run: (ed) => exec(ed, 'formatBlock', 'h3') },
  { title: '正文', label: '正文', run: (ed) => exec(ed, 'formatBlock', 'p') },
  { sep: true },
  { title: '无序列表', label: '• 列表', run: (ed) => exec(ed, 'insertUnorderedList') },
  { title: '有序列表', label: '1. 列表', run: (ed) => exec(ed, 'insertOrderedList') },
  { title: '待办勾选', label: '☐ 待办', run: (ed) => insertHtml(ed, '<div><input type="checkbox">&nbsp;待办事项</div>') },
  { title: '引用', label: '引用', run: (ed) => exec(ed, 'formatBlock', 'blockquote') },
  { title: '代码块', label: '代码块', run: (ed) => exec(ed, 'formatBlock', 'pre') },
  { sep: true },
  {
    title: '链接', label: '链接', run: (ed) => {
      const url = window.prompt('链接地址（http/https）', 'https://');
      if (url) {
        if (!/^(https?:\/\/|\/|#)/i.test(url.trim())) return;
        exec(ed, 'createLink', url.trim());
      }
    },
  },
  { title: '分隔线', label: '分隔线', run: (ed) => insertHtml(ed, '<hr>') },
  {
    title: '插入表格', label: '表格', run: (ed) => {
      const row = '<tr><td>单元格</td><td>单元格</td><td>单元格</td></tr>';
      insertHtml(ed, `<table><tbody>${row}${row}${row}</tbody></table>`);
    },
  },
  { title: '清除格式', label: '清除', run: (ed) => exec(ed, 'removeFormat') },
];

/**
 * 在 container 内挂载编辑器，载入 initialHtml。
 * 返回 { editor, getHtml, focus, setHtml }。
 */
export function mountWysiwyg(container, initialHtml) {
  if (!container) return null;
  container.innerHTML = '';
  const bar = document.createElement('div');
  bar.className = 'md-toolbar';
  for (const btn of BTNS) {
    if (btn.sep) {
      const sep = document.createElement('div');
      sep.className = 'md-tb-sep';
      bar.appendChild(sep);
      continue;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'md-tb-btn';
    b.title = btn.title;
    b.innerHTML = btn.label;
    // 关键：mousedown 时先保住选区再执行，click 会先失焦
    b.addEventListener('mousedown', (e) => { e.preventDefault(); btn.run(editor); });
    b.addEventListener('click', (e) => e.preventDefault());
    bar.appendChild(b);
  }
  const editor = document.createElement('div');
  editor.className = 'md-editor';
  editor.contentEditable = 'true';
  editor.setAttribute('data-placeholder', '在这里写备忘，支持标题、加粗、列表、待办、表格…');
  editor.innerHTML = initialHtml || '';
  container.appendChild(bar);
  container.appendChild(editor);

  function getHtml() {
    // checkbox 的 checked 是运行时 property，需写回 attribute 才能被 innerHTML 序列化
    editor.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      if (cb.checked) cb.setAttribute('checked', 'checked');
      else cb.removeAttribute('checked');
    });
    return editor.innerHTML;
  }
  function setHtml(html) { editor.innerHTML = html || ''; }
  function focus() { editor.focus(); }

  return { editor, getHtml, setHtml, focus };
}
