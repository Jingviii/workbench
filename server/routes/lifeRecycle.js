'use strict';

// 生活模块回收站：已删除的生活数据（超级日历事件 / 健身计划 / 出游 / 奖励）汇总与还原

const TYPE_TABLE = { event: 'life_events', plan: 'fitness_plans', trip: 'leisure_trips', reward: 'leisure_rewards', body: 'body_records' };
const TYPE_LABEL = { event: '事件', plan: '健身计划', trip: '出游', reward: '奖励', body: '身体数据' };

const routes = async (app) => {
  app.get('/api/life/recycle', async () => {
    const items = [];
    app.db.prepare(`SELECT id,title FROM life_events WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`).all()
      .forEach((r) => items.push({ type: 'event', id: r.id, label: r.title }));
    app.db.prepare(`SELECT id,name FROM fitness_plans WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`).all()
      .forEach((r) => items.push({ type: 'plan', id: r.id, label: r.name }));
    app.db.prepare(`SELECT id,title FROM leisure_trips WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`).all()
      .forEach((r) => items.push({ type: 'trip', id: r.id, label: r.title }));
    app.db.prepare(`SELECT id,condition_txt,reward FROM leisure_rewards WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`).all()
      .forEach((r) => items.push({ type: 'reward', id: r.id, label: `${r.condition_txt} · ${r.reward}` }));
    app.db.prepare(`SELECT id,record_date FROM body_records WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`).all()
      .forEach((r) => items.push({ type: 'body', id: r.id, label: `身体数据 ${r.record_date}` }));
    return { items: items.map((x) => ({ ...x, typeLabel: TYPE_LABEL[x.type] || x.type })) };
  });

  app.post('/api/life/recycle/:type/:id/restore', async (req, reply) => {
    const type = String(req.params.type);
    const id = Number(req.params.id);
    const table = TYPE_TABLE[type];
    if (!table) return reply.code(400).send({ error: '未知类型' });
    app.db.prepare(`UPDATE ${table} SET deleted_at=NULL WHERE id=?`).run(id);
    return { ok: true };
  });

  // 清空生活回收站：彻底删除所有已删的生活数据
  app.post('/api/life/recycle/clear', async () => {
    let cleared = 0;
    for (const table of new Set(Object.values(TYPE_TABLE))) {
      cleared += app.db.prepare(`SELECT COUNT(*) c FROM ${table} WHERE deleted_at IS NOT NULL`).get().c;
      app.db.prepare(`DELETE FROM ${table} WHERE deleted_at IS NOT NULL`).run();
    }
    return { ok: true, cleared };
  });
};

module.exports = { routes };