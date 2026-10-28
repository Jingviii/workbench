'use strict';

// 命令行签发 API 令牌（备用手段，正常走设置页「API 令牌」）
// 用法：node server/scripts/mint-token.js <用途名> [read|read,write]
// 注意：明文只打印这一次，库里只存 sha256 哈希

const dbm = require('../db/index.js');
const apiTokenLib = require('../lib/apiToken.js');
const d = require('../lib/date.js');

function main() {
  const name = String(process.argv[2] || '').trim();
  const scopes = String(process.argv[3] || 'read').trim();

  if (!name) {
    console.error('用法: node server/scripts/mint-token.js <用途名> [read|read,write]');
    process.exit(1);
  }
  if (!apiTokenLib.ALLOWED_SCOPES.includes(scopes)) {
    console.error('权限只能是 read 或 read,write');
    process.exit(1);
  }

  const db = dbm.open();
  const token = apiTokenLib.newToken();
  const info = db.prepare(`INSERT INTO api_tokens(name,token_hash,scopes,created_at) VALUES(?,?,?,?)`)
    .run(name, apiTokenLib.hashToken(token), scopes, d.nowStr());

  console.log('已创建 API 令牌（明文只显示这一次，请立刻保存）：');
  console.log(token);
  console.log(`id=${Number(info.lastInsertRowid)}  name=${name}  scopes=${scopes}`);
  dbm.close();
}

main();
