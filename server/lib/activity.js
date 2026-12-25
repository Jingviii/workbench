'use strict';

// 操作日志（FR-HOME-06 最近更新）

const d = require('./date.js');

function log(db, projectId, action, detail, mergeSec = 0) {
  try {
    const now = d.nowStr();
    if (mergeSec > 0) {
      // 短时间内的同类操作合并成一条：只刷新最新那条的时间，避免自动保存刷屏
      const last = db.prepare(`SELECT id, created_at FROM activity_logs
        WHERE project_id IS ? AND action=? AND detail=? ORDER BY id DESC LIMIT 1`)
        .get(projectId || null, action, detail || null);
      if (last) {
        const t = Date.parse(String(last.created_at || '').replace(' ', 'T'));
        const diff = Date.now() - t;
        if (Number.isFinite(t) && diff >= 0 && diff < mergeSec * 1000) {
          db.prepare(`UPDATE activity_logs SET created_at=? WHERE id=?`).run(now, last.id);
          return;
        }
      }
    }
    db.prepare(`INSERT INTO activity_logs(project_id,action,detail,created_at) VALUES(?,?,?,?)`)
      .run(projectId || null, action, detail || null, now);
  } catch { /* 日志失败不影响业务 */ }
}

/** 首页"最近更新"：最近 7 天、按项目取最新一条、前 limit 条（已删除项目不显示）；默认 10 条双栏展示 */
function recent(db, days = 7, limit = 10) {
  const since = d.addDays(d.today(), -days) + ' 00:00:00';
  return db.prepare(`
    SELECT a.project_id, a.action, a.detail, a.created_at, p.name AS project_name
    FROM activity_logs a
    JOIN projects p ON p.id = a.project_id AND p.deleted_at IS NULL
    WHERE a.created_at >= ?
      AND a.id IN (
        SELECT MAX(id) FROM activity_logs
        WHERE created_at >= ? AND project_id IS NOT NULL
        GROUP BY project_id
      )
    ORDER BY a.created_at DESC
    LIMIT ?`).all(since, since, limit);
}

module.exports = { log, recent };
