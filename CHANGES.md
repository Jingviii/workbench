# 变更说明

## 2026-10-30 · Docker 镜像分层优化

`public/` 原来用一条 `COPY public/ ./public/` 打包成一层，里面 51MB 字体和几百 KB 前端代码混在一起。
Docker 的层是内容寻址，改一行 JS 也会让整层内容变化，于是每次更新都要重下 51MB。

现在已经拆成独立层（不变的在前）：`fonts`（52.7MB）→ `server`（1.1MB）→ `css`（270KB）→ `js`（860KB）→ `index.html`（28.7KB）→ `package.json`（16.4KB）。

效果：改 JS 只重传约 0.8MB，改 CSS 约 0.2MB，改 HTML 几 KB；字体层不再跟着变（实测字体层 `CACHED`）。
同时 `.dockerignore` 增加了 `**/*.map`，避免 source map 进镜像。
