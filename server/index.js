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
};

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function buildApp() {
  const cfg = config.load();
  const db = dbm.open();
  seedDict(db);

  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL || 'info' },
    bodyLimit: filesLib.MAX_SIZE + 1024,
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

  // 静态资源（手写：零额外依赖，含路径穿越防护；SPA 兜底回首页）
  app.setNotFoundHandler((req, reply) => {
    const url = (req.raw.url || '/').split('?')[0];
    if (url.startsWith('/api/')) return reply.code(404).send({ error: '接口不存在' });
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return reply.code(405).send({ error: 'Method Not Allowed' });
    }
    const rel = url === '/' ? '/index.html' : url;
    const abs = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!abs.startsWith(PUBLIC_DIR)) return reply.code(403).send({ error: 'Forbidden' });
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      return reply.type('text/html; charset=utf-8')
        .send(fs.readFileSync(path.join(PUBLIC_DIR, 'index.html')));
    }
    reply.type(MIME[path.extname(abs)] || 'application/octet-stream').send(fs.readFileSync(abs));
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
