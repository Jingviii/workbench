# 造价个人工作台

给造价从业者本人用的**单机自托管**项目管理与收费台账，部署在自己的 NAS 上，局域网与远程都能访问。

## 功能一览

| 模块 | 能力 |
|---|---|
| 首页总览 | 今日要处理（超期红/临期黄/顺延）、快速备忘、4 张数字卡、最近更新 |
| 今日计划 | 项目节点一键拉入、完成回写项目阶段、一键顺延（设为明天）、未来日程 |
| 项目台账 | 项目全信息 + 是否主办 + 六阶段进度（实际完成日期可改） + 看板拖拽 + 资料往来（可粘贴截图） + 收费到账 + 附件上传（任意格式） + 坏账 |
| 数据与设置 | 一键备份/恢复、字典自定义（新增即同步到各处下拉）、附件目录在线迁移、旧数据导入（单表 Excel 模板）、回收站 |

## 技术栈

- Node.js 22 + Fastify 5 + better-sqlite3（SQLite WAL）+ archiver + exceljs
- 前端原生 HTML/CSS/JS（ES Modules），**零外部依赖**，断外网完整可用
- 单容器 Docker 镜像（linux/amd64）

## 目录结构

```
server/           后端（Fastify 路由、SQLite、备份/迁移/导入）
public/           前端（SPA：hash 路由 + refreshAll 单向渲染）
tests/            node:test 测试套件（98 个用例）
Dockerfile        单容器镜像
docker-compose.yml 两个卷：/data(SSD) + /files(HDD)
```

## 本地运行

```bash
npm install
npm test          # 98 个测试全部通过
ZJ_DATA_DIR=./data PORT=8765 node server/index.js
# 浏览器打开 http://localhost:8765，首次访问设置密码
```

## 构建与部署（绿联 DXP4800 Plus）

```bash
docker build --platform linux/amd64 -t zaojia-workbench:1.0.0 .
docker save zaojia-workbench:1.0.0 -o zaojia-workbench-1.0.0.tar
```

1. UGOS 桌面 → 容器管理 → 镜像 → 导入 `zaojia-workbench-1.0.0.tar`
2. 创建容器：
   - 端口 `8765:8765`
   - 卷 1：`/volume1/docker/zaojia-workbench/data` → `/data`（**SSD 存储池**）
   - 卷 2：`/volume2/zaojia-files` → `/files`（**HDD 存储池**）
   - 环境变量 `TZ=Asia/Shanghai`
3. 启动 → 浏览器打开 `http://<NAS内网IP>:8765` → 设置密码
4. 设置 → 存储 → 附件存储位置填 `/files` → 检测 → 保存
5. 远程访问走绿联自带远程访问（UGREENlink）

## 数据安全

- 数据只存在 NAS 的 `/data` 目录；附件可独立放 `/files`。
- 设置页「立即备份」生成 zip（数据库 + 附件 + 配置，不含密码）。
- **建议每月备份一次，并把备份文件复制到移动硬盘/网盘。** NAS 硬盘故障不在应用可控范围内。
- 删除项目进回收站（30 天可还原）；导入旧数据可整批撤销。

## 验收

- 后端集成测试：`npm test`（98 个用例，覆盖 PRD 中可自动化的 100+ 条验收标准）
- 需 NAS/浏览器手工验收的项（多卷挂载、iOS Safari PDF 预览、响应式、断点续传等）见 `PRD.md` 第 10 章 AC-1.x / AC-9.x。

## 文档

- `../PRD.md` — 产品需求文档（v1.5）
- `../开发计划.md` — 开发计划（v1.2）
