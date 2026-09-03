'use strict';

// 占位路由：后续阶段逐步替换为完整实现
// 阶段1 只需要保证守卫生效（AC-1.4：未登录访问任何接口返回 401）

const routes = async (app) => {
  app.get('/api/__ping', async () => ({ ok: true }));
};

module.exports = { routes };
