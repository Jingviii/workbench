/**
 * 代码混淆脚本
 * 仅在 Docker 构建时运行，混淆 server/ 目录下的 .js 文件
 * 本地开发不受影响
 */
const fs = require('fs');
const path = require('path');
const JavaScriptObfuscator = require('javascript-obfuscator');

// 需要混淆的目录
const TARGETS = ['server'];

// 混淆配置
const OBFUSCATOR_OPTIONS = {
  compact: true,
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.5,
  deadCodeInjection: true,
  deadCodeInjectionThreshold: 0.2,
  stringArray: true,
  stringArrayEncoding: ['base64'],
  stringArrayThreshold: 0.8,
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  selfDefending: false,
  debugProtection: false,
  disableConsoleOutput: false,
  sourceMap: false,
};

// 递归遍历目录
function walk(dir, callback) {
  fs.readdirSync(dir).forEach((file) => {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      walk(fullPath, callback);
    } else if (file.endsWith('.js')) {
      callback(fullPath);
    }
  });
}

let count = 0;
TARGETS.forEach((target) => {
  if (!fs.existsSync(target)) return;
  walk(target, (file) => {
    const code = fs.readFileSync(file, 'utf8');
    try {
      const result = JavaScriptObfuscator.obfuscate(code, OBFUSCATOR_OPTIONS);
      fs.writeFileSync(file, result.getObfuscatedCode(), 'utf8');
      count++;
      console.log(`  obfuscated: ${file}`);
    } catch (e) {
      console.log(`  skip (error): ${file} - ${e.message}`);
    }
  });
});

console.log(`\nDone: obfuscated ${count} files`);
