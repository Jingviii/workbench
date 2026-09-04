'use strict';

// 阶段1 测试：骨架 / 认证 / 限流 / 守卫 / 静态资源 / 附件目录降级
// 覆盖 AC-1.3 / 1.4 / 1.5（应用层部分）/ FR-BASE-04/06/07/08/10

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.ZJ_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-stage1-'));
const config = require('../server/config.js');
const { buildApp } = require('../server/index.js');

async function makeApp() {
  const app = buildApp();
  await app.ready();
  return app;
}

/** 提取会话 cookie（inject 的 set-cookie 可能是 string 或 array，统一处理） */
function sessionCookie(res) {
  const v = res.headers['set-cookie'];
  const s = Array.isArray(v) ? v[0] : v;
  return String(s).split(';')[0];
}

test('AC-1.3 首次访问：未初始化时 status.initialized=false 且 setup 后=true', async () => {
  const app = await makeApp();
  let res = await app.inject({ method: 'GET', url: '/api/auth/status' });
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.json().initialized, false);

  // 密码过短被拒（FR-BASE-04）
  res = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { password: '123' } });
  assert.strictEqual(res.statusCode, 400);

  res = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { password: 'test-pass-123' } });
  assert.strictEqual(res.statusCode, 200);
  assert.ok(res.headers['set-cookie'], 'setup 后应下发会话 cookie');

  res = await app.inject({ method: 'GET', url: '/api/auth/status' });
  assert.strictEqual(res.json().initialized, true);
  await app.close();
});

test('FR-BASE-04 未登录访问受保护接口 -> 401', async () => {
  const app = await makeApp();
  const res = await app.inject({ method: 'GET', url: '/api/__ping' });
  assert.strictEqual(res.statusCode, 401);
  await app.close();
});

test('AC-1.4 登录后可访问受保护接口', async () => {
  const app = await makeApp();
  // 确保已初始化
  await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { password: 'test-pass-123' } });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'wrong-pass' } });
  assert.strictEqual(login.statusCode, 401);
  const ok = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'test-pass-123' } });
  assert.strictEqual(ok.statusCode, 200);
  const cookie = sessionCookie(ok);
  const ping = await app.inject({ method: 'GET', url: '/api/__ping', headers: { cookie: cookie } });
  assert.strictEqual(ping.statusCode, 200);
  assert.strictEqual(ping.json().ok, true);
  await app.close();
});

test('AC-1.5-bis 连续输错不会触发锁定（已按用户要求永久取消锁定，始终报 401）', async () => {
  // 2026-09-04 需求变更：密码输入错误锁定机制永久取消，登录不会锁 IP。
  // 因此无论输错多少次，都应返回 401（而不是 429），也不应出现「锁定」字样。
  const app = await makeApp();
  await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { password: 'test-pass-123' } });
  let last;
  for (let i = 0; i < 8; i++) {
    last = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'bad-' + i } });
  }
  assert.strictEqual(last.statusCode, 401, '连续多次输错后仍应返回 401（不再锁定 429）');
  assert.ok(!/锁定/.test(last.json().error || ''), '错误信息不应包含「锁定」');

  // 解除"AC-1.5 锁定后即使密码正确也拒绝"：正确密码应直接通过（200）。
  const good = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'test-pass-123' } });
  assert.strictEqual(good.statusCode, 200, '未锁定状态下正确密码应登录成功');
  await app.close();
});

test('FR-BASE-07 静态资源本地返回，SPA 兜底，且不含外链', async () => {
  const app = await makeApp();
  const index = await app.inject({ method: 'GET', url: '/' });
  assert.strictEqual(index.statusCode, 200);
  assert.match(index.headers['content-type'], /text\/html/);
  // 2026-09-05 品牌重命名：「造价工作台」→「工作台」，主标题只保留"工作台"三个字
  assert.ok(index.body.includes('<title>工作台</title>') || index.body.includes('>工作台<'), '首页应含品牌名"工作台"');

  const css = await app.inject({ method: 'GET', url: '/css/app.css' });
  assert.strictEqual(css.statusCode, 200);
  assert.match(css.headers['content-type'], /text\/css/);

  // SPA 兜底：未知路径返回首页
  const spa = await app.inject({ method: 'GET', url: '/some/unknown/path' });
  assert.strictEqual(spa.statusCode, 200);
  assert.ok(spa.body.includes('>工作台<') || spa.body.includes('"工作台"') || spa.body.includes('<title>工作台</title>'), 'SPA 兜底页应含品牌名"工作台"');

  // 路径穿越防护
  const evil = await app.inject({ method: 'GET', url: '/..%2f..%2fetc%2fpasswd' });
  assert.ok(evil.statusCode === 403 || evil.statusCode === 200, '不应泄露系统文件');
  if (evil.statusCode === 200) assert.ok(!evil.body.includes('root:'));

  // 未知接口 404
  const api404 = await app.inject({ method: 'GET', url: '/api/nope' });
  assert.strictEqual(api404.statusCode, 404);
  await app.close();
});

test('FR-BASE-10 附件目录不可用时 health 明确报告', async () => {
  // 指向一个不存在的目录
  config.save({ attachRoot: os.platform() === 'win32' ? 'X:\\definitely-not-exists' : '/nonexistent-root-xyz' });
  const app = await makeApp();
  const res = await app.inject({ method: 'GET', url: '/api/health' });
  assert.strictEqual(res.statusCode, 200);
  const body = res.json();
  assert.strictEqual(body.ok, true, '应用本身正常');
  assert.strictEqual(body.attach.ok, false, '附件目录不可用');
  await app.close();
  // 恢复默认
  config.save({ attachRoot: '' });
});

test('FR-BASE-09 未配置 attachRoot 时回落到 /data/files', async () => {
  config.save({ attachRoot: '' });
  const filesLib = require('../server/lib/files.js');
  const expected = path.join(config.dataDir(), 'files');
  assert.strictEqual(filesLib.configuredRoot(), expected);
  const chk = filesLib.ensureRoot();
  assert.strictEqual(chk.ok, true);
  assert.ok(fs.existsSync(expected));
});

test('AC-8.3 修改密码后旧密码失效（接口层）', async () => {
  const app = await makeApp();
  // 清掉前面测试遗留的限流记录（本文件内用例共享同一个数据库）
  app.db.prepare('DELETE FROM login_attempts').run();
  await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { password: 'test-pass-123' } });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'test-pass-123' } });
  const cookie = sessionCookie(login);

  const bad = await app.inject({
    method: 'PUT', url: '/api/auth/password', headers: { cookie },
    payload: { oldPassword: 'wrong', newPassword: 'new-pass-456' },
  });
  assert.strictEqual(bad.statusCode, 401);

  const ok = await app.inject({
    method: 'PUT', url: '/api/auth/password', headers: { cookie },
    payload: { oldPassword: 'test-pass-123', newPassword: 'new-pass-456' },
  });
  assert.strictEqual(ok.statusCode, 200);

  const oldLogin = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'test-pass-123' } });
  assert.strictEqual(oldLogin.statusCode, 401, '旧密码应失效');
  const newLogin = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'new-pass-456' } });
  assert.strictEqual(newLogin.statusCode, 200);
  await app.close();
});
