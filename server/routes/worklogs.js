'use strict';

// 工作日志：按日期记录（一天一篇），支持全文搜索与按日期追溯
// 同一日期再次保存为更新（不重复建篇），内容为纯文本

const d = require('../lib/date.js');

const routes = async (app) => {
  app.get('/api/worklogs', async (req) => {
    const q = String((req.query && req.query.q) || '').trim();
    let rows;
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
      rows = app.db.prepare(
        `SELECT * FROM work_logs WHERE content LIKE ? ESCAPE '\\' OR log_date LIKE ? ESCAPE '\\'
         ORDER BY log_date DESC, id DESC`
      ).all(like, like);
    } else {
      rows = app.db.prepare(`SELECT * FROM work_logs ORDER BY log_date DESC, id DESC`).all();
    }
    return { items: rows };
  });

  app.post('/api/worklogs', async (req, reply) => {
    const b = req.body || {};
    const logDate = String(b.log_date || '').trim();
    if (!d.isValidDate(logDate)) return reply.code(400).send({ error: '日期格式应为 YYYY-MM-DD' });
    const content = String(b.content || '').trim();
    if (!content) return reply.code(400).send({ error: '日志内容不能为空' });
    if (content.length > 20000) return reply.code(400).send({ error: '日志内容过长（最多 20000 字）' });
    const now = new Date().toISOString();
    const cur = app.db.prepare(`SELECT id FROM work_logs WHERE log_date=?`).get(logDate);
    if (cur) {
      app.db.prepare(`UPDATE work_logs SET content=?, updated_at=? WHERE id=?`).run(content, now, cur.id);
      return { item: app.db.prepare(`SELECT * FROM work_logs WHERE id=?`).get(cur.id), updated: true };
    }
    const info = app.db.prepare(
      `INSERT INTO work_logs(log_date, content, created_at, updated_at) VALUES(?,?,?,?)`
    ).run(logDate, content, now, now);
    return {
      item: app.db.prepare(`SELECT * FROM work_logs WHERE id=?`).get(info.lastInsertRowid),
      updated: false,
    };
  });

  app.delete('/api/worklogs/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return reply.code(400).send({ error: '无效 id' });
    const cur = app.db.prepare(`SELECT id, log_date FROM work_logs WHERE id=?`).get(id);
    if (!cur) return reply.code(404).send({ error: '日志不存在' });
    app.db.prepare(`DELETE FROM work_logs WHERE id=?`).run(id);
    return { ok: true, log_date: cur.log_date };
  });
};

module.exports = { routes };
