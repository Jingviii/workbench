'use strict';

// 数据与设置（FR-SET-* / FR-IMP-* / 全局收费视图）

import { api, download } from '../api.js';
import { state } from '../state.js';
import { esc, dash } from '../util/dom.js';
import { fmt, fmtY } from '../util/money.js';
import { openModal } from '../components/modal.js';
import { toast, err } from '../components/toast.js';
import { ensureDicts, options } from '../dicts.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

export async function load() {
  const [storage, backups] = await Promise.all([
    api('/api/settings/storage'),
    api('/api/settings/backups'),
  ]);
  await ensureDicts(true);   // 设置页是字典编辑入口，总是取最新
  state.storage = storage;
  state.backups = backups.items;
}

async function reload() { await load(); refresh(); }

function bytes(n) { return n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : (n / 1024).toFixed(1) + ' KB'; }

export function render(viewEl, params) {
  const section = params.section || 'backup';
  const nav = [
    ['backup', '备份恢复'], ['dict', '字典设置'], ['storage', '存储与附件'],
    ['import', '导入旧数据'], ['recycle', '回收站'], ['account', '账号'],
  ];
  viewEl.innerHTML = `
    <div class="card">
      <div style="display:flex;gap:12px;flex-wrap:wrap">
        ${nav.map(([key, label]) =>
          `<a class="link" href="#/settings/${key}"${section === key ? ' style="color:var(--primary);font-weight:500"' : ''}>${label}</a>`
        ).join('')}
      </div>
    </div>
    <div id="settingsBody"></div>`;

  const body = viewEl.querySelector('#settingsBody');
  if (section === 'dict') renderDict(body);
  else if (section === 'storage') renderStorage(body);
  else if (section === 'import') renderImport(body);
  else if (section === 'recycle') renderRecycle(body);
  else if (section === 'account') renderAccount(body);
  else renderBackup(body);
}

// ---------- 备份恢复 ----------
function renderBackup(el) {
  const items = state.backups.map((b) => `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid var(--border)">
      <span>${esc(b.name)} <span style="color:var(--text-3);font-size:12px">${bytes(b.size)}</span></span>
      <span style="display:flex;gap:6px">
        <button class="btn btn-sm" data-dl="${esc(b.name)}">下载</button>
        <button class="btn btn-sm btn-danger" data-del="${esc(b.name)}">删除</button>
      </span>
    </div>`).join('') || '<div class="empty">暂无备份</div>';

  el.innerHTML = `<div class="card">
    <div class="card-head"><h2>备份</h2><button class="btn btn-primary btn-sm" id="doBackup">立即备份</button></div>
    <p style="color:var(--text-2);font-size:13px">数据只存在你的 NAS 上，没有云端副本。建议每月备份一次，并把备份文件复制到移动硬盘或网盘。</p>
    <div id="backupList">${items}</div>
  </div>
  <div class="card">
    <div class="card-head"><h2>恢复</h2></div>
    <input type="file" id="restoreInput" accept=".zip" style="display:none">
    <button class="btn" id="pickRestore">选择备份文件恢复</button>
    <p style="color:var(--red);font-size:13px;margin-top:8px">恢复会覆盖当前数据，操作前会自动做一次保护备份。</p>
  </div>

  <div class="card">
    <div class="card-head"><h2>示例数据</h2></div>
    <p style="color:var(--text-2);font-size:13px;margin-top:0">
      想先看看效果，可以生成 5 条示例项目（含超期、临期、坏账各一条）。看完一键清空，不会碰你自己录的数据。
    </p>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn" id="seedDemo">生成示例数据</button>
      <button class="btn btn-danger" id="clearDemo">清空示例数据</button>
    </div>
    <p id="demoHint" style="color:var(--text-3);font-size:12px;margin-bottom:0"></p>
  </div>`;

  el.querySelector('#seedDemo').addEventListener('click', async () => {
    const r = await api('/api/settings/seed-demo', { method: 'POST' });
    toast(r.seeded ? `已生成 ${r.seeded} 条示例` : '示例数据已存在，无需重复生成');
    reload();
  });
  el.querySelector('#clearDemo').addEventListener('click', async () => {
    if (!confirm('清空示例数据？（只删示例项目，你自己录的不受影响）')) return;
    const r = await api('/api/settings/clear-demo', { method: 'POST' });
    toast(r.cleared ? `已清空 ${r.cleared} 条示例` : '当前没有示例数据');
    reload();
  });

  el.querySelector('#doBackup').addEventListener('click', async () => {
    await api('/api/settings/backup', { method: 'POST' }); toast('备份完成'); reload();
  });
  el.querySelectorAll('[data-dl]').forEach((b) => b.addEventListener('click', () => download(`/api/settings/backups/${encodeURIComponent(b.dataset.dl)}`)));
  el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    await api(`/api/settings/backups/${encodeURIComponent(b.dataset.del)}`, { method: 'DELETE' }); reload();
  }));
  const ri = el.querySelector('#restoreInput');
  el.querySelector('#pickRestore').addEventListener('click', () => ri.click());
  ri.addEventListener('change', async () => {
    const fd = new FormData(); fd.append('file', ri.files[0]);
    try {
      const r = await api('/api/settings/restore', { method: 'POST', formData: fd });
      toast(`恢复完成：项目 ${r.counts.projects} 个、附件 ${r.attachments} 个`);
      location.hash = '#/home';
    } catch (e) { err(e.message); }
  });
}

// ---------- 字典（3a：各字段都能自定义添加，添加后同步出现在各处下拉） ----------
const DICT_CATS = [
  ['project_type', '项目类型', '影响：新建/编辑项目、台账筛选、金额字段显示模式、默认资料模板'],
  ['project_status', '项目状态', '影响：项目状态下拉、筛选'],
  ['stage_tpl', '阶段模板', '影响：项目阶段流程、看板列、导入模板的「XX完成日期」列'],
  ['major_type', '专业类别', '影响：其他专业经办的专业类别'],
  ['doc_tpl_budget', '预算类默认资料', '新建类型名含"预算"的项目时自动放入的资料'],
  ['doc_tpl_settle', '结算类默认资料', '新建类型名含"结算"的项目时自动放入的资料'],
  ['region', '常用区域', '影响：项目区域自动补全'],
  ['attach_cat', '附件分类', '影响：附件的分类下拉'],
  ['doc_tpl', '资料模板', '影响：资料清单'],
  ['unit', '常用单位', '影响：委托/建设/施工单位自动补全'],
  ['corr_direction', '往来方向', '影响：往来记录的方向下拉'],
  ['corr_channel', '往来渠道', '影响：往来记录的渠道下拉'],
  ['fee_name', '费用名称', '影响：新增费用时的名称下拉'],
];

function renderDict(el) {
  el.innerHTML = `<div class="card">
    <div class="card-head"><h2>字典设置</h2></div>
    <p style="color:var(--text-2);font-size:13px;margin-top:0">
      在这里增删/排序的值，会立即出现在对应的下拉框、筛选项和导入模板里。用「↑↓」调整顺序。
    </p>
    ${DICT_CATS.map(([cat, label, hint], ci) => {
      const items = (state.dicts[cat] || []).map((x, i, arr) => `
        <span style="display:inline-flex;align-items:center;gap:2px;background:#F3F5F8;border-radius:14px;padding:3px 4px 3px 12px;margin:0 6px 6px 0">
          ${esc(x.value)}
          <button class="icon-btn" data-editdict="${x.id}" title="修改" style="width:24px;height:24px">✎</button>
          <button class="icon-btn" data-movedict="${x.id}" data-dir="up" title="上移"${i === 0 ? ' disabled style="opacity:.3;width:24px;height:24px"' : ' style="width:24px;height:24px"'}>↑</button>
          <button class="icon-btn" data-movedict="${x.id}" data-dir="down" title="下移"${i === arr.length - 1 ? ' disabled style="opacity:.3;width:24px;height:24px"' : ' style="width:24px;height:24px"'}>↓</button>
          <button class="icon-btn" data-deldict="${x.id}" title="删除" style="width:24px;height:24px">×</button>
        </span>`).join('') || '<span style="color:var(--text-3);font-size:12px">（暂无）</span>';
      return `<div style="margin-bottom:14px;padding-bottom:12px;border-bottom:1px solid var(--border)">
        <div style="font-weight:500;margin-bottom:2px">${label}</div>
        <div style="font-size:12px;color:var(--text-3);margin-bottom:6px">${hint}</div>
        <div>${items}</div>
        <div style="display:flex;gap:6px;margin-top:6px">
          <input class="input" data-addinput="${cat}" placeholder="输入新值后回车添加" style="flex:1;min-height:36px">
          <button class="btn btn-sm" data-adddict="${cat}">添加</button>
        </div>
      </div>`;
    }).join('')}
  </div>`;

  el.querySelectorAll('[data-deldict]').forEach((b) => b.addEventListener('click', async () => {
    await api(`/api/dict/${b.dataset.deldict}`, { method: 'DELETE' });
    await ensureDicts(true);   // 立即刷新，让各处下拉同步
    reload();
  }));

  // 修改字典值
  el.querySelectorAll('[data-editdict]').forEach((b) => b.addEventListener('click', () => {
    const item = Object.values(state.dicts).flat().find((x) => x.id === Number(b.dataset.editdict));
    if (!item) return;
    openModal({
      title: '修改字典值',
      body: `<div class="form-row"><label>新值 <span class="req">*</span></label><input id="dv" class="input" value="${esc(item.value)}"></div>`,
      footer: [{ text: '取消', class: '' }, { text: '保存', class: 'btn-primary', onClick: async (close) => {
        const v = document.getElementById('dv').value.trim();
        if (!v) { err('值不能为空'); return; }
        try {
          await api(`/api/dict/${item.id}`, { method: 'PATCH', body: { value: v } });
          close(); await ensureDicts(true); toast('已保存'); reload();
        } catch (e) { err(e.message); }
      } }],
    });
  }));

  // 上移 / 下移
  el.querySelectorAll('[data-movedict]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await api(`/api/dict/${b.dataset.movedict}/move`, { method: 'POST', body: { direction: b.dataset.dir } });
      await ensureDicts(true); reload();
    } catch (e) { err(e.message); }
  }));

  const add = async (cat) => {
    const inp = el.querySelector(`[data-addinput="${cat}"]`);
    const v = (inp.value || '').trim();
    if (!v) return;
    await api('/api/settings/dict', { method: 'POST', body: { category: cat, value: v } });
    await ensureDicts(true);
    reload();
  };
  el.querySelectorAll('[data-adddict]').forEach((b) => b.addEventListener('click', () => add(b.dataset.adddict)));
  el.querySelectorAll('[data-addinput]').forEach((inp) => inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') add(e.target.dataset.addinput);
  }));
}

// ---------- 存储与附件 ----------
function renderStorage(el) {
  const s = state.storage;
  el.innerHTML = `<div class="card">
    <div class="card-head"><h2>存储用量</h2></div>
    <div class="grid grid-2">
      <div class="stat-card"><div class="stat-num">${bytes(s.dbSize)}</div><div class="stat-label">数据库（SSD）</div></div>
      <div class="stat-card"><div class="stat-num">${s.attach.human}</div><div class="stat-label">附件（${s.attach.files} 个）</div></div>
    </div>
    ${s.twoLocations ? '<p style="color:var(--orange);font-size:13px">检测到两处存储（数据 + 附件分离），备份时请确保两处都被保护。</p>' : ''}
  </div>
  <div class="card">
    <div class="card-head"><h2>附件存储位置</h2></div>
    <p style="color:var(--text-2);font-size:13px">当前：<code>${esc(s.attach.root)}</code></p>
    <div style="display:flex;gap:8px">
      <input id="newRoot" class="input" placeholder="新路径，如 /files" value="${esc(s.attach.root)}">
      <button class="btn" id="checkRoot">检测</button>
      <button class="btn btn-primary" id="migrate">迁移到此路径</button>
    </div>
    <p style="color:var(--text-3);font-size:12px;margin-top:8px">迁移会先自动备份，搬完后清空原目录。附件多时耗时较长，请耐心等待。</p>
  </div>`;
  el.querySelector('#checkRoot').addEventListener('click', async () => {
    const r = await api('/api/settings/attach-root/check', { method: 'POST', body: { root: el.querySelector('#newRoot').value } });
    r.ok ? toast('目录可用') : err(r.reason);
  });
  el.querySelector('#migrate').addEventListener('click', async () => {
    if (!confirm('确认迁移附件目录？将自动备份并清空原目录。')) return;
    try {
      const r = await api('/api/settings/migrate', { method: 'POST', body: { to_root: el.querySelector('#newRoot').value } });
      toast(`迁移完成，共 ${r.moved} 个文件`); reload();
    } catch (e) { err(e.message); }
  });
}

// ---------- 导入 ----------
function renderImport(el) {
  el.innerHTML = `<div class="card">
    <div class="card-head"><h2>导入旧项目数据</h2></div>
    <p style="color:var(--text-2);font-size:13px">下载模板（仅「说明 + 项目」两张表）→ 填好 → 上传 → 校验预览 → 确认导入。导入前会自动备份，可随时撤销整批。</p>
    <p style="color:var(--text-3);font-size:12px">模板里除了基础字段，还含「是否主办」和按你的阶段模板自动生成的各「XX完成日期」列。</p>
    <div style="display:flex;gap:8px;margin-bottom:12px">
      <button class="btn" id="dlTemplate">下载模板</button>
      <input type="file" id="importFile" accept=".xlsx,.csv" style="display:none">
      <button class="btn btn-primary" id="pickImport">上传文件</button>
    </div>
    <div id="importPreview"></div>
  </div>
  <div class="card"><div class="card-head"><h2>导入记录</h2></div><div id="importBatches"></div></div>`;

  el.querySelector('#dlTemplate').addEventListener('click', () => download('/api/import/template', 'zaojia-import-template.xlsx'));
  const fi = el.querySelector('#importFile');
  el.querySelector('#pickImport').addEventListener('click', () => fi.click());

  let pending = null;
  fi.addEventListener('change', async () => {
    const fd = new FormData(); fd.append('file', fi.files[0]);
    const name = fi.files[0].name;
    const p = await api(`/api/import/preview?name=${encodeURIComponent(name)}`, { method: 'POST', formData: fd }).catch((e) => { err(e.message); return null; });
    if (!p) return;
    pending = p;
    const errs = (p.errors || []).map((e) => `<div style="color:var(--red);font-size:13px">第 ${e.row} 行：${e.errors.map((x) => x.column + ' ' + x.reason).join('；')}</div>`).join('');
    el.querySelector('#importPreview').innerHTML = `
      <div style="padding:10px;background:#F3F5F8;border-radius:10px">
        <b>预览：</b>共 ${p.total} 行，可导入 <b>${p.okRows}</b> 行，有问题 <b style="color:var(--red)">${p.badRows}</b> 行
        ${p.subErrors.length ? `，子表问题 ${p.subErrors.length} 条` : ''}
        ${p.newDicts.length ? `<div style="font-size:12px;color:var(--orange);margin-top:4px">新字典值（将自动加入）：${p.newDicts.join('、')}</div>` : ''}
      </div>
      ${errs}
      ${p.allValid ? `<div style="margin-top:10px">
        <label>重复项目：</label><select id="dupStrategy" class="input" style="width:auto;min-height:36px"><option value="skip">跳过</option><option value="overwrite">覆盖</option><option value="import">仍然导入</option></select>
        <button class="btn btn-primary" id="confirmImport">确认导入</button>
      </div>` : `<div style="margin-top:10px;color:var(--text-3)">修正问题后重新上传</div>`}`;

    const cbtn = el.querySelector('#confirmImport');
    if (cbtn) cbtn.addEventListener('click', async () => {
      const strat = el.querySelector('#dupStrategy').value;
      const r = await api('/api/import/confirm', { method: 'POST', body: { rows: pending.rows, subSheets: pending.subSheets, duplicateStrategy: strat, addNewDicts: true } });
      toast(`导入成功 ${r.imported} 条，跳过 ${r.skipped} 条`);
      el.querySelector('#importPreview').innerHTML = '';
      loadBatches();
    });
  });

  const loadBatches = async () => {
    const r = await api('/api/import/batches');
    el.querySelector('#importBatches').innerHTML = r.items.map((b) => `
      <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border)">
        <span>${esc(b.batch_no)} · 导入 ${b.imported} / 跳过 ${b.skipped} ${b.revoked ? '<span class="badge gray">已撤销</span>' : ''}</span>
        ${!b.revoked ? `<button class="btn btn-sm btn-danger" data-revoke="${esc(b.batch_no)}">撤销</button>` : ''}
      </div>`).join('') || '<div class="empty">暂无导入记录</div>';
    el.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('撤销该批次导入？相关项目将进入回收站。')) return;
      await api(`/api/import/batches/${b.dataset.revoke}/revoke`, { method: 'POST' });
      toast('已撤销'); loadBatches();
    }));
  };
  loadBatches();
}

// ---------- 回收站 ----------
async function renderRecycle(el) {
  el.innerHTML = `<div class="card"><div class="card-head"><h2>回收站（30 天内可还原）</h2></div><div id="recBody"><div class="empty">加载中…</div></div></div>`;
  const loadRec = async () => {
    const r = await api('/api/projects/recycle');
    el.querySelector('#recBody').innerHTML = r.items.map((p) => `
      <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border)">
        <span>${esc(p.name)} <span style="color:var(--text-3);font-size:12px">删除于 ${esc(String(p.deleted_at).slice(0, 16))}</span></span>
        <button class="btn btn-sm" data-restore="${p.id}">还原</button>
      </div>`).join('') || '<div class="empty">回收站为空</div>';
    el.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', async () => {
      await api(`/api/projects/${b.dataset.restore}/restore`, { method: 'POST' });
      toast('已还原'); loadRec();
    }));
  };
  loadRec();
}

// ---------- 账号 ----------
function renderAccount(el) {
  el.innerHTML = `<div class="card"><div class="card-head"><h2>修改密码</h2></div>
    <div class="form-row"><label>原密码</label><input id="oldPw" class="input" type="password"></div>
    <div class="form-row"><label>新密码（至少 8 位）</label><input id="newPw" class="input" type="password"></div>
    <button class="btn btn-primary" id="savePw">保存</button></div>`;
  el.querySelector('#savePw').addEventListener('click', async () => {
    try {
      await api('/api/auth/password', { method: 'PUT', body: { oldPassword: el.querySelector('#oldPw').value, newPassword: el.querySelector('#newPw').value } });
      toast('密码已修改');
    } catch (e) { err(e.message); }
  });
}
