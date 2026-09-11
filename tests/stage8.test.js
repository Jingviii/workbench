'use strict';

// 阶段8 测试：超级日历·生活事件（生日/纪念日/考试倒数）
// 覆盖：CRUD + 每年重复自动计算下一次 + 首页 upcoming 聚合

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-stage8-'));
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

test('CRUD：新增 / 列表 / 编辑 / 删除', async () => {
  const { app, cookie } = await setup();

  // 新增
  let r = await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '妈妈生日', event_date: '1990-10-15', category: '生日', repeat_mode: 'yearly', note: '重要' },
  });
  assert.strictEqual(r.statusCode, 200);
  const id = r.json().id;
  assert.ok(id > 0);

  // 校验失败：标题空
  r = await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '', event_date: '2026-01-01' },
  });
  assert.strictEqual(r.statusCode, 400);

  // 校验失败：非法日期
  r = await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '测试', event_date: '2026-13-40' },
  });
  assert.strictEqual(r.statusCode, 400);

  // 列表
  r = await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) });
  const items = r.json().items;
  assert.ok(items.length >= 1);
  const ev = items.find((x) => x.id === id);
  assert.ok(ev, '列表中应包含刚新增的事件');
  assert.strictEqual(ev.title, '妈妈生日');
  assert.strictEqual(ev.repeat_mode, 'yearly');
  assert.ok(ev.next_date, '应有下次到来日期');
  assert.ok(ev.days_left !== null, '应有倒数天数');

  // 编辑
  r = await app.inject({
    method: 'PATCH', url: `/api/life-events/${id}`, headers: H(cookie),
    payload: { title: '妈妈的大寿', note: '70岁' },
  });
  assert.strictEqual(r.statusCode, 200);
  r = await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) });
  const updated = r.json().items.find((x) => x.id === id);
  assert.strictEqual(updated.title, '妈妈的大寿');
  assert.strictEqual(updated.note, '70岁');

  // 删除（软删除）
  r = await app.inject({ method: 'DELETE', url: `/api/life-events/${id}`, headers: H(cookie) });
  assert.strictEqual(r.statusCode, 200);
  r = await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) });
  assert.ok(!r.json().items.find((x) => x.id === id), '删除后不应出现在列表');

  await app.close();
});

test('每年重复事件：自动计算下一次到来日', async () => {
  const { app, cookie } = await setup();
  const today = dt.today();

  // 用未来的日期创建一个每年重复事件
  const futureDate = dt.addDays(today, 10);
  const r = await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '结婚纪念日', event_date: futureDate, category: '纪念日', repeat_mode: 'yearly' },
  });
  const id = r.json().id;

  const list = await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) });
  const ev = list.json().items.find((x) => x.id === id);
  // 今年还没到，下次就是今年的周年日
  assert.strictEqual(ev.next_date, futureDate);
  assert.strictEqual(ev.days_left, 10);

  // 用过去的日期创建一个每年重复事件
  const pastDate = '2020-01-01';
  const r2 = await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '老朋友生日', event_date: pastDate, category: '生日', repeat_mode: 'yearly' },
  });
  const id2 = r2.json().id;
  const list2 = await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) });
  const ev2 = list2.json().items.find((x) => x.id === id2);
  // 今年 1月1日已过（假设今天 > 1月1日），下次应是明年 1月1日
  assert.ok(ev2.days_left > 0, '已过周年应计算到明年');
  assert.ok(ev2.next_date.startsWith(`${new Date().getFullYear() + 1}-01-01`), '明年 1月1日');

  await app.close();
});

test('不重复事件：直接用 event_date 计算倒数', async () => {
  const { app, cookie } = await setup();
  const today = dt.today();
  const futureDate = dt.addDays(today, 15);

  const r = await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '一建考试', event_date: futureDate, category: '考试', repeat_mode: 'none' },
  });
  const id = r.json().id;

  const list = await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) });
  const ev = list.json().items.find((x) => x.id === id);
  assert.strictEqual(ev.next_date, futureDate);
  assert.strictEqual(ev.days_left, 15);

  await app.close();
});

test('首页 summary 包含即将到来的生活事件', async () => {
  const { app, cookie } = await setup();
  const today = dt.today();

  // 创建一个 5 天后的事件（在 30 天窗口内）
  await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '老婆生日', event_date: dt.addDays(today, 5), category: '生日', repeat_mode: 'yearly' },
  });
  // 创建一个 50 天后的事件（超出 30 天窗口，不应出现）
  await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '远期考试', event_date: dt.addDays(today, 50), category: '考试', repeat_mode: 'none' },
  });

  const r = await app.inject({ method: 'GET', url: '/api/home/summary', headers: H(cookie) });
  const h = r.json();
  assert.ok(Array.isArray(h.lifeUpcoming), '首页应返回 lifeUpcoming 数组');
  assert.ok(h.lifeUpcoming.find((x) => x.title === '老婆生日'), '应包含 5 天后的生日');
  assert.ok(!h.lifeUpcoming.find((x) => x.title === '远期考试'), '不应包含 50 天后的考试');

  await app.close();
});

test('即将到来接口：按天数和数量过滤', async () => {
  const { app, cookie } = await setup();
  const today = dt.today();

  // 创建 3 个事件：1天后、3天后、10天后
  for (const [title, days] of [['事件A', 1], ['事件B', 3], ['事件C', 10]]) {
    await app.inject({
      method: 'POST', url: '/api/life-events', headers: H(cookie),
      payload: { title, event_date: dt.addDays(today, days), category: '其他', repeat_mode: 'none' },
    });
  }

  // 默认 30 天窗口、最多 5 条
  let r = await app.inject({ method: 'GET', url: '/api/life-events/upcoming', headers: H(cookie) });
  let items = r.json().items;
  assert.strictEqual(items.length, 3);
  assert.strictEqual(items[0].title, '事件A', '按天数升序');

  // 限定 5 天窗口
  r = await app.inject({ method: 'GET', url: '/api/life-events/upcoming?days=5', headers: H(cookie) });
  items = r.json().items;
  assert.strictEqual(items.length, 2, '5 天窗口应只含 A 和 B');

  // 限定 1 条
  r = await app.inject({ method: 'GET', url: '/api/life-events/upcoming?limit=1', headers: H(cookie) });
  items = r.json().items;
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].title, '事件A');

  await app.close();
});

test('生活事件与工程数据完全独立', async () => {
  const { app, cookie } = await setup();

  // 创建一个生活事件
  await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '妈妈生日', event_date: '1990-10-15', category: '生日', repeat_mode: 'yearly' },
  });

  // 创建一个项目
  const projR = await app.inject({
    method: 'POST', url: '/api/projects', headers: H(cookie),
    payload: { name: '测试项目' },
  });

  // 项目台账不受生活事件影响
  const projects = await app.inject({ method: 'GET', url: '/api/projects', headers: H(cookie) });
  assert.ok(!JSON.stringify(projects.json()).includes('妈妈生日'), '项目接口不应含生活事件');

  // 生活事件不含项目数据
  const life = await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) });
  assert.ok(!JSON.stringify(life.json()).includes('测试项目'), '生活事件接口不应含项目数据');

  await app.close();
});

test('分类：预置 4 类 + 自定义新增/删除 + 自动登记', async () => {
  const { app, cookie } = await setup();

  // 预置分类
  let r = await app.inject({ method: 'GET', url: '/api/life-categories', headers: H(cookie) });
  let cats = r.json().items;
  assert.strictEqual(cats.length, 4, '应预置 4 个分类');

  // 自定义新增分类
  r = await app.inject({
    method: 'POST', url: '/api/life-categories', headers: H(cookie),
    payload: { name: '宝宝成长' },
  });
  assert.strictEqual(r.statusCode, 200);
  const newCat = r.json();
  assert.strictEqual(newCat.name, '宝宝成长');
  assert.ok(['red', 'orange', 'green', 'purple', 'blue', 'gray'].includes(newCat.color), '新分类应有配色');

  // 重复添加 → 409
  r = await app.inject({
    method: 'POST', url: '/api/life-categories', headers: H(cookie),
    payload: { name: '宝宝成长' },
  });
  assert.strictEqual(r.statusCode, 409);

  // 使用自定义分类建事件 → 列表应返回该分类的 color
  const today = dt.today();
  await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '宝宝生日礼物', event_date: dt.addDays(today, 8), category: '宝宝成长', repeat_mode: 'none' },
  });
  const list = await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) });
  const ev = list.json().items.find((x) => x.category === '宝宝成长');
  assert.ok(ev, '应找到自定义分类的事件');
  assert.strictEqual(ev.color, newCat.color, '事件应继承分类颜色');

  // 事件列表返回动态 categories（含自定义）
  assert.ok(list.json().categories.some((c) => c.name === '宝宝成长'), 'categories 应含自定义分类');

  // 删除分类（不清已引用事件）
  r = await app.inject({ method: 'DELETE', url: `/api/life-categories/${newCat.id}`, headers: H(cookie) });
  assert.strictEqual(r.statusCode, 200);
  cats = (await app.inject({ method: 'GET', url: '/api/life-categories', headers: H(cookie) })).json().items;
  assert.ok(!cats.some((c) => c.id === newCat.id), '删除后不再出现在分类列表');
  const after = (await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) })).json().items;
  assert.ok(after.find((x) => x.category === '宝宝成长'), '删除分类不清除已引用事件');

  await app.close();
});

test('分类校验：自定义分类不自动登记（一次性使用）', async () => {
  const { app, cookie } = await setup();

  // 直接建事件用一个全新分类 → 不应自动登记到字典
  const today = dt.today();
  const r = await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '项目开标', event_date: dt.addDays(today, 3), category: '开标日', repeat_mode: 'none' },
  });
  console.log('DEBUG create:', r.statusCode, JSON.stringify(r.json()));

  const cats = (await app.inject({ method: 'GET', url: '/api/life-categories', headers: H(cookie) })).json().items;
  assert.ok(!cats.some((c) => c.name === '开标日'), '自定义分类不应自动登记到字典');

  // 空分类 → 400
  const bad = await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '测试', event_date: dt.addDays(today, 1), category: '   ' },
  });
  assert.strictEqual(bad.statusCode, 400);

  await app.close();
});

test('多重复模式：每日/工作日/周末/每周/每月计算下一次', async () => {
  const { app, cookie } = await setup();
  const today = dt.today();
  const tdow = new Date().getUTCDay(); // 0=周日

  const mk = async (mode, date) => {
    const r = await app.inject({
      method: 'POST', url: '/api/life-events', headers: H(cookie),
      payload: { title: mode, event_date: date, category: '其他', repeat_mode: mode },
    });
    return r.json().id;
  };

  // 每日：永远剩 0 天，下一次就是今天
  const did = await mk('daily', dt.addDays(today, -3));
  let list = (await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) })).json().items;
  let d = list.find((x) => x.id === did);
  assert.strictEqual(d.days_left, 0, '每日事件下一次就是今天');

  // 工作日：若今天周末，下一次应指向周一（或之后最近工作日）
  const wid = await mk('weekday', today);
  list = (await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) })).json().items;
  const w = list.find((x) => x.id === wid);
  const wdow = new Date(w.next_date + 'T00:00:00Z').getUTCDay();
  assert.ok(wdow >= 1 && wdow <= 5, '工作日下一次应在周一~周五');

  // 周末：下一次应在周六或周日
  const eid = await mk('weekend', today);
  list = (await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) })).json().items;
  const e = list.find((x) => x.id === eid);
  const edow = new Date(e.next_date + 'T00:00:00Z').getUTCDay();
  assert.ok(edow === 0 || edow === 6, '周末下一次应在周六或周日');

  // 每周：从 event_date 起 7 天一步
  const base7 = dt.addDays(today, -5); // 5 天前
  const wkId = await mk('weekly', base7);
  list = (await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) })).json().items;
  const wk = list.find((x) => x.id === wkId);
  const wkDiff = dt.diffDays(base7, wk.next_date);
  assert.strictEqual(wkDiff % 7, 0, '每周：与基准日相差应为 7 的倍数');
  assert.ok(wk.days_left >= 0 && wk.days_left < 7, '每周：剩余天数应在 0~6');

  // 每月：从 event_date 起 30 天一步
  const base30 = dt.addDays(today, -25);
  const moId = await mk('monthly', base30);
  list = (await app.inject({ method: 'GET', url: '/api/life-events', headers: H(cookie) })).json().items;
  const mo = list.find((x) => x.id === moId);
  const moDiff = dt.diffDays(base30, mo.next_date);
  assert.strictEqual(moDiff % 30, 0, '每月：与基准日相差应为 30 的倍数');
  assert.ok(mo.days_left >= 0 && mo.days_left < 30, '每月：剩余天数应在 0~29');

  // 非法重复类型 → 400
  const bad = await app.inject({
    method: 'POST', url: '/api/life-events', headers: H(cookie),
    payload: { title: '非法', event_date: today, category: '其他', repeat_mode: 'every-3-hours' },
  });
  assert.strictEqual(bad.statusCode, 400);

  await app.close();
});
