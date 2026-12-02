(function(){
  'use strict';

  var BANK_ID = 'phr';
  var ROLE_URL = 'data/phrase-drill.json?v=20261202a';
  var STORE_KEY = 'ielts_hub_phrase_drill_v1';
  var state = null;
  var roleMap = {};
  var allWords = [];
  var queue = [];
  var idx = 0;
  var wrongRound = [];
  var initialWrong = [];
  var recheckAdded = false;
  var answered = false;
  var ready = null;

  function $(id){ return document.getElementById(id); }
  function esc(s){
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function todayKey(){
    var d = new Date();
    return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2);
  }
  function dayDiff(a, b){
    var pa = String(a||'').split('-').map(Number), pb = String(b||'').split('-').map(Number);
    if(pa.length !== 3 || pb.length !== 3) return 0;
    return Math.round((Date.UTC(pb[0],pb[1]-1,pb[2])-Date.UTC(pa[0],pa[1]-1,pa[2]))/86400000);
  }
  function shuffle(list){
    var out = list.slice();
    for(var i=out.length-1;i>0;i--){
      var j = Math.floor(Math.random()*(i+1));
      var t = out[i]; out[i] = out[j]; out[j] = t;
    }
    return out;
  }
  function loadState(){
    var raw = null;
    try{ raw = localStorage.getItem(STORE_KEY); }catch(e){}
    var s = {};
    try{ if(raw) s = JSON.parse(raw) || {}; }catch(e){}
    s.prog = s.prog && typeof s.prog === 'object' ? s.prog : {};
    s.wrong = s.wrong && typeof s.wrong === 'object' ? s.wrong : {};
    s.wrongOrder = Array.isArray(s.wrongOrder) ? s.wrongOrder : [];
    s.dayWrong = s.dayWrong && s.dayWrong.date === todayKey() && Array.isArray(s.dayWrong.list)
      ? s.dayWrong : { date: todayKey(), list: [] };
    return s;
  }
  function saveState(){
    try{ localStorage.setItem(STORE_KEY, JSON.stringify(state)); }catch(e){}
  }
  function progressOf(en){
    var p = state.prog[en];
    if(!p) p = { level:0, next:'', last:'' };
    return p;
  }
  function key(w){ return String(w && w.en || '').trim().toLowerCase(); }
  function isRole(en){ return !!roleMap[key({en:en})]; }
  function roleOf(en){ return roleMap[key({en:en})] || null; }

  function stemSentence(w){
    var en = String(w.en || '').trim();
    var eg = String(w.eg || '').trim();
    if(!en || !eg) return '';
    var m = eg.match(new RegExp(en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
    if(!m) return '';
    var before = eg.slice(0, m.index);
    var after = eg.slice(m.index + m[0].length);
    if(/[\u4e00-\u9fff]$/.test(before) || /^[\u4e00-\u9fff]/.test(after)) return '';
    if(/[,，.。;；:：!！?？\d]$/.test(before.trim())) return '';
    if(/^[,，.。;；:：!！?？\d]/.test(after.trim())) return '';
    if(/\s{2,}/.test(before) || /\s{2,}/.test(after)) return '';
    if(/…|\.\.\.|\b\d+\.\s*$/.test(eg)) return '';
    if(/[?？]\s*$/.test(eg) || /\b(what|which|who|why|how|when|where|according to|the writer|writer|respondent|speaker|speakers)\b/i.test(eg)) return '';
    return before + '______' + after;
  }

  function pickPool(excludeKey, length){
    var pool = allWords.filter(function(w){
      var k = key(w);
      if(k === excludeKey) return false;
      if(isRole(k) !== isRole(excludeKey)) return false;
      var n = String(w.en||'').trim().split(/\s+/).length;
      return Math.abs(n - length) <= 1 && stemSentence(w);
    });
    return shuffle(pool);
  }

  function buildQuestion(w){
    var k = key(w);
    var role = roleOf(k);
    var text, answer, options, tip;
    if(role){
      text = String(w.eg || '').trim();
      answer = role.role;
      options = shuffle(['表原因','表结果','表对比','表差异','表范围','表程度','表变化','引出证据','举例']
        .filter(function(x){ return x !== answer; }).slice(0, 3).concat([answer]));
      tip = role.tip;
    }else{
      text = stemSentence(w);
      if(!text) return null;
      answer = String(w.en || '').trim();
      options = pickPool(k, answer.split(/\s+/).length).slice(0, 3).map(function(x){ return String(x.en).trim(); });
      if(options.length < 3) return null;
      options = shuffle(options.concat([answer]));
      tip = String(w.cn || '').trim();
    }
    return { key:k, word:w, text:text, answer:answer, options:options, tip:tip, role:!!role };
  }

  function ensureReady(){
    if(ready) return ready;
    ready = Promise.all([
      fetch(ROLE_URL).then(function(r){ return r.ok ? r.json() : {}; }).catch(function(){ return {}; }),
      typeof obBankReady === 'function' ? obBankReady(BANK_ID).catch(function(){}) : Promise.resolve()
    ]).then(function(res){
      var roles = (res[0] && Array.isArray(res[0].roles)) ? res[0].roles : [];
      roleMap = {};
      roles.forEach(function(r){ roleMap[String(r.en||'').trim().toLowerCase()] = r; });
      var bankWords = [];
      try{ bankWords = (window.__OB && window.__OB.banks && window.__OB.banks[BANK_ID] && window.__OB.banks[BANK_ID].words) || []; }catch(e){}
      allWords = bankWords.filter(function(w){
        var k = key(w);
        return w && w.en && w.eg && (roleMap[k] || stemSentence(w));
      });
      return allWords;
    });
    return ready;
  }

  function due(mode){
    var t = todayKey();
    if(mode === 'wrong'){
      return allWords.filter(function(w){ return !!state.wrong[key(w)]; });
    }
    return allWords.filter(function(w){
      var p = progressOf(key(w));
      if(mode === 'review') return !!p.last && !!p.next && p.next <= t && p.level > 0;
      return !p.last || !p.next;
    });
  }

  function renderHome(){
    var d = { new: due('new').length, review: due('review').length, wrong: due('wrong').length };
    $('phrNewCount').textContent = d.new;
    $('phrReviewCount').textContent = d.review;
    $('phrWrongCount').textContent = d.wrong;
    $('phraseHome').hidden = false;
    $('phraseQuiz').hidden = true;
    $('phraseDone').hidden = true;
  }

  function start(mode){
    ensureReady().then(function(){
      var list = shuffle(due(mode)).slice(0, 20);
      queue = [];
      wrongRound = [];
      initialWrong = [];
      recheckAdded = false;
      list.forEach(function(w){
        var q = buildQuestion(w);
        if(q) queue.push(q);
      });
      idx = 0;
      if(!queue.length){
        renderHome();
        return;
      }
      $('phraseHome').hidden = true;
      $('phraseDone').hidden = true;
      $('phraseQuiz').hidden = false;
      showQuestion();
    }).catch(function(){ renderHome(); });
  }

  function showQuestion(){
    var q = queue[idx];
    answered = false;
    $('phrProgress').textContent = (idx+1)+' / '+queue.length;
    $('phrSentence').innerHTML = esc(q.text).replace(/______/g, '<span class="phrase-blank"></span>');
    $('phrFeedback').hidden = true;
    $('phrNext').hidden = true;
    $('phrOptions').innerHTML = q.options.map(function(o,i){
      return '<button type="button" class="phrase-option" data-phr-opt="'+i+'">'+esc(o)+'</button>';
    }).join('');
  }

  function answerAt(i){
    if(answered) return;
    var q = queue[idx];
    var picked = q.options[i];
    var ok = String(picked).toLowerCase() === String(q.answer).toLowerCase();
    answered = true;
    Array.prototype.forEach.call($('phrOptions').children, function(btn){
      var tx = btn.textContent.trim();
      btn.disabled = true;
      if(String(tx).toLowerCase() === String(q.answer).toLowerCase()) btn.classList.add('right');
      else if(tx === picked) btn.classList.add('wrong');
    });
    var p = progressOf(q.key);
    var t = todayKey();
    p.last = t;
    p.level = Math.max(0, Number(p.level||0) + (ok ? 1 : -1));
    p.next = addDays(t, ok ? Math.max(2, p.level * 2) : 1);
    state.prog[q.key] = p;
    if(ok){
      if(state.wrong[q.key]){
        state.wrong[q.key].streak = Number(state.wrong[q.key].streak||0) + 1;
        if(state.wrong[q.key].streak >= 2) delete state.wrong[q.key];
      }
    }else{
      state.wrong[q.key] = { streak:0, day:t };
      if(state.wrongOrder.indexOf(q.key) < 0) state.wrongOrder.push(q.key);
      if(state.dayWrong.date !== t) state.dayWrong = { date:t, list:[] };
      if(state.dayWrong.list.indexOf(q.key) < 0) state.dayWrong.list.push(q.key);
      wrongRound.push(q.key);
      if(!recheckAdded && initialWrong.indexOf(q.key) < 0) initialWrong.push(q.key);
    }
    saveState();
    $('phrFeedback').innerHTML = '<b>'+esc(q.answer)+'</b>' + (q.tip ? ' · '+esc(q.tip) : '');
    $('phrFeedback').hidden = false;
    $('phrNext').hidden = false;
  }

  function addDays(dateStr, days){
    var p = String(dateStr).split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1]-1, p[2]+days));
    return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2);
  }

  function next(){
    idx++;
    if(idx < queue.length){ showQuestion(); return; }
    if(!recheckAdded && initialWrong.length){
      recheckAdded = true;
      var recheck = [];
      initialWrong.forEach(function(k){
        var w = allWords.filter(function(x){ return key(x) === k; })[0];
        var q = w && buildQuestion(w);
        if(q) recheck.push(q);
      });
      if(recheck.length){
        queue = queue.concat(recheck);
        showQuestion();
        return;
      }
    }
    else{
      $('phraseQuiz').hidden = true;
      $('phraseDone').hidden = false;
      var stillWrong = initialWrong.filter(function(k){ return !!state.wrong[k]; }).length;
      $('phrDoneText').textContent = '本轮 '+queue.length+' 题 · 错 '+stillWrong+' 题';
      $('phraseDone').querySelector('[data-phrase-mode="wrong"]').hidden = !stillWrong;
    }
  }

  function show(){
    document.querySelectorAll('.hub-shell, #studyView, #bankView').forEach(function(el){
      el.hidden = true;
    });
    var main = document.querySelector('main.container > .phrase-wrap') || $('phraseView');
    if(main){
      main.hidden = false;
      document.body.classList.add('phrase-mode');
    }
    renderHome();
    ensureReady().then(renderHome).catch(function(){});
  }

  function hide(){
    $('phraseView').hidden = true;
    document.body.classList.remove('phrase-mode');
    document.querySelector('.hub-shell').hidden = false;
  }

  function onClick(e){
    var t = e.target;
    if(!t || !t.closest) return;
    if(t.closest('[data-phrase-mode]')){
      t.closest('[data-phrase-mode]').setAttribute('aria-busy','true');
      start(t.closest('[data-phrase-mode]').getAttribute('data-phrase-mode'));
      return;
    }
    var opt = t.closest('[data-phr-opt]');
    if(opt){ answerAt(Number(opt.getAttribute('data-phr-opt'))); return; }
    if(t.closest('#phrNext')){ next(); return; }
    /* 退出只有一个动作：收掉词组全屏、回到背词。首页态（还没开始练）原先没有任何可点的退出，
       进得来退不出，所以把首页「返回」与答题态「结束」走同一条出口。 */
    if(t.closest('#phrExit')||t.closest('#phrHomeExit')){ hide(); if(window.__wbTabs) window.__wbTabs.show('study'); return; }
  }

  state = loadState();
  document.addEventListener('click', onClick);
  window.__phraseDrill = { show:show, hide:hide, start:start, home:renderHome };
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function(){
    if(window.__wbCur === 'phrase') show();
  });
  else if(window.__wbCur === 'phrase') show();
})();
