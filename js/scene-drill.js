/* Scene drill v2 (design/07): one level = a mini dialogue
   — view/listen to the dialogue → speak it sentence by sentence (Chinese L0 → prompt words L1 → structure rules L2) → immediate feedback
   → (stage 3) consecutive substitution practice on the same pattern → (stage 6) reproduce the whole passage with no prompts → level summary.

   [Launch switch] window.__SCENE_V2_ON defaults to false → this file does not take over #pdView,
   the old pattern-drill.js engine works as before (pdLegacy fallback). External code may pre-inject true
   (tests addInitScript / future stage 6 can just flip SD_DEFAULT_ON below to true).

   All top-level declarations use var: this file is rerun by soft navigation in speaking.html (window.eval); top-level let/const declarations would crash on rerun.
   All caches hang off window and are read-only at top level, never reset (lesson from __pdPatternsCache in pattern-drill.js).
   The submit button uses the single onclick channel only (lesson from pd 9/9 dual-handler race). */

/* Launch switch: if externally injected (truthy or falsy both count), respect the external value; otherwise use the default false.
   Stage 6 flips SD_DEFAULT_ON to true to launch everything; flip back to false for a full rollback. */
var SD_DEFAULT_ON = false;   // design/16 P0: scene drill retired (sentence-drill.js takes over the "practice" tab). Flip back to true for a full rollback, zero loss of code/data
var SD_V2_ON = (typeof window !== 'undefined' && typeof window.__SCENE_V2_ON !== 'undefined') ? !!window.__SCENE_V2_ON : SD_DEFAULT_ON;
window.__SCENE_V2_ON = SD_V2_ON;

/* Data handle: at top level only "restore if cache exists", never reset to null */
var SD_SCENES = (typeof window !== 'undefined' && window.__pdScenesCache) || null;

var SD_VARIANTS_ON = false;   // design/14: substitution drill disabled (Zhi 9/12: leaked answers + spinning in place). Set true to restore it entirely
var SD_CUR = null;          // { scene, steps, idx, log, date, stuck, recordedStuck }
var SD_BUSY = false;        // Judging in progress, prevent double-clicks
var SD_AUTO_NEXT = null;    // Timer for auto-advance on correct answers
var SD_HINT_SHOWN = 0;      // Current sentence's hint level: 0=Chinese only (L0) 1=prompt words (L1) 2=structure rules (L2, = stuck)
var SD_WRONG_N = 0;         // Number of errors on the current sentence: 1=only give fix and allow resubmission, 2=give the full sentence + view answer to move to the next sentence (design/09 change 4)
/* Stage 3 substitution drill (design/10 §3.2): top-level var declarations with initialization → soft-nav reruns automatically clear residue */
var SD_VARIANT = null;      // { list:[{fill,pattern}], i:0, src: lineObj } in-progress substitution sub-queue
var SD_VARIANT_FILL = '';   // Current substitution target sentence (for judging)
var SD_VARIANT_PATTERN = '';// Current substitution pattern (for hints)
var SD_REPLAY = false;      // Stage 6 full-passage reproduction mode (design/11): true=reproduction state, rerun via SD_CUR automatically clears residue

/* ── Local judging (design/07 §6): local first, AI fallback ──
   Normalize → token sequence comparison. Let through (same pass convention as PD_JUDGE_SYS 5.5):
   case / punctuation / missing a-an-the / singular-plural / third-person -s / apostrophe differences in spelling.
   Don't let through: word order, tense (is/was not treated as equivalent), double verbs, missing be, part of speech — if tokens don't match, hand it to AI. */
var SD_NO_STEM = {
  this: true, was: true, is: true, has: true, does: true, its: true, yes: true,
  less: true, miss: true, always: true, bus: true, us: true, as: true, gas: true,
  plus: true, status: true, focus: true, campus: true, virus: true, news: true,
  means: true, alias: true, canvas: true, chaos: true
};
function sdNormalize(s){
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/[^a-z' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function sdStem(t){
  if(t.length <= 3 || SD_NO_STEM[t]) return t;
  if(/ies$/.test(t) && t.length > 4) return t.slice(0, -3) + 'y';   // stories→story
  if(/(?:sh|ch|x|z|ss)es$/.test(t)) return t.slice(0, -2);          // boxes→box, watches→watch
  if(/oes$/.test(t)) return t.slice(0, -2);                          // goes→go
  if(/[^s]s$/.test(t)) return t.slice(0, -1);                        // restaurants→restaurant, makes→make
  return t;
}
function sdTokens(s){
  return sdNormalize(s).split(' ').filter(Boolean).map(function(t){ return t.replace(/'/g, ''); })
    .filter(function(t){ return t && t !== 'a' && t !== 'an' && t !== 'the'; })
    .map(sdStem);
}
function sdLocalJudge(user, right){
  var u = sdTokens(user), r = sdTokens(right);
  if(!u.length || !r.length || u.length !== r.length) return false;
  for(var i = 0; i < u.length; i++){ if(u[i] !== r[i]) return false; }
  return true;
}

/* AI fallback: callRelay pattern_judge (same convention as pdAskAI), 3.2s timeout/error → let through, don't block the flow */
function sdWithTimeout(p, ms){
  return new Promise(function(res, rej){
    var t = setTimeout(function(){ res('__TIMEOUT__'); }, ms);
    p.then(function(v){ clearTimeout(t); res(v); }, function(e){ clearTimeout(t); rej(e); });
  });
}
async function sdAskAI(line, answer){
  try{
    var raw = await sdWithTimeout(
      callRelay('pattern_judge',
        [{ role: 'system', content: (typeof PD_JUDGE_SYS !== 'undefined' && PD_JUDGE_SYS) || '' },
         { role: 'user', content: '中文：' + (line.cn || '') + '\n参考正确句：' + (line.right || '') + '\n用户答案：' + answer + '\n只判定用户答案是否正确（意思和基本结构对即可，细节如拼写/单复数放过）。' }],
        0, { max_tokens: 150 }),
      3200);
    if(raw === '__TIMEOUT__') return { ok: null, err: '判定超时' };
    var j = aiJson(raw);
    if(!j || typeof j.ok !== 'boolean') return { ok: null, err: '判定结果异常' };
    return { ok: !!j.ok, fix: j.fix || '' };
  }catch(e){
    return { ok: null, err: (e && e.message) || 'AI 调用失败' };
  }
}

/* Dedicated judge for substitution / free sentence building (finalized from Zhi's 9/10 feedback):
   difference from the main PD_JUDGE_SYS — the main line is "sentence repair" (there is one unique correct reference sentence),
   the substitution state is "free sentence building": wording content is completely free, only judge the pattern skeleton + this level's grammar target. */
var SD_VARIANT_JUDGE_SYS = `你是雅思口语 5.5 分目标的句型裁判。用户在做「自由组句」练习：给她一个句型（含 X/Y/Z 占位符）和本关语法目标，她要按句型自己组一句，用词内容完全自由。
【只判结构与语法】：句型骨架对不对、并列是否同词性、该用形容词/名词/动词的地方对不对，以及词序、时态、双动词、缺 be 动词、缺主语/助动词等严重影响理解的错误。
【内容自由】：她用的词和参考例句不一样、换了一批形容词或名词、表达的具体意思不同，一律判 ok。绝不能因为"用词跟参考句不同"判错。
【一律放过】：单复数、a/an/the 漏用、三单 -s、大小写、标点、拼写（除非改变词义）、英式美式差异。
输出严格 JSON，不要任何前后文字、不要解释、不要寒暄：
- 正确：{"ok":true}
- 错误：{"ok":false,"fix":"在她原句基础上做最小改正后的完整英文句子——保留她自己的用词和意思，只改错的地方","reason":"中文一句话点出错在哪"}
绝不另造一个全新的示范句，绝不输出 6 分以上水平的改写。`;

/* Substitution-state AI judging: same convention as sdAskAI (3.2s timeout/error → ok:null let through, don't block the flow) */
async function sdAskAIVariant(answer){
  try{
    var goal = (SD_CUR && SD_CUR.scene && SD_CUR.scene.goal) || '';
    var raw = await sdWithTimeout(
      callRelay('pattern_judge',
        [{ role: 'system', content: SD_VARIANT_JUDGE_SYS },
         { role: 'user', content: '句型：' + (SD_VARIANT_PATTERN || '') + '\n本关目标：' + goal + '\n参考例句（仅示范，用词不必相同）：' + (SD_VARIANT_FILL || '') + '\n用户答案：' + answer + '\n只判定用户答案是否符合句型与本关目标（内容/用词不同不算错）。' }],
        0, { max_tokens: 150 }),
      3200);
    if(raw === '__TIMEOUT__') return { ok: null, err: '判定超时' };
    var j = aiJson(raw);
    if(!j || typeof j.ok !== 'boolean') return { ok: null, err: '判定结果异常' };
    return { ok: !!j.ok, fix: j.fix || '', reason: j.reason || '' };
  }catch(e){
    return { ok: null, err: (e && e.message) || 'AI 调用失败' };
  }
}

/* ── Data ── */
async function sdLoadScenes(){
  if(window.__pdScenesCache){ SD_SCENES = window.__pdScenesCache; return SD_SCENES; }
  try{
    var res = await fetch('data/scenes.json?v=20260909a');
    SD_SCENES = await res.json();
    window.__pdScenesCache = SD_SCENES;
    return SD_SCENES;
  }catch(e){
    console.warn('[scene-drill] 场景库加载失败', (e && e.message) || e);
    return null;
  }
}
/* weakness handle (§5.2): persistence is handled by pattern-drill.js's _sceneV1 migration gate, no hubSave here */
function sdWeakness(){
  if(window.__pdWeaknessCache) return window.__pdWeaknessCache;
  if(typeof DATA === 'undefined' || !DATA.patternDrill) return {};
  if(!DATA.patternDrill.weakness) DATA.patternDrill.weakness = {};
  window.__pdWeaknessCache = DATA.patternDrill.weakness;
  return window.__pdWeaknessCache;
}
/* Daily level: rotates by date, the same level stays stable on the same day */
function sdPickScene(scenes){
  var day = Math.floor(Date.now() / 86400000);
  return scenes[day % scenes.length];
}
/* Practice steps = non-leading sentences (lead:true is the examiner's question, context only, not practiced, §5.5); ask = the preceding leading sentence */
function sdStepsOf(scene){
  var steps = [], lines = scene.lines || [];
  for(var i = 0; i < lines.length; i++){
    if(lines[i].lead || !lines[i].right) continue;
    steps.push({ line: lines[i], ask: (i > 0 && lines[i-1].lead) ? lines[i-1] : null });
  }
  return steps;
}
function sdToday(){
  /* 🔴 10-22 The old pattern-drill.js engine was removed entirely → pdIsoDate no longer exists.
     The inline fallback here must build from the **local date** itself, never use toISOString() (UTC):
     between 0:00 and 8:00 Beijing time the two differ by a whole day, causing the W window to miss today's own daily (see the sdDateOffset comment below).
     Keeping the pdIsoDate check is only for the scenario "the old engine is rolled back"; normally the inline branch is used. */
  if(typeof pdIsoDate === 'function') return pdIsoDate();
  var d = new Date(), p = function(n){ return (n < 10 ? '0' : '') + n; };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
/* Date offset (design/11 stage 5 week comparison): iso 'YYYY-MM-DD' minus delta days.
   Must be in the same frame as pdIsoDate() (local date), so build back with local getFullYear/Month/Date,
   can't use toISOString() (UTC) → China UTC+8 shifts back a whole day, causing the W window to miss today's own daily. */
function sdDateOffset(iso, delta){
  var d = new Date(iso + 'T00:00:00');   // Parse local time, same frame as pdIsoDate
  d.setDate(d.getDate() + delta);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
/* focus → Chinese label (design/11 §3.3, finalized by B, full mapping) */
var SD_FOCUS_CN = {
  'missing-be': '缺 be 动词',
  'past-tense': '时态滑回（过去式）',
  'word-choice': '用词错误',
  'let-sb-do': 'let 后加 to',
  'adj-after-feel': 'feel/makes 后跟形容词',
  'parallel': '并列不同词性',
  'plural': '泛指用复数',
  'double-verb': '双动词',
  'find-it-adj': 'find it + 形容词',
  'negation': '否定借 don\'t'
};
function sdEsc(s){
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function sd$(id){ return document.getElementById(id); }

/* ── UI ── */
function sdTakeOver(){
  var sc = sd$('sceneCard'); if(sc) sc.style.display = '';
  var ov = sd$('overview'); if(ov) ov.style.display = 'none';
  var tc = sd$('trainCard'); if(tc) tc.style.display = 'none';
  var fc = sd$('finishCard'); if(fc) fc.style.display = 'none';
}
function sdBind(){
  var sub = sd$('sdSubmit'); if(sub) sub.onclick = sdOnSubmit;          // onclick single channel
  var hb = sd$('sdHintBtn');
  if(hb) hb.onclick = function(){ if(SD_VARIANT) sdVariantHint(); else sdOnHint(); };   // Stage 3: substitution-state hint routing
  var nx = sd$('sdNext'); if(nx) nx.onclick = sdAdvance;
  var sp = sd$('sdSpeakBtn'); if(sp) sp.onclick = sdSpeak;   // TTS listen once (design/07 §12, aligned with Zhi)
  var ans = sd$('sdAnswer');
  if(ans && sub) bindEnterSubmit(ans, sub);   // 9/22 Zhi: Enter submits immediately (originally Ctrl+Enter; follows #sdSubmit's current state)
}
/* TTS listen once: read aloud the current target sentence (in substitution state, read the target fill). In completed state there's no target sentence → silent return */
function sdSpeak(){
  var c = SD_CUR; if(!c) return;
  var text = SD_VARIANT ? SD_VARIANT_FILL : (c.steps[c.idx] ? c.steps[c.idx].line.right : '');
  if(!text || !window.speechSynthesis) return;
  try{
    window.speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US'; u.rate = 0.95;
    window.speechSynthesis.speak(u);
  }catch(e){}
}
function sdRenderHints(){
  var c = SD_CUR; if(!c) return;
  var box = sd$('sdHints'); if(!box) return;
  var line = c.steps[c.idx].line, h = '';
  if(SD_HINT_SHOWN >= 1 && line.hints && line.hints[0]) h += '<div class="sd-hint">提示：' + sdEsc(line.hints[0].text) + '</div>';
  if(SD_HINT_SHOWN >= 2 && line.hints && line.hints[1]) h += '<div class="sd-hint">规则：' + sdEsc(line.hints[1].text) + '</div>';
  box.innerHTML = h;
}
function sdRender(){
  var c = SD_CUR; if(!c) return;
  var tag = sd$('sdSceneTag'), step = sd$('sdSceneStep'), flow = sd$('sdFlow');
  var cn = sd$('sdCn'), ans = sd$('sdAnswer'), fb = sd$('sdFeedback'), st = sd$('sdStatus');
  var sub = sd$('sdSubmit'), hb = sd$('sdHintBtn'), nx = sd$('sdNext'), fill = sd$('sdProgressFill');
  if(!tag) return;
  tag.textContent = c.scene.topic + ' · ' + c.scene.part;
  step.textContent = '第 ' + (c.idx + 1) + ' / ' + c.steps.length + ' 句';
  if(fill) fill.style.width = Math.round(c.idx / c.steps.length * 100) + '%';

  var html = '';
  if(c.scene.goal) html += '<div class="pd-note" style="margin-top:0">本关目标：' + sdEsc(c.scene.goal) + '</div>';
  for(var i = 0; i < c.idx; i++){                                  // Already-passed sentence replay (correct/wrong + correct sentence)
    var s = c.steps[i];
    html += '<div class="sd-hint">' + (c.log[i] && c.log[i].ok ? '过了：' : '补的：') + sdEsc(s.line.right) + '</div>';
  }
  var cur = c.steps[c.idx];
  if(cur.ask) html += '<div class="sd-hint">考官：' + sdEsc(cur.ask.right) + '</div>';   // Leading sentences serve as context only
  flow.innerHTML = html;

  cn.textContent = cur.line.cn || '';
  ans.value = ''; ans.disabled = false;
  fb.className = 'pd-feedback'; fb.innerHTML = '';
  st.textContent = '';
  sub.disabled = false; sub.textContent = '提交'; sub.onclick = sdOnSubmit;   // Single-channel restore (the previous sentence may have stopped in "view answer" state)
  hb.style.display = ''; nx.style.display = 'none';
  sdRenderHints();
}

/* ── Stage 3 · substitution drill (design/10 §3) ──
   Each scene's variants[]: { after: lineId, pattern, fills[] }, pattern uses X/Y/Z placeholders to mark the words to substitute.
   After that line is answered correctly, automatically enter the substitution sub-queue, say each fills target sentence by pattern, and only after all are done move to the next line. */
/* Get a line's substitution variants (pattern placeholders X/Y/Z mark the words to substitute) */
function sdVariantsOf(lineId){
  if(!SD_VARIANTS_ON) return null;   // design/14: substitution drill disabled, always returns null (SD_VARIANT branches become dead code, kept for rollback)
  var c = SD_CUR; if(!c || !c.scene.variants) return null;
  var out = [];
  (c.scene.variants || []).forEach(function(v){
    if(v.after === lineId && Array.isArray(v.fills)){
      v.fills.forEach(function(f){ out.push({ fill: f, pattern: v.pattern || '' }); });
    }
  });
  return out.length ? out : null;
}
/* Extract the words to substitute from pattern for L1 hints: single placeholder shows that word; multiple placeholders show the whole sentence directly (safe) */
function sdVariantSlot(pattern, fill){
  if(!/[XYZ]/.test(pattern)) return fill;          // No placeholder → give the whole sentence directly
  var pt = pattern.replace(/（[^）]*）/g,' ').replace(/\([^)]*\)/g,' ').split(/\s+/);
  var ft = fill.split(/\s+/);
  var slots = [];
  for(var i=0;i<pt.length;i++){ if(/^[XYZ]$/.test(pt[i]) && ft[i]) slots.push(ft[i]); }
  return slots.length ? slots.join(', ') : fill;
}
/* Render one substitution exercise */
function sdRenderVariant(){
  var c = SD_CUR, v = SD_VARIANT; if(!c || !v) return;
  var fill = v.list[v.i].fill, pat = v.list[v.i].pattern || '';
  var tag = sd$('sdSceneTag'), step = sd$('sdSceneStep'), cn = sd$('sdCn'), ans = sd$('sdAnswer');
  var fb = sd$('sdFeedback'), st = sd$('sdStatus'), sub = sd$('sdSubmit'), hb = sd$('sdHintBtn'), nx = sd$('sdNext');
  var fillp = sd$('sdProgressFill'), flow = sd$('sdFlow'), hints = sd$('sdHints');
  if(!tag) return;
  tag.textContent = c.scene.topic + ' · ' + c.scene.part + ' · 换词连练';
  step.textContent = '换词 ' + (v.i+1) + ' / ' + v.list.length;
  if(fillp) fillp.style.width = Math.round((c.idx + (v.i+1)/(v.list.length+1)) / (c.steps.length+1) * 100) + '%';
  var html = '';
  if(c.scene.goal) html += '<div class="pd-note" style="margin-top:0">本关目标：' + sdEsc(c.scene.goal) + '</div>';
  if(v.src.cn) html += '<div class="sd-hint">原句：' + sdEsc(v.src.cn) + '</div>';
  if(pat) html += '<div class="sd-hint">换词句型：' + sdEsc(pat) + '</div>';
  if(flow) flow.innerHTML = html;
  cn.textContent = '用上面的句型，换一个说法说出口';
  ans.value=''; ans.disabled=false;
  fb.className='pd-feedback'; fb.innerHTML=''; st.textContent='';
  sub.disabled=false; sub.textContent='提交'; sub.onclick=sdOnSubmit;   // Single-channel restore
  hb.style.display=''; nx.style.display='none'; nx.onclick=sdAdvance;
  SD_HINT_SHOWN=0; c.stuck=false; c.recordedStuck=false; SD_WRONG_N=0;
  if(hints) hints.innerHTML='';
  SD_VARIANT_FILL = fill; SD_VARIANT_PATTERN = pat;
}
/* Substitution hint button: single placeholder shows "substitute X", multiple placeholders show the whole sentence */
function sdVariantHint(){
  var hints = sd$('sdHints'); if(!hints || !SD_VARIANT) return;
  var slot = sdVariantSlot(SD_VARIANT_PATTERN, SD_VARIANT_FILL);
  hints.innerHTML = '<div class="sd-hint">提示：' + sdEsc(slot) + '</div>';
}
/* All substitutions done → return to the single-sentence flow and move to the next line */
function sdVariantNext(){
  var c = SD_CUR; if(!c || !SD_VARIANT) return;
  if(SD_AUTO_NEXT){ clearTimeout(SD_AUTO_NEXT); SD_AUTO_NEXT = null; }
  SD_VARIANT.i++;
  if(SD_VARIANT.i < SD_VARIANT.list.length){ sdRenderVariant(); return; }
  SD_VARIANT = null;
  sdAdvanceLine();
}
/* Judging results for substitution items (design/10 §3.5: correct auto-advances to the next item; wrong gives a corrected version and locks, fallback exit to the next item)
   Zhi's 9/10 feedback: free sentence building has no content restriction, only judge pattern/grammar; and when wrong, what's given must be "a correction based on her original sentence",
   not a preloaded model sentence (originally printed SD_VARIANT_FILL directly, which looked like "you must say it exactly this way" when it was only a reference). */
function sdHandleVariantResult(ok, fix, reason){
  var c = SD_CUR, v = SD_VARIANT; if(!c || !v) return;
  var fb = sd$('sdFeedback'), st = sd$('sdStatus'), sub = sd$('sdSubmit');
  var ans = sd$('sdAnswer'), nx = sd$('sdNext'), hb = sd$('sdHintBtn');
  if(ok){
    if(fb){ fb.className = 'pd-feedback ok'; fb.textContent = '过了'; }
    if(st) st.textContent = '';
    SD_AUTO_NEXT = setTimeout(sdVariantNext, 1100);   // Correct → auto-advance to the next item
  } else {
    if(SD_AUTO_NEXT){ clearTimeout(SD_AUTO_NEXT); SD_AUTO_NEXT = null; }   // Clear the auto-advance set when ok: a locked wrong state won't be jumped away by an old timer
    if(fb){
      fb.className = 'pd-feedback bad';
      var vhtml = fix
        ? '<b>你这句改成：</b>' + sdEsc(fix)          // Correct based on her original sentence
        : '<b>正确句：</b>' + sdEsc(SD_VARIANT_FILL); // Only show the preloaded sentence when AI gave no correction
      if(reason) vhtml += '<br>' + sdEsc(reason);
      fb.innerHTML = vhtml;
    }
    if(st) st.textContent = '';
    if(hb) hb.style.display = 'none';
    if(sub) sub.disabled = true;
    if(nx){ nx.style.display = ''; nx.textContent = '看答案，下一句 ▸'; nx.onclick = sdVariantNext; }   // Single channel: next sentence in substitution state
    if(ans) ans.disabled = true;
  }
}
function sdOnHint(){
  var c = SD_CUR; if(!c || SD_BUSY) return;
  if(SD_HINT_SHOWN >= 2) return;
  SD_HINT_SHOWN++;
  if(SD_HINT_SHOWN >= 2){
    c.stuck = true;    // Stuck definition = L2 was shown (§7), stage 4 writes it back
    /* Stage 4 (design/10 §4.2.2): record an entry as soon as stuck; c.recordedStuck prevents double-recording with the subsequent wrong-sentence write-back */
    if(!c.recordedStuck){
      c.recordedStuck = true;
      var ln = c.steps[c.idx].line;
      sdRecordWrong({ cn: ln.cn, wrong: '(卡住未答)', right: ln.right, focus: ln.focus, note: '卡在 ' + (ln.fix || ''), stuck: true });
    }
  }
  sdRenderHints();
}
async function sdOnSubmit(){
  var c = SD_CUR; if(!c || SD_BUSY) return;
  var ans = sd$('sdAnswer');
  var answer = ((ans && ans.value) || '').trim();
  if(!answer){ toast('先说出/输入这句英文'); return; }
  /* Stage 6 (design/11 §4.2): reproduction-state submission uses an independent judging branch, doesn't touch the substitution/AI flow */
  if(SD_REPLAY){ sdOnReplaySubmit(answer); return; }
  SD_BUSY = true;
  var sub = sd$('sdSubmit'), st = sd$('sdStatus');
  if(sub) sub.disabled = true;
  if(st) st.textContent = '判定中…';
  /* Stage 3: substitution-state judging routing (design/10 §3.5 + Zhi's 9/10 feedback correction)
     ① local strict match on fill → pass directly (no AI latency); ② not equal → hand to AI to judge by "pattern + this level's grammar target",
     wording unlimited (originally only ①, which judged sentences like "They should be patient, helpful and careful." as wrong
     just because the wording differed, even though they were completely correct). */
  if(SD_VARIANT){
    var okV = sdLocalJudge(answer, SD_VARIANT_FILL);
    var fixV = '', reasonV = '';
    if(!okV){
      var rv = await sdAskAIVariant(answer);
      okV = (rv.ok !== false);        // Timeout/error → let through, never block the flow (same convention as main line B2)
      fixV = rv.fix || ''; reasonV = rv.reason || '';
      if(rv.ok === false){
        /* Judged wrong → write back; right records "the correction of her original sentence", not the preloaded model sentence */
        sdRecordWrong({ cn: SD_VARIANT.src.cn + '（换词）', wrong: answer, right: (fixV || SD_VARIANT_FILL), focus: SD_VARIANT.src.focus, note: reasonV || '换词连练', stuck: false });
      }
    }
    SD_BUSY = false;
    sdHandleVariantResult(okV, fixV, reasonV);
    return;
  }
  var line = c.steps[c.idx].line;
  var ok = sdLocalJudge(answer, line.right);
  var fix = '';
  if(!ok){
    var r = await sdAskAI(line, answer);
    /* design/15 (9/12 corrected the original B2 convention): three-state judging — true pass / false wrong / null pending.
       Timeout/error no longer silently passes: pending goes to sdHandleResult for a "not counted as pass + can resubmit" interaction,
       two consecutive pendings fall back to "view answer, next sentence" — never stuck in any case, never silently pass over a target error.
       ⚠️ Must use === true: if written !== false, pending(null) falls into the ok branch "passed" and the pending branch becomes unreachable. */
    ok = (r.ok === true);
    var pending = (r.ok == null);   // Timeout/error → pending, not counted as pass
    fix = r.fix || '';
  }
  SD_BUSY = false;
  sdHandleResult(ok, fix, answer, line, pending);
}
function sdHandleResult(ok, fix, answer, line, pending){
  var c = SD_CUR; if(!c) return;
  var fb = sd$('sdFeedback'), st = sd$('sdStatus'), sub = sd$('sdSubmit');
  var hb = sd$('sdHintBtn'), nx = sd$('sdNext'), ans = sd$('sdAnswer');
  if(ok){
    /* log is only pushed when the sentence is resolved (correct / wrong twice), aligned with the c.steps index (c.log[i] replay depends on it) */
    c.log.push({ ok: true, tries: SD_WRONG_N, right: line.right, focus: line.focus || '', answer: answer, stuck: !!c.stuck });
    if(fb){ fb.className = 'pd-feedback ok'; fb.textContent = '过了'; }
    if(st) st.textContent = '';
    SD_AUTO_NEXT = setTimeout(sdAfterLinePassed, 1100);   // Correct → first check whether there's a substitution drill, then move to the next sentence (stage 3)
  } else {
    /* design/15: AI timeout/error → pending state: not counted as pass, can resubmit, zero data writes (no write-back / no weakness change / no log) */
    if(pending){
      SD_WRONG_N++;
      if(fb){ fb.className = 'pd-feedback'; fb.textContent = 'AI 没来得及判，这句不算过——再交一次或看答案'; }
      if(st) st.textContent = '';
      if(hb) hb.style.display = 'none';
      if(sub){ sub.disabled = false; sub.textContent = '再交一次'; }
      if(nx) nx.style.display = 'none';
      if(SD_WRONG_N >= 2 && ans){ ans.disabled = true; if(sub){ sub.textContent = '看答案，下一句 ▸'; sub.onclick = sdAdvance; } }
      return;
    }
    SD_WRONG_N++;
    if(SD_AUTO_NEXT){ clearTimeout(SD_AUTO_NEXT); SD_AUTO_NEXT = null; }   // Clear any leftover auto-advance: a wrong-and-stop state won't be jumped away by an old timer
    /* Stage 4 (design/10 §4.2.1): write back when a line is answered wrong; if stuck was already recorded (recordedStuck), skip to prevent double-recording */
    if(!c.recordedStuck){
      sdRecordWrong({ cn: line.cn, wrong: answer, right: line.right, focus: line.focus, note: (fix || line.fix || ''), stuck: !!c.stuck });
    }
    if(SD_WRONG_N === 1){
      /* 1st error: give only fix (not the full correct sentence), ans/sub not disabled and can be resubmitted, only a correct answer passes (design/09 change 4) */
      if(fb){
        fb.className = 'pd-feedback bad';
        fb.innerHTML = '<b>AI 提示：</b>' + sdEsc(fix || line.fix || '');
      }
      if(st) st.textContent = '再试一次：把这句重新说一遍';
      if(hb) hb.style.display = 'none';
      if(sub){ sub.disabled = false; sub.textContent = '再交一次'; }
      if(nx) nx.style.display = 'none';
    } else {
      /* Still wrong on the 2nd try: give the full correct sentence; button changes to "View answer, next sentence ▸", clicking moves to the next sentence (correct sentence stays in the "added:" replay) */
      c.log.push({ ok: false, right: line.right, focus: line.focus || '', answer: answer, stuck: !!c.stuck });
      if(fb){
        fb.className = 'pd-feedback bad';
        fb.innerHTML = '<b>正确句：</b>' + sdEsc(line.right) + '<br>' + sdEsc(fix || line.fix || '');
      }
      if(st) st.textContent = '';
      if(hb) hb.style.display = 'none';
      if(nx) nx.style.display = 'none';
      if(sub){ sub.disabled = false; sub.textContent = '看答案，下一句 ▸'; sub.onclick = sdAdvance; }
      if(ans) ans.disabled = true;
    }
  }
}
/* Stage 3 split (design/10 §3.4): sdAdvanceLine = original next-sentence logic; sdAfterLinePassed = after a correct answer first substitute then move to next sentence */
function sdAdvanceLine(){
  var c = SD_CUR; if(!c) return;
  if(SD_AUTO_NEXT){ clearTimeout(SD_AUTO_NEXT); SD_AUTO_NEXT = null; }
  c.idx++;
  if(c.idx >= c.steps.length){
    /* Stage 6 (design/11 §4.1): all practice steps passed → first time enters reproduction mode, only the second time truly completes the level */
    if(!c.replayed){ c.replayed = true; sdEnterReplay(); } else { sdFinish(); }
    return;
  }
  SD_HINT_SHOWN = 0;
  SD_WRONG_N = 0;
  c.stuck = false; c.recordedStuck = false;
  sdRender();
}
/* Entry after a correct answer: has substitutions → enter substitution sub-queue; none → go straight to the next sentence */
function sdAfterLinePassed(){
  var c = SD_CUR; if(!c) return;
  /* Stage 6 (design/11 §4.3): after a single-sentence retry passes → return to the same step in reproduction and continue, don't repeat the whole passage */
  if(c.retryIdx != null){
    var back = c.retryIdx; c.retryIdx = null; c.idx = back; SD_REPLAY = true;
    sdRenderReplay(); return;
  }
  if(!SD_VARIANT){
    var line = c.steps[c.idx].line;
    var list = sdVariantsOf(line.id);
    if(list){ SD_VARIANT = { list: list, i: 0, src: line }; sdRenderVariant(); return; }
  }
  sdAdvanceLine();
}
/* Stage 6 (design/11 §4): whole-passage no-prompt reproduction — auto final level, hide Chinese + all hints, keep leading sentences, allow one listen */
function sdEnterReplay(){
  var c = SD_CUR; if(!c) return;
  SD_REPLAY = true;
  SD_HINT_SHOWN = 0; SD_WRONG_N = 0; c.stuck = false; c.recordedStuck = false;
  c.idx = 0;
  sdRenderReplay();
}
function sdRenderReplay(){
  var c = SD_CUR; if(!c) return;
  var tag = sd$('sdSceneTag'), step = sd$('sdSceneStep'), flow = sd$('sdFlow');
  var cn = sd$('sdCn'), ans = sd$('sdAnswer'), fb = sd$('sdFeedback'), st = sd$('sdStatus');
  var sub = sd$('sdSubmit'), hb = sd$('sdHintBtn'), nx = sd$('sdNext'), fill = sd$('sdProgressFill');
  var hints = sd$('sdHints');
  if(!tag) return;
  tag.textContent = c.scene.topic + ' · ' + c.scene.part + ' · 复现';
  step.textContent = '复现 ' + (c.idx + 1) + ' / ' + c.steps.length;
  if(fill) fill.style.width = Math.round(c.idx / c.steps.length * 100) + '%';
  var html = '';
  if(c.scene.goal) html += '<div class="pd-note" style="margin-top:0">凭记忆说出整段——中文已隐藏，只看引导句</div>';
  for(var i = 0; i < c.idx; i++){                                  // Already-passed sentences replay the correct sentence (reproduction isn't counted in c.log)
    var s = c.steps[i];
    html += '<div class="sd-hint">' + sdEsc(s.line.right) + '</div>';
  }
  var cur = c.steps[c.idx];
  if(cur.ask) html += '<div class="sd-hint">考官：' + sdEsc(cur.ask.right) + '</div>';   // Leading sentences visible, serve as context
  if(flow) flow.innerHTML = html;
  cn.textContent = '凭记忆说出这句';                              // Hide the original Chinese (core of §10)
  ans.value = ''; ans.disabled = false;
  fb.className = 'pd-feedback'; fb.innerHTML = '';
  st.textContent = '';
  sub.disabled = false; sub.textContent = '提交'; sub.onclick = sdOnSubmit;   // Single-channel restore
  hb.style.display = 'none';                                     // No hints shown (L0/L1/L2)
  nx.style.display = 'none';
  if(hints) hints.innerHTML = '';
}
/* Reproduction-state submission: local judging, wrong/stuck → fall back to practicing that single sentence (with hints); after passing, sdAfterLinePassed returns to the same step in reproduction */
function sdOnReplaySubmit(answer){
  var c = SD_CUR; if(!c || SD_BUSY) return;
  SD_BUSY = true;
  var line = c.steps[c.idx].line;
  var ok = sdLocalJudge(answer, line.right);
  if(SD_AUTO_NEXT){ clearTimeout(SD_AUTO_NEXT); SD_AUTO_NEXT = null; }
  SD_BUSY = false;
  if(ok){
    if(c.idx >= c.steps.length - 1){ sdFinish(); return; }       // Last sentence of reproduction answered correctly → completion triggers stage 5 ranking
    c.idx++;
    SD_HINT_SHOWN = 0; SD_WRONG_N = 0; c.stuck = false; c.recordedStuck = false;
    sdRenderReplay();
  } else {
    /* Stage 6 (design/11 §4.3): return to single-sentence practice for that sentence (don't exit the scene), retry in normal hint form */
    c.retryIdx = c.idx;
    SD_REPLAY = false;
    sdRender();
  }
}
function sdAdvance(){
  /* Fallback exit for wrong answers (view answer, next sentence): go straight to the next sentence, don't enter substitution — stuck sentences aren't drilled, to avoid added pressure (design/10 §3.4) */
  sdAdvanceLine();
}
function sdFinish(){
  var c = SD_CUR; if(!c) return;
  var wrong = c.log.filter(function(x){ return (x.tries || 0) > 0; }).length;   // Corrected on the spot = at least 1 error (including 1 wrong then 1 correct)
  var stuck = c.log.filter(function(x){ return x.stuck; }).length;
  var fill = sd$('sdProgressFill');
  if(fill) fill.style.width = '100%';
  var flow = sd$('sdFlow');
  if(flow) flow.innerHTML = '';
  var cn = sd$('sdCn');
  if(cn) cn.textContent = '场景完成';
  var box = sd$('sdHints');
  if(box) box.innerHTML =
    '<div class="sd-hint">共 ' + c.log.length + ' 句：一次说过 ' + (c.log.length - wrong) + ' 句，当场纠了 ' + wrong + ' 句'
    + (stuck ? '，卡住 ' + stuck + ' 句' : '') + '。</div>'
    + '<div class="sd-hint">' + sdEsc(c.scene.goal || '') + '</div>';
  var ans = sd$('sdAnswer'); if(ans){ ans.value = ''; ans.disabled = true; }
  var sub = sd$('sdSubmit'); if(sub){ sub.disabled = true; }
  var hb = sd$('sdHintBtn'); if(hb) hb.style.display = 'none';
  var nx = sd$('sdNext'); if(nx){ nx.style.display = 'none'; nx.textContent = '下一句 ▸'; }
  var fb = sd$('sdFeedback'); if(fb){ fb.className = 'pd-feedback ok'; fb.textContent = '通关，明天继续下一关'; }
  var st = sd$('sdStatus'); if(st) st.textContent = '';
  // Stage 5 (design/11 §3): completion page "what's improving this week" ranking
  var trend = sdRenderTrend();
  if(trend && box) box.innerHTML += trend;
  // Stage 6 reproduction hint already triggered in sdAdvanceLine, no repeat here
}
/* Stage 5 (design/11 §3): "what's getting better this week" weekly-comparison text block — no chart, no new button, text + small numbers */
function sdRenderTrend(){
  var wk = sdWeakness();
  var today = sdToday();
  var W = [], P = [];
  for(var i = 0; i < 7; i++){ W.push(sdDateOffset(today, -i)); }      // Last 7 days [today-6..today]
  for(var j = 7; j < 14; j++){ P.push(sdDateOffset(today, -j)); }     // Previous 7 days [today-13..today-7]
  var rows = [];
  Object.keys(wk).forEach(function(f){
    var e = wk[f]; if(!e) return;
    var thisN = 0, prevN = 0;
    W.forEach(function(d){ thisN += Number((e.daily && e.daily[d]) || 0); });
    P.forEach(function(d){ prevN += Number((e.daily && e.daily[d]) || 0); });
    if(thisN <= 0 && prevN <= 0) return;   // No data in either week → don't show
    rows.push({ f: f, thisN: thisN, prevN: prevN });
  });
  if(!rows.length){
    return '<div class="sd-hint"><b>这周哪类在变好</b></div><div class="sd-hint">这周练得很稳，明天继续。</div>';
  }
  rows.sort(function(a, b){ return b.thisN - a.thisN; });
  var top = rows.slice(0, 5);
  var html = '<div class="sd-hint"><b>这周哪类在变好</b></div>';
  top.forEach(function(r){
    var trend = r.thisN < r.prevN ? '↑ 变好' : (r.thisN > r.prevN ? '↓ 变差' : '— 持平');
    var cls = r.thisN < r.prevN ? 'trend-up' : (r.thisN > r.prevN ? 'trend-down' : 'trend-flat');
    var lineTxt = (r.prevN > 0)
      ? (SD_FOCUS_CN[r.f] || r.f) + ' 错 ' + r.prevN + ' → ' + r.thisN + ' ' + trend
      : (SD_FOCUS_CN[r.f] || r.f) + ' 新出现 ' + r.thisN;
    html += '<div class="sd-hint ' + cls + '">' + sdEsc(lineTxt) + '</div>';
  });
  var topLabel = SD_FOCUS_CN[top[0].f] || top[0].f;
  html += '<div class="sd-hint">你最该继续练的是「' + sdEsc(topLabel) + '」，明天我多给你这类。</div>';
  return html;
}

/* ── Stage 4 · wrong-sentence write-back + weakness count (design/10 §4) ──
   Persistence format aligned with pattern-drill.js custom entries (id prefix P / src:practice / focus / added).
   Rate limit for the same day and same sentence (§16): only +wrongCount, don't duplicate the entry; skip empty focus (leading sentences don't count, §5.5). */
function sdRecordWrong(o){
  var focus = (o.focus || '').trim();
  if(!focus) return;                                  // lead / empty focus don't count
  var today = sdToday();   // 10-22: after the old engine was deleted, all go through sdToday() (the inline branch builds from the local date, no longer uses UTC)
  var w = (typeof DATA !== 'undefined' && DATA.patternDrill) ? DATA.patternDrill : null;
  if(!w) return;
  w.custom = w.custom || [];
  var sigFn = (typeof pdErrSig === 'function') ? pdErrSig : function(a,b){ return (a+'→'+b).toLowerCase().replace(/\s+/g,' ').trim(); };
  var sig = sigFn(o.wrong, o.right);
  var hit = null;
  for(var i=0;i<w.custom.length;i++){
    var it = w.custom[i];
    if(it && it.src === 'practice' && it.added === today && sigFn(it.wrong, it.right) === sig){ hit = it; break; }
  }
  if(hit){ hit.wrongCount = (Number(hit.wrongCount)||0)+1; hit.lastWrongAt = today; }
  else {
    w.custom.push({
      id: 'P' + Date.now().toString(36) + Math.floor(Math.random()*1000),
      cn: o.cn || '', wrong: o.wrong || '', right: o.right || '',
      fix: o.note || '', focus: focus, src: 'practice', added: today,
      wrongCount: 1, lastWrongAt: today
    });
  }
  var wk = sdWeakness();                              // window.__pdWeaknessCache or DATA.patternDrill.weakness
  if(!wk[focus]) wk[focus] = { wrongCount: 0, lastWrongAt: '', daily: {} };
  wk[focus].wrongCount = (Number(wk[focus].wrongCount)||0) + 1;
  wk[focus].lastWrongAt = today;
  if(!wk[focus].daily) wk[focus].daily = {};
  wk[focus].daily[today] = (Number(wk[focus].daily[today]) || 0) + 1;   // Stage 5 weekly comparison details
  if(typeof hubSave === 'function') hubSave();        // Persist to localStorage + cloud sync
}

/* ── Startup ── */
async function sdBoot(){
  if(!window.__SCENE_V2_ON) return;   // Before stage 6, don't take over, zero side effects
  var scenes = await sdLoadScenes();
  if(!scenes || !scenes.scenes || !scenes.scenes.length) return;
  if(!sd$('sceneCard')) return;       // Not on the speaking page
  var c = SD_CUR;
  if(!c || c.date !== sdToday()){     // New day or first entry → open today's level.
    // Note: SD_CUR is a top-level var, soft-nav reruns reset it → re-entering the speaking page on the same day "reopens today's level" rather than continuing
    //(5 sentences, no real harm; acceptance B3 corrected the comment to match reality; if real continuation is wanted later, need to hang off a window cache for restore).
    var scene = sdPickScene(scenes.scenes);
    if(!scene) return;
    SD_CUR = { scene: scene, steps: sdStepsOf(scene), idx: 0, log: [], date: sdToday(), stuck: false, recordedStuck: false, replayed: false, retryIdx: null };
    SD_HINT_SHOWN = 0;
    SD_WRONG_N = 0;
    SD_VARIANT = null;                // Guard against soft-nav rerun residue (design/10 §3.2)
    SD_REPLAY = false;               // Stage 6: guard against soft-nav rerun residue (design/11 §4.1)
    if(SD_CUR.steps && !SD_CUR.steps.length){ SD_CUR = null; return; }
  }
  sdTakeOver();
  sdBind();
  sdRender();
}

ready(function(){ sdBoot(); });
