/* ════════════════════════════════════════════════════════════════════
   W-UI-1 (10-25) announcement page logic (exclusive to announce.html, page main script)
   Data = data/announce.json (she will only modify the json going forward); the read key hub_anc_read is
   managed uniformly by js/common.js (shared by the announcement bar / message center / this page).
   Two views: list (default) and #<id> detail (entering detail marks it as read).
   Idempotence: the document-level listener is attached only once (re-running this script on soft navigation does not stack). */
ready(function(){
  /* Read state always goes through common.js's ancReadSet (single source of truth); this file does not read localStorage directly —
     the announcement bar / message center / this page must always share the same copy; reading separately would eventually cause inconsistency. */
  var readSet = function(){ return (typeof ancReadSet === 'function') ? ancReadSet() : new Set(); };
  var kindLabel = function(k){ return k === 'notice' ? '维护' : '新功能'; };

  function itemHtml(a, isUnread){
    var d = String(a.date || '');
    var dd = d.slice(8, 10) || '';
    var mm = d.slice(5, 7) || '';
    var tags = (a.tags || []).map(function(t){
      return '<span>' + escapeHtml(String(t)) + '</span>';
    }).join('');
    return '<button class="al" type="button" data-anc="' + encodeURIComponent(a.id) + '">'
      + '<span class="dt"><span class="d">' + escapeHtml(dd) + '</span><span class="m">' + escapeHtml(mm) + '月</span></span>'
      + '<span class="bd">'
      + '<span class="t">' + escapeHtml(a.title || '') + (isUnread ? '<span class="nb">NEW</span>' : '') + '</span>'
      + '<span class="m">' + escapeHtml(a.summary || '') + '</span>'
      + (tags ? '<span class="tags">' + tags + '</span>' : '')
      + '</span></button>';
  }

  function renderDetail(a){
    var list = document.getElementById('ancList');
    var det = document.getElementById('ancDetail');
    if(!list || !det) return;
    var tags = (a.tags || []).map(function(t){ return escapeHtml(String(t)); }).join(' · ');
    /* BACK-BTN-PAGES-1 (10-31): wired to unified base class .site-back.
      🔴 Appearance only: id="ancBack" retained, click listener unchanged (not a single character changed in the addEventListener below),
          label still spells out the full destination "返回公告列表" (meaning "back to announcement list"). Arrow ‹ (character) → 16px svg.
      ⚠️ Why use the .site-back--icon notation but not add --icon: this is the main back button at the top-left of the detail body area,
          there is enough width, and the destination must be spelled out (spec: "cannot just write a vague back"). */
    det.innerHTML = '<button class="site-back" type="button" id="ancBack">'
      + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="M11 18l-6-6 6-6"/></svg>'
      + '<span class="site-back-txt">返回公告列表</span></button>'
      + '<h2>' + escapeHtml(a.title || '') + '</h2>'
      + '<div class="meta">' + escapeHtml(a.date || '') + ' · ' + kindLabel(a.kind) + (tags ? ' · ' + tags : '') + '</div>'
      + '<div class="body">' + (a.body || '') + '</div>';
    list.hidden = true;
    det.hidden = false;
    var back = document.getElementById('ancBack');
    if(back) back.addEventListener('click', function(){
      try{ history.replaceState(null, '', location.pathname); }catch(e){}
      render();
    });
    /* Entering detail = read (same key as the announcement bar's "去看看" (meaning "take a look"); after reading, both places clear their red dot in sync) */
    if(typeof ancMarkRead === 'function') ancMarkRead([a.id]);
    if(typeof ancEnsure === 'function') ancEnsure();
  }

  function renderList(items){
    var list = document.getElementById('ancList');
    var det = document.getElementById('ancDetail');
    if(!list || !det) return;
    det.hidden = true;
    list.hidden = false;
    var read = readSet();
    if(!items.length){
      list.innerHTML = '<div class="anc-empty">还没有公告。</div>';
      return;
    }
    list.innerHTML = items.map(function(a){
      var isUnread = !read.has(a.id) && (typeof ancFresh === 'function' ? ancFresh(a) : true);
      return itemHtml(a, isUnread);
    }).join('');
    Array.prototype.forEach.call(list.querySelectorAll('.al'), function(btn){
      btn.addEventListener('click', function(){
        var id = decodeURIComponent(btn.getAttribute('data-anc') || '');
        var hit = items.filter(function(a){ return a.id === id; })[0];
        if(hit) renderDetail(hit);
      });
    });
  }

  function render(){
    var list = document.getElementById('ancList');
    if(!list) return;   // Soft navigation has already swapped out this page's DOM (prevent a stale closure from writing to the new page)
    /* W-UI-1 §3.3: message center "全部消息" (meaning "all messages") → announce.html?tab=msg (reuses this page, adds one view).
       Three message types flattened: membership/study reminders (based on current status, naturally pinned) + announcements (reverse chronological). */
    if(/[?&]tab=msg/.test(location.search)){
      /* 🔴 The message view must replace the announcement page's "公告 / 更新日志" (meaning "announcements / changelog") header — otherwise when she clicks "全部消息" (meaning "all messages") and lands here,
         the heading still says "公告" (meaning "announcements"), making her think she is on the wrong page (confirmed by first-version screenshot). This view writes its own title. */
      var kicker = document.querySelector('.anc-kicker');
      var h1 = document.querySelector('.anc-hero h1');
      var sub = document.querySelector('.anc-hero p');
      if(kicker) kicker.textContent = '消息中心';
      if(h1) h1.textContent = '全部消息';
      if(sub) sub.textContent = '公告、会员到期、学习提醒，都在这。';
      /* BACK-BTN-PAGES-1 (10-31): the message center's button is wired the same way, href remains announce.html (destination unchanged). */
      list.innerHTML = '<div class="adetail"><a class="site-back" href="announce.html">'
        + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="M11 18l-6-6 6-6"/></svg>'
        + '<span class="site-back-txt">返回公告列表</span></a><div id="msgAll"></div></div>';
      var box = document.getElementById('msgAll');
      /* The announcement section is added uniformly in the ancAll loop below (including read items); here only membership/study reminders are collected,
         otherwise unread announcements would appear twice. */
      var msgs = (typeof hubMsgs === 'function') ? hubMsgs().filter(function(m){ return m.kind !== 'a'; }) : [];
      var read = readSet();
      var rows = msgs.slice();
      var ancAll = (typeof ancLoad === 'function') ? ancLoad() : Promise.resolve({ items: [] });
      ancAll.then(function(j){
        ((j && j.items) || []).forEach(function(a){
          if(!a || !a.id) return;
          rows.push({ kind:'a', icon:'star', title:a.title || '', sub:'公告 · 更新日志',
            time:String(a.date || ''), href:'#' + encodeURIComponent(a.id),
            ancId:a.id, unread:!read.has(a.id) });
        });
        box.innerHTML = rows.map(function(m){
          return '<button class="mi ' + m.kind + (m.unread ? '' : ' read') + '" type="button" data-msg-href="' + encodeURIComponent(m.href) + '">'
            + '<span class="ic">' + (typeof hubMsgIcon === 'function' ? hubMsgIcon(m.icon) : '') + '</span>'
            + '<span class="bd"><span class="t">' + escapeHtml(m.title || '') + '</span>'
            + '<span class="m">' + escapeHtml(m.sub || '') + '</span>'
            + (m.time ? '<span class="d">' + escapeHtml(m.time) + '</span>' : '')
            + '</span>' + (m.unread ? '<span class="nv" aria-hidden="true"></span>' : '') + '</button>';
        }).join('') || '<div class="anc-empty">没有消息。</div>';
        Array.prototype.forEach.call(box.querySelectorAll('[data-msg-href]'), function(btn){
          btn.addEventListener('click', function(){
            var href = decodeURIComponent(btn.getAttribute('data-msg-href') || '');
            /* 🔴 Clicking an announcement item from the message view: must also remove ?tab=msg from the address — changing only the hash would make
               render() hit the tab branch again and return to the message view, so detail could never open (confirmed in first E5 run). */
            var toDetail = function(id){
              try{ history.replaceState(null, '', location.pathname + '#' + id); }catch(e){}
              render();
            };
            if(href.charAt(0) === '#'){ toDetail(href.slice(1)); return; }
            if(href.indexOf('announce.html#') === 0){ toDetail(href.split('#')[1]); return; }
            location.href = href;
          });
        });
      }).catch(function(){ box.innerHTML = '<div class="anc-empty">消息暂时读不出来。</div>'; });
      return;
    }
    ancLoad().then(function(j){
      var items = (j && j.items) || [];
      var hash = decodeURIComponent((location.hash || '').replace(/^#/, ''));
      var cur = hash ? items.filter(function(a){ return a.id === hash; })[0] : null;
      if(cur) renderDetail(cur);
      else renderList(items);
    }).catch(function(){ renderList([]); });
    /* 🔴 Soft navigation timing trap (in softNavigate, runPageScript runs before pushState): clicking
       "全部消息" (meaning "all messages") from the message center → when announce.js re-runs, location.search still belongs to the **previous page** (the query has not landed yet)
       → the tab=msg branch does not match and it stays on the list view. Here we add one delayed recheck: re-render after the query lands.
       Idempotence relies on probing #msgAll, so renders do not stack. */
    if(!/[?&]tab=msg/.test(location.search)){
      setTimeout(function(){
        if(!/[?&]tab=msg/.test(location.search)) return;
        var l2 = document.getElementById('ancList');
        if(l2 && !l2.querySelector('#msgAll')) render();
      }, 150);
    }
  }

  /* Used by the announcement bar's "去看看" (meaning "take a look") to jump directly to detail within this page (common.js's ancEnsure detects that we are already
     on announce.html, calls preventDefault and invokes this, avoiding a page swap) */
  window.ancOpen = function(id){
    try{ history.replaceState(null, '', '#'); }catch(e){}
    render();
    ancLoad().then(function(j){
      var items = (j && j.items) || [];
      var hit = items.filter(function(a){ return a.id === id; })[0];
      if(hit) renderDetail(hit);
    });
  };

  if(!window.__ancPageBound){
    window.__ancPageBound = true;
    window.addEventListener('hashchange', render);
  }
  render();

  /* If the announcement json returns 404 / has the wrong structure, show a human-readable message instead of a blank page — CF Pages responds with
     a 200 landing page for missing files (same trap as the img/avatars incident late on 10-20): for that response r.ok is true,
     .json() throws directly, and it falls into the fallback below. */
  ancLoad().then(function(j){
    if(j && Array.isArray(j.items) && j.items.length) return;
    var list = document.getElementById('ancList');
    if(list && !list.querySelector('.al')){
      list.innerHTML = '<div class="anc-empty">公告暂时读不出来，稍后再来看看。</div>';
    }
  });
});
