'use strict';

// API 令牌（X-API-Key）：认证、权限、管理接口、吊销
// 覆盖验收 1-8（后端）与安全硬要求（只存哈希 / 防提权 / 统一 401）

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const { buildApp } = require('../server/index.js');

const PWD = 'test-pass-123';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-apitoken-'));
  config.setDataDir(dir);
  dbm.close();
  return dir;
}

async function setup() {
  fresh();
  const app = buildApp();
  await app.ready();
  await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { password: PWD } });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PWD } });
  const sc = login.headers['set-cookie'];
  const cookie = (Array.isArray(sc) ? sc[0] : sc).split(';')[0];
  return { app, cookie };
}

const json = (r) => JSON.parse(r.body);
const key = (k, method = 'GET', url = '/api/todos', payload) =>
  ({ method, url, headers: { 'x-api-key': k }, payload });

async function createToken(app, cookie, name, scopes) {
  const r = await app.inject({
    method: 'POST', url: '/api/settings/api-tokens', headers: { cookie }, payload: { name, scopes },
  });
  assert.strictEqual(r.statusCode, 200, r.body);
  return json(r).token;
}

test('API 令牌：认证 / 读写权限 / 吊销 / 防提权', async (t) => {
  const { app, cookie } = await setup();
  t.after(() => { app.close(); dbm.close(); });

  // 1) 无凭据 → 401 未登录
  let r = await app.inject({ method: 'GET', url: '/api/todos' });
  assert.strictEqual(r.statusCode, 401);
  assert.deepStrictEqual(json(r), { error: '未登录' });

  // 2) 正确令牌（只读）→ 200
  const readTok = await createToken(app, cookie, '脚本只读', 'read');
  assert.ok(readTok.startsWith('oa_'), '令牌应以 oa_ 开头');
  r = await app.inject(key(readTok));
  assert.strictEqual(r.statusCode, 200);
  assert.ok(Array.isArray(json(r).items));

  // 3) 错误令牌 → 401（不暴露是否存在）
  r = await app.inject(key('oa_not-a-real-token'));
  assert.strictEqual(r.statusCode, 401);
  assert.deepStrictEqual(json(r), { error: '未登录' });

  // 4) 只读令牌写操作 → 403
  r = await app.inject(key(readTok, 'POST', '/api/todos', { title: '只读想写' }));
  assert.strictEqual(r.statusCode, 403);
  assert.deepStrictEqual(json(r), { error: '该令牌只有读权限' });

  // 5) 读写令牌同一 POST → 成功
  const rwTok = await createToken(app, cookie, '脚本读写', 'read,write');
  r = await app.inject(key(rwTok, 'POST', '/api/todos', { title: '令牌建的日程' }));
  assert.strictEqual(r.statusCode, 200);
  assert.ok(json(r).id > 0);

  // 6) last_used_at 使用后更新；吊销后立刻 401
  const row = () => dbm.get().prepare(`SELECT * FROM api_tokens WHERE id=?`).get(1);
  assert.ok(row().last_used_at, '使用后应记录 last_used_at');
  r = await app.inject({
    method: 'DELETE', url: '/api/settings/api-tokens/1', headers: { cookie },
  });
  assert.strictEqual(r.statusCode, 200);
  assert.ok(row().revoked_at, '吊销应写 revoked_at 而不是物理删除');
  r = await app.inject(key(readTok));
  assert.strictEqual(r.statusCode, 401);
  assert.deepStrictEqual(json(r), { error: '未登录' });

  // 7) cookie 登录不受影响
  r = await app.inject({ method: 'GET', url: '/api/todos', headers: { cookie } });
  assert.strictEqual(r.statusCode, 200);

  // 8) 令牌不能管理令牌
  r = await app.inject(key(rwTok, 'GET', '/api/settings/api-tokens'));
  assert.strictEqual(r.statusCode, 403);
  assert.deepStrictEqual(json(r), { error: 'API 令牌不能管理令牌' });

  // 安全：列表不返回 token_hash / 明文；库里只存哈希
  r = await app.inject({ method: 'GET', url: '/api/settings/api-tokens', headers: { cookie } });
  const body = r.body;
  assert.ok(!body.includes('token_hash'), '列表不得返回 token_hash');
  assert.ok(!body.includes(readTok), '列表不得返回明文');
  const stored = dbm.get().prepare(`SELECT token_hash FROM api_tokens WHERE id=1`).get();
  assert.notStrictEqual(stored.token_hash, readTok, '库里不得存明文');
  assert.match(stored.token_hash, /^[0-9a-f]{64}$/, '库里应存 sha256 十六进制');

  // 已吊销的令牌可以彻底删除；未吊销的不能直接删
  r = await app.inject({ method: 'DELETE', url: '/api/settings/api-tokens/2/purge', headers: { cookie } });
  assert.strictEqual(r.statusCode, 400);
  assert.deepStrictEqual(json(r), { error: '请先吊销再删除' });
  r = await app.inject({ method: 'DELETE', url: '/api/settings/api-tokens/1/purge', headers: { cookie } });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(dbm.get().prepare(`SELECT COUNT(*) c FROM api_tokens WHERE id=1`).get().c, 0, '删除后记录应消失');
  r = await app.inject(key(readTok));
  assert.strictEqual(r.statusCode, 401, '已删除的令牌同样回 401');

  // 审计日志：创建 / 吊销 / 删除各一条，detail 不含令牌本体
  const logs = dbm.get().prepare(`SELECT action, detail FROM activity_logs ORDER BY id`).all();
  assert.deepStrictEqual(logs.map((x) => x.action),
    ['api_token.create', 'api_token.create', 'api_token.revoke', 'api_token.delete']);
  assert.ok(!JSON.stringify(logs).includes(readTok), '审计日志不得含令牌明文');
});
