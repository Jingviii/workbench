'use strict';

// 家庭模块（v29）：家居资产 / 保养提醒（按日期 + 按里程）/ 健康记录 / 模块开关

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const { buildApp } = require('../server/index.js');
const d = require('../server/lib/date.js');

const PWD = 'test-pass-123';

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-family-'));
  config.setDataDir(dir);
  dbm.close();
  const app = buildApp();
  await app.ready();
  await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { password: PWD } });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PWD } });
  const sc = login.headers['set-cookie'];
  const cookie = (Array.isArray(sc) ? sc[0] : sc).split(';')[0];
  return { app, cookie };
}
const H = (cookie) => ({ cookie });
const json = (r) => JSON.parse(r.body);

async function addAsset(app, cookie, extra = {}) {
  const r = await app.inject({
    method: 'POST', url: '/api/assets', headers: H(cookie),
    payload: { name: extra.name || '小车', category: extra.category || '车辆', ...extra },
  });
  assert.strictEqual(r.statusCode, 200, r.body);
  return json(r).id;
}

// ---------- 资产 CRUD + 总览 ----------
test('资产增删改查与总览统计', async () => {
  const { app, cookie } = await setup();
  const id = await addAsset(app, cookie, { name: '卡罗拉', mileage_km: 12000, price_cents: 12800000, warranty_until: d.addDays(d.today(), 30) });
  await addAsset(app, cookie, { name: '老房子', category: '房屋', location: '城南' });

  const list = json(await app.inject({ method: 'GET', url: '/api/assets', headers: H(cookie) }));
  assert.strictEqual(list.assets.length, 2);

  const ov = json(await app.inject({ method: 'GET', url: '/api/assets/overview', headers: H(cookie) }));
  assert.strictEqual(ov.counts.total, 2);
  assert.strictEqual(ov.counts.car, 1);
  assert.strictEqual(ov.counts.house, 1);
  assert.strictEqual(ov.warranty.length, 1, '30 天内到期的保修应出现在总览');

  const put = await app.inject({
    method: 'PUT', url: `/api/assets/${id}`, headers: H(cookie),
    payload: { name: '卡罗拉双擎', mileage_km: 13000 },
  });
  assert.strictEqual(put.statusCode, 200);
  const one = json(await app.inject({ method: 'GET', url: `/api/assets/${id}`, headers: H(cookie) }));
  assert.strictEqual(one.asset.name, '卡罗拉双擎');
  assert.strictEqual(one.asset.mileage_km, 13000);

  const del = await app.inject({ method: 'DELETE', url: `/api/assets/${id}`, headers: H(cookie) });
  assert.strictEqual(del.statusCode, 200);
  const after = json(await app.inject({ method: 'GET', url: '/api/assets', headers: H(cookie) }));
  assert.strictEqual(after.assets.length, 1);
});

// ---------- 按日期提醒：生成日程 + 完成后顺延 ----------
test('按日期保养提醒生成日程，勾选完成后自动顺延下一次', async () => {
  const { app, cookie } = await setup();
  const id = await addAsset(app, cookie, { name: '小车', category: '车辆' });
  const day = d.addDays(d.today(), 3);

  const r = await app.inject({
    method: 'POST', url: `/api/assets/${id}/reminders`, headers: H(cookie),
    payload: { title: '换机油', mode: 'date', next_date: day, interval_days: 180, active: 1 },
  });
  assert.strictEqual(r.statusCode, 200, r.body);
  const rmId = json(r).id;

  let todos = json(await app.inject({ method: 'GET', url: `/api/todos?mode=date&date=${day}`, headers: H(cookie) })).items;
  assert.strictEqual(todos.length, 1, '应按提醒日期生成 1 条日程');
  assert.ok(todos[0].title.includes('换机油'));
  assert.strictEqual(todos[0].source_type, 'asset');

  const done = await app.inject({
    method: 'PATCH', url: `/api/todos/${todos[0].id}`, headers: H(cookie), payload: { done: true },
  });
  assert.strictEqual(done.statusCode, 200, done.body);

  const rm = app.db.prepare(`SELECT * FROM asset_reminders WHERE id=?`).get(rmId);
  assert.strictEqual(rm.next_date, d.addDays(day, 180), '下次日期应按间隔顺延');

  const next = app.db.prepare(`SELECT * FROM todos WHERE source_type='asset' AND source_id=? AND done=0`).all(rmId);
  assert.strictEqual(next.length, 1, '顺延后应生成新的未完成日程');
  assert.strictEqual(next[0].plan_date, d.addDays(day, 180));
});

// ---------- 按里程提醒 ----------
test('按里程提醒在记录保养后顺延，且车辆里程只增不减', async () => {
  const { app, cookie } = await setup();
  const id = await addAsset(app, cookie, { name: '小车', category: '车辆', mileage_km: 10000 });

  const r = await app.inject({
    method: 'POST', url: `/api/assets/${id}/reminders`, headers: H(cookie),
    payload: { title: '小保养', mode: 'mileage', next_mileage: 15000, interval_km: 5000, active: 1 },
  });
  const rmId = json(r).id;

  // 里程提醒不应生成日程事项（没有日期概念）
  const todos = app.db.prepare(`SELECT * FROM todos WHERE source_type='asset' AND source_id=?`).all(rmId);
  assert.strictEqual(todos.length, 0);

  const rec = await app.inject({
    method: 'POST', url: `/api/assets/${id}/records`, headers: H(cookie),
    payload: { date: d.today(), type: '保养', cost_cents: 58000, mileage_km: 15000, reminder_id: rmId },
  });
  assert.strictEqual(rec.statusCode, 200, rec.body);

  const rm = app.db.prepare(`SELECT * FROM asset_reminders WHERE id=?`).get(rmId);
  assert.strictEqual(rm.next_mileage, 20000, '下次里程 = 本次里程 + 间隔');

  const asset = app.db.prepare(`SELECT * FROM assets WHERE id=?`).get(id);
  assert.strictEqual(asset.mileage_km, 15000);

  // 再记一条更低里程：不应把里程改小
  await app.inject({
    method: 'POST', url: `/api/assets/${id}/records`, headers: H(cookie),
    payload: { date: d.today(), type: '维修', mileage_km: 12000 },
  });
  const asset2 = app.db.prepare(`SELECT * FROM assets WHERE id=?`).get(id);
  assert.strictEqual(asset2.mileage_km, 15000, '车辆里程只增不减');

  const records = json(await app.inject({ method: 'GET', url: '/api/assets/records', headers: H(cookie) }));
  assert.strictEqual(records.records.length, 2);
  assert.strictEqual(records.total_cents, 58000);
});

// ---------- 健康记录 ----------
test('健康成员与就诊 / 疫苗记录，复诊和下次接种自动生成日程', async () => {
  const { app, cookie } = await setup();

  const p = await app.inject({
    method: 'POST', url: '/api/health-people', headers: H(cookie),
    payload: { name: '妈妈', relation: '母亲', birthday: '1965-03-02', blood_type: 'A' },
  });
  assert.strictEqual(p.statusCode, 200, p.body);
  const pid = json(p).id;

  const visitDay = d.addDays(d.today(), 7);
  const v = await app.inject({
    method: 'POST', url: `/api/health-people/${pid}/visits`, headers: H(cookie),
    payload: { date: d.today(), hospital: '市医院', department: '内科', next_date: visitDay, cost_cents: 32000 },
  });
  assert.strictEqual(v.statusCode, 200, v.body);

  const vacDay = d.addDays(d.today(), 30);
  await app.inject({
    method: 'POST', url: `/api/health-people/${pid}/vaccines`, headers: H(cookie),
    payload: { name: '流感疫苗', date: d.today(), next_date: vacDay },
  });

  const todos = app.db.prepare(`SELECT * FROM todos WHERE type='life' AND plan_date IN (?,?) ORDER BY plan_date`).all(visitDay, vacDay);
  assert.strictEqual(todos.length, 2, '复诊 + 下次接种应各生成 1 条日程');
  assert.ok(todos.some((t) => t.title.includes('复诊')));
  assert.ok(todos.some((t) => t.title.includes('流感疫苗')));

  const people = json(await app.inject({ method: 'GET', url: '/api/health-people', headers: H(cookie) }));
  assert.strictEqual(people.people.length, 1);
  assert.strictEqual(people.people[0].visit_count, 1);
  assert.strictEqual(people.people[0].next_date, visitDay, '成员列表应带最近的待办日期');

  // 删除成员：关联日程一并清理
  const del = await app.inject({ method: 'DELETE', url: `/api/health-people/${pid}`, headers: H(cookie) });
  assert.strictEqual(del.statusCode, 200);
  const left = app.db.prepare(`SELECT COUNT(*) c FROM todos WHERE source_type IN ('visit','vaccine')`).get();
  assert.strictEqual(left.c, 0);
});

// ---------- 家庭模块开关 ----------
test('家庭模块开关默认：总开、家居开、健康关，可按项切换', async () => {
  const { app, cookie } = await setup();

  const def = json(await app.inject({ method: 'GET', url: '/api/settings/home-modules', headers: H(cookie) }));
  assert.deepStrictEqual(def.modules, { enabled: true, home: true, health: false });

  const put = await app.inject({
    method: 'PUT', url: '/api/settings/home-modules', headers: H(cookie), payload: { health: true },
  });
  assert.strictEqual(put.statusCode, 200, put.body);
  assert.deepStrictEqual(json(put).modules, { enabled: true, home: true, health: true });

  await app.inject({ method: 'PUT', url: '/api/settings/home-modules', headers: H(cookie), payload: { enabled: false } });
  const off = json(await app.inject({ method: 'GET', url: '/api/settings/home-modules', headers: H(cookie) }));
  assert.strictEqual(off.modules.enabled, false);
  assert.strictEqual(off.modules.home, true, '总开关不影响子开关取值');
});

// ---------- 保质期跟踪（v30） ----------
test('保质期：增删改查 + 临期进总览', async () => {
  const { app, cookie } = await setup();
  const soon = d.addDays(d.today(), 10);
  const far = d.addDays(d.today(), 200);

  const r = await app.inject({
    method: 'POST', url: '/api/expiry', headers: H(cookie),
    payload: { name: '牛奶', category: '食品', quantity: '2 盒', expire_date: soon, location: '冰箱' },
  });
  assert.strictEqual(r.statusCode, 200, r.body);
  const id = json(r).id;

  await app.inject({
    method: 'POST', url: '/api/expiry', headers: H(cookie),
    payload: { name: '洗衣液', category: '日用品', expire_date: far },
  });

  // 名称或日期非法必须拒绝
  assert.strictEqual((await app.inject({ method: 'POST', url: '/api/expiry', headers: H(cookie), payload: { name: '', expire_date: soon } })).statusCode, 400);
  assert.strictEqual((await app.inject({ method: 'POST', url: '/api/expiry', headers: H(cookie), payload: { name: '坏日期', expire_date: '2026-13-99' } })).statusCode, 400);

  const list = json(await app.inject({ method: 'GET', url: '/api/expiry', headers: H(cookie) }));
  assert.strictEqual(list.items.length, 2);
  assert.strictEqual(list.items[0].name, '牛奶', '按到期日升序');

  const ov = json(await app.inject({ method: 'GET', url: '/api/assets/overview', headers: H(cookie) }));
  assert.strictEqual(ov.expirySoon.length, 1, '30 天内到期的才进临期列表');
  assert.strictEqual(ov.expirySoon[0].name, '牛奶');

  const put = await app.inject({
    method: 'PUT', url: `/api/expiry/${id}`, headers: H(cookie),
    payload: { quantity: '1 盒', expire_date: d.addDays(d.today(), 3) },
  });
  assert.strictEqual(put.statusCode, 200, put.body);
  assert.strictEqual(json(await app.inject({ method: 'GET', url: '/api/expiry', headers: H(cookie) })).items[0].quantity, '1 盒');

  assert.strictEqual((await app.inject({ method: 'DELETE', url: `/api/expiry/${id}`, headers: H(cookie) })).statusCode, 200);
  assert.strictEqual(json(await app.inject({ method: 'GET', url: '/api/expiry', headers: H(cookie) })).items.length, 1);
});

// ---------- 服务商（v30） ----------
test('服务商：增删改查', async () => {
  const { app, cookie } = await setup();
  const r = await app.inject({
    method: 'POST', url: '/api/providers', headers: H(cookie),
    payload: { name: '王师傅', type: '维修', phone: '13800000000', address: '城南' },
  });
  assert.strictEqual(r.statusCode, 200, r.body);
  const id = json(r).id;
  assert.strictEqual((await app.inject({ method: 'POST', url: '/api/providers', headers: H(cookie), payload: { name: '' } })).statusCode, 400);

  const put = await app.inject({
    method: 'PUT', url: `/api/providers/${id}`, headers: H(cookie), payload: { phone: '13900000000' },
  });
  assert.strictEqual(put.statusCode, 200, put.body);
  const list = json(await app.inject({ method: 'GET', url: '/api/providers', headers: H(cookie) }));
  assert.strictEqual(list.providers.length, 1);
  assert.strictEqual(list.providers[0].phone, '13900000000');

  await app.inject({ method: 'DELETE', url: `/api/providers/${id}`, headers: H(cookie) });
  assert.strictEqual(json(await app.inject({ method: 'GET', url: '/api/providers', headers: H(cookie) })).providers.length, 0);
});

// ---------- 归档 + 里程回算 ----------
test('资产归档后不在默认列表，编辑 / 删除记录后里程按最大值回算', async () => {
  const { app, cookie } = await setup();
  const id = await addAsset(app, cookie, { name: '小车', category: '车辆', mileage_km: 10000 });

  const rec1 = json(await app.inject({
    method: 'POST', url: `/api/assets/${id}/records`, headers: H(cookie),
    payload: { date: d.today(), type: '保养', mileage_km: 18000 },
  })).id;
  const rec2 = json(await app.inject({
    method: 'POST', url: `/api/assets/${id}/records`, headers: H(cookie),
    payload: { date: d.today(), type: '维修', mileage_km: 16000 },
  })).id;
  assert.strictEqual(app.db.prepare(`SELECT mileage_km m FROM assets WHERE id=?`).get(id).m, 18000);

  // 删掉最大里程的那条 → 里程应回算到 16000，而不是停在 18000
  await app.inject({ method: 'DELETE', url: `/api/assets/records/${rec1}`, headers: H(cookie) });
  assert.strictEqual(app.db.prepare(`SELECT mileage_km m FROM assets WHERE id=?`).get(id).m, 16000, '删除记录后应回算里程');

  // 编辑成更小的里程同样要回算
  await app.inject({
    method: 'PUT', url: `/api/assets/records/${rec2}`, headers: H(cookie), payload: { mileage_km: 15000 },
  });
  assert.strictEqual(app.db.prepare(`SELECT mileage_km m FROM assets WHERE id=?`).get(id).m, 15000, '编辑记录后应回算里程');

  // 归档
  const put = await app.inject({
    method: 'PUT', url: `/api/assets/${id}`, headers: H(cookie), payload: { archived: 1 },
  });
  assert.strictEqual(put.statusCode, 200, put.body);
  assert.strictEqual(json(await app.inject({ method: 'GET', url: '/api/assets', headers: H(cookie) })).assets.length, 0);
  const arch = json(await app.inject({ method: 'GET', url: '/api/assets?archived=1', headers: H(cookie) }));
  assert.strictEqual(arch.assets.length, 1);
  assert.strictEqual(arch.assets[0].archived, 1);

  // 取消归档后回到默认列表
  await app.inject({ method: 'PUT', url: `/api/assets/${id}`, headers: H(cookie), payload: { archived: 0 } });
  assert.strictEqual(json(await app.inject({ method: 'GET', url: '/api/assets', headers: H(cookie) })).assets.length, 1);
});

// ---------- 保险定期缴费（v31） ----------
test('保险定期缴费：生成日程、缴费后顺延并留流水、停用后清理日程', async () => {
  const { app, cookie } = await setup();
  const pid = json(await app.inject({
    method: 'POST', url: '/api/health-people', headers: H(cookie), payload: { name: '爸爸' },
  })).id;

  const next = d.addDays(d.today(), 5);
  const r = await app.inject({
    method: 'POST', url: '/api/insurance-premiums', headers: H(cookie),
    payload: { person_id: pid, name: '重疾险年缴', amount_cents: 520000, interval_days: 365, next_date: next },
  });
  assert.strictEqual(r.statusCode, 200, r.body);
  const id = json(r).id;

  const todo = app.db.prepare(`SELECT * FROM todos WHERE source_type='insurance_premium' AND source_id=?`).all(id);
  assert.strictEqual(todo.length, 1, '缴费提醒应生成 1 条日程');
  assert.strictEqual(todo[0].plan_date, next);
  assert.ok(todo[0].title.includes('缴保费'));

  const detail = json(await app.inject({ method: 'GET', url: `/api/health-people/${pid}`, headers: H(cookie) }));
  assert.strictEqual(detail.premiums.length, 1, '成员详情应带缴费提醒');

  const pay = await app.inject({
    method: 'POST', url: `/api/insurance-premiums/${id}/pay`, headers: H(cookie),
    payload: { pay_date: d.today(), amount_cents: 520000 },
  });
  assert.strictEqual(pay.statusCode, 200, pay.body);
  assert.strictEqual(json(pay).next_date, d.addDays(next, 365), '下次缴费日期按间隔顺延');

  const after = json(await app.inject({ method: 'GET', url: `/api/health-people/${pid}`, headers: H(cookie) }));
  assert.strictEqual(after.payments.length, 1, '应留下 1 条缴费流水');
  assert.strictEqual(after.payments[0].amount_cents, 520000);
  const reTodo = app.db.prepare(`SELECT * FROM todos WHERE source_type='insurance_premium' AND source_id=? AND done=0`).all(id);
  assert.strictEqual(reTodo.length, 1);
  assert.strictEqual(reTodo[0].plan_date, d.addDays(next, 365), '顺延后应生成新的未完成日程');

  // 停用后日程清掉，但不影响已交的流水
  await app.inject({
    method: 'PUT', url: `/api/insurance-premiums/${id}`, headers: H(cookie), payload: { active: 0 },
  });
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM todos WHERE source_type='insurance_premium' AND source_id=?`).get(id).c, 0);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM insurance_payments WHERE premium_id=?`).get(id).c, 1);

  // 删除提醒：提醒与流水一并清理
  await app.inject({ method: 'DELETE', url: `/api/insurance-premiums/${id}`, headers: H(cookie) });
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM insurance_premiums`).get().c, 0);
  assert.strictEqual(app.db.prepare(`SELECT COUNT(*) c FROM insurance_payments`).get().c, 0, '缴费流水随提醒级联删除');
});

// ---------- 家庭支出（v31）：四类合并 ----------
test('家庭支出：购置 / 保养维修 / 医疗 / 保险四类按年汇总', async () => {
  const { app, cookie } = await setup();
  const today = d.today();
  const year = today.slice(0, 4);

  const assetId = await addAsset(app, cookie, {
    name: '新冰箱', category: '设备', buy_date: today, price_cents: 300000,
  });
  await app.inject({
    method: 'POST', url: `/api/assets/${assetId}/records`, headers: H(cookie),
    payload: { date: today, type: '维修', cost_cents: 50000 },
  });

  const pid = json(await app.inject({
    method: 'POST', url: '/api/health-people', headers: H(cookie), payload: { name: '妈妈' },
  })).id;
  await app.inject({
    method: 'POST', url: `/api/health-people/${pid}/visits`, headers: H(cookie),
    payload: { date: today, hospital: '市医院', cost_cents: 120000 },
  });

  const premId = json(await app.inject({
    method: 'POST', url: '/api/insurance-premiums', headers: H(cookie),
    payload: { person_id: pid, name: '医疗险', amount_cents: 26000, interval_days: 365, next_date: d.addDays(today, 30) },
  })).id;
  await app.inject({
    method: 'POST', url: `/api/insurance-premiums/${premId}/pay`, headers: H(cookie),
    payload: { pay_date: today, amount_cents: 26000 },
  });

  const sp = json(await app.inject({ method: 'GET', url: '/api/family/spend', headers: H(cookie) }));
  assert.strictEqual(sp.year, year);
  const totals = Object.fromEntries(sp.groups.map((g) => [g.key, g.total_cents]));
  assert.deepStrictEqual(totals, { asset: 300000, maintain: 50000, medical: 120000, insurance: 26000 });
  assert.strictEqual(sp.total_cents, 496000);
  assert.ok(sp.years.includes(year), '年份下拉应包含当年');

  // 指定年份：无数据时各分类为 0
  const old = json(await app.inject({ method: 'GET', url: '/api/family/spend?year=2000', headers: H(cookie) }));
  assert.strictEqual(old.total_cents, 0);
});

// ---------- 顶部临期提醒 ----------
test('顶部临期提醒：项目 / 家庭日程 / 保质期三类合并，超期排最前', async () => {
  const { app, cookie } = await setup();
  const today = d.today();

  await app.inject({
    method: 'POST', url: '/api/projects', headers: H(cookie),
    payload: { name: '超期项目', project_type: '结算审核', deadline_date: d.addDays(today, -1), status: '进行中' },
  });

  const assetId = await addAsset(app, cookie, { name: '小车', category: '车辆' });
  await app.inject({
    method: 'POST', url: `/api/assets/${assetId}/reminders`, headers: H(cookie),
    payload: { title: '换机油', mode: 'date', next_date: d.addDays(today, 2), interval_days: 180, active: 1 },
  });
  await app.inject({
    method: 'POST', url: '/api/expiry', headers: H(cookie),
    payload: { name: '牛奶', expire_date: d.addDays(today, 3) },
  });

  const r = json(await app.inject({ method: 'GET', url: '/api/notifications/upcoming', headers: H(cookie) }));
  assert.strictEqual(r.today, today);
  assert.strictEqual(r.overdue, 1);
  assert.strictEqual(r.items[0].level, 'overdue', '超期事项排最前');
  assert.ok(r.items.some((x) => x.kind === 'project' && x.level === 'overdue'));
  assert.ok(r.items.some((x) => x.kind === 'asset' && x.target === `#/family/asset/${assetId}`));
  assert.ok(r.items.some((x) => x.kind === 'expiry' && x.target === '#/family/expiry'));
});

test('顶部提醒开关：默认开启，可关闭再打开', async () => {
  const { app, cookie } = await setup();
  const def = json(await app.inject({ method: 'GET', url: '/api/settings/notify', headers: H(cookie) }));
  assert.deepStrictEqual(def.notify, { ticker: true });

  const off = json(await app.inject({
    method: 'PUT', url: '/api/settings/notify', headers: H(cookie), payload: { ticker: false },
  }));
  assert.strictEqual(off.notify.ticker, false);
  assert.strictEqual(json(await app.inject({ method: 'GET', url: '/api/settings/notify', headers: H(cookie) })).notify.ticker, false);

  await app.inject({ method: 'PUT', url: '/api/settings/notify', headers: H(cookie), payload: { ticker: true } });
  assert.strictEqual(json(await app.inject({ method: 'GET', url: '/api/settings/notify', headers: H(cookie) })).notify.ticker, true);
});

test('导航分组排序：默认顺序、可调整、拒绝残缺数据', async () => {
  const { app, cookie } = await setup();
  const def = json(await app.inject({ method: 'GET', url: '/api/settings/nav-order', headers: H(cookie) }));
  assert.deepStrictEqual(def.order, ['work', 'tool', 'life', 'family']);

  const put = json(await app.inject({
    method: 'PUT', url: '/api/settings/nav-order', headers: H(cookie),
    payload: { order: ['family', 'life', 'tool', 'work'] },
  }));
  assert.deepStrictEqual(put.order, ['family', 'life', 'tool', 'work']);
  assert.deepStrictEqual(
    json(await app.inject({ method: 'GET', url: '/api/settings/nav-order', headers: H(cookie) })).order,
    ['family', 'life', 'tool', 'work'],
  );

  const dup = await app.inject({
    method: 'PUT', url: '/api/settings/nav-order', headers: H(cookie),
    payload: { order: ['work', 'work', 'life', 'family'] },
  });
  assert.strictEqual(dup.statusCode, 400, '重复分组应拒绝');
  const partial = await app.inject({
    method: 'PUT', url: '/api/settings/nav-order', headers: H(cookie), payload: { order: ['work'] },
  });
  assert.strictEqual(partial.statusCode, 400, '缺分组应拒绝');
});

// ---------- 全局搜索覆盖家庭 ----------
test('全局搜索能搜到资产 / 保质期 / 健康成员', async () => {
  const { app, cookie } = await setup();
  const id = await addAsset(app, cookie, { name: '卡罗拉双擎', category: '车辆' });
  await app.inject({
    method: 'POST', url: '/api/expiry', headers: H(cookie),
    payload: { name: '邦迪创可贴', expire_date: d.addDays(d.today(), 30) },
  });
  const pid = json(await app.inject({
    method: 'POST', url: '/api/health-people', headers: H(cookie), payload: { name: '张小明' },
  })).id;

  const q1 = json(await app.inject({ method: 'GET', url: '/api/search?q=卡罗拉', headers: H(cookie) }));
  assert.ok(q1.results.some((r) => r.target === `#/family/asset/${id}`), '应命中资产详情');

  const q2 = json(await app.inject({ method: 'GET', url: '/api/search?q=创可贴', headers: H(cookie) }));
  assert.ok(q2.results.some((r) => r.target === '#/family/expiry'), '应命中保质期页');

  const q3 = json(await app.inject({ method: 'GET', url: '/api/search?q=张小明', headers: H(cookie) }));
  assert.ok(q3.results.some((r) => r.target === `#/health/person/${pid}/overview`), '应命中健康成员');
});
