'use strict';

// 工作日志 CRUD/搜索 + 四大类模块开关（工作/工具/生活/家庭）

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-wlog-'));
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

async function req(app, cookie, method, url, payload) {
  return app.inject({ method, url, headers: { cookie }, payload });
}
async function okJson(app, cookie, method, url, payload) {
  const r = await req(app, cookie, method, url, payload);
  assert.strictEqual(r.statusCode, 200, `${method} ${url} -> ${r.statusCode} ${r.body}`);
  return r.json();
}

test('工作日志：按日期新建/更新、倒序列表、关键字与日期搜索、删除与校验', async () => {
  const { app, cookie } = await setup();
  assert.deepStrictEqual((await okJson(app, cookie, 'GET', '/api/worklogs')).items, []);

  const a = await okJson(app, cookie, 'POST', '/api/worklogs', {
    log_date: '2026-12-25', content: '  审核某项目控制价，核减 1.2 万  ',
  });
  assert.strictEqual(a.updated, false);
  assert.strictEqual(a.item.content, '审核某项目控制价，核减 1.2 万');
  assert.ok(a.item.created_at && a.item.updated_at);

  // 同一天再保存 = 更新，不新增
  const a2 = await okJson(app, cookie, 'POST', '/api/worklogs', {
    log_date: '2026-12-25', content: '审核某项目控制价，核减 1.2 万；下午补充说明',
  });
  assert.strictEqual(a2.updated, true);
  assert.strictEqual(a2.item.id, a.item.id);

  const b = await okJson(app, cookie, 'POST', '/api/worklogs', { log_date: '2026-12-24', content: '整理结算审核资料' });
  assert.strictEqual(b.updated, false);

  const list = (await okJson(app, cookie, 'GET', '/api/worklogs')).items;
  assert.deepStrictEqual(list.map((x) => x.log_date), ['2026-12-25', '2026-12-24'], '按日期倒序');
  assert.strictEqual(list[0].content.includes('下午补充说明'), true);

  const byKw = (await okJson(app, cookie, 'GET', `/api/worklogs?q=${encodeURIComponent('结算审核')}`)).items;
  assert.deepStrictEqual(byKw.map((x) => x.log_date), ['2026-12-24']);
  const byDate = (await okJson(app, cookie, 'GET', '/api/worklogs?q=2026-12-25')).items;
  assert.deepStrictEqual(byDate.map((x) => x.log_date), ['2026-12-25']);
  const byLikeSafe = (await okJson(app, cookie, 'GET', `/api/worklogs?q=${encodeURIComponent('%')}`)).items;
  assert.strictEqual(byLikeSafe.length, 0, 'LIKE 通配符应被转义');

  // 全局搜索能命中工作日志并跳到对应日期
  const gs = await okJson(app, cookie, 'GET', `/api/search?q=${encodeURIComponent('下午补充说明')}`);
  assert.ok(gs.results.some((r) => r.kind.includes('工作日志') && r.target === '#/worklog?date=2026-12-25'), '全局搜索应返回工作日志');

  assert.strictEqual((await req(app, cookie, 'POST', '/api/worklogs', { log_date: '2026-13-01', content: 'x' })).statusCode, 400);
  assert.strictEqual((await req(app, cookie, 'POST', '/api/worklogs', { log_date: '2026-12-23', content: '   ' })).statusCode, 400);
  assert.strictEqual((await req(app, cookie, 'POST', '/api/worklogs', { log_date: '2026-12-23', content: 'x'.repeat(20001) })).statusCode, 400);

  await okJson(app, cookie, 'DELETE', `/api/worklogs/${b.item.id}`);
  assert.strictEqual((await req(app, cookie, 'DELETE', `/api/worklogs/${b.item.id}`)).statusCode, 404);
  assert.deepStrictEqual((await okJson(app, cookie, 'GET', '/api/worklogs')).items.map((x) => x.log_date), ['2026-12-25']);
  await app.close();
});

test('迁移 43：旧库升级补建 work_logs 表', async () => {
  const { app } = await setup();
  const db = app.db;
  db.exec('DROP TABLE work_logs');
  db.prepare(`UPDATE meta SET value='42' WHERE key='schema_version'`).run();
  const m = dbm.migrate(db);
  assert.deepStrictEqual({ from: m.from, to: m.to }, { from: 42, to: dbm.LATEST_VERSION });
  const t = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='work_logs'`).get();
  assert.ok(t, '应重新建出 work_logs 表');
  db.prepare(`INSERT INTO work_logs(log_date,content,created_at,updated_at) VALUES('2026-12-25','x','a','b')`).run();
  assert.strictEqual(db.prepare(`SELECT COUNT(*) c FROM work_logs`).get().c, 1);
  await app.close();
});

test('模块开关：工作/工具/生活均有总开关与子开关，默认全开，非法键忽略', async () => {
  const { app, cookie } = await setup();

  const w = (await okJson(app, cookie, 'GET', '/api/settings/work-modules')).modules;
  assert.deepStrictEqual(w, { enabled: true, projects: true, annual: true, fees: true, worklog: true });
  const wp = (await okJson(app, cookie, 'PUT', '/api/settings/work-modules', { worklog: false, enabled: false, bogus: false })).modules;
  assert.deepStrictEqual(wp, { enabled: false, projects: true, annual: true, fees: true, worklog: false });
  assert.strictEqual(wp.bogus, undefined, '非法键忽略');
  assert.strictEqual((await okJson(app, cookie, 'GET', '/api/settings/work-modules')).modules.enabled, false);

  const t = (await okJson(app, cookie, 'GET', '/api/settings/tool-modules')).modules;
  assert.deepStrictEqual(t, { enabled: true, notes: true, passwords: true, links: true });
  const tp = (await okJson(app, cookie, 'PUT', '/api/settings/tool-modules', { enabled: false, links: false })).modules;
  assert.strictEqual(tp.enabled, false);
  assert.strictEqual(tp.links, false);
  assert.strictEqual(tp.notes, true, '总开关不影响子开关取值');

  const mm = (await okJson(app, cookie, 'GET', '/api/settings/mini-modules')).modules;
  assert.deepStrictEqual(mm, { enabled: true, 'mini-days': true, 'mini-rmb': true, 'mini-pomodoro': true, 'mini-cost': true, 'mini-date': true, 'mini-percent': true });
  const mp = (await okJson(app, cookie, 'PUT', '/api/settings/mini-modules', { enabled: false, 'mini-cost': false, bogus: true })).modules;
  assert.strictEqual(mp.enabled, false);
  assert.strictEqual(mp['mini-cost'], false);
  assert.strictEqual(mp['mini-days'], true, '总开关不影响子工具取值');
  assert.strictEqual(mp.bogus, undefined, '非法键忽略');

  const l = (await okJson(app, cookie, 'GET', '/api/settings/life-modules')).modules;
  assert.deepStrictEqual(l, { enabled: true, 'super-calendar': true, fitness: true, leisure: true });
  const lp = (await okJson(app, cookie, 'PUT', '/api/settings/life-modules', { enabled: false, leisure: false })).modules;
  assert.strictEqual(lp.enabled, false);
  assert.strictEqual(lp.leisure, false);

  // 导航子项：工作分组必须包含工作日志，旧配置自动补齐
  const ni = (await okJson(app, cookie, 'GET', '/api/settings/nav-items')).items;
  assert.deepStrictEqual(ni.work, ['projects', 'annual', 'fees', 'worklog']);
  app.db; // no-op
  await app.close();
});

test('模块关闭不丢数据：工作/工具/生活/家庭总开关关闭后数据仍在，重新打开可读', async () => {
  const { app, cookie } = await setup();
  // 各模块各放一条数据
  const now = new Date().toISOString();
  const pid = Number(app.db.prepare(`INSERT INTO projects(name,status,created_at,updated_at) VALUES(?,?,?,?)`)
    .run('模块关闭测试项目', '进行中', now, now).lastInsertRowid);
  await okJson(app, cookie, 'POST', '/api/worklogs', { log_date: '2026-12-25', content: '保留日志' });
  assert.ok([200, 201].includes((await req(app, cookie, 'POST', '/api/kb/notes', { title: '保留笔记', content: '笔记内容' })).statusCode));
  assert.ok([200, 201].includes((await req(app, cookie, 'POST', '/api/passwords', { name: '保留密码', accounts: [{ account: 'u', password: 'p' }] })).statusCode));
  assert.ok([200, 201].includes((await req(app, cookie, 'POST', '/api/links', { name: '保留书签', url: 'https://example.com' })).statusCode));
  assert.ok([200, 201].includes((await req(app, cookie, 'POST', '/api/life-events', { title: '保留纪念日', event_date: '2026-12-31', category: '纪念日', repeat_mode: 'none' })).statusCode));
  assert.ok([200, 201].includes((await req(app, cookie, 'POST', '/api/home/properties', { name: '保留房屋' })).statusCode));

  // 四组总开关全部关闭
  await okJson(app, cookie, 'PUT', '/api/settings/work-modules', { enabled: false });
  await okJson(app, cookie, 'PUT', '/api/settings/tool-modules', { enabled: false });
  await okJson(app, cookie, 'PUT', '/api/settings/life-modules', { enabled: false });
  await okJson(app, cookie, 'PUT', '/api/settings/home-modules', { enabled: false });

  // 数据仍全部可读
  assert.strictEqual((await req(app, cookie, 'GET', `/api/projects/${pid}`)).statusCode, 200);
  assert.ok((await okJson(app, cookie, 'GET', '/api/worklogs')).items.some((x) => x.content === '保留日志'));
  assert.ok((await okJson(app, cookie, 'GET', '/api/kb/notes')).items.some((x) => x.title === '保留笔记'));
  assert.ok((await okJson(app, cookie, 'GET', '/api/passwords')).items.some((x) => x.name === '保留密码'));
  assert.ok((await okJson(app, cookie, 'GET', '/api/links')).items.some((x) => x.name === '保留书签'));
  assert.ok((await okJson(app, cookie, 'GET', '/api/life-events')).items.some((x) => x.title === '保留纪念日'));
  assert.ok((await okJson(app, cookie, 'GET', '/api/home/properties')).some((x) => x.name === '保留房屋'));

  // 重新打开，数据还在且开关恢复
  for (const [url, body] of [
    ['/api/settings/work-modules', { enabled: true }],
    ['/api/settings/tool-modules', { enabled: true }],
    ['/api/settings/life-modules', { enabled: true }],
    ['/api/settings/home-modules', { enabled: true }],
  ]) {
    const r = await okJson(app, cookie, 'PUT', url, body);
    assert.strictEqual(r.modules.enabled, true);
  }
  assert.ok((await okJson(app, cookie, 'GET', '/api/worklogs')).items.some((x) => x.content === '保留日志'));
  assert.ok((await okJson(app, cookie, 'GET', '/api/home/properties')).some((x) => x.name === '保留房屋'));
  await app.close();
});
