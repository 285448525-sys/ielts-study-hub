/* Speaking mock exam · main controller (state machine)
   Flow: start card → P1 (2 required major questions + 2 optional major questions · 3 sub-questions each · 13 including opening name) → P2 (1 min prep + 2 min talk) → P3 (5 AI follow-up questions, reusing common.js MockGenP3) → report
   Architecture:
   - Input layer: candidate types/pastes English answers directly into page text boxes (recording / speech-to-text removed)
   - Brain layer: callRelay → DeepSeek (generate P3 follow-ups + score the text)
   - Pronunciation score: only the fixed score from settings (pronunciation assessment removed; no more iFlytek / AI estimation)
   - Examiner window (10/1 batch 3): a random SVG illustrated examiner per session + name badge; P1/P3 large centered window, P2 switches #mockStage.p2-mode to two columns
   Red lines: don't touch callRelay / DATA.scores; pronunciation score comes from settings; PAGES only appends mock; question bank is read-only. */
(function(){
  let mockState = null;
  /* 10/2 fix (second review): race lock on the start/resume entry. ensureMockLib() has a script-injection window of up to 2.5s,
     and clicking the "Mock" tab repeatedly within that window, or auto-resume on first visit racing a manual click, starts two runExam calls:
     two overall timers, mockState overwriting each other, torn stage state → frozen and only a refresh helps.
     Use mockEntering to synchronously block re-entry until mockState is ready; after that mockState takes over
     (reset to null when the report is shown / interrupted / exited). */
  let mockEntering = false;

  /* ---------- Mock progress persistence (localStorage snapshot, auto-resume after soft navigation / refresh) ----------
     Serialize "answered questions + current phase + question index + seconds remaining" to localStorage,
     and when re-entering after leaving the mock page (soft navigation or refresh), resume from the breakpoint instead of starting over. */
  const RESUME_KEY = 'ielts_mock_resume_v1';
  function saveResumeSnapshot(phase, index, remaining){
    if(!mockState) return;
    if(window.AiTask) mockState.aiTask = window.AiTask.token() || mockState.aiTask || '';
    try{
      const snap = {
        v: 1, ts: Date.now(),
        p1Set: mockState.p1Set,
        p2Topic: mockState.p2Topic,
        answers: mockState.answers,
        pronSource: mockState.pronSource,
        p3qs: mockState.p3qs || [],
        examiner: mockState.examiner || null,   // 10/1 batch 3: examiner is saved with the snapshot, so resume/refresh keeps the same examiner
        notebook: mockState.notebook || '',    // 10/3 23:05: P2 prep notes are saved with the snapshot, so resume/refresh doesn't lose them
        totalRemaining: mockState.totalRemaining != null ? mockState.totalRemaining : TOTAL_LIMIT,
        phase: phase,
        aiTask: mockState.aiTask || '',
        index: index,
        remaining: (remaining == null ? 0 : remaining)
      };
      localStorage.setItem(RESUME_KEY, JSON.stringify(snap));
    }catch(e){}
  }
  function loadResumeSnapshot(){
    try{
      const raw = localStorage.getItem(RESUME_KEY);
      if(!raw) return null;
      const s = JSON.parse(raw);
      if(!s || s.v !== 1) return null;
      if(!Array.isArray(s.p1Set) || !s.p2Topic || !Array.isArray(s.answers)) return null;
      if(['P1','P2-prep','P2-talk','P3'].indexOf(s.phase) === -1) return null;
      return s;
    }catch(e){ return null; }
  }
  function clearResumeSnapshot(){ try{ localStorage.removeItem(RESUME_KEY); }catch(e){} }
  /* ---------- "Exit mock" button (10/2 change: floating red FAB bottom-right → solid small button in the right half of the top yellow bar) ----------
     Exit interaction: click button → dialog with three choices:
       · Save progress and exit: keep the localStorage snapshot, return to the start card (next time entering mock auto-resumes; in the same session she can also click "Continue last mock")
       · Clear record and exit: clear the snapshot, return to the start card
       · Continue mock: close the dialog, stay on the current question
     Her words: not floating, a solid button, low-saturation orange-yellow a bit darker than the yellow bar, in the right half of the yellow bar, slightly smaller.
     Mount inside #mockTotalTimerWrap (the yellow bar), push to the far right with margin-left:auto; when the yellow bar is hidden the button hides with it,
     and it disappears with its parent when the stage is hidden / tab switched / report shown, without polluting other pages. */
  /* 9/26 she approved: after clicking "Start mock", the page shows only mock content (hide sidebar and tab row, see speaking.html .mock-immerse).
     When the report appears / she exits midway / interruption / tab switch, always restore the normal layout — otherwise the page would contain only the mock with no tab to click and would freeze. */
  function setMockImmerse(on){
    try{ document.body.classList.toggle('mock-immerse', !!on); }catch(e){}
    /* 🔴 10/20 mock lock (speaking mock): do two things together ——
       ① Report "exam in progress" to SW → on SW update it no longer force-refreshes via c.navigate() and knocks her out of the mock
          (on 10/15 this was only added to bank.js; writing/speaking remained a gap → confirmed in testing).
       ② Enable the global mock lock → clicking the sidebar/back during a mock won't swap out the whole <main> (drafts and answers won't vanish).
       ⚠️ A speaking mock is "answering questions", not "exam timer running", but it must not be interrupted by refresh/navigation either. */
    try{
      if(typeof hubExamLock === 'function') hubExamLock(!!on, '模考进行中，先交卷或退出模考再切换页面', !on);
      if(navigator.serviceWorker && navigator.serviceWorker.controller){
        navigator.serviceWorker.controller.postMessage({ type: 'EXAM_STATE', inExam: !!on });
      }
    }catch(e){}
  }
  function injectExitButton(){
    if($('#mockExitBtn')) return;
    const host = $('#mockTotalTimerWrap') || $('#mockStage');
    if(!host) return;
    const b = document.createElement('button');
    b.id = 'mockExitBtn';
    b.type = 'button';
    b.className = 'mock-exit-btn';
    b.setAttribute('aria-label', '退出模考');
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg> 退出模考';
    b.onclick = () => showExitModal();
    host.appendChild(b);
  }
  function removeExitButton(){ const b = $('#mockExitBtn'); if(b) b.remove(); }
  function showExitModal(){
    if($('#mockExitModal')) return;
    const backdrop = document.createElement('div');
    backdrop.id = 'mockExitModal';
    backdrop.className = 'mock-modal-backdrop';
    backdrop.innerHTML =
      '<div class="mock-modal" role="dialog" aria-modal="true">'
      + '<h3>退出模考？</h3>'
      + '<p class="mock-modal-desc">是否需要保存本次模考进度？保存后，下次进入模考可继续未完成的部分；不保存将清除本次所有答题记录。</p>'
      + '<div class="mock-modal-actions">'
      + '<button class="mock-modal-btn save" id="mockExitSave">保存进度并退出</button>'
      + '<button class="mock-modal-btn clear" id="mockExitClear">不保存，清除记录退出</button>'
      + '<button class="mock-modal-btn cancel" id="mockExitCancel">继续模考</button>'
      + '</div></div>';
    backdrop.addEventListener('click', e => { if(e.target === backdrop) closeExitModal(); });
    document.body.appendChild(backdrop);
    const save = $('#mockExitSave'); if(save) save.onclick = () => { closeExitModal(); exitToStart(true); };
    const clear = $('#mockExitClear'); if(clear) clear.onclick = () => { closeExitModal(); exitToStart(false); };
    const cancel = $('#mockExitCancel'); if(cancel) cancel.onclick = () => closeExitModal();
  }
  function closeExitModal(){ const m = $('#mockExitModal'); if(m) m.remove(); }
  /* 🔴 10-23 fix for "clicked exit but can't get out" (she reported: all three options in the exit dialog are clickable, but after clicking she's still in the exam room).
     Root cause: on 10/2 this clicked the **hidden MOCK tab**; since 10/15 the "Mock" entry has moved from the tab bar to the question-bank filter row
     #spMockJumpBtn, leaving the MOCK tab as just a shell that "carries the switching logic" — its click handler (speaking.js:374) immediately
     calls window.__mockEnter(). So "Exit mock" runs to exitToBank() → clicks the MOCK tab → instantly starts another session
     (resume if there's a snapshot, new session if not) → exactly what she saw: "dialog closed, page still the exam room", as if the button did nothing.
     Reproduced in testing: after clicking "Save progress and exit", stage was still visible, mock-immerse still applied, exit button still there, and the call stack was
     `exitToBank → speaking.js MOCK branch → __mockEnter`.
     Fix: exit/interruption always returns to the **question bank** (BANK) — that's exactly where the "Mock" button sits, semantically "back to where you can start again",
     which doesn't conflict with her ⑨ request on 10/20 (don't exit to an unrelated page): it's not leaving the speaking page, just returning to the bank layer.
     Fallback: if the BANK tab can't be found, just hide #mockView; never use the MOCK tab as an exit again. */
  function exitToBank(){
    try{
      if(window.__sptTabs && typeof window.__sptTabs.show === 'function'){
        window.__sptTabs.show('mock');
        return;
      }
      const bt = document.querySelector('#tabs [data-type="BANK"]');
      if(bt){ bt.click(); return; }
      const mv = $('#mockView'); if(mv) mv.hidden = true;
      const lv = $('#listView'); if(lv) lv.hidden = false;
    }catch(e){}
  }
  function exitToStart(save){
    if(window.__mockTick){ clearInterval(window.__mockTick); window.__mockTick = null; }
    stopTotalTimer();
    if(!save) clearResumeSnapshot();   // Saving keeps the snapshot for resume
    removeExitButton();
    setMockImmerse(false);          // 9/26: exiting mock → restore normal layout
    setP2Mode(false);               // 10/1 batch 3: clear two-column mode so the next start enters cleanly
    if(window.AiTask) window.AiTask.end();
    mockState = null;
    $('#mockStage').hidden = true;
    $('#mockReport').hidden = true;
    exitToBank();
    toast(save ? '已保存进度，下次进入模考可继续' : '已清除本次模考记录');
  }
  /* 10/8 fix (caught with a probe): view exclusivity was only done in speaking.js's tab click handler,
     while "auto-resume / start mock" directly showing #mockView **never hid sibling views** →
     #listView and others still took up space layered over the mock (clicks intercepted / stage squeezed).
     Add the same exclusivity list here as the tab handler (speaking.js:240), single responsibility: entering mock = only mock remains. */
  function showOnlyMockView(){
    ['#listView','#detailView','#matView','#pdView','#sentView','#coachView'].forEach(sel => {
      try{ const el = document.querySelector(sel); if(el) el.hidden = true; }catch(e){}
    });
    const mv = $('#mockView');
    if(mv) mv.hidden = false;
  }

  async function resumeFromSnapshot(){
    if(mockEntering || mockState) return;   // 10/2 fix: prevent concurrent double-start during injection window / while exam is in progress
    mockEntering = true;
    const snap = loadResumeSnapshot();
    if(!snap){ mockEntering = false; return; }
    let vipOk = null;
    try{ vipOk = await authVipCheck(); }catch(e){ vipOk = null; }
    if(vipOk !== true){
      mockEntering = false;
      toast(vipOk === null ? '会员状态暂时没查到，稍后再试' : '口语模考是会员专属，开会员后每周可以考 10 场');
      return;
    }
    if(!snap.aiTask){
      const quotaFull = await mockQuotaFull();
      if(quotaFull){
        mockEntering = false;
        toast('口语模考这周跑满 ' + quotaFull.total + ' 场啦，先让 AI 喝口水，下周满血回来');
        return;
      }
    }
    if(window.AiTask){
      if(snap.aiTask) window.AiTask.resume('mock_exam', snap.aiTask);
      else window.AiTask.start('mock_exam');
    }
    mockState = { p1Set: snap.p1Set, p2Topic: snap.p2Topic, answers: snap.answers, pronSource: snap.pronSource, p3qs: snap.p3qs || [], totalRemaining: (snap.totalRemaining != null ? snap.totalRemaining : TOTAL_LIMIT), notebook: snap.notebook || '', aiTask: snap.aiTask || '' };
    mockEntering = false;   // 10/2 fix: state already synced into place (this line is before the first await), re-entry is now blocked by mockState
    // Examiner: prefer the one in the snapshot (resume keeps the same person); if an old snapshot lacks the field, pick one at random now
    mockState.examiner = snap.examiner || pickExaminer();
    renderExaminer(mockState.examiner);
    // 10/1 batch 3 fix: #mockView is hidden by default, auto-resume must show the container and switch tab highlight to "Mock" as well, so visual state stays consistent.
    // 10/8: route through showOnlyMockView() instead (also hides #listView shown by default on the tab, so resume no longer layers)
    showOnlyMockView();
    resetScoringView();             // 10/8: reset the scoring view
    document.querySelectorAll('#tabs .pill-tab').forEach(b => b.classList.toggle('active', b && b.dataset && b.dataset.type === 'MOCK'));
    $('#mockReport').hidden = true; $('#mockStage').hidden = false;
    setMockImmerse(true);           // 9/26: resume also enters immersive mode
    injectExitButton();
    startTotalTimer();
    toast('已恢复上次未完成的模考，继续答题');
    await ensureMockLib();   // Before resuming, make sure the report library is ready
    await runExam(snap);
  }

  /* ---------- utilities ---------- */
  function shuffle(a){ a = a.slice(); for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); const t=a[i]; a[i]=a[j]; a[j]=t; } return a; }
  function sampleOne(a){ return a[Math.floor(Math.random()*a.length)]; }
  function fmtClock(sec){ const m=Math.floor(sec/60), s=sec%60; return String(m).padStart(2,'0')+':'+String(s).padStart(2,'0'); }
  /* 10/20 bottom-bar progress (she said: "also check how official or mature sites design the lower bar on other mock pages"):
     Shares the same wording as the phase pill on the question card; no new state introduced.
     "Part 1 (3 / 12)" → take the i/n inside the parentheses for the progress bar; for P2's "Part 2 · Prep (1 min)",
     the parentheses aren't i/n, so show only the phase name (clear the progress bar; don't pretend there's progress). */
  function syncMockBar(t){
    const ix = $('#mockBarIx'), fill = $('#mockBarFill');
    if(!ix) return;
    const m = /（\s*(\d+)\s*\/\s*(\d+)\s*）/.exec(t || '');
    if(m){
      const i = +m[1], n = +m[2];
      ix.textContent = '第 ' + i + ' / ' + n + ' 题';
      if(fill) fill.style.width = Math.max(5, Math.round(i / n * 100)) + '%';
    } else {
      ix.textContent = (t || '').replace(/（[^）]*）/g, '').trim();
      if(fill) fill.style.width = '';
    }
  }
  function setPhase(t){ const el=$('#mockPhase'); if(el) el.textContent=t; syncMockBar(t); }

  /* ---------- examiner video window (10/1 batch 3 · she approved "the examiner's face appears on screen") ----------
     Visual = realistic photo (img/examiner/*.jpg, AI-generated photorealistic imagery, no real portrait-rights issue).
     One at random per session + English name badge; P1/P3 large centered window, on P2 #mockStage gets p2-mode for two columns (question left + small window right). */
  /* 🔴 10/22 she approved (T-006): "no choosing the examiner; during a mock, whoever is randomly picked is the one you get".
     · The "Change examiner look" modal tab has been removed (av-picker.js); settings.examAvatar is no longer read by any UI;
     · the old "selected one has a 50% priority" logic was deleted wholesale — each session is purely random among 8, whoever is drawn is who appears;
     · old values in existing users' localStorage such as exam-f / exam-m / ex-sophia have no reader left and affect no behavior.
     · Examiner pool 4 → 8 (4 added on 10/22: Vivian / Arjun / Carmen / Eric, same spec as the original 4). */
  const EXAMINERS = [
    { id: 'af', name: 'Sophia Turner', img: 'img/examiner/ex-sophia.jpg' },
    { id: 'am', name: 'Daniel Hughes', img: 'img/examiner/ex-daniel.jpg' },
    { id: 'a', name: 'Emily Carter', img: 'img/examiner/ex-emily.jpg' },
    { id: 'b', name: 'James Wilson', img: 'img/examiner/ex-james.jpg' },
    { id: 'c', name: 'Vivian Chen', img: 'img/examiner/ex-vivian.jpg' },
    { id: 'd', name: 'Arjun Mehta', img: 'img/examiner/ex-arjun.jpg' },
    { id: 'e', name: 'Carmen Ruiz', img: 'img/examiner/ex-carmen.jpg' },
    { id: 'f', name: 'Eric Lam', img: 'img/examiner/ex-eric.jpg' }
  ];
  /* Purely random: pick one of 8, no priority, no weighting, no "the one she picked". */
  function pickExaminer(){
    return sampleOne(EXAMINERS);
  }
  function renderExaminer(ex){
    const img = $('#mockExaminerImg'), nm = $('#mockExaminerName');
    if(!img) return;
    if(ex && ex.img){ img.src = ex.img; img.alt = 'Examiner ' + (ex.name || ''); }
    if(nm) nm.textContent = (ex && ex.name) ? ex.name : 'IELTS Examiner';
    setExaminerState('');
  }
  function setExaminerState(t){
    const el = $('#mockExaminerState');
    if(el) el.textContent = t || '';
  }
  function setP2Mode(on){
    const st = $('#mockStage');
    if(st) st.classList.toggle('p2-mode', !!on);
  }
  /* 10/6 code-quality cleanup: delete setMockStep().
     The `#mockSteps .mock-step` it queries **does not exist** in speaking.html or any JS
     (site-wide grep finds only this one reference, and there is no .mock-step CSS either),
     → querySelectorAll always returns an empty NodeList and forEach does nothing, **without throwing**.
     A classic "looks like it works but is actually spinning its wheels" dead code (same family as the 10/6 word-library B2 silent failure).
     It used to be called once per question in the P1/P3 loops, i.e. one useless full-document query per question. */
  function setMockSubCount(idx, total){
    const el = $('#mockSubCount');
    if(el) el.textContent = 'Q ' + idx + ' / ' + total;
  }

  /* Soft navigation only evals js/mock.js; mock-report in the head isn't re-executed,
     so inject that library dynamically here (with caching to avoid duplicate loads); direct visits already have it (loaded via head defer).
     Recording / speech-to-text have been removed; mock-asr.js is no longer injected. */
  function ensureMockLib(){
    return new Promise(resolve => {
      const done = () => { if(window.MockReport) resolve(); };
      if(window.MockReport) return resolve();
      let pending = 0;
      ['js/mock-report.js'].forEach(src => {
        if(document.querySelector('script[data-mocklib="'+src+'"]')) return;
        pending++;
        // With ?v=: same origin as the page declaration, avoids picking up a stale copy from HTTP cache overwriting the new MockReport (9/17)
        const s = document.createElement('script');
        s.src = (typeof declaredSrc === 'function') ? declaredSrc('mock-report.js') : 'js/mock-report.js';
        s.defer = true; s.setAttribute('data-mocklib', src);
        s.onload = () => { pending--; if(pending<=0) done(); };
        s.onerror = () => { pending--; if(pending<=0) done(); };
        document.head.appendChild(s);
      });
      if(pending === 0) done();
      setTimeout(done, 2500); // Fallback: continue anyway after 2.5s
    });
  }

  /* ---------- event delegation: report page "Try again"----------
     10/2 (she approved): the start-card/resume buttons were removed (click "Mock" to go straight to the exam, snapshot auto-resumes),
     leaving only the report-page retry in the delegation. Still delegated via #mockView (binding survives soft navigation / cloud-sync re-render). */
  function bindMockViewDelegation(){
    const view = $('#mockView');
    if(!view || view.__mockDelegated) return;   // On soft-nav rerun #mockView is replaced with a new element, so the flag naturally expires and no duplicate binding occurs
    view.__mockDelegated = true;
    view.addEventListener('click', e => {
      const retry = e.target.closest('#mockRetryBtn');
      if(retry){
        if(window.__mockTick){ clearInterval(window.__mockTick); window.__mockTick = null; }
        startExam();
        return;
      }
    });
  }

  /* ---------- notes and answer box ----------
     10/3 23:05 (history): ① notes stay on screen (stored in mockState.notebook, visible throughout talk/P3); ② answer box autoGrow.
     10/8 rework (she approved): notes are no longer a mirror of the answer box — prep phase = an independent editable slip of paper (write keywords),
     frozen read-only after "End prep", completely unrelated to her talk content. See bindNoteEditor / paintNoteForPhase. */

  function renderMockNote(){
    const box = $('#mockNote'), body = $('#mockNoteBody');
    if(!box || !body) return;
    const txt = ((mockState && mockState.notebook) || '').trim();
    if(!txt){ box.hidden = true; body.textContent = ''; return; }
    body.textContent = txt;
    box.hidden = false;
  }
  /* Text box auto-grow: grows with the content so she can see everything she wrote (she reported "the box doesn't change with the text").
     Cap at maxH (default 46vh); after that it scrolls internally instead of continuing to break the layout. */
  function autoGrowManual(){
    const ta = $('#mockManual');
    if(!ta) return;
    ta.style.height = 'auto';
    const maxH = Math.max(220, Math.round(window.innerHeight * 0.46));
    ta.style.height = Math.min(ta.scrollHeight, maxH) + 'px';
    ta.style.overflowY = ta.scrollHeight > maxH ? 'auto' : 'hidden';
  }
  /* 10/8 she approved reworking the note mechanism: prep-phase notes = an editable slip (#mockNoteInput, write a few keywords),
     completely independent of the answer box (#mockManual).
     ⚠️ Old root cause (she reported "the note field and answer field were exactly the same and synced"): the old version had no separate note input;
     during prep it mirrored the answer box content into renderMockNote() in real time → note = answer, changing together.
     Now notes are writable only during prep (saved to mockState.notebook in real time, surviving refresh/resume),
     frozen read-only after "End prep" (shown via #mockNoteBody), visible throughout talk/P3 and no longer changing with the answer (keeping the 10/3 stay-on-screen requirement). */
  function bindNoteEditor(){
    const input = $('#mockNoteInput');
    if(!input) return;
    if(input.__noteSaveFn) input.removeEventListener('input', input.__noteSaveFn);
    input.__noteSaveFn = () => { if(mockState) mockState.notebook = input.value; };
    input.addEventListener('input', input.__noteSaveFn);
  }
  /* Note visibility switches by phase: prep = editable; all others = frozen read-only (only shown if there is content; a normal P1 round is empty → whole card hidden). */
  function paintNoteForPhase(isPrep){
    const box = $('#mockNote'), body = $('#mockNoteBody'), input = $('#mockNoteInput');
    if(!box || !body || !input) return;
    if(isPrep){
      input.hidden = false; body.hidden = true;
      input.value = (mockState && mockState.notebook) || '';
      box.hidden = false;
      bindNoteEditor();
    } else {
      input.hidden = true; body.hidden = false;
      renderMockNote();   // Hide the whole card when there is no content (including P1)
    }
  }
  /* ⚠️ Don't use __mockGrowBound as a one-time guard: P1 is the first phase reached (isPrep=false),
     if the first binding is locked in, isPrep can't get through when P2 prep arrives → saving while typing breaks again.
     Instead unbind the old listener and bind a new one for every question (askQuestion is called each question; the node is the same textarea). */
  function bindManualAutoGrow(){
    const ta = $('#mockManual');
    if(!ta) return;
    if(ta.__mockGrowFn) ta.removeEventListener('input', ta.__mockGrowFn);
    const fn = () => { autoGrowManual(); };
    ta.__mockGrowFn = fn;
    ta.addEventListener('input', fn);
  }

  /* ---------- single-question interaction (manual text box, no recording)---------- */
  function askQuestion(opts){
    return new Promise(resolve => {
      if(window.__mockTick){ clearInterval(window.__mockTick); window.__mockTick = null; }
      setPhase(opts.phaseLabel || '');
      // Examiner-window status text: P2 prep = examiner is waiting for you to draft; all others = examiner is asking the question
      setExaminerState(opts.isPrep ? '准备时间 · 考官在等你' : '考官提问中');
      const qEl = $('#mockQ');
      if(qEl){
        if(opts.allowTts){
          // Question text + play button side by side (speaker for P1/P3; none for P2).
          // 🔴 MOCK-AUTOSPEAK-OFF-1: allowTts only means "show a speaker button for this question", **not** auto-read-aloud anymore.
          qEl.innerHTML = '<div class="mock-q-row">'
            + '<div class="mock-q-text">' + (opts.qHtml || '') + '</div>'
            + ttsBtnHtml()
            + '</div>';
        } else {
          qEl.innerHTML = opts.qHtml || '';
        }
      }
      /* 🟢 AUTO-READ-RESTORE-1 (11-03, she personally reversed course on 11-02: "auto-read everywhere"): restore auto-read.
         What she actually disliked on 10-31 were two things, neither of which this change brings back:
         ① "stops halfway" — the previous utterance was cut by cancel; ② "keeps reading" — a new question immediately starts speaking again.
         Rule: on entering each question, **read that question's stem only once** (P1 sub-question / P3 follow-up), then stop — no chain-reading, no loop;
         the speaker button remains a replay. speakQuestion.speak cancelling first is old behavior (necessary to cut the previous line when switching questions),
         but there's no longer a "cancel then immediately auto-start the next line" chain effect — one trigger point per question. */
      if(opts.allowTts && qEl){
        const ttsBtn = qEl.querySelector('.sp-tts');
        const ttsText = opts.ttsText || (qEl.querySelector('.mock-q-text') ? qEl.querySelector('.mock-q-text').textContent.trim() : '');
        if(ttsText && ttsBtn){
          ttsBtn.addEventListener('click', e => { e.stopPropagation(); speakQuestion.speak(ttsText, ttsBtn); });
          /* AUTO-READ-RESTORE-1: auto-read once on entering a question (this is the only trigger point; not attached to the button, no recursion).
             P2's two phases (prep/talk) have no allowTts → still not read, keeping the original question-screen shape. */
          speakQuestion.speak(ttsText, ttsBtn);
        }
      }
      const liveEl = $('#mockLive'); if(liveEl) liveEl.textContent = '';
      const manual = $('#mockManual');
      if(manual){
        /* 10/8 Preparation phase writes notes only, no answers → the whole answer box is hidden (hidden only during prep; shown as usual in other phases) */
        const manualWrap = manual.closest('.mock-manual');
        if(manualWrap) manualWrap.hidden = !!opts.isPrep;
        manual.value = '';
        /* 10/3 23:05: the textarea grows in real time with its content (she reported "the box doesn't change with the text; you have to scroll to see it all") */
        manual.style.height = 'auto';
        manual.style.overflowY = 'hidden';
        bindManualAutoGrow();
        /* 10/8 She requested "pressing Enter = next-question shortcut": Enter directly triggers the submit button, Shift+Enter inserts a newline.
           ⚠️ isComposing guard: in a Chinese IME, pressing Enter is "confirming a candidate word" and must never count as submit (same for keyCode 229).
           Unbind and rebind each question (the textarea is the same node, submitBtn.onclick is reset per question; just forward the click). */
        if(manual.__mockEnterFn) manual.removeEventListener('keydown', manual.__mockEnterFn);
        manual.__mockEnterFn = (e) => {
          if(e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229){
            e.preventDefault();
            const sb = $('#mockSubmit');
            if(sb) sb.click();
          }
        };
        manual.addEventListener('keydown', manual.__mockEnterFn);
      }
      /* 10/8 Notes mechanism reworked: prep = editable sticky note; afterwards = frozen read-only, unrelated to the answer (see the comment above bindNoteEditor for details). */
      paintNoteForPhase(!!opts.isPrep);
      const hint = $('#mockHint'); if(hint) hint.textContent = '';
      const submitBtn = $('#mockSubmit');
      const timerWrap = $('#mockTimerWrap');
      const timerEl = $('#mockTimer');
      let resolved = false;

      // Timing (P2 preparation / statement). On resume, continue from opts.remaining instead of restarting from timeLimit.
      // 10/1 batch 3 fix: runExam puts the remaining seconds in opts.resume.remaining, but the original code only read opts.remaining
      // → when resuming an interrupted exam, that question's timer always restarted from scratch (seconds restoration never worked). Both places are now handled.
      if(opts.timeLimit && timerWrap && timerEl){
        timerWrap.hidden = false;
        const resumeLeft = (opts.resume && opts.resume.remaining != null) ? opts.resume.remaining : opts.remaining;
        let left = (resumeLeft != null) ? resumeLeft : opts.timeLimit;
        timerEl.textContent = fmtClock(left);
        timerWrap.classList.toggle('low', left <= 10);   // 10/1 batch 3: within the last 10s the small badge turns warning red
        window.__mockTick = setInterval(() => {
          left--;
          if(left <= 0){
            clearInterval(window.__mockTick); window.__mockTick = null;
            timerEl.textContent = '00:00';
            timerWrap.classList.add('low');
            if(hint) hint.textContent = opts.isPrep ? '准备时间到，可以开始陈述了。' : '时间到，请提交你刚才的回答。';
            if(opts.resume) saveResumeSnapshot(opts.resume.phase, opts.resume.index, 0);
          } else {
            timerEl.textContent = fmtClock(left);
            timerWrap.classList.toggle('low', left <= 10);
            if(opts.resume) saveResumeSnapshot(opts.resume.phase, opts.resume.index, left);
          }
        }, 1000);
      } else if(timerWrap){
        timerWrap.hidden = true;
        timerWrap.classList.remove('low');
      }

      // Submit (takes the textarea content directly, no recording)
      if(submitBtn){
        submitBtn.textContent = opts.submitLabel || '提交 / 下一题';
        submitBtn.onclick = () => {
          if(resolved) return;
          resolved = true;
          if(window.__mockTick){ clearInterval(window.__mockTick); window.__mockTick = null; }
          const transcript = manual ? manual.value.trim() : '';
          /* 10/8: during the preparation phase, notes are saved to mockState.notebook in real time from #mockNoteInput; no freezing needed on submit
             (the old "freeze the draft into notebook" retired together with the mirror mechanism). */
          resolve({ transcript: transcript });
        };
      }
    });
  }

  /* ---------- Whole-exam timer (a real test runs about 12~15 minutes; fixed 15:00 countdown, only for pacing — does not force submission) ---------- */
  const TOTAL_LIMIT = 15 * 60;
  function startTotalTimer(){
    stopTotalTimer();
    if(mockState.totalRemaining == null) mockState.totalRemaining = TOTAL_LIMIT;
    const wrap = $('#mockTotalTimerWrap');
    const el = $('#mockTotalTimer');
    if(wrap) wrap.hidden = false;
    const paint = () => {
      if(!el) return;
      const left = Math.max(0, mockState.totalRemaining);
      el.textContent = fmtClock(left);
      el.style.color = left <= 60 ? '#d9534f' : '';
    };
    paint();
    window.__mockTotalTick = setInterval(() => {
      mockState.totalRemaining = Math.max(0, (mockState.totalRemaining || 0) - 1);
      paint();
      if(mockState.totalRemaining <= 0){
        stopTotalTimer();
        if(typeof toast === 'function') toast('⏰ 整场时间到（15 分钟），请尽快完成当前回答并提交。');
        const hint = $('#mockHint');
        if(hint && !hint.textContent) hint.textContent = '⏰ 整场时间到，请提交当前回答。';
      }
    }, 1000);
  }
  function stopTotalTimer(){
    if(window.__mockTotalTick){ clearInterval(window.__mockTotalTick); window.__mockTotalTick = null; }
  }

  /* ---------- Question bank sampling (real P1: several topic cards × a few sub-questions each ≈ a dozen-plus sub-questions) ---------- */
  // Frequency weight: ultra-high > high > medium > low (ultra-high = the former must-test questions, highest weight)
  const FREQ_WEIGHT = { ultra:5, high:3, medium:2, low:1 };

  /* Count how many times each question has been taken in mock exams (basis for priority selection).
     Accumulate from DATA.mockRecords (full speaking-test records):
       P1 sub-question → keyed by the sub-question text q
       P2 topic → keyed by promptEn
     Returns Map<string, number>. P3 is generated live by AI and not included. */
  function buildTakenCounts(){
    const m = new Map();
    const inc = k => { if(k == null) return; m.set(k, (m.get(k) || 0) + 1); };
    (DATA.mockRecords || []).forEach(rec => {
      if(!rec || !isSpeakingRecLite(rec)) return;
      (Array.isArray(rec.p1) ? rec.p1 : []).forEach(a => { if(!a.opening) inc(a.q); });   // Legacy dirty data: p1 may not be an array
      if(rec.p2 && rec.p2.promptEn) inc(rec.p2.promptEn);
    });
    return m;
  }
  // Lightweight check: whether this is a full speaking-test record (avoid miscounting old five-dimension full-test records)
  function isSpeakingRecLite(r){
    return r && (r.kind === 'speaking' || (Array.isArray(r.parts) && r.p1));
  }

  /* Topic-selection sort score: never taken (0 times) → fewer times taken → same count prefers higher frequency.
     Returns ascending (smaller = higher priority). For equal counts, a larger frequency weight wins (weight is negated to sort it earlier). */
  function takenPriority(count, freq){
    const c = count || 0;
    const w = FREQ_WEIGHT[freq] || 1;
    return c * 100 - w; // Count dominates; for equal counts, a larger w (high frequency) makes the item smaller and earlier
  }

  /* Select the P1 topic-card set.
     ⛔ 10/3 23:05 she approved a rewrite (she tested it herself: "at least eight or nine must-test questions from a single word card were answered — that's wrong"):
       Real computer-based test structure = ① name warm-up 1 question → ② [must-test questions (ultra-high frequency): pick 3 questions from exactly [one] word card]
       → ③ the remaining 8 questions all come from **non-must-test** word cards.
       ⚠️ The old logic was "take the top 4 topic cards × 3 sub-questions each = 12", and the ultra-high weight of 5 let **multiple ultra-high cards
       crowd into the top 4** (3 more sub-questions from each) → seven or eight must-test questions in a row — exactly the problem she saw.
     — So changed to: take only [one] ultra card (fewest times taken first, then high frequency), and fill the remaining slots only from non-ultra cards. */
  function buildP1Set(pool){
    const taken = buildTakenCounts();
    const picked = new Set();
    const qa = [];
    const PER_TOPIC = 3;   // Draw 3 sub-questions per topic card (her definition: must-test = 3 questions from one word card)
    const ULTRA_TOPIC = 1; // ⛔ Take exactly 1 must-test word card (previously achieved implicitly via weights; now made explicit)
    // Total question count = opening name 1 + must-test 3 + remaining 8 = 12 (she approved "1+3+8" at 23:05)
    // ⚠️ Divisibility constraint: must-test 3 = ULTRA_TOPIC(1) × PER_TOPIC(3), while the remaining 8 is **not divisible by 3**.
    //    The last topic card uses tail=2 so the total is exactly 8 (3+3+2), avoiding 13 questions (which would exceed the count she approved).
    const TOPIC_N = 3;
    // A topic card's "freshness" = the fewest times-taken among its sub-questions (since we prioritize drawing its freshest sub-questions)
    const topicLeastTaken = (t) => {
      const qs = t.questions || [];
      if(!qs.length) return 0;
      let min = Infinity;
      qs.forEach(q => { const c = taken.get(q) || 0; if(c < min) min = c; });
      return min === Infinity ? 0 : min;
    };
    const takeTopic = (t, n) => {
      if(!t || picked.has(t.id)) return;
      picked.add(t.id);
      const qsAll = t.questions || [];
      const takeN = Math.min(n, qsAll.length);
      // Sort sub-questions by "times taken ascending + higher frequency first for ties", take the first takeN (never-taken first), then sort by index ascending to preserve the question bank's original order
      const ranked = qsAll.map((q, i) => ({ i, q, score: takenPriority(taken.get(q), t.frequency) }))
        .sort((a, b) => (a.score - b.score) || (a.i - b.i))
        .slice(0, takeN)
        .sort((a, b) => a.i - b.i);
      for(const r of ranked) qa.push({ topic: t.titleEn || t.titleZh || '', q: r.q, core: t.frequency === 'ultra' });
    };
    const byFresh = (a, b) => (a.score - b.score) || (Math.random() - 0.5);
    // Segment ①: must-test questions (ultra) — take **only 1** word card, draw 3 sub-questions
    const ultraRanked = pool.filter(t => t.frequency === 'ultra')
      .map(t => ({ t, score: topicLeastTaken(t) })).sort(byFresh).slice(0, ULTRA_TOPIC);
    ultraRanked.forEach(x => takeTopic(x.t, PER_TOPIC));
    // Segment ②: remaining slots are **selected only from non-ultra cards** (`filter` excludes ultra → no more must-test questions can appear afterwards)
    // 3+3+2 = 8 (the last topic card contributes only 2, giving exactly the 8 questions she wanted)
    const restRanked = pool.filter(t => t.frequency !== 'ultra' && !picked.has(t.id))
      .map(t => ({ t, score: takenPriority(topicLeastTaken(t), t.frequency) }))
      .sort(byFresh).slice(0, TOPIC_N);
    restRanked.forEach((x, i) => takeTopic(x.t, i === restRanked.length - 1 ? 2 : PER_TOPIC));
    return qa;
  }

  // Select P2 topics: never taken > fewer times taken > higher frequency first for ties
  function pickP2Topic(pool){
    const taken = buildTakenCounts();
    const ranked = pool.map(t => ({ t, score: takenPriority(taken.get(t.promptEn), t.frequency) }))
      .sort((a, b) => (a.score - b.score) || (Math.random() - 0.5));
    return ranked.length ? ranked[0].t : null;
  }

  /* ---------- Main flow (supports resuming an interrupted exam) ----------
     runExam(snap): snap being null means a fresh start; otherwise it is a snapshot restored from localStorage,
     continue from the phase/index recorded in the snapshot, reusing already-given answers instead of restarting. */
  async function runExam(snap){
    const rp = snap ? snap.phase : 'P1';
    const doP1 = !snap || rp === 'P1';
    const doP2prep = !snap || rp === 'P1' || rp === 'P2-prep';
    const doP2talk = !snap || rp === 'P1' || rp === 'P2-prep' || rp === 'P2-talk';
    const doP3 = true; // Any unfinished snapshot must still go through P3

    const topic = mockState.p2Topic;
    const promptHtml = '<div class="mock-p2-prompt">' + escapeHtml(topic.promptEn || '')
      + (topic.promptZh ? '<div class="mock-p2-zh">' + escapeHtml(topic.promptZh) + '</div>' : '') + '</div>'
      + (topic.youShouldSay && topic.youShouldSay.length ? '<div class="mock-p2-say">你应该说到：<ul>' + topic.youShouldSay.map(s => '<li>' + escapeHtml(s) + '</li>').join('') + '</ul></div>' : '')
      + '<p class="mock-prephint">你有 1 分钟准备，在下方「你的笔记」里写几个关键词提醒自己要讲什么（不录音、不算分）。时间到或点「结束准备」开始陈述。</p>';
    const talkHtml = '<div class="mock-p2-prompt">' + escapeHtml(topic.promptEn || '')
      + (topic.promptZh ? '<div class="mock-p2-zh">' + escapeHtml(topic.promptZh) + '</div>' : '') + '</div>'
      + '<p class="mock-prephint">现在陈述 2 分钟（在下方输入框打字 / 粘贴你的英文回答）。时间到或点「完成 P2」提交。</p>';

    try{
      // ---- P1 ----
      setP2Mode(false);   // 10/1 batch 3: center the large P1/P3 window (first turn off any leftover P2 two-column mode)
      if(doP1){
        const startIdx = (snap && rp === 'P1') ? snap.index : 0;
        let firstRemain = (snap && rp === 'P1' && snap.remaining != null) ? snap.remaining : undefined;
        for(let i = startIdx; i < mockState.p1Set.length; i++){
          setMockSubCount(i+1, mockState.p1Set.length);
          const item = mockState.p1Set[i];
          const qHtml = (item.topic ? '<span class="mock-q-topic">' + escapeHtml(item.topic) + '</span> · ' : '') + escapeHtml(item.q);
          const res = await askQuestion({ phaseLabel:'Part 1（'+(i+1)+' / '+mockState.p1Set.length+'）', qHtml, ttsText:item.q, allowTts:true, allowRecord:true, submitLabel:(i===mockState.p1Set.length-1?'完成 P1，进入 P2':'下一题'), resume:{ phase:'P1', index:i, remaining:firstRemain } });
          firstRemain = undefined;
          mockState.answers.push({ part:'P1', q:item.q, transcript:res.transcript, opening: !!item.opening });
          saveResumeSnapshot('P1', i+1);
        }
      }
      // ---- P2 preparation ----
      if(doP2prep){
        setP2Mode(true);    // 10/1 batch 3: switch P2 to two columns (question on the left + examiner mini-window on the right, matching the real computer-based test layout)
        const prepRemain = (snap && rp === 'P2-prep' && snap.remaining != null) ? snap.remaining : undefined;
        await askQuestion({ phaseLabel:'Part 2 · 准备（1 min）', qHtml:promptHtml, allowRecord:false, isPrep:true, timeLimit:60, submitLabel:'结束准备，开始陈述', resume:{ phase:'P2-prep', index:0, remaining:prepRemain } });
        saveResumeSnapshot('P2-talk', 0);
      }
      // ---- P2 statement ----
      if(doP2talk){
        const talkRemain = (snap && rp === 'P2-talk' && snap.remaining != null) ? snap.remaining : undefined;
        const talk = await askQuestion({ phaseLabel:'Part 2 · 陈述（2 min）', qHtml:talkHtml, allowRecord:true, timeLimit:120, submitLabel:'完成 P2，进入 P3', resume:{ phase:'P2-talk', index:0, remaining:talkRemain } });
        mockState.answers.push({ part:'P2', q: topic.promptEn || '', transcript: talk.transcript });
        saveResumeSnapshot('P3', 0);
      }
      // ---- P3 ----
      /* 10/3 23:05 she reported "P3 isn't asking questions based on my answers; it seems to generate questions from the P2 topic on its own".
         🚨 Root cause: the original implementation **pre-generated all 3 questions at once** (prevA='' in common.js genSpeakingP3Three;
         when generating follow-ups the AI only had the previous question and none of the candidate's answers → it could only generalize from the P2 prompt).
         ✅ Fix: switch to **on-demand generation question by question** — after you answer the previous question, feed [your answer] in before asking the next one.
            This is what a real examiner does (she added on 10/3: "last time the examiner asked me why I wanted to be a psychologist,
            and also what jobs Chinese people generally want" — all grown from my answers).
            Resume fallback: if the snapshot already has p3qs, reuse them (no repeated AI calls, no double billing). */
      let p3qs = (snap && snap.p3qs && snap.p3qs.length) ? snap.p3qs : (mockState.p3qs || []);
      if(doP3){
        setP2Mode(false);   // 10/1 batch 3: P3 returns to the centered large window (including the "restore directly from a P3 snapshot" case)
        /* 10/8 she approved: expand P3 from 3 questions to 5 ("P3 has a few too few questions").
           Per-question generation / snapshots / report rendering are all driven by P3_N — change this one number; AI cost = 2 extra follow-up calls per exam (Paid is enabled). */
        const P3_N = 5;
        const startIdx = (snap && rp === 'P3') ? snap.index : 0;
        const p2ans = mockState.answers.find(x => x.part === 'P2');
        const p2Text = p2ans ? (p2ans.transcript || '') : '';
        // Use any pre-generated questions as-is (resume/fallback); if the array is empty, generate each question on the spot
        const pre = p3qs.length ? p3qs : [];
        const newlyGenerated = [];
        let firstRemain = (snap && rp === 'P3' && snap.remaining != null) ? snap.remaining : undefined;
        for(let i = startIdx; i < P3_N; i++){
          setMockSubCount(i+1, P3_N);
          let q = pre[i];
          if(!q){
            setPhase('Part 3');
            const box = $('#mockQ');
            if(box) box.innerHTML = '正在生成 P3 追问…';
            try{
              // Per question: pass in **the previous question + your answer** (previously only the previous question was passed and the answer was empty)
              const prevQ = i > 0 ? newlyGenerated[i-1] : null;
              const prevA = i > 0 ? ((mockState.answers.filter(x => x.part === 'P3').slice(-1)[0] || {}).transcript || '') : null;
              q = await window.MockGenP3.genNext(topic, p2Text, i, prevQ, prevA, 'mock_q');
              newlyGenerated.push(q);
            }catch(e){
              toast('P3 AI 生成失败：' + e.message + '（已用预设题库）');
              q = (typeof window.MockGenP3.presetNext === 'function')
                ? window.MockGenP3.presetNext(topic, p2Text, i, pre[i-1], '')
                : 'Can you tell me more about that?';
              newlyGenerated.push(q);
            }
            mockState.p3qs = newlyGenerated.slice();
            saveResumeSnapshot('P3', i);   // Save generated questions to the snapshot so refresh/resume doesn't call AI again
          } else {
            newlyGenerated.push(q);
          }
          const qHtml = escapeHtml(q);
          const res = await askQuestion({ phaseLabel:'Part 3（'+(i+1)+' / '+P3_N+'）', qHtml, ttsText:q, allowTts:true, allowRecord:true, submitLabel:(i===P3_N-1?'完成 P3，出报告':'下一题'), resume: firstRemain != null ? { phase:'P3', index:i, remaining:firstRemain } : undefined });
          firstRemain = undefined;
          mockState.answers.push({ part:'P3', q: q, transcript: res.transcript });
          saveResumeSnapshot('P3', i+1);
        }
      }
      await finishExam();
    }catch(e){
      toast('模考中断：' + e.message);
      stopTotalTimer();
      clearResumeSnapshot();
      removeExitButton();
      mockState = null;               // 10/2 fix: release the terminal interrupted state so a new exam can start (snapshot already cleared; re-entry starts fresh)
      if(window.AiTask) window.AiTask.end();
      setMockImmerse(false);        // 9/26: interruption must also restore the normal layout
      setP2Mode(false);             // 10/1 batch 3: interruption also clears two-column mode
      $('#mockStage').hidden = true; $('#mockReport').hidden = true;
      exitToBank();
    }
  }

  /* ---------- AI: generate P3 follow-ups (based on the P2 answer, 3 abstract questions; internally uses the per-question follow-up logic) ----------
     Reuses window.MockGenP3 from common.js (the speaking-practice detail page's P3 shares the same one). */
  /* ---------- Preset P3 follow-ups (fallback when DeepSeek generation fails, ensuring P3 is never skipped) ---------- */
  /* ---------- Read-aloud pronunciation check (inserted after each Part when an iFlytek Key is configured) ---------- */
  /* Reference sentence bank: English sentences for the candidate to read aloud in the mock exam (general IELTS speaking sentences, enough for pronunciation practice). One sentence drawn at random per Part. */

  /* ---------- AI: scoring (P1/P2/P3 each scored on the official four speaking dimensions; pronunciation takes the fixed score from settings) ----------
     Official speaking four dimensions = FC (Fluency & Coherence) + LR (Lexical Resource) + GRA (Grammatical Range & Accuracy) + pronunciation (fixed score);
     AI scores only FC/LR/GRA, and for each question outputs "real error → correction → reason" details (fixes).
     Red line (same as AI diagnosis): speaking is not an essay — assume punctuation/capitalization are all correct, never correct them; list only genuine grammar/vocabulary errors;
     one per line, no "also acceptable / more natural" hedging. */
  async function scorePart(part, answers){
    // The opening question does not participate in scoring: in the real test it's an ID-confirmation warm-up and is not scored
    /* 10/4 00:40 P0 fix (she reported in a 22:27 live test: "P1 was entirely skipped yet I got 5.5"):
       🚨 Old bug = the block assembled from `A: (empty)` was **non-empty** (it still had the Q: prompt),
          so `if(!block.trim()) return null` didn't catch it → it was still sent to AI → the AI saw a screen of "(empty)"
          and gave a default mid-band 5.5 → the total (5.5+P2+P3)/3 was flattened.
       ✅ Fix (she approved at 00:38):
          ① First filter valid questions by [actual answers] (a Part that is entirely empty is judged "unanswered")
          ② **Whole Part empty → FC directly 4 (IELTS effective minimum) + listed separately, excluded from the average** (her choice)
          ③ **Partially unanswered → send only answered questions to AI, then lower FC in proportion to the answer rate** (her choice)
          ④ The prompt explicitly states "do not invent errors for unanswered questions", preventing fabricated per-question comments in fixes */
    const allQ = answers.filter(a => a.part === part && !a.opening);
    const answered = allQ.filter(a => (a.transcript || '').trim());
    const skipped = allQ.length - answered.length;
    if(!allQ.length) return null;                       // This Part has no questions at all (abnormal data)
    // ② Entire Part unanswered: FC = 4 (IELTS effective minimum), LR/GRA also 4, marked unanswered and listed separately
    if(!answered.length){
      return { fc: 4, lr: 4, gra: 4, fixes: [], unanswered: true,
               answeredCount: 0, questionCount: allQ.length,
               summary: 'Part ' + part + ' 全部 ' + allQ.length + ' 题未作答，按有效最低档计分' };
    }
    // ①③ Send only genuinely answered questions to AI (unanswered ones don't enter the block)
    const block = answered.map(a => 'Q: ' + a.q + '\nA: ' + a.transcript.trim()).join('\n\n');
    if(!block.trim()) return null;
    const sys = 'You are an IELTS speaking examiner. Below are the candidate\'s TYPED answers to IELTS Speaking ' + part + ' questions.\n'
      + 'Score this part ONLY on 3 of the official dimensions (pronunciation is handled separately by the user):\n'
      + '- FC (Fluency & Coherence, 流利度与连贯)\n'
      + '- LR (Lexical Resource, 词汇资源)\n'
      + '- GRA (Grammatical Range & Accuracy, 语法多样性与准确性)\n'
      + 'VALID SCORES (only these values are allowed, 0.5 steps): 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8.\n'
      + 'HALF-BAND RULE (official IELTS): a half band x.5 means the performance FULLY matches band x AND PARTIALLY matches band x+1. When the performance sits between two bands, you MUST give the half band — never round to a whole number.\n'
      + 'Band descriptors (condensed from the official public version):\n'
      + 'FC: 5=usually maintains flow but relies on repetition/self-correction/slow speech; simple speech fluent, complex communication causes fluency problems | 6=willing to speak at length though may lose coherence at times; uses connectives and discourse markers but not always appropriately | 7=speaks at length with some hesitation; develops topics coherently; uses a range of connectives with some flexibility\n'
      + 'LR: 5=manages familiar and unfamiliar topics but vocabulary flexibility is limited; paraphrase attempts with mixed success | 6=sufficient vocabulary for lengthy discussions; meaning is clear though word choice is sometimes inappropriate | 7=vocabulary used flexibly across topics; some less common items; occasional inappropriacies\n'
      + 'GRA: 5=basic sentence forms with reasonable accuracy; limited range of complex structures, which usually contain errors | 6=mix of short and complex sentences; errors occur in complex structures but meaning is clear | 7=range of structures; frequent error-free sentences; some errors remain\n'
      + 'CALIBRATION anchors: typed answers with clear meaning and a mix of simple/complex sentences but noticeable errors in complex structures → GRA 6; mostly simple sentences with frequent word-order/tense errors that never block understanding → GRA 5.5; varied structures with frequent error-free sentences but recurring tense slips → GRA 6.5.\n'
      + 'Then for EACH question, list the candidate\'s genuine grammar or vocabulary errors.\n'
      + 'RULES: this is speaking, not writing — punctuation and capitalization are always correct by default, NEVER mention them; only real errors, no "you could also say / more natural" filler; one error per entry, terse; if a question has no real error, "errors" must be an empty array. Include ALL questions in "fixes".\n'
      /* 10/4 00:40 (she approved at 00:38): unanswered questions are [no longer sent into the block]; here's one more belt-and-braces measure —
         Her screenshot once showed a report containing "About more than 10 years → More than 10 years", a **fabricated comment on a question she never answered**. */
      + 'CRITICAL: only the questions shown below were actually answered. The candidate SKIPPED the others entirely. NEVER invent feedback, corrections, praise, or imagined answers for any question that is not present in the input — if a question is not listed here, it was not answered and you must say nothing about it.\n'
      + 'Output ONLY JSON: {"fc":x,"lr":x,"gra":x,"summary":"一句话中文简评","fixes":[{"q":"question text","errors":[{"wrong":"...","correct":"...","note":"...short reason..."}]}]}. Do not output anything else.';
    const user = 'Part ' + part + ' (questions and the candidate\'s typed answers):\n\n' + block;
    const content = await callRelay('mock_score', [
      { role:'system', content:sys },
      { role:'user', content:user }
    ], 0.4);
    const j = aiJson(content);
    const num = k => { const n = Number(j[k]); return isNaN(n) ? null : n; };
    const p = { fc: num('fc'), lr: num('lr'), gra: num('gra') };
    if([p.fc, p.lr, p.gra].some(v => v == null)) throw new Error('AI 评分返回格式异常（Part ' + part + '）');
    p.fixes = Array.isArray(j.fixes) ? j.fixes.filter(f => f && f.q) : [];
    p.summary = j.summary || '';
    /* ③ Partially unanswered → lower FC in proportion to the answer rate (she approved "deduct FC proportionally" at 00:38)
       In the real test, skipping questions = no fluency demonstrated = FC must drop; not deducting is giving points away.
       Only FC is adjusted (LR/GRA depend on the words and structures actually used; answered questions are unaffected). */
    p.answeredCount = answered.length;
    p.questionCount = allQ.length;
    p.unanswered = false;
    if(skipped > 0){
      const ratio = answered.length / allQ.length;
      const before = p.fc;
      p.fc = Math.max(4, Math.round(before * ratio * 2) / 2);
      p.fcPenalty = Math.round((before - p.fc) * 2) / 2;
      p.summary = (p.summary ? p.summary + ' ' : '')
        + '（' + allQ.length + ' 题里有 ' + skipped + ' 题未作答，流利度按作答比例 ' + Math.round(ratio * 100) + '% 下调 '
        + before + ' → ' + p.fc + '）';
    }
    return p;
  }

  async function scoreExam(answers){
    const parts = { p1: null, p2: null, p3: null };
    let summary = '';
    const order = [['p1','P1'],['p2','P2'],['p3','P3']];
    for(const [key, label] of order){
      try{
        parts[key] = await scorePart(label, answers);
        if(parts[key] && parts[key].summary) summary += (summary ? '\n' : '') + label + '：' + parts[key].summary;
      }catch(e){
        if(typeof toast === 'function') toast('Part ' + label + ' 评分失败：' + e.message);
      }
    }
    if(!Object.values(parts).some(Boolean)) throw new Error('AI 评分全部失败');
    // overall is composed centrally by finishExam (pronunciation takes the fixed score)
    return { parts: parts, summary: summary };
  }

  /* ---------- Wrap-up: report + persist to storage ---------- */
  async function finishExam(){
    setPhase('评分中…');
    /* 10/8 she reported "after finishing P3 it freezes for many seconds with no animation, like it's stuck": AI scoring calls P1/P2/P3 serially part by part,
       which takes ten-plus seconds on a phone. During that time, swap the question area for a dedicated "generating report" view (jelly droplets + explanatory copy),
       and restore .mockMain after scoring finishes but before rendering the report (needed to start the next exam too). */
    const scoringEl = $('#mockScoring'), mockMainEl = $('#mockMain');
    if(scoringEl && mockMainEl){ mockMainEl.hidden = true; scoringEl.hidden = false; hubResetPageScroll(); }
    const restoreStage = () => { if(scoringEl && mockMainEl){ scoringEl.hidden = true; mockMainEl.hidden = false; } };
    const source = mockState.pronSource; // 'fixed' | 'none'
    // Pronunciation score: only the fixed score from settings (pronunciation assessment removed; no more iFlytek/AI estimation)
    let pronunciation = null;
    if(source === 'fixed') pronunciation = Number(DATA.settings.pronunciationScore);
    let report = null;
    try{
      report = await scoreExam(mockState.answers);
    }catch(e){
      toast('AI 评分失败：' + e.message + '（回答已保存，可稍后在「回顾」查看）');
    }
    // Fallback: pronunciation still empty → use the fixed score from settings if present
    if(pronunciation == null && DATA.settings.pronunciationScore != null) pronunciation = Number(DATA.settings.pronunciationScore);

    if(report){
      // Per-part four-dimension overall = (FC + LR + GRA + pronunciation)/4; if no fixed pronunciation score is set, average only FC/LR/GRA
      ['p1','p2','p3'].forEach(k => {
        const p = report.parts[k];
        if(!p) return;
        const vals = [p.fc, p.lr, p.gra].filter(v => v != null);
        if(pronunciation != null && vals.length === 3){
          p.overall = Math.round(((pronunciation + vals[0] + vals[1] + vals[2]) / 4) * 2) / 2;
        } else if(vals.length){
          p.overall = Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 2) / 2;
        }
      });
      /* 10/4 00:40 (she approved "give the minimum score of 4 and list separately" at 00:38):
         A fully unanswered Part **does not participate in the overall average** — otherwise a 4-score, zero-answer part
         would drag the total down, when it shouldn't represent her true level in the first place.
         But it must be listed separately in the report + with the answer rate spelled out, so numbers like "5.5" stop being misleading. */
      const allP = ['p1','p2','p3'].map(k => report.parts[k]).filter(Boolean);
      const scored = allP.filter(p => !p.unanswered);
      const notAnswered = allP.filter(p => p.unanswered);
      const qTotal = allP.reduce((s, p) => s + (p.questionCount || 0), 0);
      const qAnswered = allP.reduce((s, p) => s + (p.answeredCount || 0), 0);
      report.answeredParts = scored.length;
      report.unansweredParts = notAnswered.map(p => p.part || null);
      report.questionCount = qTotal;
      report.answeredCount = qAnswered;
      report.answerRate = qTotal ? Math.round(qAnswered / qTotal * 100) : 0;
      report.overall = scored.length
        ? Math.round((scored.map(p => p.overall).reduce((a, b) => a + b, 0) / scored.length) * 2) / 2
        : null;
      // Answer rate too low → report credibility warning (the lack of this is exactly why her screenshot felt like "P1 entirely skipped yet still 5.5")
      report.lowConfidence = qTotal > 0 && qAnswered / qTotal < 0.6;
      report.pronMode = source;
      report.pronDetail = null;
      report.pronunciationScore = pronunciation; // Supplies the "pronunciation" dimension for the report's four-dimension rendering
      // Attach the full transcript for the report to render "question / my answer / what's wrong / corrected version"
      report.p1 = mockState.answers.filter(a => a.part === 'P1').map(a => ({ q:a.q, transcript:a.transcript, opening: !!a.opening }));
      const p2a = mockState.answers.find(x => x.part === 'P2');
      report.p2 = p2a ? { promptEn: mockState.p2Topic.promptEn, transcript:p2a.transcript } : null;
      report.p3 = mockState.answers.filter(a => a.part === 'P3').map(a => ({ q:a.q, transcript:a.transcript }));
    }

    const rec = {
      id: uid(),
      ts: Date.now(),
      kind: 'speaking',
      date: todayKey(),
      overall: report ? report.overall : null,
      pronunciationScore: pronunciation,
      pronMode: source,
      pronDetail: null,
      parts: report ? report.parts : null,
      p1: mockState.answers.filter(a => a.part === 'P1').map(a => ({ q:a.q, transcript:a.transcript, opening: !!a.opening })),
      p2: (() => { const a = mockState.answers.find(x => x.part === 'P2'); return a ? { promptEn: mockState.p2Topic.promptEn, transcript:a.transcript } : null; })(),
      p3: mockState.answers.filter(a => a.part === 'P3').map(a => ({ q:a.q, transcript:a.transcript })),
      summary: report ? report.summary : ''
    };
    DATA.mockRecords.push(rec);
    hubSave(); scheduleCloudUpload();

    restoreStage();                 // 10/8: hide the scoring view, restore the question area (both the report page and the next exam depend on a clean state)
    $('#mockStage').hidden = true;
    $('#mockReport').hidden = false;
    setMockImmerse(false);          // 9/26: report shown → restore the normal layout (the report page needs clickable tabs / sidebar)
    setP2Mode(false);               // 10/1 batch 3: clear two-column mode when the report appears
    stopTotalTimer();
    const body = $('#mockReportBody');
    if(body) body.innerHTML = report
      ? (window.MockReport && typeof window.MockReport.render === 'function'
          ? window.MockReport.render(report)
          : '<p class="muted">报告组件未加载完成，但本场回答与评分已存入「回顾」，重新进入口语页可查看。</p>')
      : '<p class="muted">本次评分未完成（AI 接口异常），但你的回答已存入「回顾」。</p>';
    // Mock exam complete: clear the progress snapshot and the "Exit" button so the next entry doesn't auto-resume
    clearResumeSnapshot();
    removeExitButton();
    if(window.AiTask) window.AiTask.end();
    mockState = null;   // 10/2 fix: release the terminal state (all report data has been taken out and rendered above), allowing "Mock exam" / "Try again" to start a new exam
  }

  /* ---------- Fresh-exam entry point (triggered by the "Start mock exam" button) ---------- */
  /* 10/8 defensive measure: every entry path first resets the scoring view (prevents an abnormal interruption from leaving #mockMain hidden) */
  function resetScoringView(){
    const se = $('#mockScoring'), mm = $('#mockMain');
    if(se) se.hidden = true;
    if(mm) mm.hidden = false;
  }

  /* Check the mock-exam quota before starting, so you don't finish P1/P2 only to be blocked by the quota at P3.
     If the check fails, don't block (the server still has a fallback); don't turn network jitter into "can't take the exam". */
  async function mockQuotaFull(){
    if(typeof authApiPost !== 'function') return null;
    try{
      const u = await authApiPost({ action:'ai_usage', token: (typeof authToken === 'function' ? authToken() : '') });
      const q = u && u.heavy && u.heavy.mock_exam;
      if(q && q.total > 0 && q.remaining <= 0) return q;
    }catch(_){}
    return null;
  }

  async function startExam(){
    if(mockEntering || mockState) return;   // 10/2 fix: guard against concurrent double-starts during the injection window / while an exam is in progress (rapid clicks on "Try again" on the report page use the same guard)
    mockEntering = true;
    let vipOk = null;
    try{ vipOk = await authVipCheck(); }catch(e){ vipOk = null; }
    if(vipOk !== true){
      mockEntering = false;
      toast(vipOk === null ? '会员状态暂时没查到，稍后再试' : '口语模考是会员专属，开会员后每周可以考 10 场');
      return;
    }
    const quotaFull = await mockQuotaFull();
    if(quotaFull){
      mockEntering = false;
      toast('口语模考这周跑满 ' + quotaFull.total + ' 场啦，先让 AI 喝口水，下周满血回来');
      return;
    }
    if(window.AiTask) window.AiTask.start('mock_exam');
    await ensureMockLib();   // Ensure the report library (MockReport) is ready before starting, so finishExam doesn't lack the library when rendering the report
    // Draw only from the pure official question bank: exclude framework templates (with a framework field / ids like sp_p[12]_*) and any leftover non-question items, so old-bank/framework content can never be drawn
    const p1 = DATA.speaking.filter(x => x.type === 'P1' && x.questions && x.questions.length && !x.framework && !/^sp_p[12]_\d+$/.test(x.id || ''));
    const p2 = DATA.speaking.filter(x => x.type === 'P2' && x.promptEn && !x.framework && !/^sp_p[12]_\d+$/.test(x.id || ''));
    if(!p1.length || !p2.length){ toast('口语题库为空，无法模考'); mockEntering = false; return; }

    // Pronunciation source: fixed score set → 'fixed' (pronunciation uses the fixed score); otherwise 'none' (pronunciation not included in the total, no more pronunciation assessment)
    const fixed = DATA.settings.pronunciationScore;
    const pronSource = (fixed != null) ? 'fixed' : 'none';
    // Clear any old snapshot before a fresh start, avoiding crossover with a previous unfinished mock exam
    clearResumeSnapshot();
    mockState = { p1Set: buildP1Set(p1), p2Topic: pickP2Topic(p2), answers: [], pronSource, p3qs: [], totalRemaining: TOTAL_LIMIT, examiner: pickExaminer(), notebook: '', aiTask: '' };
    mockEntering = false;   // 10/2 fix: state is already in place synchronously; later re-entry is blocked by mockState (everything from this line to await runExam is synchronous)
    // Fixed opening question of the real test: the first question of every mock exam is always a name confirmation (ID warm-up, not scored, but appears in the full record)
    mockState.p1Set.unshift({ topic: 'Opening', q: 'Can you tell me your full name?', opening: true });
    renderExaminer(mockState.examiner);   // 10/1 batch 3: random examiner shown on screen each exam
    startTotalTimer();

    $('#mockReport').hidden = true;
    $('#mockStage').hidden = false;
    showOnlyMockView();             // 9/26: start mock exam → only mock-exam content remains on the page
    resetScoringView();             // 10/8: reset the scoring view
    setMockImmerse(true);           // 9/26: start mock exam → only mock-exam content remains on the page
    injectExitButton();

    await runExam(null);
  }

  /* ---------- Cleanup when leaving the speaking page (10/17 fix for "navigating away mid-exam → site-wide layout broken / looks blank") ----------
     Symptom: during a mock exam, body has mock-immerse (hides #mainNav / #hubDock, body overflow:hidden,
     .container locked to 100dvh). The in-site "soft navigation" only replaces <main>'s innerHTML; **classes on body are not reset**
     (same family as the data-hub-group issue fixed on 10/6) → after jumping to the home page / question bank, the sidebar and top bar were gone and the page was still scroll-locked.
     Previously only "clicking speaking's own tab" cleared it (the tab branch in speaking.js); navigating to other pages left nobody to clear it.
     Approach: watch for <main>'s content being replaced (triggered by both soft navigation and back), and once #mockView is no longer in the document,
     drop the immersive state. ‼️ Only UI state is touched; mockState / snapshots are untouched — you must still be able to resume after leaving.
     ⚠️ Why no solution other than MutationObserver: this file is loaded on demand, and it must cover all departure paths "sidebar click / back /
     bottom dock"; observing main's content changes is the only reliable signal independent of entry point,
     and it avoids bumping the common.js version string across all 25 pages just to change common.js. */
  function bindPageLeaveGuard(){
    if(window.__mockLeaveGuard) return;
    const main = document.querySelector('main');
    if(!main || typeof MutationObserver === 'undefined') return;
    const check = function(){
      if(!document.getElementById('mockView')){
        try{ setMockImmerse(false); setP2Mode(false); }catch(e){}
      }
    };
    const mo = new MutationObserver(function(muts){
      for(let i = 0; i < muts.length; i++){
        if(muts[i].type === 'childList' && muts[i].removedNodes.length){ check(); return; }
      }
    });
    mo.observe(main, { childList: true });
    window.__mockLeaveGuard = mo;
  }

  /* ---------- Initialization ---------- */
  ready(async () => {
    // Bind event delegation first (synchronously, without depending on any await): "Try again" on the report page can be clicked at any time.
    bindMockViewDelegation();
    bindPageLeaveGuard();   // 10/17: leaving this page (soft navigation/back) automatically drops the immersive state, preventing the site-wide layout from staying locked
    /* 10/2 (she approved): clicking "Mock exam" goes straight to the full-screen exam — the MOCK branch in speaking.js calls this entry point.
       An unfinished snapshot = auto-resume; otherwise a fresh start. */
    window.__mockEnter = async function(){
      /* 10/2 fix: unified entry guard — rapid clicks during the ensureMockLib injection window and clicks while an exam is in progress are all ignored,
         preventing two concurrent runExams (the auto-resume in ready also goes through this function now; see below). */
      if(mockEntering || mockState) return;
      const snap = loadResumeSnapshot();
      if(snap){ await resumeFromSnapshot(); }
      else { await startExam(); }
    };
    await ensureMockLib();
    // Resume: if the previous mock exam was left unfinished, automatically restore the scene when returning to the speaking page (existing behavior retained)
    // 10/2 fix: always go through __mockEnter (with a race lock), avoiding "auto-resume" and "user manually clicking the mock exam tab" starting two exams concurrently
    if(loadResumeSnapshot()){ await window.__mockEnter(); }
  });
})();
