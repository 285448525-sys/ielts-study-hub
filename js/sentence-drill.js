/* === Sentence-pattern page engine sentence-drill v2 (design/16 P0) ===
   Takes over the speaking page's "Practice" tab (#sentView), replacing scene challenges (SD_DEFAULT_ON=false retired) and the old pdLegacy.
   Structure (copied from the proven scene-drill pattern):
   - Top level is always var (re-running speaking page soft-navigation window.eval won't blow up) + window caches state across soft navigations
   - Submit button is onclick single-channel (sentOnSubmit dispatches by current state; no addEventListener dual binding)
   - Judging: local normalization (5.5 passes: a/the/singular-plural/third-person -s/case/punctuation) → AI sentence_check with 3.2s fallback
   - AI three states: true pass / false wrong / null pending (design/15 rule: pending doesn't count as pass and can be resubmitted; never silently let it through;
     ⚠️ ok convergence must be === true; !==false would put pending into the "passed" branch — design/15 already stepped in this pit)
   - Progress: DATA.patternDrill.sentences.status = { [patternId]: { st:'mastered'|'wrong', ts } }, synced to the cloud
     (common.js mergeData merges by newest ts wins)
   - design/19 material-driven generalization: prompt/judging baseline/AI reference all come from the same source via sentCurView() (the 9/13 "AI received the main-sentence baseline"
     lesson made permanent); content layer = data/sentences.json v3 templates + data/materialsets.json material sets, config layer = DATA.materialSets
     (synced to the cloud). Fallback across the whole path: topic missing a slot → switch topic → slot example value → original sentence. Default built-in example set is generic fiction with zero personal info;
     related material reads only title/storyEn, reading persona is forbidden. */
window.__SENT_V2_ON = true;

var SENT_BANK = null;             // Parsed result of data/sentences.json
var SENT_AUTO_T = null;           // Auto-advance handle 1.1s after a correct verdict (window-cached to survive soft navigation)
if(window.__SENT_CUR == null) window.__SENT_CUR = null;
if(window.__SENT_OPEN == null) window.__SENT_OPEN = {};    // List collapse/expand state (preserved across soft navigation)
if(window.__SENT_WRONG_OPEN == null) window.__SENT_WRONG_OPEN = false;
if(window.__SENT_QUEUE == null) window.__SENT_QUEUE = null;   // design/17 wrong-answer focused practice queue (prevents stale bank references surviving soft navigation)
if(window.__sentBankCache == null) window.__sentBankCache = null;

/* design/17 focus Chinese mapping (used by the weakness bar; unlisted values shown as-is) */
var SENT_FOCUS_CN = {
  'missing-be': '缺be动词', 'past-tense': '时态', 'word-choice': '用词搭配', 'double-verb': '双谓语',
  'adj-after-feel': 'feel后用形容词', 'parallel': '并列结构', 'plural': '单复数',
  'let-sb-do': 'let sb do结构', 'find-it-adj': 'find it+形容词', 'negation': '否定句'
};
function sentFocusCn(f){ return SENT_FOCUS_CN[f] || f || ''; }

/* 9/17 Zhizhi approved: correction splits into two tracks — ① intent track: compare against the "sentence meaning" to judge whether the student misread the prompt (answer doesn't fit the question);
   on tangents, output misread + an improved expression that sticks to the prompt (rewrite their wording onto the prompt; never dump a canned sentence);
   ② grammar track: only looks at the grammar of the student's answer itself (5.5 standard unchanged), unrelated to intent. */
var SENT_CHECK_SYS = '你是雅思口语句型教练。学生按中文句意输出英文。你做两件事，只输出 JSON：\n'
  + '一、判题意：对照「句意」与学生答案，判断是否理解错题目（答非所问）。同义改写不算偏题，只判内容方向明显对不上句意的。字段："misread":true/false，"misreadNote"：一句话说题目在问什么、学生答了什么，≤25字；misread 为 false 时给空串。\n'
  + '二、挑语法错：只看学生答案本身的语法，与题意无关，按以下尺度挑错：词序错误、时态错误、双动词（一个句子里两个谓语）、缺 be 动词、词性用错。单复数、a/an/the 冠词、三单 -s 一律不算错、不标。语法错照常标在学生原句上（即使偏题也照标）。\n'
  + '输出：{"ok":true} 或 {"ok":false,"misread":false,"misreadNote":"","errors":[{"type":"时态","old":"is","note":"描述过去用 was，≤12字"}],"right":"…","fix":"…"}\n'
  + '**misread=true 时 right 同样必填**（贴题版改进句，按规则见上），严禁只给 misreadNote 不给 right。\n'
  + 'ok=false 的条件：有语法错或 misread=true（偏题不算过）。\n'
  + 'right 规则：未偏题=学生答案的最小改正版，保留学生原有用词与句型，只改正 errors 标出的错误，禁止重写成另一句标准句；misread=true=贴题版，用学生答案的用词与句式，把内容改到能回答题目在问的事（同样保留学生用词，不甩标准句），并顺带改掉语法错。\n'
  + 'fix 规则：一句话人话总结最关键问题；misread=true 时先说偏在哪。\n'
  + '错误片段 old 必须逐字摘自学生答案原文。';

function sentEsc(s){
  return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function sent$(id){ return document.getElementById(id); }

/* ── Content library loading (window-level cache: re-entering via soft navigation doesn't fetch twice) ── */
async function sentLoadBank(){
  if(window.__sentBankCache){ SENT_BANK = window.__sentBankCache; return SENT_BANK; }
  try{
    var res = await fetch('data/sentences.json?v=20260914a');
    SENT_BANK = await res.json();
    window.__sentBankCache = SENT_BANK;
    return SENT_BANK;
  }catch(e){
    console.warn('[sentence-drill] 句型库加载失败', (e && e.message) || e);
    return null;
  }
}
function sentBank(){ return window.__sentBankCache || SENT_BANK || { cats: [] }; }

/* ═══════ design/19 material-driven generalization: material sets / topics / template filling ═══════ */
if(!('__sentSetsRaw' in window)) window.__sentSetsRaw = null;
if(window.__SENT_TOPIC == null) window.__SENT_TOPIC = '';
if(!('__SENT_MSET_OPEN' in window)) window.__SENT_MSET_OPEN = false;

var SENT_LEVEL_RANK = { A1: 1, A2: 2, B1: 3, B2: 4, C1: 5 };
var SENT_REVIEW_DAYS = 7;               // Topic not practiced for more than N days → review reminder at the top
var SENT_SLOT_KEYS = ['who', 'what', 'where', 'when', 'why', 'feel'];
var SENT_CAT_OPTS = ['place', 'person', 'event', 'thing', 'habit'];
/* Topic category → question bank category (P2 question categories are Chinese: people/events/places/things; habit has no match → fall back to random) */
var SENT_CAT2BANK = { place: '地点', person: '人物', event: '事件', thing: '事物' };
var SENT_LEVEL_OPTS = ['A1', 'A2', 'B1', 'B2'];

/* Material-set JSON (content layer, delivered by B; window-level cache, re-entering via soft navigation doesn't fetch twice) */
async function sentLoadSets(){
  if(window.__sentSetsRaw) return window.__sentSetsRaw;
  try{
    var r = await fetch('data/materialsets.json?v=20260914a');
    window.__sentSetsRaw = await r.json();
  }catch(e){
    window.__sentSetsRaw = null;         // Load failure = no material sets; the whole path falls back to original sentences, never crashes
  }
  return window.__sentSetsRaw;
}
/* User config: DATA.materialSets = { active, topic, enabled, sets:{...}, updatedAt } */
function sentStore(){
  if(typeof DATA === 'undefined') return null;
  if(!DATA.materialSets || typeof DATA.materialSets !== 'object') DATA.materialSets = { active: '', topic: '', enabled: true, sets: {}, updatedAt: 0 };
  var m = DATA.materialSets;
  if(!m.sets || typeof m.sets !== 'object') m.sets = {};
  if(typeof m.enabled !== 'boolean') m.enabled = true;
  return m;
}
/* Write built-in sets into DATA on first run / when the JSON version changes (built-in topics the user edited are judged by _seedV, so lastPracticedAt isn't overwritten).
   ⚠️ Memory only, never persisted: seeding is idempotently version-gated and reruns on the next boot; during boot, hubSave writes back the entire just-loaded
   localStorage, creating a race that can overwrite concurrent writes (9/14 smoke_sentp1 weakness bar being cleared confirmed this).
   Only when the user actually changes config (select topic / add / toggle) does that path call hubSave. */
function sentSeedBuiltin(){
  var raw = window.__sentSetsRaw, m = sentStore();
  if(!raw || !raw.sets || !m) return;
  var rv = Number(raw.version || 1);
  Object.keys(raw.sets).forEach(function(k){
    var s = raw.sets[k], cur = m.sets[k];
    if(!cur || (cur.source === 'builtin' && Number(cur._seedV || 0) < rv)){
      var cp = JSON.parse(JSON.stringify(s || {}));
      cp._seedV = rv;
      m.sets[k] = cp;
    }
  });
  if(!m.active || !m.sets[m.active]) m.active = raw.active || 'builtin_demo';
  if(!window.__SENT_TOPIC) window.__SENT_TOPIC = m.topic || '';
}
function sentUseMine(){ var m = sentStore(); return !!(m && m.enabled !== false); }
/* Current material set: switch off → forces the built-in example set (generic fiction, zero personal info; safe for thesis-defense screen sharing / switching devices) */
function sentActiveSet(){
  var m = sentStore(); if(!m) return null;
  var key = sentUseMine() ? (m.active || 'builtin_demo') : 'builtin_demo';
  return m.sets[key] || m.sets['builtin_demo'] || null;
}
function sentActiveTopics(){
  var s = sentActiveSet();
  if(!s || s.enabled === false) return [];
  return (s.topics || []).filter(function(t){ return t && t.slots; });
}
/* Pick a topic: prefer the "current topic"; if it lacks a required slot, switch to the first topic containing all slots; if none → null (caller falls back)
   excludeId: used when switching scenes, forces a different topic so "same pattern + new topic" really crosses topics */
function sentPickTopic(need, excludeId){
  var ts = sentActiveTopics(); if(!ts.length) return null;
  var need2 = need || [];
  var cand = ts.filter(function(t){
    if(!need2.length) return true;
    for(var i = 0; i < need2.length; i++){ if(!(t.slots && t.slots[need2[i]])) return false; }
    return true;
  });
  if(!cand.length) return null;
  if(window.__SENT_TOPIC){
    for(var i = 0; i < cand.length; i++){
      if(cand[i].id === window.__SENT_TOPIC && cand[i].id !== excludeId) return cand[i];
    }
  }
  for(var j = 0; j < cand.length; j++){ if(cand[j].id !== excludeId) return cand[j]; }
  return cand[0];
}
/* Last fallback: the "e.g. xxx" in sentences.json slot metadata (generic fiction), guarantees {{占位符}} never appears */
function sentDefaultSlot(k){
  var meta = (sentBank().slots || {})[k] || '';
  var mm = /例[:：]\s*([^）)]+)/.exec(String(meta));
  return mm ? String(mm[1]).trim() : '';
}
/* Fill: returns a string on success; if any slot has no fallback either → null (caller falls back to the original sentence). English sentence starts auto-capitalized */
function sentFill(str, topic){
  if(str == null) return '';
  var miss = false;
  var out = String(str).replace(/\{\{(\w+)\}\}/g, function(_, k){
    var v = (topic && topic.slots) ? topic.slots[k] : '';
    if(!v) v = sentDefaultSlot(k);
    if(!v){ miss = true; return ''; }
    return v;
  });
  if(miss) return null;
  if(/^[a-z]/.test(out)) out = out.charAt(0).toUpperCase() + out.slice(1);
  return out;
}
/* Fallback cleanup: no path should ever put {{占位符}} on the UI — fill with the slot example value, remove it if truly absent */
function sentLoose(str){
  var out = String(str == null ? '' : str);
  if(out.indexOf('{{') < 0) return out;
  return out.replace(/\{\{(\w+)\}\}/g, function(_, k){ return sentDefaultSlot(k) || ''; });
}
/* Get the "meaning object": use the filled version if filling succeeds, otherwise the original sentence (unchanged when the scene has no placeholders) */
function sentViewOf(sent, sceneIdx, excludeId){
  var t = sentPickTopic(sent.slots || [], excludeId);
  var base = (sceneIdx != null) ? (sent.scene[sceneIdx] || {}) : sent;
  if(t && (sent.slots || []).length){
    var cn = sentFill(base.cn, t), right = sentFill(base.right, t);
    if(cn && right) return { cn: cn, right: right, topic: t };
  }
  return { cn: sentLoose(base.cn), right: sentLoose(base.right), topic: t };
}
/* Scene-switch reinforcement: sentence with slots → same template + different topic (truly cross-topic); not enough topics → fall back to the scene[idx] original sentence */
function sentSceneView(sent, c){
  if((sent.slots || []).length){
    var t = sentPickTopic(sent.slots, c.topicId);
    if(t){
      var cn = sentFill(sent.cn, t), right = sentFill(sent.right, t);
      if(cn && right) return { cn: cn, right: right, topic: t, byTopic: true };
    }
  }
  var v = sentViewOf(sent, c.sceneIdx, null);
  v.byTopic = false;
  return v;
}
/* ⭐ The current question's "meaning object": prompt / judging baseline / AI reference all from one source (design/19 §2) */
function sentCurView(){
  var c = sentCur(), sent = sentFind(c.sentId);
  if(!sent) return { cn: '', right: '', topic: null };
  return (c.phase === 'scene') ? sentSceneView(sent, c) : sentViewOf(sent, null, null);
}
/* Record time once practiced (local-frame milliseconds, toISOString forbidden); the review reminder counts days from it */
function sentTouchTopic(tid){
  if(!tid) return;
  var m = sentStore(), set = sentActiveSet();
  if(!m || !set) return;
  (set.topics || []).forEach(function(t){
    if(t.id === tid){ t.lastPracticedAt = Date.now(); m.updatedAt = t.lastPracticedAt; }
  });
  if(typeof hubSave === 'function') hubSave();
}

/* ── Progress ── */
function sentStatus(){
  if(typeof DATA === 'undefined' || !DATA.patternDrill) return {};
  DATA.patternDrill.sentences = DATA.patternDrill.sentences || {};
  DATA.patternDrill.sentences.status = DATA.patternDrill.sentences.status || {};
  return DATA.patternDrill.sentences.status;
}
function sentMark(id, st){
  sentStatus()[id] = { st: st, ts: Date.now() };
  if(typeof hubSave === 'function') hubSave();
}
function sentWrongCount(){
  /* design/17: count by iterating the bank — orphan ids (patterns deleted from the old library) are neither shown nor counted (same rule for list/wrong-answer bank) */
  var st = sentStatus(), n = 0;
  sentAllSentences().forEach(function(s){ if(st[s.id] && st[s.id].st === 'wrong') n++; });
  return n;
}

/* The entire "My grammar mistakes" module was retired on 10/1 (she approved: neither the section nor the collection feature is wanted).
   All collection/fix-practice/grouping/deletion code removed; DATA.patternDrill.sentences.custom is no longer read or written,
   and existing mistakes locally and in the cloud are forcibly cleared during common.js mergeData merges. */

/* Sentence splitting (no lookbehind, works in old Safari): keeps end punctuation */
/* AI's corrected often carries alternatives ("We have got / We've got") → take the first; also strip wrapping quotes */
/* Full official pattern library: wrong-answer counts / retry-all / wrong-answer list all go through it, consistent rules
   (since 10/1 "My grammar mistakes" is retired; only the official library remains) */
function sentAllSentences(){
  var out = [];
  sentBank().cats.forEach(function(cat){ cat.sentences.forEach(function(s){ out.push(s); }); });
  return out;
}

/* ── design/17 3.1 weakness bar: source A = patternDrill.weakness (existing data), source B = wrong-answer bank pattern focus counts;
   topFocus takes the larger count from the two sources; both empty → bar hidden ── */
function sentWeakTop(){
  var wa = {}, best = null, bestN = 0, srcA = 0, srcB = 0;
  var w = (typeof DATA !== 'undefined' && DATA.patternDrill && DATA.patternDrill.weakness) || {};
  Object.keys(w).forEach(function(f){
    var n = (w[f] && Number(w[f].wrongCount)) || 0;
    if(n > 0){ wa[f] = n; if(n > bestN){ best = f; bestN = n; srcA = n; } }
  });
  var st = sentStatus(), bank = sentBank();
  var wb = {};
  bank.cats.forEach(function(cat){
    cat.sentences.forEach(function(s){
      if(st[s.id] && st[s.id].st === 'wrong' && s.focus){ wb[s.focus] = (wb[s.focus] || 0) + 1; }
    });
  });
  Object.keys(wb).forEach(function(f){
    if(wb[f] > bestN){ best = f; bestN = wb[f]; srcA = wa[f] || 0; srcB = wb[f]; }
    else if(wb[f] > 0 && !best){ best = f; bestN = wb[f]; srcA = 0; srcB = wb[f]; }
  });
  return { focus: best, srcA: srcA, srcB: srcB };
}
/* Weakness bar click: expand the first category containing that focus pattern → scroll into place */
function sentWeakClick(){
  var top = sentWeakTop();
  if(!top.focus) return;
  var bank = sentBank();
  bank.cats.forEach(function(cat){
    var hit = cat.sentences.some(function(s){ return s.focus === top.focus; });
    if(hit) window.__SENT_OPEN[cat.id] = true;
  });
  window.__SENT_CUR = null;               // If currently in practice view, return to the list first
  sentRender();
  var row = document.querySelector('[data-sent-weak]');
  if(row && row.scrollIntoView) row.scrollIntoView({ block: 'start' });
  window.__SENT_WEAK_JUMP = true;         // After expanding, scroll the category containing that focus into view
  setTimeout(function(){
    var host = sent$('sentBody');
    if(!host || !window.__SENT_WEAK_JUMP) return;
    window.__SENT_WEAK_JUMP = false;
    var cats = bank.cats.filter(function(c){ return c.sentences.some(function(s){ return s.focus === top.focus; }); });
    for(var i = 0; i < cats.length; i++){
      var el = host.querySelector('[data-sent-cat="' + cats[i].id + '"]');
      if(el && el.scrollIntoView){ el.scrollIntoView({ block: 'start' }); break; }
    }
  }, 60);
}
function sentWeakHtml(){
  var top = sentWeakTop();
  if(!top.focus) return '';
  var parts = ['最近常错【' + sentFocusCn(top.focus) + '】'];
  if(top.srcA > 0) parts.push('（' + top.srcA + ' 次）');
  if(top.srcB > 0) parts.push(' · 句型错题 ' + top.srcB + ' 题');
  return '<div class="sent-weak" data-sent-weak>' + sentEsc(parts.join('')) + ' →</div>';
}

/* ── design/17 3.2 wrong-answer focused practice queue ── */
function sentNextFromQueue(){
  var q = window.__SENT_QUEUE;
  if(!q || !q.length){ window.__SENT_QUEUE = null; return false; }
  var nid = q.shift();
  if(nid && sentFind(nid)){ sentStart(nid); return true; }
  window.__SENT_QUEUE = null; return false;
}
function sentStartWrongAll(){
  var st = sentStatus(), ids = [];
  sentAllSentences().forEach(function(s){ if(st[s.id] && st[s.id].st === 'wrong') ids.push(s.id); });
  if(!ids.length){ toast('错题库是空的'); return; }
  window.__SENT_QUEUE = ids.slice(1);
  sentStart(ids[0]);
  toast('专项练 ' + ids.length + ' 题，过完自动下一题');
}

/* ── Local judging (5.5 passes: a/an/the articles, singular/plural, third-person -s, case, punctuation) ── */
function sentTokens(s){
  return String(s || '').toLowerCase().replace(/[^a-z0-9'\s]/g, ' ').split(/\s+/).filter(Boolean);
}
function sentNoArt(t){ return t.filter(function(w){ return w !== 'a' && w !== 'an' && w !== 'the'; }); }
function sentDeS(w){ return (w.length > 3 && /s$/.test(w)) ? w.slice(0, -1) : w; }
function sentLocalJudge(u, r){
  var a = sentNoArt(sentTokens(u)), b = sentNoArt(sentTokens(r));
  if(!a.length || !b.length || a.length !== b.length) return false;
  for(var i = 0; i < a.length; i++){
    if(a[i] !== b[i] && sentDeS(a[i]) !== sentDeS(b[i])) return false;
  }
  return true;
}

/* ── AI fallback: sentence_check (3.2s timeout; three states true/false/null) ── */
function sentWithTimeout(p, ms){
  return new Promise(function(res, rej){
    var t = setTimeout(function(){ res('__TIMEOUT__'); }, ms);
    p.then(function(v){ clearTimeout(t); res(v); }, function(e){ clearTimeout(t); rej(e); });
  });
}
/* topicName: design/19 material topic name, passed to the AI as context (5.5 standard and minimal-correction rule unchanged) */
async function sentAskAI(sent, answer, topicName){
  try{
    var raw = await sentWithTimeout(
      callRelay('sentence_check',
        [{ role: 'system', content: SENT_CHECK_SYS },
         { role: 'user', content: '句意：' + (sent.cn || '') + '\n标准句：' + (sent.right || '')
           + '\n当前素材主题：' + (topicName || '通用') + '\n学生答案：' + answer }],
        0, { max_tokens: 600 }),
      3200);
    if(raw === '__TIMEOUT__') return { ok: null, err: '判定超时' };
    var j = aiJson(raw);
    if(!j || typeof j.ok !== 'boolean') return { ok: null, err: '判定结果异常' };
    /* 9/17: misread = misread the prompt (answer doesn't fit the question), misreadNote = one sentence explaining where it went off */
    return { ok: j.ok, errors: Array.isArray(j.errors) ? j.errors : [], right: j.right || '', fix: j.fix || '',
      misread: j.misread === true, misreadNote: String(j.misreadNote || '') };
  }catch(e){
    return { ok: null, err: (e && e.message) || 'AI 调用失败' };
  }
}

/* ── Inline red marking in the original text (design/16 §1.3.4): errors[].old located in order in the original answer → red text + superscript number;
   if any fragment fails to locate → degrade to as-is display + errors listed separately, never crash ── */
function sentRenderErrors(answer, errors){
  var items = (errors || []).filter(function(e){ return e && e.old; });
  if(!items.length) return { html: sentEsc(answer), notes: '', degraded: items.length > 0 };
  var parts = [], notes = [], pos = 0, miss = false;
  var low = String(answer).toLowerCase();
  items.forEach(function(e, i){
    var old = String(e.old);
    var at = low.indexOf(old.toLowerCase(), pos);
    if(at < 0){ miss = true; return; }
    parts.push(sentEsc(answer.slice(pos, at)));
    parts.push('<span class="sent-err">' + sentEsc(answer.slice(at, at + old.length)) + '<sup>' + (i + 1) + '</sup></span>');
    pos = at + old.length;
    notes.push('<div class="sent-err-note"><sup>' + (i + 1) + '</sup> ' + sentEsc(((e.type ? e.type + '：' : '') + (e.note || ''))) + '</div>');
  });
  parts.push(sentEsc(answer.slice(pos)));
  var notesHtml = notes.join('');
  if(miss){
    notesHtml = items.map(function(e, i){
      return '<div class="sent-err-note"><sup>' + (i + 1) + '</sup> ' + sentEsc(((e.type ? e.type + '：' : '') + (e.note || ''))) + '</div>';
    }).join('');
    return { html: sentEsc(answer), notes: notesHtml, degraded: true };
  }
  return { html: parts.join(''), notes: notesHtml, degraded: false };
}

/* ── State (via window across soft navigation) ── */
function sentCur(){
  if(!window.__SENT_CUR){
    window.__SENT_CUR = { view: 'list', catId: '', sentId: '', phase: 'main', sceneIdx: 0, topicId: '', curTopicId: '', tries: 0, revealed: false, draft: '', fb: null };
  }
  return window.__SENT_CUR;
}
function sentClearAuto(){ if(SENT_AUTO_T){ clearTimeout(SENT_AUTO_T); SENT_AUTO_T = null; } }

/* ── Render ── */
function sentRender(){
  var host = sent$('sentBody');
  if(!host) return;                       // Not on the speaking page
  sentClearAuto();
  var c = sentCur();
  host.innerHTML = (c.view === 'practice') ? sentPracticeHtml() : sentListHtml();
  if(c.view === 'list') sentBindList(); else sentBindPractice();
}

/* ── design/19 §4 material-set config UI (inline inside #sentBody; adds no body-level overlays / floating elements) ── */
function sentMsetRowHtml(){
  var set = sentActiveSet();
  if(!set) return '';
  var ts = sentActiveTopics(), t = null;
  ts.forEach(function(x){ if(x.id === window.__SENT_TOPIC) t = x; });
  if(!t) t = ts[0];
  var name = (set.name || '素材集') + ' · ' + ((t && t.name) || '未选主题');
  return '<div class="sent-mset" data-sent-mset>当前素材：' + sentEsc(name)
    + '<span class="sent-caret">' + (window.__SENT_MSET_OPEN ? '▾' : '▸') + '</span></div>'
    + (window.__SENT_MSET_OPEN ? sentMsetPanelHtml(set, ts) : '');
}
function sentMsetPanelHtml(set, ts){
  var h = '<div class="sent-mset-panel">';
  h += '<div class="sent-mset-lab">主题（单选）</div>';
  if(!ts.length) h += '<div class="sent-err-note">这个素材集还没有主题，先新增或关联一个。</div>';
  ts.forEach(function(x, i){
    var on = (x.id === window.__SENT_TOPIC) || (!window.__SENT_TOPIC && i === 0);
    h += '<div class="sent-mset-topic' + (on ? ' on' : '') + '" data-sent-topic="' + sentEsc(x.id) + '">'
      + '<b>' + sentEsc(x.name) + '</b>'
      + '<span class="sent-mset-meta">' + sentEsc((x.category || '') + ' · ' + (x.level || '')) + '</span></div>';
  });
  h += '<div class="sent-mset-lab">+ 新增主题</div>'
    + '<input id="sentNewName" class="pd-input" placeholder="主题名（例：我的毕设）" autocomplete="off">'
    + '<div class="sent-mset-row">'
    + '<select id="sentNewCat" class="sp-select">' + SENT_CAT_OPTS.map(function(c){ return '<option value="' + c + '">' + c + '</option>'; }).join('') + '</select>'
    + '<select id="sentNewLevel" class="sp-select">' + SENT_LEVEL_OPTS.map(function(c){ return '<option value="' + c + '"' + (c === 'A2' ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select>'
    + '</div>'
    + '<div class="sent-mset-lab">槽位（可留空）</div><div class="sent-mset-slots">';
  SENT_SLOT_KEYS.forEach(function(k){
    h += '<input class="pd-input sent-slot" data-sent-slot="' + k + '" placeholder="' + k + '" autocomplete="off">';
  });
  h += '</div><button class="btn btn-primary" id="sentNewTopic" type="button">新增主题</button>';
  /* Related material: read only title / storyEn; reading persona is forbidden (privacy red line) */
  var mats = (typeof DATA !== 'undefined' && DATA.materials && DATA.materials.materials) || [];
  h += '<div class="sent-mset-lab">关联素材（只取标题与故事，不读人设）</div>';
  if(!mats.length) h += '<div class="sent-err-note">还没有素材卡，先去「素材」tab 生成。</div>';
  else {
    h += '<select id="sentLinkMat" class="sp-select">';
    mats.forEach(function(m){
      h += '<option value="' + sentEsc(m.id) + '">' + sentEsc(m.title || '未命名素材') + '</option>';
    });
    h += '</select><button class="btn" id="sentLinkGo" type="button">一键生成主题</button>';
  }
  h += '<div class="sent-mset-lab">导入 / 导出</div><div class="sent-mset-row">'
    + '<button class="btn" id="sentSetsExport" type="button">导出 JSON</button>'
    + '<button class="btn" id="sentSetsImport" type="button">导入 JSON</button></div>'
    + '<textarea id="sentSetsJson" class="sp-p3-textarea" placeholder="把 JSON 粘到这里再点「导入 JSON」；点「导出」会填到这里"></textarea>'
    + '<div class="sent-mset-sw" data-sent-mset-sw>用我的素材集：' + (sentUseMine() ? '开' : '关')
    + '<span class="sent-mset-hint">关 = 只用内置示例集（通用虚构，零个人信息）</span></div>';
  return h + '</div>';
}
/* Review reminder: topic not practiced for more than SENT_REVIEW_DAYS days → one line; click it to switch to that topic */
function sentReviewHtml(){
  var set = sentActiveSet(); if(!set) return '';
  var out = '';
  (set.topics || []).forEach(function(t){
    if(!t.lastPracticedAt) return;
    var n = Math.floor((Date.now() - Number(t.lastPracticedAt)) / 86400000);
    if(n > SENT_REVIEW_DAYS) out += '<div class="sent-review" data-sent-review="' + sentEsc(t.id) + '">'
      + sentEsc(t.name) + ' 已经 ' + n + ' 天没练了 →</div>';
  });
  return out;
}
/* Difficulty hint: when the current topic level < B1, c6/c7 categories get a small "advanced" label next to the name (hint only; structure/practiceability unchanged) */
function sentAdvMark(catId){
  if(catId !== 'c6' && catId !== 'c7') return '';
  var t = sentPickTopic([], null);
  if(!t || !t.level) return '';
  if((SENT_LEVEL_RANK[t.level] || 0) >= SENT_LEVEL_RANK.B1) return '';
  return '<span class="sent-adv">进阶</span>';
}

/* List: weakness-bar placeholder (empty in P0) + 5 collapsible categories (order = fixed P2 answer order in sentences.json) + wrong-answer bank entry */
function sentListHtml(){
  var bank = sentBank(), st = sentStatus();
  var wh = sentWeakHtml();
  var html = '<div id="sentWeakBar"' + (wh ? '' : ' hidden') + '>' + wh + '</div>';
  html += sentReviewHtml();                    // design/19: reminder for topics not practiced in a while
  html += sentMsetRowHtml();                   // design/19: current material set · topic (click to open = inline config panel)
  html += '<div class="sent-list">';
  bank.cats.forEach(function(cat){
    var mastered = cat.sentences.filter(function(s){ return st[s.id] && st[s.id].st === 'mastered'; }).length;
    var total = cat.sentences.length;
    var pct = total > 0 ? Math.round(mastered / total * 100) : 0;
    var open = !!window.__SENT_OPEN[cat.id];
    html += '<div class="sent-cat" data-sent-cat="' + cat.id + '">'
      + '<div class="sent-cat-row"><b>' + sentEsc(cat.name) + '</b>'
      + '<span class="sent-cat-pos">' + sentEsc(cat.pos || '') + '</span>'
      + sentAdvMark(cat.id)
      + '<span class="sent-cat-count">已掌握 ' + mastered + '/' + total + '</span>'
      + '<span class="sent-caret">' + (open ? '▾' : '▸') + '</span></div>'
      + '<div class="sent-cat-prog"><div class="sent-cat-prog-fill" style="width:' + pct + '%"></div></div>';
    if(open){
      html += '<div class="sent-cat-body">';
      cat.sentences.forEach(function(s){
        var stat = st[s.id] && st[s.id].st;
        var tag = stat === 'mastered' ? '<span class="sent-st st-mastered">已掌握</span>'
          : (stat === 'wrong' ? '<span class="sent-st st-wrong">错题</span>' : '');
        html += '<div class="sent-item" data-sent-item="' + s.id + '"><span class="sent-item-cn">' + sentEsc(sentViewOf(s, null, null).cn) + '</span>' + tag + '</div>';
      });
      html += '</div>';
    }
    html += '</div>';
  });
  html += '</div>';
  var wn = sentWrongCount();
  // 10/1 UI polish: when the wrong-answer bank has 0 questions, de-emphasize to gray hint text and drop the solid background
  if(wn === 0){
    html += '<div class="sent-wrong-entry sent-wrong-empty" data-sent-wrong>错题库（还空着）· 练错就自动出现</div>';
  } else {
    html += '<div class="sent-wrong-entry" data-sent-wrong>错题库（' + wn + ' 题）<span class="sent-caret">' + (window.__SENT_WRONG_OPEN ? '▾' : '▸') + '</span></div>';
  }
  if(window.__SENT_WRONG_OPEN){
    var wrongIds = [];
    sentAllSentences().forEach(function(s){ if(st[s.id] && st[s.id].st === 'wrong') wrongIds.push(s); });
    html += '<div class="sent-wrong-list">';
    if(!wrongIds.length) html += '<div class="sent-err-note">错题库是空的，练错一句它就会出现在这里。</div>';
    else html += '<div class="sent-wrong-all" data-sent-wrong-all>全部重练（' + wrongIds.length + ' 题）→</div>';
    wrongIds.forEach(function(s){
      html += '<div class="sent-item" data-sent-item="' + s.id + '"><span class="sent-item-cn">' + sentEsc(sentViewOf(s, null, null).cn) + '</span><span class="sent-st st-wrong">错题</span></div>';
    });
    html += '</div>';
  }
  return html;
}

/* Single-sentence practice: prompt area (small text: category · purpose + large pure Chinese, no English hints) + input + submit + feedback area */
function sentPracticeHtml(){
  var bank = sentBank(), c = sentCur();
  var cat = null, sent = null;
  bank.cats.forEach(function(x){ x.sentences.forEach(function(s){ if(s.id === c.sentId){ cat = x; sent = s; } }); });
  if(!cat || !sent){ c.view = 'list'; return sentListHtml(); }
  var fb = c.fb || { cls: '', html: '', notes: '' };
  var btnText = '提交';
  if(c.revealed) btnText = c.phase === 'main' ? '看答案，回列表 ▸' : '看答案，回列表 ▸';
  else if(c.tries > 0) btnText = '再交一次';
  var sceneTag = c.phase === 'scene' ? ' · 换场景巩固 ' + (c.sceneIdx + 1) + '/2' : '';
  var v = sentCurView();                       // design/19: prompt comes from the same meaning object
  c.curTopicId = (v.topic && v.topic.id) || '';// Used by sentTouchTopic / topic-switch exclusion (deterministic derivation, idempotent across re-renders)
  var taskHtml = '<div class="sent-cn">' + sentEsc(v.cn) + '</div>';
  var ph = '用英文说出这句';
  /* BACK-BTN-PAGES-1 (10-31): wiring uses the unified base class .site-back.
     🔴 Appearance only: the data-sent-back hook must be kept — in sentBindPractice(),
        `host.querySelector('[data-sent-back]')` uses it to find the node and bind click (that line is unchanged).
     Arrow &larr; (character) → 16px svg; the copy "Back to pattern list" already reads "back + destination", matching the spec draft. */
  return '<div class="site-back" data-sent-back role="button" tabindex="0">'
    + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="M11 18l-6-6 6-6"/></svg>'
    + '<span class="site-back-txt">返回句型列表</span></div>'
    + '<div class="sent-tag">【' + sentEsc(cat.name) + ' · ' + sentEsc(cat.pos || '') + '】' + sentEsc(sceneTag) + '</div>'
    + taskHtml
    + '<input id="sentAnswer" class="pd-input" placeholder="' + ph + '" autocomplete="off" value="' + sentEsc(c.draft) + '"' + (c.revealed ? ' disabled' : '') + '>'
    + '<div class="pd-bar"><button class="btn btn-primary" id="sentSubmit" type="button">' + btnText + '</button>'
    + '<span class="pd-status" id="sentStatus" aria-live="polite"></span></div>'
    + '<div class="pd-feedback ' + fb.cls + '" id="sentFeedback">' + fb.html + (fb.notes || '') + '</div>';
}

/* ── Bindings (every render creates fresh nodes, no double-binding risk; submit button uses onclick single channel) ── */
function sentBindList(){
  var host = sent$('sentBody');
  host.querySelectorAll('[data-sent-cat]').forEach(function(row){
    row.querySelector('.sent-cat-row').addEventListener('click', function(e){
      e.stopPropagation();
      var id = row.getAttribute('data-sent-cat');
      window.__SENT_OPEN[id] = !window.__SENT_OPEN[id];
      sentRender();
    });
  });
  host.querySelectorAll('[data-sent-item]').forEach(function(item){
    item.addEventListener('click', function(e){
      e.stopPropagation();
      sentStart(item.getAttribute('data-sent-item'));
    });
  });
  var we = host.querySelector('[data-sent-wrong]');
  if(we) we.addEventListener('click', function(){ window.__SENT_WRONG_OPEN = !window.__SENT_WRONG_OPEN; sentRender(); });
  var wk = host.querySelector('[data-sent-weak]');
  if(wk) wk.addEventListener('click', function(e){ e.stopPropagation(); sentWeakClick(); });
  var wa = host.querySelector('[data-sent-wrong-all]');
  if(wa) wa.addEventListener('click', function(e){ e.stopPropagation(); sentStartWrongAll(); });
  sentBindMset(host);
}

/* ── design/19 material-set panel bindings (all inline inside #sentBody, zero overlays) ── */
function sentBindMset(host){
  var ms = host.querySelector('[data-sent-mset]');
  if(ms) ms.addEventListener('click', function(e){
    e.stopPropagation();
    window.__SENT_MSET_OPEN = !window.__SENT_MSET_OPEN;
    sentRender();
  });
  host.querySelectorAll('[data-sent-topic]').forEach(function(el){
    el.addEventListener('click', function(e){ e.stopPropagation(); sentSetTopic(el.getAttribute('data-sent-topic')); });
  });
  host.querySelectorAll('[data-sent-review]').forEach(function(el){
    el.addEventListener('click', function(e){ e.stopPropagation(); sentSetTopic(el.getAttribute('data-sent-review')); });
  });
  var nt = sent$('sentNewTopic');
  if(nt) nt.onclick = function(){
    var name = ((sent$('sentNewName') || {}).value || '').trim();
    if(!name){ toast('先给主题起个名'); return; }
    var slots = {};
    host.querySelectorAll('[data-sent-slot]').forEach(function(inp){
      var v = (inp.value || '').trim();
      if(v) slots[inp.getAttribute('data-sent-slot')] = v;
    });
    var t = sentAddTopic(name, (sent$('sentNewCat') || {}).value || 'event', (sent$('sentNewLevel') || {}).value || 'A2', slots);
    if(t){ toast('已新增主题「' + name + '」'); }
  };
  var lg = sent$('sentLinkGo');
  if(lg) lg.onclick = function(){
    var id = (sent$('sentLinkMat') || {}).value || '';
    var list = (typeof DATA !== 'undefined' && DATA.materials && DATA.materials.materials) || [];
    var m = null;
    list.forEach(function(x){ if(String(x.id) === String(id)) m = x; });
    if(!m){ toast('没找到这张素材卡'); return; }
    /* Privacy red line: take only the title / storyEn fields; never read persona or any personal field */
    var t = sentAddTopic(String(m.title || '未命名素材').slice(0, 40), 'event', 'A2', {});
    if(!t) return;
    t.linkedMaterialId = m.id;
    t.storyEn = String(m.storyEn || '').slice(0, 400);      // Story body only, so she can fill the slots from it
    var mm = sentStore(); if(mm) mm.updatedAt = Date.now();
    if(typeof hubSave === 'function') hubSave();
    sentRender();
    toast('已生成主题，去填槽位就能用它出题');
  };
  var ex = sent$('sentSetsExport');
  if(ex) ex.onclick = function(){
    var ta = sent$('sentSetsJson');
    var m = sentStore();
    if(!ta || !m) return;
    ta.value = JSON.stringify(m, null, 2);
    toast('已导出到下方文本框，复制走即可');
  };
  var im = sent$('sentSetsImport');
  if(im) im.onclick = function(){
    var ta = sent$('sentSetsJson');
    if(!ta) return;
    var obj = null;
    try{ obj = JSON.parse(ta.value || ''); }catch(e){ obj = null; }
    if(!obj || !obj.sets || typeof obj.sets !== 'object'){ toast('JSON 不对，需要含 sets 字段'); return; }
    var m = sentStore(); if(!m) return;
    m.sets = obj.sets;
    m.active = obj.active || Object.keys(obj.sets)[0] || 'builtin_demo';
    m.topic = obj.topic || '';
    m.enabled = obj.enabled !== false;
    m.updatedAt = Date.now();
    window.__SENT_TOPIC = m.topic || '';
    if(typeof hubSave === 'function') hubSave();
    sentRender();
    toast('已导入素材配置');
  };
  var sw = host.querySelector('[data-sent-mset-sw]');
  if(sw) sw.addEventListener('click', function(e){
    e.stopPropagation();
    var m = sentStore(); if(!m) return;
    m.enabled = !sentUseMine();
    m.updatedAt = Date.now();
    if(typeof hubSave === 'function') hubSave();
    sentRender();
    toast(m.enabled ? '已开启：用我的素材集' : '已关闭：只用内置示例集（零个人信息）');
  });
}
/* User-created topics go into "My material sets", never into the built-in sets (otherwise they'd be overwritten on the next JSON upgrade) */
function sentUserSet(){
  var m = sentStore(); if(!m) return null;
  if(!m.sets.my_set) m.sets.my_set = { id: 'my_set', name: '我的素材集', enabled: true, updatedAt: 0, topics: [] };
  return m.sets.my_set;
}
function sentAddTopic(name, cat, level, slots){
  var m = sentStore(), set = sentUserSet();
  if(!m || !set) return null;
  var t = {
    id: 't_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    name: name, category: cat, level: level, tags: [],
    slots: slots || {}, linkedMaterialId: null, lastPracticedAt: 0, source: 'user'
  };
  set.topics.push(t);
  set.updatedAt = Date.now();
  m.active = 'my_set';
  m.topic = t.id;
  m.updatedAt = set.updatedAt;
  window.__SENT_TOPIC = t.id;
  if(typeof hubSave === 'function') hubSave();
  sentRender();
  return t;
}
function sentSetTopic(id){
  var m = sentStore(); if(!m) return;
  window.__SENT_TOPIC = id || '';
  m.topic = window.__SENT_TOPIC;
  m.updatedAt = Date.now();
  if(typeof hubSave === 'function') hubSave();
  sentRender();
}
function sentBindPractice(){
  var host = sent$('sentBody');
  var back = host.querySelector('[data-sent-back]');
  if(back) back.addEventListener('click', function(){ window.__SENT_QUEUE = null; window.__SENT_CUR = null; sentRender(); });
  var inp = sent$('sentAnswer');
  if(inp) inp.addEventListener('input', function(){ sentCur().draft = inp.value; });
  var sub = sent$('sentSubmit');
  if(sub) sub.onclick = sentOnSubmit;    // onclick single channel (lesson copied from pattern-drill 9/9)
  bindEnterSubmit(inp, sub);   // 9/22 Zhizhi: Enter submits (the input is disabled once judged, so Enter naturally stops working)
}

function sentStart(sentId){
  window.__SENT_CUR = { view: 'practice', catId: '', sentId: sentId, phase: 'main', sceneIdx: 0, topicId: '', curTopicId: '', tries: 0, revealed: false, draft: '', fb: null };
  sentRender();
  /* 9/18 fix: don't steal focus while the replay-verification modal (#sentReplayMask, fixed z-index 999) is present.
     Original chain: in the sentPass branch, sentMaybeReplay() opens the modal and focuses #sentReplayAns; right after,
     sentNextFromQueue()→sentStart() steals focus back to #sentAnswer, which is covered by the mask
     → she typed at the modal but not a single character went in. Trigger: "retry all" from the wrong-answer bank and this sentence happens to complete a category's practice for the first time. */
  if(document.getElementById('sentReplayMask')) return;
  var inp = sent$('sentAnswer');
  if(inp && inp.focus) inp.focus();
}

/* ── Submit dispatch (onclick single-channel entry) ──
   10/1 evening fix: she found in testing that "Judging…" got stuck forever — the original function had no BUSY lock and no try/catch,
   so any synchronous exception in the judging chain (render/get view/local judging) made the async function silently reject,
   leaving the button disabled + "Judging…" never recovering. Three layers of protection: ① SENT_BUSY prevents re-entry
   ② overall try/catch fallback recovery ③ 8s watchdog force-unlocks. */
var SENT_BUSY = false;
async function sentOnSubmit(){
  var c = sentCur();
  if(!c || c.view !== 'practice' || SENT_BUSY) return;
  var inp = sent$('sentAnswer');
  var answer = ((inp && inp.value) || '').trim();
  if(!answer){ toast('先说出/输入这句英文'); return; }
  if(c.revealed){ sentReveal(); return; }          // Fallback state: button becomes "See answer, back to list"
  var sub = sent$('sentSubmit'), st = sent$('sentStatus');
  if(sub) sub.disabled = true;
  if(st) st.textContent = '判定中…';
  SENT_BUSY = true;
  var watchdog = setTimeout(function(){
    SENT_BUSY = false;
    var s2 = sent$('sentStatus'), b2 = sent$('sentSubmit');
    if(b2) b2.disabled = false;
    if(s2) s2.textContent = '判定卡住了，再交一次试试';
  }, 8000);
  try{
    var sent = sentFind(c.sentId);
    /* design/19: the judging baseline goes through sentCurView() — same source as the prompt and AI reference.
       The original implementation branched by phase, taking scene[c.sceneIdx].right vs sent.right; once the scene state was a "topic-switch fill",
       it no longer matched the prompt (root cause of the 9/13 same-type bug: baseline taken from another layer). */
    var v = sentCurView();
    var ok = sentLocalJudge(answer, v.right);
    var ai = null;
    if(!ok){
      ai = await sentAskAI({ cn: v.cn, right: v.right }, answer, (v.topic && v.topic.name) || '');
      /* design/15 rule: three states. ⚠️ ok must converge with === true — pending(null) doesn't count as pass (gray text, resubmittable),
         never silently let through; two consecutive attempts (wrong + pending combined in tries) fall to the "see answer" fallback so it never gets stuck. */
      ok = (ai.ok === true);
    }
    c.tries++;
    c.draft = answer;
    if(ok){
      sentPass();
    } else if(ai && ai.ok === false){
      c.lastAi = ai;
      if(c.tries >= 2){ c.revealed = true; }
      sentRenderFail(ai);
    } else {
      /* pending: timeout/exception → gray text, doesn't count as pass, original answer kept for resubmission, zero data written */
      if(c.tries >= 2){ c.revealed = true; }
      sentRenderPending();
    }
  }catch(e){
    try{ console.warn('sentOnSubmit 判定链路异常', e); }catch(_){}
    if(c.tries >= 2){
      c.revealed = true;
      sentRenderPending();
    } else {
      c.fb = { cls: '', html: '判定出了点小问题——再交一次，或看答案', notes: '' };
      sentRender();
      var st3 = sent$('sentStatus');
      if(st3) st3.textContent = '判定出错，可再交一次';
    }
  }finally{
    clearTimeout(watchdog);
    SENT_BUSY = false;
    /* Button state isn't restored here: sentPass (locked after pass) / sentRenderFail / Pending each manage it */
  }
}

function sentFind(id){
  var out = null;
  sentBank().cats.forEach(function(x){ x.sentences.forEach(function(s){ if(s.id === id) out = s; }); });
  return out;
}

/* Correct: main sentence → after 1.1s go to scene switch; scene 1 → after 1.1s go to scene 2; scene 2 → mastered, back to list */
function sentPass(){
  var c = sentCur();
  var fb = sent$('sentFeedback'), st = sent$('sentStatus'), sub = sent$('sentSubmit'), inp = sent$('sentAnswer');
  if(fb){ fb.className = 'pd-feedback ok'; fb.textContent = '过了'; }
  if(st) st.textContent = '';
  if(inp) inp.disabled = true;
  if(sub) sub.disabled = true;
  sentTouchTopic(c.curTopicId);               // design/19: record topic time once practiced (for the review reminder)
  SENT_AUTO_T = setTimeout(function(){
    if(c.phase === 'main'){
      /* topicId = topic used by the previous question → force a different one when switching scenes (same pattern + new topic) */
      c.phase = 'scene'; c.sceneIdx = 0; c.topicId = c.curTopicId || '';
      c.tries = 0; c.revealed = false; c.draft = ''; c.fb = null; c.lastAi = null;
      sentRender();
    } else if(c.sceneIdx === 0){
      c.sceneIdx = 1; c.topicId = c.curTopicId || '';
      c.tries = 0; c.revealed = false; c.draft = ''; c.fb = null; c.lastAi = null;
      sentRender();
    } else {
      sentMark(c.sentId, 'mastered');
      toast('已掌握');
      sentMaybeReplay(c.sentId);            // design/17 3.4: a category fully practiced → replay verification modal (pass/skip writes replay)
      if(sentNextFromQueue()) return;       // design/17 focused-practice queue still has questions → auto-advance to next
      window.__SENT_CUR = null;
      sentRender();
    }
  }, 1100);
}

/* Wrong-answer feedback: ① inline red marks + superscript numbers in the original (errors within the 5.5 standard) ② first attempt shows no full sentence ③ second attempt gives the full sentence + see-answer fallback
   ④ 9/17 off-topic marking: on misread, pin "⚠️ You may have misread the question" at the top (given on the first attempt; she needs to know the direction for a retry immediately),
   the improved-version label in reveal state switches with off-topic to "stick to the question" (the AI's right semantics on off-topic = prompt-fitting version)
   📌 Pattern formula / 💡 Usage shown only in main-sentence state (replacement questions focus on fixes, keep it light) */
function sentRenderFail(ai){
  var c = sentCur();
  var sent = sentFind(c.sentId);
  var ans = c.draft;
  var mark = sentRenderErrors(ans, ai.errors || []);
  /* The reference sentence also goes through sentCurView(): consistent with the prompt she sees and the AI judging baseline (design/19 §2) */
  var ref = sentCurView().right;
  /* design/17 minimal-correction rule: reveal prefers "the minimal correction of her original sentence" (AI right), and only when the rewrite differs
     materially from the reference wording does it add a separate reference line — judging rules untouched, this is display-only */
  var fixed = (ai.right && String(ai.right).trim()) ? String(ai.right).trim() : '';
  var sameAsRef = fixed && sentLocalJudge(fixed, ref);
  var misHtml = (ai.misread && ai.misreadNote)
    ? '<div class="sent-misread">⚠️ 你可能理解错题目了：' + sentEsc(ai.misreadNote) + '</div>' : '';
  var html = '<div class="sent-orig">' + mark.html + '</div>' + mark.notes;
  if(c.revealed){
    if(fixed){ html += '<div class="sent-right">✅ ' + (ai.misread ? '改进版（贴着题目说，用你的词）：' : '改正后（只改错处）：') + sentEsc(fixed) + '</div>'; }
    if(fixed && !sameAsRef){ html += '<div class="sent-note">📄 参考说法：' + sentEsc(ref) + '</div>'; }
    if(!fixed){ html += '<div class="sent-right">✅ 正确句：' + sentEsc(ref) + '</div>'; }
  } else if(ai.misread){
    /* 9/19: off-topic first submissions also get closure — off-topic isn't just a word fix; without direction she can't retry (grammar errors still follow "first attempt has no full sentence").
       If the AI gave a prompt-fitting version → show it directly; if the AI omitted right (truncated/elided) → fall back to the reference wording. */
    if(fixed){ html += '<div class="sent-right">✅ 改进版（贴着题目说，用你的词，照这个方向再交一次）：' + sentEsc(fixed) + '</div>'; }
    else { html += '<div class="sent-right">✅ 参考说法（照这个方向改）：' + sentEsc(ref) + '</div>'; }
  }
  if(c.phase === 'main' && sent && sent.formula){
    html += '<div class="sent-formula">📌 ' + sentEsc(sent0.formula) + '</div>';
  }
  if(sent && sent.note) html += '<div class="sent-note">💡 ' + sentEsc(sent.note) + '</div>';
  if(ai.fix && !c.revealed) html = '<div class="sent-fix">' + sentEsc(ai.fix) + '</div>' + html;
  if(misHtml) html = misHtml + html;
  c.fb = { cls: 'bad', html: html, notes: '' };
  var statusText = c.revealed ? '' : '再试一次：把这句重新说一遍';
  sentRender();
  var st = sent$('sentStatus');          // Fetch fresh nodes after render before writing (writing before render gets wiped by innerHTML rebuild)
  if(st) st.textContent = statusText;
}

/* pending feedback: neutral gray text (not red), doesn't count as pass, resubmittable */
function sentRenderPending(){
  var c = sentCur();
  c.fb = { cls: '', html: 'AI 没来得及判，这句不算过——再交一次或看答案', notes: '' };
  var statusText = c.revealed ? '' : '网络慢了，等一下再交';
  sentRender();
  var st = sent$('sentStatus');          // Write after render (same as sentRenderFail)
  if(st) st.textContent = statusText;
}

/* Fallback exit: main sentence / replacement question ultimately not passed → mark wrong, add to wrong-answer bank, back to list (doesn't pollute mastered) */
function sentReveal(){
  var c = sentCur();
  if(c.phase === 'main' || c.phase === 'scene'){
    sentMark(c.sentId, 'wrong');
    toast('已放进错题库，下次重点练');
    if(sentNextFromQueue()) return;         // design/17: failed items in the focused-practice queue stay in the wrong-answer bank; auto-advance to the next question
  }
  window.__SENT_CUR = null;
  sentRender();
}

/* ── design/17 3.4 replay verification: all items in a category mastered and the category hasn't been replayed → pop a panel to practice one real P2 question ── */
function sentReplayDone(catId){
  try{
    var pd = (typeof DATA !== 'undefined' && DATA.patternDrill) ? DATA.patternDrill : null;
    if(pd && catId){                       // empty catId = just closing (tab switch/page switch), don't write the replay marker
      pd.sentences = pd.sentences || {};
      pd.sentences.replay = pd.sentences.replay || {};
      pd.sentences.replay[catId] = Date.now();
      if(typeof hubSave === 'function') hubSave();
    }
  }catch(_){}
  if(window.__sentReplayKey){ document.removeEventListener('keydown', window.__sentReplayKey); window.__sentReplayKey = null; }
  var m = document.getElementById('sentReplayMask');
  if(m) m.remove();
}
function sentReplayClose(){ sentReplayDone(null); }   /* Close without writing the replay marker: for tab/page switches; it will pop again the next time the category is fully practiced */
async function sentReplaySubmit(cat, topic){
  var inp = document.getElementById('sentReplayAns');
  var go = document.getElementById('sentReplayGo');
  var st = document.getElementById('sentReplayStatus');
  var fb = document.getElementById('sentReplayFb');
  var answer = ((inp && inp.value) || '').trim();
  if(!answer){ toast('先写出这句英文'); return; }
  if(go) go.disabled = true;
  if(st) st.textContent = '判定中…';
  /* 10/1 evening: try/finally added in the same batch as sentOnSubmit — an error in the modal judging chain no longer permanently locks the button */
  try{
    var pseudo = {
      cn: '为这道题写一句' + cat.name + '：' + (topic.titleZh || topic.titleEn || topic.title || ''),
      right: (cat.sentences[0] || {}).right || ''
    };
    var ai = await sentAskAI(pseudo, answer);
    var ok = (ai.ok === true);                    // design/15 rule: pending doesn't count as pass
    if(ok){
      sentReplayDone(cat.id);
      toast(cat.name + '通关 ✅');
      return;
    }
    if(fb) fb.className = 'pd-feedback' + (ai && ai.ok === false ? ' bad' : '');
    if(ai && ai.ok === false){
      var mark = sentRenderErrors(answer, ai.errors || []);
      if(fb) fb.innerHTML = ((ai.misread && ai.misreadNote) ? '<div class="sent-misread">⚠️ 你可能理解错题目了：' + sentEsc(ai.misreadNote) + '</div>' : '')
        + '<div class="sent-orig">' + mark.html + '</div>' + mark.notes
        + (ai.fix ? '<div class="sent-fix">' + sentEsc(ai.fix) + '</div>' : '');
      if(st) st.textContent = '再试一次或跳过';
    } else {
      if(fb) fb.textContent = 'AI 没来得及判，这句不算过——再交一次或跳过';
      if(st) st.textContent = '网络慢了，等一下再交';
    }
  }catch(e){
    try{ console.warn('sentReplaySubmit 异常', e); }catch(_){}
    if(fb) fb.textContent = '判定出了点小问题，再交一次或跳过';
    if(st) st.textContent = '';
  }finally{
    if(go) go.disabled = false;
  }
}
function sentReplayOpen(cat, topic, topicName){
  var old = document.getElementById('sentReplayMask');
  if(old) old.remove();
  var mask = document.createElement('div');
  mask.id = 'sentReplayMask';
  mask.className = 'sent-replay-mask';
  var tName = topic.titleZh || topic.titleEn || topic.title || '';
  var msetTip = topicName ? '<div class="sent-replay-tip">素材主题：' + sentEsc(topicName) + '</div>' : '';
  mask.innerHTML = '<div class="sent-replay-panel">'
    + '<div class="sent-replay-title">' + sentEsc(cat.name) + '通关 ✅</div>'
    + '<div class="sent-replay-tip">拿真实题练一手：' + sentEsc(tName) + '——用这一类句型，为这道题写一句' + sentEsc(cat.name) + '位置的话。</div>'
    + msetTip
    + '<input id="sentReplayAns" class="pd-input" placeholder="用英文写出这句" autocomplete="off">'
    + '<div class="pd-bar"><button class="btn btn-primary" id="sentReplayGo" type="button">提交</button>'
    + '<span class="pd-status" id="sentReplayStatus" aria-live="polite"></span></div>'
    + '<div class="pd-feedback" id="sentReplayFb"></div>'
    + '<div class="sent-replay-skip" data-sent-replay-skip>跳过</div>'
    + '</div>';
  document.body.appendChild(mask);
  var go = mask.querySelector('#sentReplayGo');
  if(go) go.onclick = function(){ sentReplaySubmit(cat, topic); };   // onclick single channel
  bindEnterSubmit(mask.querySelector('#sentReplayAns'), go);   // 9/22 Zhizhi: Enter submits
  var skip = mask.querySelector('[data-sent-replay-skip]');
  if(skip) skip.addEventListener('click', function(){ sentReplayDone(cat.id); toast('已跳过，下次练满不再弹'); });
  /* 9/13 fix: give the mask a self-rescue exit. Originally only the "Submit / Skip" buttons could close it,
     so if she left without handling it (page switch/soft navigation), the fixed inset:0 z-index:999 mask kept covering the whole page,
     and every subsequent click failed (tested: elementFromPoint on question-bank cards hit the mask = BLOCKED). */
  mask.addEventListener('click', function(e){ if(e.target === mask){ sentReplayDone(cat.id); toast('已跳过，下次练满不再弹'); } });
  if(window.__sentReplayKey) document.removeEventListener('keydown', window.__sentReplayKey);
  window.__sentReplayKey = function(e){
    if(e && (e.key === 'Escape' || e.key === 'Esc')){ sentReplayDone(cat.id); toast('已跳过，下次练满不再弹'); }
  };
  document.addEventListener('keydown', window.__sentReplayKey);
  var inp = mask.querySelector('#sentReplayAns');
  if(inp && inp.focus) inp.focus();
}
function sentMaybeReplay(sentId){
  try{
    var catId = null, cat = null;
    sentBank().cats.forEach(function(x){
      x.sentences.forEach(function(s){ if(s.id === sentId){ catId = x.id; cat = x; } });
    });
    if(!cat || !catId) return false;
    var st = sentStatus();
    var allDone = cat.sentences.every(function(s){ return st[s.id] && st[s.id].st === 'mastered'; });
    if(!allDone) return false;
    var rep = (DATA.patternDrill.sentences && DATA.patternDrill.sentences.replay) || {};
    if(rep[catId]) return false;
    var pool = (DATA.speaking || []).filter(function(s){
      return s && s.type === 'P2' && !s.framework && !/^sp_p[12]_\d+$/.test(s.id || '');
    });
    if(!pool.length){                           // No P2 questions available to draw → don't show the popup, just write the replay marker
      DATA.patternDrill.sentences = DATA.patternDrill.sentences || {};
      DATA.patternDrill.sentences.replay = rep;
      rep[catId] = Date.now();
      if(typeof hubSave === 'function') hubSave();
      return false;
    }
    /* design/19 §5: prefer drawing a real P2 question of the same kind based on the "enabled topic"'s category (topic → question bank category mapping);
       if there is no match (or the topic is a category the bank doesn't have, such as habit) → fall back to the original whole-bank random draw, behavior unchanged. */
    var t = sentPickTopic([], null);
    var bankCat = SENT_CAT2BANK[(t && t.category) || ''] || '';
    var pref = bankCat ? pool.filter(function(s){ return s.category === bankCat; }) : [];
    var from = pref.length ? pref : pool;
    var topic = from[Math.floor(Math.random() * from.length)];
    sentReplayOpen(cat, topic, (t && t.name) || '');
    return true;
  }catch(e){ return false; }
}

/* ── Startup ── */
async function sentBoot(){
  if(!window.__SENT_V2_ON) return;
  if(!sent$('sentBody')) return;         // Not on the speaking page
  var bank = await sentLoadBank();
  if(!bank || !bank.cats || !bank.cats.length) return;
  await sentLoadSets();                    // design/19: material set (failure = none, all paths fall back to the original sentence)
  sentSeedBuiltin();
  var c = sentCur();
  if(c.view === 'practice' && !sentFind(c.sentId)){ window.__SENT_CUR = null; }   // Guard against dirty state
  sentRender();
}
ready(function(){ sentBoot(); });
