'use strict';
// 真实浏览器端到端冒烟（用本机 Chrome，不下载 Chromium）
// 目的：抓住假 DOM 桩抓不到的问题——事件没接上、点了没反应、页面 JS 报错
//
// 用法：
//   1) 先起服务（数据目录建议每次全新，否则"首次设置密码"会变成"登录"）：
//        ZJ_DATA_DIR=<全新空目录> PORT=8891 node server/index.js
//   2) BASE=http://127.0.0.1:8891 node scripts/e2e-smoke.cjs
//   或直接用 npm run test:e2e（见该脚本内的起服务逻辑）
//
// 2026-09-13 大修：脚本曾与 UI 严重漂移（12/16 步骤失败但页面本身无 JS 报错）。
// 修的 11 处漂移见下方各处 "// 漂移修复" 注释。教训：选择器和文案必须跟着 UI 走，
// 所以下面凡是"能断言结构（.board-col / [data-pv]）"的地方，都尽量不写死中文文案。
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
  // 快速失败：默认 30 秒太长，一个选择器过期就白等半分钟、还会拖出一串级联失败
  page.setDefaultTimeout(8000);

  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  // console 里那句笼统的 "Failed to load resource" 不带 URL，没法判断是"设计如此"还是"真丢资源"。
  // 所以这里跳过它，改用下面的 response 监听拿 URL + 状态码精确判定。
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource/.test(t)) return;
    errors.push('[console] ' + t);
  });
  const badResponses = [];
  page.on('response', (r) => {
    const s = r.status();
    if (s >= 200 && s < 400) return;
    badResponses.push({ status: s, url: r.url() });
  });

  const step = async (name, fn) => {
    try { await fn(); pass++; console.log('  OK   ' + name); }
    catch (e) {
      fail++;
      console.log('  FAIL ' + name + '  ->  ' + e.message.split('\n')[0]);
      try {
        // 诊断尽量一次说清"现在页面上到底有什么"，省得反复猜：
        //   弹窗层是否还挂着遮罩、有几个弹窗、详情标签在不在、导航还能不能点
        const diag = await page.evaluate(() => ({
          overlay: document.querySelector('#authOverlay') && document.querySelector('#authOverlay').className,
          authErr: (document.querySelector('#authError') || {}).textContent || '',
          viewLen: (document.querySelector('#view') || {}).innerHTML ? document.querySelector('#view').innerHTML.length : 0,
          viewHead: ((document.querySelector('#view') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 120),
          mask: document.querySelectorAll('.modal-mask').length,
          modalKids: (document.querySelector('#modalRoot') || {}).childElementCount|0,
          detail: !!document.querySelector('#detailModalWrap'),
          detailTabs: [...document.querySelectorAll('#detailModalWrap a[data-tab]')].map((a) => a.dataset.tab).join(','),
          navCount: document.querySelectorAll('[data-nav]').length,
        }));
        console.log('        诊断: overlay=' + diag.overlay + ' authErr=' + (diag.authErr || '(空)') +
          ' viewLen=' + diag.viewLen + ' 遮罩=' + diag.mask + ' 弹窗子节点=' + diag.modalKids +
          ' 详情弹窗=' + diag.detail + ' 详情标签=[' + diag.detailTabs + '] 导航数=' + diag.navCount);
        console.log('        view=「' + diag.viewHead + '」');
      } catch (_) { /* 页面已崩溃则忽略 */ }
      // 兜底：失败时若还挂着弹窗，先关掉。否则遮罩会挡住后面每一步的点击，
      // 一个失败拖出一长串"看起来都坏了"的级联失败，很难定位。
      try {
        for (let i = 0; i < 4; i++) {
          if ((await maskCount()) === 0) break;
          await page.locator('#modalRoot > .modal-mask:last-child [data-close]')
            .first().click({ timeout: 2000 });
          await page.waitForTimeout(250);
        }
      } catch (_) { /* 关不掉就算了，继续跑 */ }
    }
  };

  // 弹窗关闭判断要按【遮罩数量】算，不能只看"有没有遮罩"：
  // 项目详情弹窗自身就是一个 .modal-mask，在它里面再开"加资料/加联系人/加费用"会叠加第二层。
  const maskCount = () => page.evaluate(() => document.querySelectorAll('.modal-mask').length);
  const waitMasks = (n) => page.waitForFunction(
    (want) => document.querySelectorAll('.modal-mask').length <= want, n, { timeout: 8000 });

  // 详情弹窗和它的子弹窗（加资料/加联系人/加费用）会同时挂在 #modalRoot 下，
  // 直接用 '#modalRoot button:has-text("添加")' 很容易点到"下层被遮住的同名按钮"，
  // Playwright 会因为点击被上层遮罩拦截而一直重试到超时。
  // 所以统一改成：先按字段锁定是哪一层弹窗，再点它页脚里的主按钮（文案各窗不统一，别按文字匹配）。
  const clickFootPrimary = async (fieldSel) => {
    await page.locator(`.modal-mask:has(${fieldSel}) .modal-foot .btn-primary`).last().click();
  };
  // 最上层弹窗（openModal 总是 appendChild 到 #modalRoot，所以最新的在最后）
  const topMask = () => page.locator('#modalRoot > .modal-mask:last-child');
  // 通用日期选择：点开只读输入框 → 点弹层里的「今天」→ 回填 value 并派发 change
  const pickToday = async (inputSelector) => {
    await page.click(inputSelector);
    await page.waitForSelector('.datepicker-pop .dp-today', { timeout: 5000 });
    await page.click('.datepicker-pop .dp-today');
    await page.waitForFunction(() => !document.querySelector('.datepicker-pop'), { timeout: 5000 });
  };
  // 浏览器本地时区的今天（YYYY-MM-DD）。不能用 toISOString：那是 UTC，跨零点会差一天
  const todayInPage = () => page.evaluate(() => {
    const t = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
  });

  // ---------- 初始化 ----------
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });

  // 漂移修复：原脚本写死"首次访问必须出现设置密码页"，一旦数据目录不是全新的就必挂。
  // 现在同时接受「设置密码」（首次）与「登录」（已有密码）两种入口。
  await step('进入认证覆盖层（设置密码 / 登录）', async () => {
    await page.waitForSelector('#authOverlay:not(.hidden)', { timeout: 8000 });
    const title = (await page.textContent('#authTitle')) || '';
    if (!/设置密码|登录/.test(title)) throw new Error('认证页标题异常：' + title);
  });
  await step('设置密码（首次）或登录并进入', async () => {
    const title = (await page.textContent('#authTitle')) || '';
    await page.fill('#authPassword', PWD);
    if (/设置密码/.test(title)) await page.fill('#authPassword2', PWD);
    await page.click('#authSubmit');
    // 注意：waitForSelector 默认等"可见"，覆盖层隐藏后不可见会永远等不到，必须用 waitForFunction
    await page.waitForFunction(() => document.querySelector('#authOverlay').classList.contains('hidden'), { timeout: 10000 });
    await page.waitForSelector('#view .card', { timeout: 8000 });
  });

  // ---------- 1. 首页 ----------
  // 漂移修复：首页早已重做成「工作总览 + 今日安排 + 本周概览」，没有"今天要处理"这个区块
  await step('首页渲染出「工作总览」', async () => {
    const t = await page.textContent('#view');
    if (!/工作总览/.test(t)) throw new Error('缺少「工作总览」区块');
    if (!/今日安排/.test(t)) throw new Error('缺少「今日安排」区块');
  });
  await step('首页数字卡渲染', async () => {
    const t = await page.textContent('#view');
    if (!/进行中项目/.test(t) && !/未收合计/.test(t)) throw new Error('数字卡未渲染');
  });

  // ---------- 2. 项目台账（bug1 回归：点导航必须真的加载出数据） ----------
  await step('点击「项目台账」导航', async () => {
    await page.click('[data-nav="projects"]');
    await page.waitForFunction(() => document.querySelector('#view') &&
      /项目台账/.test(document.querySelector('#view').textContent), { timeout: 8000 });
  });
  const projectName = 'E2E验证项目';
  await step('新建项目', async () => {
    await page.locator('[data-new]').first().click();
    await page.waitForSelector('#f_name', { timeout: 5000 });
    await page.fill('#f_name', projectName);
    await page.fill('#f_client', 'E2E委托单位');
    // 漂移修复：委托时间是 readonly 的自定义日期选择器，page.fill 永远等不到"可编辑"，必超时。
    // 改成走真实交互：点开选择器 → 点「今天」。
    await pickToday('#f_entrust');
    await page.fill('#f_days', '15');
    await page.click('#modalRoot button:has-text("保存")');
    // 漂移修复：遮罩类名是 .modal-mask，不是 .mask（原写法选不到任何东西，等于没等）
    await waitMasks(0);
    await page.waitForTimeout(800);
  });
  await step('台账列表真的出现该项目（bug1 核心回归）', async () => {
    await page.waitForFunction((n) => document.querySelector('#view').textContent.includes(n),
      projectName, { timeout: 8000 });
    // 漂移修复：页头文案已改为「在办 N 个 · 缺件 N 个 · …」，没有"项目台账（N）"这种写法
    const t = await page.textContent('#view');
    const m = t.match(/在办\s*(\d+)\s*个/);
    if (!m || Number(m[1]) < 1) throw new Error('在办项目数仍为 0：' + (m && m[0]));
  });
  await step('切换「看板」视图能渲染', async () => {
    // 漂移修复：视图切换按钮的属性是 data-pv，不是 data-view
    await page.click('[data-pv="board"]');
    // 断言结构而不是中文列名：看板每组渲染成 .board-col，文案改了这个断言也不会烂
    await page.waitForSelector('.board-col', { timeout: 8000 });
    await page.click('[data-pv="list"]');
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
    // 漂移修复：列表视图里项目名是 <div data-opendetail>，不是 a.link
    // （a.link 只出现在"完结台账"的归档列表里）。改成盯结构属性，UI 再改文案也不会烂。
    await page.locator('[data-opendetail]').first().click();
    await page.waitForFunction((n) => document.querySelector('#view').textContent.includes(n),
      projectName, { timeout: 8000 });
    await page.waitForSelector('a[data-tab="overview"]', { timeout: 8000 });
  });
  // 漂移修复：详情是【弹窗】不是页面 —— 内容在 #modalRoot 的 #detailModalWrap 里，
  // 断言必须盯弹窗，盯 #view 永远等不到。标签也从 5 个并成 4 个：
  //   party（参与方）/ fees（收费）已合并进 ops（经办与费用），联系人则在 docs 里。
  const detailText = () => page.textContent('#detailModalWrap');
  const DETAIL_TABS = [
    ['overview', '造价数据'],
    ['stages', '实际完成'],
    ['docs', '往来记录'],
    ['ops', '经办与费用'],
  ];
  for (const [tab, keyword] of DETAIL_TABS) {
    await step(`详情标签 ${tab} 渲染正常`, async () => {
      await page.click(`#detailModalWrap a[data-tab="${tab}"]`);
      await page.waitForFunction((k) => {
        const el = document.querySelector('#detailModalWrap');
        return !!el && el.textContent.includes(k);
      }, keyword, { timeout: 8000 });
      const t = await detailText();
      if (/页面渲染出错/.test(t) || /is not defined/.test(t)) throw new Error('页面报错：' + t.slice(0, 120));
    });
  }
  // 注意：详情弹窗自身就是一个 .modal-mask，里面再开"加资料/加联系人/加费用"会叠加第二层。
  // 所以不能用"遮罩消失"判断子弹窗关闭，得按遮罩数量判断（waitMasks 已在上面定义）。

  await step('进度节点：可填实际完成日期', async () => {
    await page.click('#detailModalWrap a[data-tab="stages"]');
    await page.waitForSelector('#detailModalWrap [data-actual]', { timeout: 5000 });
    // 漂移修复：[data-actual] 是 readonly 日期选择器，不能 page.fill，要走点选
    const expect = await todayInPage();
    await pickToday('#detailModalWrap [data-actual]');
    const v = await page.inputValue('#detailModalWrap [data-actual]');
    if (v !== expect) throw new Error('日期未回填：' + v + '（期望 ' + expect + '）');
  });
  await step('进度节点：可填备注', async () => {
    await page.fill('#detailModalWrap [data-remark]', 'E2E备注');
    await page.dispatchEvent('#detailModalWrap [data-remark]', 'change');
    await page.waitForTimeout(1200);
    await page.click('#detailModalWrap a[data-tab="overview"]');
    await page.waitForTimeout(400);
    await page.click('#detailModalWrap a[data-tab="stages"]');
    await page.waitForSelector('#detailModalWrap [data-remark]', { timeout: 5000 });
    const v = await page.inputValue('#detailModalWrap [data-remark]');
    if (v !== 'E2E备注') throw new Error('备注未保存：' + v);
  });
  await step('资料与往来：可自定义增加资料', async () => {
    await page.click('#detailModalWrap a[data-tab="docs"]');
    await page.waitForSelector('[data-adddoc]', { timeout: 5000 });
    await page.click('[data-adddoc]');
    await page.waitForSelector('#d_name', { timeout: 5000 });
    await page.fill('#d_name', 'E2E资料项');
    await clickFootPrimary('#d_name');
    await waitMasks(1); // 关掉子弹窗后应只剩详情这一层
    await page.waitForFunction(() => {
      const el = document.querySelector('#detailModalWrap');
      return !!el && el.textContent.includes('E2E资料项');
    }, { timeout: 8000 });
  });
  await step('资料与往来：可新增联系人（docs 标签）', async () => {
    // 漂移修复：联系人不再有独立 party 标签，已并入 docs（资料与往来）
    await page.waitForSelector('[data-addcon]', { timeout: 5000 });
    await page.click('[data-addcon]');
    await page.waitForSelector('#cn_name', { timeout: 5000 });
    await page.fill('#cn_name', 'E2E张工');
    await clickFootPrimary('#cn_name');
    await waitMasks(1);
    await page.waitForFunction(() => {
      const el = document.querySelector('#detailModalWrap');
      return !!el && el.textContent.includes('E2E张工');
    }, { timeout: 8000 });
  });
  await step('经办与费用：可新增其他专业经办', async () => {
    // 漂移修复：其他专业经办从首页 overview 挪到了 ops 标签
    await page.click('#detailModalWrap a[data-tab="ops"]');
    await page.waitForSelector('[data-addhan]', { timeout: 5000 });
    await page.click('[data-addhan]');
    await page.waitForTimeout(600);
    // 该子弹窗字段随实现而定，这里只要求"能开、能关、不报错"
    const opened = await maskCount();
    if (opened < 2) throw new Error('新增经办的弹窗没有打开（遮罩数=' + opened + '）');
    // 点最上层弹窗页脚的「取消」，比按 Escape 更贴合真实操作
    await topMask().locator('.modal-foot button').first().click();
    await waitMasks(1);
  });
  await step('经办与费用：可新增费用', async () => {
    // 漂移修复：收费从独立 fees 标签并入 ops（经办与费用）
    await page.click('#detailModalWrap a[data-tab="ops"]');
    await page.waitForSelector('[data-addfee]', { timeout: 5000 });
    await page.click('[data-addfee]');
    await page.waitForSelector('#f_fixed', { timeout: 5000 });
    // 「费用名称」是接口必填项（缺了会 400 费用名称必填）。
    // 注意它也叫 #f_name，和"新建项目"弹窗重名，所以按 #f_fixed 锁定到费用这层再填。
    await page.fill('.modal-mask:has(#f_fixed) #f_name', 'E2E外聘专家费');
    await page.fill('#f_fixed', '3000');
    await clickFootPrimary('#f_fixed');
    await waitMasks(1);
    await page.waitForFunction(() => {
      const el = document.querySelector('#detailModalWrap');
      return !!el && el.textContent.includes('E2E外聘专家费');
    }, { timeout: 8000 });
  });

  await step('关闭项目详情弹窗（并清掉可能残留的子弹窗）', async () => {
    // 详情是弹窗，不关掉的话遮罩会挡住后续所有导航点击。
    // 循环关是为了兜住"上一步失败、子弹窗还开着"的情况，避免一个失败拖垮后面全部。
    for (let i = 0; i < 4; i++) {
      if ((await maskCount()) === 0) break;
      await topMask().locator('[data-close]').first().click();
      await page.waitForTimeout(300);
    }
    await waitMasks(0);
  });

  // ---------- 4. 日程计划 ----------
  // 漂移修复：整页重做过（原"今日计划"→"日程计划"三区布局）。
  //   原 #datePicker / #todoInput / #todoAdd / #backToday 全都不存在了。
  //   现在：日期跳转是 #sch-jumpDate（只读选择器），新增事项走「新建日程」弹窗。
  await step('日程计划：三区渲染正常', async () => {
    await page.click('[data-nav="plan"]');
    await page.waitForSelector('#sch-btnNew', { timeout: 8000 });
    const t = await page.textContent('#view');
    if (!/未来日程/.test(t)) throw new Error('缺少未来日程');
    if (!/往期日程/.test(t)) throw new Error('缺少往期日程');
    if (!/今日计划/.test(t)) throw new Error('缺少今日计划');
  });
  const todoTitle = 'E2E待办事项';
  await step('日程计划：可添加事项', async () => {
    await page.click('#sch-btnNew');
    await page.waitForSelector('#sch-fTitle', { timeout: 5000 });
    await page.fill('#sch-fTitle', todoTitle);
    await page.click('#modalRoot button:has-text("保存日程")');
    await waitMasks(0);
    await page.waitForFunction((n) => document.querySelector('#view').textContent.includes(n),
      todoTitle, { timeout: 8000 });
  });
  await step('日程计划：可切到未来日期且不报错', async () => {
    const before = await page.inputValue('#sch-jumpDate');
    await page.click('#sch-jumpDate');
    // 先确认点开真的弹出了选择器，否则后面的等待会说不清是"没弹"还是"点了没用"
    const probe = await page.evaluate(() => {
      const jd = document.getElementById('sch-jumpDate');
      return {
        pop: !!document.querySelector('.datepicker-pop'),
        dp: jd ? jd.dataset.dp : null,
        readonly: jd ? jd.readOnly : null,
      };
    });
    if (!probe.pop) throw new Error('点日期框没弹出选择器：' + JSON.stringify(probe));
    // 翻到下个月 → 点该月 1 号（明确用 data-date 定位，不靠"第几个格子"）
    await page.click('.datepicker-pop .dp-nav[data-dir="1"]');
    const nextFirst = await page.evaluate(() => {
      const t = new Date();
      const y = t.getMonth() === 11 ? t.getFullYear() + 1 : t.getFullYear();
      const m = t.getMonth() === 11 ? 1 : t.getMonth() + 2;
      return `${y}-${String(m).padStart(2, '0')}-01`;
    });
    await page.click(`.datepicker-pop .dp-cell[data-date="${nextFirst}"]`);
    await page.waitForFunction(() => !document.querySelector('.datepicker-pop'), { timeout: 5000 });
    await page.waitForTimeout(1000);

    // 用跳转框自己的值验证"视图日期真的变了"：plan.js 会把 viewDate 同步回这个 input
    const after = await page.inputValue('#sch-jumpDate');
    if (after !== nextFirst) throw new Error(`日期未切换：点的是 ${nextFirst}，框里是 ${after}（原值 ${before}）`);
    await page.waitForSelector('#sch-backToday:not([hidden])', { timeout: 5000 });
  });
  await step('日程计划：可回到今天', async () => {
    const before = await page.inputValue('#sch-jumpDate');
    await page.click('#sch-backToday');
    await page.waitForTimeout(1200);
    const back = await page.inputValue('#sch-jumpDate');
    if (back === before) throw new Error(`回到今天无效，仍是 ${back}`);
    // 注意：waitForSelector 默认等"可见"，而这里要等的正是"被隐藏"，用它会永远等不到。
    await page.waitForFunction(() => {
      const b = document.getElementById('sch-backToday');
      return !!b && b.hidden;
    }, { timeout: 5000 });
  });

  // ---------- 4.5 生活区三页 ----------
  // 第 3 批把这三页各自抄一份的 statCard 抽成了 components/statCard.js，
  // 这里守住"抽出来后三页都还能正常渲染统计卡"，别改出 import 断裂。
  for (const [nav, label] of [['fitness', '健身打卡'], ['leisure', '休闲'], ['super-calendar', '超级日历']]) {
    await step(`生活区页面「${label}」能渲染统计卡`, async () => {
      await page.click(`[data-nav="${nav}"]`);
      await page.waitForSelector('#view .lif-stat-card', { timeout: 8000 });
      const t = await page.textContent('#view');
      if (/is not defined|Cannot read|undefined is not/.test(t)) throw new Error('页面报错：' + t.slice(0, 120));
    });
  }

  // ---------- 4.6 番茄钟 ----------
  // 2026-09-13 修了这页的日期口径（原用 UTC，改成与全站一致的本地时间）。
  // 这里守住：页面能渲染、7 天统计轴以「今天」结尾。
  // 另外 runner 对任何非预期非 2xx 响应都会判失败，所以 /api/pomodoro/history 的
  // SQL（date(ended_at,'localtime') 分组）一旦写错也会被这里抓住。
  await step('番茄钟页面能渲染，统计轴含「今天」', async () => {
    await page.click('[data-nav="pomodoro"]');
    await page.waitForFunction(() => /番茄钟/.test(document.querySelector('#view').textContent), { timeout: 8000 });
    await page.waitForFunction(() => /今天/.test(document.querySelector('#view').textContent), { timeout: 8000 });
    const t = await page.textContent('#view');
    if (/is not defined|Cannot read|undefined is not/.test(t)) throw new Error('页面报错：' + t.slice(0, 120));
  });

  // ---------- 4.7 页面样式是否真的生效 ----------
  // 第 4 批把各 view 里注入的 <style> 抽成了静态文件 public/css/pages.css。
  // 只看"文字渲染出来了"抓不到 CSS 没生效，所以这里直接读计算样式：
  // 每页挑一条该页独有的声明（取值直接来自 pages.css），断言计算值对得上。
  const PAGE_CSS = [
    // 注意：别用 .sch-view .topbar —— 那条规则只存在于 CSS、HTML 里根本没用（上一版设计的遗留），
    // 断言它会永远等不到。用页面实际渲染出来的 .lif-page-head。
    ['plan', '.sch-view .lif-page-head', 'display', 'flex'],
    ['pomodoro', '.pomo-page', 'display', 'flex'],
    ['tools', '.tools-grid', 'display', 'grid'],
    ['fitness', '.lif-fit-layout', 'display', 'grid'],
    ['super-calendar', '.lif-cal-layout', 'display', 'grid'],
    ['leisure', '.lif-leis-layout', 'display', 'grid'],
    ['notes', '.nt-layout', 'display', 'grid'],
    ['passwords', '.pw-grid', 'display', 'grid'],
    ['links', '.link-layout', 'display', 'grid'],
  ];
  for (const [nav, sel, prop, want] of PAGE_CSS) {
    await step(`页面样式生效：${nav} 的 ${sel} → ${prop}:${want}`, async () => {
      await page.click(`[data-nav="${nav}"]`);
      await page.waitForSelector(`#view ${sel}`, { timeout: 8000 });
      const got = await page.$eval(`#view ${sel}`, (el, p) => getComputedStyle(el)[p], prop);
      if (got !== want) throw new Error(`${sel} 的 ${prop} 是 ${got}，期望 ${want} —— css/pages.css 没生效或优先级不对`);
    });
  }

  // ---------- 4.8 页头新建按钮一致性 ----------
  // 2026-09-13 收尾：各页头的"新建"按钮高度原本 36px(项目台账/知识库/密码/书签)
  // 与 44px(日程页/生活区) 混用；日程页那个加号还因为 svg 没尺寸塌成 0×0 看不见。
  // 这里锁住：高度必须一致，且图标必须有实际宽度。
  const HEADER_BTNS = [
    ['projects', '[data-new]'],
    ['plan', '#sch-btnNew'],
    ['fitness', '[data-add-body]'],
    ['leisure', '[data-add-reward]'],
    ['super-calendar', '[data-add]'],
    ['notes', '#ntNew'],
    ['passwords', '#pwNew'],
    ['links', '#linkNew'],
  ];
  await step('页头新建按钮：高度一致且图标可见', async () => {
    const measured = [];
    for (const [nav, sel] of HEADER_BTNS) {
      await page.click(`[data-nav="${nav}"]`);
      await page.waitForSelector(`#view ${sel}`, { timeout: 8000 });
      const m = await page.$eval(`#view ${sel}`, (el) => {
        const svg = el.querySelector('svg');
        const sr = svg ? svg.getBoundingClientRect() : null;
        return {
          h: Math.round(el.getBoundingClientRect().height),
          icon: sr ? Math.round(sr.width) : 0,
        };
      });
      measured.push({ nav, ...m });
    }
    const hs = [...new Set(measured.map((x) => x.h))];
    if (hs.length !== 1) {
      throw new Error('页头按钮高度不一致：' + measured.map((x) => `${x.nav}=${x.h}px`).join(' / '));
    }
    const zero = measured.filter((x) => x.icon <= 0);
    if (zero.length) {
      throw new Error('页头按钮的图标没有实际宽度（svg 缺尺寸会塌成 0）：' + zero.map((x) => x.nav).join(' / '));
    }
  });

  // ---------- 5. 设置各分页 ----------
  // 漂移修复：分页键早改成 theme/dict/data/rules/account/recycle
  // （backup/import 合并进 data；storage/account 合并进 account）。
  // 校验用"该页独有、且不等于左侧菜单文案"的内容词，避免断言变成空过。
  const sections = [
    ['theme', '命名你的工作台'],
    ['dict', '工作区字典'],
    ['data', '备份与恢复'],
    ['rules', '可配置的运行规则'],
    ['account', '账号设置'],
    ['recycle', '回收站（项目'],
  ];
  await step('进入设置页', async () => {
    await page.click('[data-nav="settings"]');
    await page.waitForSelector('#view a[href="#/settings/theme"]', { timeout: 8000 });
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
  // 两类"设计如此"的非 2xx，不算错误（但要按 URL 精确放行，不能笼统放过所有 404，
  // 否则真丢了一张图/一个 js 也会被吞掉）：
  //   1) 401：登录前 app.js 会先探测一遍需要登录的接口，必然 401
  //   2) brand-icon 404：还没设置自定义品牌图标时的正常响应
  const BENIGN = [
    (x) => x.status === 401 && /\/api\//.test(x.url),
    (x) => x.status === 404 && /brand-icon/.test(x.url),
    (x) => x.status === 404 && /favicon/.test(x.url),
  ];
  const realResp = badResponses.filter((x) => !BENIGN.some((f) => f(x)));
  const real = [...errors, ...realResp.map((x) => `[http ${x.status}] ${x.url}`)];
  if (real.length) {
    console.log(`\n页面报错 ${real.length} 条：`);
    for (const e of [...new Set(real)].slice(0, 25)) console.log('  - ' + e);
  } else {
    console.log('页面无 JS 报错、无非预期失败请求');
  }
  console.log('========================================');
  process.exit(fail || real.length ? 1 : 0);
})().catch((e) => { console.error('脚本崩溃：', e); process.exit(1); });
