'use strict';

// 操作日志（FR-HOME-06 最近更新）

const d = require('./date.js');

// 短时间内的同项操作合并窗口（10 分钟）：只保留最后一次（最终内容）
const MERGE_SEC = 600;

function log(db, projectId, action, detail, opts = {}) {
  try {
    const now = d.nowStr();
    const pid = projectId || null;
    const det = detail || null;
    const mergeSec = typeof opts === 'number' ? opts : Number(opts.mergeSec || 0);
    const mergeKey = (opts && typeof opts === 'object' && opts.mergeKey) ? String(opts.mergeKey) : null;
    if (mergeSec > 0) {
      // 短时间内的同项操作只保留最终一条：命中则删掉旧记录，下面重新插入最新内容与时间
      const last = mergeKey
        ? db.prepare(`SELECT id, created_at FROM activity_logs
            WHERE project_id IS ? AND action=? AND merge_key=? ORDER BY id DESC LIMIT 1`).get(pid, action, mergeKey)
        : db.prepare(`SELECT id, created_at FROM activity_logs
            WHERE project_id IS ? AND action=? AND detail=? ORDER BY id DESC LIMIT 1`).get(pid, action, det);
      if (last) {
        const t = Date.parse(String(last.created_at || '').replace(' ', 'T'));
        const diff = Date.now() - t;
        if (Number.isFinite(t) && diff >= 0 && diff < mergeSec * 1000) {
          db.prepare(`DELETE FROM activity_logs WHERE id=?`).run(last.id);
        }
      }
    }
    db.prepare(`INSERT INTO activity_logs(project_id,action,detail,merge_key,created_at) VALUES(?,?,?,?,?)`)
      .run(pid, action, det, mergeKey, now);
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
      AND a.id = (
        SELECT a2.id FROM activity_logs a2
        WHERE a2.project_id = a.project_id AND a2.created_at >= ?
        ORDER BY a2.created_at DESC, a2.id DESC LIMIT 1
      )
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT ?`).all(since, since, limit);
}

module.exports = { log, recent, MERGE_SEC };
