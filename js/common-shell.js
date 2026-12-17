/* ==SPLIT-BANNER== This file is block 6 of the shared shell js/common.js (split by function on 2026-10-19, code byte-for-byte unchanged).*/
/* ==SPLIT-BANNER== Soft navigation / loading overlay / floating timer / offline bar / preloading */
/* ==SPLIT-BANNER== ⚠️ After changing any common-*.js, the ?v= on this group of <script> tags in all 20 pages must be bumped together as a group; tool scripts/bump-assets.cjs */

/* ===== Desktop notifications (Pomodoro phase switching / smart reminders) removed: no longer requesting browser notification permission ===== */

window.$ = s => document.querySelector(s);
/* 10-24 SW-3: ready() has been moved to js/common.js (this file is block 6, 84KB, and 32 page scripts rely on it —
   defining it here would hang every page script on the largest block; common.js is the first shared block loaded on every page).
   All ready() calls inside are left untouched; see common.js for the function body. */

/* Get the "URL actually declared by the page" for a js module (including the ?v= version), falling back to the bare filename if not found.
   ⚠️ Root-cause class of the 9/17 stale-UI incident on the review page: anywhere code manually assembles 'js/xxx.js' to fetch / inject,
   a URL without the ?v= version is effectively asking for "an old copy of any vintage from the browser HTTP cache",
   and after eval it overwrites the freshly installed new version of the same-named functions wholesale.
   All dynamic script loading goes through here, staying in sync with the page declaration so the version never drifts. */
function declaredSrc(name){
  try{
    const base = 'js/' + name.replace(/^.*\//, '');
    const s = document.querySelector('script[src*="' + base + '"]');
    const src = s && s.getAttribute('src');
    if(src) return src;
  }catch(e){}
  return 'js/' + name.replace(/^.*\//, '');
}

/* =========================================================================
   Soft navigation (SPA-lite): clicking an in-site link only replaces <main>, no full-page refresh → eliminates page-switch lag
   Design red lines (so navigation can never be broken):
   - Intercept a[href] clicks on document; external links / new tabs / downloads / anchors / non-.html
     are all passed through to the browser's native navigation.
   - Only soft-switch when the target is a known in-site page; everything else (e.g. export blob, mailto) passes through.
   - If any step of the soft switch fails (fetch 404 / parse failure / exception) → immediately fall back to native
     navigation via location.href, so users never get a "dead click".
   - Each page script "runs again" after the switch, naturally reusing its existing ready() and event bindings,
     no need to change 17 page JS files; DATA and all global functions stay in memory throughout.
   ========================================================================= */
/* =========================================================================
   Site-wide "mock exam lock" (10/20 she reported "during mock exams it often kicks me out for no reason + the page moves around")
   -------------------------------------------------------------------------
   Root cause confirmed by testing (reproduced by tests/_stab_navkill_1020.cjs, not speculation):
     bank.html's #examRoot is inside <main> (bank.html:1464),
     while soft navigation only swaps <main>'s innerHTML (softNavigate below).
     → Clicking any sidebar link during a mock exam (12 of them, all in .top-nav, none hidden in exam mode),
       soft navigation directly does main.innerHTML = new page content → **the entire exam UI along with answered content is destroyed**,
       browser testing showed examRoot going from 6 child nodes to "nonexistent", and the URL jumping to /login.html.
     This is the mechanism behind "kicked out for no reason", unrelated to whether she clicked wrong or which link.
   Fix (two gates, no changes to any answering/scoring/draft/cloud-sync logic):
     ① Navigation gate: during a mock exam, intercept in-site link clicks + browser back + location.href → show a prompt, don't change page.
     ② Visual gate: during a mock exam, hide .top-nav (sidebar) and #hubDock (bottom bar) → no clickable exit.
   ⭐ Why put it in the global shell instead of each page handling it itself:
     There are 4 mock exam pages (bank reading/listening, writing, speaking), all sharing one shell common-shell.js,
     putting the gate here = one change covers everything, and new mock exam pages are protected by default (no need to remember to add it).
   ========================================================================= */
const _hubExamLock = { on: false, msg: '' };
/* Unlock: called by each mock exam page on "enter exam". on=true = exam in progress, lock navigation.
   flushHeal=true = only when "fully leaving the exam" execute the pending refresh accumulated during the exam.
   ⭐ On submission (still on the results page reading explanations) pass false: unlock navigation but don't refresh yet — otherwise, right after she submits and wants to see results,
   the page gets refreshed away (still "the page moving around"). Wait until she truly exits the mock exam, then refresh. */
function hubExamLock(on, msg, flushHeal){
  _hubExamLock.on = !!on;
  if(msg) _hubExamLock.msg = msg;
  try{
    if(document.body){
      document.body.classList.toggle('hub-exam-locked', _hubExamLock.on);
      document.body.classList.remove('nav-open');   // Also collapse the mobile sidebar to avoid a half-open state
    }else if(_hubExamLock.on){
      /* body isn't ready yet (deferred scripts execute before body is parsed) → wait for DOMContentLoaded before adding the class,
         otherwise the visual gate (hide sidebar/bottom bar) may not get applied, leaving the navigation gate in place while the UI still looks clickable. */
      document.addEventListener('DOMContentLoaded', function(){
        try{
          document.body.classList.add('hub-exam-locked');
          document.body.classList.remove('nav-open');
        }catch(e){}
      }, { once: true });
    }
  }catch(e){}
  /* 🔴 10/20: if a "pending refresh" accumulated during the mock exam (a new version went live) when unlocking → refresh now.
     The user has submitted/exited, results and answers are already persisted, so refreshing now is safe. */
  if(!_hubExamLock.on && _hubPendingHeal && flushHeal){
    _hubPendingHeal = false;
    setTimeout(function(){
      try{
        var last = Number(sessionStorage.getItem('hub_nav_v_rl') || 0);
        if(Date.now() - last < 5000) return;      // Don't refresh again if we just self-healed
        sessionStorage.setItem('hub_nav_v_rl', String(Date.now()));
      }catch(e){}
      try{ location.reload(); }catch(e){}
    }, 800);
  }
  return _hubExamLock.on;
}
function hubExamLocked(){ return _hubExamLock.on; }
/* Uniform prompt wording while locked (no score promises, no terminology she has banned) */
function hubExamLockNotice(){
  return _hubExamLock.msg || '模考进行中，先交卷或退出模考再切换页面';
}
/* The single entry point of the navigation gate: any in-site navigation that "leaves the exam" must pass through here first.
   Returns true = intercepted, caller must return (do not continue navigating). */
function hubExamGuardNav(){
  if(!_hubExamLock.on) return false;
  try{ if(typeof toast === 'function') toast(hubExamLockNotice()); }catch(e){}
  return true;
}
/* Full-page navigation fallback: during a mock exam, any location.href / assign / replace must ask first.
   ⚠️ After interception the browser address bar doesn't change and the page doesn't leave — users aren't tricked away. */
(function(){
  try{
    const _assign = Location.prototype.assign;
    const _replace = Location.prototype.replace;
    const _hrefDesc = Object.getOwnPropertyDescriptor(Location.prototype, 'href');
    Location.prototype.assign = function(u){
      if(hubExamLocked()){ hubExamGuardNav(); return; }
      return _assign.call(this, u);
    };
    Location.prototype.replace = function(u){
      if(hubExamLocked()){ hubExamGuardNav(); return; }
      return _replace.call(this, u);
    };
    if(_hrefDesc && _hrefDesc.set){
      Object.defineProperty(Location.prototype, 'href', {
        configurable: true, enumerable: _hrefDesc.enumerable,
        get: _hrefDesc.get,
        set: function(v){
          if(hubExamLocked()){ hubExamGuardNav(); return; }
          _hrefDesc.set.call(this, v);
        }
      });
    }
  }catch(e){}
})();
let _softNavReady = false;
let _softNavBusy = false;
let _softNavPending = null;   // Clicking again during a switch: keep only the last real target, queue it serially after the current switch completes
/* ═══ LISTEN-LEAK-1 (10-29) · listener accounting for re-run page scripts ═══
   Background: `runPageScript` does `window.eval` of the page's js/*.js on every page entry (without eval the page is dead,
   so this cannot be removed). And those scripts bind lots of `document.addEventListener` / `window.addEventListener` at top level
   — each eval adds another group, enter 6 times and there are 6 groups, nobody ever removes them.
   Measured (A2 probe and my own remeasurement agree): one soft-navigation round trip gives document:click +6, keydown +6,
   hub:data-merged +5, wb:switched +5, window:resize +2 … a constant +18 per round that never converges,
   and after 6 rounds a single click is handled by dozens of handlers — that is the tipping point behind the "whole site is very laggy" she reported.
   (The bindTopBar :787/:791 and bindSideSearch :1620 located by B/A2 are just 3 of them, already fixed with "bind globally only once".)

   Fix: **install an accounting collector during eval** — record the addEventListener calls on document/window made during this eval
   as-is; before the next eval, call removeEventListener on each recorded from the previous round, then clear the ledger.
   ⚠️ Installed/uninstalled only within the eval window → the shared layer's own listeners (bound once when common.js / common-shell.js load)
      are naturally unaffected and can never be mistakenly removed.
   ⚠️ Listeners bound asynchronously in page scripts (addEventListener inside setTimeout callbacks) fall outside the window and slip through;
      but the top-level batch is the main source of volume, so clean up that layer first. */
const _navOrigAdd = { doc: document.addEventListener, win: window.addEventListener };
let _navSink = null;        // Ledger being collected during this round's eval
let _navBoundLog = [];      // Ledgers collected in previous eval rounds (see the eviction rules in navListenersEnd)
/* 🔴 Second-layer rework (night of 10-29, caught by my own probe): the key only went as far as "event type", **can't tell who bound it**.
   In one round bank.js and bank-groups.js each bind a `document:click`, and the two keys are identical;
   eviction takes them "oldest to newest", so on round 3 it removes **someone else's** guard listener (not its own) → same broken functionality.
   Fix: add **handler source code** to the fingerprint. Each eval of the same script produces a new function instance, but the source is byte-identical,
   so "event + capture + source" precisely identifies "this one is mine and should be replaced by my new listener this round". */
const _navSigOf = e => {
  let s = '';
  try{ s = String(e.fn); }catch(_){ s = ''; }
  if(s.length > 400) s = s.slice(0, 400);
  return (e.obj === window ? 'w' : 'd') + '|' + e.type + '|' + (e.cap ? 1 : 0) + '|' + s;
};
/* 🔴 LISTEN-LEAK-1 rework (evening of 10-29; a genuine regression caught by A2's re-verification):
   The first version was "strip all of the previous round's ledger entries before the next eval". That kills **page scripts that have guards** —
   The style at `js/bank.js:4403` is "`window.__BANK_DELEGATE = true` + bind a document:click delegate":
     Round 1 eval → guard is false → bind, set guard true, record in ledger
     Round 2 eval → guard is true → **no rebind** → but the round-1 entry is still in the ledger → it gets stripped
     ⇒ The guard says "I've bound it" while the listener is gone ⇒ all document-level interactions on that page are permanently dead (measured: entering bank
       once and doing a soft navigation leaves subject switching / answering / right-click all broken — far worse than "slow").
   30 page scripts are written this way (bank/teacher/announce/practice/sp-core/wordbank/words…).

   Correct fix = **only retire old entries for "listeners of the same kind that this round actually rebound"; anything not rebound this round is kept**:
     Scripts with guards → this round receives no new entry for that key → old entry kept → listener stays alive and the guard matches reality ✓
     Scripts without guards → this round binds the same key again → old entry retired, new one recorded → no growth ✓
   This requires zero page-file changes and can no longer damage any guard flag. */
function navListenersReclaim(){ /* Keep the function name for external callers (clear the ledger, don't detach listeners) */
  _navBoundLog = [];
}
/* ⚠️ begin/end **pair-wraps the eval of each individual script**; the ledger `_navBoundLog` accumulates across rounds:
   A round often has 3~6 page scripts (practice = practice.js + words.js + wordbank.js…).
   The first version had each script call begin/end and end directly overwrote the ledger → only the last script's entries survived,
   the earlier ones still leaked (measured: still +16 per round, which is how this overwrite was found). Now end does an incremental merge.
   ⚠️ Don't change it to "wrap the entire for loop" either: the loop contains PERF-NAV-2B's frame-yielding await,
      during which the shared layer's own callbacks may run and bind listeners, which would be wrongly recorded and then wrongly stripped in the next round. */
function navListenersBegin(){
  _navSink = [];
  const wrap = (obj, orig) => function(type, fn, opt){
    if(_navSink && fn){
      const cap = (opt && typeof opt === 'object') ? !!opt.capture : !!opt;
      _navSink.push({ obj, type, fn, cap });
    }
    return orig.call(this, type, fn, opt);
  };
  document.addEventListener = wrap(document, _navOrigAdd.doc);
  window.addEventListener = wrap(window, _navOrigAdd.win);
}
function navListenersEnd(){
  document.addEventListener = _navOrigAdd.doc;
  window.addEventListener = _navOrigAdd.win;
  const cur = _navSink; _navSink = null;
  if(!cur || !cur.length) return;          // Nothing bound this round (all blocked by guards) → keep the old entries as-is
  /* How many times each fingerprint appears this round */
  const need = Object.create(null);
  for(let i = 0; i < cur.length; i++){ const k = _navSigOf(cur[i]); need[k] = (need[k] || 0) + 1; }
  /* Retire: for the same fingerprint, retire as many old entries as were added this round (oldest first); keep the rest */
  const used = Object.create(null), keep = [];
  for(let i = 0; i < _navBoundLog.length; i++){
    const e = _navBoundLog[i], k = _navSigOf(e);
    const n = need[k] || 0, u = used[k] || 0;
    if(u < n){
      used[k] = u + 1;
      try{ e.obj.removeEventListener(e.type, e.fn, e.cap); }catch(_e){}   // This entry has been superseded by a new listener from this round
    }else{
      keep.push(e);                                                     // Not rebound this round → keep it (guarded type)
    }
  }
  _navBoundLog = keep.concat(cur);
}
/* Self-heal reload deferred during a mock exam (set to true when navSelfHealReload is blocked by the mock-exam lock) */
let _hubPendingHeal = false;
/* 10/8 "navigation first" gate (she reported at 10:53: "every page click takes ages to load; it used to be fast"):
   while a soft navigation is in progress and for 2s after it ends, all three sync traffic paths (3s meta probe / full download / automatic PUT upload)
   and background prefetching yield — on mobile these requests compete with page HTML/JS for the same slow link to pages.dev,
   which is one of the main causes of "spinning on every click". Yield only, no features cut: the 3s cadence resumes automatically after 2s (the second-level sync semantics she approved on 10/6 are unchanged). */
let _lastNavAt = 0;
function navBusyGrace(){ return _softNavBusy || (Date.now() - _lastNavAt < 2000); }

/* ===== Site-wide navigation loading overlay (jelly droplet · pattern only, no text) =====
   - Injected into <body> at runtime, so no HTML changes per page.
   - Shown on the frame an in-site link is clicked for soft navigation; fades out after content swap + script execution complete (DOM ready).
   - On a full-page fallback navigation (location.href), the old page unloads and the overlay disappears with it; the new page hides it by default (no residue).
   - 3s fallback force-hides it to avoid a stuck overlay. */
function injectLoadingOverlay(){
  if(document.getElementById('hubLoader')) return;
  const el = document.createElement('div');
  el.id = 'hubLoader';
  el.className = 'hub-loader';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<div class="ui-loader" role="status" aria-label="Loading"><span class="ui-loader-dot"></span><span class="ui-loader-dot m2"></span><span class="ui-loader-dot m3"></span><span class="ui-loader-shadow"></span><span class="ui-loader-shadow m2"></span><span class="ui-loader-shadow m3"></span></div>';
  document.body.appendChild(el);
}
/* Overlay display policy:
   - HUB_LOADER_DELAY: delayed-show threshold (9/9 performance). The old implementation "show on click + minimum display 250ms"
     meant even a page that swapped in 15ms still sat through a 250ms loading state — exactly the main perceived cause of "tab clicks take too long to load".
     Now: if the swap finishes within 120ms the overlay never shows at all; it appears only when genuinely slow (>120ms), avoiding a flash.
   - HUB_LOADER_MIN: minimum display once shown, so the overlay doesn't "flash once" as if it were broken;
   - HUB_LOADER_MAX: safety ceiling, so no overlay remains even on extremely slow networks / stuck heavy-script eval (softNavigate's finally also force-hides it as a fallback). */
let _hubLoaderHideTimer = null;
let _hubLoaderMaxTimer = null;
let _hubLoaderShowTimer = null;
let _hubLoaderShownAt = 0;
const HUB_LOADER_DELAY = 120;
const HUB_LOADER_MIN = 250;
const HUB_LOADER_MAX = 5000;
function showHubLoader(){
  if(_hubLoaderShowTimer) clearTimeout(_hubLoaderShowTimer);
  _hubLoaderShowTimer = setTimeout(() => {           // Delayed show: instant swaps show nothing; the overlay appears only when slow
    _hubLoaderShowTimer = null;
    const el = document.getElementById('hubLoader');
    if(!el) return;
    el.classList.add('show');
    // .ui-loader is driven by an infinite CSS animation; no JS reset needed
    _hubLoaderShownAt = Date.now();
    if(_hubLoaderHideTimer){ clearTimeout(_hubLoaderHideTimer); _hubLoaderHideTimer = null; }
    if(_hubLoaderMaxTimer) clearTimeout(_hubLoaderMaxTimer);
    _hubLoaderMaxTimer = setTimeout(_doHideHubLoader, HUB_LOADER_MAX);
  }, HUB_LOADER_DELAY);
}
function hideHubLoader(){
  if(_hubLoaderShowTimer){ clearTimeout(_hubLoaderShowTimer); _hubLoaderShowTimer = null; }  // Finished swapping before it ever showed → cancel outright
  const el = document.getElementById('hubLoader');
  if(!el) return;
  if(!el.classList.contains('show')){ _clearLoaderTimers(); return; }   // Already hidden; ignore duplicate calls
  const remain = HUB_LOADER_MIN - (Date.now() - _hubLoaderShownAt);
  if(remain > 0){                                                      // Minimum display not reached; hide after a delay
    if(_hubLoaderHideTimer) clearTimeout(_hubLoaderHideTimer);
    _hubLoaderHideTimer = setTimeout(_doHideHubLoader, remain);
    return;
  }
  _doHideHubLoader();
}
function _doHideHubLoader(){
  const el = document.getElementById('hubLoader');
  if(el) el.classList.remove('show');
  _clearLoaderTimers();
}
function _clearLoaderTimers(){
  if(_hubLoaderHideTimer){ clearTimeout(_hubLoaderHideTimer); _hubLoaderHideTimer = null; }
  if(_hubLoaderMaxTimer){ clearTimeout(_hubLoaderMaxTimer); _hubLoaderMaxTimer = null; }
  if(_hubLoaderShowTimer){ clearTimeout(_hubLoaderShowTimer); _hubLoaderShowTimer = null; }
}

/* ===== First-paint boot overlay (covers hard refresh / full-page navigation stalls) =====
   Note: the #hubLoader above is the "soft navigation" overlay, injected by JS and shown only when an in-site link is clicked.
   But it can't cover Ctrl+F5 / full-page navigation — in those cases JS hasn't run yet and body is still empty, so the stall is completely uncovered.
   So each page's HTML inlines a #bootLoader (with inline <style>, rendered from the first byte),
   and this function is responsible for hiding it once "the page is truly usable", with fallbacks for any stuck case.
   - window.load: all subresources (scripts/styles/fonts/images) ready, covering the entire hard-refresh stall;
   - 8s safety ceiling: no residue even if load never fires in extreme cases;
   - Exposes window.__hubBootDone: pages that need to hide it only after their own heavy scripts finish can call it proactively. */
/* 🔴 CLS-1 (2026-10-26): during boot paint, keep <main> **invisible during rendering** and release it at the moment the overlay is hidden.
   She reported at 16:0x that "the home page's main area gets covered by the sidebar on startup (CLS)"; measured (online 390/1280 + CPU 4x + Slow4G):
     · Desktop 0.084 shift source = section.hmods / section.hstats / div.rail-quick (first-screen home rendering pushes sibling blocks down)
     · Mobile + desktop 0.023 shift source = main.container (the 34px announcement bar is inserted later, pushing main down)
   Both shifts happen **while the overlay is still fully opaque**, and still score — measurement proves "hiding behind the overlay" doesn't help
   (see _cls_diag6: when the shift occurred the overlay had op=1 hide=false, and CLS was still recorded).
   Correct fix = make the pushed element **not a "visible element" at the moment of the shift**: the shift doesn't count, and releasing it is just one "appearance".
   Zero cost: the overlay already covers the whole screen, so the user sees no change during this period (release happens on the same frame as the overlay fade-out).
   ⚠️ Deliberately implemented as a **JS setting**, not CSS — AGENTS §10 "hide-then-show must not hard-code the 'hide' in CSS":
      if JS dies (or on pages without an overlay) content is visible by default; this function also has an 8s fallback that always releases it.
   ⚠️ Idempotent: _finishBootLoader may be called once by the page and once by the fallback timer; the release must execute every time. */
function _bootMainVisible(on){
  try{
    var m = document.querySelector('main');
    if(m) m.style.visibility = on ? '' : 'hidden';
  }catch(e){}
}
/* CLS-1 (10-26): don't release main until the announcement bar's fate is settled.
   Why: the announcement bar is a 34px bar directly under body, inserted only when the network response arrives → pushes main down 34px (measured 0.023/0.040).
   When we must wait: top-bar shell (which mounts the announcement bar) and **no announcement list on this device** (first visit).
   When we don't wait: list exists locally (ancEnsure has given the final decision) / not a top-bar shell / over 900ms (never let startup hang on the network). */
var _bootAncWaited = false;
function _bootAncGateOk(){
  try{
    if(_bootAncWaited) return true;
    if(document.body.getAttribute('data-shell') !== 'top') return true;
    if(window.__hubAncDecided) return true;
    if(typeof ancSettled !== 'function') return true;
    /* 🔵 PERF-NAV-2C (10-26): **users who have already read an announcement on this device don't need to wait at all**.
       This gate was added by CLS-1 for "the announcement bar pushing main down 34px" —
       but once an announcement has been read (hub_anc_read has a record), ancPending() returns null,
       the announcement bar **never mounts at all**, so that 34px shift never happens → waiting is pure waste.
       She paid this up-to-900ms cost on every hard entry to the site (especially noticeable after Ctrl+F5).
       ⚠️ The criterion is "has read any announcement", not "is there a local list":
          list present but read → no bar, no need to wait; list present and unread → still wait for insertion (to preserve CLS). */
    try{
      if(typeof ancReadSet === 'function' && ancReadSet().size > 0) return true;
    }catch(e){}
    return false;
  }catch(e){ return true; }
}
function _finishBootLoader(){
  var el = document.getElementById('bootLoader');
  if(el && !el.dataset.done){
    if(!_bootAncGateOk()){
      _bootAncWaited = true;    // Wait only once; after that this path no longer blocks
      /* 🔵 PERF-NAV-2C: cap 900 → 300ms.
         900ms was CLS-1's original conservative value; but this path now only covers "first visits that have never read an announcement",
         and ancLoad goes through the bare PRECORE path (the first frame may already hit cache) — 300ms is enough for the common case,
         and if it really can't get it, release on "don't mount the bar" (the then block below still has ancEnsure mount it later; the shift happens before the overlay fades out).
         ⚠️ The 8s fallback and "main must eventually be released" are untouched, not one line changed. */
      var t = setTimeout(function(){ _finishBootLoader(); }, 300);
      try{
        ancSettled().then(function(){
          try{ if(typeof ancEnsure === 'function') ancEnsure(); }catch(e){}
          clearTimeout(t);
          _finishBootLoader();
        });
      }catch(e){ clearTimeout(t); _finishBootLoader(); }
      return;
    }
    el.dataset.done = '1';
    el.classList.add('hide');
    setTimeout(function(){ if(el && el.parentNode) el.parentNode.removeChild(el); }, 400);
  }
  /* Release main and fade the overlay in the same frame: what the user sees is "the overlay fades away and the page is already in its final form" */
  _bootMainVisible(true);
}
function initBootLoader(){
  var el = document.getElementById('bootLoader');
  if(!el) return;   // Pages without an overlay (e.g. fully inlined landing pages / pages with their own head styles) don't hide main — nobody would release it
  _bootMainVisible(false);
  window.__hubBootDone = _finishBootLoader;
  // Optimization: hide the overlay as soon as "DOM parsing is done + this batch of defer scripts has rendered",
  // no longer waiting for window.load (window.load also waits for images/fonts/slow-network resources, which can stall for ages on rural proxy networks).
  // This app renders everything via JS and has almost no images; the page is ready by DOMContentLoaded.
  var _bootFinishSoon = function(){
    // 2026-09-04 speed-up: the original fixed 250ms was pure dead waiting. The synchronous rendering of defer scripts and each page's ready
    // is already done around DOMContentLoaded; two rAF frames (~32ms) are enough for the first paint to happen,
    // so the overlay can be hidden → the perceived "usable" time for a newly opened tab improves by roughly 200ms.
    var raf = window.requestAnimationFrame || function(cb){ setTimeout(cb, 16); };
    raf(function(){ raf(function(){
      /* 10/17 performance batch: a page can declare "my first-screen content hasn't finished rendering", asking the overlay not to close yet.
         Motivation: on home.html, #threeThings and section.meta are vertically adjacent, and
         index.js's ready() starts with an await on the official wordbank json (obBankReady). When the wordbank is active,
         that await pushes the rendering of both cards to 2.3 seconds after the overlay closes → the cards expand 393~490px and push
         section.meta down = a fully visible layout shift (measured CLS 0.33, mobile Slow4G).
         Handshake protocol (currently the only user = index.js, bidirectional race protection):
           · Page sets window.__hubBootHold = true  → "not painted yet, don't close it"
           · Page sets window.__hubBootReady = true → "painted, you can close it"
         The two can arrive in either order (with a custom wordbank index.js has no await at all and will reach the
         release line before this function), so both sides must be able to cover for the other:
           · This function: hold and not ready → attach _finishBootLoader to the page and wait for it to call back
           · Page: if the attached function hasn't appeared yet, just set the ready flag first and this function will finish up right away
         ⚠️ Even if release never comes it can't hang: the 8s fallback setTimeout below still applies. */
      if(window.__hubBootHold && !window.__hubBootReady){
        window.__hubBootRelease = _finishBootLoader;
        return;
      }
      _finishBootLoader();
    }); });
  };
  if(document.readyState === 'complete' || document.readyState === 'interactive'){
    _bootFinishSoon();
  } else {
    document.addEventListener('DOMContentLoaded', _bootFinishSoon, { once:true });
  }
  setTimeout(_finishBootLoader, 8000);   // Fallback: never get stuck on the overlay
}

/* ===== Site-wide floating timer badge (bottom center · persistent across pages) =====
   - Injected into <body> at runtime, visible on all pages; hidden by default.
   - Data source: window.active from this page's timer.js (on the timer page, includes live paused accumulation),
     or the cloud mirror DATA.activeTimer (so local timing can display across pages / on other pages).
   - timer.js dispatches 'hub:timer-state' on start/pause/end/resume → syncs immediately;
     a separate 1s interval keeps refreshing elapsed and self-heals (auto-hides when ended).
   - Only shows active timers that are "not ended". */
function injectFloatTimer(){
  if(document.getElementById('floatTimer')) return;
  const el = document.createElement('div');
  el.id = 'floatTimer';
  el.className = 'float-timer';
  el.setAttribute('hidden', '');
  el.innerHTML = '<span class="ft-dot"></span>'
    + '<span id="ft-label" class="ft-label">计时中</span>'
    + '<span id="ft-time" class="ft-time">00:00:00</span>'
    + '<button id="ft-stop" class="ft-stop" type="button">结束</button>';
  document.body.appendChild(el);
  const stop = document.getElementById('ft-stop');
  if(stop) stop.addEventListener('click', floatStopTimer);
}
function floatTimerSource(){
  if(window.active && window.active.startTs && !window.active.ended) return window.active;
  const a = DATA.activeTimer;
  if(a && !a.ended && a.startTs) return a;
  return null;
}
function floatElapsedSec(src){
  if(!src || !src.startTs) return 0;
  const now = Date.now();
  let pause = Number(src.pauseAccum) || 0;
  if(src.paused && src.pauseStart) pause += (now - src.pauseStart);
  let elapsed = (now - src.startTs - pause) / 1000;
  if(src.paused && src.pauseStart) elapsed = (src.pauseStart - src.startTs - (Number(src.pauseAccum) || 0)) / 1000;
  return Math.max(0, elapsed);
}
/* Countdown mode shows remaining time, consistent with the timer page's main card (she reported on 9/19: after picking a 40-minute countdown,
   the floating badge must also count down, not count up). Non-countdown / old data (no mode/targetSec) falls back to counting up. */
function floatDisplaySec(src){
  const elapsed = floatElapsedSec(src);
  if(src && src.mode === 'down' && src.targetSec){
    return Math.max(0, (Number(src.targetSec) || 0) - elapsed);
  }
  return elapsed;
}
function syncFloatTimer(){
  const src = floatTimerSource();
  const el = document.getElementById('floatTimer');
  if(!el) return;
  /* 10/2 (she reported the mock-exam answer sheet was blocked by the floating pill): hide the cross-page pill during immersive mock exams.
     The timer keeps running uninterrupted, it just isn't shown; exiting the mock exam (#mockView hidden) restores it automatically.
     On 10/13 she reported "the green box at the bottom left of the question page is too conspicuous" → also hide it in the bank.html exam room (#examRoot visible),
     and let bank.js show a small badge #exFtMini next to the exam-room top-bar timer instead (same data source, unobtrusive). */
  const mockView = document.getElementById('mockView');
  const examRoot = document.getElementById('examRoot');
  const immersive = (mockView && !mockView.hidden) || (examRoot && !examRoot.hidden);
  if(immersive){
    if(!el.hasAttribute('hidden')) el.setAttribute('hidden', '');
    return;
  }
  if(!src){
    if(!el.hasAttribute('hidden')) el.setAttribute('hidden', '');
    return;
  }
  const name = src.subName || src.moduleName || '学习';   // 9/17 task timing: subName = task text (e.g. "Listening Part 3"), shown with priority
  const label = document.getElementById('ft-label');
  if(label) label.textContent = (src.paused ? name + ' 暂停中' : name + ' 计时中');
  const t = document.getElementById('ft-time');
  if(t) t.textContent = (typeof fmtHMS === 'function') ? fmtHMS(floatDisplaySec(src)) : '00:00:00';
  if(el.hasAttribute('hidden')) el.removeAttribute('hidden');
}
function floatStopTimer(){
  if(typeof window.stopSession === 'function'){ window.stopSession(); return; }
  // Non-timer page: jump straight to the timer page and let its "End and Save" settle it properly (to avoid losing the record)
  location.href = 'timer.html';
}
let _floatTimerInterval = null;
/* Abandoned-timer self-heal: when any page opens, if the cloud mirror holds an abandoned timer that is "not ended but offline / crossed a day boundary",
   settle it as ended (record the real duration = startTs→lastBeat, excluding offline gaps), avoiding the floating widget accumulating it by wall clock into a 17-hour ghost timer,
   and also release its hold on "isWordTimerActive" on the other end, so another device can start a new timer normally. (reported by Zhizhi on 8/31) */
function settleOrphanActiveTimer(){
  const m = DATA.activeTimer;
  if(!m || m.ended || !m.timerId || !m.startTs) return;
  if(m.paused) return;                       // Paused is deliberate idle time; never wrongly claim it
  const lastBeat = _num(m.lastBeat) || 0;
  const now = Date.now();
  const prevDay = todayKey(_num(m.startTs)) !== todayKey();
  /* AUDIT-D6-2 (10/28, approved by B): in the original criterion `prevDay || heartbeat older than 10 minutes`, prevDay was **unconditional** —
     any day boundary settled the timer, even if lastBeat was just now (the person is actively studying in the foreground). And the settlement `endTs = min(lastBeat, now)`
     equals now when the heartbeat is fresh, so "started yesterday 23:50 + fresh heartbeat" was recorded as an 11.3-hour fake study record
     (A2 measured dur=40772~41338s, fluctuating with the current time; from her view, an absurdly long record appeared on the stats page).
     The cause wasn't a wrong duration algorithm but a wrong **liveness condition**: a fresh heartbeat means the person is still there; crossing midnight is just a date change.
     Fix: a day boundary no longer stands on its own; always judge by heartbeat freshness; only when the heartbeat is missing (never refreshed) fall back to prevDay.
     ⚠️ The `endTs = Math.min(lastBeat || now, now)` below is untouched, not one character changed — on a genuine offline day crossing it deducts
         the offline gap from study time (A2 measured scenario 4 at 1800s, not inflated; must keep).
     ⚠️ Threshold 10 minutes → 60 minutes (plan B): this is a mobile-first study tool for her, and an hour in the background is normal
        (replying on WeChat / taking a call / subway connectivity loss / lock screen); the original 10 minutes was too tight for mobile and would wrongly kill normal timers. */
  const ABANDON_MS = 60 * 60 * 1000;
  // Only count as abandoned when "the heartbeat is more than 60 minutes stale"; if the heartbeat was never refreshed, fall back to the day-boundary check
  if(!(lastBeat ? (now - lastBeat) > ABANDON_MS : prevDay)) return;
  // Settle the real duration: use lastBeat (last online moment) as the end point; don't count offline gaps as study time
  const endTs = Math.min(lastBeat || now, now);
  let pause = _num(m.pauseAccum) || 0;
  if(m.pauseStart) pause += (endTs - _num(m.pauseStart));
  const durationSec = Math.max(0, Math.round((endTs - _num(m.startTs) - pause) / 1000));
  const dayKey = todayKey(_num(m.startTs));
  if(durationSec > 0 && !(DATA.sessions || []).some(s => s.timerId && s.timerId === m.timerId)){
    const names = (typeof resolveTimerNames === 'function')
      ? resolveTimerNames(m)
      : { moduleName: m.moduleName || '学习', subName: m.subName || '' };
    DATA.sessions = DATA.sessions || [];
    DATA.sessions.push({
      id: (typeof uid === 'function') ? uid() : ('s' + Date.now()),
      timerId: m.timerId, date: dayKey,
      moduleId: m.moduleId, subId: m.subId || m.moduleId,
      moduleName: names.moduleName, subName: names.subName,
      startTs: _num(m.startTs), endTs, durationSec, pauseSec: Math.max(0, Math.round(pause / 1000))
    });
  }
  DATA.activeTimer = { timerId: m.timerId, ended: true, updatedAt: Date.now(), lastBeat: 0 };
  if(typeof hubSave === 'function') hubSave();
  try{ document.dispatchEvent(new CustomEvent('hub:timer-state')); }catch(e){}
}
function initFloatTimer(){
  injectFloatTimer();
  settleOrphanActiveTimer();                        // Clean up abandoned timers on open (prevents 17-hour ghost timers)
  syncFloatTimer();                                  // If a timer is already running, show it immediately
  document.addEventListener('hub:timer-state', syncFloatTimer);
  if(_floatTimerInterval) clearInterval(_floatTimerInterval);
  _floatTimerInterval = setInterval(syncFloatTimer, 1000);   // Refresh elapsed every second + self-heal ended
}
/* Logical current page (filename .html): during soft navigation, location.pathname lags behind the real target page
   (pushState runs only after runPageScript), so if injectNav computed the highlight from pathname at that moment it would fall back to the old page.
   So this variable records the "real current page"; updateActiveNav writes it and injectNav reads it first. */
let _hubCurrentFile = null;

function initSoftNav(){
  if(_softNavReady) return;
  _softNavReady = true;
  document.addEventListener('click', onHubLinkClick);
  window.addEventListener('popstate', onHubPopState);
  // ⚡ Prefetch on press/hover (9/9 performance): pointerdown fires before click, and mouse hover gives a few hundred ms of lead time.
  //    Only pulls resources into the in-memory cache, no execution or rendering, and naturally dedupes with the subsequent soft navigation (navGetDoc returns straight from cache on a hit).
  /* 🔵 PERF-NAV-2B (10-26): complete the "hover" path — previously there was only mouseover (bubbling to document) +
     pointerdown, so **keyboard Tab focus** and **touch taps** got no prefetch.
     Her message at 22:1x: "every page I open takes ages" — when a desktop user moves the mouse toward the top bar, that time is a free
     prefetch window; same for focus (Tab keyboard use): when focus lands on a link, it probably means it's about to be pressed.
     Approach: mouseenter doesn't bubble → capture on document receives it too;
     focusin (the bubbling version of focus) covers the keyboard; the few hundred ms before click are enough to pull HTML + main scripts into memory.
     ⚠️ Still prefetch only, no execution or rendering; duplicate calls are deduped by `_navDocCache.has` inside prefetchPage. */
  const warm = (e) => {
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if(!a) return;
    const t = hubLinkTarget(a);
    if(t) prefetchPage(t.id);
  };
  document.addEventListener('pointerdown', warm, { capture: true, passive: true });
  document.addEventListener('mouseover', warm, { capture: true, passive: true });
  document.addEventListener('mouseenter', warm, { capture: true, passive: true });
  document.addEventListener('focusin', warm, { capture: true, passive: true });
}

/* Determine whether an <a> points to a known in-site page; return null if not (hand back to native handling) */
function hubLinkTarget(a){
  if(!a || a.tagName !== 'A') return null;
  if(a.hasAttribute('download')) return null;
  const tgt = a.getAttribute('target');
  if(tgt && tgt !== '_self' && tgt !== '') return null;            // New tab / named window
  const href = (a.getAttribute('href') || '').trim();
  if(!href) return null;
  if(href.startsWith('#') || href.startsWith('?')) return null;    // Anchor / query-only
  if(/^(https?:)?\/\//i.test(href)) return null;                   // Absolute / protocol-relative
  if(/^(mailto:|tel:|blob:|data:)/i.test(href)) return null;       // Non-site resource
  const file = normalizePageFile(href.split('#')[0].split('?')[0].split('/').pop());
  const page = PAGES.find(p => p.file === file);
  if(!page) return null;
  /* admin.html is self-contained, has no <main>, and doesn't load the shared shell: only full-page browser navigation, never soft-switch */
  if(page.id === 'admin') return null;
  /* 🔴 10-24 G4: carry the query string back with it.
     Previously only page.file (bare filename) was returned, so the pushState call at the end of softNavigate wrote the bare filename,
     wiping all the ?pane= / ?sub= / ?drill= parameters that were on the link: the address bar stayed on the **previous** pane's parameters,
     refresh went back to the old pane, and bookmarked/shared URLs were wrong too (measured: clicking "Account data" in the avatar menu,
     the address bar still said pane=targets).
     ⚠️ But **the document-fetching path must keep using the bare filename**: prefetchPage prefetches by p.file,
     and _navDocCache keys on that string; fetching a string with parameters would re-download the whole page document for every distinct parameter set,
     so prefetch would never hit (speaking/writing pages would be hit with a slow first screen).
     ⇒ Split them: href = bare filename (for document fetching / fallback full-page navigation), url = original full string (for pushState only). */
  return { id: page.id, file: page.file, href: page.file, url: href.split('#')[0] };
}

function onHubLinkClick(e){
  if(e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest('a[href]');
  /* 🔴 10/20 mock-exam lock (first gate, positioned earliest): **no** in-site link may be navigated during a mock exam.
     ⚠️ Must be placed **before** the hubLinkTarget() check — because login.html /
     wrongbook.html (after the 10-23 T-015 page deletion) are not in the available PAGES (entries hidden),
     hubLinkTarget returns null for them → the earlier code simply
     "allowed: let the browser handle it natively" → full-page navigation → the mock exam and all answered content lost (reproduced in measurement:
     examRoot went from 6 child nodes to "nonexistent", URL jumped to /login.html).
     So this can't be decided by "is it a soft-navigation target"; block any href pointing to an in-site .html.
     Allowlist that passes through: external protocols / cross-origin / new tab / download / anchor / mailto|tel|blob|data. */
  if(hubExamLocked()){
    /* ⚠️ a may be null (closest returns null when clicking a non-link element) —
       the result of `a && (...)` is null, and a later .trim() blows up (measured pageerror:
       Cannot read properties of null (reading 'trim'), caught by probe _probe_nextstep_1018). */
    const href = a ? (a.getAttribute('href') || '').trim() : '';
    if(a && href && !a.hasAttribute('download')){
      const tgt = a.getAttribute('target');
      const isExternal = /^(https?:)?\/\//i.test(href) || /^(mailto:|tel:|blob:|data:)/i.test(href);
      const isAnchor = href.startsWith('#') || href.startsWith('?');
      const isNewTab = tgt && tgt !== '_self' && tgt !== '';
      if(!isExternal && !isAnchor && !isNewTab){
        e.preventDefault();
        hubExamGuardNav();
        return;
      }
    }
  }
  const t = hubLinkTarget(a);
  if(!t) return;                 // Allow through: let the browser handle it natively
  /* 🔴 10/20 mock-exam lock: clicking an in-site link during a mock exam = replacing the entire <main> → the mock-exam UI and all answered content are destroyed
     (measured: examRoot simply disappears, URL jumps away). This must block before soft navigation. */
  if(hubExamGuardNav()){ e.preventDefault(); return; }
  e.preventDefault();            // Intercept and proceed with soft navigation
  closeMoreSheet();             // Mobile: tapping any in-site link collapses the "More" popover
  /* 🔴 10-23 HOTFIX-2: clicking an in-site link must close the top-bar secondary panel.
     What happens if not (measured reproduction of "clicking mock exam shows the plans page"): the panel is a position:fixed overlay,
     and soft navigation replacing <main> doesn't rebuild the nav (same-shell page swap doesn't call injectNav) → the old panel stays in place covering the content area,
     and her next click lands on a child item in the panel (plans.html?sub=today etc.), so she goes to the wrong page with no hint at all. */
  try{ if(typeof tbCloseSub === 'function') tbCloseSub(); }catch(_){}
  try{ if(typeof tbCloseMe === 'function') tbCloseMe(); }catch(_){}
  /* 🔴 P0-TAB-CROSSTALK (night of 10-28; she reported that "after switching the top tabs a few times" the top bar showed the words page
     but the body was the writing page): this is the **half-done state** brought by the "perceived feedback first" trio.
     At click time this updates the title + highlight to the target page, while the body waits for softNavigate's internal
     `main.innerHTML = newMain.innerHTML` (around line 995) to swap.
     In that async window, if the soft navigation fails (exception / interrupted by the next click / navigation blocked),
     the catch branch runs `location.href = t.href` — which is async and may also be blocked by the mock-exam lock or self-heal gate;
     if that jump doesn't happen, the page stays permanently in the inconsistent state of "title = new page, highlight = new page, body = old page".
     Fix = keep a **rollback snapshot** of these two "feedback-first" changes, cleared by softNavigate when the content truly finishes swapping;
     if the failure branch runs, restore the title and highlight from the snapshot — better to return to "consistent but still on the old page"
     than to leave "title page ≠ body page" forever. */
  _navOptimistic = { file: t.file, title: document.title, prevFile: _hubCurrentFile };
  updateActiveNav(t.file);       // ⚠️ Key fix (nav highlight flicker): highlight the target module synchronously at click time,
                                  //    without waiting for fetch/script execution. Otherwise, during the "click → fetch → runPageScript(heavy script eval)"
                                  //    async window the old module's highlight is still on, which looks like "first flashing another module, then jumping back".
  /* 🔵 PERF-NAV-2A (10-26): instant feedback on click — don't leave her "clicking with no reaction".
     Her exact words at 22:1x: "every page I open takes ages, and it even jumps back to the home page".
     B measured online: 0~1500ms after clicking the top bar, **the URL is still /home, the title is still "Home", the content is still the home page**
     → what she saw as "jumping back to home" was actually "not navigating at all".
     This adds three pieces of **perceived-layer** instant feedback (none change the soft-navigation contract):
       ① the title switches to the target page name immediately (previously it changed only after pushState)
       ② a 2px indeterminate progress bar at the top (a second "something is happening" signal beyond the existing highlight)
       ③ old content drops to 40% opacity (previously showHubLoader's overlay only appeared after HUB_LOADER_DELAY,
          and the interval in between was "completely static"; lowering opacity gives instant change, and main isn't cleared → no white screen) */
  try{ if(t && t.file){ const pg = PAGES.find(x => x.file === t.file); if(pg && pg.name) document.title = pg.name + ' · 雅思备考 Hub'; } }catch(_){}
  try{ navPendingFeedback(true); }catch(_){}
  showHubLoader();                // Cover during the soft-navigation async window (fetch + heavy script eval) to avoid a white-screen flash
  softNavigate(t, false);
}

/* ===== P0-TAB-CROSSTALK (10-28): rollback snapshot for soft navigation's "perceived feedback first" =====
   Meaning: at the moment of click we have already changed the **title and nav highlight** to the target page, while the body hasn't swapped yet.
   This object is the record of "what I changed early"; softNavigate handles its two outcomes separately:
     · content truly swapped → clear the snapshot (content and perception now agree; nothing to restore)
     · failed/interrupted → restore the title and highlight from the snapshot (back to "consistent but still on the old page")
   Why this is necessary: the page mix-up she reported (top bar says words page / body is writing page) is exactly the shape of these two being inconsistent;
   and the `location.href = t.href` in the failure branch is async and may be blocked by the mock-exam lock or self-heal gate,
   and if the jump doesn't happen the inconsistency is left on screen forever. */
let _navOptimistic = null;
function clearNavOptimistic(){ _navOptimistic = null; }
function rollbackNavOptimistic(){
  if(!_navOptimistic) return;
  const snap = _navOptimistic; _navOptimistic = null;
  try{ if(snap.title) document.title = snap.title; }catch(_){}
  try{ if(snap.prevFile && typeof updateActiveNav === 'function') updateActiveNav(snap.prevFile); }catch(_){}
}

/* ===== PERF-NAV-2A (10-26): soft navigation's "instant feedback on click" trio =====
   ① navPendingFeedback(on): top 2px indeterminate progress bar + old main opacity reduction
      · progress bar: fixed bar directly under body, 2px, pure CSS animation (takes no layout space, causes no shift)
      · opacity reduction: only touches opacity, **doesn't clear main** — a white screen is scarier than "old content a bit faded"
      · idempotent: repeated calls just restart the timer; off must clean up completely (including the animation end state)
   ② Mutually exclusive with the mock-exam lock: soft navigation never runs during a mock exam (the first gate blocks it), so no extra check is needed here. */
let _navPendingTimer = null;
function navPendingFeedback(on){
  const bar = _ensureNavProgressBar();
  const main = document.querySelector('main');
  if(on){
    if(bar) bar.classList.add('on');
    if(main) main.style.opacity = '.4';
    if(_navPendingTimer) clearTimeout(_navPendingTimer);
    /* Fallback: in case some path forgets to call off (exception / before falling back to full-page navigation), auto-hide after 6s — never leave the page half-transparent */
    _navPendingTimer = setTimeout(() => { try{ navPendingFeedback(false); }catch(e){} }, 6000);
  }else{
    if(_navPendingTimer){ clearTimeout(_navPendingTimer); _navPendingTimer = null; }
    if(bar) bar.classList.remove('on');
    if(main) main.style.opacity = '';
  }
}
function _ensureNavProgressBar(){
  let el = document.getElementById('navProgress');
  if(el) return el;
  try{
    el = document.createElement('div');
    el.id = 'navProgress';
    el.setAttribute('aria-hidden', 'true');
    el.className = 'nav-progress';
    document.body.appendChild(el);
    return el;
  }catch(e){ return null; }
}

function onHubPopState(){
  /* 🔴 10/20 mock-exam lock: the browser back button also leaves the exam room → block it and restore the status bar.
     Note: by the time popstate fires the URL has already changed; use pushState to write the current URL back (without reloading the page). */
  if(hubExamLocked()){
    try{ history.pushState({ hub: _hubCurrentFile || '' }, '', location.href); }catch(e){}
    hubExamGuardNav();
    return;
  }
  const file = normalizePageFile(location.pathname.split('/').pop() || 'home.html');
  const page = PAGES.find(p => p.file === file);
  if(page) softNavigate({ id: page.id, file: page.file, href: file }, true);
  else location.reload();
}

/* 🔴 10/20 mock-exam lock: popstate only covers "back within the same document".
   If the page before the mock exam in her history stack is **another document** (e.g. she came in from an external page, or refreshed),
   going back directly unloads this document → the exam room and all answered content are gone, and popstate never gets a chance to run.
   beforeunload is the last line of defense: unloading during a mock exam → show the browser's native confirmation dialog ("your answers will be lost if you leave").
   ⚠️ Must use e.preventDefault() + e.returnValue = '' (modern browsers require a non-empty returnValue to show the dialog),
   and this dialog is rendered natively by the browser with non-customizable text — it is the only mechanism that can stop "cross-document departure". */
window.addEventListener('beforeunload', function(e){
  if(!hubExamLocked()) return;
  e.preventDefault();
  e.returnValue = '';
  return '';
});

/* ===== Soft-navigation resource cache (9/9 performance project) =====
   Old implementation: every tab switch re-fetched the target page HTML, then serially fetched each script on that page (cache:'no-cache' forcing re-download).
   The speaking page's 6 scripts ≈210KB, the writing page ≈140KB — re-downloaded on every switch, 1s+ per switch on slow networks/mobile,
   this was the root cause of "tab clicks take too long to load".
   Current implementation: HTML (parsed Document) and script sources go into in-memory Maps:
   - switching to the same page a second time = zero network requests, zero waiting;
   - even the first visit can hit the cache primed in advance by "idle prefetch" (see prefetchAll);
   - lives only in the current session (invalidated on refresh), so a new deployment (?v= change) is never cached forever. */
const _navDocCache = new Map();     // file -> { doc, v } (v = the script version referenced by that page's HTML, used for deployment drift detection)
const _navCodeCache = new Map();    // src  -> source text
/* 🔵 PERF-NAV-2A (10-26): 20s → 5s.
   Previously it took 20 seconds before falling back to full-page navigation — on a slow network that meant "making her stare at the old page for up to 20 seconds",
   exactly her "clicked and nothing moved for ages". With 5 seconds, if it can't get it, go full-page: a full-page navigation reloads, yes,
   but **it always gets there**, which matches expectations better than waiting indefinitely. */
const NAV_FETCH_TIMEOUT = 5000;
function navFetchOpts(){
  if(typeof AbortController === 'function'){
    const ac = new AbortController();
    setTimeout(() => ac.abort(), NAV_FETCH_TIMEOUT);
    return { cache: 'default', signal: ac.signal };
  }
  return { cache: 'default' };
}
/* 9/15 fix for "long-lived tabs keep showing pre-update UI": the in-memory cache / already-executed scripts only reflect "the version at this boot",
   and when a tab stays open across sleep/deployments, soft navigation forever uses the old document + old scripts (manifesting as the 9/13 mock-exam tab redesign, the ten-day filter fix, etc.
   all "not taking effect"), only a hard refresh restored it. From 9/20 design/75, changed to two-level self-heal of "same-page baseline comparison + probe fallback":
   ① same-page baseline (navVersionCheck): only a fingerprint change for the same page within this session counts as a real deployment; ② probe (navDeployProbe, authoritative):
   online home.html (no-store) fingerprint vs boot fingerprint. On the action side soft heal = reload only,
   hard heal (unregister SW + clear caches) executes once only when "≥2 consecutive probe rounds still show drift".
   9/15 second fix (hard evidence from Zhizhi: this time only data.js/scores.js/common.css were bumped, common.js was untouched → single-point comparison failed,
   review page first entry showed old rendering + old styles, only a hard refresh fixed it): the fingerprint expanded from the single point common.js to three globally shared assets
   "common.js + data.js + common.css" (the 14-page same-bump deployment discipline guarantees all three always change together); any difference triggers self-heal. */
function assetVer(el){
  try{
    const ref = el.getAttribute('src') || el.getAttribute('href') || '';
    const m = ref.match(/v=([0-9a-z]+)/);
    return m ? m[1] : '';
  }catch(e){ return ''; }
}
function assetSig(root){
  try{
    const parts = [];
    /* After the 10/19 split of the shared shell into 7 blocks, the fingerprint must cover **all common-*.js**: watching only common.js means
       when a change touches only a block like common-shell.js and leaves common.js untouched, this function can't detect the deployment drift
       (the 9/15 incident was exactly "only data.js/scores.js/common.css were bumped" causing single-point comparison to fail). */
    root.querySelectorAll('script[src^="js/"]').forEach(el => {
      const base = (el.getAttribute('src') || '').split('?')[0];
      if(base === 'js/data.js' || base === 'js/common.js' || base.indexOf('js/common-') === 0){
        parts.push(base.replace(/^js\//, '') + ':' + assetVer(el));
      }
    });
    const css = root.querySelector('link[href*="common.css"]');
    parts.push('common.css:' + (css ? assetVer(css) : ''));
    return parts.join('|');
  }catch(e){ return ''; }
}
const BOOT_SCRIPT_V = assetSig(document);
function docScriptVersion(doc){
  return assetSig(doc);
}
let _navSelfHealing = false;
/* 9/20 design/75 de-nuclearized self-heal — SW v14's tiered caching is now a formal offline capability; the 9/4 era of "SW is the fault source"
   had the nuclear action "unregister SW + clear all CacheStorage" demoted to a separate hard heal, executed once only when "multiple consecutive probe rounds still report drift
   and a normal reload can't recover (genuinely pathological SW cache)". Regular self-heal (soft heal) only reloads. */
function navSelfHealReload(){
  if(_navOfflineHold) return;               // design/79 offline gate: no self-heal while offline (the probe is bound to fail; reload would only fire repeatedly)
  if(_navSelfHealing) return;
  /* 🔴 10-23 HOTFIX deployment storm: never self-heal reload while a soft navigation is in progress.
     pushState executes only after runPageScript — reloading mid-navigation lands on the **old page URL**,
     which she perceives as "clicked into a subpage and suddenly got bounced back to another page". Changed to: drift during navigation is only recorded,
     and the periodic probe (now every 10 minutes) settles it once the page is stable. */
  if(_softNavBusy){ console.warn('[hub] 软导航进行中 → 本次自愈推迟（不打断切换）'); return; }
  /* 🔴 10/20 mock-exam lock: a self-heal reload would refresh a person mid-exam right out of the page (= "randomly kicked out").
     The probe interval was widened from 60s to 10min on 10-23 (see navDeployProbe); if she stays in a mock exam for a few minutes,
     the probe sees a new online version and calls navSelfHealReload() → location.reload() → exam room and all answered content gone.
     Fix: **defer** self-heal during a mock exam (record "can't reload now"), and reload after submission/exit if still needed.
     ⚠️ Use "defer", not "skip": otherwise she'd stay stuck on the old version after exiting the exam
     until the user manually refreshes next time (that is exactly the shape of the 10/8 "stuck on old version all night" incident). */
  if(typeof hubExamLocked === 'function' && hubExamLocked()){
    _hubPendingHeal = true;
    console.warn('[hub] 模考进行中 → 推迟自愈刷新（考完再刷）');
    return;
  }
  try{
    const last = Number(sessionStorage.getItem('hub_nav_v_rl') || 0);
    if(Date.now() - last < 300000) return;   // 10-23 HOTFIX: no reload if a self-heal already happened within 5 minutes (was 60s; on heavy deployment days it would reload in a chain reaction)
    sessionStorage.setItem('hub_nav_v_rl', String(Date.now()));
  }catch(e){ return; }                       // sessionStorage unavailable (private mode etc.) → give up self-heal; never reload blindly
  _navSelfHealing = true;
  location.reload();                         // Full-page refresh: in-memory caches rebuild with the session, the new HTML+JS take full effect
}
/* hard heal (the nuclear option; only navDeployProbe calls it once when the sessionStorage count is ≥2, then resets the count):
   unregister SW + clear CacheStorage + reload. SW v14's SWR / network-first / SW_UPDATED mechanisms themselves are untouched. */
function navHardHeal(){
  if(_navOfflineHold) return;               // design/79 offline gate: never unregister SW / clear caches while offline
  /* 🔴 NAV-HEAL-GUARD-1 (10-27): soft self-heal navSelfHealReload has had these two guards for ages, **hard self-heal had none** —
     and hard heal is more drastic than a soft reload (unregister SW + clear CacheStorage); once it fires mid-soft-navigation or during a mock exam,
     the consequences are the same "click in and get bounced back" / "exam room and all answered content gone", only with a higher recovery cost.
     So the same two guards are added here, **guards only, no change to existing behavior**:
       ① soft navigation in progress → defer this time (pushState hasn't landed; reloading now falls back to the old page URL, which she perceives as "bounced back to the home page");
       ② mock exam in progress → defer and record pending (reload after the exam, same policy as soft self-heal, avoiding "stuck on the old version all night").
     ⚠️ Use "defer", not "skip": skipping would leave her on the old version until a manual refresh. */
  if(_softNavBusy){ console.warn('[hub] 软导航进行中 → 本次硬自愈推迟（不打断切换）'); return; }
  if(typeof hubExamLocked === 'function' && hubExamLocked()){
    _hubPendingHeal = true;
    console.warn('[hub] 模考进行中 → 推迟硬自愈（考完再刷）');
    return;
  }
  try{
    const lastHard = Number(sessionStorage.getItem('hub_nav_hard_rl') || 0);
    if(Date.now() - lastHard < 1800000) return;   // 10-23 HOTFIX: at most one nuclear action per 30 minutes (was 60s; each nuclear action = clear the whole site cache and re-download, which on slow networks means minutes of stalling)
    sessionStorage.setItem('hub_nav_hard_rl', String(Date.now()));
    sessionStorage.setItem('hub_nav_v_rl', String(Date.now()));   // Record in throttle: no soft self-heal within 60s after a hard heal
    sessionStorage.setItem('hub_nav_heal_n', '0');                // Reset the drift counter
  }catch(e){ return; }
  _navSelfHealing = true;
  console.warn('[hub] 硬自愈：连续多轮探针漂移且 reload 无法恢复，注销 SW 并清空缓存重建');
  try{
    if('serviceWorker' in navigator && navigator.serviceWorker.getRegistrations){
      navigator.serviceWorker.getRegistrations().then(rs => (rs || []).forEach(r => { try{ r.unregister(); }catch(_){} })).catch(function(){});
    }
    if(window.caches && caches.keys){
      caches.keys().then(ks => (ks || []).forEach(k => { try{ caches.delete(k); }catch(_){} })).catch(function(){});
    }
  }catch(e){}
  location.reload();
}
/* 9/20 design/75 detection-side rewrite: "target-page fingerprint vs BOOT_SCRIPT_V cross-page comparison" was a design flaw in the per-page buster era
   — some page's buster statically differs from the boot page's (on 9/20 task two, missing css buster updates on some pages actually happened) → every soft navigation
   wrongly judged deployment drift → nuclear self-heal crippled the offline capability wholesale. Now changed to "same-page baseline comparison":
   - memory hit: no comparison (a hit means this session already confirmed that page);
   - network fetch: compare against the fingerprint of the old record for the same file in _navDocCache; different = that page really was redeployed within this session → self-heal;
   - first fetch of that page (no baseline): never compare — per-page buster static inconsistency therefore never triggers.
   The authoritative fallback remains navDeployProbe (home.html no-store vs BOOT_SCRIPT_V; SW already passes _probe through). */
function navVersionCheck(file, doc){
  const prev = _navDocCache.get(file);
  if(!prev || !prev.v) return;               // First fetch of this page: no same-page baseline, never compare
  const v = docScriptVersion(doc);
  if(!v || v === prev.v) return;
  /* 🔴 10-23 HOTFIX deployment storm: "same-page baseline drift" during soft navigation is only recorded, not interrupted.
     The original implementation called navSelfHealReload() directly here → full-page reload while the switch was underway →
     the URL still pointed at the old page (pushState not executed) → she saw "clicked into page A and got bounced back to page B".
     Now: during soft navigation only update the baseline (next time that page comes from the memory cache, no more misjudgment),
     and leave version settling to navDeployProbe's next probe round after the page stabilizes. */
  console.warn('[hub] 检测到本页部署更新（基线 ' + prev.v + ' / 最新 ' + v + '）' + (_softNavBusy ? ' · 软导航中，不打断切换，等周期探针收口' : '，自动刷新以加载新版'));
  if(!_softNavBusy) navSelfHealReload();
}
/* 9/15 second-fix addendum — residual hole in the memory-hit path: a cache hit compares "cached document vs boot fingerprint",
   and a page cached *before* the deployment has both equal, so drift can never be detected (hard evidence from Zhizhi: the review page's second entry across a deployment still showed old rendering).
   Added a background deployment probe: each soft navigation triggers it (60s throttle) to fetch the latest home.html (no-store bypasses all caches),
   parse the asset fingerprint and compare with the boot fingerprint; different → navSelfHealReload. The probe doesn't block navigation (fire-and-forget),
   multiple switches within 60s send only one request, near-zero cost. */
let _probeAt = 0, _probeBusy = false, _probeHandledThisBoot = false;

/* ===== design/79 offline status light + self-heal third gate (offline gate) =====
   SW v25 already made the whole site available offline (navigate goes through cache, static SWR), but when the network drops she has no idea: she cannot tell
   "a vocabulary card is stuck" from "the network is down"; AI features (speaking diagnostics/translation) always fail offline and she thinks her Key is at fault.
   This section does exactly two things:
   ① Status light: on offline, immediately show "Currently offline · cached content shown"; on online, hide it after a 1.5s delay
      (on weak networks online/offline flicker momentarily; hiding immediately makes it "flash and then disappear"), stays visible until recovery, not a toast;
   ② ⭐ Self-heal third gate _navOfflineHold: navDeployProbe is a network request and always fails offline; without the gate you get
      an "offline → probe judges drift → reload → offline again…" repeated-fire storm (same root as the dozens of hard self-heals on 9/20).
      While offline: no judgement/no counting/no reload; on recovery clear the drift count (the "drift" during an outage is an illusion and should not accumulate).
   ⚠️ Additive to design/75's two anti-storm gates (_probeHandledThisBoot once per boot + hard heal capped at 60s):
      this gate only adds; it does not delete or change the first two.
   Node attached directly to body (soft navigation only swaps <main>, so it is naturally never removed); id singleton + ensure-once, repeated renders do not stack.
   ⭐ Mutually exclusive with design/78 (SW update prompt): when 78 is wired in, the "new version found" prompt may only be shown
      after setOfflineState(false) hides the offline bar (offline cannot have a new version to refresh to). */
const OFFLINE_BAR_ID = 'offlineBar';
const OFFLINE_BAR_TEXT = '当前离线 · 已显示缓存内容';
let _navOfflineHold = false;      // true = offline period: self-heal judgement/counting/reload all skipped
let _isOffline = false;           // Current network state (the status light exists only when true)
let _offlineHideTimer = null;     // Timer to hide the status light after online
function setOfflineState(isOffline){
  _isOffline = !!isOffline;
  if(_isOffline){
    if(_offlineHideTimer){ clearTimeout(_offlineHideTimer); _offlineHideTimer = null; }
    _navOfflineHold = true;                       // Set the gate first, then render (a render exception must not leave the gate unset)
    try{ if(document.body) renderOfflineBar(); }catch(e){}
  } else {
    // Reconnect: drift count from the outage is an illusion → reset to zero (key name per self-heal measurements: hub_nav_heal_n)
    try{ sessionStorage.setItem('hub_nav_heal_n', '0'); }catch(e){}
    if(_offlineHideTimer) clearTimeout(_offlineHideTimer);   // Flapping online events: keep only the last timer
    _offlineHideTimer = setTimeout(() => {
      _offlineHideTimer = null;
      _navOfflineHold = false;                    // Delayed gate release: give the network a stable window before self-heal judgement is allowed again
      removeOfflineBar();
      /* design/78 hook point: only here (already online and the offline bar already hidden) may "New version found · tap to refresh" be shown. */
    }, 1500);
  }
}
function renderOfflineBar(){
  if(!document.body || document.getElementById(OFFLINE_BAR_ID)) return;   // Singleton: do not insert again if it already exists
  const el = document.createElement('div');
  el.id = OFFLINE_BAR_ID;
  el.className = 'offline-bar';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.textContent = OFFLINE_BAR_TEXT;
  document.body.appendChild(el);
}
function removeOfflineBar(){
  const el = document.getElementById(OFFLINE_BAR_ID);
  if(el && el.parentNode) el.parentNode.removeChild(el);
}
function initOfflineBar(){
  if(window.__offlineBarBound) return;            // One-time guard: soft navigation/repeated calls do not stack listeners
  window.__offlineBarBound = true;
  window.addEventListener('offline', () => setOfflineState(true));
  window.addEventListener('online',  () => setOfflineState(false));
  if(navigator.onLine === false) setOfflineState(true);   // Offline right at cold start (the event will not be replayed)
  // Fallback poll: some proxy/VPN environments do not fire online/offline events. Reads navigator.onLine only, sends no requests.
  setInterval(() => {
    const off = (navigator.onLine === false);
    if(off !== _isOffline) setOfflineState(off);
  }, 30000);
  /* ⭐ 10/8 evening: add a fourth trigger source to the deploy probe — a timer.
     Previously navDeployProbe only fired on soft navigation (navGetDoc); she stayed in the writing page all evening tapping tabs/tests,
     with no soft navigation at all → self-heal never ran → stuck on the old version all evening (the direct amplifier of the fifth incident on 10/8).
     🔴 10-23 HOTFIX deployment storm: interval relaxed from 60s to 10min.
     Background = construction moved to a multi-window pipeline (31 SW bumps from 08:20 to 20:26 that day, one every 23 minutes on average);
     a probe every 60s means "within 1 minute of every deploy she is forcibly refreshed once", and on top of the SW activate c.navigate hard refresh and the hard-heal cache clearing,
     that is exactly her reported "flashing back and forth / UI good one moment, bad the next / super laggy".
     With a 10min probe, updates take at most 10 minutes to take effect — far better than being interrupted several times an hour.
     (The function has built-in throttling + once-per-boot upgrade gate + offline gate + 5min self-heal cooldown; all anti-storm gates still apply.) */
  setInterval(() => {
    try{ if(typeof navDeployProbe === 'function' && !_navOfflineHold) navDeployProbe(); }catch(e){}
  }, 600000);
  // First probe delayed 2min: give boot's own PRECORE/sync room (her slow network), avoid grabbing bandwidth at startup
  setTimeout(() => { try{ if(!_navOfflineHold) navDeployProbe(); }catch(e){} }, 120000);
}

function navDeployProbe(){
  if(_navOfflineHold) return;   // design/79 offline gate: no probing while offline (no judgement, no counting, no reload)
  // Throttle interval can be overridden by localStorage hub_probe_interval (used by regression tests to inject a short interval; normal users have no such key = 10min)
  let iv = 600000;
  try{ iv = Number(localStorage.getItem('hub_probe_interval')) || 600000; }catch(e){}
  if(_probeBusy || Date.now() - _probeAt < iv) return;
  _probeAt = Date.now(); _probeBusy = true;
  fetch('home.html?_probe=' + Date.now(), { cache: 'no-store' })
    .then(r => (r && r.ok) ? r.text() : '')
    .then(t => {
      _probeBusy = false;
      if(!t || !BOOT_SCRIPT_V) return;
      const doc = new DOMParser().parseFromString(t, 'text/html');
      const v = docScriptVersion(doc);
      if(v && v !== BOOT_SCRIPT_V){
        // ⭐ Only one upgrade judgement per boot: prefetchAll fires multiple probe rounds within the same boot
        //   (with hub_probe_interval squeezed to 400ms locally, one boot can fire a dozen+ rounds),
        //   without the gate the count would instantly be pushed to 2 → nuke fired repeatedly, reload storm.
        if(_probeHandledThisBoot) return;
        _probeHandledThisBoot = true;
        // Drift round count (sessionStorage, survives reload): ≥2 means a normal reload cannot recover → only then upgrade to hard heal
        let n = 0;
        try{ n = Number(sessionStorage.getItem('hub_nav_heal_n') || 0); }catch(e){}
        n += 1;
        try{ sessionStorage.setItem('hub_nav_heal_n', String(n)); }catch(e){}
        // 🔴 10-23 HOTFIX deployment storm: do not interrupt during soft navigation (pushState not yet landed → reload bounces back to the old page).
        //    Drift during navigation is already recorded by _probeHandledThisBoot for this boot; the next probe round after the page stabilizes will close it out.
        if(_softNavBusy){ console.warn('[hub] 探针检测到站点已更新（运行 ' + BOOT_SCRIPT_V + ' / 线上 ' + v + '）· 软导航中，本轮不打断，等页面稳定后收口'); return; }
        console.warn('[hub] 探针检测到站点已更新（运行 ' + BOOT_SCRIPT_V + ' / 线上 ' + v + '）' +
          (n >= 2 ? '，连续 ' + n + ' 轮未恢复 → 硬自愈' : '，自动刷新'));
        if(n >= 2){ navHardHeal(); return; }
        navSelfHealReload();
      } else {
        // Probe confirms the live fingerprint matches the running fingerprint → reset drift count (when offline/no response the count is untouched, see catch)
        try{ sessionStorage.setItem('hub_nav_heal_n', '0'); }catch(e){}
      }
    })
    .catch(() => { _probeBusy = false; });
}
async function navGetDoc(file){
  navDeployProbe();                        // Background deploy probe (throttled): drift detection that even the in-memory hit path cannot bypass
  if(_navDocCache.has(file)){
    const hit = _navDocCache.get(file);
    return hit.doc;                            // In-memory hit: skip comparison; under the same-page baseline mechanism a hit means this session's known state
  }
  const res = await fetch(file, navFetchOpts());   // Goes through the HTTP cache: unchanged → 304; after deploy the ?v= change fetches fresh
  if(!res.ok) throw new Error('HTTP ' + res.status);
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
  navVersionCheck(file, doc);                  // Compare against the old same-page baseline; skip comparison the first time that page is fetched
  _navDocCache.set(file, { doc, v: docScriptVersion(doc) });
  return doc;
}
async function navGetCode(src){
  if(_navCodeCache.has(src)) return _navCodeCache.get(src);
  const res = await fetch(src, navFetchOpts());
  if(!res.ok) throw new Error('HTTP ' + res.status);
  const code = await res.text();
  _navCodeCache.set(src, code);
  return code;
}
/* List of scripts the target page wants to execute (in HTML declaration order; the main script's index is in list.mainIdx)
   ⚠️ 9/15 verified by Zhizhi: the old version forced "main script first", breaking HTML declaration order — in speaking.html
   sentence-drill.js (which sets the window.__SENT_V2_ON flag at top level) is declared before speaking.js;
   on the first soft navigation into the page, speaking.js evals first, reads the flag as still undefined → falls back to the default empty pdView (blank page);
   on the second visit the flag is already left over as true on window, so it works. Must eval strictly in declaration order. */
function pageScriptSources(id, doc){
  const list = [];
  const mainBase = 'js/' + id + '.js';
  let mainSrc = mainBase;
  if(doc){
    const s = doc.querySelector('script[src*="' + mainBase + '"]');
    if(s && s.getAttribute('src')) mainSrc = s.getAttribute('src');
  }
  let mainIdx = -1;
  if(doc){
    doc.querySelectorAll('script[src]').forEach(s => {
      const src = s.getAttribute('src');
      if(!src || !src.startsWith('js/')) return;
      const base = src.split('?')[0];
      /* 10/19: the shared shell has been split into js/common.js + 6 js/common-*.js blocks; like data.js they are
         "globally shared" rather than page scripts — miss any block when scheduling it, and that block will be treated as a page script and
         re-run on every soft navigation (cloud sync / soft navigation itself re-initialized → listeners and heartbeat stacked). */
      if(base === 'js/data.js' || base === 'js/common.js' || base.indexOf('js/common-') === 0) return;
      if(base === mainBase){ mainIdx = list.length; list.push(mainSrc); return; }
      if(list.indexOf(src) === -1) list.push(src);
    });
  }
  /* 🔴 10/4 18:42 group pages (plans-hub / study / me) share js/hubgroup.js and have **no** js/{id}.js.
     The old code `if(mainIdx === -1){ list.unshift(mainSrc) }` would force a **nonexistent js/study.js**
     to the front of the list -> every soft navigation hit a 404 (caught and silenced, but it slows things down and pollutes the console).
     Correct fix: if doc exists and **actually declares other business scripts** inside, do not add mainSrc (those declarations are the real scripts);
     only when doc is missing (fetch failed) fall back to guessing by id. */
  if(mainIdx === -1){
    if(doc){
      if(list.indexOf(mainSrc) === -1 && list.length > 0) mainIdx = 0;   // Declarations exist -> use them, do not add
      else if(list.length === 0) throw new Error('no-script:' + id);     // None at all -> let the upper layer fall back
    }else{
      list.unshift(mainSrc); mainIdx = 0;   // Only when doc is missing fall back to guessing by id
    }
  }
  list.mainIdx = mainIdx;
  return list;
}

async function softNavigate(t, isPop){
  /* admin.html is self-contained and has no <main>: any programmatic entry that mistakenly passes it always gets a full-page jump, never a soft swap that tears the page apart */
  if(t && (t.id === 'admin' || t.file === 'admin.html' || String(t.href || '').split('?')[0].split('#')[0] === 'admin.html')){
    location.href = t.href || 'admin.html'; return;
  }
  /* 🔴 10/20 mock exam lock (last line of defense): softNavigate can be triggered by clicks, popstate, and programmatic
     calls from various pages (bank.js spkStartMock / writing / speaking entries).
     Intercept once at the outermost layer — "leaving the exam room" from any source goes through the same gate. */
  if(hubExamGuardNav()) return;
  /* 🔴 NAV-SOFTNAV-HANG-1: a second click during a transition must not be dropped outright, nor rolled back to the first page's target.
     Keep only the last real target; after finally completes cleanly, chain serially — avoid concurrent grabs of the main content and history stack. */
  if(_softNavBusy){
    _softNavPending = { t, isPop: !!isPop };
    if(typeof toast === 'function') toast('已记住这次跳转，当前页面就绪后继续…');
    return;
  }
  _softNavBusy = true;
  _lastNavAt = Date.now();   // 10/8 navigation priority: three sync streams yield (see navBusyGrace comments)
  /* 🔴 10/20 mock exam lock "residual safety": if soft navigation got here, it means it was **not blocked by the exam lock** (normal path).
     So explicitly clear the lock — in case some other path (e.g. a page directly mutating DOM, some history.pushState)
     left the lock in the enabled state, the new page would be "locked out" after the swap (all navigation blocked, she can't go anywhere).
     ⚠️ Order matters: unlock after hubExamGuardNav() — clicking a link during the mock exam must still be blocked.
     Side-effect check: flushHeal is called without arguments on unlock → no pending refresh triggered (the exam page's own exit path handles that). */
  try{ hubExamLock(false, '', false); }catch(e){}
  try{
    if(window.matchMedia && window.matchMedia('(max-width:860px)').matches){ document.body.classList.remove('nav-open'); syncNavToggle(); }
    hubClearOrphanPageTimers();   // P0-A: clear leftover timer poll heartbeats before leaving the old page, avoid "multiple timers running at once / numbers jumping" when soft navigation re-enters the page
    // On in-memory cache hit this step is synchronous (microtask level): zero network, zero waiting
    const doc = await navGetDoc(t.href);
    const newMain = doc.querySelector('main');
    const main = document.querySelector('main');
    if(!newMain || !main) throw new Error('目标页缺少 <main>');
    await swapPageStyles(doc, t.id);                    // Sync page-specific styles (inline <style> + css/p/*.css) to avoid style loss / style bleed across pages
    main.innerHTML = newMain.innerHTML;                 // Replace only the content area; sidebar/global state preserved
    syncMainAttrs(newMain, main);                       // 🔴 11-23 root cause: sync <main>'s id/class, see function comments
    /* 🔵 PERF-NAV-2A (10-26): content has already been swapped to the target page → immediately remove the "semi-transparent waiting state".
       Do not wait for script eval to finish (that takes a while longer); first restore the look to normal opacity;
       keep the progress bar until runPageScript ends (the hideHubLoader line will close it together). */
    try{ if(main) main.style.opacity = ''; }catch(e){}
    if(doc.title) document.title = doc.title;
    /* 🔴 10/6 01:12 "current page identity" is aligned here once and for all — covers **all entry points** (click / back / direct softNavigate calls).
       Previously only onHubLinkClick wrote _hubCurrentFile; the popstate (browser back) path never wrote it → identity lagged. */
    _hubCurrentFile = t.file;
    /* 10-26 KIMI-THEME-1: three themes take effect across pages — soft navigation only swaps <main>, so data-scheme on <html> does not follow by itself.
       Place after _hubCurrentFile has been written, and pass the **target page filename** explicitly (location has not changed yet,
       the same timing trap as "runPageScript before pushState"). bank.html removes the attribute itself via applyScheme. */
    try{ if(typeof applyScheme === 'function') applyScheme(t.file); }catch(e){}
    /* 🔴 design/113A3a rollout batch: home uses the top bar, other pages use the sidebar, but soft navigation only swaps <main> and does not rebuild navigation.
       Crossing the boundary (home↔other pages) requires an extra injectNav shell swap, otherwise entering bank from home keeps
       the home top bar (sidebar never renders), and returning home from bank keeps the sidebar (top bar never appears).
       Place after _hubCurrentFile has been written: injectNav re-reads it → renders the correct shell + correct highlight.
       Rebuild only happens on the boundary crossing (top bar 44px / sidebar rebuilt once; perceptually equivalent to a full page jump but without a refresh).
       The click path is covered by showHubLoader; the popstate path completes in the same frame as the content swap, no perceptible flicker. */
    /* 🔴 10-22 site-wide top bar switch (design/116 batch 0): the shell is now determined by the **target page's own** <body data-shell="top">,
        no longer hardcoded to home. Soft navigation only swaps <main>; body attributes do not follow → when crossing shell boundaries the attribute must be synced before rebuilding navigation,
        otherwise you get "new page content, previous page's shell" (this trap was already confirmed once in the homea3a batch).
        hub-home still only means "home cockpit": when entering a group page from home the shell does not change, but the layout class must be removed, so it enters the same check too. */
    try{
      const _wantTop  = !!(doc.body && doc.body.getAttribute('data-shell') === 'top');
      const _hasTop   = document.body.getAttribute('data-shell') === 'top';
      const _wantHome = (t.file === 'home.html');
      const _hasHome  = document.body.classList.contains('hub-home');
      if(_wantTop !== _hasTop || _wantHome !== _hasHome){
        if(_wantTop) document.body.setAttribute('data-shell', 'top');
        else document.body.removeAttribute('data-shell');
        if(typeof injectNav === 'function') injectNav();
      }else if(typeof updateActiveNav === 'function'){
        /* Shell unchanged (e.g. "home → My Groups" are both top bar) → do not rebuild navigation (rebuilding would double-bind listeners),
            but the highlight must follow, otherwise the top bar keeps highlighting the previous page. */
        updateActiveNav(t.file);
      }
    }catch(e){ console.error('[soft-nav] 导航换壳失败', e); }
    syncBodyPageAttrs(doc);
    /* 🔴 10-23 HOTFIX-2: after soft navigation swaps content, close all top bar floating layers uniformly.
        This is a **fallback**: the click path already closed them in onHubLinkClick, but popstate (browser back) and
        programmatic softNavigate calls from pages do not go through there — the old panel keeps floating over the new page (ghost hit area). */
    try{ if(typeof tbCloseSub === 'function') tbCloseSub(); }catch(_){}
    try{ if(typeof tbCloseMe === 'function') tbCloseMe(); }catch(_){}
    try{ closeMoreSheet(); }catch(_){}
    /* 🔴 10/6 01:55 page change must return to top — fixes "every time I tap into the words page it is scrolled to the bottom by default, study and wordbank are covered".
        On mobile the real scroll container is `main.container` (css/common.css ≤860px section gives it overflow-y:auto);
        soft navigation only swaps `main.innerHTML`, **the container itself is not replaced**, so the previous page's scrollTop carries over as-is.
        The browser's native "new document starts at the top" does not hold here; we must zero it ourselves. */
    hubResetPageScroll();
    /* 🔴 AUDIT-D3-1 (10-28): the URL must already be the target page's **before the page script executes**.
       The old order was runPageScript → pushState, so anything reading `location.search` /
       `location.pathname` in the target page's script got the **previous page's** values — 10+ places site-wide read them (announce.js's
       tab=msg, common.js's getSubParam, speaking.js's open/autostart/drill/senttab,
       practice.js's autostart, rec-all.js's rec, teacher.js's email, feedback.js's fb=1,
       common-pwa.js's onb=1). Each page therefore patched around it with "delayed re-check" or "sessionStorage secret signal",
       all symptoms under the same root cause.
       Now pushState is moved before runPageScript: at this point content is already swapped (main.innerHTML written),
       _hubCurrentFile aligned, applyScheme explicitly passed t.file, shell and highlight updated —
       no state sync is owed; only the URL item is moved earlier.
       ⚠️ isPop (browser back/forward) still does not push: on popstate the URL is already the target page; pushing again would pollute the history stack.
       ⚠️ The three guards in navSelfHealReload / navHardHeal / navVersionCheck about "during soft navigation pushState
           has not landed, reload would fall back to the old page URL" still hold and are even more solid — they guard against **mid-navigation refresh**;
           now the URL lands earlier, those guards just have a shorter dangerous window, logic need not change. */
    if(!isPop) history.pushState({ hub: t.id }, '', t.url || t.href);
    // ⚠️ Performance fix (speaking/writing open lag): runPageScript evals 2140 lines of speaking.js + 4 extra scripts and renders synchronously
    //    the official question bank/P2/P3 diagnostic tree; awaiting directly would block the main thread and "freeze" the screen. Let this content swap + highlight paint first,
    //    then push heavy script execution to the next frame via requestAnimationFrame — smooth on open.
    //    Fallback: rAF is paused in background tabs (comments promised a setTimeout fallback but the original implementation had none) → race rAF + a 50ms timer,
    //    whichever comes first proceeds; never let soft navigation hang forever because the tab lost focus (_softNavBusy cannot be released).
    await new Promise(res => {
      let done = false;
      const fin = () => { if(!done){ done = true; res(); } };
      if(typeof requestAnimationFrame === 'function') requestAnimationFrame(fin);
      setTimeout(fin, 50);
    });
    await runPageScript(t.id, doc);                     // Re-execute the target page scripts (reuse ready + event binding)
    /* 🔴 P0-TAB-CROSSTALK: main content and scripts are both in place → look matches content, the snapshot's mission is over.
       Must go after runPageScript, not after main.innerHTML: only after the script finishes is "this page really alive". */
    clearNavOptimistic();
    // ⚠️ No longer call updateActiveNav a second time here: the correct highlight is already written on click (onHubLinkClick),
    //    page scripts have been audited and confirmed not to touch the sidebar .active; a second write only adds a useless repaint,
    //    and after heavy script eval blocks the main thread it triggers a "highlight flashes" effect. Single write point = zero flicker.
    /* The pushState at the original location (after runPageScript) has been moved up per AUDIT-D3-1 — see the note there.
       It must not remain here, otherwise the same page pushes twice (one extra history entry, two back presses to return). */
    prefetchAll(t.id);
    /* 🔴 AUDIT-D1-2 (10-28): the **second consumer** of `hub_reset_pending`.
       She clears data → upload fails → flag written → as long as she keeps soft-navigating within the page without restarting,
       initCloudSync (with the _cloudSyncStarted idempotency gate) will never run again → the flag hangs forever
       → the 3s poll pulls old cloud data back and merges it → "I cleared it, why did it come back".
       So after every successful page swap, check the flag once (it has an internal short-circuit "only check when the flag exists",
       zero overhead when absent; when present, **consume it synchronously on the spot** with noGrace passthrough,
       not waiting for the navigation grace window — see common-cloud.js scheduleResetConsume's comments).
       Shares the same consumeResetPending() with startup consumption; semantics are identical. */
    try{ if(typeof scheduleResetConsume === 'function') scheduleResetConsume(); }catch(e){}
    try{ navPendingFeedback(false); }catch(e){}        // PERF-NAV-2A: close progress bar and semi-transparency together
    hideHubLoader();                                   // Content swap + script execution done (DOM ready) → fade out the mask
  }catch(err){
    console.warn('[soft-nav] 软切换失败，回退整页跳转：', err);
    try{ navPendingFeedback(false); }catch(e){}        // PERF-NAV-2A: must clear the waiting state before falling back, otherwise a full-page jump would leave a ghost overlay
    /* 🔴 P0-TAB-CROSSTALK (10-28): the failure branch must **restore first** the title and highlight that were changed early on click,
       then hand over to the full-page jump fallback. Reason: `location.href = t.href` is async and may be
       blocked by the exam lock/self-heal gate/the next click — if the jump does not happen, the screen permanently keeps
       "top bar = target page, main content = old page", this inconsistency (the cross-page mess she screenshotted is exactly this).
       After restoring, the worst case is "consistently staying on the old page"; two pages spliced together never appears again. */
    rollbackNavOptimistic();
    location.href = t.href;                            // Fallback: never let navigation "hang"
  }finally{
    _softNavBusy = false;
    _lastNavAt = Date.now();   // 10/8 navigation priority: grace window starts from navigation end
    hideHubLoader();                                   // Fallback: never leave a mask behind on any exception path
    /* The last click must not be lost: chain serially after the current transition fully finishes; never grab main/history concurrently. */
    const pending = _softNavPending; _softNavPending = null;
    if(pending) softNavigate(pending.t, pending.isPop);
  }
}

/* Sync the target page's "page-specific styles" during soft navigation: inline <style> + external stylesheets (css/p/*.css + shared computer-exam shell).
   🔴 10/18 fix (root cause of her 9 phone screenshots reporting "these pages' UI is broken"):
   the original implementation only cloned <style> in <head>, completely ignoring <link rel="stylesheet" href="css/p/xxx.css">.
   So pages entered from the bottom bar/sidebar kept the **previous page's** stylesheet, and their own was never loaded —
   the settings page theme switch grew into a 225×230 blob, the speaking mock exam timer arc took half the screen, the study heatmap cells filled the whole row,
   mock exam record dates stacked vertically... all the same disease of "missing this page's styles".
   Fix: when switching pages, remove the old page's css/p/*.css and replace with the target page's; remove the old sheet only after the new one's onload → no flicker, no style loss. */
async function swapPageStyles(doc, pageId){
  document.querySelectorAll('style[data-hub-style]').forEach(el => el.remove());
  doc.querySelectorAll('head style').forEach((style, idx) => {
    const clone = style.cloneNode(true);
    clone.setAttribute('data-hub-style', pageId + '-' + idx);
    document.head.appendChild(clone);
  });
  /* EXAM-SHELL-1118: exam-shell.css is only loaded on the writing / past-exam pages, but it is not a page style under css/p/.
     If only css/p/*.css is moved here, soft-navigating into writing from home or another page will not load the whole computer-exam shell styling,
     and the top bar brand, task instruction strip, left/right columns and Option overlay all fall back to unstyled bare DOM.
     Include this shared shell stylesheet in soft navigation sync so users no longer need a full page refresh. */
  const isNavCss = el => {
    const href = el.getAttribute('href') || '';
    return href.indexOf('css/p/') >= 0 || href.indexOf('css/exam-shell.css') >= 0 || href.indexOf('css/shell-unify.css') >= 0;
  };
  const nextHrefs = [...doc.querySelectorAll('link[rel="stylesheet"]')]
    .map(l => l.getAttribute('href') || '').filter(h => h.indexOf('css/p/') >= 0 || h.indexOf('css/exam-shell.css') >= 0 || h.indexOf('css/shell-unify.css') >= 0);
  const oldLinks = [...document.querySelectorAll('link[rel="stylesheet"]')].filter(isNavCss);
  if(nextHrefs.join('|') === oldLinks.map(l => l.getAttribute('href')).join('|')) return;
  await Promise.all(nextHrefs.map(href => new Promise(res => {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = href;
    l.setAttribute('data-hub-css', pageId);
    let done = false;
    const fin = () => { if(!done){ done = true; res(); } };
    l.onload = fin;
    l.onerror = fin;
    /* 11-04 PLAN-SOFTNAV-COLLAPSE-1 (root cause of her report "the add-task block is squeezed into a narrow strip one character per line"):
       Here it used to be appendChild — the new stylesheet was appended at the end of <head>, after the page's inline <style>.
       With equal specificity (0,1,0) the later one wins, so old rules in css/p/xxx.css overrode the page's inline patches:
       opening /plans.html directly is fine (inline comes later), but entering via top bar navigation always collapses (CSS moved after inline).
       Nothing to do with network speed or cache; it happens whenever soft navigation is used — she always enters via navigation, so only she saw it.
       Fix: insert before the first inline <style>, making "external CSS first, page inline later" identical to direct open;
       fall back to appendChild only when there is no inline style. This is one structural change fixing all pages of this kind. */
    if(href.indexOf('css/exam-shell.css') >= 0 || href.indexOf('css/shell-unify.css') >= 0){
      /* exam-shell and shell-unify are both at the end of head on direct open; soft navigation keeps the same order to avoid fighting page inline patches. */
      document.head.appendChild(l);
    } else {
      const firstInline = document.head.querySelector('style');
      if(firstInline) document.head.insertBefore(l, firstInline);
      else document.head.appendChild(l);
    }
    setTimeout(fin, 4000);   // Fallback: slow network/load failure must not hang soft navigation
  })));
  oldLinks.forEach(el => el.remove());
}

/* Update sidebar highlight (do not rebuild the sidebar, avoid losing scroll position/search state) */
function updateActiveNav(file){
  if(file) _hubCurrentFile = file;   // Soft navigation records the real current page first, so later injectNav does not mismatch the highlight against a lagging pathname
  const nav = document.getElementById('mainNav');
  if(nav){
    nav.querySelectorAll('.side-item').forEach(a => {
      a.classList.toggle('active', a.getAttribute('href') === file);
    });
    /* design/113A3a: home top bar capsules + "More" panel item highlight (same write point as .side-item)
       10-22: file→capsule ownership mapping goes through capActiveFile (study group lights "Words" etc.), keeping the same criteria as top bar rendering */
    const _capFile = (typeof capActiveFile === 'function') ? capActiveFile(file) : file;
    nav.querySelectorAll('.tb-item').forEach(a => {
      a.classList.toggle('on', a.getAttribute('href') === _capFile);
    });
    nav.querySelectorAll('.tb-more-item').forEach(a => {
      a.classList.toggle('on', a.getAttribute('href') === _capFile);
    });
  }
  // Sync "More" popover highlight (design/56; old tabbar highlight removed with the component)
  document.querySelectorAll('.sheet-item[data-id]').forEach(a => {
    const p = PAGES.find(pp => pp.id === a.dataset.id);
    a.classList.toggle('active', !!(p && p.file === file));
  });
  /* 🔴 10/4 17:55 after dock grouping, dock highlight **can no longer** rely on `.ui-menu-item[data-id]` —
     group buttons (Plans/Study/Me) have no data-id (they are buttons; data-id only exists on direct links).
     The old code made the dock highlight **nothing at all** after soft navigation (probe confirmed: entering writing.html from the study group,
     path is correct but the whole dock is grey). Fix: light up by "which group the current page belongs to".
     — Still goes through the single write point updateActiveNav to avoid flicker. */
  if(typeof dockGroupOfPage === 'function'){
    const gid = dockGroupOfPage(file);
    document.querySelectorAll('#hubDock [data-dock-group]').forEach(b => {
      b.classList.toggle('active', !!gid && b.getAttribute('data-dock-group') === gid);
    });
  }
}

/* ===== Q-6 (10-24) tighten the eval input surface =====
   🔴 Premise: **eval cannot be deleted, unsafe-eval cannot be revoked**. The two evals are load-bearing walls of soft navigation —
      · the srcs loop below = re-running the target page's script[src] on page change (without it, tabs on the speaking/writing/settings pages are all dead)
      · the inlineCodes loop below = re-running body inline scripts (the real root cause of "buttons do not work" on 10/6)
   So only "tighten the input surface": before eval, confirm this code **really comes from this site's HTML declarations**, not from any
   user input / remotely writable content (URL params, localStorage, clipboard, API responses, etc.).
   Three checks, any failure → reject and warn, never eval:
     ① The script URL must be a same-site relative path js/*.js, with no protocol/cross-origin/other weird things beyond the query string
     ② The fetched source must "look like it really is a piece of JS" (not an HTML document / not empty / not wrapped in <script>)
     ③ Inline scripts only accept ones in body (pageInlineScripts already guarantees this), and must also pass the shape check in ②
   ⚠️ Any check failure → **skip that block** rather than make soft navigation do a full-page jump — extra script failure was always skip semantics;
       only main script failure throws (keeping the original fallback path). */
function hubEvalSourceOk(src){
  try{
    const s = String(src || '').trim();
    if(!s) return false;
    /* ① Relative path + js/ prefix; ban protocol-relative, absolute URLs, cross-origin, data/blob (these are not page-declared scripts) */
    if(/^(https?:)?\/\//i.test(s)) return false;
    if(/^(data:|blob:|javascript:)/i.test(s)) return false;
    if(s.indexOf('../') >= 0) return false;          // Must not climb out of the site root
    if(s.charAt(0) === '/') { /* Allow the /js/xxx.js form */ }
    const pathOnly = s.split('?')[0].split('#')[0];
    return /^\/?js\/[A-Za-z0-9._-]+\.js$/.test(pathOnly);
  }catch(e){ return false; }
}
function hubCodeLooksLikeJs(code){
  try{
    const c = String(code || '');
    if(c.trim().length < 8) return false;            // Empty/almost empty = not a script
    if(/^\s*<!DOCTYPE/i.test(c)) return false;       // What came back is an HTML document (the kind SW falls back to)
    if(/^\s*<html[\s>]/i.test(c)) return false;
    if(/^\s*\{[\s\S]*"error"/.test(c)) return false; // API error JSON treated as script
    return true;
  }catch(e){ return false; }
}
/* Unified failure log (with page id + script name, per the construction doc requirement) */
function hubEvalReject(pageId, what, reason){
  console.warn('[soft-nav] 已拒绝执行脚本（' + reason + '）：page=' + (pageId || '?') + ' · ' + what);
}

/* Re-execute the target page scripts:
   Use indirect eval (window.eval) to execute script source in the global scope.
   - function declarations attach to global → cross-page calls still work;
   - let/const only exist in this eval's lexical scope → repeated visits do not throw "identifier already declared", and state resets on each visit.
   The script's ready(fn) runs immediately and synchronously on an already-loaded document → page init happens naturally.
   Soft navigation only swaps <main>; page-specific scripts in the original head (e.g. speaking.html's mock.js / progress.js) do not automatically re-run,
   so collect the remaining js/*.js from the target page HTML (excluding global data.js / common.js and the main script) and eval them together, avoiding uninitialized tab components. */
async function runPageScript(id, doc){
  const p = PAGES.find(p => p.id === id);
  if(!p) return;
  const srcs = pageScriptSources(id, doc);
  const MAIN = srcs.mainIdx || 0;   // Index of the main script in declaration order (only main script failure falls back to a full-page jump)
  // ⚡ Fetch all scripts in parallel (zero network on in-memory cache hit): the old implementation awaited serially, one more network RTT per script,
  //    speaking page 6 scripts = 6 serial round trips; now one concurrent fetch, then eval in the original order (order unchanged, behavior identical).
  const got = await Promise.all(srcs.map(s =>
    navGetCode(s).then(code => ({ code })).catch(err => ({ err }))
  ));
  /* 🔴 LISTEN-LEAK-1 (10-29): **no** early listener removal here anymore.
     The first version called navListenersReclaim() here to remove all of the previous round's accounts — which killed guarded page scripts
     (flag still there, listeners gone; see the rework notes above navListenersReclaim).
     Now it is "collect while evicting": after each script evals, navListenersEnd() determines
     "how many entries this round added for that key" → retire only that many old entries; anything not rebound this round is kept as-is.
     Eviction happens **after the new listeners are bound**, so there is naturally no "old removed, new not bound" gap. */
  for(let i = 0; i < srcs.length; i++){
    if(got[i].err){
      if(i === MAIN){        // Main script failure: log, then softNavigate falls back to a full-page jump; never hang
        console.error('[soft-nav] 页面脚本加载失败，将回退整页跳转：page=' + id + ' · ' + srcs[i], got[i].err);
        throw got[i].err;
      }
      console.warn('[soft-nav] 附加脚本加载失败，已跳过：page=' + id + ' · ' + srcs[i], got[i].err);
      continue;
    }
    /* Q-6 ①: validate source and shape before eval (see hubEvalSourceOk / hubCodeLooksLikeJs comments) */
    if(!hubEvalSourceOk(srcs[i])){
      hubEvalReject(id, srcs[i], '来源不在本站 js/ 白名单');
      if(i === MAIN) throw new Error('main script rejected: ' + srcs[i]);
      continue;
    }
    if(!hubCodeLooksLikeJs(got[i].code)){
      hubEvalReject(id, srcs[i], '拿到的内容不像 JS（可能是 HTML 兜底页或错误 JSON）');
      if(i === MAIN) throw new Error('main script not js: ' + srcs[i]);
      continue;
    }
    try{
      /* 🔴 LISTEN-LEAK-1: wrap eval with a listener accounting wrapper (see navListeners* comments at the top of the file).
         end goes in finally — even if the script throws, the original addEventListener must be restored on document/window. */
      navListenersBegin();
      try{
        window.eval(got[i].code);   // Idempotent re-run: page ready handlers already clear old heartbeats / rebind events internally; repeated entry does not stack
      }finally{
        navListenersEnd();
      }
    }catch(err){
      if(i === MAIN){
        console.error('[soft-nav] 页面脚本执行失败，将回退整页跳转：page=' + id + ' · ' + srcs[i], err);
        throw err;
      }
      console.warn('[soft-nav] 附加脚本执行失败，已跳过：page=' + id + ' · ' + srcs[i], err);
    }
    /* 🔵 PERF-NAV-2B (10-26): after the main script evals, yield one frame before evaling the extra scripts.
       Why: runPageScript used to be **a single for loop synchronously evaling all scripts** —
       practice.html runs practice.js(170KB) + words.js + wordbank.js, bank.html runs bank.js(300KB),
       evaling large files is synchronously blocking, never giving the browser a frame to paint → what she felt was "frozen after clicking".
       Yielding a frame does not reduce total work, but cuts **one long task into two**:
       the screen can refresh (progress bar keeps moving, semi-transparent state normal), perception goes from "frozen" to "loading".
       ⚠️ Only insert a frame here; script **execution order is completely unchanged** (extra scripts still in original order, still after the main script). */
    if(i === MAIN && i < srcs.length - 1){
      await new Promise(function(r){
        if(typeof requestAnimationFrame === 'function') requestAnimationFrame(function(){ setTimeout(r, 0); });
        else setTimeout(r, 16);
      });
    }
  }

/* 🔴 10/6 00:40 addendum (the real root cause of her 5 consecutive "buttons do not work" reports): **body inline <script> must also re-run**.
     Previously only script[src] was evaled, while soft navigation swaps <main> and head/body inline scripts never execute, so:
       · settings.html left-menu switching (inline) → delegated listener never bound → tap does nothing, no error
       · vip / settings .rv entrance animation (inline) → newly inserted .rv stays at opacity:0, permanently invisible
       · group pages (me/study/plans-hub) self-collect the #bootLoader mask (inline) → nobody removes the mask
     Safety boundary: only take inline scripts **inside body** (head cls/CSP-style logic does not re-run);
     scripts must be idempotent themselves (removeEventListener before rebinding, see settings.html's __hubSetNavHandler). */
  const inlineCodes = pageInlineScripts(doc);
  for(const code of inlineCodes){
    /* Q-6 ②: inline scripts also validate shape first — soft navigation only takes them from the **target page body** (pageInlineScripts already guarantees this),
        here we block once more the extreme case of "content is actually an HTML document/error JSON" caused by SW fallback crossing pages. */
    if(!hubCodeLooksLikeJs(code)){
      hubEvalReject(id, 'body 内联脚本', '内容不像 JS');
      continue;
    }
    try{
      /* 🔴 LISTEN-LEAK-1 (10-29): inline scripts must also be accounted — inline scripts in the page body also bind listeners on
         document/window (practice.html 15 entries, settings.html 14 entries; in measurements the duplicate entries under
         `hub:data-merged` / `wb:switched` / `pointerdown` / `resize` all come from them).
         Wrapping only the js/*.js eval layer is not enough; this separate inline path would leak. */
      navListenersBegin();
      try{ window.eval(code); }
      finally{ navListenersEnd(); }
    }
    catch(err){ console.warn('[soft-nav] 页面内联脚本执行失败，已跳过：page=' + id, err); }
  }
}

  /* 🔴 10/6 01:55 zero the page scroll position (used by soft navigation page changes).
   Handle both possible scroll containers: mobile `main.container` (overflow-y:auto)
   and the whole document (desktop/no-dock pages still scroll on window).
   ⚠️ Do not use "is there a scrollbar" to decide whether to zero — if the container exists, write it; writing 0 is harmless. */
var _hubScrollLockUntil = 0;
function hubResetPageScroll(){
  try{
    const m = document.querySelector('main.container');
    if(m && m.scrollTop) m.scrollTop = 0;
    if(window.scrollY) window.scrollTo(0, 0);
  }catch(_){}
  /* 10/13: keep locking to top for 600ms after soft navigation.
     Zeroing once is not enough — page scripts (runPageScript) run after the zeroing; during that time any focus()/
     scrollIntoView() pushes the container away again (example: coach input focus() scrolls the element into view by default;
     soft-navigating from home into the speaking page pushed scrollTop to 2942, user saw the middle of the page, question card cut in half). */
  _hubScrollLockUntil = Date.now() + 600;
  /* 🔴 10-24 Q-4: used to create only `if(!window.__hubScrollLock)` — and that handle self-clears only after 600ms,
     so **every soft navigation created a new 50ms interval**, old ones not yet expired, new ones stacked on top
     (measured: 5 soft navigations added 5 50ms intervals, up to a dozen coexisting, all fighting for the main thread).
     Fix: regardless of whether the handle exists, **clear the old one** first, then create with the new deadline — only one runs at a time,
     lock duration still determined by _hubScrollLockUntil (600ms semantics unchanged).
     🔴 SCROLL-LOCK-1 (10-29): replace the "fixed 50ms interval polling" with **a finite ladder of checks**.
         Measured: a single correction takes 0ms (read scrollTop once, write 0); what actually wastes is the "wake every 50ms" cadence
         — 12 wakes in 600ms, while page scripts mostly finish within the first 300ms, so the later part mostly wakes for nothing.
         Checkpoints descending [0,60,140,260,420], wakes 12 → 5, **no timers left between checkpoints**, zero main-thread disturbance.
         Semantics unchanged: still locks to top throughout 600ms (stops immediately past _hubScrollLockUntil),
         invalidation condition, correction action, call sites all follow the original implementation. */
  if(window.__hubScrollLock){ clearInterval(window.__hubScrollLock); clearTimeout(window.__hubScrollLock); window.__hubScrollLock = null; }
  const _lockSteps = [0, 60, 140, 260, 420, 580];   // Checkpoints relative to navigation time (ms), covering up to 580 ≈ the original 600ms window
  /* ⚠️ Must **cover close to 600ms**, not just up to 420 — the original interval's last tick was at ~600ms;
     if the new implementation gives up after 420ms, then "at 480ms a page script focus pushes the container away"
     would have been corrected before but not now ⇒ the user sees the page stuck in the middle, which amounts to a behavior change (her red line).
     5 → 6 checkpoints, still half of the original 12 wakes, and no timers left between checkpoints. */
  const _lockTick = (i) => {
    if(Date.now() > _hubScrollLockUntil){ window.__hubScrollLock = null; return; }
    try{
      const m = document.querySelector('main.container');
      if(m && m.scrollTop) m.scrollTop = 0;
      if(window.scrollY) window.scrollTo(0, 0);
    }catch(_){}
    if(i + 1 < _lockSteps.length){
      window.__hubScrollLock = setTimeout(() => _lockTick(i + 1), _lockSteps[i + 1] - _lockSteps[i]);
    }else{
      window.__hubScrollLock = null;   // The last step ends on arrival; no timer left behind
    }
  };
  _lockTick(0);
}

/* 🔴 10/6 01:55 "if the content fits, it must not scroll" — fixes "the whole screen fits but it still scrolls a bit".
   Mobile `main.container` has `padding-bottom:calc(dock height + 10px)` to clear the bottom dock;
   this padding also makes scrollHeight slightly larger than clientHeight, so content that is fully visible can still scroll out a blank strip.
   ⚠️ Only disable scrolling when **everything including the padding fits** — then content is definitely not covered by the dock, safe.
   (If content overflows, keep auto; otherwise users cannot reach the bottom content.) */
function hubFitPageScroll(){
  try{
    const m = document.querySelector('main.container');
    if(!m) return;
    m.style.overflowY = (m.scrollHeight > m.clientHeight + 2) ? 'auto' : 'hidden';
  }catch(_){}
}

/* 🔴 11-23 root-cause fix: soft navigation only replaces <main>.innerHTML, not the <main> element itself, so the previous page's
   id / class remain on the container. Any page styles keyed on <main> id/class (review #reviewMain,
   past-exam .bn-page, mock exam .stage, etc.) all mismatch after soft navigation — the review page's "tapping tabs on mobile changes nothing"
   is exactly this: the high-specificity hide rule #reviewMain .rva-page[hidden] does not match, and is overridden by the global
   .rva-page:has(...) !important show rule, so panels that should hide cannot hide.
   Here we align the target page <main>'s id and class in one go, making the container after soft navigation identical to opening the page directly.
   ⚠️ Only touch id and class: no JS anywhere dynamically changes <main>'s class, so syncing has no side effects. */
function syncMainAttrs(src, cur){
  try{
    if(!src || !cur) return;
    if(src.id){ cur.id = src.id; } else { cur.removeAttribute('id'); }
    cur.className = src.getAttribute('class') || '';
  }catch(_){}
}

/* 🔴 10/6 01:12 Sync the **page-level** attributes on <body> — fix "click Plans/Mine and everything renders as a study page".
   Background: soft navigation only swaps <main> and never touches <body>, so `body[data-hub-group]` stays stuck on
   **the group page from the first hard load** (`<body data-hub-group="study">` is written in the HTML).
   hubgroup.js's hostGroup() gives it top priority → every later group page renders as that one group.
   ⭐ Probe evidence (tests/_probe_dock_group_1006.cjs): hard-open study → go to the home page → click Plans → renders "study".
   ⚠️ **Only touch the data-hub-group family precisely; do not clear all data-* on body** —
      others rely on body data-* at runtime: av-picker's `data-avtab`, words' `body.dataset.init`,
      and wiping them all would erase their intermediate state. For these, only overwrite when the target has a value; never delete. */
function syncBodyPageAttrs(doc){
  try{
    const src = doc && doc.body, cur = document.body;
    if(!src || !cur) return;
    const GROUP = 'data-hub-group';
    const v = src.getAttribute(GROUP);
    if(v) cur.setAttribute(GROUP, v); else cur.removeAttribute(GROUP);
    /* SHELL-UNIFY-1119: soft navigation only swaps main, so page-level color-scheme markers must follow the target body as well.
       Otherwise plans -> vip loses the new style variables, and vip -> plans leaves the warm-paper background behind on the old page. */
    cur.classList.toggle('shell-unify', src.classList.contains('shell-unify'));
    /* The phrase fullscreen state (body.phrase-mode) is added temporarily by the page script; soft navigation doesn't swap body →
       when leaving the words page it must be cleared according to the target page, otherwise this page's padding / max-width rules leak into the next page. */
    cur.classList.toggle('phrase-mode', src.classList.contains('phrase-mode'));
  }catch(_){}
}

/* Collect inline script source (a <script> with no src) from the target page's body for eval during soft navigation. */
function pageInlineScripts(doc){
  if(!doc || !doc.body || !doc.body.querySelectorAll) return [];
  const out = [];
  doc.body.querySelectorAll('script').forEach(s => {
    if(s.hasAttribute('src')) return;                 // External scripts are handled by pageScriptSources
    const t = (s.textContent || '').trim();
    if(t) out.push(t);
  });
  return out;
}

/* P0-A: clean up any global heartbeat left over from the previous page (timer __timerTick / mock exam __mockTick).
   Each page's ready already clears old heartbeats and updateTimer stops itself when the DOM disappears,
   but add a final safety net here so soft-navigating back into a page doesn't stack "multiple timers running at once / jumping numbers".
   Clearing __mockTick on leave lets "time remaining" freeze at the moment of departure when resuming a mock exam, instead of continuing to tick. */
function hubClearOrphanPageTimers(){
  if(window.__timerTick){ clearInterval(window.__timerTick); window.__timerTick = null; }
  if(window.__mockTick){ clearInterval(window.__mockTick); window.__mockTick = null; }
}

/* ===== Idle prewarming (9/9 performance pass) =====
   The old prefetchNeighbors only prefetched "one neighbor on each side", while the tabs are flat and she jumps to any page at will → the prefetch hit rate was tiny,
   effectively fetching 100~300KB of scripts fresh on every switch. Now switch to full prewarming: page HTML + all that page's script source go into the in-memory cache.
   - Order: current page's neighbors → favorites → the rest, queued one at a time via requestIdleCallback so it doesn't compete with current-page rendering for the main thread;
   - Idempotent: already cached pages are skipped; calling it again after a switch is almost free;
   - Automatically disabled under data saver / 2G (her rural network, to avoid background data burn). */
function navPrefetchAllowed(){
  try{
    const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if(!c) return true;
    if(c.saveData) return false;
    return !(c.effectiveType && /^(slow-)?2g$/.test(c.effectiveType));
  }catch(e){ return true; }
}
/* ═══ W0 PREFETCH-HTML-ONLY-1 (11-04 night shift, she reported the words page freezing) ═══
   Confirmed (B1 real device + A1 independent reproduction, both datasets same order of magnitude):
     · Prewarming starts 8 seconds after entry; by 45 seconds it has accumulated 85 requests / 4018KB (B1: 72 requests / 3166KB);
     · With prewarming off, the control stays constant at 45 seconds: 17 requests / 1003KB (just the first-screen cost).
   In other words, prewarming hogs the whole site's scripts during "the window when she is most likely to click a module", so whichever she clicks is stuck in a queue.
   B1 seven-module comparison: click immediately on entry vs wait for prewarming to finish — speaking 5.7x, words 4.5x, plans 2.9x.
   
   Change (the lead decided, all three parties agreed): **prewarm HTML only, not scripts**.
     · HTML is just 13~22KB/page, ~300KB across 17 pages; fetched page by page in a pipeline, the bandwidth contention is negligible;
     · Scripts are excluded from prewarming — during soft navigation runPageScript's navGetCode already fetches on demand using the ?v= string from the HTML,
       and a pre-fetched copy would have to stay in sync with that version string to avoid version drift; the benefit is far smaller than the risk;
     · Soft navigation still benefits: a _navDocCache HTML hit saves one document round trip + parse.
   Unchanged: the prewarming call site, throttle/pause/yield logic, _navDocCache structure, and runPageScript's script-fetch path.
   Worst case: fall back to the "no prewarming" state with zero functional impact (HTML is still fetched normally on demand). */
function prefetchPage(id){
  const p = PAGES.find(pp => pp.id === id);
  if(!p || p.id === 'admin' || _navDocCache.has(p.file)) return Promise.resolve();   // Self-contained panels are not prewarmed
  return navGetDoc(p.file).catch(() => {});   // Only put HTML into _navDocCache; leave scripts to be fetched on demand by soft navigation
}
let _prefetchRunning = false;
/* ═══ WARMUP-THROTTLE-1 (10-29, she reported "clicking any major module just hangs") ═══
   Measured: in the first 3 seconds after entry there are 80 html/js requests, of which **64 are prewarming** grabbing the other 17 pages
   (78 requests / 1449KB all crammed into the first 15 seconds). Every module she clicks in those first few seconds is competing with this batch for bandwidth
   → click time 2165ms; after prewarming finishes (10 seconds later) the same click takes only 175ms, a 12~20x gap.
   The prewarming mechanism itself is valuable (111ms page switches in long sessions), so keep it, only **move it after first paint and squeeze it into a slow pipeline**:
     ① Delay: start only 8 seconds after entry, leaving first paint and her first clicks unaffected
     ② Throttle: prefetch one page per idle period, at least 1.5 seconds between pages (previously one idle stretch fetched everything back-to-back)
     ③ Yield: pause for 3 seconds as soon as she clicks navigation (the old implementation only suspended while navigation was in progress and resumed hammer-fetching the moment it ended)
   ⚠️ Don't change the prewarming scope (still neighbors + favorites + all visible pages), don't change the cache mechanism, don't change the call site. */
const PREFETCH_DELAY_MS = 15000;      // ① Startup delay when there is no SW (15 seconds after first paint)
const PREFETCH_SW_TIMEOUT_MS = 30000; // ① Fallback ceiling while waiting for SW ready: start anyway when the deadline hits
const PREFETCH_AFTER_SW_MS = 3000;    // ① Wait another 3 seconds after SW is ready to avoid the tail end of install
const PREFETCH_GAP_MS = 3000;         // ② At least 3 seconds between pages (W0: HTML only; slowing down also reduces total traffic)
const PREFETCH_PAUSE_MS = 3000;       // ③ When she clicks navigation, pause prewarming for 3 seconds
let _prefetchStartAt = 0;             // Start time for this run
let _prefetchArmed = false;           // Whether startup has already been scheduled once (W0: avoid rescheduling on every soft navigation)
let _lastPrefetchAt = 0;
function prefetchAll(curId){
  if(_softNavBusy) return;   // 10/8 navigation priority: don't schedule new prewarming requests at the moment of a page switch
  if(!navPrefetchAllowed()) return;
  if(_prefetchRunning) return;
  _prefetchRunning = true;
  const idle = window.requestIdleCallback || (cb => setTimeout(cb, 800));
  /* ③ She just clicked navigation → record the timestamp; every step of the pipeline checks it and only continues fetching once 3 seconds have passed */
  _lastNavAt = _lastNavAt || 0;
  const paused = () => (Date.now() - _lastNavAt) < PREFETCH_PAUSE_MS;
  const order = [];
  /* 11-07 PREFETCH-HIDDEN-1: never prefetch hidden entries; filter in one place at push so it covers all three sources.
     The old implementation only checked isNavHidden on the "full PAGES traversal" path and missed the "left/right neighbors" and "favorites" paths —
     bank's right neighbor in PAGES happens to be wrongbook.html, deleted on 10-23 (a hidden compatibility entry),
     so every entry-time neighbor prefetch would fetch('wrongbook.html') and take a 404 (CDP-confirmed call chain:
     navGetDoc ← prefetchPage ← prefetchAll.step). Though the timer hidden-page file still exists,
     the neighbor/favorites paths would likewise waste an HTML+JS download, contradicting the 10-23 "hidden pages are no longer prefetched" comment.
     ⚠️ timer.html's **stop-and-settle** navigation goes through location.href (common.js:336) and does not rely on prefetching; it still works as usual. */
  const push = id => {
    if(!id || order.indexOf(id) !== -1) return;
    const pg = PAGES.find(p => p.id === id);
    if(!pg) return;
    if(pg.id === 'admin') return;                 // Self-contained panels are not prewarmed and don't occupy _navDocCache
    const hidden = (typeof isNavHidden === 'function') ? isNavHidden(pg) : !!pg.hidden;
    if(hidden) return;
    order.push(id);
  };
  if(curId){                                   // Take care of the current page's left/right neighbors first (most likely to be clicked next)
    const idx = PAGES.findIndex(p => p.id === curId);
    if(idx > -1){ push(PAGES[idx - 1] && PAGES[idx - 1].id); push(PAGES[idx + 1] && PAGES[idx + 1].id); }
  }
  try{ (typeof favPageIds === 'function' ? favPageIds() : []).forEach(push); }catch(e){}
  PAGES.forEach(p => push(p.id));
  /* 10-22: teacher-side pages are admin-only — regular users don't need to download an extra HTML+JS for them (~40KB).
     Decide using the synchronous cache (hubIsAdmin); don't prefetch while the role hasn't been fetched yet; a real admin loads the page normally on first entry,
     and the next round of prefetchAll will pick it up afterward. */
  if(typeof hubIsAdmin === 'function' && !hubIsAdmin()){
    const iT = order.indexOf('teacher');
    if(iT >= 0) order.splice(iT, 1);
  }
  let i = 0;
  const step = () => {
    if(_softNavBusy){ idle(step); return; }   // 10/8 navigation priority: suspend the prewarming chain during page switches (no progress lost, i doesn't advance)
    if(paused()){ setTimeout(step, PREFETCH_PAUSE_MS); return; }   // ③ She just clicked → wait a full 3 seconds
    if(i >= order.length){ _prefetchRunning = false; return; }
    /* ② Less than 1.5 seconds since the previous page → wait and try again (one page prefetched per idle period) */
    const wait = _lastPrefetchAt ? (PREFETCH_GAP_MS - (Date.now() - _lastPrefetchAt)) : 0;
    if(wait > 0){ setTimeout(step, wait); return; }
    const id = order[i++];
    const p = PAGES.find(pp => pp.id === id);
    if(!p || _navDocCache.has(p.file)){ idle(step); return; }   // Already cached → skip
    _lastPrefetchAt = Date.now();
    prefetchPage(id).then(() => idle(step)).catch(() => idle(step));
  };
  /* ① Start timing: **wait until the Service Worker is ready** before running (W0, the lead decided on 11-04).
   Evidence (B1 measurements): on first visit SW install itself pulls 3.46MB / 127 requests and is still installing at 60 seconds;
   if prewarming starts in parallel at second 8, it's "install + prewarming + her clicks" all fighting for the same bandwidth,
   and her module clicks wait 2.5~4 seconds (four of seven modules slowed 3~6x). After serialization, a first visit has only the install stream.
   Fallback: if SW is unavailable (private mode / old browser) or still not ready after 30 seconds → revert to the original timed startup, so prewarming never gets stuck forever. */
  if(_prefetchArmed) return;                 // Already scheduled (including currently waiting for SW ready) → don't schedule again
  _prefetchArmed = true;
  _prefetchStartAt = Date.now();
  let armed = false;
  const arm = ms => { if(armed) return; armed = true; setTimeout(() => idle(step), ms); };
  try{
    if('serviceWorker' in navigator && navigator.serviceWorker && navigator.serviceWorker.ready){
      navigator.serviceWorker.ready
        .then(() => arm(PREFETCH_AFTER_SW_MS))
        .catch(() => arm(PREFETCH_DELAY_MS));
      setTimeout(() => arm(PREFETCH_SW_TIMEOUT_MS), PREFETCH_SW_TIMEOUT_MS);   // Fallback timeout
      return;
    }
  }catch(e){}
  arm(PREFETCH_DELAY_MS);
}

/* ⭐ Constants used by onboarding must be declared before the "onboarding function section at the end of this file": common.js is a defer script,
   and ready(fn) executes synchronously when readyState is already interactive — if the constants are declared at the end of the file,
   they are still in the TDZ at that synchronous moment, so accessing them throws ReferenceError (and initOnboarding's try swallows it,
   showing up as "onboarding never pops up"). Likewise: any const/let used synchronously in the startup flow must be written before the startup block. */
/* ===== design/80 PWA install guidance (hardened version) =====
   Prerequisites verified: manifest (start_url / display:standalone / 3 icons including maskable), SW registration, and icons are **all already in place**,
   and she has installed the PWA on her desktop once. So this is not "build install capability from scratch"; it only fills the gap of "wants to install but doesn't know how".
   ⭐ Three principles: ① put it only on the settings page (new floaters/interactions are cut by default); ② hide it completely once installed (no buttons that do nothing when clicked);
   ③ the beforeinstallprompt event object can be used only once → clear it immediately after use; a second prompt() will reject.
   ⚠️ _deferredPrompt must be declared before the startup block: in a defer script ready(fn) can execute synchronously (the TDZ rule). */
let _deferredPrompt = null;
window.addEventListener('beforeinstallprompt', e => {
  try{ e.preventDefault(); }catch(_){}          // Suppress the browser mini-infobar; let the settings page provide its own entry point
  _deferredPrompt = e;
  try{ document.dispatchEvent(new CustomEvent('hub:pwa-available')); }catch(_){}
});
window.addEventListener('appinstalled', () => {
  _deferredPrompt = null;                        // Already installed: invalidate the event; let the settings page hide the card
  try{ document.dispatchEvent(new CustomEvent('hub:pwa-installed')); }catch(_){}
});
function hubPwaState(){
  try{
    const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
      || window.navigator.standalone === true;
    if(standalone) return 'installed';           // Already installed: hide the whole block; never leave a dead button
    if(_deferredPrompt) return 'promptable';
    const ua = navigator.userAgent || '';
    const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
    if(iOS) return 'ios-manual';                 // iOS never has this event; text guidance only
    return 'unsupported';
  }catch(e){ return 'unsupported'; }
}
async function hubPwaInstall(){
  const p = _deferredPrompt;
  if(!p) return 'none';
  _deferredPrompt = null;                        // ⭐ The event object can only be used once; invalidate the reference before calling prompt
  try{
    p.prompt();
    const r = await p.userChoice;
    return (r && r.outcome) || 'dismissed';
  }catch(e){ return 'error'; }
}
