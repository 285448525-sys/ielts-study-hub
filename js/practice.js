// =====================================================================
//  Words · Study module (v2.1) — long-term DHP strategy table (design/77; the Leitner ladder is only the initial migration value) + short-term spaced confirmation (v4 directive + v4.1 optimizations)
//  The algorithm layer strictly follows v4 of "word-memorization-module_task-instructions_A-window_2026-08-28.md".
//  v4.1 optimization list (P0+P1):
//    P0-1 promoteLongTerm changed to "compute the interval by current level first, then upgrade" → enables LEVEL_INTERVAL[0]=1 day
//    P0-2 wrong answers are re-tested on the spot (9/24 she approved changing it to "re-test until the right answer is chosen"; no longer re-test only once then re-insert after 1 item)
//    P0-3 tightened short-term gaps for hard words GAP_HARD (since 9/24: [0,1,3,6])
//    P1-1 graded penalty for "completely unknown" (errTotal +1 extra, level drops 1 more)
//    P1-2 newPerDay limits only new words (cleared!==true) — retired on 9/25 together with the "daily new-word limit" setting (she approved: only the daily study limit applies)
//    P1-3 hard-word exit threshold cleanRounds 2 → 3
//  Field adaptation: v4's word/meaning/wordId → this library's en/cn/en(id);
//           errorCount→errTotal, isHard→hardWord, isKey→keyWord;
//           shortCount/lastShortTouch/cleanRounds are newly added persistent fields.
// =====================================================================

var pq = null;            // Study session state (memory only, not persisted)
var _speakTimers = [];    // Read-aloud timer (interval between repeated readings), must be initialized before ready()
var _autoSpeakT = null;   // The single timer scheduled by auto read-aloud (MODE-DOUBLE-READ-1, 11-03)
var _autoSpeakLast = { en: '', t: 0 };   // Last auto-read word and time, used to collapse duplicate triggers

// Proficiency level 0-7 standard intervals (days): index = level
// 0→1 day 1→2 days 2→4 days 3→7 days 4→15 days 5→30 days 6→60 days 7→90 days
// Since design/77, level is only a display proxy (displayLevelFromH derived from dh); long-term intervals are determined by the DHP+SSP-MMC strategy table
var LEVEL_INTERVAL = [1, 2, 4, 7, 15, 30, 60, 90];

// Short-term (v4): pass only after several spaced successes; GAP[k] is the number of words to skip before re-inserting into the queue after a correct answer
// 9/24 she approved a convention change (originally SHORT_PASS=3 / GAP [0,2,5]): "keep the first two gaps short, the third longer, leaving time to simulate forgetting" →
//   pass only after 4 spaced correct answers; the three re-insertion gaps = skip 2 → skip 4 → skip 9 (her numbers: 2 / 3~5 / 8~10, using midpoints).
// 10/9 she approved after the exam (batch ②): changed back to "pass after 3 correct total" — wrong answers don't consume attempts (the on-the-spot re-test until correct mechanism is unchanged),
//   pass after 3 cumulative correct answers; re-insertion gaps use the first two segments of the ranges she gave on 9/24 = skip 2 → skip 4 (the original third segment "skip 9" retired along with the 4-correct system).
// 10/9 her second correction (same day): "3 correct" means **consecutive** correct answers — a wrong answer in between = interruption, progress resets to zero and recounts (must get 3 in a row again).
//   Reset happens in judge's error branch (the wrong-answer entry); choosing correctly in the re-test = the first correct of the new cycle.
var SHORT_PASS = 3;
var GAP = [0, 2, 4];         // GAP[0] is a placeholder; k=1→skip 2, k=2→skip 4; k=3=passed, no re-insertion (gapFor is only called when n<SHORT_PASS, so the index never goes out of bounds)
var GAP_HARD = [0, 1, 3];    // P0-3 hard-word tightening (same proportional tightening): k=1→skip 1, k=2→skip 3; k=3=passed
var CLEAN_TO_EXIT = 3;    // P1-3 hard-word exit threshold: remove hardWord only after 3 consecutive short-loop passes
var MAX_ATTEMPT = 15;     // Maximum attempts for a single word in one round (prevents infinite loops; if exceeded, remove it from the queue and defer to tomorrow)

// ======= design/77 long-term vocabulary scheduling switched to DHP + SSP-MMC (KDD'22 Maimemo open-source version, 2026-09-21)=======
// Parameters and structure follow maimemo/SSP-MMC (MIT) algo/main.cpp verbatim; do not change the values.
var DHP_BASE = 1.05;                 // Half-life tier base: h_i = 1.05^(i-30)
var DHP_MIN_INDEX = -30;             // Tier offset (main.cpp min_index)
var DHP_D_LIMIT = 18;                // Difficulty ceiling (main.cpp d_limit)
var DHP_D_OFFSET = 2;                // Difficulty step on wrong answer (main.cpp d_offset)
var DHP_H_MAX = Math.pow(1.05, 122); // Graduation line ≈ 414.6 days: reaching it means long-term memory achieved
var DHP_IDX_LAST = 149;              // 9/24: last "real policy" column — 150/151 are absorbing-state placeholders
                                     // (values collapse to 1~3, only ~1/3 of the 149 column: dd2 from 3→1, dd18 from 7→3).
                                     // Clamping directly to 151 would push words with "half-life 348~385 days, one more correct answer and they graduate"
                                     // back to tomorrow (valley of death). Always clamp table lookups to this column: such words get the 149-column interval,
                                     // and the next correct answer crosses DHP_H_MAX to graduate, never to be pulled back.
var DAILY_DUE_CAP = 60;              // Daily due cap (including new words): buildQueue truncates after sorting; cut words go to the head of tomorrow's queue

// ======= v7.1 three changes (approved by her 2026-09-23): cap total volume + fast lane for familiar words + difficulty rollback =======
var FAST_FIRST_MS = 3000;            // Familiar-word fast lane: first review (no lastReview), answer correctly within 3 seconds of seeing the word → initial interval starts at +3 days
var FAST_FIRST_AUDIO_MS = 5000;      // Audio questions must wait for the pronunciation to finish before answering, so the instant-answer threshold is relaxed to 5 seconds
var DHP_FAST_FIRST_DH = 14;          // Instant answer counts as "very familiar": raise dh to that value (first-pass interval goes directly +3 days without table lookup; dh=14 ensures the next round looks up 10+ days, a natural transition)
var DD_RECOVER_AFTER = 3;            // dd rollback: ≥3 consecutive reviews all correct (trailing ok streak in hist, including this one) → dd -1 per round (minimum 1), so old error words gradually return to normal intervals

// ======= design/54 playful feedback (2026-09-07)=======
// Streak threshold: every STREAK_BOOST correct answers in a row triggers one ×2 highlight; a wrong answer halves it, not resets to zero.
// streak/xp live only in pq in-memory state (reset on refresh); forbidden to write to DATA, forbidden to go through hubSave, forbidden to participate in mergeData.
const STREAK_BOOST = 10;

// ======= global practice config (independent of word bank)=======
var PC_DEFAULTS = {
  rate: 0.9,
  repeat: 1,
  intervalMs: 1800,
  batchSize: 50,          // ⚠️ Retired on 9/24 (setting deleted, code no longer reads it): questions per round is now determined by the "daily study cap". Field kept only for old-config compatibility
  newPerDay: 20,          // ⚠️ Retired on 9/25 (setting deleted, code no longer reads it): total volume now follows only the "daily study cap" dailyCap. Field kept only for old-config compatibility
  dailyCap: 0,            // 9/24 daily study cap (0=unlimited): homepage "Today's Study" displays by it, and studying stops once reached (no further round started)
  shuffle: true,
  autoNext: true,
  autoNextDelay: 1000,
  autoPlay: true,
  showCn: false,
  showEn: 0,              // 0=do not show 1=show on wrong answer 2=always show
  /* visual=see word, choose meaning (default, everything as before) / audio=listen and choose meaning (prompt hidden, listen first, then choose the definition)
     / dictation=dictation (WD-DICT-TYPE-1 · 11-01 she ordered: delete mixed, keep only three modes;
       dictation changed to the typing type — listen and type the word, per-key sound effects + correct/wrong feedback sounds, judging still goes through judge)
     / self=self-assessment three levels (WORDBOOK-UX-1 11-10: after flipping the card, self-assess Know / A bit stuck / Don't know at all,
       the three levels map to the existing correct/uncertain/unknown scheduling, no second judging system is created).
     mixed has been deleted: old data / dirty cloud-sync values fall outside the whitelist and automatically fall back to visual. */
  questionMode: 'visual',
  optCount: 4,
  wrongHoldMs: 2500,
  fxFeedback: true,       // design/54: streak and feedback layer toggle (settings modal "Streak & Feedback")
  // WORDBOOK-UX-1 (mockup she approved on 11-10): three new config items, all default to existing behavior, no overturning of the old conventions
  showIpa: true,          // Show phonetic transcription below the word on study cards (turning it off hides only the phonetic text, the speaker button stays)
  newReviewRatio: '5:5',  // New words : review ratio (3:7 / 5:5 / 6:4), 5:5 is the mockup default
  selfGrades: true,       // Self-assessment three-level mode available (new fourth questionMode='self')
  // Vocabulary module redesign: all new settings-page values go into practiceCfg; cross-device sync continues to use the entire practiceCfg in the whitelist
  dailyReviewCap: 0,
  studyOrder: 'freq',
  passStandard: 2,
  reviewIntensity: 'normal',
  accent: 'us',
  hintMode: 'both',
  autoReplay: true,
  wrongAuto: true,
  vibrate: true,
  remindAt: '20:00'
};
function pc(){
  if(!DATA.settings || typeof DATA.settings !== 'object') DATA.settings = {};
  if(!DATA.settings.practiceCfg || typeof DATA.settings.practiceCfg !== 'object') DATA.settings.practiceCfg = {};
  const raw = DATA.settings.practiceCfg;
  const c = Object.assign({}, PC_DEFAULTS, raw);
  const clampNum = (v, min, max, def) => {
    const n = (typeof v === 'number' && !isNaN(v)) ? v : (typeof v === 'string' ? parseFloat(v) : NaN);
    return (isNaN(n) || n < min || (max !== null && n > max)) ? def : n;
  };
  c.rate = clampNum(c.rate, 0.1, 3, PC_DEFAULTS.rate);
  c.repeat = clampNum(c.repeat, 1, 20, PC_DEFAULTS.repeat);
  c.intervalMs = clampNum(c.intervalMs, 100, 60000, PC_DEFAULTS.intervalMs);
  c.batchSize = (typeof c.batchSize === 'number' && !isNaN(c.batchSize)) ? c.batchSize : (typeof c.batchSize === 'string' ? parseInt(c.batchSize, 10) : PC_DEFAULTS.batchSize);
  if(isNaN(c.batchSize)) c.batchSize = PC_DEFAULTS.batchSize;
  if(!(c.batchSize === -1 || (c.batchSize >= 1 && c.batchSize <= 500))) c.batchSize = PC_DEFAULTS.batchSize;   // -1=all; 1~500 free input, anything else falls back to the default
  // newPerDay retired (9/25): field kept only for old-config compatibility, clamping and reading both removed
  c.dailyCap = (typeof c.dailyCap === 'number' && !isNaN(c.dailyCap)) ? c.dailyCap : (typeof c.dailyCap === 'string' ? parseInt(c.dailyCap, 10) : PC_DEFAULTS.dailyCap);
  if(isNaN(c.dailyCap)) c.dailyCap = PC_DEFAULTS.dailyCap;
  if(!(c.dailyCap >= 0 && c.dailyCap <= 999)) c.dailyCap = PC_DEFAULTS.dailyCap;       // 0=unlimited; 0~999 free input
  c.shuffle = !!c.shuffle;
  c.autoNext = !!c.autoNext;
  c.autoNextDelay = clampNum(c.autoNextDelay, 100, 30000, PC_DEFAULTS.autoNextDelay);
  c.autoPlay = !!c.autoPlay;
  c.showCn = !!c.showCn;
  c.showEn = clampNum(c.showEn, 0, 2, PC_DEFAULTS.showEn);
  c.questionMode = (['visual','audio','dictation','self'].indexOf(c.questionMode) !== -1) ? c.questionMode : PC_DEFAULTS.questionMode;   // mixed deleted: old values / dirty cloud-sync values fall back to visual; self=WORDBOOK-UX-1 self-assessment three levels
  c.optCount = clampNum(c.optCount, 2, 10, PC_DEFAULTS.optCount);
  c.wrongHoldMs = clampNum(c.wrongHoldMs, 1000, 5000, PC_DEFAULTS.wrongHoldMs);
  c.fxFeedback = !!c.fxFeedback;
  c.showIpa = (c.showIpa !== false);   // Shown by default (keeps current behavior when an old config lacks this field), only an explicit false turns it off
  c.newReviewRatio = (['3:7','5:5','6:4','7:3'].indexOf(c.newReviewRatio) !== -1) ? c.newReviewRatio : PC_DEFAULTS.newReviewRatio;
  c.selfGrades = !!c.selfGrades;
  c.dailyReviewCap = clampNum(c.dailyReviewCap, 0, 999, PC_DEFAULTS.dailyReviewCap);
  c.studyOrder = (['freq','random','book'].indexOf(c.studyOrder) !== -1) ? c.studyOrder : PC_DEFAULTS.studyOrder;
  c.passStandard = clampNum(c.passStandard, 1, 3, PC_DEFAULTS.passStandard);
  c.reviewIntensity = (['easy','normal','hard'].indexOf(c.reviewIntensity) !== -1) ? c.reviewIntensity : PC_DEFAULTS.reviewIntensity;
  c.accent = (c.accent === 'uk') ? 'uk' : 'us';
  c.hintMode = (['both','ipa','none'].indexOf(c.hintMode) !== -1) ? c.hintMode : PC_DEFAULTS.hintMode;
  c.autoReplay = c.autoReplay !== false;
  c.wrongAuto = c.wrongAuto !== false;
  c.vibrate = c.vibrate !== false;
  c.remindAt = (['20:00','07:30','12:30','off'].indexOf(c.remindAt) !== -1) ? c.remindAt : PC_DEFAULTS.remindAt;
  if(!raw.hintMode){ c.hintMode = c.showIpa ? (c.showCn ? 'both' : 'ipa') : 'none'; }
  return c;
}
function pcSave(obj){
  if(!DATA.settings || typeof DATA.settings !== 'object') DATA.settings = {};
  const _before = DATA.settings.practiceCfg;
  DATA.settings.practiceCfg = Object.assign(pc(), obj);
  // 9/26: practiceCfg has been included in cross-device sync (SYNC_SETTINGS_FIELDS), merge uses newer _fieldTs wins.
  // pcSave does not go through settings.js's _set(), so nobody stamps it → when both sides' timestamps are 0, mergeData will
  // take the "same timestamp, take cloud" branch, and the locally just-changed "daily study cap" is overwritten on the spot by the old cloud value.
  if(JSON.stringify(_before) !== JSON.stringify(DATA.settings.practiceCfg)){
    DATA.settings._fieldTs = DATA.settings._fieldTs || {};
    DATA.settings._fieldTs.practiceCfg = Date.now();
  }
  hubSave();
  // 9/25: changing "daily study cap" takes effect immediately (target count, remaining quota, completion card status all recalculated by the new cap)
  if(obj && Object.prototype.hasOwnProperty.call(obj, 'dailyCap')){
    try{ onDailyCapChanged(); }catch(e){}
  }
  try{ wbOptEvent('word_setting_change', { keys: Object.keys(obj || {}) }); }catch(e){}
}

/* Study-card polish · read-only derived layer and today's snapshot.
   Does not modify word entries, does not write to the store, does not take part in cloud sync; custom words read the word object, official words read the progress mirror, smart mode reads by the word's actual owner. */
function wbProgOf(word){
  var w = word || {};
  var bankId = (typeof wbActive === 'function') ? wbActive() : 'custom';
  if(bankId === 'custom' || bankId === 'smart'){
    return {
      level: Number(w.level) || 0,
      nextReview: w.nextReview || '',
      lastReview: w.lastReview || '',
      errTotal: Number(w.errTotal != null ? w.errTotal : (w.mcLapses || 0)) || 0,
      cleared: w.cleared === true,
      hardWord: w.hardWord === true,
      keyWord: w.keyWord === true,
      hist: Array.isArray(w.hist) ? w.hist : [],
      lastPracticeAt: Number(w.lastPracticeAt) || 0
    };
  }
  var p = null;
  try{
    var banks = (window.__OB && window.__OB.banks) ? window.__OB.banks : {};
    var rec = banks[bankId] || {};
    p = (rec.prog || {})[String(w.en || '').trim().toLowerCase()] || null;
  }catch(e){ p = null; }
  p = p || {};
  return {
    level: Number(p.level) || 0,
    nextReview: p.nextReview || '',
    lastReview: p.lastReview || '',
    errTotal: Number(p.errTotal != null ? p.errTotal : (p.mcLapses || 0)) || 0,
    cleared: p.cleared === true,
    hardWord: p.hardWord === true,
    keyWord: p.keyWord === true,
    hist: Array.isArray(p.hist) ? p.hist : [],
    lastPracticeAt: Number(p.lastPracticeAt) || 0
  };
}
function wbWordDerived(word, today){
  var t = today || todayKey();
  var p = wbProgOf(word);
  var nr = toDateKey(p.nextReview);
  var overdueDays = nr && nr < t ? daysBetween(nr, t) : 0;
  var lastWrong = 0;
  for(var i = p.hist.length - 1; i >= 0; i--){
    var h = p.hist[i];
    if(h && (h.r === 'wrong' || h.r === 'unknown')){ lastWrong = Math.max(0, daysBetween(h.d || t, t)); break; }
  }
  var weakScore = p.errTotal * 3 + (p.hardWord ? 4 : 0) + (p.keyWord ? 2 : 0) +
    Math.min(7, overdueDays) + (lastWrong <= 7 && lastWrong >= 0 ? 3 : 0);
  return {
    due: !nr || nr <= t,
    overdue: !!nr && nr < t,
    overdueDays: overdueDays,
    err: p.errTotal > 0,
    mastered: p.cleared && p.level >= 5,
    learning: (p.level || 0) > 0 && !(p.cleared && p.level >= 5),
    weak: p.errTotal >= 2 || p.hardWord || overdueDays >= 3,
    weakScore: weakScore
  };
}
function wbTodaySnapshot(opts){
  var t = (opts && opts.today) || todayKey();
  var list = (typeof wbWords === 'function') ? (wbWords() || []) : [];
  var wrongEns = [];
  try{ wrongEns = (typeof wbTodayWrongEns === 'function') ? (wbTodayWrongEns() || []) : []; }catch(e){ wrongEns = []; }
  var wrongSet = {};
  wrongEns.forEach(function(en){ wrongSet[String(en || '').trim().toLowerCase()] = true; });
  var snap = {
    date: t, bank: (typeof wbActive === 'function') ? wbActive() : 'custom',
    total: 0, due: 0, overdue: 0, newCount: 0, reviewCount: 0,
    wrong: wrongEns.length, weak: 0, learnedToday: 0,
    mastered: 0, learning: 0, weakWords: []
  };
  var startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  list.forEach(function(w){
    if(!w || typeof w.en !== 'string' || !w.en.trim()) return;
    snap.total++;
    var p = wbProgOf(w);
    var d = wbWordDerived(w, t);
    if(d.due){ snap.due++; (p.level >= 1 ? snap.reviewCount++ : snap.newCount++); }
    if(d.overdue) snap.overdue++;
    if(d.mastered) snap.mastered++;
    else if(d.learning) snap.learning++;
    if(p.lastPracticeAt && new Date(p.lastPracticeAt) >= startOfDay) snap.learnedToday++;
    var key = String(w.en).trim().toLowerCase();
    if(wrongSet[key] || d.weak){
      snap.weakWords.push({ en: w.en, cn: w.cn || '', score: wrongSet[key] ? d.weakScore + 5 : d.weakScore });
    }
  });
  snap.weakWords.sort(function(a, b){ return (b.score || 0) - (a.score || 0); });
  snap.weak = snap.weakWords.length;
  return snap;
}
function wbStreakDays(){
  var days = {};
  try{
    var practiced = (typeof wbPracticed === 'function') ? wbPracticed() : null;
    if(practiced && practiced.date && Array.isArray(practiced.words) && practiced.words.length) days[practiced.date] = true;
    var stats = (typeof wbDayStats === 'function') ? wbDayStats() : null;
    if(stats && stats.date && (Number(stats.words) > 0)) days[stats.date] = true;
    (DATA.sessions || []).forEach(function(s){
      if(s && s.date && (s.moduleId === 'vocab' || /背单词/.test(s.moduleName || '')) && (Number(s.durationSec) > 0)) days[s.date] = true;
    });
  }catch(e){}
  var d = new Date(); d.setHours(0, 0, 0, 0);
  var today = todayKey();
  if(!days[today]) d.setDate(d.getDate() - 1);
  var n = 0;
  for(var i = 0; i < 400; i++){
    var key = [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0')
    ].join('-');
    if(!days[key]) break;
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

/* Local observation for the study module: records only current in-page memory, to help check on this machine "which path the user took".
   Does not write word entries, does not write to cloud, does not write to local storage, and does not take part in any study-state decision. */
window.__WB_OPT_EVENTS = window.__WB_OPT_EVENTS || [];
function wbOptEvent(type, detail){
  try{
    if(!window.__WB_OPT_EVENTS) window.__WB_OPT_EVENTS = [];
    window.__WB_OPT_EVENTS.push({ at: Date.now(), type: String(type), detail: detail || {} });
    if(window.__WB_OPT_EVENTS.length > 200) window.__WB_OPT_EVENTS.splice(0, window.__WB_OPT_EVENTS.length - 200);
  }catch(e){}
}
function wbOptModuleEnter(){
  if(window.__WB_OPT_ENTERED) return;
  window.__WB_OPT_ENTERED = true;
  wbOptEvent('word_module_enter', { bank: (typeof wbActive === 'function') ? wbActive() : 'custom' });
}

function renderStudyToday(){
  if(typeof wbTodaySnapshot !== 'function') return;
  try{
    var snap = wbTodaySnapshot();
    var cap = Number(pc().dailyCap) || 0;
    var done = practicedCount() || 0;
    var left = cap > 0 ? Math.max(0, cap - done) : snap.due;
    var set = function(id, val){ var el = document.getElementById(id); if(el) el.textContent = String(val); };
    set('wdLeft', left);
    set('wdDone', done);
    set('wdGoal', cap > 0 ? cap : '不限');
    var bar = document.getElementById('wdBar');
    if(bar) bar.style.width = (cap > 0 ? Math.min(100, done / cap * 100) : (done > 0 ? 3 : 0)) + '%';
    set('wdPct', cap > 0 ? Math.round(Math.min(100, done / cap * 100)) + '%' : (done > 0 ? '已开始' : '0%'));
    var heroPct = cap > 0 ? Math.min(100, Math.round(done / cap * 100)) : (done > 0 ? 3 : 0);
    var ring = document.getElementById('wbHeroRing');
    if(ring) ring.style.setProperty('--p', String(heroPct));
    set('wbHeroPct', cap > 0 ? heroPct + '%' : (done > 0 ? '已开始' : '0%'));
    set('wbHeroEta', left > 0 ? '今日还剩 ' + left + ' 个' : '今天已完成');
    set('wbStudyPct', snap.total ? Math.round(snap.mastered * 100 / snap.total) + '%' : '0%');
    set('wbStudyCount', '已掌握 ' + snap.mastered + ' / ' + snap.total);
    set('wbStudyM', snap.mastered);
    set('wbStudyL', snap.learning);
    set('wbStudyN', Math.max(0, snap.total - snap.mastered - snap.learning));
    var weakBtn = document.getElementById('wbWeakBtn');
    if(weakBtn){
      weakBtn.hidden = !(snap.weak > 0);
      set('wbWeakN', snap.weak);
    }
    if(snap.total === 0){
      var empty = document.getElementById('wdEmptyState');
      var card = document.querySelector('#preStart .wv-new-study');
      if(empty) empty.hidden = false;
      if(card) card.hidden = true;
      return;
    }
    var empty2 = document.getElementById('wdEmptyState');
    var card2 = document.querySelector('#preStart .wv-new-study');
    if(empty2) empty2.hidden = true;
    if(card2) card2.hidden = false;
  }catch(e){ console.warn('[wordopt] renderStudyToday failed', e); }
}

function bindStudyTodayActions(){
  var startBtn = document.getElementById('wdStartBtn');
  if(startBtn && !startBtn.__wbBound){
    startBtn.__wbBound = true;
    startBtn.addEventListener('click', function(){ pq = null; wbOptEvent('word_start_today', { mode: pc().questionMode }); autoStartSeeWord(); });
  }
  var weakBtn = document.getElementById('wbWeakBtn');
  if(weakBtn && !weakBtn.__wbBound){
    weakBtn.__wbBound = true;
    weakBtn.addEventListener('click', function(){
      var list = wbTodaySnapshot().weakWords || [];
      var ens = list.map(function(x){ return String(x.en || '').trim().toLowerCase(); }).filter(Boolean);
      if(ens.length < 2){
        if(typeof toast === 'function') toast('弱词满 2 个后可集中练');
        return;
      }
      wbOptEvent('word_weak_entry', { count: ens.length });
      if(typeof startSessionFromPool === 'function') startSessionFromPool(ens);
    });
  }
  var modes = document.getElementById('wbStudyModes');
  if(modes && !modes.__wbBound){
    modes.__wbBound = true;
    var opts = [
      { v:'visual', t:'看词选义' },
      { v:'audio', t:'听音选义' },
      { v:'dictation', t:'听写' },
      { v:'self', t:'自评三档' }
    ];
    modes.innerHTML = opts.map(function(o){
      return '<button type="button" data-wb-mode="' + o.v + '">' + o.t + '</button>';
    }).join('');
    modes.addEventListener('click', function(e){
      var b = e.target && e.target.closest ? e.target.closest('[data-wb-mode]') : null;
      if(!b) return;
      pcSave({ questionMode: b.getAttribute('data-wb-mode') });
      var c = pc();
      Array.prototype.forEach.call(modes.querySelectorAll('[data-wb-mode]'), function(x){
        x.classList.toggle('active', x.getAttribute('data-wb-mode') === c.questionMode);
      });
    });
  }
  if(modes){
    var c = pc();
    Array.prototype.forEach.call(modes.querySelectorAll('[data-wb-mode]'), function(x){
      x.classList.toggle('active', x.getAttribute('data-wb-mode') === c.questionMode);
    });
  }
}

/* ======= Practiced today (9/25 fix): record one per answer, no longer wait for the whole round to end =======
   Old convention = wbDayStats().totalWords, written back only in finishPractice → after studying dozens of words then changing settings/refreshing,
   "studied" was counted as 0 and the cap change was wasted (her 9/25 test: 400, studied dozens, changed to 300, target became 300 but studied reset to zero).
   New convention: in-memory Set records in real time (added on every answer), throttled persistence (15 words or 30s), one extra flush before leaving the page. */
let _practicedSet = null;          // Unique words answered today (lowercase en)
let _practicedDirty = 0;
let _practicedFlushAt = 0;
let _practicedBank = null;         // 9/26: which word bank this cache belongs to (custom / awl …) — must be invalidated when switching banks
function practicedSet(){
  // 9/26 fix: cache not invalidated after switching word banks → the new bank reuses the old bank's "studied today",
  // and the "daily study cap" is calculated with the wrong bank's numbers (e.g. custom studied 5, switch to AWL and only 5 more allowed). Cache is isolated per bank.
  const _a = (typeof wbActive === 'function') ? wbActive() : 'custom';
  if(_practicedSet && _practicedBank === _a) return _practicedSet;
  _practicedBank = _a;
  _practicedSet = new Set();
  try{
    const rec = (typeof wbPracticed === 'function') ? wbPracticed() : null;
    (rec && rec.words ? rec.words : []).forEach(k => { if(k) _practicedSet.add(String(k)); });
  }catch(e){}
  return _practicedSet;
}
function practicedCount(){ return practicedSet().size; }
function markPracticed(en){
  const k = String(en == null ? '' : en).trim().toLowerCase();
  if(!k) return;
  const s = practicedSet();
  if(s.has(k)) return;
  s.add(k);
  _practicedDirty++;
  const now = Date.now();
  if(_practicedDirty >= 15 || (now - _practicedFlushAt) > 30000) flushPracticed();
}
function flushPracticed(){
  if(!_practicedSet || _practicedSet.size === 0) return;
  try{
    if(typeof wbMarkPracticed === 'function') wbMarkPracticed(Array.from(_practicedSet));
    _practicedDirty = 0;
    _practicedFlushAt = Date.now();
  }catch(e){}
}
// 9/26: called when switching word banks — first persist by the old bank (the hook already does this, this is a safety net), then invalidate the cache and re-read
function resetPracticedCache(){
  try{ if(_practicedSet && _practicedSet.size) flushPracticed(); }catch(e){}
  _practicedSet = null; _practicedDirty = 0; _practicedFlushAt = 0; _practicedBank = null;
}
// 9/26: wordbank.js wbSetActive calls this hook **before** actually switching word banks (routes the persistence by the old bank, avoiding writing to the wrong bank)
window.__onBeforeWbSwitch = function(){ try{ flushPracticed(); }catch(e){} };

/* 9/24: today's remaining quota = daily study cap − studied today. Returns null = unlimited (keeps the old "60 per round" convention).
   9/25: studied now reads practiced (real time); after changing the cap, recalculates immediately as "studied unchanged, only check the new cap". */
function dailyQuotaLeft(){
  const cap = Number(pc().dailyCap) || 0;
  if(cap <= 0) return null;
  return Math.max(0, cap - practicedCount());
}

/* 9/25: changing "daily study cap" takes effect immediately (no hard refresh needed).
   Studied count unchanged, re-judged only by the new cap: if previously stopped at the "today's goal complete" card and there is quota again now → restart asking questions directly;
   if currently answering, leave the queue untouched, only notify the new convention (studied N / new cap M). */
function onDailyCapChanged(){
  try{ flushPracticed(); }catch(e){}
  const cap = Number(pc().dailyCap) || 0;
  const done = practicedCount();
  const onDoneCard = !!window.__quotaDoneShown;
  if(onDoneCard && (cap <= 0 || done < cap)){
    window.__quotaDoneShown = false;
    try{ pq = null; autoStartSeeWord(); }catch(e){}
    toast('上限已调整为 ' + (cap <= 0 ? '不限' : cap) + '，今天已背 ' + done + ' 个，继续背');
    return;
  }
  if(onDoneCard){ toast('今天已背 ' + done + ' 个，新上限 ' + cap + ' 仍是背满状态'); return; }
  toast('今日已背 ' + done + ' 个 · 每日上限 ' + (cap <= 0 ? '不限' : cap));
}

// ======= Word / word-bank tab switching (each keeps its own independent state)=======
/* 🔴 10-23 2-1d batch B follow-up: top-bar "Words" second-level landing (?sub=study|bank).
   Desktop has removed the in-page .word-tabs; the split entry is now taken over by the top-bar second level; on mobile the top bar is hidden and the pill tabs remain.
   Read-only params → call the existing switchWordTab, do not create separate switching logic. Must be deferred until after the ready sync block finishes
   (later initialization such as autoStartSeeWord would otherwise overwrite the split back to "Study"). */
/* WORDBOOK-HOME-1 (11-06): the top-bar "Words" second level ("Study/Word Bank") has been removed (requested by her 11-06),
   clicking this tab lands directly on the new bookshelf. Only an explicit ?sub=study or an entry with ?autostart=1 enters study mode. */
setTimeout(function(){
  try{
    /* 11-17: deep links / in-page tab switching take priority. wb-tabs first lands on the target split by #wb=xxx,
       this used to call show('study') unconditionally, then 300ms later pulled wrong words / data / wordbooks back to study.
       Preserve "user manually switched away" and "URL-specified non-default split"; only switch to study when it really should land there. */
    var _hash = '';
    try{
      var _m = /(?:^#|&)wb=([a-z]+)/.exec(location.hash || '');
      _hash = _m ? _m[1] : '';
    }catch(e){}
    if(_hash && _hash !== 'study'){
      if(window.__wbTabs && typeof window.__wbTabs.show === 'function') window.__wbTabs.show(_hash, {silent:true});
      else if(_hash === 'books') switchWordTab('bank', false);
      return;
    }
    if(window.__wbCur && window.__wbCur !== 'study') return;
    var _st = (typeof tbSubPending === 'function') ? tbSubPending('practice') : '';
    var _auto = /[?&]autostart=1/.test(location.search);
    if(_st === 'study' || _auto) switchWordTab('study');
    else if(window.__wbTabs && typeof window.__wbTabs.show === 'function') window.__wbTabs.show('study', {silent:true});
    else switchWordTab('study', false);
  }catch(e){}
}, 300);

function switchWordTab(tab, startPractice){
  const study = document.getElementById('studyView');
  const bank  = document.getElementById('bankView');
  if(!study || !bank) return;
  document.querySelectorAll('.wtab').forEach(b => b.classList.toggle('active', b.dataset.wtab === tab));
  if(tab === 'bank'){
    study.hidden = true;  study.style.display = 'none';
    bank.hidden = false;  bank.style.display = '';
    if(window.renderWords) renderWords();   // Word bank independent refresh
  } else {
    bank.hidden = true;   bank.style.display = 'none';
    study.hidden = false; study.style.display = '';
    if(startPractice !== false && (!pq || !pq.queue || pq.queue.length === 0 || !$('#practiceBody').innerHTML.trim())){
      autoStartSeeWord();
    }
  }
  /* 10-24 RV-1: the entire bindWBackBank() function added in P-3 v2 has been removed (she said "roll back to the original look" at 01:1x).
      It bound the "← Back to word bank" button in the top status strip; once the whole status strip was removed, that button no longer existed.
      The entry back to the word bank is still the "Word Bank" tab on the page — i.e. the way it was before P-3 v2.
      ⚠️ Surgical removal, not a whole-commit revert: the 1-1 search card and login guide bar in the same commit must stay. */

/* 🔴 10/6 01:55 switching tabs also needs to scroll back to top: these two views share the same scroll container (main.container),
      after scrolling to the bottom in the word bank then switching back to "Study", scrollTop is preserved as-is → the two tabs at the top are pushed out of the viewport.
      After switching, decide whether scrolling is allowed based on the new content height. */
  hubResetPageScroll();
  hubFitPageScroll();
}

// ======= v4 algorithm: word field migration / weak persistence / long-term upgrade & downgrade / queue =======

// Migrate old mc* fields or bare words to v1.2 fields (idempotent: skip if already migrated). Adds shortCount/lastShortTouch/cleanRounds.
function ensureWordV12(w){
  if(!w) return w;
  // Old words missing an id (early versions / old snapshots from a cloud merge) must be patched in place:
  // The word-bank page's delete button data-del and checkbox data-check both go by id → without an id all old words share one
  // "undefined" key, showing up as "check one, check them all / clicking delete does nothing". Idempotent: leave existing ids alone.
  if(w.id == null || w.id === '') w.id = (typeof uid === 'function') ? uid() : ('w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7));
  // design/77 DHP migration: only add dh/dd fields, do not recalculate nextReview, do not change the current level — zero experience discontinuity on switch day.
  // For words with review history dh0 = LEVEL_INTERVAL[level] (the current system considers the word able to sustain this interval); no-history new words use the initial formula.
  // Placed before both return paths → covers both paths; idempotent (skip if dh exists).
  if(w.dh == null){
    const d0 = Math.min(12, Math.max(1, 2 + (w.errTotal || 0) + (w.hardWord ? 3 : 0) + (w.keyWord ? 1 : 0)));
    w.dd = (w.dd != null) ? w.dd : d0;
    w.dh = (w.dh != null) ? w.dh : (w.level != null ? LEVEL_INTERVAL[Math.min(7, w.level || 0)] : dhpStartH(w.dd));
  }
  // 9/24: lastReview is a write point added only in design/77 (9/21) — all old words promoted before 9/21 lack this field.
  // Without it → dhpRecallP always returns null → every correct answer goes through the "first review" branch (p==null), dh is reset back to dhpStartH(dd)
  // (1~3.6 days), wiping all migrated dh values (up to 90); the policy table gives only 1 day for any dd in the dh<4 range → a correct answer is wasted,
  // and everything comes back the next day. Her 9/24 test: 615 of 617 words answered correctly, 295 were still scheduled for tomorrow.
  // Add a baseline for "already practiced old words": prefer the last entry's date in hist, otherwise go back round(dh) days from nextReview.
  // ⚠️ True new words with cleared!==true (never practiced) are not patched — going through the first branch is by design (consolidate once the next day, jump to 5 days after a correct answer).
  if(w.lastReview == null && w.cleared === true){
    const _lr = (Array.isArray(w.hist) && w.hist.length) ? (w.hist[w.hist.length - 1].d || null) : null;
    w.lastReview = _lr || (w.nextReview ? addDays(w.nextReview, -Math.max(1, Math.round(w.dh))) : null);
  }
  if(w.level != null && w.nextReview != null){
    if(w.cleared == null) w.cleared = !!w.lastReview;  // Already-learned words default to "meeting the standard" (one correct review passes); new words require 3 spaced repetitions
    if(w.shortCount == null) w.shortCount = 0;
    if(w.lastShortTouch == null) w.lastShortTouch = null;
    if(w.cleanRounds == null) w.cleanRounds = 0;
    if(w.ipa == null) w.ipa = '';
    if(w.pos == null) w.pos = '';
    if(w.hist == null) w.hist = [];   // design/59: answer history (scheduling event history)
    return w;
  }
  let level = 0;
  if(w.mcInterval != null){
    let best = 0, bestDiff = 1e9;
    for(let L = 0; L < LEVEL_INTERVAL.length; L++){
      const d = Math.abs(LEVEL_INTERVAL[L] - w.mcInterval);
      if(d < bestDiff){ bestDiff = d; best = L; }
    }
    level = best;
  }
  w.level = (w.level != null) ? w.level : level;
  w.nextReview = (w.nextReview != null) ? toDateKey(w.nextReview) : toDateKey(w.mcDue || todayKey());
  w.errTotal   = (w.errTotal   != null) ? w.errTotal   : (w.mcLapses || 0);
  w.errStreak  = (w.errStreak  != null) ? w.errStreak  : 0;
  w.hardWord   = (w.hardWord   != null) ? !!w.hardWord  : false;
  w.okStreak   = (w.okStreak   != null) ? w.okStreak   : (w.mcStreak || 0);
  w.lastReview = (w.lastReview != null) ? toDateKey(w.lastReview) : toDateKey(w.mcLast || null);
  w.keyWord    = (w.keyWord    != null) ? !!w.keyWord   : false;
  w.cleared       = (w.cleared       != null) ? !!w.cleared       : false;
  w.shortCount    = (w.shortCount    != null) ? w.shortCount    : 0;
  w.lastShortTouch = (w.lastShortTouch != null) ? w.lastShortTouch : null;
  w.cleanRounds   = (w.cleanRounds   != null) ? w.cleanRounds   : 0;
  w.hist = (w.hist != null && Array.isArray(w.hist)) ? w.hist : [];   // design/59
  return w;
}

// ── design/77 DHP function group (applyOverdue overdue downgrade retired: overdue is naturally expressed by p decay, no separate penalty)──
// p is always clamped to [0.01,0.99] before entering the formula: prevents (1-p)→0 so correct answers stop increasing, and ^-0.227 exploding on wrong answers (scheme §2/§8)
function clampP(p){
  if(typeof p !== 'number' || isNaN(p)) return 0.01;
  return Math.min(0.99, Math.max(0.01, p));
}
// Initial half-life for new words (verbatim main.cpp cal_start_halflife)
function dhpStartH(d){
  return -1 / Math.log2(Math.max(0.925 - 0.05 * d, 0.025));
}
// Current recall probability p = 2^(−Δt/dh): no dh or no lastReview (never reviewed) → null (sorted to the bottom of question order)
function dhpRecallP(w, today){
  if(w.dh == null || !w.lastReview) return null;
  return clampP(Math.pow(2, -daysBetween(w.lastReview, today) / w.dh));
}
// Half-life after a correct answer (= "Know"; verbatim main.cpp recall=1 branch, dd unchanged)
function dhpAfterRecall(h, d, p){
  return h * (1 + Math.exp(3.81) * Math.pow(d, -0.534) * Math.pow(h, -0.127) * Math.pow(1 - p, 0.97));
}
// Half-life after a wrong answer (= "Fuzzy/Don't know", computed with the old dd; verbatim main.cpp recall=0 branch)
function dhpAfterForget(h, d, p){
  return Math.exp(-0.041) * Math.pow(d, -0.041) * Math.pow(h, 0.377) * Math.pow(1 - p, -0.227);
}
// Half-life → tier index (verbatim main.cpp cal_halflife_index; upper clamping is done at table lookup)
function dhpHIndex(h){
  if(!(h > 0)) return 0;
  return Math.max(Math.round(Math.log(h) / Math.log(DHP_BASE)) - DHP_MIN_INDEX, 0);
}
// Policy table interval lookup: if the table is not loaded, fall back to the old LEVEL_INTERVAL convention + warn, never allow a blank screen (scheme §6)
function dhpPolicyInterval(d, h){
  if(typeof DHP_POLICY === 'undefined' || !DHP_POLICY){
    console.warn('[dhp] 策略表未加载，回退 LEVEL_INTERVAL 口径');
    return LEVEL_INTERVAL[Math.min(7, displayLevelFromH(h))] || 1;
  }
  const row = DHP_POLICY[String(Math.min(DHP_D_LIMIT, Math.max(1, Math.round(Number(d) || 1))))] || DHP_POLICY['1'];
  const v = row ? row[Math.min(DHP_IDX_LAST, Math.max(0, dhpHIndex(h)))] : null;
  return (v >= 1) ? v : (LEVEL_INTERVAL[Math.min(7, displayLevelFromH(h))] || 1);
}
// level kept as a display proxy: the largest L satisfying LEVEL_INTERVAL[L] ≤ dh (word-bank page Lv badge/filter/stats bar unchanged)
function displayLevelFromH(h){
  let L = 0;
  for(let i = 0; i < LEVEL_INTERVAL.length; i++){ if(h >= LEVEL_INTERVAL[i]) L = i; }
  return L;
}

// Long-term promotion (v4 §3.3 promoteLongTerm): only called when all 3 short-loop passes are correct
// P0-1: changed to "calculate the interval by current level first, then promote", so level0 new words' first review = 1 day (no longer skipping LEVEL_INTERVAL[0])
function promoteLongTerm(w, today, opts){
  w.lastPracticeAt = Date.now();   // design/84: last practice time — tie-breaker field for "last practitioner wins" in same-generation cloud merge
  w.hist = (Array.isArray(w.hist) ? w.hist : []); w.hist.push({ d: today, r: 'ok' });
  if(w.hist.length > 20) w.hist = w.hist.slice(-20);   // design/59: truncated to the most recent 20 entries (judge branch already persists explicitly, forbidden to add hubSave here)
  // design/77: correct choice = "Know" → DHP memory strengthening (dd unchanged); interval from the KDD'22 policy table; level=display proxy
  const p = dhpRecallP(w, today);                            // Compute p with the old dh/lastReview, must take it before overwriting
  w.dd = (w.dd != null) ? w.dd : 3;
  // v7.1 familiar-word fast lane: first review (p==null ⇒ never practiced) and instant answer → raise dh to the "very familiar" tier, table lookup starts at initial +3 days (approved by her 9/23)
  const _fastFirst = (p == null) && !!(opts && opts.fast);
  w.dh = (p == null)
    ? (_fastFirst ? Math.max(dhpStartH(w.dd), DHP_FAST_FIRST_DH) : dhpStartH(w.dd))
    : dhpAfterRecall(w.dh, w.dd, p);
  // v7.1 dd rollback: ≥DD_RECOVER_AFTER consecutive reviews all correct (hist already includes this ok, take the trailing streak count) → dd -1 per round (minimum 1).
  // dd transition order: dh strengthening computed with the old dd (main.cpp semantics), dd rollback happens after dh and before the interval table lookup → this round's interval immediately enjoys the new dd
  if(p != null && w.dd > 1){
    let _oks = 0;
    for(let i = w.hist.length - 1; i >= 0; i--){ if(w.hist[i] && w.hist[i].r === 'ok') _oks++; else break; }
    if(_oks >= DD_RECOVER_AFTER) w.dd = w.dd - 1;
  }
  w.lastReview = today;                                      // New write point: baseline for the next p
  if(w.dh >= DHP_H_MAX){                                     // Graduation line: long-term memory achieved, exit the long-term queue
    w.cleared = true;
    w.level = 7;
    w.nextReview = addDays(today, 180);
  } else {
    // v7.1 familiar-word fast lane: first-pass instant answer skips table lookup (the policy table has no stable "+3 days" tier for common dd: dd=3 row has a non-monotonic dip, dd=2 row jumps 2 straight to 4),
    // directly schedule a +3 days start; dh=DHP_FAST_FIRST_DH already ensures the next round after p decay gets a larger interval via table lookup, a natural transition
    w.nextReview = _fastFirst ? addDays(today, 3) : addDays(today, Math.max(1, dhpPolicyInterval(w.dd, w.dh)));
    w.level = displayLevelFromH(w.dh);
    w.cleared = true;
  }
  // ★ Current short-loop round ends: shortCount resets to zero, timestamp cleared; next time it enters the queue via a long-term review, counting restarts from 0
  w.shortCount = 0;
  w.lastShortTouch = null;
  if(w.hardWord){                                   // Only accumulate the exit count for hard words
    w.cleanRounds = (w.cleanRounds || 0) + 1;
    if(w.cleanRounds >= CLEAN_TO_EXIT){             // P1-3: remove hard-word status only after 3 consecutive passes
      w.hardWord = false;
      w.cleanRounds = 0;
    }
  }
}

// Long-term downgrade (v4 §3.3 demoteLongTerm): called on a wrong answer / don't know
// P1-1: when isCompletelyUnknown=true (clicked "Don't know at all") add an extra penalty: errTotal +1 more, level drops 1 more
function demoteLongTerm(w, today, isCompletelyUnknown){
  w.lastPracticeAt = Date.now();   // design/84: a wrong answer / don't know is also a practice — regression (okStreak reset / nextReview earlier) must propagate through it to the other side
  w.hist = (Array.isArray(w.hist) ? w.hist : []); w.hist.push({ d: today, r: isCompletelyUnknown ? 'unknown' : 'wrong' });
  if(w.hist.length > 20) w.hist = w.hist.slice(-20);   // design/59: truncated to the most recent 20 entries (judge branch already persists explicitly, forbidden to add hubSave here)
  // design/77: a wrong choice = "Fuzzy", clicking "Don't know" = "Don't know" — Maimemo model responses_dict {'1':1,'2':0,'3':0},
  // both go through the forgetting transition (compute h' with the old dd, then dd+2, same transition order as main.cpp); the semantic difference is preserved in errTotal/hist.
  const p = dhpRecallP(w, today);          // Compute p with the old dh/lastReview, must take it before overwriting
  const dOld = (w.dd != null) ? w.dd : 3;
  w.dh = (p == null) ? dhpStartH(dOld) : dhpAfterForget(w.dh || dhpStartH(dOld), dOld, p);
  w.dd = Math.min(DHP_D_LIMIT, dOld + DHP_D_OFFSET);   // Compute h' with the old dd first, then raise the difficulty
  w.lastReview = today;
  w.nextReview = addDays(today, 1);        // Force tomorrow, do not compute by the policy table (kept verbatim)
  w.errTotal = (w.errTotal || 0) + 1;      // Permanent cumulative count, never reset
  if(isCompletelyUnknown){                 // P1-1: "Don't know at all" = no memory at all, heavier penalty
    w.errTotal = (w.errTotal || 0) + 1;    // Extra +1 to the error count (extra level downgrade retired with DHP: difficulty is expressed by dd)
  }
  if(w.errTotal >= 2) w.hardWord = true;   // Automatically mark as a hard word (no manual marking UI)
  w.cleanRounds = 0;                       // A wrong answer breaks the continuous clean streak (one global line)
  w.shortCount = 0;
  w.lastShortTouch = null;                 // Reset and clear the timestamp
  recordDailyWrong(w.en);
}

// 9/24 one-time fix (approved by her): words answered correctly today but reset by the "first review" branch due to a missing lastReview, with dh collapsed and the interval down to 1 day,
// use the last entry in hist "earlier than today" as the review baseline, recompute dh and nextReview with the normal correct-answer formula.
// Hit conditions (avoid harming normal scheduling): only 1 day scheduled after the last correct-answer day + dh stuck in the reset range (<10) + has an earlier review record.
// Words still at 1 day after recomputation are left alone; true new words (first seen today, hist<2 entries) are left alone.
// Idempotent: DATA._repairResetDhV marker, runs only once. Real-data replay: 289 hits, 285 rescheduled, due tomorrow 1109→824.
function repairResetDh(){
  try{
    if(DATA && DATA._repairResetDhV) return 0;
    if(DATA) DATA._repairResetDhV = true;
    const list = (typeof wbWords === 'function') ? (wbWords() || []) : [];
    if(!list.length) return 0;
    const today = todayKey();
    let n = 0;
    for(const w of list){
      if(!w || typeof w.en !== 'string' || !w.en.trim()) continue;
      if(!(w.dh != null && w.dh < 10)) continue;                    // dh in the "reset" range
      if(!Array.isArray(w.hist) || w.hist.length < 2) continue;      // First seen today (true new word) not handled
      const last = w.hist[w.hist.length - 1];
      if(!last || last.r !== 'ok' || !last.d) continue;              // Only handle those answered correctly last time
      if(w.nextReview !== addDays(last.d, 1)) continue;              // Only handle those with just 1 day scheduled after a correct answer
      let base = null;
      for(let i = w.hist.length - 1; i >= 0; i--){
        if(w.hist[i] && w.hist[i].d && w.hist[i].d !== today){ base = w.hist[i].d; break; }
      }
      if(!base) continue;                                            // No earlier baseline available (purely practiced today) → leave alone
      const dd = (w.dd != null) ? w.dd : 2;
      const dt = Math.max(0, daysBetween(base, today));
      const dh = dhpAfterRecall(w.dh, dd, clampP(Math.pow(2, -dt / w.dh)));
      const interval = (dh >= DHP_H_MAX) ? 180 : Math.max(1, dhpPolicyInterval(dd, dh));
      if(interval <= 1) continue;                                    // If recomputation is still 1 day, leave alone
      w.dh = dh;
      w.level = displayLevelFromH(dh);
      w.nextReview = addDays(today, interval);
      if(dh >= DHP_H_MAX){ w.cleared = true; w.level = 7; }
      // ⚠️ lastReview untouched: a review really happened today, the next p's Δt must count from today (base is only used to compute this round's forgetting level)
      n++;
    }
    if(n && typeof wbSave === 'function') wbSave();
    return n;
  }catch(e){ console.warn('[repairResetDh]', e); return 0; }
}

// 9/24 one-time "old debt compensation" (she asked to convert the repeated drag-backs caused by the bug from 9/21–9/24 into half-life credit):
// Replay the entire hist chain — starting from the initial dh of the first review, apply the correct/wrong formulas entry by entry using the real date intervals,
// to obtain "the dh that should have been reached". Only grant credit, never regress: words with replay value <= current dh are left alone.
// Idempotent: DATA._repairDhReplayV marker, runs only once. Real-data replay: 379 words got credit back (dh 27→78), 69 fewer due tomorrow.
function repairDhReplay(){
  try{
    if(DATA && DATA._repairDhReplayV) return 0;
    if(DATA) DATA._repairDhReplayV = true;
    const list = (typeof wbWords === 'function') ? (wbWords() || []) : [];
    if(!list.length) return 0;
    const today = todayKey();
    let n = 0;
    for(const w of list){
      if(!w || typeof w.en !== 'string' || !w.en.trim()) continue;
      if(!Array.isArray(w.hist) || w.hist.length < 2) continue;   // No replayable chain
      const dd = (w.dd != null) ? w.dd : 2;
      let dh = dhpStartH(dd), prev = null;
      for(const e of w.hist){
        if(!e || !e.d) continue;
        if(prev){
          const p = clampP(Math.pow(2, -Math.max(0, daysBetween(prev, e.d)) / dh));
          dh = (e.r === 'ok') ? dhpAfterRecall(dh, dd, p) : dhpAfterForget(dh, dd, p);
        }
        prev = e.d;
      }
      if(!(dh > 0) || !isFinite(dh)) continue;
      if(dh <= ((w.dh != null) ? w.dh : 0)) continue;             // Only grant credit, never regress
      const interval = (dh >= DHP_H_MAX) ? 180 : Math.max(1, dhpPolicyInterval(dd, dh));
      w.dh = dh;
      w.level = displayLevelFromH(dh);
      w.nextReview = addDays(today, interval);
      if(dh >= DHP_H_MAX){ w.cleared = true; w.level = 7; }
      n++;
    }
    if(n && typeof wbSave === 'function') wbSave();
    return n;
  }catch(e){ console.warn('[repairDhReplay]', e); return 0; }
}

// P0-3: take this word's short-loop interval for this round (hard words use the denser GAP_HARD)
function gapFor(w, k){
  const g = (w && w.hardWord) ? GAP_HARD : GAP;
  const v = (k != null && g[k] != null) ? g[k] : 2;
  return Math.max(1, v);                   // Fallback to at least 1 day apart, avoid an immediate-reinsertion infinite loop
}

// Short-loop weak persistence (v4 §3.2 reconcileShortCount): the caller writes to the store only when shortCount actually changes
function reconcileShortCount(w, nowISO){
  if(!w.lastShortTouch || (w.shortCount || 0) === 0) return;
  const elapsed = Date.parse(nowISO) - Date.parse(w.lastShortTouch);
  const hours = elapsed / (1000 * 60 * 60);
  if(hours > 24){
    w.shortCount = 0;
    w.lastShortTouch = null;               // After reset, clear the timestamp to avoid leftover invalid fields
  } else if(hours > 4){
    w.shortCount = Math.max(0, (w.shortCount || 0) - 1);
    // Demoted but not reset: do not refresh lastShortTouch (keep the original answering baseline, idempotent)
    if(w.shortCount === 0) w.lastShortTouch = null;
  }
  // ≤4h: leave completely untouched, do not refresh the timestamp either
}

// Record today's wrong words (for next day's "forced review of previous day's wrong words"; demote already set nextReview to tomorrow, naturally covering this)
// design/78: internally routes the storage location by wbActive() (custom=DATA.dailyWrong / official=banks[x].wrong), signature unchanged
function recordDailyWrong(en){
  wbRecordWrong(en);
}

// Dedup set of today's wrong words (lowercase en): for the empty state / word-bank page "Today's Wrong Words" entry count and re-practice (read-only, not cleared — today's entry persists, next day switches naturally by date)
function todayWrongEns(){
  return wbTodayWrongEns();
}

// Lightweight part-of-speech inference (inferred from English suffixes, for UI display only; if the data has a pos field, use it first)
function inferPos(en){
  var w = (en || '').toLowerCase();
  if(/tion$|sion$|ment$|ness$|ity$|ance$|ence$|ist$|er$|or$|dom$|ship$|th$/.test(w)) return 'n.';
  if(/ly$/.test(w)) return 'adv.';
  if(/able$|ible$|al$|ive$|ous$|ful$|less$|ic$|ent$|ant$|y$|ive$/.test(w)) return 'adj.';
  if(/ize$|ise$|ate$|ify$|en$/.test(w)) return 'v.';
  return '';
}

// Only take the first part of speech, avoid stuffing several POS tags into an option label (adj.;v.)
function singlePos(pos){ return String(pos || '').split(';')[0].trim(); }

// Edit distance (Levenshtein, lowercase), a generalized measure of spelling similarity — no hardcoding for individual words
function _lev(a, b){
  if(a === b) return 0;
  const m = a.length, n = b.length;
  if(!m) return n;
  if(!n) return m;
  let prev = [];
  for(let j = 0; j <= n; j++) prev.push(j);
  for(let i = 1; i <= m; i++){
    const cur = [i];
    for(let j = 1; j <= n; j++){
      cur[j] = Math.min(prev[j] + 1, cur[j-1] + 1, prev[j-1] + (a[i-1] === b[j-1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}
/* Confusability 0~1: based on the edit-distance ratio, with a small bonus for the same initial / equal length (simulating visual confusion from similar pronunciation).
   adapt vs adopt = 0.9, adapt vs adept = 0.9; unrelated pairs are generally <0.5. ≥0.55 is considered confusable. */
function confusableScore(a, b){
  a = String(a || '').toLowerCase().replace(/[^a-z]/g, '');
  b = String(b || '').toLowerCase().replace(/[^a-z]/g, '');
  if(!a || !b || a === b) return 0;
  const d = _lev(a, b);
  let s = 1 - d / Math.max(a.length, b.length);
  if(a[0] === b[0]) s += 0.05;
  if(Math.abs(a.length - b.length) <= 1) s += 0.05;
  return Math.min(1, s);
}

/* Chinese definition "meaning collision" criterion (Zhizhi 9/7: the prompt's expeditions correct answer "expedition; exploration; voyage" and distractor
   "exploration; expedition" mean the same thing and cannot be answered). After splitting senses, terms that are exactly identical or mutually contained (shorter item ≥2 characters)
   → count as duplicate, cannot appear in the same question as the correct answer / an already chosen distractor.
   ③ Content-character collision (Zhizhi 9/7 10:51: specialised "dedicated; special" vs the lookalike specific
   "clear; specific; detail" — no identical/mutually contained senses, but the character "te" (special) collides and cannot be told apart by eye):
   after removing function words (de/le/zhe…), the intersection of content Chinese characters ≥1 and both sides have ≥2 content characters → judged duplicate.
   loose=true skips criterion ③ (fallback when genDistractors cannot fill 4 options; question generation takes priority). */
const _CN_STOP_CHARS = new Set([
  '\u7684', '\u4e86', '\u7740', '\u5f97', '\u5730', '\u4e4b',   // de le zhe de di zhi (Chinese function words)
  '\u548c', '\u4e0e', '\u6216', '\u7b49', '\u4e5f', '\u90fd',   // he yu huo deng ye dou (Chinese function words)
  '\u5f88', '\u66f4', '\u5728', '\u4e0a', '\u4e0b', '\u4e2d', '\u4eec'  // hen geng zai shang xia zhong men (Chinese function words)
]);
function cnConflict(a, b, loose){
  a = String(a || ''); b = String(b || '');
  if(!a || !b) return false;
  if(a === b) return true;
  const terms = s => String(s).split(/[；;;﹔，,、\s]+/)
    .map(t => t.replace(/^[A-Za-z.\s]+/, '').trim())
    .filter(t => /[一-鿿]/.test(t));
  const ta = terms(a), tb = terms(b);
  for(const x of ta){
    for(const y of tb){
      if(!x || !y) continue;
      if(x === y) return true;
      if(Math.min(x.length, y.length) >= 2 && (x.includes(y) || y.includes(x))) return true;
    }
  }
  if(loose) return false;
  // ③ Content-character collision: count only Chinese characters, remove function words; intersection ≥1 and both sides have ≥2 content characters (single-character / short definitions are exempt, to avoid false positives like "wang" (net) vs "wangluo" (network))
  const coreSet = s => {
    const r = new Set();
    for(const ch of s){
      if(ch >= '\u4e00' && ch <= '\u9fff' && !_CN_STOP_CHARS.has(ch)) r.add(ch);
    }
    return r;
  };
  const sa = coreSet(a), sb = coreSet(b);
  if(sa.size >= 2 && sb.size >= 2){
    for(const ch of sa){ if(sb.has(ch)) return true; }
  }
  return false;
}

// Dynamic distractors (v4 §3.7 genDistractors, adapted for en/cn): confusable words come first (generalized spelling-similarity matching, no per-word hardcoding, requested by Zhizhi 9/7),
// then same / adjacent level, then random fill. Does not write back to distractors, shuffle does not modify the input array.
// Option types strictly consistent: prompt=word → all options are words; prompt=phrase → all options are phrases.
// Type determined by "English contains a space" (consistent with words.js isPhrase); do not use pos — some words lack a POS tag, no POS ≠ phrase.
// Words whose definition collides with the correct answer's meaning (cnConflict) are excluded from candidates, preventing two options with duplicate meanings and an unanswerable question.
function genDistractors(correct, allWords){
  const cEn = String(correct.en || '').toLowerCase();
  const cCn = pureCn(String(correct.cn || ''));   // Dedup by normalized Chinese (for phrases, cn with the leading English token removed)
  const cPhrase = /\s/.test(String(correct.en || '').trim());   // A phrase is English containing spaces
  const pool = shuffle(allWords.filter(w => {
    const e = String(w.en || '').toLowerCase();
    if(e === '' || e === cEn) return false;
    if(cCn && String(w.cn || '') === cCn) return false;   // Definitions are exactly identical
    // Note: meaning-collision blocking is handled uniformly in pushIfNew (strict→loose, two rounds); the pool stage does not filter it out—
    // otherwise candidates rejected by the content-word criterion cannot be recovered in the fallback round (9/7 10:51 she asked for less similar options, but question generation takes priority)
    if((/\s/.test(String(w.en || '').trim())) !== cPhrase) return false;   // Type strictly matches: word questions only pair with words, phrase questions only pair with phrases
    return true;
  }));
  // Confusable ordering: descending similarity; random base ensures variation among equally similar pairs
  const confusable = pool
    .map(w => ({ w, s: confusableScore(correct.en, w.en) }))
    .filter(x => x.s >= 0.55)
    .sort((x, y) => y.s - x.s)
    .map(x => x.w);
  const sameLevel = pool.filter(w => Math.abs((w.level || 0) - (correct.level || 0)) <= 1);
  const ordered = confusable.concat(sameLevel, pool);
  const uniq = [];
  const seenCn = new Set();
  const pushIfNew = (x, loose) => {
    const cn = pureCn(String(x.cn || ''));   // Same rule as cCn: deduplicate by purified Chinese to avoid two options having the same meaning after purification
    if(cn && !seenCn.has(cn) && !uniq.some(u => cnConflict(pureCn(u.cn), cn, loose)) && !cnConflict(cCn, cn, loose)){
      seenCn.add(cn); uniq.push(x);
    }
  };
  for(const w of ordered){ if(uniq.length >= 3) break; pushIfNew(w); }
  // Fallback: when the content-word criterion is too strict to fill 4 options, relax criterion ③ (keep exact-match/containment blocking) to backfill—question generation takes priority
  if(uniq.length < 3){
    for(const w of pool){ if(uniq.length >= 3) break; pushIfNew(w, true); }
  }
  return shuffle([correct, ...uniq.slice(0, 3)]);
}

/* WD-DICT-MODE-1 (10-31, she approved at 16:0x: "No design needed for the dictation mockup—just base it on the original UI and change the content"):
   Dictation-mode options = four **spelling variants**, not definitions.
   Selection method (three tiers; earlier tiers look more alike, and resemblance is what creates discrimination):
     ① Real words from the same word bank (originally the strongest distractors: near-spellings, near-synonyms with different spellings)
     ② Fake spellings **derived by mutating** the correct word itself (drop a letter / double a consonant / swap vowels / transpose adjacent letters)
        — used to backfill when real words are insufficient; these fake spellings are exactly where dictation mistakes most often happen
     ③ If still insufficient, forcibly backfill with other words from the same bank (better a poor distraction than a missing option)
   🔴 The returned object must be a plain object with an `en` field: judge/bindOpts all rely on dataset.en, so passing a bare string is not allowed.
   🔴 Never let a fake spelling look identical to the correct answer (compare uniformly after generation; replace on collision).
   🔴 Also never allow duplicate spellings (two identical options = broken question). */
function genDictationOptions(correct, allWords){
  const cEn = String(correct.en || '');
  const cLow = cEn.toLowerCase();
  const out = [];
  const seen = new Set([cLow]);

  const usable = (w) => {
    const e = String((w && w.en) || '');
    if(!e || /\s/.test(e)) return false;            // Phrases are not used as dictation options (too long, not a spelling question)
    return true;
  };

  /* ① Near-spelling real words from the same bank
     🔴 The length threshold matters (learned the hard way on 10-31): without it, resilience (10 letters) gets paired with
        sea / see / seal — double the length difference, easy to rule out at a glance, so spelling is not actually tested.
        Threshold: difference no more than max(2, half the correct word's length): looser for short words, tighter for long ones. */
  const pool = (allWords || []).filter(w => usable(w) && String(w.en).toLowerCase() !== cLow);
  const lenTol = Math.max(2, Math.round(cEn.length / 2));
  const near = pool
    .map(w => ({ w, s: confusableScore(cEn, w.en), gap: Math.abs(String(w.en).length - cEn.length) }))
    /* Sort first by "how alike" (resemblance); break ties by closer length — anything with a large length difference goes to the back */
    .sort((a, b) => (b.s - 0.06 * Math.max(0, b.gap - 1)) - (a.s - 0.06 * Math.max(0, a.gap - 1)));
  for(const { w, gap } of near){
    if(out.length >= 3) break;
    const e = String(w.en);
    if(gap > lenTol) continue;                        // Length difference too large, obviously fake, skip
    if(seen.has(e.toLowerCase())) continue;
    seen.add(e.toLowerCase());
    out.push({ en: e, _fake: false });
  }

  /* ② Fake spellings derived by mutating the word itself */
  const variants = dictationVariants(cEn);
  for(const v of variants){
    if(out.length >= 3) break;
    if(!v || seen.has(v.toLowerCase())) continue;
    if(v.toLowerCase() === cLow) continue;           // Mutation accidentally restored the original word → discard
    if(Math.abs(v.length - cEn.length) > 2) continue; // Mutation should not change the length too much
    seen.add(v.toLowerCase());
    out.push({ en: v, _fake: true });
  }

  /* ③ Fallback: forcibly backfill with other words from the same bank */
  for(const w of pool){
    if(out.length >= 3) break;
    const e = String(w.en);
    if(seen.has(e.toLowerCase())) continue;
    /* Even fallback words with too large a length difference are rejected (better repeated mutations than something like sea, which is obviously fake) */
    if(Math.abs(e.length - cEn.length) > Math.max(3, lenTol + 1)) continue;
    seen.add(e.toLowerCase());
    out.push({ en: e, _fake: false });
  }

  return shuffle([{ en: cEn, _fake: false }, ...out.slice(0, 3)]);
}

/* Spelling-variant generation: the four error types most common in dictation, emitted in this order (closest first) */
function dictationVariants(en){
  const out = [];
  const n = en.length;
  if(n < 3) return out;
  /* ① Delete one vowel (dropping a vowel is the most frequent mistake); pick from the middle outward, avoid deleting the first letter, which is obviously fake */
  const vowels = [];
  for(let i = 0; i < n; i++){ if(/[aeiou]/i.test(en[i])) vowels.push(i); }
  for(const i of vowels){ if(i > 0 && i < n - 1) out.push(en.slice(0, i) + en.slice(i + 1)); }
  /* ② Double one consonant (the kind of mistake seen in accommodate) */
  for(let i = 1; i < n - 1; i++){
    if(/[bcdfglmnprst]/.test(en[i]) && en[i] !== en[i + 1]) out.push(en.slice(0, i) + en[i] + en.slice(i));
  }
  /* ③ Transpose adjacent letters (ei / ie type) */
  for(let i = 0; i < n - 1; i++){
    if(en[i] !== en[i + 1]) out.push(en.slice(0, i) + en[i + 1] + en[i] + en.slice(i + 2));
  }
  /* ④ Substitute one common confusable combination */
  const swaps = [['ea','ee'],['ie','ei'],['ai','ia'],['ou','au'],['en','on'],['le','el'],['ar','er'],['ce','se']];
  for(const [a, b] of swaps){
    if(en.toLowerCase().includes(a)) out.push(en.toLowerCase().split(a).join(b));
  }
  return out;
}

// Queue priority sort (design/77 DHP rule; p is injected by buildQueue via pMap, never persisted)
// ① ascending p (faster forgetting first): if p cannot be computed (never reviewed), put at the bottom = settle old debts before learning new words (continuing the rule approved by her on 9/18)
// ② ascending nextReview (longer overdue = earlier date = near front; unscheduled goes last) ③ descending errTotal ④ hardWord ⑤ keyWord ⑥ ascending dh
function dueCmp(a, b, pMap){
  const pa = (pMap && pMap.get(a) != null) ? pMap.get(a) : null;
  const pb = (pMap && pMap.get(b) != null) ? pMap.get(b) : null;
  const pad = (pa == null) ? 1 : 0;
  const pbd = (pb == null) ? 1 : 0;
  return (pad - pbd) ||
         ((pa != null && pb != null) ? (pa - pb) : 0) ||
         (a.nextReview || '9999-12-31').localeCompare(b.nextReview || '9999-12-31') ||
         (b.errTotal || 0) - (a.errTotal || 0) ||
         ((a.hardWord === b.hardWord) ? 0 : (a.hardWord ? -1 : 1)) ||
         ((a.keyWord === b.keyWord) ? 0 : (a.keyWord ? -1 : 1)) ||
         ((a.dh || 0) - (b.dh || 0));
}

// Queue building (v4 §3.9 buildQueue): filter nextReview<=today + reconcile + sort + P1-2 new-word quota
// _sliceCap: maximum number of words in this round. null/omitted = old DAILY_DUE_CAP(60); from 9/24 it receives the remaining quota of the "daily study limit",
// so setting the limit to 400 yields a 400-word round; no need to tap "one more round" 7 times to reach it.
function buildQueue(today, nowISO, _sliceCap){
  const c = pc();
  // design/78: data source switched to wbWords() (custom = DATA.words verbatim; official = in-memory word array); filtering/sorting/truncation rules unchanged word for word
  const due = (wbWords() || []).filter(w => {
    if(!w || typeof w.en !== 'string' || w.en.trim() === '') return false;
    ensureWordV12(w);
    return (!w.nextReview || w.nextReview <= today);
  });
  for(const w of due) reconcileShortCount(w, nowISO);   // Restore short-term progress before enqueueing (write to storage only when changed)
  // design/77: p only enters an in-memory Map passed to the sort closure, not written to word objects → hubSave serialization never includes the temporary field
  const pMap = new Map();
  for(const w of due) pMap.set(w, dhpRecallP(w, today));
  due.sort((a, b) => dueCmp(a, b, pMap));

  // design/77: daily due cap (including new words). Words cut off keep their nextReview untouched and naturally sort first tomorrow;
  // 9/24: the old "questions per round" cap applied after this point has been retired — how many words to study per round is now truncated by autoStartSeeWord according to the daily quota
  // 9/25: the "daily new-word limit" (newPerDay) is also retired (she decided: total count follows only the daily study limit) — neither review words nor new words get a separate cap
  /* 10-23 P-2: split the queue into two sections, **reviews first, new words after** (her words: "it gets pushed to you as a review, but it's actually a new word").
     Split rule = wbDueSplit: review = nextReview<=today and level>=1 (studied words returning for review);
     new = no nextReview (never entered the queue). The old rule split by cleared — cleared=true is a "mastered" flag,
     and a new word answered correctly once also carries cleared, which misclassifies new words into the review section; level is the true marker of "studied or not".
     Within each section, sorting still follows dhpRecallP priority (due.sort above has already sorted); no resorting across sections.
     New words naturally get nextReview after study and automatically enter the review section from then on — no word's level / nextReview is modified. */
  const _reviews = due.filter(w => (Number(w.level) || 0) >= 1);
  const _news = due.filter(w => !(Number(w.level) || 0) >= 1);
  /* WORDBOOK-UX-1 (11-10 mockup she approved): new : review ratio (3:7 / 5:5 / 6:4, default 5:5).
     Rule follows Maimai's "daily study amount + new/review ratio": split this round's total into a "new-word quota / review quota" by the ratio,
     each section still using the priority sorted above; if one section is short, its unused slots go to the other section to fill the total, no quota wasted.
     🔴 Only change "how many words each section takes" — do not touch dueCmp sorting, the level>=1 criterion, word objects, or persistence. */
  const _ratio = String(c.newReviewRatio || '5:5').split(':');
  const _nPart = parseInt(_ratio[0], 10) || 5;
  const _rPart = parseInt(_ratio[1], 10) || 5;
  const _total = (_sliceCap != null && _sliceCap > 0) ? _sliceCap : DAILY_DUE_CAP;
  const _newCap = Math.round(_total * _nPart / (_nPart + _rPart));
  const _revCap = _total - _newCap;
  let _takeNew = _news.slice(0, _newCap);
  let _takeRev = _reviews.slice(0, _revCap);
  // If one section is short → the other fills up (reviews all first, new words after, ordering rule unchanged)
  if(_takeNew.length < _newCap) _takeRev = _reviews.slice(0, _revCap + (_newCap - _takeNew.length));
  if(_takeRev.length < _revCap) _takeNew = _news.slice(0, _newCap + (_revCap - _takeRev.length));
  // Reviews first, new words after; total still truncated by _total as a safeguard (prevents float/ backfill overrun)
  return _takeRev.concat(_takeNew).slice(0, _total);
}

// ======= Words studied today set (accumulated across rounds, ensures "round two doesn't repeat round one's words")=======
// design/78: internally routes via wbActive() (custom=DATA.wordSeenToday / official=banks[x].seen); external signature unchanged
function getTodaySeen(){
  return wbSeen();
}
function markSeen(words){
  wbMarkSeen(words);
}

/* 9/24: completion state when today's quota is used up (she decided: "stop only after hitting the limit").
   Strictly distinct from the empty state of "no words due today": here there are words to study, only the limit she set herself is exhausted.
   The only exit offered is "repractice today's wrong words" (does not consume quota); no "one more round" — offering it would mean the limit never took effect. */
function renderQuotaDone(){
  window.__quotaDoneShown = true;   // 9/25: used to decide whether changing the limit requires regenerating the question
  const cap = Number(pc().dailyCap) || 0;
  const done = practicedCount();
  const left = (wbWords() || []).filter(w => w && (w.cleared !== true || (w.nextReview || '') <= todayKey())).length;
  const wrongEns = (typeof todayWrongEns === 'function') ? todayWrongEns() : [];
  const wrongBtnHtml = (wrongEns.length && typeof startWrongReview === 'function')
    ? '<div style="margin-top:14px"><button class="btn btn-primary" id="quotaWrongBtn" title="重练今天答错/不认识的词">重练今天错词（' + wrongEns.length + '）</button></div>'
    : '';
  const area = $('#practiceArea'); if(area) area.hidden = false;
  const prog = $('#progBarWrap'); if(prog) prog.hidden = true;
  const nb = $('#nextBtn'); if(nb) nb.hidden = true;
  // 9/26: studied count > current limit (studied a lot before any limit, then lowered the limit) → don't show absurd numbers like "60 / 20"
  try{ if(window.__wbTabs && typeof window.__wbTabs.renderNav === 'function') window.__wbTabs.renderNav(); }catch(e){}
  $('#practiceBody').innerHTML =
    '<div class="q-word">今日目标完成</div>' +
    '<div class="q-cn">' + (done > cap
      ? ('今天已经背完 ' + done + ' 个，超出当前上限 ' + cap + ' 个。')
      : ('今天已经背完 ' + done + ' / ' + cap + ' 个')) +
    (left ? ('，还有 ' + left + ' 个待学习的词明天再来。') : '。') +
    '<br>想多背就去「设置 → 每日学习上限」把它调大。</div>' + wrongBtnHtml;
  if(wrongEns.length && typeof startWrongReview === 'function'){
    const qb = document.getElementById('quotaWrongBtn');
    if(qb) qb.addEventListener('click', () => {
      const words = wrongEns.map(en => findWordByEn(en)).filter(Boolean);
      if(words.length) startWrongReview(words);
    });
  }
  if(typeof removeMasteredBtn === 'function') removeMasteredBtn();
  updateWordStats();
}

// ======= Enter study (questions are generated per schedule as soon as opened)=======
// design/78: changed to async — official word banks first await word-pack loading (custom passes immediately); question/schedule logic unchanged word for word
/* 10/12 visual polish: empty-state layout marker.
   Why use a JS marker instead of pure CSS: the empty-state DOM differs from the answering state (q-word/q-cn vs .opts-grid),
   nested `:has()` with `:not(:has())` was tried — the browsers threw querySelector exceptions on nested :has (hit in practice),
   and `:has()` does not degrade gracefully on older browsers served by the SW cache. A JS marker is the only reliable source of truth.
   ⚠️ Declare this function at top level (before ready) to avoid TDZ: the ready callback calls it synchronously during execution. */
function _markEmptyState(on){
  try{
    const v = document.getElementById('studyView');
    if(v) v.classList.toggle('is-empty', !!on);
  }catch(e){}
}
async function autoStartSeeWord(){
  try{
    window.__quotaDoneShown = false;   // 9/25: starting a new round → reset the completion-card marker (used to re-evaluate when the limit changes)
    cancelSpeak();
    removeMasteredBtn();   // Leaving answering state: remove the top "Mastered" button (not shown in empty state / start page)
    updateWordStats();
    const area = $('#practiceArea'); if(area) area.hidden = false;
    const nextBtn = $('#nextBtn'); if(nextBtn) nextBtn.hidden = true;
    const prog1 = $('#progBarWrap'); if(prog1) prog1.hidden = true;

    // design/78: official word bank fetches the word pack asynchronously; show a placeholder while loading, failures use the unified retry UI at the bottom
    if(wbActive() !== 'custom' && !(typeof wbLoaded === 'function' && wbLoaded(wbActive()))){
      $('#practiceBody').innerHTML = '<div class="q-word">词库加载中…</div>';
      _markEmptyState(true);   // 10/12: the placeholder also counts as empty-state layout (don't fill a whole screen)
    }
    await obBankReady(wbActive());

    const _wbAll = wbWords();
    try{ if(window.__wbTabs && typeof window.__wbTabs.renderNav === 'function') window.__wbTabs.renderNav(); }catch(e){}
    if(wbActive() === 'custom'){
      if(!Array.isArray(_wbAll) || _wbAll.length === 0){
        // design/78: empty state only for custom, with two exits side by side under the copy: "Import my word bank" / "Study official AWL first"
        $('#practiceBody').innerHTML = '<div class="q-word">词库为空</div><div class="q-cn">切换到「词库」标签添加单词后再来学习。</div>' +
          '<div style="margin-top:14px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">' +
          '<button class="btn" id="emptyGoBank">去导入我的词库</button>' +
          '<button class="btn btn-primary" id="emptyGoOfficial">先背官方・AWL 570 学术词</button></div>';
        const _egb = document.getElementById('emptyGoBank');
        if(_egb) _egb.addEventListener('click', () => switchWordTab('bank'));
        const _ego = document.getElementById('emptyGoOfficial');
        if(_ego) _ego.addEventListener('click', () => { wbSetActive('awl'); pq = null; autoStartSeeWord(); });
        _markEmptyState(true);   // 10/12: empty state → remove "fill the whole screen", otherwise a large blank area at the bottom (new user impression)
        return;
      }
      /* WD-DICT-TYPE-1: dictation has been changed to typed input (no distractor options), so a single word can be practiced;
   only the two modes requiring options (see-word / listen-audio) keep the 2-word minimum. */
      if(_wbAll.length < 2 && pc().questionMode !== 'dictation' && pc().questionMode !== 'self'){
        $('#practiceBody').innerHTML = '<div class="q-word">词库至少需要 2 个单词</div><div class="q-cn">「看词选义」需要选项作干扰项，请先加至少 2 个词。</div>';
        _markEmptyState(true);
        return;
      }
    } else if(!Array.isArray(_wbAll) || _wbAll.length === 0){
      throw new Error('官方词库加载为空');   // The fixed 570-word pack should never show an empty state; if it is empty after ready, treat as failure
    }
    _markEmptyState(false);   // 10/12: words available to study → restore the "no scroll on one screen" full layout
    const today = todayKey();
    // —— Restore or lock in today's word list for the first time ——
    let session = wbSession();
    // Anti-pollution: if >=95% of words in planEn in this device's session are marked passed, treat the round as finished and force a new round.
    // This usually results from pollution by the cross-device passed union (e.g. the cloud marks words this device hasn't studied as studied, so it shows 20/20 on open).
    if(session && session.date === today && Array.isArray(session.planEn) && session.planEn.length > 0 && !session.finished){
      const _planSet = new Set(session.planEn.map(e => String(e).trim().toLowerCase()));
      const _passedInPlan = (session.passed || []).filter(e => _planSet.has(String(e).trim().toLowerCase()));
      if(_passedInPlan.length / session.planEn.length >= 0.95){
        session.finished = true;
        wbSave();
      }
    }
    // Previous round already finished -> force a brand-new round (take fresh words to study); otherwise resume today's unfinished round (no progress loss)
    const fresh = !session || session.date !== today || !Array.isArray(session.planEn) || session.planEn.length === 0 || session.finished === true;
    if(fresh){
      const c = pc();
      // 9/24: today's quota already used up → do not start another round (she decided: "stop only after hitting the daily limit")
      const _q = dailyQuotaLeft();
      if(_q === 0){ renderQuotaDone(); return; }
      const all = buildQueue(today, nowISO(), _q);   // When _q=null (unlimited), keep the old 60 words/round
      // Exclude "words already shown in any round today" to guarantee the new round has zero overlap with prior rounds
      const seen = getTodaySeen();
      let plan = all.filter(w => !seen.words.includes(String(w.en || '').trim().toLowerCase()));
      if(plan.length === 0 && all.length > 0){
        // Today's due words have all already appeared in earlier rounds today (common case: clicking "one more round" on the completion page): reuse today's schedule to start a round, do not falsely report empty state
        plan = all.slice();
      }
      if(plan.length === 0){
        // There truly are no due words today: unmastered words were scheduled for later days by the memory curve; the empty state should state the numbers clearly to avoid contradicting the home page's "to study" count
        const pending = _wbAll.filter(w => w && w.cleared !== true).length;
        // Today's wrong-words entry (9/21): words answered wrong or marked unknown today can be repracticed any time, not restricted by due scheduling; hidden when N=0
        const wrongEns = todayWrongEns();
        const wrongBtnHtml = (wrongEns.length && typeof startWrongReview === 'function')
          ? '<div style="margin-top:14px"><button class="btn btn-primary" id="dailyWrongBtn" title="重练今天答错/不认识的词">重练今天错词（' + wrongEns.length + '）</button></div>'
          : '';
        $('#practiceBody').innerHTML = '<div class="q-word">今天没有到期要复习的词</div>' +
          '<div class="q-cn">已学过的词都被记忆曲线排到了之后几天，今天不用复习。' +
          (pending ? '还有 ' + pending + ' 个没掌握的词，会在接下来按曲线依次出现。' : '') +
          '想多背可以去「词库」加词。</div>' + wrongBtnHtml;
        if(wrongEns.length && typeof startWrongReview === 'function'){
          const dwb = document.getElementById('dailyWrongBtn');
          if(dwb) dwb.addEventListener('click', () => {
            // Fetch the live word object by en (automatically filter those no longer in the bank), then use the general reproach channel
            const words = wrongEns.map(en => findWordByEn(en)).filter(Boolean);
            if(words.length) startWrongReview(words);
          });
        }
        clearDailySession();
        return;
      }
      // Zhizhi 9/18: question order is no longer shuffled — buildQueue already sorts by "more overdue first", and shuffle destroys that order
      // (The old default shuffle:true was the real culprit behind "overdue words not appearing first"). Option order is still shuffled independently by makeOptions, unaffected.
      // 9/24: the "questions per round" setting is retired — words per round is now decided by the remaining quota of the "daily study limit"
      // (When the limit is 0=unlimited, the old rule applies: buildQueue truncates at DAILY_DUE_CAP=60 itself). buildQueue already sorts by review priority, so direct truncation is enough.
      if(_q != null && plan.length > _q) plan = plan.slice(0, _q);
      // Zhizhi 9/9 fix: starting a round no longer calls markSeen (old logic counted all planned words as "practiced today" before they were studied → inflated numbers, reused rounds never changed),
      // changed to count only after finishPractice is answered; cross-round duplicate prevention now filters by "words actually finished today", and words abandoned mid-round reappear in the next round (more reasonable).
      session = {
        date: today,
        planEn: plan.map(w => String(w.en).trim().toLowerCase()),
        passed: [],
        queueOrder: plan.map(w => String(w.en).trim().toLowerCase()),
        currentEn: null,
        stats: { known:0, unknown:0 },
        total: 0,
        finished: false,
        lastTouch: Date.now(),
        sessionStart: Date.now()
      };
      wbSetSession(session);
      wbSave();
    }

    // —— Question-count consolidation: when today's remaining quota is less than the locked round's word count, truncate to quota (keep words already passed, remove unstarted extras)——
    //    Fixes "setting changed to 20 but a 50-word round already created today, setting change not applied" (Zhizhi reported 8/31; 9/24 quota rule carries forward)
    //   Selected-word practice rounds (poolMode) are not consolidated: she practices as many words as she selects, unaffected by quota (9/17)
    {
      const _q = dailyQuotaLeft();
      const _cap = (_q != null) ? _q : session.planEn.length;
      if(!session.poolMode && session.planEn.length > _cap){
        const _passedSet = new Set((session.passed || []).map(e => String(e).trim().toLowerCase()));
        const _capEff = Math.max(_cap, _passedSet.size);   // Never discard words already passed
        const _order = (session.queueOrder && session.queueOrder.length) ? session.queueOrder : session.planEn;
        const _kept = _order.filter(en => _passedSet.has(en));
        const _rest = _order.filter(en => !_passedSet.has(en));
        const _newPlan = _kept.concat(_rest).slice(0, _capEff);
        session.planEn = _newPlan;
        session.queueOrder = _newPlan;
        wbSetSession(session);
        wbSave();
      }
    }

    // —— Rebuild in-memory session: words in planEn not passed and still in the bank, in queueOrder order ——
    const s = session;
    // Only count passed words that "belong to the current planEn"; avoids counted > initLen after mergeData cross-device/cross-round union pollution
    const sessionPassedInPlan = new Set((s.passed || []).filter(en => (s.planEn || []).includes(en)));
    pq = { mode:'study', queue:[], idx:0, initLen: s.planEn.length, correct: sessionPassedInPlan.size,
           lastEn: null,          // 9/26: previous question's en (lowercase, for top "← previous word" review; pq.idx is always 0 and unusable)
           revealed:false, answer:null, wrongList:[],
           stats: s.stats || { known:0, unknown:0 },
           counted: new Set(sessionPassedInPlan), // Words already passed are not counted twice (limited to this round's planEn)
           passed: Array.from(sessionPassedInPlan),
           total: sessionPassedInPlan.size,       // Number of unique words answered in this round
           reholdMap:{},   // P0-2: number of times this word is retested on the spot (memory only, not persisted, key=lowercase word)
           shortMode: new Set(),  // Set of words "answered wrong / marked unknown" in this round → require 3 spaced repetitions before passing
           attempts:{},    // Number of answers for this word in this round (prevents infinite loop)
           sessionStart: s.sessionStart || Date.now(),
           // WORDBOOK-UX-1 (11-10 mockup): undo single-slot snapshot + auto-advance-to-next-word timer handle + self-assessment flip-card flag
           undoStack: [], undoTimer: null, advanceTimer: null, _selfRevealed: false };
    const order = (s.queueOrder && s.queueOrder.length) ? s.queueOrder : s.planEn;
    pq.queue = order
      .map(en => findWordByEn(en))
      .filter(w => w && !(s.passed || []).includes(String(w.en).trim().toLowerCase()));
    // Resume from interruption: re-mark words that didn't complete 3 repetitions as shortMode, continue spaced repetition
    for(const w of pq.queue){ if((w.shortCount || 0) > 0) pq.shortMode.add(String(w.en).trim().toLowerCase()); }
    $('#progBarWrap').hidden = false;
    updateWordStats();
    updateDailyProgress();

    if(pq.queue.length === 0){
      s.finished = true; s.currentEn = null; wbSave();
      finishPractice();
      return;
    }
    // Restore on refresh: if stopped at a certain word, render that question directly
    if(s.currentEn){
      const cur = findWordByEn(s.currentEn);
      if(cur && pq.queue.some(w => String(w.en).trim().toLowerCase() === String(cur.en).trim().toLowerCase())){
        renderQuestion(cur);
        return;
      }
    }
    nextQuestion();
  }catch(err){
    console.error('[practice] autoStartSeeWord 失败', err);
    const nextBtn2 = $('#nextBtn'); if(nextBtn2) nextBtn2.hidden = true;
    const prog1e = $('#progBarWrap'); if(prog1e) prog1e.hidden = true;
    $('#practiceBody').innerHTML = '<div class="q-word">练习加载失败</div>' +
      '<div class="q-cn">' + escapeHtml(String(err && err.message ? err.message : err)) + '</div>' +
      '<div style="margin-top:16px"><button class="btn btn-primary" id="retryStart">重试</button></div>';
    const retry = $('#retryStart');
    if(retry) retry.addEventListener('click', () => { pq = null; autoStartSeeWord(); });
  }
}

// ======= Selected-word practice: force a new round from the word pool selected in the word bank (9/17 word bank quartet)=======
// Ignore the day's locked round and batchSize truncation; the session carries a poolMode flag, and the question-count consolidation step is skipped.
function startSessionFromPool(poolEn){
  const ens = (poolEn || []).map(e => String(e || '').trim().toLowerCase()).filter(Boolean);
  const uniq = Array.from(new Set(ens));
  if(uniq.length < 2) return false;
  const words = uniq.map(en => findWordByEn(en)).filter(Boolean);
  if(words.length < 2) return false;
  try{
    cancelSpeak();
    removeMasteredBtn();
    const c = pc();
    let plan = words.slice();
    if(c.shuffle) plan = shuffle(plan);
    const session = {
      date: todayKey(),
      planEn: plan.map(w => String(w.en).trim().toLowerCase()),
      passed: [],
      queueOrder: plan.map(w => String(w.en).trim().toLowerCase()),
      currentEn: null,
      stats: { known:0, unknown:0 },
      total: 0,
      finished: false,
      lastTouch: Date.now(),
      sessionStart: Date.now(),
      poolMode: true        // Selected-word practice round flag: not subject to question-count consolidation
    };
    wbSetSession(session);
    wbSave();
    pq = null;
    switchWordTab('study');  // pq empty → autoStartSeeWord() takes the "resume today's round" branch to generate a question
    return true;
  }catch(err){
    console.error('[practice] startSessionFromPool 失败', err);
    return false;
  }
}

// ======= Lock today's word list + persist progress (draft auto-save)=======
// Fetch the live word object by en (lowercase) from the word bank, used as the stable key for the day's session.
// design/78: kept as an alias of wbFind (data-source routing is in wordbank.js — custom uses DATA.words, official uses the in-memory word array)
function findWordByEn(en){
  if(typeof wbFind === 'function') return wbFind(en);
  const k = String(en || '').trim().toLowerCase();
  if(!k) return null;
  return (DATA.words || []).find(w => String(w.en || '').trim().toLowerCase() === k) || null;
}
function clearDailySession(){
  if(wbSession()){ wbSetSession(null); wbSave(); }
}
// Write a snapshot of the current in-memory session into the day's session (valid only that day), for restoration after refresh/navigation
// design/78: session reads/writes route via wbSession/wbSetSession (custom=DATA.dailySession / official=banks[x].session)
function saveDailySession(){
  if(!pq) return;
  const s = wbSession();
  if(!s) return;
  if(pq.isWrongReview) return;                   // Wrong-word repractice is a temporary mode and does not overwrite the normal dailySession
  if(s.date !== todayKey()) return;              // Save only for the current day, no cross-day pollution
  s.passed = (pq.passed || []).slice();
  s.queueOrder = pq.queue.map(w => String(w.en || '').trim().toLowerCase());
  s.stats = { known: (pq.stats && pq.stats.known) || 0, unknown: (pq.stats && pq.stats.unknown) || 0 };
  s.total = pq.total || 0;
  s.initLen = pq.initLen || 0;
  s.sessionStart = pq.sessionStart || s.sessionStart || Date.now();
  const cur = pq.queue[pq.idx];
  s.currentEn = cur ? String(cur.en || '').trim().toLowerCase() : null;
  s.lastTouch = Date.now();
  wbSave();
}
/* PERF-WRITE-1 (night shift 11-04, B2 audit R1): one answer writes to storage exactly once.
   Previously each answer branch called wbSave() on its own, and saveDailySession() called wbSave() once more at the end —
   the same in-memory state was serialized and written twice (measured ~60ms per write on the official bank of 2651 words, so 120ms per question for her).
   Here "always write to storage" is consolidated into a single gate: saveDailySession already writes internally on the normal path;
   it early-returns in three cases (no session / wrong-word repractice / different day), and only those three cases add a write here.
   🔴 Do not change the internals of saveDailySession, wbSave, _persist/_dirty, grading, or SRS fields. */
function ensureAnswerSaved(){
  saveDailySession();
  const s = wbSession();
  if(!pq || pq.isWrongReview || !s || s.date !== todayKey()){
    try{ wbSave(); }catch(e){ console.error('[practice] 作答落盘失败', e); }
  }
}
// Clear the day's session and rebuild (for "one more round": re-lock a word list within the same day)
function restartToday(){
  cancelSpeak();
  clearDailySession();
  pq = null;
  autoStartSeeWord();
}

function setWordFullscreen(on){
  if(on){
    document.body.classList.add('word-fullscreen');
  } else {
    document.body.classList.remove('word-fullscreen');
  }
  /* WORD-2 (10-26): show/hide the "Exit immersion" bar in sync with fullscreen mode.
     🔴 In fullscreen the top bar and in-page tabs are hidden, leaving only #fullscreenBtn as an unlabeled icon —
        users (especially on mobile, with no Esc) cannot find a way out. This bar is the only clearly readable exit path.
     Use the hidden attribute rather than a CSS class: on soft-navigation reruns or state glitches, the two places cannot both end up hidden or both shown. */
  var exitBar = $('#wdFsExit');
  if(exitBar) exitBar.hidden = true;
  fitWordOneLine();   // 9/9: fullscreen uses a different font-size baseline (clamp max 52px), recalculate single-line font size against the new baseline after switching
  const btn = $('#fullscreenBtn');
  if(!btn) return;
  if(on){
    btn.title = '退出全屏';
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:15px;height:15px;vertical-align:-2px" aria-hidden="true"><path d="M4 8V5a2 2 0 0 1 2-2h3m0 18H6a2 2 0 0 1-2-2v-3m18-3v3a2 2 0 0 1-2 2h-3m0-18h3a2 2 0 0 1 2 2v3"/></svg>';
  } else {
    btn.title = '全屏沉浸式背单词';
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:15px;height:15px;vertical-align:-2px" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>';
  }
}
function toggleWordFullscreen(){
  setWordFullscreen(!document.body.classList.contains('word-fullscreen'));
}

function masterWord(cur){
  if(!pq || !cur) return;
  const k = String(cur.en || '').trim().toLowerCase();
  const same = w => {
    if(cur.id && w.id) return w.id === cur.id;
    return String(w.en || '').trim().toLowerCase() === k;
  };
  // design/78: official word bank is static read-only — "Mastered" = write the graduation state into prog (exit the study queue), words are not deleted from the pack
  if(wbActive() !== 'custom'){
    cur.cleared = true;
    cur.level = 7;
    cur.lastReview = todayKey();
    cur.nextReview = addDays(todayKey(), 180);
    pq.queue = pq.queue.filter(w => !same(w));
    if(!pq.isWrongReview){
      const s = wbSession();
      if(s && s.date === todayKey()){
        s.planEn = (s.planEn || []).filter(e => e !== k);
        s.queueOrder = (s.queueOrder || []).filter(e => e !== k);
        s.passed = (s.passed || []).filter(e => e !== k);
        pq.initLen = s.planEn.length;
      }
    }
    wbSave();
    if(!pq.isWrongReview) saveDailySession();
    toast('已掌握，该词不再出现在学习中');
    nextQuestion();
    return;
  }
  DATA.words = (DATA.words || []).filter(w => !same(w));
  pq.queue = pq.queue.filter(w => !same(w));
  // Tombstone (same format as words.js deleteWord: 'en:'+lowercase): without a tombstone, cloud sync merge would resurrect mastered words
  if(typeof addWordTombstone === 'function') addWordTombstone(cur.en);   // deletedIds and reverse-tombstone undo are handled internally
  else {
    DATA.deletedIds = DATA.deletedIds || [];
    const _tomb = 'en:' + String(cur.en || '').toLowerCase();
    if(!DATA.deletedIds.includes(_tomb)) DATA.deletedIds.push(_tomb);
  }
  // Remove from today's plan (shrink the denominator, not counted as mastered progress)
  if(!pq.isWrongReview && wbSession() && wbSession().date === todayKey()){
    const s = wbSession();
    s.planEn = (s.planEn || []).filter(e => e !== k);
    s.queueOrder = (s.queueOrder || []).filter(e => e !== k);
    s.passed = (s.passed || []).filter(e => e !== k);
    pq.initLen = s.planEn.length;
  }
  hubSave();
  if(!pq.isWrongReview) saveDailySession();
  toast('已掌握，已从词库删除');
  nextQuestion();
}

// Mastered button: pinned to the tool row below the progress bar (left of the settings button) — at 14:22 the header row kept only chip+number (per design/54 mockup),
// and function buttons moved down as a whole. The button is rebound to the current word on every question; in non-answering states (completion / empty / error) it is removed by removeMasteredBtn.
function ensureMasteredBtn(cur){
  /* 🔴 WD-PAGE-REDESIGN-1 (10-28): she dictated point ② "the Mastered button must not be removed" —
     keep the button, but position it per the final mockup's bottom .bottom-actions: side by side with "Don't know", same height and border radius.
     Originally it was inserted as the first item in the header #wordToolsRow; the final header has no place for it (header is for review/tools),
     putting it there would squeeze out the "previous word" slot.
     Fallback chain: prefer .answer-btns (rebuilt every question, so reinserted each question) → fall back to the header if absent (for compatibility). */
  const row = document.querySelector('#practiceBody .answer-btns') || document.getElementById('wordToolsRow');
  if(!row) return;
  let mb = document.getElementById('masteredBtn');
  if(mb && mb.parentNode !== row){ mb.parentNode.removeChild(mb); mb = null; }
  if(!mb){
    mb = document.createElement('button');
    mb.id = 'masteredBtn';
    mb.type = 'button';
    mb.className = 'mastered-btn';
    mb.title = '已掌握：从词库删除该词（任何学习阶段都直接删除）';
    mb.textContent = '已掌握';
  }
  if(mb.parentNode !== row) row.appendChild(mb);
  mb.onclick = () => masterWord(cur);
}
function removeMasteredBtn(){
  const mb = document.getElementById('masteredBtn');
  if(mb && mb.parentNode) mb.parentNode.removeChild(mb);
}

/* ══════════════════════════════════════════════════════════════════
   WD-DICT-LOG-1 (11-01) · Dictation log (entry + list)
   ──────────────────────────────────────────────────────────────────
   Requirement: the dictation page needs a small "Dictation log" entry; opening it shows which words were dictated and whether each was correct.
   🔴 Scope of this change (not one line beyond these boundaries):
      · Grading / SRS / short-term repetition / daily limit / practiced-today all continue through the existing judge() untouched,
        this change only **records a log entry** before judge, changing no input arguments and reading no return value.
      · The log is stored under a **site-specific localStorage key** (not a DATA field):
        ① It does not participate in cloud sync/merge protocol (no change to the common-merge whitelist);
        ② It does not enter hubSave's whole-package JSON.stringify — the 11-01 word bank freeze was caused by saturating full-package writes,
           adding an array to DATA here would increase the write payload on every answer, the same root cause.
        ③ Consistent with js/wd-dict.js's wdd_key_sound (lightweight preference-like data uses a separate key).
      · No new settings, no toggles, no export/edit/delete — only "entry + list".
   🔴 Styles are injected via <style> in this file (page CSS css/p/practice.css belongs to A2's territory and is not touched here) —
      same pattern as js/exam-timer.js injecting .tmr.
   🔴 Soft navigation re-runs this script via window.eval: function declarations are redefined (idempotent),
      the keydown delegation on document is attached once behind a window guard (lesson from BANK-ESC-DELEGATE-1:
      attaching a bare listener every time a modal opens = leak).
   ══════════════════════════════════════════════════════════════════ */
var WDD_LOG_KEY = 'ielts_hub_wdd_log_v1';
var WDD_LOG_CAP = 300;                      // Keep only the most recent 300 entries: enough to review without bloating storage

function wddLogRead(){
  try{
    var raw = localStorage.getItem(WDD_LOG_KEY);
    var v = raw ? JSON.parse(raw) : null;
    return Array.isArray(v) ? v.filter(function(x){ return x && x.en && x.ts; }) : [];
  }catch(e){ return []; }
}
function wddLogWrite(list){
  try{ localStorage.setItem(WDD_LOG_KEY, JSON.stringify((list || []).slice(0, WDD_LOG_CAP))); }catch(e){}
}
/* Log a record: called before grading. picked = the raw text she typed (not kept when correct, to save space) */
function wddLogAdd(w, picked, ok){
  if(!w || !w.en) return;
  var bk = 'custom';
  try{ if(typeof wbActive === 'function') bk = wbActive(); }catch(e){}
  var list = wddLogRead();
  list.unshift({
    ts: Date.now(),
    d: todayKey(),
    en: String(w.en).trim(),
    ok: !!ok,
    in: ok ? '' : String(picked == null ? '' : picked).trim().slice(0, 40),
    bk: bk
  });
  wddLogWrite(list);
}

function wddLogInjectCss(){
  if(document.getElementById('wddLogCss')) return;
  var st = document.createElement('style');
  st.id = 'wddLogCss';
  st.textContent = ''
    /* Entry: a small text link hugging the dictation hint row, not stealing focus (not placed in the header tool group, to avoid squeezing out mode/settings on mobile) */
    + '#practiceBody .pw-dict-hint .wdd-log-entry{appearance:none;font:inherit;font-size:12px;font-weight:650;'
    +   'color:var(--primary-700,#237a74);background:none;border:0;border-bottom:1px dashed currentColor;'
    +   'padding:0 0 1px;margin-left:2px;cursor:pointer;line-height:1.5}'
    + '#practiceBody .pw-dict-hint .wdd-log-entry:hover{color:var(--primary,#3a9a93)}'
    /* Overlay + card: all dimensions clamped to the viewport, horizontal overflow impossible on mobile */
    + '.wddl-mask{position:fixed;inset:0;z-index:9700;background:rgba(17,24,39,.45);display:flex;'
    +   'align-items:center;justify-content:center;padding:16px;box-sizing:border-box}'
    + '.wddl-card{position:relative;background:var(--surface,#fff);color:var(--ink,#24272c);'
    +   'border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.28);width:min(520px,calc(100vw - 24px));'
    +   'max-height:min(72vh,72dvh);display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box}'
    + '.wddl-head{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--line,#e5e7eb);flex:0 0 auto}'
    + '.wddl-t{font-size:15px;font-weight:800;letter-spacing:-.01em}'
    + '.wddl-sub{font-size:12px;color:var(--muted,#6b7280);font-weight:600}'
    + '.wddl-x{margin-left:auto;width:32px;height:32px;border:none;background:none;border-radius:8px;'
    +   'font-size:19px;line-height:1;color:var(--muted,#6b7280);cursor:pointer;flex:0 0 auto;padding:0}'
    + '.wddl-x:hover{background:var(--surface-2,#f3f4f6);color:var(--ink,#24272c)}'
    + '.wddl-body{overflow-y:auto;overscroll-behavior:contain;padding:6px 0 10px;flex:1 1 auto}'
    + '.wddl-day{font-size:11.5px;font-weight:800;color:var(--muted,#6b7280);letter-spacing:.02em;'
    +   'padding:12px 16px 6px;position:sticky;top:0;background:var(--surface,#fff)}'
    + '.wddl-row{display:flex;align-items:baseline;gap:10px;padding:8px 16px;border-top:1px solid var(--line,#f1f2f4)}'
    + '.wddl-row:first-child{border-top:0}'
    + '.wddl-flag{flex:0 0 auto;width:18px;height:18px;border-radius:50%;font-size:11.5px;font-weight:800;'
    +   'line-height:18px;text-align:center;align-self:center}'
    + '.wddl-ok .wddl-flag{background:var(--primary-soft,#e3f3f1);color:var(--primary-700,#237a74)}'
    + '.wddl-no .wddl-flag{background:rgba(217,120,119,.16);color:#a14542}'
    + '.wddl-en{font-size:14.5px;font-weight:700;overflow-wrap:anywhere;min-width:0}'
    + '.wddl-mine{font-size:12px;color:var(--muted,#6b7280);overflow-wrap:anywhere;min-width:0;margin-left:auto;text-align:right;flex:0 1 auto}'
    + '.wddl-time{font-size:11.5px;color:var(--muted,#6b7280);margin-left:auto;flex:0 0 auto;font-variant-numeric:tabular-nums}'
    + '.wddl-empty{padding:34px 20px;text-align:center;font-size:13px;color:var(--muted,#6b7280);line-height:1.8}'
    + '[data-theme="dark"] .wddl-card{background:#1b1b1b;color:#f2f2f4}'
    + '[data-theme="dark"] .wddl-head,[data-theme="dark"] .wddl-row{border-color:#2e2e32}'
    + '[data-theme="dark"] .wddl-day{background:#1b1b1b}'
    + '[data-theme="dark"] .wddl-x:hover{background:#262626;color:#f2f2f4}'
    + '[data-theme="dark"] .wddl-ok .wddl-flag{background:rgba(58,154,147,.2);color:#7fd6ce}'
    + '@media(max-width:640px){.wddl-card{max-height:78dvh}.wddl-en{font-size:14px}}';
  document.head.appendChild(st);
}

/* Close: only close the one that exists, do not remove the listener (the listener is a permanent delegation, see bindWddLogOnce below) */
function wddLogClose(){
  var m = document.getElementById('wddLogMask');
  if(m && m.parentNode) m.parentNode.removeChild(m);
  document.body.classList.remove('wddl-open');
}

function wddLogRenderBody(list){
  if(!list.length){
    return '<div class="wddl-empty">还没有听写记录。<br>在听写模式里答过的词，会自动记在这里。</div>';
  }
  var today = todayKey();
  var html = '', curDay = null, dayCount = 0, okCount = 0;
  /* Date group headings: today / yesterday / YYYY-MM-DD — grouping only, no new statistics definitions */
  function dayLabel(d){
    if(d === today) return '今天';
    var y = new Date(); y.setDate(y.getDate() - 1);
    if(d === todayKey(y)) return '昨天';
    return d || '更早';
  }
  for(var i = 0; i < list.length; i++){
    var r = list[i];
    if(r.ok) okCount++;
    if(r.d !== curDay){
      if(curDay !== null) dayCount = 0;
      curDay = r.d;
      html += '<div class="wddl-day">' + escapeHtml(dayLabel(curDay)) + '</div>';
    }
    dayCount++;
    var t = new Date(r.ts);
    var hh = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
    html += '<div class="wddl-row ' + (r.ok ? 'wddl-ok' : 'wddl-no') + '">'
      +   '<span class="wddl-flag" aria-hidden="true">' + (r.ok ? '✓' : '✗') + '</span>'
      +   '<span class="wddl-en">' + escapeHtml(r.en) + '</span>'
      +   (r.ok ? '' : '<span class="wddl-mine">' + (r.in ? ('打成 ' + escapeHtml(r.in)) : '没打出来') + '</span>')
      +   '<span class="wddl-time">' + hh + '</span>'
      + '</div>';
  }
  return html;
}

function wddLogOpen(){
  if(!document.body) return;
  if(document.getElementById('wddLogMask')) return;    // Do not stack duplicates if already open
  try{ wddLogInjectCss(); }catch(e){}
  var list = wddLogRead();
  var ok = 0;
  for(var i = 0; i < list.length; i++){ if(list[i].ok) ok++; }
  var mask = document.createElement('div');
  mask.className = 'wddl-mask';
  mask.id = 'wddLogMask';
  mask.innerHTML = '<div class="wddl-card" role="dialog" aria-modal="true" aria-label="听写记录">'
    + '<div class="wddl-head">'
    +   '<span class="wddl-t">听写记录</span>'
    +   '<span class="wddl-sub">共 ' + list.length + ' 题' + (list.length ? (' · 对 ' + ok) : '') + '</span>'
    +   '<button class="wddl-x" id="wddLogClose" type="button" title="关闭" aria-label="关闭">&times;</button>'
    + '</div>'
    + '<div class="wddl-body">' + wddLogRenderBody(list) + '</div>'
    + '</div>';
  document.body.appendChild(mask);
  document.body.classList.add('wddl-open');
  var cb = document.getElementById('wddLogClose');
  if(cb) cb.onclick = wddLogClose;
  /* Click blank overlay area to close (clicking inside the card does not) */
  mask.addEventListener('click', function(e){ if(e.target === mask) wddLogClose(); });
  bindWddLogEsc();
}

/* One permanent Esc delegation: close only when the modal actually exists, never attach twice (even when soft navigation reruns the script there is only one) */
function bindWddLogEsc(){
  if(window.__wddLogEscBound) return;
  window.__wddLogEscBound = true;
  document.addEventListener('keydown', function(e){
    if(e.key !== 'Escape' && e.keyCode !== 27) return;
    if(!document.getElementById('wddLogMask')) return;
    e.stopPropagation();
    wddLogClose();
  }, true);
}

function nextQuestion(){
  if(!pq) return;
  // 9/23 she changed the rule: entering practice/generating a question no longer automatically starts the "vocabulary study" timer — the clock starts only after she answers the first question (judge entry),
  // otherwise time spent "just opening the page for a look" is counted as vocabulary study time.
  try{
    cancelSpeak();
    updateProgBar();
    if(pq.idx >= pq.queue.length){ finishPractice(); return; }
    // 9/25: if the limit is lowered mid-session below the number already studied → stop immediately (she decided: "stop when the limit is hit", not slowly deducting it over another round).
    // Trigger only while this round is not yet finished; on a normal limit hit the finishPractice line above runs first, no duplication.
    if(!pq.isWrongReview && typeof dailyQuotaLeft === 'function' && dailyQuotaLeft() === 0){
      try{ flushPracticed(); const s0 = wbSession(); if(s0 && s0.date === todayKey()){ s0.finished = true; saveDailySession(); } }catch(e){}
      renderQuotaDone(); return;
    }
    const cur = pq.queue[pq.idx];
    if(!cur || cur.en == null || String(cur.en).trim() === ''){
      pq.queue.splice(pq.idx, 1);          // Remove dirty words directly to avoid an infinite loop
      saveDailySession();
      nextQuestion();
      return;
    }
    saveDailySession();   // Record the current word so refresh can restore it
    renderQuestion(cur);
  }catch(err){
    console.error('[practice] nextQuestion 失败', err);
    removeMasteredBtn();   // Error state has no answerable current word: remove the "Mastered" button
    $('#practiceBody').innerHTML = '<div class="q-word">题目渲染失败</div>' +
      '<div class="q-cn">' + escapeHtml(String(err && err.message ? err.message : err)) + '</div>' +
      '<div style="margin-top:16px"><button class="btn" id="skipBad">跳过本题</button> <button class="btn btn-primary" id="retryStart2">重新开始</button></div>';
    const skip = $('#skipBad'), retry = $('#retryStart2');
    if(skip) skip.addEventListener('click', () => { if(pq){ pq.queue.splice(pq.idx, 1); nextQuestion(); } });
    if(retry) retry.addEventListener('click', () => { pq = null; autoStartSeeWord(); });
  }
}

/* Definition trimming in the study scenario (finalized after two rounds of clarification at Zhizhi's request on 9/7): for a single word show only **the most common part of speech** (first POS group)
   and **all Chinese definitions under that POS**; hide the whole subsequent POS groups (starting at "v. xxx"); phrases show all.
   The word bank browsing page still shows all parts of speech + definitions (words.js formatMean); the two scenarios do not affect each other.
   Inline POS at the start of a segment ("n. reason; basis") is promoted into the label slot and returned, avoiding duplicate POS in label + definition.
   POS abbreviation whitelist matching (n/v/vt/vi/adj/adv/prep/…) prevents a segment start like "U.S. price" from being misread as a new POS group and truncated. */
var _RE_POS_SEG = /^(n|v|vt|vi|adj|adv|prep|conj|pron|art|num|int|phrase|phr)\s*\.\s*(.*)$/i;
/* Options for listen-audio / see-word meaning questions should display only Chinese definitions. For phrase banks, cn is in the format "carbon tan | dioxide eryanghuawu" —
   segments separated by a fullwidth vertical bar with an English token at the start of each: those English tokens steal the show in options, so users see "all options are English".
   Here split by the fullwidth vertical bar, strip the leading English token of each segment, keep the Chinese after it; leave non-leading English (e.g. parenthetical notes) untouched, filter empty segments.
   Apply only to phrases (en contains spaces) — single-word banks have cn as pure Chinese + POS abbreviations, so this rule is not applied, to avoid damaging POS labels. */
function pureCn(cn){
  return String(cn || '').split('｜').map(seg => {
    const s = seg.trim();
    if(!s) return '';
    return s.replace(/^[A-Za-z][A-Za-z\-'’.]*\s*/, '').trim();
  }).filter(Boolean).join(' ｜ ');
}
function practiceSense(w){
  const cn = String(w.cn || '').trim();
  if(/\s/.test(String(w.en || '')) || !cn) return { tag: '', cn: pureCn(cn) };   // Phrases / empty definitions: show all (phrase cn has the leading English token stripped)
  const segs = cn.split(/[；;;﹔]/).map(s => s.trim()).filter(Boolean);
  if(!segs.length) return { tag: '', cn };
  const pm = segs[0].match(_RE_POS_SEG);
  const tag = pm ? pm[1].toLowerCase() + '.' : '';
  const parts = [pm ? pm[2] : segs[0]];
  for(let i = 1; i < segs.length; i++){
    if(_RE_POS_SEG.test(segs[i])) break;      // Stop when hitting the next POS group: keep only the most common part of speech
    parts.push(segs[i]);
  }
  return { tag, cn: parts.filter(Boolean).join('；') };
}

/* 10-24 RV-1: the P-3 v2 addition wordSideHtml() (the right-hand "details of this word" sidebar) has been removed entirely
   (she said at 01:1x: "revert to the original look"). All its data came from existing fields and it created nothing new,
   so removing it does not affect any of w.level / w.errTotal / w.lastReview — grading and SRS are unchanged.
   ⚠️ Surgical removal, not a whole-change revert: the 1-1 search card and the login guide bar from the same commit must stay. */

/* WD-PAGE-REDESIGN-1 (10-28): highlight the target word as <mark> in authentic example sentences (final form .example mark).
   Key points: ① escapeHtml the whole string first, then wrap only "the word itself" in mark — reversing the order escapes the mark tags too;
        ② case-insensitive; ③ use \b word boundaries to try to highlight whole words only (species does not match subspecies);
        ④ replace only the first occurrence (if the same word appears twice in one sentence, highlight the first only; more looks cluttered);
        ⑤ escape regex metacharacters (the phrase bank contains spaced entries, and future entries like "e.g." must also be safe). */
function highlightWord(sentence, word){
  const safe = (typeof escapeHtml === 'function') ? escapeHtml(sentence) : String(sentence || '');
  const w = String(word || '').trim();
  if(!w) return safe;
  const escRe = (typeof escapeHtml === 'function') ? escapeHtml(w) : w;
  const reSrc = escRe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try{
    const re = new RegExp('\\b(' + reSrc + ')\\b', 'i');
    if(re.test(safe)) return safe.replace(re, '<mark>$1</mark>');
    /* For phrases / hyphenated words where \b boundaries do not apply, fall back to "first occurrence without boundaries" */
    const re2 = new RegExp(reSrc, 'i');
    if(re2.test(safe)) return safe.replace(re2, '<mark>$&</mark>');
  }catch(e){}
  return safe;
}

function renderQuestion(cur, isRehold){
  if(!pq) return;
  pq.answer = cur;
  ensureWordV12(cur);    // design/77: applyOverdue is retired — overdue is expressed naturally by p decay (question sorting is ascending p, so the fastest-forgetting words are tested first)
  const c = pc();
  pq.revealed = false;
  pq._picked = false;
  pq._qStartAt = Date.now();   // ETA: answer start time for this question (reset on retest/requeue, repeated answering time accumulates naturally; memory only, not persisted)
  // Listen-to-audio meaning questions: decide this question's presentation mode. On retest (isRehold) keep the original mode (do not let the user switch a question from audio to visual).
  // Mixed mode has been deleted (11-01 her instruction: "delete that mixed mode, just three modes is enough").
  if(!isRehold || !pq._curQMode){
    pq._curQMode = (c.questionMode === 'audio') ? 'audio'
      : (c.questionMode === 'dictation') ? 'dictation'
      : (c.questionMode === 'self') ? 'self'
      : 'visual';
  }
  /* 11-20 smart mode: when the current word bank is smart, each question overrides the global questionMode with the word's _smartMode.
     Word objects were annotated with _smartMode (dictation/audio/visual) in wordbank.js's _smartReady().
     On isRehold (on-the-spot retest) keep the original _curQMode, do not re-override by word. */
  if(!isRehold && typeof wbActive === 'function' && wbActive() === 'smart' && cur._smartMode){
    pq._curQMode = cur._smartMode;
  }
  /* WD-DICT-MODE-1 (10-31): dictation mode. Same form as listen-to-audio meaning questions (English stem hidden, only IPA + speaker left),
     with exactly one difference — **options change from "choose the meaning" to "choose the spelling"** (four spelling variants).
     🔴 The grading chain is not changed at all: options still carry data-en, clicks still go through judge(cur, dataset.en, dataset.en===cur.en),
        so SRS / short-term repetition / statistics / Mastered / Don't Know all continue as before; there is no second grading system. */
  const audioMode = (pq._curQMode === 'audio');
  const dictMode  = (pq._curQMode === 'dictation');
  const selfMode  = (pq._curQMode === 'self');   // WORDBOOK-UX-1: self-assessment in three tiers (user rates after flipping the card)
  /* When entering dictation/audio directly from the settings page, the header mode pill may still show the old value;
     sync it once against this question's actual mode so the generic framework's copy matches the middle answering area. */
  try{ if(typeof window.__wdSyncMode === 'function') window.__wdSyncMode(); }catch(e){}

  /* Dictation only needs spelling and does not need the "definition collision" criterion used for definition distractors; it has its own generator */
  const opts = selfMode ? [] : (dictMode ? genDictationOptions(cur, wbWords()) : genDistractors(cur, wbWords()));

  let html = '';
  // ── Top area: previous-word review ──
  let top = '';
  // 9/26 fix: the old condition for "previous-word review", `pq.idx > 0`, was never true — pq.idx stays 0 throughout (passed words are always
  // removed by splice(idx,1) and the head slides to idx, so it never increments) → the review area never rendered. Changed to record the previous question via pq.lastEn.
  // (isRehold = retesting the same word on the spot, the review stays unchanged)
  const _lastEn = (!isRehold && pq.lastEn) ? pq.lastEn : '';
  if(_lastEn){
    const last = (typeof findWordByEn === 'function') ? findWordByEn(_lastEn) : null;
    if(last) top += '<div class="last-word">' +
      '<span class="lw-en">← ' + escapeHtml(last.en) + '</span>' +
      (last.ipa ? '<span class="lw-ipa">' + escapeHtml(last.ipa) + '</span>' : '') +
      (last.cn ? '<span class="lw-cn">' + escapeHtml(practiceSense(last).cn) + '</span>' : '') +
      '</div>';
  }
  /* 🔴 WD-PAGE-REDESIGN-1 (10-28): she dictated point ⑦ to place "previous word" in the **top-left corner** (header).
     Previously the question body also had a review strip above it, "← actually /IPA/ definition" (.last-word),
     duplicating the header one — the same information in two places is the "clutter" she described.
     Keep the header one (clicking it opens the whole old word card), stop rendering the strip in the body.
     ⚠️ The container .practice-topzone is still emitted as an empty shell — common.css's fit layout sizes against it,
        removing the node outright would change vertical spacing (no shared-layer changes needed; this file is enough). */
  html += '<div class="practice-topzone"></div>';

  // ── Main area ──
  // 🔴 WD-PAGE-REDESIGN-1 (10-28): she approved the final mockup design/ssr-practice-final-2026-10-28.html, implemented point by point.
  //   Of the 11 points she dictated at 15:0x, these three directly concern this section:
  //   ① Top should show an authentic example sentence (highlight the target word) — the word bank json's `eg` field already stores original example sentences (all four banks lstext/rdtext/phr/lstans),
  //      so no data needs to be invented; the aw l / qstem banks have no eg, leave it empty there rather than fabricating.
  //   ⑤ Remove the "correct / incorrect" line of text — previously judge() wrote "✓ definition" into #pwCn;
  //      now #pwCn is used only to "reveal the definition after answering", with ✓/✗ prefixes removed and no more "correct/incorrect" sentence.
  //   ⑩ Redo the play button — the new .wd-sound round button sits to the right of the IPA (final form), the old full-width #qSpeaker horn is removed.
  // The Mastered button has been moved up to the top word-stats row (see ensureMasteredBtn); no buttons in the question stem area.
  // 🔴 WD-PAGE-REDESIGN-1 (10-28): her dictated point ① calls for an "authentic example sentence at the top".
  //   The data is already in the word bank json (every word in rdtext/lstext/lstans/phr has an `eg` field storing an original sentence),
  //   but js/wordbank.js's obBankReady() only copied en/cn/pos/ipa/sl when building the word list — **eg was not copied** —
  //   That file is the shared layer (shared by practice.html and home.html), A2 does not touch it.
  //   Page-layer solution: practice.html lazy-loads its own read-only en -> eg mapping by wordbook id (window.wdGetExample),
  //   this section is only responsible for consuming it. If it cannot be obtained, leave it blank and never fabricate data —— her exact words: "words in the wordbook that lack an example field can be left blank for now, do not fabricate data".
  const _eg = (function(){
    try{
      if(typeof window.wdGetExample === 'function') return String(window.wdGetExample(cur) || '').trim();
    }catch(e){}
    return (cur.eg && String(cur.eg).trim()) ? String(cur.eg).trim() : '';
  })();
  /* WD-DICT-MODE-1: dictation and listening-sound share the ".pw-audio" CSS for the "hide the question stem" behavior,
     the only difference is the hint text (choose the definition / choose the spelling) and the label. */
  const hideStem = (audioMode || dictMode);
  /* WORDBOOK-UX-1: normalize IPA to "one layer of slashes" (matching the single-slash style of the layout she approved).
     Two data sources: the official wordbook ipa already carries slashes (e.g. /ˈænəlaɪz/), while the import/completion path in
     words.js stores the bare string with slashes stripped (e.g. ˈænəlaɪz). The old template always wrapped another layer of slashes,
     so official words displayed with two layers of slashes. Here we normalize: if it already has slashes, output as-is; only bare strings get slashes added —— both sources then show exactly one layer. */
  const _ipaTx = (function(){
    var s = String((cur && cur.ipa) || '').trim();
    if(!s) return '&nbsp;';
    return escapeHtml(/^\/.*\/$/.test(s) ? s : '/ ' + s + ' /');
  })();
  html += '<div class="practice-word-area' + (hideStem ? ' pw-audio' : '') + (dictMode ? ' pw-dict' : '') + '">' +
    '<div class="pw-en"><span class="pw-en-tx">' + escapeHtml(cur.en) + '</span></div>' +
    '<div class="pw-ipa"><span class="pw-ipa-tx">' + _ipaTx + '</span>' +
      '<button class="wd-sound" id="qSpeaker" type="button" title="再读一遍" aria-label="播放发音">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></svg>' +
      '</button>' +
    '</div>' +
    /* WD-DICT-LOG-1 (11-01): add a small "dictation record" entry at the tail of the dictation hint line.
       Placed here rather than in the header tool group: on the mobile layout the header top-right already holds mode/settings/fullscreen, adding a fourth button would crowd out the mode button. */
    (dictMode ? '<div class="pw-audio-hint pw-dict-hint"><span class="pw-dict-tag">听写模式</span>听发音，打出单词 · 点喇叭重播'
              + '<button class="wdd-log-entry" id="wddLogEntry" type="button">听写记录</button></div>'
              : (audioMode ? '<div class="pw-audio-hint">听发音，选释义 · 点喇叭重播</div>' : '')) +
    '<div class="pw-cn" id="pwCn"></div>' +
    /* Dictation mode does not show real-exam example sentences —— the examples already carry the target word's spelling, which is like printing the answer on the question stem;
       the three-level self-assessment follows the same rule: examples should appear only after "show meaning", not be printed prematurely on the question stem (WORDBOOK-UX-1) */
    (_eg && !dictMode && !selfMode ? '<p class="wd-example" id="wdExample">' + highlightWord(_eg, cur.en) + '</p>' : '') +
  '</div>';

  // ── Option grid: four-cell grid on desktop / four horizontal bars on mobile (final version switches columns at 700 via @media) ──
  html += '<div class="opts-grid" id="opts"></div>';
  /* ⑥ "Don't know" does not learn dictation: keep the original long bar, the same width as the options above (final version .bottom-actions = flex:1 full width).
     The old full-width #qSpeaker speaker has been removed (the play button is merged into the IPA line, see above). */
  html += '<div class="answer-btns"><button class="abtn abtn-unknown" id="unknownBtn" title="不知道">不知道</button>'
        + '<button class="abtn abtn-undo" id="wbUndoBtn" type="button" title="撤销上一词，重新评级" hidden>↶ 撤销上一词</button></div>';
  /* 🔴 WD-PAGE-REDESIGN-4 item ③ (she said at 21:2x "we also need to add one down there, a speaker button for playback volume"):
     Compare with the reference app —— there is a speaker above the word area and another one in the lower part of the page. We originally had only the one to the right of the IPA (32px transparent,
     and she never saw it), so this round: ① change the IPA one to a 40px solid circular button (changed in CSS); ② add another **text-bearing** speaker
     below the bottom button row, clearly labeled "read again", so like the reference app there are two clickable spots, upper and lower.
     🔴 Only adds buttons + binds new events; the grading/SRS/option logic is not touched at all; both spots call the same speakN, no duplicated pronunciation logic. */
  html += '<div class="wd-bottom-audio"><button class="wd-audio-btn" id="wdBottomSpeaker" type="button" title="再读一遍" aria-label="播放发音">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></svg>' +
      '<span>再读一遍</span>' +
    '</button></div>';
  /* WD-PAGE-REDESIGN-2: keep only the single daily-quota progress bar in the header #progBarWrap;
     no second progress bar is generated inside the question block. */

  const body = $('#practiceBody');
  body.innerHTML = html;
  /* WORDBOOK-UX-1: the IPA toggle only hides the IPA text (the speaker sits inside .pw-ipa, the whole block cannot be hidden); self-mode lets the in-page CSS hide "don't know" and change the option-area layout */
  body.classList.toggle('wb-hide-ipa', c.showIpa === false);
  body.classList.toggle('self-mode', !!selfMode);
  /* 🔴 DICT-HEADER-SLIM-1 (11-03): in dictation mode, turn example sentences off completely.
     Original logic had two spots: ① the renderQuestion template already does not output .wd-example for dictMode;
     ② practice.html's refreshExampleFor(), once the example-sentence table arrives asynchronously, only checks "does #wdExample exist" and backfills ——
       it does not look at the mode, so in dictation mode a real-exam sentence containing the target word's spelling gets backfilled (equivalent to printing the answer on the question stem;
       the "Most species use camouflage…" sentence in her screenshot came exactly from this).
     This version inserts a hidden placeholder at render time first: if #wdExample exists → refreshExampleFor returns immediately;
     conversely it does not affect look-word-choose-meaning / listen-and-choose-meaning (those two modes re-render the whole HTML block, the placeholder does not carry over).
     This is the only logic change outside grading in this whole task; grading/SRS/persistence are not touched at all. */
  if(dictMode || selfMode){
    var _ar = document.querySelector('#practiceBody .practice-word-area');
    if(_ar && !document.getElementById('wdExample')){
      var _ph = document.createElement('p');
      _ph.id = 'wdExample'; _ph.className = 'wd-example'; _ph.hidden = true;
      _ar.appendChild(_ph);
    }
  }
  /* WD-DICT-TYPE-1 (her verbal order on 11-01): dictation mode switches to typing —— no longer renders four-choice spelling variants,
     instead "hear the pronunciation → type the word on the keyboard → per-key typing sound + correct/wrong feedback sound" (audio assets and logic live in js/wd-dict.js,
     the same set as her own sentence-typing site). Judging goes through the existing judge(cur, input value, right/wrong):
     SRS / short-interval repetition / statistics / mastered / don't-know all carry over, there is no second set of judging. */
  if(dictMode){
    $('#opts').innerHTML = '';
    try{
      /* WD-DICT-LOG-1 (11-01): dictation record —— this task only adds one "accounting" step before and after judging,
         grading/SRS/short-interval/statistics/daily cap are not touched at all (judge is called as-is, no return value, no parameter changes). */
      window.__wdJudge = (c2, picked, ok, isUnknown) => {
        try{ wddLogAdd(c2, picked, ok); }catch(e){}
        try{ judge(c2, picked, ok, !!isUnknown); }
        finally{
          /* Wrong dictation answers do not enter the "re-render after the pause": keep the current input line so she can keep typing.
             Clear the pause timer judge just scheduled, to avoid this question being re-rendered a few seconds later. */
          try{
            if(pq){ clearTimeout(pq._holdTimer); pq._holdTimer = null; pq._holdCur = null; }
          }catch(e){}
          try{ if(window.WD_DICT && window.WD_DICT.afterJudge) window.WD_DICT.afterJudge(c2, ok); }catch(e){}
        }
      };
      if(window.WD_DICT && window.WD_DICT.mount) window.WD_DICT.mount(cur);
      else { /* Fallback when wd-dict.js is not ready: fall back to four-choice spelling (old form, answerable without getting stuck) */
        $('#opts').innerHTML = opts.map((o, i) =>
          '<button class="opt-big opt-big-dict" data-en="' + escapeHtml(o.en) + '" data-idx="' + i + '" title="选项 ' + (i + 1) + '">' +
          '<span class="opt-big-tag opt-big-letter">' + String.fromCharCode(65 + i) + '</span>' +
          '<span class="opt-big-spell">' + escapeHtml(o.en) + '</span></button>').join('');
        bindOpts(cur);
      }
    }catch(e){ try{ console.error('[wd-dict] mount failed', e); }catch(_e){} }
  } else if(selfMode){
    renderSelfMode(cur);     /* WORDBOOK-UX-1: show meaning → three-level self-assessment */
  } else {
  $('#opts').innerHTML = opts.map((o, i) => {
    const ps = practiceSense(o);
    const tag = singlePos(o.pos) || ps.tag || inferPos(o.en) || '';
    /* Her verbal item ⑨ "no need to write the keyboard-shortcut words" —— key-position hints like "(press 1)" in the title are removed as well,
       keeping only "Option N" for screen readers and hover positioning. */
    return '<button class="opt-big" data-en="' + escapeHtml(o.en) + '" data-idx="' + i + '" title="选项 ' + (i + 1) + '">' +
      '<span class="opt-big-tag">' + escapeHtml(tag) + '</span>' +
      '<span class="opt-big-cn">' + escapeHtml(ps.cn) + '</span>' +
      '<span class="opt-big-en"></span>' +
    '</button>';
  }).join('');
  bindOpts(cur);
  }
  // 9/26: record the "previous question" (not reading pq.idx —— that value is always 0), used to produce the review bar when the next question renders; retaking does not overwrite it
  // 🔴 WD-PAGE-REDESIGN-1 (10-28): the top-left of the header should show "the previous word" (her verbal item ⑦).
  //   Note: pq.lastEn's semantics are "the current question" (overwritten with cur right after rendering); the previous word to actually display is the local _lastEn ——
  //   also saved to pq._prevEn for practice.html's syncPrevWord() to read, to avoid displaying the current word as the previous word.
  /* 🔴 WD-DICT-TYPE-2 (A1 live test on 11-02): dictation mode must hide the "previous" strip entirely ——
     the dictation question stem is deliberately hidden anyway (only IPA remains), while the header "previous xxx" capsule prints the **previous word's English spelling**;
     on question 1, pq.lastEn had already been written as the current word by the previous render, so the live screen showed "previous analyse" while this question's answer is exactly analyse,
     which is equivalent to printing the answer directly. So dictation mode always clears _prevEn, letting practice.html's syncPrevWord() take the hidden branch.
     The other two modes (look-word-choose-meaning / listen-and-choose-meaning) are unchanged in a single character. */
  if(dictMode){ pq._prevEn = ''; }
  else if(!isRehold && _lastEn) pq._prevEn = _lastEn;
  if(!isRehold) pq.lastEn = String(cur.en).trim().toLowerCase();
  if(typeof window.syncPrevWord === 'function'){ try{ window.syncPrevWord(); }catch(e){} }
  const left0 = document.getElementById('unknownBtn');
  if(left0) left0.onclick = dictMode && window.WD_DICT && window.WD_DICT.unknown
    ? () => window.WD_DICT.unknown(cur)
    : () => judge(cur, null, false, true);
  ensureMasteredBtn(cur);
  /* WORDBOOK-UX-1: the undo button is rebuilt with each question → rebind per question; visibility follows a single-slot snapshot within the 8-second window */
  var _undoBtn = document.getElementById('wbUndoBtn');
  if(_undoBtn) _undoBtn.onclick = () => undoLast();
  syncUndoBtn();
  /* 10-24 RV-1: revert P-3 v2's "collapse the bottom tool row in answering state" —— the bottom speaker has been restored to output,
     so the tool row comes back with it (#practiceTools is no longer forced to display:none).
     qSpeakerInline (the one next to the word) was removed along with the DOM; here only #qSpeaker is recognized again. */
  const qsp = document.getElementById('qSpeaker');
  if(qsp) qsp.onclick = () => speakN(cur.en);
  /* WD-PAGE-REDESIGN-4: the text-bearing speaker at the bottom (her item ③) —— same speakN set as the IPA one, no duplicated pronunciation logic */
  const bsp = document.getElementById('wdBottomSpeaker');
  if(bsp) bsp.onclick = () => speakN(cur.en);
  /* WD-DICT-LOG-1 (11-01): dictation-record entry. The DOM is rebuilt per question, so rebind per question (direct onclick assignment is idempotent) */
  const wle = document.getElementById('wddLogEntry');
  if(wle) wle.onclick = () => { try{ wddLogOpen(); }catch(e){ try{ console.error('[wdd-log] open failed', e); }catch(_e){} } };
  /* MODE-DOUBLE-READ-1 (11-03): these two lines originally each scheduled a bare setTimeout(300); switch to _scheduleAutoSpeak
     for unified deduplication —— the same word is auto-read at most once within 800ms; mode switching/re-rendering never stack reads. Manual speakers are unaffected. */
  if(c.autoPlay) _scheduleAutoSpeak(cur.en, 300);   // When autoPlay=false, no auto speech; only manual speaker clicks
  if((audioMode || dictMode) && !c.autoPlay) _scheduleAutoSpeak(cur.en, 300);   // Listening-sound / dictation questions must be spoken first: even with auto-play off, this question forces one read (the speaker allows manual replay)
  if(!hideStem) fitWordOneLine();   // 9/9: right after rendering, adapt the font size by word length (for modes with a hidden question stem, recompute after revealing)
}

// 9/9 Zhizhi's requirement: the question-stem word is fixed to a single line, font size auto-shrinks by length (long words get smaller, short words unchanged).
// Approach: first clear the inline font-size to get the CSS baseline (since 9/13 unified to 38px for fullscreen/non-fullscreen, 32px for short screens),
// then decrement by 1px at a time until scrollWidth no longer overflows the container width; floor of 15px (≈36 characters still fits one line).
function fitWordOneLine(){
  const el = document.querySelector('#practiceBody .pw-en');
  if(!el) return;
  el.style.fontSize = '';                    // Restore the baseline value → after switching fullscreen / changing window size, the correct starting point can be re-obtained
  const max = el.clientWidth;
  if(!max) return;
  let size = parseFloat(getComputedStyle(el).fontSize);
  if(!size) return;
  let guard = 40;
  while(el.scrollWidth > max + 1 && size > 15 && guard--){
    size -= 1;
    el.style.fontSize = size + 'px';
  }
}
window.addEventListener('resize', () => {
  clearTimeout(window._fitWordT);
  window._fitWordT = setTimeout(fitWordOneLine, 160);
});

// Option click → immediately judge right/wrong (right=known, wrong=unknown); no separate "known" button is set up
function bindOpts(cur){
  document.querySelectorAll('#opts .opt-big').forEach(b => {
    b.addEventListener('click', () => {
      // 9/24 her requirement: during the forced pause after a wrong answer, actively clicking the correct answer → immediately settle as "retake correct" and jump to the next question,
      // no need to wait out wrongHoldMs; if not clicked, or a wrong option is clicked → still wait out the full pause before the retake (judge's rehold branch).
      if(pq.revealed && pq._holdTimer){
        if(b.dataset.en !== cur.en) return;            // A click on the wrong one does not count
        const c2 = pq._holdCur || cur;
        clearTimeout(pq._holdTimer); pq._holdTimer = null; pq._holdCur = null;
        pq.revealed = false;
        shortLineCorrect(c2, todayKey(), String(c2.en).trim().toLowerCase());
        ensureAnswerSaved();   // PERF-WRITE-1: the same "write to disk only once" rule (supplementary write for re-practicing wrong words / crossing days)
        updateProgBar();
        updateWordStats();
        nextQuestion();
        return;
      }
      if(pq.revealed || pq._picked) return;
      pq._picked = true;
      judge(cur, b.dataset.en, b.dataset.en === cur.en, false);
    });
  });
}

/* Unified exit for short-interval correct answers (9/24): judge()'s normal answering and "clicking the correct answer during the wrong-answer pause" go through exactly the same rule,
   to avoid two lines each writing their own version and producing inconsistent counts. n = the number of **consecutive** correct answers in this round (including this one; cleared to zero by judge's error branch on a wrong answer);
   only when consecutive reaches SHORT_PASS is it promoted to pass, otherwise it is inserted back every gapFor(n) words. Returns 'pass' / 'requeue'. */
function shortLineCorrect(cur, today, k){
  const n = (cur.shortCount || 0) + 1;
  pq.reholdMap[k] = 0;                           // Already answered correctly, clear the retake chain
  if(n >= SHORT_PASS){
    promoteLongTerm(cur, today);
    pq.queue.splice(pq.idx, 1);
    pq.correct++;
    pq.passed.push(k);
    pq.shortMode.delete(k);
    if(!pq.counted.has(k)){ pq.counted.add(k); pq.total++; }   // 3 consecutive correct answers reached, only then does it count as passed
    if(!pq.isWrongReview){ const _ws = wbSession(); if(_ws) _ws.total = pq.total; }
    return 'pass';
  }
  cur.shortCount = n;                            // Record progress (persisted, so continued study can pick up where it left off)
  cur.lastPracticeAt = Date.now();               // design/84: answering correctly mid-short-interval is still practice; progress must propagate out with the last practitioner
  pq.queue.splice(pq.idx, 1);
  const gap = gapFor(cur, n);                    // n=1→gap 2, n=2→gap 4 (harder words are denser); n=3 has already passed and does not go through here
  const pos = Math.min(pq.queue.length, pq.idx + gap);
  if(pos >= pq.queue.length) pq.queue.push(cur);
  else pq.queue.splice(pos, 0, cur);
  return 'requeue';
}

/* =====================================================================
   WORDBOOK-UX-1 (the layout she approved on 11-10): undo + three-level self-assessment
   · Undo uses "whole-snapshot restore": judging changes the word object's progress fields, splices the queue, changes pq counters,
     markPracticed, recordDailyWrong, writes session; the DHP formula is irreversible, never reverse-calculate field by field.
   · Single slot: only the "most recent judgment" can be undone. A new judgment overwrites the old snapshot (starting the next question = giving up undo of the previous one).
   · 8-second window; even if it has already auto-advanced to the next word within the window, that word can still be pulled back to the head of the queue for re-rating.
   · self three levels: know → passed word, completely don't know → wrong answer, retake this round, a bit stuck → fuzzy scheduling, pass this round.
   All reuse the existing promote/demote/judge, no second set of judging is invented.
   ===================================================================== */
var WB_PROG_KEYS = ['level','nextReview','errTotal','errStreak','okStreak','lastReview','cleared',
                    'shortCount','lastShortTouch','cleanRounds','hist','resetEpoch','dd','dh',
                    'mcDue','hardWord','keyWord','ts','lastPracticeAt'];
function _wbDeep(v){ try{ return JSON.parse(JSON.stringify(v)); }catch(e){ return v; } }
/* Take the array reference of today's wrong-word bucket (judging only pushes into it, never replaces the reference) —— for undo to backfill in place */
function _wbWrongHost(){
  try{
    var t = todayKey(), a = (typeof wbActive === 'function') ? wbActive() : 'custom';
    if(a === 'custom') return (DATA.dailyWrong || {})[t] || null;
    var rec = (window.__OB && window.__OB.banks && window.__OB.banks[a]) || null;
    return (rec && rec.wrong) ? (rec.wrong[t] || null) : null;
  }catch(e){ return null; }
}
function pushUndoSnapshot(cur){
  if(!pq) return;
  try{
    var live = (typeof findWordByEn === 'function') ? (findWordByEn(cur && cur.en) || cur) : cur;
    var word = {};
    WB_PROG_KEYS.forEach(function(k){ if(live && live[k] !== undefined) word[k] = _wbDeep(live[k]); });
    var host = _wbWrongHost();
    var s = wbSession();
    pq.undoStack = [{
      en: String(cur && cur.en || '').trim().toLowerCase(),
      word: word,
      queueEn: (pq.queue || []).map(function(w){ return String(w && w.en || '').trim().toLowerCase(); }),
      correct: pq.correct, total: pq.total, initLen: pq.initLen,
      passed: (pq.passed || []).slice(),
      counted: pq.counted ? Array.from(pq.counted) : [],
      stats: Object.assign({}, pq.stats || {}),
      wrongList: (pq.wrongList || []).slice(),
      shortMode: pq.shortMode ? Array.from(pq.shortMode) : [],
      attempts: Object.assign({}, pq.attempts || {}),
      reholdMap: Object.assign({}, pq.reholdMap || {}),
      streak: pq.streak || 0, maxStreak: pq.maxStreak || 0, xp: pq.xp || 0,
      lastEn: pq.lastEn || null, _prevEn: pq._prevEn || '',
      curQMode: pq._curQMode || 'visual',
      practicedWords: (function(){ try{ return (wbPracticed().words || []).slice(); }catch(e){ return []; } })(),
      practicedMem: (function(){ try{ return Array.from(practicedSet()); }catch(e){ return []; } })(),
      wrongHost: host,
      wrongArr: host ? host.slice() : null,
      session: s ? _wbDeep(s) : null
    }];
    pq._undoHideAt = Date.now() + 8000;
    clearTimeout(pq.undoTimer);
    pq.undoTimer = setTimeout(function(){ if(pq){ pq.undoStack = []; } syncUndoBtn(); }, 8000);
    syncUndoBtn();
  }catch(e){ try{ console.error('[wb-undo] snapshot failed', e); }catch(_e){} }
}
function syncUndoBtn(){
  var b = document.getElementById('wbUndoBtn');
  if(!b) return;
  var show = !!(pq && pq.undoStack && pq.undoStack.length && Date.now() < (pq._undoHideAt || 0));
  b.hidden = !show;
}
function undoLast(){
  if(!pq || !pq.undoStack || !pq.undoStack.length) return;
  /* Cancel the auto-advance / wrong-answer retake pause that has not fired yet */
  clearTimeout(pq.advanceTimer); pq.advanceTimer = null;
  clearTimeout(pq._holdTimer);  pq._holdTimer = null; pq._holdCur = null;
  clearTimeout(pq.undoTimer);
  var s = pq.undoStack.pop();
  pq.undoStack = [];
  try{
    /* ① Restore the word object's progress fields wholesale (anything promote/demote wrote is overwritten back) */
    var w = (typeof findWordByEn === 'function') ? findWordByEn(s.en) : null;
    if(w){
      WB_PROG_KEYS.forEach(function(k){
        if(s.word[k] === undefined) delete w[k];
        else w[k] = _wbDeep(s.word[k]);
      });
    }
    /* ② Rebuild the queue in pre-judgment order (spliced-out words return to the head of the queue) */
    pq.queue = (s.queueEn || []).map(function(en){ return findWordByEn(en); }).filter(Boolean);
    pq.idx = 0;
    /* ③ Restore pq counters */
    pq.correct = s.correct; pq.total = s.total; pq.initLen = s.initLen;
    pq.passed = (s.passed || []).slice();
    pq.counted = new Set(s.counted || []);
    pq.stats = Object.assign({}, s.stats || {});
    pq.wrongList = (s.wrongList || []).slice();
    pq.shortMode = new Set(s.shortMode || []);
    pq.attempts = Object.assign({}, s.attempts || {});
    pq.reholdMap = Object.assign({}, s.reholdMap || {});
    pq.streak = s.streak; pq.maxStreak = s.maxStreak; pq.xp = s.xp;
    pq.lastEn = s.lastEn; pq._prevEn = s._prevEn; pq._curQMode = s.curQMode;
    /* ④ Persistence layer: practiced today (disk + memory), today's wrong-word bucket, today's session */
    try{ wbPracticed().words = (s.practicedWords || []).slice(); }catch(e){}
    _practicedSet = new Set(s.practicedMem || []);
    _practicedDirty = 0; _practicedFlushAt = Date.now();
    if(s.wrongHost){
      s.wrongHost.length = 0;
      (s.wrongArr || []).forEach(function(x){ s.wrongHost.push(x); });
    }else{
      /* There was no today's wrong-word bucket before judging: judging created it, so remove it */
      try{
        var t = todayKey(), a = (typeof wbActive === 'function') ? wbActive() : 'custom';
        if(a === 'custom'){ if(DATA.dailyWrong) delete DATA.dailyWrong[t]; }
        else { var rec = (window.__OB && window.__OB.banks && window.__OB.banks[a]) || null; if(rec && rec.wrong) delete rec.wrong[t]; }
      }catch(e){}
    }
    var sess = wbSession();
    if(sess && s.session){
      Object.keys(sess).forEach(function(k){ if(!(k in s.session)) delete sess[k]; });
      Object.keys(s.session).forEach(function(k){ sess[k] = _wbDeep(s.session[k]); });
    }
    /* ⑤ Write to disk once */
    try{ wbSave(); }catch(e){}
    try{ if(typeof hubSave === 'function') hubSave(); }catch(e){}
    /* ⑥ Return to that word to re-rate */
    pq.revealed = false; pq._picked = false; pq._selfRevealed = false;
    pq._qStartAt = Date.now();
    renderQuestion(pq.queue[pq.idx] || w);
    updateProgBar(); updateWordStats();
    if(typeof toast === 'function') toast('已退回上一个词，可重新评级');
  }catch(e){ try{ console.error('[wb-undo] restore failed', e); }catch(_e){} }
  syncUndoBtn();
}

/* Three-level self-assessment: only responsible for flipping the card and wiring the three levels to existing judging, does not change judge semantics */
function renderSelfMode(cur){
  var box = document.getElementById('opts');
  if(!box) return;
  pq._selfRevealed = false;
  box.innerHTML =
    '<button class="wb-self-reveal" id="wbSelfReveal" type="button">显示意思</button>' +
    '<div class="wb-self-mean" id="wbSelfMean" hidden></div>' +
    '<div class="wb-self-grades" id="wbGradeBtns" hidden>' +
      '<button class="wb-grade g1" data-g="认识" type="button">认识<small>下次晚点再见</small></button>' +
      '<button class="wb-grade g2" data-g="有点卡" type="button">有点卡<small>很快再出现</small></button>' +
      '<button class="wb-grade g3" data-g="完全不会" type="button">完全不会<small>本轮就再练</small></button>' +
    '</div>';
  var rev = document.getElementById('wbSelfReveal');
  if(!rev) return;
  rev.onclick = function(){
    if(!pq || pq._selfRevealed) return;
    pq._selfRevealed = true;
    rev.hidden = true;
    var cn = cur.cn ? practiceSense(cur).cn : '';
    var eg = '';
    try{ if(typeof window.wdGetExample === 'function') eg = String(window.wdGetExample(cur) || '').trim(); }catch(e){}
    if(!eg && cur.eg) eg = String(cur.eg).trim();
    var mean = document.getElementById('wbSelfMean');
    if(mean){
      mean.innerHTML = '<div class="sm-cn">' + escapeHtml(cn) + '</div>' +
        (eg ? '<div class="sm-eg">' + highlightWord(eg, cur.en) + '</div>' : '');
      mean.hidden = false;
    }
    var pcn = document.getElementById('pwCn');
    if(pcn && cn) pcn.textContent = cn;
    var gb = document.getElementById('wbGradeBtns');
    if(gb){
      gb.hidden = false;
      [].forEach.call(gb.children, function(b){
        b.onclick = function(){ settleSelfGrade(b.getAttribute('data-g'), cur); };
      });
    }
  };
}
function settleSelfGrade(grade, cur){
  if(!pq || pq.revealed) return;
  if(typeof toast === 'function') toast('记下了：' + grade);
  var gb = document.getElementById('wbGradeBtns');
  if(gb){ gb.style.pointerEvents = 'none'; gb.style.opacity = '.55'; }
  if(grade === '认识'){ judge(cur, cur.en, true, false); return; }       /* Reuse passed-word + auto-advance */
  if(grade === '完全不会'){ judge(cur, null, false, true); return; }      /* Reuse wrong-answer retake this round */
  /* A bit stuck: fuzzy → schedule by forgetting curve (reappear tomorrow), pass this round, no retake */
  pushUndoSnapshot(cur);
  pq.revealed = true;
  cur = findWordByEn(cur && cur.en) || cur;
  var k = String(cur.en).toLowerCase();
  var today = todayKey();
  try{ markPracticed(cur.en); }catch(e){}
  if(!pq.counted) pq.counted = new Set();
  pq.stats.unknown++;
  demoteLongTerm(cur, today, false);
  pq.queue.splice(pq.idx, 1);
  pq.correct++;
  pq.passed.push(k);
  if(!pq.counted.has(k)){ pq.counted.add(k); pq.total++; }
  if(!pq.isWrongReview){ var _ws = wbSession(); if(_ws) _ws.total = pq.total; }
  updateProgBar(); updateWordStats(); ensureAnswerSaved();
  var c = pc();
  clearTimeout(pq.advanceTimer);
  pq.advanceTimer = setTimeout(function(){ pq.advanceTimer = null; if(pq && pq.revealed){ nextQuestion(); } }, c.autoNextDelay);
}

// Unified handling of one answer (4-choice direct judging / clicking "completely don't know").
// Long-term is scheduled by promote/demote (design/77 DHP strategy table); short-term is implemented by shortCount + gapFor interval reinsertion into the queue: "**consecutive** 3 correct answers before release" (she decided on 10/9 to change back to 3; same-day second correction: a wrong answer mid-way resets to zero, see the error branch below).
// P0-2 (changed by her decision on 9/24): wrong answer → retake on the spot, keep retaking until the correct choice is made (no longer "retake only once").
function judge(cur, pickedEn, correct, isUnknownBtn){
  if(!pq || pq.revealed) return;
  // WORDBOOK-UX-1: save a whole snapshot before judging (including word progress/queue/counters/practiced/wrong words/session), for whole restore by "undo" within 8 seconds
  pushUndoSnapshot(cur);
  // 9/23 she changed the rule: only the first answer automatically starts the "vocabulary memorization" timer (previously started on entering practice / generating a question —— leaving the page open without acting also counted as time)
  // 9/26: a timer started by an actual answer does not count as "accidentally started by navigation", so the 30s-threshold flag is removed (the threshold only catches the fragments of "clicked a task but left without studying")
  try{ window.__wordTimerByJump = false; maybeStartWordTimer(); }catch(e){}
  pq.revealed = true;
  // After cloud-sync merge, cur in the page closure may still be an orphan object of the old DATA.words (common.js only remaps pq.queue):
  // before answering, swap it for the merged live object by en, to avoid promote/demote writing to the old object and losing it when hubSave persists.
  cur = findWordByEn(cur && cur.en) || cur;
  // Reveal feedback (copied from the reference app: the part-of-speech label becomes "n. english" format, correct=green border, wrong=red border + the correct one also gets a green border)
  document.querySelectorAll('#opts .opt-big').forEach(x => {
    const isCorrect = (x.dataset.en === cur.en);
    const isWrong = (!correct && pickedEn != null && x.dataset.en === pickedEn);
    if(isCorrect || isWrong){
      // Show English next to the part-of-speech label: "n." → "n. tone" / "n. loan"; empty label → show the English directly
      /* WD-DICT-MODE-1: in dictation mode the options already are the spelling itself (.opt-big-spell),
         so do not spell the English into the letter placeholder again (it would become "A seabed" pressed on top of the spelling).
         This branch only adds the English in the two modes where "the options are definitions". */
      const tagEl = x.querySelector('.opt-big-tag');
      if(tagEl && !x.classList.contains('opt-big-dict')){
        var pos = tagEl.textContent.trim();
        tagEl.textContent = pos ? (pos + ' ' + x.dataset.en) : x.dataset.en;
      }
    }
    if(isCorrect) x.classList.add('correct');
    if(isWrong) x.classList.add('wrong');
    // 9/24: keep the correct answer clickable —— clicking it during the wrong-answer pause jumps immediately (see bindOpts); all other options are locked.
    // In the correct-answer scenario clicking it has no side effect (bindOpts only honors it when pq._holdTimer exists, which is the proof of being in the wrong-answer pause).
    if(!isCorrect) x.style.pointerEvents = 'none';
  });
  // Reveal the question stem's Chinese definition (in the vocabulary-memorization scenario only the most common first sense is shown; phrases show fully —— Zhizhi's requirement on 9/7)
  // ── W-3 (10-24 she said: "after clicking an option it jumps straight to the next word, no correct-answer hint, and it doesn't show this word's definition either") ──
  // Live test: the feedback was actually always there (correct answers get the .correct green border + this line of definition), but this line is 15px gray text,
  // sandwiched under a 38px large word, looking the same as the placeholder before the answer → visually equivalent to nothing.
  // Fix: upgrade the same line to "conclusion prefix + definition", ✓ green / ✗ red. **No new nodes added**
  //        (#pwCn was originally a fixed 24px min-height empty placeholder; filling text does not stretch it → zero layout jump);
  //        **do not touch either time constant autoNextDelay / wrongHoldMs** (she hates long pauses the most).
  // 🔴 WD-PAGE-REDESIGN-1 (10-28, her verbal item ⑤): "like 'answered correctly' and another line of text 'answered incorrectly',
  //   remove that line of text, don't want this thing."
  //   → #pwCn keeps only "the word's Chinese definition" (revealed after answering, in the final version's .sense form),
  //     no more ✓ / ✗ prefix, and no more conclusion sentences like "answered correctly / answered incorrectly".
  //     Right/wrong judgment already relies on the option's own green/red border (.opt-big.correct/.wrong); no need for an extra line repeating it.
  //   ⚠️ Nodes and ids unchanged (#pwCn is still depended on by fitWordOneLine / fullscreen layout), only the written content changes.
  const reveal = document.getElementById('pwCn');
  if(reveal){
    const cnTxt2 = cur.cn ? practiceSense(cur).cn : '';
    reveal.textContent = cnTxt2 || '';
    reveal.classList.add(correct ? 'fb-ok' : 'fb-bad');
  }
  // Listening-question reveal: .pw-reveal lets CSS restore the question stem's English/IPA display (the hint text hides accordingly), then recompute adaptive font size once more by word length
  const warea = document.querySelector('#practiceBody .practice-word-area');
  if(warea && warea.classList.contains('pw-audio')){
    warea.classList.add('pw-reveal');
    fitWordOneLine();
  }
  const ub = document.getElementById('unknownBtn');
  if(ub){ ub.style.pointerEvents = 'none'; ub.disabled = true; }

  const k = String(cur.en).toLowerCase();
  // 9/25: record one per answer (practiced today → the memorized count of the daily cap), separate from counted (pass progress) — two sets of counters
  try{ markPracticed(cur.en); }catch(e){}
  if(!pq.counted) pq.counted = new Set();
  // Progress counting rule (Zhizhi's requirement on 9/7): a word counts only when it has "completely passed" —— words that enter short-interval repetition after a wrong answer must be spread out over 3 all-correct passes before +1.
  // The counted/total increment moves to the two pass branches below; the judge entry only records right/wrong stats.
  if(correct) pq.stats.known++; else pq.stats.unknown++;
  if(!pq.attempts) pq.attempts = {};
  if(!pq.reholdMap) pq.reholdMap = {};
  pq.attempts[k] = (pq.attempts[k] || 0) + 1;

  if(!correct){
    if(!pq.wrongList) pq.wrongList = [];
    pq.wrongList.push({ en: cur.en, cn: cur.cn || '', user: isUnknownBtn ? '(完全不认识)' : '(选错)', grade: 'unknown' });
  }

  const c = pc();
  const today = todayKey();
  // v7.1 quick-answer detection: elapsed time from question display to answering (pq._qStartAt is reset in renderQuestion); a relaxed threshold for listening questions
  const _fastMs = (pq && pq._qStartAt) ? (Date.now() - pq._qStartAt) : Infinity;
  const _fastThresh = document.querySelector('#practiceBody .practice-word-area.pw-audio') ? FAST_FIRST_AUDIO_MS : FAST_FIRST_MS;
  const _fast = _fastMs < _fastThresh;
  let result;

  if(correct){
    // Words that have never been answered wrong → pass immediately on a correct choice (v5 core change: words always answered right are not repeated 3 times)
    const inShort = pq.shortMode && pq.shortMode.has(k);
    if(!inShort){
      promoteLongTerm(cur, today, { fast: _fast });   // v7.1: quick-answer info only takes effect for "first review" (judged inside the p==null branch)
      pq.queue.splice(pq.idx, 1);
      pq.correct++;
      pq.passed.push(String(cur.en).trim().toLowerCase());
      if(!pq.counted.has(k)){ pq.counted.add(k); pq.total++; }   // Only a complete pass counts toward progress
      if(!pq.isWrongReview){ const _ws = wbSession(); if(_ws) _ws.total = pq.total; }  // Persisted, so continued study after a refresh loses nothing (design/78 routing)
      result = 'pass';
    } else {
      // Words answered wrong / not known → short-interval distributed repetition: requires SHORT_PASS(3) consecutive correct answers to pass (she decided on 10/9 to change back to 3; a wrong answer mid-way resets to zero, see the error branch)
      result = shortLineCorrect(cur, today, k);
    }
  } else {
    demoteLongTerm(cur, today, !!isUnknownBtn); // P1-1: heavier penalty when "completely don't know" is clicked
    if(!pq.shortMode) pq.shortMode = new Set();
    pq.shortMode.add(k);                          // Mark: this word enters short-interval repetition mode
    // 10/9 her second decision (batch ② rule correction): short-interval progress is a "consecutive correct answers" count —— a wrong answer mid-way = the streak is broken,
    // progress resets to zero and is re-counted (a later correct retake = the 1st of a new cycle), not a cumulative 3.
    if((cur.shortCount || 0) > 0){
      cur.shortCount = 0;
      cur.lastShortTouch = null;                  // After reset, blank out the timestamp (consistent with the reconcileShortCount reset convention)
    }
    // 9/24 her decision: on a wrong answer, retake on the spot, keep retaking until the correct choice is made (originally "retake only once, if wrong again insert back after 1 word")
    // The safety net remains: if MAX_ATTEMPT(15) attempts still not correct → removed from this round's queue, left for tomorrow (dead-loop protection below)
    // (errTotal is incremented by demoteLongTerm each time; not added extra here, to avoid the retake chain blowing up the error count)
    pq.reholdMap[k] = (pq.reholdMap[k] || 0) + 1;
    /* PERF-WRITE-1: this persistence write moves to ensureAnswerSaved() at the end —— it specifically covers the case "saveDailySession
       is skipped in re-practice wrong-word mode", so the concern "if not persisted, this downgrade/dailyWrong is all lost" is still taken care of, just no longer written twice. */
    result = 'rehold';
  }

  // Dead-loop protection: the same word answered too many times this round → force-remove from the queue (keep the downgraded state, come back tomorrow)
  if(result !== 'pass' && (pq.attempts[k] || 0) >= MAX_ATTEMPT){
    const at = pq.queue.indexOf(cur);
    if(at >= 0) pq.queue.splice(at, 1);
    pq.reholdMap[k] = 0;
    if(pq.shortMode) pq.shortMode.delete(k);
    cur.shortCount = 0;
    if(!pq.wrongList) pq.wrongList = [];
    if(!pq.wrongList.some(x => String(x.en).toLowerCase() === k)){
      pq.wrongList.push({ en: cur.en, cn: cur.cn || '', user: '(本轮放弃)', grade: 'unknown' });
    }
    result = 'requeue';
    // Toast removed
  }

  // ETA remaining-time estimate (pure in-memory pq, forbidden to persist / enter cloud sync): settle this segment's answering time on every judgment;
  // only a complete pass (result='pass') counts toward completed questions —— retake/requeue repeated answering time is all included in the total, so the rolling average naturally reflects the real pace
  if(pq._qStartAt){
    pq._etaMs = (pq._etaMs || 0) + Math.max(0, Date.now() - pq._qStartAt);
    pq._qStartAt = null;
  }
  if(result === 'pass') pq._etaDone = (pq._etaDone || 0) + 1;

  updateProgBar();
  updateWordStats();
  ensureAnswerSaved();   // PERF-WRITE-1: write to disk only once per answer (previously here + each branch wrote its own = twice)

  if(result === 'rehold'){
    // 9/24 her requirement: during the forced pause after a wrong answer, if she actively clicks the correct answer → immediately count as "retake correct" and jump,
    // no need to wait until wrongHoldMs ends (if not clicked or a wrong one is clicked, wait out the full pause as usual). pq._holdTimer is the proof of "being in the pause period",
    // it must be cleared both on expiry and when clicked away, otherwise subsequent clicks would falsely trigger.
    clearTimeout(pq._holdTimer);
    pq._holdCur = cur;
    pq._holdTimer = setTimeout(() => {
      if(!pq) return;
      pq._holdTimer = null; pq._holdCur = null;
      if(pq.revealed){ pq.revealed = false; renderQuestion(cur, true); }
    }, c.wrongHoldMs);
  } else {
    // Note: cur has been removed from the queue and reinserted after idx, the queue head has "slid" to pq.idx, so idx is not incremented
    const delay = correct ? c.autoNextDelay : 1400;
    clearTimeout(pq.advanceTimer);
    pq.advanceTimer = setTimeout(() => {
      if(!pq) return;
      pq.advanceTimer = null;
      if(pq.revealed) nextQuestion();
    }, delay);
  }

  // ── design/54 fun feedback (append-only, not touching any word-passing logic / jump timing above) ──
  // streak/xp only stored in pq memory state, forbidden to write DATA, forbidden to hubSave, forbidden to participate in mergeData.
  if(!pq.streak) pq.streak = 0;
  if(!pq.maxStreak) pq.maxStreak = 0;
  if(!pq.xp) pq.xp = 0;
  if(correct){
    pq.streak++;
    if(pq.streak > pq.maxStreak) pq.maxStreak = pq.streak;
    pq.xp += 10;
  }else{
    pq.streak = Math.floor(pq.streak / 2);   // Halve, never reset to zero (10→5), no punishment copy throughout
  }
  updateWordStats();
  // Zhizhi 9/7 11:03: the correct/wrong bubbles and flow bar modules are removed entirely (live test = pure noise); the rest follows the design/54 prototype.
  // On a wrong answer the top chip switches to a red heart "recognize it once more and you'll remember it" (prototype state 3); the next question's renderQuestion→updateWordStats automatically restores the streak copy.
  if(!correct && c.fxFeedback){
    const chip = document.getElementById('streakChip');
    if(chip){
      chip.hidden = false;
      chip.classList.remove('boost');
      chip.classList.add('heart');
      const num = document.getElementById('streakNum');
      if(num) num.textContent = '再认一次就记住';
      const x2 = document.getElementById('x2Badge');
      if(x2) x2.hidden = true;
    }
  }
}

function finishPractice(){
  // This round's actual "vocabulary memorization" study duration = increment since the last stopping point (end of the previous round / timer start), counting only real study, not the gaps between rounds
  let wordMs = 0;
  if(window.__wordTimerAuto && window.active && !window.active.ended && window.active.moduleId === WORD_TIMER_MODULE){
    const segStart = window.__lastSegTs || window.active.startTs || Date.now();
    wordMs = Math.max(0, Date.now() - segStart);
    window.__lastSegTs = Date.now();   // Mark this round's end point, the next round's increment is counted from here
  }
  // A completed round does not stop the timer immediately: enter a 2-minute grace period; if vocabulary memorization starts again during it, stay continuous (vocabulary memorization merged into one segment)
  scheduleWordTimerStop();

  // Zhizhi's rule correction on 9/9: only words "actually answered to completion in this round" count toward practiced today (recorded only after answering, no longer recorded at round start)
  if(pq) markSeen([].concat(pq.passed || [], pq.wrongList || []));

  // Practiced today = the number of unique words actually answered today (9/25: unified with the daily cap's memorized rule, record one per answer)
  flushPracticed();
  const todayLearned = practicedCount();

  // Remaining to learn: the number of words not mastered or due today
  const due = (wbWords() || []).filter(w => w && (w.cleared !== true || (w.nextReview || '') <= todayKey())).length;

  // Accumulate today's stats: duration accumulates, word count uses today's unique count (overwrite, not accumulate)
  addTodayStats(todayLearned, wordMs);
  const { st: todaySt } = getTodayStats();
  const snap = (typeof wbTodaySnapshot === 'function') ? wbTodaySnapshot() : null;
  const streak = (typeof wbStreakDays === 'function') ? wbStreakDays() : 0;
  try{ wbOptEvent('word_finish', { words: todayLearned, streak: streak, due: snap ? snap.due : due, weak: snap ? snap.weak : 0 }); }catch(e){}

  // Zhizhi's 9/9 completion-page redesign: remove the three-cell grid (XP/max streak removed per feedback, remaining-to-learn kept in the stats row), badge + title + stats row kept
  const medalNum = pq ? (pq.correct || 0) : 0;
  // Today-cleared terminal state (9/21): count today's due words strictly by the same rule as buildQueue (en non-empty and unscheduled or already due) ——
  // do not reuse due above (that rule includes unmastered future words, which would count "see you tomorrow" words as not cleared); isWrongReview finish is judged the same way
  const todayDue = (wbWords() || []).filter(w => w && typeof w.en === 'string' && w.en.trim() !== '' && (!w.nextReview || w.nextReview <= todayKey())).length;
  const zeroCard = (todayDue === 0)
    ? '<div class="finish-zero-card"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>今天到期的词全部背完了</div>'
    : '';
  let bodyHtml = zeroCard +
      '<div class="finish-medal-row">' +
      '<div class="finish-medal"><div class="finish-medal-in">' + medalNum + '</div></div>' +
      '<div><div class="q-word" style="margin:0">完成！这一轮你坚持了 ' + formatMs(wordMs || todaySt.totalMs) + '</div>' +
      '<div style="margin-top:4px;font-size:14px;color:var(--muted)">今日已练 ' + todaySt.totalWords + ' 个 · 连续 ' + streak + ' 天 · 剩余待学习 ' + (snap ? snap.due : due) + ' 个</div></div>' +
    '</div>';
  const seen = new Set();
  const wrong = (pq.wrongList || []).filter(w => {
    const k = String(w.en).toLowerCase();
    if(seen.has(k)) return false;
    seen.add(k); return true;
  });
  if(wrong.length){
    // Zhizhi's 9/9 compact redesign: merge the pink card + hint bar into one card, entries flow single-line (bold word + definition on the same line with ellipsis), remove the duplicated explanation bar
    bodyHtml += '<div class="rw-card">' +
      '<div class="rw-head"><span class="rw-t">想再认一次的词</span><span class="rw-n">' + wrong.length + ' 个</span>' +
      '<span class="rw-s">立刻重练 · 1 周后只需复习 1 次</span></div>' +
      '<div class="rw-list">' + wrong.map(w =>
        '<div class="rw-row"><b>' + escapeHtml(w.en) + '</b>' +
        (w.cn ? '<span class="rw-cn">' + escapeHtml(w.cn) + '</span>' : '') + '</div>'
      ).join('') + '</div></div>';
  }
  bodyHtml += '<div class="dict-result-actions" style="justify-content:center;margin:14px 0;gap:12px;flex-wrap:wrap">' +
    (wrong.length ? '<button class="btn" id="reviewWrongBtn">重练错词（' + wrong.length + '）</button>' : '') +
    (snap && snap.weak > 1 ? '<button class="btn" id="reviewWeakBtn">弱词（' + snap.weak + '）</button>' : '') +
    '<button class="btn btn-primary" id="restartBtn">再来一轮</button></div>';
  $('#practiceBody').innerHTML = bodyHtml;
  $('#progBarWrap').hidden = true;
  removeMasteredBtn();   // The completion page has no current word: remove the "mastered" button to prevent accidental deletion
  updateWordStats();
  if(!pq.isWrongReview){
    const _fs = wbSession();   // design/78 routing
    if(_fs && _fs.date === todayKey()){ _fs.finished = true; _fs.currentEn = null; wbSave(); }
  }
  // ⭐ 9/19 fix "switching devices loses a chunk of vocabulary progress" (her live test: 200 memorized on the computer with 900 left, the phone showed 950 left):
  // The old upload chain had two breakpoints —— ① the normal channel had a 60s debounce, so closing the page / lid immediately after finishing was too late to upload;
  // ② the close-page fallback sendBeacon gives up directly above 60KB, while the whole word library far exceeds 60KB → the fallback never takes effect for large word libraries.
  // Result = every batch force-uploaded every 3 minutes during memorization made it to the cloud, the last batch always stayed local,
  // and the other device pulled "partially synced" data. The end of a round is a pause point she inevitably passes through; upload silently right there;
  // cloudUpload has internal hash deduplication (no PUT when data is unchanged), not wasting KV write quota.
  if(typeof cloudUpload === 'function'){ try{ cloudUpload(false); }catch(e){} }
  const rwb = document.getElementById('reviewWrongBtn');
  if(rwb) rwb.addEventListener('click', () => startWrongReview(wrong));
  const weakBtn = document.getElementById('reviewWeakBtn');
  if(weakBtn && snap) weakBtn.addEventListener('click', () => {
    const ens = (snap.weakWords || []).map(x => String(x.en || '').trim().toLowerCase()).filter(Boolean);
    try{ wbOptEvent('word_weak_entry', { count: ens.length }); }catch(e){}
    if(ens.length && typeof startSessionFromPool === 'function') startSessionFromPool(ens);
  });
  const rb = document.getElementById('restartBtn');
  if(rb) rb.addEventListener('click', restartToday);
}

// Completion page "re-practice wrong words": generate a temporary queue from this round's wrong words, without affecting the normal dailySession
function startWrongReview(wrongItems){
  if(!wrongItems || wrongItems.length === 0) return;
  cancelSpeak();
  const seen = new Set();
  const words = [];
  wrongItems.forEach(w => {
    const k = String(w.en).trim().toLowerCase();
    if(seen.has(k)) return;
    seen.add(k);
    const live = findWordByEn(w.en);
    if(live) words.push(live);
  });
  if(words.length === 0){ toast('未找到可重练的单词'); return; }
  try{ wbOptEvent('word_wrong_review', { count: words.length }); }catch(e){}
  pq = {
    mode:'study',
    queue: shuffle(words.slice()),
    idx: 0,
    lastEn: null,          // 9/26: in re-practice mode, lastEn is likewise used to record the previous question
    initLen: words.length,
    correct: 0,
    revealed: false,
    answer: null,
    wrongList: [],
    stats: { known:0, unknown:0 },
    counted: new Set(),
    total: 0,
    passed: [],
    reholdMap: {},
    attempts: {},
    sessionStart: Date.now(),
    isWrongReview: true
  };
  $('#progBarWrap').hidden = false;
  updateWordStats();
  updateProgBar();
  nextQuestion();
}

// ======= Daily vocabulary learning stats (accumulated across rounds: starting another round does not reset) =======
// design/78: the storage location is routed by wbActive() (custom=DATA.wordDayStats / official=banks[x].dayStats), signature unchanged
function getTodayStats(){
  return { key: todayKey(), st: wbDayStats() };
}
function addTodayStats(wordsCount, ms){
  wbAddDayStats(wordsCount, ms);
}
function formatMs(millis){
  const m = Math.floor(millis / 60000);
  const s = Math.floor((millis % 60000) / 1000);
  if(m < 1) return s + '秒';
  if(s === 0) return m + '分钟';
  return m + '分' + s + '秒';
}

/* ======= Hook vocabulary-memorization auto-timing into the "timing" module =======
   Users often forget to start the timer: entering practice automatically starts a "vocabulary" timer (the module id matches vocab in data.js MODULES),
   and it settles into DATA.sessions when a round completes / when leaving the page (both the home page's "today's study duration" and the timer page's "today's study records" read it).
   If a "vocabulary" timer is already running on this device (started manually on the timer page, or left over from the previous round), never start another one, to avoid double duration. */
const WORD_TIMER_MODULE = 'vocab';
const WORD_TIMER_NAME = '背单词';
function wordTimerDeviceId(){
  try{
    let id = localStorage.getItem('hub_device_id');
    if(!id){ id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2,7); localStorage.setItem('hub_device_id', id); }
    return id;
  }catch(e){ return 'd' + Date.now().toString(36); }
}
function isWordTimerActive(){
  const a = window.active;
  if(a && !a.ended && a.moduleId === WORD_TIMER_MODULE) return true;
  const m = DATA.activeTimer;
  if(m && !m.ended && m.timerId && m.moduleId === WORD_TIMER_MODULE) return true;
  return false;
}
/* ⭐ Properly settle the in-progress timers of "other modules" (listening/speaking/manual): record the duration up to the current moment (pause prorated), never lose the timer.
   (Finalized by Zhizhi on 9/16: vocabulary study interrupting another timer = end the previous one before starting a new one; previously it unconditionally hard-overwrote, causing the listening timer to be lost) */
function settleForeignTimerForWord(){
  const a = (window.active && !window.active.ended) ? window.active
          : ((DATA.activeTimer && !DATA.activeTimer.ended && DATA.activeTimer.timerId) ? DATA.activeTimer : null);
  if(!a || a.moduleId === WORD_TIMER_MODULE) return;   // No timer / already a vocabulary timer → hand over to the existing logic
  const timerId = a.timerId;
  const endTs = Date.now();
  let pause = Number(a.pauseAccum) || 0;
  if(a.paused && a.pauseStart) pause += (endTs - a.pauseStart);
  const durationSec = Math.max(0, Math.round((endTs - (a.startTs || endTs) - pause) / 1000));
  if(durationSec > 0 && !(DATA.sessions || []).some(s => s.timerId && s.timerId === timerId)){
    DATA.sessions = DATA.sessions || [];
    const names = (typeof resolveTimerNames === 'function')
      ? resolveTimerNames(a)
      : { moduleName: a.moduleName || '学习', subName: a.subName || '' };
    DATA.sessions.push({
      id: uid(), timerId, date: todayKey(a.startTs),
      moduleId: a.moduleId, subId: a.subId || a.moduleId,
      moduleName: names.moduleName, subName: names.subName,
      startTs: a.startTs, endTs, durationSec, pauseSec: Math.max(0, Math.round(pause / 1000))
    });
  }
  window.active = null;
  DATA.activeTimer = { timerId, ended: true, updatedAt: Date.now(), lastBeat: 0 };
  hubSave();
  try{
    document.dispatchEvent(new CustomEvent('hub:session-saved', { detail: { date: todayKey() } }));
    document.dispatchEvent(new CustomEvent('hub:timer-state'));
  }catch(e){}
}
function maybeStartWordTimer(){
  // Starting to study again during the "2-minute grace period" after a round ends → cancel the timer stop, stay continuous (vocabulary memorization merged into one segment)
  if(window.__wordTimerStopTimer){
    clearTimeout(window.__wordTimerStopTimer);
    window.__wordTimerStopTimer = null;
    window.__lastSegTs = Date.now();
  }
  // Already auto-started earlier on this page and still active → keep it, do not start again
  if(window.__wordTimerAuto && window.active && !window.active.ended && window.active.moduleId === WORD_TIMER_MODULE) return;
  // Any in-progress "vocabulary" timer already exists (started manually or from another entry) → do not start again, and do not take over submission
  if(isWordTimerActive()) return;
  // ⭐ In-progress timers of other modules (listening/speaking/manual) → settle them properly first (duration recorded up to the interruption moment, nothing lost), then start a new vocabulary timer below
  // (Finalized by Zhizhi on 9/16: being interrupted = end the previous one and start over; the first version's "silently do not start a timer" did not fit her usage and has been deprecated)
  settleForeignTimerForWord();
  const now = Date.now();
  const id = uid();
  const dev = wordTimerDeviceId();
  window.active = {
    timerId: id, ownerDevice: dev, moduleId: WORD_TIMER_MODULE, moduleName: WORD_TIMER_NAME,
    subId: WORD_TIMER_MODULE, subName: WORD_TIMER_NAME,
    startTs: now, startMonoNs: null, paused: false, pauseStart: null, pauseAccum: 0,
    pauseStartMonoNs: null, pauseAccumMonoNs: 0, targetSec: null, mode: 'up',
    updatedAt: now, lastBeat: now
  };
  DATA.activeTimer = {
    timerId: id, ownerDevice: dev, moduleId: WORD_TIMER_MODULE, moduleName: WORD_TIMER_NAME,
    subId: WORD_TIMER_MODULE, subName: WORD_TIMER_NAME,
    startTs: now, paused: false, pauseStart: null, pauseAccum: 0,
    targetSec: null, mode: 'up', updatedAt: now, lastBeat: now, ended: false
  };
  window.__wordTimerAuto = true;
  window.__lastSegTs = window.active.startTs || Date.now();
  hubSave();
}
// The "2-minute grace period" after a round ends: settle this round's "vocabulary" duration only if vocabulary memorization has still not resumed when it expires; starting a new round during it cancels the settlement (stay continuous)
function scheduleWordTimerStop(){
  if(!window.__wordTimerAuto) return;          // Manual timers etc. are not managed by this module, skip
  if(window.__wordTimerStopTimer) clearTimeout(window.__wordTimerStopTimer);
  window.__wordTimerStopTimer = setTimeout(() => {
    window.__wordTimerStopTimer = null;
    // Grace period ends: count only up to the previous round's end point (window.__lastSegTs), do not count the inter-round gap as study duration
    commitWordTimer(window.__lastSegTs || Date.now());
  }, 120000);
}
// 9/26 (her decision: 30s): for a timer auto-started by an autostart navigation, if it ends in <30s → treat as an accidental click, do not write a session.
// ⚠️ Top-level var and must be before commitWordTimer (assigned during the synchronous execution of the defer script, avoiding TDZ).
var WORD_AUTO_MIN_SEC = 30;
function commitWordTimer(endTsOverride){
  if(!window.__wordTimerAuto) return;
  const a = window.active;
  if(!a || a.ended || a.moduleId !== WORD_TIMER_MODULE){ window.__wordTimerAuto = false; window.__wordTimerByJump = false; return; }
  const timerId = a.timerId;
  // Normal leave: count up to now; during the "inter-round grace period": count only up to the previous round's end point (do not count the gap as study duration)
  const endTs = (endTsOverride != null) ? endTsOverride
              : (window.__wordTimerStopTimer ? (window.__lastSegTs || Date.now()) : Date.now());
  const durationSec = Math.max(0, Math.round((endTs - (a.startTs || endTs)) / 1000));
  DATA.sessions = DATA.sessions || [];
  const already = DATA.sessions.some(s => s.timerId && s.timerId === timerId);
  // 9/26 (her decision: 30s): for a timer opened by autostart navigation, if the person leaves without really studying (<30s) → do not persist, avoiding a few-second fragment record.
  // Timers started by actually answering questions (flag cleared in judge) are not subject to this; even short study is recorded.
  const _minSec = window.__wordTimerByJump ? WORD_AUTO_MIN_SEC : 1;
  if(!already && durationSec >= _minSec){
    DATA.sessions.push({
      id: uid(), timerId, date: todayKey(), moduleId: a.moduleId, subId: a.subId,
      moduleName: a.moduleName, subName: a.subName,
      startTs: a.startTs, endTs, durationSec, pauseSec: 0
    });
  }
  window.active = null;
  DATA.activeTimer = { timerId, ended: true, updatedAt: Date.now(), lastBeat: 0 };
  hubSave();
  window.__wordTimerAuto = false;
  window.__wordTimerByJump = false;
  try{
    document.dispatchEvent(new CustomEvent('hub:session-saved', { detail: { date: todayKey() } }));
    document.dispatchEvent(new CustomEvent('hub:timer-state'));
  }catch(e){}
}
// Leave-page fallback: settle this timer when the tab is closed / switching to another app (prevent a dangling in-progress timer)
// 9/25: while at it, backfill the not-yet-persisted part of "practiced today", so the daily-cap count isn't lost when someone practices a few dozen words and switches away
if(!window.__wordTimerLeaveHook){
  window.__wordTimerLeaveHook = true;
  const _onLeave = () => { try{ commitWordTimer(); }catch(e){} try{ flushPracticed(); }catch(e){} };
  document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'hidden') _onLeave(); });
  window.addEventListener('beforeunload', _onLeave);
}

function updateWordStats(){
  // 9/26 (she approved): when a "daily study cap" is set (>0) → the progress bar shows "cumulative memorized today / cap",
  // after memorizing 100 and coming back it shows "100 / 300", no longer "0 / 200" (the old rule only counted the current round and reset every round, so it looked like starting from scratch).
  // when cap = 0 (unlimited), keep the original rule "which one in this round / total in this round".
  let progress = '0/0';
  const _progCap = Number(pc().dailyCap) || 0;
  if(_progCap > 0){
    progress = Math.min(practicedCount(), _progCap) + ' / ' + _progCap;
  } else if(pq){
    // progress bar shows "which one read in this round / total in this round", e.g. 3/50
    const total = pq.initLen || pq.queue.length || 0;
    // 9/7 rule: only count words that are "fully cleared" (a word that went into the short line after a wrong answer counts only after all 3 passes are fully correct), excluding the question currently being viewed
    const current = Math.min(pq.counted ? pq.counted.size : 0, total);
    progress = current + ' / ' + total;   // 14:22 align with the design/54 prototype number format "7 / 20"
  } else if(wbSession() && wbSession().date === todayKey() && !wbSession().finished){
    // only an "in progress" session of the day uses its progress; completed/expired sessions are no longer treated as current progress (avoids showing 20/20 immediately on reopening)
    const s = wbSession();
    const total = (s.planEn || []).length;
    const inPlanPassed = (s.passed || []).filter(en => (s.planEn || []).includes(en)).length;
    const answered = Math.min(total, inPlanPassed);
    progress = answered + ' / ' + total;
  }
  const el = $('#statProgress'); if(el) el.textContent = progress;
  /* 10-24 RV-1: this used to be the "N / M" text added by P-3 v2 (written into #wProgTxt in the top status band).
     After the whole status band was removed this node no longer exists, so this block was deleted with it. The bare number "186 / 200" is back to its original form. */

  // ETA remaining-time estimate (9/21, purely in-memory): when ≥3 questions are fully cleared and the queue still has uncleared words, estimate as rolling average time per question × remaining word count.
  // hidden whenever the sample is insufficient / nothing remains / completion page / empty state; after resuming, it converges naturally as questions are answered after a refresh — no cross-refresh precision required.
  const etaEl = document.getElementById('statEta');
  if(etaEl){
    let etaShow = false, etaTxt = '';
    if(pq && (pq._etaDone || 0) >= 3 && pq.queue && pq.queue.length > 0 && pq._etaMs > 0){
      const remainMs = (pq._etaMs / pq._etaDone) * pq.queue.length;
      etaTxt = (remainMs < 60000) ? '<1 分' : ('约剩 ' + Math.min(999, Math.round(remainMs / 60000)) + ' 分');
      etaShow = true;
    }
    etaEl.hidden = !etaShow;
    etaEl.textContent = etaTxt;
  }

  const bar = $('#wordStats'); if(bar) bar.hidden = false;
  const tools = document.getElementById('wordToolsRow'); if(tools) tools.hidden = false;   // button row below the progress bar shows according to the practice state

  // design/54: streak chip (shown only when streak ≥1; ×2 highlight triggers at exact multiples of STREAK_BOOST; never shown when the toggle is off)
  const chip = document.getElementById('streakChip');
  if(chip){
    const s = (pq && pq.streak) || 0;
    const boost = s > 0 && s % STREAK_BOOST === 0;
    chip.hidden = s < 1 || pc().fxFeedback === false;
    chip.classList.remove('heart');
    chip.classList.toggle('boost', boost);
    const num = document.getElementById('streakNum');
    if(num) num.textContent = '连击 ' + s;
    const x2 = document.getElementById('x2Badge');
    if(x2) x2.hidden = !boost;
  }
}
function updateProgBar(){
  if(!pq || !pq.initLen) return;
  const pct = Math.min(100, ((pq.correct || 0) / pq.initLen) * 100);
  const _old = $('#progBarFill');
  if(_old) _old.style.width = pct + '%';
  /* WD-PAGE-REDESIGN-2: the single header progress bar always uses "practiced today / daily cap",
     no longer mixing in the current-round queue rule. */
  updateDailyProgress();
  /* 10-23 P-3: the progress bar in the new status band syncs from the same source as the old bar (old bar DOM is kept, JS write points unchanged) */
  const _nf = document.getElementById('wProgFill');
  if(_nf){
    _nf.style.width = pct + '%';
    const _wrap = document.getElementById('wProg');
    if(_wrap) _wrap.setAttribute('aria-valuenow', String(Math.round(pct)));
  }
  /* 🔴 WD-PAGE-REDESIGN-1 (10-28, her item ③ stated verbally): "Isn't there already a progress bar below? Don't add any text,
     just show a progress bar below. And this progress bar is fixed per day — say I need to memorize 50 in a day,
     I memorize 25 in the morning, and when I tap in during the afternoon the progress bar is at the halfway point."
     → rule = memorized today / daily cap (fixed across sessions, not current-round queue progress).
       So this does not reuse pq.correct/initLen above (that is the current-round queue); it reads "how much has been memorized today" and dailyCap instead.
       When dailyCap=0 (unlimited) there is no denominator, so the bar is handled as "show a thin bar when memorized today > 0", printing no text. */
  updateDailyProgress();
}

/* Today's quota progress bar (final .progress-track form): draw only the bar, no text. */
function updateDailyProgress(){
  const wrap = document.getElementById('progBarWrap');
  const fill = document.getElementById('progBarFill');
  if(!wrap || !fill) return;
  let done = 0;
  /* The rule uses practicedCount(): the "number of words practiced today" stored by date, which survives across sessions / closing and reopening,
     exactly what she described: "memorize 25 in the morning, tap in during the afternoon and it stays at halfway". Not current-round queue progress (pq.correct). */
  try{
    done = (typeof practicedCount === 'function') ? (Number(practicedCount()) || 0) : 0;
  }catch(e){ done = 0; }
  const cap = Number(pc().dailyCap) || 0;
  const pct = cap > 0 ? Math.min(100, done / cap * 100) : (done > 0 ? 3 : 0);
  fill.style.width = pct + '%';
  wrap.setAttribute('aria-valuenow', String(Math.round(pct)));
  if(cap > 0) wrap.setAttribute('aria-valuemax', String(cap));
}

// ======= Settings modal (gear-triggered, used by the study module only) =======
function renderCfgModal(){
  const c = pc();
  const body = $('.cfg-modal-body');
  const groups = [
    {
      name:'答题', icon:'☑',
      items:[
        // 9/24: batchSize (questions per round) has been retired — how many to memorize in a round is now decided by the remaining quota of the "daily study cap"
        // 9/25: newPerDay (daily new-word cap) has been retired — the total follows only the "daily study cap"
        // 9/29 Zhizhi: the small-print note was deleted (found redundant); the 0 = unlimited / stop-when-full logic is unchanged
        { key:'dailyCap',      label:'每日学习上限',  type:'num', min:0, max:999, unit:' 个' },
        { key:'questionMode',  label:'题型',          type:'select', opts:[{v:'visual',t:'看词选义'},{v:'audio',t:'听音选义'},{v:'dictation',t:'听写模式'},{v:'self',t:'自评三档'}] },
        { key:'shuffle',       label:'勾选练习乱序',  type:'toggle' },
        { key:'wrongHoldMs',   label:'答错停留',      type:'range', min:1000, max:5000, step:500, unit:'ms' },
        { key:'autoNextDelay', label:'自动间隔',      type:'range', min:300, max:3000, step:100, unit:'ms' },
      ]
    },
    {
      name:'声音', icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:15px;height:15px;vertical-align:-2px" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.4 5.6a9 9 0 0 1 0 12.8"/></svg>',
      items:[
        { key:'rate',      label:'语速',     type:'range', min:0.5, max:1.3, step:0.05, unit:'x' },
        { key:'repeat',    label:'朗读次数', type:'range', min:1, max:5, step:1, unit:' 次' },
        { key:'intervalMs',label:'朗读间隔', type:'select', opts:[{v:'800',t:'0.8s'},{v:'1200',t:'1.2s'},{v:'1800',t:'1.8s'},{v:'2400',t:'2.4s'},{v:'3200',t:'3.2s'}] },
        { key:'autoPlay',  label:'自动播下题', type:'toggle' },
      ]
    },
    {
      name:'连击显示', icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:15px;height:15px;vertical-align:-2px" aria-hidden="true"><path d="M13 2L4.5 12.5H11L9.5 22 19 10h-6.5L13 2z"/></svg>',
      items:[
        { key:'fxFeedback', label:'连击显示', type:'toggle' },
      ]
    }
  ];
  let html = '<div class="cfg-m-cols"><div class="cfg-m-sidebar">';
  for(const g of groups){
    html += '<div class="cfg-m-cat" data-cat="' + g.name + '"><span>' + g.icon + ' ' + g.name + '</span></div>';
  }
  html += '</div><div class="cfg-m-main">';
  for(const g of groups){
    html += '<div class="cfg-m-group" data-g="' + g.name + '">';
    for(const item of g.items){
      const val = c[item.key];
      const hide = item.showIf && !c[item.showIf];
      html += '<div class="cfg-m-row' + (hide ? ' cfg-m-hidden' : '') + '" data-key="' + item.key + '" data-showif="' + (item.showIf || '') + '">';
      html += '<div class="cfg-m-label">' + item.label;
      if(item.desc) html += '<div class="cfg-m-desc">' + item.desc + '</div>';
      html += '</div>';
      html += '<div class="cfg-m-ctrl">';
      if(item.type === 'toggle'){
        html += '<input type="checkbox" ' + (val ? 'checked' : '') + ' class="cfg-toggle" data-key="' + item.key + '"><label></label>';
      } else if(item.type === 'select'){
        html += '<select class="cfg-select" data-key="' + item.key + '">';
        for(const o of item.opts) html += '<option value="' + o.v + '"' + (String(val) === o.v ? ' selected' : '') + '>' + o.t + '</option>';
        html += '</select>';
      } else if(item.type === 'range'){
        html += '<input type="range" class="cfg-range" data-key="' + item.key + '" data-unit="' + escapeHtml(item.unit || '') + '" min="' + item.min + '" max="' + item.max + '" step="' + item.step + '" value="' + val + '">';
        html += '<span class="cfg-range-val">' + val + (item.unit || '') + '</span>';
      } else if(item.type === 'batch'){
        const presets = item.presets || [];
        html += '<select class="cfg-batch-select" data-key="' + item.key + '">';
        for(const p of presets) html += '<option value="' + p.v + '"' + (String(val) === p.v ? ' selected' : '') + '>' + p.t + '</option>';
        html += '</select>';
      } else if(item.type === 'num'){
        // v7.2 free numeric input (she approved: parameters must not offer only preset tiers)
        html += '<input type="number" class="cfg-num" data-key="' + item.key + '" min="' + item.min + '" max="' + item.max + '" step="' + (item.step || 1) + '" value="' + Number(val) + '" style="width:76px;padding:4px 6px;border:1px solid var(--border,#ccc);border-radius:6px;background:var(--card,#fff);color:var(--text,#222)">';
        if(item.unit) html += '<span class="cfg-range-val">' + escapeHtml(item.unit) + '</span>';
      } else if(item.type === 'numall'){
        // v7.2 questions per round: free numeric input + an "All" checkbox (checked = batchSize -1, input box disabled)
        const isAll = Number(val) === -1;
        html += '<input type="number" class="cfg-num" data-key="' + item.key + '" min="1" max="500" step="1" value="' + (isAll ? PC_DEFAULTS.batchSize : Number(val)) + '"' + (isAll ? ' disabled' : '') + ' style="width:76px;padding:4px 6px;border:1px solid var(--border,#ccc);border-radius:6px;background:var(--card,#fff);color:var(--text,#222)">';
        html += '<label style="display:inline-flex;align-items:center;gap:5px;margin-left:10px;font-size:12px;cursor:pointer"><input type="checkbox" class="cfg-num-all" data-key="' + item.key + '"' + (isAll ? ' checked' : '') + '>全部</label>';
      }
      html += '</div></div>';
    }
    html += '</div>';
  }
  html += '</div></div>';
  body.innerHTML = html;

  body.querySelectorAll('.cfg-toggle').forEach(el => {
    el.addEventListener('change', () => { pcSave({ [el.dataset.key]: el.checked }); toggleCfgShowIf(); });
  });
  body.querySelectorAll('.cfg-select').forEach(el => {
    el.addEventListener('change', () => {
      // questionMode is a string enum (visual/audio/dictation); parseInt would turn it into NaN — only convert numeric selects to numbers
      const v = (el.dataset.key === 'questionMode') ? el.value : parseInt(el.value, 10);
      pcSave({ [el.dataset.key]: v });
    });
  });
  body.querySelectorAll('.cfg-range').forEach(el => {
    el.addEventListener('input', () => {
      const v = parseFloat(el.value);
      pcSave({ [el.dataset.key]: v });
      el.nextElementSibling.textContent = v + (el.dataset.unit || '');
    });
  });
  body.querySelectorAll('.cfg-batch-select').forEach(el => {
    el.addEventListener('change', () => pcSave({ [el.dataset.key]: parseInt(el.value, 10) }));
  });
  // v7.2 free numeric input: applies on blur/Enter, clamped to min~max, invalid input falls back to the current value
  body.querySelectorAll('.cfg-num').forEach(el => {
    el.addEventListener('change', () => {
      let v = parseInt(el.value, 10);
      if(isNaN(v)) v = pc()[el.dataset.key];
      v = Math.max(Number(el.min), Math.min(Number(el.max), v));
      el.value = v;
      pcSave({ [el.dataset.key]: v });
    });
  });
  body.querySelectorAll('.cfg-num-all').forEach(el => {
    el.addEventListener('change', () => {
      const numInput = body.querySelector('.cfg-num[data-key="' + el.dataset.key + '"]');
      if(el.checked){
        pcSave({ [el.dataset.key]: -1 });
        if(numInput) numInput.disabled = true;
      } else {
        let v = numInput ? parseInt(numInput.value, 10) : NaN;
        if(isNaN(v) || v < 1) v = PC_DEFAULTS.batchSize;
        pcSave({ [el.dataset.key]: v });
        if(numInput){ numInput.disabled = false; numInput.value = v; }
      }
    });
  });
  body.querySelectorAll('.cfg-m-cat').forEach(el => el.addEventListener('click', () => switchCfgCat(el.dataset.cat)));
  switchCfgCat(groups[0].name);
}
function switchCfgCat(name){
  document.querySelectorAll('.cfg-m-cat').forEach(el => el.classList.toggle('active', el.dataset.cat === name));
  document.querySelectorAll('.cfg-m-group').forEach(el => el.classList.toggle('active', el.dataset.g === name));
}
function toggleCfgShowIf(){
  document.querySelectorAll('.cfg-m-row[data-showif]').forEach(row => {
    const depKey = row.dataset.showif;
    if(!depKey) return;
    row.classList.toggle('cfg-m-hidden', !pc()[depKey]);
  });
}

// ======= Read-aloud (centrally managed; cancel the queued read on question switch to avoid cross-talk) =======
function cancelSpeak(){
  (_speakTimers || []).forEach(t => clearTimeout(t));
  _speakTimers = [];
  /* MODE-DOUBLE-READ-1 (11-03, B1 reported double reads when switching modes back): the auto-read timer was previously unmanaged,
     cancelSpeak couldn't clear it → rapid mode/question switches left multiple pending timers each calling speakN. Cleared together here. */
  if(_autoSpeakT){ clearTimeout(_autoSpeakT); _autoSpeakT = null; }
  try{ window.speechSynthesis.cancel(); }catch(e){}
}
/* MODE-DOUBLE-READ-1 (11-03 · B1 reported "switch away from sound-to-meaning and back, the same word is read twice in a row"):
   auto-read used to be a bare setTimeout(300) — ① the handle was unmanaged and cancelSpeak couldn't clear it, so fast mode/question switches
   left multiple pending timers each calling speakN; ② both mode switches and question switches go through renderQuestion, so rendering the same word twice
   queued two 300ms timers → double read. Auto-read now always goes through _scheduleAutoSpeak:
     · first clear the previous timer it scheduled itself (only one at any moment);
     · if the same word was already auto-read within 800ms, don't read it again (collapses duplicate triggers).
   Manually tapping the speaker (next to the phonetics / bottom "read again" / shortcut R) doesn't go through here — tap N times, it plays N times, behavior unchanged word for word. */
function _scheduleAutoSpeak(text, delay){
  const key = String(text || '').trim().toLowerCase();
  if(!key) return;
  if(_autoSpeakT){ clearTimeout(_autoSpeakT); _autoSpeakT = null; }
  _autoSpeakT = setTimeout(() => {
    _autoSpeakT = null;
    const now = Date.now();
    if(key === _autoSpeakLast.en && (now - _autoSpeakLast.t) < 800) return;
    _autoSpeakLast = { en: key, t: now };
    speakN(text);
  }, delay || 300);
}
function speakN(text){
  if(!text || !('speechSynthesis' in window)) return;
  const c = pc();
  cancelSpeak();
  try{ window.speechSynthesis.resume(); }catch(e){}   // wake the engine stuck in paused by the autoplay policy
  const doSpeak = () => {
    let n = 0;
    const run = () => {
      if(n++ >= c.repeat) return;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = c.accent === 'uk' ? 'en-GB' : 'en-US'; u.rate = c.rate;
      try{ window.speechSynthesis.speak(u); }catch(e){}
      const t = setTimeout(run, c.intervalMs);
      _speakTimers.push(t);
    };
    run();
  };
  // the voice pack may not have loaded on the first screen (if getVoices is empty, speak fails silently); wait for voiceschanged before reading, with a 1.2s fallback
  try{
    const vs = window.speechSynthesis.getVoices();
    if(vs && vs.length) doSpeak();
    else {
      let done = false;
      const onV = () => { if(done) return; done = true; try{ window.speechSynthesis.removeEventListener('voiceschanged', onV); }catch(e){} doSpeak(); };
      window.speechSynthesis.addEventListener('voiceschanged', onV);
      setTimeout(() => { if(!done && !_speakTimers.length){ done = true; doSpeak(); } }, 1200);
    }
  }catch(e){ doSpeak(); }
}

// ======= Utility functions =======
// current ISO 8601 timestamp (the UI layer injects the clock into algorithm functions; algorithm functions never read the time themselves)
function nowISO(){ return new Date().toISOString(); }
// normalize any time representation (YYYY-MM-DD string / ms timestamp / Date-parseable string) into YYYY-MM-DD.
function dateKeyOf(d){
  const p = x => String(x).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function toDateKey(x){
  if(x == null) return null;
  if(typeof x === 'string'){
    if(/^\d{4}-\d{2}-\d{2}$/.test(x)) return x;       // already a standard date string
    const d = new Date(x);
    return isNaN(d.getTime()) ? null : dateKeyOf(d);
  }
  if(typeof x === 'number'){
    const d = new Date(x);
    return isNaN(d.getTime()) ? null : dateKeyOf(d);
  }
  return null;
}
function addDays(dateStr, n){
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  const p = x => String(x).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function daysBetween(a, b){
  const da = new Date(a + 'T00:00:00'), db = new Date(b + 'T00:00:00');
  return Math.round((db - da) / 86400000);
}
function shuffle(a){ for(let i = a.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function speak(text, lang){ try{ const u = new SpeechSynthesisUtterance(text); u.lang = lang; window.speechSynthesis.cancel(); window.speechSynthesis.speak(u); }catch(e){} }
/* ======= design/58 spaced-repetition algorithm visualization (pure read-only display layer, zero algorithm changes) =======
   Read-only level / nextReview / hardWord / keyWord / cleared; no field is modified.
   ⚠️ What is shown is the real algorithm result: promoteLongTerm "computes the interval from the current level first, then promotes",
   so no level jump is visible the moment you answer correctly; the new level appears only the next time the word is encountered — this is the algorithm's real behavior, no faking allowed. */

// translate a single word's scheduling state into plain language: level + next-review-time description (including the overdue state)
// design/77: show the real DHP rule — the half-life comes from dh, "N days later" = days from today to nextReview (scheduling result of the strategy table)
function wordIntervalDesc(w){
  const lv = Number(w.level) || 0;
  const dhTxt = (w.dh != null) ? ' · 半衰期 ' + (Math.round(Number(w.dh) * 10) / 10) + ' 天' : '';
  const nr = toDateKey(w.nextReview);
  if(!nr) return { level: lv, next: (w.dh != null ? ('半衰期 ' + (Math.round(Number(w.dh) * 10) / 10) + ' 天') : ''), overdue: false };
  const d = daysBetween(todayKey(), nr);
  let next, overdue = false;
  if(d < 0){ next = '已逾期 ' + Math.abs(d) + ' 天'; overdue = true; }   // overdue-state wording kept as-is (the warn-color judgment is unaffected)
  else if(d === 0) next = '今天' + dhTxt;
  else if(d === 1) next = '明天' + dhTxt;
  else next = d + ' 天后' + dhTxt;   // previously ≥7 days showed a date → unified to "N days later" = next interval is N days (strategy-table rule)
  return { level: lv, next: next, overdue: overdue };
}

// Block 2 · scheduling stats: bucket the review volume for the next 7 days (all overdue items go into "today").
// design/77 cleanup (she approved 9/21): the Leitner box distribution block is deleted entirely — after design/77, Lv is only a display proxy derived from dh,
// the old "1/2/4/7…90 days" tier wording would mislead people into thinking the fixed ladder is still in use; the real rhythm is in the word-row "· half-life N days".
function buildPlanStats(){
  const words = (wbWords() || []).filter(w => w && typeof w.en === 'string' && w.en.trim());
  const today = todayKey();
  const days = [];
  for(let i = 0; i < 7; i++) days.push({ key: addDays(today, i), label: '', count: 0 });
  days[0].label = '今天';
  days[1].label = '明天';
  days[2].label = '后天';
  for(let i = 3; i < 7; i++){
    const k = days[i].key;
    days[i].label = Number(k.slice(5,7)) + '/' + Number(k.slice(8,10));
  }
  let mastered = 0;
  for(const w of words){
    const nr = toDateKey(w.nextReview);
    if(!nr || nr <= today){
      days[0].count++;
    } else {
      const d = daysBetween(today, nr);
      if(d >= 0 && d < 7) days[d].count++;
    }
    if(w.cleared === true) mastered++;
  }
  return { days, total: words.length, mastered, pending: words.length - mastered };
}

// Block 2 · panel rendering: bar width scaled proportionally to the day's maximum (not absolute word count, so a huge "today" doesn't squash the following days into lines)
function renderPlanPanel(){
  const box = document.getElementById('planPanel');
  if(!box) return;
  const s = buildPlanStats();
  if(!s.total){
    box.innerHTML = '<div class="plan-empty">词库为空，先去「词库」标签导入单词。</div>';
    return;
  }
  const dayMax = Math.max(1, ...s.days.map(d => d.count));
  let html = '<div class="plan-head"><span class="plan-title">记忆曲线排程</span></div>';
  html += '<div class="plan-sec">未来 7 天复习量</div>';
  html += s.days.map((d, i) => {
    const pct = Math.round(d.count / dayMax * 100);
    return '<div class="plan-row"><span class="plan-lbl">' + escapeHtml(d.label) + '</span>' +
      '<span class="plan-track"><i class="plan-bar' + (i === 0 ? ' today' : '') + '" style="width:' + pct + '%"></i></span>' +
      '<span class="plan-num">' + d.count + ' 词</span></div>';
  }).join('');
  html += '<div class="plan-foot">未掌握 ' + s.pending + ' / ' + s.total + ' · 已掌握 ' + s.mastered + '</div>';
  box.innerHTML = html;
}

function bindWordOptimizationEntry(){
  wbOptModuleEnter();
  renderStudyToday();
  bindStudyTodayActions();
}
ready(() => {
  setTimeout(function(){ hubFitPageScroll(); }, 350);
  setTimeout(function(){ hubFitPageScroll(); }, 1200);
  bindWordOptimizationEntry();
  setTimeout(bindWordOptimizationEntry, 350);
  setTimeout(bindWordOptimizationEntry, 1200);
  document.querySelectorAll('.wtab').forEach(b => {
    b.addEventListener('click', () => switchWordTab(b.dataset.wtab));
  });
  const fsBtn = $('#fullscreenBtn');
  if(fsBtn) fsBtn.addEventListener('click', () => toggleWordFullscreen());
  /* WORD-2: the "exit immersion" key stays visible in fullscreen mode. The idempotency guard is on the element (after soft navigation replaces <main> the element is new,
     so it won't be misjudged as already bound; repeated execution in the same round won't double-bind either). Esc behavior is kept as-is below. */
  const fsExitBtn = $('#wdFsExitBtn');
  if(fsExitBtn && !fsExitBtn.__word2Bound){
    fsExitBtn.__word2Bound = true;
    fsExitBtn.addEventListener('click', () => setWordFullscreen(false));
  }
  // design/58 block 2: review-plan button (inside the word-bank card) → memory-curve scheduling panel (collapsed by default; renders the latest data on open; read-only display layer)
  const bankPlanBtn = document.getElementById('bankPlanBtn');
  if(bankPlanBtn) bankPlanBtn.addEventListener('click', () => {
    const p = document.getElementById('planPanel');
    if(!p) return;
    if(p.hidden){ renderPlanPanel(); p.hidden = false; }
    else p.hidden = true;
  });
  // ESC / F11 exits fullscreen
  document.addEventListener('keydown', e => {
    if(e.key === 'Escape' && document.body.classList.contains('word-fullscreen')){
      setWordFullscreen(false);
    }
  });
  $('#cfgGear').addEventListener('click', () => {
    $('#cfgModal').hidden = false;
    renderCfgModal();
  });
  $('#cfgClose').addEventListener('click', () => { $('#cfgModal').hidden = true; });
  $('#cfgModal').addEventListener('click', e => { if(e.target === $('#cfgModal')) $('#cfgModal').hidden = true; });
  /* 🔴 LISTEN-LEAK-ESC-1 (10-29): these two spots originally had two problems, fixed together:
     ① No idempotency guard — soft navigation re-runs the ready block (runPageScript → window.eval), adding
        one more document:keydown listener every time the word page is entered, never removed. The `__wordKbdBound`
        at line 2302 in the same block has a guard, showing the author knew rebinding must be prevented; this line was just missed (same class as LISTEN-LEAK-1).
     ② Null-reference risk — `!$('#cfgModal').hidden`: after soft navigation leaves the word page this listener is still on document,
        but #cfgModal has been replaced along with <main> → `$('#cfgModal')` returns null and reading .hidden throws a TypeError directly.
     Fix: wrap it in a window-level idempotency gate + fetch the node fresh inside the handler and null-check it (no cached closure, so it works safely after page switches). */
  if(!window.__wordCfgEscBound){
    window.__wordCfgEscBound = true;
    document.addEventListener('keydown', e => {
      if(e.key !== 'Escape') return;
      const m = document.getElementById('cfgModal');   /* fetched fresh: it may no longer exist after a soft-navigation page switch */
      if(m && !m.hidden) m.hidden = true;
    });
  }
  // ======= Desktop keyboard shortcuts (9/21): digits 1-4 = options / Space or 0 = don't know / R = replay; active only in the answering state =======
  // soft navigation re-runs the ready block → a one-time window guard prevents duplicate binding (duplicate binding = one keypress triggers multiple judgments)
  if(!window.__wordKbdBound){
    window.__wordKbdBound = true;
    document.addEventListener('keydown', function(e){
      if(e.ctrlKey || e.metaKey || e.altKey) return;   // don't hijack browser/system modifier combos (Cmd+R refresh etc.)
      if(!pq || pq.revealed || pq._picked) return;     // ignore all key presses after a judgment/selection; the completion page/empty state has no opts in pq so nothing applies either
      const optsBox = document.getElementById('opts');
      if(!optsBox) return;                             // no option area (completion page/empty state/error state) → don't bind keys
      const cfgM = document.getElementById('cfgModal');
      if(cfgM && !cfgM.hidden) return;                 // don't respond while the settings modal is open
      const studyV = document.getElementById('studyView');
      const bankV = document.getElementById('bankView');
      if(!studyV || studyV.hidden || (bankV && !bankV.hidden)) return;   // only active on the study tab; the word-bank tab doesn't respond
      const ae = document.activeElement;
      if(ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;     // don't hijack digits/Space when focus is in an input control
      if(e.key >= '1' && e.key <= '4'){
        const btns = optsBox.querySelectorAll('.opt-big');
        const n = parseInt(e.key, 10) - 1;
        if(n < btns.length) btns[n].click();           // fall back to the number of options that actually exist (no mis-trigger when fewer than 4)
      } else if(e.key === ' ' || e.key === 'Spacebar' || e.key === '0'){
        e.preventDefault();                            // prevent Space from scrolling the page
        const ub = document.getElementById('unknownBtn');
        if(ub && !ub.disabled) ub.click();
      } else if(e.key === 'r' || e.key === 'R'){
        const qsp = document.getElementById('qSpeaker');
        if(qsp) qsp.click();                           // replay the pronunciation of the current word
      }
    });
  }
  $('#toolSpeaker').addEventListener('click', () => { if(!pq || !pq.answer) return; speakN(pq.answer.en); });
  // unlock browser speech synthesis: the autoplay policy requires the first read-aloud to fire within/after a user gesture, otherwise Chrome/Edge leave the engine
  // stuck in paused, muting the whole round. Any first interaction on the page wakes the engine; the voice pack is preloaded at the same time.
  try{ window.speechSynthesis.getVoices(); }catch(e){}
  const _unlockSpeech = () => {
    try{ window.speechSynthesis.resume(); }catch(e){}
    document.removeEventListener('click', _unlockSpeech);
    document.removeEventListener('keydown', _unlockSpeech);
    document.removeEventListener('touchstart', _unlockSpeech);
  };
  document.addEventListener('click', _unlockSpeech);
  document.addEventListener('keydown', _unlockSpeech);
  document.addEventListener('touchstart', _unlockSpeech);
  // refresh the current stats after a cloud merge: avoid the top "to learn / remaining this round / reviewed" still showing old numbers after another device/old session merges in
  document.addEventListener('hub:data-merged', () => {
    // 9/26: after a merge the "memorized today" cache must be invalidated first — the in-memory _practicedSet is still the local set from before the merge,
    // without resetting it would show the old numbers forever (not a single word merged in from the cloud would be visible).
    // resetPracticedCache flushes the local not-yet-persisted part internally first, so no progress is lost.
    try{ resetPracticedCache(); }catch(e){}
    updateWordStats();
    updateProgBar();
    // after a merge the current question/queue may still hold orphan objects from the old DATA.words → replace them uniformly with the live object references from the merge,
    // ensuring promote/demote write-backs persist without loss (judge() has the same-rule fallback; this aligns ahead of time).
    // ⚠️ Strictly forbidden to re-render the current question here: renderQuestion() re-draws the distractors and reshuffles the 4 options,
    // the options flipping at the instant the user's finger taps down = a mis-tap on the wrong answer (her real-device feedback on 9/22). Swap only the references; zero change to the UI.
    if(pq){
      if(pq.answer && pq.answer.en){
        const live = findWordByEn(pq.answer.en);
        if(live && live !== pq.answer) pq.answer = live;
      }
      if(Array.isArray(pq.queue) && pq.queue.length){
        pq.queue = pq.queue.map(w => {
          if(!w || !w.en) return w;
          const l = findWordByEn(w.en);
          return (l && l !== w) ? l : w;
        });
      }
    }
  });
  // design/78: switching word bank → clear the session and re-generate questions (the word-bank page refresh/filter reset is handled by words.js listening to the same event itself)
  document.addEventListener('wb:switched', () => {
    cancelSpeak();
    try{ resetPracticedCache(); }catch(e){}   // 9/26: the new bank's "memorized today" must be read from the new bank, not carried over from the old one
    pq = null;
    autoStartSeeWord();
    setTimeout(bindWordOptimizationEntry, 0);
  });
  // design/78 §4.10: cross-page handshake — home/guide page jumps carry sessionStorage hub_wb_goto,
  // after landing, switch to the target word bank first, then render/generate questions (deleted right after processing, effective only once)
  try{
    const _goto = sessionStorage.getItem('hub_wb_goto');
    if(_goto){
      sessionStorage.removeItem('hub_wb_goto');
      if(typeof wbSetActive === 'function' && _goto !== wbActive()) wbSetActive(_goto);
    }
  }catch(e){}
  if(typeof wbRenderSwitchers === 'function') wbRenderSwitchers();
  repairResetDh();      // 9/24 one-time: re-schedule words that "were answered correctly but collapsed to 1 day" (idempotent; sets _repairResetDhV when done)
  repairDhReplay();     // 9/24 one-time: replay the full hist chain to restore the half-lives swallowed by the bug (idempotent, _repairDhReplayV)
  // 9/24: the home-page today-task jump carries autostart=1 → starts the "memorize words" timer on landing (she approved: jump over and start timing immediately).
  // maybeStartWordTimer handles "don't start again if a word-memorizing list is already running + let other modules settle properly first" itself; repeated calls are safe.
  try{ if(new URLSearchParams(location.search).get('autostart')){ window.__wordTimerByJump = true; maybeStartWordTimer(); } }catch(e){}
  // 12-14: removed the first-screen autoStartSeeWord() — it generated questions and triggered TTS without any click; question generation/read-aloud happens only after a user action.
});

