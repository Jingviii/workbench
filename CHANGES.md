# 变更说明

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
