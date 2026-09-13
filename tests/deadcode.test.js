'use strict';

// 死代码防回归（第 3 批「死代码 / 重复实现清理」的守门测试）
//
// 第 3 批清掉了：
//   · 两个整模块没人用：components/autocomplete.js、components/mdtoolbar.js（共 184 行）
//   · 6 处零引用函数/导出（THEME_OPTIONS、两个 deadlineBadge、toCents、fmtCn、uid）
//   · 10 处 import 进来却不使用的名字
//   · statCard 在三个 view 里各抄一份（字节级相同）→ 抽成 components/statCard.js
//
// 本文件用静态分析卡住两个底线，防止以后又攒回去：
//   ① 模块可达性：从入口(app.js)顺着 import 图走一遍，所有 js 模块都必须被走到。
//      比"有没有人 import"强 —— 能抓出整条互相引用但其实没人用的死子图。
//   ② 未使用的 import：import 进来的名字必须在文件里真的被用到。
// 只读源码文本，不执行任何前端代码。

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const JS_ROOT = path.join(PUBLIC, 'js');
const INDEX_HTML = path.join(PUBLIC, 'index.html');

function walk(dir, exts) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(p, exts));
    else if (exts.some((e) => ent.name.endsWith(e))) out.push(p);
  }
  return out;
}
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');
/** 去掉注释，避免注释里的示例代码被当成真实引用 */
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

/** 从一个 js 文件里解析出它引用的本地模块（相对路径），含静态 import 与动态 import() */
function localDeps(file, src) {
  const dir = path.dirname(file);
  const deps = [];
  const push = (spec) => {
    if (!spec || !spec.startsWith('.')) return; // 只关心项目内相对引用
    if (!spec.endsWith('.js')) return;
    deps.push(path.resolve(dir, spec));
  };
  // import ... from '...'  /  export ... from '...'  /  import '...'
  const reStatic = /(?:^|[\s;])(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]/g;
  const reBare = /(?:^|[\s;])import\s+['"]([^'"]+)['"]/g;
  const reDyn = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const re of [reStatic, reBare, reDyn]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src))) push(m[1]);
  }
  return deps;
}

test('死代码：所有前端 js 模块都必须从入口可达（没有孤立模块）', () => {
  const all = walk(JS_ROOT, ['.js']);
  const html = fs.readFileSync(INDEX_HTML, 'utf8');

  // 入口：index.html 里 type=module 的 script src
  const entries = [];
  const reScript = /<script[^>]*type\s*=\s*["']module["'][^>]*>/g;
  let m;
  while ((m = reScript.exec(html))) {
    const src = /src\s*=\s*["']([^"']+)["']/.exec(m[0]);
    if (src) entries.push(path.join(PUBLIC, src[1].replace(/^\//, '')));
  }
  const inlineImports = [...html.matchAll(/from\s+['"](\.[^'"]+)['"]/g)].map((x) => x[1]);
  for (const spec of inlineImports) entries.push(path.resolve(PUBLIC, spec));
  assert.ok(entries.length > 0, '应从 index.html 解析到入口模块');

  // 顺着 import 图做可达性遍历
  const seen = new Set();
  const queue = [...entries];
  while (queue.length) {
    const f = path.resolve(queue.pop());
    if (seen.has(f) || !fs.existsSync(f)) continue;
    seen.add(f);
    const src = stripComments(fs.readFileSync(f, 'utf8'));
    for (const dep of localDeps(f, src)) if (!seen.has(dep)) queue.push(dep);
  }

  const orphans = all.filter((f) => !seen.has(path.resolve(f))).map(rel).sort();
  assert.deepStrictEqual(
    orphans,
    [],
    `以下模块从入口走不到（没人 import 或只在死掉的子图里）。要么删掉，要么接进引用链：\n${orphans.join('\n')}`
  );
});

test('死代码：不允许再用 JS 注入 <style>（第 4 批：页面样式已抽到 public/css/pages.css）', () => {
  // 原先 9 个 view 各自 createElement('style') 往 <head> 追加 CSS：
  // ① 注入时序决定优先级，跨页会互相覆盖（同名的 .lif-cal-cell 在健身/日历两页取值不同）
  // ② 样式躲在每个页面的 JS 里，改一处要翻 9 个文件
  // 现在统一放 pages.css，这里卡住不再回潮。
  const hits = [];
  for (const f of walk(JS_ROOT, ['.js'])) {
    fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach((ln, i) => {
      const t = ln.trim();
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
      if (/createElement\(\s*['"]style['"]\s*\)/.test(ln) || /\.textContent\s*=\s*css\b/.test(ln)) {
        hits.push(`${rel(f)}:${i + 1}: ${t}`);
      }
    });
  }
  assert.deepStrictEqual(
    hits,
    [],
    `页面样式请写进 public/css/（各页面 → pages.css），不要在 JS 里注入 <style>。命中：\n${hits.join('\n')}`
  );
});

test('死代码：每个文件 import 进来的名字都必须在文件里用到', () => {
  const offenders = [];
  for (const f of walk(JS_ROOT, ['.js'])) {
    const raw = fs.readFileSync(f, 'utf8');
    const lines = raw.split(/\r?\n/);
    // 去掉所有 import 行 + 注释行后再判定"有没有用到"
    const rest = stripComments(lines.filter((l) => !/^\s*import\b/.test(l)).join('\n'));
    const reImp = /^\s*import\s*\{([^}]+)\}\s*from/gm;
    let m;
    while ((m = reImp.exec(raw))) {
      const names = m[1]
        .split(',')
        .map((x) => x.trim().split(/\s+as\s+/).pop().trim())
        .filter(Boolean);
      for (const nm of names) {
        const used = new RegExp(`(^|[^A-Za-z0-9_$])${nm.replace(/\$/g, '\\$')}([^A-Za-z0-9_$]|$)`).test(rest);
        if (!used) offenders.push(`${rel(f)}: 未使用 ${nm}`);
      }
    }
  }
  assert.deepStrictEqual(offenders, [], `以下 import 进来却没用到，删掉：\n${offenders.join('\n')}`);
});
