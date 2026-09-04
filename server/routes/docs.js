'use strict';

// 资料清单 / 往来记录 / 联系人 / 其他专业经办（FR-DOC-* / FR-COR-* / FR-CON-* / FR-PRJ-11）
// 通过 /api/projects/:id/... 挂到项目下

const d = require('../lib/date.js');
const m = require('../lib/money.js');
const svc = require('../lib/projectService.js');
const filesLib = require('../lib/files.js');
const activity = require('../lib/activity.js');

function hasProject(app, id) {
  return app.db.prepare(`SELECT id FROM projects WHERE id=? AND deleted_at IS NULL`).get(id);
}

const routes = async (app) => {
  // ---------- 资料清单（FR-DOC-01~04） ----------
  app.post('/api/projects/:id/docs', async (req, reply) => {
    const id = Number(req.params.id);
    if (!hasProject(app, id)) return reply.code(404).send({ error: '项目不存在' });
    const b = req.body || {};
    if (!b.name || !String(b.name).trim()) return reply.code(400).send({ error: '资料名称必填' });
    const max = app.db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM doc_items WHERE project_id=?`).get(id).m;
    const r = app.db.prepare(`INSERT INTO doc_items(project_id,name,is_required,received,sort_order)
                              VALUES(?,?,?,?,?)`).run(id, b.name.trim(), b.is_required === false ? 0 : 1, b.received ? 1 : 0, max + 1);
    return { id: Number(r.lastInsertRowid) };
  });

  app.patch('/api/docs/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const doc = app.db.prepare(`SELECT * FROM doc_items WHERE id=?`).get(id);
    if (!doc) return reply.code(404).send({ error: '资料项不存在' });
    const b = req.body || {};
    const next = {
      name: b.name !== undefined ? String(b.name).trim() : doc.name,
      is_required: b.is_required !== undefined ? (b.is_required ? 1 : 0) : doc.is_required,
      received: b.received !== undefined ? (b.received ? 1 : 0) : doc.received,
      received_date: b.received !== undefined ? (b.received ? (doc.received_date || d.today()) : null) : doc.received_date,
      from_whom: b.from_whom !== undefined ? b.from_whom : doc.from_whom,
      remark: b.remark !== undefined ? b.remark : doc.remark,
    };
    app.db.prepare(`UPDATE doc_items SET name=?,is_required=?,received=?,received_date=?,from_whom=?,remark=? WHERE id=?`)
      .run(next.name, next.is_required, next.received, next.received_date, next.from_whom, next.remark, id);
    return { ok: true };
  });

  app.delete('/api/docs/:id', async (req, reply) => {
    const id = Number(req.params.id);
    app.db.prepare(`DELETE FROM doc_items WHERE id=?`).run(id);
    return { ok: true };
  });

  // 套用资料模板（FR-DOC-03 / AC-5.1）
  app.post('/api/projects/:id/docs/apply-template', async (req, reply) => {
    const id = Number(req.params.id);
    const p = app.db.prepare(`SELECT * FROM projects WHERE id=?`).get(id);
    if (!p || p.deleted_at) return reply.code(404).send({ error: '项目不存在' });
    const n = svc.applyDocTemplate(app.db, id, p.project_type);
    return { ok: true, applied: n };
  });

  // 缺件汇总（FR-DOC-05）
  app.get('/api/projects/:id/docs/missing', async (req, reply) => {
    const id = Number(req.params.id);
    const rows = app.db.prepare(`SELECT * FROM doc_items WHERE project_id=? AND is_required=1 AND received=0 ORDER BY sort_order`).all(id);
    return { items: rows };
  });

  // ---------- 往来记录（FR-COR-01/02） ----------
  app.post('/api/projects/:id/correspondences', async (req, reply) => {
    const id = Number(req.params.id);
    if (!hasProject(app, id)) return reply.code(404).send({ error: '项目不存在' });
    const b = req.body || {};
    if (!b.summary || !String(b.summary).trim()) return reply.code(400).send({ error: '内容摘要必填' });
    const r = app.db.prepare(`INSERT INTO correspondences(project_id,occur_at,direction,channel,counterpart,summary,need_reply)
                              VALUES(?,?,?,?,?,?,?)`)
      .run(id, b.occur_at || d.nowStr(), b.direction || null, b.channel || null, b.counterpart || null, b.summary.trim(), b.need_reply ? 1 : 0);
    activity.log(app.db, id, 'correspondence', '新增往来记录');
    return { id: Number(r.lastInsertRowid) };
  });

  app.patch('/api/correspondences/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const c = app.db.prepare(`SELECT * FROM correspondences WHERE id=?`).get(id);
    if (!c) return reply.code(404).send({ error: '记录不存在' });
    const b = req.body || {};
    app.db.prepare(`UPDATE correspondences SET occur_at=?,direction=?,channel=?,counterpart=?,summary=?,need_reply=? WHERE id=?`)
      .run(b.occur_at ?? c.occur_at, b.direction ?? c.direction, b.channel ?? c.channel, b.counterpart ?? c.counterpart,
        (b.summary ?? c.summary).trim(), (b.need_reply ?? c.need_reply) ? 1 : 0, id);
    return { ok: true };
  });

  app.delete('/api/correspondences/:id', async (req, reply) => {
    // 截图随记录一并清除（外键已级联删记录，这里清理磁盘文件）
    const imgs = app.db.prepare(`SELECT * FROM correspondence_images WHERE correspondence_id=?`).all(Number(req.params.id));
    for (const im of imgs) filesLib.deleteFile(im.stored_path);
    app.db.prepare(`DELETE FROM correspondences WHERE id=?`).run(Number(req.params.id));
    return { ok: true };
  });

  // ---------- 往来截图（FR-COR 多图，支持粘贴/选择多张） ----------
  app.post('/api/correspondences/:id/images', async (req, reply) => {
    const cid = Number(req.params.id);
    const cor = app.db.prepare(`SELECT * FROM correspondences WHERE id=?`).get(cid);
    if (!cor) return reply.code(404).send({ error: '往来记录不存在' });
    const chk = filesLib.checkRoot();
    if (!chk.ok) return reply.code(503).send({ error: '附件目录不可用：' + chk.reason });

    const results = [];
    for await (const part of req.parts()) {
      if (part.type !== 'file') continue;
      const v = filesLib.validateUpload({ filename: part.filename, size: 0 });
      if (!v.ok) { part.file.resume(); results.push({ error: v.reason }); continue; }

      const chunks = [];
      for await (const chunk of part.file) chunks.push(chunk);
      const buf = Buffer.concat(chunks);
      if (buf.length > filesLib.MAX_SIZE) { results.push({ error: '单张截图不超过 50MB' }); continue; }

      const fileId = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const rel = filesLib.relativePath(cor.project_id, d.today(), fileId, part.filename);
      filesLib.writeFileAtomic(filesLib.absolute(rel), buf);
      const r = app.db.prepare(`INSERT INTO correspondence_images(correspondence_id,file_name,stored_path,file_size,uploaded_at)
                                VALUES(?,?,?,?,?)`).run(cid, part.filename, rel, buf.length, d.nowStr());
      results.push({ id: Number(r.lastInsertRowid), file_name: part.filename, file_size: buf.length });
    }
    return { results };
  });

  app.get('/api/correspondence-images/:id/raw', async (req, reply) => {
    const id = Number(req.params.id);
    const im = app.db.prepare(`SELECT * FROM correspondence_images WHERE id=?`).get(id);
    if (!im) return reply.code(404).send({ error: '截图不存在' });
    const abs = filesLib.absolute(im.stored_path);
    if (!require('node:fs').existsSync(abs)) return reply.code(404).send({ error: '文件已丢失' });
    reply.type(filesLib.contentTypeOf(im.file_name))
      .header('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(im.file_name)}`);
    return reply.send(require('node:fs').createReadStream(abs));
  });

  app.delete('/api/correspondence-images/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const im = app.db.prepare(`SELECT * FROM correspondence_images WHERE id=?`).get(id);
    if (!im) return reply.code(404).send({ error: '截图不存在' });
    filesLib.deleteFile(im.stored_path);
    app.db.prepare(`DELETE FROM correspondence_images WHERE id=?`).run(id);
    return { ok: true };
  });

  // ---------- 联系人（FR-CON-01 / AC-5.4） ----------
  app.post('/api/projects/:id/contacts', async (req, reply) => {
    const id = Number(req.params.id);
    if (!hasProject(app, id)) return reply.code(404).send({ error: '项目不存在' });
    const b = req.body || {};
    if (!b.name || !String(b.name).trim()) return reply.code(400).send({ error: '姓名必填' });
    const r = app.db.prepare(`INSERT INTO contacts(project_id,name,unit,role,phone,wechat,email) VALUES(?,?,?,?,?,?,?)`)
      .run(id, b.name.trim(), b.unit || null, b.role || null, b.phone || null, b.wechat || null, b.email || null);
    return { id: Number(r.lastInsertRowid) };
  });

  app.patch('/api/contacts/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const c = app.db.prepare(`SELECT * FROM contacts WHERE id=?`).get(id);
    if (!c) return reply.code(404).send({ error: '联系人不存在' });
    const b = req.body || {};
    app.db.prepare(`UPDATE contacts SET name=?,unit=?,role=?,phone=?,wechat=?,email=? WHERE id=?`)
      .run((b.name ?? c.name).trim(), b.unit ?? c.unit, b.role ?? c.role, b.phone ?? c.phone, b.wechat ?? c.wechat, b.email ?? c.email, id);
    return { ok: true };
  });

  app.delete('/api/contacts/:id', async (req, reply) => {
    app.db.prepare(`DELETE FROM contacts WHERE id=?`).run(Number(req.params.id));
    return { ok: true };
  });

  // ---------- 其他专业经办（FR-PRJ-11 / DET-07，AC-4.15~4.20） ----------
  app.post('/api/projects/:id/handlers', async (req, reply) => {
    const id = Number(req.params.id);
    if (!hasProject(app, id)) return reply.code(404).send({ error: '项目不存在' });
    const b = req.body || {};
    if (!b.handler_name || !String(b.handler_name).trim()) return reply.code(400).send({ error: '经办人姓名必填' });
    const max = app.db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM other_handlers WHERE project_id=?`).get(id).m;
    const r = app.db.prepare(`INSERT INTO other_handlers(project_id,major_type,handler_name,amount_cents,remark,sort_order)
                              VALUES(?,?,?,?,?,?)`).run(id, b.major_type || null, b.handler_name.trim(),
                              m.parseYuan(b.amount) , b.remark || null, max + 1);
    return { id: Number(r.lastInsertRowid) };
  });

  app.patch('/api/handlers/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const h = app.db.prepare(`SELECT * FROM other_handlers WHERE id=?`).get(id);
    if (!h) return reply.code(404).send({ error: '经办人不存在' });
    const b = req.body || {};
    app.db.prepare(`UPDATE other_handlers SET major_type=?,handler_name=?,amount_cents=?,remark=? WHERE id=?`)
      .run(b.major_type ?? h.major_type, (b.handler_name ?? h.handler_name).trim(),
        b.amount !== undefined ? m.parseYuan(b.amount) : h.amount_cents, b.remark ?? h.remark, id);
    return { ok: true };
  });

  app.delete('/api/handlers/:id', async (req, reply) => {
    app.db.prepare(`DELETE FROM other_handlers WHERE id=?`).run(Number(req.params.id));
    return { ok: true };
  });
};

module.exports = { routes };
