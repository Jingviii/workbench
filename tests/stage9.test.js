'use strict';

// 阶段9 测试：健身计划（项目+每日打卡） + 休闲娱乐（出游/奖励）

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const { buildApp } = require('../server/index.js');
const dt = require('../server/lib/date.js');

const PWD = 'test-pass-123';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-stage9-'));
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
const H = (cookie) => ({ cookie });

test('健身：计划 CRUD + 今日打卡 + streak + 取消 + overview', async () => {
  const { app, cookie } = await setup();
  const today = dt.today();

  // 新增两个计划
  let r = await app.inject({
    method: 'POST', url: '/api/fitness/plans', headers: H(cookie),
    payload: { name: '晨跑', detail: '每天 3 公里', color: 'blue' },
  });
  assert.strictEqual(r.statusCode, 200);
  const p1 = r.json().id;
  r = await app.inject({
    method: 'POST', url: '/api/fitness/plans', headers: H(cookie),
    payload: { name: '深蹲', color: 'red' },
  });
  const p2 = r.json().id;

  // 空名 → 400
  r = await app.inject({ method: 'POST', url: '/api/fitness/plans', headers: H(cookie), payload: { name: '  ' } });
  assert.strictEqual(r.statusCode, 400);

  // 列表：初始未打卡
  r = await app.inject({ method: 'GET', url: '/api/fitness/plans', headers: H(cookie) });
  let list = r.json().items;
  const p1row = list.find((x) => x.id === p1);
  assert.strictEqual(p1row.today_done, false);
  assert.strictEqual(p1row.streak, 0);

  // 给 p1 打今天的卡
  r = await app.inject({ method: 'POST', url: `/api/fitness/plans/${p1}/checkin`, headers: H(cookie), body: { date: today } });
  assert.strictEqual(r.statusCode, 200);
  const ckId = r.json().id;

  r = await app.inject({ method: 'GET', url: '/api/fitness/plans', headers: H(cookie) });
  const a = r.json().items.find((x) => x.id === p1);
  assert.strictEqual(a.today_done, true);
  assert.strictEqual(a.today_checkin_id, ckId);
  assert.strictEqual(a.streak, 1, '今天打过卡，连续 1 天');
  assert.strictEqual(a.total, 1);

  // 昨天也打卡 → streak 2
  await app.inject({ method: 'POST', url: `/api/fitness/plans/${p1}/checkin`, headers: H(cookie), body: { date: dt.addDays(today, -1) } });
  r = await app.inject({ method: 'GET', url: '/api/fitness/plans', headers: H(cookie) });
  const b = r.json().items.find((x) => x.id === p1);
  assert.strictEqual(b.streak, 2, '昨天+今天连续 2 天');

  // 取消今天的卡
  await app.inject({ method: 'DELETE', url: `/api/fitness/checkins/${ckId}`, headers: H(cookie) });
  r = await app.inject({ method: 'GET', url: '/api/fitness/plans', headers: H(cookie) });
  const c = r.json().items.find((x) => x.id === p1);
  assert.strictEqual(c.today_done, false);
  assert.strictEqual(c.streak, 1, '今天取消后只剩昨天 1 天');

  // overview
  r = await app.inject({ method: 'GET', url: '/api/fitness/overview', headers: H(cookie) });
  const ov = r.json();
  assert.strictEqual(ov.plans_total, 2);
  assert.strictEqual(ov.today_done.length, 0);
  assert.strictEqual(ov.today_todo.length, 2);

  // 编辑 + 归档
  await app.inject({ method: 'PATCH', url: `/api/fitness/plans/${p2}`, headers: H(cookie), payload: { name: '深蹲训练', archived: 1 } });
  r = await app.inject({ method: 'GET', url: '/api/fitness/plans', headers: H(cookie) });
  const upd = r.json().items.find((x) => x.id === p2);
  assert.strictEqual(upd.name, '深蹲训练');
  assert.strictEqual(upd.archived, 1);

  // 删除（级联打卡）
  await app.inject({ method: 'DELETE', url: `/api/fitness/plans/${p1}`, headers: H(cookie) });
  r = await app.inject({ method: 'GET', url: '/api/fitness/plans', headers: H(cookie) });
  assert.ok(!r.json().items.find((x) => x.id === p1));

  await app.close();
});

test('休闲：出游计划 CRUD + 状态', async () => {
  const { app, cookie } = await setup();
  const today = dt.today();

  // 新增出游
  let r = await app.inject({
    method: 'POST', url: '/api/leisure/trips', headers: H(cookie),
    payload: { title: '国庆云南行', plan_date: dt.addDays(today, 10), note: '订酒店' },
  });
  assert.strictEqual(r.statusCode, 200);
  const id = r.json().id;

  // 空名 → 400；非法日期 → 400
  assert.strictEqual((await app.inject({ method: 'POST', url: '/api/leisure/trips', headers: H(cookie), payload: { title: '  ' } })).statusCode, 400);
  assert.strictEqual((await app.inject({ method: 'POST', url: '/api/leisure/trips', headers: H(cookie), payload: { title: 'x', plan_date: 'bad' } })).statusCode, 400);

  // 列表
  r = await app.inject({ method: 'GET', url: '/api/leisure/trips', headers: H(cookie) });
  let items = r.json().items;
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].status, 'pending');

  // 标记已出游
  r = await app.inject({ method: 'PATCH', url: `/api/leisure/trips/${id}`, headers: H(cookie), payload: { status: 'done' } });
  assert.strictEqual(r.statusCode, 200);
  r = await app.inject({ method: 'GET', url: '/api/leisure/trips', headers: H(cookie) });
  assert.strictEqual(r.json().items[0].status, 'done');

  // 删除
  r = await app.inject({ method: 'DELETE', url: `/api/leisure/trips/${id}`, headers: H(cookie) });
  assert.strictEqual(r.statusCode, 200);

  await app.close();
});

test('休闲：奖励计划 CRUD + 达成 + overview', async () => {
  const { app, cookie } = await setup();
  const today = dt.today();

  // 新增奖励：条件 + 奖励
  let r = await app.inject({
    method: 'POST', url: '/api/leisure/rewards', headers: H(cookie),
    payload: { condition_txt: '连续健身打卡 30 天', reward: '买那款游戏' },
  });
  assert.strictEqual(r.statusCode, 200);
  const id = r.json().id;

  // 缺奖励 → 400
  assert.strictEqual((await app.inject({ method: 'POST', url: '/api/leisure/rewards', headers: H(cookie), payload: { condition_txt: 'x' } })).statusCode, 400);

  // 列表
  r = await app.inject({ method: 'GET', url: '/api/leisure/rewards', headers: H(cookie) });
  let items = r.json().items;
  assert.strictEqual(items[0].condition_txt, '连续健身打卡 30 天');
  assert.strictEqual(items[0].reward, '买那款游戏');
  assert.strictEqual(items[0].status, 'pending');

  // overview：进行中奖励
  r = await app.inject({ method: 'GET', url: '/api/leisure/overview', headers: H(cookie) });
  assert.strictEqual(r.json().active_rewards[0].reward, '买那款游戏');

  // 标记已达成
  await app.inject({ method: 'PATCH', url: `/api/leisure/rewards/${id}`, headers: H(cookie), payload: { status: 'done' } });
  r = await app.inject({ method: 'GET', url: '/api/leisure/overview', headers: H(cookie) });
  assert.strictEqual(r.json().active_rewards.length, 0, '已达成不再计入进行中');

  await app.close();
});