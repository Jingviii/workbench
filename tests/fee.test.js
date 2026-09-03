'use strict';

// 收费汇总状态机测试 —— 覆盖 AC-6.1 / AC-6.2 / AC-6.3 / AC-6.4 / AC-6.15 / 坏账口径(AC-2.8~2.10, 6.16~6.18)
const test = require('node:test');
const assert = require('node:assert');
const m = require('../server/lib/money.js');
const { feeSummary, feeStatus, totalsByProject } = require('../server/lib/fee.js');

const Y = (v) => m.parseYuan(v);

test('AC-6.3 登记两笔收款 1000、2000（应收 3000）-> 已收/未收/已收状态', () => {
  const fees = [{ id: 1, fee_cents: Y(3000) }];
  const pays = [{ fee_id: 1, amount_cents: Y(1000) }, { fee_id: 1, amount_cents: Y(2000) }];
  const s = feeSummary(fees, pays);
  assert.strictEqual(s.received, Y(3000));
  assert.strictEqual(s.unpaid, 0);
  assert.strictEqual(s.status, '已收');
});

test('AC-6.4 只登记 1000 -> 已收 1000、未收 2000、状态"部分收"', () => {
  const fees = [{ id: 1, fee_cents: Y(3000) }];
  const pays = [{ fee_id: 1, amount_cents: Y(1000) }];
  const s = feeSummary(fees, pays);
  assert.strictEqual(s.received, Y(1000));
  assert.strictEqual(s.unpaid, Y(2000));
  assert.strictEqual(s.status, '部分收');
});

test('AC-6.15 登记两笔后删掉其中 2000 的一笔 -> 状态回到部分收', () => {
  const fees = [{ id: 1, fee_cents: Y(3000) }];
  const pays = [{ fee_id: 1, amount_cents: Y(1000) }]; // 2000 那笔已删
  const s = feeSummary(fees, pays);
  assert.strictEqual(s.received, Y(1000));
  assert.strictEqual(s.unpaid, Y(2000));
  assert.strictEqual(s.status, '部分收');
});

test('零收款 -> 未收；超出收款 -> 已收', () => {
  const fees = [{ id: 1, fee_cents: Y(3000) }];
  assert.strictEqual(feeSummary(fees, []).status, '未收');
  assert.strictEqual(feeSummary(fees, [{ fee_id: 1, amount_cents: Y(3500) }]).status, '已收');
});

test('状态机边界：应收为 0', () => {
  assert.strictEqual(feeStatus(0, 0), '未收');
  assert.strictEqual(feeStatus(0, 500), '已收');
});

test('多笔费用汇总', () => {
  const fees = [{ id: 1, fee_cents: Y(3000) }, { id: 2, fee_cents: Y(10000) }];
  const pays = [{ fee_id: 2, amount_cents: Y(10000) }];
  const s = feeSummary(fees, pays);
  assert.strictEqual(s.receivable, Y(13000));
  assert.strictEqual(s.received, Y(10000));
  assert.strictEqual(s.unpaid, Y(3000));
  assert.strictEqual(s.status, '部分收');
});

test('按单笔费用过滤统计', () => {
  const fees = [{ id: 1, fee_cents: Y(3000) }, { id: 2, fee_cents: Y(10000) }];
  const pays = [{ fee_id: 1, amount_cents: Y(3000) }, { fee_id: 2, amount_cents: Y(2000) }];
  const s1 = feeSummary(fees, pays, 1);
  assert.strictEqual(s1.status, '已收');
  const s2 = feeSummary(fees, pays, 2);
  assert.strictEqual(s2.status, '部分收');
});

// ---------- 坏账口径（PRD 3.1 / AC-2.8 ~ 2.10 / AC-6.16 ~ 6.18） ----------

function makeWorld() {
  // 项目1 应收10000（正常）、项目2 应收10000（正常）、项目3 应收10000（坏账）
  const fees = [
    { id: 1, project_id: 1, fee_cents: Y(10000) },
    { id: 2, project_id: 2, fee_cents: Y(10000) },
    { id: 3, project_id: 3, fee_cents: Y(10000) },
  ];
  const bad = new Map([[3, true]]);
  return { fees, bad };
}

test('AC-2.8 坏账项目的应收不计入合计应收', () => {
  const { fees, bad } = makeWorld();
  const t = totalsByProject(fees, [], bad);
  assert.strictEqual(t.receivable, Y(20000), '合计应收 = 2 万（不含坏账项目）');
  assert.strictEqual(t.unpaid, Y(20000));
});

test('AC-6.17 含坏账口径：默认不含 + 开关打开后给"其中坏账"小计', () => {
  const { fees, bad } = makeWorld();
  const off = totalsByProject(fees, [], bad);
  assert.strictEqual(off.receivable, Y(20000));
  assert.strictEqual(off.bad_receivable, undefined, '默认口径不返回坏账小计');

  const on = totalsByProject(fees, [], bad, { includeBadDebt: true });
  assert.strictEqual(on.receivable, Y(30000));
  assert.strictEqual(on.bad_receivable, Y(10000));
  assert.strictEqual(on.bad_unpaid, Y(10000));
});

test('AC-6.16 / AC-6.18 坏账项目自身金额不受影响，取消标记后统计恢复', () => {
  const { fees, bad } = makeWorld();
  // 项目自身
  const own = feeSummary(fees, [], 3);
  assert.strictEqual(own.receivable, Y(10000), '坏账项目自身应收不变');

  // 取消坏账（Map 中移除）后重新合计
  const bad2 = new Map();
  const t = totalsByProject(fees, [], bad2);
  assert.strictEqual(t.receivable, Y(30000), '取消后全部计入');
});

test('坏账项目的已收同样被剔除（口径自洽：合计应收 − 已收 = 未收）', () => {
  const fees = [
    { id: 1, project_id: 1, fee_cents: Y(10000) },
    { id: 2, project_id: 2, fee_cents: Y(10000) }, // 坏账，已收 4000
  ];
  const pays = [{ fee_id: 2, amount_cents: Y(4000) }];
  const bad = new Map([[2, true]]);

  const t = totalsByProject(fees, pays, bad);
  assert.strictEqual(t.receivable, Y(10000));
  assert.strictEqual(t.received, 0, '坏账项目的已收不进默认口径');
  assert.strictEqual(t.unpaid, Y(10000));
  assert.strictEqual(t.receivable - t.received, t.unpaid, '等式恒成立');
});

test('软删除项目不计入任何合计', () => {
  const fees = [
    { id: 1, project_id: 1, fee_cents: Y(10000) },
    { id: 2, project_id: 2, fee_cents: Y(10000) },
  ];
  const bad = new Map([[2, true], [1, false]]); // 项目2 已软删除时调用方不应传入其费用
  // 这里验证：调用方过滤掉已删除项目的费用后，合计正确
  const activeFees = fees.filter(f => f.project_id !== 2);
  const t = totalsByProject(activeFees, [], bad);
  assert.strictEqual(t.receivable, Y(10000));
});
