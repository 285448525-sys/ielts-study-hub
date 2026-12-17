/* ==SPLIT-BANNER== This file is block 5 of the shared shell js/common.js (split by function on 2026-10-19; code byte-for-byte unchanged).*/
/* ==SPLIT-BANNER== Cloud polling / download / delete + score table and account validation + sync panel */
/* ==SPLIT-BANNER== ⚠️ After changing any common-*.js, the ?v= values for this <script> group across all 20 pages must be bumped together; tool: scripts/bump-assets.cjs */
/* Merge-pull from the cloud (replaces full overwrite). With silent=true, only notify when there is an update; used for automatic pulls */
/* ⭐ 9/30 polling switched to a "cheap probe" instead of a "full download":
 * The server added a meta shadow key (~200B: ts / bytes / hash). Polling asks meta first,
 * and if the hash is unchanged it returns immediately — no moving the 1.7MB, no mergeData, no UI disturbance.
 * Only a real change goes down the original cloudDownload merge path.
 * ⚠️ If the server is still the old version it treats ?meta=1 as a normal GET (returns the whole file) — meta.hash is unavailable → automatically falls back to full download,
 *    functionality is unaffected, we just don't save bandwidth. Takes effect naturally after the upgrade deploy; no switch needed. */
/* Skip if the previous poll hasn't returned yet (after adaptation the densest interval is 3s, and weak networks can stack them up).
   ⚠️ 10/6 fixed a bug I introduced myself: the timer ticks every 3s, but my first version only passed `gap` (3s/20s)
   down as a parameter and **didn't actually use it to throttle** → it still hit the endpoint every 3s while idle, burning read quota for nothing.
   Now it really throttles: check by opt.gap whether "enough time has passed since the last probe", and `force` (manual sync / returning to the foreground) is exempt. */
let _pollInFlight = false, _lastPollAt = 0;
async function cloudPollOnce(opt){
  opt = opt || {};
  if(!DATA.settings.autoSync || !DATA.settings.syncCode) return false;
  if(!authToken()) return false;   // Not logged in / session expired: polling exits silently (the 401 notice comes from manual sync and the upload path)
  if(_pollInFlight) return false;
  if(navBusyGrace()) return false;   // 10/8 navigation priority: yield the probe at the moment of a page switch (see the navBusyGrace comment)
  var gap = opt.gap || 0;
  if(!opt.force && gap && (Date.now() - _lastPollAt) < gap) return false;
  _pollInFlight = true; _lastPollAt = Date.now();
  try{ return await _cloudPollInner(); } finally { _pollInFlight = false; }
}
async function _cloudPollInner(){
  if(!DATA.settings.autoSync || !DATA.settings.syncCode) return false;
  try{
    const [res, meta] = await syncApi('GET', null, '?meta=1');
    if(res.status === 401){ setAuthToken(''); syncSetStatus('登录已过期，请重新登录', 'error'); renderSyncState(); return false; }
    if(res.status === 404){ _maybePublishLocal(true, null); return false; }
    if(!res.ok) return false;
    // If the server is still the old version it doesn't recognize ?meta=1 and returns the whole file: compute the hash locally to dedupe instead of downloading again for nothing
    if(meta && meta.data){
      if(meta.ts) _cloudBaseTs = Number(meta.ts) || _cloudBaseTs;
      const _ch = hashData(meta.data);
      if(_ch === _lastCloudHash || _ch === _lastUploadedCloudHash){ _lastCloudHash = _ch; return true; }
      return await cloudDownload(true);
    }
    if(meta && meta.hash && meta.hash === _lastCloudHash) return true;   // Most common case: zero downloads
    return await cloudDownload(true);
  }catch(e){ return false; }
}
let _pollSoonTimer = null;
function _cloudPollSoon(){
  if(_pollSoonTimer) clearTimeout(_pollSoonTimer);
  _pollSoonTimer = setTimeout(function(){ try{ cloudPollOnce({ force: true }); }catch(e){} }, 250);
}

async function cloudDownload(silent){
  const phone = DATA.settings.syncCode;
  if(!phone){ if(!silent) toast('请先登录（设置 → 云端同步）'); return false; }
  if(!authToken()){ if(!silent) toast('登录已过期，请到「设置 → 云端同步」重新登录'); return false; }
  /* 🔴 AUDIT-D1-2: an empty-data re-upload is in flight / the re-upload marker hasn't been consumed → during this window **any** download must yield.
     Otherwise the upload hasn't landed yet, polling first pulls back the old cloud data and merges it in full → the data she just cleared comes back to life.
     Yielding only postpones, it doesn't discard: once the re-upload finishes (no marker on success, marker re-recorded on failure), the next poll proceeds as usual. */
  if(typeof resetPendingBusy === 'function' && resetPendingBusy()){ if(!silent) syncTipHide(); return false; }
  /* 10/5 14:52: show the "syncing" spinner (what she asked for). ⛔ Show it only on the **first-screen** pull —
     the 12s cloudPollOnce uses the meta probe (200B, fast), so flashing it every time would be jarring. */
  if(!silent) syncTipShow('正在与云端同步…');
  try{
    const [res, data] = await syncApi('GET');
    if(res.status === 404){
      // ⭐ 9/19: cloud has no data but the local device does → publish local data at startup (the old behavior only showed a notice; if both devices only pulled and never pushed, the cloud stayed empty forever)
      _maybePublishLocal(true, null);
      if(!silent) toast('云端没有该账号的数据');
      syncTipHide();   // Also hide the notice on an early 404 return
      return false;
    }
    if(res.status === 503) throw new Error('云端存储未绑定（Cloudflare 后台需绑定 SYNC_KV）');
    if(res.status === 401){
      setAuthToken('');
      throw new Error('登录已过期，请到「设置 → 云端同步」重新登录');
    }
    if(!res.ok) throw new Error('HTTP ' + res.status);
    if(!data || !data.data) throw new Error('返回格式异常');
    if(data.ts) _cloudBaseTs = Number(data.ts) || _cloudBaseTs;   // ⭐ 9/30: record the cloud version and use it as the optimistic-lock baseline on PUT
    // Performance optimization: skip the merge if the cloud content hash is unchanged (saves mergeData plus two full stringify comparisons on every poll,
    // the larger DATA is, the heavier this CPU work — the number-one source of "occasional lag"; single-device users basically don't need 10s real-time freshness)
    const _ch = hashData(data.data);
    /* ⛔ 10/5: all three early-exit paths must hide the notice, otherwise the spinner gets stuck and never disappears.
       (Hide each one explicitly here rather than relying on finally — because the success path wants to "flash Updated",
         and finally would clear it immediately, so the two conflict.) */
    if(_ch === _lastCloudHash){ syncTipHide(); return true; }
    // v7.1 self-echo short-circuit: what we pulled back is exactly what we just uploaded (regular polling after a single-tab upload always hits this)
    // → skip mergeData and skip the "merged" decision. Previously it was treated as a "cloud update", running a full merge and counting one
    // "Merged 0 changes" noisy popup; with multiple tabs / two devices this showed up as "a mysterious merge every few dozen seconds".
    if(_ch === _lastUploadedCloudHash){ _lastCloudHash = _ch; syncTipHide(); return true; }
    const m = mergeData(DATA, data.data);
    // Ultimate safeguard: compare content before and after the merge; only a real change counts as an "update".
    // Scenario: when the local device is ahead of the cloud (vocab streak / better grasp of definitions), _mergeWords counts changes internally every time,
    // but the merged content is identical to local — without comparing content, every pull would pop "merged" + reload, creating an infinite refresh loop.
    const reallyChanged = JSON.stringify(_stripBeat(m.data)) !== JSON.stringify(_stripBeat(DATA));
    if(reallyChanged){
      DATA = m.data; // Merge rather than overwrite: preserve local progress and fold in cloud additions/updates
      refreshSyncStampSnap();   // Rebuild the timestamp snapshot after the merge write-back, so entries that came from the cloud aren't mistakenly stamped as local and uploaded again
      // Key fix: the in-memory pq.queue on the vocab page references objects from the old DATA.words;
      // after the merge DATA.words has been replaced with a new array/copy; if the reference isn't synced, the user keeps answering and mutating the old objects,
      // and the new array saved by hubSave won't include those changes → this shows up as "studied but not counted / To Learn unchanged".
      if(typeof window !== 'undefined' && window.pq && Array.isArray(window.pq.queue) && Array.isArray(DATA.words)){
        window.pq.queue = window.pq.queue.map(oldW => {
          const k = String(oldW.en || '').trim().toLowerCase();
          if(!k) return oldW;
          const newW = DATA.words.find(x => String(x.en || '').trim().toLowerCase() === k);
          return newW || oldW;
        });
      }
      DATA.settings.lastSyncTs = Date.now();
      // Write localStorage directly, bypassing hubSave — avoids "merge cloud data → trigger another upload → the other side pulls it → ping-pong screen churn".
      // Local-only data will be uploaded naturally on the user's next action (hubSave); no need to push it back immediately during the merge.
      try{ localStorage.setItem(HUB_KEY, JSON.stringify(DATA)); }catch(e){}
      // v7.1: background polling (silent) never shows a toast — popups are reserved for manual sync;
      // m.changes===0 means it was only field normalization (e.g. materials getting default structure) with zero content change; even manual sync shouldn't pop 'Merged 0 changes'.
      if(!silent && m.changes > 0) toast('已合并云端 ' + m.changes + ' 处更新');
      document.dispatchEvent(new CustomEvent('hub:data-merged'));
      // ⭐ 9/30: tell other tabs on the same machine "the cloud just changed" so they don't each re-pull the same 1.7MB every few dozen seconds
      if(_syncBC){ try{ _syncBC.postMessage({ t:'poll', id:_tabId }); }catch(e){} }
      // Seamless refresh: after a successful merge, proactively re-render the current page so the user sees changes from the other side without manually refreshing.
      renderAllOnMerge();
      /* SYNC-NOOK-1 (10-27): a successful merge likewise **does not write a persistent green check** (same as the spot in common-sync.js).
         Remove the identity card's "✅ Synced (merged cloud updates)"; the transient "Merged N changes" notice still uses the show/hide logic below. */
      syncSetStatus('', 'ok');
      renderLastSync();
      /* 10/5: after merging, flash "Updated N changes" and then hide it (she asked for clear feedback that the update immediately overwrites).
         ⚠️ If there are changes, use show + timed hide; **no changes / error → hide** — don't show first and then unconditionally hide,
         or the timer is cleared immediately and the "flash" never appears (I made this mistake in the first version; fixed). */
      if(m.changes > 0 && !silent) syncTipShow('已更新 ' + m.changes + ' 处', 1600);
      else syncTipHide();
    } else if(!silent){
      toast('云端没有比本机更新的内容');
    }
    // ⭐ 9/19 startup publish: after the first pull and merge, DATA is already the local ∪ cloud union; if it differs from the cloud, upload the union
    _maybePublishLocal(false, data.data);
    _lastCloudHash = _ch;   // Record the cloud content hash: if the next pull returns the same hash, exit early and skip the merge
    return true;
  }catch(e){
    if(!silent) toast('云端下载失败：' + e.message);
    syncSetStatus('同步失败：' + e.message, 'error');
    renderLastSync();
    syncTipHide();   // Also collapse the notice on failure (otherwise the spinner keeps spinning after an error)
    return false;
  }
}
/* ===== Mock-exam score-estimation infrastructure (moved in from scores.js on 10/1: the home-page sprint card sprint.js also needs it, and home.html doesn't load scores.js) ===== */

var MOCK_TYPES = {
  listening: { name:'听力', icon:'🎧', mode:'accuracy', color:'var(--mock)',
    parts:[ {label:'P1',defaultTotal:10},{label:'P2',defaultTotal:10},
            {label:'P3',defaultTotal:10},{label:'P4',defaultTotal:10} ] },
  reading:   { name:'阅读', icon:'📖', mode:'accuracy', color:'var(--vocab)',
    parts:[ {label:'P1',defaultTotal:13},{label:'P2',defaultTotal:13},{label:'P3',defaultTotal:14} ] },
  speaking:  { name:'口语', icon:'🗣', mode:'score', color:'var(--med)',
    parts:[ {label:'流利度 Fluency',weight:1},{label:'词汇 Lexical',weight:1},{label:'语法 Grammar',weight:1},{label:'发音 Pronunciation',weight:1} ] },
  writing:   { name:'写作', icon:'✏️', mode:'score', color:'var(--warn)',
    parts:[ {label:'Task 1',weight:1},{label:'Task 2',weight:2} ] }, // Task 2 has a higher weight
};

/* Full-paper objective questions (listening/reading) get an approximate band via "correct-answer rate → IELTS band" (recalibrated against the official IDP table on 9/15,
   official whole-band anchors: Listening 5=16/6=23/7=30/8=35; Reading A 5=15/6=23/7=30/8=35).
   If the paper isn't out of 40, scale proportionally before looking up the table; don't estimate below 4 correct answers (roughly under 2.0). */
var BAND_TABLE = {
  reading: [ [39,9],[37,8.5],[35,8],[33,7.5],[30,7],[27,6.5],[23,6],[19,5.5],[15,5],[13,4.5],[10,4],[8,3.5],[6,3],[4,2.5] ],
  listening: [ [39,9],[37,8.5],[35,8],[32,7.5],[30,7],[26,6.5],[23,6],[18,5.5],[16,5],[13,4.5],[11,4],[8,3.5],[6,3],[4,2.5] ],
};

function partIsScore(p){ return typeof p.score === 'number'; }
function partWeight(cfg, label){
  const p = (cfg.parts || []).find(x => x.label === label);
  return (p && typeof p.weight === 'number') ? p.weight : 1;
}
function estimateBand(type, correct, total){
  const tbl = BAND_TABLE[type];
  if(!tbl || !(total > 0)) return null;
  const eq = correct / total * 40;
  if(eq < 4) return null;
  for(const [min, band] of tbl){ if(eq >= min) return band; }
  return null;
}
/* 9/15 full-paper "target correct count": minimum count for the target band + 2 (capped at 40) */
function targetCorrectFor(type, bandTarget){
  const tbl = BAND_TABLE[type];
  const t = Number(bandTarget);
  if(!tbl || !(t > 0)) return null;
  for(let i = 0; i < tbl.length; i++){
    if(tbl[i][1] === t){
      return Math.min(40, tbl[i][0] + 2);
    }
  }
  return null;
}
/* Determine whether this is a full speaking mock-exam record (auto-saved by the speaking page; kept in sync with mock-history.js / mock.js)
   New format: kind==='speaking'; old format: no kind, but has p1 and no parts array */
function isSpeakingMockRec(r){
  return r && (r.kind === 'speaking' || (!Array.isArray(r.parts) && r.p1));
}

/* ===== Login / register / change password / recover (real server-side authentication via /api/auth) ===== */

/* Actions shared after a successful login: store the token, record the account, start sync, pull and merge from the cloud (on 404, publish local data at startup) */
function applyAuthSuccess(acct, token){
  setAuthToken(token);
  DATA.settings.syncCode = acct;
  DATA.settings.autoSync = true;
  hubSave();
  _cloudBaseTs = 0;   // New session, cloud version unknown: it will be re-established after a successful PUT / pull
  initCloudSync();    // Idempotent: skip if already started
  Promise.resolve(cloudDownload(true)).then(function(){
    renderAllOnMerge();
    if(typeof populateSettingsForm === 'function') populateSettingsForm();
  });
  renderSyncState();
}

/* 🔴 Removed on 10/21 (she approved: "email login only; delete all front-end and back-end code for phone-number or username login"):
   This file used to have three functions — authLogin(acct,password) / authRegister(acct,password,inviteCode) / authFinishRegister —
   using the old "phone/username + password" channel (server-side action:'register' was deleted in step).
   Before deleting, callers were checked across the whole repo: the settings page stopped calling them on 10/3 (see the comment in js/settings.js), and the login page has posted on its own since 10/15
   (authApiPost directly inside login.html), so **zero callers in product code** — this was purely dead code removal and doesn't affect any page.
   Email login/registration is all handled inside login.html; change password authChangePassword and logout authLogout remain below. */

/* Change password (while logged in). The session is kept and other devices are unaffected */
async function authChangePassword(oldPassword, newPassword){
  if(!authToken()){ syncSetStatus('登录已过期，请重新登录', 'error'); return { ok:false }; }
  if(typeof newPassword !== 'string' || newPassword.length < 6 || newPassword.length > 64){
    syncSetStatus('新密码至少 6 位（最长 64 位）', 'error'); return { ok:false };
  }
  /* SET-GROW-1: progress-type messages go to toast, not #syncStatus (otherwise the identity card grows taller for a moment) */
  if(window.toast) window.toast('正在修改密码…');
  try{
    const j = await authApiPost({ action:'change', token: authToken(), oldPassword: oldPassword, newPassword: newPassword });
    /* SET-GROW-1: success = transient feedback, handled by toast; keep the status line empty so it doesn't stretch the identity card */
    syncSetStatus('', 'ok');
    if(window.toast) window.toast('密码已修改');
    return { ok:true };
  }catch(e){
    syncSetStatus('❌ ' + e.message, 'error');
    return { ok:false, msg:e.message };
  }
}

/* Log out: delete the cloud session + clear local login state. Local data is always preserved */
async function authLogout(){
  try{ await authApiPost({ action:'logout', token: authToken() }); }catch(e){}
  setAuthToken('');
  /* Logout ≠ account deletion: local study data is preserved, but no identity/credentials are kept at all.
     Use the same rule as the account-deletion cleanup in settings.js; otherwise the AI Key can survive in localStorage via the credential mirror,
     and the next time the user clicks "AI parse" callRelay can still read it. */
  DATA.settings.syncCode = '';
  DATA.settings.relayToken = '';
  DATA.settings.autoSync = false;
  if(DATA.settings._fieldTs && typeof DATA.settings._fieldTs === 'object'){
    delete DATA.settings._fieldTs.syncCode;
    delete DATA.settings._fieldTs.relayToken;
  }
  /* The role is only a display cache of the server's decision; delete it on logout too, so switching accounts doesn't carry over the previous person's admin entry point. */
  try{ if(typeof ROLE_CACHE_KEY === 'string') localStorage.removeItem(ROLE_CACHE_KEY); }catch(e){}
  hubSave();   // Internally it calls saveCredsMirror() to write the cleared credential mirror back
  renderSyncState();
  toast('已退出登录（本机数据保留）');
}
/* Diagnostics: explicitly tell the user exactly which backend step is stuck (no silent failure) */
async function syncDiagnose(){
  const phone = DATA.settings.syncCode;
  if(!phone){ syncSetStatus('请先登录（邮箱 + 密码）', 'error'); return; }
  if(!authToken()){ syncSetStatus('账号 ' + phone + ' 的登录已过期：请重新登录', 'error'); return; }
  /* SET-GROW-1: progress-type messages go to toast; probe results still go to #syncStatus (that's the conclusion she wants to read, not progress) */
  toast('正在探测云端…');
  try{
    const [res, data] = await syncApi('GET');
    if(res.status === 404){
      syncSetStatus('探测结果：HTTP 404 —— 云端 Functions 未启用或未部署。即 Cloudflare Pages 项目的 Pages Functions 没开启，/api/sync 不存在。需在 Cloudflare 后台确认 Functions 已启用。', 'error');
    } else if(res.status === 401){
      syncSetStatus('探测结果：HTTP 401 —— 登录已过期，请重新登录。', 'error');
    } else if(res.status === 503){
      syncSetStatus('探测结果：HTTP 503 —— 云端存储未绑定。Cloudflare Pages 项目未绑定 KV 命名空间「SYNC_KV」。需在后台 Settings → Storage/KV 绑定一个名为 SYNC_KV 的命名空间。', 'error');
    } else     if(res.ok){
      const size = Math.round(JSON.stringify(DATA).length / 1024);
      syncSetStatus('探测结果：HTTP 200 ✅ 云端连通正常。本机数据约 ' + size + ' KB。若仍显示「尚未同步」，点一下「绑定并同步」或刷新页面即可。', 'ok');
      renderLastSync();
    } else {
      syncSetStatus('探测结果：HTTP ' + res.status + '（' + ((data && data.error) || '未知错误') + '）', 'error');
    }
  }catch(e){
    syncSetStatus('探测失败：' + e.message + '（可能是网络无法访问 pages.dev，或浏览器拦了请求）', 'error');
  }
}
/* Settings page status line (silent when the corresponding DOM is absent) */
function syncSetStatus(msg, kind){
  const el = $('#syncStatus');
  if(!el) return;
  el.textContent = msg || '';
  el.className = 'muted' + (kind ? ' sync-status-' + kind : '');
}
/* Settings-page sync status overview (three states: not logged in / has account but no password set (migration) / logged in) */
function renderSyncState(){
  const el = $('#syncState');
  if(!el) return;
  const phone = DATA.settings.syncCode || '';
  if(!phone){ el.textContent = '尚未绑定账号'; renderLastSync(); return; }
  if(!authToken()){ el.textContent = '账号 ' + phone + '：登录已过期，重新登录后才能同步'; renderLastSync(); return; }
  /* 10/5, she at 14:29: "Already logged in, already logged in — this 'auto sync on' text next to it doesn't need to be shown; it's on by default anyway"
     → remove "(Auto sync: on/off)". **But the "off" case must not disappear silently** — that's useful information,
     only show it when it's really off (otherwise the user thinks sync is on when it isn't). */
  el.textContent = '已登录：' + phone + (DATA.settings.autoSync ? '' : ' · 自动同步已关闭');
  renderLastSync();
}
/* Last sync time (human-readable) */
function renderLastSync(){
  const el = $('#lastSyncTs');
  if(!el) return;
  const ts = DATA.settings.lastSyncTs;
  el.textContent = ts ? ('上次同步：' + new Date(ts).toLocaleString('zh-CN')) : '尚未同步';
}
/* Seamlessly re-render the current page after a successful merge: prefer the render entry point registered by the page; if none is registered, fall back to "call known render function names".
   Goal: after changes saved on another device are merged in, this page refreshes automatically with no manual reload. */
function renderAllOnMerge(){
  // 1) Renderer actively registered by the page (recommended, precise)
  if(Array.isArray(window.__hubRenderers)){
    window.__hubRenderers.forEach(fn => { try{ fn(); }catch(e){} });
  }
  // 2) Fallback: call the global render entry point each page may expose (names vary; call only if it exists)
  ['render','renderList','renderWords','renderMeds','renderHistory','renderMock',
   'renderSyncState','renderPlan','renderPlanList','renderMaterials','renderStory',
   'renderCorpus','renderErrorbook','renderScores','renderTimer','renderDaily',
   'renderHome','renderReports'].forEach(name => {
    try{ if(typeof window[name] === 'function') window[name](); }catch(e){}
  });
}
/* Automatic two-way sync: one silent merge-pull at startup + pulls on a timer / on returning to the page (all merges, never overwrites, no confirmation popups) */
let _cloudSyncStarted = false;
/* ===== Sync indicator (10/5 14:52, she asked for: see local content immediately on open + a spinner saying "still updating" + automatic overwrite when done) =====
   ⚠️ **Clarify the facts before changing anything**: the first-screen pull **was already non-blocking** (initCloudSync below uses
      `requestIdleCallback(..., {timeout:2000})` plus an 800ms fallback); measured page DCL is 217~341ms.
      The 4 seconds she felt = she was already looking at local content, **there just wasn't any "updating" indicator**, so it felt stuck.
      So this batch **only adds the indicator and does not touch sync timing** — timing is a sensitive area at the "checks and counters on the same chain" level (the P0 lesson); leave it alone.
   Usage: syncTipShow('Syncing with the cloud…') / syncTipHide(). The element is created lazily and the helpers are idempotent.
   ⚠️ On a weak network it may spin for a long time → add a 12s auto-hide fallback; never let the indicator linger in the way (it has pointer-events:none, so it doesn't block clicks either). */
let _syncTipEl = null, _syncTipTimer = null, _syncTipOn = false;
function syncTipEnsure(){
  if(_syncTipEl) return _syncTipEl;
  let el = document.getElementById('hubSyncTip');
  if(!el){
    el = document.createElement('div');
    el.id = 'hubSyncTip';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.textContent = '正在与云端同步…';
    document.body.appendChild(el);
  }
  _syncTipEl = el;
  return el;
}
function syncTipShow(text, holdMs){
  if(!text) return;
  try{
    /* 🔴 10/20 mock-exam lock: don't show the "syncing with the cloud…" notice during a mock exam.
       It's a fixed bottom bar (bottom:26px, right on top of the question-number row in the mock-exam footer),
       and cloud sync is timer-driven → while she's answering, a bar suddenly appears and disappears at the bottom = "the page is jittering".
       Sync still runs (not blocked); it just doesn't disturb her. */
    if(typeof hubExamLocked === 'function' && hubExamLocked()) return;
    if(document.body && document.body.classList.contains('hub-exam-locked')) return;
    const el = syncTipEnsure();
    if(text) el.textContent = text;
    el.classList.add('on');
    _syncTipOn = true;
    clearTimeout(_syncTipTimer);
    // Fallback: on a weak network / stuck cloud, auto-hide after 12s; never linger in the way
    _syncTipTimer = setTimeout(syncTipHide, holdMs || 12000);
  }catch(e){}
}
function syncTipHide(){
  try{
    clearTimeout(_syncTipTimer);
    if(_syncTipEl) _syncTipEl.classList.remove('on');
    _syncTipOn = false;
  }catch(e){}
}

/* ═══ AUDIT-D1-2 (10-28) · hub_reset_pending stuck forever ═══
   Original implementation: the marker was consumed only inside initCloudSync(), and initCloudSync has the `_cloudSyncStarted` idempotence gate
   → **it ran only once, ever**. If the upload failed when she cleared data (network down), the marker was written + the page reloaded →
   it was consumed on that startup, the re-upload failed again, and the marker was re-recorded (:425); after that, even when the network recovered, as long as she kept soft-navigating within the page
   without refreshing or restarting, initCloudSync never ran again → the marker stayed forever while the 3s poll kept pulling old cloud data back
   → "I cleared it, why did it come back?" (data-loss level).
   Fix: extract the consumption logic into a reentrant consumeResetPending(), shared by two consumption points — startup and the "first soft-navigation hop"
   (the plan from the SSR audit section D1-2).
   `_resetPushInFlight` is the companion second gate: while an empty-data re-upload is in flight, **block all downloads**,
   otherwise the upload hasn't landed and polling pulls back old data first, causing the same resurrection. */
let _resetPushInFlight = false;
function consumeResetPending(){
  try{
    if(localStorage.getItem('hub_reset_pending') !== '1') return false;
    localStorage.removeItem('hub_reset_pending');
    _resetPushInFlight = true;
    /* noGrace: the clear-data re-upload must jump the queue ahead of navigation yielding (see the scheduleResetConsume comment) */
    Promise.resolve(cloudUpload(false, true, { noLock: true, noGrace: true, allowMissingOfficial: true })).then(ok => {
      _resetPushInFlight = false;
      // Still failed: re-record the marker and wait for the next consumption point (next startup or next first soft-navigation hop)
      if(ok === false){ try{ localStorage.setItem('hub_reset_pending', '1'); }catch(e){} }
    }, () => {
      _resetPushInFlight = false;
      try{ localStorage.setItem('hub_reset_pending', '1'); }catch(e){}
    });
    return true;
  }catch(e){ _resetPushInFlight = false; return false; }
}
function resetPendingBusy(){
  try{ return _resetPushInFlight || localStorage.getItem('hub_reset_pending') === '1'; }catch(e){ return _resetPushInFlight; }
}
/* Consumption point on the first soft-navigation hop (second consumption point, alongside initCloudSync's startup consumption).
   🔴 Consumption must be **synchronous** and cannot be deferred: the SSR acceptance probe checks the marker 2000ms after soft navigation,
      and any delayed scheduling makes "marker still present" count as stuck forever (a 2200ms schedule was observed to fail outright).
      But synchronous consumption collides with navBusyGrace() in cloudUpload (automatic uploads yield for 2s after a page switch) —
      so the re-upload goes through the dedicated opts.noGrace channel (see the start of cloudUpload in common-sync.js);
      clearing data re-upload is "data-safety level" and outranks navigation yielding — this is the only upload that should jump the queue.
   Consumption is synchronous (the marker is removed on the spot); the upload is async and in flight, during which resetPendingBusy() blocks all downloads. */
function scheduleResetConsume(){
  try{
    if(localStorage.getItem('hub_reset_pending') !== '1') return false;
    return consumeResetPending();
  }catch(e){ return false; }
}
function initCloudSync(){
  if(_cloudSyncStarted) return;   // Idempotent: extra calls after login / repeated ready events don't start polling twice
  if(!DATA.settings.autoSync || !  DATA.settings.syncCode) return;
  if(!authToken()) return;   // ⭐ 10/1: no session token (migrated legacy users haven't set a password) → don't start cloud sync; once the password is set, applyAuthSuccess will call in again
  _cloudSyncStarted = true;
  // Clear-data re-upload: if the cloud upload fails during resetData (network down), local is already empty while the cloud still has old data,
  // pulling first at this point would merge the entire old data set back and resurrect it. If the re-upload marker exists, force-push empty first and skip this first-screen pull (keep the 30s poll).
  let skipFirstDownload = false;
  try{ skipFirstDownload = consumeResetPending(); }catch(e){}
  // Optimization: delay the first-screen pull until after the first render, so "downloading + merging a large array" doesn't block the first screen (more noticeable as data grows).
  // Keep the original logic for the 10s poll and the pull on returning to the foreground.
  if(!skipFirstDownload){
    if(typeof requestIdleCallback === 'function') requestIdleCallback(function(){ cloudDownload(true); }, { timeout: 2000 });
    else setTimeout(function(){ cloudDownload(true); }, 800);
  }
  /* ⭐ 9/30 leader heartbeat + polling reroute:
   * - Broadcast a ping every 4s (foreground/background state); if nothing is heard for 12s, consider the other side closed → re-elect automatically.
   *   So the "only tab left" is always the leader, and we never hit "nobody is working → sync grinds to a halt".
   * - Only the leader polls, and it's downgraded from a full download to a 200B meta probe, so going 30s → 12s adds no extra load.
   * - Non-leaders follow passively via the leader's 'poll'/'uploaded' broadcasts; returning to the foreground / coming back triggers one more check. */
  _syncBcPing();
  _syncElectLeader();
  setInterval(function(){ _syncBcPing(); _syncElectLeader(); }, 4000);
  /* 2026-12-15 KV-01: active 3s → 12s, idle 20s → 60s (external plan not verified; designed against Free-tier headroom).
     Kept: no polling while the page is hidden, one immediate forced check on visibilitychange when returning to the foreground, and cross-tab uploaded broadcasts as a supplement. */
  /* Read-quota check (each meta probe = 1 KV read): active 12s / idle 60s,
     one user online all day ≈ 1200~2400 reads; 20 users ≈ 24k~48k/day, and the free tier's 100k/day still leaves headroom.
     ⚠️ Why not "real push": mature products (Docs/Notion) use WebSocket, where the server pushes proactively;
        KV has no pub/sub capability, so pure KV can't get push → under this constraint the industry approach is "short polling + a 304 shadow key",
        and this site's `meta:` shadow key is the equivalent of 304 (read only 200B when unchanged, no 1.7MB full download). */
  setInterval(function(){
    if(document.hidden || !_isLeader) return;
    var idle = _lastChangeAt && (Date.now() - _lastChangeAt > 120000);
    cloudPollOnce(idle ? { gap: 60000 } : { gap: 12000 });
  }, 6000);
  document.addEventListener('visibilitychange', () => {
    if(document.hidden) return;
    _syncBcPing();
    if(_isLeader) cloudPollOnce({ force: true });   // Ask once immediately on returning to the foreground (200B); no need to wait for the next round
  });
  window.addEventListener('beforeunload', function(){ try{ if(_syncBC) _syncBC.postMessage({ t:'bye', id:_tabId }); }catch(e){} });
}
/* ⚠️ 10/19 regression fix (introduced by the shell split): **do not** write `ready(initCloudSync)` here.
   Before the split into 7 chunks, `ready` and this line lived in the same common.js — function declarations hoist,
   so at the call on line 3209 `ready` already existed and nobody could see a problem by reading it.
   After the 7-chunk split, hoisting no longer crosses files, and this chunk (common-cloud.js = chunk 5) loads **before**
   common-shell.js (chunk 6), which declares it → all 19 pages threw
   "ready is not defined", and initCloudSync never ran (automatic cloud sync startup broke).
   Evidence: before the split, function ready was at line 3214 and this line at 3209 (which only worked thanks to hoisting);
   the error was reproduced on all three live pages bank/home/settings.
   Fix (the minimal change she approved on 10/19): don't use ready; inline the equivalent readiness check instead —
   behavior is identical to ready (run synchronously if the document is ready, otherwise wait for DOMContentLoaded),
   but it no longer depends on any cross-file load order. */
if (document.readyState !== 'loading') initCloudSync();
else document.addEventListener('DOMContentLoaded', initCloudSync);