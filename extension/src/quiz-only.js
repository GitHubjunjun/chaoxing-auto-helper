// ==UserScript==
// @name         学习通自动学习助手
// @namespace    https://github.com/GitHubjunjun/chaoxing-auto-helper
// @version      2.2.0
// @description  学习通作业/章节测验手动答案填涂（含 iframe 内测验）：点「开始作答」或 CS.start() 才执行；逐题核对报一致率；支持严格 <<<题号>>> 块答案解析、含图 Markdown 导出；不自动运行、不自动提交、无答题 API
// @author       ljj
// @license      MIT
// @match        *://*.chaoxing.com/*
// @match        *://*.edu.cn/*
// @grant        GM_getValue
// @grant        GM_setValue
// @updateURL    https://raw.githubusercontent.com/GitHubjunjun/chaoxing-auto-helper/main/userscript/chaoxing-auto-helper.meta.js
// @downloadURL  https://raw.githubusercontent.com/GitHubjunjun/chaoxing-auto-helper/main/userscript/chaoxing-auto-helper.user.js
// @run-at       document-idle
// ==/UserScript==

/**
 * 学习通做题助手（纯手动答案版）
 *
 * 只做一件事：把面板里粘贴的答案按题号填进当前页，然后由用户自己提交。
 * 没有答题 API、没有截图解题、没有视频刷课、没有任务队列、没有自动提交。
 *
 * 每个匹配的 frame 都注入一份；谁的本文档里有题目谁负责填。
 * 配置与作答信号走 GM 存储，跨子帧（含跨域 iframe）共享。
 */
(function () {
  'use strict';

  if (window.__CS_QUIZ_BOOTED__) return;
  window.__CS_QUIZ_BOOTED__ = true;

  const IS_TOP = (() => {
    try { return window.top === window.self; } catch { return false; }
  })();

  const TAG = '[学习通做题助手]';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const qAll = s => { try { return [...document.querySelectorAll(s)]; } catch { return []; } };
  const log = (...a) => console.log(TAG, ...a);

  const store = {
    get(k, d) { try { return GM_getValue(k, d); } catch { return d; } },
    set(k, v) { try { GM_setValue(k, v); } catch { /* ignore */ } }
  };

  /* ============================================================
   * 1. 答案解析（严格 <<<题号>>> 块格式 / JSON）
   * ============================================================ */

  /**
   * 严格答案解析：只接受 <<<题号>>> 块格式或 JSON。
   * 块内任意多行原文照收，绝不按行拆分、绝不截断；块外非空文本一律报错。
   */
  function parseAnswers(text) {
    const res = { answers: [], errors: [], total: 0 };
    const raw = String(text || '').trim();
    if (!raw) return res;

    // 1) JSON：严格 JSON，答案原样保留
    let json = null;
    try { json = JSON.parse(raw); } catch { json = null; }
    if (json) {
      const list = Array.isArray(json) ? json
                 : Array.isArray(json.answers) ? json.answers : null;
      if (list) {
        for (const a of list) {
          if (!a || a.num == null) continue;
          const vals = (Array.isArray(a.answer) ? a.answer : [a.answer])
            .map(v => String(v == null ? '' : v).trim()).filter(Boolean);
          if (!vals.length) { res.errors.push('第' + a.num + '题无答案值'); continue; }
          const t = ['single', 'multi', 'judge', 'fill'].includes(a.type) ? a.type : null;
          res.answers.push({ num: String(a.num).trim(), type: t, answer: vals });
          res.total++;
        }
        return res;
      }
    }

    // 2) 严格块格式 <<<题号>>>
    const seen = new Map();
    let cur = null;
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^<<<(\d+)>>>[ \t]*$/);
      if (m) {
        cur = m[1].trim();
        seen.set(cur, []);
        continue;
      }
      if (cur === null) {
        if (line.trim()) res.errors.push('块外多余文本：' + line.trim().slice(0, 40));
      } else seen.get(cur).push(line);
    }
    if (!seen.size) {
      res.errors.push('未找到 <<<题号>>> 块标记');
      return res;
    }
    for (const [num, arr] of seen) {
      const val = arr.join('\n').trim();
      if (!val) { res.errors.push('第' + num + '题答案为空'); continue; }
      res.answers.push({ num, type: null, answer: [val] });
      res.total++;
    }
    return res;
  }

  /* ============================================================
   * 2. 抓题（沿用实测通过的选择器）
   * ============================================================ */

  function hasQuiz() {
    return ['.TiMu', '.questionLi', '.mark_item', '.singleQuesId', '.Py-mian1', '.zquestions', '.aiAreaContent']
      .some(s => qAll(s).length > 0);
  }

  /** 选项是否选中（覆盖作业页 / PC 章节测验 / 手机端测验） */
  function isOptChecked(el) {
    if (!el) return false;
    const span = el.querySelector?.('.num_option, .num_option_dx, .answer_p');
    const cls = String(el.className || '') + ' ' + String(span?.className || '');
    return /check_answer|cur|active|selected|checked/i.test(cls)
        || /^(true|1)$/i.test(String(el.getAttribute?.('aria-label') || ''))
        || /^(true|1)$/i.test(String(el.getAttribute?.('aria-checked') || ''))
        || /^(true|1)$/i.test(String(el.getAttribute?.('aria-pressed') || ''));
  }

  function judgeType(text, qEl) {
    if (qEl) {
      const at = qEl.querySelector('input[id^="answertype"]');
      const av = at ? String(at.value || '').trim() : '';
      if (av === '0') return 'single';
      if (av === '1') return 'multi';
      if (av === '2') return 'fill';
      if (av === '3') return 'judge';
    }
    // 手机端章节测验（/work/phone/work）
    if (qEl) {
      if (qEl.querySelector('.answerList.singleChoice li')) return 'single';
      if (qEl.querySelector('.answerList.multiChoice li')) return 'multi';
      if (qEl.querySelector('.answerList.panduan li')) return 'judge';
      if (qEl.querySelector('.blankList2 input, textarea[name^="answer"]')) return 'fill';
    }
    if (qEl) {
      const firstLi = qEl.querySelector('.Zy_ulTop li');
      const qtype = firstLi?.getAttribute('qtype');
      if (qtype === '1') return 'multi';
      if (qtype === '0') return 'single';
      if (qtype === '3') return 'judge';
      // PC 端章节测验（.CeYan .TiMu）
      if (firstLi?.querySelector('input[type="checkbox"]')) return 'multi';
      if (firstLi?.querySelector('[val-param]')) return 'judge';
      if (qEl.querySelector('.Zy_ulTk .XztiHover1')) return 'fill';
      if (qEl.querySelector('input[name^="tiankongsize"]') ||
          qEl.querySelector('textarea[name^="answerEditor"]') ||
          qEl.querySelector('.blankItemDiv')) return 'fill';
    }
    if (/【单选题】|单选题|\[单选题\]/.test(text)) return 'single';
    if (/【多选题】|多选题|\[多选题\]/.test(text)) return 'multi';
    if (/【判断题】|判断题|\[判断题\]/.test(text)) return 'judge';
    if (/【填空题】|填空题|\[填空题\]/.test(text)) return 'fill';
    return 'unknown';
  }

  /** 从 "A. 选项文字" / "(A)..." 提取字母 */
  function optionLetterFromText(txt) {
    const m = String(txt || '').replace(/\s+/g, ' ').trim()
      .match(/^\s*(?:\(?([A-Za-z])\)?|[（(]([A-Za-z])[）)])\s*[.、．）)\s:]?/);
    return m ? (m[1] || m[2]).toUpperCase() : '';
  }

  /** 学习通反爬字体还原：解析内嵌 WOFF → 字形路径哈希查表 → 逐文本节点替换 */
  let _fontCache = null;
  async function decryptSecretFont(doc) {
    const root = doc || document;
    const T = (typeof Typr !== 'undefined' ? Typr : window.Typr);
    const md5Fn = (typeof md5 !== 'undefined' ? md5 : window.md5);
    const table = (typeof __CS_FONT_TABLE !== 'undefined' ? __CS_FONT_TABLE : null);
    if (!T || !T.U || !md5Fn || !table) return 0;
    if (!root.querySelectorAll('.font-cxsecret').length) return 0;

    // 从 @font-face 样式中取 WOFF base64
    let b64 = '';
    for (const st of root.querySelectorAll('style')) {
      const css = st.textContent || '';
      if (!css.includes('font-cxsecret')) continue;
      const hit = css.match(/base64,\s*([A-Za-z0-9+/=]+)/);
      if (hit) { b64 = hit[1]; break; }
    }
    if (!b64) return 0;

    try {
      // 同一字体只解析一次
      if (!_fontCache || _fontCache.key !== b64) {
        const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
        const parsed = T.parse(bytes);
        if (!parsed || !parsed.length) return 0;
        _fontCache = { key: b64, font: parsed[0] };
      }
      const font = _fontCache.font;

      // 收集密文码位，按字形轮廓哈希建映射
      const codes = new Set();
      for (const el of root.querySelectorAll('.font-cxsecret')) {
        for (const ch of el.textContent || '') {
          const cp = ch.codePointAt(0);
          if (cp >= 0x4E00 && cp <= 0x9FA5) codes.add(cp);
        }
      }
      const dict = new Map();
      for (const cp of codes) {
        const glyph = T.U.codeToGlyph(font, cp);
        const outline = glyph && T.U.glyphToPath(font, glyph);
        if (!outline) continue;
        const digest = md5Fn(JSON.stringify(outline));
        const real = digest && table[digest.slice(-8)];
        if (real != null) dict.set(String.fromCodePoint(cp), String.fromCodePoint(real));
      }
      if (!dict.size) return 0;

      // 逐文本节点原地替换，避免重写 innerHTML 破坏节点与事件
      let replaced = 0;
      for (const el of root.querySelectorAll('.font-cxsecret')) {
        for (const node of [...el.childNodes]) {
          if (node.nodeType !== 3) continue;
          const oldText = node.nodeValue || '';
          let next = '';
          for (const ch of oldText) {
            const real = dict.get(ch);
            if (real) { next += real; replaced++; }
            else next += ch;
          }
          if (next !== oldText) node.nodeValue = next;
        }
        el.classList.remove('font-cxsecret');
      }
      log('字体解密完成，还原 ' + dict.size + ' 种字符 / ' + replaced + ' 处');
      return replaced;
    } catch (e) { log('字体解密失败', e?.message); return 0; }
  }

  function scrapeQuiz() {
    const cand = [
      qAll('.questionLi'), qAll('.singleQuesId'), qAll('.TiMu'),
      qAll('.zquestions .Py-mian1'), qAll('.Py-mian1'),
      qAll('.aiAreaContent')   // 已提交作业详情页
    ];
    const boxes = cand.reduce((best, cur) => cur.length > best.length ? cur : best, []);
    if (!boxes.length) return { ok: false, questions: [] };

    const questions = [];
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const numEl = b.querySelector('.Zy_TItle > i');
      const markText = (b.querySelector('.mark_name')?.innerText || '').trim();
      const phoneTitle = (b.querySelector('.Py-m1-title')?.innerText || '').trim();
      const num = (numEl?.innerText || '').trim()
               || (markText.match(/^\s*(\d+)/) || [])[1]
               || (phoneTitle.match(/^\s*(\d+)/) || [])[1]
               || b.getAttribute('data')
               || String(i + 1);

      const titleEl = b.querySelector('.Zy_TItle .font-cxsecret')
                   || b.querySelector('.Zy_TItle .fontLabel')
                   || b.querySelector('.Zy_TItle')
                   || b.querySelector('.mark_name .qtContent')
                   || b.querySelector('.mark_name')
                   || b.querySelector('.Py-m1-title');
      const rawTitle = (titleEl?.innerText || '').replace(/\s+/g, ' ').trim();
      const typeText = (b.querySelector('.newZy_TItle')?.innerText || '').trim()
                    || b.querySelector('h3.mark_name')?.innerText || ''
                    || b.getAttribute('typename') || '';
      const type = judgeType(typeText + ' ' + rawTitle, b);

      const firstLi = b.querySelector('.Zy_ulTop li') || b.querySelector('.answerBg')
                   || b.querySelector('.answerList li');
      const qid = firstLi?.getAttribute('qid')
               || b.querySelector('[data-itemid]')?.getAttribute('data-itemid')
               || b.getAttribute('data')
               || b.querySelector('input[id^="answertype"]')?.id?.replace('answertype', '')
               || '';

      const options = [];
      const spanSel = type === 'multi' ? '.num_option_dx' : '.num_option';

      // 手机端测验：.answerList.singleChoice / multiChoice / panduan li
      const phoneSel = type === 'multi' ? '.answerList.multiChoice li'
                     : type === 'single' ? '.answerList.singleChoice li'
                     : type === 'judge' ? '.answerList.panduan li' : '';
      if (phoneSel) {
        for (const li of b.querySelectorAll(phoneSel)) {
          const txt = (li.innerText || '').replace(/\s+/g, ' ').trim();
          const vp = String(li.getAttribute('val-param') || li.querySelector('[val-param]')?.getAttribute('val-param') || '').toLowerCase();
          const letter = optionLetterFromText(txt);
          options.push({
            value: type === 'judge' ? vp : (letter || vp),
            letter: type === 'judge' ? (vp === 'true' ? '对' : '错') : letter,
            text: txt, qid: li.getAttribute('qid') || qid,
            checked: isOptChecked(li), el: li
          });
        }
      }

      // 已提交作业详情页：ul.mark_letter.qtDetail > li
      if (!options.length) {
        for (const li of b.querySelectorAll('ul.mark_letter.qtDetail > li')) {
          const txt = (li.innerText || '').replace(/\s+/g, ' ').trim();
          const letter = optionLetterFromText(txt);
          options.push({
            value: letter, letter, text: txt, qid: '',
            checked: false, el: li
          });
        }
      }

      // 作业页 / PC 章节测验：.Zy_ulTop li
      if (!options.length) {
        for (const li of b.querySelectorAll('.Zy_ulTop li')) {
          const span = li.querySelector(spanSel) || li.querySelector('.num_option_dx') || li.querySelector('.num_option');
          const txt = (li.querySelector('a.after')?.innerText || li.querySelector('a')?.innerText || li.innerText || '').replace(/\s+/g, ' ').trim();
          const vp = String(span?.getAttribute('val-param') || li.getAttribute('val-param') || '').toLowerCase();
          const val = span?.getAttribute('data')
                   || (vp === 'true' || vp === 'false' ? vp : '')
                   || optionLetterFromText(txt)
                   || (span?.innerText || '').trim();
          options.push({
            value: val,
            letter: vp ? (vp === 'true' ? '对' : '错') : ((span?.innerText || '').trim() || optionLetterFromText(txt)),
            text: txt, qid: li.getAttribute('qid') || qid,
            checked: isOptChecked(li), el: li
          });
        }
      }
      if (!options.length) {
        for (const el of b.querySelectorAll('.answerBg, .answerBg-checkbox')) {
          const span = el.querySelector('.num_option_dx, .num_option');
          options.push({
            value: span?.getAttribute('data') || '',
            letter: (span?.innerText || '').trim(),
            text: (el.querySelector('.answer_p')?.innerText || '').replace(/\s+/g, ' ').trim(),
            qid: el.getAttribute('qid') || qid,
            checked: isOptChecked(el), el
          });
        }
      }
      if (!options.length) {
        for (const el of b.querySelectorAll('.before-after, .before-after-checkbox, .stem_answer .answer_p')) {
          const txt = (el.innerText || '').replace(/\s+/g, ' ').trim();
          const vp = String(el.getAttribute('val-param') || el.querySelector('[val-param]')?.getAttribute('val-param') || '').toLowerCase();
          const letter = optionLetterFromText(txt);
          options.push({
            value: vp || letter || txt.slice(0, 30),
            letter: vp ? (vp === 'true' ? '对' : '错') : letter,
            text: txt, qid: b.getAttribute('data') || '',
            checked: isOptChecked(el), el
          });
        }
      }

      const fillAreas = [...b.querySelectorAll(
        'textarea[name^="answerEditor"], .blankItemDiv textarea, .Zy_ulTk textarea, ' +
        '.blankList2 input, textarea[name^="answer"], .Zy_ulTk .XztiHover1 textarea, ' +
        '.stem_answer .Answer .divText .textDIV textarea, .subEditor textarea'
      )];
      const blankCount = +(b.querySelector('input[name^="tiankongsize"]')?.value
        || b.querySelectorAll('.blankItemDiv, .blankList2 input').length || 0);

      const rightAnswer = (b.querySelector('.rightAnswerContent')?.innerText || '').trim();
      const studentAnswer = (b.querySelector('.stuAnswerContent')?.innerText || '').trim();
      const analysis = (b.querySelector('.qtAnalysis')?.innerText || '').trim();

      questions.push({ index: i + 1, num, type, qtype: firstLi?.getAttribute('qtype') || '', qid,
        title: rawTitle, titleEl, options, fillAreas, blankCount,
        rightAnswer, studentAnswer, analysis, el: b });
    }
    return { ok: true, questions };
  }

  /* ============================================================
   * 3. 填题（先清空已选再点目标，保证覆盖有效；绝不提交）
   * ============================================================ */

  async function fillAnswers(questions, answers, force, token, onProgress) {
    const byNum = new Map();
    for (const a of answers || []) {
      if (a && a.num != null) byNum.set(String(a.num).trim(), a);
      if (a && a.index != null) byNum.set(String(a.index).trim(), a);
    }
    const report = [];
    const stale = () => token != null && token !== activeRun;

    for (let qi = 0; qi < questions.length; qi++) {
      if (stale()) return report;
      const q = questions[qi];
      let ans = byNum.get(String(q.num).trim()) || byNum.get(String(q.index).trim());
      if (!ans) {
        report.push({ num: q.num, ok: false, safe: false, reason: '无对应答案', type: q.type });
        continue;
      }

      // 覆盖答案关闭时，跳过已有作答的题目（选择/判断/填空都算）
      if (!force) {
        const hiddenAns = q.qid ? document.getElementById('answer' + q.qid) : null;
        const already = q.options.some(o => o.checked) ||
          !!(hiddenAns && String(hiddenAns.value || '').trim()) ||
          (q.fillAreas || []).some(ta => String(ta.value || '').trim());
        if (already) {
          report.push({ num: q.num, ok: true, safe: true, skipped: true, type: q.type });
          continue;
        }
      }

      let vals = Array.isArray(ans.answer) ? ans.answer : [ans.answer];
      vals = vals.filter(v => v != null && String(v).trim() !== '').map(v => String(v).trim());

      try {
        if (q.type === 'single' || q.type === 'multi' || q.type === 'judge') {
          let wants;
          if (q.type === 'judge') {
            wants = vals.map(v => {
              const s = v.toUpperCase();
              if (/^(对|正确|TRUE|T|A|√|是)$/.test(s)) return 'true';
              if (/^(错|错误|FALSE|F|B|×|否)$/.test(s)) return 'false';
              return s.toLowerCase();
            });
          } else {
            wants = vals.map(v => {
              const letters = String(v).trim().toUpperCase().match(/[A-Z]/g);
              return letters ? letters.join('') : String(v).trim().toUpperCase();
            }).join('').split('');
          }

          // 先清空已选（点两次会取消选中，不能跳过）
          for (const o of q.options) {
            if (stale()) return report;
            if (!o.checked) continue;
            try { o.el.click(); } catch { /* ignore */ }
          }

          let clicked = 0;
          for (const want of wants) {
            if (stale()) return report;
            const target = q.options.find(o => {
              const ov = String(o.value || '').toLowerCase();
              const ol = String(o.letter || '').toUpperCase();
              return ov === String(want).toLowerCase() || ol === String(want).toUpperCase();
            });
            if (!target) { log('找不到选项: ' + want); continue; }
            try { target.el.click(); clicked++; }
            catch (e) { log('点击选项失败', e?.message); }
          }

          // 点击后立刻回读核对（学习通 onclick 同步更新 answer<qid> 隐藏域）
          if (stale()) return report;
          const hiddenAns = q.qid ? document.getElementById('answer' + q.qid) : null;
          const gotValue = hiddenAns ? String(hiddenAns.value || '') : '(无隐藏域)';
          const expected = q.type === 'judge' ? wants[0] : wants.join('');
          const checkedNow = q.options.filter(o => isOptChecked(o.el));
          let safe = false, safeReason = '';
          if (q.type === 'judge') {
            const hv = gotValue.toLowerCase();
            safe = hiddenAns ? hv === String(expected).toLowerCase()
              : checkedNow.some(o => String(o.value || '').toLowerCase() === String(expected).toLowerCase()
                  || (expected === 'true' ? /对|正确/.test(o.letter) : /错|错误/.test(o.letter)));
            if (!safe) safeReason = '判断题答案未写入（' + gotValue + '）';
          } else {
            const norm = v => String(v || '').toUpperCase().replace(/[^A-Z]/g, '').split('').sort().join('');
            const wantLetters = wants.map(w => String(w).toUpperCase());
            safe = checkedNow.length > 0 && (
              (hiddenAns && norm(gotValue) === norm(wantLetters.join('')))
              || checkedNow.length === wantLetters.length
            );
            if (!safe) safeReason = '选项未选中或与答案不符（隐藏域=' + gotValue + '）';
          }
          report.push({
            num: q.num, ok: clicked > 0 || checkedNow.length > 0, safe, safeReason,
            type: q.type, filled: wants.join(''), total: q.options.length
          });

        } else if (q.type === 'fill') {
          let filled = 0;
          // UEditor 会把 textarea 内容当 HTML 解析，<minAVC 等会被当标签吞掉 → 先转义
          const escHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          const toRich = s => escHtml(s).replace(/\r?\n/g, '<br>');
          const areas = q.fillAreas || [];
          for (let k = 0; k < areas.length && k < vals.length; k++) {
            if (stale()) return report;
            const ta = areas[k];
            if (!ta) continue;
            try {
              ta.value = toRich(vals[k]);
              ta.dispatchEvent(new Event('input', { bubbles: true }));
              ta.dispatchEvent(new Event('change', { bubbles: true }));
              filled++;
            } catch (e) { log('填 textarea 失败', e?.message); }
          }
          // 隐藏域写原文（提交依据，绕开富文本过滤）
          try {
            for (const inp of q.el.querySelectorAll('input[type="hidden"]')) {
              if (/^answertype|^answercheck/.test(inp.id || '')) continue;
              if (vals.length) {
                inp.value = vals[0];
                inp.dispatchEvent(new Event('change', { bubbles: true }));
              }
            }
          } catch { /* ignore */ }
          try {
            const iframes = [...q.el.querySelectorAll('.edui-editor iframe')];
            for (let idx = 0; idx < iframes.length && idx < vals.length; idx++) {
              const fr = iframes[idx];
              let d = null;
              try { d = fr.contentDocument || fr.contentWindow.document; } catch { d = null; }
              if (!d || !d.body) continue;
              d.body.innerHTML = '<p>' + toRich(vals[idx]) + '</p>';
              const win = d.defaultView || window;
              d.body.dispatchEvent(new win.Event('input', { bubbles: true }));
              d.body.dispatchEvent(new win.Event('keyup', { bubbles: true }));
            }
          } catch { /* ignore */ }
          try {
            const blanks = q.el.querySelectorAll('.blankItemDiv');
            for (let k = 0; k < blanks.length && k < vals.length; k++) {
              const bd = blanks[k];
              const inp = bd.querySelector('.InpDIV');
              if (inp) { inp.innerHTML = '<p>' + toRich(vals[k]) + '</p>'; filled++; }
              const ta = bd.querySelector('textarea');
              if (ta && !ta.value) { ta.value = toRich(vals[k]); filled++; }
              const fr = bd.querySelector('iframe');
              if (fr) {
                let d = null;
                try { d = fr.contentDocument || fr.contentWindow.document; } catch { d = null; }
                const p = d?.body ? (d.body.querySelector('p') || d.body) : null;
                if (p) { p.innerHTML = toRich(vals[k]); filled++; }
              }
            }
          } catch { /* ignore */ }
          let safe = false, safeReason = '';
          try {
            const normText = s => String(s || '').replace(/<br\s*\/?>/gi, '\n')
              .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
              .replace(/\s+/g, '');
            const values = [...(q.fillAreas || [])].map(ta => String(ta.value || '').trim());
            const iframeTexts = [];
            for (const fr of q.el.querySelectorAll('.edui-editor iframe, .blankItemDiv iframe')) {
              try { iframeTexts.push(String(fr.contentDocument?.body?.innerText || '').trim()); } catch { /* ignore */ }
            }
            const inpTexts = [...q.el.querySelectorAll('.blankItemDiv .InpDIV')].map(e => String(e.innerText || '').trim());
            const blob = normText(values.concat(iframeTexts, inpTexts).join(' '));
            safe = vals.length > 0 && vals.every(v => {
              const n = normText(v);
              return n && blob.includes(n);
            });
            if (!safe) safeReason = '答案未写入输入区';
          } catch { safe = filled > 0; if (!safe) safeReason = '无法校验输入区'; }
          report.push({ num: q.num, ok: filled > 0, safe, safeReason, type: 'fill', filled, need: vals.length });
        } else {
          report.push({ num: q.num, ok: false, safe: false, reason: '无法识别题型: ' + q.type });
        }
      } catch (e) {
        report.push({ num: q.num, ok: false, safe: false, reason: e?.message });
      }
      if ((qi + 1) % 5 === 0) await sleep(8);   // 每 5 题让出一次事件循环，防页面卡死
      if (onProgress && (qi + 1) % 10 === 0) onProgress(report, questions.length);
    }
    log('填答完成: ' + report.filter(r => r.ok).length + '/' + report.length);
    return report;
  }

  /* ============================================================
   * 4. 作答调度（仅当前页显式触发；点开始即中断上一轮）
   * ============================================================ */

  let activeRun = 0;   // 每次 start() 递增，旧轮次在下一个点击间隙立即退出

  function setStatus(text) {
    if (IS_TOP) {
      const el = document.querySelector('#cs-status');
      if (el && el.textContent !== text) el.textContent = text;
    } else {
      // 子帧没有面板，通过同标签页 sessionStorage 把状态回传给顶层
      try {
        sessionStorage.setItem('cs_status', JSON.stringify({ sig: Date.now() + '-' + Math.random(), text }));
      } catch { /* ignore */ }
    }
  }

  function watchSubStatus() {
    if (!IS_TOP) return;
    let last = '';
    setInterval(() => {
      try {
        const raw = sessionStorage.getItem('cs_status');
        if (!raw || raw === last) return;
        last = raw;
        const st = JSON.parse(raw);
        if (st && st.text) {
          const el = document.querySelector('#cs-status');
          if (el) el.textContent = st.text;
        }
      } catch { /* ignore */ }
    }, 300);
  }

  async function runQuiz(token, answersOverride, forceOverride) {
    if (!hasQuiz()) return { ok: false, reason: '本页无题目' };
    await decryptSecretFont();
    const scraped = scrapeQuiz();
    if (!scraped.ok || !scraped.questions.length) return { ok: false, reason: '本页无题目' };

    const ta = IS_TOP ? document.querySelector('#cs-manual-answers') : null;
    const text = answersOverride || String(store.get('csManual', '') || '').trim() || (ta ? ta.value.trim() : '');
    if (!text) { setStatus('⚠ 答案框为空，请先粘贴答案'); return { ok: false, reason: '答案为空' }; }
    const parsed = parseAnswers(text);
    if (!parsed.answers.length) {
      setStatus('⚠ 答案格式不对，请检查（如 1.C）');
      return { ok: false, reason: '答案格式不对' };
    }
    const force = forceOverride != null ? forceOverride : (store.get('csForce', true) !== false);
    if (token !== activeRun) return { ok: false, reason: '已取消' };

    let report;
    try {
      report = await fillAnswers(scraped.questions, parsed.answers, force, token, (done, total) => {
        const ok = done.filter(r => r.safe && !r.skipped).length;
        setStatus('⏳ 作答中 ' + done.length + '/' + total + ' · 核对通过 ' + ok);
      });
    } catch (e) {
      setStatus('❌ 作答异常：' + (e?.message || e));
      return { ok: false, reason: '作答异常：' + (e?.message || e) };
    }
    if (token !== activeRun) return { ok: false, reason: '已取消' };
    const filled = report.filter(r => r.ok && !r.skipped).length;
    const skipped = report.filter(r => r.skipped).length;
    const checked = report.filter(r => !r.skipped);
    const verified = checked.filter(r => r.safe).length;
    const accuracy = checked.length ? Math.round(verified / checked.length * 100) : 100;
    const bad = checked.filter(r => !r.safe).map(r => r.num);
    let msg = '✅ 已填写 ' + filled + '/' + report.length + ' 题 · 核对一致率 ' + accuracy + '% (' + verified + '/' + checked.length + ')';
    if (skipped) msg += ' · 跳过 ' + skipped + ' 题';
    if (bad.length) msg += ' · 未通过：第' + bad.slice(0, 10).join('、') + '题';
    msg += ' · 未自动提交 · v2.2.0';
    setStatus(msg);
    log('填写结果', report, { accuracy });
    return { ok: true, filled, skipped, total: report.length, verified, checked: checked.length, accuracy, unsafe: bad.length, report };
  }

  /** 同标签页指令通道（sessionStorage 按标签页隔离，同源所有帧共享，不跨标签） */
  let lastCmdSig = '';
  function readCmd() {
    try { return JSON.parse(sessionStorage.getItem('cs_cmd') || 'null'); }
    catch { return null; }
  }
  function writeCmd(cmd) {
    try { sessionStorage.setItem('cs_cmd', JSON.stringify(cmd)); } catch { /* ignore */ }
  }
  function watchCmd() {
    setInterval(() => {
      const cmd = readCmd();
      if (!cmd || !cmd.sig || cmd.sig === lastCmdSig) return;
      lastCmdSig = cmd.sig;
      const token = ++activeRun;
      runQuiz(token, cmd.answers, cmd.force).catch(e => log('指令作答异常', e?.message));
    }, 300);
  }

  /**
   * 显式开始作答（唯一入口，只作用于当前页面）
   * 面板「开始作答」按钮与 window.CS.start() 都走这里。
   * 可选参数：{ answers: '1.C\n2.A', force: true }
   * 再次点击立即递增令牌，上一轮在下一个点击间隙退出。
   */
  async function start(opts) {
    const o = opts || {};
    if (typeof o.answers === 'string') {
      const text = o.answers.trim();
      store.set('csManual', text);
      if (IS_TOP) {
        const ta = document.querySelector('#cs-manual-answers');
        if (ta) ta.value = text;
      }
    }
    if (typeof o.force === 'boolean') {
      store.set('csForce', o.force);
      store.set('csForceSet', true);
      if (IS_TOP) {
        const fa = document.querySelector('#cs-force-answer');
        if (fa) fa.checked = o.force;
      }
    }
    if (IS_TOP) {
      const ta = document.querySelector('#cs-manual-answers');
      const fa = document.querySelector('#cs-force-answer');
      const text = (ta ? ta.value : String(store.get('csManual', '') || '')).trim();
      if (text) store.set('csManual', text);
      store.set('csForce', fa ? fa.checked : true);
    }
    const token = ++activeRun;
    const text = String(store.get('csManual', '') || '').trim();
    const force = store.get('csForce', true) !== false;
    setStatus('⏳ 正在作答…');
    if (IS_TOP) {
      const sig = Date.now() + '-' + Math.random();
      lastCmdSig = sig;
      writeCmd({ sig, answers: text, force });
    }
    const res = await runQuiz(token, text, force);
    if (IS_TOP && !res.ok && res.reason === '本页无题目') {
      setTimeout(() => {
        const el = document.querySelector('#cs-status');
        if (el && el.textContent === '⏳ 正在作答…') setStatus('⚠ 子帧未响应，请刷新页面后重试');
      }, 8000);
    }
    return res;
  }

  /* ============================================================
   * 4b. 提取题目（同标签页所有帧，供复制）
   * ============================================================ */

  const TYPE_NAME = { single: '单选题', multi: '多选题', judge: '判断题', fill: '填空题' };

  /** 选项文字若自带 "A. " 前缀，去掉避免与导出字母重复 */
  function stripOptionLetter(text, letter) {
    if (!letter) return text;
    return String(text || '').replace(new RegExp('^' + letter + '\\s*[.、．）)\\s:：]+', 'i'), '').trim();
  }

  function formatQuestions(questions) {
    return questions.map(q => {
      const type = TYPE_NAME[q.type] || '题目';
      const lines = [q.num + '.[' + type + '] ' + q.title];
      if (q.type === 'judge' && !q.options.length) lines.push('A. 对', 'B. 错');
      else if (q.type === 'fill' && !q.options.length) lines.push('（' + (q.blankCount || 1) + ' 空）');
      else for (const o of q.options) lines.push((o.letter || o.value || '') + '. ' + stripOptionLetter(o.text, o.letter));
      if (q.rightAnswer) lines.push('正确答案：' + q.rightAnswer);
      if (q.analysis) lines.push('答案解析：' + q.analysis);
      return lines.join('\n');
    }).join('\n\n');
  }

  let extractTimer = null;
  function extractQuestions() {
    if (!IS_TOP) return;
    const sig = Date.now() + '-' + Math.random();
    try {
      sessionStorage.setItem('cs_extract_seq', '0');
      sessionStorage.removeItem('cs_extract_res_' + sig);
      sessionStorage.setItem('cs_extract_cmd', JSON.stringify({ sig }));
    } catch { /* ignore */ }
    const out = document.querySelector('#cs-extract-out');
    if (out) { out.style.display = 'none'; out.value = ''; }
    setStatus('⏳ 正在提取题目…');
    const t0 = Date.now();
    if (extractTimer) clearInterval(extractTimer);
    extractTimer = setInterval(() => {
      let chunks = [];
      try {
        const keys = [];
        for (let i = 0; i < sessionStorage.length; i++) {
          const k = sessionStorage.key(i);
          if (k && k.startsWith('cs_extract_res_' + sig + '_')) keys.push(k);
        }
        keys.sort();
        chunks = keys.map(k => sessionStorage.getItem(k) || '').filter(Boolean);
      } catch { /* ignore */ }
      if (Date.now() - t0 > 1200) {
        clearInterval(extractTimer); extractTimer = null;
        const text = chunks.join('\n\n');
        const box = document.querySelector('#cs-extract-out');
        if (box) {
          box.value = text || '未提取到题目（请确认页面题目已加载）';
          box.style.display = 'block';
          box.focus(); box.select();
        }
        setStatus(text ? '✅ 已提取题目，可从下方文本框复制' : '⚠ 未提取到题目');
        try { sessionStorage.removeItem('cs_extract_cmd'); } catch { /* ignore */ }
      }
    }, 200);
  }

  function watchExtract() {
    setInterval(async () => {
      let cmd;
      try { cmd = JSON.parse(sessionStorage.getItem('cs_extract_cmd') || 'null'); } catch { return; }
      if (!cmd || !cmd.sig) return;
      const key = 'cs_extract_done_' + cmd.sig;
      try { if (sessionStorage.getItem(key)) return; } catch { return; }
      if (!hasQuiz()) return;
      await decryptSecretFont();
      const scraped = scrapeQuiz();
      if (!scraped.ok || !scraped.questions.length) return;
      const text = formatQuestions(scraped.questions);
      try {
        const seq = (parseInt(sessionStorage.getItem('cs_extract_seq') || '0', 10) || 0) + 1;
        sessionStorage.setItem('cs_extract_seq', String(seq));
        sessionStorage.setItem('cs_extract_res_' + cmd.sig + '_' + String(seq).padStart(3, '0'), text);
        sessionStorage.setItem(key, '1');
      } catch { /* ignore */ }
    }, 300);
  }

  /* ============================================================
   * 4c. 导出 Markdown（含内联图片，自动取试卷标题命名）
   * ============================================================ */

  function quizTitle(doc) {
    const sels = ['.newTestTitle', '.testTit_name', '.testTit', '.Zr_title', 'h2', 'h1'];
    for (const s of sels) {
      for (const el of doc.querySelectorAll(s)) {
        const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (t && t.length <= 80 && !/^题量/.test(t) && !/^\d+$/.test(t)) return t;
      }
    }
    return String(doc.title || '学习通题目').replace(/\s+/g, ' ').trim();
  }

  /** 把节点内容转成 Markdown，<img> 就地内联成 ![图N](data:...) */
  async function nodeToMd(el, ctx, doc) {
    if (!el) return '';
    let out = '';
    for (const n of el.childNodes || []) {
      if (n.nodeType === 3) out += n.textContent || '';
      else if (n.nodeType === 1) {
        if (n.tagName === 'SCRIPT' || n.tagName === 'STYLE') continue;
        if (n.tagName === 'IMG') {
          const src = n.getAttribute('src') || '';
          if (src) out += '\n' + await imageToMd(src, ctx, doc) + '\n';
        } else if (n.tagName === 'BR') out += '\n';
        else out += await nodeToMd(n, ctx, doc);
      }
    }
    return out;
  }

  async function imageToMd(src, ctx, doc) {
    let abs = src;
    try { abs = new URL(src, doc.baseURI || location.href).href; } catch { /* ignore */ }
    if (ctx.cache[abs]) return ctx.cache[abs];
    const label = '图' + (++ctx.count);
    let target = abs;
    if (!abs.startsWith('data:')) {
      try {
        const resp = await fetch(abs);
        if (resp.ok) {
          const blob = await resp.blob();
          if (blob.size <= 2 * 1024 * 1024) {
            target = await new Promise((resolve, reject) => {
              const fr = new FileReader();
              fr.onload = () => resolve(fr.result);
              fr.onerror = reject;
              fr.readAsDataURL(blob);
            });
          }
        }
      } catch { /* 跨域或失败则保留链接 */ }
    }
    const md = '![' + label + '](' + target + ')';
    ctx.cache[abs] = md;
    return md;
  }

  async function buildMarkdown(questions, doc) {
    const ctx = { count: 0, cache: {} };
    const blocks = [];
    const answers = [];
    for (const q of questions) {
      const title = (await nodeToMd(q.titleEl || q.el, ctx, doc)).replace(/[ \t]+/g, ' ').trim();
      const lines = ['### ' + q.num + '. [' + (TYPE_NAME[q.type] || '题目') + ']', '', title || q.title, ''];
      if (q.options.length) {
        for (const o of q.options) {
          const text = (await nodeToMd(o.el, ctx, doc)).replace(/[ \t]+/g, ' ').trim();
          lines.push('- ' + (o.letter || o.value || '') + '. ' + stripOptionLetter(text || o.text, o.letter));
        }
      } else if (q.type === 'judge') lines.push('- A. 对', '- B. 错');
      else if (q.type === 'fill') lines.push('（' + (q.blankCount || 1) + ' 空）');
      if (q.rightAnswer) lines.push('', '**正确答案**：' + q.rightAnswer);
      if (q.analysis) lines.push('> 答案解析：' + q.analysis);
      if (q.rightAnswer) answers.push('<<<' + q.num + '>>>\n' + q.rightAnswer);
      blocks.push(lines.join('\n'));
    }
    return { body: blocks.join('\n\n'), answers: answers.join('\n'), images: ctx.count };
  }

  function safeFileName(s) {
    return String(s || '学习通题目').replace(/[\\/:*?"<>|\r\n\t]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || '学习通题目';
  }

  async function saveMarkdown(title, md) {
    const name = safeFileName(title) + '.md';
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    try {
      if (typeof window.showSaveFilePicker === 'function') {
        const handle = await window.showSaveFilePicker({
          suggestedName: name,
          types: [{ description: 'Markdown 文件', accept: { 'text/markdown': ['.md'] } }]
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return '✅ 已保存 ' + name;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return '⚠ 已取消保存';
    }
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url; a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
    return '✅ 已触发下载 ' + name;
  }

  let exportTimer = null;
  function exportMarkdown() {
    if (!IS_TOP) return;
    const sig = Date.now() + '-' + Math.random();
    try {
      sessionStorage.setItem('cs_export_seq', '0');
      sessionStorage.setItem('cs_export_title', quizTitle(document));
      sessionStorage.setItem('cs_export_cmd', JSON.stringify({ sig }));
    } catch { /* ignore */ }
    setStatus('⏳ 正在导出 Markdown（含图片）…');
    const t0 = Date.now();
    let lastChange = t0, lastCount = -1;
    if (exportTimer) clearInterval(exportTimer);
    exportTimer = setInterval(async () => {
      let chunks = [], answerChunks = [], title = '学习通题目';
      try {
        const keys = [], ansKeys = [];
        for (let i = 0; i < sessionStorage.length; i++) {
          const k = sessionStorage.key(i);
          if (k && k.startsWith('cs_export_res_' + sig + '_')) keys.push(k);
          if (k && k.startsWith('cs_export_ans_' + sig + '_')) ansKeys.push(k);
        }
        keys.sort(); ansKeys.sort();
        chunks = keys.map(k => sessionStorage.getItem(k) || '').filter(Boolean);
        answerChunks = ansKeys.map(k => sessionStorage.getItem(k) || '').filter(Boolean);
        title = sessionStorage.getItem('cs_export_title') || title;
      } catch { /* ignore */ }
      if (chunks.length !== lastCount) { lastCount = chunks.length; lastChange = Date.now(); }
      if (chunks.length && (Date.now() - lastChange > 800 || Date.now() - t0 > 20000)) {
        clearInterval(exportTimer); exportTimer = null;
        const now = new Date();
        const stamp = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0') + ' ' + String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
        const answers = answerChunks.join('\n');
        const ansSection = answers ? '\n\n---\n\n## 标准答案（<<<题号>>> 块格式）\n\n' + answers + '\n' : '';
        const md = '# ' + title + '\n\n> 提取时间：' + stamp + '\n\n' + chunks.join('\n\n') + ansSection + '\n';
        const box = document.querySelector('#cs-extract-out');
        if (box) { box.value = md; box.style.display = 'block'; }
        const msg = await saveMarkdown(title, md);
        setStatus(msg);
        try {
          sessionStorage.removeItem('cs_export_cmd');
          sessionStorage.removeItem('cs_export_title');
        } catch { /* ignore */ }
      } else if (Date.now() - t0 > 20000) {
        clearInterval(exportTimer); exportTimer = null;
        setStatus('⚠ 导出超时，未找到题目');
        try { sessionStorage.removeItem('cs_export_cmd'); } catch { /* ignore */ }
      }
    }, 300);
  }

  function watchExport() {
    setInterval(async () => {
      let cmd;
      try { cmd = JSON.parse(sessionStorage.getItem('cs_export_cmd') || 'null'); } catch { return; }
      if (!cmd || !cmd.sig) return;
      const key = 'cs_export_done_' + cmd.sig;
      try { if (sessionStorage.getItem(key)) return; } catch { return; }
      if (!hasQuiz()) return;
      await decryptSecretFont();
      const scraped = scrapeQuiz();
      if (!scraped.ok || !scraped.questions.length) return;
      const doc = scraped.questions[0].el.ownerDocument || document;
      const t = quizTitle(doc);
      try { if (IS_TOP) sessionStorage.setItem('cs_export_title', t); } catch { /* ignore */ }
      const { body, answers } = await buildMarkdown(scraped.questions, doc);
      try {
        const seq = (parseInt(sessionStorage.getItem('cs_export_seq') || '0', 10) || 0) + 1;
        const tag = String(seq).padStart(3, '0');
        sessionStorage.setItem('cs_export_seq', String(seq));
        sessionStorage.setItem('cs_export_res_' + cmd.sig + '_' + tag, body);
        if (answers) sessionStorage.setItem('cs_export_ans_' + cmd.sig + '_' + tag, answers);
        sessionStorage.setItem(key, '1');
      } catch { /* ignore */ }
    }, 300);
  }

  /* ============================================================
   * 5. 面板（仅顶层；保留原 DOM id）
   * ============================================================ */

  function buildCss() {
    return `
    #cs-panel{position:fixed;right:18px;bottom:18px;z-index:2147483647;
      background:#fff;border:1px solid #e4e7ed;border-radius:12px;
      box-shadow:0 8px 28px rgba(0,0,0,.14);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;
      width:330px;overflow:hidden;color:#303133;box-sizing:border-box}
    #cs-panel.cs-collapsed .cs-body{display:none}
    #cs-panel.cs-collapsed{width:auto}
    #cs-panel .cs-head{padding:10px 12px;cursor:move;display:flex;
      justify-content:space-between;align-items:center;user-select:none;
      border-bottom:1px solid #e4e7ed}
    #cs-panel .cs-title{font-size:15px;font-weight:600;color:#409eff}
    #cs-panel .cs-min{cursor:pointer;color:#909399;padding:0 6px;font-size:14px}
    #cs-panel .cs-body{padding:10px 12px 12px}
    #cs-panel .cs-manual label{display:block;font-size:13px;color:#606266;margin-bottom:5px}
    #cs-panel textarea.cs-manual-input{width:100%;box-sizing:border-box;height:110px;
      resize:vertical;border:1px solid #dcdfe6;border-radius:6px;padding:6px 8px;
      font-size:13px;line-height:1.5;color:#303133;background:#fff;
      font-family:inherit;outline:none}
    #cs-panel textarea.cs-manual-input:focus{border-color:#409eff}
    #cs-panel .cs-manual-opts{display:flex;align-items:center;justify-content:space-between;
      margin-top:8px;font-size:13px;color:#606266}
    #cs-panel .cs-switch{position:relative;display:inline-block;width:40px;height:22px}
    #cs-panel .cs-switch input{opacity:0;width:0;height:0}
    #cs-panel .cs-switch .track{position:absolute;inset:0;background:#dcdfe6;
      border-radius:11px;transition:.2s;cursor:pointer}
    #cs-panel .cs-switch .track:before{content:"";position:absolute;width:18px;height:18px;
      left:2px;top:2px;background:#fff;border-radius:50%;transition:.2s;
      box-shadow:0 1px 3px rgba(0,0,0,.2)}
    #cs-panel .cs-switch input:checked + .track{background:#409eff}
    #cs-panel .cs-switch input:checked + .track:before{transform:translateX(18px)}
    #cs-panel .cs-btns2{display:flex;gap:6px;margin-top:10px}
    #cs-panel .cs-quizbtn,#cs-panel .cs-exbtn,#cs-panel .cs-mdbtn{flex:1;height:34px;
      box-sizing:border-box;border:1px solid #dcdfe6;border-radius:6px;cursor:pointer;
      font-size:12px;font-weight:600;font-family:inherit;background:#ecf5ff;color:#409eff;
      padding:0 2px;white-space:nowrap}
    #cs-panel .cs-exbtn{background:#f5f7fa;color:#606266;font-weight:500}
    #cs-panel .cs-mdbtn{background:#f0f9eb;color:#67c23a}
    #cs-panel .cs-quizbtn:hover,#cs-panel .cs-exbtn:hover{filter:brightness(.97)}
    #cs-panel textarea.cs-extract-out{display:none;width:100%;box-sizing:border-box;
      height:180px;margin-top:8px;resize:vertical;border:1px solid #dcdfe6;
      border-radius:6px;padding:6px 8px;font-size:12px;line-height:1.5;
      color:#303133;background:#fafafa;font-family:inherit;outline:none}
    #cs-panel .cs-status{margin-top:10px;padding-top:9px;border-top:1px solid #e4e7ed;
      font-size:13px;color:#606266;word-break:break-all;line-height:1.5}
    `;
  }

  function mountPanel() {
    if (!IS_TOP || !document.body) return null;
    const old = document.getElementById('cs-panel');
    if (old) return old;

    if (!document.getElementById('cs-panel-style')) {
      const style = document.createElement('style');
      style.id = 'cs-panel-style';
      style.textContent = buildCss();
      document.documentElement.appendChild(style);
    }

    const box = document.createElement('div');
    box.id = 'cs-panel';
    box.innerHTML = `
      <div class="cs-head">
        <span class="cs-title">学习通做题助手</span>
        <span class="cs-min" title="折叠">—</span>
      </div>
      <div class="cs-body">
        <div class="cs-manual">
          <label for="cs-manual-answers">答案（每行一题，如 1.C / 13.BCD / 24.错）</label>
          <textarea class="cs-manual-input" id="cs-manual-answers" spellcheck="false"
            placeholder="1.C&#10;2.A&#10;13.BCD&#10;24.错"></textarea>
          <div class="cs-manual-opts"><span title="开：覆盖已答题重新填；关：跳过已有答案">覆盖答案</span>
            <label class="cs-switch"><input type="checkbox" id="cs-force-answer"><span class="track"></span></label></div>
          <div class="cs-btns2">
            <button class="cs-quizbtn" id="cs-quiz-now">▶ 开始作答</button>
            <button class="cs-exbtn" id="cs-extract">📋 提取题目</button>
            <button class="cs-mdbtn" id="cs-export-md">📥 导出MD</button>
          </div>
          <textarea class="cs-extract-out" id="cs-extract-out" readonly spellcheck="false"></textarea>
        </div>
        <div class="cs-status">状态：<span id="cs-status">待机</span></div>
      </div>`;
    document.documentElement.appendChild(box);

    const ta = box.querySelector('#cs-manual-answers');
    const fa = box.querySelector('#cs-force-answer');
    ta.value = String(store.get('csManual', '') || '');
    fa.checked = store.get('csForce', true) !== false;

    let timer = null;
    ta.addEventListener('input', () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => store.set('csManual', ta.value), 400);
    });
    ta.addEventListener('change', () => {
      if (timer) clearTimeout(timer);
      store.set('csManual', ta.value);
    });
    fa.addEventListener('change', () => {
      store.set('csForceSet', true);
      store.set('csForce', fa.checked);
    });
    box.querySelector('#cs-quiz-now').onclick = () => { start(); };
    box.querySelector('#cs-extract').onclick = () => { extractQuestions(); };
    box.querySelector('#cs-export-md').onclick = () => { exportMarkdown(); };

    const minBtn = box.querySelector('.cs-min');
    minBtn.onclick = e => {
      e.stopPropagation();
      box.classList.toggle('cs-collapsed');
      minBtn.textContent = box.classList.contains('cs-collapsed') ? '+' : '—';
    };

    const head = box.querySelector('.cs-head');
    let drag = false, ox = 0, oy = 0;
    head.addEventListener('mousedown', e => {
      if (e.target === minBtn) return;
      const r = box.getBoundingClientRect();
      drag = true; ox = e.clientX - r.left; oy = e.clientY - r.top;
      e.preventDefault();
    });
    document.addEventListener('mousemove', e => {
      if (!drag) return;
      box.style.left = (e.clientX - ox) + 'px';
      box.style.top = (e.clientY - oy) + 'px';
      box.style.right = 'auto'; box.style.bottom = 'auto';
    });
    document.addEventListener('mouseup', () => { drag = false; });

    return box;
  }

  function boot() {
    try { document.documentElement.setAttribute('data-cs-ver', '2.2.0'); } catch { /* ignore */ }
    // 首次使用默认「覆盖原答案」，不读历史残留的关闭状态
    if (store.get('csForceSet', false) !== true) store.set('csForce', true);
    if (IS_TOP) {
      const tryMount = () => { if (document.body) mountPanel(); else setTimeout(tryMount, 300); };
      tryMount();
      setInterval(mountPanel, 3000);   // 学习通 SPA 重渲染时补挂
    }
    const cur = readCmd();
    lastCmdSig = cur && cur.sig ? cur.sig : '';   // 启动时不触发旧指令
    watchCmd();
    watchSubStatus();
    watchExtract();
    watchExport();
    log('注入完成', IS_TOP ? '顶层' : '子帧');
  }

  window.CS = {
    start,
    decryptFont: decryptSecretFont,
    extract: extractQuestions,
    exportMd: exportMarkdown,
    scrape: scrapeQuiz,
    fill: fillAnswers,
    parseAnswers,
    hasQuiz
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
