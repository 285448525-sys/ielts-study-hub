/* ==========================================================================
   sp-list.js · Speaking page "cockpit / list rendering / P1 Q&A flow" domain (moved verbatim from js/speaking.js in T-009 S-2)
   --------------------------------------------------------------------------
   Source blocks: Section E (cockpit and list rendering) + Section K (P1 Q&A flow) of the plan §1.2
   Contents: renderCountdownBar (T-004 empty shell) / renderCockpit / renderList / renderGrouped /
        spCardHtml / refreshScoreAfterDiag / p1FlowInit

   🔴 Only the file address changed; not a single character of function bodies was modified (T-009 red line).
   🔴 All top-level declarations must be var / function — soft navigation re-runs each file via window.eval,
      const only lives in that one eval's lexical scope and is undefined in other files.
   Dependencies (all runtime calls; files are fully loaded before ready() runs, so this file may load first):
        sp-core.js  → getFiltered / tagsHtml
        sp-stats.js → getAggScore / getPracticeCount / scoreBadgeHtml / scoreLabel / scoreScopeTip
        speaking.js → global vars (curType/curFreq/...), SP_FREQ_GROUPS / SP_ICONS / __clearP2Timer
        sp-detail.js / sp-story.js → openDetail / spBackToListWithFeedback / gotoNextTopic / speakQuestion
   ========================================================================== */

/* ============================================================
   T-004 (2026-10-22): the original renderCountdownBar (10/3 B-version countdown banner) has been replaced by renderCockpit().
   The function is kept as an empty shell (the #spCountdown container was removed from speaking.html; getElementById returns null and it returns immediately).
   ⚠️ If the "N days until exam" strong-hint copy ever needs restoring, edit the main line of renderCockpit() directly — do not revive this function.
   ============================================================ */
function renderCountdownBar(){
  const el = document.getElementById('spCountdown');
  if(!el) return;   // T-004: container removed → return immediately (do nothing)
}
/* ============================================================
   T-004 (2026-10-22): cockpit = the old .sp-banner (question-bank scope) + .sp-countdown (exam-day countdown) merged
   — top half: exam-day countdown + primary button (random question); bottom half: three stats (bank size / practiced / must-know progress)
   — all data sources unchanged: examCountdown() (common.js) / SPEAKING_BANK_META / DATA.speaking computed live
   — ⚠️ when there is no exam date the whole block is not hidden: it degrades to a "question bank overview" (label becomes question bank scope); the cockpit always has content
   ============================================================ */
function renderCockpit(){
  const el = document.getElementById('spCockpit');
  if(!el) return;
  const M = (typeof SPEAKING_BANK_META !== 'undefined') ? SPEAKING_BANK_META : {};
  const bank = (DATA.speaking || []).filter(s => s && !s.framework && !/^sp_p[12]_\d+$/.test(s.id || ''));
  const c1 = bank.filter(s => s.type === 'P1').length;
  const c2 = bank.filter(s => s.type === 'P2').length;
  const total = c1 + c2;
  const ultra = bank.filter(s => s.frequency === 'ultra').length;
  const doneN = bank.filter(s => getPracticeCount(s) > 0).length;

  let cd = null;
  try{ cd = (typeof examCountdown === 'function') ? examCountdown() : null; }catch(e){ cd = null; }
  const hasExam = !!(cd && cd.hasExam && cd.daysLeft != null && cd.daysLeft >= 0);

  /* Main line: with an exam date → "Next exam · 2026-10-09" + days remaining + N P1 questions still unpracticed
     (T-004 scope correction 2026-10-22: the original implementation showed bank total / practiced / must-know progress, which didn't match the spec)*/
  const done1 = bank.filter(s => s.type === 'P1' && getPracticeCount(s) > 0).length;
  const done2 = bank.filter(s => s.type === 'P2' && getPracticeCount(s) > 0).length;
  const left1 = Math.max(0, c1 - done1);
  const cnDate = raw => {
    const m = String(raw || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? (+m[1]) + ' 年 ' + (+m[2]) + ' 月 ' + (+m[3]) + ' 日' : '';
  };
  let label, num, unit, sub;
  if(hasExam){
    const ds = cnDate(cd.raw);
    label = '下次考试' + (ds ? ' · ' + ds : '');
    num = String(cd.daysLeft);
    unit = '天';
    sub = left1 > 0 ? ('还剩 ' + left1 + ' 道 P1 没练') : 'P1 已全部练过';
  }else{
    label = '当前题库';
    num = String(total);
    unit = '题';
    sub = (M.season ? escapeHtml(M.season) + (M.region ? ' · ' + escapeHtml(M.region) : '') + ' · ' : '')
        + 'P1 ' + c1 + ' / P2 ' + c2;
  }

  /* Speaking average score: reuses this page's existing score basis (getAggScore = historical best per question, only the new 9/20 basis),
     then averages questions that have a score. When there is not a single score, this cell is hidden rather than showing 0. */
  let band = null;
  try{
    const vals = bank.map(s => getAggScore(s)).filter(v => v != null);
    if(vals.length) band = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 2) / 2;
  }catch(e){ band = null; }
  const tgtSp = (DATA.settings && DATA.settings.targets && +DATA.settings.targets.speaking) || 0;

  const cell = (k, v, bar, tail) =>
      '<div class="sp-stat-cell">'
    +   '<div class="sp-stat-k">' + k + '</div>'
    +   '<div class="sp-stat-v">' + v + (tail || '') + '</div>'
    +   '<div class="sp-bar"><span style="width:' + bar + '%"></span></div>'
    + '</div>';
  let stats = '';
  stats += cell('P1 题库进度', done1 + '<i>/ ' + c1 + ' 题</i>', c1 ? Math.round(done1 / c1 * 100) : 0);
  stats += cell('P2 题库进度', done2 + '<i>/ ' + c2 + ' 题</i>', c2 ? Math.round(done2 / c2 * 100) : 0);
  if(band != null){
    stats += cell('口语平均分', band.toFixed(1), Math.min(100, Math.round(band / 9 * 100)),
                  tgtSp ? '<i>目标 ' + tgtSp.toFixed(1) + '</i>' : '');
  }

  el.innerHTML =
      '<div class="sp-cockpit-top">'
    +   '<div class="sp-cockpit-left">'
    +     '<div class="sp-cockpit-label">' + label + '</div>'
    +     '<div class="sp-cockpit-main">'
    +       '<span class="sp-cockpit-num">' + num + '</span>'
    +       '<span class="sp-cockpit-unit">' + unit + '</span>'
    +       '<span class="sp-cockpit-sub">' + sub + '</span>'
    +     '</div>'
    +   '</div>'
    + '</div>'
    + '<div class="sp-cockpit-stats">' + stats + '</div>';
  /* SPK-BANK-DEDEXAM-1 (10-29, at 19:1x she specifically said "delete that mock exam button"):
     the "Start mock exam" button in the cockpit was deleted too — she wants zero mock exam entries left on the speaking question-bank page
     (the mock exam is still reachable from the recall page / top bar; that path is untouched). No button is rendered here anymore, and clicks are no longer forwarded. */
}
/* ============================================================
   SPK-INFO-1 (10-27): backfill the last-updated date on the speaking page "question bank info" collapsible header.
   🔴 The date **must come only from SPEAKING_BANK_META.updated**, never hardcoded in HTML —
      this is what guards against the stale-note lesson of 10-27 (from now on, changing the question bank touches only data.js, and the page follows automatically).
   When META is missing/malformed, leave it blank; never invent a date (blank is better than wrong).
   ============================================================ */
function renderSpkinfo(){
  const el = document.getElementById('spkUpdDate');
  if(!el) return;
  let d = '';
  try{
    const M = (typeof SPEAKING_BANK_META !== 'undefined') ? SPEAKING_BANK_META : null;
    d = (M && M.updated) ? String(M.updated) : '';
  }catch(e){ d = ''; }
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  el.textContent = m ? ((+m[1]) + ' 年 ' + (+m[2]) + ' 月 ' + (+m[3]) + ' 日') : d;
}
function renderList(){
  renderCockpit();   // T-004: cockpit refreshes together with filters (practiced/progress values change)
  renderSpkinfo();   // SPK-INFO-1: "last updated" in the collapsible header reads from META each time
  const list = getFiltered();
  const container = $('#spList');
  if(list.length === 0){
    container.innerHTML = '';
    $('#spEmpty').hidden = false;
    return;
  }
  $('#spEmpty').hidden = true;
  container.innerHTML = renderGrouped(list);
  container.querySelectorAll('[data-id]').forEach(c => {
    c.addEventListener('click', () => openDetail(c.dataset.id));
  });
  /* W-SPCRD-1 (10-25): the "Practice this question" button on question cards was removed, and this [data-drill] binding goes with it.
     🔴 js/coach.js's __coachDrill / drillById are untouched — the coach page still uses that path. */
  // <details>/<summary> already handles expand/collapse; do not layer another click toggle on top (double-fires, clicks appear to do nothing).
}
/* ============================================================
   10/3 B version "two-column workbench", below: four frequency-grouped collapsible panels (her choice of A toolbar + B grouping)
   — four frequency tiers (ultra/high/medium/low) each form their own group, no merging:
      must-know = ultra · high frequency = high · medium frequency = medium · low frequency = low
   — group headers carry question count + description; the must-know group is expanded by default, the rest collapsed (not forcing her to expand)
   — ⚠️ no filtering logic is changed; renderList's output is simply wrapped in one <details> per frequency tier
   ============================================================ */
function renderGrouped(list){
  const used = SP_FREQ_GROUPS.filter(g => list.some(s => g.freqs.indexOf(s.frequency) >= 0));
  if(!used.length) return '';
  return used.map(g => {
    const items = list.filter(s => g.freqs.indexOf(s.frequency) >= 0);
    if(!items.length) return '';
    /* The four groups always stay separate cards: the group header keeps only the color dot / group name / question count / arrow; <summary> handles native collapsing. */
    return '<details class="sp-panel" data-gkey="' + g.key + '"' + (g.open ? ' open' : '') + '>'
      + '<summary class="sp-panel-head">'
        + '<i class="sp-panel-dot" aria-hidden="true"></i>'
        + '<h3>' + g.label + '</h3>'
        + '<span class="sp-panel-n">' + items.length + ' 题</span>'
        + '<svg class="sp-panel-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>'
      + '</summary>'
      + '<div class="sp-panel-body">' + items.map(s => spCardHtml(s)).join('') + '</div>'
      + '</details>';
  }).join('');
}
function spCardHtml(s){
  const title = s.titleEn || s.title || '';
  const zh = s.titleZh || '';
  const best = getAggScore(s);
  const count = getPracticeCount(s);
  /* B version: question cards switch to a horizontal layout — left frequency color bar + middle English/Chinese (fills remaining space) + right tag group + right arrow.
     freq-* classes also color the left bar (CSS uses the [data-freq] attribute selector). */
  /* 🔴 10/4 19:20 — at 19:10 she reported "address / important decision you were happy with are cut off, a chunk is clipped", several times.
     Probe confirmed (tests/_verify_bankcards.cjs): the old structure was **four blocks in a row** rail|main|tags|go,
     while .sp-card-main only had min-width:0 (compressible without limit) → when an English title got long (e.g.
     "An important decision you were happy with"), with insufficient flex space:
       · the title was squeezed into a single nowrap+ellipsis line (that's the actual "clipping")
       · the round arrow sp-card-go was pushed to **the next line and wrapped back to the far left** (measured right=38 while the card's right edge=377)
       · .sp-card-tags's max-width:46% + overflow:hidden was hard-cutting tags
     Fix: **switch to two columns** — left column (rail + title/Chinese/tags **stacked vertically**) + right column (arrow).
        Title now **wraps** (no more nowrap+ellipsis); tags move to the bottom of the left column and follow the title.
        This way, no matter how long the title, the card only grows taller — content is never cut, never misaligned.
     T-004 (2026-10-22) structure contract unchanged (still rail | main | go two columns),
     only the "Practice this question" button changed to a **text-link** style (CSS .sp-card-drill already has background and border removed),
     all class/data-drill kept in the DOM → event bindings and the 10/4 anti-truncation fix are unaffected. */
  return '<div class="sp-card sp-card-row" data-id="' + s.id + '" data-freq="' + escapeHtml(s.frequency || '') + '">'
    + '<span class="sp-card-rail" aria-hidden="true"></span>'
    + '<div class="sp-card-main">'
      + '<div class="sp-card-title">' + escapeHtml(title) + scoreBadgeHtml(best, count, s) + '</div>'
      + (zh ? '<div class="sp-card-zh">' + escapeHtml(zh) + '</div>' : '')
      + '<div class="sp-card-tags">' + tagsHtml(s) + '</div>'
    + '</div>'
    + '<button type="button" class="spt-bank-go" tabindex="-1" aria-hidden="true">开始练<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg></button>'
    /* W-SPCRD-1 (10-25): her exact words at 03:0x "delete all the start buttons and practice-this-question buttons" → the one in the right column was removed.
       With the right column empty, .sp-card-main takes the full row width (titles still wrap without truncation — see the .sp-card-row rework in css). */
    + '</div>';
}

/* The design/12 phase-one skeleton card was retired in design/16 P0 (buttons/panels/link constants removed);
   the s.answers.p2.skeleton data field and cloud sync are kept, so already-filled data remains visible on other machines. */
// After a diagnosis/score is saved, update the list badge and detail-page header score in sync
function refreshScoreAfterDiag(s){
  if(!s) return;
  renderList();
  const bestEl = document.querySelector('.sp-detail-best');
  if(bestEl){
    const bestScore = getAggScore(s);
    if(bestScore != null){
      // Label wording: includes grammar + vocabulary only, so it isn't mistaken for an IELTS overall band
      bestEl.textContent = (s.type === 'P1' ? 'P1 平均分' : '历史最高') + '：' + scoreLabel(bestScore) + '分（语法+词汇）';
      bestEl.title = scoreScopeTip();
    }
  }
}
/* === 26 · P1 Q&A flow: one card per question + progress + stepping (called from the P1 branch of openDetail) === */
function p1FlowInit(s){
  var list = document.querySelector('.sp-q-list');
  if(!list || !s.questions || !s.questions.length) return;
  var items = Array.prototype.slice.call(list.querySelectorAll('.sp-q'));
  if(!items.length) return;
  var n = items.length;
  s.answers = s.answers || {};

  // Default position: 9/15 Zhizhi draft resumption — the first sub-question with "no draft and no score" (quit at question 3, re-enter straight to question 3
  // and the draft is still there); when everything has a draft/score, fall back to the first question without a score; then fall back to question 1
  var cur = 0;
  var positioned = false;
  for(var i = 0; i < n; i++){
    var __a = s.answers[i];
    var __hasText = __a && __a.text && String(__a.text).trim();
    if(!__hasText && bestOfQuestion(__a) == null){ cur = i; positioned = true; break; }
  }
  if(!positioned){
    for(var k = 0; k < n; k++){ if(bestOfQuestion(s.answers[k]) == null){ cur = k; break; } }
  }

  // ① Progress header (dots + n/n badge): 9/15 Zhizhi asked for it to be removed; no longer rendered

  // ② Stepper navigation (9/15: bottom "Save/Delete/Next topic" removed; inserted after the question-card list)
  // 9/24 she approved: Done / Next question group folded into this row, appearing only on the **last sub-question**, taking the place of "Next question" →
  //   last sub-question = Previous · Done · Next question group (one row); other sub-questions = Previous · Next question (those two buttons don't appear at all).
  //   Previously Done/Next question group hung alone in a separate row at the very bottom of the page (sp-action-row), crammed together with the timer bar and taking two rows; removed.
  var nav = document.createElement('div');
  nav.className = 'sp-flow-nav';
  // design/57: counter on the left (plain text), Previous as a ghost pill, Next as an ink pill (original classes kept, event bindings unchanged)
  nav.innerHTML = '<span class="sp-flow-count"></span>'
    + '<button class="sp-flow-prev btn-ghost" type="button">← 上一题</button>'
    + '<button class="sp-flow-next btn-ink" type="button">下一题 →</button>'
    + '<button class="btn btn-med sp-flow-finish" id="p1FinishBtn" type="button" hidden>完成</button>'
    + '<button class="btn btn-primary sp-flow-topic" id="p1NextTopicBtn" type="button" hidden>下一大题 →</button>';
  list.insertAdjacentElement('afterend', nav);

  // ③ Completed summary (9/16 fix: inserted after nav instead of after list —
  //    previously two insertAdjacentElement('afterend', list) calls put the summary ahead of the stepper buttons)
  var done = document.createElement('div');
  done.className = 'sp-flow-done';
  done.hidden = true;
  nav.insertAdjacentElement('afterend', done);

  // 9/22 Zhizhi: topic-level exits — Done = return to the question-bank list with feedback; Next question group = continue in list order
  // 9/24: both buttons were moved into the stepper navigation row (see above); no separate row here anymore
  nav.querySelector('#p1FinishBtn').addEventListener('click', function(){ spBackToListWithFeedback(s.id); });
  nav.querySelector('#p1NextTopicBtn').addEventListener('click', function(){ gotoNextTopic(); });

  function render(){
    items.forEach(function(li, idx){ li.classList.toggle('active', idx === cur); });

    /* 🟢 AUTO-READ-RESTORE-1 (11-03, she reversed her own decision in person on 11-02):
       "Actually what I meant was auto-read everywhere... I didn't tell you to delete this feature" — auto-read is a product feature; restore it.
       Basis: switching to a sub-question auto-reads once (only the current question, no continuous reading, no bombardment); the speaker button stays as replay.
       Each render reads only "the current question" once; reading again when switching back is reasonable (that's another question switch).
       ⚠️ Probes/debug windows must always use --mute-audio so playback doesn't disturb her (that's what she actually disliked). */
    var _arCur = items[cur];
    if(_arCur){
      var _arTx = _arCur.querySelector('.sp-q-text');
      var _arBtn = _arCur.querySelector('.sp-tts');
      if(_arTx && _arTx.textContent.trim()) speakQuestion.speak(_arTx.textContent.trim(), _arBtn);
    }

    // Progress dots: 9/15 Zhizhi requested removal (dots + n/n badge no longer rendered)

    // Stepper button state (9/24: on the last sub-question "Next question" is replaced by Done / Next question group; other sub-questions don't show these two buttons)
    var prev = nav.querySelector('.sp-flow-prev');
    var next = nav.querySelector('.sp-flow-next');
    var cnt = nav.querySelector('.sp-flow-count');
    var finBtn = nav.querySelector('#p1FinishBtn');
    var topicBtn = nav.querySelector('#p1NextTopicBtn');
    var isLast = (cur === n - 1);
    if(cnt) cnt.textContent = '第 ' + (cur + 1) + ' / ' + n + ' 题';
    prev.disabled = (cur === 0);
    next.hidden = isLast;
    if(finBtn) finBtn.hidden = !isLast;
    if(topicBtn) topicBtn.hidden = !isLast;

    // Completed summary: 10/2 (she approved) the whole block permanently retired — "never opened it once"
    done.hidden = true;

    // Scroll back to the top of the question card after switching questions
    var top = list.getBoundingClientRect().top + window.scrollY - 12;
    window.scrollTo({ top: top, behavior: 'smooth' });
  }

  nav.querySelector('.sp-flow-prev').addEventListener('click', function(){ if(cur > 0){ cur--; render(); } });
  // 9/24: on the last sub-question "Next question" is hidden (making way for Done/Next question group); this only handles advancing
  nav.querySelector('.sp-flow-next').addEventListener('click', function(){
    if(cur < n - 1){ cur++; render(); }
  });

  render();
}
