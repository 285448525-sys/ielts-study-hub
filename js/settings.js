// 10-23 T-002 step 5: applyFontScale / applyReduceMotion are defined in js/common.js (must be usable on every page),
// This file only handles form prefill and immediate application after persistence.
// 11-19: settings.js depends on the global $ exposed by common-shell.js. When arriving from the me.html desktop view via location.replace,
// if saveSettings fires before common-shell is ready, "$ is not defined" occurs → the save fails silently.
// Add a same-signature fallback here; existing behavior is unchanged; common-shell later assigns the same implementation.
if (typeof window.$ !== 'function') {
  window.$ = function (s) { return document.querySelector(s); };
}

/* ═══ SET-2b (10-27) · debounced saving for preference toggles ═══
   she reported at 10:0x that "switching the three-way control stalls": every click synchronously calls hubSave() = full JSON.stringify(DATA) +
   localStorage.setItem; her real DATA has thousands of words/records (1~3MB), serialization takes 50~150ms — a visible hitch on the main thread.
   → the **pure preference toggles** (dark-mode three-way / body-font-size three-way) now use a 500ms debounce; the theme is applied immediately (without waiting for persistence).
   🔴 Only change the save calls for preference toggles. **Do not touch a single hubSave() on the form-save paths
      (saveSettings / password change / targets, etc.)** — those are explicit save actions and must persist immediately.
   🔴 js/data.js is A's territory; do not change a single line of hubSave itself. */
var _setSaveTimer = null;
function setSaveSoon(){
  clearTimeout(_setSaveTimer);
  _setSaveTimer = setTimeout(function(){
    _setSaveTimer = null;
    if(typeof hubSave === 'function') hubSave();
  }, 500);
}
/* Fallback: if the page is closed within the 500ms debounce window, flush once to persist so preferences aren't lost.
   🔴 Reuse an existing beforeunload listener on the page if there is one (check first); don't bind two. */
(function bindSetSaveFlush(){
  if(window.__setSaveFlushBound) return;
  window.__setSaveFlushBound = true;
  window.addEventListener('beforeunload', function(){
    if(_setSaveTimer){ clearTimeout(_setSaveTimer); _setSaveTimer = null; if(typeof hubSave === 'function') hubSave(); }
  });
})();

/* SET-TARGET-1 (11-17): the "current score" for the four sections only displays the most recent result in which all four sections are complete;
   if there's no complete record, show "—". Reads DATA.scores only; writes no fields. */
function latestFullScore(){
  if(typeof DATA === 'undefined' || !DATA || !Array.isArray(DATA.scores)) return null;
  var keys = ['listening','reading','writing','speaking'];
  var list = DATA.scores.filter(function(x){
    if(!x) return false;
    for(var i = 0; i < keys.length; i++){
      var v = x[keys[i]];
      if(v == null || v === '' || !isFinite(Number(v))) return false;
    }
    return true;
  });
  if(!list.length) return null;
  list.sort(function(a,b){ return String(b.date || '').localeCompare(String(a.date || '')); });
  return list[0];
}
function paintCurrentScores(){
  var last = latestFullScore();
  document.querySelectorAll('[data-cur]').forEach(function(b){
    var v = last ? Number(last[b.getAttribute('data-cur')]) : NaN;
    if(isFinite(v)){
      b.textContent = v.toFixed(1);
      b.classList.remove('none');
    }else{
      b.textContent = '—';
      b.classList.add('none');
    }
  });
}

// Prefill the settings form from the current DATA.settings (called after login merges cloud data, to ensure "target score / daily goal" etc. visibly restore)
function populateSettingsForm(){
  const s = DATA.settings || {};
  if($('#sName')) $('#sName').value = s.name || '';
  if($('#sExam')) $('#sExam').value = s.examDate || '';
  /* 10/2 (she approved): the "N days until exam" badge was removed entirely (it made the layout ugly) — settingsCountdown rendering is retired; the exam countdown still exists on the home page / sprint card */
  if($('#sGoal')) $('#sGoal').value = s.dailyGoalHours || '';
  /* SET-2 (10-26): theme prefill changed to a **three-way seg** (the moon toggle and "follow system" checkbox were deleted).
     Rule: light up one segment directly from DATA.settings.theme — for auto, highlight "follow system",
     **no longer** light up the moon based on the current screen's light/dark mode (that was the old semantic; the two states would conflict).
     Use window.__set2PaintTheme (registered in the binding section here); fall back to an inline implementation if unavailable. */
  try{
    var _themeVal = (s.theme === 'dark' || s.theme === 'auto') ? s.theme : 'light';
    if(typeof window.__set2PaintTheme === 'function'){ window.__set2PaintTheme(); }
    else{
      var _tabs = document.querySelectorAll('.set-theme-tab[data-theme-val]');
      Array.prototype.forEach.call(_tabs, function(b){
        var on = b.getAttribute('data-theme-val') === _themeVal;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      });
    }
  }catch(e){}

  /* KIMI-THEME-1 (10-26): prefill for the three-choice theme appearance (separate localStorage key, not in DATA.settings —
     the sync whitelist belongs to A; appearance preferences are local-first to avoid touching the shared layer).
     Default ink (cyan-ink academic) = her default; before A lands the variables, clicking here doesn't change colors but doesn't error either. */
  try{
    var _scheme = localStorage.getItem('hub_theme_scheme') || 'ink';
    if (_scheme !== 'ink' && _scheme !== 'cool' && _scheme !== 'warm') _scheme = 'ink';
    document.querySelectorAll('.set-scheme-tab[data-scheme]').forEach(function(b){
      var on = b.getAttribute('data-scheme') === _scheme;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }catch(e){}

  const t = s.targets || {};
  if($('#tOverall')) $('#tOverall').value = t.overall || '';
  if($('#tListening')) $('#tListening').value = t.listening || '';
  if($('#tReading')) $('#tReading').value = t.reading || '';
  if($('#tWriting')) $('#tWriting').value = t.writing || '';
  if($('#tSpeaking')) $('#tSpeaking').value = t.speaking || '';

  if($('#sPron')) $('#sPron').value = (s.pronunciationScore != null ? s.pronunciationScore : '');
  if($('#sFlu')) $('#sFlu').value = (s.fluencyScore != null ? s.fluencyScore : '');
  paintCurrentScores();
  /* F-4 (10-25): the #sChime / #sReduceMotion controls were deleted (verified 0 occurrences in settings.html) → these two prefill lines were pure no-ops, cleared. The fields chimeOnDone / reduceMotion are always retained (in the sync whitelist, no data loss). */
  // 10-23 T-002 step 5: prefill body font size (default md=standard) and reduced motion (default off)
  const _font = (s.fontScale === 'sm' || s.fontScale === 'lg') ? s.fontScale : 'md';
  if(typeof applyFontScale === 'function') applyFontScale(_font);
  /* 10/3 22:55: the #sAcct login form was deleted (she approved: "don't show a bare account/password form when logged out; instead guide the user to login.html"),
     prefill logic removed along with it. */
}

ready(() => {
  populateSettingsForm();
  renderSyncState();

  /* ===== SET-AV-POP-FIX-1 (10/29): position the avatar popover relative to the avatar button =====
     she reported at 16:1x "I clicked the avatar and this is what came up" (the popover wrongly stretched to full width and dropped below the account card).
     🔴 Root cause: #avatarCard is a sibling of .set-topbar, has 0 width and no positioning, while .av-pop is
        `position:absolute; left:0; right:0` → the left/right reference became the **entire .set-topbar** (1132px),
        so the popover was stretched to full width instead of hugging the avatar.
     🔴 Don't touch the shared layer: js/av-picker.js belongs to A1; here we only set the popover coordinates at the page level.
     ✅ Approach: after opening (av-picker's avOpen sets card.hidden to false), compute fixed coordinates from the button's measured position on the next frame;
        recompute on window resize/scroll, and clamp within the viewport when out of bounds. Narrow screens still use the CSS centered-card form (the ≤640 section is untouched). */
  (function bindAvatarPopPos(){
    var btn  = document.getElementById('acctAvatarBtn');
    var card = document.getElementById('avatarCard');
    if(!btn || !card) return;
    if(btn.__avPopPosBound) return;   /* Element-level idempotency: rebind after soft navigation replaces the nodes */
    btn.__avPopPosBound = true;

    function place(){
      if(card.hidden) return;
      var pop = card.querySelector('.av-pop');
      if(!pop) return;
      var r = btn.getBoundingClientRect();
      var W = Math.min(360, window.innerWidth - 32);
      /* Align the left edge with the left side of the avatar (-8 = align the round button's visual center with the popover's inner padding); clamp back into the viewport when out of bounds */
      var left = Math.max(12, Math.min(r.left - 8, window.innerWidth - W - 12));
      pop.style.position = 'fixed';
      pop.style.left = left + 'px';
      pop.style.right = 'auto';
      pop.style.width = W + 'px';
      pop.style.top = (r.bottom + 8) + 'px';
      pop.style.transform = 'none';
      pop.style.maxHeight = Math.max(220, window.innerHeight - r.bottom - 24) + 'px';
      pop.style.overflowY = 'auto';
    }
    /* Two frames: the first lets av-picker's avOpen finish (it sets card.hidden to false); the second measures */
    btn.addEventListener('click', function(){
      requestAnimationFrame(function(){ requestAnimationFrame(place); });
    });
    /* Clear the inline coordinates on close so fixed values don't linger into next time (the next open recomputes anyway, but cleaning up is safer) */
    ['avPopClose','avPopDone'].forEach(function(id){
      var el = document.getElementById(id);
      if(el && !el.__avPopResetBound){
        el.__avPopResetBound = true;
        el.addEventListener('click', function(){
          var pop = card.querySelector('.av-pop');
          if(pop){ pop.style.cssText = ''; }
        });
      }
    });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);

    /* Close on outside click: the acceptance criteria require "Esc / outside click / Done button all close it".
       Esc (av-picker.js:220) and the Done/Close buttons already existed; outside click didn't — added at the page level.
       ⚠️ Use mousedown and check closest to avoid closing accidentally while drag-selecting an avatar (press and release inside the avatar grid counts as inside). */
    if(!document.__setAvPopOutsideBound){
      document.__setAvPopOutsideBound = true;
      document.addEventListener('mousedown', function(e){
        var c = document.getElementById('avatarCard');
        if(!c || c.hidden) return;
        if(e.target.closest('#avatarCard') || e.target.closest('#acctAvatarBtn')) return;
        c.hidden = true;
        var b = document.getElementById('acctAvatarBtn');
        if(b) b.setAttribute('aria-expanded', 'false');
      });
    }
  })();

  // Evening of 10/1 · auto-save (she approved removing the "Save all settings" bar): any setting change → 600ms debounce → saveSettings
  // The theme toggle has its own immediate handler; it doesn't go through this debounce channel
  const AUTO_SAVE_IDS = ['sName','sExam','sGoal','tOverall','tListening','tReading','tWriting','tSpeaking','sPron','sFlu'];   /* F-4: sChime was deleted (S-1); keeping it is just a no-op */
  let _autoSaveTimer = null;
  const autoSave = () => { clearTimeout(_autoSaveTimer); _autoSaveTimer = setTimeout(saveSettings, 600); };
  /* 🔴 10/4 16:50: originally **only change was bound**. change only fires when "the value changed and lost focus" —
     she reported at 16:40 "nothing happens on the settings page, it won't respond", and the `_tmp_inp` probe confirmed it: after typing character by character,
     `DATA.settings.targets` was still no-DATA (no blur → change never fired → **what was typed wasn't saved**).
     The symptom was "I clearly filled it in / clicked, but it's gone after a refresh", easily mistaken for "the button doesn't respond".
     Fix: **bind both input (every keystroke) and change (blur)**; the 600ms debounce is unchanged, and typing itself now gives visible feedback. */
  AUTO_SAVE_IDS.forEach(id => {
    const el = document.getElementById(id); if(!el) return;
    el.addEventListener('input', autoSave);
    el.addEventListener('change', autoSave);
  });
  /* KIMI-THEME-1 (10-26): three-choice theme appearance.
     🔴 Writes three things: the localStorage key hub_theme_scheme (local appearance preference, not in DATA.settings —
        the sync whitelist belongs to A; don't touch the shared layer) + documentElement.dataset.scheme (A's CSS writes variables keyed on [data-scheme]).
     ⚠️ Don't touch a single line of #sThemeToggle / #sThemeAuto — light/dark/auto and the three appearances are two orthogonal sets.
     🔴 SET-RE-BRK-1 (10/28): the idempotency marker must be on **the element**; it used to be window.__wmSchemeBound —
        after soft navigation replaces <main>, the buttons are brand-new nodes but the marker on window remains → never rebound →
        when she clicked "theme appearance" only the av-picker global hijack was running (bindThemeSeg below was fixed the same way; this spot was missed). */
  (function bindSchemeSeg(){
    var _schemeTabs = document.querySelectorAll('.set-scheme-tab[data-scheme]');
    if(!_schemeTabs.length) return;
    var _box = _schemeTabs[0].parentElement;
    if(!_box || _box.__setSchemeBound) return;
    _box.__setSchemeBound = true;
    _schemeTabs.forEach(function(b){
      b.addEventListener('click', function(){
        var v = b.getAttribute('data-scheme') || 'ink';
        _schemeTabs.forEach(function(x){
          var on = x === b;
          x.classList.toggle('on', on);
          x.setAttribute('aria-checked', on ? 'true' : 'false');
        });
        try{ localStorage.setItem('hub_theme_scheme', v); }catch(e){}
        try{ document.documentElement.setAttribute('data-scheme', v); }catch(e){}
        try{ if(typeof toast === 'function') toast('主题外观已切换'); }catch(e){}
      });
    });
    /* Apply once on page entry (only apply if stored locally; for the default ink don't write the attribute — consistent with "zero impact for existing users") */
    var _saved = localStorage.getItem('hub_theme_scheme');
    if(_saved === 'cool' || _saved === 'warm'){
      document.documentElement.setAttribute('data-scheme', _saved);
    }
  })();

  /* ═══ SET-1 (10-26) · identity card "click the username to rename in place" ═══
     mockup design/_mockup-settings-merged-account-2026-10-26.html: click .me-name → turns into an input + Save/Cancel;
     Enter saves, Esc cancels. **Saving still uses the original path** (#sName input/change → 600ms debounce → saveSettings),
     so no new save logic here: when switching to input mode, feed the current value into #sName, dispatch input after editing,
     and rely on the channel already bound in AUTO_SAVE_IDS to persist (zero new logic).
     🔴 Put the idempotency marker on the element (after soft navigation replaces <main> the elements are new; a window-level marker would block rebinding). */
  (function bindInlineRename(){
    var row = $('#nameRow'), edit = $('#editRow'), txt = $('#nameTxt');
    var inp = $('#sName'), saveBtn = $('#nameSave'), cancelBtn = $('#nameCancel');
    if(!row || !edit || !txt || !inp) return;
    if(txt.__set1Bound) return;
    txt.__set1Bound = true;

    function openEdit(){
      edit.hidden = false;
      row.hidden = true;
      inp.value = (DATA.settings && DATA.settings.name) || '';
      try{ inp.focus(); inp.select && inp.select(); }catch(e){}
    }
    function closeEdit(){
      edit.hidden = true;
      row.hidden = false;
    }
    function commit(){
      var v = String(inp.value || '').trim();
      if(v.length > 24) v = v.slice(0, 24);
      inp.value = v;
      /* Use the existing save path: call saveSettings() directly (the same function the AUTO_SAVE_IDS debounce lands on),
         then blur the input — the debounce branch only runs on input/change, so calling it explicitly is more reliable,
         and it avoids missing the _fieldTs timestamp just because we only dispatched an event (cloud merge uses it to decide which side is newer). */
      try{
        if(typeof saveSettings === 'function') saveSettings();
      }catch(e){}
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      if(txt) txt.textContent = v || (DATA.settings && DATA.settings.syncCode) || '未登录';
      closeEdit();
      try{ if(typeof toast === 'function') toast('用户名已保存'); }catch(e){}
    }

    txt.addEventListener('click', openEdit);
    txt.addEventListener('keydown', function(ev){
      if(ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); openEdit(); }
    });
    if(saveBtn) saveBtn.addEventListener('click', commit);
    if(cancelBtn) cancelBtn.addEventListener('click', closeEdit);
    inp.addEventListener('keydown', function(ev){
      if(ev.key === 'Enter'){ ev.preventDefault(); commit(); }
      else if(ev.key === 'Escape'){ ev.preventDefault(); closeEdit(); }
    });
  })();

  /* ═══ SET-2 (10-26 · her 18:2x) · dark-mode three-way slider ═══
     The two old bindings "moon toggle (#sThemeToggle) + follow system (#sThemeAuto)" were **retired as a block** — both elements were deleted from the HTML.
     Now a single three-way seg expresses the same thing: day=light / night=dark / follow system=auto.
     The value is still written to DATA.settings.theme (the auto branch of applyTheme and the TH-SYS listener are untouched).
     🔴 Put the idempotency marker on **the element** (__set2Bound) — after soft navigation replaces <main> the elements are new; a window-level marker would block rebinding. */
  (function bindThemeSeg(){
    var tabs = document.querySelectorAll(".set-theme-tab[data-theme-val]");
    if(!tabs.length) return;
    var box = tabs[0].parentElement;
    if(!box || box.__set2Bound) return;
    box.__set2Bound = true;
    function paint(){
      var v = (DATA.settings && DATA.settings.theme) || "light";
      if(v !== "dark" && v !== "auto") v = "light";
      tabs.forEach(function(b){
        var on = b.getAttribute("data-theme-val") === v;
        b.classList.toggle("on", on);
        b.setAttribute("aria-checked", on ? "true" : "false");
      });
    }
    box.addEventListener("click", function(ev){
      var b = ev.target && ev.target.closest ? ev.target.closest(".set-theme-tab[data-theme-val]") : null;
      if(!b) return;
      ev.preventDefault();
      var v = b.getAttribute("data-theme-val");
      if(v !== "light" && v !== "dark" && v !== "auto") return;
      DATA.settings.theme = v;
      applyTheme();
      setSaveSoon();   /* SET-2b: full persistence goes through a 500ms debounce; the theme itself is already applied immediately */
      if(DATA.settings.syncCode) scheduleCloudUpload();
      paint();
      try{ if(typeof toast === "function"){
        toast(v === "auto" ? "已改为跟随系统" : (v === "dark" ? "已切到夜间" : "已切到日间"));
      } }catch(e){}
    });
    paint();                       /* On first paint, light up according to DATA.settings.theme (auto highlights "follow system"; no longer checks screen light/dark) */
    window.__set2PaintTheme = paint;  /* Can repaint after cloud merge or other entry points change theme */
  })();
  /* SET-FONT-1 (10-27): the body-font-size three-way control had no binding — clicking the three .av-tab[data-font] buttons in the HTML did nothing.
     Same approach as bindThemeSeg above: click → immediately applyFontScale → persist on a 500ms debounce.
     Put the idempotency marker on the element (rebinding after soft navigation swaps the shell won't collide). */
  (function bindFontSizeSeg(){
    var tabs = document.querySelectorAll('.set-font-tabs [data-font]');
    if(!tabs.length) return;
    var box = tabs[0].parentElement;
    if(!box || box.__setFontSegBound) return;
    box.__setFontSegBound = true;
    function paint(){
      var v = DATA.settings.fontScale;
      if(v !== 'sm' && v !== 'lg') v = 'md';
      tabs.forEach(function(b){
        var on = b.getAttribute('data-font') === v;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      });
    }
    box.addEventListener('click', function(ev){
      var b = ev.target && ev.target.closest ? ev.target.closest('[data-font]') : null;
      if(!b) return;
      ev.preventDefault();
      var v = b.getAttribute('data-font');
      if(v !== 'sm' && v !== 'md' && v !== 'lg') return;
      DATA.settings.fontScale = v;
      /* SET-RE-BRK-1 (10/28): the extra inline binding in settings.html is retired; the
         _fieldTs.fontScale it used to write (the basis for "which field is newer" during cloud merge) moved here, semantics unchanged. */
      DATA.settings._fieldTs = DATA.settings._fieldTs || {};
      DATA.settings._fieldTs.fontScale = Date.now();
      if(typeof applyFontScale === 'function') applyFontScale(v);
      setSaveSoon();   /* Debounced persistence; the font size itself is already applied immediately */
      if(DATA.settings.syncCode && typeof scheduleCloudUpload === 'function') scheduleCloudUpload();
      paint();
      try{ if(typeof toast === 'function') toast(v === 'lg' ? '字号已调大' : (v === 'sm' ? '字号已调小' : '字号已恢复标准')); }catch(e){}
    });
    paint();
  })();

  /* 🔴 S-2 (10-25): the four raw bindings below were **deleted as a block** — she said at 00:4x "I told you to delete the data backup page".
     They used to be four lines like $('#exportBtn').addEventListener(...), **with no null check**:
     $ = document.querySelector (js/common-shell.js:7) returns null when the element isn't found →
     once the HTML was deleted, line 76 immediately threw TypeError: Cannot read properties of null,
     and **all 27 subsequent $('#...') bindings stopped running** (save/prefill/font size/theme all broken).
     This isn't a theoretical risk — it's a repeat of the #resetBtn incident (recorded in the original settings.html comments).
     ⇒ Their HTML is gone, so those raw bindings were deleted rather than left unsafe.
     ⚠️ Keep the three **function bodies** exportData / importData / resetData (below). Only #exportBtn is restored,
        and only with a null check, because $ = document.querySelector and a bare binding once broke every later binding. */

  /* Read-only local JSON backup; it never writes or deletes cloud data. */
  var exportBtn = $('#exportBtn');
  if(exportBtn) exportBtn.addEventListener('click', exportData);

  /* 10/3 22:55: the login / password-change forms and buttons were deleted as a block (she approved: "when logged out, show 'not logged in' + one button
     guiding to a dedicated login page"). The authLogin / authRegister / authFinishRegister functions themselves are untouched in
     common.js and continue to be used by login.html — the settings page simply no longer calls them.
     Deleted bindings: #syncLoginBtn click / #sPass keydown(Enter) / #syncRegisterBtn click. */
  $('#syncChangeBtn').addEventListener('click', () => {
    const f = $('#syncChangeForm');
    if(f) f.style.display = (f.style.display === 'none' || !f.style.display) ? '' : 'none';
  });
  $('#syncChangeSave').addEventListener('click', async () => {
    const r = await authChangePassword($('#sOldPass') ? $('#sOldPass').value : '', $('#sNewPass') ? $('#sNewPass').value : '');
    if(r.ok){
      const f = $('#syncChangeForm'); if(f) f.style.display = 'none';
      const o = $('#sOldPass'), n = $('#sNewPass');
      if(o) o.value = ''; if(n) n.value = '';
    }
  });
  $('#syncLogoutBtn').addEventListener('click', async () => {
    if(!confirm('退出登录后停止云同步（本机数据保留）。确定退出？')) return;
    await authLogout();
    renderAuthUI();
  });
  // The "check sync status / sync to cloud now" buttons were deleted (she approved on the evening of 10/1: auto-sync is enough; the syncDiagnose function is kept as backup)
  renderAuthUI();
  /* ACCT-01: bind the "delete account" entry and the second-confirmation popover (element-level idempotency; rerunning this file on soft navigation doesn't stack bindings) */
  bindDeleteAccount();

  // Prefill the form after cloud merge completes: after login/other-device sync, make "target score / daily goal" etc. immediately visible.
  // If the user is typing in the form (focus is in a settings input), don't overwrite, to avoid interrupting input.
  document.addEventListener('hub:data-merged', () => {
    const a = document.activeElement;
    if(a && a.tagName === 'INPUT' && /^[ts]/.test(a.id || '')) return;
    populateSettingsForm();
  });
});

function saveSettings(){
  // Only assign and stamp _fieldTs on fields that "actually changed".
  // ⚠️ The old code stamped now on every field indiscriminately: on a new device, just changing the theme or saving once would mark all-zero targets (default = not filled in)
  // with the latest timestamp too → on login merge "local is newer" overrides the true cloud value → target scores are lost when syncing across devices (reported by Zhizhi on 9/6, reproduced in S2/S5).
  const now = Date.now();
  DATA.settings._fieldTs = DATA.settings._fieldTs || {};
  const _set = (f, v) => {
    if(JSON.stringify(DATA.settings[f]) !== JSON.stringify(v)){
      DATA.settings[f] = v;
      DATA.settings._fieldTs[f] = now;
    }
  };
  _set('name', $('#sName').value.trim());
  _set('examDate', $('#sExam').value);
  // Always clear the legacy multi-session schedule array: examDate is the single source of truth. The old logic only cleared it when it had a value,
  // which missed the "user cleared the date" case — leftover examDates would make nextExamDate() fall back to showing a deprecated old schedule (countdown resurrected)
  _set('examDates', []);
  _set('dailyGoalHours', parseFloat($('#sGoal').value) || 0);
  /* SET-2 (10-26): theme is **no longer read from controls**.
     The old code read the checked state of #sThemeAuto / #sThemeToggle — both elements were deleted, so it was always null →
     the expression always took the 'light' branch, effectively "touching any other setting reset her night/follow-system back to day".
     Now: theme is written directly into DATA.settings.theme by the three-way seg click (bindThemeSeg);
     this spot only does a "value validation fallback" and doesn't override her choice. */
  (function(){
    var _t = DATA.settings.theme;
    if(_t !== 'dark' && _t !== 'auto') _t = 'light';
    _set('theme', _t);
  })();
  _set('targets', {
    overall: parseFloat($('#tOverall').value) || 0,
    listening: parseFloat($('#tListening').value) || 0,
    reading: parseFloat($('#tReading').value) || 0,
    writing: parseFloat($('#tWriting').value) || 0,
    speaking: parseFloat($('#tSpeaking').value) || 0,
  });
  // syncCode (cloud account) is only written by the login flow, no longer written casually by the "save settings" form — under the password system the account is part of the login state
  // Auto-sync is on by default; logout/account deletion turns it off, and saving settings must not silently re-enable it (otherwise a logged-out user keeps getting sync prompts).
  if(DATA.settings.autoSync == null) _set('autoSync', true);
  // Restored on 9/20: fixed pronunciation score / fluency score (0–9) are user-entered; empty = excluded from the total. The fields have always been in the cloud sync list (they come back on a new device).
  // ⚠️ Three iron rules: ① when an input is missing, **never write null** (it would silently clear the stored value); ② empty string → null (not filled = not counted);
  // ③ 0 is a valid value and must be persisted (don't use `parseFloat(x)||null` — it would swallow 0 as "not filled").
  const _band = (sel) => {
    const el = $(sel); if(!el) return undefined;          // Input absent: leave the original value untouched
    const v = String(el.value).trim(); if(v === '') return null;
    const x = parseFloat(v); return isNaN(x) ? null : x;
  };
  const _pron = _band('#sPron'); if(_pron !== undefined) _set('pronunciationScore', _pron);
  const _flu = _band('#sFlu');   if(_flu  !== undefined) _set('fluencyScore', _flu);
  /* F-4 (10-25): there used to be 3 more lines here: `if($('#sChime'/'#sAdhd'/'#sReduceMotion')) _set(...)`,
     all three controls were deleted by S-1 / S-1b respectively (verified 0 occurrences in settings.html) → pure no-ops, cleared.
     ⚠️ The fields chimeOnDone / reduceMotion are **always retained** in common-sync.js's
     SYNC_SETTINGS_FIELDS whitelist; not a single record is lost.
     ⚠️ Historical lesson kept on record: these lines used to be **bare reads** ($('#sChime').checked); as soon as the element was gone they threw a TypeError
     that aborted the whole saveSettings → "settings saved but the later items weren't persisted"; S-1 first added null checks, and this batch removed them entirely. */
  hubSave(); applyTheme();
  if(DATA.settings.syncCode) scheduleCloudUpload();   // If logged in, sync immediately (including pronunciation score etc.) to the cloud
  toast(DATA.settings.syncCode ? '设置已保存（已同步云端）' : '设置已保存'); // If logged out, don't falsely report "synced"
}

/* ===== design/80 Install to desktop (four-state rendering, settings page only) =====
   The whole card was deleted on the evening of 10/1 (she approved): renderPwaCard/bindPwaCard retired together with #pwaCard,
   the install entry remains in the lightweight bar at the bottom of the home page: "📦 Install to desktop". */

/* The AI Key settings module was taken offline (she approved on 10/1: after monetization all AI goes through the in-site channel; users don't touch Keys).
   saveRelay/testAIConnection/setAiStatus/setAiLoading were deleted; the existing DATA.settings.relayToken
   field stays in place (callRelay's auto logic still recognizes it, so devices with a stored Key need no migration). */

/* Xunfei speech configuration removed (recording / transcription features taken offline; the pronunciation score is now provided by the fixed score in settings) */


/* ===== 10/1 account + password auth UI (from 10/21, accounts are email-only) =====
   Server-side /api/auth (email_register/login/change/email_reset/logout); the session token is managed by common.js.
   10/3 22:55: the logged-out state no longer shows a bare form — changed to "not logged in + explanation + one button guiding to login.html"
   (the whole #syncLoginForm DOM block was deleted and replaced with #syncGuestBox; password change/logout stay on this page).
   10/21: the phone/username channel was removed from both frontend and backend; login and registration happen only in login.html, this page only handles password change and logout.
   The recovery-code mechanism was taken offline entirely (she approved on 10/1).*/
function renderAuthUI(){
  const loggedIn = !!(DATA.settings.syncCode && typeof authToken === 'function' && authToken());
  const ub = $('#syncUserBox'), gb = $('#syncGuestBox');   // ← #syncLoginForm deleted
  if(ub) ub.style.display = loggedIn ? '' : 'none';
  if(gb) gb.hidden = loggedIn;
  const el = $('#syncUserAcct');
  /* 10/5, her 14:29: "Isn't the username shown as 'logged in' actually the account? The username can use the one I filled in"
     → the large text in the top bar now shows the nickname (settings.name, i.e. Camille entered in "personal settings");
       only fall back to the account (syncCode) when no nickname is set, to avoid a blank top bar. */
  if(el) el.textContent = loggedIn ? ((DATA.settings.name || '').trim() || (DATA.settings.syncCode || '')) : '未登录';
  const st = $('#syncState');
  if(st && !loggedIn) st.textContent = '数据只存在这台设备';
  /* SET-1 (10-26): also refresh the username span on the identity card (the display slot for the rename-in-place flow).
     Rule is exactly the same as syncUserAcct above: show the nickname if present, otherwise fall back to the account; when logged out show "not logged in". */
  const nt = $('#nameTxt');
  if(nt) nt.textContent = loggedIn ? ((DATA.settings.name || '').trim() || (DATA.settings.syncCode || '')) : '未登录';
  /* ACCT-01: sync the availability of the "delete account" entry when login state changes */
  paintDeleteAcctEntry();
}

/* ═══ ACCT-01 (12-15) · self-service account deletion ═══
   Backend functions/api/auth.js delete_account: requires a login session + second-factor verification (current password or a 6-digit email code).
   The UI has two layers:
     · the settings.html "Danger zone · Delete account" card (#deleteAcctCard) — explains which data will be deleted;
     · the second-confirmation popover (#deleteAcctPop) — the Confirm button is enabled only after choosing "password / email code" and filling it in.
   🔴 Never call delete automatically: only POST when the user actively clicks "Confirm deletion" and the verification field is valid.
   🔴 Put the idempotency marker on the element (soft navigation re-runs this file via window.eval with new nodes; a window-level marker would block rebinding). */
function acctDeleteLoggedIn(){
  return !!(DATA && DATA.settings && DATA.settings.syncCode &&
    typeof authToken === 'function' && authToken());
}

function paintDeleteAcctEntry(){
  const btn = $('#deleteAcctBtn'), hint = $('#deleteAcctHint');
  if(!btn) return;
  const on = acctDeleteLoggedIn();
  btn.disabled = !on;
  btn.setAttribute('aria-disabled', on ? 'false' : 'true');
  if(hint) hint.textContent = on
    ? '注销前需要用密码或邮箱验证码确认；操作不可恢复。本机学习记录不会自动删除，如需清空请自行清除本站数据。'
    : '登录后才能注销账号。';
}

function bindDeleteAccount(){
  const trigger = $('#deleteAcctBtn');
  const pop = $('#deleteAcctPop'), back = $('#deleteAcctBackdrop');
  if(!trigger || !pop || !back) return;
  paintDeleteAcctEntry();
  if(trigger.__acctDelBound) return;
  trigger.__acctDelBound = true;

  const pass = $('#deleteAcctPass'), code = $('#deleteAcctCode');
  const send = $('#deleteAcctSendCode'), go = $('#deleteAcctGo');
  const cancel = $('#deleteAcctCancel'), err = $('#deleteAcctErr');
  const emailEl = $('#deleteAcctEmail');
  let mode = 'password';
  let busy = false;
  let cdTimer = null;
  let cd = 0;

  function setErr(t){ if(err) err.textContent = t || ''; }
  function refreshGo(){
    const v = mode === 'password'
      ? (pass ? String(pass.value || '') : '')
      : (code ? String(code.value || '').trim() : '');
    const ok = mode === 'password' ? v.length > 0 : /^\d{6}$/.test(v);
    if(go){
      go.disabled = busy || !ok;
      go.textContent = busy ? '正在注销…' : '确认注销';
    }
  }
  function setMode(m){
    mode = m === 'code' ? 'code' : 'password';
    pop.querySelectorAll('[data-del-mode]').forEach(function(b){
      const on = b.getAttribute('data-del-mode') === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    pop.querySelectorAll('[data-del-pane]').forEach(function(p){
      p.hidden = p.getAttribute('data-del-pane') !== mode;
    });
    setErr('');
    refreshGo();
    try{ (mode === 'password' ? pass : code).focus(); }catch(e){}
  }
  function open(){
    paintDeleteAcctEntry();
    if(!acctDeleteLoggedIn()){
      try{ if(typeof toast === 'function') toast('请先登录后再注销账号'); }catch(e){}
      return;
    }
    if(emailEl) emailEl.textContent = (DATA.settings && DATA.settings.syncCode) || '当前账号';
    if(pass) pass.value = '';
    if(code) code.value = '';
    busy = false;
    setMode('password');
    refreshGo();
    back.hidden = false;
    pop.hidden = false;
    /* Focus "Cancel" by default — an accidental Enter won't delete the account */
    try{ if(cancel && cancel.focus) cancel.focus(); }catch(e){}
  }
  function close(){
    if(busy) return;
    back.hidden = true;
    pop.hidden = true;
    setErr('');
    if(cdTimer){ clearTimeout(cdTimer); cdTimer = null; cd = 0; }
    if(send){ send.disabled = false; send.textContent = '获取验证码'; }
  }
  function tick(){
    if(!send) return;
    if(cd > 0){
      send.disabled = true;
      send.textContent = cd + ' 秒后重发';
      cd--;
      cdTimer = setTimeout(tick, 1000);
    }else{
      cdTimer = null;
      send.disabled = false;
      send.textContent = '获取验证码';
    }
  }
  function sendCode(){
    if(busy || !send || send.disabled) return;
    const email = String((DATA.settings && DATA.settings.syncCode) || '').trim().toLowerCase();
    if(!email){ setErr('当前账号缺少邮箱，请重新登录后再试'); return; }
    send.disabled = true;
    send.textContent = '发送中…';
    setErr('');
    authApiPost({ action: 'email_code', email: email }).then(function(){
      setErr('验证码已发送，请到邮箱查收（10 分钟内有效）');
      cd = 60;
      tick();
    }).catch(function(e){
      setErr((e && e.message) || '验证码发送失败，请稍后再试');
      send.disabled = false;
      send.textContent = '获取验证码';
    });
  }
  function finishDeleted(j){
    /* 1) First invalidate the local login state: any cloud sync poll/upload immediately has no token to use */
    try{ if(typeof setAuthToken === 'function') setAuthToken(''); }catch(e){}
    try{ if(typeof vipFlagClear === 'function') vipFlagClear(); }catch(e){}
    /* 2) Only clear display fields such as "account identity / login state"; **never force-clear local study data**.
          The backend has already deleted the cloud copy; local sessions/words/scores etc. are the user's own records and accidental deletion is unrecoverable.
          If the user wants local data cleared too, they should clear this site's data in the browser themselves (the page no longer deletes on their behalf). */
    try{
      DATA.settings = DATA.settings || {};
      /* ACCT-02: must clear relayToken (AI Key) as well — hubSave calls saveCredsMirror,
         which writes syncCode / relayToken verbatim back into the localStorage main blob and the isolated credential key;
         clearing only syncCode leaves the Key on the machine inside the main blob, where callRelay can still read it after deletion. */
      DATA.settings.syncCode = '';
      DATA.settings.relayToken = '';
      DATA.settings.autoSync = false;
      /* Invalidate the cloud merge timestamps for identity fields too, so the next merge doesn't judge them "locally newer" and bring them back */
      try{
        if(DATA.settings._fieldTs){
          delete DATA.settings._fieldTs.syncCode;
          delete DATA.settings._fieldTs.relayToken;
        }
      }catch(e){}
    }catch(e){}
    /* 3) Persist: write back only the account fields; not a single study record is lost */
    try{ if(typeof hubSave === 'function') hubSave(); }catch(e){}
    /* 4) Delete the token / credential mirror once more as a fallback (so no account state remains even if setAuthToken is missing or hubSave throws) */
    try{
      if(typeof AUTH_TOKEN_KEY === 'string') localStorage.removeItem(AUTH_TOKEN_KEY);
      else localStorage.removeItem('hub_auth_token');
      if(typeof CREDS_KEY === 'string') localStorage.removeItem(CREDS_KEY);
      else localStorage.removeItem('ielts_hub_credentials_v1');
    }catch(e){}
    try{ if(typeof renderAuthUI === 'function') renderAuthUI(); }catch(e){}
    try{ if(typeof renderSyncState === 'function') renderSyncState(); }catch(e){}
    try{
      if(typeof toast === 'function'){
        /* The backend's success message says "please clear local data too", but this page deliberately keeps local study records → use our own wording to avoid self-contradiction */
        toast((j && Number(j.failed) > 0)
          ? ((j && j.msg) || '账号已注销，但部分历史记录清理失败，可稍后重试')
          : '账号已注销，已退出登录；本机学习记录仍保留');
      }
    }catch(e){}
    setTimeout(function(){ location.replace('home.html'); }, 900);
  }
  function doDelete(){
    if(busy) return;
    /* 🔴 The token uses localStorage.hub_auth_token and goes in the X-Session header per the API contract (don't put the token in the body).
       authApiPost doesn't send X-Session, so this uses a separate POST; keep the error object shape consistent with authApiPost (message/code/status). */
    const token = (function(){ try{ return localStorage.getItem('hub_auth_token') || ''; }catch(e){ return ''; } })();
    const payload = { action: 'delete_account' };
    if(mode === 'password'){
      const p = pass ? String(pass.value || '') : '';
      if(!p){ setErr('请输入当前登录密码'); refreshGo(); return; }
      payload.password = p;
    }else{
      const c = code ? String(code.value || '').trim() : '';
      if(!/^\d{6}$/.test(c)){ setErr('请输入 6 位邮箱验证码'); refreshGo(); return; }
      payload.code = c;
    }
    busy = true;
    refreshGo();
    setErr('正在注销，请稍候…');
    fetch('api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session': token },
      body: JSON.stringify(payload)
    }).then(function(res){
      return res.json().catch(function(){ return null; }).then(function(j){
        if(!res.ok || !j || !j.ok){
          const e = new Error((j && j.msg) || ('注销失败（HTTP ' + res.status + '）'));
          e.code = (j && j.error) || 'DELETE_FAIL';
          e.status = res.status;
          throw e;
        }
        return j;
      });
    }).then(function(j){
      busy = false;
      /* On success: immediately close the popover, then clear the local account state and return to the home page (not called automatically; this function is only triggered by the Confirm button) */
      back.hidden = true;
      pop.hidden = true;
      finishDeleted(j);
    }).catch(function(e){
      busy = false;
      if(e && e.code === 'unauthorized'){
        setErr('登录已过期，请重新登录后再试');
        try{ if(typeof setAuthToken === 'function') setAuthToken(''); }catch(_){}
        try{ if(typeof renderAuthUI === 'function') renderAuthUI(); }catch(_){}
        setTimeout(function(){ try{ close(); }catch(_){} }, 1200);
      }else{
        setErr(((e && e.message) || '注销失败，请稍后再试') +
          (e && e.code ? '（' + e.code + '）' : ''));
      }
      refreshGo();
    });
  }

  trigger.addEventListener('click', open);
  if(cancel) cancel.addEventListener('click', close);
  back.addEventListener('click', close);
  if(go) go.addEventListener('click', doDelete);
  if(send) send.addEventListener('click', sendCode);
  pop.querySelectorAll('[data-del-mode]').forEach(function(b){
    b.addEventListener('click', function(){ setMode(b.getAttribute('data-del-mode')); });
  });
  if(pass){
    pass.addEventListener('input', refreshGo);
    pass.addEventListener('keydown', function(e){ if(e.key === 'Enter'){ e.preventDefault(); doDelete(); } });
  }
  if(code){
    code.addEventListener('input', refreshGo);
    code.addEventListener('keydown', function(e){ if(e.key === 'Enter'){ e.preventDefault(); doDelete(); } });
  }

  /* Esc = cancel. Bound globally only once; the concrete close action points to the current page's close (updated on soft navigation rebind). */
  window.__acctDeleteClose = close;
  if(!window.__acctDeleteEscBound){
    window.__acctDeleteEscBound = true;
    document.addEventListener('keydown', function(e){
      if(e.key !== 'Escape') return;
      const p = document.getElementById('deleteAcctPop');
      if(!p || p.hidden) return;
      if(typeof window.__acctDeleteClose === 'function') window.__acctDeleteClose();
    });
  }
}

function exportData(){
  const blob = new Blob([JSON.stringify(DATA, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ielts_hub_backup_' + todayKey() + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);   // Revoke the blob URL once the download has started
  toast('已导出备份');
}

function importData(file){
  const r = new FileReader();
  r.onload = () => { try{
    const obj = JSON.parse(r.result);
    // Bug14: validate the root object and fill missing array fields with defaults, to avoid lost fields/crashes after import
    if(!obj || typeof obj !== 'object' || Array.isArray(obj)){ toast('文件格式错误（根必须是对象）'); return; }
    // Smart merge import (v20260823w): only add "content the local copy doesn't have"; never overwrite what's already local (newer/more).
    //   - Array fields: append only elements from the backup that don't exist locally (dedupe by id when present, by serialization when no id)
    //   - settings: locally non-empty values win; the backup only fills fields that are empty locally
    //   - Other top-level fields: use the local value if present; take the backup only when absent locally
    //   - Speaking: goes through mergeSpeakingKeepAnswers (official questions as the base + backfilled answers; no non-official questions added)
    const ARRAY_FIELDS = ['sessions','notes','meds','words','plans','corpus','scores','errorbook',
      'energy','checkins','writing','writingScores','speakingStories','mockRecords','longSent','dictationSources','dictationLogs'];
    const result = {};
    // 1) Top-level scalar/object fields: local first; take the backup only when absent locally
    for(const k of Object.keys(DATA)){
      if(ARRAY_FIELDS.includes(k)) continue;          // Handle arrays separately
      if(k === 'settings') continue;                  // Handle settings separately
      result[k] = (DATA[k] !== undefined && DATA[k] !== null && !(Array.isArray(DATA[k]) && DATA[k].length === 0))
        ? DATA[k] : (obj[k] !== undefined ? obj[k] : DATA[k]);
    }
    // 2) Array fields: use the local copy as the base, adding elements from the backup that aren't local
    for(const f of ARRAY_FIELDS){
      const localArr = Array.isArray(DATA[f]) ? DATA[f] : [];
      const bakArr = Array.isArray(obj[f]) ? obj[f] : [];
      const merged = localArr.slice();
      if(bakArr.length){
        // Dedupe key: use id if there's an id field, otherwise use serialization
        const seen = new Set(localArr.map(it => (it && it.id != null) ? String(it.id) : JSON.stringify(it)));
        for(const it of bakArr){
          const key = (it && it.id != null) ? String(it.id) : JSON.stringify(it);
          if(!seen.has(key)){ merged.push(it); seen.add(key); }
        }
      }
      result[f] = merged;
    }
    // 3) settings: locally non-empty wins; the backup only fills gaps
    result.settings = Object.assign({}, obj.settings || {}, DATA.settings || {});
    DATA = result;
    // 4) Speaking: official questions as the base + backfilled answers (both directions, local and backup); no non-official questions added
    if(typeof mergeSpeakingKeepAnswers === 'function'){
      DATA.speaking = mergeSpeakingKeepAnswers(DATA.speaking);
      DATA.speakingVersion = SPEAKING_BANK_VERSION;
    }
    hubSave(); location.reload();
  }catch(e){
    const box = document.getElementById('importErr');
    if(box) box.innerHTML = '<div class="ui-err-card">'
      + '<span class="ui-err-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.3v.2"/></svg></span>'
      + '<div class="ui-err-body"><h4 class="ui-err-title">导入失败</h4><ul class="ui-err-list"><li>文件不是有效的 JSON 备份</li><li>请确认是从本站点「导出 JSON」得到的文件</li></ul></div>'
      + '<button class="ui-err-close" type="button" aria-label="关闭" onclick="this.closest(\'.ui-err-box\').innerHTML=\'\'">×</button>'
      + '</div>';
    toast('文件格式错误');
  } };
  r.readAsText(file);
}

function resetData(){
  if(confirm('⚠️ 确定清空所有数据？此操作不可恢复，请先导出备份。')){
    // Bug13: initialize all top-level arrays, to avoid missing fields after clearing that cause page errors
    const settings = DATA.settings;
    DATA = {
      sessions:[], notes:[], meds:[], words:[], plans:[], corpus:[], scores:[],
      errorbook:[], energy:[], checkins:[], speaking:[], speakingStories:[],
      writing:[], writingScores:[], mockRecords:[],
      settings,
      // Tombstones must be kept: ① data.js's writing-template migration relies on deletedIds to identify "templates manually deleted by the user"; losing them would resurrect every deleted template;
      // ② multi-device merge relies on tombstones to filter out deleted content
      deletedIds: DATA.deletedIds || [],
      deletedWrongKeys: DATA.deletedWrongKeys || []
    };
    clearActive();   // Clear the timer resume anchor: with sessions empty, timer.js's "already settled" guard can't stop it, and it would resurrect the old timer from the local anchor
    hubSave();
    toast('已清空数据');
    // When logged in: must beat the 30s automatic cloudDownload poll and force-push the "empty data + tombstones" to the cloud (without waiting for the 60s debounce),
    // otherwise the cloud still has old data after the local clear, and the next pull merges it all back — the clear would be pointless.
    const reload = () => setTimeout(() => location.reload(), 500);
    if(settings.syncCode && typeof cloudUpload === 'function'){
      // ⭐ 9/30 noLock: clearing data "deliberately overwrites the cloud with empty data", so the optimistic lock must be skipped.
      //     Without skipping, a stale baseTs yields a 409 → automatic cloudDownload merge → the just-cleared data is resurrected wholesale from the cloud.
      /* 🔴 SYNC-FIX-1: this is an "explicit clear" and must bypass the official-content-ready gate (allowMissingOfficial).
         Reason: clearing means making the cloud empty too; if the gate blocks it, old cloud data will be merged back in full on the next 30s poll,
         and the records she just cleared would resurrect in place (a reverse incident on the scale of data loss). */
      Promise.resolve(cloudUpload(false, true, { noLock: true, allowMissingOfficial: true })).then(ok => {
        if(ok === false){
          // Upload failed (network down, etc.): local is cleared but cloud still has old data. Record a retry-upload flag so the next initCloudSync at startup force-uploads,
          // to avoid old cloud data merging back first and resurrecting.
          try{ localStorage.setItem('hub_reset_pending', '1'); }catch(e){}
          toast('本地已清空，但云端同步失败，已记待补传');
        }
        reload();
      });
    } else {
      reload();
    }
  }
}
