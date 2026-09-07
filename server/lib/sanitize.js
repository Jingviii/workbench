'use strict';

// 白名单 HTML 清洗：只允许富文本编辑器（contenteditable）产生的安全标签与属性，
// 用于「备忘」等富文本字段的落库防注入。零依赖，纯正则实现。

const ALLOWED_TAGS = new Set([
  'p', 'br', 'div', 'span',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'del', 's', 'strike', 'u',
  'code', 'pre', 'blockquote',
  'ul', 'ol', 'li',
  'a', 'hr',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'input', 'mark',
]);

// 各标签允许的属性（不含通用 class）
const ATTR_WHITELIST = {
  a: new Set(['href', 'target', 'rel']),
  input: new Set(['type', 'checked', 'disabled']),
  th: new Set(['colspan', 'rowspan']),
  td: new Set(['colspan', 'rowspan']),
};

const SAFE_HREF = /^(https?:\/\/|mailto:|#|\/|\.\/|\.\.\/)/i;

function cleanAttrs(tag, attrStr) {
  const out = [];
  const set = ATTR_WHITELIST[tag] || new Set();
  const re = /([a-zA-Z-]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    const name = m[1].toLowerCase();
    // 只允许白名单属性 + 通用 class；on*/style 一律丢弃
    if (name === 'class') {
      const val = (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : m[5])) || '';
      // class 值只允许安全字符，杜绝注入
      const safe = String(val).replace(/[^a-zA-Z0-9_\- ]/g, '');
      if (safe) out.push(`class="${safe}"`);
      continue;
    }
    if (!set.has(name)) continue;
    let val = m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : m[5]);
    if (val === undefined) val = '';
    if (name === 'href') {
      if (!SAFE_HREF.test(val)) val = '#';
    } else if (name === 'target' && !/^_blank$/.test(val)) {
      continue; // 只允许 target=_blank
    } else if (name === 'rel' && !/^noopener$/.test(val)) {
      continue;
    } else if (name === 'type' && !/^checkbox$/.test(val)) {
      continue; // 只允许 checkbox
    } else if (name === 'colspan' || name === 'rowspan') {
      if (!/^\d{1,2}$/.test(val)) continue;
    }
    out.push(`${name}="${String(val).replace(/"/g, '&quot;')}"`);
  }
  return out.length ? ' ' + out.join(' ') : '';
}

function cleanTag(raw) {
  const m = raw.match(/^<\s*(\/?)\s*([a-zA-Z0-9]+)([\s\S]*?)(\/?)\s*>$/);
  if (!m) return '';
  const slash = m[1];
  const tag = m[2].toLowerCase();
  if (!ALLOWED_TAGS.has(tag)) return '';
  if (slash) return `</${tag}>`;
  const attrs = cleanAttrs(tag, m[3]);
  return `<${tag}${attrs}>`;
}

function sanitizeHtml(html) {
  if (html == null) return '';
  let s = String(html);
  // 1) 危险标签及其内容整体移除
  s = s.replace(/<\s*(script|style|iframe|object|embed|textarea|noscript)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  // 2) 残留的裸危险标签
  s = s.replace(/<\s*(script|style|iframe|object|embed|textarea|noscript)[^>]*>/gi, '');
  // 3) 逐个标签白名单清洗（含 on* / style 属性兜底剔除）
  s = s.replace(/<[^>]+>/g, cleanTag);
  // 4) 裸 on* 属性兜底（不应出现，双保险）
  s = s.replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  return s;
}

module.exports = { sanitizeHtml, cleanTag, ALLOWED_TAGS };
