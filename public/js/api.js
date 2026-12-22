'use strict';

// fetch 封装：统一错误处理，401 自动回到登录层

let lastAutoBackup = 0;
// 写操作成功后无感触发自动备份（"改了就兜底"）。
// - 排除登录、备份/恢复、健康检查，避免循环触发
// - 前端也节流 30 秒，减少无效请求（后端另有节流兜底）
// - fire-and-forget：失败静默，绝不阻塞正在进行的业务操作
function readToken() {
  // localStorage 在隐私模式 / 被禁用的浏览器 / Node 测试环境里可能不存在
  try {
    if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
      return localStorage.getItem('oa_token') || '';
    }
  } catch (e) { /* 存储被禁用时按无 token 处理 */ }
  return '';
}

function maybeAutoBackup(path, method) {
  if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) return;
  if (!path.startsWith('/api/')) return;
  if (path.startsWith('/api/auth/')) return;
  if (path.includes('/backup')) return;   // 手动/自动备份、恢复不再触发
  if (path.startsWith('/api/health') || path.startsWith('/api/__ping')) return;
  const now = Date.now();
  if (now - lastAutoBackup < 30000) return;
  lastAutoBackup = now;
  const t = readToken();
  fetch('/api/backups/auto', { method: 'POST', credentials: 'same-origin', headers: t ? { Authorization: `Bearer ${t}` } : {} }).catch(() => {});
}

export async function api(path, { method = 'GET', body, formData, raw } = {}) {
  const opts = { method, credentials: 'same-origin', headers: {} };
  // localStorage token 兜底（与 CRM 同款）：cookie 被浏览器清掉/拦截时仍能保持登录
  const saved = readToken();
  if (saved) opts.headers['Authorization'] = `Bearer ${saved}`;
  if (formData) {
    opts.body = formData;                       // multipart 上传
  } else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  if (res.status === 401) {
    // 401 有两种含义：
    // 1) 会话失效（authGuard）→ 后端 error 为「未登录」或无内容 → 唤起登录层
    // 2) 凭据错误（登录密码错 / 修改密码时原密码错）→ 显示后端真实提示，不弹登录层
    let msg = '未登录';
    let sessionLost = true;
    try {
      const j = await res.json();
      if (j && j.error && j.error !== '未登录') { msg = j.error; sessionLost = false; }
    } catch { /* 无 JSON 按会话失效处理 */ }
    if (sessionLost) {
      localStorage.removeItem('oa_token');   // 会话真失效才清，密码错不清
      const ev = new CustomEvent('auth:required');
      document.dispatchEvent(ev);
    }
    const err = new Error(msg);
    err.status = 401;
    throw err;
  }
  if (!res.ok) {
    let msg = `请求失败(${res.status})`;
    try { const j = await res.json(); if (j.error) msg = j.error; } catch { /* ignore */ }
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  if (raw) { maybeAutoBackup(path, method); return res; }
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) { maybeAutoBackup(path, method); return res.json(); }
  maybeAutoBackup(path, method);
  return res.text();
}

export function download(path, filename) {
  const a = document.createElement('a');
  a.href = path;
  a.download = filename || '';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
