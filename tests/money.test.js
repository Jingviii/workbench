'use strict';

// 金额工具测试 —— 覆盖 AC-6.13 金额精度 / 千分位 / 万元显示 / 三种计费公式
const test = require('node:test');
const assert = require('node:assert');
const m = require('../server/lib/money.js');

test('浮点精度：0.1 + 0.2 类输入不得产生误差', () => {
  assert.strictEqual(m.parseYuan(0.1) + m.parseYuan(0.2), 30);           // 整数运算
  assert.strictEqual(m.parseYuan('0.1') + m.parseYuan('0.2'), 30);
  assert.strictEqual(m.parseYuan(0.3), 30);
  assert.strictEqual(m.fmtYuan(m.parseYuan('0.3')), '0.30');
});

test('千分位与货币符号解析', () => {
  assert.strictEqual(m.parseYuan('1,200.50'), 120050);
  assert.strictEqual(m.parseYuan('1 200.50'), 120050);
  assert.strictEqual(m.parseYuan('¥1,200.50'), 120050);
  assert.strictEqual(m.parseYuan('1,200,000'), 120000000);
});

test('大额录入：千万级不出错', () => {
  assert.strictEqual(m.parseYuan('12,000,000.00'), 1200000000);
  assert.strictEqual(m.fmtYuan(1200000000), '12,000,000.00');
});

test('格式化输出', () => {
  assert.strictEqual(m.fmtYuan(120050), '1,200.50');
  assert.strictEqual(m.fmtYuan(0), '0.00');
  assert.strictEqual(m.fmtYuan(5), '0.05');
  assert.strictEqual(m.fmtYuan(null), '');
  // 万元显示（数字卡，PRD 3 区块 4）
  assert.strictEqual(m.fmtWan(120000000), '120.00');
  assert.strictEqual(m.fmtWan(30000), '0.03');
  // 纯数字导出
  assert.strictEqual(m.yuanPlain(120050), '1200.50');
});

test('空值与非法输入', () => {
  assert.strictEqual(m.parseYuan(''), null);
  assert.strictEqual(m.parseYuan(null), null);
  assert.strictEqual(m.parseYuan(undefined), null);
  assert.throws(() => m.parseYuan('abc'), /金额格式不正确/);
  assert.throws(() => m.parseYuan('12a'), /金额格式不正确/);
  assert.throws(() => m.parseYuan(-1), /不能为负/);
  assert.throws(() => m.parseYuan('-5'), /不能为负/);
  assert.throws(() => m.parseYuan(NaN), /金额格式不正确/);
});

test('三种计费方式（AC-6.1 / AC-6.2）', () => {
  // 基数费率：基数 1000000 元，费率 0.3% -> 3000 元
  assert.strictEqual(m.calcFeeCents({
    calc_mode: 'base_rate',
    base_cents: m.parseYuan(1000000),
    rate: 0.3,
  }), m.parseYuan(3000));

  // 核减提成：核减额 200000 元，提成 5% -> 10000 元
  assert.strictEqual(m.calcFeeCents({
    calc_mode: 'cut_rate',
    submit_cents: m.parseYuan(1200000),
    audit_cents: m.parseYuan(1000000),
    rate: 5,
  }), m.parseYuan(10000));

  // 固定金额
  assert.strictEqual(m.calcFeeCents({ calc_mode: 'fixed', explicit_cents: 88800 }), 88800);
});

test('费率舍入：结果一律四舍五入到分', () => {
  // 100000.13 元 × 0.3% = 300.00039 元 -> 300.00 元（30000 分）
  assert.strictEqual(
    m.calcFeeCents({ calc_mode: 'base_rate', base_cents: 10000013, rate: 0.3 }),
    30000
  );
  // 核减额 1 分 × 100% = 1 分（边界：不产生半分）
  assert.strictEqual(
    m.calcFeeCents({ calc_mode: 'cut_rate', submit_cents: 100, audit_cents: 99, rate: 100 }),
    1
  );
});

test('计费缺参报错', () => {
  assert.throws(() => m.calcFeeCents({ calc_mode: 'base_rate', rate: 1 }), /计费基数/);
  assert.throws(() => m.calcFeeCents({ calc_mode: 'cut_rate', rate: 1 }), /送审与审定/);
  assert.throws(() => m.calcFeeCents({ calc_mode: 'fixed' }), /固定金额/);
  assert.throws(() => m.calcFeeCents({ calc_mode: 'weird' }), /未知计费方式/);
  assert.throws(() => m.calcFeeCents({ calc_mode: 'base_rate', base_cents: 100, rate: -1 }), /费率/);
});

test('核减额 / 核减率（AC-4.2：核减率 16.67%）', () => {
  const { cut_cents, cut_rate } = m.calcCut(m.parseYuan(1200000), m.parseYuan(1000000));
  assert.strictEqual(cut_cents, m.parseYuan(200000));
  assert.strictEqual(cut_rate, 16.67);
});

test('核减率边界：送审为 0 / 字段缺失', () => {
  assert.strictEqual(m.calcCut(0, 0).cut_rate, null);
  assert.strictEqual(m.calcCut(null, 100).cut_cents, null);
  assert.strictEqual(m.calcCut(m.parseYuan(1000), m.parseYuan(1000)).cut_rate, 0);
});

test('单方造价（AC-4.2：200 元/m²）', () => {
  // 审定 1000000 元 / 5000 m² = 200 元/m²
  assert.strictEqual(m.unitPricePerM2(m.parseYuan(1000000), 5000), 200);
  assert.strictEqual(m.unitPricePerM2(m.parseYuan(1000000), 0), null);
  assert.strictEqual(m.unitPricePerM2(null, 5000), null);
  // 小数：1050000 / 3000 = 350
  assert.strictEqual(m.unitPricePerM2(m.parseYuan(1050000), 3000), 350);
});

test('求和：忽略 null（AC-6.3 应收合计）', () => {
  assert.strictEqual(m.sumCents([100, 200, null, 300]), 600);
  assert.strictEqual(m.sumCents([]), 0);
});
