'use strict';

// 工具·个人知识库（Markdown 笔记）
// - kb_notes  知识库笔记（标题/正文MD/分类/标签/软删除）

const d = require('../lib/date.js');

function validate(b) {
  if (b.title != null && String(b.title).length > 200) return '标题不超过 200 字';
  if (b.category != null && String(b.category).length > 50) return '分类不超过 50 字';
  if (b.tags != null && String(b.tags).length > 200) return '标签不超过 200 字';
  return null;
}

const routes = async (app) => {
  // 笔记列表（可带分类/搜索过滤；返回当前分类列表）
  app.get('/api/kb/notes', async (req) => {
    const { q, category } = req.query;
    const db = app.db;
    const where = [`deleted_at IS NULL`];
    const par = [];
    if (category) { where.push(`category=?`); par.push(String(category)); }
    if (q) {
      const like = `%${String(q).replace(/[%_]/g, '\\$&')}%`;
      where.push(`(title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\')`);
      par.push(like, like, like);
    }
    const rows = db.prepare(
      `SELECT id,title,content,category,tags,pinned,created_at,updated_at FROM kb_notes
       WHERE ${where.join(' AND ')} ORDER BY pinned DESC, updated_at DESC, id DESC`
    ).all(...par);
    const cats = db.prepare(
      `SELECT DISTINCT category FROM kb_notes WHERE deleted_at IS NULL AND category IS NOT NULL AND category!='' ORDER BY category`
    ).all().map((r) => r.category);
    return { items: rows, categories: cats };
  });

  // 单条笔记
  app.get('/api/kb/notes/:id', async (req, reply) => {
    const row = app.db.prepare(`SELECT * FROM kb_notes WHERE id=? AND deleted_at IS NULL`).get(Number(req.params.id));
    if (!row) return reply.code(404).send({ error: '笔记不存在' });
    return row;
  });

  // 新建笔记
  app.post('/api/kb/notes', async (req, reply) => {
    const b = req.body || {};
    const err = validate(b);
    if (err) return reply.code(400).send({ error: err });
    const now = d.nowStr();
    const info = app.db.prepare(
      `INSERT INTO kb_notes(title,content,category,tags,pinned,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`
    ).run(String(b.title || '').trim() || '未命名笔记', b.content || '', b.category || null, b.tags || null, b.pinned ? 1 : 0, now, now);
    const row = app.db.prepare(`SELECT * FROM kb_notes WHERE id=?`).get(info.lastInsertRowid);
    reply.code(201).send(row);
  });

  // 更新笔记（标题/正文/分类/标签可部分提交）
  app.put('/api/kb/notes/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    const err = validate(b);
    if (err) return reply.code(400).send({ error: err });
    const row = app.db.prepare(`SELECT * FROM kb_notes WHERE id=? AND deleted_at IS NULL`).get(id);
    if (!row) return reply.code(404).send({ error: '笔记不存在' });
    app.db.prepare(
      `UPDATE kb_notes SET title=?, content=?, category=?, tags=?, pinned=?, updated_at=? WHERE id=?`
    ).run(
      b.title != null ? String(b.title) : row.title,
      b.content != null ? b.content : row.content,
      b.category !== undefined ? (b.category || null) : row.category,
      b.tags !== undefined ? (b.tags || null) : row.tags,
      b.pinned !== undefined ? (b.pinned ? 1 : 0) : row.pinned,
      d.nowStr(),
      id
    );
    return app.db.prepare(`SELECT * FROM kb_notes WHERE id=?`).get(id);
  });

  // 软删除笔记
  app.delete('/api/kb/notes/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const row = app.db.prepare(`SELECT id FROM kb_notes WHERE id=? AND deleted_at IS NULL`).get(id);
    if (!row) return reply.code(404).send({ error: '笔记不存在' });
    app.db.prepare(`UPDATE kb_notes SET deleted_at=? WHERE id=?`).run(d.nowStr(), id);
    return { ok: true };
  });
};

module.exports = { routes };