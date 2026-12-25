'use strict';

// 家庭·表单与操作：资产 / 记录 / 保修 / 保养 / 用品 / 服务商 / 附件
import { api } from '../../api.js';
import { esc } from '../../util/dom.js';
import { icon } from '../../icons.js';
import { toast } from '../../components/toast.js';
import { openModal, confirmDialog } from '../../components/modal.js';
import { ensureDicts } from '../../dicts.js';
import { today } from '../../util/date.js';
import {
  S, TYPES, PROPERTY_TYPES, EQ_CATS, REC_CATS, SUP_UNITS, TITLE_PH, supplyCats, equipmentCats, eqCatLabel,
  yuanToCents, centsToYuan, opts, dateInput, bindDates, val,
} from './shared.js';

async function assetOptions() {
  const [ps, vs, es] = await Promise.all([
    api('/api/home/properties'), api('/api/home/vehicles'), api('/api/home/equipment'),
  ]);
  return [
    ...ps.map((x) => ({ type: 'PROPERTY', id: x.id, name: x.name, label: `房屋 · ${x.name}` })),
    ...vs.map((x) => ({ type: 'VEHICLE', id: x.id, name: x.name, label: `车辆 · ${x.name}` })),
    ...es.map((x) => ({ type: 'EQUIPMENT', id: x.id, name: x.name, label: `设备 · ${x.name}` })),
  ];
}

function submitFooter(text, onSubmit) {
  return [
    { text: '取消', class: '' },
    { text, class: 'btn-primary', onClick: (close) => onSubmit(close) },
  ];
}

export function propertyForm(p) {
  const own = p?.ownership === 'RENT' ? 'RENT' : 'OWN';
  openModal({
    title: p ? '编辑房屋' : '新增房屋',
    width: '760px',
    body: `<div class="prop-form-section">
      <div class="prop-form-title">基本信息</div>
      <div class="form-grid">
        <div class="form-row"><label>房屋名称<span class="req">*</span></label><input class="input" name="name" value="${esc(p?.name || '')}"></div>
        <div class="form-row"><label>类型</label><select class="input" name="type">${opts(PROPERTY_TYPES, p?.type || 'HOUSE')}</select></div>
        <div class="form-row"><label>居住方式</label><select class="input" name="ownership" id="propOwnership">
          <option value="OWN"${own === 'OWN' ? ' selected' : ''}>自有（购买）</option>
          <option value="RENT"${own === 'RENT' ? ' selected' : ''}>租赁（租住）</option>
        </select></div>
        <div class="form-row"><label>建成年份</label><input class="input" name="year_built" type="number" value="${esc(p?.year_built || '')}" placeholder="如 2018"></div>
        <div class="form-row"><label>面积（㎡）</label><input class="input" name="area_sqm" type="number" step="0.01" value="${esc(p?.area_sqm || '')}"></div>
      </div>
      <div class="form-hint" id="propOwnHint" style="margin:-4px 0 12px"></div>
      <div class="form-row"><label>地址</label><input class="input" name="address" value="${esc(p?.address || '')}"></div>
    </div>
    <div class="prop-form-section" data-own-only>
      <div class="prop-form-title">购买信息 <small>自有房屋填写</small></div>
      <div class="form-grid">
        <div class="form-row"><label>购买日期</label>${dateInput('purchase_date', p?.purchase_date)}</div>
        <div class="form-row"><label>购买价格（元）</label><input class="input" name="purchase_price" type="number" step="0.01" value="${esc(centsToYuan(p?.purchase_price_cents))}"></div>
      </div>
    </div>
    <div class="prop-form-section" data-own-only>
      <div class="prop-form-title">贷款情况 <small>选填，没有贷款可不填</small></div>
      <div class="form-grid">
        <div class="form-row"><label>贷款银行/机构</label><input class="input" name="loan_bank" value="${esc(p?.loan_bank || '')}" placeholder="如 建设银行"></div>
        <div class="form-row"><label>贷款总额（元）</label><input class="input" name="loan_total" type="number" step="0.01" value="${esc(centsToYuan(p?.loan_total_cents))}"></div>
        <div class="form-row"><label>贷款余额（元）</label><input class="input" name="loan_balance" type="number" step="0.01" value="${esc(centsToYuan(p?.loan_balance_cents))}"></div>
        <div class="form-row"><label>月供（元/月）</label><input class="input" name="mortgage_monthly" type="number" step="0.01" value="${esc(centsToYuan(p?.mortgage_monthly_cents))}"></div>
        <div class="form-row"><label>年利率（%）</label><input class="input" name="loan_rate" type="number" step="0.01" value="${esc(p?.loan_rate ?? '')}" placeholder="如 3.1"></div>
        <div class="form-row"><label>还款截止日期</label>${dateInput('loan_end_date', p?.loan_end_date)}</div>
      </div>
    </div>
    <div class="prop-form-section" data-rent-only>
      <div class="prop-form-title">租赁信息 <small>租住的房子填写</small></div>
      <div class="form-grid">
        <div class="form-row"><label>月租（元/月）</label><input class="input" name="rent" type="number" step="0.01" value="${esc(centsToYuan(p?.rent_cents))}" placeholder="如 3500"></div>
        <div class="form-row"><label>押金（元）</label><input class="input" name="deposit" type="number" step="0.01" value="${esc(centsToYuan(p?.deposit_cents))}"></div>
        <div class="form-row"><label>租期开始</label>${dateInput('lease_start', p?.lease_start)}</div>
        <div class="form-row"><label>租期结束</label>${dateInput('lease_end', p?.lease_end)}</div>
        <div class="form-row"><label>房东/出租方</label><input class="input" name="landlord" value="${esc(p?.landlord || '')}" placeholder="房东姓名或中介"></div>
        <div class="form-row"><label>房东电话</label><input class="input" name="landlord_phone" value="${esc(p?.landlord_phone || '')}"></div>
      </div>
    </div>
    <div class="prop-form-section">
      <div class="prop-form-title">备注</div>
      <div class="form-row"><textarea class="input" name="notes" rows="3">${esc(p?.notes || '')}</textarea></div>
    </div>`,
    onMount(el) {
      bindDates(el);
      const sel = el.querySelector('#propOwnership');
      const hint = el.querySelector('#propOwnHint');
      const toggle = () => {
        const rent = sel.value === 'RENT';
        el.querySelectorAll('[data-own-only]').forEach((x) => { x.style.display = rent ? 'none' : ''; });
        el.querySelectorAll('[data-rent-only]').forEach((x) => { x.style.display = rent ? '' : 'none'; });
        hint.textContent = rent ? '租赁房屋只记月租、押金、租期和房东信息，不填购买与贷款。' : '自有房屋可填购买日期/价格，贷款情况选填。';
      };
      sel.addEventListener('change', toggle);
      toggle();
    },
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const body = {
        name: val(el, 'name'), type: val(el, 'type'), address: val(el, 'address'), ownership: val(el, 'ownership'),
        purchase_date: val(el, 'purchase_date'), purchase_price_cents: yuanToCents(val(el, 'purchase_price')),
        loan_bank: val(el, 'loan_bank'), loan_total_cents: yuanToCents(val(el, 'loan_total')),
        loan_balance_cents: yuanToCents(val(el, 'loan_balance')), mortgage_monthly_cents: yuanToCents(val(el, 'mortgage_monthly')),
        loan_rate: val(el, 'loan_rate'), loan_end_date: val(el, 'loan_end_date'),
        rent_cents: yuanToCents(val(el, 'rent')), deposit_cents: yuanToCents(val(el, 'deposit')),
        lease_start: val(el, 'lease_start'), lease_end: val(el, 'lease_end'),
        landlord: val(el, 'landlord'), landlord_phone: val(el, 'landlord_phone'),
        year_built: val(el, 'year_built') || null, area_sqm: val(el, 'area_sqm') || null, notes: val(el, 'notes'),
      };
      if (!body.name) return toast('房屋名称不能为空');
      if (body.ownership === 'RENT' && body.lease_start && body.lease_end && body.lease_end < body.lease_start) {
        return toast('租期结束日期不能早于开始日期');
      }
      if (p) await api(`/api/home/properties/${p.id}`, { method: 'PUT', body });
      else await api('/api/home/properties', { method: 'POST', body });
      close();
      toast(p ? '已保存' : '已新增');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

export async function roomForm(propertyId, r) {
  const paints = (r?.paints || []).slice();
  const rowHtml = (p = {}) => `<div class="form-grid" data-paint-row style="margin-bottom:6px">
    <div class="form-row"><label>墙面</label><input class="input" data-p="surface" value="${esc(p.surface || '')}" placeholder="如 客厅墙面"></div>
    <div class="form-row"><label>色号/颜色</label><input class="input" data-p="color_name" value="${esc(p.color_name || '')}"></div>
    <div class="form-row"><label>品牌</label><input class="input" data-p="brand" value="${esc(p.brand || '')}"></div>
    <div class="form-row"><label>色值/编号</label><input class="input" data-p="color_code" value="${esc(p.color_code || '')}"></div>
  </div>`;

  openModal({
    title: r ? '编辑房间' : '新增房间',
    width: '660px',
    body: `<div class="form-grid">
      <div class="form-row"><label>房间名称<span class="req">*</span></label><input class="input" name="name" value="${esc(r?.name || '')}"></div>
      <div class="form-row"><label>楼层</label><input class="input" name="level" value="${esc(r?.level || '')}" placeholder="如 1F / 2F"></div>
      <div class="form-row"><label>面积（㎡）</label><input class="input" name="area" type="number" step="0.01" value="${esc(r?.area || '')}"></div>
      <div class="form-row"><label>尺寸</label><input class="input" name="dimensions" value="${esc(r?.dimensions || '')}" placeholder="如 4.2m × 3.6m"></div>
      <div class="form-row"><label>地板类型</label><input class="input" name="flooring_type" value="${esc(r?.flooring_type || '')}" placeholder="木地板 / 瓷砖"></div>
      <div class="form-row"><label>地板品牌/型号</label><input class="input" name="flooring_product" value="${esc(r?.flooring_product || '')}"></div>
      <div class="form-row"><label>地板铺装日期</label>${dateInput('flooring_installed', r?.flooring_installed)}</div>
    </div>
    <div class="form-row"><label>备注</label><textarea class="input" name="notes" rows="2">${esc(r?.notes || '')}</textarea></div>
    <div class="form-row"><label>墙面漆</label><div data-paints>${paints.map((x) => rowHtml(x)).join('')}</div>
      <button class="btn btn-sm" type="button" data-add-paint style="margin-top:4px">${icon('plus', { size: 14 })} 加一行墙漆</button></div>`,
    onMount(bodyEl) {
      bindDates(bodyEl);
      const box = bodyEl.querySelector('[data-paints]');
      bodyEl.querySelector('[data-add-paint]').addEventListener('click', () => {
        box.insertAdjacentHTML('beforeend', rowHtml({}));
      });
    },
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const body = {
        name: val(el, 'name'), level: val(el, 'level'), area: val(el, 'area') || null,
        dimensions: val(el, 'dimensions'), flooring_type: val(el, 'flooring_type'),
        flooring_product: val(el, 'flooring_product'), flooring_installed: val(el, 'flooring_installed'),
        notes: val(el, 'notes'),
        paints: [...el.querySelectorAll('[data-paint-row]')].map((row) => ({
          surface: row.querySelector('[data-p="surface"]').value.trim(),
          brand: row.querySelector('[data-p="brand"]').value.trim(),
          color_name: row.querySelector('[data-p="color_name"]').value.trim(),
          color_code: row.querySelector('[data-p="color_code"]').value.trim(),
        })).filter((x) => x.surface),
      };
      if (!body.name) return toast('房间名称不能为空');
      if (r) await api(`/api/home/rooms/${r.id}`, { method: 'PUT', body });
      else await api(`/api/home/properties/${propertyId}/rooms`, { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

export function vehicleForm(v) {
  openModal({
    title: v ? '编辑车辆' : '新增车辆',
    width: '640px',
    body: `<div class="form-grid">
      <div class="form-row"><label>名称<span class="req">*</span></label><input class="input" name="name" value="${esc(v?.name || '')}" placeholder="如 家用车"></div>
      <div class="form-row"><label>品牌</label><input class="input" name="make" value="${esc(v?.make || '')}"></div>
      <div class="form-row"><label>型号</label><input class="input" name="model" value="${esc(v?.model || '')}"></div>
      <div class="form-row"><label>年份</label><input class="input" name="year" type="number" value="${esc(v?.year || '')}"></div>
      <div class="form-row"><label>颜色</label><input class="input" name="color" value="${esc(v?.color || '')}"></div>
      <div class="form-row"><label>车牌号</label><input class="input" name="plate" value="${esc(v?.plate || '')}" placeholder="如 闽A12345"></div>
      <div class="form-row"><label>车架号</label><input class="input" name="vin" value="${esc(v?.vin || '')}" placeholder="17 位 VIN，可留空"></div>
      <div class="form-row"><label>购买日期</label>${dateInput('purchase_date', v?.purchase_date)}</div>
      <div class="form-row"><label>购买价格（元）</label><input class="input" name="purchase_price" type="number" step="0.01" value="${esc(centsToYuan(v?.purchase_price_cents))}"></div>
      <div class="form-row"><label>当前里程（公里）</label><input class="input" name="current_mileage" type="number" value="${esc(v?.current_mileage ?? '')}"></div>
    </div>
    <div class="form-row"><label>备注</label><textarea class="input" name="notes" rows="3">${esc(v?.notes || '')}</textarea></div>`,
    onMount: bindDates,
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const body = {
        name: val(el, 'name'), make: val(el, 'make'), model: val(el, 'model'), year: val(el, 'year') || null,
        color: val(el, 'color'), plate: val(el, 'plate'), vin: val(el, 'vin'), purchase_date: val(el, 'purchase_date'),
        purchase_price_cents: yuanToCents(val(el, 'purchase_price')),
        current_mileage: val(el, 'current_mileage') || null, meter_unit: 'KM', notes: val(el, 'notes'),
      };
      if (!body.name) return toast('车辆名称不能为空');
      if (v) await api(`/api/home/vehicles/${v.id}`, { method: 'PUT', body });
      else await api('/api/home/vehicles', { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

export async function equipmentForm(x, presetType, presetId) {
  const props = await api('/api/home/properties');
  // 类别走字典 equipment_category；强制取最新，保证字典里刚加的类别马上能选
  try { await ensureDicts(true); } catch { /* 字典拉不到用兜底 */ }
  const eqCats = equipmentCats();
  const curEqCat = x?.category ? eqCatLabel(x.category) : (eqCats[0] || '家电');
  const eqCatList = eqCats.includes(curEqCat) ? eqCats : eqCats.concat([curEqCat]);
  // 只有一处房屋时直接选中它，免得用户每次手动选
  const initialPid = x?.property_id || (presetType === 'PROPERTY' ? presetId : null)
    || (props.length === 1 ? props[0].id : null);
  let rooms = [];
  if (initialPid) {
    try { rooms = (await api(`/api/home/properties/${initialPid}`)).rooms || []; } catch { rooms = []; }
  }
  // 房间只有一个就直接选中；多个才给「未指定」
  const roomOpts = (list, cur) => {
    if (!list || !list.length) return '<option value="">未指定</option>';
    const sel = (cur !== null && cur !== undefined && cur !== '') ? Number(cur)
      : (list.length === 1 ? list[0].id : null);
    const head = list.length === 1 ? '' : '<option value="">未指定</option>';
    return head + list.map((r) => `<option value="${r.id}"${sel === r.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('');
  };
  openModal({
    title: x ? '编辑设备' : '新增设备',
    width: '680px',
    body: `<div class="form-grid">
      <div class="form-row"><label>设备名称<span class="req">*</span></label><input class="input" name="name" value="${esc(x?.name || '')}"></div>
      <div class="form-row"><label>类别</label>
        <div id="eqCatBox" style="display:flex;gap:8px;align-items:center;width:100%">
          <select class="input" name="category" id="eqCat">${eqCatList.map((c) => `<option value="${esc(c)}"${c === curEqCat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
          <button type="button" class="btn btn-sm" id="addEqCat" style="flex:none">＋ 新分类</button>
        </div>
      </div>
      <div class="form-row"><label>品牌</label><input class="input" name="manufacturer" value="${esc(x?.manufacturer || '')}"></div>
      <div class="form-row"><label>型号</label><input class="input" name="model_number" value="${esc(x?.model_number || '')}"></div>
      <div class="form-row"><label>序列号</label><input class="input" name="serial_number" value="${esc(x?.serial_number || '')}"></div>
      <div class="form-row"><label>具体位置</label><input class="input" name="location" value="${esc(x?.location || '')}" placeholder="如 厨房 / 阳台"></div>
      <div class="form-row"><label>所属房屋</label><select class="input" name="property_id">
        <option value="">未指定</option>${props.map((p) => `<option value="${p.id}"${Number(initialPid) === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select></div>
      <div class="form-row"><label>所属房间</label><select class="input" name="room_id" data-room-select>${roomOpts(rooms, x?.room_id)}</select></div>
      <div class="form-row"><label>购买日期</label>${dateInput('purchase_date', x?.purchase_date)}</div>
      <div class="form-row"><label>安装日期</label>${dateInput('install_date', x?.install_date)}</div>
      <div class="form-row"><label>购买价格（元）</label><input class="input" name="purchase_price" type="number" step="0.01" value="${esc(centsToYuan(x?.purchase_price_cents))}"></div>
    </div>
    <div class="form-row"><label>备注</label><textarea class="input" name="notes" rows="3">${esc(x?.notes || '')}</textarea></div>`,
    onMount(bodyEl) {
      bindDates(bodyEl);
      const box = bodyEl.querySelector('#eqCatBox');
      const catSelectHtml = () => `<select class="input" name="category" id="eqCat">${eqCatList.map((c) => `<option value="${esc(c)}"${c === curEqCat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
        <button type="button" class="btn btn-sm" id="addEqCat" style="flex:none">＋ 新分类</button>`;
      const bindEqCatBox = () => {
        const addBtn = box.querySelector('#addEqCat');
        if (!addBtn) return;
        addBtn.addEventListener('click', () => {
          box.innerHTML = `<input class="input" id="newEqCatName" maxlength="20" placeholder="输入新类别，如 厨房电器" style="flex:1">
            <button type="button" class="btn btn-sm" id="cancelEqCat" style="flex:none">取消</button>`;
          const inp = box.querySelector('#newEqCatName');
          inp.focus();
          box.querySelector('#cancelEqCat').addEventListener('click', () => {
            box.innerHTML = catSelectHtml();
            bindEqCatBox();
          });
        });
      };
      bindEqCatBox();
      const pSel = bodyEl.querySelector('[name="property_id"]');
      const rSel = bodyEl.querySelector('[data-room-select]');
      pSel.addEventListener('change', async () => {
        rSel.innerHTML = '<option value="">未指定</option>';
        if (!pSel.value) return;
        try {
          const d = await api(`/api/home/properties/${pSel.value}`);
          rSel.innerHTML = roomOpts(d.rooms, null);
        } catch { /* ignore */ }
      });
    },
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      // 新类别框有内容就当作本条类别，同时写入字典供下次选择
      const newCatEl = el.querySelector('#newEqCatName');
      const newCat = newCatEl ? newCatEl.value.trim() : '';
      let category = val(el, 'category');
      if (newCat) {
        category = newCat;
        try {
          await api('/api/settings/dict', { method: 'POST', body: { category: 'equipment_category', value: newCat } });
          await ensureDicts(true);
        } catch { /* 已存在或写失败：仍用这条新类别保存，不阻塞 */ }
      }
      const body = {
        name: val(el, 'name'), category, manufacturer: val(el, 'manufacturer'),
        model_number: val(el, 'model_number'), serial_number: val(el, 'serial_number'), location: val(el, 'location'),
        property_id: val(el, 'property_id') || null, room_id: val(el, 'room_id') || null,
        purchase_date: val(el, 'purchase_date'), install_date: val(el, 'install_date'),
        purchase_price_cents: yuanToCents(val(el, 'purchase_price')), notes: val(el, 'notes'),
      };
      if (!body.name) return toast('设备名称不能为空');
      if (x) await api(`/api/home/equipment/${x.id}`, { method: 'PUT', body });
      else await api('/api/home/equipment', { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

export async function recordForm(r, presetType, presetId) {
  const list = await assetOptions();
  const providers = await api('/api/home/providers').catch(() => []);
  const curType = r?.asset_type || presetType || (list[0] ? list[0].type : 'PROPERTY');
  const curId = r?.asset_id || presetId || (list[0] ? list[0].id : '');
  const options = (type, cur) => list.filter((x) => x.type === type)
    .map((x) => `<option value="${x.id}"${Number(cur) === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
  openModal({
    title: r ? '编辑记录' : '新增服务记录',
    width: '660px',
    body: `<div class="form-grid">
      <div class="form-row"><label>资产类型</label><select class="input" name="asset_type">
        ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}"${k === curType ? ' selected' : ''}>${v.label}</option>`).join('')}
      </select></div>
      <div class="form-row"><label>资产</label><select class="input" name="asset_id" data-asset-select>${options(curType, curId)}</select></div>
      <div class="form-row"><label>日期<span class="req">*</span></label>${dateInput('date', r?.date || today())}</div>
      <div class="form-row"><label>类别</label><select class="input" name="category">${opts(REC_CATS, r?.category || 'ROUTINE')}</select></div>
      <div class="form-row"><label>项目<span class="req">*</span></label><input class="input" name="title" value="${esc(r?.title || '')}" placeholder="${esc(TITLE_PH[curType] || '')}"></div>
      <div class="form-row"><label>商家</label><input class="input" name="vendor" value="${esc(r?.vendor || '')}"></div>
      <div class="form-row"><label>家政服务</label><select class="input" name="provider_id">
        <option value="">未指定</option>${providers.map((p) => `<option value="${p.id}"${Number(r?.provider_id) === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select></div>
      <div class="form-row"><label>费用（元）</label><input class="input" name="cost" type="number" step="0.01" value="${esc(centsToYuan(r?.cost_cents))}"></div>
      <div class="form-row" data-mileage-row><label>里程（公里）</label><input class="input" name="mileage_at_service" type="number" value="${esc(r?.mileage_at_service ?? '')}"></div>
    </div>
    <div class="form-row"><label>说明</label><textarea class="input" name="description" rows="3">${esc(r?.description || '')}</textarea></div>`,
    onMount(bodyEl) {
      bindDates(bodyEl);
      const tSel = bodyEl.querySelector('[name="asset_type"]');
      const aSel = bodyEl.querySelector('[data-asset-select]');
      const mRow = bodyEl.querySelector('[data-mileage-row]');
      const titleInput = bodyEl.querySelector('[name="title"]');
      const refresh = () => {
        aSel.innerHTML = options(tSel.value, null);
        mRow.style.display = tSel.value === 'VEHICLE' ? '' : 'none';
        titleInput.placeholder = TITLE_PH[tSel.value] || '';
      };
      tSel.addEventListener('change', refresh);
      refresh();
    },
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const body = {
        asset_type: val(el, 'asset_type'), asset_id: Number(val(el, 'asset_id')),
        date: val(el, 'date'), category: val(el, 'category'), title: val(el, 'title'),
        vendor: val(el, 'vendor'), provider_id: val(el, 'provider_id') || null,
        cost_cents: yuanToCents(val(el, 'cost')), description: val(el, 'description'),
        mileage_at_service: val(el, 'asset_type') === 'VEHICLE' ? (val(el, 'mileage_at_service') || null) : null,
      };
      if (!body.asset_id) return toast('请选择资产');
      if (!body.date) return toast('日期无效');
      if (!body.title) return toast('项目不能为空');
      if (r) await api(`/api/home/records/${r.id}`, { method: 'PUT', body });
      else await api('/api/home/records', { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

export async function warrantyForm(w, presetType, presetId) {
  const list = await assetOptions();
  const curType = w?.asset_type || presetType || (list[0] ? list[0].type : 'PROPERTY');
  const curId = w?.asset_id || presetId || (list[0] ? list[0].id : '');
  const assetName = (type, id) => (list.find((x) => x.type === type && Number(x.id) === Number(id)) || {}).name || '';
  // 新增时产品名称直接带出资产名称，用户不用再手填；想区分具体型号可以改
  const initProduct = w ? (w.product_name || '') : assetName(curType, curId);
  const options = (type, cur) => list.filter((x) => x.type === type)
    .map((x) => `<option value="${x.id}"${Number(cur) === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
  openModal({
    title: w ? '编辑保修' : '新增保修',
    width: '620px',
    body: `<div class="form-grid">
      <div class="form-row"><label>资产类型</label><select class="input" name="asset_type">
        ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}"${k === curType ? ' selected' : ''}>${v.label}</option>`).join('')}
      </select></div>
      <div class="form-row"><label>资产</label><select class="input" name="asset_id" data-asset-select>${options(curType, curId)}</select></div>
      <div class="form-row"><label>保修对象</label><input class="input" name="product_name" value="${esc(initProduct)}" placeholder="默认用资产名称，可改成具体型号"></div>
      <div class="form-row"><label>商家</label><input class="input" name="vendor" value="${esc(w?.vendor || '')}"></div>
      <div class="form-row"><label>购买日期</label>${dateInput('purchase_date', w?.purchase_date)}</div>
      <div class="form-row"><label>到期日期</label>${dateInput('expiration_date', w?.expiration_date)}</div>
      <div class="form-row"><label>商家电话</label><input class="input" name="vendor_phone" value="${esc(w?.vendor_phone || '')}"></div>
      <div class="form-row"><label>商家邮箱</label><input class="input" name="vendor_email" value="${esc(w?.vendor_email || '')}"></div>
    </div>
    <div class="form-row"><label>备注</label><textarea class="input" name="notes" rows="2">${esc(w?.notes || '')}</textarea></div>`,
    onMount(bodyEl) {
      bindDates(bodyEl);
      const tSel = bodyEl.querySelector('[name="asset_type"]');
      const aSel = bodyEl.querySelector('[data-asset-select]');
      const pInput = bodyEl.querySelector('[name="product_name"]');
      let auto = !w;   // 用户没手动改过就一直跟着资产名走
      pInput.addEventListener('input', () => { auto = false; });
      const syncName = () => { if (auto) pInput.value = assetName(tSel.value, aSel.value); };
      tSel.addEventListener('change', () => { aSel.innerHTML = options(tSel.value, null); syncName(); });
      aSel.addEventListener('change', syncName);
    },
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const assetType = val(el, 'asset_type');
      const assetId = Number(val(el, 'asset_id'));
      const body = {
        asset_type: assetType, asset_id: assetId,
        product_name: val(el, 'product_name') || assetName(assetType, assetId),
        vendor: val(el, 'vendor'),
        purchase_date: val(el, 'purchase_date'), expiration_date: val(el, 'expiration_date'),
        vendor_phone: val(el, 'vendor_phone'), vendor_email: val(el, 'vendor_email'), notes: val(el, 'notes'),
      };
      if (!body.asset_id) return toast('请选择资产');
      if (!body.product_name) return toast('保修对象不能为空');
      if (w) await api(`/api/home/warranties/${w.id}`, { method: 'PUT', body });
      else await api('/api/home/warranties', { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

export async function maintenanceForm(s, presetType, presetId) {
  const list = await assetOptions();
  const curType = s?.asset_type || presetType || (list[0] ? list[0].type : 'PROPERTY');
  const curId = s?.asset_id || presetId || (list[0] ? list[0].id : '');
  const options = (type, cur) => list.filter((x) => x.type === type)
    .map((x) => `<option value="${x.id}"${Number(cur) === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
  openModal({
    title: s ? '编辑保养计划' : '新增保养计划',
    width: '660px',
    body: `<div class="form-grid">
      <div class="form-row"><label>资产类型</label><select class="input" name="asset_type">
        ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}"${k === curType ? ' selected' : ''}>${v.label}</option>`).join('')}
      </select></div>
      <div class="form-row"><label>资产</label><select class="input" name="asset_id" data-asset-select>${options(curType, curId)}</select></div>
      <div class="form-row"><label>项目<span class="req">*</span></label><input class="input" name="title" value="${esc(s?.title || '')}" placeholder="${esc(TITLE_PH[curType] || '')}"></div>
      <div class="form-row"><label>每多少天</label><input class="input" name="interval_days" type="number" value="${esc(s?.interval_days ?? '')}" placeholder="如 180"></div>
      <div class="form-row" data-mileage-row><label>每多少公里</label><input class="input" name="interval_miles" type="number" value="${esc(s?.interval_miles ?? '')}" placeholder="车辆专用，如 5000"></div>
      <div class="form-row"><label>下次到期日</label>${dateInput('next_due_date', s?.next_due_date)}</div>
      <div class="form-row" data-mileage-row><label>下次到期里程</label><input class="input" name="next_due_mileage" type="number" value="${esc(s?.next_due_mileage ?? '')}"></div>
      <div class="form-row"><label>提前多少天提醒</label><input class="input" name="reminder_days_before" type="number" value="${esc(s?.reminder_days_before ?? 14)}"></div>
      <div class="form-row" data-mileage-row><label>提前多少公里提醒</label><input class="input" name="reminder_miles_before" type="number" value="${esc(s?.reminder_miles_before ?? 500)}"></div>
      <div class="form-row"><label>状态</label><select class="input" name="is_active">
        <option value="1"${s?.is_active !== 0 ? ' selected' : ''}>启用</option>
        <option value="0"${s?.is_active === 0 ? ' selected' : ''}>停用</option>
      </select></div>
    </div>
    <div class="form-row"><label>说明</label><textarea class="input" name="description" rows="2">${esc(s?.description || '')}</textarea></div>`,
    onMount(bodyEl) {
      bindDates(bodyEl);
      const tSel = bodyEl.querySelector('[name="asset_type"]');
      const aSel = bodyEl.querySelector('[data-asset-select]');
      const titleInput = bodyEl.querySelector('[name="title"]');
      const sync = () => {
        aSel.innerHTML = options(tSel.value, null);
        const isCar = tSel.value === 'VEHICLE';
        bodyEl.querySelectorAll('[data-mileage-row]').forEach((row) => { row.style.display = isCar ? '' : 'none'; });
        titleInput.placeholder = TITLE_PH[tSel.value] || '';
      };
      tSel.addEventListener('change', sync);
      sync();
    },
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const body = {
        asset_type: val(el, 'asset_type'), asset_id: Number(val(el, 'asset_id')),
        title: val(el, 'title'), description: val(el, 'description'),
        interval_days: val(el, 'interval_days') || null, interval_miles: val(el, 'interval_miles') || null,
        next_due_date: val(el, 'next_due_date'), next_due_mileage: val(el, 'next_due_mileage') || null,
        reminder_days_before: val(el, 'reminder_days_before') || 14,
        reminder_miles_before: val(el, 'reminder_miles_before') || 500,
        is_active: val(el, 'is_active') === '0' ? 0 : 1,
      };
      if (!body.asset_id) return toast('请选择资产');
      if (!body.title) return toast('项目不能为空');
      if (!body.interval_days && !body.interval_miles) return toast('按日期或按里程至少要填一个周期');
      if (body.asset_type !== 'VEHICLE' && !body.interval_days) return toast('非车辆资产请填「每多少天」');
      if (s) await api(`/api/home/maintenance/${s.id}`, { method: 'PUT', body });
      else await api('/api/home/maintenance', { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

export async function completeForm(id) {
  const s = (S.data.detail?.maintenance || S.data.rows || []).find((x) => x.id === id);
  if (!s) return;
  const isVehicle = s.asset_type === 'VEHICLE';
  openModal({
    title: `记一次：${s.title}`,
    width: '520px',
    body: `<div class="form-grid">
      <div class="form-row"><label>完成日期</label>${dateInput('date', today())}</div>
      ${isVehicle ? `<div class="form-row"><label>当前里程（公里）</label><input class="input" name="mileage" type="number" value="${esc(s.current_mileage ?? '')}"></div>` : ''}
      <div class="form-row"><label>费用（元）</label><input class="input" name="cost" type="number" step="0.01"></div>
      <div class="form-row"><label>商家</label><input class="input" name="vendor"></div>
    </div>
    <div class="form-row"><label>备注</label><textarea class="input" name="note" rows="2"></textarea></div>
    <div class="fam-hint">保存后会自动生成一条服务记录，并按周期顺延下次日期/里程。</div>`,
    onMount: bindDates,
    footer: submitFooter('完成并顺延', async (close) => {
      const el = document.querySelector('.modal-body');
      await api(`/api/home/maintenance/${id}/complete`, {
        method: 'POST',
        body: {
          date: val(el, 'date'), mileage: isVehicle ? (val(el, 'mileage') || null) : null,
          cost_cents: yuanToCents(val(el, 'cost')), vendor: val(el, 'vendor'), note: val(el, 'note'),
        },
      });
      close();
      toast('已记录并顺延');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

export async function supplyForm(s, presetPropertyId) {
  let props = [];
  try { props = await api('/api/home/properties'); } catch { props = []; }
  // 分类走字典 supply_category；强制取最新，保证「字典里刚加的分类」立刻能选
  try { await ensureDicts(true); } catch { /* 字典拉取失败就用兜底 */ }
  const cats = supplyCats();
  const curCat = (s && s.category) || cats[0] || '食品';
  const catList = cats.includes(curCat) ? cats : cats.concat([curCat]);
  // 只有一处房屋时默认挂到它；多处房屋默认"不指定"，只进全部汇总
  const pid = s?.property_id || presetPropertyId || (props.length === 1 ? props[0].id : null);

  const catSelectHtml = () => `<select class="input" name="category" id="supCat">${catList.map((x) => `<option value="${esc(x)}"${x === curCat ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
    <button type="button" class="btn btn-sm" id="addSupCat" style="flex:none">＋ 新分类</button>`;

  openModal({
    title: s ? '编辑用品' : '新增用品',
    width: '560px',
    body: `<div class="form-grid">
      <div class="form-row"><label>名称<span class="req">*</span></label><input class="input" name="name" value="${esc(s?.name || '')}"></div>
      <div class="form-row"><label>分类</label>
        <div id="catBox" style="display:flex;gap:8px;align-items:center;width:100%">${catSelectHtml()}</div>
      </div>
      <div class="form-row"><label>数量</label><input class="input" name="quantity" value="${esc(s?.quantity || '')}" placeholder="如 2" inputmode="decimal"></div>
      <div class="form-row"><label>单位</label><input class="input" name="unit" value="${esc(s?.unit || '')}" list="supUnits" placeholder="选或直接填，如 瓶"></div>
      <div class="form-row"><label>到期日期</label>${dateInput('expire_date', s?.expire_date)}</div>
      <div class="form-row"><label>存放位置</label><input class="input" name="location" value="${esc(s?.location || '')}" placeholder="如 厨房吊柜"></div>
      <div class="form-row"><label>所属房屋</label><select class="input" name="property_id">
        <option value="">不指定（只进全部汇总）</option>
        ${props.map((p) => `<option value="${p.id}"${Number(pid) === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select></div>
    </div>
    <datalist id="supUnits">${SUP_UNITS.map((u) => `<option value="${u}">`).join('')}</datalist>
    <div class="fam-hint" style="margin-top:10px">到期日期留空 = 不设保质期，不参与临期提醒；卡片上的 ± 只改数量，单位不动。</div>
    <div class="form-row"><label>备注</label><textarea class="input" name="notes" rows="2">${esc(s?.notes || '')}</textarea></div>`,
    onMount: (el) => {
      bindDates(el);
      const box = el.querySelector('#catBox');
      // 点「＋ 新分类」直接把下拉框换成填写框，不出现两个分类输入
      const bindCatBox = () => {
        const addBtn = box.querySelector('#addSupCat');
        if (!addBtn) return;
        addBtn.addEventListener('click', () => {
          box.innerHTML = `<input class="input" id="newCatName" maxlength="20" placeholder="输入新分类，如 饮料" style="flex:1">
            <button type="button" class="btn btn-sm" id="cancelCat" style="flex:none">取消</button>`;
          const inp = box.querySelector('#newCatName');
          inp.focus();
          box.querySelector('#cancelCat').addEventListener('click', () => {
            box.innerHTML = catSelectHtml();
            bindCatBox();
          });
        });
      };
      bindCatBox();
    },
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const propId = val(el, 'property_id');
      // 新分类框有内容就当作本条分类，同时写入字典方便下次选择
      const newCatEl = el.querySelector('#newCatName');
      const newCat = newCatEl ? newCatEl.value.trim() : '';
      let category = val(el, 'category');
      if (newCat) {
        category = newCat;
        try {
          await api('/api/settings/dict', { method: 'POST', body: { category: 'supply_category', value: newCat } });
          await ensureDicts(true);
        } catch { /* 已存在或写失败：仍用这条新分类保存，不阻塞 */ }
      }
      const body = {
        name: val(el, 'name'), category, quantity: val(el, 'quantity'), unit: val(el, 'unit'),
        expire_date: val(el, 'expire_date'), location: val(el, 'location'),
        property_id: propId ? Number(propId) : null, notes: val(el, 'notes'),
      };
      if (!body.name) return toast('名称不能为空');
      if (body.quantity && !/^\d+(\.\d+)?$/.test(body.quantity)) return toast('数量请填数字，单位单独填');
      if (body.expire_date && !/^\d{4}-\d{2}-\d{2}$/.test(body.expire_date)) return toast('到期日期格式不正确');
      if (s) await api(`/api/home/supplies/${s.id}`, { method: 'PUT', body });
      else await api('/api/home/supplies', { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

export function providerForm(p) {
  openModal({
    title: p ? '编辑家政服务' : '新增家政服务',
    width: '560px',
    body: `<div class="form-grid">
      <div class="form-row"><label>名称<span class="req">*</span></label><input class="input" name="name" value="${esc(p?.name || '')}"></div>
      <div class="form-row"><label>专长</label><input class="input" name="specialty" value="${esc(p?.specialty || '')}" placeholder="如 空调维修 / 儿科"></div>
      <div class="form-row"><label>单位/诊所</label><input class="input" name="practice" value="${esc(p?.practice || '')}"></div>
      <div class="form-row"><label>电话</label><input class="input" name="phone" value="${esc(p?.phone || '')}"></div>
      <div class="form-row"><label>邮箱</label><input class="input" name="email" value="${esc(p?.email || '')}"></div>
      <div class="form-row"><label>地址</label><input class="input" name="address" value="${esc(p?.address || '')}"></div>
    </div>
    <div class="form-row"><label>备注</label><textarea class="input" name="notes" rows="2">${esc(p?.notes || '')}</textarea></div>`,
    footer: submitFooter('保存', async (close) => {
      const el = document.querySelector('.modal-body');
      const body = {
        name: val(el, 'name'), specialty: val(el, 'specialty'), practice: val(el, 'practice'),
        phone: val(el, 'phone'), email: val(el, 'email'), address: val(el, 'address'), notes: val(el, 'notes'),
      };
      if (!body.name) return toast('名称不能为空');
      if (p) await api(`/api/home/providers/${p.id}`, { method: 'PUT', body });
      else await api('/api/home/providers', { method: 'POST', body });
      close();
      toast('已保存');
      await window.__zj.reloadAndRefresh();
    }),
  });
}

// ---------- 删除 / 上传 ----------

export async function delAsset(route, id, label) {
  if (!id) return;
  if (!(await confirmDialog({ title: '确认删除？', message: '删除后该' + label + '下的记录、保修、保养、票据也会一起删除，且不可恢复。', okText: '删除' }))) return;
  await api(`/api/home/${route}/${id}`, { method: 'DELETE' });
  toast('已删除');
  location.hash = `#/family/${route}`;
  await window.__zj.reloadAndRefresh();
}

export async function delRoom(id) {
  if (!(await confirmDialog({ title: '确认删除？', message: '房间里的墙漆信息会一起删除，设备会变成未分配房间。', okText: '删除' }))) return;
  await api(`/api/home/rooms/${id}`, { method: 'DELETE' });
  toast('已删除');
  await window.__zj.reloadAndRefresh();
}

export async function delRow(kind, id, label) {
  if (!(await confirmDialog({ title: '确认删除？', message: '删除该' + label + '后不可恢复。', okText: '删除' }))) return;
  const map = { records: 'records', warranties: 'warranties', maintenance: 'maintenance', supplies: 'supplies', providers: 'providers' };
  await api(`/api/home/${map[kind]}/${id}`, { method: 'DELETE' });
  toast('已删除');
  await window.__zj.reloadAndRefresh();
}

export async function delAttachment(id) {
  if (!(await confirmDialog({ title: '确认删除？', message: '文件会一并删除，不可恢复。', okText: '删除' }))) return;
  await api(`/api/home/attachments/${id}`, { method: 'DELETE' });
  toast('已删除');
  await window.__zj.reloadAndRefresh();
}

export function uploadAttachment(assetType, assetId, category) {
  if (!assetType || !assetId) return toast('缺少归属资产');
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.xls,.xlsx,.txt';
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('asset_type', assetType);
    fd.append('asset_id', String(assetId));
    fd.append('category', category || '票据');
    fd.append('file', file);
    try {
      await api(`/api/home/attachments?asset_type=${encodeURIComponent(assetType)}&asset_id=${assetId}`, { method: 'POST', formData: fd });
      toast('已上传');
      await window.__zj.reloadAndRefresh();
    } catch (e) {
      toast('上传失败：' + e.message);
    }
  });
  input.click();
}
