'use strict';

// 路由解析（纯函数，可单测）
// 支持：
//   #/home
//   #/plan
//   #/projects                -> 台账列表
//   #/projects/:id            -> 项目详情（tab 默认 overview）
//   #/projects/:id/:tab       -> 项目详情指定 tab
//   #/settings                -> 设置（section 默认 backup）
//   #/settings/:section       -> 设置指定分页
//   ?query 参数并入 params

export function parseHash(hash) {
  const raw = String(
    hash !== undefined ? hash : (typeof location !== 'undefined' ? location.hash : '')
  ) || '#/home';
  const cleaned = raw.replace(/^#\/?/, '');
  const [path, query] = cleaned.split('?');
  const seg = path.split('/').filter(Boolean);

  const params = {};
  if (query) {
    for (const [k, v] of new URLSearchParams(query)) params[k] = v;
  }

  // 家庭·家居：#/family、#/family/assets|maintenance|warranty|spend、#/family/asset/:id
  if (seg[0] === 'family') {
    if (seg[1] === 'asset' && seg[2]) {
      params.id = Number(seg[2]);
      return { name: 'family', params };
    }
    if (seg[1]) params.tab = seg[1];
    return { name: 'family', params };
  }

  // 家庭·健康：#/health、#/health/person/:id/:tab
  if (seg[0] === 'health') {
    if (seg[1] === 'person' && seg[2]) {
      params.personId = Number(seg[2]);
      params.tab = seg[3] || 'overview';
    }
    return { name: 'health', params };
  }

  // 项目详情
  if (seg[0] === 'projects' && seg[1]) {
    params.id = Number(seg[1]);
    params.tab = seg[2] || 'overview';
    return { name: 'projectDetail', params };
  }

  // 一级页面
  const name = ['home', 'plan', 'projects', 'fees', 'settings', 'super-calendar', 'fitness', 'leisure', 'tools', 'pomodoro', 'notes', 'passwords', 'links'].includes(seg[0]) ? seg[0] : 'home';
  // 设置页的二级分页（之前这里漏了 seg[1]，导致子链接点了没反应）
  if (name === 'settings' && seg[1]) params.section = seg[1];

  return { name, params };
}
