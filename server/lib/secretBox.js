'use strict';

// 敏感字段静态加密（AES-256-GCM）
//
// 用途：密码管理器的 accounts 字段。库里不再出现明文口令，
// 只有拿到密钥（data/secret.key 或环境变量 OA_SECRET_KEY）才解得开。
//
// 存盘格式：enc:v1:<iv b64>|<tag b64>|<ciphertext b64>
// - 密钥来源优先级：环境变量 OA_SECRET_KEY（32 字节 base64） → <dataDir>/secret.key（首次自动生成，0600）
// - 备份 zip 会带上 secret.key，否则恢复出来的库解不开
// - 解不开时返回原文（旧库/密钥丢失时不至于把数据搞没），由调用方决定怎么展示

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const config = require('../config.js');

const PREFIX = 'enc:v1:';
let cachedKey = null;

function keyPath() {
  return path.join(config.dataDir(), 'secret.key');
}

function loadKey() {
  if (cachedKey) return cachedKey;
  const env = process.env.OA_SECRET_KEY;
  if (env) {
    const buf = Buffer.from(env, 'base64');
    if (buf.length !== 32) throw new Error('OA_SECRET_KEY 必须是 32 字节的 base64');
    cachedKey = buf;
    return cachedKey;
  }
  const p = keyPath();
  if (fs.existsSync(p)) {
    cachedKey = fs.readFileSync(p);
  } else {
    cachedKey = crypto.randomBytes(32);
    fs.writeFileSync(p, cachedKey, { mode: 0o600 });
  }
  if (!cachedKey || cachedKey.length !== 32) throw new Error('secret.key 内容无效（需 32 字节）');
  return cachedKey;
}

function isEncrypted(value) {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

function encrypt(plain) {
  if (plain === null || plain === undefined) return plain;
  const s = String(plain);
  if (isEncrypted(s)) return s;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', loadKey(), iv);
  const ct = Buffer.concat([cipher.update(s, 'utf8'), cipher.final()]);
  return `${PREFIX}${iv.toString('base64')}|${cipher.getAuthTag().toString('base64')}|${ct.toString('base64')}`;
}

function decrypt(value) {
  if (!isEncrypted(value)) return value;
  try {
    const [iv, tag, ct] = String(value).slice(PREFIX.length).split('|');
    if (!iv || !tag || !ct) return value;
    const decipher = crypto.createDecipheriv('aes-256-gcm', loadKey(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(ct, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return value;   // 解不开就原样返回，别让读接口整体 500
  }
}

function resetKey() {
  cachedKey = null;   // 恢复备份换了密钥后必须重读
}

module.exports = { encrypt, decrypt, isEncrypted, keyPath, resetKey };
