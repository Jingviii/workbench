'use strict';

// 认证接口：首次设置密码 / 登录 / 退出（FR-BASE-04/05/06）

const config = require('../config.js');
const auth = require('../lib/auth.js');

function setSessionCookie(reply, token) {
  reply.header('Set-Cookie', auth.sessionCookie(token));
}

function clearSessionCookie(reply) {
  reply.header('Set-Cookie', 'zj_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
}

function clientIp(req) {
  return req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
}

const routes = async (app) => {
  // 会话存活检测（前端刷新时用于判断是否已登录）
  app.get('/api/__ping', async () => ({ ok: true }));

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
    // 同时把 token 交给前端（localStorage + Authorization 头），cookie 被清/被拦时仍能保持登录
    return { ok: true, token: s.token };
  });

  // 登录（AC-1.4 / AC-1.5）—— 连错 5 次锁 IP 10 分钟；可在设置中关闭锁定
  app.post('/api/auth/login', async (req, reply) => {
    const ip = clientIp(req);
    const cfg = config.load();
    const lockOn = cfg.securityLock !== false;

    if (lockOn) {
      const lockedAt = auth.isLocked(app.db, ip);
      if (lockedAt) {
        return reply.code(429).send({ error: '密码错误次数过多，请 10 分钟后再试' });
      }
    }

    const { password } = req.body || {};
    const stored = cfg.passwordHash;
    if (!stored) return reply.code(400).send({ error: '尚未设置密码' });
    if (!auth.verifyPassword(String(password || ''), stored)) {
      if (lockOn) {
        const fr = auth.recordFail(app.db, ip);
        if (fr && fr.locked_until) {
          return reply.code(429).send({ error: '密码错误次数过多，请 10 分钟后再试' });
        }
      }
      return reply.code(401).send({ error: '密码不正确' });
    }
    if (lockOn) auth.recordSuccess(app.db, ip);
    const s = auth.createSession(app.db);
    setSessionCookie(reply, s.token);
    return { ok: true, token: s.token };
  });

  // 退出（FR-BASE-05）
  app.post('/api/auth/logout', async (req, reply) => {
    let token = req.cookies ? req.cookies.zj_session : null;
    if (!token) {
      const h = String(req.headers.authorization || '');
      if (h.startsWith('Bearer ')) token = h.slice(7).trim();
    }
    auth.destroySession(app.db, token);
    clearSessionCookie(reply);
    return { ok: true };
  });

  // 修改密码（FR-SET-06 / AC-8.3）：新密码需二次确认
  app.put('/api/auth/password', async (req, reply) => {
    const { oldPassword, newPassword, confirmPassword } = req.body || {};
    const cfg = config.load();
    if (!auth.verifyPassword(String(oldPassword || ''), cfg.passwordHash)) {
      return reply.code(401).send({ error: '原密码不正确' });
    }
    if (confirmPassword !== undefined && String(newPassword || '') !== String(confirmPassword || '')) {
      return reply.code(400).send({ error: '两次输入的新密码不一致' });
    }
    const err = auth.validatePasswordStrength(newPassword);
    if (err) return reply.code(400).send({ error: err });
    config.save({ passwordHash: auth.hashPassword(newPassword), passwordSetAt: require('../lib/date.js').nowStr() });
    return { ok: true };
  });
};

module.exports = { routes };
