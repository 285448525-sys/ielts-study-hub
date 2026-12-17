// Used for the 'week X' suffix on the countdown date
const WEEKDAY_CN = ['日','一','二','三','四','五','六'];
// The folded-state key for the 10/5 roadmap ②-2a 'do these three things today' (a pure local UI preference, **not stored in DATA** —
// storing it would require registering mergeData + setting up a merge probe, and syncing a folded state across devices is worthless).
const THREE_FOLD_KEY = 'hub_three_folded';
// ⚠️ The cross-page signal for 'land straight on the P1 drill' (QUICK_DRILL_KEY / QUICK_DRILL_VAL) **is defined in common.js** —
//   It is the contract between index.js (writer) and speaking.js (reader); only when both sides import common.js is there a single source of truth.
//   It was once written in this file; speaking.js couldn't read it -> the signal was read but the condition didn't hold -> silently nothing happened.

ready(async () => {
  const safe = fn => { try{ fn(); }catch(e){ console.error('[index] 渲染失败', fn.name || '', e); } };
  const s = (DATA && DATA.settings) || {};

  try{
    if(window.__hubAnalytics){
      window.__hubAnalytics.track('home_view');
      window.__hubAnalytics.trackReturn();
    }
  }catch(e){}

  /* 🔴 10/17 performance batch: the first-screen overlay is 'held down' until the two first-screen cards finish rendering.
     Why: the code at L17-19 below, when the official word bank is activated, must await fetching the word-pack json (about 2.5s on a slow network),
     and #threeThings (the three-things card) and section.meta (today focus / today to-learn) are adjacent vertically —
     the word pack hasn't arrived -> the three-things card renders late -> it expands 393~490px and pushes section.meta down.
     The overlay has already been dismissed at this point (DOMContentLoaded + 2 frames), so this is a **fully visible** shift:
     measured on a phone over Slow4G: CLS 0.33 (tests/_probe_clsawl_1017.cjs, AWL-active state).
     Approach: press the overlay once first (the _bootFinishSoon in common.js reads this flag),
     and after the two cards finish rendering, call window.__hubBootRelease() to release -> the shift happens while the overlay is still up.
     ⚠️ A two-way handshake prevents races: with a custom word bank this function has no await and will very likely finish **before**
     the two-frame rAF of _bootFinishSoon in common.js; at that point the release function hasn't been attached yet, so we can only set the ready flag first,
     and common.js will see ready when its turn comes and dismiss the overlay itself. Conversely (word bank activated), common.js arrives first,
     attaches the release hook, and this function calls it back after rendering. Neither path misses the dismissal. */
  window.__hubBootHold = true;
  const releaseBoot = () => {
    try{
      window.__hubBootReady = true;
      if(typeof window.__hubBootRelease === 'function') window.__hubBootRelease();
    }catch(e){}
  };

  // design/78: when the official word bank is activated, wait for the word pack to be ready before rendering the home page (custom doesn't fetch, zero extra requests)
  if(typeof wbActive === 'function' && wbActive() !== 'custom' && typeof obBankReady === 'function'){
    try{ await obBankReady(wbActive()); }catch(e){ console.error('[index] 官方词库加载失败', e); }
  }

  safe(() => {
    $('#userName').textContent = s.name || '同学';
  });

  /* 10/5 roadmap ②-2a: 'do these three things first today' for new users (shown only when real data exists, and things already done are not repeated)
     ⚠️ 10/5 23:40 **the order is semantic**: it must come before renderDashV6 —
        renderDashTasks (included in renderDashV6) reads 'has #threeThings been rendered yet' to decide
        whether to yield to the three-things card. Reverse the order -> it always reads 'not rendered' -> it hides the card even when there are tasks.*/
  safe(renderThreeThings);

  // v6 home page rendering (design/31 version A)
  safe(renderDashV6);

  /* 10/17 performance batch: both first-screen cards (three-things + v6 metrics) have finished rendering -> release the boot overlay.
     Must be placed after renderDashV6 (#threeThings grows itself, section.meta is filled by renderDashV6),
     and these two blocks are exactly the shift sources measured above. renderOnboardingBar comes later and only affects the page tail, no need to wait.
     ⚠️ **A double rAF** is required: right after the DOM is modified there is still no layout; if the overlay is dismissed in the same frame, the browser merges
     'the card expanding' and 'opacity starting to drop' into a single paint -> the layout-shift timestamp lands during the fade-out
     (that is exactly how 0.332 was left in measurement; a single rAF can't save it either). The double rAF works like this: after the first rAF the browser first paints
     a frame with 'cards in place + overlay still 100% opaque' (the shift happens in this frame, invisible to the user),
     and only in the second rAF does it release and dismiss the overlay -> the shift and the fade-out are fully staggered. The cost is just one extra frame ≈16ms for the overlay. */
  const _raf = window.requestAnimationFrame || (fn => setTimeout(fn, 16));
  _raf(() => _raf(releaseBoot));

  /* Roadmap 2 · 2b (10/12): after onboarding completion lands -> scroll to the three-things card + light highlight (one-time).
     Placed after both renders have run: at this point the card has finished rendering with real data, so the positioning/highlight lands on the final state.
     · The sessionStorage marker is deleted after being read -> refresh, re-entering home, or soft navigation re-running this file will not trigger it again
     · _tt.hidden fallback: when the day already has tasks the three-things card is displaced by the task card -> no scroll and no highlight (the task card takes priority; don't fight for it)
     · The folded state (hub_three_folded) is not expanded and its state is not flipped — keep it as-is; don't change user preferences for a one-time highlight */
  try{
    if(sessionStorage.getItem('hub_onb_landed')){
      sessionStorage.removeItem('hub_onb_landed');
      const _tt = document.getElementById('threeThings');
      if(_tt && !_tt.hidden){
        setTimeout(() => {
          _tt.scrollIntoView({ behavior: 'smooth', block: 'center' });
          _tt.classList.add('onb-landed');
          setTimeout(() => _tt.classList.remove('onb-landed'), 2600);
        }, 350);   // Wait for the first-screen bootLoader to finish + the render to settle */
      }
    }
  }catch(e){}

  // First-entry onboarding hint bar (home page only): appears while the three steps are incomplete; disappears permanently once all three steps are done or 'don't show again' is clicked
  safe(renderOnboardingBar);
  // HOME-ONB-1: common-pwa.js runs only once on a full-page load; when soft navigation returns to home, index.js rebuilds the in-page onboarding card
  safe(renderHomeGuide);

  // After the timer saves, refresh the whole-page metrics in place (soft navigation re-runs this file: remove the old listeners first, then attach the new ones)
  const prevHub = window.__hubSessionSaved;
  if(typeof prevHub === 'function') document.removeEventListener('hub:session-saved', prevHub);
  window.__hubSessionSaved = () => safe(renderDashV6);
  document.addEventListener('hub:session-saved', window.__hubSessionSaved);

  // Live refresh of the today-task card: cloud merge / timer state changes re-render in place (likewise detach the old listeners first, then attach, to prevent duplicate binding under soft navigation)
  if(typeof window.__hubDashTasksMerged === 'function') document.removeEventListener('hub:data-merged', window.__hubDashTasksMerged);
  /* 🔴 10/5 23:42 both must be re-rendered, and **the order is fixed: three-things first, task card second** —
     a cloud merge may bring 'there are tasks today' in or take it away; the two cards are mutually exclusive, so they must be recomputed in the same order,
     otherwise renderDashTasks will again read the #threeThings state from the previous round.*/
  window.__hubDashTasksMerged = () => { safe(renderThreeThings); safe(renderDashTasks); safe(() => renderHomeRail(todayKey())); safe(renderOnboardingBar); };
  document.addEventListener('hub:data-merged', window.__hubDashTasksMerged);
  if(typeof window.__hubDashTasksTimer === 'function') document.removeEventListener('hub:timer-state', window.__hubDashTasksTimer);
  window.__hubDashTasksTimer = () => { safe(renderThreeThings); safe(renderDashTasks); };
  document.addEventListener('hub:timer-state', window.__hubDashTasksTimer);

  /* A3a narrow screens: the side rail folds into a top collapsible block (collapsed by default; open it to see the ring / streak days / quick entries).
     Soft navigation re-runs this file -> detach the old listeners first, then attach, to prevent duplicate binding (same convention as the spots above). */
  const railBtn = document.getElementById('railToggle');
  const railBox = document.getElementById('homeRail');
  if(railBtn && railBox){
    if(window.__hubRailToggle) railBtn.removeEventListener('click', window.__hubRailToggle);
    window.__hubRailToggle = () => {
      const open = railBox.classList.toggle('open');
      railBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    railBtn.addEventListener('click', window.__hubRailToggle);
  }

  /* 10/5 23:50 she approved removing the bottom 'Install to desktop' entry (this spot originally had a line safe(install-init function)).
     Why removed: the manifest / icons / SW are all fine, but beforeinstallprompt only fires when 'the user has interacted enough with the site',
     a first visit almost never qualifies -> clicking it only pops 'one-click install not supported' = **a dead button**.
     Her exact words: 'it's in the way here, and then it can't even be used'.
     ⚠️ The function body has also been deleted, leaving no uncalled dead code.
        hubPwaState/hubPwaInstall in common.js are **kept** (a general capability, reusable if the entry is redone later;
        manifest.json is kept too — installed PWAs and the browser menu's 'Install app' still rely on it, and offline capability is unaffected). */
  // 10/1 evening · membership mini-badge: after the AI conversion card was removed, the membership state is folded into a small badge beside the hero greeting (she approved: 'not prominent, but it must not be hidden')
  safe(initVipChip);
});

// 10/1 evening · hero membership mini-badge: shown only when logged in; member = yellow 'VIP' plain text, non-member = gray 'Free'; clicking jumps to the membership page.
// vip_status is queried live, not cached (membership state must be accurate, same convention as vip.html); when not logged in / on request failure it stays hidden, never disturbing the first screen.
async function initVipChip(){
  const el = document.getElementById('heroVipChip');
  if(!el) return;
  let token = '';
  try{ token = localStorage.getItem('hub_auth_token') || ''; }catch(e){}
  if(!token) return;
  try{
    const r = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session': token },
      body: JSON.stringify({ action: 'vip_status' })
    });
    const j = await r.json();
    if(!j || j.ok !== true) return;
    if(j.vip){
      el.className = 'vip-chip vip';
      el.textContent = 'VIP';   // 10/1 evening: the bubble changed to plain text (she approved); the crown svg is retired
      el.hidden = false;
    } else {
      el.className = 'vip-chip free';
      el.textContent = '免费版';
      el.hidden = false;
    }
  }catch(e){}
}

/** v6->A3a home page rendering: countdown on one line + four number cards + three-things/task card + right side rail + today's record
 *  design/113A3a (10-21 she approved 'do this first'): not a single block of information is deleted; all changes are within the layout budget. */
function renderDashV6(){
  const now = new Date();
  const tkey = todayKey();
  const dateEl = $('#dashDate');
  if(dateEl) dateEl.textContent =
    (now.getMonth()+1).toString().padStart(2,'0')+'-'+now.getDate().toString().padStart(2,'0')
    +' · 周'+WEEKDAY_CN[now.getDay()];
  const hiEl = $('#dashHello');
  if(hiEl) hiEl.textContent = homeGreeting();

  // ---- Streak days chip (inside the countdown bar) ----
  const streak = calcStreak();   // For the unified implementation see common.js (shared by home / timer page)
  const chipEl = $('#dashStreakChip');
  if(chipEl){
    if(streak > 0){
      chipEl.hidden = false;
      chipEl.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M12 2c1 3-3 5 0 8 1 1 4-1 4 3 0 3-2 5-4 5s-4-2-4-5c0-3 2-4 4-4"/></svg>连续 '+streak+' 天';
    } else {
      chipEl.hidden = true;
    }
  }

  // ---- Countdown (one line: N days until the computer-based exam) ----
  // daysLeft === null means the exam date string is invalid (fallback return from daysUntil); must fall back to the entry point, must not fall into the <0 branch and mistakenly show 'already passed'
  const cd = examCountdown();
  const numEl = $('#dashHeroNum');
  if(numEl){
    if(!cd.hasExam || cd.daysLeft === null){
      // 10/10: originally rendered '--' (at large font sizes the two bold black blocks looked like garbled text) -> replaced with a directional entry
      numEl.innerHTML = '<a class="hero-setdate" href="settings.html"><span class="hs-t">还没设考试日期</span><span class="hs-a">去设置 →</span></a>';
    } else if(cd.daysLeft >= 0){
      numEl.innerHTML = '距机考还有<b>'+cd.daysLeft+'</b>天';
    } else {
      numEl.innerHTML = '<span class="hs-t">机考已结束</span>';
    }
  }

  // ---- Four number cards ----
  const todays = (DATA.sessions||[]).filter(x => x.date === tkey);
  const totalSec = todays.reduce((a,x)=>a+(x.durationSec||0),0);

  // ① Today's focus (goal = the daily commitment in settings)
  const goalH = Number((DATA.settings||{}).dailyGoalHours) || 0;
  const goalSec = goalH * 3600;
  const _hm = hmParts(totalSec);
  const focusVal = $('#statFocusVal'), focusTrack = $('#statFocusTrack'), focusSub = $('#statFocusSub');
  if(focusVal) focusVal.innerHTML = _hm.h+'<span class="u"> 小时 </span>'+_hm.m+'<span class="u"> 分</span>';
  if(focusTrack) focusTrack.style.width = (goalSec > 0 ? Math.min(100, Math.round(totalSec/goalSec*100)) : (totalSec>0?100:0)) + '%';
  if(focusSub){
    if(goalSec > 0){
      const left = Math.max(0, Math.round((goalSec-totalSec)/60));
      focusSub.textContent = left > 0 ? ('目标 '+goalH+' 小时 · 还差 '+left+' 分钟') : ('目标 '+goalH+' 小时 · 已达标');
    } else if(totalSec > 0){
      focusSub.textContent = '今天已学 ' + (_hm.h ? _hm.h+' 小时 ' : '') + _hm.m + ' 分钟';
    } else {
      /* 10-21 22:4x: it originally said 'go to "Timer" to start the first focus session' — the timer entry has been withdrawn (she said manual starting is not needed).
         Changed to explain the mechanism: studying any module automatically starts timing. */
      focusSub.textContent = '开始学就自动计时，不用手动开';
    }
  }

  // ② Today's words (W-DUE-2: the convention is unified through wordPlan — the daily cap she set decides; when unlimited, fall back to the algorithm convention.
  //    ⚠️ The hard-word count hardN still follows w.hardWord's original convention; that's a separate matter and is not changed along with this)
  const wp = wordPlan(tkey);
  const allWords = wbWords() || [];
  const hardN = allWords.filter(w => w && w.hardWord).length;
  const wordsVal = $('#statWordsVal'), wordsTrack = $('#statWordsTrack'), wordsTrackHard = $('#statWordsTrackHard'), wordsSub = $('#statWordsSub');
  if(wordsVal) wordsVal.innerHTML = wp.limited
    ? (wp.done+'<span class="u"> / '+wp.cap+' 个</span>')
    : (wp.due+'<span class="u"> 词待学</span>');
  if(wordsTrack) wordsTrack.style.width = (wp.limited ? Math.min(100, Math.round(wp.done/wp.cap*100)) : (allWords.length === 0 ? 0 : (wp.due>0?0:100))) + '%';
  if(wordsTrackHard) wordsTrackHard.style.width = (wp.limited ? Math.max(0, Math.min(100-Math.min(100,Math.round(wp.done/wp.cap*100)), Math.round(hardN/wp.cap*100))) : 0) + '%';
  /* W-DUE-2: the sub-line changed to 'today's goal N words · memorized M · K hard words' —
     it originally said 'to learn min(due,cap-done)', and that number simply didn't match anywhere else (her exact words: the numbers fought each other).
     When the cap = 0 (unlimited), keep the old copy 'N words to learn'; **do not print 'goal 0 words'**. */
  if(wordsSub) wordsSub.textContent = wp.limited
    ? ('今日目标 '+wp.cap+' 词 · 已背 '+wp.done+' · 常错 '+hardN+' 个')
    : (wp.due > 0 ? ('待学 '+wp.due+' 个 · 常错 '+hardN+' 个') : '去「单词」页挑第一批词');

  // ③ Speaking practiced (today's speaking-type session count: both practice partner and mock exam count, judged by moduleName containing 'speaking')
  const spkN = todays.filter(x => /口语/.test(String(x.moduleName || ''))).length;
  const spkVal = $('#statSpkVal'), spkSub = $('#statSpkSub');
  if(spkVal) spkVal.innerHTML = spkN+'<span class="u"> 次</span>';
  if(spkSub) spkSub.textContent = spkN > 0 ? '今天练了 '+spkN+' 次 · 保持' : '还没练 · 陪练抽一题';

  // ④ Mock exams this week (mockRecords with this Monday as the start point)
  const wkStart = weekStartKey();
  const mockN = (DATA.mockRecords || []).filter(r => r && String(r.date||'') >= wkStart).length;
  const mockVal = $('#statMockVal'), mockSub = $('#statMockSub');
  if(mockVal) mockVal.innerHTML = mockN+'<span class="u"> 套</span>';
  /* 10-23 P-1: 0 sets this week, but it may have been 15 days since the last mock exam — that is what she should know more,
     and it must not be covered up by '0 sets this week'. Day count = today - the latest mockRecords[].date. */
  if(mockSub){
    if(mockN > 0){
      mockSub.textContent = '本周已录 '+mockN+' 套';
    } else {
      let _last = '';
      (DATA.mockRecords || []).forEach(r => { if(r && String(r.date||'') > _last) _last = String(r.date||''); });
      const _days = _last ? Math.floor((Date.now() - new Date(_last.replace(/-/g,'/')).getTime()) / 864e5) : -1;
      mockSub.textContent = (_days >= 1) ? ('上次模考 ' + _days + ' 天前 · 该来一套了') : '本周还没录 · 来一套';
    }
  }

  // ---- Right side rail ----
  renderHomeRail(tkey);

  // ---- W-UI-1 batch 2 (10-26): settings completion bar + 7-cell mini calendar (design draft §2, 1:1 reproduction) ----
  renderHomeSetup();
  renderHomeWeek7(tkey);

  // ---- Today's task card (9/20: due-word suggestions + today's plan checklist, see renderDashTasks for details) ----
  // Note: safe is a constant inside the ready() closure, and this function is outside the closure and can't reach it -> renderDashTasks has its own try/catch fallback
  renderDashTasks();

  // ---- Today's study record bar chart ----
  const bodyEl = $('#dashRecBody');
  const totalEl = $('#dashRecTotal');
  if(!bodyEl) return;

  const byModule = {};
  todays.forEach(s => {
    const nm = s.moduleName || '未知';
    byModule[nm] = (byModule[nm]||0) + (s.durationSec||0);
  });
  const modNames = Object.keys(byModule);
  const maxDur = Math.max(...Object.values(byModule), 1);

  if(modNames.length === 0){
    /* 10-21 22:4x: this spot originally said 'go to "Timed study" to start checking in -> timer.html'. After the timer entry was withdrawn,
       changed to state the fact directly (studying any module on the site automatically starts timing) and to point the link at the most commonly used starting point 'memorize words'. */
    bodyEl.innerHTML = '<div class="empty-state">'
      +'<p style="text-align:center;padding:22px 0;color:var(--muted);font-size:14px;line-height:1.7">'
      +'今天还没有学习记录<br>'
      +'<a href="practice.html" style="color:var(--primary);font-weight:700;text-decoration:none">去背今天的单词，会自动开始计时 →</a>'
      +'</p></div>';
  } else {
    let html = '';
    modNames.forEach(nm => {
      const sec = byModule[nm];
      const pct = Math.round((sec/maxDur)*100);
      const m = Math.floor(sec/60);
      html += '<div class="rec-row">'
        +'<span class="nm">'+escapeHtml(nm)+'</span>'
        +'<span class="bar"><i style="width:'+pct+'%"></i></span>'
        +'<span class="dur">'+m+'m</span>'
        +'</div>';
    });
    bodyEl.innerHTML = html;
  }

  if(totalEl){
    const hm = hmParts(totalSec);
    totalEl.textContent = hm.h+'h'+hm.m+'m';
  }

  /* Roadmap 3 · 3a (10/12): the 'yesterday × today' aggregation — yesterday's sessions summary + today's due-review row.
     Inserted at the tail of the today-record card's render chain (re-entry idempotent: hub:session-saved / hub:data-merged will call renderDashV6 again).
     No sessions yesterday -> the whole section is not rendered (keeps the card lean, and doesn't write pressure copy like 'you didn't study yesterday', which she explicitly dislikes). */
  try{ renderDashYesterday(); }catch(e){}
}

/* ===== A3a side rail / greeting / week start (design/113A3a landing batch 10-21) ===== */
function homeGreeting(){
  const h = new Date().getHours();
  if(h < 11) return '早上好';
  if(h < 13) return '中午好';
  if(h < 18) return '下午好';
  return '晚上好';
}
/* ===== W-DUE-2 (10-25): the single convention for the home page's 'word count' = the 'daily study cap' she set =====
   Her exact words at 02:4x: 'the word page removed new-and-review, so the to-review data should follow the value I defined in settings; remember to change the home page display too'
   -> Every 'due / to-learn / review' number appearing on the home page follows `DATA.settings.practiceCfg.dailyCap`
     (the 'daily study cap' in the gear at the top-right of the word page, entry js/practice.js:1903, not the settings page);
     only when `dailyCap = 0` (unlimited) does it fall back to the old `wbDueCount()` algorithm convention — and in that case **never print 'goal 0 words'**.
   Why one function: this batch changes five spots (word card sub-line / today review row / three-things / due-word count / side rail completion),
   computing each one separately would inevitably make the numbers fight again — all of them read here; change the convention in one place and all five change together.
   ⚠️ Pure reads of DATA + existing functions, zero side effects, no database writes; not a single line of `practice.js` / `wordbank.js` was touched. */
function wordPlan(tkey){
  const t = tkey || todayKey();
  const p = (DATA && DATA.settings && DATA.settings.practiceCfg) || {};
  const cap = Math.max(0, Number(p.dailyCap) || 0);
  const done = (typeof wbPracticed === 'function') ? ((wbPracticed().words || []).length) : 0;
  const due = (typeof wbDueCount === 'function') ? (wbDueCount(t) || 0) : 0;
  const limited = cap > 0;
  return {
    cap, done, due, limited,
    goal: limited ? cap : due,                    // The number she set decides; unlimited -> fall back to the algorithm convention
    left: limited ? Math.max(0, cap - done) : due // How many are still short today (used for 'N more to pass')
  };
}

/* ===== 10-23 P-1: unify the home page number convention (her 14:4x screenshot: three numbers fighting each other) =====
   The same screen used to have three unrelated numbers: the today-task card header 'completed 5/5' (counting only the plan checklist),
   the in-card '1587 words due for review today' (the due count of the whole word bank), and the right ring '100% · all of today's tasks completed'.
   A reader seeing '100% all completed' would think the day can be wrapped up, and right next to it it says 1587 words to get through — self-contradictory.
   Approach: **one convention, three references**. This function is that single one — pure reads of DATA, zero side effects, unit-testable.
   🔴 W-DUE-2 overturned the original comment here that said 'dueWords still goes through wbDueCount… left untouched' —
      she explicitly required the daily cap to decide this time, so `dueWords` switched to wordPlan().left (how many are still short today).
      The semantics are still 'how many words are still owed today', so ∀ cap already fully memorized -> left = 0 -> both the ring and the card below can enter the 'done today' state. */
function dashStatusOf(tkey){
  const t = tkey || todayKey();
  const plan = (DATA.plans || []).find(p => p && p.date === t);
  const items = (plan && Array.isArray(plan.items)) ? plan.items : [];
  const itemsTotal = items.length;
  const itemsDone = items.filter(i => i && i.done).length;
  const wp = wordPlan(t);
  const dueWords = wp.left;
  return {
    itemsTotal, itemsDone,
    dueWords,
    wordsDone: wp.done,
    wordsGoal: wp.goal
  };
}

/* This Monday's 'YYYY-MM-DD' (local time): the week start uses Monday, consistent with the 'this week's mock exams' convention.
   ⚠️ Must split into three numbers and go through the local constructor; 'YYYY-MM-DD' fed to new Date() is parsed as UTC (around midnight it will be off by one day). */
function weekStartKey(){
  const d = new Date();
  const back = (d.getDay() + 6) % 7;   // Monday = 0
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back);
  const p = x => String(x).padStart(2,'0');
  return s.getFullYear() + '-' + p(s.getMonth()+1) + '-' + p(s.getDate());
}
/* Longest historical streak (computed from the date groups in sessions; best is display-only, not stored in DATA). */
function longestStreak(){
  const dates = [...new Set((DATA.sessions||[]).map(s => s && s.date).filter(Boolean))].sort();
  let best = 0, cur = 0, prev = '';
  for(const d of dates){
    cur = (prev && d === addDays(prev, 1)) ? cur + 1 : 1;
    if(cur > best) best = cur;
    prev = d;
  }
  return best;
}
/* Right side rail: today's completion ring / streak days (7-day dot matrix) / a summary of the completion on the phone's collapsed block.
   Convention: completion = done/total of today's plan items; no today plan -> 0% with a 'go to plans' pointer,
   don't invent a 'three-things completion' (the site has no such data; inventing one would be a fake metric). */
function renderHomeRail(tkey){
  try{
    /* 🔴 HOME-RAIL-PCT-1 (10-29 she: 'all 5 tasks completed but it only shows 4%'):
       10-23 P-1 once changed the ring to 'overall completion' = (plan completion + words memorized today) / (total plan items + words due today),
       in order to fix the false promise '100% yet over a thousand words still to get through'.
       But at 10-28 17:0x she approved **fix option one**: the ring counts only the plan tasks' done/total (5/5 should be 100%),
       word-memorization progress is taken over by the progress bar at the bottom of the word page — one ring no longer covers two jobs,
       otherwise with all 5 plan items checked, over a thousand words still sit in the denominator, it would forever show 4%, looking like it's broken.
       (Convention source: the note of queue HOME-RAIL-PCT-1; her exact words 'fix option 1'.) */
    const st = dashStatusOf(tkey);
    const plan = (DATA.plans || []).find(p => p && p.date === (tkey || todayKey()));
    const items = (plan && Array.isArray(plan.items)) ? plan.items : [];
    const total = st.itemsTotal;
    const doneN = st.itemsDone;
    const pct = total ? Math.min(100, Math.round(doneN / total * 100)) : 0;

    const setTxt = (id, v) => { const el = document.getElementById(id); if(el) el.textContent = v; };
    setTxt('railPct', pct + '%');
    setTxt('railTogglePct', pct + '%');
    /* Sub-copy below the ring: speaks only of plan progress, no longer mixing in word counts (word counts would make the '100%' statement wrong again).
       When there is no plan, provide the entry to the plans page, consistent with before. */
    const subEl = document.getElementById('railSub');
    if(subEl){
      if(!total){
        subEl.innerHTML = '<a href="plans.html" style="color:inherit;text-decoration:underline">去计划页排一下今天 →</a>';
      }else if(doneN >= total){
        subEl.textContent = '计划 ' + doneN + '/' + total + ' 项 · 今天的任务都完成了';
      }else{
        subEl.textContent = '计划 ' + doneN + '/' + total + ' 项';
      }
    }
    const ring = document.getElementById('railRingFg');
    if(ring) ring.style.strokeDashoffset = String(238.8 * (1 - pct/100));
    const mring = document.getElementById('railToggleRing');
    if(mring) mring.style.strokeDashoffset = String(62.8 * (1 - pct/100));
    /* 10-23: the small ring on the phone's collapsed block shares the same pct as the desktop ring; the animation runs through a single transition (see home.css),
       after a check it recomputes -> the ring turns smoothly instead of jumping. */

    // Streak days: current + 7-day dot matrix (the day with a session is lit)
    const streak = calcStreak();
    const best = longestStreak();
    setTxt('railStreakN', String(streak));
    setTxt('railToggleStreak', String(streak));
    const dots = document.getElementById('railDots');
    if(dots){
      const has = new Set((DATA.sessions||[]).map(s => s && s.date).filter(Boolean));
      let html = '';
      for(let i = 6; i >= 0; i--){
        const d = addDays(tkey, -i);
        html += '<i class="' + (i === 0 ? 't' : (has.has(d) ? 'f' : '')) + '"></i>';
      }
      dots.innerHTML = html;
    }
    const ssEl = document.getElementById('railStreakSub');
    if(ssEl){
      if(streak <= 0) ssEl.textContent = '今天还没有学习记录，学一会儿就开始算';
      else if(best > streak) ssEl.textContent = '再坚持 ' + (best - streak) + ' 天，就追平最佳纪录 ' + best + ' 天';
      else if(best === 1) ssEl.textContent = '好的开始，明天接着来';
      else ssEl.textContent = '已追平自己的最佳纪录 ' + best + ' 天';
    }
  }catch(e){ console.error('[index] 侧轨渲染失败', e); }
}

/* ==================== W-UI-1 batch 2 (10-26) · home page settings completion ====================
   She reviewed the mock-up at 10-25 19:2x and approved 'probably no problem, I guess'. Form basis: Duolingo / Shanbay both keep
   'how many steps remain' resident on the home page — more effective than one-time onboarding; it disappears once everything is configured and doesn't occupy space long-term.
   Four checks (zero new fields, all read from existing DATA.settings):
     ① Exam date   settings.examDate non-empty
     ② Target overall score   settings.targets.overall > 0
     ③ Four subject targets   all four subjects in targets > 0
     ④ Daily cap   settings.practiceCfg.dailyCap > 0
   All four configured -> the whole bar is not rendered (takes no space; the home page returns to its pre-change height, not breaking her 'one screen, no scrolling' requirement). */
function homeSetupItems(){
  const s = DATA.settings || {};
  const tg = s.targets || {};
  const cap = Number((s.practiceCfg || {}).dailyCap) || 0;
  const four = [tg.listening, tg.reading, tg.writing, tg.speaking];
  return [
    { name:'考试日期',   done: !!String(s.examDate || '').trim() },
    { name:'目标总分',   done: Number(tg.overall) > 0 },
    { name:'四科目标',   done: four.length === 4 && four.every(v => Number(v) > 0) },
    { name:'每日学习上限', done: cap > 0 }
  ];
}
function renderHomeSetup(){
  try{
    const box = document.getElementById('homeSetup');
    if(!box) return;                      // Soft navigation has swapped away this page's DOM; prevent a stale closure from writing by mistake
    /* Don't show the completion bar while the new-user onboarding card is present: onboarding itself is already configuring these items, and both appearing at once would be redundant. */
    const guide = document.getElementById('homeGuide');
    if(guide && !guide.hidden){ box.hidden = true; box.innerHTML = ''; return; }
    const items = homeSetupItems();
    const missing = items.filter(x => !x.done);
    if(!missing.length){ box.hidden = true; box.innerHTML = ''; return; }
    const done = items.length - missing.length;
    const pct = Math.round(done / items.length * 100);
    const names = missing.map(x => x.name).join(' · ');
    box.hidden = false;
    box.innerHTML =
      '<span class="ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg></span>'
      + '<span class="tx"><b>还有 ' + missing.length + ' 项没设置</b>（' + escapeHtml(names) + '） · '
      + '<a href="settings.html?pane=targets">30 秒搞定 →</a></span>'
      + '<span class="bar" role="img" aria-label="已完成 ' + done + ' / ' + items.length + '"><i style="width:' + pct + '%"></i></span>';
  }catch(e){ console.error('[index] 完成度条渲染失败', e); }
}

/* ==================== W-UI-1 batch 2 · 7-cell mini calendar ====================
   Design draft §2.3: 7 cells this week (starting Monday); inside a cell = study hours for that day (1 decimal place), no study = --;
   four color levels per the construction-note convention: <1h=l1 · 1~2h=l2 · 2~4h=l3 · ≥4h=l4; today gets an extra outline.
   Aggregation = the same set as history.js renderDays (sessions grouped by date -> durationSec summed), no new algorithm written.
   ⚠️ Why it is only mounted under the completion card: the design draft puts .week7 below the hero, but her home page's 'one screen, no scrolling' is
      a hard requirement (approved 10-21); one more cell in the main column would push it out of the first screen -> so it goes in the side rail (the design draft §2.3 text also says
      'add .week7 to the home page side rail (below the completion ring)'), and the main column height changes by zero. */
function renderHomeWeek7(tkey){
  try{
    const box = document.getElementById('homeWeek7');
    if(!box) return;
    const t = tkey || todayKey();
    /* The same aggregation set as renderDays: date -> that day's durationSec total (seconds) */
    const byDay = {};
    (Array.isArray(DATA.sessions) ? DATA.sessions : []).forEach(s => {
      if(!s || !s.date) return;
      byDay[s.date] = (byDay[s.date] || 0) + (s.durationSec || 0);
    });
    /* This week (starting Monday), 7 days. Today's cell is labeled 'today' (design draft convention), the others show the weekday. */
    const WD = ['周日','周一','周二','周三','周四','周五','周六'];
    /* 🔴 The slash date ('2026/10/26') is a local-midnight format recognized by both Safari/Edge, but **must not** append 'T00:00:00'
       — '2026/10/26T00:00:00' is an invalid date string; new Date returns Invalid Date directly,
       then getDate/getDay all become NaN, and all 7 cells turn undefined (confirmed by the first-run probe). */
    const now = new Date(t.replace(/-/g, '/'));
    const monday = new Date(now);
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));   // Back to this week's Monday
    let html = '';
    const p2 = x => String(x).padStart(2, '0');
    for(let i = 0; i < 7; i++){
      /* The base point takes the date from monday itself each round (monday is incremented by +1 day at the end of the loop), so label and d come strictly from the same source —
         don't separately compute addDays(baseStr, i): if the base point has been advanced, the double offset will make the whole row of dates drift by one cell. */
      const d = monday.getFullYear() + '-' + p2(monday.getMonth()+1) + '-' + p2(monday.getDate());
      const isToday = d === t;
      const sec = byDay[d] || 0;
      const h = sec / 3600;
      const tier = sec <= 0 ? '' : (h < 1 ? 'l1' : h < 2 ? 'l2' : h < 4 ? 'l3' : 'l4');
      const val = sec <= 0 ? '--' : (Math.round(h * 10) / 10).toFixed(1);
      html += '<div class="w7' + (isToday ? ' today' : '') + '">'
        + '<div class="d">' + (isToday ? '今天' : WD[monday.getDay()]) + '</div>'
        + '<div class="c' + (tier ? ' ' + tier : '') + '">' + val + '</div></div>';
      monday.setDate(monday.getDate() + 1);
    }
    box.innerHTML = html;
  }catch(e){ console.error('[index] 小日历渲染失败', e); }
}

/** Roadmap 3 · 3a: yesterday's study aggregation + today's review hint (pure reads of DATA, zero risk, zero new fields).
 *  The convention is fully the same source as the today-record card: merge durationSec by moduleName; topOf() maps sub ids to top-level subjects
 *  (e.g. 'listening vocabulary · listening-meaning selection' -> 'memorize words'), the same merge set as the sprint card in sprint.js, preventing the two conventions from fighting.
 *  The yesterday date key is computed with `new Date(Date.now()-864e5)` then todayKey(d); don't hand-assemble strings (guards against month boundaries / timezone errors). */
function renderDashYesterday(){
  const host = document.getElementById('dashRecBody');
  if(!host) return;
  let yd;
  try{ yd = new Date(Date.now() - 864e5); }catch(e){ return; }
  const ykey = (typeof todayKey === 'function') ? todayKey(yd) : '';
  const yList = (DATA.sessions || []).filter(x => x && x.date === ykey && (x.durationSec || 0) > 0);
  if(!yList.length) return;                      // Zero records yesterday -> the whole section is not rendered

  // Merge to the top-level subject. ⚠️ topOf() returns a moduleId (e.g. vocab/listening), not a Chinese name
  // (sprint.js's LABEL table is inside its IIFE, unreachable from outside) -> look up MODULES here to get the name,
  // otherwise it would render English field names like "vocab 25 minutes" (hit in real work during the 10/12 build, caught by the probe).
  const byMod = {};
  const nameOf = id => {
    try{
      for(const m of (MODULES || [])) if(m.id === id) return m.name;
    }catch(e){}
    return id;
  };
  yList.forEach(s => {
    let key = s.moduleId || '', nm = s.moduleName || '未知';
    try{ if(typeof topOf === 'function'){ const t = topOf(s.subId || s.moduleId); if(t) key = t; } }catch(e){}
    if(key && key !== (s.moduleId || '')) nm = nameOf(key);   // Only use the top-level name when the merge succeeded
    byMod[nm] = (byMod[nm] || 0) + (s.durationSec || 0);
  });
  const names = Object.keys(byMod);
  const totalSec = names.reduce((a, k) => a + byMod[k], 0);
  const parts = names.map(k => escapeHtml(k) + ' ' + Math.round(byMod[k] / 60) + ' 分钟');
  const hm = hmParts(totalSec);

  let html = '<div class="rec-yday">'
    + '<div class="rec-yday-h">昨天</div>'
    + '<div class="rec-yday-t">' + (hm.h > 0 ? hm.h + ' 小时 ' : '') + hm.m + ' 分钟 · ' + parts.join(' · ') + '</div>'
    + '</div>';

  // Today's review row: from W-DUE-2 the convention = wordPlan (the daily cap she set; when unlimited, fall back to wbDueCount)
  // Same convention as the word card's #statWordsSub / the task card — not a second set; when 0 are still short, the whole row hides
  try{
    const wpd = wordPlan(todayKey());
    const due = wpd.left;
    if(due > 0){
      html += '<div class="rec-yday rec-yday-due">'
        + '<a href="practice.html" style="color:var(--primary);font-weight:700;text-decoration:none">'
        + (wpd.limited ? ('今天要背 ' + due + ' 个单词 →') : ('今天有 ' + due + ' 个单词到期复习 →'))
        + '</a>'
        + '</div>';
    }
  }catch(e){}

  host.insertAdjacentHTML('afterbegin', html);
}

/** Seconds -> {h, m} (both floored, consistent with the historical convention of no carrying; negative / dirty values treated as 0).
    Why extracted: the hero 'today's study' card and the bottom-right 'total' repeat the same conversion in two places; extracting prevents changing one and missing the other. */
function hmParts(sec){
  const t = Math.max(0, Number(sec) || 0);
  return { h: Math.floor(t/3600), m: Math.floor((t % 3600) / 60) };
}


/* ===== 10/5 roadmap ②-2a · 'do these three things first today' =====
   Doubao review P0 (the site's biggest drop-off point): a new user opens the site and within 30 seconds is still reading the instructions / doesn't know what to click.
   Approach: **upgrade the existing onboarding**, don't build a new page — once onboarding is filled in (exam date entered + target selected) -> directly at the top of the home page
   3 small things that can be done today, each with a 'Start' button straight through. The core metric lands.

   How candidates are chosen (all computed from **her real local data**; pointing to a nonexistent entry = lying):
     ① Words due today (>0) -> go memorize words  ⭐ top priority; spaced-repetition due items should be done right away
     ② Any speaking practice records today? Yes -> suggest a mock exam; No -> 'practice speaking' (practice partner draws P1)
     ③ Haven't started studying today -> recommend a small 5-minute thing (before the timer was withdrawn on 10-21 it was 'start a focus session -> timer.html')
   ⚠️ **Non-overlapping division of labor** with the 'continue last time' card: that one is for 'go back to the last thing', this one is for 'the first thing not done yet today'.
   ⚠️ Completed candidates are removed directly; if none remain -> **the whole card is not rendered** (don't force three items just to fill the count).
   The folded state is stored in localStorage, not in DATA. */
function threeThingsList(){
  const tkey = todayKey();
  const out = [];

  // ① Today's words (W-DUE-2: the convention goes through wordPlan — the daily cap she set decides; when unlimited, fall back to wbDueCount)
  const wpw = wordPlan(tkey);
  const due = wpw.left;
  if(due > 0){
    out.push({
      key:'words', ic:'practice',
      /* This number is no longer the 'due count', so the word 'due' must be removed; otherwise it is misleading.
         'Enough once memorized' = the amount scheduled by the cap she set; memorize up to that number and today counts as done. */
      title: wpw.limited ? ('背 ' + due + ' 个单词') : ('背 ' + due + ' 个到期单词'),
      sub: wpw.limited ? '按你设的每日上限排的，背完今天就够' : '间隔重复到期了，现在背最省力',
      file:'practice.html', cta:'开始'
    });
  }

  // ② Whether speaking has been practiced today (has records -> suggest a mock exam; no records -> go to the practice partner to draw a question)
  const spokeToday = (DATA.sessions || []).some(x => x && x.date === tkey && /口语/.test(String(x.moduleName || '')));
  if(spokeToday){
    /* ⚠️ The mock exam tab has no query entry (in-site only open/autostart/senttab/drill are recognized),
       so **pass no parameters** — speaking.js lands on the question bank tab by default, and she clicks the 'mock exam' pill herself.
       Writing a query the site doesn't recognize (my first version wrote ?tab=mock) = clicking lands on the wrong tab,
       looking like 'clicked and nothing happened'. The same class of error as the 10/5 'continue last time' jumping to the wrong module. */
    out.push({
      key:'mock', ic:'mock', title:'来一次口语模考', sub:'今天练过了，用模考检验一下',
      file:'speaking.html', cta:'去模考'
    });
  }else{
    out.push({
      key:'speak', ic:'speaking', title:'练一题口语', sub:'陪练会抽一道 P1 真题，直接开口说',
      file:'speaking.html?drill=p1', cta:'开始'
    });
  }

  /* ③ Haven't started studying today -> recommend a small thing that takes 5 minutes (long difficult sentences).
     🔴 10-21 22:4x: this item was originally 'start a focus session -> timer.html'. She approved removing manual timing
        (her exact words: 'the site automatically starts timing whatever I study, so manually starting it is unnecessary') -> the original landing point is gone,
        replaced with 'long difficult sentences', which is equally zero-threshold but whose skill doesn't overlap with ② speaking.
        ⚠️ The criterion (whether anything has been studied today) stays as-is; only the recommended content changed.
        ⚠️ No query is written (the default tab of the corpus page is uncertain; writing parameters would instead land on the wrong tab — the same lesson as 10/5). */
  const studiedToday = (DATA.sessions || []).some(x => x && x.date === tkey && (x.durationSec || 0) > 0);
  if(!studiedToday){
    out.push({
      key:'corpus', ic:'corpus', title:'过一遍长难句', sub:'拆解 + 听写，5 分钟就够',
      file:'corpus.html', cta:'开始'
    });
  }
  return out;
}

function renderThreeThings(){
  const host = document.getElementById('threeThings');
  if(!host) return;

  /* 🔴 10/5 23:35 scenario-based (her 23:28 exact words: 'as a veteran user, this module is a burden...'
     but 'new users might like it, I can't really say' -> split by **whether there are tasks today**, not by new vs. veteran user):
       ① There are already tasks today -> **the whole module is not rendered**. Reason: she explicitly said 'I already have today's tasks placed here,
          so don't give me this block of stuff' — the today-task card already makes clear what to do today,
          and adding another 'suggestion' is **duplicate and mutually contradictory** information (one side tells her to memorize 570 words, while her own task list
          is already arranged). This is the same class of error as 'continue last time' back then: **if the site already has the capability, don't stack another layer of recommendations**.
       ② No tasks today -> this module **takes over the today-task card's position**, and provides a 'set it yourself' entry.
          Her exact words: 'replace the today-task module with this module... and at the same time you can still choose to set today's tasks yourself'.
     ⚠️ The judgment must read the **same** plan convention (todayKey + non-empty items), fully consistent with renderDashTasks;
        also ensureTodayPlanCarried() must run first (otherwise a normal user whose 'yesterday had tasks continuing today'
        sees an empty plan at judgment time -> is misjudged as a new user -> the suggestions get stuffed back in).
     ⚠️ Don't look at identity labels like 'is the user a VIP / has an avatar' — per the iron rule, user identity labels are forbidden.*/
  try{ ensureTodayPlanCarried(); }catch(e){}
  let hasTasks = false;
  try{
    const _p = (DATA.plans || []).find(p => p && p.date === todayKey());
    hasTasks = !!(_p && Array.isArray(_p.items) && _p.items.length);
  }catch(e){}
  if(hasTasks){
    host.hidden = true;
    host.innerHTML = '';
    return;
  }

  const list = threeThingsList();
  if(!list.length){ host.hidden = true; host.innerHTML = ''; return; }

  let folded = false;
  try{ folded = localStorage.getItem(THREE_FOLD_KEY) === '1'; }catch(e){}
  if(folded){
    host.hidden = false;
    host.innerHTML = '<button type="button" class="three-fold" data-three-open>'
      + '<span class="tf-dot" aria-hidden="true"></span><span class="tf-tx">今天先做这些</span></button>';
    const b = host.querySelector('[data-three-open]');
    if(b) b.addEventListener('click', () => {
      try{ localStorage.setItem(THREE_FOLD_KEY, '0'); }catch(e){}
      renderThreeThings();
    });
    return;
  }

  /* Roadmap 2 · 2c-C2 (10/12): the title changes with the actual count — originally only the two states 1/3;
     a new user's cold start has only 2 items (wbDueCount=0 -> the word-memorization item is naturally removed) yet it shows 'these three things', which doesn't match the name. */
  const head = list.length === 1 ? '今天先做这件事'
    : '今天先做这' + (['一','两','三','四','五'][list.length - 1] || String(list.length)) + '件事';
  host.hidden = false;
  /* No-task scenario: the bottom provides dual entries for 'set today yourself' (she required 'you can still set today's tasks yourself').
     ① AI arrangement: carries the hub_focus_plan_input signal; the plan page reads it in ready to focus the input box (the same approach as #dashAiPlanBtn)
     ② Manual add: go straight to the plan page. Both are **jumps**, and no DATA fields are added. */
  host.innerHTML = '<div class="three-card">'
    + '<div class="three-h"><h3>' + head + '</h3>'
      + '<button type="button" class="three-foldbtn" data-three-fold aria-label="收起" title="收起">收起</button>'
    + '</div>'
    + list.map(t => '<div class="three-row">'
        + '<span class="three-ic">' + ((typeof ICON !== 'undefined' && ICON[t.ic]) || '') + '</span>'
        + '<div class="three-l"><div class="three-t">' + escapeHtml(t.title) + '</div>'
        + '<div class="three-s">' + escapeHtml(t.sub) + '</div></div>'
        + '<a class="three-go" href="' + escapeHtml(t.file) + '" data-three-key="' + t.key + '">' + escapeHtml(t.cta) + '</a>'
      + '</div>').join('')
    + '<div class="three-plan">'
      + '<span class="three-plan-t">还想再加点？</span>'
      + '<a class="three-plan-b" href="plans.html" data-three-ai>AI 帮我安排</a>'
      + '<a class="three-plan-b" href="plans.html">自己添加</a>'
    + '</div>'
    + '</div>';
  const fb = host.querySelector('[data-three-fold]');
  if(fb) fb.addEventListener('click', () => {
    try{ localStorage.setItem(THREE_FOLD_KEY, '1'); }catch(e){}
    renderThreeThings();
  });
  /* 'AI arrange for me' -> the plan page and focus the input box (the signal shares the same key as #dashAiPlanBtn) */
  const aiBtn = host.querySelector('[data-three-ai]');
  if(aiBtn) aiBtn.addEventListener('click', () => {
    try{ sessionStorage.setItem('hub_focus_plan_input', '1'); }catch(e){}
  });
  /* The 'practice speaking' item: after soft-navigating to the speaking page, draw a question directly — saves 'arriving and still having to click once more'.
     ⚠️ The signal value must be **word-for-word identical** to the judgment in speaking.js ('p1'): if the two sides each write their own, they will inevitably not match,
     and the failure form is 'silently nothing happens' — the signal is read, the judgment doesn't hold, and nothing is reported.
     The signal value is centralized in the ONE constant below; change only this one spot. */
  const sp = host.querySelector('[data-three-key="speak"]');
  if(sp) sp.addEventListener('click', e => {
    e.preventDefault();
    try{ sessionStorage.setItem(QUICK_DRILL_KEY, QUICK_DRILL_VAL); }catch(e){}
    if(typeof hubSoftGo === 'function') hubSoftGo('speaking.html?drill=' + QUICK_DRILL_VAL);
    else location.href = 'speaking.html?drill=' + QUICK_DRILL_VAL;
  });
}

/* ===== Home page · today-task card (9/20) =====
   Open the home page and you know what to do today: top system suggestions (words due today) + DATA.plans today's checklist.
   - The due-word convention strictly follows practice.js buildQueue: en non-empty AND (no nextReview or nextReview<=today).
     Don't import practice.js; filter DATA.words locally under the same conditions (pure counting, no field repair / database writes).
   - Checking writes item.done immediately and calls hubSave(); no DATA fields are added (structure follows the existing convention in plans.js).
   - Adding / editing / deleting plans still happens only on the plans page; this card is read-only display + check write-back. */
function renderDashTasks(){
  // Built-in fallback: this function is called from two places — the ready closure (wrapped in safe) and the top-level renderDashV6; the call site outside the closure has no safe
  try{
  const host = document.getElementById('dashTodayTasks');
  if(!host) return;
  /* 🔴 Restore the display first on every entry: in the previous round with no tasks this card was collapsed via style.display='none',
     if the user has set tasks in this round it must be explicitly reset, otherwise **the card never comes back** (the classic 'one-time switch' trap).*/
  host.style.display = '';
  // The bug she reported: the first time the home page is opened each day, today's tasks are empty (you have to enter the plans page once first) —
  // The original carry-over logic was only triggered in plans.js render(); if the home page never enters the plans page, it never carried over.
  // Now the home page triggers it too (common.js ensureTodayPlanCarried, idempotent: if a plan object already exists for today, it's a no-op).
  try{ ensureTodayPlanCarried(); }catch(e){}
  // 10/2 commit4: the home page is also 'open today's plan' — sync the check-in; after 3 days without returning, the plans page gives a reschedule hint
  try{ touchPlanOpen(); }catch(e){}
  const tkey = todayKey();
  const plan = (DATA.plans || []).find(p => p && p.date === tkey);
  const items = (plan && Array.isArray(plan.items)) ? plan.items : [];
  const doneN = items.filter(i => i && i.done).length;
  const pct = items.length ? Math.round(doneN / items.length * 100) : 0;

  /* Due-word count: from W-DUE-2 it goes through wordPlan (the daily cap she set; when unlimited, fall back to wbDueCount).
     projectPlan.left = 'how many are still short today' — once the cap is fully memorized -> 0 -> the system suggestion row shows 'no words due today',
     the button is hidden, and the card can enter the 'done today' completion state (not fighting with the completion-state branch at :396). */
  const _wp = wordPlan(tkey);
  const dueWords = _wp.left;

  // design/78: when the official word bank is activated, 'go memorize words' jumps with a signal (practice.html ready reads hub_wb_goto and then switches the word source);
  // The new-user 'memorize the official word bank' button hardcodes the awl signal. When both links exist, each is bound.
  const bindWbLinks = () => {
    const goP = document.getElementById('dashGoPractice');
    if(goP && typeof wbActive === 'function' && wbActive() !== 'custom'){
      goP.addEventListener('click', () => {
        try{ sessionStorage.setItem('hub_wb_goto', wbActive()); }catch(e){}
      });
    }
    const goOff = document.getElementById('dashGoOfficialBank');
    if(goOff){
      goOff.addEventListener('click', () => {
        try{ sessionStorage.setItem('hub_wb_goto', 'awl'); }catch(e){}
      });
    }
  };

  // Card header: title + progress (shown only when there are tasks) + a thin progress bar
  /* 10-23 P-1: add the words 'plan checklist' to the card header — it originally only said 'completed 5/5',
     and readers would think that was the whole-site completion (right next to it it says 1587 words to get through — self-contradictory). */
  let html = '<div class="dash-tasks-h"><h3>今日任务</h3>'
    + (items.length ? '<span class="dash-tasks-count">计划清单 · 已完成 <b>' + doneN + '/' + items.length + '</b></span>' : '')
    + '</div>';
  if(items.length) html += '<div class="dash-tasks-bar"><i style="width:' + pct + '%"></i></div>';

  // System suggestion row: not a task, not checkable. design/78: for new users (custom with an empty word bank) changed to two-option copy;
  // the rest display by due count (when N=0, show 'no words due today' and make it not clickable)
  const _off = (typeof wbActive === 'function' && wbActive() !== 'custom');
  const _newbie = !_off && (!Array.isArray(DATA.words) || DATA.words.length === 0);
  if(_newbie){
    html += '<div class="dash-tasks-tip"><span class="txt">还没有自己的词库：可导入单词，或直接背官方 AWL 570 学术词</span>'
      + '<a href="practice.html" id="dashGoOfficialBank">背官方词库 →</a>'
      + '</div>';
  } else {
    html += '<div class="dash-tasks-tip"><span class="txt">'
      + (dueWords > 0 ? '今天还有 <b>' + dueWords + '</b> 个单词要过' : '今天没有到期单词')
      + '</span>'
      + (dueWords > 0 ? '<a href="practice.html" id="dashGoPractice">去背词 →</a>' : '')
      + '</div>';
  }

  // Empty state (no plan or no items today): guide to the plans page
  if(items.length === 0){
    /* 🔴 10/5 23:35 'do these first today' takes over the empty state (her 23:28: 'replace the today-task module with this module')
       — when there are no tasks, the three-things card **is itself** the answer to 'what to do today'; putting another empty-state card of 'no study plan for today yet +
          AI arrange for me + manual add' is **saying the same thing twice**.
       — so when there are no tasks, collapse this whole card and let #threeThings step up instead (it already has a set-up entry at the bottom).
       — when there are tasks, render this card as before (at that time the three-things card is not rendered; see the hasTasks branch in renderThreeThings).
       ⚠️ Here we use style.display rather than hidden: `.dash-tasks` has a CSS fallback style,
          and toggling only hidden would be overridden by the stylesheet's display.*/
    const three = document.getElementById('threeThings');
    const threeShown = three && !three.hidden && three.innerHTML.trim() !== '';
    if(threeShown){
      host.style.display = 'none';
      return;
    }
    html += '<div class="dash-tasks-empty">'
      + '<div class="tip">今天还没有学习计划</div>'
      + '<div class="btn-row">'
      + '<a class="btn" id="dashAiPlanBtn" href="plans.html">AI 帮我安排今天</a>'
      + '<a class="btn" href="plans.html">手动添加</a>'
      + '</div></div>';
    host.innerHTML = html;
    bindWbLinks();
    // AI button jump beacon: the plans page reads it in ready() to focus the input box and clears it (doesn't change the AI scheduling logic)
    const ai = document.getElementById('dashAiPlanBtn');
    if(ai) ai.addEventListener('click', () => {
      try{ sessionStorage.setItem('hub_focus_plan_input', '1'); }catch(e){}
    });
    return;
  }

  // Task rows: incomplete first, complete after (original order kept within each group); all text is escapeHtml'd.
  // 9/24: the jump capability migrated here from the plans page — a task whose target can be recognized has its whole row clickable; clicking goes straight through + autostart=1 starts timing on landing;
  // Unrecognizable ones (e.g. listening passage N) are not clickable. For question-number tasks (speaking P1 question N), the hover hint shows the parsed real question title.
  const sorted = items.slice().sort((a, b) => (a && a.done) === !!(b && b.done) ? 0 : (a && a.done ? 1 : -1));
  /* 🔴 10-22 she approved 'when there are more than 5~6 tasks the small screen overflows -> show only the first N + go to the plans page'.
     Why 5: measured that 6 tasks overflow by 62px at 1366×768 (design record see _measure_homefit),
     and 5 items fit in all four common viewport sizes. The sort already puts 'incomplete ones first', so what gets cut is the tail items
     — there will be no illusion that 'today's work is being hidden': the line below clearly states how many remain, and clicking goes straight to the plans page.
     ⚠️ Only affects this block on the home page; the plans page still shows the full list as before, and not one word of DATA has changed. */
  const TASK_CAP = 5;
  const shown = sorted.slice(0, TASK_CAP);
  const moreN = sorted.length - shown.length;
  html += shown.map(i => {
    // commit4: AI-generated items (module/action) prefer the structured jump; fall back to text guessing when unrecognizable
    const jmp = ((typeof planGenJump === 'function') && planGenJump(i))
      || ((typeof planJumpInfo === 'function') ? planJumpInfo(i && i.text) : null);
    return '<div class="plan-item ' + (i && i.done ? 'done' : '') + (jmp ? ' jumpable' : '') + '"'
      + (jmp ? ' data-jfile="' + escapeHtml(jmp.file) + '"'
        + (jmp.open ? ' data-jopen="' + escapeHtml(jmp.open) + '"' : '')
        + ' title="' + escapeHtml((jmp.label || '去学习') + '，点击直达并计时') + '"' : '')
      + '>'
      + '<input type="checkbox" ' + (i && i.done ? 'checked' : '') + ' data-toggle="' + escapeHtml(String(i.id)) + '" />'
      + '<span class="plan-text">' + escapeHtml(i && i.text) + '</span>'
      + '</div>';
  }).join('');
  /* The folded ones: a single clickable 'N more' row; clicking goes to the plans page (not expanded here — the one-screen-no-scroll rule for the home page was set on 10-21) */
  if(moreN > 0){
    html += '<a class="dash-tasks-more" href="plans.html">还有 <b>' + moreN + '</b> 条，去计划页看全部 →</a>';
  }
  // All tasks complete (items non-empty and done=100%) -> one line of positive feedback, without introducing XP / points fields
  if(doneN === items.length) html += '<div class="dash-tasks-done">今天的任务完成了</div>';
  host.innerHTML = html;
  bindWbLinks();

  // Check / uncheck: immediately write item.done + hubSave + refresh in place (the progress bar / completion state update in sync)
  host.querySelectorAll('input[data-toggle]').forEach(c => {
    c.addEventListener('change', () => {
      const p = (DATA.plans || []).find(x => x && x.date === todayKey());
      const it = p && Array.isArray(p.items) ? p.items.find(x => x && String(x.id) === c.dataset.toggle) : null;
      if(!it) return;
      it.done = c.checked;
      it.updatedAt = Date.now();   // 9/25 fix: checking on the home page must also touch the timestamp — without touching it, the cloud merge treats it as 'old data',
      hubSave();                   // and when the other side's same item carries an updated ts, the check gets wiped out (she measured it: checked a lot, refreshed, and they were gone)
      renderDashTasks();
      /* 10-23 she reported (in the screenshot the top-right ring was pinned at 100%): after checking, only the task card was redrawn,
         and the right 'today completion' ring still had the previous round's value -> it must be recomputed in the same frame.
         The convention is fully consistent with renderHomeRail (the same plan's done/total); no separate algorithm is set up. */
      try{ renderHomeRail(todayKey()); }catch(e){ console.error('[index] 勾选后刷新侧轨失败', e); }
    });
  });
  // 9/24: whole-row click -> jump (planJumpUrl carries autostart=1; the landing page starts timing directly).
  // Clicking on the checkbox doesn't jump (that's checking); rows whose target can't be recognized have no jumpable class and are not bound at all.
  host.querySelectorAll('.plan-item.jumpable').forEach(row => {
    row.addEventListener('click', e => {
      if(e.target && e.target.tagName === 'INPUT') return;
      const url = (typeof planJumpUrl === 'function') ? planJumpUrl({ file: row.dataset.jfile, open: row.dataset.jopen || '' }) : '';
      // commit4: uses soft navigation like other in-site links (no full-page refresh); hubSoftGo has an internal fallback for exceptions / non-site pages
      if(url){
        if(typeof hubSoftGo === 'function') hubSoftGo(url);
        else location.href = url;
      }
    });
  });
  }catch(e){ console.error('[index] 渲染失败 renderDashTasks', e); }
}

/* ===== First-entry onboarding hint bar (shown only on the home page) =====
   The state shares common.js's hub_onboarding_v1 with the overlay; it is shown only when 'onboarding was actually completed (entered) and the three steps are not all done',
   and old users with the silently backfilled state entered=false -> never disturbed. All three steps done / 'don't show again' clicked -> written as snoozed and gone permanently. */
function renderOnboardingBar(){
  /* HOME-ONB-1 (11-17): the home page has been changed to an in-page 'three steps to start' card on the right / below the greeting,
     no longer stacking the old three-step hint bar; the two appearing at once would be redundant and also squeeze the first screen taller. */
  if(document.getElementById('railGuideSlot') || document.getElementById('guideMobileSlot')){
    const old = document.getElementById('onbBarHost');
    if(old){ old.hidden = true; old.innerHTML = ''; }
    return;
  }
  // ⭐ Defined inside the function: index.js is a defer script, ready() executes synchronously up to this function,
  // a top-level const declared at the end of the file is still in the TDZ at this point (accessing it throws a ReferenceError). The order table of the three boot steps does not need to be shared across functions.
  const ONB_STEPS = [
    { key:'exam',   n:2, name:'考试日期' },
    { key:'effort', n:3, name:'每日投入' },
    { key:'words',  n:4, name:'词库' }
  ];
  const main = document.querySelector('main.container');
  if(!main || typeof getOnboarding !== 'function') return;
  let host = document.getElementById('onbBarHost');
  if(!host){
    host = document.createElement('div');
    host.id = 'onbBarHost';
    main.insertBefore(host, main.firstChild);
  }
  const st = getOnboarding();
  if(!st){ host.hidden = true; host.innerHTML = ''; return; }
  const s = st.setup || {};
  // ⭐ Actual completion state (see design/74 / the new three-step version of 9/30): besides "mark complete", it must also be computed from real data,
  //  otherwise "clearly filled in but forever showing unset" appears. The chip wording / done count / auto-snoozed all use this stance.
  //  - exam: settings.examDate has a value
  //  - effort: daily duration or word-memorization cap, either one > 0
  //  - words: the custom word list has words, or the current word source is the official library (design/78)
  const _pcfg = ((DATA.settings || {}).practiceCfg) || {};
  const actualDone = {};
  ONB_STEPS.forEach(function(x){
    if(x.key === 'exam') actualDone[x.key] = !!(s.exam || (DATA.settings || {}).examDate);
    else if(x.key === 'effort') actualDone[x.key] = !!(s.effort || Number(DATA.settings.dailyGoalHours) > 0 || Number(_pcfg.dailyCap) > 0);
    else actualDone[x.key] = (s.words === true || (Array.isArray(DATA.words) && DATA.words.length > 0) || (typeof wbActive === 'function' && wbActive() !== 'custom'));
  });
  const done = ONB_STEPS.filter(x => actualDone[x.key]).length;
  // Display condition: the onboarding was actually walked through (entered) + "don't prompt again" was not pressed + there are still unconfigured items
  if(st.snoozed || !st.entered || done >= ONB_STEPS.length){
    if(done >= 3 && !st.snoozed && typeof setOnboarding === 'function') setOnboarding({ snoozed:true });
    host.hidden = true; host.innerHTML = ''; return;
  }
  host.hidden = false;
  host.innerHTML = '';
  const bar = document.createElement('div');
  bar.className = 'onb-bar';
  const title = document.createElement('span');
  title.className = 'onb-bar-title';
  title.textContent = '初始设置 ' + done + '/3';
  bar.appendChild(title);
  ONB_STEPS.forEach(function(x){
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'onb-chip' + (actualDone[x.key] ? ' ok' : '');
    b.textContent = actualDone[x.key] ? (x.name + ' 已设 ✓') : (x.name + ' 未设置 →');
    b.addEventListener('click', function(){ if(typeof onbOpenSetup === 'function') onbOpenSetup(x.n); });
    bar.appendChild(b);
  });
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'onb-chip ghost';
  close.textContent = '不再提示';
  close.addEventListener('click', function(){
    if(typeof setOnboarding === 'function') setOnboarding({ snoozed:true });
    host.hidden = true; host.innerHTML = '';
  });
  bar.appendChild(close);
  host.appendChild(bar);
}

