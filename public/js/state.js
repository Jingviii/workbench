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
  projectQuery: { q: '', status: '', type: '', source: '', sourceCats: [], sourceNames: [], client: '', bad: '', unpaid: '', missing: '', year: '', sort: 'entrust_date', dir: 'desc', view: 'list' },
  projectView: 'main',        // main | archived（项目台账 / 完结台账，对齐费用台账的 feeView）
  currentProject: null,   // 详情（含子表）

  // 超级日历·生活事件
  lifeEvents: [],
  lifeToday: null,
  lifeCategories: [],

  // 健身计划
  fitnessPlans: [],
  fitnessToday: null,
  fitnessOverview: null,

  // 休闲娱乐（出游 + 奖励）
  leisureTrips: [],
  leisureRewards: [],
  leisureOverview: null,

  // 设置
  dicts: {},
  backups: [],
  storage: null,
  imports: [],
  toolModules: null,   // 工具分类各模块开关（null=未加载）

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
