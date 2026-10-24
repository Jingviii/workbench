'use strict';
// 一次性脚本：把 Google Fonts 的字体子集(w-off2)下载到本地 public/fonts/，
// 并生成本地 fonts.css，替换在线 CSS 引用（解决内网/离线首屏卡顿）。
// 需本地代理访问 Google；代理地址从环境变量 PROXY 取，默认 127.0.0.1:7897。
// 用法: PROXY=http://127.0.0.1:7897 node scripts/fonts-download.cjs

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PROXY = process.env.PROXY || 'http://127.0.0.1:7897';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const OUT = path.join(__dirname, '..', 'public', 'fonts');
fs.mkdirSync(OUT, { recursive: true });

// 与 public/index.html 原有引用一一对应
const SPECS = [
  { family: 'Inter',           weights: [400, 500, 600, 700] },
  { family: 'Noto Sans SC',    weights: [400, 500, 600, 700] },
  { family: 'Noto Serif SC',   weights: [400, 500, 600, 700, 900] },
  { family: 'JetBrains Mono',  weights: [400, 500] },
  { family: 'DM Mono',         weights: [400, 500] },
  { family: 'Caveat',          weights: [400, 700] },
];

function curl(args) {
  return execFileSync('curl', ['-x', PROXY, '-s', '-A', UA, '-m', '60', ...args], { encoding: 'utf8' });
}
function fetchCss(url) {
  return execFileSync('curl', ['-x', PROXY, '-s', '-A', UA, '-m', '40', url], { encoding: 'utf8' });
}
function dl(url, out) {
  execFileSync('curl', ['-x', PROXY, '-s', '-A', UA, '-m', '90', '-o', out, url]);
  return fs.existsSync(out) && fs.statSync(out).size > 0;
}

const cssParts = [];
let total = 0;
for (const s of SPECS) {
  const safe = s.family.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const famUrl = s.family.replace(/ /g, '+');
  const wl = s.weights.join(';');
  const url = `https://fonts.googleapis.com/css2?family=${famUrl}:wght@${wl}&display=swap`;

  let css;
  try { css = fetchCss(url); }
  catch (e) { console.error('[css-fail]', s.family, e.message); continue; }

  const blocks = [...css.matchAll(/@font-face\s*\{([^{}]*)\}/g)];
  let idx = 0;
  for (const m of blocks) {
    const b = m[1];
    const fam = /font-family:\s*'([^']+)'/.exec(b)?.[1];
    const style = /font-style:\s*(\w+)/.exec(b)?.[1] || 'normal';
    const weight = /font-weight:\s*(\w+)/.exec(b)?.[1] || '400';
    const ur = /unicode-range:\s*([^;]+)/.exec(b)?.[1]?.trim();
    const src = /src:\s*([^;]+)/.exec(b)?.[1]?.trim();
    if (!fam || !src) continue;
    const m2 = /url\((https:\/\/[^)]+\.woff2)\)/.exec(src);
    if (!m2) continue;

    idx++;
    const name = `${safe}-${weight}-${String(idx).padStart(3, '0')}.woff2`;
    if (!dl(m2[1], path.join(OUT, name))) {
      console.error('[dl-fail]', name);
      continue;
    }
    total++;
    cssParts.push(`@font-face{font-display:swap;font-family:'${fam}';font-style:${style};font-weight:${weight};unicode-range:${ur};src:url(/fonts/${name}) format('woff2');}`);
  }
  console.log(`[ok] ${s.family} w${wl}: ${idx} blocks`);
}

fs.writeFileSync(path.join(OUT, 'fonts.css'), cssParts.join('\n'));
console.log('TOTAL downloaded:', total, 'files; fonts.css written:', path.join(OUT, 'fonts.css'));