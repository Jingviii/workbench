'use strict';

// 静态资源缓存策略守门测试（2026-09-13 定）
//
// 背景：原先前端靠手写 ?v=NNN 版本号来"防缓存"，但写法极不统一
// （app.js 里 projects v106 / projectDetail v113 / tools v202 带，
// home / plan / settings / fitness / leisure 全不带），而且服务端
// 既没发 Cache-Control 也没发 ETag —— 缓存行为完全不可控。
//
// 现方案：缓存交给服务端声明，前端一个版本号都不写
//   · 业务静态资源 → Cache-Control: no-cache + ETag（命中回 304）
//   · 入口页 index.html → no-store
// 本文件既扫源码（防版本号回潮），也真起服务断言响应头（防策略被改坏）。

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const { buildApp } = require('../server/index.js');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const INDEX_HTML = path.join(PUBLIC_DIR, 'index.html');

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-assetcache-'));
  config.setDataDir(dir);
  dbm.close();
  const app = buildApp();
  await app.ready();
  return app;
}

/** 递归列出目录下指定后缀的文件 */
function walk(dir, exts) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(p, exts));
    else if (exts.some((e) => ent.name.endsWith(e))) out.push(p);
  }
  return out;
}

// ---------- 源码扫描：版本号不许回潮 ----------

test('静态缓存：前端源码与入口页都不再手写 ?v= 版本号', () => {
  const files = [INDEX_HTML, ...walk(path.join(PUBLIC_DIR, 'js'), ['.js'])];
  const hits = [];
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach((ln, i) => {
      const t = ln.trim();
      // 纯注释行跳过：注释里解释"为什么不用 ?v=" 属于正常说明
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
      if (/\?v=[0-9]/.test(ln)) hits.push(`${path.relative(ROOT, f)}:${i + 1}: ${t}`);
    });
  }
  assert.deepStrictEqual(hits, [], `缓存由服务端 Cache-Control 负责，前端不要写版本号。命中：\n${hits.join('\n')}`);
});

// ---------- 行为断言：响应头真的对 ----------

test('静态缓存：业务资源返回 no-cache + ETag', async () => {
  const app = await boot();
  try {
    for (const url of ['/js/app.js', '/js/views/fitness.js', '/css/app.css', '/js/data/metalData.js']) {
      const r = await app.inject({ method: 'GET', url });
      assert.strictEqual(r.statusCode, 200, `${url} 应 200，实际 ${r.statusCode}`);
      assert.strictEqual(r.headers['cache-control'], 'no-cache', `${url} 应声明 no-cache`);
      assert.match(r.headers.etag || '', /^"[0-9a-f]+-[0-9a-f]+"$/, `${url} 应带形如 "size-mtime" 的 ETag`);
    }
  } finally { await app.close(); }
});

test('静态缓存：带 If-None-Match 命中时回 304 且不带响应体', async () => {
  const app = await boot();
  try {
    const first = await app.inject({ method: 'GET', url: '/js/app.js' });
    const etag = first.headers.etag;
    assert.ok(etag, '首次请求应拿到 ETag');

    const again = await app.inject({ method: 'GET', url: '/js/app.js', headers: { 'if-none-match': etag } });
    assert.strictEqual(again.statusCode, 304, '协商命中应回 304');
    assert.strictEqual(again.body, '', '304 不应带响应体');
    assert.strictEqual(again.headers['cache-control'], 'no-cache', '304 也应保留 no-cache');

    const stale = await app.inject({ method: 'GET', url: '/js/app.js', headers: { 'if-none-match': '"0-0"' } });
    assert.strictEqual(stale.statusCode, 200, 'ETag 不匹配应回 200 重新下发');
    assert.ok(stale.body.length > 0, '200 应带响应体');
  } finally { await app.close(); }
});

test('静态缓存：入口页与前端路由兜底一律 no-store', async () => {
  const app = await boot();
  try {
    for (const url of ['/', '/index.html', '/some/spa/route', '/views/plan']) {
      const r = await app.inject({ method: 'GET', url });
      assert.strictEqual(r.statusCode, 200, `${url} 应 200，实际 ${r.statusCode}`);
      assert.strictEqual(r.headers['cache-control'], 'no-store', `${url} 应声明 no-store`);
      assert.match(r.headers['content-type'] || '', /text\/html/, `${url} 应回 html`);
    }
  } finally { await app.close(); }
});

test('静态缓存：改造未影响接口 404 / 方法限制 / 路径穿越防护', async () => {
  const app = await boot();
  try {
    const api404 = await app.inject({ method: 'GET', url: '/api/not-exist' });
    assert.strictEqual(api404.statusCode, 404, '/api 下不存在应 404 而不是回首页');

    const bad = await app.inject({ method: 'POST', url: '/js/app.js' });
    assert.strictEqual(bad.statusCode, 405, '静态资源非 GET/HEAD 应 405');

    const escape = await app.inject({ method: 'GET', url: '/..%2Fserver%2Fconfig.js' });
    assert.ok(escape.statusCode === 403 || escape.statusCode === 200, '编码穿越要么 403 要么走 SPA 兜底');
    assert.ok(!escape.body.includes('attachRoot'), '绝不能把 server/config.js 源码吐出来');
  } finally { await app.close(); }
});

test('静态缓存：不同文件的 ETag 互不相同', async () => {
  const app = await boot();
  try {
    const a = await app.inject({ method: 'GET', url: '/js/app.js' });
    const b = await app.inject({ method: 'GET', url: '/js/views/plan.js' });
    assert.notStrictEqual(a.headers.etag, b.headers.etag, '两个不同文件不应共用同一 ETag');
  } finally { await app.close(); }
});

// ---------- 字体加载：@font-face 必须声明 font-display ----------
//
// 背景：fonts.css 由 scripts/fonts-download.cjs 生成，原模板丢掉了 Google Fonts
// 返回的 display=swap，导致 961 个 @font-face 全部用默认 auto（≈block）：
// 字体没下完之前文字不显示，远程/弱网打开会出现短暂空白。

test('静态资源：本地字体的每个 @font-face 都声明 font-display', () => {
  const css = fs.readFileSync(path.join(PUBLIC_DIR, 'fonts', 'fonts.css'), 'utf8');
  const faces = (css.match(/@font-face\s*\{/g) || []).length;
  const withDisplay = (css.match(/font-display\s*:\s*(swap|fallback|optional|block)/g) || []).length;
  assert.ok(faces > 0, 'fonts.css 应包含 @font-face');
  assert.strictEqual(withDisplay, faces, `每个 @font-face 都应声明 font-display，实际 ${withDisplay}/${faces}`);

  // 生成脚本模板也要带上，否则重新生成时会被覆盖回旧行为
  const gen = fs.readFileSync(path.join(ROOT, 'scripts', 'fonts-download.cjs'), 'utf8');
  assert.match(gen, /font-display:swap/, 'fonts-download.cjs 的生成模板必须包含 font-display:swap');
});
