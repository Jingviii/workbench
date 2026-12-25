'use strict';

// 工具·书签管理器
// - link_folders  文件夹（预置 id=1 为「全部」）
// - links         书签（folder_id 指向文件夹，可空）

const d = require('../lib/date.js');

const routes = async (app) => {
  // ---- 文件夹 ----
  app.get('/api/links/folders', async () => {
    return { items: app.db.prepare(`SELECT * FROM link_folders ORDER BY sort_order, id`).all() };
  });

  app.post('/api/links/folders', async (req, reply) => {
    const name = String(req.body?.name || '').trim();
    if (!name) return reply.code(400).send({ error: '文件夹名称必填' });
    if (name === '全部') return reply.code(400).send({ error: '「全部」为保留名称' });
    const max = app.db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM link_folders`).get().m;
    const info = app.db.prepare(`INSERT INTO link_folders(name,sort_order,created_at) VALUES(?,?,?)`)
      .run(name, max + 1, d.nowStr());
    reply.code(201).send(app.db.prepare(`SELECT * FROM link_folders WHERE id=?`).get(info.lastInsertRowid));
  });

  app.put('/api/links/folders/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (id === 1) return reply.code(400).send({ error: '「全部」文件夹不可修改' });
    const name = String(req.body?.name || '').trim();
    if (!name) return reply.code(400).send({ error: '文件夹名称必填' });
    if (name === '全部') return reply.code(400).send({ error: '「全部」为保留名称' });
    app.db.prepare(`UPDATE link_folders SET name=? WHERE id=?`).run(name, id);
    return app.db.prepare(`SELECT * FROM link_folders WHERE id=?`).get(id);
  });

  app.post('/api/links/folders/reorder', async (req, reply) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : [];
    const existing = app.db.prepare(`SELECT id FROM link_folders WHERE id!=1 ORDER BY sort_order, id`).all().map((r) => r.id);
    if (ids.length !== existing.length || new Set(ids).size !== ids.length || ids.some((id) => !existing.includes(id))) {
      return reply.code(400).send({ error: '排序需包含全部自定义文件夹各一次' });
    }
    const upd = app.db.prepare(`UPDATE link_folders SET sort_order=? WHERE id=?`);
    app.db.transaction(() => { ids.forEach((id, i) => upd.run(i + 1, id)); })();
    return { ok: true, ids };
  });

  app.delete('/api/links/folders/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (id === 1) return reply.code(400).send({ error: '「全部」文件夹不可删除' });
    app.db.prepare(`UPDATE links SET folder_id=1 WHERE folder_id=?`).run(id);
    app.db.prepare(`DELETE FROM link_folders WHERE id=?`).run(id);
    return { ok: true };
  });

  // ---- 书签 ----
  app.get('/api/links', async (req) => {
    const { folder_id, q } = req.query;
    const db = app.db;
    const where = [`l.deleted_at IS NULL`];
    const par = [];
    if (folder_id) {
      if (String(folder_id) === '1') {
        // 全部文件夹：返回所有
      } else {
        where.push(`l.folder_id=?`);
        par.push(Number(folder_id));
      }
    }
    const rows = db.prepare(
      `SELECT l.*, f.name AS folder_name FROM links l
       LEFT JOIN link_folders f ON l.folder_id=f.id
       WHERE ${where.join(' AND ')} ORDER BY l.pinned DESC, l.created_at DESC`
    ).all(...par);
    return { items: q
      ? rows.filter((r) => {
          const kw = String(q).toLowerCase();
          return String(r.name || '').toLowerCase().includes(kw) || String(r.url || '').toLowerCase().includes(kw);
        })
      : rows
    };
  });

  app.post('/api/links', async (req, reply) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const url = String(b.url || '').trim();
    if (!name) return reply.code(400).send({ error: '名称必填' });
    if (!url) return reply.code(400).send({ error: '网址必填' });
    const fid = b.folder_id ? Number(b.folder_id) : 1;
    const info = app.db.prepare(`INSERT INTO links(folder_id,name,url,icon,pinned,created_at) VALUES(?,?,?,?,?,?)`)
      .run(fid, name, url, b.icon || null, b.pinned ? 1 : 0, d.nowStr());
    reply.code(201).send(app.db.prepare(`SELECT * FROM links WHERE id=?`).get(info.lastInsertRowid));
  });

  app.put('/api/links/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    const row = app.db.prepare(`SELECT * FROM links WHERE id=? AND deleted_at IS NULL`).get(id);
    if (!row) return reply.code(404).send({ error: '书签不存在' });
    app.db.prepare(`UPDATE links SET folder_id=?, name=?, url=?, icon=?, pinned=? WHERE id=?`).run(
      b.folder_id !== undefined ? Number(b.folder_id) : row.folder_id,
      b.name !== undefined ? String(b.name) : row.name,
      b.url !== undefined ? String(b.url) : row.url,
      b.icon !== undefined ? (b.icon || null) : row.icon,
      b.pinned !== undefined ? (b.pinned ? 1 : 0) : row.pinned,
      id
    );
    return app.db.prepare(`SELECT * FROM links WHERE id=?`).get(id);
  });

  app.delete('/api/links/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const row = app.db.prepare(`SELECT id FROM links WHERE id=? AND deleted_at IS NULL`).get(id);
    if (!row) return reply.code(404).send({ error: '书签不存在' });
    app.db.prepare(`UPDATE links SET deleted_at=? WHERE id=?`).run(d.nowStr(), id);
    return { ok: true };
  });

  // ---- 导入书签（Netscape HTML 格式） ----
  app.post('/api/links/import', async (req, reply) => {
    const html = String(req.body?.html || '');
    if (!html) return reply.code(400).send({ error: '内容为空' });
    const now = d.nowStr();
    const folderMap = {}; // name -> id
    let count = 0;
    let skipped = 0;
    const existsStmt = app.db.prepare(`SELECT 1 FROM links WHERE url=? AND deleted_at IS NULL LIMIT 1`);
    const getFolderId = (name) => {
      if (folderMap[name]) return folderMap[name];
      const max = app.db.prepare(`SELECT COALESCE(MAX(sort_order),-1) m FROM link_folders`).get().m;
      const info = app.db.prepare(`INSERT INTO link_folders(name,sort_order,created_at) VALUES(?,?,?)`).run(name, max + 1, now);
      folderMap[name] = info.lastInsertRowid;
      return info.lastInsertRowid;
    };
    // 顺序扫描：依次匹配 <DL> / <H3>文件夹</H3> / <A HREF="...">名称</A> / </DL>
    // 用栈跟踪嵌套层级，保证书签归到正确文件夹
    const stack = [1]; // 根目录文件夹 id
    let pendingFolder = null; // 最近一个 H3 的文件夹 id，等待其 <DL> 出现
    const re = /<DL\b|<\/DL>|<H3[^>]*>([^<]+)<\/H3>|<A\s+HREF="([^"]+)"[^>]*>([^<]*)<\/A>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const tok = m[0];
      if (/^<DL\b/i.test(tok)) {
        // 进入新层级：若有待定文件夹，压入栈
        if (pendingFolder !== null) { stack.push(pendingFolder); pendingFolder = null; }
        else { stack.push(stack[stack.length - 1]); }
      } else if (/^<\/DL>/i.test(tok)) {
        if (stack.length > 1) stack.pop();
        pendingFolder = null;
      } else if (m[1] !== undefined) {
        pendingFolder = getFolderId(m[1].trim());
      } else if (m[2]) {
        const url = m[2];
        const name = (m[3] || url).trim();
        if (existsStmt.get(url)) { skipped++; continue; }
        app.db.prepare(`INSERT INTO links(folder_id,name,url,created_at) VALUES(?,?,?,?)`).run(stack[stack.length - 1], name, url, now);
        count++;
      }
    }
    reply.code(201).send({ count, skipped });
  });
};

module.exports = { routes };