'use strict';

// /data/config.json 读写 —— 端口、密码哈希、附件根目录、显示偏好
// 备份时剔除 passwordHash（PRD 7.2 / AC-7.3）

const fs = require('node:fs');
const path = require('node:path');

let dataDirPath = process.env.ZJ_DATA_DIR || '/data';

const DEFAULTS = {
  port: Number(process.env.PORT) || 8765,
  attachRoot: process.env.ZJ_ATTACH_ROOT || '',  // 空 = <dataDir>/files
  displayUnit: 'wan',                            // wan | yuan
  passwordHash: null,                            // null = 未初始化
  passwordSetAt: null,
  brandName: '',                                 // 工作台自定义名字（空 = 默认「工作台」）
  brandIconId: 'workbench',                      // 工作台预设图标 id（跨设备同步）
  theme: 'paper',                                // 主题（跨设备同步）
  mode: 'light',                                 // 明暗模式 light|dark（跨设备同步）
  securityLock: true,                            // 登录失败锁定开关（连错 5 次锁 10 分钟）
  backupAuto: { visit: true, hourly: false, daily: false },   // 自动备份时机（可多选）
  backupKeep: 10,                                // 备份文件保留总份数（自动+手动合计）
  toolModules: {                                 // 数据资料库（原工具）各模块开关（导航栏显隐）
    notes: true,
    passwords: true,
    links: true,
  },
  miniModules: {                                 // 小工具各模块开关（导航栏显隐）
    'mini-days': true,
    'mini-rmb': true,
    'mini-pomodoro': true,
    'mini-cost': true,
    'mini-date': true,
    'mini-percent': true,
  },
};

let cache = null;

function dataDir() { return dataDirPath; }
function configPath() { return path.join(dataDirPath, 'config.json'); }

function ensureDataDir() {
  if (!fs.existsSync(dataDirPath)) fs.mkdirSync(dataDirPath, { recursive: true });
}

/** 供测试使用：切换数据目录并清空缓存 */
function setDataDir(dir) {
  dataDirPath = dir;
  cache = null;
}

function load() {
  if (cache) return cache;
  ensureDataDir();
  let cfg = {};
  if (fs.existsSync(configPath())) {
    try {
      cfg = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    } catch {
      // 配置损坏：保留原文件供排查，另起一份，避免直接覆盖
      try { fs.copyFileSync(configPath(), configPath() + '.corrupt-' + Date.now()); } catch { /* ignore */ }
      cfg = {};
    }
  }
  cache = { ...DEFAULTS, ...cfg };
  // 环境变量优先（容器部署场景）
  if (process.env.PORT) cache.port = Number(process.env.PORT);
  if (process.env.ZJ_ATTACH_ROOT) cache.attachRoot = process.env.ZJ_ATTACH_ROOT;
  return cache;
}

function save(patch) {
  const cfg = { ...load(), ...patch };
  ensureDataDir();
  const tmp = configPath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), 'utf8');
  fs.renameSync(tmp, configPath());   // 原子替换
  cache = cfg;
  return cfg;
}

/** 备份用：剔除凭据（AC-7.3） */
function sanitized() {
  const { passwordHash, passwordSetAt, ...rest } = load();
  return rest;
}

function isInitialized() {
  return Boolean(load().passwordHash);
}

module.exports = {
  dataDir,
  configPath,
  setDataDir,
  load,
  save,
  sanitized,
  isInitialized,
  DEFAULTS,
};
