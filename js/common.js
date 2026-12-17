/* Shared UI: nav injection, theme, Toast, common utilities */
/* 10-24 SW-3: ready() moved from common-shell.js (third root cause of the real bug "ready is not defined" reported by A3).
   It was originally defined in the 84KB common-shell.js, while 32 page scripts (bank/writing/speaking/plans/scores/vip/timer/index…) all use it
   → if that chunk failed, page scripts across the whole site went down together.
   common.js is the **first** shared chunk loaded on every page (defer runs strictly in document order; verified 19/19 pages load it before common-shell.js)
   → moving ready here guarantees it is defined first, and a failure in any single chunk no longer cascades site-wide. */
function ready(fn){ if(document.readyState !== 'loading') fn(); else document.addEventListener('DOMContentLoaded', fn); }
/* Unified teal linear SVG icons (replacing the original emoji), stroke=currentColor follows sidebar colors */
const ICON = {
  home:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/></svg>',
  timer:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>',
  plans:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="16" rx="2"/><path d="M3 9h18M8 2.5v4M16 2.5v4"/></svg>',
  practice:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6c-2-1.5-5-1.5-7 0v12c2-1.5 5-1.5 7 0 2-1.5 5-1.5 7 0V6c-2-1.5-5-1.5-7 0z"/><path d="M12 6v12"/></svg>',
  corpus:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14v-2a8 8 0 0116 0v2"/><rect x="2.5" y="13" width="4" height="7" rx="1.5"/><rect x="17.5" y="13" width="4" height="7" rx="1.5"/></svg>',
  words:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg>',
  /* 10/12 22:16 She pointed out the microphone/bubble were swapped: the microphone naturally belongs to speaking; mock exams use a "test paper" file icon */
  speaking:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/></svg>',
  mock:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h7l5 5v13H7V3z"/><path d="M14 3v5h5"/><path d="M10 12h6M10 16h6"/></svg>',
  writing:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L18.5 9.5l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>',
  review:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4v16h15"/><path d="M9 14v4M13 10v8M17 6v12"/></svg>',
  settings:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/></svg>',
  /* teacher (second batch of three-tier permissions, 10-22): person + plus — "the people in the managed list", shown only to admins */
  teacher:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M16 20v-1.6c0-2-1.7-3.6-3.8-3.6H6.8C4.7 14.8 3 16.4 3 18.4V20"/><circle cx="9.5" cy="8" r="3.4"/><path d="M17 11.5h4M19 9.5v4"/></svg>',
  /* admin (fifth batch 11-14 PERM-ENTRY-1): shield — "site admin console", shown only to root (panel_root) */
  admin:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 2.6v5.6c0 4.4-2.9 7.4-7 9-4.1-1.6-7-4.6-7-9V5.6z"/><path d="M9.2 12l2 2 3.6-3.8"/></svg>',
  /* vip: diamond icon stroke hardcoded gold (conversion entry must be visually distinct from study modules; CSS untouched to avoid a site-wide bump) */
  vip:'<svg viewBox="0 0 24 24" fill="none" stroke="#eab308" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M9.5 9L12 3l2.5 6M12 21L9.5 9M12 21l2.5-12"/></svg>',
  /* 10-22 She pointed out "the icons on the landing page and home page are both wrong": the site's sole brand mark = graduation cap
     (favicon.svg / the full PNG set in icons/ / sidebar brand slot / login page brand slot all use it).
     The top bar and landing page originally used a boxed "yǎ" (elegant) character → now unified to this graphic.
     ⚠️ Changing this means changing the brand graphic: favicon.svg and the PNGs under icons/ are **a separate copy**; when swapping the graphic, update both.
     ⚠️ Do not hardcode size: width/height=100% lets each of the three containers decide (sidebar 40px / top bar 24px / landing page 27px),
        naturally matching the favicon's ratio of "graphic occupies about 40% of the outer frame". */
  brand:'<svg viewBox="0 0 512 512" width="100%" height="100%" fill="none" style="display:block" aria-hidden="true" focusable="false"><g fill="#ffffff" stroke="#ffffff" stroke-width="38" stroke-linejoin="round" stroke-linecap="round"><path d="M256 136 L344 194 L256 252 L168 194 Z"/><path d="M160 304 L212 304 L256 362 L300 304 L352 304 L352 354 Q352 394 256 394 Q160 394 160 354 Z"/></g></svg>'
};

/* ⭐ 9/30: The study home page was renamed from index.html to home.html (root / is handed to the landing page).
   Soft navigation / sidebar highlight / deployment probe / fallback jump all follow this table; if you change the file name you must change this table first. */
const PAGES = [
  { id:'index',     file:'home.html',       icon:ICON.home,      name:'首页',       desc:'今日概览' },
  /* 🔴 On 10-23 she decided "drop the timer page, no need to build it" → all entries removed, but the **files are kept**:
     · timer.html is still needed by in-progress timer sessions for settlement/pause-resume (common-shell.js:336 floating bar stop)
     · tests/_probe_notimer_1022.cjs section [E] asserts timer.html still returns 200 (intentionally not deleted)
     · DATA.activeTimer storage and sync fields are all untouched (touching them means changing data logic)
     So hidden:true is added here — PAGES is kept (soft nav / direct access / probe still work),
     but no navigation list (PRIMARY_NAV / MORE_NAV / More panel / search / group pages / dock members) includes it. */
  { id:'timer',     file:'timer.html',     icon:ICON.timer,     name:'计时',   desc:'选模块开计时', hidden:true },
  { id:'plans',     file:'plans.html',     icon:ICON.plans,     name:'计划',   desc:'每日清单 + AI 排周' },
  { id:'practice',  file:'practice.html',  icon:ICON.practice,  name:'单词',       desc:'学习与管理你的单词' },
  // Three-in-one entry: complex sentences + mistakes + dictation (merged from the former listening corpus + word/sentence errorbook)
  { id:'corpus',    file:'corpus.html',    icon:ICON.corpus,    name:'句子', desc:'长难句 · 错题 · 听写' },
  { id:'speaking',  file:'speaking.html',  icon:ICON.speaking,  name:'口语', desc:'题库 + AI 串题' },
  /* 10-22 She requested: the old "sentence pattern level-up" engine (including the standalone page pattern-drill.html, js/pattern-drill.js,
     data/patterns.json, and #pdView on the speaking page) be deleted entirely — the feature had never been linked to her sentence website.
     The speaking page's "coach" tab is now taken over by the AI coach (coach.js); sentence drills (sentence-drill.js) and scene drills
     (scene-drill.js) are separate things and are unaffected. The old comment here (standalone direct-access page kept) is thereby void. */
  { id:'writing',   file:'writing.html',   icon:ICON.writing,   name:'写作',       desc:'模板 + AI 评分' },
  // 10/11: question bank → "Mock Exam" major tab (she decided: all four-section mock exams are completed here)
  /* 🔴 NAV-RENAME-2 (10-28, she decided around 13:0x): change "Practice" to "Question Bank".
     History: this slot was changed from "Mock Exam" to "Practice" by NAV-RENAME-1 on 10/27; she was still unsatisfied → now "Question Bank".
     ⚠️ Change only `name` (display name of the top-bar tab / sidebar / secondary menu / search results):
        leave `id:'bank'`, `file:'bank.html'`, and that 'bank' in PRIMARY_NAV alone — routing and highlighting all depend on them.
        Changing id or file would make bank.html an orphan page (soft navigation cannot find a matching entry). */
  { id:'bank',      file:'bank.html',      icon:ICON.mock,      name:'机经',       desc:'阅读 · 听力' },
  { id:'review',    file:'review.html',    icon:ICON.review,    name:'回顾',       desc:'模考成绩 + 学习轨迹' },
  { id:'vip',       file:'vip.html',       icon:ICON.vip,       name:'会员',       desc:'轻量不限用 + 重度额度' },
  { id:'settings',  file:'settings.html',  icon:ICON.settings,  name:'设置',       desc:'同步 / AI / 数据' },
  /* 10/4 18:42 She decided "I just want one whole interface": three group pages (real pages, not pop-up overlays).
     The id must match the file name (soft navigation looks for the main script at js/{id}.js) → group pages share js/hubgroup.js,
     so PAGES explicitly declares hubScript:'hubgroup' for them, handled by the special case in the soft-navigation section. */
  { id:'plans-hub', file:'plans-hub.html', icon:ICON.plans,     name:'计划组', desc:'计划 + 计时' },
  { id:'study',     file:'study.html',     icon:ICON.practice,  name:'学习组', desc:'单词 · 口语 · 写作 · 句子' },
  { id:'me',        file:'me.html',        icon:ICON.settings,  name:'我的组', desc:'回顾 · 会员 · 设置' },
  /* 2026-10-22 second batch of three-tier permissions: teacher-side "student data" (read-only view of bound students).
     ⚠️ Registering here = soft navigation finds js/teacher.js by id and search/group-page cards can find it;
        but it is **not in PRIMARY_NAV / MORE_NAV** → whether it appears in the sidebar is decided by role (see end of injectNav).
     Iron rule: never promise in any entry copy that "teachers can edit student data" — the whole page is read-only. */
  { id:'teacher',   file:'teacher.html',   icon:ICON.teacher,  name:'学生数据', desc:'绑定学生的学情（只读）' },
  /* 11-14 fifth batch PERM-ENTRY-1: the site admin panel (admin.html) registered in PAGES per the rules.
     ⚠️ admin.html ships its own styles, does not load common.js, and has no <main> required by soft nav —
     this registration only serves entry rendering (pageById('admin')) and site search (ssMatchPages);
     every link to it must do a full page load; soft navigation/prefetch/back are all explicitly skipped (common-shell.js / common.js).
     Like teacher, it does not enter PRIMARY_NAV / MORE_NAV: sidebar visibility is decided by role (see end of injectNav). */
  { id:'admin',     file:'admin.html',     icon:ICON.admin,    name:'站长面板', desc:'权限配置 · 用户 · 留痕' },
  /* W-UI-1 (10-25) announcement page: soft navigation finds js/announce.js by id, plus the direct-link target of the announcement bar's "Go take a look".
     ⚠️ Not in PRIMARY_NAV / MORE_NAV (mature sites never put announcements in primary nav, see the announcement section comment below);
     three entries = announcement bar "Go take a look" · message center "All messages" · one line in Settings "Changelog". */
  { id:'announce',  file:'announce.html',  icon:ICON.writing,  name:'公告',     desc:'站点更新日志' },
  /* W-UI-1 (10-26) help page: three FAQ groups (account & membership / study features / data & sync).
     Not in primary nav; two entries = the "Help" line in Settings + bottom of the message center (spec §4). */
  { id:'help',      file:'help.html',      icon:ICON.writing,  name:'帮助',     desc:'常见问题' }
];

/* Favorites page (⭐) — shared by sidebar "Frequent" and home page "Quick Access", always in sync.
     First-time users get default items so the entry is not empty.
     10-21 22:4x: she decided "drop the timer entirely" → timer removed from default favorites (only affects prefetch, not any visible entry). */
const DEFAULT_FAV = ['practice','speaking'];
function favPageIds(){
  const f = DATA.settings && DATA.settings.fav;
  return (f && f.length) ? f : DEFAULT_FAV.slice();
}

/* v5: everything flattened after simplification, no collapsible groups (home → review is first-level; Settings sits below the divider)
   10/12 22:16 she decided to reorder "mock exams first" (before: timer/plans, two tools, came before content modules = tools overshadowing the main course):
   mock exams (the site's largest asset, 415 real questions + the "practice your first question in 30 seconds" landing) → speaking/writing (core AI selling points) →
   vocabulary (daily habit) → sentences → plans/timer (tools put back in place) → review. Below the divider unchanged.
   🔴 10-21 22:4x she decided "drop the timer entirely": every study module **starts timing automatically on open**,
      so the manual "pick a module and start the timer" entry has no reason to exist → 'timer' removed from PRIMARY_NAV.
     ⚠️ **Only remove the entry, not the feature**: the timer.html file, DATA.activeTimer, the sidebar timer badge,
         the floating bar's "End and save", and each module's auto-timing engine all remain (removing the page would leave in-progress sessions unable to settle). */
/* 🔴 10-23 T-014 she decided: "Review" is promoted from "More" to a first-level entry (on par with vocabulary/sentences/plans), placed after "Plans". */
const PRIMARY_NAV = ['index','bank','speaking','writing','practice','corpus','plans','review'];
/* ⭐ 10-22 she decided (design/116 decision ②): group pages are not among the top bar's 8 pills; switching to them directly leaves "nothing highlighted",
   which looks like there is no current location → highlight by ownership: study group→vocabulary, plans group→plans, mine group→settings.
   The student data page is deliberately unmapped (it has an independent identity and belongs to no study module).
   ⚠️ Top-bar rendering (topBarHtml) and soft-nav highlighting (updateActiveNav) must share this one map,
      otherwise inconsistencies like "click in and A lights up, go back and something else lights up" are bound to recur. */
const CAP_ACTIVE = { 'plans-hub.html':'plans.html', 'study.html':'practice.html', 'me.html':'settings.html' };
function capActiveFile(file){ return CAP_ACTIVE[file] || file; }
/* 10/1 paid plan: vip goes first below the divider (sales entry visible but not crowding study nav; she can adjust the position after seeing it) */
/* 10-23 T-014: after Review was promoted, it is not listed in the sidebar either (covered by the first-level entry); retired pages stay off the list.
   ⚠️ MORE_NAV is now the data source of the top-bar "More" panel; the two sides must stay consistent. */
const MORE_NAV    = ['vip','settings'];

/* ==================== W-UI-1 (10-25) update announcements ====================
   Form: a thin 34px strip at the top of every page (below the 44px top bar), zero learning curve for users.
   Basis: Duolingo / Shanbay / Aitingxie / TabaoDanci **all lack a conspicuous first-level "update announcement" entry**,
   the mature-site pattern is "a thin banner at top + one line in settings"; the announcement board of a cram-school site is a content-site play, not for a tool site.
   Data: data/announce.json (static) — she adds announcements by editing only this file, no code changes.
   Read state: localStorage.hub_anc_read (shared by the announcement bar / message center / announcement page).
   ⚠️ Not in PRIMARY_NAV / MORE_NAV (mature sites never put it in primary nav). */
/* ⚠️ Use var, not const/let: soft navigation re-runs page scripts file by file via window.eval; const/let declared inside eval live only in that eval's lexical scope
   → a neighboring file sees undefined (proven by 10-23 T-009).
   The shared shell is on the "exclusion list" and is not re-run, but keeping one convention avoids stepping on this later. */
var ANC_URL = 'data/announce.json';
var ANC_READ_KEY = 'hub_anc_read';
/* 🔴 CLS-1 (10-26): keep another local copy of the "announcement list" so we can decide whether to mount the announcement bar **before the first frame**.
   Why a local copy is mandatory: the announcement bar is a 34px strip directly under body, inserted only when the network returns → it pushes <main> down 34px
   = a fully visible layout shift (measured desktop 0.023 / mobile 0.040). With a local list, we can decide synchronously at startup,
   and mounting/unmounting lands inside the window where "main is not yet visible" (see common-shell.js _bootMainVisible and the release gate). */
var ANC_STORE_KEY = 'hub_anc_items_v1';
var _ancCache = null;              // fetch the json only once per session (soft navigation page changes do not repeat the request)
var _ancFetch = null;              // network request for this page lifecycle (for calibration)
function ancStore(j){
  try{ localStorage.setItem(ANC_STORE_KEY, JSON.stringify(j)); }catch(e){}
}
/* Synchronously consume the local list (return null if absent, fall back to network) */
function ancHydrate(){
  if(_ancCache) return _ancCache;
  try{
    const raw = localStorage.getItem(ANC_STORE_KEY);
    if(raw){
      const j = JSON.parse(raw);
      if(j && Array.isArray(j.items)) _ancCache = j;
    }
  }catch(e){}
  return _ancCache;
}
function ancReadSet(){
  try{ return new Set(JSON.parse(localStorage.getItem(ANC_READ_KEY) || '[]')); }catch(e){ return new Set(); }
}
function ancMarkRead(ids){
  try{
    const s = ancReadSet();
    (ids || []).forEach(id => s.add(id));
    localStorage.setItem(ANC_READ_KEY, JSON.stringify(Array.from(s)));
  }catch(e){}
  if(typeof ancEnsure === 'function') ancEnsure();
  if(typeof hubRefreshBell === 'function') hubRefreshBell();   // message red dot and announcement read state share the same source
}
/* Definition of "new": published within 7 days counts as new (for NEW corners on list pages; already-read items are never marked) */
function ancFresh(a){
  try{
    const d = new Date(String(a && a.date || '') + 'T00:00:00');
    if(isNaN(d.getTime())) return false;
    return (Date.now() - d.getTime()) < 7 * 864e5;
  }catch(e){ return false; }
}
function ancLoad(){
  /* Semantics unchanged from before: only one network request per page load (soft navigation page changes do not repeat); only one difference —
     synchronously read the local list first, so the **caller in the same tick** can decide whether to mount (without waiting for the network). */
  if(_ancFetch) return _ancFetch;
  ancHydrate();
  /* Use the **bare path** with no ?v=: this path is already in sw.js's PRECORE (available from cache on the first frame of the first visit),
     and follows stale-while-revalidate — after she edits the json, returning users automatically get the new version on their second visit,
     with no need to bump sw.js's cache number on every announcement edit. Adding a query would make precache never hit. */
  _ancFetch = fetch(ANC_URL, { cache: 'no-cache' })
    .then(r => r.ok ? r.json() : null)
    .then(j => { _ancCache = (j && Array.isArray(j.items)) ? j : { items: [] }; ancStore(_ancCache); return _ancCache; })
    .catch(() => { if(!_ancCache) _ancCache = { items: [] }; return _ancCache; });
  return _ancFetch;
}
/* For the startup release gate: whether the network copy is in place (failure also counts as in place — startup must never be blocked on the network) */
function ancSettled(){
  return _ancFetch || Promise.resolve(_ancCache || { items: [] });
}
/* P0 banner A finalized (11-12 she approved "go with the recommendation across all options"):
   the site-wide "vocabulary page redesign is live" developer broadcast strip at the top of every page is removed completely, no announcement bar at the top at all,
   zero height, zero maintenance; anything to broadcast goes to the announcement page / changelog (announcement data untouched, list still displays).
   The old tradeoff of "only the latest unread announcement in the bar" is in git history; now this always returns "no item to display",
   so ancEnsure always takes the existing clearing branch — exactly the path every "all announcements read" user has been running, zero new logic.
   Only the top banner is disabled: announcement data ancLoad and _ancCache, the bell red dot hubUnreadCount, the announcement page list,
   read state ancMarkRead, navigation hubMsgGo, and the disabled rendering pieces ancBarHtml and ancBindBar below
   are all kept as-is, not deleted or changed, to avoid disturbing the existing reference surface of shared scripts on 22 pages. */
function ancPending(){
  return null;
}
/* ANN-1 (10-26): lighter announcement bar — tag pill replaced by a 6px dot, all colors/sizes left to CSS .dot / .anc.
   She reviewed the mockup around 19:4x (design/_mockup-noticebar-lightweight-2026-10-26.html) and approved a 1:1 reproduction of option B:
     · remove <span class="tag">New</span> / the "Maintenance" pill (that pill was more eye-catching than the body text)
     · add <span class="dot" aria-hidden="true"> (pure decoration, screen readers ignore it)
     · background/font size/height all live in css/common.css's .anc; no styles written here anymore
   ⚠️ Class name changed from light to notice: everything with kind !== 'feature' counts as notice (maintenance/notice),
      dot turns amber, background stays light gray. Old data with missing kind also goes to notice, no louder than before. */
function ancBarHtml(a){
  const notice = a.kind !== 'feature';
  return '<div class="anc' + (notice ? ' notice' : '') + '" id="hubAncBar">'
    + '<span class="dot" aria-hidden="true"></span>'
    + '<span class="tx"><b>' + escapeHtml(a.title || '') + '</b> · ' + escapeHtml(a.summary || '') + '</span>'
    + '<a href="announce.html#' + encodeURIComponent(a.id) + '" id="hubAncGo">去看看 ›</a>'
    + '<button class="x" type="button" id="hubAncX" title="关闭" aria-label="不再显示这条公告">✕</button>'
    + '</div>';
}
/* Mount/unmount the announcement bar: mount point = right after .hub-topbar (direct child of body, sticky below 44px).
   🔴 When there is nothing unread, render nothing (no placeholder) — this is acceptance point ① of the design. */
function ancEnsure(){
  if(typeof ancLoad !== 'function') return;
  const wantsTop = document.body.getAttribute('data-shell') === 'top';
  const host = document.getElementById('ancBarHost');
  const a = ancPending();
  /* CLS-1: with a local list → the "mount / don't mount" decision at this moment is final, the startup mask need not wait for the network;
     without → common-shell's release gate waits for ancSettled (at most 900ms), landing the insertion inside the "main invisible" window */
  try{ window.__hubAncDecided = !!_ancCache; }catch(e){}
  if(!wantsTop || !a){
    if(host) host.innerHTML = '';
    return;
  }
  const bar = document.getElementById('hubAncBar');
  const want = ancBarHtml(a);
  /* Idempotent: do not redraw if content is unchanged (soft navigation calls injectNav on every page; redraw would bring back a bar the user just dismissed with ✕) */
  if(bar && bar.parentNode){
    if(bar.getAttribute('data-anc-id') !== a.id){
      bar.outerHTML = want.replace('id="hubAncBar"', 'id="hubAncBar" data-anc-id="' + escapeHtml(a.id) + '"');
      ancBindBar();
    }
    return;
  }
  let wrap = host;
  if(!wrap){
    wrap = document.createElement('div');
    wrap.id = 'ancBarHost';
    const nav = document.getElementById('mainNav');
    if(nav && nav.parentNode) nav.parentNode.insertBefore(wrap, nav.nextSibling);
    else document.body.insertBefore(wrap, document.body.firstChild);
  }
  wrap.innerHTML = want.replace('id="hubAncBar"', 'id="hubAncBar" data-anc-id="' + escapeHtml(a.id) + '"');
  ancBindBar();
}
function ancBindBar(){
  const bar = document.getElementById('hubAncBar');
  if(!bar || bar.__bound) return;
  bar.__bound = true;
  const id = bar.getAttribute('data-anc-id') || '';
  const x = document.getElementById('hubAncX');
  if(x) x.addEventListener('click', function(){ ancMarkRead([id]); });
  const go = document.getElementById('hubAncGo');
  if(go) go.addEventListener('click', function(ev){
    ev.preventDefault();
    ancMarkRead([id]);
    /* Already on the announcement page → do not switch pages, just have this page open the detail (announce.js's ancOpen) */
    if((location.pathname.split('/').pop() || '') === 'announce.html'
       && typeof window.ancOpen === 'function'){
      window.ancOpen(id);
      return;
    }
    /* 🔴 Cannot rely on <a href="announce.html#id"> through soft navigation: the url returned by hubLinkTarget
       drops the #hash (common-shell.js:429), so after landing the hash is gone → only the list shows, no detail
       (leftover from batch 1, fixed in this batch). hubMsgGo = add the hash back after soft navigation lands. */
    hubMsgGo('announce.html#' + encodeURIComponent(id));
  });
}

/* Navigation for messages/announcements: in-site pages use soft navigation (consistent with other top-bar entries), re-add #hash after landing for hashed targets. */
function hubMsgGo(href){
  const hashPart = href.split('#')[1] || '';
  const url = href.split('#')[0];
  const file = url.split('?')[0].split('/').pop();
  const page = (typeof PAGES !== 'undefined') ? PAGES.find(p => p.file === file) : null;
  if(page && page.id !== 'admin' && typeof softNavigate === 'function'){
    try{
      const r = softNavigate({ id:page.id, file:page.file, href:page.file, url:url }, false);
      Promise.resolve(r).then(function(){
        if(hashPart){ try{ location.hash = hashPart; }catch(e){ location.href = href; } }
      }).catch(function(){ location.href = href; });
      return;
    }catch(e){ /* Falls through to the full-page jump below */ }
  }
  location.href = href;
}

/* ==================== W-UI-1 (10-26) message center (bell + dropdown) ====================
   Design spec §3. Three types of messages are **all computed locally, zero endpoints**:
     · Announcements → unread ones in data/announce.json (read key hub_anc_read shared with the announcement bar)
     · Membership expiry → local membership state with ≤3 days remaining (expire comes from the cache of the existing membership check, see common-sync.js
                  hubVipExpireCached — no new request; if there is no cache this item is not shown and appears naturally after the next check)
     · Study reminder → today's wrong words > 0 or no study yet today
   Read state uses different keys by type: announcements use hub_anc_read; membership/study reminders store no read state (recomputed each page visit from current state,
   expiring naturally — spec §3.2 hard requirement).
   Mount point = left of the avatar in the top bar (spec §3.1), not in any navigation list. */
var MSG_VIP_LEFT = 3;          // only remind when membership has ≤3 days left
function hubBellHtml(){
  return '<span class="bell" id="tbBellBtn" title="消息" aria-label="消息" role="button" tabindex="0" aria-haspopup="true" aria-expanded="false" aria-controls="tbBellPop">'
    + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>'
    + '<span class="dot" id="tbBellDot" hidden></span>'
    + '</span>'
    + '<div class="pop" id="tbBellPop" hidden></div>';
}
/* Wrong-word count: custom word bank = all buckets of DATA.dailyWrong (bucketed by date); official word bank = all buckets of wrong
   in each bank in the separate localStorage ielts_hub_obank_v1 (bucketed by date); dedupe and take union size.
   WRONGBOOK-HISTORY-1: originally only [today]'s bucket was read, so historical wrong words were all missed the next day and the top-bar red dot went to zero;
   changed to aggregate all date buckets, same convention as wrongData() in wb-tabs.js. Read-only, no writes, no scoring touched.
   The top bar is present on 19 pages and cannot call the practice-page-only wbTodayWrongEns(). */
function hubWrongCount(){
  const ids = new Set();
  try{
    const dw = (DATA && DATA.dailyWrong) || {};
    Object.keys(dw).forEach(day => {
      (Array.isArray(dw[day]) ? dw[day] : []).forEach(k => {
        const s = String(k||'').trim().toLowerCase(); if(s) ids.add(s);
      });
    });
  }catch(e){}
  try{
    const ob = JSON.parse(localStorage.getItem('ielts_hub_obank_v1') || 'null');
    if(ob && ob.banks){
      Object.keys(ob.banks).forEach(id => {
        const byDay = (ob.banks[id] && ob.banks[id].wrong) || {};
        Object.keys(byDay).forEach(day => {
          (Array.isArray(byDay[day]) ? byDay[day] : []).forEach(k => {
            const s = String(k||'').trim().toLowerCase(); if(s) ids.add(s);
          });
        });
      });
    }
  }catch(e){}
  return ids.size;
}
/* ── MSG-DISMISS-1 (10-26): false "haven't studied today" report ────────────────────────────────
   In her screenshot "Plan 5/5 items" and "Haven't studied today" appeared together, self-contradictory. Root cause: this function only recognized
   sessions in DATA.sessions with today's durationSec>0, but **checking off plan tasks and learning words do not write such sessions**
   (sessions are written by the timer / test submission) → even with all plans done it still judged "not studied".
   Fix: broaden to any of three sources counting as studied (mature-site convention: any study trace that day means no nudge).
   🔴 Only relax the **judgment**; do not touch any write side — session writing, timer, and test submission logic are all off-limits. */
var HUB_MSG_DISMISS_KEY = 'hub_msg_dismiss';
function hubDismissMap(){
  try{
    var v = JSON.parse(localStorage.getItem(HUB_MSG_DISMISS_KEY) || '{}');
    return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
  }catch(e){ return {}; }     // broken key → treat as empty object — never throw and crash the message center
}
function hubDismissed(kind){
  var m = hubDismissMap();
  return m[kind] === todayKey();     // only block "today", auto-recovers tomorrow (study nudges are by day anyway)
}
function hubMsgDismiss(kinds){
  try{
    var m = hubDismissMap();
    var t = todayKey();
    (kinds || []).forEach(function(k){ m[k] = t; });
    localStorage.setItem(HUB_MSG_DISMISS_KEY, JSON.stringify(m));
  }catch(e){}
  if(typeof hubRefreshBell === 'function') hubRefreshBell();
  if(typeof hubRenderPop === 'function'){
    try{ hubRenderPop(); }catch(e){}
  }
}
/* Does today's plan have any "completed" item (source 2).
   updatedAt is a millisecond timestamp; when converting it to a date, assemble it in the **local time zone** (do not use toISOString, which is UTC,
   and would be off by a whole day between 00:00 and 08:00 Beijing time — an old pitfall recorded in HANDOFF). */
function hubPlanDoneToday(){
  try{
    var t = todayKey();
    var pad = function(n){ return String(n).padStart(2, '0'); };
    var plans = (DATA && DATA.plans) || [];
    for(var i = 0; i < plans.length; i++){
      var p = plans[i];
      if(!p || !Array.isArray(p.items) || !p.items.length) continue;
      var dateStr = p.date || '';
      if(!dateStr && p.updatedAt){
        var d = new Date(p.updatedAt);
        if(!isNaN(d.getTime())) dateStr = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
      }
      if(dateStr !== t) continue;
      if(p.items.some(function(it){ return it && it.done; })) return true;
    }
  }catch(e){}
  return false;
}
/* Whether any words were studied today (source 3): reuse the entries in sessions with type==='word' on the same day; do not create a new data source. */
function hubWordTouchedToday(){
  try{
    var t = todayKey();
    return (DATA.sessions || []).some(function(x){ return x && x.date === t && x.type === 'word'; });
  }catch(e){ return false; }
}
function hubStudiedToday(){
  const t = todayKey();
  /* Source ①: sessions with a duration (original judgment, not a single line changed) */
  if((DATA.sessions || []).some(x => x && x.date === t && (x.durationSec || 0) > 0)) return true;
  /* Source ②: today's plan has a completed item  ·  Source ③: words studied today */
  if(hubPlanDoneToday()) return true;
  if(hubWordTouchedToday()) return true;
  return false;
}
/* Three kinds of messages (each {kind, icon, title, sub, time, href, unread}) */
function hubMsgs(){
  const out = [];
  const read = ancReadSet();
  const j = _ancCache;
  ((j && j.items) || []).forEach(a => {
    if(!a || !a.id || read.has(a.id)) return;
    out.push({ kind:'a', icon:'star', title:a.title || '', sub:a.summary || '',
      time:String(a.date || ''), href:'announce.html#' + encodeURIComponent(a.id), ancId:a.id, unread:true });
  });
  const exp = (typeof hubVipExpireCached === 'function') ? hubVipExpireCached() : null;
  if(exp){
    const PERM = typeof exp === 'number' && exp >= 4102444800000;
    if(!PERM){
      const d = (typeof exp === 'number') ? new Date(exp) : new Date(String(exp) + 'T00:00:00');
      const left = Math.ceil((d.getTime() - Date.now()) / 864e5);
      if(left > 0 && left <= MSG_VIP_LEFT){
        out.push({ kind:'b', icon:'clock', title:'会员还有 ' + left + ' 天到期',
          sub:'续一档接着用，或让它自然过期', time:'', href:'vip.html', unread:true });
      }
    }
  }
  const wn = hubWrongCount();
  if(wn > 0){
    /* MSG-DISMISS-1: wrong-word reminders support "don't mention it again today" */
    if(!hubDismissed('wrong')){
      out.push({ kind:'c', icon:'book', title: wn + ' 个错词该复习了',
        sub:'错词本里攒着，一键重练不占今日配额', time:'', href:'practice.html', unread:true });
    }
  } else if(!hubStudiedToday()){
    if(!hubDismissed('study')){
      out.push({ kind:'c', icon:'book', title:'今天还没学习', sub:'从首页挑一件事开始，学一会儿就算数', time:'', href:'home.html', unread:true });
    }
  }
  return out;
}
function hubMsgIcon(name){
  if(name === 'clock') return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  if(name === 'book') return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>';
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2 2 8l10 5 10-5-10-5Z"/><path d="M6 12v5c0 1.5 3 3 6 3s6-1.5 6-3v-5"/></svg>';
}
function hubUnreadCount(){
  const read = ancReadSet();
  let n = 0;
  (( _ancCache && _ancCache.items) || []).forEach(a => { if(a && a.id && !read.has(a.id)) n++; });
  return n + hubMsgs().filter(m => m.kind !== 'a').length;
}
/* Red dot: shown only when unread > 0, >99 shows 99+ (spec §3.1).
   🔴 The announcement json is fetched asynchronously → refresh it every time ancLoad completes, otherwise the first-screen red-dot count undercounts announcements. */
function hubRefreshBell(){
  const dot = document.getElementById('tbBellDot');
  if(!dot) return;
  const n = hubUnreadCount();
  if(n > 0){
    dot.hidden = false;
    dot.textContent = n > 99 ? '99+' : String(n);
  } else {
    dot.hidden = true;
    dot.textContent = '';
  }
}
function hubRenderPop(){
  const pop = document.getElementById('tbBellPop');
  if(!pop) return;
  const msgs = hubMsgs();
  pop.innerHTML =
    '<div class="pop-h"><span class="t">消息</span><button class="all" type="button" id="tbBellAll">全部已读</button></div>'
    + '<div class="pop-b">'
    + (msgs.length ? msgs.map(function(m){
        return '<button class="mi ' + m.kind + '" type="button" data-msg-href="' + escapeHtml(m.href) + '">'
          + '<span class="ic">' + hubMsgIcon(m.icon) + '</span>'
          + '<span class="bd"><span class="t">' + escapeHtml(m.title) + '</span>'
          + '<span class="m">' + escapeHtml(m.sub) + '</span>'
          + (m.time ? '<span class="d">' + escapeHtml(m.time) + '</span>' : '')
          + '</span><span class="nv" aria-hidden="true"></span></button>';
      }).join('') : '<div class="pop-empty">没有新消息。</div>')
    + '</div>'
    + '<div class="pop-f"><span>仅保留最近 30 天 · 已读不留红点</span><a href="announce.html?tab=msg">全部消息 ›</a></div>';
}
function hubBellClose(){
  const pop = document.getElementById('tbBellPop');
  const btn = document.getElementById('tbBellBtn');
  if(pop && !pop.hidden){ pop.hidden = true; }
  if(btn) btn.setAttribute('aria-expanded', 'false');
}
function hubBindBell(){
  const btn = document.getElementById('tbBellBtn');
  const pop = document.getElementById('tbBellPop');
  if(!btn || !pop || btn.__bound) return;      // put the idempotency marker on the element (soft navigation rebuilds it as a new node)
  btn.__bound = true;
  btn.addEventListener('click', function(e){
    e.stopPropagation();
    const open = pop.hidden;
    if(open){ hubRenderPop(); }
    pop.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  btn.addEventListener('keydown', function(e){
    if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); btn.click(); }
  });
  /* Collapse when clicking elsewhere (document-level delegation, same as the avatar menu; idempotency via a window flag) */
  if(!window.__hubBellDocBound){
    window.__hubBellDocBound = true;
    document.addEventListener('click', function(e){
      const pop2 = document.getElementById('tbBellPop');
      if(!pop2 || pop2.hidden) return;
      if(e.target.closest && (e.target.closest('#tbBellPop') || e.target.closest('#tbBellBtn'))) return;
      hubBellClose();
    });
  }
  pop.addEventListener('click', function(e){
    const all = e.target.closest && e.target.closest('#tbBellAll');
    if(all){
      /* Mark all as read = clear announcements + snooze the study/wrong-word two types **for today** (MSG-DISMISS-1, 10-26).
         Why the change: originally only announcements were cleared, while "haven't studied today" and "N wrong words to review" were recomputed from current state,
         so the red dot immediately came back after clicking "Mark all read" → her experience was "can't clear it no matter what" (she reported it with a screenshot around 18:4x).
         Convention = mature-site reminder snooze until tomorrow (same as Notion/Duolingo): no more mentions today, automatic recovery tomorrow.
         Membership-expiry reminders are **not included in the snooze** — they are themselves state-computed and should not be wiped away by "already read". */
      ancMarkRead(((_ancCache && _ancCache.items) || []).map(a => a.id));
      hubMsgDismiss(['study', 'wrong']);
      hubBellClose();
      return;
    }
    const item = e.target.closest && e.target.closest('[data-msg-href]');
    if(item){
      const href = item.getAttribute('data-msg-href') || '';
      const ancId = decodeURIComponent((href.split('#')[1] || ''));
      if(ancId) ancMarkRead([ancId]);
      hubBellClose();
      /* 🔴 Use button + hubMsgGo, not <a>: soft navigation delegation drops the #hash (see ancBindBar comment) */
      if(href) hubMsgGo(href);
    }
  });
  hubRefreshBell();
}


// Bottom Tab label override: practice is "Words" on the site, but the prototype/acceptance confirmed "Word Recitation"; align it separately (do not change PAGES, to avoid affecting the desktop sidebar)

/* 🔴 The unified gate for the 10-23 "drop the timer page" decision: pages with hidden:true are excluded from every navigation list.
   Only the render layer is filtered; PAGES itself is kept (soft navigation to a hidden page still works — in-progress timer sessions need to jump to timer.html to settle). */
function isNavHidden(p){ return !!(p && p.hidden); }

/* ===== design/113A3a landing batch: home.html-specific top bar (pill nav + A3b search box)=====
   Landing order (she decided on 10-21 "do this first"): home page + top-bar pills first, then swap the shell on each subpage one by one →
   this branch runs only when current==='home.html'; other pages still render the original sidebar (not a single line changed).
   Cross-boundary soft navigation (home↔other pages) triggers injectNav via common-shell.js softNavigate to rebuild and swap the shell.
   Top-bar styles live only in css/p/home.css (home only in this batch; move them up to common.css when other pages swap shells).
   The search box reuses the sidebar's AI smart search (same ids: #sideSearch/#ssPanel/#ssList + bindSideSearch),
   zero behavioral divergence; A3b's shape differences exist only in CSS (186px compact box + Ctrl K badge). */
/* ===== T-001 top-bar submenu (10-23 · per `plan\T-001-top-bar-submenu-v2`) =====
   Dropdown only; the visual treatment of primary tabs is untouched in this batch (switching to an underline style = work assignment list, batch 2, items 2-3).
   Home / Words / Review have no secondary level (plan §4: the Words page has no ready-made sections; defer to batch 2).
   sub value = an existing section-switch key on the target page, mapped 1:1 to that page's own data-*; **do not invent new sections**:
     bank    → #mockTabs data-mtab: reading / listening / writing / speaking
     speaking→ #tabs data-type: BANK / PRACTICE / MAT
     writing → #writeTabs data-tab: tpl / bank / score
     corpus  → #wordTabs data-sub: ls / eb / dict
     plans   → #planTabs data-ptab: today / plan / history
   ⚠️ The plan says "Sentences now only has complex sentences / dictation" — code is the source of truth here:
      corpus.html's #wordTabs still has three items (complex sentences ls / error book eb / dictation dict);
      what is kept here are the three practice tabs for corpus, unrelated to the Writing page's review area. */
const TB_SUB = {
  bank:     [['阅读','reading'], ['听力','listening']],
  speaking: [['题库','BANK'], ['陪练','PRACTICE'], ['素材','MAT']],
  writing:  [['模板','tpl'], ['语料','bank'], ['评分','score']],
  corpus:   [['长难句','ls'], ['错题','eb'], ['听写','dict']],
  /* P-1 (10-24): the page has already merged its sections into Today / Past (Planning folded into Today, History renamed Past),
     and the top-bar submenu must follow — otherwise the desktop dropdown still shows the three old items. Runtime compatibility for the old plan/history values
     is covered by PLAN_TAB_ALIAS at js/plans.js:351; this code only controls what the menu displays. */
  plans:    [['今天','today'], ['本周','week'], ['往日','past']],
  /* 10-23, she said: "Delete all the pill tab buttons, and remember to add the dropdown for the Review page later":
     these two pages originally had no secondary level (what plan §4 said — "Words/Review have no sections" — was true at the time;
     their section controls don't use the pill-tabs id scheme), but what she wanted was **all pill tabs on all pages removed**.
     Once removed, the top-bar submenu has to take their place, otherwise desktop has no way to switch sections. The sub value is each page's own switch key. */
  /* WORDBOOK-HOME-1 (11-06, requested by her): remove the two hover subitems Learn / Word Bank under Words;
     clicking that tab now goes straight to the new bookshelf home; the landed state is handled by js/practice.js defaulting to bank. */
  /* R-1 batch 1 (10-24, approved by her at 00:3x): four items → two, merged with the Review page redesign.
     ⚠️ Runtime compatibility for the old values breakdown / overall / speaking belongs to **A2 batch 2** (inline page script);
        this batch does not touch it — one item per commit, don't step on others' work; see implementation guide §3.
        After this batch ships, clicking Scores on desktop will land on the old Mock Exam section first (content is still there, just not merged);
        the final shape only arrives when A2 batch 2 is done. */
  review:   [['成绩','score'], ['轨迹','record']]
};
/* Cross-page handoff for sub: during soft navigation, location.search only becomes the new value after pushState (see the
   senttab comment in speaking.js), and pushState runs **after** runPageScript → the target page can't read the query.
   So on click we write sessionStorage first; the landing page reads that first, and falls back to the URL parameter (full-page direct link / bookmark / refresh take this path).
   Delete it as soon as it is consumed, so a later ordinary visit isn't hijacked by the previous sub. */
const TB_SUB_KEY = 'hub_sub_';
function tbSubHandoff(pageId, sub){
  try{ sessionStorage.setItem(TB_SUB_KEY + pageId, sub); }catch(e){}
}
function tbSubPending(pageId){
  try{
    const v = sessionStorage.getItem(TB_SUB_KEY + pageId);
    if(v){ sessionStorage.removeItem(TB_SUB_KEY + pageId); return v; }
  }catch(e){}
  try{ return new URLSearchParams(location.search).get('sub') || ''; }catch(e){ return ''; }
}

function topBarHtml(current){
  const pageById = id => PAGES.find(p => p.id === id);
  const activeFile = capActiveFile(current);
  const _AV_SET = new Set(['user-f1','user-f2','user-f3','user-f4','user-m1','user-m2','user-m3','user-m4']);
  const _avRaw = (typeof DATA !== 'undefined' && DATA.settings) ? DATA.settings.avatar : '';
  const _avMe2 = 'img/avatars/' + (_AV_SET.has(_avRaw) ? _avRaw : 'user-f1') + '.svg';
  /* ===== T-003 avatar menu (10-23) =====
     Structure: avatar + sibling panel (same fixed positioning and same timing constants as the T-001 secondary panel).
     ⚠️ The avatar itself **is still a real link** (clicking goes to Settings as usual, a hard requirement in the task brief); the panel is only a hover add-on.
     The status row reuses the existing data source, no new one: login check = DATA.settings.syncCode + authToken() (same convention as
     js/settings.js:170 renderAuthUI), nickname = DATA.settings.name (taken the same way as settings.js:178). */
  const _meLogged = !!(DATA.settings && DATA.settings.syncCode && typeof authToken === 'function' && authToken());
  const _meName = ((DATA.settings && DATA.settings.name) || '').trim()
    || (DATA.settings && DATA.settings.syncCode) || '';
  let _meMenu;
  if(_meLogged){
    const _auto = (DATA.settings && DATA.settings.autoSync) ? '' : ' · 自动同步已关闭';
    _meMenu = '<div class="tb-me-menu" id="tbMeMenu">'
      + '<div class="tb-me-head"><b>' + escapeHtml(_meName || '已登录') + '</b>'
      + '<span>已登录' + _auto + '</span></div>'
      + '<a class="tb-me-item" href="settings.html?pane=profile" data-hub-pane="profile">个人设置</a>'
      + '<a class="tb-me-item" href="settings.html?pane=targets" data-hub-pane="targets">分数自评</a>'
      + '<div class="tb-me-sep"></div>'
      + '<button class="tb-me-item tb-me-item--danger" type="button" id="tbMeLogout">退出登录</button>'
      + '</div>';
  }else{
    /* Not logged in: the status row is the entry point to log in; keep all three menu items (inside, users naturally see the login prompt); do not show Log Out. */
    _meMenu = '<div class="tb-me-menu" id="tbMeMenu">'
      + '<a class="tb-me-head tb-me-head--guest" href="login.html"><b>未登录</b><span>去登录 ›</span></a>'
      + '<a class="tb-me-item" href="settings.html?pane=profile" data-hub-pane="profile">个人设置</a>'
      + '<a class="tb-me-item" href="settings.html?pane=targets" data-hub-pane="targets">分数自评</a>'
      + '</div>';
  }
  const _meEl = '<span class="tb-me-wrap" id="tbMeWrap">'
    + (authToken()
      ? '<a class="tb-me" href="settings.html" id="tbMeBtn" title="账号" aria-label="账号菜单" aria-haspopup="true" aria-expanded="false" aria-controls="tbMeMenu"><img src="' + _avMe2 + '" alt=""></a>'
      : '<a class="tb-me tb-me--guest" href="login.html" id="tbMeBtn" title="去登录" aria-label="账号菜单" aria-haspopup="true" aria-expanded="false" aria-controls="tbMeMenu">'
        + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c1.2-3.6 4.1-5.4 7.5-5.4s6.3 1.8 7.5 5.4"/></svg></a>')
    + _meMenu
    + '</span>';
  // Pills = as-is from design/113A3: Home / Mock Exam / Speaking / Writing / Words / Sentences / Plans + More
  // 10-21 22:4x: 'timer' has been removed from PRIMARY_NAV; the old line `if(pid==='timer') continue;` became dead and was deleted.
  let caps = '';
  for(const pid of PRIMARY_NAV){
    const p = pageById(pid); if(!p || isNavHidden(p)) continue;
    const on = (p.file === activeFile) ? ' on' : '';
    const sub = TB_SUB[p.id];
    if(!sub || !sub.length){
      caps += '<a class="tb-item' + on + '" href="' + p.file + '" data-id="' + p.id + '">' + escapeHtml(p.name) + '</a>';
      continue;
    }
    /* The primary tab itself **is still a real link** (hard requirement in the plan: adding a panel must not break the click or turn it into expand-only),
       the panel is its sibling node, linked with aria-controls; secondary items are written directly in HTML, not injected by JS. */
    const pid2 = 'tbsub-' + p.id;
    let items = '';
    for(const kv of sub){
      /* atSub=1 only tells the landing page which section to switch to; it does not drive highlighting —
         section highlighting stays with each page's own switch function (the plan forbids rewriting those switch routines). */
      items += '<a class="tb-sub-item" href="' + p.file + '?sub=' + encodeURIComponent(kv[1])
        + '" data-hub-sub="' + escapeHtml(kv[1]) + '" data-sub-page="' + p.file + '">' + escapeHtml(kv[0]) + '</a>';
    }
    caps += '<span class="tb-cap-wrap" data-cap="' + p.id + '">'
      + '<a class="tb-item' + on + '" href="' + p.file + '" data-id="' + p.id
      + '" data-sub-for="' + p.id + '" aria-haspopup="true" aria-expanded="false" aria-controls="' + pid2 + '">'
      + escapeHtml(p.name) + '</a>'
      + '<div class="tb-sub" id="' + pid2 + '" data-sub-owner="' + p.id + '">' + items + '</div>'
      + '</span>';
  }
  /* More panel (10-23 T-014, slimming approved by her): Review has been promoted to a primary item → only Membership / Settings remain here;
     retired pages are not listed; Student Data is appended by the permission block below. */
  let moreItems = '';
  for(const pid of ['vip','settings']){
    const p = pageById(pid); if(!p || isNavHidden(p)) continue;
    moreItems += '<a class="tb-more-item' + (p.file === activeFile ? ' on' : '') + '" href="' + p.file + '" data-id="' + p.id + '">'
      + '<span class="tm-ic">' + p.icon + '</span><span>' + escapeHtml(p.name) + '</span></a>';
  }
  /* Three-tier permissions (10-22): admins must also be able to reach Student Data from More in the home top bar */
  if(hubIsAdmin()){
    const tp = pageById('teacher');
    if(tp) moreItems += '<a class="tb-more-item' + (tp.file === current ? ' on' : '') + '" href="' + tp.file + '" data-id="' + tp.id + '">'
      + '<span class="tm-ic">' + tp.icon + '</span><span>' + escapeHtml(tp.name) + '</span></a>';
    /* Batch 5 PERM-ENTRY-1 (11-14): the Site Admin panel is likewise root-only (panel_root) in the top-bar More menu */
    if(hubIsRoot()){
      const ap = pageById('admin');
      if(ap) moreItems += '<a class="tb-more-item' + (ap.file === current ? ' on' : '') + '" href="' + ap.file + '" data-id="' + ap.id + '">'
        + '<span class="tm-ic">' + ap.icon + '</span><span>' + escapeHtml(ap.name) + '</span></a>';
    }
  }
  return '<a class="tb-logo" href="home.html"><i aria-hidden="true">' + ICON.brand + '</i><span>IELTS</span></a>'
    + '<nav class="tb-caps" aria-label="主导航">' + caps
    + '<div class="tb-more">'
    + '<button class="tb-item tb-more-btn" id="tbMoreBtn" type="button" aria-expanded="false" aria-haspopup="true" aria-controls="tbMorePanel">更多'
    + '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg></button>'
    + '<div class="tb-more-panel" id="tbMorePanel" hidden>' + moreItems + '</div>'
    + '</div></nav>'
    + '<div class="tb-right">'
    + '<div class="tb-search">'
    /* SRCH-UNIFY-1 change 2 (10-28): the top-bar field now uses the unified class `.ui-field-search` plus the `--nav` variant,
       replacing the old `.ui-search` / `.ui-search-icon` / `.ui-search-input` trio.
       🔴 `id="sideSearch"` must stay: Ctrl K (line 724) and bindSideSearch (line 1364) both look up the element by it;
          changing the id breaks search entirely. Same for `ssPanel` / `ssList` — leave them untouched.
       The `--nav` variant carries the appearance (28px pill / 12.5 font size / 46px right padding to make room for Ctrl K), aligned item by item with the old values. */
    + '<label class="ui-field-search ui-field-search--nav" for="sideSearch">'
    + '<svg class="ui-field-search-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>'
    + '<input class="ui-field-search-in" type="text" id="sideSearch" placeholder="搜索功能、单词、句子" aria-label="搜索" autocomplete="off" title="输入中文搜功能；输入英文单词 AI 查词" />'
    + '<kbd aria-hidden="true">Ctrl K</kbd>'
    + '<div class="ss-panel" id="ssPanel" hidden><div id="ssList"></div></div>'
    + '</label>'
    /* 🔴 TB-SEARCH-CLOSE-1 (10-28 urgent fix; at 12:4x she reported "the avatar and bell positions are all messed up"):
       5e8a7ae6 (SRCH-UNIFY-1 change 2a) changed this from `<div class="tb-search">…</div>` to
       `<label class="ui-field-search …">…</label>`, but only swapped the opening/closing tags and **lost the outer `.tb-search` `</div>`**
       → the div stayed unclosed, so the browser swallowed the following bell `hubBellHtml()` and avatar `_meEl` into `.tb-search`,
       stacking all three at the same coordinates (1063). The 186px width was correct all along; what collapsed was the structure.
       The line below is strictly paired with `<div class="tb-search">` at line 704 above — do not delete it. */
    + '</div>'
    /* 🔴 10-23, she said "remove the timer bar from every page" → the timer badge container in the top bar has been removed (this used to be
       + '<div class="side-timer-wrap" id="sideTimer"></div>'). renderSideTimer/updateSideTimerBadge are kept
       (timer.html's settlement uses the same DATA.activeTimer), but with no container both are no-ops. */
    + hubBellHtml()
    + _meEl
    + '</div>';
}

function bindTopBar(){
  // Ctrl/Cmd+K focuses the top-bar search (A3b): bind once per document, don't stack listeners on nav rebuild
  if(!window.__hubCmdKBound){
    window.__hubCmdKBound = true;
    document.addEventListener('keydown', (e) => {
      if((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')){
        const inp = document.getElementById('sideSearch');
        if(inp){ e.preventDefault(); try{ inp.focus(); inp.select(); }catch(_){} }
      }
    });
  }
  /* T-003: Ctrl + , opens Settings (same idempotent guard style as __hubCmdKBound, with its own flag name so they don't interfere).
     ⚠️ Need to handle "focus is in an input": Ctrl+, is not a conflicting input key and the task brief says keep it global — but browsers
        treat it as a system shortcut on some keyboard layouts (open Preferences), so e.preventDefault() must be called. */
  if(!window.__hubCmdCommaBound){
    window.__hubCmdCommaBound = true;
    document.addEventListener('keydown', (e) => {
      if((e.ctrlKey || e.metaKey) && e.key === ','){
        e.preventDefault();
        hubSoftGoToSettings();
      }
    });
  }
  bindTopBarSub();
  bindTopBarMe();
  const btn = document.getElementById('tbMoreBtn');
  const panel = document.getElementById('tbMorePanel');
  if(btn && panel){
    /* 10-23 T-001c: display:none ↔ block can't transition. Changed to "hidden only controls presence,
       all animation is handled by the .show class (opacity + translateY)" — same scheme as the secondary panel. */
    const setOpen = open => {
      panel.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.classList.toggle('on', open);
      if(open){
        tbPlacePanel(panel, btn, 'right');
        /* Give the browser one frame in the "not shown" state before adding show, otherwise the transition won't run */
        requestAnimationFrame(() => panel.classList.add('show'));
      }else{
        panel.classList.remove('show');
      }
    };
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      if(panel.hidden){
        tbCloseSub();                    // Opening More = close any secondary panel (only one open at a time)
        try{ if(typeof tbCloseMe === 'function') tbCloseMe(); }catch(_){}
      }
      setOpen(panel.hidden);
    });
    // Click outside the panel / Escape to close; clicking an item inside changes page via soft navigation (nav rebuild closes it naturally)
    /* 🔴 LISTEN-LEAK-1 (10-29, the real root cause of her "the whole site is very laggy" report):
       these two used to call `document.addEventListener` directly — but `injectNav()` runs on every soft navigation:
       `nav.innerHTML = topBarHtml()` means **the entire top bar (including this btn/panel) is made of brand-new nodes**,
       so `bindTopBar()` attached two fresh listeners to document on every page change and never removed them.
       Measured: after 6 soft-nav round trips, document:click grew from 10 to 49 and keydown from 7 to 51,
       a constant slope with no convergence → one click was handled by dozens of handlers, getting laggier the more you browsed, quantity turning into quality.
       ⚠️ Why we can't use the `__hubCmdKBound` pattern of "bind to btn/panel captured in a closure":
          that guard only prevents re-entry for the same set of nodes. Here every round creates new nodes; the old btn/panel captured in the closure
          were replaced by innerHTML long ago and became detached orphans, so the guard can't stop a second binding;
          if you truly bind only once, the closure's copy is again an orphan, and the close logic for clicks outside the new panel operates on dead nodes → the panel won't close.
       Correct fix = **bind once globally, and look up the current node by id inside the handler** (a live node every round).
       This is also the real gap left uncovered by the Ctrl+K (:733) and resize (:786) guards in the same function. */
    if(!window.__tbDocBound){
      window.__tbDocBound = true;
      document.addEventListener('click', (e) => {
        const _p = document.getElementById('tbMorePanel');
        if(!_p || _p.hidden) return;
        if(!e.target.closest('.tb-more')) tbCloseMorePanel();
      });
      document.addEventListener('keydown', (e) => {
        if(e.key !== 'Escape') return;
        const _p = document.getElementById('tbMorePanel');
        if(!_p || _p.hidden) return;
        tbCloseMorePanel();
        const _b = document.getElementById('tbMoreBtn');
        if(_b) try{ _b.focus(); }catch(_){}
      });
    }
    // Viewport change: fixed-position panels must be repositioned, otherwise they drift to the wrong spot after a resize
    if(!window.__tbPlaceBound){
      window.__tbPlaceBound = true;
      window.addEventListener('resize', () => {
        tbCloseSub();
        const p2 = document.getElementById('tbMorePanel'), b2 = document.getElementById('tbMoreBtn');
        if(p2 && b2 && !p2.hidden) tbPlacePanel(p2, b2, 'right');
      });
      window.addEventListener('scroll', () => { tbCloseSub(); }, true);
    }
  }
}

/* 🔴 10-23 T-001: `.tb-caps` has overflow-x:auto (added by T-014 for horizontal scrolling of 9 items on narrow screens),
   which **clips absolutely positioned child panels wholesale** (measured: Membership/Settings in More couldn't be hit by elementFromPoint).
   The top bar itself is position:fixed → switch the panel to fixed and compute its position here from the trigger rect, bypassing ancestor clipping. */
function tbPlacePanel(panel, trigger, align){
  if(!panel || !trigger) return;
  const r = trigger.getBoundingClientRect();
  /* 🔴 10-23 T-001c: it used to position from the **trigger rect's** bottom + 6. But a pill tab is only 27.5px tall
     and vertically centered in the 44px top bar → bottom = 35.25, +6 = 41.25 → the panel **sank 3px into the top bar**
     (probe measured inlineTop 41 vs top-bar bottom edge 44). What she wanted was for it to grow downward flush with the top bar's bottom edge,
     so it now computes from the **top bar's bottom edge**: top bar bottom + 6px. */
  const bar = document.querySelector('.hub-topbar');
  const base = bar ? bar.getBoundingClientRect().bottom : r.bottom;
  panel.style.top = Math.round(base + 6) + 'px';
  // Place it on the target row first, measure width, then right-align / pull it inside the viewport (width is only available on the first call)
  panel.style.left = Math.round(r.left) + 'px';
  const w = panel.offsetWidth || 0;
  const vw = document.documentElement.clientWidth || window.innerWidth;
  let left = (align === 'right') ? (r.right - w) : r.left;
  if(left + w > vw - 8) left = vw - 8 - w;
  if(left < 8) left = 8;
  panel.style.left = Math.round(left) + 'px';
}

/* ===== T-003 avatar menu open/close logic =====
   Same timing as the T-001 secondary panel (150ms in / 250ms out) — the task brief says 200ms, but plan §3 sets
   the unified convention at 250ms, and she would definitely notice inconsistent behavior between More and the header panels, so 250 it is.
   Disabled on mobile (the top bar isn't rendered at ≤860 anyway; this is belt-and-suspenders); clicking More must close this panel, and vice versa. */
let _tbMeTimer = null;
let _tbMeOpen = false;
function tbMeEl(){ return document.getElementById('tbMeMenu'); }
/* 🔴 LISTEN-LEAK-1 (10-29): the **global closer** for the top-bar More panel.
   Why a separate module-level one: the close logic used to live in the setOpen closure inside bindTopBar,
   but bindTopBar re-runs on every soft navigation and the closure captured that round's nodes (replaced by innerHTML next round).
   A document-level listener must be bound once globally, and the handler can't use one particular round's closure — it has to look up by id on demand.
   This is that on-demand close implementation, line-for-line equivalent to setOpen(false) (four places: hidden / aria / on / show). */
function tbCloseMorePanel(){
  const p = document.getElementById('tbMorePanel');
  const b = document.getElementById('tbMoreBtn');
  if(p){ p.hidden = true; p.classList.remove('show'); }
  if(b){ b.classList.remove('on'); b.setAttribute('aria-expanded', 'false'); }
}
function tbCloseMe(){
  if(_tbMeTimer){ clearTimeout(_tbMeTimer); _tbMeTimer = null; }
  if(!_tbMeOpen) return;
  const p = tbMeEl(), b = document.getElementById('tbMeBtn');
  if(p) p.classList.remove('show');
  if(b){ b.classList.remove('tb-open'); b.setAttribute('aria-expanded', 'false'); }
  _tbMeOpen = false;
}
function tbOpenMe(){
  if(_tbMeTimer){ clearTimeout(_tbMeTimer); _tbMeTimer = null; }
  if(_tbMeOpen) return;
  tbCloseSub();                       // Mutually exclusive with the secondary panel
  const mp = document.getElementById('tbMorePanel'), mb = document.getElementById('tbMoreBtn');
  if(mp && !mp.hidden){              // Mutually exclusive with More
    mp.hidden = true;
    if(mb){ mb.setAttribute('aria-expanded', 'false'); mb.classList.remove('on'); }
  }
  const p = tbMeEl(), b = document.getElementById('tbMeBtn');
  if(!p || !b) return;
  p.classList.add('show');
  b.classList.add('tb-open');
  b.setAttribute('aria-expanded', 'true');
  _tbMeOpen = true;
  tbPlacePanel(p, b, 'right');
}
/* Log out: **call only the existing Settings logic** (authLogout is the same function behind js/settings.js #syncLogoutBtn),
   don't write new token-clearing code — hard requirement in the task brief, otherwise the two paths diverge.
   The confirmation copy is copied verbatim from Settings ('After logging out, cloud sync stops (local data is preserved). Log out now?'). */
async function tbMeLogout(){
  if(!confirm('退出登录后停止云同步（本机数据保留）。确定退出？')) return;
  try{
    await authLogout();               // ← Same function as #syncLogoutBtn (js/common-cloud.js:246)
  }catch(e){ console.warn('[tb-me] 退出失败', e); }
  tbCloseMe();
  if(typeof authToken === 'function' && !authToken() && typeof injectNav === 'function') injectNav();
}
/* Ctrl+, / menu item → corresponding group in Settings.
   The four groups in settings.html are managed by the inline page script's go(name) (data-goto); there is no URL entry →
   use the same cross-page handoff as T-001: put a copy in sessionStorage, and the landing page reads it and calls go().
   ⚠️ The task brief says "?pane= is provided by T-002", but T-002 isn't done yet; so keep writing the parameter (URL stays readable/shareable),
      and add sessionStorage as well — query can't be read during soft navigation (see the tbSubPending comment). */
const TB_PANE_KEY = 'hub_set_pane';
function tbPaneHandoff(pane){
  try{ sessionStorage.setItem(TB_PANE_KEY, pane); }catch(e){}
}
function tbPanePending(){
  try{
    const v = sessionStorage.getItem(TB_PANE_KEY);
    if(v){ sessionStorage.removeItem(TB_PANE_KEY); return v; }
  }catch(e){}
  try{ return new URLSearchParams(location.search).get('pane') || ''; }catch(e){ return ''; }
}
function hubSoftGoToSettings(pane){
  const href = 'settings.html' + (pane ? ('?pane=' + encodeURIComponent(pane)) : '');
  const a = document.createElement('a');
  a.href = href;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();                        // Hand off to the global onHubLinkClick → softNavigate (mock-exam lock / self-healing both live on this path)
  setTimeout(() => a.remove(), 0);
}
function bindTopBarMe(){
  const wrap = document.getElementById('tbMeWrap');
  if(!wrap) return;
  const btn = document.getElementById('tbMeBtn');
  const panel = tbMeEl();
  if(!btn || !panel) return;
  /* ⚠️ Mark per element rather than "bind once at window level": soft navigation re-renders nav.innerHTML,
     so wrap/panel are new nodes while the window flag remains → new nodes never get bound (a pit T-001 already fell into). */
  if(wrap.getAttribute('data-me-bound') === '1') return;
  wrap.setAttribute('data-me-bound', '1');

  wrap.addEventListener('mouseenter', () => {
    if(!tbCanHover()) return;
    if(_tbMeTimer){ clearTimeout(_tbMeTimer); _tbMeTimer = null; }
    _tbMeTimer = setTimeout(() => { _tbMeTimer = null; tbOpenMe(); }, 150);
  });
  wrap.addEventListener('mouseleave', () => {
    if(!tbCanHover()) return;
    if(_tbMeTimer){ clearTimeout(_tbMeTimer); _tbMeTimer = null; }
    if(!_tbMeOpen) return;
    _tbMeTimer = setTimeout(() => { _tbMeTimer = null; tbCloseMe(); }, 250);
  });
  panel.addEventListener('mouseenter', () => {
    if(_tbMeTimer){ clearTimeout(_tbMeTimer); _tbMeTimer = null; }
  });
  panel.addEventListener('mouseleave', () => {
    if(!tbCanHover()) return;
    if(_tbMeTimer){ clearTimeout(_tbMeTimer); _tbMeTimer = null; }
    _tbMeTimer = setTimeout(() => { _tbMeTimer = null; tbCloseMe(); }, 250);
  });
  btn.addEventListener('focus', () => {
    if(!tbCanHover()) return;
    if(_tbMeTimer){ clearTimeout(_tbMeTimer); _tbMeTimer = null; }
    _tbMeTimer = setTimeout(() => { _tbMeTimer = null; tbOpenMe(); }, 150);
  });
  btn.addEventListener('keydown', (e) => {
    if(e.key === 'ArrowDown'){
      e.preventDefault();
      tbOpenMe();
      const first = panel.querySelector('.tb-me-item');
      if(first) first.focus();
    }
  });
  /* The three group items: write the cross-page handoff signal + close (no preventDefault; take the in-site soft-navigation path) */
  panel.querySelectorAll('[data-hub-pane]').forEach(item => {
    item.addEventListener('click', () => {
      tbPaneHandoff(item.getAttribute('data-hub-pane'));
      tbCloseMe();
    });
  });
  const lo = document.getElementById('tbMeLogout');
  if(lo) lo.addEventListener('click', (e) => { e.preventDefault(); tbMeLogout(); });

  if(!window.__tbMeEscBound){
    window.__tbMeEscBound = true;
    document.addEventListener('keydown', (e) => {
      if(e.key === 'Escape' && _tbMeOpen){
        const b = document.getElementById('tbMeBtn');
        tbCloseMe();
        if(b) b.focus();
      }
    });
  }
}

/* ===== Hover logic for the T-001 secondary panel =====
   Timing per plan §3 (values are measured ranges from mature sites; don't tweak them):
     expand 150ms after entering a primary tab (avoid mis-taps) · collapse 250ms after leaving the tab + panel as a whole ·
     only one panel at a time · Esc closes · click inside the panel closes immediately then navigates ·
     completely disabled on mobile / no-hover devices (the top bar isn't rendered at ≤860 anyway; this is belt-and-suspenders) ·
     More's click-to-expand behavior is not changed at all (it's only closed when switching to a primary tab). */
let _tbSubTimer = null;
let _tbSubOpenId = null;
function tbCanHover(){
  try{ return !!(window.matchMedia && window.matchMedia('(hover:hover) and (pointer:fine)').matches); }catch(e){ return false; }
}
function tbSubEl(id){ return document.getElementById('tbsub-' + id); }
function tbCloseSub(){
  if(_tbSubTimer){ clearTimeout(_tbSubTimer); _tbSubTimer = null; }
  if(_tbSubOpenId){
    const el = tbSubEl(_tbSubOpenId);
    const a = document.querySelector('.tb-caps .tb-item[data-sub-for="' + _tbSubOpenId + '"]');
    if(el) el.classList.remove('show');
    if(a){ a.classList.remove('tb-open'); a.setAttribute('aria-expanded', 'false'); }
    _tbSubOpenId = null;
  }
  /* 🔴 10-23 HOTFIX-2 (root cause of her report "clicking Mock Exam shows the Plans page"):
     the old implementation only closed the **one** panel recorded in _tbSubOpenId. But state and DOM can drift apart:
       · hover a pill for 150ms and tbOpenSub marks it .show
       · then click a link into soft navigation — same-shell page changes **don't rebuild the nav** (common-shell.js only calls injectNav on cross-shell changes,
         i.e. home↔other pages), so the panel DOM stays on screen untouched
       · the panel is a position:fixed overlay (top≈50, ~96×144) sitting right on top of the content area:
         the first thing she swipes down to tap is actually a subitem from the previous page's menu
         → measured elementFromPoint hit bank.html?sub=writing / plans.html?sub=today
         → which presents as "click A, get B's page", with no error at all
     Fix: clear **.show on every .tb-sub here** (don't trust the state variable; close the loop directly on the DOM),
     and call it explicitly at both page-change points (before onHubLinkClick navigates + after softNavigate swaps main). */
  try{
    document.querySelectorAll('.tb-sub.show').forEach(el => el.classList.remove('show'));
    document.querySelectorAll('.tb-caps .tb-item.tb-open').forEach(a => {
      a.classList.remove('tb-open');
      a.setAttribute('aria-expanded', 'false');
    });
    _tbSubOpenId = null;
  }catch(e){}
}
function tbOpenSub(id){
  if(_tbSubTimer){ clearTimeout(_tbSubTimer); _tbSubTimer = null; }
  if(_tbSubOpenId === id) return;
  tbCloseSub();
  const el = tbSubEl(id);
  const a = document.querySelector('.tb-caps .tb-item[data-sub-for="' + id + '"]');
  if(!el || !a) return;
  // Only one at a time: opening a secondary panel closes both the More panel and the avatar menu
  const mp = document.getElementById('tbMorePanel'), mb = document.getElementById('tbMoreBtn');
  if(mp && !mp.hidden){
    mp.hidden = true;
    if(mb){ mb.setAttribute('aria-expanded', 'false'); mb.classList.remove('on'); }
  }
  try{ if(typeof tbCloseMe === 'function') tbCloseMe(); }catch(e){}
  el.classList.add('show');
  a.classList.add('tb-open');
  a.setAttribute('aria-expanded', 'true');
  _tbSubOpenId = id;
  tbPlacePanel(el, a, 'left');
}
function bindTopBarSub(){
  const caps = document.querySelector('.tb-caps');
  if(!caps) return;
  /* ⚠️ Don't use a flag on .tb-caps as the "bind once" gate: soft navigation re-renders nav.innerHTML
     (wrap / panels are all new nodes), but the .tb-caps element itself is the same → the flag is still there,
     so new nodes never get bound (measured: after clicking from Home into bank, secondary items did nothing and threw no error).
     Hence **mark per wrap**: a static attribute doesn't survive innerHTML rebuilds as a leftover on new nodes. */
  const wraps = caps.querySelectorAll('.tb-cap-wrap');
  if(!wraps.length) return;
  wraps.forEach(wrap => {
    const id = wrap.getAttribute('data-cap');
    const a = wrap.querySelector('.tb-item[data-sub-for]');
    const panel = wrap.querySelector('.tb-sub');
    if(!id || !a || !panel) return;
    wrap.addEventListener('mouseenter', () => {
      if(!tbCanHover()) return;
      if(_tbSubTimer){ clearTimeout(_tbSubTimer); _tbSubTimer = null; }
      _tbSubTimer = setTimeout(() => { _tbSubTimer = null; tbOpenSub(id); }, 150);
    });
    wrap.addEventListener('mouseleave', () => {
      if(!tbCanHover()) return;
      if(_tbSubTimer){ clearTimeout(_tbSubTimer); _tbSubTimer = null; }
      const p = tbSubEl(id);
      // The panel is fixed, so moving the mouse from tab to panel fires wrap's leave before the panel's enter,
      // This window is the grace period for crossing onto the panel (plan §3: give her time to move the mouse).
      // 🔴 10-23 23:1x: 250 → 500ms. She reported "Review's Practice / Speaking / Timeline can't be clicked"; measurement showed the failure wasn't
      //    the switch logic breaking — the window was too short: pill tab bottom 35.25, panel top 50 (top bar 44 + 6), 15px gap in between
      //    in that gap the countdown starts as soon as the mouse leaves the tab; a slightly slow hand lets the panel close first, so the click lands on the card behind = no response.
      //    Only this number changed; panel position / size / appearance / the 150ms expand duration were all left untouched.
      const openNow = (p && p.classList.contains('show'));
      if(!openNow) return;
      _tbSubTimer = setTimeout(() => { _tbSubTimer = null; tbCloseSub(); }, 500);
    });
    /* Hovering the panel itself must also cancel the "leave" timer (a fixed panel is still a DOM descendant of wrap,
       but geometrically no longer intersects it, so mouseleave always fires first → the enter here must clear the timer). */
    panel.addEventListener('mouseenter', () => {
      if(_tbSubTimer){ clearTimeout(_tbSubTimer); _tbSubTimer = null; }
    });
    panel.addEventListener('mouseleave', () => {
      if(!tbCanHover()) return;
      if(_tbSubTimer){ clearTimeout(_tbSubTimer); _tbSubTimer = null; }
      _tbSubTimer = setTimeout(() => { _tbSubTimer = null; tbCloseSub(); }, 500);
    });
    /* Keyboard: pressing ↓ after focus enters a primary tab also expands it (without expanding, Tab can't reach the secondary items).
       Esc is handled globally at document level (see below). */
    /* Keyboard: pressing ↓ after focus enters a primary tab also expands it (without expanding, Tab can't reach the secondary items).
       Esc is handled globally at document level (see below).
       🔴 10-23 T-001c: the Esc handler has `if(a) a.focus()` (return focus to the tab after closing).
       That focus re-triggers this listener → the panel reopens 150ms later (probe measured: closed 60ms after Esc,
       open again at 400ms). Added the `__tbEscJustClosed` gate: ignore focus-driven expand for 300ms after an Esc close. */
    a.addEventListener('focus', () => {
      if(!tbCanHover()) return;
      if(a.__tbEscJustClosed && Date.now() - a.__tbEscJustClosed < 300) return;
      if(_tbSubTimer){ clearTimeout(_tbSubTimer); _tbSubTimer = null; }
      _tbSubTimer = setTimeout(() => { _tbSubTimer = null; tbOpenSub(id); }, 150);
    });
    a.addEventListener('keydown', (e) => {
      if(e.key === 'ArrowDown'){
        e.preventDefault();
        tbOpenSub(id);
        const first = panel.querySelector('.tb-sub-item');
        if(first) first.focus();
      }
    });
    /* Secondary item click → close immediately + write the cross-page handoff signal (query can't be read during soft navigation; see the tbSubPending comment).
       No preventDefault: let it take the in-site soft-navigation path (mock-exam lock / self-healing refresh both live there). */
    panel.querySelectorAll('.tb-sub-item').forEach(item => {
      item.addEventListener('click', () => {
        const page = item.getAttribute('data-sub-page') || '';
        const sub = item.getAttribute('data-hub-sub') || '';
        const pageId = (PAGES.find(p => p.file === page) || {}).id;
        if(pageId && sub) tbSubHandoff(pageId, sub);
        tbCloseSub();
      });
    });
  });
  if(!window.__tbSubEscBound){
    window.__tbSubEscBound = true;
    document.addEventListener('keydown', (e) => {
      if(e.key === 'Escape' && _tbSubOpenId){
        const a = document.querySelector('.tb-caps .tb-item[data-sub-for="' + _tbSubOpenId + '"]');
        tbCloseSub();
        /* 🔴 10-23 T-001c: mark "just closed by Esc" so the focus listener above doesn't expand the panel again
           (Esc → focus back to tab → reopen after 150ms = pressing Esc didn't close it; reproduced in testing). */
        if(a){ a.__tbEscJustClosed = Date.now(); a.focus(); }
      }
    });
  }
}

/* ===== Three-tier permissions (10-22 batch 2): entry visibility =====
   🔴 The role **never goes into DATA** (the whole DATA object is uploaded to the cloud and locally editable); what is cached here is only **the server's verdict**,
      used solely for "should we show the entry" and **not for authorization** — the real gate is functions/api/roles.js (fail closed).
   Separate cache key (hub_role_v1); server responses are no-store; after admin is revoked, the next page entry rewrites the cache back to user.
   Why cache at all: injectNav() renders synchronously while /api/roles is async — without a synchronous value the entry could never be drawn. */
const ROLE_CACHE_KEY = 'hub_role_v1';
let _roleFetching = null, _roleFetchedAt = 0;

function hubRoleCached(){
  try{
    if(typeof authToken === 'function' && !authToken()) return '';
    const r = String(localStorage.getItem(ROLE_CACHE_KEY) || '');
    return (r === 'teacher' || r === 'root') ? r : '';
  }catch(e){ return ''; }
}
function hubIsAdmin(){ return !!hubRoleCached(); }
/* Batch 5 PERM-ENTRY-1 (11-14): root check — the Site Admin panel entry (preview convention panel_root) lights up only for root */
function hubIsRoot(){ return hubRoleCached() === 'root'; }

/* Styles for the small Read Only badge at the top-right of the sidebar's Student Data item:
   touching global common.css for a single nav item isn't worth it (would require bumping all 20 pages),
   so inject it locally — same approach as #fbStyle in feedback.js. */
function injectRoleNavStyle(){
  if(document.getElementById('hubRoleNavStyle')) return;
  try{
    const st = document.createElement('style');
    st.id = 'hubRoleNavStyle';
    st.textContent =
      '.side-item .side-ro{margin-left:auto;flex:none;font-size:9.5px;font-weight:800;'
      + 'color:var(--primary-text);background:var(--surface);border:1px solid var(--primary-100);'
      + 'border-radius:20px;padding:0 5px;letter-spacing:.02em;line-height:15px}'
      + '.side-collapsed .side-item .side-ro{display:none}'
      + '@media(max-width:860px){.side-item .side-ro{display:none}}';
    document.head.appendChild(st);
  }catch(e){}
}

/* Fetch our own role once; only rebuild the shell if it changed (avoids needless sidebar repaint + highlight flicker) */
function hubRefreshRole(force){
  try{
    if(typeof authToken !== 'function' || !authToken()) return Promise.resolve('');
    if(_roleFetching) return _roleFetching;
    if(!force && _roleFetchedAt && Date.now() - _roleFetchedAt < 30000) return Promise.resolve(hubRoleCached());
    const before = hubRoleCached();
    _roleFetching = fetch('/api/roles?action=me', {
      headers: { 'X-Session': authToken() },
      cache: 'no-store'
    })
      .then(r => r.ok ? r.json() : null)
      .then(j => {
        const raw = (j && typeof j.role === 'string') ? j.role : '';
        const now = (raw === 'teacher' || raw === 'root') ? raw : '';
        try{ localStorage.setItem(ROLE_CACHE_KEY, raw || 'user'); }catch(e){}
        _roleFetchedAt = Date.now();
        if(now !== before){
          try{ injectNav(); }catch(e){}
          try{ window.dispatchEvent(new CustomEvent('hub:role', { detail: { role: now } })); }catch(e){}
        }
        return now;
      })
      .catch(() => hubRoleCached());
    _roleFetching.then(() => { _roleFetching = null; });
    return _roleFetching;
  }catch(e){ return Promise.resolve(hubRoleCached()); }
}

function injectNav(){
  const nav = document.getElementById('mainNav');
  if(!nav) return;
  const current = _hubCurrentFile || normalizePageFile(location.pathname.split('/').pop() || 'home.html');
  _hubCurrentFile = current;   // Remember the real current page for injectNav to reuse during soft navigation (pathname lags at that point)
  const pageById = id => PAGES.find(p => p.id === id);

  /* ⭐ 10-22 site-wide top-bar switch (design/116 batch 0): the shell is now **declared by the page itself** —
     `<body data-shell="top">` means top bar; without that attribute, the original 288px sidebar is used.
     The old approach hardcoded `current === 'home.html'`, so every new page required editing this file (effectively a site-wide bump each batch);
     from now on, changing a page only touches that page's HTML — this file stays put.
     Keep the two concepts separate: data-shell = "which shell to use"; body.hub-home = "this is the home cockpit" (home.css layout depends on it). */
  const wantsTop = document.body.getAttribute('data-shell') === 'top';
  if(DATA.settings && DATA.settings.collapsed && !wantsTop) document.body.classList.add('side-collapsed');

  if(wantsTop){
    document.body.classList.toggle('hub-home', current === 'home.html');
    nav.className = 'hub-topbar';
    nav.setAttribute('aria-label', '顶部导航');
    nav.innerHTML = topBarHtml(current);
    bindTopBar();
    bindSideSearch();     // Top-bar search = the same AI smart search as the sidebar (same ids, zero logic fork)
    renderSideTimer();    // Global timer badge (persistent on the right side of the top bar)
    /* W-UI-1 announcement bar: first mount synchronously from the existing cache (so it's in place immediately on soft navigation, without waiting for the network),
       then fetch the json to decide mount / remove. The json is only 2KB and is fetched once per session. */
    ancEnsure();
    ancLoad().then(function(){ ancEnsure(); hubRefreshBell(); }).catch(function(){});
    /* W-UI-1 message center: bell binding + first red-dot refresh (refreshed again in ancEnsure's then once json arrives) */
    hubBindBell();
    return;
  }
  document.body.classList.remove('hub-home');
  /* W-UI-1: pages that switch back to the sidebar shell have no top bar, so a leftover announcement bar from the previous page must be cleared (ancEnsure checks
     data-shell internally → any non-top shell always removes the bar). injectNav reaches here on cross-shell soft navigation. */
  if(typeof ancEnsure === 'function') ancEnsure();
  /* ⚠️ Must explicitly reset the shell class: when soft-navigating from home, nav.className is still 'hub-topbar';
     changing only innerHTML and not the class → sidebar content gets shoved into the 44px fixed top bar (confirmed by probe homea3a on the first round). */
  nav.className = 'top-nav';
  nav.removeAttribute('aria-label');

  let html = '';
  /* 10/3 avatar picker: add a user avatar to the right of the brand slot in the sidebar (clicking it jumps to Settings to choose an avatar).
     ⚠️ Parse inline here instead of relying on window.avUserSrc — because common.js runs before av-picker.js
       (av-picker is only loaded on settings/speaking, while the sidebar must render on all 14 site pages).
       Read the filename stored in DATA.settings.avatar; invalid/unset falls back to default; **store only the filename, not the image**.
     10/13 she sent an incognito screenshot reporting "there's a bug in the top-left area": root cause = rendering the default avatar even when logged out (a stranger's default female avatar
       showed up, and clicking it went to Settings = meaningless for a logged-out user with no avatar to pick). Changed to **show the avatar only when logged in**;
       logged out = same-sized Log In entry (line-icon head, jumps to login.html) — the sidebar previously had no login path,
       so logged-out users could only find login from the landing page/settings; this slot fills that gap. */
  const _AV_SET = new Set(['user-f1','user-f2','user-f3','user-f4','user-m1','user-m2','user-m3','user-m4']);
  const _avRaw = (typeof DATA !== 'undefined' && DATA.settings) ? DATA.settings.avatar : '';
  const _avMe2 = 'img/avatars/' + (_AV_SET.has(_avRaw) ? _avRaw : 'user-f1') + '.svg';
  const _meEl = authToken()
    ? '<a class="side-me" href="settings.html" title="换头像" aria-label="换头像"><img src="' + _avMe2 + '" alt=""></a>'
    : '<a class="side-me side-me--guest" href="login.html" title="去登录" aria-label="去登录">'
      + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c1.2-3.6 4.1-5.4 7.5-5.4s6.3 1.8 7.5 5.4"/></svg></a>';
  html += '<div class="side-head">'
    + '<span class="side-brand-mark" aria-hidden="true">' + ICON.brand + '</span>'
    + '<div class="side-brand"><span class="bn">IELTS</span><span class="bs">雅思备考站</span></div>'
    + _meEl
    + '<button id="sideCollapseIn" class="side-collapse-in" type="button" aria-label="收起侧边栏" title="收起侧边栏">⟨</button>'
    + '</div>';
  /* 🔴 10-23, she said "remove the timer bar from every page": the sidebar's timer badge container is removed too (the top-bar one went in the same batch).
     With both containers gone → renderSideTimer()/updateSideTimerBadge() can't find #sideTimer and return immediately,
     so no timer bar or badge appears anywhere on the site. The function bodies are kept. */
  // AI smart search: Chinese input searches site features and jumps to them; English words/phrases trigger AI lookup and are auto-added to the word bank
  /* SRCH-UNIFY-1 change 2 (10-28): the sidebar field now uses the unified class plus the `--side` variant (45px / 10px radius / 14px font),
     replacing the old `.ui-search` / `.ui-search-icon` / `.ui-search-input`.
     🔴 `id="sideSearch"` / `ssPanel` / `ssList` stay exactly as they are (bindSideSearch looks up elements by them). */
  html += '<div class="side-search-wrap">'
    + '<label class="ui-field-search ui-field-search--side" for="sideSearch">'
    + '<svg class="ui-field-search-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>'
    + '<input class="ui-field-search-in" type="search" id="sideSearch" placeholder="搜功能 / 查单词" aria-label="搜索" autocomplete="off" title="输入中文搜功能；输入英文单词 AI 查词" />'
    + '</label>'
    + '<div class="ss-panel" id="ssPanel" hidden><div id="ssList"></div></div>'
    + '</div>';

  // v5: everything flat, no collapsing — Home through Review at top level; Settings below the divider
  html += '<div class="side-primary">';
  for(const pid of PRIMARY_NAV){ const p = pageById(pid); if(p) html += sideItem(p, current); }
  html += '<div class="side-sep" role="separator"></div>';
  for(const pid of MORE_NAV){
    const p = pageById(pid); if(!p || isNavHidden(p)) continue;   // Hidden page (timer) is not included in the sidebar
    html += sideItem(p, current);
  }
  /* Three-tier permissions (10-22): only admins (institution teacher / system admin) get the extra Student Data slot.
     Regular users / logged-out → not a word appears (the page itself has a separate fail-closed gate; this is just about not showing a fake entry). */
  if(hubIsAdmin()){
    const tp = pageById('teacher');
    if(tp){
      injectRoleNavStyle();
      html += '<div class="side-sep" role="separator"></div>'
        + '<a class="side-item' + (tp.file === current ? ' active' : '') + '" href="' + tp.file + '"'
        + ' data-name="' + escapeHtml(tp.name) + '" data-id="' + tp.id + '">'
        + '<span class="nav-icon">' + tp.icon + '</span><span class="side-label">' + escapeHtml(tp.name) + '</span>'
        + '<span class="side-ro">只读</span></a>';
    }
    /* Batch 5 PERM-ENTRY-1 (11-14): Site Admin panel = root-only (preview convention panel_root).
       teachers don't see this slot — a teacher is someone who views students, not someone who administers the site. */
    if(hubIsRoot()){
      const ap = pageById('admin');
      if(ap){
        injectRoleNavStyle();
        html += '<a class="side-item' + (ap.file === current ? ' active' : '') + '" href="' + ap.file + '"'
          + ' data-name="' + escapeHtml(ap.name) + '" data-id="' + ap.id + '">'
          + '<span class="nav-icon">' + ap.icon + '</span><span class="side-label">' + escapeHtml(ap.name) + '</span>'
          + '<span class="side-ro">站长</span></a>';
      }
    }
  }
  /* 10/5, requested by her at 14:36: no separate Feedback entry in the sidebar/drawer; **fold it into the last group on the Settings page**.
     Reason = Settings is already the place for personal config + account + feedback; piling more items onto the sidebar just buries the core features.
     ⚠️ Keep the mobile More drawer (the MORE_NAV one) **as is** — on narrow screens the drawer is the primary navigation,
        so moving feedback out of it would leave phone users unable to find the entry. Delete the desktop sidebar item (the one below) only. */
  html += '</div>';
  nav.innerHTML = html;
  bindSidebar();
  bindSideSearch();   // AI smart search (feature jump + AI word lookup)
  renderSideTimer();   // Plan 1: inject/refresh the global timer badge (shown only when there's an active session)
}

/* ===== Sidebar AI smart search: Chinese searches features and jumps; English AI lookup auto-adds to the word bank ===== */
const SIDE_SEARCH_PAGES = [
  { id:'index',     kw:'首页 主页 概览 今日 overview' },
  /* 10-21 22:4x: the 'timer' search item was removed along with its entry (searching "timer" no longer returns a "go to timer" result). */
  { id:'plans',     kw:'计划 任务 清单 待办 每日 周计划 排程 plan' },
  { id:'practice',  kw:'单词 背单词 背词 词库 词汇 练习 学习 word' },
  { id:'corpus',    kw:'句子 长难句 错题 听写 语料 翻译 解码 sentence' },
  { id:'speaking',  kw:'口语 题库 串题 跟读 影子 part1 part2 part3 speaking' },
  { id:'writing',   kw:'写作 作文 模板 真题 评分 大作文 小作文 task1 task2 writing' },
  /* NAV-RENAME-2: accept both "exam recalls" and "practice" as search keywords — after she changed the display name, long-time users will still habitually search "practice",
     so both terms must find this page (result copy follows PAGES.name and displays as "exam recalls"). */
  { id:'bank',      kw:'机经 模考 题库 机考 刷题 真题 阅读 听力 写作 口语 练习 mock bank' },
  { id:'review',    kw:'回顾 复习 成绩 模考 记录 轨迹 历史 看板 review' },
  { id:'settings',  kw:'设置 配置 同步 api key 账号 数据 导出 导入 settings' },
  /* Three-tier permissions (10-22): visible only to admins, filtered by role in ssMatchPages */
  { id:'teacher',   kw:'学生 数据 学情 老师 教师 机构 管理员 学员 students teacher' },
  /* Batch 5 PERM-ENTRY-1 (11-14): Site Admin panel search item, root-only (ssMatchPages filters by hubIsRoot) */
  { id:'admin',     kw:'站长 面板 管理 权限 配置 用户 审计 留痕 admin root' }
];
let _ssAiToken = 0;   // Word lookup request sequence: drop stale responses outright
let _ssAiBusy = false;
let _ssAiQuery = '';  // design/83: query term of the in-flight request (normalized); pressing Enter again with the same term is ignored to avoid duplicates, a different term supersedes it

function ssNormQuery(q){ return String(q || '').trim().toLowerCase().replace(/\s+/g, ' '); }
function ssHasCn(q){ return /[\u4e00-\u9fff]/.test(q); }

function ssMatchPages(q){
  if(!q) return [];
  const hits = [];
  for(const p of SIDE_SEARCH_PAGES){
    if(p.id === 'teacher' && !hubIsAdmin()) continue;   // Teacher panel is searchable only by admins (10-22)
    if(p.id === 'admin' && !hubIsRoot()) continue;      // Site Admin panel is searchable only by root (11-14, batch 5)
    const page = PAGES.find(x => x.id === p.id);
    if(!page || isNavHidden(page)) continue;            // Hidden page (timer) can't be found in search
    const hay = (page.name + ' ' + p.kw + ' ' + (page.desc || '')).toLowerCase();
    if(hay.indexOf(q) !== -1) hits.push(page);
    if(hits.length >= 6) break;
  }
  return hits;
}

/* Part-of-speech normalization (built-in slimmed-down version of words.js normPos, available site-wide) */
function ssNormPos(s){
  s = String(s || '').trim().toLowerCase();
  if(!s) return '';
  const dict = { n:'n.', noun:'n.', 名词:'n.', v:'v.', verb:'v.', 动词:'v.', adj:'adj.', adjective:'adj.', 形容词:'adj.',
    adv:'adv.', adverb:'adv.', 副词:'adv.', prep:'prep.', 介词:'prep.', conj:'conj.', 连词:'conj.',
    pron:'pron.', 代词:'pron.', num:'num.', 数词:'num.', int:'int.', 感叹词:'int.', art:'art.', 冠词:'art.' };
  const parts = s.split(/[;/,、\s]+/).map(x => x.trim()).filter(Boolean);
  const out = parts.map(x => dict[x.replace(/\.$/, '')] || dict[x] || (/^(n|v|adj|adv|prep|conj|pron|num|int|art)\.$/.test(x) ? x : '')).filter(Boolean);
  return Array.from(new Set(out)).join(';');
}

/* ===== Word tombstones (9/17) =====
   Background: practice.js's Mastered action and words.js's deleteWord write 'en:' + lowercase into DATA.deletedIds
   as a tombstone; mergeData filters out.words by tombstones on every merge → mastered/deleted words don't resurrect from the cloud.
   Previously only three import paths in words.js checked tombstones; four other "explicit add" entries (corpus/errorbook's
   Add to Word Bank, sidebar-search AI lookup, generic ssNewWord callers) checked nothing → result: "it was added,
   the toast even said success, then the next merge (up to 30s later) silently wiped it by tombstone", which looked like sync lost the word.
   Rules (two parallel paths, never mix them):
   - bulk import (AI import / Excel / paste) → skip on tombstone hit, count toward "Skipped N mastered words";
   - explicit single add (click a button to take this one word) → treat as a clear "I want it back", revoke the tombstone and then add. */
function wordTombKey(en){ return 'en:' + String(en || '').trim().toLowerCase(); }
function isWordTombstoned(en){
  return (DATA.deletedIds || []).indexOf(wordTombKey(en)) >= 0;
}
function addWordTombstone(en){
  const k = wordTombKey(en);
  DATA.deletedIds = Array.isArray(DATA.deletedIds) ? DATA.deletedIds : [];
  if(!DATA.deletedIds.includes(k)) DATA.deletedIds.push(k);
  // The reverse tombstone must be revoked too: otherwise once a word has been "added back", it can never be deleted again
  if(Array.isArray(DATA.revivedIds)){
    const i = DATA.revivedIds.indexOf(k);
    if(i >= 0) DATA.revivedIds.splice(i, 1);
  }
}
function clearWordTombstone(en){
  const k = wordTombKey(en);
  let hit = false;
  if(Array.isArray(DATA.deletedIds)){
    const i = DATA.deletedIds.indexOf(k);
    if(i >= 0){ DATA.deletedIds.splice(i, 1); hit = true; }
  }
  // Deleting the local deletedIds alone isn't enough: the other side's copy gets unioned back on the next merge and wipes the word again
  // (Reproduced by probe ⑨b: A revoked the tombstone, B pushed once and it came back).
  // revivedIds follows the same convention as deletedIds and propagates via sync union; at merge time the effective rule is deleted \ revived.
  DATA.revivedIds = Array.isArray(DATA.revivedIds) ? DATA.revivedIds : [];
  if(!DATA.revivedIds.includes(k)) DATA.revivedIds.push(k);
  return hit;
}

/* Create a word entry (built-in version of newWordV12, structure exactly matches word bank v1.2; reuse the practice page's version when online) */
function ssNewWord(en, cn){
  if(typeof newWordV12 === 'function'){
    try{ const w = newWordV12(en, cn); if(w) return w; }catch(_){}
  }
  return { id: uid(), en: en, cn: cn || '', ts: Date.now(), level: 0, nextReview: todayKey(),
    errTotal: 0, errStreak: 0, hardWord: false, okStreak: 0, lastReview: null, keyWord: false,
    cleared: false, shortCount: 0, lastShortTouch: null, cleanRounds: 0, pos: '', ipa: '' };
}

function bindSideSearch(){
  const input = document.getElementById('sideSearch');
  const panel = document.getElementById('ssPanel');
  const list = document.getElementById('ssList');
  if(!input || !panel || !list) return;

  function show(){ panel.hidden = false; }
  function hide(){ panel.hidden = true; }

  function renderMatch(){
    const q = ssNormQuery(input.value);
    /* Evening of 10/1 (she approved): empty input (just clicked the search box, nothing typed) shows no white hint box — the panel only appears when there is actual content */
    if(!q){ list.innerHTML = ''; hide(); return; }
    const hits = ssMatchPages(q);
    const isEn = q && !ssHasCn(q);
    let html = '';
    if(isEn){
      html += '<button class="ss-item ss-ai" type="button" data-ai="1" title="AI 查询释义并加入词库">'
        + '<span class="ss-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 4.6 4.6 1.9-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M19 15l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/></svg></span>'
        + '<span>AI 查词「' + escapeHtml(q) + '」</span><span class="ss-hint">回车</span></button>';
    }
    for(const p of hits){
      html += '<button class="ss-item" type="button" data-file="' + p.file + '">'
        + '<span class="ss-ico">' + p.icon + '</span><span class="ss-name">' + escapeHtml(p.name) + '</span>'
        + '<span class="ss-desc">' + escapeHtml(p.desc || '') + '</span></button>';
    }
    if(!html && !q) html = '<div class="ss-empty">输入中文搜功能跳转；输入英文单词 AI 查词（自动加入词库）</div>';
    else if(!html) html = '<div class="ss-empty">没有匹配的功能' + (isEn ? '，可回车用 AI 查这个词' : '') + '</div>';
    // design/83: result cards belong to a query term — when a new term is typed (before Enter), the old term's cards are discarded; empty query keeps no cards
    const card = list.querySelector('.ss-card');
    const keep = (card && q && card.dataset.word === q) ? card.outerHTML : '';
    list.innerHTML = html + keep;
    show();
  }

  function ssCardHtml(inner, word){
    return '<div class="ss-card"' + (word ? ' data-word="' + escapeHtml(word) + '"' : '') + '>' + inner + '</div>';
  }

  /* ═══ SS-DICT-LOCAL-1 (11-04, she reported "Ctrl+K word lookup is too slow") ═══
     First cut at speeding up lookup: **check local data first; on a hit, send no AI request**.
     Why it's worth doing: most words she looks up are in the six official word books (10,154 entries; 6,462 words after dedupe),
     whose definitions / IPA / parts of speech are already local — no reason to wait for an AI round trip.
     Two data sources:
       ① DATA.words — words she previously looked up with AI and that are in the word bank (including ones she added herself), closest to her own records
       ② data/official-banks/_index.json — deduped merge of the six word books (418KB raw / 163KB gzip)
          Lazy-loaded: fetch only on first real use; then kept in memory; failures are silent (retry next time)
     ⚠️ Only normalize inflections in the "strip suffix" direction (objections → objection); no reverse derivation.
     On a hit **do not write to the word bank**: a lookup card is for looking up, not adding; unless she clicks Add to Word Bank, DATA.words must not change.
     (Behavior of the original AI path is unchanged: AI lookup still auto-adds to the word bank — a product decision she approved earlier.) */
  var _ssDictIdx = null;          // null = not loaded  [] = load complete (may be empty)
  var _ssDictIdxLoading = null;
  var _ssDictIdxFailed = false;
  var _ssDictMap = null;          // Map(lower(en) -> [en,cn,pos,ipa])

  function ssDictLoadIndex(){
    if(_ssDictIdx) return Promise.resolve(_ssDictIdx);
    if(_ssDictIdxFailed) return Promise.resolve(null);
    if(_ssDictIdxLoading) return _ssDictIdxLoading;
    /* 🔴 11-04 B2 red-2 (added in v773): this fetch originally had **no timeout**. When a request hung
       (connection stalled, weak network dropping packets but no RST), _ssDictIdxLoading stayed non-empty forever and _ssDictIdxFailed was never set,
       so the "don't fall through to AI while loading" guard below stayed true — words in the word books always showed "wait and press Enter again",
       and **words outside the books never triggered AI either**, leaving lookup permanently unusable. Before the change (v769), this scenario at least fell through to AI.
       Fix: AbortController + a hard 20-second timeout. Why 20s: at 40KB/s the index measurably takes 13s (the slowest real value under throttling),
       at an extreme 30KB/s it's about 17s proportionally, so 20s covers it. A truly dead connection won't recover on its own; failing after 20s is far better than hanging forever.
       A timeout is treated as **failure** (_ssDictIdxFailed = true) and falls through to AI as before — better to use AI than to leave her unable to look up a word. */
    var dictIdxAbort = typeof AbortController === 'function' ? new AbortController() : null;
    var dictIdxTimer = dictIdxAbort ? setTimeout(function(){ try{ dictIdxAbort.abort(); }catch(e){} }, 20000) : null;
    _ssDictIdxLoading = fetch('data/official-banks/_index.json', dictIdxAbort ? { signal: dictIdxAbort.signal } : undefined)
      .then(function(r){ if(!r || !r.ok) throw new Error('HTTP ' + (r ? r.status : 'x')); return r.json(); })
      .then(function(j){
        var rows = (j && Array.isArray(j.w)) ? j.w : [];
        var map = Object.create(null);
        for(var i = 0; i < rows.length; i++){
          var row = rows[i];
          if(!row || !row[0]) continue;
          var k = String(row[0]).trim().toLowerCase();
          if(k && !map[k]) map[k] = row;      // First seen wins (when the six books overlap, keep the first one)
        }
        _ssDictMap = map;
        _ssDictIdx = rows;
        _ssDictIdxLoading = null;
        if(dictIdxTimer) clearTimeout(dictIdxTimer);   // Clear it on success too; don't leave an extra 20-second timer hanging on the page
        return rows;
      })
      .catch(function(){
        /* Covers two cases: ① real failure (HTTP error / parse error) ② aborted by the 20-second timeout (AbortError).
           Both are treated as failure — the next page load resets _ssDictIdxFailed and tries again. */
        _ssDictIdxFailed = true;
        _ssDictIdxLoading = null;
        if(dictIdxTimer) clearTimeout(dictIdxTimer);
        return null;
      });
    return _ssDictIdxLoading;
  }

  /* Common inflection normalization: only try in the strip-suffix direction, at most three rounds (don't chase cases like unhappiness) */
  function _ssDictVariants(w){
    var out = [];
    var seen = {};
    function push(x){ if(x && x.length >= 2 && !seen[x]){ seen[x] = 1; out.push(x); } }
    push(w);
    var base = w;
    for(var round = 0; round < 3; round++){
      var nxt = null;
      if(/(ies)$/.test(base) && base.length > 4) nxt = base.slice(0, -3) + 'y';
      else if(/(ves)$/.test(base) && base.length > 4) nxt = base.slice(0, -3) + 'f';
      else if(/(es)$/.test(base) && base.length > 3) nxt = base.slice(0, -2);
      else if(/(s)$/.test(base) && base.length > 3 && !/(ss|us|is)$/.test(base)) nxt = base.slice(0, -1);
      else if(/(ied)$/.test(base) && base.length > 4) nxt = base.slice(0, -3) + 'y';
      else if(/(ed)$/.test(base) && base.length > 4) nxt = base.slice(0, -2);
      else if(/(ing)$/.test(base) && base.length > 5) nxt = base.slice(0, -3);
      else if(/(est)$/.test(base) && base.length > 5) nxt = base.slice(0, -3);
      if(!nxt) break;
      push(nxt);
      /* Doubled consonants (stopped → stop / running → run): drop the duplicated letter and try one more round */
      if(/([b-df-hj-np-tv-z])\1$/.test(nxt)) push(nxt.slice(0, -1));
      base = nxt;
    }
    return out;
  }

  /* Look up locally: returns {en,cn,pos,ipa,src} or null */
  function ssDictLookup(q){
    var key = ssNormQuery(q);
    if(!key) return null;
    var variants = _ssDictVariants(key);
    /* ① Her word bank (DATA.words) — records she already has take priority */
    var mine = DATA.words || [];
    if(mine.length){
      for(var v = 0; v < variants.length; v++){
        var target = variants[v];
        for(var i = 0; i < mine.length; i++){
          var w = mine[i];
          if(!w) continue;
          if(String(w.en || '').trim().toLowerCase() === target && w.cn){
            return { en: String(w.en || '').trim(), cn: String(w.cn || ''), pos: ssNormPos(w.pos || ''), ipa: String(w.ipa || ''), src: 'words' };
          }
        }
      }
    }
    /* ② Official word-book index (query only if loaded; if not loaded, return null first and don't block this lookup) */
    if(_ssDictMap){
      for(var v2 = 0; v2 < variants.length; v2++){
        var row = _ssDictMap[variants[v2]];
        if(row && row[1]){
          return { en: String(row[0]).trim(), cn: String(row[1] || ''), pos: ssNormPos(row[2] || ''), ipa: String(row[3] || ''), src: 'bank' };
        }
      }
    }
    return null;
  }

  async function aiLookup(word){
    const wq = ssNormQuery(word);
    /* SS-DICT-LOCAL-1: check local first; on a hit, show the card directly, send no request, and don't touch the word bank.
       On a miss (or while the index is still loading), fall through to the AI path below exactly as before — behavior is identical to pre-change. */
    if(!ssHasCn(wq)){
      let local = ssDictLookup(wq);
      /* Index not loaded yet on the first lookup: wait for it once (cap 1.5s), then query again once loaded.
         Why not wait indefinitely: 418KB can take several seconds online / on a weak network, and she shouldn't just sit waiting; if it isn't ready in 1.5s, go to AI,
         and the next lookup will hit locally anyway because the index is then present (or prewarming has finished). */
      if(!local && !_ssDictIdx && !_ssDictIdxFailed){
        await Promise.race([
          ssDictLoadIndex().catch(function(){ return null; }),
          new Promise(function(res){ setTimeout(res, 1500); })
        ]);
        local = ssDictLookup(wq);
      }
      /* 🔴 11-04 B2 P2-1: when the index is **genuinely still loading**, just not ready (_ssDictIdxLoading non-empty),
         we must not fall through to the AI path. Reason: the AI path auto-writes the word into her word bank (a product decision she approved earlier),
         so the same word behaves differently "before index ready" vs "after index ready" — a first lookup on a slow network writes an AI-generated entry,
         while later local hits don't write, polluting the word bank. Measured in B2 at 40KB/s:
         the index takes 13s, and three consecutive lookups of in-book words in that window all went to AI.
         Changed here to show a one-line hint and not fall through to AI; local hits resume automatically once the index is loaded.
         **Only on real failure (_ssDictIdxFailed) do we fall through to AI as before** — in that case she must not be left unable to look up a word. */
      if(!local && _ssDictIdxLoading && !_ssDictIdxFailed){
        _ssAiBusy = false;
        var loadingInner = '<div class="sc-head"><span class="sc-en">' + escapeHtml(wq) + '</span></div>'
          + '<div class="sc-cn">词库正在加载，稍等再回车</div>';
        var loadingCard = list.querySelector('.ss-card');
        if(loadingCard) loadingCard.outerHTML = ssCardHtml(loadingInner, wq);
        else list.insertAdjacentHTML('beforeend', ssCardHtml(loadingInner, wq));
        show();
        return;
      }
      if(local){
        /* 🔴 11-04 B2 red-1: the local hit is a new early return; the old code only cleared _ssAiBusy and didn't increment the token.
           As a result, when an old AI response still in flight came back, the token check still passed and it rendered the card as usual **and called hubSave to write the word bank**.
           Measured in B2 (AI delay 3.5s): looked up gewu (waiting on AI) → immediately switched to potential (local hit, correct card)
           → 3.5s later the card was overwritten back to gewu and gewu appeared in the word bank. Incrementing the token makes stale responses get dropped unconditionally. */
        _ssAiToken++;
        _ssAiBusy = false;
        const lInner = '<div class="sc-head"><span class="sc-en">' + escapeHtml(local.en) + '</span>'
          + '<button class="sc-speak" type="button" data-speak="' + escapeHtml(local.en) + '" aria-label="朗读">'
          + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 6a9 9 0 0 1 0 12"/></svg></button>'
          + (local.ipa ? '<span class="sc-ipa">' + escapeHtml(local.ipa) + '</span>' : '') + '</div>'
          + '<div class="sc-cn">' + (local.pos ? '<b>' + escapeHtml(local.pos) + '</b> ' : '') + escapeHtml(local.cn) + '</div>'
          + '<div class="sc-actions">'
          + '<button class="ss-item sc-link" type="button" data-local-add="' + escapeHtml(local.en) + '" data-local-cn="' + escapeHtml(local.cn) + '" data-local-pos="' + escapeHtml(local.pos) + '" data-local-ipa="' + escapeHtml(local.ipa) + '">加入词库</button>'
          + '<button class="ss-item sc-link" type="button" data-file="practice.html">去背词页背诵 →</button>'
          + '</div>';
        const lc = list.querySelector('.ss-card');
        if(lc) lc.outerHTML = ssCardHtml(lInner, wq); else list.insertAdjacentHTML('beforeend', ssCardHtml(lInner, wq));
        show();
        return;
      }
    }
    // design/83: pressing Enter during an active lookup — ignore the same term to avoid duplicates; don't block a different term; the new request supersedes the old one
    // (When the old response returns, the `token !== _ssAiToken` check already discards it, and finally resets _ssAiBusy by token too)
    if(_ssAiBusy && wq === _ssAiQuery){ return; }
    _ssAiQuery = wq;
    _ssAiBusy = true;
    const token = ++_ssAiToken;
    let card = list.querySelector('.ss-card');
    const loading = ssCardHtml('<div class="sc-cn muted">AI 正在查询「' + escapeHtml(word) + '」…</div>', wq);
    if(card) card.outerHTML = loading; else list.insertAdjacentHTML('beforeend', loading);
    show();
    try{
      const messages = [
        { role:'system', content:
'你是雅思词库助手。查询用户给的英文单词或词组，只输出严格 JSON（不要 markdown 围栏、不要解释）：\n'
+ '{"en":"原词小写","ipa":"英式音标，如 /ɡɪv ʌp/，查不到留空字符串","pos":"词性缩写，多个用;分隔（如 n. 或 n.;v.），词组留空字符串","cn":"简明中文释义；多词性时按词性顺序用；分隔对应"}' },
        { role:'user', content: word }
      ];
      /* SS-DICT-LOCAL-1: enable json_mode for lookup — make the upstream use response_format=json_object,
         cutting the "explain first, then output" trial-and-error, with fewer output tokens and a slightly faster round trip. Fields are unchanged; aiJson tolerance and the error-card path are as before. */
      const content = await callRelay('words', messages, 0.3, { json_mode: true, max_tokens: 256 });
      if(token !== _ssAiToken) return;
      const r = aiJson(content);
      if(!r || !r.en || !r.cn) throw new Error('AI 返回格式异常，请稍后重试');
      const en = String(r.en).trim().toLowerCase();
      const cn = String(r.cn).trim();
      const pos = ssNormPos(r.pos);
      const ipa = String(r.ipa || '').trim();
      if(!en) throw new Error('AI 返回的单词为空');
      let existed = false;
      let dup = null;
      let addedId = null;   // design/83: id of the word newly added this time (for the Undo button; revived words take the add branch too)
      (DATA.words || []).forEach(w => { if(String(w.en || '').trim().toLowerCase() === en) dup = w; });
      // Mastered/deleted (tombstoned): explicitly running AI lookup on it = a clear "add it back" → revoke the tombstone so the next merge won't wipe it
      const _revived = !dup && isWordTombstoned(en) && clearWordTombstone(en);
      if(dup){
        existed = true;
        if(!dup.pos && pos) dup.pos = pos;
        if(!dup.ipa && ipa) dup.ipa = ipa;
        if(!dup.cn && cn) dup.cn = cn;
      } else {
        const w = ssNewWord(en, cn);
        w.pos = pos; w.ipa = ipa;
        DATA.words.push(w);
        addedId = w.id;
      }
      hubSave();
      const tag = existed ? '✓ 已在词库（释义已补全）'
        : (_revived ? '✓ 已重新加入词库（已从「已掌握」移回）' : '✓ 已自动加入词库（去「单词」页可背诵）');
      // design/83: speaker playback (reuse site-wide speakQuestion, en-GB) + action row (Go memorize / Undo add)
      const speakBtn = '<button class="sc-speak" type="button" data-speak="' + escapeHtml(en) + '" aria-label="朗读">'
        + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 6a9 9 0 0 1 0 12"/></svg></button>';
      const inner = '<div class="sc-head"><span class="sc-en">' + escapeHtml(en) + '</span>' + speakBtn
        + (ipa ? '<span class="sc-ipa">' + escapeHtml(ipa) + '</span>' : '') + '</div>'
        + '<div class="sc-cn">' + (pos ? '<b>' + escapeHtml(pos) + '</b> ' : '') + escapeHtml(cn) + '</div>'
        + '<div class="sc-tag">' + tag + '</div>'
        + '<div class="sc-actions">'
        + '<button class="ss-item sc-link" type="button" data-file="practice.html">去背词页背诵 →</button>'
        + (!existed ? '<button class="ss-item sc-link" type="button" data-undo-en="' + escapeHtml(en) + '" data-undo-id="' + escapeHtml(String(addedId || '')) + '">撤销（不加入词库）</button>' : '')
        + '</div>';
      card = list.querySelector('.ss-card');
      if(card) card.outerHTML = ssCardHtml(inner, wq);
      toast(existed ? '「' + en + '」已在词库' : (_revived ? '「' + en + '」已重新加入词库' : '「' + en + '」已加入词库'));
    }catch(e){
      if(token !== _ssAiToken) return;
      const msg = (e && e.message) ? e.message : '查询失败';
      let inner = '<div class="sc-err">「' + escapeHtml(word) + '」查询失败：' + escapeHtml(msg) + '</div>';
      card = list.querySelector('.ss-card');
      if(card) card.outerHTML = ssCardHtml(inner, wq);
    }finally{
      if(token === _ssAiToken) _ssAiBusy = false;
    }
  }

  /* 11-04 SS-DICT-WARM-1 (follow-up to her 11-04 report that "looking up a word is too slow"): prefetch the dictionary index on site entry.
     B1 measurement: hitting Ctrl+K immediately after the page opens takes 0.9~1.2 s, while local lookup itself is only 6~22ms,
     and that whole gap is spent on the first fetch and parse of data/official-banks/_index.json (six official wordbooks deduplicated/merged into 6462 entries,
     gzip 163KB). That is exactly her pattern of "searching as soon as the home page loads", so don't wait for focus to start the fetch.
     Timing: **after load**, fetch in idle only — never let prefetch compete with first paint for bandwidth
     (the W1 preload incident slowed FCP by doing exactly that). Browsers without requestIdleCallback fall back to 1500ms.
     Fail silently: ssDictLoadIndex catches on its own and sets _ssDictIdxFailed; one failure does not trigger repeated retries.
     Leave the two warm-up hooks at focus / input below untouched as a fallback. Prefetch only; don't change match logic and don't touch the wordbook. */
  (function warmDictIndex(){
    function start(){
      if(typeof window.requestIdleCallback === 'function'){
        window.requestIdleCallback(function(){ ssDictLoadIndex(); }, { timeout: 3000 });
      }else{
        setTimeout(ssDictLoadIndex, 1500);
      }
    }
    if(document.readyState === 'complete') start();
    else window.addEventListener('load', start, { once: true });
  })();

  input.addEventListener('focus', function(){ renderMatch(); ssDictLoadIndex(); });
  input.addEventListener('input', function(){ renderMatch(); ssDictLoadIndex(); });
  /* design/83: native type=search fires only search, not input; when results are cleared the panel must go back to its empty state.
     Note that in Chrome, Escape also clears the value and fires search — the Escape branch has just closed the panel + blurred,
     and the input is already unfocused at that point, so skip re-rendering or the search event will pop the panel open again. */
  input.addEventListener('search', () => {
    if(document.activeElement !== input) return;
    renderMatch();
  });
  // design/83: keyboard-selectable items inside the panel (excludes action buttons in result cards; only ss-ai lookup entries + feature-jump items)
  function ssNavItems(){
    return Array.prototype.filter.call(list.querySelectorAll('.ss-item'), el => !el.closest('.ss-card'));
  }
  function ssClearActive(){
    list.querySelectorAll('.ss-active').forEach(el => el.classList.remove('ss-active'));
  }
  function gotoFile(f){ hide(); input.value = ''; location.href = f; }

  input.addEventListener('keydown', (e) => {
    if(e.isComposing || e.keyCode === 229) return;   // design/83: don't intercept arrow keys/Enter while the Chinese IME is composing
    const nav = ssNavItems();
    if(e.key === 'ArrowDown' || e.key === 'ArrowUp'){
      if(!nav.length) return;
      e.preventDefault();
      let idx = nav.findIndex(el => el.classList.contains('ss-active'));
      if(e.key === 'ArrowDown') idx = (idx + 1) % nav.length;                       // wrap around when moving down; never go out of bounds
      else idx = (idx <= 0 ? nav.length - 1 : idx - 1);                             // wrap around when moving up
      ssClearActive();
      nav[idx].classList.add('ss-active');
      nav[idx].scrollIntoView({ block:'nearest' });
      return;
    }
    if(e.key === 'Enter'){
      const q = ssNormQuery(input.value);
      if(!q) return;
      const active = list.querySelector('.ss-item.ss-active');
      if(active){
        if(active.dataset.file){ gotoFile(active.dataset.file); return; }
        if(active.dataset.ai){ if(!ssHasCn(q)) aiLookup(q); return; }
      }
      if(ssHasCn(q)){
        const hits = ssMatchPages(q);
        if(hits[0]){ gotoFile(hits[0].file); }
        return;
      }
      aiLookup(q);   // English: AI word lookup
    } else if(e.key === 'Escape'){
      ssClearActive();
      hide(); input.blur();
    }
  });
  panel.addEventListener('mousedown', (e) => {
    const fileBtn = e.target.closest('[data-file]');
    if(fileBtn){
      e.preventDefault();
      gotoFile(fileBtn.dataset.file);
      return;
    }
    const aiBtn = e.target.closest('[data-ai]');
    if(aiBtn){
      e.preventDefault();
      const q = ssNormQuery(input.value);
      if(q && !ssHasCn(q)) aiLookup(q);
    }
  });
  /* design/83: result-card actions (speaker read-aloud / undo add) — click delegation + stopPropagation */
  panel.addEventListener('click', (e) => {
    /* SS-DICT-LOCAL-1: "Add to wordbook" on the local-lookup card — nothing is added unless she clicks (lookup != add).
       It uses the same site-wide ssNewWord + hubSave path, with field semantics identical to the AI path; it just doesn't overwrite values she already has. */
    const addBtn = e.target.closest('[data-local-add]');
    if(addBtn){
      e.stopPropagation();
      const en = String(addBtn.dataset.localAdd || '').trim();
      const cn = String(addBtn.dataset.localCn || '').trim();
      const pos = String(addBtn.dataset.localPos || '').trim();
      const ipa = String(addBtn.dataset.localIpa || '').trim();
      if(!en) return;
      const low = en.toLowerCase();
      let dup = null;
      (DATA.words || []).forEach(w => { if(String(w.en || '').trim().toLowerCase() === low) dup = w; });
      try{
        if(dup){
          if(!dup.pos && pos) dup.pos = pos;
          if(!dup.ipa && ipa) dup.ipa = ipa;
          if(!dup.cn && cn) dup.cn = cn;
          hubSave();
          toast('「' + en + '」已在词库');
        }else{
          const w = ssNewWord(en, cn);
          w.pos = pos; w.ipa = ipa;
          DATA.words.push(w);
          hubSave();
          clearWordTombstone(en);
          toast('「' + en + '」已加入词库');
        }
      }catch(_e){ toast('加入词库失败，请重试'); }
      return;
    }
    const sp = e.target.closest('.sc-speak');
    if(sp){
      e.stopPropagation();
      speakQuestion.speak(sp.dataset.speak || '', sp);
      return;
    }
    const undoBtn = e.target.closest('[data-undo-en]');
    if(undoBtn){
      e.stopPropagation();
      const en = undoBtn.dataset.undoEn || '';
      const wid = undoBtn.dataset.undoId || '';
      if(wid){
        const idx = (DATA.words || []).findIndex(w => w.id === wid);
        if(idx >= 0) DATA.words.splice(idx, 1);   // remove the entry added this time (by the id recorded at push)
      }
      addWordTombstone(en);   // write a tombstone (internally also clear revivedIds) so cloud sync won't union the word back in
      hubSave();
      const c = undoBtn.closest('.ss-card');
      if(c) c.outerHTML = '<div class="ss-card"><div class="sc-cn">已撤销，「' + escapeHtml(en) + '」不会进入背词列表</div></div>';
      toast('已撤销，「' + en + '」不会进入背词列表');
    }
  });
  /* 🔴 LISTEN-LEAK-1 (10-29): this used to be bound directly on document with no guard at all.
     Every soft-navigation round, `injectNav()` rebuilds the top bar/sidebar → brand-new input/panel nodes here →
     one more permanent document:click listener per round (measured: that item went from 10 to 49 after 6 rounds).
     ⚠️ The trap A2 flagged: putting `__ssDocBound` on `input` alone is not enough —
        every round's input is a new node with no marker, so the guard does nothing and it still binds once per round.
        Switching to a window guard + a closure capturing the current panel is no better: that panel is replaced by innerHTML next round,
        and the new search box loses "click outside to collapse" (fix A, break B).
     Correct fix = bind once globally and look up the current panel by id inside the handler; whether nodes are old or new, always act on the live node. */
  if(!window.__ssDocBound){
    window.__ssDocBound = true;
    document.addEventListener('click', (e) => {
      const _p = document.getElementById('ssPanel');
      if(!_p || _p.hidden) return;
      if(!e.target.closest('.side-search-wrap')) _p.hidden = true;
    });
  }
}

/* ===== Exam-page Option panel (☰ menu: Colour / Size) =====
   10/12 mockup 104 v4 unified rollout: the bank.html question page and writing.html essay page share the same shell
   (shellHtml/examShellHtml inject .ex-menubtn / .ex-option), but writing.html does not load bank.js
   → the interaction must live in common.js (loaded site-wide), or the ☰ on the writing page does nothing.
   Colour = name=exCt (invert the whole screen; class on #examRoot) / Size = name=exTs (three font-size levels; on .ex-split).*/
window.showOptSub = function(which){
  var main = document.getElementById('exOptMain');
  var subC = document.getElementById('exOptColour');
  var subS = document.getElementById('exOptSize');
  var back = document.querySelector('.ex-opback');
  if(main) main.style.display = which ? 'none' : '';
  if(subC) subC.style.display = which === 'colour' ? 'block' : 'none';
  if(subS) subS.style.display = which === 'size' ? 'block' : 'none';
  if(back) back.style.display = which ? '' : 'none';
  var h3 = document.querySelector('#exOptionPanel h3');
  if(h3) h3.textContent = which === 'colour' ? 'Colour' : which === 'size' ? 'Size' : 'Option';
};
document.addEventListener('click', (e) => {
  var t = e.target, el;
  if((el = t.closest && t.closest('.ex-menubtn'))){
    var op = document.getElementById('exOptionPanel');
    if(op){ op.classList.toggle('on'); window.showOptSub(null); }
    return;
  }
  if(t.closest && t.closest('[data-opclose]')){
    var op2 = document.getElementById('exOptionPanel');
    if(op2) op2.classList.remove('on');
    return;
  }
  if(t.closest && t.closest('[data-opback]')){ window.showOptSub(null); return; }
  if((el = t.closest && t.closest('.ex-oprow[data-sub]'))){ window.showOptSub(el.getAttribute('data-sub')); return; }
  /* Click blank area of the panel (target is the panel itself, not a list/button) → close */
  if(t.classList && t.classList.contains('ex-option')){
    t.classList.remove('on');
    return;
  }
});
document.addEventListener('change', (e) => {
  var t = e.target;
  if(t.matches && t.matches('#examRoot [name="exTs"]')){
    var sp = document.getElementById('exSplit'); if(!sp) return;
    sp.classList.toggle('ts-large', t.value === 'large');
    sp.classList.toggle('ts-xl', t.value === 'xl');
    sp.style.setProperty('--exfs', t.value === 'large' ? '23px' : t.value === 'xl' ? '27px' : '');
    var p1 = document.getElementById('exOptionPanel');
    if(p1) p1.classList.remove('on');   /* Close the panel immediately after choosing a font size — it is an inset:0 full-screen overlay; leaving it open blocks every click behind it (hit in v4 testing) */
    return;
  }
  if(t.matches && t.matches('#examRoot [name="exCt"]')){
    var root = document.getElementById('examRoot'); if(!root) return;
    root.classList.toggle('ct-dark', t.value === 'dark');
    root.classList.toggle('ct-yellow', t.value === 'yellow');
    var p2 = document.getElementById('exOptionPanel');
    if(p2) p2.classList.remove('on');
    return;
  }
});

/* ===== Site-wide glass bottom dock (shown on mobile ≤860px as the primary bottom navigation; desktop uses the sidebar, so hidden there) ===== */
/* ==========================================================================
   10/4 17:55 mobile bottom dock regrouping (raised by her at 17:12 + approved by her at 17:54 as Plan A)

   Her words (17:12):
     "5 tabs… the first one is definitely Home, then group a few of the remaining tabs and put them on one page,
       group a few onto one page… the second could be Plans, the third could be Study,
       tap into Study and you can choose vocabulary, speaking, writing, sentences, etc.,
       oh right, and Plans and Timer can go in one section too, and so on"
   Approval (17:54): **Plan A, 4 slots**; the "Me" group has **no wrongbook** (she doesn't use it often),
     the Me group has only **Review / VIP / Settings** (3 items).

   ── Why the change (what's wrong now) ────────────────────────────────────────────
   Old dock = 4 slots + "More"; of 13 pages, **8 were all buried in the "More" sheet** (vip/review/corpus/
   writing/timer/settings/wrongbook) — pages like sentences, writing and timer, which are **used every day**, were on the
   second level, so finding anything meant "tap More → look again". She reported "can't find the entry" at 12:10 once; this is a complete rebuild.

   ── New structure (GROUPED_DOCK, single source of truth) ──────────────────────────
     Home   → direct to home.html (she made it explicit at 17:12: "the first one is definitely Home")
     Plans  → group: plans / timer (her words: "Plans and Timer can go in one section too")
     Study  → group: practice / speaking / writing / corpus (approved at 17:54: no timer)
     Me     → group: review / vip / settings

   ── Why some groups don't open a list but jump straight to a page ──────────────────
   Home group has only 1 item → a list would be one pointless extra tap, so jump directly. At 17:54 she asked "should Plans also show a list?",
   and chose "show it" → the Plans group still shows a list even with only 2 items, keeping all 4 slots consistent (any slot behaves the same way).

   ── Where did the wrongbook go ───────────────────────────────────────────────────
   At 17:54 she said outright, "I don't think my section has this wrongbook" — but the file really exists (entry in writing.html,
   also in the sidebar). **This round removes it from the "Me" group as she asked**, but **does not delete the page or the sidebar entry**
   (she can still enter from the sidebar/writing page if she wants it later). ⚠️ If she later finds she needs it again, just add it back to the "Me" group.
   ========================================================================== */

/* 11-12 she approved "don't keep the wrongbook": the writing-page review section and the PAGES compatibility entry have both been cleaned up. */

/* Group definitions: the single source of structure. g.page present = direct jump; no page = open the group panel. */
const GROUPED_DOCK = [
  { id:'index',  label:'首页', icon:'<path d="M3 11l9-8 9 8M5 10v10h14V10"/>', page:'index' },
  /* 🔴 10-21 22:4x after Timer was removed, the Plans group had only "Plans" left → the intermediate plans-hub lost its purpose (her words at 22:1x:
     "shouldn't tapping the Plans module just take you straight to Plans?"). Changed here to **direct to plans.html**,
     one fewer tap; plans-hub.html is now an orphan page (keep the file for now, rollback is always available). */
  { id:'plans',  label:'计划', icon:'<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4M16 2v4"/>',
    page:'plans', members:['plans'] },
  /* 🔴 11-05 add a "Review" entry on mobile (the real cause of her "can't get to the timeline page" report) —
     on mobile the entire top bar #mainNav is display:none, and the three links "Review / Scores / Timeline" live only in the top-bar submenu,
     while the "Review" card on the home page is also invisible at w=0 on mobile → mobile users have **no reachable path at all** to the review page,
     let alone landing directly on "Timeline". Add a direct slot here, inserted after "Plans" and before "Me".
     - page:'review': direct to review.html (this group has only 1 item, so no members needed, same rule as the Home group).
     - icon takes the bare path string from ICON.review: injectGlobalDock wraps it in <svg viewBox…> itself via svgOf(),
       passing ICON.review directly (already a full <svg>) would produce nested svg tags.
     - ⚠️ the dock href is built from PAGES[g.page].file (see injectGlobalDock), and **the chain does not accept a query** —
       so this can only land on bare review.html (at the top of the overview card); it can't land straight on the record/timeline tab;
       adding ?sub=record would require adding (g.query||'') to the href construction in injectGlobalDock, a change outside the allowed area,
       already escalated to the lead for a decision; not doing it unilaterally in this pass. */
  { id:'review', label:'回顾', icon:'<path d="M5 4v16h15"/><path d="M9 14v4M13 10v8M17 6v12"/>', page:'review' },
  { id:'study',  label:'学习', icon:'<path d="M4 19.5V6a2 2 0 0 1 2-2h13v18H6a2 2 0 0 1-2-1.5z"/><path d="M4 19.5A2 2 0 0 1 6 18h13"/>',
    page:'study',     members:['practice','speaking','writing','bank','corpus'] },
  /* timer was already removed from members back on 10-21 (commit 47d39f9); leave it alone here. */
  /* 11-05: remove 'review' from me.members — prevent dock highlight drift (review.html is now caught by the new review group above;
     if two groups both claim it, dockGroupOfPage takes whichever matches first and the highlight becomes unstable).
     The Me group page (me.html) itself is unaffected: it matches via g.page==='me' (by page, not members);
     the "Review" card inside the Me group page is **left untouched** — deleting the card would remove an entry she may already be using, a change she didn't ask for. */
  { id:'me',     label:'我的', icon:'<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
    page:'me',        members:['vip','settings'] }
];

/* Which dock group the current page belongs to — injectGlobalDock (first-paint highlight) and updateActiveNav (soft-nav highlight)
   share this single check to avoid the two drifting apart (it drifted once: after the probe tapped into writing.html from the Study group, the dock went all grey). */
function dockGroupOfPage(file){
  if(!file) return null;
  /* Group landing pages are their own dock groups; without this alias none of the five slots lit up on them. */
  const GROUP_PAGE_ALIAS = { 'plans-hub.html':'plans', 'study.html':'study', 'me.html':'me' };
  if(GROUP_PAGE_ALIAS[file]) return GROUP_PAGE_ALIAS[file];
  const byId = id => PAGES.find(x => x.id === id);
  for(const g of GROUPED_DOCK){
    if(g.page && (byId(g.page) || {}).file === file) return g.id;
    if(g.members && g.members.some(m => (byId(m) || {}).file === file)) return g.id;
  }
  return null;
}

function injectGlobalDock(){
  if(document.getElementById('hubDock')) return;
  const current = _hubCurrentFile || normalizePageFile(location.pathname.split('/').pop() || 'home.html');
  const pageById = id => PAGES.find(x => x.id === id);
  const curGroup = dockGroupOfPage(current);

  const svgOf = raw => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + raw + '</svg>';
  let inner = '';
  for(const g of GROUPED_DOCK){
    const on = (g.id === curGroup) ? ' active' : '';
    /* 10/4 18:42 she approved "I just need one whole screen" -> all four slots are **<a> links straight to a full page**:
       Home -> home.html; Plans/Study/Me -> their own group pages (plans-hub / study / me).
       Modules inside a group then jump to the original pages via cards on the group page (plans.html / timer.html / …); original pages need zero changes. */
    const file = (pageById(g.page) || {}).file || (g.page + '.html');
    inner += '<a class="ui-menu-item dock-group-item' + on + '" href="' + file + '"'
      + ' data-dock-group="' + g.id + '" data-id="' + g.page + '"'
      + ' title="' + g.label + '">'
      + svgOf(g.icon) + '<span>' + g.label + '</span></a>';
  }
  const dock = document.createElement('nav');
  dock.id = 'hubDock';
  dock.className = 'ui-menu ui-menu-grouped';
  dock.setAttribute('aria-label', '快捷导航');
  dock.innerHTML = inner;
  /* Evening of 10/8: inject the dock only on devices with a real touchscreen + narrow viewport (same criteria as the media query in common.css).
     On desktop zoomed to 150%, the width may be <860px but the pointer is still a mouse → don't inject and don't add has-dock (not even the clearance). */
  const isTouchPhone = (() => { try { return window.matchMedia('(max-width:860px) and (hover:none) and (pointer:coarse)').matches; } catch (e) { return false; } })();
  if (!isTouchPhone) return;
  document.body.appendChild(dock);
  document.body.classList.add('has-dock');

  /* 10/2 dock redesign (approved by her): measure the dock's real height and write it into :root as --dock-h.
     Site-wide "content clearance / floating-button anchor / toast / quota bar" all read this variable; never hard-code 88px.
     Why it must be measured: safe-area (iPhone 34 / iPad 20) plus system font scaling both make the height fluctuate,
     and a hard-coded number is guaranteed to mismatch on a real device — this batch exists to kill the "20px ghost white band above the dock".
     The h > 0 guard is mandatory: in immersive mode (mock exam / full-screen vocabulary) the dock is display:none and rect height is 0,
     writing that anyway would set --dock-h to 0px and collapse the clearance. */
  const syncDockH = () => {
    const h = Math.round(dock.getBoundingClientRect().height);
    if(h > 0) document.documentElement.style.setProperty('--dock-h', h + 'px');
  };
  syncDockH();
  if(window.ResizeObserver) new ResizeObserver(syncDockH).observe(dock);
  window.addEventListener('resize', syncDockH);
  if(document.fonts && document.fonts.ready) document.fonts.ready.then(syncDockH, () => {});
}


/* ===== Site-wide + floating button (removed; on 9/16 Zhi Zhi said she didn't know what it was for: site-wide only the Plans page had a data-fab-add hook,
   and the fab hung off body and survived soft navigation; on every other page tapping it silently did nothing = a dead button. The old injectFab() has been deleted.) ===== */

/* ===== S-1 (10-24) unified search-box clear button =====
   Bind once, works site-wide: listen for input on `.ui-field-search-in` → show ✕ when there's a value, hide it when empty;
   tap ✕ → clear + **dispatch an input event** (dispatching is mandatory, otherwise the page's own filter logic doesn't know the value was cleared,
   the easiest step to miss) + put focus back in the input.
   ⚠️ Only serves the new class `.ui-field-search`; do not touch any behavior of `.ui-search-input` (hard line). */
function initSearchClear(){
  const bindOne = inp => {
    if(inp.__fsBound) return;
    inp.__fsBound = true;
    const wrap = inp.closest('.ui-field-search');
    if(!wrap) return;
    const btn = wrap.querySelector('.ui-field-clear');
    if(!btn) return;
    const sync = () => { btn.hidden = !(inp.value || '').length; };
    inp.addEventListener('input', sync);
    btn.addEventListener('click', () => {
      inp.value = '';
      sync();
      inp.focus();
      /* Dispatch input so the page's filter logic learns "value cleared" — without it the list stays in its filtered state */
      try{ inp.dispatchEvent(new Event('input', { bubbles: true })); }catch(e){}
    });
    sync();
  };
  document.querySelectorAll('.ui-field-search-in').forEach(bindOne);
  /* Idempotent: soft navigation swaps main and inserts new nodes, so use MutationObserver to catch inputs inserted later */
  if(!window.__fsObserver && window.MutationObserver){
    window.__fsObserver = new MutationObserver(muts => {
      for(const m of muts){
        (m.addedNodes || []).forEach(n => {
          if(n.nodeType !== 1) return;
          if(n.matches && n.matches('.ui-field-search-in')) bindOne(n);
          if(n.querySelectorAll) n.querySelectorAll('.ui-field-search-in').forEach(bindOne);
        });
      }
    });
    try{
      window.__fsObserver.observe(document.body, { childList: true, subtree: true });
    }catch(e){}
  }
}

/* ===== Instant search on list pages (used with the unified search box .ui-field-search) =====
   Usage: <input class="ui-field-search-in" data-search-input data-search-target="#planList" />
   Filters the text of "direct children" inside the target container; an empty query restores everything. Safely no-ops if the selector matches nothing.
   ⚠️ SRCH-UNIFY-1 item 2 (10-28): this function selects elements by the `[data-search-input]` attribute, independent of class name,
      so retiring the old class `.ui-search-input` doesn't affect it; the example only swaps in the new class so nobody copies the old one. */
function initListSearch(){
  document.querySelectorAll('[data-search-input]').forEach(inp => {
    const sel = inp.getAttribute('data-search-target');
    if(!sel) return;
    const box = document.querySelector(sel);
    if(!box) return;
    inp.addEventListener('input', () => {
      const q = (inp.value || '').trim().toLowerCase();
      const items = Array.prototype.slice.call(box.children);
      if(!items.length) return;
      items.forEach(it => {
        const hit = !q || (it.textContent || '').toLowerCase().indexOf(q) !== -1;
        it.style.display = hit ? '' : 'none';
      });
    });
  });
}

/* ===== Option 1 · global timer badge (always in the sidebar; fixes P1 invisible + P3 cross-page stop) =====
   Design hard line: the badge only reads active-session state and creates no timer instance; timing/resume logic stays in timer.js,
   this module only does "render" and "stop". Active session source: prefer window.active (the live object on the timer page),
   otherwise fall back to localStorage (loadActive) to cover "never visited the timer page, but a session was persisted". */
function getActiveSession(){
  if(window.active) return window.active;
  try { return loadActive(); } catch(e){ return null; }
}
/* Light refresh: only update the duration number + paused state; never rebuild the DOM (avoids interrupting a stop-button click) */
function updateSideTimerBadge(){
  const box = document.getElementById('sideTimer');
  if(!box) return;
  const a = getActiveSession();
  if(!a){
    if(box.childElementCount) box.innerHTML = '';
    if(window.__sideTimerTick){ clearInterval(window.__sideTimerTick); window.__sideTimerTick = null; }
    return;
  }
  /* Display rule matches the floating bar: in countdown mode show remaining time (floatDisplaySec), otherwise count up */
  const dispSec = floatDisplaySec(a);
  const live = document.getElementById('sideTimerLive');
  if(live) live.textContent = fmtHMS(dispSec);
  const badge = document.getElementById('sideTimerBadge');
  if(badge) badge.classList.toggle('paused', !!a.paused);
}
function ensureSideTimerTick(){
  if(window.__sideTimerTick) return;
  window.__sideTimerTick = setInterval(updateSideTimerBadge, 1000);
}
/* Build/hide the badge; only rebuild the DOM and bind events on the "none → present" transition, so per-second rebuilds don't drop handlers */
function renderSideTimer(){
  const box = document.getElementById('sideTimer');
  if(!box) return;
  const a = getActiveSession();
  if(!a){
    if(box.childElementCount) box.innerHTML = '';
    if(window.__sideTimerTick){ clearInterval(window.__sideTimerTick); window.__sideTimerTick = null; }
    return;
  }
  if(!box.querySelector('#sideTimerBadge')){
    box.innerHTML =
      '<div class="side-timer running-badge" id="sideTimerBadge" role="button" tabindex="0" title="点击回到计时页">'
      + '<span class="st-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg></span>'
      + '<span class="st-name">' + escapeHtml(a.subName || a.moduleName || '学习') + '</span>'   /* 9/17: task name takes priority */
      + '<span class="st-live" id="sideTimerLive">00:00:00</span>'
      + '<button class="st-stop" id="sideTimerStop" type="button" title="结束本次计时">结束</button>'
      + '</div>';
    const badge = document.getElementById('sideTimerBadge');
    const goTimer = () => { try{ softNavigate({ id:'timer', file:'timer.html', href:'timer.html' }, false); }catch(e){ location.href = 'timer.html'; } };
    badge.addEventListener('click', goTimer);
    badge.addEventListener('keydown', e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); goTimer(); } });
    document.getElementById('sideTimerStop').addEventListener('click', e => { e.stopPropagation(); sideStopClick(); });
  }
  updateSideTimerBadge();
  ensureSideTimerTick();
}
/* Stop button: on the timer page use timer.js's native stopSession (keeps timer-page UI consistent, zero duplicated logic);
   on other pages use common.js's DOM-safe stopActiveSession (persist data + sync the timer-page DOM if it exists). */
function sideStopClick(){
  if(document.getElementById('liveTimer') && typeof stopSession === 'function'){ stopSession(); }
  else if(typeof window.stopActiveSession === 'function'){ window.stopActiveSession(); }
}
/* Fill in moduleName/subName from moduleId/subId; the local anchor stores only ids, not names,
   so on a cross-page stop, reading loadActive() directly would lack names and the record would show as "Study".
   Later persistLocalActive will also write the names, but old anchors and malformed data still rely on this fallback. */
function resolveTimerNames(a){
  if(!a) return { moduleName:'学习', subName:'学习' };
  let moduleName = a.moduleName || '';
  let subName = a.subName || '';
  const mod = (typeof MODULES !== 'undefined') ? MODULES.find(x => x.id === a.moduleId) : null;
  const child = mod && mod.children ? mod.children.find(c => c.id === a.subId) : null;
  if(!moduleName && mod) moduleName = mod.name || '';
  if(!subName){
    if(child) subName = child.name || '';
    else if(moduleName) subName = moduleName;
  }
  return { moduleName: moduleName || '学习', subName: subName || moduleName || '学习' };
}
/* Rare-word blacklist (system rule, single source of truth site-wide): shared by material generation (materials.js) and topic chaining (speaking.js).
   Only for assembling prompt text sent to the AI; **never regex-filter AI output** (deleting words would mangle sentences). */
window.FORBIDDEN_WORDS = ['landmark','construct','symbolize','architecture','breathtaking',
  'incredible','entrepreneurship','cognitive','authentic'];
/* Safe cross-page stop: reuse the data semantics of timer.js stopSession without depending on timer-page DOM (data.js globals are enough). */
window.stopActiveSession = function(){
  const a = window.active || (function(){ try{ return loadActive(); }catch(e){ return null; } })();
  if(!a) return;
  if(window.__timerTick){ clearInterval(window.__timerTick); window.__timerTick = null; }
  let totalPauseMs = a.pauseAccum || 0;
  if(a.paused && a.pauseStart) totalPauseMs += (Date.now() - a.pauseStart);
  const endTs = Date.now();
  const totalSec = Math.round((endTs - a.startTs)/1000);
  const pauseSec = Math.round(totalPauseMs/1000);
  const durationSec = Math.max(0, totalSec - pauseSec);
  // Persist dedupe: settle the same timerId only once (prevents both ends stopping independently → two segments stacking into the day's totals)
  const already = DATA.sessions.some(s => s.timerId && s.timerId === a.timerId);
  if(!already && durationSec > 0 && typeof playChime === 'function') playChime();
  if(!already && durationSec > 0){
    const names0 = resolveTimerNames(a);
    DATA.sessions.push({
      id: uid(), timerId: a.timerId, date: todayKey(), moduleId: a.moduleId, subId: a.subId,
      moduleName: names0.moduleName, subName: names0.subName,
      startTs: a.startTs, endTs, durationSec, pauseSec
    });
  }
  // toast copy needs names: compute unconditionally (if names were declared only inside the if block above, it would be out of scope → ReferenceError)
  const names = resolveTimerNames(a);
  clearActive();                                   // clear the local restore anchor
  // sync the "ended" state to the cloud mirror (aligned with timer.js stopSession): without the marker the floating bar follows DATA.activeTimer
  // and keeps showing a ghost timer; the other end's 30s poll merge _mergeActiveTimer won't see ended → state isn't cleared and a second persist becomes possible
  if(DATA.activeTimer && !DATA.activeTimer.ended && (!DATA.activeTimer.timerId || DATA.activeTimer.timerId === a.timerId)){
    DATA.activeTimer = { timerId: a.timerId, ended: true, updatedAt: Date.now(), lastBeat: 0 };
  }
  // Broadcast ended: the timer-page restore logic sees it and clears state without a second persist.
  // broadcastEnded is defined in timer.js (loaded only on the timer page); it doesn't exist on other pages during a cross-page stop, so guard it,
  // otherwise a ReferenceError here would abort the following window.active cleanup + hubSave persist + toast (crash path confirmed in testing).
  if(typeof broadcastEnded === 'function') broadcastEnded(a.timerId);
  window.active = null;
  hubSave();
  // sync timer-page DOM (only effective on the timer page; avoids still showing the old "in progress" on revisit)
  const liveTimer = document.getElementById('liveTimer');
  if(liveTimer){ liveTimer.textContent = '00:00:00'; liveTimer.style.color = ''; }
  const stopBtn = document.getElementById('stopBtn'); if(stopBtn) stopBtn.disabled = true;
  const pauseBtn = document.getElementById('pauseBtn'); if(pauseBtn){ pauseBtn.disabled = true; pauseBtn.textContent = '暂停'; pauseBtn.className = 'btn'; }
  const activeInfo = document.getElementById('activeInfo'); if(activeInfo) activeInfo.textContent = '当前没有进行中的学习';
  const focusInfo = document.getElementById('focusInfo'); if(focusInfo) focusInfo.textContent = '';
  if(typeof renderTimer === 'function' && document.getElementById('timerMods')) renderTimer();
  document.dispatchEvent(new CustomEvent('hub:session-saved', { detail: { date: todayKey() } }));
  document.dispatchEvent(new CustomEvent('hub:timer-state'));
  toast('已保存 ' + names.subName + '：学习 ' + fmtHM(durationSec) + (pauseSec > 0 ? ' · 暂停 ' + fmtHM(pauseSec) : ''));
};

function sideItem(p, current){
  const active = (p.file === current) ? 'active' : '';
  return `<a class="side-item ${active}" href="${p.file}" data-name="${p.name}" data-id="${p.id}">
    <span class="nav-icon">${p.icon}</span><span class="side-label">${p.name}</span>
  </a>`;
}
function bindSidebar(){
  const nav = document.getElementById('mainNav');
  // Mobile drawer: auto-collapse after tapping any nav item
  nav.querySelectorAll('.side-item').forEach(a => {
    a.addEventListener('click', () => {
      if(window.matchMedia('(max-width:860px)').matches){ document.body.classList.remove('nav-open'); syncNavToggle(); }
    });
  });
  // Persistent "Collapse" button in the desktop expanded state
  const cin = document.getElementById('sideCollapseIn');
  if(cin){ cin.addEventListener('click', toggleSidebar); }
  ensureMobileChrome();
}

function syncNavToggle(){
  const b = document.getElementById('sideToggle');
  if(!b) return;
  const open = document.body.classList.contains('nav-open');
  b.textContent = open ? '✕' : '☰';
  b.setAttribute('aria-label', open ? '关闭功能菜单' : '功能菜单');
  b.setAttribute('aria-expanded', String(open));
}

function ensureMobileChrome(){
  // Mobile: "More" sheet (bottom nav is now handled by the site-wide dock; old tabbar component deleted 2026-09-08)
  if(!document.getElementById('moreSheet')){
    const pageById = id => PAGES.find(p => p.id === id);
    const cur = _hubCurrentFile;

    /* 🔴 10/4 17:55 dock regrouping: the bottom dock is already GROUPED_DOCK (Home/Plans/Study/Me),
       **every page belongs to a group**, so the "More" sheet **no longer needs to hold any entries**.
       Change: compute moreIds as empty → the sheet is left with only the "Feedback" button (she approved on 10/2 that it must be there).
       ⚠️ Why not delete the whole sheet: openMoreSheet() is still referenced elsewhere (sidebar / feedback entry),
          deleting the function would break 3 call sites. Letting it degrade to "feedback only" is the lowest-risk move.
       ⚠️ The wrongbook was removed from the "Me" group per her 17:54 words, but **the sidebar still lists all 13 items**
          (desktopSidebarIds untouched) — she can still get in from the sidebar if she wants it later. */
    const moreIds = [];   // With the grouped dock there's nothing left to tuck away
    let sh = '<div class="sheet-head"><span>更多功能</span>'
      + '<button class="sheet-close" type="button" aria-label="关闭">✕</button></div>'
      + '<div class="sheet-list">';
    for(const pid of moreIds){
      const p = pageById(pid); if(!p) continue;
      const active = (p.file === cur) ? 'active' : '';
      sh += `<a class="sheet-item ${active}" href="${p.file}" data-id="${p.id}">`
        + `<span class="nav-icon">${p.icon}</span><span class="side-label">${p.name}</span></a>`;
    }
    /* 10/2 feedback entry (approved by her: "one in the More drawer + one on the Settings page"): not a navigation item, so it's a button, not an a.
       Clicks are handled by delegation on [data-fb-open] in js/feedback.js (opens the site-wide shared sheet). */
    sh += '<button class="sheet-item" data-fb-open type="button">'
      + '<span class="nav-icon">💬</span><span class="side-label">许愿站</span></button>';
    sh += '</div>';
    const bd = document.createElement('div'); bd.id = 'sheetBackdrop'; bd.className = 'sheet-backdrop';
    const sheet = document.createElement('div'); sheet.id = 'moreSheet'; sheet.className = 'sheet'; sheet.innerHTML = sh;
    document.body.appendChild(bd); document.body.appendChild(sheet);

    bd.addEventListener('click', closeMoreSheet);
    sheet.querySelector('.sheet-close').addEventListener('click', closeMoreSheet);
    sheet.querySelectorAll('.sheet-item').forEach(a => a.addEventListener('click', closeMoreSheet));
  }

  // Expand button at top-left when collapsed (floats in on desktop) — leave untouched
  if(!document.getElementById('sideCollapse')){
    const col = document.createElement('button');
    col.id = 'sideCollapse'; col.className = 'side-collapse';
    document.body.appendChild(col);
    col.addEventListener('click', toggleSidebar);
    syncCollapseIcon();
  }
}
function openMoreSheet(){ document.body.classList.add('sheet-open'); }
function closeMoreSheet(){ document.body.classList.remove('sheet-open'); }

function toggleSidebar(){
  const now = document.body.classList.toggle('side-collapsed');
  DATA.settings.collapsed = now;
  hubSave();
  syncCollapseIcon();
}

function syncCollapseIcon(){
  const collapsed = document.body.classList.contains('side-collapsed');
  // Floating "Expand" button when collapsed
  const col = document.getElementById('sideCollapse');
  if(col){
    col.textContent = collapsed ? '☰' : '⟨';
    col.setAttribute('aria-label', collapsed ? '展开侧边栏' : '收起侧边栏');
  }
  // Persistent "Collapse" button in the sidebar header when expanded
  const cin = document.getElementById('sideCollapseIn');
  if(cin){
    cin.textContent = collapsed ? '☰' : '⟨';
    cin.setAttribute('aria-label', collapsed ? '展开侧边栏' : '收起侧边栏');
  }
}

/* Sidebar scroll-position memory: after jumping to a subpage the nav stays where it was instead of snapping back to top.
   pagehide fires before navigation leaves the current page (including bfcache cases); write to sessionStorage;
   restore scrollTop only after the new page loads and injectNav has inserted the items with real height. */
const SIDE_SCROLL_KEY = 'hub_side_scroll';
function saveSideScroll(){
  const nav = document.getElementById('mainNav');
  if(!nav) return;
  try{ sessionStorage.setItem(SIDE_SCROLL_KEY, String(nav.scrollTop)); }catch(e){}
}
function restoreSideScroll(){
  const nav = document.getElementById('mainNav');
  if(!nav) return;
  try{
    const v = sessionStorage.getItem(SIDE_SCROLL_KEY);
    if(v != null) nav.scrollTop = Number(v) || 0;
  }catch(e){}
}
window.addEventListener('pagehide', saveSideScroll);

/* Chart/status-bar colors: light/dark takes priority, the three appearance schemes come second (THEME-2, 10-26).
   ink is the brand teal-ink (matches theme_color in manifest.json; it backs the default state). */
var SCHEME_TC = { ink: '#3a9a93', cool: '#54748d', warm: '#6d785f' };
function schemeNow(){
  try{ return document.documentElement.getAttribute('data-scheme') || 'ink'; }catch(e){ return 'ink'; }
}
function applyTheme(theme){
  theme = theme || DATA.settings.theme || 'light';
  if(theme === 'auto') theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', theme);
  /* Status bar / installed-window title bar colors follow the theme.
     🔴 THEME-2 (10-26): in light mode **no longer hard-code teal-ink** — read the current appearance (data-scheme).
         Her words: "either white or the theme color; I changed the theme and it's still this color".
         Dark mode still overrides appearance (#0e1c1b wins): light/dark first, appearance second. */
  var tc = document.querySelector('meta[name="theme-color"]');
  if(tc) tc.setAttribute('content', theme === 'dark' ? '#0e1c1b' : (SCHEME_TC[schemeNow()] || SCHEME_TC.ink));
}

/* ═══ KIMI-THEME-1 (10-26) · three "appearance themes" work across pages ═══
   Three appearances = academic teal-ink ink (default, = original :root value) / academic cool / paper-warm warm,
   CSS variable groups are in the two blocks at the top of css/common.css: [data-scheme="cool"] / [data-scheme="warm"].

   🔴 Why this must live here: the checkboxes are in js/settings.js on settings.html, and that file is **only referenced by the settings page**
      → writing data-scheme only there looks fine under soft navigation (same document), but is lost on hard refresh or when entering from another page.
      Same precedent: the comments above for initThemeAutoWatch (TH-SYS) and applyFontScale both say "cross-page behavior must be on the shared chain".

   Rules:
     · cool / warm → write data-scheme
     · ink / never stored / invalid value → **remove the attribute** (back to :root teal-ink, zero impact for existing users)
     · 🔴 bank.html always removes the attribute and never writes it (decided by her 10-25: the exam room must not follow appearance themes)
     · whole block in try/catch: even if localStorage is disabled, the boot chain must not break

   file parameter: under soft navigation location hasn't changed yet (runPageScript runs before pushState),
   the caller must pass the target filename in; only fall back to location when it isn't passed. */
function applyScheme(file){
  try{
    var v = null;
    try{ v = localStorage.getItem('hub_theme_scheme'); }catch(e){ v = null; }
    if(v === 'cool' || v === 'warm') document.documentElement.setAttribute('data-scheme', v);
    else document.documentElement.removeAttribute('data-scheme');
    /* THEME-3 (10-26): this used to **strip the attribute from the whole page** on bank.html (a hard line from the KIMI-THEME-1 batch),
       but today she reported "the mock exam page doesn't adapt to the theme color" → that boundary was narrowed to "**list view follows the theme, exam view doesn't**":
       the whole-page strip branch is gone. Exam isolation no longer relies on the attribute, it's guaranteed at the **element level** —
       colors inside the exam (#examRoot / body.exam-fullscreen) are hard-coded hex from the 10-22 official-replica batch,
       not a single var(--primary-*) is used (_probe_examroot_1026 verified value by value).
       ⚠️ Anyone adding var(--primary-*) inside the exam from now on will get dragged around by the three appearances — keep writing the official colors there.
       The file parameter stays (callers still pass it) but isn't part of the decision for now. */
    void file;
    /* THEME-2 (10-26): when switching appearance, sync the status bar / installed-window title bar color.
       Light/dark still overrides appearance — in dark mode keep the #0e1c1b written by applyTheme. */
    syncSchemeThemeColor();
  }catch(e){}
}
/* Write meta theme-color from "current appearance + current light/dark mode".
   Callers: applyScheme (appearance switch / every page entry) and applyTheme (light/dark changed).
   Order dependency: the boot chain is applyTheme() → applyScheme(), so both write it; whichever runs last is correct. */
function syncSchemeThemeColor(){
  try{
    var tc = document.querySelector('meta[name="theme-color"]');
    if(!tc) return;
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    tc.setAttribute('content', dark ? '#0e1c1b' : (SCHEME_TC[schemeNow()] || SCHEME_TC.ink));
  }catch(e){}
}
/* When picking one of the three on the Settings page, data-scheme is written **directly** by js/settings.js (page layer), bypassing applyScheme →
   the status bar color doesn't follow (exactly what she reported). Hook an attribute observer here to catch every writer,
   so the shared layer doesn't have to modify the page-layer file. Idempotent: a window flag blocks duplicate binding. */
(function initSchemeColorWatch(){
  try{
    if(window.__schemeColorWatchBound) return;
    if(typeof MutationObserver !== 'function') return;
    var el = document.documentElement;
    if(!el) return;
    window.__schemeColorWatchBound = true;
    new MutationObserver(function(muts){
      for(var i = 0; i < muts.length; i++){
        if(muts[i].attributeName === 'data-scheme'){ syncSchemeThemeColor(); return; }
      }
    }).observe(el, { attributes: true, attributeFilter: ['data-scheme'] });
  }catch(e){}
})();

/* ═══ TH-SYS (10-25): theme "follow system" — listen for system preference changes ═══
   Background: the 'auto' mode in applyTheme was **supported ages ago** (see :1621-1622 above), but it only read the system preference once,
   at call time. If the user switched the system to dark midway, the page did nothing and needed a refresh — that's exactly what she wanted at 01:4x.

   🔴 Put it here (common.js, shared by 20 pages) rather than settings.js: cross-page behavior must be on the shared chain.
   🔴 Add the listener only; don't touch applyTheme's existing branches (boundary from §4 of the build spec).
   ⚠️ Follow only when DATA.settings.theme === 'auto'; with manual light/dark, system changes do nothing.
   ⚠️ Idempotent: soft navigation only swaps <main> and doesn't re-run this file, but just in case it does, use a window flag to block duplicate binding. */
(function initThemeAutoWatch(){
  try{
    if(window.__themeAutoWatchBound) return;
    var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    if(!mq) return;
    window.__themeAutoWatchBound = true;
    var onChange = function(){
      try{
        if(!DATA || !DATA.settings || DATA.settings.theme !== 'auto') return;   // follow only in auto mode
        var t = mq.matches ? 'dark' : 'light';
        document.documentElement.setAttribute('data-theme', t);
        var tc2 = document.querySelector('meta[name="theme-color"]');
        if(tc2) tc2.setAttribute('content', t === 'dark' ? '#0e1c1b' : '#3a9a93');
      }catch(e){}
    };
    if(mq.addEventListener) mq.addEventListener('change', onChange);
    else if(mq.addListener) mq.addListener(onChange);   // older Safari
  }catch(e){}
})();

/* ===== 10-23 T-002 step 5: three body-font sizes + reduced motion (site-wide, effective on every page) =====
   Why common.js instead of settings.js: settings.js is only referenced by the Settings page,
   so "cross-page effect" must hang off the shared chain loaded by every page (same reasoning and same entry point as applyTheme).
   At startup it's called from the boot chain in common-pwa.js (right next to applyTheme());
   when toggled on the Settings page it's called by js/settings.js and persisted. */
function applyFontScale(mode){
  try{
    if(mode === 'sm' || mode === 'lg'){ document.documentElement.setAttribute('data-font', mode); }
    else { document.documentElement.removeAttribute('data-font'); }   // md = standard = no attribute
  }catch(e){}
}
function applyReduceMotion(on){
  try{
    if(on === true){ document.documentElement.setAttribute('data-reduce-motion', '1'); }
    else { document.documentElement.removeAttribute('data-reduce-motion'); }
  }catch(e){}
}
function applyStep5Prefs(){
  const s = (typeof DATA !== 'undefined' && DATA.settings) || {};
  const f = s.fontScale;
  applyFontScale((f === 'sm' || f === 'lg') ? f : 'md');
  applyReduceMotion(s.reduceMotion === true);
}

function toast(msg){
  let t = document.getElementById('toast');
  if(!t){ t = document.createElement('div'); t.id='toast'; t.className='toast'; }
  /* ═══ TOAST-TOP-LAYER-1 (11-03 B1 night check P3: "invisible" empty-score warning on the Review page) ═══
     Root cause: a <dialog> opened with showModal() enters the browser's **top layer**,
     while #toast has always been a plain fixed element in document.body — the top layer sits entirely above the normal document,
     so while the dialog is open every toast is **painted under the sheet**, and what the user sees is "I tapped it and nothing happened".
     Reproduced (Review page, entering a score, leaving the field empty and tapping Save): the toast really is called and the copy is right ("please enter the number of correct answers"),
     but document.elementFromPoint at the toast's center hits #rv2AddDialog — it's completely covered.

     Fix: when a toast appears and a dialog is open, mount the toast node inside that dialog.
     The node follows it into the top layer, and disappears naturally with the dialog when it closes; the next toast with no dialog mounts back on body.
     Only the mount location changes — no copy, duration, or style changes — page behavior without a dialog is exactly as before.
     ⚠️ Don't switch to popover: popovers steal focus and would blur the input inside the sheet (she hates focus jumping while typing). */
  const dlg = document.querySelector('dialog[open]');
  const host = dlg || document.body;
  if(t.parentNode !== host) host.appendChild(t);
  /* The "saved" toast fires **before** the dialog closes (closing happens after a setTimeout 50ms in the save callback),
     so a node mounted inside the dialog stops rendering with it → the user never sees "Saved". At the moment of closing, move it back to body to finish displaying.
     ⚠️ Only reattach this one: the listener checks t.parentNode === dlg, so a toast already moved away won't be dragged back. */
  if(dlg && !t._hostWatch){
    t._hostWatch = 1;
    dlg.addEventListener('close', function(){
      if(t.parentNode === dlg){ document.body.appendChild(t); }
    }, { once: true });
  }else if(!dlg && t._hostWatch){
    t._hostWatch = 0;   /* Back to a normal page: the old listener is done with along with the dialog, so reset the flag */
  }
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, 2400);
}

/* 10/1 free-quota / members-only slim bar (approved rule from her: non-intrusive — no big modal, no auto page jump,
    8 seconds and can be closed manually). Members hitting their limit get a notice only; no more upsell to membership. */
function limitStrip(msg, errCode){
  try{
    /* 🔴 10/20 mock-exam lock: don't show the quota bar during a mock exam.
       It's a fixed bottom bar (bottom:26px) that covers the question-number row/action bar at the bottom of the exam,
       then disappears by itself after 8 seconds → to her it reads as "the page is moving around + a bar popped up for no reason".
       In a mock exam, running out of quota is handled by the AI failure message; it shouldn't interrupt here. */
    if(typeof hubExamLocked === 'function' && hubExamLocked()) return;
    if(document.body && document.body.classList.contains('hub-exam-locked')) return;
    const old = document.getElementById('hubLimitStrip');
    if(old) old.remove();
    const strip = document.createElement('div');
    strip.id = 'hubLimitStrip';
    const txt = document.createElement('span');
    txt.className = 'ls-txt'; txt.textContent = msg || '这波脑力用完了，先让 AI 喝口水，额度回来再继续';
    strip.appendChild(txt);
    if(/^(user_limit|writing_limit|mock_limit|trans_limit|vip_required)$/.test(errCode || '')){
      const btn = document.createElement('a');
      btn.className = 'ls-btn'; btn.href = 'vip.html'; btn.textContent = '开会员';
      strip.appendChild(btn);
    }
    const x = document.createElement('button');
    x.className = 'ls-x'; x.type = 'button'; x.setAttribute('aria-label', '关闭'); x.textContent = '✕';
    x.addEventListener('click', () => strip.remove());
    strip.appendChild(x);
    document.body.appendChild(strip);
    setTimeout(() => { try{ strip.remove(); }catch(e){} }, 8000);
  }catch(e){}
}

/* === Site-wide "Enter submits" (9/22 Zhi Zhi) ===
   Enter (no Shift, not while the IME is composing) → trigger click on the submit button paired with that input;
   Shift+Enter = newline; when the button is disabled (AI busy / already graded), click is naturally a no-op, preventing double submits.
   submitBtn receives the primary action button for the current state — modules whose button onclick is rewritten by state (pd/sd/sent)
   can just pass the button element itself; Enter always follows the button's current behavior and never bypasses the state machine. */
function bindEnterSubmit(input, submitBtn){
  if(!input || !submitBtn || typeof input.addEventListener !== 'function') return;
  if(input.__enterSubmitBound) return;          // Prevent duplicate binding (soft-nav rebuild produces new nodes, so unaffected)
  input.__enterSubmitBound = true;
  input.addEventListener('keydown', function(e){
    if(e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    try{ submitBtn.click(); }catch(_){}
  });
}

/* === Question audio playback (Web Speech API, built into the browser, works offline, no API key needed) ===
   IELTS Speaking questions are in English; default to en-GB British pronunciation to match the exam.
   speakQuestion.speak(text, btn): read the text aloud and toggle the button's playing state; btn is optional.
   Note: speechSynthesis can auto-play once the user has interacted with the page (no forced click each time), covering "auto-play once on entering the question + tap to replay". */
var speakQuestion = (function(){
  function pickVoice(){
    try{
      if(typeof speechSynthesis === 'undefined') return null;
      const vs = speechSynthesis.getVoices() || [];
      if(!vs.length) return null;
      return vs.find(v => /en[-_]GB/i.test(v.lang)) || vs.find(v => /^en/i.test(v.lang)) || null;
    }catch(_){ return null; }
  }
  function stop(){ if(typeof speechSynthesis !== 'undefined'){ try{ speechSynthesis.cancel(); }catch(_){} } }
  function speak(text, btn, rate){
    if(typeof speechSynthesis === 'undefined'){ if(typeof toast === 'function') toast('当前浏览器不支持语音播放'); return; }
    text = (text || '').trim();
    if(!text) return;
    try{ speechSynthesis.cancel(); }catch(_){}
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-GB';
    const v = pickVoice(); if(v) u.voice = v;
    u.rate = (typeof rate === 'number' && rate > 0.3 && rate < 2) ? rate : 0.95;
    u.pitch = 1;
    if(btn) btn.classList.add('playing');
    u.onstart = () => { if(btn) btn.classList.add('playing'); };
    u.onend = () => { if(btn) btn.classList.remove('playing'); };
    u.onerror = () => { if(btn) btn.classList.remove('playing'); };
    try{ speechSynthesis.speak(u); }
    catch(_){ if(btn) btn.classList.remove('playing'); }
  }
  return { speak, stop };
})();

/* Question play-button HTML (monochrome line SVG, stroke=currentColor inherits the site-wide teal tone; no emoji) */
function ttsBtnHtml(extraClass){
  return '<button class="sp-tts' + (extraClass ? ' ' + extraClass : '') + '" type="button" aria-label="播放题目语音">'
    + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="tts-icon">'
    + '<path d="M11 5L6 9H3v6h3l5 4V5z"/>'
    + '<path d="M15.5 8.5a5 5 0 0 1 0 7"/>'
    + '<path d="M18.5 6a9 9 0 0 1 0 12"/>'
    + '</svg></button>';
}

function daysUntil(dateStr){
  if(!dateStr) return null;
  const d = new Date(dateStr + 'T00:00:00');
  if(isNaN(d)) return null;                 // Invalid / non-ISO formats (e.g. 2026/8/25) are treated as empty to avoid rendering NaN
  const now = new Date(); now.setHours(0,0,0,0);
  return Math.ceil((d - now) / 86400000);
}

/* Get the "next exam": prefer the single examDate explicitly set by the user, then fall back to the examDates array (multi-date schedule).
   Pick the earliest one from today onward; if all are past, return the most recent one (for the "already ended" hint). */
function nextExamDate(){
  const today0 = new Date(); today0.setHours(0,0,0,0);
  const push = v => { if(!v) return null; const d = new Date(v + 'T00:00:00'); if(isNaN(d)) return null; return { raw:v, d }; };

  // The "next exam date" set explicitly by the user via Settings/Review has highest priority
  const single = push(DATA.settings.examDate);
  if(single){
    if(single.d >= today0) return { raw:single.raw, passed:false };
    return { raw:single.raw, passed:true };
  }

  // fall back to the historical multi-date schedule
  const arr = (DATA.settings.examDates || []).map(push).filter(Boolean);
  if(arr.length === 0) return null;
  const upcoming = arr.filter(x => x.d >= today0).sort((a,b) => a.d - b.d);
  if(upcoming.length) return { raw: upcoming[0].raw, passed:false };
  const past = arr.slice().sort((a,b) => b.d - a.d);
  return { raw: past[0].raw, passed:true };
}

/* Countdown copy: fix the old "passed N days" format bug (a negative number shouldn't get " days" appended).
   Returns { raw, md(MM-DD), daysLeft, label, hasExam }, where label is the part after "in". */
function examCountdown(){
  const ne = nextExamDate();
  if(!ne) return { raw:'', md:'', daysLeft:null, label:'--', hasExam:false };
  const daysLeft = daysUntil(ne.raw);
  let label;
  if(daysLeft === null) label = '--';
  else if(daysLeft < 0) label = '已结束（' + Math.abs(daysLeft) + ' 天前）';
  else if(daysLeft === 0) label = '就是今天';
  else label = daysLeft + ' 天';
  return { raw: ne.raw, md: ne.raw.slice(5), daysLeft, label, hasExam:true };
}

function expireStr(ts){ const d=new Date(ts+MED_DURATION_MS); return pad2(d.getHours())+':'+pad2(d.getMinutes()); }
function pad2(n){ return String(n).padStart(2,'0'); }

/* Date offset: input 'YYYY-MM-DD', return 'YYYY-MM-DD' +/- n days.
   Used to live in practice.js; soft navigation in plans.js crashed because practice.js wasn't loaded, so it was hoisted to common.js. */
function addDays(dateStr, n){
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  const p = x => String(x).padStart(2,'0');
  return d.getFullYear() + '-' + p(d.getMonth()+1) + '-' + p(d.getDate());
}

/* Study streak (consecutive days with a session counting back from today). Shared by the home page and the timer page.
   - Use addDays for pure string date arithmetic: new Date('YYYY-MM-DD') parses as UTC and shifts days outside UTC+8, breaking the streak;
   - filter(Boolean) drops dirty records missing date: undefined sorts to the front via sort+reverse and would wrongly make the whole streak 0. */
function calcStreak(){
  const sessions = DATA.sessions || [];
  if(sessions.length === 0) return 0;
  const dates = [...new Set(sessions.map(s => s.date).filter(Boolean))].sort().reverse();
  if(dates[0] !== todayKey()) return 0;
  let count = 1;
  for(let i = 1; i < dates.length; i++){
    if(dates[i] === addDays(dates[i-1], -1)) count++; else break;
  }
  return count;
}

/* Cloudflare Pages enables Pretty URLs, rewriting /plans.html to /plans.
   The pathname under soft navigation or direct access may lack .html, while PAGES stores .html uniformly.
   Use this function to normalize filenames so highlight matching stays correct. */
function normalizePageFile(file){
  if(!file || file === '/' || file === '') return 'home.html';   // 9/30: / is now the landing page; the study home is home.html
  if(!/\.html$/i.test(file)) return file + '.html';
  return file;
}

function statCard(label, value, color){
  return `<div class="stat-card" style="--accent:${color||'var(--primary)'};">
    <div class="stat-value">${value}</div>
    <div class="stat-label">${label}</div>
  </div>`;
}

function progressBar(label, percent, color){
  return `<div class="bar-row">
    <div class="bar-info"><span>${label}</span><span>${Math.round(percent)}%</span></div>
    <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100,percent)}%;background:${color||'var(--primary)'};"></div></div>
  </div>`;
}

/* ===== EMPTY-SYSTEM-1 (11-09: she said "the empty states look nice, put them all in") =====
   Site-wide unified empty-state factory + renderEmpty upgrade. Everything uses function declarations (hoisted), no top-level var or const,
   to respect the TDZ hard rule. Copy reuses each page's original sentences, just wrapped in the card; no new wording, no new DATA fields, no new interactions.
   renderEmpty's old signature (single string) is unchanged; calls passing structured HTML (the "Go import" button in words.js) are preserved as-is. */
function esysIcon(k){
  var p = {
    book:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    alert:'<path d="M12 8v5M12 17h.01"/><circle cx="12" cy="12" r="9"/>',
    spark:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11"/>',
    grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'
  };
  return '<div class="esys-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (p[k] || p.book) + '</svg></div>';
}
function esysBuild(kind, o){
  o = o || {};
  var cls = 'esys esys--' + kind + (o.roomy ? ' esys--roomy' : '');
  var icn = o.icon || (kind === 'result' ? 'search' : kind === 'error' ? 'alert' : kind === 'loading' ? 'spark' : 'book');
  var h = '<div class="' + cls + '"' + (o.style ? ' style="' + o.style + '"' : '') + '>';
  if(kind === 'hero' && o.art) h += '<div class="esys-art">' + o.art + '</div>';
  if(kind !== 'hero') h += esysIcon(icn);
  h += '<div class="esys-title">' + String(o.title == null ? '' : o.title) + '</div>';
  if(o.desc) h += '<p class="esys-desc">' + String(o.desc) + '</p>';
  if(o.actions) h += '<div class="esys-acts">' + o.actions + '</div>';
  if(o.after) h += '<div class="esys-after">' + o.after + '</div>';
  if(kind === 'loading') h += '<div class="esys-loadbar"></div>';
  h += '</div>';
  return h;
}
var EMPTY = {
  hero:    function(o){ return esysBuild('hero', o); },
  inline:  function(o){ return esysBuild('inline', o); },
  result:  function(o){ return esysBuild('result', o); },
  error:   function(o){ return esysBuild('error', o); },
  loading: function(o){ return esysBuild('loading', o); }
};
window.EMPTY = EMPTY;
function renderEmpty(msg){
  var s = String(msg == null ? '' : msg);
  /* Structured HTML (words.js's .empty-t / .empty-s / .empty-acts + "Go import" button) keeps its content as-is,
     only wrapped in one unified card shell; that button's id and its later binding are both untouched. */
  if(/<[a-z][\s\S]*>/i.test(s)) return '<div class="esys esys--inline esys--auto esys--compat">' + s + '</div>';
  var kind = 'inline';
  if(/没加载出来|没读出来|读不出|加载失败|读不出来/.test(s)) kind = 'error';
  else if(/加载中|正在载入|载入中/.test(s)) kind = 'loading';
  else if(/没有匹配|没有符合|该筛选|该条件|换个关键词|换个条件|这一栏还没有|已录科目之外|暂无可统计/.test(s)) kind = 'result';
  var m = s.match(/^([\s\S]*?[。！？.!?])\s*([\s\S]*)$/);
  var title = m ? m[1] : s, desc = m ? (m[2] || '').trim() : '';
  var h = esysBuild(kind, { title: title, desc: desc });
  return h.replace('esys--' + kind, 'esys--' + kind + ' esys--auto');
}

/* ===== AI-unavailable notice (10/1 monetization rework) =====
   The in-site channel (/api/ai, key only on the site owner's server) is now the default; the "bring your own Key" concept went offline together with the
   Settings-page AI module, and the whole design/81 "go to Settings to enter a Key" guidance card is retired. When AI is unavailable, only prompt a later retry. */
function notifyNoKey(){ toast('AI 服务暂时不可用，请稍后再试'); }
