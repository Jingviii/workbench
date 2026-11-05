'use strict';

// 启动入口：config → db 建表/迁移 → 字典 → 路由 → listen
// （FR-BASE-02/03/04，PRD 2.1）

const fs = require('node:fs');
const path = require('node:path');
const Fastify = require('fastify');
const multipart = require('@fastify/multipart');

const config = require('./config.js');
const dbm = require('./db/index.js');
const { seedDict } = require('./db/seed.js');
const { authGuard } = require('./middleware/authGuard.js');
const filesLib = require('./lib/files.js');
const dateLib = require('./lib/date.js');
const autoBackup = require('./routes/autoBackup.js');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) {
      const key = part.slice(0, i).trim();
      const raw = part.slice(i + 1).trim();
      try {
        out[key] = decodeURIComponent(raw);
      } catch {
        // 同 host 其他服务可能下发带裸 % 的 cookie（cookie 不按端口隔离），
        // 解码失败不能让整个请求挂掉
        out[key] = raw;
      }
    }
  }
  return out;
}

function buildApp() {
  const cfg = config.load();
  const db = dbm.open();
  seedDict(db);
  // 启动顺手清一次过期会话（getSession 只在被访问时惰性删，从不回访的 token 会永久留存）
  try {
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(dateLib.nowStr());
  } catch (e) {
    console.warn('[启动] 清理过期会话失败:', e.message);
  }

  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL || 'info' },
    bodyLimit: filesLib.MAX_SIZE + 1024,
    // 反代（UGOS 网关 / CF Tunnel）后面 req.ip 会全是 172.17.0.1，
    // 登录限流就变成「所有人共用一个桶」。只信任 Docker 内网代理，
    // 直连时仍用真实 remoteAddress（公网伪造 XFF 不会被采信）
    trustProxy: '172.17.0.0/16',
  });

  app.decorate('db', { getter: () => dbm.get() });
  app.register(multipart, { limits: { fileSize: filesLib.MAX_SIZE + 1024, files: 20 } });

  app.addHook('onRequest', (req, reply, done) => {
    req.cookies = parseCookies(req.headers.cookie || '');
    done();
  });

  // 登录守卫：仅保护 /api（auth/health 除外，FR-BASE-04）
  app.addHook('preHandler', (req, reply, done) => {
    if (!req.raw.url.startsWith('/api/')) return done();
    authGuard(req, reply, done);
  });

  // 安全响应头（S3）：所有响应统一附加，阻断 MIME 嗅探/点击劫持/信息泄露
  // CSP 适配本项目的内联脚本与动态注入样式，不破坏现有功能
  app.addHook('onSend', (req, reply, payload, done) => {
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('X-Frame-Options', 'DENY')
      .header('Referrer-Policy', 'no-referrer')
      .header('Content-Security-Policy',
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; " +
        "script-src 'self' 'unsafe-inline'; font-src 'self' data:; media-src 'self' blob:; " +
        "connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'");
    // 接口响应一律不缓存：401（未登录）被中间层缓存会表现为「cookie 在、却每次弹登录」
    if ((req.raw.url || '').startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    done();
  });

  // 静态资源（手写：零额外依赖，含路径穿越防护；SPA 兜底回首页）
  //
  // 缓存策略（2026-09-13 定，取代原先前端手写的 ?v=NNN 版本号）：
  //   · 业务静态资源 → Cache-Control: no-cache + ETag。
  //     no-cache 不是"不缓存"，是"可以存本地，但每次使用前必须向服务器验证"；
  //     配合 ETag 命中即回 304，改了文件下次刷新立刻生效。
  //   · 入口页 index.html → no-store，因为它引着所有 js/css 的入口，绝不能陈旧。
  // 前端不再需要 ?v= 版本号，见 tests/asset-cache.test.js 的守门断言。
  app.setNotFoundHandler((req, reply) => {
    const url = (req.raw.url || '/').split('?')[0];
    if (url.startsWith('/api/')) return reply.code(404).send({ error: '接口不存在' });
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return reply.code(405).send({ error: 'Method Not Allowed' });
    }
    const rel = url === '/' ? '/index.html' : url;
    const abs = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!abs.startsWith(PUBLIC_DIR)) return reply.code(403).send({ error: 'Forbidden' });

    const indexAbs = path.join(PUBLIC_DIR, 'index.html');
    let st = null;
    try { st = fs.statSync(abs); } catch { /* 不存在或不可读，按 SPA 兜底处理 */ }
    // 找不到的路径（前端路由）与入口页本身：都回 index.html，且不缓存
    if (!st || !st.isFile() || abs === indexAbs) {
      return reply.header('Cache-Control', 'no-store')
        .type('text/html; charset=utf-8')
        .send(fs.readFileSync(indexAbs));
    }

    // ETag 用 体积+修改时间 拼（不读内容算哈希，几十 KB 的文件也零开销）
    const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const inm = String(req.headers['if-none-match'] || '');
    const hit = inm.split(',').some((s) => s.trim().replace(/^W\//, '') === etag);
    if (hit) return reply.header('ETag', etag).header('Cache-Control', 'no-cache').code(304).send();

    return reply.header('ETag', etag)
      .header('Cache-Control', 'no-cache')
      .type(MIME[path.extname(abs)] || 'application/octet-stream')
      .send(fs.readFileSync(abs));
  });

  // 业务路由：按目录自动注册（阶段推进新增文件无需改这里）
  const routesDir = path.join(__dirname, 'routes');
  for (const f of fs.readdirSync(routesDir).sort()) {
    if (!f.endsWith('.js')) continue;
    const mod = require(path.join(routesDir, f));
    if (mod.routes) app.register(mod.routes);
  }

  app.decorate('attachStatus', () => filesLib.checkRoot());
  return app;
}

if (require.main === module) {
  const app = buildApp();
  const cfg = config.load();
  const chk = filesLib.checkRoot();
  app.listen({ port: cfg.port, host: '0.0.0.0' }).then(() => {
    app.log.info(`造价个人工作台已启动: http://0.0.0.0:${cfg.port}`);
    app.log.info(`数据目录: ${config.dataDir()}`);
    autoBackup.startScheduler(app);
    if (!chk.ok) {
      app.log.warn(`附件目录不可用(${chk.reason})：${chk.root} —— 附件功能已禁用，其余功能正常（FR-BASE-10）`);
    }
  }).catch((e) => {
    app.log.error(e);
    process.exit(1);
  });
}

module.exports = { buildApp };
