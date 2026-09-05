'use strict';

// 项目详情（FR-DET-* / FR-STG-* / FR-DOC-* / FR-FEE-* / FR-ATT-*）

import { api } from '../api.js';
import { state } from '../state.js';
import { esc, dash } from '../util/dom.js';
import { fmt, fmtY } from '../util/money.js';
import { md } from '../util/date.js';
import { openModal } from '../components/modal.js';
import { toast, err } from '../components/toast.js';
import { ensureDicts, options, dict } from '../dicts.js';
import { markdownToHtml, toggleTask } from '../util/markdown.js';
import { toPicker } from '../components/datepicker.js';
import { markdownToolbar } from '../components/mdtoolbar.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

// 进度节点"加入计划"：选某一天（日期框 + 快速模板）
function isoDate(n) {
  const d = new Date(); d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function openJoinPlanModal(stageId) {
  openModal({
    title: '加入计划',
    body: `
      <div class="form-row"><label>加入日期</label><input id="joinDate" class="input datepicker" readonly value="${isoDate(0)}"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
        <button class="btn btn-sm" data-jt="0">今天</button>
        <button class="btn btn-sm" data-jt="1">明天</button>
        <button class="btn btn-sm" data-jt="2">后天</button>
        <button class="btn btn-sm" data-jt="7">下周</button>
      </div>
      <p style="color:var(--text-3);font-size:12px;margin:10px 0 0">可点快速模板或直接改日期，然后点「加入计划」。</p>`,
    footer: [
      { text: '取消', class: '' },
      { text: '加入计划', class: 'btn-primary', onClick: async (close) => {
        const plan = document.getElementById('joinDate').value;
        if (!plan) { err('请选择日期'); return; }
        try {
          const r = await api('/api/todos/from-stage', { method: 'POST', body: { stage_id: stageId, plan_date: plan } });
          close(); toast(r.duplicated ? '该节点已在计划中' : `已加入 ${plan} 计划`);
        } catch (e) { err(e.message); }
      } },
    ],
    onMount: (bodyEl) => {
      const inp = bodyEl.querySelector('#joinDate');
      toPicker(inp);
      bodyEl.querySelectorAll('[data-jt]').forEach((b) => b.addEventListener('click', () => {
        inp.value = isoDate(Number(b.dataset.jt));
      }));
    },
  });
}

export async function load(params) {
  await ensureDicts();
  state.currentProject = await api(`/api/projects/${params.id}`);
}

async function reload(id) { await load({ id }); refresh(); }

export function render(viewEl, params) {
  const d = state.currentProject;
  if (!d) { viewEl.innerHTML = `<div class="empty">项目不存在</div>`; return; }
  const p = d.project;
  const tab = params.tab || 'overview';

  viewEl.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px">
        <div>
          <div style="font-size:18px;font-weight:500">${esc(p.name)}
            ${p.is_lead ? '<span class="badge" style="background:var(--primary-light);color:var(--primary-dark)">主办</span>' : ''}
            ${p.is_bad_debt ? '<span class="badge gray">坏账</span>' : ''}
          </div>
          <div style="color:var(--text-3);font-size:12px">${esc(dash(p.code))} · ${esc(dash(p.project_type))} · ${esc(dash(p.region))}</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-sm" data-action="edit">编辑</button>
          <button class="btn btn-sm" data-action="baddebt">${p.is_bad_debt ? '取消坏账' : '标记坏账'}</button>
          <button class="btn btn-sm btn-danger" data-action="delete">删除</button>
        </div>
      </div>
      <div style="display:flex;gap:14px;margin:14px 0 0;flex-wrap:wrap">
        ${[['overview', '概览'], ['stages', '进度节点'], ['docs', '资料与往来'], ['party', '参与方'], ['fees', '收费与附件']]
          .map(([k, label]) => `<a class="link" data-tab="${k}" href="#/projects/${p.id}/${k}"${tab === k ? ' style="color:var(--primary);font-weight:500"' : ''}>${label}</a>`).join('')}
      </div>
    </div>
    <div id="tabBody"></div>`;

  const tabBody = viewEl.querySelector('#tabBody');
  if (tab === 'stages') renderStages(tabBody, p, d);
  else if (tab === 'docs') renderDocs(tabBody, p, d);
  else if (tab === 'party') renderParty(tabBody, p, d);
  else if (tab === 'fees') renderFees(tabBody, p, d);
  else renderOverview(tabBody, p, d);

  viewEl.querySelector('[data-action="edit"]').addEventListener('click', async () => {
    const { openProjectModal } = await import('./projects.js');
    openProjectModal(p.id);
  });
  viewEl.querySelector('[data-action="baddebt"]').addEventListener('click', async () => {
    await api(`/api/projects/${p.id}/bad-debt`, { method: 'PATCH', body: { is_bad_debt: !p.is_bad_debt } });
    toast('已更新坏账标记'); reload(p.id);
  });
  viewEl.querySelector('[data-action="delete"]').addEventListener('click', async () => {
    if (!confirm('确定删除该项目？可到「数据与设置 → 回收站」还原')) return;
    await api(`/api/projects/${p.id}`, { method: 'DELETE' });
    location.hash = '#/projects';
  });
}

function progressBar(p, stages) {
  const done = stages.filter((s) => s.status === '已完成').length;
  const total = stages.length || 1;
  const labels = stages.map((s) => `<span class="${s.status === '已完成' ? 'done' : (s.id === p.current_stage_id ? 'current' : '')}">${esc(s.name)}</span>`).join('');
  const bars = stages.map((s) => `<div class="step ${s.status === '已完成' ? 'done' : (s.id === p.current_stage_id ? 'current' : '')}"></div>`).join('');
  return `<div class="progress">${bars}</div><div class="progress-labels">${labels}</div><div style="color:var(--text-3);font-size:12px;margin-top:6px">已完成 ${done}/${stages.length} 阶段</div>`;
}

function renderOverview(el, p, d) {
  // 核减额/核减率在此函数内计算（此前在 render() 里定义，此处引用会 ReferenceError）
  const cut = p.cut_cents != null ? fmt(p.cut_cents) : '—';
  const cutRate = p.cut_rate != null ? p.cut_rate + '%' : '—';
  const row = (label, val) => `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border)"><span style="color:var(--text-2)">${label}</span><span>${val}</span></div>`;

  // 金额字段随类型适配（2i）：
  //   编制类（含"编制"）→ 编制造价（我方编制）+ 审定造价（对方审核），不显示核减
  //   审核类（含"审核"）→ 送审造价（对方编制送审）+ 审定造价（我方审核）+ 核减额/核减率
  //   其余类型默认按编制类显示
  const isAudit = String(p.project_type || '').includes('审核');
  const fmtAmt = (cents) => (cents != null ? fmtY(cents) : '—');
  const amountRows = isAudit
    ? `${row('送审造价 · 对方编制送审', fmtAmt(p.submit_cents))}
       ${row('审定造价 · 我方审核', fmtAmt(p.audit_cents))}
       ${row('核减额', cut)}
       ${row('核减率', cutRate)}`
    : `${row('编制造价 · 我方编制', fmtAmt(p.submit_cents))}
       ${row('审定造价 · 对方审核', fmtAmt(p.audit_cents))}`;
  const handlers = d.handlers.length ? d.handlers.map((h) => `${esc(dash(h.major_type))}:${esc(h.handler_name)}`).join('、') : '—';
  el.innerHTML = `<div class="grid grid-2">
    <div class="card"><div class="card-head"><h2>基础信息</h2></div>
      ${row('报告文号', esc(dash(p.report_no)))}
      ${row('委托单位', esc(dash(p.client_unit)))}
      ${row('建设单位', esc(dash(p.build_unit)))}
      ${row('施工单位', esc(dash(p.construct_unit)))}
      ${row('委托时间', md(p.entrust_date))}
      ${row('应完成日期', md(p.deadline_date))}
      ${row('其他专业经办', handlers)}
    </div>
    <div class="card"><div class="card-head"><h2>造价数据</h2></div>
      ${amountRows}
      ${row('单方造价', p.unit_price != null ? p.unit_price + ' 元/m²' : '—')}
      ${row('建筑面积', p.area_m2 != null ? p.area_m2 + ' m²' : '—')}
    </div>
    <div class="card" style="grid-column:1/-1"><div class="card-head"><h2>进度</h2></div>${progressBar(p, d.stages)}</div>
    <div class="card" style="grid-column:1/-1">
      <div class="card-head"><h2>备忘</h2>
        <span>
          <button class="btn btn-sm" data-notes-mode>${p.notes ? '编辑' : '写备忘'}</button>
        </span>
      </div>
      <div style="font-size:12px;color:var(--text-3);margin-bottom:8px">点上方按钮插入<b>加粗</b>、标题、列表、<b>待办勾选</b>等，右侧实时预览效果。</div>
      <div id="notesView" class="md-body">${p.notes ? markdownToHtml(p.notes) : '<span style="color:var(--text-3)">还没有备忘，点右上「写备忘」</span>'}</div>
      <div id="notesEdit" style="display:none">
        <div class="md-split">
          <div class="md-src">
            <textarea id="notesInput" class="input" style="min-height:200px;font-family:Consolas,monospace;font-size:13px;line-height:1.6"
                      placeholder="# 阶段记录&#10;- [ ] 待办事项·在预览里可直接点勾&#10;- **9月5日**：收齐资料"></textarea>
          </div>
          <div class="md-live">
            <div class="md-live-label">实时预览</div>
            <div id="notesLive" class="md-body"></div>
          </div>
        </div>
        <div style="display:flex;gap:8px;margin-top:8px">
          <button class="btn btn-primary" data-notes-save>保存</button>
          <button class="btn" data-notes-cancel>取消</button>
        </div>
      </div>
    </div>
  </div>`;

  // 备忘：编辑/预览切换 + 保存
  const notesView = el.querySelector('#notesView');
  const notesEdit = el.querySelector('#notesEdit');
  const modeBtn = el.querySelector('[data-notes-mode]');
  if (modeBtn) modeBtn.addEventListener('click', () => {
    const editing = notesEdit.style.display !== 'none';
    if (editing) {
      notesEdit.style.display = 'none';
      notesView.style.display = '';
      modeBtn.textContent = p.notes ? '编辑' : '写备忘';
    } else {
      const ta = el.querySelector('#notesInput');
      ta.value = p.notes || '';
      markdownToolbar(ta);
      renderLive(el);
      ta.focus();
      notesView.style.display = 'none';
      notesEdit.style.display = '';
      modeBtn.textContent = '预览';
    }
  });
  // 实时预览：编辑时把 Markdown 渲染到右侧
  function renderLive(el) {
    const ta = el.querySelector('#notesInput');
    const live = el.querySelector('#notesLive');
    if (!ta || !live) return;
    live.innerHTML = markdownToHtml(ta.value);
    bindLiveCheckboxes(el);
  }
  // 实时预览里的任务勾选：点勾翻转源文本
  function bindLiveCheckboxes(el) {
    const ta = el.querySelector('#notesInput');
    el.querySelectorAll('#notesLive input[data-task]').forEach((cb) => cb.addEventListener('change', () => {
      const next = toggleTask(ta.value, Number(cb.dataset.task));
      ta.value = next;
      renderLive(el);
    }));
  }
  {
    const ta = el.querySelector('#notesInput');
    if (ta) ta.addEventListener('input', () => renderLive(el));
  }
  // 勾选任务：预览态直接点勾，翻转源文本里对应任务并自动保存（渲染函数单向，刷新由本函数统一重绑）
  function bindNotesCheckboxes() {
    el.querySelectorAll('#notesView input[data-task]').forEach((cb) => cb.addEventListener('change', async () => {
      try {
        const next = toggleTask(p.notes, Number(cb.dataset.task));
        await api(`/api/projects/${p.id}`, { method: 'PATCH', body: { notes: next } });
        p.notes = next;                     // 就地更新，避免整页刷新丢滚动位置
        notesView.innerHTML = markdownToHtml(next);
        bindNotesCheckboxes();
      } catch (e) { err(e.message); }
    }));
  }
  bindNotesCheckboxes();

  const cancelBtn = el.querySelector('[data-notes-cancel]');
  if (cancelBtn) cancelBtn.addEventListener('click', () => {
    notesEdit.style.display = 'none';
    notesView.style.display = '';
    modeBtn.textContent = p.notes ? '编辑' : '写备忘';
  });
  const saveBtn = el.querySelector('[data-notes-save]');
  if (saveBtn) saveBtn.addEventListener('click', async () => {
    try {
      await api(`/api/projects/${p.id}`, { method: 'PATCH', body: { notes: el.querySelector('#notesInput').value } });
      toast('备忘已保存');
      reload(p.id);
    } catch (e) { err(e.message); }
  });
}

function renderStages(el, p, d) {
  // 实际完成日期：可直接编辑，并显示完整年份（YYYY-MM-DD，不省略年）
  const DATE_STYLE = 'min-height:30px;font-size:13px;padding:2px 6px;width:132px';
  const rows = d.stages.map((s) => `
    <tr>
      <td>${esc(s.name)}</td>
      <td>${esc(s.plan_date || '—')}</td>
      <td>
        <input type="text" class="input datepicker" readonly style="${DATE_STYLE}" data-actual="${s.id}" value="${esc(s.actual_date || '')}">
      </td>
      <td>
        <input class="input" style="min-height:30px;font-size:13px;padding:2px 8px;min-width:140px"
               data-remark="${s.id}" value="${esc(s.remark || '')}" placeholder="随手记录…">
      </td>
      <td><span class="badge ${s.status === '已完成' ? 'green' : (s.id === p.current_stage_id ? 'orange' : '')}">${esc(s.status)}</span></td>
      <td style="white-space:nowrap">
        <button class="btn btn-sm" data-done="${s.id}" data-status="${s.status}">${s.status === '已完成' ? '撤销' : '完成'}</button>
        <button class="btn btn-sm" data-join="${s.id}">加入计划</button>
        <button class="btn btn-sm" data-editstage="${s.id}">修改</button>
        <button class="btn btn-sm btn-danger" data-delstage="${s.id}">删除</button>
      </td>
    </tr>`).join('');
  el.innerHTML = `<div class="card">
    <div class="card-head"><h2>进度节点</h2><button class="btn btn-sm" data-add>+ 节点</button></div>
    <div class="table-wrap"><table class="table"><thead><tr>
      <th>节点</th><th>计划日期</th><th>实际完成（可编辑）</th><th>备注</th><th>状态</th><th>操作</th>
    </tr></thead><tbody>${rows}</tbody></table></div>
  </div>`;

  // 备注随手记（失焦即存）
  el.querySelectorAll('[data-remark]').forEach((inp) => inp.addEventListener('change', async () => {
    await api(`/api/stages/${inp.dataset.remark}`, { method: 'PATCH', body: { remark: inp.value.trim() } });
    toast('备注已保存'); reload(p.id);
  }));

  // 修改实际完成日期：有值即视为已完成，清空则回退为进行中
  el.querySelectorAll('[data-actual]').forEach((inp) => {
    toPicker(inp);
    inp.addEventListener('change', async () => {
      const v = inp.value || null;
      await api(`/api/stages/${inp.dataset.actual}`, {
        method: 'PATCH',
        body: v ? { actual_date: v, status: '已完成' } : { actual_date: null, status: '进行中' },
      });
      toast(v ? '已记录完成日期' : '已清空完成日期');
      reload(p.id);
    });
  });

  el.querySelectorAll('[data-done]').forEach((b) => b.addEventListener('click', async () => {
    const done = b.dataset.status !== '已完成';
    await api(`/api/stages/${b.dataset.done}`, { method: 'PATCH', body: { status: done ? '已完成' : '进行中' } });
    reload(p.id);
  }));
  el.querySelectorAll('[data-join]').forEach((b) => b.addEventListener('click', () => {
    openJoinPlanModal(Number(b.dataset.join));
  }));
  el.querySelector('[data-add]').addEventListener('click', () => {
    stageModal();
  });

  // 节点修改 / 删除（2f：修改+删除放行尾，与其他操作分开）
  el.querySelectorAll('[data-editstage]').forEach((b) => b.addEventListener('click', () => {
    const s = d.stages.find((x) => x.id === Number(b.dataset.editstage));
    if (s) stageModal(s);
  }));
  el.querySelectorAll('[data-delstage]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('删除该节点？')) return;
    await api(`/api/stages/${b.dataset.delstage}`, { method: 'DELETE' });
    toast('已删除'); reload(p.id);
  }));

  function stageModal(s) {
    openModal({
      title: s ? '修改节点' : '新增节点',
      onMount: (bodyEl) => { toPicker(bodyEl.querySelector('#s_date')); },
      body: `<div class="form-row"><label>节点名称 <span class="req">*</span></label><input id="s_name" class="input" value="${esc(s ? s.name : '')}"></div>
             <div class="form-row"><label>计划日期</label><input id="s_date" class="input datepicker" type="text" readonly value="${esc(s ? (s.plan_date || '') : '')}"></div>`,
      footer: [{ text: '取消', class: '' }, { text: s ? '保存' : '添加', class: 'btn-primary', onClick: async (close) => {
        const name = document.getElementById('s_name').value.trim();
        if (!name) { err('节点名称必填'); return; }
        try {
          if (s) await api(`/api/stages/${s.id}`, { method: 'PATCH', body: { name, plan_date: document.getElementById('s_date').value } });
          else await api(`/api/projects/${p.id}/stages`, { method: 'POST', body: { name, plan_date: document.getElementById('s_date').value } });
          close(); toast('已保存'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  }
}

function renderDocs(el, p, d) {
  const docs = d.docItems.map((x) => `
    <tr><td>${esc(x.name)} ${x.is_required ? '<span class="badge red">必需</span>' : ''}</td>
    <td>${x.received ? '<span class="badge green">已收到</span>' : '<span class="badge orange">缺</span>'}</td>
    <td style="white-space:nowrap">
      <button class="btn btn-sm" data-doc="${x.id}" data-r="${x.received}">${x.received ? '取消' : '标记收到'}</button>
      <button class="btn btn-sm" data-editdoc="${x.id}">修改</button>
      <button class="btn btn-sm btn-danger" data-deldoc="${x.id}">删除</button>
    </td></tr>`).join('')
    || '<tr><td colspan="3"><div class="empty">还没有资料，点右上「+ 增加资料」自己填</div></td></tr>';

  // 往来记录（含截图缩略图）
  const corr = d.correspondences.slice(0, 20).map((c) => {
    const imgs = (c.images || []).map((im) =>
      `<a href="/api/correspondence-images/${im.id}/raw" target="_blank" title="${esc(im.file_name)}">
         <img src="/api/correspondence-images/${im.id}/raw" loading="lazy"
              style="width:56px;height:56px;object-fit:cover;border-radius:6px;border:1px solid var(--border);margin:0 6px 6px 0">
       </a>`).join('');
    return `<div style="padding:8px 0;border-bottom:1px solid var(--border)">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <div>
          <span class="badge">${esc(c.direction || '')}</span>
          ${c.channel ? `<span class="badge">${esc(c.channel)}</span>` : ''}
          ${c.counterpart ? esc(c.counterpart) : ''}
          <span style="color:var(--text-3);font-size:12px;margin-left:6px">${esc(String(c.occur_at).slice(0, 16))}</span>
        </div>
        <button class="btn btn-sm" data-editcorr="${c.id}">修改</button>
        <button class="btn btn-sm btn-danger" data-delcorr="${c.id}">删除</button>
      </div>
      <div style="margin:4px 0">${esc(c.summary)}</div>
      ${imgs ? `<div style="display:flex;flex-wrap:wrap">${imgs}</div>` : ''}
    </div>`;
  }).join('') || '<div class="empty">暂无往来记录</div>';

  el.innerHTML = `<div class="grid grid-2">
    <div class="card">
      <div class="card-head"><h2>资料清单</h2><button class="btn btn-sm" data-adddoc>+ 增加资料</button></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>资料</th><th>状态</th><th></th></tr></thead><tbody>${docs}</tbody></table></div>
    </div>
    <div class="card">
      <div class="card-head"><h2>往来记录</h2><button class="btn btn-sm" data-corr>+ 记录</button></div>
      <div style="font-size:12px;color:var(--text-3);margin-bottom:6px">新增记录时可直接 Ctrl+V 粘贴多张截图</div>
      ${corr}
    </div>
  </div>`;

  el.querySelectorAll('[data-doc]').forEach((b) => b.addEventListener('click', async () => {
    await api(`/api/docs/${b.dataset.doc}`, { method: 'PATCH', body: { received: b.dataset.r === '0' } });
    reload(p.id);
  }));
  el.querySelectorAll('[data-deldoc]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('删除这项资料？')) return;
    await api(`/api/docs/${b.dataset.deldoc}`, { method: 'DELETE' });
    toast('已删除'); reload(p.id);
  }));
  el.querySelectorAll('[data-editdoc]').forEach((b) => b.addEventListener('click', () => {
    const x = d.docItems.find((t) => t.id === Number(b.dataset.editdoc));
    if (!x) return;
    openModal({
      title: '修改资料',
      body: `<div class="form-row"><label>资料名称 <span class="req">*</span></label><input id="d_name" class="input" value="${esc(x.name)}"></div>
             <div class="form-row"><label style="display:flex;align-items:center;gap:8px;cursor:pointer">
               <input type="checkbox" id="d_req" ${x.is_required ? 'checked' : ''} style="width:20px;height:20px"> 必需</label></div>`,
      footer: [{ text: '取消', class: '' }, { text: '保存', class: 'btn-primary', onClick: async (close) => {
        const name = document.getElementById('d_name').value.trim();
        if (!name) { err('资料名称必填'); return; }
        try {
          await api(`/api/docs/${x.id}`, { method: 'PATCH', body: { name, is_required: document.getElementById('d_req').checked } });
          close(); toast('已保存'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  }));

  // 自定义增加资料（替代原来无效的「套用模板」）
  el.querySelector('[data-adddoc]').addEventListener('click', () => {
    openModal({
      title: '增加资料',
      body: `<div class="form-row"><label>资料名称 <span class="req">*</span></label>
               <input id="d_name" class="input" placeholder="如：施工合同 / 竣工图纸 / 询价记录">
             </div>
             <div class="form-row">
               <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
                 <input type="checkbox" id="d_req" checked style="width:20px;height:20px"> 必需（缺件会进入筛选）
               </label>
             </div>`,
      footer: [{ text: '取消', class: '' }, { text: '添加', class: 'btn-primary', onClick: async (close) => {
        const name = document.getElementById('d_name').value.trim();
        if (!name) { err('资料名称必填'); return; }
        try {
          await api(`/api/projects/${p.id}/docs`, { method: 'POST', body: { name, is_required: document.getElementById('d_req').checked } });
          close(); toast('已添加'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  });

  // 修改往来记录（方向/渠道/对方/摘要）
  el.querySelectorAll('[data-editcorr]').forEach((b) => b.addEventListener('click', () => {
    const c = d.correspondences.find((x) => x.id === Number(b.dataset.editcorr));
    if (!c) return;
    openModal({
      title: '修改往来记录',
      body: `<div class="form-row"><label>方向</label><select id="c_dir" class="input">${options('corr_direction', c.direction, '')}</select></div>
        <div class="form-row"><label>渠道</label><select id="c_ch" class="input">${options('corr_channel', c.channel, '')}</select></div>
        <div class="form-row"><label>对方</label><input id="c_who" class="input" value="${esc(c.counterpart || '')}"></div>
        <div class="form-row"><label>内容摘要 <span class="req">*</span></label><textarea id="c_sum" class="input">${esc(c.summary || '')}</textarea></div>`,
      footer: [{ text: '取消', class: '' }, { text: '保存', class: 'btn-primary', onClick: async (close) => {
        const summary = document.getElementById('c_sum').value.trim();
        if (!summary) { err('内容摘要必填'); return; }
        try {
          await api(`/api/correspondences/${c.id}`, { method: 'PATCH', body: {
            direction: document.getElementById('c_dir').value,
            channel: document.getElementById('c_ch').value,
            counterpart: document.getElementById('c_who').value.trim(),
            summary,
          } });
          close(); toast('已保存'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  }));

  // 删除往来记录（含其截图）
  el.querySelectorAll('[data-delcorr]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('删除这条往来记录？其中的截图也会一并删除。')) return;
    await api(`/api/correspondences/${b.dataset.delcorr}`, { method: 'DELETE' });
    toast('已删除'); reload(p.id);
  }));

  // 往来记录：支持粘贴/选择多张截图
  el.querySelector('[data-corr]').addEventListener('click', () => {
    // 关键：pendingFiles 必须在 openModal 之前声明，
    // 否则 onMount 里访问它会触发 TDZ 报错（Cannot access before initialization）
    let pendingFiles = [];

    openModal({
      title: '新增往来记录',
      body: `
        <div class="form-row"><label>方向</label><select id="c_dir" class="input">${options('corr_direction', '收文', '')}</select></div>
        <div class="form-row"><label>渠道</label><select id="c_ch" class="input">${options('corr_channel', '电话', '')}</select></div>
        <div class="form-row"><label>对方</label><input id="c_who" class="input"></div>
        <div class="form-row"><label>内容摘要 <span class="req">*</span></label><textarea id="c_sum" class="input"></textarea></div>
        <div class="form-row">
          <label>截图（可粘贴多张）</label>
          <div id="c_paste" contenteditable="true" class="input"
               style="min-height:60px;background:#FAFBFC;color:var(--text-3)">点这里，按 Ctrl+V 粘贴截图</div>
          <input type="file" id="c_files" multiple accept="image/*" style="margin-top:8px">
          <div id="c_thumbs" style="display:flex;flex-wrap:wrap;margin-top:8px"></div>
        </div>`,
      footer: [{ text: '取消', class: '' }, { text: '保存', class: 'btn-primary', onClick: saveCorr }],
      onMount: (bodyEl) => bindImagePicker(bodyEl),
    });

    function renderThumbs(bodyEl) {
      const box = bodyEl.querySelector('#c_thumbs');
      box.innerHTML = '';
      pendingFiles.forEach((f, i) => {
        const wrap = document.createElement('div');
        wrap.style.cssText = 'position:relative;margin:0 8px 8px 0';
        const img = document.createElement('img');
        img.src = URL.createObjectURL(f);
        img.style.cssText = 'width:64px;height:64px;object-fit:cover;border-radius:6px;border:1px solid #E3E6EA';
        const del = document.createElement('button');
        del.textContent = '×';
        del.style.cssText = 'position:absolute;top:-6px;right:-6px;width:22px;height:22px;border-radius:50%;border:none;background:#C0392B;color:#fff;cursor:pointer;line-height:1';
        del.addEventListener('click', () => { pendingFiles.splice(i, 1); renderThumbs(bodyEl); });
        wrap.appendChild(img); wrap.appendChild(del);
        box.appendChild(wrap);
      });
    }
    function bindImagePicker(bodyEl) {
      const pick = (files) => {
        for (const f of files) if (f.type.startsWith('image/')) pendingFiles.push(f);
        renderThumbs(bodyEl);
      };
      bodyEl.querySelector('#c_paste').addEventListener('paste', (e) => {
        const items = (e.clipboardData && e.clipboardData.items) || [];
        const files = [];
        for (const it of items) {
          if (it.type.startsWith('image/')) { const f = it.getAsFile(); if (f) files.push(f); }
        }
        if (files.length) { pick(files); e.preventDefault(); }
      });
      bodyEl.querySelector('#c_files').addEventListener('change', (e) => pick(e.target.files));
      renderThumbs(bodyEl);
    }
    async function saveCorr(close) {
      const summary = document.getElementById('c_sum').value.trim();
      if (!summary) { err('内容摘要必填'); return; }
      try {
        const r = await api(`/api/projects/${p.id}/correspondences`, {
          method: 'POST',
          body: {
            direction: document.getElementById('c_dir').value,
            channel: document.getElementById('c_ch').value,
            counterpart: document.getElementById('c_who').value.trim(),
            summary,
          },
        });
        // 上传截图
        if (pendingFiles.length) {
          const fd = new FormData();
          for (const f of pendingFiles) fd.append('file', f);
          await api(`/api/correspondences/${r.id}/images`, { method: 'POST', formData: fd }).catch((e) => err(e.message));
        }
        close(); toast('已保存'); reload(p.id);
      } catch (e) { err(e.message); }
    }
  });
}

// 参与方：联系人 + 其他专业经办（此前后端有接口、界面却无法增删，属功能缺口）
function renderParty(el, p, d) {
  const contacts = (d.contacts || []).map((c) => `
    <tr>
      <td>${esc(c.name)}</td><td>${esc(c.unit || '—')}</td>
      <td>${esc(c.role || '—')}</td><td>${esc(c.phone || '—')}</td>
      <td style="white-space:nowrap">
        <button class="btn btn-sm" data-editcon="${c.id}">修改</button>
        <button class="btn btn-sm btn-danger" data-delcon="${c.id}">删除</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="5"><div class="empty">暂无联系人</div></td></tr>';

  const handlers = (d.handlers || []).map((h) => `
    <tr>
      <td>${esc(h.major_type || '—')}</td><td>${esc(h.handler_name)}</td>
      <td class="num">${h.amount_cents != null ? fmt(h.amount_cents) : '—'}</td>
      <td>${esc(h.remark || '—')}</td>
      <td style="white-space:nowrap">
        <button class="btn btn-sm" data-edithan="${h.id}">修改</button>
        <button class="btn btn-sm btn-danger" data-delhan="${h.id}">删除</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="5"><div class="empty">暂无其他专业经办</div></td></tr>';

  el.innerHTML = `<div class="grid grid-2">
    <div class="card">
      <div class="card-head"><h2>联系人</h2><button class="btn btn-sm" data-addcon>+ 联系人</button></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>姓名</th><th>单位</th><th>角色</th><th>电话</th><th>操作</th></tr></thead>
        <tbody>${contacts}</tbody></table></div>
    </div>
    <div class="card">
      <div class="card-head"><h2>其他专业经办</h2><button class="btn btn-sm" data-addhan>+ 经办</button></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>专业类别</th><th>姓名</th><th class="num">涉及金额</th><th>备注</th><th>操作</th></tr></thead>
        <tbody>${handlers}</tbody></table></div>
    </div>
  </div>`;

  el.querySelectorAll('[data-editcon]').forEach((b) => b.addEventListener('click', () => {
    const c = (d.contacts || []).find((x) => x.id === Number(b.dataset.editcon));
    if (c) contactModal(c);
  }));
  el.querySelectorAll('[data-delcon]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('删除该联系人？')) return;
    await api(`/api/contacts/${b.dataset.delcon}`, { method: 'DELETE' });
    reload(p.id);
  }));
  el.querySelectorAll('[data-edithan]').forEach((b) => b.addEventListener('click', () => {
    const h = (d.handlers || []).find((x) => x.id === Number(b.dataset.edithan));
    if (h) handlerModal(h);
  }));
  el.querySelectorAll('[data-delhan]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('删除该经办人？')) return;
    await api(`/api/handlers/${b.dataset.delhan}`, { method: 'DELETE' });
    reload(p.id);
  }));

  function contactModal(c) {
    openModal({
      title: c ? '修改联系人' : '新增联系人',
      body: `<div class="form-row"><label>姓名 <span class="req">*</span></label><input id="cn_name" class="input" value="${esc(c ? c.name : '')}"></div>
        <div class="form-row"><label>单位</label><input id="cn_unit" class="input" value="${esc(c ? (c.unit || '') : '')}" list="unitList">
          <datalist id="unitList">${dict('unit').map((x) => `<option value="${esc(x.value)}">`).join('')}</datalist></div>
        <div class="form-row"><label>角色</label><input id="cn_role" class="input" value="${esc(c ? (c.role || '') : '')}" placeholder="如：甲方造价负责人"></div>
        <div class="form-row"><label>电话</label><input id="cn_phone" class="input" value="${esc(c ? (c.phone || '') : '')}"></div>`,
      footer: [{ text: '取消', class: '' }, { text: c ? '保存' : '添加', class: 'btn-primary', onClick: async (close) => {
        const name = document.getElementById('cn_name').value.trim();
        if (!name) { err('姓名必填'); return; }
        const body = {
          name, unit: document.getElementById('cn_unit').value.trim(),
          role: document.getElementById('cn_role').value.trim(),
          phone: document.getElementById('cn_phone').value.trim(),
        };
        try {
          if (c) await api(`/api/contacts/${c.id}`, { method: 'PATCH', body });
          else await api(`/api/projects/${p.id}/contacts`, { method: 'POST', body });
          close(); toast('已保存'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  }
  el.querySelector('[data-addcon]').addEventListener('click', () => contactModal(null));

  function handlerModal(h) {
    openModal({
      title: h ? '修改专业经办' : '新增其他专业经办',
      body: `<div class="form-row"><label>专业类别</label><select id="hn_major" class="input">${options('major_type', h ? h.major_type : '', '—')}</select></div>
        <div class="form-row"><label>姓名 <span class="req">*</span></label><input id="hn_name" class="input" value="${esc(h ? h.handler_name : '')}"></div>
        <div class="form-row"><label>涉及金额（元）</label><input id="hn_amount" class="input" value="${h && h.amount_cents != null ? (h.amount_cents / 100) : ''}" placeholder="该经办涉及的费用金额，可留空"></div>
        <div class="form-row"><label>备注</label><input id="hn_remark" class="input" value="${esc(h ? (h.remark || '') : '')}"></div>`,
      footer: [{ text: '取消', class: '' }, { text: h ? '保存' : '添加', class: 'btn-primary', onClick: async (close) => {
        const name = document.getElementById('hn_name').value.trim();
        if (!name) { err('姓名必填'); return; }
        const body = {
          major_type: document.getElementById('hn_major').value || null,
          handler_name: name,
          amount: document.getElementById('hn_amount').value,
          remark: document.getElementById('hn_remark').value.trim(),
        };
        try {
          if (h) await api(`/api/handlers/${h.id}`, { method: 'PATCH', body });
          else await api(`/api/projects/${p.id}/handlers`, { method: 'POST', body });
          close(); toast('已保存'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  }
  el.querySelector('[data-addhan]').addEventListener('click', () => handlerModal(null));
}

function renderFees(el, p, d) {
  const fees = d.fees.map((f) => {
    const received = d.payments.filter((pm) => pm.fee_id === f.id).reduce((a, pm) => a + pm.amount_cents, 0);
    const unpaid = f.fee_cents - received;
    return `<tr><td>${esc(f.fee_name)}</td><td class="num">${fmt(f.fee_cents)}</td><td class="num">${fmt(received)}</td><td class="num" style="color:var(--red)">${fmt(unpaid)}</td>
      <td style="white-space:nowrap">
        <button class="btn btn-sm" data-pay="${f.id}">收款</button>
        <button class="btn btn-sm" data-flow="${f.id}">流水(${d.payments.filter((x) => x.fee_id === f.id).length})</button>
        <button class="btn btn-sm" data-editfee="${f.id}">修改</button>
        <button class="btn btn-sm btn-danger" data-delfee="${f.id}">删除</button>
      </td></tr>`;
  }).join('');
  const atts = d.attachments.map((a) => `<tr><td><a class="link" href="/api/attachments/${a.id}/raw" target="_blank">${esc(a.file_name)}</a></td>
    <td><select class="input" data-cat="${a.id}" style="min-height:30px;font-size:13px">${options('attach_cat', a.category, '未分类')}</select></td>
    <td>${(a.file_size / 1024).toFixed(1)}KB</td>
    <td><button class="btn btn-sm" data-attdel="${a.id}">删除</button></td></tr>`).join('');
  el.innerHTML = `<div class="grid grid-2">
    <div class="card"><div class="card-head"><h2>收费</h2><button class="btn btn-sm" data-addfee>+ 费用</button></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>费用</th><th class="num">应收</th><th class="num">已收</th><th class="num">未收</th><th></th></tr></thead>
      <tbody>${fees || '<tr><td colspan="5">暂无费用</td></tr>'}</tbody></table></div>
    </div>
    <div class="card">
      <div class="card-head"><h2>附件上传</h2>
        <span>
          <input type="file" id="attInput" multiple style="display:none">
          <button class="btn btn-sm" data-upload>上传任意文件</button>
        </span>
      </div>
      <div style="font-size:12px;color:var(--text-3);margin-bottom:8px">不限格式、不限大小（PDF / 图片 / Word / Excel / 压缩包等均可；分类可直接点标签选择）</div>
      <div class="table-wrap"><table class="table"><thead><tr><th>文件</th><th>分类</th><th>大小</th><th></th></tr></thead>
      <tbody>${atts || '<tr><td colspan="4"><div class="empty">暂无附件</div></td></tr>'}</tbody></table></div>
    </div>
  </div>`;

  el.querySelectorAll('[data-pay]').forEach((b) => b.addEventListener('click', () => {
    openModal({
      title: '登记收款',
      body: `<div class="form-row"><label>金额（元）</label><input id="p_amt" class="input" type="number" step="0.01"></div>
        <div class="form-row"><label>方式</label><select id="p_m" class="input">${['转账', '现金', '其他'].map((s) => `<option>${s}</option>`).join('')}</select></div>`,
      footer: [{ text: '取消', class: '' }, { text: '登记', class: 'btn-primary', onClick: async (close) => {
        const amount = document.getElementById('p_amt').value;
        if (!amount) { err('请填写收款金额'); return; }
        try {
          await api(`/api/fees/${b.dataset.pay}/payments`, { method: 'POST', body: { amount, method: document.getElementById('p_m').value } });
          close(); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  }));
  // 删除费用（连同其收款流水）
  el.querySelectorAll('[data-delfee]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('删除这笔费用？已登记的收款流水也会一并删除。')) return;
    await api(`/api/fees/${b.dataset.delfee}`, { method: 'DELETE' });
    toast('已删除'); reload(p.id);
  }));

  // 修改费用：名称/应收金额/约定收款日期/备注
  el.querySelectorAll('[data-editfee]').forEach((b) => b.addEventListener('click', () => {
    const fee = (d.fees || []).find((x) => x.id === Number(b.dataset.editfee));
    if (!fee) return;
    const modeName = { base_rate: '基数费率', cut_rate: '核减提成', fixed: '固定金额' }[fee.calc_mode] || fee.calc_mode;
    openModal({
      title: '修改费用',
      onMount: (bodyEl) => { toPicker(bodyEl.querySelector('#ef_due')); },
      body: `<div class="form-row"><label>费用名称 <span class="req">*</span></label>
          <input id="ef_name" class="input" value="${esc(fee.fee_name)}" list="feeNameList2">
          <datalist id="feeNameList2">${dict('fee_name').map((x) => `<option value="${esc(x.value)}">`).join('')}</datalist></div>
        <div class="form-row"><label>计费方式</label><input class="input" value="${esc(modeName)}" disabled></div>
        <div class="form-row"><label>应收金额（元）</label><input id="ef_amount" class="input" value="${fee.fee_cents != null ? (fee.fee_cents / 100) : ''}"></div>
        <div class="form-row"><label>约定收款日期</label><input id="ef_due" class="input datepicker" type="text" readonly value="${esc(fee.due_date || '')}"></div>
        <div class="form-row"><label>备注</label><input id="ef_remark" class="input" value="${esc(fee.remark || '')}"></div>`,
      footer: [{ text: '取消', class: '' }, { text: '保存', class: 'btn-primary', onClick: async (close) => {
        const name = document.getElementById('ef_name').value.trim();
        if (!name) { err('费用名称必填'); return; }
        try {
          await api(`/api/fees/${fee.id}`, { method: 'PATCH', body: {
            fee_name: name,
            fee_cents: document.getElementById('ef_amount').value,
            due_date: document.getElementById('ef_due').value || null,
            remark: document.getElementById('ef_remark').value.trim() || null,
          } });
          close(); toast('已保存'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  }));

  // 收款流水：可单笔删除（登记错金额不必删整笔费用重来）
  el.querySelectorAll('[data-flow]').forEach((b) => b.addEventListener('click', async () => {
    const fid = Number(b.dataset.flow);
    const list = (d.payments || []).filter((x) => x.fee_id === fid);
    openModal({
      title: '收款流水',
      body: list.length
        ? `<div class="table-wrap"><table class="table"><thead><tr><th>日期</th><th class="num">金额</th><th>方式</th><th></th></tr></thead><tbody>
            ${list.map((pm) => `<tr><td>${esc(pm.pay_date)}</td><td class="num">${fmt(pm.amount_cents)}</td>
              <td>${esc(pm.method || '—')}</td>
              <td><button class="btn btn-sm btn-danger" data-delpay="${pm.id}">删除</button></td></tr>`).join('')}
           </tbody></table></div>`
        : '<div class="empty">还没有收款流水</div>',
      footer: [{ text: '关闭', class: '' }],
      onMount: (bodyEl, close) => {
        bodyEl.querySelectorAll('[data-delpay]').forEach((x) => x.addEventListener('click', async () => {
          if (!confirm('删除这笔收款？')) return;
          await api(`/api/payments/${x.dataset.delpay}`, { method: 'DELETE' });
          close(); toast('已删除'); reload(p.id);
        }));
      },
    });
  }));

  el.querySelector('[data-addfee]').addEventListener('click', () => {
    openModal({
      title: '新增应收费用',
      body: `<div class="form-row"><label>费用名称</label>
        <input id="f_name" class="input" value="咨询费" list="feeNameList" placeholder="可自定义，或从字典里选">
        <datalist id="feeNameList">${dict('fee_name').map((x) => `<option value="${esc(x.value)}">`).join('')}</datalist>
      </div>
        <div class="form-row"><label>计费方式</label><select id="f_mode" class="input">
          <option value="fixed" selected>固定金额</option><option value="base_rate">基数费率</option><option value="cut_rate">核减提成</option></select></div>
        <div class="form-row"><label>计费基数（元，基数费率时填）</label><input id="f_base" class="input" type="number" step="0.01"></div>
        <div class="form-row"><label>费率（%，如 0.3）</label><input id="f_rate" class="input" type="number" step="0.01"></div>
        <div class="form-row"><label>固定金额（元，固定金额时填）</label><input id="f_fixed" class="input" type="number" step="0.01"></div>`,
      footer: [{ text: '取消', class: '' }, { text: '保存', class: 'btn-primary', onClick: async (close) => {
        const mode = document.getElementById('f_mode').value;
        const body = { fee_name: document.getElementById('f_name').value, calc_mode: mode };
        // 提交前先按所选计费方式校验，避免后端 400 变成未处理异常把弹窗卡住
        if (mode === 'base_rate') {
          const base = document.getElementById('f_base').value;
          const rate = document.getElementById('f_rate').value;
          if (!base || !rate) { err('基数费率方式：请同时填写「计费基数」和「费率」'); return; }
          body.base_cents = base; body.rate = rate;
        } else if (mode === 'cut_rate') {
          const rate = document.getElementById('f_rate').value;
          if (!rate) { err('核减提成方式：请填写「费率」'); return; }
          body.rate = rate;
        } else {
          const fixed = document.getElementById('f_fixed').value;
          if (!fixed) { err('请填写固定金额'); return; }
          body.fee_cents = fixed;
        }
        try {
          await api(`/api/projects/${p.id}/fees`, { method: 'POST', body });
          close(); toast('已保存'); reload(p.id);
        } catch (e) { err(e.message); }
      } }],
    });
  });
  const attInput = el.querySelector('#attInput');
  el.querySelector('[data-upload]').addEventListener('click', () => attInput.click());
  attInput.addEventListener('change', async () => {
    for (const file of attInput.files) {
      const fd = new FormData(); fd.append('file', file);
      await api(`/api/projects/${p.id}/attachments`, { method: 'POST', formData: fd }).catch((e) => err(e.message));
    }
    toast('上传完成'); reload(p.id);
  });
  el.querySelectorAll('[data-attdel]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('删除该附件？')) return;
    await api(`/api/attachments/${b.dataset.attdel}`, { method: 'DELETE' });
    reload(p.id);
  }));
  el.querySelectorAll('[data-cat]').forEach((s) => s.addEventListener('change', async () => {
    await api(`/api/attachments/${s.dataset.cat}`, { method: 'PATCH', body: { category: s.value } });
    reload(p.id);
  }));
}
