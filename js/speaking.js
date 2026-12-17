/* === Speaking question bank (minimal version) · v20260923g (design/87: P2 story-link rebuilt around key points) === */

/* T-009 S-7 (10-26): Zone A (entry-state var + __clearP2Timer/spDraftSave/freqRank/spAutoGrow/
   spAutoGrowAll/renderFreqBanner/spRandomPick — seven functions + FREQ_ORDER/SP_FREQ_GROUPS/SP_ICONS)
   has been merged verbatim into js/sp-core.js — in the soft-navigation defer order, sp-core comes before the entry file, so global vars are established first.
   ready()'s main orchestration stays in this file (plan §5 red line: the 236-line main orchestration must not be split further). */

/* 10-24 T-009 S-6: Zone B (on-demand loading framework lateReady/lateLoad + mock-exam busy state spMockTip / spMockTabBusy)
   has been moved to js/sp-mock.js; Zone L/M (speaking auto timer + Enter-to-next-question hook) has been moved to js/sp-timer.js.
   — moved verbatim, not a character of the function bodies changed. */


/* Idle prewarming after load: by the time the user actually clicks "Materials" it's usually already in place.
   Placed after load (rather than at ready) so it never competes for bandwidth with first-screen CSS / data.js / common.js / speaking.js. */
ready(function(){
  var go = function(){
    /* 🔴 10/20 she reported "clicking speaking mock exam jumps to a loading screen, gets stuck for a while, then jumps to the mock exam page".
        Root-cause chain = on 10/17 mock.js(62KB)+mock-report(9.5KB)+mock-history(7.5KB) were changed to on-demand loading
       (#mockView's data-late-src, the three **serial**) → download only starts when the user clicks "Mock exam" →
       first sees the #mockView empty shell + "Mock exam loading…" → only after download enters the exam room = **visually jumped twice**.
       Two fixes:
         ① Prefetch earlier + guaranteed to trigger within a time limit (originally idle(fn) was called without a timeout,
            and requestIdleCallback can be delayed several seconds when the main thread is busy → her click would always hit the loading state)
         ② Cold path doesn't switch views (see the MOCK branch of spActivateTab): if the script isn't ready, keep the question bank list + show a spinner on the MOCK tab,
            and switch into the exam room in one go once downloaded — only one jump.
       Note: ensureMockLib() in mock.js injects/waits for mock-report itself, so order doesn't need to be guaranteed here;
       just get all three scripts into the HTTP cache before the user acts. */
    var idle = window.requestIdleCallback
      ? function(f){ return window.requestIdleCallback(f, { timeout: 1500 }); }
      : function(f){ return setTimeout(f, 600); };
    idle(function(){
      /* Mock exam first (three serial scripts, 79KB total, most likely to be clicked immediately), materials after it — previously the two lateLoads fired simultaneously and competed for bandwidth */
      lateLoad('mockView').then(function(){ lateLoad('matView'); });
    });
  };
  /* Originally go() only ran after window load. Entering this page via soft navigation, load had long passed (going through the readyState==='complete' branch is fine),
     but on a hard refresh, load waits for all images/fonts to finish → prefetch got pushed very late. Changed to start 300ms after DOM ready:
     requestIdleCallback itself yields to first-screen rendering, so the load event isn't needed as a gate anymore. */
  setTimeout(go, 300);
});

/* ===== SPK-CORE-FALLBACK-1 (11-01) =====
   The form she reported: when scripts fail to download, the page is just an empty shell and nothing responds to clicks, with no clue why.
   js/sp-core.js provides populateFreqOptions / getFiltered / freqTag etc.,
   and speaking.js's init chain calls them directly — missing one means a ReferenceError, the ready callback aborts on the spot,
   and not a single line of renderList / event binding runs afterward; the question card area is completely blank (measured h=2px).
   This takes over only when they are **actually missing**: show a readable notice + retry button, then skip the remaining initialization (otherwise a cascade of errors follows).
   On normal load, missing is an empty array → no branch is entered and the original chain stays byte-for-byte unchanged. */
function spkCoreMissing(){
  return ['populateFreqOptions', 'getFiltered', 'freqTag']
    .filter(n => typeof window[n] !== 'function');
}
function spkShowCoreFail(){
  try{
    var host = document.getElementById('listView');
    if(!host || document.getElementById('spCoreFail')) return;
    var box = document.createElement('div');
    box.id = 'spCoreFail';
    box.className = 'sp-core-fail';
    box.innerHTML = '<div class="sp-cf-t">题库数据没加载出来</div>'
      + '<div class="sp-cf-d">多半是网络抖了一下，点下面重试就行。反复出现的话告诉我。</div>'
      + '<button type="button" class="btn btn-primary sp-cf-btn">重新加载</button>';
    box.querySelector('.sp-cf-btn').addEventListener('click', function(){
      try{ location.reload(); }catch(e){}
    });
    host.insertBefore(box, host.firstChild);
    /* Leave an explicit empty state in the question card area, so people don't stare at blank space wondering if they did something wrong */
    var list = host.querySelector('.sp-list');
    if(list && !list.innerText.trim()) list.innerHTML = '<div class="empty">题库内容还没准备好</div>';
  }catch(e){}
}

ready(() => {
  var _spkMissing = spkCoreMissing();
  if(_spkMissing.length){
    /* Only log, don't throw; no auto-refresh (the 10-23 red line "no auto reload" still stands) */
    try{ console.error('[sp-core-missing] ' + _spkMissing.join(', ')); }catch(e){}
    spkShowCoreFail();
    return;
  }
  $('#tabs').querySelectorAll('[data-type]').forEach(b => {
    b.addEventListener('click', () => {
      const t = b.dataset.type;
      spActivateTab(t);
      // 9/13 fix: the sentence-pattern assembly verification modal is attached to body with z-index 999, so it doesn't disappear when switching tabs → close it first (don't write the replay flag; it should still pop up next time practice is completed)
      if(typeof sentReplayClose === 'function') sentReplayClose();
      // 9/26: switching tabs always exits mock-exam immersion (otherwise the sidebar/tabs stay hidden and only mock-exam content remains on the page)
      try{ document.body.classList.remove('mock-immerse'); }catch(e){}
      /* 10-22 the old sentence-pattern challenge engine (pattern-drill.js / #pdView) was fully retired (her request) → all pdView
         show/hide code here is removed: #pdView is no longer in the page, and writing $('#pdView').hidden again would throw and break the switch flow. */
      $('#listView').hidden = true; $('#detailView').hidden = true; $('#mockView').hidden = true; $('#matView').hidden = true; $('#sentView').hidden = true; $('#coachView').hidden = true;
      if(t === 'PRACTICE'){
        // 10/2: AI coach takes over the "Practice partner" tab with highest priority; next is the design/16 P0 sentence page (sentence-drill.js)
        if(window.__COACH_ON){
          $('#sentView').hidden = true;
          $('#coachView').hidden = false;
          try{ window.__coachShow && window.__coachShow(); }catch(_){}
        } else {
          $('#sentView').hidden = false;
        }
      } else if(t === 'BANK'){
        curType = 'ALL';
        /* SPK-CORE-FALLBACK-1: tab switching must also survive missing scripts (otherwise one click breaks it) */
        if(typeof populateFreqOptions === 'function') populateFreqOptions();
        const cs = $('#catSelect'); if(cs) cs.value = 'all';
        curCat = 'all';
        const ps = $('#partSelect'); if(ps) ps.value = 'all';
        if(window.__spSetPartSeg) window.__spSetPartSeg('P1');
        else curPart = 'P1';
        // Switching back to the question bank still defaults to showing only unpracticed questions
        curState = 'new'; const stSel = $('#stateSelect'); if(stSel) stSel.value = 'new';
        /* 9/19 fix: when switching back to the question bank, clear the search box and curSearch together.
           Previously only the three dropdowns were reset while the search term remained → the list was still filtered by the old keyword (e.g. only 3 left),
           while the dropdowns showed "All", so users mistakenly thought the question bank only had those few questions. Semantics unified as "switch back to bank = return to full set". */
        const ss = $('#spSearch'); if(ss) ss.value = '';
        curSearch = '';
        if(window.__spSyncFselLabels) window.__spSyncFselLabels();
        $('#listView').hidden = false;
        renderList();
      } else if(t === 'MOCK'){
        // 10/2 (she approved): start card / recent records removed — clicking "Mock exam" goes straight into the full-screen exam
        // (window.__mockEnter is exposed by mock.js ready: an unfinished snapshot exists = auto-resume, otherwise start a fresh exam)
        // 10/17 performance batch: mock.js / mock-report.js / mock-history.js changed to on-demand loading (the mock exam tab is currently hidden and the feature isn't enabled).
        // 🔴 10/20 she reported: "clicking the speaking mock exam jumps to this screen, gets stuck for a while, then jumps to the mock exam page".
        //   Root cause = here we **show #mockView first** (revealing the empty shell + "Mock exam loading…" card),
        //          then wait for the three 79KB scripts to download serially before __mockEnter renders the exam room = **two jumps**.
        //   Fix: ① scripts already ready → go in directly (prefetch see the section in ready above; normally they're long downloaded)
        //       ② not ready → **don't switch views**; keep the question bank list as-is and only add a spinner to the MOCK tab;
        //          once downloaded, switch into the exam room in one go = only one jump
        //       ③ only on real failure (network/blocked) switch views to show an error state + retry
        //   Criterion follows her "never switch content, never misplace anything": during loading, not a single pixel in front of her changes.
        if(typeof window.__mockEnter === 'function'){
          $('#mockView').hidden = false;
          spMockTipClear();
          try{ window.__mockEnter(); }
          catch(err){
            console.error('[speaking] 模考进入失败', err);
            spMockTip('<p class="muted" style="margin:0">模考启动失败，请刷新页面重试。</p>');
          }
          return;
        }
        /* Cold path: clicking mock exam immediately upon entering the page, before prefetch has finished */
        $('#listView').hidden = false;        // The tab highlight has already changed, but the content stays on the question bank — no blank flash
        spMockTabBusy(true);
        lateLoad('mockView').then(function(){
          spMockTabBusy(false);
          if(typeof window.__mockEnter === 'function'){
            $('#mockView').hidden = false;
            $('#listView').hidden = true;     // Only now do we actually leave the question bank
            spMockTipClear();
            try{ window.__mockEnter(); }
            catch(err){
              console.error('[speaking] 模考进入失败', err);
              spMockTip('<p class="muted" style="margin:0">模考启动失败，请刷新页面重试。</p>');
            }
            return;
          }
          /* Scripts not in place (network failure / blocked) → show a visible error state + retry button.
             lateLoad doesn't cache the promise on failure (see its catch), so clicking retry reloads;
             retry = clicking the hidden MOCK tab once more, reusing all the logic of this branch — no duplicate implementation. */
          console.error('[speaking] 模考脚本未就绪：__mockEnter 不存在');
          $('#listView').hidden = true;
          $('#mockView').hidden = false;
          const tip = spMockTip('<p class="muted" style="margin:0">模考加载失败（网络问题），请重试。</p>'
            + '<button type="button" class="btn" id="mockLoadRetry" style="margin-top:10px">重试</button>');
          const rb = tip && document.getElementById('mockLoadRetry');
          if(rb) rb.addEventListener('click', function(){
            const mb = document.querySelector('#tabs [data-type="MOCK"]');
            if(mb) mb.click();
          });
        });
      } else if(t === 'MAT'){
        /* 10/17 performance batch: materials.js(47KB) changed to on-demand loading — first show a "loading" placeholder,
           and once the script arrives, matGen.init() takes over (same rule as this project's .bank-loading:
           if loading, say loading; never substitute an empty state). */
        const mv = $('#matView');
        mv.hidden = false;
        if(typeof matGen === 'undefined' || !matGen.init){
          mv.innerHTML = '<div class="card"><p class="muted" style="margin:0">素材加载中…</p></div>';
        }
        lateLoad('matView').then(function(){
          try{ if(typeof matGen !== 'undefined' && matGen.init) matGen.init(); }
          catch(err){ console.error('[speaking] 素材初始化失败', err); }
        });
      } else {
        curType = t;
        populateFreqOptions();
        const cs = $('#catSelect'); if(cs) cs.value = 'all';
        curCat = 'all';
        const ps = $('#partSelect'); if(ps) ps.value = 'all';
        if(window.__spSetPartSeg) window.__spSetPartSeg('P1');
        else curPart = 'P1';
        // Reset the status filter to the default "Unpracticed"
        curState = 'new'; const stSel2 = $('#stateSelect'); if(stSel2) stSel2.value = 'new';
        if(window.__spSyncFselLabels) window.__spSyncFselLabels();
        $('#listView').hidden = false;
        renderList();
      }
    });
  });
  const freqSel = $('#freqSelect'), catSel = $('#catSelect'), partSel = $('#partSelect');
  /* 10/3 B version: the field names of the three filters become floating mini-labels, shown only when a non-"All" value is selected (.sp-fsel.has-val).
     All values live in the existing logic; only this class is a new visual state. */
  const syncFselLabels = () => {
    [['freqSelect', 'freqSel'], ['catSelect', 'catSel'], ['stateSelect', 'stateSel']].forEach(([id, key]) => {
      const sel = document.getElementById(id); if(!sel) return;
      const wrap = sel.closest('.sp-fsel');
      if(wrap) wrap.classList.toggle('has-val', !!sel.value && sel.value !== 'all');
    });
  };
  window.__spSyncFselLabels = syncFselLabels;
  if(freqSel) freqSel.addEventListener('change', e => { curFreq = e.target.value; syncFselLabels(); renderList(); });
  if(catSel) catSel.addEventListener('change', e => { curCat = e.target.value; syncFselLabels(); renderList(); });
  if(partSel) partSel.addEventListener('change', e => { curPart = e.target.value; renderList(); });
  // 10/1 evening (she approved): Part dropdown retired → P1/P2 segmented toggle. Click = show only that Part; click the selected one again = back to all.
  const partSeg = document.getElementById('spPartSeg');
  if(partSeg){
    partSeg.querySelectorAll('button[data-part]').forEach(b => {
      b.addEventListener('click', () => {
        const v = b.dataset.part;
        curPart = v;
        partSeg.querySelectorAll('button').forEach(x => x.classList.toggle('active', x.dataset.part === curPart));
        renderList();
      });
    });
  }
  /* Clear P1/P2 highlights in sync when resetting on tab switch; __spSetPartSeg is used to default-select P1 when returning to the question bank */
  window.__spClearPartSeg = () => { if(partSeg) partSeg.querySelectorAll('button').forEach(x => x.classList.remove('active')); };
  window.__spSetPartSeg = (part) => {
    curPart = part || 'P1';
    if(partSeg) partSeg.querySelectorAll('button').forEach(x => x.classList.toggle('active', x.dataset.part === curPart));
  };
  // design/88: status filter
  const stateSel = $('#stateSelect');
  if(stateSel) stateSel.addEventListener('change', e => { curState = e.target.value; syncFselLabels(); renderList(); });
  populateFreqOptions();
  if(partSeg) partSeg.querySelectorAll('button').forEach(x => x.classList.toggle('active', x.dataset.part === curPart));
  // 9/15: Part dropdown options carry question counts per Part (Zhizhi asked for separate P1/P2 counts, so you can see at a glance how many questions each has)
  (function(){
    const bank = (DATA.speaking || []).filter(s => !s.framework && !/^sp_p[12]_\d+$/.test(s.id || ''));
    const c1 = bank.filter(s => s.type === 'P1').length, c2 = bank.filter(s => s.type === 'P2').length;
    const o1 = partSel && partSel.querySelector('option[value="P1"]'), o2 = partSel && partSel.querySelector('option[value="P2"]');
    if(o1) o1.textContent = 'Part 1（' + c1 + ' 题）';
    if(o2) o2.textContent = 'Part 2（' + c2 + ' 题）';
    const pb1 = document.querySelector('#spPartSeg [data-part="P1"]'), pb2 = document.querySelector('#spPartSeg [data-part="P2"]');
    if(pb1) pb1.textContent = 'P1 · ' + c1;
    if(pb2) pb2.textContent = 'P2 · ' + c2;
  })();
  $('#spSearch').addEventListener('input', () => { curSearch = $('#spSearch').value.trim().toLowerCase(); renderList(); });
  const rndBtn = document.getElementById('spRandomBtn');
  if(rndBtn) rndBtn.addEventListener('click', () => spRandomPick());
  // 10/1 evening (she approved): mock exam is no longer a tab — the "Mock exam" button in the question bank filter row = clicks the hidden MOCK tab (reusing all the switch logic)
  const mockJump = document.getElementById('spMockJumpBtn');
  if(mockJump) mockJump.addEventListener('click', () => { const mb = document.querySelector('#tabs [data-type="MOCK"]'); if(mb) mb.click(); });
  renderFreqBanner();   // T-004: now an empty shell (#freqBanner container removed); the cockpit is rendered by renderList→renderCockpit
  syncFselLabels();    // 10/3 B version: all three filters start at "All" → floating labels don't show
  $('#backBtn').addEventListener('click', () => { $('#detailView').hidden = true; $('#listView').hidden = false; $('#sentView').hidden = true; curDetailId = null; spActivateTab('BANK'); });
  // Default tab = question bank (she approved on the evening of 10/1: question bank before practice + show the question bank first when opening Speaking).
  // Programmatically click the BANK tab: reuse all reset/render logic of the switch branch — no duplicate implementation.
  $('#listView').hidden = true;
  $('#sentView').hidden = true;
  const bankTabBtn = document.querySelector('#tabs [data-type="BANK"]');
  if(bankTabBtn) bankTabBtn.click();
  /* 🔴 10-23 T-001: top bar secondary menu "Speaking" lands on a specific section (?sub=BANK|PRACTICE|MAT).
     Placed after the "programmatically click BANK" above — requests arriving with an explicit parameter take precedence over the default tab.
     Read parameter only → click this page's own tab button (reuse all reset/render of the switch branch — no duplicate implementation).
     If the value is empty/unrecognized, do nothing (stay on the default question bank tab).
     ⚠️ setTimeout(0): after the synchronous ready body there are still open/senttab/drill branches that also change tabs,
        so switching in place would be overwritten (measured: landing with ?sub=MAT still stayed on "Question bank"). */
  setTimeout(function(){
    try{
      const _tbSub = (typeof tbSubPending === 'function') ? tbSubPending('speaking') : '';
      if(_tbSub === 'BANK' || _tbSub === 'PRACTICE' || _tbSub === 'MAT'){
        const _sb = document.querySelector('#tabs [data-type="' + _tbSub + '"]');
        if(_sb) _sb.click();
      }
    }catch(e){}
  }, 0);
  // P1: ?open=<question id> opens the detail directly (used by the materials page coverage matrix question jump) — when jumping to a detail, land on the question bank tab
  try{
    const openId = new URLSearchParams(location.search).get('open');
    if(openId && (DATA.speaking || []).some(x => x && x.id === openId)){
      spActivateTab('BANK');
      $('#sentView').hidden = true;
      $('#listView').hidden = true;
      openDetail(openId);
    }
    // 9/24: the home page's today-tasks jump carries autostart=1 → start timing on landing (she approved: jumping over starts timing directly).
    // maybeStartSpkTimer has its own onboarding guard + doesn't start a second speaking timer if one exists, so repeated calls are safe.
    // ⭐ Must use setTimeout(0): the ready callback runs synchronously during script evaluation, and consts such as SPK_TIMER_MODULE
    //   are declared later in the file (~line 3001) and not yet initialized; calling directly would TDZ and be swallowed by this try (measured by probe 3b).
    if(new URLSearchParams(location.search).get('autostart')){
      setTimeout(() => { try{ window.__spkTimerByJump = true; maybeStartSpkTimer(); }catch(_){} }, 0);
    }
  }catch(_){}
  // design/17 3.5: the review page's "Go practice" carries ?senttab=1 — ensures landing on the practice tab (it's already the default; fallback against other parameters taking over)
  try{
    // 10/5 roadmap ②-2a: the home page's "Do these three things today" → "Practice speaking" lands directly on a random P1 real question.
    // The signal goes through sessionStorage (during soft navigation location.search hasn't been pushState'd yet, so query can't be read);
    // ?drill=p1 is kept as the fallback for direct full-page navigation. Both key and value read from the single definition in common.js (QUICK_DRILL_KEY/VAL).
    let quick = '';
    try{ quick = sessionStorage.getItem(QUICK_DRILL_KEY) || ''; sessionStorage.removeItem(QUICK_DRILL_KEY); }catch(_){}
    if(!quick){ try{ quick = new URLSearchParams(location.search).get('drill') || ''; }catch(_){} }
    if(quick === QUICK_DRILL_VAL && typeof window.__coachQuickP1 === 'function'){
      // setTimeout(0): this section runs synchronously inside ready; coach.js's skeleton/constants may not be ready yet
      // ⚠️ Always keep a console.error in catch: a bare catch(_){} swallows real exceptions into "clicked but nothing happened",
      //   making it impossible to tell what happened during debugging (this is exactly the same silent-failure pattern as this round's signal mismatch).
      setTimeout(function(){
        try{ window.__coachQuickP1(); }
        catch(err){ console.error('[speaking] 落地直接抽题失败', err); }
      }, 0);
    }
    if(new URLSearchParams(location.search).get('senttab')){
      spActivateTab('PRACTICE');
      if(window.__COACH_ON){
        $('#coachView').hidden = false; $('#sentView').hidden = true;
        try{ window.__coachShow && window.__coachShow(); }catch(_){}
      } else { $('#sentView').hidden = false; }
    }
  }catch(_){}
});

/* 10-23 T-009 S-1: Zone C (priority dropdown/filter/frequency tags/status dropdown) moved to js/sp-core.js;
   Zone D (score parsing and statistics) moved to js/sp-stats.js. Both moved verbatim, function bodies unchanged. */

/* 10-23 T-009 S-2: Zone E (renderCountdownBar / renderCockpit / renderList / renderGrouped /
   spCardHtml / refreshScoreAfterDiag) moved to js/sp-list.js — moved verbatim, function bodies unchanged. */

/* 10-24 T-009 S-5: Zone F (detail page and saving) moved as a whole to js/sp-detail.js
   — addLogicSteps / updateWordCount / appendStoryTools / tdSpeakRate /
   openDetail (515 lines, only the address changed; the function body was not split or modified at all) / spGoPracticeCat / gotoNextTopic /
   spBackToListWithFeedback / saveDetail / deleteSpeaking / matLoadStore / matAddDetailBits
   — moved verbatim. */












/* 10-23 T-009 S-4: Zone G (P2 story-linking, design/87) moved as a whole to js/sp-story.js
   — storyWordBudget / spTargetBand / spDiagTierHead / spPersonaLine / spGuideCardHtml /
   spBindMatGuideBtn / chuanMatsText / chuanUserMsg / chuanSysWithMats / chuanFillPh /
   aiStoryLink / planChuan / finalChuan / setStoryLinkBtn / mdInline / copyTextFallback /
   copyStoryText / renderStoryLink / renderStoryLinkV2 / chuanParas / renderChuanFinal /
   extractStoryKeywords / renderChuanSlotFill / renderChuanUnfit / bindStoryTools /
   watchSpeakEnd / resetSpeakBtn, plus the three story-link prompt constants
   SYS_CHUAN_PLAN / SYS_CHUAN_FINAL / CHUAN_AIFILL_SUFFIX and window.buildStoryPlainText —
   moved verbatim, not a character of the function bodies changed. */


















/* A. Finished state (the natural stage keeps producing drafts / finalChuan output; j.fullEn exists). She approved: single version, one full script, no version switching */

/* design/88: one-off keyword extraction for old drafts (no keywords).
   Reuse the speaking_chuan_final metering group (membership gate/quota/minute risk control all identical to draft generation).
   AI success → keywords added to the j object → hubSave persists → re-render in keyword mode;
   AI failure → toast notice + old draft stays as-is (following the iron rule "never persist on AI failure"). */

/* B. Slot-filling state (fit=adaptable and no fullEn): funnel-style mini-questions; answers are written to linkDraft.supplements in real time (not lost when closing the page or switching topics and returning) */

/* C. unfit state: explicitly say it can't be linked, guide the user to add material cards; keep a "force try" exit (supplements empty; the examiner may easily judge it as memorized) */

/* Story-link script toolbar: copy the English script / read the full text aloud (attached for both old and new structures; text always goes through buildStoryPlainText) */
/* Poll read-aloud state: when speechSynthesis stops speaking (finished / cancelled by stop) → restore the button.
   First check delayed ~350ms: after speak() is called, the speaking flag takes a tick to be set; checking immediately would misjudge it as "not playing". */

/* 10-24 T-009 S-4b: Zone H (P3 follow-up questions and AI) moved as a whole to js/sp-p3.js
   — renderP3Step / toggleTranslateP3Q / renderP3All / p3Tier / p3HelperSys / p3ReviewSys /
   parseP3Helper / generateP3Helper / reviewP3Answer / parseP3Review / renderP3ReviewHtml /
   renderP3Helper — moved verbatim, not a character of the function bodies changed. */












/* 10-26 T-009 S-8: Zone I (question card interaction and submission records) moved as a whole to js/sp-q.js
   — questionItemHtml / bindQuestionEvents / renderSubmitRecords / removeSubmitRecord
   — moved verbatim, not a character of the function bodies changed. */

// AI grammar diagnosis (reuses plain-text callRelay, service=speaking_diagnose)

// P2 diagnostic structured rendering (grammar/wording errors merged into one module + improvement suggestions + story material linkage; no scores shown)

// P2 AI correction: grammar corrections + story material linkage suggestions

// Normalize, as far as possible, the non-standard errors AI sometimes returns (string arrays or Chinese descriptions) into an array of objects

// Filter out "self-contradictory" or "forced entries with no real error" items in AI output (fallback)

// Do a token-level diff of two phrases, returning [{type:'same'|'del'|'ins', text}] (split by spaces, case-insensitive matching)

// 9/15 second feedback from Zhizhi: AI often stuffs correct context into original/fix (e.g. original="artificial intelligence is"
// fix="artificial intelligence has been") → reciting the whole segment in green even for correct words. First trim the common prefix/suffix tokens,
// keep only the genuinely different core before diffing, ensuring "correct words never appear twice".

// Mark modifications inline in the original sentence (9/15 Zhizhi final version): strike through the erroneous original text, show the green replacement text side by side directly;
// Pure symbol replacements (AI uses "/" to mean delete the word) show no replacement block, only the strikethrough; no more arrow-comparison format

// Adapt the new AI output (score dimensions at top level + grammar_errors / corrected / lexical / suggestions) to the old backend fields
// (j.score.* / errors / fix / vocabulary / rewrite), so correction rendering, score fallback, and pronunciation takeover logic need no changes
/* 10/3 fix "vocabulary score shows —" (she reported at 21:04: "sometimes when I have it score, it can't produce a vocabulary score")
   Measured root causes (probe outputs/design/_diag_vocab.cjs, verified one by one against 8 AI responses):
     ① The dimension mapping missed top-level `vocabulary` (only `lexical` was mapped) → when AI returns {vocabulary:5.5} in the new format,
        **the entire score block doesn't render** (diagScoreHtml requires at least one basis at the start).
     ② AI occasionally returns only `score.grammar` + `grammar_basis` with `vocabulary` entirely missing → parseScore yields null
        → renders "Vocabulary —" while grammar has a score, creating the split of "grammar scored, vocabulary empty".
        **Can't rely on guessing**: but we can (a) recognize more field names (b) when a score is missing, **clearly tell the user "this time the AI didn't give a vocabulary score" instead of showing "—"**.
     ③ Out-of-range scores (e.g. 12) were displayed directly — IELTS only has 4~8, so they must be clamped; otherwise dirty data like "12" appears. */

// Rough text check: when a sentence has obvious gaps but AI misses them, don't let it enjoy the "no errors = 6" fallback
// 9/26 (she reported the bug): when AI detects an error but doesn't say where, the fallback copy was too vague to be usable.
// Upgrade: local rule detection upgraded to "can give the specific matched fragment + problem type description", pointing it out directly in the fallback (labeled as an in-site rule, not posing as AI).

/* === Score sanitization (9/20 design/76 rewrite) ===
   The old version had a fallback of "no errors = 6 / errors capped at 5.5 / fluency forced to 5.5" — that wasn't the IELTS standard but guesswork,
   and it was the root cause of low scores — deleted entirely. Now only safe clamping is done:
   · Scores must be numbers between 1~9 in 0.5 steps; non-numbers or out-of-range values are discarded (no guessing, no fallback, no unauthorized inflation)
   · Fluency and pronunciation need audio to score and can't be scored from text — always left empty; never let AI sneak one out
   · overall is computed uniformly by parseScore; anything from AI is deleted to avoid inconsistent standards */
/* 10-23 T-009 S-1: clampBand / normalizeScore moved to js/sp-stats.js (plan §3 semantics belong to Zone D) */

// Render inline note-style corrections (fallback: used when the original sentence can't be located; 9/15 removed arrows, strikethrough + green replacement side by side)

// Render the diagnostic structured card (P1: grammar/wording errors merged into one module, no scores shown)
/* === Score block in diagnostic results (9/20 design/76) ===
   Show only the "Grammar" and "Vocabulary" items actually scored under the official band descriptors + their respective bases;
   fluency and pronunciation are explicitly marked "awaiting recording", never left blank to make people think they were scored.
   Old-format data has no basis (scoring evidence), so the score block is simply not shown here — scores must be able to justify themselves. */

/* 10/1 she approved: the "My grammar mistakes" module is fully retired — diagnostic results no longer offer the "add to sentence practice" button,
   diagCollectBar/bindDiagCollect deleted; the correction display of the diagnosis itself is kept. */

/* 9/22: Highlight the genuinely changed fragments in the "Improved expression" (she reported "can't tell which word is actually a bad collocation").
   Take the cleaned fix candidates ("A / B" multiple candidates tried one by one) and do word-boundary matching in rewrite; on a hit, wrap in .diag-hl.
   For overlapping ranges keep only the first hit (longer fragments first); output the rest escaped as-is, never altering the copy itself. */


// "✨ AI assist": based on the universal-material persona, generate a 3-4 sentence English answer in one click (1st sentence stance + 2-3 sentences reasons), fill it into the answer box



/* === Universal material generator: unified into js/materials.js (the speaking page's MAT tab and materials.html share one copy of the code)
   Pin most-familiar / current-season bank injection / coverage matrix / season-change remapping / quality-check soft threshold are all in that implementation.
   Root-cures the dual-copy drift incident: previously this file's independent copy couldn't receive materials.js's ongoing improvements, and what users saw on the
   speaking page's "Materials" tab was still the old version (no season-change banner/pinning/matrix). materials.js registers
   window.matGen.init into window.__hubRenderers itself (seamless re-render after cloud sync merge). === */


