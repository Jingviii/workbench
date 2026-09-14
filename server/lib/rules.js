'use strict';

// 运行规则（设置 → 运行规则）：项目状态切换的约束开关，存 meta 表随备份走
// 可配置：
//   stage_gate         阶段未完结时禁止切换至「待存档/待结算/已完结/已终止」
//   fee_gate           款项未收齐时禁止切换至「已完结/已终止」（待存档/待结算不受限）
//   bad_debt_exempt    已标记坏账的项目豁免上述两条限制
//   stage_auto_advance 看板拖拽时自动推进阶段（之前节点自动完成、目标进行中、之后重置）
//   todo_writeback     勾选完成来自项目节点的日程时自动回写并推进项目阶段
//   defer_enabled      允许使用日程顺延功能（单条顺延 + 一键顺延）
// 固定规则（代码写死，不进配置）见前端「运行规则」页说明。

const KEY = 'flow_rules';

const DEFAULT_RULES = {
  stage_gate: true,
  fee_gate: true,
  bad_debt_exempt: true,
  stage_auto_advance: true,
  todo_writeback: true,
  defer_enabled: true,
};

function get(db) {
  const row = db.prepare(`SELECT value FROM meta WHERE key=?`).get(KEY);
  if (!row) return { ...DEFAULT_RULES };
  try {
    const parsed = JSON.parse(row.value) || {};
    return {
      stage_gate: parsed.stage_gate !== false,
      fee_gate: parsed.fee_gate !== false,
      bad_debt_exempt: parsed.bad_debt_exempt !== false,
      stage_auto_advance: parsed.stage_auto_advance !== false,
      todo_writeback: parsed.todo_writeback !== false,
      defer_enabled: parsed.defer_enabled !== false,
    };
  } catch {
    return { ...DEFAULT_RULES };
  }
}

function save(db, patch) {
  const cur = get(db);
  const r = {
    stage_gate: patch && patch.stage_gate !== undefined ? !!patch.stage_gate : cur.stage_gate,
    fee_gate: patch && patch.fee_gate !== undefined ? !!patch.fee_gate : cur.fee_gate,
    bad_debt_exempt: patch && patch.bad_debt_exempt !== undefined ? !!patch.bad_debt_exempt : cur.bad_debt_exempt,
    stage_auto_advance: patch && patch.stage_auto_advance !== undefined ? !!patch.stage_auto_advance : cur.stage_auto_advance,
    todo_writeback: patch && patch.todo_writeback !== undefined ? !!patch.todo_writeback : cur.todo_writeback,
    defer_enabled: patch && patch.defer_enabled !== undefined ? !!patch.defer_enabled : cur.defer_enabled,
  };
  db.prepare(`INSERT INTO meta(key,value) VALUES(?,?)
              ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(KEY, JSON.stringify(r));
  return r;
}

module.exports = { DEFAULT_RULES, get, save };
