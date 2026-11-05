# AGENTS.md —— 给接手本项目的人 / AI 的交接说明

> 面向任何接手这个仓库的人或编码 agent。**先看这页，再动代码。**
> 维护者：小马（NAS 上的助手）｜ 最近更新：2026-11-02 ｜ 当前版本：5.8.1

## 一、这是什么

「造价个人工作台」：单用户、局域网自托管，记录项目台账、进度节点、往来资料、家庭/生活条目。
Fastify 5 + better-sqlite3 + 原生前端，**单容器**跑，端口 8765（NAS 上映射 33333）。

```
server/index.js        启动入口：配置 → 数据库 → 字典 → 路由 → listen
server/db/index.js     建表 + 版本化迁移（LATEST_VERSION，当前 39）
server/db/schema.sql   全新库的完整表结构
server/routes/*.js     按模块分的路由（projects / assets / passwords / settings …）
server/lib/*.js        业务工具（backup / files / auth / apiToken / secretBox …）
public/                前端（js / css / fonts / index.html）
tests/                 node:test 单测 + e2e
```

生产：NAS 上容器名 `OA`，数据卷 `/volume4/docker/Z-OA → /data`，附件卷 `/volume2/OA-files → /files`。

## 二、铁律（违反会出事）

1. **数据文件绝不入库**：`*.db`、`-wal`、`-shm`、`data/`、`backups/`、`secret.key`、`uploads/`。
   Gitea 侧有 `pre-receive` 钩子直接拒收；`.gitignore` 也已覆盖。
2. **备份只能走 `db.backup()`**（`server/lib/backup.js`），不许 `cp app.db`：
   WAL 模式下边写边拷会拿到半截库。
3. **敏感字段必须过 `server/lib/secretBox.js`**（AES-256-GCM）：
   密码管理器的 `passwords.accounts` 就是用它加的密。新增"要存用户密钥"的模块照这个来。
   密钥在 `<dataDir>/secret.key`（0600）或环境变量 `OA_SECRET_KEY`（32 字节 base64）。
   **密钥丢了 = 这些字段解不回来**，备份 zip 里已经带上它。
4. **改表结构必须走迁移**：`server/db/index.js` 里 `LATEST_VERSION` 加一，并写一段幂等迁移；
   全新库路径改 `schema.sql`。**不要只改 schema.sql 不改迁移**，老库会崩。
5. **认证相关不要自己发明**：密码用 `lib/auth.js`（scrypt + timingSafeEqual），
   接口令牌用 `lib/apiToken.js`（只存 sha256，分 read / read,write 两种 scope），路由统一挂 `authGuard`。
6. **同步脚本 push 前必须先 pull**：`git pull --no-rebase --no-edit <remote> <branch>`，
   失败就明确提示并停手。远端有新提交时直接 push 必然 `! [rejected] ... (fetch first)`
   —— 2026-11-05 在老大电脑的「同步到NAS.bat」上就是这么撞的。

## 三、发版规矩（三处版本号必须同步）

| 位置 | 作用 |
|---|---|
| `package.json` 的 `version` | `/api/health` 与界面版本号都读它 |
| `server/routes/health.js` 的 `CHANGELOG` | 点版本号弹出的更新历史（顶部加一条） |
| `CHANGES.md` | 给人看的变更说明（顶部加一节） |

规矩：**只增不改**（新版本写在最前，旧条目别动）；镜像 tag 跟版本走；**`latest` 只在验证通过后再打**。

发版前自检（对不上就别打 tag）：

```bash
node -e "const p=require('./package.json');const fs=require('fs');const s=fs.readFileSync('server/routes/health.js','utf8');const ok=s.includes(\"version: '\"+p.version+\"'\");console.log('package.json =', p.version, '| CHANGELOG 有这条:', ok);process.exit(ok?0:1)"
```

## 四、构建与发布（在 NAS 上做，也可本地）

```bash
# 源码来自 Gitea（权威）→ clone 干净副本 → 构建
git clone http://192.168.1.47:3010/zhangzhang/OA.git oa-src
cd oa-src && docker build -t workbench:<版本> .
```

Dockerfile 是两阶段：阶段 1 装全量依赖并**混淆 `server/`**，阶段 2 只装生产依赖。
混淆后源码可读性下降，但运行行为不变；要排查线上问题建议用仓库里的源码对照。

发布流程：

```bash
docker tag workbench:<版本> ghcr.io/jingviii/workbench:<版本>
docker tag workbench:<版本> ghcr.io/jingviii/workbench:latest   # 验证通过后才打
docker push ghcr.io/jingviii/workbench:<版本> && docker push ghcr.io/jingviii/workbench:latest
```

NAS 上换容器（停机约 10 秒，旧容器留着回滚）：

```bash
docker stop OA && docker rename OA OA-old
docker run -d --name OA --restart always -p 33333:8765 \
  -v /volume4/docker/Z-OA:/data -v /volume2/OA-files:/files \
  -e TZ=Asia/Shanghai -e NODE_ENV=production workbench:<版本>
```

## 五、本地验收清单

1. `npm test` 全绿；
2. 起服务：`ZJ_DATA_DIR=./data PORT=8765 node server/index.js`；
3. `/api/health` 返回 `{"ok":true,"version":"<新版本>"}`，且 `attach.ok` 为 true；
4. 用**线上库快照**起一份临时副本，确认迁移日志正常、行数不变
   （`projects` / `stages` / `todos` / `links` / `passwords`）；
5. 涉及敏感字段的改动：确认库里存的是 `enc:v1:…`、接口返回的是明文；
6. 版本号三处一致（见第三节自检命令）。

## 六、远端与协作

```
origin  https://github.com/Jingviii/workbench.git      （对外副本）
nas     http://192.168.1.47:3010/zhangzhang/OA.git     （权威，NAS 构建用）
```

两边都推：`git push nas master && git push origin master`。
电脑上 git 若配了 `http.proxy=127.0.0.1:7897`，代理没开时会连不上，临时绕过用
`git -c http.proxy= -c https.proxy= push ...`。

## 七、别做

- 不加 `VACUUM` 到常规流程、不长期把 `journal_mode` 改成 DELETE（并发会掉）；
- 不把数据目录挂到网络盘（SMB/NFS）—— SQLite 会损坏；
- 不手动删 `data/backups/` 里的包（保留策略在代码里，`KEEP`）；
- 不在容器里直接改 `/app/server/*`（混淆后的产物，重建即丢）；
- 不为单次需求引入新依赖（现有依赖已够：fastify / better-sqlite3 / exceljs / archiver / extract-zip / multipart）。
