/* ── Active-timer state: must live on window, not as a script-level var ──────────────────
   Root cause (state-loss bug): runPageScript re-runs this script with window.eval, so the script-level
   `var active` is re-declared and reset to null on every eval → when soft navigation jumps back to the
   timer page via the timer module card, the old active is wiped; if the cloud mirror (persistMirror goes through hubSave's debounced upload)
   hasn't synced yet, or the local anchor is read at the wrong time, the ready-restore logic can't find the active state → the timer resets to zero.
   Fix: active lives permanently on window.active, preserving the real state across eval re-runs; this script no longer declares a
   local active, and all reads/writes go directly through window.active.
   The timer heartbeat handle window.__timerTick likewise hangs on window; on page entry clear the previous one first to avoid orphaned overlapping runs. */
window.active = window.active || null;

/* ── Monotonic clock wrapper (integer nanoseconds): isolates system clock changes / NTP jumps / timezone crossings ──
   Only this is used to compute elapsed time; wall-clock(startTs) is only used for "day-crossing settlement / the stored date" and does not participate in the elapsed calculation.
   Returns BigInt nanoseconds. Browsers use performance.now(), Node uses hrtime.bigint(). */
function monoNowNs(){
  try{
    if(typeof performance !== 'undefined' && performance.now){
      return BigInt(Math.round(performance.now() * 1e6));
    }
    if(typeof process !== 'undefined' && process.hrtime && process.hrtime.bigint){
      return process.hrtime.bigint();
    }
  }catch(e){}
  return BigInt(Date.now()) * 1000000n; // Fallback (still affected by clock changes; last resort only)
}
/* Monotonic regression clamping: in the rare environment where hrtime regresses abnormally, don't update lastMono, to avoid negative elapsed time */
let _lastMono = monoNowNs();
function safeMonoNowNs(){
  const m = monoNowNs();
  if(m < _lastMono) return _lastMono;
  _lastMono = m;
  return m;
}

/* ── Timer heartbeat: must hang on window ────────────────────────────────────
   Soft navigation (common.js runPageScript) re-runs this script with window.eval; the setInterval from each eval
   does not stop automatically, and the previous one still holds the old DOM's #liveTimer and keeps writing →
   the symptom is "the timer keeps running after clicking stop / several copies run at once / the numbers jump around".
   Use the globally unique handle window.__timerTick; on every page entry clear the previous one first to kill the root cause. */
function stopTick(){
  if(window.__timerTick){ clearInterval(window.__timerTick); window.__timerTick = null; }
}
function startTick(){
  stopTick();
  window.__timerTick = setInterval(() => { updateTimer(); updateRemoteTimer(); renderTsToday(); }, 1000);
}

/* ── Single source of truth: the cloud mirror DATA.activeTimer ───────────────────────────────
   Structure (v2):
     { timerId, ownerDevice, moduleId, moduleName, subId, subName,
       startTs, paused, pauseStart, pauseAccum, targetSec, mode,
       updatedAt, lastBeat, ended }
   - timerId: globally unique, unchanged within one timer lifecycle (the same copy across devices)
   - ownerDevice: the deviceId of the device that started it; non-owner devices only read, never write
   - lastBeat: the heartbeat the owner renews every 5s; in the running state, exceeding REMOTE_MS(90s) means the owner is offline (the paused state is never judged offline, so a long pause won't be mistakenly taken over)
   - ended: true means settled; on seeing it both sides clear local state and stop renewing/restoring
   The local ACTIVE_KEY serves only as a "restore anchor" and does not participate in the cross-device freshness comparison (the old logic comparing by updatedAt
   could mistakenly resurrect an already-ended timer as a "newer ongoing one", which was one of the root causes of the double-counting bug). */
const REMOTE_MS = 90000; // Remote timer "displayable / online" window: far larger than the 30s polling interval, so a normal polling gap isn't misjudged as offline or taken over
function getDeviceId(){
  try{
    let id = localStorage.getItem('hub_device_id');
    if(!id){ id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2,7); localStorage.setItem('hub_device_id', id); }
    return id;
  }catch(e){ return 'd' + Date.now().toString(36); }
}

/* Write the local restore anchor (called only when this device holds the active timer; used to recover after a refresh; not part of the cloud-side judgment) */
function persistLocalActive(){
  if(!window.active) return;
  saveActive({ timerId: window.active.timerId, ownerDevice: window.active.ownerDevice, moduleId: window.active.moduleId, subId: window.active.subId,
    moduleName: window.active.moduleName, subName: window.active.subName,
    startTs: window.active.startTs, startMonoNs: window.active.startMonoNs || null,
    paused: window.active.paused, pauseStart: window.active.pauseStart, pauseStartMonoNs: window.active.pauseStartMonoNs || null,
    pauseAccum: window.active.pauseAccum, pauseAccumMonoNs: window.active.pauseAccumMonoNs || 0,
    targetSec: window.active.targetSec || null, mode: window.active.mode || 'up', updatedAt: window.active.updatedAt, lastBeat: window.active.lastBeat });
}

/* Write the cloud mirror (single source of truth). Called only when "this device is the owner and the timer has not ended". */
var __lastMirrorFullSave = 0;      // Time of the last full-database write to disk (heartbeat throttle anchor; lifecycle events reset it)
function mirrorFields(){
  if(!window.active) return;
  window.active.updatedAt = Date.now();
  window.active.lastBeat = Date.now();
  DATA.activeTimer = {
    timerId: window.active.timerId, ownerDevice: window.active.ownerDevice,
    moduleId: window.active.moduleId, moduleName: window.active.moduleName, subId: window.active.subId, subName: window.active.subName,
    startTs: window.active.startTs, paused: window.active.paused, pauseStart: window.active.pauseStart, pauseAccum: window.active.pauseAccum,
    targetSec: window.active.targetSec || null, mode: window.active.mode || 'up',
    updatedAt: window.active.updatedAt, lastBeat: window.active.lastBeat, ended: false
  };
}
function persistMirror(){
  if(!window.active) return;
  mirrorFields();
  __lastMirrorFullSave = Date.now();
  hubSave();   // Goes through the debounced upload; the other side sees it within 30s
}
/* Heartbeat-only (9/18 smoothness): the in-memory mirror is fresh on every tick, while the full-database disk write is throttled to ≥30s once.
   Before: the heartbeat ran persistMirror→hubSave every 5s, serializing and writing the whole database to disk; a measured ~24ms per write for a 4000-word / 1.25MB database
   = ~284ms of main-thread occupancy per minute while timing, the largest steady-state jank source on the whole site. Throttling rationale:
   ① F5 recovery uses the local ACTIVE_KEY anchor (persistLocalActive, written on lifecycle events) and doesn't depend on the mirror's full-database freshness;
   ② the running elapsed is computed live from the startTs anchor; the mirror's intermediate state has no field that needs to hit disk every tick;
   ③ the cloud visibility cadence is decided by hubSave's 60s debounce + 3min maxWait, so the local throttle doesn't change the actual upload frequency;
   ④ the other side's offline-judgment window is REMOTE_MS=90s, and 30s-level disk freshness is still within the safe margin. */
function persistMirrorBeat(){
  if(!window.active) return;
  mirrorFields();
  if(Date.now() - __lastMirrorFullSave >= 30000) persistMirror();
}
/* Broadcast end (with the timerId; the other side clears local state after merging and does not persist again) */
function broadcastEnded(timerId){
  DATA.activeTimer = { timerId: timerId || (window.active && window.active.timerId) || null, ended: true, updatedAt: Date.now(), lastBeat: 0 };
  hubSave();
}
/* Whether the mirror is "displayable" (read-only display on this side): not ended, and not held by this device;
   the paused state is always displayable (a pause is intentional idling and should not be misjudged as offline); the running state requires lastBeat within REMOTE_MS */
function remoteShowable(m){
  if(!m || m.ended || !m.timerId) return false;
  if((m.ownerDevice || '') === getDeviceId()) return false;
  if(m.paused) return true;
  return (Date.now() - _num(m.lastBeat)) < REMOTE_MS;
}
/* Whether to "take over" an offline device: only when in the running state and lastBeat has expired (never take over a paused state, otherwise a long pause would be mistakenly grabbed) */
function shouldTakeover(m){
  if(!m || m.ended || !m.timerId) return false;
  if((m.ownerDevice || '') === getDeviceId()) return false;
  if(m.paused) return false;
  return (Date.now() - _num(m.lastBeat)) >= REMOTE_MS;
}
/* Whether the mirror is held by "someone else" and this side should be read-only (used to disable starting a new timer from other module cards) */
function mirrorHeldByOther(m){ return remoteShowable(m); }

function setModeUI(mode){
  /* W-TIMER (10-25): after the re-layout per the design, the segment buttons' "selected" visual is controlled by .tm-on
     (design/_T-timer_精确样式.css ("exact styles") has only this one rule).
     .active is kept — the page's old code still reads the current mode by it (:508, same on the plans page). */
  document.querySelectorAll('#modeSeg .seg-btn').forEach(b => {
    const on = b.dataset.mode === mode;
    b.classList.toggle('active', on);
    b.classList.toggle('tm-on', on);
  });
}

/* Locally synthesized soft chime: Web Audio oscillator, no audio files introduced (works offline, no licensing/loading issues) */
var audioCtx = null;
function ensureAudio(){
  try{
    if(!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if(audioCtx.state === 'suspended') audioCtx.resume();
  }catch(e){}
}
function playChime(){
  try{
    if(!audioCtx) return;
    const t0 = audioCtx.currentTime;
    [[660,0],[880,0.18]].forEach(([f,dt]) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + dt);
      g.gain.linearRampToValueAtTime(0.18, t0 + dt + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.5);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(t0 + dt); o.stop(t0 + dt + 0.55);
    });
  }catch(e){}
}
function doneNotify(title, body){
  try{
    if(DATA.settings.notifyOnDone && 'Notification' in window && Notification.permission === 'granted'){
      new Notification(title, { body });
    }
  }catch(e){}
}

/* Read-only display of a remote timer (called when someone else holds it and it is displayable): this device doesn't hold window.active;
   it computes locally from the cloud mirror's startTs / pause state and refreshes every second, so both ends show an identical real-time timer. */
function renderRemoteActive(){
  const m = DATA.activeTimer;
  if(!remoteShowable(m)) return false;
  const mName = resolveTimerNames(m).moduleName;
  $('#activeInfo').innerHTML = '📱 另一设备正在计时：<strong>' + escapeHtml(mName) + '</strong>';
  $('#stopBtn').disabled = true;
  $('#pauseBtn').disabled = true;
  window.__timerActive = true;
  updateRemoteTimer();   // Render once immediately (including the paused state), then startTick refreshes every second
  startTick();
  renderTimer();
  return true;
}
/* Remote timer refreshed every second: compute elapsed locally from the mirror's startTs + pause accumulation (same source as the owning side, consistent in real time) */
function updateRemoteTimer(){
  const m = DATA.activeTimer;
  if(!m || m.ended || (m.ownerDevice || '') === getDeviceId()) return;   // Only display another device's timer
  const liveTimer = $('#liveTimer');
  if(!liveTimer) return;
  const started = _num(m.startTs);
  let pause = _num(m.pauseAccum);
  if(m.paused && m.pauseStart) pause += (Date.now() - _num(m.pauseStart));
  const elapsed = Math.max(0, (Date.now() - started - pause) / 1000);
  const mode = m.mode || 'up';
  if(m.paused){
    liveTimer.textContent = '已暂停 ' + fmtHMS(pause);
    liveTimer.style.color = 'var(--muted)';
    $('#focusInfo').textContent = '在「' + (m.ownerDevice || '其他设备') + '」上已暂停 · 本机只读展示';
  } else if(mode === 'down' && m.targetSec){
    const remain = Math.max(0, m.targetSec - elapsed);
    liveTimer.textContent = fmtHMS(remain);
    liveTimer.style.color = remain <= 0 ? 'var(--med)' : 'var(--primary)';
    $('#focusInfo').textContent = '在「' + (m.ownerDevice || '其他设备') + '」上进行中 · 本机只读展示';
  } else {
    liveTimer.textContent = fmtHMS(elapsed);
    liveTimer.style.color = 'var(--primary)';
    $('#focusInfo').textContent = '在「' + (m.ownerDevice || '其他设备') + '」上进行中 · 本机只读展示';
  }
}

/* Module icons: monochrome linear SVG (emoji → SVG, consistent with the site-wide icon spec; used only on the timer page) */
const MOD_ICONS = {
  listening:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="4" height="7" rx="1.5"/><rect x="17" y="13" width="4" height="7" rx="1.5"/></svg>',
  reading:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5a2 2 0 0 1 2-2h5v16H6a2 2 0 0 0-2 2z"/><path d="M20 5a2 2 0 0 0-2-2h-5v16h5a2 2 0 0 1 2 2z"/></svg>',
  writing:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l1-4L15.5 5.5a2 2 0 0 1 3 3L8 19z"/><line x1="14" y1="7" x2="17" y2="10"/></svg>',
  speaking:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v10H9l-4 4z"/><line x1="8" y1="9" x2="15" y2="9"/></svg>',
  vocab:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4h12a2 2 0 0 1 2 2v14H8a2 2 0 0 1-2-2z"/><path d="M9 8h6M9 12h6"/></svg>'
};

/* One module = one chip + one small "Start" button (no more drilling into subtasks) */
function moduleCard(m){
  const running = window.active && window.active.moduleId === m.id;
  const heldByOther = mirrorHeldByOther(DATA.activeTimer);   // Compute only once, to avoid repeated checks in the same frame
  const otherRunning = (window.active && window.active.moduleId !== m.id) || heldByOther;
  const btnTxt = running ? '进行中' : (heldByOther ? '占用中' : '开始');
  const btnCls = running ? 'btn-primary running-badge' : 'btn';
  const disabled = otherRunning ? 'disabled' : '';
  const card = document.createElement('div');
  card.className = 'mod-card' + (running ? ' running' : '');
  card.innerHTML = '<div class="mod-ic">' + (MOD_ICONS[m.id] || m.icon) + '</div>' +
    '<div class="mod-name">' + m.name + '</div>' +
    '<button class="btn ' + btnCls + ' timer-start" data-mod="' + m.id + '" ' + disabled + '>' + btnTxt + '</button>';
  return card;
}

function renderTimer(){
  /* 🔴 W-TIMER (10-25): the five subject cards have been deleted — her exact words at 02:0x were "I said before to keep only the custom function,
     don't add the built-in timers", and the design's bar never had that row of cards anyway.
     This function used to render those five cards; now it **degenerates into an empty shell that just syncs the page state once**.

     ⚠️ Deliberately **keep this function and its 12 call sites** (:181/:434/:461/:540/:665/:708/:731/
        :745/:793/:817/:825): deleting them would throw ReferenceError at every one of them and the whole page's timer logic would collapse on the spot.
     ⚠️ moduleCard() / bindStartButtons() become dead code accordingly; **their function bodies are kept in this batch** (in case of rollback).

     What actually happens here now is three things (all idempotent — safe to call any number of times):
       ① assertModuleCustom() — adds the "custom" category to MODULES (needed by the "Start" button)
       ② bindStartBtn()       — the binding for the "Start" button in the bar (marks the element, doesn't bind twice)
       ③ body.timer-running   — the only original side effect still alive: controls the "idle hint" visibility
          (the 10/13 new-user walkthrough item; it originally relied on this function overwriting all start/stop paths every second — don't delete it) */
  assertModuleCustom();
  bindStartBtn();
  renderTsToday();
  try{ document.body.classList.toggle('timer-running', !($('#stopBtn') || {}).disabled); }catch(_){}
  /* The status pill's gray/bright states: before starting a timer it is a gray dot with gray text (.tm-idle), after starting it is a teal dot with teal text.
     The reason it's placed here is the same as timer-running — it covers all start/stop paths every second. */
  try{
    var wrap = document.getElementById('activeInfoWrap');
    if(wrap) wrap.classList.toggle('tm-idle', !!($('#stopBtn') || {}).disabled);
  }catch(_){}
}

/* ─────────── W-TIMER (10-25) timer page rework: three new pieces of logic ───────────
   Background: the five subject cards + duration quick-pick tiers were deleted; the main card gained a "Start" button and a today-focus row per the design. */

/* ① Add the "custom" category into MODULES.
   🔴 Why push here instead of changing js/data.js: **data.js is the shared layer (owned by Window A),
      changing it requires bumping all 20 pages**, while only the timer page needs this category. MODULES is a const array,
      so push is legal and leaves the existing five entries untouched.
   🔴 Who needs it: the first line of startSession is `const m = MODULES.find(x => x.id === moduleId);
      if(!m) return;` — without this category, clicking the "Start" button would **silently do nothing**.
   ⚠️ Soft navigation re-runs this script → use some() for idempotency; never push twice. */
function assertModuleCustom(){
  try{
    if(typeof MODULES === 'undefined' || !Array.isArray(MODULES)) return;
    if(MODULES.some(function(x){ return x && x.id === 'custom'; })) return;
    MODULES.push({ id:'custom', name:'自定义', icon:'✏️', color:'#7a8b99', children:[] });
  }catch(e){}
}

/* ② The "Start" button in the bar: pass the name in #tmTaskName as the custom task name to startSession.
   Duration / countdown-or-stopwatch still read the existing #goalMin / #modeSeg (startSession fetches them itself; not a line changed).
   ⚠️ Idempotent: the marker is set on the element (soft navigation replaces <main> with new elements and new markers), so it won't bind twice. */
function bindStartBtn(){
  var btn = document.getElementById('tmGo');
  if(!btn || btn.__wtimerBound) return;
  btn.__wtimerBound = true;
  btn.addEventListener('click', function(){
    if(typeof window.startSession !== 'function') return;
    if(window.active){ toast('已经在计时了 —— 先「结束并保存」，再开始新的'); return; }
    var ti = document.getElementById('tmTaskName');
    var nm = ti ? String(ti.value || '').trim() : '';
    window.startSession('custom', nm || '自定义任务');
  });
}

/* ③ "Today focused H hours M min · goal Z hours · N min left" on the right side of the status row.
   🔴 The formula is **line-for-line the same source as the home page's progress ring** (js/index.js:194-207) — a hard requirement of build spec §4.2;
      don't write a new set, otherwise we'd again get the self-contradiction of "the home page shows 3 hours, the timer page shows 2 hours 40 minutes":
        · Which entries are today = entries in DATA.sessions with date === todayKey()
        · Focused      = sum of durationSec over those entries (home's todays.reduce)
        · Goal         = DATA.settings.dailyGoalHours (home's goalH)
        · Left         = Math.max(0, Math.round((goalSec - totalSec) / 60)) minutes (same formula as home)
        · Rounding     = hours/minutes are both **floored** (home's hmParts is exactly Math.floor)
   ⚠️ Recomputed on every call, not cached — timer save on end / goal change / cloud merge all reflect immediately. */
function renderTsToday(){
  var el = document.getElementById('tsToday');
  if(!el) return;
  try{
    var tk = todayKey();
    var totalSec = (DATA.sessions || []).filter(function(s){ return s && s.date === tk; })
                     .reduce(function(a, s){ return a + (Number(s.durationSec) || 0); }, 0);
    var goalH = Number((DATA.settings || {}).dailyGoalHours) || 0;
    var h = Math.floor(totalSec / 3600), m = Math.floor((totalSec % 3600) / 60);
    var done = '<b>' + h + ' 小时 ' + m + ' 分</b>';       // Exactly the same notation as home (the h is written out even when it's 0)
    if(goalH > 0){
      var left = Math.max(0, Math.round((goalH * 3600 - totalSec) / 60));
      el.innerHTML = '今日已专注 ' + done + ' · 目标 ' + goalH + ' 小时 · ' +
        (left > 0 ? ('还差 ' + left + ' 分钟') : '已达标');
    } else {
      el.innerHTML = '今日已专注 ' + done + ' · 目标未设';
    }
  }catch(e){ el.textContent = ''; }
}

/* Today's study records: render the "today" timer entries in DATA.sessions into #recMiniGrid and refresh the total.
   Bug (user feedback): after a timer ends, the records area below doesn't refresh — the root cause is that after stopSession persisted, it only called
   renderTimer() (which refreshes the module cards) and never rendered the records area. This adds a standalone render function and calls it
   after stopSession persists + during ready initialization. */
/* The header "Today XhYm / N-day streak" chips have been deleted (she decided on 10/2) — the whole renderPhrChips function is retired;
   today's total / streak still exist in the "Today's study records" area below (recTotalMini / the review page). */

/* ---------- On 10/3 she decided: merge consecutive timings of the same project into one entry ----------
   Her exact words: "Isn't it currently that many separate intervals, timed separately? Since the consecutive ones are the same project,
   just record them in the same entry; it's just that there may be pauses and restarts in between... you can note how many times I got distracted."
   → "Don't split one project into so many entries; it looks too weird and too long. Of course, if another project is in between,
     then it's fine to separate them. I mean the consecutive ones can go in the same entry."

   Rules (she chose at 20:37):
   · Two **adjacent entries of the same project** (same moduleId + subName) with a gap of **≤5 minutes** → merge into one entry
   · Gap >5 minutes or a different project → start a new entry
   · After merging, label only "N segments" (the simplest wording; no negative words like "interrupted")
   · Delete by **whole entry** (remove all segments at once)

   ⚠️ **Only the rendering changes; not a single line of data is touched** — every entry in DATA.sessions stays as-is (including startTs/endTs/
      durationSec/pauseSec); the merge is computed in memory only, so:
      · Today's total, per-section stats, and the review-page formula are **completely unchanged**
      · Expanding the detail shows the original individual segments (hover title)
      · To go back to one entry per timing: just delete this function, zero data risk */
const REC_MERGE_GAP_MS = 5 * 60 * 1000;   // Within 5 minutes counts as "continuous"

/* Same-project check: same moduleId + same display name (subName may be undefined; both sides must tolerate that) */
function sameRecProj(a, b){
  if(!a || !b) return false;
  if(String(a.moduleId || '') !== String(b.moduleId || '')) return false;
  return String(a.subName || '') === String(b.subName || '');
}

/* Merge today's raw sessions into "display groups":
   Returns [{ id, name, durationSec, startTs, endTs, segCount, gapSec, segs:[original...] }] */
function mergeRecSessions(list){
  const arr = list.slice().sort((a, b) => (Number(a.startTs) || 0) - (Number(b.startTs) || 0));
  const groups = [];
  arr.forEach(s => {
    const sStart = Number(s.startTs) || 0;
    const prev = groups[groups.length - 1];
    const prevEnd = prev ? Number(prev.endTs) || 0 : 0;
    const gapMs = prev ? sStart - prevEnd : Infinity;
    if(prev && sameRecProj(prev.segs[0], s) && gapMs >= 0 && gapMs <= REC_MERGE_GAP_MS){
      // Consecutive same project → merge into the previous group
      prev.durationSec += Number(s.durationSec || 0);
      prev.endTs = Number(s.endTs) || prev.endTs;
      prev.gapSec += Math.max(0, Math.round(gapMs / 1000));
      prev.segs.push(s);
    }else{
      groups.push({
        id: (s.id || ('g' + sStart)), name: resolveTimerNames(s).subName || resolveTimerNames(s).moduleName,
        durationSec: Number(s.durationSec || 0), startTs: sStart, endTs: Number(s.endTs) || 0,
        gapSec: 0, segs: [s]
      });
    }
  });
  groups.forEach(g => { g.segCount = g.segs.length; });
  // Display: newest → oldest (consistent with the original behavior)
  return groups.reverse();
}

function renderMiniRecords(){
  const grid = document.getElementById('recMiniGrid');
  const empty = document.getElementById('recEmpty');
  const totalEl = document.getElementById('recTotalMini');
  if(!grid) return;
  const tk = todayKey();
  const list = (DATA.sessions || []).filter(s => s && s.date === tk);
  let totalSec = 0;
  list.forEach(s => { totalSec += Number(s.durationSec || 0); });
  if(totalEl) totalEl.textContent = fmtHM(totalSec);   /* Same convention as the site: XhXm */
  if(!list.length){
    grid.innerHTML = '';
    if(empty) empty.hidden = false;
    return;
  }
  if(empty) empty.hidden = true;
  /* 10/3 merged display: consecutive (≤5 minutes) segments of the same project occupy one row, labeled "N segments" on the right */
  const groups = mergeRecSessions(list);
  grid.innerHTML = groups.map(g => {
    const t = g.startTs ? new Date(g.startTs) : null;
    const hh = t ? String(t.getHours()).padStart(2,'0') : '--';
    const mm = t ? String(t.getMinutes()).padStart(2,'0') : '--';
    const multi = g.segCount > 1;
    /* Hover title: list each original segment (takes no UI space, but the info is available).
       ⚠️ **Never use a newline in the title** (hit this three times on 10/3: a '\n' string / String.fromCharCode(10) / '&#10;'
          all make the attribute close early → the following </span> leaks outside the DOM → **all subsequent records get swallowed into the title and only 1 displays normally**).
          Always separate with "·"; the browser behavior is then deterministic. */
    const tip = multi ? (' title="共 ' + g.segCount + ' 段：' + g.segs.map((s, i) => {
      const st = s.startTs ? new Date(s.startTs) : null;
      const hh2 = st ? String(st.getHours()).padStart(2,'0') : '--';
      const mm2 = st ? String(st.getMinutes()).padStart(2,'0') : '--';
      return '第 ' + (i + 1) + ' 段 ' + hh2 + ':' + mm2 + ' ' + fmtHM(Number(s.durationSec || 0));
    }).join(' · ') + '"') : '';
    /* W-TIMER (10-25): the row structure is re-laid out per the design's .tm-rec-row — name / N segments / "duration · start-end";
       the delete button stays at the end of the row (not in the design, but records must be deletable — she decided that on 10/3). */
    const endT = g.endTs ? new Date(g.endTs) : null;
    const ehh = endT ? String(endT.getHours()).padStart(2,'0') : '--';
    const emm = endT ? String(endT.getMinutes()).padStart(2,'0') : '--';
    const span = endT ? (hh + ':' + mm + '–' + ehh + ':' + emm) : (hh + ':' + mm);
    return '<div class="tm-rec-row"' + tip + '>'
      + '<span class="tm-nm">' + escapeHtml(g.name || '') + '</span>'
      + (multi ? '<span class="tm-segs">' + g.segCount + ' 段</span>' : '')
      + '<span class="tm-d">' + fmtHM(g.durationSec) + ' · ' + span + '</span>'
      + '<button class="rec-mini-del" data-ids="' + g.segs.map(x => x.id || '').join(',') + '" type="button" title="删除本条记录">×</button>'
      + '</div>';
  }).join('');
  // Bind deletion: she decided "delete the whole entry" — remove all original segments of the group at once (each segment gets a tombstone, preventing cloud sync from pulling them back)
  grid.querySelectorAll('.rec-mini-del').forEach(btn => {
    btn.addEventListener('click', () => {
      const ids = String(btn.dataset.ids || '').split(',').map(x => x).filter(Boolean);
      if(!ids.length) return;
      DATA.sessions = (DATA.sessions || []).filter(s => ids.indexOf(s.id) < 0);
      DATA.deletedIds = DATA.deletedIds || [];
      ids.forEach(id => { if(!DATA.deletedIds.includes(id)) DATA.deletedIds.push(id); });
      hubSave();
      renderMiniRecords();
    });
  });
}

function bindStartButtons(){
  document.querySelectorAll('.timer-start').forEach(b => {
    b.addEventListener('click', () => {
      const id = b.dataset.mod;
      if(window.active && window.active.moduleId === id) stopSession();
      else if(!window.active) startSession(id);
    });
  });
}

/* Current active study duration (milliseconds, pauses already deducted).
   The monotonic clock's startMonoNs / pauseStartMonoNs / pauseAccumMonoNs are all "nanoseconds";
   after subtraction you must ÷1e6 to convert back to milliseconds, otherwise it would be treated as milliseconds and amplified 1,000,000× (this once caused "1 second becomes hundreds of hours").
   Prefer "monotonic clock subtraction" to compute elapsed (isolates system clock changes/NTP/sleep), then cross-check with wall-clock. */
function monoElapsedMs(a, nowMono){
  const startMono = a.startMonoNs ? BigInt(a.startMonoNs) : null;
  if(startMono == null) return null;
  let pauseNs = BigInt(a.pauseAccumMonoNs || 0);
  if(a.paused && a.pauseStartMonoNs != null){
    pauseNs += (nowMono - BigInt(a.pauseStartMonoNs));
  }
  return Number(nowMono - startMono - pauseNs) / 1e6;   // nanoseconds → milliseconds
}
function activeMs(){
  if(!window.active) return 0;
  const nowMono = safeMonoNowNs();                       // nanoseconds
  const monoMsVal = monoElapsedMs(window.active, nowMono); // milliseconds

  // wall-clock result (milliseconds; used for the cross-check, and as a fallback when startMono is missing)
  let wallMs = Date.now() - window.active.startTs - (window.active.pauseAccum || 0);
  if(window.active.paused && window.active.pauseStart) wallMs -= (Date.now() - window.active.pauseStart);

  // Monotonic available and non-negative → use monotonic; otherwise use wall; when wall is abnormal (clock set backward) fall back to monotonic
  let ms;
  if(monoMsVal != null && monoMsVal >= 0) ms = monoMsVal;
  else ms = Math.max(0, wallMs);
  if(wallMs < 0 && monoMsVal != null) ms = monoMsVal;
  return Math.max(0, ms);
}
/* Current accumulated pause duration (milliseconds) */
function pauseMs(){
  if(!window.active) return 0;
  const a = window.active;
  // When monotonic is available (startMono exists), always use monotonic so it isn't polluted by clock jumps
  if(a.startMonoNs){
    let monoNs = BigInt(a.pauseAccumMonoNs || 0);
    if(a.paused && a.pauseStartMonoNs != null){
      monoNs += (safeMonoNowNs() - BigInt(a.pauseStartMonoNs));
    }
    return Math.max(0, Number(monoNs) / 1e6);          // nanoseconds → milliseconds
  }
  // Fallback: use wall (milliseconds) when startMono is absent
  let ms = a.pauseAccum || 0;
  if(a.paused && a.pauseStart) ms += (Date.now() - a.pauseStart);
  return Math.max(0, ms);
}

/* Start timing directly by "module" (no longer picking a subtask).
   9/17 plan-page task row "time directly": subNameOpt = the task text (e.g. "Listening Part 3"); the stored record / floating label /
   records area all display it; the timer page's module cards don't pass this argument = the original behavior (subName = module name).
   All DOM writes are null-checked: this file is now also loaded on the plan page, where #activeInfo/#stopBtn/#pauseBtn don't exist. */
function startSession(moduleId, subNameOpt){
  // Single-source-of-truth guard: if the cloud mirror shows "someone else is holding an active timer", forbid this device from starting one (eliminates both devices timing simultaneously)
  if(mirrorHeldByOther(DATA.activeTimer)){
    renderTimer();
    toast('另一设备正在进行「' + (DATA.activeTimer.moduleName || '学习') + '」计时，请先在那边结束', 3500);
    return;
  }
  const m = MODULES.find(x => x.id === moduleId); if(!m) return;
  const goalEl = $('#goalMin');   // Fault tolerance: when the element is missing, continue as if there were no goal, so the whole start-timing flow doesn't crash
  const gm = goalEl ? parseInt(goalEl.value, 10) : NaN;
  const targetSec = (!isNaN(gm) && gm > 0) ? gm*60 : null;
  const modeEl = document.querySelector('#modeSeg .seg-btn.active');
  const mode = (modeEl && modeEl.dataset.mode) || 'up';
  const now = Date.now();
  const subName = (subNameOpt && String(subNameOpt).trim()) || m.name;
  window.active = { timerId: uid(), ownerDevice: getDeviceId(), moduleId, moduleName: m.name, subId: m.id, subName,
    startTs: now, startMonoNs: safeMonoNowNs().toString(), paused: false, pauseStart: null, pauseAccum: 0,
    pauseStartMonoNs: null, pauseAccumMonoNs: 0,
    targetSec, mode, updatedAt: now, lastBeat: now };
  persistLocalActive();
  persistMirror();        // Write the cloud source of truth immediately
  ensureAudio();
  if(DATA.settings.notifyOnDone && 'Notification' in window && Notification.permission === 'default'){ Notification.requestPermission(); }
  const aiEl = $('#activeInfo'); if(aiEl) aiEl.innerHTML = '<strong>' + escapeHtml(subName) + '</strong> 进行中';
  const foEl = $('#focusInfo'); if(foEl) foEl.textContent = '';
  const stEl = $('#stopBtn'); if(stEl) stEl.disabled = false;
  const paEl = $('#pauseBtn'); if(paEl){ paEl.disabled = false; paEl.textContent = '暂停'; paEl.className = 'btn'; }
  toast('已开始：' + subName);
  startTick();
  startHeartbeat();   // Start renewing the cloud heartbeat; the other side judges this device's online status from lastBeat
  renderTimer();
  renderMiniRecords();   // Also refresh once after starting, to ensure the today-records area stays in sync with DATA
  document.dispatchEvent(new CustomEvent('hub:timer-state'));   // Notify the global badge to appear
}

function togglePause(){
  if(!window.active) return;
  const paBtn = $('#pauseBtn');   // 9/17 null check: this file is also loaded on the plan page (no pause button there; defensive only)
  if(!window.active.paused){
    window.active.paused = true;
    window.active.pauseStart = Date.now();
    window.active.pauseStartMonoNs = safeMonoNowNs().toString();
    if(paBtn){ paBtn.textContent = '继续'; paBtn.className = 'btn btn-primary'; }
    toast('已暂停，回来点「继续」就好');
  } else {
    const now = Date.now();
    const nowMono = safeMonoNowNs();
    window.active.pauseAccum = (window.active.pauseAccum || 0) + (now - window.active.pauseStart);
    if(window.active.pauseStartMonoNs != null){
      window.active.pauseAccumMonoNs = (window.active.pauseAccumMonoNs || 0) +
        Number(nowMono - BigInt(window.active.pauseStartMonoNs));
    }
    window.active.paused = false;
    window.active.pauseStart = null;
    window.active.pauseStartMonoNs = null;
    if(paBtn){ paBtn.textContent = '暂停'; paBtn.className = 'btn'; }
    toast('继续学习，加油');
  }
  persistLocalActive();
  persistMirror();
  updateTimer();
  document.dispatchEvent(new CustomEvent('hub:timer-state'));   // Sync the badge state on pause / resume
}

function stopSession(){
  if(!window.active) return;
  stopTick();
  stopHeartbeat();
  const timerId = window.active.timerId;
  const endTs = Date.now();
  // Pause duration: prefer the monotonic accumulation (nanoseconds → milliseconds)
  let totalPauseMs = Number(BigInt(window.active.pauseAccumMonoNs || 0)) / 1e6;
  if(window.active.paused && window.active.pauseStartMonoNs != null){
    totalPauseMs += Number(safeMonoNowNs() - BigInt(window.active.pauseStartMonoNs)) / 1e6;
  }
  // Study duration: prefer monotonic subtraction (fall back to wall when startMonoNs is missing)
  let learnedMs;
  if(window.active.startMonoNs){
    learnedMs = Number(safeMonoNowNs() - BigInt(window.active.startMonoNs)) / 1e6 - totalPauseMs;
  } else {
    let wp = window.active.pauseAccum || 0;
    if(window.active.paused && window.active.pauseStart) wp += (Date.now() - window.active.pauseStart);
    learnedMs = (endTs - window.active.startTs) - wp;
  }
  const pauseSec = Math.max(0, Math.round(totalPauseMs / 1000));
  const durationSec = Math.max(0, Math.round(learnedMs / 1000));
  // Persistence dedup: the same timerId is settled only once (prevents both devices ending separately → two timer spans stacking into the day's stats)
  const already = DATA.sessions.some(s => s.timerId && s.timerId === timerId);
  if(!already && durationSec > 0){
    if((DATA.settings.chimeOnDone !== false)) playChime();
    DATA.sessions.push({
      id: uid(), timerId, date: todayKey(), moduleId: window.active.moduleId, subId: window.active.subId,
      moduleName: window.active.moduleName, subName: window.active.subName,
      startTs: window.active.startTs, endTs, durationSec, pauseSec
    });
    hubSave();   // Persisting goes through hubSave: local persistence + debounced upload (including the ended broadcast)
  }
  clearActive();              // Clear the local restore anchor
  broadcastEnded(timerId);    // Broadcast ended (with the timerId); the other side clears local state after merging and does not persist again
  const d = window.active; window.active = null;
  window.__timerActive = false;
  // Notify the home page / sidebar to refresh "today's study"
  document.dispatchEvent(new CustomEvent('hub:session-saved', { detail: { date: todayKey() } }));
  document.dispatchEvent(new CustomEvent('hub:timer-state'));   // Notify the global badge to disappear
  const aiEl2 = $('#activeInfo'); if(aiEl2) aiEl2.textContent = '当前没有进行中的学习';   // 9/17 null check: the timer can also be ended on the plan page
  const foEl2 = $('#focusInfo'); if(foEl2) foEl2.textContent = '';
  const stEl2 = $('#stopBtn'); if(stEl2) stEl2.disabled = true;
  const paEl2 = $('#pauseBtn'); if(paEl2){ paEl2.disabled = true; paEl2.textContent = '暂停'; paEl2.className = 'btn'; }
  const lvEl2 = $('#liveTimer'); if(lvEl2){ lvEl2.textContent = '00:00:00'; lvEl2.style.color = ''; }
  renderTimer();
  renderMiniRecords();   // After persisting, refresh the "Today's study records" list (Bug: it didn't refresh before)
  if(already){
    toast('该段计时已在其他设备结算，本端不再重复记录');
  } else {
    const totalSec = durationSec + pauseSec;
    const focusPct = totalSec > 0 ? Math.round(durationSec/totalSec*100) : 100;
    toast('已保存 ' + d.subName + '：学习 ' + fmtHM(durationSec) + (pauseSec > 0 ? ' · 暂停 ' + fmtHM(pauseSec) + ' · 专注度 ' + focusPct + '%' : ''));
  }
}
window.stopSession = stopSession;   // For the "End" button of the site-wide timer floating label to call (within the timer page)

function updateTimer(){
  if(!window.active) return;
  const liveTimer = $('#liveTimer');
  if(!liveTimer){ stopTick(); return; }   // Soft navigation has left the timer page: stop the heartbeat if the DOM is gone
  const elapsed = activeMs()/1000;
  const pg = $('#timerProgress');
  if(window.active.paused){
    liveTimer.textContent = '已暂停 ' + fmtHMS(pauseMs()/1000);
    liveTimer.style.color = 'var(--muted)';
    $('#focusInfo').textContent = '已学习 ' + fmtHM(elapsed) + ' · 点「继续」恢复计时';
    if(pg) pg.innerHTML = '';
    return;
  }
  if(window.active.mode === 'down' && window.active.targetSec){
    const remain = Math.max(0, window.active.targetSec - elapsed);
    liveTimer.textContent = fmtHMS(remain);
    liveTimer.style.color = remain <= 0 ? 'var(--med)' : 'var(--primary)';
    const pct = window.active.targetSec>0 ? Math.min(100, elapsed/window.active.targetSec*100) : 0;
    if(pg) pg.innerHTML = progressBar('距目标', pct, remain<=0 ? 'var(--med)' : 'var(--primary)');
    if(remain <= 0 && !window.active._done){
      window.active._done = true;
      doneNotify('🎉 专注目标达成', '本次计划专注已结束，休息一下吧～');
      toast('🎉 本次目标达成！');
      // Auto-end and persist when the time is up (otherwise the timer keeps running in the background and closing the page loses the record)
      stopSession();
    }
  } else {
    liveTimer.textContent = fmtHMS(elapsed);
    liveTimer.style.color = 'var(--primary)';
    if(window.active.targetSec && pg){
      const pct = Math.min(100, elapsed/window.active.targetSec*100);
      pg.innerHTML = progressBar('距目标', pct);
    } else if(pg){ pg.innerHTML = ''; }
  }
  const p = pauseMs();
  $('#focusInfo').textContent = p > 0 ? '中途暂停过 ' + fmtHM(p/1000) : '';
}

/* Heartbeat renewal: the owner refreshes mirror.lastBeat every 5s so the other side can judge "this device is online" */
function startHeartbeat(){
  stopHeartbeat();
  window.__timerBeat = setInterval(() => {
    if(window.active && !window.active.paused){ persistMirrorBeat(); }   // Don't renew while paused: leave it for the other side to judge takeover (since 9/18 the full-database disk write is throttled to 30s; see persistMirrorBeat)
  }, 5000);
}
function stopHeartbeat(){
  if(window.__timerBeat){ clearInterval(window.__timerBeat); window.__timerBeat = null; }
}
/* Cross-device takeover: when opening the timer page, if the cloud mirror is held by "someone else" but is offline (lastBeat expired),
   this device takes over that timer as the new owner (keeping startTs / pause accumulation; doesn't restart the count) */
function maybeTakeover(){
  const m = DATA.activeTimer;
  if(!m || m.ended || !m.timerId) return false;
  const me = getDeviceId();
  if((m.ownerDevice || '') === me) return false;          // Owned by this device: don't take over
  if(!shouldTakeover(m)) return false;                    // The other side is still online or paused: don't grab it
  // The other side is offline → take over: rebuild this device's window.active from the mirror data, with owner switched to this device
  const names = resolveTimerNames(m);
  window.active = { timerId: m.timerId, ownerDevice: me,
    moduleId: m.moduleId, moduleName: names.moduleName,
    subId: m.subId || m.moduleId, subName: names.subName,
    startTs: _num(m.startTs), startMonoNs: null, paused: !!m.paused, pauseStart: m.pauseStart ? _num(m.pauseStart) : null,
    pauseStartMonoNs: null, pauseAccum: _num(m.pauseAccum), pauseAccumMonoNs: _num(m.pauseAccum),
    targetSec: m.targetSec || null, mode: m.mode || 'up',
    updatedAt: Date.now(), lastBeat: Date.now() };
  persistLocalActive();
  persistMirror();   // After takeover, immediately refresh the source of truth to "owned by this device"
  return true;
}

ready(() => {
  stopTick();   // First thing on page entry: clear the orphaned heartbeat left over from the previous eval
  stopHeartbeat();
  /* 9/17: this file is now also loaded on the plan page (for the task row's "time directly"). Non-timer pages skip the timer-page-specific
     DOM bindings and restore UI; if on refresh/direct entry this device still has an unfinished timer (window.active is lost with the page reload,
     but the cloud mirror with owner=me is still there), rebuild the active state and resume the heartbeat — otherwise lastBeat expiring at 90s would be
     judged offline and taken over by the other side, and the timer would be abandoned and settled at 10 minutes. The anchor / mirror are still there, and the row button and floating label can still end it as usual. */
  if(!document.getElementById('liveTimer')){
    try{
      const mv = DATA.activeTimer;
      if(!window.active && mv && !mv.ended && mv.timerId && mv.startTs
         && (mv.ownerDevice || '') === getDeviceId()
         && todayKey(_num(mv.startTs)) === todayKey()
         && !DATA.sessions.some(s => s.timerId && s.timerId === mv.timerId)){
        const revNames = resolveTimerNames(mv);
        window.active = { timerId: mv.timerId, ownerDevice: getDeviceId(),
          moduleId: mv.moduleId, moduleName: revNames.moduleName, subId: mv.subId || mv.moduleId, subName: revNames.subName,
          startTs: _num(mv.startTs), startMonoNs: null, paused: !!mv.paused,
          pauseStart: mv.pauseStart ? _num(mv.pauseStart) : null, pauseStartMonoNs: null,
          pauseAccum: _num(mv.pauseAccum), pauseAccumMonoNs: _num(mv.pauseAccum),
          targetSec: mv.targetSec || null, mode: mv.mode || 'up',
          updatedAt: Date.now(), lastBeat: Date.now() };
        persistLocalActive(); persistMirror(); startHeartbeat();
        document.dispatchEvent(new CustomEvent('hub:timer-state'));
      }
    }catch(e){}
    return;
  }
  // No auto reload while running — reload would make the page refresh frequently (on mobile, switching to the foreground triggers a visibilitychange→cloudDownload→merged→reload loop).
  // Cross-device timer recovery now only restores from the mirror at page load (ready); no auto reload while running. A manual refresh shows the latest state.
  document.removeEventListener('hub:data-merged', window.__timerMerged);
  window.__timerMerged = () => {
    const m = DATA.activeTimer;
    // Scenario A: the other side ends (ended broadcast), and this device still holds an active state with the same timerId → clear it, don't persist again
    if(m && m.ended && window.active && m.timerId && window.active.timerId === m.timerId){
      stopTick(); stopHeartbeat();
      clearActive();
      window.active = null; window.__timerActive = false;
      $('#activeInfo').textContent = '当前没有进行中的学习';
      $('#focusInfo').textContent = '';
      $('#stopBtn').disabled = true; $('#pauseBtn').disabled = true;
      $('#pauseBtn').textContent = '暂停'; $('#pauseBtn').className = 'btn';
      $('#liveTimer').textContent = '00:00:00'; $('#liveTimer').style.color = '';
      renderTimer();
      toast('该段计时已在其他设备结束');
      return;
    }
    // Scenario B: this device has no active state, but the mirror shows someone else is timing → real-time read-only display (no refresh interruption)
    if(!window.active && m && !m.ended && m.timerId && (m.ownerDevice || '') !== getDeviceId()){
      renderRemoteActive();
    }
    // The cloud merge may bring new/updated today's timer records; refresh the records area
    renderMiniRecords();
  };
  document.addEventListener('hub:data-merged', window.__timerMerged);
  $('#stopBtn').addEventListener('click', stopSession);
  $('#pauseBtn').addEventListener('click', togglePause);
  /* W-TIMER (10-25): the binding for the "Start" button in the bar. Calling it again here is **insurance** —
     renderTimer() already calls it, but if it ever ran before the DOM was ready (the element wasn't there yet),
     the binding would be lost; here (after ready) we do one extra pass, idempotent via the element marker, so it won't bind twice. */
  assertModuleCustom();
  bindStartBtn();
  renderTsToday();
  document.querySelectorAll('#modeSeg .seg-btn').forEach(b => {
    b.addEventListener('click', () => {
      setModeUI(b.dataset.mode);
      if(window.active) window.active.mode = b.dataset.mode;   // The mode can be switched instantly while running
      persistLocalActive();
      persistMirror();
      updateTimer();
    });
  });

  /* ── Restore logic (single source of truth = the cloud mirror DATA.activeTimer) ──
     Priority:
       1) Mirror ended          → if this device has an active state with the same timerId, clear it (prevents double persistence); don't restore
       2) Mirror held by someone else and online → read-only "others in progress"; this device may not start a new timer
       3) Mirror held by someone else but offline → maybeTakeover takes it over as local active
       4) Mirror held by this device (owner=me) → restore directly from the mirror as local active
       5) This device only has the ACTIVE_KEY anchor (never synced to the cloud, e.g. started offline) → restore from the local anchor
     Day crossing: mirror startTs not today → settle yesterday's span and restart from today's 0:00 (old logic retained) */

  const mirror = DATA.activeTimer || null;
  const localSaved = loadActive();
  const me = getDeviceId();
  let restored = false;

  // 1) Already ended: clear the local active state, don't restore (the "this device still holds it" case where the mirror timerId is the same id as the local active state
  //    cannot happen at ready — window.active must be empty then, so no further check is needed)
  if(mirror && mirror.ended){
    if(localSaved && mirror.timerId && localSaved.timerId === mirror.timerId) clearActive();
    else if(localSaved) clearActive();
    renderTimer();
    renderMiniRecords();
    return;
  }

  // 2) Held by someone else and displayable: read-only display (real-time tick, consistent with the owning side)
  if(remoteShowable(mirror)){
    renderRemoteActive();
    renderMiniRecords();
    return;
  }

  // 3) Held by someone else but offline (running state, lastBeat expired) → take over
  if(shouldTakeover(mirror)){
    if(maybeTakeover()){
      const mod = MODULES.find(x => x.id === window.active.moduleId);
      const goalEl2 = $('#goalMin');
      if(window.active.targetSec && goalEl2) goalEl2.value = Math.round(window.active.targetSec/60);
      setModeUI(window.active.mode || 'up');
      $('#activeInfo').innerHTML = '<strong>' + (window.active.moduleName || (mod&&mod.name) || '学习') + '</strong> 进行中（已接管离线设备）';
      $('#stopBtn').disabled = false; $('#pauseBtn').disabled = false;
      $('#pauseBtn').textContent = window.active.paused ? '继续' : '暂停';
      $('#pauseBtn').className = window.active.paused ? 'btn btn-primary' : 'btn';
      startTick(); startHeartbeat(); updateTimer(); renderTimer();
      window.__timerActive = true;
      toast('已接管离线设备的计时：' + (window.active.moduleName || (mod&&mod.name) || '学习') + (window.active.paused ? '（暂停中）' : ''));
      renderMiniRecords();
      return;
    }
  }

  // 4) This device is the owner (including old mirror data without ownerDevice) → restore from the mirror
  // 5) Only the local anchor exists (started offline, no cloud mirror) → restore from the local anchor
  // ── Settled-already guard: the timerId in the local anchor has already been settled in sessions (e.g. ended via the nav bar but the cloud mirror hasn't synced back)
  //    then treat it as "already ended": only clear local state, don't restore again, to avoid stacking two timer spans.
  if(localSaved && localSaved.timerId && DATA.sessions.some(s => s.timerId && s.timerId === localSaved.timerId)){
    clearActive();
    renderTimer();
    renderMiniRecords();
    return;
  }

  let saved = null;
  if(mirror && mirror.timerId && (mirror.ownerDevice || '') === me){
    saved = mirror;
  } else if(localSaved && localSaved.timerId){
    saved = localSaved;   // Offline start: the local anchor takes priority; after entry, persistMirror will backfill it to the cloud
  } else if(mirror && mirror.timerId){
    saved = mirror;       // Old mirror without the ownerDevice field: compatible restore
  }

  if(saved){
    const mod = MODULES.find(x => x.id === saved.moduleId);
    const startDay = todayKey(_num(saved.startTs));
    const sameDay = startDay === todayKey();
    // Day-crossing settlement (old logic retained)
    if(!sameDay){
      const startOfToday = new Date(); startOfToday.setHours(0,0,0,0);
      const endPrev = startOfToday.getTime();
      let pPrev = _num(saved.pauseAccum);
      if(saved.paused && saved.pauseStart) pPrev += (endPrev - _num(saved.pauseStart));
      const totalSec = Math.max(0, Math.round((endPrev - _num(saved.startTs))/1000));
      const pauseSec = Math.min(totalSec, Math.max(0, Math.round(pPrev/1000)));
      const durationSec = Math.max(0, totalSec - pauseSec);
      const names = resolveTimerNames(saved);
      const already = DATA.sessions.some(s => s.timerId && s.timerId === saved.timerId);
      if(durationSec > 0 && !already){
        DATA.sessions.push({ id: uid(), timerId: saved.timerId || null, date: startDay,
          moduleId: saved.moduleId, subId: saved.subId || saved.moduleId, moduleName: names.moduleName, subName: names.subName,
          startTs: _num(saved.startTs), endTs: endPrev, durationSec, pauseSec });
        hubSave();
      }
      // Restart timing from today's 0:00 (owner switched to this device)
      window.active = { timerId: saved.timerId || uid(), ownerDevice: me, moduleId: saved.moduleId,
        moduleName: names.moduleName, subId: saved.subId || saved.moduleId, subName: names.subName,
        startTs: startOfToday.getTime(), startMonoNs: safeMonoNowNs().toString(), paused: false, pauseStart: null, pauseStartMonoNs: null,
        pauseAccum: 0, pauseAccumMonoNs: 0,
        targetSec: saved.targetSec || null, mode: saved.mode || 'up', updatedAt: Date.now(), lastBeat: Date.now() };
      persistLocalActive(); persistMirror();
      $('#activeInfo').innerHTML = '<strong>' + names.moduleName + '</strong> 进行中';
      $('#stopBtn').disabled = false; $('#pauseBtn').disabled = false;
      $('#pauseBtn').textContent = '暂停'; $('#pauseBtn').className = 'btn';
      if(window.active.targetSec){ const g3 = $('#goalMin'); if(g3) g3.value = Math.round(window.active.targetSec/60); }
      setModeUI(window.active.mode || 'up');
      toast('检测到跨天计时：已结算昨天 ' + fmtHM(durationSec) + '，并从今天 0 点继续计时');
      startTick(); startHeartbeat(); updateTimer(); renderTimer();
      renderMiniRecords();
      window.__timerActive = true;
      return;
    }
    // Same-day restore
    const sameDayNames = resolveTimerNames(saved);
    window.active = { timerId: saved.timerId || uid(), ownerDevice: (saved.ownerDevice || me),
      moduleId: saved.moduleId, moduleName: sameDayNames.moduleName,
      subId: saved.subId || saved.moduleId, subName: sameDayNames.subName,
      startTs: _num(saved.startTs), startMonoNs: saved.startMonoNs || null,
      paused: !!saved.paused, pauseStart: saved.pauseStart ? _num(saved.pauseStart) : null,
      pauseStartMonoNs: saved.pauseStartMonoNs || null, pauseAccum: _num(saved.pauseAccum),
      pauseAccumMonoNs: saved.pauseAccumMonoNs || _num(saved.pauseAccum),
      targetSec: saved.targetSec || null, mode: saved.mode || 'up',
      updatedAt: Date.now(), lastBeat: Date.now() };
    persistLocalActive();
    persistMirror();   // Refresh regardless of whether the mirror owner is this device: for old mirrors without ownerDevice, this also writes the owner back to the cloud
    { const g4 = $('#goalMin'); if(window.active.targetSec && g4) g4.value = Math.round(window.active.targetSec/60); }
    setModeUI(window.active.mode || 'up');
    $('#activeInfo').innerHTML = '<strong>' + window.active.moduleName + '</strong> 进行中';
    $('#stopBtn').disabled = false; $('#pauseBtn').disabled = false;
    $('#pauseBtn').textContent = window.active.paused ? '继续' : '暂停';
    $('#pauseBtn').className = window.active.paused ? 'btn btn-primary' : 'btn';
    startTick(); startHeartbeat(); updateTimer(); renderTimer();
    window.__timerActive = true;
    toast('已恢复未结束的计时：' + window.active.moduleName + (window.active.paused ? '（暂停中）' : ''));
    renderMiniRecords();
    return;
  }

  // No active source at all
  renderTimer();
  renderMiniRecords();   // On entering the timer page, render the existing "Today's study records"
});
