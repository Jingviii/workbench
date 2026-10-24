'use strict';

// 农历支持（v33）：农历换算 / 成员农历生日 / 超级日历农历事件 / 生日提醒

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const { buildApp } = require('../server/index.js');
const d = require('../server/lib/date.js');
const lunar = require('../server/lib/lunar.js');

const PWD = 'test-pass-123';

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-lunar-'));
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
const p2 = (n) => String(n).padStart(2, '0');

// ---------- 换算工具 ----------
test('农历换算：正月初一、互转一致、跨年取下一个', () => {
  assert.strictEqual(lunar.lunar2solar(2026, 1, 1), '2026-02-17', '2026 年正月初一');
  const back = lunar.solar2lunar(2026, 2, 17);
  assert.strictEqual(back.month, 1);
  assert.strictEqual(back.day, 1);
  // 同一个农历日期往返一致
  for (const [y, m, day] of [[1990, 3, 5], [2025, 8, 15], [2026, 12, 5]]) {
    const s = lunar.lunar2solar(y, m, day);
    assert.ok(s, `${y}-${m}-${day} 应可换算`);
    const l = lunar.solar2lunar(Number(s.slice(0, 4)), Number(s.slice(5, 7)), Number(s.slice(8, 10)));
    assert.strictEqual(l.month, m);
    assert.strictEqual(l.day, day);
  }
  // 腊月初五在 2026-10-24 之后的下一次是农历 2026 年腊月初五（公历 2027-01-12）
  assert.strictEqual(lunar.nextLunarDate(12, 5, '2026-10-24'), lunar.lunar2solar(2026, 12, 5));
  assert.ok(lunar.nextLunarDate(12, 5, '2026-10-24') >= '2026-10-24', '下一次不早于今天');
});

// ---------- 成员农历生日 ----------
test('成员农历生日：二月三十可保存并回读类型', async () => {
  const { app, cookie } = await setup();
  const r = await app.inject({
    method: 'POST', url: '/api/health-people', headers: H(cookie),
    payload: { name: '奶奶', relation: '长辈', birthday_type: 'lunar', birthday: '1940-02-30' },
  });
  assert.strictEqual(r.statusCode, 200, r.body);

  const list = json(await app.inject({ method: 'GET', url: '/api/health-people', headers: H(cookie) }));
  const p = list.people.find((x) => x.name === '奶奶');
  assert.ok(p, '成员已创建');
  assert.strictEqual(p.birthday_type, 'lunar');
  assert.strictEqual(p.birthday, '1940-02-30', '农历二月三十原样保留');
  await app.close();
});

test('生活事件接口返回成员生日（含农历换算所需的月日）', async () => {
  const { app, cookie } = await setup();
  await app.inject({
    method: 'POST', url: '/api/health-people', headers: H(cookie),
    payload: { name: '爸爸', birthday_type: 'lunar', birthday: '1968-08-15' },
  });
  const r = json(await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) }));
  const b = (r.birthdays || []).find((x) => x.name === '爸爸');
  assert.ok(b, '生日列表包含该成员');
  assert.strictEqual(b.type, 'lunar');
  assert.strictEqual(b.month, 8);
  assert.strictEqual(b.day, 15);
  await app.close();
});

// ---------- 日历农历事件 ----------
test('农历每年事件：next_date 按农历月日换算', async () => {
  const { app, cookie } = await setup();
  const today = d.today();
  const created = await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: {
      title: '爷爷生日', category: '生日', repeat_mode: 'yearly_lunar',
      lunar_month: 12, lunar_day: 5, event_date: lunar.lunar2solar(2026, 12, 5), note: '',
    },
  });
  assert.strictEqual(created.statusCode, 200, created.body);

  const r = json(await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) }));
  const ev = r.items.find((x) => x.title === '爷爷生日');
  const expected = lunar.nextLunarDate(12, 5, today);
  assert.strictEqual(ev.next_date, expected, '下次日期按农历算');
  assert.strictEqual(ev.days_left, d.diffDays(today, expected));

  // 非农历模式不应写入农历字段
  const plain = await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '普通倒计时', category: '其他', repeat_mode: 'none', event_date: d.addDays(today, 5) },
  });
  assert.strictEqual(plain.statusCode, 200, plain.body);
  const row = app.db.prepare(`SELECT lunar_month, lunar_day FROM life_events WHERE title='普通倒计时'`).get();
  assert.strictEqual(row.lunar_month, null);
  assert.strictEqual(row.lunar_day, null);

  // 农历月日非法被拦截
  const bad = await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '错误农历', category: '生日', repeat_mode: 'yearly_lunar', lunar_month: 13, lunar_day: 1, event_date: today },
  });
  assert.strictEqual(bad.statusCode, 400, '农历月份 13 被拦截');
  await app.close();
});

// ---------- 生日提醒 ----------
test('生日提醒：提前 3 天出现在顶部提醒里', async () => {
  const { app, cookie } = await setup();
  const today = d.today();
  const target = d.addDays(today, 3);
  const mm = Number(target.slice(5, 7));
  const dd = Number(target.slice(8, 10));

  await app.inject({
    method: 'POST', url: '/api/health-people', headers: H(cookie),
    payload: { name: '小宝', birthday_type: 'solar', birthday: `2015-${p2(mm)}-${p2(dd)}` },
  });

  const r = json(await app.inject({ method: 'GET', url: '/api/notifications/upcoming', headers: H(cookie) }));
  const b = r.items.find((x) => x.kind === 'birthday' && x.title.includes('小宝'));
  assert.ok(b, '3 天后的生日应出现在提醒里');
  assert.strictEqual(b.days, 3);
  assert.strictEqual(b.date, target);
  await app.close();
});

test('生日提醒：农历生日按换算后的公历日期提醒', async () => {
  const { app, cookie } = await setup();
  const today = d.today();
  const target = d.addDays(today, 3);
  const l = lunar.solar2lunar(Number(target.slice(0, 4)), Number(target.slice(5, 7)), Number(target.slice(8, 10)));
  if (!l || l.leap) { await app.close(); return; } // 闰月暂不参与生日提醒
  await app.inject({
    method: 'POST', url: '/api/health-people', headers: H(cookie),
    payload: { name: '外婆', birthday_type: 'lunar', birthday: `1950-${p2(l.month)}-${p2(l.day)}` },
  });
  const r = json(await app.inject({ method: 'GET', url: '/api/notifications/upcoming', headers: H(cookie) }));
  const b = r.items.find((x) => x.kind === 'birthday' && x.title.includes('外婆'));
  assert.ok(b, '农历生日按换算后的公历日提醒');
  assert.strictEqual(b.date, lunar.nextLunarDate(l.month, l.day, today));
  await app.close();
});
