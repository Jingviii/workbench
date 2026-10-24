'use strict';

// 家庭模块：保养提醒 / 健康提醒 与日程（todos）的同步
// 口径：一个提醒只对应一条日程事项；提醒取消或删除时，未完成的事项一并删除。

const d = require('./date.js');

function insertTodo(db, title, planDate, place, sourceType, sourceId) {
  db.prepare(`INSERT INTO todos(title,plan_date,time,type,place,source_type,source_id,project_id,due_date,done,sort_order)
              VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
    .run(title, planDate, '全天', 'life', place || null, sourceType, sourceId, null, null, 0, 0);
}

// 只找未完成的事项：已完成的那条要作为历史记录保留，不能被下次同步覆盖
function findTodo(db, sourceType, sourceId) {
  return db.prepare(`SELECT id FROM todos WHERE source_type=? AND source_id=? AND done=0`).get(sourceType, sourceId);
}

function removeTodo(db, sourceType, sourceId) {
  db.prepare(`DELETE FROM todos WHERE source_type=? AND source_id=? AND done=0`).run(sourceType, sourceId);
}

/** 同步一条资产保养提醒到日程（按日期模式） */
function syncAssetReminderTodo(db, reminderId) {
  const rm = db.prepare(
    `SELECT r.*, a.name AS asset_name, a.location
       FROM asset_reminders r JOIN assets a ON a.id = r.asset_id
      WHERE r.id = ?`
  ).get(reminderId);
  if (!rm) {
    removeTodo(db, 'asset', reminderId);
    return;
  }
  const should = rm.active && rm.mode === 'date' && rm.next_date;
  if (!should) {
    removeTodo(db, 'asset', reminderId);
    return;
  }
  const title = `${rm.asset_name} · ${rm.title}`;
  const ex = findTodo(db, 'asset', reminderId);
  if (ex) {
    db.prepare(`UPDATE todos SET title=?, plan_date=?, place=? WHERE id=?`)
      .run(title, rm.next_date, rm.location || null, ex.id);
  } else {
    insertTodo(db, title, rm.next_date, rm.location, 'asset', reminderId);
  }
}

/** 完成一次按日期保养后，自动顺延到下一个周期，并重新生成日程事项 */
function advanceAssetReminder(db, reminderId) {
  const rm = db.prepare(`SELECT * FROM asset_reminders WHERE id=?`).get(reminderId);
  if (!rm || rm.mode !== 'date') return null;
  const interval = Number(rm.interval_days) || 0;
  if (!interval) return null;
  // 已超期的提醒以今天为基准顺延，避免越拖越多的历史日期
  const base = rm.next_date && rm.next_date >= d.today() ? rm.next_date : d.today();
  const next = d.addDays(base, interval);
  db.prepare(`UPDATE asset_reminders SET next_date=? WHERE id=?`).run(next, reminderId);
  // 已完成的那条事项保留记录，另起一条新的未完成事项
  db.prepare(`DELETE FROM todos WHERE source_type='asset' AND source_id=? AND done=0`).run(reminderId);
  syncAssetReminderTodo(db, reminderId);
  return next;
}

/** 同步疫苗提醒 / 复诊提醒到日程 */
function syncHealthTodo(db, kind, rowId) {
  if (kind === 'vaccine') {
    const row = db.prepare(
      `SELECT v.*, p.name AS person_name
         FROM health_vaccines v JOIN health_people p ON p.id = v.person_id
        WHERE v.id = ?`
    ).get(rowId);
    if (!row || !row.next_date) {
      removeTodo(db, 'vaccine', rowId);
      return;
    }
    const title = `${row.person_name} · 接种 ${row.name}`;
    const ex = findTodo(db, 'vaccine', rowId);
    if (ex) db.prepare(`UPDATE todos SET title=?, plan_date=? WHERE id=?`).run(title, row.next_date, ex.id);
    else insertTodo(db, title, row.next_date, null, 'vaccine', rowId);
    return;
  }
  if (kind === 'visit') {
    const row = db.prepare(
      `SELECT v.*, p.name AS person_name
         FROM health_visits v JOIN health_people p ON p.id = v.person_id
        WHERE v.id = ?`
    ).get(rowId);
    if (!row || !row.next_date) {
      removeTodo(db, 'visit', rowId);
      return;
    }
    const where = row.hospital ? `（${row.hospital}）` : '';
    const title = `${row.person_name} · 复诊${where}`;
    const ex = findTodo(db, 'visit', rowId);
    if (ex) db.prepare(`UPDATE todos SET title=?, plan_date=? WHERE id=?`).run(title, row.next_date, ex.id);
    else insertTodo(db, title, row.next_date, row.hospital || null, 'visit', rowId);
  }
}

/** 同步保险定期缴费提醒到日程 */
function syncInsurancePremiumTodo(db, premiumId) {
  const row = db.prepare(
    `SELECT p.*, h.name AS person_name
       FROM insurance_premiums p JOIN health_people h ON h.id = p.person_id
      WHERE p.id = ?`
  ).get(premiumId);
  if (!row || !row.active || !row.next_date) {
    removeTodo(db, 'insurance_premium', premiumId);
    return;
  }
  const title = `${row.person_name} · 缴保费：${row.name}`;
  const ex = findTodo(db, 'insurance_premium', premiumId);
  if (ex) db.prepare(`UPDATE todos SET title=?, plan_date=? WHERE id=?`).run(title, row.next_date, ex.id);
  else insertTodo(db, title, row.next_date, null, 'insurance_premium', premiumId);
}

/** 记一次缴费后顺延到下一个周期 */
function advanceInsurancePremium(db, premiumId) {
  const row = db.prepare(`SELECT * FROM insurance_premiums WHERE id=?`).get(premiumId);
  if (!row) return null;
  const interval = Number(row.interval_days) || 365;
  // 已过期的以今天为基准顺延，避免一直落在过去
  const base = row.next_date && row.next_date >= d.today() ? row.next_date : d.today();
  const next = d.addDays(base, interval);
  db.prepare(`UPDATE insurance_premiums SET next_date=?, updated_at=? WHERE id=?`).run(next, d.nowStr(), premiumId);
  db.prepare(`DELETE FROM todos WHERE source_type='insurance_premium' AND source_id=? AND done=0`).run(premiumId);
  syncInsurancePremiumTodo(db, premiumId);
  return next;
}

/** 取资产名称与地点（保养事项标题、日程地点都要用） */
function assetMeta(db, type, id) {
  if (type === 'PROPERTY') {
    const r = db.prepare(`SELECT name, address AS place FROM properties WHERE id=?`).get(id);
    return r ? { name: r.name, place: r.place } : { name: '房屋', place: null };
  }
  if (type === 'VEHICLE') {
    const r = db.prepare(`SELECT name FROM vehicles WHERE id=?`).get(id);
    return { name: r ? r.name : '车辆', place: null };
  }
  if (type === 'EQUIPMENT') {
    const r = db.prepare(
      `SELECT e.name, COALESCE(e.location, p.address) AS place
         FROM equipment e LEFT JOIN properties p ON p.id = e.property_id WHERE e.id=?`
    ).get(id);
    return r ? { name: r.name, place: r.place } : { name: '设备', place: null };
  }
  if (type === 'PERSON') {
    const r = db.prepare(`SELECT name FROM health_people WHERE id=?`).get(id);
    return { name: r ? r.name : '家庭成员', place: null };
  }
  return { name: '家庭', place: null };
}

/** 同步一条保养计划到日程（只处理按日期的计划） */
function syncScheduleTodo(db, scheduleId) {
  const s = db.prepare(`SELECT * FROM maintenance_schedules WHERE id=?`).get(scheduleId);
  if (!s || !s.is_active || !s.next_due_date) {
    removeTodo(db, 'maintenance', scheduleId);
    return;
  }
  const meta = assetMeta(db, s.asset_type, s.asset_id);
  const title = `${meta.name} · ${s.title}`;
  const ex = findTodo(db, 'maintenance', scheduleId);
  if (ex) {
    db.prepare(`UPDATE todos SET title=?, plan_date=?, place=? WHERE id=?`)
      .run(title, s.next_due_date, meta.place || null, ex.id);
  } else {
    insertTodo(db, title, s.next_due_date, meta.place, 'maintenance', scheduleId);
  }
}

/** 记一次保养：更新上次完成与下次到期，再同步日程 */
function advanceSchedule(db, scheduleId, opts = {}) {
  const s = db.prepare(`SELECT * FROM maintenance_schedules WHERE id=?`).get(scheduleId);
  if (!s) return null;
  const doneDate = opts.date || d.today();
  const mileage = opts.mileage === undefined || opts.mileage === null || opts.mileage === ''
    ? null : Math.round(Number(opts.mileage));
  const days = Number(s.interval_days) || 0;
  const miles = Number(s.interval_miles) || 0;
  const nextDate = days ? d.addDays(doneDate, days) : s.next_due_date;
  const nextMileage = (mileage != null && miles) ? mileage + miles : s.next_due_mileage;
  db.prepare(
    `UPDATE maintenance_schedules
        SET last_completed_date=?, last_completed_mileage=COALESCE(?, last_completed_mileage),
            next_due_date=?, next_due_mileage=?, updated_at=?
      WHERE id=?`
  ).run(doneDate, mileage, nextDate, nextMileage, d.nowStr(), scheduleId);
  // 已完成的事项保留成历史记录，另起一条新的未完成事项
  removeTodo(db, 'maintenance', scheduleId);
  syncScheduleTodo(db, scheduleId);
  return { next_due_date: nextDate, next_due_mileage: nextMileage };
}

/** 删除某个提醒对应的所有日程事项（含已完成的历史） */
function dropFamilyTodos(db, sourceType, sourceIds) {
  if (!sourceIds || !sourceIds.length) return;
  const stmt = db.prepare(`DELETE FROM todos WHERE source_type=? AND source_id=?`);
  for (const id of sourceIds) stmt.run(sourceType, id);
}

module.exports = {
  assetMeta,
  syncScheduleTodo,
  advanceSchedule,
  syncAssetReminderTodo,
  advanceAssetReminder,
  syncHealthTodo,
  syncInsurancePremiumTodo,
  advanceInsurancePremium,
  dropFamilyTodos,
};
