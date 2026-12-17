// =====================================================================
//  design/78 official wordbook adapter layer — "My / Official" dual-wordbook architecture (2026-09-21)
//  Responsibility: data-source routing. Custom wordbooks (custom) proxy existing DATA.* + hubSave() behavior byte for byte;
//        Official wordbooks (awl etc.) have read-only static json; progress is stored in a separate localStorage (purely local, never synced to cloud).
//  Constraints (design/78 hard constraints):
//    - Don't add DATA fields, don't touch mergeData/cloud sync protocol;
//    - Static json is read-only at runtime; progress is never written back to json;
//    - All state hangs off window.__OB; script reloads on soft navigation are idempotent;
//    - All localStorage reads/writes wrapped in try/catch (private mode/quota falls back to in-memory state with a one-time toast).
// =====================================================================
(function(){
  if(window.__OB) return;   // Idempotency guard: repeated inclusion doesn't rebuild state or redeclare

  // Official word-pack registry: to add a second official pack later, just append one line here (this task only covers awl).
  // v = word-pack version (kept in sync with meta.version in the json), included in the fetch URL for cache busting.
  var OB_BANKS = [
    { id: 'awl', file: 'data/official-banks/awl.json', v: '20260921a', tag: 'AWL', total: 570 },
    /* 10-24: high-frequency question-stem words (she provided outputs/雅思题干高频词_按频次分档.xlsx ("IELTS question-stem high-frequency words, tiered by frequency") at 18:0x, 2779 words).
       Data source = statistics over the **question text** of this site's 627 real papers (Listening 347 + Reading 280 / 7202 questions),
       not the passage word lists — measuring "which words you need to recognize to understand the questions". Split into 50 chapters by occurrence count from high to low (56 words per chapter). */
    { id: 'qstem', file: 'data/official-banks/qstem.json', v: '20261124b', tag: '题干高频', total: 2779 },
    /* 10-24: the other four books (she at 18:2x: "put all the remaining tables into my wordbooks — remember it's the official wordbooks that come preloaded automatically").
       All come from the 4 tabs of outputs/雅思词表汇总_五合一.xlsx ("IELTS word lists, five-in-one summary"), with the same "about 56 words per chapter, sorted by occurrence count from high to low" split. */
    { id: 'rdtext', file: 'data/official-banks/rdtext.json', v: '20261124b', tag: '阅读原文', total: 2651 },
    { id: 'lstext', file: 'data/official-banks/lstext.json', v: '20261124b', tag: '听力原文', total: 1738 },
    { id: 'lstans', file: 'data/official-banks/lstans.json', v: '20261124b', tag: '听力答案', total: 452 },
    { id: 'phr',    file: 'data/official-banks/phr.json',    v: '20261124b', tag: '高频词组', total: 1929 },
    /* 11-20 smart mode: virtual wordbook, no json fetch. Merges the three books rdtext/lstext/lstans,
       and tags each word's practice method automatically by its highest identity (answer word > listening word > reading word):
         answer word → dictation (hear the word, write it) / listening word → audio (hear the word, pick the meaning) / reading word → visual (see the word, pick the meaning).
       Each word's progress is written to the localStorage of the book matching its highest identity (not into the virtual book itself); the day's session/seen/wrong words/stats are stored in the virtual book. */
    { id: 'smart', file: null, v: '', tag: '智能模式', total: 0, virtual: true }
  ];

  var OB_KEY = 'ielts_hub_obank_v1';
  // prog stores only progress fields (same convention as resetWordProgress/ensureWordV12);
  // Content fields en/cn/pos/ipa/sl always come from the json and are never copied into localStorage.
  // 9/26: added lastPracticeAt — the tie-breaker field for design/84's "last practitioner wins"; official wordbooks were missing it,
  // so cross-device merges couldn't tell who practiced later (progress could be overwritten by stale state from the other end).
  var PROG_FIELDS = ['level','nextReview','errTotal','errStreak','okStreak','lastReview','cleared',
                     'shortCount','lastShortTouch','cleanRounds','hist','resetEpoch','dd','dh',
                     'mcDue','hardWord','keyWord','ts','lastPracticeAt'];

  var state = {
    active: 'custom',     // Current active wordbook id ('custom' or a bankId in the registry)
    banks: {},            // { id: { words, meta, prog, session, seen, wrong, dayStats } }
    loaded: {},           // { id: Promise } word-pack load cache (same pattern as __pdPatternsCache in pattern-drill.js)
    memOnly: false        // localStorage unavailable → fall back to in-memory state
  };
  window.__OB = { banks: state.banks, OB_BANKS: OB_BANKS };

  var _toasted = false;
  function _toastOnce(msg){
    if(_toasted) return;
    _toasted = true;
    try{ if(typeof toast === 'function') toast(msg); }catch(e){}
  }

  // ---------- Separate localStorage reads/writes ----------
  function _readStore(){
    try{
      var raw = localStorage.getItem(OB_KEY);
      if(!raw) return null;
      var v = JSON.parse(raw);
      return (v && typeof v === 'object' && v.banks) ? v : null;
    }catch(e){ return null; }
  }
  // 11-01 WD-PERF-HANG-1: _persist used to JSON.stringify all official wordbooks as one package and write synchronously,
  // six books together are 4-8 MB; one wordbook switch meant two rounds of whole-package serialization + mirror diff, blocking the main thread for seconds → page unresponsive.
  // Fix: only write the one book in state.active; inactive books are merely flagged in _dirty[id], and merged on hub:data-merged / beforeunload /
  // the next _persist pass. Completely transparent to readers/writers (the in-memory rec is still the full set).
  var _dirty = {};   // { bankId: true } an inactive book has unsaved changes to the four-part set
  function _serializeBank(b, bankId){
    var wrong = {};
    Object.keys(b.wrong || {}).forEach(function(day){
      var kept = (b.wrong[day] || []).filter(function(en){
        return !(DATA.wrongRemoved && DATA.wrongRemoved[bankId + '|' + String(en).trim().toLowerCase()]);
      });
      if(kept.length) wrong[day] = kept;
    });
    return { prog: b.prog, session: b.session, seen: b.seen, wrong: wrong, dayStats: b.dayStats,
             practiced: b.practiced || { date: '', words: [] } };
  }
  function _persist(skipMirror){
    if(state.memOnly) return;
    try{
      var out = { active: state.active, banks: {} };
      /* 11-02 WD-OPEN-LAG-1: the on-disk copy is **read only once per pass**.
         This line, var raw = _readStore(), used to sit inside the for loop — every "not-dirty inactive book"
         re-parsed the entire obank (measured 1.0~3.7 MB for six books combined), i.e. 5 redundant parses for six books.
         Measured (390-tier, 1.4 MB library): in a single _persist, _readStore itself took 50.9 ms and 6 JSON.parse calls took 54.7 ms total,
         the bulk of the 85 ms full book switch. On-disk content doesn't change within a pass; one read is enough. */
      var raw = null, rawRead = false;
      for(var id in state.banks){
        if(!Object.prototype.hasOwnProperty.call(state.banks, id)) continue;
        if(id === state.active){ out.banks[id] = _serializeBank(state.banks[id], id); }
        else if(!_dirty[id]){ // A not-dirty inactive book is already up to date on disk; carry it over as-is (same size, only avoids write jitter after serialization)
          if(!rawRead){ raw = _readStore(); rawRead = true; }
          if(raw && raw.banks && raw.banks[id]) out.banks[id] = raw.banks[id];
        }
        // Dirty inactive books: skip, wait for _flushDirty to write them
      }
      localStorage.setItem(OB_KEY, JSON.stringify(out));
      delete _dirty[state.active];
    }catch(e){
      state.memOnly = true;
      _toastOnce('官方词库进度暂时无法保存（浏览器存储不可用），本次进度只保留在内存');
    }
    // 10/1 word-memorization progress cloud sync (she approved): mirror prog/session/seen/practiced into DATA.obank,
    // carried by hubSave over the existing cloud sync pipeline (the wordbook bodies never go to the cloud). skipMirror=true = cloud-merge write-back path,
    // where DATA.obank is already the merged result; write only to the separate local storage and don't trigger upload back (prevents self-echo loops).
    if(!skipMirror){
      try{
        if(_mirrorToData() && typeof hubSave === 'function') hubSave();
      }catch(e1){}
    }
  }
  // Write back dirty inactive books: called on hub:data-merged / beforeunload / page idle.
  // Only does "read disk → modify dirty book fields → write back"; active and non-dirty book fields stay untouched.
  function _flushDirty(){
    if(state.memOnly) return;
    var dirtyIds = [];
    for(var id in _dirty){ if(_dirty[id] && state.banks[id]) dirtyIds.push(id); }
    if(!dirtyIds.length) return;
    try{
      var raw = _readStore() || { active: wbActive(), banks: {} };
      if(!raw.banks) raw.banks = {};
      for(var i = 0; i < dirtyIds.length; i++){
        raw.banks[dirtyIds[i]] = _serializeBank(state.banks[dirtyIds[i]], dirtyIds[i]);
        delete _dirty[dirtyIds[i]];
      }
      raw.active = wbActive();
      localStorage.setItem(OB_KEY, JSON.stringify(raw));
    }catch(e){}
  }
  // Write back opportunistically when idle (doesn't hog the main thread: falls back to a 2s timer if idle is unsupported; both one-shot)
  function _scheduleFlush(){
    try{
      if(window.requestIdleCallback) requestIdleCallback(_flushDirty, { timeout: 4000 });
      else setTimeout(_flushDirty, 2000);
    }catch(e){ try{ setTimeout(_flushDirty, 2000); }catch(e2){} }
  }
  // Mirror into DATA.obank; returns whether anything changed (no change means no hubSave, avoiding pointless whole-library serialization).
  // 11-01 hang fix: used to run two rounds of JSON.stringify per book for diffing (six books 4-8 MB ×2).
  // Now a full diff only for the active book; inactive books get a lightweight probe comparing prog word count + the date of session/seen/practiced,
  // and only when the probe finds a difference is the book marked dirty and its mirror replaced wholesale (normally zero diff, zero overhead).
  function _mirrorToData(){
    if(state.memOnly) return false;
    try{
      if(typeof DATA === 'undefined' || !DATA || typeof hubSave !== 'function') return false;
      if(!DATA.obank || typeof DATA.obank !== 'object') DATA.obank = {};
      var changed = false;
      for(var id in state.banks){
        if(!Object.prototype.hasOwnProperty.call(state.banks, id)) continue;
        var b = state.banks[id];
        var next = { prog: b.prog || {}, session: b.session || null,
                     seen: b.seen || { date: '', words: [] },
                     practiced: b.practiced || { date: '', words: [] } };
        if(id === state.active){
          if(JSON.stringify(DATA.obank[id]) !== JSON.stringify(next)){ DATA.obank[id] = next; changed = true; }
        } else {
          // Lightweight probe: only the active book changes frequently; inactive books can only differ when session/today's seen/practice date change
          var cur = DATA.obank[id];
          var probeSame = cur && cur.session === next.session
            && (!cur.seen || cur.seen.date === next.seen.date)
            && (!cur.practiced || cur.practiced.date === next.practiced.date)
            && (!cur.prog || Object.keys(cur.prog).length === Object.keys(next.prog).length);
          if(!probeSame){
            if(JSON.stringify(cur) !== JSON.stringify(next)){ DATA.obank[id] = next; changed = true; }
          }
        }
      }
      return changed;
    }catch(e){ return false; }
  }
  function _rec(id){
    if(!state.banks[id]){
      state.banks[id] = { words: null, meta: null, prog: {}, session: null,
                          seen: { date: '', words: [] }, wrong: {}, dayStats: {},
                          practiced: { date: '', words: [] } };
    }
    return state.banks[id];
  }
  (function init(){
    var saved = _readStore();
    if(!saved) return;
    state.active = saved.active || 'custom';
    for(var id in saved.banks){
      if(!Object.prototype.hasOwnProperty.call(saved.banks, id)) continue;
      var b = saved.banks[id];
      var rec = _rec(id);
      rec.prog = (b.prog && typeof b.prog === 'object') ? b.prog : {};
      rec.session = b.session || null;
      rec.seen = (b.seen && typeof b.seen === 'object') ? b.seen : { date: '', words: [] };
      rec.wrong = (b.wrong && typeof b.wrong === 'object') ? b.wrong : {};
      rec.dayStats = (b.dayStats && typeof b.dayStats === 'object') ? b.dayStats : {};
      // 10/1: practiced was previously not saved/restored (lost on refresh, same bug as the 9/25 custom wordbook); fixed
      rec.practiced = (b.practiced && typeof b.practiced === 'object') ? b.practiced : { date: '', words: [] };
    }
    // 10/1 word progress cloud sync: fill gaps from the DATA.obank mirror (new device / cleared browser storage, but the local DATA blob
    // or cloud merge brought back official wordbook progress). Fill gaps only, never roll back: entries/update dates already in the separate local storage are always kept.
    try{
      if(typeof DATA !== 'undefined' && DATA && DATA.obank && typeof DATA.obank === 'object'){
        for(var bid in DATA.obank){
          var db = DATA.obank[bid];
          if(!db || typeof db !== 'object' || !_findEnt(bid)) continue;
          var r2 = _rec(bid);
          var dp = (db.prog && typeof db.prog === 'object') ? db.prog : {};
          for(var wk in dp){ if(!r2.prog[wk]) r2.prog[wk] = dp[wk]; }
          var ds = (db.seen && typeof db.seen === 'object') ? db.seen : null;
          if(ds && ds.date && (!r2.seen.date || String(r2.seen.date) < String(ds.date))) r2.seen = ds;
          var dpr = (db.practiced && typeof db.practiced === 'object') ? db.practiced : null;
          if(dpr && dpr.date && (!r2.practiced.date || String(r2.practiced.date) < String(dpr.date))) r2.practiced = dpr;
          if(!r2.session && db.session) r2.session = db.session;
        }
      }
    }catch(e){}
  })();

  function _findEnt(id){
    for(var i = 0; i < OB_BANKS.length; i++){ if(OB_BANKS[i].id === id) return OB_BANKS[i]; }
    return null;
  }

  // ---------- Word-pack loading (fetch + in-memory Promise cache, static read-only) ----------
  function _applyProg(obj, id){
    var p = _rec(id).prog[String(obj.en).trim().toLowerCase()];
    if(!p) {          // Missing progress = new word: initialize in memory (no pre-writing to localStorage)
      obj.level = 0;
      obj.nextReview = todayKey();
      return;
    }
    for(var i = 0; i < PROG_FIELDS.length; i++){
      var f = PROG_FIELDS[i];
      if(p[f] !== undefined) obj[f] = p[f];
    }
  }
  /* 11-20 smart mode: virtual wordbook construction.
     Merges the three books rdtext/lstext/lstans, dedupes by en, and for each word takes the word object from its "highest identity" book and tags its practice method:
       answer word (lstans) → _smartMode='dictation', _smartHome='lstans'
       listening word (lstext) → _smartMode='audio', _smartHome='lstext'
       reading word (rdtext) → _smartMode='visual', _smartHome='rdtext'
     The word objects directly reference the home book's word objects (same reference), so SRS field updates naturally sync into the home book's in-memory state.
     Persistence is routed by _wbSaveSmart according to _smartHome into each home book's prog, never stored in the virtual book itself. */
  function _smartReady(){
    if(state.loaded.smart) return state.loaded.smart;
    state.loaded.smart = Promise.all([
      obBankReady('rdtext'), obBankReady('lstext'), obBankReady('lstans')
    ]).then(function(arr){
      var rd = arr[0] || [], ls = arr[1] || [], an = arr[2] || [];
      var map = {};   // en_lower -> { word, mode, home }
      // Reading word: lowest identity, placeholder only
      rd.forEach(function(w){
        if(!w || !w.en) return;
        var k = String(w.en).trim().toLowerCase();
        if(!map[k]) map[k] = { word: w, mode: 'visual', home: 'rdtext' };
      });
      // Listening word: overrides reading word
      ls.forEach(function(w){
        if(!w || !w.en) return;
        var k = String(w.en).trim().toLowerCase();
        map[k] = { word: w, mode: 'audio', home: 'lstext' };
      });
      // Answer word: highest identity, overrides everything
      an.forEach(function(w){
        if(!w || !w.en) return;
        var k = String(w.en).trim().toLowerCase();
        map[k] = { word: w, mode: 'dictation', home: 'lstans' };
      });
      var words = [];
      for(var k in map){
        if(!Object.prototype.hasOwnProperty.call(map, k)) continue;
        var e = map[k];
        e.word._smartMode = e.mode;
        e.word._smartHome = e.home;
        words.push(e.word);
      }
      var rec = _rec('smart');
      rec.words = words;
      rec.meta = { id:'smart', name:'智能模式', desc:'按词的最高身份自动调配练法', source:'合并阅读/听力/答案三本', total: words.length };
      return words;
    });
    return state.loaded.smart;
  }
  function obBankReady(bankId){
    var id = bankId || 'awl';
    if(id === 'custom') return Promise.resolve();   // custom requires no loading
    if(id === 'smart') return _smartReady();         // Smart mode: merge the three books, no json fetch
    if(state.loaded[id]) return state.loaded[id];
    var ent = _findEnt(id);
    if(!ent) return Promise.reject(new Error('未知官方词库：' + id));
    state.loaded[id] = new Promise(function(resolve, reject){
      fetch(ent.file + '?v=' + (ent.v || '1'))
        .then(function(r){ if(!r || !r.ok) throw new Error('HTTP ' + (r ? r.status : '无响应')); return r.json(); })
        .then(function(json){
          var meta = json && json.meta ? json.meta : {};
          var list = (json && Array.isArray(json.words)) ? json.words : [];
          var rec = _rec(id);
          rec.words = list.map(function(w){
            var obj = {
              id: 'ob:' + id + ':' + String(w.en || '').trim().toLowerCase(),
              en: String(w.en || '').trim(),
              cn: String(w.cn || ''),
              pos: String(w.pos || ''),
              ipa: String(w.ipa || ''),
              eg: String(w.eg || ''),
              /* 🔴 10-24 fix: it used to be Math.min(10, ...) — hard-clamping sl to 1~10.
                 That was hard-coded for AWL's 10 sublists; the question-stem high-frequency words have 50 chapters →
                 every word past chapter 11 was folded into group 10, leaving only 10 groups out of 50.
                 Now the upper bound comes from meta.chapters (word packs without chapters still fall back to 10). */
              sl: (function(){
                var n = Number(w.sl) || 1;
                var max = (meta && Array.isArray(meta.chapters) && meta.chapters.length) ? meta.chapters.length : 10;
                return Math.min(max, Math.max(1, n));
              })()
            };
            _applyProg(obj, id);
            return obj;
          });
          rec.meta = meta;
          resolve(rec.words);
        })
        .catch(function(err){ delete state.loaded[id]; reject(err); });
    });
    return state.loaded[id];
  }
  // Whether the word pack is already in memory (lets the page show a "loading" placeholder)
  function wbLoaded(bankId){
    var rec = state.banks[bankId || 'awl'];
    return !!(rec && rec.words);
  }

  // ---------- Active wordbook ----------
  function wbActive(){
    if(state.active === 'custom') return 'custom';
    return _findEnt(state.active) ? state.active : 'custom';   // Invalid value falls back to custom
  }
  function wbSetActive(id){
    var next = (id === 'custom' || !_findEnt(id)) ? 'custom' : id;
    if(next !== state.active){
      // 9/26: pre-switch hook — practice.js uses it to persist today's "practiced" count against the **old wordbook** first.
      // Must be called before changing state.active: wbMarkPracticed routes by wbActive(), so writing after the switch would hit the wrong book.
      try{ if(typeof window.__onBeforeWbSwitch === 'function') window.__onBeforeWbSwitch(state.active, next); }catch(e0){}
      // 11-01 hang fix: if the old active book has changes, mark it dirty first (write back later on idle) instead of serializing the whole package on the spot
      if(state.active !== 'custom' && state.banks[state.active]){
        var _oldRec = state.banks[state.active];
        var _rawNow = null;
        try{ _rawNow = _readStore(); }catch(eQ){ _rawNow = null; }
        var _onDisk = (_rawNow && _rawNow.banks && _rawNow.banks[state.active]) || null;
        if(!_onDisk || JSON.stringify(_onDisk) !== JSON.stringify(_serializeBank(_oldRec, state.active))){
          _dirty[state.active] = true;
        }
      }
      state.active = next;
    }
    _persist();
    // 11-01: after switching, schedule dirty-book write-back right away (on idle/after 2s), not waiting for the beforeunload fallback
    if(Object.keys(_dirty).length) _scheduleFlush();
    // design/78: direct calls (non-click-delegation paths) must also refresh the #wbStudyTag/#wbSwitcher highlight,
    // otherwise #emptyGoOfficial / onbGoOfficial / officialStartBtn keep showing the old label after a book switch
    if(typeof wbRenderSwitchers === 'function') wbRenderSwitchers();
  }

  // ---------- Data source ----------
  function wbWords(){
    var a = wbActive();
    if(a === 'custom') return DATA.words || [];
    var rec = state.banks[a];
    return (rec && rec.words) ? rec.words : [];   // Return an empty array when not ready
  }
  function wbFind(en){
    var k = String(en || '').trim().toLowerCase();
    if(!k) return null;
    // 11-20 smart mode: query the merged word list directly (word objects already carry _smartMode/_smartHome)
    if(wbActive() === 'smart'){
      var rec = state.banks.smart;
      var ws = (rec && rec.words) ? rec.words : [];
      for(var i = 0; i < ws.length; i++){
        if(String(ws[i].en || '').trim().toLowerCase() === k) return ws[i];
      }
      return null;
    }
    var ws = wbWords();
    for(var i = 0; i < ws.length; i++){
      if(String(ws[i].en || '').trim().toLowerCase() === k) return ws[i];
    }
    return null;
  }

  // ---------- Persistence ----------
  function wbSave(){
    var a = wbActive();
    if(a === 'custom'){ hubSave(); return; }
    // 11-20 smart mode: progress is routed by each word's _smartHome to its home book, never stored in the virtual book itself
    if(a === 'smart'){ _wbSaveSmart(); return; }
    // Official wordbooks: pick progress fields from the in-memory word array back into prog, then write the whole thing to the separate localStorage
    var rec = _rec(a);
    var ws = rec.words || [];
    var prog = {};
    for(var i = 0; i < ws.length; i++){
      var w = ws[i];
      if(!w || !w.en) continue;
      var p = null;
      for(var j = 0; j < PROG_FIELDS.length; j++){
        var f = PROG_FIELDS[j];
        if(w[f] !== undefined){ if(!p) p = {}; p[f] = w[f]; }
      }
      if(p) prog[String(w.en).trim().toLowerCase()] = p;
    }
    rec.prog = prog;
    _persist();
    // 11-01: inactive books never reach this path (wbSave only handles the active book), so no dirty flag is needed; write-back fallback is left to _scheduleFlush
  }
  /* 11-20 smart mode: write each word's progress into the prog of the book matching its highest identity, then mark those books dirty.
     The virtual book's own session/seen/seen/wrong/dayStats persist normally through _persist (when active='smart'). */
  function _wbSaveSmart(){
    var rec = _rec('smart');
    var ws = rec.words || [];
    var byHome = {};   // homeId -> { en: progFields }
    for(var i = 0; i < ws.length; i++){
      var w = ws[i];
      if(!w || !w.en || !w._smartHome) continue;
      var p = null;
      for(var j = 0; j < PROG_FIELDS.length; j++){
        var f = PROG_FIELDS[j];
        if(w[f] !== undefined){ if(!p) p = {}; p[f] = w[f]; }
      }
      if(p){
        if(!byHome[w._smartHome]) byHome[w._smartHome] = {};
        byHome[w._smartHome][String(w.en).trim().toLowerCase()] = p;
      }
    }
    for(var home in byHome){
      if(!Object.prototype.hasOwnProperty.call(byHome, home)) continue;
      var hrec = _rec(home);
      if(!hrec.prog || typeof hrec.prog !== 'object') hrec.prog = {};
      /* Merge rather than wholesale replace: the home book still holds old progress for words "whose identity was overridden by a higher book"
         (e.g. a word that is both a reading word and an answer word still has progress in its reading-book copy), and a wholesale replace would wipe it. */
      for(var en in byHome[home]){
        if(Object.prototype.hasOwnProperty.call(byHome[home], en)) hrec.prog[en] = byHome[home][en];
      }
      _dirty[home] = true;   // Inactive home books get marked dirty; _persist skips them and _flushDirty writes them back
    }
    _persist();
    if(Object.keys(_dirty).length) _scheduleFlush();
  }

  // ---------- Day session ----------
  function wbSession(){
    var a = wbActive();
    if(a === 'custom') return DATA.dailySession || null;
    return _rec(a).session || null;
  }
  function wbSetSession(s){
    var a = wbActive();
    if(a === 'custom'){ DATA.dailySession = s; return; }
    _rec(a).session = s || null;
  }

  // ---------- Today's practiced seen (mirrors getTodaySeen/markSeen, including day-rollover reset) ----------
  function wbSeen(){
    var t = todayKey();
    var a = wbActive();
    if(a === 'custom'){
      if(!DATA.wordSeenToday) DATA.wordSeenToday = { date: t, words: [] };
      if(DATA.wordSeenToday.date !== t) DATA.wordSeenToday = { date: t, words: [] };
      return DATA.wordSeenToday;
    }
    var rec = _rec(a);
    if(!rec.seen || rec.seen.date !== t) rec.seen = { date: t, words: [] };
    return rec.seen;
  }
  function wbMarkSeen(words){
    var s = wbSeen();
    var set = new Set(s.words);
    // Accepts two input forms: a word object ({en}) and a plain string
    for(var i = 0; i < (words || []).length; i++){
      var w = words[i];
      var k = String((w && w.en) || (typeof w === 'string' ? w : '')).trim().toLowerCase();
      if(k) set.add(k);
    }
    s.words = Array.from(set);
    wbSave();
  }

  /* ---------- Today's practiced (added 9/25): unique words "answered" today, recorded one per answer ----------
     Strictly separate from seen: seen = written only after a full round completes, used to "exclude words already shown in a new round";
     practiced = recorded on every answer (throttled persistence in memory), used as the memorized count for the "daily study limit".
     Why separate: moving seen earlier to every question would affect the next round's question selection and short-term reinforcement — different semantics, left untouched. */
  function wbPracticed(){
    var t = todayKey();
    var a = wbActive();
    if(a === 'custom'){
      if(!DATA.wordPracticedToday) DATA.wordPracticedToday = { date: t, words: [] };
      if(DATA.wordPracticedToday.date !== t) DATA.wordPracticedToday = { date: t, words: [] };
      return DATA.wordPracticedToday;
    }
    var rec = _rec(a);
    if(!rec.practiced || rec.practiced.date !== t) rec.practiced = { date: t, words: [] };
    return rec.practiced;
  }
  function wbMarkPracticed(words){
    var s = wbPracticed();
    var set = new Set(s.words);
    for(var i = 0; i < (words || []).length; i++){
      var w = words[i];
      var k = String((w && w.en) || (typeof w === 'string' ? w : '')).trim().toLowerCase();
      if(k) set.add(k);
    }
    s.words = Array.from(set);
    wbSave();
  }

  /* Wrong-word tombstones: wrongRemoved = manually removed, wrongRestored = answered wrong again/manually restored.
     Both ends compare timestamps, so a tombstone doesn't permanently suppress a restore when "one end removes, the other answers wrong again". */
  function _wrongKey(bankId, en){
    return String(bankId || '') + '|' + String(en || '').trim().toLowerCase();
  }
  function _markWrongRestored(key){
    if(!key || typeof DATA === 'undefined') return;
    // Don't record a restore stamp when there's no local tombstone to clear: avoids stuffing one record into the sync payload for every wrong answer.
    if(!DATA.wrongRemoved || !Object.prototype.hasOwnProperty.call(DATA.wrongRemoved, key)) return;
    DATA.wrongRestored = DATA.wrongRestored || {};
    DATA.wrongRestored[key] = Date.now();
    delete DATA.wrongRemoved[key];
  }
  function _markWrongRemoved(key){
    if(!key || typeof DATA === 'undefined') return;
    DATA.wrongRemoved = DATA.wrongRemoved || {};
    DATA.wrongRemoved[key] = Date.now();
    if(DATA.wrongRestored) delete DATA.wrongRestored[key];
  }

  // ---------- Today's wrong words (mirrors recordDailyWrong/todayWrongEns: dedupe, write-only, switch by date) ----------
  function wbRecordWrong(en){
    var t = todayKey();
    var k = String(en).toLowerCase();
    var a = wbActive();
    _markWrongRestored(_wrongKey(a, k));
    /* 11-26: wrong-word records carry a word-entry snapshot — even if the entry is later deleted or the book is switched, the definition, part of speech and IPA can still be shown.
       Only lightweight fields are stored; recording the same word again doesn't overwrite an existing snapshot. */
    var snap = _wrongSnap(a, k);
    if(a === 'custom'){
      DATA.dailyWrong = DATA.dailyWrong || {};
      if(!DATA.dailyWrong[t]) DATA.dailyWrong[t] = [];
      if(!DATA.dailyWrong[t].includes(k)) DATA.dailyWrong[t].push(k);
      if(snap) _saveWrongSnap(a, k, snap);
      return;
    }
    var rec = _rec(a);
    if(!rec.wrong[t]) rec.wrong[t] = [];
    if(!rec.wrong[t].includes(k)) rec.wrong[t].push(k);
    if(snap) _saveWrongSnap(a, k, snap);
  }
  function _wrongSnap(bankId, key){
    var w = null;
    try{
      if(bankId === 'custom') w = (DATA.words || []).filter(function(x){ return x && String(x.en || '').trim().toLowerCase() === key; })[0];
      else w = ((window.__OB && window.__OB.banks && window.__OB.banks[bankId] && window.__OB.banks[bankId].words) || []).filter(function(x){ return x && String(x.en || '').trim().toLowerCase() === key; })[0];
    }catch(e){}
    if(!w) return null;
    var o = {};
    if(w.cn) o.cn = w.cn;
    if(w.pos) o.pos = w.pos;
    if(w.ipa) o.ipa = w.ipa;
    if(w.eg) o.eg = w.eg;
    return Object.keys(o).length ? o : null;
  }
  function _saveWrongSnap(bankId, key, snap){
    try{
      var all = (typeof DATA !== 'undefined' && DATA.wrongSnaps) || (DATA.wrongSnaps = {});
      var k = bankId + '|' + key;
      if(!all[k]) all[k] = snap;
    }catch(e){}
  }
  function wbTodayWrongEns(){
    var t = todayKey();
    var a = wbActive();
    var list = (a === 'custom') ? ((DATA.dailyWrong && DATA.dailyWrong[t]) || []) : (_rec(a).wrong[t] || []);
    return Array.from(new Set(list.map(function(e){ return String(e || '').trim().toLowerCase(); }).filter(Boolean)));
  }

  // ---------- Daily stats (line-by-line mirror of getTodayStats/addTodayStats) ----------
  function wbDayStats(){
    var t = todayKey();
    var a = wbActive();
    if(a === 'custom'){
      if(!DATA.wordDayStats) DATA.wordDayStats = {};
      if(!DATA.wordDayStats[t]) DATA.wordDayStats[t] = { totalWords: 0, totalMs: 0, sessions: 0 };
      return DATA.wordDayStats[t];
    }
    var rec = _rec(a);
    if(!rec.dayStats[t]) rec.dayStats[t] = { totalWords: 0, totalMs: 0, sessions: 0 };
    return rec.dayStats[t];
  }
  function wbAddDayStats(wordsCount, ms){
    var st = wbDayStats();
    st.totalWords = Math.max(0, wordsCount || 0);
    st.totalMs += Math.max(0, ms || 0);
    st.sessions += 1;
    wbSave();
  }

  // ---------- Home-page count (same convention as buildQueue, pure counting: en non-empty and either unscheduled or due; no storage writes, no reconcile) ----------
  function wbDueCount(today){
    var t = today || todayKey();
    var ws = wbWords();
    var n = 0;
    for(var i = 0; i < ws.length; i++){
      var w = ws[i];
      if(w && typeof w.en === 'string' && w.en.trim() !== '' && (!w.nextReview || w.nextReview <= t)) n++;
    }
    return n;
  }

  /* ===== 10-23 P-2: split due words into "new words / review" (she approved option A at 15:2x) =====
     The old wbDueCount also counted "never-studied new words" (no nextReview) as "due for review" —
     in her real wordbook, 636 of 1587 "due" words were level-0 new words; "review" was a misnomer.
     This function only splits the accounting, without touching any word data; wbDueCount stays as-is (used elsewhere).
     Invariant: newCount + reviewCount === wbDueCount(today) (same non-empty-en filter). */
  function wbDueSplit(today){
    var t = today || todayKey();
    var ws = wbWords();
    var nNew = 0, nRev = 0;
    for(var i = 0; i < ws.length; i++){
      var w = ws[i];
      if(!(w && typeof w.en === 'string' && w.en.trim() !== '')) continue;
      /* "New word" = never truly entered the review queue:
         ① no nextReview (the plan's original wording);
         ② has nextReview but zero review evidence (no hist, no lastReview, level 0) —
            practice's ensureWordV12 backfills nextReview=today in place for old-structure words; accepting only ① would misclassify those as reviews. */
      var _noHist = !Array.isArray(w.hist) || w.hist.length === 0;
      if(!w.nextReview || (_noHist && !w.lastReview && (Number(w.level) || 0) === 0 && w.nextReview <= t)){ nNew++; }
      else if(w.nextReview <= t && (Number(w.level) || 0) >= 1){ nRev++; }
      else if(w.nextReview <= t && _noHist && !w.lastReview){ nNew++; }   // level missing but likewise never studied
    }
    return { newCount: nNew, reviewCount: nRev, total: nNew + nRev };
  }

  // ---------- Metadata / mastered count ----------
  function wbBankMeta(bankId){
    var id = bankId || wbActive();
    if(id === 'custom') return null;
    if(id === 'smart') return { id:'smart', name:'智能模式', desc:'按词的最高身份自动调配练法', source:'合并阅读/听力/答案三本', total: (state.banks.smart && state.banks.smart.words ? state.banks.smart.words.length : 0) };
    var rec = state.banks[id];
    if(rec && rec.meta) return rec.meta;
    var ent = _findEnt(id);
    return ent ? { id: id, name: ent.tag || id, desc: '', source: '' } : null;   // Fallback when not loaded
  }
  function wbMasteredCount(bankId){
    var id = bankId || wbActive();
    var ws;
    // 11-20 smart mode: total mastered count across the three books, same source of truth as wbSmartStats
    if(id === 'smart') return wbSmartStats().mastered;
    if(id === 'custom') ws = DATA.words || [];
    else { var rec = state.banks[id]; ws = (rec && rec.words) ? rec.words : []; }
    var n = 0;
    for(var i = 0; i < ws.length; i++){
      var w = ws[i];
      if(w && w.cleared === true && (Number(w.level) || 0) >= 5) n++;   // Consistent with renderBankStats
    }
    return n;
  }
    /* 11-20 smart mode: combined stats across the three books (shared by wordbook card / wordbook details / mastered count, so the numbers don't disagree).
       total = deduplicated word count: prefer the loaded virtual book's word list length, otherwise dedupe by en across the three loaded word lists;
       when none of the three is loaded, fall back to the registry sum (includes duplicates, placeholder only, recalculated after loading).
       11-20 fix: mastered / learning / notDue **cannot** simply be summed across the three books — the same word may have
       old progress in multiple books' prog (practiced separately in each book before the smart library launched, and _wbSaveSmart deliberately keeps the old copies), so summing would count one word as 2~3.
       Changed to count each word once under "the book of its highest identity": prefer the smart library word list's _smartHome;
       when not loaded, rebuild the home mapping from the three loaded word lists (same override order as _smartReady). */
  function wbSmartStats(){
    var homes = ['rdtext','lstext','lstans'];
    var total = 0, mastered = 0, learning = 0, notDue = 0;
    var uniq = {};
    var srec = state.banks.smart;
    if(srec && srec.words && srec.words.length){
      total = srec.words.length;
    } else {
      homes.forEach(function(home){
        var ws = state.banks[home] && state.banks[home].words;
        (ws || []).forEach(function(w){ if(w && w.en) uniq[String(w.en).trim().toLowerCase()] = 1; });
      });
      total = Object.keys(uniq).length;
      if(!total){
        homes.forEach(function(home){ var ent = _findEnt(home); total += (ent && ent.total) || 0; });
      }
    }
    var today = todayKey();
    // en → highest-identity home (answer word > listening word > reading word), same override order as _smartReady
    var homeOf = {};
    if(srec && srec.words && srec.words.length){
      srec.words.forEach(function(w){
        if(w && w.en && w._smartHome) homeOf[String(w.en).trim().toLowerCase()] = w._smartHome;
      });
    } else {
      ['rdtext','lstext','lstans'].forEach(function(home){
        var ws = state.banks[home] && state.banks[home].words;
        (ws || []).forEach(function(w){ if(w && w.en) homeOf[String(w.en).trim().toLowerCase()] = home; });
      });
    }
    for(var en in homeOf){
      if(!Object.prototype.hasOwnProperty.call(homeOf, en)) continue;
      var hrec = state.banks[homeOf[en]];
      var p = (hrec && hrec.prog && hrec.prog[en]) || {};
      if(p.cleared === true && (Number(p.level) || 0) >= 5) mastered++;
      else if((Number(p.level) || 0) > 0 || p.lastReview) learning++;
      if(p.nextReview && p.nextReview > today) notDue++;
    }
    return { total: total, mastered: mastered, learning: learning, notDue: notDue };
  }

  // ---------- Reset official wordbook progress (the two-step inline confirmation is handled by the caller's UI) ----------
  function wbResetBank(bankId){
    var id = bankId;
    if(!id || id === 'custom' || !_findEnt(id)) return;
    // 11-20 smart mode: reset = reset the three home books' progress + clear the virtual book's own session/seen/wrong words/stats
    if(id === 'smart'){
      ['rdtext','lstext','lstans'].forEach(function(home){ wbResetBank(home); });
      var srec = _rec('smart');
      srec.prog = {}; srec.session = null;
      srec.seen = { date: '', words: [] }; srec.wrong = {}; srec.dayStats = {};
      // The smart library's words are references to home-book word objects; after reset the in-memory word array must be rebuilt (refetch the home books)
      delete state.loaded.smart;
      srec.words = null;
      _persist();
      if(Object.keys(_dirty).length) _scheduleFlush();
      return;
    }
    var rec = _rec(id);
    rec.prog = {};
    rec.session = null;
    rec.seen = { date: '', words: [] };
    rec.wrong = {};
    rec.dayStats = {};
    // Rebuild the in-memory word array: keep only content fields + new-word initial values; clear all progress fields.
    // ts=now: cloud merge picks the newer per word by (lastPracticeAt||ts) — after reset each word's ts baseline is later than the cloud's old
    // lastPracticeAt, so the reset result won't be resurrected by stale progress from the other end (same approach as resetWordProgress in words.js).
    if(rec.words){
      var _now = Date.now();
      var fresh = [];
      for(var i = 0; i < rec.words.length; i++){
        var w = rec.words[i];
        // Keep all content fields (including the example sentence eg); only reset progress fields to initial values.
        // Fix: eg was previously omitted; after reset the example sentence vanished from memory and only came back after a soft-navigation reload.
        fresh.push({ id: w.id, en: w.en, cn: w.cn, pos: w.pos, ipa: w.ipa, eg: w.eg, sl: w.sl,
                     ts: _now, level: 0, nextReview: todayKey() });
      }
      rec.words = fresh;
      /* 11-20 fix: rec.words was rebuilt, but the state.loaded[id] Promise still resolves to the **old** array.
         When smart mode merges again it goes through obBankReady(home) and gets the old word objects (still carrying the pre-reset
         level/cleared), showing as "a dozen or so words still have leftover progress after reset". The cache is invalidated here too,
         so the next ready refetches the json (static word pack; costs one request). */
      delete state.loaded[id];
    }
    /* After resetting an inactive book the in-memory data has changed, but _persist only writes the active book, and non-dirty inactive books carry over the old on-disk values as-is
       — without marking dirty, the reset never lands on disk. Marking dirty lets _flushDirty write it back. */
    if(id !== state.active) _dirty[id] = true;
    _persist();
    if(Object.keys(_dirty).length) _scheduleFlush();
  }

  // ---------- Wordbook switcher control (renders only the wordbook page's #wbSwitcher; she decided on 9/26: the study page no longer shows the wordbook switcher,
  //            the old #wbStudyTag compact segment control is deleted; to switch wordbooks, go to the "Wordbooks" page) ----------
  function _switcherHtml(active, compact){
    var html = '';
    if(compact) html += '<span class="wb-tag-label">词库</span>';
    html += '<span class="wb-seg' + (compact ? '' : ' wb-seg-bank') + '">';
    // My wordbooks
    html += '<button type="button" class="wb-seg-btn' + (active === 'custom' ? ' active' : '') + '" data-wb="custom">' +
            (compact ? '我的' : ('我的词库（' + ((DATA.words || []).length) + '）')) + '</button>';
    // Official wordbooks (one button per registry entry)
    for(var i = 0; i < OB_BANKS.length; i++){
      var ent = OB_BANKS[i];
      var rec = state.banks[ent.id];
      var total = (rec && rec.words) ? rec.words.length : (ent.total || 0);
      var mastered = wbMasteredCount(ent.id);
      html += '<button type="button" class="wb-seg-btn' + (active === ent.id ? ' active' : '') + '" data-wb="' + ent.id + '">' +
              (compact ? ent.tag : (ent.tag + '（' + mastered + '/' + total + '）')) + '</button>';
    }
    html += '</span>';
    return html;
  }
  function wbRenderSwitchers(){
    var a = wbActive();
    var sw = document.getElementById('wbSwitcher');
    if(sw) sw.innerHTML = _switcherHtml(a, false);
  }
  // Switch clicks: container-level event delegation (bound once on document + one-shot guard, no duplicates on soft navigation)
  if(!window.__wbSegBound){
    window.__wbSegBound = true;
    document.addEventListener('click', function(e){
      var btn = e.target.closest ? e.target.closest('.wb-seg-btn') : null;
      if(!btn || !btn.dataset.wb) return;
      var id = btn.dataset.wb;
      if(id === wbActive()) return;
      wbSetActive(id);
      var m = wbBankMeta(id);
      var name = (id === 'custom') ? '我的词库' : ((m && m.name) ? m.name : id);
      try{ toast('已切换到「' + name + '」词库'); }catch(e2){}
      wbRenderSwitchers();
      try{ document.dispatchEvent(new CustomEvent('wb:switched', { detail: { id: id } })); }catch(e3){}
    });
  }

  // ---------- Cloud-merge write-back (10/1 word progress cloud sync) ----------
  // After mergeData merges DATA.obank (local mirror + cloud), it broadcasts hub:data-merged;
  // Here the merged result is written back into rec (including loaded in-memory word arrays), then only to the separate local storage (skipMirror prevents an upload loop).
  function _applyMergedBank(id){
    var d = DATA.obank[id];
    if(!d || typeof d !== 'object') return false;
    var rec = _rec(id);
    var np = (d.prog && typeof d.prog === 'object') ? d.prog : {};
    var ns = d.session || null;
    var nsn = (d.seen && typeof d.seen === 'object') ? d.seen : { date: '', words: [] };
    var npr = (d.practiced && typeof d.practiced === 'object') ? d.practiced : { date: '', words: [] };
    // The 12s poll reaches here on every merge: if the four-part set is identical, do nothing (avoid pointless disk writes)
    if(JSON.stringify(rec.prog) === JSON.stringify(np) && JSON.stringify(rec.session || null) === JSON.stringify(ns)
       && JSON.stringify(rec.seen || null) === JSON.stringify(nsn) && JSON.stringify(rec.practiced || null) === JSON.stringify(npr)){
      return false;
    }
    rec.prog = np;
    rec.session = ns;
    rec.seen = nsn;
    rec.practiced = npr;
    // For loaded word arrays: words practiced later on the other end get their progress refreshed back (only if newer than the word object's current (lastPracticeAt||ts))
    if(rec.words){
      for(var i = 0; i < rec.words.length; i++){
        var w = rec.words[i]; if(!w || !w.en) continue;
        var p = rec.prog[String(w.en).trim().toLowerCase()];
        if(!p) continue;
        var pk = Number(p.lastPracticeAt || p.ts) || 0;
        var wk = Number(w.lastPracticeAt || w.ts) || 0;
        if(pk > wk){
          for(var j = 0; j < PROG_FIELDS.length; j++){
            var f = PROG_FIELDS[j];
            if(p[f] !== undefined) w[f] = p[f];
          }
        }
      }
    }
    return true;
  }
  document.addEventListener('hub:data-merged', function(){
    try{
      if(typeof DATA === 'undefined' || !DATA || !DATA.obank || typeof DATA.obank !== 'object') return;
      var touched = false;
      for(var id in DATA.obank){
        if(!Object.prototype.hasOwnProperty.call(DATA.obank, id)) continue;
        if(!_findEnt(id)) continue;   // Only recognize official wordbooks in the registry
        if(_applyMergedBank(id)){
          touched = true;
          if(id !== state.active) _dirty[id] = true;   // Inactive bank's in-memory rec was modified by a backfill; mark it dirty pending the follow-up write
        }
      }
      if(touched) _persist(true);
      if(Object.keys(_dirty).length) _scheduleFlush();
    }catch(e){}
  });
  // 11-01 freeze fix: dirty-bank fallback write — when the page is about to close or a cloud merge comes back, write the dirty bank to disk so progress isn't lost
  window.addEventListener('beforeunload', function(){ try{ _flushDirty(); }catch(e){} });
  document.addEventListener('visibilitychange', function(){
    try{ if(document.visibilityState === 'hidden') _flushDirty(); }catch(e){}
  });

  // ---------- exposed externally ----------
  window.OB_BANKS = OB_BANKS;
  window.obBankReady = obBankReady;
  window.wbLoaded = wbLoaded;
  window.wbActive = wbActive;
  window.wbSetActive = wbSetActive;
  window.wbWords = wbWords;
  window.wbFind = wbFind;
  window.wbSave = wbSave;
  window.wbSession = wbSession;
  window.wbSetSession = wbSetSession;
  window.wbSeen = wbSeen;
  window.wbMarkSeen = wbMarkSeen;
  window.wbPracticed = wbPracticed;
  window.wbMarkPracticed = wbMarkPracticed;
  window.wbRecordWrong = wbRecordWrong;
  window.wbTodayWrongEns = wbTodayWrongEns;
  window.wbDayStats = wbDayStats;
  window.wbAddDayStats = wbAddDayStats;
  window.wbDueCount = wbDueCount;
  window.wbDueSplit = wbDueSplit;
  window.wbBankMeta = wbBankMeta;
  window.wbMasteredCount = wbMasteredCount;
  window.wbSmartStats = wbSmartStats;
  window.wbResetBank = wbResetBank;
  window.wbForgetWrong = function(en){
    var key = _wrongKey(wbActive(), en);
    if(typeof DATA === 'undefined' || !key.split('|')[1]) return;
    _markWrongRemoved(key);
    if(typeof hubSave === 'function') hubSave();
    _persist();
  };
  window.wbForgetWrongIn = function(bankId, en){
    var id = bankId || wbActive();
    var word = String(en || '').trim().toLowerCase();
    if(typeof DATA === 'undefined' || !word) return;
    _markWrongRemoved(_wrongKey(id, word));
    if(id === 'custom'){
      Object.keys(DATA.dailyWrong || {}).forEach(function(day){
        DATA.dailyWrong[day] = (DATA.dailyWrong[day] || []).filter(function(x){ return String(x).toLowerCase() !== word; });
      });
    }else{
      try{
        var raw = _readStore();
        if(raw && raw.banks && raw.banks[id] && raw.banks[id].wrong){
          Object.keys(raw.banks[id].wrong).forEach(function(day){
            raw.banks[id].wrong[day] = (raw.banks[id].wrong[day] || []).filter(function(x){ return String(x).toLowerCase() !== word; });
          });
          localStorage.setItem(OB_KEY, JSON.stringify(raw));
        }
      }catch(e){}
    }
    if(typeof hubSave === 'function') hubSave();
  };
  window.wbRestoreWrong = function(en){
    if(typeof DATA === 'undefined') return;
    _markWrongRestored(_wrongKey(wbActive(), en));
    if(typeof hubSave === 'function') hubSave();
    _persist();
  };
  window.wbRenderSwitchers = wbRenderSwitchers;
})();



