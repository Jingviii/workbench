'use strict';

// 弹窗规范防回归（第 1 批「弹窗体系统一」的守门测试）
//
// 改造前全站有四套弹窗写法并存：
//   1) 浏览器原生 alert / confirm / prompt
//   2) 番茄钟自建 .pomo-modal-overlay
//   3) 超级日历自建 .modal-mask 内联拼接
//   4) 健身 / 休闲 view 里手搓的 .modal-mask + .card
// 现在统一走 public/js/components/modal.js 的三个出口：
//   openModal（自由表单）/ confirmDialog（二次确认）/ promptDialog（单输入框）
//
// 本文件用静态扫描卡住底线，防止以后加功能时又冒出第五种写法。
// 注意：只做源码文本扫描，不执行任何前端代码。

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const JS_ROOT = path.join(__dirname, '..', 'public', 'js');
const MODAL_COMPONENT = path.join(JS_ROOT, 'components', 'modal.js');

/** 递归列出 public/js 下所有 .js 文件 */
function listJsFiles(dir = JS_ROOT) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...listJsFiles(p));
    else if (ent.name.endsWith('.js')) out.push(p);
  }
  return out;
}

/** 相对 public/js 的短路径，报错信息更好读 */
const rel = (p) => path.relative(JS_ROOT, p).replace(/\\/g, '/');

/**
 * 逐行扫描，返回命中的 `文件:行号: 内容`。
 * 纯注释行（// 或块注释 * 开头）跳过——注释里写 "别用 confirm()" 不算违规。
 */
function scanLines(files, re) {
  const hits = [];
  for (const f of files) {
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    lines.forEach((ln, i) => {
      const t = ln.trim();
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
      if (re.test(ln)) hits.push(`${rel(f)}:${i + 1}: ${t}`);
    });
  }
  return hits;
}

test('弹窗规范：不再调用浏览器原生 alert / confirm / prompt', () => {
  // 前置字符不能是字母/数字/_/$，所以 confirmDialog( 与 promptDialog( 不会误判
  const re = /(^|[^A-Za-z0-9_$])(alert|confirm|prompt)\s*\(/;
  const hits = scanLines(listJsFiles(), re);
  assert.deepStrictEqual(hits, [], `原生弹窗已禁用，请改用 components/modal.js。命中：\n${hits.join('\n')}`);
});

test('弹窗规范：遮罩只能由 components/modal.js 生成', () => {
  // 覆盖两种回潮：自己拼 .modal-mask，或自己写全屏遮罩样式；
  // 也顺带挡住「手动 querySelectorAll('.modal-mask') 批量删节点」的写法
  const others = listJsFiles().filter((f) => f !== MODAL_COMPONENT);
  const hits = [
    ...scanLines(others, /modal-mask/),
    ...scanLines(others, /position:fixed;inset:0;background:rgba\(0,0,0,\.4\)/),
  ];
  assert.deepStrictEqual(hits, [], `弹窗请走 openModal / confirmDialog / promptDialog，不要在 view 里手搓遮罩。命中：\n${hits.join('\n')}`);
});

test('弹窗规范：modal.js 提供四个统一出口', () => {
  const src = fs.readFileSync(MODAL_COMPONENT, 'utf8');
  for (const name of ['openModal', 'closeAllModals', 'confirmDialog', 'promptDialog']) {
    assert.ok(new RegExp(`export function ${name}\\b`).test(src), `components/modal.js 应导出 ${name}`);
  }
});

test('弹窗规范：删除确认必须配红色「删除」按钮', () => {
  // 统一模板：title '确认删除？'（或批量删除等同类确认）+ message 说明后果 + okText '删除'（红色 btn-danger）
  // 计数必须相等，漏配一条就会失衡；标题措辞允许「确认批量删除？」等变体
  const files = listJsFiles();
  const src = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const titles = (src.match(/title: '确认[^'{}]*删除？'/g) || []).length;
  const okTexts = (src.match(/okText: '删除'/g) || []).length;
  assert.ok(titles > 0, '应存在删除二次确认');
  assert.strictEqual(okTexts, titles, `每处删除确认都要带 okText: '删除'（当前 title ${titles} 处 / okText ${okTexts} 处）`);
});
