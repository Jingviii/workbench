# 家庭模块按 home-center 重构 · 规格说明

## 1. 目标

把工作台现有「家庭」模块按原项目 `home-center-main` 的信息架构重做：房屋 / 车辆 / 设备三类资产各自独立管理，健康档案独立，保养、保修、记录、支出、票据、服务商作为跨资产的管理视图。旧的「资产 + 分类字段」模型整体替换，旧数据自动迁移，不丢数据。

旧家庭模块的页面与接口可以删除；旧数据表本轮暂不物理删除，只停止写入，留作回滚。

## 2. 最终信息架构

### 2.1 左侧导航（家庭分组）

- 仪表盘 `#/family`
- 家居 `#/family/properties`
- 健康 `#/health`

家居页内两级页签：

- 第一行（资产类型）：房屋 / 车辆 / 设备
- 第二行（管理视图）：记录 / 保修 / 保养 / 支出 / 用品 / 服务商

「用品」＝原「保质期」改名后保留，作为独立入口。

### 2.2 路由

| 路由 | 页面 |
| --- | --- |
| `#/family` | 家庭仪表盘 |
| `#/family/properties` | 房屋列表 |
| `#/family/properties/:id` | 房屋详情（概览 / 房间 / 设备 / 记录 / 保修 / 保养 / 票据） |
| `#/family/vehicles` | 车辆列表 |
| `#/family/vehicles/:id` | 车辆详情（概览 / 记录 / 保修 / 保养 / 票据） |
| `#/family/equipment` | 设备列表 |
| `#/family/equipment/:id` | 设备详情（概览 / 记录 / 保修 / 保养 / 票据） |
| `#/family/records` | 全部服务记录（可按资产类型 / 年份筛选） |
| `#/family/warranties` | 全部保修 |
| `#/family/maintenance` | 全部保养计划（按日期 / 按里程） |
| `#/family/spend` | 家庭支出统计 |
| `#/family/supplies` | 用品 / 保质期 |
| `#/family/providers` | 服务商目录 |
| `#/health` | 健康首页（沿用，补条件 / 过敏 / 观察 / 服务商） |

不做旧地址兼容：旧的家庭内页地址（如 `#/family/house`）不再识别，统一从导航进入新页面。这里说的「跳转」只是浏览器地址栏旧收藏能不能自动跳到新页面，不涉及离开工作台。

## 3. 数据模型（schema v35）

新增表（同时写入 `server/db/schema.sql` 与 `server/db/index.js` 的 `MIGRATIONS[35]`）：

- `properties`：id, name, type(HOUSE), address, purchase_date, purchase_price_cents, year_built, area_sqm, notes, image_filename, archived, created_at, updated_at
- `rooms`：id, property_id→properties(CASCADE), name, level, area, dimensions, flooring_type, flooring_product, flooring_installed, notes, created_at, updated_at
- `room_paints`：id, room_id→rooms(CASCADE), surface, brand, color_name, color_code, finish, sort_order
- `vehicles`：id, name, make, model, year, vin, color, purchase_date, purchase_price_cents, current_mileage, meter_unit('KM'), notes, image_filename, archived, created_at, updated_at
- `equipment`：id, name, category('APPLIANCE'), manufacturer, model_number, serial_number, location, purchase_date, purchase_price_cents, install_date, property_id, room_id, notes, image_filename, archived, created_at, updated_at
- `providers`：id, name, specialty, practice, phone, email, address, notes, created_at, updated_at
- `service_records`：id, asset_type('PROPERTY'|'VEHICLE'|'EQUIPMENT'|'PERSON'), asset_id, date, title, description, vendor, provider_id, cost_cents, category, mileage_at_service, room_id, created_at, updated_at
- `warranties`：id, asset_type, asset_id, product_name, purchase_date, expiration_date, vendor, vendor_phone, vendor_email, notes, created_at, updated_at
- `maintenance_schedules`：id, asset_type, asset_id, title, description, interval_days, interval_miles, last_completed_date, last_completed_mileage, next_due_date, next_due_mileage, reminder_days_before(14), reminder_miles_before(500), is_active(1), snoozed_until, room_id, created_at, updated_at
- `home_attachments`：id, record_type('DOCUMENT'), asset_type, asset_id, service_record_id, warranty_id, maintenance_schedule_id, room_id, file_name, stored_path, file_size, file_type, category, doc_text, uploaded_at
- `supplies`：id, name, category('食品'), quantity, expire_date NOT NULL, location, notes, created_at, updated_at

健康扩展：

- `health_people` 加列 `provider_id`
- `health_conditions`：id, person_id(CASCADE), name, status('ACTIVE'), diagnosed_date, resolved_date, provider_id, notes, created_at, updated_at
- `health_allergies`：id, person_id(CASCADE), substance, reaction, severity('MODERATE'), notes, created_at, updated_at
- `health_observations`：id, person_id(CASCADE), date, time, type, severity, duration_minutes, tags, notes, created_at, updated_at

索引：`service_records(asset_type, asset_id)`、`warranties(asset_type, asset_id)`、`maintenance_schedules(asset_type, asset_id)`、`home_attachments(asset_type, asset_id)`、`rooms(property_id)`。

注意：`attachments` 已被项目扫描件占用，家庭附件必须用 `home_attachments`。

## 4. 旧数据迁移（meta 标记 `home_rebuild_v35`，只执行一次）

- `assets` 拆分：
  - `房屋` → `properties`
  - `车辆` → `vehicles`
  - `设备` / `其他` 且 `expire_date` 为空 → `equipment`（brand→manufacturer, model_no→model_number, serial_no→serial_number, property_id 按映射转换）
  - `食品` / `药品` / `日用品` 或 `expire_date` 非空 → `supplies`
  - 记录 `oldAssetId → (asset_type, newId)` 映射
- `asset_records` → `service_records`（type 映射：保养=ROUTINE、维修=REPAIR、年检=INSPECTION、其他=OTHER）
- `asset_reminders` → `maintenance_schedules`（date→next_due_date/interval_days；mileage→next_due_mileage/interval_miles）
- `asset_files` → `home_attachments`（record_type=DOCUMENT）
- `asset_providers` → `providers`（type 拼进 specialty，避免丢信息）
- 旧 `todos` 中 `source_type='asset'` 的 `source_id` 改为新 `maintenance_schedules.id`
- 迁移前由现有机制自动备份；旧表不删，仅停止读写

## 5. 后端接口

重写 `server/routes/assets.js` 为 `/api/home/*`：

- `GET /api/home/overview`：资产计数、待办保养、按里程临期、保修临期、用品临期、最近记录、今年支出
- `GET/POST/PUT/DELETE /api/home/properties`、`/api/home/properties/:id`（含 rooms、paints 的嵌套读写）
- `GET/POST/PUT/DELETE /api/home/vehicles`
- `GET/POST/PUT/DELETE /api/home/equipment`
- `GET/POST/PUT/DELETE /api/home/providers`
- `GET/POST/PUT/DELETE /api/home/records`（`?asset_type=&asset_id=&year=&q=`）
- `GET/POST/PUT/DELETE /api/home/warranties`
- `GET/POST/PUT/DELETE /api/home/maintenance`；`POST /api/home/maintenance/:id/complete` 自动写一条 `service_records` 并顺延下次日期 / 里程
- `GET/POST/DELETE /api/home/attachments`（multipart 或 raw 流；`GET /:id/raw` 预览下载）；`GET /api/home/documents/search?q=` 按文件名与 `doc_text` 搜索
- `GET/POST/PUT/DELETE /api/home/supplies`
- `GET /api/home/spend?year=`：购置 / 保养维修 / 医疗 / 保险四类合并

保养与日程联动：`server/lib/family.js` 新增 `syncScheduleTodo` / `advanceSchedule`，`todos.source_type='maintenance'`。`notifications.js`、`search.js` 改查新表。

## 6. 前端

- 重写 `public/js/views/family.js`：仪表盘 + 12 个页签 + 三类详情页；所有弹窗沿用 `components/modal.js`，日期沿用 `components/datepicker.js`。
- `public/js/router.js` 支持 `#/family/(properties|vehicles|equipment)/:id` 与旧链接重定向。
- `public/index.html` 导航「家居」指向 `#/family/properties`。
- 详情页提供「打印报告」按钮：`window.print()` + 打印 CSS 隐藏导航与操作栏。
- 健康视图 `public/js/views/health.js` 增加条件 / 过敏 / 观察 / 服务商页签；`server/routes/healthRecords.js` 增加对应接口。

## 7. 不在本轮范围

- OCR、AI 助手、独立登录、邮件通知、备份上传
- 原项目的房间照片 / 资产图片上传（保留字段 `image_filename`，不做界面）
- 旧表物理删除

## 8. 验收标准

1. `npm test` 全绿（重写 `tests/family.test.js`，覆盖迁移、CRUD、保养顺延、附件、用品、支出）。
2. 旧库升级到 v35 后，原房屋 / 车辆 / 设备 / 保质期 / 记录 / 票据 / 服务商数据都能在新页面看到。
3. 新建房屋可加房间与墙漆；设备可归属房屋 / 房间；车辆可记里程并按里程保养。
4. 保养「记一次」后自动生成服务记录，并顺延下次日期 / 里程；对应日程事项同步。
5. 仪表盘、通知中心、全局搜索、支出统计均只读新表，不报错。
6. 详情页可打印。

## 9. 风险

- 迁移映射如遇异常分类，归入 `equipment` 的 `OTHER` 或 `supplies`，不丢行。
- 不做旧地址兼容，旧收藏夹页面会落到默认页，需要从导航重新进入。
