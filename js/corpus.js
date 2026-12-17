var dict = null; // {queue, idx, cfg, wrongList, total, correct, revealed}

// ---- Corpus table dictation draft (transient localStorage; survives switching away/refresh, not part of cloud sync) ----
var corDraftTimer = null;
function corDraftKey(){ return 'ielts_cor_dict_draft'; }
function loadCorDraft(){
  try{
    const raw = localStorage.getItem(corDraftKey());
    if(!raw) return null;
    const d = JSON.parse(raw);
    if(!d || (!d.checked && !d.inputs && !d.result)) return null;
    return d;
  }catch(e){ return null; }
}
function collectCorDraft(){
  const q = window.__writeQueue;
  if(!q) return null;
  const checked = (window.__writeChecked || []).slice();
  const inputs = {};
  document.querySelectorAll('#dictArea .write-row').forEach(row => {
    const id = row.dataset.id;
    const inp = row.querySelector('.write-en');
    if(inp && inp.value.trim()) inputs[id] = inp.value;
  });
  const wrEl = $('#writeResult');
  const resultHtml = (wrEl && wrEl.innerHTML) || '';   // The debounce timer may fire after switching away, when #writeResult is no longer in the DOM
  if(!checked.length && !Object.keys(inputs).length && !resultHtml) return null;
  return { checked, inputs, result: resultHtml, ts: Date.now() };
}
function saveCorDraft(){
  const d = collectCorDraft();
  if(!d){ try{ localStorage.removeItem(corDraftKey()); }catch(e){} return; }
  try{ localStorage.setItem(corDraftKey(), JSON.stringify(d)); }catch(e){}
}
function scheduleCorDraftSave(){
  if(corDraftTimer) clearTimeout(corDraftTimer);
  corDraftTimer = setTimeout(saveCorDraft, 400);
}
function clearCorDraft(){
  try{ localStorage.removeItem(corDraftKey()); }catch(e){}
  const note = $('#corDraftNote'); if(note) note.hidden = true;
}
function corAgoText(ts){
  const diff = Date.now() - (ts || 0);
  const m = Math.floor(diff / 60000);
  if(m < 1) return '刚刚';
  if(m < 60) return m + ' 分钟前';
  const h = Math.floor(m / 60);
  if(h < 24) return h + ' 小时前';
  return Math.floor(h / 24) + ' 天前';
}

let corpusSearch = '';
ready(() => {
  const on = (id, ev, fn) => { const el = document.getElementById(id); if(el) el.addEventListener(ev, fn); };
  const cs = document.getElementById('corpusSearch');
  if(cs) cs.addEventListener('input', () => { corpusSearch = cs.value.trim().toLowerCase(); renderList(); });
  on('importCorpus', 'click', importBulk);
  on('aiImportBtn', 'click', aiImportCorpus);
  on('addCorpus', 'click', addOne);
  bindEnterSubmit(document.getElementById('corEn'), document.getElementById('addCorpus'));   // 9/22: Enter adds immediately
  bindEnterSubmit(document.getElementById('corCn'), document.getElementById('addCorpus'));
  on('startDict', 'click', startDict);
  on('startWrite', 'click', startWrite);
  /* 10/12 evening revision: add-panel open/close + three-method tab switching (ID contract in the corpus.html dictView comment) */
  on('addToggle', 'click', openAddPanel);
  /* 🔴 CORPUS-UI-1 (fixed 10-27): this used to say `.add-tabs`, but the 10/25 Kimi visual upgrade changed the container class
     to `.kc-add-tabs` (corpus.html:243) → not a single selector matched, causing:
     ① tapping the three sub-tabs did nothing (could not switch to "Bulk paste" or "AI import");
     ② `.add-tabs button` in switchAddMode() was equally inert, `hidden` was never toggled,
        the two panels stayed hidden forever ⇒ users saw two blank areas.
     Tolerate both class names: `.kc-add-tabs` is the current class, `.add-tabs` covers the old structure (so a future class rename does not silently kill it again). */
  const ADD_TABS_SEL = '#addPanel .kc-add-tabs button, #addPanel .add-tabs button';
  document.querySelectorAll(ADD_TABS_SEL).forEach(b =>
    b.addEventListener('click', () => switchAddMode(b.getAttribute('data-amt'))));
  // Settings wiring: save settings to localStorage in real time (skip missing sliders and fall back to defaults so the whole script does not crash)
  const sRate = document.getElementById('sRate');
  if(sRate){
    const loadCfg = () => Object.assign({ rate:.9, repeat:3, intervalMs:2200, showCn:false, batchSize:10 }, DATA.settings.corpusCfg || {});
    const saveCfg = () => {
      DATA.settings.corpusCfg = {
        rate: parseFloat(sRate.value),
        repeat: parseInt(document.getElementById('sRepeat').value,10),
        intervalMs: parseInt(document.getElementById('sInterval').value,10),
        showCn: document.getElementById('sShowCn').checked,
        batchSize: parseInt(document.getElementById('sBatch').value,10)
      };
      hubSave();
    };
    // Dragging a slider fires input events at high frequency, and serializing all of DATA to disk would jank; debounce 300ms so it only persists after the user stops
    let _saveTimer = null;
    const scheduleSaveCfg = () => { if(_saveTimer) clearTimeout(_saveTimer); _saveTimer = setTimeout(saveCfg, 300); };
    const cfg = loadCfg();
    sRate.value = cfg.rate; document.getElementById('sRateTxt').textContent = cfg.rate.toFixed(2)+'x';
    document.getElementById('sRepeat').value = cfg.repeat; document.getElementById('sRepeatTxt').textContent = cfg.repeat+' 次';
    document.getElementById('sInterval').value = String(cfg.intervalMs);
    document.getElementById('sShowCn').checked = !!cfg.showCn;
    document.getElementById('sBatch').value = String(cfg.batchSize);
    sRate.addEventListener('input', () => { document.getElementById('sRateTxt').textContent = parseFloat(sRate.value).toFixed(2)+'x'; scheduleSaveCfg(); });
    document.getElementById('sRepeat').addEventListener('input', () => { document.getElementById('sRepeatTxt').textContent = parseInt(document.getElementById('sRepeat').value,10)+' 次'; scheduleSaveCfg(); });
    document.getElementById('sInterval').addEventListener('change', saveCfg);
    document.getElementById('sShowCn').addEventListener('change', saveCfg);
    document.getElementById('sBatch').addEventListener('change', saveCfg);
  }
  renderList();
});

function addOne(){
  const en = $('#corEn').value.trim(), cn = $('#corCn').value.trim();
  if(!en){ toast('先填英文句子'); return; }
  DATA.corpus.push({ id: uid(), en, cn });
  hubSave();
  $('#corEn').value = ''; $('#corCn').value = '';
  renderList(); toast('已添加');
}

function importBulk(){
  const raw = $('#bulkCorpus').value.trim(); if(!raw){ toast('粘贴内容后再导入'); return; }
  let added = 0, skipped = 0;
  const existing = new Set(DATA.corpus.map(c => c.en.toLowerCase()));
  raw.split(/\n/).forEach(line => {
    line = line.trim(); if(!line) return;
    let en = '', cn = '';
    const cjk = line.search(/[一-鿿]/);
    if(cjk >= 0){
      en = line.slice(0, cjk).replace(/[\s|/：:：\-—()]+$/, '').trim();
      cn = line.slice(cjk).replace(/^[\s|/：:：\-—()]+/, '').trim();
    } else {
      en = line;
    }
    if(!en) return;
    const key = en.toLowerCase();
    if(existing.has(key)){ skipped++; return; }
    existing.add(key);
    DATA.corpus.push({ id: uid(), en, cn });
    added++;
  });
  if(added){ hubSave(); $('#bulkCorpus').value = ''; renderList(); }
  let msg = added ? ('导入 ' + added + ' 句') : '没有识别到有效句子';
  if(skipped) msg += '，跳过重复 ' + skipped + ' 句';
  toast(msg); $('#importHint').textContent = msg;
}

function deleteCorpus(id){
  DATA.corpus = DATA.corpus.filter(c => c.id !== id);
  DATA.deletedIds = DATA.deletedIds || [];
  if(id != null && !DATA.deletedIds.includes(id)) DATA.deletedIds.push(id);
  hubSave(); renderList();
}

// AI smart import: paste phrases/words/sentences (English only is fine); AI splits each entry and matches Chinese meanings, then bulk-adds them to the corpus
async function aiImportCorpus(){
  const box = $('#aiImportBox');
  const raw = (box && box.value || '').trim();
  if(!raw){ toast('先粘贴要导入的内容'); return; }
  const btn = $('#aiImportBtn');
  const hint = $('#aiImportHint');
  btn.disabled = true; btn.textContent = 'AI 识别中…';
  if(hint) hint.textContent = '正在切分并匹配中文…';
  try{
    const messages = [
      { role:'system', content:
`你是雅思语料整理助手。用户输入一段要记忆的内容（可能是短语、单词、句子，可纯英文、可夹中文、可多行混合）。
请：1) 按语义切分成独立的「条目」（一个短语/词/句子=一条，不要把整段当一个条目）；2) 为每条给出准确的中文释义。
规则：若原文本已含中文释义，直接采用；若纯英文，根据雅思语境补贴切中文。条目原文保留英文原样（含标点）。
返回严格 JSON：{"items":[{"en":"英文原句/词","cn":"中文释义"}]}，只输出 JSON，无解释无围栏。` },
      { role:'user', content: raw }
    ];
    const content = await callRelay('translate', messages, 0.3);
    const r = aiJson(content);
    const items = (r && Array.isArray(r.items)) ? r.items : [];
    if(!items.length){ toast('AI 没识别出条目，换个格式再试'); if(hint) hint.textContent = '未识别到条目'; return; }
    const existing = new Set(DATA.corpus.map(c => c.en.toLowerCase()));
    let added = 0, skipped = 0;
    items.forEach(it => {
      const en = (it.en || '').trim();
      const cn = (it.cn || '').trim();
      if(!en) return;
      const key = en.toLowerCase();
      if(existing.has(key)){ skipped++; return; }
      existing.add(key);
      DATA.corpus.push({ id: uid(), en, cn });
      added++;
    });
    if(added){ hubSave(); renderList(); }
    let msg = added ? ('AI 导入 ' + added + ' 条') : '没有新增（可能都重复）';
    if(skipped) msg += '，跳过重复 ' + skipped + ' 条';
    toast(msg);
    if(hint) hint.textContent = msg;
    if(box) box.value = '';
  }catch(e){
    /* AI-ERR-RELAY-1 (11-01): previously `toast('AI import failed: ' + e.message)` threw the raw string
       returned by the site straight at the user. Now routed through the shared layer aiErrMsg(): plain language + next step + raw text only in console. */
    console.error('[corpus] AI 导入失败', e);
    const why = (typeof aiErrMsg === 'function') ? aiErrMsg(e) : '过一分钟可重试';
    toast('AI 导入失败：' + why);
    if(hint) hint.textContent = '导入失败：' + why;
  }finally{
    btn.disabled = false; btn.textContent = 'AI 识别并导入';
  }
}

function renderList(){
  let arr = DATA.corpus;
  if(corpusSearch){ arr = arr.filter(c => ((c.en||'')+' '+(c.cn||'')).toLowerCase().indexOf(corpusSearch) !== -1); }
  $('#corpusCount').textContent = arr.length;
  /* 10/12 evening revision: empty library → grey out both practice buttons (clicking would be pointless; standard Quizlet empty-state rule: create material before studying) */
  const has = arr.length > 0;
  ['startWrite','startDict'].forEach(id => {
    const b = document.getElementById(id); if(!b) return;
    b.disabled = !has;
    b.title = has ? '' : '先在下面添加句子';
  });
  const box = $('#corpusList');
  if(arr.length === 0){
    if(corpusSearch){ box.innerHTML = renderEmpty('没有匹配“'+escapeHtml(corpusSearch)+'”的句子。'); return; }
    /* Empty-state primary CTA: icon + one line + entry points for the three import methods (the old one-line hint "No sentences yet, import a few above" retired) */
    box.innerHTML = '<div class="cor-empty">'
      + '<div class="ce-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 12.5l9 5 9-5"/><path d="M3 17l9 5 9-5"/></svg></div>'
      + '<b>先把要默写的句子存进来</b>'
      + '<p>粘贴一段英文让 AI 自动切句补中文最快；也支持批量粘贴、一条一条加。<br>存好后上面两种练法随时开始。</p>'
      + '<button type="button" class="btn btn-primary" id="corEmptyAdd">＋ 添加句子</button>'
      + '</div>';
    const eb = document.getElementById('corEmptyAdd');
    if(eb) eb.addEventListener('click', openAddPanel);
    return;
  }
  /* 10/4 01:30 B version (she chose B at 23:37): table → two-column card list
     —— At 22:57 she reported the corpus table was "really cramped on mobile". With Chinese left and English right in a table at 375px, each column had only ~150px left,
        and IELTS long sentences (typically 15-30 words) were squeezed into vertical stacks. B version switches to cards: Chinese on top, English below, delete at top right.
     —— All IDs kept (corpusCount/corpusList); deletion still goes through deleteCorpus + confirm + tombstone. */
  const cards = arr.slice().reverse().map((c, i) => `
    <div class="cc-card">
      <div class="cc-body">
        <div class="cc-cn">${c.cn ? escapeHtml(c.cn) : '<span class="muted">（无中文）</span>'}</div>
        <div class="cc-en">${escapeHtml(c.en)}</div>
      </div>
      <button type="button" class="cc-del" data-cid="${escapeHtml(c.id)}" aria-label="删除这条语料" title="删除">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M6 6l1 14a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-14"/></svg>
      </button>
    </div>`).join('');
  box.innerHTML = `<div class="cc-list">${cards}</div>`;
  // 10/3: per-entry delete entry point (deleteCorpus existed all along but had no UI caller, so mis-imported sentences could not be cleaned up)
  box.querySelectorAll('[data-cid]').forEach(b => b.addEventListener('click', () => {
    if(confirm('确定删除这条语料？删除后它不会再出现在默写里。')) deleteCorpus(b.dataset.cid);
  }));
}

// ========== Dictation ==========
/* 10/12 evening revision: add-panel open/close (the old two-level nested <details> became flat tabs; the add entry is always one level deep)
   openAddPanel is called from the empty-state CTA and the list header's "+ Add sentence" */
function openAddPanel(){
  const p = document.getElementById('addPanel'); if(p) p.hidden = false;
  const t = document.getElementById('addToggle'); if(t) t.hidden = true;
  try{ const el = document.getElementById('corEn'); if(el && !p.hidden) el.focus({ preventScroll:true }); }catch(e){}
}
function switchAddMode(mode){
  /* CORPUS-UI-1: selector has the same source as the binding site (the hard-coded `.add-tabs` no longer exists in the DOM; see the comment above) */
  document.querySelectorAll('#addPanel .kc-add-tabs button, #addPanel .add-tabs button').forEach(b =>
    b.classList.toggle('active', b.getAttribute('data-amt') === mode));
  ['single','bulk','ai'].forEach(m => {
    const el = document.getElementById('amt-' + m); if(el) el.hidden = (m !== mode);
  });
}

function startDict(){
  if(DATA.corpus.length === 0){ toast('语料库是空的，先导入句子'); return; }
  const cfg = Object.assign({ rate:.9, repeat:3, intervalMs:2200, showCn:false, batchSize:10 }, DATA.settings.corpusCfg || {});
  let q = shuffle(DATA.corpus.slice());
  const bs = cfg.batchSize;
  if(bs > 0 && bs < q.length) q = q.slice(0, bs);
  dict = { queue: q, idx: 0, cfg, wrongList: [], total: 0, correct: 0, revealed: false };
  renderDictItem();
}

function renderDictItem(){
  if(!dict) return;
  if(dict.idx >= dict.queue.length){ return finishDict(); }
  const item = dict.queue[dict.idx];
  dict.revealed = false;
  const cfg = dict.cfg;
  $('#dictArea').innerHTML = `
    <div class="dict-card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <div class="score-badge">第 ${dict.idx+1} / ${dict.queue.length} 句</div>
        <div style="display:flex;gap:10px;align-items:center">
          <label style="font-size:12px;color:var(--muted)">
            <input type="checkbox" id="hintToggle" ${cfg.showCn?'checked':''}/> 中文提示
          </label>
        </div>
      </div>
      <div class="dict-head" style="margin-top:4px">
        <button class="btn" id="replayBtn"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:15px;height:15px;vertical-align:-2px;margin-right:5px" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.4 5.6a9 9 0 0 1 0 12.8"/></svg>播放</button>
        <div class="dict-meta">
          <div class="dict-voice"><label>语速</label>
            <input type="range" id="rRate" min="0.5" max="1.2" step="0.05" value="${cfg.rate}"/>
            <span id="rRateTxt">${cfg.rate.toFixed(2)}x</span></div>
          <div class="dict-voice"><label>次数</label>
            <input type="range" id="rRepeat" min="1" max="5" step="1" value="${cfg.repeat}"/>
            <span id="rRepeatTxt">${cfg.repeat} 次</span></div>
          <div class="dict-voice"><label>间隔</label>
            <select id="rInterval">
              <option value="1600">1.6s</option><option value="2200">2.2s</option>
              <option value="3000">3.0s</option><option value="4200">4.2s</option>
            </select></div>
        </div>
      </div>
      <div id="cnHint" style="text-align:center;color:var(--muted);margin:8px 0 6px;min-height:20px;font-size:14px">${cfg.showCn && item.cn ? '中文：'+escapeHtml(cfg.showCn?item.cn:'') : ''}</div>
      <textarea id="dictInput" class="q-input" style="width:100%;max-width:none;height:86px;font-size:16px;line-height:1.6" placeholder="把听到的整句写下来，按 Enter 提交核对…" spellcheck="false"></textarea>
      <div class="dict-actions">
        <button class="btn" id="skipBtn"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:15px;height:15px;vertical-align:-2px;margin-right:5px" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>跳过 / 看答案</button>
        <button class="btn btn-primary" id="checkBtn">确认核对</button>
      </div>
      <div id="dictResult" style="margin-top:14px"></div>
    </div>`;
  // Runtime settings
  $('#rInterval').value = String(cfg.intervalMs);
  $('#rRate').addEventListener('input', () => {
    $('#rRateTxt').textContent = parseFloat($('#rRate').value).toFixed(2)+'x';
    dict.cfg.rate = parseFloat($('#rRate').value); DATA.settings.corpusCfg = dict.cfg; hubSave();
  });
  $('#rRepeat').addEventListener('input', () => {
    $('#rRepeatTxt').textContent = parseInt($('#rRepeat').value,10)+' 次';
    dict.cfg.repeat = parseInt($('#rRepeat').value,10); DATA.settings.corpusCfg = dict.cfg; hubSave();
  });
  $('#rInterval').addEventListener('change', () => {
    dict.cfg.intervalMs = parseInt($('#rInterval').value,10); DATA.settings.corpusCfg = dict.cfg; hubSave();
  });
  $('#hintToggle').addEventListener('change', () => {
    const on = $('#hintToggle').checked; dict.cfg.showCn = on; DATA.settings.corpusCfg = dict.cfg; hubSave();
    $('#cnHint').textContent = on && item.cn ? '中文：'+item.cn : '';
  });
  // Interactions
  $('#replayBtn').addEventListener('click', () => playSentence(item.en));
  $('#skipBtn').addEventListener('click', () => checkSent(item, '', true));
  $('#checkBtn').addEventListener('click', () => { const v = ($('#dictInput').value||'').trim(); checkSent(item, v, !v); });
  $('#dictInput').addEventListener('keydown', e => {
    if(e.key === 'Enter' && !e.ctrlKey && !e.shiftKey){
      e.preventDefault();
      const v = ($('#dictInput').value||'').trim(); checkSent(item, v, !v);
    }
  });
  setTimeout(() => {
    const di = $('#dictInput');
    if(!di || !dict) return;   // Skip focusing playback if the user switched away or soft-navigation reloaded within 150ms
    di.focus(); playSentence(item.en);
  }, 150);
}

function playSentence(text){
  try{
    const cfg = dict.cfg;
    window.speechSynthesis.cancel();
    let n = 0;
    const run = () => {
      if(n++ >= cfg.repeat) return;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US'; u.rate = cfg.rate;
      window.speechSynthesis.speak(u);
      setTimeout(run, cfg.intervalMs);
    };
    run();
  }catch(e){}
}

function checkSent(item, userVal, skipped){
  if(dict.revealed) return; dict.revealed = true; dict.total++;
  const norm = s => s.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const ref = norm(item.en), usr = norm(userVal);
  const usrSet = new Set(usr);
  let matched = 0; const missed = [];
  ref.forEach(w => { if(usrSet.has(w)) matched++; else missed.push(w); });
  const acc = ref.length ? Math.round(matched / ref.length * 100) : 0;
  const ok = acc === 100;
  if(ok) dict.correct++;
  else dict.wrongList.push({ id:item.id, en:item.en, cn:item.cn||'', user:userVal, skipped, matched, missed, acc });

  // Color-code user input vs the original sentence
  const usrHtml = usr.map(w => ref.includes(w.toLowerCase())
    ? `<span class="w correct">${escapeHtml(w)}</span>`
    : `<span class="w wrong">${escapeHtml(w)}</span>`).join(' ');
  const refHtml = ref.map(w => usr.includes(w.toLowerCase())
    ? `<span class="w ref">${escapeHtml(w)}</span>`
    : `<span class="w miss">${escapeHtml(w)}</span>`).join(' ');

  const color = acc >= 80 ? 'var(--med)' : (acc >= 50 ? 'var(--warn)' : 'var(--danger)');
  $('#dictResult').innerHTML = `
    <div class="dict-result-card ${ok?'ok':'bad'}">
      <div class="bar-row"><div class="bar-info"><span>准确率</span><span style="color:${color};font-weight:700">${acc}%</span></div>
        <div class="bar-track"><div class="bar-fill" style="width:${acc}%;background:${color}"></div></div></div>
      <div style="margin-top:12px">
        <div class="muted" style="font-size:12px;margin-bottom:4px">你写的（标绿=写对，标红=写错）：</div>
        <div class="sent-row">${skipped?'<span class="muted">（未作答）</span>':usrHtml}</div>
        <div class="muted" style="font-size:12px;margin:12px 0 4px">原句（标红=你漏掉的词，共漏 ${missed.length} 个）：</div>
        <div class="sent-row">${refHtml}</div>
        ${item.cn ? `<div class="muted" style="margin-top:10px;font-size:13px">中文：${escapeHtml(item.cn)}</div>` : ''}
        ${missed.length ? `<div style="margin-top:10px"><span class="muted" style="font-size:12px">漏掉 / 写错的词：</span> ${missed.map(w=>`<span class="badge down">${escapeHtml(w)}</span>`).join(' ')}</div>` : ''}
      </div>
      <div class="dict-result-actions">
        <button class="btn" id="playAgainBtn"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:15px;height:15px;vertical-align:-2px;margin-right:5px" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.4 5.6a9 9 0 0 1 0 12.8"/></svg>再听一遍</button>
        <button class="btn btn-primary" id="nextBtn">下一句 →</button>
      </div>
    </div>`;
  $('#playAgainBtn').addEventListener('click', () => playSentence(item.en));
  $('#nextBtn').addEventListener('click', () => { dict.idx++; renderDictItem(); });
}

/* ========== Table dictation (write English from Chinese) ==========
   After clicking "Table dictation": the corpus table enters dictation mode — the English column is hidden and replaced by one input per row (the Chinese column serves as the prompt);
   after submission, AI grades it row by row, and the results are written back into the English column with color coding. */
function startWrite(){
  if(DATA.corpus.length === 0){ toast('语料库是空的，先导入句子'); return; }
  // Draft restore: if the last dictation was unfinished, go straight into the dictation view and restore it
  const draft = loadCorDraft();
  if(draft && draft.checked && draft.checked.length){
    const q = DATA.corpus.filter(c => draft.checked.indexOf(c.id) >= 0);
    window.__writeQueue = q;
    window.__writeChecked = draft.checked.slice();
    renderWrite(q);
    // Restore inputs + results + notice bar
    if(draft.inputs){
      document.querySelectorAll('#dictArea .write-row').forEach(row => {
        const id = row.dataset.id; const inp = row.querySelector('.write-en');
        if(inp && draft.inputs[id] != null) inp.value = draft.inputs[id];
      });
    }
    if(draft.result){ $('#writeResult').innerHTML = draft.result; }
    const note = $('#corDraftNote');
    if(note){ note.hidden = false; const ago = $('#corDraftNoteAgo'); if(ago) ago.textContent = corAgoText(draft.ts); }
    return;
  }
  renderWritePick();
}

// Sentence selection step: list all corpus entries, let the user check the sentences to dictate, then enter table dictation after confirming
function renderWritePick(){
  const all = DATA.corpus.slice().reverse();
  const rows = all.map((c, i) => `
    <tr class="pick-row" data-id="${c.id}">
      <td class="cor-idx"><input type="checkbox" class="cor-pick-chk" data-id="${c.id}" checked></td>
      <td class="cor-cell cor-cn">${c.cn ? escapeHtml(c.cn) : '<span class="muted">（无中文）</span>'}</td>
      <td class="cor-cell cor-en">${escapeHtml(c.en)}</td>
    </tr>`).join('');
  $('#dictArea').innerHTML = `
    <div class="write-card">
      <div class="card-head" style="margin-bottom:10px">
        <div class="score-badge">选择要默写的句子（<span id="corPickCount">${all.length}</span> / ${all.length} 句已选）</div>
        <button class="btn" id="writePickCancel" type="button">← 返回</button>
      </div>
      <p class="muted" style="font-size:13px;margin:0 0 10px">勾选你想默写的句子，默认全选。确认后进入「看中文写英文」表格默写（英文列隐藏）。</p>
      <div style="max-height:46vh;overflow:auto;border:1px solid var(--line);border-radius:var(--radius)">
        <table class="corpus-table write-table">
          <thead><tr><th style="width:42px">默</th><th>中文</th><th>英文</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="dict-actions" style="margin-top:12px">
        <button class="btn" id="corPickAll" type="button">全选</button>
        <button class="btn" id="corPickNone" type="button">全不选</button>
        <button class="btn btn-primary" id="corPickConfirm" type="button">确认并开始默写 →</button>
      </div>
    </div>`;
  const updateCount = () => {
    const n = document.querySelectorAll('#dictArea .cor-pick-chk:checked').length;
    const el = $('#corPickCount'); if(el) el.textContent = n;
  };
  document.querySelectorAll('#dictArea .cor-pick-chk').forEach(c => c.addEventListener('change', updateCount));
  $('#corPickAll').addEventListener('click', () => { document.querySelectorAll('#dictArea .cor-pick-chk').forEach(c => c.checked = true); updateCount(); });
  $('#corPickNone').addEventListener('click', () => { document.querySelectorAll('#dictArea .cor-pick-chk').forEach(c => c.checked = false); updateCount(); });
  $('#writePickCancel').addEventListener('click', () => { $('#dictArea').innerHTML = ''; });
  $('#corPickConfirm').addEventListener('click', () => {
    const ids = [];
    document.querySelectorAll('#dictArea .cor-pick-chk').forEach(c => { if(c.checked) ids.push(c.dataset.id); });
    if(!ids.length){ toast('至少勾选一句'); return; }
    const q = DATA.corpus.filter(c => ids.indexOf(c.id) >= 0);
    window.__writeChecked = ids.slice();
    window.__writeQueue = q;
    renderWrite(q);
  });
}

function renderWrite(q, cfg){
  // Reuse the corpus table structure: Chinese on the left (prompt) + English on the right (dictation input), compact table
  const rows = q.map((it, i) => `
    <tr class="write-row" data-id="${it.id}">
      <td class="cor-idx">${i + 1}</td>
      <td class="cor-cell cor-cn">${it.cn ? escapeHtml(it.cn) : '<span class="muted">（无中文）</span>'}</td>
      <td class="cor-cell cor-en-write">
        <input class="write-en" data-id="${it.id}" placeholder="写出英文…" spellcheck="false" />
        <button class="write-play" data-play="${escapeHtml(it.en)}" title="听发音" type="button">🔊</button>
        <div class="write-fb" data-id="${it.id}" hidden></div>
      </td>
    </tr>`).join('');
  $('#dictArea').innerHTML = `
    <div class="write-card">
      <div class="card-head" style="margin-bottom:10px">
        <div class="score-badge">表格默写 · 看中文写英文（${q.length} 句）</div>
        <button class="btn" id="writeExit" type="button">← 退出默写</button>
      </div>
      <div id="corDraftNote" class="dict-draft-note" hidden style="margin-bottom:10px;padding:9px 12px;background:var(--primary-soft);border:1px solid var(--primary);border-radius:var(--radius);font-size:13px;color:var(--ink);display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span>📝 已恢复上次没默完的内容（<span id="corDraftNoteAgo">刚刚</span>保存的草稿）</span>
        <button class="btn btn-sm" id="corDiscardDraft" type="button" style="margin-left:auto">放弃草稿</button>
      </div>
      <table class="corpus-table write-table">
        <thead><tr><th class="cor-idx">#</th><th>中文（提示）</th><th>英文（默写）</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="dict-actions" style="margin-top:12px">
        <button class="btn" id="writeReveal" type="button">显示全部答案</button>
        <button class="btn btn-primary" id="writeSubmit" type="button">提交批改（AI）</button>
      </div>
      <div id="writeResult" style="margin-top:14px"></div>
    </div>`;

  document.querySelectorAll('#writeList .write-play, #dictArea .write-play').forEach(b =>
    b.addEventListener('click', () => speak(b.dataset.play, 'en-US')));
  $('#writeExit').addEventListener('click', () => { $('#dictArea').innerHTML = ''; });
  $('#writeReveal').addEventListener('click', () => {
    const q2 = window.__writeQueue;
    document.querySelectorAll('#dictArea .write-row').forEach((row,i) => {
      const inp = row.querySelector('.write-en');
      if(!inp.value.trim()) inp.value = q2[i].en;
    });
  });
  $('#writeSubmit').addEventListener('click', () => gradeWrite(q, cfg));
  // 9/22 Zhizhi: pressing Enter in any dictation box grades immediately (gradeWrite has a 3s self-healing debounce to prevent repeated AI requests from rapid clicks)
  document.querySelectorAll('#dictArea .write-en').forEach(inp => bindEnterSubmit(inp, $('#writeSubmit')));
  // Input change → debounced draft save (resumes after switching away/refresh)
  document.querySelectorAll('#dictArea .write-en').forEach(inp => inp.addEventListener('input', scheduleCorDraftSave));
  const dd = $('#corDiscardDraft');
  if(dd) dd.addEventListener('click', () => { clearCorDraft(); document.querySelectorAll('#dictArea .write-en').forEach(inp => inp.value = ''); $('#writeResult').innerHTML = ''; toast('已放弃草稿'); });
}

async function gradeWrite(q, cfg){
  if(window.__cwBusy) return;   // 9/22: Enter/rapid-click debounce (3s self-healing, does not lock out re-grading)
  window.__cwBusy = true;
  setTimeout(() => { window.__cwBusy = false; }, 3000);
  const rows = document.querySelectorAll('#dictArea .write-row');   // Fix: #writeList no longer exists; the rows are actually inside #dictArea
  const items = [];
  rows.forEach((row, i) => {
    const inp = row.querySelector('.write-en');
    items.push({ id: q[i].id, en: q[i].en, cn: q[i].cn || '', user: (inp.value || '').trim() });
  });
  const resBox = $('#writeResult');
  resBox.innerHTML = '<div class="ts-load">AI 正在逐句批改…</div>';

  // First do a reliable basic word-level diff (no network dependency), used as fallback and merged with AI results
  const norm = s => (s||'').toLowerCase().replace(/[^a-z0-9\s]/g,'').replace(/\s+/g,' ').trim().split(' ').filter(Boolean);
  const base = items.map(it => {
    const ref = norm(it.en), usr = norm(it.user);
    const usrSet = new Set(usr);
    let matched = 0; const missed = [];
    ref.forEach(w => { if(usrSet.has(w)) matched++; else missed.push(w); });
    const acc = ref.length ? Math.round(matched/ref.length*100) : 0;
    return { ...it, acc, missed };
  });

  let aiNotes = {};
  /* 🔴 Late night 10/20: this used to check relayToken (a field from the bring-your-own-key era, retired 10/1) → even logged-in users could not get
     AI sentence-by-sentence grading and only saw the local word diff. Now checks aiAvailable() (the unified check in common-ai.js). */
  if(aiAvailable()){
    try{
      let lines = '';
      items.forEach((it,i) => { lines += (i+1) + '. 标准：' + it.en + '\n学生：' + (it.user || '（空）') + '\n\n'; });
      const messages = [
        { role:'system', content:
`你是雅思默写批改。给定「标准英文」和「学生默写」，逐句找英文单词层面的差异。
规则：只比对英文单词序列（小写、去标点），标点/空格/符号差异不算错；连字符豁免（short-lived / short lived / shortlived 视为同）。
返回严格 JSON：{"results":[{"loc":"1","wrong":"学生写法(漏写则空)","right":"正确写法","type":"漏写|错词|拼写","note":""}],"overall":""}。
无错则该条 results 不含此项。只输出 JSON，无解释无围栏。` },
        { role:'user', content: lines }
      ];
      const content = await callRelay('dictation_check', messages, 0.3);
      const r = aiJson(content);
      if(r && Array.isArray(r.results)){
        r.results.forEach(x => { if(x && x.loc) aiNotes[String(x.loc)] = x; });
      }
    }catch(e){ /* If AI fails, fall back to the basic diff; grading is unaffected */ }
  }

  let okCount = 0;
  const html = base.map((it, i) => {
    const ai = aiNotes[String(i+1)];
    const ok = it.acc === 100;
    if(ok) okCount++;
    const missHtml = it.missed.length
      ? `<div class="write-res-line"><span class="muted">漏掉：</span> ${it.missed.map(w=>`<span class="badge down">${escapeHtml(w)}</span>`).join(' ')}</div>` : '';
    const aiLine = ai && ai.note
      ? `<div class="write-res-line muted">AI：${escapeHtml(ai.note)}</div>` : '';
    return `<div class="write-result-row ${ok?'ok':'bad'}">
      <div class="write-res-line"><b>${escapeHtml(it.cn || '（无中文）')}</b> · 准确率 ${it.acc}%${ok?' ✅':''}</div>
      <div class="write-res-line">你的：<span style="color:${ok?'var(--med)':'var(--danger)'}">${escapeHtml(it.user||'（未作答）')}</span></div>
      <div class="write-res-line muted">正确：${escapeHtml(it.en)}</div>
      ${missHtml}${aiLine}
    </div>`;
  }).join('');

  const summary = `<div class="dict-result-actions" style="justify-content:flex-start;margin-bottom:10px">
    <div class="stat-row" style="margin-right:16px">本次 <b>${q.length}</b> 句 · 全对 <b style="color:var(--med)">${okCount}</b></div>
    <button class="btn btn-primary" id="writeRestart">再来一轮</button>
  </div>`;
  resBox.innerHTML = summary + html;
  const rb = document.getElementById('writeRestart');
  if(rb) rb.addEventListener('click', startWrite);
  // In-table display: show the correct English + accuracy below each row's English column (keeps the table-dictation layout and context)
  base.forEach((it, i) => {
    const row = document.querySelector('#dictArea .write-row[data-id="' + (q[i] && q[i].id) + '"]');
    if(!row) return;
    const fb = row.querySelector('.write-fb');
    if(!fb) return;
    const ok = it.acc === 100;
    const ai = aiNotes[String(i + 1)];
    fb.hidden = false;
    fb.className = 'write-fb ' + (ok ? 'ok' : 'bad');
    fb.innerHTML = '正确：' + escapeHtml(it.en) + ' · ' + it.acc + '%' + (ok ? ' ✅' : '')
      + (it.missed.length ? ' · 漏：' + it.missed.map(w => escapeHtml(w)).join(' ') : '')
      + (ai && ai.note ? ' · <span class="muted">' + escapeHtml(ai.note) + '</span>' : '');
  });
  clearCorDraft();   // Grading complete → this dictation session ends, clear the draft
}

function finishDict(){
  const acc = dict.total ? Math.round(dict.correct / dict.total * 100) : 0;
  const wrong = dict.wrongList;
  let body = `
    <div class="dict-summary">
      <div class="dict-score-ring" style="--pct:${acc}%">
        <div class="dict-score-num">${acc}<span>%</span></div>
        <div class="muted" style="font-size:12px">句子正确率</div>
      </div>
      <div class="dict-stats">
        <div class="stat-row"><span>本次句数</span><b>${dict.total}</b></div>
        <div class="stat-row"><span>全对</span><b style="color:var(--med)">${dict.correct}</b></div>
        <div class="stat-row"><span>错 / 跳过</span><b style="color:var(--danger)">${dict.total-dict.correct}</b></div>
        <div class="stat-row"><span>平均词准确率</span><b>${wrong.length?Math.round(wrong.reduce((a,w)=>a+(w.acc||0),0)/wrong.length)+'%':'—'}</b></div>
      </div>
    </div>
    <div class="dict-result-actions" style="justify-content:center;margin:14px 0">
      <button class="btn" id="exitBtn">返回</button>
      ${wrong.length?'<button class="btn btn-med" id="redoWrong"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:15px;height:15px;vertical-align:-2px;margin-right:5px" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg>重练错句</button>':''}
      <button class="btn btn-primary" id="restartBtn">再来一轮</button>
    </div>`;
  if(wrong.length){
    body += `<div class="card" style="margin-top:14px;background:rgba(248,113,113,.04);border:1px solid rgba(248,113,113,.2)">
      <h3 style="margin:0 0 10px;color:var(--danger)">错句清单（${wrong.length} 句）</h3>
      <div>` + wrong.map((w,i) => `
        <div class="corpus-item" style="align-items:flex-start">
          <button class="plan-del" data-replay="${i}" title="播放"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:15px;height:15px;vertical-align:-2px" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.4 5.6a9 9 0 0 1 0 12.8"/></svg></button>
          <div class="corpus-text" style="flex:1;min-width:0">
            <div>${escapeHtml(w.en)}</div>
            <div class="muted" style="font-size:12px;margin-top:4px">
              词准确率 <b>${w.acc}%</b> · 漏词 ${w.missed.length} 个
              ${w.skipped?' <span class="badge down">跳过</span>':''}
              ${w.cn?'<br>中文：'+escapeHtml(w.cn):''}
            </div>
            ${w.missed.length?`<div style="margin-top:6px">${w.missed.map(m=>`<span class="badge down">${escapeHtml(m)}</span>`).join(' ')}</div>`:''}
          </div>
        </div>`).join('') + '</div></div>';
  }
  $('#dictArea').innerHTML = body;
  const eb = document.getElementById('exitBtn');
  if(eb) eb.addEventListener('click', () => { $('#dictArea').innerHTML=''; dict=null; });
  const rb = document.getElementById('restartBtn');
  if(rb) rb.addEventListener('click', startDict);
  const rw = document.getElementById('redoWrong');
  if(rw) rw.addEventListener('click', () => {
    const cfg = dict.cfg;
    dict = { queue: wrong.slice(), idx:0, cfg, wrongList:[], total:0, correct:0, revealed:false };
    // redo uses the original sentence object (needs en/cn); the wrong element already carries these fields
    toast('已进入错句重练：'+wrong.length+' 句');
    renderDictItem();
  });
  document.querySelectorAll('[data-replay]').forEach(b => {
    b.addEventListener('click', () => {
      const w = wrong[parseInt(b.dataset.replay,10)];
      playSentence(w.en);
    });
  });
}

function shuffle(a){ for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; }
function speak(text, lang){ try{ const u=new SpeechSynthesisUtterance(text); u.lang=lang; window.speechSynthesis.cancel(); window.speechSynthesis.speak(u);}catch(e){} }

/* ===== Corpus merge: long-sentence breakdown + error book (the only entry point for the error book: corpus.html's Error tab; errorbook.html is only a redirect page) ===== */
/* Error book: paste AI explanations into one big box → AI structures them → auto-archive + error-cause filter stats
   Data structure (kind:'ai', since design/85):
   { id, date, kind:'ai', known, source,
     title, qtype, trap, myAnswer, correctAnswer,
     questionText, passageSnippet, translation,
     keyReasoning:{relation,evidence,compare}, rule,
     structureAnalysis:{wordByWord:[],answerNote}, words:[], raw }
   Compatible with old data kind:'question' / 'word' / 'capture' (read-only rendering, no data-entry form anymore);
   old kind:'ai' without the new fields falls back to cardHtml rendering (the old answerNote moves into the core-ruling section). */

/* ===================== Long-sentence breakdown: mode constants and prompts (must sit before ready(, TDZ iron rule) ===================== */
/* Sentence-structure breakdown (default mode for the commercial version): backbone + components + logical signals + question-setter's perspective */
var SYS_STRUCT = `你是一位资深雅思阅读教学老师。用户给你一个来自雅思阅读的长难句，请做「句子结构拆解」，输出以下 JSON（不要前言、不要解释、不要 markdown 围栏）：

{"backboneParts":{"subject":"主语（原句照抄）","verb":"谓语或核心动词（原句照抄）","object":"宾语或核心观点（原句照抄；是从句就整段带上）"},
"backbone":"句子主干：主谓宾核心，保留原词，可用 … 截断修饰成分",
"clauses":[{"text":"从句/插入语等修饰成分原文","type":"宾语从句","role":"一句话：它说明/修饰的是什么"}],
"signals":[{"word":"逻辑信号词","logic":"转折","exam":"一句话：命题人常用它怎么设坑"}],
"translation":"自然通顺的中文译文",
"keyWords":[{"en":"考点词","cn":"中文释义","note":"考点：同义替换/熟词僻义，及题目里怎么考"}],
"examLens":"命题人视角，1-2 句：这句话最可能出什么题型，答案藏在哪个成分里"}

要求：
1. clauses 的 type 必须用标准语法术语：主语从句/宾语从句/表语从句/同位语从句/定语从句/状语从句/插入语/倒装/强调/并列结构/分词短语；句子简单没有从句就给空数组。
2. signals 只挑真正影响解题的逻辑词（however/while/yet/whereas/because/in contrast 等），没有就空数组。
3. keyWords 提取 3-6 个，note 必须具体（例：「pose 与 present/constitute 构成同义替换，判断题常考」），不写"重要词汇"这类空话。
4. examLens 是本产品与普通翻译工具拉开差距的核心：站到出题人角度写，不许写"这句话很难"这类无信息量评价。
5. 全部简体中文，英文片段保留英文。
6. backboneParts 的三段必须**从原句照抄原词**，不许改写、不许换词、不许自己补字；作宾语的若是从句（that…/wh-…），整段放进 object。这一段前端要按「谁 / 做什么 / 核心观点」上三色，抄错就画错。`;

var LS_MODE_KEY = 'corpus_ls_mode';   // 'struct' (default) | 'si' (simultaneous interpretation, Zhizhi's personal mode)
function lsMode(){
  try{ return localStorage.getItem(LS_MODE_KEY) === 'si' ? 'si' : 'struct'; }catch(e){ return 'struct'; }
}
function setLsMode(m){
  try{ localStorage.setItem(LS_MODE_KEY, m === 'si' ? 'si' : 'struct'); }catch(e){}
  const seg = document.getElementById('lsModeSeg');
  /* CORPUS-PANEL-REDESIGN-1: the final design's segmented control lights up via .on (the old .active is kept alongside, harmless, in case other paths read it) */
  if(seg) seg.querySelectorAll('button').forEach(b => {
    const on = b.dataset.lsmode === lsMode();
    b.classList.toggle('on', on);
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

ready(() => {
  /* Sub-tab switching: Long sentences / Error book / Listening dictation (Long sentences first by default; null guard for redirect-page scenarios) */
  /* design/85: extracted into switchCorpusSub so the #eb hash can jump straight to the Error tab (landing target of the errorbook.html redirect page) */
  function switchCorpusSub(s){
    const wordTabs = document.querySelectorAll('#wordTabs [data-sub]');
    wordTabs.forEach(x => x.classList.toggle('active', x.dataset.sub === s));
    const ls = $('#lsView'), eb = $('#ebView'), dict = $('#dictView');
    if(ls) ls.hidden = (s !== 'ls');
    if(eb) eb.hidden = (s !== 'eb');
    if(dict) dict.hidden = (s !== 'dict');
    if(s === 'ls' && typeof renderHistory === 'function') renderHistory();
    if(s === 'dict' && typeof renderList === 'function') renderList();
  }
  window.__switchCorpusSub = switchCorpusSub;
  document.querySelectorAll('#wordTabs [data-sub]').forEach(b => b.addEventListener('click', () => switchCorpusSub(b.dataset.sub)));
  if(location.hash === '#eb') switchCorpusSub('eb');
  /* 🔴 10-23 T-001: top-bar secondary menu "Sentences" lands on the right sub-pane (?sub=ls|eb|dict).
     Read the parameter only → call the existing switching function above; do not rewrite any switching logic.
     Prefer the sessionStorage token (during soft navigation location.search is not updated yet; see common.js tbSubPending).
     ⚠️ Must setTimeout(0) so it runs after the ready synchronous body: render() and other initialization come later,
        and switching in place would be overwritten (observed: ?sub=dict landing still stayed on "Long sentences"). */
  setTimeout(function(){
    try{
      const _tbSub = (typeof tbSubPending === 'function') ? tbSubPending('corpus') : '';
      if(_tbSub === 'ls' || _tbSub === 'eb' || _tbSub === 'dict') switchCorpusSub(_tbSub);
    }catch(e){}
  }, 0);

  /* Error book */
  $('#ebAnalyze').addEventListener('click', analyzeEntry);
  $('#ebRaw').addEventListener('click', saveRawEntry);
  render();

  /* 10/2 major revision (she approved): filter/search controls removed entirely — the list is just a reverse-chronological card stream, no bindings needed */

  /* Long-sentence breakdown */
  /* P1 specialization: breakdown-mode switch (structure breakdown by default; simultaneous interpretation is the personal mode); remembered in localStorage across refresh */
  const lsSeg = document.getElementById('lsModeSeg');
  if(lsSeg){
    lsSeg.querySelectorAll('button').forEach(b => {
      const on = b.dataset.lsmode === lsMode();
      b.classList.toggle('on', on);
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    lsSeg.addEventListener('click', e => {
      const btn = e.target.closest('button[data-lsmode]');
      if(btn) setLsMode(btn.dataset.lsmode);
    });
  }
  $('#analyzeBtn').addEventListener('click', analyze);
  bindEnterSubmit($('#sentInput'), $('#analyzeBtn'));   // 9/22 Zhizhi: Enter breaks it down immediately
  $('#copyBtn').addEventListener('click', copyResult);
  renderHistory();
  // Global shortcut: S saves the currently hovered word
  document.addEventListener('keydown', e => {
    if((e.key === 's' || e.key === 'S') && _hoveredWord && !e.ctrlKey && !e.altKey && !e.metaKey){
      const tag = e.target && e.target.tagName;
      if(tag === 'INPUT' || tag === 'TEXTAREA') return;
      e.preventDefault();
      saveWord(_hoveredWord.en, _hoveredWord.cn);
    }
  });
});

/* ---------- Entry ---------- */
/* Return value: true = archived successfully (caller may safely delete the old record); false = not archived, original data must be kept */
async function analyzeEntry(){
  const box = $('#ebInput');
  const text = box.value.trim();
  if(text.length < 15){ toast('内容太短，把你的错题笔记整段贴进来'); return false; }

  const btn = $('#ebAnalyze');
  const btnHtml = btn.innerHTML;
  const load = $('#ebLoading');
  btn.disabled = true; btn.textContent = 'AI 分析中…';
  load.hidden = false;
  load.textContent = '正在拆解：答案判定 / 错因 / 题干精读，大概十几秒…';

  const messages = [
    { role:'system', content:
`你是雅思错题诊断助手，面向所有备考雅思的考生，不要假设考生的水平或目标分数。
用户会粘贴一段关于某道错题的讲解——通常是别的 AI 对答题截图的回复，也可能是她自己的零散笔记，格式混乱、有多余的话都正常。
你的任务：把它整理成结构化内容。全部用简体中文（英文题干、原文、答案、依据保留英文），务实、具体，不写空话套话。

铁律：
- 只依据粘贴资料里写明的信息，严禁编造题干、原文、答案或用户作答；资料里没有的内容一律留空字符串。
- 尤其 myAnswer（用户选了什么）：资料没明说就留空，绝不允许根据正确答案反推。

字段要求：
- title：一句话说清这是哪道题（如「一道阅读判断题，关于拜占庭皇帝获取蚕卵」），只概括题目内容。禁止写出处，不许出现「剑18」「剑桥」「来自XX」等说法。
- qtype：题型，从以下选一个：判断(TFNG)、判断(YNNG)、填空、匹配、选择、Heading、简答、地图题、多选、听力填空、听力选择、其他；判断不出写「其他」。
- trap：错因分类，从以下受控列表选 1 个最贴切的，判断不出写「其他」：
  矛盾vs未提及混淆 / 定位错误 / 偷换概念或张冠李戴 / 同义替换没认出 / 语法或词性预判错 / 单复数或时态错 / 拼写或大小写错 / 逻辑方向反（肯否定、因果、比较级）/ 生词阻碍 / 字数超限 / 主旨或中心句误判 / 语音现象没听出（连读弱读）/ 其他
- myAnswer：用户实际作答的答案（如 FALSE、A、或她填的单词）；资料没写明就留空字符串。
- correctAnswer：正确答案；资料没写明就留空字符串。
- questionText：题干原文（判断句/问题/填空题干），没有留空。
- passageSnippet：相关的阅读原文或听力原文片段，没有留空。
- translation：题干的自然中文翻译。全卡只此一处翻译，不要在其他字段重复整句翻译。
- keyReasoning：核心判定，对象 {"relation":"","evidence":"","compare":""}：
  · relation：仅判断题填写，按题面填 TRUE / FALSE / NOT GIVEN 或 YES / NO / NOT GIVEN；其他题型留空；
  · evidence：原文中直接决定答案的那句或关键片段，英文照抄，不要翻译；
  · compare：一句话讲清判定逻辑——判断题必须点明「题干哪里与原文矛盾」或「原文没提题干的哪部分」；填空题写定位线索加所需词性/词形；选择题写正确项为什么对、主要干扰项错在哪；Heading 题写中心句是哪句。
- rule：一句话，下次遇到同类题怎么避免再错，必须可执行（例：「看到 only/all 这类绝对限定词先回原文找对应词，原文没有限定就是 NOT GIVEN」）。
- structureAnalysis：题干结构拆解，对象 {"backbone":"题干主干：主谓宾核心，保留原词","clauses":[{"text":"从句/插入语等修饰成分原文","type":"定语从句","role":"一句话：它说明/修饰的是什么"}],"note":""}：
  · type 必须用标准语法术语（定语从句/状语从句/同位语从句/宾语从句/插入语等）；题干简单没有从句就给空数组；
  · note 仅填空题填写：这个空要填的类型（词性/类别/单复数），其他题型一律留空；
  · 不要输出 wordByWord 逐词直译，不要输出 natural 字段（translation 已有整句翻译）。
- words：真正值得背的生词/短语，[{"en":"","cn":""}]，没有就 []。控制在 3-8 个，不要把 wordByWord 逐词再抄一遍。

资料信息不足时，就基于已有信息给最有价值的部分，绝不编造原文内容。
只输出 JSON，不要任何解释文字、不要 markdown 围栏：
{"title":"","qtype":"","trap":"","myAnswer":"","correctAnswer":"","questionText":"","passageSnippet":"","translation":"","keyReasoning":{"relation":"","evidence":"","compare":""},"rule":"","structureAnalysis":{"backbone":"","clauses":[{"text":"","type":"","role":""}],"note":""},"words":[{"en":"","cn":""}]}` },
    { role:'user', content: text }
  ];

  try{
    const content = await callRelay('errorbook', messages, 0.3);
    const r = aiJson(content);
    const entry = {
      id: uid(), date: todayKey(), kind:'ai', known:false, source: text
    };
    if(r){
      Object.assign(entry, {
        title: String(r.title || '').trim() || '（未命名错题）',
        qtype: String(r.qtype || '其他').trim(),
        // design/85: controlled error-cause enum + answer comparison + core ruling + how to avoid it next time
        trap: String(r.trap || '其他').trim() || '其他',
        myAnswer: String(r.myAnswer || '').trim(),
        correctAnswer: String(r.correctAnswer || '').trim(),
        questionText: String(r.questionText || '').trim(),
        passageSnippet: String(r.passageSnippet || '').trim(),
        translation: String(r.translation || '').trim(),
        keyReasoning: (r.keyReasoning && typeof r.keyReasoning === 'object')
          ? { relation: String(r.keyReasoning.relation || '').trim(),
              evidence: String(r.keyReasoning.evidence || '').trim(),
              compare: String(r.keyReasoning.compare || '').trim() }
          : null,
        rule: String(r.rule || '').trim(),
        structureAnalysis: (r.structureAnalysis && typeof r.structureAnalysis === 'object')
          ? { wordByWord: Array.isArray(r.structureAnalysis.wordByWord) ? r.structureAnalysis.wordByWord : [],
              backbone: String(r.structureAnalysis.backbone || '').trim(),
              clauses: Array.isArray(r.structureAnalysis.clauses) ? r.structureAnalysis.clauses : [],
              note: String(r.structureAnalysis.note || '').trim() }
          : null,
        words: Array.isArray(r.words)
          ? r.words.map(w => ({ en: String(w.en || '').trim(), cn: String(w.cn || '').trim() })).filter(w => w.en)
          : []
      });
    } else {
      // AI did not return JSON → store the raw text as-is, losing nothing
      Object.assign(entry, {
        title: '（AI 返回没按格式回，已存原文）', qtype:'其他',
        trap:'其他', myAnswer:'', correctAnswer:'', keyReasoning:null, rule:'',
        questionText:'', passageSnippet:'', translation:'', structureAnalysis:null,
        words: [], raw: content
      });
    }
    DATA.errorbook.unshift(entry);
    hubSave();
    box.value = '';
    load.hidden = true;
    render();
    toast(r ? '已分析并归档' : 'AI 格式异常，已存原文');
    const first = document.querySelector('#list .eb-card');
    if(first) first.scrollIntoView({ behavior:'smooth', block:'center' });
    return true;
  }catch(e){
    load.textContent = 'AI 调不通：' + e.message + '　（可以先点「只存原文」，等有网再补分析）';
    return false;
  }finally{
    btn.disabled = false; btn.innerHTML = btnHtml;
  }
}

/* Skip AI for now, store the raw text first; later the user can click "Run AI analysis" on the card */
function saveRawEntry(){
  const box = $('#ebInput');
  const text = box.value.trim();
  if(text.length < 5){ toast('先写点东西'); return; }
  DATA.errorbook.unshift({
    id: uid(), date: todayKey(), kind:'ai', known:false, source: text,
    title:'（未分析）' + text.slice(0, 24).replace(/\s+/g,' '),
    qtype:'其他', trap:'其他', myAnswer:'', correctAnswer:'', keyReasoning:null, rule:'',
    questionText:'', passageSnippet:'', translation:'', structureAnalysis:null, words:[]
  });
  hubSave();
  box.value = '';
  render();
  toast('已存原文，之后可点卡片「补 AI 分析」');
}

/* ---------- Screenshot recognition (vision model) removed ----------
   P1-B (2026-08-16): the vision model and relay proxy were removed together; the error book now uses plain text paste only.
   Old data kind:'capture' is still rendered read-only by captureCard(), not lost and not erroring. */

/* Re-run AI once on a record that already has its raw text stored
   ⚠️ Data-safety iron rule: delete the old record only AFTER analysis succeeds.
   AI analysis has several failure paths (raw text too short / no Key configured / network error); if you delete first and run after,
   any one failure makes the raw material the user typed/pasted disappear forever with no recovery. */
async function reanalyze(id, force){
  const e = DATA.errorbook.find(x => x.id === id);
  if(!e || !e.source){ toast('这条没有原始资料，无法分析'); return; }

  const box = $('#ebInput');
  // The input box may still hold an unsaved user draft; do not silently wipe it — skip when there is a conflict and no confirmation (force);
  // The UI-level second-click confirmation lives in render's data-redo binding (two-step armed); this is only a backstop
  const draft = box.value.trim();
  if(draft && draft !== e.source.trim() && !force){
    toast('输入框里还有未归档内容，再点一次「补 AI 分析」确认覆盖');
    return;
  }

  box.value = e.source;
  window.scrollTo({ top:0, behavior:'smooth' });

  const ok = await analyzeEntry();
  if(ok){
    // The new record is archived; only now is it safe to remove the old one
    DATA.errorbook = DATA.errorbook.filter(x => x.id !== id);
    DATA.deletedIds = DATA.deletedIds || [];
    if(id != null && !DATA.deletedIds.includes(id)) DATA.deletedIds.push(id);  // Tombstone: prevents cloud sync from pulling the old record back
    hubSave();
    render();
  } else {
    // Failure: keep the old record intact. Show the message in #ebLoading (not a toast, so it does not cover the specific reason shown above such as "no Key configured")
    const load = $('#ebLoading');
    if(load){
      const prev = load.hidden ? '' : (load.textContent + '　');
      load.hidden = false;
      load.textContent = prev + '⚠️ 没分析成功，这条记录仍在下面列表里、原文没丢。原文已放进上面输入框，可以改完再点「AI 收录错题」（成功后记得删掉旧的那条）。';
    }
  }
}

/* ---------- Rendering ---------- */
/* 10/2 major revision (she approved): question-type/error-cause filters + search + "only unmastered" all removed —
   the list = reverse-chronological card stream; mastered cards sink into a collapsed section at the bottom, which auto-expands when the unmastered section is empty. */
function render(){
  const list = DATA.errorbook
    .slice()
    .sort((a,b) => (b.date||'').localeCompare(a.date||''));

  const open = list.filter(e => !e.known);
  const known = list.filter(e => e.known);

  const cnt = $('#count'), kcnt = $('#knownCount');
  if(cnt) cnt.textContent = open.length;
  if(kcnt) kcnt.textContent = known.length;

  const box = $('#list');
  box.innerHTML = open.map(cardHtml).join('');
  /* Mastered-cards collapsed section at the bottom: collapsed by default; auto-expands when the unmastered section is empty (otherwise after filtering it looks blank and users cannot tell there is data) */
  const kw = $('#knownWrap');
  if(kw){
    const inner = $('#knownList');
    if(inner) inner.innerHTML = known.map(cardHtml).join('');
    kw.hidden = known.length === 0;
    const sum = kw.querySelector('summary');
    if(sum) sum.textContent = '已掌握';
    if(!open.length && known.length) kw.open = true;
  }
  $('#empty').hidden = (open.length + known.length) > 0;

  const bind = container => {
    if(!container) return;
    bindWordHover(container);
    container.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => {
      /* design/85: two-step inline confirmation (auto-resets after 3 seconds without a second click), replacing native confirm */
      if(b.dataset.armed !== '1'){
        b.dataset.armed = '1';
        b.classList.add('btn-armed');
        b.textContent = '再点一次确认删除';
        setTimeout(() => {
          if(b.dataset.armed === '1'){ b.dataset.armed = ''; b.classList.remove('btn-armed'); b.textContent = '删除'; }
        }, 3000);
        return;
      }
      const id = b.dataset.del;
      DATA.errorbook = DATA.errorbook.filter(x => x.id !== id);
      DATA.deletedIds = DATA.deletedIds || [];
      if(id != null && !DATA.deletedIds.includes(id)) DATA.deletedIds.push(id);
      hubSave(); render();
    }));
    container.querySelectorAll('[data-known]').forEach(b => b.addEventListener('click', () => {
      const e = DATA.errorbook.find(x => x.id === b.dataset.known);
      if(e){ e.known = !e.known; hubSave(); render(); }
    }));
    container.querySelectorAll('[data-redo]').forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.redo;
      const e = DATA.errorbook.find(x => x.id === id);
      const draft = ($('#ebInput') && $('#ebInput').value.trim()) || '';
      const conflict = e && e.source && draft && draft !== e.source.trim();
      if(conflict && b.dataset.armed !== '1'){
        b.dataset.armed = '1';
        b.classList.add('btn-armed');
        b.textContent = '再点一次：覆盖输入框草稿';
        setTimeout(() => {
          if(b.dataset.armed === '1'){ b.dataset.armed = ''; b.classList.remove('btn-armed'); b.textContent = '补 AI 分析'; }
        }, 3000);
        return;
      }
      reanalyze(id, true);
    }));
  };
  bind(box);
  bind($('#knownList'));
}

function cardHtml(e){
  if(e.kind === 'word')     return oldWordCard(e);
  if(e.kind === 'question') return oldQuestionCard(e);
  if(e.kind === 'capture')  return captureCard(e);

  /* 10/2 major revision (the 5-block format she approved):
     ①Title ②Your answer X ✗ → Correct Y ✓ ③Why it is wrong (error cause + ruling logic) ④Evidence from the passage ⑤How to avoid it next time
     + vocabulary chips (clickable to save) + Expand (question stem/translation/word-by-word comparison/passage/raw material, collapsed by default).
     Question-type/error-cause badges are no longer displayed separately — the error cause goes into the "Why it is wrong" row; the question type is already in the title. */
  const dateHtml = `<span class="muted" style="margin-left:auto;font-size:12.5px;flex:none">${escapeHtml(e.date||'')}</span>`;

  /* Answer comparison: Your answer X ✗ → Correct Y ✓ (for true/false questions without correctAnswer, keyReasoning.relation fills in) */
  const mine = String(e.myAnswer || '').trim();
  const correct = String(e.correctAnswer || '').trim();
  const rel = (e.keyReasoning && e.keyReasoning.relation) ? String(e.keyReasoning.relation).trim() : '';
  const correctShown = correct || rel;
  let answerHtml = '';
  if(mine || correctShown){
    const same = mine && correct && mine.toUpperCase() === correct.toUpperCase();
    if(same){
      answerHtml = `<div class="eb-answer"><span class="eb-a-ok">你答 ${escapeHtml(mine)} ✓</span></div>`;
    } else {
      const minePart = mine ? `<span class="eb-a-mine">你答 <b>${escapeHtml(mine)}</b> ✗</span>` : '';
      const correctPart = correctShown ? `<span class="eb-a-correct">正确 <b>${escapeHtml(correctShown)}</b> ✓</span>` : '';
      answerHtml = (minePart || correctPart)
        ? `<div class="eb-answer">${[minePart, correctPart].filter(Boolean).join('<span class="eb-a-arrow">→</span>')}</div>` : '';
    }
  }

  /* Why it is wrong: error-cause category (when not "Other") + one-line ruling logic; old data without keyReasoning falls back to the old answerNote */
  const kr = e.keyReasoning;
  const sa = e.structureAnalysis;
  const legacyNote = (!kr && sa && sa.answerNote) ? String(sa.answerNote).trim() : '';
  const keyCmp = kr ? String(kr.compare || '').trim() : legacyNote;
  const keyEv = kr ? String(kr.evidence || '').trim() : '';
  const ruleTxt = String(e.rule || '').trim();
  const trapTxt = String(e.trap || '').trim();
  const whyLabel = (trapTxt && trapTxt !== '其他') ? `为什么错（${escapeHtml(trapTxt)}）` : '为什么错';
  const whyHtml = (keyCmp || keyEv || ruleTxt)
    ? `<div class="eb-key">
        ${keyCmp ? `<div class="eb-key-cmp"><span class="eb-why-label">${whyLabel}</span>${escapeHtml(keyCmp)}</div>` : ''}
        ${keyEv ? `<div class="eb-key-ev" lang="en">${escapeHtml(keyEv)}</div>` : ''}
        ${ruleTxt ? `<div class="eb-key-rule">下次：${escapeHtml(ruleTxt)}</div>` : ''}
      </div>` : '';

  /* Vocabulary chips (click to save into the word bank; feature retained) */
  const wordList = (e.words && e.words.length) ? e.words : [];
  const savedSet = _ebSavedWordSet();
  const chips = wordList.length
    ? `<div class="eb-words-line">${wordList.map(w => {
        const en = escapeHtml(w.en||''), cn = escapeHtml(w.cn||'');
        const done = savedSet.has(String(w.en||'').toLowerCase().trim());
        return `<button type="button" class="ls-kw-chip${done ? ' is-done' : ''}" data-en="${en}" data-cn="${cn}">${en}${cn ? `<span class="ls-kw-cn">${cn}</span>` : ''}${done ? ' ✓' : ''}</button>`;
      }).join('')}</div>` : '';

  /* Expand (collapsed by default): original question stem / full-sentence translation / word-by-word comparison / corresponding passage / raw material */
  const wbw = (sa && sa.wordByWord && sa.wordByWord.length)
    ? `<div class="eb-block"><h4>题干拆解 · 同声传译</h4>
        <div class="ls-wbw-grid">${sa.wordByWord.map(w => {
          const en = escapeHtml((w.en||'').trim()), cn = escapeHtml((w.cn||'').trim());
          if(!en) return '';
          const done = savedSet.has((w.en||'').trim().toLowerCase());
          return `<div class="ls-wbw-item${done ? ' is-done' : ''}" tabindex="0" data-en="${en}" data-cn="${cn}" title="点击收录 · 悬停按 S 一键收录"><span class="ls-wbw-en">${en}</span><span class="ls-wbw-cn">${cn}</span></div>`;
        }).join('')}</div>
        ${sa.answerNote ? `<div class="muted" style="margin-top:8px;font-size:13px">填空类型：${escapeHtml(sa.answerNote)}</div>` : ''}
      </div>` : '';
  /* Question-stem structure (new): old records use the wbw interpretation block above; new records use this */
  const saStructHtml = (sa && sa.backbone)
    ? `<div class="eb-block"><h4>题干结构</h4>
        <div class="ls-backbone" lang="en">${escapeHtml(sa.backbone)}</div>
        ${(sa.clauses && sa.clauses.length) ? `<div class="ls-clause-list">${sa.clauses.map(c => {
          const t = escapeHtml((c.text||'').trim()), ty = escapeHtml((c.type||'').trim()), ro = escapeHtml((c.role||'').trim());
          if(!t && !ty) return '';
          return `<div class="ls-clause"><span class="ls-clause-type">${ty || '成分'}</span><span class="ls-clause-text" lang="en">${t}</span>${ro ? `<span class="ls-clause-role">${ro}</span>` : ''}</div>`;
        }).join('')}</div>` : ''}
        ${sa.note ? `<div class="muted" style="margin-top:8px;font-size:13px">填空类型：${escapeHtml(sa.note)}</div>` : ''}
      </div>` : '';
  const deepParts = [
    e.questionText ? `<div class="eb-block"><h4>题干原文</h4><p style="white-space:pre-wrap">${escapeHtml(e.questionText)}</p></div>` : '',
    e.translation ? `<div class="eb-block"><h4>整句翻译</h4><p>${escapeHtml(e.translation)}</p></div>` : '',
    wbw,
    saStructHtml,
    e.passageSnippet ? `<div class="eb-block"><h4>对应原文</h4><p style="white-space:pre-wrap">${escapeHtml(e.passageSnippet)}</p></div>` : '',
    e.source ? `<div class="eb-block"><h4>我粘进来的原始资料</h4><pre style="white-space:pre-wrap;word-break:break-word;margin:0;padding:10px;background:var(--bg);border-radius:8px;border:1px solid var(--line);font:inherit;font-size:13px;line-height:1.7;max-height:260px;overflow:auto">${escapeHtml(e.source)}</pre></div>` : ''
  ].filter(Boolean).join('');
  const deepHtml = deepParts
    ? `<details class="eb-deep"><summary>展开看：题干 / 翻译 / 逐词对照 / 原文</summary>${deepParts}</details>` : '';
  const raw = e.raw
    ? `<details class="eb-src"><summary>AI 原始回复</summary><p style="white-space:pre-wrap">${escapeHtml(e.raw)}</p></details>` : '';
  const needRedo = !e.structureAnalysis
    || (!(e.structureAnalysis.wordByWord || []).length && !e.structureAnalysis.backbone);

  return `<div class="eb-card${e.known ? ' is-known' : ''}">
    <div class="eb-head" style="display:flex;align-items:baseline;gap:8px">
      <div class="eb-title" style="margin:0">${escapeHtml(e.title || '（未命名错题）')}</div>${dateHtml}
    </div>
    ${answerHtml}${whyHtml}${chips}${deepHtml}${raw}
    <div class="eb-actions">
      ${needRedo ? `<button class="btn btn-sm btn-primary" data-redo="${e.id}">补 AI 分析</button>` : ''}
      <button class="btn btn-sm" data-known="${e.id}">${e.known ? '标为未掌握' : '标为已掌握'}</button>
      <button class="btn btn-sm btn-danger" data-del="${e.id}">删除</button>
    </div>
  </div>`;
}

/* design/85: set of words already present in the current word bank (used to render the saved state) */
function _ebSavedWordSet(){
  return new Set((DATA.words || []).map(w => String(w.en || '').toLowerCase().trim()));
}

/* Screenshot-recognition entry rendering (produced by the vision model; includes thumbnail and the new extended fields) */
function captureCard(e){
  const imgs = (e.images || []).map((u, i) =>
    '<div class="eb-thumb"><img src="' + escapeHtml(u) + '" alt="截图' + (i+1) + '"/></div>'
  ).join('');
  const badges = [
    e.subject && e.subject !== '其他' ? '<span class="badge">' + escapeHtml(e.subject) + '</span>' : '',
    e.qtype  && e.qtype  !== '其他' ? '<span class="badge">' + escapeHtml(e.qtype) + '</span>' : '',
    e.trap   && e.trap   !== '其他' ? '<span class="badge badge-trap">' + escapeHtml(e.trap) + '</span>' : '',
    e.known ? '<span class="badge badge-ok">已掌握</span>' : ''
  ].join('');

  const fields = [];
  if(e.questionText)   fields.push(block('题干原文', '<p>' + escapeHtml(e.questionText) + '</p>'));
  if(e.passageSnippet) fields.push(block('对应原文', '<p>' + escapeHtml(e.passageSnippet) + '</p>'));
  if(e.userAnswer || e.correctAnswer)
    fields.push(block('你的答案 vs 正确答案', '<p>' + escapeHtml(e.userAnswer || '—') + ' → ' + escapeHtml(e.correctAnswer || '—') + '</p>'));
  if(e.errorLocation)  fields.push(block('错在哪', '<div class="eb-wrong">' + escapeHtml(e.errorLocation) + '</div>'));
  if(e.wrongPoint)     fields.push(block('错点', '<div class="eb-wrong">' + escapeHtml(e.wrongPoint) + '</div>'));
  if(e.testPoint)      fields.push(block('考点', '<p>' + escapeHtml(e.testPoint) + '</p>'));
  if(e.structureAnalysis) fields.push(block('题干与原文结构分析', '<p>' + escapeHtml(e.structureAnalysis) + '</p>'));
  if(e.translation)    fields.push(block('翻译说明', '<p>' + escapeHtml(e.translation) + '</p>'));
  const longS = (e.longSentence || []).filter(x => x.sentence).map(x =>
    '<div class="eb-long"><div class="eb-long-s">' + escapeHtml(x.sentence) + '</div>' +
    '<div class="eb-long-a">' + escapeHtml(x.analysis) + '</div></div>'
  ).join('');
  if(longS) fields.push(block('长难句分析', longS));

  const howto = (e.howto && e.howto.length)
    ? block('这道题怎么做', '<ol>' + e.howto.map(s => '<li>' + escapeHtml(s) + '</li>').join('') + '</ol>') : '';
  const rule = (e.rule && e.rule.length)
    ? block('下次怎么避免', '<div class="eb-rule">' + e.rule.map(escapeHtml).join('<br>') + '</div>') : '';
  const words = (e.words && e.words.length)
    ? block('顺手记的词', '<div class="eb-words">' + e.words.map(w => '<span class="eb-chip">' + escapeHtml(w) + '</span>').join('') + '</div>') : '';
  const raw = e.raw
    ? block('AI 原始回复', '<p style="white-space:pre-wrap">' + escapeHtml(e.raw) + '</p>') : '';

  return '<div class="eb-card">' +
    '<div class="eb-head">' + badges + '<span class="muted" style="margin-left:auto;font-size:12.5px">' + escapeHtml(e.date || '') + '</span></div>' +
    (imgs ? '<div class="eb-thumbs">' + imgs + '</div>' : '') +
    '<div class="eb-title">' + escapeHtml(e.title || '（未命名错题）') + '</div>' +
    howto + fields.join('') + rule + words + raw +
    '<div class="eb-actions">' +
      '<button class="btn btn-sm" data-known="' + e.id + '">' + (e.known ? '标为未掌握' : '标为已掌握') + '</button>' +
      '<button class="btn btn-sm btn-danger" data-del="' + e.id + '">删除</button>' +
    '</div>' +
  '</div>';
}

function block(h, inner){
  return '<div class="eb-block"><h4>' + escapeHtml(h) + '</h4>' + inner + '</div>';
}

/* Read-only rendering for old data (stored by the previous multi-field form) */
function oldQuestionCard(e){
  return `<div class="eb-card">
    <div class="eb-head"><span class="badge">${e.subject==='reading'?'阅读':'听力'}</span><span class="badge">${escapeHtml(e.qtype||'')}</span><span class="badge badge-trap">${escapeHtml(e.trap||'')}</span>${e.known?'<span class="badge badge-ok">已掌握</span>':''}<span class="muted" style="margin-left:auto;font-size:12.5px">${escapeHtml(e.date||'')}</span></div>
    <div class="eb-title">${escapeHtml(e.stem||'')}</div>
    <div class="eb-block"><p class="muted">定位：${escapeHtml(e.locate||'—')}　|　原文：${escapeHtml(e.original||'—')}</p></div>
    <div class="eb-block"><div class="eb-wrong">错：${escapeHtml(e.wrong||'—')} → 正：${escapeHtml(e.right||'—')}</div></div>
    ${e.note ? `<div class="eb-block"><div class="eb-rule">${escapeHtml(e.note)}</div></div>` : ''}
    <div class="eb-actions">
      <button class="btn btn-sm" data-known="${e.id}">${e.known ? '标为未掌握' : '标为已掌握'}</button>
      <button class="btn btn-sm btn-danger" data-del="${e.id}">删除</button>
    </div>
  </div>`;
}
function oldWordCard(e){
  return `<div class="eb-card">
    <div class="eb-head"><span class="badge">单词</span>${e.known?'<span class="badge badge-ok">已掌握</span>':''}<span class="muted" style="margin-left:auto;font-size:12.5px">${escapeHtml(e.date||'')}</span></div>
    <div class="eb-title">${escapeHtml(e.en||'')} <span class="muted" style="font-weight:400">${escapeHtml(e.cn||'')}</span></div>
    <div class="eb-actions">
      <button class="btn btn-sm" data-known="${e.id}">${e.known ? '标为未掌握' : '标为已掌握'}</button>
      <button class="btn btn-sm btn-danger" data-del="${e.id}">删除</button>
    </div>
  </div>`;
}

/* ===================== Long-sentence breakdown (merged from longsent.js, keeps DATA.longSent) ===================== */
/* SYS_STRUCT / mode functions have moved above ready( (TDZ iron rule: the ready callback runs synchronously) */

var SYS_LONG = `你是一位资深的雅思阅读老师。用户会给你一个英文长难句，请按"同声传译"方式输出以下 JSON（不要前言、不要解释、不要背景知识，不要输出 markdown 代码块围栏）：

{"wordByWord":[{"en":"英文片段","cn":"中文直译"}],"natural":"自然流畅的中文译文","keyWords":[{"en":"考点词","cn":"中文释义","note":"考点提示：同义替换/熟词僻义/学术用法等"}]}

要求：
1. wordByWord 必须按原句语序逐词或逐意群给出中文直译，方便用户对照自己的翻译。常见意群可合并为一个条目（如 "in the perceiver" 可作为一个条目）。
2. natural 给出自然通顺的中文译文，仅供用户参考最终意思。
3. keyWords 提取 3–6 个句中真正影响理解的考点词或学术词，每条含：en（原词/短语）、cn（中文释义）、note（一句考点提示，如同义替换、熟词僻义、常见误判等）。
4. 不要输出 "一、拆解步骤"、"二、语法结构"、"三、背景知识" 等大段说明。只输出上述 JSON。`;

var _lastSentence = '';
var _lastRaw = '';
var _hoveredWord = null;

async function analyze(){
  const sent = $('#sentInput').value.trim();
  if(!sent){ toast('先粘贴一个长难句'); return; }
  const status = $('#sentStatus');
  status.textContent = '拆解中…（长句可能要 10–20 秒）'; status.className = 'lsr-status is-loading';
  $('#analyzeBtn').disabled = true;
  try{
    const sys = lsMode() === 'si' ? SYS_LONG : SYS_STRUCT;
    const text = await callLongsent([{ role:'system', content: sys }, { role:'user', content: sent }]);
    _lastSentence = sent; _lastRaw = text;
    const body = $('#resultBody');
    body.innerHTML = renderResult(sent, text);
    bindWordHover(body);
    $('#origSent').textContent = sent;
    /* CORPUS-PANEL-REDESIGN-1: showing requires removing the hidden attribute — corpus.css's `.kc-page [hidden]{display:none!important}`
       overrides inline style.display, so the old line had no effect (the result card never appeared). */
    $('#resultCard').hidden = false;
    status.textContent = '拆解完成 ✓'; status.className = 'lsr-status is-ok';
    saveHist(sent, text);
    renderHistory();
  }catch(e){
    status.textContent = '拆解失败：' + e.message; status.className = 'lsr-status is-err';
    toast('拆解失败：' + e.message);
  }finally{
    $('#analyzeBtn').disabled = false;
  }
}

/* New format: try parsing JSON first; on failure, fall back to the old markdown section rendering (for historical records) */
function renderResult(sent, raw){
  const json = aiJson(raw);
  if(json && json.backbone != null){
    return renderStructResult(json);          // Structure breakdown (new default)
  }
  if(json && Array.isArray(json.wordByWord) && typeof json.natural === 'string'){
    return renderNewResult(json);             // Simultaneous-interpretation comparison (personal mode + historical records)
  }
  return parseSections(raw).map(s => `<div class="rs-sec"><h3>${escapeHtml(s.title)}</h3>${renderBody(s.body)}</div>`).join('');
}

function renderNewResult(json){
  /* Simultaneous-interpretation comparison (her personal mode) · per the final design: four-column per-chunk buttons + save hint + natural translation + key vocabulary.
     In the mockup this set is **unnumbered** (numbers only go to the structure breakdown) — follow the mockup. */
  const wbw = (json.wordByWord || []).map(w => {
    const en = escapeHtml((w.en || '').trim());
    const cn = escapeHtml((w.cn || '').trim());
    if(!en) return '';
    return `<button type="button" class="lsr-wbw-btn" data-en="${en}" data-cn="${cn}" title="点击收录 · 悬停按 S 一键收录"><b lang="en">${en}</b><span>${cn}</span></button>`;
  }).join('');
  const kws = (json.keyWords || []).map(w => {
    const en = escapeHtml((w.en || '').trim());
    const cn = escapeHtml((w.cn || '').trim());
    const note = escapeHtml((w.note || '').trim());
    if(!en) return '';
    return `<div class="lsr-word" tabindex="0" data-en="${en}" data-cn="${cn}" title="点击收录 · 悬停按 S 一键收录">
      <div class="lsr-word-main"><b>${en}</b><span class="lsr-cn">${cn}</span>${note ? `<small>${note}</small>` : ''}</div>
      <button type="button" class="lsr-save-word" data-en="${en}" data-cn="${cn}" title="按 S 一键收录">收录</button>
    </div>`;
  }).join('');
  return `
    <section class="lsr-asec">
      <div class="lsr-sec-label">同声传译 · 按原句语序逐意群对照</div>
      <div class="lsr-wbw">${wbw || renderEmpty('无逐意群对照')}</div>
      <div class="lsr-collect-hint">点击意群收录到「我的词库」；电脑端悬停后按 S 也可以。</div>
    </section>
    <section class="lsr-asec">
      <div class="lsr-sec-label">自然译文</div>
      <div class="lsr-translation">${escapeHtml(json.natural || '')}</div>
    </section>
    <section class="lsr-asec">
      <div class="lsr-sec-label">重点词汇</div>
      <div class="lsr-word-list">${kws || renderEmpty('无重点词汇')}</div>
    </section>
  `;
}

/* Structure-breakdown rendering (commercial default) · CORPUS-PANEL-REDESIGN-1 (10/29), rearranged per the final design she approved:
   1 grab the backbone → 2 then modifiers → 3 logical signals → 4 natural translation → 5 exam vocabulary → 6 question-setter's perspective.
   Backbone first, modifiers second, no more flat layout; numbering exists only in the structure breakdown (the interpretation set is unnumbered per the mockup).
   Save interaction unchanged: still relies on data-en / data-cn + bindWordHover delegation. */
function renderStructResult(json){
  const bp = json.backboneParts || {};
  /* Three-color backbone: only color when AI provided backboneParts (old records lack it → plain text, no guessing at parts of speech) */
  const hasParts = !!(bp.subject || bp.verb || bp.object);
  const mainHtml = hasParts
    ? [
        bp.subject ? `<span class="lsr-subj">${escapeHtml(bp.subject)}</span>` : '',
        bp.verb ? `<span class="lsr-verb">${escapeHtml(bp.verb)}</span>` : '',
        bp.object ? `<span class="lsr-obj">${escapeHtml(bp.object)}</span>` : ''
      ].filter(Boolean).join(' ')
    : escapeHtml(json.backbone || '');
  const legend = hasParts
    ? `<div class="lsr-legend"><span><i></i>谁</span><span><i></i>做什么</span><span><i></i>核心观点</span></div>`
    : '';
  const clauseList = (json.clauses || []).map(c => {
    const t = escapeHtml((c.text || '').trim()), ty = escapeHtml((c.type || '').trim()), ro = escapeHtml((c.role || '').trim());
    if(!t && !ty) return '';
    return `<div class="lsr-clause"><div class="lsr-clause-top">${ty ? `<span class="lsr-tag">${ty}</span>` : ''}${t ? `<span class="lsr-clause-en" lang="en">${t}</span>` : ''}</div>${ro ? `<span class="lsr-clause-role">${ro}</span>` : ''}</div>`;
  }).join('');
  const sigs = (json.signals || []).map(s => {
    const w = escapeHtml((s.word || '').trim()), l = escapeHtml((s.logic || '').trim()), ex = escapeHtml((s.exam || '').trim());
    if(!w) return '';
    return `<div class="lsr-signal"><b lang="en">${w}</b><span>${l}</span>${ex ? `<small>${ex}</small>` : ''}</div>`;
  }).join('');
  const kws = (json.keyWords || []).map(w => {
    const en = escapeHtml((w.en || '').trim()), cn = escapeHtml((w.cn || '').trim()), note = escapeHtml((w.note || '').trim());
    if(!en) return '';
    return `<div class="lsr-word" tabindex="0" data-en="${en}" data-cn="${cn}" title="点击收录 · 悬停按 S 一键收录">
      <div class="lsr-word-main"><b>${en}</b><span class="lsr-cn">${cn}</span>${note ? `<small>${note}</small>` : ''}</div>
      <button type="button" class="lsr-save-word" data-en="${en}" data-cn="${cn}" title="按 S 一键收录">收录</button>
    </div>`;
  }).join('');
  return `
    <section class="lsr-asec">
      <div class="lsr-sec-label"><span class="lsr-num">1</span>先抓主干</div>
      <div class="lsr-main" lang="en">${mainHtml}</div>${legend}
    </section>
    ${clauseList ? `<section class="lsr-asec"><div class="lsr-sec-label"><span class="lsr-num">2</span>再看修饰成分</div>${clauseList}</section>` : ''}
    ${sigs ? `<section class="lsr-asec"><div class="lsr-sec-label"><span class="lsr-num">3</span>逻辑信号</div>${sigs}</section>` : ''}
    <section class="lsr-asec">
      <div class="lsr-sec-label"><span class="lsr-num">4</span>自然译文</div>
      <div class="lsr-translation">${escapeHtml(json.translation || '')}</div>
    </section>
    <section class="lsr-asec">
      <div class="lsr-sec-label"><span class="lsr-num">5</span>考点词汇</div>
      <div class="lsr-word-list">${kws || renderEmpty('无考点词汇')}</div>
      <div class="lsr-collect-hint">点击单词或「收录」加入我的词库；电脑端悬停后按 S 也可以。</div>
    </section>
    ${json.examLens ? `<section class="lsr-asec"><div class="lsr-sec-label"><span class="lsr-num">6</span>命题人视角</div><div class="lsr-exam">${escapeHtml(json.examLens)}</div></section>` : ''}
  `;
}

/* Event delegation: hover tracking + click-to-save */
function bindWordHover(container){
  if(!container) return;
  container.addEventListener('mouseenter', e => {
    const item = e.target.closest('[data-en]');
    if(item) _hoveredWord = { en: item.dataset.en, cn: item.dataset.cn || '' };
  }, true);
  container.addEventListener('mouseleave', e => {
    const item = e.target.closest('[data-en]');
    if(item) _hoveredWord = null;
  }, true);
  container.addEventListener('click', e => {
    const btn = e.target.closest('[data-en]');
    if(btn && btn.dataset.en){
      e.stopPropagation();
      saveWord(btn.dataset.en, btn.dataset.cn || '');
    }
  });
}

function saveWord(en, cn){
  if(!en) return;
  const key = en.toLowerCase().trim();
  DATA.words = DATA.words || [];
  const exists = DATA.words.some(w => (w.en || '').toLowerCase() === key);   // Old data may lack en
  if(exists){ toast(`「${en}」已在词库中`); _ebMarkSaved(key); return; }
  // Mastered/deleted (tombstone): clicking "Add to word bank" on its own = an explicit "I want it back" → revoke the tombstone.
  // Otherwise the next cloud merge (at most 30s away) silently wipes it via deletedIds, showing up as "I saved the word but it disappeared".
  const revived = typeof isWordTombstoned === 'function' && isWordTombstoned(en) && clearWordTombstone(en);
  DATA.words.push({ id: uid(), en: en.trim(), cn: (cn || '').trim(), ts: Date.now() });
  hubSave();
  _ebMarkSaved(key);
  toast(revived ? `「${en}」已重新收录到词库（已从「已掌握」移回）` : `已收录「${en}」到词库`);
}

/* design/85: after a successful save, all elements on the page with the same data-en switch to the saved state in place (including chunk cards), without re-rendering the whole card */
function _ebMarkSaved(key){
  document.querySelectorAll('[data-en]').forEach(el => {
    if(String(el.dataset.en || '').toLowerCase().trim() !== key) return;
    el.classList.add('is-done');
    if(el.classList.contains('ls-kw-chip') && !el.dataset.doneMark){
      el.dataset.doneMark = '1';
      el.appendChild(document.createTextNode(' ✓'));
    }
  });
}

/* Legacy markdown section parser (compatible with historical records) */
function parseSections(text){
  const lines = text.split('\n');
  const out = []; let cur = null;
  for(const raw of lines){
    const m = raw.match(/^##\s+(.*)$/);
    if(m){ if(cur) out.push(cur); cur = { title: m[1].trim(), body: '' }; }
    else if(cur){ cur.body += (cur.body ? '\n' : '') + raw; }
  }
  if(cur) out.push(cur);
  return out;
}

function renderBody(body){
  const lines = body.split('\n');
  let html = '', mode = 'none', buf = '';
  const flushP = () => { if(mode === 'p'){ html += '<p>' + buf + '</p>'; buf = ''; } };
  const closeList = () => { if(mode === 'list'){ html += '</ul>'; } };
  for(const raw of lines){
    const line = raw.replace(/\s+$/, '');
    if(!line.trim()){ flushP(); closeList(); mode = 'none'; continue; }
    const bm = line.match(/^\s*[-*]\s+(.*)$/);
    if(bm){
      flushP();
      if(mode !== 'list'){ html += '<ul class="rs-list">'; mode = 'list'; }
      html += '<li>' + fmtBullet(bm[1].trim()) + '</li>';
    }else{
      closeList();
      const esc = escapeHtml(line.trim());
      if(mode === 'p'){ buf += '<br>' + esc; }
      else { buf = esc; mode = 'p'; }
    }
  }
  flushP(); closeList();
  return html;
}

function fmtBullet(t){
  const i = t.search(/[—→]/);
  if(i > 0) return '<b>' + escapeHtml(t.slice(0, i).trim()) + '</b>' + escapeHtml(t.slice(i));
  return escapeHtml(t);
}

async function copyResult(){
  if(!_lastRaw) return;
  const json = aiJson(_lastRaw);
  let text = '原句：\n' + _lastSentence + '\n\n';
  if(json && (typeof json.natural === 'string' || typeof json.translation === 'string')){
    text += (typeof json.translation === 'string' ? '译文：\n' + json.translation : '自然译文：\n' + json.natural) + '\n\n';
    text += '重点词汇：\n' + (json.keyWords || []).map(w => {
      const note = w.note ? '（' + w.note + '）' : '';
      return (w.en || '') + ' — ' + (w.cn || '') + note;
    }).join('\n');
  }else{
    text += _lastRaw;
  }
  try{
    if(navigator.clipboard && navigator.clipboard.writeText){ await navigator.clipboard.writeText(text); }
    else{
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    toast('已复制全文');
  }catch(e){ toast('复制失败，可手动选择文本'); }
}

function saveHist(sent, text){
  DATA.longSent = DATA.longSent || [];
  DATA.longSent.push({ id: uid(), sentence: sent, result: text, ts: Date.now() });
  hubSave();
}

function renderHistory(){
  DATA.longSent = DATA.longSent || [];
  const list = DATA.longSent.slice().reverse();
  $('#histCount').textContent = DATA.longSent.length + ' 条';
  $('#histCard').hidden = !DATA.longSent.length;   /* Same as above: must toggle the hidden attribute, not style.display */
  const box = $('#histList');
  if(!list.length){ box.innerHTML = ''; renderSamples(); return; }
  /* CORPUS-PANEL-REDESIGN-1: the record list became full-row entries per the final design (title + summary on the left / View·Delete on the right);
     behaviour is identical to the original implementation (data-restore / data-del binding in the next two lines is untouched). */
  box.innerHTML = list.map(h => {
    const snip = h.sentence.length > 70 ? h.sentence.slice(0, 70) + '…' : h.sentence;
    const preview = firstSectionPreview(h.result);
    return `<div class="lsr-history-item" data-id="${h.id}">
      <div class="lsr-history-main"><b>${escapeHtml(snip)}</b><small>${escapeHtml(preview)}</small></div>
      <div class="lsr-history-actions">
        <button type="button" class="lsr-btn lsr-btn-sm" data-restore="${h.id}">查看</button>
        <button type="button" class="lsr-btn lsr-btn-sm" data-del="${h.id}">删除</button>
      </div>
    </div>`;
  }).join('');
  box.querySelectorAll('[data-restore]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); restoreHist(b.dataset.restore); }));
  box.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); deleteHist(b.dataset.del); }));
  renderSamples();
}

/* CORPUS-EMPTY-1 (11-17): when the breakdown page has no records, the right column is just an input box and a large blank area.
   Show three clickable example sentences; one click fills the input box, then "Break down" shows the complete result.
   Once records exist, the examples step aside automatically and take no space. */
function renderSamples(){
  const card = $('#sampleCard'), box = $('#sampleList');
  if(!card || !box) return;
  const CP_SAMPLES = [
    'The theory suggests that the decline of the species is a deeper imbalance rather than a simple shortage of food.',
    'While critics argue that the policy is too costly, supporters insist it will pay for itself within a decade.',
    'What matters is not how much time you spend, but how much you actually notice.'
  ];
  const empty = !(DATA.longSent && DATA.longSent.length);
  card.hidden = !empty;
  if(!empty || box.innerHTML) return;
  box.innerHTML = CP_SAMPLES.map((s, i) =>
    `<button type="button" class="cp2-sample" data-sample="${i}"><span>${escapeHtml(s)}</span><i>拆解 ›</i></button>`
  ).join('');
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-sample]');
    if(!b) return;
    const s = CP_SAMPLES[+b.getAttribute('data-sample')] || '';
    const input = $('#sentInput');
    if(!input) return;
    input.value = s;
    const st = $('#sentStatus');
    if(st){ st.textContent = '已填入示例'; st.className = 'lsr-status is-ok'; }
    input.focus();
  });
}

function firstSectionPreview(result){
  const json = aiJson(result);
  if(json && json.translation) return '结构拆解：' + json.translation.slice(0, 60) + (json.translation.length > 60 ? '…' : '');
  if(json && json.natural) return '同声传译：' + json.natural.slice(0, 60) + (json.natural.length > 60 ? '…' : '');
  const secs = parseSections(result);
  if(!secs.length) return '';
  const lines = secs[0].body.split('\n').filter(l => l.trim());
  const t = lines.slice(0, 2).join(' ').trim();
  return secs[0].title + '：' + (t.length > 60 ? t.slice(0, 60) + '…' : t);
}

function restoreHist(id){
  const h = (DATA.longSent || []).find(x => x.id === id); if(!h) return;
  _lastSentence = h.sentence; _lastRaw = h.result;
  $('#sentInput').value = h.sentence;
  const body = $('#resultBody');
  body.innerHTML = renderResult(h.sentence, h.result);
  bindWordHover(body);
  $('#origSent').textContent = h.sentence;
  $('#resultCard').hidden = false;
  $('#sentStatus').textContent = '已从记录恢复'; $('#sentStatus').className = 'lsr-status is-ok';
  $('#resultCard').scrollIntoView({ behavior:'smooth', block:'start' });
}

function deleteHist(id){
  DATA.longSent = (DATA.longSent || []).filter(x => x.id !== id);
  DATA.deletedIds = DATA.deletedIds || [];
  if(id != null && !DATA.deletedIds.includes(id)) DATA.deletedIds.push(id);
  hubSave(); renderHistory();
  toast('已删除该拆解');
}
