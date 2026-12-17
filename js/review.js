/* Review page (merged page): called by common.js's runPageScript('review') during soft navigation.
   This page hosts scores (mock-exam results) + history (study trajectory) + the speaking block, with no single business script;
   the four business modules (scores / history / mock-history / speaking-practice) are all declared with ?v= in review.html's
   <head> as <script defer> tags, and runPageScript re-evals them in declaration order,
   and each of them auto-renders via ready() at its end — meaning this file actually doesn't need to pull any source code.

   ⚠️ 2026-09-17 fix for "the first entry shows the old page, only Ctrl+F5 makes it new, then it turns old again after a while":
   this file originally fetched('js/scores.js', { cache:'force-cache' }) itself to pull the source back and eval it.
   That URL carried no ?v= version number → it hit an old copy of any vintage from the browser's HTTP cache, and after eval
   it overwrote wholesale the same-named functions runPageScript had just installed per review.html's declarations (?v=new),
   then manually called render once more → stably rendering the old UI.
   And the full-page load path doesn't run this file at all (review.js was not originally in review.html's <script> tags),
   so a hard refresh was always correct — the symptom matches the phenomenon exactly.

   The responsibility is now narrowed to "idempotent fallback coordinator": ensure both content blocks eventually get rendered,
   which one renders first doesn't matter, and repeated rendering won't stack events (the container content is rebuilt wholesale).
   No more requests without a version number are made. */
(function () {
  // wait until the validation function is true (under soft navigation the following eval loop installs the modules synchronously, usually hitting on the next tick)
  async function waitUntil(test, ms) {
    const end = Date.now() + (ms || 3000);
    while (Date.now() < end) {
      let ok = false;
      try { ok = !!test(); } catch (e) { ok = false; }
      if (ok) return true;
      await new Promise(r => setTimeout(r, 40));
    }
    return false;
  }
  const filled = el => !!(el && String(el.innerHTML || '').trim());

  // ① full-paper speaking mock exam history (mock-history.js)
  async function ensureMockHistory() {
    const list = document.getElementById('mockHistoryList');
    if (!list) return;
    await waitUntil(() => window.MockHistory && typeof window.MockHistory.render === 'function');
    if (!window.MockHistory || typeof window.MockHistory.render !== 'function') return;
    if (filled(list)) return;                     // ready() has already rendered → don't rebuild the DOM again
    window.MockHistory.render(list, { countEl: document.getElementById('mockHistCount') });
  }

  // ② accumulated daily single-question speaking practice (speaking-practice.js)
  async function ensureSpeakingPractice() {
    if (typeof waitUntil !== 'function') return;
    await waitUntil(() => typeof window.renderSpeakingPractice === 'function');
    if (typeof window.renderSpeakingPractice !== 'function') return;
    const box = document.getElementById('spPracticeList');
    if (filled(box)) return;
    window.renderSpeakingPractice();
  }

  // ③ trajectory collapsing (she approved 10/1: daily records / speaking practice collapsed by default; expanded state remembered in sessionStorage for this session)
  function initRvFold() {
    const KEY = 'hub_rev_fold';
    let st = {};
    try { st = JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch (e) {}
    const secs = document.querySelectorAll('.rv-fold');
    for (let i = 0; i < secs.length; i++) {
      const sec = secs[i];
      const key = sec.getAttribute('data-foldkey');
      const head = sec.querySelector('.rv-fold-head');
      const body = sec.querySelector('.rv-fold-body');
      if (!key || !head || !body) continue;
      const apply = open => { sec.classList.toggle('open', open); body.hidden = !open; };
      apply(st[key] === true);
      head.addEventListener('click', () => {
        const open = body.hidden;
        apply(open);
        st[key] = open;
        try { sessionStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {}
      });
    }
  }


  /* 🔴 11-05 dead-shell cleanup (REVIEW-DEADSHELL-1): there used to be an applySubTab() here, whose job was to read the sessionStorage
     handshake signal hub_sub_review → then .click() the two .review-pill-tabs pill buttons the desktop had already removed.
     Tested (B2 check + A1 re-verification): it **produced no effect at all**, pure idling, so the whole block was deleted:
       ① those two buttons are 0 wide and 0 tall with empty text; users can't click them;
       ② the .tab-btn global delegation at common-pwa.js:70 that it triggered starts with b.closest('.tabs'),
          but the shell has class="review-pill-tabs" (no tabs class) → it returns immediately, doing nothing;
       ③ what actually lands "top-bar second level → trajectory" is deepLink() at js/rvx-data.js:280 (reads the sub from location.search),
          unrelated to this dead shell — tested: after clicking "trajectory" via soft navigation the URL is /review.html?sub=record and the filter switches to all,
          every reading along this path is identical value by value before and after the deletion.
     ⚠️ The handshake-signal mechanism itself is not scrapped; other places still use it (bank / corpus / plans / practice / speaking / writing),
     only the review path no longer needs it. */
  ready(() => {
    ensureMockHistory();
    ensureSpeakingPractice();
    initRvFold();
    /* After the dead shell is deleted, no one consumes the hub_sub_review handshake signal anymore — the top-bar second-level landing is now
       handled by deepLink() at js/rvx-data.js:280 reading the URL query (under soft navigation the URL already carries ?sub=, tested).
       Here we only take away and discard any residual signal: the mechanism's invariant is "take and delete"; if it were left,
       the next "ordinary entry" into the review page (no sub intent) would be hijacked by the previous handoff — exactly what the :614 comment guards against.
       Only to maintain the invariant; no landing action is performed. */
    try { if (typeof tbSubPending === 'function') tbSubPending('review'); } catch (e) {}
  });
})();
