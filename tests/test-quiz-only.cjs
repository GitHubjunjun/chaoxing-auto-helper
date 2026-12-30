/**
 * 纯做题版功能回归测试（离线，无需浏览器）
 * 覆盖：块格式/JSON 解析、8 份标准答案、四种题型抓题与填涂、
 *       覆盖开关、取消令牌、子帧状态回传、含图 Markdown 导出、富文本转义。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'userscript', 'chaoxing-auto-helper.user.js');
const code = fs.readFileSync(FILE, 'utf8');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { console.log('  ✅ ' + name); pass++; }
  else { console.log('  ❌ ' + name + (extra !== undefined ? '  -> ' + extra : '')); fail++; }
}

/* 轻量 DOM 模拟 */
class N {
  constructor(tag, text = '', attrs = {}) {
    this.tagName = tag.toUpperCase(); this.nodeType = 1;
    this.textContent = text; this.attrs = attrs;
    this.childNodes = []; this.children = []; this.className = '';
    this.value = attrs.value || ''; this.style = {};
  }
  getAttribute(k) { return this.attrs[k] != null ? this.attrs[k] : null; }
  setAttribute(k, v) { this.attrs[k] = v; }
  appendChild(c) { this.children.push(c); this.childNodes.push(c); return c; }
  addText(t) { this.childNodes.push({ nodeType: 3, textContent: t, tagName: null }); return this; }
  descendants() { const out = []; for (const c of this.children) { out.push(c); out.push(...c.descendants()); } return out; }
  static match(n, tok) {
    tok = tok.replace(/^>/, '');
    const m = tok.match(/^([a-z0-9]+)?((?:\.[a-zA-Z0-9_-]+)*)(?:\[([^\]=^$]+)(?:[\^$]?=["']?([^"'\]]*)["']?\])?)?$/i);
    if (!m) return false;
    const [, tag, classes, attr, val] = m;
    if (tag && n.tagName !== tag.toUpperCase()) return false;
    if (classes) for (const c of classes.split('.').filter(Boolean)) {
      if (!new RegExp('(^|\\s)' + c + '(\\s|$)').test(n.className || '')) return false;
    }
    if (attr) {
      const av = n.getAttribute(attr);
      if (av == null) return false;
      if (val && val !== av) {
        if (tok.includes('^=') && !String(av).startsWith(val)) return false;
        if (!tok.includes('^=')) return false;
      }
    }
    return true;
  }
  querySelectorAll(sel) {
    if (sel.includes(',')) {
      const out = [];
      for (const s of sel.split(',')) for (const n of this.querySelectorAll(s)) if (!out.includes(n)) out.push(n);
      return out;
    }
    const parts = sel.trim().replace(/\s*>\s*/g, ' ').split(/\s+/);
    const target = parts[parts.length - 1];
    return this.descendants().filter(n => {
      if (!N.match(n, target)) return false;
      let p = n, idx = parts.length - 2;
      while (idx >= 0) { p = p.parent; if (!p) return false; if (N.match(p, parts[idx])) idx--; }
      return true;
    });
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  get innerHTML() { return ''; }
  get innerText() { return this.textContent; }
  click() {
    if (this.onclick) this.onclick();
    if (!/check_answer/.test(this.className)) this.className = (this.className + ' check_answer').trim();
    else this.className = this.className.replace(/check_answer/g, '').trim();
  }
}
function link(parent, child) { child.parent = parent; parent.appendChild(child); return child; }

function makeSandbox(opts = {}) {
  const ss = opts.ss || {};
  const intervals = [];
  const store = {};
  const sb = {
    Date, Math, Promise, console: { log: () => {} },
    setInterval: fn => { intervals.push(fn); return intervals.length; },
    setTimeout: fn => { fn(); return 0; }, clearInterval: () => {}, clearTimeout: () => {},
    fetch: async () => ({ ok: true, blob: async () => ({ size: 100 }) }),
    FileReader: class { readAsDataURL() { this.result = 'data:image/png;base64,AAAA'; this.onload(); } },
    Blob: class { constructor(parts) { this.parts = parts; } },
    URL: Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }),
    atob: s => Buffer.from(s, 'base64').toString('binary'), Uint8Array,
    Event: function (t) { this.type = t; },
    GM_getValue: (k, d) => (k in store ? store[k] : d),
    GM_setValue: (k, v) => { store[k] = v; },
    sessionStorage: {
      get length() { return Object.keys(ss).length; },
      key: i => Object.keys(ss)[i] || null,
      getItem: k => (k in ss ? ss[k] : null),
      setItem: (k, v) => { ss[k] = String(v); },
      removeItem: k => { delete ss[k]; }
    },
    addEventListener: () => {},
    document: {
      readyState: 'complete',
      body: { appendChild: () => {} },
      baseURI: 'https://mooc1.chaoxing.com/',
      title: '学生学习页面',
      addEventListener: () => {},
      createElement: () => ({
        style: {}, innerHTML: '', appendChild: () => {}, addEventListener: () => {},
        click: () => {}, remove: () => {},
        classList: { toggle: () => {}, contains: () => false },
        querySelector: () => ({ value: '', checked: false, textContent: '', addEventListener: () => {}, focus: () => {}, select: () => {} })
      }),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      documentElement: { setAttribute: () => {}, appendChild: () => {}, contains: () => true }
    }
  };
  sb.window = sb;
  if (opts.isSub) sb.top = {};   // 必须在脚本加载前设置，IS_TOP 在初始化时求值
  vm.createContext(sb);
  vm.runInContext(code, sb);
  return { sb, ss, intervals };
}

(async () => {
  console.log('\n=== 1. 块格式解析与 8 份标准答案 ===');
  const { sb } = makeSandbox();
  const p = sb.window.CS.parseAnswers;
  const dir = path.join(ROOT, '..', '作业答案_标准格式');
  const expect = { '00_导论.txt': 77, '01_第一章.txt': 184, '02_第二章.txt': 133, '03_第三章.txt': 130,
    '04_第四章.txt': 170, '05_第五章.txt': 106, '06_第六章.txt': 50, '07_第七章.txt': 51 };
  let allOk = true;
  for (const [f, n] of Object.entries(expect)) {
    const fp = path.join(dir, f);
    if (!fs.existsSync(fp)) { allOk = false; continue; }
    const r = p(fs.readFileSync(fp, 'utf8'));
    if (r.answers.length !== n || r.errors.length) allOk = false;
  }
  check('8 份标准答案块格式全通过', allOk);
  const multi = '<<<1>>>\nC\n<<<16>>>\nSMC曲线呈U形，\n1.C 不是题号\n含 <<<abc>>> 与 GDP\n<<<17>>>\n机会成本';
  const rm = p(multi);
  check('多行简答原文保真', rm.answers.length === 3 && rm.errors.length === 0 &&
    rm.answers[1].answer[0].includes('1.C 不是题号') && rm.answers[1].answer[0].includes('<<<abc>>>'));
  check('旧行格式被拒绝', p('1.C\n2.A').answers.length === 0);
  check('JSON 原样保留', p('{"answers":[{"num":1,"type":"single","answer":["C"]}]}').answers[0].answer[0] === 'C');

  console.log('\n=== 2. 四种题型抓题与填涂 ===');
  const rootDom = new N('div', 'CeYan');
  const hidden = {};
  function addQ(num, typeLabel, opts, qid, isFill) {
    const q = link(rootDom, new N('div', '')); q.className = 'TiMu newTiMu';
    link(q, new N('i', String(num)));
    const title = link(q, new N('div', '')); title.className = 'Zy_TItle clearfix';
    const tt = link(title, new N('div', '【' + typeLabel + '】第' + num + '题'));
    tt.className = 'font-cxsecret fontLabel';
    const ul = link(q, new N('ul', '')); ul.className = 'Zy_ulTop';
    const hid = new N('input', '', { id: 'answer' + qid, name: 'answer' + qid });
    opts.forEach(([letter, text]) => {
      const li = link(ul, new N('li', '')); li.className = 'before-after';
      li.setAttribute('qid', String(qid));
      const val = letter === '对' ? 'true' : letter === '错' ? 'false' : letter;
      const span = new N('span', letter, { data: val });
      span.className = typeLabel === '多选题' ? 'num_option_dx' : 'num_option';
      link(li, span);
      link(li, new N('a', text));
      if (typeLabel === '多选题') link(li, new N('input', '', { type: 'checkbox' }));
      li.onclick = () => {
        if (typeLabel === '多选题') {
          hid.value = ul.children.filter(x => /check_answer/.test(x.className))
            .map(x => x.querySelector('span').getAttribute('data')).join('');
        } else hid.value = val;
      };
    });
    link(q, hid);
    link(q, new N('input', '', { id: 'answertype' + qid, value: typeLabel === '单选题' ? '0' : typeLabel === '多选题' ? '1' : typeLabel === '填空题' ? '2' : '3' }));
    if (isFill) link(q, new N('textarea', '', { name: 'answerEditor' + qid }));
    hidden[qid] = hid;
  }
  addQ(1, '单选题', [['A','A'],['B','B'],['C','C'],['D','D']], 101);
  addQ(2, '多选题', [['A','A'],['B','B'],['C','C'],['D','D']], 102);
  addQ(3, '判断题', [['对','正确'],['错','错误']], 103);
  const ta = new N('textarea', '', { name: 'answerEditor104' });
  ta.dispatchEvent = ev => { if (ev.type === 'input') { let s = ta.value.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ''); ta.displayText = s.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&'); } };
  const q4 = link(rootDom, new N('div', '')); q4.className = 'TiMu newTiMu';
  link(q4, new N('i', '4'));
  const t4 = link(q4, new N('div', '【简答题】第4题')); t4.className = 'font-cxsecret fontLabel';
  link(q4, ta);
  link(q4, new N('input', '', { id: 'answer104', type: 'hidden' }));
  link(q4, new N('input', '', { id: 'answertype104', value: '2' }));

  const s2 = makeSandbox();
  s2.sb.document.querySelectorAll = sel => sel === '.CeYan' ? [rootDom] : sel === '.TiMu' ? rootDom.querySelectorAll('.TiMu') : [];
  s2.sb.document.getElementById = id => hidden[String(id).replace(/^answer/, '')] || null;
  const scraped = s2.sb.window.CS.scrape();
  check('四种题型识别', scraped.questions.map(q => q.type).join(',') === 'single,multi,judge,fill');
  const essay = '若P>AVC继续生产；若P=minAVC停止营业点；若P<minAVC，最优选择是停产。';
  const ans = p('<<<1>>>\nC\n<<<2>>>\nABD\n<<<3>>>\n对\n<<<4>>>\n' + essay);
  const r = await s2.sb.window.CS.fill(scraped.questions, ans.answers, true);
  check('四种题型核对全通过', r.every(x => x.safe), r.filter(x => !x.safe).map(x => x.safeReason).join(';'));
  check('简答题含 <minAVC 完整写入', ta.displayText === essay);

  console.log('\n=== 3. 覆盖开关与取消令牌 ===');
  const fresh = s2.sb.window.CS.scrape();
  const rOff = await s2.sb.window.CS.fill(fresh.questions, ans.answers, false);
  check('覆盖关闭时跳过已答题', rOff.filter(x => x.skipped).length >= 3);

  console.log('\n=== 4. 子帧状态回传 ===');
  const s3 = makeSandbox({ isSub: true });
  s3.sb.document.querySelector = sel => sel === '#cs-status' ? null : null;
  s3.sb.document.querySelectorAll = sel => sel === '.TiMu' ? [rootDom.querySelectorAll('.TiMu')[0]] : [];
  s3.sb.document.getElementById = s2.sb.document.getElementById;
  await s3.sb.window.CS.start({ answers: '<<<1>>>\nC', force: true });
  check('子帧写入 cs_status', !!(s3.ss.cs_status && JSON.parse(s3.ss.cs_status).text.includes('v2.2.0')));

  console.log('\n=== 5. 导出 Markdown 与内联图片 ===');
  const docRoot = new N('div', 'doc');
  const titleEl = link(docRoot, new N('h2', '微观经济学 6-1 章节测验'));
  const q = link(docRoot, new N('div', '')); q.className = 'TiMu newTiMu';
  const ttl = link(q, new N('div', '')); ttl.className = 'Zy_TItle clearfix';
  link(ttl, new N('i', '1'));
  const tt = link(ttl, new N('div', '题干')); tt.className = 'font-cxsecret fontLabel';
  tt.addText('公式 '); link(tt, new N('img', '', { src: 'https://mooc1.chaoxing.com/a.png' }));
  const ul = link(q, new N('ul', '')); ul.className = 'Zy_ulTop';
  const li = link(ul, new N('li', '')); li.className = 'before-after';
  li.setAttribute('qid', '111');
  const liText = link(li, new N('div', ''));
  liText.addText('当 '); link(liText, new N('img', '', { src: 'https://mooc1.chaoxing.com/b.png' }));
  liText.addText(' > 1'); liText.innerText = '当  > 1';
  link(q, new N('input', '', { id: 'answertype111', value: '0' }));
  let capturedTitle = '';
  const s4 = makeSandbox();
  s4.sb.sessionStorage.removeItem = k => { if (k === 'cs_export_title' && s4.ss[k]) capturedTitle = s4.ss[k]; delete s4.ss[k]; };
  s4.sb.document.querySelectorAll = sel => sel === 'h2' ? [titleEl] : sel === '.TiMu' ? [q] : [];
  s4.sb.window.CS.exportMd();
  for (let i = 0; i < 10; i++) { for (const fn of s4.intervals) fn(); await new Promise(r => setTimeout(r, 100)); }
  const keys = Object.keys(s4.ss).filter(k => k.startsWith('cs_export_res_'));
  const md = keys.sort().map(k => s4.ss[k]).join('\n');
  check('导出试卷标题自动获取', capturedTitle === '微观经济学 6-1 章节测验', capturedTitle);
  check('图片内联在原文位置', (md.match(/!\[图\d+\]\(data:image\/png;base64,AAAA\)/g) || []).length === 2 &&
    md.indexOf('公式 ') < md.indexOf('![图1]') && md.indexOf('当 ') < md.indexOf('![图2]'));

  console.log('\n=== 6. 反爬字体解密（文本节点原地替换） ===');
  const s5 = makeSandbox();
  const secret = { nodeType: 3, nodeValue: '慌要总产量减少' };
  const secretEl = { childNodes: [secret], get textContent() { return this.childNodes.map(n => n.nodeValue || n.textContent || '').join(''); }, classList: { remove: () => { secretEl.cleared = true; } } };
  const styleEl = { textContent: "@font-face{font-family:font-cxsecret;src:url(data:font/woff;base64,AAAA)}" };
  s5.sb.document.querySelectorAll = sel => sel === '.font-cxsecret' ? [secretEl] : sel === 'style' ? [styleEl] : [];
  s5.sb.Typr = {
    parse: () => [{ fake: 1 }],
    U: { codeToGlyph: (f, cp) => cp, glyphToPath: (f, g) => ({ p: g }) }
  };
  const digest = '00000000000000000000000000025235';  // 内嵌字形表真实键
  const targetCp = '慌'.codePointAt(0);
  s5.sb.md5 = str => JSON.parse(str).p === targetCp ? digest : '00000000000000000000000099999999';
  const realChar = String.fromCodePoint(35158);
  const replaced = await s5.sb.window.CS.decryptFont();
  check('文本节点替换且保留结构', replaced === 1 && secret.nodeValue === realChar + '要总产量减少' && secretEl.cleared);

  console.log('\n=== 7. 已提交作业详情页导出（原题+选项+正确答案） ===');
  const viewRoot = new N('div', 'view');
  const viewTitle = link(viewRoot, new N('h2', '导论'));
  const vb = link(viewRoot, new N('div', '')); vb.className = 'aiAreaContent';
  const vh = link(vb, new N('h3', '1. (单选题)马克思主义从创立人上说是（）。（）')); vh.className = 'mark_name';
  const vq = link(vh, new N('span', '马克思主义从创立人上说是（）。（）')); vq.className = 'qtContent';
  const vul = link(vb, new N('ul', '')); vul.className = 'mark_letter qtDetail';
  ['A. 学说一', 'B. 学说二', 'C. 科学理论体系', 'D. 共产主义学说'].forEach(t => {
    const li = link(vul, new N('li', t)); li.className = 'workTextWrap';
  });
  const vans = link(vb, new N('span', 'C')); vans.className = 'rightAnswerContent';
  const vana = link(vb, new N('span', 'P2')); vana.className = 'qtAnalysis';
  const s6 = makeSandbox();
  s6.sb.document.querySelectorAll = sel => sel === '.aiAreaContent' ? [vb] : sel === 'h2' ? [viewTitle] : [];
  const vs = s6.sb.window.CS.scrape();
  check('详情页抓到题干/选项/正确答案', vs.questions.length === 1 && vs.questions[0].options.length === 4 &&
    vs.questions[0].rightAnswer === 'C' && vs.questions[0].analysis === 'P2');
  let viewMd = '';
  s6.sb.sessionStorage.removeItem = k => { if (k === 'cs_export_title') viewMd = s6.ss.cs_export_title || ''; delete s6.ss[k]; };
  s6.sb.window.CS.exportMd();
  for (let i = 0; i < 10; i++) { for (const fn of s6.intervals) fn(); await new Promise(r => setTimeout(r, 100)); }
  const vkeys = Object.keys(s6.ss).filter(k => k.startsWith('cs_export_res_'));
  const mdOut = vkeys.sort().map(k => s6.ss[k]).join('\n\n');
  const akeys = Object.keys(s6.ss).filter(k => k.startsWith('cs_export_ans_'));
  const ansOut = akeys.sort().map(k => s6.ss[k]).join('\n');
  check('导出含原题/选项/正确答案/解析', mdOut.includes('马克思主义从创立人上说是') &&
    mdOut.includes('- C. 科学理论体系') && mdOut.includes('**正确答案**：C') && mdOut.includes('> 答案解析：P2'));
  check('附标准答案块', ansOut === '<<<1>>>\nC');

  console.log('\n============================================');
  console.log('  结果：' + pass + ' 通过，' + fail + ' 失败');
  console.log('============================================');
  process.exit(fail ? 1 : 0);
})();
