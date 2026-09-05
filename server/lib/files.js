'use strict';

// 附件根目录解析与文件操作（FR-BASE-09/10，PRD 5.7 / 7.1）
// 关键：数据库只存相对路径，换根目录不需要改库（AC-6.11）

const fs = require('node:fs');
const path = require('node:path');
const config = require('../config.js');

const ALLOWED_EXT = ['.pdf', '.jpg', '.jpeg', '.png'];
// 附件大小：不限（放弃 50MB 硬限）。这里仅留 20GB 作为防失控硬顶，
// 日常扫描件/压缩包远低于此，实际等于不限大小。
const MAX_SIZE = 20 * 1024 * 1024 * 1024;   // 20GB

function defaultRoot() {
  return path.join(config.dataDir(), 'files');
}

/** 当前配置的附件根目录（attachRoot 为空 = 默认） */
function configuredRoot() {
  const cfg = config.load();
  const root = cfg.attachRoot && String(cfg.attachRoot).trim();
  return root || defaultRoot();
}

/**
 * 检查根目录可用性（FR-BASE-10）
 * 返回 { ok, root, reason }
 */
function checkRoot(root) {
  const r = root || configuredRoot();
  try {
    if (!fs.existsSync(r)) {
      // 默认根目录（/data/files 位于始终挂载的 /data 内）自动创建；
      // 自定义挂载点（如 /files）缺失则视为"挂载被移除"，必须报警（FR-BASE-10 / AC-1.15）
      if (r === defaultRoot()) {
        fs.mkdirSync(r, { recursive: true });
      } else {
        return { ok: false, root: r, reason: '目录不存在' };
      }
    }
    const st = fs.statSync(r);
    if (!st.isDirectory()) return { ok: false, root: r, reason: '不是目录' };
    fs.accessSync(r, fs.constants.W_OK);
    return { ok: true, root: r };
  } catch (e) {
    return { ok: false, root: r, reason: e.code === 'EACCES' ? '目录不可写' : '无法访问：' + e.message };
  }
}

/** 检查并保证目录存在（用于配置新路径时的"检测"按钮，FR-SET-11） */
function ensureRoot(root) {
  const r = root || configuredRoot();
  try {
    fs.mkdirSync(r, { recursive: true });
    fs.accessSync(r, fs.constants.W_OK);
    return { ok: true, root: r };
  } catch (e) {
    return { ok: false, root: r, reason: e.code === 'EACCES' ? '目录不可写' : '无法创建：' + e.message };
  }
}

/** 目标相对路径：{project_id}/{yyyyMM}/{file_id}_{安全文件名} */
function relativePath(projectId, dateStr, fileId, originalName) {
  const ym = String(dateStr).slice(0, 7).replace('-', '');
  return path.posix.join(String(projectId), ym, `${fileId}_${sanitizeName(originalName)}`);
}

/** 文件名安全化：去路径分隔符与控制字符，保留中文 */
function sanitizeName(name) {
  const base = path.basename(String(name || 'file'));
  return base.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 180) || 'file';
}

function absolute(rel) {
  return path.join(configuredRoot(), rel);
}

/** 写入文件（先写临时文件再原子改名，避免半截文件 AC-9.7） */
function writeFileAtomic(relAbsPath, buffer) {
  const dir = path.dirname(relAbsPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = relAbsPath + '.tmp-' + Date.now();
  fs.writeFileSync(tmp, buffer);
  fs.renameSync(tmp, relAbsPath);
}

/**
 * 流式写盘大文件：逐块写入临时文件，写完后原子改名到目标路径。
 * 避免大文件整块进内存（Buffer.concat 会造成 OOM）。
 * 返回实际写入的字节数。失控超限时在调用方校验并删除。
 */
async function streamToFile(readable, relAbsPath) {
  const tmp = relAbsPath + '.tmp-' + Date.now();
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  const ws = fs.createWriteStream(tmp);
  let size = 0;
  for await (const chunk of readable) {
    size += chunk.length;
    if (!ws.write(chunk)) await new Promise((r) => ws.once('drain', r));
  }
  await new Promise((r) => ws.end(r));
  fs.renameSync(tmp, relAbsPath);
  return size;
}

function deleteFile(relPath) {
  const abs = absolute(relPath);
  if (fs.existsSync(abs)) fs.unlinkSync(abs);
  return true;
}

/**
 * 校验上传文件（AC-6.10 大小限制已放开为不限大小）
 * 说明：附件上传已放开为"任意文件类型"，不再限制 PDF/JPG/PNG；大小不设限。
 */
function validateUpload({ filename }) {
  const name = sanitizeName(filename);
  if (!name || name === '.') return { ok: false, reason: '文件名无效' };
  return { ok: true, ext: path.extname(name).toLowerCase() };
}

/** 内容类型推断（用于预览/下载） */
function contentTypeOf(fileName) {
  const ext = path.extname(String(fileName || '')).toLowerCase();
  const MAP = {
    '.pdf': 'application/pdf',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
    '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml',
    '.txt': 'text/plain; charset=utf-8',
    '.csv': 'text/csv; charset=utf-8',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.zip': 'application/zip',
  };
  return MAP[ext] || 'application/octet-stream';
}

/** 目录用量统计（FR-SET-07） */
function dirUsage(dir) {
  let files = 0, bytes = 0;
  if (!fs.existsSync(dir)) return { files, bytes };
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(full);
      else { files++; bytes += e.isFile() ? fs.statSync(full).size : 0; }
    }
  }
  return { files, bytes };
}

/** 递归列出目录下所有文件的相对路径（posix，用于迁移） */
function walkRelative(root) {
  const out = [];
  if (!fs.existsSync(root)) return out;
  const stack = [root];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(full);
      else out.push(path.relative(root, full).split(path.sep).join('/'));
    }
  }
  return out;
}

/** 清空目录内容但保留目录本身（Q8 迁移后清空原目录） */
function clearDirContents(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, e), { recursive: true, force: true });
  }
}

module.exports = {
  ALLOWED_EXT,
  MAX_SIZE,
  defaultRoot,
  configuredRoot,
  checkRoot,
  ensureRoot,
  relativePath,
  sanitizeName,
  absolute,
  writeFileAtomic,
  streamToFile,
  deleteFile,
  validateUpload,
  contentTypeOf,
  dirUsage,
  walkRelative,
  clearDirContents,
};
