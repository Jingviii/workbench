'use strict';
// e2e 自包含运行器：起服务（全新临时数据目录）→ 跑真实浏览器冒烟 → 收摊。
// 目的：让 `npm run test:e2e` 一条命令就能用，不用手动另开一个终端起服务、
// 也不用担心数据目录不是全新的（否则"首次设置密码"会变成"登录"而失败）。
//
// 用法：node scripts/e2e-run.cjs      （可用 PORT / CHROME_PATH 环境变量覆盖）

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT || 8899);
const BASE = `http://127.0.0.1:${PORT}`;
const NODE = process.execPath;

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-e2e-'));
console.log(`[e2e] 数据目录（临时，跑完删除）: ${dataDir}`);
console.log(`[e2e] 启动服务 ${BASE} ...`);

const server = spawn(NODE, [path.join(ROOT, 'server', 'index.js')], {
  cwd: ROOT,
  env: { ...process.env, ZJ_DATA_DIR: dataDir, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d.toString(); });
server.stderr.on('data', (d) => { serverLog += d.toString(); });

function killServer() {
  if (server.exitCode !== null || server.signalCode !== null) return;
  try {
    if (process.platform === 'win32') {
      // Windows 下 kill() 不一定能带走子进程树，用 taskkill 兜底
      spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      server.kill('SIGTERM');
    }
  } catch { /* ignore */ }
}

async function waitReady(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error('服务提前退出：\n' + serverLog.slice(-1500));
    try {
      const r = await fetch(BASE + '/');
      if (r.ok) return;
    } catch { /* 还没起来，继续等 */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('服务启动超时：\n' + serverLog.slice(-1500));
}

(async () => {
  let code = 1;
  try {
    await waitReady();
    console.log('[e2e] 服务就绪，开始跑冒烟\n');
    const r = spawnSync(NODE, [path.join(ROOT, 'scripts', 'e2e-smoke.cjs')], {
      cwd: ROOT,
      env: { ...process.env, BASE },
      stdio: 'inherit',
    });
    code = r.status === null ? 1 : r.status;
  } catch (e) {
    console.error('[e2e] 运行失败：' + e.message);
    code = 1;
  } finally {
    killServer();
    // 临时数据目录是自己建的，跑完清掉；删不掉也不影响结果
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  process.exit(code);
})();
