'use strict';

// 剪贴板复制：先走安全上下文的 Clipboard API；HTTP 内网 / 被拒绝时退回 execCommand('copy')。
// 返回 true 才表示真的复制成功，调用方据此决定打勾还是报错。
export async function copyText(text) {
  const s = String(text ?? '');
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard &&
        (typeof window === 'undefined' || window.isSecureContext)) {
      await navigator.clipboard.writeText(s);
      return true;
    }
  } catch { /* 落到 execCommand 兜底 */ }
  if (typeof document === 'undefined' || !document.body) return false;
  const prev = document.activeElement;
  const ta = document.createElement('textarea');
  ta.value = s;
  ta.setAttribute('readonly', '');
  ta.setAttribute('aria-hidden', 'true');
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;padding:0;border:0;opacity:0;';
  document.body.appendChild(ta);
  let ok = false;
  try {
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, s.length);
    ok = document.execCommand('copy');
  } catch { ok = false; }
  ta.remove();
  try { if (prev && prev.focus && document.contains(prev)) prev.focus({ preventScroll: true }); } catch {}
  return ok;
}
