'use strict';

// Markdown 渲染器与勾选任务测试（备忘功能）

const test = require('node:test');
const assert = require('node:assert');
const { markdownToHtml, toggleTask } = require('../public/js/util/markdown.js');

test('Markdown：任务清单渲染为勾选框', () => {
  const html = markdownToHtml('- [ ] 收施工图\n- [x] 出报告\n');
  assert.ok(html.includes('task-list'), '任务清单容器');
  assert.ok(html.includes('data-task="0"'), '第一个任务序号 0');
  assert.ok(html.includes('data-task="1"'), '第二个任务序号 1');
  assert.ok(html.includes('checked'), '已完成项带 checked');
  assert.ok(html.includes('class="done"'), '已完成文字有删除线类');
});

test('Markdown：toggleTask 翻转指定任务且不影响其他', () => {
  const src = '- [ ] A\n- [ ] B\n- [x] C\n';
  assert.strictEqual(toggleTask(src, 0), '- [x] A\n- [ ] B\n- [x] C\n', '翻转第 0 个');
  assert.strictEqual(toggleTask(src, 2), '- [ ] A\n- [ ] B\n- [ ] C\n', '翻转第 2 个');
  assert.strictEqual(toggleTask(src, 1), '- [ ] A\n- [x] B\n- [x] C\n', '翻转第 1 个');
  assert.strictEqual(toggleTask('没有任务', 0), '没有任务', '无任务时原样返回');
  assert.strictEqual(toggleTask(null, 0), '', '空值安全');
});

test('Markdown：基础语法', () => {
  const html = markdownToHtml('# 标题\n**粗**与*斜*\n`code`\n> 引用\n---\n1. 第一\n2. 第二');
  assert.ok(html.includes('<h3>标题</h3>'), '一级标题');
  assert.ok(html.includes('<strong>粗</strong>'), '粗体');
  assert.ok(html.includes('<em>斜</em>'), '斜体');
  assert.ok(html.includes('<code>code</code>'), '行内代码');
  assert.ok(html.includes('<blockquote>'), '引用');
  assert.ok(html.includes('<hr>'), '分隔线');
  assert.ok(html.includes('<ol>'), '有序列表');
});

test('Markdown：防注入（先转义再生成标签）', () => {
  const html = markdownToHtml('<script>alert(1)</script>\n[x](javascript:alert(1))');
  assert.ok(!html.includes('<script>'), '脚本标签被转义');
  assert.ok(!html.includes('javascript:'), 'javascript 链接被拦截');
});
