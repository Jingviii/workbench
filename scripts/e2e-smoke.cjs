'use strict';
// 真实浏览器端到端冒烟（用本机 Chrome，不下载 Chromium）
// 目的：抓住假 DOM 桩抓不到的问题——事件没接上、点了没反应、页面 JS 报错
const { chromium } = require('playwright-core');

const fs = require('node:fs');

const BASE = process.env.BASE || 'http://127.0.0.1:8891';
const PWD = 'e2e-pass-123';

// 自动找本机浏览器（playwright-core 不自带 Chromium，直接驱动系统已装的）
const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const CHROME = CANDIDATES.find((p) => { try { return fs.existsSync(p); } catch { return false; } });
if (!CHROME) {
  console.error('未找到浏览器。请安装 Chrome/Edge，或用 CHROME_PATH 环境变量指定路径。');
  process.exit(1);
}

const errors = [];
let pass = 0, fail = 0;

(async () => {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    // 沙箱/受限环境里不加这些参数 Chrome 会直接崩溃
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
      '--disable-gpu', '--single-process'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('[console] ' + m.text()); });

  const step = async (name, fn) => {
    try { await fn(); pass++; console.log('  OK   ' + name); }
    catch (e) {
      fail++;
      console.log('  FAIL ' + name + '  ->  ' + e.message.split('\n')[0]);
      try {
        const diag = await page.evaluate(() => ({
          overlay: document.querySelector('#authOverlay') && document.querySelector('#authOverlay').className,
          authErr: (document.querySelector('#authError') || {}).textContent || '',
          viewLen: (document.querySelector('#view') || {}).innerHTML ? document.querySelector('#view').innerHTML.length : 0,
          viewHead: ((document.querySelector('#view') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 150),
        }));
        console.log('        诊断: overlay=' + diag.overlay + ' authErr=' + (diag.authErr || '(空)') +
          ' viewLen=' + diag.viewLen + ' view=「' + diag.viewHead + '」');
      } catch (_) { /* 页面已崩溃则忽略 */ }
    }
  };

  // ---------- 初始化 ----------
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await step('首次访问出现设置密码页', async () => {
    await page.waitForSelector('#authOverlay:not(.hidden)', { timeout: 8000 });
    const title = await page.textContent('#authTitle');
    if (!/设置密码/.test(title)) throw new Error('标题不是设置密码：' + title);
  });
  await step('设置密码并进入', async () => {
    await page.fill('#authPassword', PWD);
    await page.fill('#authPassword2', PWD);
    await page.click('#authSubmit');
    // 注意：waitForSelector 默认等"可见"，覆盖层隐藏后不可见会永远等不到，必须用 waitForFunction
    await page.waitForFunction(() => document.querySelector('#authOverlay').classList.contains('hidden'), { timeout: 10000 });
    await page.waitForSelector('#view .card', { timeout: 8000 });
  });

  // ---------- 1. 首页 ----------
  await step('首页渲染出「今天要处理」', async () => {
    const t = await page.textContent('#view');
    if (!/今天要处理/.test(t)) throw new Error('缺少「今天要处理」区块');
  });
  await step('首页数字卡渲染', async () => {
    const t = await page.textContent('#view');
    if (!/合计应收/.test(t) && !/进行中项目/.test(t)) throw new Error('数字卡未渲染');
  });

  // ---------- 2. 项目台账（bug1 回归：点导航必须真的加载出数据） ----------
  await step('点击「项目台账」导航', async () => {
    await page.click('[data-nav="projects"]');
    await page.waitForFunction(() => document.querySelector('#view') &&
      /项目台账/.test(document.querySelector('#view').textContent), { timeout: 8000 });
  });
  let projectName = 'E2E验证项目';
  await step('新建项目', async () => {
    await page.click('[data-new]');
    await page.waitForSelector('#f_name', { timeout: 5000 });
    await page.fill('#f_name', projectName);
    await page.fill('#f_client', 'E2E委托单位');
    await page.fill('#f_entrust', '2026-09-01');
    await page.fill('#f_days', '15');
    await page.click('#modalRoot button:has-text("保存")');
    // 不能用 waitForSelector('#modalRoot')：空容器不"可见"，会永远等不到
    await page.waitForFunction(() => !document.querySelector('#modalRoot .mask'), { timeout: 8000 });
    await page.waitForTimeout(800);
  });
  await step('台账列表真的出现该项目（bug1 核心回归）', async () => {
    await page.waitForFunction((n) => document.querySelector('#view').textContent.includes(n),
      projectName, { timeout: 8000 });
    const t = await page.textContent('#view');
    const m = t.match(/项目台账（(\d+)）/);
    if (!m || Number(m[1]) < 1) throw new Error('台账标题显示 0 条：' + (m && m[0]));
  });
  await step('切换「看板」视图能渲染', async () => {
    await page.click('[data-view="board"]');
    await page.waitForFunction(() => /委托|收资/.test(document.querySelector('#view').textContent), { timeout: 8000 });
    await page.click('[data-view="list"]');
    await page.waitForTimeout(500);
  });
  await step('搜索框过滤生效', async () => {
    await page.fill('#globalSearch', 'E2E');
    await page.waitForTimeout(900);
    const t = await page.textContent('#view');
    if (!t.includes(projectName)) throw new Error('搜索未命中');
    await page.fill('#globalSearch', '');
    await page.waitForTimeout(900);
  });

  // ---------- 3. 项目详情各标签 ----------
  await step('点项目名进入详情', async () => {
    await page.click(`a.link:has-text("${projectName}")`);
    await page.waitForFunction((n) => document.querySelector('#view').textContent.includes(n),
      projectName, { timeout: 8000 });
  });
  for (const [tab, keyword] of [
    ['overview', '造价数据'], ['stages', '实际完成'], ['docs', '往来记录'],
    ['party', '其他专业经办'], ['fees', '附件上传'],
  ]) {
    await step(`详情标签 ${tab} 渲染正常`, async () => {
      await page.click(`a[data-tab="${tab}"]`);
      await page.waitForFunction((k) => document.querySelector('#view').textContent.includes(k),
        keyword, { timeout: 8000 });
      const t = await page.textContent('#view');
      if (/页面渲染出错/.test(t) || /is not defined/.test(t)) throw new Error('页面报错：' + t.slice(0, 120));
    });
  }
  await step('进度节点：可填实际完成日期', async () => {
    await page.click('a[data-tab="stages"]');
    await page.waitForSelector('[data-actual]', { timeout: 5000 });
    await page.fill('[data-actual]', '2026-09-05');
    await page.dispatchEvent('[data-actual]', 'change');
    await page.waitForTimeout(1200);
    const v = await page.inputValue('[data-actual]');
    if (v !== '2026-09-05') throw new Error('日期未保存：' + v);
  });
  await step('进度节点：可填备注', async () => {
    await page.fill('[data-remark]', 'E2E备注');
    await page.dispatchEvent('[data-remark]', 'change');
    await page.waitForTimeout(1200);
    await page.click('a[data-tab="overview"]');
    await page.waitForTimeout(400);
    await page.click('a[data-tab="stages"]');
    await page.waitForSelector('[data-remark]', { timeout: 5000 });
    const v = await page.inputValue('[data-remark]');
    if (v !== 'E2E备注') throw new Error('备注未保存：' + v);
  });
  await step('资料与往来：可自定义增加资料', async () => {
    await page.click('a[data-tab="docs"]');
    await page.waitForSelector('[data-adddoc]', { timeout: 5000 });
    await page.click('[data-adddoc]');
    await page.waitForSelector('#d_name', { timeout: 5000 });
    await page.fill('#d_name', 'E2E资料项');
    await page.click('#modalRoot button:has-text("添加")');
    await page.waitForFunction(() => document.querySelector('#view').textContent.includes('E2E资料项'), { timeout: 8000 });
  });
  await step('参与方：可新增联系人', async () => {
    await page.click('a[data-tab="party"]');
    await page.waitForSelector('[data-addcon]', { timeout: 5000 });
    await page.click('[data-addcon]');
    await page.waitForSelector('#cn_name', { timeout: 5000 });
    await page.fill('#cn_name', 'E2E张工');
    await page.click('#modalRoot button:has-text("添加")');
    await page.waitForFunction(() => document.querySelector('#view').textContent.includes('E2E张工'), { timeout: 8000 });
  });
  await step('收费与附件：可新增费用', async () => {
    await page.click('a[data-tab="fees"]');
    await page.waitForSelector('[data-addfee]', { timeout: 5000 });
    await page.click('[data-addfee]');
    await page.waitForSelector('#f_fixed', { timeout: 5000 });
    await page.fill('#f_fixed', '3000');
    await page.click('#modalRoot button:has-text("保存")');
    await page.waitForFunction(() => /3,000|3000/.test(document.querySelector('#view').textContent), { timeout: 8000 });
  });

  // ---------- 4. 今日计划 ----------
  await step('今日计划：日历选择 + 未来日程 + 往期日程', async () => {
    await page.click('[data-nav="plan"]');
    await page.waitForSelector('#datePicker', { timeout: 8000 });
    const t = await page.textContent('#view');
    if (!/未来日程/.test(t)) throw new Error('缺少未来日程');
    if (!/往期日程/.test(t)) throw new Error('缺少往期日程');
  });
  await step('今日计划：可添加事项', async () => {
    await page.fill('#todoInput', 'E2E待办事项');
    await page.click('#todoAdd');
    await page.waitForFunction(() => document.querySelector('#view').textContent.includes('E2E待办事项'), { timeout: 8000 });
  });
  await step('今日计划：切换到未来日期不报错', async () => {
    await page.fill('#datePicker', '2026-12-20');
    await page.dispatchEvent('#datePicker', 'change');
    await page.waitForTimeout(1200);
    await page.click('#backToday');
    await page.waitForTimeout(1200);
  });

  // ---------- 5. 设置各分页 ----------
  const sections = [['backup', '立即备份'], ['dict', '字典设置'], ['storage', '存储用量'],
    ['import', '导入旧项目数据'], ['fees', '收费视图'], ['recycle', '回收站'], ['account', '修改密码']];
  // 先进入设置页（子分页链接只存在于设置页内部）
  await step('进入设置页', async () => {
    await page.click('[data-nav="settings"]');
    await page.waitForFunction(() => /备份恢复/.test(document.querySelector('#view').textContent), { timeout: 8000 });
  });
  for (const [sec, kw] of sections) {
    await step(`设置分页 ${sec} 能渲染`, async () => {
      await page.click(`a[href="#/settings/${sec}"]`);
      await page.waitForFunction((k) => document.querySelector('#view').textContent.includes(k), kw, { timeout: 8000 });
    });
  }
  await step('字典：新增值后进入台账筛选下拉', async () => {
    await page.click('a[href="#/settings/dict"]');
    await page.waitForSelector('[data-addinput="project_type"]', { timeout: 5000 });
    await page.fill('[data-addinput="project_type"]', 'E2E新类型');
    await page.click('[data-adddict="project_type"]');
    await page.waitForTimeout(1200);
    await page.click('[data-nav="projects"]');
    await page.waitForSelector('[data-filter="type"]', { timeout: 8000 });
    const opts = await page.$$eval('[data-filter="type"] option', (o) => o.map((x) => x.textContent));
    if (!opts.includes('E2E新类型')) throw new Error('新字典值未出现在筛选下拉：' + opts.join('/'));
  });

  await browser.close();

  console.log('\n========================================');
  console.log(`通过 ${pass}  失败 ${fail}`);
  const real = errors.filter((e) => !/favicon|ERR_CONNECTION_REFUSED.*favicon/.test(e));
  if (real.length) {
    console.log(`\n页面报错 ${real.length} 条：`);
    for (const e of [...new Set(real)].slice(0, 25)) console.log('  - ' + e);
  } else {
    console.log('页面无 JS 报错');
  }
  console.log('========================================');
  process.exit(fail || real.length ? 1 : 0);
})().catch((e) => { console.error('脚本崩溃：', e); process.exit(1); });
