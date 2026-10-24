# 家庭模块重构 · 任务清单

## [x] T1 数据库 v35 与迁移

文件：`server/db/schema.sql`、`server/db/index.js`

- 在 schema.sql 追加第 3 节所有新表与索引。
- `LATEST_VERSION` 34 → 35；新增 `MIGRATIONS[35]`：建表 + 旧数据迁移（幂等，`meta` 标记 `home_rebuild_v35`）。
- 迁移映射严格按 spec 第 4 节；`property_id` 转换基于旧 assets 映射表。
- 校验：临时库（复制 `data/app.db` 或构造 v34 库）执行迁移后，各新表行数与原表对应、无悬空 `asset_id`。

## [x] T2 后端 `/api/home/*`

文件：`server/routes/assets.js`（重写）、`server/lib/family.js`、`server/lib/files.js`（复用）、`server/index.js`（无需改）

- 实现 spec 第 5 节全部接口；金额一律 `*_cents`，日期 `YYYY-MM-DD`，输入清洗沿用现有 `str/int/real/cleanDate`。
- `maintenance/:id/complete`：写 `service_records`，更新 `last_completed_*` 与 `next_due_*`，再同步 todo。
- 附件：目录 `home/<assetType>/<assetId>/<date>/`，删除时同步删文件；搜索支持文件名 + `doc_text`。
- 删除资产时级联删 `rooms`/`room_paints`/`service_records`/`warranties`/`maintenance_schedules`/`home_attachments` 与对应 todos。

## [x] T3 通知与搜索联动

文件：`server/routes/notifications.js`、`server/routes/search.js`

- 家庭提醒改为查 `maintenance_schedules`（`source_type='maintenance'`）与 `supplies`（替代资产保质期）。
- 搜索结果增加 `properties` / `vehicles` / `equipment` / `supplies` / `providers`，链接到新路由。
- 保证不再引用 `assets` / `asset_reminders` / `asset_expiry`。

## [x] T4 前端家庭视图

文件：`public/js/views/family.js`（重写）、`public/js/router.js`、`public/index.html`、`public/css/pages.css`

- 路由与导航：不做旧地址兼容，只保留 spec 第 2.2 节新路由；导航「家居」→ `#/family/properties`。
- 页面：仪表盘、房屋列表/详情（房间 + 墙漆）、车辆列表/详情、设备列表/详情、记录、保修、保养、支出、用品、服务商。
- 统一使用 `statCard`、`fam-*` 现有样式；新增样式只补到 `pages.css`。
- 详情页「打印报告」。

## [x] T5 健康模块扩展

文件：`public/js/views/health.js`、`server/routes/healthRecords.js`

- 人员详情加页签：条件、过敏、观察；主档可选主诊服务商（`provider_id`）。
- 新增 CRUD：`/api/health/conditions`、`/api/health/allergies`、`/api/health/observations`。
- 复用 `providers` 表，服务商页签同时展示家居与健康服务商。

## [x] T6 测试与回归

文件：`tests/family.test.js`（重写）、必要时补 `tests/frontend.test.mjs` 路由断言

- 覆盖：v35 迁移映射、房屋/房间/墙漆、车辆里程、设备归属、记录、保修、保养顺延与 todo、附件上传删除、用品、支出、新路由解析（纯函数）。
- 跑 `npm test`，全部通过。

## T7 版本与存档

- 询问用户确认后：`package.json` 5.5.0 → 5.6.0，`server/routes/health.js` 补更新历史。
- git 提交、创建并推送 `v5.6.0` 标签。

## T8 收尾

- 停掉原版 dev server（后台 job `job-d76ce020ac1c4fac931bef6406300073`）。
- 经用户确认后清理 `home-center-main/node_modules`、`prisma/dev.db`、`uploads`。
