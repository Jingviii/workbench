'use strict';

// 番茄钟日期口径回归（2026-09-13 修）
//
// 问题：番茄钟前后端都用 new Date().toISOString().slice(0,10) 取"今天"——那是 UTC。
// 而全站其他地方（前端 util/date.js、后端 server/lib/date.js 的 today()）都是本地时间。
// 东八区（UTC+8）下的后果：
//   · 番茄钟的"今天"分界点变成本地 08:00。早上 7 点完成的专注会被算到前一天，
//     今日计数也会在错误的时刻重置。
//   · 前端更乱：日期轴用 UTC 算，而 weekdayZh() 的星期用本地算 —— 日期显示昨天、
//     标签却写"今天"，两者错位。
//
// 修法：
//   后端 → 日期统一走 lib/date.js 的 today()；历史按天分组的 SQL 加 'localtime' 修饰符
//          （ended_at 存的是 UTC ISO 串）；时间窗放宽整天数，避免最早那天被截断。
//   前端 → todayStr/dateStr 改走 util/date.js。
//
// 本文件锁三件事：
//   ① 静态棘轮：这两个文件里不许再出现用 toISOString()/slice(0,10) 取日期的写法
//      （与时钟、时区无关，永远能挂）
//   ② 契约：/api/pomodoro 返回的 todayDate 必须等于【本地】今天
//   ③ 行为：横跨本地午夜的记录必须归到【本地】那一天
//      （用本地 00:30 和本地 23:30 两条，分别覆盖 UTC 东侧和西侧时区）

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const d = require('../server/lib/date.js');
const { buildApp } = require('../server/index.js');

const ROOT = path.join(__dirname, '..');
const PWD = 'test-pass-123';
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');

const SERVER_FILE = path.join(ROOT, 'server', 'routes', 'pomodoro.js');
const CLIENT_FILE = path.join(ROOT, 'public', 'js', 'views', 'pomodoro.js');

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-pomodate-'));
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

// ---------- ① 静态棘轮 ----------

test('番茄钟日期口径：源码里不许用 toISOString()/slice(0,10) 取日期', () => {
  const hits = [];
  for (const f of [SERVER_FILE, CLIENT_FILE]) {
    fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach((ln, i) => {
      const t = ln.trim();
      // 纯注释行跳过：注释里说明"为什么不用 toISOString"属于正常说明
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
      // 取日期的两种典型写法（注意：toISOString() 存时间戳是允许的，所以必须连着 slice(0,10) 才算）
      if (/toISOString\(\)\s*\.slice\s*\(\s*0\s*,\s*10\s*\)/.test(ln) || /\bslice\s*\(\s*0\s*,\s*10\s*\)/.test(ln)) {
        hits.push(`${rel(f)}:${i + 1}: ${t}`);
      }
    });
  }
  assert.deepStrictEqual(
    hits,
    [],
    `取日期请用本地时间（后端 lib/date.js 的 today()、前端 util/date.js 的 today()）。命中：\n${hits.join('\n')}`
  );
});

test('番茄钟日期口径：前端必须从 util/date.js 取本地日期', () => {
  const src = fs.readFileSync(CLIENT_FILE, 'utf8');
  assert.match(src, /from\s+['"]\.\.\/util\/date\.js['"]/, '前端 pomodoro.js 应从 util/date.js 导入日期工具');
  assert.match(src, /function todayStr\(\)\s*\{\s*return _today\(\)/, 'todayStr() 应直接返回 util/date.js 的 today()');
});

// ---------- ② 契约：todayDate 是本地日期 ----------

test('番茄钟日期口径：/api/pomodoro 的 todayDate 等于本地今天', async () => {
  const { app, cookie } = await setup();
  try {
    const r = await app.inject({ method: 'GET', url: '/api/pomodoro', headers: H(cookie) });
    assert.strictEqual(r.statusCode, 200);
    const body = r.json();
    assert.strictEqual(body.todayDate, d.today(), '今日日期必须是本地日期（经 lib/date.js today()）');
    // 顺带说明：这条在"本地与 UTC 不同日"的时段才有区分度（东八区是本地 00:00–08:00）
  } finally { await app.close(); }
});

// ---------- ③ 行为：跨本地午夜的记录归到本地那天 ----------

test('番茄钟日期口径：横跨本地午夜的专注归到本地那一天', async () => {
  const { app, cookie } = await setup();
  try {
    const localToday = d.today();
    const now = new Date();
    // 两个时刻都不在同一位置：本地 00:30 与本地 23:30
    //   · 本地 00:30 → 对 UTC 东侧时区（如 +8）会落到 UTC 的前一天
    //   · 本地 23:30 → 对 UTC 西侧时区（如 -5）会落到 UTC 的后一天
    // 两者都断言"归到本地今天"，这样无论进程时区在 UTC 哪一侧都有区分度。
    const atEarly = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 30, 0);
    const atLate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 30, 0);

    const ins = app.db.prepare(
      `INSERT INTO pomodoro_history(mode,minutes,task_id,task_title,ended_at) VALUES('focus',25,NULL,?,?)`
    );
    ins.run('跨午夜-凌晨', atEarly.toISOString());
    ins.run('跨午夜-深夜', atLate.toISOString());

    const r = await app.inject({ method: 'GET', url: '/api/pomodoro/history?days=7', headers: H(cookie) });
    assert.strictEqual(r.statusCode, 200);
    const items = r.json().items;
    const mine = items.find((x) => x.date === localToday);
    assert.ok(
      mine && mine.count >= 2,
      `本地 ${localToday} 的两条记录（本地 00:30 / 23:30）都应归到本地当天，实际返回：${JSON.stringify(items)}`
    );
    // 反向确认：不该出现"本地今天"以外的桶里塞进这两条
    const total = items.reduce((s, x) => s + x.count, 0);
    assert.strictEqual(total, 2, `应只有 2 条历史记录，实际 ${total} 条：${JSON.stringify(items)}`);
  } finally { await app.close(); }
});
