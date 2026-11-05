'use strict';

// 登录守卫：除 /api/auth/* 与静态资源外全部需要 session

const { getSession, renewSessionIfNeeded, sessionCookie } = require('../lib/auth.js');
const { getApiTokenSession } = require('../lib/apiToken.js');

const PUBLIC_PREFIXES = ['/api/auth/', '/api/health'];

function authGuard(request, reply, done) {
  const url = request.raw.url || '';
  if (PUBLIC_PREFIXES.some((p) => url.startsWith(p))) return done();
  // 未匹配到任何路由的 /api 路径：放行给 404 处理器，避免泄露"接口存在性"
  if (!request.routeOptions || !request.routeOptions.url) return done();
  // 凭证优先级：cookie → Authorization: Bearer（前端 localStorage 兜底）
  // cookie 会被浏览器策略/反代清掉或拦住，header 方式与 CRM 一致、更稳
  let token = request.cookies ? request.cookies.zj_session : null;
  if (!token) {
    const h = String(request.headers.authorization || '');
    if (h.startsWith('Bearer ')) token = h.slice(7).trim();
  }
  let session = getSession(request.server.db, token);
  if (session) {
    // 滑动续期：剩余不足 3 天时续到 7 天，并把 cookie 的 Max-Age 一起续上，
    // 避免「天天用也每 7 天被踢一次」（2026-11-05）
    const renewed = renewSessionIfNeeded(request.server.db, session);
    if (renewed) {
      session.expires_at = renewed;
      reply.header('Set-Cookie', sessionCookie(session.token));
    }
  }
  if (!session) {
    // 没有 cookie 会话时再尝试 X-API-Key（只读令牌发了写请求会在这里拿到 403）
    try {
      session = getApiTokenSession(request.server.db, request);
    } catch (e) {
      if (e && e.code === 'READ_ONLY_TOKEN') {
        reply.code(403).send({ error: e.message });
        return;
      }
      throw e;
    }
  }
  if (!session) {
    reply.code(401).send({ error: '未登录' });
    return;
  }
  request.session = session;
  done();
}

module.exports = { authGuard };
