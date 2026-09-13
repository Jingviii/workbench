'use strict';

// 真·所见即所得富文本编辑器（零外链、零依赖）
// 基于 contenteditable + 浏览器内建 document.execCommand，不引任何库。
// 工具栏精简为：加粗 / 斜体 / 小标题 / 无序列表 / 待办勾选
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
  { title: '小标题', label: 'H', run: (ed) => exec(ed, 'formatBlock', 'h5') },
  { title: '列表', label: '•≡', run: (ed) => exec(ed, 'insertUnorderedList') },
  { title: '插入待办', label: '☐ 待办', run: (ed) => insertHtml(ed, '<div><input type="checkbox">&nbsp;待办事项</div>') },
];

/**
 * 在 container 内挂载编辑器，载入 initialHtml。
 * 返回 { editor, status, getHtml, focus, setHtml }。
 *   - status: "已自动保存" 状态元素，调用方通过 status.classList.add('show') 显示
 */
export function mountWysiwyg(container, initialHtml) {
  if (!container) return null;
  container.innerHTML = '';
  const bar = document.createElement('div');
  bar.className = 'memo-toolbar';
  for (const btn of BTNS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn sm';
    b.title = btn.title;
    b.innerHTML = btn.label;
    // 关键：mousedown 时先保住选区再执行，click 会先失焦
    b.addEventListener('mousedown', (e) => { e.preventDefault(); btn.run(editor); });
    b.addEventListener('click', (e) => e.preventDefault());
    bar.appendChild(b);
  }
  // 工具栏只放按钮，分隔线和"已自动保存"挪到编辑器下方
  const editor = document.createElement('div');
  editor.className = 'memo-body';
  editor.contentEditable = 'true';
  editor.innerHTML = initialHtml || '';

  // 分隔线 + 自动保存状态（放在编辑器后面）
  const sep = document.createElement('span');
  sep.className = 'tb-sep';
  const status = document.createElement('span');
  status.className = 'memo-saved';
  status.textContent = '已自动保存';

  const savedRow = document.createElement('div');
  savedRow.className = 'memo-saved-row';
  savedRow.appendChild(sep);
  savedRow.appendChild(status);

  container.appendChild(bar);
  container.appendChild(editor);
  container.appendChild(savedRow);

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

  return { editor, status, getHtml, setHtml, focus };
}
