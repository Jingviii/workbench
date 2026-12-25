'use strict';

// 图标 / 按钮类名规范防回归（第 2 批「按钮·图标·类名收敛」的守门测试）
//
// 第 2 批之前，图标长期是三套写法并存：
//   1) 各 view 自己维护一张本地图标表  const SVG = {...} / const I = {...}
//   2) 到处手写内联 <svg>...</svg>
//   3) 只有极少几处才复用 icons.js
// 按钮类名也有两套命名约定：
//   · 连字符 .btn-sm / .btn-xs（全站主流，80+ 处）
//   · 点号   .btn.sm / .btn.danger（只在 projectDetail 一处，典型"七拼八凑"）
//
// 现在统一：
//   图标 → 一律走 public/js/icons.js 的 icon(name) 工厂
//   按钮修饰类 → 一律连字符
//
// 本文件用静态扫描 + 棘轮基线把底线卡住。只读源码文本，不执行任何前端代码。

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const JS_ROOT = path.join(PUBLIC, 'js');
const VIEWS_DIR = path.join(JS_ROOT, 'views');
const ICONS_JS = path.join(JS_ROOT, 'icons.js');
const INDEX_HTML = path.join(PUBLIC, 'index.html');

// 第 2 批收尾时的 <svg> 存量基线（每文件上限）。这是"棘轮"：
// 只许往下走，不许往上涨。要加新图标请先加进 icons.js，别在视图里再手写内联 svg。
// 若确有必要上调，必须是有意为之——改这个表就等于在改动架构约定。
const SVG_BASELINE = {
  'public/index.html': 3,
  'public/js/app.js': 6,          // 底部导航的品牌/菜单图标，走 hydrateIcons
  'public/js/icons.js': 2,        // 图标工厂自身的模板串
  'public/js/views/fitness.js': 1,
  'public/js/views/pomodoro.js': 1,
  'public/js/views/plan.js': 4,
  'public/js/views/settings.js': 9,
};

// 允许存在的非 icons.js 图标表白名单（链接页的品牌 logo，性质不同，暂不归并）
const TABLE_ALLOWLIST = new Set(['BRAND_ICONS']);

/** 递归列出目录下指定后缀的文件 */
function walk(dir, exts) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(p, exts));
    else if (exts.some((e) => ent.name.endsWith(e))) out.push(p);
  }
  return out;
}

/** 相对项目根的短路径，报错信息更好读 */
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');

/** 前端所有需要扫描的源码文件（index.html + public/js 下全部 js） */
const sourceFiles = () => [INDEX_HTML, ...walk(JS_ROOT, ['.js'])];

/** 去掉 CSS 块注释，避免把"解释性注释"当成真实声明 */
const stripCssComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');

/** 所有已定义的 CSS 类名（app.css + themes/*.css） */
function definedCssClasses() {
  const files = walk(path.join(PUBLIC, 'css'), ['.css']);
  const set = new Set();
  for (const f of files) {
    const css = stripCssComments(fs.readFileSync(f, 'utf8'));
    const re = /\.([a-zA-Z][a-zA-Z0-9_-]*)/g;
    let m;
    while ((m = re.exec(css))) set.add(m[1]);
  }
  return { set, files };
}

/** 抽取所有源码里 class="..." 的属性值 */
function classAttrValues() {
  const out = [];
  for (const f of sourceFiles()) {
    const s = fs.readFileSync(f, 'utf8');
    const re = /class\s*=\s*"([^"]*)"/g;
    let m;
    while ((m = re.exec(s))) out.push({ file: f, value: m[1] });
  }
  return out;
}

/**
 * 把 class 属性值拆成"真实的类名 token"。
 * 必须按空白切分后逐个判断，不能直接在整串上跑 \bbtn\b ——
 * 否则 dict-btn-del 里的 "-btn-del" 会被 \b 当成一个 btn 类（连字符是非单词字符，会误触发边界）。
 * 含 ${...} 的模板片段不会通过 `^[a-z][a-z0-9-]*$`，自动被丢弃。
 */
function classTokens(value) {
  return value.split(/\s+/).filter((t) => /^[a-z][a-z0-9-]*$/.test(t));
}

/** 是否是按钮体系里的类名（btn / btn-xxx / icon-btn / icon-btn-xxx） */
const isButtonClass = (t) => t === 'btn' || t.startsWith('btn-') || t.startsWith('icon-btn');

/**
 * 补一路采集：动态拼接的按钮类。
 * 形如 class="btn ${on ? 'btn-primary' : 'btn-ghost'}" 时，按空格切 token 只能拿到 btn，
 * 引号里的 'btn-primary' / 'btn-ghost' 会漏掉。这里把源码里"整体就是一个按钮类名"的
 * 引号字面量也捞进来（不跨空格，所以 'btn btn-xs' 这种整串不会被误当单个类名）。
 */
const QUOTED_BTN_RE = /['"`]((?:icon-)?btn(?:-[a-z0-9-]+)?)['"`]/g;
function quotedBtnClasses() {
  const out = new Set();
  for (const f of sourceFiles()) {
    const src = fs.readFileSync(f, 'utf8');
    let m;
    QUOTED_BTN_RE.lastIndex = 0;
    while ((m = QUOTED_BTN_RE.exec(src))) out.add(m[1]);
  }
  return out;
}

// ---------- 图标规范 ----------

test('图标规范：视图目录里不再有本地图标表', () => {
  const hits = [];
  for (const f of walk(JS_ROOT, ['.js'])) {
    if (f === ICONS_JS) continue; // icons.js 本身就是图标源，允许
    fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach((ln, i) => {
      const m = ln.match(/^\s*const\s+([A-Za-z_$][\w$]*)\s*=\s*\{/);
      if (!m) return;
      const name = m[1];
      if (!/(^|_)(SVG|SVGS|I|ICON|ICONS|ICON_MAP|ICON_SET|ICON_TABLE)$/.test(name)) return;
      if (TABLE_ALLOWLIST.has(name)) return;
      hits.push(`${rel(f)}:${i + 1}: ${ln.trim()}`);
    });
  }
  assert.deepStrictEqual(
    hits,
    [],
    `图标请统一走 icons.js 的 icon()，不要再维护本地图标表。命中：\n${hits.join('\n')}`
  );
});

test('图标规范：icons.js 提供 icon 工厂与 hydrateIcons', () => {
  const src = fs.readFileSync(ICONS_JS, 'utf8');
  assert.match(src, /export function icon\b/, 'icons.js 应导出 icon(name) 工厂');
  assert.match(src, /export function hydrateIcons\b/, 'icons.js 应导出 hydrateIcons（批量水合）');
});

test('图标规范：凡调用 icon() 的文件必须从 icons.js 导入', () => {
  const missing = [];
  for (const f of walk(JS_ROOT, ['.js'])) {
    if (f === ICONS_JS) continue;
    const src = fs.readFileSync(f, 'utf8');
    // 排除注释行后判断是否真的调用了 icon(
    const code = src
      .split(/\r?\n/)
      .filter((l) => {
        const t = l.trim();
        return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
      })
      .join('\n');
    if (!/\bicon\s*\(/.test(code)) continue;
    const imported = new RegExp(`from\\s+['"][^'"]*icons\\.js['"]`).test(code)
      && /import\s*\{[^}]*\bicon\b[^}]*\}\s*from/.test(code);
    if (!imported) missing.push(rel(f));
  }
  assert.deepStrictEqual(missing, [], `以下文件调用了 icon() 却没从 icons.js 导入：\n${missing.join('\n')}`);
});

test('图标规范：内联 <svg> 存量只减不增（棘轮基线）', () => {
  const over = [];
  for (const f of sourceFiles()) {
    const n = (fs.readFileSync(f, 'utf8').match(/<svg\b/g) || []).length;
    const key = rel(f);
    const limit = Object.prototype.hasOwnProperty.call(SVG_BASELINE, key) ? SVG_BASELINE[key] : 0;
    if (n > limit) over.push(`${key}: 现有 ${n} 处，基线 ${limit} 处`);
  }
  assert.deepStrictEqual(
    over,
    [],
    `内联 <svg> 数量超过基线。新增图标请加进 icons.js（第 2 批已收敛，棘轮只减不增）：\n${over.join('\n')}`
  );
});

// ---------- 按钮类名规范 ----------

test('按钮规范：class 里用到的 btn / icon-btn 类都必须在 CSS 里有定义', () => {
  const { set: defined } = definedCssClasses();
  const used = new Set();
  for (const { value } of classAttrValues()) {
    for (const t of classTokens(value)) if (isButtonClass(t)) used.add(t);
  }
  // 动态拼接的类名（'btn-primary' 这种引号字面量）也要一起验
  for (const t of quotedBtnClasses()) used.add(t);

  const missing = [...used].filter((c) => !defined.has(c)).sort();
  assert.deepStrictEqual(
    missing,
    [],
    `以下按钮类名在 CSS 里找不到定义（会被浏览器忽略，样式静默失效）：\n${missing.join('\n')}`
  );
});

test('按钮规范：点号约定 .btn.sm / .btn.danger 已彻底清除', () => {
  // CSS 侧：不允许再出现 .btn.sm / .btn.danger（注释已剔除，避免误判说明文字）
  const { files } = definedCssClasses();
  const cssHits = [];
  for (const f of files) {
    const css = stripCssComments(fs.readFileSync(f, 'utf8'));
    css.split(/\r?\n/).forEach((ln, i) => {
      if (/\.btn\.(sm|danger)\b/.test(ln)) cssHits.push(`${rel(f)}:${i + 1}: ${ln.trim()}`);
    });
  }
  assert.deepStrictEqual(cssHits, [], `按钮修饰类请用连字符写法（.btn-xs / .btn-danger-fill）。命中：\n${cssHits.join('\n')}`);

  // 源码侧：class 里不允许再把 sm / danger 当独立 token 跟在 btn 旁边
  const htmlHits = [];
  for (const { file, value } of classAttrValues()) {
    const tokens = classTokens(value);
    if (!tokens.includes('btn')) continue;
    for (const bad of ['sm', 'danger']) {
      if (tokens.includes(bad)) htmlHits.push(`${rel(file)}: class="${value}"（含裸 token "${bad}"）`);
    }
  }
  assert.deepStrictEqual(htmlHits, [], `请改用单个连字符类名（btn btn-xs / btn btn-danger-fill）。命中：\n${htmlHits.join('\n')}`);
});
