(function(){
  'use strict';
  /* 回顾 · 成品框架 1116
     三页只展示当前动作需要的内容：总览看最近结果，趋势看变化，记录按类型与范围回看。
     录入继续复用 #rv2AddDialog / scores.js，删除继续转发原列表按钮，不改存储口径。 */
  var $=function(id){return document.getElementById(id)};
  var $$=function(sel,root){return Array.prototype.slice.call((root||document).querySelectorAll(sel))};
  var SUBS=[
    {k:'listening',n:'听力',num:'rvxNumL',sub:'rvxSubL'},
    {k:'reading',n:'阅读',num:'rvxNumR',sub:'rvxSubR'},
    {k:'writing',n:'写作',num:'rvxNumW',sub:'rvxSubW'},
    {k:'speaking',n:'口语',num:'rvxNumS',sub:'rvxSubS'}
  ];
  var TABS=[{id:'home',n:'总览'},{id:'trend',n:'趋势'},{id:'records',n:'记录'}];
  /* 图表颜色不写死：每次绘制从根元素读当前主题/外观（ink/cool/warm × 浅/深）的 token。 */
  function cssColor(varName,fallback){
    var v='';try{v=getComputedStyle(document.documentElement).getPropertyValue(varName).trim()}catch(e){}
    if(!v)return fallback;
    try{var d=document.createElement('i');d.style.cssText='position:fixed;left:-9999px;top:-9999px;width:0;height:0;opacity:0;pointer-events:none;color:'+v;(document.body||document.documentElement).appendChild(d);var c=getComputedStyle(d).color;d.remove();return c||fallback}catch(e){return v||fallback}
  }
  function withAlpha(color,a){
    var m=String(color||'').match(/^rgba?\(([^)]+)\)/i);
    if(!m)return color;
    var p=m[1].split(/[ ,/]+/).map(parseFloat);
    return 'rgba('+p[0]+','+p[1]+','+p[2]+','+a+')';
  }
  function chartColors(){
    var primary=cssColor('--primary','#6d785f');
    return {
      teal:primary,
      tealD:cssColor('--primary-800','')||cssColor('--primary-700',primary),
      amber:cssColor('--warn-ink','#b3792c'),
      line:cssColor('--line','#e3e6da'),
      lineSoft:cssColor('--n-100','#f7f6f1'),
      muted:cssColor('--muted','#6b7062'),
      ink:cssColor('--ink','#353c32'),
      surface:cssColor('--surface','#ffffff')
    };
  }
  var state=window.__rvFinalState||(window.__rvFinalState={});
  state.pane=(state.pane==='home'||state.pane==='trend'||state.pane==='records')?state.pane:'home';
  state.subject=state.subject||'overall';
  state.metric=state.metric||'score';
  state.trendRange=(state.trendRange==='10'||state.trendRange==='30d')?state.trendRange:'all';
  state.recType=state.recType||'all';
  state.recRange=(state.recRange==='10d'||state.recRange==='30d')?state.recRange:'all';
  var fallbackTasks=false;
  var addCounts={whole:null,part:null};

  function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')}
  function pad(n){return n<10?'0'+n:''+n}
  function today(){var d=new Date();return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())}
  function dayOffset(n){var d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()+n);return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())}
  function md(s){s=String(s||'');return s.length>=10?s.slice(5,10):s}
  function num(v){v=Number(v);return isFinite(v)?v:null}
  function tgt(v){v=num(v);return v!=null&&v>0?v:null}
  function fmt(v){v=num(v);return v==null?'—':(Math.round(v*2)/2).toFixed(1)}
  function overall(x){var a=num(x&&x.listening),b=num(x&&x.reading),c=num(x&&x.writing),d=num(x&&x.speaking);return a==null||b==null||c==null||d==null?null:Math.round((a+b+c+d)/4*2)/2}
  function targets(){var t=(typeof DATA!=='undefined'&&DATA&&DATA.settings&&DATA.settings.targets)||{};return t}
  function scores(){
    if(typeof DATA==='undefined'||!DATA||!Array.isArray(DATA.scores))return [];
    return DATA.scores.filter(function(x){return x&&overall(x)!=null}).slice().sort(function(a,b){
      return String(a.date||'').localeCompare(String(b.date||''))||String(a.id||'').localeCompare(String(b.id||''));
    });
  }
  function mockRecords(){return (typeof DATA!=='undefined'&&DATA&&Array.isArray(DATA.mockRecords))?DATA.mockRecords.slice():[]}
  function isSpeaking(r){return !!r&&(r.kind==='speaking'||(!Array.isArray(r.parts)&&r.p1))}
  function dayRecords(){var m={};(typeof DATA!=='undefined'&&DATA&&Array.isArray(DATA.mockRecords)?DATA.mockRecords:[]).forEach(function(r){
    if(!r||!Array.isArray(r.parts)||(r.type!=='listening'&&r.type!=='reading')||r.granularity==='whole')return;
    var d=String(r.date||'').slice(0,10),c=0,t=0;
    r.parts.forEach(function(p){c+=Number(p.correct)||0;t+=Number(p.total)||0});
    if(!d||!t)return;if(!m[r.type])m[r.type]={};if(!m[r.type][d])m[r.type][d]={date:d,c:0,t:0};
    m[r.type][d].c+=c;m[r.type][d].t+=t;
  });return m}
  function recItems(){
    try{if(typeof RecAll!=='undefined'&&RecAll&&typeof RecAll.collect==='function')return RecAll.collect()}catch(e){}
    return [];
  }
  function icon(kind){
    var p=kind==='ok'?'<path d="M20 6 9 17l-5-5"/>':'<path d="M12 8v5M12 17h.01"/><circle cx="12" cy="12" r="9"/>';
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+p+'</svg>';
  }
  /* rec-all.collect() 为兼容原删除转发，把「整卷机经」也标成 kind:'part'，真实粒度在 gran。
     展示/筛选按 gran 归到整卷；data-kind 仍保留原 kind，详情与删除照旧定位 mockRecords。 */
  function displayKind(r){return (r&&(r.gran==='whole'||r.kind==='whole'))?'whole':(r&&r.kind)}

  function renderNav(){
    var nav=$('rvNav');
    if(nav)nav.innerHTML=TABS.map(function(t){
      return '<button class="hub-sub'+(state.pane===t.id?' on':'')+'" type="button" data-rv-tab="'+t.id+'">'
        +'<span class="hub-sub-ic">'+navIcon(t.id)+'</span><span class="hub-sub-nm">'+t.n+'</span></button>';
    }).join('');
    var mob=$('rvMobileTabs');
    if(mob)mob.innerHTML=TABS.map(function(t){
      return '<button type="button" role="tab" data-rv-tab="'+t.id+'" class="'+(state.pane===t.id?'on':'')+'" aria-selected="'+(state.pane===t.id?'true':'false')+'">'+t.n+'</button>';
    }).join('');
  }
  function navIcon(id){
    var p=id==='home'
      ?'<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>'
      :id==='trend'?'<path d="M3 3v18h18"/><path d="m6 15 4-5 3 3 5-7"/>'
      :'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11M15 9v11"/>';
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+p+'</svg>';
  }

  function signed(v){var n=Number(v)||0;return (n>0?'+':'')+fmt(n)}
  function fmtPoint(v,isCount){return isCount?String(Math.round(Number(v)||0)):fmt(v)}
  function signedPoint(v,isCount){var n=Number(v)||0;return (n>0?'+':'')+fmtPoint(n,isCount)}
  function subjectName(k){return k==='overall'?'总分':({listening:'听力',reading:'阅读',writing:'写作',speaking:'口语'}[k]||'成绩')}
  function shortOf(k){return ({listening:'L',reading:'R',writing:'W',speaking:'S'}[k]||'')}
  function rawScore(id){var arr=(typeof DATA!=='undefined'&&DATA&&Array.isArray(DATA.scores))?DATA.scores:[];for(var i=0;i<arr.length;i++)if(String(arr[i].id)===String(id))return arr[i];return null}
  function rawMock(id){var arr=mockRecords();for(var i=0;i<arr.length;i++)if(String(arr[i].id)===String(id))return arr[i];return null}
  function kindLabel(k){return k==='whole'?'整卷':k==='part'?'分项':k==='speaking'?'口语':'记录'}
  function kindClass(k){return k==='whole'?'kind-whole':k==='part'?'kind-part':'kind-speaking'}
  function recordTitle(r){
    if(!r)return '';
    if(r.kind==='whole'){var raw=rawScore(r.id);return (raw&&raw.note)?raw.note:'整卷模考';}
    return r.title||kindLabel(displayKind(r));
  }
  function recordSub(r){
    if(!r)return '';
    if(r.kind==='whole'){
      var raw=rawScore(r.id);
      if(raw)return SUBS.map(function(s){return shortOf(s.k)+' '+fmt(num(raw[s.k]))}).join(' · ');
      return r.title||'';
    }
    if(r.kind==='part'){
      var rawPart=rawMock(r.id);
      if(rawPart&&Array.isArray(rawPart.parts)){
        var c=0,t=0,hs=false;
        rawPart.parts.forEach(function(pt){var cc=num(pt&&pt.correct),tt=num(pt&&pt.total);if(cc!=null&&tt!=null){c+=cc;t+=tt}if(num(pt&&pt.score)!=null)hs=true;});
        var mod=({listening:'听力',reading:'阅读',writing:'写作',speaking:'口语'}[rawPart.type]||'');
        if(t>0)return '答对 '+c+'/'+t+' · 正确率 '+Math.round(c/t*100)+'%';
        if(hs)return '均分 '+r.main;
      }
      return r.title||'';
    }
    if(r.kind==='speaking'){
      var rawSp=rawMock(r.id);
      if(rawSp&&rawSp.dims){
        var out=[],seen={},map=[['fluency','流利'],['lexical','词汇'],['vocabulary','词汇'],['grammar','语法']];
        map.forEach(function(m){if(!seen[m[1]]&&num(rawSp.dims[m[0]])!=null){seen[m[1]]=1;out.push(m[1]+' '+fmt(rawSp.dims[m[0]]))}});
        if(out.length)return out.join(' · ');
      }
      return '口语模考 · 总分 '+r.main;
    }
    return r.title||'';
  }
  function weekStats(){
    var to=today(),from=dayOffset(-6),sec=0,days={},done=0,total=0;
    var sessions=(typeof DATA!=='undefined'&&DATA&&Array.isArray(DATA.sessions))?DATA.sessions:[];
    sessions.forEach(function(x){if(!x)return;var d=String(x.date||'').slice(0,10);if(d<from||d>to)return;var ds=Number(x.durationSec)||0;sec+=ds;if(ds>0)days[d]=1});
    var plans=(typeof DATA!=='undefined'&&DATA&&Array.isArray(DATA.plans))?DATA.plans:[];
    plans.forEach(function(p){if(!p)return;var d=String(p.date||'').slice(0,10);if(d<from||d>to)return;if(Array.isArray(p.items))p.items.forEach(function(it){if(!it)return;total++;if(it.done){done++;days[d]=1}})});
    var mins=Math.round(sec/60),h=Math.floor(mins/60),m=mins%60;
    return {from:from,to:to,hours:h,mins:m,done:done,total:total,days:Object.keys(days).length,hasAny:mins>0||total>0};
  }
  function renderWeekly(){
    var box=$('rvaWeekly');if(!box)return;
    var w=weekStats();
    var dur=w.hours>0?(w.hours+'<small>h</small> '+w.mins+'<small>m</small>'):(w.mins+'<small>m</small>');
    var note=w.hasAny?'目标不是每天满勤，保持节奏比一次学很久更有用。':'本周还没有学习记录，去计划里排一件小事开始。';
    box.innerHTML='<div class="rvp-panel-head"><div><h2 class="rvp-panel-title">本周投入</h2><p class="rvp-panel-sub">'+esc(md(w.from))+' 至 '+esc(md(w.to))+' · 只读计时与计划完成</p></div><span class="rvp-chip rvp-chip-neutral">本周</span></div>'
      +'<div class="rvp-week-stats">'
      +'<div class="rvp-week-stat"><b>'+dur+'</b><span>学习时长</span></div>'
      +'<div class="rvp-week-stat"><b>'+w.done+'<small>/'+w.total+'</small></b><span>完成任务</span></div>'
      +'<div class="rvp-week-stat"><b>'+w.days+'<small>天</small></b><span>活跃天数</span></div>'
      +'</div><p class="rvp-week-note">'+note+'</p>';
  }
  function renderRecent(items){
    var box=$('rvaRecentList');if(!box)return;
    var recent=(items||[]).slice(0,3);
    if(!recent.length){box.innerHTML='<div class="rvp-recent-empty">还没有录入记录</div>';return}
    box.innerHTML=recent.map(function(r){
      var dk=displayKind(r);
      return '<button class="rvp-recent-row" type="button" data-rv-record="'+esc(r.id)+'" data-kind="'+esc(r.kind)+'">'
        +'<span class="rvp-recent-date">'+esc(md(r.date))+'</span>'
        +'<span class="rvp-tag '+kindClass(dk)+'">'+esc(kindLabel(dk))+'</span>'
        +'<span class="rvp-recent-title">'+esc(recordTitle(r))+'</span>'
        +'<span class="rvp-recent-score">'+esc(r.main)+'<small>'+esc(r.mainLabel)+'</small></span>'
        +'</button>';
    }).join('');
  }
  function renderHome(){
    var list=scores(),items=recItems();
    renderWeekly();
    renderRecent(items);
    var ins=$('rvaInsight');
    if(!list.length){
      ins.hidden=true;ins.innerHTML='';
      if(items.length){
        $('rv2Summary').innerHTML='<div class="rvp-no-whole"><span class="rvp-empty-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19V5M4 19h16"/><path d="M7 15l4-4 3 2 5-6"/></svg></span><b>还没有整卷成绩</b><p>已录入 '+items.length+' 条分项/口语记录，可以先去看分项趋势，或补一套整卷成绩。</p><div class="rvp-no-whole-actions"><button class="rvp-btn rvp-btn-primary" type="button" data-rv2-add>录入整卷成绩</button><button class="rvp-btn rvp-btn-secondary" type="button" data-go="records">查看记录</button><button class="rvp-btn rvp-btn-secondary" type="button" data-go="trend">看分项趋势</button></div></div>';
      }else{
        $('rv2Summary').innerHTML='<div class="rvp-empty"><span class="rvp-empty-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19V5M4 19h16"/><path d="M7 15l4-4 3 2 5-6"/></svg></span><b>还没有成绩</b><p>录入一次真题或模考，之后这里会显示四科与目标差。</p><button class="rvp-btn rvp-btn-primary" type="button" data-rv2-add>录入成绩</button></div>';
      }
      return;
    }
    ins.hidden=false;
    var last=list[list.length-1],prev=list[list.length-2],lo=overall(last),t=targets(),to=tgt(t.overall);
    var diff=to==null?null:lo-to;
    var delta=prev?lo-overall(prev):null;
    var targetChip=to==null?'<span class="rvp-chip rvp-chip-neutral">目标未设</span>':(diff>=0?'<span class="rvp-chip rvp-chip-ok">目标 '+fmt(to)+' · 已达标</span>':'<span class="rvp-chip rvp-chip-warn">目标 '+fmt(to)+' · 差 '+fmt(-diff)+'</span>');
    var deltaChip=delta==null?'<span class="rvp-chip rvp-chip-neutral">首次记录</span>':(delta>0?'<span class="rvp-chip rvp-chip-ok">较上次 +'+fmt(delta)+'</span>':delta<0?'<span class="rvp-chip rvp-chip-warn">较上次 '+fmt(delta)+'</span>':'<span class="rvp-chip rvp-chip-neutral">较上次 持平</span>');
    var weak=[];
    SUBS.forEach(function(s){
      var v=num(last[s.k]);if(v==null)v=0;var tg=tgt(t[s.k]);
      if(tg!=null&&v<tg)weak.push({k:s.k,n:s.n,gap:tg-v});
    });
    weak.sort(function(a,b){return b.gap-a.gap});
    var priority=weak.length?weak[0].k:null;
    var cards=SUBS.map(function(s){
      var v=num(last[s.k]);if(v==null)v=0;var tg=tgt(t[s.k]),isWeak=tg!=null&&v<tg;
      var pct=Math.max(0,Math.min(100,v/9*100));
      var mark=tg==null?'':Math.min(100,tg/9*100);
      var foot= tg==null?'目标未设':(isWeak?'目标 '+fmt(tg)+' · 差 '+fmt(tg-v)+' 分':'目标 '+fmt(tg)+' · 已达标');
      return '<button class="rvp-subj-card'+(isWeak?' is-weak':'')+'" type="button" data-rv-goto-subject="'+s.k+'" data-subject-card="'+s.k+'">'
        +'<div class="rvp-subj-top"><span class="rvp-subj-name">'+s.n+'</span>'+(s.k===priority?'<span class="rvp-subj-badge">优先补</span>':'')+'</div>'
        +'<div class="rvp-subj-score"><b>'+fmt(v)+'</b><small>/ 9</small></div>'
        +'<div class="rvp-subj-bar"><i style="width:'+pct+'%"></i>'+(mark!==''?'<em style="left:'+mark+'%"></em>':'')+'</div>'
        +'<div class="rvp-subj-foot">'+foot+'</div>'
        +'</button>';
    }).join('');
    $('rv2Summary').innerHTML='<div class="rvp-latest-top">'
      +'<div><div class="rvp-kicker">最近一次 · '+esc(md(last.date))+'</div>'
      +'<div class="rvp-latest-score"><b id="rvxNumAll">'+fmt(lo)+'</b><small>/ 9</small></div>'
      +'<div class="rvp-latest-meta">'+esc(last.note||'整卷模考')+'</div>'
      +'<div class="rvp-latest-target" id="rvxSubAll">'+targetChip+deltaChip+'</div></div>'
      +'<div class="rvp-latest-side"><b>四科诊断</b>'+SUBS.map(function(s){return s.n+' '+fmt(num(last[s.k]))}).join(' · ')+'</div>'
      +'</div><div class="rvp-subject-grid">'+cards+'</div>';

    var anyTg=false,allTg=true;
    SUBS.forEach(function(s){if(tgt(t[s.k])!=null)anyTg=true;else allTg=false});
    if(!anyTg&&to==null){
      ins.innerHTML='<span class="rvp-insight-ic">'+icon('warn')+'</span><div class="rvp-insight-main"><b>先设四科目标，后面就能直接看差距</b><span>设置目标分后，总览会标出最弱科和下一步动作。</span></div><button class="rvp-btn rvp-btn-primary" type="button" data-rv-jump="settings">去设目标</button>';
    }else if(weak.length){
      var w=weak[0];
      var spread=weak.filter(function(x){return Math.abs(x.gap-w.gap)<0.01}).map(function(x){return x.n});
      var text=(spread.length>1?spread.join('、')+'各差 '+fmt(w.gap)+' 分，先补'+w.n:w.n+'还差 '+fmt(w.gap)+' 分，先补这一科');
      ins.innerHTML='<span class="rvp-insight-ic">'+icon('warn')+'</span><div class="rvp-insight-main"><b>'+esc(text)+'</b><span>下一步只做一件事：按建议去练最弱科，练完回来补录一次成绩。</span></div><button class="rvp-btn rvp-btn-primary" type="button" data-rv-jump="'+w.k+'">去练'+w.n+' →</button>';
    }else if(!allTg){
      ins.innerHTML='<span class="rvp-insight-ic">'+icon('warn')+'</span><div class="rvp-insight-main"><b>目标还没设全，补齐就能看每科差距</b><span>四科目标都填上，总览会直接标出最需要补的一科。</span></div><button class="rvp-btn rvp-btn-primary" type="button" data-rv-jump="settings">去设目标</button>';
    }else if(to!=null&&lo<to){
      ins.innerHTML='<span class="rvp-insight-ic">'+icon('warn')+'</span><div class="rvp-insight-main"><b>总分还差 '+fmt(to-lo)+' 分，继续冲一冲</b><span>四科都在目标附近，优先补最弱科最容易提总分。</span></div><button class="rvp-btn rvp-btn-primary" type="button" data-rv-jump="bank">继续练习</button>';
    }else{
      ins.innerHTML='<span class="rvp-insight-ic is-ok">'+icon('ok')+'</span><div class="rvp-insight-main"><b>四科都已达到目标</b><span>保持节奏，下次整套模考看看稳定性。</span></div><button class="rvp-btn rvp-btn-secondary" type="button" data-go="trend">看趋势详情 →</button>';
    }
  }

  function subjectPoints(subject){
    var per={};
    scores().forEach(function(r){
      var v=subject==='overall'?overall(r):num(r[subject]);
      if(v!=null)per[r.date]={date:r.date,value:v};
    });
    if(subject!=='overall'){
      mockRecords().forEach(function(r){
        if(!r||!r.date)return;
        var v=null;
        if(subject==='speaking'&&isSpeaking(r))v=num(r.overall);
        if(subject!=='speaking'&&subject===r.type&&!isSpeaking(r)&&Array.isArray(r.parts)){
          var score=0,weight=0,c=0,total=0;
          r.parts.forEach(function(p){
            if(num(p.score)!=null){var w=num(p.weight);score+=num(p.score)*(w==null?1:w);weight+=(w==null?1:w)}
            c+=Number(p.correct)||0;total+=Number(p.total)||0;
          });
          if(weight)v=Math.round(score/weight*2)/2;
          else if(num(r.overall)!=null)v=num(r.overall);
          else if(total&&typeof estimateBand==='function')v=estimateBand(r.type,c,total);
        }
        var d=String(r.date).slice(0,10);
        if(v!=null&&d)per[d]={date:d,value:v};
      });
    }
    return Object.keys(per).sort().map(function(d){return per[d]});
  }
  function countPoints(subject){
    var cp=dayRecords()[subject]||{};
    return Object.keys(cp).sort().map(function(d){return {date:d,value:cp[d].c,total:cp[d].t}});
  }
  function targetCount(subject){
    if(typeof BAND_TABLE==='undefined'||!BAND_TABLE[subject])return null;
    var t=tgt(targets()[subject]);if(t==null)return null;
    var cp=dayRecords()[subject]||{},maxT=0;
    Object.keys(cp).forEach(function(d){if(cp[d].t>maxT)maxT=cp[d].t});
    if(!maxT)return null;
    for(var i=0;i<BAND_TABLE[subject].length;i++)if(BAND_TABLE[subject][i][1]===t)return Math.round(BAND_TABLE[subject][i][0]/40*maxT);
    return null;
  }

  function filterTrendRange(pts){
    if(state.trendRange==='30d'){var from=dayOffset(-30);return pts.filter(function(p){return String(p.date||'').slice(0,10)>=from})}
    if(state.trendRange==='10')return pts.slice(-10);
    return pts;
  }
  function sparkSvg(vals){
    if(!vals.length)return '';
    var w=100,h=28,pad=2,min=Math.min.apply(null,vals),max=Math.max.apply(null,vals);
    if(max-min<0.01){max+=0.5;min-=0.5}
    var pts=vals.map(function(v,i){
      var x=vals.length===1?w/2:pad+(w-pad*2)*i/(vals.length-1);
      var y=pad+(h-pad*2)*(1-(v-min)/(max-min));
      return x.toFixed(1)+','+y.toFixed(1);
    }).join(' ');
    var last=vals[vals.length-1],lx=vals.length===1?w/2:w-pad,ly=pad+(h-pad*2)*(1-(last-min)/(max-min));
    return '<svg viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><polyline points="'+pts+'" fill="none" style="stroke:var(--primary)" stroke-width="1.8" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/><circle cx="'+lx.toFixed(1)+'" cy="'+ly.toFixed(1)+'" r="2.3" style="fill:var(--primary)"/></svg>';
  }
  function renderCompare(){
    var box=$('rvaCompareGrid');if(!box)return;
    var maxN=0,html=SUBS.map(function(s){
      var pts=subjectPoints(s.k),vals=pts.map(function(p){return p.value});
      maxN=Math.max(maxN,vals.length);
      if(!vals.length){
        return '<button class="rvp-mini-card'+(state.subject===s.k?' active':'')+'" type="button" data-rv-goto-subject="'+s.k+'"><div class="rvp-mini-top"><span class="rvp-mini-name">'+s.n+'</span><span class="rvp-mini-delta flat">—</span></div><div class="rvp-mini-score"><b>—</b><small>/ 9</small></div><div class="rvp-mini-spark"></div><div class="rvp-mini-foot">还没有记录</div></button>';
      }
      var last=vals[vals.length-1],prev=vals[vals.length-2],delta=prev==null?null:last-prev;
      var tg=tgt(targets()[s.k]),dcls=delta==null?'flat':(delta>0?'up':delta<0?'down':'flat');
      var dtext=delta==null?'—':(Math.abs(delta)<0.001?'持平':signed(delta));
      var foot=tg==null?'目标未设':(last>=tg?'目标 '+fmt(tg)+' · 已达标':'目标 '+fmt(tg)+' · 差 '+fmt(tg-last));
      var footCls=tg==null?'':(last>=tg?'ok':'warn');
      return '<button class="rvp-mini-card'+(state.subject===s.k?' active':'')+'" type="button" data-rv-goto-subject="'+s.k+'">'
        +'<div class="rvp-mini-top"><span class="rvp-mini-name">'+s.n+'</span><span class="rvp-mini-delta '+dcls+'">'+dtext+'</span></div>'
        +'<div class="rvp-mini-score"><b>'+fmt(last)+'</b><small>/ 9</small></div>'
        +'<div class="rvp-mini-spark">'+sparkSvg(vals.slice(-6))+'</div>'
        +'<div class="rvp-mini-foot '+footCls+'">'+foot+'</div></button>';
    }).join('');
    box.innerHTML=html;
    var countEl=$('rvaCompareCount');if(countEl)countEl.textContent='近 '+Math.max(1,Math.min(6,maxN||6))+' 次';
  }
  function renderTrendInsight(){
    var box=$('rvaTrendInsight');if(!box)return;
    var diffs={},flats=[];
    SUBS.forEach(function(s){
      var vals=subjectPoints(s.k).map(function(p){return p.value});
      diffs[s.k]=vals.length>1?vals[vals.length-1]-vals[0]:0;
      if(vals.length>1&&Math.abs(diffs[s.k])<0.001)flats.push(s.n);
    });
    var op=subjectPoints('overall').map(function(p){return p.value});
    if(op.length<2){box.innerHTML='';return}
    var best=SUBS.slice().sort(function(a,b){return diffs[b.k]-diffs[a.k]})[0];
    var overallChg=op[op.length-1]-op[0];
    var bestChg=diffs[best.k];
    var verb=bestChg>0?'进步最大':'变化最大';
    var text='近 '+op.length+' 次总分从 '+fmt(op[0])+' 到 '+fmt(op[op.length-1])+'（'+signed(overallChg)+'）；'+best.n+verb+' '+signed(bestChg)+(flats.length?'；'+flats.join('、')+'持平':'')+'。';
    box.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.5.4.8 1 .8 1.7h6.4c0-.7.3-1.3.8-1.7A7 7 0 0 0 12 2z"/></svg><span>'+esc(text)+'</span>';
  }
  function renderTrend(){
    var sub=state.subject;
    if(state.metric==='count'&&sub!=='listening'&&sub!=='reading')state.metric='score';
    var allPts=state.metric==='count'?countPoints(sub):subjectPoints(sub);
    var pts=filterTrendRange(allPts),has=pts.length>0,canChart=pts.length>=2;
    $$('#rvxTrendChips button').forEach(function(b){b.classList.toggle('active',b.dataset.k===sub)});
    $$('#rvxTrendView button').forEach(function(b){
      b.classList.toggle('active',b.dataset.view===state.metric);
      b.disabled=b.dataset.view==='count'&&sub!=='listening'&&sub!=='reading';
    });
    var rangeSel=$('rvxTrendRange');if(rangeSel)rangeSel.value=state.trendRange;
    var cv=$('rv2TrendCanvas'),empty=$('rvaTrendEmpty');
    if(empty){
      empty.hidden=canChart;
      if(!canChart){
        var eb=empty.querySelector('b'),ep=empty.querySelector('p');
        if(eb)eb.textContent=has?'再录一次成绩就有趋势线':'还没有趋势数据';
        if(ep)ep.textContent=has?'当前只有 1 个数据点，再录一次同科目成绩就能连成趋势。':'先录入成绩，之后这里会显示变化。';
        var ebtn=empty.querySelector('[data-rv2-add]');if(ebtn)ebtn.hidden=!has;
      }
    }
    if(cv)cv.style.visibility=canChart?'visible':'hidden';
    var name=subjectName(sub),isCount=state.metric==='count',unit=isCount?' 题':'';
    var target=isCount?null:tgt(targets()[sub]);
    var vals=pts.map(function(p){return p.value});
    var firstV=vals.length?vals[0]:null,lastV=vals.length?vals[vals.length-1]:null;
    var delta=vals.length>1?lastV-firstV:null;
    var maxV=vals.length?Math.max.apply(null,vals):null,minV=vals.length?Math.min.apply(null,vals):null;
    var avg=vals.length?vals.reduce(function(a,b){return a+b},0)/vals.length:null;
    var dcls=delta==null?'flat':(delta>0?'up':delta<0?'down':'flat');
    var dtext=delta==null?'—':signedPoint(delta,isCount);
    var summary=$('rvaTrendSummary');
    if(vals.length){
      summary.hidden=false;
      var items=[
        {k:'区间变化',v:dtext,s:fmtPoint(firstV,isCount)+' → '+fmtPoint(lastV,isCount)+unit,cls:dcls},
        {k:'最高 / 最低',v:fmtPoint(maxV,isCount)+' / '+fmtPoint(minV,isCount),s:'共 '+pts.length+' 次',cls:''},
        {k:'平均',v:(avg==null?'—':(Math.round(avg*10)/10).toFixed(1))+unit,s:'区间平均',cls:''},
        {k:'目标达成',v:target==null?(isCount?'按分数看':'未设'):(lastV>=target?'已达标':'差 '+fmt(target-lastV)+unit),s:target==null?'':( '目标 '+fmt(target)+unit),cls:target==null?'':(lastV>=target?'up':'warn')}
      ];
      summary.innerHTML=items.map(function(x){return '<div class="rvp-panel rvp-trend-stat"><div class="k">'+x.k+'</div><div class="v '+(x.cls||'')+'">'+x.v+'</div><div class="s">'+x.s+'</div></div>'}).join('');
    }else{
      summary.hidden=true;summary.innerHTML='';
    }
    $('rvaChartTitle').textContent=name+(isCount?' · 对题数走势':'走势');
    $('rvaChartSub').textContent=pts.length?(md(pts[0].date)+' 至 '+md(pts[pts.length-1].date)+' · 共 '+pts.length+' 个点'):'还没有数据';
    $('rvaChartTargetChip').textContent=target==null?'目标未设':'目标 '+fmt(target);
    $('rv2RangeText').textContent=pts.length?(name+' · '+md(pts[0].date)+' 至 '+md(pts[pts.length-1].date)):name;
    $('rv2GoalText').textContent=target==null?'':('目标 '+fmt(target));
    if(canChart){
      drawChart(cv,{points:pts,target:target,metric:state.metric,compact:false,tip:$('rvaTrendTip')});
    }else if(cv){
      try{var ctx=cv.getContext('2d');if(ctx)ctx.clearRect(0,0,cv.width,cv.height)}catch(e){}
    }
    renderCompare();
    renderTrendInsight();
  }

  function drawChart(canvas,opt){
    var wrap=canvas.parentElement,cs=getComputedStyle(wrap);
    var w=Math.max(120,wrap.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight));
    var h=Math.max(80,wrap.clientHeight-parseFloat(cs.paddingTop)-parseFloat(cs.paddingBottom));
    var dpr=window.devicePixelRatio||1;
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);canvas.style.width=w+'px';canvas.style.height=h+'px';
    var ctx=canvas.getContext('2d');var C=chartColors();ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    var compact=!!opt.compact,points=opt.points,metric=opt.metric||'score',showY=!compact||h>=260;
    var padL=showY?34:10,padR=compact?12:18,padT=compact?14:18,padB=compact?25:30;
    var values=points.map(function(p){return Number(p.value)}),minY,maxY;
    if(metric==='count'){minY=0;maxY=Math.max.apply(null,values);maxY=Math.max(10,Math.ceil(maxY/5)*5)}
    else{
      var lo=Math.min.apply(null,values),hi=Math.max.apply(null,values);
      minY=Math.max(0,Math.floor((lo-.5)*2)/2);maxY=Math.min(9,Math.ceil((hi+.5)*2)/2);
      if(opt.target!=null){minY=Math.min(minY,Math.max(0,opt.target-.5));maxY=Math.max(maxY,Math.min(9,opt.target+.5))}
      if(maxY-minY<1.5){var mid=(minY+maxY)/2;minY=Math.max(0,mid-.75);maxY=Math.min(9,mid+.75)}
    }
    var plotW=w-padL-padR,plotH=h-padT-padB;
    var X=function(i){return padL+(points.length===1?plotW/2:plotW*i/(points.length-1))};
    var Y=function(v){return padT+plotH*(1-(v-minY)/(maxY-minY))};
    ctx.lineWidth=1;
    var grid=[];
    if(metric==='count'){for(var g=0;g<=maxY+0.001;g+=maxY<=20?5:10)grid.push(g)}
    else if(maxY-minY>=6)grid=[0,3,6,9];
    else for(var gv=Math.ceil(minY*2)/2;gv<=maxY+0.001;gv+=.5)grid.push(Math.round(gv*2)/2);
    grid.forEach(function(v){
      var yy=Y(v);ctx.strokeStyle=C.lineSoft;ctx.beginPath();ctx.moveTo(padL,yy);ctx.lineTo(w-padR,yy);ctx.stroke();
      if(showY){ctx.fillStyle=C.muted;ctx.font='9.5px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif';ctx.textAlign='right';ctx.textBaseline='middle';ctx.fillText(v%1===0?String(v):fmt(v),padL-8,yy)}
    });
    if(opt.target!=null){
      var ty=Y(opt.target);ctx.save();ctx.setLineDash([4,4]);ctx.strokeStyle=withAlpha(C.tealD,.55);ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(padL,ty);ctx.lineTo(w-padR,ty);ctx.stroke();ctx.restore();
      if(!compact){
        ctx.save();ctx.setLineDash([4,4]);ctx.strokeStyle=withAlpha(C.tealD,.55);ctx.beginPath();ctx.moveTo(padL,padT+4);ctx.lineTo(padL+16,padT+4);ctx.stroke();ctx.restore();
        ctx.fillStyle=C.muted;ctx.font='9.5px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif';ctx.textAlign='left';ctx.textBaseline='middle';ctx.fillText('目标 '+fmt(opt.target),padL+22,padT+4);
      }
    }
    var grad=ctx.createLinearGradient(0,padT,0,h-padB);grad.addColorStop(0,withAlpha(C.teal,.12));grad.addColorStop(1,withAlpha(C.teal,0));
    ctx.beginPath();points.forEach(function(p,i){var xx=X(i),yy=Y(p.value);if(i===0)ctx.moveTo(xx,yy);else ctx.lineTo(xx,yy)});
    ctx.lineTo(X(points.length-1),h-padB);ctx.lineTo(X(0),h-padB);ctx.closePath();ctx.fillStyle=grad;ctx.fill();
    ctx.beginPath();points.forEach(function(p,i){var xx=X(i),yy=Y(p.value);if(i===0)ctx.moveTo(xx,yy);else ctx.lineTo(xx,yy)});
    ctx.strokeStyle=C.teal;ctx.lineWidth=2.2;ctx.lineJoin='round';ctx.lineCap='round';ctx.stroke();
    var step=points.length>8?2:1;
    points.forEach(function(p,i){
      var xx=X(i),yy=Y(p.value),last=i===points.length-1;
      ctx.beginPath();ctx.arc(xx,yy,last?4:3.2,0,Math.PI*2);ctx.fillStyle=last?C.teal:C.surface;ctx.fill();ctx.strokeStyle=C.teal;ctx.lineWidth=1.8;ctx.stroke();
      if(!compact&&(i%step===0||last)){
        ctx.fillStyle=C.muted;ctx.font='9.5px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif';ctx.textBaseline='top';
        ctx.textAlign=i===0?'left':(last?'right':'center');
        ctx.fillText(md(p.date),i===0?padL:(last?w-padR:xx),h-padB+7);
      }
    });
    if(!compact){
      var lp=points[points.length-1];
      ctx.fillStyle=C.ink;ctx.font='700 11px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif';ctx.textAlign='right';ctx.textBaseline='bottom';
      ctx.fillText(metric==='count'?String(lp.value):fmt(lp.value),X(points.length-1),Math.max(padT+10,Y(lp.value)-7));
    }
    canvas._pts=points.map(function(p,i){return {x:X(i),y:Y(p.value),d:p.date,v:p.value}});
    canvas._metric=metric;
    if(opt.tip)bindTip(canvas,opt.tip);
  }
  function bindTip(canvas,tip){
    if(canvas._tipBound)return;canvas._tipBound=true;
    canvas.addEventListener('mousemove',function(e){
      var pts=canvas._pts||[],r=canvas.getBoundingClientRect(),mx=e.clientX-r.left,best=null,bd=1e9;
      pts.forEach(function(p){var d=Math.abs(p.x-mx);if(d<bd){bd=d;best=p}});
      if(!best||bd>28){tip.classList.remove('on');return}
      tip.textContent=md(best.d)+' · '+(canvas._metric==='count'?best.v:fmt(best.v));
      tip.style.left=best.x+'px';tip.style.top=(best.y-8)+'px';tip.classList.add('on');
    });
    canvas.addEventListener('mouseleave',function(){tip.classList.remove('on')});
  }

  function renderRecords(){
    var all=recItems();
    var list=all.filter(function(r){return state.recType==='all'||displayKind(r)===state.recType});
    if(state.recRange==='10d'||state.recRange==='30d'){
      var from=dayOffset(state.recRange==='10d'?-10:-30);
      list=list.filter(function(r){return String(r.date||'').slice(0,10)>=from});
    }
    $$('#recAllChips button').forEach(function(b){b.classList.toggle('active',b.dataset.k===state.recType)});
    var sel=$('recordFilter');if(sel)sel.value=state.recRange;
    var latest=all[0];
    $('rvaRecSummary').innerHTML='<span>共 '+list.length+' 条'+(list.length!==all.length?' · 已筛选（全部 '+all.length+' 条）':'')+' · 最近录入 '+(latest?esc(md(latest.date)):'—')+'</span><span>按时间倒序 · 点击查看详情</span>';
    var box=$('recAll'),empty=$('rvaRecEmpty');
    if(!list.length){
      box.innerHTML='';empty.hidden=false;
      var addBtn=$('rvaRecEmptyAdd'),clearBtn=$('rvaRecClear'),title=$('rvaRecEmptyTitle'),text=$('rvaRecEmptyText');
      if(!all.length){
        if(title)title.textContent='还没有记录';
        if(text)text.textContent='整卷、分项和口语模考都会汇总到这里，按日期排列。';
        if(addBtn)addBtn.hidden=false;if(clearBtn)clearBtn.hidden=true;
      }else{
        if(title)title.textContent='这一栏还没有记录';
        if(text)text.textContent='换个类型或时间范围看看。';
        if(addBtn)addBtn.hidden=true;if(clearBtn)clearBtn.hidden=false;
      }
      return;
    }
    empty.hidden=true;
    var groups={},order=[];
    list.forEach(function(r){var mk=String(r.date||'').slice(0,7)||'未知';if(!groups[mk]){groups[mk]=[];order.push(mk)}groups[mk].push(r)});
    order.sort(function(a,b){return b.localeCompare(a)});
    box.innerHTML=order.map(function(mk){
      var arr=groups[mk];
      var title=mk!=='未知'?(mk.slice(0,4)+' 年 '+parseInt(mk.slice(5,7),10)+' 月'):'未知日期';
      return '<section class="rvp-panel rvp-rec-group"><div class="rvp-rec-month"><b>'+esc(title)+'</b><span>'+arr.length+' 条</span></div>'
        +arr.map(function(r){
          var dk=displayKind(r);
          return '<button class="rvp-rec-row" type="button" data-rv-record="'+esc(r.id)+'" data-kind="'+esc(r.kind)+'">'
            +'<span class="rvp-rec-date">'+esc(md(r.date))+'</span>'
            +'<span class="rvp-tag '+kindClass(dk)+'">'+esc(kindLabel(dk))+'</span>'
            +'<span class="rvp-rec-main"><span class="rvp-rec-title">'+esc(recordTitle(r))+'</span><span class="rvp-rec-sub">'+esc(recordSub(r))+'</span></span>'
            +'<span class="rvp-rec-score">'+esc(r.main)+'<small>'+esc(r.mainLabel)+'</small></span>'
            +'<span class="rvp-rec-arrow">›</span>'
            +'</button>';
        }).join('')+'</section>';
    }).join('');
  }

  function show(pane,opt){
    if(!TABS.some(function(t){return t.id===pane}))pane='home';
    state.pane=pane;
    $$('.hub-main [data-rv-pane]').forEach(function(p){p.hidden=p.dataset.rvPane!==pane});
    $$('[data-rv-tab]').forEach(function(b){
      var on=b.dataset.rvTab===pane;b.classList.toggle('on',on);b.setAttribute('aria-selected',on?'true':'false');
    });
    if(pane==='home')renderHome();else if(pane==='trend')renderTrend();else renderRecords();
    var main=document.querySelector('#reviewMain .hub-main');if(main)main.scrollTop=0;window.scrollTo(0,0);
    if(!(opt&&opt.silent)){try{history.replaceState(null,'','#rv='+pane)}catch(e){}}
  }
  function renderAll(){renderNav();show(state.pane,{silent:true})}

  function openDetail(id,kind){
    var raw=null,t=targets();
    if(kind==='whole')raw=(DATA.scores||[]).filter(function(x){return String(x.id)===String(id)})[0];
    else raw=mockRecords().filter(function(x){return String(x.id)===String(id)})[0];
    if(!raw)return;
    var body=$('rv2DetailBody');
    if(kind==='whole'){
      var total=overall(raw);
      body.innerHTML='<div class="rva-detail-score"><b>'+fmt(total)+'</b><span>总分 / 9</span></div>'
        +'<div class="rva-detail-sub">'+SUBS.map(function(s){
          var v=num(raw[s.k]),tg=tgt(t[s.k]),weak=tg!=null&&v<tg;
          return '<div class="'+(weak?'is-weak':'')+'"><span>'+s.n+'</span><b>'+fmt(v)+'</b><small>'+(tg==null?'目标未设':'目标 '+fmt(tg))+'</small></div>';
        }).join('')+'</div><div class="rva-detail-meta">'+esc(raw.date)+(raw.note?' · '+esc(raw.note):'')+'</div>';
    }else{
      var title=raw.note||(raw.type&&typeof MOCK_TYPES!=='undefined'&&MOCK_TYPES[raw.type]?MOCK_TYPES[raw.type].name:'练习记录');
      var score=recItems().filter(function(x){return String(x.id)===String(id)})[0];
      body.innerHTML='<div class="rva-detail-score"><b>'+fmt(score?score.main:raw.overall)+'</b><span>'+(score?score.mainLabel:'分数')+'</span></div>'
        +'<div class="rva-detail-meta">'+esc(raw.date)+'<br>'+esc(title)+'</div>';
    }
    body.insertAdjacentHTML('beforeend','<div class="rva-detail-del"><button type="button" data-rv-delete="'+esc(id)+'" data-kind="'+esc(kind)+'">删除这条记录</button></div>');
    var d=$('rv2DetailDialog');if(d&&!d.open)d.showModal();
  }
  function deleteRecord(id,kind){
    /* 11-18 她报「删除这条记录点了没反应」：旧写法去 #rvLegacy（hidden）里找对应按钮再 .click()，
       但详情里的「模考自动记录」是 mock 类型，#mockHistoryList 没渲染出对应按钮 → orig 为 null，啥也不做。
       改为直接改 DATA + hubSave + 重绘，不依赖隐藏 DOM（日期/确认文案按类型给）。 */
    if(id==null)return;
    var list=(kind==='whole'&&typeof DATA!=='undefined'&&DATA)?DATA.scores:DATA.mockRecords;
    if(!Array.isArray(list))return;
    var rec=list.filter(function(x){return x&&String(x.id)===String(id)})[0];
    if(!rec)return;
    var label=(kind==='whole'?String(rec.date||''):String(rec.date||'')+' 的记录');
    if(!confirm('确定删除'+label+'？此操作不可恢复。'))return;
    if(kind==='whole')DATA.scores=list.filter(function(x){return String(x.id)!==String(id)});
    else DATA.mockRecords=list.filter(function(x){return String(x.id)!==String(id)});
    DATA.deletedIds=DATA.deletedIds||[];
    if(!DATA.deletedIds.some(function(x){return String(x)===String(id)}))DATA.deletedIds.push(id);
    try{if(typeof hubSave==='function')hubSave()}catch(e){}
    var d=$('rv2DetailDialog');if(d&&d.open)d.close();
    renderAll();
    try{if(typeof repaintReview==='function')repaintReview()}catch(e){}
  }
  function openAdd(){
    var d=$('rv2AddDialog');if(!d)return;
    addCounts={whole:scores().length,part:mockRecords().length};
    var dt=$('scoreDate');if(dt&&!dt.value)dt.value=today();
    var dm=$('mkDate');if(dm&&!dm.value)dm.value=today();
    if(!d.open)d.showModal();
  }
  function onSaveClick(e){
    var btn=e.target&&e.target.closest?e.target.closest('#addScore,#mkAdd'):null;
    if(!btn||btn.disabled)return;
    var whole=btn.id==='addScore',before=whole?addCounts.whole:addCounts.part;
    setTimeout(function(){
      var after=whole?scores().length:mockRecords().length;
      if(before!=null&&after>before){
        var d=$('rv2AddDialog');if(d&&d.open)d.close();
        renderAll();
      }
    },50);
  }

  function todayItems(){
    try{
      if(typeof DATA==='undefined'||!DATA||!Array.isArray(DATA.plans))return [];
      var k=typeof todayKey==='function'?todayKey():today();
      for(var i=0;i<DATA.plans.length;i++)if(DATA.plans[i]&&DATA.plans[i].date===k)return Array.isArray(DATA.plans[i].items)?DATA.plans[i].items:[];
    }catch(e){}
    return [];
  }
  function taskMeta(it){
    var out=[],min=Number(it&&it.min),text=String(it&&it.text||''),m=text.match(/(\d+(?:\.\d+)?)\s*分钟/);
    if(!min&&m)min=parseFloat(m[1]);if(min)out.push(Math.round(min)+' 分钟');
    var labels={listening:'听力',reading:'阅读',writing:'写作',speaking:'口语',mix:'综合'};
    if(it&&labels[it.module])out.push(labels[it.module]);
    return out.join(' · ');
  }
  function renderTasks(force){
    var box=$('hubTdList');if(!box)return;
    if(!force&&box.children.length)return;
    fallbackTasks=true;
    var items=todayItems().filter(Boolean),done=items.filter(function(x){return x.done}),sorted=items.filter(function(x){return !x.done}).concat(done);
    box.innerHTML=sorted.map(function(it){
      var meta=taskMeta(it);
      return '<button class="hub-task'+(it.done?' done':'')+'" type="button" data-hub-todo="'+esc(it.id)+'" aria-pressed="'+(it.done?'true':'false')+'"><span class="hub-tick" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg></span><span class="hub-tx"><b>'+esc(it.text||'')+'</b>'+(meta?'<small>'+esc(meta)+'</small>':'')+'</span></button>';
    }).join('');
    var cnt=$('hubTdCount');if(cnt){cnt.textContent=done.length+'/'+items.length;cnt.hidden=!items.length}
    var empty=$('hubTdEmpty');if(empty)empty.hidden=!!items.length;
  }
  function toggleTask(id){
    var arr=todayItems();
    for(var i=0;i<arr.length;i++)if(arr[i]&&String(arr[i].id)===String(id)){
      arr[i].done=!arr[i].done;arr[i].updatedAt=Date.now();
      try{if(typeof hubSave==='function')hubSave()}catch(e){}
      renderTasks(true);
      try{document.dispatchEvent(new CustomEvent('hub:plan-toggled',{detail:{id:id}}))}catch(e){}
      return;
    }
  }

  function onClick(e){
    var t=e.target;if(!t||!t.closest)return;
    var tab=t.closest('[data-rv-tab]');
    if(tab){e.preventDefault();show(tab.dataset.rvTab);return}
    var go=t.closest('[data-go]');
    if(go){e.preventDefault();show(go.dataset.go);return}
    var gotoSub=t.closest('[data-rv-goto-subject]');
    if(gotoSub){
      e.preventDefault();state.subject=gotoSub.dataset.rvGotoSubject;
      if(state.metric==='count'&&state.subject!=='listening'&&state.subject!=='reading')state.metric='score';
      show('trend');return;
    }
    var jump=t.closest('[data-rv-jump]');
    if(jump){
      e.preventDefault();var k=jump.dataset.rvJump;
      var map={listening:'bank.html?ch=listening',reading:'bank.html?ch=reading',writing:'writing.html',speaking:'speaking.html',settings:'settings.html?pane=targets',bank:'bank.html'};
      if(map[k])location.href=map[k];return;
    }
    var add=t.closest('[data-rv2-add]');
    if(add){e.preventDefault();openAdd();return}
    var kind=t.closest('.rv2-kind [data-kind]');
    if(kind){
      e.preventDefault();$$('.rv2-kind button').forEach(function(b){b.classList.toggle('active',b===kind)});
      var w=$('scAddWrap'),p=$('mkAddWrap');if(w)w.hidden=kind.dataset.kind!=='whole';if(p)p.hidden=kind.dataset.kind!=='part';return;
    }
    if(t.closest('[data-close-detail]')){e.preventDefault();var dd=$('rv2DetailDialog');if(dd&&dd.open)dd.close();return}
    var del=t.closest('[data-rv-delete]');
    if(del){e.preventDefault();deleteRecord(del.dataset.rvDelete,del.dataset.kind);return}
    var rec=t.closest('[data-rv-record]');
    if(rec){e.preventDefault();openDetail(rec.dataset.rvRecord,rec.dataset.kind);return}
    if(fallbackTasks&&!window.__hubSideClick){
      var task=t.closest('.hub-task[data-hub-todo]');
      if(task){e.preventDefault();toggleTask(task.dataset.hubTodo);return}
    }
    if(t.closest('#rvaRecClear')){
      e.preventDefault();state.recType='all';state.recRange='all';renderRecords();return;
    }
    if(t.closest('#rvxTrendChips button')){
      var sb=t.closest('#rvxTrendChips button');state.subject=sb.dataset.k;
      if(state.metric==='count'&&state.subject!=='listening'&&state.subject!=='reading')state.metric='score';
      renderTrend();return;
    }
    if(t.closest('#rvxTrendView button')){
      var mb=t.closest('#rvxTrendView button');if(mb.disabled)return;state.metric=mb.dataset.view;renderTrend();return;
    }
    if(t.closest('#recAllChips button')){
      state.recType=t.closest('#recAllChips button').dataset.k;renderRecords();return;
    }
  }
  function onChange(e){
    if(!e.target)return;
    if(e.target.id==='recordFilter'){state.recRange=e.target.value;renderRecords();return}
    if(e.target.id==='rvxTrendRange'){state.trendRange=e.target.value;renderTrend();return}
  }
  function hashPane(){
    var h=(location.hash||'').replace('#','');if(h.indexOf('rv=')===0)h=h.slice(3);
    return TABS.some(function(t){return t.id===h})?h:null;
  }
  function resize(){
    clearTimeout(window.__rvResizeT);
    window.__rvResizeT=setTimeout(function(){if(state.pane==='trend')renderTrend()},120);
  }
  function bind(){
    if(window.__rvFinalClick)document.removeEventListener('click',window.__rvFinalClick);
    window.__rvFinalClick=onClick;document.addEventListener('click',onClick);
    if(window.__rvFinalChange)document.removeEventListener('change',window.__rvFinalChange);
    window.__rvFinalChange=onChange;document.addEventListener('change',onChange);
    if(window.__rvFinalSave)document.removeEventListener('click',window.__rvFinalSave);
    window.__rvFinalSave=onSaveClick;document.addEventListener('click',onSaveClick);
    if(window.__rvFinalHash)window.removeEventListener('hashchange',window.__rvFinalHash);
    window.__rvFinalHash=function(){var p=hashPane();if(p&&p!==state.pane)show(p,{silent:true})};window.addEventListener('hashchange',window.__rvFinalHash);
    if(window.__rvFinalMerge)document.removeEventListener('hub:data-merged',window.__rvFinalMerge);
    window.__rvFinalMerge=function(){setTimeout(renderAll,60)};document.addEventListener('hub:data-merged',window.__rvFinalMerge);
    if(window.__rvFinalResize)window.removeEventListener('resize',window.__rvFinalResize);
    window.__rvFinalResize=resize;window.addEventListener('resize',resize);
    if(window.__rvThemeObs){try{window.__rvThemeObs.disconnect()}catch(e){}}
    if(window.MutationObserver){
      window.__rvThemeObs=new MutationObserver(function(){if(document.getElementById('rv2TrendCanvas'))resize()});
      window.__rvThemeObs.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-scheme']});
    }
    if(window.__rvPageShow)window.removeEventListener('pageshow',window.__rvPageShow);
    window.__rvPageShow=function(){if(document.getElementById('rv2TrendCanvas'))resize()};
    window.addEventListener('pageshow',window.__rvPageShow);
  }
  /* 🔧 11-18 修（回归发现的产品问题）：11-16 重写后 `js/rvx-data.js` 已不再被 review.html 加载，
     它的 deepLink() 一并失效 → 顶栏/侧栏给「轨迹」拼的 `?sub=record` 进来只停在总览块，
     记录（#recAll）根本没被展开，书签等于白点。这里把 deep link 收进 rv-tabs 自己：
     先按 ?sub= 选 pane（老值 breakdown/overall/speaking 仍归成绩），再滚动到对应块。 */
  function subPane(){
    try{
      var sub=new URLSearchParams(location.search).get('sub');
      if(sub==='record'||sub==='trajectory'||sub==='history')return 'records';
      if(sub==='score'||sub==='breakdown'||sub==='overall'||sub==='speaking')return 'home';
    }catch(e){}
    return null;
  }
  function deepLinkScroll(pane){
    setTimeout(function(){
      try{
        var el=$(pane==='records'?'recAll':'rv2Summary');
        if(el&&el.scrollIntoView)el.scrollIntoView({block:'start'});
        var main=document.querySelector('#reviewMain .hub-main');
        if(main&&main.scrollTop>0)main.scrollTop=Math.max(0,main.scrollTop-56);
      }catch(e){}
    },150);
  }
  function boot(){
    bind();
    renderNav();
    renderTasks(false);
    var pane=subPane()||hashPane()||'home';
    if(pane==='records'){
      if(!location.search.match(/[?&]rec=/)){state.recRange='all';}
      var f=$('recordFilter');if(f)f.value=state.recRange;
    }
    show(pane,{silent:true});
    if(subPane())deepLinkScroll(pane);
    window.hubRepaintReviewE=renderAll;
    window.__rvTabs={show:show,render:renderAll};
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
})();
