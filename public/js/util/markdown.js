'use strict';

// 极简 Markdown → HTML（零外部依赖，开发计划零外链约束）
// 支持：#/##/### 标题、**粗体**、*斜体*、`行内代码`、```代码块、
//       - / * 无序列表、1. 有序列表、> 引用、--- 分隔线、[链接](url)
// 安全：先整体 HTML 转义，再生成标签，杜绝注入

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inline(s) {
  let out = esc(s);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  // 链接：只允许 http(s) 与相对路径，防 javascript: 注入
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, href) => {
    const safe = /^(https?:\/\/|\/|#)/.test(href) ? href : '#';
    return `<a href="${safe}" target="_blank" rel="noopener">${text}</a>`;
  });
  return out;
}

export function markdownToHtml(src) {
  const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let inCode = false;
  let listType = null; // 'ul' | 'ol'
  let quoteOpen = false;

  const closeList = () => { if (listType) { html.push(`</${listType}>`); listType = null; } };
  const closeQuote = () => { if (quoteOpen) { html.push('</blockquote>'); quoteOpen = false; } };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');

    if (/^```/.test(line.trim())) {
      closeList(); closeQuote();
      html.push(inCode ? '</code></pre>' : '<pre><code>');
      inCode = !inCode;
      continue;
    }
    if (inCode) { html.push(esc(raw)); continue; }

    if (!line.trim()) { closeList(); closeQuote(); continue; }

    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) { closeList(); closeQuote(); html.push(`<h${h[1].length + 2}>${inline(h[2])}</h${h[1].length + 2}>`); continue; }

    if (/^(-{3,}|\*{3,})$/.test(line.trim())) { closeList(); closeQuote(); html.push('<hr>'); continue; }

    const ul = line.match(/^\s*[-*]\s+(.*)$/);
    if (ul) {
      closeQuote();
      if (listType !== 'ul') { closeList(); html.push('<ul>'); listType = 'ul'; }
      html.push(`<li>${inline(ul[1])}</li>`);
      continue;
    }
    const ol = line.match(/^\s*\d+[.、]\s+(.*)$/);
    if (ol) {
      closeQuote();
      if (listType !== 'ol') { closeList(); html.push('<ol>'); listType = 'ol'; }
      html.push(`<li>${inline(ol[1])}</li>`);
      continue;
    }
    const q = line.match(/^>\s?(.*)$/);
    if (q) {
      closeList();
      if (!quoteOpen) { html.push('<blockquote>'); quoteOpen = true; }
      html.push(`<p>${inline(q[1])}</p>`);
      continue;
    }

    closeList(); closeQuote();
    html.push(`<p>${inline(line)}</p>`);
  }
  if (inCode) html.push('</code></pre>');
  closeList(); closeQuote();
  return html.join('\n');
}
