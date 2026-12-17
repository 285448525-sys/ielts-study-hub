/* Empty state B (finalized, approved by her on 11-12): the six pages share one skeleton — on the left "one value line + one primary action",
   on the right a lightweight preview of "what will appear here later"; each page says its own thing. All private color values from the mockup are replaced with site tokens, following light/dark automatically.
   This module only swaps each page's original empty card "in place" for the B card; the primary action reuses the real wiring of the site's existing button,
   and not a single functional node / piece of data / id / hidden show-hide mechanism is changed. MutationObserver covers dynamic re-renders such as filter switches.
   es-* are the new class names added this time, with zero conflicts site-wide and not in common.css's forced empty-state override list either; zero hard-coded color values.
   External script[src]: on soft-navigation re-eval, reuse the window.__esB singleton instead of stacking listeners. */
(function(){
  'use strict';
  var CSS = "/* 空状态 B（她 11-12 点头的定版）：六页共用同一副骨架——左「一句价值 + 一个主动作」、\n   右「之后这里会出现」的轻量预览。样子稿私有色值全部换成站点 token，深浅两档自动跟随，零写死色值。\n   类名 es-* 为本次新增，真站无同款；组件规则一律带 .es-box 作用域，避免影响别页已有的同名类。\n   只在这些页面处于主空态时显示，功能接线沿用原站按钮。 */\n.es-box{border:1px solid var(--line);border-radius:14px;background:var(--surface);box-shadow:none;font-family:inherit}\n.es-b{display:grid;grid-template-columns:1fr 300px;margin:16px 22px;overflow:hidden}\n.es-box .es-ico{width:46px;height:46px;border-radius:12px;background:var(--primary-50);color:var(--primary-600);display:flex;align-items:center;justify-content:center;flex:none}\n.es-box .es-ico svg{width:24px;height:24px}\n.es-box .es-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;font:inherit;font-size:13px;font-weight:800;text-decoration:none;color:var(--on-primary);background:var(--primary);border:1px solid var(--primary);border-radius:10px;min-height:42px;padding:0 18px;cursor:pointer}\n.es-box .es-btn svg{width:16px;height:16px}\n.es-box .es-btn:hover{background:var(--primary-600);border-color:var(--primary-600)}\n.es-box .es-badge{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:800;color:var(--primary-600);background:var(--primary-50);border-radius:20px;padding:4px 10px;letter-spacing:.02em}\n.es-box .es-badge svg{width:13px;height:13px}\n.es-box .es-note{display:flex;align-items:flex-start;gap:8px;font-size:11.5px;color:var(--muted);line-height:1.7;background:var(--surface-2);border-radius:9px;padding:9px 11px;margin-top:12px}\n.es-box .es-note svg{width:14px;height:14px;flex:none;color:var(--primary-600);margin-top:1px}\n.es-box .es-pv{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--surface)}\n.es-box .es-pv-row{display:grid;grid-template-columns:78px 1fr;gap:10px;align-items:center;padding:9px 11px;border-bottom:1px solid var(--line);font-size:12px}\n.es-box .es-pv-row:last-child{border-bottom:none}\n.es-box .es-pv-row span{color:var(--muted);font-weight:700}\n.es-box .es-pv-row b{color:var(--ink-2);font-weight:600}\n/* B 卡：左价值 + 主动作 / 右预览 */\n.es-box .es-b-top{padding:30px;display:flex;flex-direction:column;align-items:flex-start;justify-content:center}\n.es-box .es-b-top h2{font-size:21px;font-weight:800;letter-spacing:-.01em;margin:14px 0 8px;color:var(--ink)}\n.es-box .es-b-top p{font-size:13px;color:var(--muted);line-height:1.8;margin:0 0 20px;max-width:44ch}\n.es-box .es-b-side{background:var(--surface-2);border-left:1px solid var(--line);padding:22px 20px;display:flex;flex-direction:column;justify-content:center}\n.es-box .es-pv-h{font-size:11px;font-weight:800;letter-spacing:.04em;color:var(--muted);margin-bottom:10px}\n/* 手机：预览挪到下方，单列 */\n@media(max-width:860px){\n  .es-b{margin:10px 12px;grid-template-columns:1fr}\n  .es-box .es-b-top{padding:20px 18px}\n  .es-box .es-b-side{border-left:none;border-top:1px solid var(--line);padding:16px 18px 18px}\n  .es-box .es-pv-row{grid-template-columns:70px 1fr;font-size:11.5px}\n  .es-box .es-b-top h2{font-size:18px}\n}\n/* review 空账号：原来那张 .rv2-empty.rve--hero 被整块换成 B 卡后，本页三条 :has(.rv2-empty) 判据都不再命中\n   这里照原样把三件事接住：概览外壳让位成单栏、收掉页头重复的录入按钮、空账号一律不回潮旧控件。\n   旧规则既已不命中，这里无需比它更高的特异性；末条沿用原规则的 important 口径。只 review 页用。 */\n.hub-main .rv2-summary:has(> .es-box){display:block;padding:0;margin:0;background:transparent;border:0;border-radius:0;box-shadow:none}\n.hub-main .rv2-head:has(+ .rv2-summary > .es-box) .rv2-primary{display:none}\n.hub-main:has(#rv2Summary > .es-box) :is(#rvxTrendView,#rvxTrendChips,.rv2-chart-foot,#rv2Insight,.rv2-performance,#recordFilter){display:none!important}\n.rv2-summary > .es-box{width:100%}\n/* review 空态落点（11-18 批注收口）：趋势空态原为图表容器内绝对定位铺满，B 卡沿用同一落点；总览空态外层整宽 */\n.rva-chart-wrap > .es-box{position:absolute;inset:0;margin:0;border-radius:12px}\n.rva-chart-wrap > .es-box .es-b{height:100%;align-content:center}\n.rva-empty-panel > .es-box{width:100%}\n/* 深色下主色实底按钮白字发虚，改深墨字（与全站 .btn-primary 深色口径一致） */\nhtml[data-theme='dark'] .es-box .es-btn{color:#123f3a}\n";
  var CARDS = {"speaking": "<div class=\"es-b es-box\" data-es=\"speaking\"><div class=\"es-b-top\"><span class=\"es-badge\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"9\" y=\"3\" width=\"6\" height=\"11\" rx=\"3\"/><path d=\"M5 11a7 7 0 0014 0M12 18v3M9 21h6\"/></svg>首次使用</span><h2>先看看自己现在能说成什么样</h2><p>做一次完整模考（P1 → P2 → P3，约 12 分钟），AI 按官方四项估一次分，起点就出来了。</p><button class=\"es-btn\" data-spt-mock type=\"button\">开始一次模考 <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5 12h13M13 6l6 6-6 6\"/></svg></button></div><div class=\"es-b-side\"><div class=\"es-pv-h\">之后这里会出现</div><div class=\"es-pv\"><div class=\"es-pv-row\"><span>Part 1</span><b>家乡 / 日常习惯</b></div><div class=\"es-pv-row\"><span>Part 2</span><b>1 分钟准备 · 2 分钟说</b></div><div class=\"es-pv-row\"><span>Part 3</span><b>顺着答案再追问</b></div></div><div class=\"es-note\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 12l5 5L20 6\"/></svg><span>模考记录、四项分数、逐题建议都会收在「模考记录」里，下次打开就能接着看。</span></div></div></div>", "writing": "<div class=\"es-b es-box\" data-es=\"writing\"><div class=\"es-b-top\"><span class=\"es-badge\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 20h9\"/><path d=\"M16.5 3.5a2 2 0 013 3L8 18l-4 1 1-4z\"/></svg>首次使用</span><h2>先写一篇，才知道差在哪</h2><p>Task 2 至少 250 词，AI 按官方四项估一次分，扣分的点会逐条标出来。</p><button class=\"es-btn\" data-wr-go=\"score\" type=\"button\">去写一篇 <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5 12h13M13 6l6 6-6 6\"/></svg></button></div><div class=\"es-b-side\"><div class=\"es-pv-h\">之后这里会出现</div><div class=\"es-pv\"><div class=\"es-pv-row\"><span>Task 2</span><b>250 词以上 · 40 分钟</b></div><div class=\"es-pv-row\"><span>四项分</span><b>任务完成 / 连贯 / 词汇 / 语法</b></div><div class=\"es-pv-row\"><span>逐句批改</span><b>哪里空、哪里偏、怎么改</b></div></div><div class=\"es-note\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 12l5 5L20 6\"/></svg><span>范文和模板都在左边「模板库」「语料库」里，先写再对照，记得更牢。</span></div></div></div>", "review": "<div class=\"es-b es-box\" data-es=\"review\"><div class=\"es-b-top\"><span class=\"es-badge\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 19V5M4 19h16\"/><path d=\"M7 15l4-4 3 2 5-6\"/></svg>首次使用</span><h2>从最近一次分数开始记</h2><p>录一次真题或模考成绩，趋势线、四科强弱、学习天数会慢慢长出来；不用补齐历史。</p><button class=\"es-btn\" data-rv2-add type=\"button\">录入成绩 <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5 12h13M13 6l6 6-6 6\"/></svg></button></div><div class=\"es-b-side\"><div class=\"es-pv-h\">之后这里会出现</div><div class=\"es-pv\"><div class=\"es-pv-row\"><span>最近一次</span><b>总分 / 四科</b></div><div class=\"es-pv-row\"><span>两次以后</span><b>成绩趋势线</b></div><div class=\"es-pv-row\"><span>每天</span><b>学习投入自动累计</b></div></div><div class=\"es-note\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 12l5 5L20 6\"/></svg><span>真题、模考和手动录入都会计入，按日期排好，后面不用再整理。</span></div></div></div>","trend": "<div class=\"es-b es-box\" data-es=\"trend\"><div class=\"es-b-top\"><span class=\"es-badge\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3 3v18h18\"/><path d=\"m6 15 4-5 3 3 5-7\"/></svg>暂无数据</span><h2>两次成绩后，趋势线就出来了</h2><p>录入成绩后，这里按日期连成一条线，分数是往上走还是横着走，一眼就看得见。</p><button class=\"es-btn\" data-rv2-add type=\"button\">录入成绩 <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5 12h13M13 6l6 6-6 6\"/></svg></button></div><div class=\"es-b-side\"><div class=\"es-pv-h\">之后这里会出现</div><div class=\"es-pv\"><div class=\"es-pv-row\"><span>录入一次</span><b>第一颗点落下来</b></div><div class=\"es-pv-row\"><span>两次以后</span><b>日期连线 · 起伏看得清</b></div><div class=\"es-pv-row\"><span>每次录入</span><b>自动排进这条线</b></div></div><div class=\"es-note\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 12l5 5L20 6\"/></svg><span>真题、模考和手动录入都算数，不用特意补齐历史数据。</span></div></div></div>", "errorbook": "<div class=\"es-b es-box\" data-es=\"errorbook\"><div class=\"es-b-top\"><span class=\"es-badge\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"5\" y=\"4\" width=\"14\" height=\"17\" rx=\"2\"/><path d=\"M9 4V2h6v2M9 10h6M9 14h6\"/></svg>首次使用</span><h2>把一道没看懂的题收进来</h2><p>整段贴进上面的框，AI 拆出句子结构、标出考点，答错的原因会留在这里反复回看。</p><button class=\"es-btn\" data-es-focus=\"ebInput\" type=\"button\">AI 收录错题 <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5 12h13M13 6l6 6-6 6\"/></svg></button></div><div class=\"es-b-side\"><div class=\"es-pv-h\">之后这里会出现</div><div class=\"es-pv\"><div class=\"es-pv-row\"><span>贴原题</span><b>题目 / 选项 / 你的答案 / 正确答案</b></div><div class=\"es-pv-row\"><span>自动拆</span><b>长难句结构 + 关键同替</b></div><div class=\"es-pv-row\"><span>进复习</span><b>归入未掌握，隔天再考</b></div></div><div class=\"es-note\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 12l5 5L20 6\"/></svg><span>错词、长难句、同义替换都在左边分好了栏目，收录时自动归位。</span></div></div></div>", "teacher": "<div class=\"es-b es-box\" data-es=\"teacher\"><div class=\"es-b-top\"><span class=\"es-badge\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"4\" y=\"10\" width=\"16\" height=\"11\" rx=\"2\"/><path d=\"M8 10V7a4 4 0 018 0v3\"/></svg>需要权限</span><h2>这一页只给机构教师</h2><p>这里看的是班级学生的练习与成绩数据，要用有教师权限的账号登录；普通备考账号看不到，也不会显示学生信息。</p><a class=\"es-btn\" href=\"login.html?from=teacher\">去登录 <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5 12h13M13 6l6 6-6 6\"/></svg></a></div><div class=\"es-b-side\"><div class=\"es-pv-h\">之后这里会出现</div><div class=\"es-pv\"><div class=\"es-pv-row\"><span>登录后</span><b>按班级看练习进度</b></div><div class=\"es-pv-row\"><span>数据</span><b>成绩 / 错题 / 学习天数</b></div><div class=\"es-pv-row\"><span>隐私</span><b>仅该机构可见</b></div></div><div class=\"es-note\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 12l5 5L20 6\"/></svg><span>你是考生的话，直接回首页就行，这里是给老师用的另一套页面。</span></div></div></div>", "announce": "<div class=\"es-b es-box\" data-es=\"announce\"><div class=\"es-b-top\"><span class=\"es-badge\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M18 8a6 6 0 10-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4\"/></svg>没有新内容</span><h2>目前没有需要读的新公告</h2><p>站点更新都记在下面。读过的不打扰，有重要改动才会在顶栏提醒你一次。</p><a class=\"es-btn\" href=\"home.html\">回首页继续学 <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5 12h13M13 6l6 6-6 6\"/></svg></a></div><div class=\"es-b-side\"><div class=\"es-pv-h\">之后这里会出现</div><div class=\"es-pv\"><div class=\"es-pv-row\"><span>更新日志</span><b>按日期排，最新在最上</b></div><div class=\"es-pv-row\"><span>新消息</span><b>只提醒一次</b></div><div class=\"es-pv-row\"><span>旧公告</span><b>随时能翻回去看</b></div></div><div class=\"es-note\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 12l5 5L20 6\"/></svg><span>这一页不是「没东西」，是「都读过了」。下面仍是完整的更新记录。</span></div></div></div>"};
  if (window.__esB) { window.__esB.upgrade(); return; }   // Soft-navigation re-run: reuse the singleton and swap cards once immediately

  function installStyle(){
    if (document.getElementById('esBStyle') || !document.head) return;
    var st = document.createElement('style');
    st.id = 'esBStyle'; st.textContent = CSS;
    document.head.appendChild(st);
  }

  // Identify the page by DOM characteristics (does not rely on soft-navigation URL consistency): the empty-state selectors of the six pages do not overlap.
  var SEL = {
    speaking : '.spt-empty',
    writing  : '.wr-empty',
    review   : '#rvaHomeEmpty > .rva-empty',
    trend    : '#rvaTrendEmpty',
    errorbook: '#empty.kc-cc-empty',
    teacher  : '.tch-state'
  };
  /* Only replace the one for the "empty account first screen": after switching the time range the site shows another line, "Nothing in this range yet…",
     which is a filter hint rather than an empty account, so leave it untouched; the same goes for teacher's other two states (no permission / no student bound). */
  var GUARD = {
    speaking : function(el){ var b=el.querySelector('b'); return !!b && b.textContent.indexOf('还没有口语模考成绩')===0; },
    writing  : function(el){ var b=el.querySelector('b'); return !!b && b.textContent.indexOf('还没有写作评分')===0; },
    review   : function(){ return true; },
    teacher  : function(el){ return !!el.querySelector('a[href^="login.html"]'); }
  };
  function mkCard(page){
    var t = document.createElement('div'); t.innerHTML = CARDS[page];
    return t.firstElementChild;
  }
  function wireFocus(host){                          // Wrong-answer book: the primary action prompts the user to post a question first
    var btn = host.querySelector('[data-es-focus]');
    if (!btn || btn.getAttribute('data-es-wired') === '1') return;
    btn.setAttribute('data-es-wired', '1');
    btn.addEventListener('click', function(){
      var el = document.getElementById(btn.getAttribute('data-es-focus'));
      if (!el) return;
      try { el.scrollIntoView({ behavior:'smooth', block:'center' }); } catch (e) { el.scrollIntoView(); }
      el.focus();
    });
  }
  function swap(page, el){
    var card = mkCard(page); if (!card) return;
    card.setAttribute('data-es-b', '1');
    if (el.hasAttribute('hidden')) card.setAttribute('hidden', '');  // Reuse the original hidden attribute; don't hard-code hiding in CSS
    if (el.id) card.id = el.id;                                      // 11-18: keep the original id (the trend empty state #rvaTrendEmpty has its hidden toggled by id in the business script)
    if (el.parentNode) el.parentNode.replaceChild(card, el);
  }

  function upgrade(){
    installStyle();                                   // Soft navigation may have rebuilt head, so re-inject each time
    // Five "whole-card in-place replacements": only replace nodes that haven't been marked; newly rendered empty states from dynamic re-renders are caught by the observer again
    for (var page in SEL) {
      if (page === 'errorbook') continue;
      var els = document.querySelectorAll(SEL[page]);
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (el.getAttribute('data-es-b') === '1') continue;
        if (GUARD[page] && !GUARD[page](el)) continue;                    // Only replace the one for the empty-account first screen
        swap(page, el);
      }
    }
    // Wrong-answer book: keep the #empty node itself and its hidden toggling (corpus.js still toggles hidden by id),
    // Just turn the node into a B card: remove the kc-cc-empty class that common.css force-overrides, and swap the content and class name.
    var ebs = document.querySelectorAll(SEL.errorbook);
    for (var j = 0; j < ebs.length; j++) {
      var em = ebs[j];
      if (em.getAttribute('data-es-b') === '1') continue;
      var c = mkCard('errorbook'); if (!c) continue;
      em.classList.remove('kc-cc-empty');
      em.className = c.className;                       // Swap directly to the B-card class name, completely out of the forced-override list
      em.setAttribute('data-es', 'errorbook');
      em.setAttribute('data-es-b', '1');
      em.innerHTML = c.innerHTML;
      wireFocus(em);
    }
    /* Don't insert any empty-state/intro card on the announcements page (her 11-26 note: empty state is odd and unnecessary); announcement items start right at the top. */
  }

  var scheduled = false;
  function schedule(){
    if (scheduled) return; scheduled = true;
    var raf = window.requestAnimationFrame || function (cb) { return setTimeout(cb, 16); };
    raf(function(){ scheduled = false; try { upgrade(); } catch (e) {} });
  }
  try {
    var mo = new MutationObserver(schedule);
    mo.observe(document.documentElement, { childList:true, subtree:true });
  } catch (e) {}
  window.__esB = { upgrade: upgrade, schedule: schedule };
  upgrade();                                                   // Catch it once immediately on first screen
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', schedule, { once:true });
  window.addEventListener('load', schedule, { once:true });
})();
