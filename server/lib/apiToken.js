'use strict';

// API 令牌：请求头 X-API-Key 认证，库中只存 sha256 哈希
// 与 cookie 登录（sessions）并存，互不影响

const crypto = require('node:crypto');
const d = require('./date.js');

// 只读令牌允许的方法（其余方法视为写操作）
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const ALLOWED_SCOPES = ['read', 'read,write'];

function newToken() {
  return 'oa_' + crypto.randomBytes(24).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function hasWriteScope(scopes) {
  return String(scopes || '')
    .split(',').map((s) => s.trim()).filter(Boolean)
    .includes('write');
}

/**
 * 用 X-API-Key 解析出「形似 sessions 行」的会话对象。
 * - 没带 / 不存在 / 已吊销 → null（调用方统一回 401「未登录」，不区分原因）
 * - 只读令牌调用了写方法 → 抛出 code=READ_ONLY_TOKEN，由 authGuard 回 403
 */
function getApiTokenSession(db, req) {
  const raw = req.headers ? req.headers['x-api-key'] : null;
  if (!raw || typeof raw !== 'string') return null;

  const row = db.prepare(`SELECT * FROM api_tokens WHERE token_hash=?`).get(hashToken(raw));
  if (!row || row.revoked_at) return null;

  const scopes = String(row.scopes || 'read');
  if (!hasWriteScope(scopes) && !READ_METHODS.has(req.method)) {
    const e = new Error('该令牌只有读权限');
    e.code = 'READ_ONLY_TOKEN';
    throw e;
  }

  db.prepare(`UPDATE api_tokens SET last_used_at=? WHERE id=?`).run(d.nowStr(), row.id);

  return {
    token: 'api:' + row.id,
    created_at: row.created_at,
    expires_at: null,
    via: 'api_token',
    scopes,
    name: row.name,
  };
}

module.exports = { newToken, hashToken, getApiTokenSession, ALLOWED_SCOPES, hasWriteScope };
