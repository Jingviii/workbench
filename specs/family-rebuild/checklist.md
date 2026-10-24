# 家庭模块重构 · 验收清单

- [x] v35 迁移：14 张新表（properties/rooms/room_paints/vehicles/equipment/providers/service_records/warranties/maintenance_schedules/home_attachments/supplies/health_conditions/health_allergies/health_observations）在 `schema.sql` 中存在，`LATEST_VERSION = 35`
- [x] 迁移幂等：重复执行 `migrate` 不报错，`meta.home_rebuild_v35` 标记防重复
- [x] 旧数据映射：房屋/车辆/设备/食品用品分类正确，设备回填 `property_id`，记录类别映射，提醒转保养计划，票据转 `home_attachments`，旧 `source_type='asset'` 日程改挂 `maintenance`
- [x] 旧服务商迁移按名称去重，`type → specialty`，电话/地址/备注不丢
- [x] 迁移前自动备份（沿用既有 `VACUUM INTO` 机制）
- [x] `/api/home/*` 覆盖总览、房屋、房间、车辆、设备、服务商、记录、保修、保养、附件、用品、支出、文档搜索
- [x] 金额统一 `*_cents`，日期统一 `YYYY-MM-DD`，非法输入返回 400
- [x] 删除资产级联清理记录/保修/保养/票据/日程；删除房屋与房间后设备解绑
- [x] 保养 `complete` 写服务记录、顺延下次日期/里程，并重建日程事项
- [x] 通知中心不再引用 `assets`/`asset_reminders`/`asset_expiry`，改查 `maintenance_schedules` 与 `supplies`
- [x] 全局搜索覆盖房屋/车辆/设备/用品/服务商/票据，链接指向新路由
- [x] 前端路由只保留新地址，导航「家居」指向 `#/family/properties`，全站无旧家庭地址残留
- [x] 家居两级页签（房屋/车辆/设备 + 记录/保修/保养/支出/用品/服务商）与详情内部子页签（概览/房间/记录/保修/保养/票据）已实现
- [x] 健康模块新增慢病/过敏/观察三类记录与主诊服务商，三类 POST 的 `NOT NULL` 默认值已兜住
- [x] 全量测试通过：251 个用例 0 失败
- [x] 弹窗规范测试通过（删除确认标题与红色「删除」按钮计数一致）
