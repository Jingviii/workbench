'use strict';

// 数据与设置 —— 备份 / 恢复 / 存储用量（阶段2）
// 字典 / 附件位置 / 迁移 / 导入 在阶段 6 追加到本文件

const fs = require('node:fs');
const path = require('node:path');
const config = require('../config.js');
const d = require('../lib/date.js');
const filesLib = require('../lib/files.js');
const backup = require('../lib/backup.js');
const attachMigrate = require('../lib/attachMigrate.js');
const apiTokenLib = require('../lib/apiToken.js');
const activity = require('../lib/activity.js');

function humanBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

const routes = async (app) => {
  // ---------- 备份（FR-SET-01 / AC-7.1） ----------
  app.post('/api/settings/backup', async (req, reply) => {
    try {
      const r = await backup.createBackup(app.db, { label: 'backup' });
      return { ok: true, filename: r.filename, counts: r.counts };
    } catch (e) {
      if (e.code === 'NO_SPACE') return reply.code(507).send({ error: e.message });
      return reply.code(500).send({ error: '备份失败：' + e.message });
    }
  });

  app.get('/api/settings/backups', async () => {
    const list = backup.listBackups().map((b) => ({ name: b.name, size: b.size, mtime: b.mtime }));
    return { items: list };
  });

  app.get('/api/settings/backups/:file', async (req, reply) => {
    const p = backup.backupPath(path.basename(req.params.file));
    if (!fs.existsSync(p)) return reply.code(404).send({ error: '备份文件不存在' });
    return reply.type('application/zip').header('Content-Disposition',
      `attachment; filename="${path.basename(p)}"`).send(fs.createReadStream(p));
  });

  app.delete('/api/settings/backups/:file', async (req, reply) => {
    try {
      backup.deleteBackup(req.params.file);
      return { ok: true };
    } catch (e) {
      return reply.code(400).send({ error: e.message });
    }
  });

  // ---------- 恢复（FR-SET-02 / AC-7.4~7.8） ----------
  // P0-3：上传备份包流式落临时文件，不整包读入内存；超限即拒绝
  app.post('/api/settings/restore', async (req, reply) => {
    let tmpPath = null;
    try {
      const part = await req.file();
      if (!part) return reply.code(400).send({ error: '未收到文件' });

      const tmpDir = path.join(config.dataDir(), 'tmp', 'restore-upload-' + Date.now());
      fs.mkdirSync(tmpDir, { recursive: true });
      tmpPath = path.join(tmpDir, 'backup.zip');

      const ws = fs.createWriteStream(tmpPath);
      let size = 0;
      let tooBig = false;
      for await (const chunk of part.file) {
        if (tooBig) break;
        size += chunk.length;
        if (size > backup.RESTORE_MAX_BYTES) { tooBig = true; ws.destroy(); break; }
        if (!ws.write(chunk)) await new Promise((res) => ws.once('drain', res));
      }
      if (tooBig) {
        ws.destroy();
        return reply.code(400).send({ error: '备份文件过大，无法恢复（上限 2GB）' });
      }
      ws.end();
      await new Promise((res) => ws.once('close', res));
      if (size === 0) return reply.code(400).send({ error: '文件为空' });

      const targetRoot = (req.body && req.body.targetRoot) || undefined;
      const r = await backup.restoreFromFile(app.db, tmpPath, { targetRoot });
      return { ok: true, counts: r.counts, attachments: r.attachments };
    } catch (e) {
      const code = e.code === 'VERSION_MISMATCH' ? 422 : 500;
      return reply.code(code).send({ error: e.message });
    } finally {
      if (tmpPath) { try { fs.rmSync(path.dirname(tmpPath), { recursive: true, force: true }); } catch { /* ignore */ } }
    }
  });

  // ---------- 存储用量（FR-SET-07 / AC-8.4） ----------
  app.get('/api/settings/storage', async () => {
    const dbPath = path.join(config.dataDir(), 'app.db');
    const dbSize = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
    const root = filesLib.configuredRoot();
    const att = filesLib.dirUsage(root);
    const bak = filesLib.dirUsage(backup.backupsDir());
    const dataDir = config.dataDir();
    const dataUsage = filesLib.dirUsage(dataDir);
    return {
      dbSize, dbHuman: humanBytes(dbSize),
      attach: { root, files: att.files, bytes: att.bytes, human: humanBytes(att.bytes) },
      backups: { files: bak.files, bytes: bak.bytes, human: humanBytes(bak.bytes) },
      dataDir: { bytes: dataUsage.bytes, human: humanBytes(dataUsage.bytes) },
      twoLocations: root !== path.join(dataDir, 'files'),
    };
  });

  // ---------- 字典管理（FR-SET-04，AC-8.1/8.2/8.7/8.8） ----------
  // 锁定的字典项（不可删除）
  const LOCKED_STATUS = ['待存档', '待结算', '已完结', '已终止'];
  const LOCKED_STAGE = ['初稿', '报告', '完成'];
  const isLocked = (row) =>
    (row.category === 'project_status' && LOCKED_STATUS.includes(row.value)) ||
    (row.category.startsWith('stage_tpl') && LOCKED_STAGE.includes(row.value));

  app.get('/api/settings/dict', async () => {
    const rows = app.db.prepare(`SELECT * FROM dict_items ORDER BY category, sort_order, id`).all();
    const byCat = {};
    for (const r of rows) {
      (byCat[r.category] = byCat[r.category] || []).push({ ...r, locked: isLocked(r) ? 1 : 0 });
    }
    return { dict: byCat };
  });

  app.post('/api/settings/dict', async (req, reply) => {
    const b = req.body || {};
    if (!b.category || !b.value || !String(b.value).trim()) return reply.code(400).send({ error: '类别与值必填' });
    const max = app.db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM dict_items WHERE category=?`).get(b.category).m;
    const r = app.db.prepare(`INSERT INTO dict_items(category,value,parent,weight,sort_order,created_at) VALUES(?,?,?,?,?,?)`)
      .run(b.category, String(b.value).trim(), b.parent || null, b.weight ?? null, max + 1, d.nowStr());
    return { id: Number(r.lastInsertRowid) };
  });

  app.patch('/api/dict/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const row = app.db.prepare(`SELECT * FROM dict_items WHERE id=?`).get(id);
    if (!row) return reply.code(404).send({ error: '字典项不存在' });
    const b = req.body || {};
    app.db.prepare(`UPDATE dict_items SET value=?, parent=?, weight=?, sort_order=? WHERE id=?`)
      .run((b.value ?? row.value).trim(), b.parent ?? row.parent, b.weight ?? row.weight, b.sort_order ?? row.sort_order, id);
    return { ok: true };
  });

  app.delete('/api/dict/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const row = app.db.prepare(`SELECT * FROM dict_items WHERE id=?`).get(id);
    if (!row) return reply.code(404).send({ error: '字典项不存在' });
    if (isLocked(row)) {
      const msg = row.category.startsWith('stage_tpl')
        ? `「${row.value}」是固定阶段节点，不可删除`
        : '「待存档」「待结算」「已完结」「已终止」是固定状态，不可删除';
      return reply.code(400).send({ error: msg });
    }
    app.db.prepare(`DELETE FROM dict_items WHERE id=?`).run(id);
    return { ok: true };
  });

  // 字典项排序（需求3：上移/下移，结果实时反映到各下拉框）
  app.post('/api/dict/:id/move', async (req, reply) => {
    const id = Number(req.params.id);
    const row = app.db.prepare(`SELECT * FROM dict_items WHERE id=?`).get(id);
    if (!row) return reply.code(404).send({ error: '字典项不存在' });
    const dir = (req.body || {}).direction === 'up' ? 'up' : 'down';
    // 先把同类别按现有顺序重排成连续序号（防御历史数据序号重复/空洞），再交换相邻项
    const list = app.db.prepare(`SELECT id FROM dict_items WHERE category=? ORDER BY sort_order, id`).all(row.category);
    const idx = list.findIndex((x) => x.id === id);
    const target = dir === 'up' ? idx - 1 : idx + 1;
    if (target < 0 || target >= list.length) return { ok: true, moved: false };
    const upd = app.db.prepare(`UPDATE dict_items SET sort_order=? WHERE id=?`);
    app.db.transaction(() => {
      list.forEach((x, i) => upd.run(i, x.id));
      upd.run(idx, list[target].id);
      upd.run(target, list[idx].id);
    })();
    return { ok: true, moved: true };
  });

  // 字典项一键置顶（需求：移到同类别的队首）
  app.post('/api/dict/:id/top', async (req, reply) => {
    const id = Number(req.params.id);
    const row = app.db.prepare(`SELECT * FROM dict_items WHERE id=?`).get(id);
    if (!row) return reply.code(404).send({ error: '字典项不存在' });
    const list = app.db.prepare(`SELECT id FROM dict_items WHERE category=? ORDER BY sort_order, id`).all(row.category);
    const cur = list; const idx = cur.findIndex((x) => x.id === id);
    if (idx <= 0) return { ok: true, moved: false };
    const reordered = [cur[idx], ...cur.slice(0, idx), ...cur.slice(idx + 1)];
    const upd = app.db.prepare(`UPDATE dict_items SET sort_order=? WHERE id=?`);
    app.db.transaction(() => { reordered.forEach((x, i) => upd.run(i, x.id)); })();
    return { ok: true, moved: true };
  });

  // 字典项拖动排序（需求：按 ids 顺序批量重写同类别的 sort_order）
  app.post('/api/dict/reorder', async (req, reply) => {
    const b = req.body || {};
    const ids = Array.isArray(b.ids) ? b.ids.map(Number) : [];
    if (!b.category || !ids.length) return reply.code(400).send({ error: '参数不完整' });
    // 只允许重排确实属于该类别的项
    const allowed = app.db.prepare(`SELECT id FROM dict_items WHERE category=?`).all(b.category)
      .map((x) => x.id);
    const okIds = ids.filter((id) => allowed.includes(id));
    if (okIds.length !== ids.length) return reply.code(400).send({ error: '包含不属于该类别的字典项' });
    const upd = app.db.prepare(`UPDATE dict_items SET sort_order=? WHERE id=?`);
    app.db.transaction(() => { okIds.forEach((id, i) => upd.run(i, id)); })();
    return { ok: true, count: okIds.length };
  });

  // ---------- 工作台品牌图标（跨设备持久化，存服务器数据目录） ----------
  const BRAND_ICON_PATH = () => path.join(config.dataDir(), 'brand-icon.png');
  app.get('/api/settings/brand-icon', async (req, reply) => {
    const p = BRAND_ICON_PATH();
    if (!fs.existsSync(p)) return reply.code(404).send({ error: '未设置自定义图标' });
    // no-store：各端每次刷新都重取，保证跨设备看到最新图标
    return reply.type('image/png').header('Cache-Control', 'no-store').send(fs.createReadStream(p));
  });
  app.put('/api/settings/brand-icon', async (req, reply) => {
    try {
      const part = await req.file();
      if (!part) return reply.code(400).send({ error: '未收到文件' });
      const chunks = [];
      for await (const chunk of part.file) chunks.push(chunk);
      const buf = Buffer.concat(chunks);
      if (buf.length === 0) return reply.code(400).send({ error: '文件为空' });
      if (buf.length > 2 * 1024 * 1024) return reply.code(400).send({ error: '图片请控制在 2MB 以内' });
      fs.writeFileSync(BRAND_ICON_PATH(), buf);   // 直接覆盖旧图，无需清理
      return { ok: true };
    } catch (e) {
      return reply.code(500).send({ error: '上传失败：' + e.message });
    }
  });
  app.delete('/api/settings/brand-icon', async () => {
    const p = BRAND_ICON_PATH();
    if (fs.existsSync(p)) fs.unlinkSync(p);
    return { ok: true };
  });

  // 工作台自定义名称（跨设备同步，存服务器 config.json）
  app.get('/api/settings/brand-name', async () => {
    return { name: String(config.load().brandName || '').trim() };
  });
  app.put('/api/settings/brand-name', async (req, reply) => {
    const name = String((req.body || {}).name || '').trim().slice(0, 16);
    config.save({ brandName: name });
    return { ok: true, name };
  });

  // 工作台预设图标 id（跨设备同步，存 config.json）
  app.get('/api/settings/brand-icon-id', async () => {
    let id = config.load().brandIconId || 'workbench';
    if (id === 'brief') id = 'workbench';   // 旧默认 id 兼容：显示新的「工作台」主标
    return { id };
  });
  app.put('/api/settings/brand-icon-id', async (req, reply) => {
    const VALID_ICONS = ['workbench', 'case', 'book', 'star', 'chart', 'bolt', 'shield'];
    let id = String((req.body || {}).id || 'workbench');
    if (id === 'brief') id = 'workbench';
    if (!VALID_ICONS.includes(id)) id = 'workbench';
    config.save({ brandIconId: id });
    return { ok: true, id };
  });

  // 主题 + 明暗模式（跨设备同步，存 config.json）
  const VALID_THEMES = ['paper', 'apple', 'google'];
  const VALID_MODES = ['light', 'dark', 'auto'];
  const normTheme = (t) => {
    const v = String(t || '');
    const mapped = v === 'skeuo' ? 'google' : v;
    return VALID_THEMES.includes(mapped) ? mapped : 'paper';
  };
  const normMode = (m) => (VALID_MODES.includes(String(m || '')) ? String(m) : 'light');
  app.get('/api/settings/theme', async () => {
    const c = config.load();
    return { theme: normTheme(c.theme), mode: normMode(c.mode) };
  });
  app.put('/api/settings/theme', async (req, reply) => {
    const b = req.body || {};
    const patch = {};
    if (b.theme) patch.theme = normTheme(String(b.theme).slice(0, 32));
    if (b.mode && VALID_MODES.includes(b.mode)) patch.mode = b.mode;
    if (Object.keys(patch).length) config.save(patch);
    return { ok: true, ...patch };
  });

  // ---------- 附件路径配置（FR-SET-11/13） ----------
  app.get('/api/settings/attach-root', async () => {
    const cfg = config.load();
    const current = filesLib.configuredRoot();
    return { current, configured: cfg.attachRoot || '', check: filesLib.checkRoot() };
  });

  app.post('/api/settings/attach-root/check', async (req) => {
    const root = (req.body || {}).root;
    return filesLib.ensureRoot(root);
  });

  app.put('/api/settings/attach-root', async (req, reply) => {
    const root = String((req.body || {}).root || '').trim();
    if (!root) return reply.code(400).send({ error: '路径不能为空' });
    const ensure = filesLib.ensureRoot(root);
    if (!ensure.ok) return reply.code(400).send({ error: ensure.reason });
    config.save({ attachRoot: root });
    return { ok: true, root };
  });

  // 恢复默认附件目录：清空 attachRoot，回到 <dataDir>/files。
  // 解决自定义路径填错导致"源目录不可用、迁移无从搬起"的锁死（FR-SET-11 自救出口）
  app.post('/api/settings/attach-root/reset', async () => {
    config.save({ attachRoot: '' });
    filesLib.checkRoot(filesLib.defaultRoot());   // 确保默认目录存在
    return { ok: true, root: filesLib.configuredRoot() };
  });

  // ---------- 附件迁移（FR-SET-12 / AC-1.12~1.14c） ----------
  app.post('/api/settings/migrate', async (req, reply) => {
    const toRoot = (req.body || {}).to_root;
    try {
      const r = await attachMigrate.migrate(app.db, { toRoot });
      return { ok: true, ...r };
    } catch (e) {
      return reply.code(400).send({ error: '迁移失败：' + e.message });
    }
  });

  // ---------- 运行规则（可配置的状态切换约束） ----------
  app.get('/api/settings/rules', async () => {
    const rules = require('../lib/rules.js');
    return { items: rules.get(app.db) };
  });

  app.post('/api/settings/rules', async (req) => {
    const rules = require('../lib/rules.js');
    return { items: rules.save(app.db, req.body || {}) };
  });

  // ---------- 示例数据（FR-SET-09 / AC-8.5/8.6） ----------
  app.post('/api/settings/seed-demo', async () => {
    const { seedDemo } = require('../db/seed.js');
    const n = seedDemo(app.db);
    return { ok: true, seeded: n };
  });

  app.post('/api/settings/clear-demo', async () => {
    const { clearDemo } = require('../db/seed.js');
    const n = clearDemo(app.db);
    return { ok: true, cleared: n };
  });

  // ---------- 工作模块开关（总开关 + 项目台账 / 年度总结 / 费用台账 / 工作日志） ----------
  const WORK_DEFAULT = { enabled: true, projects: true, annual: true, fees: true, worklog: true };
  app.get('/api/settings/work-modules', async () => {
    return { modules: { ...WORK_DEFAULT, ...(config.load().workModules || {}) } };
  });

  app.put('/api/settings/work-modules', async (req, reply) => {
    const body = req.body || {};
    const cur = { ...WORK_DEFAULT, ...(config.load().workModules || {}) };
    const patch = {};
    ['enabled', 'projects', 'annual', 'fees', 'worklog'].forEach((k) => {
      if (typeof body[k] === 'boolean') patch[k] = body[k];
    });
    config.save({ workModules: { ...cur, ...patch } });
    return { modules: { ...WORK_DEFAULT, ...(config.load().workModules || {}) } };
  });

  // ---------- 工具分类模块开关（总开关 + 3 个子模块，导航栏显隐） ----------
  const TOOL_DEFAULT = { enabled: true, notes: true, passwords: true, links: true };
  const TOOL_KEYS = ['enabled', 'notes', 'passwords', 'links'];
  const toolModulesOf = () => {
    const saved = config.load().toolModules || {};
    const out = { ...TOOL_DEFAULT };
    TOOL_KEYS.forEach((k) => { if (typeof saved[k] === 'boolean') out[k] = saved[k]; });
    return out;
  };
  app.get('/api/settings/tool-modules', async () => {
    return { modules: toolModulesOf() };
  });

  app.put('/api/settings/tool-modules', async (req, reply) => {
    const body = req.body || {};
    const cur = toolModulesOf();
    const patch = {};
    TOOL_KEYS.forEach((k) => {
      if (typeof body[k] === 'boolean') patch[k] = body[k];
    });
    config.save({ toolModules: { ...cur, ...patch } });
    return { modules: toolModulesOf() };
  });

  // ---------- 小工具模块开关（总开关 + 5 个工具，导航栏显隐） ----------
  const MINI_DEFAULT = { enabled: true, 'mini-days': true, 'mini-rmb': true, 'mini-pomodoro': true, 'mini-cost': true };
  const MINI_KEYS = ['enabled', 'mini-days', 'mini-rmb', 'mini-pomodoro', 'mini-cost'];
  const miniModulesOf = () => {
    const saved = config.load().miniModules || {};
    const out = { ...MINI_DEFAULT };
    MINI_KEYS.forEach((k) => { if (typeof saved[k] === 'boolean') out[k] = saved[k]; });
    return out;
  };
  app.get('/api/settings/mini-modules', async () => {
    return { modules: miniModulesOf() };
  });

  app.put('/api/settings/mini-modules', async (req, reply) => {
    const body = req.body || {};
    const cur = miniModulesOf();
    const patch = {};
    MINI_KEYS.forEach((k) => { if (typeof body[k] === 'boolean') patch[k] = body[k]; });
    config.save({ miniModules: { ...cur, ...patch } });
    return { modules: miniModulesOf() };
  });

  // ---------- 顶部提醒通知条 ----------
  app.get('/api/settings/notify', async () => {
    return { notify: { ticker: true, ...(config.load().notify || {}) } };
  });

  app.put('/api/settings/notify', async (req, reply) => {
    const body = req.body || {};
    const cur = { ticker: true, ...(config.load().notify || {}) };
    if (typeof body.ticker === 'boolean') cur.ticker = body.ticker;
    config.save({ notify: cur });
    return { notify: cur };
  });

  // ---------- 家庭模块开关（总开关 + 家居 / 健康子开关） ----------
  const HOME_DEFAULT = { enabled: true, home: true, health: false, spend: true };
  app.get('/api/settings/home-modules', async () => {
    return { modules: { ...HOME_DEFAULT, ...(config.load().homeModules || {}) } };
  });

  app.put('/api/settings/home-modules', async (req, reply) => {
    const body = req.body || {};
    const cur = { ...HOME_DEFAULT, ...(config.load().homeModules || {}) };
    const patch = {};
    ['enabled', 'home', 'health', 'spend'].forEach((k) => {
      if (typeof body[k] === 'boolean') patch[k] = body[k];
    });
    config.save({ homeModules: { ...cur, ...patch } });
    return { modules: { ...HOME_DEFAULT, ...(config.load().homeModules || {}) } };
  });

  // ---------- 生活模块开关（总开关 + 超级日历 / 健身 / 休闲娱乐） ----------
  const LIFE_DEFAULT = { enabled: true, 'super-calendar': true, fitness: true, leisure: true };
  app.get('/api/settings/life-modules', async () => {
    return { modules: { ...LIFE_DEFAULT, ...(config.load().lifeModules || {}) } };
  });

  app.put('/api/settings/life-modules', async (req, reply) => {
    const body = req.body || {};
    const cur = { ...LIFE_DEFAULT, ...(config.load().lifeModules || {}) };
    const patch = {};
    ['enabled', 'super-calendar', 'fitness', 'leisure'].forEach((k) => {
      if (typeof body[k] === 'boolean') patch[k] = body[k];
    });
    config.save({ lifeModules: { ...cur, ...patch } });
    return { modules: { ...LIFE_DEFAULT, ...(config.load().lifeModules || {}) } };
  });

  // ---------- 左侧导航分组排序（工作 / 数据资料库 / 小工具 / 生活 / 家庭） ----------
  const NAV_KEYS = ['work', 'tool', 'mini', 'life', 'family'];
  const navOrderOf = () => {
    const saved = config.load().navOrder;
    const order = Array.isArray(saved) ? saved.filter((k) => NAV_KEYS.includes(k)) : [];
    // 补上缺失的分组并按默认顺序兜底，保证永远返回完整的 5 项
    NAV_KEYS.forEach((k) => { if (!order.includes(k)) order.push(k); });
    return order;
  };
  app.get('/api/settings/nav-order', async () => ({ order: navOrderOf() }));
  app.put('/api/settings/nav-order', async (req, reply) => {
    const body = req.body || {};
    const input = Array.isArray(body.order) ? body.order : null;
    if (!input) return reply.code(400).send({ error: '缺少排序数组' });
    const order = input.filter((k) => NAV_KEYS.includes(k));
    // 必须且只能包含 4 个分组，避免排序数据残缺导致导航项丢失
    if (order.length !== NAV_KEYS.length || new Set(order).size !== NAV_KEYS.length) {
      return reply.code(400).send({ error: '排序需包含工作 / 数据资料库 / 小工具 / 生活 / 家庭各一次' });
    }
    config.save({ navOrder: order });
    return { order };
  });

  // ---------- 分组内子项排序（日常 / 工作 / 工具 / 生活 / 家庭） ----------
  const NAV_ITEM_KEYS = {
    day: ['home', 'plan'],
    work: ['projects', 'annual', 'fees', 'worklog'],
    tool: ['notes', 'passwords', 'links'],
    mini: ['mini-days', 'mini-rmb', 'mini-pomodoro', 'mini-cost'],
    life: ['super-calendar', 'fitness', 'leisure'],
    family: ['family-dashboard', 'family-home', 'family-spend', 'health'],
  };
  const navItemsOf = () => {
    const saved = config.load().navItems || {};
    const out = {};
    Object.keys(NAV_ITEM_KEYS).forEach((g) => {
      const known = NAV_ITEM_KEYS[g];
      const arr = Array.isArray(saved[g]) ? saved[g].filter((k) => known.includes(k)) : [];
      known.forEach((k, i) => {
        if (arr.includes(k)) return;
        let pos = arr.length;
        for (let j = i + 1; j < known.length; j++) {
          const idx = arr.indexOf(known[j]);
          if (idx >= 0) { pos = idx; break; }
        }
        arr.splice(pos, 0, k);
      });
      out[g] = arr;
    });
    return out;
  };
  app.get('/api/settings/nav-items', async () => ({ items: navItemsOf() }));
  app.put('/api/settings/nav-items', async (req, reply) => {
    const input = (req.body || {}).items;
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return reply.code(400).send({ error: '缺少排序数据' });
    }
    const out = {};
    for (const g of Object.keys(NAV_ITEM_KEYS)) {
      const known = NAV_ITEM_KEYS[g];
      const arr = Array.isArray(input[g]) ? input[g].filter((k) => known.includes(k)) : [];
      if (arr.length !== known.length || new Set(arr).size !== known.length) {
        return reply.code(400).send({ error: `「${g}」的排序需包含全部子项各一次` });
      }
      out[g] = arr;
    }
    config.save({ navItems: out });
    return { items: out };
  });

  // ---------- 安全设置（登录失败锁定开关） ----------
  app.get('/api/settings/security', async () => {
    return { securityLock: config.load().securityLock !== false };
  });

  app.put('/api/settings/security', async (req, reply) => {
    const body = req.body || {};
    if (typeof body.securityLock === 'boolean') {
      config.save({ securityLock: body.securityLock });
    }
    return { securityLock: config.load().securityLock !== false };
  });

  // ---------- API 令牌（X-API-Key 认证） ----------
  // 只允许 cookie 会话管理：API 令牌自身不能签发/吊销别的令牌，防止提权
  const isApiTokenCaller = (req) => !!(req.session && req.session.via === 'api_token');

  app.get('/api/settings/api-tokens', async (req, reply) => {
    if (isApiTokenCaller(req)) return reply.code(403).send({ error: 'API 令牌不能管理令牌' });
    const items = app.db.prepare(`SELECT id,name,scopes,created_at,last_used_at,revoked_at
      FROM api_tokens ORDER BY (revoked_at IS NULL) DESC, id DESC`).all();
    return { items };
  });

  app.post('/api/settings/api-tokens', async (req, reply) => {
    if (isApiTokenCaller(req)) return reply.code(403).send({ error: 'API 令牌不能管理令牌' });
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const scopes = String(body.scopes || 'read');
    if (!name) return reply.code(400).send({ error: '请填写令牌名称' });
    if (name.length > 40) return reply.code(400).send({ error: '名称最长 40 个字' });
    if (!apiTokenLib.ALLOWED_SCOPES.includes(scopes)) {
      return reply.code(400).send({ error: '权限只能是 read 或 read,write' });
    }
    // 明文只在这里生成并返回一次，库里只写哈希
    const token = apiTokenLib.newToken();
    const info = app.db.prepare(`INSERT INTO api_tokens(name,token_hash,scopes,created_at) VALUES(?,?,?,?)`)
      .run(name, apiTokenLib.hashToken(token), scopes, d.nowStr());
    const id = Number(info.lastInsertRowid);
    activity.log(app.db, null, 'api_token.create', JSON.stringify({ id, name, scopes }));
    return { id, token };
  });

  app.delete('/api/settings/api-tokens/:id', async (req, reply) => {
    if (isApiTokenCaller(req)) return reply.code(403).send({ error: 'API 令牌不能管理令牌' });
    const id = Number(req.params.id);
    const row = app.db.prepare(`SELECT * FROM api_tokens WHERE id=?`).get(id);
    if (!row) return reply.code(404).send({ error: '令牌不存在' });
    // 软吊销：保留记录，不物理删除
    if (!row.revoked_at) {
      app.db.prepare(`UPDATE api_tokens SET revoked_at=? WHERE id=?`).run(d.nowStr(), id);
      activity.log(app.db, null, 'api_token.revoke', JSON.stringify({ id, name: row.name, scopes: row.scopes }));
    }
    return { ok: true };
  });

  // 彻底删除：已吊销的令牌才能删，避免误删仍在生效的令牌
  app.delete('/api/settings/api-tokens/:id/purge', async (req, reply) => {
    if (isApiTokenCaller(req)) return reply.code(403).send({ error: 'API 令牌不能管理令牌' });
    const id = Number(req.params.id);
    const row = app.db.prepare(`SELECT * FROM api_tokens WHERE id=?`).get(id);
    if (!row) return reply.code(404).send({ error: '令牌不存在' });
    if (!row.revoked_at) return reply.code(400).send({ error: '请先吊销再删除' });
    app.db.prepare(`DELETE FROM api_tokens WHERE id=?`).run(id);
    activity.log(app.db, null, 'api_token.delete', JSON.stringify({ id, name: row.name, scopes: row.scopes }));
    return { ok: true };
  });
};

module.exports = { routes };
