/* ===== Home "Quick Links" render layer + edit panel (B-7a 5-1 / 5-2) =====
   She chose option 1 on 10-23 11:0x (checkbox-style customization).
   5-1 = change the three hard-coded <a> in home.html to be rendered here, with zero visual change (already shipped).
   5-2 = edit panel + storage + permission filtering (this file).

   🔴 Don't touch js/common.js's DEFAULT_FAV / DATA.settings.fav — the sidebar "Favorites", search, and prefetch all rely on it.
      This site's "Quick Links" are a **separate list**, stored independently in DATA.settings.homeQuick (the only new field).
   🔴 No new storage keys (just one more field in settings; cloud sync / export-import follow along automatically).
   🔴 No new icon library: the three defaults use the original three SVGs from home.html, and added items copy the same set from ICON in js/common.js.
   🔴 Panel colors all go through tokens. Don't use --primary-800/900 — the site's dark theme doesn't define those two steps (been burned by this). */
(function(){
  'use strict';

  var MAX = 6;   /* The side rail has limited height */

  var ARROW = '<svg class="ar" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 6l6 6-6 6"/></svg>';

  /* Icons: the three for Plan / Dictation / Review are copied from the original three in home.html;
     the other five use the same-named navigation icons in js/common.js (same structure and shape, only a few path spellings differ, visually the same family). */
  var ICO = {
    plans: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="16" rx="2"/><path d="M3 9h18M8 2.5v4M16 2.5v4"/></svg>',
    corpus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 13a7.5 7.5 0 0 1 15 0v4a2.5 2.5 0 0 1-2.5 2.5h-1.5a2 2 0 0 1-2-2v-2.5a2 2 0 0 1 2-2h4.9"/><path d="M4.5 13v4a2.5 2.5 0 0 0 2.5 2.5h1.5a2 2 0 0 0 2-2v-2.5a2 2 0 0 0-2-2H5.6"/></svg>',
    review: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 1 2.2 5.3"/><path d="M4.5 12V7"/><path d="M4.5 12H9.5"/></svg>',
    practice: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6c-2-1.5-5-1.5-7 0v12c2-1.5 5-1.5 7 0 2-1.5 5-1.5 7 0V6c-2-1.5-5-1.5-7 0z"/><path d="M12 6v12"/></svg>',
    speaking: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/></svg>',
    writing: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L18.5 9.5l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>',
    bank: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h7l5 5v13H7V3z"/><path d="M14 3v5h5"/><path d="M10 12h6M10 16h6"/></svg>',
    vip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M9.5 9L12 3l2.5 6M12 21L9.5 9M12 21l2.5-12"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/></svg>'
  };

  /* Order = the order of the "not selected" section in the panel; the default three come first */
  var QUICK_POOL = [
    { k:'plans',    t:'计划', d:'今日清单 · AI 排周',   href:'plans.html',    ico:'plans',    needLogin:false },
    { k:'corpus',   t:'听写', d:'长难句 · 错题 · 听写',   href:'corpus.html',   ico:'corpus',   needLogin:false },
    { k:'review',   t:'回顾', d:'成绩与学习轨迹',         href:'review.html',   ico:'review',   needLogin:false },
    { k:'practice', t:'背词', d:'单词页 · 记忆曲线',     href:'practice.html', ico:'practice', needLogin:false },
    { k:'speaking', t:'口语', d:'题库 + 陪练',           href:'speaking.html', ico:'speaking', needLogin:false },
    { k:'writing',  t:'写作', d:'模板 + 评分',           href:'writing.html',  ico:'writing',  needLogin:false },
    { k:'bank',     t:'模考', d:'真题题库 · 四科',        href:'bank.html',     ico:'bank',     needLogin:false },
    { k:'vip',      t:'会员', d:'权益与开通',            href:'vip.html',      ico:'vip',      needLogin:true  },
    { k:'settings', t:'设置', d:'账号与同步',            href:'settings.html', ico:'settings', needLogin:false }
  ];

  /* The default three = carried over for existing users, no page changes (order matches home.html's original) */
  var QUICK_DEFAULT = ['plans','corpus','review'];

  var poolByK = {};
  QUICK_POOL.forEach(function(p){ poolByK[p.k] = p; });

  /* ⚠️ DATA is the top-level `let DATA` in js/data.js — a top-level let **is not attached to window**,
     so this must use a typeof check rather than window.DATA (using window.DATA is always undefined,
     which shows up as "config saved but unreadable, back to three after refresh"). */
  function dataRef(){
    try{ return (typeof DATA !== 'undefined' && DATA) ? DATA : null; }catch(e){ return null; }
  }

  /* Login-state check is the same as js/common.js:178; don't invent another one */
  function logged(){
    try{
      var d = dataRef();
      return !!(d && d.settings && d.settings.syncCode &&
                typeof authToken === 'function' && authToken());
    }catch(e){ return false; }
  }

  /* Permission filtering: don't show pages members can't enter (not logged in = can't enter vip.html's paid area) */
  function visiblePool(){
    var lg = logged();
    return QUICK_POOL.filter(function(p){ return !p.needLogin || lg; });
  }

  function readList(){
    var raw = null;
    var d = dataRef();
    try{ raw = d && d.settings && d.settings.homeQuick; }catch(e){}
    if(!Array.isArray(raw) || !raw.length) return QUICK_DEFAULT.slice();
    /* Sanitize: keep only keys still in the pool, dedupe, truncate to the cap (so hand-edited data can't crash the page) */
    var pool = visiblePool().map(function(p){ return p.k; });
    var out = [];
    raw.forEach(function(k){
      if(out.indexOf(k) < 0 && pool.indexOf(k) >= 0) out.push(k);
    });
    if(!out.length) return QUICK_DEFAULT.slice();
    return out.slice(0, MAX);
  }

  function writeList(list){
    var d = dataRef();
    if(!d) return false;
    d.settings = d.settings || {};
    d.settings.homeQuick = list.slice(0, MAX);
    /* Stamp a timestamp: only then does cloud merge recognize this as the newest value when logging in on another device (same rule as saveSettings) */
    d.settings._fieldTs = d.settings._fieldTs || {};
    d.settings._fieldTs.homeQuick = Date.now();
    if(typeof hubSave === 'function') hubSave();
    return true;
  }

  function esc(s){
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
      return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
    });
  }

  function itemHtml(k){
    var it = poolByK[k];
    if(!it) return '';
    return '<a class="qk" href="' + esc(it.href) + '" data-quick="' + esc(it.k) + '">'
         +   '<span class="ic">' + (ICO[it.ico] || ICO.plans) + '</span>'
         +   '<span class="tx"><b>' + esc(it.t) + '</b><span>' + esc(it.d) + '</span></span>'
         +   ARROW
         + '</a>';
  }

  /* Public API: renderQuick(list) — pass an array of keys; omit it to use the saved config */
  function renderQuick(list){
    var host = document.getElementById('rqList');
    if(!host) return;
    var arr = (list && list.length) ? list : readList();
    host.innerHTML = arr.map(itemHtml).join('');
  }

  /* ===================== Edit panel (5-2) ===================== */

  var draft = null;      /* Draft while the panel is open; discarded on close without saving */

  function popEl(){ return document.getElementById('rqPop'); }

  function popRow(k, on){
    var it = poolByK[k];
    if(!it) return '';
    return '<button type="button" class="rq-row' + (on ? ' on' : '') + '" data-k="' + esc(k) + '">'
         +   '<span class="rq-ck" aria-hidden="true">' + (on ? '✓' : '') + '</span>'
         +   '<span class="rq-row-tx"><b>' + esc(it.t) + '</b><span>' + esc(it.d) + '</span></span>'
         + '</button>';
  }

  function paintPop(){
    var pop = popEl();
    if(!pop || !draft) return;
    var pool = visiblePool();
    var onKeys = draft.filter(function(k){ return poolByK[k]; });
    var offKeys = pool.map(function(p){ return p.k; }).filter(function(k){ return onKeys.indexOf(k) < 0; });
    var full = onKeys.length >= MAX;

    var html = ''
      + '<div class="rq-pop-h"><b>编辑快速入口</b>'
      +   '<span class="rq-cnt">' + onKeys.length + '/' + MAX + '</span>'
      +   '<button type="button" class="rq-x" id="rqClose" aria-label="关闭">×</button>'
      + '</div>'
      + '<div class="rq-pop-body">'
      +   '<div class="rq-pop-h2">已选 <span>点一下取消</span></div>'
      +   '<div class="rq-pop-list">' + onKeys.map(function(k){ return popRow(k, true); }).join('') + '</div>'
      +   (offKeys.length
          ? '<div class="rq-pop-h2">没选的 <span>' + (full ? '最多 ' + MAX + ' 个，取消一个再加' : '点一下加上') + '</span></div>'
            + '<div class="rq-pop-list">' + offKeys.map(function(k){
                return popRow(k, false).replace('<button type="button" class="rq-row"',
                  '<button type="button" class="rq-row' + (full ? ' dis' : '') + '"' + (full ? ' disabled' : ''));
              }).join('') + '</div>'
          : '')
      + '</div>'
      + '<div class="rq-pop-f">'
      +   '<button type="button" class="rq-btn" id="rqReset">恢复默认</button>'
      +   '<button type="button" class="rq-btn rq-btn-p" id="rqDone">完成</button>'
      + '</div>';

    pop.innerHTML = html;
    pop.hidden = false;

    /* ⚠️ Use **indexes** to tell the two sections apart: `.rq-pop-list:first-of-type` is unreliable —
       the first div in .rq-pop-body is .rq-pop-h2, so that selector is always empty and the selected section can never be clicked (caught in self-test). */
    var lists = pop.querySelectorAll('.rq-pop-list');
    if(lists[0]){
      lists[0].querySelectorAll('.rq-row').forEach(function(btn){
        btn.addEventListener('click', function(){
          var k = btn.getAttribute('data-k');
          if(draft.length <= 1){ toast('至少留一个'); return; }
          draft = draft.filter(function(x){ return x !== k; });
          paintPop();
        });
      });
    }
    if(lists[1]){
      lists[1].querySelectorAll('.rq-row').forEach(function(btn){
        btn.addEventListener('click', function(){
          var k = btn.getAttribute('data-k');
          if(draft.length >= MAX){ toast('最多 ' + MAX + ' 个，取消一个再加'); return; }
          if(draft.indexOf(k) < 0) draft.push(k);
          paintPop();
        });
      });
    }

    var closeBtn = pop.querySelector('#rqClose');
    if(closeBtn) closeBtn.addEventListener('click', closePop);
    var resetBtn = pop.querySelector('#rqReset');
    if(resetBtn) resetBtn.addEventListener('click', function(){
      draft = QUICK_DEFAULT.slice();
      paintPop();
    });
    var doneBtn = pop.querySelector('#rqDone');
    if(doneBtn) doneBtn.addEventListener('click', function(){
      var keep = draft.slice();
      writeList(keep);
      renderQuick(keep);
      closePop();
      toast('已保存');
    });
  }

  function toast(msg){
    var el = document.getElementById('rqToast');
    if(!el){
      el = document.createElement('div');
      el.id = 'rqToast';
      el.className = 'rq-toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.hidden = false;
    el.classList.add('on');
    clearTimeout(el._t);
    el._t = setTimeout(function(){ el.classList.remove('on'); el.hidden = true; }, 1800);
  }

  /* Panel hangs directly under body + position:fixed: a parent's overflow can't clip it (the site's top-bar "More" panel already hit this pitfall) */
  function placePop(){
    var pop = popEl(), btn = document.getElementById('rqEdit');
    if(!pop || !btn || pop.hidden) return;
    var r = btn.getBoundingClientRect();
    var vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    var narrow = vw <= 640;
    /* On mobile, give the width per the spec's "slide in from the right, 88% wide" (the 300px in CSS is the desktop rule) */
    pop.style.width = narrow ? Math.round(vw * 0.88) + 'px' : '';
    var w = pop.offsetWidth || 300, h = pop.offsetHeight || 400;
    if(narrow){
      /* Mobile: slide in from the right, 88% wide (the spec requires reusing the small-float pattern, not inventing a third positioning scheme) */
      pop.style.left = Math.round((vw - w) / 2) + 'px';
      pop.style.top = Math.round(Math.max(12, (vh - h) / 2)) + 'px';
    }else{
      var left = Math.min(r.right - w, vw - w - 12);
      left = Math.max(12, left);
      var top = Math.min(r.bottom + 6, vh - h - 12);
      top = Math.max(12, top);
      pop.style.left = Math.round(left) + 'px';
      pop.style.top = Math.round(top) + 'px';
    }
  }

  function openPop(){
    var pop = popEl();
    if(!pop) return;
    draft = readList();
    paintPop();
    document.body.dataset.rqEdit = '1';
    var btn = document.getElementById('rqEdit');
    if(btn) btn.setAttribute('aria-expanded', 'true');
    placePop();
    var first = pop.querySelector('.rq-row');
    if(first && first.focus) first.focus();
  }

  function closePop(){
    var pop = popEl();
    if(!pop) return;
    pop.hidden = true;
    draft = null;                                  /* Don't save */
    delete document.body.dataset.rqEdit;
    var btn = document.getElementById('rqEdit');
    if(btn) btn.setAttribute('aria-expanded', 'false');
  }

  function popOpen(){ var p = popEl(); return !!(p && !p.hidden); }

  function boot(){
    var host = document.getElementById('rqList');
    if(!host) return;                              /* Do nothing if this isn't the home page */
    renderQuick();

    var edit = document.getElementById('rqEdit');
    if(edit){
      edit.addEventListener('click', function(e){
        e.stopPropagation();
        if(popOpen()) closePop(); else openPop();
      });
    }

    /* 🔴 HOME-QUICK-GUARD-1 (10-29): these four were originally **bound naked** (no guard, no removeEventListener counterpart),
       and `boot()` runs on every home-page entry (soft-navigation re-runs this file, which re-runs boot) → each entry added
       one more copy on document/window, never removed. Measured after a home round-trip: 2 copies each of document:keydown / pointerdown.
       There is no visible defect right now (the handler returns immediately when `popOpen()` is false, so duplicates don't duplicate actions),
       but it is a real leak and in the same family as LISTEN-LEAK-1 — fixed while we were here.
       ⚠️ The guard lives on window rather than on an element: all four are bound to document/window (long-lived),
          so only a window-level flag can stop them; handlers always **fetch** rqEdit/rqPanel fresh instead of caching in the closure
          (after soft navigation swaps <main>, the old nodes are orphaned; cached ones would operate on dead nodes). */
    if(!window.__rqDocBound){
      window.__rqDocBound = true;
      /* Esc closes (without saving) */
      document.addEventListener('keydown', function(e){
        if(!popOpen()) return;
        if(e.key === 'Escape'){ e.preventDefault(); closePop(); }
      });
      /* Click outside the panel closes (without saving); clicking inside doesn't */
      document.addEventListener('pointerdown', function(e){
        if(!popOpen()) return;
        var pop = popEl();
        if(pop && pop.contains(e.target)) return;
        var btn = document.getElementById('rqEdit');
        if(btn && btn.contains(e.target)) return;
        closePop();
      });
      window.addEventListener('resize', placePop);
      window.addEventListener('hub:data-merged', function(){ renderQuick(); });
    }
    renderQuick();   /* Login state may settle after boot → render once more (readList re-filters) */
  }

  window.renderQuick = renderQuick;
  window.QUICK_DEFAULT = QUICK_DEFAULT;
  window.QUICK_POOL = QUICK_POOL;

  if(document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
