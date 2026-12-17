/* ===== EXAM-TIMER-CHOICE-1 (10-31) =====
   Her exact words on 10-31 23:0x: "The reading mock practice page only has a 20-minute timer for a single passage… it would be best to have a box where I choose
   whether to time it; the reading mock is one hour, with 20 minutes per passage adjustable; listening doesn't need timing; writing can also let me choose whether to time it".
   Additional decision on 11-01 0:0x: "Listening mock can be timed, practice not timed" → final rule:

     · Mock-exam types (full Reading / full Listening / full Writing / single Writing Task) → show the choice box on entry, duration adjustable
     · Single-passage practice: Reading shows the box (default 20 minutes, adjustable); single Listening passage shows nothing and is not timed

   🔴 Why not reuse examGuideGate: that one relies on localStorage "seen once, skipped forever", whereas "whether to time it"
      is something that must be asked **on every entry**; reusing it would make the choice box disappear forever after the second entry.
      The look follows the .exg visual set (same card, same ✕/Esc/click-overlay close), but the logic is completely independent.
   🔴 Only remember "the minutes chosen last time" as the **default selected value next time**; never use that to skip the box.

   This file is shared by bank.html and writing.html (Reading/Listening + Writing use the same box),
   styles and nodes are injected by itself, with no dependency on any page's inline CSS, and it does not go into common.css.
   The only thing exposed externally is window.ExamTimerChoice. */
(function(){
  'use strict';

  var KEY = 'hub_exam_timermin_';

  /* Five scenes: default is the default value in her rule.
     EXAM-TIMER-POP-FIX-1: the presets row is retired (no longer rendered); the field is kept only so opts.presets stays compatible and doesn't blow up. */
  var SCENES = {
    read_part:   { title: '这篇阅读要计时吗？', desc: '单篇练习默认 20 分钟，可以自己改。',  def: 20, presets: [10, 15, 20, 30] },
    read_full:   { title: '这套阅读要计时吗？', desc: '完整模考默认 60 分钟，可以自己改。',  def: 60, presets: [40, 50, 60, 75] },
    listen_full: { title: '这套听力要计时吗？', desc: '完整模考默认 30 分钟，可以自己改。',  def: 30, presets: [20, 25, 30, 40] },
    wrt:         { title: '这篇写作要计时吗？', desc: '默认按官方时长，可以自己改。',      def: 40, presets: [20, 30, 40, 60] },
    wrt_full:    { title: '这场写作要计时吗？', desc: '完整模考默认 60 分钟，可以自己改。',  def: 60, presets: [40, 50, 60, 75] }
  };

  /* Her 11-05 note: "the plus/minus here should change by one minute, not five" — the ± step changed from 5 to 1.
     The bounds 1–180, per-scene defaults (single Reading 20 / full set 60, etc.), presets shortcuts, and the "no timing" button are all unchanged. */
  var MIN_MIN = 1, MAX_MIN = 180, STEP_MIN = 1;

  function clampMin(n){
    return Math.min(MAX_MIN, Math.max(MIN_MIN, Math.round(Number(n) || 0)));
  }
  function bumpMin(v, dir){
    var n = (Number(v) || 0) + dir * STEP_MIN;
    return clampMin(n < 1 && dir < 0 ? MAX_MIN : n);
  }

  function lastMin(scene){
    try{
      var v = parseInt(localStorage.getItem(KEY + scene), 10);
      if(v >= MIN_MIN && v <= MAX_MIN) return v;
    }catch(e){}
    return null;
  }
  function saveMin(scene, m){
    try{ localStorage.setItem(KEY + scene, String(m)); }catch(e){}
  }

  var _cssDone = false;
  function injectCss(){
    if(_cssDone || document.getElementById('tmrCss')) return;
    _cssDone = true;
    var st = document.createElement('style');
    st.id = 'tmrCss';
    /* Same visual set as bank.html's .exg (pre-exam guide card): the same white card, the same ✕, the same primary button */
    st.textContent = ''
      + '.tmr{position:fixed;inset:0;z-index:9600;background:rgba(17,24,39,.45);display:flex;'
      +   'align-items:center;justify-content:center;padding:20px}'
      + '.tmr-c{position:relative;background:#fff;border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.28);'
      +   'max-width:420px;width:100%;padding:24px 22px 16px;box-sizing:border-box}'
      + '.tmr-x{position:absolute;top:9px;right:9px;width:34px;height:34px;border:none;background:none;'
      +   'font-size:16px;color:#6b7280;cursor:pointer;border-radius:8px;line-height:1}'
      + '.tmr-x:hover{background:#f3f4f6;color:#111}'
      + '.tmr-c h4{margin:0 14px 6px 0;font-size:16px;font-weight:800;color:#111;line-height:1.45}'
      + '.tmr-d{font-size:12.5px;color:#6b7280;line-height:1.6;margin:0 0 14px}'
      + '.tmr-stepper{gap:10px}'
      + '.tmr-arr{appearance:none;font:inherit;font-size:16px;font-weight:800;color:#111;cursor:pointer;'
      +   'width:40px;height:40px;border:1px solid #d5d9de;background:#fff;border-radius:9px;line-height:1;'
      +   'flex:none;display:inline-flex;align-items:center;justify-content:center;user-select:none}'
      + '.tmr-arr:hover{border-color:#111}'
      + '.tmr-arr:focus-visible{outline:2px solid #237a74;outline-offset:2px}'
      + '.tmr-unit{color:#374151}'
      + '.tmr-row{display:flex;align-items:center;gap:8px;font-size:13px;color:#374151;margin:0 0 16px}'
      + '.tmr-i{appearance:none;font:inherit;font-size:13.5px;font-weight:700;color:#111;width:74px;'
      +   'text-align:center;border:1px solid #d5d9de;background:#fff;border-radius:9px;padding:7px 6px;'
      +   'box-sizing:border-box}'
      + '.tmr-i:focus{outline:none;border-color:#237a74;box-shadow:0 0 0 3px rgba(35,122,116,.15)}'
      + '.tmr-b{display:flex;justify-content:flex-end;gap:9px;flex-wrap:wrap}'
      + '.tmr-go,.tmr-no{appearance:none;font:inherit;font-size:14px;font-weight:800;cursor:pointer;'
      +   'border-radius:10px;padding:10px 18px;line-height:1.2}'
      + '.tmr-go{color:#fff;background:#237a74;border:1px solid #237a74}'
      + '.tmr-go:hover{filter:brightness(.94)}'
      + '.tmr-no{color:#374151;background:#fff;border:1px solid #d5d9de}'
      + '.tmr-no:hover{border-color:#111;color:#111}'
      + '.tmr-go:focus-visible,.tmr-no:focus-visible{outline:2px solid #237a74;outline-offset:2px}'
      + '[data-theme="dark"] .tmr-c{background:#1b1b1b;box-shadow:0 20px 60px rgba(0,0,0,.55)}'
      + '[data-theme="dark"] .tmr-c h4{color:#f2f2f4}'
      + '[data-theme="dark"] .tmr-d,[data-theme="dark"] .tmr-row{color:#9aa0a6}'
      + '[data-theme="dark"] .tmr-i,[data-theme="dark"] .tmr-no,[data-theme="dark"] .tmr-arr{'
      +   'background:#262626;border-color:#3a3f45;color:#f2f2f4}'
      + '[data-theme="dark"] .tmr-x{color:#9aa0a6}'
      + '[data-theme="dark"] .tmr-x:hover{background:#262626;color:#f2f2f4}'
      + '@media(max-width:640px){.tmr-c{padding:20px 18px 14px}.tmr-b{flex-direction:column-reverse}'
      +   '.tmr-go,.tmr-no{width:100%;text-align:center}}';
    document.head.appendChild(st);
  }

  /* show(scene, opts, cb)
       scene : key in SCENES
       opts  : { def: override the default minutes (Writing Task2=40 / Task1=20 must vary by question), presets: override the presets }
       cb    : function(minutes|null) — null means "no timing" */
  /* Value contract for cb of show(scene, opts, cb): Number = minutes (>0, enter with timing) /
     null = enter without timing / 'exit' = give up and exit (consumer goes back to the list, no paper opened). */
  function show(scene, opts, cb){
    /* 🔴 Automation bypass gate (for probes only; the product path is unaffected):
       There are 12 regression probes under tests/ that rely on "click Start Test / click a question" to go straight into the exam and assert;
       once the choice box appears, they all get stuck at the entry step (measured: shell5 37/46, examtools simply times out).
       A probe can write localStorage['hub_exam_timer_auto'] = minutes (with '0' = no timing) before entering to go straight through;
       real users never write this key → they still get asked every time. Same approach as the existing hub_exam_guide_v2_* pattern. */
    try{
      var auto = localStorage.getItem('hub_exam_timer_auto');
      if(auto !== null && auto !== ''){
        var am = Number(auto);
        cb(isFinite(am) && am > 0 ? am : null);
        return;
      }
    }catch(e){}
    opts = opts || {};
    var cfg = SCENES[scene] || SCENES.read_part;
    var presets = opts.presets || cfg.presets;
    var defMin = (opts.def > 0) ? opts.def : cfg.def;
    var remembered = lastMin(scene);
    var cur = remembered || defMin;
    /* RV-TIMER-DESC-1 (B1 11-03 mock-exam deep dive P2): the copy hard-codes "default X minutes", but the input is pre-filled with the remembered last value —
       after one use the copy no longer matches reality. When a remembered value exists and differs from this scene's default, say "last time you used X minutes" instead. */
    var desc = cfg.desc;
    if(remembered && remembered !== defMin) desc = '上次用了 ' + remembered + ' 分钟，可以自己改。';

    injectCss();
    var old = document.getElementById('tmrBox');
    if(old && old.parentNode) old.parentNode.removeChild(old);

    var wrap = document.createElement('div');
    wrap.className = 'tmr'; wrap.id = 'tmrBox';
    /* EXAM-TIMER-POP-FIX-1 (her four decisions on 11-02):
       ① Presets row removed entirely (presets no longer rendered, data-tmrp branch retired);
       ② Duration is a single row: "− input +" with left/right arrows, 1 minute per step, clamped to 1–180 (the old duplicate "custom" row was removed, EXAM-TIMER-POP-DUP-1);
       ③ ✕/Esc = give up and exit back to the list (cb passes 'exit'; the consumer recognizes it and doesn't open the paper);
       ④ Keep both "no timing" and "start with this duration" buttons (❌ is semantically separate from "no timing": ❌ means don't do this passage).
       ❌ Exit protocol: cb('exit') — bank.js/writing.js consumers treat 'exit' as the back-to-list path. */
    wrap.innerHTML = '<div class="tmr-c" role="dialog" aria-modal="true" aria-label="计时设置">'
      + '<button type="button" class="tmr-x" data-tmrclose aria-label="Close">✕</button>'
      + '<h4>' + cfg.title + '</h4>'
      + '<p class="tmr-d">' + desc + '</p>'
      + '<div class="tmr-row tmr-stepper">'
      +   '<button type="button" class="tmr-arr" data-tmrdn aria-label="减少 1 分钟">−</button>'
      +   '<input class="tmr-i" type="number" inputmode="numeric" min="' + MIN_MIN + '" max="' + MAX_MIN
      +     '" step="' + STEP_MIN + '" value="' + cur + '" data-tmrin aria-label="自定义分钟数">'
      +   '<button type="button" class="tmr-arr" data-tmrup aria-label="增加 1 分钟">＋</button>'
      +   '<span class="tmr-unit">分钟</span>'
      + '</div>'
      + '<div class="tmr-b">'
      +   '<button type="button" class="tmr-no" data-tmrno>不计时</button>'
      +   '<button type="button" class="tmr-go" data-tmrgo>按这个时长开始</button>'
      + '</div>'
      + '</div>';
    document.body.appendChild(wrap);

    var input = wrap.querySelector('[data-tmrin]');
    var fired = false;

    function paint(){
      /* The presets row is retired; paint no longer has the job of lighting up presets (keep the empty hook; out-of-range write-backs still call it) */
    }
    function teardown(){
      var el = document.getElementById('tmrBox');
      if(el && el.parentNode) el.parentNode.removeChild(el);
      document.removeEventListener('keydown', onKey, true);
    }
    /* finish('exit') = give up and exit; finish(null) = enter without timing. ✕/Esc go through exit. */
    function finish(min){
      if(fired) return; fired = true;
      teardown();
      if(min === 'exit'){ cb('exit'); return; }   /* ✕/Esc = give up this passage; consumer goes back to the list */
      if(min > 0) saveMin(scene, min);
      cb(min > 0 ? min : null);
    }
    function onKey(ev){
      if(ev.key === 'Escape' || ev.keyCode === 27){ ev.preventDefault(); finish('exit'); }
    }
    document.addEventListener('keydown', onKey, true);

    wrap.addEventListener('click', function(ev){
      var t = ev.target;
      if(!t || !t.closest) return;
      if(t === wrap || t.closest('[data-tmrclose]')){ ev.preventDefault(); finish('exit'); return; }
      if(t.closest('[data-tmrno]')){ ev.preventDefault(); finish(null); return; }
      /* ± arrows: 1 minute per step, clamped to 1–180 (decreasing below 0 wraps to 180, same rule as the numeric input min/max) */
      var dn = t.closest('[data-tmrdn]');
      if(dn){
        ev.preventDefault();
        if(input) input.value = String(bumpMin(input.value, -1));
        return;
      }
      var up = t.closest('[data-tmrup]');
      if(up){
        ev.preventDefault();
        if(input) input.value = String(bumpMin(input.value, +1));
        return;
      }
      if(t.closest('[data-tmrgo]')){
        ev.preventDefault();
        /* 🔴 One click must start it; never make the user "click twice".
           The first version was written as "on out-of-range, write back to the input then return"; in testing (_ptc_edge 11 red) that meant:
           enter 999 and click Start → the box didn't move, the input became 180, and the user sat there having to click again.
           When she presses "start with this duration" she means "start"; an extra stop in the middle is needless friction.
           The clamping rule now (all done within that one click, no second one):
             · non-numeric / empty / 0 / negative → fall back to this scene's default minutes (the scene default she picked herself)
             · over 180                         → clamp to 180
           Writing back to the input is only to make the return value match the screen, then finish immediately. */
        var raw = (input && input.value != null) ? String(input.value).trim() : '';
        var n = Number(raw);
        var v;
        if(raw === '' || !isFinite(n) || n <= 0) v = defMin;
        else v = Math.min(MAX_MIN, Math.max(MIN_MIN, Math.round(n)));
        if(input) input.value = String(v);
        paint();
        finish(v);
      }
    });
    if(input){
      input.addEventListener('input', paint);
      input.addEventListener('keydown', function(ev){
        if(ev.key === 'Enter'){ ev.preventDefault(); var g = wrap.querySelector('[data-tmrgo]'); if(g) g.click(); }
      });
      try{ input.focus({ preventScroll: true }); input.select(); }catch(e){}
    }
  }

  window.ExamTimerChoice = { show: show, scenes: SCENES, last: lastMin };
})();
