'use strict';

// 造数脚本：生成 N 条项目 + 关联数据，用于性能测试（AC-9.6）
// 用法：ZJ_DATA_DIR=<dir> node scripts/gen-demo-data.js [数量，默认 200]

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const N = Number(process.argv[2]) || 200;

process.env.ZJ_DATA_DIR = process.env.ZJ_DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'zj-perf-'));
const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const { seedDict } = require('../server/db/seed.js');
const svc = require('../server/lib/projectService.js');

const TYPES = ['预算编制', '预算审核', '结算编制', '结算审核'];
const REGIONS = ['高新区', '经开区', '城南片区', '城东片区', '临港新区'];
const UNITS = ['城投集团', '市人民医院', '教育局', '住建局', '某置业公司'];

function rand(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

const db = dbm.open();
seedDict(db);
const now = require('../server/lib/date.js').nowStr();

console.log(`造数 ${N} 条项目到 ${config.dataDir()} …`);

const insP = db.prepare(`INSERT INTO projects(code,name,project_type,report_no,region,client_unit,build_unit,construct_unit,
  entrust_date,deadline_days,deadline_date,submit_cents,audit_cents,area_m2,status,created_at,updated_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const insFee = db.prepare(`INSERT INTO fees(project_id,fee_name,calc_mode,fee_cents) VALUES(?,?,?,?)`);
const insPay = db.prepare(`INSERT INTO payments(fee_id,pay_date,amount_cents) VALUES(?,?,?)`);
const insDoc = db.prepare(`INSERT INTO doc_items(project_id,name,is_required,received) VALUES(?,?,1,?)`);
const insH = db.prepare(`INSERT INTO other_handlers(project_id,major_type,handler_name) VALUES(?,?,?)`);

const t0 = Date.now();
db.transaction(() => {
  for (let i = 0; i < N; i++) {
    const submit = Math.round((Math.random() * 100000 + 5000)) * 100; // 5万~105万元
    const audit = Math.round(submit * (0.85 + Math.random() * 0.1));
    const code = `XM-202609-${String(i + 1).padStart(3, '0')}`;
    const r = insP.run(code, `性能测试项目${i + 1}`, rand(TYPES), `ZA-2026-${String(i + 1).padStart(4, '0')}`,
      rand(REGIONS), rand(UNITS), '施工单位' + (i % 7), '建设单位' + (i % 5),
      '2026-09-01', 15, '2026-09-16', submit, audit, Math.round(Math.random() * 50000), '进行中', now, now);
    const pid = Number(r.lastInsertRowid);
    const stages = svc.generateStages(db, pid, '2026-09-01', 15);
    if (stages.length) db.prepare(`UPDATE projects SET current_stage_id=? WHERE id=?`).run(stages[0].id, pid);
    // 费用 + 部分收款
    const fee = insFee.run(pid, '咨询费', 'cut_rate', Math.round((submit - audit) * 0.05));
    if (i % 3 === 0) insPay.run(Number(fee.lastInsertRowid), '2026-09-10', Math.round((submit - audit) * 0.02));
    if (i % 2 === 0) { insDoc.run(pid, '施工合同', i % 5 === 0 ? 1 : 0); insDoc.run(pid, '竣工图纸', i % 3 === 0 ? 1 : 0); }
    if (i % 4 === 0) insH.run(pid, '安装', '李工');
  }
})();
db.close();
console.log(`完成：${N} 条项目，耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
