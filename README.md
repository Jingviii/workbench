# 造价个人工作台

给造价从业者本人用的**单机自托管**项目管理与收费台账，部署在自己的 NAS 上，局域网与远程都能访问。

## 功能一览

| 模块 | 能力 |
|---|---|
| 首页总览 | 今日要处理（超期红/临期黄/顺延）、快速备忘、4 张数字卡、最近更新、未来5天日程 |
| 今日计划 | 项目节点一键拉入、完成回写项目阶段、一键顺延（设为明天）、未来日程 |
| 项目台账 | 项目全信息（名称过长自动换行，行高自适应） + 是否主办 + 六阶段进度（实际完成日期可改） + 看板拖拽 + 资料往来（可粘贴截图） + 收费到账 + 附件上传（任意格式） + 坏账 |
| 费用台账 | 费用汇总 / 坏账台账 / 收清台账三页签，按年份、费用名称、来源筛选 |
| 超级日历 | 月历视图（含农历日期）+ 事件列表 + 自定义分类 + 农历周期事件 + 纪念日「已累计多少天」 |
| 知识库 | Markdown 笔记 + 分类 + 搜索 + 导入导出 |
| 密码管理 | 分组 + 多账号 + 搜索 |
| 书签管理 | 文件夹分组 + 导入导出 |
| 健身计划 | 打卡月历 + 当日清单 + 身体数据与趋势 |
| 休闲娱乐 | 出游计划 + 奖励计划 + 档案室 |
| 番茄钟 | 计时器 + 任务 + 统计 |
| 快捷工具 | 单位换算 / 金额大写 / 计算器 / 五金手册 / 造价计算 |
| 家庭仪表盘 | 待办保养、保修临期、用品临期、健康待办、最近服务记录一屏看全 |
| 家居资产 | 房屋 / 车辆 / 全部设备 / 全部用品 / 家政服务；保修、保养（按日期或按里程）、保质期跟踪、票据与服务记录 |
| 家居用品 | 分类可自定义（走字典，可增删排序）、支持不设保质期、数量与单位分列、卡片上直接加减数量 |
| 健康档案 | 成员与宠物共用一套档案：就诊、用药、疫苗、慢病、过敏、观察、保险；到期自动生成日程提醒；支持农历生日 |
| 家庭支出 | 购置 / 保养维修 / 医疗 / 保险四类，按年汇总与分类明细 |
| 数据与设置 | 一键备份/恢复、模块开关与左侧导航排序、字典自定义（工作区 / 家庭区 / 生活区三节，新增即同步到各处下拉）、附件目录在线迁移、旧数据导入（单表 Excel 模板）、回收站、API 令牌管理 |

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

## 发版规范（版本号必须三处同步）

改完代码要发版时，**三处一起改**。只改一处会出现「界面显示旧版本」或「更新记录里没有这一版」的情况：

| 位置 | 作用 | 改什么 |
|---|---|---|
| `package.json` | 程序版本，`/api/health` 与界面版本号都读它 | `"version": "5.8.x"` |
| `server/routes/health.js` 里的 `CHANGELOG` | 点版本号弹出的更新历史 | 顶部加一条 `{ version: '5.8.x', changes: [...] }` |
| `CHANGES.md` | 给人看的变更说明 | 顶部加一节 `## 日期 · 标题` |

顺带的规矩：

- **只增不改**：新版本写在最前面，旧条目一条都不动；
- **镜像 tag 跟版本走**：`workbench:<版本>` 与 `workbench:latest` 两个都推；
- **`latest` 只在验证通过后再打** —— 别人拉 `latest` 拿到的必须是能跑的版本；
- 敏感字段密钥 `data/secret.key` 绝不入库（`.gitignore` 里已有）。

发版前跑这条自检，两处对不上就别打 tag：

```bash
node -e "const p=require('./package.json');const fs=require('fs');const s=fs.readFileSync('server/routes/health.js','utf8');const ok=s.includes(\"version: '\"+p.version+\"'\");console.log('package.json =', p.version, '| CHANGELOG 有这条:', ok);process.exit(ok?0:1)"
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

## API 令牌（给脚本 / 第三方工具用）

网页登录用 cookie，脚本调用用 API 令牌，两者互不影响。

- **签发**：设置 → API 令牌 → 新建令牌，选「只读」或「读写」。明文形如 `oa_xxxxxxxx`，**只显示这一次**，关闭后只能重新建。
- **调用**：请求头带上令牌即可，不需要 cookie：

```bash
curl -H "X-API-Key: oa_你的令牌" http://<NAS内网IP>:8765/api/todos
```

- **权限**：只读令牌只能用 GET/HEAD/OPTIONS（其余方法回 403「该令牌只有读权限」）；读写令牌可增删改。
- **吊销 / 删除**：设置页点「吊销」立即失效（可恢复记录），已吊销的行可再点「删除」彻底清掉。
- **安全**：库里只存 sha256 哈希，任何接口都不返回明文；令牌不能管理令牌（调管理接口回 403）；无效或已吊销统一回 401「未登录」。
- **备用签发**（服务器命令行，非必须）：

```bash
node server/scripts/mint-token.js "NAS 备份脚本" read
# 或者读写：node server/scripts/mint-token.js "批量导入脚本" read,write
```

## 数据安全

- 数据只存在 NAS 的 `/data` 目录；附件可独立放 `/files`。
- 设置页「立即备份」生成 zip（数据库 + 附件 + 配置，不含密码）。
- **建议每月备份一次，并把备份文件复制到移动硬盘/网盘。**
- 删除项目进回收站（30 天可还原）；导入旧数据可整批撤销。
