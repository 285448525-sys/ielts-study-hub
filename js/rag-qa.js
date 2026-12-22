/* AI 答疑（RAG）共享入口与对话框。
   入口：口语页 / 写作页页头 .rag-entry[data-rag-open]；对话调用 POST api/rag，必须携带登录态 X-Session。
   口径：回答只依据返回的 citations（站内题卡/模板/词库/评分标准），点击可跳站内出处；
   没命中时显示「知识库里没有」并提供站内入口；不改任何题库/写作/背词业务逻辑。 */
(function(){
  if(window.__ragQAReady) return;
  window.__ragQAReady = true;

  var SPARK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/></svg>';
  var TYPE_LABEL = { speaking_p1:'口语 P1', speaking_p2:'口语 P2', writing_template:'写作模板', wordbank:'真题词库', rubric:'评分标准', guide:'使用指南' };
  var layer = null, bodyEl = null, formEl = null, inputEl = null, sendEl = null, quickEl = null, ctxEl = null, hintEl = null;
  var sending = false, lastFocus = null, messages = [];

  function esc(s){
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
      return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];
    });
  }
  function attr(s){ return esc(s); }
  function token(){
    try{ return (typeof authToken === 'function') ? String(authToken() || '') : ''; }catch(e){ return ''; }
  }
  function pageKind(){
    var p = String(location.pathname || '');
    if(/speaking/i.test(p)) return 'speaking';
    if(/writing/i.test(p)) return 'writing';
    return '';
  }
  function currentContext(){
    var page = pageKind();
    if(page === 'speaking'){
      var id = '';
      try{
        var dv = document.getElementById('detailView');
        var shown = dv && !dv.hidden;
        if(shown && typeof curDetailId !== 'undefined' && curDetailId) id = String(curDetailId);
      }catch(e){}
      if(!id) return { page:'speaking' };
      var label = '当前口语题';
      try{
        if(typeof SPEAKING_BANK !== 'undefined' && Array.isArray(SPEAKING_BANK)){
          var s = SPEAKING_BANK.find(function(x){ return x.id === id; });
          if(s) label = (s.type || '口语') + ' · ' + (s.titleZh || s.titleEn || id);
        }
      }catch(e){}
      return { page:'speaking', speakingId:id, label:label };
    }
    if(page === 'writing'){
      var wid = '';
      try{
        var card = document.getElementById('detailCard');
        var wshown = card && !card.hidden;
        if(wshown && typeof curId !== 'undefined' && curId) wid = String(curId);
      }catch(e){}
      if(!wid) return { page:'writing' };
      var wlabel = '当前写作模板';
      try{
        if(typeof DATA !== 'undefined' && DATA && Array.isArray(DATA.writing)){
          var t = DATA.writing.find(function(x){ return x.id === wid; });
          if(t) wlabel = '模板 · ' + (t.title || wid) + (t.level ? '（' + t.level + '分）' : '');
        }
      }catch(e){}
      return { page:'writing', writingId:wid, label:wlabel };
    }
    return {};
  }
  function quickPrompts(ctx){
    var page = ctx.page || pageKind();
    var arr = [];
    if(ctx.speakingId) arr.push({ label:'这题怎么答', q:'这题怎么答？' });
    if(ctx.writingId) arr.push({ label:'这个模板怎么用', q:'这个模板怎么用？' });
    if(page === 'speaking') arr.push({ label:'P2 怎么串题', q:'P2 怎么串题？' });
    arr.push({ label:'该用哪个模板', q:'该用哪个模板？' });
    arr.push({ label: page === 'writing' ? '写作评分标准' : '口语评分标准', q: page === 'writing' ? '写作四项评分标准是什么？' : '口语评分标准有哪几项？' });
    return arr;
  }

  function build(){
    if(layer && document.body.contains(layer)) return;
    layer = document.createElement('div');
    layer.className = 'rag-layer';
    layer.id = 'ragLayer';
    layer.hidden = true;
    layer.innerHTML = ''
      + '<div class="rag-backdrop" data-rag-close></div>'
      + '<section class="rag-dialog" role="dialog" aria-modal="true" aria-labelledby="ragTitle">'
      +   '<header class="rag-head">'
      +     '<div class="rag-brand"><span class="rag-logo">' + SPARK + '</span><div><h2 id="ragTitle">AI 答疑</h2><p>基于站内题卡、模板与词库回答，附出处</p></div></div>'
      +     '<button type="button" class="rag-close" data-rag-close aria-label="关闭 AI 答疑">×</button>'
      +   '</header>'
      +   '<div class="rag-context" id="ragContext" hidden></div>'
      +   '<div class="rag-quick" id="ragQuick" aria-label="快捷提问"></div>'
      +   '<div class="rag-body" id="ragBody" aria-live="polite">'
      +     '<div class="rag-welcome" id="ragWelcome"><b>问吧，我先翻站内知识库再回答。</b>'
      +       '<ul><li>问口语：这题怎么答、P2 怎么串题、某道题卡怎么展开</li><li>问写作：动态图/观点型用哪套模板、评分标准是什么</li><li>问词库：题干高频词、阅读/听力原文词、高频词组的意思</li></ul>'
      +       '<div style="margin-top:10px;font-size:11.5px;color:var(--muted)">找不到会直接说「知识库里没有」，不会编。</div>'
      +     '</div>'
      +   '</div>'
      +   '<form class="rag-form" id="ragForm" autocomplete="off">'
      +     '<textarea id="ragInput" rows="1" maxlength="500" placeholder="问这题怎么答、该用哪个模板、P2 怎么串题、评分标准…" aria-label="输入你的问题"></textarea>'
      +     '<button class="rag-send" id="ragSend" type="submit">' + SPARK.replace('viewBox=', 'width="14" height="14" viewBox=') + '<span>问 AI</span></button>'
      +   '</form>'
      +   '<div class="rag-foot"><span>回答只依据站内知识库；出处可点到原题卡/模板/词库。</span><span id="ragHint"></span></div>'
      + '</section>';
    document.body.appendChild(layer);
    bodyEl = layer.querySelector('#ragBody');
    formEl = layer.querySelector('#ragForm');
    inputEl = layer.querySelector('#ragInput');
    sendEl = layer.querySelector('#ragSend');
    quickEl = layer.querySelector('#ragQuick');
    ctxEl = layer.querySelector('#ragContext');
    hintEl = layer.querySelector('#ragHint');

    layer.addEventListener('click', function(e){
      if(e.target.closest('[data-rag-close]')){ close(); return; }
      var chip = e.target.closest('.rag-chip');
      if(chip){ ask(chip.getAttribute('data-q')); return; }
      var ref = e.target.closest('.rag-cite-ref');
      if(ref){
        var n = ref.getAttribute('data-cite');
        var src = layer.querySelector('.rag-src[data-cite-index="' + n + '"]');
        if(src){ src.scrollIntoView({block:'nearest',behavior:'smooth'}); src.classList.add('rag-src-hot'); setTimeout(function(){ src.classList.remove('rag-src-hot'); }, 900); }
      }
    });
    formEl.addEventListener('submit', function(e){ e.preventDefault(); ask(inputEl.value); });
    inputEl.addEventListener('input', function(){
      inputEl.style.height = 'auto';
      inputEl.style.height = Math.min(118, Math.max(42, inputEl.scrollHeight)) + 'px';
    });
    inputEl.addEventListener('keydown', function(e){
      if(e.key === 'Enter' && !e.shiftKey && !e.isComposing){ e.preventDefault(); ask(inputEl.value); }
    });
    document.addEventListener('keydown', function(e){
      if(!layer || layer.hidden) return;
      if(e.key === 'Escape'){ e.preventDefault(); close(); return; }
      if(e.key === 'Tab'){
        var f = layer.querySelectorAll('button:not([disabled]), a[href], textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
        if(!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
        else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
      }
    });
  }

  function paintOpenState(){
    build();
    var ctx = currentContext();
    if(ctx.label){ ctxEl.hidden = false; ctxEl.innerHTML = '<span class="rag-context-chip">' + SPARK + '<span>' + esc(ctx.label) + '</span></span>'; }
    else { ctxEl.hidden = true; ctxEl.innerHTML = ''; }
    var items = quickPrompts(ctx);
    quickEl.innerHTML = items.map(function(it){
      return '<button type="button" class="rag-chip" data-q="' + attr(it.q) + '">' + esc(it.label) + '</button>';
    }).join('');
    hintEl.textContent = token() ? '' : '还没登录';
    if(!messages.length && !token()){
      var w = bodyEl.querySelector('#ragWelcome');
      if(w && !w.querySelector('.rag-login-card')){
        var d = document.createElement('div');
        d.className = 'rag-login-card';
        d.style.marginTop = '12px';
        d.innerHTML = '<span>AI 答疑需要登录后使用。</span><a href="login.html">去登录</a>';
        w.appendChild(d);
      }
    }
  }

  function open(){
    build();
    lastFocus = document.activeElement;
    paintOpenState();
    layer.hidden = false;
    document.body.classList.add('rag-modal-open');
    setTimeout(function(){ try{ inputEl.focus(); }catch(e){} }, 30);
  }
  function close(){
    if(!layer) return;
    layer.hidden = true;
    document.body.classList.remove('rag-modal-open');
    try{ if(lastFocus && lastFocus.focus) lastFocus.focus(); }catch(e){}
  }

  function scrollBottom(){
    if(!bodyEl) return;
    requestAnimationFrame(function(){ bodyEl.scrollTop = bodyEl.scrollHeight; });
  }
  function appendUser(text){
    var w = bodyEl.querySelector('#ragWelcome'); if(w) w.remove();
    var row = document.createElement('div');
    row.className = 'rag-msg user';
    row.innerHTML = '<div class="rag-bubble">' + esc(text).replace(/\n/g, '<br>') + '</div>';
    bodyEl.appendChild(row); scrollBottom();
  }
  function appendBotLoading(){
    var row = document.createElement('div');
    row.className = 'rag-msg bot';
    row.innerHTML = '<div class="rag-avatar">' + SPARK + '</div><div class="rag-stack"><div class="rag-loading"><span class="rag-dots"><i></i><i></i><i></i></span>正在查知识库并整理出处…</div></div>';
    bodyEl.appendChild(row); scrollBottom();
    return row;
  }
  function fmtAnswer(text){
    var out = esc(text || '');
    out = out.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
    out = out.replace(/\[([1-4])\]/g, '<span class="rag-cite-ref" data-cite="$1">[$1]</span>');
    out = out.replace(/\r?\n/g, '<br>');
    return out;
  }
  function sourcesHtml(citations, refused){
    if(!citations || !citations.length) return '';
    var h = '<div class="rag-sources"><div class="rag-sources-title">出处 · ' + citations.length + ' 个站内来源</div>';
    citations.forEach(function(c, i){
      var idx = c.index || (i + 1);
      var badge = TYPE_LABEL[c.type] || '站内';
      var href = String(c.link || '#');
      if(!/^[a-z0-9_./?-]+(?:[?#][^\s"']*)?$/i.test(href) || /^javascript:/i.test(href)) href = '#';
      h += '<a class="rag-src" data-cite-index="' + idx + '" href="' + attr(href) + '" target="_blank" rel="noopener">'
        + '<span class="rag-src-badge">' + esc(badge) + '</span>'
        + '<span class="rag-src-main"><span class="rag-src-title">' + esc(c.title || c.id) + '</span>'
        + (c.subtitle ? '<span class="rag-src-sub">' + esc(c.subtitle) + '</span>' : '')
        + '</span>'
        + '<span class="rag-src-ref">' + esc(c.ref || '') + '</span>'
        + '<span class="rag-src-go">打开 ↗</span></a>';
    });
    return h + '</div>';
  }
  function suggestionsHtml(list){
    if(!list || !list.length) return '';
    var h = '<div class="rag-suggestions">';
    list.forEach(function(s){
      var href = String(s.href || '');
      if(!/^[a-z0-9_./?-]+(?:[?#][^\s"']*)?$/i.test(href) || /^javascript:/i.test(href)) href = '#';
      h += '<a class="rag-suggestion" href="' + attr(href) + '"><b>' + esc(s.label || '去站内看看') + '</b><span>' + esc(s.desc || '') + '</span></a>';
    });
    return h + '</div>';
  }
  function replaceBotLoading(row, data){
    var stack = row.querySelector('.rag-stack');
    var answer = String(data.answer || '');
    var refused = !!data.refused;
    var meta = '';
    if(refused) meta = '知识库未命中 · 已直接拒答';
    else {
      var c = (data.citations || []).length;
      var ms = Number(data.latency_ms || 0);
      meta = '检索到 ' + c + ' 个来源' + (ms ? ' · ' + (ms / 1000).toFixed(1) + 's' : '');
    }
    stack.innerHTML = ''
      + '<div class="rag-bubble">' + fmtAnswer(answer)
      + (refused ? '<div class="rag-refuse-tip">↑ 没有可靠出处，不猜也不编</div>' : '')
      + '</div>'
      + sourcesHtml(data.citations || [], refused)
      + suggestionsHtml(data.suggestions || [])
      + '<div class="rag-meta">' + esc(meta) + '</div>';
    scrollBottom();
  }
  function loginCardHtml(){
    return '<div class="rag-login-card"><span>AI 答疑需要登录后使用。</span><a href="login.html">去登录</a></div>';
  }
  function errorText(j, status){
    var code = String((j && j.error) || '');
    if(code === 'rag_limit') return '今天的 AI 答疑次数用完了，明天再来。';
    if(code === 'ip_limit') return '今天这台设备的 AI 答疑次数到上限了，明天再来。';
    if(code === 'relay_not_configured') return '站内 AI 通道没配置好，请联系站长。';
    if(code === 'too_large' || code === 'empty_question') return (j && j.msg) || '问题格式不对，精简一下再试。';
    if(code === 'rate_limit' || /^upstream_/.test(code)) return 'AI 服务这会儿忙不过来，过一分钟再试。';
    return (j && j.msg) || ('AI 答疑暂时不可用（' + (status || '网络错误') + '），过一分钟再试。');
  }

  function ask(raw){
    var q = String(raw == null ? '' : raw).trim();
    if(!q || sending) return;
    build();
    inputEl.value = ''; inputEl.style.height = '42px';
    appendUser(q);
    if(!token()){
      var row0 = document.createElement('div'); row0.className = 'rag-msg bot';
      row0.innerHTML = '<div class="rag-avatar">' + SPARK + '</div><div class="rag-stack"><div class="rag-bubble">' + loginCardHtml() + '</div></div>';
      bodyEl.appendChild(row0); scrollBottom();
      return;
    }
    var loading = appendBotLoading();
    sending = true; sendEl.disabled = true; hintEl.textContent = '思考中…';
    var ctx = currentContext();
    var body = { question:q };
    if(ctx && (ctx.page || ctx.speakingId || ctx.writingId)) body.context = ctx;
    var ctrl = null, timer = null;
    try{ if(typeof AbortController === 'function'){ ctrl = new AbortController(); timer = setTimeout(function(){ ctrl.abort(); }, 50000); } }catch(e){}
    fetch('api/rag', {
      method:'POST',
      headers:{ 'Content-Type':'application/json', 'X-Session': token() },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function(res){
      return res.text().then(function(txt){
        var j = null; try{ j = JSON.parse(txt); }catch(e){}
        if(!res.ok) throw { httpStatus: res.status, data: j };
        return j || {};
      });
    }).then(function(j){
      if(timer) clearTimeout(timer);
      messages.push({ q:q, a:j });
      replaceBotLoading(loading, j);
    }).catch(function(err){
      if(timer) clearTimeout(timer);
      var stack = loading.querySelector('.rag-stack');
      var code = err && err.data ? String(err.data.error || '') : '';
      if(code === 'auth_required'){
        stack.innerHTML = '<div class="rag-bubble">' + loginCardHtml() + '</div>';
      } else {
        var text = (err && err.name === 'AbortError') ? 'AI 想得太久超时了，过一分钟再试；你的问题还在输入框上面。' : errorText(err && err.data, err && err.httpStatus);
        stack.innerHTML = '<div class="rag-bubble">' + fmtAnswer(text) + '</div>';
      }
      scrollBottom();
    }).finally(function(){
      sending = false; sendEl.disabled = false; hintEl.textContent = '';
      if(!token()) hintEl.textContent = '还没登录';
      scrollBottom();
      try{ inputEl.focus(); }catch(e){}
    });
  }

  document.addEventListener('click', function(e){
    var btn = e.target.closest && e.target.closest('[data-rag-open]');
    if(!btn) return;
    e.preventDefault();
    open();
  });
})();
