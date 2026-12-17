/* === js/sp-timer.js · Speaking page L/M zone: speaking auto timer + Enter-to-next-question hook ===
 *
 * 10-24 T-009 S-6b: moved verbatim from js/speaking.js, not a single character of any function body changed.
 * This file is taken from 2 sections / 171 lines of speaking.js.
 *
 * Contents:
 *   var SPK_TIMER_MODULE / SPK_TIMER_NAME / SPK_AUTO_MIN_SEC   three constants
 *   spkTimerDeviceId / isSpkTimerActive / spkSettleForeignTimer
 *   maybeStartSpkTimer / commitSpkTimer                         timer start/stop and persistence
 *   four if(!window.__xxx) idempotent hooks                    heartbeat / page-leave / focus / Enter-to-next-question
 *
 * 🔴 Red line 1: only the file address changed; not one character of the function bodies changed (T-009's only requirement).
 * 🔴 Red line 2: all top-level declarations must be var / function — soft navigation re-runs each file via window.eval,
 *   and const only lives in that one eval's lexical scope, so in the next file it is undefined.
 *   ⚠️ The most critical rule in this file: SPK_AUTO_MIN_SEC is a var and must be placed **before** commitSpkTimer
 *      (assigned during synchronous defer execution, avoiding the TDZ) — when moving files the two must stay in the same file and keep this order.
 *   (const/let inside function bodies are unaffected; this file keeps its original form.)
 * 🔴 Red line 3: no BOM.
 *
 * Idempotent hook note: all four hooks are wrapped in if(!window.__xxx), so soft-navigation re-runs won't bind twice;
 *   window.eval per-file re-runs can also safely skip them.
 *
 * Load position: in speaking.html, after sp-mock.js and before speaking.js.
 */
/* ======= Speaking auto timer integrated with the "Timer" module (9/22, copied from practice.js's vocab auto timer)=======
   Users often forget to start the timer: opening the speaking page automatically starts a "Speaking" timer (moduleId matches speaking in data.js MODULES),
   and on page-leave/backgrounding/tab-close it settles into DATA.sessions (both the home page's "Today's study time" and the timer page read it).
   Rules match the 9/16 Zhizhi final version: if another module is already timing → properly settle the previous one first, then start the new one; never lose time, never double-start. */
var SPK_TIMER_MODULE = 'speaking';
var SPK_TIMER_NAME = '口语';
function spkTimerDeviceId(){
  try{
    let id = localStorage.getItem('hub_device_id');
    if(!id){ id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2,7); localStorage.setItem('hub_device_id', id); }
    return id;
  }catch(e){ return 'd' + Date.now().toString(36); }
}
function isSpkTimerActive(){
  const a = window.active;
  if(a && !a.ended && a.moduleId === SPK_TIMER_MODULE) return true;
  const m = DATA.activeTimer;
  if(m && !m.ended && m.timerId && m.moduleId === SPK_TIMER_MODULE) return true;
  return false;
}
/* Properly settle the in-progress timer of "other modules" (vocab/listening/manual): record duration up to the current moment, never lose time */
function spkSettleForeignTimer(){
  const a = (window.active && !window.active.ended) ? window.active
          : ((DATA.activeTimer && !DATA.activeTimer.ended && DATA.activeTimer.timerId) ? DATA.activeTimer : null);
  if(!a || a.moduleId === SPK_TIMER_MODULE) return;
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
}
function maybeStartSpkTimer(){
  // Don't auto-start the timer while the first-run onboarding isn't finished (brand-new user, account overlay still showing):
  // otherwise onboarding time would be recorded as speaking practice time; after onboarding completes, entering the page again resumes normal auto-timing.
  if(typeof getOnboarding === 'function'){
    // 9/30: the new onboarding (hub_onboarding_v2) uses a finished flag and no longer has an account field — continuing to read account
    // would make it always undefined !== 'done' → native-language timing never auto-starts (silent failure).
    const o = getOnboarding();
    const guided = o ? (o.finished !== true)
      : (typeof onbHasExistingData === 'function' ? !onbHasExistingData() : false);
    if(guided) return;
  }
  if(window.__spkTimerAuto && window.active && !window.active.ended && window.active.moduleId === SPK_TIMER_MODULE) return;
  if(isSpkTimerActive()) return;               // A speaking timer already exists locally (manually started) → don't start another
  spkSettleForeignTimer();                     // Another module is timing → settle it first, then start a new timer
  const now = Date.now();
  const id = uid();
  const dev = spkTimerDeviceId();
  window.active = {
    timerId: id, ownerDevice: dev, moduleId: SPK_TIMER_MODULE, moduleName: SPK_TIMER_NAME,
    subId: SPK_TIMER_MODULE, subName: SPK_TIMER_NAME,
    startTs: now, startMonoNs: null, paused: false, pauseStart: null, pauseAccum: 0,
    pauseStartMonoNs: null, pauseAccumMonoNs: 0, targetSec: null, mode: 'up',
    updatedAt: now, lastBeat: now
  };
  DATA.activeTimer = {
    timerId: id, ownerDevice: dev, moduleId: SPK_TIMER_MODULE, moduleName: SPK_TIMER_NAME,
    subId: SPK_TIMER_MODULE, subName: SPK_TIMER_NAME,
    startTs: now, paused: false, pauseStart: null, pauseAccum: 0,
    targetSec: null, mode: 'up', updatedAt: now, lastBeat: now, ended: false
  };
  window.__spkTimerAuto = true;
  hubSave();
}
// 9/26 (she approved 30s): for a speaking timer auto-started via autostart navigation, ending in <30s = accidental click, don't persist a session.
// ⚠️ top-level var; must come before commitSpkTimer (assigned during synchronous defer execution, avoiding the TDZ).
var SPK_AUTO_MIN_SEC = 30;
function commitSpkTimer(){
  if(!window.__spkTimerAuto) return;
  const a = window.active;
  if(!a || a.ended || a.moduleId !== SPK_TIMER_MODULE){ window.__spkTimerAuto = false; window.__spkTimerByJump = false; return; }
  const timerId = a.timerId;
  const endTs = Date.now();
  const durationSec = Math.max(0, Math.round((endTs - (a.startTs || endTs)) / 1000));
  DATA.sessions = DATA.sessions || [];
  const already = DATA.sessions.some(s => s.timerId && s.timerId === timerId);
  const _minSec = window.__spkTimerByJump ? SPK_AUTO_MIN_SEC : 1;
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
  window.__spkTimerAuto = false;
  window.__spkTimerByJump = false;
  try{
    document.dispatchEvent(new CustomEvent('hub:session-saved', { detail: { date: todayKey() } }));
    document.dispatchEvent(new CustomEvent('hub:timer-state'));
  }catch(e){}
}
/* Heartbeat throttled to 30s: only refresh the in-memory mirror + lastBeat; syncing is left to hubSave's built-in debounce */
if(!window.__spkTimerBeat){
  window.__spkTimerBeat = setInterval(() => {
    if(!window.__spkTimerAuto) return;
    const a = window.active;
    if(!a || a.ended){ return; }
    const now = Date.now();
    a.lastBeat = now; a.updatedAt = now;
    if(DATA.activeTimer && DATA.activeTimer.timerId === a.timerId){ DATA.activeTimer.lastBeat = now; DATA.activeTimer.updatedAt = now; }
    hubSave();
  }, 30000);
}
/* Page-leave fallback: backgrounding/closing the tab settles the current timing (when competing with the vocab page, each properly settles the other; no time lost).
   9/23 she changed the rule: no more "auto-start on page entry / auto-resume on returning to foreground" — timing is triggered only when she clicks into the answer box
   (focusin/click delegation below); time spent browsing the page without writing doesn't count as speaking time. */
if(!window.__spkTimerLeaveHook){
  window.__spkTimerLeaveHook = true;
  document.addEventListener('visibilitychange', () => {
    if(document.visibilityState === 'hidden'){ try{ commitSpkTimer(); }catch(e){} }
  });
  window.addEventListener('beforeunload', () => { try{ commitSpkTimer(); }catch(e){} });
}
/* Timer trigger: clicking into the answer box (P1/P2's .sp-ans, P3's .sp-p3-textarea) starts the "Speaking" timer.
   Event delegation is attached to document: the detail page renders dynamically, and focusin bubbling covers all current/future answer boxes;
   click is the fallback (in some cases clicking an input doesn't necessarily fire focus). */
if(!window.__spkTimerFocusHook){
  window.__spkTimerFocusHook = true;
  const spkTimerTrigger = (e) => {
    const t = e.target;
    if(!t || !t.classList) return;
    if(!(t.classList.contains('sp-ans') || t.classList.contains('sp-p3-textarea'))) return;
    try{ window.__spkTimerByJump = false; maybeStartSpkTimer(); }catch(err){}
  };
  document.addEventListener('focusin', spkTimerTrigger);
  document.addEventListener('click', spkTimerTrigger);
}

/* Enter to skip to the next question (she approved 9/26): after scoring results appear, press Enter = next question; on the last sub-question, Enter = next topic.
   Don't hijack when focus is in an input/textarea (Enter is needed for newlines); don't trigger when the button isn't visible.
   Covers the P1 step bar (next question / next topic / finish) and the "next topic" at the bottom of the P2 detail page. */
if(!window.__spEnterHook){
  window.__spEnterHook = true;
  document.addEventListener('keydown', function(e){
    if(e.key !== 'Enter' || e.shiftKey) return;
    var t = e.target;
    if(t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.isContentEditable)) return;
    var btn = null;
    var nav = document.querySelector('.sp-flow-nav');
    if(nav){
      var cands = ['.sp-flow-next', '#p1NextTopicBtn', '#p1FinishBtn'];
      for(var i = 0; i < cands.length; i++){
        var b = nav.querySelector(cands[i]);
        if(b && !b.hidden && b.offsetParent !== null){ btn = b; break; }
      }
    }
    if(!btn){
      var p2 = document.getElementById('p2NextBtn') || document.getElementById('p2NextBtn2');
      if(p2 && !p2.hidden && p2.offsetParent !== null) btn = p2;
    }
    if(btn){ e.preventDefault(); try{ btn.click(); }catch(err){} }
  });
}
