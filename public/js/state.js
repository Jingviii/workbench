'use strict';

// 全局状态。视图渲染只读这里的数据，绝不自行发请求（开发计划 5.2 三禁令）

export const state = {
  initialized: null,      // 是否已设置密码
  attach: { ok: true, root: '', reason: null },
  route: { name: 'home', params: {} },
  today: null,

  // 首页
  home: null,

  // 今日计划
  planDate: null,         // 当前查看的日期
  todos: { today: [], future: [] },

  // 台账
  projects: { items: [], total: 0 },
  projectQuery: { q: '', status: '', type: '', source: '', sourceCats: [], sourceNames: [], client: '', bad: '', unpaid: '', missing: '', year: '', sort: '', dir: '', done: '', view: 'list' },
  projectView: 'main',        // main | archived（项目台账 / 完结台账，对齐费用台账的 feeView）
  currentProject: null,   // 详情（含子表）

  // 超级日历·生活事件
  lifeEvents: [],
  lifeToday: null,
  lifeCategories: [],
  lifeBirthdays: [],      // 家庭成员生日（日历标注用，虚拟数据）

  // 健身计划
  fitnessPlans: [],
  fitnessToday: null,
  fitnessOverview: null,

  // 休闲娱乐（出游 + 奖励）
  leisureTrips: [],
  leisureRewards: [],
  leisureOverview: null,

  // 导航分组顺序（工作 / 工具 / 生活 / 家庭，可在设置里调整）
  navOrder: ['work', 'tool', 'mini', 'life', 'family'],
  // 各分组内部子项顺序
  navItems: {
    day: ['home', 'plan'],
    work: ['projects', 'annual', 'fees', 'worklog'],
    tool: ['notes', 'passwords', 'links'],
    mini: ['mini-days', 'mini-rmb', 'mini-pomodoro', 'mini-cost', 'mini-date', 'mini-percent'],
    life: ['super-calendar', 'fitness', 'leisure'],
    family: ['family-dashboard', 'family-home', 'family-spend', 'health'],
  },

  // 生活模块开关（超级日历 / 健身 / 休闲娱乐）
  lifeModules: { enabled: true, 'super-calendar': true, fitness: true, leisure: true },

  // 家庭·家居
  assetOverview: null,
  assets: [],
  assetsArchived: [],
  familySpend: null,      // 家庭支出汇总（购置 / 保养 / 医疗 / 保险）
  assetDetail: null,
  expiryItems: [],      // 保质期跟踪
  providers: [],        // 服务商

  // 家庭·健康
  healthToday: null,
  healthPeople: [],
  healthPerson: null,

  // 设置
  dicts: {},
  backups: [],
  storage: null,
  imports: [],
  workModules: null,    // 工作模块总开关 + 各子模块（null=未加载）
  toolModules: null,    // 数据资料库（原工具）各模块开关（null=未加载）
  miniModules: null,    // 小工具各模块开关（null=未加载）
  homeModules: null,    // 家庭模块总开关 + 家居/健康子开关（null=未加载）
  notify: { ticker: true },   // 顶部滚动提醒开关
  notices: [],                // 当前临期提醒条目

  // 工具·知识库
  kbNotes: [],
  kbCats: [],

  // 工具·密码
  passwords: [],
  pwCats: [],

  // 工具·书签
  linkFolders: [],
  links: [],
};
