/* Data layer: localStorage read/write and default data */
const HUB_KEY = 'ielts_study_hub_v1';

/* ⚠️ Isolated storage for login credentials (root fix for "login state/Key/account frequently lost"):
   Account credentials (email syncCode / AI Key relayToken / pronunciation score pronunciationScore / auto-sync autoSync)
   and _fieldTs are mirrored separately to a dedicated localStorage key, fully decoupled from the HUB_KEY main-data blob.
   - Never participates in cloud merge (mergeData only touches DATA, never this key);
   - Never participates in autoCleanOldBank (that function only handles HUB_KEY and does not reference this key);
   - If the main blob is wiped by any past/future bug, this key stays intact and is automatically restored on load → the account is never lost.
   Write points: hubSave() (covers all save paths) + mergeData() (after cloud merge); read points: hubLoad() + early restore on ready. */
const CREDS_KEY = 'ielts_hub_credentials_v1';
const CREDS_FIELDS = ['syncCode', 'relayToken', 'pronunciationScore', 'fluencyScore', 'autoSync'];

/* ===== COMMON-JS-SPLIT-1 change 1 (10-30): sync whitelist constants moved forward to tier A (data.js) =====
   Why move them: these three tables are the **shared contract** of common-sync.js / common-merge.js; both sides read them.
   Previously they were declared with const at the top level of common-sync.js — whoever moved common-sync away first (on-demand loading)
   would give common-merge a ReferenceError. After moving to data.js (loaded synchronously on all pages and not re-run during soft navigation),
   the premise "constants are in place first, consumers arrive later" holds for any load order, which is what makes changes 3/4 possible.

   ⚠️ Assign via window.X rather than a top-level const: soft navigation re-runs the target page scripts with window.eval,
     and a top-level const in the eval scope is invisible across files (this is exactly where PRECORE iron rule ③ comes from).
     A window property belongs to the global object itself, exists only once no matter how many re-runs, and never throws duplicate-declaration errors.

   ⚠️ The three constants must ship in the same batch as common-sync.js / common-merge.js: old common-sync still carries the const,
     new common-sync does not; upgrading only one side gives a "half present, half missing" ReferenceError.
     Version string: data.js and common-sync.js are bumped together this time. */
window.SYNC_ARRAY_FIELDS = ['sessions','notes','meds','corpus','scores','errorbook',
  'energy','writingScores','speakingStories','writingPhrases',
  'mockRecords','dictationSources','dictationLogs','longSent'];

window.SYNC_SETTINGS_FIELDS = ['name','examDate','examDates','targets','dailyGoalHours','pronunciationScore','fluencyScore','theme','chimeOnDone','adhd','practiceCfg','diagnosis','planLastOpen','avatar','coachAvatar','examAvatar','homeQuick','fontScale','reduceMotion','writingRedoWrong'];

window.WORD_PROG_FIELDS = ['level','nextReview','lastReview','errTotal','errStreak','fuzzyStreak',
  'okStreak','shortCount','lastShortTouch','cleanRounds','cleared','hist','dh','dd',
  'resetEpoch','lastPracticeAt'];

function saveCredsMirror(){
  try{
    const s = DATA.settings || {};
    const m = {
      syncCode: s.syncCode || '',
      relayToken: s.relayToken || '',
      pronunciationScore: (s.pronunciationScore != null ? s.pronunciationScore : ''),
      fluencyScore: (s.fluencyScore != null ? s.fluencyScore : ''),
      autoSync: !!s.autoSync,
      _fieldTs: (s._fieldTs && typeof s._fieldTs === 'object') ? s._fieldTs : {},
      ts: Date.now()
    };
    localStorage.setItem(CREDS_KEY, JSON.stringify(m));
  }catch(e){}
}
function restoreCredsIfMissing(){
  try{
    const raw = localStorage.getItem(CREDS_KEY);
    if(!raw) return;
    const m = JSON.parse(raw);
    if(!m || typeof m !== 'object') return;
    const s = (DATA.settings && typeof DATA.settings === 'object') ? DATA.settings : (DATA.settings = {});
    let restored = false;
    for(const f of CREDS_FIELDS){
      const cur = s[f];
      const isEmpty = (cur == null || cur === '' || (f === 'pronunciationScore' && cur === ''));
      if(isEmpty && m[f] != null && m[f] !== ''){ s[f] = m[f]; restored = true; }
    }
    if(restored){
      s._fieldTs = Object.assign({}, (s._fieldTs || {}), (m._fieldTs || {}));
      hubSave();
    }
  }catch(e){}
}

const MODULES = [
  { id:'vocab', name:'背单词', icon:'📚', color:'#5f86a8', children:[
    { id:'vocab_review', name:'复习单词', icon:'🔁', practice:'flashcard' },
    { id:'vocab_read',   name:'阅读词汇·看词选义', icon:'👁', practice:'seeWord' },
    { id:'vocab_listen', name:'听力词汇·听义选义', icon:'👂', practice:'hearMeaning' },
    { id:'vocab_corpus', name:'听力词汇语料库', icon:'📋', practice:'corpus' },
    { id:'vocab_dict',   name:'默写单词·听读音', icon:'✍️', practice:'dictation' },
  ]},
  /* ⚠️ 9/30 she approved: Listening / Reading have no questions on this site; "hitting start is just a stopwatch" = the name is misleading.
     Both groups' task names get the "Real-exam site ·" prefix — they are **bookkeeping items**, recording time you practice off-site (on real-exam sites);
     the site will not serve you questions. All ids unchanged (historical sessions records reference them by id). */
  { id:'listening', name:'听力', icon:'🎧', color:'#4f9fc0', children:[
    { id:'listening_set',     name:'真题网站 · 听力 1 套', icon:'📝' },
    { id:'listening_corpus',  name:'语料库听写 1 组', icon:'📋' },   // The only listening item on the site with real content (corpus.html)
    { id:'listening_shadow',  name:'真题网站 · 精听跟读 1 段', icon:'🎯' },
  ]},
  { id:'reading', name:'阅读', icon:'📖', color:'#46a883', children:[
    { id:'reading_p1',    name:'真题网站 · 阅读 1 篇（20min）', icon:'⏱️' },
    { id:'reading_tfng',  name:'真题网站 · 判断 T/F/NG 10 题', icon:'🔍' },
    { id:'reading_rev',   name:'真题网站 · 复盘阅读错题', icon:'🧠' },
  ]},
  { id:'writing', name:'写作', icon:'✍️', color:'#d99a4e', children:[
    { id:'writing_t2',      name:'Task2 四段式练 1 篇', icon:'📝' },
    { id:'writing_tpl',     name:'背 / 默写作模板 1 段', icon:'📚' },
    { id:'writing_outline', name:'审题：5 题列提纲', icon:'🧩' },
  ]},
  { id:'speaking', name:'口语', icon:'🗣️', color:'#d97877', children:[
    { id:'speaking_gpt', name:'AI 口语对话 15min（P1）', icon:'💬' },
    { id:'speaking_p2',  name:'串题素材复述 1 个 P2 说满 2min', icon:'🎤' },
    { id:'speaking_rec', name:'录音自查流利度', icon:'🎙️' },
    /* 10-22: the original { id:'speaking_drill', name:'Sentence Pattern Challenge' } has been deleted — she asked to take the entire Sentence Pattern Challenge feature offline. */
  ]},
];

/* Speaking question bank frequency four tiers → Chinese labels (the only definition site-wide; progress.js / speaking.js both read this one; do not create copies in other files).
   Note: const in classic scripts is a global lexical binding; subsequent scripts can use it directly. */
const FREQ_LABEL = { ultra: '必考题', high: '高频', medium: '中频', low: '低频' };

/* ===== 9-12 speaking question bank (question wording rebuilt 2026-10-20 from "Speaking Question Bank - Exam Frequency Edition_1010"; **tiers recalculated for the whole bank
   on 2026-10-27 from "Exam Frequency List (Pure Edition) 2026-10-27"**, wording untouched. Mainland test region; P1 33 topics / P2 56 cards = 89 entries;
   P1 four tiers: must-ask/high/medium/low; P2 three tiers: high/medium/low) ===== */
/* ===== 9-12 speaking question bank has moved to js/data-static.js (2026-10-26 DATA-1 first-screen weight reduction) =====
   ⚠️ This page no longer declares SPEAKING_BANK — only three places need it, and all fetch it on demand:
     · speaking.html: <script defer src="js/data-static.js"> includes it directly (it needs these 89 questions anyway)
     · other pages: loadStatic() in js/common-sync.js pulls it "after the page is usable" (see HUB_FACTORY.readyStatic)
     · always check typeof SPEAKING_BANK !== 'undefined' before use (not-ready = normal; never treat it as "no questions")
   Why move it: these 89 questions account for 62KB of data.js source / 34% of its brotli size, and all 20 pages downloaded it on every page. */

/* Speaking question bank version number: increments on every major bank change (deleting/creating questions/adjusting tiers).
 * When hubLoad detects that local DATA.speakingVersion is behind this value, it replaces the old local bank wholesale with the latest one,
 * fixing once and for all "old localStorage accumulating 100+ questions / scrambled tiers that cannot be cleared" (takes effect on refresh, no manual cache clearing needed). */
/* 9/15: v10 had been polluted with old frequency by some browsers (merge had backfilled local tiers); bump 11 forces a full re-migration.
 * 9/19: bump 12 fixes "refresh permanently loses 1 question" — the autoCleanOldBank at the top of 12 pages put sb_p1_home in the dirty-id removal list,
 *       yet it is a legitimate P1 question in the official bank (Home/accommodation, 9 sub-questions); it was deleted on every refresh (83→82) and the unchanged version prevented re-migration.
 *       The bump forces one run of mergeSpeakingKeepAnswers: all official questions restored, user answers/connected-topic answers kept by id.
 * 9/23: bump 14 removes the speaking "deletion blacklist" — official questions are never hidden (she approved: every question in the bank should be practiced),
 *       and clears old local sb_-prefixed tombstones in one pass; blacklisted questions all return after this version's re-merge (100 questions).
 * 10/20: bump 17 rebuilds the whole bank from "Speaking Question Bank - Exam Frequency Edition_1010" (mainland region P1 33 topics 197 sub-questions / P2 56 cards = 89 entries; old bank 27+32=59).
 *       ① 10 entries retired: P1 7 topics (Collecting / Computers & Tablets / Street Markets / Lost and Found = moved to non-mainland region; Emails / Punctuality / Relatives = not in this season's bank)
 *          + P2 3 cards (A Person You Have Only Met Once and Want to Know = non-mainland; Something Broken at Home That Was Fixed / Traditional Celebration = not in this season)
 *       ② 40 entries added: P1 13 topics (Music / Parks and Gardens / Singing / Shopping / Tidiness / Science / Mirrors / Outer Space / Clothing / Jokes / Headphones / Morning / Opportunities)
 *          + P2 27 cards (A Person Who Taught You a New Skill / An Athlete You Admire / A Good Shopping Service / A Crowded Place / A Movie You Disliked …)
 *       ③ Must-ask questions: Where You Live and Your City promoted from high-frequency to must-ask (5 topics, 72 sub-questions total); compressed to 58 by "merging same types"
 *          —— the two parallel phrasings of Study/Work merged into one (6 groups), plus 3 groups for Home, 2 for Hometown, 1 for Place of Residence, and 1 for Current City of synonymous phrasings merged
 *       ④ All frequencies recalculated from two weeks of test-site weekly reports (P1 5 must-ask/5 high/18 medium/5 low, P2 3 high/15 medium/38 low)
 *       ⚠️ Old answers are remapped by remapP1AnswersByQuestion based on question-stem text; answers to merged-away phrasings are dropped (expected behaviour). */
const SPEAKING_BANK_VERSION = 20;
/* 🔴 10-29 frequency update (SPK-BANK-REFRESH-1028-1): list = "Exam Frequency List - Plain Edition_2026-10-28",
     data source switched to S11 (Pokebank App 10/28 screenshots) and S9, taking the larger of the two. Only three kinds of changes:
     ① P1 33 → **37 topics**: the 4 topics "not tagged as non-mainland by the Pokebank App" were approved by her for promotion to mainland questions
        (Boredom / Computers & Tablets / Lost and Found / Street Markets; wording copied verbatim from "Frequency Edition_1010" since the App gave no candidate numbers → recorded as low)
     ② P2 56 → **52 cards**: deleted 4 duplicate cards already merged into the main cards on 10/26
        (An Important Decision / An Environmental Protection Law You Want to Enact / A Recent Change / A Tech Product You Don't Know How to Use — their wording is already in the main cards' notes)
     ③ P2 tiers recalculated: high frequency **17 → 20** (+ Athlete / A Book That Was Fun to Read / Public Building / A Visit You Wouldn't Want to Stay At),
        Language drops to medium, Funny Video 133 drops to low
     Final numbers: P1 must-ask 5/high 10/medium 13/low 9 (5 existing + 4 promoted); P2 high 20/medium 30/low 2 = 52 cards.
     ⚠️ Only the frequency field and these 4 additions/deletions changed; not a single word of question wording/stems touched → user answers are kept by id and never lost.
     ⚠️ VERSION +1 is mandatory: hubLoad relies on it to decide "whether the local question bank needs remapping against the official baseline";
        omitting it equals no update (existing users stay on old tiers forever).
     ⚠️ SEASON stays **unchanged**: per the rule she set on 10/6, it changes only when the whole season's bank is replaced; frequency changes must not pop the "question bank updated" banner. */
/* 🔴 10/6 her feedback: "Every time I update the question bank I seem to see that yellow box… isn't the bank updated 4 times a year? It's not supposed to appear for every small update.
   Small updates (frequency-only changes, adding a few questions) do not need it; only a whole-season bank replacement (5-8 → 9-12) should show it."
   Root cause: the banner check only looked at SPEAKING_BANK_VERSION, and it **increments by +1 on every bank change** (including frequency adjustments and a few added questions).
   That constant itself is not wrong — it governs "whether question-bank progress should self-heal"; the mistake was using it as the criterion for "whether material mapping is stale".
   So this separate season constant was added: **it changes only on season switch**, and the season-switch notice looks only at it.
   Value = the season's starting month (5-8 season = '2026-05', 9-12 season = '2026-09'). On season switch, just change this one line. */
const SPEAKING_BANK_SEASON = '2026-09';

/* Speaking question-bank metadata (design/81): when replacing the bank, change only VERSION + META; the page banner and question counts are all computed live,
   no more hard-coded season/date/counts in speaking.html (hard-coding inevitably goes stale with the next bank replacement). */
const SPEAKING_BANK_META = {
  season: '2026 年 9–12 月',
  region: '大陆考区',
  updated: '2026-11-15',
  /* 🔵 2026-10-29 frequency update (SPK-BANK-REFRESH-1028-1): `updated` and `note` must be changed together with the question bank —
     otherwise the page/metadata shows "1027 version", mismatching the real tiers (this kind of "stale annotation" is the most misleading).
     Question counts are not hard-coded here: the page always computes them live (c1/c2 in sp-list.js); META only explains the provenance. */
  note: '1115 版：题面沿用《口语题库-考频版_1010》，按 S12 逐题考试人数重排频次（题面未动）。P1 必考 5 / 高频 10 / 中频 18 / 低频 4（37 话题，低频 4 为 10/28 新增且 App 未标人数的话题）；P2 高频 27 / 中频 24 / 低频 1（52 卡，10/26 已并入主卡的 4 张重复卡不再单列）。P1 四档各自成组，P2 三档各自成组。'
};

/* Speaking merge: use the official SPEAKING_BANK as the baseline, keep the user's personal content, discard non-official questions.
   Input localSpeaking = the user's local/imported speaking array (may contain the old 100+ questions, framework master copies, filled-in answers).
   Returns = a new array matching the official bank one-to-one, only backfilling personal content for questions with the same id (answers/connected-topic answers/practice records);
   never adds questions outside the official bank, never overwrites official question stems. Shared by hubLoad version merge and importData import. */
/* 9/15 v9: after the ancient P1 sub-questions were trimmed and deduplicated, old answers keys (sub-question indexes) would be misaligned.
   Here old answers are remapped to new indexes by "question-stem text": if the stem exists in the new bank, the answer follows the stem;
   answers to merged-away questions are dropped. P2's answers.p2 (no sub-question concept) is kept as-is.
   If local data lacks the questions array (abnormal old data), fall back to original indexes (keeping only those still within the official range). */
function remapP1AnswersByQuestion(official, local){
  const a = local.answers || {};
  const out = {};
  const oldQs = Array.isArray(local.questions) ? local.questions : null;
  const newTextToIdx = {};
  (official.questions || []).forEach((q, i) => { if(newTextToIdx[q] == null) newTextToIdx[q] = i; });
  Object.keys(a).forEach(k => {
    if(k === 'p2'){ out.p2 = a[k]; return; }
    const idx = Number(k);
    if(isNaN(idx) || idx < 0) return;
    let target = -1;
    const oldText = oldQs ? oldQs[idx] : ((official.questions || [])[idx]);
    if(oldText != null && newTextToIdx[oldText] != null) target = newTextToIdx[oldText];
    else if(!oldQs && official.questions && idx < official.questions.length) target = idx;
    if(target >= 0) out[target] = a[k];
  });
  return out;
}

function mergeSpeakingKeepAnswers(localSpeaking){
  if(!SPEAKING_BANK || !SPEAKING_BANK.length) return localSpeaking || [];
  /* 9/23 she approved: no blacklist for official speaking questions — "every question in the bank definitely needs to be practiced".
     This used to filter official questions with deletedIds + settings.deletedSpeakingIds (legacy: older versions had a "delete this question" button;
     deleted questions were recorded as tombstones and would not revive across seasons), with the result that the official bank of 100 questions showed only 99 in her browser (1 P1 question blacklisted).
     The official bank is the exam scope; the questions themselves should not be hidden; if she doesn't want to practice a question, frequency sorting / skipping it manually is enough.
     ⚠️ deletedIds still serves word tombstones (en:) and material/writing-template tombstones; it just no longer applies to speaking questions. */
  const localById = {};
  (localSpeaking || []).forEach(s => { if(s && s.id) localById[s.id] = s; });
  return SPEAKING_BANK
    .map(official => {
      const local = localById[official.id];
      if(!local) return Object.assign({}, official);
      const keep = Object.assign({}, official);
      if(local.answers) keep.answers = remapP1AnswersByQuestion(official, local);
      if(local.speakingStories) keep.speakingStories = local.speakingStories;
      if(local.titleZh) keep.titleZh = local.titleZh;
      // 9/15 confirmed with hard evidence by Zhizhi: old local frequency must never be backfilled — frequency is an official attribute of the question bank, not user personal content.
      // The old line let the old localStorage tier permanently override the new official tier (symptom = frequency changed online but her browser stubbornly stayed unchanged,
      // and since speakingVersion had already been written as 10, the gate no longer triggered migration, so refreshing never helped). Personal content is limited to
      // answers / speakingStories / titleZh; category likewise follows the official bank.
      return keep;
    });
}

/* Forced cleanup of the old question bank (autoCleanOldSpeakingBank) was retired on 2026-08-24.
 * The old logic would call localStorage.removeItem(HUB_KEY) to wipe all of the user's study data wholesale + location.reload(),
 * which both caused "frequent loss of login/study data" (see multiple rounds of user feedback) and triggered a full page reload whenever the speaking/writing page was opened (symptom: lag/flicker).
 * Question bank updates are now handled safely by mergeSpeakingKeepAnswers() inside hubLoad:
 *   with the official SPEAKING_BANK as the sole baseline, stale dirty ids are naturally discarded and answers already filled in by the user are preserved by id — never wipe data wholesale, never reload.
 * So there is no longer any clearing/reloading logic here. */




/* ── Factory-content readiness gate (2026-10-17 first-paint slimming, step 2 · step 1 was "install the safety net first")────────────
   Background: factory content (writing templates DATA.writing + starter phrases writingPhrases) used to be inlined in this file,
        meaning every page had to download and parse them; step 2 moves them to js/factory-writing.js,
        to be loaded only on the pages/at the times that truly need them (writing shell, error book, and cloud sync merges).

   Why install a gate: once factory content is "not yet in place", any path that treats an empty array as the truth will corrupt her data —
     · Upload: local writingPhrases is empty but the empty array is uploaded to the cloud → cloud starter phrases get cleared;
     · Merge: the cloud's starter phrases are merged with the local empty array (id-union won't delete, but it writes an unready state);
     · Migration: writing template migration relies on DEFAULT_WRITING_TEMPLATES; when not ready it computes "everything is missing".

   Hence this gate: before readyWriting — do not upload this field, do not merge this field, do not run template migration.
   Local persistence (localStorage) is unaffected: writing an empty array into JSON is self-healing (the next hubLoad overwrites defaults with locally stored content),
   and once factory content arrives, template migration restores the missing official entries (tombstone deletedIds is still respected).

   Test seam: window.__HUB_FACTORY_FORCE_PENDING = 1 forces "no automatic loading" (used by probes to observe the unready state). */
const HUB_FACTORY = window.HUB_FACTORY = window.HUB_FACTORY || {
  readyWriting: false,       // Step 2: factory content lives in js/factory-writing.js; call markWritingReady() after loading completes
  loadWriting: null,         // Step 2: the loader is injected by a consumer outside js/factory-writing.js
  _wPromise: null,
  _waiters: [],
  /* Run once ready; if already ready, run immediately (exceptions are not swallowed at the source, only logged) */
  onWritingReady: function(fn){
    if(this.readyWriting){ try{ fn(); }catch(e){ console.error('[factory] 就绪回调失败：', e); } return; }
    this._waiters.push(fn);
  },
  markWritingReady: function(){
    if(this.readyWriting) return;
    this.readyWriting = true;
    const q = this._waiters; this._waiters = [];
    for(const fn of q){ try{ fn(); }catch(e){ console.error('[factory] 就绪回调失败：', e); } }
  },
  /* Features that need factory content await it before rendering/saving; returns immediately when already ready or when there is no loader */
  ensureWriting: function(){
    if(this.readyWriting) return Promise.resolve(true);
    if(typeof this.loadWriting !== 'function') return Promise.resolve(false);
    if(!this._wPromise){
      const self = this;
      this._wPromise = new Promise(function(resolve){
        try{
          self.loadWriting(function(ok){
            if(ok === false){ self._wPromise = null; console.error('[factory] 写作出厂内容加载失败（稍后可重试）'); resolve(false); }
            else resolve(true);
          });
        }catch(e){ self._wPromise = null; console.error('[factory] 写作出厂内容加载异常：', e); resolve(false); }
      });
    }
    return this._wPromise;
  },
  /* Whether a sync field is available (fields that are not ready do not take part in upload/merge) */
  fieldReady: function(f){
    if(f === 'writingPhrases') return !!this.readyWriting;
    /* DATA-1 (10-26): after the speaking bank moved to js/data-static.js, speaking also needs a readiness check —
       when not ready, local DATA.speaking is empty (new users) or still the previous local copy,
       and must never be used for upload/merge (it would clear the cloud question bank and answers). */
    if(f === 'speaking') return !!this.readyStatic;
    return true;
  },
  /* ── DATA-1 (10-26) on-demand loading of the speaking bank (same scheme as factory-writing, see the file-header comment)──────────
     Before ready: speaking is not uploaded, does not take part in cloud merge, and speaking version migration is suspended; locally stored speaking data is still restored by hubLoad.
     After ready: seed the official bank for new users + run suspended version migrations (triggered by markStaticReady). */
  readyStatic: false,
  loadStatic: null,
  _sPromise: null,
  _sWaiters: [],
  onStaticReady: function(fn){
    if(this.readyStatic){ try{ fn(); }catch(e){ console.error('[static] 就绪回调失败：', e); } return; }
    this._sWaiters.push(fn);
  },
  markStaticReady: function(){
    if(this.readyStatic) return;
    this.readyStatic = true;
    const q = this._sWaiters; this._sWaiters = [];
    for(const fn of q){ try{ fn(); }catch(e){ console.error('[static] 就绪回调失败：', e); } }
  },
  ensureStatic: function(){
    if(this.readyStatic) return Promise.resolve(true);
    if(typeof this.loadStatic !== 'function') return Promise.resolve(false);
    if(!this._sPromise){
      const self = this;
      this._sPromise = new Promise(function(resolve){
        try{
          self.loadStatic(function(ok){
            if(ok === false){ self._sPromise = null; console.error('[static] 口语题库加载失败（稍后可重试）'); resolve(false); }
            else resolve(true);
          });
        }catch(e){ self._sPromise = null; console.error('[static] 口语题库加载异常：', e); resolve(false); }
      });
    }
    return this._sPromise;
  }
};
/* Step 2: being "not ready" is the norm — entry points that need it proactively call ensureWriting() (see loadWriting in js/common.js). */

const MED_DURATION_MS = 12 * 3600 * 1000;

let DATA = {
  sessions: [],
  notes: [],
  meds: [],
  words: [],
  plans: [],
  route: {
    current: null,
    draft: null,
    taskSources: [],
    syncRecords: [],
    version: 0,
    updatedAt: 0,
    lastSyncedRouteVersion: null,
    migration: { done: false, migratedAt: null, missing: [] }
  },
  materials: null,   // Universal-material store: null = not migrated; after migration {persona, materials:[], gaps:[], answers:{}}
  corpus: [],
  activeTimer: null,   // Cross-device mirror of an in-progress timer: {moduleId,...,startTs,paused,pauseStart,pauseAccum,targetSec,mode,updatedAt}; after ending it is {ended:true,updatedAt}
  scores: [],
  settings: {
    name: '',
    examDate: '',
    examDates: [],
    theme: 'light',
    dailyGoalHours: 0,
    targets: { overall: 0, listening: 0, reading: 0, writing: 0, speaking: 0 },
    relayToken: '',
    syncCode: '',
    autoSync: true,
    diagnosis: null,   // 10/2 exam-prep diagnosis (33rd batch): diagnostic questionnaire + assessment result + time-slot capacity, as a whole sub-object; merge goes through SYNC_SETTINGS_FIELDS with field-level "newer wins"
    planLastOpen: '',  // 10/2 commit4: date "Today's Plan" was last opened (YYYY-MM-DD); prompt to reshuffle if she hasn't returned for 3 days; field-level sync
    // 10/3 avatar selection: store only the filename under img/avatars/ (not the image itself), so cloud sync carries only a few dozen bytes.
    // 8 user avatars (open-peeps, 4 female / 4 male, DiceBear CC0, no attribution required);
    // 4 examiners (img/examiner/*.jpg, photorealistic photos, for the speaking mock exam in mock.js only);
    // 🔴 On the evening of 10/20 she was furious and had this fixed: "real-photo examiners but cartoon avatars for practice" → added coachAvatar (2 avataaars cartoons,
    //    used only for the bubbles on the speaking-practice page), completely separate from examAvatar. Existing users lack this field → av-picker valid() mismatch falls back to exam-f.
    avatar: 'user-f1',
    coachAvatar: 'exam-f',
    examAvatar: 'ex-sophia',
    _fieldTs: {}
  },
  errorbook: [],
  longSent: [],           // Long/difficult sentence breakdown records (merged into the "Words & Sentences" page, read/written by corpus.js; errorbook.js has been reduced to a redirect page)
  energy: [],
  checkins: [],
  mockRecords: [],
  deletedIds: [],   // Global tombstones: the set of raw ids from all delete operations, propagating deletions across sync
  revivedIds: [],   // Reverse tombstones (9/17): keys for words that were "added back" ('en:' + lowercase), propagated via sync union; at merge time deleted \ revived
  deletedWrongKeys: [],   // Wrong-sentence-level tombstones: keys for deleted "correct sentence + wrong version" combinations (sourceId|right|wrong), propagating single-item deletions in the error book/dictation details across sync
  coachMem: [],     // 10/3 AI practice long-term memory: [{t:timestamp, text:short Chinese phrase}] (her recurring mistakes/preferences/long-term requirements); mergeData unions by text across devices; she can "forget all" in the practice session
  speaking: (typeof SPEAKING_BANK !== 'undefined' ? SPEAKING_BANK : []),   // Pure official question bank (questions only); framework masters (sp_p1_*/sp_p2_*) have been removed, no framework-type content is mixed in. DATA-1: the bank has moved to js/data-static.js; this is empty until ready (seeded once it becomes ready)
  speakingStories: [],
  writingScores: [],
  dictationSources: [],   // Dictation book: [{id,title,text,createdAt}]
  dictationLogs: [],      // Error records: [{id,sourceId,sourceTitle,date,userText,correctText,mistakes,weakThisTime,parsed}]
    /* 2026-10-17 first-paint slimming, step 2: factory content (writing templates / starter phrases) has moved to js/factory-writing.js,
       loaded only for the writing shell / error book / cloud-overwrite backfill; while not ready, the HUB_FACTORY readiness gate covers it (no upload, no merge, migration suspended). */
  writing: [],
  writingPhrases: []
};

// Snapshot of writing-template defaults, used during migration to fill in newly added templates / rewrite titles (manually deleted ones are not restored, controlled by deletedIds)
let DEFAULT_WRITING_TEMPLATES = JSON.parse(JSON.stringify(DATA.writing));   // Empty array while factory content is not ready, filled in once js/factory-writing.js is ready (see HUB_FACTORY)

let _hubLoaded = false;
/* Deep merge: defaults are the baseline, user data overrides.
   - Object fields merge recursively;
   - Array fields are replaced wholesale (elements are not merged, to avoid duplicates/dirty data from merging old and new arrays);
   - Top-level fields follow the defaults, so fields missing for existing users are filled in automatically and never undefined. */
function deepMergeDefaults(def, user){
  if(user == null || typeof user !== 'object') return def;
  const out = Array.isArray(def) ? def.slice() : Object.assign({}, def);
  for(const k of Object.keys(user)){
    const uv = user[k];
    if(uv == null) continue;
    if(typeof uv === 'object' && !Array.isArray(uv) && typeof def[k] === 'object' && def[k] !== null){
      out[k] = deepMergeDefaults(def[k], uv);
    } else {
      out[k] = uv;
    }
  }
  return out;
}

function hubLoad(){
  if(_hubLoaded) return;   // Idempotent: localStorage is parsed only once per real page load (the two call sites, data.js evaluation + common.js ready, take effect only once)
  _hubLoaded = true;
  try{
    if(!DATA || typeof DATA !== 'object') DATA = {};
    const raw = localStorage.getItem(HUB_KEY);
    if(!raw) hubOffloadLoad();   // QUOTA-SELFHEAL-1: when localStorage is cleared or cannot be written to, restore asynchronously from the IndexedDB fallback copy
    if(raw){
      const parsed = JSON.parse(raw);
      // Only merge when the stored value is a valid object; if it was written as "null"/"[]"/a scalar (abnormal write),
      // Keep the in-memory default DATA to avoid "all data disappearing" after a refresh
      if(parsed && typeof parsed === 'object' && !Array.isArray(parsed)){
        // Deep merge: defaults as baseline, user data overrides; array fields replaced wholesale, missing top-level fields filled in automatically
        DATA = deepMergeDefaults(DATA, parsed);
      } else {
        console.warn('本地数据结构异常，已忽略损坏的存储，沿用默认数据');
      }
    }
    // Account credential self-healing: if the main blob is cleared or loses syncCode/relayToken (historical autoClean removeItem and similar bugs),
    // backfill from the isolated credential keys so "login state/Key/account" is reliably preserved across sessions and not accidentally cleared.
    // ⚠️ Must be called outside if(raw): when HUB_KEY as a whole has been removeItem'd, raw is null,
    //    if placed inside if(raw) it would always be skipped and credentials would be lost (exactly the real cause of the user's "log out, log back in, and everything is gone").
    restoreCredsIfMissing();
    // Fallback: ensure all array fields are non-undefined (no crash even with extremely corrupted data)
    const arrayFields = ['sessions','notes','meds','words','plans','corpus','scores','errorbook',
      'energy','checkins','speaking','writing','writingScores','speakingStories','writingPhrases','mockRecords',
      'dictationSources','dictationLogs','longSent','deletedIds','revivedIds'];
    for(const f of arrayFields){ if(!Array.isArray(DATA[f])) DATA[f] = []; }
    // 2026-08-29 fix: early dictation records (dictationLogs) may have no id, so delete tombstones (deleting a whole entry depends on log.id)
    // and partial-deletion updatedAt (merge gives local priority by id) would both fail, causing the error book to "delete then revive".
    // Globally backfill uids and call hubSave to trigger upload, so the cloud also gets logs with ids, eliminating merge divergence.
    if(Array.isArray(DATA.dictationLogs)){
      let _dmig = false;
      DATA.dictationLogs.forEach(l => { if(l && l.id == null){ l.id = uid(); _dmig = true; } });
      if(_dmig) hubSave();
    }
    // 9/23 redundant log deduplication: the 8/23-24 old template-dictation bug left 5169 exact-content duplicates (~2.8MB UTF-16),
    // blowing past the iPhone Safari 5MB quota → save failures / no sync on mobile. Signature-based dedup is idempotent and writes to disk only when duplicates actually exist;
    // After local cleanup, the cloud sync uploads it, and the cloud and other devices slim down automatically.
    (function dedupeDictationLogsAtLoad(){
      if(trimDictationDupes()) hubSave();
    })();
    if(!DATA.settings || typeof DATA.settings !== 'object') DATA.settings = {};
    // Speaking bank version control (refactored 2026-08-23: permanently fix "version upgrades swallow user answers"):
    //   Use the official SPEAKING_BANK (questions only, actual question count follows the array) as the sole baseline; never replace wholesale.
    //   Merge rule: official questions are always kept; the "personal content" of local questions with the same id (answers / cross-question answers / practice records)
    //   is backfilled into the official questions; extra non-official local questions (old 100+ questions, framework masters sp_p*) are simply discarded —
    //   implementing the user's requirement: no matter how the bank is versioned or what old data is imported, only "content of questions that were practiced/filled in" is imported,
    //   with no new questions outside the official bank and no overwriting of official questions.
    // Optimization: only re-run the merge + write to disk when the speaking bank version changes; otherwise skip,
    // to avoid a full-bank disk write on every load (the larger the data, the more lag).
    // 9/23 one-time self-heal: clear leftover historical "speaking-question tombstones" (starting with sb_).
    //   the merge no longer reads them, but deletedIds propagates via cloud sync union — if not cleaned,
    //   another device uploads old tombstones and, after local merge, sb_* entries reappear in deletedIds (dirty data),
    //   and the size only grows, never shrinks. Only clear the sb_ prefix: word tombstones (en:) and material/writing-template tombstones are left completely untouched.
    (function clearSpeakingTombstones(){
      let dirty = false;
      if(Array.isArray(DATA.deletedIds)){
        const before = DATA.deletedIds.length;
        DATA.deletedIds = DATA.deletedIds.filter(id => !(typeof id === 'string' && id.indexOf('sb_') === 0));
        if(DATA.deletedIds.length !== before) dirty = true;
      }
      if(DATA.settings && Array.isArray(DATA.settings.deletedSpeakingIds)){
        delete DATA.settings.deletedSpeakingIds;
        dirty = true;
      }
      if(dirty) hubSave();
    })();
    /* DATA-1 (10-26): speaking bank version migration — the bank has moved to js/data-static.js; suspend while not ready.
       The reason for suspending is the same as for the writing templates above: when not ready, SPEAKING_BANK is undefined,
       so this whole block is skipped → DATA.speakingVersion never gets filled in → the speaking-page banner keeps flashing "question bank updated".
       Once ready, markStaticReady() runs these callbacks. */
    function migrateSpeakingBank(){
      if(typeof HUB_FACTORY !== 'undefined' && HUB_FACTORY && typeof HUB_FACTORY.onStaticReady === 'function' && !HUB_FACTORY.readyStatic){
        HUB_FACTORY.onStaticReady(migrateSpeakingBank);
        return;
      }
      if(SPEAKING_BANK && SPEAKING_BANK.length && DATA.speakingVersion !== SPEAKING_BANK_VERSION){
        DATA.speaking = mergeSpeakingKeepAnswers(DATA.speaking);
        DATA.speakingVersion = SPEAKING_BANK_VERSION;
        hubSave();
      }
    }
    migrateSpeakingBank();
    // Writing template migration (2026-08-22): fill in the new 5.0 universal versions and sync old template titles; manually deleted ids are recorded in deletedIds and not restored.
    // 2026-10-17: suspend while factory content (template masters) is not ready and run after it becomes ready — otherwise DEFAULT_WRITING_TEMPLATES is empty,
    // and migration would wrongly compute "everything is missing"; suspending does not affect locally stored templates (hubLoad has already overwritten defaults with local content).
    (function migrateWritingTemplates(){
      if(!HUB_FACTORY.readyWriting){
        HUB_FACTORY.onWritingReady(function(){ if(typeof migrateWritingTemplates === 'function') migrateWritingTemplates(); });
        return;
      }
      const titleUpdates = {
        wt_a: '动态图（线/柱带年份）',
        wt_b: '静态图（饼/表/静态柱）',
        wt_c: '地图题（改造前后对比）',
        wt_d: '流程图（自然过程/工序/循环）',
        wt_ba: '观点型（第一优先背）',
        wt_bb: '讨论型（第二优先背）',
        wt_a5: '动态图（线图/柱状图/变化图）完整背诵版',
        wt_b5: '静态图（饼图/表格）完整背诵版',
        wt_c5a: '地图题万能版·对比两个图（5分目标）',
        wt_c5b: '地图题万能版·before & after（5分目标）',
        wt_d5: '流程图万能版（5分目标）',
        wt_cr1: '原因+解决/结果（万能版）',
        wt_cr2: '只问原因（万能版）'
      };
      const categoryUpdates = {
        wt_a: '动态图', wt_b: '静态图', wt_c: '地图题', wt_d: '流程图',
        wt_ba: '观点型', wt_bb: '讨论型',
        wt_a5: '动态图', wt_b5: '静态图', wt_c5a: '地图题', wt_c5b: '地图题', wt_d5: '流程图',
        wt_cr1: 'Report', wt_cr2: 'Report'
      };
      const oldCategoryMap = {
        '大作文观点型': '观点型', '大作文讨论型': '讨论型', '大作文Report': 'Report',
        '小作文动态图': '动态图', '小作文静态图': '静态图', '小作文地图题': '地图题', '小作文流程图': '流程图',
        '小作文A': '动态图', '小作文B': '静态图', '小作文C': '地图题', '小作文D': '流程图',
        '大作文A': '观点型', '大作文B': '讨论型'
      };
      if(Array.isArray(DATA.writing)){
        var wdirty = false;
        DATA.writing.forEach(t => {
          if(t && titleUpdates[t.id]){ t.title = titleUpdates[t.id]; wdirty = true; }
          if(t && categoryUpdates[t.id]){ t.category = categoryUpdates[t.id]; wdirty = true; }
          if(t && oldCategoryMap[t.category]){ t.category = oldCategoryMap[t.category]; wdirty = true; }
        });
        const deletedIds = new Set(DATA.deletedIds || []);
        // 2026-08-23: Report templates converged to a single "state a position first, then analyze" skeleton (user-made); the old 4 Report defaults are no longer kept
        ['wt_cr1','wt_cr2','wt_cr4'].forEach(id => deletedIds.add(id));
        // If these old Report templates are still in the user's browser, force-remove them; also check whether the existing wt_cr3 needs refreshing to the new skeleton
        const beforeLen = DATA.writing.length;
        DATA.writing = DATA.writing.filter(t => !(t && t.category === 'Report' && ['wt_cr1','wt_cr2','wt_cr4'].includes(t.id)));
        if(DATA.writing.length !== beforeLen) wdirty = true;
        const cr3Default = DATA.writing.find(t => t.id === 'wt_cr3');
        if(cr3Default){
          const seed = DEFAULT_WRITING_TEMPLATES.find(t => t.id === 'wt_cr3');
          if(seed){ cr3Default.skeleton = seed.skeleton; cr3Default.title = seed.title; cr3Default.tips = seed.tips; wdirty = true; }
        }
        // 2026-08-23: universal versions for dynamic charts/static charts/map comparison/map changes/flowcharts replaced with the user's "full memorization version" skeletons; locally stored copies for existing users must also be refreshed
        ['wt_a5','wt_b5','wt_c5a','wt_c5b','wt_d5','wt_ba','wt_bb','wt_cr3'].forEach(id => {
          const local = DATA.writing.find(t => t.id === id);
          const seed = DEFAULT_WRITING_TEMPLATES.find(t => t.id === id);
          if(local && seed){ local.skeleton = seed.skeleton; local.title = seed.title; local.tips = seed.tips; wdirty = true; }
        });
        /* 10-23 W-4: wholesale refresh of official master skeletons (36 four-tier progression ladders + 6 memorization-version rewrites).
           Why no longer whitelist ids one by one: the previous version refreshed only 8 ids, so the other 28 sets stayed on old content forever for existing users,
           with changes to the factory file invisible (measured: 29 of 42 local sets still had the old skeleton).
           Policy = **refresh only official masters, and only when the master skeleton differs from the local one**:
             · User-created templates (id not among the masters) are always skipped, never overwritten;
             · Content the user filled in is not in skeleton (it lives in writingFills), so refresh does not lose her fill-ins;
             · title / level / category are synced too, to avoid "content upgraded but title still says 5-band".
           ⚠️ Tombstones (deletedIds) only govern "don't revive what no longer exists", not "what is still on this device" —
              measured: her wt_c / wt_d entries were both in tombstones and still local (deleted historically, then came back),
              and skipping them by tombstone too would leave those two sets stuck on the old 79-word skeleton forever. So here we judge only by "exists locally". */
        if(Array.isArray(DATA.writing) && DEFAULT_WRITING_TEMPLATES.length){
          const seedById = new Map(DEFAULT_WRITING_TEMPLATES.map(t => [t.id, t]));
          DATA.writing.forEach(t => {
            if(!t || !t.id) return;
            const seed = seedById.get(t.id);
            if(!seed || !seed.skeleton) return;
            if(t.skeleton !== seed.skeleton){ t.skeleton = seed.skeleton; wdirty = true; }
            if(seed.tips && t.tips !== seed.tips){ t.tips = seed.tips; wdirty = true; }
            if(seed.level && t.level !== seed.level){ t.level = seed.level; wdirty = true; }
            if(seed.category && t.category !== seed.category){ t.category = seed.category; wdirty = true; }
          });
        }
        /* 10/10: writing template tiers — add the level field to templates already in existing users' localStorage (**fill only when missing**,
           do not overwrite user-created ones; written to disk in the same pass as the skeleton/title/tips refresh above). */
        DATA.writing.forEach(t => {
          if(!t || t.level) return;
          const seed = DEFAULT_WRITING_TEMPLATES.find(x => x.id === t.id);
          if(seed && seed.level){ t.level = seed.level; wdirty = true; }
        });
        const existingIds = new Set(DATA.writing.map(t => t.id));
        const missing = DEFAULT_WRITING_TEMPLATES.filter(t => !existingIds.has(t.id) && !deletedIds.has(t.id));
        if(missing.length){ DATA.writing = DATA.writing.concat(missing); wdirty = true; }
        // Template migration (title/category/skeleton refresh) must be written to disk, or it only takes effect in memory and the old localStorage still shows old templates after a refresh.
        // Optimization: only write to disk when there are actual changes, to avoid a full-bank disk write on every load (the larger the data, the more lag).
        if(wdirty) hubSave();
      }
    })();
    // Note: the speaking tier system has abandoned the migrateSpeakingTiers remap — the version-number mechanism replaces DATA.speaking wholesale with SPEAKING_BANK,
    // tiers follow the SPEAKING_BANK definitions; no need to write back the old mapping (it would wrongly change ultra questions such as tallbuilding back to high).
    // Exam countdown migration: only when the user already has an examDate that has passed, find a future date among known sessions to correct it.
    // When examDate is empty for new/cleared users, do not auto-fill any fixed date, to avoid private-browsing browsers seeing someone else's session.
    const curExam = DATA.settings.examDate;
    const curExamDt = curExam ? new Date(curExam + 'T00:00:00') : null;
    const today0 = new Date(); today0.setHours(0,0,0,0);
    if(curExam && !isNaN(curExamDt) && curExamDt < today0){
      const KNOWN_EXAMS = ['2026-08-25', '2026-09-13']; // Second session, third session (target score)
      const future = KNOWN_EXAMS.filter(d => {
        const dt = new Date(d + 'T00:00:00');
        return !isNaN(dt) && dt >= today0;
      });
      if(future.length){
        DATA.settings.examDate = future[0];
        DATA.settings.examDates = future;
      }
    }
    // Self-heal: clean dirty words in the bank whose en is not a "non-empty string" (pronunciation assessment red words once wrote undefined/null, crashing the practice page)
    if(Array.isArray(DATA.words)){
      const before = DATA.words.length;
      DATA.words = DATA.words.filter(w => w && typeof w.en === 'string' && w.en.trim() !== '');
      if(DATA.words.length !== before){ console.warn('已清洗 ' + (before - DATA.words.length) + ' 个脏词'); hubSave(); }
      // v1.2 field defaults: fill default fields only for "non-legacy-format" words; legacy-format words (including mc*) are left to the ensureWordV12 migration in practice.js,
      // untouched here, to avoid overwriting level and causing the migration to be skipped.
      let wdirty = false;
      DATA.words.forEach(w => {
        if(!w || typeof w.en !== 'string') return;
        const isOld = (w.mcInterval != null || w.mcDue != null || w.mcStreak != null || w.mcLapses != null || w.mcLast != null);
        if(isOld) return;
        if(w.level == null){ w.level = 0; wdirty = true; }
        if(w.nextReview == null){ w.nextReview = todayKey(); wdirty = true; }
        if(w.errTotal == null){ w.errTotal = 0; wdirty = true; }
        if(w.errStreak == null){ w.errStreak = 0; wdirty = true; }
        if(w.fuzzyStreak == null){ w.fuzzyStreak = 0; wdirty = true; }
        if(w.hardWord == null){ w.hardWord = false; wdirty = true; }
        if(w.okStreak == null){ w.okStreak = 0; wdirty = true; }
        if(w.keyWord == null){ w.keyWord = false; wdirty = true; }
        if(w.ts == null){ w.ts = Date.now(); wdirty = true; }
      });
      if(wdirty) hubSave();
    }
    // 2026-09-06 cleanup: metadata noise mixed into cn during Excel/old word-bank tool imports (IPA, error counts, frequency ranges,
    // date timestamps, example sentences, etc.), showing up as a long tail on definitions like "; səˈpɔːt; 2; serport; 120~149 times; 2026-07-27 ...".
    // Salvage-style cleanup: lift IPA segments into the ipa field (display slot on flashcards), keep only part of speech + Chinese senses in cn, discard the rest of the noise.
    // Marker gate + hubSave only when there are actual changes (iron rule for migrations); see the function declarations below for salvageWordCn/isNoiseSeg.
    if(!DATA._cnCleanV1){
      DATA._cnCleanV1 = true;
      if(Array.isArray(DATA.words)){
        let cdirty = false;
        for(const w of DATA.words){
          if(!w || typeof w.cn !== 'string' || !w.cn) continue;
          const r = salvageWordCn(w.cn, w.ipa);
          if(r.cn !== w.cn){ w.cn = r.cn; cdirty = true; }
          if(r.ipa && r.ipa !== String(w.ipa || '').trim()){ w.ipa = r.ipa; cdirty = true; }
        }
        if(cdirty) hubSave();
      }
    }
    // Evening of 2026-09-06 · v2 rescan: fix for missed phrase entries — the old tool's phrase tables used variant semicolons (U+037E/﹔, visually identical to ;)
    // which the v1 segmenting regex didn't recognize → the whole cn was left as-is; and frequency like "phrase group 11~19 times" and the "phrase." prefix were not covered by v1 patterns either.
    // New marker gate: browsers that already ran v1 will also run this rescan (the cleanup function has been upgraded to all semicolon variants + new patterns; re-running is idempotent).
    if(!DATA._cnCleanV2){
      DATA._cnCleanV2 = true;
      if(Array.isArray(DATA.words)){
        let cdirty = false;
        for(const w of DATA.words){
          if(!w) continue;
          const cn0 = typeof w.cn === 'string' ? w.cn : '';
          const isPhrase = /\s/.test(String(w.en || ''));
          const r = salvageWordCn(cn0, w.ipa, isPhrase);
          if(r.cn !== cn0){ w.cn = r.cn; cdirty = true; }
          if(r.ipa && r.ipa !== String(w.ipa || '').trim()){ w.ipa = r.ipa; cdirty = true; }
          if(isPhrase && /^(?:phrase|phr|短语)/i.test(String(w.pos || ''))){ w.pos = ''; cdirty = true; }
        }
        if(cdirty) hubSave();
      }
    }
    // Evening of 2026-09-06 · v3 rescan: ① normalize part of speech for phrases to phrase. (requested by Zhizhi; v2 policy was to clear it, this migration changes the policy to set it,
    //   so lists/flashcards show a phrase. label based on pos); ② rescan with the upgraded isNoiseSeg cleanup — delete Chinese/English example sentences (English with relaxed punctuation,
    //   Chinese ending in a period), strip stray leading/trailing punctuation (openings like "phrase. , at present"); already-clean words are idempotently left untouched.
    // One-time marker gate + hubSave only when there are actual changes (iron rule for migrations); the cloud-sync merge exit applies the same cleanup, self-healing on both paths.
    if(!DATA._cnCleanV3){
      DATA._cnCleanV3 = true;
      if(Array.isArray(DATA.words)){
        let v3dirty = false;
        for(const w of DATA.words){
          if(!w) continue;
          const isPhrase = /\s/.test(String(w.en || ''));
          if(isPhrase && w.pos !== 'phrase.'){ w.pos = 'phrase.'; v3dirty = true; }
          const cn0 = typeof w.cn === 'string' ? w.cn : '';
          const r = salvageWordCn(cn0, w.ipa, isPhrase);
          if(r.cn !== cn0){ w.cn = r.cn; v3dirty = true; }
          if(r.ipa && r.ipa !== String(w.ipa || '').trim()){ w.ipa = r.ipa; v3dirty = true; }
        }
        if(v3dirty) hubSave();
      }
    }
    // Morning of 2026-09-07 · v4 rescan: isNoiseSeg upgraded again — delete frequency with circled numbers like "11 times②" and inflection notes such as 'past tense and past participle of "descend"'
    // (from Zhizhi's 9/7 flashcard screenshot). Same loop as v3, idempotent; browsers that already ran v3 are triggered to rescan by this new marker.
    if(!DATA._cnCleanV4){
      DATA._cnCleanV4 = true;
      if(Array.isArray(DATA.words)){
        let v4dirty = false;
        for(const w of DATA.words){
          if(!w) continue;
          const cn0 = typeof w.cn === 'string' ? w.cn : '';
          const r = salvageWordCn(cn0, w.ipa, /\s/.test(String(w.en || '')));
          if(r.cn !== cn0){ w.cn = r.cn; v4dirty = true; }
          if(r.ipa && r.ipa !== String(w.ipa || '').trim()){ w.ipa = r.ipa; v4dirty = true; }
        }
        if(v4dirty) hubSave();
      }
    }
    // Morning of 2026-09-07 · v5 rescan: salvageWordCn pre-wash upgraded — strip parenthesized inflection notes (e.g. "begin (past tense and past participle of initiate)"
    // attached to the end of a sense rather than a standalone segment, so isNoiseSeg can't catch it; instead pre-strip the whole cn before segment-level cleanup). Idempotent; new marker triggers a rescan.
    if(!DATA._cnCleanV5){
      DATA._cnCleanV5 = true;
      if(Array.isArray(DATA.words)){
        let v5dirty = false;
        for(const w of DATA.words){
          if(!w) continue;
          const cn0 = typeof w.cn === 'string' ? w.cn : '';
          const r = salvageWordCn(cn0, w.ipa, /\s/.test(String(w.en || '')));
          if(r.cn !== cn0){ w.cn = r.cn; v5dirty = true; }
          if(r.ipa && r.ipa !== String(w.ipa || '').trim()){ w.ipa = r.ipa; v5dirty = true; }
        }
        if(v5dirty) hubSave();
      }
    }
    // Morning of 2026-09-07 · v6 rescan: inflection keyword list expanded — "noun plural/verb plural/noun singular/singular" (three reports from Zhizhi on the morning of 9/7:
    // "the monarch's rule (noun plural of reign)"). Spaces inside the parentheses were already supported; idempotent; new marker triggers a rescan.
    if(!DATA._cnCleanV6){
      DATA._cnCleanV6 = true;
      if(Array.isArray(DATA.words)){
        let v6dirty = false;
        for(const w of DATA.words){
          if(!w) continue;
          const cn0 = typeof w.cn === 'string' ? w.cn : '';
          const r = salvageWordCn(cn0, w.ipa, /\s/.test(String(w.en || '')));
          if(r.cn !== cn0){ w.cn = r.cn; v6dirty = true; }
          if(r.ipa && r.ipa !== String(w.ipa || '').trim()){ w.ipa = r.ipa; v6dirty = true; }
        }
        if(v6dirty) hubSave();
      }
    }
    // Morning of 2026-09-07 · v7 rescan: ① switch quote characters to \uXXXX escapes — curly-quote literals were once corrupted into ASCII by encoding (confirmed with od),
    // so curly-quote inflection segments like the plural of "tide" never matched; ② added deletion of mixed-language segments (starting in English + containing Chinese = bilingual example-sentence fragments).
    // Idempotent; new marker triggers a rescan.
    if(!DATA._cnCleanV7){
      DATA._cnCleanV7 = true;
      if(Array.isArray(DATA.words)){
        let v7dirty = false;
        for(const w of DATA.words){
          if(!w) continue;
          const cn0 = typeof w.cn === 'string' ? w.cn : '';
          const r = salvageWordCn(cn0, w.ipa, /\s/.test(String(w.en || '')));
          if(r.cn !== cn0){ w.cn = r.cn; v7dirty = true; }
          if(r.ipa && r.ipa !== String(w.ipa || '').trim()){ w.ipa = r.ipa; v7dirty = true; }
        }
        if(v7dirty) hubSave();
      }
    }
    // Noon on 2026-09-07 · v8 rescan: salvageWordCn pre-wash upgraded — strip parenthesized grammar annotations like "(noun, verb is recover"
    // (including unclosed-parenthesis forms, from Zhizhi's 9/7 screenshot). Idempotent; new marker triggers a rescan (the user's device already has _cnCleanV7 set, so a new gate is required).
    if(!DATA._cnCleanV8){
      DATA._cnCleanV8 = true;
      if(Array.isArray(DATA.words)){
        let v8dirty = false;
        for(const w of DATA.words){
          if(!w) continue;
          const cn0 = typeof w.cn === 'string' ? w.cn : '';
          const r = salvageWordCn(cn0, w.ipa, /\s/.test(String(w.en || '')));
          if(r.cn !== cn0){ w.cn = r.cn; v8dirty = true; }
          if(r.ipa && r.ipa !== String(w.ipa || '').trim()){ w.ipa = r.ipa; v8dirty = true; }
        }
        if(v8dirty) hubSave();
      }
    }
    // Noon on 2026-09-07 · v9 rescan: ① delete pure-English sentences (no Chinese + ≥3 English words, may contain digits/$); ② expand the inflection list with "inflected form/base form";
    // ③ pre-wash strips bare trailing English fragments (e.g. "fall; drpt"). Idempotent; new marker triggers a rescan.
    if(!DATA._cnCleanV9){
      DATA._cnCleanV9 = true;
      if(Array.isArray(DATA.words)){
        let v9dirty = false;
        for(const w of DATA.words){
          if(!w) continue;
          const cn0 = typeof w.cn === 'string' ? w.cn : '';
          const r = salvageWordCn(cn0, w.ipa, /\s/.test(String(w.en || '')));
          if(r.cn !== cn0){ w.cn = r.cn; v9dirty = true; }
          if(r.ipa && r.ipa !== String(w.ipa || '').trim()){ w.ipa = r.ipa; v9dirty = true; }
        }
        if(v9dirty) hubSave();
      }
    }
    // Evening of 2026-09-08 · v10 rescan: upgraded the rule for bare trailing English fragments (per Zhizhi's 9/8 screenshot, "bronze; bronze color; bronz" still slipped through) —
    // ① separators expanded to include commas; ② tokens may have trailing punctuation (e.g. "bronze."); ③ multiple consecutive tokens allowed (e.g. "drpt dropped").
    // Idempotent; new marker triggers a rescan (older devices already have _cnCleanV9 set, so a new gate is required).
    if(!DATA._cnCleanV10){
      DATA._cnCleanV10 = true;
      if(Array.isArray(DATA.words)){
        let v10dirty = false;
        for(const w of DATA.words){
          if(!w) continue;
          const cn0 = typeof w.cn === 'string' ? w.cn : '';
          const r = salvageWordCn(cn0, w.ipa, /\s/.test(String(w.en || '')));
          if(r.cn !== cn0){ w.cn = r.cn; v10dirty = true; }
          if(r.ipa && r.ipa !== String(w.ipa || '').trim()){ w.ipa = r.ipa; v10dirty = true; }
        }
        if(v10dirty) hubSave();
      }
    }
    // 2026-08-30 fix: words left over from old code that were "mastered (cleared=true) but nextReview<=today",
    // would be re-queued by buildQueue and counted under the "to learn" OR rule, causing "mastered words reappearing + inflated to-learn count".
    // These words should already be scheduled for future review; here we push them to tomorrow once, removing them from today's to-learn list and queue (they return via the normal Leitner cycle later).
    // Run only once (marker DATA._repairMasteredDueV), to avoid permanently pushing all due review words back every day and breaking the memory curve.
    // ⚠️ The marker is only set, not proactively written to disk; hubSave is called only when an actual repair happened (the marker is written along with DATA):
    //    unconditional writes would add one full-bank write on every load/clear (migrations must not call hubSave unconditionally);
    //    if there was no repair and the marker wasn't persisted, re-running this loop on the next load is a no-op with no side effects.
    // ⚠️ Cannot use addDays from common.js: data.js executes before common.js (defer order),
    //    so when top-level hubLoad reaches here addDays is still undefined → the TypeError is silently swallowed by catch,
    //    meaning this repair never took effect since it shipped on 2026-08-30 (discovered in testing on 2026-09-04). Use our own todayKey to compute tomorrow instead.
    if(!DATA._repairMasteredDueV){
      DATA._repairMasteredDueV = true;
      if(Array.isArray(DATA.words)){
        const tk = todayKey();
        const _d = new Date(); _d.setHours(0,0,0,0); _d.setDate(_d.getDate()+1);
        const tomorrow = todayKey(_d);   // +1 day from local midnight, no DST drift
        let changed = false;
        for(const w of DATA.words){
          if(w && w.cleared === true && (w.nextReview || '') <= tk){
            w.nextReview = tomorrow;   // Push to tomorrow; no longer appears today
            changed = true;
          }
        }
        if(changed) hubSave();
      }
    }
  }catch(e){ console.warn('读取本地数据失败', e); }
}

/* 9/23: dictationLogs content-signature deduplication (idempotent, returns whether anything was cleaned).
   Background: the 8/23-24 old template-dictation code once wrote the same check result 5169 times with new ids (identical content, only id differs),
   taking up about 2.8MB (UTF-16 terms) and blowing past iPhone Safari's ~5MB localStorage quota
   → every save on mobile threw QuotaExceededError, surfacing as "save failed: browser storage unavailable / cannot sync".
   (Desktop Chrome/Edge has a 10MB quota, so it never blew up.)
   Two practices with the same content on the same day get mistakenly merged into one — the error book aggregates by "correct sentence + wrong version", so it is unaffected; acceptable. */
function trimDictationDupes(){
  if(!Array.isArray(DATA.dictationLogs) || DATA.dictationLogs.length < 2) return false;
  const seen = new Set(); const kept = [];
  for(const l of DATA.dictationLogs){
    if(!l) continue;
    const sig = JSON.stringify([l.sourceId || '', l.title || '', l.date || '', l.userText || '', l.correctText || '', l.mistakes || [], l.weakThisTime || null]);
    if(seen.has(sig)) continue;
    seen.add(sig); kept.push(l);
  }
  if(kept.length === DATA.dictationLogs.length) return false;
  DATA.dictationLogs = kept;
  return true;
}

/* 11-13 QUOTA-SELFHEAL-1: iPhone Safari local storage is about 5MB (in UTF-16 terms; may be lower under memory pressure/in private mode).
   When the main blob cannot be written, perform tiered self-rescue: never silently drop data, never pop up a blocking modal.
   Mature policy: on quota excess, do "targeted cleanup + retry" (delete pure-cache keys by prefix; clear() is forbidden because it would delete credentials/theme by mistake),
   and if it still doesn't fit, fall back to IndexedDB (asynchronous, larger capacity), leaving the existing cloud-sync pipeline unchanged.
   All three small functions only serve hubSave/hubLoad; no new public API, no changes to the DATA structure. */
var HUB_OFFLOAD_DB = 'ielts_hub_offload';
var HUB_OFFLOAD_FLAG = 'hub_offloaded_v1';
/* These keys are all pure caches — "answer drafts / last score / volume / pane split ratio / top-bar notice cache / role cache" —
   each feature recreates them next time after deletion; they hold no user study data. The main blob, credentials, login, onboarding, device id, and offload marker are all left untouched. */
function hubCacheKeyPrefixes(){
  return ['hub_bank_draft_','hub_bank_full_draft','hub_bank_full_l_draft','hub_bank_last_',
    'hub_bank_vol','hub_bank_rate','hub_bank_lmode','hub_ex_split_pct','hub_ex_ai_h',
    'ielts_study_hub_active','hub_sw_known','hub_msg_dismiss','hub_role_v1','hub_side_scroll',
    'hub_anc_items_v1','hub_anc_read'];
}
function hubKeepKey(k){
  return k===HUB_KEY || k===CREDS_KEY || k==='hub_onboarding_v2' || k==='hub_auth_token' ||
    k==='hub_device_id' || k==='hub_vip_flag_v1' || k===HUB_OFFLOAD_FLAG;
}
function shedLocalCacheKeys(){
  try{
    var pref = hubCacheKeyPrefixes(), rm = [], i, k, j;
    for(i=0;i<localStorage.length;i++){
      k = localStorage.key(i); if(!k || hubKeepKey(k)) continue;
      for(j=0;j<pref.length;j++){ if(k.indexOf(pref[j])===0){ rm.push(k); break; } }
    }
    for(i=0;i<rm.length;i++){ try{ localStorage.removeItem(rm[i]); }catch(_e){} }
    return rm.length;
  }catch(e){ return 0; }
}
function hubOffloadOpen(cb){
  try{
    if(!window.indexedDB){ cb(null); return; }
    var req = indexedDB.open(HUB_OFFLOAD_DB, 1);
    req.onupgradeneeded = function(){ var db=req.result; if(!db.objectStoreNames.contains('kv')) db.createObjectStore('kv'); };
    req.onsuccess = function(){ cb(req.result); };
    req.onerror = function(){ cb(null); };
    req.onblocked = function(){ cb(null); };
  }catch(e){ cb(null); }
}
function hubOffloadSave(json){
  hubOffloadOpen(function(db){
    if(!db) return;
    try{
      var tx = db.transaction('kv','readwrite');
      tx.objectStore('kv').put(json,'main');
      tx.oncomplete = function(){ try{ localStorage.setItem(HUB_OFFLOAD_FLAG,'1'); }catch(_e){} try{ db.close(); }catch(_e2){} };
      tx.onerror = function(){ try{ db.close(); }catch(_e){} };
    }catch(e){ try{ db.close(); }catch(_e){} }
  });
}
function hubOffloadLoad(){
  try{ if(!localStorage.getItem(HUB_OFFLOAD_FLAG)) return; }catch(e){ return; }
  hubOffloadOpen(function(db){
    if(!db) return;
    try{
      var tx = db.transaction('kv','readonly'), g = tx.objectStore('kv').get('main');
      g.onsuccess = function(){
        try{ db.close(); }catch(_e){}
        try{
          var s = g.result; if(!s) return;
          var saved = JSON.parse(s);
          if(saved && typeof saved === 'object' && !Array.isArray(saved)){
            DATA = deepMergeDefaults(DATA, saved);   // Only fill in missing fields; do not overwrite the newer in-memory local state
            saveCredsMirror();
            try{ document.dispatchEvent(new CustomEvent('hub:data-merged')); }catch(_e){}
          }
        }catch(_e){}
      };
      g.onerror = function(){ try{ db.close(); }catch(_e){} };
    }catch(e){ try{ db.close(); }catch(_e){} }
  });
}
function hubQuotaNotice(){
  var now = Date.now();
  if(window.__hubQuotaToastAt && now - window.__hubQuotaToastAt < 60000) return;   // Avoid flooding output on high-frequency saves
  window.__hubQuotaToastAt = now;
  var msg = '这台设备本地空间满了，刚才一下没存住；已自动留底，联网登录会自动同步，不影响继续用。';
  try{ if(typeof window.toast === 'function'){ window.toast(msg); return; } }catch(e){}
  try{ console.warn('[hubSave] ' + msg); }catch(e){}
}
function hubSave(){
  try{
    DATA._lastSaved = Date.now();   // Record the local save time so cloud downloads can compare which is newer (Bug17)
    localStorage.setItem(HUB_KEY, JSON.stringify(DATA));
    saveCredsMirror();              // Mirror account credentials to isolated keys so Key/account is never lost when the main blob is cleared
    try{ localStorage.removeItem(HUB_OFFLOAD_FLAG); }catch(_rm){}   // The main blob is persisted; the old IndexedDB fallback copy is void
  }
  catch(e){
    // 11-13 QUOTA-SELFHEAL-1: tiered self-rescue; no more blocking alert, no more asking the user to export a backup/screenshot.
    const quota = !!(e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014));
    let saved = false;
    if(quota){
      // ① Deduplicate redundant dictation logs (keep the 9/23 policy)
      try{ trimDictationDupes(); }catch(_e0){}
      // ② Precisely clear pure-cache/draft keys within the origin (whitelist prefixes; never clear(), never touch credentials/login/main blob), retrying the write at each tier
      shedLocalCacheKeys();
      const steps = [1,2];
      for(let _s=0; _s<steps.length && !saved; _s++){
        try{
          DATA._lastSaved = Date.now();
          localStorage.setItem(HUB_KEY, JSON.stringify(DATA));
          saveCredsMirror();
          saved = true;
        }catch(_e2){ saved = false; if(_s===0){ shedLocalCacheKeys(); } }
      }
      // ③ Still won't fit: asynchronously write a fallback copy to IndexedDB (non-blocking); hand the data to the existing scheduleCloudUpload at the end for upload; no modal
      if(!saved){
        try{ hubOffloadSave(JSON.stringify(DATA)); }catch(_e3){}
      }
    }
    if(!saved) hubQuotaNotice();   // Non-blocking, 60s debounce; private mode / disabled storage also uses the same light notice
  }
  // Automatic cloud sync (debounced): only when enabled and a login code has been generated; failures are silent, no toast
  if(typeof scheduleCloudUpload === 'function') scheduleCloudUpload();
}

function uid(){ return Date.now().toString(36) + Math.random().toString(36).slice(2,7); }

/* ── Definition-noise cleanup (2026-09-06, paired with the _cnCleanV1/V2 migrations and Excel import filtering)──
   Metadata from old word-bank tool exports gets concatenated into cn; remove high-confidence noise by "segment" (separated by semicolon variants):
   empty segments / IPA phonetics / pure digit-symbol segments / date timestamps / frequency ranges (including "phrase/word" prefixes such as phrase group 11~19 times) / pure-English segments.
   IPA segments are not discarded — they are salvaged into the ipa field (display slot on flashcards at /ipa/), leaving only part of speech and Chinese senses in cn.
   Iron rule for safety: never delete a segment containing Chinese as noise (guard against a variant semicolon making the whole definition a single segment and wiping it all at once).
   Only delete what we are sure about; leave uncertain segments untouched. */
var _RE_IPA = /[ˈˌːəɪʊɛɔæʃŋθðɑʌɜˑʒʤ]/;                    // IPA phonetic characteristic symbols (including ʒ ʤ)
var _RE_SEP = /([；;;﹔])/;                                 // Semicolon variants: full-width/half-width/Greek question mark U+037E/small semicolon U+FE54
function isNoiseSeg(seg){
  const s = String(seg || '').trim();
  if(!s) return true;
  if(/^(?:词组|单词)?\d+(?:\s*[~～]\s*\d+)?\s*次(?:\s*(?:及以上|以上|\+))?(?:\s*[①②③④⑤⑥⑦⑧⑨⑩])?$/.test(s)) return true;  // Frequency (120~149 times / phrase group 11~19 times / phrase group 20 times and above / 11 times②)
  // Inflection notes (from Zhizhi's 9/7 screenshot: 'past tense and past participle of "descend"') — grammar annotations are not senses; delete the whole segment.
  // Use \uXXXX escapes for quote characters (curly-quote literals were once corrupted into ASCII by encoding, so the plural of "tide" never matched — confirmed with od on 9/7).
  if(/^[（(]?[\u0022\u201C\u201D\u2018\u2019']?\s*[A-Za-z][A-Za-z\s'’.\-]*[\u0022\u201C\u201D\u2018\u2019']?\s*的(?:过去式|过去分词|现在分词|第三人称单数|名词复数|动词复数|名词单数|复数|单数|比较级|最高级|变形|原形)/.test(s)) return true;
  // Pure-English sentences (no Chinese + ≥3 English words, may contain digits/$ and similar symbols): leftover example sentences from the old bank
  // (from Zhizhi's 9/7 screenshot: "The country gained independence in 1960." / "The net profit after taxes is $500.")
  {
    const _enSent = s.match(/[A-Za-z]{2,}/g);
    if(_enSent && _enSent.length >= 3 && !/[一-鿿]/.test(s)) return true;
  }
  // Mixed-language segments (contain Chinese and ≥3 English words = bilingual example-sentence fragments, e.g. "Therapists help people feel better after feeling sad") are deleted;
  // Segments starting with labels/parts of speech/abbreviations like "phrase. at present", "v. obtain", "U.S. price" have fewer than 3 English tokens and are unaffected.
  {
    const _enToks = s.match(/[A-Za-z]{2,}/g);
    if(/[一-鿿]/.test(s) && _enToks && _enToks.length >= 3) return true;
  }
  // Chinese example sentences (≥4 Chinese characters and ending in a period/exclamation mark/question mark): senses never carry end punctuation, so whole bilingual example sentences exported by old tools are deleted
  // (from Zhizhi's evening 9/6 screenshot: At this stage, he is learning to read. / Rain is the cause of the delay.). The length threshold prevents wrongly deleting short exclamatory senses like "Great!".
  if(/[一-鿿].*[一-鿿].*[一-鿿].*[一-鿿]/.test(s) && /[。！？]$/.test(s)) return true;
  if(/[一-鿿]/.test(s)) return false;                        // Everything else containing Chinese = a definition, never treated as noise (safety first)
  if(_RE_IPA.test(s)) return true;                          // Contains IPA phonetic characteristic symbols
  if(/^[\d\s.,;:～~\-—()（）]+$/.test(s)) return true;      // Pure digits/symbols
  if(/\d{4}-\d{1,2}-\d{1,2}/.test(s)) return true;          // Date timestamps
  if(/^\d{1,2}:\d{2}/.test(s)) return true;                 // Time fragments
  if(/^[A-Za-z][A-Za-z\s'’.,!?;:"()\-]*$/.test(s)) return true;  // Pure-English segments (relaxed punctuation: example sentences with commas/question marks like "At this stage, he is..." are also deleted whole)
  return false;
}
function salvageWordCn(cn, curIpa, isPhrase){
  // Pre-wash: strip parenthesized inflection notes like "begin (past tense and past participle of initiate)" (from Zhizhi's morning 9/7 screenshot) —
  // Delete only parenthesis pairs whose content contains an inflection keyword; normal parenthetical notes (e.g. "(in quantity or proportion) account for") are left untouched.
  cn = String(cn || '').replace(/[（(][^（）()]*的(?:过去式|过去分词|现在分词|第三人称单数|名词复数|动词复数|名词单数|复数|单数|比较级|最高级|变形|原形)[^（）()]*[）)]/g, '');
  // Bare trailing English fragments (Zhizhi's 9/7 screenshot: "fall; drpt" — metadata such as past-tense abbreviations hanging off the end of a definition):
  // A separator followed by pure English-letter tokens to the end → delete (a legitimate definition ends in Chinese; dotted part-of-speech tags like "v. update" are unaffected).
  // tokens may have trailing punctuation ("bronze.", "drpt,"); multiple consecutive tokens allowed (inflection fragments like "drpt dropped").
  // Idempotent; new marker triggers a rescan (older devices already have _cnCleanV9 set, so a new gate is required).
  cn = cn.replace(/[，,；;;﹔]\s*(?:[A-Za-z][A-Za-z\-']{0,15}\s*(?:[.。:：,，、;；!！?？]\s*)?){1,3}$/g, '');
  // Parenthetical grammar annotations (Zhizhi 9/7 morning: "recovery, rehabilitation (noun, verb is recover") — those starting with "(noun/verb/adjective…"
  // Delete bracket pairs as a whole; for unclosed brackets (old data missing the closing bracket), truncate from "(" to the end. Normal annotation brackets (e.g. "(in quantity or proportion)") are unaffected.
  cn = cn.replace(/[（(]\s*(?:名词|动词|形容词)[^（）()]*[）)]/g, '');
  cn = cn.replace(/[（(]\s*(?:名词|动词|形容词)[^（）()]*$/g, '');
  const parts = cn.split(_RE_SEP);
  const kept = [];
  let ipa = String(curIpa || '').trim();
  for(let i = 0; i < parts.length; i += 2){
    if(isNoiseSeg(parts[i])){
      if(!ipa && _RE_IPA.test(parts[i])){                    // Rescue noisy segments that contain a real phonetic transcription (strip leading/trailing slashes/whitespace)
        ipa = parts[i].trim().replace(/^[/\s]+|[/\s]+$/g, '');
      }
      continue;                                              // Drop the noisy segment along with its following delimiter
    }
    kept.push(parts[i] + (parts[i+1] || ''));
  }
  let out = kept.join('').replace(/^[；;;﹔，,]+/, '').replace(/[；;;﹔，,]\s*$/, '').trim();  // Strip stray punctuation at both ends too (old data has openings like "phrase. , currently")
  if(isPhrase) out = out.replace(/^(?:phrase|phr|短语)\s*[.、:：]?\s*/i, '');  // Phrase format = phonetic transcription + meaning; strip the "phrase." label
  out = out.replace(/[;﹔]/g, '；');                         // Normalize variant semicolons to the fullwidth form (to avoid leaving odd symbols in definitions)
  return { cn: out, ipa };
}

function todayKey(d){
  if(d == null) d = new Date();
  if(typeof d === 'number') d = new Date(d);
  const p = n => String(n).padStart(2,'0');
  return d.getFullYear() + '-' + p(d.getMonth()+1) + '-' + p(d.getDate());
}

function fmtHMS(sec){
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec/3600), m = Math.floor((sec%3600)/60), s = sec%60;
  return [h,m,s].map(n => String(n).padStart(2,'0')).join(':');
}

function fmtHM(sec){
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec/3600), m = Math.floor((sec%3600)/60);
  if(h && m) return h + 'h' + m + 'm';
  if(h) return h + 'h';
  if(m) return m + 'm';
  return (sec%60) + 's';
}

/* Defensive handling: fields returned by the AI may be numbers/undefined; convert them all to strings before escaping so the whole page doesn't crash during rendering */
function escapeHtml(s){ return String(s == null ? '' : s)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;'); }

function findSub(subId){
  for(const m of MODULES){ const c = m.children.find(c => c.id === subId); if(c) return {m,c}; }
  return null;
}

function subName(subId){ const f=findSub(subId); return f ? f.c.name : subId; }
function moduleName(modId){ const m=MODULES.find(x=>x.id===modId); return m ? m.name : modId; }

const ACTIVE_KEY = 'ielts_study_hub_active';
function saveActive(a){ try{ localStorage.setItem(ACTIVE_KEY, JSON.stringify(a)); }catch(e){} }
function loadActive(){ try{ const r=localStorage.getItem(ACTIVE_KEY); return r ? JSON.parse(r) : null; }catch(e){ return null; } }
function clearActive(){ try{ localStorage.removeItem(ACTIVE_KEY); }catch(e){} }

hubLoad();
