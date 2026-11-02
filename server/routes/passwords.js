'use strict';

// 工具·密码管理器
// - passwords  密码条目（同名可多账号，accounts 存 JSON 数组 [{account,password}]）

const d = require('../lib/date.js');
const secretBox = require('../lib/secretBox.js');

function parseAccounts(raw) {
  if (Array.isArray(raw)) return raw.filter((x) => x);
  try { return JSON.parse(raw || '[]'); } catch { return []; }
}

// 库里存的是密文（enc:v1:…），对外一律给明文数组
function readAccounts(raw) {
  return parseAccounts(secretBox.decrypt(raw));
}

function withAccounts(row) {
  return row ? { ...row, accounts: readAccounts(row.accounts) } : row;
}

const routes = async (app) => {
  // 列表（可按名称/账号/网址搜索；返回分类列表）
  app.get('/api/passwords', async (req) => {
    const { q, category } = req.query;
    const db = app.db;
    const where = [`deleted_at IS NULL`];
    const par = [];
    if (category) { where.push(`category=?`); par.push(String(category)); }
    const rows = db.prepare(
      `SELECT * FROM passwords WHERE ${where.join(' AND ')} ORDER BY updated_at DESC`
    ).all(...par).map((r) => withAccounts(r));
    const filtered = q
      ? rows.filter((r) => {
          const kw = String(q).toLowerCase();
          if (String(r.name || '').toLowerCase().includes(kw)) return true;
          if (String(r.url || '').toLowerCase().includes(kw)) return true;
          return r.accounts.some((a) => String(a.username || a.account || '').toLowerCase().includes(kw)
            || String(a.label || '').toLowerCase().includes(kw)
            || String(a.remark || '').toLowerCase().includes(kw));
        })
      : rows;
    const cats = db.prepare(
      `SELECT DISTINCT category FROM passwords WHERE deleted_at IS NULL AND category IS NOT NULL AND category!='' ORDER BY category`
    ).all().map((r) => r.category);
    return { items: filtered, categories: cats };
  });

  // 新建
  app.post('/api/passwords', async (req, reply) => {
    const b = req.body || {};
    if (!b.name || !String(b.name).trim()) return reply.code(400).send({ error: '名称必填' });
    const accounts = parseAccounts(b.accounts);
    const now = d.nowStr();
    const info = app.db.prepare(
      `INSERT INTO passwords(name,category,url,remark,accounts,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`
    ).run(String(b.name).trim(), b.category || null, b.url || null, b.remark || null,
      secretBox.encrypt(JSON.stringify(accounts)), now, now);
    return reply.code(201).send(withAccounts(app.db.prepare(`SELECT * FROM passwords WHERE id=?`).get(info.lastInsertRowid)));
  });

  // 更新
  app.put('/api/passwords/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    const row = app.db.prepare(`SELECT * FROM passwords WHERE id=? AND deleted_at IS NULL`).get(id);
    if (!row) return reply.code(404).send({ error: '记录不存在' });
    const accounts = b.accounts !== undefined ? parseAccounts(b.accounts) : readAccounts(row.accounts);
    app.db.prepare(
      `UPDATE passwords SET name=?, category=?, url=?, remark=?, accounts=?, updated_at=? WHERE id=?`
    ).run(
      b.name !== undefined ? String(b.name) : row.name,
      b.category !== undefined ? (b.category || null) : row.category,
      b.url !== undefined ? (b.url || null) : row.url,
      b.remark !== undefined ? (b.remark || null) : row.remark,
      secretBox.encrypt(JSON.stringify(accounts)),
      d.nowStr(),
      id
    );
    return withAccounts(app.db.prepare(`SELECT * FROM passwords WHERE id=?`).get(id));
  });

  // 软删除
  app.delete('/api/passwords/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const row = app.db.prepare(`SELECT id FROM passwords WHERE id=? AND deleted_at IS NULL`).get(id);
    if (!row) return reply.code(404).send({ error: '记录不存在' });
    app.db.prepare(`UPDATE passwords SET deleted_at=? WHERE id=?`).run(d.nowStr(), id);
    return { ok: true };
  });
};

module.exports = { routes };