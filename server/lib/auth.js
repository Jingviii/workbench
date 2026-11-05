'use strict';

// 认证：scrypt 密码哈希、session、登录限流（FR-BASE-04/05/06）

const crypto = require('node:crypto');
const d = require('./date.js');

const SCRYPT_N = 16384, SCRYPT_r = 8, SCRYPT_p = 1, KEYLEN = 64;
const SESSION_DAYS = 7;          // FR-BASE-05
const MAX_FAILS = 5;             // FR-BASE-06
const LOCK_MINUTES = 10;

function hashPassword(plain) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(plain, salt, KEYLEN, { N: SCRYPT_N, r: SCRYPT_r, p: SCRYPT_p });
  return `scrypt$${SCRYPT_N}$${SCRYPT_r}$${SCRYPT_p}$${salt.toString('hex')}$${key.toString('hex')}`;
}

function verifyPassword(plain, stored) {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltHex, keyHex] = parts;
  const key = crypto.scryptSync(plain, Buffer.from(saltHex, 'hex'), Buffer.from(keyHex, 'hex').length,
    { N: Number(N), r: Number(r), p: Number(p) });
  const expected = Buffer.from(keyHex, 'hex');
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

function validatePasswordStrength(pw) {
  if (typeof pw !== 'string') return '密码至少 8 位，且需包含字母和数字';
  if (pw.length < 8) return '密码至少 8 位，且需包含字母和数字';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return '密码至少 8 位，且需包含字母和数字';
  return null;
}

function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

function createSession(db) {
  const token = newToken();
  const now = d.nowStr();
  const expires = d.addDays(d.today(), SESSION_DAYS) + ' 23:59:59';
  db.prepare(`INSERT INTO sessions(token,created_at,expires_at) VALUES(?,?,?)`)
    .run(token, now, expires);
  return { token, expires };
}

function getSession(db, token) {
  if (!token) return null;
  const row = db.prepare(`SELECT * FROM sessions WHERE token=?`).get(token);
  if (!row) return null;
  if (row.expires_at < d.nowStr()) {
    db.prepare(`DELETE FROM sessions WHERE token=?`).run(token);
    return null;
  }
  return row;
}

function destroySession(db, token) {
  if (token) db.prepare(`DELETE FROM sessions WHERE token=?`).run(token);
}

/**
 * 滑动续期：剩余有效期不足 RENEW_BEFORE_DAYS 天时，把 expires_at 推到 7 天后。
 * 只在带着 cookie 命中会话时调用（authGuard），API token 不参与。
 * 返回新的 expires_at；不需要续期返回 null。
 */
const RENEW_BEFORE_DAYS = 3;
function renewSessionIfNeeded(db, row) {
  if (!row || !row.token) return null;
  const threshold = d.addDays(d.today(), RENEW_BEFORE_DAYS) + ' 23:59:59';
  if (row.expires_at >= threshold) return null;
  const expires = d.addDays(d.today(), SESSION_DAYS) + ' 23:59:59';
  db.prepare(`UPDATE sessions SET expires_at=? WHERE token=?`).run(expires, row.token);
  return expires;
}

/** 统一的 Set-Cookie 串（下发、续期共用，避免两处写法漂移） */
function sessionCookie(token) {
  return `zj_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

// ---------- 登录限流（AC-1.5：连错 5 次锁 10 分钟） ----------

function isLocked(db, ip) {
  const row = db.prepare(`SELECT * FROM login_attempts WHERE ip=?`).get(ip);
  if (!row || !row.locked_until) return null;
  if (row.locked_until > d.nowStr()) return row.locked_until;
  return null;
}

function recordFail(db, ip) {
  const now = d.nowStr();
  const row = db.prepare(`SELECT * FROM login_attempts WHERE ip=?`).get(ip);
  const fails = (row ? row.fail_count : 0) + 1;
  const locked = fails >= MAX_FAILS
    ? lockedUntilStr(LOCK_MINUTES)
    : null;
  db.prepare(`INSERT INTO login_attempts(ip,fail_count,locked_until,updated_at)
              VALUES(?,?,?,?)
              ON CONFLICT(ip) DO UPDATE SET fail_count=excluded.fail_count,
                locked_until=excluded.locked_until, updated_at=excluded.updated_at`)
    .run(ip, fails, locked, now);
  return { fails, locked_until: locked };
}

function lockedUntilStr(minutes) {
  const t = new Date(Date.now() + minutes * 60000);
  const p = (n) => String(n).padStart(2, '0');
  // 完整日期时间 'YYYY-MM-DD HH:mm:ss'（跨午夜时日期自动进位，避免锁定期限落在昨天/今天）
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}:${p(t.getSeconds())}`;
}

function recordSuccess(db, ip) {
  db.prepare(`DELETE FROM login_attempts WHERE ip=?`).run(ip);
}

module.exports = {
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  createSession,
  getSession,
  destroySession,
  renewSessionIfNeeded,
  sessionCookie,
  isLocked,
  recordFail,
  recordSuccess,
  SESSION_DAYS,
  MAX_FAILS,
  LOCK_MINUTES,
};
