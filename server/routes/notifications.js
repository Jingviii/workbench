'use strict';

// 顶部滚动提醒：项目应完成日 + 家庭提醒（保养 / 复诊 / 疫苗 / 保险缴费）
// 口径：只取「未完成」且日期已到或 7 天内到期的事项，超期的排前面。

const d = require('../lib/date.js');
const lunar = require('../lib/lunar.js');

// 下一个生日（公历 / 农历），返回 'YYYY-MM-DD'
function nextBirthday(person, today) {
  const mm = Number(String(person.birthday || '').slice(5, 7));
  const dd = Number(String(person.birthday || '').slice(8, 10));
  if (!mm || !dd) return null;
  if (person.birthday_type === 'lunar') return lunar.nextLunarDate(mm, dd, today);
  const y = Number(today.slice(0, 4));
  const p2 = (n) => String(n).padStart(2, '0');
  const thisYear = `${y}-${p2(mm)}-${p2(dd)}`;
  return thisYear >= today ? thisYear : `${y + 1}-${p2(mm)}-${p2(dd)}`;
}

const routes = async (app) => {
  app.get('/api/notifications/upcoming', async () => {
    const db = app.db;
    const today = d.today();
    const in7 = d.addDays(today, 7);

    // 项目：与台账「超期 / 7 天预警」同一口径
    const hasChugao = `EXISTS(SELECT 1 FROM stages st WHERE st.project_id=p.id AND st.name='初稿')`;
    const chugaoDone = `EXISTS(SELECT 1 FROM stages st WHERE st.project_id=p.id AND st.name='初稿' AND st.status='已完成')`;
    const hasUnfinished = `EXISTS(SELECT 1 FROM stages st WHERE st.project_id=p.id AND st.status != '已完成')`;
    const notDone = `((${hasChugao} AND NOT ${chugaoDone}) OR (NOT ${hasChugao} AND ${hasUnfinished}))`;
    const projects = db.prepare(
      `SELECT p.id, p.name, p.deadline_date
         FROM projects p
        WHERE p.deleted_at IS NULL AND p.status NOT IN ('已完结','已终止')
          AND p.deadline_date IS NOT NULL AND p.deadline_date <= ? AND ${notDone}
        ORDER BY p.deadline_date`
    ).all(in7).map((r) => ({
      kind: 'project',
      title: `${r.name} 应完成`,
      date: r.deadline_date,
      days: d.diffDays(today, r.deadline_date),
      target: `#/projects/${r.id}`,
    }));

    // 家庭提醒：todos 是唯一入口，完成即从提醒里消失
    const family = db.prepare(
      `SELECT t.title, t.plan_date, t.source_type,
              ms.asset_type AS asset_type, ms.asset_id AS asset_id,
              COALESCE(v.person_id, vc.person_id, ip.person_id) AS person_id
         FROM todos t
         LEFT JOIN maintenance_schedules ms ON t.source_type='maintenance' AND ms.id=t.source_id
         LEFT JOIN health_visits v ON t.source_type='visit' AND v.id=t.source_id
         LEFT JOIN health_vaccines vc ON t.source_type='vaccine' AND vc.id=t.source_id
         LEFT JOIN insurance_premiums ip ON t.source_type='insurance_premium' AND ip.id=t.source_id
        WHERE t.done=0 AND t.source_type IN ('maintenance','visit','vaccine','insurance_premium')
          AND t.plan_date IS NOT NULL AND t.plan_date <= ?
        ORDER BY t.plan_date`
    ).all(in7).map((r) => {
      let target = '#/family';
      if (r.source_type === 'maintenance' && r.asset_id) {
        const seg = { PROPERTY: 'properties', VEHICLE: 'vehicles', EQUIPMENT: 'equipment' }[r.asset_type];
        target = seg ? `#/family/${seg}/${r.asset_id}/maintenance` : '#/family/maintenance';
      } else if (r.source_type === 'visit' && r.person_id) target = `#/health/person/${r.person_id}/visits`;
      else if (r.source_type === 'vaccine' && r.person_id) target = `#/health/person/${r.person_id}/vaccines`;
      else if (r.source_type === 'insurance_premium' && r.person_id) target = `#/health/person/${r.person_id}/insurance`;
      return {
        kind: r.source_type === 'maintenance' ? 'asset' : 'health',
        title: r.title,
        date: r.plan_date,
        days: d.diffDays(today, r.plan_date),
        target,
      };
    });

    // 用品保质期：过期 + 7 天内
    const expiry = db.prepare(
      `SELECT name, expire_date FROM supplies
        WHERE expire_date <= ? ORDER BY expire_date`
    ).all(in7).map((r) => ({
      kind: 'expiry',
      title: `${r.name} 到期`,
      date: r.expire_date,
      days: d.diffDays(today, r.expire_date),
      target: '#/family/supplies',
    }));

    // 生日：提前 3 天提醒（农历生日换算成当年公历）
    const birthdays = db.prepare(
      `SELECT id, name, birthday, birthday_type FROM health_people
        WHERE kind='human' AND birthday IS NOT NULL AND birthday<>''`
    ).all().map((p) => {
      const date = nextBirthday(p, today);
      if (!date) return null;
      const days = d.diffDays(today, date);
      if (days < 0 || days > 3) return null;
      return {
        kind: 'birthday',
        title: `${p.name} 生日`,
        date,
        days,
        target: `#/health/person/${p.id}/overview`,
      };
    }).filter(Boolean);

    const items = [...projects, ...family, ...expiry, ...birthdays]
      .map((x) => ({ ...x, level: x.days < 0 ? 'overdue' : 'soon' }))
      .sort((a, b) => (a.days - b.days) || String(a.title).localeCompare(String(b.title)));

    return {
      today,
      total: items.length,
      overdue: items.filter((x) => x.level === 'overdue').length,
      items,
    };
  });
};

module.exports = { routes };
