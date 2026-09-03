'use strict';

// fetch 封装：统一错误处理，401 自动回到登录层

export async function api(path, { method = 'GET', body, formData, raw } = {}) {
  const opts = { method, credentials: 'same-origin', headers: {} };
  if (formData) {
    opts.body = formData;                       // multipart 上传
  } else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  if (res.status === 401) {
    const ev = new CustomEvent('auth:required');
    document.dispatchEvent(ev);
    throw new Error('未登录');
  }
  if (!res.ok) {
    let msg = `请求失败(${res.status})`;
    try { const j = await res.json(); if (j.error) msg = j.error; } catch { /* ignore */ }
    throw new Error(msg);
  }
  if (raw) return res;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) return res.json();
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
