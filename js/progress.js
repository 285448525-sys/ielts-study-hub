/* Speaking-practice data (pure display layer, DATA structure untouched).
   9/10 migration: originally "speaking page → data tab", now moved under "review page → speaking tab" (at Zhizhi's request),
   the speaking page's tab / progressView / progress.js references have all been removed.
   Loaded by review.html's <script defer>; self-renders on page load (same convention as speaking-practice.js).
   Global dependencies: DATA, escapeHtml, **FREQ_LABEL (defined only in data.js; restored there after being accidentally deleted in the 5879483 seasonal change)**. */
(function () {
  // aggregate all single-question handwritten practice records under one topic
  function topicRecords(s) {
    const out = [];
    if (s.type === 'P2') {
      const recs = (s.answers && s.answers.p2 && s.answers.p2.records) || [];
      recs.forEach(r => out.push(r));
    } else {
      const ans = s.answers || {};
      (s.questions || []).forEach((q, qi) => {
        const recs = (ans[qi] && ans[qi].records) || [];
        recs.forEach(r => out.push(r));
      });
    }
    return out;
  }
  function countOf(s) { return topicRecords(s).length; }
  function lastTs(s) { let m = 0; topicRecords(s).forEach(r => { if (r.ts > m) m = r.ts; }); return m; }
  function practiced(s) { return countOf(s) > 0; }

  window.renderProgress = function () {
    const el = document.getElementById('progressView');
    if (!el) return;

    const list = DATA.speaking || [];
    let total = list.length, doneTopics = 0, totalPass = 0;
    let p1Total = 0, p1Done = 0, p2Total = 0, p2Done = 0;
    list.forEach(s => {
      const c = countOf(s); totalPass += c;
      if (c > 0) doneTopics++;
      if (s.type === 'P2') { p2Total++; if (c > 0) p2Done++; }
      else { p1Total++; if (c > 0) p1Done++; }
    });
    const coverage = total ? Math.round(doneTopics / total * 100) : 0;

    /* R-5: coverage is written into #rvStatCoverage next to the three numbers in the trajectory bar.
       Never practiced (doneTopics === 0) shows "--" instead of 0% — 0% would be misread as "practiced but passed none".
       ⚠️ The value rule is exactly the same as the original card (Math.round(doneTopics / total * 100)), not a single number changed. */
    const covEl = document.getElementById('rvStatCoverage');
    if (covEl) covEl.textContent = doneTopics > 0 ? String(coverage) : '--';

    // progress bar per tier (only show tiers that actually appear in the data)
    const order = ['ultra', 'high', 'medium', 'low'];
    const present = order.filter(f => list.some(s => s.frequency === f));
    let bars = '';
    present.forEach(f => {
      const grp = list.filter(s => s.frequency === f);
      const gd = grp.filter(practiced).length;
      const pct = grp.length ? Math.round(gd / grp.length * 100) : 0;
      bars += '<div class="prog-bar-row"><span class="freq-badge ' + f + '">' + (FREQ_LABEL[f] || f) + '</span><div class="bar"><i style="width:' + pct + '%"></i></div><span class="bar-num">' + gd + '/' + grp.length + '</span></div>';
    });

    el.innerHTML =
      /* 🔴 R-5 (10-24): speaking practice originally had four count cards (total topics / practiced topics / coverage / total practice passes)
         cut down per plan Q2 to **coverage only**, and moved next to the three numbers in the trajectory bar (#rvStatCoverage).
         The other three numbers are no longer rendered — they are "how big a pile of stuff I have", not "how well I've practiced".
         ⚠️ The three variables total / doneTopics / totalPass are kept: the "Part blocks" and "per-tier progress" below
            still need total and per-question counts; deleting the variables would cause cascading errors. */
      '<section class="card"><h2>各档位进度</h2>' + bars + '</section>'

      + '<section class="card"><h2>Part 分块</h2><div class="prog-part"><span>P1 已练 <b>' + p1Done + '</b>/' + p1Total + '</span><span>P2 已练 <b>' + p2Done + '</b>/' + p2Total + '</span><span>P1 练习 <b>' + list.filter(s => s.type !== 'P2').reduce((a, s) => a + countOf(s), 0) + '</b> 遍</span><span>P2 练习 <b>' + list.filter(s => s.type === 'P2').reduce((a, s) => a + countOf(s), 0) + '</b> 遍</span></div></section>'

      /* 10-22 rename: the old "sentence challenge" engine was deleted entirely at her request, but **this card's data is not from the old engine** —
         it reads DATA.patternDrill.sentences.status, which is the progress written by "sentence practice" (sentence-drill.js, which she still uses)
         (the two historically shared the same field). So the card is kept, and only the title changes from the outdated "sentence challenge"
         to "sentence practice", to avoid deleting the progress display she is still using.
         ⚠️ Legacy (not changed, out of scope this time): the "go practice →" below points to speaking.html?senttab=1,
         that tab is now taken over first by the AI coach (coach.js) → clicking in lands on the coach page, not sentence practice. */
      + '<section class="card"><h2>句型练习</h2><div class="prog-part"><span>已掌握 <b id="sentProgMastered">' + sentProgMasteredText() + '</b></span><span>错题 <b id="sentProgWrong">' + sentProgWrong() + '</b></span><a class="prog-sent-go" href="speaking.html?senttab=1" style="color:var(--primary,#3a9a93);text-decoration:none;font-weight:600">去练 →</a></div></section>';
    // totals filled in asynchronously (fetch once when the bank isn't cached, backfill x/35 + wrong-question count — both numbers recomputed per the bank, orphan ids not counted)
    if(!(window.__sentBankCache && window.__sentBankCache.cats)){
      fetch('data/sentences.json?v=20260912b').then(r => r.json()).then(b => {
        if(b && b.cats && b.cats.length){
          window.__sentBankCache = b;
          const mel = document.getElementById('sentProgMastered');
          if(mel) mel.textContent = sentProgMasteredText();
          const wel = document.getElementById('sentProgWrong');
          if(wel) wel.textContent = String(sentProgWrong());
        }
      }).catch(() => {});
    }
  };

  /* design/17 3.5 helpers: sentence challenge x/y (all read from patternDrill.sentences.status; when the bank is missing show only x) */
  function sentProgCounts(){
    const st = (DATA.patternDrill && DATA.patternDrill.sentences && DATA.patternDrill.sentences.status) || {};
    let m = 0, w = 0;
    // iterate over the bank when it's already cached (orphan ids not counted, consistent with the sentence-practice page rule)
    if(window.__sentBankCache && window.__sentBankCache.cats){
      window.__sentBankCache.cats.forEach(cat => {
        cat.sentences.forEach(s => {
          const e = st[s.id];
          if(e && e.st === 'mastered') m++;
          else if(e && e.st === 'wrong') w++;
        });
      });
      return { m: m, w: w };
    }
    Object.keys(st).forEach(k => {
      if(st[k] && st[k].st === 'mastered') m++;
      else if(st[k] && st[k].st === 'wrong') w++;
    });
    return { m: m, w: w };
  }
  function sentProgMasteredText(){
    const c = sentProgCounts();
    let t = 0;
    if(window.__sentBankCache && window.__sentBankCache.cats){
      window.__sentBankCache.cats.forEach(cat => { t += cat.sentences.length; });
      return t ? (c.m + '/' + t) : String(c.m);
    }
    return String(c.m);
  }
  function sentProgWrong(){ return sentProgCounts().w; }

  // self-render (after the migration #progressView exists only on the review page, so loading counts once)
  ready(() => { if (typeof window.renderProgress === 'function') window.renderProgress(); });
})();
