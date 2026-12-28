#!/usr/bin/env node
/**
 * 构建油猴脚本（纯做题版）
 *
 * 把头部 + 内嵌字体解密依赖（TyprMd5 + 字形表）+ 主逻辑拼成单文件 .user.js。
 * 用法：node build/build-userscript.cjs [--check]
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'extension', 'src');
const OUT_DIR = path.join(ROOT, 'userscript');
const OUT_FILE = path.join(OUT_DIR, 'chaoxing-auto-helper.user.js');
const META_FILE = path.join(OUT_DIR, 'chaoxing-auto-helper.meta.js');

let errCount = 0;
function fail(msg) { console.error('::error::' + msg); errCount++; }

const body = fs.readFileSync(path.join(SRC, 'quiz-only.js'), 'utf8');
const header = (body.match(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/) || [])[0];
if (!header) fail('缺少 UserScript 头部');
const typr = fs.readFileSync(path.join(SRC, 'vendor', 'TyprMd5.js'), 'utf8');
const table = fs.readFileSync(path.join(SRC, 'vendor', 'Table.json'), 'utf8');

const code = [
  header,
  '/* ===== 内嵌字体解密依赖：TyprMd5（photopea Typr.js + blueimp-md5） ===== */',
  typr,
  'const __CS_FONT_TABLE = ' + table.trim() + ';',
  '/* ===== 主逻辑 ===== */',
  body.slice(header.length)
].join('\n');

const REQUIRED = [
  '// ==UserScript==', '// @name', '// @version',
  '// @match        *://*.chaoxing.com/*',
  '// @match        *://*.edu.cn/*',
  '// @grant        GM_getValue', '// @grant        GM_setValue',
  '// @updateURL', '// @downloadURL',
  '// @run-at       document-idle'
];
for (const r of REQUIRED) if (!code.includes(r)) fail('头部缺少：' + r);
for (const bad of ['GM_xmlhttpRequest', '@connect', 'XMLHttpRequest']) {
  if (code.includes(bad)) fail('纯做题版不得出现：' + bad);
}

try {
  new Function(code.replace(/^\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/, ''));
} catch (e) {
  fail('语法错误：' + e.message);
}

if (errCount > 0) {
  console.error('\n❌ 构建失败，共 ' + errCount + ' 个问题');
  process.exit(1);
}

const version = (code.match(/\/\/ @version\s+([\d.]+)/) || [])[1];
const sizeKB = (Buffer.byteLength(code, 'utf8') / 1024).toFixed(1);

if (process.argv.includes('--check')) {
  console.log('✅ 校验通过（--check 模式，未写文件）');
  console.log('   版本：' + version + '　体积：' + sizeKB + ' KB');
  process.exit(0);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT_FILE, code, 'utf8');
fs.writeFileSync(META_FILE, header + '\n', 'utf8');
console.log('✅ 构建完成');
console.log('   产物：userscript/chaoxing-auto-helper.user.js');
console.log('   meta：userscript/chaoxing-auto-helper.meta.js');
console.log('   版本：' + version + '　体积：' + sizeKB + ' KB');
