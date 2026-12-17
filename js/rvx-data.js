/* RV-REBUILD-FULL-1: the sole display and data-reading layer for the review page. Writes still go through existing modules such as scores.js. */
(function(){
'use strict';
var $=function(id){return document.getElementById(id)};
var SUBS=[{k:'listening',n:'听力',nid:'rvxNumL',sid:'rvxSubL'},{k:'reading',n:'阅读',nid:'rvxNumR',sid:'rvxSubR'},{k:'writing',n:'写作',nid:'rvxNumW',sid:'rvxSubW'},{k:'speaking',n:'口语',nid:'rvxNumS',sid:'rvxSubS'}];
var pick='overall',statRange='recent',saveCounts={whole:null,part:null},submitting=false;
function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')}
function cssq(s){return window.CSS&&CSS.escape?CSS.escape(String(s)):String(s).replace(/["\\]/g,'\\$&')}
function one(v){var n=Number(v);return isFinite(n)?(Math.round(n*2)/2).toFixed(1):null}
function scores(){return Array.isArray(DATA.scores)?DATA.scores.slice().sort(function(a,b){return String(a.date||'').localeCompare(String(b.date||''))}):[]}
function targets(){return DATA.settings&&DATA.settings.targets||{}}
function targetText(v){var n=Number(v);return n%1?one(n):String(n)}
function gap(v,t){var g=Number(t);if(!g)return '目标未设';var d=Math.round((g-Number(v))*2)/2;if(d<=0)return '目标 '+targetText(g)+' · 已达标';return '目标 '+targetText(g)+' · 差 '+one(d)}
function duration(sec){sec=Math.max(0,Number(sec)||0);if(sec>=3600)return (Math.round(sec/360)/10).toFixed(1)+' 小时';return Math.round(sec/60)+' 分钟'}
function summary(){
 var list=scores(),last=list[list.length-1],t=targets();
 if(!list.length){$('rv2Summary').innerHTML=window.RVE.hero({title:'还没有成绩记录',desc:'录入一次真题或模考分数，这里就会慢慢长出成绩趋势、四科强弱和学习天数。不用补齐历史，从最近一次开始就行。',btn:'录入成绩',pills:['成绩趋势','四科表现','学习投入']})}else if(!$('rvxNumAll')){$('rv2Summary').innerHTML='<div class="rv2-latest"><div><div class="rv2-muted" id="rvxLeadLab"></div><div class="rv2-score"><span id="rvxNumAll">—</span><small> / 9</small></div></div><div class="rv2-target" id="rvxSubAll"></div></div><div class="rv2-subjects">'+SUBS.map(function(s){var k=s.k.charAt(0).toUpperCase();return '<div class="rv2-subject" id="rvxCell'+k+'"><span>'+s.n+'</span><b id="rvxNum'+k+'">—</b><small id="rvxSub'+k+'">—</small></div>'}).join('')+'</div>'}
 if(last)$('rvxLeadLab').textContent='最近一次 · '+Number(String(last.date).slice(5,7))+'月'+Number(String(last.date).slice(8,10))+'日';
 var all=last?overall(last.listening,last.reading,last.writing,last.speaking):null;if(last){$('rvxNumAll').textContent=one(all);$('rvxSubAll').textContent=gap(all,t.overall)}
 if(!last)return;
 SUBS.forEach(function(s){var cell=$({listening:'rvxCellL',reading:'rvxCellR',writing:'rvxCellW',speaking:'rvxCellS'}[s.k]);var v=last&&last[s.k]!=null?Number(last[s.k]):null;$(s.nid).textContent=v==null?'—':one(v);$(s.sid).textContent=v==null?'—':gap(v,t[s.k]);cell.classList.remove('rvx-weak','rvx-ok');if(v!=null&&Number(t[s.k]))cell.classList.add(Number(v)>=Number(t[s.k])?'rvx-ok':'rvx-weak')});
 if(!list.length){$('rv2Summary').innerHTML=window.RVE.hero({title:'还没有成绩记录',desc:'录入一次真题或模考分数，这里就会慢慢长出成绩趋势、四科强弱和学习天数。不用补齐历史，从最近一次开始就行。',btn:'录入成绩',pills:['成绩趋势','四科表现','学习投入']});return}
 $('rvxRecN').textContent=list.length;
 var cd=typeof examCountdown==='function'?examCountdown():null;
 if(cd&&cd.hasExam&&cd.daysLeft>0){$('rvxCdVal').textContent=cd.daysLeft+' 天';$('rvxCdLab').textContent='距 '+cd.md}else if(cd&&cd.hasExam){$('rvxCdVal').textContent='已到考试日';$('rvxCdLab').textContent=cd.md+' · 不再显示倒计时'}else{$('rvxCdVal').textContent='未设置';$('rvxCdLab').textContent='考试日期'}
 var hasTargets=SUBS.some(function(s){return Number(t[s.k])>0})||Number(t.overall)>0;
 var worst=null,worstGap=0;if(last)SUBS.forEach(function(s){var d=Math.round((Number(t[s.k])-Number(last[s.k]))*2)/2;if(Number(t[s.k])&&d>worstGap){worstGap=d;worst=s}});
 if(!hasTargets){$('rvxWeak').textContent='先设一个目标分';$('rv2WeakText').textContent='填好四科目标后，这里会告诉你最值得先补哪一科。';$('rvxWeakGo').textContent='去设置目标';$('rvxWeakGo').dataset.subject='settings'}
 else{$('rvxWeak').textContent=worst?worst.n+' '+one(last[worst.k]):'四科均已达标';$('rv2WeakText').textContent=worst?'距离 '+targetText(t[worst.k])+' 的目标还差 '+one(worstGap)+'。先稳住这一科，再做整套练习。':'当前没有未达标科目，按自己的节奏继续。';$('rvxWeakGo').textContent=worst?'去练'+worst.n:'去练习';$('rvxWeakGo').dataset.subject=worst?worst.k:''}
 var first=list[0],lastAll=last?overall(last.listening,last.reading,last.writing,last.speaking):null,firstAll=first?overall(first.listening,first.reading,first.writing,first.speaking):null,diff=list.length>1&&lastAll!=null&&firstAll!=null?Math.round((lastAll-firstAll)*2)/2:null;
 $('rv2ProgressNote').textContent=list.length===1?'已记下第一条成绩，下一次再来就能看见变化。':(diff==null?'真实数据只来自你的学习记录。':(diff>0?'相比首次记录，总分提高 '+one(diff)+'。':diff<0?'相比首次记录，总分变化 '+one(diff)+'。':'与首次记录相比，总分保持稳定。'));
}
function trendPoints(){
 var per={},seen={};SUBS.forEach(function(s){per[s.k]={}});
 function put(k,d,v,real){d=String(d||'').slice(0,10);v=Number(v);if(!per[k]||!d||!isFinite(v)||v<=0||v>9)return;per[k][d]={date:d,v:v,real:!!real};seen[d]=true}
 scores().forEach(function(r){SUBS.forEach(function(s){put(s.k,r.date,r[s.k],true)})});
 (Array.isArray(DATA.mockRecords)?DATA.mockRecords:[]).forEach(function(r){if(!r)return;if(r.kind==='speaking'||(!Array.isArray(r.parts)&&r.p1)){put('speaking',r.date,r.overall,false);return}if(!Array.isArray(r.parts)||!per[r.type])return;var cfg=typeof MOCK_TYPES!=='undefined'&&MOCK_TYPES[r.type];if(!cfg)return;var v=null;if(cfg.mode==='score'){var sum=0,w=0;r.parts.forEach(function(p){if(typeof p.score==='number'){var weight=typeof p.weight==='number'?p.weight:1;sum+=p.score*weight;w+=weight}});if(w)v=sum/w}else{var c=0,t=0;r.parts.forEach(function(p){c+=Number(p.correct)||0;t+=Number(p.total)||0});if(typeof r.overall==='number')v=r.overall;else if(t&&typeof estimateBand==='function')v=estimateBand(r.type,c,t)}put(r.type,r.date,v,false)});
 return{dates:Object.keys(seen).sort(),per:per}
}
/* TREND-AXIS-1: view state (by score / by number of correct answers). Attached to window with a guard — on soft-nav script reruns
   the top-level var resets, but the value on window persists, so after switching to the count view and soft-navigating back it doesn't fall back to scores (R4). */
var view=(window.__rvxTrendView==='count'?'count':'score');
window.__rvxTrendView=view;
/* Correct-answer-count data source: only listening/reading mock records' parts[].correct/total hold real values; true-question entry only has band scores (R1).
   Aggregated by date into {date,c,t}; c=null means there's no correct-answer count that day (the line chart treats it as a gap). */
function countPoints(){
 var per={listening:{},reading:{}};
 (Array.isArray(DATA.mockRecords)?DATA.mockRecords:[]).forEach(function(r){
  if(!r||!Array.isArray(r.parts)||!per[r.type])return;
  /* R2: full-test mocks (gran=whole) have parts covering all 40 questions of the whole test, not single-section fragments — the count view only looks at section mock records */
  if(r.gran==='whole')return;
  var c=0,t=0;r.parts.forEach(function(p){c+=Number(p.correct)||0;t+=Number(p.total)||0});
  if(!t)return;
  var d=String(r.date||'').slice(0,10);if(!d)return;
  /* Multiple practice sessions on the same day: sum correct answers and total questions (consistent with the performance stats aggregation convention) */
  if(!per[r.type][d])per[r.type][d]={date:d,c:0,t:0};
  per[r.type][d].c+=c;per[r.type][d].t+=t;
 });
 return per;
}
/* R6: target score → target correct-answer count. Use the actual total in the record (max, the total number of questions for a full test), don't hardcode 40.
   Reverse calculation = lowest correct-answer ratio corresponding to the target band in BAND_TABLE × actual total. */
function goalCountFor(type){
 var t=Number(targets()[type]);if(!(t>0))return null;
 var tbl=typeof BAND_TABLE!=='undefined'&&BAND_TABLE[type];if(!tbl)return null;
 var minRatio=null;
 for(var i=0;i<tbl.length;i++){if(tbl[i][1]===t){minRatio=tbl[i][0]/40;break}}
 if(minRatio==null)return null;
 /* total takes the maximum among that section's correct-answer-count records (closest to the real question count of a full test) */
 var cp=countPoints()[type]||{},maxT=0;
 Object.keys(cp).forEach(function(d){if(cp[d].t>maxT)maxT=cp[d].t});
 if(!maxT)return null;
 return Math.round(minRatio*maxT);
}
function trend(){
 var isCount=(view==='count');
 var applicable=!isCount||(pick==='listening'||pick==='reading');
 var color='var(--primary)',name='总分';SUBS.forEach(function(s){if(s.k===pick)name=s.n});
 /* Count view not applicable (writing/speaking/overall band) → show explanatory text, not a fake chart */
 if(!applicable){
  $('rv2TrendCanvas').innerHTML=window.RVE.inline({ic:'line',title:'这个视角不适用',desc:'对题个数只对听力和阅读才有意义。写作、口语、总分没有「对几题」的概念，请切回「按分数」。',roomy:true});
  $('rvxTrendLab').textContent='按对题个数 · 此视角不适用';$('rv2RangeText').textContent='';$('rv2GoalText').textContent='';return;
 }
 var dates,cells;
 if(isCount){
  var cp=countPoints()[pick]||{};
  dates=Object.keys(cp).sort();
  cells={};dates.forEach(function(d){cells[d]={v:cp[d].c,total:cp[d].t,real:false}});
 }else{
  var got=trendPoints();dates=got.dates;var per=got.per;cells={};
  if(pick==='overall'){dates.forEach(function(d){var vals=SUBS.map(function(s){return per[s.k][d]}).filter(Boolean);if(vals.length>=2)cells[d]={v:vals.reduce(function(a,x){return a+x.v},0)/vals.length,real:vals.some(function(x){return x.real})}})}else{cells=per[pick]}
 }
 if(!dates.length){
  $('rv2TrendCanvas').innerHTML=window.RVE.inline({ic:'line',title:'两次成绩后就会出现趋势',desc:'真题、模考和手动录入都会计入，按日期连成一条线。',foot:'已记录 0 次',roomy:true});
  $('rvxTrendLab').textContent='录入成绩后开始记录变化';$('rv2RangeText').textContent='暂无成绩记录';$('rv2GoalText').textContent='';return;
 }
 var idx=dates.map(function(d,i){return cells[d]?i:-1}).filter(function(i){return i>=0});
 if(!idx.length){
  $('rv2TrendCanvas').innerHTML=window.RVE.inline({ic:'line',title:'这一科还没有可画的记录',desc:isCount?'这一科还没有可画的对题数记录。':'这一科还没有可画的成绩记录。',roomy:true});
  $('rvxTrendLab').textContent=name+' · 暂无记录';return;
 }
 /* Y-axis auto-scaling (replaces the original fixed 4-9 scale): data min-max + target value included + padding at both ends.
    Score view ticks pinned back to 0.5 steps (R5), count view uses integers. */
 var vals=idx.map(function(i){return cells[dates[i]].v});
 var goalV=isCount?goalCountFor(pick):Number(targets()[pick]);
 var lo=Math.min.apply(null,vals),hi=Math.max.apply(null,vals);
 if(goalV!=null&&isFinite(goalV)&&goalV>0){lo=Math.min(lo,goalV);hi=Math.max(hi,goalV)}
 var pad=isCount?Math.max(2,Math.round((hi-lo)*0.15)):0.5;
 lo=Math.max(0,lo-pad);hi=hi+pad;
 if(isCount){lo=Math.floor(lo);hi=Math.ceil(hi)}
 var steps=4,span=hi-lo,tick=[];steps=(span/(isCount?5:1))>4?4:3;
 for(var gi=0;gi<=steps;gi++){var gv=lo+span*gi/steps;tick.push(isCount?Math.round(gv):Math.round(gv*2)/2)}
 var W=640,H=230,left=44,right=14,top=14,bottom=30,pw=W-left-right,ph=H-top-bottom;
 var X=function(i){return dates.length===1?left+pw/2:left+pw*i/(dates.length-1)};
 var Y=function(v){return top+ph*(1-(v-lo)/(hi-lo))};
 var s='';tick.forEach(function(v){var y=Y(v);s+='<line x1="'+left+'" y1="'+y+'" x2="'+(W-right)+'" y2="'+y+'" stroke="var(--line)"/><text x="6" y="'+(y+4)+'" fill="var(--muted)" font-size="12">'+v+(isCount?' 题':'')+'</text>'});
 if(goalV!=null&&isFinite(goalV)&&goalV>0){
  var gy=Y(goalV);s+='<line x1="'+left+'" y1="'+gy+'" x2="'+(W-right)+'" y2="'+gy+'" stroke="var(--warn)" stroke-dasharray="5 5" opacity=".65"/>';
  $('rv2GoalText').textContent=isCount?('虚线 = 目标 '+goalV+' 题（由目标分 '+targetText(Number(targets()[pick]))+' 换算）'):('虚线 = 目标 '+targetText(goalV));
 }else $('rv2GoalText').textContent='';
 /* R1: line segmentation — in the correct-answer-count view, dates with no count get no point; the line breaks at empty points (gap), it doesn't cross them */
 if(idx.length>1){
  var segs=[],cur=[];
  idx.forEach(function(i){var v=cells[dates[i]].v;if(v==null||!isFinite(v)){if(cur.length)segs.push(cur);cur=[];return}cur.push(X(i)+','+Y(v))});
  if(cur.length)segs.push(cur);
  segs.forEach(function(seg){if(seg.length>1)s+='<polyline points="'+seg.join(' ')+'" fill="none" stroke="'+color+'" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>'});
 }
 idx.forEach(function(i){var c=cells[dates[i]];if(c.v==null||!isFinite(c.v))return;var x=X(i),y=Y(c.v);
  s+='<circle cx="'+x+'" cy="'+y+'" r="4.5" fill="'+(c.real?color:'var(--surface)')+'" stroke="'+color+'" stroke-width="2"><title>'+dates[i]+'：'+(isCount?c.v+' / '+c.total+' 题':one(c.v)+' 分')+'</title></circle>'});
 var step=Math.max(1,Math.ceil(dates.length/5));dates.forEach(function(d,i){if(i%step&&i!==dates.length-1)return;var anchor=i===0?'start':(i===dates.length-1?'end':'middle');s+='<text x="'+X(i)+'" y="'+(H-6)+'" text-anchor="'+anchor+'" fill="var(--muted)" font-size="12">'+esc(d.slice(5))+'</text>'});
 $('rv2TrendCanvas').innerHTML='<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+name+'成绩趋势">'+s+'</svg>';
 $('rvxTrendLab').textContent='近 '+idx.length+' 次'+name+(isCount?' · 对题个数':' 记录');
 $('rv2RangeText').textContent=dates[0].slice(5)+' — '+dates[dates.length-1].slice(5);
}
/* RV-RECALL-KEEP-1 (11-01): during the full-page rebuild, rec-all.js's render() was blocked by an early return
   (`if(document.getElementById('reviewMain'))return`), losing the two buttons it attached to full-test rows —
   "view last result / do it again" — as well as ?rec=<id> positioning. The comment at rec-all.js:230
   said it clearly: "old records have no ids → buttons still show, clicking first confirms with an explanation of degradation; don't hide the buttons,
   don't silently randomize (explicitly ordered by B)" — the rebuild erased that explicit order too; it's a regression, not a trade-off.
   Fix = the new structure re-attaches this set itself, logic fully same-source as rec-all.js (no rewrite, no new storage):
     · attach both buttons only to rows that are "full test + src:bank" (single passages keep the existing "do it again" path, no duplicate)
     · view last result → review.html?rec=<id> (soft navigation on this page reruns the script and reads ?rec=)
     · do it again → window.__hubOpenFullTestFromIds(ids) (same path as clicking Start)
     · old records with no ids → buttons still show, clicking first confirms with an explanation of degradation (don't hide, don't silently randomize) */
function recActs(r){
 if(!r||r.gran!=='whole'||r.src!=='bank')return '';
 return '<span class="rv2-rec-acts"><button type="button" class="rv2-rec-last" data-rec-last="'+esc(r.id)+'">看上次结果</button>'
  +'<button type="button" class="rv2-rec-again" data-rec-again="'+esc(r.id)+'">重新做一遍</button></span>';
}
/* RV-REC-CHIP-1 (11-01, B2 gate condition): restore the type filter.
   The old rec-all.js used three chips in #recAllChips for two-dimensional "time × type" filtering; during the rebuild
   the chips were hidden and only recordFilter's time dimension remained — filtering dropped from 2D to 1D,
   users couldn't view only one type. B2 independently judged this as lost functionality, not a design trade-off.
   Approach (minimal change, DOM already exists, no new module):
     · single-select chips: all / full test / sections / speaking mock, AND-ed with recordFilter's recent/all
     · chip labels carry counts (following the old chips' "full test 5" convention, no information lost)
     · chip state stored in window.__rv2Chip, consistent with the existing pick/statRange approach
   Differences from the old version (intentional): the old one had three independently toggled keys (to see full tests you first had to turn off sections and speaking),
   now it's single-select plus "all" — still lets you view just one type, with fewer clicks. */
/* ⚠️ Classification convention (important, don't look at kind alone): rec-all.js's collect() has a historical baggage —
   full-test mock records always have kind 'part' (see the comment at rec-all.js:74 "full-test records are also tagged as sections…
   kind is kept as part — it's reused by both the filter chips and delete forwarding"), the real granularity is in gran.
   So filtering/counting **must use semantic granularity**: speaking uses kind, whole/part uses gran.
   Using kind alone would put the "Reading · full test" entry under "sections", and clicking "full test" wouldn't show it —
   the title the user sees would contradict the filter result. */
function recCat(r){
 if(!r)return '';
 if(r.kind==='speaking')return 'speaking';
 if(r.kind==='whole')return 'whole';          /* True-question entry rows in DATA.scores */
 return r.gran==='whole'?'whole':'part';      /* mockRecords: full-test mocks have gran=whole, kind is always part (historical baggage) */
}
var CHIP_NAMES={all:'全部',whole:'整卷',part:'分项',speaking:'口语模考'};
function chipKey(){return (window.__rv2Chip||'all')}
function paintChips(all){
 var wrap=$('recAllChips');if(!wrap)return;
 var n={all:all.length,whole:0,part:0,speaking:0};
 all.forEach(function(r){var c=recCat(r);if(n[c]!=null)n[c]++});
 wrap.querySelectorAll('button[data-k]').forEach(function(b){
  var k=b.dataset.k;b.textContent=CHIP_NAMES[k]+' '+(n[k]==null?0:n[k]);
  b.classList.toggle('active',k===chipKey())
 })
}
function records(){
 var all=typeof RecAll!=='undefined'&&RecAll.collect?RecAll.collect():[];
 paintChips(all);
 /* Type filter (chip) → then time filter (recordFilter), the two dimensions AND-ed. Uses recCat's semantic granularity */
 var k=chipKey();
 var pool=k==='all'?all:all.filter(function(r){return recCat(r)===k});
 var limit=$('recordFilter').value==='recent'?3:pool.length;var list=pool.slice(0,limit);
 window.__rv2RecList=all;   /* For "do it again", retrieve ids/type by id — don't read DATA a second time (the same id may be filtered/overwritten) */
 if(!all.length){$('recAll').innerHTML=window.RVE.inline({ic:'table',title:'还没有记录',desc:'整卷、分项、口语模考都会汇总到这里，按日期排。',foot:'录入一次成绩后，这里就会开始记录',roomy:true});return}
 if(!pool.length){$('recAll').innerHTML=window.RVE.inline({ic:'table',title:'这一栏还没有记录',desc:'换个类型或选「全部」看看。',roomy:true});return}
 $('recAll').innerHTML=list.map(function(r){var cat=recCat(r);return '<div class="rv2-rec-row" data-id="'+esc(r.id)+'" data-rec-id="'+esc(r.id)+'" data-kind="'+esc(r.kind)+'" data-cat="'+esc(cat)+'"'+(r.gran?' data-gran="'+esc(r.gran)+'"':'')+'><span class="rv2-rec-date">'+esc(r.date)+'</span><div class="rv2-rec-main"><b>'+esc(r.title)+'</b><span>'+({whole:'整套真题',part:'分项练习',speaking:'口语模考'}[cat]||'学习记录')+'</span></div><span class="rv2-rec-score">'+esc(r.main)+'<small>'+esc(r.mainLabel)+'</small></span>'+recActs(r)+'<button class="rv2-detail" data-rv2-detail="'+esc(r.id)+'" data-kind="'+esc(r.kind)+'">详情</button></div>'}).join('')+(pool.length>list.length?'<div class="rv2-rec-empty">当前显示最近三次，右上角可切换全部记录。</div>':'')
}
/* ?rec=<id> positioning: after rendering, find the row by data-rec-id, scroll it to the middle, lightly highlight for 2 seconds.
   If not found (record deleted / old bookmark / malformed parameter / not rendered yet) → no error, no scroll, page behaves normally.
   ⚠️ Must be called from within paint(), not just once in boot(): at boot time DATA may not have arrived yet
   (paint returns early) and rows don't exist — setting done early means permanently missing it (stepped on this in testing).
   Once positioning succeeds it locks (soft-nav reruns don't scroll repeatedly). */
function focusRec(){
 if(window.__rv2RecFocusDone)return;
 var rid='';try{rid=new URLSearchParams(location.search).get('rec')||''}catch(e){rid=''}
 if(!rid)return;
 var row=document.querySelector('#recAll .rv2-rec-row[data-rec-id="'+cssq(rid)+'"]');
 if(!row)return;                     /* Not rendered yet → try again on the next paint */
 window.__rv2RecFocusDone=true;
 try{row.scrollIntoView({block:'center',behavior:'smooth'})}catch(e){row.scrollIntoView()}
 row.classList.add('rv2-rec-focus');
 setTimeout(function(){try{row.classList.remove('rv2-rec-focus')}catch(e){}},2000)
}
function performance(){
 var cutoff=new Date();cutoff.setDate(cutoff.getDate()-29);var cut=statRange==='recent'?todayKey(cutoff):'';var recs=(Array.isArray(DATA.mockRecords)?DATA.mockRecords:[]).filter(function(r){return !cut||String(r.date||'')>=cut});
 var out=SUBS.map(function(s){var rows=recs.filter(function(r){return r&&(r.type===s.k||s.k==='speaking'&&(r.kind==='speaking'||(!Array.isArray(r.parts)&&r.p1)))});if(s.k==='listening'||s.k==='reading'){var c=0,t=0;rows.forEach(function(r){(r.parts||[]).forEach(function(p){c+=Number(p.correct)||0;t+=Number(p.total)||0})});var pct=t?Math.round(c/t*100):null;return '<div class="rv2-perf-item"><h3>'+s.n+'</h3><b>'+(pct==null?'暂无':pct+'%')+'</b>'+(pct==null?'':'<div class="rv2-bar"><i style="width:'+pct+'%"></i></div>')+'<p>'+rows.length+' 次练习 · '+(t?c+' / '+t+' 题':'完成练习后显示正确率')+'</p></div>'}
 var secs=rows.reduce(function(a,r){return a+(Number(r.usedSec)||Number(r.durationSec)||Number(r.duration)||0)},0);var label=s.k==='writing'?'写作练习':'口语模考';return '<div class="rv2-perf-item"><h3>'+s.n+'</h3><b>'+rows.length+' 次</b><p>'+label+' · '+(secs?'累计 '+duration(secs):'练习记录不重复显示分数')+'</p></div>'});
 if(!recs.length)$('rv2PerfGrid').innerHTML=window.RVE.inline({ic:'bars',title:'这一时间段还没有分项练习',desc:'完成一次练习后，这里会显示正确率或练习量。',roomy:true,style:'grid-column:1/-1'});else $('rv2PerfGrid').innerHTML=out.join('')
}
function bind(){
 if(document.documentElement.__rv2Bound)return;document.documentElement.__rv2Bound=true;
 document.addEventListener('click',function(ev){var el=ev.target&&ev.target.closest?ev.target:null;if(!el)return;
  var add=el.closest('[data-rv2-add]');if(add){ev.preventDefault();saveCounts={whole:scores().length,part:Array.isArray(DATA.mockRecords)?DATA.mockRecords.length:0};var d=$('rv2AddDialog');if(d&&!d.open)d.showModal();return}
  var kind=el.closest('.rv2-kind [data-kind]');if(kind){ev.preventDefault();document.querySelectorAll('.rv2-kind button').forEach(function(b){b.classList.toggle('active',b===kind)});$('scAddWrap').hidden=kind.dataset.kind!=='whole';$('mkAddWrap').hidden=kind.dataset.kind!=='part';return}
  var tr=el.closest('#rvxTrendChips [data-k]');if(tr){ev.preventDefault();
   /* In the count view, clicking an inapplicable subject → automatically bounce back to scores + amber hint for 2.4s (consistent with the mockup convention, R7 bounces back rather than building an empty state) */
   var nk=tr.dataset.k;
   var _bounced=false;
   if(view==='count'&&nk!=='listening'&&nk!=='reading'){
    view='score';window.__rvxTrendView='score';_bounced=true;
    document.querySelectorAll('#rvxTrendView button').forEach(function(b){b.classList.toggle('active',b.dataset.view==='score')});
   }
   pick=nk;document.querySelectorAll('#rvxTrendChips button').forEach(function(b){b.classList.toggle('active',b===tr)});
   trend();  /* Draw the normal chart first (trend() will rewrite goalText), then overlay the bounce-back hint */
   if(_bounced){
    var gEl=$('rv2GoalText');gEl.textContent=(SUBS.filter(function(s){return s.k===nk})[0]||{n:'总分'}).n+'没有对题个数概念，已切回按分数';
    gEl.style.color='var(--warn)';
    clearTimeout(window.__rvxTrendBounceT);
    window.__rvxTrendBounceT=setTimeout(function(){gEl.style.color='';trend()},2400);
   }
   return}
  /* TREND-AXIS-1: switch between by-score / by-correct-answer-count views */
  var vw=el.closest('#rvxTrendView [data-view]');if(vw){ev.preventDefault();
   view=vw.dataset.view;window.__rvxTrendView=view;
   document.querySelectorAll('#rvxTrendView button').forEach(function(b){b.classList.toggle('active',b===vw)});
   trend();return}
  /* RV-REC-CHIP-1: type filter for score records. State stored in window.__rv2Chip, redraw delegated to records() */
  var chipBtn=el.closest('#recAllChips button[data-k]');if(chipBtn){ev.preventDefault();window.__rv2Chip=chipBtn.dataset.k;records();return}
  if(el.closest('#rvxWeakGo')){ev.preventDefault();var k=$('rvxWeakGo').dataset.subject;location.href=k==='settings'?'settings.html?pane=targets':k==='speaking'?'speaking.html':(k?'bank.html?ch='+k:'bank.html');return}
  /* RV-RECALL-KEEP-1: handlers for the two buttons, logic copied from rec-all.js's same-source set */
  var lb=el.closest('[data-rec-last]');
  if(lb){ev.preventDefault();var lid=lb.dataset.recLast;if(lid)location.href='review.html?rec='+encodeURIComponent(lid);return}
  var ab=el.closest('[data-rec-again]');
  if(ab){ev.preventDefault();var aid=ab.dataset.recAgain;
   var src=(window.__rv2RecList||[]).filter(function(x){return x&&String(x.id)===String(aid)})[0];
   var opener=window.__hubOpenFullTestFromIds;
   if(typeof opener!=='function'){alert('重做入口还没就绪，请刷新页面后再试。');return}
   var rt=src&&src.type||'reading';
   if(rt==='listening'){alert('听力整卷重做会在下一批开放。现在可以点「看上次结果」看那场的成绩与错题。');return}
   var ids=src&&Array.isArray(src.ids)?src.ids:null;
   if(!ids||ids.length!==3){
    if(!confirm('这场是老记录，当时没存用的是哪几篇，将随机组一套新的。\n新卷和这场成绩不能直接比，继续？'))return;
    opener(null);return}
   if(!opener(ids)&&confirm('这套卷里有篇目已经找不到了（题库更新过），重做只能随机组一套新的。继续？'))opener(null);
   return}
  var det=el.closest('[data-rv2-detail]');if(det){ev.preventDefault();openDetail(det.dataset.rv2Detail,det.dataset.kind);return}
  if(el.closest('[data-close-detail]')){$('rv2DetailDialog').close();return}
  var del=el.closest('#rv2DetailBody .rec-del');if(del){ev.preventDefault();var orig=document.querySelector('#rvLegacy '+(del.dataset.kind==='whole'?'#scoreList':del.dataset.kind==='part'?'#mkList':'#mockHistoryList')+' [data-del="'+cssq(del.dataset.id)+'"],#rvLegacy #mockHistoryList [data-id="'+cssq(del.dataset.id)+'"]');if(orig){orig.click();$('rv2DetailDialog').close()}return}
  var md=el.closest('#rv2DetailBody .plan-del[data-del]');if(md){ev.preventDefault();var orig=document.querySelector('#rvLegacy [data-del="'+cssq(md.dataset.del)+'"]');if(orig){orig.click();$('rv2DetailDialog').close()}return}
  var mh=el.closest('#rv2DetailBody .mock-hist-del[data-id]');if(mh){ev.preventDefault();var orig=document.querySelector('#rvLegacy #mockHistoryList .mock-hist-del[data-id="'+cssq(mh.dataset.id)+'"]');if(orig){orig.click();$('rv2DetailDialog').close()}return}
  var mt=el.closest('#rv2DetailBody .mock-hist-toggle[data-id]');if(mt){ev.preventDefault();var orig=document.querySelector('#rvLegacy #mockHistoryList .mock-hist-toggle[data-id="'+cssq(mt.dataset.id)+'"]');if(orig){orig.click();var body=document.getElementById('mh-'+mt.dataset.id);if(body)body.hidden=orig.textContent.indexOf('展开')>=0;mt.textContent=orig.textContent}return}
  if(el.closest('#rv2DialogForm #addScore, #rv2DialogForm #mkAdd')){
   if(submitting)return;submitting=true;var saveButton=el.closest('#addScore, #mkAdd');saveButton.disabled=true;
   setTimeout(function(){var isWhole=saveButton.id==='addScore',n=isWhole?scores().length:DATA.mockRecords.length,key=isWhole?'whole':'part';if(saveCounts[key]!==null&&n>saveCounts[key]){var d=$('rv2AddDialog');if(d.open)d.close()}saveButton.disabled=false;submitting=false;paint()},50)
  }
 });
 document.addEventListener('change',function(ev){if(ev.target===$('recordFilter'))records();if(ev.target===$('rv2StatRange')){statRange=ev.target.value;performance()}});
 /* After a cloud data merge the whole page redraws (records and charts grow in), and as the page gets taller the position deepLink scrolled to earlier gets pushed back (measured: scrolled to 401 on soft-nav entry, then pushed back to 371).
   After the merge, run paint + deepLink once more to realign the landing point; deepLink itself only acts when the url carries sub,
   so normal entry won't scroll unexpectedly. */
 document.addEventListener('hub:data-merged',function(){setTimeout(function(){paint();deepLink()},50)});
}
function openDetail(id,kind){var body=$('rv2DetailBody'),src=kind==='whole'?$('scoreList'):kind==='part'?$('mkList'):$('mockHistoryList');body.innerHTML='';if(src)Array.prototype.forEach.call(src.children,function(node){if(kind==='whole'&&!node.querySelector('[data-del="'+cssq(id)+'"]'))return;if(kind==='part'&&!node.querySelector('[data-del="'+cssq(id)+'"]'))return;if(kind==='speaking'&&node.dataset.id!==String(id))return;body.appendChild(node.cloneNode(true))});if(kind==='whole'){var t=targets(),has=Number(t.overall)>0;body.querySelectorAll('.badge.up,.badge.down').forEach(function(b){if(!has){b.textContent='目标未设';b.classList.remove('up','down')}})}if(!body.children.length)body.innerHTML='<p>这条记录的原始明细暂未加载，请稍后再看。</p>';var d=$('rv2DetailDialog');if(!d.open)d.showModal()}
function paint(){if(typeof DATA==='undefined'||!DATA)return;summary();trend();records();performance();focusRec()}
/* RV-DEEPLINK-SCROLL-1 (11-05, first item of the 6th batch)
   Originally deepLink() ran synchronously right after paint() in boot(): as soon as records() finished writing innerHTML it called
   scrollIntoView, but layout wasn't computed yet (especially when entering via soft navigation) — measured, it scrolled nowhere.
   The first two fixes changed it to "wait one frame + several follow-ups", still off by ~370px: at the moment of scrolling it did land in place, but **the page kept growing**
   (record rendering, hub:data-merged cloud-data redraw), pushing the landing point down again, by which time retries had stopped.
   This version changes to "watch height changes and compensate": within a short window, both scheduled compensation and a ResizeObserver on body/main height changes;
   whenever #recAll moves out of the top of the viewport again, realign; once the window passes, let go and don't disturb the user's later scrolling.
   Note: in the narrow layout (body.has-dock) scrolling happens in the inner main.container, on desktop it scrolls window — set the container offset once for each path. */
function deepLinkScroll(sel){
  function align(){
    var el = $(sel);
    if(!el) return false;
    var t = el.getBoundingClientRect().top;
    if(t > -28 && t < 28) return true;            /* Already near the top of the viewport, no need to move */
    try{ el.scrollIntoView({ block: 'start' }); }catch(e){}
    try{
      var main = document.querySelector('main.container');
      var off = $(sel).getBoundingClientRect().top - 8;
      if(main && main.scrollHeight > main.clientHeight + 4){
        var want = main.scrollTop + off;
        if(want > 0) main.scrollTop = want;
      }else if(off > 0 || (window.scrollY || 0) > 0){
        window.scrollTo(0, Math.max(0, (window.scrollY || 0) + off));
      }
    }catch(e2){}
    return false;
  }
  align();
  var ticks = 0, timer = setInterval(function(){
    ticks++;
    if(align() && ticks > 2) { /* Keeps sticking, so stop compensating so often, but the observer still backs it up */
      if(ticks >= 4) clearInterval(timer);
    }
    if(ticks >= 10) clearInterval(timer);
  }, 150);
  try{
    var ob = new ResizeObserver(function(){ align(); });
    ob.observe(document.body);
    var main = document.querySelector('main.container');
    if(main) ob.observe(main);
    setTimeout(function(){ ob.disconnect(); }, 2500);
  }catch(e3){}
}
function deepLink(){
 var sub=new URLSearchParams(location.search).get('sub');
 if(sub==='record'||sub==='trajectory'||sub==='history'){
  var f=$('recordFilter');if(f){f.value='all';records()}
  deepLinkScroll('recAll');
 }else if(sub==='score'||sub==='breakdown'||sub==='overall'||sub==='speaking'){
  deepLinkScroll('rv2Summary');
 }
}
function boot(){bind();paint();deepLink();window.hubRepaintReviewE=paint}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
})();
