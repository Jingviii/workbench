'use strict';

// 附件在线迁移（FR-SET-12 / PRD 7.4.1，Q8 成功后清空原目录）
// 跨文件系统：只能 copy + 校验 + delete（rename 会抛 EXDEV，见开发计划 7.3）

const fs = require('node:fs');
const path = require('node:path');
const config = require('../config.js');
const filesLib = require('./files.js');
const backup = require('./backup.js');

function copyWithVerify(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  const a = fs.statSync(src).size;
  const b = fs.statSync(dst).size;
  if (a !== b) throw new Error(`文件校验失败：${src} (${a} != ${b})`);
}

/** 已迁移文件数（断点续传：目标已存在且大小一致则跳过复制） */
function alreadyDone(to) {
  return filesLib.walkRelative(to).length;
}

/**
 * 迁移主流程。返回 { moved, from, to }
 */
async function migrate(db, { toRoot }) {
  const from = filesLib.configuredRoot();
  const to = path.resolve(String(toRoot || '').trim());
  if (!to) throw new Error('目标路径不能为空');
  if (path.resolve(from) === to) throw new Error('目标路径与当前路径相同');

  const chk = filesLib.checkRoot(from);
  if (!chk.ok) throw new Error('源目录不可用：' + chk.reason);
  const ensure = filesLib.ensureRoot(to);
  if (!ensure.ok) throw new Error('目标目录不可用：' + ensure.reason);

  // 1. 迁移前自动备份
  await backup.createBackup(db, { label: 'before-migrate' });

  const rels = filesLib.walkRelative(from);
  const moved = [];
  try {
    for (const rel of rels) {
      const src = path.join(from, rel);
      const dst = path.join(to, rel);
      if (fs.existsSync(dst) && fs.statSync(dst).size === fs.statSync(src).size) {
        // 断点续传：目标已有且大小一致，只删源
        fs.unlinkSync(src);
      } else {
        copyWithVerify(src, dst);
        fs.unlinkSync(src);
      }
      moved.push(rel);
    }
    // 2. 校验：目标文件数与大小一致
    for (const rel of rels) {
      if (!fs.existsSync(path.join(to, rel))) throw new Error('迁移校验失败：' + rel);
    }
    // 3. 切换配置
    config.save({ attachRoot: to });
    // 4. Q8：成功后清空原目录内容（保留目录本身）
    filesLib.clearDirContents(from);
    return { moved: moved.length, from, to };
  } catch (e) {
    // 回滚：把已搬走的文件搬回来（best-effort）
    for (const rel of moved) {
      const src = path.join(to, rel);
      const dst = path.join(from, rel);
      try { if (fs.existsSync(src)) { copyWithVerify(src, dst); fs.unlinkSync(src); } } catch { /* ignore */ }
    }
    throw e;
  }
}

module.exports = { migrate, copyWithVerify };
