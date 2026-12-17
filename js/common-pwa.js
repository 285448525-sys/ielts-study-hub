/* ==SPLIT-BANNER== This file is block 7 of the shared shell js/common.js (split by feature on 2026-10-19, code byte-for-byte unchanged).*/
/* ==SPLIT-BANNER== PWA install / new-user onboarding / plan navigation utilities */
/* ==SPLIT-BANNER== ⚠️ After changing any common-*.js, the ?v= of this group of <script> tags across 20 pages must all be bumped together; tool scripts/bump-assets.cjs */

const ONB_KEY = 'hub_onboarding_v2';        // 9/30 onboarding; on the evening of 10/1 compressed from 5 steps to 3 (removed the standalone welcome intro and completion summary panes, merged into exam/words)
const ONB_OLD_KEY = 'hub_onboarding_v1';    // Old onboarding state key: when found, migrate it to "completed", zero disruption for existing users
const ONB_TOTAL = 3;                        // Onboarding steps: exam date / daily time investment / word bank (original step1 welcome copy merged into the step1 intro, original step5 done summary merged into the bottom of step3)
let _onbLastDir = 1;                        // Step swipe direction (1 forward, -1 backward)
const ONB_GOTO_BANK = 'hub_onb_goto_bank';   // One-time signal for the "go import word bank" jump to practice.html (sessionStorage)
/* 10/5 roadmap ②-2a: cross-page signal for "draw P1 directly on landing".
   ⚠️ Defined in common.js rather than index.js, which writes it — it's a **contract** between index.js (writer) and speaking.js (reader);
   both pages import common.js so there's a single source of truth. Pitfall already hit: it was first written in index.js, speaking.js couldn't read that const,
   so "the signal was read but the check failed" → clicking "practice speaking" did nothing and threw no error (one of the hardest kinds of silent failure). */
const QUICK_DRILL_KEY = 'hub_coach_quick';
const QUICK_DRILL_VAL = 'p1';
/* "Existing user" detection must look only at personal content fields, never at the official content shipped with data.js:
   speaking (official question bank) and writing (writing templates) are always non-empty, including them would classify every new user as an existing user. */
const ONB_USER_FIELDS = ['words','sessions','plans','speakingStories','errorbook','corpus','scores',
  'mockRecords','writingScores','dictationSources','dictationLogs','checkins','longSent','energy'];
let _onbShownThisLoad = false;

ready(() => {
  /* 🔴 W-6: the error fallback must be attached **first** — it has to catch errors thrown by the long initialization chain that follows.
     If attached last, an error in the earliest injectNav / initSoftNav would go unrecorded (exactly the "clicked but nothing happened" scene). */
  try{ initGlobalErrorGuard(); }catch(e){}
  hubLoad();
  if(typeof restoreCredsIfMissing === 'function') restoreCredsIfMissing();  // Early restore: make sure login state/Key/account are in place before cloud sync starts
  injectLoadingOverlay();                              // Inject the site-wide navigation loading overlay (hidden by default, shown when clicking internal links)
  initBootLoader();                                    // Collapse the inline overlay on the first screen (covers the lag on Ctrl+F5 / full-page navigation)
  initFloatTimer();                                   // Inject the site-wide floating timer badge (persists across pages, shown while running)
  injectNav(); applyTheme(); if(typeof applyStep5Prefs === 'function') applyStep5Prefs(); if(typeof applyScheme === 'function') applyScheme(); restoreSideScroll(); initSoftNav();   // 10-23 T-002 step 5: three font sizes + reduced motion, attached at every page startup; 10-26 KIMI-THEME-1: three appearance schemes take effect across pages (reads hub_theme_scheme)
  /* Three-tier permissions (10-22): render entries from cache first, then asynchronously verify one's own role; injectNav rebuilds itself if the role changed.
     Return early when there's no token (no request while logged out). Failures are silent and never affect the first screen. */
  if(typeof hubRefreshRole === 'function') hubRefreshRole();
  /* After granting/revoking a role, already-open tabs need to keep up too: one ready check + forced refresh on returning to the foreground/network recovery +
     throttled 30-second recheck for visible tabs. Only requests read-only /api/roles?action=me, zero KV writes, no requests from background tabs. */
  try{
    if(!window.__HUB_ROLE_WATCH){
      window.__HUB_ROLE_WATCH = true;
      let _roleRecheckAt = Date.now();   // ready() just checked once, don't let the first focus immediately issue a duplicate request
      const recheck = function(force){
        if(document.hidden) return;
        if(!force && Date.now() - _roleRecheckAt < 30000) return;
        _roleRecheckAt = Date.now();
        if(typeof hubRefreshRole === 'function') hubRefreshRole(force);
      };
      window.addEventListener('focus', function(){ recheck(false); });
      window.addEventListener('online', function(){ recheck(true); });
      document.addEventListener('visibilitychange', function(){ if(!document.hidden) recheck(false); });
      window.setInterval(function(){ recheck(true); }, 30000);
    }
  }catch(e){}
  initOnboarding();                          // First-run onboarding (only pops up in a brand-new browser, silently backfills for existing users with zero disruption)
  injectGlobalDock();                        // Site-wide glass bottom dock (9/16 Zhizhi: dropped the + FAB — only the plan page has a data-fab-add hook site-wide; after soft-nav leftovers, all other pages had dead buttons)
  initListSearch();                          // Instant filtering on list pages via .ui-search (data-search-input + data-search-target)
  initSearchClear();                         // S-1 unified search box clear button (bound in one place, effective site-wide)
  registerSW();
  initOfflineBar();                          // design/79 offline status light + third self-healing gate (offline: no judgment, no counting, no self-healing)
  // ⚡ When idle, pre-warm the other pages' HTML + scripts into the in-memory cache, so clicking any tab afterwards opens instantly with zero network
  (function(){
    const f = normalizePageFile(location.pathname.split('/').pop() || 'home.html');
    const cur = (PAGES.find(p => p.file === f) || { id:null }).id;
    setTimeout(() => prefetchAll(cur), 1200);
  })();
  /* ── DATA-1 (10-26): the speaking bank's 89 items (brotli ~21KB) must not sit on the first-screen critical path ──────────
     It has been moved to js/data-static.js: speaking.html imports it directly with <script defer> (ready by then),
     other pages only pull it here — the page is already usable and the first screen isn't blocked; only once loaded do we allow speaking version migration / cloud merge / upload
     (while not ready, speaking is neither uploaded nor merged, see HUB_FACTORY.fieldReady).
     ⚠️ Pull only when idle, and stagger it with prefetchAll (the pre-warm chain yields when busy, don't fight for bandwidth). */
  (function loadStaticLater(){
    const go = () => { try{ if(typeof HUB_FACTORY !== 'undefined' && HUB_FACTORY.ensureStatic) HUB_FACTORY.ensureStatic(); }catch(e){} };
    if(window.requestIdleCallback) requestIdleCallback(go, { timeout: 3000 });
    else setTimeout(go, 1500);
  })();
  // Refresh the sidebar's "studied today" after a timer save (the sidebar is visible on every page and needs immediate updating).
  // ⚠️ Critical fix (nav highlight flicker bug): calling injectNav() here used to rebuild the entire sidebar nav.innerHTML,
  //    and page ready→hubSave→hub:session-saved triggers that rebuild after soft navigation finishes; at the moment of rebuild the highlight is recomputed from the "lagging/stale
  //    _hubCurrentFile" → producing a visible flicker of "correct→blank→jump back to previous module→jump back to correct".
  //    Changed to: only refresh the timer badge (renderSideTimer, a pure text update with no DOM rebuild), never rebuild the sidebar;
  //    the highlight is handled exclusively by updateActiveNav (only toggles the .active class, no rebuild, no flicker).
  document.addEventListener('hub:session-saved', () => { renderSideTimer(); });
  // Option 1: refresh the global badge when the timer starts/stops/pauses (no need to rebuild the entire sidebar)
  document.addEventListener('hub:timer-state', renderSideTimer);
  // Generic inner tab switching: .tab-btn → .tab-panel (matched by data-tab to #tab-<name>)
  // Fixes dead inner tabs on review.html (previously no handler → three panels stacked + clicks ineffective); scores.html already has a similar handler in scores.js, stacking causes no conflict
  // v2: supports tab buttons and panels not being in the same parent container (on the review page the title+tabs are at the top right, panels are inside a section below)
  document.addEventListener('click', function(e){
    var b = e.target.closest('.tab-btn');
    if(!b) return;
    var tabs = b.closest('.tabs');
    if(!tabs) return;
    // Clear active from all tab-btn within these tabs
    tabs.querySelectorAll('.tab-btn').forEach(function(x){ x.classList.remove('active'); });
    b.classList.add('active');
    // Find the panel: first look inside the .tabs parent container, if not found look globally by id
    var panelId = 'tab-' + b.dataset.tab;
    var scope = tabs.parentElement || document.body;
    var panel = scope.querySelector('#' + panelId);
    if(!panel) panel = document.getElementById(panelId);
    if(!panel) return;
    // Clear active from other tab-panel elements within the panel's parent container
    var panelScope = panel.parentElement;
    if(panelScope) panelScope.querySelectorAll('.tab-panel').forEach(function(p){ p.classList.remove('active'); });
    panel.classList.add('active');
  });
});

/* ===== W-6 (10-24) global error fallback =====
   Current state (confirmed by testing): the whole site has **not a single** window.onerror / unhandledrejection handler attached. After a page script crashes,
   she only sees a blank screen or unresponsive buttons, with the error going only to the console — this is the class of issue she has reported several times as "clicking does nothing".
   This function does only two things:
     ① **Log**: to the console (with [hub-error] prefix + page + timestamp) + an in-memory ring buffer of the latest 20 entries
        (query window.__hubErrors live when troubleshooting; no reporting, no network)
     ② **One lightweight notification that does not interrupt the operation**: at most one at a time, at most 2 per session, auto-dismiss after 6 seconds
   🔴 Three hard red lines (from the build spec + the lesson of HOTFIX-1023):
     · **Never alert** (interrupts the operation, blocks the main thread)
     · **Never auto-reload / no self-healing** (automatic refresh was just dialed back on 10-23; adding it back would repeat the mistake)
     · **Send nothing to the server** (no new network requests, no touching the KV quota)
   🔴 Silent zones (log only, no notification popup):
     · During mock exams / full-screen vocabulary review / while the onboarding overlay is up (don't break the flow)
     · Known noise: errors injected by browser extensions, ResizeObserver loop, "Script error." from cross-origin scripts,
       actively cancelled/timed-out requests (AbortError / isTimeout / AI_TIMEOUT / SYNC_TIMEOUT / AUTH_TIMEOUT)
     · Resource load failures (error events on <img>/<audio>/<script> have no error object, high false-positive rate; she changes assets often)
   Idempotent: window.__hubErrBound one-time guard, repeated execution on soft navigation does not stack listeners. */
const HUB_ERR_MAX_HINT = 2;        // At most 2 notifications per session (any more would be spamming)
const HUB_ERR_HINT_MS = 6000;      // Auto-dismiss after 6 seconds
let _hubErrHints = 0;
let _hubErrLastAt = 0;
let _hubErrRing = [];

function hubErrNoise(reason, filename){
  try{
    const f = String(filename || '');
    if(/^(chrome|moz|safari-web)-extension:\/\//.test(f)) return 'extension';
    if(f.indexOf('extension') > -1) return 'extension';
    const msg = String((reason && reason.message) || reason || '');
    if(/ResizeObserver loop/i.test(msg)) return 'resize-observer';
    if(/Script error\.?$/i.test(msg)) return 'cross-origin-script';    // Cross-origin scripts give no details, cannot locate the problem
    if(reason && (reason.isTimeout || reason.name === 'AbortError' || reason.code === 20 ||
       reason.code === 'AI_TIMEOUT' || reason.code === 'SYNC_TIMEOUT' || reason.code === 'AUTH_TIMEOUT')) return 'aborted';
    return '';
  }catch(e){ return ''; }
}
function hubErrBusy(){
  /* Same "keep quiet" policy as the "new version found" bar: don't disturb during answering questions / mock exams / onboarding */
  try{
    if(typeof hubExamLocked === 'function' && hubExamLocked()) return true;
    if(document.body && document.body.classList.contains('hub-exam-locked')) return true;
    if(document.body && document.body.classList.contains('word-fullscreen')) return true;
    if(document.querySelector('#onbOverlay:not([hidden])')) return true;
  }catch(e){}
  return false;
}
function hubErrRecord(kind, reason, extra){
  const rec = {
    t: Date.now(),
    iso: new Date().toISOString(),
    kind: kind,
    page: (typeof _hubCurrentFile !== 'undefined' && _hubCurrentFile) ||
          (function(){ try{ return location.pathname; }catch(e){ return ''; } })(),
    msg: String((reason && reason.message) || reason || '').slice(0, 300),
    stack: String((reason && reason.stack) || '').slice(0, 800),
    extra: extra || '',
  };
  _hubErrRing.push(rec);
  if(_hubErrRing.length > 20) _hubErrRing.shift();
  try{ window.__hubErrors = _hubErrRing; }catch(e){}
  try{ console.error('[hub-error] ' + kind + ' · page=' + rec.page + ' · ' + rec.msg); }catch(e){}
  return rec;
}
function hubErrHint(){
  /* Lightweight notification: reuse the site's existing .toast (the bottom bar she recognizes), no new control, no popup */
  try{
    if(_hubErrHints >= HUB_ERR_MAX_HINT) return;
    if(Date.now() - _hubErrLastAt < 1500) return;          // Don't pop repeatedly when errors fire in a row
    _hubErrHints++; _hubErrLastAt = Date.now();
    if(typeof toast === 'function'){
      toast('刚才有一步没走通，可以重试一下；重复出现的话告诉我');
    }
    setTimeout(function(){ try{ const t = document.getElementById('toast'); if(t) t.hidden = true; }catch(e){} }, HUB_ERR_HINT_MS);
  }catch(e){}
}
function initGlobalErrorGuard(){
  if(window.__hubErrBound) return;          // One-time guard: soft navigation / repeated calls do not stack
  window.__hubErrBound = true;

  /* ① Synchronous errors: window error event (only capture=true catches resource load failures).
     ⚠️ On a resource failure there is only target, no error — use this to distinguish, resource-type logs only, no notification. */
  window.addEventListener('error', function(ev){
    try{
      const isResErr = !ev.error && (ev.target && ev.target !== window && ev.target.tagName);
      if(isResErr){
        hubErrRecord('resource', '资源加载失败: ' + ((ev.target && (ev.target.src || ev.target.href)) || ''));
        return;                                        // No notification
      }
      const noise = hubErrNoise(ev.error, ev.filename);
      const rec = hubErrRecord('error', ev.error || ev.message, 'file=' + (ev.filename || '') + ':' + (ev.lineno || ''));
      if(noise){ rec.noise = noise; return; }          // Known noise: log only, no notification
      if(hubErrBusy()) return;                          // Don't disturb while answering questions
      hubErrHint();
    }catch(e){}
  }, true);

  /* ② Unhandled Promise rejections. Note: timeouts of the withTimeout (AI 25s) / fetchWithTimeout kind
     are already caught by the caller and won't reach here; what reaches here is "an async throw that truly nobody caught". */
  window.addEventListener('unhandledrejection', function(ev){
    try{
      const reason = ev.reason;
      const noise = hubErrNoise(reason, '');
      const rec = hubErrRecord('unhandledrejection', reason);
      if(noise){ rec.noise = noise; return; }
      if(hubErrBusy()) return;
      hubErrHint();
    }catch(e){}
  });
}

/* 2026-09-20 re-enabled the Service Worker (sw.js has been rewritten: precache the core shell + tiered caching).
   Evolution: 8/30 "full network passthrough" to fix rural weak-network fallback to stale cache; 9/4 disabled and actively unregistered due to pure thread overhead;
   current sw.js = HTML network-first (keep fresh) + static SWR (cache key strips ?v=) + core shell precache,
   opens on weak/offline networks, and version consistency is backstopped by page-side navDeployProbe / navSelfHealReload self-healing (do not delete). */
function registerSW(){
  try{
    if('serviceWorker' in navigator){
      // Register at the root scope; fail silently (in private mode / extreme environments it still works online, no functionality affected)
      navigator.serviceWorker.register('sw.js').then(() => {
        // design/78: take over the {type:'SW_UPDATED'} message sw.js posts on activate (previously zero consumers across the whole site).
        // ⚠️ Must be attached after register to be safe: before register, navigator.serviceWorker may still be undefined.
        try{
          navigator.serviceWorker.addEventListener('message', e => {
            if(e.data && e.data.type === 'SW_UPDATED') maybeShowSwUpdatePrompt(e.data.version);
          });
        }catch(_){}
      }).catch(function(){});
    }
  }catch(e){}
}

/* ===== design/78 SW update prompt (SW_UPDATED handled on the frontend) =====
   Current state: after SW installs a new version it silently takes over via skipWaiting + clients.claim, while already-open pages still hold old HTML/JS,
   so one can only wait for Ctrl+F5 or hit a self-heal reload — her own experience was "changed something but don't know if it took effect".
   Now: on receiving SW_UPDATED → a top bar "new version found · refresh / later".
   ⭐ Three hard constraints (same origin as the de-nuclearization in design/75):
   ① **Never auto-reload**: reload only when she clicks "refresh" (an automatic refresh could eat unsaved answers);
   ② **Fully decoupled from self-healing**: no self-heal counters written, no calls to navSelfHealReload / navDeployProbe, no changes to those two gates;
   ③ No prompt offline (impossible to fetch a new version offline) + no prompt while answering questions / while the onboarding overlay is up (don't break the flow) —
      in these two cases just return, **do not write sessionStorage**, so the next message can still be evaluated.
   A sessionStorage guard (hub_sw_prompted) keeps the same version from prompting repeatedly within one session;
   the node is attached directly to body with a singleton id (soft navigation only swaps <main>, so the bar persists across pages until she dismisses it — this is exactly "a to-do is not a toast"). */
const SWU_BAR_ID = 'swUpdateBar';
const SWU_SEEN_KEY = 'hub_sw_prompted';     // sessionStorage: versions already handled in this session (no more prompts)
const SWU_KNOWN_KEY = 'hub_sw_known';       // localStorage: versions known to have been installed on this machine (distinguishes "fresh install" from "real update")
function swMarkSwHandled(version){
  try{ sessionStorage.setItem(SWU_SEEN_KEY, String(version)); }catch(e){}
  try{ localStorage.setItem(SWU_KNOWN_KEY, String(version)); }catch(e){}
}
/* "Answering questions" detection: full-screen vocabulary review / onboarding overlay / vocabulary question shown but not yet judged.
   ⚠️ pq is a top-level let in practice.js — visible across scripts but **not on window**, must probe with typeof
   (the window.pq written in the plan is always undefined, the guard would never work). */
function swUpdateBusy(){
  try{
    /* 🔴 10/20 mock exam lock: don't show the "new version found" bar during a mock exam.
       Reason = it inserts a fixed floating bar at the end of body (common.css .sw-update-bar),
       visually a bar suddenly appears at the top of the screen → what she perceives as "the page moving around";
       and clicking "refresh" runs location.reload() → wiping out the mock exam outright.
       Use the global mock exam lock (common-shell.js) as the criterion, shared by all four mock exam pages. */
    if(typeof hubExamLocked === 'function' && hubExamLocked()) return true;
    if(document.body && document.body.classList.contains('hub-exam-locked')) return true;
    if(document.body && document.body.classList.contains('word-fullscreen')) return true;
    if(document.querySelector('#onbOverlay:not([hidden])')) return true;
    if(typeof pq !== 'undefined' && pq && pq.revealed === false && pq.queue && pq.queue.length) return true;
  }catch(e){}
  return false;
}
function swRemoveUpdateBar(){
  const el = document.getElementById(SWU_BAR_ID);
  if(el && el.parentNode) el.parentNode.removeChild(el);
}
function maybeShowSwUpdatePrompt(version){
  try{
    if(!version || !document.body) return;
    const v = String(version);
    /* ⭐ No prompt on first install (not anticipated in the plan): sw.js's activate also runs once and posts a message on a "fresh install"
       (install→activate runs straight through), at which point she hasn't used any old version, so "new version found" is meaningless, even looks like an error.
       On first install only record the version number in localStorage; prompt only after a **real version change**. Must be checked before the sessionStorage guard. */
    let known = null;
    try{ known = localStorage.getItem(SWU_KNOWN_KEY); }catch(e){}
    if(!known){ try{ localStorage.setItem(SWU_KNOWN_KEY, v); }catch(e){} return; }
    if(sessionStorage.getItem(SWU_SEEN_KEY) === v) return;                  // Prompt only once per session for the same version
    if(known === v) return;                                                 // Known version = no update
    if(_isOffline || navigator.onLine === false) return;                    // design/79 offline gate: no prompt when offline
    if(swUpdateBusy()) return;                                              // No prompt while answering questions / during onboarding (and not counted as prompted)
    if(document.getElementById(SWU_BAR_ID)) return;                         // Singleton
    /* 🔴 10-23 HOTFIX deployment storm: at most 1 "new version found" bar per session.
       Background = the build pipeline bumped SW 31 times in one day: each activate posts an SW_UPDATED message,
       and although the SWU_SEEN_KEY guard exists, after "she clicked later / changed pages" the next version prompts again → the bar keeps reappearing at the top
       = one of the "UI flickering back and forth" issues she reported. Now only disturb once per session; real updates are collected in one place by the
       deployment probe running every 10 minutes when the page is stable (common-shell.js navDeployProbe). */
    let shown = 0;
    try{ shown = Number(sessionStorage.getItem('hub_sw_prompt_count') || 0); }catch(e){}
    if(shown >= 1) return;
    try{ sessionStorage.setItem('hub_sw_prompt_count', String(shown + 1)); }catch(e){}
    const bar = document.createElement('div');
    bar.id = SWU_BAR_ID;
    bar.className = 'sw-update-bar';
    bar.setAttribute('role', 'status');
    const txt = document.createElement('span');
    txt.className = 'sw-update-text';
    txt.textContent = '发现新版本';
    const refresh = document.createElement('button');
    refresh.className = 'btn btn-primary sw-update-btn';
    refresh.textContent = '刷新';
    refresh.addEventListener('click', () => {
      swMarkSwHandled(version);
      location.reload();
    });
    const later = document.createElement('button');
    later.className = 'btn sw-update-btn later';
    later.textContent = '稍后';
    later.addEventListener('click', () => {
      swMarkSwHandled(version);
      swRemoveUpdateBar();
    });
    bar.appendChild(txt); bar.appendChild(refresh); bar.appendChild(later);
    document.body.appendChild(bar);
  }catch(e){}
}


/* =========================================================================
   First-visit onboarding (rewritten 9/30 · five steps)
   1 Welcome → 2 Exam date + target band score → 3 Daily time commitment → 4 Vocabulary bank → 5 Complete
   Differences from old v1 (approved by her on 9/30):
   - Removed the "account login / guest" step (no longer an entry barrier); instead a light reminder + "go to settings" button on the completion page;
   - Removed the "AI Key" step (the Key now goes through the built-in CF relay, users no longer fill it in themselves);
   - Skeleton borrowed from SaaS onboarding: thin progress bar at top + centered card + horizontal slide left/right + checkmark on the completion page; skin is this site's teal + white cards.
   Design points:
   - State stored independently under localStorage key hub_onboarding_v2, not in DATA, not part of cloud sync;
     if the old key hub_onboarding_v1 is found → automatically migrate to "completed", never disturb the user (see the getOnboarding migration branch).
   - Zero disturbance for existing users (hard requirement): if valid DATA exists at startup → silently backfill from actual data, never show the overlay or a prompt bar;
     only a "brand-new browser" (no data) goes through the full onboarding.
   - Overlay attached under <body>, outside <main>: soft navigation only replaces <main>, so it can never be accidentally deleted/rebuilt.
   - z-index 99990 < #bootLoader 99999, and shown only after the first-screen bootLoader collapses, so it doesn't steal the first screen.
   - ⚠️ Every settings field written must stamp _fieldTs (9/26 e02adc0 sync trap: without the stamp it gets overwritten by stale cloud values).
   - prompt/alert/confirm forbidden throughout; user input always goes through value / textContent, never concatenated into HTML.
   ========================================================================= */
function onbDefaults(){
  /* exp:null = has not answered "have you taken IELTS before" (10/13 routing card); true/false = already chosen, don't ask again */
  return { v:2, entered:false, finished:false, setup:{ exam:false, effort:false, words:false },
    snoozed:false, dismissed:false, guideStep:0, guideWord:'', exp:null, ts:0 };
}
/* Old v1 → v2 migration: one-time migrate to "completed + no more prompts", zero disturbance for existing users.
   ⭐ The only meaning of returning null is "brand-new browser" (neither v2 nor v1 present); only this case goes through onboarding. */
function _onbMigrateOld(){
  let old = null;
  try{ old = localStorage.getItem(ONB_OLD_KEY); }catch(e){}
  if(!old) return null;
  const mig = { v:2, entered:true, finished:true, snoozed:true, dismissed:true, guideStep:0,
    setup:{ exam:true, effort:true, words:true }, ts:Date.now() };
  try{ localStorage.setItem(ONB_KEY, JSON.stringify(mig)); }catch(e){}
  return mig;
}
function getOnboarding(){
  try{
    const raw = localStorage.getItem(ONB_KEY);
    if(!raw) return _onbMigrateOld();
    const o = JSON.parse(raw);
    if(!o || typeof o !== 'object') return onbDefaults();
    const d = onbDefaults();
    return { v:2,
      entered: !!o.entered,
      finished: !!o.finished,
      setup: Object.assign({}, d.setup, (o.setup && typeof o.setup === 'object') ? o.setup : {}),
      snoozed: !!o.snoozed,
      dismissed: !!o.dismissed,
      guideStep: Math.max(0, Math.min(ONB_TOTAL, Number(o.guideStep) || 0)),
      guideWord: (o.guideWord === 'awl' || o.guideWord === 'import') ? o.guideWord : '',
      exp: (o.exp === true || o.exp === false) ? o.exp : null,
      ts: Number(o.ts) || 0 };
  }catch(e){ return null; }
}
function setOnboarding(patch){
  const cur = getOnboarding() || onbDefaults();
  const next = Object.assign({}, cur, patch || {}, { ts:Date.now() });
  next.setup = Object.assign({}, cur.setup, ((patch && patch.setup) || {}));
  try{ localStorage.setItem(ONB_KEY, JSON.stringify(next)); }catch(e){}
  return next;
}
/* Whether "valid data already exists" = existing-user detection: any personal-content field in the main blob is non-empty, or any settings trace exists.
   (The ONB_USER_FIELDS constant is declared before the startup block near the top of the file, see the explanation there.)
   Note on timing: this function reads the raw blob in localStorage, not the in-memory DATA — so even if DATA is still at its defaults,
   as long as the storage already contains user content, the user counts as existing. */
function onbHasExistingData(){
  let raw = null;
  try{ raw = localStorage.getItem(HUB_KEY); }catch(e){ return false; }
  if(!raw) return false;
  try{
    const d = JSON.parse(raw);
    if(!d || typeof d !== 'object') return false;
    for(const f of ONB_USER_FIELDS){
      const v = d[f];
      if(Array.isArray(v) ? v.length > 0 : (v != null && typeof v === 'object' ? Object.keys(v).length > 0 : !!v)) return true;
    }
    if(d.materials && typeof d.materials === 'object' && (Array.isArray(d.materials.materials) ? d.materials.materials.length > 0 : Object.keys(d.materials).length > 0)) return true;
    // Note: activeTimer no longer counts as "existing data" — entering the speaking page automatically starts the timer and writes activeTimer,
    // a brand-new user deep-linking to speaking.html would be misjudged as an existing user (caught by onb probe ①).
    const s = d.settings || {};
    return !!(s.syncCode || s.relayToken || s.examDate || s.name);
  }catch(e){ return false; }
}
/* Silent backfill for existing users: mark the three steps complete based on real data, never pop up anything.
   ⭐ entered stays false — the home prompt bar shows only when entered=true, so a backfilled state never shows the bar (zero disturbance). */
function onbBackfillFromData(){
  const s = (DATA && DATA.settings) || {};
  const pc = (s.practiceCfg && typeof s.practiceCfg === 'object') ? s.practiceCfg : {};
  let hasWords = false;
  try{
    hasWords = (Array.isArray(DATA.words) && DATA.words.length > 0) ||
      (typeof wbActive === 'function' && wbActive() !== 'custom');   // design/78: activating the official vocabulary bank also counts as configured
  }catch(e){}
  return setOnboarding({ entered:false, finished:true, snoozed:true, dismissed:true, guideStep:0,
    setup:{ exam: !!s.examDate,
            effort: (Number(s.dailyGoalHours) > 0 || Number(pc.dailyCap) > 0),
            words: hasWords } });
}
/* Overlay container: direct child of body, outside main; unaffected when soft navigation replaces main.
   ⚠️ The id must be onbOverlay (the SW update prompt's "answering questions" check finds it by id), styling uses .onb2-overlay */
function onbEnsureEl(){
  let el = document.getElementById('onbOverlay');
  if(el && el.parentNode === document.body) return el;
  if(el && el.parentNode) el.parentNode.removeChild(el);
  el = document.createElement('div');
  el.id = 'onbOverlay';
  el.className = 'onb-overlay onb2-overlay';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', '首次进入引导');
  document.body.appendChild(el);
  return el;
}
function onbClose(){
  const el = document.getElementById('onbOverlay');
  if(!el) return;
  el.hidden = true;
  el.innerHTML = '';
}
/* Wait until the first-screen #bootLoader collapses before showing (the bootLoader element is removed only after 400ms; here we wait for its done flag then +300ms) */
function _onbWhenBootDone(cb){
  let waited = 0;
  (function poll(){
    const bl = document.getElementById('bootLoader');
    if(!bl || bl.dataset.done === '1'){ setTimeout(cb, 300); return; }
    if(waited >= 4000){ cb(); return; }        // Fallback: never let onboarding get stuck just because we're waiting for the overlay
    waited += 80;
    setTimeout(poll, 80);
  })();
}
function initOnboarding(){
  try{
    /* 🔴 10/14 she decided "only ask on the home page, don't pop on other pages": when a new user's first entry is via a mock exam page / vocabulary page, etc.,
       the routing card ("have you taken IELTS before?") blocks the feature they're using, which is jarring.
       Only ask on the home pages (home.html / index.html); skip on all other pages, and ask when they navigate to the home page themselves.
       ?onb=1 forced replay is unrestricted (for debugging/demos). */
    let force = false;
    try{ force = /(?:^|[?&])onb=1(?:&|$)/.test(location.search || ''); }catch(e){}
    const f = String((typeof _hubCurrentFile === 'string' && _hubCurrentFile) || location.pathname.split('/').pop() || '').toLowerCase();
    const isHome = /^(home|index)\.html$/.test(f) || f === 'home' || f === 'index' || f === '';
    // If "go import vocabulary bank" was clicked in onboarding → after landing on practice.html, auto-switch to the vocabulary bank tab
    let flag = null;
    try{ flag = sessionStorage.getItem(ONB_GOTO_BANK); sessionStorage.removeItem(ONB_GOTO_BANK); }catch(e){}
    if(flag === '1' && /practice\.html$/.test(location.pathname)) onbLandBankTab();
    if(!force && !isHome) return;
    const st = getOnboarding();
    /* The home page uses the 11-17 finalized in-page "three steps to get started" card: no full-screen overlay, no background blur, skipping takes effect permanently.
       The old overlay is kept only on other pages with ?onb=1, for debugging/demos. */
    if(isHome){ initHomeGuide(force, st); return; }
    // For someone who already completed onboarding and wants to see it again: just add ?onb=1 on any page (also applies to debugging/demos)
    if(st && st.finished && !force){
      // ⭐ Backfill missing completion states for the three steps: based on real data, only upgrade false→true, never downgrade
      const sset = (DATA && DATA.settings) || {};
      const pcfg = (sset.practiceCfg && typeof sset.practiceCfg === 'object') ? sset.practiceCfg : {};
      const patch = {};
      if(!st.setup.words && ((Array.isArray(DATA.words) && DATA.words.length) || (typeof wbActive === 'function' && wbActive() !== 'custom'))) patch.words = true;
      if(!st.setup.exam && sset.examDate) patch.exam = true;
      if(!st.setup.effort && (Number(sset.dailyGoalHours) > 0 || Number(pcfg.dailyCap) > 0)) patch.effort = true;
      if(Object.keys(patch).length) setOnboarding({ setup: patch });
      if(typeof renderOnboardingBar === 'function'){ try{ renderOnboardingBar(); }catch(e){} }   // Render the prompt bar only on the home page
      return;
    }
    // ⭐ If the account stage wasn't finished, but valid data exists at this moment, treat as an existing user (silent backfill, no disturbance).
    if(!force && onbHasExistingData()){ onbBackfillFromData(); return; }
    if(!st) setOnboarding({});
    if(_onbShownThisLoad && !force) return;
    _onbShownThisLoad = true;
    // ⭐ Check "whether data already exists" once more right before actually showing the overlay: the startup-moment check may run before data is in place
    _onbWhenBootDone(function(){
      if(!force && onbHasExistingData()){ onbBackfillFromData(); return; }
      /* 10/13 she requested "don't show onboarding to everyone who comes in" → first ask whether they've taken IELTS before (ask only once, exp stored in ONB);
         ?onb=1 forced replay skips this card and goes straight to the three steps. */
      if(!force){
        const stx = getOnboarding() || {};
        if(stx.exp !== true && stx.exp !== false){ onbRenderGate(); return; }
      }
      _onbLastDir = 1;
      onbRenderSetup(1);
    });
  }catch(e){}
}
/* ==================== HOME-ONB-1 (11-17) · in-page "three steps to get started" on the home page ====================
   Approved by her on 11-17, A+A: no full-screen overlay, no background blur; skipping = this card never shows again.
   State continues to use the existing ONB key (no second localStorage set), adding dismissed / guideStep / guideWord.
   ⚠️ Zero disturbance for existing users: real data present and never entered onboarding (entered=false, guideStep=0) → hide after silent backfill.
   ⚠️ Once the user has started filling things in (entered=true), don't treat them as an "existing user" and dismiss it even if examDate is already written, to avoid it disappearing halfway. */
function initHomeGuide(force, st){
  if(!document.getElementById('railGuideSlot') && !document.getElementById('guideMobileSlot')) return;
  if(force){
    st = setOnboarding({ entered:true, finished:false, snoozed:false, dismissed:false,
      guideStep:0, guideWord:'', setup:{ exam:false, effort:false, words:false } });
  }
  if(!st){
    if(!force && onbHasExistingData()){ onbBackfillFromData(); hideHomeGuide(); return; }
    st = setOnboarding({});
  }
  if(!force){
    if(st.finished || st.dismissed){ hideHomeGuide(); return; }
    if(!st.entered && !Number(st.guideStep) && onbHasExistingData()){
      onbBackfillFromData(); hideHomeGuide(); return;
    }
  }
  renderHomeGuide();
}
function hideHomeGuide(){
  const card = document.getElementById('homeGuide');
  if(card){ card.hidden = true; card.innerHTML = ''; }
  const rail = document.getElementById('homeRail');
  if(rail) rail.classList.remove('onb-active');
  const progress = document.getElementById('railProgressCard');
  if(progress) progress.hidden = false;
}
function _gdEl(tag, cls, text){
  const e = document.createElement(tag);
  if(cls) e.className = cls;
  if(text != null) e.textContent = text;
  return e;
}
function _gdSvg(kind){
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', kind === 'check' ? '0 0 12 12' : '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', kind === 'check' ? '2' : '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  if(kind === 'check') svg.setAttribute('class', 'gd-tick');
  else svg.setAttribute('class', 'gd-chev');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', kind === 'check' ? 'M2.4 6.3l2.3 2.3 4.9-5.2' : 'M9 6l6 6-6 6');
  svg.appendChild(p);
  return svg;
}
function _gdFmtDate(v){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return '未设置';
  const p = String(v).split('-');
  return Number(p[1]) + '月' + Number(p[2]) + '日';
}
function _gdDoneCount(st){
  const s = (st && st.setup) || {};
  return (s.exam ? 1 : 0) + (s.effort ? 1 : 0) + (s.words ? 1 : 0);
}
function _gdHead(card, n, pct){
  const top = _gdEl('div', 'gd-top');
  top.appendChild(_gdEl('span', 'gd-cap', '开工三步'));
  top.appendChild(_gdEl('span', 'gd-num', n + ' / 3'));
  card.appendChild(top);
  const bar = _gdEl('div', 'gd-bar');
  const fill = document.createElement('i');
  fill.style.width = Math.max(0, Math.min(100, pct)) + '%';
  bar.appendChild(fill);
  card.appendChild(bar);
}
function _gdBind(card){
  card.querySelectorAll('[data-step]').forEach(function(b){
    b.addEventListener('click', function(){
      setOnboarding({ entered:true, guideStep:Number(b.getAttribute('data-step')) || 1 });
      renderHomeGuide();
    });
  });
  card.querySelectorAll('[data-score]').forEach(function(b){
    b.addEventListener('click', function(){
      const inp = document.getElementById('gdTarget');
      if(inp) inp.value = b.getAttribute('data-score');
      card.querySelectorAll('[data-score]').forEach(function(x){ x.classList.toggle('on', x === b); });
    });
  });
  card.querySelectorAll('[data-word]').forEach(function(b){
    b.addEventListener('click', function(){
      setOnboarding({ entered:true, guideWord:b.getAttribute('data-word') });
      renderHomeGuide();
    });
  });
  const start = card.querySelector('[data-act="start"]');
  if(start) start.addEventListener('click', function(){
    setOnboarding({ entered:true, guideStep:1 });
    renderHomeGuide();
  });
  const skip = card.querySelector('[data-act="skip"]');
  if(skip) skip.addEventListener('click', skipHomeGuide);
  const back = card.querySelector('[data-act="back"]');
  if(back) back.addEventListener('click', function(){
    const st = getOnboarding() || onbDefaults();
    setOnboarding({ guideStep:Math.max(0, (Number(st.guideStep) || 1) - 1) });
    renderHomeGuide();
  });
  const next = card.querySelector('[data-act="next"]');
  if(next) next.addEventListener('click', _gdNextStep);
  const done = card.querySelector('[data-act="done"]');
  if(done) done.addEventListener('click', _gdFinishStep);
}
function _gdErr(msg){
  const el = document.getElementById('gdErr');
  if(!el) return;
  el.textContent = msg || '';
  el.classList.toggle('on', !!msg);
}
function _gdNextStep(){
  const st = getOnboarding() || onbDefaults();
  const step = Number(st.guideStep) || 1;
  if(step === 1){
    const d = ((document.getElementById('gdDate') || {}).value || '').trim();
    if(!/^\d{4}-\d{2}-\d{2}$/.test(d)){ _gdErr('先选考试日期'); return; }
    const tw = (document.getElementById('gdTarget') || {}).value || '';
    const tv = Number(String(tw).trim());
    try{
      DATA.settings = DATA.settings || {};
      DATA.settings.examDate = d;
      DATA.settings.examDates = [];
      DATA.settings._fieldTs = DATA.settings._fieldTs || {};
      DATA.settings._fieldTs.examDate = Date.now();
      if(!isNaN(tv) && tv > 0) onbWriteTarget(Math.min(9, Math.round(tv * 2) / 2));
      hubSave();
    }catch(e){}
    setOnboarding({ entered:true, guideStep:2, setup:{ exam:true } });
    renderHomeGuide();
    try{ if(typeof renderDashV6 === 'function') renderDashV6(); }catch(e){}
    return;
  }
  if(step === 2){
    try{
      const rawH = ((document.getElementById('gdHours') || {}).value || '').trim();
      const h = Number(rawH);
      if(rawH !== '' && !isNaN(h) && h >= 0){
        DATA.settings = DATA.settings || {};
        DATA.settings.dailyGoalHours = Math.min(24, Math.round(h * 10) / 10);
        DATA.settings._fieldTs = DATA.settings._fieldTs || {};
        DATA.settings._fieldTs.dailyGoalHours = Date.now();
      }
      const rawC = ((document.getElementById('gdCap') || {}).value || '').trim();
      onbWriteDailyCap(rawC === '' ? 60 : rawC);
      hubSave();
    }catch(e){}
    setOnboarding({ entered:true, guideStep:3, setup:{ effort:true } });
    renderHomeGuide();
    return;
  }
}
function _gdFinishStep(){
  const st = getOnboarding() || onbDefaults();
  const choice = st.guideWord || '';
  if(!choice){ _gdErr('先选一个词库'); return; }
  _gdErr('');
  if(choice === 'awl'){
    try{ if(typeof wbSetActive === 'function') wbSetActive('awl'); }catch(e){}
    try{ if(typeof hubSave === 'function') hubSave(); }catch(e){}
    setOnboarding({ entered:true, finished:true, snoozed:true, dismissed:false, guideStep:0,
      guideWord:'awl', setup:{ words:true } });
    afterHomeGuideClosed();
    return;
  }
  /* Import your own vocabulary bank: if words already exist, just complete; if not, go to the vocabulary page with a one-time secret signal. */
  if(Array.isArray(DATA.words) && DATA.words.length > 0){
    setOnboarding({ entered:true, finished:true, snoozed:true, dismissed:false, guideStep:0,
      guideWord:'import', setup:{ words:true } });
    afterHomeGuideClosed();
    return;
  }
  setOnboarding({ entered:true, guideStep:3, guideWord:'import', setup:{ words:false } });
  try{ sessionStorage.setItem(ONB_GOTO_BANK, '1'); }catch(e){}
  location.href = 'practice.html';
}
function skipHomeGuide(){
  setOnboarding({ entered:true, finished:true, snoozed:true, dismissed:true, guideStep:0 });
  afterHomeGuideClosed();
}
function afterHomeGuideClosed(){
  hideHomeGuide();
  try{ if(typeof renderDashV6 === 'function') renderDashV6(); }catch(e){}
  try{ if(typeof renderHomeSetup === 'function') renderHomeSetup(); }catch(e){}
  try{ document.dispatchEvent(new CustomEvent('hub:onboarding-done')); }catch(e){}
}
function _gdListHtml(card, st){
  const s = st.setup || {};
  _gdHead(card, _gdDoneCount(st), Math.round(_gdDoneCount(st) / 3 * 100));
  const rows = [
    { step:1, name:'考试日期', ok:!!s.exam, text:s.exam ? _gdFmtDate((DATA.settings || {}).examDate) : '未设置' },
    { step:2, name:'每日投入', ok:!!s.effort, text:s.effort ? '已设置' : '未设置' },
    { step:3, name:'词库', ok:!!s.words, text:s.words ? '已选择' : '未选择' }
  ];
  const box = _gdEl('div', 'gd-steps');
  rows.forEach(function(r){
    const b = _gdEl('button', 'gd-step' + (r.ok ? ' ok' : ''));
    b.type = 'button';
    b.setAttribute('data-step', String(r.step));
    const dot = _gdEl('span', 'gd-dot');
    dot.appendChild(_gdSvg('check'));
    b.appendChild(dot);
    b.appendChild(_gdEl('span', 'gd-name', r.name));
    b.appendChild(_gdEl('span', 'gd-state', r.text));
    b.appendChild(_gdSvg('chev'));
    box.appendChild(b);
  });
  card.appendChild(box);
  const actions = _gdEl('div', 'gd-actions');
  const start = _gdEl('button', 'gd-primary', '开始配置');
  start.type = 'button'; start.setAttribute('data-act', 'start');
  const skip = _gdEl('button', 'gd-skip', '跳过');
  skip.type = 'button'; skip.setAttribute('data-act', 'skip');
  actions.appendChild(start); actions.appendChild(skip);
  card.appendChild(actions);
  const link = _gdEl('a', 'gd-beginner', '第一次考？先看 3 分钟新手必读 →');
  link.href = 'beginner.html';
  card.appendChild(link);
}
function _gdExamHtml(card, st){
  _gdHead(card, 1, 33);
  const s = (DATA && DATA.settings) || {};
  const form = _gdEl('div', 'gd-form');
  const d1 = _gdEl('div');
  const lb1 = _gdEl('label', 'gd-label', '考试日期'); lb1.setAttribute('for', 'gdDate');
  const date = _gdEl('input', 'gd-input'); date.type = 'date'; date.id = 'gdDate';
  date.value = String(s.examDate || '');
  d1.appendChild(lb1); d1.appendChild(date);
  const d2 = _gdEl('div');
  const lb2 = _gdEl('label', 'gd-label', '目标总分（选填）'); lb2.setAttribute('for', 'gdTarget');
  const target = _gdEl('input', 'gd-input'); target.type = 'number'; target.id = 'gdTarget';
  target.min = '0'; target.max = '9'; target.step = '0.5'; target.inputMode = 'decimal';
  target.placeholder = '例如 6.0';
  const tv = Number(((s.targets) || {}).overall || 0);
  if(tv > 0) target.value = String(tv);
  const chips = _gdEl('div', 'gd-chips');
  [5.5, 6, 6.5, 7].forEach(function(v){
    const b = _gdEl('button', 'gd-chip' + (tv === v ? ' on' : ''), v.toFixed(1));
    b.type = 'button'; b.setAttribute('data-score', String(v));
    chips.appendChild(b);
  });
  d2.appendChild(lb2); d2.appendChild(target); d2.appendChild(chips);
  form.appendChild(d1); form.appendChild(d2);
  card.appendChild(form);
  const err = _gdEl('div', 'gd-err'); err.id = 'gdErr';
  card.appendChild(err);
  const foot = _gdEl('div', 'gd-foot');
  const back = _gdEl('button', 'gd-back', '上一步'); back.type = 'button'; back.setAttribute('data-act', 'back');
  const next = _gdEl('button', 'gd-primary', '继续 →'); next.type = 'button'; next.setAttribute('data-act', 'next');
  foot.appendChild(back); foot.appendChild(next);
  card.appendChild(foot);
}
function _gdEffortHtml(card){
  _gdHead(card, 2, 66);
  const s = (DATA && DATA.settings) || {};
  const pc = (s.practiceCfg && typeof s.practiceCfg === 'object') ? s.practiceCfg : {};
  const form = _gdEl('div', 'gd-form');
  const d1 = _gdEl('div');
  const lb1 = _gdEl('label', 'gd-label', '每日学习时长（小时）'); lb1.setAttribute('for', 'gdHours');
  const hours = _gdEl('input', 'gd-input'); hours.type = 'number'; hours.id = 'gdHours';
  hours.min = '0'; hours.max = '24'; hours.step = '0.5'; hours.inputMode = 'decimal';
  hours.placeholder = '留空不限';
  if(Number(s.dailyGoalHours) > 0) hours.value = String(s.dailyGoalHours);
  d1.appendChild(lb1); d1.appendChild(hours);
  const d2 = _gdEl('div');
  const lb2 = _gdEl('label', 'gd-label', '每日背词上限（个）'); lb2.setAttribute('for', 'gdCap');
  const cap = _gdEl('input', 'gd-input'); cap.type = 'number'; cap.id = 'gdCap';
  cap.min = '0'; cap.max = '999'; cap.step = '1'; cap.inputMode = 'numeric';
  cap.value = Number(pc.dailyCap) > 0 ? String(pc.dailyCap) : '60';
  d2.appendChild(lb2); d2.appendChild(cap);
  form.appendChild(d1); form.appendChild(d2);
  card.appendChild(form);
  const err = _gdEl('div', 'gd-err'); err.id = 'gdErr';
  card.appendChild(err);
  const foot = _gdEl('div', 'gd-foot');
  const back = _gdEl('button', 'gd-back', '上一步'); back.type = 'button'; back.setAttribute('data-act', 'back');
  const next = _gdEl('button', 'gd-primary', '继续 →'); next.type = 'button'; next.setAttribute('data-act', 'next');
  foot.appendChild(back); foot.appendChild(next);
  card.appendChild(foot);
}
function _gdWordsHtml(card, st){
  _gdHead(card, 3, 100);
  const active = (function(){ try{ return (typeof wbActive === 'function') ? wbActive() : 'custom'; }catch(e){ return 'custom'; } })();
  let choice = st.guideWord || '';
  if(!choice) choice = active !== 'custom' ? 'awl' : ((Array.isArray(DATA.words) && DATA.words.length > 0) ? 'import' : '');
  const form = _gdEl('div', 'gd-form');
  [
    { v:'awl', name:'官方 AWL 570' },
    { v:'import', name:'导入我的词库' }
  ].forEach(function(o){
    const b = _gdEl('button', 'gd-opt' + (choice === o.v ? ' on' : ''));
    b.type = 'button'; b.setAttribute('data-word', o.v);
    const radio = _gdEl('span', 'gd-radio'); radio.appendChild(_gdSvg('check'));
    b.appendChild(radio); b.appendChild(_gdEl('b', '', o.name));
    form.appendChild(b);
  });
  card.appendChild(form);
  const err = _gdEl('div', 'gd-err'); err.id = 'gdErr';
  card.appendChild(err);
  const foot = _gdEl('div', 'gd-foot');
  const back = _gdEl('button', 'gd-back', '上一步'); back.type = 'button'; back.setAttribute('data-act', 'back');
  const done = _gdEl('button', 'gd-primary', '完成'); done.type = 'button'; done.setAttribute('data-act', 'done');
  foot.appendChild(back); foot.appendChild(done);
  card.appendChild(foot);
}
function _gdMount(card){
  const mobile = window.matchMedia && window.matchMedia('(max-width:860px)').matches;
  const slot = document.getElementById(mobile ? 'guideMobileSlot' : 'railGuideSlot') ||
    document.getElementById('railGuideSlot') || document.getElementById('guideMobileSlot');
  if(slot && card.parentElement !== slot) slot.appendChild(card);
}
function renderHomeGuide(){
  const card = (function(){
    let el = document.getElementById('homeGuide');
    if(el) return el;
    el = _gdEl('div', 'gd-card'); el.id = 'homeGuide'; el.hidden = true;
    document.body.appendChild(el);
    return el;
  })();
  const _mobileSlot = document.getElementById('guideMobileSlot');
  const _railSlot = document.getElementById('railGuideSlot');
  if(!_mobileSlot && !_railSlot){ hideHomeGuide(); return; }
  const st = getOnboarding();
  const active = !!(st && !st.finished && !st.dismissed);
  const rail = document.getElementById('homeRail');
  if(rail) rail.classList.toggle('onb-active', active);
  if(!active){ hideHomeGuide(); return; }
  const progress = document.getElementById('railProgressCard');
  if(progress) progress.hidden = true;

  card.innerHTML = '';
  const step = Math.max(0, Math.min(ONB_TOTAL, Number(st.guideStep) || 0));
  if(step === 1) _gdExamHtml(card, st);
  else if(step === 2) _gdEffortHtml(card);
  else if(step === 3) _gdWordsHtml(card, st);
  else _gdListHtml(card, st);
  _gdMount(card);
  card.hidden = false;
  _gdBind(card);

  /* While onboarding is in progress, collapse the "complete settings" bar first; restored by afterHomeGuideClosed on skip or completion. */
  const setup = document.getElementById('homeSetup');
  if(setup) setup.hidden = true;

  if(!window.__hubHomeGuideResize){
    window.__hubHomeGuideResize = function(){ const c = document.getElementById('homeGuide'); if(c && !c.hidden) _gdMount(c); };
    window.addEventListener('resize', window.__hubHomeGuideResize);
  }
}
/* Land on the vocabulary tab: practice.js's switchWordTab may not have run yet, poll until it appears */
function onbLandBankTab(){
  let n = 0;
  function wait(){
    n++;
    if(typeof switchWordTab === 'function'){
      try{ switchWordTab('bank'); }catch(e){}
      try{ onbBankBackHint(); }catch(e){}
      /* practice.js's own 300ms startup branch flips the split view back to "study"; after switching, check again,
         and if flipped back, switch again (up to 12 times) to make sure the user really lands on vocabulary import. */
      setTimeout(function(){
        const bank = document.getElementById('bankView');
        if(bank && bank.hidden && n < 12) wait();
      }, 260);
      return;
    }
    if(n < 30) setTimeout(wait, 120);
  }
  setTimeout(wait, 360);
}
/* 10/10 batch ④: users who jumped in from onboarding by clicking "go import my vocabulary bank" had **no clue how to get back** after landing on the vocabulary page (confirmed in a walkthrough screenshot:
   the page showed only 0 words + "no matching words", and users didn't know what to do after importing). Insert a one-time hint at the top of the vocabulary container. */
function onbBankBackHint(){
  const host = document.getElementById('bankView');
  if(!host || document.getElementById('onbBankHint')) return;
  const box = document.createElement('div');
  box.id = 'onbBankHint';
  box.className = 'onb-bank-hint';
  const txt = document.createElement('span');
  txt.textContent = '把单词贴进下面的「批量导入单词」就行。导好了回首页，继续把设置配完。';
  const back = document.createElement('a');
  back.className = 'btn btn-sm btn-primary';
  back.href = 'home.html';
  back.textContent = '回首页继续 →';
  box.appendChild(txt); box.appendChild(back);
  host.insertBefore(box, host.firstChild);
}

/* ---------- Settings writes: stamp timestamps uniformly (cross-device sync relies on it; miss one and it's "changed but not effective") ---------- */
function onbWrite(field, value){
  try{
    DATA.settings = DATA.settings || {};
    DATA.settings[field] = value;
    DATA.settings._fieldTs = DATA.settings._fieldTs || {};
    DATA.settings._fieldTs[field] = Date.now();
  }catch(e){}
}
function onbWriteTarget(v){
  try{
    const cur = ((DATA.settings || {}).targets || {});
    onbWrite('targets', { overall: v,
      listening: Number(cur.listening) || 0, reading: Number(cur.reading) || 0,
      writing: Number(cur.writing) || 0, speaking: Number(cur.speaking) || 0 });
  }catch(e){}
}
function onbWriteDailyCap(raw){
  let n = Number(raw);
  if(isNaN(n) || n < 0) n = 0;
  n = Math.min(999, Math.round(n));
  // If practice.js is present, use it (which also triggers an on-the-spot quota recalculation); if not, write the same fields directly into DATA
  if(typeof pcSave === 'function'){ try{ pcSave({ dailyCap:n }); return n; }catch(e){} }
  const cur = ((DATA.settings || {}).practiceCfg && typeof DATA.settings.practiceCfg === 'object') ? DATA.settings.practiceCfg : {};
  onbWrite('practiceCfg', Object.assign({}, cur, { dailyCap:n }));
  return n;
}

/* ---------- five-step rendering ---------- */
function _onbH(text){ const e = document.createElement('h3'); e.className = 'onb2-h'; e.textContent = text; return e; }
function _onbNote(text){ const e = document.createElement('p'); e.className = 'onb2-note'; e.textContent = text; return e; }
function _onbField(pane, id, labelText, type, opts){
  const lb = document.createElement('label');
  lb.className = 'onb2-label'; lb.setAttribute('for', id); lb.textContent = labelText;
  pane.appendChild(lb);
  const inp = document.createElement('input');
  inp.className = 'ui-box-input'; inp.type = type; inp.id = id;
  if(opts){
    if(opts.min != null) inp.min = opts.min;
    if(opts.max != null) inp.max = opts.max;
    if(opts.step != null) inp.step = opts.step;
    if(opts.placeholder) inp.placeholder = opts.placeholder;
    if(opts.value != null && opts.value !== '') inp.value = opts.value;
    if(opts.inputMode) inp.setAttribute('inputmode', opts.inputMode);
  }
  pane.appendChild(inp);
  return inp;
}
function onbRenderSetup(step){
  const el = onbEnsureEl();
  const hook = typeof onbDebugHook === 'function' ? onbDebugHook : null;
  el.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'onb2-wrap';
  const bar = document.createElement('div');
  bar.className = 'onb2-bar';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '1');
  bar.setAttribute('aria-valuemax', String(ONB_TOTAL));
  bar.setAttribute('aria-valuenow', String(step));
  const fill = document.createElement('i');
  fill.style.width = Math.round((step / ONB_TOTAL) * 100) + '%';
  bar.appendChild(fill);
  wrap.appendChild(bar);
  const stage = document.createElement('div');
  stage.className = 'onb2-stage';
  const pane = document.createElement('div');
  pane.className = 'onb2-step ' + (_onbLastDir < 0 ? 'from-l' : 'from-r');
  stage.appendChild(pane);
  wrap.appendChild(stage);
  if(step === 1) onbPaintExam(pane, true);       // 10/1: step1 exam includes a welcome intro
  else if(step === 2) onbPaintEffort(pane);
  else onbPaintWords(pane, true);               // 10/1: step3 words includes a completion summary
  const nav = document.createElement('div');
  nav.className = 'onb2-nav';
  if(step > 1){
    const back = document.createElement('button');
    back.type = 'button'; back.className = 'btn btn-ghost btn-sm onb2-back'; back.textContent = '上一步';
    back.addEventListener('click', function(){ _onbLastDir = -1; onbRenderSetup(step - 1); });
    nav.appendChild(back);
  }else{
    const later = document.createElement('button');
    later.type = 'button'; later.className = 'btn btn-ghost btn-sm onb2-later'; later.textContent = '跳过，直接进站';
    later.addEventListener('click', function(){ onbFinish(false); });
    nav.appendChild(later);
  }
  const ind = document.createElement('span');
  ind.className = 'onb2-ind'; ind.textContent = step + ' / ' + ONB_TOTAL;
  nav.appendChild(ind);
  const next = document.createElement('button');
  next.type = 'button'; next.className = 'btn btn-primary btn-sm onb2-next';
  next.textContent = (step === 1 ? '开始配置 →' : (step === 3 ? '进站，看今天做什么 →' : '继续 →'));
  next.addEventListener('click', function(){ _onbStepNext(step); });
  nav.appendChild(next);
  wrap.appendChild(nav);
  el.appendChild(wrap);
  el.hidden = false;

  /* Three close fallbacks (from the P0 10/3 emergency fix for stuck visible): clicking overlay blank space / Escape / auto-close after 30s.
     Extracted on 10/13 into shared onbBindDismiss (the routing card needs it bound too). */
  onbBindDismiss(el);

  // Enter = continue (avoid pressing Enter in an input with no effect)
  try{
    wrap.addEventListener('keydown', function(e){
      if(e && e.key === 'Enter' && e.target && e.target.tagName === 'INPUT'){ e.preventDefault(); next.click(); }
    });
  }catch(_){}
  try{ setTimeout(function(){ const f = pane.querySelector('input'); if(f) f.focus(); }, 80); }catch(_){}
  if(hook){ try{ hook(step); }catch(_){} }
}
/* Three close fallbacks (overlay blank click / Escape / auto-close after 30s) — extracted into shared code on 10/13:
   both the routing card and the three-step card use it. Idempotency guarded by el.dataset._onbDismissBound. */
function onbBindDismiss(el){
  if(!el || el.dataset._onbDismissBound) return;
  el.dataset._onbDismissBound = '1';
  // Click blank area of the overlay to close (clicking inside wrap/dialog: target !== el does not close)
  el.addEventListener('click', function(e){ if(e && e.target === el){ onbFinish(false); } });
  // Escape key closes (attached to document, so it's still received when an input inside the dialog has focus)
  el._onbEscape = function(e){ if(e && e.key === 'Escape' && !el.hidden){ onbFinish(false); } };
  document.addEventListener('keydown', el._onbEscape);
  // Auto-close after 30s (fallback — prevents a case where, for whatever reason, nobody calls onbFinish/onbClose after rendering)
  el._onbAuto = setTimeout(function(){ if(!el.hidden){ onbFinish(false); } }, 30000);
  // Clean up listeners and timers on onbClose
  const origClose = window.onbClose;
  window.onbClose = function(){
    if(el._onbEscape){ document.removeEventListener('keydown', el._onbEscape); el._onbEscape = null; }
    if(el._onbAuto){ clearTimeout(el._onbAuto); el._onbAuto = null; }
    origClose();
  };
}
/* 10/13 she requested "don't show onboarding to everyone who comes in — first ask whether they've taken IELTS, only show the beginner page if they haven't":
   a routing card placed before onboarding. Never taken it → jump to beginner.html to read the 3-minute beginner essentials (on return, initOnboarding
   sees not finished and continues to show the three-step setup: exam date / effort / vocabulary bank as usual); has taken it → go straight to the three steps.
   exp stored in ONB (null = not chosen; once chosen, don't ask again; ?onb=1 forced replay also skips this card). */
function onbRenderGate(){
  const el = onbEnsureEl();
  el.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'onb2-wrap';
  const stage = document.createElement('div');
  stage.className = 'onb2-stage';
  const pane = document.createElement('div');
  pane.className = 'onb2-step from-r';
  pane.appendChild(_onbH('你之前考过雅思吗？'));
  pane.appendChild(_onbNote('没考过 = 先带你用 3 分钟看完新手必读（考什么、怎么报名、机考要注意什么），再回来 30 秒配好开练。考过 = 直接开始配置。'));
  const row = document.createElement('div');
  row.className = 'onb2-gate';
  const mk = (t, s, fn) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'onb2-gate-btn';
    const bb = document.createElement('b'); bb.textContent = t;
    const ss = document.createElement('span'); ss.textContent = s;
    b.appendChild(bb); b.appendChild(ss);
    b.addEventListener('click', fn);
    return b;
  };
  row.appendChild(mk('没考过', '第一次考，先看新手必读', function(){
    setOnboarding({ exp:false });
    try{ location.href = 'beginner.html?from=onb'; }catch(e){}
  }));
  row.appendChild(mk('考过', '老考生，直接开始配置', function(){
    setOnboarding({ exp:true });
    _onbLastDir = 1;
    onbRenderSetup(1);
  }));
  pane.appendChild(row);
  stage.appendChild(pane);
  wrap.appendChild(stage);
  el.appendChild(wrap);
  el.hidden = false;
  onbBindDismiss(el);
}
function _onbStepNext(step){
  try{
    // step 1 = exam (formerly step 2); step 2 = effort (formerly step 3); step 3 = words (formerly steps 4+5 merged)
    if(step === 1){
      const d = ((document.getElementById('onb2Exam') || {}).value || '').trim();
      const err = document.getElementById('onb2Err');
      if(!/^\d{4}-\d{2}-\d{2}$/.test(d)){
        if(err){ err.textContent = '请先选择考试日期（选错了随时能在「设置」里改）'; err.hidden = false; }
        return;
      }
      if(err) err.hidden = true;
      try{
        DATA.settings = DATA.settings || {};
        DATA.settings.examDate = d;
        DATA.settings.examDates = [];
        DATA.settings._fieldTs = DATA.settings._fieldTs || {};
        DATA.settings._fieldTs.examDate = Date.now();
        const tv = Number(((document.getElementById('onb2Target') || {}).value || '').trim());
        if(!isNaN(tv) && tv > 0) onbWriteTarget(Math.min(9, Math.round(tv * 2) / 2));
        hubSave();
      }catch(_){}
      setOnboarding({ setup:{ exam:true } });
      try{ if(typeof renderDashV6 === 'function') renderDashV6(); }catch(_){}
      _onbLastDir = 1;
      onbRenderSetup(2);
      return;
    }
    if(step === 2){
      try{
        const rawH = ((document.getElementById('onb2Hours') || {}).value || '').trim();
        const h = Number(rawH);
        if(!isNaN(h) && h >= 0){
          DATA.settings = DATA.settings || {};
          DATA.settings.dailyGoalHours = Math.min(24, Math.round(h * 10) / 10);
          DATA.settings._fieldTs = DATA.settings._fieldTs || {};
          DATA.settings._fieldTs.dailyGoalHours = Date.now();
        }
        const rawC = ((document.getElementById('onb2Cap') || {}).value || '').trim();
        onbWriteDailyCap(rawC === '' ? 60 : rawC);
        hubSave();
      }catch(_){}
      setOnboarding({ setup:{ effort:true } });
      _onbLastDir = 1;
      onbRenderSetup(3);
      return;
    }
    if(step === 3){
      // Vocabulary step + completion merged: clicking "get started →" completes onboarding
      const st0 = getOnboarding() || onbDefaults();
      const s0 = st0.setup || {};
      const all = !!(s0.exam && s0.effort && s0.words);
      onbFinish(all);
      /* Roadmap 2 · 2b (10/12): leave a one-time landing marker for "today's 3 things" — when the home page reads it, scroll to it and
         lightly highlight it, so the onboarding promise "the home page will tell you which three things to do first today" is actually seen (the original landing spot was uncontrollable and often required scrolling).
         sessionStorage rather than localStorage: naturally expires when the tab closes; deleted right after reading = one-time, no repeat on refresh/re-entry. */
      try{ sessionStorage.setItem('hub_onb_landed', '1'); }catch(e){}
      if(!/home\.html$/.test(location.pathname)) location.href = 'home.html';
      return;
    }
    _onbLastDir = 1;
    onbRenderSetup(Math.min(ONB_TOTAL, step + 1));
  }catch(e){}
}
function onbPaintExam(pane, withIntro){
  if(withIntro){
    const k = document.createElement('div');
    k.className = 'onb2-kicker'; k.textContent = '雅思备考 Hub';
    pane.appendChild(k);
    pane.appendChild(_onbH('把这三件事配好，就可以开工了'));
    pane.appendChild(_onbNote('考试日期 · 每日投入 · 你的词库。大约 30 秒，之后随时能在「设置」里改。'));
  }
  const s = (DATA && DATA.settings) || {};
  pane.appendChild(_onbH('考试日期与目标总分'));
  pane.appendChild(_onbNote('日期填了首页才有倒计时；目标总分可以先不填。'));
  const tv = Number(((s.targets) || {}).overall || 0);
  _onbField(pane, 'onb2Exam', '考试日期', 'date', { value: String(s.examDate || '') });
  const tDom = _onbField(pane, 'onb2Target', '目标总分（0–9，选填）', 'number',
    { min:'0', max:'9', step:'0.5', placeholder:'例如 6.0', value: (tv > 0 ? String(tv) : ''), inputMode:'decimal' });
  const chips = document.createElement('div');
  chips.className = 'onb2-chips';
  [5.5, 6, 6.5, 7].forEach(function(v){
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'onb2-chip'; b.textContent = v.toFixed(1);
    b.addEventListener('click', function(){ tDom.value = String(v); });
    chips.appendChild(b);
  });
  pane.appendChild(chips);
  const err = document.createElement('div');
  err.className = 'onb2-err'; err.id = 'onb2Err'; err.hidden = true;
  pane.appendChild(err);
}
function onbPaintEffort(pane){
  const s = (DATA && DATA.settings) || {};
  const pc = (s.practiceCfg && typeof s.practiceCfg === 'object') ? s.practiceCfg : {};
  pane.appendChild(_onbH('每天打算投入多少'));
  pane.appendChild(_onbNote('都是估算，随时能改；填 0 或留空表示不限 / 不强制。'));
  _onbField(pane, 'onb2Hours', '每日学习时长（小时）', 'number',
    { min:'0', max:'24', step:'0.5', placeholder:'留空不限', inputMode:'decimal' });
  _onbField(pane, 'onb2Cap', '每日背词上限（个，0 = 不限）', 'number',
    { min:'0', max:'999', step:'1', value:'60', inputMode:'numeric' });
}
function onbPaintWords(pane, withDone){
  pane.appendChild(_onbH('你的词库'));
  pane.appendChild(_onbNote('导入自己的词库最有效；没有的话先用内置的官方 AWL 570，之后随时能换。'));
  /* 10/10 batch ④: the official bank is **activated in place, no page jump** (the original implementation jumped straight to practice.html on click, so users neither saw the completion summary
     nor knew what to do on return). The activated state now shows "enabled ✓" + an entry to switch banks. */
  const _activeBank = (function(){ try{ return (typeof wbActive === 'function') ? wbActive() : 'custom'; }catch(e){ return 'custom'; } })();
  if(_activeBank !== 'custom'){
    const okBox = document.createElement('div');
    okBox.className = 'onb2-okbox';
    const okB = document.createElement('b'); okB.textContent = '✓ 已启用官方 AWL 570';
    const okS = document.createElement('span'); okS.textContent = '学术高频词 · 570 个，直接开始背就行';
    okBox.appendChild(okB); okBox.appendChild(okS);
    pane.appendChild(okBox);
    const swap = document.createElement('button');
    swap.type = 'button'; swap.className = 'btn btn-ghost btn-sm onb2-block onb2-goimport';
    swap.textContent = '换成我自己的词库 →';
    swap.addEventListener('click', function(){
      setOnboarding({ entered:true, setup:{ words:false } });
      try{ sessionStorage.setItem(ONB_GOTO_BANK, '1'); }catch(e){}
      location.href = 'practice.html';
    });
    pane.appendChild(swap);
  } else {
    const goImport = document.createElement('button');
    goImport.type = 'button'; goImport.className = 'btn btn-primary onb2-block onb2-goimport';
    goImport.textContent = '去导入我的词库';
    goImport.addEventListener('click', function(){
      setOnboarding({ entered:true, setup:{ words:false } });   // Mark "pending": if still incomplete on return → the prompt bar keeps reminding
      try{ sessionStorage.setItem(ONB_GOTO_BANK, '1'); }catch(e){}
      location.href = 'practice.html';
    });
    pane.appendChild(goImport);
    const goAwl = document.createElement('button');
    goAwl.type = 'button'; goAwl.className = 'btn onb2-block onb2-goawl';
    goAwl.textContent = '用官方 AWL 570';
    goAwl.addEventListener('click', function(){
      try{ if(typeof wbSetActive === 'function') wbSetActive('awl'); }catch(e){}
      setOnboarding({ entered:true, setup:{ words:true } });
      try{ if(typeof hubSave === 'function') hubSave(); }catch(e){}
      _onbLastDir = 1;
      onbRenderSetup(3);   // Re-render in place → show "enabled ✓", user continues through onboarding
    });
    pane.appendChild(goAwl);
  }
  // 10/1: the former step5 done summary is merged in here (let users see what they configured before clicking "get started →")
  if(withDone){
    const s = (DATA && DATA.settings) || {};
    const pc = (s.practiceCfg && typeof s.practiceCfg === 'object') ? s.practiceCfg : {};
    const cap = Number(pc.dailyCap) || 0;
    const hours = Number(s.dailyGoalHours) || 0;
    const target = Number((s.targets || {}).overall || 0);
    const days = onbDaysLeft();
    const sep = document.createElement('div'); sep.style.height = '14px'; pane.appendChild(sep);
    const list = document.createElement('ul');
    list.className = 'onb2-list';
    [['距考试', days == null ? '未设置' : (days > 0 ? (days + ' 天') : (days === 0 ? '就是今天' : '已过'))],
     ['目标总分', target > 0 ? target.toFixed(1) : '未设置'],
     ['每日投入', (hours > 0 ? (hours + ' 小时') : '未设置') + ' · 背词 ' + (cap > 0 ? (cap + ' 个') : '不限')],
     ['词库', _activeBank !== 'custom' ? '官方 AWL 570' : ((Array.isArray(DATA.words) && DATA.words.length) ? ('我自己的 ' + DATA.words.length + ' 个词') : '还没设')]
    ].forEach(function(x){
      const li = document.createElement('li');
      const b = document.createElement('b'); b.textContent = x[0];
      const sp = document.createElement('span'); sp.textContent = x[1];
      li.appendChild(b); li.appendChild(sp);
      list.appendChild(li);
    });
    pane.appendChild(list);
    /* 10/10 batch ④: clearly explain "what you'll see after entering the site", connecting with the home page's "do these three things first today" (the original implementation had the two sides unaware of each other) */
    const hint = document.createElement('p');
    hint.className = 'onb2-note onb2-after';
    hint.textContent = '进站后，首页会按你的进度告诉你今天先做哪三件事——照着做就行，别的先不用管。';
    pane.appendChild(hint);
  }
}
function onbDaysLeft(){
  try{
    if(typeof examCountdown === 'function'){
      const cd = examCountdown();
      if(cd && typeof cd.daysLeft === 'number') return cd.daysLeft;
    }
    const d = String(((DATA && DATA.settings) || {}).examDate || '');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
    const t = new Date(d + 'T00:00:00');
    return Math.ceil((t.getTime() - Date.now()) / 86400000);
  }catch(e){ return null; }
}
/* End onboarding: close the overlay + re-render the home prompt bar according to state
   🔴 ONB-SNOOZE-1 (10-27): the three cases of `allDone=false` (clicking overlay blank / pressing Esc / 30s timeout) are **only a snooze, not completion**.
   Previously always wrote finished:true, which meant "user escaped once = quota used up" — it would never prompt again on her next visit, giving onboarding only one chance.
   Now changed to: three steps not completed → finished:false + snoozed:true (record "skip for now", still prompt next time on the home page);
   three steps completed (allDone && all three present) → only then write finished:true to truly close it out.
   ⚠️ Only change how state is persisted; don't touch the onboarding rendering itself, don't touch blur, don't touch the 30s timer itself. */
function onbFinish(allDone){
  const st = getOnboarding() || onbDefaults();
  const s = st.setup || {};
  const done = (s.exam ? 1 : 0) + (s.effort ? 1 : 0) + (s.words ? 1 : 0);
  if(allDone && done >= 3) setOnboarding({ finished:true, entered:true, snoozed:true });
  else if(allDone) setOnboarding({ finished:true, entered:true });   /* Went through it but the three steps aren't complete: truly end, don't record a snooze */
  else setOnboarding({ finished:false, entered:false, snoozed:true }); /* Escaped / timed out: record a snooze only, prompt again next time */
  onbClose();
  if(typeof renderOnboardingBar === 'function'){ try{ renderOnboardingBar(); }catch(e){} }
  if(typeof renderDashV6 === 'function'){ try{ renderDashV6(); }catch(e){} }
  try{ document.dispatchEvent(new CustomEvent('hub:onboarding-done')); }catch(e){}
}
/* Clicking a step in the home prompt bar → reopen the corresponding onboarding step; ?onb=1 also goes through here */
function onbOpenSetup(step){
  _onbShownThisLoad = true;
  setOnboarding({ entered:true });
  _onbLastDir = 1;
  onbRenderSetup(Math.max(1, Math.min(ONB_TOTAL, Number(step) || 1)));
}

/* ===== Planned task → in-site navigation (migrated from plans.js on 9/24: the plans page removed the jump button, and the whole "today's tasks" row on the home page is clickable) =====
   Speaking question number parsing: bank N = order in the DATA.speaking array (starting at 1); "P1/P2 question N" = the Nth question in that part's list
   (excluding framework templates, consistent with the speaking page bank). autostart=1: the landing page starts the study timer immediately (approved by her on 9/24). */

/* 10/2 commit4: AI-generated tasks (item.module/action/params, same source as the plans.js PLAN_WL whitelist) → landing page.
   Placed in common because both the home page (index.js, which doesn't load plans.js) and the plans page need it: structured mapping takes priority over the
   planJumpInfo text guessing below.
   🔴 Fixed 10/13 (she reported "all today's task links go to the wrong page, clicking reading jumps to the vocabulary page"):
   items 6-8 on 10/11 had moved all four-section mock exams into bank.html (main tab "mock exam" + four sub-tabs reading/listening/writing/speaking),
   but this table was still on the old 10/2 mapping: practice/read and practice/listen both pointed to practice.html (the vocabulary page)
   → clicking reading and listening tasks jumped to the vocabulary page. Changed to distinguish by action:
     practice+read/listen/mock → bank.html (in-site reading/listening content exists only on the mock exam page)
     words (vocabulary review) → practice.html
   ⚠️ plans.js's PLAN_WL has keys with the same names, but that is the whitelist of "which tasks AI can generate", a different matter from the landing page;
     the two sides were always allowed to differ (words→practice.html is precedent), this change only corrects the read/listen destinations. */
const PLAN_GEN_PAGES = {
  practice:  { file:'bank.html',      label:'听读练习' },
  speaking:  { file:'speaking.html', label:'口语练习' },
  materials: { file:'materials.html', label:'口语素材' },
  writing:   { file:'writing.html',   label:'写作' },
  words:     { file:'practice.html',  label:'背单词' },
  corpus:    { file:'corpus.html',    label:'长难句' }
  /* Retired modules are no longer listed as jump targets: if AI still generates them, the task row is plain text and not clickable, avoiding dead links. */
};
function planGenJump(item){
  if(!item || !item.module) return null;
  /* 10/13: "vocabulary review" tasks under practice (AI sometimes expresses them as practice/review) should still go to the vocabulary page.
     Criterion: action is read/listen/mock and carries no words semantics → mock exam page; all other practice goes to the vocabulary page. */
  if(item.module === 'practice'){
    const act = String(item.action || '');
    const txt = String((item.params && item.params.text) || item.text || '');
    if(/read|listen|mock/i.test(act) && !/单词|词汇|词库/i.test(txt)){
      return { file: 'bank.html', open: '', label: '去模考' };
    }
    return { file: 'practice.html', open: '', label: '去背词' };
  }
  const g = PLAN_GEN_PAGES[item.module];
  if(!g) return null;
  let open = '';
  if(item.module === 'speaking' && item.params && item.params.qno){
    const s = bankAt(item.params.qno);
    if(s && s.id) open = s.id;
  }
  return { file: g.file, open: open, label: g.label };
}
function bankAt(n){
  const q = (DATA.speaking || [])[Number(n) - 1];
  return q || null;
}
function planJumpInfo(text){
  const t = String(text || '');
  /* 10/12 C-2 (she approved option A: only complete the regex coverage, add no new mechanism).
     The original regex recognized only five: speaking / vocabulary / writing / mistake notebook / materials; the ones she uses frequently — reading, listening, complex sentences (sentences),
     mock exams, review — all missed → manual/AI plain-text tasks couldn't be clicked (silent form: row not clickable).
     🔴 Order is priority, and both places must be arranged this way:
       ① "mock exam" must be checked **before** the per-subject practice pages — items 6-8 on 10/11 already moved all four-section mock exams into
          bank.html (main tab "mock exam" + four sub-tabs reading/listening/writing/speaking). If /writing|essay/ were matched first,
          "writing mock exam" would jump to writing.html (the old writing practice page) = wrong module,
          exactly the same lesson as the 10/5 retirement of "continue last time".
       ② "mock exam·reading/listening" must come before the generic "mock exam" — when a specific subject is present, let bank itself recognize the more precise sub-tab. */
  if(/模考|全套|一套题/.test(t)){
    if(/阅读/.test(t)) return { file: 'bank.html', open: '', label: '去模考·阅读' };
    if(/听力/.test(t)) return { file: 'bank.html', open: '', label: '去模考·听力' };
    if(/写作|作文/.test(t)) return { file: 'bank.html', open: '', label: '去模考·写作' };
    if(/口语/.test(t)) return { file: 'bank.html', open: '', label: '去模考·口语' };
    return { file: 'bank.html', open: '', label: '去模考' };
  }
  /* 10-23 she decided "delete the timer page, no need to build it" → timer/focus tasks fall into the "not clickable" branch (the home task row displays as plain text). */
  if(/口语/.test(t)){
    let m = t.match(/题库(\d+)/);
    if(m){
      const s = bankAt(m[1]);
      return { file: 'speaking.html', open: (s && s.id) || '', label: '去口语' + (s ? '（' + (s.titleEn || s.titleZh || '') + '）' : '') };
    }
    m = t.match(/P([12])\s*第(\d+)\s*题/);
    if(m){
      const list = (DATA.speaking || []).filter(x => x && x.type === ('P' + m[1]) && !x.framework && !/^sp_p[12]_\d+$/.test(x.id || ''));
      const s = list[Number(m[2]) - 1] || null;
      return { file: 'speaking.html', open: (s && s.id) || '', label: s ? ('去口语 ' + (s.titleEn || s.titleZh || '')) : '去口语' };
    }
    return { file: 'speaking.html', open: '', label: '去口语' };
  }
  if(/背单词|背词|词库|单词/.test(t)) return { file: 'practice.html', open: '', label: '去背词' };
  if(/阅读/.test(t)) return { file: 'bank.html', open: '', label: '去模考·阅读' };
  if(/听力/.test(t)) return { file: 'bank.html', open: '', label: '去模考·听力' };
  if(/写作|作文/.test(t)) return { file: 'writing.html', open: '', label: '去写作' };
  if(/素材|串题/.test(t)) return { file: 'materials.html', open: '', label: '去素材库' };
  if(/长难句|句子/.test(t)) return { file: 'corpus.html', open: '', label: '去长难句' };
  if(/回顾|轨迹|复盘/.test(t)) return { file: 'review.html', open: '', label: '去回顾' };
  return null;
}
/* Jump URL: include open to go directly to that question; always include autostart=1 → start the timer on landing */
function planJumpUrl(jmp){
  if(!jmp || !jmp.file) return '';
  return jmp.open
    ? (jmp.file + '?open=' + encodeURIComponent(jmp.open) + '&autostart=1')
    : (jmp.file + '?autostart=1');
}

/* ===== Automatic carry-over of today's plan (extracted from plans.js on 9/25 for shared use by the home page) =====
   A bug she found in testing on 9/25: tasks not finished yesterday were carried over to today only when the "plans" page was opened (the carry-over logic was originally
   attached only to plans.js's render) → the first time the home page was opened each day, "today's tasks" was always empty.
   Semantics exactly the same as the original implementation: only when "there is no plan object for today yet" copy over yesterday's unfinished entries
   (new id, done:false, carried:true, fromId pointing back to the original entry — cloud merge deduplicates by fromId, converging automatically across devices).
   If today's plan object already exists (including one emptied by deletion) → never write to disk, preventing "can't even delete it".
   10/2 commit4: AI-generated items (module/action/params/gen) are passed through as a whole — carried-over items still support one-click jump,
   and are still recognized as generated items when reordered; manual items lack these keys and behave exactly as before. */
function ensureTodayPlanCarried(){
  const t = todayKey();
  if((DATA.plans || []).some(p => p && p.date === t)) return false;
  const yp = (DATA.plans || []).find(p => p && p.date === addDays(t, -1));
  if(!yp || !Array.isArray(yp.items) || !yp.items.length) return false;
  const carried = yp.items.filter(i => i && !i.done);
  if(!carried.length) return false;
  DATA.plans.push({
    id: uid(), date: t, initialized: true,
    items: carried.map(i => {
      const row = { id: uid(), text: i.text, done: false, carried: true, fromId: i.id, updatedAt: Date.now() };
      if(i.module){ row.module = i.module; row.action = i.action; row.params = i.params || {}; row.gen = i.gen; }
      return row;
    })
  });
  try{ hubSave(); }catch(e){}
  return true;
}

/* ===== 10/2 commit4: "last opened today's plan" check-in (3 days away → plans page prompts to rearrange) =====
   Stored in settings.planLastOpen (YYYY-MM-DD), already registered in the field-level sync whitelist; only the first write on a new day hits disk and stamps
   _fieldTs (without a timestamp, the lesson from practiceCfg applies: timestamp 0 gets overwritten by stale cloud values). Returns the number of days since last open
   (first time/abnormal returns 0; caller decides whether to show the "plan expired" prompt). Called once each by the home page and the plans page, idempotent. */
function touchPlanOpen(){
  try{
    const s = DATA.settings;
    const t = todayKey();
    if(!s || s.planLastOpen === t) return 0;
    let gap = 0;
    if(s.planLastOpen){
      const diff = Math.round((new Date(t + 'T00:00:00') - new Date(s.planLastOpen + 'T00:00:00')) / 86400000);
      gap = diff > 0 ? diff : 0;
    }
    s.planLastOpen = t;
    s._fieldTs = s._fieldTs || {};
    s._fieldTs.planLastOpen = Date.now();
    hubSave();
    return gap;
  }catch(e){ return 0; }
}

/* ===== 10/2 commit4: programmatic soft navigation (clicking a task row goes directly to the study page) =====
   Uses the same softNavigate channel as clicking a sidebar link (highlight/overlay/history stack all identical); if the target isn't in PAGES (e.g.
   materials.html, not a main navigation page) or soft navigation fails, fall back to a full-page jump. href may carry a query (open/autostart). */
function hubSoftGo(href){
  try{
    const file = String(href || '').split('?')[0].split('#')[0] || 'home.html';
    const page = PAGES.find(p => p.file === file);
    if(!page || page.id === 'admin'){ location.href = href; return; }   // Self-contained panels don't use soft navigation
    if(typeof showHubLoader === 'function') showHubLoader();
    if(typeof updateActiveNav === 'function') updateActiveNav(file);
    softNavigate({ id:page.id, file:page.file, href:href }, false);
  }catch(e){ location.href = href; }
}
