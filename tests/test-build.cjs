/**
 * 构建产物校验（纯做题版 2.1.8+）
 *
 * 不需要浏览器：纯静态检查 userscript/chaoxing-auto-helper.user.js 与 meta.js。
 * 覆盖：头部完整性、版本同源、无答题 API/外部网络、严格块格式、字体解密内嵌、语法。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'userscript', 'chaoxing-auto-helper.user.js');
const META = path.join(ROOT, 'userscript', 'chaoxing-auto-helper.meta.js');
const SRC = path.join(ROOT, 'extension', 'src', 'quiz-only.js');
const srcHeader = (fs.readFileSync(SRC, 'utf8').match(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/) || [])[0] || '';

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { console.log('  ✅ ' + name); pass++; }
  else { console.log('  ❌ ' + name + (extra !== undefined ? '  -> ' + extra : '')); fail++; }
}

if (!fs.existsSync(FILE)) {
  console.error('产物不存在，先跑 node build/build-userscript.cjs');
  process.exit(1);
}
const src = fs.readFileSync(FILE, 'utf8');
const meta = fs.readFileSync(META, 'utf8');
const header = (src.match(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/) || [])[0] || '';
const v = (header.match(/\/\/ @version\s+([\d.]+)/) || [])[1];

console.log('\n=== 1. 元数据头部 ===');
check('// ==UserScript== 开头', src.trimStart().startsWith('// ==UserScript=='));
check('有 @name', /\/\/ @name\s+\S+/.test(header));
check('有 @version', /^\/\/ @version\s+[\d.]+/m.test(header));
check('chaoxing 的 @match', /\/\/ @match\s+\*:\/\/\*\.chaoxing\.com/.test(header));
check('edu.cn 的 @match', /\/\/ @match\s+\*:\/\/\*\.edu\.cn/.test(header));
check('@namespace 指向本人仓库', /\/\/ @namespace\s+https:\/\/github\.com\/GitHubjunjun\/chaoxing-auto-helper/.test(header));
check('@author 为 ljj', /\/\/ @author\s+ljj/.test(header));
check('@updateURL 指向 GitHub raw', /\/\/ @updateURL\s+https:\/\/raw\.githubusercontent\.com\//.test(header));
check('@downloadURL 指向 GitHub raw', /\/\/ @downloadURL\s+https:\/\/raw\.githubusercontent\.com\//.test(header));
check('@run-at document-idle', /\/\/ @run-at\s+document-idle/.test(header));

console.log('\n=== 2. 权限声明（零网络 API） ===');
for (const g of ['GM_getValue', 'GM_setValue']) {
  check('@grant ' + g, new RegExp('// @grant\\s+' + g).test(header));
}
for (const bad of ['GM_xmlhttpRequest', '@connect', '@noframes', 'GM_registerMenuCommand', 'unsafeWindow']) {
  check('无 ' + bad, !header.includes(bad));
}

console.log('\n=== 3. 版本一致性 ===');
check('产物版本与源码头一致', v === (srcHeader.match(/\/\/ @version\s+([\d.]+)/) || [])[1], v);
check('meta.js 与产物头部一致', meta.trim() === header.trim());

console.log('\n=== 4. 纯做题架构完整性 ===');
const MODULES = [
  ['严格块格式解析', '<<<(\\d+)>>>'],
  ['面板与开始按钮', 'id="cs-quiz-now"'],
  ['提取题目按钮', 'id="cs-extract"'],
  ['导出 Markdown 按钮', 'id="cs-export-md"'],
  ['覆盖答案开关', 'id="cs-force-answer"'],
  ['同标签页作答通道', 'cs_cmd'],
  ['同标签页状态回传', 'cs_status'],
  ['子帧状态回显', 'watchSubStatus'],
  ['多层 iframe 章节测验', '.Zy_ulTop'],
  ['手机端测验', '.Py-mian1'],
  ['反爬字体解密', 'decryptSecretFont'],
  ['内嵌字形表', '__CS_FONT_TABLE'],
  ['内嵌 Typr 解析器', 'Typr.U.codeToGlyph'],
  ['富文本 HTML 转义', 'toRich'],
  ['逐题核对一致率', '核对一致率'],
  ['导出内联图片', 'imageToMd']
];
for (const [name, marker] of MODULES) {
  check('含 ' + name, src.includes(marker), marker);
}

console.log('\n=== 5. 无答题 API / 刷课 / 外部网络残留 ===');
const codeLines = src.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l));
for (const [name, re] of [
  ['chrome.* 扩展 API', /chrome\.(runtime|storage|tabs|windows|contextMenus)/],
  ['XMLHttpRequest', /XMLHttpRequest/],
  ['OpenAI 接口', /api\.openai\.com|chat\/completions/],
  ['callAnswerApi', /callAnswerApi/],
  ['CSCore 旧内核', /CSCore/],
  ['任务队列', /scanCxTasks|CX_TASK_CATALOG/],
  ['截图解题', /captureVisibleTab/],
  ['自动提交', /autoSubmit/]
]) {
  const hit = codeLines.filter(l => re.test(l));
  check('无 ' + name, hit.length === 0, hit[0]?.trim().slice(0, 100));
}

console.log('\n=== 6. 语法与体积 ===');
let syntaxOk = true, syntaxErr = '';
try {
  new Function(src.replace(/^\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/, ''));
} catch (e) { syntaxOk = false; syntaxErr = e.message; }
check('产物语法正确', syntaxOk, syntaxErr);
const sizeKB = Math.round(Buffer.byteLength(src, 'utf8') / 1024);
console.log('   ' + sizeKB + ' KB');
check('体积合理（<1MB，含离线字形表）', sizeKB < 1024, sizeKB + ' KB');

console.log('\n============================================');
console.log('  结果：' + pass + ' 通过，' + fail + ' 失败');
console.log('============================================');
process.exit(fail ? 1 : 0);
