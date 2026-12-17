(function(){
  'use strict';
  var TABS = [
    {id:'study', nm:'学习', ic:'study', grp:'学习'},
    {id:'books', nm:'词书', ic:'book', grp:'词库'},
    {id:'wrong', nm:'错词', ic:'wrong', grp:'词库'},
    {id:'data', nm:'统计', ic:'data', grp:'数据'},
    {id:'set', nm:'设置', ic:'set', grp:'数据'}
  ];
  var ICON = {
    study:'<path d="M4 19.5V5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v14M4 19.5A2.5 2.5 0 0 1 6.5 17H19M8 7h7M8 11h5"/>',
    book:'<path d="m12 3 9 5-9 5-9-5 9-5zM3 13l9 5 9-5M3 18l9 5 9-5"/>',
    wrong:'<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1zM9.5 8.5l5 5M14.5 8.5l-5 5"/>',
    data:'<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    set:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>',
    sound:'<path d="M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
    eye:'<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>',
    trash:'<path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/>',
    arrow:'<path d="M5 12h14M13 6l6 6-6 6"/>'
  };
  var MODE = {visual:'看词选义', audio:'听音选义', dictation:'听写', self:'自评'};
  var SHEET = {books:'wbBookGrid', wrong:'wbWrongList', data:'wbStatProg', set:'wbCapRow'};
  function goSheet(id){
    if(!SHEET[id])return;
    var pane=document.querySelector('#bankView [data-wb-pane="'+id+'"]');
    if(pane){
      var top=pane.getBoundingClientRect().top+window.scrollY-72;
      try{window.scrollTo({top:top,behavior:'smooth'});}catch(e){window.scrollTo(0,top);}
    }
    var target=document.getElementById(SHEET[id]);
    if(target)try{target.animate([{opacity:.55,transform:'translateY(6px)'},{opacity:1,transform:'none'}],{duration:260,easing:'ease-out'});}catch(e){}
  }
  var META = {
    custom:{overline:'MY · WORDS', index:'00', source:'我的自定义词库', desc:'从练习与查词中手动收藏的单词', priority:'按需复习'},
    rdtext:{overline:'IELTS · READING', index:'01', source:'剑桥雅思阅读真题', desc:'剑雅阅读文章，按出现频次筛选', priority:'高频必背'},
    qstem:{overline:'IELTS · QUESTION STEM', index:'02', source:'剑雅阅读题干高频表达', desc:'定位词、同义替换与题干常用搭配', priority:'题眼优先'},
    lstext:{overline:'IELTS · LISTENING', index:'03', source:'剑桥雅思听力原文', desc:'高频场景词与同义替换', priority:'听力必背'},
    phr:{overline:'IELTS · COLLOCATION', index:'04', source:'阅读 / 听力高频搭配', desc:'按真题语境整理的词组与固定表达', priority:'写作可复用'},
    awl:{overline:'AWL · ACADEMIC', index:'05', source:'Academic Word List', desc:'学术阅读与写作通用的核心词族', priority:'学术优先'},
    lstans:{overline:'IELTS · LISTENING', index:'06', source:'剑雅听力填空答案', desc:'听力填空题中的真实答案词', priority:'拼写必背'},
    smart:{overline:'IELTS · SMART', index:'07', source:'阅读 / 听力 / 答案三本合并', desc:'按词的最高身份自动调配练法', priority:'智能优先'}
  };
  var selectedBook = '', statRange = 7, activeWord = null, wrongLoadToken = 0;
  function $(id){return document.getElementById(id);}
  function esc(s){return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function num(n){var v = Number(n);return isFinite(v) && v > 0 ? v : 0;}
  function ic(name){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+ICON[name]+'</svg>';}
  function setText(id, value){var el=$(id);if(el)el.textContent=value == null ? '' : value;}
  function books(){return window.__WM_BOOKS || [];}
  function active(){try{return typeof wbActive === 'function' ? wbActive() : 'custom';}catch(e){return 'custom';}}
  function cfg(){try{return typeof pc === 'function' ? pc() : {};}catch(e){return {};}}
  function book(id){return books().filter(function(b){return b.id===id;})[0] || books()[0] || {id:'custom',nm:'我的词库',mt:''};}
  function total(id){try{if(typeof window.wmCount === 'function')return num(window.wmCount(book(id)));}catch(e){}return 0;}
  function wordFromBank(en, bankId){
    var key=String(en||'').trim().toLowerCase(), list=[];
    try{list=bankId==='custom' ? (DATA.words||[]) : ((window.__OB.banks[bankId]||{}).words||[]);}catch(e){}
    return list.filter(function(w){return w && String(w.en||'').trim().toLowerCase()===key;})[0] || findAnyBank(key) || null;
  }
  function findAnyBank(key){
    if(!key) return null;
    try{
      var m=DATA.words||[];
      var hit=m.filter(function(w){return w && String(w.en||'').trim().toLowerCase()===key && (w.cn||w.pos||w.ipa);})[0];
      if(hit) return hit;
      var banks=window.__OB.banks||{}, ids=Object.keys(banks);
      for(var i=0;i<ids.length;i++){
        var ws=banks[ids[i]].words||[];
        hit=ws.filter(function(w){return w && String(w.en||'').trim().toLowerCase()===key && (w.cn||w.pos||w.ipa);})[0];
        if(hit) return hit;
      }
    }catch(e){}
    return null;
  }
  function wrongSnap(bankId, key){
    try{return (DATA.wrongSnaps||{})[bankId+'|'+key] || null;}catch(e){return null;}
  }
  /* Fallback for legacy bare wrong words: ssDictLookup is a private function in common.js, so this file loads _index.json itself,
     doing only word-form normalization in the "strip suffix" direction (same rules as common.js); no storage writes, no broadcasts. */
  var _bankIdx = null, _bankIdxLoading = null;
  function loadBankIndex(){
    if(_bankIdx) return Promise.resolve(_bankIdx);
    if(_bankIdxLoading) return _bankIdxLoading;
    _bankIdxLoading = fetch('data/official-banks/_index.json',{cache:'no-cache'})
      .then(function(r){return r.ok?r.json():null;})
      .then(function(j){
        var map=Object.create(null), rows=(j&&j.w)||[];
        for(var i=0;i<rows.length;i++){var r=rows[i];if(r&&r[0]){var k=String(r[0]).trim().toLowerCase();if(k&&!map[k])map[k]=r;}}
        _bankIdx=map;_bankIdxLoading=null;return map;
      }).catch(function(){_bankIdxLoading=null;return null;});
    return _bankIdxLoading;
  }
  function bankIndexLookup(key){
    if(!_bankIdx||!key) return null;
    function variants(w){
      var out=[w],seen={};function push(x){if(x&&x.length>=2&&!seen[x]){seen[x]=1;out.push(x);}}
      push(w);var base=w;
      for(var round=0;round<3;round++){
        var next=null;
        if(/(ies)$/.test(base)&&base.length>4)next=base.slice(0,-3)+'y';
        else if(/(ves)$/.test(base)&&base.length>4)next=base.slice(0,-3)+'f';
        else if(/(es)$/.test(base)&&base.length>3)next=base.slice(0,-2);
        else if(/(s)$/.test(base)&&base.length>3&&!/(ss|us|is)$/.test(base))next=base.slice(0,-1);
        else if(/(ied)$/.test(base)&&base.length>4)next=base.slice(0,-3)+'y';
        else if(/(ed)$/.test(base)&&base.length>4)next=base.slice(0,-2);
        else if(/(ing)$/.test(base)&&base.length>5)next=base.slice(0,-3);
        else if(/(est)$/.test(base)&&base.length>5)next=base.slice(0,-3);
        if(!next)break;push(next);base=next;
      }
      return out;
    }
    var vs=variants(key);
    for(var i=0;i<vs.length;i++){var row=_bankIdx[vs[i]];if(row&&row[1])return {cn:row[1]||'',pos:row[2]||'',ipa:row[3]||''};}
    return null;
  }
  function prog(bankId, en){
    if(bankId==='custom')return wordFromBank(en,bankId)||{};
    try{return (window.__OB.banks[bankId].prog||{})[String(en).toLowerCase()]||{};}catch(e){return {};}
  }
  function counts(id){
    /* 11-20 smart mode: total across the three books, same source of truth as the wordbook card (wbSmartStats) */
    if(id === 'smart'){
      var ss = (typeof wbSmartStats === 'function') ? wbSmartStats() : { total:0, mastered:0, learning:0 };
      return { m: ss.mastered, l: ss.learning, n: Math.max(0, ss.total - ss.mastered - ss.learning), t: ss.total };
    }
    var mastered=0, learning=0, list=[];
    try{
      if(id==='custom')list=DATA.words||[];
      else if(window.__OB.banks[id])list=Object.keys(window.__OB.banks[id].prog||{}).map(function(en){return {en:en};});
    }catch(e){}
    list.forEach(function(w){
      var p=prog(id,w.en), level=num(p.level);
      if(p.cleared===true && level>=5)mastered++;
      else if(level>0 || p.lastReview)learning++;
    });
    var tot=total(id);
    return {m:mastered,l:learning,n:Math.max(0,tot-mastered-learning),t:tot};
  }
  function hashTab(){var m=/(?:^#|&)wb=([a-z]+)/.exec(location.hash||'');return m&&['study','phrase','books','wrong','data','set','home'].indexOf(m[1])>=0?m[1]:'';}
  function hashId(){return hashTab()||'study';}
  function renderNav(){
    var nav=$('wbNav'), current=window.__wbCur||'study';if(!nav)return;
    var lastGrp='', html='';
    TABS.forEach(function(t){
      if(t.grp && t.grp!==lastGrp){ html += '<div class="wb-nav-grp">'+t.grp+'</div>'; lastGrp=t.grp; }
      var badge='';
      if(t.id==='study'){
        var cap=0;try{cap=Math.max(0,num(cfg().dailyCap));}catch(e){}
        var done=(typeof practicedCount==='function')?practicedCount():0;
        badge='<span class="hub-sub-n">'+(cap>0?Math.min(cap,done)+'/'+cap:done)+'</span>';
      }
      if(t.id==='wrong'){
        var wn=0;try{wn=wrongData().length;}catch(e){}
        if(wn) badge='<span class="hub-sub-n" style="color:#b23b32">'+wn+'</span>';
      }
      html += '<button class="hub-sub'+(t.id===current?' on':'')+'" type="button" data-wb-tab="'+t.id+'"><span class="hub-sub-ic">'+ic(t.ic)+'</span><span class="hub-sub-nm">'+t.nm+'</span>'+badge+'</button>';
    });
    nav.innerHTML=html;
    var mobile=$('wbMobileTabs');
    if(mobile)mobile.innerHTML=TABS.map(function(t){return '<button class="'+(t.id===current?'on':'')+'" type="button" data-wb-tab="'+t.id+'">'+ic(t.ic)+'<span>'+t.nm+'</span></button>';}).join('');
  }
  function panes(){return Array.prototype.slice.call(document.querySelectorAll('#bankView .wb-pane, #vMall, #vBook, #wmLegacy'));}
  function show(id, opts){
    opts=opts||{};window.__wbCur=id;renderNav();
    if(id==='study'){
      try{if(window.__phraseDrill)window.__phraseDrill.hide();}catch(e){}
      $('bankView').hidden=true;$('studyView').hidden=false;
      try{switchWordTab('study',false);}catch(e){}
      try{if(window.__wdSetView)window.__wdSetView('start');}catch(e){}
      renderStudy();renderStudyBoard();
    }else if(id==='phrase'){
      try{if(window.__phraseDrill)window.__phraseDrill.show();}catch(e){}
    }else{
      try{if(window.__phraseDrill)window.__phraseDrill.hide();}catch(e){}
      if(id==='books'){
        try{if(window.__wmShowMall)window.__wmShowMall();if(window.__wmRender)window.__wmRender();}catch(e){}
      }
      if(!$('studyView').hidden){try{switchWordTab('bank');}catch(e){}}
      panes().forEach(function(p){p.hidden=true;});
      var pane=document.querySelector('#bankView [data-wb-pane="'+id+'"]');
      if(pane)pane.hidden=false;
      if(id==='home'){var mall=$('vMall');if(mall)mall.hidden=false;try{if(window.__wmShowMall)window.__wmShowMall();if(window.__wmRender)window.__wmRender();}catch(e){}}
    if(id==='wrong'){renderWrong();loadWrongBanks();}
    if(id==='data')renderStat();
      if(id==='books')renderBooks();
      if(id==='set')renderSettings();
    }
    if(!opts.silent){try{history.replaceState(null,'',location.pathname+location.search+'#wb='+id);}catch(e){}}
    try{if(typeof hubResetPageScroll==='function')hubResetPageScroll();if(typeof hubFitPageScroll==='function')hubFitPageScroll();}catch(e){}
  }
  function renderStudy(){
    var current=active(), c=counts(current), pct=c.t?Math.min(100,Math.round(c.m/c.t*100)):0;
    setText('wbStudyBook',book(current).nm);setText('wbStudyCount','已掌握 '+c.m+' / '+c.t);
    setText('wbStudyPct',pct+'%');setText('wbStudyM',c.m);setText('wbStudyL',c.l);setText('wbStudyN',c.n);
    var bar=$('wbStudyTrack');if(bar)bar.style.width=pct+'%';
    var mode=$('wbStudyModes');if(mode)mode.innerHTML=Object.keys(MODE).map(function(id){return '<button type="button" class="'+(cfg().questionMode===id?'on':'')+'" data-wb-mode="'+id+'">'+MODE[id]+'</button>';}).join('');
    var word=null;
    try{var list=typeof wbWords==='function'?wbWords():[];word=list.filter(function(w){return w&&w.en&&w.cleared!==true;})[0]||list[0];}catch(e){}
    setText('wbPreviewWord',word?word.en:'—');setText('wbPreviewIpa',word?word.ipa||'':'');
    setText('wbPreviewCn',word?((word.pos?word.pos+' ':'')+(word.cn||'')):'');
    /* 11-20 smart mode: the preview card shows the word's actual practice method (the word's _smartMode), not the global question type */
    var previewMode=MODE[cfg().questionMode]||MODE.visual;
    if(current==='smart' && word && word._smartMode) previewMode=MODE[word._smartMode]||previewMode;
    setText('wbPreviewMode',previewMode);
    $('wbPreviewCard').disabled=!word;
    activeWord=word?{en:word.en,bankId:current,d:word,wrong:false}:null;
    if(word && current!=='custom' && !wbLoaded(current)){obBankReady(current).then(function(){renderStudy();}).catch(function(){});}
    try{if(window.__wdRefreshToday)window.__wdRefreshToday();}catch(e){}
  }
  function wrongData(){
    var out=[], seen={};
    function add(en,bankId){
      var key=String(en||'').trim().toLowerCase();
      if(!key || seen[bankId+'|'+key] || (DATA.wrongRemoved&&DATA.wrongRemoved[bankId+'|'+key]))return;
      seen[bankId+'|'+key]=1;
      var snap=wrongSnap(bankId,key), d=wordFromBank(key,bankId);
      if(!d){var local=bankIndexLookup(key);if(local)d={en:key,cn:local.cn,pos:local.pos,ipa:local.ipa};}
      if(snap) d=Object.assign({}, d||{}, snap, {en:key});
      out.push({en:key,bankId:bankId,d:d,cn:d?d.cn||'':'',ipa:d?d.ipa||'':'',pos:d?d.pos||'':'',eg:d?d.eg||'':'',w:d,wrong:true});
    }
    var days=DATA.dailyWrong||{};Object.keys(days).forEach(function(day){(days[day]||[]).forEach(function(en){add(en,'custom');});});
    try{Object.keys(window.__OB.banks||{}).forEach(function(id){var dw=window.__OB.banks[id].wrong||{};Object.keys(dw).forEach(function(day){(dw[day]||[]).forEach(function(en){add(en,id);});});});}catch(e){}
    return out;
  }
  function loadWrongBanks(){
    var token=++wrongLoadToken, ids=[];
    wrongData().forEach(function(x){if(x.bankId!=='custom'&&ids.indexOf(x.bankId)<0)ids.push(x.bankId);});
    var jobs=ids.map(function(id){return obBankReady(id).catch(function(){});});
    /* Fallback for legacy bare wrong words: the local lookup index loads lazily, fetched only on first lookup; this proactively pulls it once,
       so that once loaded, ssDictLookup in wrongData can hit (including word-form normalization conflicting→conflict). */
    jobs.push(loadBankIndex());
    if(!jobs.length)return;
    Promise.all(jobs).then(function(){
      if(token===wrongLoadToken&&window.__wbCur==='wrong')renderWrong();
    });
  }
  var wrongFilter='all';
  function wrongCounts(){
    var all=wrongData(), today=typeof todayKey==='function'?todayKey():'', counts={all:all.length,'5':0,'2':0,'1':0,today:0,cleared:0};
    all.forEach(function(x){
      var n=0;
      try{n=num((x.w&&x.w.errTotal)!=null?x.w.errTotal:(x.d&&x.d.errTotal));}catch(e){}
      if(n>=5)counts['5']++;else if(n>=2)counts['2']++;else counts['1']++;
      var days=DATA.dailyWrong||{};
      if((days[today]||[]).some(function(e){return String(e).toLowerCase()===x.en;}))counts.today++;
    });
    try{counts.cleared=Object.keys(DATA.wrongRemoved||{}).length;}catch(e){}
    counts.heavy=counts['5'];
    return counts;
  }
  function wrongFiltered(){
    var c=wrongCounts(), all=wrongData(), today=typeof todayKey==='function'?todayKey():'';
    if(wrongFilter==='all')return all;
    return all.filter(function(x){
      var n=0;try{n=num((x.w&&x.w.errTotal)!=null?x.w.errTotal:(x.d&&x.d.errTotal));}catch(e){}
      if(wrongFilter==='5')return n>=5;
      if(wrongFilter==='2')return n>=2&&n<5;
      if(wrongFilter==='1')return n<2;
      if(wrongFilter==='today')return ((DATA.dailyWrong||{})[today]||[]).some(function(e){return String(e).toLowerCase()===x.en;});
      return true;
    });
  }
  function wrongTier(x){
    var n=0;
    try{n=num((x.w&&x.w.errTotal)!=null?x.w.errTotal:(x.d&&x.d.errTotal));}catch(e){}
    if(!n)n=1;
    return n;
  }
  function renderWrong(){
    var all=wrongData(), c=wrongCounts(), box=$('wbWrongList'), empty=$('wbWrongEmpty');
    setText('wbWrongCount',all.length?all.length+' 个词':'');
    var stat={wbWrongTotal:c.all,wbWrongHeavy:c.heavy,wbWrongToday:c.today,wbWrongCleared:c.cleared,wbWrongFAll:c.all,wbWrongF5:c['5'],wbWrongF2:c['2'],wbWrongF1:c['1'],wbWrongFToday:c.today};
    Object.keys(stat).forEach(function(id){setText(id,stat[id]);});
    Array.prototype.forEach.call(document.querySelectorAll('[data-wb-wrong-filter]'),function(b){b.classList.toggle('on',b.getAttribute('data-wb-wrong-filter')===wrongFilter);});
    if(!box)return;
    var list=wrongFiltered().map(function(x,index){
      var n=wrongTier(x), tierCls=n>=5?'bad':(n>=2?'warn':'');
      var src=x.bankId==='phr'||x.bankId==='rdtext'||x.bankId==='qstem'||x.bankId==='awl'?'<span class="wn-src rd">阅读</span>':(x.bankId==='custom'?'':'<span class="wn-src li">听力</span>');
      var cn=(x.pos?x.pos+' ':'')+x.cn||'词条已删除';
      var days=DATA.dailyWrong||{}, last='';
      Object.keys(days).forEach(function(d){if((days[d]||[]).some(function(e){return String(e).toLowerCase()===x.en;})&&d>last)last=d;});
      var idx=all.indexOf(x);
      return '<article class="wn-row" data-wrong-index="'+idx+'"><div class="wn-row-main"><b>'+esc(x.en)+src+'</b><span>'+esc(cn)+(last?' · 最近 '+last.slice(5):'')+'</span></div><span class="wn-row-side '+tierCls+'">错 '+n+' 次</span><span class="wn-row-acts"><button type="button" data-wb-say="'+esc(x.en)+'">发音</button><button type="button" data-wb-review="'+idx+'">回看</button><button type="button" class="del" data-wb-remove="'+idx+'">移出</button></span></article>';
    }).join('');
    box.innerHTML=list;
    box.hidden=!list;empty.hidden=!!list;
    var heading=$('wbWrongHeading');if(heading)heading.textContent=wrongFilter==='all'?'按错误次数排':'筛选结果';
    var review=$('wbWrongReview');if(review){review.disabled=!all.some(function(x){return !!x.w;});review.hidden=!all.length;}
  }
  function openWord(item){
    if(!item)return;activeWord=item;
    setText('wbWordTitle',item.en);setText('wbWordIpa',item.ipa||item.d&&item.d.ipa||'');
    var d=item.d||wordFromBank(item.en,item.bankId)||{};
    setText('wbWordCn',(d.pos?d.pos+' ':'')+(item.cn||d.cn||''));
    var example=item.eg||d.eg||'';
    setText('wbWordExample',example);$('wbWordExample').hidden=!example;$('wbWordTranslation').hidden=true;
    $('wbWordRemove').hidden=!item.wrong;$('wbWordAgain').textContent=item.wrong?'再背一次 →':'练这个词 →';
    if(!d.en && item.bankId!=='custom'){
      try{obBankReady(item.bankId).then(function(){if(activeWord===item){item.d=wordFromBank(item.en,item.bankId)||item.d;openWord(item);}}).catch(function(){});}catch(e){}
    }
    $('wbWordDialog').hidden=false;
  }
  function closeWord(){$('wbWordDialog').hidden=true;}
  function removeWrong(item){
    if(!item)return;
    try{wbForgetWrongIn(item.bankId,item.en);}catch(e){}
    closeWord();renderWrong();renderNav();
  }
  function renderBooks(){
    if(!selectedBook)selectedBook=active();
    var grid=$('wbBookGrid');
    if(grid){
      grid.innerHTML=books().map(function(b){
        var c=counts(b.id), pct=c.t?Math.min(100,Math.round(c.m/c.t*100)):0;
        var tag=b.dir==='listening'?'<span class="wn-tag li">听力</span>':(b.id==='phr'?'<span class="wn-tag">词组</span>':(b.id==='smart'?'<span class="wn-tag">智能</span>':(b.id==='custom'?'<span class="wn-tag">我的</span>':'<span class="wn-tag rd">阅读</span>')));
        var curTag=b.id===active()?'<span class="wn-tag">当前</span>':'';
        return '<button type="button" class="wn-book'+(b.id===active()?' cur':'')+'" data-wb-book="'+esc(b.id)+'"><span class="wn-book-top">'+curTag+tag+'</span><h3>'+esc(b.nm)+'</h3><p>'+esc(b.mt||'')+'</p><div class="wn-book-num">'+c.t.toLocaleString('en-US')+' <small>词 · 已掌握 '+pct+'%</small></div><div class="wn-book-bar"><i style="width:'+pct+'%"></i></div></button>';
      }).join('')+'<button type="button" class="wn-book add" id="wbBooksImport">＋ 导入我的词书</button>';
    }
    renderBookDetail();
  }
  function renderBookDetail(){
    var b=book(selectedBook), c=counts(b.id), m=META[b.id]||META.custom, pct=c.t?Math.round(c.m/c.t*100):0;
    setText('wbBookOverline',m.overline);setText('wbBookIndex',m.index);setText('wbBookSource',m.source);setText('wbBookDesc',m.desc);setText('wbBookPriority','重要程度 · '+m.priority);
    setText('wbBookLabel',b.id===active()?'当前词书':'词书');setText('wbBookName',b.nm);setText('wbBookTotal',c.t.toLocaleString('en-US'));
    setText('wbBookM',c.m);setText('wbBookL',c.l);setText('wbBookN',c.n);
    var bar=$('wbBookTrack');if(bar)bar.style.width=pct+'%';
    var go=$('wbBookStart');if(go)go.textContent=b.id===active()?'继续背词':'背这本';
    if(b.id!=='custom'&&!wbLoaded(b.id)){try{obBankReady(b.id).then(function(){if(selectedBook===b.id)renderBookDetail();}).catch(function(){});}catch(e){}}
  }
  function dayWords(key){
    var n=num((DATA.wordDayStats||{})[key]&&DATA.wordDayStats[key].totalWords);
    try{Object.keys(window.__OB.banks||{}).forEach(function(id){var d=(window.__OB.banks[id].dayStats||{})[key];if(d)n+=num(d.totalWords);});}catch(e){}
    return n;
  }
  var statSeq = 0, statTries = 0;
  function paintStat(){
    var range=$('wbStatRange');if(range)range.innerHTML=[7,30].map(function(n){return '<button type="button" class="'+(n===statRange?'on':'')+'" data-wb-range="'+n+'">最近 '+n+' 天</button>';}).join('');
    var today=typeof todayKey==='function'?todayKey():'', days=[], sum=0, max=1;
    for(var i=statRange-1;i>=0;i--){var key=addDays(today,-i),n=dayWords(key);sum+=n;if(n>max)max=n;days.push({key:key,n:n});}
    setText('wbStatTotal',sum);setText('wbStatAverage','近 '+statRange+' 天 · 日均 '+Math.round(sum/statRange)+' 词');
    var streak=0;try{streak=(typeof wbStreakDays==='function')?wbStreakDays():0;}catch(e){}
    setText('wbStatStreak',streak+' 天');
    $('wbStatBars').innerHTML=days.map(function(d,index){var h=d.n?Math.max(7,Math.round(d.n/max*100)):0;return '<button type="button" class="wv-stat-bar'+(index===days.length-1?' today':'')+'" data-wb-stat-day="'+d.key+'" title="'+d.key+' · '+d.n+' 词"><em>'+(d.n||'')+'</em><i style="height:'+h+'%"></i><span>'+(index===days.length-1?'今天':(statRange===7||index%5===0?d.key.slice(5):''))+'</span></button>';}).join('');
    /* Ring chart total = all wordbooks combined, the same overall ledger as "progress per book" below;
       counting only the current wordbook would make people think mastery resets to zero after switching books. */
    var c={m:0,l:0,n:0,t:0};
    books().forEach(function(b){var bc=counts(b.id);c.m+=bc.m;c.l+=bc.l;c.n+=bc.n;c.t+=bc.t;});
    var pct=c.t?Math.round(c.m/c.t*100):0;
    var ring=document.querySelector('.wn-ring-sm');if(ring)ring.style.setProperty('--p',pct);
    setText('wbStatPct',pct+'%');setText('wbStatM',c.m);setText('wbStatL',c.l);setText('wbStatN',c.n);
    setText('wbStatMastered',c.m.toLocaleString('en-US'));
    var acc='—';try{
      var got=0,all=0;
      Object.keys(DATA.wordDayStats||{}).forEach(function(k){got+=num(DATA.wordDayStats[k].right);all+=num(DATA.wordDayStats[k].total);});
      if(all>0)acc=Math.round(got/all*100)+'%';
    }catch(e){}
    setText('wbStatAccuracy',acc);
    $('wbStatProg').innerHTML=books().map(function(b){var bc=counts(b.id),p=bc.t?Math.round(bc.m/bc.t*100):0;return '<div class="wv-stat-prow"><span>'+esc(b.nm)+'</span><i><b style="width:'+p+'%"></b></i><span>'+p+'%</span></div>';}).join('');
  }
  function renderStat(){
    var seq = ++statSeq;
    statTries = 0;
    paintStat();
    /* Official wordbooks load on demand: draw one frame with current values first, then redraw once all 7 books are ready,
       otherwise "progress per wordbook" would show a row of 0% and the ring chart would only count the current book. */
    loadStatBanks(seq);
  }
  function loadStatBanks(seq){
    var list = books();
    if(!list.length){
      /* The deep link #wb=data runs before __WM_BOOKS is initialized; wait a moment and fetch again, up to about 3 seconds. */
      if(statTries++ < 20) setTimeout(function(){ if(seq === statSeq) loadStatBanks(seq); }, 250);
      return;
    }
    if(typeof obBankReady !== 'function') return;
    Promise.all(list.map(function(b){
      if(b.id === 'custom') return Promise.resolve();
      try{ return obBankReady(b.id).catch(function(){}); }catch(e){ return Promise.resolve(); }
    })).then(function(){ if(seq === statSeq) paintStat(); }).catch(function(){});
  }
  function openSettings(){show('set');}
  function importBook(){show('home');var b=$('wmDealAdd');if(b)b.click();}
  function onClick(e){
    var t=e.target;if(!t||!t.closest)return;
    var tab=t.closest('[data-wb-tab]');if(tab){e.preventDefault();var id=tab.getAttribute('data-wb-tab');show(id);if(window.__wbCur===id)goSheet(id);return;}
    if(t.closest('[data-wb-settings]')){e.preventDefault();openSettings();return;}
    if(t.closest('[data-wb-set-close]')){show('set');return;}
    var mode=t.closest('[data-wb-mode]');if(mode){try{pcSave({questionMode:mode.getAttribute('data-wb-mode')});}catch(e){}renderStudy();renderSettings();return;}
    var setBtn=t.closest('[data-wb-set-key]');
    if(setBtn){
      var key=setBtn.getAttribute('data-wb-set-key');
      if(setBtn.classList.contains('wn-switch')){var obj={};obj[key]=!cfg()[key];settingsSave(obj);}
      else{
        var val=setBtn.getAttribute('data-wb-val');
        var patch={};patch[key]=(key==='dailyCap'||key==='dailyReviewCap'||key==='batchSize'||key==='passStandard'||key==='repeat')?Number(val):val;
        if(key==='hintMode'){
          patch.hintMode=val;patch.showIpa=val!=='none';patch.showCn=val==='both';
        }
        if(key==='rate')patch.rate=Number(val);
        if(key==='questionMode'&&val==='self')patch.selfGrades=true;
        if(key==='vibrate'&&patch.vibrate&&navigator.vibrate)try{navigator.vibrate(15);}catch(e){}
        settingsSave(patch);
      }
      return;
    }
    var setAction=t.closest('[data-wb-set-action]');if(setAction){settingsAction(setAction.getAttribute('data-wb-set-action'));return;}
    var wf=t.closest('[data-wb-wrong-filter]');if(wf){wrongFilter=wf.getAttribute('data-wb-wrong-filter');renderWrong();return;}
    if(t.closest('#wbReviewStart')){var cap0=num(cfg().dailyReviewCap);var pool0=(typeof wbWords==='function'?wbWords():[]).filter(function(w){var d=(typeof wbWordDerived==='function')?wbWordDerived(w):{};var p=(typeof wbProgOf==='function')?wbProgOf(w):{};return d.due&&!d.mastered&&Number(p.level||0)>=1;});if(cap0>0&&pool0.length>cap0)pool0=pool0.slice(0,cap0);practiceWords(pool0);return;}
    if(t.closest('#wdEmptyGo')){show('books');return;}
    var bk=t.closest('[data-wb-book]');if(bk){
      var id=bk.getAttribute('data-wb-book');selectedBook=id;
      renderBookDetail();
      try{if(id!==active()){wbSetActive(id);renderStudy();renderStudyBoard();renderNav();}}catch(e){}
      renderBooks();return;
    }
    if(t.closest('#wbBookStart')){try{wbSetActive(selectedBook);}catch(e){}show('study');return;}
    if(t.closest('#wbBooksImport')||t.closest('#wbSetManage')||t.closest('#wbSettingsImport')){importBook();return;}
    if(t.closest('#wbSettingsManage')){show('books');return;}
    if(t.closest('#wbSettingsDefaults')){try{pcSave({dailyCap:0,newReviewRatio:'5:5',questionMode:'visual',shuffle:true,autoPlay:true,fxFeedback:true,showIpa:true});renderSettings();renderStudy();}catch(e){}return;}
    var review=t.closest('[data-wb-review]');if(review){openWord(wrongData()[Number(review.getAttribute('data-wb-review'))]);return;}
    var remove=t.closest('[data-wb-remove]');if(remove){removeWrong(wrongData()[Number(remove.getAttribute('data-wb-remove'))]);return;}
    var say=t.closest('[data-wb-say]');if(say){try{speakN(say.getAttribute('data-wb-say'));}catch(e){}return;}
    if(t.closest('#wbWordClose')){closeWord();return;}
    if(t.closest('#wbWordSound')){if(activeWord)try{speakN(activeWord.en);}catch(e){}return;}
    if(t.closest('#wbWordRemove')){removeWrong(activeWord);return;}
    if(t.closest('#wbPreviewCard')){openWord(activeWord);return;}
    if(t.closest('#wbWordAgain')){
      closeWord();
      practiceWords(activeWord?[activeWord]:[]);
      return;
    }
    if(t.closest('#wbWrongReview')){practiceWords(wrongData().filter(function(x){return !!x.w;}));return;}
    if(t.closest('#wbWrongGoStudy')){show('study');return;}
    var range=t.closest('[data-wb-range]');if(range){statRange=Number(range.getAttribute('data-wb-range'));renderStat();return;}
    var statDay=t.closest('[data-wb-stat-day]');if(statDay){show('study');return;}
    var sw=t.closest('[data-wb-sw]');if(sw){var key=sw.getAttribute('data-wb-sw'),obj={};obj[key]=!cfg()[key];try{pcSave(obj);}catch(e){}renderSettings();return;}
  }
  function practiceWords(items){
    if(!items.length)return;
    var bankId=items[0].bankId||active(), words=items.filter(function(x){return x.bankId===bankId;}).map(function(x){return {en:x.en};});
    try{if(bankId!==active())wbSetActive(bankId);}catch(e){}
    var begin=function(){show('study');if(words.length&&typeof startWrongReview==='function'){startWrongReview(words);switchWordTab('study');}};
    if(bankId!=='custom'){obBankReady(bankId).then(begin).catch(function(){});}else begin();
  }
  function renderStudyBoard(){
    if(typeof wbTodaySnapshot!=='function')return;
    var snap=wbTodaySnapshot(), today=snap.date||todayKey();
    var d=new Date(today+'T00:00:00'), names=['周日','周一','周二','周三','周四','周五','周六'];
    setText('wbTodayDate',(d.getMonth()+1)+'月'+d.getDate()+'日 · '+names[d.getDay()]);
    var streak=0;try{streak=(typeof wbStreakDays==='function')?wbStreakDays():0;}catch(e){}
    setText('wbStreak','连续 '+streak+' 天');
    setText('wbReviewDue',snap.reviewCount);setText('wbNewDue',snap.newCount);setText('wbTodayWrongN',snap.wrong);
    setText('wbReviewMeta','到期 '+snap.reviewCount+' · 逾期 '+snap.overdue);
    var cap=0;try{cap=num(cfg().dailyReviewCap);}catch(e){}
    setText('wbHeroTitle',snap.due>0?'今天先清掉到期的复习，再上新词':'今天的任务已经完成');
    var reviewBtn=$('wbReviewStart');if(reviewBtn){reviewBtn.disabled=!snap.reviewCount;reviewBtn.textContent=snap.reviewCount?'开始复习 '+snap.reviewCount+' 个 →':'暂无待复习';}
    var pool=(typeof wbWords==='function'?wbWords():[]).filter(function(w){var dd=(typeof wbWordDerived==='function')?wbWordDerived(w,today):{};var prog=(typeof wbProgOf==='function')?wbProgOf(w):{};return dd.due&&!dd.mastered&&Number(prog.level||0)>=1;});
    pool.sort(function(a,b){
      var da=(typeof wbWordDerived==='function')?wbWordDerived(a,today):{},db=(typeof wbWordDerived==='function')?wbWordDerived(b,today):{};
      return (db.overdueDays||0)-(da.overdueDays||0);
    });
    if(cap>0)pool=pool.slice(0,cap);
    setText('wbReviewMeta','到期 '+snap.due+' · 逾期 '+snap.overdue+(cap>0?' · 显示前 '+cap+' 个':''));
    var list=$('wbReviewList');
    if(list)list.innerHTML=pool.length?pool.map(function(w){
      var dd=wbWordDerived(w,today), side=dd.overdueDays?'<span class="wn-row-side bad">逾期 '+dd.overdueDays+' 天</span>':'<span class="wn-row-side">第 '+(num(wbProgOf(w).level)||1)+' 级</span>';
      return '<div class="wn-row"><div class="wn-row-main"><b>'+esc(w.en)+'</b><span>'+esc((w.pos?w.pos+' ':'')+(w.cn||''))+'</span></div>'+side+'</div>';
    }).join(''):'<div class="wn-row"><div class="wn-row-main"><b>今天没有到期的复习</b><span>直接开始今天的新词吧</span></div></div>';
    var week=[], max=1, sum=0;
    for(var i=0;i<7;i++){
      var key=addDays(today,i), n=0;
      (typeof wbWords==='function'?wbWords():[]).forEach(function(w){var nr=toDateKey((typeof wbProgOf==='function'?wbProgOf(w):{}).nextReview);if(nr&&nr===key)n++;});
      if(i===0)n=snap.reviewCount;
      week.push({key:key,n:n,label:i===0?'今天':(i===1?'明天':names[new Date(key+'T00:00:00').getDay()])});
      if(n>max)max=n;sum+=n;
    }
    setText('wbForecastTotal','共 '+sum+' 个');
    var bars=$('wbForecast');
    if(bars)bars.innerHTML=week.map(function(x,i){return '<div class="wn-barcol'+(i===0?' today':'')+'"><em>'+x.n+'</em><i style="height:'+(x.n?Math.max(8,Math.round(x.n/max*100)):0)+'%"></i><span>'+x.label+'</span></div>';}).join('');
  }
  var setCfgDefaults={dailyCap:0,dailyReviewCap:0,newReviewRatio:'5:5',batchSize:20,studyOrder:'freq',passStandard:2,reviewIntensity:'normal',questionMode:'visual',repeat:3,rate:1,accent:'us',autoPlay:true,hintMode:'both',autoReplay:true,fxFeedback:true,wrongAuto:true,vibrate:true,remindAt:'20:00',showIpa:true,showCn:true};
  function renderSettings(){
    var c=cfg();
    setText('wbCapN',num(c.dailyCap)||'不限');
    Array.prototype.forEach.call(document.querySelectorAll('[data-wb-set-key]'),function(el){
      var key=el.getAttribute('data-wb-set-key'), rawVal=c[key];
      if(el.classList.contains('wn-switch')){
        var on=!!rawVal;el.classList.toggle('on',on);el.setAttribute('aria-checked',on?'true':'false');
      }else if(el.hasAttribute('data-wb-val')){
        var val=key==='hintMode'?(c.showIpa?(c.showCn?'both':'ipa'):'none'):rawVal;
        el.classList.toggle('on',el.getAttribute('data-wb-val')===String(val));
      }else{
        var val2=key==='hintMode'?(c.showIpa?(c.showCn?'both':'ipa'):'none'):rawVal;
        Array.prototype.forEach.call(el.querySelectorAll('button'),function(b){b.classList.toggle('on',b.getAttribute('data-wb-val')===String(val2));});
      }
    });
    setText('wbSettingsBook',book(active()).nm);
    setText('wbSettingsBookMeta','当前 · '+total(active()).toLocaleString('en-US')+' 词 · '+(active()==='custom'?'自己导入':'官方词书'));
  }
  function settingsSave(obj){
    try{pcSave(obj);}catch(e){}
    renderSettings();renderNav();
    try{renderStudyBoard();}catch(e){}
  }
  function settingsAction(name){
    if(name==='export'){
      try{
        var blob=new Blob([JSON.stringify(DATA,null,2)],{type:'application/json'});
        var url=URL.createObjectURL(blob),a=document.createElement('a');
        a.href=url;a.download='ielts-hub-backup-'+todayKey()+'.json';document.body.appendChild(a);a.click();a.remove();
        setTimeout(function(){URL.revokeObjectURL(url);},1000);toast('已导出备份');
      }catch(e){toast('导出失败');}
      return;
    }
    if(name==='import'){
      var f=$('wbSettingsImportFile');
      if(f){f.value='';f.click();}
      return;
    }
    if(name==='defaults'){settingsSave(setCfgDefaults);toast('已恢复默认设置');return;}
    if(name==='reset'){
      if(!confirm('确认清空所有背词进度？词书与词条会保留，此操作不可撤销。'))return;
      try{
        DATA.words=(DATA.words||[]).map(function(w){var x=Object.assign({},w);['level','nextReview','lastReview','lastPracticeAt','errTotal','cleared','hist','mcLapses','shortCount','shortTouch'].forEach(function(k){delete x[k];});return x;});
        DATA.wordDayStats={};DATA.wrongRemoved={};DATA.dailyWrong={};
        Object.keys(window.__OB&&window.__OB.banks||{}).forEach(function(id){var b=window.__OB.banks[id];b.prog={};b.dayStats={};b.wrong={};});
        hubSave();toast('进度已清空');renderNav();renderWrong();renderStat();renderStudy();
      }catch(e){toast('清空失败');console.warn(e);}
    }
  }
  function bind(){
    if(window.__wbTabsClick)document.removeEventListener('click',window.__wbTabsClick);
    window.__wbTabsClick=onClick;document.addEventListener('click',onClick);
    if(window.__wbTabsKey)document.removeEventListener('keydown',window.__wbTabsKey);
    window.__wbTabsKey=function(e){if(e.key==='Escape'){closeWord();}};document.addEventListener('keydown',window.__wbTabsKey);
    if(window.__wbTabsMerge)document.removeEventListener('hub:data-merged',window.__wbTabsMerge);
    window.__wbTabsMerge=function(){renderNav();var id=window.__wbCur;if(id==='wrong')renderWrong();if(id==='data')renderStat();if(id==='books')renderBooks();if(id==='study'){renderStudy();renderStudyBoard();}if(id==='set')renderSettings();};document.addEventListener('hub:data-merged',window.__wbTabsMerge);
    if(window.__wbTabsSwitch)document.removeEventListener('wb:switched',window.__wbTabsSwitch);
    window.__wbTabsSwitch=function(){selectedBook=active();if(window.__wbCur==='books')renderBooks();if(window.__wbCur==='study'){renderStudy();renderStudyBoard();}};document.addEventListener('wb:switched',window.__wbTabsSwitch);
    if(window.__wbTabsHash)window.removeEventListener('hashchange',window.__wbTabsHash);
    window.__wbTabsHash=function(){var id=hashTab();if(id&&id!==window.__wbCur)show(id,{silent:true});};window.addEventListener('hashchange',window.__wbTabsHash);
  }
  window.__wbTabs={show:show,renderNav:renderNav,wrongData:wrongData,renderWrong:renderWrong,renderBooks:renderBooks,renderStat:renderStat,cur:function(){return window.__wbCur||'study';}};
      bind();
    var importFile=$('wbSettingsImportFile');
    if(importFile)importFile.addEventListener('click',function(e){e.stopPropagation();});
    if(importFile)importFile.addEventListener('change',function(e){
      var f=e.target.files&&e.target.files[0];if(!f)return;
      var r=new FileReader();
      r.onload=function(){
        var d=null;
        try{d=JSON.parse(String(r.result));}catch(err){toast('导入失败：文件不是有效 JSON');return;}
        try{
          if(!d||typeof d!=='object'||Array.isArray(d))throw new Error('bad backup');
          var counts={};
          ['sessions','notes','meds','words','plans','mockRecords'].forEach(function(k){if(Array.isArray(d[k]))counts[k]=d[k].length;});
          var label=Object.keys(counts).map(function(k){return k+' '+counts[k]}).join(' · ')||'无台账字段';
          if(!confirm('确认用这份备份覆盖本机全部数据？\n\n'+label+'\n\n当前进度会被替换。'))return;
          DATA=d;hubSave();toast('导入成功');renderNav();renderWrong();renderStat();renderBooks();renderSettings();renderStudy();renderStudyBoard();
        }catch(err){toast('导入失败：文件格式不对');}
      };
      r.readAsText(f);
    });
    show(hashId(),{silent:true});
})();
