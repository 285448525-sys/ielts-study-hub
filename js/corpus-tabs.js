(function(){
  'use strict';
  /* CORPUS-TABS-1 (11-08; she said "wasn't there already a sentence design plan? just ship it"):
     Land the left-column 5 tabs and the "Overview" page from
     design/CORPUS-TABS-1-sentence-page-sidebar-pages-UI-mockup-2026-11-08.html into the real page, following the same approach as the 4 pages Review/Words/Writing/Speaking (approved and accepted).
     · Do not touch js/hub-side-shell.js, shared by 7 pages (changing it would cross-wire all 7);
     · The 3 existing real views #lsView/#ebView/#dictView and #wordTabs are all kept, none of their IDs changed;
       js/corpus.js keeps writing to them as usual; hiding #wordTabs at desktop ≥861 is the layout she signed off on 10-23, do not revert;
     · The left-column 5 tabs use the data-cp-tab attribute (not the shared script's data-hub-sub, avoiding syncActive/onClick collateral damage);
       The 3 old subs in the shared script's corpus branch are collapsed with in-page CSS #hubSubs{display:none!important};
     · New components all use the .cp2- prefix (avoiding corpus.html's existing cp-search, kc, lsr, cc, eb names);
     · Desktop left-column 5 tabs + mobile top horizontal 5 tabs (same as writing v823; mobile does not overturn the site-wide shell).
     5-tab mapping to existing views:
       home   Overview = new pane #cpPaneHome (this change, all real data);
       long   Long sentences → forward to #wordTabs [data-sub=ls] (shows #lsView);
       errors Error book → forward to [data-sub=eb] (shows #ebView);
       bank   Sentence bank → forward to [data-sub=dict] + show #cpBankSection, hide #cpDictExercise;
       dict   Dictation & writing → forward to [data-sub=dict] + show #cpDictExercise, hide #cpBankSection.
     ⚠️ Sentence bank is its own page (per the design: "sentence bank splits out from the old dictation page into its own page / materials belong to sentence bank"):
       In corpus.html, #dictView originally crammed "two practice-method cards + sentence bank section + #dictArea" into one page;
       this change only splits out the "My sentence bank" section (including #corpusCount/#corpusList/#addPanel, etc.) into
       #cpBankSection, wrapping the other two blocks as #cpDictExercise, with visibility controlled by show(); no DOM or ID deleted,
       and js/corpus.js's renderList()/openAddPanel()/startWrite()/startDict() all keep working as usual.
     ⚠️ Forwarding must use .click() so the whole side-effect block of js/corpus.js:752 switchCorpusSub runs
       (toggles hidden + renderHistory/renderList), not just flipping hidden; after forwarding this file only collapses the new pane.
     ⚠️ Timing: corpus.js ready reads #eb / ?sub= / tbSubPending('corpus') deep links and setTimeout(0)
       to switch sub-panes. When boot() sees an existing direct-entry parameter (#eb / ?sub=), it does not force home; the existing flow leads,
       this file only attaches nav/observer and syncs highlighting; MutationObserver watches hidden on the 3 views, and whenever any view is
       shown (#eb deep link / exiting dictation) it collapses the new pane + syncs highlighting, never stacking two layers or showing blank.
     Real fields (verified against the design header comment): DATA.corpus[{id,en,cn}], DATA.longSent[{id,sentence,result,ts}],
       DATA.errorbook[{id,known,date,...}], DATA.dictationLogs[{sourceId,title,date,mistakes}],
       DATA.settings.corpusCfg{rate,repeat,intervalMs,showCn,batchSize}.
     All numbers are computed live from real fields; no placeholder numbers from the mockup are used; when not computable, show an empty state and never invent percentages;
     the last-7-days bars count per day, leaving days with no practice blank rather than zero-filling (Anki convention, verified against the design).
     Soft-navigation contract: this file re-runs on every window.eval round, so listeners must be removed before being added (bind()).
     // TODO: [to be confirmed] Which record types count toward the last-7-days practice count (this change counts all three: breakdown ts + dictation log date +
       error-book date); if she has a different definition, change byDay() in one place.
     // TODO: [to be confirmed] The design's 5 "practice settings" items and "dictation records" reuse the existing entry points on the real page
       (settings and history inside #dictArea popped up by startWrite/startDict); this change does not build a second settings UI;
       further refinement of the four pages Long sentences/Error book/Sentence bank/Dictation & writing is left to later changes (same batch-splitting approach). */
  var TABS=[
    {id:'home',nm:'总览',ic:'grid'},
    {id:'long',nm:'长难句',ic:'lines'},
    {id:'errors',nm:'错题本',ic:'warn'},
    {id:'bank',nm:'句子库',ic:'book'},
    {id:'dict',nm:'听写默写',ic:'mic'}
  ];
  var ICON={
    grid:'<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    lines:'<path d="M4 6.5h16M4 11.5h16M4 16.5h9"/>',
    warn:'<path d="M12 3 2 20h20L12 3z"/><path d="M12 9v5M12 17h.01"/>',
    book:'<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    mic:'<path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/>',
    sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'
  };
  var VIEWS=['lsView','ebView','dictView'];
  var OBS_MAP={lsView:'long',ebView:'errors',dictView:'dict'};
  var SUB_OF={long:'ls',errors:'eb',bank:'dict',dict:'dict'};

  function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')}
  function $(id){return document.getElementById(id)}
  function ic(k){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(ICON[k]||ICON.grid)+'</svg>'}
  function pad2(n){return String(n).length<2?('0'+n):String(n)}
  function today(){if(typeof window.todayKey==='function'){try{return window.todayKey()}catch(e){}}var d=new Date();return d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate())}
  function dayAdd(d,n){if(typeof window.addDays==='function'){try{return window.addDays(d,n)}catch(e){}}var dt=new Date(d+'T00:00:00');dt.setDate(dt.getDate()+n);return dt.getFullYear()+'-'+pad2(dt.getMonth()+1)+'-'+pad2(dt.getDate())}
  function data(){return (typeof DATA!=='undefined'&&DATA)?DATA:{}}
  function arr(k){var a=data()[k];return Array.isArray(a)?a:[]}
  function dateOf(x){var d=String((x&&(x.date||x.ts))||'');if(/^\d{4}-\d{2}-\d{2}/.test(d))return d.slice(0,10);var t=Number(x&&x.ts);if(isFinite(t)&&t>0){var q=new Date(t);return q.getFullYear()+'-'+pad2(q.getMonth()+1)+'-'+pad2(q.getDate())}return ''}
  function inRange(d){var rg=window.__cpRange||'30';if(rg==='all')return true;var n=Number(rg)||30;return d&&d>=dayAdd(today(),-n+1)}
  function cntErr(){var a=arr('errorbook');return {open:a.filter(function(e){return e&&!e.known}).length,known:a.filter(function(e){return e&&e.known}).length}}
  function lastDictDate(){var a=arr('dictationLogs'),d='';a.forEach(function(x){var k=dateOf(x);if(k&&k>d)d=k});return d}
  function byDay(){
    var m={};
    arr('longSent').forEach(function(x){var d=dateOf(x);if(d)m[d]=(m[d]||0)+1});
    arr('errorbook').forEach(function(x){var d=dateOf(x);if(d)m[d]=(m[d]||0)+1});
    arr('dictationLogs').forEach(function(x){var d=dateOf(x);if(d)m[d]=(m[d]||0)+1});
    return m;
  }
  function recent(){
    var out=[];
    arr('longSent').forEach(function(x){var d=dateOf(x);out.push({d:d,kind:'拆解',t:String(x&&x.sentence||'').slice(0,42),sub:'结构拆解'})});
    arr('errorbook').forEach(function(x){var d=dateOf(x);out.push({d:d,kind:'错题',t:String(x&&(x.title||x.qtype||x.raw)||'错题收录').slice(0,42),sub:(x&&x.known)?'已掌握':'未掌握'})});
    arr('dictationLogs').forEach(function(x){var d=dateOf(x);var n=(x&&x.mistakes&&x.mistakes.length)||0;out.push({d:d,kind:'默写',t:String(x&&x.title||'语料库表格默写').slice(0,42),sub:'错 '+n+' 处'})});
    out.sort(function(a,b){return b.d.localeCompare(a.d)});
    return out.filter(function(x){return x.d}).slice(0,4);
  }

  function statHtml(cards){
    return cards.map(function(c){
      return '<div class="cp2-stat'+(c.ok?' ok':'')+'"><div class="k">'+esc(c.k)+'</div>'
        +'<div class="v'+(c.tone?' '+c.tone:'')+'">'+c.v+(c.unit?'<small>'+esc(c.unit)+'</small>':'')+'</div>'
        +'<div class="d">'+esc(c.d||'')+'</div></div>';
    }).join('');
  }
  function panelHead(title,hint){return '<div class="cp2-panel-h"><b>'+esc(title)+'</b>'+(hint?'<span>'+esc(hint)+'</span>':'')+'</div>'}
  function pill(kind){return '<span class="cp2-pill '+({'拆解':'key','错题':'warn','默写':'cur'}[kind]||'')+'">'+esc(kind)+'</span>'}

  function renderHome(){
    var box=$('cpHomeBody');if(!box)return;
    var cor=arr('corpus').length,ls=arr('longSent').length,er=cntErr(),dl=arr('dictationLogs').length,ld=lastDictDate();
    var m=byDay(),tk=today(),vals=[],max=1;
    for(var j=6;j>=0;j--){var d=dayAdd(tk,-j),v=m[d]||0;vals.push([d,v]);if(v>max)max=v}
    var labs=['','','','','','','今天'];
    var bars='',bls='';
    vals.forEach(function(p,i){
      bars+='<div class="cp2-bar'+(p[1]===0?' zero':'')+(i===6?' today':'')+'"><i style="height:'+(p[1]?Math.round(p[1]/max*84):6)+'px"></i></div>';
      bls+='<span>'+(i===6?'今天':(labs[i]||p[0].slice(5)))+'</span>';
    });
    var rec=recent();
    var rows=rec.map(function(x){return '<div class="cp2-mini-row">'+pill(x.kind)
      +'<span class="grow"><span class="t">'+esc(x.t||'—')+'</span><span class="d">'+esc(x.d.slice(5)+' · '+x.sub)+'</span></span></div>'}).join('');
    var callout='';
    if(er.open){callout='<div class="cp2-callout"><span class="ic">'+ic('warn')+'</span>'
      +'<span class="tx"><b>还有 '+er.open+' 条错题没掌握</b><span>错题收录后会留在这里，标一次「已掌握」就收起来</span></span>'
      +'<button type="button" class="cp2-btn" data-cp-go="errors">去整理</button></div>'}
    var empty=rec.length?'':'<div class="cp2-empty"><b>还没有练习记录</b>先贴一句读不懂的长难句，拆完就会记在这里。'
      +'<div style="margin-top:12px"><button type="button" class="cp2-btn primary" data-cp-go="long">去拆一句</button></div></div>';
    box.innerHTML='<div class="cp2-stat-grid">'+statHtml([
      {k:'句子库',v:String(cor),unit:'条',d:'可用来默写/听写',ok:true,tone:'teal'},
      {k:'拆解记录',v:String(ls),unit:'条',d:'AI 拆过的长难句'},
      {k:'未掌握错题',v:String(er.open),unit:'条',d:'已掌握 '+er.known+' 条',tone:er.open?'warn':''},
      {k:'累计默写',v:String(dl),unit:'次',d:ld?('最近 '+ld.slice(5)):'还没有记录'}
    ])+'</div>'+callout
      +'<div class="cp2-two-col"><div class="cp2-panel">'+panelHead('近 7 天练习','按天计数 · 没练的天留空，不连成曲线')
      +'<div class="cp2-bars">'+bars+'</div><div class="cp2-bar-labels">'+bls+'</div></div>'
      +'<div class="cp2-panel">'+panelHead('最近记录','拆解 / 错题 / 默写')+rows+'</div></div>'+empty;
  }

  function renderNav(){
    var box=$('cpNav');if(!box)return;
    var badges={long:arr('longSent').length,errors:cntErr().open,bank:arr('corpus').length,dict:arr('dictationLogs').length};
    box.innerHTML=TABS.map(function(t){var n=badges[t.id];
      return '<button class="hub-sub" type="button" data-cp-tab="'+t.id+'"><span class="hub-sub-ic">'+ic(t.ic)+'</span>'
        +'<span class="hub-sub-nm">'+esc(t.nm)+'</span>'+(n?'<span class="hub-sub-n">'+esc(n)+'</span>':'')+'</button>'}).join('');
    var m=$('cpMobileTabs');if(m)m.innerHTML=TABS.map(function(t){return '<button type="button" data-cp-tab="'+t.id+'">'+esc(t.nm)+'</button>'}).join('');
    syncActive();
  }
  /* CORPUS-VIEWS-2 (v834): the four feature panes share one pane header; titles/hints follow the mockup, stats computed live from real fields */
  var VIEW_HEAD={
    long:{t:'长难句',h:'看不懂的句子贴进来，AI 拆开讲'},
    errors:{t:'错题本',h:'整段贴进来，AI 帮你收好、随时回看'},
    bank:{t:'我的句子库',h:'要默写的句子都存在这里'},
    dict:{t:'听写默写',h:'看中文默写 / 听英文写下来，再逐句核对'}
  };
  function paintHead(){
    var box=$('cpViewHead');if(!box)return;
    var id=window.__cpCur||'home',cfg=VIEW_HEAD[id];
    if(!cfg){box.hidden=true;return}
    box.hidden=false;
    var t=$('cpViewTitle'),h=$('cpViewHint'),s=$('cpViewStat');
    if(t)t.textContent=cfg.t;if(h)h.textContent=cfg.h;
    var er=cntErr(),stat={
      long:arr('longSent').length+' 条拆解记录',
      errors:'未掌握 '+er.open+' · 已掌握 '+er.known,
      bank:'共 '+arr('corpus').length+' 条',
      dict:'累计默写 '+arr('dictationLogs').length+' 次'
    };
    if(s){s.textContent=stat[id]||'';s.className='cp2-pill '+(id==='errors'&&er.open?'warn':'key')}
  }
  function syncActive(){var cur=window.__cpCur||'home';document.querySelectorAll('[data-cp-tab]').forEach(function(b){b.classList.toggle('on',b.getAttribute('data-cp-tab')===cur)});paintHead()}
  function syncBadges(){
    var badges={long:arr('longSent').length,errors:cntErr().open,bank:arr('corpus').length,dict:arr('dictationLogs').length};
    document.querySelectorAll('#cpNav [data-cp-tab]').forEach(function(b){
      var id=b.getAttribute('data-cp-tab'),n=badges[id],nb=b.querySelector('.hub-sub-n');
      if(n){if(!nb){nb=document.createElement('span');nb.className='hub-sub-n';b.appendChild(nb)}nb.textContent=String(n)}
      else if(nb){nb.parentNode.removeChild(nb)}
    });
  }
  function valid(id){return TABS.some(function(t){return t.id===id})}
  function renderPane(id){if(id==='home')renderHome()}
  function hideNew(){var h=$('cpPaneHome');if(h)h.hidden=true}
  /* Sentence bank / Dictation & writing both live in #dictView: the two blocks are shown/hidden by tab; no DOM/ID is deleted */
  function splitDictView(id){
    var b=$('cpBankSection'),e=$('cpDictExercise');
    if(!b||!e)return;
    b.hidden=(id!=='bank');e.hidden=(id!=='dict');
  }
  function show(id,opts){
    if(!valid(id))return;
    window.__cpCur=id;
    if(id==='home'){
      VIEWS.forEach(function(v){var e=$(v);if(e)e.hidden=true});
      var h=$('cpPaneHome');if(h)h.hidden=false;
    }else{
      var sub=SUB_OF[id];
      var btn=document.querySelector('#wordTabs [data-sub="'+sub+'"]');
      if(btn){try{btn.click()}catch(e){}}   /* Run the whole side-effect block at corpus.js:752 */
      hideNew();
      splitDictView(id);
      /* When the user clicks the native #wordTabs to dict, default to "Dictation & writing" */
      if(id==='bank'||id==='dict')window.__cpCur=id;
    }
    syncActive();syncBadges();renderPane(id);
    try{var hm=document.querySelector('.hub-main');if(hm)hm.scrollTop=0;var main=document.querySelector('main.container');if(main)main.scrollTop=0}catch(e){}
    try{if(typeof window.hubResetPageScroll==='function')window.hubResetPageScroll();if(typeof window.hubFitPageScroll==='function')window.hubFitPageScroll()}catch(e){}
    if(!(opts&&opts.silent)){try{history.replaceState(null,'','#cp='+id)}catch(e){}}
    try{document.dispatchEvent(new CustomEvent('cp:tab',{detail:{id:id}}))}catch(e){}
  }
  function hashId(){var h=(location.hash||'').replace('#','');if(h.indexOf('cp=')===0)h=h.slice(3);return valid(h)?h:null}
  function hasDeep(){
    try{var q=new URLSearchParams(location.search);return !!(q.get('sub')||location.hash==='#eb')}catch(e){return false}
  }
  function onClick(e){var t=e.target;if(!t||!t.closest)return;
    var b=t.closest('[data-cp-tab]');if(b){e.preventDefault();show(b.getAttribute('data-cp-tab'));return}
    var g=t.closest('[data-cp-go]');if(g){show(g.getAttribute('data-cp-go'));return}
  }
  function onChange(e){var s=e.target;
    if(s&&s.matches&&s.matches('.cp2-range')){
      window.__cpRange=s.value;
      document.querySelectorAll('.cp2-range').forEach(function(x){x.value=window.__cpRange});
      if(window.__cpCur==='home')renderHome();
    }
  }
  function observe(){
    if(window.__cpObs){try{window.__cpObs.disconnect()}catch(e){}}
    var obs=new MutationObserver(function(muts){
      /* Any existing view becomes visible (#eb deep link / user clicks a native tab / exiting dictation) → collapse the new pane + sync highlighting */
      var shown=null;
      for(var i=0;i<muts.length;i++){
        var el=muts[i].target,id=el&&el.id;
        if(id&&OBS_MAP[id]&&!el.hidden){shown=id;break}
      }
      if(shown){
        hideNew();
        var want=OBS_MAP[shown];
        /* When dictView is switched to natively, map it to "Dictation & writing" unless the current tab is already Sentence bank */
        if(want==='dict'&&window.__cpCur==='bank')want='bank';
        /* Native #wordTabs (visible on mobile) clicked → sync the visibility of the two sub-blocks so both never appear at once */
        if(want==='bank'||want==='dict')splitDictView(want);
        if(window.__cpCur!==want){window.__cpCur=want;syncActive()}
        return;
      }
      /* All 3 views are collapsed (e.g. this file just showed home) → do nothing */
    });
    VIEWS.forEach(function(v){var e=$(v);if(e)obs.observe(e,{attributes:true,attributeFilter:['hidden']})});
    window.__cpObs=obs;
  }
  function bind(){
    if(window.__cpClick){try{document.removeEventListener('click',window.__cpClick)}catch(e){}}
    window.__cpClick=onClick;document.addEventListener('click',onClick);
    if(window.__cpChange){try{document.removeEventListener('change',window.__cpChange)}catch(e){}}
    window.__cpChange=onChange;document.addEventListener('change',onChange);
    if(window.__cpMerge){try{document.removeEventListener('hub:data-merged',window.__cpMerge)}catch(e){}}
    window.__cpMerge=function(){syncBadges();renderNav();renderPane(window.__cpCur||'home')};document.addEventListener('hub:data-merged',window.__cpMerge);
    if(window.__cpHash){try{window.removeEventListener('hashchange',window.__cpHash)}catch(e){}}
    window.__cpHash=function(){var id=hashId();if(id&&id!==window.__cpCur)show(id,{silent:true})};window.addEventListener('hashchange',window.__cpHash);
    observe();
  }
  function boot(){
    renderNav();bind();
    var h=hashId();
    if(h){show(h,{silent:true});return}
    if(hasDeep()){
      /* v834: compute the actual pane from the deep link (#eb / ?sub=eb -> Error book, ?sub=ls -> Long sentences,
         ?sub=dict -> Dictation & writing); with #eb, corpus.js switches to ebView before the observer is attached,
         so it misses that hidden change; hard-coding long would leave the left column and shared pane header stuck on Long sentences. */
      var want='long';
      try{
        var q=new URLSearchParams(location.search),sub=q.get('sub');
        if(location.hash==='#eb'||sub==='eb')want='errors';
        else if(sub==='dict')want='dict';
        else if(sub==='ls')want='long';
      }catch(e){}
      window.__cpCur=want;syncActive();syncBadges();splitDictView('dict');return;
    }
    show('home',{silent:true});
  }
  window.__cpTabs={show:show,renderNav:renderNav,renderPane:renderPane,cur:function(){return window.__cpCur}};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
})();
