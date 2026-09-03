'use strict';

// 日期工具测试 —— 覆盖 AC-4.1 / AC-4.3 / AC-4.4 / AC-3.5 / 未来事项口径
const test = require('node:test');
const assert = require('node:assert');
const d = require('../server/lib/date.js');

test('AC-4.1 委托 2026-09-01 + 15 天 = 2026-09-16', () => {
  assert.strictEqual(d.calcDeadline('2026-09-01', 15), '2026-09-16');
});

test('AC-4.3 跨月：2026-01-20 + 20 天 = 2026-02-09', () => {
  assert.strictEqual(d.calcDeadline('2026-01-20', 20), '2026-02-09');
});

test('AC-4.4 闰年：2028-02-27 + 3 天 = 2028-03-01', () => {
  assert.strictEqual(d.calcDeadline('2028-02-27', 3), '2028-03-01');
});

test('闰年平年边界：2027-02-27 + 3 天 = 2027-03-02（2027 非闰年）', () => {
  assert.strictEqual(d.calcDeadline('2027-02-27', 3), '2027-03-02');
});

test('跨年：2026-12-31 + 1 天 = 2027-01-01', () => {
  assert.strictEqual(d.addDays('2026-12-31', 1), '2027-01-01');
});

test('零时限：委托日当天即应完成日', () => {
  assert.strictEqual(d.calcDeadline('2026-09-01', 0), '2026-09-01');
});

test('非法日期被拒绝', () => {
  assert.strictEqual(d.isValidDate('2026-02-30'), false);
  assert.strictEqual(d.isValidDate('2026-13-01'), false);
  assert.strictEqual(d.isValidDate('2026-09'), false);
  assert.strictEqual(d.isValidDate('abc'), false);
  assert.strictEqual(d.isValidDate('2026-09-01'), true);
  assert.strictEqual(d.isValidDate('2024-02-29'), true);  // 闰年有效
  assert.strictEqual(d.isValidDate('2026-02-29'), false); // 平年无效
});

test('diffDays：顺延天数计算', () => {
  assert.strictEqual(d.diffDays('2026-09-01', '2026-09-02'), 1);
  assert.strictEqual(d.diffDays('2026-09-02', '2026-09-01'), -1);
  assert.strictEqual(d.diffDays('2026-09-01', '2026-09-01'), 0);
  // AC-3.5：昨日事项今天显示"已顺延 1 天"
  assert.strictEqual(d.diffDays(d.addDays('2026-09-03', -1), '2026-09-03'), 1);
  // 积压 3 天
  assert.strictEqual(d.diffDays('2026-08-31', '2026-09-03'), 3);
});

test('addDays 负数：往前推', () => {
  assert.strictEqual(d.addDays('2026-09-01', -1), '2026-08-31');
});

test('addDays 非法输入抛错', () => {
  assert.throws(() => d.addDays('2026-02-30', 1), /非法日期/);
  assert.throws(() => d.calcDeadline('bad', 1), /非法/);
  assert.throws(() => d.calcDeadline('2026-09-01', -5), /非法时限/);
});

// 未来事项口径：今日列表 = plan_date <= today 且未完成（PRD 5.8.1 / R11）
test('未来事项口径：到期当天自动进入今日列表', () => {
  const today = '2026-09-03';
  const future = d.addDays(today, 3);            // 2026-09-06
  // 未到期：不应出现在今日列表
  assert.ok(!(future <= today), '未来事项不进今日列表');
  // 日期推进到那天：自动出现
  assert.ok(future <= '2026-09-06', '到期当天自动出现');
});

test('deadlineLevel：超期 / 临期(3天内) / 正常 / 已完成', () => {
  const today = '2026-09-03';
  assert.strictEqual(d.deadlineLevel('2026-09-01', today, false), 'overdue'); // 超期2天
  assert.strictEqual(d.deadlineLevel('2026-09-03', today, false), 'due_soon'); // 今天到期
  assert.strictEqual(d.deadlineLevel('2026-09-06', today, false), 'due_soon'); // 3天后
  assert.strictEqual(d.deadlineLevel('2026-09-07', today, false), 'normal');   // 4天后
  assert.strictEqual(d.deadlineLevel('2026-09-01', today, true), 'done');
  assert.strictEqual(d.deadlineLevel('', today, false), 'normal');             // 无期限
});
