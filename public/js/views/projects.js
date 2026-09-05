'use strict';

// 项目台账（FR-PRJ-*，列表/看板/筛选/搜索）

import { api } from '../api.js';
import { state } from '../state.js';
import { esc, dash } from '../util/dom.js';
import { fmt, fmtY } from '../util/money.js';
import { md } from '../util/date.js';
import { openModal } from '../components/modal.js';
import { toast, err } from '../components/toast.js';
import { ensureDicts, options } from '../dicts.js';
import { toPicker } from '../components/datepicker.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

// 注意：必须 export，否则导航切换时 app.js 的 navigate() 调不到，
// 列表会一直停在初始的空数据（这是"点台账显示 0 条"的根因）
export async function load(params) {
  await ensureDicts();   // 筛选项/编辑表单的下拉都依赖字典
  // 首页数字卡跳转带过来的筛选（#/projects?missing=1 等）。
  // 注意：必须存字符串 '1'（与页内复选框一致），否则 usp 会发出 "true" 而后端 === '1' 匹配失败
  if (params && params.missing === '1') state.projectQuery.missing = '1';
  if (params && params.unpaid === '1') state.projectQuery.unpaid = '1';
  if (params && params.alert) state.projectQuery.alert = params.alert;
  if (params && params.toarchive === '1') state.projectQuery.toarchive = '1';
  if (params && params.status) state.projectQuery.status = params.status;
  // 从首页状态卡/搜索带筛选跳进来 = 想看主台账 → 回到「项目台账」主视图
  if (params && (params.missing === '1' || params.unpaid === '1' || params.alert || params.status || params.toarchive === '1' || params.q)) state.projectView = 'main';
  const q = state.projectQuery;
  const usp = new URLSearchParams();
  if (q.q) usp.set('q', q.q);
  if (q.status) usp.set('status', q.status);
  if (q.type) usp.set('type', q.type);
  if (q.source) usp.set('source', q.source);
  if (q.unpaid) usp.set('unpaid', q.unpaid);
  if (q.missing) usp.set('missing', q.missing);
  if (q.alert) usp.set('alert', q.alert);
  if (q.toarchive) usp.set('toarchive', q.toarchive);
  usp.set('sort', q.sort); usp.set('dir', q.dir);
  state.projects = await api(`/api/projects?${usp}`);
  // 来源筛选项：从当前可见项目里去重（坏账项目不在台账，其来源由费用台账筛选承接）
  state.projects.sources = [...new Set(state.projects.items.map((p) => p.source).filter(Boolean))].sort();
}

async function reload() { await load(); refresh(); }

// 状态列：内联下拉，点击可直接切换（不需要进编辑弹窗）
function statusBadge(p) {
  return `<select class="status-inline" data-status="${p.id}" title="点击切换状态">${options('project_status', p.status || '', '')}</select>`;
}

function deadlineBadge(p) {
  // 业务规则：初稿已完成的项目不再标超期
  if (p.stage_done) return '';
  if (!p.deadline_date) return '';
  const d = p.remaining_days;
  if (d == null) return '';
  if (d < 0) return `<span class="badge red">超期 ${-d} 天</span>`;
  if (d === 0) return `<span class="badge orange">今天到期</span>`;
  if (d <= 3) return `<span class="badge orange">${d} 天后到期</span>`;
  return `<span class="badge">${d} 天</span>`;
}

export function render(viewEl) {
  const items = state.projects.items || [];
  const q = state.projectQuery;
  const isArchived = state.projectView === 'archived';

  // 筛选条只对「列表」有效；看板用自己的分类、已完结用归档，避免两者冲突
  const filtersHtml = !isArchived && q.view !== 'board' ? `
      <div class="ledger-filters">
        <select class="input" data-filter="status" style="width:auto;min-height:36px">
          ${options('project_status', q.status, '状态：全部')}
        </select>
        <select class="input" data-filter="type" style="width:auto;min-height:36px">
          ${options('project_type', q.type, '类型：全部')}
        </select>
        <select class="input" data-filter="source" style="width:auto;min-height:36px">
          <option value="">来源：全部</option>
          ${(state.projects.sources || []).map((s) => `<option value="${esc(s)}"${q.source === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}
        </select>
        <label style="display:flex;align-items:center;gap:4px;white-space:nowrap"><input type="checkbox" data-filter="unpaid" ${q.unpaid ? 'checked' : ''}>有未收款</label>
        <label style="display:flex;align-items:center;gap:4px;white-space:nowrap"><input type="checkbox" data-filter="missing" ${q.missing ? 'checked' : ''}>缺资料</label>
        <select class="input" data-filter="alert" style="width:auto;min-height:36px" title="超期预警筛选">
          <option value=""${!q.alert ? ' selected' : ''}>超期：全部</option>
          <option value="7d"${q.alert === '7d' ? ' selected' : ''}>7天及7天内</option>
          <option value="overdue"${q.alert === 'overdue' ? ' selected' : ''}>已超期</option>
        </select>
      </div>` : '';

  viewEl.innerHTML = `
    <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;align-items:center">
      <button class="btn btn-sm ${!isArchived ? 'btn-primary' : ''}" data-pview="main">项目台账</button>
      <button class="btn btn-sm ${isArchived ? 'btn-primary' : ''}" data-pview="archived">完结台账</button>
    </div>
    ${isArchived ? `
      <div class="card">
        <div class="card-head"><h2>完结台账</h2></div>
        <div id="projectContent"></div>
      </div>` : `
      <div class="card">
        <div class="card-head">
          <h2>项目台账（${state.projects.total || 0}）</h2>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <button class="btn btn-sm ${q.view !== 'board' ? 'btn-primary' : ''}" data-view="list">列表</button>
            <button class="btn btn-sm ${q.view === 'board' ? 'btn-primary' : ''}" data-view="board">看板</button>
            <button class="btn btn-primary btn-sm" data-new>+ 新建项目</button>
          </div>
        </div>
        ${filtersHtml}
        <div id="projectContent"></div>
      </div>`}`;

  const content = viewEl.querySelector('#projectContent');
  if (isArchived) renderArchived(content);
  else if (q.view === 'board') renderBoard(content);
  else renderList(content);

  if (!isArchived) viewEl.querySelector('[data-new]').addEventListener('click', () => openProjectModal());
  viewEl.querySelectorAll('[data-pview]').forEach((b) => b.addEventListener('click', () => {
    state.projectView = b.dataset.pview; refresh();
  }));
  viewEl.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
    q.view = b.dataset.view; refresh();
  }));
  viewEl.querySelectorAll('[data-filter]').forEach((c) => c.addEventListener('change', () => {
    const k = c.dataset.filter;
    if (k === 'unpaid' || k === 'missing') q[k] = c.checked ? '1' : '';
    else q[k] = c.value;
    reload();
  }));
}

function renderList(container) {
  if (!state.projects.items.length) {
    container.innerHTML = `<div class="empty">暂无项目，点右上角「新建项目」开始</div>`;
    return;
  }
  const rows = state.projects.items.map((p) => `
    <tr>
      <td data-label="编号">${esc(dash(p.code))}</td>
      <td data-label="名称"><a class="link" href="#/projects/${p.id}">${esc(p.name)}</a></td>
      <td data-label="类型">${esc(dash(p.project_type))}</td>
      <td data-label="来源">${esc(dash(p.source))}</td>
      <td data-label="阶段">${esc(dash(p.current_stage_name))}</td>
      <td data-label="应完成">${md(p.deadline_date)}${deadlineBadge(p)}</td>
      <td class="num" data-label="造价">${p.audit_cents != null ? fmt(p.audit_cents) : '—'}</td>
      <td data-label="状态">${p.is_lead ? '<span class="badge" style="background:var(--primary-light);color:var(--primary-dark)">主办</span> ' : ''}${statusBadge(p)}
        ${p.is_bad_debt ? '<span class="badge gray">坏账</span>' : ''}
        ${p.missing_docs > 0 ? `<span class="badge red">缺件 ${p.missing_docs}</span>` : ''}</td>
    </tr>`).join('');
  container.innerHTML = `<div class="table-wrap"><table class="table table-projects">
    <thead><tr>
      <th>编号</th><th>项目名称</th><th>类型</th><th>来源</th><th>当前阶段</th><th>应完成</th><th class="num">造价金额</th><th>状态</th>
    </tr></thead><tbody>${rows}</tbody></table></div>`;

  // 状态内联下拉：change 即更新该项目状态
  container.querySelectorAll('[data-status]').forEach((sel) => sel.addEventListener('change', async () => {
    try {
      await api(`/api/projects/${sel.dataset.status}`, { method: 'PATCH', body: { status: sel.value } });
      toast('状态已更新');
      reload();
    } catch (e) { err(e.message); reload(); }
  }));
}

// 看板类别：编制 / 审核 / 自定义（对应后端 svc.STAGE_CATEGORIES）
const BOARD_CATS = [
  ['compile', '编制项目'],
  ['audit', '审核项目'],
  ['custom', '自定义其他'],
];

// 已完结台账：按接收(委托)年份归档，月份分组
function renderArchived(container) {
  container.innerHTML = `<div class="empty">加载中…</div>`;
  api('/api/projects?archived=1').then((b) => {
    const items = b.items || [];
    if (!items.length) { container.innerHTML = `<div class="empty">暂无已完结项目</div>`; return; }
    const yearOf = (p) => String(p.entrust_date || '').slice(0, 4) || String(p.created_at || '').slice(0, 4) || '?';
    const byYear = {};
    items.forEach((p) => { const y = yearOf(p); (byYear[y] = byYear[y] || []).push(p); });
    const years = Object.keys(byYear).sort((a, b) => +b - +a);
    let active = years[0];
    const render = () => {
      const recs = byYear[active] || [];
      const byM = {};
      recs.forEach((p) => { const ym = String(p.entrust_date || '').slice(0, 7) || String(p.created_at || '').slice(0, 7); (byM[ym] = byM[ym] || []).push(p); });
      const months = Object.keys(byM).sort((a, b) => b.localeCompare(a));
      container.innerHTML = `
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">
          ${years.map((y) => `<button type="button" class="yr-chip ${y === active ? 'on' : ''}" data-yr="${y}">${y}</button>`).join('')}
        </div>
        ${months.map((ym) => `<div class="hist-month"><div class="hm-title">${ym}</div>${byM[ym].map((p) => `
          <div class="hist-item">
            <span><a class="link" href="#/projects/${p.id}">${esc(p.name)}</a>${p.audit_cents != null ? ` · 审定 ${fmt(p.audit_cents)}` : ''}</span>
            <span style="display:flex;align-items:center;gap:8px">
              <span style="color:var(--text-3);font-size:12px">${esc(dash(p.code))}</span>
              <select class="status-inline" data-status="${p.id}" title="移出归档请改为进行中">${options('project_status', p.status, '')}</select>
            </span>
          </div>`).join('')}</div>`).join('')}`;
      container.querySelectorAll('.yr-chip').forEach((chip) => chip.addEventListener('click', () => { active = chip.dataset.yr; render(); }));
      // 归档项也可改状态（改回非终态即移出归档）
      container.querySelectorAll('[data-status]').forEach((sel) => sel.addEventListener('change', async () => {
        try {
          await api(`/api/projects/${sel.dataset.status}`, { method: 'PATCH', body: { status: sel.value } });
          toast('状态已更新'); reload();
        } catch (e) { err(e.message); reload(); }
      }));
    };
    render();
  }).catch((e) => { container.innerHTML = `<div class="empty">已完结加载失败：${e.message}</div>`; });
}

function renderBoard(container) {
  container.innerHTML = `<div class="empty">加载看板…</div>`;
  Promise.all(BOARD_CATS.map(([key]) => api(`/api/projects/board?cat=${key}`)))
    .then((results) => {
      // 三类（编制/审核/自定义）同时平铺展示，各自一个可横向看板
      container.innerHTML = results.map((b, ix) => {
        const [, catLabel] = BOARD_CATS[ix];
        return `<div class="board-cat">
          <div class="board-cat-head">${catLabel}</div>
          <div class="board">${b.columns.map((col) => `
            <div class="board-col" data-stage="${esc(col.name)}">
              <h3>${esc(col.name)} <span style="color:var(--text-3)">${col.projects.length}</span></h3>
              ${col.projects.map((p) => {
                const doOverdue = !p.stage_done && p.remaining_days < 0;
                const doDueSoon = !p.stage_done && p.remaining_days >= 0 && p.remaining_days <= 3;
                const dayTxt = (!p.stage_done && p.remaining_days != null)
                  ? ` · ${p.remaining_days < 0 ? '超' + -p.remaining_days + '天' : p.remaining_days + '天'}` : '';
                const cls = doOverdue ? 'overdue' : (doDueSoon ? 'duesoon' : '');
                return `
                <div class="board-card ${cls}" draggable="true" data-id="${p.id}">
                  <div class="name"><a class="link" href="#/projects/${p.id}">${esc(p.name)}</a></div>
                  <div class="meta">${esc(dash(p.client_unit))}${dayTxt}
                    ${p.missing_docs > 0 ? ` <span class="badge red">缺件 ${p.missing_docs}</span>` : ''}</div>
                </div>`;
              }).join('')}
            </div>`).join('')}
          </div></div>`;
      }).join('');

      // 拖拽推进阶段：仅在同一看板组内
      let dragId = null, dragBoard = null;
      container.querySelectorAll('.board-card').forEach((card) => {
        card.addEventListener('dragstart', () => { dragId = card.dataset.id; dragBoard = card.closest('.board'); });
      });
      container.querySelectorAll('.board-col').forEach((col) => {
        col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drag-over'); });
        col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
        col.addEventListener('drop', async (e) => {
          e.preventDefault(); col.classList.remove('drag-over');
          if (!dragId || col.closest('.board') !== dragBoard) { dragId = null; return; }
          const stageName = col.dataset.stage;
          const det = await api(`/api/projects/${dragId}`);
          const stage = det.stages.find((s) => s.name === stageName);
          if (!stage) return;
          await api(`/api/projects/${dragId}/stage`, { method: 'POST', body: { stage_id: stage.id } });
          toast('已推进阶段');
          reload();
        });
      });
    }).catch((e) => { container.innerHTML = `<div class="empty">看板加载失败：${e.message}</div>`; });
}

export function openProjectModal(id, forcedP) {
  const isEdit = !!id;
  const p = forcedP || state.projects.items.find((x) => x.id === id);
  // 归档项目不在列表数据里 → 实时拉取，避免编辑框内容全空
  if (isEdit && !p) {
    api(`/api/projects/${id}`).then((det) => openProjectModal(id, det.project)).catch((e) => err(e.message));
    return;
  }
  const f = (k) => (isEdit && p ? (p[k] ?? '') : '');
  openModal({
    title: isEdit ? '编辑项目' : '新建项目',
    onMount: (bodyEl) => { toPicker(bodyEl.querySelector('#f_entrust')); },
    body: `
      <div class="form-grid">
        <div class="form-row" style="grid-column:1/-1"><label>项目名称 <span class="req">*</span></label><input id="f_name" class="input" value="${esc(f('name'))}"></div>
        <div class="form-row"><label>项目编号（留空自动生成）</label><input id="f_code" class="input" value="${esc(f('code'))}"></div>
        <div class="form-row"><label>项目类型</label><select id="f_type" class="input">${options('project_type', f('project_type'), '—')}</select></div>
        <div class="form-row"><label>报告文号</label>
          <input id="f_report" class="input" value="${esc(f('report_no'))}">
          <span id="reportHint" style="font-size:12px;color:var(--orange);min-height:17px;display:block"></span>
        </div>
        <div class="form-row"><label>项目区域</label><input id="f_region" class="input" value="${esc(f('region'))}"></div>
        <div class="form-row"><label>委托单位</label><input id="f_client" class="input" value="${esc(f('client_unit'))}"></div>
        <div class="form-row"><label>建设单位</label><input id="f_build" class="input" value="${esc(f('build_unit'))}"></div>
        <div class="form-row"><label>施工单位</label><input id="f_construct" class="input" value="${esc(f('construct_unit'))}"></div>
        <div class="form-row"><label>委托时间</label><input id="f_entrust" class="input datepicker" type="text" readonly value="${f('entrust_date')}"></div>
        <div class="form-row"><label>时限（天）</label><input id="f_days" class="input" type="number" value="${f('deadline_days')}"></div>
        <div class="form-row"><label>项目来源</label><input id="f_source" class="input" value="${esc(f('source'))}" placeholder="公司名或其他来源，可留空；填写后可在台账按来源筛选"></div>
        <div class="form-row"><label id="f_submit_label">送审造价（元）· 对方编制送审</label><input id="f_submit" class="input" value="${p && p.submit_cents != null ? (p.submit_cents / 100) : ''}"></div>
        <div class="form-row"><label id="f_audit_label">审定造价（元）· 我方审核</label><input id="f_audit" class="input" value="${p && p.audit_cents != null ? (p.audit_cents / 100) : ''}"></div>
        <div id="f_amount_hint" style="font-size:12px;color:var(--text-3);margin:-4px 0 8px"></div>
        <div class="form-row"><label>建筑面积（m²）</label><input id="f_area" class="input" value="${f('area_m2')}"></div>
        <div class="form-row"><label>项目状态</label><select id="f_status" class="input">${options('project_status', f('status'), '')}</select></div>
        <div class="form-row" style="grid-column:1/-1">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
            <input type="checkbox" id="f_is_lead" ${f('is_lead') ? 'checked' : ''} style="width:20px;height:20px">
            本项目由我主办
          </label>
        </div>
        <div class="form-row" style="grid-column:1/-1"><label>备注</label><textarea id="f_remark" class="input">${esc(f('remark'))}</textarea></div>
      </div>`,
    footer: [
      { text: '取消', class: '' },
      { text: '保存', class: 'btn-primary', onClick: async (close) => {
        const body = {
          name: document.getElementById('f_name').value.trim(),
          code: document.getElementById('f_code').value.trim(),
          project_type: document.getElementById('f_type').value,
          report_no: document.getElementById('f_report').value.trim(),
          region: document.getElementById('f_region').value.trim(),
          client_unit: document.getElementById('f_client').value.trim(),
          build_unit: document.getElementById('f_build').value.trim(),
          construct_unit: document.getElementById('f_construct').value.trim(),
          entrust_date: document.getElementById('f_entrust').value,
          deadline_days: document.getElementById('f_days').value,
          submit_amount: document.getElementById('f_submit').value,
          audit_amount: document.getElementById('f_audit').value,
          area_m2: document.getElementById('f_area').value,
          status: document.getElementById('f_status').value,
          is_lead: document.getElementById('f_is_lead').checked,
          source: document.getElementById('f_source').value.trim(),
          remark: document.getElementById('f_remark').value.trim(),
        };
        try {
          if (isEdit) await api(`/api/projects/${id}`, { method: 'PATCH', body });
          else await api('/api/projects', { method: 'POST', body });
          close(); toast('已保存'); reload();
        } catch (e) { err(e.message); }
      } },
    ],
    // 文号重复：仅提示，不阻止保存（PRD FR-PRJ-09）
    onMount: (bodyEl) => {
      // 金额字段随项目类型变化（2i，按关键字自动适配，新增类型无需改代码）：
      //   含"编制" → 第一栏显示「编制造价（我方编制）」，第二栏「审定造价（对方审核）」
      //   含"审核" → 第一栏显示「送审造价（对方编制送审）」，第二栏「审定造价（我方审核）」
      //   其余     → 默认按编制模式显示
      const typeSel = bodyEl.querySelector('#f_type');
      const firstLabel = bodyEl.querySelector('#f_submit_label');
      const submitRow = bodyEl.querySelector('#f_submit') && bodyEl.querySelector('#f_submit').closest('.form-row');
      const auditLabel = bodyEl.querySelector('#f_audit_label');
      const amountHint = bodyEl.querySelector('#f_amount_hint');
      const applyAmountMode = () => {
        if (!typeSel || !submitRow) return;
        const t = String(typeSel.value || '');
        const isAudit = t.includes('审核');
        if (auditLabel) auditLabel.textContent = isAudit ? '审定造价（元）· 我方审核' : '审定造价（元）· 对方审核';
        if (firstLabel) {
          firstLabel.textContent = isAudit ? '送审造价（元）· 对方编制送审' : '编制造价（元）· 我方编制';
        }
        if (amountHint) amountHint.textContent = isAudit
          ? '审核类：登记送审金额与审定金额后，自动计算核减额、核减率'
          : '编制类：第一栏填我方编制的造价，第二栏填对方审核后的审定金额（如有）';
      };
      if (typeSel) typeSel.addEventListener('change', applyAmountMode);
      applyAmountMode();

      const input = bodyEl.querySelector('#f_report');
      const hint = bodyEl.querySelector('#reportHint');
      if (!input || !hint) return;
      const check = async () => {
        const no = input.value.trim();
        if (!no) { hint.textContent = ''; return; }
        try {
          const r = await api(`/api/projects/check-report-no?no=${encodeURIComponent(no)}`);
          if (r.exists && r.project && Number(r.project.id) !== Number(id)) {
            hint.textContent = `注意：该文号已用于「${r.project.name}」`;
          } else if (r.exists) {
            hint.textContent = '注意：该文号已存在';
          } else {
            hint.textContent = '';
          }
        } catch { hint.textContent = ''; }
      };
      input.addEventListener('blur', check);
      input.addEventListener('change', check);
    },
  });
}
