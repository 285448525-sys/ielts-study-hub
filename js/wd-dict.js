/* js/wd-dict.js — word dictation typing layer (WD-DICT-IMMERSIVE-1 · 11-17)
   Form modeled on the design/UI-SURVEY-1115/听写-沉浸式-1117.html ("immersive dictation") she approved:
   listen to pronunciation → type on the line → press Enter to submit; on error show the correct answer, keep typing to clear and retype.
   · Per-key sound defaults to mechanical keyboard (sfx/mechanical/*.wav, same asset set as the sentence typing station)
   · Judging/SRS/short-term repetition/stats/progress all go through practice.js's existing judge(); this file only handles input and feedback.
   · Zero top-level const/let export pollution: everything hangs off window.WD_DICT (PRECORE rule: no top-level const). */
(function(){
  'use strict';
  if (window.WD_DICT) return;                       // Idempotent across repeated eval on soft navigation

  /* Typing sound table: assets come from the same source as the sentence typing station's KEY_SOUNDS (tables.js:217) */
  var KEY_SOUNDS = {
    bubble:     { files: ['sfx/bubble/1.wav','sfx/bubble/2.wav','sfx/bubble/3.wav','sfx/bubble/4.wav',
                          'sfx/bubble/5.wav','sfx/bubble/6.wav','sfx/bubble/7.wav','sfx/bubble/8.wav','sfx/bubble/enter.mp3'],
                  normalKeyCount: 8, keyTypeMap: { enter: 8, space: 5, backspace: 6 } },
    mechanical: { files: ['sfx/mechanical/1.wav','sfx/mechanical/2.wav','sfx/mechanical/3.wav','sfx/mechanical/4.wav','sfx/mechanical/5.wav'],
                  normalKeyCount: 4, keyTypeMap: { enter: 4 } },
    default:    { files: ['sfx/keys/default.mp3'], normalKeyCount: 1, keyTypeMap: {} }
  };
  var KEY_VOL_DEF = { default: 100, mechanical: 60, bubble: 70 };

  var pool = {};                                    // Separate Audio pool for each sound category
  function keyAudio(type){
    if(!pool[type]) pool[type] = KEY_SOUNDS[type].files.map(function(f){
      var a = new Audio(f); a.preload = 'auto'; return a;
    });
    return pool[type];
  }
  var lastClick = 0;
  /* Only sound on these keys (same rules as keyIsTyping in the sentence station) */
  function keyIsTyping(k){
    return k.indexOf('Ctrl') < 0 && k.indexOf('Alt') < 0 &&
      (/^[a-z0-9]$/i.test(k) || ['Backspace',' ','\'','Enter','-'].indexOf(k) >= 0);
  }
  /* Per-key sound: 60ms throttle on repeated presses; Enter/Space/Backspace use the index specified by keyTypeMap */
  function keyClick(rawKey, type){
    if(!keyIsTyping(rawKey)) return;
    var t = KEY_SOUNDS[type] ? type : 'default';
    var now = performance.now();
    if(now - lastClick < 60) return;
    lastClick = now;
    var vol = KEY_VOL_DEF[t] / 100;
    try{
      var table = KEY_SOUNDS[t];
      var mapped = (rawKey === 'Enter') ? table.keyTypeMap.enter
        : (rawKey === ' ') ? table.keyTypeMap.space
        : (rawKey === 'Backspace') ? table.keyTypeMap.backspace : undefined;
      var idx = (mapped != null) ? mapped : Math.floor(now / 60) % table.normalKeyCount;
      var a = keyAudio(t)[idx] || keyAudio(t)[0];
      if(a){ a.volume = vol; a.currentTime = 0; a.play().catch(function(){}); }
    }catch(e){}
  }
  var fbPool = {};
  function fb(file){
    try{
      if(!fbPool[file]){ var a = new Audio(file); a.preload = 'auto'; fbPool[file] = a; }
      fbPool[file].volume = 0.9; fbPool[file].currentTime = 0;
      fbPool[file].play().catch(function(){});
    }catch(e){}
  }

  /* ---------- SLIM-2 (11-04): build the Audio pools when entering a question ----------
     Root cause (B1 live measurement + source tracing): keyAudio(type) builds its pool lazily (line 30) —
       the first key press only then calls new Audio(9 files), and only then does the browser start "cache fetch → decode → playable";
       what she saw was "no sound when typing", measured 544~4665ms for the first key.
     ⚠️ Fetching alone does nothing (the first version did that and B1 rejected it on the spot):
       bubble 9 + correct + error are already among the 47 install entries, so a cache hit is guaranteed;
       fetch does not fill the Audio pool — the bottleneck is element creation and decoding, not whether it is cached.
     Approach: build the pools ahead of time at mount — merely "calling early" the existing keyAudio / fbPool pool-building paths;
       keyAudio's function body, keyClick's throttle/index/volume mapping, and fb's playback logic are **unchanged by a single line**.
       Zero behavior change: when she presses a key she still gets the same pool, the same index, the same volume.
     Each sound set is warmed only once per session (if she switches sound sets in settings mid-session, the next mount warms the new one).
     try/catch throughout: a warm-up failure never affects the dictation flow. */
  var _warmed = {};
  function warmKeys(type){
    try{
      var t = KEY_SOUNDS[type] ? type : 'mechanical';
      if(_warmed[t]) return;
      _warmed[t] = 1;
      var all = keyAudio(t).slice();                 // ← Build pool: create the 9 Audio objects early (preload=auto starts fetching automatically)
      var fbs = ['sfx/correct.mp3','sfx/error.mp3'];  // Correct/wrong feedback sounds use the same pipeline; build their pools as well
      for(var j = 0; j < fbs.length; j++){
        if(!fbPool[fbs[j]]){ try{ var a = new Audio(fbs[j]); a.preload = 'auto'; fbPool[fbs[j]] = a; }catch(_){} }
        if(fbPool[fbs[j]]) all.push(fbPool[fbs[j]]);
      }
      /* A muted play forces decoding: preload='auto' only guarantees "has data"; actual decode waits for play.
         Measured: pool built without decoding, first key still 186ms; after decoding, first key 1~10ms (3 independent retests).
         Start playback at volume=0 — she hears nothing. Cleanup uniformly goes through the "only retract in warm-up state" guard:
           if(el.volume === 0 && !el.paused) el.pause();
         Never pause unconditionally (the race B2 caught): keyClick and her typing share the same Audio object,
           and she commonly starts typing within 500ms of entering a question — a blind pause would eat that keystroke's sound.
         currentTime is never touched here — it would truncate the keystroke she is playing; keyClick sets it itself before each play.
         If autoplay policy blocks it, play() rejects; swallowed silently, no effect on any later behavior.
         ⚠️ P3 debt (B2 11-04): using volume===0 as the "warm-up state" sentinel here borrows
           the coincidence that KEY_VOL_DEF has no 0. If a "muted" volume level is added later (some sound set configured to 0),
           the guard fails permanently (the element is always judged as warming up, paused every 500ms).
           A more robust approach is a dedicated flag (el.dataset.warm='1', deleted in keyClick). Not touching it tonight; scheduled for daytime. */
      for(var i = 0; i < all.length; i++){
        (function(el){
          try{
            el.volume = 0;
            var p = el.play();
            /* ⚠️ The then handler likewise must not pause unconditionally (same disease as the 500ms timer; B2 only caught the timer one):
               play()'s promise may resolve after she has pressed a key, and that pause would equally eat her keystroke.
               Unified criterion: volume still 0 = still warming up → retract; already set to 0.7/0.6 by keyClick → don't touch. */
            if(p && p.then){
              p.then(function(){
                try{ if(el.volume === 0 && !el.paused) el.pause(); }catch(_){}
              }).catch(function(){
                try{ if(el.volume === 0 && !el.paused) el.pause(); }catch(_){}
              });
            }
            /* 11-04 B2 P2: large wav files may take seconds to decode on slow devices; when the promise doesn't resolve for a long time
               the element stays in playing state — volume=0 so she can't hear it, but 11 elements are occupying audio channels at once.
               ⚠️ Never pause unconditionally (the race B2 caught): keyClick uses the same Audio object,
               and she commonly starts typing within 500ms of entering a question; a blind pause would eat that keystroke's sound.
               Criterion: volume still 0 = still warming up → retract; keyClick sets 0.7/0.6 as soon as it plays, so the check lapses immediately.
               currentTime is not written here either — it would truncate the keystroke she is playing; let keyClick set it before each play. */
            setTimeout(function(){
              try{ if(el.volume === 0 && !el.paused) el.pause(); }catch(_){}
            }, 500);
            /* 11-04 lead-approved P2 fallback: decoding on slow devices can drag on for seconds; when the promise is slow to resolve
               the element keeps occupying an audio channel (volume=0 so she can't hear it, but 11 elements play at once).
               Retract again after 3 seconds — still judging "warming up" by volume===0; once she presses a key volume becomes 0.6/0.7 and it won't be touched.
               Why not pause unconditionally: the same Audio object is shared with keyClick, and she commonly types within 500ms~3s of entering a question. */
            setTimeout(function(){
              try{ if(el.volume === 0 && !el.paused) el.pause(); }catch(_){}
            }, 3000);
          }catch(_){}
        })(all[i]);
      }
      /* ===== 11-04 T13-AUDIOPUT-1 (she approved "fix it"): write the cache explicitly, don't rely on the SW writing it in passing =====
         Why this block is necessary: on the first round after a deploy bump, the SW cache has just been cleared while the browser HTTP cache is still populated.
         Media elements send requests with `Range: bytes=0-` by design (from element initialization, independent of HTTP cache);
         when the file is already in the HTTP cache, that Range request is sliced locally by the cache layer and returns 206
         → `cache.put` throws outright at the spec level:
         TypeError (Partial response (status code 206) is unsupported) → cannot cache →
         after she updates, the first offline dictation session has silent typing sounds. Measured evidence: fromSW:true + five 206s + cache 0/5.
         ⚠️ Three hard constraints — anyone editing this block must not touch a single one:
           ① `fetch(u)` must carry no Range header — adding one always returns 206 and undoes everything (no Range always means 200 full body).
           ② Only `c.put` responses with status===200 — 206 makes put throw, so it must be blocked before put.
           ③ Give each entry its own `.catch` — one failure must never break the remaining entries, or pool building breaks too and the first key gets slower (a regression).
         This and the "build pools + muted play to force decoding" above are **two parallel paths**, not a replacement:
           that path keeps "first key fast" (criterion 6 ≤150ms), this path keeps "sound even offline"; neither depends on the other. */
      var _warmCacheTry = 0;
      (function warmCache(){
        try{
          if(typeof caches === 'undefined' || !caches.open) return;
          var urls = [];
          var files = KEY_SOUNDS[t].files;
          for(var n = 0; n < files.length; n++) urls.push('/' + files[n]);
          urls.push('/sfx/correct.mp3', '/sfx/error.mp3');   // Correct/wrong feedback sounds use the same pipeline
          caches.keys().then(function(keys){
            var curKeys = [];
            for(var k = 0; k < keys.length; k++){ if(/^ielts-hub-v\d+$/.test(keys[k])) curKeys.push(keys[k]); }
            if(!curKeys.length){
              /* The SW isn't ready yet (measured 8~9 seconds to take control on first visit). Requests don't go through the SW at all then, so nobody writes the cache.
                 Her very first round after installing the site must still land it, hence backoff retries: 6 × 2s = 12s, covering the takeover window
                 (the earlier 4×2=8s fell just barely short; B2 measured takeover at 8858ms). */
              if(_warmCacheTry++ < 6) setTimeout(warmCache, 2000);
              return;
            }
            /* 🔴 Key point: first wait for the batch of media requests from Audio pool building to finish (4 seconds by default), then check the cache.
               Why not check immediately: with an empty cache an immediate check is all misses, and the fetch runs in parallel with the Audio one,
               ending up with two downloads of the same file (measured: mechanical 5 entries → 10 requests / 2.08x).
               After the delay: whatever the Audio path could cache has landed → skip it; only "Audio got a 206 and couldn't cache" entries get one extra copy.
               That keeps normal environments at 1.00x while still fixing the real first-round-after-deploy problem. */
            return new Promise(function(res){ setTimeout(res, 4000); }).then(function(){
              /* Check entry by entry: skip the whole entry if any matching cache already has it.
                 🔴 This step is the fix for B2's red item — without it, every entry into a dictation question may re-download the entire sound set:
                    sw.js's no-query branch is stale-while-revalidate, so even a caches hit calls fetch(req) and rewrites,
                    meaning a bare fetch is always a real download. */
              return Promise.all(curKeys.map(function(k){
                return caches.open(k).then(function(c){
                  return Promise.all(urls.map(function(u){
                    return c.match(u).then(function(h){ return !!h; }).catch(function(){ return false; });
                  }));
                }).catch(function(){ return []; });
              })).then(function(perCache){
                for(var m = 0; m < urls.length; m++){
                  (function(u, idx){
                    var hasAny = false;
                    for(var q = 0; q < perCache.length; q++){ if(perCache[q] && perCache[q][idx]) { hasAny = true; break; } }
                    if(hasAny) return;                        // Any cache already has it: don't refetch
                    fetch(u).then(function(res){              // ① No Range header
                      if(!res || res.status !== 200) return;  // ② Only accept 200 (206 makes put throw)
                      /* Only fetch once when none of them has it, then clone and write into all matching caches:
                         under a dual cache this always writes the current version (prevents old-version hijack), and downloads only once (no double download). */
                      for(var q2 = 0; q2 < curKeys.length; q2++){
                        (function(kn, body){
                          caches.open(kn).then(function(c2){ return c2.put(u, body); }).catch(function(){});
                        })(curKeys[q2], res.clone());
                      }
                    }).catch(function(){});                   // ③ A single failure doesn't break the loop
                  })(urls[m], m);
                }
              });
            });
          }).catch(function(){});
        }catch(_){}
      })();
    }catch(e){}
  }

  /* ---------- Dictation immersive area mount (called by practice.js after rendering a dictation question) ---------- */
  var ACTIVE = null;                                // UI controller for the current question

  function fmtIpa(s){
    s = String(s || '').trim();
    if(!s) return '';
    return /^\/.*\/$/.test(s) ? s : '/ ' + s + ' /';
  }

  /* Progress reads existing values: updateWordStats already writes "completed / total" into #statProgress.
     It's merely hidden by the dictation-state CSS; no separate SRS progress is computed. */
  function readProgress(){
    var done = 0, total = 0;
    try{
      var txt = String((document.getElementById('statProgress') || {}).textContent || '');
      var m = txt.match(/(\d+)\s*\/\s*(\d+)/);
      if(m){ done = Number(m[1]) || 0; total = Number(m[2]) || 0; }
    }catch(e){}
    if(!total){
      try{
        if(typeof pq !== 'undefined' && pq){
          total = Number(pq.initLen || (pq.queue ? pq.queue.length : 0)) || 0;
          done = Math.min(Number(pq.counted ? pq.counted.size : 0) || 0, total);
        }
      }catch(e){}
    }
    return { done: done, total: total };
  }

  function mount(cur){
    var host = document.getElementById('opts');
    if(!host || !cur) return;
    ACTIVE = null;
    var previousInput = document.getElementById('wddInput');
    if(previousInput) previousInput.blur();
    var answer = String(cur.en || '');
    var ipaText = fmtIpa(cur.ipa);
    host.className = 'opts-grid wdd-stage';
    host.innerHTML =
      '<div class="wdd-zone">' +
        '<div class="wdd-top">' +
          '<div class="wdd-status" id="wddStatus" role="status" aria-live="polite">' +
            '<span class="wdd-status-ic" aria-hidden="true">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path id="wddStatusPath" d="m20 6-11 11-5-5"/></svg>' +
            '</span><span id="wddStatusText"></span>' +
          '</div>' +
          '<div class="wdd-feedback">' +
            '<div class="wdd-answer-card" id="wddAnswerCard" hidden>' +
              '<div class="wdd-answer-label">正确答案</div>' +
              '<div class="wdd-answer-word" id="wddAnswerWord"></div>' +
              '<div class="wdd-answer-ipa" id="wddAnswerIpa"></div>' +
              '<div class="wdd-answer-tip">接着输入，再打一遍</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="wdd-line" id="wddLine">' +
          '<input id="wddInput" class="wdd-real-input" type="text" autocomplete="off" autocapitalize="off" ' +
            'autocorrect="off" spellcheck="false" inputmode="text" aria-label="在横线上打出听到的单词，回车提交">' +
          '<div class="wdd-typed" id="wddTyped" aria-hidden="true"></div>' +
        '</div>' +
        '<div class="wdd-bottom">' +
          '<div class="wdd-ipa" id="wddIpa">' + (ipaText || '&nbsp;') + '</div>' +
          '<div class="wdd-hint" id="wddHint">回车提交</div>' +
          '<button class="wdd-speaker" id="wddSpeaker" type="button" title="再听一遍" aria-label="播放单词发音">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></svg>' +
          '</button>' +
        '</div>' +
      '</div>' +
      '<div class="wdd-foot">' +
        '<div class="wdd-progress-track" aria-hidden="true"><div class="wdd-progress-fill" id="wddProgressFill"></div></div>' +
        '<div class="wdd-progress-text" id="wddProgressText">0 / 0</div>' +
      '</div>';

    var input = document.getElementById('wddInput');
    var typed = document.getElementById('wddTyped');
    var line = document.getElementById('wddLine');
    var hint = document.getElementById('wddHint');
    var status = document.getElementById('wddStatus');
    var statusText = document.getElementById('wddStatusText');
    var statusPath = document.getElementById('wddStatusPath');
    var answerCard = document.getElementById('wddAnswerCard');
    var answerWord = document.getElementById('wddAnswerWord');
    var answerIpa = document.getElementById('wddAnswerIpa');
    var speaker = document.getElementById('wddSpeaker');
    var progressFill = document.getElementById('wddProgressFill');
    var progressText = document.getElementById('wddProgressText');
    var actions = document.querySelector('#practiceBody .answer-btns');
    var state = 'answering';                        // answering | correct | wrong
    var mountedAt = performance.now();
    var earlyInput = '';

    /* Dictation state doesn't show the "Don't know / Mastered / Undo / Dictation history" row.
       Hidden only — nodes and events are not deleted; non-dictation mode still uses it as usual. */
    if(actions) actions.hidden = true;

    var type = 'mechanical';
    try{
      type = localStorage.getItem('wdd_key_sound') || 'mechanical';
      if(!KEY_SOUNDS[type]) type = 'mechanical';
    }catch(e){}
    warmKeys(type);

    function setStatus(kind, text){
      status.classList.remove('good', 'bad', 'show');
      if(!kind || !text) return;
      status.classList.add(kind === 'good' ? 'good' : 'bad', 'show');
      statusText.textContent = text;
      statusPath.setAttribute('d', kind === 'good' ? 'm20 6-11 11-5-5' : 'M6 6l12 12M18 6 6 18');
    }

    function renderTyped(){
      typed.textContent = input.value || '';
      var caret = document.createElement('span');
      caret.className = 'wdd-caret';
      typed.appendChild(caret);
      hint.classList.toggle('show', state === 'answering' && !!input.value);
      line.classList.toggle('wrong', state === 'wrong');
      line.classList.toggle('correct', state === 'correct');
    }

    function updateProgress(){
      var p = readProgress();
      var pct = p.total ? Math.min(100, p.done / p.total * 100) : 0;
      progressFill.style.width = pct + '%';
      progressText.textContent = p.done + ' / ' + p.total;
    }

    function focusInput(){
      try{ input.focus({ preventScroll: true }); }catch(e){ try{ input.focus(); }catch(_e){} }
    }

    function unlockForRetry(){
      state = 'answering';
      input.value = '';
      input.readOnly = false;
      answerCard.hidden = true;
      setStatus('', '');
      line.classList.remove('wrong', 'correct');
      try{
        if(typeof pq !== 'undefined' && pq){
          pq.revealed = false;
          pq._picked = false;
          pq._qStartAt = Date.now();
          clearTimeout(pq._holdTimer);
          pq._holdTimer = null;
          pq._holdCur = null;
        }
      }catch(e){}
      var warea = document.querySelector('#practiceBody .practice-word-area');
      if(warea) warea.classList.remove('pw-reveal');
      var ub = document.getElementById('unknownBtn');
      if(ub){ ub.disabled = false; ub.style.pointerEvents = ''; }
      renderTyped();
      focusInput();
    }

    function afterJudge(ok){
      if(ok){
        state = 'correct';
        input.readOnly = true;
        answerCard.hidden = true;
        setStatus('good', '正确');
        /* Hold the correct-feedback beat before advancing. Any old timer produced by judge is cancelled immediately,
           to prevent it from firing before this question's handover, causing back-to-back replacement of old/new input boxes and a lost first keystroke. */
        try{
          if(typeof pq !== 'undefined' && pq && pq.advanceTimer){
            clearTimeout(pq.advanceTimer);
            pq.advanceTimer = null;
            var answered = cur;
            setTimeout(function advance(){
              if(ACTIVE && ACTIVE.word === answer && pq && pq.revealed && pq.answer === answered) nextQuestion();
            }, 160);
          }
        }catch(e){}
      }else{
        state = 'wrong';
        input.readOnly = false;
        answerWord.textContent = answer;
        answerIpa.textContent = ipaText;
        answerCard.hidden = false;
        setStatus('bad', '不对');
      }
      renderTyped();
      updateProgress();
      if(!ok) focusInput();
    }

    function judgeNow(){
      if(state === 'correct') return;
      var val = input.value.trim();
      if(!val) return;
      var ok = val.toLowerCase() === answer.toLowerCase();
      fb(ok ? 'sfx/correct.mp3' : 'sfx/error.mp3');
      try{
        if(typeof window.__wdJudge === 'function') window.__wdJudge(cur, val, ok, false);
      }catch(e){ try{ console.error('[wd-dict] judge failed', e); }catch(_e){} }
    }

    function unknownAnswer(){
      if(state === 'correct') return;
      if(state === 'wrong') unlockForRetry();
      input.value = '';
      renderTyped();
      fb('sfx/error.mp3');
      try{
        if(typeof window.__wdJudge === 'function') window.__wdJudge(cur, null, false, true);
      }catch(e){}
    }

    input.addEventListener('keydown', function(e){
      var k = e.key;
      if(performance.now() - mountedAt < 250){
        if(k === 'Enter'){
          e.preventDefault();
          setTimeout(judgeNow, Math.max(0, 260 - (performance.now() - mountedAt)));
          return;
        }
        if(k && k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey){
          e.preventDefault();
          earlyInput += k;
          input.value = earlyInput;
          renderTyped();
          keyClick(k, type);
          return;
        }
      }
      if(k === 'Enter'){
        e.preventDefault();
        keyClick('Enter', type);
        if(state === 'wrong'){ unlockForRetry(); return; }
        if(state === 'correct') return;
        judgeNow();
        return;
      }
      if(state === 'wrong' && !e.ctrlKey && !e.metaKey && !e.altKey){
        if(k === 'Backspace'){
          e.preventDefault();
          unlockForRetry();
          keyClick('Backspace', type);
          return;
        }
        if(k && k.length === 1) unlockForRetry();
      }
      if(k === 'Backspace'){ keyClick('Backspace', type); return; }
      if(k === ' '){ keyClick(' ', type); return; }
      keyClick(k, type);
    });
    input.addEventListener('input', renderTyped);

    line.addEventListener('pointerdown', function(e){
      if(!e.target.closest('button,a,input')) focusInput();
    });
    speaker.addEventListener('click', function(){
      speaker.classList.add('speaking');
      setTimeout(function(){ speaker.classList.remove('speaking'); }, 1700);
      var qs = document.getElementById('qSpeaker');
      if(qs) qs.click();
    });

    ACTIVE = { word: answer, afterJudge: afterJudge, unknown: unknownAnswer };
    renderTyped();
    updateProgress();
    setTimeout(function(){
      focusInput();
      if(earlyInput){ input.value = earlyInput; renderTyped(); }
    }, 60);
  }

  function afterJudge(_cur, ok){
    if(ACTIVE && ACTIVE.afterJudge) ACTIVE.afterJudge(ok);
  }
  function unknown(){
    if(ACTIVE && ACTIVE.unknown) ACTIVE.unknown();
  }

  window.WD_DICT = {
    mount: mount, afterJudge: afterJudge, unknown: unknown,
    keyClick: keyClick, fb: fb, KEY_SOUNDS: KEY_SOUNDS, warmKeys: warmKeys
  };
})();
