'use strict';

// 登录守卫：除 /api/auth/* 与静态资源外全部需要 session

const { getSession } = require('../lib/auth.js');

const PUBLIC_PREFIXES = ['/api/auth/', '/api/health'];

function authGuard(request, reply, done) {
  const url = request.raw.url || '';
  if (PUBLIC_PREFIXES.some((p) => url.startsWith(p))) return done();
  // 未匹配到任何路由的 /api 路径：放行给 404 处理器，避免泄露"接口存在性"
  if (!request.routeOptions || !request.routeOptions.url) return done();
  const token = request.cookies ? request.cookies.zj_session : null;
  const session = getSession(request.server.db, token);
  if (!session) {
    reply.code(401).send({ error: '未登录' });
    return;
  }
  request.session = session;
  done();
}

module.exports = { authGuard };
