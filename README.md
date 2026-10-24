# 造价个人工作台

给造价从业者本人用的**单机自托管**项目管理与收费台账，部署在自己的 NAS 上，局域网与远程都能访问。

## 功能一览

| 模块 | 能力 |
|---|---|
| 首页总览 | 今日要处理（超期红/临期黄/顺延）、快速备忘、4 张数字卡、最近更新、未来5天日程 |
| 今日计划 | 项目节点一键拉入、完成回写项目阶段、一键顺延（设为明天）、未来日程 |
| 项目台账 | 项目全信息 + 是否主办 + 六阶段进度（实际完成日期可改） + 看板拖拽 + 资料往来（可粘贴截图） + 收费到账 + 附件上传（任意格式） + 坏账 |
| 费用台账 | 费用汇总 / 坏账台账 / 收清台账三页签，按年份、费用名称、来源筛选 |
| 超级日历 | 月历视图（含农历日期）+ 事件列表 + 自定义分类 + 农历周期事件 |
| 知识库 | Markdown 笔记 + 分类 + 搜索 + 导入导出 |
| 密码管理 | 分组 + 多账号 + 搜索 |
| 书签管理 | 文件夹分组 + 导入导出 |
| 健身计划 | 打卡月历 + 当日清单 + 身体数据与趋势 |
| 休闲娱乐 | 出游计划 + 奖励计划 + 档案室 |
| 番茄钟 | 计时器 + 任务 + 统计 |
| 快捷工具 | 单位换算 / 金额大写 / 计算器 / 五金手册 / 造价计算 |
| 家庭仪表盘 | 待办保养、保修临期、用品临期、健康待办、最近服务记录一屏看全 |
| 家居资产 | 房屋 / 车辆 / 全部设备 / 全部用品 / 家政服务；保修、保养（按日期或按里程）、保质期跟踪、票据与服务记录 |
| 健康档案 | 成员与宠物共用一套档案：就诊、用药、疫苗、慢病、过敏、观察、保险；到期自动生成日程提醒；支持农历生日 |
| 家庭支出 | 购置 / 保养维修 / 医疗 / 保险四类，按年汇总与分类明细 |
| 数据与设置 | 一键备份/恢复、模块开关与左侧导航排序、字典自定义（新增即同步到各处下拉）、附件目录在线迁移、旧数据导入（单表 Excel 模板）、回收站 |

## 界面预览

### 首页总览

![首页总览](screenshots/home.png)

### 项目台账

![项目台账](screenshots/projects.png)

## 技术栈

- Node.js 22 + Fastify 5 + better-sqlite3（SQLite WAL）+ archiver + exceljs
- 前端原生 HTML/CSS/JS（ES Modules），**零外部依赖**，断外网完整可用
- 单容器 Docker 镜像（linux/amd64）

## 目录结构

```
server/           后端（Fastify 路由、SQLite、备份/迁移/导入）
public/           前端（SPA：hash 路由 + refreshAll 单向渲染）
scripts/          构建脚本
tests/            node:test 测试套件
Dockerfile        多阶段构建，最小化镜像体积
build.ps1         一键构建并推送到 GHCR
docker-compose.yml NAS 部署配置
```

## 本地运行

```bash
npm install
npm test
ZJ_DATA_DIR=./data PORT=8765 node server/index.js
# 浏览器打开 http://localhost:8765，首次访问设置密码
```

## 构建与部署

### 本地构建镜像并推送到 GHCR

```bash
# 首次设置环境变量（永久生效，重启终端后仍在）
[System.Environment]::SetEnvironmentVariable("GHCR_USER", "你的GitHub用户名", "User")
[System.Environment]::SetEnvironmentVariable("GHCR_TOKEN", "你的GitHub Token", "User")

# 构建 + 推送到 GHCR（同时打版本号和 latest 标签）
.\build.ps1 -Push

# 仅构建不推送
.\build.ps1

# 构建 + 推送 + 导出 tar
.\build.ps1 -Push -ExportTar
```

### NAS 部署（绿联 / 群晖 等支持 Docker 的 NAS）

1. 在 NAS 上创建目录，放入 `docker-compose.yml`：

```yaml
version: "3"
services:
  workbench:
    image: ghcr.io/jingviii/workbench:latest
    container_name: workbench
    restart: unless-stopped
    ports:
      - "8765:8765"
    volumes:
      - /docker/workbench/data:/data
      - /docker/workbench/files:/files
    environment:
      - TZ=Asia/Shanghai
```

2. 启动：
```bash
cd /docker/workbench
docker compose up -d
```

3. 浏览器打开 `http://<NAS内网IP>:8765` → 设置密码

### 更新

本地推送新镜像后，在 NAS 上执行：
```bash
cd /docker/workbench && docker compose pull && docker compose up -d && docker image prune -f
```

## 数据安全

- 数据只存在 NAS 的 `/data` 目录；附件可独立放 `/files`。
- 设置页「立即备份」生成 zip（数据库 + 附件 + 配置，不含密码）。
- **建议每月备份一次，并把备份文件复制到移动硬盘/网盘。**
- 删除项目进回收站（30 天可还原）；导入旧数据可整批撤销。
