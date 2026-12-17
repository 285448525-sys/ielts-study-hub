/* === js/sp-late.js · Speaking page Section B: on-demand loading framework + mock-exam busy state ===
 *
 * 🔴 Why it is called sp-late and not sp-mock: the site already has a real mock-exam script js/mock.js (23KB,
 *    one of the four scripts loaded on demand). Naming it sp-mock would let the regex in tests/_probe_latespk_1017.cjs
 *    /(materials|mock(-report|-history)?)\.js/ misjudge it as an "on-demand-loaded script",
 *    while it is actually declared with first-screen defer → the probe's "none of the four scripts is declared at first screen" false red.
 *    This file's job is the "on-demand loading framework" = late; after the rename the ambiguity disappears.
 *
 * 10-24 T-009 S-6a: moved verbatim from js/speaking.js; the function bodies were not changed by a single character.
 * This file is taken from 2 segments / 77 lines of speaking.js.
 *
 * Content inventory:
 *   var _spkLate                                     ledger of the loaded scripts
 *   lateReady / lateLoad                            the two on-demand loading entry points
 *   spMockTip / spMockTipClear                       the mock-exam loading-state hint bar
 *   spMockTabBusy                                    the mock-exam button spinner (where the fix for the "jumps twice" she reported on 10/20 lives)
 *
 * 🔴 Red line 1: only the file address is swapped; the function bodies are unchanged by a single character (the sole T-009 requirement).
 * 🔴 Red line 2: all top-level declarations must use var / function —— soft navigation re-runs each file via window.eval,
 *   const only lives in the lexical scope of that one eval, and becomes undefined in a neighboring file.
 *   (const/let inside function bodies are unaffected; this file keeps them as-is.)
 * 🔴 Red line 3: no BOM.
 *
 * Dependencies: lateLoad is called by the entry's ready() idle prewarm and the mock-exam jump; spMockTip* is called by the entry's mock-exam branch.
 * All are global functions, called only after defer has fully loaded; order does not matter.
 *
 * Load position: in speaking.html, placed after sp-stats.js and before sp-timer.js.
 */
/* ===== 10/17 performance batch (second round · transport layer): load view scripts on demand =====
   Background: materials.js(47KB) + mock-report.js(4KB) + mock-history.js(4KB) + mock.js(23KB)
   78KB total (compressed) used to be downloaded along with the first screen, but the "materials" they serve is not the default tab (default = question bank),
   and the "mock exam" tab is currently still hidden (the feature is not yet enabled). Basis = the live measurement of tests/_probe_ablate_1017.cjs:
   blocking them individually, the first screen still renders normally with zero pageerror. The version string is on each view container's data-late-src attribute.
   ⚠️ The attribute is placed inside <main>, not at the end of body —— soft navigation only swaps <main>; configuration written at the end would be lost when soft navigation comes in.
   ⚠️ Order contract: the order in data-late-src is the original <script> declaration order (mock-report → mock-history → mock). */
var _spkLate = {};
/* The criterion for a script being "already present" = the global artifact it exposes (cannot use _spkLate itself; see the lateLoad comment for the reason) */
function lateReady(hostId){
  if(hostId === 'matView') return typeof window.matGen !== 'undefined';
  if(hostId === 'mockView') return typeof window.__mockEnter === 'function';
  return false;
}
function lateLoad(hostId){
  /* ⚠️ 10/17 regression fix: soft navigation re-evals this file, and the module-level _spkLate resets to zero —— if we only looked at it, after soft navigation
     looped back to this page and "materials / mock exam" was clicked once more, the already-loaded scripts would be **appended a second time**, and materials.js / mock.js
     have top-level const, so re-execution throws "Identifier '...' has already been declared" (measured: bank soft navigation into this page → back to the question bank → back again,
     the page errors —— caught by S6b of _probe_spkmock_1011).
     So: ① first check whether the global artifacts are present; ② the promise cache is also hung on window, reusing the same loading process across evals. */
  if(lateReady(hostId)) return Promise.resolve();
  window.__spkLate = window.__spkLate || {};
  if(window.__spkLate[hostId]) return window.__spkLate[hostId];
  var host = document.getElementById(hostId);
  var raw = host && host.getAttribute('data-late-src');
  if(!raw) return Promise.resolve();
  _spkLate[hostId] = raw.split(',').map(function(s){ return s.trim(); }).filter(Boolean).reduce(function(chain, u){
    return chain.then(function(){
      return new Promise(function(res, rej){
        var s = document.createElement('script');
        s.setAttribute('data-late', '1');   /* Marker: appended on demand at runtime (the probe uses it to distinguish "first-screen declaration" from "deferred loading") */
        s.src = u;
        s.onload = res;
        s.onerror = function(){ rej(new Error('load failed ' + u)); };
        document.head.appendChild(s);
      });
    });
  }, Promise.resolve()).catch(function(e){
    delete _spkLate[hostId];                 // Don't cache failures: switching back next time can still retry
    if(window.__spkLate) delete window.__spkLate[hostId];
    if(window.console && console.error) console.error('[speaking] 视图脚本加载失败：', e);
  });
  window.__spkLate[hostId] = _spkLate[hostId];
  return _spkLate[hostId];
}
/* 10/17 fix: loading / error-state placeholder for the mock exam view.
   ⚠️ Only "insert one card" — never write mv.innerHTML the way the materials section does: #mockView contains the two static containers #mockStage / #mockReport,
      and any innerHTML write wipes them out along with all events bound by mock.js (the stage will never come up). */
function spMockTip(html){
  const mv = $('#mockView');
  if(!mv) return null;
  let tip = document.getElementById('mockLoadTip');
  if(!tip){
    tip = document.createElement('div');
    tip.id = 'mockLoadTip';
    tip.className = 'card';
    mv.insertBefore(tip, mv.firstChild);   // Insert at the very front: once the stage/report shows, it sits on top without affecting layout
  }
  tip.innerHTML = html;
  return tip;
}
function spMockTipClear(){ const t = document.getElementById('mockLoadTip'); if(t) t.remove(); }

/* 10/20: mock exam loading state (only appears on the cold path).
   Why not put a "Loading" screen in the view: she reported "clicking jumps to a loading screen, hangs for a bit, then jumps again" — that's **two jumps**.
   Changed here to a spinner on the button with content staying put; once ready it switches into the exam in one go — only one jump.
   ⚠️ Must attach to #spMockJumpBtn: the real mock exam entry is the button in the question-bank filter row;
      the top data-type="MOCK" pill-tab is a hidden carrier node (entry was moved out on 10/15) —
      attaching to that hidden node is as good as not attaching at all; the user won't see a single pixel of it. */
function spMockTabBusy(on){
  const targets = [document.getElementById('spMockJumpBtn'), document.querySelector('#tabs [data-type="MOCK"]')];
  targets.forEach(function(el){
    if(!el) return;
    el.classList.toggle('is-loading', !!on);
    if(on) el.setAttribute('aria-busy', 'true');
    else el.removeAttribute('aria-busy');
  });
}
