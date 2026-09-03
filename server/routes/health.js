'use strict';

// 健康检查：附件目录可用性（FR-BASE-10 / AC-1.15）

const filesLib = require('../lib/files.js');

const routes = async (app) => {
  app.get('/api/health', async () => {
    const chk = filesLib.checkRoot();
    return {
      ok: true,
      attach: { ok: chk.ok, root: chk.root, reason: chk.reason || null },
    };
  });
};

module.exports = { routes };
