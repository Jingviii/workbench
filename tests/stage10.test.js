'use strict';

// 阶段10：出游区间/同行人/交通；奖励目标+进度；身体数据+BMI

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-stage10-'));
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

test('出游：日期区间 + 同行人/交通/安排 存取与校验', async () => {
  const { app, cookie } = await setup();
  const today = dt.today();

  // 区间合法
  let r = await app.inject({
    method: 'POST', url: '/api/leisure/trips', headers: H(cookie),
    payload: { title: '云南五日游', plan_date: dt.addDays(today, 5), end_date: dt.addDays(today, 9), companions: '小明、小红', transport: '高铁+包车', plan_txt: 'D1 到昆明', note: '订酒店' },
  });
  assert.strictEqual(r.statusCode, 200);
  const id = r.json().id;

  r = await app.inject({ method: 'GET', url: '/api/leisure/trips', headers: H(cookie) });
  const t = r.json().items.find((x) => x.id === id);
  assert.strictEqual(t.end_date, dt.addDays(today, 9), '结束日期应存取');
  assert.ok(t.companions.includes('小明'), '同行人应存取');
  assert.strictEqual(t.transport, '高铁+包车', '交通应存取');
  assert.ok(t.plan_txt.includes('D1'), '计划安排应存取');

  // 结束日期早于起始 → 400
  r = await app.inject({ method: 'POST', url: '/api/leisure/trips', headers: H(cookie), payload: { title: 'x', plan_date: dt.addDays(today, 9), end_date: dt.addDays(today, 3) } });
  assert.strictEqual(r.statusCode, 400);

  // 编辑
  r = await app.inject({ method: 'PATCH', url: `/api/leisure/trips/${id}`, headers: H(cookie), payload: { companions: '仅一人' } });
  assert.strictEqual(r.statusCode, 200);
  r = await app.inject({ method: 'GET', url: '/api/leisure/trips', headers: H(cookie) });
  assert.strictEqual(r.json().items.find((x) => x.id === id).companions, '仅一人');

  await app.close();
});

test('奖励：目标类型+目标值+进度 + 累加接口', async () => {
  const { app, cookie } = await setup();

  // 金额类：赚够 2000
  let r = await app.inject({
    method: 'POST', url: '/api/leisure/rewards', headers: H(cookie),
    payload: { reward: '买新游戏', condition_txt: '赚钱给自己买新游戏', target_type: 'money', target_value: 2000, progress: 500 },
  });
  assert.strictEqual(r.statusCode, 200);
  const id = r.json().id;

  r = await app.inject({ method: 'GET', url: '/api/leisure/rewards', headers: H(cookie) });
  let rw = r.json().items.find((x) => x.id === id);
  assert.strictEqual(rw.target_type, 'money');
  assert.strictEqual(rw.target_value, 2000);
  assert.strictEqual(rw.progress, 500);

  // 累加进度 +1500 → 封顶 2000 且 done，同时自动归档并记录完成时间
  r = await app.inject({ method: 'PATCH', url: `/api/leisure/rewards/${id}/progress`, headers: H(cookie), payload: { amount: 1500 } });
  assert.strictEqual(r.json().progress, 2000, '进度封顶到目标值');
  assert.strictEqual(r.json().done, true);
  assert.strictEqual(r.json().status, 'done', '达标自动置 done');
  r = await app.inject({ method: 'GET', url: '/api/leisure/rewards', headers: H(cookie) });
  rw = r.json().items.find((x) => x.id === id);
  assert.strictEqual(rw.status, 'done');
  assert.ok(rw.completed_at, 'done 时写入 completed_at');
  const cols = app.db.prepare(`PRAGMA table_info(leisure_rewards)`).all().map((c) => c.name);
  assert.ok(cols.includes('completed_at'), '迁移 49 应加 completed_at 列');

  // 非法目标值 ≤ 0 → 400
  r = await app.inject({ method: 'POST', url: '/api/leisure/rewards', headers: H(cookie), payload: { reward: 'x', condition_txt: 'y', target_value: 0 } });
  assert.strictEqual(r.statusCode, 400);

  await app.close();
});

test('身体数据：记录 + BMI 测算 + 按日期覆盖', async () => {
  const { app, cookie } = await setup();
  const today = dt.today();

  // 身高 170cm 体重 60kg → BMI = 60/2.89 ≈ 20.8
  let r = await app.inject({
    method: 'POST', url: '/api/fitness/body', headers: H(cookie),
    payload: { record_date: today, height_cm: 170, weight_kg: 60, body_fat: 20 },
  });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.json().bmi, 20.8, 'BMI 应自动测算为 20.8');

  // 同日再录（覆盖 upsert）
  r = await app.inject({
    method: 'POST', url: '/api/fitness/body', headers: H(cookie),
    payload: { record_date: today, height_cm: 170, weight_kg: 62 },
  });
  assert.strictEqual(r.json().updated, true, '同日应覆盖');

  r = await app.inject({ method: 'GET', url: '/api/fitness/body', headers: H(cookie) });
  const items = r.json().items;
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].weight_kg, 62);
  assert.strictEqual(items[0].bmi, 21.5, '62kg 重算 BMI 21.5');
  assert.ok(r.json().latest, '应返回最新一条');

  // 缺日期 → 400
  r = await app.inject({ method: 'POST', url: '/api/fitness/body', headers: H(cookie), payload: { record_date: '', weight_kg: 60 } });
  assert.strictEqual(r.statusCode, 400);

  await app.close();
});

test('奖励：自定义类型 + 自定义单位', async () => {
  const { app, cookie } = await setup();

  // 自定义类型：公里，单位 km
  let r = await app.inject({
    method: 'POST', url: '/api/leisure/rewards', headers: H(cookie),
    payload: { reward: '买跑鞋', condition_txt: '累计跑步', target_type: '公里', unit: 'km', target_value: 100, progress: 40 },
  });
  assert.strictEqual(r.statusCode, 200);
  const id = r.json().id;

  r = await app.inject({ method: 'GET', url: '/api/leisure/rewards', headers: H(cookie) });
  const rw = r.json().items.find((x) => x.id === id);
  assert.strictEqual(rw.target_type, '公里', '自定义类型应保存');
  assert.strictEqual(rw.unit, 'km', '自定义单位应保存');

  // 自定义类型不带单位 → 400
  r = await app.inject({ method: 'POST', url: '/api/leisure/rewards', headers: H(cookie), payload: { reward: 'x', condition_txt: 'y', target_type: '自定义', target_value: 1 } });
  assert.strictEqual(r.statusCode, 400);

  // 长度超限类型 → 回退
  r = await app.inject({ method: 'POST', url: '/api/leisure/rewards', headers: H(cookie), payload: { reward: 'x', condition_txt: 'y', target_type: '很长的自定义类型名称超限' } });
  assert.strictEqual(r.statusCode, 400, '非法类型字符应报错');

  // 预设 money 不填单位 → 默认元
  await app.inject({ method: 'POST', url: '/api/leisure/rewards', headers: H(cookie), payload: { reward: 'x', condition_txt: 'y', target_type: 'money', target_value: 100, progress: 10 } });
  r = await app.inject({ method: 'GET', url: '/api/leisure/rewards', headers: H(cookie) });
  assert.strictEqual(r.json().items.find((x) => x.target_type === 'money').unit, '元');

  await app.close();
});

test('健身：排程 interval 在日历聚合中体现', async () => {
  const { app, cookie } = await setup();
  const today = dt.today();

  // 每 3 天一次的计划，起始日为今天
  let r = await app.inject({ method: 'POST', url: '/api/fitness/plans', headers: H(cookie), payload: { name: '筋膜放松', repeat_type: 'interval', interval_days: 3, start_date: today } });
  assert.strictEqual(r.statusCode, 200);
  const planId = r.json().id;

  const ym = today.slice(0, 7);
  r = await app.inject({ method: 'GET', url: `/api/fitness/calendar?month=${ym}`, headers: H(cookie) });
  const cal = r.json();
  const plan = cal.plans.find((p) => p.id === planId);
  assert.strictEqual(plan.repeat_type, 'interval', '日历应返回排程类型');
  assert.strictEqual(plan.interval_days, 3, '日历应返回间隔天数');
  assert.ok(cal.today, '日历应返回今天');

  // 单次计划校验：weekly 无周几 → 400
  r = await app.inject({ method: 'POST', url: '/api/fitness/plans', headers: H(cookie), payload: { name: 'bad', repeat_type: 'weekly' } });
  assert.strictEqual(r.statusCode, 400);

  await app.close();
});
test('健身身体历史：不传 months 返回全部记录（含 30 天前）', async () => {
  const { app, cookie } = await setup();
  const today = dt.today();
  await app.inject({ method: 'POST', url: '/api/fitness/body', headers: H(cookie), payload: { record_date: '2025-01-01', weight_kg: 70 } });
  await app.inject({ method: 'POST', url: '/api/fitness/body', headers: H(cookie), payload: { record_date: today, weight_kg: 72 } });
  let r = await app.inject({ method: 'GET', url: '/api/fitness/body', headers: H(cookie) });
  assert.strictEqual(r.json().items.length, 2, '默认应返回全部历史');
  r = await app.inject({ method: 'GET', url: '/api/fitness/body?months=1', headers: H(cookie) });
  assert.ok(r.json().items.length < 2, '显式传 months 才按月份过滤');
  await app.close();
});
