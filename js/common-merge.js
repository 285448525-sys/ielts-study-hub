/* ==SPLIT-BANNER== This file is block 4 of the shared shell js/common.js (split by function on 2026-10-19; code byte-for-byte unchanged).*/
/* ==SPLIT-BANNER== Data merging: word bank / arrays / speaking answers / plans / materials / timing (required reading before changing data structures) */
/* ==SPLIT-BANNER== ⚠️ After changing any common-*.js, the ?v= values for this <script> group across all 20 pages must be bumped together; tool: scripts/bump-assets.cjs */
function _mergeWords(local, cloud){
  const map = new Map();
  (cloud||[]).forEach(w => { if(w && w.en) map.set(String(w.en).toLowerCase(), Object.assign({}, w)); });
  let changes = 0;
  const localSeen = new Set();
  for(const w of (local||[])){
    if(!w || !w.en) continue;
    const k = String(w.en).toLowerCase();
    localSeen.add(k);
    const ex = map.get(k);
    if(!ex){ map.set(k, Object.assign({}, w)); continue; } // Local-only: keep it (not a cloud update)
    let changed = false;
    // id/ts: the merge baseline is the "cloud copy"; if the cloud came from an old snapshot without ids, it will wipe the local ids
    // (Consequence: the word-bank page deletes/checks by data-id → clicks do nothing). Fill in missing ids; take the later ts.
    if(!ex.id && w.id){ ex.id = w.id; changed = true; }
    if(_num(w.ts) > _num(ex.ts)){ ex.ts = w.ts; changed = true; }
    const _eq = (f) => JSON.stringify(ex[f]) === JSON.stringify(w[f]);
    // ── Reset generation: whoever performed "reset progress / re-import" later wins the whole group of progress fields ──
    const lep = _num(w.resetEpoch), cep = _num(ex.resetEpoch);
    if(lep > cep){
      WORD_PROG_FIELDS.forEach(f => { if(!_eq(f)){ ex[f] = w[f]; changed = true; } });
      if(ex.resetEpoch !== lep){ ex.resetEpoch = lep; changed = true; }
    } else if(cep > lep){
      // The other side reset later: keep this cloud progress (ex is already the cloud copy); don't backfill with the local stale max values
      WORD_PROG_FIELDS.forEach(f => { if(!_eq(f)) changed = true; });
    } else {
    // ── Same generation (including both sides never resetting) ──
    // design/84 (9/22): if either side has lastPracticeAt (the "last practice time" in milliseconds written by practice) → the whole group of progress fields
    // (WORD_PROG_FIELDS includes level/nextReview/okStreak/dh/dd/hist, etc.) uses "last practicer wins" instead of field-by-field
    // max/later — so regressions caused by wrong answers (okStreak reset to zero, nextReview pulled forward to tomorrow, dh shortened) can propagate to the other side,
    // Review scheduling is no longer over-optimistic. If neither side has lastPracticeAt (neither device has ever practiced that word in the new version) → fall back to the original rule.
    const _lpa = Number(w.lastPracticeAt) || 0, _epa = Number(ex.lastPracticeAt) || 0;
    if(_lpa || _epa){
      const winIsLocal = _lpa >= _epa;   // Last practicer wins; equal values = the same action was already synced, so judge changes field-by-field to keep idempotence
      if(winIsLocal){
        WORD_PROG_FIELDS.forEach(f => { if(!_eq(f)){ ex[f] = w[f]; changed = true; } });
        if(!_eq('lastPracticeAt')){ ex.lastPracticeAt = w.lastPracticeAt; changed = true; }
      }
      // Cloud update: ex is already the cloud copy; don't backfill with local stale values (same rule as the resetEpoch branch)
    } else {
    // ── Original "take the better in one direction" rule (legacy fallback: neither side has lastPracticeAt) ──
    const ns = Math.max(_num(ex.mcStreak), _num(w.mcStreak)); if(ns !== _num(ex.mcStreak)){ ex.mcStreak = ns; changed = true; }
    const ni = Math.max(_num(ex.mcInterval), _num(w.mcInterval)); if(ni !== _num(ex.mcInterval)){ ex.mcInterval = ni; changed = true; }
    const ne = Math.max(_num(ex.mcEase), _num(w.mcEase)); if(ne !== _num(ex.mcEase)){ ex.mcEase = ne; changed = true; }
    const nd = Math.min(_num(ex.mcDiff), _num(w.mcDiff)); if(nd !== _num(ex.mcDiff)){ ex.mcDiff = nd; changed = true; }
    const ndue = _later(ex.mcDue, w.mcDue); if(ndue !== (ex.mcDue||'')){ ex.mcDue = ndue; changed = true; }
    // ── v1.2 field merge: take the higher level, the later interval date, the larger count, and OR for booleans ──
    const nl = Math.max(_num(ex.level)||0, _num(w.level)||0); if(nl !== (_num(ex.level)||0)){ ex.level = nl; changed = true; }
    const nrev = _later(ex.nextReview, w.nextReview); if(nrev !== (ex.nextReview||'')){ ex.nextReview = nrev; changed = true; }
    const nlrev = _later(ex.lastReview, w.lastReview); if(nlrev !== (ex.lastReview||'')){ ex.lastReview = nlrev; changed = true; }
    const net = Math.max(_num(ex.errTotal)||0, _num(w.errTotal)||0); if(net !== (_num(ex.errTotal)||0)){ ex.errTotal = net; changed = true; }
    const nest = Math.max(_num(ex.errStreak)||0, _num(w.errStreak)||0); if(nest !== (_num(ex.errStreak)||0)){ ex.errStreak = nest; changed = true; }
    const nfs = Math.max(_num(ex.fuzzyStreak)||0, _num(w.fuzzyStreak)||0); if(nfs !== (_num(ex.fuzzyStreak)||0)){ ex.fuzzyStreak = nfs; changed = true; }
    const nos = Math.max(_num(ex.okStreak)||0, _num(w.okStreak)||0); if(nos !== (_num(ex.okStreak)||0)){ ex.okStreak = nos; changed = true; }
    const ncleared = !!(ex.cleared || w.cleared); if(ncleared !== !!ex.cleared){ ex.cleared = ncleared; changed = true; }
    // Short-term spaced-progress field: must sync with the word, otherwise the other side / stale cloud data will zero out the locally accumulated shortCount
    const nsc = Math.max(_num(ex.shortCount)||0, _num(w.shortCount)||0); if(nsc !== (_num(ex.shortCount)||0)){ ex.shortCount = nsc; changed = true; }
    const ncr = Math.max(_num(ex.cleanRounds)||0, _num(w.cleanRounds)||0); if(ncr !== (_num(ex.cleanRounds)||0)){ ex.cleanRounds = ncr; changed = true; }
    const nlst = _later(ex.lastShortTouch, w.lastShortTouch); if(nlst !== (ex.lastShortTouch||'')){ ex.lastShortTouch = nlst; changed = true; }
    // design/77 DHP: merge (dh,dd) as a pair; the side with the larger dh wins the whole pair (stronger memory); if dh is equal, take the larger dd.
    // All change detection uses the (_num(x)||0) rule to prevent undefined↔0 phantoms (the 9/19 lesson on phantoms materializing).
    const adh = _num(ex.dh)||0, bdh = _num(w.dh)||0;
    if(adh !== bdh){
      const win = (bdh > adh) ? w : ex;
      if((_num(ex.dh)||0) !== (_num(win.dh)||0)){ ex.dh = win.dh; changed = true; }
      if((_num(ex.dd)||0) !== (_num(win.dd)||0)){ ex.dd = win.dd; changed = true; }
    } else if((_num(ex.dd)||0) !== (_num(w.dd)||0)){
      ex.dd = Math.max(_num(ex.dd)||0, _num(w.dd)||0); changed = true;
    }
    // design/59 hist: within the same generation take "the longer one wins"; equal lengths leave it alone (idempotent); epoch differences are already covered wholesale by WORD_PROG_FIELDS
    const _wh = Array.isArray(w.hist) ? w.hist : null, _eh = Array.isArray(ex.hist) ? ex.hist : null;
    if(_wh && (!_eh || _wh.length > _eh.length)){ ex.hist = _wh.slice(); changed = true; }
    }   // Close the inner else (legacy data fallback rule)
    }
    // Subjective flags: unrelated to "reset" (resetWordProgress explicitly keeps these two), always OR them together
    const nh = !!(ex.hardWord || w.hardWord); if(nh !== !!ex.hardWord){ ex.hardWord = nh; changed = true; }
    const nkey = !!(ex.keyWord || w.keyWord); if(nkey !== !!ex.keyWord){ ex.keyWord = nkey; changed = true; }
    // Content fields: regardless of which side reset, merge by the "take the better one" rule — resetting progress should not roll back just-completed definitions/parts of speech/IPAs
    const cn1 = (ex.cn||'').trim(), cn2 = (w.cn||'').trim();
    const ncn = (cn1 && cn2) ? (cn1.length >= cn2.length ? cn1 : cn2) : (cn1 || cn2);
    if(ncn !== (ex.cn||'').trim()){ ex.cn = ncn; changed = true; }   // Compare after trim to avoid leading/trailing whitespace causing a false "update" every time
    // pos/ipa merge: fields just AI-completed locally must be kept, not overwritten by empty cloud values
    const pos1 = (ex.pos||'').trim(), pos2 = (w.pos||'').trim();
    const npos = (pos1 && pos2) ? pos2 : (pos1 || pos2);
    if(npos !== (ex.pos||'').trim()){ ex.pos = npos; changed = true; }
    const ipa1 = (ex.ipa||'').trim(), ipa2 = (w.ipa||'').trim();
    const nipa = (ipa1 && ipa2) ? ipa2 : (ipa1 || ipa2);
    if(nipa !== (ex.ipa||'').trim()){ ex.ipa = nipa; changed = true; }
    if(changed) changes++;
  }
  // Cloud-only words = genuinely new additions
  for(const w of (cloud||[])){ if(w && w.en && !localSeen.has(String(w.en).toLowerCase())) changes++; }
  // ── Unified cleanup at the exit (evening of 2026-09-06): cn merges take the "longer one", while old dirty cloud cn (mixed with IPA/word frequency/timestamps/example sentences)
  // is longer than the short cn cleaned locally → every cloud pull-and-merge rolls the cleaned result back to dirty data (root cause of Zhizhi's "I told you to delete it, did you delete it?").
  // Pass all words through salvageWordCn uniformly at the merge exit (idempotent, same convention as the _cnCleanV1/V2 migration):
  // Clean the dirty ones (rescue IPA into ipa, drop noise), leave already-clean ones untouched; don't touch pos (phrase entries' phrase. is handled uniformly by completion, don't fight it).
  // Pages where data.js isn't loaded are skipped automatically (typeof guard).
  if(typeof window !== 'undefined' && typeof window.salvageWordCn === 'function'){
    for(const mw of map.values()){
      const cn0 = (typeof mw.cn === 'string') ? mw.cn : '';
      if(!cn0) continue;
      try{
        const r = window.salvageWordCn(cn0, mw.ipa, /\s/.test(String(mw.en || '')));
        if(r.cn !== cn0){ mw.cn = r.cn; changes++; }
        if(r.ipa && r.ipa !== String(mw.ipa || '').trim()){ mw.ipa = r.ipa; changes++; }
      }catch(_){}
    }
  }
  return { arr: Array.from(map.values()), changes };
}
/* Other arrays: dedupe by id/ts, newer wins on conflict; keep local-only entries (don't delete).
   Return {arr, changes}: changes = number of cloud-added/updated entries */
function _mergeArray(local, cloud){
  local = Array.isArray(local) ? local : [];
  cloud = Array.isArray(cloud) ? cloud : [];
  const keyOf = it => (it && it.id != null) ? ('id:'+it.id) : (it && it.ts != null) ? ('ts:'+it.ts) : (it != null ? 'h:'+JSON.stringify(it) : null);
  const tsOf  = it => _num(it && (it.ts || it.updatedAt));
  const byKey = new Map();
  let changes = 0;
  for(const it of local){ const k = keyOf(it); if(k) byKey.set(k, it); }
  for(const it of cloud){
    if(it == null) continue; // null elements have no sync value: skip them, to avoid being counted as new every time and making the array grow without bound
    const k = keyOf(it);
    if(!k){ byKey.set('__nk_'+(byKey.size), it); changes++; continue; } // No key: keep both sides, count as a new addition
    const ex = byKey.get(k);
    if(!ex){ byKey.set(k, it); changes++; }                  // Cloud addition
    else if(tsOf(it) > tsOf(ex)){ byKey.set(k, it); changes++; } // Cloud update (newer wins)
    // Otherwise keep local (not a cloud update), don't count in changes
  }
  return { arr: Array.from(byKey.values()), changes };
}
/* Route merge: drafts never participate; current route uses the newer saved time, records are unioned by id.
   Version number and sync flag follow the winning current route, to avoid moving only current while leaving the version at an old value. */
function _mergeRoute(local, cloud){
  const base = (local && typeof local === 'object') ? local : { current:null, taskSources:[], syncRecords:[], version:0, updatedAt:0, lastSyncedRouteVersion:null };
  const out = Object.assign({}, base);
  let changes = 0;
  if(!cloud || typeof cloud !== 'object') return { data: out, changes };
  const lc = base.current || null, cc = cloud.current || null;
  const lt = Number(lc && (lc._ts || lc.savedAt)) || 0;
  const ct = Number(cc && (cc._ts || cc.savedAt)) || 0;
  if(cc && ct > lt){
    out.current = cc;
    out.version = Number(cloud.version) || 0;
    out.updatedAt = Number(cloud.updatedAt) || ct;
    out.lastSyncedRouteVersion = cloud.lastSyncedRouteVersion;
    changes++;
  }
  ['taskSources', 'syncRecords'].forEach(function(field){
    const arr = _mergeArray(base[field], cloud[field]);
    if(arr.changes){ out[field] = arr.arr; changes += arr.changes; }
  });
  return { data: out, changes };
}

/* Overall merge: local as the base, cloud deltas merged in; never overwrite local settings or any local-only data.
   Return {data, changes}: changes = number of merge applications actually made (additions + updates), used to decide whether to write to disk / show a prompt */
/* Speaking bank cross-device merge: use the official SPEAKING_BANK as the baseline (currently the 9-12 month version, 79 questions), local answers take priority, cloud fills gaps.
   1) First call mergeSpeakingKeepAnswers(local) to get the official baseline + local answers (discard non-official questions)
   2) Then fill in answers from cloud speaking by id (cloud has an answer and local doesn't → take cloud; both have → keep the newer side)
   Guarantees: cross-device restore of linked-question answers/practice records, without reviving an old dirty question bank. */
/* Merge speaking answers at the granularity of individual sub-questions.
   ⚠️ Before 9/18 this was written as "take the whole set from local, one-way":
       if(official.answers) keep.answers = official.answers; else if(cloud.answers) keep.answers = cloud.answers;
     The structure of answers is { 0:{text,ts,…}, 1:{…}, p2:{text,ts,p3:{…}} } — each key is an independent answer.
     So "local wrote even one character on any sub-question" judged the whole answers as "local newer", causing:
       ① the other end's answers to other sub-questions / P2 answer / P3 follow-ups under the same topic were all silently discarded;
       ② sub-questions already present locally never received cloud updates (A changed q0 text, B stayed stuck on the old value forever).
     Note speaking.js's spDraftSave has always been writing s.answers[qi].ts, but the merge function never used it.
   Now: sub-questions unique to either side are kept; for the same key compare ts, larger wins (same ts but different content → the operating side wins). */
function _spAnsTs(a){ return Number(a && (a.ts || a.updatedAt || a.lastTs)) || 0; }
function _mergeSpeakingAnswers(localAns, cloudAns){
  const isObj = v => v && typeof v === 'object';
  if(!isObj(localAns)) return isObj(cloudAns) ? Object.assign({}, cloudAns) : undefined;
  if(!isObj(cloudAns)) return localAns;
  const out = Object.assign({}, cloudAns);        // Start from cloud: guarantees cloud-only sub-questions aren't lost
  Object.keys(localAns).forEach(k => {
    const l = localAns[k], c = out[k];
    if(!isObj(l)) return;
    if(!isObj(c)){ out[k] = l; return; }          // Local-only sub-question
    const lt = _spAnsTs(l), ct = _spAnsTs(c);
    if(lt > ct) out[k] = l;                                                     // Local is newer
    else if(lt === ct && JSON.stringify(l) !== JSON.stringify(c)) out[k] = l;   // Same ts but different content: operating side takes priority
    // lt < ct: keep the cloud's newer version (the old implementation would stay stuck on the stale value here)
  });
  return out;
}
function _mergeSpeaking(localSp, cloudSp){
  if(!Array.isArray(localSp) && !Array.isArray(cloudSp)) return { arr: [], changes: 0 };
  // Baseline: official questions + local answers
  let base = (typeof mergeSpeakingKeepAnswers === 'function')
    ? mergeSpeakingKeepAnswers(localSp || [])
    : (localSp || []);
  const cloudById = {};
  (cloudSp || []).forEach(s => { if(s && s.id) cloudById[s.id] = s; });
  let changes = 0;
  base = base.map(official => {
    const cloud = cloudById[official.id];
    if(!cloud) return official;
    const keep = Object.assign({}, official);
    // answers: merge at sub-question key granularity (previously the whole set was overwritten, wiping out the other end's answers wholesale)
    const beforeAns = JSON.stringify(keep.answers || null);
    const mergedAns = _mergeSpeakingAnswers(keep.answers, cloud.answers);
    if(mergedAns !== undefined) keep.answers = mergedAns;
    if(beforeAns !== JSON.stringify(keep.answers || null)) changes++;
    // Materials: merge by id + ts (previously it was also "if local has it, use local wholesale", so materials newly created on the other end were never received)
    const ls = Array.isArray(official.speakingStories) ? official.speakingStories : [];
    const cs = Array.isArray(cloud.speakingStories) ? cloud.speakingStories : [];
    if(ls.length || cs.length){
      const m = _mergeArray(ls, cs);
      keep.speakingStories = m.arr;
      changes += m.changes;
    }
    return keep;
  });
  return { arr: base, changes };
}

/* Phase 5 (design/11 §2.2): weakness.daily merges by summing per date (converges across devices to the sum of each device's daily values, idempotent).
   Sorted-key output ensures stability, avoiding duplicate syncs caused by JSON comparison jitter. */
function _sdMergeDaily(a, b){
  var out = {};
  var seen = {};
  var keys = Object.keys(a || {}).concat(Object.keys(b || {}));
  keys.sort();
  keys.forEach(function(d){
    if(seen[d]) return; seen[d] = 1;
    out[d] = (Number((a || {})[d]) || 0) + (Number((b || {})[d]) || 0);
  });
  return out;
}

/* Vocabulary "daily session" merge (extracted 10/1 from an inline block in mergeData: DATA.dailySession and the official word bank's
   DATA.obank[bid].session share one convention, to prevent the two from drifting apart).
   Return { v, changed }: changed = cloud brought a change (from the local perspective).
   For the same date, union passed, queueOrder/planEn follow local, total/stats/lastTouch take the larger value,
   ensuring words studied on device A remain after a merge on device B, rather than being washed out by an empty session created when B just opened the page. */
function _mergeWbSession(_ld, _cd){
  if(_ld && _cd){
    if(_ld.date !== _cd.date){
      const _win = (_ld.date > _cd.date) ? _ld : _cd;
      return { v: _win, changed: _win !== _ld };
    }
    const mergedSession = Object.assign({}, _ld);
    // Only when both sides are locked to the same round of the word list (planEn exactly identical) do we merge passed to enable resuming;
    // Different planEn means it's not the same round; merging passed would mark locally unstudied words as studied, resulting in 20/20 right on open.
    const _normPlan = arr => (arr || []).map(e => String(e).trim().toLowerCase()).sort().join('\u0001');
    const _samePlan = _normPlan(_ld.planEn) && _normPlan(_ld.planEn) === _normPlan(_cd.planEn);
    const passedSet = _samePlan
      ? new Set([...(_ld.passed || []), ...(_cd.passed || [])])
      : new Set(_ld.passed || []);
    mergedSession.passed = Array.from(passedSet);
    mergedSession.total = Math.max(_ld.total || 0, _cd.total || 0);
    mergedSession.stats = {
      known: Math.max(((_ld.stats && _ld.stats.known) || 0), ((_cd.stats && _cd.stats.known) || 0)),
      unknown: Math.max(((_ld.stats && _ld.stats.unknown) || 0), ((_cd.stats && _cd.stats.unknown) || 0))
    };
    mergedSession.lastTouch = Math.max(_ld.lastTouch || 0, _cd.lastTouch || 0);
    mergedSession.sessionStart = Math.min(_ld.sessionStart || Date.now(), _cd.sessionStart || Date.now());
    // planEn / queueOrder: the locally locked round plan takes priority; only take cloud when local has none
    mergedSession.planEn = (_ld.planEn && _ld.planEn.length) ? _ld.planEn : (_cd.planEn || []);
    mergedSession.queueOrder = (_ld.queueOrder && _ld.queueOrder.length) ? _ld.queueOrder : (_cd.queueOrder || []);
    // currentEn: take the side with newer lastTouch; if neither is newer, keep local
    mergedSession.currentEn = (_ld.lastTouch || 0) >= (_cd.lastTouch || 0) ? _ld.currentEn : _cd.currentEn;
    // finished: only finished when both sides are finished, to avoid an empty session on one side ending the round early
    mergedSession.finished = !!_ld.finished && !!_cd.finished;
    return { v: mergedSession, changed: JSON.stringify(mergedSession) !== JSON.stringify(_ld) };
  }
  if(_cd && !_ld) return { v: _cd, changed: true };
  return { v: _ld || null, changed: false };
}

/* Wrong-word tombstones merge by timestamp: removal (wrongRemoved) and restoration (wrongRestored) take the later action.
   A simple union would permanently deadlock "one side removed, the other answered wrong again", so we must compare times key by key. */
function _mergeWrongTombstones(local, cloud){
  const _maxMap = (a, b) => {
    const out = {};
    [a, b].forEach(src => {
      Object.keys(src || {}).forEach(k => {
        const v = Number(src[k]) || 0;
        if(v > (out[k] || 0)) out[k] = v;
      });
    });
    return out;
  };
  const removed = _maxMap(local && local.wrongRemoved, cloud && cloud.wrongRemoved);
  const restored = _maxMap(local && local.wrongRestored, cloud && cloud.wrongRestored);
  const outRemoved = {}, outRestored = {};
  for(const k of new Set([...Object.keys(removed), ...Object.keys(restored)])){
    const r = Number(removed[k]) || 0;
    const s = Number(restored[k]) || 0;
    if(s > r) outRestored[k] = s;
    else if(r > s) outRemoved[k] = r;
    else if(r) outRemoved[k] = r;
    else if(s) outRestored[k] = s;
  }
  return { removed: outRemoved, restored: outRestored };
}

function mergeData(local, cloud){
  cloud = cloud || {};
  // Writing templates (writing) are an official shared question set and are not synced; during merge, forcibly ignore the cloud version and always use the local default templates.
  // Speaking bank (speaking) [now included in sync]: don't delete it here; at the end of the function, bidirectionally merge answers by id (see _mergeSpeaking below).
  cloud = Object.assign({}, cloud);
  delete cloud.writing;
  const out = Object.assign({}, local);
  const deleted = new Set([...(local.deletedIds||[]), ...(cloud.deletedIds||[])]);
  // Reverse tombstone for words "added back": deleted \ revived (see the clearWordTombstone note)
  const revivedWords = new Set([...(local.revivedIds||[]), ...(cloud.revivedIds||[])]);
  revivedWords.forEach(k => deleted.delete(k));
  const deletedWrong = new Set([...(local.deletedWrongKeys||[]), ...(cloud.deletedWrongKeys||[])]);  // Mistake-sentence-level tombstone (propagated on merge)
  const delKey = it => (it && it.id != null) ? it.id : (it && it.ts != null) ? it.ts : null;
  let changes = 0;
  const w = _mergeWords(local.words, cloud.words);
  out.words = w.arr.filter(x => !deleted.has('en:'+(String(x.en||'').toLowerCase()))); // Filter words by en
  changes += w.changes;
  // plans: nested structure merged by date (same day items unioned by id, done ORed), after merge filter out deleted items by tombstone
  const pl = _mergePlans(local.plans, cloud.plans, deleted); out.plans = pl.arr; changes += pl.changes;
  // Routes: drafts are kept only locally; current route takes the newer saved time, records unioned by id.
  const rt = _mergeRoute(local.route, cloud.route);
  if(rt.changes){ out.route = rt.data; changes += rt.changes; }
  // checkins: array of date strings, dedupe and union via Set
  const ci = Array.from(new Set([...(local.checkins||[]), ...(cloud.checkins||[])]));
  if(ci.length !== (local.checkins||[]).length){ changes += ci.length - (local.checkins||[]).length; }
  out.checkins = ci;
  // Other object arrays follow the original logic, filtered by tombstone after merge
  for(const f of SYNC_ARRAY_FIELDS){
    /* 2026-10-17: when factory content isn't ready (e.g. local starter corpus hasn't loaded yet), skip merging that field,
       to avoid treating "local empty array" as the user's real state in the merge; the next merge once ready will fill it in naturally. */
    if(typeof HUB_FACTORY !== 'undefined' && !HUB_FACTORY.fieldReady(f)) continue;
    if(Array.isArray(cloud[f])){ const r = _mergeArray(local[f], cloud[f]); out[f] = r.arr.filter(x => !deleted.has(delKey(x))); changes += r.changes; }
  }
  // Apply mistake-sentence-level tombstones: after merging dictationLogs, actually remove mistake sub-items covered by tombstones (including old mistakes brought back by cloud), and drop logs that become empty, keeping data self-consistent
  if(out.dictationLogs && deletedWrong.size){
    out.dictationLogs = out.dictationLogs.map(log => {
      if(!Array.isArray(log.mistakes)) return log;
      log.mistakes = log.mistakes.filter(mm =>
        !deletedWrong.has((log.sourceId||'') + '|' + (mm.right||'').trim().toLowerCase() + '|' + (mm.wrong||'').trim().toLowerCase()));
      return log;
    }).filter(log => (log.mistakes||[]).length > 0);
  }
  // Universal materials: material cards unioned by id; for persona/gaps/answers, take cloud when non-empty (materials have their own deletedIds tombstone; don't stack global filtering on top)
  const mt = _mergeMaterials(local.materials, cloud.materials); out.materials = mt.data; changes += mt.changes;
  // In-progress timer (single source of truth merge): use timerId as the lifecycle anchor
  //   Rules: ended takes priority (either side ended → result ended, preventing the two sides' separate endings from stacking);
  //        in progress with the same timerId → newer heartbeat lastBeat wins (owner renews the lease online, the other side sees the latest);
  //        different timerIds (one side started a new timer, the other has an old one) → prefer the one in progress and not ended; if both in progress, newer lastBeat wins.
  const at = _mergeActiveTimer(local.activeTimer, cloud.activeTimer);
  if(JSON.stringify(at) !== JSON.stringify(local.activeTimer || null)){ out.activeTimer = at; changes++; }
  // Settings whitelist: field-level "newer wins" — compare the local and cloud _fieldTs timestamps, take the side saved later.
  // Fixes the classic bug: a sync field just filled in locally (e.g. pronunciation score) gets overwritten by an old cloud value pulled in by the 10-second poll ("go to another module, come back, and the setting is gone").
  // Note: relayToken (AI Key) has been completely excluded from sync since design/62 (stripped on upload + stripped server-side + not in the whitelist below),
  //     it's stored locally only and recovered via the CREDS_KEY credential mirror as a fallback; the field-level merge here has nothing to do with it.
  // When the timestamp is missing, fall back to the old logic: cloud non-empty and different → take cloud (compatible with early cloud data without _fieldTs).
  const ls = local.settings || {}; const cs = cloud.settings || {};
  out.settings = Object.assign({}, ls);
  const lTs = ls._fieldTs || {}; const cTs = cs._fieldTs || {};
  out.settings._fieldTs = Object.assign({}, lTs);
  // Empty-value check: null/undefined/empty string/empty array/empty object count as "not filled"; an unfilled value never overwrites a filled value on the other side.
  // This is the key defense against the "Key wiped clean within minutes" death loop: even with a newer timestamp, an empty cloud value never wipes out a locally filled Key/score.
  const _isEmpty = v => v == null || v === '' ||
    (Array.isArray(v) && v.length === 0) ||
    (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0);
  // targets all zeros = semantically "not set" (the default is all zeros, and saving the form blank yields all zeros):
  // Never let "local timestamp is newer" override the real cloud value, or target scores are guaranteed to be lost when logging in on another device (reported by Zhizhi 9/6, reproduced in S2).
  const _fieldEmpty = (f, v) => {
    if(_isEmpty(v)) return true;
    if(f === 'targets' && v && typeof v === 'object' && !Array.isArray(v)){
      const ks = Object.keys(v);
      return ks.length === 0 || ks.every(k => !_num(v[k]));   // All zeros / all empty
    }
    return false;
  };
  for(const f of SYNC_SETTINGS_FIELDS){
    const lEmpty = _fieldEmpty(f, ls[f]);
    const cEmpty = _fieldEmpty(f, cs[f]);
    const cl = (lTs[f] != null) ? lTs[f] : 0;
    const cc = (cTs[f] != null) ? cTs[f] : 0;
    if(cEmpty) continue;                       // Cloud not filled: never overwrite local (regardless of whether local is filled)
    if(lEmpty){                                 // Locally cleared, cloud has a value: restore only if the cloud clear time is later
      if(cc > cl){
        out.settings[f] = cs[f]; out.settings._fieldTs[f] = cc; changes++;
      }
      continue;
    }
    // Both filled: newer wins; equal timestamps take cloud (preserves restore capability); count as a merge application only when values actually differ
    if(cc > cl){ out.settings[f] = cs[f]; out.settings._fieldTs[f] = cc; changes++; }
    else if(cl > cc){ /* Local newer: keep local, no action needed */ }
    else if(JSON.stringify(cs[f]) !== JSON.stringify(ls[f])){ out.settings[f] = cs[f]; out.settings._fieldTs[f] = cc; changes++; }
  }
  // Speaking bank (speaking) bidirectionally merged by id: build the bank on the official SPEAKING_BANK baseline (question count follows the actual array),
  // For answers/practice records of the same id on local and cloud, take the "newer side" (judged by _lastSaved timestamp or non-empty content); question stems always use the official ones.
  // This restores linked-question answers across devices without reviving an early dirty bank into 100+ questions (mergeSpeakingKeepAnswers already guarantees non-official questions are discarded).
  if(Array.isArray(cloud.speaking) || Array.isArray(local.speaking)){
    /* 🔴 DATA-1 (10-26): if the speaking bank isn't ready, **skip the speaking merge**.
       Why it must skip: after the bank moved to js/data-static.js, local speaking on an unready page may be empty;
       treating it as "the user's real state" in the merge computes an empty array → out.speaking=[] → the subsequent upload clears the cloud bank.
       Skipping = this round leaves speaking as-is locally (that local copy is already the full bank + answers),
       and the next merge after the bank is ready (speaking.html imports it directly / other pages pull it via loadStatic) fills in naturally. */
    if(typeof HUB_FACTORY === 'undefined' || HUB_FACTORY.fieldReady('speaking')){
      const ms = _mergeSpeaking(local.speaking, cloud.speaking);
      out.speaking = ms.arr;
      changes += ms.changes;
    }
  }
  out.deletedIds = Array.from(deleted);
  out.revivedIds = Array.from(revivedWords);   // Reverse tombstones propagate with the merge (union, same convention as deletedIds)
  out.deletedWrongKeys = Array.from(deletedWrong);   // Mistake-sentence-level tombstones propagate with the merge
  {
    const wt = _mergeWrongTombstones(local, cloud);
    out.wrongRemoved = wt.removed;
    out.wrongRestored = wt.restored;
  }
  // 10/3 AI sparring long-term memory coachMem: union across devices by text (keep newer t for the same text), sorted ascending by time, cap 40.
  // Don't use the settings field-level "whole newer set wins" — union is what keeps facts appended on each side from being lost (e02adc05 iron rule: new fields must be registered here, or the cloud copy is discarded wholesale).
  if(Array.isArray(cloud.coachMem)){
    const _normMem = x => (x && typeof x.text === 'string' && x.text.trim())
      ? { t: Number(x.t) || 0, text: String(x.text).trim().slice(0, 80) } : null;
    const _lm = (local.coachMem || []).map(_normMem).filter(Boolean);
    const _cm = (cloud.coachMem || []).map(_normMem).filter(Boolean);
    const _by = new Map();
    _lm.concat(_cm).forEach(x => { const ex = _by.get(x.text); if(!ex || x.t > ex.t) _by.set(x.text, x); });
    const _merged = Array.from(_by.values()).sort((a, b) => a.t - b.t).slice(-40);
    if(JSON.stringify(_merged) !== JSON.stringify(_lm)){ out.coachMem = _merged; changes++; }
  }
  // Today's vocabulary session (dailySession): merged across devices, to stop an old/empty cloud session from overwriting newer local progress.
  // 10/1: logic extracted to _mergeWbSession (the official word bank's obank session shares the same set), behavior preserved verbatim.
  const _msess = _mergeWbSession(local.dailySession, cloud.dailySession);
  if(_msess.changed && JSON.stringify(_msess.v) !== JSON.stringify(local.dailySession || null)){
    out.dailySession = _msess.v; changes++;
  }
  // Today's vocabulary progress merged across devices (fix: practiced 50 on web, but mobile still showed 0 for "practiced today")
  // wordSeenToday / wordPracticedToday: for the same day, union the unique word sets (the set length is the displayed value); wordDayStats: take max per day
  {
    const _tk = todayKey();
    // ⭐ 9/26 fix: wordPracticedToday (added 9/25 as "count one per answer", i.e. the home/vocabulary page's "studied today")
    // Previously it never entered a merge branch, and mergeData's semantics are "fields not explicitly handled always follow local" → the cloud copy
    // was discarded wholesale and local always won → each side stuck with its own number, never converging (measured at the same moment: 26 vs 200, and that was the difference).
    // Extracted into a closure shared by both places, so adding another "today's xxx word set" later doesn't miss it again.
    const _mergeTodayWordSet = (key) => {
      const lt = local[key], ct = cloud[key];
      let merged = null;
      if(lt && ct){
        if(lt.date === _tk && ct.date === _tk){
          merged = { date: _tk, words: Array.from(new Set([...(lt.words || []), ...(ct.words || [])])) };
        } else if(lt.date === _tk){ merged = lt; }
        else if(ct.date === _tk){ merged = ct; }
      } else if(lt || ct){
        const _only = lt || ct;
        merged = (_only.date === _tk) ? _only : null;   // Old records from other days are not backfilled (local resets them on the next getTodaySeen call)
      }
      if(merged && JSON.stringify(merged) !== JSON.stringify(local[key] || null)){
        out[key] = merged; changes++;
      }
    };
    _mergeTodayWordSet('wordSeenToday');
    _mergeTodayWordSet('wordPracticedToday');
    /* Today's wrong words dailyWrong = { [dateKey]: [en] }: likewise never entered a merge branch
       (added 9/26) — words answered wrong today on the other end never appeared in "today's wrong words / re-practice".
       Union unique values per day by key; don't write empty dates, to avoid stuffing empty objects into cloud. */
    {
      const lw = (local.dailyWrong && typeof local.dailyWrong === 'object') ? local.dailyWrong : {};
      const cw = (cloud.dailyWrong && typeof cloud.dailyWrong === 'object') ? cloud.dailyWrong : {};
      const _mergedWrong = {};
      for(const k of new Set([...Object.keys(lw), ...Object.keys(cw)])){
        const u = Array.from(new Set([...(lw[k] || []), ...(cw[k] || [])]));
        const kept = u.filter(en => !out.wrongRemoved['custom|' + String(en).trim().toLowerCase()]);
        if(kept.length) _mergedWrong[k] = kept;
      }
      if(JSON.stringify(_mergedWrong) !== JSON.stringify(lw)){ out.dailyWrong = _mergedWrong; changes++; }
    }
    const lds = local.wordDayStats || {}, cds = cloud.wordDayStats || {};
    const _allKeys = new Set([...Object.keys(lds), ...Object.keys(cds)]);
    const _mergedStats = {};
    for(const _k of _allKeys){
      const _a = lds[_k] || { totalWords:0, totalMs:0, sessions:0 };
      const _b = cds[_k] || { totalWords:0, totalMs:0, sessions:0 };
      // Key: use max, not sum — the cloud already includes the local contribution from the last upload; summing on a repeat sync would add the local part again and inflate the value;
      // max is idempotent (max(max(a,b),a)=max(a,b)), never accumulates twice, converging across devices to "the single device's daily maximum".
      // The main "practiced today" number goes through the wordSeenToday union (already correct); here dayStats is secondary detail, so max is safest.
      _mergedStats[_k] = {
        totalWords: Math.max(_a.totalWords || 0, _b.totalWords || 0),
        totalMs: Math.max(_a.totalMs || 0, _b.totalMs || 0),
        sessions: Math.max(_a.sessions || 0, _b.sessions || 0)
      };
    }
    if(JSON.stringify(_mergedStats) !== JSON.stringify(local.wordDayStats || {})){
      out.wordDayStats = _mergedStats; changes++;
    }
  }
  /* ── Official word bank progress cloud sync (10/1 she approved "vocabulary progress joins cloud sync", Task #25) ──
     DATA.obank = { [bankId]: { prog, session, seen, practiced } } mirrors an independent
     localStorage in wordbank.js (ielts_hub_obank_v1). Only the four progress items sync; the word bank itself (static json / wrong / dayStats)
     never goes to the cloud. Merge conventions:
     - prog: per word, take the side with the later (lastPracticeAt || ts) (same source as _mergeWords design/84 "last practitioner wins";
       resetting progress on the bank page stamps a new ts baseline on every word → the reset can't be revived by the other end's old progress);
       the same instant is treated as the same action already synced, and identical content doesn't count as a change (idempotent).
     - seen / practiced: {date,words} union unique values for the same day, take the later day for different days (same idea as wordSeenToday).
     - session: _mergeWbSession (same convention as dailySession). */
  {
    const lob = (local.obank && typeof local.obank === 'object') ? local.obank : {};
    const cob = (cloud.obank && typeof cloud.obank === 'object') ? cloud.obank : {};
    if(Object.keys(lob).length || Object.keys(cob).length){
      const _pk = p => (Number(p && (p.lastPracticeAt || p.ts)) || 0);
      const _daySet = (l, c) => {
        if(l && c) return (l.date === c.date)
          ? { date: l.date, words: Array.from(new Set([...(l.words || []), ...(c.words || [])])) }
          : ((String(l.date || '') >= String(c.date || '')) ? l : c);
        return l || c || { date: '', words: [] };
      };
      const _obOut = {};
      let _obCh = 0;
      const _bankIds = Array.from(new Set([...Object.keys(lob), ...Object.keys(cob)]));
      for(const bid of _bankIds){
        const lb = (lob[bid] && typeof lob[bid] === 'object') ? lob[bid] : {};
        const cb = (cob[bid] && typeof cob[bid] === 'object') ? cob[bid] : {};
        const lp = (lb.prog && typeof lb.prog === 'object') ? lb.prog : {};
        const cp = (cb.prog && typeof cb.prog === 'object') ? cb.prog : {};
        const mp = Object.assign({}, cp);   // Start from the cloud copy: cloud-only words are naturally preserved
        for(const k in lp){
          if(!Object.prototype.hasOwnProperty.call(lp, k)) continue;
          const a = lp[k], b = mp[k];
          if(!b || typeof b !== 'object'){ mp[k] = a; _obCh++; continue; }   // Local-only word entries
          const ka = _pk(a), kb = _pk(b);
          if(ka > kb){ mp[k] = a; _obCh++; }   // Practiced later locally: local wins (including regressions caused by wrong answers)
        }
        const _s = _daySet(lb.seen, cb.seen);
        const _pr = _daySet(lb.practiced, cb.practiced);
        const _sess = _mergeWbSession(lb.session || null, cb.session || null);
        const mb = { prog: mp, seen: _s, practiced: _pr, session: _sess.v };
        if(JSON.stringify(_s) !== JSON.stringify(lb.seen || null)) _obCh++;
        if(JSON.stringify(_pr) !== JSON.stringify(lb.practiced || null)) _obCh++;
        if(_sess.changed) _obCh++;
        _obOut[bid] = mb;
      }
      // Final gate: if the merge result is exactly identical to local, don't write (avoids self-echo noise and needless PUTs)
      if(JSON.stringify(_obOut) !== JSON.stringify(lob)){ out.obank = _obOut; changes += _obCh; }
    }
  }
  /* patternDrill cross-device merge (established 2026-09-09; narrowed after the old engine went offline on 10-22).
     ⚠️ Be sure to distinguish field ownership (checked one by one on 10-22 when she asked to delete the old "sentence challenge" engine):
       · Still in use → this block keeps only these two:
         - sentences.status / sentences.replay → written by the "sentence practice" sentence-drill.js (she uses it daily)
         - weakness → written by scene challenge scene-drill.js (weakness bar from wrong answers)
       · Old-engine-only, already taken offline together with js/pattern-drill.js → items (auto-imported sentences),
         custom (my sentence bank; sentences.custom has been forcibly cleared since 10/1), mockSynced (mock-exam sync dedupe).
         The merge branches for these three were deleted along with the old engine; **existing data is not proactively cleared** (no deletion logic is written,
         it stays in the user's DATA unread and unwritten, carried along as-is by cloud sync, to avoid touching data that shouldn't be touched). */
  if(cloud.patternDrill && typeof cloud.patternDrill === 'object'){
    let _pdCh = 0;
    const _pdOut = Object.assign({}, local.patternDrill || {});
    /* design/16: sentence page progress patternDrill.sentences = { status: { [sentence id]: {st, ts} } } —
       newer ts wins (when both ends have state for the same id, take the one with larger ts; if only one side has it, take that side), idempotent, not additive.
       design/17: sentences.replay = { [catId]: ts } (markers that concatenation verification was done) uses the same newer-ts-wins rule. */
    const _lss = (local.patternDrill && local.patternDrill.sentences && local.patternDrill.sentences.status) || {};
    const _css = (cloud.patternDrill && cloud.patternDrill.sentences && cloud.patternDrill.sentences.status) || {};
    const _mss = {};
    Array.from(new Set([...Object.keys(_lss), ...Object.keys(_css)])).forEach(id => {
      const a = _lss[id], b = _css[id];
      if(a && b) _mss[id] = ((Number(b.ts) || 0) > (Number(a.ts) || 0)) ? b : a;
      else _mss[id] = a || b;
    });
    const _lsr = (local.patternDrill && local.patternDrill.sentences && local.patternDrill.sentences.replay) || {};
    const _csr = (cloud.patternDrill && cloud.patternDrill.sentences && cloud.patternDrill.sentences.replay) || {};
    const _msr = {};
    Array.from(new Set([...Object.keys(_lsr), ...Object.keys(_csr)])).forEach(id => {
      const a = _lsr[id], b = _csr[id];
      _msr[id] = (a && b) ? Math.max(Number(a) || 0, Number(b) || 0) : (a || b);
    });
    /* 10/1 she approved: the entire "my grammar mistakes" module was retired (diagnosis capture button + practice grouping + all data reads/writes deleted).
       sentences.custom no longer participates in merging, and is forcibly cleared on merge — existing local and cloud mistakes are washed out together on the next sync.
       (On 10-22 the old engine was further deleted wholesale; this cleanup rule remains: what it clears is sentences.custom) */
    const _hadCustom = ((local.patternDrill && local.patternDrill.sentences && local.patternDrill.sentences.custom) || []).length;
    if(JSON.stringify(_mss) !== JSON.stringify(_lss) || JSON.stringify(_msr) !== JSON.stringify(_lsr)
       || _hadCustom){
      _pdOut.sentences = Object.assign({}, (local.patternDrill && local.patternDrill.sentences) || {},
        { status: _mss, replay: _msr, custom: [] });
      _pdCh++;
    }
    /* weakness (design/07 §5.4): merge by focus; wrongCount takes max not sum (idempotent — the cloud already includes the local
       contribution from the last upload, summing on repeat syncs inflates it repeatedly), lastWrongAt takes the newer one. */
    const _lw = (local.patternDrill && local.patternDrill.weakness) || {};
    const _cw = (cloud.patternDrill && cloud.patternDrill.weakness) || {};
    const _mw = {};
    let _wCh = 0;
    Array.from(new Set([...Object.keys(_lw), ...Object.keys(_cw)])).forEach(k => {
      const a = _lw[k] || {}, b = _cw[k] || {};
      const wc = Math.max(Number(a.wrongCount) || 0, Number(b.wrongCount) || 0);
      const lwa = String(a.lastWrongAt || '') >= String(b.lastWrongAt || '') ? (a.lastWrongAt || '') : (b.lastWrongAt || '');
      const md = _sdMergeDaily(a.daily, b.daily);
      _mw[k] = { wrongCount: wc, lastWrongAt: lwa, daily: md };
      if((Number(a.wrongCount) || 0) !== wc || String(a.lastWrongAt || '') !== lwa) _wCh++;
      // daily converges across devices: if either side differs from the merge result → count a change and upload; otherwise the next sync would still be inconsistent
      if(JSON.stringify(md) !== JSON.stringify(a.daily || {}) || JSON.stringify(md) !== JSON.stringify(b.daily || {})) _wCh++;
    });
    if(Object.keys(_lw).length !== Object.keys(_mw).length) _wCh++;
    if(_wCh){ _pdOut.weakness = _mw; _pdCh += _wCh; }
    if(_pdCh){ out.patternDrill = _pdOut; changes += _pdCh; }
  }
  /* design/19: material set config materialSets = { active, topic, enabled, sets:{ [setId]:{topics:[...]} }, updatedAt }
     Rules (same idea as patternDrill.sentences, idempotent and not additive):
     ① overall, newer updatedAt wins; ② sets merged id by id (for the same id, the inner topics are also merged id by id:
        take the larger lastPracticedAt, union slots "the latter fills gaps"); ③ built-in sets (builtin) are always seeded from local JSON,
        merging only fills in lastPracticedAt, so an old cloud snapshot can't revert local built-in sets to an older version. */
  if(cloud.materialSets && typeof cloud.materialSets === 'object'){
    const _lm = (local.materialSets && typeof local.materialSets === 'object') ? local.materialSets : {};
    const _cm = cloud.materialSets;
    const _lTs = Number(_lm.updatedAt) || 0, _cTs = Number(_cm.updatedAt) || 0;
    const _win = (_cTs > _lTs) ? _cm : _lm, _lose = (_cTs > _lTs) ? _lm : _cm;
    const _sets = Object.assign({}, (_win.sets || {}));
    Object.keys(_lose.sets || {}).forEach(k => {
      const a = _sets[k], b = _lose.sets[k];
      if(!b || typeof b !== 'object') return;
      if(!a){ _sets[k] = b; return; }
      const map = new Map();
      [...(a.topics || []), ...(b.topics || [])].forEach(t => {
        if(!t || t.id == null) return;
        const ex = map.get(t.id);
        if(!ex){ map.set(t.id, t); return; }
        map.set(t.id, Object.assign({}, ex, t, {
          slots: Object.assign({}, (ex.slots || {}), (t.slots || {})),
          lastPracticedAt: Math.max(Number(ex.lastPracticedAt) || 0, Number(t.lastPracticedAt) || 0)
        }));
      });
      _sets[k] = Object.assign({}, a, b, { topics: Array.from(map.values()),
        updatedAt: Math.max(Number(a.updatedAt) || 0, Number(b.updatedAt) || 0) });
    });
    const _act = [(_win.active), (_lose.active)].find(x => x && _sets[x]) || Object.keys(_sets)[0] || 'builtin_demo';
    const _outMs = {
      active: _act,
      topic: _win.topic || _lose.topic || '',
      enabled: (typeof _win.enabled === 'boolean') ? _win.enabled : true,
      sets: _sets,
      updatedAt: Math.max(_lTs, _cTs)
    };
    if(JSON.stringify(_outMs) !== JSON.stringify(_lm)){ out.materialSets = _outMs; changes++; }
  }
  // After merge, mirror account credentials to the isolated key (cloud may bring/update Key/account/pronunciation score — be sure to persist the mirror)
  if(typeof saveCredsMirror === 'function') saveCredsMirror();
  return { data: out, changes };
}

/* Nested plans merge: outer level by date, inner items unioned by id, done conflict resolves to true */
/* design/84 task sync fix (9/22):
   ① Same-id item: both sides have updatedAt (milliseconds, stamped uniformly by the plans.js write point on check/uncheck/rename/add) → newer whole item wins,
      fixing two hard flaws of one-way merging: "checked can only become true and never go back to false" and "edited task names don't sync";
      if either side lacks updatedAt (old data) → fall back to the old convention (done one-way OR, text untouched), ensuring old snapshots transition smoothly.
   ② Within the same date, dedupe normalized text + merge by fromId: duplicate entries produced when two devices each "auto-continue" on the same day (each issuing a new uid), each fillDay,
      or each AI-schedule, are deduped at merge time by fromId (the source id of the continuation) or normalized text, keeping the one with newer updatedAt. */
function _mergePlans(local, cloud, deleted){
  local = Array.isArray(local) ? local : []; cloud = Array.isArray(cloud) ? cloud : [];
  const byDate = new Map(); let changes = 0;
  // 9/25 fix: two local objects for the same day no longer "the latter swallows the former whole" — previously byDate.set overwrote the earlier write with the later one,
  // which discarded the earlier object shell and all (possibly containing items the user just checked). Now items are merged into the earlier object (deduped by id).
  local.forEach(p => {
    if(!p || !p.date) return;
    const ex = byDate.get(p.date);
    if(!ex){ byDate.set(p.date, p); return; }
    const seenIds = new Set((ex.items || []).map(i => i && i.id));
    (p.items || []).forEach(it => {
      if(!it || it.id == null || seenIds.has(it.id)) return;
      ex.items.push(it); seenIds.add(it.id); changes++;
    });
  });
  cloud.forEach(p => {
    const ex = byDate.get(p.date);
    if(!ex){ byDate.set(p.date, p); changes++; return; }
    const seen = new Set(ex.items.map(i => i.id));
    (p.items||[]).forEach(it => {
      if(!it || it.id == null) return;
      if(!seen.has(it.id)){ ex.items.push(it); seen.add(it.id); changes++; return; }
      const mine = ex.items.find(i => i.id === it.id);
      const mt = Number(mine.updatedAt) || 0, ct = Number(it.updatedAt) || 0;
      if(mt && ct){
        // Both have timestamps: newer whole item wins (all fields including done/text/updatedAt); equal = same action already synced, no change (idempotent)
        if(ct > mt){ ex.items[ex.items.indexOf(mine)] = it; changes++; }
      } else if(!mt && ct){
        // 9/25 fix: when local has checked items but the entry has no timestamp (old data / checked from an older home page), it must never be wiped out by the cloud's "unchecked version" —
        // Checking is a user action, progress never regresses due to a merge; other fields still follow cloud (updated by the other end).
        if(!(mine.done && !it.done)){
          ex.items[ex.items.indexOf(mine)] = it;       // Cloud only: cloud is the updated client, it wins
          changes++;
        }
      } else if(!mt && !ct){
        // Both are old data (never touched by the new write point): fall back to the old convention (done one-way OR, text untouched)
        if(it.done && !mine.done){ mine.done = true; changes++; }
      }
      // mt && !ct: local only → local wins, no change
    });
  });
  for(const p of byDate.values()){
    if(p.items && deleted){ p.items = p.items.filter(it => !deleted.has(it.id)); }
    if(Array.isArray(p.items) && p.items.length > 1){
      const seen = new Map(); const kept = []; let deduped = false;
      p.items.forEach(it => {
        if(!it) return;
        // 9/23 she decided: she wants to repeat same-named tasks on purpose (two "Listening Part 2" entries on the same day), text dedupe would
        // swallow duplicate entries added manually/by AI during cross-device sync → remove text dedupe, keep only fromId dedupe —
        // 9/25 fix: the fromId dedupe key no longer includes the done state. The old "f:id+d/o split keys" let two copies from the same source
        // coexist permanently once check states diverged (one on each side, growing with every merge); now converges to a single entry,
        // newer updatedAt wins; on a tie, checked state takes priority (progress never regresses).
        const k1 = (it.fromId != null) ? 'f:' + it.fromId : null;
        const hit = (k1 && seen.has(k1)) ? seen.get(k1) : null;
        if(hit){
          deduped = true;
          const ht = Number(hit.updatedAt) || 0, nt = Number(it.updatedAt) || 0;
          if(nt > ht || (nt === ht && it.done && !hit.done)){ kept[kept.indexOf(hit)] = it; seen.set(k1, it); }
          return;
        }
        kept.push(it);
        if(k1) seen.set(k1, it);
      });
      if(deduped){ p.items = kept; changes++; }
    }
  }
  return { arr: Array.from(byDate.values()), changes };
}

/* Universal materials merge: material cards deduped and unioned by id (same id keeps local), deleted ids (deletedIds tombstones) filtered out so deletions propagate across syncs;
   persona/gaps/answers take cloud when non-empty. Old cards without an id get a stable hash id in place, so tombstones and dedupe work.
   If either side has regenerated (materialsEpoch updated), replace the other side's materials wholesale with the newer side's, to avoid old cards being unioned back in as duplicates */
function _mergeMaterials(local, cloud){
  local = local || {}; cloud = cloud || {};
  const le = _num(local.materialsEpoch), ce = _num(cloud.materialsEpoch);
  if(le || ce){
    // Regeneration takes priority: replace wholesale with the newer batch, old materials are no longer unioned in
    const winner = (le >= ce) ? local : cloud;
    const deleted = new Set([...(local.deletedIds||[]), ...(cloud.deletedIds||[])]);
    const data = (winner.materials||[]).filter(m => m && m.id != null && !deleted.has(m.id));
    const out = Object.assign({}, winner);
    out.materials = data;
    out.deletedIds = Array.from(deleted);
    if(cloud.persona && JSON.stringify(cloud.persona) !== JSON.stringify(local.persona)) out.persona = cloud.persona;
    if(Array.isArray(cloud.gaps) && cloud.gaps.length && JSON.stringify(cloud.gaps) !== JSON.stringify(local.gaps)) out.gaps = cloud.gaps;
    out.answers = Object.assign({}, cloud.answers||{}, local.answers||{});   // Local answers take priority, so an old cloud snapshot can't overwrite content the user just changed
    _mergeDetailBitsInto(local, cloud, out);   // v7.2: detail bits library unioned across devices (fragments survive epoch regeneration)
    const pin = _unionPins(local.materials, cloud.materials, out.materials);
    out.materials = pin.data;
    const changes = Math.max(0, data.length - (local.materials||[]).length) + pin.changes;
    return { data: out, changes };
  }
  // Old data (no epoch): keep the original dedupe-by-id union logic
  const out = Object.assign({}, local);
  const ensureId = m => { if(m && m.id == null){ try{ m.id = 'h' + hashStr(JSON.stringify(m)); }catch(_){ m.id = 'h' + Math.random().toString(36).slice(2,9); } } };
  (local.materials||[]).forEach(ensureId);
  (cloud.materials||[]).forEach(ensureId);
  const deleted = new Set([...(local.deletedIds||[]), ...(cloud.deletedIds||[])]);
  const map = new Map();
  const add = m => { if(!m || m.id == null) return; if(deleted.has(m.id)) return; if(!map.has(m.id)) map.set(m.id, m); };
  (local.materials||[]).forEach(add);
  (cloud.materials||[]).forEach(add);
  out.materials = Array.from(map.values());
  out.deletedIds = Array.from(deleted);
  if(cloud.persona && JSON.stringify(cloud.persona) !== JSON.stringify(local.persona)){ out.persona = cloud.persona; }
  if(Array.isArray(cloud.gaps) && cloud.gaps.length && JSON.stringify(cloud.gaps) !== JSON.stringify(local.gaps)){ out.gaps = cloud.gaps; }
  // Local answers take priority (aligned with the epoch branch above): an old cloud snapshot shouldn't overwrite content the user just changed locally
  out.answers = Object.assign({}, cloud.answers||{}, local.answers||{});
  _mergeDetailBitsInto(local, cloud, out);   // v7.2: detail bits library unioned across devices
  const pin = _unionPins(local.materials, cloud.materials, out.materials);
  out.materials = pin.data;
  const changes = Math.max(0, out.materials.length - (local.materials||[]).length) + pin.changes;
  return { data: out, changes };
}
/* PIN-SYNC-1118 (11-18): pinning (pinned) is her "most familiar" marker and must propagate across devices in the same direction.
   Old convention always kept local for the same id → a card pinned on another device was silently overwritten on pull by the local same-id card without a pin,
   showing up as "pinned state doesn't sync to cloud". Changed here to union by id: pinned on either side means pinned, and pinned cards are moved to the front
   (consistent with js/materials.js's reordering on pin: filter(pinned).concat(rest));
   changes only increments +1 when "pin state really changed / order really changed", so every poll doesn't report a merge. */
function _unionPins(localList, cloudList, data){
  const pinnedById = new Map();
  [localList, cloudList].forEach(list => (list||[]).forEach(m => {
    if(!m || m.id == null) return;
    pinnedById.set(m.id, !!pinnedById.get(m.id) || m.pinned === true);
  }));
  let n = 0;
  const arr = data || [];
  arr.forEach(m => {
    if(!m || m.id == null) return;
    const want = pinnedById.get(m.id) === true;
    if((m.pinned === true) !== want){ m.pinned = want; n++; }
  });
  const ordered = arr.filter(m => m && m.pinned === true).concat(arr.filter(m => !m || m.pinned !== true));
  if(ordered.some((m, i) => m !== arr[i])) n++;   // Moving pinned cards to the front is itself a user-visible change
  return { data: ordered, changes: n };
}
/* v7.2 detail bits library (DATA.materials.detailBits) cross-device merge: union by id (content hash when no id),
   newer ts wins for the same id; when one side is missing, union in the other as usual — details she added / AI helped add aren't lost due to regeneration or device switching */
function _mergeDetailBitsInto(local, cloud, out){
  const dbL = Array.isArray(local.detailBits) ? local.detailBits : [];
  const dbC = Array.isArray(cloud.detailBits) ? cloud.detailBits : [];
  if(!dbL.length && !dbC.length) return;
  const map = new Map();
  const put = b => {
    if(!b || (!String(b.en||'').trim() && !String(b.zh||'').trim())) return;
    const k = b.id || ('t' + hashStr(String(b.en||'').trim() + '|' + String(b.zh||'').trim()));
    const prev = map.get(k);
    if(!prev || _num(b.ts) >= _num(prev.ts)) map.set(k, b);
  };
  dbL.forEach(put); dbC.forEach(put);
  out.detailBits = Array.from(map.values());
}
/* Defensive cleanup of category names: strip parenthetical suffixes like "(xxx)" (fullwidth or halfwidth) (e.g. "Argument type (top priority)" → "Argument type").
   Moved up to common.js: pages that don't import writing.js (e.g. the mistake notebook, which after T-015 is only an adjunct module of the writing page)
   also need it, to avoid a ReferenceError interrupting whole-page rendering. */
function cleanCatName(c){
  if(!c) return c;
  return c.replace(/[（(][^）)]*[）)]/g, '').trim();
}
/* Stable short hash (used to assign an id to old material cards without one; identical content → same id, auto-deduped) */
function hashStr(s){ let h = 0; s = String(s||''); for(let i=0;i<s.length;i++){ h = (h*31 + s.charCodeAt(i)) | 0; } return (h >>> 0).toString(36); }
/* Single-source-of-truth merge for in-progress timers: timerId is the lifecycle anchor, to eliminate "both ends timing at once + double-count on end".
   Inputs a/b are {timerId, ownerDevice, startTs, ..., lastBeat, ended} or null.
   Rules:
     1) Either side ended with a timerId → result marked ended (same timerId takes priority; an ended without timerId is used only when the other side is also empty/ended),
        ensuring that after "one side ended", the other side's merge yields ended, clearing local active state with no more lease renewal/resumption/second persistence.
     2) Both in progress with the same timerId (neither ended) → newer lastBeat wins (the owner's lease renewal is always the fresher truth).
     3) Different timerIds on the two sides (one started new, the other has an old timer) → if both in progress take the newer lastBeat; if one is ended take the not-ended side.
     4) If only one side has a value, take it directly; if both are empty return null. */
function _mergeActiveTimer(a, b){
  const na = a || null, nb = b || null;
  const aEnded = !!(na && na.ended), bEnded = !!(nb && nb.ended);
  const aId = na && na.timerId, bId = nb && nb.timerId;
  // Rule 1: ended takes priority
  if(aEnded && bEnded) return { timerId: (aId||bId||null), ended: true, updatedAt: Math.max(_num(na.updatedAt), _num(nb.updatedAt)) };
  if(aEnded){ // a has ended; if b is in progress with the same timerId, still judge ended (that timer run has been wrapped up)
    return { timerId: (aId || bId || null), ended: true, updatedAt: _num(na.updatedAt) || _num(nb.updatedAt) };
  }
  if(bEnded){
    return { timerId: (bId || aId || null), ended: true, updatedAt: _num(nb.updatedAt) || _num(na.updatedAt) };
  }
  // Neither side is ended
  if(na && nb){
    if(aId && bId && aId === bId) return (_num(nb.lastBeat) >= _num(na.lastBeat)) ? nb : na;  // Rule 2
    return (_num(nb.lastBeat) >= _num(na.lastBeat)) ? nb : na;                                  // Rule 3 (newer lastBeat wins)
  }
  return na || nb;   // Rule 4
}
