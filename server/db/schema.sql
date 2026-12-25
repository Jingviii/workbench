-- 造价个人工作台 数据库结构（schema_version = 1）
-- 约定：金额一律存「分」(INTEGER *_cents)；日期存 TEXT 'YYYY-MM-DD'（本地时间）；删除走软删除

PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  ip           TEXT PRIMARY KEY,
  fail_count   INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  updated_at   TEXT NOT NULL
);

-- 统一字典：project_type|project_status|major_type|stage_tpl|doc_tpl|region|unit
CREATE TABLE IF NOT EXISTS dict_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  category   TEXT NOT NULL,
  value      TEXT NOT NULL,
  parent     TEXT,
  weight     REAL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dict_cat ON dict_items(category, sort_order);

CREATE TABLE IF NOT EXISTS projects (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  code             TEXT,
  name             TEXT NOT NULL,
  project_type     TEXT,
  report_no        TEXT,
  region           TEXT,
  client_unit      TEXT,
  build_unit       TEXT,
  construct_unit   TEXT,
  entrust_date     TEXT,
  deadline_days    INTEGER,
  deadline_date    TEXT,
  submit_cents     INTEGER,
  audit_cents      INTEGER,
  area_m2          REAL,
  status           TEXT NOT NULL DEFAULT '进行中',
  is_lead          INTEGER NOT NULL DEFAULT 0,
  is_bad_debt      INTEGER NOT NULL DEFAULT 0,
  bad_debt_at      TEXT,
  source_category  TEXT,
  source           TEXT,
  current_stage_id INTEGER,
  notes            TEXT,
  import_batch     TEXT,
  remark           TEXT,
  deleted_at       TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_prj_status   ON projects(status, deleted_at);
CREATE INDEX IF NOT EXISTS idx_prj_deadline ON projects(deadline_date);
CREATE INDEX IF NOT EXISTS idx_prj_type     ON projects(project_type);
CREATE INDEX IF NOT EXISTS idx_prj_region   ON projects(region);
CREATE INDEX IF NOT EXISTS idx_prj_baddebt  ON projects(is_bad_debt);
CREATE INDEX IF NOT EXISTS idx_prj_batch    ON projects(import_batch);

CREATE TABLE IF NOT EXISTS stages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  seq         INTEGER NOT NULL,
  plan_date   TEXT,
  actual_date TEXT,
  status      TEXT NOT NULL DEFAULT '未开始',
  is_key      INTEGER NOT NULL DEFAULT 1,
  remark      TEXT
);
CREATE INDEX IF NOT EXISTS idx_stg_project ON stages(project_id, seq);

CREATE TABLE IF NOT EXISTS doc_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  is_required   INTEGER NOT NULL DEFAULT 1,
  received      INTEGER NOT NULL DEFAULT 0,
  received_date TEXT,
  from_whom     TEXT,
  remark        TEXT,
  sort_order    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_doc_project ON doc_items(project_id, sort_order);

CREATE TABLE IF NOT EXISTS correspondences (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  occur_at    TEXT NOT NULL,
  direction   TEXT,
  channel     TEXT,
  counterpart TEXT,
  summary     TEXT NOT NULL,
  need_reply  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_cor_project ON correspondences(project_id, occur_at DESC);

-- 往来记录的多张截图
CREATE TABLE IF NOT EXISTS correspondence_images (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  correspondence_id INTEGER NOT NULL REFERENCES correspondences(id) ON DELETE CASCADE,
  file_name         TEXT NOT NULL,
  stored_path       TEXT NOT NULL,
  file_size         INTEGER NOT NULL,
  uploaded_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_corimg ON correspondence_images(correspondence_id);

CREATE TABLE IF NOT EXISTS contacts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  unit       TEXT,
  role       TEXT,
  phone      TEXT,
  wechat     TEXT,
  email      TEXT
);
CREATE INDEX IF NOT EXISTS idx_con_project ON contacts(project_id);

-- 其他专业经办（Q6 子表）
CREATE TABLE IF NOT EXISTS other_handlers (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  major_type   TEXT,
  handler_name TEXT NOT NULL,
  amount_cents INTEGER,
  before_cents INTEGER,
  after_cents  INTEGER,
  remark       TEXT,
  sort_order   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_oh_project ON other_handlers(project_id, sort_order);

-- 应收费用（无发票表）
CREATE TABLE IF NOT EXISTS fees (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  fee_name    TEXT NOT NULL,
  calc_mode   TEXT NOT NULL,
  base_cents  INTEGER,
  rate        REAL,
  fee_cents   INTEGER NOT NULL DEFAULT 0,
  due_date    TEXT,
  remark      TEXT
);
CREATE INDEX IF NOT EXISTS idx_fee_project ON fees(project_id);

CREATE TABLE IF NOT EXISTS payments (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  fee_id       INTEGER NOT NULL REFERENCES fees(id) ON DELETE CASCADE,
  pay_date     TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  method       TEXT,
  remark       TEXT
);
CREATE INDEX IF NOT EXISTS idx_pay_fee ON payments(fee_id, pay_date DESC);

-- 扫描件（stored_path 为相对路径）
CREATE TABLE IF NOT EXISTS attachments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  file_name   TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  file_size   INTEGER NOT NULL,
  file_type   TEXT NOT NULL,
  category    TEXT,
  uploaded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_att_project ON attachments(project_id, uploaded_at DESC);

CREATE TABLE IF NOT EXISTS todos (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  plan_date   TEXT NOT NULL,
  time        TEXT NOT NULL DEFAULT '全天',   -- '全天'/'上午'/'下午'/'晚上' 或 'HH:mm'
  end_time    TEXT,                            -- 'HH:mm' 结束时间，仅「指定时间」时有值（面板仍按 time 显示/排序）
  type        TEXT NOT NULL DEFAULT 'work',   -- work/life 或自定义类型 key
  place       TEXT,                            -- 地点
  source_type TEXT NOT NULL,
  source_id   INTEGER,
  project_id  INTEGER,
  due_date    TEXT,
  done        INTEGER NOT NULL DEFAULT 0,
  done_at     TEXT,
  demo_batch  TEXT,                            -- '__demo__' = 示例数据，清空示例时一并删除
  sort_order  INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_todo_stage ON todos(source_type, source_id)
  WHERE source_type = 'stage';
CREATE INDEX IF NOT EXISTS idx_todo_plan ON todos(plan_date, done);

CREATE TABLE IF NOT EXISTS notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  content    TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- 工作日志：按日期一篇（同一天再次保存为更新）
CREATE TABLE IF NOT EXISTS work_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  log_date   TEXT NOT NULL UNIQUE,
  content    TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_work_logs_date ON work_logs(log_date DESC);

CREATE TABLE IF NOT EXISTS activity_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER,
  action     TEXT NOT NULL,
  detail     TEXT,
  merge_key  TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_act_time ON activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_act_proj_time ON activity_logs(project_id, created_at DESC);

-- 导入批次（v1.5）
CREATE TABLE IF NOT EXISTS import_batches (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_no    TEXT NOT NULL UNIQUE,
  file_name   TEXT,
  imported    INTEGER NOT NULL DEFAULT 0,
  skipped     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  revoked_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_prj_import_batch ON projects(import_batch);

-- 附件迁移状态（断点续传）
CREATE TABLE IF NOT EXISTS migration_state (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  from_root   TEXT NOT NULL,
  to_root     TEXT NOT NULL,
  total_files INTEGER NOT NULL,
  done_files  INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL,
  started_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- 超级日历·生活事件（生日/纪念日/考试倒数等，与工程数据完全独立）
CREATE TABLE IF NOT EXISTS life_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  event_date  TEXT NOT NULL,           -- 'YYYY-MM-DD' 首次/原始日期
  category    TEXT NOT NULL DEFAULT '其他',  -- 生日/纪念日/考试/其他
  repeat_mode TEXT NOT NULL DEFAULT 'none',   -- none=不重复 / yearly=公历每年 / yearly_lunar=农历每年
  lunar_month INTEGER,                    -- 农历月（yearly_lunar 使用）
  lunar_day   INTEGER,                    -- 农历日（yearly_lunar 使用）
  note        TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  deleted_at  TEXT,
  demo_batch  TEXT,                      -- '__demo__' = 示例数据，清空示例时一并删除
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_life_cat ON life_events(category, deleted_at);
CREATE INDEX IF NOT EXISTS idx_life_date ON life_events(event_date);

-- 超级日历·事件分类（可自定义，仅生活模块）
CREATE TABLE IF NOT EXISTS life_categories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE,
  color       TEXT NOT NULL DEFAULT 'gray',   -- red/orange/green/purple/blue/gray
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_life_cat_name ON life_categories(name);

-- 健身计划（生活模块，项目 + 排程 repeat_type + 每日打卡）
CREATE TABLE IF NOT EXISTS fitness_plans (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  detail      TEXT,
  color       TEXT NOT NULL DEFAULT 'green',
  repeat_type TEXT NOT NULL DEFAULT 'daily',   -- daily/weekly/interval/once
  weekdays    TEXT,                       -- weekly：每周几，0~6 逗号分隔
  interval_days INTEGER NOT NULL DEFAULT 1,     -- interval：间隔天数
  start_date  TEXT,                       -- 起始日（weekly/interval/once 的基准或单次日期）
  archived    INTEGER NOT NULL DEFAULT 0,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  demo_batch  TEXT,                      -- '__demo__' = 示例数据
  deleted_at  TEXT,                      -- 软删除进回收站
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fitness_plan ON fitness_plans(archived, sort_order);

CREATE TABLE IF NOT EXISTS fitness_checkins (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id      INTEGER NOT NULL REFERENCES fitness_plans(id) ON DELETE CASCADE,
  checkin_date TEXT NOT NULL,           -- 'YYYY-MM-DD'
  note         TEXT,
  demo_batch   TEXT,
  created_at   TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fitness_ck ON fitness_checkins(plan_id, checkin_date);

-- 休闲娱乐·出游计划（预排旅游时间 / 周末出游，支持日期区间）
CREATE TABLE IF NOT EXISTS leisure_trips (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL,
  plan_date  TEXT,                      -- 起始日期 'YYYY-MM-DD'，可空
  end_date   TEXT,                      -- 结束日期（区间用），可空
  companions TEXT,                      -- 同行人
  transport  TEXT,                      -- 交通工具
  plan_txt   TEXT,                      -- 计划安排（行程）
  note       TEXT,
  status     TEXT NOT NULL DEFAULT 'pending',   -- pending / done / canceled
  sort_order INTEGER NOT NULL DEFAULT 0,
  demo_batch TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trip_date ON leisure_trips(status, plan_date);

-- 休闲娱乐·奖励计划（进度类型可自定义 + 单位可自定义 + 目标值 + 当前进度）
CREATE TABLE IF NOT EXISTS leisure_rewards (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  condition_txt TEXT NOT NULL,          -- 条件文字，如"赚钱给新游戏" / "坚持运动打卡"
  reward        TEXT NOT NULL,          -- 奖励内容（某游戏/物品等）
  target_type   TEXT NOT NULL DEFAULT 'days',  -- money/days/count 或自定义类型名
  unit          TEXT,                   -- 自定义单位（如"元/天/次"；空则按类型推导）
  target_value  REAL NOT NULL DEFAULT 1,       -- 目标值
  progress      REAL NOT NULL DEFAULT 0,       -- 当前进度
  note          TEXT,
  status        TEXT NOT NULL DEFAULT 'pending',  -- pending / done
  completed_at  TEXT,                             -- 达标完成时间（done 时写入）
  sort_order    INTEGER NOT NULL DEFAULT 0,
  demo_batch    TEXT,
  deleted_at    TEXT,
  created_at    TEXT NOT NULL
);

-- 身体数据记录（全项，BMI 自动测算）
CREATE TABLE IF NOT EXISTS body_records (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  record_date  TEXT NOT NULL UNIQUE,    -- 'YYYY-MM-DD'
  height_cm    REAL,
  weight_kg    REAL,
  body_fat     REAL,                    -- 体脂率 %
  muscle_kg    REAL,                    -- 肌肉量
  muscle_rate  REAL,                    -- 肌肉率 %
  water        REAL,                    -- 身体水分
  protein_rate REAL,                    -- 蛋白质率 %
  bone_rate    REAL,                    -- 骨盐率 %
  skeletal_muscle_kg REAL,              -- 骨骼肌量
  visceral_fat REAL,                    -- 内脏脂肪等级
  bmr          REAL,                    -- 基础代谢率
  waist_hip    REAL,                    -- 推测腰臀比
  body_age     REAL,                    -- 身体年龄
  lean_weight  REAL,                    -- 去脂体重
  note         TEXT,
  demo_batch   TEXT,
  deleted_at   TEXT,
  created_at   TEXT NOT NULL
);

-- 首页自定义数据卡片（按项目字段自动统计个数）
CREATE TABLE IF NOT EXISTS custom_cards (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,             -- 卡片名称
  field      TEXT NOT NULL,             -- 项目字段：project_type / status / source / region
  value      TEXT NOT NULL,             -- 匹配值
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cc ON custom_cards(field, value);

-- 工具·个人知识库笔记（Markdown）
CREATE TABLE IF NOT EXISTS kb_notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL DEFAULT '',
  content    TEXT NOT NULL DEFAULT '',
  category   TEXT,
  tags       TEXT,
  pinned     INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_kb_notes_cat ON kb_notes(category, deleted_at);
CREATE INDEX IF NOT EXISTS idx_kb_notes_time ON kb_notes(updated_at DESC);

-- 工具·密码管理器（同名多账号：accounts 为 JSON 数组 [{account,password}]）
CREATE TABLE IF NOT EXISTS passwords (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  category   TEXT,
  url        TEXT,
  remark     TEXT,
  accounts   TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_pwd_name ON passwords(name, deleted_at);

-- 工具·书签文件夹
CREATE TABLE IF NOT EXISTS link_folders (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- 工具·书签
CREATE TABLE IF NOT EXISTS links (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  folder_id  INTEGER REFERENCES link_folders(id) ON DELETE SET NULL,
  name       TEXT NOT NULL,
  url        TEXT NOT NULL,
  icon       TEXT,
  pinned     INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_links_folder ON links(folder_id, deleted_at);

-- 番茄钟·设置与统计（单例，id=1）
CREATE TABLE IF NOT EXISTS pomodoro_state (
  id                   INTEGER PRIMARY KEY CHECK (id = 1),
  settings             TEXT NOT NULL DEFAULT '{"focus":25,"short":5,"long":15}',
  daily_goal           INTEGER NOT NULL DEFAULT 8,
  total_focus          INTEGER NOT NULL DEFAULT 0,
  total_focus_minutes  INTEGER NOT NULL DEFAULT 0,
  complete_rounds      INTEGER NOT NULL DEFAULT 0,
  today_count          INTEGER NOT NULL DEFAULT 0,
  today_date           TEXT NOT NULL DEFAULT (date('now')),
  updated_at           TEXT NOT NULL
);

-- 番茄钟·任务
CREATE TABLE IF NOT EXISTS pomodoro_tasks (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT NOT NULL,
  estimate     INTEGER NOT NULL DEFAULT 1,
  done         INTEGER NOT NULL DEFAULT 0,
  priority     TEXT NOT NULL DEFAULT 'medium',
  tags         TEXT NOT NULL DEFAULT '[]',
  note         TEXT NOT NULL DEFAULT '',
  active       INTEGER NOT NULL DEFAULT 0,
  completed    INTEGER NOT NULL DEFAULT 0,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

-- 番茄钟·历史记录（统计用）
CREATE TABLE IF NOT EXISTS pomodoro_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  mode        TEXT NOT NULL,
  minutes     INTEGER NOT NULL DEFAULT 0,
  task_id     INTEGER,
  task_title  TEXT,
  ended_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pomo_hist_date ON pomodoro_history(ended_at);

-- ========== 家庭模块·家居资产 ==========
-- 资产：房屋 / 车辆 / 设备 / 其他（食品/药品/日用品属于带保质期的其他资产）
-- 分类专属字段：房屋用 address/area_sqm/year_built，车辆用 mileage_km，
-- 设备用 brand/model_no/serial_no/property_id；保质期用 expire_date/quantity（任意资产可设）
CREATE TABLE IF NOT EXISTS assets (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT NOT NULL,
  category       TEXT NOT NULL DEFAULT '设备',   -- 房屋/车辆/设备/其他/食品/药品/日用品
  location       TEXT,
  buy_date       TEXT,
  price_cents    INTEGER,
  warranty_until TEXT,                          -- 保修截止日
  mileage_km     INTEGER,                       -- 车辆当前里程（其他类型留空）
  address        TEXT,                          -- 房屋地址
  area_sqm       REAL,                          -- 房屋面积（㎡）
  year_built     INTEGER,                       -- 房屋建成年份
  brand          TEXT,                          -- 设备品牌
  model_no       TEXT,                          -- 设备型号
  serial_no      TEXT,                          -- 设备序列号
  property_id    INTEGER,                       -- 设备所属房屋（assets.id，逻辑关联）
  expire_date    TEXT,                          -- 保质期到期日
  quantity       TEXT,                          -- 保质期数量 / 规格
  note           TEXT,
  archived       INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_cat ON assets(archived, category);

-- 保养 / 维修 / 年检记录
CREATE TABLE IF NOT EXISTS asset_records (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id    INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,
  type        TEXT NOT NULL DEFAULT '保养',       -- 保养/维修/年检/其他
  cost_cents  INTEGER,
  vendor      TEXT,
  mileage_km  INTEGER,                           -- 本次里程（车辆）
  note        TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asset_rec ON asset_records(asset_id, date DESC);

-- 保养提醒：按日期或按里程
CREATE TABLE IF NOT EXISTS asset_reminders (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id      INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  mode          TEXT NOT NULL DEFAULT 'date',    -- date=按日期 / mileage=按里程
  next_date     TEXT,                            -- date 模式的下次日期
  interval_days INTEGER,                         -- date 模式的间隔天数
  next_mileage  INTEGER,                         -- mileage 模式的下次里程
  interval_km   INTEGER,                         -- mileage 模式的间隔公里数
  active        INTEGER NOT NULL DEFAULT 1,
  note          TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asset_rm ON asset_reminders(asset_id, active);

-- 资产票据 / 说明书（文件本体复用附件目录）
CREATE TABLE IF NOT EXISTS asset_files (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id    INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  file_name   TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  file_size   INTEGER NOT NULL,
  file_type   TEXT NOT NULL,
  category    TEXT,
  uploaded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asset_files ON asset_files(asset_id, uploaded_at DESC);

-- ========== 家庭模块·健康记录 ==========
-- 家庭成员
CREATE TABLE IF NOT EXISTS health_people (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'human', -- human=家人 / pet=宠物（宠物只用就诊、疫苗）
  relation   TEXT,                          -- 本人/父亲/母亲/配偶/子女/其他；宠物存种类（猫/狗/鸟/其他）
  birthday   TEXT,
  birthday_type TEXT NOT NULL DEFAULT 'solar', -- solar=公历 / lunar=农历（birthday 的月日按农历解释）
  sex        TEXT,                          -- 男/女
  blood_type TEXT,
  allergies  TEXT,
  chronic    TEXT,
  provider_id INTEGER,
  note       TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 就诊记录（next_date = 复诊日期，可生成日程提醒）
CREATE TABLE IF NOT EXISTS health_visits (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id   INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,
  hospital    TEXT,
  department  TEXT,
  doctor      TEXT,
  diagnosis   TEXT,
  cost_cents  INTEGER,
  next_date   TEXT,
  note        TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hv_person ON health_visits(person_id, date DESC);

-- 用药记录
CREATE TABLE IF NOT EXISTS health_meds (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id  INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  dose       TEXT,
  frequency  TEXT,
  start_date TEXT,
  end_date   TEXT,
  active     INTEGER NOT NULL DEFAULT 1,
  note       TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hm_person ON health_meds(person_id, active);

-- 疫苗记录（next_date = 下次接种日期，可生成日程提醒）
CREATE TABLE IF NOT EXISTS health_vaccines (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id  INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  date       TEXT,
  dose_no    TEXT,
  next_date  TEXT,
  note       TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hvac_person ON health_vaccines(person_id, date DESC);

-- 保险
CREATE TABLE IF NOT EXISTS health_insurance (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id    INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
  type         TEXT,
  provider     TEXT,
  policy_no    TEXT,
  start_date   TEXT,
  end_date     TEXT,
  amount_cents INTEGER,
  note         TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hins_person ON health_insurance(person_id);

-- 保质期跟踪（食品/药品/日用品）
CREATE TABLE IF NOT EXISTS asset_expiry (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT '食品',
  quantity    TEXT,
  expire_date TEXT NOT NULL,
  location    TEXT,
  note        TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expiry_date ON asset_expiry(expire_date);

-- 服务商（维修 / 保养 / 物业 / 医院等）
CREATE TABLE IF NOT EXISTS asset_providers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  type       TEXT NOT NULL DEFAULT '维修',
  phone      TEXT,
  address    TEXT,
  note       TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 长期保险的定期缴费提醒（如年缴重疾险），到期生成日程事项
CREATE TABLE IF NOT EXISTS insurance_premiums (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id    INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
  insurance_id INTEGER,
  name         TEXT NOT NULL,
  amount_cents INTEGER,
  interval_days INTEGER NOT NULL DEFAULT 365,
  next_date    TEXT NOT NULL,
  active       INTEGER NOT NULL DEFAULT 1,
  note         TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ip_person ON insurance_premiums(person_id);
CREATE INDEX IF NOT EXISTS idx_ip_next ON insurance_premiums(active, next_date);

-- 保险缴费流水（用于支出统计）
CREATE TABLE IF NOT EXISTS insurance_payments (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  premium_id   INTEGER NOT NULL REFERENCES insurance_premiums(id) ON DELETE CASCADE,
  person_id    INTEGER NOT NULL,
  pay_date     TEXT NOT NULL,
  amount_cents INTEGER,
  note         TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ipay_premium ON insurance_payments(premium_id);
CREATE INDEX IF NOT EXISTS idx_ipay_date ON insurance_payments(pay_date);

-- 家庭提醒生成的日程事项：source_type = maintenance / vaccine / visit / insurance_premium
CREATE INDEX IF NOT EXISTS idx_todo_family ON todos(source_type, source_id);

-- ========== 家庭模块·v35 重构 ==========
-- 房屋 / 车辆 / 设备拆成独立表，养保、保修、记录、票据、服务商按资产类型+资产 id 关联

CREATE TABLE IF NOT EXISTS properties (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  name                TEXT NOT NULL,
  type                TEXT NOT NULL DEFAULT 'HOUSE',  -- HOUSE/CONDO/TOWNHOUSE/LOT/OTHER
  address             TEXT,
  purchase_date       TEXT,
  purchase_price_cents INTEGER,
  year_built          INTEGER,
  area_sqm            REAL,
  notes               TEXT,
  image_filename      TEXT,
  archived            INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  ownership           TEXT NOT NULL DEFAULT 'OWN', -- OWN 自有 / RENT 租赁
  rent_cents          INTEGER,                     -- 月租（分）
  deposit_cents       INTEGER,                     -- 押金（分）
  lease_start         TEXT,
  lease_end           TEXT,
  landlord            TEXT,
  landlord_phone      TEXT,
  loan_bank           TEXT,                         -- 贷款银行/机构
  loan_total_cents    INTEGER,                      -- 贷款总额（分）
  loan_balance_cents  INTEGER,                      -- 贷款余额（分）
  mortgage_monthly_cents INTEGER,                   -- 月供（分）
  loan_rate           REAL,                         -- 年利率（%）
  loan_end_date       TEXT                          -- 还款截止日期
);
CREATE INDEX IF NOT EXISTS idx_properties_archived ON properties(archived);

-- 房间：墙面、地板、房间内设备与记录
CREATE TABLE IF NOT EXISTS rooms (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id       INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  level             TEXT,
  area              REAL,
  dimensions        TEXT,
  flooring_type     TEXT,
  flooring_product  TEXT,
  flooring_installed TEXT,
  notes             TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rooms_property ON rooms(property_id);

-- 房间墙面漆
CREATE TABLE IF NOT EXISTS room_paints (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id     INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  surface     TEXT NOT NULL,
  brand       TEXT,
  color_name  TEXT,
  color_code  TEXT,
  finish      TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_room_paints ON room_paints(room_id, sort_order);

CREATE TABLE IF NOT EXISTS vehicles (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  name                TEXT NOT NULL,
  make                TEXT,
  model               TEXT,
  year                INTEGER,
  plate               TEXT,
  vin                 TEXT,
  color               TEXT,
  purchase_date       TEXT,
  purchase_price_cents INTEGER,
  current_mileage     INTEGER,
  meter_unit          TEXT NOT NULL DEFAULT 'KM',   -- KM / HOURS
  notes               TEXT,
  image_filename      TEXT,
  archived            INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vehicles_archived ON vehicles(archived);

CREATE TABLE IF NOT EXISTS equipment (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  name                TEXT NOT NULL,
  category            TEXT NOT NULL DEFAULT '家电', -- 走字典 equipment_category（可自定义）
  manufacturer        TEXT,
  model_number        TEXT,
  serial_number       TEXT,
  location            TEXT,
  purchase_date       TEXT,
  purchase_price_cents INTEGER,
  install_date        TEXT,
  property_id         INTEGER,
  room_id             INTEGER,
  notes               TEXT,
  image_filename      TEXT,
  archived            INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_equipment_archived ON equipment(archived);
CREATE INDEX IF NOT EXISTS idx_equipment_property ON equipment(property_id);
CREATE INDEX IF NOT EXISTS idx_equipment_room ON equipment(room_id);

-- 服务商目录：家居维修保养 + 健康（医生/医院）共用
CREATE TABLE IF NOT EXISTS providers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  specialty  TEXT,
  practice   TEXT,
  phone      TEXT,
  email      TEXT,
  address    TEXT,
  notes      TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 服务记录：保养 / 维修 / 就诊
CREATE TABLE IF NOT EXISTS service_records (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_type         TEXT NOT NULL,   -- PROPERTY/VEHICLE/EQUIPMENT/PERSON
  asset_id           INTEGER NOT NULL,
  date               TEXT NOT NULL,
  title              TEXT NOT NULL,
  description        TEXT,
  vendor             TEXT,
  provider_id        INTEGER,
  cost_cents         INTEGER,
  category           TEXT,            -- ROUTINE/REPAIR/UPGRADE/INSPECTION/PARTS/OTHER/OFFICE_VISIT/...
  mileage_at_service INTEGER,
  room_id            INTEGER,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_service_asset ON service_records(asset_type, asset_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_service_date ON service_records(date DESC);

CREATE TABLE IF NOT EXISTS warranties (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_type      TEXT NOT NULL,
  asset_id        INTEGER NOT NULL,
  product_name    TEXT NOT NULL,
  purchase_date   TEXT,
  expiration_date TEXT,
  vendor          TEXT,
  vendor_phone    TEXT,
  vendor_email    TEXT,
  notes           TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_warranties_asset ON warranties(asset_type, asset_id);
CREATE INDEX IF NOT EXISTS idx_warranties_exp ON warranties(expiration_date);

-- 保养计划：按日期 / 按里程
CREATE TABLE IF NOT EXISTS maintenance_schedules (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_type            TEXT NOT NULL,
  asset_id              INTEGER NOT NULL,
  title                 TEXT NOT NULL,
  description           TEXT,
  interval_days         INTEGER,
  interval_miles        INTEGER,
  last_completed_date   TEXT,
  last_completed_mileage INTEGER,
  next_due_date         TEXT,
  next_due_mileage      INTEGER,
  reminder_days_before  INTEGER NOT NULL DEFAULT 14,
  reminder_miles_before INTEGER NOT NULL DEFAULT 500,
  is_active             INTEGER NOT NULL DEFAULT 1,
  snoozed_until         TEXT,
  room_id               INTEGER,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_maint_asset ON maintenance_schedules(asset_type, asset_id);
CREATE INDEX IF NOT EXISTS idx_maint_due ON maintenance_schedules(is_active, next_due_date);

-- 家庭附件 / 票据 / 说明书（注意：attachments 是项目扫描件，不能复用）
CREATE TABLE IF NOT EXISTS home_attachments (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  record_type            TEXT NOT NULL DEFAULT 'DOCUMENT',
  asset_type             TEXT,
  asset_id               INTEGER,
  service_record_id      INTEGER,
  warranty_id            INTEGER,
  maintenance_schedule_id INTEGER,
  room_id                INTEGER,
  file_name              TEXT NOT NULL,
  stored_path            TEXT NOT NULL,
  file_size              INTEGER NOT NULL,
  file_type              TEXT NOT NULL,
  category               TEXT,
  doc_text               TEXT,
  uploaded_at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_home_att_asset ON home_attachments(asset_type, asset_id, uploaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_home_att_room ON home_attachments(room_id);

-- 用品 / 保质期（原「保质期」独立入口）
CREATE TABLE IF NOT EXISTS supplies (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT '食品',  -- 分类走字典 supply_category，可自定义
  quantity    TEXT,                        -- 数量（存数字，单位单独存 unit）
  unit        TEXT,                        -- 单位：瓶/盒/袋…可自定义
  expire_date TEXT,                        -- 可空：不设保质期
  location    TEXT,
  property_id INTEGER,                     -- 归属房屋，空表示只在全部用品里汇总
  notes       TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_supplies_expire ON supplies(expire_date);
CREATE INDEX IF NOT EXISTS idx_supplies_property ON supplies(property_id);

-- 健康：慢病 / 过敏 / 观察记录
CREATE TABLE IF NOT EXISTS health_conditions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id      INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'ACTIVE',  -- ACTIVE/MANAGED/RESOLVED
  diagnosed_date TEXT,
  resolved_date  TEXT,
  provider_id    INTEGER,
  notes          TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hcond_person ON health_conditions(person_id);

CREATE TABLE IF NOT EXISTS health_allergies (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id  INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
  substance  TEXT NOT NULL,
  reaction   TEXT,
  severity   TEXT NOT NULL DEFAULT 'MODERATE',  -- MILD/MODERATE/SEVERE
  notes      TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hallergy_person ON health_allergies(person_id);

CREATE TABLE IF NOT EXISTS health_observations (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id        INTEGER NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
  date             TEXT NOT NULL,
  time             TEXT,
  type             TEXT NOT NULL,
  severity         INTEGER,
  duration_minutes INTEGER,
  tags             TEXT,
  notes            TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hobs_person ON health_observations(person_id, date DESC);

-- ========== API 令牌（X-API-Key 认证） ==========
CREATE TABLE IF NOT EXISTS api_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL DEFAULT 'read',
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_api_tokens_hash ON api_tokens(token_hash);
