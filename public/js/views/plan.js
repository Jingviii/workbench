'use strict';

// 日程计划（原"今日计划"重做）：按 today-planner 设计，对接 todos 真实数据
// 三区：今日计划（时间轴）+ 未来日程（30 天卡片 + 更远折叠）+ 往期日程（搜索 + 按年/月归档）

import { api } from '../api.js';
import { state } from '../state.js';
import { esc } from '../util/dom.js';
import { addDays, today as _today, weekday, md, diffDays } from '../util/date.js';
import { toast, err } from '../components/toast.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { toPicker } from '../components/datepicker.js';

const refresh = () => window.__zj && window.__zj.refreshAll();

const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const SLOTS = ['全天', '上午', '下午', '晚上', '指定时间'];
const BUILTIN_TYPES = [
  { key: 'all', label: '全部' },
  { key: 'work', label: '工作' },
  { key: 'life', label: '生活' },
];
const TYPE_LABEL_MAP = { work: '工作', life: '生活' };

// 供其他模块复用：时间段选项 + 类型选项（含自定义）
export function getTimeSlots() { return SLOTS; }
export function getTodoTypeOptions() {
  return BUILTIN_TYPES.filter((t) => t.key !== 'all').concat(customTypes());
}

/* ---------- 视图局部状态（不进全局 state） ---------- */
const view = {
  search: '',
  type: 'all',
  expanded: {},          // 月份展开 {monthKey: true}
  yearExpanded: {},      // 年份展开 {year: true}
  futureExpanded: {},    // 更远日程月份展开
  viewDate: null,        // 今日面板查看的日期
};

// 运行规则缓存（顺延按钮是否显示等）
let flowRules = { defer_enabled: true };

// 获取运行规则（供首页和日程页调用）
export async function loadFlowRules() {
  try {
    const r = await api('/api/settings/rules');
    if (r.items) flowRules = r.items;
  } catch { /* 拉取失败保持默认 */ }
}

/* ---------- 样式注入（仅注入一次） ---------- */
export function ensureStyle() {
  if (document.getElementById('sch-style')) return;
  if (typeof document === 'undefined' || !document.head) return;   // 测试桩等非浏览器环境跳过样式注入
  const css = `
.sch-view{--paper:var(--surface-sunken);--ink:var(--text);--ink-2:var(--text-2);--ink-3:var(--text-3);--line:var(--border-hair);--pine:var(--primary);--pine-deep:var(--primary-dark);--mint:var(--primary-soft);--lake:var(--purple);--lake-bg:rgba(139,92,246,.14);--mist:var(--gray);--mist-bg:var(--surface-sunken);--amber:var(--orange);--amber-bg:var(--orange-bg);--coral:var(--red);--coral-bg:var(--red-bg);--done:var(--gray);--shadow:var(--shadow-1);--radius:var(--radius-lg);--serif:var(--font-serif);--sans:var(--font)}
.sch-view{font-family:var(--sans);color:var(--ink);line-height:1.55;-webkit-font-smoothing:antialiased}
.sch-view .num{font-variant-numeric:tabular-nums}
.sch-view .topbar{position:static;display:flex;align-items:center;gap:18px;padding:16px 22px;background:var(--card);border:var(--border-w) solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow-1);margin-bottom:18px}
.sch-view .today-head{flex:1;min-width:0}
.sch-view .today-title{font-family:var(--serif);font-weight:700;font-size:24px;line-height:1.2;margin:0}
.sch-view .today-title .week{color:var(--pine);font-weight:700;margin-left:6px}
.sch-view .today-meta{display:inline;font-size:13px;color:var(--ink-2);margin-left:10px;font-weight:500}
.sch-view .btn-new{display:inline-flex;align-items:center;gap:6px;border:var(--border-w) solid var(--border);background:var(--primary);color:#fff;border-radius:var(--radius);padding:8px 16px;font-size:13.5px;font-weight:600;font-family:inherit;cursor:pointer;transition:all .15s ease;box-shadow:var(--shadow-1);flex:none}
.sch-view .btn-new:hover{background:var(--primary-dark);transform:translate(-1px,-1px);box-shadow:var(--shadow)}
.sch-view .btn-new svg{width:15px;height:15px}
.lif-page-head{display:flex;align-items:center;gap:14px;margin-bottom:16px;flex-wrap:wrap}
.lif-page-ic{width:46px;height:46px;border-radius:13px;background:var(--primary-soft);color:var(--primary);display:flex;align-items:center;justify-content:center;flex:none}
.lif-page-tit{font-size:21px;font-weight:800;letter-spacing:.3px;line-height:1.25}
.lif-page-desc{font-size:12.5px;color:var(--text-3);margin-top:3px}
.lif-page-desc b{font-weight:800;color:var(--primary)}
.lif-page-actions{margin-left:auto;display:flex;gap:8px;flex-wrap:wrap}
.lif-row{display:flex;align-items:center;gap:12px;padding:10px 14px;border-bottom:1px solid var(--border-hair);transition:background .12s}
.lif-row:hover{background:var(--card-hover)}
.lif-row .lif-r-main{flex:1;min-width:0}
.lif-row .lif-r-title{display:flex;align-items:center;gap:7px;flex-wrap:wrap;font-weight:700;font-size:13px}
.lif-row .lif-r-meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:3px;font-size:12px;color:var(--text-3)}
.lif-row .lif-r-ops{display:flex;align-items:center;gap:2px;flex:none;opacity:0;transition:opacity .15s}
.lif-row:hover .lif-r-ops{opacity:1}
.lif-cat-bar{width:3px;align-self:stretch;border-radius:3px;flex:none}
.lif-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px 16px;color:var(--text-3);font-size:12.5px;border:1.5px dashed var(--border-strong);border-radius:10px;background:var(--card-2)}
.lif-empty b{color:var(--text-2);font-size:13px}
.sch-view .panel{background:var(--card);border:var(--border-w) solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow-1);padding:20px 22px;margin-bottom:18px}
.sch-view .panel-head{display:flex;align-items:baseline;gap:14px;margin-bottom:16px;flex-wrap:wrap}
.sch-view .panel-head .panel-meta{margin-left:auto;font-size:12.5px;color:var(--ink-3)}
.sch-view .back-today{display:inline-flex;align-items:center;gap:6px;flex:none;border:1px solid var(--primary);background:var(--primary-soft);color:var(--primary);border-radius:var(--radius-full);padding:6px 14px;font-size:12.5px;font-weight:500;font-family:inherit;cursor:pointer;transition:all .15s ease}
.sch-view .back-today[hidden]{display:none!important}
.sch-view .back-today:hover{background:var(--primary);color:#fff}
.sch-view .back-today svg{width:13px;height:13px}
.sch-view .jump-date{flex:none;border:1px solid var(--border-hair);background:var(--surface-sunken);color:var(--ink);border-radius:var(--radius);padding:6px 10px;font-size:12.5px;font-family:inherit;color-scheme:light;cursor:pointer}
.sch-view .jump-date:hover{border-color:var(--primary)}
.sch-view .jump-date:focus{outline:none;border-color:var(--primary);box-shadow:0 0 0 2px var(--primary-soft)}
.sch-view .panel-head h2{font-family:var(--serif);font-weight:700;font-size:20px;line-height:1.2;display:flex;align-items:center;gap:10px;margin:0}
.sch-view .panel-head h2::before{content:"";width:5px;height:19px;border-radius:3px;background:var(--primary)}
.sch-view .today-body{display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:24px}
.sch-view .tl-body{position:relative;display:grid;--tc:60px;--ax:20px;--gap:8px;grid-template-columns:var(--tc) var(--ax) minmax(0,1fr);column-gap:var(--gap);row-gap:8px}
.sch-view .tl-body::before{content:"";position:absolute;left:calc(var(--tc) + var(--gap) + var(--ax)/2 - 1px);top:14px;bottom:14px;width:2px;background:var(--border-hair);border-radius:1px}
.sch-view .tl-group-head{grid-column:1/-1;margin:6px 0 2px;font-size:12px;font-weight:500;color:var(--ink-3);letter-spacing:.1em}
.sch-view .tl-group-head:first-child{margin-top:0}
.sch-view .tl-row{display:contents}
.sch-view .tl-time{padding-top:9px;text-align:right;font-size:13px;color:var(--ink-2);font-variant-numeric:tabular-nums;white-space:nowrap}
.sch-view .tl-dot{justify-self:center;align-self:start;margin-top:12px;width:10px;height:10px;border-radius:50%;background:var(--primary);box-shadow:0 0 0 3px var(--primary-soft);z-index:1}
.sch-view .tl-row.done .tl-dot{background:var(--gray);box-shadow:0 0 0 3px var(--surface-sunken)}
.sch-view .tl-card{background:var(--card-hover);border:1px solid var(--border-hair);border-radius:var(--radius);padding:10px 14px;display:flex;align-items:flex-start;gap:12px;transition:background .2s ease,border-color .2s ease}
.sch-view .tl-card:hover{border-color:var(--primary);background:var(--surface-sunken)}
.sch-view .tl-check{flex:none;margin-top:2px;width:22px;height:22px;border-radius:50%;border:2px solid var(--primary);background:transparent;display:flex;align-items:center;justify-content:center;transition:all .18s ease;color:transparent;cursor:pointer}
.sch-view .tl-check svg{width:14px;height:14px}
.sch-view .tl-row.done .tl-check{background:var(--primary);border-color:var(--primary);color:#fff}
.sch-view .tl-row.done .tl-card{opacity:.55;filter:grayscale(.6)}
.sch-view .tl-row.done .tl-title{color:var(--gray)}
.sch-view .tl-empty-card{border-style:dashed;background:transparent;display:flex;align-items:center;min-height:64px}
.sch-view .tl-empty-card .tl-title{color:var(--ink-2);font-weight:500}
.sch-view .tl-empty-card:hover{border-color:var(--border-hair);background:transparent}
.sch-view .tl-info{flex:1;min-width:0}
.sch-view .tl-title{font-size:14.5px;font-weight:500;line-height:1.4}
.sch-view .tl-sub{display:flex;align-items:center;gap:8px;margin-top:4px;font-size:12px;color:var(--ink-3);flex-wrap:wrap}
.sch-view .tl-place{display:inline-flex;align-items:center;gap:4px}
.sch-view .tl-place svg{width:12px;height:12px;flex:none}
.sch-view .today-side{display:flex;flex-direction:column;gap:14px}
.sch-view .side-card{background:var(--card-hover);border:1px solid var(--border-hair);border-radius:var(--radius);padding:16px}
.sch-view .side-card h3{font-size:12px;font-weight:500;color:var(--ink-3);letter-spacing:.1em;margin:0 0 10px}
.sch-view .side-ring{display:flex;align-items:center;gap:14px}
.sch-view .side-ring .ring{position:relative;width:64px;height:64px;flex:none}
.sch-view .side-ring svg{transform:rotate(-90deg)}
.sch-view .side-ring .ring-bg{fill:none;stroke:var(--border-hair);stroke-width:6}
.sch-view .side-ring .ring-fg{fill:none;stroke:var(--primary);stroke-width:6;stroke-linecap:round}
.sch-view .side-ring .ring b{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:17px;font-family:var(--serif)}
.sch-view .side-ring .ring-num{font-size:13px;line-height:1.45;color:var(--ink-2)}
.sch-view .side-ring .ring-num b{display:block;font-size:15px;color:var(--ink);font-family:var(--serif)}
.sch-view .next-item{display:flex;align-items:center;gap:10px}
.sch-view .next-item .n-time{font-size:15px;font-weight:700;color:var(--primary);font-variant-numeric:tabular-nums}
.sch-view .next-item .n-title{font-size:13.5px;font-weight:500}
.sch-view .next-item .n-sub{font-size:11.5px;color:var(--ink-3)}
.sch-view .week-stat{display:flex;flex-direction:column;gap:7px}
.sch-view .week-stat .ws-row{display:flex;justify-content:space-between;font-size:13px}
.sch-view .week-stat .ws-row b{font-variant-numeric:tabular-nums}
.sch-view .ws-bar{height:6px;border-radius:3px;background:var(--border-hair);overflow:hidden}
.sch-view .ws-bar i{display:block;height:100%;background:var(--primary);border-radius:3px}
.sch-view .future-all{margin-top:0}
.sch-view .future-all h3{font-size:12.5px;font-weight:500;color:var(--ink-3);letter-spacing:.1em;display:flex;align-items:center;gap:8px;margin-bottom:12px}
.sch-view .future-all h3 .cnt{font-weight:700;color:var(--ink-2)}
.sch-view .past-stats{display:grid;grid-template-columns:repeat(4,minmax(0,150px)) 1fr;gap:14px;margin-bottom:18px}
.sch-view .stat-cell{background:var(--surface-sunken);border:1px solid var(--border-hair);border-radius:var(--radius);padding:14px 16px}
.sch-view .stat-cell b{display:block;font-family:var(--serif);font-size:23px;font-weight:700;line-height:1.15}
.sch-view .stat-cell b small{font-size:14px;color:var(--ink-2)}
.sch-view .stat-cell span{font-size:12px;color:var(--ink-3)}
.sch-view .past-tools{display:flex;align-items:center;gap:14px;margin-bottom:18px;flex-wrap:wrap}
.sch-view .search-box{flex:1;min-width:230px;display:flex;align-items:center;gap:9px;background:var(--surface-sunken);border:1px solid var(--border-hair);border-radius:var(--radius);padding:9px 14px;transition:border-color .2s}
.sch-view .search-box:focus-within{border-color:var(--primary);background:var(--card)}
.sch-view .search-box svg{width:15px;height:15px;color:var(--ink-3);flex:none}
.sch-view .search-box input{border:none;outline:none;background:transparent;font-family:inherit;font-size:13.5px;color:var(--ink);width:100%}
.sch-view .search-box input::placeholder{color:var(--ink-3)}
.sch-view .chips{display:flex;gap:8px;flex-wrap:wrap}
.sch-view .chip{border:1px solid var(--border-hair);background:var(--card);color:var(--ink-2);border-radius:var(--radius-full);padding:6px 14px;font-size:12.5px;cursor:pointer;transition:all .18s ease;font-family:inherit}
.sch-view .chip:hover{border-color:var(--primary);color:var(--primary)}
.sch-view .chip.active{background:var(--primary);border-color:var(--primary);color:#fff}
.sch-view .chip-wrap{display:inline-flex;align-items:center;border:1px solid var(--border-hair);border-radius:var(--radius-full);background:var(--card);overflow:hidden;transition:all .18s ease}
.sch-view .chip-wrap:hover{border-color:var(--primary)}
.sch-view .chip-wrap .chip{border:none;background:transparent;padding:6px 2px 6px 12px}
.sch-view .chip-wrap .chip.active{background:transparent;color:var(--primary)}
.sch-view .chip-wrap.active{border-color:var(--primary);background:var(--primary-soft)}
.sch-view .chip-del{width:16px;height:16px;margin:0 7px 0 3px;flex:none;border:none;border-radius:50%;background:var(--surface-sunken);color:var(--ink-3);font-size:11px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:all .15s}
.sch-view .chip-del:hover{background:var(--red);color:#fff}
.sch-view .chip-add{border-style:dashed;color:var(--ink-3)}
.sch-view .chip-add:hover{color:var(--primary)}
.sch-modal-chips{display:flex;gap:10px;flex-wrap:wrap}
.sch-modal-chips .chip{padding:8px 16px;font-size:13px;border-radius:var(--radius);border:1px solid var(--border-hair);background:var(--card);color:var(--text-2);font-weight:500;font-family:inherit;cursor:pointer;transition:all .18s ease}
.sch-modal-chips .chip:hover{border-color:var(--primary);color:var(--primary)}
.sch-modal-chips .chip.active{background:var(--primary);border-color:var(--primary);color:#fff;font-weight:600}
.sch-modal-chips .chip-wrap{display:inline-flex;align-items:center;border-radius:var(--radius);border:1px solid var(--border-hair);background:var(--card);overflow:hidden}
.sch-modal-chips .chip-wrap .chip{border:none;background:transparent;padding:8px 2px 8px 12px}
.sch-modal-chips .chip-wrap .chip.active{background:transparent;color:var(--primary)}
.sch-modal-chips .chip-wrap.active{border-color:var(--primary);background:var(--primary-soft)}
.sch-modal-chips .chip-del{width:18px;height:18px;margin:0 8px 0 4px;flex:none;border:none;border-radius:50%;background:var(--surface-sunken);color:var(--text-3);font-size:11px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:all .15s}
.sch-modal-chips .chip-del:hover{background:var(--red);color:#fff}
.custom-type-add{display:none;align-items:center;gap:8px;margin-top:10px}
.custom-type-add.show{display:flex}
.custom-type-add input{flex:1;min-width:0;padding:7px 12px;border:1px solid var(--border-hair);border-radius:var(--radius);font:inherit;font-size:13px;background:var(--surface-sunken);color:var(--text)}
.custom-type-add input:focus{outline:none;border-color:var(--primary)}
.custom-type-add .mini-ok{flex:none;padding:7px 16px;border:none;border-radius:var(--radius);background:var(--primary);color:#fff;font-size:13px;cursor:pointer;transition:background .15s;font-family:inherit}
.custom-type-add .mini-ok:hover{background:var(--primary-dark)}
.sch-view .custom-type-add{display:none;align-items:center;gap:8px;margin:-4px 0 12px}
.sch-view .custom-type-add.show{display:flex}
.sch-view .custom-type-add input{flex:1;min-width:0;padding:7px 12px;border:1px solid var(--border-hair);border-radius:var(--radius);font:inherit;font-size:13px;background:var(--surface-sunken);color:var(--ink)}
.sch-view .custom-type-add input:focus{outline:none;border-color:var(--primary)}
.sch-view .custom-type-add .mini-ok{flex:none;padding:7px 16px;border:none;border-radius:var(--radius);background:var(--primary);color:#fff;font-size:13px;cursor:pointer;transition:background .15s}
.sch-view .custom-type-add .mini-ok:hover{background:var(--primary-dark)}
.sch-view .result-line{font-size:12.5px;color:var(--ink-3);margin-bottom:12px}
.sch-view .result-line b{color:var(--primary)}
.sch-view .past-list{display:flex;flex-direction:column;gap:20px}
.sch-view .past-list h3{font-size:12.5px;font-weight:500;color:var(--ink-3);letter-spacing:.1em;display:flex;align-items:center;gap:8px;margin-bottom:10px}
.sch-view .past-list h3 .cnt{font-weight:700;color:var(--ink-2)}
.sch-view .day-block{margin-bottom:14px}
.sch-view .day-head{display:flex;align-items:baseline;gap:10px;padding:4px 2px 7px;border-bottom:1px dashed var(--border-hair);margin-bottom:8px}
.sch-view .day-head .d-date{font-family:var(--serif);font-weight:700;font-size:14.5px}
.sch-view .day-head .d-week{font-size:12px;color:var(--ink-3)}
.sch-view .day-head .d-count{margin-left:auto;font-size:12px;color:var(--ink-3)}
.sch-view .item-row{display:grid;grid-template-columns:52px auto minmax(0,1fr) 110px auto auto;align-items:center;gap:10px;padding:8px 10px;border-radius:var(--radius);transition:background .15s}
.sch-view .item-row:hover{background:var(--surface-sunken)}
.sch-view .item-time{font-size:13px;color:var(--ink-2);font-variant-numeric:tabular-nums}
.sch-view .item-title{font-size:13.5px;font-weight:500;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sch-view .item-title mark{background:var(--orange-bg);color:var(--orange);border-radius:3px;padding:0 2px}
.sch-view .tag{font-size:11px;padding:2px 9px;border-radius:var(--radius-full);flex:none;font-weight:500;letter-spacing:.03em}
.sch-view .tag-work{background:var(--primary-soft);color:var(--primary)}
.sch-view .tag-life{background:var(--orange-bg);color:var(--orange)}
.sch-view .tag-cust{background:rgba(139,92,246,.14);color:var(--purple)}
.sch-view .item-status{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:var(--ink-3);flex:none}
.sch-view .item-status::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--gray)}
.sch-view .item-status.undone::before{background:var(--red)}
.sch-view .st-btn{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--border-hair);background:var(--card);color:var(--ink-2);border-radius:var(--radius-full);padding:3px 10px;font-size:11.5px;font-family:inherit;transition:all .15s ease;flex:none;cursor:pointer}
.sch-view .st-btn:hover{border-color:var(--primary);color:var(--primary)}
.sch-view .st-btn.is-done{border-color:var(--primary-soft);background:var(--primary-soft);color:var(--primary);font-weight:500}
.sch-view .st-btn.is-done:hover{border-color:var(--primary)}
.sch-view .st-btn svg{width:10px;height:10px}
.sch-view .st-edit{flex:none;width:26px;height:26px;border:1px solid rgba(217,119,6,.3);border-radius:var(--radius);background:var(--card);color:var(--orange);display:inline-flex;align-items:center;justify-content:center;transition:all .15s;cursor:pointer}
.sch-view .st-edit:hover{background:var(--orange-bg);color:var(--orange);border-color:var(--orange)}
.sch-view .st-edit.del-f{color:var(--red);border-color:rgba(201,42,42,.3)}
.sch-view .st-edit.del-f:hover{background:var(--red-bg);color:var(--red);border-color:var(--red)}
.sch-view .st-edit svg{width:13px;height:13px}
.sch-view .st-group{display:inline-flex;align-items:center;gap:4px;flex:none}
.sch-view .item-place{font-size:12px;color:var(--ink-3);text-align:right;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sch-view .arch-block{border:1px solid var(--border-hair);border-radius:var(--radius);overflow:hidden;background:var(--card);margin-bottom:10px}
.sch-view .arch-head{width:100%;display:flex;align-items:center;gap:14px;background:var(--surface-sunken);border:none;padding:12px 16px;text-align:left;font-family:inherit;transition:background .18s;cursor:pointer}
.sch-view .arch-head:hover{background:var(--card-hover)}
.sch-view .arch-month{font-family:var(--serif);font-weight:700;font-size:15px;color:var(--ink);flex:none}
.sch-view .arch-count{font-size:12px;color:var(--ink-3);flex:none}
.sch-view .arch-rate{flex:1;display:flex;align-items:center;gap:9px;min-width:80px;max-width:220px}
.sch-view .arch-rate .ar-bar{flex:1;height:6px;border-radius:3px;background:var(--border-hair);overflow:hidden}
.sch-view .arch-rate .ar-bar i{display:block;height:100%;background:var(--primary);border-radius:3px}
.sch-view .arch-rate .ar-pct{font-size:11.5px;color:var(--ink-2);font-variant-numeric:tabular-nums;flex:none}
.sch-view .arch-chev{flex:none;width:18px;height:18px;color:var(--ink-3);transition:transform .22s ease}
.sch-view .arch-block.open>.arch-head .arch-chev{transform:rotate(180deg)}
.sch-view .arch-body{overflow:hidden}
.sch-view .arch-block.open .arch-body{animation:sch-archIn .26s ease}
@keyframes sch-archIn{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
.sch-view .arch-body-inner{overflow:hidden}
.sch-view .arch-body-inner .day-block{margin:12px 16px 4px}
.sch-view .arch-body-inner .day-block:last-child{margin-bottom:12px}
.sch-view .load-more-wrap{display:flex;justify-content:center;margin-top:6px}
.sch-view .load-more{display:inline-flex;align-items:center;gap:8px;border:1px solid var(--border-hair);background:var(--card);color:var(--ink-2);border-radius:var(--radius-full);padding:9px 22px;font-size:13px;transition:all .18s ease;cursor:pointer;font-family:inherit}
.sch-view .load-more:hover{border-color:var(--primary);color:var(--primary);background:var(--primary-soft)}
.sch-view .empty-state{text-align:center;padding:34px 16px;color:var(--ink-3);background:var(--surface-sunken);border:1px dashed var(--border-hair);border-radius:var(--radius)}
.sch-view .empty-state b{display:block;font-size:14px;color:var(--ink-2);margin-bottom:4px}
.sch-view .tl-actions{display:flex;gap:4px;flex:none}
.sch-view .tl-act{width:28px;height:28px;border-radius:var(--radius);border:1px solid var(--border-hair);background:var(--card);color:var(--ink-2);display:flex;align-items:center;justify-content:center;transition:all .15s;cursor:pointer}
.sch-view .tl-act svg{width:14px;height:14px}
.sch-view .tl-act.mv-btn{color:var(--primary);border-color:var(--primary-soft)}
.sch-view .tl-act.mv-btn:hover{background:var(--primary-soft);border-color:var(--primary)}
.sch-view .tl-act.edit-btn{color:var(--orange);border-color:rgba(217,119,6,.3)}
.sch-view .tl-act.edit-btn:hover{background:var(--orange-bg);border-color:var(--orange)}
.sch-view .tl-act.del-btn{color:var(--red);border-color:rgba(201,42,42,.3)}
.sch-view .tl-act.del-btn:hover{background:var(--red-bg);border-color:var(--red)}
.sch-view .future-strip{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;padding:2px 2px 10px}
.sch-view .fday{min-width:0;background:var(--surface-sunken);border:1px solid var(--border-hair);border-radius:var(--radius);padding:10px 11px;min-height:108px;display:flex;flex-direction:column;gap:6px;cursor:pointer;transition:border-color .15s,box-shadow .15s}
.sch-view .fday:hover{border-color:var(--primary)}
.sch-view .fday.viewing{border-color:var(--primary);box-shadow:0 0 0 2px var(--primary-soft)}
.sch-view .fday.tomorrow{border-color:var(--border-hair);background:var(--surface-sunken)}
.sch-view .fday.tomorrow.viewing{border-color:var(--primary)}
.sch-view .fday-head{display:flex;align-items:baseline;gap:5px}
.sch-view .fday-week{font-size:11.5px;color:var(--ink-3)}
.sch-view .fday-date{font-size:16px;font-weight:700;font-family:var(--serif);color:var(--ink)}
.sch-view .fday.tomorrow .fday-date{color:var(--purple)}
.sch-view .fday-flag{margin-left:auto;font-size:10px;color:var(--purple);font-weight:700;letter-spacing:.06em;background:rgba(139,92,246,.12);padding:1px 6px;border-radius:var(--radius-full)}
.sch-view .fday-items{display:flex;flex-direction:column;gap:4px}
.sch-view .fitem{display:flex;align-items:center;gap:4px;font-size:12px;line-height:1.35}
.sch-view .fitem .ft-time{font-variant-numeric:tabular-nums;color:var(--ink-2);flex:none}
.sch-view .fitem .ft-title{flex:1;min-width:0;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sch-view .f-mv{flex:none;width:26px;height:26px;border:1px solid var(--border-hair);background:var(--card);border-radius:var(--radius);display:flex;align-items:center;justify-content:center;transition:all .15s;cursor:pointer}
.sch-view .f-mv svg{width:14px;height:14px}
.sch-view .f-mv.mv-today{color:var(--primary);border-color:var(--primary-soft)}
.sch-view .f-mv.mv-today:hover{background:var(--primary-soft);border-color:var(--primary)}
.sch-view .f-mv.edit-f{color:var(--orange);border-color:rgba(217,119,6,.3)}
.sch-view .f-mv.edit-f:hover{background:var(--orange-bg);border-color:var(--orange)}
.sch-view .f-mv.del-f{color:var(--red);border-color:rgba(201,42,42,.3)}
.sch-view .f-mv.del-f:hover{background:var(--red-bg);border-color:var(--red)}
.sch-view .fday-empty{font-size:12px;color:var(--ink-3);padding-top:2px}
.sch-view .future-beyond{margin-top:18px}
.sch-view .future-beyond h3{font-size:12.5px;font-weight:500;color:var(--ink-3);letter-spacing:.1em;margin-bottom:10px}
.sch-view .future-beyond h3 .cnt{font-weight:700;color:var(--ink-2)}
.sch-view .arch-year .arch-month{font-size:16px}
.sch-view .arch-year .arch-count{font-size:12.5px}
.sch-view .arch-year .arch-rate{max-width:none}
.sch-view .arch-year .arch-body-inner{padding:2px 14px 6px}
.sch-view .arch-year .arch-body-inner .arch-block{margin-bottom:8px}
.sch-view .defer-all{width:100%;display:inline-flex;align-items:center;justify-content:center;gap:7px;border:1px solid var(--lake);background:var(--lake-bg);color:var(--lake);border-radius:999px;padding:10px 16px;font-size:13px;font-weight:500;font-family:inherit;cursor:pointer;transition:all .15s ease}
.sch-view .defer-all:hover{background:var(--lake);color:#fff}
.sch-view .defer-all svg{width:14px;height:14px}
.sch-view .back-tip{display:flex;align-items:center;gap:8px;background:var(--mint);border:1px dashed var(--pine);border-radius:10px;padding:10px 12px;font-size:12.5px;color:var(--pine);line-height:1.5}
.sch-view .back-tip svg{width:14px;height:14px;flex:none}
.sch-view .btn-new{display:inline-flex;align-items:center;gap:7px;flex:none;background:var(--pine);color:#fff;border:none;border-radius:999px;padding:9px 18px;font-size:13.5px;font-weight:500;transition:background .18s ease,transform .1s ease;cursor:pointer;font-family:inherit}
.sch-view .btn-new:hover{background:var(--pine-deep)}
.sch-view .btn-new:active{transform:scale(.97)}
.sch-view .btn-new svg{width:15px;height:15px}
@media (max-width:900px){.sch-view .today-body{grid-template-columns:1fr}.sch-view .today-side{flex-direction:row;flex-wrap:wrap}.sch-view .today-side .side-card{flex:1 1 calc(50% - 8px)}}
@media (max-width:640px){.sch-view .topbar{flex-wrap:wrap;padding:18px}.sch-view .brand{border-right:none;padding-right:0;width:100%}.sch-view .today-title{font-size:22px}.sch-view .head-progress{margin-left:auto}.sch-view .panel{padding:20px 16px}.sch-view .tl-body{--tc:52px;--ax:18px;--gap:6px}.sch-view .item-row{grid-template-columns:44px auto minmax(0,1fr) auto auto}.sch-view .item-place{display:none}.sch-view .chips{width:100%}.sch-view .search-box{min-width:100%}.sch-view .today-side .side-card{flex:1 1 100%}.sch-view .arch-rate{max-width:none}}
`;
  const style = document.createElement('style');
  style.id = 'sch-style';
  style.textContent = css;
  document.head.appendChild(style);
}

/* ---------- 数据加载 ---------- */
export async function load() {
  const all = await api('/api/todos?mode=all');
  const ct = await api('/api/todos/custom-types');
  state.todos = { items: all.items || [], customTypes: ct.items || [] };
  state.today = _today();
  await loadFlowRules();
  // 首页日历跳转时会设置 state.planDate，优先采用
  if (state.planDate) { view.viewDate = state.planDate; state.planDate = null; }
  else if (!view.viewDate) view.viewDate = state.today;
}

async function reload() { await load(); refresh(); }

/* ---------- 数据分区 ---------- */
function allItems() { return state.todos && state.todos.items ? state.todos.items : []; }
function customTypes() { return state.todos && state.todos.customTypes ? state.todos.customTypes : []; }
function typeLabel(t) {
  if (TYPE_LABEL_MAP[t]) return TYPE_LABEL_MAP[t];
  const c = customTypes().find((x) => x.key === t);
  return c ? c.label : t;
}
function typeTagClass(t) {
  if (t === 'work') return 'tag-work';
  if (t === 'life') return 'tag-life';
  return 'tag-cust';
}
function todayItems() { return allItems().filter((x) => x.plan_date === state.today); }
function futureItems() { return allItems().filter((x) => x.plan_date > state.today); }
function pastItems() { return allItems().filter((x) => x.plan_date < state.today); }
function itemsOfDate(ds) { return allItems().filter((x) => x.plan_date === ds); }

/* ---------- 工具 ---------- */
function monthKey(s) { return s.slice(0, 7); }
function monthLabel(k) { const p = k.split('-'); return `${p[0]}年${Number(p[1])}月`; }
function sortTime(t) {
  if (t === '全天') return 0;
  if (t === '上午') return 540;
  if (t === '下午') return 840;
  if (t === '晚上') return 1200;
  const p = String(t || '').split(':');
  return ((+p[0]) || 0) * 60 + ((+p[1]) || 0);
}
function asc(a, b) { return sortTime(a.time) - sortTime(b.time); }
function byDayDesc(a, b) { if (a.plan_date !== b.plan_date) return a.plan_date < b.plan_date ? 1 : -1; return sortTime(a.time) - sortTime(b.time); }
function groupOf(t) {
  if (t === '全天') return 'all';
  if (t === '上午') return 'am';
  if (t === '下午') return 'pm';
  if (t === '晚上') return 'ev';
  const h = +String(t || '').slice(0, 2);
  return h < 12 ? 'am' : h < 18 ? 'pm' : 'ev';
}
function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function hl(text, q) { const e = esc(text); if (!q) return e; try { return e.replace(new RegExp('(' + escRe(esc(q)) + ')', 'gi'), '<mark>$1</mark>'); } catch { return e; } }
function slotOf(time) { return SLOTS.includes(time) ? time : '指定时间'; }

/* ---------- SVG 图标片段 ---------- */
const I = {
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 1116 0z"/><circle cx="12" cy="10" r="3"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.83 2.83 0 014 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>',
  mv: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  del: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a1 1 0 011-1h6a1 1 0 011 1v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6"/><path d="M10 11v6M14 11v6"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M11 18l-6-6 6-6"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>',
  clock: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 1.8"/></svg>',
  cal: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/></svg>',
};

/* ---------- 渲染主入口 ---------- */
export function render(viewEl) {
  ensureStyle();
  const today = state.today;
  const td = todayItems();
  const dt = new Date(today);
  const m = dt.getMonth() + 1, d = dt.getDate(), wn = WEEK[dt.getDay()];

  viewEl.innerHTML = `
  <div class="sch-view">
  <div class="lif-page-head">
    <div class="lif-page-ic">${I.cal}</div>
    <div>
      <div class="lif-page-tit">日程计划</div>
      <div class="lif-page-desc">${m}月${d}日 ${wn} · 今日共 <b id="sch-metaCount">${td.length}</b> 项安排</div>
    </div>
    <div class="lif-page-actions">
      <button class="btn btn-primary" id="sch-btnNew">${I.plus}新建日程</button>
    </div>
  </div>

    <section class="panel" id="sch-todayPanel">
      <div class="panel-head">
        <h2 id="sch-t-title">今日计划</h2>
        <span class="panel-meta" id="sch-todayMeta2"></span>
        <input type="text" id="sch-jumpDate" class="jump-date" readonly aria-label="跳转到日期" title="跳转到日期">
        <button type="button" class="back-today" id="sch-backToday" ${view.viewDate === today ? 'hidden' : ''}>${I.back}回到今天</button>
      </div>
      <div class="today-body">
        <div class="tl-body" id="sch-todayList"></div>
        <aside class="today-side" id="sch-todaySide"></aside>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>未来日程</h2>
        <span class="panel-meta" id="sch-futureMeta"></span>
      </div>
      <div id="sch-futureList"></div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>往期日程</h2>
        <span class="panel-meta">渐进回顾 · 最近 → 按月归档</span>
      </div>
      <div class="past-tools">
        <div class="search-box">${I.search}<input id="sch-searchInput" type="text" placeholder="搜索历史日程，如「评审」「取快递」…" autocomplete="off" value="${esc(view.search)}"></div>
        <div class="chips" id="sch-typeChips"></div>
      </div>
      <div class="past-list" id="sch-pastList"></div>
    </section>
  </div>`;

  renderToday();
  renderFuture();
  renderChips();
  renderPast();
  bindEvents(viewEl);
}

/* ---------- 今日计划渲染 ---------- */
// 渲染今日计划的主体内容（时间轴 + 侧边栏），可被 plan 页和首页复用
function renderTodayContent(vd) {
  const items = itemsOfDate(vd).sort(asc);
  const list = document.getElementById('sch-todayList');
  if (!list) return;
  const groups = { all: [], am: [], pm: [], ev: [] };
  items.forEach((x) => groups[groupOf(x.time)].push(x));
  let html = '';
  if (groups.all.length) html += '<div class="tl-group-head">全天</div>' + groups.all.map((x) => itemCard(x, true)).join('');
  if (groups.am.length) html += '<div class="tl-group-head">上午</div>' + groups.am.map((x) => itemCard(x, true)).join('');
  if (groups.pm.length) html += '<div class="tl-group-head">下午</div>' + groups.pm.map((x) => itemCard(x, true)).join('');
  if (groups.ev.length) html += '<div class="tl-group-head">晚上</div>' + groups.ev.map((x) => itemCard(x, true)).join('');
  if (!items.length) {
    html += '<div class="tl-group-head">全天</div><div class="tl-row"><span class="tl-time"></span><span class="tl-dot" aria-hidden="true"></span><div class="tl-card tl-empty-card"><div class="tl-info"><div class="tl-title">摸鱼的一天~</div><div class="tl-sub">可点击右上角「新建日程」添加</div></div></div></div>';
  }
  list.innerHTML = html;

  const vdone = items.filter((x) => x.done).length;
  renderTodaySide(vdone, items, vd);
  return { items, vdone };
}

function renderToday() {
  const vd = view.viewDate;
  const { items, vdone } = renderTodayContent(vd) || { items: [], vdone: 0 };
  const isToday = vd === state.today;
  const tTitle = document.getElementById('sch-t-title');
  if (tTitle) tTitle.textContent = isToday ? '今日计划' : `今日计划 · ${Number(vd.slice(5, 7))}月${Number(vd.slice(8, 10))}日`;
  const meta2 = document.getElementById('sch-todayMeta2');
  if (meta2) meta2.textContent = `${vdone} 项已完成 · 剩 ${items.length - vdone} 项`;
  const bt = document.getElementById('sch-backToday');
  if (bt) bt.hidden = isToday;
  const jd = document.getElementById('sch-jumpDate');
  if (jd && jd.value !== vd) jd.value = vd;

  // 顶部统计保持「今天」口径
  const td = todayItems();
  const mc = document.getElementById('sch-metaCount'); if (mc) mc.textContent = td.length;
}

/**
 * 今日计划模块：可被首页等其他视图复用。
 * 将今日计划的时间轴 + 侧边栏渲染进 containerEl，并绑定日程操作事件。
 */
export function renderTodayModule(containerEl) {
  containerEl.innerHTML = `
    <div class="today-body">
      <div class="tl-body" id="sch-todayList"></div>
      <aside class="today-side" id="sch-todaySide"></aside>
    </div>`;
  renderTodayContent(state.today);
  bindTodayEvents(containerEl);
}

function itemCard(x, interactive) {
  const doneCls = x.done ? 'done' : '';
  let check, actions = '';
  if (interactive) {
    check = `<button class="tl-check" data-sch-check="${x.id}" aria-label="标记完成">${I.check}</button>`;
    actions = `<span class="tl-actions">
      <button class="tl-act edit-btn" data-sch-edit="${x.id}" title="编辑该日程" aria-label="编辑该日程">${I.edit}</button>
      ${flowRules.defer_enabled ? `<button class="tl-act mv-btn" data-sch-mvtomorrow="${x.id}" title="顺延到明天" aria-label="顺延到明天">${I.mv}</button>` : ''}
      <button class="tl-act del-btn" data-sch-deltoday="${x.id}" title="删除该日程" aria-label="删除该日程">${I.del}</button>
    </span>`;
  } else {
    check = `<span class="item-status${x.done ? '' : ' undone'}">${x.done ? '已完成' : '未完成'}</span>`;
  }
  const place = x.place ? `<span class="tl-place">${I.pin}${esc(x.place)}</span>` : '';
  return `<div class="tl-row ${doneCls}">
    <span class="tl-time num">${esc(x.time)}</span>
    <span class="tl-dot" aria-hidden="true"></span>
    <div class="tl-card">${check}
      <div class="tl-info">
        <div class="tl-title">${esc(x.title)}</div>
        <div class="tl-sub"><span class="tag ${typeTagClass(x.type)}">${esc(typeLabel(x.type))}</span>${place}</div>
      </div>${actions}
    </div>
  </div>`;
}

function renderTodaySide(done, items, vd) {
  const side = document.getElementById('sch-todaySide');
  if (!side) return;
  const isToday = vd === state.today;
  let html = '';
  if (!items.length) {
    html += `<div class="side-card"><h3>${isToday ? '今日安排' : '当日安排'}</h3><div class="empty-state" style="padding:12px 0">这一天暂无安排<br>可点击右上角「新建日程」添加</div></div>`;
  } else {
    const next = items.filter((x) => !x.done).sort((a, b) => sortTime(a.time) - sortTime(b.time))[0];
    const undoneMinutes = items.filter((x) => !x.done).length * 45;
    const h = Math.floor(undoneMinutes / 60), m = undoneMinutes % 60;
    html += `<div class="side-card"><h3>${isToday ? '今日进度' : '当日进度'}</h3><div class="side-ring">
      <div class="ring"><svg width="64" height="64" viewBox="0 0 64 64"><circle class="ring-bg" cx="32" cy="32" r="26"/><circle class="ring-fg" cx="32" cy="32" r="26" stroke-dasharray="163.4" stroke-dashoffset="${163.4 * (1 - done / items.length)}"/></svg><b class="num">${Math.round(done / items.length * 100)}%</b></div>
      <div class="ring-num"><b class="num">${done} / ${items.length}</b>已完成<br>预计剩余 ${h} 小时 ${m} 分</div>
    </div></div>`;
    html += `<div class="side-card"><h3>下一项</h3>${next ? `<div class="next-item"><span class="n-time num">${esc(next.time)}</span><div><div class="n-title">${esc(next.title)}</div><div class="n-sub">${esc(next.place || '')}</div></div></div>` : '<div class="empty-state" style="padding:16px">当天安排已全部完成</div>'}</div>`;
  }
  if (isToday) {
    // 本周概览
    const t = new Date(state.today);
    const dow = t.getDay();
    const diffToMon = dow === 0 ? 6 : dow - 1;
    const monday = addDays(state.today, -diffToMon);
    const sunday = addDays(monday, 6);
    let weekAll = 0, weekDone = 0;
    allItems().forEach((x) => {
      if (x.plan_date >= monday && x.plan_date <= sunday) { weekAll++; if (x.done) weekDone++; }
    });
    const wpct = weekAll ? Math.round(weekDone / weekAll * 100) : 0;
    const ml = `${Number(monday.slice(5, 7))}.${monday.slice(8)}`, sl = `${Number(sunday.slice(5, 7))}.${sunday.slice(8)}`;
    html += `<div class="side-card"><h3>本周概览（${ml} – ${sl}）</h3><div class="week-stat">
      <div class="ws-row"><span>已完成</span><b class="num">${weekDone} 项</b></div>
      <div class="ws-row"><span>本周共安排</span><b class="num">${weekAll} 项</b></div>
      <div class="ws-bar"><i style="width:${wpct}%"></i></div>
    </div></div>`;
    if (flowRules.defer_enabled) {
      html += `<button type="button" class="defer-all" data-sch-deferall>${I.mv}一键顺延全部计划到明天</button>`;
    }
  } else {
    html += `<div class="side-card back-tip">${I.back}正在查看 ${Number(vd.slice(5, 7))}月${Number(vd.slice(8, 10))}日 · 点击「回到今天」返回</div>`;
  }
  side.innerHTML = html;
}

/* ---------- 未来日程渲染 ---------- */
function renderFuture() {
  const el = document.getElementById('sch-futureList');
  if (!el) return;
  const future = futureItems();
  let html = '';
  const end = addDays(state.today, 30);

  if (!future.length) {
    const fm = document.getElementById('sch-futureMeta');
    if (fm) fm.textContent = '暂无未来日程';
    html += '<div class="future-all"><div class="empty-state" style="padding:20px"><b>暂无未来日程</b>点击右上角「新建日程」安排第一项</div></div>';
    el.innerHTML = html;
    return;
  }

  let strip = '';
  for (let i = 1; i <= 30; i++) {
    const d = addDays(state.today, i);
    const items = future.filter((x) => x.plan_date === d).sort(asc);
    strip += `<div class="fday${i === 1 ? ' tomorrow' : ''}${view.viewDate === d ? ' viewing' : ''}" data-sch-goto="${d}">
      <div class="fday-head"><span class="fday-week">${weekday(d)}</span><span class="fday-date num">${Number(d.slice(8, 10))}</span>${i === 1 ? '<span class="fday-flag">明天</span>' : ''}</div>
      <div class="fday-items">${items.length ? items.map((x) => `<div class="fitem"><span class="ft-time num">${esc(x.time)}</span><span class="ft-title">${esc(x.title)}</span>
        <button type="button" class="f-mv edit-f" data-sch-edit="${x.id}" title="编辑该日程" aria-label="编辑该日程">${I.edit}</button>
        <button type="button" class="f-mv mv-today" data-sch-mvtoday="${x.id}" title="移到今日" aria-label="移到今日">${I.mv}</button>
        <button type="button" class="f-mv del-f" data-sch-delfuture="${x.id}" title="删除该日程" aria-label="删除该日程">${I.del}</button></div>`).join('') : '<div class="fday-empty">无安排</div>'}</div>
    </div>`;
  }
  html += `<div class="future-strip">${strip}</div>`;

  // 更远日程
  const beyond = {}, bKeys = [];
  future.forEach((x) => {
    if (x.plan_date <= end) return;
    const k = monthKey(x.plan_date);
    if (!beyond[k]) { beyond[k] = { key: k, label: monthLabel(k), items: [] }; bKeys.push(k); }
    beyond[k].items.push(x);
  });
  bKeys.sort((a, b) => a > b ? 1 : -1);
  const beyondTotal = bKeys.reduce((s, k) => s + beyond[k].items.length, 0);
  html += `<div class="future-beyond"><h3>更远日程（第 31 天起）· <span class="cnt">${beyondTotal} 条</span></h3>`;
  if (bKeys.length) {
    html += bKeys.map((k) => {
      const g = beyond[k];
      const open = view.futureExpanded[k] === true;
      const days = {}, dorder = [];
      g.items.forEach((x) => { if (!days[x.plan_date]) { days[x.plan_date] = []; dorder.push(x.plan_date); } days[x.plan_date].push(x); });
      dorder.sort((a, b) => a > b ? 1 : -1);
      return `<div class="arch-block${open ? ' open' : ''}">
        <button class="arch-head" data-sch-fmonth="${k}" aria-expanded="${open}">
          <span class="arch-month">${g.label}</span>
          <span class="arch-count">${dorder.length} 天 · ${g.items.length} 条</span>
          <span class="arch-rate" style="max-width:150px"><span class="ar-pct" style="color:var(--lake)">${Number(dorder[0].slice(5, 7))}月${Number(dorder[0].slice(8, 10))}日起</span></span>
          <svg class="arch-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
        </button>
        ${open ? `<div class="arch-body"><div class="arch-body-inner">${dorder.map((d) => dayBlockHtml(d, days[d], null, false, true)).join('')}</div></div>` : '<div class="arch-body"></div>'}
      </div>`;
    }).join('');
  } else {
    html += '<div class="empty-state" style="padding:16px">30 天之外暂无安排</div>';
  }
  html += '</div>';

  const fm = document.getElementById('sch-futureMeta');
  if (fm) fm.textContent = `未来 30 天速览 · 全部未来日程共 ${future.length} 条 · 至 ${Number(end.slice(5, 7))}月${Number(end.slice(8, 10))}日`;
  el.innerHTML = html;
}

/* ---------- 往期日程渲染 ---------- */
function matchType(x) { return view.type === 'all' || x.type === view.type; }

function rowHtml(x, q, recheck, actions) {
  let st;
  if (actions) {
    st = `<span class="st-group">
      <button class="st-btn mv-today" data-sch-mvtoday="${x.id}" aria-label="移到今日">${I.mv}移到今日</button>
      <button class="st-edit del-f" data-sch-delfuture="${x.id}" title="删除该日程" aria-label="删除该日程">${I.del}</button>
    </span>`;
  } else if (recheck) {
    st = `<span class="st-group">
      <button class="st-btn${x.done ? ' is-done' : ''}" data-sch-stbtn="${x.id}" aria-label="${x.done ? '取消完成' : '补记完成'}">${x.done ? I.check + '已完成' : '补记完成'}</button>
      <button class="st-edit del-f" data-sch-delfuture="${x.id}" title="删除该日程" aria-label="删除该日程">${I.del}</button>
    </span>`;
  } else {
    st = `<span class="st-group">
      <span class="item-status${x.done ? '' : ' undone'}">${x.done ? '已完成' : '未完成'}</span>
      <button class="st-edit del-f" data-sch-delfuture="${x.id}" title="删除该日程" aria-label="删除该日程">${I.del}</button>
    </span>`;
  }
  const editBtn = `<button class="st-edit" data-sch-edit="${x.id}" title="编辑该日程" aria-label="编辑该日程">${I.edit}</button>`;
  return `<div class="item-row">
    <span class="item-time num">${esc(x.time)}</span>
    <span class="tag ${typeTagClass(x.type)}">${esc(typeLabel(x.type))}</span>
    <span class="item-title">${hl(x.title, q)}</span>
    <span class="item-place">${esc(x.place || '')}</span>
    ${st}${editBtn}
  </div>`;
}

function dayBlockHtml(day, items, q, recheck, actions) {
  return `<div class="day-block"><div class="day-head">
    <span class="d-date num">${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日</span>
    <span class="d-week">${weekday(day)}</span>
    <span class="d-count">${items.length} 条</span>
  </div>${items.map((x) => rowHtml(x, q, recheck, actions)).join('')}</div>`;
}

function recentDays() {
  const out = [];
  const cut = addDays(state.today, -30);
  for (let d = addDays(state.today, -1); d >= cut; d = addDays(d, -1)) {
    const items = pastItems().filter((x) => x.plan_date === d);
    if (items.length) out.push({ date: d, items });
  }
  return out;
}

function archiveYears() {
  const cut = addDays(state.today, -30);
  const ymap = {}, yorder = [];
  pastItems().forEach((x) => {
    if (x.plan_date >= cut) return;
    const yk = x.plan_date.slice(0, 4);
    if (!ymap[yk]) { ymap[yk] = { year: yk, label: yk + '年', months: {}, morder: [] }; yorder.push(yk); }
    const mk = monthKey(x.plan_date);
    if (!ymap[yk].months[mk]) { ymap[yk].months[mk] = { key: mk, label: monthLabel(mk), items: [] }; ymap[yk].morder.push(mk); }
    ymap[yk].months[mk].items.push(x);
  });
  yorder.sort((a, b) => a > b ? -1 : 1);
  return yorder.map((yk) => {
    const g = ymap[yk];
    g.morder.sort((a, b) => a > b ? -1 : 1);
    return { year: yk, label: g.label, months: g.morder.map((mk) => g.months[mk]) };
  });
}

function renderPast() {
  const el = document.getElementById('sch-pastList');
  if (!el) return;
  const q = view.search.trim();

  if (q) {
    const re = new RegExp(escRe(esc(q)), 'i');
    const hits = pastItems().filter((x) => matchType(x) && (re.test(x.title) || re.test(x.place || '') || re.test(typeLabel(x.type))));
    if (!hits.length) { el.innerHTML = '<div class="empty-state"><b>没有找到匹配的历史日程</b>换个关键词或筛选试试</div>'; return; }
    hits.sort(byDayDesc);
    const byMonth = {}, order = [];
    hits.forEach((x) => { const k = monthKey(x.plan_date); if (!byMonth[k]) { byMonth[k] = { key: k, label: monthLabel(k), items: [] }; order.push(k); } byMonth[k].items.push(x); });
    order.sort((a, b) => a > b ? -1 : 1);
    let html = `<div class="result-line">找到 <b>${hits.length}</b> 条与「${esc(q)}」相关的日程</div>`;
    html += order.map((k) => {
      const items = byMonth[k].items.slice().sort(byDayDesc);
      return `<div class="arch-block open"><div class="arch-head" style="cursor:default"><span class="arch-month">${monthLabel(k)}</span><span class="arch-count">${items.length} 条</span></div><div class="arch-body"><div class="arch-body-inner">${items.map((x) => dayBlockHtml(x.plan_date, [x], q, true)).join('')}</div></div></div>`;
    }).join('');
    el.innerHTML = html;
    return;
  }

  let html = '';
  const recent = recentDays();
  let recentItems = 0;
  recent.forEach((g) => { recentItems += g.items.filter(matchType).length; });

  html += '<div><h3>最近 30 天 · <span class="cnt">' + recentItems + ' 条</span></h3>';
  let recentShown = 0;
  recent.forEach((g) => {
    const items = g.items.filter(matchType).slice().sort(asc);
    if (!items.length) return;
    recentShown++;
    html += dayBlockHtml(g.date, items, null, true);
  });
  if (!recentShown) html += '<div class="empty-state" style="padding:18px">近 30 天暂无历史日程</div>';
  html += '</div>';

  const years = archiveYears();
  html += '<div><h3>按年归档 · 共 <span class="cnt">' + years.length + '</span> 年</h3>';
  let anyArch = false;
  years.forEach((y) => {
    const months = y.months.filter((m) => m.items.filter(matchType).length);
    if (!months.length) return;
    anyArch = true;
    const yItems = y.months.reduce((s, m) => s + m.items.filter(matchType).length, 0);
    const yOpen = view.yearExpanded[y.year] === true;
    html += `<div class="arch-block${yOpen ? ' open' : ''}">
      <button class="arch-head arch-year" data-sch-year="${y.year}" aria-expanded="${yOpen}">
        <span class="arch-month">${y.label}</span>
        <span class="arch-count">${months.length} 个月 · ${yItems} 条</span>
        <span class="arch-rate"><span class="ar-pct" style="color:var(--ink-3)">最近 30 天之外</span></span>
        <svg class="arch-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
      </button>
      ${yOpen ? `<div class="arch-body"><div class="arch-body-inner">${months.map((g) => {
        const items = g.items.filter(matchType).slice().sort(byDayDesc);
        const mOpen = view.expanded[g.key] === true;
        const doneN = items.filter((x) => x.done).length;
        const rate = items.length ? Math.round(doneN / items.length * 100) : 0;
        const byDay = {}, order2 = [];
        items.forEach((x) => { if (!byDay[x.plan_date]) { byDay[x.plan_date] = []; order2.push(x.plan_date); } byDay[x.plan_date].push(x); });
        order2.sort((a, b) => a > b ? -1 : 1);
        return `<div class="arch-block${mOpen ? ' open' : ''}" data-mkey="${g.key}">
          <button class="arch-head" data-sch-month="${g.key}" aria-expanded="${mOpen}">
            <span class="arch-month">${g.label}</span>
            <span class="arch-count">${items.length} 条</span>
            <span class="arch-rate"><span class="ar-bar"><i style="width:${rate}%"></i></span><span class="ar-pct">${rate}% 完成</span></span>
            <svg class="arch-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
          </button>
          ${mOpen ? `<div class="arch-body"><div class="arch-body-inner">${order2.map((d) => dayBlockHtml(d, byDay[d], null, true)).join('')}</div></div>` : '<div class="arch-body"></div>'}
        </div>`;
      }).join('')}</div></div>` : '<div class="arch-body"></div>'}
    </div>`;
  });
  if (!anyArch) html += '<div class="empty-state" style="padding:18px">更早日程暂无可展示</div>';
  html += '</div>';

  if (years.some((y) => y.months.some((m) => m.items.filter(matchType).length))) {
    const allOpen = years.every((y) => {
      const ms = y.months.filter((m) => m.items.filter(matchType).length);
      return !ms.length || (view.yearExpanded[y.year] === true && ms.every((m) => view.expanded[m.key] === true));
    });
    html += `<div class="load-more-wrap"><button class="load-more" data-sch-expandall>${allOpen ? '全部收起' : '全部展开'}归档</button></div>`;
  }
  el.innerHTML = html;
}

function renderChips() {
  const el = document.getElementById('sch-typeChips');
  if (!el) return;
  const all = BUILTIN_TYPES.concat(customTypes());
  el.innerHTML = all.map((t) => `<button class="chip${view.type === t.key ? ' active' : ''}" data-sch-type="${t.key}">${esc(t.label)}</button>`).join('');
}

/* ---------- 新建 / 编辑日程 ---------- */
let modalState = { editId: null, newType: 'work', newSlot: '全天' };

function openScheduleModal(editId) {
  modalState.editId = editId || null;
  const isEdit = !!editId;
  let x = null;
  if (isEdit) x = allItems().find((t) => t.id === editId) || null;

  modalState.newType = x ? x.type : 'work';
  modalState.newSlot = x ? slotOf(x.time) : '全天';

  const body = `
    <div class="sch-form">
    <div class="field" style="margin-bottom:16px">
      <label style="display:block;font-size:12.5px;font-weight:600;color:var(--text-2);margin-bottom:7px">标题 <i style="color:var(--red);font-style:normal">*</i></label>
      <input id="sch-fTitle" type="text" class="input" placeholder="例如：项目周会" maxlength="40" autocomplete="off" value="${esc(x ? x.title : '')}">
    </div>
    <div class="field" style="margin-bottom:16px">
      <label style="display:block;font-size:12.5px;font-weight:600;color:var(--text-2);margin-bottom:7px">日期</label>
      <input id="sch-fDate" type="text" class="input datepicker" readonly value="${esc(x ? x.plan_date : view.viewDate)}">
    </div>
    <div class="field" style="margin-bottom:16px">
      <label style="display:block;font-size:12.5px;font-weight:600;color:var(--text-2);margin-bottom:8px">时间</label>
      <div class="chips sch-modal-chips" id="sch-fTimeSlot"></div>
      <input id="sch-fTime" type="time" class="input" style="margin-top:10px;display:none">
    </div>
    <div class="field" style="margin-bottom:16px">
      <label style="display:block;font-size:12.5px;font-weight:600;color:var(--text-2);margin-bottom:8px">类型</label>
      <div class="chips sch-modal-chips" id="sch-fType"></div>
      <div class="custom-type-add" id="sch-customTypeAdd" style="margin-top:10px">
        <input id="sch-newTypeInput" type="text" class="input" placeholder="输入类型名称（8 字以内）" maxlength="8" autocomplete="off">
        <button type="button" class="btn btn-sm btn-primary" id="sch-btnAddTypeOk">添加</button>
      </div>
    </div>
    <div class="field">
      <label style="display:block;font-size:12.5px;font-weight:600;color:var(--text-2);margin-bottom:7px">地点</label>
      <input id="sch-fPlace" type="text" class="input" placeholder="选填" autocomplete="off" value="${esc(x && x.place ? x.place : '')}">
    </div>
    </div>`;

  const close = openModal({
    title: isEdit ? '编辑日程' : '新建日程',
    body,
    footer: [
      { text: '取消', class: '' },
      { text: isEdit ? '保存修改' : '保存日程', class: 'btn-primary', onClick: (c) => saveSchedule(c) },
    ],
    onMount: (bodyEl) => {
      renderModalChips(bodyEl);
      renderModalSlots(bodyEl);
      toPicker(bodyEl.querySelector('#sch-fDate'));
      const ti = bodyEl.querySelector('#sch-fTitle');
      if (ti) setTimeout(() => ti.focus(), 80);
    },
  });
  modalState._close = close;
}

function renderModalChips(root) {
  const el = root.querySelector('#sch-fType');
  if (!el) return;
  let html = '';
  BUILTIN_TYPES.filter((t) => t.key !== 'all').forEach((t) => {
    html += `<button type="button" class="chip${modalState.newType === t.key ? ' active' : ''}" data-sch-mtype="${t.key}">${esc(t.label)}</button>`;
  });
  customTypes().forEach((t) => {
    html += `<span class="chip-wrap${modalState.newType === t.key ? ' active' : ''}">
      <button type="button" class="chip${modalState.newType === t.key ? ' active' : ''}" data-sch-mtype="${t.key}">${esc(t.label)}</button>
      <button type="button" class="chip-del" data-sch-deltype="${t.key}" title="删除该类型" aria-label="删除该类型">×</button>
    </span>`;
  });
  html += `<button type="button" class="chip chip-add" data-sch-addtype="1">+ 自定义</button>`;
  el.innerHTML = html;

  el.querySelectorAll('[data-sch-mtype]').forEach((b) => b.addEventListener('click', () => { modalState.newType = b.dataset.schMtype; renderModalChips(root); }));
  el.querySelectorAll('[data-sch-deltype]').forEach((b) => b.addEventListener('click', () => deleteCustomType(b.dataset.schDeltype, root)));
  el.querySelectorAll('[data-sch-addtype]').forEach((b) => b.addEventListener('click', () => {
    const ca = root.querySelector('#sch-customTypeAdd');
    if (ca) { ca.classList.add('show'); const inp = ca.querySelector('#sch-newTypeInput'); if (inp) inp.focus(); }
  }));
  const addOk = root.querySelector('#sch-btnAddTypeOk');
  if (addOk) addOk.onclick = async () => {
    const inp = root.querySelector('#sch-newTypeInput');
    const label = (inp ? inp.value : '').trim();
    if (!label || label.length > 8) { toast('请输入 1-8 个字的类型名称'); return; }
    if (/[<>&"'`]/.test(label)) { toast('类型名称不能包含特殊符号'); return; }
    if (customTypes().some((t) => t.label === label) || Object.values(TYPE_LABEL_MAP).includes(label)) { toast('该类型已存在'); return; }
    const key = 'c' + Date.now().toString(36) + customTypes().length;
    const next = [...customTypes(), { key, label }];
    try {
      await api('/api/todos/custom-types', { method: 'PUT', body: { items: next } });
      state.todos.customTypes = next;
      modalState.newType = key;
      if (inp) inp.value = '';
      const ca = root.querySelector('#sch-customTypeAdd');
      if (ca) ca.classList.remove('show');
      renderChips();
      renderModalChips(root);
      toast('已添加类型');
    } catch (e) { err(e.message); }
  };
}

function renderModalSlots(root) {
  const el = root.querySelector('#sch-fTimeSlot');
  if (!el) return;
  el.innerHTML = SLOTS.map((s) => `<button type="button" class="chip${modalState.newSlot === s ? ' active' : ''}" data-sch-mslot="${s}">${s}</button>`).join('');
  const timeInput = root.querySelector('#sch-fTime');
  if (timeInput) {
    timeInput.style.display = modalState.newSlot === '指定时间' ? 'block' : 'none';
    if (modalState.newSlot === '指定时间' && !timeInput.value) timeInput.value = '09:00';
  }
  el.querySelectorAll('[data-sch-mslot]').forEach((b) => b.addEventListener('click', () => { modalState.newSlot = b.dataset.schMslot; renderModalSlots(root); }));
}

async function deleteCustomType(key, root) {
  const t = customTypes().find((x) => x.key === key);
  if (!t) return;
  if (!await confirmDialog({ message: `确定删除类型「${t.label}」？该类型下的日程将归入「生活」。`, okText: '删除' })) return;
  // 把该类型已有事项降级为 life
  const affected = allItems().filter((x) => x.type === key);
  await Promise.all(affected.map((x) => api(`/api/todos/${x.id}`, { method: 'PATCH', body: { type: 'life' } })));
  const next = customTypes().filter((x) => x.key !== key);
  try {
    await api('/api/todos/custom-types', { method: 'PUT', body: { items: next } });
    state.todos.customTypes = next;
    if (modalState.newType === key) modalState.newType = 'work';
    renderChips();
    if (root) renderModalChips(root);
    await reload();
    toast(`已删除类型「${t.label}」`);
  } catch (e) { err(e.message); }
}

async function saveSchedule(close) {
  const root = document.querySelector('.modal-body');
  if (!root) return;
  const title = (root.querySelector('#sch-fTitle') || {}).value?.trim() || '';
  const date = (root.querySelector('#sch-fDate') || {}).value || state.today;
  const time = modalState.newSlot === '指定时间' ? ((root.querySelector('#sch-fTime') || {}).value || '09:00') : modalState.newSlot;
  const place = (root.querySelector('#sch-fPlace') || {}).value?.trim() || null;
  if (!title) { const ti = root.querySelector('#sch-fTitle'); if (ti) { ti.focus(); ti.style.borderColor = 'var(--coral)'; setTimeout(() => { ti.style.borderColor = ''; }, 1200); } return; }

  try {
    if (modalState.editId) {
      await api(`/api/todos/${modalState.editId}`, { method: 'PATCH', body: { title, plan_date: date, time, type: modalState.newType, place } });
    } else {
      await api('/api/todos', { method: 'POST', body: { title, plan_date: date, time, type: modalState.newType, place } });
    }
    close();
    await reload();
    toast(modalState.editId ? '已保存修改' : '已添加日程');
  } catch (e) { err(e.message); }
}

let _delegatedBound = false;   // 委托事件只绑定一次

/** 日程操作的统一点击处理（今日 / 未来 / 往期共用） */
async function handleSchClick(e) {
  // 勾选
  const check = e.target.closest('[data-sch-check]');
  if (check) {
    const id = Number(check.dataset.schCheck);
    const x = allItems().find((t) => t.id === id);
    if (x) {
      await api(`/api/todos/${id}`, { method: 'PATCH', body: { done: !x.done } });
      await reload();
    }
    return;
  }
  // 编辑
  const edit = e.target.closest('[data-sch-edit]');
  if (edit) { openScheduleModal(Number(edit.dataset.schEdit)); return; }
  // 顺延到明天
  const mvT = e.target.closest('[data-sch-mvtomorrow]');
  if (mvT) {
    const id = Number(mvT.dataset.schMvtomorrow);
    const x = allItems().find((t) => t.id === id);
    if (x) {
      const nd = addDays(x.plan_date, 1);
      await api(`/api/todos/${id}`, { method: 'PATCH', body: { plan_date: nd } });
      await reload();
      toast(`已顺延到明天：「${x.title}」`);
    }
    return;
  }
  // 今日删除
  const delT = e.target.closest('[data-sch-deltoday]');
  if (delT) {
    const id = Number(delT.dataset.schDeltoday);
    const x = allItems().find((t) => t.id === id);
    if (x && await confirmDialog({ message: `确定删除「${x.title}」？此操作不可恢复。`, okText: '删除' })) {
      await api(`/api/todos/${id}`, { method: 'DELETE' });
      await reload();
      toast('已删除');
    }
    return;
  }
  // 未来删除
  const delF = e.target.closest('[data-sch-delfuture]');
  if (delF) {
    const id = Number(delF.dataset.schDelfuture);
    const x = allItems().find((t) => t.id === id);
    if (x && await confirmDialog({ message: `确定删除「${x.title}」？此操作不可恢复。`, okText: '删除' })) {
      await api(`/api/todos/${id}`, { method: 'DELETE' });
      await reload();
      toast('已删除');
    }
    return;
  }
  // 移到今日
  const mvToday = e.target.closest('[data-sch-mvtoday]');
  if (mvToday) {
    const id = Number(mvToday.dataset.schMvtoday);
    const x = allItems().find((t) => t.id === id);
    if (x) {
      await api(`/api/todos/${id}`, { method: 'PATCH', body: { plan_date: state.today, done: false } });
      await reload();
      toast(`已移到今日：「${x.title}」`);
    }
    return;
  }
  // 往期补勾选
  const st = e.target.closest('[data-sch-stbtn]');
  if (st) {
    const id = Number(st.dataset.schStbtn);
    const x = allItems().find((t) => t.id === id);
    if (x) {
      await api(`/api/todos/${id}`, { method: 'PATCH', body: { done: !x.done } });
      await reload();
    }
    return;
  }
  // 未来卡片跳转日期
  const gd = e.target.closest('[data-sch-goto]');
  if (gd && !e.target.closest('.f-mv')) {
    view.viewDate = gd.dataset.schGoto;
    renderToday();
    renderFuture();
    const tp = document.getElementById('sch-todayPanel');
    if (tp) tp.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  // 归档年份折叠
  const yh = e.target.closest('[data-sch-year]');
  if (yh) { view.yearExpanded[yh.dataset.schYear] = !view.yearExpanded[yh.dataset.schYear]; renderPast(); return; }
  // 归档月份折叠
  const mh = e.target.closest('[data-sch-month]');
  if (mh) { view.expanded[mh.dataset.schMonth] = !view.expanded[mh.dataset.schMonth]; renderPast(); return; }
  // 更远日程月份折叠
  const fh = e.target.closest('[data-sch-fmonth]');
  if (fh) { view.futureExpanded[fh.dataset.schFmonth] = !view.futureExpanded[fh.dataset.schFmonth]; renderFuture(); return; }
  // 全部展开/收起
  const ea = e.target.closest('[data-sch-expandall]');
  if (ea) {
    const ys = archiveYears();
    const allOpen = ys.every((y) => {
      const ms = y.months.filter((m) => m.items.filter(matchType).length);
      return !ms.length || (view.yearExpanded[y.year] === true && ms.every((m) => view.expanded[m.key] === true));
    });
    ys.forEach((y) => {
      view.yearExpanded[y.year] = !allOpen;
      y.months.forEach((m) => { view.expanded[m.key] = !allOpen; });
    });
    renderPast();
    return;
  }
  // 类型筛选
  const chip = e.target.closest('[data-sch-type]');
  if (chip) { view.type = chip.dataset.schType; renderChips(); renderPast(); return; }
  // 一键顺延全部
  const da = e.target.closest('[data-sch-deferall]');
  if (da) {
    const undone = todayItems().filter((x) => !x.done);
    if (!undone.length) { toast('今日计划已全部完成，无需顺延'); return; }
    if (!await confirmDialog({ message: `将今日 ${undone.length} 项未完成计划顺延到明天？`, okText: '顺延' })) return;
    const r = await api('/api/todos/postpone-all', { method: 'POST' });
    await reload();
    toast(`已顺延 ${r.moved} 项到明天`);
    return;
  }
}

/** 为今日计划模块绑定操作事件（供首页等复用场景调用） */
function bindTodayEvents(containerEl) {
  containerEl.addEventListener('click', (e) => { handleSchClick(e).catch((err) => console.error(err)); });
}

/* ---------- 事件绑定 ---------- */
function bindEvents(viewEl) {
  // 新建
  const btnNew = document.getElementById('sch-btnNew');
  if (btnNew) btnNew.addEventListener('click', () => openScheduleModal());

  // 日期跳转（模块化日期选择器）
  const jd = document.getElementById('sch-jumpDate');
  if (jd) {
    toPicker(jd);
    jd.addEventListener('change', () => {
      if (!jd.value) return;
      view.viewDate = jd.value;
      renderToday();
      renderFuture();
      const tp = document.getElementById('sch-todayPanel');
      if (tp) tp.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  // 回到今天
  const bt = document.getElementById('sch-backToday');
  if (bt) bt.addEventListener('click', () => {
    view.viewDate = state.today;
    renderToday();
    renderFuture();
    const tp = document.getElementById('sch-todayPanel');
    if (tp) tp.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // 搜索
  const si = document.getElementById('sch-searchInput');
  let timer = null;
  if (si) si.addEventListener('input', (e) => {
    clearTimeout(timer);
    const v = e.target.value;
    timer = setTimeout(() => { view.search = v; renderPast(); }, 160);
  });

  // 委托：今日 / 未来 / 往期的所有按钮（只绑定一次，避免重复弹窗）
  if (!_delegatedBound) {
    _delegatedBound = true;
    viewEl.addEventListener('click', (e) => { handleSchClick(e).catch((err) => console.error(err)); });
  }
}
