/* ============================================================
   10/3 Avatar picker (implemented by window B, she approved: open-peeps 4 men + 4 women = 8 user options)
   — Assets from DiceBear (https://www.dicebear.com/styles/)
      · open-peeps (Pablo Stanley, CC0 1.0) = 8 user avatars (img/avatars/user-*.svg)
      · avataaars (Pablo Stanley, CC0 1.0) = 2 cartoon coaches (img/avatars/exam-*.svg)
     Both are attribution-free and commercially usable; the <metadata> RDF blocks were stripped from the SVGs, stored in img/avatars/.
   🔴🔴 Late on 10/20 she angrily demanded a fix (her words: "the examiner uses a real photo and the coach uses a cartoon avatar, I really don't get why you changed it, fix it for me"):
       Root cause = earlier that day, when changing the "examiner" from cartoons to 4 real photos, **the coach bubble avatar kept reusing avExamSrc()**
       → the coach became a real photo too. **Now all three sets are completely separate, with independent fields**:
      · Me (user) = 8 USER_AVATARS → field settings.avatar (coach chat / sidebar / account card)
      · Coach = 8 COACH_AVATARS cartoons → field settings.coachAvatar (only for bubbles on the speaking coach page)
      · Examiner = mock.js's own 8 EXAMINERS real photos (img/examiner/*.jpg) — **purely random, not selectable**
        (from 10/22 T-006: the "examiner" tab in the popup was removed; settings.examAvatar is no longer read by any UI)
   — **Only the file name is stored** (avatar / coachAvatar); cloud sync carries only a few dozen bytes, not the image itself
   — Both fields are registered in SYNC_SETTINGS_FIELDS (common-sync.js), with _fieldTs stamped on save
   — Exposes window.avUser()/avUserSrc(), window.avCoach()/avCoachSrc()
       (window.avExam()/avExamSrc() are still exported but have no product caller; to be removed along with EXAM_AVATARS in a later cleanup batch)
   🔴🔴 11-07 AV-BLANK-FIX-1 (her: "I want to change my avatar but the other ones won't display"): of the 8 figures in the popup,
       only the currently selected one displayed; the other 7 were empty rounded boxes. Root cause = all 8 USER_AVATARS SVGs still used bare paths
       (renderGrid's a.src defaults to DIR+f+'.svg'), while COACH_AVATARS have carried a ?v= cache-buster since 10/20.
       See the COACH_AVATARS comment below for the original account of the 10/20 incident: Pages returned "200 + landing page
       HTML" for a once-missing .svg with max-age=86400, so the cache held a .svg whose content was HTML → decode failure naturalWidth=0 →
       onerror's visibility:hidden = empty box. The currently selected one displayed because the account card/sidebar had already loaded the same URL earlier,
       leaving a clean copy in memory. Also: popup images have loading="lazy"; the grid is filled by boot() while the popup is hidden,
       and some browsers do not trigger loading for "lazy imgs in an initially invisible container" once it becomes visible.
       Fix (covers both layers, same verified approach as 10/20): ① add a full src path with a clean cache key '?v=20261107a' to each USER_AVATARS entry
       (renderGrid already supports a.src); ② remove loading="lazy".
       Do not touch userSrc()/account card/sidebar, the file-name-on-save convention, sync fields, or CSS.
   ============================================================ */
(function(){
  'use strict';

  /* 8 selectable avatars for the user (open-peeps): 4 women + 4 men */
  var USER_AVATARS = [
    { f: 'user-f1', label: '女生 1', src: 'img/avatars/user-f1.svg?v=20261107a' },
    { f: 'user-f2', label: '女生 2', src: 'img/avatars/user-f2.svg?v=20261107a' },
    { f: 'user-f3', label: '女生 3', src: 'img/avatars/user-f3.svg?v=20261107a' },
    { f: 'user-f4', label: '女生 4', src: 'img/avatars/user-f4.svg?v=20261107a' },
    { f: 'user-m1', label: '男生 1', src: 'img/avatars/user-m1.svg?v=20261107a' },
    { f: 'user-m2', label: '男生 2', src: 'img/avatars/user-m2.svg?v=20261107a' },
    { f: 'user-m3', label: '男生 3', src: 'img/avatars/user-m3.svg?v=20261107a' },
    { f: 'user-m4', label: '男生 4', src: 'img/avatars/user-m4.svg?v=20261107a' }
  ];
  /* 🔴 On 10/20 she reported: "the image used for the speaking mock isn't the examiner's avatar… the examiner's image is higher resolution and should look more lifelike"
     → examiners changed from 2 avataaars (chibi cartoons) + 2 SVG illustrations to **4 AI photorealistic photos**.
     Directory img/examiner/, extension .jpg (user avatars remain img/avatars/*.svg; the paths differ,
     so the src field gives the full path explicitly here instead of relying on DIR concatenation).
     ⚠️ exam-f / exam-m stored in old users' localStorage will fail valid() → automatically fall back to FALLBACK_EXAM, no blank image. */
  /* 🔴 10/22 T-006: examiners are **no longer selectable** — the "examiner" tab in the popup was removed (see TABS).
     This pool is kept for now (so a missed old caller of avOpen('exam') will not throw), but no UI can reach it.
     If later confirmed unreferenced, it can be removed in the next cleanup batch. */
  var EXAM_AVATARS = [
    { f: 'ex-sophia', label: 'Sophia', src: 'img/examiner/ex-sophia.jpg' },
    { f: 'ex-daniel', label: 'Daniel', src: 'img/examiner/ex-daniel.jpg' },
    { f: 'ex-emily',  label: 'Emily',  src: 'img/examiner/ex-emily.jpg' },
    { f: 'ex-james',  label: 'James',  src: 'img/examiner/ex-james.jpg' }
  ];
  /* 🔴 Late on 10/20 she angrily demanded a fix: "examiner real photo, coach cartoon avatar" — coach and examiner are separate from now on.
     Coach = the 2 avataaars chibi cartoons deleted earlier that day (restored from git b76cc35^), only used on the speaking coach page.
     ⚠️ Different fields/directory/extension from EXAM_AVATARS; old users' localStorage has no coachAvatar
     → valid() mismatch falls back to FALLBACK_COACH automatically, no blank image. */
  /* 🔴 Late on 10/20 added `?v=20261020` cache-busting string (not aesthetics, this fixes a bug):
     these two images were deleted in b76cc35 and restored in c1b848d; during the interval this URL was served by
     "Pages can't find the file → returns 200 + landing page HTML", and that response carried
     `Cache-Control: public, max-age=86400` → the edge cache held a **.svg whose content was HTML**,
     the browser failed to decode it as an image → coach avatar was a blank circle (measured naturalWidth=0).
     Switching to a URL with a query string means a clean cache key, and it fixed the issue instantly; the files themselves never changed. */
  /* 🔴 10/22 T-006 (her: "add more coach images"): pool expanded 2 → 8.
     The original 2 entries exam-f / exam-m **remain untouched at the front** (old users stored exactly those file names in localStorage;
     changing the order would not alter fallback semantics, but keeping it stable is less error-prone); added 6 more: coach-f2/f3/f4/f5/m2/m3.
     New files also carry the `?v=20261020` cache string, consistent with the original two. */
  var COACH_AVATARS = [
    { f: 'exam-f', label: '陪练 1', src: 'img/avatars/exam-f.svg?v=20261020' },
    { f: 'exam-m', label: '陪练 2', src: 'img/avatars/exam-m.svg?v=20261020' },
    { f: 'coach-f2', label: '陪练 3', src: 'img/avatars/coach-f2.svg?v=20261020' },
    { f: 'coach-f3', label: '陪练 4', src: 'img/avatars/coach-f3.svg?v=20261020' },
    { f: 'coach-m2', label: '陪练 5', src: 'img/avatars/coach-m2.svg?v=20261020' },
    { f: 'coach-m3', label: '陪练 6', src: 'img/avatars/coach-m3.svg?v=20261020' },
    { f: 'coach-f4', label: '陪练 7', src: 'img/avatars/coach-f4.svg?v=20261020' },
    { f: 'coach-f5', label: '陪练 8', src: 'img/avatars/coach-f5.svg?v=20261020' }
  ];
  var DIR = 'img/avatars/';
  var FALLBACK_USER = 'user-f1';
  var FALLBACK_EXAM = 'ex-sophia';
  var FALLBACK_COACH = 'exam-f';

  function valid(list, f){
    if(!f) return false;
    return list.some(function(x){ return x.f === f; });
  }
  function cur(){ return (DATA && DATA.settings) || {}; }

  /** Current user avatar file name (no setting / invalid value → default to the first one) */
  function avUser(){
    var f = cur().avatar;
    return valid(USER_AVATARS, f) ? f : FALLBACK_USER;
  }
  /** Current examiner avatar file name */
  function avExam(){
    var f = cur().examAvatar;
    return valid(EXAM_AVATARS, f) ? f : FALLBACK_EXAM;
  }
  function userSrc(){ return DIR + avUser() + '.svg'; }
  /* Examiner = photo, path and extension both differ from user avatars → take from the src field, fall back to the old rule only if absent */
  function examSrc(){
    var f = avExam();
    for(var i = 0; i < EXAM_AVATARS.length; i++){
      if(EXAM_AVATARS[i].f === f) return EXAM_AVATARS[i].src;
    }
    return DIR + f + '.svg';
  }
  /** Current coach avatar file name (cartoon, separate from the examiner's real photo) */
  function avCoach(){
    var f = cur().coachAvatar;
    return valid(COACH_AVATARS, f) ? f : FALLBACK_COACH;
  }
  /* Coach = cartoon SVG, take the full path from the src field, fall back to DIR concatenation if absent */
  function coachSrc(){
    var f = avCoach();
    for(var i = 0; i < COACH_AVATARS.length; i++){
      if(COACH_AVATARS[i].f === f) return COACH_AVATARS[i].src;
    }
    return DIR + f + '.svg?v=20261020';
  }

  function save(field, f){
    if(!DATA.settings) return;
    DATA.settings[field] = f;
    DATA.settings._fieldTs = DATA.settings._fieldTs || {};
    DATA.settings._fieldTs[field] = Date.now();
    if(typeof hubSave === 'function') hubSave();
  }

  function renderGrid(boxId, list, curFn, field){
    var box = document.getElementById(boxId);
    if(!box) return;
    /* 10/13 she sent a screenshot requesting "don't write male/female 1234 under the avatars, just show the avatars for selection":
       removed the entire .av-lb text label; title/alt changed to neutral wording (alt must not be empty — screen readers need it). */
    box.innerHTML = list.map(function(a){
      var on = (curFn() === a.f) ? ' on' : '';
      /* 10/20: examiners are photos (a.src gives the full path), user avatars are SVGs (via DIR concatenation) */
      var src = a.src || (DIR + a.f + '.svg');
      return '<button type="button" class="av-opt' + on + '" data-av="' + a.f + '" role="radio"'
        + ' aria-checked="' + (curFn() === a.f ? 'true' : 'false') + '" title="选择这个头像">'
        + '<span class="av-box"><img src="' + src + '" alt="头像"'
        + ' onerror="this.style.visibility=\'hidden\'"></span></button>';
    }).join('');
    box.onclick = function(e){
      var b = e.target.closest ? e.target.closest('.av-opt') : null;
      if(!b) return;
      var f = b.getAttribute('data-av');
      if(!f) return;
      save(field, f);
      // Re-render the selected state on this page + top account card + sidebar avatar
      renderAll();
      syncAccountCard();
      syncSide();
    };
  }

  function renderAll(){
    renderGrid('avUserGrid', USER_AVATARS, avUser, 'avatar');
    renderGrid('avCoachGrid', COACH_AVATARS, avCoach, 'coachAvatar');
    /* 10/3 22:55: after the settings page shrank the entire "avatar" card into a popup, the grid is shown mutually exclusively by tab */
    var _tab0 = document.body.getAttribute('data-avtab');
    avSwitchTab((_tab0 === 'coach') ? _tab0 : 'user');
  }

  /* ==== 10/3 22:55: avatar changed from "a whole grid card" to "click avatar to open a popup" ====
     She approved: "don't spread it out below, I want a popup when I click the avatar". Clicking avatar on the settings page opens the popup (kind='user');
     clicking the bubble avatar on the speaking coach page uses the same one (kind='coach', called from coach.js via window.avOpen). */
  /* 🔴 10/22 T-006: only the "Me / Coach" tabs remain (examiner tab removed — mock examiners are no longer selectable).
     When tab is passed 'exam' or any unknown value, treat it as 'user' (old callers will not break). */
  function avSwitchTab(tab){
    var u = document.getElementById('avUserGrid'), k = document.getElementById('avCoachGrid');
    var isCoach = (tab === 'coach');
    if(u) u.hidden = isCoach;
    if(k) k.hidden = !isCoach;
    var t = document.getElementById('avPopTitle'), h = document.getElementById('avPopHint'), c = document.getElementById('avPopCount');
    if(t) t.textContent = isCoach ? '换陪练的样子' : '换我的头像';
    if(h) h.textContent = isCoach ? '只用在口语陪练里，和模考考官分开；换设备自动同步'
      : '用在陪练聊天、侧边栏这些地方，换设备自动同步';
    if(c) c.textContent = isCoach ? ('共 ' + COACH_AVATARS.length + ' 个形象')
      : ('共 ' + USER_AVATARS.length + ' 个形象');
    var tabs = document.querySelectorAll('.av-tab');
    for(var i = 0; i < tabs.length; i++){
      var on = tabs[i].getAttribute('data-avtab') === tab;
      tabs[i].classList.toggle('on', on);
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    document.body.setAttribute('data-avtab', tab);
  }
  function avOpen(kind){
    var card = document.getElementById('avatarCard');
    if(!card) return;
    /* The coach page may be an empty shell created later by coach.js → ensure the popup structure exists first (a probe caught #avatarPop being null) */
    ensurePop(card);
    if(!card.querySelector('#avUserGrid').children.length) renderAll();
    card.hidden = false;
    avSwitchTab(kind || 'user');
    var btn = document.getElementById('acctAvatarBtn');
    if(btn) btn.setAttribute('aria-expanded', 'true');
    /* The one in the coach page's top bar must also be set — coach.js's initCoachAv polling relies on it to tell whether the popup is open */
    var cb = document.getElementById('coachExamAvBtn');
    if(cb) cb.setAttribute('aria-expanded', 'true');
  }
  function avClose(){
    var card = document.getElementById('avatarCard');
    if(card) card.hidden = true;
    var btn = document.getElementById('acctAvatarBtn');
    if(btn) btn.setAttribute('aria-expanded', 'false');
    /* The one in the coach page's top bar must also be synced (initCoachAv's polling relies on it to tell whether the popup is still open) */
    var cb = document.getElementById('coachExamAvBtn');
    if(cb) cb.setAttribute('aria-expanded', 'false');
  }
  function avBind(){
    /* ⚠️ Idempotence is marked per **element**, not by a global one-time __avBound lock:
       on the first run the coach page's avatar button has not yet been inserted by coach.js, and a global mark would exclude it forever.
       Changed to per-element checks (el.__avBound); when the element is replaced (new node), bind again. */
    function once(el, fn){ if(!el) return; if(el.__avBound) return; el.__avBound = true; el.addEventListener('click', fn); }
    var btn = document.getElementById('acctAvatarBtn');
    once(btn, function(){ avOpen('user'); });
    var x = document.getElementById('avPopClose');
    once(x, avClose);
    var d = document.getElementById('avPopDone');
    once(d, avClose);
    var tabs = document.querySelectorAll('.av-tab');
    for(var i = 0; i < tabs.length; i++){
      once(tabs[i], function(){ avSwitchTab(this.getAttribute('data-avtab')); });
    }
    if(!document.__avEscBound){ document.__avEscBound = true; document.addEventListener('keydown', function(e){ if(e.key === 'Escape') avClose(); }); }
  }

  /** Top account card (52px) follows the selection */
  function syncAccountCard(){
    var img = document.getElementById('acctAvatarImg');
    if(img){
      var want = userSrc();
      if(img.getAttribute('src') !== want) img.setAttribute('src', want);
    }
  }
  /* Sidebar avatar: what common.js injects is static HTML (injectNav only runs once on first ready),
     so after selecting an avatar you must change src manually, otherwise a page refresh is required for it to take effect. */
  function syncSide(){
    var img = document.querySelector('.side-me img');
    if(img){
      var want = userSrc();
      if(img.getAttribute('src') !== want) img.setAttribute('src', want);
    }
  }

  /* Mounted on window: coach bubbles (coach.js) and mock examiners (mock.js) both take from here */
  window.avUser = avUser;
  window.avExam = avExam;
  window.avCoach = avCoach;
  window.avUserSrc = userSrc;
  window.avExamSrc = examSrc;
  window.avCoachSrc = coachSrc;
  window.avSyncAccountCard = syncAccountCard;
  window.avSyncSide = syncSide;
  window.avOpen = avOpen;      // 10/3 22:55: clicking the examiner avatar in the coach page's top bar opens the popup via this
  window.avClose = avClose;

  /* Popup skeleton: the settings page and the coach page each have a #avatarCard empty container; this function injects the same structure into both.
     ⚠️ 10/3 22:55: the coach page (built by coach.js) only outputs an empty shell `<div id="avatarCard" hidden></div>`;
     without injecting content, avOpen() would show the empty div and nothing would be clickable — a probe measured #avatarPop as null. */
  var POP_HTML =
      '<div class="av-pop" id="avatarPop" role="dialog" aria-modal="true" aria-label="更换头像">'
    +   '<div class="av-pop-head">'
    +     '<div><b id="avPopTitle">换我的头像</b><span id="avPopHint">用在陪练聊天、侧边栏这些地方，换设备自动同步</span></div>'
    +     '<button class="av-pop-x" id="avPopClose" type="button" aria-label="关闭">✕</button>'
    +   '</div>'
    +   '<div class="av-pop-tabs" role="tablist">'
    +     '<button class="av-tab on" type="button" role="tab" aria-selected="true" data-avtab="user">我</button>'
    +     '<button class="av-tab" type="button" role="tab" aria-selected="false" data-avtab="coach">陪练</button>'
    +   '</div>'
    +   '<div class="av-grid" id="avUserGrid" role="radiogroup" aria-label="我的头像"></div>'
    +   '<div class="av-grid av-grid-coach" id="avCoachGrid" role="radiogroup" aria-label="陪练头像" hidden></div>'
    +   '<div class="av-pop-foot"><span id="avPopCount"></span>'
    +     '<button class="av-pop-done" id="avPopDone" type="button">完成</button></div>'
    + '</div>';
  /* Inject only when the container is empty (the settings page HTML already inlines the same structure, do not insert a duplicate) */
  function ensurePop(card){
    if(!card) return;
    if(!card.querySelector('#avatarPop')) card.innerHTML = POP_HTML;
  }

  /* Render once after the settings page is ready; other pages only sync the account card (if the element exists on the page) */
  function boot(){
    var box = document.getElementById('avatarCard');
    /* ⚠️ box is now a hidden popup container, **do not skip rendering just because it is hidden** —
       fill the grid inside the popup first so it is not blank when opened. */
    if(box){
      ensurePop(box);
      renderAll();
      avBind();
    }
    syncAccountCard();
    syncSide();
  }
  if(typeof ready === 'function') ready(boot);
  else if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  /* 10/4 10:20 hardening (she reported at 01:44: "clicking the avatar on the settings page does nothing / the Done and ✕ in the popup aren't clickable")
     — the probe _diag_nav.cjs caught that online `/settings.html` is 301-redirected by CF Pages to `/settings` (3 navigations);
         on a weak network boot() may run in the pre-navigation old document → events are bound to discarded nodes, so clicks do nothing.
     — Two safeguards:
        ① avBind is idempotent (marked with __avBound), safe to call repeatedly
        ② a delayed fallback binds once more (covers the case where the DOM has been replaced), plus event delegation on document,
           so delegation remains effective even if the button nodes are rebuilt. */
  function avBindDelegated(){
    if(window.__avDelegated) return;
    /* 🚨 10/4 10:45 second fix (her 10:08 image 1: "Done/✕ not clickable"):
       the previous version added a guard requiring "this page must have at least one avatar entry to bind" — but **the coach page's avatar button is inserted dynamically by coach.js's build() only when a tab is switched**,
       while av-picker's ready runs earlier → the guard judged "no entry" → **delegation was never bound** → Done/✕/tabs all unclickable.
       The probe _diag_av_dbg.cjs confirmed: before switching tabs coachExamAvBtn/avatarCard did not exist at all,
       and `__avDelegated` stayed undefined.
       Correct approach: **bind unconditionally** and rely on `closest()` to decide on a hit (do nothing when nothing matches).
       That way delegation is already on document no matter when the elements are inserted.
*/
    window.__avDelegated = true;
    document.addEventListener('click', function(e){
      var t = e.target;
      if(!t || !t.closest) return;
      if(t.closest('#acctAvatarBtn')){ avOpen('user'); return; }
      if(t.closest('#coachExamAvBtn')){ avOpen('coach'); return; }
      if(t.closest('#avPopClose') || t.closest('#avPopDone')){ avClose(); return; }
      /* 🔴 AV-PICKER-NARROW-1 (10-28): this used to be a bare `.av-tab`; one global delegation hijacked **any button anywhere on the site with that class**
         as an avatar tab — the three segmented controls on the settings page (theme appearance / body font size etc.) also had .av-tab
         but no data-avtab → every click ran avSwitchTab(null), toggling the whole group with empty data to on
         (measured: all three options lit up, aria-selected all written false). That was one real root cause of SET-RE-BRK-1.
         ⇒ Narrowed to only recognize elements with data-avtab: if there is no match, do nothing; nobody reusing the class will be hijacked again.
         The three groups at the page level have been changed to the dedicated class .set-seg; this line removes the "root of the landmine" so a future reuse cannot step on it again. */
      var tab = t.closest('.av-tab[data-avtab]');
      if(tab){ avSwitchTab(tab.getAttribute('data-avtab')); }
    }, true);
  }
  function avBindLate(){
    try{ avBindDelegated(); }catch(_){}
    try{
      var box = document.getElementById('avatarCard');
      if(box){ ensurePop(box); if(!box.querySelector('#avUserGrid').children.length) renderAll(); }
      avBind();
    }catch(_){}
  }
  if(typeof ready === 'function') ready(avBindLate);
  setTimeout(avBindLate, 1200);
  window.addEventListener('load', avBindLate);
  /* Third safeguard: the coach page's avatar button is inserted dynamically on tab switch, so add one more delayed pass
     (delegation is already bound unconditionally; this just also completes the "direct binding" so aria state stays in sync with the popup). */
  [2000, 4000, 6000].forEach(function(ms){ setTimeout(avBindLate, ms); });
})();
