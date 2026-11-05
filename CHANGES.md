# 变更说明

## 2026-11-05 · 品牌名/头像在 cookie 失效时回退默认（v5.8.3）

- `applyBrand`、搜索、主题保存、自动备份等裸 `fetch` 现在都带 `Authorization: Bearer`，与 `api()` 一致
- 现象：浏览器 cookie 被清掉时，顶栏名字变「工作台」、头像变默认图标（接口 401 后走 catch 回退）

## 2026-11-05 · 登录保持修复（v5.8.2）

- 登录框改回浏览器能识别为「登录」的写法（原来 `autocomplete="new-password"` + 常驻第二个密码框，被当成改密码表单，所以不保存、不自动填充，每次都要手输）
- 只有真 401 才弹登录层；网络抖动、5xx、404 不再被误判为「未登录」
- 会话滑动续期：剩余不足 3 天自动续到 7 天，天天用不会每 7 天被踢
- 启动时清理过期会话；`/api/*` 响应加 `Cache-Control: no-store`
- 反代后按真实 IP 限流（`trustProxy` 只信任 Docker 内网，公网伪造 XFF 不采信）；cookie 解析容错（裸 `%` 不再让请求挂掉）；compose 补 `TZ`
- 登录态增加 localStorage + `Authorization: Bearer` 兜底（与 CRM 同款）：cookie 被浏览器清掉或拦截时仍保持登录；退出/真失效时清除

## 2026-11-02 · 口令字段加密（v5.8.1）

密码管理器的 `passwords.accounts` 原来以明文 JSON 存在 `app.db` 里，备份 zip 里也照样带着。
任何人拿到库文件（或一份备份）就等于拿到全部口令。

现在：

- 写入时用 AES-256-GCM 加密，存成 `enc:v1:<iv>|<tag>|<密文>`；
- 读取接口自动解密，**前端与 API 契约不变**（拿到的仍是明文数组）；
- 首次启动会把历史明文行就地加密（幂等，已加密的跳过）；解不开时原样返回，不会让读接口 500；
- 密钥：优先用环境变量 `OA_SECRET_KEY`（32 字节 base64），否则首次启动自动生成 `<dataDir>/secret.key`（0600）；
- 备份 zip 里加上 `secret.key`，恢复时先备份旧密钥再覆盖，恢复出来的库才解得开。

注意：如果 `secret.key` 丢失且没有 `OA_SECRET_KEY`，已加密的口令无法恢复（其它数据不受影响）。

## 2026-10-30 · Docker 镜像分层优化

`public/` 原来用一条 `COPY public/ ./public/` 打包成一层，里面 51MB 字体和几百 KB 前端代码混在一起。
Docker 的层是内容寻址，改一行 JS 也会让整层内容变化，于是每次更新都要重下 51MB。

现在已经拆成独立层（不变的在前）：`fonts`（52.7MB）→ `server`（1.1MB）→ `css`（270KB）→ `js`（860KB）→ `index.html`（28.7KB）→ `package.json`（16.4KB）。

效果：改 JS 只重传约 0.8MB，改 CSS 约 0.2MB，改 HTML 几 KB；字体层不再跟着变（实测字体层 `CACHED`）。
同时 `.dockerignore` 增加了 `**/*.map`，避免 source map 进镜像。
