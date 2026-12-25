'use strict';

// 扫描件（FR-ATT-* / AC-6.6~6.12）
// 存储相对路径；上传校验类型/大小；预览 inline

const fs = require('node:fs');
const path = require('node:path');
const d = require('../lib/date.js');
const filesLib = require('../lib/files.js');
const activity = require('../lib/activity.js');

// 附件上传：任意文件类型，不限制扩展名
const CONTENT_TYPE = filesLib.contentTypeOf;

const routes = async (app) => {
  app.post('/api/projects/:id/attachments', async (req, reply) => {
    const id = Number(req.params.id);
    const p = app.db.prepare(`SELECT * FROM projects WHERE id=? AND deleted_at IS NULL`).get(id);
    if (!p) return reply.code(404).send({ error: '项目不存在' });

    const chk = filesLib.checkRoot();
    if (!chk.ok) return reply.code(503).send({ error: '附件目录不可用：' + chk.reason });

    const results = [];
    for await (const part of req.parts()) {
      if (part.type !== 'file') continue;
      const v = filesLib.validateUpload({ filename: part.filename });
      if (!v.ok) { part.file.resume(); results.push({ error: v.reason }); continue; }

      const fileId = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const rel = filesLib.relativePath(id, d.today(), fileId, part.filename);
      const abs = filesLib.absolute(rel);
      // 流式写盘（大文件不整块进内存），写后校验失控超限量则删除
      const size = await filesLib.streamToFile(part.file, abs);
      if (size > filesLib.MAX_SIZE) {
        fs.unlinkSync(abs);
        results.push({ error: '附件过大' });
        continue;
      }

      const r = app.db.prepare(`INSERT INTO attachments(project_id,file_name,stored_path,file_size,file_type,category,uploaded_at)
                                VALUES(?,?,?,?,?,?,?)`)
        .run(id, part.filename, rel, size, v.ext.slice(1), '其他', d.nowStr());
      results.push({ id: Number(r.lastInsertRowid), file_name: part.filename, file_size: size });
    }
    for (const r of results) {
      if (r && r.id) {
        activity.log(app.db, id, 'upload', `上传附件「${String(r.file_name || '').slice(0, 50)}」`,
          { mergeKey: `attach:${r.id}`, mergeSec: activity.MERGE_SEC });
      }
    }
    return { results };
  });

  // 预览 / 下载（FR-ATT-02/03）
  app.get('/api/attachments/:id/raw', async (req, reply) => {
    const id = Number(req.params.id);
    const a = app.db.prepare(`SELECT * FROM attachments WHERE id=?`).get(id);
    if (!a) return reply.code(404).send({ error: '附件不存在' });
    const abs = filesLib.absolute(a.stored_path);
    if (!fs.existsSync(abs)) return reply.code(404).send({ error: '文件已丢失' });
    const ct = CONTENT_TYPE(a.file_name);
    // 非图片/PDF 一律走下载，避免浏览器直接渲染乱码或执行风险文件
    const canInline = /^(image\/|application\/pdf|text\/plain)/.test(ct);
    const disposition = (req.query.download === '1' || !canInline) ? 'attachment' : 'inline';
    reply.type(ct).header('Content-Disposition',
      `${disposition}; filename*=UTF-8''${encodeURIComponent(a.file_name)}`);
    return reply.send(fs.createReadStream(abs));
  });

  // 重命名 / 分类（FR-ATT-03/04）
  app.patch('/api/attachments/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const a = app.db.prepare(`SELECT * FROM attachments WHERE id=?`).get(id);
    if (!a) return reply.code(404).send({ error: '附件不存在' });
    const b = req.body || {};
    const name = b.file_name !== undefined ? filesLib.sanitizeName(b.file_name) : a.file_name;
    const category = b.category ?? a.category;
    app.db.prepare(`UPDATE attachments SET file_name=?, category=? WHERE id=?`)
      .run(name, category, id);
    const parts = [];
    if (name !== a.file_name) parts.push(`改名为「${String(name).slice(0, 50)}」`);
    if (category !== a.category) parts.push(`分类 ${category || '清空'}`);
    if (parts.length) {
      activity.log(app.db, a.project_id, 'upload', `修改附件「${String(a.file_name || '').slice(0, 50)}」：${parts.join('、')}`,
        { mergeKey: `attach:${id}`, mergeSec: activity.MERGE_SEC });
    }
    return { ok: true, file_name: name };
  });

  // 删除（FR-ATT-03 / AC-6.12）
  app.delete('/api/attachments/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const a = app.db.prepare(`SELECT * FROM attachments WHERE id=?`).get(id);
    if (!a) return reply.code(404).send({ error: '附件不存在' });
    filesLib.deleteFile(a.stored_path);
    app.db.prepare(`DELETE FROM attachments WHERE id=?`).run(id);
    activity.log(app.db, a.project_id, 'upload', `删除附件「${String(a.file_name || '').slice(0, 50)}」`,
      { mergeKey: `attach:${id}`, mergeSec: activity.MERGE_SEC });
    return { ok: true };
  });
};

module.exports = { routes };
