'use strict';

// 数据导入路由（FR-IMP-*，AC-10.x）
// 四步：下载模板 → 上传 → 校验预览(不写库) → 确认导入

const path = require('node:path');
const imp = require('../lib/import.js');
const backup = require('../lib/backup.js');
const d = require('../lib/date.js');
const auth = require('../lib/auth.js');
const config = require('../config.js');

const routes = async (app) => {
  // 下载模板（FR-IMP-01 / AC-10.1）
  app.get('/api/import/template', async (req, reply) => {
    const buf = await imp.buildTemplate(app.db);
    reply.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', 'attachment; filename="zaojia-import-template.xlsx"');
    return reply.send(buf);
  });

  // 上传 + 解析 + 校验预览（FR-IMP-02/03，不写库）
  app.post('/api/import/preview', async (req, reply) => {
    let buffer = null;
    try {
      const part = await req.file();
      const chunks = [];
      for await (const c of part.file) chunks.push(c);
      buffer = Buffer.concat(chunks);
    } catch { return reply.code(400).send({ error: '读取文件失败' }); }
    if (buffer.length > 10 * 1024 * 1024) return reply.code(413).send({ error: '文件不超过 10MB' });

    const ext = path.extname(req.query.name || (req.headers['x-filename'] || '')).toLowerCase();
    let parsed;
    try {
      if (ext === '.csv') parsed = imp.readCsv(buffer);
      else parsed = await imp.readWorkbook(buffer);
    } catch (e) {
      return reply.code(400).send({ error: '无法解析文件，请使用下载的模板格式' });
    }
    if (!parsed.projects.length) return reply.code(400).send({ error: '未读到任何项目行' });

    const addNewDicts = req.query.addNewDicts === '1';
    const v = imp.validate(app.db, parsed, { addNewDicts });
    // 子表关联检查：项目编号/名称在主表找不到 -> 该子表行报错
    const projKeys = new Set(v.rows.map((r) => r.data.code).filter(Boolean));
    const projNames = new Set(v.rows.map((r) => r.data.name).filter(Boolean));
    const subErrors = [];
    for (const [sheet, arr] of [['进度节点', parsed.stages], ['联系人', parsed.contacts], ['其他专业经办', parsed.handlers], ['资料清单', parsed.docs]]) {
      arr.forEach((s, i) => {
        const byCode = s['项目编号'] && projKeys.has(s['项目编号']);
        const byName = s['项目名称'] && projNames.has(s['项目名称']);
        if (!byCode && !byName) subErrors.push({ sheet, row: i + 2, reason: '关联的项目编号/名称在主表中不存在' });
      });
    }

    const okRows = v.rows.filter((r) => r.errors.length === 0).length;
    const badRows = v.rows.filter((r) => r.errors.length > 0).length;
    return {
      total: v.rows.length, okRows, badRows,
      errors: v.rows.filter((r) => r.errors.length).map((r) => ({ row: r.row, errors: r.errors })),
      subErrors,
      newDicts: v.newDicts,
      allValid: v.ok && subErrors.length === 0,
      fileName: req.query.name || '',
      // 归一化结果回传，供 confirm 直接写入（避免二次解析）
      rows: v.rows.filter((r) => r.errors.length === 0).map((r) => ({ row: r.row, data: r.data })),
      subSheets: {
        stages: parsed.stages, contacts: parsed.contacts,
        handlers: parsed.handlers, docs: parsed.docs,
        newDicts: v.newDicts, fileName: req.query.name || '',
      },
    };
  });

  // 确认导入（FR-IMP-06/07/08，AC-10.11 自动备份）
  app.post('/api/import/confirm', async (req, reply) => {
    const b = req.body || {};
    const rows = b.rows;
    const subSheets = b.subSheets || {};
    if (!Array.isArray(rows) || rows.length === 0) return reply.code(400).send({ error: '无可导入的行' });

    // 导入前自动备份（AC-10.11）
    await backup.createBackup(app.db, { label: 'before-import' }).catch(() => {});

    let result;
    try {
      result = imp.doImport(app.db, { rows, subSheets, duplicateStrategy: b.duplicateStrategy || 'skip', addNewDicts: b.addNewDicts === true });
    } catch (e) {
      return reply.code(500).send({ error: '导入失败，已回滚：' + e.message });
    }
    return { ok: true, ...result };
  });

  // 导入记录 + 撤销（FR-IMP-09/10，AC-10.12/10.13）
  app.get('/api/import/batches', async () => {
    const rows = app.db.prepare(`SELECT * FROM import_batches ORDER BY id DESC`).all();
    return { items: rows.map((r) => ({ ...r, revoked: !!r.revoked_at })) };
  });

  app.post('/api/import/batches/:no/revoke', async (req, reply) => {
    // 4a：撤销需验证密码，防误触
    const { password } = req.body || {};
    if (!auth.verifyPassword(String(password || ''), config.load().passwordHash)) {
      return reply.code(403).send({ error: '密码不正确，无法撤销' });
    }
    const no = req.params.no;
    const batch = app.db.prepare(`SELECT * FROM import_batches WHERE batch_no=?`).get(no);
    if (!batch) return reply.code(404).send({ error: '批次不存在' });
    if (batch.revoked_at) return reply.code(400).send({ error: '该批次已撤销' });
    const n = app.db.prepare(`UPDATE projects SET deleted_at=? WHERE import_batch=? AND deleted_at IS NULL`).run(d.nowStr(), no).changes;
    app.db.prepare(`UPDATE import_batches SET revoked_at=? WHERE batch_no=?`).run(d.nowStr(), no);
    return { ok: true, revoked: n };
  });
};

module.exports = { routes };
