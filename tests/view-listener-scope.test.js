'use strict';

// 回归：多个页面都把委托监听绑在跨页面复用的 #view 上，监听必须限定在自己的页面/根节点内，
// 否则离开页面后仍会拦事件（典型：访问过费用台账后，项目台账点状态被费用页监听打开项目详情）。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('费用台账 #view 委托点击限定在费用页与 .fees-view 内', () => {
  const s = read('public/js/views/fees.js');
  const block = s.slice(s.indexOf("viewEl.addEventListener('click'"), s.indexOf("viewEl.addEventListener('click'") + 900);
  assert.match(block, /state\.route\.name !== 'fees'/, '需判断当前路由是费用页');
  assert.match(block, /closest\('\.fees-view'\)/, '需判断点击在费用页根节点内');
});

test('项目台账 #view 委托点击限定在项目页与 .wk-view 内', () => {
  const s = read('public/js/views/projects.js');
  const i = s.indexOf("viewEl.addEventListener('click'");
  const block = s.slice(i, i + 1100);
  assert.match(block, /state\.route\.name !== 'projects'/, '需判断当前路由是项目页');
  assert.match(block, /closest\('\.wk-view'\)/, '需判断点击在台账根节点内');
  assert.ok(block.indexOf("closest('td.col-status')") > 0, '仍保留状态列排除逻辑');
});

test('家居 #view 委托点击/change 限定在家居路由', () => {
  const s = read('public/js/views/family.js');
  assert.match(s.slice(s.indexOf('async function onClick'), s.indexOf('async function onClick') + 240), /state\.route\.name !== 'family'/);
  assert.match(s.slice(s.indexOf('async function onChange'), s.indexOf('async function onChange') + 240), /state\.route\.name !== 'family'/);
});

test('计划页 #view 委托点击限定在 .sch-view 内', () => {
  const s = read('public/js/views/plan.js');
  const i = s.indexOf("viewEl.addEventListener('click'");
  const block = s.slice(i, i + 320);
  assert.match(block, /closest\('\.sch-view'\)/);
});
