/* ==========================================================================
   sp-core.js · speaking page "filtering and frequency" utility domain (T-009 S-1 moved out verbatim from js/speaking.js)
   ==========================================================================----
   Source block: section C of the plan §1.2 (formerly lines 552-613, now 572-633)
   Functions: populateFreqOptions / getFiltered / freqTag

   🔴 Only the file address changed; not a single word of the function bodies was modified (T-009 red line).
   🔴 All top-level declarations in this file must use var / function — soft navigation re-runs each file with window.eval,
      const lives only in that eval's lexical scope and becomes undefined in other files (see the top comment of js/speaking.js).
   Dependencies: curType/curFreq/curCat/curPart/curState/curSearch (global vars, see top of speaking.js),
        freqRank (section A, still in speaking.js), getPracticeCount (sp-stats.js)
   ========================================================================== */



/* ==========================================================================
   T-009 S-7 (10-26): section A (entry state and utility functions) merged verbatim into this file from js/speaking.js.
   Includes: 8 state vars (curType/curFreq/curCat/curPart/curState/curSearch/curDetailId/__SP_DRAFT_T)
      + three constants FREQ_ORDER / SP_FREQ_GROUPS / SP_ICONS
      + seven functions __clearP2Timer / spDraftSave / freqRank / spAutoGrow / spAutoGrowAll
      / renderFreqBanner / spRandomPick.
   Dependency closed: sp-core's own getFiltered previously depended on freqRank "in the neighboring file" (not actually visible across eval scopes);
   with this merge it's in the same file, so the dependency chain is zero. The main ready() orchestration stays at the entry point (plan §5 red line).
   ========================================================================== */
/* === Speaking question bank (minimal version) · v20260923g (design/87: P2 topic-string bullet-point-driven refactor) === */
var curType = 'ALL';   // The question bank tab merges P1+P2 ('ALL'); P1/P2 remain only as data types
var curFreq = 'all';
var curCat = 'all';
var curPart = 'P1';   // The question bank shows P1 only by default; P1/P2 are mutually exclusive, no longer merged into an "all" view
var curState = 'new';   // Show only questions not yet practiced by default
var curSearch = '';
var curDetailId = null;

/* P2 countdown handle (class f · scene state isolation): attach the handle to window rather than a DOM node,
   because speaking.js gets re-run by soft navigation via window.eval and detail-page nodes are rebuilt wholesale;
   attaching it to a node would let the heartbeat keep running after leaving the speaking page/switching topics, popping "2 minutes up" on other pages.
   Call __clearP2Timer() on entering/rebuilding the detail page to ensure only one countdown can exist per page and across pages. */
function __clearP2Timer(){
  if(window.__p2TimerId){ clearInterval(window.__p2TimerId); window.__p2TimerId = null; }
}

/* Fix on 9/13: auto-save answer drafts (P1 sub-questions + P2 single window).
   The old logic only wrote the answer into s.answers[qi].text when "AI diagnosis" was clicked, and the "Save" button did nothing at all for P1 —
   after she finished 4 sub-questions and clicked "Save", the toast said "saved" but not a single character was persisted; going back to the list/refreshing/switching devices lost everything.
   Now: typing persists on a debounce (700ms), and "Save" additionally does one synchronous fallback.
   ⚠️ Only write text/ts; never replace answers[qi] wholesale — that would wipe out records (submission history) and result (diagnosis result). */
/* Fix on 9/16: the debounce handle must be "one per question".
   Previously the whole site shared one __SP_DRAFT_T; if you finished typing question A and typed in question B within 700ms,
   clearTimeout would also cancel A's pending save → question A's work was lost (q0 loss confirmed in testing). */
var __SP_DRAFT_T = {};
var __SP_DRAFT_PENDING = {};
function spDraftCommit(id, qi, text){
  try{
    var s = (typeof DATA !== 'undefined' && DATA.speaking) ? DATA.speaking.find(function(x){ return x.id === id; }) : null;
    if(!s) return;
    s.answers = s.answers || {};
    if(qi === 'p2'){
      s.answers.p2 = s.answers.p2 || {};
      s.answers.p2.text = text;
      s.answers.p2.ts = Date.now();
    } else {
      s.answers[qi] = Object.assign({}, s.answers[qi] || {}, { text: text, ts: Date.now() });
    }
    s.updatedAt = Date.now();
    if(typeof hubSave === 'function') hubSave();
  }catch(_){}
}
function spDraftFlushKey(dkey){
  if(!Object.prototype.hasOwnProperty.call(__SP_DRAFT_PENDING, dkey)) return;
  var p = __SP_DRAFT_PENDING[dkey];
  delete __SP_DRAFT_PENDING[dkey];
  if(__SP_DRAFT_T[dkey]){ clearTimeout(__SP_DRAFT_T[dkey]); delete __SP_DRAFT_T[dkey]; }
  spDraftCommit(p.id, p.qi, p.text);
}
/* Before leaving the page/switching tabs/soft navigation, immediately persist the last piece of text still inside the 700ms debounce.
   Otherwise, if the user types the final word and immediately returns to the list or closes the page, the input event fired but the timer is destroyed → the last bit is lost. */
function spDraftFlush(){
  var keys = Object.keys(__SP_DRAFT_PENDING);
  for(var i = 0; i < keys.length; i++) spDraftFlushKey(keys[i]);
}
function spDraftSave(id, qi, text){
  const __dkey = id + '|' + qi;
  __SP_DRAFT_PENDING[__dkey] = { id:id, qi:qi, text:text };
  clearTimeout(__SP_DRAFT_T[__dkey]);
  __SP_DRAFT_T[__dkey] = setTimeout(function(){ spDraftFlushKey(__dkey); }, 700);
}
if(typeof window !== 'undefined' && !window.__spFlushHook){
  window.__spFlushHook = true;
  window.addEventListener('pagehide', spDraftFlush);
  window.addEventListener('beforeunload', spDraftFlush);
  document.addEventListener('visibilitychange', function(){
    if(document.visibilityState === 'hidden') spDraftFlush();
  });
}
/* Leaving-page fallback: soft navigation only replaces main.innerHTML; full-screen overlays attached to body don't disappear with it
   (sentence-building verification modal z-index 999 / mock-exam exit confirmation z-index 200) and keep covering the page after navigation, making all clicks dead.
   Piggyback on common.js's existing "leaving old page" hook to clear them too, avoiding a site-wide common.js version bump for one line. */
if(typeof window.hubClearOrphanPageTimers === 'function' && !window.__spHookLeave){
  window.__spHookLeave = true;
  var __origClearOrphan = window.hubClearOrphanPageTimers;
  window.hubClearOrphanPageTimers = function(){
    try{ spDraftFlush(); }catch(_){}
    try{ __origClearOrphan.apply(this, arguments); }catch(_){}
    try{
      var m = document.getElementById('sentReplayMask'); if(m && m.remove) m.remove();
      var e = document.getElementById('mockExitModal'); if(e && e.remove) e.remove();
    }catch(_){}
  };
}
var FREQ_ORDER = { P1:{ultra:0, high:1, medium:2, low:3}, P2:{ultra:0, high:1, medium:2, low:3} };
function freqRank(f){ const t = FREQ_ORDER[curType] || FREQ_ORDER.P1; return (t[f] != null) ? t[f] : 9; }

/* 10-23 T-009 S-3: the two J-section diagnostic prompt constants SYS_DIAG / SYS_DIAG_P2 have been moved to js/sp-diag.js
   — moved verbatim, not a single character of the values changed. */


/* 10-23 T-009 S-3: section J (AI diagnosis / error correction / score sanitization, design/76) has been moved as a whole to js/sp-diag.js
   — diagnoseAnswer / diagnoseP2 / renderDiag / renderP2Diag / normalizeErrors / cleanErrors /
   wordDiff / trimCommonAffixes / diffSentenceHtml / adaptDiag / findObviousGrammarIssue /
   hasObviousGrammarIssues / inlineErrorsHtml / diagScoreHtml / highlightRewriteHtml /
   generateAIHelper / buildPersonaContext / renderAIHelper — moved verbatim, function bodies unchanged. */

/* Recording / transcription features removed: speaking now keeps only "typed answers in a text box + AI error correction + submission history".
   Scoring restored on 9/20 (design/76): switched to positive anchoring against the official IELTS band descriptor, scoring only "grammar GR&A" and "lexis LR"
   (fluency/pronunciation need audio and can't be judged from text, so no score is given and nothing is guessed). The old deduction scheme + arbitrary fallback were deleted. */

/* Requested by Zhizhi on 9/15: the answer input auto-grows with content (P1 sub-questions / P2 large box / P3 generic), so long text is fully visible;
   extremely long text is capped at 50% of the viewport and scrolls internally, without blowing up the page. Delegated binding runs once; safe across soft-navigation re-runs. */
function spAutoGrow(ta){
  if(!ta || ta.tagName !== 'TEXTAREA') return;
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, Math.max(160, Math.round(window.innerHeight * 0.5))) + 'px';
}
function spAutoGrowAll(){
  document.querySelectorAll('.sp-ans, .sp-p3-textarea').forEach(spAutoGrow);
}
if(!window.__spAutoGrowBound){
  window.__spAutoGrowBound = true;
  document.addEventListener('input', e => {
    const t = e.target;
    if(t && t.tagName === 'TEXTAREA' && (t.classList.contains('sp-ans') || t.classList.contains('sp-p3-textarea'))) spAutoGrow(t);
  });
  window.addEventListener('resize', () => spAutoGrowAll());
}


/* T-004 (2026-10-22): the old renderFreqBanner (design/81's dark green banner) has been replaced by renderCockpit() —
   the banner's season/region/question-count info moved into the cockpit main row (when there's no exam date) and the "total question bank" stat cell.
   The function remains as an empty shell and is still called by ready() (the #freqBanner container was deleted from speaking.html;
   getElementById returns null and it returns immediately at zero cost; keeping the call site minimizes the diff). */
function renderFreqBanner(){
  const el = document.getElementById('freqBanner');
  if(!el) return;   // T-004: container deleted → return immediately (do nothing)
}

/* 10/2 (she approved): the "most recent mock exam" card was deleted — the whole renderMockRecent function is retired;
   the complete mock exam score records remain on the "Review" page. */

/* Question bank "surprise me" (design/81): uses exactly the same filtering rules as renderList, then opens a random question's detail.
   Reusing openDetail = exactly the same path as clicking a card (prefill/TTS/event binding all come from the same rendering source). */
function spRandomPick(){
  const list = getFiltered();
  if(!list.length){ toast('当前筛选下没有题目'); return; }
  const pick = list[Math.floor(Math.random() * list.length)];
  if(pick && pick.id) openDetail(pick.id);
}

/* 10/3 version B group panel definitions — ⚠️ must be declared before ready:
   renderList is called synchronously by ready, and renderGrouped reads this constant;
   placing it after ready (inside the function body) would make SP_FREQ_GROUPS === undefined on first paint → .filter throws and the list is blank. */
var SP_FREQ_GROUPS = [
  { key:'ultra',  label:'必考题', desc:'每场必考，优先背',        icon:'cap',   freqs:['ultra'],  open:true  },
  { key:'high',   label:'高频',   desc:'考场常见题，值得练熟',    icon:'chart', freqs:['high'],   open:false },
  { key:'medium', label:'中频',   desc:'近期有考，建议过一遍',    icon:'arrow', freqs:['medium'], open:false },
  { key:'low',    label:'低频',   desc:'考场很少遇到',            icon:'arrow', freqs:['low'],    open:false },
];
var SP_ICONS = {
  cap:   '<path d="M12 3 2 8l10 5 10-5-10-5Z"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20h-20"/>',
  arrow: '<path d="M5 12h14M12 5l7 7-7 7"/>',
};

// Priority dropdown options (shared by P1/P2): very high frequency > high frequency > medium frequency > low frequency
function populateFreqOptions(){
  const sel = $('#freqSelect');
  if(!sel) return;
  const opts = [['all','全部'],['ultra','必考题'],['high','高频'],['medium','中频'],['low','低频']];
  sel.innerHTML = opts.map(o => '<option value="' + o[0] + '">' + o[1] + '</option>').join('');
  curFreq = 'all';
}

function getFiltered(){
  // Show only pure questions: exclude framework templates (those with a framework field / ids shaped like sp_p[12]_*); curType='ALL' is the question bank tab (P1+P2 merged)
  let list = DATA.speaking.filter(s => (curType === 'ALL' || s.type === curType) && !s.framework && !/^sp_p[12]_\d+$/.test(s.id || ''));
  if(curFreq !== 'all') list = list.filter(s => s.frequency === curFreq);
  if(curCat !== 'all') list = list.filter(s => s.category === curCat);
  if(curPart !== 'all') list = list.filter(s => s.type === curPart);
  // design/88: practice-status filtering (getPracticeCount is a function declaration, so it's hoisted)
  if(curState !== 'all') list = list.filter(s => (getPracticeCount(s) > 0) === (curState === 'done'));
  if(curSearch){
    list = list.filter(s => {
      const t = ((s.titleEn || '') + ' ' + (s.titleZh || '') + ' ' + (s.title || '') + ' ' + (s.promptEn || '') + ' ' + (s.promptZh || '') + ' ' + (s.questions || []).join(' ')).toLowerCase();
      return t.includes(curSearch);
    });
  }
  // Sort by frequency tier (P1 and P2 use different tier orders)
  list.sort((a, b) => freqRank(a.frequency) - freqRank(b.frequency));
  return list;
}

function freqTag(freq){
  const label = (typeof FREQ_LABEL !== 'undefined' && FREQ_LABEL[freq]) || freq;
  return '<span class="sp-tag freq-' + freq + '">' + label + '</span>';
}

function tagsHtml(s){
  let html = '';
  if(curType === 'ALL' && s.type) html += '<span class="sp-tag sp-tag-p">' + (s.type === 'P1' ? 'P1' : 'P2') + '</span>';
  /* 10/3 version B: very-high/high tags are no longer shown on every row — the group panel's headings already say "very high frequency / high frequency",
     repeating them inline is visual noise. Frequency is now conveyed by the left color bar + group membership. medium/low groups still show the tag (to distinguish medium from low). */
  if(s.frequency && s.frequency !== 'ultra' && s.frequency !== 'high') html += freqTag(s.frequency);
  if(s.category) html += '<span class="sp-tag">' + escapeHtml(s.category) + '</span>';
  if(s.framework) html += '<span class="sp-tag">' + escapeHtml(s.framework) + '</span>';
  return html;
}
