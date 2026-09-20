'use strict';

// 健康检查：附件目录可用性（FR-BASE-10 / AC-1.15）+ 版本号 + 更新历史

const filesLib = require('../lib/files.js');
const { version } = require('../../package.json');

// 更新历史（最新在前）。改动来自 git 提交记录，供前端「点击版本号」查看。
const CHANGELOG = [
  { version: '5.2.0', changes: [
    '新增安全设置：登录失败锁定开关（连错 5 次锁 10 分钟，可在设置中关闭）',
    '密码强度提升为至少 8 位且包含字母和数字',
    '备份恢复改为流式处理，防止大备份包占用过多内存',
    '点击左下角版本号可查看历史更新记录',
    '搜索优化：项目改为数据库端过滤，子表查询增加上限，数据量多时更快',
    '字体本地化：去除 Google Fonts 在线依赖，内网/离线加载更流畅',
    '新增安全响应头、备份恢复路径穿越校验、数据库迁移前自动备份',
    '修复老库升级缺少登录锁定表的问题',
    '统一弹窗 / 悬停 / 按钮动效，交互更顺滑',
  ] },
  { version: '5.1.12', changes: ['默认主题改为 Paper，修复刷新时颜色闪烁'] },
  { version: '5.1.11', changes: ['补充会话存活检测接口，修复刷新后需要重新登录的问题'] },
  { version: '5.1.10', changes: ['引入服务端代码混淆保护', '镜像改为 GHCR 仓库，支持 NAS 自动拉取更新', 'Docker 多阶段构建，减小镜像体积'] },
  { version: '5.1.9', changes: ['首页新增未来 5 天日程卡片', '修复项目台账默认排序', '最近更新显示阶段完成详情', '优化界面样式'] },
  { version: '5.1.8', changes: ['看板只显示字典默认阶段，自定义阶段的项目归到第一个未完成的默认阶段列'] },
  { version: '5.1.7', changes: ['专业经办固定本人行与金额合计', '密码账号增加备注', '固定规则按模块分类瀑布流布局'] },
  { version: '5.1.6', changes: ['初稿阶段不可删除', '应完成日期双向同步', '超期判断按初稿完成状态', '日期选择器增加清空按钮'] },
  { version: '5.1.5', changes: ['重构知识库 / 密码 / 书签界面，修复搜索框失焦、笔记内容不显示、按钮不一致'] },
  { version: '5.1.4', changes: ['修复登记收款弹窗无反应的问题'] },
  { version: '5.1.3', changes: ['日程计划标明项目名，进度 UI 调整，收款流水可编辑'] },
  { version: '5.1.2', changes: ['取消按项目类型自动套用资料模板，改为用户自行添加'] },
  { version: '5.1.1', changes: ['启用 v25 迁移（旧状态值映射 + 字段补全），修复完结台账统计'] },
  { version: '5.0.13', changes: ['完结台账统计卡片修复，阶段移动规则，导入模板更新'] },
  { version: '5.0.12', changes: ['项目状态 / 阶段模板重构，旧版升级兼容，导入模板更新'] },
  { version: '5.0.11', changes: ['增加每日 WAL checkpoint，防止 WAL 文件堆积'] },
  { version: '5.0.10', changes: ['项目台账空状态移除多余新建按钮'] },
  { version: '5.0.8', changes: ['新增 brutalist / organic / morandi 三套主题'] },
  { version: '5.0.7', changes: ['移除 google / warm / luxury 主题'] },
  { version: '5.0.4', changes: ['修复品牌图标、暗色导航文字、备忘保存位置'] },
  { version: '5.0.3', changes: ['修复台账费用列标签对齐'] },
  { version: '5.0.2', changes: ['新增编辑杂志风主题，修复品牌图标遮盖，台账标签对齐'] },
  { version: '5.0.1', changes: ['版本号升级'] },
  { version: '3.5.0', changes: ['修复工具模块开关切换时其他开关闪烁'] },
  { version: '3.4.9', changes: ['系统设置新增工具模块开关'] },
  { version: '3.4.8', changes: ['代码审查整改，五金手册 / 番茄钟修复'] },
  { version: '3.4.7', changes: ['修复番茄钟设为当前任务和编辑无效'] },
  { version: '3.4.6', changes: ['五金手册数据重解析，空列隐藏，造价表格列对齐'] },
  { version: '3.4.5', changes: ['移除多功能计算器，造价独立一行，五金选择框搜索框各半'] },
  { version: '3.4.4', changes: ['五金手册选择框与搜索框强制同行'] },
  { version: '3.4.3', changes: ['番茄钟数据迁后端，快捷工具 UI 重构，主题同步'] },
  { version: '3.4.2', changes: ['项目台账 UI 对齐设计稿，详情弹窗重构'] },
  { version: '3.2.1', changes: ['版本号更新'] },
  { version: '3.2.0', changes: ['运行规则完善：新增 3 个可配置开关，补充 6 条固定规则，加入计划弹窗支持选时间类型，一键顺延只移今天事项，首页今日计划复用日程模块，多项 UI 优化'] },
  { version: '3.1.0', changes: ['运行规则页，项目 / 生活回收站扩展，日程日历年月切换，项目编号自动生成查重，工作台品牌持久化，多项 UI 与 bug 修复'] },
  { version: '3.0.2', changes: ['修复删除项目后详情页不关闭、台账不更新'] },
  { version: '3.0.1', changes: ['修复「是否主办」开关滑块与文字重叠'] },
  { version: '3.0.0', changes: ['大版本升级：状态字典重排，双主题，多项新功能，删除 offsite 双备份'] },
  { version: '2.2.3', changes: ['项目台账拆分项目 / 完结台账，工作台名字跨端同步，图标纳入备份恢复'] },
  { version: '2.2.2', changes: ['附件存储位置新增恢复默认，解除路径填错锁死'] },
  { version: '2.2.1', changes: ['附件分类改回原生下拉，手机端台账筛选改横向滑动'] },
  { version: '2.2.0', changes: ['坏账台账独立页，费用汇总按年筛选，看板三模块平铺，已完结 / 待归档台账，主计划往期年折叠，状态结案校验，手机端适配'] },
  { version: '2.1.0', changes: ['顶栏农历时钟，设置排序，品牌图标上传裁剪，看板分类，无限附件上传，字典置顶拖排，弹窗误关修复'] },
  { version: '2.0.1', changes: ['大批功能迭代'] },
  { version: '1.1.1', changes: ['首页最近更新不再显示已删除项目，清理旧阶段字典值，项目概览底部新增 Markdown 备忘，编号规则改为 年份-001'] },
  { version: '1.0.3', changes: ['修复 4 个 bug 与 2 项优化（台账导航切换不加载、收费可删除、往来记录可删除、未来日程可取消；编制 / 审核显示不同造价字段等）'] },
  { version: '1.0.2', changes: ['进度节点实际完成日期可编辑，项目是否主办，资料改自定义，往来记录支持粘贴多截图，扫描件更名上传并放开任意文件，字典全类别自定义，导入模板简化为单表'] },
];

const routes = async (app) => {
  app.get('/api/health', async () => {
    const chk = filesLib.checkRoot();
    return {
      ok: true,
      version,
      attach: { ok: chk.ok, root: chk.root, reason: chk.reason || null },
    };
  });

  // 更新历史（点击版本号查看）
  app.get('/api/changelog', async () => ({ version, changelog: CHANGELOG }));
};

module.exports = { routes };
