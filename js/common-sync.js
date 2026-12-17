/* ==SPLIT-BANNER== This file is block 3 of the shared shell js/common.js (split by feature on 2026-10-19, code unchanged byte for byte).*/
/* ==SPLIT-BANNER== Cloud sync: state and hashes / device ID / upload throttling / multi-tab leader election */
/* ==SPLIT-BANNER== ⚠️ After changing any common-*.js, the ?v= on this group of <script> tags in all 20 pages must be bumped together; tool scripts/bump-assets.cjs */

/* ===== Cloud sync (Cloudflare Pages Function + KV) =====
   From 10/21 accounts are email + password (/api/auth), and /api/sync reads/writes using a session token (X-Session header).
   The old "X-Sync-Key phone-number direct" channel has been retired (an unauthenticated security debt).
   On non-Cloudflare deployments /api/sync returns 404 and all calls degrade gracefully (no errors, no pop-up spam). */
/* ===== W-5 (10-24) add timeouts to cloud requests =====
   Why: the two fetches `authApiPost` / `syncApi` originally had **no timeout at all** — on a weak or stalled network
   `await` never returned, the caller's finally never ran, and the button stayed stuck at "Scheduling…" forever (she reported several times
   that "clicking did nothing and she had to refresh"). No upstream safety net either: `common-ai.js` has withTimeout, but the sync side didn't.
   Approach: copy the AbortController pattern from `js/bank.js:168` (the project's existing convention, don't invent a second one):
     · With AbortController, actually abort the request; without it (very old environments), degrade to "throw a timeout only and let the request finish on its own"
     · Timeout errors carry code='SYNC_TIMEOUT' so existing catch/finally at call sites unlock and notify normally
     · Separate default budgets by method: short for reads (GET/probe), long for writes (PUT full upload) — uploads are on the 1.8MB scale,
       and sharing the GET meta timeout would falsely fail healthy uploads
   🔴 Add timeouts only; don't change any sync semantics, throttle window, or retry policy. */
const NET_TIMEOUT_READ_MS = 15000;    // GET / meta probe / DELETE: 15s is plenty for a read
const NET_TIMEOUT_WRITE_MS = 45000;   // PUT full upload: her cloud data is on the 1.8MB scale, so allow enough time on weak networks
const NET_TIMEOUT_AUTH_MS = 15000;    // Login / password change / vip_status: small requests, 15s
function fetchWithTimeout(url, opts, ms, code){
  opts = opts || {};
  const budget = (ms && ms > 0) ? ms : NET_TIMEOUT_READ_MS;
  const tag = code || 'SYNC_TIMEOUT';
  /* Don't show "0 seconds" in the copy: when the budget is under 1 second Math.round rounds to 0, which looks like a bug.
     For under a second, say "less than 1 second"; real cases (15s/45s) are unaffected. */
  const secText = budget < 1000 ? '不到 1 秒' : (Math.round(budget / 1000) + ' 秒');
  if(typeof AbortController !== 'function'){
    /* In very old environments degrade to "timeout only": reject via a timer; the request itself has no signal to abort */
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const e = new Error('网络响应超时（' + secText + '无响应），请重试');
        e.code = tag; e.isTimeout = true;
        reject(e);
      }, budget);
      Promise.resolve().then(() => fetch(url, opts)).then(
        r => { clearTimeout(timer); resolve(r); },
        err => { clearTimeout(timer); reject(err); }
      );
    });
  }
  const ac = new AbortController();
  const timer = setTimeout(() => { try{ ac.abort(); }catch(_){} }, budget);
  const opts2 = Object.assign({}, opts, { signal: ac.signal });
  return fetch(url, opts2).then(
    r => { clearTimeout(timer); return r; },
    err => {
      clearTimeout(timer);
      if(err && (err.name === 'AbortError' || err.code === 20)){
        const e = new Error('网络响应超时（' + secText + '无响应），请重试');
        e.code = tag; e.isTimeout = true;
        throw e;
      }
      throw err;
    }
  );
}

let _cloudTimer = null;
let _lastUploadedHash = '';
let _pendingUpload = false;
let _firstPendingAt = 0;
let _lastCloudHash = '';   // Hash of the last cloud content fetched: if unchanged, skip mergeData (performance optimization, see cloudDownload)
let _lastUploadedCloudHash = '';   // v7.1: hash of the most recently successful upload payload — a fetch matching it is the echo of what we just sent; skip merging, no toast, no change counted
let _bootPublishTried = false;   // ⭐ 9/19 do "startup publish" only once per page load (see _maybePublishLocal)

/* ===== 9/30 "sync is frustrating" pass: optimistic-lock baseline + adaptive throttling + multi-tab leader =====
 * Background (in her words: "it just often fails to sync", "we've had sync failures or overwrites"):
 * Previously PUT was an unconditional full overwrite, and two devices each pushing their own snapshots = erasing each other's progress.
 * The server has supported optimistic locking (409) since 9/30; this side is responsible for sending baseTs and, on 409, merging first and then retrying. */
let _cloudBaseTs = 0;      // Last "verified" cloud ts; 0 = not known yet (in that case don't lock; use legacy semantics)
let _lastPutAt = 0;        // Time of the last successful PUT
let _lastChangeAt = 0;     // Time of the last pending change (used to "reset throttling after a quiet period")
/* ⭐ 9/30 adaptive throttling + 10/6 write-volume tradeoff:
 * 2026-12-15 remediation (KV-01): whether the Cloudflare plan is Paid is **not yet verified** (explicitly listed as an external to-do in the checklist),
 * so the old "assume Paid is on, fix at 1.5s" premise no longer holds; also 1 automatic PUT = 2 KV writes (sync + meta),
 * measured/estimated at 210~240 writes/day for a single active user. Restore "fast in the active window, back off during continuous operations":
 *   first change lands within 6s, consecutive questions 6→10→17→20s, reset back to 6s after 60s of silence;
 *   a hard ceiling of 20s guarantees "an upload fires at the latest after 20 seconds"; manual "Sync now" and background beacon are exempt from throttling.
 * Rationale for values: target 50~80 writes/user/day (≈ 25~40 PUTs plus other feature writes),
 * while first upload ≤6s and maximum 20s keep the near-real-time feel. Once the plan is confirmed to have ample headroom, the constants can all be sped up. */
let _putGap = 6000;
const PUT_GAP_MIN = 6000, PUT_GAP_MAX = 20000, PUT_GAP_STEP = 1.7;
const PUT_IDLE_RESET = 60000;

/* ⭐ 9/30 multi-tab leader election: with 3 tabs open on the same machine, only the leader runs timed polling.
 * Why: each tab has its own in-memory DATA and each fetches and merges on its own, wasting quota and creating conflicts (409) for each other.
 * Now:
 *   - leader = "foreground tab first, then smallest id"; once the leader comes to the foreground it takes over immediately (a probe is triggered as soon as isLeader changes).
 *   - Non-leaders don't poll at all; they rely on the leader broadcasting 'poll' to signal "cloud changed" and then each fetches once.
 *   - Without BroadcastChannel support (old browsers) a tab is always the leader — degradation is the same as today, no bricking.
 * Note: uploads are not restricted to the leader. Whoever changed data uploads it; correctness is guaranteed by optimistic locking (409 auto-merges and retries).
 * ⚠️ Must be initialized before the call sites — a defer script's ready() callback can execute synchronously,
 *    and consts declared later in the file fall into the TDZ and get silently swallowed by catch(_){} (a pitfall hit on 9/26). */
const _tabId = 't' + Math.random().toString(36).slice(2, 9);
const _syncBC = (typeof BroadcastChannel !== 'undefined') ? new BroadcastChannel('hub-sync-v1') : null;
let _syncPeers = {};      // tabId -> { ts, hidden }
let _isLeader = true;     // Conservative default true: with a single tab it should be working anyway
function _syncElectLeader(){
  const now = Date.now();
  Object.keys(_syncPeers).forEach(k => { if(now - _syncPeers[k].ts > 12000) delete _syncPeers[k]; });
  const self = {}; self[_tabId] = { ts: now, hidden: !!(typeof document !== 'undefined' && document.hidden) };
  const all = Object.assign({}, _syncPeers, self);
  const ids = Object.keys(all).sort((a, b) => {
    const ha = all[a].hidden ? 1 : 0, hb = all[b].hidden ? 1 : 0;
    if(ha !== hb) return ha - hb;      // Foreground first
    return a < b ? -1 : (a > b ? 1 : 0);
  });
  const was = _isLeader;
  _isLeader = (ids[0] === _tabId);
  if(_isLeader && !was && typeof _cloudPollSoon === 'function') _cloudPollSoon();   // Just took over: do one probe immediately
}
function _syncBcPing(){
  try{ if(_syncBC) _syncBC.postMessage({ t:'ping', id:_tabId, hidden: !!(typeof document !== 'undefined' && document.hidden) }); }catch(e){}
}
if(_syncBC){
  _syncBC.onmessage = function(ev){
    const m = ev.data;
    if(!m || !m.id || m.id === _tabId) return;
    if(m.t === 'ping'){ _syncPeers[m.id] = { ts: Date.now(), hidden: !!m.hidden }; _syncElectLeader(); }
    else if(m.t === 'bye'){ delete _syncPeers[m.id]; _syncElectLeader(); }
    else if(m.t === 'poll'){ try{ cloudPollOnce({ force: true }); }catch(e){} }   // Leader says the cloud changed
    else if(m.t === 'uploaded'){ if(!_isLeader) try{ setTimeout(cloudPollOnce, 400); }catch(e){} }   // Another tab uploaded something: follow up once, don't wait for the next poll
  };
}

/* ⭐ 9/19 second fix for "data mismatching / bouncing between two devices": startup publish.
 * The previous fix (eb5c9b9) handled "upload as soon as review finishes", but only covered the "this machine just wrote something" case; her testing exposed the other half:
 * unique progress stranded on the phone (the batch that never got uploaded earlier) had no upload path when she "just opened the page to compare, without doing anything" —
 * pull merging is inbound-only, and the old comment's assumption that "locally unique data naturally uploads on the next operation" doesn't hold.
 * Meanwhile both devices push their own snapshots to the cloud, which flip-flops between the two (she saw 2h16m→3h7m jumps).
 * Fix: after the first pull on each page load completes (at that moment DATA = local ∪ cloud union),
 * if the union differs from cloud content (or cloud is empty, 404) → immediately push the "union" back to the cloud.
 * From then on the cloud is overwritten only by the "union", so convergence is monotonic and they no longer stomp on each other; when already converged the content matches → don't push, don't waste KV quota.
 * Do this only once at first-pull time (the 30s poll doesn't push); worst case = 1 PUT per page open, no quota pressure. */
function _syncComparableSnapshot(src){
  try{
    const c = JSON.parse(JSON.stringify(src || {}));
    if(c && c.settings){ delete c.settings.lastSyncTs; delete c.settings.relayToken; }   // These two are by-products of the upload action itself and don't take part in the "is content identical" check
    return c;
  }catch(e){ return null; }
}
/* ═══ SYNC-FIX-1 (10-30, S-level · data correctness): no full PUT until official content is ready ═══════════════
   Three paths confirmed by her and the SSR audit all lead to the same outcome: **the whole cloud copy gets overwritten with a version missing fields**.
     A. Regular upload (timed/manual) — `ensureStatic()` failure was ignored and the PUT went ahead anyway;
     B. "Startup publish" after the first merge — a locally field-missing snapshot was compared directly with the complete cloud snapshot, inevitably judged as "local has additions";
     C. Close-page flushCloudUpload — called sendBeacon directly, didn't even call ensure, and still wrote the uploaded hash.
   The server PUT is a **full overwrite**, only strips relayToken and doesn't backfill missing fields → one call wipes the cloud question bank and shipped corpus,
   while the hash/baseline advances as usual on success, leaving the gap marked "synced" permanently.

   This gate's semantics (not a fixed sleep, not "just wait roughly"):
     · Before any full PUT we must **actually obtain** readyStatic + readyWriting, then **re-verify** once after obtaining them;
     · If we can't → send no PUT, no beacon, write no upload hash, don't advance the cloud baseline, and keep pending;
     · When official content is ready, reschedule pending once in the callback (see the ready hook at the end of the file);
     · On load failure, retry with 3s / 8s / 20s backoff three times; if still failing, silently wait for the next trigger (user action / hubSave). */
var _officialRetryStep = 0;
var _officialRetryTimer = null;
function _officialReadyState(){
  var F = (typeof HUB_FACTORY !== 'undefined') ? HUB_FACTORY : null;
  if(!F) return true;                       // Old pages / sandboxes have no shipped-content gate: preserve the original semantics, no collateral damage
  var s = (typeof F.fieldReady === 'function') ? !!F.fieldReady('speaking') : !!F.readyStatic;
  var w = (typeof F.fieldReady === 'function') ? !!F.fieldReady('writingPhrases') : !!F.readyWriting;
  return s && w;
}
/* Wait for official content; resolve(true) = both tables obtained and re-verified, resolve(false) = not obtained this round */
async function officialContentReady(){
  if(_officialReadyState()) return true;
  var F = (typeof HUB_FACTORY !== 'undefined') ? HUB_FACTORY : null;
  if(!F) return true;
  if(typeof F.ensureStatic === 'function' && !F.readyStatic){
    try{ await F.ensureStatic(); }catch(e){}
  }
  if(typeof F.ensureWriting === 'function' && !F.readyWriting){
    try{ await F.ensureWriting(); }catch(e){}
  }
  /* 🔴 Re-verification is mandatory: ensure's resolve(true) only means "the loader callback said success"; whether fields actually landed is determined by fieldReady */
  return _officialReadyState();
}
/* Backoff retry while not ready: 3s → 8s → 20s, three rounds total; after each success hand pending back to the normal upload cadence */
function _scheduleOfficialRetry(){
  if(_officialRetryTimer) return;
  if(_officialRetryStep >= 3) return;
  var delay = [3000, 8000, 20000][_officialRetryStep] || 20000;
  _officialRetryStep++;
  _officialRetryTimer = setTimeout(function(){
    _officialRetryTimer = null;
    try{ if(_pendingUpload) scheduleCloudUpload(); }catch(e){}
  }, delay);
}
/* 🔴 SYNC-FIX-1 change ②: before ready, **neither compare nor publish**.
   The old implementation string-compared a "locally field-missing snapshot" with the "complete cloud snapshot", inevitably finding "local has additions" → immediately PUT
   the field-missing version → cloud question bank / shipped corpus wiped. Now: wait for official content to be ready before comparing; if it isn't ready this round, do nothing,
   and retry when the ready hook or the next download fires.
   🔴 Another spot: the old implementation set `_bootPublishTried = true` as a placeholder **before** attempting and never reset it on failure →
   no retry for the rest of the page lifetime (point 4 of the SSR fix ticket). Now reset on failure with a 3-attempt cap, so polling periods can't push forever. */
var _bootPublishTries = 0;
async function _maybePublishLocal(cloudEmpty, cloudBlob){
  if(_bootPublishTried) return;
  if(!DATA.settings.autoSync || !DATA.settings.syncCode) return;
  if(_bootPublishTries >= 3) return;
  if(!(await officialContentReady())){ _scheduleOfficialRetry(); return; }   // Not ready: neither compare nor publish
  _bootPublishTried = true;   // Placeholder (prevents concurrency); reset on failure
  var ok = true;
  try{
    if(cloudEmpty){
      ok = await cloudUpload(false);            // No cloud data (404) = this machine has the most complete copy → publish directly
    }else{
      const mine = JSON.stringify(_syncComparableSnapshot(stripCloudFields(DATA)));
      const theirs = JSON.stringify(_syncComparableSnapshot(cloudBlob));
      if(mine && theirs && mine !== theirs) ok = await cloudUpload(false);
    }
  }catch(e){ ok = false; }
  if(ok === false){ _bootPublishTried = false; _bootPublishTries++; }
}

function hashData(x){
  // Simple stable hash: djb2 over the DATA JSON, enough to tell "whether content really changed".
  // x is optional: pass cloud data to hash the cloud content (cloudDownload uses it to tell "whether the cloud changed");
  // Omit it to hash current in-memory DATA (cloudUpload uses it to tell "whether this machine has a material change").
  const s = JSON.stringify(x === undefined ? DATA : x);
  let h = 5381;
  for(let i = 0; i < s.length; i++) h = ((h << 5) + h) + s.charCodeAt(i);
  return String(h);
}

/* Unique device ID: generated once per browser and written to localStorage so cloud records can identify the source */
function getDeviceId(){
  let id = '';
  try { id = localStorage.getItem('hub_device_id') || ''; } catch(e){}
  if(!id){
    id = 'd' + uid();
    try { localStorage.setItem('hub_device_id', id); } catch(e){}
  }
  return id;
}

/* ===== 10/21 account authentication (email + password) =====
   The old system "phone number as credential, X-Sync-Key direct" has been fully retired (that's exactly the security debt being paid off here).
   Now: /api/auth email_code/email_register/login/change/email_reset/logout, and /api/sync only recognizes session tokens.
   On 10/21 she approved "email-only login" → phone/username registration and login were removed from both front end and back end; accounts come in exactly one form: email.
   The token is stored in localStorage['hub_auth_token'] (never in DATA — DATA is uploaded to the cloud in full);
   DATA.settings.syncCode continues to serve as the "account identifier" (a lot of legacy logic reads it) and is written by the login flow (now the email).
   Forgotten passwords go through "reset with email verification code" (email_reset). */
const AUTH_TOKEN_KEY = 'hub_auth_token';
function authToken(){ try{ return localStorage.getItem(AUTH_TOKEN_KEY) || ''; }catch(e){ return ''; } }

/* ===== Unified VIP status lookup (10/6 20:55, she reported "I'm clearly a VIP account and it locked me out") =====
   🔴 Root cause: the old convention lumped "couldn't look it up" together with "not a member" as the same false, and even wrote it to sessionStorage.
   One network blip / Worker CPU overrun (1101 on 10/5) / 401 → permanently recorded as '0',
   and sessionStorage survives refreshes → the "refresh this page" line on the lock card could never clear that '0';
   meanwhile vip.html queries live → the membership page said "permanent member" while the writing page stayed locked, self-contradictory.
   ✅ Current convention (three iron rules):
   ① Lookup failure = null (unknown), **never equal to false**; callers treat null as "unlock first, then recheck" instead of locking down.
   ② Cache carries a timestamp and auto-expires after a 5-minute TTL — self-healing without logging out or switching accounts.
   ③ force=true skips the cache and queries directly (used by the "Recheck" button on the lock card / when the page returns from the background). */
const VIP_FLAG_KEY = 'hub_vip_flag_v1';
const VIP_FLAG_TTL = 5 * 60 * 1000;
function vipFlagClear(){ try{ sessionStorage.removeItem(VIP_FLAG_KEY); }catch(e){} }
function setAuthToken(t){
  try{
    if(t) localStorage.setItem(AUTH_TOKEN_KEY, t); else localStorage.removeItem(AUTH_TOKEN_KEY);
    /* 10/2 fix: whenever login state changes (login/logout/401 expiry all go through here), the VIP status cache must be invalidated.
       Otherwise, after logging into a member account in the same tab, "refresh this page" still hits the old '0' and stays locked (the lock card's guidance fails);
       after logout/account switch it hits the old '1' and stays unlocked (the member lock is bypassed). */
    vipFlagClear();
  }catch(e){}
}

/* Returns true / false / null (unknown). ttlMs defaults to 5 minutes; force=true skips the cache and queries directly. */
async function authVipCheck(force, ttlMs){
  const ttl = (typeof ttlMs === 'number') ? ttlMs : VIP_FLAG_TTL;
  if(!force){
    try{
      const raw = sessionStorage.getItem(VIP_FLAG_KEY);
      if(raw){
        const o = JSON.parse(raw);
        /* Old versions wrote bare '0'/'1' (no timestamp) → treat as expired and re-query, so a bad value isn't kept in use */
        if(o && typeof o.t === 'number' && typeof o.v === 'boolean' && (Date.now() - o.t) < ttl){
          return o.v;
        }
      }
    }catch(e){}
  }
  if(typeof authToken !== 'function' || !authToken()) return false;   // Definitely not logged in = definitely not a member
  let isVip = null;
  let vipExp = null;   // 🔴 W-UI-1 (10-26): cache expire at the same time — the message center's "VIP expires in N days"
                       //    needs the day count, while this originally stored only a boolean; without caching we'd have to send another request just for the days,
                       //    violating the message center's "zero API calls" convention. Reuse this one response; add no requests.
  try{
    const j = await authApiPost({ action:'vip_status', token: authToken() });
    if(j && j.ok !== false){
      isVip = !!(j.vip && j.vip.expire);
      if(isVip) vipExp = j.vip.expire;
    }
  }catch(e){ isVip = null; }   /* 🔴 Lookup failed = unknown; write no cache and don't treat as non-member */
  if(isVip !== null){
    try{ sessionStorage.setItem(VIP_FLAG_KEY, JSON.stringify({ v: isVip, t: Date.now(), expire: vipExp })); }catch(e){}
  }else{
    vipFlagClear();   // Failure leaves no cache at all; re-query on the next page entry
  }
  return isVip;
}
/* W-UI-1 (10-26): read expire from the authVipCheck cache (milliseconds or YYYY-MM-DD); no cache / non-member / expired
   cache all return null. 🔴 Read-only, no request — if there's no cache, return null and the caller (message center) treats it as "no such reminder",
   and it will naturally be there after the next normal VIP check finishes. See vip.js:236 for the return shape's compatibility with both expire formats. */
function hubVipExpireCached(){
  try{
    const raw = sessionStorage.getItem(VIP_FLAG_KEY);
    if(!raw) return null;
    const o = JSON.parse(raw);
    if(!o || o.v !== true || !o.expire) return null;
    if(typeof o.t !== 'number' || (Date.now() - o.t) > VIP_FLAG_TTL) return null;
    return o.expire;
  }catch(e){ return null; }
}

async function authApiPost(payload){
  let res = null;
  try{
    res = await fetchWithTimeout('api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }, NET_TIMEOUT_AUTH_MS, 'AUTH_TIMEOUT');
  }catch(e){
    /* 🔴 W-5: timeouts need plain-language messaging too. Previously everything was swallowed as "network error, try again later",
       so timeouts and dropped connections looked identical to her and couldn't be distinguished when troubleshooting. */
    if(e && e.isTimeout) throw e;
    throw new Error('网络异常，稍后再试');
  }
  let j = null;
  try{ j = await res.json(); }catch(_){}
  if(!res.ok || !j || !j.ok){
    const e = new Error((j && j.msg) || ('请求失败（HTTP ' + res.status + '）'));
    e.code = (j && j.error) || 'AUTH_FAIL';
    e.status = res.status;
    throw e;
  }
  return j;
}

/* Unified cloud request wrapper: automatically includes the X-Session header (session token).
   path is optional: an extra query string like '/?meta=1' (used by the 9/30 lightweight probe).
   Returns a [Response, json] tuple; the caller decides what to do based on status. */
async function syncApi(method, body, path){
  const headers = { 'Content-Type': 'application/json' };
  const tok = authToken();
  if(tok) headers['X-Session'] = tok;
  const opts = { method, headers };
  if(body) opts.body = JSON.stringify(body);
  /* 🔴 W-5: give writes (PUT full upload) a different budget from reads — her cloud data is on the 1.8MB scale,
     and sharing the 15s with the ?meta=1 probe falsely fails healthy uploads (back in the HOTFIX era we hit "upload judged failed halfway through"). */
  const isWrite = String(method || '').toUpperCase() === 'PUT' || String(method || '').toUpperCase() === 'POST';
  const res = await fetchWithTimeout('/api/sync' + (path || ''), opts,
    isWrite ? NET_TIMEOUT_WRITE_MS : NET_TIMEOUT_READ_MS, 'SYNC_TIMEOUT');
  let data = null;
  try { data = await res.json(); } catch(e){}
  return [res, data];
}

/* ⭐ 9/30 rewrite "when we actually upload" — fix "the other end takes ages to catch up".
 * Old convention: debounce 60s + maxWait 3min. That meant continuous writes could take up to 3 minutes to land,
 *        and her experience was "finished reviewing but the other device shows nothing". The conservatism was fear of the KV write quota (1000/day).
 *        Measurement showed only a few dozen writes/day for her, nowhere near the quota — what's actually scarce is timeliness, not saving money.
 * 2026-12-15 KV-01 new convention (three layers, all parameters promoted to top-level constants):
 *   1) Coalescing window 1s: several rapid changes count as one upload.
 *   2) Minimum upload interval _putGap: first change after silence reaches the cloud within ≤6s; consecutive questions back off 6→10→17→20s (ceiling aligned with the hard deadline).
 *   3) Hard deadline _firstPendingAt + 20s: at that point call cloudUpload(false) directly, never wait a second time.
 * Manual "Sync now" (showToast=true) bypasses throttling; the background/page-close sendBeacon fallback isn't on this path. */
const CLOUD_DEBOUNCE = 1000;   // 10/6 2.5s → 1s: feels "instant" while still collapsing rapid consecutive clicks
const CLOUD_MAX_WAIT = 20 * 1000;   // KV-01: hard ceiling 6s → 20s (still far better than the old 90s)
function scheduleCloudUpload(){
  if(!DATA.settings.autoSync || !DATA.settings.syncCode) return;
  const now = Date.now();
  // If edits resume after more than 60s of silence → restart throttling from the fastest tier (responsiveness first)
  if(_lastChangeAt && now - _lastChangeAt > PUT_IDLE_RESET) _putGap = PUT_GAP_MIN;
  _lastChangeAt = now;
  if(!_pendingUpload){ _pendingUpload = true; _firstPendingAt = now; }
  if(_cloudTimer) clearTimeout(_cloudTimer);
  let target = Math.max(_lastPutAt + _putGap, now + CLOUD_DEBOUNCE);
  if(target > _firstPendingAt + CLOUD_MAX_WAIT) target = _firstPendingAt + CLOUD_MAX_WAIT;
  const wait = Math.max(0, target - Date.now());
  _cloudTimer = setTimeout(function(){
    /* KV-01: CLOUD_MAX_WAIT is the final deadline — upload when it's reached, don't compute gapLeft for a second wait;
       PUT_GAP_MAX is now inside 20s, so normally the deadline arrives on its own, and this also covers boundary overflow. */
    cloudUpload(false);
  }, wait);
}
/* showToast controls whether to notify; force skips the "content unchanged" early return; opts.noLock skips optimistic locking (used for reset / forced cloud overwrite) */
async function cloudUpload(showToast, force, opts){
  showToast = showToast !== false;
  opts = opts || {};
  /* 10/8 navigation priority: automatic uploads (timed triggers with showToast=false) yield at the moment of a page switch and are rescheduled automatically when navigation ends;
     manual "Sync now" (showToast=true) is an explicit user action and isn't blocked.
     🔴 AUDIT-D1-2 (10-28) adds one exception: opts.noGrace — the "clear-data flush upload" (hub_reset_pending)
        must be pushed immediately during the soft navigation. That flush is data-safety critical: if the navigation yield delays it,
        once the navigation grace window passes the 3s poll pulls the old cloud data back and merges it, resurrecting the records she just cleared in place.
        So it's the only upload that should jump the queue past the yield rule, and it carries noLock (deliberately overwriting the cloud with empty data). */
  if(showToast === false && !opts.noGrace && navBusyGrace()){ _pendingUpload = true; scheduleCloudUpload(); return false; }
  _pendingUpload = false;
  const phone = DATA.settings.syncCode;
  if(!phone){ if(showToast) toast('请先登录（设置 → 云端同步）'); return false; }
  if(!authToken()){ if(showToast) toast('登录已过期，请到「设置 → 云端同步」重新登录'); return false; }
  // Stamp updatedAt on locally changed items first (this may modify DATA); the hash must be computed after stamping,
  // otherwise the same modification is counted as "changed" twice. See the note on stampSyncItemsForUpload.
  stampSyncItemsForUpload();
  const h = hashData();
  if(h === _lastUploadedHash && !force){
    // No material change since the last successful upload → skip this PUT and save KV writes
    if(showToast) toast('数据未变化，无需上传');
    return true;   // Content matches the cloud → treat as success
  }
  try{
    /* 🔴 SYNC-FIX-1 change ①: a full PUT must first actually obtain official content; if it can't, **don't send a single byte**.
       The old implementation only did `await ensureStatic()` and ignored the return value — on load failure / offline / slow network it carried on anyway,
       `stripCloudFields` removed speaking / writingPhrases, the server overwrote everything, and the cloud question bank
       (including her answers) plus the shipped corpus vanished on the spot. That's exactly what the SSR sandbox showed: it returned true, with neither field in the PUT.
       Exception: opts.allowMissingOfficial — only the "explicitly clear data" path passes it (that path is meant to clear the cloud in the first place;
       if the gate blocked it, old cloud data would merge back in full on the next poll, making the clear pointless — a data-resurrection level issue). */
    if(!opts.allowMissingOfficial && !(await officialContentReady())){
      _pendingUpload = true;
      if(!_firstPendingAt) _firstPendingAt = Date.now();
      _scheduleOfficialRetry();
      if(showToast) toast('官方题库/写作素材还没加载好，本次先不覆盖云端（稍后自动重试）');
      return false;
    }
    const _payload = stripCloudFields(DATA);   // v7.1: store it in a variable first — on success, record its hash as the "self-echo" baseline
    const putBody = { data: _payload, ts: Date.now(), deviceId: getDeviceId() };
    // ⭐ Optimistic locking: include baseTs only when the cloud version is known (0 = not known yet → omit it, preserving the old unconditional-overwrite semantics)
    if(_cloudBaseTs && !opts.noLock) putBody.baseTs = _cloudBaseTs;
    const [res, body] = await syncApi('PUT', putBody);
    if(res.status === 404) throw new Error('云端未启用（需先部署 Functions）');
    if(res.status === 503) throw new Error('云端存储未绑定（Cloudflare 后台需绑定 SYNC_KV）');
    if(res.status === 401){
      setAuthToken('');   // Token is no longer valid; clear it so the settings page shows "login required"; never touch local data
      throw new Error('登录已过期，请到「设置 → 云端同步」重新登录');
    }
    if(res.status === 409){
      // ⭐ 9/30 core fix: another end (another device / another tab) wrote during the interval.
      //    Never hard-overwrite — pull it down, merge, then retry against the new version. At most 2 times to prevent an infinite loop.
      const tries = (opts.retry || 0) + 1;
      if(tries <= 2){
        /* SET-GROW-1 (10-27, her second bug report): this transient progress text **must not be written into #syncStatus** —
           the identity card grows taller when the text appears and shrinks again when it disappears, so every time she opened settings she saw it "suddenly get taller".
           All progress goes through toast (a site-wide existing component); the status line is reserved for errors and real results. */
        if(window.toast) window.toast('云端有新版本，先合并再上传…');
        const dl = await cloudDownload(true);
        // cloudDownload has already updated _cloudBaseTs to the server's latest ts; on failure report the real reason, don't claim a retry happened
        if(dl) return await cloudUpload(showToast, true, { retry: tries, noLock: opts.noLock, allowMissingOfficial: opts.allowMissingOfficial });
        throw new Error('云端冲突后重新下载失败，请先检查登录状态/网络，再点「立即同步」');
      }
      throw new Error('云端在此期间被其他设备更新，已自动重试仍未成功，请点「立即同步」再试一次');
    }
    if(!res.ok){
      const detail = body && body.error ? body.error : ('HTTP ' + res.status);
      throw new Error(detail);
    }
    DATA.settings.lastSyncTs = Date.now();
    _lastUploadedHash = hashData();   // ⭐ 9/19: recompute the baseline after success — lastSyncTs changes itself at the moment the upload succeeds, so reusing the pre-upload snapshot h makes every later comparison mismatch and hash dedup useless
    _lastUploadedCloudHash = hashData(_payload);   // v7.1: self-echo baseline (the cloud holds exactly this; a later fetch with the same hash = our own upload, no longer treated as "cloud update" and merged)
    _lastPutAt = Date.now();
    /* KV-01: continuous writes progressively back off 6→10→17→20s; PUT_GAP_MAX doesn't exceed CLOUD_MAX_WAIT, so the hard deadline can't be bypassed by a second wait.
       Manual Sync now (showToast=true) is exempt. */
    if (showToast === true) _putGap = PUT_GAP_MIN;
    else _putGap = Math.min(PUT_GAP_MAX, Math.max(PUT_GAP_MIN, _putGap * PUT_GAP_STEP));
    // A successful PUT means "the cloud's current content is known": the next PUT can use it directly as the optimistic-lock baseline,
    // Polling can also short-circuit (saving one full download)
    if(body && body.ts) _cloudBaseTs = Number(body.ts) || _cloudBaseTs;
    if(body && body.hash) _lastCloudHash = String(body.hash);
    if(_syncBC){ try{ _syncBC.postMessage({ t:'uploaded', id:_tabId }); }catch(e){} }
    if(showToast) toast('已上传到云端');
    /* SYNC-NOOK-1 (10-27): a successful upload **no longer writes a persistent green checkmark to the identity card**.
       At 10:1x she pointed at a screenshot: "Remove that green check from the settings page; it doesn't need to be shown."
       Same reasoning as her 10/5 stance — "'Auto sync on' next to 'logged in' doesn't need to be displayed, it's on by default anyway":
       **success is the default expectation, no need to keep telling her**; the transient feedback is already provided by the toast above.
       Note: leave syncSetStatus itself and the error channel untouched (other call sites still use them). */
    syncSetStatus('', 'ok');
    renderLastSync();
    return true;
  }catch(e){
    const size = Math.round(JSON.stringify(DATA).length / 1024);
    const msg = e.message + '（本机数据约 ' + size + ' KB）';
    if(showToast) toast('云端上传失败：' + msg);
    syncSetStatus('同步失败：' + msg, 'error');
    renderLastSync();
    // After failure restore the pending-upload flag: on beforeunload/backgrounding flushCloudUpload can still try a sendBeacon flush;
    // otherwise clearing the flag on failure leaves this batch with no notice and no flush path (a silent-loss window).
    // Also push the maxWait anchor to "now", so after a failure _firstPendingAt doesn't stay overdue → every hubSave retries instantly and blows through the quota.
    _pendingUpload = true;
    _firstPendingAt = Date.now();
    return false;
  }
}
/* Before the page closes or goes to the background, if there are still unuploaded changes, try one upload.
   sendBeacon can't carry custom headers, so credentials go only in this POST's JSON body (token field),
   never in the URL / logs; the backend /api/sync parses that field before authentication. When data exceeds 60KB, don't force the send in
   beforeunload (it would fail or block); it will auto-flush within 60s the next time the page opens, or via manual sync. */
function flushCloudUpload(){
  if(!_pendingUpload) return;
  if(!DATA.settings.autoSync || !DATA.settings.syncCode) return;
  const tok = authToken();
  if(!tok) return;   // Not logged in: no credentials to send
  /* 🔴 SYNC-FIX-1 change ③: the close-page flush is subject to the same readiness gate (path C of the SSR fix ticket).
     The old implementation called stripCloudFields + sendBeacon directly, didn't even call ensure, and immediately wrote _lastUploadedCloudHash —
     with no idea whether the server received it, yet treating it as "uploaded". When not ready: send no beacon, write no hash, keep pending,
     and let the next page open flush it via _scheduleOfficialRetry / the normal cadence. */
  if(!_officialReadyState()){ try{ _scheduleOfficialRetry(); }catch(e){} return; }
  try{
    stampSyncItemsForUpload();   // The close-page/background flush also needs stamping first so the cloud gets timestamps
    const _payloadObj = { data: stripCloudFields(DATA), ts: Date.now(), deviceId: getDeviceId() };
    /* The close-page flush also uses optimistic locking: without baseTs the server overwrites unconditionally, potentially rolling back data just written by another device in full.
       A beacon can't read the response (409 isn't visible), so even after sending we don't write the self-echo hash; leave conflict handling to the next normal sync. */
    if(_cloudBaseTs) _payloadObj.baseTs = _cloudBaseTs;
    const payload = JSON.stringify(_payloadObj);
    if(payload.length > 60 * 1024) return; // sendBeacon couldn't send it; hand it to the next automatic upload or manual sync
    /* sendBeacon can't carry custom headers; put the token in the POST body so credentials never appear in the URL/logs.
       On failure (including false / a thrown error) never write an "uploaded" baseline; leave _pendingUpload for the next automatic/manual sync flush,
       so this batch isn't treated as synced just because the page closed. */
    let sent = false;
    try{
      sent = !!navigator.sendBeacon('/api/sync', new Blob([JSON.stringify(Object.assign({}, _payloadObj, { token: tok }))], { type: 'application/json' }));
    }catch(e){ sent = false; }
    /* Don't write _lastUploadedCloudHash: the beacon's response (409/401) can't be read, so writing it would treat a failure as synced. */
  }catch(e){}
}
window.addEventListener('beforeunload', flushCloudUpload);
document.addEventListener('visibilitychange', () => {
  if(!document.hidden) return;
  // ⭐ 9/19 fix for "switching devices loses part of the reviewed words": when backgrounding with data over 60KB (a full word bank always exceeds it),
  // flushCloudUpload's sendBeacon silently gives up → the last batch of changes never reaches the cloud.
  // Switch to a direct async PUT: a backgrounded page is still alive so fetch can complete; on success _pendingUpload is cleared,
  // The beforeunload sendBeacon fallback skips automatically (naturally preventing duplicate uploads); on failure restore pending for next time.
  if(_pendingUpload && typeof cloudUpload === 'function'){ try{ cloudUpload(false); }catch(e){} return; }
  flushCloudUpload();
});
/* ===== Field-level merge (replaces full overwrite so two devices no longer erase each other's progress) ===== */
/* ===== 🔴 D-2 (10-24) The "fact sheet" of sync fields is split across two files, each covering half =====
   This list (SYNC_ARRAY_FIELDS) covers only the fields that go through the **generic** logic of `_mergeArray()` in `common-merge.js`.
   ⚠️ There are another 6 categories merged **separately** in `mergeData()` in `js/common-merge.js` — they are not listed here,
      but they are equally official members of cross-device sync. Reading only this list would lead one to wrongly conclude that "words are not synced" (that is the most critical sync data on the entire site).

   | Field | Merge function in common-merge.js | Rule in one sentence |
   |---|---|---|
   | `words`      | `_mergeWords()`      | Case-insensitive by `en`, take the "more mastered" version field by field |
   | `plans`      | `_mergePlans()`      | Take the union by `date` + item `id` |
   | `checkins`   | (Set dedupe)         | Date strings deduped and unioned |
   | `materials`  | `_mergeMaterials()`  | Material cards unioned by `id` |
   | `coachMem`   | (cap 40)             | AI coach long-term memory unioned by `text`, at most 40 entries |
   | `activeTimer`| `_mergeActiveTimer()`| Take the newer version by `timerId` + heartbeat `lastBeat` |

   🔴 **When adding/changing/removing any sync field, check both files**: adding an entry to this list ≠ it will be merged correctly
      (those 6 categories each have dedicated rules; pushing them into SYNC_ARRAY_FIELDS to go through generic `_mergeArray` will break their rules and lose data outright);
      conversely, if you add a dedicated merge in common-merge.js, come back here and add a comment line too, otherwise the next person will miss it again.
   This section **only adds comments**; not a single line of logic was changed (those dedicated merge logics work). */

/* plans/checkins have been changed to special-case merging (_mergePlans / Set dedupe), not in the generic array */
/* Sync field whitelist (personal data, merged across devices).
 * ⚠️ Writing templates (writing) are still official shared question sets and are not synced (to avoid a template deleted manually being overwritten from the other end).
 * ⚠️ Speaking question bank (speaking) [now included in sync] — the user requested that speaking topic-chaining answers / practice records be restored across devices.
 *    It was previously excluded because of "clearing cache turned it into 101 questions", but v20260823u changed mergeSpeakingKeepAnswers to backfill by id,
 *    so there is no longer any risk of old dirty question banks resurrecting; sync is therefore enabled. On merge, answers are backfilled bidirectionally by id, while question stems follow the official version. */
/* ⬆️ SYNC_ARRAY_FIELDS has been moved forward to js/data.js (COMMON-JS-SPLIT-1 item 1, 10-30) —
   this file and common-merge.js read the global window.SYNC_ARRAY_FIELDS directly; it is no longer declared here. */
/* Strip fields that are "officially shared and should not be synced by individuals" (writing templates only) before upload/merge, leaving the rest of DATA logic unchanged.
 * Note: speaking is now included in sync and is no longer stripped. */
/* ── Writing factory content loaded on demand (second step of first-screen slimming, 2026-10-17)──────────────────────────

   Writing templates + starter corpus have been moved from js/data.js, which every page had to download, to js/factory-writing.js (~20KB brotli).
   ⚠️ Idempotency: soft navigation back and forth calls this repeatedly (on 10/17 the speaking on-demand load hit a real regression: "script appended twice → top-level const redeclared → entire page blank"), so dedupe with a fixed id + a window anchor. */
const FACTORY_WRITING_SRC = 'js/factory-writing.js?v=20261023b';
/* ── DATA-1 (10-26) speaking question bank loaded on demand ────────────────────────────────────────
   The 89 official questions (brotli ~21KB) have been moved from js/data.js, which every page had to download, to js/data-static.js:
   speaking.html references it directly with <script defer>; other pages pull it via the loader below "after the page is available".
   ⚠️ Idempotency: same as factory-writing — fixed id + window anchor, so soft navigation back and forth does not append twice. */
const DATA_STATIC_SRC = 'js/data-static.js?v=20261117a';
if(typeof HUB_FACTORY !== 'undefined' && !HUB_FACTORY.loadStatic){
  HUB_FACTORY.loadStatic = function(cb){
    const done = ok => { try{ cb(ok); }catch(e){ console.error('[static] 回调异常：', e); } };
    const exist = document.getElementById('hubDataStatic');
    if(exist){
      if(HUB_FACTORY.readyStatic) return done(true);
      exist.addEventListener('load', () => done(!!HUB_FACTORY.readyStatic));
      exist.addEventListener('error', () => done(false));
      return;
    }
    if(typeof SPEAKING_BANK !== 'undefined' && SPEAKING_BANK && SPEAKING_BANK.length){
      return done(!!HUB_FACTORY.readyStatic);   // already in place by other means
    }
    const s = document.createElement('script');
    s.id = 'hubDataStatic';
    s.src = DATA_STATIC_SRC;
    s.async = true;
    s.onload = () => done(!!HUB_FACTORY.readyStatic);
    s.onerror = () => { console.error('[static] 口语题库加载失败（下次会重试）'); done(false); };
    document.head.appendChild(s);
  };
}
if(typeof HUB_FACTORY !== 'undefined' && !HUB_FACTORY.loadWriting){
  HUB_FACTORY.loadWriting = function(cb){
    const done = ok => { try{ cb(ok); }catch(e){ console.error('[factory] 回调异常：', e); } };
    const exist = document.getElementById('hubFactoryWriting');
    if(exist){                                   // already included (soft navigation/retry/static tag): just wait for it to be ready
      if(HUB_FACTORY.readyWriting) return done(true);
      exist.addEventListener('load', () => done(!!HUB_FACTORY.readyWriting));
      exist.addEventListener('error', () => done(false));
      return;
    }
    const s = document.createElement('script');
    s.id = 'hubFactoryWriting';
    s.src = FACTORY_WRITING_SRC;
    s.async = true;
    s.onload = () => done(!!HUB_FACTORY.readyWriting);
    s.onerror = () => { console.error('[factory] 写作出厂内容加载失败（下次会重试）'); done(false); };
    document.head.appendChild(s);
  };
}

function stripCloudFields(d){
  const c = Object.assign({}, d);
  delete c.writing;    // Writing templates: identical for all users, always use the local default templates
  /* 2026-10-17 second step of first-screen slimming: when factory content (starter corpus) is not in place, the local field is empty —
     never upload an empty array, or it will "clear the cloud starter corpus". Uploading resumes naturally once ready. */
  if(typeof HUB_FACTORY !== 'undefined' && !HUB_FACTORY.fieldReady('writingPhrases')) delete c.writingPhrases;
  /* DATA-1 (10-26): same for the speaking question bank (speaking) — when the bank is not in place, local speaking is empty/stale,
     uploading it = wiping those 89 cloud questions along with her answers. Uploading resumes naturally once ready. */
  if(typeof HUB_FACTORY !== 'undefined' && !HUB_FACTORY.fieldReady('speaking')) delete c.speaking;
  /* design/62: AI Key must never land in the cloud.
     ⚠️ Must shallow-copy settings before deleting — c.settings and DATA.settings are the same reference;
     deleting c.settings.relayToken directly would also delete the local Key and break AI functionality site-wide on the spot. */
  if(c.settings && typeof c.settings === 'object'){
    c.settings = Object.assign({}, c.settings);
    delete c.settings.relayToken;
  }
  /* Route drafts stay local only: not synced, not sent to the cloud, to avoid unsaved content overwriting the current route on another device. */
  if(c.route && typeof c.route === 'object'){
    c.route = Object.assign({}, c.route);
    delete c.route.draft;
    delete c.route.migration;
  }
  return c;
}
/* Settings fields allowed to sync across devices.
   Note: pronunciationScore (pronunciation score) / fluencyScore (self-reported fluency score) / theme (theme) / chimeOnDone (completion chime) are included in sync.
   ⚠️ relayToken (AI Key) is **no longer synced** since design/62: stripped at the upload exit stripCloudFields and stripped again server-side;
   after switching devices / clearing cache you must re-enter the Key locally once. Reason: the account is all the credentials; a Key in the cloud means its quota can be taken away with the account.
   syncCode is the account identifier itself and is not synced again; autoSync is a local switch and does not sync across devices (by design: binding an account means auto-sync).
   Merge rules are in mergeData: an empty value (unfilled/cleared) never overwrites a filled value on the other side, eliminating "empty value with a newer timestamp flushing the local Key". */
/* 9/26: Added practiceCfg — the whole vocabulary-learning settings set (daily study cap dailyCap / question types / number of options / auto pronunciation …)
   was previously absent from the whitelist, meaning "vocabulary settings did not cross devices at all": change the cap to 200 on the computer and the phone still had the old value.
   ⚠️ Required companion change: practice.js pcSave must stamp _fieldTs.practiceCfg itself, otherwise both ends have timestamp 0 →
   merge takes the "same timestamp, cloud wins" branch → the cap just changed locally is immediately overwritten by the stale cloud value. */
/* ⬆️ SYNC_SETTINGS_FIELDS has been moved forward to js/data.js (COMMON-JS-SPLIT-1 item 1, 10-30); the purpose comments for the fields above are kept. */

/* ===== Sync entry timestamp maintenance (fixed 9/17: _mergeArray missing timestamps meant cloud changes never merged in)=====
   Root cause: _mergeArray decides "newer wins" by ts/updatedAt, but most entries of the 11 sync arrays have only an id and
   no timestamp at all → tsOf is always 0, 0>0 is false → once a same-id entry exists locally it permanently suppresses the cloud,
   and changes from the other device never merge in (reproduced on 11/11 arrays in testing; Zhizhi confirmed both devices were in use).
   Solution: detect changed entries by "content fingerprint" at the upload exit and fill in updatedAt (avoiding the hubSave hot path, which writes to disk too often):
   - First sight (no snapshot) → record the snapshot only, do not stamp, to prevent old historical data from suddenly becoming "newest" and overwriting the other end;
   - Fingerprint differs from last time → treat as just changed locally → updatedAt = now;
   - Fingerprint identical → leave untouched (idempotent, no meaningless PUT).
   Snapshots live in an in-memory Map (not stored in DB, not uploaded; the fingerprint excludes updatedAt/ts itself to avoid self-reference). */
var _syncStampSnap = new Map();
function _stampSyncItemFp(it){
  const c = Object.assign({}, it);
  delete c.updatedAt; delete c.ts;
  try { return JSON.stringify(c); } catch(e){ return null; }
}
function _stampSyncItemKey(f, it, fp){
  return f + '|' + (it && it.id != null ? ('id:' + it.id) : (it && it.ts != null ? ('ts:' + it.ts) : ('h:' + fp)));
}
/* Called before upload: stamp updatedAt on entries changed locally. Returns the number of stamped entries. */
/* 11-07 SYNC-LINK-1: for sync entries with no stable identity, add a constant id at the upload exit.
   Root cause (reproduced in testing, spanning two layers): _mergeArray uses
   'h:'+JSON.stringify(it) as the pairing key for entries with "no id and no ts"; this function writing updatedAt into the same entry —
   the key changes on the spot. As a result the local old version and the cloud new version of the same record never pair up at the other end,
   and every change duplicates a copy (dictationLogs went from 1 entry to 2, and only ever grows).
   The dictation logs at corpus.js:634 are exactly this "no id, no ts" pattern, as are old data like sessions.
   After adding a stable id once: this function recognizes changes by 'id:', the merge layer pairs by 'id:' and newer updatedAt wins,
   so both layers use the same convention; the id is generated once from the "first-seen content fingerprint" and stays constant thereafter regardless of content/timestamp changes (idempotent).
   Duplicate records with identical content (the same dictation) naturally converge, consistent with data.js trimDictationDupes.
   ⚠️ The fingerprint _stampSyncItemFp already excludes updatedAt/ts, so "one end stamped, the other not" still yields the same id and converges.
   ⚠️ Old-data transition: after the upload that adds the id, the other end still holds the old id-less entry — at most one duplicate; on that end's next upload it will produce
   the same id (same content fingerprint), then both ends agree and newer-wins converges to 1 entry — no data migration needed. */
function _ensureSyncItemId(f, it, fp){
  if(it.id != null || it.ts != null) return false;   // already has a stable identity (id or ts as key), leave it alone
  let h = 5381; const s = f + '|' + fp;
  for(let i = 0; i < s.length; i++) h = ((h << 5) + h) + s.charCodeAt(i);
  it.id = 'sg' + (h >>> 0).toString(36);
  return true;
}
function stampSyncItemsForUpload(){
  const now = Date.now();
  let touched = 0;
  for(const f of SYNC_ARRAY_FIELDS){
    const arr = DATA[f];
    if(!Array.isArray(arr)) continue;
    for(const it of arr){
      if(!it || typeof it !== 'object') continue;
      const fp = _stampSyncItemFp(it);
      if(fp == null) continue;
      if(_ensureSyncItemId(f, it, fp)){
        // just added an id: rebuild the snapshot with the new fingerprint including id (no stamp), otherwise next time the "extra id" is misjudged as a change
        const fp1 = _stampSyncItemFp(it);
        _syncStampSnap.set(_stampSyncItemKey(f, it, fp1), fp1);
        continue;
      }
      const key = _stampSyncItemKey(f, it, fp);
      const prev = _syncStampSnap.get(key);
      if(prev === undefined){ _syncStampSnap.set(key, fp); }        // first sight: record the snapshot only
      else if(prev !== fp){ it.updatedAt = now; _syncStampSnap.set(key, fp); touched++; }
    }
  }
  return touched;
}
/* Called after the merged cloud result is written back: rebuild snapshots from the merge result.
   Otherwise the cloud version's fingerprint differs from the local old snapshot → the next upload wrongly stamps cloud-originated entries with local timestamps,
   sending them back to the other end and creating a round of meaningless overwrites and "merged N places" noise. */
function refreshSyncStampSnap(){
  _syncStampSnap.clear();
  for(const f of SYNC_ARRAY_FIELDS){
    const arr = DATA[f];
    if(!Array.isArray(arr)) continue;
    for(const it of arr){
      if(!it || typeof it !== 'object') continue;
      const fp = _stampSyncItemFp(it);
      if(fp == null) continue;
      _syncStampSnap.set(_stampSyncItemKey(f, it, fp), fp);
    }
  }
}

/* Safely read a number: non-finite → 0 */
function _num(x){ const n = Number(x); return isFinite(n) ? n : 0; }
/* When comparing before/after merge for a "real change", exclude activeTimer's heartbeat fields (lastBeat/updatedAt),
   otherwise every 30s poll at the other end picking up a refreshed lastBeat is judged "updated" → frequent "merged N places" popups
   + repeated hub:data-merged renders. Timer start/end (timerId/ended changes) are still judged as changes. */
function _stripBeat(d){
  if(!d || !d.activeTimer) return d;
  const c = Object.assign({}, d);
  c.activeTimer = Object.assign({}, d.activeTimer);
  delete c.activeTimer.lastBeat;
  delete c.activeTimer.updatedAt;
  return c;
}
/* Take the later date/number (ISO date string or timestamp both fine; empty value counts as oldest) */
function _later(a, b){
  const av = (a == null || a === '') ? '' : a;
  const bv = (b == null || b === '') ? '' : b;
  return (av >= bv) ? av : bv;
}
/* Vocabulary learning: keyed by en (case-insensitive), take the "more mastered" state field by field, losing no progress from either end.
   Returns {arr, changes}: changes = words newly added from cloud + existing words updated by cloud (more mastered / cn filled in) */
/* "Objective progress fields" governed by resetEpoch: the group with the larger epoch wins wholesale (see words.js resetWordProgress comment).
   ⚠️ hardWord / keyWord are not included — subjective annotations, not cleared on reset, always take OR.
   ⚠️ cn / pos / ipa are content fields and are merged by the preference rules below regardless of epoch (refactor must not roll back definitions). */
/* ⬆️ WORD_PROG_FIELDS has been moved forward to js/data.js (COMMON-JS-SPLIT-1 item 1, 10-30). design/77: dh/dd win or lose as a group with resetEpoch. */

/* ═══ SYNC-FIX-1: once official content is ready, re-queue pending items that were held back because it was not ready ═══
   Why needed: while not ready, uploads were blocked and pending remained, but if hubSave is never triggered again there is never another scheduling.
   Readiness is a "one-off event"; hooking it here is safest (both gates call this when each becomes ready; repeated calls are idempotent). */
(function(){
  if(typeof HUB_FACTORY === 'undefined' || !HUB_FACTORY) return;
  var kick = function(){
    try{
      if(!_officialReadyState()) return;      // the other gate is not ready yet, wait for it
      _officialRetryStep = 0;
      if(_pendingUpload) scheduleCloudUpload();
    }catch(e){}
  };
  if(typeof HUB_FACTORY.onStaticReady === 'function') HUB_FACTORY.onStaticReady(kick);
  if(typeof HUB_FACTORY.onWritingReady === 'function') HUB_FACTORY.onWritingReady(kick);
})();
