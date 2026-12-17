/* ==========================================================================
   sp-stats.js · Speaking page "score parsing and statistics" domain (moved verbatim from js/speaking.js in T-009 S-1)
   --------------------------------------------------------------------------
   Source block: Section D of plan §1.2 (originally lines 614-806, now 635-825)
   Functions (18): parseScore / scoreScopeTip / isNewScore / bestOfQuestion / getBestScore /
        countOfQuestion / getP1Done / getScoreCount / getPracticeCount / getAggScore /
        scoreLabel / lastPracticeTs / lastPracticeLabel / scoreBadgeHtml / _lastPracticeTail /
        _scoreBadgeInner / scoreHeaderHtml
   Also includes normalizeScore / clampBand (plan §3 explicitly assigns their semantics to section D, so they stay in this file)

   🔴 Only the file address changed; not a single character of function bodies was modified (T-009 red line).
   🔴 Top-level always var / function — when soft navigation re-runs via window.eval, const is invisible across files.
   Pure-function domain: zero DOM dependencies (only builds HTML strings); doesn't write DATA, doesn't touch localStorage.
   ========================================================================== */

// === Speaking score parsing and display ===
/* Score parsing (rewritten 9/20 in design/76 + restored the fixed self-entered pronunciation/fluency scores per Zhizhi's 9/20 approval):
   · grammar / vocabulary are rated by the AI positively anchored on the official IELTS band descriptors (the only two dimensions text can rate accurately)
   · fluency and pronunciation need audio; the AI never rates or guesses them — uses the fixed score the user entered in settings (0–9); missing/invalid → null (not counted)
   · overall = average of the rated dimensions, rounded to 0.5; with all four filled it's closest to the IELTS four-criteria basis */
function parseScore(score){
  if(!score) return null;
  const n = v => { const x = parseFloat(v); return isNaN(x) ? null : x; };
  const grammar = n(score.grammar);
  const vocabulary = n(score.vocabulary);
  // Self-entered fixed scores: filled by the user in "Settings / Speaking mock exam"; if absent they don't participate, never guessed (0 is a valid value; never use ||null which swallows 0)
  const sset = DATA.settings || {};
  const pronunciation = (sset.pronunciationScore != null) ? n(sset.pronunciationScore) : null;
  const fluency = (sset.fluencyScore != null) ? n(sset.fluencyScore) : null;
  const dims = [grammar, vocabulary].filter(v => v != null);
  if(fluency != null) dims.push(fluency);
  if(pronunciation != null) dims.push(pronunciation);
  // Approved 9/20: overall requires at least two dimensions (a single-dimension average is meaningless; no overall score)
  const overall = (dims.length >= 2) ? Math.round(dims.reduce((a, b) => a + b, 0) / dims.length * 2) / 2 : null;
  // The scoring basis is persisted alongside the score: a score must be able to justify itself, otherwise it becomes "an inexplicable low score" again
  const basis = {
    grammar: (score.grammar_basis != null) ? String(score.grammar_basis) : '',
    vocabulary: (score.vocabulary_basis != null) ? String(score.vocabulary_basis) : ''
  };
  return { overall, fluency, pronunciation, vocabulary, grammar, basis };
}
/* Overall-score basis copy (must be shown in the UI; it must never be mistaken for an IELTS overall band): generated dynamically from the dimensions actually included in the calculation */
function scoreScopeTip(){
  const sset = (DATA && DATA.settings) || {};
  const parts = ['语法', '词汇'];
  if(sset.fluencyScore != null) parts.push('流利度(自填)');
  if(sset.pronunciationScore != null) parts.push('发音(自填)');
  return parts.join(' + ') + ' 的均分；未填的自填项不计入（可在设置里补）';
}
// Historical best score for a sub-question: iterate every diagnosis/submission record and take the highest (user rule: repeated attempts on the same question take the highest value);
// Old data without records falls back to the current score field
/* Only scores under the new 9/20 basis count: new scores always carry basis (scoring basis).
   Old-basis scores came from a "deduction system + guesswork fallback", skew low and use a different basis — excluded from all aggregation,
   so historical low scores don't resurface and hurt confidence. */
function isNewScore(sc){
  return !!(sc && sc.overall != null && sc.basis);
}
function bestOfQuestion(a){
  if(!a) return null;
  let best = null;
  (a.records || []).forEach(r => {
    if(r && isNewScore(r.score)){
      const v = parseFloat(r.score.overall);
      if(!isNaN(v) && (best === null || v > best)) best = v;
    }
  });
  if(best === null && isNewScore(a.score)){
    const v = parseFloat(a.score.overall);
    if(!isNaN(v)) best = v;
  }
  return best;
}
/* === Practice count stats ===
   When there is no new-basis score (old data / never scored), the list shows "practiced N times" instead of blank.
   For P1, if any sub-question has records, it counts as "practiced once", and the number of completed sub-questions is shown.
   For P2, show the practice count directly from that question's record count. */
function countOfQuestion(a){
  if(!a) return 0;
  if(Array.isArray(a.records) && a.records.length) return a.records.length;
  // Old data: has a score but no records — counted as practiced once
  if(a.score && a.score.overall != null) return 1;
  return 0;
}
function getP1Done(s){
  if(!s || !s.answers) return 0;
  return Object.keys(s.answers).filter(k => k !== 'p2' && countOfQuestion(s.answers[k]) > 0).length;
}
function getPracticeCount(s){
  if(!s || !s.answers) return 0;
  if(s.type === 'P1') return getP1Done(s) > 0 ? 1 : 0;
  return countOfQuestion(s.answers.p2);
}
/* Aggregate score (9/20 scoring restored):
   P1 = average of each practiced sub-question's "historical best score"; P2 = that question's historical best score.
   Only new-basis scores count (isNewScore); old-basis scores are excluded — returns null when there are no new scores,
   and the list keeps showing "practiced N times". */
function getAggScore(s){
  if(!s || !s.answers) return null;
  if(s.type === 'P1'){
    const vals = Object.keys(s.answers)
      .filter(k => k !== 'p2')
      .map(k => bestOfQuestion(s.answers[k]))
      .filter(v => v != null);
    if(!vals.length) return null;
    return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 2) / 2;
  }
  return bestOfQuestion(s.answers.p2);
}
function scoreLabel(v){ return v == null ? '-' : (Math.round(v * 10) / 10).toFixed(v % 1 === 0 ? 0 : 1); }
/* Roadmap 3 · 3b (10/12): add a "last practiced" small text to question cards.
   Data = max(answers[*].records[].ts) computed live (P1 numeric keys + one for p2); hidden when there are no records.
   Copy basis (she decided): Today / Yesterday / N days ago (N≤30) / Over 1 month ago.
   ⚠️ Don't use data.js's static proficiency field (a dead value, never maintained at runtime; see the instruction research). */
function lastPracticeTs(s){
  if(!s || !s.answers) return 0;
  let mx = 0;
  try{
    Object.keys(s.answers).forEach(k => {
      const a = s.answers[k];
      if(a && Array.isArray(a.records)) a.records.forEach(r => { if(r && r.ts > mx) mx = r.ts; });
    });
  }catch(e){}
  return mx;
}
function lastPracticeLabel(ts){
  if(!ts) return '';
  const now = new Date();
  const dayMs = 864e5;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if(ts >= startOfToday) return '今天练过';
  if(ts >= startOfToday - dayMs) return '昨天练过';
  const days = Math.floor((startOfToday - ts) / dayMs) + 1;
  if(days <= 30) return days + ' 天前练过';
  return '超 1 个月没练';
}
function scoreBadgeHtml(score, count, s){
  return _scoreBadgeInner(score, count, s) + _lastPracticeTail(s);
}
/* 3b: the small time text is appended after the badge (a separate span; it doesn't touch any string in the four returns above —
   touching the returns would mean four edits and easy misses; wrapping only to "append" is semantically zero-risk). */
function _lastPracticeTail(s){
  const lb = lastPracticeLabel(lastPracticeTs(s));
  return lb ? '<span class="sp-last-practice">' + escapeHtml(lb) + '</span>' : '';
}
function _scoreBadgeInner(score, count, s){
  // No new-basis score (old data / never scored / AI returned no score) → show practice count, not a score
  if(score == null){
    if(!count) return '';
    if(s && s.type === 'P1'){
      // 9/16: total sub-questions computed from the actual length of that question's questions (P1 sub-questions range from 4 to 10 in the bank,
      // previously hardcoded as 4, so 10-sub-question topics like work/hometown/area showed "7/4 sub-questions")
      const total = (s.questions || []).length || 4;
      const done = getP1Done(s);
      const label = done >= total ? '练过1次' : '练过1次（' + done + '/' + total + ' 小题）';
      return '<span class="sp-score-badge practice">' + label + '</span>';
    }
    const label = count > 1 ? '练过' + count + '次' : '练过1次';
    return '<span class="sp-score-badge practice">' + label + '</span>';
  }
  const cls = score >= 5.5 ? 'sp-score-badge good' : (score >= 5 ? 'sp-score-badge ok' : 'sp-score-badge low');
  // The score is not an IELTS overall band (fluency always requires a recording) — the tooltip explains the current basis to prevent misreading
  const tip = scoreScopeTip();
  let label;
  if(s && s.type === 'P1'){
    const done = getP1Done(s);
    // 9/18: total sub-questions computed from the actual questions length (hardcoding 4 made 10-sub-question work/hometown show "7/4 sub-questions")
    const total = (s.questions || []).length || 4;
    label = '平均 ' + scoreLabel(score) + '分 · 练过1次' + (done < total ? '（' + done + '/' + total + ' 小题）' : '');
  } else {
    const times = count > 1 ? ' · 练过' + count + '次' : '';
    label = '最高 ' + scoreLabel(score) + '分' + times;
  }
  return '<span class="' + cls + '" title="' + tip + '">' + label + '</span>';
}
/* Plan §3: normalizeScore / clampBand are semantically part of Section D (score sanitization), so they moved together with sp-stats */
function clampBand(v){
  if(v == null || v === '') return null;
  const n = parseFloat(v);
  if(!isFinite(n) || n < 1 || n > 9) return null;
  return Math.round(n * 2) / 2;
}
function normalizeScore(j){
  if(!j || typeof j !== 'object') return j;
  if(!j.score || typeof j.score !== 'object') j.score = {};
  j.score.grammar = clampBand(j.score.grammar);
  j.score.vocabulary = clampBand(j.score.vocabulary);
  j.score.fluency = null;         // Requires audio; text is not rated
  j.score.pronunciation = null;   // Requires audio; text is not rated
  delete j.score.overall;
  return j;
}
