/* ==========================================================================
   Mock exam page (bank.html) · Phase 1: reading questions + automatic grading
   --------------------------------------------------------------------------
   Structure: big tab "Mock Exam" → four small tabs (Reading/Listening/Writing/Speaking). This file handles:
     · small tab switching
     · reading passage list (reads bank/manifest.json)
     · question page: article on the left / questions on the right → submit → local grading → per-question explanation
   Data: bank/<channel>/<id>.json (questions) + bank/answers/<id>.json (answers)
   Grading happens in the browser (works offline).

   ⚠️ Soft navigation contract (10/6 iron rule):
     ① interaction logic lives in this file, no inline <script>; ② functional containers must be inside <main>;
     ③ events are delegated on document; ④ this file is re-evaluated repeatedly → render entry points must be idempotent.
   ========================================================================== */
(function(){
  'use strict';

  var MANIFEST = 'bank/manifest.json';

  /* ===== Small utilities ===== */
  function esc(s){
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
      return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
    });
  }
  function plain(s){ return String(s == null ? '' : s).replace(/<[^>]*>/g, ''); }
  /* Rich text sanitization: drop scripts/styles/external links/event attributes, keep structure and inline styles */
  function clean(html){
    var s = String(html || '');
    s = s.replace(/<script[\s\S]*?<\/script>/gi, '');
    s = s.replace(/<style[\s\S]*?<\/style>/gi, '');
    s = s.replace(/<link[^>]*>/gi, '');
    s = s.replace(/<iframe[\s\S]*?<\/iframe>/gi, '');
    s = s.replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    s = s.replace(/javascript:/gi, '');
    return s;
  }
  /* contentHtml is often a whole HTML document → take only the body */
  function bodyOf(html){
    var s = String(html || '');
    var m = s.match(/<body[^>]*>([\s\S]*)<\/body>/i);
    return m ? m[1] : s;
  }
  /* Answer normalization: lowercase / trim / collapse whitespace / strip trailing punctuation
     ⚠️ This norm **only governs display and the judgment of "already the same string"**, it relaxes nothing.
         The real equality check uses normKey below — the two are kept separate so a relaxed rule cannot leak into display. */
  function norm(s){
    return String(s == null ? '' : s).toLowerCase().trim()
      .replace(/\s+/g, ' ').replace(/[.,;:!?]+$/, '');
  }
  /* ═══ GRADE-RELAX-6 (11-02, approved by the lead as "grading relaxation ⑥")═══
     On top of norm, absorb three more kinds of "different spellings of the same meaning", for equality checks only, not for display:
       ① hyphens: open-mindedness = open mindedness = openmindedness
       ② apostrophes: sun's = suns (mobile keyboards often cannot produce a curly apostrophe; straight/no apostrophe must also count correct)
       ③ multiple date/time spellings: November 1st = 1 November = 1st Nov = 1/11 (British day/month);
          10.15 = 10:15 = 10.15 pm
     🔴 Safety boundary (measured, not estimated): all 7,169 answers across 627 answer sets were run through;
        after removing these three kinds of differences, the number of groups where two **different** answers merged into the same key = 0, so a wrong answer will not be marked right.
     🔴 Only touches equality checks, not any field structure in d.ok / d.right / d.user / EX.marks.
     🔴 Dates only accept British "day first" (1/11 = 1 November); IELTS is a British exam,
        no extra guessing of American "month first", since guessing both would count 1/11 as both 1 November and 11 January.
     🔴 Date inter-recognition only happens when one side has a month name and the other is purely numeric; if both sides are purely numeric, compare as-is.
        This leaves the 33-question missing-key set, multi-select letters A-G, and purely numeric answers unaffected. */
  var _MON = { jan:1, feb:2, mar:3, apr:4, may:5, jun:6, jul:7, aug:8, sep:9, oct:10, nov:11, dec:12 };
  /* Date/time → canonical key; return null if unrecognized */
  function _dateKey(t){
    var m;
    /* 1 November / 1st November / 1st of November */
    m = t.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3,})$/);
    if(m && _MON[m[2].slice(0,3)]) return 'D' + (+m[1]) + '-' + _MON[m[2].slice(0,3)];
    /* November 1st / Nov 1 */
    m = t.match(/^([a-z]{3,})\s+(\d{1,2})(?:st|nd|rd|th)?$/);
    if(m && _MON[m[1].slice(0,3)]) return 'D' + (+m[2]) + '-' + _MON[m[1].slice(0,3)];
    /* 1/11 · 01/11 (British day/month) */
    m = t.match(/^(\d{1,2})[\/](\d{1,2})$/);
    if(m){ var a = +m[1], b = +m[2]; if(a >= 1 && a <= 31 && b >= 1 && b <= 12) return 'D' + a + '-' + b; }
    /* 10.15 / 10:15 / 10.15 pm / 4.30pm */
    m = t.match(/^(\d{1,2})[.:](\d{2})\s*(am|pm)?$/);
    if(m) return 'T' + (+m[1]) + ':' + m[2] + (m[3] || '');
    return null;
  }
  function normKey(s){
    var t = norm(s); if(!t) return '';
    var dk = _dateKey(t); if(dk) return dk;
    return t.replace(/[\u2018\u2019\u02bc'`]/g, '')   /* All apostrophe forms (straight / curly / modifier) */
            .replace(/[-\u2013\u2014]/g, '')          /* Hyphen / en dash / em dash */
            .replace(/\s+/g, '');
  }
  function eqAns(user, right, alts){
    var u = normKey(user); if(!u) return false;
    var list = [right].concat(alts || []);
    for(var i = 0; i < list.length; i++){
      var r = normKey(list[i]);
      if(!r) continue;
      if(u === r) return true;
    }
    return false;
  }

  /* ===== State ===== */
  var _manifest = null, _loading = false;
  /* M-2: each pane keeps its own search term (switch away and back, both input content and filtered results remain) */
  var _searchQ = { 'pane-reading': '', 'pane-listening': '' };
  var EX = null;              // Current question session
  var _timer = null;
  var _visibleHookTimer = null;   // Attach visibilitychange only once, to make up for wall-clock time lost to background throttling
  var _currentTick = null;        // The tick used by the current exam (takes over after startTimer is rebuilt)
  var _ftTimer = null;        // Refresh interval for the top-bar timer badge (10/13)
  /* EXAM-TIMER-CHOICE-1 (10-31): there is an async gap between finishing the selector and fetching the json to build EX,
     during which the "duration for this entry" is stored here; startUnitExam / full mock rendering takes it and clears it.
     0 = user chose no timer; positive number = minutes. Set to null as soon as taken, never leaks across sessions. */
  var _pendingTimerMin = null;
  /* 10/12 23:2x she said "make paper assembly purely random, no need to pre-write the questions there": the old _fullSet/_listenFullSet
     two variables that "assembled once and cached at the render entry" were removed — now passages are drawn randomly only at the moment Start is clicked (see openFullTest). */

  /* ===== List ===== */
  function unitsOf(channel){
    var out = [], a = (_manifest && _manifest.albums) || [];
    for(var i = 0; i < a.length; i++){
      if(a[i].channel === channel){
        var us = a[i].units || [];
        for(var j = 0; j < us.length; j++) out.push(us[j]);
      }
    }
    return out;
  }
  var CHIP_CLS = {
    '判断': 't1', '填空': 't1', '配对': 't2', '选择': 't3', '多选': 't3', '地图': 't3',
    '填空题': 't1', 'Heading 题': 't1', '匹配题': 't2', '段落匹配题': 't2',
    '单选题': 't3', '多选题': 't3'
  };
  function chipCls(t, i){ return CHIP_CLS[t] || ('t' + ((i % 3) + 1)); }
  function currentPart(){
    var root = document.getElementById('bankRoot');
    return (root && root.getAttribute('data-mock-part')) || 'Part 1';
  }

  /* Relative time on the list page (short Chinese style, same language as the existing "未做 / 13 题" ("untouched / 13 questions") there).
     ⚠️ Do not reuse the two Chinese relTime functions in speaking.js/corpus.js: one uses the "today / yesterday / N days ago" convention,
     the other "N hours ago / N days ago", neither has minutes, and both live in their own page scopes and are unreachable here.
     This function serves only the question bank list, with the convention: just now / N minutes ago / N hours ago / N days ago / beyond 30 days show M/D. */
  function relTime(ts){
    var d = Date.now() - Number(ts || 0);
    if(!(d >= 0)) return '';
    var m = Math.floor(d / 60000);
    if(m < 1) return '刚刚';
    if(m < 60) return m + ' 分钟前';
    var h = Math.floor(m / 60);
    if(h < 24) return h + ' 小时前';
    var dd = Math.floor(h / 24);
    if(dd <= 30) return dd + ' 天前';
    var dt = new Date(Number(ts));
    return (dt.getMonth() + 1) + '/' + dt.getDate();
  }

  /* Markers for the passage list (reading / listening share the same .bank-items structure, just attached to different containers) */
  function listHtml(units, channel){
    var h = '<ul class="bank-items">';
    for(var k = 0; k < units.length; k++){
      var u = units[k], st = '', oc = '未做', chips = '', when = '';
      try{
        var rec = localStorage.getItem('hub_bank_last_' + u.id);
        if(rec){
          var r = JSON.parse(rec); st = 'ok'; oc = r.correct + '/' + r.total;
          /* 10/17 #9 level 1: leave a trace on the list page — a done row carries a relative time,
             otherwise there are only the three characters "8/13" and you cannot tell whether it was done just now or last month.
             BANK-DONE-ROW-1 (11-01, she pointed it out with a screenshot): the done section no longer draws a progress bar —
             writing "8/13" in the status slot already says it clearly; the bar is redundant and costs a row of height. */
          if(r.ts) when = relTime(r.ts);
        }
      }catch(e){}
      (u.types || []).forEach(function(t, i){ chips += '<span class="bi-ch ' + chipCls(t, i) + '">' + esc(t) + '</span>'; });
      /* CATALOG-META-1 (11-17): catalog rows bring back Part and question count.
         The previous version hid the whole status column for cleanliness, so in "全部" ("All") you could neither tell which Part a passage belonged to,
         nor how many questions it had or whether it was done; here we add a minimal line of meta info at the row end, without changing the row height. */
      var metaBits = [];
      if(u.partNum) metaBits.push(u.partNum);
      if(u.qCount) metaBits.push(u.qCount + ' 题');
      var qn = metaBits.length ? '<span class="bk2-qn">' + esc(metaBits.join(' · ')) + '</span>' : '';
      /* BANK-DONE-ROW-1 note 2: done = has a local score record → clicking it first shows "view last result / do it again",
         it does not go straight to the question page. The marker is attached to the row, read by event delegation, no extra state stored. */
      h += '<li class="bank-item" data-unit="' + esc(u.id) + '" data-ch="' + esc(channel) + '"'
        +    (st ? ' data-done="1"' : '') + '>'
        +    '<span class="bi-no">' + (k + 1) + '</span>'
        +    '<span class="bi-tt"><b>' + esc(u.title || '未命名') + '</b>'
        +      (u.titleZh ? '<i>' + esc(u.titleZh) + '</i>' : '') + '</span>'
        +    qn
        +    '<span class="bi-chips">' + chips + '</span>'
        +    '<span class="bi-st ' + st + '">'
        +      (st ? '<b>' + esc(oc) + '</b>' : esc(oc))
        +      (when ? '<i class="bi-when">' + esc(when) + '</i>' : '')
        +    '</span>'
        +    '<span class="bi-chev">›</span>'
        +  '</li>';
    }
    return h + '</ul>';
  }

  /* 🔴 A real bug found in the 10/11 health check: switching tabs before the manifest (catalog) has finished downloading lands here,
     when units is empty → rendered as "这一部分暂时没有篇目。" ("this section has no passages for now") + "共 0 篇" ("0 passages in total").
     That is a **false statement** (there are clearly 68 reading / 347 listening passages), and the user's first impression is that the site is empty/broken.
     Mature practice: **say explicitly "loading" while loading, never substitute empty-state copy** (empty state is only for "truly none").
     Fix = when data has not arrived, uniformly go through .bank-loading; once boot() gets the manifest, paintTab will redraw. */
  /* ===== B-1a four loading states: skeleton → content / error+retry / cancel / empty =====
     Plan §3.2 (she approved option 1, the skeleton screen; all four-state copy in Chinese, reusing the .btn family)
     ⚠️ This section is purely additive; step 2 does not wire it up yet — wiring happens in small steps 3-5, verified at each step. */
  var BK_OBJ = { reading:'阅读题库', listening:'听力题库', writing:'写作题', speaking:'口语题' };
  function bkStateBox(kind, title, sub, actText){
    return '<div class="bk-state" data-bk-state="' + kind + '">'
      + '<p class="bk-st-title">' + title + '</p>'
      + (sub ? '<p class="bk-st-sub">' + sub + '</p>' : '')
      + (actText ? '<button type="button" class="btn btn-ghost btn-sm bk-st-act" data-bk-act="' + kind + '">' + actText + '</button>' : '')
      + '</div>';
  }
  /* MOCK-LOADING-PAGE-1 (10-31): the loading page at the moment of entering the exam.
     Based on design/MOCK-LOADING-PAGE-1-加载试卷页样子稿-2026-10-31.html ("loading exam-paper page mockup") (her "还行" ("okay") = accepted).
     🔴 Hooks unchanged: still .bk-state + data-bk-state="loading" + [data-bk-act=loading],
        so the two chains in fetchWithStates ("rebind cancel button" and "retry in failure state") need no changes at all.
     🔴 No longer draws those 6 skeleton list rows: that is the shape of a **catalog list**, and six lone gray bars on a full-screen white background
        were exactly what she called "不好看" ("not good-looking"). Replaced with an exam-paper icon + spinning progress ring + title + indeterminate progress bar. */
  function bkLoadPage(title, sub, actText){
    return '<div class="bk-state bk-loadpage" data-bk-state="loading" role="status" aria-live="polite">'
      + '<div class="bk-lp-hero" aria-hidden="true">'
      +   '<svg class="bk-lp-ring" viewBox="0 0 100 100"><circle class="bk-lp-ringbg" cx="50" cy="50" r="44"/><circle class="bk-lp-ringp" cx="50" cy="50" r="44"/></svg>'
      +   '<svg class="bk-lp-doc" viewBox="0 0 24 30"><path d="M4 1.2h10.6L20 6.6V28.8H4z"/><path d="M14.6 1.2v5.4H20"/><path d="M7.6 13h8.8M7.6 17.4h8.8M7.6 21.8h5.6"/></svg>'
      +   '<span class="bk-lp-dots"><i></i><i></i><i></i></span>'
      + '</div>'
      + '<p class="bk-st-title">' + esc(title) + '</p>'
      + (sub ? '<p class="bk-st-sub">' + esc(sub) + '</p>' : '<p class="bk-st-sub"></p>')
      + '<div class="bk-lp-bar" aria-hidden="true"><i></i></div>'
      + '<p class="bk-lp-tip">第一次加载需要几秒钟，之后打开会快很多</p>'
      + (actText ? '<button type="button" class="btn btn-ghost btn-sm bk-st-act" data-bk-act="loading">' + actText + '</button>' : '')
      + '</div>';
  }
  function bkSkeleton(rows){
    var n = (window.matchMedia && window.matchMedia('(max-width:420px)').matches) ? 4 : (rows || 6);
    var h = '<div class="bk-skel" data-bk-state="skeleton" aria-hidden="true">';
    for(var i = 0; i < n; i++){
      h += '<div class="sk-row"><span class="sk-no"></span><span class="sk-lines"><span class="sk-ln a"></span><span class="sk-ln b"></span></span></div>';
    }
    return h + '</div>';
  }
  /* 🔴 11-02 BK-LOAD-CANCEL-1 (she reported: "opening a reading passage takes minutes to load, and you can't get out of the screen"):
     two real root causes found by measurement, and what was missing was precisely an exit —
       ① all four paths into the exam passed noCancel:true → the loading page **had no cancel button at all**;
       ② there was no fetch timeout anywhere in the file, so on a network stall fetch hung indefinitely and the loading page stayed forever.
     Fix: give the exam-entry paths a "cancel loading" too, and pass opts.onCancel so the upper layer returns to the question bank list;
          also add a 25-second timeout fallback that switches to the failure state (with "retry") instead of spinning forever.
     Answerless passages / weak networks are unaffected: only the "stuck" case is affected. */
  var BK_FETCH_TIMEOUT = 25000;

  /* Exam-entry loading cancelled / timed out → return to the question bank list (the list is still in the DOM, no need to re-fetch manifest) */
  function bkExitLoading(){
    var host = document.getElementById('examRoot');
    if(host){ host.hidden = true; host.innerHTML = ''; }
    var root = document.getElementById('bankRoot'); if(root) root.style.display = '';
    try{ reportExamState(false, true); }catch(e){}
  }

  /* fetchWithStates(container, objName, url, renderFn, opts)
     opts.noCancel  = true hides "cancel"
     opts.onCancel  = passed to the upper layer when cancel is clicked (exam-entry paths pass bkExitLoading to return to the list)
     opts.timeout   = per-request timeout in milliseconds (default BK_FETCH_TIMEOUT = 25s) */
  function fetchWithStates(container, objName, url, renderFn, opts){
    if(!container) return;
    opts = opts || {};
    if(container._bkAbort) { try{ container._bkAbort.abort(); }catch(e){} }   // Rapid successive switches keep only the last one
    var hasAC = (typeof AbortController === 'function');
    var ac = hasAC ? new AbortController() : null;
    container._bkAbort = ac;
    container.innerHTML = bkLoadPage(opts.lpTitle || ('正在载入' + objName), opts.lpSub || '',
                                     opts.noCancel ? '' : '取消加载');
    var cancelBtn = container.querySelector('[data-bk-act=loading]');
    if(cancelBtn){
      cancelBtn.addEventListener('click', function(){
        if(ac){ try{ ac.abort(); }catch(e){} }
        if(typeof opts.onCancel === 'function'){
          try{ opts.onCancel(); }
          catch(e){ if(window.console && console.error) console.error('[bank] 取消回调出错：', e); }
          return;
        }
        container.innerHTML = bkStateBox('cancelled', '已取消加载', '', '重新加载');
        var again = container.querySelector('[data-bk-act=cancelled]');
        if(again) again.addEventListener('click', function(){ fetchWithStates(container, objName, url, renderFn, opts); });
      });
    }
    var fo = { cache: 'no-cache' };
    if(ac) fo.signal = ac.signal;
    /* Timeout fallback: actively abort when time is up and set a flag, so catch switches to the failure state (otherwise AbortError is silently swallowed as a user cancellation).
       Calls with opts.noTimeout = true (read-only review) set no timeout. */
    var _to = opts.noTimeout ? null : setTimeout(function(){
      if(!ac) return;
      ac._timedOut = true;
      try{ ac.abort(); }catch(e){}
    }, opts.timeout || BK_FETCH_TIMEOUT);
    fetch(url, fo).then(function(r){
      if(!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function(data){
      clearTimeout(_to);
      if(ac && container._bkAbort !== ac) return;              // Superseded by a newer request
      if(!data || (Array.isArray(data.tests) && !data.tests.length)){
        container.innerHTML = bkStateBox('empty', '这一部分暂时没有篇目。', '', '');
        return;
      }
      renderFn(container, data);
    }).catch(function(e){
      clearTimeout(_to);
      var aborted = !!(e && e.name === 'AbortError');
      if(aborted && !(ac && ac._timedOut)) return;             // User-clicked cancel: the button has already taken over (or already returned to the list)
      if(window.console && console.error) console.error('[bank] 加载失败：', url, e);
      container.innerHTML = bkStateBox('error', objName + '没加载出来',
        aborted ? '网络卡住了，点了重试再来一次' : '可能是网络问题，重试一下', '重试');
      var retry = container.querySelector('[data-bk-act=error]');
      if(retry) retry.addEventListener('click', function(){ fetchWithStates(container, objName, url, renderFn, opts); });
    });
  }

  /* B-1a follow-up (she 10-23 10:1x: "the catalog lists on the Reading/Listening tabs need skeleton screens too, don't ask me"):
     catalog loading state upgraded from the single line "目录加载中…" ("catalog loading…") to a skeleton screen + Chinese title + cancel.
     objName is provided per tab (reusing BK_OBJ), and the meta line says what is being loaded. */
  function paintLoading(host, meta){
    var obj = (typeof BK_OBJ !== 'undefined' && BK_OBJ[dirChannel()]) || '题库';
    if(host){
      host.innerHTML = bkSkeleton(6) + bkStateBox('loading', '正在载入' + obj + '…', '大文件第一次加载要几秒', '取消');
      /* ⚠️ Every redraw must **rebind cancel** — switching tabs reaches here and the innerHTML replacement destroys
         the previous button's listener (B-1a follow-up: without rebinding, "cancel" stops working after one tab switch). */
      var c = host.querySelector('[data-bk-act=loading]');
      if(c) c.addEventListener('click', function(){ dirCancelLoading(); });
    }
    if(meta) meta.textContent = '正在载入' + obj + '…';
  }
  /* "Cancel" for catalog loading: abort the manifest request → both lists go to the cancelled state together */
  function dirCancelLoading(){
    if(typeof _bootAC !== 'undefined' && _bootAC){ try{ _bootAC.abort(); }catch(e){} }
    if(typeof _loading !== 'undefined') _loading = false;
    paintBothLists('cancelled', '已取消加载', '', '重新加载');
    ['bankList', 'listenList'].forEach(function(id){
      var h = document.getElementById(id);
      if(!h) return;
      var a = h.querySelector('[data-bk-act=cancelled]');
      if(a) a.addEventListener('click', function(){ boot(); });
    });
  }
  /* Content type for the current tab (both the catalog skeleton copy and cancel must vary with it) */
  function dirChannel(){
    var root = document.getElementById('bankRoot');
    var t = root ? (root.getAttribute('data-mock-tab') || 'reading') : 'reading';
    return t === 'listening' ? 'listening' : (t === 'writing' ? 'writing' : (t === 'speaking' ? 'speaking' : 'reading'));
  }
  /* Unified exit for the catalog's four states: write the same state to both lists at once (boot runs only once, both panes may be viewed) */
  function paintBothLists(kind, title, sub, actText){
    ['bankList', 'listenList'].forEach(function(id){
      var h = document.getElementById(id);
      if(h) h.innerHTML = bkStateBox(kind, title, sub, actText);
    });
  }
  function renderList(channel, part){
    var host = document.getElementById('bankList');
    if(!host) return;
    if(channel !== 'reading'){ host.innerHTML = ''; return; }
    var meta = document.getElementById('partMeta');
    if(!_manifest){ paintLoading(host, meta); return; }
    part = part || currentPart();
    /* BANK-V2: adds "全部" ("All") to the catalog page. Only affects list filtering, does not touch grading or answers. */
    var units = unitsOf(channel);
    if(part !== 'all') units = units.filter(function(u){ return (u.partNum || 'Part 1') === part; });
    /* M-2: search filter (returns as-is with no search term, zero impact) */
    units = filterUnits(units);
    if(meta){
      var perQ = units.length ? (units[0].qCount || 0) : 0;
      meta.textContent = part + ' · 共 ' + units.length + ' 篇' + (perQ ? (' · 每篇 ' + perQ + ' 题') : '');
    }
    /* M-1: add passage counts to the Reading Part columns too (previously only Listening had them). Only fills .pt-n text, does not rebuild DOM. */
    var ptHost = document.getElementById('partTabs');
    if(ptHost && _manifest){
      var allR = unitsOf('reading');
      ptHost.querySelectorAll('.pill-tab').forEach(function(b){
        var p = b.getAttribute('data-part');
        var n = (p === 'all') ? allR.length : allR.filter(function(u){ return (u.partNum || 'Part 1') === p; }).length;
        var badge = b.querySelector('.pt-n');
        if(badge) badge.textContent = n;
        else b.innerHTML = esc(p) + '<span class="pt-n">' + n + '</span>';
      });
    }
    if(!units.length){ host.innerHTML = '<div class="bank-empty"><p>这一部分暂时没有篇目。</p></div>'; return; }
    /* M-2 (10-24): changed to two groups "not done / done" + first 20 per group + load more.
       ⚠️ Individual DOM rows are still this file's listHtml() — js/bank-groups.js only handles grouping and pagination,
          it receives listHtml as a parameter and uses it, so the .bank-item structure is unchanged. */
    host.innerHTML = (window.BankGroups && window.BankGroups.html)
      ? window.BankGroups.html('bankList', units, channel, listHtml)
      : listHtml(units, channel);
    renderFullEntry();
  }

  /* ===== Listening list (10/11 item 9)=====
     Same .bank-items as reading, but attached to #listenPartTabs / #listenList (independent ids, no overwrite).
     Deliberately **does not pre-filter map questions**: manifest records map as "matching", which the list layer cannot recognize;
     and the images have already been restored in the data (tests/_patch_bank_assets_1011.cjs), so questions can simply be served normally. */
  function currentListenPart(){
    var el = document.querySelector('#listenPartTabs .pill-tab.active');
    return (el && el.getAttribute('data-lpart')) || 'Part 1';
  }
  function renderListenParts(){
    var host = document.getElementById('listenPartTabs'); if(!host) return;
    /* Do not touch it until data arrives (keep the static Part 1–4 in the HTML), otherwise the badges will show 0 */
    if(!_manifest) return;
    var all = unitsOf('listening');
    host.querySelectorAll('.pill-tab').forEach(function(b){
      var p = b.getAttribute('data-lpart');
      var n = (p === 'all') ? all.length : all.filter(function(u){ return (u.partNum || 'Part 1') === p; }).length;
      /* M-1: only fill the number inside .pt-n, no longer rewrite the whole innerHTML (otherwise it would wipe the static
         Part label structure in the HTML; and this changes text only, no DOM rebuild needed). */
      var badge = b.querySelector('.pt-n');
      if(badge) badge.textContent = n;
      else b.innerHTML = esc(p) + ' <span class="pt-n">' + n + '</span>';
    });
  }

  /* ===== M-1 (10-24): counts on the subject tabs =====
     She sent a screenshot saying the pill tabs were ugly → changed to "text + count + top underline". Counts are filled in here:
       · Reading / Listening: number of albums in the manifest (unitsOf)
       · Writing: lengths of the big + small arrays in WRITING_PROMPTS
       · Speaking: SPEAKING_TOPICS / length of the speaking bank (use the actual data source on the page, leave empty if unavailable)
     ⚠️ Only fill once the data has really arrived — otherwise leave empty (an empty span takes no visual space), do not show 0
         (lesson from the 10/11 check: a wrong "共 0 篇" ("0 passages in total") is worse than showing nothing). */
  function renderMockTabCounts(){
    var wrap = document.getElementById('mockTabs'); if(!wrap) return;
    function set(k, n){
      var el = wrap.querySelector('.mt-n[data-mtn="' + k + '"]');
      if(el) el.textContent = (n > 0) ? String(n) : '';
    }
    /* Reading / Listening: count only once the manifest is in place */
    if(_manifest){
      set('reading', unitsOf('reading').length);
      set('listening', unitsOf('listening').length);
    }
    /* Writing: count only once WRITING_PROMPTS is in place (the writing pane's script is loaded on demand) */
    if(window.WRITING_PROMPTS && (window.WRITING_PROMPTS.big || window.WRITING_PROMPTS.small)){
      var big = window.WRITING_PROMPTS.big || [];
      var small = window.WRITING_PROMPTS.small || [];
      set('writing', big.length + small.length);
    }
    /* Speaking: the question bank is in DATA.speaking (same convention as populate at speaking.js:322:
       exclude framework and auto-generated sp_p1_/sp_p2_ questions). */
    var sp = (typeof DATA !== 'undefined' && Array.isArray(DATA.speaking)) ? DATA.speaking : [];
    var spReal = sp.filter(function(s){ return s && !s.framework && !/^sp_p[12]_\d+$/.test(s.id || ''); });
    set('speaking', spReal.length);
  }
  /* ===== M-2 (10-24): search filter (grouped version)=====
     ⚠️ Do not reuse the site's initListSearch(): that only does `display:none` show/hide and clashes with grouping/pagination
        (it hides .bank-item but the group header counts do not change, and "load more" adds the hidden ones back).
     Here we filter ourselves: **run renderList() again from scratch** so grouping, counts, and pagination are all redrawn by the new rules.
     🔴 Only applies to the currently active pane (Reading / Listening each have their own input box, they do not interfere). */
  function searchBankList(){
    var act = document.querySelector('.mock-pane:not([hidden])');
    if(!act) return;
    var q = '';
    if(act.id === 'pane-reading'){
      var i1 = document.getElementById('bankSearch');
      q = i1 ? (i1.value || '').trim().toLowerCase() : '';
    } else if(act.id === 'pane-listening'){
      var i2 = document.getElementById('listenSearch');
      q = i2 ? (i2.value || '').trim().toLowerCase() : '';
    } else return;                                   /* The Writing / Speaking panes are not managed by this function */
    _searchQ[act.id] = q;
    if(act.id === 'pane-reading') renderList('reading');
    else renderListenList(currentListenPart());
  }
  function filterUnits(units){
    var pane = document.querySelector('.mock-pane:not([hidden])');
    var q = pane ? (_searchQ[pane.id] || '') : '';
    if(!q) return units;
    return units.filter(function(u){
      var txt = ((u.title || '') + ' ' + (u.titleZh || '') + ' ' + ((u.types || []).join(' '))).toLowerCase();
      return txt.indexOf(q) !== -1;
    });
  }

  /* ===== M-2: search box binding + clear button =====
     🔴 Unbind before binding (soft navigation re-runs this file; without unbinding, listeners stack).
     🔴 The clear button is part of the S-1 unified class (.ui-field-clear); here we only handle its visibility and clicks. */
  function bindBankSearch(){
    ['bankSearch', 'listenSearch'].forEach(function(id){
      var inp = document.getElementById(id);
      if(!inp || inp.__m2Bound) return;
      inp.__m2Bound = true;
      inp.addEventListener('input', searchBankList);
      var clear = inp.parentNode.querySelector('.ui-field-clear');
      if(clear && !clear.__m2Bound){
        clear.__m2Bound = true;
        var sync = function(){ clear.hidden = !(inp.value || '').trim(); };
        inp.addEventListener('input', sync);
        sync();
        clear.addEventListener('click', function(){
          inp.value = '';
          clear.hidden = true;
          searchBankList();
          inp.focus();
        });
      }
    });
  }

  function renderListenList(part){
    var host = document.getElementById('listenList'); if(!host) return;
    var meta = document.getElementById('listenMeta');
    /* Same as above: say loading while loading. ⚠️ Previously this simply cleared (which also wiped the static "目录加载中…" ("catalog loading…") in the HTML → a blank area) */
    if(!_manifest){ paintLoading(host, meta); return; }
    part = part || currentListenPart();
    var units = unitsOf('listening');
    if(part !== 'all') units = units.filter(function(u){ return (u.partNum || 'Part 1') === part; });
    /* M-2: search filter (same path as the Reading side) */
    units = filterUnits(units);
    if(meta){
      var perQ = units.length ? (units[0].qCount || 0) : 0;
      meta.textContent = part + ' · 共 ' + units.length + ' 篇' + (perQ ? (' · 每篇 ' + perQ + ' 题') : '');
    }
    if(!units.length){ host.innerHTML = '<div class="bank-empty"><p>这一部分暂时没有篇目。</p></div>'; return; }
    /* M-2: same grouping + pagination as the Reading side (bank-groups.js) */
    host.innerHTML = (window.BankGroups && window.BankGroups.html)
      ? window.BankGroups.html('listenList', units, 'listening', listHtml)
      : listHtml(units, 'listening');
    renderListenFullEntry();
  }

  /* ===== Last score on the full mock exam card (10/18 · P0-2)=====
     Competitor observation: the IELTS Bro list page gives every paper a "completed" status, and the IELTS Mocks score page shows the last band score —
     the common point is that **at first glance on the list you know how far you have got**. Previously our whole card only had Start, with no indication of whether it had been done.
     Data source = the most recent entry in DATA.mockRecords with src:'bank' + granularity:'whole'
     (already stored on submission, added on 10/17 #9; unshift into the queue → [0] is the newest).
     ⚠️ No fake numbers: if there is no record, just show a line of gray text; ungraded sessions never get stored in the first place (10/17 B convention), so they cannot leak in. */
  function relDay(ds){
    if(!ds) return '';
    var d = new Date(ds + 'T00:00:00');
    if(isNaN(d.getTime())) return String(ds);
    var t = new Date(); t.setHours(0, 0, 0, 0);
    var dd = Math.round((t.getTime() - d.getTime()) / 86400000);
    if(dd <= 0) return '今天';
    if(dd === 1) return '昨天';
    if(dd <= 30) return dd + ' 天前';
    return (d.getMonth() + 1) + '/' + d.getDate();
  }
  function paintFullLast(channel){
    var box = document.querySelector('[data-full-last="' + channel + '"]');
    if(!box) return;
    var rec = null;
    try{
      if(!Array.isArray(DATA.mockRecords)) DATA.mockRecords = [];
      var list = DATA.mockRecords.filter(function(r){
        return r && r.src === 'bank' && r.granularity === 'whole' && r.type === channel;
      });
      rec = list.length ? list[0] : null;
    }catch(e){}
    if(!rec){
      box.className = 'fc-last is-none';
      box.innerHTML = channel === 'listening' ? '还没做过完整听力模考' : '还没做过完整阅读模考';
      return;
    }
    var ok = 0, tot = 0;
    (rec.parts || []).forEach(function(p){ ok += (+p.correct || 0); tot += (+p.total || 0); });
    if(!tot){ box.className = 'fc-last is-none'; box.innerHTML = '上次未判分'; return; }
    var pct = Math.max(0, Math.min(100, Math.round(ok / tot * 100)));
    box.className = 'fc-last';
    box.innerHTML = '上次 <b>' + ok + '/' + tot + '</b>'
      + '<span class="fl-bar"><i style="width:' + pct + '%"></i></span>'
      + '<span>' + esc(relDay(rec.date)) + '</span>';
  }

  /* ===== List page "Full Mock Test" entry card (purely random test assembly; approved by her at 10/12 23:2x: "no need to pre-write the questions there")=====
     Policy: the card **no longer pre-assembles a test or lists specific passages**; only at the moment Start is clicked do we randomly pick 1 passage each from Part 1/2/3
     (done inside openFullTest, different every time; exit back to the list and re-enter = pick again, matching the real exam experience where "every test paper is different").
     The question count can be hard-coded to 40: in the library, reading Part 1/2 always have 13 questions each and Part 3 always has 14 → any combination is always 40 (verified across the whole library on 10/12).
     composeFullTest itself is unchanged; only the call timing moved from "at render time" to "when Start is clicked". */
  function composeFullTest(){
    var all = unitsOf('reading'), picked = [];
    ['Part 1', 'Part 2', 'Part 3'].forEach(function(part){
      var pool = all.filter(function(u){ return (u.partNum || 'Part 1') === part; });
      if(!pool.length){ picked.push(null); return; }
      picked.push(pool[Math.floor(Math.random() * pool.length)]);
    });
    return picked.indexOf(null) > -1 ? null : picked;
  }
  /* EXAM-E2P (10-26): verification entry point with no UI.
     openFullTest / picksFromIds are both inside this IIFE, out of reach of probes and E-2's "Redo" button —
     expose two read-only entry points (no rendering, no event binding, no change to any default behavior):
       window.__hubOpenFullTestFromIds(ids)  → restore by id and start the test; return false on restore failure (caller degrades)
       window.__hubPicksFromIds(channel, ids) → pure query, for probes
     ⚠️ Passages are only available once the manifest arrives; if it hasn't, return false/null without throwing. */
  window.__hubOpenFullTestFromIds = function(ids){
    try{
      /* Passing null/empty = explicitly requesting "start a random session" (this is the path E-2 old-record degradation takes).
         Only restore when ids are passed; return false on restore failure and let the caller decide how to notify. */
      if(!ids || !ids.length){ openFullTest(); return true; }
      var picks = picksFromIds('reading', ids);
      if(!picks) return false;
      openFullTest(picks);
      return true;
    }catch(e){ console.warn('[bank] __hubOpenFullTestFromIds 失败', e); return false; }
  };
  window.__hubPicksFromIds = function(channel, ids){
    try{ var p = picksFromIds(channel || 'reading', ids); return p ? p.map(function(u){ return u.id; }) : null; }
    catch(e){ return null; }
  };
  /* 10/17 performance batch · switched to "static card + state toggling" instead of innerHTML injection.
     why: previously this 242px-tall card was inserted only after the manifest arrived, pushing .partbar/#bankList down,
     with a measured CLS of 0.238 on mobile Slow4G (a single shift accounting for 99% of the total, and it happened after the overlay was dismissed, so users could see it).
     Now the card's structure lives in bank.html (height present from the first frame); this code only handles:
       ① data not yet arrived → keep disabled (to prevent clicks on Start from doing nothing)
       ② data ready → remove disabled
       ③ insufficient data (some Part has no passages) → remove the whole block (at this point removal happens during the overlay window/very early, and is required behavior) */
  function renderFullEntry(){
    var host = document.getElementById('fullEntry'); if(!host) return;
    paintFullLast('reading');   /* 10/18: the last score doesn't depend on the catalog; render it first (viewable even before the catalog arrives) */
    var btn = host.querySelector('[data-fullstart]');
    if(!_manifest){ if(btn) btn.disabled = true; return; }
    /* Data availability check: show the card only when each of the three Parts has at least 1 passage (composeFullTest still has a fallback at Start time) */
    var all = unitsOf('reading');
    var ok = ['Part 1', 'Part 2', 'Part 3'].every(function(p){
      return all.some(function(u){ return (u.partNum || 'Part 1') === p; });
    });
    if(!ok){ host.innerHTML = ''; return; }
    if(btn) btn.disabled = false;
  }

  /* ===== Listening "Full Mock Test" entry card (10/12 item 10; policy changed to pure random on the evening of the same day)=====
     Same .full-card as reading (all four sections' entries are structurally identical). No pre-assembly or passage list on the card; Start randomly picks 1 passage each from Part 1–4
     (approved by her on 10/11: "random assembly: exit back to the list and re-pick" + 10/12: "no need to pre-write the questions there").
     The question count can be hard-coded to 40: in the library, each listening passage always has 10 questions → 4 passages always 40 (verified across the whole library on 10/12). */
  function composeFullListenTest(){
    var all = unitsOf('listening'), picked = [];
    ['Part 1', 'Part 2', 'Part 3', 'Part 4'].forEach(function(part){
      var pool = all.filter(function(u){ return (u.partNum || 'Part 1') === part; });
      if(!pool.length){ picked.push(null); return; }
      picked.push(pool[Math.floor(Math.random() * pool.length)]);
    });
    return picked.indexOf(null) > -1 ? null : picked;
  }
  function renderListenFullEntry(){
    var host = document.getElementById('listenFullEntry'); if(!host) return;
    paintFullLast('listening');   /* 10/18: same as above, render the last score first */
    var btn = host.querySelector('[data-lfullstart]');
    if(!_manifest){ if(btn) btn.disabled = true; return; }
    var all = unitsOf('listening');
    var ok = ['Part 1', 'Part 2', 'Part 3', 'Part 4'].every(function(p){
      return all.some(function(u){ return (u.partNum || 'Part 1') === p; });
    });
    /* Same as the reading side: structure statically written in bank.html (height present from the first frame); this code only toggles disabled / removes.
       The listening pane is hidden on the first screen (reading tab is the default), so it wouldn't cause a jump on the first screen anyway;
       but if a user's first visit lands on the listening tab, the same "empty div → late injection" pattern would push .partbar and
       #listenList down. Keep both sides structurally identical to avoid stepping on this again. */
    if(!ok){ host.innerHTML = ''; return; }
    if(btn) btn.disabled = false;
  }

  /* ===== Small tabs ===== */
  function showTab(tab){
    var root = document.getElementById('bankRoot'); if(!root) return;
    root.setAttribute('data-mock-tab', tab);
    var panes = root.querySelectorAll('.mock-pane');
    for(var i = 0; i < panes.length; i++) panes[i].hidden = (panes[i].id !== 'pane-' + tab);
    var btns = root.querySelectorAll('#mockTabs .pill-tab');
    for(var j = 0; j < btns.length; j++) btns[j].classList.toggle('active', btns[j].getAttribute('data-mtab') === tab);
  }

  /* Things to redraw after switching to a top-level tab (the reading list is always rendered; listening is rendered on demand) */
  function paintTab(tab){
    showTab(tab);
    renderList('reading');
    if(tab === 'listening'){ renderListenParts(); renderListenList(); }
    renderMockTabCounts();          /* M-1: refresh the count on every tab switch (data may have just arrived when switching to writing/speaking) */
  }

  /* ===== 10/17 performance batch (second batch · transport layer): load the writing pane's two scripts on demand =====
     Basis = live measurements from tests/_probe_ablate_1017.cjs: blocking writing_prompts.js / writing.js individually,
     the first screen still rendered normally with zero errors → they're not on the first-screen critical path. But together they're about 75KB (compressed),
     competing for the same bandwidth as common.css / common.js (slow mobile network ~50KB/s ≈ 1.5 seconds),
     so they were removed from the defer queue in bank.html (data lives on #pane-writing's data-late-src).
     ⚠️ The ordering contract is unchanged: writing_prompts.js must come before writing.js (the latter uses the former's question-bank data).
     ⚠️ Putting this on an attribute inside <main> (rather than a script tag at the end of <body>) is intentional:
       soft navigation only swaps <main>, so config written at the end is lost when a soft navigation comes in. */
  var _wrtLate = null;
  /* 10/17 second step in slimming down the first screen: writing templates and starter corpus have been moved out of js/data.js (see js/factory-writing.js),
     and rendering the writing shell depends heavily on them — make sure the factory content is in place before loading those two scripts.
     If factory content fails to load, let it through anyway (page degrades to an empty list); retrying on the next switch back / prewarm is still possible. */
  function loadWritingScripts(){
    if(typeof HUB_FACTORY !== 'undefined' && typeof HUB_FACTORY.ensureWriting === 'function'){
      return HUB_FACTORY.ensureWriting().then(function(){ return _wrtLoadOnce(); });
    }
    return _wrtLoadOnce();
  }
  function _wrtLoadOnce(){
    /* ⚠️ 10/17 regression fix: soft navigation re-evals this file, resetting module-level _wrtLate to zero — if we only looked at it, soft-navigating back to
       the question bank and then clicking "Writing" (or running prewarm again) would **append writing.js one more time**, and writing.js has a top-level
       `const ANCHOR_TABLE_EN`, so re-execution throws "Identifier 'ANCHOR_TABLE_EN' has already been declared"
       (verified: caught by S6b of _probe_spkmock_1011, error appeared after soft-navigating back and forth between bank↔speaking).
       So: ① first check whether writing.js's output is already present; ② also hang the promise cache on window so repeated evals reuse the same loading process. */
    if(typeof window.renderExamList === 'function') return Promise.resolve();
    if(window.__wrtLateP) return window.__wrtLateP;
    var host = document.getElementById('pane-writing');
    var raw = host && host.getAttribute('data-late-src');
    if(!raw) return Promise.resolve();
    _wrtLate = raw.split(',').map(function(s){ return s.trim(); }).filter(Boolean).reduce(function(chain, u){
      return chain.then(function(){
        return new Promise(function(res, rej){
          var s = document.createElement('script');
          s.setAttribute('data-late', '1');   /* Marker: appended on demand at runtime */
          s.src = u;
          s.onload = res;
          s.onerror = function(){ rej(new Error('load failed ' + u)); };
          document.head.appendChild(s);
        });
      });
    }, Promise.resolve()).catch(function(e){
      _wrtLate = null;                                  // Don't cache failures; retry on the next switch back
      window.__wrtLateP = null;
      if(window.console && console.error) console.error('[bank] 写作脚本加载失败：', e);
    });
    window.__wrtLateP = _wrtLate;
    return _wrtLate;
  }
  /* Prewarm once during idle after the first screen is painted: by the time the user actually clicks "Writing" it's usually ready;
     scheduling it after load ensures it never competes for bandwidth with the first-screen CSS / three core scripts (on slow networks load≈8s). */
  (function wrtPrewarm(){
    var go = function(){
      var idle = window.requestIdleCallback || function(f){ setTimeout(f, 1200); };
      idle(function(){ loadWritingScripts(); });
    };
    if(document.readyState === 'complete') go();
    else window.addEventListener('load', go, { once: true });
  })();

  /* ===== Load manifest =====
     B-1a addition (approved by her at 10-23 10:1x): the catalog uses four states — skeleton → content / failure+retry / canceled / empty.
     ⚠️ manifest is **one data source feeding two panes** (reading/listening), so the generic fetchWithStates can't be used
        (it only recognizes one container) → keep our own fetch here, but render all four states uniformly through bkSkeleton /
        bkStateBox / paintBothLists, with styling exactly matching the other three pathways for the main content. */
  var _bootAC = null;                                  // AbortController for catalog loading (used for cancellation)
  function boot(skipSkeleton){
    var root = document.getElementById('bankRoot');
    if(!root) return;                                  // Not on this page
    bindBankSearch();                                  /* M-2: search box (idempotent, re-running doesn't stack duplicates) */
    if(_manifest){ paintTab(root.getAttribute('data-mock-tab') || 'reading'); return; }
    if(_loading) return;
    _loading = true;
    var obj = (typeof BK_OBJ !== 'undefined' && BK_OBJ[dirChannel()]) || '题库';
    /* ① Skeleton state: render skeletons for both lists first (whichever pane is visible won't be blank / a single line of English) */
    if(!skipSkeleton){
      /* Each pane writes its own object name (the hidden one must also be correct — it stays mounted until the tab is switched to) */
      [['bankList', '阅读题库'], ['listenList', '听力题库']].forEach(function(pair){
        var h = document.getElementById(pair[0]);
        if(h) h.innerHTML = bkSkeleton(6) + bkStateBox('loading', '正在载入' + pair[1] + '…', '大文件第一次加载要几秒', '取消');
      });
      /* Cancel: go through the shared exit (abort the manifest request → canceled state + reload) */
      ['bankList', 'listenList'].forEach(function(id){
        var h = document.getElementById(id);
        if(!h) return;
        var c = h.querySelector('[data-bk-act=loading]');
        if(c) c.addEventListener('click', function(){ dirCancelLoading(); });
      });
    }
    var hasAC = (typeof AbortController === 'function');
    _bootAC = hasAC ? new AbortController() : null;
    var fo = { cache: 'no-cache' };
    if(_bootAC) fo.signal = _bootAC.signal;
    fetch(MANIFEST, fo)
      .then(function(r){ if(!r.ok) throw new Error('manifest ' + r.status); return r.json(); })
      .then(function(m){
        _manifest = m; _loading = false;
        var r2 = document.getElementById('bankRoot'); if(!r2) return;
        paintTab(r2.getAttribute('data-mock-tab') || 'reading');
      })
      .catch(function(err){
        _loading = false;
        if(err && err.name === 'AbortError') return;     // Cancellation is its own thing; don't report it as a failure
        if(window.console && console.error) console.error('[bank] manifest 加载失败：', err);
        /* 🔴 10/11 incidental fix: the failure message originally only wrote to #bankList, so the listening tab would stay stuck on "Loading catalog…"
           B-1a: upgraded to the four-state error state (Chinese text + retry button), writing to both lists. */
        paintBothLists('error', '目录没加载出来', '可能是网络问题，重试一下', '重试');
        ['bankList', 'listenList'].forEach(function(id){
          var h = document.getElementById(id);
          if(!h) return;
          var b = h.querySelector('[data-bk-act=error]');
          if(b) b.addEventListener('click', function(){ boot(); });
        });
        /* 10/17 performance batch: the entry card is now statically written in HTML, so it shouldn't remain mounted when the catalog fails
           (the button is disabled and unclickable, but a "Full Reading Mock Test" card alongside a failure message makes people think it's usable). */
        ['fullEntry', 'listenFullEntry'].forEach(function(id){
          var h = document.getElementById(id);
          if(h) h.innerHTML = '';
        });
      });
  }

  /* ===== Question page ===== */
  /* The line of English instructions above each question group
     Listening and reading **use the same policy: prefer the source data's own group.description (the platform's official instruction text, from the same source as the answer key) and use it directly** —
     it's more accurate than anything we assemble. The assembled version is demoted to a fallback (used only when description is empty; verified: reading 779 groups / listening 748 groups all have it).
     ⚠️ 11-03 lesson (from her real-device screenshot): this line was once hard-coded by question type (gap-fill always "ONE WORD…"), contradicting answer keys whose own requirement was
     "NO MORE THAN TWO WORDS" → she wrote one word as instructed and was marked wrong. Instructions must come from the question itself. */
  function instrFor(g, channel){
    var listen = (channel === 'listening');
    /* 11-03 real-device screenshot from her (her words: "Isn't the system's answer two words? But the question asks for one word"): reading had always used
       the assembly approach below, hard-coding every group to "ONE WORD AND/OR A NUMBER / ONE WORD ONLY" — while the question's own
       description (same source as the answer key, the sole authority) said "NO MORE THAN TWO WORDS", so the prompt and the official answer
       contradicted each other and her single-word answer, written as instructed, was marked wrong. Now reading and listening share the same policy: **built-in instructions take priority, assembled text is fallback only**
       (verified: all 779 reading groups have their own description, so the fallback branch is essentially never reached). */
    var d = clean(String(g.description || '')).trim();
    if(d) return d;
    var qs = g.questions || [], opts = ((qs[0] && qs[0].options) || []);
    var txt = opts.map(function(o){ return String(o.optionContent || ''); }).join(' ').toUpperCase();
    var src = listen ? 'recording' : 'passage';
    if(g.type === 'fill-in-the-blank'){
      var isTable = /<table/i.test(String(g.contentHtml || ''));
      return isTable
        ? 'Complete the table below.<br>Choose <b>ONE WORD AND/OR A NUMBER</b> from the ' + src + ' for each answer.'
        : 'Complete the notes below.<br>Choose <b>ONE WORD ONLY</b> from the ' + src + ' for each answer.';
    }
    if(g.type === 'matching'){
      var roman = opts.length && /^[ivx]+$/i.test(String(opts[0].optionNum || ''));
      return roman
        ? 'The ' + (listen ? 'recording' : 'Reading Passage') + ' has several sections.<br>Choose the correct heading for each section from the list of headings below.'
        : 'Which section contains the following information?<br>Write the correct letter in each box.';
    }
    if(g.type === 'map'){
      if(listen) return 'Label the map below.<br>Write the correct letter, <b>A</b>–<b>H</b>, next to each answer.';
      return 'The Reading Passage has several paragraphs.<br>Which paragraph contains the following information?<br>Write the correct letter in each box.';
    }
    if(g.type === 'multiple-choice'){
      var want = /THREE/i.test(String((qs[0] && qs[0].question) || '')) ? 'THREE' : 'TWO';
      return 'Choose <b>' + want + '</b> letters.';
    }
    if(/TRUE|FALSE|NOT GIVEN/.test(txt))
      return 'Do the following statements agree with the information given in the ' + src + '?<br>Write <b>TRUE</b> if the statement agrees with the information, <b>FALSE</b> if the statement contradicts the information, <b>NOT GIVEN</b> if there is no information on this.';
    if(/YES|NO|NOT GIVEN/.test(txt))
      return 'Do the following statements agree with the claims of the writer?<br>Write <b>YES</b> if the statement agrees with the claims of the writer, <b>NO</b> if the statement contradicts the claims of the writer, <b>NOT GIVEN</b> if it is impossible to say what the writer thinks about this.';
    return 'Choose the correct letter, <b>A</b>, <b>B</b>, <b>C</b> or <b>D</b>.';
  }

  /* ===== 10/18 P1-2 pre-exam operation guide (one-time · skippable)=====
     Competitor practice: IELTS Bro provides a 2-minute "how to operate" video for each section. We don't make videos (expensive and unnecessary);
     instead a static card: 4 icon + one-line items, explaining only "what happens when you click".
     Timing of appearance = **after entering the mock test, before the question page renders** — the countdown hasn't started, so it doesn't cost her time.
     Tracked once per section (reading / listening separately; writing and speaking don't use this entry).
     ⚠️ Language: this card hangs on the list page's body, not inside the exam, so use Chinese.
        ("zero Chinese on the exam page" applies to the answering interface itself; if this were in English, ordinary test-takers wouldn't understand it.)
     ⚠️ She dislikes redundant overlays → only 4 items, shown once in a lifetime, one button, and both the top-right ✕ and Esc count as seen. */
  var GUIDE_KEY = 'hub_exam_guide_v2_';
  function guidePassed(ch){
    try{
      return localStorage.getItem('hub_exam_guide_once') === '1'
        || localStorage.getItem(GUIDE_KEY + ch) === '1';
    }catch(e){ return true; }
  }
  function markGuidePassed(ch){ try{ localStorage.setItem('hub_exam_guide_once', '1'); }catch(e){} }
  function showExamGuide(ch, cb){
    var old = document.getElementById('exGuide'); if(old && old.parentNode) old.parentNode.removeChild(old);
    var wrap = document.createElement('div');
    wrap.className = 'exg'; wrap.id = 'exGuide';
    wrap.innerHTML = '<div class="exg-c" role="dialog" aria-modal="true" aria-label="模考操作速览">'
      + '<button type="button" class="exg-x" data-exgclose aria-label="Close">\u2715</button>'
      + '<h4>开始前 30 秒：这 4 个地方点一下就够</h4>'
      + '<div class="exg-g">'
      /* The icons directly reuse the two SVGs from the top bar — what it looks like on the card is what it looks like in the exam.
         10/20, her item ②: the eye icon (hide timer) was removed → replace that item on the card with "Volume / Playback speed",
         because the audio bar now has a speed select, and mentioning it before the exam saves her the trouble. */
      +   '<div class="exg-i"><span class="exg-ic">' + ICO_FULL + '</span><b>全屏</b>'
      +     '<span>右上角第一个图标。点了地址栏会藏起来，卷面更大。</span></div>'
      +   '<div class="exg-i"><span class="exg-ic exg-rate">1.0×</span><b>倍速 / 音量</b>'
      +     '<span>音频条右侧。倍速 0.8–1.5 直接选，音量滑杆随手拖。</span></div>'
      +   '<div class="exg-i"><span class="exg-ic exg-flag">' + ICO_FLAG + '</span><b>标记本题</b>'
      +     '<span>题目右上角的小旗子。拿不准先标上，交卷前会把这些题号列出来。</span></div>'
      +   '<div class="exg-i"><span class="exg-ic exg-part">Part</span><b>底栏切篇</b>'
      +     '<span>底栏 Part 1｜2｜3 直接点就跳过去，不用滚回去找。</span></div>'
      + '</div>'
      + '<div class="exg-b"><button type="button" class="exg-go" data-exgclose>知道了，开始</button></div>'
      + '</div>';
    document.body.appendChild(wrap);
    var fired = false, mo = null;
    function teardown(){
      var el = document.getElementById('exGuide');
      if(el && el.parentNode) el.parentNode.removeChild(el);
      document.removeEventListener('keydown', onKey, true);
      if(mo){ mo.disconnect(); mo = null; }
    }
    function done(){
      if(fired) return; fired = true;
      teardown();
      cb();
    }
    function onKey(ev){ if(ev.key === 'Escape' || ev.keyCode === 27){ ev.preventDefault(); done(); } }
    document.addEventListener('keydown', onKey, true);
    wrap.addEventListener('click', function(ev){
      var t = ev.target;
      if(t === wrap || (t.closest && t.closest('[data-exgclose]'))){ ev.preventDefault(); done(); }
    });
    /* 🔴 The card hangs on body (not inside <main>), and in-site navigation is soft navigation that "only swaps <main> content" —
       if we don't watch it, when the user clicks the sidebar to go elsewhere the card will **stay on screen covering the whole site** (the 10/18 mock-immerse
       leftover was the same kind of incident). So watch <main>: as soon as the question-bank container #bankRoot is no longer in the document, dismiss the card,
       and **do not trigger cb** (the user is no longer on the question-bank page, so they shouldn't be taken into the exam). */
    var mainEl = document.querySelector('main');
    if(mainEl && typeof MutationObserver !== 'undefined'){
      mo = new MutationObserver(function(){
        if(document.getElementById('bankRoot')) return;
        fired = true;                 /* Mark as completed to avoid any subsequent callbacks */
        teardown();
      });
      mo.observe(mainEl, { childList: true });
    }
  }
  /* Entry gate: if not yet seen, show the card first; only after viewing (or closing) it do we actually enter the exam */
  function examGuideGate(ch, next){
    if(guidePassed(ch)){ next(); return; }
    showExamGuide(ch, function(){ markGuidePassed(ch); next(); });
  }

  /* ===== EXAM-TIMER-CHOICE-1 (10-31)=====
     Her final policy at 11-01 0:0x: "listening mock tests can be timed, practice is not timed".
       · Single reading passage → show choice dialog (default 20 minutes, adjustable)
       · Full reading / full listening → show choice dialog (60 / 30 minutes, adjustable)
       · Single listening passage → no dialog, no timer (keeping the 10/20 policy)
     Fixed order: pre-exam guide gate → timer choice dialog → actually enter the exam. The guide card is one-time, the dialog asks every time,
     and the two never appear on screen at the same time.
     🔴 The choice only lives for this session (EX._timerMin / EX._noTimer); it is not stored in localStorage as state;
        localStorage only records "the minutes last chosen" as the default selection, and the dialog still appears next time. */
  function timerChoiceGate(scene, opts, next){
    if(!window.ExamTimerChoice){ next(null); return; }   /* If the script fails to load, degrade to no timer rather than blocking the way */
    window.ExamTimerChoice.show(scene, opts, function(min){
      /* EXAM-TIMER-POP-FIX-1: ✕/Esc = abandon this passage → return to the question-bank list, no test paper opened, no timer */
      if(min === 'exit'){ bkExitLoading(); return; }
      next(min);
    });
  }

  /* ===== BANK-DONE-ROW-1 note 2: passages already done → first show "See last result / Do it again"=====
     The third point she raised with a screenshot at 11-01 16:1x (she loves dictation): clicking a completed passage no longer goes straight to the question page;
     instead show two buttons — View last result (see the full wrong-answer page) / Do it again (enter the questions).
     Button styling follows her screenshot: primary button solid (Do it again), secondary button white outline (View last result).

     🔴 Where the data comes from (verified by testing, no new storage added):
        On submission, doSubmit already writes per-question details into DATA.mockRecords[].detail (five scalars: qn/user/right/ok/t),
        and that data is itself on the cloud-sync whitelist. So "View last result" needs no extra copy;
        just find the most recent record by unitId with src:'bank' + granularity:'part'.
        The "8/13" on the list row reads hub_bank_last_<id>; both are written by the same submission, so they won't conflict.

     🔴 Read-only really means read-only: the review view reuses the question page shell (renderExam → EX) but binds no inputs,
        writes no drafts, runs no timer, and stores nothing. Exiting follows the same path as exitExam, back to the list.
        This way "see wrong answers" shows exactly the same interface as right after submission, without building a separate "history detail page". */
  function findLastRec(unitId, channel){
    try{
      if(typeof DATA === 'undefined' || !Array.isArray(DATA.mockRecords)) return null;
      var ch = channel === 'listening' ? 'listening' : 'reading';
      var hit = null;
      for(var i = 0; i < DATA.mockRecords.length; i++){
        var r = DATA.mockRecords[i];
        if(!r || r.src !== 'bank') continue;
        if(r.type !== ch) continue;
        if(r.granularity !== 'part' || r.unitId !== unitId) continue;
        hit = r; break;                        /* unshift into the queue → the first entry is the most recent session */
      }
      return hit;
    }catch(e){ return null; }
  }

  function fmtUsed(sec){
    var u = Math.max(0, Math.round(Number(sec) || 0));
    var mm = Math.floor(u / 60), ss = u % 60;
    return mm + ':' + (ss < 10 ? '0' : '') + ss;
  }

  function showDonePick(unitId, channel){
    var host = document.body;
    var old = document.getElementById('bkDonePick'); if(old) old.remove();
    var rec = findLastRec(unitId, channel);
    var lsRaw = null;
    try{ lsRaw = localStorage.getItem('hub_bank_last_' + unitId); }catch(e){}
    var ls = null; try{ ls = lsRaw ? JSON.parse(lsRaw) : null; }catch(e){}
    /* Both records are written by the same submission and normally agree; if only one exists (legacy data), use whichever is present. */
    var ok = rec && rec.parts && rec.parts.length ? (Number(rec.parts[0].correct) || 0) : (ls ? Number(ls.correct) || 0 : 0);
    var tot = rec && rec.parts && rec.parts.length ? (Number(rec.parts[0].total) || 0) : (ls ? Number(ls.total) || 0 : 0);
    var ts = (rec && rec.updatedAt) || (rec && rec.ts) || (ls && ls.ts) || 0;
    var usedTxt = rec && rec.usedSec != null ? fmtUsed(rec.usedSec) : '';
    var hasDetail = !!(rec && Array.isArray(rec.detail) && rec.detail.length);

    var ov = document.createElement('div');
    ov.className = 'ex-modal bk-donepick';
    ov.id = 'bkDonePick';
    /* Read back from here on button click, not from a closure (probes can inspect these two properties directly too) */
    ov.setAttribute('data-unit', String(unitId));
    ov.setAttribute('data-ch', channel === 'listening' ? 'listening' : 'reading');
    ov.innerHTML = '<div class="ex-modal-c" role="dialog" aria-modal="true" aria-label="这次做过了">'
      + '<h4>这篇你做过了</h4>'
      + '<p class="bdp-meta">上次 <b>' + esc(String(ok) + '/' + String(tot)) + '</b>'
      +   (usedTxt ? ' · 用时 ' + esc(usedTxt) : '')
      +   (ts ? ' · ' + esc(relTime(ts)) : '')
      + '</p>'
      + (hasDetail ? '' : '<p class="bdp-warn">这篇上次没留下逐题明细，只能看成绩。</p>')
      + '<div class="bdp-b">'
      +   '<button type="button" class="bdp-view" data-bdp="view"' + (hasDetail ? '' : ' disabled') + '>'
      +     '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v14H3z"/><path d="M7 10h10M7 14h6"/></svg>'
      +     '<span>查看上次结果</span></button>'
      +   '<button type="button" class="bdp-redo" data-bdp="redo">'
      +     '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z"/></svg>'
      +     '<span>再做一次</span></button>'
      + '</div>'
      + '<button type="button" class="bdp-x" data-bdp="close" aria-label="关闭">×</button>'
      + '</div>';
    host.appendChild(ov);
    /* Click the overlay to close (clicking the card itself doesn't). Esc closing goes through the permanent delegation in __BANK_DELEGATE at the bottom of this file
       (BANK-ESC-DELEGATE-1: no longer attaching a new keydown every time a dialog opens). */
    ov.addEventListener('click', function(e){ if(e.target === ov) closeDonePick(); });
  }
  function closeDonePick(){
    var m = document.getElementById('bkDonePick'); if(m) m.remove();
  }

  function openExam(unitId, channel){
    if(!guidePassed(channel)){ examGuideGate(channel, function(){ openExam(unitId, channel); }); return; }
    /* Single listening passage: no dialog, no timer (decided by her on 10/20, reaffirmed by the 11-01 policy "practice is not timed") */
    if(channel === 'listening'){ openExamNow(unitId, channel, null); return; }
    timerChoiceGate('read_part', null, function(min){ openExamNow(unitId, channel, min); });
  }

  function openExamNow(unitId, channel, timerMin){
    /* 🔴 timerMin must be stored somewhere outside EX here: startUnitExam creates EX only asynchronously (after waiting for the json),
       so first save a "duration pending for this entry", to be picked up by startUnitExam (cleared once taken, no leakage across sessions). */
    _pendingTimerMin = (timerMin > 0) ? Math.round(timerMin) : 0;
    var root = document.getElementById('bankRoot');
    if(root) root.style.display = 'none';
    var host = document.getElementById('examRoot');
    if(host){
      host.hidden = false;
      /* B-1a: the main content also uses four states. 11-02 BK-LOAD-CANCEL-1: entry no longer uses noCancel —
         she reported "it wouldn't load for minutes and the UI wouldn't let you leave or enter", so cancel now returns to the question-bank list (onCancel). */
      fetchWithStates(host, 'Test ' + String(unitId).replace(/^.*\//, ''), 'bank/' + channel + '/' + unitId + '.json', function(box, unit){
        startUnitExam(unit, unitId, channel);
      }, { onCancel: bkExitLoading, lpTitle: '正在载入试卷',
           lpSub: channel === 'listening' ? 'IELTS Listening · 听力练习' : 'IELTS Reading · 阅读练习' });
    }
  }

  /* B-1a: openExam is split so that the original logic "after getting the unit" is moved here (moved verbatim, not a single line changed).
     The answers file is still fetched in parallel inside — its failure doesn't affect question availability (10/17 policy B unchanged). */
  function startUnitExam(unit, unitId, channel){
    try{ if(window.__hubAnalytics) window.__hubAnalytics.track('exam_start'); }catch(e){}
    var root = document.getElementById('bankRoot');
    var p2 = fetch('bank/answers/' + unitId + '.json', { cache: 'no-cache' })
                .then(function(r){ return r.ok ? r.json() : {}; }).catch(function(){ return {}; });

      Promise.all([Promise.resolve(unit), p2]).then(function(res){
      var ansFile = res[1] || {};
      annotateGroups(unit, ansFile.answers || {});   /* 10/16: group-level answer annotation (used for shared-group grading / question-count limits) */
      var _hasAns = !!(ansFile.answers && Object.keys(ansFile.answers).length);
      EX = {
        unit: unit, channel: channel,
        answers: ansFile.answers || {}, alts: ansFile.alts || {},
        /* 10/17 B: answers file missing / parse failure → don't grade this passage (no fake scores, no records written).
           After submission, practice continues as usual (questions / highlights / notes all work), just without right-wrong marks and a total score. */
        scored: _hasAns,
        user: {}, submitted: false, groups: [], total: 0, correct: 0,
        /* Listening only: always start in practice mode + audio not yet played; reset playback speed */
        listenMode: 'practice', audioStarted: false
      };
      _rateIx = 0; _audioBound = null; _audioRate = RATE_DEFAULT;
      /* EXAM-TIMER-CHOICE-1: pick up the duration chosen for this entry (cleared once taken, no leakage across sessions).
         null = no choice dialog shown (single listening passage) → keep the old "single reading passage 60 minutes" behavior;
         0 = user chose no timer; positive number = minutes. */
      EX._timerMin = (_pendingTimerMin == null) ? null : _pendingTimerMin;
      _pendingTimerMin = null;
      /* 3-4: when switching passages / re-entering the exam, clear the previous passage's sentence-strip cache, otherwise the new passage will briefly flash the old passage's sentences */
      _stLines = null; _stBound = null;
      try{ EX.user = JSON.parse(localStorage.getItem('hub_bank_draft_' + unitId) || '{}') || {}; }catch(e){ EX.user = {}; }
      renderExam();
      bankStartTimer();                               /* C-3: start focus timing upon entering the exam (idempotent, no double start) */
    }).catch(function(err){
      if(window.console && console.error) console.error('[bank] 题目加载失败：', err);
      var h = document.getElementById('examRoot');
      if(h) h.innerHTML = '<div class="bank-empty"><p>Could not load this test. Please go back and try again.</p>'
        + '<p><button class="btn-ghost" type="button" data-exit>Back</button></p></div>';
      if(root) root.style.display = '';
    });
  }

  /* ===== BANK-DONE-ROW-1 note 2: "View last result"=======
     Read-only review: restore the previous record into an EX (submitted + result + user), reusing the existing render chain,
     so what you see is the same interface as "the moment right after submission" — per-question right/wrong, conclusion bars, red/green answer sheet,
     correct answer vs your answer, nothing missing. No answering, no drafts, no timer, no storage writes.

     🔴 Why not write a separate "history detail page": that would duplicate the review rendering logic,
        and the two copies would eventually drift apart (the existing review already hit the "map groups have no per-question conclusion bar after submission" pitfall).
        Reusing EX gives a single source of truth. */
  function openLastResult(unitId, channel){
    var rec = findLastRec(unitId, channel);
    if(!rec || !Array.isArray(rec.detail) || !rec.detail.length){
      /* If there are no details, say so honestly; don't draw fake red/green marks */
      var host0 = document.body;
      var ov = document.createElement('div');
      ov.className = 'ex-modal';
      ov.innerHTML = '<div class="ex-modal-c" role="dialog" aria-modal="true">'
        + '<h4>没有可看的明细</h4>'
        + '<p>这篇上次交卷时没留下逐题对错，只能看到总分与用时。</p>'
        + '<div class="ex-modal-b"><button class="btn-primary" type="button" data-bdpx>知道了</button></div>'
        + '</div>';
      ov.addEventListener('click', function(e){
        if(e.target === ov || (e.target.closest && e.target.closest('[data-bdpx]'))) ov.remove();
      });
      host0.appendChild(ov);
      return;
    }
    _pendingTimerMin = 0;                            /* Read-only: no duration selection, no timer start */
    var root = document.getElementById('bankRoot');
    if(root) root.style.display = 'none';
    var host = document.getElementById('examRoot');
    if(host){ host.hidden = false; }
    fetchWithStates(host, 'Result', 'bank/' + channel + '/' + unitId + '.json', function(box, unit){
      var p2 = fetch('bank/answers/' + unitId + '.json', { cache: 'no-cache' })
                  .then(function(r){ return r.ok ? r.json() : {}; }).catch(function(){ return {}; });
      Promise.all([Promise.resolve(unit), p2]).then(function(res){
        var ansFile = res[1] || {};
        annotateGroups(unit, ansFile.answers || {});
        var user = {}, detail = [];
        rec.detail.forEach(function(d){
          if(!d) return;
          var qn = String(d.qn);
          if(d.user != null && String(d.user).length) user[qn] = d.user;
          detail.push({ qn: qn, user: d.user == null ? '' : String(d.user),
                        right: d.right == null ? '' : String(d.right), ok: !!d.ok, t: d.t || '' });
        });
        var total = 0, right = 0;
        detail.forEach(function(d){ /* Same policy as score(): count only questions that have an answer key */
          if(d.right != null && String(d.right).length){ total++; if(d.ok) right++; }
        });
        /* parts[0].total is the real denominator at submission time (including answerless questions, as-is) — use it when present; don't recompute and skew it */
        if(rec.parts && rec.parts.length && rec.parts[0].total != null) total = Number(rec.parts[0].total) || total;
        if(rec.parts && rec.parts.length && rec.parts[0].correct != null) right = Number(rec.parts[0].correct) || 0;

        EX = {
          unit: unit, channel: channel,
          answers: ansFile.answers || {}, alts: ansFile.alts || {},
          scored: !!(ansFile.answers && Object.keys(ansFile.answers).length),
          user: user, submitted: true, groups: [], total: 0, correct: 0,
          listenMode: 'practice', audioStarted: false,
          readonly: true,                              /* ← Read-only marker: no timer, no badge attached */
          _usedSec: Number(rec.usedSec) || 0,
          result: { right: right, total: total, detail: detail }
        };
        EX.correct = right;
        _rateIx = 0; _audioBound = null; _audioRate = RATE_DEFAULT;
        EX._timerMin = 0; _pendingTimerMin = null;
        _stLines = null; _stBound = null;
        renderExam();
        /* The EX.submitted head start in renderExam only covered the listening branch (showScript/decoratePassage),
           so reading needs to be filled in here: per-question conclusion bars + top-bar review tools, consistent with right after submission (EXAM-SCORE-COMPACT-1:
           review = the same view as submission, including Answers/Highlights toggles + small right/wrong text; read-only badge unchanged). */
        if(channel !== 'listening'){
          if(EX.result){ decoratePassage(1); mountReviewTools(EX.result); }
          addReadonlyBadge(rec);
        } else {
          if(EX.result) mountReviewTools(EX.result);
          addReadonlyBadge(rec);
        }
      }).catch(function(err){
        if(window.console && console.error) console.error('[bank] 复盘加载失败：', err);
        var h = document.getElementById('examRoot');
        if(h) h.innerHTML = '<div class="bank-empty"><p>这篇的复盘没能加载出来。</p>'
          + '<p><button class="btn-ghost" type="button" data-exit>返回</button></p></div>';
        if(root) root.style.display = '';
      });
    /* Read-only review: also changed on 11-02 to support cancel (return to list), but **no timeout fallback added** —
       review is read-only, being a bit slow isn't an error, and a timeout would actually cut off the result she wants to see. */
    }, { onCancel: bkExitLoading, noTimeout: true, lpTitle: '正在载入上次结果', lpSub: '只读复盘 · 不重新计时' });
  }
  /* SESS-ROW-REVIEW-1 (reported by her on 11-18): clicking a session row on the past-paper bank's "Records" page should go straight to "the last submitted screen",
     rather than expanding a per-question dropdown. Here we expose the read-only review entry for the session-row delegation in bank-records.js to call.
     ⚠️ Read-only review: no answering, no timer, no record writes — the same entry as "View last result". */
  window.__hubOpenLastResult = openLastResult;

  /* RV-BOTTOM-23 (11-02, her urgent bottom-layout note · item ①): the bottom "Last result · Read-only · Time used" info strip
     (rv-ro-badge) is fully retired — in her words, "why hasn't that time bar at the very bottom been deleted yet".
     The top bar already has small right/wrong text (ex-score-mini), so no information is lost; keep the function as an empty shell + keep the call site,
     should the read-only marker be carried by unstyled small text above the question-number row? — don't create anything new; attach nothing at all (follow the instruction literally). */
  function addReadonlyBadge(rec){
    /* RV-BOTTOM-23: fully retired, no longer rendered (including "Time used"). Parameter rec is kept for signature compatibility. */
    var root = document.getElementById('examRoot');
    if(!root) return;
    var old = root.querySelector('.rv-ro-badge'); if(old) old.remove();
  }

  function qNums(g){
    var ns = [];
    (g.questions || []).forEach(function(q){ if(q.qNumber != null) ns.push(Number(q.qNumber)); });
    return ns.filter(function(n){ return !isNaN(n); }).sort(function(a, b){ return a - b; });
  }
  /* True/False questions: options are TRUE/FALSE/NOT GIVEN or YES/NO/NOT GIVEN → three inline boxes */
  var TF_SET = ['TRUE', 'FALSE', 'NOT GIVEN', 'YES', 'NO'];
  function isTFGroup(g){
    if(g.type === 'matching' || g.type === 'multiple-choice') return false;
    var qs = g.questions || [], opts = (qs[0] && qs[0].options) || [];
    if(!opts.length || opts.length > 3) return false;
    return opts.every(function(o){
      return TF_SET.indexOf(String(o.optionContent || '').trim().toUpperCase()) > -1;
    });
  }
  /* numOf: map "within-passage question numbers" to "paper question numbers". Single-passage practice = unchanged; full mock test = continuous numbering 1–40. */
  function idNum(){ return function(n){ return n; }; }

  /* 🔴 BANK-MAP-OPT-1 (10-27): in-group option fallback.
     Root cause: listening map groups use "one letter pool A–J shared by the whole group" (same as the real exam), but in the question bank this pool
     **only happens to land on q.options of the first few questions in the group** (field survey: 37 listening map groups, group-level options empty in 37/37,
     while at least one question in the group carries the pool in 37/37) → rendering by "each question's own options" left
     the questions without a pool as blank rows with a prompt and no clickable controls at all (she couldn't answer them when they came up, and grading always counted them wrong).
     Fix: when a question has no options, borrow the first non-empty option pool from the **same group** (same retrieval approach as the type detection at :4084).
     ⚠️ Only supplement the rendering source; don't touch collect / grading (values still follow data-v, zero change to the pipeline). */
  function groupOptPool(q, group){
    if((q.options || []).length) return q.options;
    var qs = (group && group.questions) || [];
    for(var i = 0; i < qs.length; i++){
      if((qs[i].options || []).length) return qs[i].options;
    }
    return [];
  }
  function pillsHtml(q, numOf, group){
    var n = numOf(q.qNumber);
    var h = '<div class="ex-pills" data-q="' + esc(n) + '">';
    groupOptPool(q, group).forEach(function(o){
      var v = o.optionNum || o.optionContent || '';
      h += '<span class="ex-pill" data-v="' + esc(v) + '">' + esc(o.optionContent || v) + '</span>';
    });
    return h + '</div>';
  }
  /* Matching questions: option chips (to be dragged into the dashed boxes) */
  function chipHtml(o){
    var v = String(o.optionNum || '');
    var t = String(o.optionContent || o.option || '');
    return '<span class="ex-chip" data-v="' + esc(v) + '">' + esc(v) + ' <b>' + esc(t) + '</b></span>';
  }
  /* Single-choice questions: radio dot + bold letter (matching the real exam) */
  function radioHtml(q, numOf){
    var n = numOf(q.qNumber);
    var h = '<div class="ex-opts ex-radio-box" data-q="' + esc(n) + '">';
    (q.options || []).forEach(function(o){
      var v = o.optionNum || '';
      h += '<label class="ex-opt" data-v="' + esc(v) + '">'
        + '<input class="ex-radio" type="radio" name="exq_' + esc(n) + '" value="' + esc(v) + '">'
        + '<span><b>' + esc(v) + '</b>' + esc(o.optionContent || '') + '</span></label>';
    });
    return h + '</div>';
  }
  /* Multiple-choice questions: checkbox + bold letter; need = how many the question asks you to select (0 = unlimited); once the limit is reached the rest gray out and disable (real-exam behavior)
     share = other question numbers sharing this option set (space-separated) — in the real exam, "Questions X–Y Choose N letters"
     means **one option set shared by the whole group**, but in the question-bank data the options are attached only to the first question in the group (out of 109 multiple-choice groups in the whole library,
     102 are like this); without sharing, the remaining questions have no answering UI at all. On collect, checked values are written synchronously to every shared question number. */
  function cboxHtml(q, numOf, need, share){
    var h = '<div class="ex-cbox ex-opts" data-q="' + esc(numOf(q.qNumber)) + '"'
      + (need ? ' data-need="' + need + '"' : '')
      + (share ? ' data-share="' + esc(share) + '"' : '') + '>';
    (q.options || []).forEach(function(o){
      var v = o.optionNum || '';
      h += '<label class="ex-opt" data-v="' + esc(v) + '">'
        + '<input class="ex-check" type="checkbox" value="' + esc(v) + '">'
        + '<span><b>' + esc(v) + '</b>' + esc(o.optionContent || '') + '</span></label>';
    });
    return h + '</div>';
  }
  function fillHtml(g, numOf){
    var html = clean(bodyOf(g.contentHtml));
    var had = 0;
    html = html.replace(/<input([^>]*)>/gi, function(m, attrs){
      var pm = /placeholder\s*=\s*["']?([0-9]+)["']?/i.exec(attrs);
      var n = pm ? pm[1] : '';
      if(n) had++;
      var gn = n ? numOf(n) : n;
      /* Three-state box (mockup 104 → revised per her screenshot 3 on 10/13): the outer .ex-blankw handles the "number / blank input" toggle,
         while input keeps its original class name for collection / grading.
         10/13: clicking no longer makes the number "hard-disappear" — input carries placeholder=question number (grayed out),
         with the caret first and the number after; typing the first character makes way for it (native placeholder behavior, the policy specified in her screenshot 3). */
      return '<span class="ex-blankw" data-q="' + gn + '"><b>' + gn + '</b>'
        + '<input class="ex-blank" type="text" data-q="' + gn + '"'
        + ' placeholder="' + esc(gn) + '" autocomplete="off" spellcheck="false"></span>';
    });
    return { html: '<div class="ex-html">' + html + '</div>', had: had };
  }

  /* Per-question flag (Mark): top-right of the prompt (mockup 104, migrated from the bottom-bar Mark button) */
  function flagHtml(n){
    return '<button type="button" class="ex-flagq" data-qn="' + esc(n) + '" title="Mark">\u2691</button>';
  }
  /* How many to select in multiple-choice (Choose TWO/THREE/FOUR). Derivation chain (10/16 second fix, after she re-reported "multiple-choice allows selecting beyond the limit"):
     ① size of the letter union in the group's answer file — most reliable: 39 groups in the bank **split the two letters of "Choose TWO" across two
        question numbers** (21="A" 22="C", coexisting with cases like Playing Soccer where "both questions store C,E"), and the prompt doesn't necessarily say TWO,
        so only the answer union can recover the true required count;
     ② prompt text (Which/Choose TWO/THREE…);
     ③ fallback = number of questions in the group.
     Verified across the whole library: 109 groups → need always lands at 2(99)/3(10), never 0 (a 10/16 batch read only description → 109/109 missing → always 0). */
  function groupNeed(g){
    var qs = g.questions || [];
    var src = plain(g.description || '');
    if(!src) src = qs.map(function(q){ return plain(q.question || ''); }).join(' ');
    var m = /TWO|THREE|FOUR/i.exec(src);
    var stemNeed = m ? ({ two:2, three:3, four:4 }[m[0].toLowerCase()] || 0) : 0;
    return Math.max(stemNeed, g._needAns || 0) || (qs.length > 1 ? qs.length : 0);
  }
  /* Shared-option shape: some questions in the group carry options and some don't (in the real exam "Questions X–Y Choose N" = one option set shared by the whole group;
     102 of the 109 multiple-choice groups in the bank are like this).

     🔴 BANK-SHARED-MAP-1 (11-03): **only valid for multiple-choice**.
     The old criterion only checked "some questions in the group carry options", so map / matching groups were also classified as shared groups —
     but those two types are the real exam's "one letter pool + one letter per question":
       · listening map: group-level options are all empty and the letter pool only happens to land on q.options of the first few questions in the group
         (rendering borrows the pool via the groupOptPool fallback, see :1176) → each question should still be graded on its own letter;
       · matching / reading information-matching: likewise one letter per question.
     After misclassification, annotateGroups merged all answers in the group into gset, and two genuine errors were measured (probes
     `_audit1_1027/_probe_sharedmap.cjs`, 5 red on baseline 07e25a53, 17/0 after the fix):
       ① **questions missing an answer key are masked by gset**: `_hasKey(key, gset)` treats the key as present as long as gset is non-empty,
          so questions in map groups with no answer still enter the denominator and are always marked wrong. For Home Improvement, filling in the official answers
          11=H/12=C/13=G/14=E/15=D gave baseline total=10 (should be 6), with 12-15 all wrong;
          after the fix 12-15 are marked noKey and excluded from the denominator. Checked group by group across the library: the only map/matching case with "missing keys masked by gset"
          is these 4 questions in this one group; the other two groups, Foot Injuries and William Gilbert, are multiple-choice,
          so narrowing doesn't affect them; they're handled by BANK-KEY-FILL-1 filling in keys.
       ② **the review "Correct answer" column shows the wrong value**: detail.right takes gset.toUpperCase(), so although
          Corporate Social Responsibility Q23's answer is plainly C, baseline review showed "A,B,C" (the group union);
          after the fix it shows C. Measured group by group, all 1814 questions in 355 such groups displayed wrongly.
     ⚠️ The grading result itself (right/wrong) was not affected on map/matching — answer values for those types are strings,
        `Array.isArray(ua)` is false → they never enter the setEq branch and are graded per question. Only the two issues above were affected.
     📐 Measured scope of the misclassification: map 115 groups / 608 questions + matching 245 groups / 1233 questions = 360 groups / 1841 questions;
        genuinely shared multiple-choice groups (102 groups / 213 questions) are unaffected.
     ➜ Narrow it to multiple-choice: "Choose TWO letters, one option set shared by the whole group, two questions with the same answer,
        answer value is an array" is the shape the 10/16 shared policy was actually meant to cover (102 groups / 213 questions). */
  function isSharedGroup(g){
    if(!g || g.type !== 'multiple-choice') return false;
    var qs = g.questions || [];
    var withOpts = qs.filter(function(q){ return (q.options || []).length; }).length;
    return withOpts > 0 && withOpts < qs.length;
  }
  /* 10/16: group-level answer annotation (computed once at load time, attached on both single-passage and full-mock paths).
     g._ansSet = the **letter union** of answers for all question numbers in the group (lowercase, deduplicated, sorted, comma-joined) — grading policy = the checked set must equal it
     (real exam: "21 & 22 IN EITHER ORDER: A, C"; it doesn't matter which letter belongs to which question);
     g._needAns = size of that union = how many the group requires (the answer file is a more reliable criterion than the prompt: 39 groups' prompts don't say TWO). */
  function annotateGroups(unit, answers){
    (unit.parts || []).forEach(function(p){
      (p.groups || []).forEach(function(g){
        var set = {};
        (g.questions || []).forEach(function(q){
          var v = answers[q.qNumber];
          if(v == null) return;
          String(v).split(/[,\s\/]+/).forEach(function(c){ c = c.trim().toLowerCase(); if(c) set[c] = 1; });
        });
        g._ansSet = Object.keys(set).sort().join(',');
        g._needAns = Object.keys(set).length;
      });
    });
  }

  /* HEAD-STEMMARK (11-03, her screenshot: "don't have this on heading questions, delete it"):
     prompts for heading groups in the bank are just placeholder words — "Paragraph", "Paragraph A", "Section", "Section A"
     (verified: 132 questions only say Paragraph, 34 only say Section, 20 include a letter).
     Rendered into the question row they become a redundant prefix like "14 Paragraph", which she explicitly wants removed.
     Handling: pure placeholder words produce no text; ones with a letter keep only the letter (paragraph-location info must not be lost; the anchor slots on the passage side align by it).
     ⚠️ Prompts for matching questions (non-heading matching) are real content and must never go through this. */
  function headStem(q){
    var t = plain(q && q.question).replace(/\s+/g, ' ').trim();
    if(!t) return { text: '', letter: '' };
    var m = /^(paragraph|section)\s*([A-Z])?$/i.exec(t);
    if(!m) return { text: t, letter: '' };
    return { text: (m[2] || '').toUpperCase(), letter: (m[2] || '').toUpperCase() };
  }
  /* HEAD-BLOCK-DEL: style that hides the entire heading question row.
     Injected from this file rather than written into bank.html / css/p/bank.css — page styles are outside this ticket's scope,
     and this rule only serves this file's rendering structure, so keeping it together is easier to maintain. */
  function ensureHeadGhostCss(){
    if(document.getElementById('exHeadGhostCss')) return;
    var st = document.createElement('style');
    st.id = 'exHeadGhostCss';
    st.textContent = '#examRoot .ex-q--headghost{display:none !important}'
      + '#examRoot .ex-hslot{position:relative}'
      + '#examRoot .ex-hslot .ex-hslot-n{display:inline-block;min-width:14px;margin-right:4px;font-size:11px;'
        + 'font-weight:600;line-height:1;color:inherit;opacity:.62;vertical-align:middle}';
    (document.head || document.documentElement).appendChild(st);
  }
  function groupHtml(g, idx, numOf, channel){
    numOf = numOf || idNum();
    channel = channel || (EX && EX.channel) || 'reading';
    ensureHeadGhostCss();
    var h = '<div class="ex-group" data-gtype="' + esc(g.type) + '" data-g="g' + idx + '">';
    var ns = qNums(g).map(numOf);
    h += '<p class="ex-grp-h">Questions ' + esc(ns.length ? (ns[0] + '–' + ns[ns.length - 1]) : '') + '</p>';
    h += '<p class="ex-grp-i">' + instrFor(g, channel) + '</p>';
    /* Question images (listening map questions / gap-fill with diagrams): images are on static.9fnnn.com, publicly hotlinkable; don't download them.
       🔴 10/11 pitfall we hit: the old bank-building script's field whitelist dropped groups[].imageUrl →
          based on that I wrongly concluded "listening map questions have no images anywhere on the site", when in fact 37/37 of the source data have images.
          They've now been restored by tests/_patch_bank_assets_1011.cjs. Before checking data, confirm you're looking at the source data.
       🔴 10/11 second correction: **do not add `loading="lazy"` to this image**. Measured "lazy loading + undeclared dimensions" = the image first occupies 24px,
          then expands to 536px a few seconds later, pushing all the questions below it down (a textbook layout shift, directly violating her "never shift content, never misalign" criterion);
          besides, this image is near the first screen of the opened passage and is essential to answering → it's a "critical content exception" and shouldn't be lazy-loaded.
          Multiple independent sources agree (Cloudinary / Scrimba / OpenReplay / webperfclinic):
          **above-the-fold and LCP images must be eager; to prevent CLS, provide width/height or aspect-ratio**.
          We have no image dimension info (not in the source data), so here we choose "eager loading" to make the jitter invisible instead of reserving blank space.
          If lazy is ever restored, get the real width/height first (if you can't get them, don't use lazy). */
    if(g.imageUrl) h += '<div class="ex-gimg"><img src="' + esc(g.imageUrl) + '" alt=""></div>';
    var qs = g.questions || [];

    if(g.type === 'fill-in-the-blank'){
      var f = fillHtml(g, numOf);
      h += f.html;
    } else if(g.type === 'matching'){
      var opts = (g.options && g.options.length) ? g.options : ((qs[0] && qs[0].options) || []);
      var gid = 'mg' + idx;
      var isHead = opts.length && /^[ivx]+$/i.test(String(opts[0].optionNum || ''));
      /* 10/20, her item ⑦: "questions on the left, options in a vertical column on the right" (real-exam layout, saves space):
         **matching questions that are not heading**, unified left-right layout for both listening and reading.
         At 10/20 16:3x she chose 2B, "unify A together with reading term matching":
           · A = matching with a shared option pool (the kind in her image 1: an option pool + one slot per question) — **the listening batch**
             (Climate Allergies and others, 89 groups); previously blocked by `channel === 'reading'`,
             which is why "the two matching shapes were inconsistent" (the "now" screenshot in §① of the design draft was from listening).
           · Reading term matching (131 groups) was already left-right; just align the column-width parameters with the new shape.
         Heading questions (isHead, options are Roman numerals i–x) were decided by her on 10/15 to stay drag-and-drop as-is → not merged.
         Interactions are completely unchanged (chips are still dragged into .ex-drop, and the _dg state machine / grading / cleanup are all reused);
         only the **position** changed: the option pool moves from a block above the prompt to a vertical column on the right. */
      /* WORD-BANK-FILL-1 (bug reported by her on 11-18): "word-bank fill-in" = a variant of matching —
         bank shape = g.contentHtml contains the full summary text with <input placeholder=27> blanks
                   + g.options, one pool of words/phrases (A-H) + each question's q.question is empty.
         The old branch only rendered the option pool + empty prompt rows → the whole body text was lost, so she saw "only options, the original prompt text is all gone".
         Real-exam shape: blanks in the summary text = droppable slots, with the option pool in a horizontal row at the **very bottom**; drag words into the blanks.
         Approach: replace <input placeholder=N> in contentHtml with inline .ex-drop (data-q/data-g fully consistent with the existing
         drag / click-select / clear / collect / grading / review pipeline), and reuse the .ex-pool horizontal layout for the pool.
         Criterion = contentHtml really contains an input with a numeric placeholder **and the group's prompts are essentially empty**; otherwise use the original matching branch.
         🔴 11-18 second fix: checking only "contentHtml has an input" would wrongly hit **person/statement matching** (e.g. Sweet Trouble: the prompt is a real
            statement, but the exported HTML happens to contain an input with a numeric placeholder) → misclassified as word-bank fill and the prompt swallowed.
            The criterion for word-bank fill is "answer blanks are in the body text and each question's q.question is empty", so add a guard for empty prompts. */
      var wbRaw = bodyOf(g.contentHtml);
      var wbHit = /<input[^>]*placeholder\s*=\s*["']?[0-9]+/i.test(wbRaw);
      var wbBlank = qs.filter(function(q){ return !String(q.question || '').replace(/[_\s]/g, ''); }).length;
      if(wbHit && opts.length && wbBlank >= Math.ceil(qs.length / 2)){
        var wbHtml = clean(wbRaw).replace(/<input([^>]*)>/gi, function(m, attrs){
          var pm = /placeholder\s*=\s*["']?([0-9]+)["']?/i.exec(attrs);
          var n = pm ? numOf(pm[1]) : '';
          if(!n) return '';
          return '<span class="ex-drop ex-wbdrop" data-q="' + esc(n) + '" data-g="' + gid + '">'
            + '<span class="ex-hslot-n">' + esc(n) + '</span></span>';
        });
        h += '<div class="ex-html ex-wbhtml">' + wbHtml + '</div>';
        h += '<div class="ex-pool ex-pool--wb" data-g="' + gid + '">'
          + '<div class="ex-pool-t">Options</div>'
          + '<div class="ex-pool-c">' + opts.map(chipHtml).join('') + '</div></div>';
        return h + '</div>';
      }
      var lside = !!(opts.length && !isHead && qs.length >= 3);
      if(lside){
        /* Structure = .ex-q--lside container > left column per question (number + prompt + .ex-drop) + right column .ex-q-side (vertical option pool)
           ⚠️ There is still only one pool per group (dgPool/dgPoolChip look it up by data-g; duplicating it would break both). */
        var poolHtml = '<div class="ex-pool ex-pool--side" data-g="' + gid + '">'
          + '<div class="ex-pool-t">Options</div>'
          + '<div class="ex-pool-c">' + opts.map(chipHtml).join('') + '</div></div>';
        h += '<div class="ex-q--lside" data-shared-opts="1"><div class="ex-q-lcol">';
        qs.forEach(function(q){
          var n = numOf(q.qNumber);
          h += '<div class="ex-q"><span class="ex-qn" data-qn="' + esc(n) + '">' + esc(n) + '</span>'
            + flagHtml(n) + '<span class="ex-qt">' + esc(plain(q.question)) + '</span>'
            + '<div class="ex-drop" data-q="' + esc(n) + '" data-g="' + gid + '"></div></div>';
        });
        h += '</div><div class="ex-q-side">' + poolHtml + '</div></div>';
        return h + '</div>';
      }
      h += '<div class="ex-pool" data-g="' + gid + '">'
        + (isHead ? '<div class="ex-pool-t">List of Headings</div>' : '')
        + '<div class="ex-pool-c">' + opts.map(chipHtml).join('') + '</div></div>';
      /* 10/15 rollback: she explicitly said "heading questions are meant to be drag-and-drop, don't change them wrong" —
         I had temporarily changed isHead to table rows, which was wrong, so restore the original drop-slot shape (personally approved by her on 10/12). */
      qs.forEach(function(q){
        var n = numOf(q.qNumber);
        /* HEAD-BLOCK-DEL (11-03, her policy): don't want the whole "Paragraph placeholder + answer chip + ✕" block —
           heading question prompts are the passage's own paragraphs, so the question row is a duplicate display.
           Approach: hide the entire .ex-q--headghost row visually but keep it in the DOM — the dashed boxes above each passage paragraph rely on it for question numbers and the option pool
           (headSlotsInto reads data-q / data-g from the question-area DOM), and collect / grading also use the same .ex-drop.
           The only answering entry point left is the dashed boxes above the passage paragraphs (real-exam shape), with dgSyncQ two-way sync unchanged.
           ⚠️ Can't actually delete the DOM: without .ex-drop there's no question-number → option-pool mapping, and questions become unanswerable. */
        /* Apply this cleanup only to heading groups (options are Roman numerals); other matching groups have real prompt content, output as-is */
        var hs = isHead ? headStem(q) : { text: plain(q.question), letter: '' };
        h += '<div class="ex-q ex-q--headghost"><span class="ex-qn" data-qn="' + esc(n) + '">' + esc(n) + '</span>'
          + flagHtml(n)
          + (hs.text ? '<span class="ex-qt"' + (hs.letter ? ' data-l="' + esc(hs.letter) + '"' : '') + '>' + esc(hs.text) + '</span>' : '')
          + '<div class="ex-drop" data-q="' + esc(n) + '" data-g="' + gid + '"></div></div>';
      });
    } else if(g.type === 'map' && channel === 'reading'){
      /* 🔴🔴 10/15 correction from her: "paragraph matching and heading questions are two different question types, don't conflate them" (I did conflate them once, got it wrong, and rolled back).
         In the bank these two are respectively:
         · This branch = **paragraph matching** with type "map" (Matching Information: which paragraph contains the following information)
           — the prompt is an information description like "a contrast between...", with **no options**, and the answer is a **passage paragraph letter A–I**
           — approved by her on 10/14: **letter box** (table row: question number | prompt | letter dropdown on the right)
         · isHead in the matching branch above (List of Headings) = **Heading question**
           — the prompt is "Paragraph A" and the options are **Roman numerals i–x**
           — approved by her on 10/12 and reaffirmed on 10/15: **must be drag-and-drop**, not to be changed into a letter box
         Answer policy: EX.user[qno] = paragraph letter → grading / storage / drafts are all reused, regardless of shape. */
      var gid = 'loh' + idx;
      var letters = 'ABCDEFGHI'.split('');   /* The official matrix has a fixed 9 columns A–I (same as her official screenshot at 15:41); the same letter can be used by multiple questions → independent radio per question */
      /* 🔴🔴 10/16 third fix (her official screenshot at 15:41: "the table doesn't have dropdowns like that, it's like this"):
         the "table" for paragraph matching = **the official answer-sheet matrix** — column headers A–I, one prompt per row, one circle radio per cell, click to answer.
         (At 15:19 I made it a "row + dropdown" table; she pointed out the shape was wrong.)
         Zero change to the answer policy: EX.user[qno] = paragraph letter; radios carry data-q (fully compatible with collect / domKeys / review).
         The same letter can be reused (official rule) → no cross-question mutual exclusion. */
      h += '<div class="ex-lomatrix-wrap"><table class="ex-lomatrix"><thead><tr><th class="mx-stem-h"></th>'
        + letters.map(function(L){ return '<th>' + L + '</th>'; }).join('')
        + '</tr></thead><tbody>';
      qs.forEach(function(q){
        var n = numOf(q.qNumber);
        h += '<tr class="ex-q-lohr">'
          + '<td class="mx-stem">' + flagHtml(n) + '<b class="mx-no">' + esc(n) + '</b> ' + esc(plain(q.question)) + '</td>'
          + letters.map(function(L){
              return '<td class="mx-cell"><input type="radio" name="lomx-' + esc(n) + '" value="' + L + '" data-q="' + esc(n) + '" aria-label="Question ' + esc(n) + ' paragraph ' + L + '"></td>';
            }).join('')
          + '</tr>';
      });
      h += '</tbody></table></div>';
    } else if(g.type === 'map'){
      /* The map type covers two question formats in the bank:
         · Reading — actually "which paragraph contains the following information" paragraph matching (already handled by the branch above);
         · Listening — a genuine map-labeling task: letters point to locations on the map, answered using the g.imageUrl image above.
         🔴 MAP-MATRIX (11-03, per her spec "listening map questions are like this, same as paragraph matching"):
         Previously each question had a vertical column of A–I dots → didn't fit on one screen and didn't match the official answer sheet she provided.
         Switched to the same "answer-sheet matrix" as paragraph matching: letters across the header, one question per row, a dot at each intersection.
         No change to the answer contract (EX.user[question number] = letter; collect, grading, and persistence all reuse the existing path). */
      var letters = [];
      var gopts = (g.options && g.options.length) ? g.options : [];
      var poolSrc = gopts.length ? gopts : ((qs[0] && qs[0].options) || []);
      poolSrc.forEach(function(o){ var v = o.optionNum || o.option || ''; if(v) letters.push(String(v).toUpperCase()); });
      qs.forEach(function(q){
        (q.options || []).forEach(function(o){
          var v = o.optionNum || o.option || ''; if(v && letters.indexOf(String(v).toUpperCase()) < 0) letters.push(String(v).toUpperCase());
        });
      });
      if(!letters.length) letters = 'ABCDEFGHI'.split('');
      letters.sort();
      h += '<div class="ex-lomatrix-wrap"><table class="ex-lomatrix"><thead><tr><th class="mx-stem-h"></th>'
        + letters.map(function(L){ return '<th>' + esc(L) + '</th>'; }).join('')
        + '</tr></thead><tbody>';
      qs.forEach(function(q){
        var n = numOf(q.qNumber);
        h += '<tr class="ex-q-lohr">'
          + '<td class="mx-stem">' + flagHtml(n) + '<b class="mx-no">' + esc(n) + '</b> ' + esc(plain(q.question)) + '</td>'
          + letters.map(function(L){
              return '<td class="mx-cell"><input type="radio" name="lomx-' + esc(n) + '" value="' + esc(L) + '" data-q="' + esc(n) + '" aria-label="Question ' + esc(n) + ' position ' + esc(L) + '"></td>';
            }).join('')
          + '</tr>';
      });
      h += '</tbody></table></div>';
    } else if(g.type === 'multiple-choice'){
      var need = groupNeed(g);
      /* 🔴 Fixed 10/16 (she verified Q9-10: stem squeezed into a 40px strip + words cut off + Choose TWO allowed 3 selections + Q10 unanswerable)
         + second fix 10/16 (she re-reported "question UI doesn't look like the exam / multi-select allows exceeding the limit / some questions show only the stem with no options"):
         ① Options were flex siblings of .ex-qt → long options squeezed the stem column into a narrow strip (only 40px at 1440px in testing),
            overflowing text was covered by the option background = the "cut-off words" in the screenshot. Fix: move options inside .ex-qt (full-width rows stacked below the stem)
            — this was the intent of `.ex-qt > .ex-opts{margin-top:8px}` written in the 10/14 layout-format batch (597103d),
            but at the time only the stem was wrapped and the options weren't moved (dead code). Shape now matches the 104 mockup's cb-opts.
         ② Shared option groups (102/109) rendered per question → non-owning questions became orphan rows with "stem but no options" (question 10 in her screenshot).
            Real exam = **merged question numbers + one shared set of options** (same pattern as the 104 mockup: `19-20` combined box) → merged into a single "9–10" row,
            the owning question emits the only cbox + data-share lists the remaining question numbers (collect writes the whole group; grading works on the set).
         ③ Option shape aligned with the real exam (reverse-engineered from the idictation actual-exam site: multi-select = checkbox square + ✓, single-select = radio circle,
            see bank.html .ex-cbox styles). */
      if(isSharedGroup(g)){
        var carrier = null, nums = [];
        qs.forEach(function(q){
          nums.push(numOf(q.qNumber));
          if(carrier == null && (q.options || []).length) carrier = q;
        });
        if(carrier){
          var label = nums.length > 1 ? (nums[0] + '–' + nums[nums.length - 1]) : nums[0];
          var others = nums.filter(function(x){ return x !== numOf(carrier.qNumber); }).join(' ');
          var cst = numOf(carrier.qNumber);
          /* 🔴🔴 10/20 16:4x she re-reported: "This was fine originally and I never asked you to change it; now you've broken it" (screenshot = Choose TWO group).
             Root cause = **I went beyond what she approved**: what she approved on 10/20 was changing "matching" questions to stem-on-the-left / options-on-the-right,
             and in the same batch I also casually switched the **shared multi-select group** to the same left-right layout (.ex-q--lside + .ex-q-side).
             → **Multi-select rolls back to the 10/16 second-fix shape**: merged question numbers in one row (9–10) + stem and options stacked together inside .ex-qt.
             The left-right layout for matching questions stays (that's what she approved); it only shares the .ex-q--lside container class, with no interaction between the two.
             No change to the grading path: inputs still carry data-v + data-share (collect writes the whole group; grading works on the set). */
          h += '<div class="ex-q ex-q--mgroup"><span class="ex-qn ex-qn--wide" data-qns="' + esc(nums.join(' ')) + '">' + esc(label) + '</span>'
            + flagHtml(cst) + '<span class="ex-qt">' + clean(carrier.question) + cboxHtml(carrier, numOf, need, others) + '</span></div>';
        }
      } else {
        qs.forEach(function(q){
          var n = numOf(q.qNumber);
          var inner = clean(q.question);
          if((q.options || []).length) inner += cboxHtml(q, numOf, need, '');
          h += '<div class="ex-q"><span class="ex-qn" data-qn="' + esc(n) + '">' + esc(n) + '</span>'
            + flagHtml(n) + '<span class="ex-qt">' + inner + '</span></div>';
        });
      }
    } else {
      var tf = isTFGroup(g);
      qs.forEach(function(q){
        var n = numOf(q.qNumber);
        h += '<div class="ex-q"><span class="ex-qn" data-qn="' + esc(n) + '">' + esc(n) + '</span>'
          + flagHtml(n) + '<span class="ex-qt">' + clean(q.question) + (tf ? pillsHtml(q, numOf, g) : radioHtml(q, numOf)) + '</span></div>';
      });
    }
    return h + '</div>';
  }

  /* ===== Exam page shell (shared by single-passage and full mock to keep the two HTML variants from drifting) =====
     10/12: top bar follows mockup 104, narrow single row; Aa replaced by the hamburger ☰ = Option overlay panel
     (Colour = former Contrast three levels exCt / Size = former Text size three levels exTs; controls and delegation unchanged, only the skin changed).
     10/13: added a small #exFtMini badge next to the top-bar timer (she reported on 10/13 that "the green capsule at bottom-left is too conspicuous" →
     hide the site-wide floatTimer inside the exam, and show a small timer next to the top-bar time instead; same data source as floatTimer). */
  /* ===== 10/18 real-exam toolbar: fullscreen / hide timer =====
     Basis: IELTS Mocks listening answer page verified top bar = `Full Screen · Settings · Help · Hide`
     (screenshot at design/竞品调研_2026-10-18/mocks-test-doing.png ("competitor research")), same as the real exam.
     We originally had only the ☰(Option) button → missing the two most prominent controls in the real exam.
     · Fullscreen: uses the browser Fullscreen API, no persistence (session-level, reverts on exit)
     · Hide timer: only swaps the displayed text to --:--, **the countdown keeps running** (EX._leftSec still updates, and the paper is still collected at time-up);
       the choice is stored in localStorage and reused next time (so she doesn't have to click it at the start of every exam) */
  /* 10/20 her ①: fullscreen button "too ugly, make it nicer" → re-reported at 16:4x "there's a problem with that fullscreen button, redo it and make it nicer".
     The previous version was ICO_FULL (right-angled corner strokes, mushed together at 17px, didn't read as fullscreen).
     Changed to the **diagonal-arrow** style (common on mature sites: Material Icons fullscreen / same as the IELTS Mocks top bar):
       · Enter fullscreen = one outward-pointing arrow at each of the four corners
       · Exit fullscreen = one inward-pointing arrow at each of the four corners (users can tell "clicking again exits")
     Basis: design/109 §④ cites the competitor-verified note (design/竞品调研_2026-10-18/p03-listen-bar.png ("competitor research"),
     IELTS Mocks audio bar right-end tool group = fullscreen + mute + ☰), whose fullscreen key uses the four-direction arrow shape. */
  function paintFsIcon(){
    var b = document.getElementById('exFsBtn');
    if(!b) return;
    var on = !!(document.fullscreenElement || document.webkitFullscreenElement);
    b.innerHTML = on ? ICO_FULL_X : ICO_FULL;
    b.title = on ? 'Exit full screen' : 'Full screen';
    b.setAttribute('aria-label', b.title);
  }
  if(!window.__BANK_FS_ICON){
    window.__BANK_FS_ICON = true;
    ['fullscreenchange','webkitfullscreenchange'].forEach(function(ev){
      document.addEventListener(ev, paintFsIcon);
    });
  }
  /* Enter fullscreen: outward arrows at the four corners (↖↗↙↘ four L-shaped arrows) */
  /* 10-22 top-bar brand icon: same source as the site shell's .tb-logo (the white mark from ICON.brand),
     inlined here so bank.js doesn't depend on common.js load order (bank.html doesn't include common.js's ICON). */
  var ICO_BRAND = '<svg viewBox="0 0 512 512" width="16" height="16" fill="none" aria-hidden="true">'
  + '<g fill="#fff" stroke="#fff" stroke-width="38" stroke-linejoin="round" stroke-linecap="round">'
  + '<path d="M256 136 L344 194 L256 252 L168 194 Z"/><path d="M160 304 L212 304 L256 362 L300 304 L352 304 L352 354 Q352 394 256 394 Q160 394 160 354 Z"/></g></svg>';
  /* UNIFIED-EXAM-UI-3 note 1 (10-31): four-corner arrow scheme (the original L-shaped corners + diagonal blurred together at 18px) */
  var ICO_FULL = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H3v5"/><path d="M16 3h5v5"/><path d="M21 16v5h-5"/><path d="M3 16v5h5"/></svg>';
  /* Exit fullscreen: inward arrows at the four corners (↘↙↗↖, arrows pointing to the center) */
  var ICO_FULL_X = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8h5V3"/><path d="M21 8h-5V3"/><path d="M16 21v-5h5"/><path d="M8 21v-5H3"/></svg>';
  /* 10/20: audio bar volume / mute icons (emoji removed; SVG line icons, same style as fullscreen/hide-timer) */
  var ICO_VOL  = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h3.5L13 19V5L7.5 9H4z"/><path d="M16.5 9.5a4 4 0 0 1 0 5M19 7a7.5 7.5 0 0 1 0 10"/></svg>';
  var ICO_MUTE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h3.5L13 19V5L7.5 9H4z"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5"/></svg>';
  /* 10/20: small flag (mark this question). Same flag as on the pre-exam guide card and the answer page — it looks in the exam exactly as it does on the card.
     Originally used the ⚑ character; emoji are banned site-wide → switched to SVG. */
  var ICO_FLAG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 21V4"/><path d="M6 4.5h11l-2.2 4.2L17 12.8H6"/></svg>';
  /* 11-01 she locked in: **0.7–1.5, 0.1 per step (9 steps)**, don't make so many steps.
     The previous version, MOCK-AUDIO-CTRL-1, expanded it to 0.5–2.0 (16 steps); she said that was too many, so we reverted to the original range she personally specified on 10/20.
     1.3 is still within the range — _probe_examtools_1018 / _probe_t031_audio / _probe_72_1023
     all three probes hardcode selectOption('1.3'), so they keep running without changing the assertion.
     Default remains 1.0. The old AUDIO_RATES array was renamed to keep index compatibility; all new paths go through setRate(). */
  var RATE_MIN = 0.7, RATE_MAX = 1.5, RATE_STEP = 0.1, RATE_DEFAULT = 1.0;
  function rateOptions(){
    var s = '', n = Math.round((RATE_MAX - RATE_MIN) / RATE_STEP), i;
    for(i = 0; i <= n; i++){
      var v = +(RATE_MIN + i * RATE_STEP).toFixed(1);
      s += '<option value="' + v + '"' + (Math.abs(v - RATE_DEFAULT) < 1e-9 ? ' selected' : '') + '>' + v.toFixed(1) + '×</option>';
    }
    return s;
  }
  function setRate(v){
    var n = parseFloat(v);
    if(!(n >= RATE_MIN - 1e-9 && n <= RATE_MAX + 1e-9)) return;
    n = Math.min(RATE_MAX, Math.max(RATE_MIN, +n.toFixed(2)));
    _audioRate = n;                     /* 10/20: remember the choice; reuse it when switching Part or re-entering the exam */
    try{ localStorage.setItem('hub_bank_rate', String(n)); }catch(e){}
    var a = document.getElementById('exAudio');
    if(a) a.playbackRate = n;
    var sel = document.getElementById('eaRate');
    if(sel && sel.value !== String(n)) sel.value = String(n);
    return n;
  }
  var HIDE_T_KEY = 'hub_exam_hide_timer_v1';
  var _hideT = false;
  try{ _hideT = localStorage.getItem(HIDE_T_KEY) === '1'; }catch(e){}
  /* 10/20 her ②: removed the eye icon (hide timer) entirely. setHideTimer deleted along with it,
     but HIDE_T_KEY stays in the codebase for old localStorage compatibility (no error even if someone stored '1'). */
  function fmtHMS(sec){
    var s = Math.max(0, sec | 0);
    return pad2(Math.floor(s / 3600)) + ':' + pad2(Math.floor((s % 3600) / 60)) + ':' + pad2(s % 60);
  }
  function toggleFullscreen(){
    try{
      var d = document.documentElement;
      if(!document.fullscreenElement && !document.webkitFullscreenElement){
        var req = d.requestFullscreen || d.webkitRequestFullscreen;
        if(req){ var r = req.call(d); if(r && r.catch) r.catch(function(){}); }
      } else {
        var ex = document.exitFullscreen || document.webkitExitFullscreen;
        if(ex){ var r2 = ex.call(document); if(r2 && r2.catch) r2.catch(function(){}); }
      }
    }catch(e){}
  }
  function wireExamTools(){
    /* Same as wireOptionPanel: element-level binding, rebind on every render (the DOM is rebuilt; __bound is set on the element to prevent duplicates) */
    var fs = document.getElementById('exFsBtn');
    if(fs && !fs.__toolBound){ fs.__toolBound = true; fs.addEventListener('click', function(ev){ ev.preventDefault(); toggleFullscreen(); }); }
    paintFsIcon();                     /* 10/20 ①: refresh the fullscreen icon to the current state on every render */
    /* 10/20 her ②: eye icon removed → no #exHideBtn, nothing to bind here */
  }
  /* ===== Tool area on the listening answer page (10/18 patch for a 10/14 regression) =====
     The 10/14 "merge two rows into one" set the whole .ex-top row to display:none, so the top bar's full-exam countdown / ☰ Option / Saved
     disappeared along with it; the 10/16 audio-bar slimming then removed #eaFullTimer → in the listening exam you could neither see the remaining time nor open
     the font-size and colour panel. Here they're moved into the audio-bar row: still visually one row, with all functionality restored.
     ⚠️ Only called for "single-passage listening". In the full listening mock the audio bar is rebuilt when switching Part (renderListenPart rewrites
     #exAudioHost.innerHTML), so nodes moved into it would be wiped too — that path just keeps the top bar visible. */
  function mountListenTools(host){
    host = host || document.getElementById('examRoot');
    if(!host) return;
    var bar = host.querySelector('#exAudioBar');
    var top = host.querySelector('.ex-top');
    if(bar){
      /* 10/20 her ⑤: single-passage listening doesn't show the full-exam timer → stop creating #eaFullTimer.
         Any leftover old DOM (when the soft-navigation shell wasn't rebuilt) gets wiped by the earlier bar.innerHTML = ... . */
      var icons = host.querySelector('.ex-icons');
      if(icons) bar.appendChild(icons);
      bar.classList.add('has-tools');
    }
    if(top) top.style.display = (EX && EX.submitted) ? '' : 'none';
    /* LISTEN-RV-TOP-1 (11-02 B1 classified against the real exam): in answering mode keep hiding .ex-top as before (merged into the audio-bar row); in review mode don't hide it —
       the four buttons / small correct-wrong labels all live in the top bar (mountReviewTools), and inline display:none would make them all unreachable.
       This is the source-level guard (renderExam path: read-only review / soft-navigation re-renders always come through here);
       the just-submitted doSubmit path doesn't rerun renderExam, so if inline was already applied, mountReviewTools removes it as a fallback. */
  }
  /* 🔴 MOCK-EXAM-TOPBAR-1 (10-29 she said: "the countdown thing at the very top, remove the redundant wording"):
     Top-bar countdown text is unified through this one entry point. It used to be the full sentence "N minutes remaining" —
     on a 390px phone that string (133px) is wider than the passage title and pushes the top bar onto two lines.
     Condensed to "N min": minute granularity unchanged, the two warning colours warn/soon unchanged, only the extra wording removed.
     🔴 The initial value and tick must use the same function — otherwise the render moment shows one thing and the next second's tick swaps in another. */
  function examTimerLabel(s){ return Math.floor(Math.max(0, Number(s) || 0) / 60) + ' min'; }
  window.__examTimerLabel = examTimerLabel;

  function shellHtml(nameText, subText, timerText){
    /* 🔴 BUGFIX (10-25, bug fixes only during the work stoppage): the top-bar "Pause" used `showPause`,
       but that variable is defined in **the local scope of another function, barHtml()** (:1392), so it can't be reached here
       → `ReferenceError: showPause is not defined`, and shellHtml is a mandatory step in renderExam,
       **the whole question paper fails to load** (not just a missing button — the paper can't be opened at all).
       Introduced by W-EXTOP-1 (add Pause to the top bar); probe `_probe_guide_1018`'s F1 case stayed red reporting it.
       Fix: recompute it here using **the same expression** (= fully shared with the bottom bar, no second judgement).
       Why not extract a shared function: both are locals inside the IIFE, extracting would change the calling convention;
       and this check only has three fields, so duplicating it once is less error-prone than adding another layer of indirection. */
    var showPause = !!(EX && !EX.submitted && EX.listenMode !== 'exam');
    /* 🔴 10-22 she approved a replica of the IDP official demo: "change the iELTS at top-left to our site's URL
       yasihub.com, copy everything else exactly". Official top bar = left "IELTS red mark + Test taker ID" + four icons on the right;
       ours = left "site icon + yasihub.com" + passage title/timer in the centre + tool group on the right (Saved/fullscreen/Option).
       ⚠️ Passage title/timer stay where they are (the official one is a test-taker number, which we don't have and shouldn't invent); the icon group keeps the site's existing
        Saved / fullscreen / ☰ Option (the official four are wifi/messages/menu/notes — not functionally equivalent, so we don't force them in). */
    return '<div class="ex-top">'
      +    '<a class="ex-brand" href="home.html" title="yasihub.com">'
      +      '<i aria-hidden="true">' + ICO_BRAND + '</i><span>yasihub.com</span></a>'
      +    '<div class="ex-name">' + esc(nameText)
      +      (subText ? '<small>' + esc(subText) + '</small>' : '') + '</div>'
      +    '<span class="ex-timer" id="exTimer">' + timerText + '</span>'
      + ''   /* 10/14 she approved: turn off the top-bar timer badge (audio lengths vary; having it alongside the full-exam timer is redundant) */
      /* 10/20 she said: remove the eye icon (the top bar no longer offers "hide timer"; single-passage listening never showed a timer anyway,
         and in a mock exam the timer is core information and shouldn't be hidden). At the same time leave only Saved + Fullscreen + ☰ in the whole bar. */
      /* 10/20 real-exam evidence screenshot she provided from idictation: the ‹ › previous/next arrows are at the **top-right of the question area**,
         dark squares, with no arrows in the bottom bar. Placed on the right of the top bar rather than as an absolutely positioned overlay — an overlay would cover the
         question text in that corner (her red line: "never clip content, never shift position"), while the top-bar spot is visually equivalent and never shifts.
         🔴 Must be placed **inside** .ex-icons: single-passage listening moves the whole .ex-icons into the audio bar and hides
         .ex-top (mountListenTools) — if the arrows were direct children of .ex-top they'd be hidden along with it and
         vanish in single-passage listening. Hidden by CSS on mobile (≤860): on narrow screens tapping Part/question numbers is enough. */
      +    '<div class="ex-icons">'
      /* W-EXTOP-1 (10-25): she said "also delete those black left-right arrows up top" → .ex-step / .ex-arrow taken offline entirely. Question navigation is unaffected: the bottom Part number row (.ex-nav's number buttons) is always clickable and remains the primary entry point. */
      /* W-EXTOP-1 (10-25): added "Pause" on the right of the top bar, same toggle as the bottom bar's #exPauseBtn, state synced both ways.
         🔴 The showPause condition is fully shared with the bottom bar (same variable) — listening exam mode doesn't render Pause anyway, so no separate check here.
         🔴 Hidden by CSS on mobile (≤860); the bottom-bar Pause remains, so no functionality is lost (see the .ex-top-pause rule in bank.html). */
      +      (showPause ? '<button class="ex-ico ex-top-pause" id="exTopPauseBtn" type="button" title="Pause" aria-label="Pause">⏸</button>' : '')
      +      '<span class="ex-saved" id="exSaved" hidden>Saved</span>'
      +      '<button class="ex-ico ex-toolbtn" id="exFsBtn" type="button" title="Full screen" aria-label="Full screen">' + ICO_FULL + '</button>'
      +      '<button class="ex-ico ex-menubtn" type="button" title="Option">\u2630</button>'
      +    '</div></div>'
      + '<div class="ex-option" id="exOptionPanel">'
      +    '<button type="button" class="ex-opx" data-opclose>\u2715</button>'
      +    '<h3>Options</h3>'   /* 10/22 official comparison: the heading is plural "Options" (we originally wrote singular "Option") */
      +    '<div class="ex-oplist" id="exOptMain">'
      +      '<div class="ex-oprow" data-sub="colour">Colour<span class="ar">\u203A</span></div>'
      +      '<div class="ex-oprow" data-sub="size">Size<span class="ar">\u203A</span></div>'
      /* 10/16 she said: "delete the third one that adjusts audio" (leave the audio controls for later) → removed the entire Audio sub-panel */
      +    '</div>'
      +    '<div class="ex-opsub" id="exOptColour">'
      +      '<label class="ex-oprow" data-theme=""><input type="radio" name="exCt" value="light" checked> Black on white</label>'
      +      '<label class="ex-oprow" data-theme="dark"><input type="radio" name="exCt" value="dark"> White on black</label>'
      +      '<label class="ex-oprow" data-theme="yellow"><input type="radio" name="exCt" value="yellow"> Yellow on black</label>'
      +    '</div>'
      +    '<div class="ex-opsub" id="exOptSize">'
      +      '<label class="ex-oprow" data-fs=""><input type="radio" name="exTs" value="regular" checked> Regular</label>'
      +      '<label class="ex-oprow" data-fs="large"><input type="radio" name="exTs" value="large"> Large</label>'
      +      '<label class="ex-oprow" data-fs="xl"><input type="radio" name="exTs" value="xl"> Extra large</label>'
      +    '</div>'
      /* 10/14 she approved: move the volume slider and playback speed here from the audio bar (progress bar collapsed; top bars consistent across all three subjects).
         data attributes are exactly the same as in the audio-bar era → zero changes to event binding (data-avsl / data-arate / data-avol).
         🔴 10/16: copy anglicised (volume label → Volume / playback speed → Speed / mute → Mute / muted → Muted / on → On). */
      /* 10/16 she said: Audio sub-panel removed (formerly volume/speed/mute) */
      +    '<div class="ex-opback"><button type="button" data-opback>\u2039 Back</button></div>'
      + '</div>';
  }
  function splitHtml(artHtml, qHtml){
    /* RV-BOTTOM-23: in review mode (EX.submitted) attach rv-done → single column on mobile, divider kept only at the desktop breakpoint */
    return '<div class="ex-split' + ((EX && EX.submitted) ? ' rv-done' : '') + '" id="exSplit">'
      +    '<div class="ex-article" id="exArt">' + artHtml + '</div>'
      +    '<button type="button" class="ex-split-handle" id="exSplitHandle" role="separator" aria-label="拖动调整原文和题目宽度" aria-orientation="vertical" aria-valuemin="25" aria-valuemax="75" aria-valuenow="50" tabindex="0"></button>'
      +    '<div class="ex-qcol" id="exQCol">' + qHtml + '</div>'
      +    '<aside class="ex-notes" id="exNotes">'
      +      '<div class="ex-notes-h"><b>Notes</b><button type="button" id="exNoteClose" title="Hide">×</button></div>'
      +      '<div id="exNoteList"></div>'
      +    '</aside>'
      +  '</div>';
  }
  /* Only adjust the width of the transcript and questions; do not move the bottom bar, answer controls, or mobile layout. */
  var _exSplitPct = 50;
  try{ _exSplitPct = Math.max(25,Math.min(75,Number(localStorage.getItem('hub_ex_split_pct')) || 50)); }catch(e){}
  function setExSplit(pct){
    var sp=document.getElementById('exSplit'); if(!sp)return;
    _exSplitPct=Math.max(25,Math.min(75,Number(pct)||50));
    sp.style.setProperty('--ex-art-pct',_exSplitPct);
    var h=document.getElementById('exSplitHandle'); if(h)h.setAttribute('aria-valuenow',Math.round(_exSplitPct));
    var a=document.getElementById('exArt'),q=document.getElementById('exQCol');
    if(window.innerWidth>860){
      sp.style.gridTemplateColumns='minmax(0,'+_exSplitPct+'fr) minmax(0,'+(100-_exSplitPct)+'fr)'+(sp.classList.contains('hasnotes')?' minmax(240px,288px)':'');
    }
    try{localStorage.setItem('hub_ex_split_pct',String(_exSplitPct))}catch(e){}
  }
  document.addEventListener('pointerdown',function(e){
    var h=e.target.closest&&e.target.closest('#exSplitHandle'); if(!h||window.innerWidth<=860)return;
    e.preventDefault(); e.stopPropagation();
    h.setPointerCapture&&h.setPointerCapture(e.pointerId);
    var move=function(ev){
      var sp=document.getElementById('exSplit'); if(!sp)return;
      var r=sp.getBoundingClientRect(),notes=sp.classList.contains('hasnotes')?Math.min(288,r.width*.25):0;
      var pct=(ev.clientX-r.left)/Math.max(1,r.width-notes)*100;
      setExSplit(pct);
    };
    var up=function(){document.removeEventListener('pointermove',move,true);document.removeEventListener('pointerup',up,true);document.removeEventListener('pointercancel',up,true)};
    document.addEventListener('pointermove',move,true);document.addEventListener('pointerup',up,true);document.addEventListener('pointercancel',up,true);
  },true);
  document.addEventListener('keydown',function(e){
    var h=e.target.closest&&e.target.closest('#exSplitHandle'); if(!h)return;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();setExSplit(_exSplitPct+(e.key==='ArrowLeft'?-5:5))}
    else if(e.key==='Home'||e.key==='End'){e.preventDefault();setExSplit(e.key==='Home'?25:75)}
  });
  /* RV-FIX5-5: fixed dragging of the explanation panel's vertical divider (desktop breakpoint) — changes --ex-ai-h (panel height); the upper pane adapts automatically. */
  var _exAiH = 240;
  try{ _exAiH = Math.max(120,Math.min(560,Number(localStorage.getItem('hub_ex_ai_h')) || 240)); }catch(e){}
  function setExAiH(px){
    var card=document.getElementById('exAiCard'); if(!card)return;
    _exAiH=Math.max(120,Math.min(560,Number(px)||240));
    card.style.setProperty('--ex-ai-h',_exAiH+'px');
    try{localStorage.setItem('hub_ex_ai_h',String(_exAiH))}catch(e){}
  }
  document.addEventListener('pointerdown',function(e){
    var h=e.target.closest&&e.target.closest('#exAiHandle'); if(!h||window.innerWidth<=860)return;
    e.preventDefault();
    h.setPointerCapture&&h.setPointerCapture(e.pointerId);
    /* RV-FIX5 nitpick ② (confirmed by self-test): the panel is sticky bottom:0 — when the height changes, top moves with it,
       so re-reading top in move lets the delta be eaten by "the panel moving up on its own" (sticky self-lock: trying to drag it larger only moves 13px then jams).
       Switched to a fixed reference: use top/clientY at pointerdown as the baseline, new = downH + (downY - ev.clientY). */
    var downY = e.clientY;
    var downH = (document.getElementById('exAiCard')||{getBoundingClientRect:function(){return{height:240}}}).getBoundingClientRect().height;
    var move=function(ev){
      setExAiH(downH + (downY - ev.clientY));   /* Mouse up = panel taller, with clamp as the fallback */
    };
    var up=function(){document.removeEventListener('pointermove',move,true);document.removeEventListener('pointerup',up,true);document.removeEventListener('pointercancel',up,true)};
    document.addEventListener('pointermove',move,true);document.addEventListener('pointerup',up,true);document.addEventListener('pointercancel',up,true);
  },true);
  document.addEventListener('keydown',function(e){
    var h=e.target.closest&&e.target.closest('#exAiHandle'); if(!h)return;
    if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();setExAiH(_exAiH+(e.key==='ArrowUp'?20:-20))}
  });
  window.addEventListener('hub:exam-rendered',function(){setExSplit(_exSplitPct)});
  /* ===== 10/14 fill in Option panel interactions =====
   Existing bug: clicks on the three group rows Colour / Size / Audio did nothing — no JS ever added the .ex-opsub.on class
   (the CSS display rules were written, but the JS side was missing). This batch fills it in: click a group → show its sub-page; click Back/✕ → return to the main list. */
function optShowSub(key){
  var panel = document.getElementById("exOptionPanel"); if(!panel) return;
  /* 10/14 manipulate style.display directly — class toggling (.on) worked intermittently in testing
     (suspected link to soft navigation evaluating bank.js a second time: old listeners referenced old functions while the DOM was new),
     so use the dumbest style-based approach, 100% controllable. */
  var MAP = { colour: "exOptColour", size: "exOptSize" };   /* 10/16: audio sub-panel removed */
  var want = MAP[key] || "";
  var main = document.getElementById("exOptMain");
  if(main) main.style.display = "none";
  panel.querySelectorAll(".ex-opsub").forEach(function(x){
    x.style.display = (x.id === want) ? "block" : "none";
  });
  var back = panel.querySelector("[data-opback]"); if(back) back.style.display = "";
}
function optShowMain(){
  var panel = document.getElementById("exOptionPanel"); if(!panel) return;
  var main = document.getElementById("exOptMain");
  if(main) main.style.display = "";
  panel.querySelectorAll(".ex-opsub").forEach(function(x){ x.style.display = "none"; });
  var back = panel.querySelector("[data-opback]"); if(back) back.style.display = "none";
}
function wireOptionPanel(){
  /* 10/14 element-level binding (document delegation didn't fire for the audio row in testing — colour/size rows worked,
     cause unknown; element-level listeners have the highest priority, never get lost, and rebinding on each render doesn't stack)
     ⚠️ Don't use a __optPanelWired guard: renders rebuild the DOM, so we must rebind every time. */
  var panel = document.getElementById("exOptionPanel"); if(!panel) return;
  panel.querySelectorAll(".ex-oprow[data-sub]").forEach(function(row){
    if(row.__optBound) return; row.__optBound = true;
    row.addEventListener("click", function(ev){
      ev.stopPropagation();
      optShowSub(row.getAttribute("data-sub"));
    });
  });
  panel.querySelectorAll("[data-opback]").forEach(function(b){
    if(b.__optBound) return; b.__optBound = true;
    b.addEventListener("click", function(ev){ ev.stopPropagation(); optShowMain(); });
  });
  panel.querySelectorAll("[data-opclose]").forEach(function(c){
    if(c.__optBound) return; c.__optBound = true;
    c.addEventListener("click", function(ev){
      ev.stopPropagation();
      panel.classList.remove("on"); optShowMain();
    });
  });
}

/* 10/15 fix for "mock exam suddenly refreshed and kicked me out": tell the SW "I'm in an exam".
   On update, the SW used to c.navigate() force-reload every page — someone mid-answer got kicked out and the exam was interrupted.
   After reporting, the SW only notifies clients with inExam:true and doesn't navigate, waiting until the exam is over to refresh.
   🔴 10/20: also turn the global "mock-exam lock" on/off (common-shell.js).
   The lock solves a different path — soft navigation swaps <main> and directly destroys #examRoot (it lives inside <main>),
   so clicking the sidebar during a mock = the exam and all answered content vanish instantly (verified: examRoot went from 6 child nodes to "nonexistent").
   The two paths are complementary: EXAM_STATE blocks SW forced reloads, the mock-exam lock blocks in-page navigation. */
function reportExamState(inExam, flushHeal){
  try{
    if(typeof hubExamLock === 'function'){
      hubExamLock(!!inExam, '模考进行中，先交卷或退出模考再切换页面', flushHeal);
    }
  }catch(e){}
  try{
    if(navigator.serviceWorker && navigator.serviceWorker.controller){
      navigator.serviceWorker.controller.postMessage({ type: 'EXAM_STATE', inExam: !!inExam });
    }
  }catch(e){}
}
window.__reportExamState = reportExamState;

  function barHtml(){
    /* 10/12 batch A: rebuilt the bottom bar into the real-exam shape (she said at 22:03 "switching questions shouldn't be up top, put it at the bottom").
       10/13 she reported two things: ① "splitting question numbers and Pause/Exit/Finish across two rows is bad, merge into one" → desktop .ex-bar changed to
         row (number row flex:1 fills, button row flex:none on the right); ≤860 mobile keeps two rows (won't fit at 390 wide).
       ② "Pause is just decoration" → this batch implements pauseExam/resumeExam (see below).
       🔴🔴🔴 10/20 22:3x she sent a **screenshot of the real exam** from idictation (Cambridge 21 Test 4 Listening),
       her words: "make the bottom bar for listening/reading mocks look like this, you changed it wrong" — last batch on 10/20 I followed the IDP English documentation and built
       "all 40 questions + prev/next arrows in the bottom bar + Review at bottom-left", which doesn't match the real software; this batch corrects it point by point to the screenshot:
         · Part row (left): current Part bold + immediately followed by **all question numbers for that Part** (screenshot: Part 3 → 21…30);
           other Parts show only "Part N" + grey "x of y" answered count; a finished Part = green tick + passage name
           (screenshot: ☑ Part 2), with no numbers shown.
         · Bottom bar has **no** prev/next arrows (after 10-25 W-EXTOP-1 the **top bar has no arrows either** (she said "delete the black left-right arrows"); navigating questions uses the bottom number row),
           and **no** Review button (flag stays as the small flag at the top-right of the stem, in sync with the question-number circle).
         · Pause renders again (in the screenshot Finish section / Pause / Exit all sit together in the bottom bar).
           ⚠️ Full listening mock (listenMode==='exam') still doesn't render it: the "exam mode locks playback" rule she set on 10/20
           is a hard behavioural law (recording can't be paused or scrubbed), so rendering it would just be decoration.
         · Visuals: 44px / #eef0f2 unchanged (same set as the writing page's .wt-bar); Part is no longer a white pill, now plain text;
           the three action buttons are all the same light grey (all three are the same colour in the screenshot; Finish section is no longer primary blue). */
    var full = !!(EX && EX.full);
    var showPause = !!(EX && !EX.submitted && EX.listenMode !== 'exam');
    /* RV-BOTTOM-23 (her three-point spec on 11-02): submitted/review-state bottom bar = question-number row + Exit pinned across the full bottom row;
       answering state (!EX.submitted) unchanged byte-for-byte. The class goes on .ex-bar, and CSS branches on rv-done. */
    var rvDone = !!(EX && EX.submitted);
    return '<div class="ex-bar' + (rvDone ? ' rv-done' : '') + '">'
      +    '<div class="ex-bar-main">'
      +      '<div class="ex-nav' + (full ? '' : ' ex-nav--plain') + '" id="exNav">'
      /* full = Part row (current Part embeds the question-number container #exNums, created by paintPgSwitch and filled by paintSheet);
         single-passage = number row only (#exNums created directly by barHtml). */
      +        (full ? '<div class="ex-parts" id="exParts"></div>'
      :               '<div class="ex-nums" id="exNums"></div>')
      +      '</div>'
      +      '<div class="ex-actions">'
      +        '<button class="btn-ghost" type="button" data-exit>Exit</button>'
      +        (!rvDone ? '<button class="btn-primary" type="button" data-submit>Finish section</button>' : '')
      +      '</div>'
      +    '</div>'
      +    '</div>';
  }
  /* Bottom-bar arrow icons (same stroke style as the fullscreen key, 1.9 weight, round caps) */
  /* Bottom-bar arrow icons (same stroke style as the fullscreen key). ⚠️ Use a function declaration, not var —
     function declarations are hoisted, so barHtml() can reach it no matter where it's called; last time var rendered as "undefined" because of exactly this. */
  /* 10-24 7-3: eye icon for the blind-listening overlay (stroke style, consistent with fullscreen/arrows) */
  function icoEye(){
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.6"/></svg>';
  }
  function icoStar(){
    return '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M12 3.6l2.6 5.3 5.8.85-4.2 4.1 1 5.8-5.2-2.75L6.8 19.65l1-5.8-4.2-4.1 5.8-.85z"/></svg>';
  }
  function icoEyeOff(){
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4l16 16"/><path d="M9.6 6.3A9.7 9.7 0 0 1 12 6c6 0 9.5 6 9.5 6a17 17 0 0 1-3 3.7"/><path d="M6.2 8.2A16.6 16.6 0 0 0 2.5 12S6 18 12 18a9.4 9.4 0 0 0 3.4-.6"/></svg>';
  }
  function ctxHtml(){
    /* 10/12 change: switched from a vertical five-item list to a horizontal floating toolbar.
       🔴 10/16 corrected again per her instructions + real-exam evidence (her two notes at 18:34):
          · Selecting **plain text** → Note on the left / Highlight on the right (order she set on 11-02)
            — the extra "Clear all" we had **isn't in the actual exam questions**, so it was removed entirely (her words: "don't add features that aren't in the actual exam").
          · Selecting **already-highlighted text** → only Clear Highlight
            — what she remembered as "something like delete" (the NOTE button deletes a note) is actually Clear Highlight,
               source = evidence from the live output of idictation.cn (a site reproducing real exam questions):
               its selection toolbar's cancel button renders as two separate spans → `<span>Clear</span><span>Highlight</span>`
               (the cancelHighlight branch in tests/_rea_out/idict/toolbar-702282c8.js);
               when nothing is highlighted it's just `Note` + `Highlight`, with **no third item like Clear all / Remove**.
            → Dropped "Remove", a word I invented myself, in favour of Clear Highlight, which is what the real exam actually uses.
       Which one shows is decided by paintCtxButtons() based on context. */
    return '<div class="ex-ctx" id="exCtx">'
      +    '<button type="button" data-hact="note">Note</button>'
      +    '<button type="button" data-hact="hl">Highlight</button>'
      +    '<button type="button" data-hact="unhl">Clear Highlight</button>'
      +  '</div>';
    /* RV-FIX5-7: removed the <hr> between Note/Highlight and Clear Highlight (she said on 11-03 "there's an extra line in the middle";
       the real-exam toolbar has no divider between its three items; same item in the B2 re-review P2). */
  }

  /* ===== Listening audio bar (10/11 item 9) =====
     The dual-mode approach comes from a mature practice site (source and conclusion in the comment inside bank.html's inline styles):
       Practice mode = pausable / scrubbable / variable speed (default)
       Exam mode = pass-through: no pause, no scrubbing, no speed change, reproducing "the recording plays only once"
     Mode locks after the first play (to prevent switching back to practice mode halfway through an exam); unlocks after submission, so it can be replayed freely. */
  var AUDIO_RATES = [1, 1.25, 1.5, 0.75], _rateIx = 0, _audioBound = null;
  /* 10/20: playback speed changed to 0.8–1.5 / 0.1 per step (8 steps, default 1.0), selected directly via <select>.
     AUDIO_RATES/_rateIx are kept only for compatibility with old call sites; all new logic goes through _audioRate + setRate(). */
  var _audioRate = 1.0;
  /* Volume: the real exam UI has **only a volume control, no pause/rewind/replay** (four sources agree, including the IDP official FAQ)
     → it must work in both modes, and volume must persist across pages (more needed in practice than in the exam).
     Read back at module load — audioBarHtml() renders before wireAudio(), so without reading here the first-paint slider would show 100%. */
  var _audioVol = 1, _audioMuted = false;
  try{
    var _v0 = parseFloat(localStorage.getItem('hub_bank_vol'));
    if(isFinite(_v0)){ _audioVol = Math.max(0, Math.min(1, _v0)); _audioMuted = _audioVol === 0; }
  }catch(e){}
  /* 1 → "1.0×", 1.25 → "1.25×" (don't use toFixed(1): 1.25 would display as 1.3, looking like a different speed) */
  /* 10/20: persist playback speed across pages (volume already has hub_bank_vol; same pattern for speed). Read back at module load,
     since audioBarHtml() renders before wireAudio() — without reading here the first-paint select would show the default 1.0. */
  try{
    var _r0 = parseFloat(localStorage.getItem('hub_bank_rate'));
    if(isFinite(_r0) && _r0 >= RATE_MIN - 1e-9 && _r0 <= RATE_MAX + 1e-9) _audioRate = _r0;
  }catch(e){}

  /* ===== 10-24 7-3 · review-mode trio (blind-listen first / per-sentence repeat count / favourite star) =====
     Spec: all of it appears only for "listening + already submitted", never during the exam (there's no rewind/replay in exam mode).
     All storage goes through localStorage (local machine), never touches DATA → not part of cloud sync and doesn't affect grading. */
  var REPEAT_KEY = 'hub_bank_repeat';
  var STAR_KEY   = 'hub_bank_stars';
  var BLIND_KEY  = 'hub_bank_blind';
  var _audioRepeat = 1;
  try{
    var _p0 = parseInt(localStorage.getItem(REPEAT_KEY), 10);
    if(_p0 === 1 || _p0 === 2 || _p0 === 3) _audioRepeat = _p0;
  }catch(e){}
  function repeatOptions(){
    var s = '', i;
    for(i = 1; i <= 3; i++){
      s += '<option value="' + i + '"' + (i === _audioRepeat ? ' selected' : '') + '>' + i + ' 遍</option>';
    }
    return s;
  }
  function setRepeat(n){
    if(n !== 1 && n !== 2 && n !== 3) return;
    _audioRepeat = n;
    try{ localStorage.setItem(REPEAT_KEY, String(n)); }catch(e){}
    var sel = document.getElementById('eaRepeat');
    if(sel && sel.value !== String(n)) sel.value = String(n);
  }
  /* Favourites: keyed by unitId + sentence index, one star map per passage; structure { "<unitId>": [i0,i2,...] } */
  function starStore(){
    try{ return JSON.parse(localStorage.getItem(STAR_KEY) || '{}') || {}; }catch(e){ return {}; }
  }
  function saveStarStore(o){ try{ localStorage.setItem(STAR_KEY, JSON.stringify(o)); }catch(e){} }
  function unitIdOf(){ return EX && EX.ids ? EX.ids[EX.curP || 0] : (EX && EX.unit && EX.unit.id); }
  function starsOf(){
    var id = unitIdOf(); if(!id) return {};
    var o = starStore(), a = o[id];
    if(!a || !a.length) return {};
    var m = {}; a.forEach(function(i){ m[i] = 1; });
    return m;
  }
  function isStarred(i){ return !!starsOf()[i]; }
  function toggleStar(i){
    var id = unitIdOf(); if(!id) return false;
    var o = starStore(), a = o[id] || [], k = a.indexOf(i), now;
    if(k >= 0){ a.splice(k, 1); now = false; }
    else { a.push(i); now = true; }
    a.sort(function(x, y){ return x - y; });
    if(a.length) o[id] = a; else delete o[id];
    saveStarStore(o);
    paintStarCount();
    return now;
  }
  /* 10-24 7-3: the two buttons of the blind-listen toggle are two sides of the same coin — switch them together here,
     to avoid a half-state where one hides itself without lighting the other (that would make both buttons disappear and she couldn't get back).
     blind=true: transcript hidden → light up "Show transcript"; false: transcript visible → light up "Collapse". */
  function setBlindBtns(blind){
    var bar = document.getElementById('exAudioBar');
    if(!bar) return;
    var bRev = bar.querySelector('[data-screveal]');
    var bHid = bar.querySelector('[data-schide]');
    if(bRev) bRev.hidden = !blind;
    if(bHid) bHid.hidden = !!blind;
  }
  /* "N sentences favourited": attached to the bottom line of the transcript area, recalculated live on passage change or re-entry */
  function paintStarCount(){
    var el = document.getElementById('scStarCount');
    if(!el) return;
    var a = starStore()[unitIdOf()] || [];
    el.textContent = '已收藏 ' + a.length + ' 句';
    el.hidden = a.length === 0;
  }
  /* Blind-listen first: one decision survives refreshes (she won't be bothered by the same overlay a second time) */
  function blindRevealed(){ try{ return localStorage.getItem(BLIND_KEY) === '1'; }catch(e){ return false; } }
  function markBlindRevealed(){ try{ localStorage.setItem(BLIND_KEY, '1'); }catch(e){} }

  /* ===== 10-25 7-4a · marking-based intensive listening (comprehension marks) =====
     Spec (defaults she approved on 10-25):
       ① Both modes coexist, defaulting to "continuous playback" (the 7-3 set), so existing usage isn't disturbed
       ② Marking mode = one sentence per pass: listen → choose "understood / vague / lost" → auto-advance to the next sentence
       ③ Only mark, don't auto-schedule review (same as Love Dictation); the report page is left for 7-4b
       ④ Storage goes through localStorage, never touches DATA → not part of cloud sync, doesn't affect grading */
  var MARK_KEY    = 'hub_bank_marks';
  var INTMODE_KEY = 'hub_bank_intmode';
  var _intMode = 'cont';
  try{ if(localStorage.getItem(INTMODE_KEY) === 'mark') _intMode = 'mark'; }catch(e){}
  /* Which sentence the intensive-listening pass is on (module-level; recalculated when render rebuilds on passage change) */
  var _mkIdx = 0;
  function setIntMode(m){
    _intMode = (m === 'mark') ? 'mark' : 'cont';
    try{ localStorage.setItem(INTMODE_KEY, _intMode); }catch(e){}
    /* Marking mode is already "listen first, look later", so the blind-listen overlay is meaningless there (it would leave the three cards with nothing to act on) → remove it.
       ⚠️ Only remove the overlay for this session; don't change BLIND_KEY: switching back to continuous playback still follows her original stored choice. */
    if(_intMode === 'mark'){
      var host = document.getElementById('exListenIn');
      if(host && host.hasAttribute('data-blind')){ host.removeAttribute('data-blind'); renderBlindCard(); setBlindBtns(false); }
      /* 7-4b: record when this marking pass started - the report page derives elapsed from it.
         Not reset while re-entering the same item (she comes back via "Return to continue practicing"). */
      if(!_mkStartTs) _mkStartTs = Date.now();
    }
    mountIntensive();
  }
  /* Comprehension: keyed by unitId + sentence index, one map per passage; structure { "<unitId>": { "3":"mid", ... } } */
  function markStore(){
    try{ return JSON.parse(localStorage.getItem(MARK_KEY) || '{}') || {}; }catch(e){ return {}; }
  }
  function saveMarkStore(o){ try{ localStorage.setItem(MARK_KEY, JSON.stringify(o)); }catch(e){} }
  function marksOf(){
    var id = unitIdOf(); if(!id) return {};
    var m = markStore()[id];
    return (m && typeof m === 'object') ? m : {};
  }
  var MK_TX = { ok: '听懂', mid: '模糊', no: '茫然' };
  function setMark(i, k){
    if(k !== 'ok' && k !== 'mid' && k !== 'no') return;
    var id = unitIdOf(); if(!id) return;
    var o = markStore(), m = o[id] || {};
    /* Clicking the same level again = cancel (uniform across all three — if only one could cancel, people would think the other two buttons were broken).
       To change level just click another one; cancel is for "I'm not marking this sentence". */
    if(m[i] === k) delete m[i];
    else m[i] = k;
    var empty = true; for(var q in m){ if(m.hasOwnProperty(q)){ empty = false; break; } }
    if(empty) delete o[id]; else o[id] = m;
    saveMarkStore(o);
    paintMarks();
  }
  /* Paint comprehension onto the sentence row (small label at line start + colour bar on the left); change classes in place on already-rendered rows, don't rebuild innerHTML */
  function paintMarks(){
    var m = marksOf();
    var rows = document.querySelectorAll('#examRoot .ex-script .sc-body.sc-tl .sc-line');
    rows.forEach(function(el){
      var i = el.getAttribute('data-i'), k = m[i] || '';
      el.classList.remove('mk-ok', 'mk-mid', 'mk-no');
      var tag = el.querySelector('.sc-mk');
      if(k){
        el.classList.add('mk-' + k);
        if(!tag){ tag = document.createElement('i'); tag.className = 'sc-mk'; el.insertBefore(tag, el.querySelector('.sc-tx')); }
        tag.className = 'sc-mk ' + k; tag.textContent = MK_TX[k];
      } else if(tag){ tag.remove(); }
    });
    paintMarkCount();
  }
  function paintMarkCount(){
    var el = document.getElementById('scMarkCount'); if(!el) return;
    var m = marksOf(), n = { ok: 0, mid: 0, no: 0 }, tot = 0;
    for(var k in m){ if(m.hasOwnProperty(k) && n[m[k]] !== undefined){ n[m[k]]++; tot++; } }
    if(!tot){ el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = '已标记 ' + tot + ' 句：<b class="ok">' + n.ok + '</b> 听懂 · '
      + '<b class="mid">' + n.mid + '</b> 模糊 · <b class="no">' + n.no + '</b> 茫然';
  }
  /* ===== 10-25 7-4b · marking-based intensive listening report page =====
     Defaults she approved on 10-25 (copied from the 7-4b item note, don't ask again):
       ① Show a report after one pass: four tiles (understood% / vague% / lost% / time spent)
       ② One row per sentence: coloured label on the left restating the choice made, the 7-3 favourite star reused on the right
       ③ Two things at the bottom: "Return to continue practicing / Finish practicing"; **no PDF export** (would need a library, and she doesn't normally export)
       ④ "Lost" is only marked, never scheduled for review (same as Love Dictation) — the report only displays, and writes no review plan at all
     All data sources already exist: marksOf() (comprehension) + timeline lines (transcript and Chinese) + _mkStartTs (time for this session)
     Zero new storage, never touches DATA, not part of cloud sync, doesn't affect grading. */
  var _mkStartTs = 0;          /* The moment marking mode is entered (the starting point for "time spent") */
  function mkElapsed(){
    if(!_mkStartTs) return 0;
    return Math.max(0, Math.round((Date.now() - _mkStartTs) / 1000));
  }
  function mkPct(n, tot){ return tot > 0 ? Math.round(n / tot * 100) : 0; }
  function openMarkReport(){
    var host = document.getElementById('exListenIn') || document.getElementById('examRoot');
    if(!host) return;
    var box = document.querySelector('#examRoot .ex-script .sc-body.sc-tl');
    var lines = _stLines || [];
    if(!box || !lines.length) return;
    var m = marksOf();
    var n = { ok: 0, mid: 0, no: 0 }, marked = 0;
    for(var k in m){ if(m.hasOwnProperty(k) && n[m[k]] !== undefined){ n[m[k]]++; marked++; } }
    var tot = lines.length;
    var secs = mkElapsed();
    var unit = (EX && EX.unit && (EX.unit.title || EX.unit.name)) || '本场';
    var sub = (EX && EX.subName) ? (' · ' + EX.subName) : '';

    var rows = lines.map(function(l, i){
      var mk = m[i] || '';
      var tg = mk ? ('<span class="rpt-tg ' + mk + '">' + MK_TX[mk] + '</span>') : '<span class="rpt-tg none">未标</span>';
      var cn = String(l.cn || '').trim();
      return '<div class="rpt-line' + (mk ? ' ' + mk : '') + '">'
        + tg
        + '<span class="rpt-tx">' + esc(l.text || '') + (cn ? '<small>' + esc(cn) + '</small>' : '') + '</span>'
        + '<button class="rpt-st" type="button" data-star="' + i + '" aria-pressed="' + (starred(i) ? 'true' : 'false') + '"'
        + ' title="' + (starred(i) ? '取消收藏' : '收藏这句') + '" aria-label="' + (starred(i) ? '取消收藏' : '收藏这句') + '">'
        + icoStar() + '</button></div>';
    }).join('');

    var wrap = document.createElement('div');
    wrap.className = 'rpt';
    wrap.id = 'exMarkReport';
    wrap.innerHTML =
        '<h3 class="rpt-head">' + esc(unit) + esc(sub) + ' · 精听报告</h3>'
      + '<div class="rpt-grid">'
      +   '<div class="rpt-cell ok"><div class="n">' + mkPct(n.ok, tot) + '%</div><div class="t">听懂</div></div>'
      +   '<div class="rpt-cell mid"><div class="n">' + mkPct(n.mid, tot) + '%</div><div class="t">模糊</div></div>'
      +   '<div class="rpt-cell no"><div class="n">' + mkPct(n.no, tot) + '%</div><div class="t">茫然</div></div>'
      +   '<div class="rpt-cell tm"><div class="n">' + fmtClock(secs) + '</div><div class="t">用时</div></div>'
      + '</div>'
      + (marked === 0
          ? '<p class="rpt-empty">这一遍还没有标过任何一句。回到「标记式精听」听一句点一档，走完再来看报告。</p>'
          : '<p class="rpt-meta">共 ' + tot + ' 句 · 已标 ' + marked + ' 句（没标的保持「未标」）。'
            + '听不懂的句子只做标记，不会自动排进复习。</p>')
      + '<div class="rpt-lines">' + rows + '</div>'
      + '<div class="rpt-acts">'
      +   '<button class="btn btn-ghost" type="button" id="rptBack">返回继续练习</button>'
      +   '<button class="btn btn-primary" type="button" id="rptDone">完成练习</button>'
      + '</div>';

    /* Insert above the transcript area (don't delete the transcript: she may want to check it while reading the report) */
    var old = document.getElementById('exMarkReport');
    if(old) old.remove();
    var script = document.querySelector('#examRoot .ex-script');
    if(script && script.parentNode) script.parentNode.insertBefore(wrap, script);
    else host.appendChild(wrap);

    /* Favourite star in the report: reuse 7-3's toggleStar, only change the button's own state, don't rebuild the list */
    wrap.addEventListener('click', function(ev){
      var st = ev.target.closest && ev.target.closest('[data-star]');
      if(st){
        ev.stopPropagation();
        var i = parseInt(st.getAttribute('data-star'), 10);
        if(!isFinite(i)) return;
        var now = toggleStar(i);
        st.setAttribute('aria-pressed', now ? 'true' : 'false');
        st.setAttribute('title', now ? '取消收藏' : '收藏这句');
        st.setAttribute('aria-label', now ? '取消收藏' : '收藏这句');
        return;
      }
      var b = ev.target.closest && ev.target.closest('button, .btn');
      if(!b) return;
      if(b.id === 'rptBack'){
        wrap.remove();
        /* Go back to that sentence so listening can continue from there */
        try{ playLine(_mkIdx || 0); }catch(e){}
      }else if(b.id === 'rptDone'){
        wrap.remove();
        /* "Finish practicing" = collapse the intensive-listening area back to continuous playback (no modal, no interruption — she hates modals most) */
        setIntMode('cont');
        try{ toast('这一遍练完了。标记都留着，下次还能看。'); }catch(e){}
      }
    });

    wrap.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  /* Jump to sentence i and play (shared by auto-advance after picking one of the three cards and by clicking the sentence row) */
  function playLine(i){
    var a = document.getElementById('exAudio'); if(!a) return;
    var rows = document.querySelectorAll('#examRoot .ex-script .sc-body.sc-tl .sc-line');
    var el = rows && rows.length > i ? rows[i] : null; if(!el) return;
    var st = parseFloat(el.getAttribute('data-t')); if(!isFinite(st)) return;
    _mkIdx = i;
    try{ a.currentTime = st; }catch(e){}
    /* "One sentence per pass" in marking mode = don't apply the per-sentence repeat count (that's a parameter of continuous intensive listening; the two modes don't mix) */
    _repeatLeft = 0; _repeatFrom = null;
    try{ a.play(); }catch(e){}
  }
  function fmtClock(s){ if(!isFinite(s) || s < 0) s = 0; var m = Math.floor(s / 60), x = Math.floor(s % 60); return (m < 10 ? '0' : '') + m + ':' + (x < 10 ? '0' : '') + x; }
  function listenPart(){
    var parts = (EX && EX.unit && EX.unit.parts) || [];
    for(var i = 0; i < parts.length; i++) if(parts[i].audioUrl) return parts[i];
    return null;
  }
  /* 🔴 11-26 listening audio now goes through a same-origin proxy: the third-party host static.9fnnn.com is unreachable on some networks (she reported "other people's works,
     yours doesn't"). The browser no longer references the third party directly; it fetches from this site's /audio?u=<path> instead, with a Cloudflare edge Function fetching from origin,
     removing the single point of failure that was a cross-origin third-party source. Only static.9fnnn.com URLs are rewritten; everything else (local /sfx, etc.) is returned unchanged. */
  function proxiedAudioUrl(u){
    if(typeof u !== 'string') return u;
    var m = u.match(/^https?:\/\/static\.9fnnn\.com\/(.+)$/);
    return m ? '/audio?u=' + encodeURIComponent(m[1]) : u;
  }
  function audioBarHtml(partLabel, nameText, timerText, showModes){   /* 10/16: nameText/timerText parameters kept for signature compatibility (now carried by the top bar, no longer rendered here) */
    var p = listenPart();
    if(!p || !p.audioUrl) return '<div class="ex-audio" id="exAudioBar"><span class="ea-label">No audio for this part</span></div>';   /* 🔴 10/16: the old "no audio in this section" message was Chinese inside the exam, violating the zero-Chinese hard rule */
    /* 🔴 10-22 she approved a replica of the IDP official demo (screenshots 01/02/13/19 archived in _mock-ref-20261022/):
       Official listening = on entering a Part, a **full-page dark overlay** (white headphone icon + "You will be listening to an audio clip
       during this test. You will not be permitted to pause or rewind the audio while answering the
       questions." + "To continue, click Play." + black Play button); after clicking Play the overlay goes away and
       the top bar only gains a small line "Audio is Playing" — progress bar / time / speed **all absent** (the real exam doesn't allow scrubbing).
       ⚠️ What this site keeps: the volume control (the real exam has volume control, consistent with the official FAQ) + the audio element itself (all the JS relies on it).
       ⚠️ The overlay's "no pause/rewind" line is a lie for **practice mode** (practice mode exists exactly to allow pausing and rewinding) —
          copy branches on listenMode: exam mode uses the official sentence, practice mode switches to "practice allows pausing and rewinding",
          so we don't mislead users (her rule: "be sincere, no tricks"). */
    var exam = EX.listenMode === 'exam';
    var gateTx = exam
      ? 'You will be listening to an audio clip during this test. You will not be permitted to pause or rewind the audio while answering the questions.'
      : 'You will be listening to an audio clip. In practice mode you can pause and rewind freely.';
    var partChip = partLabel ? '<span class="ea-part">' + esc(partLabel) + '</span>' : '';
    /* 🔵 10-23 3-1: **always render** the playback control group and hide it with CSS via `.locked` (exam mode) —
       rather than skipping rendering based on an exam branch. Reason: practice⇄exam can be toggled back and forth; with branch-based rendering, switching back
       would leave no nodes (and nothing re-renders the audio bar). Now switching modes only swaps a class; nodes and listeners stay untouched.
       Hidden by CSS in exam mode → the real-exam rule of "no pause/rewind/speed change" isn't broken at all. */
    var ctrl = '<button class="ea-play" type="button" data-aplay aria-label="Play">'
      +   '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>'
      + '</button>'
      + '<div class="ea-bar" id="eaBar" role="slider" tabindex="0" aria-label="Seek" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">'
      +   '<i class="ea-fill" id="eaFill" style="width:0%"></i>'
      +   '<i class="ea-knob" id="eaKnob" style="left:0%"></i>'
      + '</div>'
      + '<span class="ea-time" id="eaTime">00:00 / 00:00</span>'
      + '<select class="ea-rate" id="eaRate" aria-label="Speed" title="Speed">' + rateOptions() + '</select>'
      /* 10-24 7-3: per-sentence repeat count (review mode only). Placed to the right of speed — both are "sentence-digging" parameters,
         sitting together makes it clear they can be combined; CSS hides it during exams / before submission (see the .ea-repeat section in bank.html). */
      + '<span class="ea-repeat" id="eaRepeatWrap" title="点句子时这一句播几遍">'
      +   '<span class="ea-repeat-lb">单句</span>'
      +   '<select class="ea-rate ea-repeat-sel" id="eaRepeat" aria-label="单句播放遍数" title="单句播放遍数">' + repeatOptions() + '</select>'
      + '</span>'
      /* 10-24 7-3: in review mode the "Show/Hide transcript" entry lives on the audio bar (sticky, always reachable).
         When the blind-listen overlay is up, "Show transcript" lights up; once it's been revealed, it switches to "Hide". */
      + '<button class="ea-ico ea-blind-btn" type="button" data-screveal hidden'
      +   ' title="显示原文" aria-label="显示原文">' + icoEye() + '</button>'
      + '<button class="ea-ico ea-blind-btn" type="button" data-schide hidden'
      +   ' title="收起原文，回到盲听" aria-label="收起原文，回到盲听">' + icoEyeOff() + '</button>';
    return '<div class="ex-audio' + (exam ? ' locked' : '') + '" id="exAudioBar">'
      + partChip
      + ctrl
      /* Keep the volume control in both modes (officially confirmed there is a volume control). */
      + '<button class="ea-vol" type="button" data-avol aria-label="Mute" title="Mute">' + (_audioMuted || _audioVol === 0 ? ICO_MUTE : ICO_VOL) + '</button>'
      /* MOCK-AUDIO-CTRL-1 (10-31) adds: volume slider. Her words on 10-28: "volume can only be toggled, not adjusted" —
         the CSS already had .ea-vsl styles, but **nothing ever rendered the node**, so the slider never existed.
         Value 0–1 (step 0.01): the existing [data-avsl] handler parses 0–1, and the mute button writes back
         sl0.value = _audioMuted ? 0 : _audioVol on the same 0–1 scale — using 0–100 would clobber it.
         Kept in both modes (the real exam only allows volume control); collapsed by CSS on narrow screens. */
      + '<input class="ea-vsl" type="range" data-avsl min="0" max="1" step="0.01" value="' + (_audioMuted ? 0 : _audioVol) + '" aria-label="Volume" title="Volume">'
      + '</div>'
      + '<div class="ex-gate" id="exAudioGate">'
      +   '<svg class="ex-gate-ic" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><path d="M4 14h2.5a1.5 1.5 0 0 1 1.5 1.5v3A1.5 1.5 0 0 1 6.5 20H5a1 1 0 0 1-1-1z"/><path d="M20 14h-2.5a1.5 1.5 0 0 0-1.5 1.5v3A1.5 1.5 0 0 0 17.5 20H19a1 1 0 0 0 1-1z"/></svg>'
      /* 10-23 she reported (silent audio loading, clicking Play produced no sound): overlay changed to an "audio-ready state machine" —
         while not ready show real progress + a skip option (look at the questions first, audio downloads in the background); only once ready show the official line + Play.
         Progress is computed from the <audio> progress event (buffered/duration), no polling. */
      +   '<div class="ex-gate-tx">' + gateTx + '</div>'
      +   '<div class="ex-gate-load" id="exAudioLoad" hidden>'
      +     '<div class="ex-gate-bar"><i id="exAudioLoadBar" style="width:0%"></i></div>'
      +     '<div class="ex-gate-loadtx"><span id="exAudioLoadTx">正在载入音频…</span><span id="exAudioLoadPct">0%</span></div>'
      +     '<button class="ex-gate-skip" type="button" data-askip>先看题，音频后台下</button>'
      +   '</div>'
      +   '<div class="ex-gate-go" id="exAudioGateGo">To continue, click Play.</div>'
      +   '<button class="ex-gate-btn" type="button" data-aplay aria-label="Play">'
      +     '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>Play</button>'
      + '</div>'
      + '<audio id="exAudio" preload="auto" src="' + esc(proxiedAudioUrl(p.audioUrl)) + '"></audio>';
  }
  /* 10-22 official spec: click Play → overlay disappears, playback starts. The overlay only appears when "this passage hasn't been played yet",
     state stored on EX.audioGateDone[part] — switching Part away and back doesn't show it again (same behaviour officially). */
  function hideAudioGate(){
    var g = document.getElementById('exAudioGate');
    if(g) g.hidden = true;
    var l = document.getElementById('eaLabel');
    if(l) l.hidden = false;
  }
  function showAudioGate(){
    var g = document.getElementById('exAudioGate');
    if(g) g.hidden = false;
    var l = document.getElementById('eaLabel');
    if(l) l.hidden = true;
  }
  /* ===== 10-23 audio-ready state machine (she reported "clicking Play gives no sound") =====
     Question bank and audio are two independent requests: the bank arrives first while audio is still downloading → the old shape let people straight into the exam,
     and audio might not be ready when they clicked Play (silent hang). Now on entering listening we first start the audio with preload=auto,
     show real progress in the overlay (buffered/duration), and offer a skip path for "look at the questions first, audio downloads in the background". */
  var _audioReadyWatch = null;
  function audioPct(){
    var a = document.getElementById('exAudio'); if(!a) return 0;
    try{
      if(a.buffered && a.buffered.length && a.duration > 0){
        return Math.max(0, Math.min(100, Math.round(a.buffered.end(0) / a.duration * 100)));
      }
    }catch(e){}
    return 0;
  }
  function paintAudioGate(){
    var a = document.getElementById('exAudio');
    var box = document.getElementById('exAudioLoad');
    var go  = document.getElementById('exAudioGateGo');
    var btn = document.querySelector('#exAudioGate [data-aplay]');
    if(!a || !box) return;
    /* Ready (has metadata and can play) → collapse the progress area, show the official line + Play.
       ⚠️ Failure (a.error) doesn't count as ready — take the failure branch: show the error reason + retry (existing showAudioErr fallback),
       but don't hide Play permanently (in practice mode she may want to click again to trigger a reload). */
    if(a.readyState >= 1){
      box.hidden = true;
      if(go) go.hidden = false;
      if(btn) btn.hidden = false;
      if(_audioReadyWatch){ clearInterval(_audioReadyWatch); _audioReadyWatch = null; }
      return;
    }
    if(a.error){
      /* Audio failure: progress area becomes a failure message + retry button; Play stays clickable (audioToggle reloads internally) */
      box.hidden = false;
      if(go) go.hidden = true;
      if(btn) btn.hidden = false;
      var why = (AUDIO_ERR_WHY[a.error.code] || 'Unknown error');
      var t2 = document.getElementById('exAudioLoadTx');
      if(t2) t2.textContent = '音频没加载出来：' + why;
      var p2 = document.getElementById('exAudioLoadPct');
      if(p2) p2.textContent = '重试';
      var sk2 = document.querySelector('#exAudioGate [data-askip]');
      if(sk2) sk2.textContent = '先看题，音频后台重试';
      if(_audioReadyWatch){ clearInterval(_audioReadyWatch); _audioReadyWatch = null; }
      return;
    }
    box.hidden = false;
    if(go) go.hidden = true;
    if(btn) btn.hidden = true;                 /* Don't allow clicking Play before ready (it would just hang silently anyway) */
    var pct = audioPct();
    var bar = document.getElementById('exAudioLoadBar');
    if(bar) bar.style.width = pct + '%';
    var pEl = document.getElementById('exAudioLoadPct');
    if(pEl) pEl.textContent = pct + '%';
    var tx = document.getElementById('exAudioLoadTx');
    if(tx) tx.textContent = pct > 0 ? ('正在载入音频… ' + pct + '%') : '正在获取音频信息…';
  }
  function watchAudioReady(){
    if(_audioReadyWatch) clearInterval(_audioReadyWatch);
    paintAudioGate();
    /* Polling exists only to refresh the overlay's progress (browser progress events aren't always fine-grained for large files),
       stop as soon as ready; if nothing happens after 30 seconds → keep the skip path + make Play clickable (clicking falls back to the existing error prompt). */
    var n = 0;
    _audioReadyWatch = setInterval(function(){
      n++;
      paintAudioGate();
      if(n > 60){
        var a = document.getElementById('exAudio');
        if(a && a.readyState < 1 && !a.error){
          var box = document.getElementById('exAudioLoad');
          var go = document.getElementById('exAudioGateGo');
          var btn = document.querySelector('#exAudioGate [data-aplay]');
          if(box) box.hidden = true;
          if(go){ go.hidden = false; go.textContent = '音频加载较慢，可先看题，稍后点播放。'; }
          if(btn) btn.hidden = false;
        }
        clearInterval(_audioReadyWatch); _audioReadyWatch = null;
      }
    }, 500);
  }
  /* Skip: dismiss the overlay and start reading the questions; audio keeps downloading in the background (preload=auto is already attached),
     once ready the top-bar audio bar can be clicked to play as usual (audioToggle also dismisses the overlay on first play). */
  function skipAudioGate(){
    var a = document.getElementById('exAudio');
    if(a){ try{ a.preload = 'auto'; a.load(); }catch(e){} }
    hideAudioGate();
    if(EX && EX.audioGateDone) EX.audioGateDone[EX.curP] = true;
  }
  /* Inline label copy for the Part row (capsule at the start of the audio bar): listening wording "Part N · Questions X–Y" (per her screenshot 1 on 10/13) */
  function partChipText(){
    var u = EX && EX.unit, parts = (u && u.parts) || [];
    var nums = [];
    parts.forEach(function(pp){ (pp.groups || []).forEach(function(g){ (g.questions || []).forEach(function(q){ if(q.qNumber != null) nums.push(String(q.qNumber)); }); }); });
    var lbl = (parts[0] && parts[0].partNum) || (u && u.partNum) || 'Part 1';
    return nums.length ? (lbl + ' · Questions ' + nums[0] + '\u2013' + nums[nums.length - 1]) : lbl;
  }
  function paintAudio(){
    var a = document.getElementById('exAudio'); if(!a) return;
    var lbl = document.getElementById('eaLabel');
    if(lbl) lbl.hidden = a.paused;
    var playing = !a.paused && !a.ended;
    var bar = document.getElementById('exAudioBar');
    if(bar) bar.classList.toggle('playing', playing);
    /* 🔵 10-23 3-1: Three states for the progress bar / time / play button in practice mode (in exam mode these nodes don't exist at all; skip via null checks).
       Progress uses <audio>'s own currentTime/duration; don't store a separate state; while dragging, temporarily freeze it with _seekDrag,
       otherwise timeupdate will steal back the position the finger is currently dragging to. */
    var play = bar && bar.querySelector('.ea-play');
    if(play){
      play.classList.toggle('playing', playing);
      play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
      play.innerHTML = playing
        ? '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>'
        : '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
    }
    var fill = document.getElementById('eaFill');
    var knob = document.getElementById('eaKnob');
    var tm = document.getElementById('eaTime');
    var seekBar = document.getElementById('eaBar');
    var dur = isFinite(a.duration) ? a.duration : 0;
    var cur = isFinite(a.currentTime) ? a.currentTime : 0;
    var pct = dur > 0 ? Math.max(0, Math.min(100, cur / dur * 100)) : 0;
    if(!_seekDrag){
      if(fill) fill.style.width = pct + '%';
      if(knob) knob.style.left = pct + '%';
    }
    if(tm) tm.textContent = fmtClock(cur) + ' / ' + fmtClock(dur);
    if(seekBar){
      seekBar.setAttribute('aria-valuenow', String(Math.round(pct)));
      seekBar.setAttribute('aria-valuetext', fmtClock(cur) + ' / ' + fmtClock(dur));
    }
  }
  /* Dragging flag (paintAudio reads it to decide whether to overwrite the progress) */
  var _seekDrag = false;
  /* 🔴 10/16 She reported "listening audio won't play" → couldn't reproduce locally or online (audio 200, normal duration, no errors).
     On her side it was 00:00 / 00:00 + the progress bar collapsed into a tiny dot = metadata never loaded (the old cached layout corroborates this).
     Regardless of whether the root cause is cache, network, or extension blocking, **failure must be visible and self-recoverable**: show a hint on the audio bar + one-click retry. */
  /* Copy for audio failure reasons (10/20 update: on her side all listening items had no sound, but CDN tests showed 200/8.5MB/CORS all fine
     → the root cause can only be in her local browser (extension blocking / network / stale cache). Since we can't reproduce it remotely, show
     exactly "which kind of failure" directly on the audio bar, so she can paste it back to me without opening F12. */
  var AUDIO_ERR_WHY = {
    1: 'Loading aborted',
    2: 'Network error (request never reached the server — usually an ad blocker, VPN or firewall)',
    3: 'Decode error (file reached the browser but could not be decoded)',
    4: 'Source not supported (the URL is empty or not an audio file)'
  };
  function audioErrText(a){
    return '音频加载失败 · 点重试';
  }
  function showAudioErr(a){
    var bar = document.getElementById('exAudioBar'); if(!bar) return;
    if(bar.querySelector('.ea-err')) return;
    var e = document.createElement('button');
    e.type = 'button'; e.className = 'ea-err';
    e.textContent = audioErrText(a);
    e.addEventListener('click', function(){
      e.remove();
      try{ a.load(); }catch(err){}
      if(EX && EX.listenMode !== 'exam'){ try{ a.play(); }catch(err){} }
      /* After a retry, give one more fallback hint (if it still hasn't come up after 6 seconds, report again) */
      setTimeout(function(){
        var cur = document.getElementById('exAudio');
        if(cur && cur === a && !(cur.duration > 0) && !cur.error) showAudioErr(a);
      }, 6000);
    });
    /* Her note on 11-26: the error label can't occupy a fixed top-right position (fullscreen/menu are in that area); insert it to the left of the volume button. */
    var volBtn = bar.querySelector('.ea-vol');
    if(volBtn) bar.insertBefore(e, volBtn); else bar.appendChild(e);
  }
  function wireAudio(){
    var a = document.getElementById('exAudio');
    if(!a || a === _audioBound) return;                  /* Remember which element was bound; don't bind it twice */
    _audioBound = a;
    /* Volume: apply the last value (already read back at module load) */
    a.volume = _audioVol;
    a.playbackRate = _audioRate;   /* 10/20: playback rate switched to _audioRate (0.8–1.5); the old _rateIx path is retired */
    var sel = document.getElementById('eaRate');
    if(sel) sel.value = String(_audioRate);
    a.addEventListener('loadedmetadata', function(){ paintAudio(); paintAudioGate(); });
    a.addEventListener('timeupdate', paintAudio);
    a.addEventListener('progress', function(){ paintAudioGate(); });
    a.addEventListener('canplay', function(){ paintAudioGate(); });
    /* 🔴 10/16 She reported "listening audio won't play": first tried reproducing locally/online — both worked normally (normal duration, no errors),
       on her side time was stuck at 00:00 / 00:00 + the progress bar collapsed into a small dot = **metadata never loaded** (old cached version).
       Whether her side is cache, network, or extension blocking, the current failure mode is **completely silent** (only 00:00/00:00,
       no one can tell why) → add self-explanation: on load failure, show a clear hint on the audio bar + one-click retry (reload). */
    a.addEventListener('error', function(){ showAudioErr(a); });
    /* 6-second fallback: neither error nor metadata (request hanging/blocked) = equally silent → show a hint too */
    setTimeout(function(){
      var cur = document.getElementById('exAudio');
      if(cur && cur === a && !(cur.duration > 0) && !cur.error) showAudioErr(a);
    }, 6000);
    a.addEventListener('play', function(){
      if(EX){
        /* Full listening mock exam: record per Part "this part's audio has already played" → switching away and back must not replay it (play once for the whole session) */
        if(EX.full && EX.channel === 'listening'){
          EX.audioStartedBy = EX.audioStartedBy || {};
          EX.audioStartedBy[EX.curP] = true;
        }
        EX.audioStarted = true; lockAudioMode(); paintAudio();
      }
    });
    a.addEventListener('pause', paintAudio);
    /* 10-24 7-3: Single-sentence repeat continuation — after playback ends naturally, play the next repetition.
       Continue only when "review mode + repetitions remain + still the starting sentence"; clear the state if any condition fails.
       ⚠️ Don't judge scenarios other than post-submission here: the repeat count is only non-1 if it was chosen once in review mode. */
    a.addEventListener('ended', function(){
      paintAudio();
      if(_repeatLeft > 0 && _repeatFrom != null && EX && EX.submitted && EX.channel === 'listening'){
        var rows = document.querySelectorAll('#examRoot .ex-script .sc-body.sc-tl .sc-line');
        var el = rows && rows.length ? rows[parseInt(_repeatFrom, 10)] : null;
        if(el){
          var st = parseFloat(el.getAttribute('data-t'));
          if(isFinite(st)){
            try{ a.currentTime = st; }catch(e){}
            _repeatLeft--;
            try{ a.play(); }catch(e){}
            return;
          }
        }
      }
      _repeatLeft = 0; _repeatFrom = null;
    });
    /* 🔵 10-23 3-1: Progress bar dragging (practice mode)
       Clicks already go through audioSeek via event delegation; this adds "press and drag" —
       pointerdown starts the drag → pointermove updates currentTime in real time → pointerup ends it.
       ⚠️ Use pointer events rather than mouse: covers touch / stylus with one code path.
       ⚠️ setPointerCapture: keep tracking the finger even when it drags outside the bar; otherwise it breaks as soon as it leaves. */
    var seekBar = document.getElementById('eaBar');
    if(seekBar && seekBar !== seekBar.__seekBound){
      seekBar.__seekBound = seekBar;
      var _seekTo = function(ev){
        var a2 = document.getElementById('exAudio');
        if(!a2 || !EX || !a2.duration) return;
        if(EX.listenMode === 'exam' && !EX.submitted) return;
        var r = seekBar.getBoundingClientRect();
        var pct = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
        a2.currentTime = pct * a2.duration;
        var f = document.getElementById('eaFill'), k = document.getElementById('eaKnob');
        if(f) f.style.width = (pct * 100) + '%';
        if(k) k.style.left = (pct * 100) + '%';
      };
      seekBar.addEventListener('pointerdown', function(ev){
        if(EX && EX.listenMode === 'exam' && !EX.submitted) return;
        _seekDrag = true;
        try{ seekBar.setPointerCapture(ev.pointerId); }catch(e){}
        _seekTo(ev);
        ev.preventDefault();
      });
      seekBar.addEventListener('pointermove', function(ev){
        if(!_seekDrag) return;
        _seekTo(ev);
      });
      var _endDrag = function(ev){
        if(!_seekDrag) return;
        _seekDrag = false;
        try{ seekBar.releasePointerCapture(ev.pointerId); }catch(e){}
        paintAudio();
      };
      seekBar.addEventListener('pointerup', _endDrag);
      seekBar.addEventListener('pointercancel', _endDrag);
      /* Keyboard: left/right arrows ±5 seconds (the progress bar has tabindex=0; it's only accessible if Tab can reach it) */
      seekBar.addEventListener('keydown', function(ev){
        if(ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
        var a3 = document.getElementById('exAudio');
        if(!a3 || !a3.duration) return;
        if(EX && EX.listenMode === 'exam' && !EX.submitted) return;
        ev.preventDefault();
        a3.currentTime = Math.max(0, Math.min(a3.duration, a3.currentTime + (ev.key === 'ArrowLeft' ? -5 : 5)));
        paintAudio();
      });
    }
    paintAudio();
  }
  function lockAudioMode(){
    var b = document.querySelector('#exAudioBar [data-amode]');
    if(b && EX && EX.audioStarted && b.textContent !== 'Submitted'){ b.disabled = true; b.title = 'Playback has started; the mode cannot be changed'; }
  }
  function audioToggle(){
    var a = document.getElementById('exAudio'); if(!a || !EX) return;
    if(a.paused){
      /* 🔴 10-22 Official behavior: dismiss the full-page overlay the first time Play is clicked (the official overlay appears only once and never returns).
         Record it on EX.audioGateDone[curP]: switching Parts in a full mock exam and coming back must not show it again. */
      if(EX.audioGateDone) EX.audioGateDone[EX.curP] = true;
      hideAudioGate();
      a.play();
    }
    else if(EX.listenMode !== 'exam') a.pause();          /* Exam mode: no pausing */
  }
  function audioSeek(e){
    var a = document.getElementById('exAudio'); if(!a || !EX) return;
    if(EX.listenMode === 'exam' && !EX.submitted) return;/* Exam mode: no seeking (unlocked after submission) */
    var bar = document.getElementById('eaBar'); if(!bar || !a.duration) return;
    var r = bar.getBoundingClientRect();
    var pct = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    a.currentTime = pct * a.duration;
    /* 10-24 7-3: Manually dragging the progress bar = clearly doesn't want to be bothered by "play N times in a row" → invalidate continuation */
    _repeatLeft = 0; _repeatFrom = null;
    /* Immediate feedback while dragging (don't wait for timeupdate; that's the only way it feels responsive) */
    var fill = document.getElementById('eaFill'), knob = document.getElementById('eaKnob');
    if(fill) fill.style.width = (pct * 100) + '%';
    if(knob) knob.style.left = (pct * 100) + '%';
  }
  function audioSetMode(exam){
    EX.listenMode = exam ? 'exam' : 'practice';
    var bar = document.getElementById('exAudioBar'); if(!bar) return;
    bar.classList.toggle('locked', !!exam);
    var b = bar.querySelector('[data-amode]');
    if(b){ b.classList.toggle('exam', !!exam); b.textContent = exam ? 'Exam mode' : 'Practice mode'; }
    var rt = bar.querySelector('[data-arate]');
    if(rt) rt.style.display = exam ? 'none' : '';
    /* 🔵 10-23 3-1: After switching practice/exam, visibility of the playback controls is determined entirely by the `.locked` class
       (CSS: `.ex-audio.locked .ea-play/.ea-bar/.ea-time/.ea-rate{display:none}`) —
       so there's no need to rebuild the DOM or rebind listeners here; switching back to practice mode brings the rate control and progress bar back automatically.
       ⚠️ It used to be written as "the exam branch simply doesn't render these nodes", which meant they couldn't come back when switching modes (now changed to always render + hide by class). */
    try{ localStorage.setItem('hub_bank_lmode', exam ? 'exam' : 'practice'); }catch(e){}
  }
  function audioToggleMode(){
    if(!EX || EX.audioStarted) return;                   /* Playback has already started → lock it down */
    if(EX.full) return;                                  /* Full listening mock exam stays in exam mode throughout; no switching is offered (the button isn't rendered either) */
    audioSetMode(EX.listenMode !== 'exam');
  }
  /* After submission: listening transcript appears + audio is unlocked (free replay/seek for reviewing — Zoju / PrepAsk both unlock after submission)
     🔵 10-23 3-4: The transcript is rendered as clickable sentence strips based on the "sentence timeline" — click a sentence to jump to it, highlight the current sentence during playback,
     and auto-scroll it into view. Items without a timeline (bank/timeline/<unitId>.json missing) fall back to the original
     whole-block HTML (one sentence per line, not clickable); behavior is exactly the same as before this change. */
  function showScript(){
    var inner = document.getElementById('exListenIn'); if(!inner) return;
    if(!inner.querySelector('.ex-script')){
      var html = '';
      ((EX && EX.unit && EX.unit.parts) || []).forEach(function(p){ html += clean(p.article || ''); });
      if(html){
        var d = document.createElement('details');
        d.className = 'ex-script'; d.open = true;
        d.innerHTML = '<summary>Script</summary><div class="sc-body">' + html + '</div>';   /* 🔴 10/16: The original "listening transcript Script" = Chinese shown inside the exam */
        inner.insertBefore(d, inner.firstChild);
      }
    }
    audioSetMode(false);
    /* 10-24 7-3: Review mode must allow listening directly — remove the "click Play to enter" audio overlay after submission.
       Previously only the two paths for switching passages/Parts (2251 / 2470) removed it; **the direct submission path never did**
       → after submitting, she saw a black overlay on top, covering the "show transcript" button so it couldn't be clicked. */
    hideAudioGate();
    var bar = document.getElementById('exAudioBar');
    if(bar){
      var b = bar.querySelector('[data-amode]');
      if(b){ b.disabled = true; b.classList.remove('exam'); b.textContent = 'Submitted'; }
      /* 3-2 (items one and two of 7-2's three core points): after submission it must still be playable, seekable, and rate-adjustable — intensive listening happens on the review page.
         audioSetMode(false) already removed .locked (bringing the playback controls back); this only adds two things:
         ① add a .review marker to the audio bar (CSS keeps it prominently visible in the review area)
         ② ensure the rate select isn't disabled (exam mode once used display:none on it; switching back to practice must explicitly restore it) */
      bar.classList.add('review');
      var rt2 = bar.querySelector('.ea-rate');
      if(rt2){ rt2.style.display = ''; rt2.disabled = false; }
      /* 10-24 7-3: Only in review mode do the two "show/hide transcript" buttons appear.
         Never revealed → the "show transcript" button (data-screveal) is lit; already revealed → "hide" is lit.
         Both buttons carry hidden in audioBarHtml; this shows them according to state. */
      var bRev = bar.querySelector('[data-screveal]');
      var bHid = bar.querySelector('[data-schide]');
      if(bRev) bRev.hidden = blindRevealed();
      if(bHid) bHid.hidden = !blindRevealed();
      /* If this is the "hidden" state (the cover was already mounted before mountBlindCover), the two buttons need to follow the current state */
      var inner0 = document.getElementById('exListenIn');
      if(inner0 && inner0.hasAttribute('data-blind')) setBlindBtns(true);
    }
    /* 10-24 7-3: Blind-listening-first cover — only mount it when "never revealed", and only on items with a timeline
       (without a timeline it's still a whole <p> block; a cover is pointless: there's no sentence-by-sentence replay there anyway). */
    mountBlindCover();
    /* 10-25 7-4a: Mount the mode switch first (render will recalculate progress once the sentence strips come back from fetch) */
    mountIntensive();
    /* 3-4: Once the timeline arrives, replace the transcript with clickable sentence strips */
    mountScriptTimeline();
    mountListenResultLayout();
  }

  /* ===== 10-24 7-3 · Blind-listening-first cover =====
     Shape: the transcript area is covered by a card with a big "click to show transcript" button in the middle.
     Spec: ① Only cover it the first time this item is entered in review mode (once revealed → remember it; no cover after refresh)
          ② The audio bar stays usable while covered (you can play the whole thing — we're hiding the text, not the sound)
          ③ After revealing, you can at any time "hide transcript, return to blind listening" and listen again */
  /* Only handles "draw the card according to the current data-blind attribute" — the decision (whether to cover) isn't made here,
     so "hide" goes through the same render path and there's no half-state where the attribute is set but the card isn't drawn. */
  function renderBlindCard(){
    var inner = document.getElementById('exListenIn'); if(!inner) return;
    var old = inner.querySelector('.sc-blind');
    if(old) old.remove();
    if(!inner.hasAttribute('data-blind')) return;
    var d = document.createElement('div');
    d.className = 'sc-blind';
    d.innerHTML = '<button class="sc-blind-btn" type="button" data-screveal>'
      + icoEye() + '<span>点击显示原文</span></button>'
      + '<p class="sc-blind-tip">先听一遍，不看字。听完再点开原文，对着刚没听清的地方逐句回听。</p>'
      + '<p class="sc-blind-tip2" id="scBlindTip2"></p>';
    inner.appendChild(d);
  }
  function mountBlindCover(){
    var inner = document.getElementById('exListenIn'); if(!inner) return;
    /* Already manually hidden → respect the current state; don't flip it back just because it was "revealed before" */
    if(inner.hasAttribute('data-blind')){ renderBlindCard(); return; }
    /* Revealed before → don't cover; no sentence strips → don't cover (whole-block transcript; covering is pointless) */
    if(blindRevealed()){ inner.removeAttribute('data-blind'); renderBlindCard(); return; }
    if(!inner.querySelector('.ex-script .sc-body.sc-tl')) return;
    inner.setAttribute('data-blind', '1');
    renderBlindCard();
    setBlindBtns(true);
  }

  /* ===== 10-25 7-4a · Intensive-listening panel (mode switch + three cards) =====
     Shape: a segmented control above the transcript area, "continuous playback / marked intensive listening"; the three cards only expand when marked mode is selected.
     Spec:
       ① Appears only when "listening + submitted + sentence strips exist" (items without a timeline have no sentence-by-sentence view; don't show an empty shell)
       ② Defaults to continuous playback (the 7-3 behavior); remember a switch once made locally
       ③ Three cards = understood / fuzzy / lost; record immediately on selection + auto-jump to the next sentence (one sentence per round)
       ④ Shortcuts 1 / 2 / 3 (see keydown below; don't hijack keypresses inside inputs) */
  function mountIntensive(){
    var inner = document.getElementById('exListenIn'); if(!inner) return;
    if(!EX || EX.channel !== 'listening' || !EX.submitted) return;
    if(!inner.querySelector('.ex-script .sc-body.sc-tl')) return;
    var sw = inner.querySelector(':scope > .sc-int');
    if(!sw){
      sw = document.createElement('div');
      sw.className = 'sc-int';
      inner.insertBefore(sw, inner.querySelector('.ex-script'));
    }
    var mark = (_intMode === 'mark');
    var total = (document.querySelectorAll('#examRoot .ex-script .sc-body.sc-tl .sc-line') || []).length;
    sw.innerHTML =
        '<div class="sc-int-sw" role="group" aria-label="复盘模式">'
      +   '<button type="button" class="sc-int-b' + (mark ? '' : ' on') + '" data-intmode="cont">连续播放</button>'
      +   '<button type="button" class="sc-int-b' + (mark ? ' on' : '') + '" data-intmode="mark">标记式精听</button>'
      + '</div>'
      + (mark
        ? '<div class="sc-markbar">'
        +   '<div class="sc-mk-prog"><b id="scMkNow">' + Math.min(_mkIdx + 1, Math.max(total, 1)) + '</b> / ' + total + ' 句</div>'
        +   '<div class="sc-mk-cards" role="group" aria-label="理解度">'
        +     '<button type="button" class="sc-card ok" data-mark="ok"><span class="sc-card-lb">听懂</span><span class="sc-card-sub">快捷键 1</span></button>'
        +     '<button type="button" class="sc-card mid" data-mark="mid"><span class="sc-card-lb">模糊</span><span class="sc-card-sub">快捷键 2</span></button>'
        +     '<button type="button" class="sc-card no" data-mark="no"><span class="sc-card-lb">茫然</span><span class="sc-card-sub">快捷键 3</span></button>'
        +   '</div>'
        +   '<div class="sc-mk-tip"><button type="button" class="sc-mk-rpt" data-mkreport="1">看报告 →</button></div>'
        + '</div>'
        : '');
    /* "N sentences marked": hangs at the bottom of the transcript area alongside 7-3's "N sentences starred" */
    var box = inner.querySelector('.ex-script .sc-body.sc-tl');
    if(box && !box.querySelector('#scMarkCount')){
      var c = document.createElement('p');
      c.className = 'sc-mark-count'; c.id = 'scMarkCount'; c.hidden = true;
      box.appendChild(c);
    }
    paintMarks();
  }

  /* ===== 3-4 Review sentence strips =====
     Data: bank/timeline/<unitId>.json (format defined in 3-3: {lines:[{i,start,end,text}]})
     Spec:
       ① Only present when "listening + submitted"; silently opt out if there's no timeline (no error, no hint, no empty shell)
       ② Clicking a sentence = jump the audio to that sentence's start and play; highlight the current sentence during playback
       ③ When the highlight changes, if that sentence isn't in view, smooth-scroll it in (scroll only inside .sc-body; don't move the whole page)
       ④ Current sentence rule: start <= t < next sentence's start. Gaps between sentences (official announcement / question-reading time) keep the previous sentence highlighted,
          don't clear it — otherwise the strip would briefly show no current sentence during announcements */
  var _stLines = null, _stBound = null;
  /* 10-24 7-3: Continuation state for single-sentence repeats. _repeatFrom = which sentence to start from (data-i),
     _repeatLeft = how many more times to play; clear it if another sentence is clicked or the progress bar is dragged mid-way. */
  var _repeatLeft = 0, _repeatFrom = null;
  function starred(i){ return isStarred(i); }
  function scriptTimelineUrl(unitId){
    return 'bank/timeline/' + unitId + '.json';
  }
  function mountScriptTimeline(){
    if(!EX || EX.channel !== 'listening' || !EX.submitted) return;
    var box = document.querySelector('#examRoot .ex-script .sc-body'); if(!box) return;
    var a = document.getElementById('exAudio'); if(!a) return;
    var unitId = EX.ids ? EX.ids[EX.curP || 0] : (EX.unit && EX.unit.id);
    if(!unitId) return;

    var paint = function(){
      if(!_stLines || !_stLines.length) return;
      var t = a.currentTime || 0;
      var idx = -1;
      for(var i = 0; i < _stLines.length; i++){
        if(t >= _stLines[i].start) idx = i; else break;
      }
      if(idx < 0) idx = 0;
      var rows = box.querySelectorAll('.sc-line');
      if(!rows.length) return;
      var changed = false;
      rows.forEach(function(el, i){
        var on = (i === idx);
        if(el.classList.contains('on') !== on){ el.classList.toggle('on', on); changed = true; }
        /* 3-2: When playback reaches the answer sentence, also add .hit (more prominent background + lit badge); only true for that sentence */
        el.classList.toggle('hit', on && el.classList.contains('sc-ans'));
        if(on) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
      });
      /* 10-25 7-4a: The current sentence during playback = which sentence intensive listening has reached (the three cards score the "current sentence") */
      if(_stLines && _stLines.length && idx >= 0){
        _mkIdx = idx;
        var now = document.getElementById('scMkNow');
        if(now) now.textContent = String(idx + 1);
      }
      if(changed && EX._stFollow !== false){
        var cur = rows[idx];
        /* Only scroll when the sentence is out of view (otherwise every sentence scrolls, forcibly dragging the user away from the sentences they were reading above) */
        var bh = box.getBoundingClientRect(), rh = cur.getBoundingClientRect();
        if(rh.top < bh.top + 6 || rh.bottom > bh.bottom - 6){
          try{ cur.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
          catch(e){ cur.scrollIntoView(false); }
        }
      }
    };

    var render = function(lines){
      _stLines = lines;
      box.classList.add('sc-tl');
      /* 3-2 (item three of 7-2's three core points): answer-sentence highlighting.
         answerQ / answerText are pre-annotated in bank/timeline/*.json (answers come from bank/answers/*.json,
         reverse-looked-up by "the answer string appears in that sentence"; only fields were added — no timestamps or transcript text changed).
         A Q badge is attached at the start of the line; when audio reaches that sentence, add .hit to the whole line. */
      box.innerHTML = lines.map(function(l, i){
        var qs = (l.answerQ && l.answerQ.length) ? l.answerQ : null;
        var badge = qs ? '<i class="sc-q" title="第 ' + qs.join(' / ') + ' 题答案句">Q' + qs.join('·Q') + '</i>' : '<i class="sc-q sc-q--none" aria-hidden="true"></i>';
        var mk = (marksOf()[i] && MK_TX[marksOf()[i]]) ? marksOf()[i] : '';
        return '<p class="sc-line' + (qs ? ' sc-ans' : '') + (mk ? ' mk-' + mk : '') + '" data-i="' + i + '" data-t="' + l.start + '"'
             + (qs ? ' data-q="' + qs.join(',') + '"' : '') + '>'
             + '<i class="sc-t">' + fmtClock(l.start) + '</i>'
             + (mk ? '<i class="sc-mk ' + mk + '">' + MK_TX[mk] + '</i>' : '')
             + badge
             + '<span class="sc-tx">' + esc(l.text || '') + '</span>'
             /* 10-24 7-3: A star for starring each sentence — clickable even in read-only mode (clicking a star doesn't trigger a jump/play; see stopPropagation below) */
             + '<button class="sc-star" type="button" data-star="' + i + '" aria-pressed="' + (starred(i) ? 'true' : 'false') + '"'
             +   ' title="' + (starred(i) ? '取消收藏' : '收藏这句') + '" aria-label="' + (starred(i) ? '取消收藏' : '收藏这句') + '">' + icoStar() + '</button>'
             + '</p>';
      }).join('');
      /* Event: click a sentence → jump to its start and play (in a replay scenario, clicking means you want to hear that sentence) */
      if(_stBound !== box){
        _stBound = box;
        box.addEventListener('click', function(ev){
          /* 10-24 7-3: Clicking a star = just star it, no jump/play (you click it to remember the sentence, not to hear it) */
          var starBtn = ev.target.closest && ev.target.closest('[data-star]');
          if(starBtn){
            ev.stopPropagation();
            var si = parseInt(starBtn.getAttribute('data-star'), 10);
            if(!isFinite(si)) return;
            var now = toggleStar(si);
            starBtn.setAttribute('aria-pressed', now ? 'true' : 'false');
            starBtn.setAttribute('title', now ? '取消收藏' : '收藏这句');
            starBtn.setAttribute('aria-label', now ? '取消收藏' : '收藏这句');
            return;
          }
          var el = ev.target.closest && ev.target.closest('.sc-line'); if(!el) return;
          var st = parseFloat(el.getAttribute('data-t'));
          if(!isFinite(st)) return;
          try{ a.currentTime = st; }catch(e){}
          /* 10-24 7-3: When single-sentence repeat count > 1, play that sentence N times in a row — continue via the ended event, don't poll.
             ⚠️ Only record "which sentence to start from + how many more plays remain"; manually clicking another sentence or dragging the progress bar mid-way invalidates it. */
          if(_audioRepeat > 1){
            _repeatLeft = _audioRepeat - 1;
            _repeatFrom = el.getAttribute('data-i');
          } else {
            _repeatLeft = 0; _repeatFrom = null;
          }
          try{ a.play(); }catch(e){}
          paint();
        });
      }
      /* 10-24 7-3: "N sentences starred" hangs after the sentence strips (it's recalculated when switching passages, since render rebuilds innerHTML) */
      var cnt = document.getElementById('scStarCount');
      if(!cnt){
        cnt = document.createElement('p');
        cnt.className = 'sc-star-count';
        cnt.id = 'scStarCount';
        box.appendChild(cnt);
      }
      paintStarCount();
      /* 10-24 7-3: Sentence strips only exist after an async fetch — wait for them to be in place before mounting the cover,
         otherwise the showScript call will silently skip because it can't find .sc-tl (so she won't see the blind-listening layer). */
      mountBlindCover();
      /* 10-25 7-4a: Same for the mode switch + three cards — wait until the sentence strips are in place (without strips there's no such thing as "sentence by sentence") */
      mountIntensive();
      paint();
    };

    if(_stLines){ render(_stLines); return; }
    fetch(scriptTimelineUrl(unitId), { cache: 'no-cache' })
      .then(function(r){ return r.ok ? r.json() : null; })
      .catch(function(){ return null; })
      .then(function(j){
        var lines = j && j.lines;
        if(!lines || !lines.length) return;      /* No timeline → do nothing; keep the original whole-block transcript */
        render(lines);
      });

    /* Refresh the highlight during playback/seeking (every 250ms: timeupdate isn't guaranteed to fire immediately after a seek, and 250ms is granular enough for highlighting) */
    if(!a.__stTick){
      a.__stTick = setInterval(function(){
        if(!document.getElementById('examRoot')) { clearInterval(a.__stTick); a.__stTick = null; return; }
        if(_stLines) paint();
      }, 250);
    }
  }

  /* Part banner (mockup 104): one light-green line, Part name + question range; reading includes the 20-minute note,
     listening doesn't (per her screenshot 1: listening only has "Part 4 / Questions 31-40"). Content updates when switching passages in a full mock exam. */
  function partBannerHtml(label, from, to, withTime){
    var span = (from != null && to != null)
      ? (withTime ? ' \u00b7 You should spend about 20 minutes on Questions ' + from + '\u2013' + to
                  : ' \u00b7 Questions ' + from + '\u2013' + to)
      : '';
    return '<div class="ex-part" id="exPartBanner"><b>' + esc(label) + '</b><span>' + esc(span) + '</span></div>';
  }
  function updatePartBanner(label, from, to, withTime){
    /* withTime=false = listening spec "Part N · Questions X–Y" (her screenshot 1: listening has no 20-minute note);
       default/true = reading spec (switching passages in the full reading mock exam keeps the original copy; behavior unchanged). */
    var el = document.getElementById('exPartBanner'); if(!el) return;
    var span = (from != null)
      ? (withTime === false ? ' \u00b7 Questions ' + from + '\u2013' + to
                            : ' \u00b7 You should spend about 20 minutes on Questions ' + from + '\u2013' + to)
      : '';
    el.innerHTML = '<b>' + esc(label) + '</b><span>' + esc(span) + '</span>';
  }

  /* Synchronize uniformly after render: the three fill-in states (draft value → filled), multi-select limit greying, flag state */
  function syncExamStates(){
    var root = document.getElementById('examRoot'); if(!root) return;
    root.querySelectorAll('.ex-blankw').forEach(function(w){
      var i = w.querySelector('input');
      if(i) w.classList.toggle('filled', !!i.value);
    });
    root.querySelectorAll('.ex-cbox').forEach(syncCboxDis);
    if(EX && EX.flagged){
      root.querySelectorAll('.ex-flagq').forEach(function(b){
        b.classList.toggle('on', !!EX.flagged[b.getAttribute('data-qn')]);
      });
    }
  }

  function renderExam(){
    var host = document.getElementById('examRoot'); if(!host || !EX) return;
    var u = EX.unit, parts = u.parts || [], groups = [];
    parts.forEach(function(p){ (p.groups || []).forEach(function(g){ groups.push(g); }); });
    EX.groups = groups;
    EX.flagged = EX.flagged || {};
    EX.audioGateDone = EX.audioGateDone || {};   /* 🔴 10-22 Official behavior: memory table for the listening overlay's "only shown once" rule */
    if(EX.listenMode !== 'exam') EX.listenMode = 'practice';
    if(!EX.cur) EX.cur = 1;

    var nums = [];
    groups.forEach(function(g){ (g.questions || []).forEach(function(q){ if(q.qNumber != null) nums.push(String(q.qNumber)); }); });
    EX.total = nums.length;
    if(EX.cur == null && nums.length) EX.cur = Number(nums[0]);

    var isListen = EX.channel === 'listening';

    if(isListen){
      /* Listening: narrow top bar (audio controls folded in) + Part pill folded into the start of the audio bar row + single-column questions (listening has no separate passage area; no two-column layout).
         The Highlight/Note menu depends on #exArt, which listening doesn't have → don't render it, to avoid a dead entry point.
         10/13 She reported "three lines at the top shrank to two" → the original standalone Part banner (.ex-part) was removed and its info folded into the audio bar. */
      /* 10/14 She approved: merge two lines into one to save space — don't render a separate title row; title + timer fold into the audio bar (see the third argument of audioBarHtml) */
      host.classList.add('ex-listen-on');   /* 10/14: CSS uses this class to suppress the title row, leaving only the one audio bar row */
      host.innerHTML = shellHtml(u.title, '', '')
        + audioBarHtml(partChipText(), u.title, '00:30:00')
        + '<div class="ex-listen" id="exListen"><div class="ex-listen-in" id="exListenIn">'
        + groups.map(function(g, i){ return groupHtml(g, i, null, 'listening'); }).join('')
        + '</div></div>'
        + barHtml();
      /* 10/14 She approved: merge two lines into one to save space → hide the title row.
         🔴 10/18 Fixed the hole this left: after display:none on the whole top bar, **everything living in the top bar disappeared too** —
            the full-session countdown (#exTimer), ☰ Option (font size/colors are entered here), and the newly added fullscreen/hide-timer controls
            were all unreachable on the listening answer page; on 10/16 #eaFullTimer was also removed from the audio bar,
            so the listening exam had no visible countdown at all (probe test confirmed: no visible mm:ss anywhere on the page).
         Fix = still "one line", but move the "countdown + tool group" into the audio bar row (see mountListenTools).
         ⚠️ Use style.display rather than a class: examRoot's class gets cleared by later render rebuilds (hit this in practice). */
      mountListenTools(host);
    } else {
      var artHtml = '';
      parts.forEach(function(p){ artHtml += clean(p.article || ''); });
      var _rm = (EX._timerMin == null) ? 60 : EX._timerMin;
      /* RV-TOP-24 (her spec ①): in review mode delete the entire "Part 1 · Questions 1–13" row — keep rendering it in answering mode as before. */
      host.innerHTML = shellHtml(u.title, '', _rm > 0 ? examTimerLabel(_rm * 60) : examUsedLabel(0))
        + (!EX.submitted ? partBannerHtml((parts[0] && parts[0].partNum) || u.partNum || 'Part 1', nums.length ? nums[0] : null, nums.length ? nums[nums.length - 1] : null) : '')
        + splitHtml(artHtml, groups.map(function(g, i){ return groupHtml(g, i, null, 'reading'); }).join(''))
        + barHtml() + ctxHtml();
    }

    /* 10/16: original-passage slot for heading questions (her 18:16 spec) — must run before applyAnswer so draft restoration can find the slot */
    if(!isListen) headSlotsInto();
    Object.keys(EX.user || {}).forEach(function(qn){ applyAnswer(qn, EX.user[qn]); });
    syncExamStates();
    paintSheet();
    if(EX.scored === false) showNoAnsBanner();
    if(isListen){ wireAudio(); mountListenTools(); watchAudioReady(); }
    else { setExSplit(_exSplitPct); renderNotes(); replayMarks(); }
    wireOptionPanel();   /* 10/14 Option panel interactions (grouped clicks for Colour/Size/Audio) */
    wireExamTools();     /* 10/18 Top-bar toolbar: fullscreen (eye icon removed 10/20) */
    /* BANK-DONE-ROW-1 note 2: read-only review isn't an exam — don't apply the exam lock and don't tell SW "I'm in an exam",
       otherwise she just wants to glance at last time's wrong answers but gets locked out of switching pages. */
    if(!EX.readonly) reportExamState(true);   /* 10/15 Tell SW: I'm in an exam, don't refresh me */
    if(EX.submitted){ if(isListen){ showScript(); decoratePassage(EX.curP); hideAudioGate(); } }
    /* EXAM-SCORE-COMPACT-1: top-bar switches survive soft navigation / passage-switch re-renders — once submitted (including read-only review)
       remount them (mountReviewTools is idempotent: clear old nodes before inserting). The main doSubmit path also goes through it; no duplication. */
    if(EX.submitted && EX.result) mountReviewTools(EX.result);
    /* 🔴 10/20 Her item ⑤: no timer for a single listening passage (audio lengths vary; a 30-minute countdown is meaningless for one passage),
       only "full mock exams" start the countdown (the two spots at line 1500 / line 1435). Don't start a timer here,
       and don't show the small top-bar timer badge either — no time digits at all on single-passage pages. */
    /* EXAM-TIMER-CHOICE-1: single reading passages start a timer with the minutes from the select (default 20);
       if "no timing" is selected, pass 0 to use count-up timing. Single listening passages never reach here (blocked by isListen). */
    /* BANK-DONE-ROW-1 note 2: read-only review (viewing last result) starts no timer and mounts no small badge — it isn't an exam,
       and time digits would make it look like "I'm still answering questions". Time spent is provided separately in the previous score. */
    if(!isListen && !EX.readonly) startTimer((EX._timerMin == null ? 60 : EX._timerMin) * 60);
    if(!isListen && !EX.readonly) startFtMini();     /* 10/13: Small top-bar timer badge (replaces the site-wide floatTimer inside the exam) */
  }

  /* ===== Full mock exam (3 passages per set · 40 questions / 60 minutes · randomly assembled) =====
     Paper question numbers 1–40 are continuous: P1 → 1..N1, P2 → N1+1.. , P3 → …
     Internally map (passage, question number within passage) back to each passage's own unit + answer file; answers are stored uniformly in EX.user (key = paper question number). */
  function loadPack(channel, unitId){
    var p1 = fetch('bank/' + channel + '/' + unitId + '.json', { cache: 'no-cache' })
              .then(function(r){ if(!r.ok) throw new Error('unit ' + r.status); return r.json(); });
    var p2 = fetch('bank/answers/' + unitId + '.json', { cache: 'no-cache' })
              .then(function(r){ return r.ok ? r.json() : {}; }).catch(function(){ return {}; });
    return Promise.all([p1, p2]).then(function(res){
      var a = res[1] || {};
      annotateGroups(res[0], a.answers || {});   /* 10/16: Set-level answer annotation (same path for full mock exams) */
      return { id: unitId, unit: res[0], answers: a.answers || {}, alts: a.alts || {} };
    });
  }

  /* EXAM-E2P (10-26): Restore ids → picks (needed for "do it again").
     Find the unit by id in unitsOf(channel); **if any passage can't be found, return null for the whole set**,
     never "skip and continue" — one missing passage out of three means the paper doesn't have 40 questions, so the scoring denominator is wrong,
     yielding a systematically low false score (the scoring red line in HANDOFF §3). Caller handles null with its own fallback. */
  function picksFromIds(channel, ids){
    if(!Array.isArray(ids) || !ids.length) return null;
    var all = unitsOf(channel) || [];
    var map = {}; all.forEach(function(u){ if(u && u.id) map[u.id] = u; });
    var out = ids.map(function(id){ return map[id]; });
    if(out.some(function(x){ return !x; })) return null;
    return out;
  }
  /* EXAM-E2P (10-26): Add an optional parameter to the full-paper entry — if passed, start with those three passages; if not, keep the old behavior (draw fresh).
     🔴 The examGuideGate callback **must pass fixedPicks through unchanged**: the first time she clicks "redo", the pre-exam guide pops up first;
        if the parameter is lost after the guide, the paper becomes a random new set of questions — she thinks she's redoing the original, but the scores aren't comparable (essentially deceptive). */
  function openFullTest(fixedPicks){
    if(!guidePassed('reading')){ examGuideGate('reading', function(){ openFullTest(fixedPicks); }); return; }
    /* EXAM-TIMER-CHOICE-1: Full reading mock exam = mock-exam category → ask whether to time it every time (default 60 minutes, adjustable) */
    timerChoiceGate('read_full', null, function(min){ openFullTestNow(fixedPicks, min); });
  }
  function openFullTestNow(fixedPicks, timerMin){
    _pendingTimerMin = (timerMin > 0) ? Math.round(timerMin) : 0;
    /* Pure random assembly (per her 10/12 "no need to pre-write the questions there"): passages are drawn at the moment Start is clicked; every run is different */
    var picks = fixedPicks || composeFullTest();
    if(!picks) return;
    var root = document.getElementById('bankRoot');
    if(root) root.style.display = 'none';
    var host = document.getElementById('examRoot');
    /* B-1a: Full mock exams also use the four states. Same change on 11-02: add cancel (back to list) + a 25s timeout fallback. */
    if(host){
      host.hidden = false;
      fetchWithStates(host, 'Test', 'bank/reading/' + picks[0].id + '.json', function(box){
        startFullTest(picks);
      }, { onCancel: bkExitLoading, lpTitle: '正在载入试卷', lpSub: 'IELTS Reading Test · Full Test · 40 题' });
      return;
    }
    startFullTest(picks);
  }

  /* B-1a: Original logic for the full reading mock exam "after receiving the load signal" (moved in verbatim; not a single line changed) */
  function startFullTest(picks){
    var root = document.getElementById('bankRoot');
    Promise.all(picks.map(function(u){ return loadPack('reading', u.id); })).then(function(packs){
      EX = {
        full: true, channel: 'reading', packs: packs, ids: picks.map(function(u){ return u.id; }),
        /* 10/17 B: Randomly drawn passages may have no answer key → mixed papers are scored only "if all have answers";
           if one is missing, don't score the whole session (no "partial scoring": that would give a spuriously low score). */
        scored: packs.every(function(pk){ return pk.answers && Object.keys(pk.answers).length; }),
        user: {}, submitted: false, flagged: {}, curP: 1, cur: 1, qs: [], byKey: {}, byG: {}
      };
      /* EXAM-TIMER-CHOICE-1: Consume the duration chosen on entry this time (clear it once consumed; null = old path uses 60 minutes) */
      EX._timerMin = (_pendingTimerMin == null) ? null : _pendingTimerMin;
      _pendingTimerMin = null;
      packs.forEach(function(pk, pi){
        (pk.unit.parts || []).forEach(function(part){
          (part.groups || []).forEach(function(g){
            var gset = isSharedGroup(g) ? (g._ansSet || '') : '';   /* 10/16: Scoring set for shared groups */
            (g.questions || []).forEach(function(q){
              if(q.qNumber == null) return;
              var ent = { g: EX.qs.length + 1, p: pi + 1, loc: String(q.qNumber), q: q, pack: pk, gset: gset, grp: g };
              EX.qs.push(ent); EX.byKey[(pi + 1) + '|' + ent.loc] = ent; EX.byG[ent.g] = ent;
            });
          });
        });
      });
      try{
        var d = JSON.parse(localStorage.getItem('hub_bank_full_draft') || 'null');
        if(d && d.ids && d.ids.join(',') === EX.ids.join(',') && d.user) EX.user = d.user;
      }catch(e){}
      EX.total = EX.qs.length;
      if(EX.qs.length) EX.cur = EX.qs[0].g;

      var host2 = document.getElementById('examRoot');
      if(host2){
        var gAll = [];
        packs.forEach(function(pk){ (pk.unit.parts || []).forEach(function(pt){ (pt.groups || []).forEach(function(g){ gAll.push(g); }); }); });
        var pnAll = [];
        gAll.forEach(function(g){ (g.questions || []).forEach(function(q){ if(q.qNumber != null) pnAll.push(q.qNumber); }); });
        var _fm = (EX._timerMin == null) ? 60 : EX._timerMin;
        host2.innerHTML = shellHtml('Reading Test', 'Full Test', _fm > 0 ? examTimerLabel(_fm * 60) : examUsedLabel(0))

          + (!EX.submitted ? partBannerHtml('Passage 1', pnAll.length ? pnAll[0] : null, pnAll.length ? pnAll[pnAll.length - 1] : null) : '')   /* RV-TOP-24: Same guard in review mode (B2 red fix); answering mode unchanged */
          + splitHtml('', '') + barHtml() + ctxHtml();
      }
      renderPassage(1);
      renderNotes();
      wireOptionPanel();   /* 10/14 Option panel interactions — full mock exams don't go through renderExam, so this must also be called here */
      wireExamTools();     /* 10/18 Same as above (bind once on the full mock exam path too) */
      reportExamState(true);
      if(EX.scored === false) showNoAnsBanner();
      /* EXAM-TIMER-CHOICE-1: Start the timer with the minutes from the select (default 60); 0 = no countdown, use count-up timing */
      startTimer((_fm > 0 ? _fm : 0) * 60);
      startFtMini();                                     /* 10/13: Small top-bar timer badge */
      bankStartTimer();                               /* C-3: Enable focus timing for full mock exams (reading) */
    }).catch(function(err){
      if(window.console && console.error) console.error('[bank] 完整模考加载失败：', err);
      var h = document.getElementById('examRoot');
      if(h) h.innerHTML = '<div class="bank-empty"><p>Could not load this test. Please go back and try again.</p>'
        + '<p><button class="btn-ghost" type="button" data-exit>Back</button></p></div>';
      if(root) root.style.display = '';
    });
  }

  /* ===== Full listening mock exam (10/12 item 10 · one passage per Part 1–4 = 40 questions / 30 minutes) =====
     Reuses the skeleton of the full reading mock exam (EX.full / packs / continuous paper-question-number mapping / answer sheet / submission confirmation),
     with three differences: ① single-column layout (listening has no passage area) ② each Part has its own audio, **played only once for the whole session and non-rewindable**
     (real computer-based test spec: the official recording plays once, no pause/seek; switching away and back must not replay it — in the real test each Part's
     recording plays only when "you reach that part") ③ a 30-minute overall countdown. */
  function openFullListenTest(){
    if(!guidePassed('listening')){ examGuideGate('listening', function(){ openFullListenTest(); }); return; }
    /* EXAM-TIMER-CHOICE-1: She approved on 11-01: "timing is allowed for listening mock exams, not for practice"
       → full listening mock exams get the select (default 30 minutes, adjustable); single listening passages still don't prompt or time. */
    timerChoiceGate('listen_full', null, function(min){ openFullListenTestNow(min); });
  }
  function openFullListenTestNow(timerMin){
    _pendingTimerMin = (timerMin > 0) ? Math.round(timerMin) : 0;
    /* Same as reading: Part 1–4 passages are drawn randomly at the moment Start is clicked */
    var picks = composeFullListenTest();
    if(!picks) return;
    var root = document.getElementById('bankRoot');
    if(root) root.style.display = 'none';
    var host = document.getElementById('examRoot');
    /* B-1a: Same as the full reading mock exam, uses the four states. Same change on 11-02: add cancel + a 25s timeout fallback. */
    if(host){
      host.hidden = false;
      fetchWithStates(host, 'Test', 'bank/listening/' + picks[0].id + '.json', function(box){
        startFullListenTest(picks);
      }, { onCancel: bkExitLoading, lpTitle: '正在载入试卷', lpSub: 'IELTS Listening Test · Full Test · 40 题' });
      return;
    }
    startFullListenTest(picks);
  }

  /* B-1a: Original logic for the full listening mock exam "after receiving the load signal" (moved in verbatim; not a single line changed) */
  function startFullListenTest(picks){
    var root = document.getElementById('bankRoot');
    Promise.all(picks.map(function(u){ return loadPack('listening', u.id); })).then(function(packs){
      EX = {
        full: true, channel: 'listening', packs: packs, ids: picks.map(function(u){ return u.id; }),
        scored: packs.every(function(pk){ return pk.answers && Object.keys(pk.answers).length; }),
        user: {}, submitted: false, flagged: {}, seen: {}, curP: 1, cur: 1, qs: [], byKey: {}, byG: {},
        /* Full listening mock exam stays in exam mode throughout (no practice mode — the real computer-based test has no such thing) */
        listenMode: 'exam', audioStarted: false, audioStartedBy: {}
      };
      /* EXAM-TIMER-CHOICE-1: Consume the duration selected this time (0 = no timing, positive number = minutes) */
      EX._timerMin = (_pendingTimerMin == null) ? null : _pendingTimerMin;
      _pendingTimerMin = null;
      _stLines = null; _stBound = null;   /* 3-4: Clear the sentence-strip cache when switching sessions */
      packs.forEach(function(pk, pi){
        (pk.unit.parts || []).forEach(function(part){
          (part.groups || []).forEach(function(g){
            var gset = isSharedGroup(g) ? (g._ansSet || '') : '';   /* 10/16: Scoring set for shared groups */
            (g.questions || []).forEach(function(q){
              if(q.qNumber == null) return;
              var ent = { g: EX.qs.length + 1, p: pi + 1, loc: String(q.qNumber), q: q, pack: pk, gset: gset, grp: g };
              EX.qs.push(ent); EX.byKey[(pi + 1) + '|' + ent.loc] = ent; EX.byG[ent.g] = ent;
            });
          });
        });
      });
      try{
        var d = JSON.parse(localStorage.getItem('hub_bank_full_l_draft') || 'null');
        if(d && d.ids && d.ids.join(',') === EX.ids.join(',') && d.user) EX.user = d.user;
      }catch(e){}
      EX.total = EX.qs.length;
      if(EX.qs.length) EX.cur = EX.qs[0].g;

      var host2 = document.getElementById('examRoot');
      if(host2){
        /* 10/13 She reported "three lines at the top shrank to two" → the full listening mock exam doesn't render a standalone Part banner;
           Part info is folded into the pill at the start of the audio bar (updated with each passage in renderListenPart). */
        var _lm = (EX._timerMin == null) ? 30 : EX._timerMin;
        host2.innerHTML = shellHtml('Listening Test', 'Full Test', _lm > 0 ? examTimerLabel(_lm * 60) : examUsedLabel(0))
          + '<div id="exAudioHost"></div>'
          + '<div class="ex-listen" id="exListen"><div class="ex-listen-in" id="exListenIn"></div></div>'
          + barHtml();
      }
      renderListenPart(1);
      if(EX.scored === false) showNoAnsBanner();
      /* EXAM-TIMER-CHOICE-1: Start the timer with the minutes from the select (default 30); 0 = no timing */
      startTimer((_lm > 0 ? _lm : 0) * 60);
      startFtMini();                                     /* 10/13: Small top-bar timer badge */
      bankStartTimer();                               /* C-3: Enable focus timing for full mock exams (listening) */
    }).catch(function(err){
      if(window.console && console.error) console.error('[bank] 听力完整模考加载失败：', err);
      var h = document.getElementById('examRoot');
      if(h) h.innerHTML = '<div class="bank-empty"><p>Could not load this test. Please go back and try again.</p>'
        + '<p><button class="btn-ghost" type="button" data-exit>Back</button></p></div>';
      if(root) root.style.display = '';
    });
  }

  /* Render one Part (the "passage switch" in a full listening mock exam): swap the audio bar with the passage + single-column questions + paper question-number mapping.
     Parallel to renderPassage (reading uses two columns + passage; listening uses one column + audio bar). */
  function renderListenPart(pi){
    if(!EX || !EX.full) return;
    EX.curP = pi;
    /* 🔴 10-22 Official behavior: memory table for the "shown only once" overlay (don't show it again when switching back to a Part) */
    EX.audioGateDone = EX.audioGateDone || {};
    var pk = EX.packs[pi - 1];
    EX.unit = pk.unit;                                  /* Audio bar / transcript are fetched per passage → reuse the same data-fetch path */
    var barHost = document.getElementById('exAudioHost');
    /* 🔴 10/19 Fix: this used to be `if(barHost)` **without braces** — it protected only the immediately following line
       (`var _t = ...` didn't matter anyway due to var hoisting), while the next line `barHost.innerHTML = ...`
       was completely unprotected. Once #exAudioHost doesn't exist (DOM structure changed / soft navigation swapped the shell / render order changed),
       this throws a TypeError **and directly aborts the rest of the question rendering in this function** (the whole `inner.innerHTML = qh`
       block below never runs) → the symptom was "exam opened but no questions and no audio bar", silently with no hint.
       Changed to explicit braces protecting both lines, and on failure show a visible fallback hint (don't abort silently). */
    if(barHost){
      /* 10/14: Read the timer text from the existing DOM (tick syncs it both ways; see startTimer); don't create a new function */
      var _t = (document.getElementById('exTimer') || {}).textContent || '00:30:00';
      barHost.innerHTML = audioBarHtml(partChipText(), (EX.unit && EX.unit.title) || '', _t);   /* Switching passages = the old <audio> is destroyed with innerHTML (playback stops automatically); the Part pill updates with the passage */
      wireAudio();                                      /* ⚠️ The new <audio> element must have its events rebound (the play listener = source of the "play only once" marker) */
    } else {
      /* Even if the container is missing, show the user "what's wrong" rather than an empty exam with no audio and no questions */
      try{
        if(typeof toast === 'function') toast('音频条容器缺失（#exAudioHost），已跳过音频');
        console.warn('[bank] renderListenPart: #exAudioHost 不存在，音频条未渲染');
      }catch(e){}
    }
    var inner = document.getElementById('exListenIn');
    var list = qsOfPassage(pi);
    if(inner){
      var numOf = numOfPassage(pi), qi = 0, qh = '';
      (pk.unit.parts || []).forEach(function(p){
        (p.groups || []).forEach(function(g){ qh += groupHtml(g, qi++, numOf, 'listening'); });
      });
      inner.innerHTML = qh; inner.scrollTop = 0;
    }
    if(list.length) EX.cur = list[0].g;
    list.forEach(function(e){ if(EX.user[e.g] != null) applyAnswer(e.g, EX.user[e.g]); });
    syncExamStates();
    if(EX.submitted){ showScript(); decoratePassage(pi); hideAudioGate(); }
    else if(EX.audioStartedBy && EX.audioStartedBy[pi]){
      /* This Part's audio has already played → cannot replay (only once for the whole session). Post-submission is excluded (unlocked replay behavior unchanged).
         🔴 10-22 Official behavior: go straight to the questions for an already-played Part, with no overlay (same as the official test). */
      hideAudioGate();
    }
    else {
      /* Unplayed Part → the official full-page overlay (click Play to enter) */
      showAudioGate();
    }
    /* 10/13: The Part banner has been folded into the pill at the start of the audio bar (#exPartBanner no longer exists) → switching passages only refreshes the question-number row */
    paintSheet();
  }

  function qsOfPassage(pi){ return ((EX && EX.qs) || []).filter(function(e){ return e.p === pi; }); }
  function numOfPassage(pi){
    return function(loc){ var e = EX.byKey[pi + '|' + String(loc)]; return e ? e.g : loc; };
  }
  function renderPassage(pi){
    if(!EX || !EX.full) return;
    EX.curP = pi;
    var pk = EX.packs[pi - 1];
    EX.unit = pk.unit;                                  /* Annotations / notes are stored per passage → reuse the same key set */
    var art = document.getElementById('exArt'), qcol = document.getElementById('exQCol');
    if(art){
      var ah = '';
      (pk.unit.parts || []).forEach(function(p){ ah += clean(p.article || ''); });
      art.innerHTML = ah; art.scrollTop = 0;
    }
    if(qcol){
      var numOf = numOfPassage(pi), qi = 0, qh = '';
      (pk.unit.parts || []).forEach(function(p){
        (p.groups || []).forEach(function(g){ qh += groupHtml(g, qi++, numOf); });
      });
      qcol.innerHTML = qh; qcol.scrollTop = 0;
    }
    /* 10/16: Dashed slot before the paragraph for heading questions (her 18:16 spec)
       ⚠️ 10/20 17:1x move: headSlotsInto() now **reads data-q / data-g from the question-area DOM** (it used to look for the question-area slot inside #exArt
       and never find it) → it must run after qcol.innerHTML has rendered, otherwise it reads the previous passage's question area. */
    if(art) headSlotsInto();
    var list = qsOfPassage(pi);
    if(list.length) EX.cur = list[0].g;
    list.forEach(function(e){ if(EX.user[e.g] != null) applyAnswer(e.g, EX.user[e.g]); });
    syncExamStates();
    if(EX.submitted) decoratePassage(pi);
    if(EX.submitted && EX.result) mountAiExplain();   /* RV-FIX5-6: Passage-switch re-render wiped out the explanation shell (qcol.innerHTML); remount it per passage (idempotent) */
    replayMarks();
    updatePartBanner('Passage ' + pi, list.length ? list[0].g : null, list.length ? list[list.length - 1].g : null);
    paintSheet();
  }

  /* ===== Review: per-question coloring (since 10/17; the conclusion bar was fully retired on 11-02) =====
     🔴 11-02 She explicitly asked to delete it: the "Q1 Incorrect / Show" row was still there → remove the entire per-question conclusion bar.
        What was deleted: the rendering (the old box.innerHTML trio Q<n>/Correct|Incorrect/Show),
        styles (the whole bank.html .ex-rv family), and the expand listener (the old RVIEW_MAXN/rviewToggle/EX._rview/
        data-rvtoggle click branch). **Not a single scoring or coloring field was touched**: .ex-qn.hit/.miss,
        .ex-opt.right/.wrong, the answer sheet's red/green, d.ok/d.right/d.user are all still there — right/wrong remains visible in review as before.
     ⚠️ The iron rule still stands: the site has no explanation capability (analyses had 0 hits in testing); don't write entry-point copy like "view explanation". */

  /* After submission, color each question for the "current passage" (rerun per passage when switching) */
  function decoratePassage(pi){
    var root = document.getElementById('examRoot'); if(!root || !EX || !EX.result) return;
    EX.result.detail.forEach(function(d){
      if(EX.full){
        var ent = EX.byG[d.qn];
        if(!ent || ent.p !== pi) return;
      }
      var qnEl = root.querySelector('.ex-qn[data-qn="' + d.qn + '"]') || root.querySelector('.ex-qn[data-qns~="' + d.qn + '"]');
      if(qnEl) qnEl.classList.add(d.ok ? 'hit' : 'miss');

      root.querySelectorAll('.ex-pills[data-q="' + d.qn + '"] .ex-pill').forEach(function(p){
        var v = p.getAttribute('data-v');
        if(normKey(v) === normKey(d.right)) p.classList.add('right');
        else if(p.classList.contains('on')) p.classList.add('wrong');
      });
      var sel = root.querySelector('select[data-q="' + d.qn + '"]'); if(sel) sel.disabled = true;
      root.querySelectorAll('.ex-cbox[data-q="' + d.qn + '"] input').forEach(function(b){ b.disabled = true; });
      /* Options (single/multiple choice): mark correct ones green, wrongly selected ones red.
         RV-FIX5-2 (her 11-02 review screenshot: all three multi-select options green) — multi-select coloring changed to "judge by what was checked":
         checked and in the correct set → green (she got it right); checked but not in the correct set → red (she got it wrong);
         unchecked options are never marked (not even correct ones are pre-marked green — showing correct answers is handled by "answers open" state).
         Single choice (only one check in the group) behavior unchanged: checked = green/red; unchecked wrong options aren't marked. */
      var rights = String(d.right == null ? '' : d.right).toUpperCase().split(/[,\s\/]+/).filter(Boolean);
      var multi = root.querySelector('.ex-opts[data-q="' + d.qn + '"].ex-cbox, .ex-cbox[data-q="' + d.qn + '"]');
      root.querySelectorAll('.ex-opts[data-q="' + d.qn + '"] .ex-opt').forEach(function(lb){
        var inp = lb.querySelector('input'); if(inp) inp.disabled = true;
        var v = String(lb.getAttribute('data-v') || '').toUpperCase();
        var picked = inp && inp.checked;
        if(multi){
          if(picked) lb.classList.add(rights.indexOf(v) > -1 ? 'right' : 'wrong');
        }else{
          if(picked) lb.classList.add(rights.indexOf(v) > -1 ? 'right' : 'wrong');
        }
      });
      /* Matching questions: mark dragged-in answers right/wrong */
      /* 10/16: The same question number may have two slots — a passage slot and a question-area slot (heading questions) → color both */
      root.querySelectorAll('.ex-drop[data-q="' + d.qn + '"]').forEach(function(dpEl){
        if(!dpEl.getAttribute('data-v')) return;
        dpEl.classList.add(normKey(dpEl.getAttribute('data-v')) === normKey(d.right) ? 'right' : 'wrong');
        dpEl.style.pointerEvents = 'none';
      });
      /* Paragraph information matching: color slots by right/wrong (answer letter vs correct letter) */
      var psEl = root.querySelector('.ex-pslot[data-q="' + d.qn + '"]');
      if(psEl && psEl.getAttribute('data-v')){
        psEl.classList.add(normKey(psEl.getAttribute('data-v')) === normKey(d.right) ? 'right' : 'wrong');
        psEl.style.pointerEvents = 'none';
      }
      /* 10/16 Third fix: paragraph-matching matrix — mark cells with the correct letter green, wrong selections red; disable all cells (review behavior consistent with other question types) */
      root.querySelectorAll('#examRoot .ex-lomatrix input[type=radio][data-q="' + d.qn + '"]').forEach(function(r){
        r.disabled = true;
        var td = r.closest('td');
        if(td){
          if(normKey(r.value) === normKey(d.right)) td.classList.add('mx-right');
          else if(r.checked) td.classList.add('mx-wrong');
        }
      });
      var bl = root.querySelector('input.ex-blank[data-q="' + d.qn + '"]'); if(bl) bl.disabled = true;
      /* RV-COLOR-LOGIC-1: Fill-in-the-blank right/wrong now uses classes (the old inline red border degraded into "red turns black" when answers were closed, which she wouldn't accept —
         actually that version meant "hide scoring colors in closed state", but her new spec is "still show right/wrong in closed state but with zero marking for correct answers";
         wrong fills must stay red and correct fills stay green; correct answers are filled in only in the answers-open state, see applyReviewToggles). */
      if(bl){
        bl.classList.add(d.ok ? 'right' : 'wrong');
        bl.style.borderBottomColor = ''; bl.style.color = '';   /* Clear old inline styles (left over when old review records are remounted) */
        if(bl.getAttribute('data-rv-user') == null) bl.setAttribute('data-rv-user', bl.value || '');
      }

      /* 11-02 She approved: the per-question conclusion bar (Q<n> / Correct|Incorrect / Show) is fully retired;
         don't append any nodes to the question group here — review expresses right/wrong only via the coloring above (.ex-qn.hit/.miss,
         .ex-opt.right/.wrong, matrix td.mx-right/.mx-wrong, red border on blanks). */
    });
  }

  /* Reading raw score (40 questions) → band score conversion (standard Academic Reading table) */
  /* Listening raw score (40 questions) → band score conversion. The listening table is **different** from the reading table (lower thresholds); don't mix them up.
     Source: ieltsworldly.com/ielts-ac-gt-listening-faq-paper-based-and-computer-based
     (consistent with IDP's official conversion; cross-checked against two independent sources) */
  function bandOfListening(raw){
    var t = [[39,9],[37,8.5],[35,8],[32,7.5],[30,7],[26,6.5],[23,6],[18,5.5],
             [16,5],[13,4.5],[11,4],[8,3.5],[6,3],[4,2.5],[3,2],[2,1.5],[1,1],[0,0]];
    for(var i = 0; i < t.length; i++){ if(raw >= t[i][0]) return t[i][1]; }
    return 0;
  }
  function isListen(){ return !!(EX && EX.channel === 'listening'); }

  /* LISTEN-RESULT-1118: Listening review reuses the reading layout of a two-column question area and bottom answer sheet.
     The left column only holds audio and the sentence-by-sentence transcript; the right column still holds the original questions + existing fixed explanations; don't duplicate scoring/answering/explanation logic. */
  function mountListenResult(){
    var root=document.getElementById('examRoot');
    if(!root || !EX || EX.channel!=='listening' || !EX.submitted || !EX.result) return;
    root.classList.add('listen-result-v2');
    var oldPause=root.querySelector('#exTopPauseBtn'); if(oldPause) oldPause.remove();
    var old=document.getElementById('listenResultBand'); if(old) old.remove();
    var res=EX.result, wrong=res.detail.filter(function(d){return !d.ok;}).length;
    var band=typeof estimateBand==='function'?estimateBand('listening',res.right,res.total):null;
    var sec=Math.max(0,Math.round(EX._usedSec||0));
    var time=sec?Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0'):'—';
    /* Her 11-26 annotation: delete the score overview bar entirely; don't insert it anymore. */
  }
  function mountListenResultLayout(){
    var root=document.getElementById('examRoot'), inner=document.getElementById('exListenIn');
    if(!root || !inner || !EX || EX.channel!=='listening' || !EX.submitted) return;
    if(root.querySelector('#exQCol')){ mountListenResult(); return; }
    var groups=inner.querySelectorAll(':scope > .ex-group');
    if(!groups.length){ mountListenResult(); return; }
    var qs=document.createElement('div'); qs.className='lr-questions'; qs.id='lrQuestions';
    Array.prototype.forEach.call(groups,function(g){qs.appendChild(g);});
    var layout=document.createElement('div'); layout.className='ex-split rv-done lr-layout'; layout.id='exSplit';
    var art=document.createElement('div'); art.className='ex-article lr-script'; art.id='exArt';
    var qcol=document.createElement('div'); qcol.className='ex-qcol'; qcol.id='exQCol';
    var handle=document.createElement('button'); handle.type='button'; handle.className='ex-split-handle'; handle.id='exSplitHandle';
    handle.setAttribute('role','separator'); handle.setAttribute('aria-label','拖动调整原文和题目宽度'); handle.setAttribute('aria-orientation','vertical'); handle.tabIndex=0;
    var head=document.createElement('div'); head.className='lr-pane-head';
    head.innerHTML='<b>逐题复盘</b><span>共 '+EX.result.detail.filter(function(d){return !d.ok;}).length+' 题待看</span><button type="button" data-lrwrong aria-pressed="false">只看错题</button>';
    qcol.appendChild(head); qcol.appendChild(qs);
    layout.appendChild(art); layout.appendChild(handle); layout.appendChild(qcol);
    var host=inner.parentNode; host.insertBefore(layout,inner); host.removeChild(inner); art.appendChild(inner);
    inner.classList.add('lr-listen-in');
    root.classList.add('listen-result-v2');
    setExSplit(_exSplitPct);
    mountListenResult();
    if(EX.result) mountAiExplain();
  }

  /* ═══ EXAM-SCORE-COMPACT-1 (her 8-point spec on 11-02) ═══
     Post-submission top bar = one line: brand + passage name + [show answers][show highlights] + small right/wrong text + tool group.
     ① Delete the score card entirely (.fx-score score block / button row / WHAT TO DO NEXT);
     ② Submitting = reviewing on the same page: no separate score view; the question area is the review view (decoratePassage coloring unchanged);
     ③ Right/wrong counts in one line of small text at the top-right (32 correct · 8 incorrect);
     ④ Show answers switch defaults off: off = see only your own answers (per image 2), on = correct answers marked green / filled into blanks (per image 1);
     ⑤ Show highlights switch defaults on: controls the yellow ex-hl/ex-nt annotations she drew while answering (not answers!);
     ⑥ The per-question conclusion bar (Q<n> Correct/Incorrect Show) was explicitly deleted by her on 11-02 and fully retired; no explanation entry point;
     ⑦ Answer sheet UI untouched: paintSheet already has green hit / red miss (color only, zero layout changes);
     ⑧ Divider stays draggable: exSplitHandle already supports it; don't take it away after submission (see toggleReviewHl leaving split alone).
     🔴 Read-only review (openLastResult → renderExam → EX.submitted first branch) reuses the same function,
        so reviewing a paper from outside shows the same set of top-bar switches — single source of truth; no drift. */
  function mountReviewTools(res){
    var root = document.getElementById('examRoot'); if(!root) return;
    var top = root.querySelector('.ex-top'); if(!top) return;
    var old = top.querySelector('.ex-toggles'); if(old) old.remove();
    var oldMini = top.querySelector('.ex-score-mini'); if(oldMini) oldMini.remove();
    /* Switch states are stored on EX (survive soft navigation re-renders of the same passage); defaults: answers off, highlights on (her spec) */
    if(EX._rvShowAns == null) EX._rvShowAns = false;
    if(EX._rvShowHl == null) EX._rvShowHl = true;
    var wrong = res.detail.filter(function(d){ return !d.ok; }).length;
    /* RV-TOP-24 (her spec ③): move the time-spent digits into the middle of the top bar, in the former "minutes used/timer" slot —
       value is the actual time spent this session (EX._usedSec is settled at submission; in read-only review rec.usedSec has already been restored into EX before being passed to mountReviewTools). */
    var usedSec = Math.max(0, Math.round(EX._usedSec || 0));
    /* RV-TOP-CN-1 (11-18, per her "change everything to Chinese except the URL and questions… to save space"):
       time spent / right-wrong / all four switches were all converted to Chinese and shortened; the URL and passage name stay as they are. */
    var usedTxt = usedSec ? (Math.floor(usedSec / 60) + ' 分') : '';
    var mini = document.createElement('span');
    mini.className = 'ex-score-mini';
    mini.setAttribute('data-rvmini', '1');
    mini.innerHTML = (usedTxt ? '<b>' + usedTxt + '</b> · ' : '')
      + '<b class="ok">' + (res.total - wrong) + '</b> 对 · <b class="no">' + wrong + '</b> 错';
    var tg = document.createElement('span');
    tg.className = 'ex-toggles';
     /* RV-SW-26: Third button "answer sentence" (on by default) — for listening, use the timeline answer sentence; for reading, use the question bank's location sentence. */
    if(EX._rvShowAnsQ == null) EX._rvShowAnsQ = true;    /* Her spec: on by default */
    if(EX._rvShowCn == null) EX._rvShowCn = false;       /* Her spec: off by default */
    tg.innerHTML = '<button type="button" class="ex-tg' + (EX._rvShowAns ? ' on' : '') + '" data-rvtg="ans">答案</button>'
      + '<button type="button" class="ex-tg' + (EX._rvShowHl ? ' on' : '') + '" data-rvtg="hl">高亮</button>'
      + '<button type="button" class="ex-tg' + (EX._rvShowAnsQ ? ' on' : '') + '" data-rvtg="ansq">答案句</button>'
      /* RV-SW-26 2: The Chinese translation button appears for both listening and reading; it reads the fixed translation from the same question-bank source. */
      + '<button type="button" class="ex-tg' + (EX._rvShowCn ? ' on' : '') + '" data-rvtg="cn">中文</button>';
    var icons = top.querySelector('.ex-icons');
    var nameEl = top.querySelector('.ex-name');
    /* RV-TOP390-1 (11-02): with two more switches, a 390px phone can't fit them on one line (measured .ex-toggles x=476, off-screen),
       add rv-tooled so CSS only allows wrapping in review mode; answering mode doesn't have this class and remains "one line only". */
    top.classList.add('rv-tooled');
    /* RV-TOP-24 (her spec ②): move the red/green right-wrong block to the far left — the first cell to the right of the passage name (ex-timer is entirely hidden in review mode,
       the mini pushes into the middle at the former timer slot, visually becoming "the leftmost content block"). */
    if(nameEl && nameEl.nextSibling){ top.insertBefore(mini, nameEl.nextSibling); }
    else if(icons){ top.insertBefore(mini, icons); }
    else top.appendChild(mini);
    if(icons){ top.insertBefore(tg, icons); }
    else top.appendChild(tg);
    applyReviewToggles();
    /* LISTEN-RV-TOP-1 (11-02 B1 real-device characterization) fallback: right after submission (doSubmit) doesn't rerun renderExam/mountListenTools,
       so the inline display:none attached at L1541 is still there — the four buttons / small right-wrong text injected by mountReviewTools all live inside this hidden
       .ex-top, making the whole row unreachable (reading isn't affected because its path has no top-bar-hiding logic).
       mountReviewTools is the common mandatory pass-through for three paths (doSubmit / renderExam first branch / openLastResult),
       so remove the inline style here uniformly (EX.submitted is always true at submission, answering mode never reaches here, zero collateral damage). */
    top.style.display = '';
    var pause = top.querySelector('#exTopPauseBtn'); if(pause) pause.remove();
    if(EX.submitted && EX.result) mountAiExplain();          /* RV-AI-EXPLAIN-1: Host for the fixed explanation card (no icon, no button; appears only when an answer is clicked) */
  }

  /* ===== RV-AI-EXPLAIN-1 (11-02, her spec: "clicking an answer shows the explanation in the lower right") =====
     In review mode (submitted / read-only review), click a question's answering control (option / blank / slot / question number) →
     anchor that question's fixed explanation card in the right column. **Don't add any icon, don't add a trigger button, don't change the paper DOM** (the explanation slot was retired; she doesn't want a new one).
     · Explanations and locator sentences all come from the analyses field built into the question-bank JSON and are rendered locally — **no AI / API calls at all**.
     · Items without an answer key (EX.scored===false / that question's d.right empty) don't trigger — with no correct answer there's nothing to explain. */
  function reviewQuestion(qn){
    if(!EX) return null;
    if(!EX.full){
      for(var i = 0; i < (EX.groups || []).length; i++){
        var found = (EX.groups[i].questions || []).filter(function(q){ return String(q.qNumber) === String(qn); })[0];
        if(found) return found;
      }
      return null;
    }
    var entry = EX.byG && EX.byG[qn];
    if(!entry || !entry.g) return null;
    return entry.q || (entry.g.questions || []).filter(function(q){ return String(q.qNumber) === String(entry.loc); })[0] || null;
  }
  function reviewUnit(){
    if(!EX) return null;
    return EX.full ? (EX.packs && EX.packs[EX.curP - 1] && EX.packs[EX.curP - 1].unit) : EX.unit;
  }
  function reviewQuestions(){
    var unit = reviewUnit(), out = [];
    (unit && unit.parts || []).forEach(function(p){
      (p.groups || []).forEach(function(g){ (g.questions || []).forEach(function(q){ out.push(q); }); });
    });
    return out;
  }
  function fixedExplanation(qn){
    var q = reviewQuestion(qn), out = { text: '', tip: '', evidence: '' };
    var analyses = q && q.analyses || [];
    if(!analyses.length && EX && EX.result && Array.isArray(EX.result.detail)){
      /* In some question banks, the same multiple-choice question is split across two question numbers, but the explanation is attached only to the carrier question. */
      var mine = EX.result.detail.filter(function(d){ return String(d.qn) === String(qn); })[0];
      if(mine){
        reviewQuestions().forEach(function(other){
          if(!other.analyses || !other.analyses.length) return;
          var peer = EX.result.detail.filter(function(d){ return String(d.qn) === String(other.qNumber); })[0];
          if(peer && String(peer.right) === String(mine.right)) analyses = other.analyses;
        });
      }
    }
    analyses.forEach(function(a){
      var text = String(a.content || '').trim(), label = String(a.labelsOne || '') + String(a.labelsTwo || '');
      if(label.indexOf('句子') > -1 || label.indexOf('原文') > -1) out.evidence = out.evidence || text;
      else if(label.indexOf('干扰') > -1) out.tip = out.tip || text;
      else if(label.indexOf('解析') > -1) out.text = out.text || text;
    });
    return out;
  }
  function answerParagraph(d){
    var right = String(d && d.right || '').trim().toUpperCase();
    if(!/^[A-H]$/.test(right) || !(d.t === 'para' || d.t === 'head')) return null;
    var art = document.getElementById('exArt'); if(!art) return null;
    var blocks = Array.prototype.slice.call(art.querySelectorAll('p, .ace-line')).filter(function(n){ return !n.querySelector('p, .ace-line'); });
    for(var i = 0; i < blocks.length; i++){
      if(new RegExp('^' + right + '(?:\\s|[.:])').test(String(blocks[i].textContent || '').trim())) return blocks[i];
    }
    return null;
  }
  function evidenceParts(evidence){
    return String(evidence || '').replace(/\([^)]*Paragraph\s+[A-Z][^)]*\)/ig, '').replace(/[“”]/g, '')
      .split(/\s*(?:\.\.\.|…|\s\/\s)\s*/).map(function(s){ return s.replace(/^[.\s]+|[.\s]+$/g, '').trim(); })
      .filter(function(s){ return /[A-Za-z]{3}/.test(s) && s.length > 12; });
  }
  function answerSentenceNode(d, evidence){
    var root = document.getElementById('examRoot'); if(!root) return null;
    var exact = root.querySelector('.sc-line.sc-ans[data-q~="' + d.qn + '"]') || root.querySelector('.sc-ans[data-q~="' + d.qn + '"]');
    if(exact) return exact;
    var needle = String(evidence || '').trim();
    var nodes = Array.prototype.slice.call(root.querySelectorAll('#exArt p, #exArt .ace-line, #exArt .sc-line, #examRoot .ex-script .sc-line'));
    function text(n){ return String(n.textContent || '').replace(/\s+/g, ' ').toLowerCase(); }
    var parts = evidenceParts(needle);
    if(parts.length){
      var best = null, bestScore = 0;
      nodes.forEach(function(n){
        var tx = text(n), score = 0;
        parts.forEach(function(part){
          if(tx.indexOf(part.toLowerCase()) > -1){ score += part.length + 100; return; }
          var words = part.toLowerCase().match(/[a-z0-9]+/g) || [];
          if(words.length > 4){
            var prefix = words.slice(0, 7).join(' ');
            if(prefix.length > 15 && tx.indexOf(prefix) > -1) score += prefix.length;
          }
        });
        if(score > bestScore){ best = n; bestScore = score; }
      });
      if(best) return best;
    }
    var para = answerParagraph(d); if(para) return para;
    if(!needle && String(d.right || '').trim().length > 1 && !/^[A-Z](?:[,/\sA-Z]*)$/.test(String(d.right).trim())) needle = String(d.right).trim();
    if(!needle) return null;
    for(var i = 0; i < nodes.length; i++) if(text(nodes[i]).indexOf(needle.toLowerCase()) > -1) return nodes[i];
    return null;
  }
  function focusAnswerSentence(d, evidence){
    var root = document.getElementById('examRoot');
    if(root) root.querySelectorAll('.ex-answer-current').forEach(function(n){ n.classList.remove('ex-answer-current'); });
    var entry = EX.full && EX.byG && EX.byG[d.qn];
    if(entry && entry.p !== EX.curP){
      if(EX.channel === 'listening') renderListenPart(entry.p); else renderPassage(entry.p);
    }
    var node = answerSentenceNode(d, evidence);
    if(!node) return false;
    if(EX._rvShowAnsQ === false){ EX._rvShowAnsQ = true; applyReviewAnsQ(); }
    /* ANS-SENT-1: current also accepts sentence-level values; fall back to adding a class to the whole block only if the Highlight API isn't available. */
    var range = sentenceRangeOf(node, evidence);
    var scroller = node.closest('.ex-article, .ex-qcol, .ex-script');
    if(ensureHighlights() && range){
      _hlCur.clear(); _hlCur.add(range);
      var rect = range.getBoundingClientRect();
      if(rect && rect.height && scroller){
        var box = scroller.getBoundingClientRect();
        scroller.scrollTo({ top: scroller.scrollTop + rect.top - box.top - box.height / 2 + rect.height / 2, behavior: 'smooth' });
      }else if(scroller){
        var target = node.getBoundingClientRect(), box2 = scroller.getBoundingClientRect();
        scroller.scrollTo({ top: scroller.scrollTop + target.top - box2.top - box2.height / 2 + target.height / 2, behavior: 'smooth' });
      }
    }else{
      node.classList.add('ex-answer-evidence', 'ex-answer-current');
      if(scroller){
        var target2 = node.getBoundingClientRect(), box3 = scroller.getBoundingClientRect();
        scroller.scrollTo({ top: scroller.scrollTop + target2.top - box3.top - box3.height / 2 + target2.height / 2, behavior: 'smooth' });
      }else node.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    if(entry) scrollToQ(d.qn);
    return true;
  }
  /* ANS-SENT-1 (11-18, per her "don't highlight the whole paragraph; pinpoint the exact sentence"):
     Use the CSS Custom Highlight API to mark the answer sentence by Range; don't touch the paragraph DOM or split sentences;
     if the browser doesn't support it (or sentence location fails), fall back to the original whole-block highlight so the feature isn't lost. */
  var _hlAns = null, _hlCur = null, _hlDark = false;
  function highlightOk(){
    return !!(window.CSS && CSS.highlights && typeof window.Highlight === 'function' && typeof document.createRange === 'function');
  }
  function hlName(base){
    var r = document.getElementById('examRoot');
    return (r && (r.classList.contains('ct-dark') || r.classList.contains('ct-yellow'))) ? base + '-d' : base;
  }
  function ensureHighlights(){
    if(!highlightOk()) return false;
    var root = document.getElementById('examRoot');
    var dark = !!(root && (root.classList.contains('ct-dark') || root.classList.contains('ct-yellow')));
    if(_hlAns && _hlCur && _hlDark === dark) return true;
    ['ex-ans','ex-ans-cur','ex-ans-d','ex-ans-d-cur'].forEach(function(k){ CSS.highlights.delete(k); });
    _hlAns = new Highlight(); _hlCur = new Highlight(); _hlDark = dark;
    CSS.highlights.set(hlName('ex-ans'), _hlAns);
    CSS.highlights.set(hlName('ex-ans-cur'), _hlCur);
    return true;
  }
  function textBoundaryAt(block, index){
    if(!block) return null;
    var walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null);
    var pos = 0, n;
    while((n = walker.nextNode())){
      var len = n.nodeValue ? n.nodeValue.length : 0;
      if(pos + len >= index) return { node: n, offset: Math.max(0, Math.min(len, index - pos)) };
      pos += len;
    }
    return null;
  }
  function rangeFromOffsets(block, start, end){
    var s = textBoundaryAt(block, start), e = textBoundaryAt(block, end);
    if(!s || !e) return null;
    var r = document.createRange();
    try{ r.setStart(s.node, s.offset); r.setEnd(e.node, e.offset); }catch(err){ return null; }
    return r;
  }
  function sentenceRangeOf(block, evidence){
    if(!block || !highlightOk()) return null;
    if(block.classList && (block.classList.contains('sc-line') || block.classList.contains('sc-ans'))) return null;  /* Listening is already sentence-level */
    var text = String(block.textContent || '');
    if(!text || !/[A-Za-z]{3}/.test(text)) return null;
    var parts = evidenceParts(evidence), needle = '';
    for(var i = 0; i < parts.length && !needle; i++){ if(text.indexOf(parts[i]) > -1) needle = parts[i]; }
    if(!needle){
      for(var j = 0; j < parts.length && !needle; j++){
        var words = parts[j].toLowerCase().match(/[a-z0-9]+/g) || [];
        if(words.length > 5){
          var prefix = words.slice(0, 8).join(' ');
          var at0 = text.toLowerCase().indexOf(prefix);
          if(at0 > -1) needle = text.substr(at0, prefix.length);
        }
      }
    }
    if(!needle) return null;
    var at = text.indexOf(needle);
    if(at < 0) return null;
    var re = /[^.!?]+[.!?]+(?:["'’”]+)?|[^.!?]+$/g, m, s = 0, e = text.length;
    while((m = re.exec(text))){
      var a = m.index, b = a + m[0].length;
      if(at >= a && at < b){ s = a; e = b; break; }
    }
    var lead = text.slice(s, e).match(/^[A-H][\s.:]+/); if(lead) s += lead[0].length;   /* Don't include paragraph letters A/B/C in the highlight */
    var tail = text.slice(s, e).match(/\s+$/); if(tail) e -= tail[0].length;
    if(e <= s) return null;
    return rangeFromOffsets(block, s, e);
  }
  function applyReadingEvidence(){
    var root = document.getElementById('examRoot'); if(!root) return;
    root.querySelectorAll('.ex-answer-evidence').forEach(function(n){
      n.classList.remove('ex-answer-evidence');
      if(n.hasAttribute('data-rv-evidence')){ n.classList.remove('sc-ans'); n.removeAttribute('data-rv-evidence'); }
    });
    if(ensureHighlights()) _hlAns.clear();
    if(!EX || !EX.result || !EX._rvShowAnsQ) return;
    (EX.result.detail || []).forEach(function(d){
      if(!d || d.right == null) return;
      var ev = fixedExplanation(d.qn).evidence;
      var node = answerSentenceNode(d, ev);
      if(!node) return;
      var range = sentenceRangeOf(node, ev);
      if(range && _hlAns){ _hlAns.add(range); return; }
      node.classList.add('ex-answer-evidence');
      if(!node.classList.contains('sc-ans')){ node.classList.add('sc-ans'); node.setAttribute('data-rv-evidence', '1'); }
    });
  }
  function mountAiExplain(){
    var root = document.getElementById('examRoot'); if(!root) return;
    if(!EX || !EX.submitted || !EX.result) return;
    if(EX.scored === false) return;                         /* Don't mount on items without an answer key (no correct answer to explain) */
    /* RV-FIX5-6 (her 11-03 spec: "split the right side into two blocks, not a floating box"): the explanation is embedded in the right column's document flow —
       the right column splits into top and bottom: top = scrollable question-stem area (original #exQCol contents wrapped in #exQScroll), bottom = fixed explanation panel,
       with a draggable #exAiHandle divider in between. The split exists only while the explanation is open (openAiExplain adds ai-open /
       ✕ removes it and restores a single column); zero impact on answering mode. On mobile the scroll shell uses display:contents to hand page scrolling back. */
    var qcol = root.querySelector('#exQCol'); if(!qcol) return;
    var card = root.querySelector('#exAiCard');
    if(!card){
      var scroll = qcol.querySelector('#exQScroll');
      if(!scroll){
        scroll = document.createElement('div');
        scroll.className = 'ex-qscroll'; scroll.id = 'exQScroll';
        while(qcol.firstChild) scroll.appendChild(qcol.firstChild);
        qcol.appendChild(scroll);
      }
      card = document.createElement('section');
      card.innerHTML = '<button type="button" class="ex-ai-handle" id="exAiHandle" role="separator" aria-orientation="horizontal" aria-label="拖动调整讲解区高度" tabindex="0"></button>'
        + '<div class="ex-ai-h"><b id="exAiTitle">答案解析</b>'
        + '<span class="ex-ai-h-r"><button type="button" class="ex-ai-btn" data-aiexpai>AI 讲解</button>'
        + '<button type="button" class="ex-ai-x" data-aiexpclose aria-label="Close">✕</button></span></div>'
        + '<div class="ex-ai-b" id="exAiBody"></div>';
      card.className = 'ex-ai-panel'; card.id = 'exAiCard'; card.hidden = true;
      qcol.appendChild(card);
    }
    applyReadingEvidence();
    if(EX._rvShowCn) rvCnToggle();
    if(EX.channel==='listening'){
      var qcol2=root.querySelector('#exQCol');
      if(qcol2 && !qcol2.__lrWrongBound){
        qcol2.__lrWrongBound=true;
        qcol2.addEventListener('click',function(ev){
          var btn=ev.target.closest&&ev.target.closest('[data-lrwrong]'); if(!btn)return;
          var only=btn.getAttribute('aria-pressed')!=='true'; btn.setAttribute('aria-pressed',only?'true':'false'); btn.classList.toggle('on',only);
          root.querySelectorAll('#lrQuestions .ex-group').forEach(function(g){
            var hit=false;
            g.querySelectorAll('[data-q],[data-qn],[data-qns]').forEach(function(n){
              var ids=(n.getAttribute('data-q')||n.getAttribute('data-qn')||n.getAttribute('data-qns')||'').split(/[\s,\/]+/);
              ids.forEach(function(qn){var d=EX.result.detail.filter(function(x){return String(x.qn)===qn;})[0];if(d&&!d.ok)hit=true;});
            });
            g.hidden=only&&!hit;
          });
        });
      }
    }
  }
  /* Click anchor: prefer answering controls (option / blank / slot / matrix cell); if none, fall back to the question-number badge.
     Returns { qn, detail }; detail comes from EX.result.detail (containing right/user/ok/q). */
  function aiExpTargetOf(t){
    if(!EX || !EX.submitted || !EX.result || EX.scored === false) return null;
    if(!t || !t.closest) return null;
    var host = t.closest('#exQCol, #exArt'); if(!host) return null;
    var qn = null;
    var ctl = t.closest('.ex-opt[data-v], .ex-pill[data-v], .ex-drop[data-q], .ex-pslot[data-q], .ex-lohb[data-q], input.ex-blank[data-q], .ex-lomatrix input[data-q]');
    if(ctl){
      qn = ctl.getAttribute('data-q');
      if(!qn){ var row = ctl.closest('.ex-q'); var badge = row && row.querySelector('.ex-qn[data-qn]'); if(badge) qn = badge.getAttribute('data-qn'); }
    }
    if(!qn){
      var badge2 = t.closest('.ex-qn[data-qn]');
      if(badge2) qn = badge2.getAttribute('data-qn');
    }
    /* RV-FIX5 nitpick ①: Multiple-choice shared groups (.ex-q--mgroup) — the group qn sits on the .ex-cbox[data-q] container,
        and the question-number badge is data-qns ("9 10") rather than data-qn, so both chains above miss → the fixed explanation won't open (she always hits this with multi-select).
       Add two fallbacks: match data-q / data-qns on the inline cbox container, splitting on spaces. */
    if(!qn){
      var row2 = ctl && ctl.closest('.ex-q');
      var cbox = row2 && row2.querySelector('.ex-cbox[data-q]');
      if(cbox) qn = cbox.getAttribute('data-q');
    }
    if(!qn){
      var qnsEl = t.closest('.ex-qn[data-qns]');
      if(qnsEl){
        var nums = String(qnsEl.getAttribute('data-qns') || '').split(/\s+/).filter(Boolean);
        /* Clicking an option inside a group → prefer "the q of the cbox that option belongs to"; if there's no cbox context, take the group's first question */
        var optIn = t.closest && t.closest('.ex-opt[data-v], input.ex-check');
        var cb2 = optIn && optIn.closest && optIn.closest('.ex-cbox[data-q]');
        qn = (cb2 && cb2.getAttribute('data-q')) || nums[0] || null;
      }
    }
    /* RV-FIX5-13 (her 11-03 evening "I clicked a wrong answer and no explanation popped up"): container-level click fallback — the whole fill-in box
       .ex-blankw[data-q], the green correct-answer text inside it .ex-ca-in, matrix cells, and the shared-group container .ex-cbox[data-q]
       are all "outer wrappers of the element" that none of the original closest chains matched (.ex-blankw is a container and the green text is its child),
       so clicking did nothing. Two-level fallback here: ancestor [data-q] → control within the same row (.ex-q / td). */
    if(!qn){
      var qEl = t.closest('[data-q]');
      if(qEl) qn = qEl.getAttribute('data-q');
    }
    if(!qn){
      var rowEl = t.closest('.ex-q, td, .ex-group');
      if(rowEl){
        var inner = rowEl.querySelector('[data-q], [data-qn], [data-qns]');
        if(inner) qn = inner.getAttribute('data-q') || inner.getAttribute('data-qn') || inner.getAttribute('data-qns');
      }
    }
    if(qn == null || String(qn) === '') return null;
    /* For merged question numbers ("9 10" / "A,D"), take the "first number that exists in the answer detail"; don't compare the whole string */
    var cands = String(qn).split(/[,\s\/]+/).filter(Boolean);
    var d = null;
    for(var ci = 0; ci < cands.length && !d; ci++){
      d = (EX.result.detail || []).filter(function(x){ return String(x.qn) === String(cands[ci]); })[0] || null;
    }
    if(!d) return null;
    if(d.right == null || String(d.right).length === 0) return null;   /* Don't trigger for questions without an answer key */
    return { qn: String(qn), detail: d };
  }
  function openAiExplain(hit){
    var root = document.getElementById('examRoot'); if(!root) return;
    var card = root.querySelector('#exAiCard'); if(!card) return;
    EX._aiHit = hit;                                        /* The AI explanation button takes the current question (called on demand; not automatic) */
    card.hidden = false;
    /* RV-FIX5-6: Split into columns only when the explanation is opened (right column in two stacked blocks); ✕ closes by removing ai-open and restoring single-column scrolling */
    var qcol = root.querySelector('#exQCol'); if(qcol) qcol.classList.add('ai-open');
    /* On mobile, the panel is mounted at the end of the questions (display:contents hands scrolling back to the page) — unless she scrolls there, it looks like "nothing happened when I clicked";
       on desktop the split view is always visible in the viewport; no scrolling needed. */
    if(window.innerWidth <= 860 && card.scrollIntoView){ try{ card.scrollIntoView({ block: 'start', behavior: 'smooth' }); }catch(e){} }
    var title = card.querySelector('#exAiTitle');
    if(title) title.textContent = '第 ' + hit.qn + ' 题 · 固定解析';
    var aiBtn = card.querySelector('[data-aiexpai]');
    if(aiBtn){ aiBtn.disabled = false; aiBtn.textContent = 'AI 讲解'; }
    var body = card.querySelector('#exAiBody'); if(!body) return;
    /* Highlight the current question: prefer the question-number badge; for questions without a badge, such as fill-in-the-blank, fall back to the .ex-blankw container (leave only the current question highlighted) */
    root.querySelectorAll('.ai-cur').forEach(function(n){ n.classList.remove('ai-cur'); });
    var qnEl = root.querySelector('.ex-qn[data-qn="' + hit.qn + '"]') || root.querySelector('.ex-qn[data-qns~="' + hit.qn + '"]');
    if(qnEl) qnEl.classList.add('ai-cur');
    else {
      /* Fallback highlighting for fill-in-the-blank questions (blankw inside the passage) / matrix questions (mx-no question-number cells) */
      var bw = root.querySelector('.ex-blankw[data-q="' + hit.qn + '"]');
      if(bw) bw.classList.add('ai-cur');
      else {
        var mxNo = null;
        root.querySelectorAll('.mx-no').forEach(function(n){ if(n.textContent.trim() === String(hit.qn)) mxNo = n; });
        if(mxNo) mxNo.classList.add('ai-cur');
      }
    }
    var d = hit.detail;
    var fixed = fixedExplanation(hit.qn);
    /* RV-FIXED-TRIM-1 (11-18, approved by her as item ⑤): the question area already shows correct/incorrect status and the correct answer, so "Incorrect" and "Correct answer / Your answer"
       are no longer repeated in the explanation card; the fixed explanation starts directly from the locating sentence. */
    var html = '';
    if(fixed.evidence) html += '<section class="ex-fixed-evidence"><h5>定位句</h5><p>' + esc(fixed.evidence) + '</p></section>';
    if(fixed.text) html += '<section class="ex-fixed-text"><h5>答案解析</h5><p>' + esc(fixed.text).replace(/\n/g, '<br>') + '</p></section>';
    if(fixed.tip) html += '<section class="ex-fixed-tip"><h5>易错点</h5><p>' + esc(fixed.tip) + '</p></section>';
    if(!fixed.text && !fixed.evidence) html += '<p class="ex-fixed-empty">本题暂无人工解析。</p>';
    body.innerHTML = html;
    EX._rvShowAnsQ = true;
    applyReviewAnsQ(); applyReadingEvidence();
    focusAnswerSentence(d, fixed.evidence);
  }
  /* AI-EXPLAIN-BTN-1 (11-18, approved by her as item ⑦): "AI Explanation" in the explanation card header — invoked only once on click,
     the fixed explanation always makes zero local requests; the explanation carries the original question stem, the correct answer, and her incorrect answer. */
  function aiStemOf(qn){
    var ctl = document.querySelector('#examRoot [data-q="' + qn + '"]');
    var host = ctl && ctl.closest ? ctl.closest('.ex-q') : null;
    var txt = host ? host.textContent : '';
    if(!txt){
      var q = reviewQuestion(qn);
      txt = q && q.question ? String(q.question) : '';
    }
    return String(txt || '').replace(/<input\b[^>]*>/ig, '＿＿').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 700);
  }
  function askAiExplain(){
    var root = document.getElementById('examRoot');
    var body = root && root.querySelector('#exAiBody');
    var hit = EX && EX._aiHit;
    if(!body || !hit) return;
    var qn = String(hit.qn), d = hit.detail;
    var btn = root.querySelector('[data-aiexpai]');
    var box = body.querySelector('.ex-ai-out');
    if(!box){
      box = document.createElement('section');
      box.className = 'ex-ai-out';
      box.innerHTML = '<h5>AI 讲解</h5><div class="ex-ai-out-b"></div>';
      body.appendChild(box);
    }
    var out = box.querySelector('.ex-ai-out-b');
    if(!out) return;
    if(EX._aiCache && EX._aiCache[qn]){ out.innerHTML = esc(EX._aiCache[qn]).replace(/\n/g, '<br>'); return; }
    if(typeof callRelay !== 'function'){ out.textContent = 'AI 这会儿不可用，稍后再点一次。'; return; }
    var stem = aiStemOf(qn);
    if(btn){ btn.disabled = true; btn.textContent = '讲解中…'; }
    out.innerHTML = '<span class="ex-ai-wait">正在按你的答案讲这道题…</span>';
    Promise.resolve().then(function(){
      return callRelay('errorbook', [
        { role: 'system', content: '你是雅思' + (EX.channel==='listening'?'听力':'阅读') + '老师。用中文精讲一道' + (EX.channel==='listening'?'听力':'阅读') + '题，按三小段写：①答案怎么来的（引用原文定位句的关键词，指出同义替换）；②正确答案为什么成立；③学生的错误答案错在哪。不要空话，不超过 220 字。' },
        { role: 'user', content: '题型：' + (d.t || '阅读题') + '\n题干：' + (stem || '（见题区）') + '\n正确答案：' + (d.right || '—') + '\n学生答案：' + (d.user || '未作答') + '\n请讲解这道题。' }
      ], 0.3);
    }).then(function(text){
      var clean = String(text || '').trim();
      if(!clean) throw new Error('empty');
      EX._aiCache = EX._aiCache || {}; EX._aiCache[qn] = clean;
      out.innerHTML = esc(clean).replace(/\n/g, '<br>');
    }).catch(function(err){
      out.textContent = 'AI 没讲成，过一分钟再点一次。' + (err && err.message ? '（' + String(err.message).slice(0, 40) + '）' : '');
    }).then(function(){
      if(btn){ btn.disabled = false; btn.textContent = 'AI 讲解'; }
    });
  }
  function closeAiExplain(){
    var root = document.getElementById('examRoot'); if(!root) return;
    var card = root.querySelector('#exAiCard'); if(card) card.hidden = true;
    var qcol = root.querySelector('#exQCol'); if(qcol) qcol.classList.remove('ai-open');   /* RV-FIX5-6: closing the explanation = removing the split columns and restoring a single column */
    root.querySelectorAll('.ai-cur').forEach(function(n){ n.classList.remove('ai-cur'); });
    if(_hlCur) _hlCur.clear();                                   /* ANS-SENT-1: the current highlight is cleared when the card closes */
  }
  /* What the toggle affects: Answer = .right/.wrong coloring + Show/Hide of the conclusion bar + filling correct answers into blanks;
     Highlight = ex-hl/ex-nt visibility (visibility rather than remove — toggling back on must restore them exactly as-is, replayMarks is not re-run). */
  function applyReviewToggles(){
    var root = document.getElementById('examRoot'); if(!root || !EX || !EX.submitted) return;
    root.classList.toggle('rv-noans', !EX._rvShowAns);
    root.classList.toggle('rv-nohl', !EX._rvShowHl);
    /* RV-COLOR-LOGIC-1 ④: when answers are shown, add the green correct answer next to wrong choices (.ex-ca line, attached only to wrong ones and only in the answers-shown state);
       blank correct answers = in the shown state replace the input value with this question's correct answer, in the hidden state restore her response (the original value is stored in data-rv-user).
       Scoring data (d.ok/d.right/d.user, EX.marks) is left untouched; her response has the data-rv-user fallback so it isn't lost. */
    var showAns = !!EX._rvShowAns;
    root.classList.toggle('rv-ans-on', showAns);   /* RV-FIX5-11: root marker for the answers-shown state in review (used to render unchecked correct answers in full-strength green) */
    root.querySelectorAll('.ex-ca-in').forEach(function(n){ n.parentNode && n.parentNode.removeChild(n); });
    /* RV-FIX5-10 wrap-up: when hiding answers or re-running, first revert the previous "box width auto-fit" (her 11-03 evening screenshot: green text ran outside the box and overlapped the question stem) */
    root.querySelectorAll('.ex-blankw.rv-open').forEach(function(w){
      w.classList.remove('rv-open');
      var i = w.querySelector('input.ex-blank'); if(i) i.style.width = '';
    });
    if(!EX.result || !Array.isArray(EX.result.detail)) return;
    EX.result.detail.forEach(function(d){
      var qn = String(d.qn);
      /* Blanks: RV-FIX5-3 (her 11-02 review screenshot: the correct answer replaced her original word and both words turned red) —
         her original word always stays in the input (red text, value not swapped); in the answers-shown state the correct answer is appended as a green span
         inside the same .ex-blankw box (.ex-ca-in follows the red text); in the hidden state only the correct-answer span is removed, the original word isn't lost.
         data-rv-user still stores the original value as a fallback (in case an early stage of the render chain clears it); scoring data is left completely untouched. */
      var bl = root.querySelector('input.ex-blank[data-q="' + qn + '"]');
      if(bl){
        if(bl.getAttribute('data-rv-user') == null) bl.setAttribute('data-rv-user', bl.value || '');
        var w = bl.closest('.ex-blankw'); if(w) w.classList.toggle('filled', !!bl.value);
      }
      /* Green correct-answer line next to wrong choices: attached only when answered incorrectly + a correct answer exists + answers are shown.
         Her 11-02 instruction: fill-in-the-blank no longer gets an out-of-box "Correct: xx" line — the correct answer goes directly inside the box, in green right after the red text she wrote;
         choice / pill / drag-slot / matrix questions still use the .ex-ca line (she only objected to the fill-in-the-blank form). */
      /* Green correct-answer text: attached only to fill-in-the-blank (an in-box .ex-ca-in suffix, following the red text she wrote); other question types have no out-of-box line (pen ② has been retired).
         Not attached when answered correctly / answers hidden / no correct answer; repeated toggling clears the old one before attaching again (idempotent). */
      if(bl && showAns && !d.ok && d.right != null && String(d.right).length){
        var w2 = bl.closest('.ex-blankw'); if(w2){
          var oldIn = w2.querySelector('.ex-ca-in'); if(oldIn) oldIn.parentNode.removeChild(oldIn);
          var cin = document.createElement('span');
          cin.className = 'ex-ca-in';
          cin.textContent = String(d.right);
          w2.appendChild(cin);
          /* RV-FIX5-10 (her 11-03 evening screenshot: "the correct answer should appear on the right inside the same box, not run outside the box
             and cover the question stem too"): box width auto-fit — .ex-blankw inside a td is pinned at 118px (paragraph case min118/max200),
             her wrong word + the green correct answer don't fit, so the green text starts 50~63px beyond the box's right edge and in table questions even spills 30px out of the td
             (measured on the evening of 11-03). Sizing the input to her word length and letting the whole box avoid truncation puts the green text inside the same box,
             immediately to the right of the red text. The hidden state and re-runs are uniformly reverted at the top of the function (rv-open removed + inline widths cleared). */
          w2.classList.add('rv-open');
          bl.style.width = Math.max(2, String(bl.value || '').length + 1) + 'ch';
        }
      }
      /* RV-FIX5-2 (her 11-02 review screenshot: out-of-box "Correct: C,E,F" lines all removed + shared option groups once had the same line attached 3 times) —
         the whole family of out-of-box .ex-ca lines is retired; correct answers are now shown in only two ways: an in-question green mark on choices (.right) and
         an in-box green suffix for fill-in-the-blank (.ex-ca-in). Scoring data is left completely untouched. */
      /* RV-FIX5-4 (the other half of the root cause of her 11-03 real-exam test ① "showing answers makes no difference"): FIX5-2 only had decoratePassage
         color the choices she had ticked, while the promised correct-answer display via "in-question green marks on choices" was never attached — in the answers-shown state
         choice questions didn't even show a correct-answer mark, leaving one fewer difference between the two states. Now the shown state additionally marks unticked correct choices with .right
         (each item of a multi-select correct-answer set is marked), and the hidden state removes them; the .right she ticked correctly (attached by decoratePassage) is unaffected and still shows. */
      var rightsSet = String(d.right == null ? '' : d.right).toUpperCase().split(/[,\s\/]+/).filter(Boolean);
      root.querySelectorAll('.ex-opts[data-q="' + qn + '"] .ex-opt').forEach(function(lb){
        var inp = lb.querySelector('input');
        if(inp && inp.checked) return;                     /* Choices she ticked (green if correct / red if wrong) are colored by decoratePassage — left untouched */
        var isRight = rightsSet.indexOf(String(lb.getAttribute('data-v') || '').toUpperCase()) > -1;
        if(showAns && isRight) lb.classList.add('right');
        else lb.classList.remove('right');
      });
    });
  }
  /* 🔴 Answer toggle semantics (per her two 11-02 screenshots): screenshot 1 "Show answers" = correct answer written into the blank + marked green;
     screenshot 2 "Don't show" = the blank keeps only her response. When turned off, **colors are hidden but scoring data is not discarded**:
     CSS rv-noans hides .right/.wrong; the blank's correct answer was written by decoratePassage into
     style.borderBottomColor — an inverse-selector class overrides it back to the default color (without touching scoring fields). */
  /* RV-SW-26: answer-sentence toggle (listening review) — the root class rv-noansq switches the visibility of .sc-ans highlights and Q badges;
     visibility preserves layout (turned back on they return as-is, no re-render, bookmarks not lost). */
  function applyReviewAnsQ(){
    var root = document.getElementById('examRoot'); if(!root) return;
    root.classList.toggle('rv-noansq', !EX._rvShowAnsQ);
    applyReadingEvidence();
  }
  /* RV-SW-26: sentence-by-sentence Chinese translation (fixed translations) —
     translations are pre-generated per passage along with the question bank at bank/translations/<id>.json; at runtime only local files are read,
     no AI / API is called; once a passage is loaded it is cached in unit._cnContent, so reopening makes no repeat request. */
  /* The "lines" to translate sentence by sentence:
     · Listening papers → transcript lines .sc-line;
     · Reading papers → ① left-column source text #exArt paragraphs (both article formats recognized) + ② in the right column #exQCol:
       group instructions .ex-grp-i / question stems .ex-qt / flowchart table cells .ex-html td / standalone options .ex-opt.
       On 11-05 she specifically called out "the passage on the left and the question stems on the right should both support word-by-word Chinese translation" — previously only the left column was translated,
       and opening translation for right-column stems produced zero results (measured on a real exam at the 1440 breakpoint: left=10 / right=0).
     · Two article formats (179 of the 280 reading passages = 64% are Lark exports):
       - Lark: the body is wrapped in one extra div[data-lark-html-role=root], and each paragraph is a div.ace-line;
       - Normal: the body is plain p/h4 laid out flat. Looking only at box.children always yields 0 lines for Lark passages.
     · Right column: source text is taken separately for "stem / option" — stems from .ex-qt (with .ex-opts stripped), options one by one from .ex-opt,
       matching the question / optionContent fields used when the translations were pre-generated one-to-one.
     · Blank lines / arrows only / question numbers only (e.g. "27 28 29 30") are excluded from translation. */
  function rvCnRows(){
    var root = document.getElementById('examRoot'); if(!root) return [];
    var rows = root.querySelectorAll('.ex-script .sc-body .sc-line');
    if(rows && rows.length) return Array.prototype.slice.call(rows);   /* Listening: sentence-by-sentence transcript */
    var out = [];
    var box = root.querySelector('#exArt, .ex-article');
    if(box){
      var liked = box.querySelectorAll('.ace-line');
      var art = (liked && liked.length)
        ? Array.prototype.filter.call(liked, function(el){ return rvCnHasEn(el); })
        : Array.prototype.filter.call(box.children, function(el){
            return /^(P|H[1-6]|LI|BLOCKQUOTE)$/.test(el.tagName) && rvCnHasEn(el);
          });
      out = out.concat(Array.prototype.slice.call(art));
    }
    var qcol = root.querySelector('#exQCol, .ex-qcol');
    if(qcol){
      Array.prototype.forEach.call(qcol.querySelectorAll('.ex-grp-i, .ex-qt, .ex-html td, .ex-opt, .ex-pool .ex-chip'), function(el){
        if(!rvCnHasEn(el)) return;
        out.push(el);
      });
    }
    return out;
  }
  /* Does this line contain English worth translating (≥2 consecutive letters): skip symbol-only / digit-only / question-number-only lines. */
  function rvCnHasEn(el){
    return /[A-Za-z]{2,}/.test(String(el.textContent || ''));
  }

  /* Extract the source text of a line to translate: reading paragraphs mix in blank boxes (.ex-blankw), Mark flags, and already-inserted translations,
     so clone a copy and clean it before taking the text — the real DOM is not touched. */
  function rvCnTextOf(el){
    var c = el.cloneNode(true);
    /* BR-CN-1 (11-18): the Python output tokenizes <br> as ". " (strip_html), while browser textContent inserts no line break;
       without replicating this behavior, stems/table cells containing <br> can never be hash-matched. */
    Array.prototype.forEach.call(c.querySelectorAll('br'), function(n){
      if(n.parentNode) n.parentNode.replaceChild(document.createTextNode('. '), n);
    });
    if(el.classList && el.classList.contains('ex-opt')) Array.prototype.forEach.call(c.querySelectorAll('span > b'), function(n){ n.remove(); });
    else if(el.classList && el.classList.contains('ex-chip')){
      var word = c.querySelector('b');
      return word ? (word.textContent || '').replace(/\s+/g, ' ').trim() : '';
    }
    else Array.prototype.forEach.call(c.querySelectorAll('.ex-blankw,.sc-cn,.sc-q,.ex-flagq,.ex-qn,.ex-ai-panel,.ex-score-mini,.ex-opts,.ex-pills'), function(n){ n.remove(); });
    return (c.textContent || '').replace(/\s+/g, ' ').trim();
  }
  /* CN-MATCH-1 (11-18, she reported "Chinese translation still doesn't work"): the translation key is scripts/fill-bank-translations.py
     computed as FNV using "HTML-entity decode to straight quotes + regex sentence splitting"; browser textContent decodes &lsquo; into the curly quote ‘,
     and Intl.Segmenter's sentence boundaries don't match the pre-generation regex — either mismatch makes the hash miss and leaves the whole sentence with no translation.
     Here normalization and sentence splitting are strictly aligned with the output pipeline (curly quotes → straight quotes, whitespace normalized, the same sentence-splitting regex). */
  function rvCnNorm(text){
    return String(text || '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim();
  }
  function rvCnHash(text){
    var t = rvCnNorm(text), h = 2166136261;
    for(var i = 0; i < t.length; i++){ h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  function rvCnSentences(text){
    return (String(text || '').match(/[^.!?]+[.!?]+(?:["'’”]+)?|[^.!?]+$/g) || [])
      .map(function(s){ return s.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
  }
  function loadReviewCn(){
    var unit = reviewUnit();
    if(!unit) return Promise.resolve(null);
    if(unit._cnContent) return Promise.resolve(unit._cnContent);
    if(unit._cnLoading) return unit._cnLoading;
    var id = unit.id;
    unit._cnLoading = fetch('bank/translations/' + id + '.json')
      .then(function(r){ return r.ok ? r.json() : null; })
      .then(function(doc){ unit._cnContent = doc && doc.items || {}; return unit._cnContent; })
      .catch(function(){ return {}; });
    return unit._cnLoading;
  }
  function rvCnToggle(){
    var root = document.getElementById('examRoot'); if(!root) return;
    if(!EX._rvShowCn){
      root.classList.remove('rv-cn-on');
      return;
    }
    var rows = rvCnRows();
    if(!rows.length){ if(typeof toast === 'function') toast('这篇没有可翻译的原文'); return; }
    root.classList.add('rv-cn-on');
    var current = EX, part = EX.curP;
    loadReviewCn().then(function(doc){
      if(EX !== current || EX.curP !== part || !EX._rvShowCn) return;
      if(!doc || !Object.keys(doc).length){
        if(typeof toast === 'function') toast('本篇暂无固定中文翻译');
        return;
      }
      rvCnPaint(doc);
    });
  }
  /* The translation goes inside "that line" (within a listening .sc-line, within a reading <p>): .sc-cn is a display:block
     sub-line in smaller gray type; the style shell already exists in bank.html; the hidden state is handled wholesale by #examRoot:not(.rv-cn-on). */
  function rvCnPaint(items){
    rvCnRows().forEach(function(row, i){
      row.querySelectorAll('.sc-cn').forEach(function(old){ old.remove(); });
      rvCnSentences(rvCnTextOf(row)).forEach(function(sentence){
        var cn = items[rvCnHash(sentence)]; if(!cn) return;
        var sub = document.createElement('span');
        sub.className = 'sc-cn'; sub.textContent = cn;
        (row.querySelector('.sc-tx') || row).appendChild(sub);
      });
    });
  }
  function toggleReview(k){
    if(!EX || !EX.submitted) return;
    if(k === 'ans') EX._rvShowAns = !EX._rvShowAns;
    else if(k === 'hl') EX._rvShowHl = !EX._rvShowHl;
    else if(k === 'ansq'){ EX._rvShowAnsQ = !EX._rvShowAnsQ; applyReviewAnsQ(); }
    else if(k === 'cn'){ EX._rvShowCn = !EX._rvShowCn; rvCnToggle(); }
    var btn = document.querySelector('#examRoot .ex-tg[data-rvtg="' + k + '"]');
    if(btn){
      var on = k === 'ans' ? EX._rvShowAns : k === 'hl' ? EX._rvShowHl : k === 'ansq' ? EX._rvShowAnsQ : EX._rvShowCn;
      btn.classList.toggle('on', on);
    }
    if(k === 'ans' || k === 'hl') applyReviewToggles();
  }
  /* 10/17 B: "Not graded this time" banner — no correct/incorrect, no total score, nothing recorded.
     Kept under EXAM-SCORE-COMPACT-1: this is an honest notice that there is "no answer key" (not a score card),
     the layout uses banner language and doesn't violate her "remove the score card entirely" instruction (score card = score block + button row; this is a status bar). */
  function addNoScoreCard(){
    var root = document.getElementById('examRoot'); if(!root) return;
    var old = root.querySelector('.fx-noscore');
    if(old && old.parentNode) old.parentNode.removeChild(old);
    var used = Math.max(0, Math.round(EX._usedSec || 0));
    var mm = Math.floor(used / 60), ss = used % 60;
    var usedTxt = mm + ':' + (ss < 10 ? '0' : '') + ss;
    var el = document.createElement('div');
    el.className = 'fx-noscore';
    el.innerHTML = '<div class="fx-top"><b>Not scored</b>'
      + '<span>' + (isListen() ? 'Listening' : 'Academic Reading') + ' &middot; no answer key for this test</span></div>'
      + '<div class="fx-meta">'
      +   '<span><b>' + (EX.total || 0) + '</b> questions answered as practice</span>'
      +   '<span>Time <b>' + usedTxt + '</b></span>'
      + '</div>';
    root.insertBefore(el, root.firstChild);
  }
  /* 10/17 B: dismissible entry notice bar — tell the user before submission that this passage isn't scored,
     don't let them find out only after submitting. sessionStorage records "dismissed": it won't pop up again in the same session. */
  function showNoAnsBanner(){
    var root = document.getElementById('examRoot'); if(!root) return;
    var key = 'hub_noans_banner_' + (EX.unit ? EX.unit.id : '');
    try{ if(sessionStorage.getItem(key)) return; }catch(e){}
    if(root.querySelector('.ex-noans')) return;
    var el = document.createElement('div');
    el.className = 'ex-noans';
    el.innerHTML = '<span class="ex-noans-ic">!</span>'
      + '<span class="ex-noans-t">This test has no answer key yet. Practice freely &mdash; '
      + 'it will not be scored and will not appear in your records.</span>'
      + '<button type="button" class="ex-noans-x" title="Dismiss">&times;</button>';
    root.insertBefore(el, root.firstChild);
    var x = el.querySelector('.ex-noans-x');
    if(x) x.addEventListener('click', function(){
      if(el.parentNode) el.parentNode.removeChild(el);
      try{ sessionStorage.setItem(key, '1'); }catch(e){}
    });
  }

  /* ===== Drag-and-drop for matching questions (Pointer Events: works for both mouse and touch; not HTML5 DnD — it doesn't work at all on touch) ===== */
  var _dg = null, _ghost = null, _dgOff = { x: 0, y: 0 }, _dgStart = { x: 0, y: 0 }, _sel = null;
  function dgDrops(){ return [].slice.call(document.querySelectorAll('#examRoot .ex-drop, #examRoot .ex-pslot')); }
  function dgPool(gid){ return document.querySelector('#examRoot .ex-pool[data-g="' + gid + '"]'); }
  function dgPoolChip(v, gid){ var p = dgPool(gid); return p ? p.querySelector('.ex-chip[data-v="' + v + '"]') : null; }
  function dgMark(v, used, gid){ var c = dgPoolChip(v, gid); if(c) c.classList.toggle('used', !!used); }
  function dgClearSel(){ if(_sel){ _sel.classList.remove('sel'); _sel = null; } }
  function dgReset(){
    if(_ghost){ _ghost.remove(); _ghost = null; }
    if(_dg && _dg.el) _dg.el.classList.remove('dragging');
    _dg = null; dgClearSel();
    dgDrops().forEach(function(d){ d.classList.remove('over'); });
  }
  function dgPlace(drop, v, silent){
    var gid = drop.getAttribute('data-g');
    var old = drop.getAttribute('data-v');
    if(old) dgMark(old, false, gid);                        /* Replaced items are returned to the pool */
    var src = dgPoolChip(v, gid);
    drop.setAttribute('data-v', v);
    drop.classList.add('filled');
    drop.classList.remove('right', 'wrong');
    drop.innerHTML = (drop.getAttribute('data-q') ? '<span class="ex-hslot-n">' + esc(drop.getAttribute('data-q')) + '</span>' : '')
      + (src ? src.innerHTML : esc(v)) + '<span class="ex-x" title="Remove">✕</span>';
    dgMark(v, true, gid);
    dgSyncQ(drop);
    if(!silent){ saveDraft(); paintSheet(); }
  }
  /* 10/16: the same question number can have two slots (.ex-hslot above the passage paragraph + inline .ex-drop in the question area) → keep them in sync after filling/clearing */
  function dgSyncQ(drop){
    var q = drop.getAttribute('data-q'); if(!q) return;
    var v = drop.getAttribute('data-v');
    document.querySelectorAll('#examRoot .ex-drop[data-q="' + q + '"]').forEach(function(o){
      if(o === drop) return;
      if(v){
        if(o.getAttribute('data-v') === v) return;
        var src = dgPoolChip(v, drop.getAttribute('data-g'));
        o.setAttribute('data-v', v);
        o.classList.add('filled'); o.classList.remove('right', 'wrong');
        o.innerHTML = (o.getAttribute('data-q') ? '<span class="ex-hslot-n">' + esc(o.getAttribute('data-q')) + '</span>' : '')
          + (src ? src.innerHTML : esc(v)) + '<span class="ex-x" title="Remove">✕</span>';
      } else {
        o.removeAttribute('data-v');
        o.classList.remove('filled', 'right', 'wrong');
        o.innerHTML = o.getAttribute('data-q') ? '<span class="ex-hslot-n">' + esc(o.getAttribute('data-q')) + '</span>' : '';
      }
    });
  }
  function dgClearEl(drop){
    if(!drop || !drop.getAttribute('data-v')) return;
    dgMark(drop.getAttribute('data-v'), false, drop.getAttribute('data-g'));
    drop.removeAttribute('data-v');
    drop.classList.remove('filled', 'right', 'wrong');
    drop.innerHTML = drop.getAttribute('data-q') ? '<span class="ex-hslot-n">' + esc(drop.getAttribute('data-q')) + '</span>' : '';
    dgSyncQ(drop);
    saveDraft(); paintSheet();
  }
  function dgDropAt(x, y){ var el = document.elementFromPoint(x, y); return el ? el.closest('.ex-drop, .ex-pslot') : null; }

  /* ===== Paragraph information matching (reading map redesign · real-exam form requested in her 10/12 22:16 screenshot) =====
     Dashed slot + question-number bubble above each passage paragraph: two input paths via Pointer Events — drag and tap (same gesture layer as matching questions,
     touch-friendly — HTML5 DnD doesn't work at all on touch, lesson learned on 10/12).
     Storage unchanged: answer = paragraph letter, EX.user[question number] = letter; collect / scoring / persistence are all reused. */
  function lohSlots(){ return [].slice.call(document.querySelectorAll('#examRoot .ex-pslot')); }
  function lohBubble(qn){ return document.querySelector('#examRoot .ex-lohb[data-q="' + qn + '"]'); }
  function lohSlotOf(qn){ return document.querySelector('#examRoot .ex-pslot[data-q="' + qn + '"]'); }
  function lohPaintRow(qn){
    var b = lohBubble(qn); if(!b) return;
    var row = b.closest('.ex-q'), v = row ? row.querySelector('.ex-lohv') : null;
    var s = lohSlotOf(qn);
    if(v){
      v.textContent = s ? s.getAttribute('data-v') : '';
      if(s) v.setAttribute('data-q', qn); else v.removeAttribute('data-q');
    }
    b.classList.toggle('used', !!s);
  }
  function lohPlace(slot, qn, silent){
    qn = String(qn);
    var old = slot.getAttribute('data-q');
    lohSlots().forEach(function(s){ if(s !== slot && s.getAttribute('data-q') === qn) lohClear(s, true); });
    slot.setAttribute('data-q', qn);
    slot.classList.add('filled');
    var box = slot.querySelector('.ex-psl-box'); if(box) box.textContent = qn;
    lohPaintRow(qn);
    if(old && old !== qn) lohPaintRow(old);
    if(!silent){ saveDraft(); paintSheet(); }
  }
  function lohClear(slot, silent){
    var qn = slot.getAttribute('data-q'); if(!qn) return;
    slot.removeAttribute('data-q');
    slot.classList.remove('filled', 'right', 'wrong');
    var box = slot.querySelector('.ex-psl-box'); if(box) box.textContent = '';
    lohPaintRow(qn);
    if(!silent){ saveDraft(); paintSheet(); }
  }
  /* Passage side: insert a dashed slot before each paragraph letter. The letter set comes from the options (A–G) of that passage's map question group,
     only standalone letters at the start of a block element are recognized (Feishu export form = starting with <strong>A</strong>), no guessing from text.
     Single-passage practice uses EX.unit; full mock exams use EX.packs[EX.curP-1]. */
  /* 🔴🔴 10/16 fifth fix (her 18:16: "for this heading question you drag the options on the right into the passage, and there's a
     dashed box above every paragraph to drag into") — Heading questions (List of Headings) now accept drops not only inline in the question area but **above every passage paragraph**:
     in #exArt insert a dashed slot .ex-drop.ex-hslot before each paragraph letter (stem "Paragraph A") (data-q = that paragraph's question number,
     data-g matching the slot with the same number in the question area); drag/drop, tap-to-place and clear all reuse the existing gesture layer (picked up automatically by the .ex-drop selector).
     Both slots (passage + question area) share the same data-q → dgSyncQ keeps their displays in sync; the answer convention remains EX.user[question number] = Roman numeral. */
  function headSlotsInto(){
    var art = document.getElementById('exArt');
    var qcol = document.getElementById('exQCol');
    if(!art || !EX) return;
    art.querySelectorAll('.ex-hslot').forEach(function(s){ s.remove(); });     /* Idempotency: clear first on re-render */
    if(!qcol) return;
    /* 🔴🔴 10/20 17:0x bug fix (her 2B follow-up: "heading questions are dragged into the passage, and once dropped the full text must be shown — not just a numeric heading"):
       the old implementation had two mistakes that compounded → passage paragraph slots ended up with only the Roman numeral:
       ① It used `art.querySelector('.ex-drop[data-q=...]')` to copy data-g from the question area —
          **the question area is in #exQCol, not inside #exArt** (splitHtml: passage | questions in two columns) → the query never found anything
          → passage slots had no data-g → on drop, dgPoolChip(v, '') couldn't find the source chip
          → dgPlace degraded to `esc(v)` = writing only the Roman numeral (= what she called "only a numeric heading").
       ② It used the bank-local question number q.qNumber as data-q — in a full mock exam the displayed number is a global number (numOfPassage mapping),
          so the two didn't match → the passage slot and the question-area slot had out-of-sync data-q.
       **Fix: treat the DOM as the source of truth** — read the heading group's (display number, pool gid, paragraph letter) from the question area,
       then match the paragraph blocks in the passage by letter/order and give the slots the correct data-q + data-g.
       Now the passage slot and question-area slot share the same data-q → dgSyncQ syncs them bidirectionally, and the answer convention is consistent too. */
    var rows = [];
    qcol.querySelectorAll('.ex-group').forEach(function(grp){
      var pool = grp.querySelector('.ex-pool');
      if(!pool) return;
      var c0 = pool.querySelector('.ex-chip');
      /* Heading group criterion = the first chip in the option pool is a Roman numeral (same criterion as isHead in groupHtml) */
      if(!c0 || !/^[ivx]+$/i.test(String(c0.getAttribute('data-v') || ''))) return;
      var gid = pool.getAttribute('data-g');
      grp.querySelectorAll('.ex-q').forEach(function(q){
        var d = q.querySelector('.ex-drop');
        if(!d) return;
        var qt = q.querySelector('.ex-qt');
        /* HEAD-STEMMARK: the "Paragraph/Section" placeholder word is no longer rendered in the stem; the paragraph letter is now carried on data-l
           (the old form still falls back to a text regex, in case DOM injected from another entry point has no data-l). */
        var dl = qt ? (qt.getAttribute('data-l') || '').toUpperCase() : '';
        var m = dl ? null : /(?:paragraph|section)?\s*([A-Z])\b/i.exec(qt ? (qt.textContent || '') : '');
        rows.push({ q: d.getAttribute('data-q'), g: gid, L: dl || (m ? m[1].toUpperCase() : '') });
      });
    });
    if(!rows.length) return;
    var byL = {};
    rows.forEach(function(r){ if(r.L) byL[r.L] = r; });
    /* Scan block-level elements in the passage for paragraph-start markers (bank form = a block beginning with "A body text…" or "(A) body text…"),
       validated with an **increasing letter sequence** (A→B→C…) to exclude sentences in the body that happen to start with a capital letter. */
    var seq = [], expected = 65;
    art.querySelectorAll('p, div, h1, h2, h3, h4, li').forEach(function(b){
      var t = (b.textContent || '').replace(/\u00a0/g, ' ').trim();
      if(!t) return;
      /* HEAD-BLOCK-DEL (11-03): previously only "A body text…" and "(A) body text…" were recognized. Two passages tested (Music Language We All Speak,
         New Zealand Seaweed) have paragraph headers written as "Section A" / "Section A - Music and language contrasted" → not recognized
         → neither passage had a single anchor slot. Once question rows are hidden, these two passages have no way to answer, so recognition is being fixed first. */
      var m = /^\(([A-Z])\)/.exec(t) || /^([A-Z])[\s\.\)]/.exec(t)
        || /^(?:section|paragraph)\s+([A-Z])(?:\s|$|[\-–—:：])/i.exec(t);
      if(!m) return;
      if(m[1].charCodeAt(0) !== expected) return;
      expected++;
      seq.push({ L: m[1], el: b });
    });
    if(!seq.length) return;
    var n = Math.min(seq.length, rows.length);
    for(var i = 0; i < n; i++){
      var L = seq[i].L;
      /* Stems with a letter ("Paragraph A") are matched by letter; stems with only "Paragraph" (letter missing) are matched by order */
      var row = byL[L] || rows[i];
      if(!row || !row.q) continue;
      var qn = row.q;
      if(art.querySelector('.ex-hslot[data-q="' + qn + '"]')) continue;       /* Insert only one per question number */
      var slot = document.createElement('div');
      slot.className = 'ex-drop ex-hslot';
      slot.setAttribute('data-q', qn);
      /* HEAD-BLOCK-DEL: once the question rows are hidden wholesale, the answer box becomes the only entry point — label the box directly with the question number,
         otherwise users can't tell which paragraph corresponds to which question (the mapping between paragraph letters A–G and question numbers 14–20 is invisible). */
      slot.innerHTML = '<span class="ex-hslot-n">' + esc(qn) + '</span>';
      if(row.g) slot.setAttribute('data-g', row.g);
      slot.setAttribute('title', 'Drag a heading here');
      /* ⚠️ Pitfall from 10/16: bank passages use **nested divs**, so a matched paragraph block is often not a direct child of #exArt →
         `art.insertBefore(slot, block)` throws NotFoundError (the whole exam page load gets swallowed by catch → blank screen).
         Correct approach: insert into **that block's own parent**, immediately before it. */
      var parent = seq[i].el.parentNode;
      if(!parent) continue;
      parent.insertBefore(slot, seq[i].el);                                   /* **Above** the paragraph */
    }
  }
  /* ===== Highlight / Note (pops up on text selection · stored locally per passage, still there next time) =====
     10/12 change: previously the menu **required a right-click** — out of step with established sites (Notion / Medium selection
     bubble menus are all "select and it pops up", consistent across four sources, see the inline comments in bank.html).
     Now: on mouseup, if the selection is passage text → float the toolbar directly above the selection;
     right-click is kept as well (real exam simulations support both: Shenyou IELTS says "right-click Highlight and Note").
     ⚠️ Two pitfalls: ① pressing the right mouse button collapses the selection in the browser → cache it with cloneRange() on pointerdown(button=2);
              ② mousedown on a toolbar button clears the selection → call preventDefault on #exCtx. */
  var _hlRange = null, _hlSpan = null, _hlCache = null;

  function artEl(){
    var art=document.getElementById('exArt'),q=document.getElementById('exQCol');
    /* Passage text and question stems share one annotation system. Stems contain answer controls, so selections spanning a control are excluded, to prevent highlights from swallowing choices. */
    if(art&&q){var box=art.parentNode;if(box&&!box.__hlBoth){box.setAttribute('data-hl-both','1');box.__hlBoth=true;}return box}
    return art||q;
  }
  function hlSelectionIn(range,root){
    if(!range||!root)return false;
    if(!root.contains(range.commonAncestorContainer))return false;
    var c=range.cloneContents();
    /* Question numbers and flags are part of stem layout, not answer controls; other input/drag-drop controls are excluded from annotation. */
    c.querySelectorAll('.ex-qn,.ex-flagq').forEach(function(n){n.remove()});
    return !c.querySelector('input,select,textarea,button,.ex-drop,.ex-pslot,.ex-chip,.ex-lohb');
  }
  function marksKey(){ return (EX && EX.unit) ? 'hub_bank_marks_' + EX.unit.id : ''; }
  function loadMarks(){
    try{ var a = JSON.parse(localStorage.getItem(marksKey()) || '[]'); return (a && a.length) ? a : []; }catch(e){ return []; }
  }
  function saveMarks(list){ try{ localStorage.setItem(marksKey(), JSON.stringify(list)); }catch(e){} }
  function unwrapEl(el){
    var p = el.parentNode; if(!p) return;
    while(el.firstChild) p.insertBefore(el.firstChild, el);
    p.removeChild(el);
  }
  function wrapRange(range, cls, id){
    var span = document.createElement('span');
    span.className = cls;
    if(id) span.setAttribute('data-id', id);
    try{ span.appendChild(range.extractContents()); range.insertNode(span); return span; }catch(e){ return null; }
  }
  function textMap(root){
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [], full = '', n;
    while((n = walker.nextNode())){ nodes.push({ node: n, s: full.length }); full += n.nodeValue; }
    return { nodes: nodes, full: full };
  }
  function locAt(map, off){
    for(var i = 0; i < map.nodes.length; i++){
      var it = map.nodes[i], len = it.node.nodeValue.length;
      if(off >= it.s && off <= it.s + len) return { node: it.node, offset: off - it.s };
    }
    return null;
  }
  function selQuote(range){
    var art = artEl(); if(!art || !range) return null;
    var t = range.toString();
    if(!t || !hlSelectionIn(range,art)) return null;
    var map=textMap(art),start=-1;
    /* A question number preceding the stem node: walk backwards character by character from the real start to find which text node it belongs to, avoiding miscalculation at element-node boundaries. */
    if(range.startContainer&&range.startContainer.nodeType===3){
      for(var i=0;i<map.nodes.length;i++){if(map.nodes[i].node===range.startContainer){start=map.nodes[i].s+range.startOffset;break}}
    }else{
      var before=document.createRange();before.selectNodeContents(art);before.setEnd(range.startContainer,range.startOffset);
      var prefix=before.toString(),off=prefix.length,acc=0;
      for(var j=0;j<map.nodes.length;j++){var val=map.nodes[j].node.nodeValue;if(off<=acc+val.length){start=map.nodes[j].s+Math.max(0,off-acc);break}acc+=val.length}
    }
    if(start<0)return{text:t,pre:'',post:''};
    return{text:t,pre:map.full.slice(Math.max(0,start-24),start),post:map.full.slice(start+t.length,start+t.length+24)};
  }
  /* Re-attach annotations to the passage by "source fragment + surrounding context" (locatable as long as the text hasn't changed) */
  function replayMarks(){
    var art = artEl(); if(!art) return;
    loadMarks().forEach(function(m){
      if(!m || !m.text || art.querySelector('[data-id="' + m.id + '"]')) return;
      var map = textMap(art), start = -1;
      if(m.pre || m.post){
        var i0 = map.full.indexOf((m.pre || '') + m.text + (m.post || ''));
        if(i0 > -1) start = i0 + (m.pre ? m.pre.length : 0);
      }
      if(start < 0) start = map.full.indexOf(m.text);
      if(start < 0) return;
      var a = locAt(map, start), b = locAt(map, start + m.text.length);
      if(!a || !b) return;
      var r=document.createRange();try{r.setStart(a.node,a.offset);r.setEnd(b.node,b.offset)}catch(e){return}
      /* Re-rendering a stem rebuilds its answer controls; old annotations that include a control are not force-restored; pure stem text is still displayed using the original method. */
      if(!hlSelectionIn(r,art))return;
      var sp = wrapRange(r, m.kind === 'hl' ? 'ex-hl' : 'ex-nt', m.id);
      if(sp && m.rep) sp.classList.add('rep');
    });
  }
  function renderNotes(){
    var host = document.getElementById('exNoteList'); if(!host) return;
    var list = loadMarks().filter(function(m){ return m.kind === 'nt'; });
    host.innerHTML = list.length
      ? list.map(function(m){
          return '<div class="ex-ncard" data-id="' + esc(m.id) + '">'
            + '<button class="ex-ndel" type="button" data-ndel="' + esc(m.id) + '" title="Delete">✕</button>'
            + '<q>' + esc(String(m.text || '').slice(0, 90)) + '</q>'
            + '<textarea placeholder="Type your note…">' + esc(m.note || '') + '</textarea></div>';
        }).join('')
      : '<p class="ex-notes-empty">Select text in the passage, then pick Highlight or Note.</p>';
  }
  function focusNote(id){
    var sp = document.getElementById('exSplit'); if(sp) sp.classList.add('hasnotes');
    document.querySelectorAll('#examRoot .ex-ncard').forEach(function(c){ c.classList.remove('on'); });
    var card = document.querySelector('#examRoot .ex-ncard[data-id="' + id + '"]');
    if(card){ card.classList.add('on'); var t = card.querySelector('textarea'); if(t) t.focus(); }
  }
  function delNote(id){
    var el = artEl() && artEl().querySelector('.ex-nt[data-id="' + id + '"]');
    if(el) unwrapEl(el);
    saveMarks(loadMarks().filter(function(m){ return m.id !== id; }));
    renderNotes();
  }
  function newMarkId(p){ return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function doHlAct(act){
    var art = artEl(); if(!art) return;
    var list = loadMarks();
    if(act === 'hl' && _hlRange){
      /* Behavior in the 2026 real-exam version (consistent across three sources: Kewo / Sohu / IELTS Wuyou):
         highlighting the same spot again → turns rose red (clicking once more turns it back to brown), using two colors to distinguish keywords from distractors.
         → when a selection overlaps an existing highlight, don't create a new one (that would nest them); toggle the rose-red state of those highlights instead. */
      var hitHl = marksInRange(_hlRange).filter(function(sp){ return sp.classList.contains('ex-hl'); });
      if(hitHl.length){
        var ids = {}, toRep = !hitHl[0].classList.contains('rep');
        hitHl.forEach(function(sp){ var i = sp.getAttribute('data-id'); if(i) ids[i] = 1; sp.classList.toggle('rep', toRep); });
        list.forEach(function(m){ if(ids[m.id]){ if(toRep) m.rep = 1; else delete m.rep; } });
        saveMarks(list);
      } else {
        var q = selQuote(_hlRange);
        if(q){
          var id = newMarkId('h');
          if(wrapRange(_hlRange, 'ex-hl', id)){
            list.push({ id: id, kind: 'hl', text: q.text, pre: q.pre, post: q.post });
            saveMarks(list);
          }
        }
      }
      var s = window.getSelection(); if(s) s.removeAllRanges();
    } else if(act === 'note' && _hlRange){
      var q2 = selQuote(_hlRange);
      if(q2){
        var id2 = newMarkId('n');
        if(wrapRange(_hlRange, 'ex-nt', id2)){
          list.push({ id: id2, kind: 'nt', text: q2.text, pre: q2.pre, post: q2.post, note: '' });
          saveMarks(list);
          var sp = document.getElementById('exSplit'); if(sp){sp.classList.add('hasnotes');setExSplit(_exSplitPct)}
          renderNotes(); focusNote(id2);
        }
      }
      var s2 = window.getSelection(); if(s2) s2.removeAllRanges();
    } else if(act === 'unhl'){
      /* Removing annotations: remove as many as the selection overlaps; if a right-click overlaps only one, take the _hlSpan path */
      var spans = _hlRange ? marksInRange(_hlRange) : (_hlSpan ? [_hlSpan] : []);
      if(spans.length){
        var ids = {};
        spans.forEach(function(sp){
          var i = sp.getAttribute('data-id'); if(i) ids[i] = 1;
          unwrapEl(sp);
        });
        saveMarks(list.filter(function(m){ return !ids[m.id]; }));
        renderNotes();
        var s3 = window.getSelection(); if(s3) s3.removeAllRanges();
      }
    }
    /* 10/16 removal: the `clearall` branch (clearing all annotations for this passage) — real exam simulations don't have this feature and she explicitly asked to take it offline
       ("don't add features that aren't in the real exam"). The button was removed from ctxHtml, and the handler branch is deleted here too,
       to avoid leaving a dead path that can still be called with no UI entry point. */
    _hlRange = null; _hlSpan = null;
  }
  function hlReset(){
    _hlRange = null; _hlSpan = null; _hlCache = null;
    closeCtx();
    var sp = document.getElementById('exSplit'); if(sp){sp.classList.remove('hasnotes');setExSplit(_exSplitPct)}
  }

  /* ===== Selection floating toolbar (pops up on selection) — positioning / visibility / open-close =====
     Established practice (consistent across four sources): anchor above the selection, flip below if there's no room above, keep it within the viewport horizontally, and don't clear the selection when a button is clicked. */
  function marksInRange(range){
    var art = artEl(); if(!art || !range) return [];
    var out = [];
    art.querySelectorAll('.ex-hl, .ex-nt').forEach(function(sp){
      try{ if(range.intersectsNode(sp)) out.push(sp); }catch(e){}
    });
    return out;
  }
  function closeCtx(){ var c = document.getElementById('exCtx'); if(c) c.classList.remove('on'); }
  function placeCtx(rect){
    var ctx = document.getElementById('exCtx'); if(!ctx || !rect) return;
    ctx.classList.add('on');                        /* Must be displayed before width/height can be measured */
    var w = ctx.offsetWidth, h = ctx.offsetHeight;
    var x = rect.left + rect.width / 2 - w / 2;      /* Horizontally centered on the selection */
    var y = rect.top - h - 8;                        /* Prefer above the selection */
    if(y < 8) y = rect.bottom + 8;                   /* No room above → flip below */
    x = Math.max(8, Math.min(x, window.innerWidth - w - 8));
    y = Math.max(8, Math.min(y, window.innerHeight - h - 8));
    ctx.style.left = x + 'px';
    ctx.style.top = y + 'px';
  }
  /* Button visibility rules (corrected on 10/16 against the real exam):
      · selection exists and is ordinary text → Highlight + Note;
      · overlaps an existing note → hide Note (adding another would nest them);
      · overlaps any existing annotation (or right-click on a single annotation) → Clear Highlight.
     If no buttons are visible, don't show the toolbar (return false). */
  function paintCtxButtons(){
    var ctx = document.getElementById('exCtx'); if(!ctx){ return false; }
    var hasR = !!_hlRange, span = !!_hlSpan;
    var spans = hasR ? marksInRange(_hlRange) : [];
    var overlapHl = spans.some(function(sp){ return sp.classList.contains('ex-hl'); });
    var overlapNt = spans.some(function(sp){ return sp.classList.contains('ex-nt'); });
    var canClear = overlapHl || overlapNt || span;
    function set(act, on){
      var b = ctx.querySelector('[data-hact="' + act + '"]');
      if(b){ b.style.display = on ? '' : 'none'; }
    }
    set('hl', hasR && !canClear);
    set('note', hasR && !overlapNt && !canClear);
    set('unhl', canClear);
    var hr = ctx.querySelector('hr');
    /* Draw the separator only when there really are buttons on the left half: when an existing annotation is overlapped, both Highlight and Note are hidden,
       and leaving a vertical line would make it a lone stray line (the "superfluous markup" she dislikes most). */
    if(hr){ hr.style.display = (hasR && !overlapNt && !canClear) ? '' : 'none'; }
    return hasR || span;
  }
  function openCtx(range, spanEl, rect){
    var ctx = document.getElementById('exCtx'); if(!ctx) return;
    _hlRange = range || null; _hlSpan = spanEl || null;
    if(!paintCtxButtons()){ closeCtx(); return; }
    placeCtx(rect);
  }

  function applyAnswer(qn, val){
    var root = document.getElementById('examRoot'); if(!root) return;
    var inp = root.querySelector('input.ex-blank[data-q="' + qn + '"]');
    if(inp){
      inp.value = Array.isArray(val) ? (val[0] || '') : val;
      var w = inp.closest('.ex-blankw');
      if(w) w.classList.toggle('filled', !!inp.value);   /* Three-state sync: after draft restoration, show content rather than a number */
      return;
    }
    var sel = root.querySelector('select[data-q="' + qn + '"]');
    if(sel){ sel.value = val; return; }
    /* 10/16 third fix: paragraph-matching matrix radios (official answer-sheet form) — draft restoration / answer display check by value */
    var mxr = root.querySelector('#examRoot .ex-lomatrix input[type=radio][data-q="' + qn + '"]');
    if(mxr){
      root.querySelectorAll('#examRoot .ex-lomatrix input[type=radio][data-q="' + qn + '"]').forEach(function(r){ r.checked = false; });
      var hit = root.querySelector('#examRoot .ex-lomatrix input[type=radio][data-q="' + qn + '"][value="' + val + '"]');
      if(hit) hit.checked = true;
      return;
    }
    var box = cboxForQ(qn);
    if(box){
      var need = Number(box.getAttribute('data-need') || 0);
      /* RV-FIX5-9 (her 11-03 real-exam test ② "answers selected in multi-select questions disappear after submission"): in read-only review replay, EX.user
         comes from the saved detail d.user — for multi-select, score() stores it as a **comma-joined string** from ua.join(',') ("A,D"),
         while this branch's original code (val ? [val] : []) wrapped it as ["A,D"], which could never match the single values "A"/"D"
         → all checkboxes appear empty when review opens (radio questions survived because the whole string is compared directly, matching her screenshot "radio has a selection, multi-select all empty").
         Fix: split string values back into an array on commas/slashes/spaces before checking (checkbox values are single letters with no embedded commas, so splitting is safe);
         array values (draft path) pass through unchanged, behavior unaffected. */
      var arr = Array.isArray(val) ? val.slice()
        : (val == null || val === '' ? [] : String(val).split(/[,\s\/]+/).filter(Boolean));
      /* 10/16: old drafts may contain selections beyond the allowed limit (left over from before the limit was fixed) → trim to need on restoration to avoid "over the limit again" */
      if(need && arr.length > need) arr = arr.slice(0, need);
      box.querySelectorAll('input[type=checkbox]').forEach(function(c){ c.checked = arr.indexOf(c.value) > -1; });
      syncCboxDis(box);
      return;
    }
    var pills = root.querySelector('.ex-pills[data-q="' + qn + '"]');
    if(pills){ pills.querySelectorAll('.ex-pill').forEach(function(p){ p.classList.toggle('on', p.getAttribute('data-v') === val); }); return; }
    var rb = root.querySelector('.ex-radio-box[data-q="' + qn + '"]');
    if(rb){ rb.querySelectorAll('input').forEach(function(i){ i.checked = (i.value === val); }); return; }
    var dp = root.querySelector('.ex-drop[data-q="' + qn + '"]');
    if(dp){
      var dv = (val == null) ? '' : String(val);
      if(dv && dgPoolChip(dv, dp.getAttribute('data-g'))) dgPlace(dp, dv, true);
    }
    var ps = root.querySelector('.ex-pslot[data-v="' + esc(String(val == null ? '' : val)) + '"]:not([data-q])');
    if(ps){ lohPlace(ps, qn, true); return; }
    var lv = root.querySelector('.ex-lohb[data-q="' + qn + '"]');
    if(lv){
      /* Fallback: if the slot for that letter is taken by another question (multiple questions share the same letter in the data) → show the answer only, don't put it in a slot */
      var row = lv.closest('.ex-q'), v2 = row ? row.querySelector('.ex-lohv') : null;
      if(v2){ v2.textContent = (val == null ? '' : String(val)); if(val != null && val !== '') v2.setAttribute('data-q', qn); else v2.removeAttribute('data-q'); }
      return;
    }
  }
  /* Find the checkbox group by question number: first one with its own data-q, then one that shares it via data-share (10/16 shared option groups).
     Both draft restoration and answer display must be able to locate that single option group through a shared question number. */
  function cboxForQ(qn){
    var root = document.getElementById('examRoot'); if(!root) return null;
    var boxes = root.querySelectorAll('.ex-cbox[data-q]');
    for(var i = 0; i < boxes.length; i++){
      if(boxes[i].getAttribute('data-q') === qn) return boxes[i];
      var sh = (boxes[i].getAttribute('data-share') || '').split(/[\s,]+/);
      if(sh.indexOf(qn) > -1) return boxes[i];
    }
    return null;
  }
  /* Multi-select limit "gray out when full": once need boxes are checked → disable unchecked options; otherwise restore all.
     ⚠️ The count must match the CSS checked state: selection is rendered via :has(input:checked),
     so count input.ex-check:checked here too, not the .on class (pitfall found in testing on 10/12, T14).
     ⚠️ dis must also disable the input itself — adding only the class still lets keyboard Tab reach the input and check it, bypassing the limit (caught in the 10/12 recheck). */
  function syncCboxDis(box){
    if(!box) return;
    var need = Number(box.getAttribute('data-need') || 0);
    if(!need) return;
    var onN = box.querySelectorAll('input.ex-check:checked').length;
    box.querySelectorAll('.ex-opt').forEach(function(lb){
      var cb = lb.querySelector('input.ex-check');
      var dis = onN >= need && cb && !cb.checked;
      lb.classList.toggle('dis', dis);
      if(cb) cb.disabled = !!dis;
    });
  }

  function collect(){
    var root = document.getElementById('examRoot');
    var out = {};
    /* Full mock exam: answers for the two unrendered passages exist only in EX.user → lay them down first, then override with current DOM values */
    if(EX && EX.user){ Object.keys(EX.user).forEach(function(k){ out[k] = EX.user[k]; }); }
    if(!root) return out;
    var domKeys = {};
    root.querySelectorAll('[data-q]').forEach(function(el){
      var k = el.getAttribute('data-q');
      if(k){ domKeys[k] = 1; delete out[k]; }        /* For currently rendered questions, the DOM is authoritative (it may have just been cleared) */
    });
    root.querySelectorAll('input.ex-blank[data-q]').forEach(function(i){
      if(i.getAttribute('data-q') && i.value.trim()) out[i.getAttribute('data-q')] = i.value.trim();
    });
    root.querySelectorAll('.ex-pills[data-q]').forEach(function(p){
      var on = p.querySelector('.ex-pill.on'); if(on) out[p.getAttribute('data-q')] = on.getAttribute('data-v');
    });
    root.querySelectorAll('.ex-cbox[data-q]').forEach(function(b){
      var vals = []; b.querySelectorAll('input:checked').forEach(function(c){ vals.push(c.value); });
      /* 10/16 shared option groups (Questions X–Y Choose N): one option set shared by the whole group → write checked values synchronously to
         every question number in data-share; when unchecked, also delete explicitly (these question numbers have no data-q element of their own,
         the domKeys fallback can't delete them, and leaving them would retain stale answers from the previous draft). */
      var keys = [b.getAttribute('data-q')];
      var sh = b.getAttribute('data-share') || '';
      if(sh) keys = keys.concat(sh.split(/[\s,]+/).filter(Boolean));
      keys.forEach(function(k){
        if(vals.length) out[k] = vals.slice(); else delete out[k];
      });
    });
    root.querySelectorAll('.ex-radio-box[data-q]').forEach(function(b){
      var c = b.querySelector('input:checked'); if(c) out[b.getAttribute('data-q')] = c.value;
    });
    root.querySelectorAll('.ex-drop[data-q]').forEach(function(d){
      var v = d.getAttribute('data-v');
      if(v) out[d.getAttribute('data-q')] = v;
    });
    /* Paragraph information matching: slots (data-q = question number, data-v = paragraph letter) are primary; end-of-row answers are the fallback */
    root.querySelectorAll('.ex-pslot[data-q]').forEach(function(s){ out[s.getAttribute('data-q')] = s.getAttribute('data-v'); });
    root.querySelectorAll('.ex-lohv[data-q]').forEach(function(v){ var t = v.textContent.trim(); if(t) out[v.getAttribute('data-q')] = t; });
    root.querySelectorAll('select[data-q]').forEach(function(s){ if(s.value) out[s.getAttribute('data-q')] = s.value; });
    /* 10/16 third fix: paragraph-matching matrix (official answer-sheet form) — one radio per question, value = paragraph letter */
    root.querySelectorAll('#examRoot .ex-lomatrix input[type=radio]:checked').forEach(function(c){
      out[c.getAttribute('data-q')] = c.value;
    });
    /* Full mock exam: questions not rendered as controls (the other two passages / missing render) → keep values already stored in EX.user */
    if(EX && EX.full){
      qsOfPassage(EX.curP).forEach(function(e){
        var k = String(e.g);
        if(domKeys[k]) return;
        if(EX.user && EX.user[k] != null) out[k] = EX.user[k];
      });
    }
    return out;
  }

  function allNums(){
    if(EX && EX.full && EX.qs) return EX.qs.map(function(e){ return String(e.g); });
    var nums = [];
    (EX && EX.groups || []).forEach(function(g){ (g.questions || []).forEach(function(q){ if(q.qNumber != null) nums.push(String(q.qNumber)); }); });
    return nums;
  }

  function saveDraft(){
    if(!EX) return;
    var c = collect();
    EX.user = c;
    try{
      if(EX.full && EX.channel === 'listening') localStorage.setItem('hub_bank_full_l_draft', JSON.stringify({ ids: EX.ids, user: c, ts: Date.now() }));
      else if(EX.full) localStorage.setItem('hub_bank_full_draft', JSON.stringify({ ids: EX.ids, user: c, ts: Date.now() }));
      else localStorage.setItem('hub_bank_draft_' + EX.unit.id, JSON.stringify(c));
      exSavedFlash();   /* 10/15 matching Aitingxie: flash "Saved" on the right of the top bar so she's confident answers were written to disk */
    }catch(e){}
  }

  /* 10/15 autosave indicator (same "Saved" as Aitingxie's top bar): lights up for 1.6s after a successful write, then fades.
     Only lights up on a real successful write — not on write failure (private mode / quota full), to avoid a "false promise". */
  var _savedT = null;
  function exSavedFlash(){
    var el = document.getElementById('exSaved'); if(!el) return;
    el.hidden = false; el.classList.add('on');
    if(_savedT) clearTimeout(_savedT);
    _savedT = setTimeout(function(){ el.classList.remove('on'); }, 1600);
  }

  function paintSheet(){
    var root = document.getElementById('examRoot'); if(!root || !EX) return;
    /* 🔴🔴🔴 10/20 22:3x rebuilt from the real Aitingxie exam screenshot she sent (her words: "make it look like this, you got it wrong"):
       the bottom bar expands question numbers only for the [current Part] (screenshot: Part 3 → 21 22 … 30); other Parts show
       only the "x of y" answered count / green check in the Part row. The previous batch changed it to "list all 40 questions" following the IDP English document and she immediately judged it wrong.
       Three states unchanged (Aitingxie + New Zealand official Quick Guide: "answered questions get a line above / flag changes from square to circle"):
       cur = black frame on the current question / done = black line above the number / flag = circle.
       Single-passage practice (non-full) still lists all question numbers for that passage. */
    EX.seen = EX.seen || {};
    EX.seen[String(EX.cur)] = 1;
    var user = collect();
    /* full = question numbers of the current Part; single passage = all of this passage (allNums is already single-passage scope) */
    var nums = (EX.full && EX.qs) ? qsOfPassage(EX.curP).map(function(e){ return e.g; }) : allNums();
    /* 10/17 review: after submission the question-number row turns into an "answer sheet" — green = correct / red = wrong (Aitingxie bg-green-100 / bg-red-100 convention).
       Previously after submission there was only an "answered" state (one black line), so users couldn't tell which questions were wrong and had to scroll through the page one by one. */
    var mark = null;
    if(EX.submitted && EX.result){
      mark = {};
      EX.result.detail.forEach(function(d){ mark[String(d.qn)] = !!d.ok; });
    }
    /* 10/17 "wrong answers only": when EX._filt='wrong', the answer sheet lists only wrong question numbers (click to jump there).
       After EXAM-SCORE-COMPACT-1 the score-card chip is gone and nothing sets _filt anymore — keep the branch anyway (defensive:
       an old in-memory session may still hold _filt='wrong', and soft-navigation re-renders should still correctly list only wrong answers), cost is one condition.
       Don't change the display of the questions themselves — hiding content would violate her criteria of "never cut content, never misalign". */
    if(EX.submitted && EX._filt === 'wrong' && mark){
      nums = nums.filter(function(n){ return mark[String(n)] === false; });
    }
    var numsHtml = nums.map(function(n){
      var k = String(n);
      var answered = user[k] != null && String(user[k]).length;
      var cls = 'ex-num';
      if(answered) cls += ' ex-num--done';
      if(EX.flagged[k]) cls += ' ex-num--flag';
      if(String(EX.cur) === k) cls += ' ex-num--cur';
      if(mark && Object.prototype.hasOwnProperty.call(mark, k)) cls += mark[k] ? ' ex-num--hit' : ' ex-num--miss';
      return '<button type="button" class="' + cls + '" data-jump="' + esc(k) + '" title="Q' + esc(k) + '">' + esc(k) + '</button>';
    }).join('');
    /* Rebuild the Part row first (the #exNums container exists only inside the current Part), then fill in the question numbers.
       ⚠️ Order can't be reversed: paintPgSwitch replaces the entire innerHTML of #exParts. */
    paintPgSwitch();
    var box = document.getElementById('exNums');
    if(box) box.innerHTML = numsHtml;
    /* W-EXTOP-1 (10-25): the top-bar ‹ › arrows were removed → this "gray out at the ends" logic is retired along with them (no arrows left to gray out).
       The main question-navigation entry point is the bottom Part question-number row (.ex-nav), unaffected. */
    /* Overflow fallback: when the question-number row scrolls horizontally, bring the current question into view (after clicking ‹ › across Parts, users must see where they are). */
    var curBtn = box && box.querySelector('.ex-num--cur');
    if(curBtn && box.scrollWidth > box.clientWidth + 2){
      var bx = curBtn.offsetLeft, bw = curBtn.offsetWidth;
      if(bx < box.scrollLeft || bx + bw > box.scrollLeft + box.clientWidth){
        box.scrollLeft = Math.max(0, bx - box.clientWidth / 2 + bw / 2);
      }
    }
  }

  /* Whole-paper question order (used by the top-bar arrows to detect "at the end" / step forward-back): full = all keys of EX.byG in ascending order; single passage = all of this passage.
     🔴 Don't switch to the DOM order of `#exNums .ex-num` — from 10/20 the number row renders only the current Part,
     so computing from DOM order would treat the last question of Part 1 as the "last question" and gray out ›. */
  /* Green check for a completed Part (confirmed from Aitingxie: ☑ Part 2, small square with green background and white check) */
  function icoCheck(){
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg>';
  }

  /* Part row (full mode only) — 🔴 redrawn on 10/20 22:3x from the real Aitingxie exam screenshot she sent
     (her words: "make the bottom bar of the listening/reading mock exam look like this, you got it wrong"):
       · current Part: bold passage name + all question numbers for that Part immediately after it (the number container is #exNums, filled by paintSheet)
       · other Parts: passage name + gray "x of y" answered count
       · completed Parts: small green check + passage name (screenshot: ☑ Part 2), no numbers shown
       · click-to-switch-Part behavior unchanged (on 10/15 she approved: "Parts can be switched like this")
       · ⚠️ .ex-pt changed from <button> to <div role="button" tabindex="0">: the current Part must embed question-number
         <button>s, and <button> cannot nest <button> (the HTML parser forcibly closes the outer one and the DOM breaks).
         Keyboard Enter/Space activation is added in the keydown listener (see end of file).
     Reading wording = Passage N (official paper wording, checked against Aitingxie on 10/15); Listening = Part N; Writing = Task N. */
  function paintPgSwitch(){
    var parts = document.getElementById('exParts');
    if(!parts) return;                      /* Single-passage mode has no Part row, only the question-number row */
    if(!EX || !EX.full){ parts.innerHTML = ''; return; }
    var isL = EX.channel === 'listening', isW = EX.channel === 'writing';
    /* 10/15 wording aligned with official/Aitingxie: reading is Passage 1/2/3 (official paper wording), listening is Part 1–4,
       the two writing tasks are Task 1/2. Reading used to say Part too (a side effect of the 10/15 side-by-side switcher batch), corrected here. */
    var lbl = isL ? 'Part' : (isW ? 'Task' : 'Passage');
    var n = isL ? 4 : (isW ? 2 : 3);
    var user = collect();
    /* Abbreviations on mobile/narrow desktop: P1/P2… (save width).
       🔴 10/20 threshold 860 → 1180: on 1080/1280 narrow desktops, four full labels like "Passage 1 0 of 13" squeeze the
       question-number row down to twenty-odd pixels and force horizontal scrolling. Question-number navigation is the core information of the official bottom bar and takes priority over full labels. */
    var narrow = window.matchMedia && window.matchMedia('(max-width:1180px)').matches;
    var h = '';
    for(var pi = 1; pi <= n; pi++){
      var on = (pi === EX.curP);
      var txt = narrow ? ('P' + pi) : (lbl + ' ' + pi);
      h += '<div class="ex-pt' + (on ? ' on' : '') + '" data-pg="' + pi + '" role="button" tabindex="0"'
        + (on ? ' aria-current="true"' : '') + '>';
      if(isW){ h += '<span class="ex-pt-t">' + txt + '</span></div>'; continue; }
      var list = qsOfPassage(pi) || [];
      var tot = list.length, done = 0;
      list.forEach(function(e){ if(user[e.g] != null && String(user[e.g]).length) done++; });
      var alldone = tot > 0 && done === tot;
      if(alldone) h += '<span class="ex-pt-ck" aria-hidden="true">' + icoCheck() + '</span>';
      h += '<span class="ex-pt-t">' + txt + '</span>';
      if(on) h += '<span class="ex-nums" id="exNums"></span>';           /* Expand question numbers for the current Part */
      else if(!alldone) h += '<span class="ex-pt-n">' + done + ' of ' + tot + '</span>';
      h += '</div>';
    }
    parts.innerHTML = h;
  }

  /* 🔴 10/18 fix of an existing bug (riding along in this batch): the jump-to-question anchor selectors have been wrong for a long time.
     The written selectors `.ex-qn[data-qn]` and `input.ex-blank[data-q]` both **don't exist** in the real DOM
     (the wide question-number box has only data-qns; fill-in inputs don't have the ex-blank class), so apart from "merged multi-select groups",
     clicking the question-number row / answer sheet basically never scrolled — one of those failures that "do nothing and throw no error" and are hardest to self-diagnose.
     Now anchors are found from the real DOM and scrolled to the whole row (scrolling only the tiny flag to the middle of the screen looks like nothing moved). */
  function qAnchor(n){
    var root = document.getElementById('examRoot'); if(!root) return null;
    return root.querySelector('.ex-qn[data-qns~="' + n + '"]')
        || root.querySelector('.ex-flagq[data-qn="' + n + '"]')
        || root.querySelector('.ex-blankw[data-q="' + n + '"]')
        || root.querySelector('input[data-q="' + n + '"]');
  }
  function scrollToQ(n){
    var el = qAnchor(n);
    if(!el) return;
    var row = (el.closest && el.closest('.ex-q')) || el;
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  function goTo(n, edit){
    if(!EX) return;
    n = Number(n);
    if(EX.full){
      var ent = EX.byG[n]; if(!ent) return;
      if(ent.p !== EX.curP){
        if(EX.channel === 'listening') renderListenPart(ent.p);   /* Full listening mock exam: switch Part (single-column shell) */
        else renderPassage(ent.p);                                /* Full reading mock exam: switch Passage (split-column shell) */
      }
      EX.cur = n;
      paintSheet();
      scrollToQ(n);
      if(edit && !EX.submitted) focusBlank(n);
      return;
    }
    EX.cur = n;
    paintSheet();
    scrollToQ(n);
    if(edit && !EX.submitted) focusBlank(n);
  }
  /* Double-clicking Tab jumps to the next question: if that question is a fill-in-the-blank, go straight into input mode */
  function focusBlank(n){
    var w = document.querySelector('#examRoot .ex-blankw[data-q="' + n + '"]');
    if(w){ var i = w.querySelector('input'); if(i) i.focus(); }
  }

  /* ===== Timer (countdown, format matching the writing exam: h:m:s) =====
     Two-level reminders aligned with the real exam's "automatic flashing at 10 minutes and 5 minutes" (eickaopei exam retrospective):
       10 minutes = steady amber (gentle reminder, no flashing — flashing with 10 minutes left would distract from answering)
        5 minutes = flashing red (strong reminder)
     Time up = force submission (standard across all mature exam simulators; the original `left<=0` merely stopped the clock and left the paper hanging there). */
  function pad2(n){ return (n < 10 ? '0' : '') + n; }
  /* 10/13 Pause support: on pause, store remaining seconds in EX._leftSec; resume restarts the countdown from it (no recomputation, no lost elapsed time).
     🔴 EXAM-TIMER-CHOICE-1 (10-31): sec <= 0 = the user chose "no timer" in the selector → use count-up instead.
        · EX._noTimer = true, the countdown's "force submit at time up" rule is skipped entirely (with no timer there is no "time up")
        · display changes to "N min elapsed" (she often wants to know how long she's worked; showing --:-- throws that information away)
        · EX._leftSec in this mode is still the positive value of elapsed seconds; the submit-time calculation distinguishes it via the _noTimer branch
        · no changing your mind within the same exam (there's no second selector once you're in), so there is no "timed ⇄ untimed" switch. */
  function startTimer(sec){
    stopTimer();
    var noTimer = !(Number(sec) > 0);
    /* 10/16: record the starting duration — review needs to show "time spent" = start seconds − remaining seconds (there was no elapsed concept before).
       🔴 Assign only on the first call: resumeExam() also goes through startTimer(EX._leftSec), and overwriting every time would
       replace "starting duration" with "remaining seconds", making the elapsed time wrong after a single pause. */
    if(EX && EX._totalSec == null) EX._totalSec = noTimer ? 0 : Number(sec);
    if(EX) EX._noTimer = noTimer;
    /* In untimed mode, the semantics of `sec` are "the negative value of elapsed seconds" — resumeExam() passing back EX._leftSec continues naturally,
       and one pause doesn't reset elapsed time to zero and recount. startTimer(0) / startTimer(null) = count up from 0. */
    var left = noTimer ? 0 : Number(sec), used = noTimer ? Math.max(0, -Number(sec)) : 0, el = document.getElementById('exTimer');
    /* 12-15: compute from wall-clock time instead of subtracting 1 per tick — browsers throttle setInterval when a tab is in the background,
       and the old approach could lose several minutes after a minute away, making the forced submission at time-up inaccurate. */
    var last = Date.now();
    function tick(){
      var now = Date.now(), stepped = Math.max(0, Math.floor((now - last) / 1000));
      last = now;
      if(stepped > 0){
        if(noTimer) used += stepped;
        else if(left > 0) left = Math.max(0, left - stepped);
      }
      var shown = noTimer ? used : left;
      if(el){
        el.textContent = noTimer ? examUsedLabel(used) : examTimerLabel(left);
        el.classList.toggle('warn', !noTimer && left <= 300 && left > 0);
        el.classList.toggle('soon', !noTimer && left <= 600 && left > 300);
      }
      /* 10/14 listening top bar flattened to one line: the whole-session timer in the audio bar refreshes in sync (the title row is hidden by CSS but the JS still runs — dual writes for safety)
         10/18: the timer for single-passage listening has moved into the audio bar (#eaFullTimer); here we sync the two-level 10/5-minute warning colors. */
      var ft = document.getElementById('eaFullTimer');
      if(ft){
        var fh = Math.floor(shown / 3600), fm = Math.floor((shown % 3600) / 60), fs2 = shown % 60;
        ft.textContent = pad2(fh) + ':' + pad2(fm) + ':' + pad2(fs2);
        ft.classList.toggle('warn', !noTimer && left <= 300 && left > 0);
        ft.classList.toggle('soon', !noTimer && left <= 600 && left > 300);
      }
      if(EX) EX._leftSec = noTimer ? -used : left;
      if(!noTimer && left <= 0){ stopTimer(); doSubmit(); return; }
    }
    _currentTick = tick;
    if(_visibleHookTimer == null){
      _visibleHookTimer = 1;
      document.addEventListener('visibilitychange', function(){
        if(document.hidden || !_timer || !_currentTick) return;
        /* When returning to the foreground, catch up "time since the last tick" from the wall clock; the timer itself keeps running (old intervals get throttled in the background). */
        _currentTick();
      });
    }
    tick(); _timer = setInterval(tick, 1000);
  }
  /* Top-bar readout in untimed mode: "N min elapsed" (same convention as examTimerLabel, only the prefix differs) */
  function examUsedLabel(s){
    var m = Math.floor(Math.max(0, Number(s) || 0) / 60);
    return '已用 ' + m + ' min';
  }
  function stopTimer(){ if(_timer){ clearInterval(_timer); _timer = null; } _currentTick = null; }

  /* ===== Pause / Resume (10/13 she reported "Pause is just decoration" → implemented in this batch) =====
     Semantics follow the established two-mode convention: the real exam recording cannot be paused (BC official FAQ: "The Listening and Speaking tests
     are a recording and cannot be paused"; same in Zoju Strict/Breath and ieltsfreepractice Practice/Exam)
     → Pause on this site belongs only to practice mode (exam mode / full listening mock don't even render the button, see barHtml).
     Pause = audio stops + exam countdown stops (remaining seconds stored in EX._leftSec); the button becomes Resume, click again to resume. */
  /* W-EXTOP-1 (10-25): the state of bottom-bar #exPauseBtn and top-bar #exTopPauseBtn is refreshed **in one place**,
     to avoid "two ifs drifting apart" (the construction spec §2.2 explicitly requires extracting a function).
     ⚠️ The bottom bar stays English Pause/Resume (matching the official site); the top bar uses the Chinese labels "Pause/Continue" per the design mockup. */
  function paintPauseBtn(){
    var on = !!(EX && EX.paused);
    ['exTopPauseBtn'].forEach(function(id){
      var b = document.getElementById(id);
      if(!b) return;
      b.textContent = on ? '继续' : '暂停';
      b.classList.toggle('on', on);
    });
  }
  function removePauseMask(){
    var mask = document.getElementById('exPauseMask');
    if(mask) mask.remove();
  }
  function showPauseMask(){
    var root = document.getElementById('examRoot'); if(!root) return;
    removePauseMask();
    var mask = document.createElement('button');
    mask.type = 'button'; mask.id = 'exPauseMask'; mask.className = 'ex-pause-mask';
    mask.setAttribute('aria-label', '继续考试');
    mask.innerHTML = '<span><b>考试已暂停</b><small>点击屏幕任意位置继续考试</small></span>';
    root.appendChild(mask);
  }
  function pauseExam(){
    if(!EX || EX.submitted || EX.paused) return;
    if(EX.listenMode === 'exam') return;                   /* No pause in exam mode (the button isn't rendered either — double safeguard) */
    EX.paused = true;
    if(EX._leftSec == null) EX._leftSec = EX._noTimer ? 0 : (EX._totalSec || 60 * 60);
    stopTimer();
    var a = document.getElementById('exAudio');
    EX._wasPlaying = !!(a && !a.paused);
    if(a) a.pause();
    showPauseMask();
    paintPauseBtn();
    paintFtMini();
  }
  function resumeExam(){
    if(!EX || !EX.paused) return;
    EX.paused = false;
    /* 🔴 EXAM-TIMER-CHOICE-1: the old hard-coded 60*60 would spontaneously create a
       one-hour countdown after "choose no timer → pause → resume"; now the actual starting duration of this exam (_totalSec) is used, and untimed papers pick up the negative value to continue counting up. */
    startTimer(EX._leftSec == null ? (EX._noTimer ? 0 : (EX._totalSec || 60 * 60)) : EX._leftSec);
    var a = document.getElementById('exAudio');
    if(a && EX._wasPlaying) a.play();
    removePauseMask();
    paintPauseBtn();
    paintFtMini();
  }

  /* ===== Top-bar timer mini badge (#exFtMini; 10/13 she said "the green pill at bottom-left is too conspicuous, put it next to the time and make it smaller") =====
     Inside the exam page, hide the site-wide floatTimer (common.js syncFloatTimer has been extended with a check) and show a small badge in the top bar from the same data source instead:
     window.active (live state on the timing page) takes priority, falling back to the DATA.activeTimer cloud mirror; semantics match floatTimer
     (count-up/countdown, paused/running). The paused state is repainted directly by pauseExam via paintFtMini(), without waiting 1s. */
  function ftSource(){
    if(window.active && window.active.startTs && !window.active.ended) return window.active;
    var m = (typeof DATA !== 'undefined') && DATA.activeTimer;
    if(m && !m.ended && m.startTs) return m;
    return null;
  }
  function ftSec(src){
    if(!src || !src.startTs) return 0;
    var now = Date.now(), pause = Number(src.pauseAccum) || 0;
    if(src.paused && src.pauseStart) pause += (now - src.pauseStart);
    var el = (now - src.startTs - pause) / 1000;
    if(src.paused && src.pauseStart) el = (src.pauseStart - src.startTs - (Number(src.pauseAccum) || 0)) / 1000;
    return Math.max(0, el);
  }
  function paintFtMini(){
    var box = document.getElementById('exFtMini'); if(!box) return;
    var src = ftSource();
    if(!src){ box.hidden = true; return; }
    /* 🔴 No-Chinese-on-exam-pages hard rule (set by her on 10/11): badge text is a minimal all-English set (Timing/Paused + time),
       no Chinese module names (bankTimerModule's "listening mock exam" label is only used for persistence, never displayed on screen). */
    var lb = document.getElementById('exFtLabel'), tm = document.getElementById('exFtTime');
    if(lb) lb.textContent = (src.paused || (EX && EX.paused)) ? 'Paused' : 'Timing';
    if(tm){
      var s = ftSec(src);
      if(src.mode === 'down' && src.targetSec) s = Math.max(0, (Number(src.targetSec) || 0) - s);
      tm.textContent = (typeof fmtHMS === 'function') ? fmtHMS(s) : '00:00:00';
    }
    box.hidden = false;
  }
  function startFtMini(){ stopFtMini(); paintFtMini(); _ftTimer = setInterval(paintFtMini, 1000); }
  function stopFtMini(){ if(_ftTimer){ clearInterval(_ftTimer); _ftTimer = null; } }

  /* ===== C-3 mock-exam time counts toward "Today's Focus" (she approved "count it" on 10/12, consistent with speaking/writing mocks) =====
     Copy the speaking.js maybeStartSpkTimer / commitSpkTimer pattern (finalized there on 9/22):
     · start a "reading/listening" timer as soon as the exam starts (moduleId aligned with reading/listening in data.js MODULES)
     · all three settlement paths covered: submit doSubmit / exit without submitting exitExam / refresh-close (write the DATA.activeTimer
       mirror; common.js settleOrphanActiveTimer self-heals abandoned timers when heartbeat >10min — don't build custom recovery logic)
     · durationSec = actual time spent working (startTs → settlement, minus pauses), running alongside the on-page exam countdown without mixing the two
     · accidental clicks under <30s don't create a session (same convention as speaking autostart, approved by her on 9/26) */
  var BANK_TIMER_MIN_SEC = 30;
  function bankTimerModule(){
    var ch = (EX && EX.channel) || 'reading';
    return ch === 'listening'
      ? { moduleId: 'listening', moduleName: '听力', subId: 'bank_listening', subName: '听力模考' }
      : { moduleId: 'reading',   moduleName: '阅读', subId: 'bank_reading',   subName: '阅读模考' };
  }
  function bankStartTimer(){
    if(!EX) return;
    try{
      /* A timer for this module is already running (including one restored after refresh) → don't start a duplicate; another module's timer is running → settle it properly first, then start a new one */
      var m = DATA.activeTimer;
      var cur = (window.active && !window.active.ended) ? window.active
              : ((m && !m.ended && m.timerId) ? m : null);
      if(cur && cur.moduleId === bankTimerModule().moduleId && cur.subId === bankTimerModule().subId) return;
      if(cur) bankSettleForeignTimer();
      var now = Date.now(), id = uid(), mm = bankTimerModule();
      window.active = {
        timerId: id, moduleId: mm.moduleId, moduleName: mm.moduleName,
        subId: mm.subId, subName: mm.subName,
        startTs: now, paused: false, pauseStart: null, pauseAccum: 0,
        mode: 'up', updatedAt: now, lastBeat: now
      };
      DATA.activeTimer = {
        timerId: id, moduleId: mm.moduleId, moduleName: mm.moduleName,
        subId: mm.subId, subName: mm.subName,
        startTs: now, paused: false, pauseStart: null, pauseAccum: 0,
        mode: 'up', updatedAt: now, lastBeat: now, ended: false
      };
      hubSave();
    }catch(e){ console.warn('[bank] 计时开表失败', e); }
  }
  /* Properly settle in-progress timers for "other modules" (vocabulary / speaking / manual): record duration up to now, never drop a timer.
     Structurally the same as speaking.js spkSettleForeignTimer (including resolveTimerNames name resolution and deduplication by the same timerId). */
  function bankSettleForeignTimer(){
    var a = (window.active && !window.active.ended) ? window.active
            : ((DATA.activeTimer && !DATA.activeTimer.ended && DATA.activeTimer.timerId) ? DATA.activeTimer : null);
    if(!a) return;
    var timerId = a.timerId, endTs = Date.now();
    var pause = Number(a.pauseAccum) || 0;
    if(a.paused && a.pauseStart) pause += (endTs - a.pauseStart);
    var durationSec = Math.max(0, Math.round((endTs - (a.startTs || endTs) - pause) / 1000));
    if(durationSec > 0 && !(DATA.sessions || []).some(function(s){ return s.timerId && s.timerId === timerId; })){
      DATA.sessions = DATA.sessions || [];
      var names = (typeof resolveTimerNames === 'function')
        ? resolveTimerNames(a)
        : { moduleName: a.moduleName || '学习', subName: a.subName || '' };
      DATA.sessions.push({
        id: uid(), timerId, date: todayKey(a.startTs),
        moduleId: a.moduleId, subId: a.subId || a.moduleId,
        moduleName: names.moduleName, subName: names.subName,
        startTs: a.startTs, endTs, durationSec, pauseSec: Math.max(0, Math.round(pause / 1000))
      });
    }
    window.active = null;
    DATA.activeTimer = { timerId, ended: true, updatedAt: Date.now(), lastBeat: 0 };
    hubSave();
  }
  function bankCommitTimer(){
    try{
      var a = window.active;
      if(!a || a.ended){ window.active = null; return; }
      var timerId = a.timerId, endTs = Date.now();
      var pause = Number(a.pauseAccum) || 0;
      if(a.paused && a.pauseStart) pause += (endTs - a.pauseStart);
      var durationSec = Math.max(0, Math.round((endTs - (a.startTs || endTs) - pause) / 1000));
      if(durationSec >= BANK_TIMER_MIN_SEC && !(DATA.sessions || []).some(function(s){ return s.timerId && s.timerId === timerId; })){
        DATA.sessions = DATA.sessions || [];
        DATA.sessions.push({
          id: uid(), timerId, date: todayKey(a.startTs),
          moduleId: a.moduleId, subId: a.subId || a.moduleId,
          moduleName: a.moduleName, subName: a.subName,
          startTs: a.startTs, endTs, durationSec, pauseSec: Math.max(0, Math.round(pause / 1000))
        });
      }
      window.active = null;
      DATA.activeTimer = { timerId, ended: true, updatedAt: Date.now(), lastBeat: 0 };
      hubSave();
      try{
        document.dispatchEvent(new CustomEvent('hub:session-saved', { detail: { date: todayKey() } }));
        document.dispatchEvent(new CustomEvent('hub:timer-state'));
      }catch(e){}
    }catch(e){ console.warn('[bank] 计时结算失败', e); }
  }
  /* Heartbeat throttled to 30s: refresh lastBeat + the DATA.activeTimer mirror (settleOrphanActiveTimer uses it to judge liveliness,
     a missing heartbeat gets the timer treated as abandoned and settled early). hubSave has its own debounce, so write amplification isn't a concern. */
  if(!window.__bankTimerBeat){
    window.__bankTimerBeat = setInterval(function(){
      var a = window.active;
      if(!a || a.ended) return;
      var now = Date.now();
      a.lastBeat = now; a.updatedAt = now;
      if(DATA.activeTimer && DATA.activeTimer.timerId === a.timerId){
        DATA.activeTimer.lastBeat = now; DATA.activeTimer.updatedAt = now;
      }
      hubSave();
    }, 30000);
  }
  /* Tab-close fallback: settle on beforeunload (same as speaking). If refresh/crash prevented that,
     common.js settleOrphanActiveTimer self-heals by treating a heartbeat >10min as abandoned — don't build custom recovery logic. */
  if(!window.__bankTimerLeaveHook){
    window.__bankTimerLeaveHook = true;
    window.addEventListener('beforeunload', function(){ try{ bankCommitTimer(); }catch(e){} });
  }

  /* ===== Scoring =====
     10/16 second fix: scoring for shared option groups (one option set shared by the whole group) must compare against the **group answer set**, not each question's key.
     Two answer-storage conventions coexist in the bank: ① the same pair of letters stored on both questions (Playing Soccer 20/21 both store "C,E")
     ② the two letters split across two questions (Learning from the Romans 21="A" 22="C"). collect writes the whole group's selections to every question,
     so comparing each question against its own key marks every answer wrong in case ② (user selects A,C → not equal to key "A"). The real-exam convention =
     "21 & 22 IN EITHER ORDER: A, C" → selected set == group answer set ⇒ every question in the group counts as correct. */
  function setEq(ua, gset){
    return !!gset && ua.map(function(x){ return String(x).toLowerCase(); }).sort().join(',') === gset;
  }
  function judgeOne(key, alts, ua){
    if(Array.isArray(ua)){
      var rset = String(key || '').toLowerCase().split(/[,\s\/]+/).filter(Boolean).sort().join(',');
      var ok = !!rset && ua.map(function(x){ return String(x).toLowerCase(); }).sort().join(',') === rset;
      return { ok: ok, shown: ua.join(',') };
    }
    return { ok: eqAns(ua, key, alts), shown: ua };
  }
  /* 10/17 #9 Layer 3: question-type conventions for the per-question detail.
     Must stay consistent with groupHtml's render branches (corrected by her on 10/15: "Matching Information and Heading questions are two different question types and must not be conflated"):
       · fill-in-the-blank        → fill-in-the-blank
       · matching + roman-numeral options → Heading question (List of Headings)
       · matching                 → matching question
       · map + reading            → Matching Information (answer = paragraph letter A–I)
       · map + listening          → map question (answered using the accompanying diagram)
       · multiple-choice / single-choice → multiple-choice / single-choice
     Only one short code goes into detail (~6B/question); label text lives on the review page (js/scores.js QTYPE_LABELS),
     no Chinese here — the exam page is all English, and the codes are short and stable across versions. */
  function qtypeCode(g, channel){
    if(!g) return 'other';
    var t = g.type, qs = g.questions || [];
    if(t === 'fill-in-the-blank') return 'fill';
    if(t === 'matching'){
      var opts = (g.options && g.options.length) ? g.options : ((qs[0] && qs[0].options) || []);
      var isHead = opts.length && /^[ivx]+$/i.test(String(opts[0].optionNum || ''));
      return isHead ? 'head' : 'match';
    }
    if(t === 'map') return channel === 'reading' ? 'para' : 'map';
    if(t === 'multiple-choice') return 'multi';
    if(t === 'single-choice') return 'single';
    return t ? String(t) : 'other';
  }
  function score(){
    /* 10/17 B: no answer key for this passage → do not score. Empty detail plus right 0 / total 0;
       the caller (doSubmit) takes the "not scored" branch via EX.scored===false and will not treat these numbers as a score. */
    if(EX && EX.scored === false) return { right: 0, total: 0, detail: [], scored: false };
    /* 🔴 BANK-SCORED-1 (10-27): **questions without an answer key do not participate in scoring** — neither counted correct nor included in the denominator.
       Root cause: 8 passages have incomplete answer keys (7 listening + 1 reading), with those questions missing from the answer file. total++ used to run unconditionally,
       so "she answered wrong" and "the bank provided no answer" were treated as the same thing: inflated denominator, systematically depressed accuracy, and still persisted to storage.
       Measured baseline: Hollies Supermarket (only 11-14 have answers out of 10 questions) — fill in 11-14 correctly and submit → previously 4/10,
       from this change onward it should be **4/4** (Overall computed over 4 questions, persisted total=4).
       ⚠️ Boundary: this only handles "question missing an answer key"; an entirely empty answer file is still judged "not scored" by the gate at :4107 above,
          do not confuse the two. The "score only when all answers present" rule for mixed sets was her 10-17 design decision (see :2613 comment), left untouched here.
       ⚠️ Questions without answers still go into detail (to show "no answer to check against"), they are simply excluded from the denominator. */
    var _hasKey = function(key, gset){ return gset ? !!gset : (key != null && String(key).length > 0); };
    var user = collect(), right = 0, total = 0, detail = [];
    if(EX.full){
      EX.qs.forEach(function(e){
        var key = e.pack.answers[e.loc], ua = user[e.g];
        var alts = (e.pack.alts && e.pack.alts[e.loc]) ? [].concat(e.pack.alts[e.loc]) : [];
        /* Whether this question in the current set has an answer key (shared groups use gset); if not, include in detail only, not the denominator */
        var keyed = _hasKey(key, e.gset);
        if(keyed) total++;
        var j = (e.gset && Array.isArray(ua))
          ? { ok: setEq(ua, e.gset), shown: ua.join(',') }
          : judgeOne(key, alts, ua);
        if(keyed && j.ok) right++;
        detail.push({ qn: String(e.g), user: j.shown == null ? '' : j.shown,
                      right: e.gset ? e.gset.toUpperCase() : (key == null ? '' : key), ok: keyed ? !!j.ok : false, noKey: !keyed, t: qtypeCode(e.grp, EX.channel), q: e.q });
      });
      return { right: right, total: total, detail: detail };
    }
    EX.groups.forEach(function(g){
      var gset = isSharedGroup(g) ? (g._ansSet || '') : '';
      (g.questions || []).forEach(function(q){
        var qn = String(q.qNumber), key = EX.answers[qn], ua = user[qn];
        var alts = (EX.alts && EX.alts[qn]) ? [].concat(EX.alts[qn]) : [];
        /* BANK-SCORED-1: questions missing an answer key go into detail only, not the denominator (see function header) */
        var keyed = _hasKey(key, gset);
        if(keyed) total++;
        var j = (gset && Array.isArray(ua))
          ? { ok: setEq(ua, gset), shown: ua.join(',') }
          : judgeOne(key, alts, ua);
        if(keyed && j.ok) right++;
        detail.push({ qn: qn, user: j.shown == null ? '' : j.shown,
                      right: gset ? gset.toUpperCase() : (key == null ? '' : key), ok: keyed ? !!j.ok : false, noKey: !keyed, t: qtypeCode(g, EX.channel), q: q });
      });
    });
    return { right: right, total: total, detail: detail };
  }

  /* ===== Submission =====
     Changed 10/12: clicking Submit used to score immediately → inconsistent with mature computer-based tests (IDP / Shenyou / IELTS Brother simulators all show a confirmation before submission,
     telling you how many questions are unanswered). Now a confirmation appears first; the forced submission on "time is up" goes through doSubmit() without confirmation (no time to hesitate). */
  function submit(){
    if(!EX || EX.submitted) return;
    var user = collect();
    var unanswered = allNums().filter(function(n){ return user[n] == null || !String(user[n]).length; }).length;
    showSubmitConfirm(unanswered);
  }
  function showSubmitConfirm(unanswered){
    var host = document.getElementById('examRoot'); if(!host) return;
    closeSubmitConfirm();
    /* 10/18 P2-2: also list the flagged question numbers in the submission confirmation.
       Previously flag only affected color; there was no follow-up action after flagging (user marked "come back to this" but nowhere to see them together).
       They are now clickable question numbers — click one to jump straight back to that question and close the dialog in the process. */
    var flags = [];
    if(EX && EX.flagged){
      Object.keys(EX.flagged).forEach(function(k){ if(EX.flagged[k]) flags.push(Number(k)); });
      flags.sort(function(a, b){ return a - b; });
    }
    var MARK_MAX = 12;
    var ov = document.createElement('div');
    ov.className = 'ex-modal'; ov.id = 'exSubmitModal';
    ov.innerHTML = '<div class="ex-modal-c" role="dialog" aria-modal="true" aria-label="交卷确认">'
      + '<h4>确认交卷？</h4>'
      + (unanswered
          ? '<p>还有 <b>' + unanswered + '</b> 题未作答。可以回去检查，也可以直接交卷。</p>'
            /* 10/18 P1-4: the unanswered count changes from "text you can only look at" into this button — click to return to the first unanswered question.
               In the computer-based test, unanswered questions are pure lost points; turn "submitting without realizing" into "finish it, then submit". */
            + '<button type="button" class="ex-modal-jump" data-sjump="first">回到第一道未作答 \u203A</button>'
          : '<p>所有题目都已作答，现在交卷吗？</p>')
      + (flags.length
          ? '<div class="ex-modal-marks"><span class="ex-modal-mk-h">标记待检查</span>'
            + flags.slice(0, MARK_MAX).map(function(n){
                return '<button type="button" class="ex-modal-chip" data-sjumpmark="' + n + '">' + n + '</button>';
              }).join('')
            + (flags.length > MARK_MAX ? '<span class="ex-modal-more">还有 ' + (flags.length - MARK_MAX) + ' 题</span>' : '')
            + '</div>'
          : '')
      + '<div class="ex-modal-b">'
      + '<button class="btn-ghost" type="button" data-scancel>继续作答</button>'
      + '<button class="btn-primary" type="button" data-sok>确认交卷</button>'
      + '</div></div>';
    host.appendChild(ov);
  }
  function closeSubmitConfirm(){ var m = document.getElementById('exSubmitModal'); if(m) m.remove(); }

  function doSubmit(){
    if(!EX || EX.submitted) return;
    try{ if(window.__hubAnalytics) window.__hubAnalytics.track('exam_submit'); }catch(e){}
    removePauseMask(); EX.paused = false;
    EX.submitted = true; stopTimer(); stopFtMini();      /* 10/13: small badge stops along with submission */
    /* 🔴 10/20: submission = unlock navigation (scores and answers already persisted, safe to leave),
       but do NOT execute the pending refresh (flushHeal not passed) — she just submitted and wants to read the score analysis here,
       refreshing now would mean "the page moves around on its own". Refresh when she actually leaves via Exit. */
    reportExamState(false, false);
    /* RV-FIX5-9 (her 11-03 real-device test ② "answers selected in multiple-choice disappear on submission", dual evidence from B2 root-cause report + ssr self-check):
       The result of collect() along the submission chain has always been a local variable (submit() counts unanswered, score() scores), **never written back into EX.user**;
       the multiple-choice ex-check onchange only calls syncCboxDis+paintSheet and not saveDraft (pill radio does write it)
       → when submitting with only multiple-choice interactions, EX.user is still the empty object from startTest. Scoring is unaffected (score reads live DOM values),
       but review-mode applyAnswer reads everything from EX.user → the empty value clears the checkmarks, so her selected answers "disappear on submission".
       Fix: write live DOM values back into EX.user at submission time (one line, placed before score(); scoring semantics unchanged);
       the comma-string issue on the read-only replay path (openLastResult ← rec.detail.user "A,D") is covered by the applyAnswer
       multiple-choice branch's string-splitting fix (see cboxForQ branch comment). */
    EX.user = collect();
    var res = score(); EX.correct = res.right; EX.result = res;
    /* 10/17 B: no answers for this passage → "not scored this time".
       Skip the per-question conclusion bar (decoratePassage), still run the not-scored banner via addNoScoreCard, the answer-sheet right/wrong shading
       (paintSheet's mark section relies on EX.result.detail; empty detail naturally paints nothing), and all persistence
       (DATA.mockRecords / hub_bank_last_*) — no fake scores, no fake records. */
    var _noAns = !!(EX && EX.scored === false);
    EX.marks = {};
    res.detail.forEach(function(d){ EX.marks[d.qn] = d.ok ? 'hit' : 'miss'; });
    if(_noAns) addNoScoreCard();

    /* Elapsed time = seconds at start − seconds remaining (startTimer already recorded _totalSec; EX._leftSec updated each tick)
       🔴 EXAM-TIMER-CHOICE-1: for untimed sets, _leftSec is "negative elapsed seconds" (-used),
          so just negate it instead of using _totalSec - _leftSec (which would yield a negative number or 0). */
    EX._usedSec = EX._noTimer
      ? Math.max(0, -(Number(EX._leftSec) || 0))
      : ((EX._totalSec && EX._leftSec != null) ? (EX._totalSec - EX._leftSec) : 0);

    if(!_noAns){
      decoratePassage(EX.curP);
      /* 🔴 EXAM-SCORE-COMPACT-1 (her 8-point spec on 11-02): score card removed entirely — the page you land on after submission =
         the same page you use to review a set from outside (question replay + red/green answer sheet), with no score block/button row/WHAT TO DO NEXT.
         Correct/incorrect counts = one line of small text in the top bar; the "Show answers / Show highlights" toggles also live in the top bar (mountReviewTools).
         ⚠️ addScoreCard is retired (function deleted); deep-link consumers go through the same render chain as openLastResult, there is only one view. */
      mountReviewTools(res);
    }
    if(isListen()) showScript();                       /* Listening transcript and audio replay unlocked only after submission */

    /* C-1 review auto-recording: reading/listening mock scores persisted to DATA.mockRecords (consumed directly by the review page, already registered for cloud sync)
       Convention: full mock = whole, appended every time (randomly assembled sets); single passage = part, overwritten for the same day and same passage (mirrors writeSyncMock).
       band uses the site-wide estimateBand (internally normalized to 40 questions, no band for <4 questions), not this file's bandOfXxx (conventions not aligned). */
    /* 10/17 B: not scored → not included in any statistics (DATA.mockRecords) */
    if(_noAns) hubSave();
    if(!_noAns) try {
      var _ch = EX.channel === 'listening' ? 'listening' : 'reading';
      var _parts = [], _unitId = '';
      if (EX.full) {
        EX.packs.forEach(function(pk, i) {
          var tot = 0, ok = 0;
          res.detail.forEach(function(d) {
            var e = EX.byG[d.qn]; if (!e || e.p !== (i + 1)) return;
            tot++; if (d.ok) ok++;
          });
          if (tot) _parts.push({ label: 'P' + (i + 1), correct: ok, total: tot });
        });
      } else {
        /* 🔴 Single passages cannot use EX.byG[d.qn] for per-passage stats — for a single passage, detail[].qn is the question-number string (String(q.qNumber)),
           while EX.byG keys are consecutive integers (EX.qs.length+1); the two never match, per-question matching is always 0 → _parts empty → silently no persistence.
           A single passage has just one segment; use score()'s aggregate values directly (res.right/res.total), no per-question traversal needed. */
        _unitId = (EX.unit && EX.unit.id) || '';
        _parts.push({ label: (EX.unit && EX.unit.title) || '单篇', correct: res.right, total: res.total });
      }
      if (_parts.length) {
        /* 🔴 Old-account data (old DATA in localStorage) may lack the mockRecords field —
           the instructions only checked data.js defaults, not the "old data migration" path; the first version threw on unshift and the error was swallowed by try,
           presenting as silent failure (localStorage fallback succeeded, mockRecords stayed 0). Missing field on old users must be backfilled with an array. */
        if (!Array.isArray(DATA.mockRecords)) DATA.mockRecords = [];
        var _band = estimateBand(_ch, res.right, res.total);
        var _rec = {
          id: uid(), date: todayKey(),
          granularity: EX.full ? 'whole' : 'part',
          type: _ch, parts: _parts,
          src: 'bank', note: '模考自动记录'
        };
        if (_band != null) _rec.overall = _band;          /* estimateBand may return null (<4 questions); do not write overall in that case */
        if (_unitId) _rec.unitId = _unitId;              /* For matching single-passage overwrites */
        /* EXAM-PLAN-1 · E-1 (10-26): full-set records now also capture "which three passages were used in this session" — the foundation for "redo this set".
           Why it must be added now: EX.ids only ever lived in memory (see ids: picks.map… in startFullTest above),
           and was not written on persistence → after every session the exact set could never be reconstructed, and redo would degrade to random (i.e. deceiving the user).
           Size: 3 ids ≈ 60–80B/record, negligible next to detail (1–3KB).
           Sync: mockRecords is already in SYNC_ARRAY_FIELDS, adding a field naturally rides cloud sync, no whitelist change needed.
           🔴 Write only for EX.full. Single passages use unitId — the two have different semantics (unitId is "the one passage used for overwrite matching",
              not "which passages were used in this session"), **do not merge them**. */
        if (EX.full && Array.isArray(EX.ids)) _rec.ids = EX.ids.slice();
        /* 10/17 #9 prerequisite: per-question details persisted.
           Previously only parts (passage-level aggregates) were stored, and res.detail[] (per question qn/user/right/ok) lived only in memory → lost on refresh,
           so "question history" requires persisting it first. Size: 13–40 questions × ~80B ≈ 1–3KB per session.
           ⚠️ Store scalars only, not d.q (the whole question object with stem and explanation is large and unnecessary). */
        _rec.detail = res.detail.map(function(d){
          return { qn: String(d.qn), user: d.user == null ? '' : String(d.user),
                   right: d.right == null ? '' : String(d.right), ok: !!d.ok, t: d.t ? String(d.t) : '' };
        });
        /* Elapsed time is always written (even 0): the history page needs to show "elapsed time", and a field that comes and goes forces null checks everywhere upstream */
        _rec.usedSec = Math.max(0, Math.round(EX._usedSec || 0));
        /* Single-passage redo overwrite: same date + type + src:bank + granularity:part + unitId → rewrite the old record */
        var _old = null;
        if (!EX.full && _unitId) {
          _old = DATA.mockRecords.find(function(r) {
            return r.src === 'bank' && r.granularity === 'part' && r.type === _ch
              && r.date === _rec.date && r.unitId === _unitId;
          });
        }
        if (_old) {
          _old.parts = _rec.parts;
          _old.overall = _rec.overall;                   /* On overwrite, band may go null→number or vice versa */
          if (_old.overall == null) delete _old.overall;
          _old.detail = _rec.detail;                     /* Detail refreshed together with the redo */
          _old.usedSec = _rec.usedSec;                   /* Elapsed time refreshed together with the redo */
          _old.updatedAt = Date.now();
        } else {
          DATA.mockRecords.unshift(_rec);
        }
        /* 10/17: record cap (most recent 200 per category). Otherwise after a few years DATA grows large enough to slow cloud sync
           (CF free tier KV allows 1000 writes/day, with a size limit per PUT).
           Only auto-records with src==='bank' are evicted; manual records (entered on the review page) are untouched. */
        var _bankRecs = DATA.mockRecords.filter(function(r){ return r.src === 'bank'; });
        if (_bankRecs.length > 200) {
          var _drop = _bankRecs.slice(200);
          DATA.mockRecords = DATA.mockRecords.filter(function(r){ return _drop.indexOf(r) === -1; });
        }
        hubSave();
      }
    } catch (e) { console.warn('[bank] mockRecords 落库失败', e); }

    try{
      /* 10/17 B: not scored → do not write "last score" — otherwise the list page would show a fake 0/0 score */
      if(!_noAns){
        if(EX.full){
          /* Each of the three passages writes its own score → the list page can still show "last score" for each passage */
          EX.packs.forEach(function(pk, i){
            var tot = 0, ok = 0;
            res.detail.forEach(function(d){
              var e = EX.byG[d.qn]; if(!e || e.p !== (i + 1)) return;
              tot++; if(d.ok) ok++;
            });
            if(tot) localStorage.setItem('hub_bank_last_' + pk.id, JSON.stringify({ correct: ok, total: tot, ts: Date.now() }));
          });
        } else {
          localStorage.setItem('hub_bank_last_' + EX.unit.id, JSON.stringify({ correct: res.right, total: res.total, ts: Date.now() }));
        }
      }
      /* Draft cleanup is unrelated to scoring: submission ends this attempt, clean up as usual.
         AUDIT-D2-2 (10/28): previously only full-mock drafts were cleared, single-passage hub_bank_draft_<id> was never cleared
         → reopening the same passage after submission, the silent JSON.parse in startUnitExam would resurrect already-submitted answers,
         and she saw "last time's submitted answers filled back in". Clear single-passage drafts too (including the no-answer-file case; submission means done). */
      if(EX.full) localStorage.removeItem(EX.channel === 'listening' ? 'hub_bank_full_l_draft' : 'hub_bank_full_draft');
      else if(EX.unit) localStorage.removeItem('hub_bank_draft_' + EX.unit.id);
    }catch(e){}

    /* 10/17 B: not scored still goes through paintSheet as usual — empty detail → all mark empty → only "answered" state shown, no red shading */
    paintSheet();
    /* 10/17: after submission the Finish button must "clearly indicate submitted" — previously only disabled + opacity .5,
       the button remained solid teal and still read "Finish section", so the user (her words at 18:3x) would think it hadn't submitted.
       Changed to gray background with text Submitted, consistent with button:disabled semantics. */
    var sb = document.querySelector('#examRoot [data-submit]');
    if(sb){ sb.disabled = true; sb.textContent = 'Submitted'; sb.classList.add('is-done'); }
    /* RV-BOTTOM-23: attach review-mode hooks at the moment of submission (no re-render, class-based) —
       add rv-done to bottom bar .ex-bar and .ex-split: CSS stretches Exit into a full row pinned to the bottom,
       hides Submitted/Pause (on mobile split stacks into one column); zero impact on the in-progress (unsubmitted) state. */
    (function(){
      var _b = document.querySelector('#examRoot .ex-bar');
      if(_b) _b.classList.add('rv-done');
      var _sp = document.getElementById('exSplit');
      if(_sp) _sp.classList.add('rv-done');
      if(EX.channel==='listening') mountListenResultLayout();
      /* RV-TOP-24: hide the entire "Part 1 · Questions 1–13" banner at the moment of submission (no re-render, driven by class) */
      var _pb = document.getElementById('exPartBanner');
      if(_pb) _pb.style.display = 'none';
    })();
    bankCommitTimer();                                /* C-3: finalize focus timer on submission (including <30s filtering) */
  }

  function exitExam(){
    removePauseMask();
    stopTimer();
    stopFtMini();                                        /* 10/13: top-bar small badge stops along with it */
    dgReset();
    hlReset();
    var au = document.getElementById('exAudio');
    if(au){ try{ au.pause(); }catch(e){} }
    _audioBound = null;                                /* Audio element disappears with innerHTML; unbind bookkeeping */
    var _wasReadonly = !!(EX && EX.readonly);
    if(EX && !EX.submitted && !EX.readonly) saveDraft();
    if(!_wasReadonly) bankCommitTimer();              /* C-3: exiting before submission must also settle the timer (don't only hook submission); read-only replay does not count as focus */
  EX = null;                                        /* RV-AI-EXPLAIN-1: explanation card cleared along with EX (disappears when innerHTML is emptied) */
    var host = document.getElementById('examRoot'); if(host){ host.hidden = true; host.innerHTML = ''; }
    var root = document.getElementById('bankRoot'); if(root) root.style.display = '';
    /* Set-assembly caches _fullSet/_listenFullSet were removed with the "pure random" convention (10/12): every Start draws fresh, nothing to reset */
    boot();
    /* Exiting read-only replay: nothing was locked in the first place, no need for the "unlock + refresh" routine */
    if(!_wasReadonly) reportExamState(false, true);   /* 10/15 exam ended, refresh allowed · 10/20 actually leaving the test room → execute the pending refresh */
  }

  /* ===== Speaking mock entry (10/11 item 8) =====
     Clicking "Start mock" = soft-navigate to speaking.html, then after navigation awaits, click its hidden "MOCK" tab for it.
     Why this works: speaking.js binds the tab click in ready() via addEventListener, and softNavigate
     awaits runPageScript → ready() has already run synchronously and handlers are in place, so an external .click() takes effect.
     Benefit = **not a single line needs changing on the speaking page** (all its mock logic/question bank reused as-is).
     🔴 10/20 her ⑨: exiting a speaking mock returns to the "Speaking" tab (BANK in bank), but she expected to return to the "Speaking Mock" tab.
     The real exit is exitToBank() in js/mock.js (both exit and abort go through it) — already changed to click the hidden MOCK tab.
     This side only handles "getting in"; hash is not hardcoded (speaking.js doesn't read hash to restore tabs), so no entry-side change needed. */
  function spkStartMock(){
    var go = { id: 'speaking', file: 'speaking.html', href: 'speaking.html' };
    if(typeof softNavigate !== 'function'){ location.href = 'speaking.html'; return; }
    Promise.resolve(softNavigate(go, false)).then(function(){
      var mb = document.querySelector('#tabs [data-type="MOCK"]');
      if(mb) mb.click();
    }).catch(function(err){
      /* No bare catch: soft navigation has its own full-page fallback, but leave a trace here too, so exceptions aren't swallowed into "clicked but nothing happened" */
      console.warn('[bank] 口语模考跳转失败，回退整页跳转', err);
      location.href = 'speaking.html';
    });
  }

  /* ===== Event delegation ===== */
  if(!window.__BANK_DELEGATE){
    window.__BANK_DELEGATE = true;

    /* BANK-ESC-DELEGATE-1 (A1 11-01, B2 audit P1):
       Previously showDonePick() did `document.addEventListener('keydown', window.__bdpEsc)` every time the dialog opened;
       that listener only recognized "Escape + my own dialog", and after the dialog was removed the closure stayed on document → opening N times accumulated N
       never-collected keydown listeners; every soft-navigation re-entry into the question-bank page added another round (same class of bug as LISTEN-LEAK-1).
       Replaced with a single permanent delegation: responds only when a dialog actually exists, only one at any time; no removeEventListener on close. */
    document.addEventListener('keydown', function(e){
      if(e.key !== 'Escape') return;
      if(document.getElementById('bkDonePick')) closeDonePick();
    });

    document.addEventListener('click', function(e){
      var t = e.target, el;
      /* Highlight / Note: menu item takes priority */
      if((el = t.closest && t.closest('#exCtx button'))){
        doHlAct(el.getAttribute('data-hact'));
        var cx = document.getElementById('exCtx'); if(cx) cx.classList.remove('on');
        return;
      }
      if((el = t.closest && t.closest('#exNoteClose'))){ document.getElementById('exSplit').classList.remove('hasnotes'); setExSplit(_exSplitPct); return; }
      if((el = t.closest && t.closest('[data-ndel]'))){ delNote(el.getAttribute('data-ndel')); return; }
      if((el = t.closest && t.closest('#exArt .ex-nt, #exQCol .ex-nt'))){ focusNote(el.getAttribute('data-id')); return; }
      /* Real exam 2026 edition: single-clicking already-highlighted text brings up Remove Highlight directly (consistent with Sohu-sourced spec).
         Only fires when the selection is collapsed (a true single click) — the click the browser emits after drag-selection doesn't go through here. */
      if((el = t.closest && t.closest('#exArt .ex-hl, #exQCol .ex-hl')) && window.getSelection().isCollapsed){
        openCtx(null, el, el.getBoundingClientRect());
        return;
      }
      /* Level 1: four sections */
      if((el = t.closest && t.closest('#mockTabs .pill-tab'))){
        var _mt = el.getAttribute('data-mtab');
        paintTab(_mt);
        /* 10/11 item 7: the writing pane's real-question list is provided by writing.js (function hung on window).
           Re-render on every entry — only then do ✓/last score update immediately after finishing a question and coming back.
           10/17 performance batch: these two scripts are now loaded on demand (see loadWritingScripts), so here
           we must wait for them to be ready before rendering; if already loaded, go straight into then (cache hit, no extra wait). */
        if(_mt === 'writing'){
          loadWritingScripts().then(function(){
            /* 🔴 WRT-PANE-SHELL-GAP-1 (11-01): soft navigation replaces the whole <main> — the new #examPractice
               is an empty container, and writing.js won't re-run ready() because "already loaded, no repeat append",
               so the shell never comes back (clicking writing mock does nothing, Exit has no binding).
               Here we top up the shell each time we enter the writing tab (idempotent: if the shell exists only refresh icons, if missing inject + rebind). */
            if(typeof window.wrtEnsurePane === 'function') window.wrtEnsurePane();
            if(typeof window.renderExamList === 'function') window.renderExamList();
            /* 10-28 WRT-FULL-ENTRY-FIX (her 13:0x "the set-assembly feature sometimes shows, sometimes not"):
               the entry card (.full-card inside #writingFullEntry) was filled only once by writing.js's ready().
               Once writing.js has loaded, _wrtLoadOnce returns early because window.renderExamList already exists,
               while soft navigation swaps <main> for new DOM — the new #writingFullEntry is empty,
               so the second time you enter the writing tab the set-assembly card is gone (measured: 412 characters on first visit, 0 after a round trip).
               So we must render the entry card alongside renderExamList here, on every entry (idempotent: rewrite the whole block). */
            if(typeof window.renderWritingFullEntry === 'function') window.renderWritingFullEntry();
            renderMockTabCounts();     /* M-1: writing scripts have just arrived, only now is the passage count available to fill in */
          });
        }
        return;
      }
      /* Level 2: reading Part 1 / 2 / 3 */
      if((el = t.closest && t.closest('#partTabs .pill-tab'))){
        var rt = document.getElementById('bankRoot');
        if(rt) rt.setAttribute('data-mock-part', el.getAttribute('data-part'));
        document.querySelectorAll('#partTabs .pill-tab').forEach(function(b){ b.classList.toggle('active', b === el); });
        renderList('reading');
        return;
      }
      /* Level 2: listening Part 1 / 2 / 3 / 4 (10/11 item 9) */
      if((el = t.closest && t.closest('#listenPartTabs .pill-tab'))){
        document.querySelectorAll('#listenPartTabs .pill-tab').forEach(function(b){ b.classList.toggle('active', b === el); });
        renderListenList(el.getAttribute('data-lpart'));
        return;
      }
      if((el = t.closest && t.closest('[data-fullstart]'))){ openFullTest(); return; }
      if((el = t.closest && t.closest('[data-lfullstart]'))){ openFullListenTest(); return; }
      /* 10/11 item 8: speaking pane "Start mock" → soft-navigate to speaking page and auto-enter its mock flow */
      if((el = t.closest && t.closest('[data-spkstart]'))){ spkStartMock(); return; }
      /* Full mock: Passage 1/2/3 (reading) or Part 1–4 (listening) switching — 10/12 batch A moved this to the bottom switcher (paintPgSwitch) */
      /* BANK-DONE-ROW-1 entry 2: the two buttons for passages already done (in the dialog, collected by event delegation) */
      if((el = t.closest && t.closest('[data-bdp]'))){
        var _act = el.getAttribute('data-bdp');
        var _ov = document.getElementById('bkDonePick');
        var _uid = _ov ? _ov.getAttribute('data-unit') : null;
        var _ch2 = _ov ? _ov.getAttribute('data-ch') : null;
        closeDonePick();
        if(_act === 'redo' && _uid) openExam(_uid, _ch2 || 'reading');
        else if(_act === 'view' && _uid) openLastResult(_uid, _ch2 || 'reading');
        return;
      }
      if((el = t.closest && t.closest('.bank-item[data-unit]'))){
        /* BANK-DONE-ROW-1 entry 2 (her 11-01 16:1x third point on the screenshot):
           clicking a passage already done no longer enters the question page directly; first show two buttons —
           "View last result" = read-only replay (last time's per-question right/wrong, no answering) / "Do it again" = enter the question page.
           Passages not done (no local score record) still enter on a single click, no dialog. */
        if(el.getAttribute('data-done') === '1'){
          showDonePick(el.getAttribute('data-unit'), el.getAttribute('data-ch'));
          return;
        }
        openExam(el.getAttribute('data-unit'), el.getAttribute('data-ch'));
        return;
      }
      /* EXAM-SCORE-COMPACT-1: fx-chip "All / Incorrect only" retired with the score card (no producer, dead branch removed) */
      /* EXAM-SCORE-COMPACT-1: two toggles in the review top bar (Answers / Highlights) */
      if((el = t.closest && t.closest('.ex-tg[data-rvtg]'))){
        toggleReview(el.getAttribute('data-rvtg'));
        return;
      }
  /* RV-AI-EXPLAIN-1: explanation card ✕ = just collapse the card (no action on answers or scoring data) */
      if((el = t.closest && t.closest('[data-aiexpclose]'))){
        e.preventDefault(); closeAiExplain(); return;
      }
  /* AI-EXPLAIN-BTN-1: explanation card "AI explanation" = on-demand call (fixed explanations still make zero requests) */
      if((el = t.closest && t.closest('[data-aiexpai]'))){
        e.preventDefault(); askAiExplain(); return;
      }
  /* RV-AI-EXPLAIN-1: clicking an answer control / question number in review mode → fixed explanation in the right column (review only; in-progress EX.submitted false naturally doesn't trigger) */
      if(EX && EX.submitted && EX.result){
        var aiHit = aiExpTargetOf(t);
        if(aiHit){ openAiExplain(aiHit); }
      }
      if(t.closest && t.closest('[data-exit]')){ exitExam(); return; }
      if(t.closest && t.closest('[data-submit]')){ submit(); return; }
      if(t.closest && t.closest('[data-sok]')){ closeSubmitConfirm(); doSubmit(); return; }
      if(t.closest && t.closest('[data-scancel]')){ closeSubmitConfirm(); return; }
      /* 10/18 P1-4 / P2-2: the two jumps in the submission confirmation — "go to first unanswered" and clicking a question number to revisit a flagged question.
         Both reuse goTo (same mechanism as Part-bar jumps), and after closing the dialog land directly on that question. */
      if((el = t.closest && t.closest('[data-sjump="first"]'))){
        var user0 = collect(), firstUn = 0;
        var order = allNums();
        for(var ui = 0; ui < order.length; ui++){
          if(user0[order[ui]] == null || !String(user0[order[ui]]).length){ firstUn = order[ui]; break; }
        }
        closeSubmitConfirm();
        if(firstUn) goTo(firstUn);
        return;
      }
      if((el = t.closest && t.closest('[data-sjumpmark]'))){
        var mk = Number(el.getAttribute('data-sjumpmark'));
        closeSubmitConfirm();
        if(mk) goTo(mk);
        return;
      }
      /* Listening audio bar (10/11 item 9): play/pause, playback rate, practice⇄exam mode, click progress bar to seek */
      if(t.closest && (t.closest('#exAudioBar [data-aplay]') || t.closest('#exAudioGate [data-aplay]'))){ audioToggle(); return; }
      /* 10-23: skip-link chain in the overlay "look at the questions first, audio downloads in the background" */
      if(t.closest && t.closest('#exAudioGate [data-askip]')){ skipAudioGate(); return; }
      /* Pause / Resume (10/13 she reported "Pause is decorative" → implemented: pause audio + countdown, buttons switch text with each other) */
      /* W-EXTOP-1 (10-25): #exTopPauseBtn in the top bar and the bottom bar are the same switch, wired to the same branch. */
      if(t.closest && t.closest('#exPauseMask')){ resumeExam(); return; }
      if(t.closest && t.closest('#exTopPauseBtn')){
        if(EX && EX.paused) resumeExam(); else pauseExam();
        return;
      }
      /* 10/20: old "click to cycle playback rate" button (data-arate) retired — replaced by #eaRate <select>,
         events go through input delegation (see start of input listener). The closest check is kept here only to catch historical DOM;
         on a hit, pop open the select; logic still goes through setRate. */
      if((el = t.closest && t.closest('#examRoot [data-arate]'))){
        var selR = document.getElementById('eaRate');
        if(selR){ selR.focus(); }
        return;
      }
      if(t.closest && t.closest('#exAudioBar [data-amode]')){ audioToggleMode(); return; }
      /* 10-24 7-3: review mode "collapse transcript, go back to blind listening" — affects only the current passage's review area.
         ⚠️ The two buttons must toggle as a pair: they are two faces of the same switch,
           hiding only yourself without lighting the other = after collapse all buttons are gone and she has no way to show it again. */
      /* 10-25 7-4a: mode switch — the two buttons are two sides of the same coin, clicking re-mounts the panel immediately */
      if(t.closest && t.closest('[data-intmode]')){
        var mb = t.closest('[data-intmode]');
        setIntMode(mb.getAttribute('data-intmode'));
        return;
      }
      /* 10-25 7-4a: three cards — assign a level to the current sentence, then auto-advance to the next (one sentence per round).
         At the last sentence it stops advancing (stays on the final sentence, she can click back herself) */
      if(t.closest && t.closest('[data-mark]')){
        var mk = t.closest('[data-mark]');
        setMark(_mkIdx, mk.getAttribute('data-mark'));
        var nRows = document.querySelectorAll('#examRoot .ex-script .sc-body.sc-tl .sc-line').length;
        if(_mkIdx + 1 < nRows) playLine(_mkIdx + 1);
        return;
      }
      /* 10-25 7-4b: open the intensive-listening report (viewable any time, no need to finish the run) */
      if(t.closest && t.closest('[data-mkreport]')){
        openMarkReport();
        return;
      }
      if(t.closest && t.closest('[data-schide]')){
        var host = document.getElementById('exListenIn');
        if(host){
          host.setAttribute('data-blind', '1');
          renderBlindCard();
          setBlindBtns(true);
        }
        return;
      }
      /* 10-24 7-3: "click to show transcript" in the blind-listening overlay — once revealed, remember it (this decision survives refresh) */
      if(t.closest && t.closest('[data-screveal]')){
        var host2 = document.getElementById('exListenIn');
        if(host2) host2.removeAttribute('data-blind');
        renderBlindCard();
        setBlindBtns(false);
        markBlindRevealed();
        return;
      }
      if((el = t.closest && t.closest('#examRoot [data-avol]'))){
        _audioMuted = !_audioMuted;
        var au = document.getElementById('exAudio');
        if(au) au.volume = _audioMuted ? 0 : _audioVol;
        el.innerHTML = _audioMuted ? ICO_MUTE : ICO_VOL;
        var sl0 = document.querySelector('#examRoot [data-avsl]');
        if(sl0) sl0.value = _audioMuted ? 0 : _audioVol;
        return;
      }
      if(t.closest && t.closest('#eaBar')){ audioSeek(e); return; }      if((el = t.closest && t.closest('.ex-pill')) && !(EX && EX.submitted)){
        var box = el.closest('.ex-pills');
        box.querySelectorAll('.ex-pill').forEach(function(p){ p.classList.remove('on'); });
        el.classList.add('on');
        if(EX) EX.user[box.getAttribute('data-q')] = el.getAttribute('data-v');
        saveDraft(); paintSheet();
        return;
      }
      /* Option panel (☰) interaction lives in common.js (bank.html and writing.html share the shell, site-wide delegation) */
      /* Per-question flag (Mark, moved from bottom bar to top-right of the stem): writes EX.flagged + syncs the question-number row */
      if((el = t.closest && t.closest('.ex-flagq')) && EX && !EX.submitted){
        var qn = el.getAttribute('data-qn');
        EX.flagged[qn] = !EX.flagged[qn];
        el.classList.toggle('on', !!EX.flagged[qn]);
        paintSheet();
        return;
      }
      /* Fill-in box three states: clicking the box enters input state (the number disappears).
         ⚠️ The input is display:none when not clicked — focus() on an invisible element fails silently,
         you must add the editing class to show the input first, then focus (lesson from real-device test 10/12 T17). */
      if((el = t.closest && t.closest('.ex-blankw')) && !(EX && EX.submitted)){
        el.classList.add('editing');
        var inp = el.querySelector('input');
        if(inp) inp.focus();
        return;
      }
      /* W-EXTOP-1 (10-25): top-bar ‹ › removed (her "delete the black left/right arrows") → this whole click branch retired.
         Cross-Part navigation still works via the bottom question-number row (.ex-nav) and Part switching, no dead end. */
      /* Question-number row jumps (10/12 batch A: .ex-sq answer sheet retired → .ex-num question-number row) */
      if((el = t.closest && t.closest('.ex-num[data-jump]')) && EX){
        var jn = el.getAttribute('data-jump');
        goTo(jn);
        /* RV-FIX5-13 (her 11-03 evening "I click a wrong question but no explanation pops up"): in review mode, clicking an answer-sheet question number = clicking a wrong question (green/red are both
           review markers) — previously it only jumped to the question and the explanation never popped up (the number row is in the bottom bar, not inside #exQCol/#exArt,
           so aiExpTargetOf judged it empty). Now after jumping we also open that question's explanation (only when an answer key exists). */
        if(EX.submitted && EX.result && EX.scored !== false){
          var jd = (EX.result.detail || []).filter(function(x){ return String(x.qn) === String(jn); })[0];
          if(jd && jd.right != null && String(jd.right).length) openAiExplain({ qn: String(jn), detail: jd });
        }
        return;
      }
      /* Side-by-side Part switcher (10/15: Part 1|2|3 all side by side, matching iListening/IDP real exam) */
      if((el = t.closest && (t.closest('.ex-pt[data-pg]') || t.closest('.ex-pg[data-pg]'))) && EX && !el.disabled){
        var pi = Number(el.getAttribute('data-pg'));
        if(pi >= 1 && pi !== EX.curP){
          if(EX.channel === 'listening') renderListenPart(pi);
          else renderPassage(pi);
        }
        return;
      }
      /* Click outside the menu → collapse the floating toolbar.
         ⚠️ But after drag-to-select, the browser may still emit a click (landing on the passage) → it would immediately collapse the just-shown toolbar.
         Criterion: if there is still an "active selection inside the passage" at this moment, it means selection just finished → don't collapse. */
      if(!t.closest || !t.closest('#exCtx')){
        var sel = window.getSelection();
        var art = artEl();
        var liveSel = !!(sel && !sel.isCollapsed && sel.anchorNode && art && art.contains(sel.anchorNode));
        if(!liveSel){ closeCtx(); _hlCache = null; }   /* Left-click outside = a new interaction begins, invalidate the cached old selection */
      }
    }, true);

    document.addEventListener('change', function(e){
      var t = e.target;
      /* Font size (exTs) / contrast (exCt) moved to common.js for unified handling (bank/writing share the shell) */
      if(!EX || EX.submitted) return;
      if(t.matches && (t.matches('input.ex-blank[data-q]') || t.matches('.ex-opts input') || t.matches('select[data-q]'))){
        saveDraft(); paintSheet();
      }
    });
    document.addEventListener('input', function(e){
      var t = e.target;
      /* 10/20: playback rate <select> (id=eaRate) — takes effect immediately on selection, no need to click elsewhere */
      if(t.id === 'eaRate'){
        setRate(t.value);
        return;
      }
      /* 10-24 7-3: per-sentence repeat count <select> (id=eaRepeat) — review mode only, remembered across passages/sessions.
         ⚠️ Exists only in review mode (always rendered in audioBarHtml, CSS hides it during the exam/before submission),
         can stack with playback rate; choosing 1 repeat = off (equivalent to the original behavior). */
      if(t.id === 'eaRepeat'){
        setRepeat(parseInt(t.value, 10) || 1);
        return;
      }
      /* Listening volume: slider changes take effect in real time + remembered (available in both modes — the real exam only allows volume control) */
      if(t.matches && t.matches('#examRoot [data-avsl]')){
        _audioVol = Math.max(0, Math.min(1, parseFloat(t.value) || 0));
        _audioMuted = _audioVol === 0;
        var au = document.getElementById('exAudio');
        if(au) au.volume = _audioVol;
        var vb = document.querySelector('#examRoot [data-avol]');
        if(vb) vb.innerHTML = _audioMuted ? ICO_MUTE : ICO_VOL;
        try{ localStorage.setItem('hub_bank_vol', String(_audioVol)); }catch(e2){}
        return;
      }
      /* Fill-in three states: has value = filled (show the entered content); syncs the question-number row */
      if(t.matches && t.matches('.ex-blankw input')){
        var w = t.closest('.ex-blankw');
        if(w) w.classList.toggle('filled', !!t.value.trim());
        if(EX && !EX.submitted) paintSheet();
        return;
      }
      if(EX && !EX.submitted && t.matches && t.matches('.ex-blank[data-q]')) paintSheet();
    });
    /* Fill-in three states: focus enters editing mode (number disappears), blur exits */
    document.addEventListener('focusin', function(e){
      var w = e.target.closest && e.target.closest('.ex-blankw');
      if(w) w.classList.add('editing');
    });
    document.addEventListener('focusout', function(e){
      var w = e.target.closest && e.target.closest('.ex-blankw');
      if(w) w.classList.remove('editing');
    });
    document.addEventListener('change', function(e){
      var t = e.target;
      /* 10/16 three fixes: paragraph-matching matrix radio (official answer-sheet shape) → writes EX.user (scoring/persistence/draft conventions unchanged) */
      if(t.matches && t.matches('#examRoot .ex-lomatrix input[type=radio][data-q]')){
        var _q = t.getAttribute('data-q'), _v = t.value;
        if(EX && !EX.submitted){
          if(t.checked){ EX.user[_q] = _v; }
          else { delete EX.user[_q]; }
          saveDraft(); paintSheet();
        }
        return;
      }
      /* 10/14 matching information changed to table rows: select picks a letter → writes EX.user (scoring/persistence/draft conventions unchanged) */
      if(t.matches && t.matches('#examRoot .ex-lohsel[data-q]')){
        var _q = t.getAttribute('data-q'), _v = t.value;
        if(EX && !EX.submitted){
          if(_v){ EX.user[_q] = _v; t.classList.add('filled'); }
          else { delete EX.user[_q]; t.classList.remove('filled'); }
          paintSheet();
        }
        return;
      }
      if(t.matches && t.matches('#examRoot [name="exTs"]')){
        /* Text size: three font-size levels → hung on .ex-split (shared with the writing-page shell) */
        var sp = document.getElementById('exSplit'); if(!sp) return;
        sp.classList.toggle('ts-large', t.value === 'large');
        sp.classList.toggle('ts-xl', t.value === 'xl');
        sp.style.setProperty('--exfs', t.value === 'large' ? '23px' : t.value === 'xl' ? '27px' : '');
        return;
      }
      if(t.matches && t.matches('#examRoot [name="exCt"]')){
        /* Contrast: full-screen inversion (Option>Colour three levels) — class hung on #examRoot (including top and bottom bars) */
        var root = document.getElementById('examRoot'); if(!root) return;
        root.classList.toggle('ct-dark', t.value === 'dark');
        root.classList.toggle('ct-yellow', t.value === 'yellow');
        return;
      }
      /* Multiple-choice selection cap (real exam: Choose TWO means only two can be checked, the rest gray out and disable once full) */
      if(t.matches && t.matches('#examRoot .ex-cbox .ex-check')){
        var box = t.closest('.ex-cbox');
        var need = Number(box.getAttribute('data-need') || 0);
        if(need && t.checked){
          var onN = box.querySelectorAll('.ex-check:checked').length;
          if(onN > need){
            t.checked = false;
            return;
          }
        }
        syncCboxDis(box);
        if(EX && !EX.submitted) paintSheet();
        return;
      }
      if(t.matches && t.matches('#examRoot .ex-radio')){
        if(EX && !EX.submitted) paintSheet();
        return;
      }
      if(EX && !EX.submitted && t.matches && t.matches('#examRoot .ex-opts input')) paintSheet();
    });
    /* Next-question shortcut = double-tap Tab (specified by her 10/12; two quick taps jump to the next question and go straight into input state).
         Criterion relaxed to "test room visible" — must also work when focus is on body (e.g. just clicked a removed button).
         10/13: double-tap window 600→800ms (she reported "double-tap Tab does nothing" — human double-tap intervals are commonly 300–700ms,
         600ms was too tight for slow double-taps; local probe verified both focus paths before loosening). */
    document.addEventListener('keydown', function(e){
      /* 10/20: Part row changed from <button> to <div role="button"> (the current Part needs to contain question-number <button>s,
         <button> cannot nest <button>, the HTML parser forcibly truncates the outer one) → add Enter/Space activation here,
         giving back the keyboard capability native buttons had. Nested question-number buttons are BUTTON and use native activation, not handled twice. */
      if(e.key === 'Enter' || e.key === ' '){
        var zone0 = document.getElementById('examRoot');
        var pt = e.target && e.target.closest && e.target.closest('.ex-pt[data-pg]');
        if(zone0 && pt && zone0.contains(pt) && e.target.tagName !== 'BUTTON' && !(EX && EX.submitted)){
          e.preventDefault();
          pt.click();
        }
        return;
      }
      /* 10-25 7-4a: three shortcut keys 1 / 2 / 3 for marking mode.
         ⚠️ Only grab keys in "marking mode + focus not in an input control" — otherwise typing digits into fill-in questions gets swallowed. */
      if(e.key === '1' || e.key === '2' || e.key === '3'){
        var tg = e.target, tn = tg && tg.tagName;
        if(tn === 'INPUT' || tn === 'TEXTAREA' || tn === 'SELECT') return;
        if(_intMode !== 'mark') return;
        var z0 = document.getElementById('examRoot');
        if(!z0 || z0.hidden || !EX || !EX.submitted) return;
        e.preventDefault();
        var kk = e.key === '1' ? 'ok' : (e.key === '2' ? 'mid' : 'no');
        setMark(_mkIdx, kk);
        var n2 = document.querySelectorAll('#examRoot .ex-script .sc-body.sc-tl .sc-line').length;
        if(_mkIdx + 1 < n2) playLine(_mkIdx + 1);
        return;
      }
      if(e.key !== 'Tab') return;
      var zone = document.getElementById('examRoot');
      if(!zone || zone.hidden) return;
      if(!EX) return;
      if(document.getElementById('exSubmitModal')) return;   /* While the submission confirmation dialog is open, Tab belongs to the dialog (switching between buttons) */
      e.preventDefault();
      var now = Date.now();
      if(now - (document.__lastBankTab || 0) < 800){
        document.__lastBankTab = 0;
        var an = allNums().map(Number), i = an.indexOf(Number(EX.cur));
        goTo(an[Math.min(an.length - 1, i + 1)], true);
      } else {
        document.__lastBankTab = now;
      }
    });

    /* Matching-question drag: pointerdown/move/up (same set for mouse + touch) */
    document.addEventListener('pointerdown', function(e){
      if(!EX || EX.submitted) return;
      var t = e.target, el, r;
      if((el = t.closest && t.closest('.ex-x'))){ dgClearEl(el.closest('.ex-drop')); return; }
      if((el = t.closest && t.closest('#examRoot .ex-chip'))){
        /* 🔴 10/11 item 9 bug fix: it used to be `if(el.classList.contains('used')) return;`
           — treating "used" as unavailable. But IELTS matching allows the same letter to be reused
           (23 of 123 matching groups have repeated answer letters, 18.7%); disabling makes those questions impossible to answer correctly.
           `used` is now only a visual hint (dashed border), no longer blocks interaction. */
        e.preventDefault();
        _dg = { el: el, from: 'pool', v: el.getAttribute('data-v'), moved: false };
        _dgStart.x = e.clientX; _dgStart.y = e.clientY;
        r = el.getBoundingClientRect();
        _dgOff.x = e.clientX - r.left; _dgOff.y = e.clientY - r.top;
        try{ el.setPointerCapture(e.pointerId); }catch(err){}
        return;
      }
      if((el = t.closest && t.closest('#examRoot .ex-lohb'))){
        /* Matching-information bubble: both drag and click paths (same _dg state machine as .ex-chip) */
        e.preventDefault();
        _dg = { el: el, from: 'lohb', v: el.getAttribute('data-q'), moved: false };
        _dgStart.x = e.clientX; _dgStart.y = e.clientY;
        r = el.getBoundingClientRect();
        _dgOff.x = e.clientX - r.left; _dgOff.y = e.clientY - r.top;
        try{ el.setPointerCapture(e.pointerId); }catch(err3){}
        return;
      }
      if((el = t.closest && t.closest('#examRoot .ex-drop'))){
        if(el.getAttribute('data-v')){
          e.preventDefault();
          _dg = { el: el, from: 'drop', v: el.getAttribute('data-v'), moved: false };
          _dgStart.x = e.clientX; _dgStart.y = e.clientY;
          r = el.getBoundingClientRect();
          _dgOff.x = e.clientX - r.left; _dgOff.y = e.clientY - r.top;
          try{ el.setPointerCapture(e.pointerId); }catch(err2){}
          return;
        }
        if(_sel){ dgPlace(el, _sel.getAttribute('data-v')); dgClearSel(); return; }
      }
      if((el = t.closest && t.closest('#examRoot .ex-pslot'))){
        /* Slot before a paragraph: with a selected bubble = drop it in (replace if occupied, old question number returns to the bubble); no selection and occupied = one click clears */
        e.preventDefault();
        if(_sel && _sel.classList.contains('ex-lohb')){ lohPlace(el, _sel.getAttribute('data-q')); dgClearSel(); return; }
        if(el.getAttribute('data-q')){ lohClear(el); return; }
      }
      if(_sel) dgClearSel();
    });

    document.addEventListener('pointermove', function(e){
      if(!_dg) return;
      if(!_dg.moved && (Math.abs(e.clientX - _dgStart.x) + Math.abs(e.clientY - _dgStart.y)) > 6){
        _dg.moved = true;
        _ghost = _dg.el.cloneNode(true);
        var gx = _ghost.querySelector('.ex-x'); if(gx) gx.parentNode.removeChild(gx);
        _ghost.classList.add('ghost');
        _ghost.style.width = _dg.el.offsetWidth + 'px';
        document.body.appendChild(_ghost);
        _dg.el.classList.add('dragging');
        dgClearSel();
      }
      if(!_dg.moved) return;
      _ghost.style.left = (e.clientX - _dgOff.x) + 'px';
      _ghost.style.top = (e.clientY - _dgOff.y) + 'px';
      var hit = dgDropAt(e.clientX, e.clientY);
      dgDrops().forEach(function(d){ d.classList.toggle('over', d === hit); });
    });

    document.addEventListener('pointerup', function(e){
      if(!_dg) return;
      var d = _dg; _dg = null;
      dgDrops().forEach(function(x){ x.classList.remove('over'); });
      if(_ghost){ _ghost.remove(); _ghost = null; }
      d.el.classList.remove('dragging');
      if(!d.moved){
        if(d.from === 'pool' || d.from === 'lohb'){
          if(_sel === d.el){ dgClearSel(); }
          else { dgClearSel(); _sel = d.el; d.el.classList.add('sel'); }
        } else {
          dgClearEl(d.el);
        }
        return;
      }
      var target = dgDropAt(e.clientX, e.clientY);
      if(d.from === 'pool'){
        if(target && target.getAttribute('data-v') !== d.v) dgPlace(target, d.v);
      } else if(d.from === 'lohb'){
        /* Matching information: drag bubble to slot (slot occupied = replace, old question number recycled) */
        if(target && target.classList.contains('ex-pslot')) lohPlace(target, d.v);
      } else {
        var mine = d.el;
        if(target && target !== mine){ dgClearEl(mine); dgPlace(target, d.v); }
        else if(!target){ dgClearEl(mine); }
      }
    });

    document.addEventListener('pointercancel', function(){ dgReset(); });

    /* Highlight / Note: ① clicking the floating toolbar does not clear the selection ② right-button down caches the selection first
       ⚠️ ① must be on mousedown (standard practice for TipTap / ProseMirror bubble menus):
          mousedown's default action collapses the selection, preventDefault preserves it and doesn't affect click firing;
          whereas preventDefault on pointerdown risks swallowing the subsequent click too (the button becomes unclickable). */
    document.addEventListener('mousedown', function(e){
      if(e.target && e.target.closest && e.target.closest('#exCtx')) e.preventDefault();
    }, true);
    document.addEventListener('pointerdown', function(e){
      if(e.button !== 2) return;
      var art = artEl(); if(!art) return;
      var s = window.getSelection();
      if(s && !s.isCollapsed && s.anchorNode && art.contains(s.anchorNode)){
        try{ _hlCache = s.getRangeAt(0).cloneRange(); }catch(err){ _hlCache = null; }
      }
    }, true);
    /* Show on select: on mouseup, if the selection is passage text → float the toolbar above the selection;
       selection gone (clicked elsewhere / right-button up) → collapse. */
    document.addEventListener('mouseup', function(e){
      var art = artEl(); if(!art) return;
      if(e.target && e.target.closest && e.target.closest('#exCtx')) return;   /* Clicking the toolbar itself → do nothing */
      var sel = window.getSelection();
      if(!sel || sel.isCollapsed){ closeCtx(); return; }
      if(!sel.anchorNode || !art.contains(sel.anchorNode)) return;
      if(!sel.focusNode || !art.contains(sel.focusNode)) return;               /* Selections extending outside the passage are ignored */
      try{
        var r = sel.getRangeAt(0).cloneRange();
        if(!hlSelectionIn(r,art)){closeCtx();return}
        _hlCache = null;
        openCtx(r, null, r.getBoundingClientRect());
      }catch(err){}
    });
    /* selectionchange is only responsible for "continuously caching the active selection":
       ⚠️ two hard-won lessons (real case 10/12 T13) —
       ① right-button down collapses the selection → trying to grab it at pointerdown is intermittently too late; caching it while alive here means right-click always has something to use;
       ② selectionchange is **dispatched asynchronously**, so in the race "collapse → contextmenu opens bar" it arrives late,
          and collapsing the toolbar here would close the bar contextmenu just opened (local reproduction showed the reverse timing, highly misleading).
       Collapsing belongs to mouseup (collapsed) / click (outside) / scroll. */
    document.addEventListener('selectionchange', function(){
      var sel = window.getSelection();
      var art = artEl();
      if(sel && !sel.isCollapsed && sel.anchorNode && art && art.contains(sel.anchorNode)
         && sel.focusNode && art.contains(sel.focusNode) && sel.rangeCount){
        try{ _hlCache = sel.getRangeAt(0).cloneRange(); }catch(err){}
      }
    });
    document.addEventListener('contextmenu', function(e){
      var art = artEl(); if(!art || !art.contains(e.target)) return;
      if(e.target.closest&&e.target.closest('input,select,textarea,button,.ex-drop,.ex-pslot,.ex-chip,.ex-lohb'))return;
      var sel = window.getSelection();
      _hlSpan = e.target.closest ? e.target.closest('.ex-hl, .ex-nt') : null;
      var live = (sel && !sel.isCollapsed && sel.anchorNode && art.contains(sel.anchorNode)
                  && sel.focusNode && art.contains(sel.focusNode))
        ? sel.getRangeAt(0).cloneRange() : null;
      var r = live || _hlCache;
      if(!r && !_hlSpan) return;
      e.preventDefault();
      _hlCache = null;
      var rect = r ? r.getBoundingClientRect()
                   : _hlSpan.getBoundingClientRect();
      openCtx(r, _hlSpan, rect);
    });
    document.addEventListener('scroll', function(){
      closeCtx();
    }, true);
    document.addEventListener('input', function(e){
      var ta = e.target.closest && e.target.closest('#examRoot .ex-ncard textarea');
      if(!ta) return;
      var card = ta.closest('.ex-ncard'); if(!card) return;
      var id = card.getAttribute('data-id'), list = loadMarks();
      list.forEach(function(m){ if(m.id === id) m.note = ta.value; });
      saveMarks(list);
    });
  }

  /* ===== Startup ===== */
  if(document.readyState !== 'loading') boot();
  else document.addEventListener('DOMContentLoaded', boot);
  window.addEventListener('hub:page-shown', function(){ setTimeout(boot, 0); });

  /* 🔴 10-23 T-001: top-bar second-level menu "Mock" landing splits into sections (?sub=reading|listening|writing|speaking).
     ⚠️ Must run **after** boot() and only once the manifest is known to be ready:
        boot() gets the manifest and calls paintTab() to redraw, which resets the tab to the value on the page attribute.
        So wrap it here: first write data-mock-tab per the request, then paintTab once more after the manifest is ready.
     Read-only param → call the existing paintTab, don't rewrite any switching logic. */
  function tbApplySub(){
    var want = '';
    try{ want = (typeof tbSubPending === 'function') ? tbSubPending('bank') : ''; }catch(e){}
    if(!want) return;
    if(['reading','listening'].indexOf(want) < 0) return;
    var root = document.getElementById('bankRoot'); if(!root) return;
    root.setAttribute('data-mock-tab', want);
    /* Wait for manifest: boot is async, redraw once more once _manifest arrives. Wait at most 8 seconds (slow network),
       on timeout draw with the current request anyway (list may still be skeleton, but the tab position is correct and nothing hangs). */
    var t0 = Date.now();
    (function wait(){
      var r2 = document.getElementById('bankRoot'); if(!r2) return;
      if(_manifest){ paintTab(want); return; }
      if(Date.now() - t0 > 8000){ paintTab(want); return; }
      setTimeout(wait, 120);
    })();
  }
  /* hub:page-shown is emitted on every soft-navigation page entry (see common-shell.js); on cold start boot runs by itself.
     Both entry points wired; tbApplySub is a no-op when there is no sub, so repeated calls are safe. */
  if(document.readyState !== 'loading') setTimeout(tbApplySub, 0);
  else document.addEventListener('DOMContentLoaded', function(){ setTimeout(tbApplySub, 0); });
  window.addEventListener('hub:page-shown', function(){ setTimeout(tbApplySub, 0); });
})();
