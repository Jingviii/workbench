'use strict';

// 一次性/迁移修复：2026 年前接收并导入的旧项目，导入时把所有阶段标成已完成且
// actual_date 写成导入当天（批量导入时间为 2026-09-15）。用户确认口径：
// - 只处理项目委托时间早于 2026-01-01 的导入项目（2026 年项目保持不动）；
// - 任一阶段 actual_date 不等于导入日（含空值）→ 视为手动改过，整个项目不动；
// - 其余项目把各阶段 actual_date 改为该阶段 plan_date（要求每个阶段都有计划日期）。
function fixImportedStageDates(db) {
  const projects = db.prepare(`SELECT p.id, p.created_at
      FROM projects p
     WHERE p.deleted_at IS NULL
       AND p.import_batch IS NOT NULL
       AND p.entrust_date IS NOT NULL AND p.entrust_date <> ''
       AND p.entrust_date < '2026-01-01'`).all();
  const listStages = db.prepare(`SELECT id, plan_date, actual_date FROM stages WHERE project_id=? ORDER BY seq, id`);
  const upd = db.prepare(`UPDATE stages SET actual_date=? WHERE id=?`);
  const out = { projects: 0, stages: 0, skipped_changed: 0, skipped_no_plan: 0 };
  for (const p of projects) {
    const importDay = String(p.created_at || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(importDay)) continue;
    const stages = listStages.all(p.id);
    if (!stages.length) continue;
    if (stages.some((s) => s.actual_date !== importDay)) { out.skipped_changed += 1; continue; }
    if (stages.some((s) => !s.plan_date)) { out.skipped_no_plan += 1; continue; }
    let n = 0;
    for (const s of stages) {
      if (s.plan_date !== s.actual_date) { upd.run(s.plan_date, s.id); n += 1; }
    }
    if (n) { out.projects += 1; out.stages += n; }
  }
  return out;
}

module.exports = { fixImportedStageDates };
