'use strict';

// 前端运行时测试（.mjs，因为 public/ 下的视图是 ES Module）
// 目的：
//   1) 路由解析：修复前 #/settings/xxx 的第二段被丢弃，导致设置页子链接点了没反应
//   2) 视图渲染冒烟：捕获 "cut is not defined" 这类作用域引用错误
//      （这类 bug 语法合法，静态检查拦不住，只能跑起来才暴露）

import test from 'node:test';
import assert from 'node:assert';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
// Windows 下动态 import 需要 file:// URL，不能直接给 C:\ 路径
const P = (p) => pathToFileURL(path.join(here, '..', p)).href;

// ---------- 环境桩 ----------
globalThis.window = { __zj: { refreshAll: () => {} }, scrollTo: () => {} };
globalThis.document = {
  getElementById: () => null,
  // 必须返回"方法完整"的元素桩：富文本编辑器（components/wysiwyg.js）会给新建的
  // 工具栏按钮绑 mousedown/click。只给 appendChild/remove 会抛
  // "addEventListener is not a function"，让项目详情渲染中断（连带 4 项冒烟测试失败）。
  createElement: () => fakeEl(),
  addEventListener: () => {},
  body: { appendChild() {}, removeChild() {} },
};
// 拦截网络：按接口返回"结构真实"的假数据
// 关键：结构必须和后端一致，否则异步回调里的 .map/.reduce 会假性报错或假性通过
function stubResponse(url) {
  const base = { ok: true, status: 200, text: async () => '', headers: { get: () => 'application/json' } };
  if (url.includes('/api/projects/board')) {
    return { ...base, json: async () => ({ columns: [
      { name: '委托', projects: [
        { id: 7, name: '委托中项目', client_unit: '单位A', remaining_days: 5, is_bad_debt: false },
        { id: 8, name: '超期项目', client_unit: '单位B', remaining_days: -2, is_bad_debt: false },
      ] },
      { name: '收资', projects: [] },
    ] }) };
  }
  if (url.includes('/api/fees/overview')) {
    return { ...base, json: async () => ({ items: [
      { project_id: 7, project_name: '测试项目', is_bad_debt: false, fee_cents: 1000000, received: 400000, unpaid: 600000 },
    ], total: { receivable: 1000000, received: 400000, unpaid: 600000 }, bad: { receivable: 0, unpaid: 0 } }) };
  }
  if (url.includes('/api/import/batches')) return { ...base, json: async () => ({ items: [] }) };
  if (url.includes('/api/projects/recycle')) return { ...base, json: async () => ({ items: [] }) };
  if (url.includes('/api/notes')) return { ...base, json: async () => ({ items: [{ id: 1, content: '一条备忘', created_at: '2026-09-02 10:00:00' }] }) };
  if (url.includes('/api/life-events')) return { ...base, json: async () => ({ items: [
    { id: 1, title: '妈妈生日', event_date: '2026-10-15', category: '生日', repeat_mode: 'yearly', note: '', color: 'red', next_date: '2026-10-15', days_left: 30 },
  ], today: '2026-09-15', categories: [{ id: 1, name: '生日', color: 'red' }, { id: 2, name: '纪念日', color: 'orange' }, { id: 3, name: '考试', color: 'green' }, { id: 4, name: '其他', color: 'gray' }] }) };
  return { ...base, json: async () => ({ items: [], total: 0, counts: {}, ok: true }) };
}
globalThis.fetch = async (url) => stubResponse(String(url));

// 让渲染后的异步回调（看板/设置各分页的数据加载）有机会跑完，
// 否则它们抛错会变成"测试结束后的异步错误"而溜过断言
const settle = async (times = 3) => {
  for (let i = 0; i < times; i++) await new Promise((r) => setTimeout(r, 0));
};

// 极简 DOM 桩：同一个选择器返回同一个子节点对象，
// 这样视图往子元素写入内容后，测试能读回来做断言
function fakeEl() {
  const children = new Map();
  return {
    innerHTML: '',
    dataset: {},
    value: '',
    checked: false,
    files: [],
    style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    querySelector(sel) {
      if (!children.has(sel)) children.set(sel, fakeEl());
      return children.get(sel);
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
    insertAdjacentHTML: () => {},
    appendChild: () => {},
    remove: () => {},
    click: () => {},
    closest: () => fakeEl(),
    focus: () => {},
    setAttribute: () => {},
    removeAttribute: () => {},
  };
}
const innerOf = (el, sel) => el.querySelector(sel).innerHTML;
// 逐层下钻（假 DOM 不记录嵌套关系，需显式按路径取）
const deep = (el, ...sels) => sels.reduce((e, s) => e.querySelector(s), el);

// ---------- 0. 视图契约（防回归） ----------
// bug：projects.js 的 load 漏了 export，导致导航切换时数据不加载，列表一直显示 0 条
test('所有视图都必须导出 load 与 render（导航切换依赖它们）', async () => {
  const mods = {
    home: await import(P('public/js/views/home.js')),
    plan: await import(P('public/js/views/plan.js')),
    projects: await import(P('public/js/views/projects.js')),
    projectDetail: await import(P('public/js/views/projectDetail.js')),
    worklog: await import(P('public/js/views/worklog.js')),
    settings: await import(P('public/js/views/settings.js')),
    'super-calendar': await import(P('public/js/views/superCalendar.js')),
  };
  for (const [name, m] of Object.entries(mods)) {
    assert.strictEqual(typeof m.load, 'function', `${name} 必须导出 load`);
    assert.strictEqual(typeof m.render, 'function', `${name} 必须导出 render`);
  }
});

// ---------- 1. 路由解析 ----------
const { parseHash } = await import(P('public/js/router.js'));

test('路由：设置页二级分页能被正确解析（修复点）', () => {
  // 注意：2026-09-05 UI 改版后，backup/storage/import 已合并进 data / account；
  // 但为兼容旧链接，解析层仍然接受这些路径，渲染层会按新菜单做兜底。
  assert.deepStrictEqual(parseHash('#/settings/dict').params.section, 'dict');
  assert.deepStrictEqual(parseHash('#/settings/storage').params.section, 'storage');
  assert.deepStrictEqual(parseHash('#/settings/import').params.section, 'import');
  assert.deepStrictEqual(parseHash('#/settings/fees').params.section, 'fees');
  assert.deepStrictEqual(parseHash('#/settings/recycle').params.section, 'recycle');
  assert.deepStrictEqual(parseHash('#/settings/account').params.section, 'account');
  assert.deepStrictEqual(parseHash('#/settings/data').params.section, 'data');
  assert.strictEqual(parseHash('#/settings/dict').name, 'settings');
});

test('路由：设置页不带分页时落回默认 data（合并后新默认；之前是 backup）', () => {
  const r = parseHash('#/settings');
  assert.strictEqual(r.name, 'settings');
  assert.strictEqual(r.params.section, undefined);
});

test('路由：项目详情 id / tab', () => {
  assert.deepStrictEqual(parseHash('#/projects/5').params, { id: 5, tab: 'overview' });
  assert.deepStrictEqual(parseHash('#/projects/5/fees').params, { id: 5, tab: 'fees' });
  assert.strictEqual(parseHash('#/projects/5').name, 'projectDetail');
});

test('路由：工作日志与日期参数', () => {
  const r = parseHash('#/worklog?date=2026-12-25');
  assert.strictEqual(r.name, 'worklog');
  assert.strictEqual(r.params.date, '2026-12-25');
});

test('路由：一级页面与兜底', () => {
  assert.strictEqual(parseHash('#/home').name, 'home');
  assert.strictEqual(parseHash('#/plan').name, 'plan');
  assert.strictEqual(parseHash('#/projects').name, 'projects');
  assert.strictEqual(parseHash('#/super-calendar').name, 'super-calendar');
  assert.strictEqual(parseHash('#/bogus').name, 'home', '未知路径兜底到首页');
  assert.strictEqual(parseHash('').name, 'home');
});

test('路由：query 参数并入 params', () => {
  const r = parseHash('#/settings/fees?unpaid=1');
  assert.strictEqual(r.params.section, 'fees');
  assert.strictEqual(r.params.unpaid, '1');
});

// ---------- 2. 视图渲染冒烟 ----------
const { state } = await import(P('public/js/state.js'));
const home = await import(P('public/js/views/home.js'));
const plan = await import(P('public/js/views/plan.js'));
const projects = await import(P('public/js/views/projects.js'));
const detail = await import(P('public/js/views/projectDetail.js'));
const settings = await import(P('public/js/views/settings.js'));
const feesView = await import(P('public/js/views/fees.js'));

function sampleDetail() {
  return {
    project: {
      id: 7, name: '测试项目', code: 'XM-202609-001', project_type: '结算审核',
      report_no: 'ZA-2026-0001', region: '高新区', client_unit: '委托单位',
      build_unit: '建设单位', construct_unit: '施工单位',
      entrust_date: '2026-09-01', deadline_date: '2026-09-16',
      submit_cents: 120000000, audit_cents: 100000000,
      cut_cents: 20000000, cut_rate: 16.67, unit_price: 200, area_m2: 5000,
      status: '进行中', is_bad_debt: false, current_stage_id: 2,
    },
    stages: [
      { id: 1, name: '委托', seq: 1, plan_date: '2026-09-01', actual_date: null, status: '已完成' },
      { id: 2, name: '收资', seq: 2, plan_date: '2026-09-05', actual_date: null, status: '进行中' },
    ],
    docItems: [{ id: 1, name: '施工合同', is_required: 1, received: 0 }],
    correspondences: [{ id: 1, occur_at: '2026-09-02 10:00:00', direction: '收文', summary: '对方来电', images: [] }],
    contacts: [{ id: 1, name: '张工', unit: '市人民医院', role: '甲方造价负责人', phone: '13800000000' }],
    handlers: [{ id: 1, major_type: '安装', handler_name: '李工' }],
    fees: [{ id: 1, fee_name: '审核费', fee_cents: 1000000 }],
    payments: [{ id: 1, fee_id: 1, amount_cents: 400000 }],
    attachments: [{ id: 1, file_name: '报告.pdf', category: '报告', file_size: 1024 }],
  };
}

test('渲染冒烟：项目详情默认 tab（回归 cut is not defined）', () => {
  state.currentProject = sampleDetail();
  const el = fakeEl();
  assert.doesNotThrow(() => detail.render(el, { id: 7 }));
  assert.ok(el.innerHTML.includes('测试项目'), '应渲染出项目名');
  const overview = innerOf(el, '#tabBody');
  assert.ok(overview.includes('核减率'), '概览应含核减率');
  assert.ok(overview.includes('16.67%'), '核减率值应正确渲染');
});

test('渲染冒烟：项目详情各 tab 均不报错', () => {
  state.currentProject = sampleDetail();
  for (const tab of ['overview', 'stages', 'docs', 'fees']) {
    const el = fakeEl();
    assert.doesNotThrow(() => detail.render(el, { id: 7, tab }), `tab=${tab} 渲染失败`);
  }
});

test('渲染冒烟：首页 / 今日计划 / 台账 / 设置各分页', () => {
  state.today = '2026-09-03';
  state.home = {
    today: '2026-09-03',
    groups: {
      overdue: [{ id: 1, title: '超期项', source_type: 'stage', due_date: '2026-09-01', project_name: 'P' }],
      duetoday: [{ id: 2, title: '今天到期', source_type: 'stage', due_date: '2026-09-03', project_name: 'P' }],
      manual: [{ id: 3, title: '手动项', source_type: 'manual', plan_date: '2026-09-03' }],
      deferred: [{ id: 4, title: '顺延项', source_type: 'manual', plan_date: '2026-09-01', deferred_days: 2 }],
    },
    stats: { in_progress: 3, total_receivable: 1000000, total_unpaid: 600000, missing_docs: 1 },
    recent: [{ project_id: 7, project_name: 'P', action: 'edit', created_at: '2026-09-02 10:00:00' }],
  };
  assert.doesNotThrow(() => home.render(fakeEl()));

  state.planDate = '2026-09-03';
  state.today = '2026-09-03';
  state.todos = {
    items: [
      { id: 1, title: '今天的事', source_type: 'manual', plan_date: '2026-09-03', time: '09:00', type: 'work', place: null, done: 0, deferred_days: 0 },
      { id: 2, title: '未来的事', source_type: 'manual', plan_date: '2026-09-10', time: '全天', type: 'life', place: null, done: 0 },
      { id: 3, title: '昨天完成', source_type: 'manual', plan_date: '2026-09-02', time: '下午', type: 'work', place: null, done: 1 },
      { id: 4, title: '前天未完成', source_type: 'manual', plan_date: '2026-09-01', time: '晚上', type: 'life', place: null, done: 0 },
    ],
    customTypes: [],
  };
  const planEl = fakeEl();
  assert.doesNotThrow(() => plan.render(planEl));
  // 确认新的三段结构都在
  assert.ok(planEl.innerHTML.includes('未来日程'), '应有未来日程');
  assert.ok(planEl.innerHTML.includes('往期日程'), '应有往期日程');
  assert.ok(planEl.innerHTML.includes('今日计划') || planEl.innerHTML.includes('本周概览'), '应渲染今日计划模块');

  state.projects = { items: [{ id: 7, name: '测试项目', code: 'XM-1', status: '进行中', deadline_date: '2026-09-16', remaining_days: 13, audit_cents: 100000000, current_stage_name: '收资', is_bad_debt: false }], total: 1 };
  state.projectQuery = { q: '', status: '', type: '', region: '', bad: '', unpaid: '', missing: '', sort: 'entrust_date', dir: 'desc', view: 'list' };
  assert.doesNotThrow(() => projects.render(fakeEl()));

  state.dicts = { project_type: [{ id: 1, value: '结算审核' }], region: [] };
  state.storage = { dbSize: 1024, attach: { root: '/data/files', files: 0, bytes: 0, human: '0 B' }, twoLocations: false };
  state.backups = [{ name: 'backup-1.zip', size: 1024 }];
  state.apiTokens = [
    { id: 1, name: '脚本只读', scopes: 'read', created_at: '2026-10-28 20:00:00', last_used_at: null, revoked_at: null },
    { id: 2, name: '旧脚本', scopes: 'read', created_at: '2026-10-20 20:00:00', last_used_at: '2026-10-21 09:00:00', revoked_at: '2026-10-22 10:00:00' },
  ];
  // 新设置页 4 个 section：data（备份+导入）、account（账号+存储）、dict、recycle
  for (const section of ['data', 'dict', 'account', 'recycle', 'api']) {
    const el = fakeEl();
    assert.doesNotThrow(() => settings.render(el, { section }), `设置分页 ${section} 渲染失败`);
    if (section === 'api') {
      assert.ok(el.innerHTML.includes('API 令牌'), '应有 API 令牌分区');
      assert.ok(!/token_hash/.test(el.innerHTML), '页面不得出现 token_hash');
      assert.ok(!/oa_[A-Za-z0-9_-]{8,}/.test(el.innerHTML), '页面不得出现令牌明文');
      assert.ok(el.innerHTML.includes('data-revoke="1"'), '有效令牌应能吊销');
      assert.ok(el.innerHTML.includes('data-purge="2"'), '已吊销令牌应能彻底删除');
    }
  }
});

test('渲染冒烟：超级日历列表 + 即将到来分组', async () => {
  const cal = await import(P('public/js/views/superCalendar.js'));
  state.lifeEvents = [
    { id: 1, title: '妈妈生日', event_date: '1990-10-15', category: '生日', repeat_mode: 'yearly', note: '', color: 'red', next_date: '2026-10-15', days_left: 30 },
    { id: 2, title: '结婚纪念日', event_date: '2020-09-10', category: '纪念日', repeat_mode: 'yearly', note: '5周年', color: 'orange', next_date: '2026-09-10', days_left: 5 },
    { id: 3, title: '一建考试', event_date: '2026-09-01', category: '考试', repeat_mode: 'none', note: '', color: 'green', next_date: '2026-09-01', days_left: -10 },
  ];
  state.lifeToday = '2026-09-05';
  state.lifeCategories = [{ id: 1, name: '生日', color: 'red' }, { id: 2, name: '纪念日', color: 'orange' }, { id: 3, name: '考试', color: 'green' }, { id: 4, name: '其他', color: 'gray' }];
  const el = fakeEl();
  assert.doesNotThrow(() => cal.render(el));
  assert.ok(el.innerHTML.includes('超级日历'), '应渲染标题');
  assert.ok(el.innerHTML.includes('妈妈生日'), '应渲染事件名');
  assert.ok(el.innerHTML.includes('还有 30 天'), '应显示倒数');
  assert.ok(el.innerHTML.includes('lif-days-since'), '纪念日应显示「已 N 天」累计天数');
  assert.ok(el.innerHTML.includes('已过 10 天'), '应显示已过事件');
  assert.ok(el.innerHTML.includes('添加事件'), '应有添加事件按钮');
  // 类型区分：每年提醒 vs 倒计时 徽章
  assert.ok(el.innerHTML.includes('每年'), '重复事件应显示"每年"徽章');
  assert.ok(el.innerHTML.includes('>倒计时<'), '一次性事件应显示"倒计时"徽章');
});

test('冒烟：健身计划渲染（月历 + 身体数据）', async () => {
  const fit = await import(P('public/js/views/fitness.js'));
  state.fitnessPlans = [
    { id: 1, name: '晨跑', detail: '3 公里', color: 'blue', weekdays: '1', start_date: null, streak: 3, total: 10, today_done: true, today_checkin_id: 5, archived: 0 },
    { id: 2, name: '深蹲', detail: '', color: 'red', weekdays: '', start_date: null, streak: 0, total: 0, today_done: false, today_checkin_id: null, archived: 0 },
    { id: 3, name: '旧计划', detail: '', color: 'gray', weekdays: '', start_date: null, streak: 0, total: 2, today_done: false, today_checkin_id: null, archived: 1 },
  ];
  state.fitnessToday = '2026-09-05';
  state.fitnessCal = { year: 2026, month: 9, today: '2026-09-05', plans: state.fitnessPlans.filter((x) => !x.archived), checkins: [{ checkin_date: '2026-09-05', plan_id: 1 }] };
  state.fitnessBody = [];
  state.fitnessLatest = null;
  const el = fakeEl();
  assert.doesNotThrow(() => fit.render(el));
  assert.ok(el.innerHTML.includes('健身计划'), '应有健身计划标题');
  assert.ok(el.innerHTML.includes('晨跑'), '应渲染计划名');
  assert.ok(el.innerHTML.includes('身体数据'), '应有身体数据区');
  assert.ok(el.innerHTML.includes('记录'), '应有记录身体数据按钮');
  assert.ok(el.innerHTML.includes('添加计划'), '应有添加计划按钮');
});

test('冒烟：休闲娱乐渲染（出游 + 奖励分区）', async () => {
  const leis = await import(P('public/js/views/leisure.js'));
  state.leisureTrips = [
    { id: 1, title: '周末露营', plan_date: '2026-09-12', note: '', status: 'pending' },
  ];
  state.leisureToday = '2026-09-05';
  state.leisureRewards = [
    { id: 2, condition_txt: '连续打卡 7 天', reward: '吃顿好的', note: '', status: 'pending' },
  ];
  const el = fakeEl();
  assert.doesNotThrow(() => leis.render(el));
  assert.ok(el.innerHTML.includes('出游计划'), '应有出游分区');
  assert.ok(el.innerHTML.includes('奖励计划'), '应有奖励分区');
  assert.ok(el.innerHTML.includes('周末露营'), '应渲染出游计划名');
  assert.ok(el.innerHTML.includes('吃顿好的'), '应渲染奖励内容');
});

test('看板视图渲染（异步路径）不报错且分出阶段列', async () => {
  state.projects = { items: [{ id: 7, name: '测试项目', status: '进行中', current_stage_name: '委托', deadline_date: '2026-09-16', remaining_days: 13, audit_cents: 100000000, is_bad_debt: false }], total: 1 };
  state.projectQuery = { q: '', status: '', type: '', region: '', bad: '', unpaid: '', missing: '', sort: 'entrust_date', dir: 'desc', view: 'board' };
  const el = fakeEl();
  projects.render(el);
  await settle();
  const board = innerOf(el, '#projectContent');
  assert.ok(board.includes('委托'), '应有"委托"列');
  assert.ok(board.includes('超期项目'), '列内应含项目卡片');
});

test('设置各分页的异步数据加载不报错（导入/收费/回收站）', async () => {
  state.dicts = { project_type: [{ id: 1, value: '结算审核' }] };
  state.storage = { dbSize: 1024, attach: { root: '/data/files', files: 0, bytes: 0, human: '0 B' }, twoLocations: false };
  state.backups = [];
  // 新设置页：data 页包含备份/恢复/导入/示例；account 页包含账号/存储；dict/recycle 独立
  for (const section of ['data', 'account', 'dict', 'recycle']) {
    const el = fakeEl();
    settings.render(el, { section });
    await settle();
    // 桩 DOM 的 innerHTML 是唯一真实落盘的内容
    const html = el.innerHTML;
    assert.ok(!html.includes('未捕获') && !html.includes('undefined'), `${section} 页不应渲染出 undefined`);
  }
  // 兼容旧链接：backup/import 也应该正常显示（合并进 data 页）
  const legacyEl = fakeEl();
  settings.render(legacyEl, { section: 'backup' });
  await settle();
  assert.ok(legacyEl.innerHTML.includes('立即备份'), '旧 backup 链接仍然能进入并显示数据面板内容');
});

test('字典新增项会同步出现在台账筛选下拉里（需求 3a）', () => {
  // 模拟用户在「设置 → 字典设置」里新增了一个项目类型
  state.dicts = {
    project_type: [{ id: 1, value: '预算编制' }, { id: 9, value: '全过程咨询' }],
    project_status: [{ id: 2, value: '进行中' }],
    region: [{ id: 3, value: '高新区' }],
    attach_cat: [], doc_tpl: [], unit: [], major_type: [],
    stage_tpl: [{ id: 4, value: '接收' }],
    corr_direction: [{ id: 5, value: '收文' }], corr_channel: [{ id: 6, value: '电话' }],
    fee_name: [{ id: 7, value: '咨询费' }],
  };
  state.projects = { items: [{ id: 7, source: '某某集团', source_category: '公司' }], total: 1, sourceNames: ['某某集团'], sourceCats: ['公司'], sources: ['某某集团'] };
  state.projectQuery = { q: '', status: '', type: '', source: '', sourceCats: ['公司'], sourceNames: [], client: '', bad: '', unpaid: '', missing: '', sort: 'entrust_date', dir: 'desc', view: 'list' };
  const el = fakeEl();
  projects.render(el);
  assert.ok(el.innerHTML.includes('全过程咨询'), '新增的字典值应出现在类型筛选下拉中');
  assert.ok(el.innerHTML.includes('某某集团'), '选中类别后，项目来源名称应出现在来源筛选勾选项里');
});

test('资料清单改为自定义「增加资料」，不再是无效的套用模板（需求 2a）', () => {
  state.dicts = { attach_cat: [], corr_direction: [{ id: 1, value: '收文' }], corr_channel: [{ id: 2, value: '电话' }] };
  state.currentProject = sampleDetail();
  const el = fakeEl();
  detail.render(el, { id: 7, tab: 'docs' });
  const body = innerOf(el.querySelector('#tabBody'), '#dsDocs');
  assert.ok(body.includes('增加资料'), '应有「增加资料」按钮');
  assert.ok(!body.includes('套用模板'), '不应再有「套用模板」');
});

test('资料与往来含联系人，经办与费用含其他专业经办（2e 重组）', () => {
  state.dicts = { major_type: [{ id: 1, value: '安装' }], unit: [] };
  state.currentProject = sampleDetail();
  const dEl = fakeEl();
  detail.render(dEl, { id: 7, tab: 'docs' });
  assert.ok(innerOf(dEl.querySelector('#tabBody'), '#dsCon').includes('联系人'), '资料与往来应有联系人');
  assert.ok(innerOf(dEl.querySelector('#tabBody'), '#dsCon').includes('张工'), '应显示已有联系人');
  assert.ok(innerOf(dEl.querySelector('#tabBody'), '#dsCon').includes('data-addcon'), '应有新增联系人按钮');
  assert.ok(innerOf(dEl.querySelector('#tabBody'), '#dsCon').includes('data-delcon'), '应有删除联系人按钮');

  const oEl = fakeEl();
  detail.render(oEl, { id: 7, tab: 'ops' });
  assert.ok(innerOf(oEl.querySelector('#tabBody'), '#opHan').includes('经办'), '经办与费用应有经办区块');
  assert.ok(innerOf(oEl.querySelector('#tabBody'), '#opHan').includes('李工'), '应显示已有经办');
  assert.ok(innerOf(oEl.querySelector('#tabBody'), '#opHan').includes('data-addhan'), '应有新增经办按钮');
  assert.ok(innerOf(oEl.querySelector('#tabBody'), '#opHan').includes('data-delhan'), '应有删除经办按钮');
});

test('资料清单与收款流水都可删除（补齐"只能加不能删"的缺口）', () => {
  state.dicts = { corr_direction: [{ id: 1, value: '收文' }], corr_channel: [{ id: 2, value: '电话' }] };
  state.currentProject = sampleDetail();
  const docsEl = fakeEl();
  detail.render(docsEl, { id: 7, tab: 'docs' });
  assert.ok(innerOf(docsEl.querySelector('#tabBody'), '#dsDocs').includes('data-deldoc'), '资料项应可删除');

  const feeEl = fakeEl();
  detail.render(feeEl, { id: 7, tab: 'ops' });
  const fb = innerOf(feeEl.querySelector('#tabBody'), '#opFee');
  assert.ok(fb.includes('data-delfee'), '费用应可删除');
  assert.ok(fb.includes('data-flow'), '应有收款流水入口');
});

test('费用台账：坏账项目在此呈现且可筛选（需求1/2h）', () => {
  state.feesLedger = {
    items: [
      { id: 1, code: 'XM-1', name: '正常项目', project_type: '结算审核', source: '某某集团', is_bad_debt: false, receivable: 1000000, received: 400000, unpaid: 600000, fee_count: 1 },
      { id: 2, code: 'XM-2', name: '坏账项目', project_type: '结算审核', source: '', is_bad_debt: true, receivable: 500000, received: 0, unpaid: 500000, fee_count: 1 },
    ],
    sources: ['某某集团'],
    total: { receivable: 1500000, received: 400000, unpaid: 1100000 },
    normal: { count: 1, receivable: 1000000, unpaid: 600000 },
    bad: { count: 1, receivable: 500000, unpaid: 500000 },
  };
  state.feeFilter = { bad: 'all', unpaid: false, source: '' };
  state.feeView = 'main';
  const el = fakeEl();
  feesView.render(el);
  const html = el.innerHTML;
  assert.ok(html.includes('合计应收'), '应有合计应收卡');
  assert.ok(html.includes('未收合计'), '应有未收合计卡');
  assert.ok(html.includes('未收清'), '应有未收清页签');
  assert.ok(html.includes('坏账'), '应有坏账页签');
  assert.ok(html.includes('已收清'), '应有已收清页签');
  assert.ok(html.includes('某某集团'), '来源列显示');
  assert.ok(html.includes('XM-1'), '未收清含正常项目');
  assert.ok(!html.includes('坏账项目'), '主页面不直接显示坏账项目');

  state.feeView = 'bad';
  const el2 = fakeEl();
  feesView.render(el2);
  const h2 = el2.innerHTML;
  assert.ok(h2.includes('坏账应收'), '坏账台账有数据卡片');
  assert.ok(h2.includes('坏账未收'), '坏账未收卡');
  assert.ok(h2.includes('坏账项目'), '坏账台账页显示坏账项目');
});

test('造价数据：编制类与审核类各自显示对应字段，核减额/核减率两类都展示', () => {
  state.dicts = {};
  // 结算编制 → 编制造价 + 审定造价 + 被核减额/率
  // （PRD FR-DET-02：核减额、核减率、单方造价、剩余天数均自动计算并展示，未按类型区分）
  const prep = { ...sampleDetail(), project: { ...sampleDetail().project, project_type: '结算编制' } };
  state.currentProject = prep;
  const el1 = fakeEl();
  detail.render(el1, { id: 7, tab: 'overview' });
  const b1 = innerOf(el1, '#tabBody');
  assert.ok(b1.includes('编制造价'), '编制类应显示「编制造价」');
  assert.ok(b1.includes('审定造价'), '编制类也显示审定造价（对方审核）');
  assert.ok(b1.includes('被核减额'), '编制类也显示被核减额（FR-DET-02）');
  assert.ok(b1.includes('被核减率'), '编制类也显示被核减率（FR-DET-02）');
  assert.ok(!b1.includes('送审造价'), '编制类不应出现「送审造价」字样');

  // 结算审核 → 送审/审定/核减额/核减率全显示
  const audit = { ...sampleDetail(), project: { ...sampleDetail().project, project_type: '结算审核' } };
  state.currentProject = audit;
  const el2 = fakeEl();
  detail.render(el2, { id: 7, tab: 'overview' });
  const b2 = innerOf(el2, '#tabBody');
  assert.ok(b2.includes('送审造价'), '审核类应显示送审造价');
  assert.ok(b2.includes('审定造价'), '审核类应显示审定造价');
  assert.ok(b2.includes('核减额'), '审核类应显示核减额');
  assert.ok(b2.includes('核减率'), '审核类应显示核减率');
  assert.ok(!b2.includes('编制金额'), '审核类不应显示编制金额');
});

test('进度节点实际完成日期可编辑且带年份（需求 1a）', () => {
  state.dicts = {};
  state.currentProject = sampleDetail();
  const el = fakeEl();
  detail.render(el, { id: 7, tab: 'stages' });
  const body = innerOf(el, '#tabBody');
  assert.ok(body.includes('data-actual'), '实际完成应为日期输入控件');
  assert.ok(body.includes('datepicker'), '实际完成日期使用自定义选择器');
  assert.ok(body.includes('备注'), '应有备注列');
  // sampleDetail 的委托节点计划日期是 2026-09-01，应原样显示（含年份）
  assert.ok(body.includes('2026-09-01'), '计划日期应显示完整年份（不再只显示月日）');
  // 概览应显示是否主办
  const ov = fakeEl();
  detail.render(ov, { id: 7, tab: 'overview' });
  assert.ok(innerOf(ov, '#tabBody').includes('核减率'));
});

test('设置页分页确实渲染出不同内容（不是都回到默认页）', () => {
  state.dicts = { project_type: [{ id: 1, value: '结算审核' }] };
  state.storage = { dbSize: 1024, attach: { root: '/data/files', files: 0, bytes: 0, human: '0 B' }, twoLocations: false };
  state.backups = [];

  // 新四分区：data（备份+导入+示例）、account（主题+密码+存储）、dict（字典卡）、recycle（回收站）
  const dataEl = fakeEl();    settings.render(dataEl,    { section: 'data' });
  const dictEl = fakeEl();    settings.render(dictEl,    { section: 'dict' });
  const accountEl = fakeEl(); settings.render(accountEl, { section: 'account' });
  const recycleEl = fakeEl(); settings.render(recycleEl, { section: 'recycle' });

  // fakeEl 桩只保证 innerHTML 写入有效（子 querySelector 返回的是新桩、与父节点不连通），
  // 所以用根节点的 innerHTML 做内容判断即可。
  const dataHTML    = dataEl.innerHTML;
  const dictHTML    = dictEl.innerHTML;
  const accountHTML = accountEl.innerHTML;
  const recycleHTML = recycleEl.innerHTML;

  assert.notStrictEqual(dataHTML,    dictHTML,       '数据页与字典页内容应不同');
  assert.notStrictEqual(dictHTML,    accountHTML,    '字典页与账号页内容应不同');
  assert.notStrictEqual(accountHTML, recycleHTML,    '账号页与回收站内容应不同');

  assert.ok(dataHTML.includes('立即备份'),                 '数据页应含「立即备份」按钮');
  assert.ok(dataHTML.includes('导入旧项目数据'),           '数据页应含导入板块标题（合并）');
  assert.ok(dictHTML.includes('项目类型') && dictHTML.includes('dict-cats'), '字典页应有字典卡片网格（含项目类型 + 栅格）');
  assert.ok(accountHTML.includes('修改密码'),              '账号页应含修改密码');
  assert.ok(accountHTML.includes('界面主题'),              '账号页应含界面主题（合并）');
  assert.ok(accountHTML.includes('存储用量'),              '账号页应含存储用量（合并）');
  assert.ok(recycleHTML.includes('回收站'),                '回收站应含「回收站」标题');
});

test('工作日志视图：渲染统计卡、索引与编辑区', async () => {
  const state = (await import(P('public/js/state.js'))).state;
  const worklog = await import(P('public/js/views/worklog.js'));
  state.worklogs = [
    { id: 1, log_date: '2026-12-25', content: '审核项目控制价', created_at: '2026-12-25T03:00:00.000Z', updated_at: '2026-12-25T03:00:00.000Z' },
    { id: 2, log_date: '2026-12-24', content: '整理资料', created_at: '2026-12-24T03:00:00.000Z', updated_at: '2026-12-24T03:00:00.000Z' },
  ];
  const el = fakeEl();
  worklog.render(el);
  const html = el.innerHTML;
  assert.ok(html.includes('工作日志'), '标题');
  assert.ok(html.includes('日志总数'), '统计卡');
  assert.ok(html.includes('保存日志'), '保存按钮');
  assert.ok(html.includes('审核项目控制价'), '日志列表');
});
