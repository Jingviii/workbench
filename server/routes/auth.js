'use strict';

// 认证接口：首次设置密码 / 登录 / 退出（FR-BASE-04/05/06）

const config = require('../config.js');
const auth = require('../lib/auth.js');

function setSessionCookie(reply, token) {
  reply.header('Set-Cookie',
    `zj_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${auth.SESSION_DAYS * 86400}`);
}

function clearSessionCookie(reply) {
  reply.header('Set-Cookie', 'zj_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
}

function clientIp(req) {
  return req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
}

const routes = async (app) => {
  // 是否已初始化（AC-1.3：首次访问出现设置密码页）
  app.get('/api/auth/status', async () => ({
    initialized: config.isInitialized(),
  }));

  // 首次设置密码（≥8 位，AC-1.3）
  app.post('/api/auth/setup', async (req, reply) => {
    if (config.isInitialized()) {
      return reply.code(400).send({ error: '密码已设置，请直接登录' });
    }
    const { password } = req.body || {};
    const err = auth.validatePasswordStrength(password);
    if (err) return reply.code(400).send({ error: err });
    config.save({ passwordHash: auth.hashPassword(password), passwordSetAt: require('../lib/date.js').nowStr() });
    const s = auth.createSession(app.db);
    setSessionCookie(reply, s.token);
    return { ok: true };
  });

  // 登录（AC-1.4 / AC-1.5）
  app.post('/api/auth/login', async (req, reply) => {
    const ip = clientIp(req);
    const lockedUntil = auth.isLocked(app.db, ip);
    if (lockedUntil) {
      return reply.code(429).send({ error: `失败次数过多，已锁定至 ${lockedUntil}，请稍后再试` });
    }
    const { password } = req.body || {};
    const stored = config.load().passwordHash;
    if (!stored) return reply.code(400).send({ error: '尚未设置密码' });
    if (!auth.verifyPassword(String(password || ''), stored)) {
      const r = auth.recordFail(app.db, ip);
      if (r.locked_until) {
        return reply.code(429).send({ error: `连续失败 ${auth.MAX_FAILS} 次，锁定至 ${r.locked_until}` });
      }
      return reply.code(401).send({ error: `密码不正确（剩余 ${auth.MAX_FAILS - r.fails} 次机会）` });
    }
    auth.recordSuccess(app.db, ip);
    const s = auth.createSession(app.db);
    setSessionCookie(reply, s.token);
    return { ok: true };
  });

  // 退出（FR-BASE-05）
  app.post('/api/auth/logout', async (req, reply) => {
    auth.destroySession(app.db, req.cookies.zj_session);
    clearSessionCookie(reply);
    return { ok: true };
  });

  // 修改密码（FR-SET-06 / AC-8.3）
  app.put('/api/auth/password', async (req, reply) => {
    const { oldPassword, newPassword } = req.body || {};
    const cfg = config.load();
    if (!auth.verifyPassword(String(oldPassword || ''), cfg.passwordHash)) {
      return reply.code(401).send({ error: '原密码不正确' });
    }
    const err = auth.validatePasswordStrength(newPassword);
    if (err) return reply.code(400).send({ error: err });
    config.save({ passwordHash: auth.hashPassword(newPassword), passwordSetAt: require('../lib/date.js').nowStr() });
    return { ok: true };
  });
};

module.exports = { routes };
