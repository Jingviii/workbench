'use strict';

// 明暗模式「跟随系统」（auto）与项目详情弹窗去掉底部关闭行

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../server/config.js');
const dbm = require('../server/db/index.js');
const { buildApp } = require('../server/index.js');
const PWD = 'test-pass-123';

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zj-theme-'));
  config.setDataDir(dir);
  dbm.close();
  const app = buildApp();
  await app.ready();
  await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { password: PWD } });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PWD } });
  const sc = login.headers['set-cookie'];
  const cookie = (Array.isArray(sc) ? sc[0] : sc).split(';')[0];
  return { app, cookie };
}
const req = (app, cookie, method, url, payload) => app.inject({ method, url, headers: { cookie }, payload });

test('主题设置：mode 支持 light / dark / auto（跟随系统）并可跨设备读回', async () => {
  const { app, cookie } = await setup();
  let r = await req(app, cookie, 'GET', '/api/settings/theme');
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.json().mode, 'light');

  r = await req(app, cookie, 'PUT', '/api/settings/theme', { mode: 'auto' });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.json().mode, 'auto');
  r = await req(app, cookie, 'GET', '/api/settings/theme');
  assert.strictEqual(r.json().mode, 'auto', 'auto 应原样存 config 并读回，而不是被归一成 light');

  await req(app, cookie, 'PUT', '/api/settings/theme', { mode: 'bogus' });
  r = await req(app, cookie, 'GET', '/api/settings/theme');
  assert.strictEqual(r.json().mode, 'auto', '非法 mode 应被忽略，不覆盖 auto');
  await req(app, cookie, 'PUT', '/api/settings/theme', { mode: 'dark' });
  assert.strictEqual((await req(app, cookie, 'GET', '/api/settings/theme')).json().mode, 'dark');
});

test('前端：启动预加载、applyMode、设置页均支持 auto（prefers-color-scheme）', () => {
  const root = path.join(__dirname, '..');
  const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'public/js/app.js'), 'utf8');
  const settings = fs.readFileSync(path.join(root, 'public/js/views/settings.js'), 'utf8');
  assert.match(index, /prefers-color-scheme:\s*dark/, '预加载需解析系统深浅色');
  assert.match(index, /['"]auto['"]/, '预加载需识别 auto');
  assert.match(app, /prefers-color-scheme:\s*dark/, 'applyMode 需监听/解析系统深浅色');
  assert.match(app, /dataset\.modePref\s*=\s*modeId/, '记录原始偏好（含 auto）');
  assert.match(settings, /data-mode="auto"/, '设置页需要「跟随系统」按钮');
  assert.match(settings, /跟随系统/);
});

test('项目详情弹窗：不渲染底部关闭按钮行（右上角 ✕ 关闭）', () => {
  const root = path.join(__dirname, '..');
  const detail = fs.readFileSync(path.join(root, 'public/js/views/projectDetail.js'), 'utf8');
  const modal = fs.readFileSync(path.join(root, 'public/js/components/modal.js'), 'utf8');
  const i = detail.indexOf('export function openDetailModal');
  const block = detail.slice(i, detail.indexOf('export function render(', i));
  assert.ok(!/footer:\s*\[/.test(block), '项目详情弹窗不再传 footer 关闭按钮');
  assert.match(modal, /footer\.length\s*\?\s*'<div class="modal-foot"><\/div>'\s*:\s*''/, 'modal 无 footer 时不要渲染空底栏');
});
