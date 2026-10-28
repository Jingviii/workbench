'use strict';

// 登录守卫：除 /api/auth/* 与静态资源外全部需要 session

const { getSession } = require('../lib/auth.js');
const { getApiTokenSession } = require('../lib/apiToken.js');

const PUBLIC_PREFIXES = ['/api/auth/', '/api/health'];

function authGuard(request, reply, done) {
  const url = request.raw.url || '';
  if (PUBLIC_PREFIXES.some((p) => url.startsWith(p))) return done();
  // 未匹配到任何路由的 /api 路径：放行给 404 处理器，避免泄露"接口存在性"
  if (!request.routeOptions || !request.routeOptions.url) return done();
  const token = request.cookies ? request.cookies.zj_session : null;
  let session = getSession(request.server.db, token);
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
