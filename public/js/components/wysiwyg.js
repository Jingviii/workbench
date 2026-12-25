'use strict';

// 真·所见即所得富文本编辑器（零外链、零依赖）
// 基于 contenteditable + 浏览器内建 document.execCommand，不引任何库。
// 工具栏：加粗 / 斜体 / 小标题 / 无序列表 / 待办
// 待办事项：插入空白待办行（不带预设文字），复选框可点击勾选，回车自动续下一行；
// 产出 HTML（由后端 sanitize 白名单清洗后落库）。

function exec(editor, command, value) {
  editor.focus();
  try { document.execCommand(command, false, value); } catch { /* ignore */ }
}

const BTNS = [
  { title: '加粗', label: '<b>B</b>', run: (ed) => exec(ed, 'bold') },
  { title: '斜体', label: '<i>I</i>', run: (ed) => exec(ed, 'italic') },
  { title: '小标题', label: 'H', run: (ed) => exec(ed, 'formatBlock', 'h5') },
  { title: '无序列表', label: '•≡', run: (ed) => exec(ed, 'insertUnorderedList') },
  { title: '插入待办（回车继续下一条）', label: '☐ 待办', cls: 'tb-todo', run: (ed) => insertTodo(ed) },
];

function makeTodo() {
  const row = document.createElement('div');
  row.className = 'memo-todo';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  const txt = document.createElement('span');
  txt.className = 'memo-todo-text';
  txt.appendChild(document.createElement('br'));
  row.appendChild(cb);
  row.appendChild(txt);
  return row;
}

function setTodoDone(row, checked) {
  if (!row) return;
  const cb = row.querySelector('input[type="checkbox"]');
  if (cb && typeof checked === 'boolean') cb.checked = checked;
  row.classList.toggle('is-done', !!(cb && cb.checked));
}

function focusTodoEnd(row) {
  if (!row) return;
  const txt = row.querySelector('.memo-todo-text') || row;
  const sel = window.getSelection();
  if (!sel) return;
  const r = document.createRange();
  // 新待办是空的 <span><br></span>：光标放在开头，直接输入即可（没有占位文字要删）
  const empty = !String(txt.textContent || '').trim();
  if (empty && txt.firstChild) r.setStart(txt, 0);
  else r.selectNodeContents(txt);
  r.collapse(false);
  sel.removeAllRanges();
  sel.addRange(r);
  const editor = row.closest('.memo-body');
  if (editor) editor.focus();
}

function insertTodo(editor) {
  const row = makeTodo();
  const sel = window.getSelection();
  const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
  if (!range || !editor.contains(range.commonAncestorContainer)) {
    editor.appendChild(row);
  } else {
    let top = range.startContainer;
    while (top && top.parentNode !== editor) top = top.parentNode;
    if (top && top.parentNode === editor && top.nodeType === 1 && top.classList.contains('memo-todo')) {
      // 光标已在待办行：新待办插在当前条之后
      top.parentNode.insertBefore(row, top.nextSibling);
    } else if (top && top.parentNode === editor && top.nodeType === 1) {
      const emptyBlock = !String(top.textContent || '').trim() && !top.querySelector('input[type="checkbox"]');
      if (emptyBlock) top.replaceWith(row);
      else top.parentNode.insertBefore(row, top.nextSibling);
    } else {
      editor.appendChild(row);
    }
  }
  focusTodoEnd(row);
  editor.dispatchEvent(new Event('input', { bubbles: true }));
}

/** 兼容旧内容：把老式 <div><input type=checkbox>…</div> 统一成 .memo-todo 结构，并同步勾选样式 */
function normalizeTodos(editor) {
  editor.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    let row = cb.closest('.memo-todo');
    if (!row) {
      let top = cb;
      while (top && top.parentNode && top.parentNode !== editor) top = top.parentNode;
      if (top && top.parentNode === editor && top !== cb && top.nodeType === 1) {
        row = top;
        row.classList.add('memo-todo');
        let txt = row.querySelector('.memo-todo-text');
        if (!txt) {
          txt = document.createElement('span');
          txt.className = 'memo-todo-text';
          const after = [];
          let n = cb.nextSibling;
          while (n) { after.push(n); n = n.nextSibling; }
          after.forEach((x) => txt.appendChild(x));
          cb.parentNode.insertBefore(txt, cb.nextSibling);
        }
      }
    }
    if (row) setTodoDone(row);
  });
}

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
    b.className = 'btn sm' + (btn.cls ? ' ' + btn.cls : '');
    b.title = btn.title;
    b.innerHTML = btn.label;
    // 关键：mousedown 时先保住选区再执行，click 会先失焦
    b.addEventListener('mousedown', (e) => { e.preventDefault(); btn.run(editor); });
    b.addEventListener('click', (e) => e.preventDefault());
    bar.appendChild(b);
  }

  const editor = document.createElement('div');
  editor.className = 'memo-body';
  editor.contentEditable = 'true';
  editor.spellcheck = false;
  editor.innerHTML = initialHtml || '';
  normalizeTodos(editor);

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

  // 待办复选框：保留原生勾选行为，change 时同步完成样式并触发自动保存
  editor.addEventListener('change', (e) => {
    const cb = e.target && e.target.closest ? e.target.closest('input[type="checkbox"]') : null;
    if (!cb || !editor.contains(cb)) return;
    setTodoDone(cb.closest('.memo-todo'), cb.checked);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // 待办行回车：自动续下一条空白待办（Shift+Enter 仍为换行）
  editor.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    let node = sel.getRangeAt(0).startContainer;
    let el = node.nodeType === 1 ? node : node.parentElement;
    const row = el && el.closest ? el.closest('.memo-todo') : null;
    if (!row || !editor.contains(row)) return;
    const txt = row.querySelector('.memo-todo-text');
    if (!txt || !(txt === node || txt.contains(node))) return;
    e.preventDefault();
    const next = makeTodo();
    row.parentNode.insertBefore(next, row.nextSibling);
    focusTodoEnd(next);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  });

  function getHtml() {
    // checkbox 的 checked 是运行时 property，需写回 attribute 才能被 innerHTML 序列化
    editor.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      if (cb.checked) cb.setAttribute('checked', 'checked');
      else cb.removeAttribute('checked');
    });
    return editor.innerHTML;
  }
  function setHtml(html) { editor.innerHTML = html || ''; normalizeTodos(editor); }
  function focus() { editor.focus(); }

  return { editor, status, getHtml, setHtml, focus };
}
