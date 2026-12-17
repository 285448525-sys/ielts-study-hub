// 9/24: Level (Lv) filtering has been retired — since DHP launched, Lv is only a display proxy for half-life, so filtering by it has no real meaning.
const WORD_FILTERS = { type: 'all', err: 'all' };

function setWordFilterType(type){
  WORD_FILTERS.type = type;
  document.querySelectorAll('#filterType .chip').forEach(b => b.classList.toggle('active', b.dataset.type === type));
}
function setWordFilterErr(err){
  WORD_FILTERS.err = err;
  document.querySelectorAll('#filterErr .chip').forEach(b => b.classList.toggle('active', b.dataset.err === err));
}

/* ===== Word bank list: group collapse + paged rendering + checkbox practice (prevents lag with 1400+ words, 9/17) =====
   Rendering strategy: collapsed by major category by default (click a group header to expand/collapse); when expanded, each group first renders 30 entries,
   and the "Load more" button appends progressively; collapsing clears the group body to release DOM. Search uses a flat paged list.
   Delete/check/expand all go through container-level event delegation on #wordList, no more per-entry binding. */
const BANK_PAGE_SIZE = 30;              // Initial entries per group / "Load more" step size
let _bankExpanded = {};                 // Group collapse state {groupKey:bool}, all collapsed by default
let _bankShown = {};                    // Rendered entry count per group {groupKey:n}
let _bankChecked = new Set();           // Checked word ids (in memory, preserved across filters)
let _bankGroups = {};                   // Snapshot of the currently rendered groups {groupKey:[word,...]}, used by "Load more" to fetch entries
let _bankReadonly = false;              // design/78: official word bank view = read-only rows (no checkboxes/delete); renderWords follows the word bank setting

function bankErrTier(w){
  const e = Number((w.errTotal != null) ? w.errTotal : (w.mcLapses || 0)) || 0;
  if(e <= 0) return null;
  return e >= 5 ? '5p' : String(e);
}
function errTierLabel(t){ return t === '5p' ? '错 5 次及以上' : '错 ' + t + ' 次'; }

/* "Error" filter chips (with word counts per bucket). Chips are rebuilt when the word bank changes; call site = start of renderWords. */
function initErrFilter(){
  const box = $('#filterErr');
  if(!box) return;
  const counts = { '1':0, '2':0, '3':0, '4':0, '5p':0 };
  // design/78: data source goes through wbWords() (custom=DATA.words / official=in-memory word bank); ensureWordV12 migration is only needed for custom
  const _ob = wbActive() !== 'custom';
  (wbWords() || []).forEach(w => { if(!_ob) ensureWordV12(w); const t = bankErrTier(w); if(t) counts[t]++; });
  let html = '<button class="chip" data-err="all">全部</button>';
  ['1','2','3','4','5p'].forEach(t => {
    if(counts[t] > 0) html += `<button class="chip" data-err="${t}">${errTierLabel(t)}（${counts[t]}）</button>`;
  });
  box.innerHTML = html;
  // Fall back to "All" when the bucket has no words left (all deleted) — after rebuilding chips, if the current bucket has no matching words, the filter would show an empty list
  if(WORD_FILTERS.err !== 'all' && !box.querySelector(`[data-err="${WORD_FILTERS.err}"]`)){
    WORD_FILTERS.err = 'all';
  }
  box.querySelectorAll('.chip').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.err === WORD_FILTERS.err);
    btn.addEventListener('click', () => { setWordFilterErr(btn.dataset.err); renderWords(); });
  });
}

function groupByType(list){
  const word = [], phrase = [];
  list.forEach(w => { (/\s/.test(String(w.en || '')) ? phrase : word).push(w); });
  const groups = [];
  if(word.length)   groups.push({ key:'t-word',   name:'单词', items:word });
  if(phrase.length) groups.push({ key:'t-phrase', name:'词组', items:phrase });
  return groups;
}
/* ============================================================
   10/3 A version "group by learning status" — borrowing the competitor's "review first" approach
   Five groups: due today / previously wrong / learning / mastered / phrases·expressions
   **All data comes from existing fields** (wordIntervalDesc / errTotal / level / cleared / en containing spaces),
   orthogonal to filters/search: enabled only in "custom view + no search term + no filter"; otherwise use the original grouping.
   ============================================================ */
var WB_STATUS_ICONS = {
  due:   '<path d="M12 3 2 8l10 5 10-5-10-5Z"/>',
  wrong: '<path d="M4 20V10M10 20V4M16 20v-7M22 20h-20"/>',
  learn: '<path d="M12 7v5l3 2"/><circle cx="12" cy="12" r="9"/>',
  done:  '<path d="M5 12l5 5 9-9"/>',
  phrase:'<path d="M4 6h16M4 12h16M4 18h10"/>',
};
function wbWordDue(w){
  if(typeof wordIntervalDesc !== 'function') return null;
  try{ return wordIntervalDesc(w); }catch(e){ return null; }
}
function groupByStatus(list){
  const due = [], wrong = [], learning = [], mastered = [], phrase = [];
  list.forEach(w => {
    if(!w) return;
    const en = String(w.en || '');
    if(/\s/.test(en)){ phrase.push(w); return; }   // Phrases form their own group and don't participate in learning status
    const lv = Number(w.level) || 0;
    const errN = Number(w.errTotal != null ? w.errTotal : (w.mcLapses || 0)) || 0;
    const info = wbWordDue(w);
    if(errN > 0) wrong.push(w);
    /* "Due today" = actually due (including overdue) and not yet mastered.
       ⚠️ 10-23 fix: previously checked `info.overdue || info.next`, but info.next is a **display string** —
       it has a value whenever the schedule isn't empty (even "in 70 days" counted), so "Due today" pulled in all unmastered words
       (measured 24 words: today card said 19, book card said 14, list group also 19 — three numbers, three different results).
       Now it uniformly uses the same check as the book card/capsule: wbWordState().due, so all three stay consistent. */
    if(w.cleared !== true && wbWordState(w).due) due.push(w);
    if(w.cleared === true){ (lv >= 5) ? mastered.push(w) : learning.push(w); }
    else learning.push(w);
  });
  /* Within-group sort: due-today by due urgency (overdue first) → more wrong answers first */
  const urg = w => { const i = wbWordDue(w); return (i && i.overdue) ? 0 : 1; };
  due.sort((a,b) => urg(a) - urg(b) || ((Number(b.errTotal)||0) - (Number(a.errTotal)||0)));
  wrong.sort((a,b) => (Number(b.errTotal)||0) - (Number(a.errTotal)||0));
  const groups = [];
  if(due.length)      groups.push({ key:'s-due',   name:'今天要复习', icon:'due',   desc:'已到期，优先刷',        items:due });
  if(wrong.length)    groups.push({ key:'s-wrong', name:'答错过的词', icon:'wrong', desc:'错得多，重点巩固',      items:wrong });
  if(learning.length) groups.push({ key:'s-learn', name:'学习中',     icon:'learn', desc:'还没到Lv 5',items:learning });
  if(mastered.length) groups.push({ key:'s-done',  name:'已掌握',     icon:'done',  desc:'Lv ≥ 5，可忽略',        items:mastered });
  if(phrase.length)   groups.push({ key:'s-phrase',name:'词组 / 短语', icon:'phrase',desc:'短语与固定搭配',items:phrase });
  return groups;
}
function statusGroupHeadHtml(g){
  const open = !!_bankExpanded[g.key];
  const ic = WB_STATUS_ICONS[g.icon] || WB_STATUS_ICONS.learn;
  return `
  <details class="wb-grp" data-group="${g.key}"${open ? ' open' : ''}>
    <summary class="wb-grp-head">
      <span class="wb-grp-caret" aria-hidden="true">▶</span>
      <svg class="wb-grp-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ic}</svg>
      <b>${escapeHtml(g.name)}</b>
      <span class="wb-grp-n">${g.items.length} 个</span>
      <span class="wb-grp-desc">${escapeHtml(g.desc || '')}</span>
    </summary>
    <div class="wb-grp-body" data-body="${g.key}"><ul class="wl-group-list" data-list="${g.key}"></ul></div>
  </details>`;
}
function groupByErr(list){
  const buckets = { '5p':[], '4':[], '3':[], '2':[], '1':[] };
  list.forEach(w => { const t = bankErrTier(w); if(t && buckets[t]) buckets[t].push(w); });
  // Higher error buckets first; within the same bucket, words with more errors come first
  return ['5p','4','3','2','1'].filter(t => buckets[t].length).map(t => {
    buckets[t].sort((a,b) => (Number(b.errTotal) || 0) - (Number(a.errTotal) || 0));
    return { key:'e' + t, name:errTierLabel(t), items:buckets[t] };
  });
}

function groupHeadHtml(g){
  const open = !!_bankExpanded[g.key];
  return `
  <div class="wl-group ${open ? 'open' : ''}" data-group="${g.key}">
    <button class="wl-group-head" data-toggle="${g.key}" type="button">
      <svg class="wl-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
      <span class="wl-group-name">${escapeHtml(g.name)}</span>
      <span class="wl-group-count">${g.items.length}</span>
    </button>
    <div class="wl-group-body" data-body="${g.key}"><ul class="wl-group-list"></ul></div>
  </div>`;
}

function bankItemHtml(w){
  const lv = (w.level != null) ? (Number(w.level) || 0) : 0;
  // design/58 block 3: show next review time inline in word bank rows (read-only; wordIntervalDesc is defined in practice.js and globally available on the same page)
  const _info = (typeof wordIntervalDesc === 'function') ? wordIntervalDesc(w) : null;
  const dueText = (_info && _info.next) ? _info.next : '';
  const dueCls = (_info && _info.overdue) ? ' overdue' : '';
  const isPhrase = /\s/.test(String(w.en || ''));
  const meanHtml = isPhrase
    ? `<span class="wl-sense"><span class="wl-sense-pos">phrase.</span><span class="wl-sense-cn">${escapeHtml(w.cn || '')}</span></span>`
    : formatMean(w.pos, w.cn);
  const errN = Number((w.errTotal != null) ? w.errTotal : (w.mcLapses || 0)) || 0;
  /* 10/3 A version: word entries switched to a horizontal row layout (.row) — checkbox + word (fixed width 132px) + definition (fills remaining space) + tag group + delete.
     Tags expanded from the lone "Lv N" to up to 3 (due/overdue · wrong N · Lv N), so all three dimensions are visible at a glance.
     The official word bank still uses obBankItemHtml (read-only rows, no checkbox/delete); that side is unaffected. */
  const tg = [];
  if(dueCls === ' overdue') tg.push('<span class="wl-tg over">已过期</span>');
  else if(dueText) tg.push('<span class="wl-tg due">' + escapeHtml(dueText) + '</span>');
  if(errN > 0) tg.push('<span class="wl-tg err">错 ' + errN + '</span>');
  tg.push('<span class="wl-tg lv">Lv ' + lv + '</span>');
  return `
    <li class="wl-item row" data-en="${escapeHtml(w.en)}">
      <input type="checkbox" class="wl-check" data-check="${w.id}" aria-label="选中 ${escapeHtml(w.en)}" />
      <span class="wl-word">${escapeHtml(w.en)}</span>
      <div class="wl-senses">${meanHtml}</div>
      <span class="wl-tags">${tg.join('')}</span>
      <button class="wl-del" data-del="${w.id}" title="删除" aria-label="删除">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:14px;height:14px" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
      </button>
    </li>`;
}

/* design/78: official word bank grouped by sl sub-list (awl.json sl 1–10; group 1 = top-frequency 60 words, group 10 = 30 words).
   Group names don't include word counts — the wl-group-count badge already shows items.length.
   10-24: question-stem high-frequency words (qstem) have 50 chapters; group names must show frequency ranges like "535 times and above" and "47~70 times" —
   the word bank carries meta.chapters (idx→name); use it when present, otherwise fall back to "Group N". */
function groupBySl(list){
  const buckets = {};
  list.forEach(w => { const s = Number(w.sl) || 10; (buckets[s] || (buckets[s] = [])).push(w); });
  /* Get the chapters mapping of the currently active word bank (official banks only; custom never reaches here) */
  let chName = null;
  try{
    const id = (typeof OB_BANKS !== 'undefined' && typeof wbActive === 'function') ? wbActive() : '';
    if(id && id !== 'custom' && window.__OB && window.__OB.banks && window.__OB.banks[id]){
      const meta = window.__OB.banks[id].meta;
      if(meta && Array.isArray(meta.chapters)){
        chName = {};
        meta.chapters.forEach(c => { chName[c.idx] = c.name; });
      }
    }
  }catch(e){ chName = null; }
  return Object.keys(buckets).map(Number).sort((a,b) => a-b).map(s => ({
    key: 's' + s,
    name: (chName && chName[s]) ? chName[s] : ('第 ' + s + ' 组' + (s === 1 ? '・最高频' : '')),
    items: buckets[s]
  }));
}

/* design/78: read-only rows for the official word bank — reuse bankItemHtml's Lv / next review / wrong count display,
   removing the checkbox and delete button; clicking a row does nothing (the detail panel is a future task). */
function obBankItemHtml(w){
  const lv = (w.level != null) ? (Number(w.level) || 0) : 0;
  // design/58 block 3: show next review time inline in word bank rows (read-only; wordIntervalDesc is defined in practice.js and globally available on the same page)
  const _info = (typeof wordIntervalDesc === 'function') ? wordIntervalDesc(w) : null;
  const dueText = (_info && _info.next) ? _info.next : '';
  const dueCls = (_info && _info.overdue) ? ' overdue' : '';
  const meanHtml = formatMean(w.pos, w.cn);
  const errN = Number((w.errTotal != null) ? w.errTotal : (w.mcLapses || 0)) || 0;
  const errHtml = errN > 0 ? `<span class="wl-err" title="累计答错 ${errN} 次">错 ${errN}</span>` : '';
  return `
    <li class="wl-item">
      <span class="wl-word">${escapeHtml(w.en)}</span>
      <div class="wl-senses">${meanHtml}</div>
      ${errHtml}
      <span class="wl-lv">Lv ${lv}${dueText ? '<span class="wl-due' + dueCls + '">· ' + dueText + '</span>' : ''}</span>
    </li>`;
}

/* Append the next page of entries to the group body and maintain the "Load more" button */
function renderGroupSlice(gkey, items, body){
  if(!body) return;
  const shown = _bankShown[gkey] || 0;
  const slice = items.slice(shown, shown + BANK_PAGE_SIZE);
  _bankShown[gkey] = shown + slice.length;
  const ul = body.querySelector('.wl-group-list');
  if(ul){
    ul.insertAdjacentHTML('beforeend', slice.map(w => _bankReadonly ? obBankItemHtml(w) : bankItemHtml(w)).join(''));
    ul.querySelectorAll('.wl-check').forEach(cb => { if(_bankChecked.has(cb.dataset.check)) cb.checked = true; });
  }
  let more = body.querySelector('.wl-more');
  const rest = items.length - (_bankShown[gkey] || 0);
  if(rest > 0){
    if(!more){
      more = document.createElement('button');
      more.type = 'button';
      more.className = 'wl-more';
      body.appendChild(more);
    }
    more.dataset.more = gkey;
    more.textContent = `展开更多（还有 ${rest} 个）`;
  } else if(more) more.remove();
}

function toggleBankGroup(gkey){
  const grp = document.querySelector(`.wl-group[data-group="${gkey}"]`);
  if(!grp) return;
  const body = grp.querySelector('.wl-group-body');
  if(!body) return;
  const open = !_bankExpanded[gkey];
  _bankExpanded[gkey] = open;
  grp.classList.toggle('open', open);
  if(open && !body.dataset.init){
    body.dataset.init = '1';
    renderGroupSlice(gkey, _bankGroups[gkey] || [], body);
  } else if(!open){
    // Clear the group body on collapse to release DOM (prevents DOM pile-up from slowing the page after heavy expansion)
    body.innerHTML = '<ul class="wl-group-list"></ul>';
    delete body.dataset.init;
    _bankShown[gkey] = 0;
  }
}

function bankUpdateActionBar(){
  const bar = $('#bankActionBar');
  if(!bar) return;
  const n = _bankChecked.size;
  bar.hidden = n === 0;
  const el = $('#bankCheckedN');
  if(el) el.textContent = n;
}

/* Checked word ids → lowercase en list (for startSessionFromPool) */
function bankCheckedEns(){
  const ids = Array.from(_bankChecked);
  return (DATA.words || []).filter(w => ids.includes(w.id)).map(w => String(w.en || '').trim().toLowerCase());
}

/* ===== Major-category collapse panel (finalized 9/17: three major category buttons — type/level/error; all collapsed by default,
   clicking one expands its sub-category chip row; when a filter is not "All", the button stays highlighted and shows the current value) ===== */
let _bankOpenCat = null;   // 'type' | 'err' | null

function catBtnValue(cat){
  if(cat === 'type')  return WORD_FILTERS.type  === 'all'    ? '' : (WORD_FILTERS.type === 'phrase' ? '词组' : '单词');
  if(cat === 'err')   return WORD_FILTERS.err   === 'all'    ? '' : errTierLabel(WORD_FILTERS.err);
  return '';
}

function syncCatBtns(){
  ['type','err'].forEach(cat => {
    const btn = document.querySelector(`.wl-cat-btn[data-cat="${cat}"]`);
    if(!btn) return;
    const val = catBtnValue(cat);
    btn.classList.toggle('filtered', !!val);
    btn.classList.toggle('open', _bankOpenCat === cat);
    let lab = btn.querySelector('.wl-cat-val');
    if(!lab){ lab = document.createElement('span'); lab.className = 'wl-cat-val'; btn.insertBefore(lab, btn.querySelector('.wl-cat-caret')); }
    lab.textContent = val;
    const panel = document.getElementById('catPanel-' + cat);
    if(panel) panel.hidden = _bankOpenCat !== cat;
  });
}

function toggleCatPanel(cat){
  _bankOpenCat = (_bankOpenCat === cat) ? null : cat;
  syncCatBtns();
}

ready(() => {
  $('#smartImport').addEventListener('click', importSmart);
  /* 10/3 A version: today's review card "Start review" + AI import collapsible bar expand/collapse (two pure UI states, no data changes) */
  const wbGo = $('#wbTodayGo'); if(wbGo) wbGo.addEventListener('click', todayCardGo);
  const impBar = $('#wlImpBar'), impBody = $('#wlImpBody'), impCard = $('#bankImportCard');
  if(impBar && impBody && impCard){
    impBar.addEventListener('click', () => {
      const open = impBody.hidden;
      impBody.hidden = !open;
      impCard.classList.toggle('open', open);
      impBar.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }
  $('#searchWord').addEventListener('input', renderWords);
  /* 🔴 10/20 late night (she approved): the word bank tidies itself; no buttons.
     The original "AI fill-in" button was removed; the "Merge duplicate words" button I added last batch was removed too — her exact words:
     "I actually wanted to remove the AI fill-in button, and you added another button on top; I want this feature to be complete as soon as it's imported."
     Both functions now moved down here: **run silently once on page entry** (duplicate merge + definition cleanup + phrase POS normalization). */
  try{ if(typeof autoTidyWords === 'function') autoTidyWords(); }catch(e){ console.warn('[ready:autoTidyWords]', e); }
  /* Run once more after cloud merge completes: cross-device duplicates are exactly what gets merged in at that moment (one id on each end).
     autoTidyWords is idempotent; on the second pass, if there are no duplicates left it makes zero changes, doesn't write to disk, and doesn't re-render. */
  document.addEventListener('hub:data-merged', function(){
    try{ if(typeof autoTidyWords === 'function') autoTidyWords(); }catch(e){ console.warn('[merged:autoTidyWords]', e); }
  });
  document.querySelectorAll('#filterType .chip').forEach(btn => {
    btn.addEventListener('click', () => { setWordFilterType(btn.dataset.type); renderWords(); });
  });
  bindDrop();
  
  document.querySelectorAll('.wl-cat-btn').forEach(btn => {
    btn.addEventListener('click', () => toggleCatPanel(btn.dataset.cat));
  });
  // Word bank list event delegation (one binding instead of the old per-entry addEventListener — no more lag with 1400+ words)
  const listBox = $('#wordList');
  if(listBox){
    listBox.addEventListener('click', e => {
      const more = e.target.closest('.wl-more');
      if(more){
        const gkey = more.dataset.more;
        const body = more.closest('.wl-group-body');
        renderGroupSlice(gkey, _bankGroups[gkey] || [], body);
        return;
      }
      const head = e.target.closest('.wl-group-head');
      if(head){ toggleBankGroup(head.dataset.toggle); return; }
      const del = e.target.closest('.wl-del');
      if(del){
        _bankChecked.delete(del.dataset.del);
        deleteWord(del.dataset.del);
        return;
      }
    });
    listBox.addEventListener('change', e => {
      const cb = e.target.closest('.wl-check');
      if(!cb) return;
      if(cb.checked) _bankChecked.add(cb.dataset.check);
      else _bankChecked.delete(cb.dataset.check);
      bankUpdateActionBar();
    });
    /* 🔴 10/6 02:25 fix for "clicking Learning / Mastered / Phrases does nothing".
       These five status groups are rendered with **native <details> + <summary>** (statusGroupHeadHtml),
       while entries are **lazy-rendered** — only on expansion does renderGroupSlice insert words into the <ul>.
       Previously the only entry point that triggered filling was the `.wl-group-head` click delegation (a custom button used by **normal groups**);
       a <summary> opening its details goes through native browser expansion, and nobody fills it → the group body has only an empty <ul>
       → it expands into nothing, which looks like "clicking does nothing".
       The two groups expanded by default (s-due "Due today" / s-wrong "Previously wrong") were filled at render time, so only those two worked
       — exactly matching her "only these three modules don't respond".
       ⚠️ toggle events **don't bubble**, so they can only be caught on ancestors during the capture phase (third arg true).
       Also syncs _bankExpanded: previously, after expanding with native details, the next renderWords would collapse it again. */
    listBox.addEventListener('toggle', e => {
      const d = (e.target && e.target.closest) ? e.target.closest('details.wb-grp') : null;
      if(!d) return;
      const key = d.dataset.group || '';
      /* ⚠️ The class name is wb-grp-body (**wb**), don't write it as wl-group-body — that's the container name used by
         the groupHeadHtml "official word bank/filter group" set. The two functions each have their own, and this bit us on 20261006:
         writing wl- → querySelector returns null → the `if(!body) return` below silently exits
         → expansion is an empty shell, exactly the cause of "these three modules don't respond". */
      const body = d.querySelector('.wb-grp-body');
      if(!body) return;
      _bankExpanded[key] = !!d.open;
      if(d.open){
        if(body.querySelector('.wl-group-list li')) return;   // Groups expanded at render time are already filled; don't insert again
        body.dataset.init = '1';
        renderGroupSlice(key, _bankGroups[key] || [], body);
      }else{
        body.innerHTML = '<ul class="wl-group-list"></ul>';   // Collapse releases DOM immediately, same strategy as toggleBankGroup
        delete body.dataset.init;
        _bankShown[key] = 0;
      }
    }, true);
  }
  const pracBtn = $('#bankPracticeBtn');
  if(pracBtn){
    pracBtn.addEventListener('click', () => {
      const ens = bankCheckedEns();
      if(ens.length < 2){
        const hint = $('#importHint');
        if(hint) hint.textContent = '至少勾选 2 个词才能开始选词义练习。';
        return;
      }
      const ok = (typeof startSessionFromPool === 'function') ? startSessionFromPool(ens) : false;
      if(ok){
        _bankChecked.clear();
        document.querySelectorAll('#wordList .wl-check').forEach(cb => { cb.checked = false; });
        bankUpdateActionBar();
      }
    });
  }
  const clrBtn = $('#bankClearBtn');
  if(clrBtn){
    clrBtn.addEventListener('click', () => {
      _bankChecked.clear();
      document.querySelectorAll('#wordList .wl-check').forEach(cb => { cb.checked = false; });
      bankUpdateActionBar();
    });
  }
  // ── design/78: official word bank view buttons ──
  const offStart = $('#officialStartBtn');
  if(offStart){
    offStart.addEventListener('click', () => {
      if(wbActive() !== 'awl') wbSetActive('awl');
      pq = null;
      switchWordTab('study');   // pq is empty → switchWordTab internally calls autoStartSeeWord() to generate questions; don't call it again
    });
  }
  const offReset = $('#officialResetBtn');
  if(offReset){
    offReset.addEventListener('click', () => {
      // Two-step inline confirmation: first click enters armed state (auto-reverts after 3s without a second click); a second click actually resets
      if(offReset.dataset.armed !== '1'){
        offReset.dataset.armed = '1';
        offReset.classList.add('wb-danger-armed');
        offReset.textContent = '再点一次确认重置';
        setTimeout(() => {
          if(offReset.dataset.armed === '1'){
            offReset.dataset.armed = '';
            offReset.classList.remove('wb-danger-armed');
            offReset.textContent = '重置进度';
          }
        }, 3000);
        return;
      }
      offReset.dataset.armed = '';
      offReset.classList.remove('wb-danger-armed');
      offReset.textContent = '重置进度';
      wbResetBank(wbActive());
      pq = null;
      toast('官方词库进度已重置');
      renderWords();
    });
  }
  // Switch word bank: reset filters and collapse/paging/check state, then re-render (renderWords pulls data according to wbActive)
  // 11-01 freeze fix: at the moment of switching banks the main thread has just gone through serialization and disk write; an immediate full re-render (rebuilding the DOM for all 2779 words)
  // would block click response entirely → "page not responding". Let the browser paint one frame before re-rendering so clicks get instant feedback.
  document.addEventListener('wb:switched', () => {
    setWordFilterType('all'); setWordFilterErr('all');
    _bankExpanded = {}; _bankShown = {}; _bankGroups = {};
    _bankChecked.clear(); _bankOpenCat = null;

    if(window.requestAnimationFrame){
      requestAnimationFrame(() => renderWords());
    } else {
      renderWords();
    }
    bankUpdateActionBar();
  });
  renderWords();
});

/* Extract English words, original Chinese definitions, and leading POS markers from arbitrary text (no translation, only take what's already in the source):
   for the "no Key fallback" and reuse. In mixed Chinese/English, take the English fragment before the Chinese as the word and the Chinese part as the definition;
   pure English lines take only the first English word/phrase, with an empty definition. English trailing POS markers (n./v./adj./phrase. etc.)
   are stripped into pos and not merged into the word form — avoids storing "algorithm n. <Chinese definition>" as "algorithm n."; the POS info
   isn't wasted either: fallback import fills it in too, so import is complete. */
function extractWords(raw){
  const rows = [];
  const seen = new Set();
  /* Trailing POS markers: n. v. adj. adv. prep. conj. pron. num. phrase., possibly multiple separated by ; , */
  const POS_TAIL = /\s+(?:(?:n|v|adj|adv|prep|conj|pron|num|phrase)\.?\s*[;,]?\s*)+$/i;
  raw.split(/\n/).forEach(line => {
    line = line.trim(); if(!line) return;
    let en = '', cn = '', pos = '';
    const cjk = line.search(/[一-鿿]/);
    let headPart = '';
    if(cjk >= 0){
      headPart = line.slice(0, cjk);
      cn = line.slice(cjk).trim();
    } else {
      headPart = line;
    }
    /* Strip trailing POS markers before extracting English: fixes the word form and also extracts pos (POS info isn't wasted,
       and multiple POS separated by ; , won't be truncated because the English regex doesn't match ;) */
    const pm = headPart.match(POS_TAIL);
    if(pm){
      pos = pm[0].trim().replace(/[;,]/g, ';');
      headPart = headPart.slice(0, pm.index).trim();
    }
    const eng = headPart.match(/[A-Za-z][A-Za-z'.\-]*(?:\s+[A-Za-z][A-Za-z'.\-]*)*/);
    en = eng ? eng[0].trim() : '';
    if(!en) return;
    const key = en.toLowerCase();
    if(seen.has(key)) return;
    seen.add(key);
    rows.push({ en, cn, pos });
  });
  return rows;
}

/* Create a new word object (v1.2 field defaults). New words have level=0, nextReview=today, lastReview=null (never studied). */
function newWordV12(en, cn){
  const w = {
    id: uid(), en, cn: cn || '', ts: Date.now(),
    hardWord: false, keyWord: false, pos: '', ipa: ''
  };
  return resetWordProgress(w);
}

/* Reset word progress to the first stage (level 0 / due today).
   🔴 Since 10/20 late night, **only used for "new words"**: re-importing existing words goes through demoteWordProgress (drop one level, see below).
   Both places share the same field-writing convention so they never drift.
   Only objective progress fields are touched: cn/pos/ipa are content handled by the caller; hardWord / keyWord are her subjective
   annotations (word is still hard, still important) and are kept on progress reset; ts / id / en are never touched.
   ⚠️ resetEpoch (9/17): +1 on every reset. Cloud merge _mergeWords converges level/errTotal/nextReview and similar fields
   one-way via "take larger/later", so a local reset to 0 gets pulled back by an older max from another device
   — manifesting as "re-imported to study from scratch, but a while later progress reverts". epoch lets the "reset" subjective
   intent propagate across devices: the larger epoch wins the whole group of progress fields; equal epochs use the original max rule. */
function resetWordProgress(w){
  w.resetEpoch = (Number(w.resetEpoch) || 0) + 1;
  w.lastPracticeAt = null;   // design/84: after reset, clear "last practice time" so stale values don't make expired state look new in same-generation merges
  w.level = 0;
  w.nextReview = todayKey();
  w.errTotal = 0;
  w.errStreak = 0;
  w.okStreak = 0;
  w.lastReview = null;
  w.cleared = false;
  w.shortCount = 0;
  w.lastShortTouch = null;
  w.cleanRounds = 0;
  w.hist = [];   // design/59: resetting progress = starting from zero; answer history is cleared along with the resetEpoch group semantics
  return w;
}

/* 🔴 10/20 late night (she approved): re-importing an existing word = drop one level, not reset to zero.
   The old rule was resetWordProgress (level 0 + relearn today) — the rule she remembers is "when merged, the original word drops one level";
   resetting was too harsh: a word already at Lv 6 (60-day bucket) that merely appears in the list again would be knocked back to relearning today.
   New rule: level -1, floor at 0; next review scheduled by the standard interval of the new level (Lv 0 = 1 day).
   ⚠️ dh must be updated at the same time: since design/77 level is only a display proxy for dh (displayLevelFromH derives it from dh),
      changing only level without dh → the next correct answer does `w.level = displayLevelFromH(w.dh)` and computes it back to the old level, so the demotion never happened.
   ⚠️ resetEpoch still +1: lets the "demotion" intent propagate across devices (larger epoch wins the whole progress field group, see the comment above).
   Only the memory-strength axis is touched: errTotal / hist / lastReview / dd / hardWord / keyWord are "history and subjective annotations" and are all kept. */
function demoteWordProgress(w){
  w.resetEpoch = (Number(w.resetEpoch) || 0) + 1;
  const lv = Math.max(0, (Number(w.level) || 0) - 1);
  const gap = (typeof LEVEL_INTERVAL !== 'undefined' && Number(LEVEL_INTERVAL[lv]) > 0)
    ? Number(LEVEL_INTERVAL[lv]) : 1;
  w.level = lv;
  w.dh = gap;
  w.nextReview = (typeof addDays === 'function') ? addDays(todayKey(), gap) : todayKey();
  w.cleared = false;      // Demoted words always return to the review queue (otherwise Lv 5/6/7 still marked "mastered" never come back)
  w.okStreak = 0;         // Streak is a short-term state; dropping one level breaks it; cumulative error count errTotal is not erased
  w.errStreak = 0;
  return w;
}

/* Main entry: paste arbitrary content → AI picks out all English words + outputs Chinese definitions directly → batch import.
   When no DeepSeek Key is configured, degrades to pure regex extraction (no translation), so it still works without a Key. */
async function importSmart(){
  const raw = $('#smartInput').value.trim();
  const hint = $('#importHint');
  const btn = $('#smartImport');
  if(!raw){ toast('先粘贴点内容（单词 / 句子 / 段落都行）'); return; }

  // ── Fallback: AI unavailable (not logged in and no own Key) → regex extraction, no translation ──
  // 🔴 10/20 late night fix: previously checked `!DATA.settings.relayToken` (a field from the bring-your-own-Key era, retired on 10/1)
  //    → logged-in users also always took this fallback path, manifesting as "AI translation/fill-in is gone". Now uses aiAvailable() (common-ai.js).
  if(!aiAvailable()){
    const rows = extractWords(raw);
    if(!rows.length){ toast('没有识别到有效英文单词'); return; }
    const byKey = new Map();
    DATA.words.forEach(w => { const k = String(w.en || '').toLowerCase(); if(k && !byKey.has(k)) byKey.set(k, w); });
    let added = 0, updated = 0, skippedDeleted = 0;
    rows.forEach(r => {
      const key = r.en.toLowerCase();
      const tomb = 'en:' + key;
      if((DATA.deletedIds || []).includes(tomb)){ skippedDeleted++; return; }   // Mastered/deleted: don't revive
      /* The fallback path also extracts Chinese definitions and POS from the source text (extractWords now returns cn/pos), cleaned with
         the same rules as the AI path, so import is complete and definitions/POS are no longer dropped. */
      const clean = salvageWordCn(r.cn || '', '', /\s/.test(r.en)).cn || (r.cn || '');
      const pos = r.pos ? normPos(r.pos) : '';
      const exist = byKey.get(key);
      if(exist){
        /* Existing word: if the source has Chinese, fill in the definition; if it has POS, fill in POS (only fill empty fields, never overwrite existing), then drop one level. */
        if(clean && (!exist.cn || !exist.cn.trim())){ exist.cn = clean; }
        if(pos && (!exist.pos || !exist.pos.trim())){ exist.pos = pos; }
        demoteWordProgress(exist);
        updated++;
      } else {
        const w = newWordV12(r.en, clean);
        if(pos) w.pos = pos;
        byKey.set(key, w);
        DATA.words.push(w);
        added++;
      }
    });
    hubSave(); $('#smartInput').value = '';  renderWords();
    let msg = '成功导入 ' + added + ' 个（AI 暂不可用，已从原文提取释义）';
    if(updated) msg += '，降级 ' + updated + ' 个已有词（各降一级，最早到 Lv 0）';
    if(skippedDeleted) msg += '，跳过已掌握 ' + skippedDeleted + ' 个';
    /* The fallback path now extracts Chinese definitions from the source; pure English words without Chinese still have no definition —
       re-import once after logging in and AI will fill it in (and under the new rule it only drops one level, never resets to zero). */
    const guestTip = '。当前未登录，已从原文提取中文释义；原文没有中文的词，登录后重新导入一次即可自动补全。';
    toast(msg); if(hint) hint.textContent = msg + guestTip;
    return;
  }

  // ── Normal: call DeepSeek to extract words + output Chinese definitions → then automatically fill POS/phonetics (complete on import, 9/17 Zhizhi:
  //    no longer requires her to manually click "AI fill-in" after import. Two phases: phase ① extracts words + definitions with small output, never truncated;
  //    phase ② complete data (including ipa/pos) goes through the same batch logic as "AI fill-in" at 20/batch, writing to disk and rendering progressively between batches. ──
  btn.disabled = true; btn.textContent = 'AI 提取中…';
  if(hint) hint.textContent = 'AI 正在从内容里挑英文词并翻译…';
  const sys = '你是一个英文词库助手。从用户输入（可能是单个单词、一行词表、整段英文、或中英文混排）中，抽取所有值得记忆的英文单词或词组。' +
    '对每个词给出简洁中文释义（最多列 3 个常见义项，用“；”分隔）。' +
    '只返回 JSON 数组，格式：[{"en":"algorithm","cn":"算法；运算法则"}, ...]。不要任何解释文字、不要 markdown 围栏。' +
    '如果输入里没有英文单词，返回空数组 []。';
  try{
    const content = await callRelay('words', [{ role:'system', content: sys }, { role:'user', content: raw }], 0.3);
    const arr = aiJson(content);
    if(!Array.isArray(arr)) throw new Error('AI 返回格式异常');
    const byKey = new Map();
    DATA.words.forEach(w => { const k = String(w.en || '').toLowerCase(); if(k && !byKey.has(k)) byKey.set(k, w); });
    let added = 0, updated = 0, skippedDeleted = 0;
    const touched = [];   // Word objects involved in this import (new + reset): phase ② only fills these, doesn't touch the whole bank
    for(const item of arr){
      const en = String((item && item.en) || '').trim();
      const cn = String((item && item.cn) || '').trim();
      if(!en) continue;
      const key = en.toLowerCase();
      const tomb = 'en:' + key;
      if((DATA.deletedIds || []).includes(tomb)){ skippedDeleted++; continue; }   // Mastered/deleted: don't revive
      const clean = salvageWordCn(cn, '', /\s/.test(en)).cn || cn;   // Fix: old code called isPhrase(en), but that identifier didn't exist in the lexical scope → ReferenceError made AI import always fail
      const exist = byKey.get(key);
      if(exist){
        exist.cn = clean;          // Existing word: overwrite definition (same cleanup rules)
        demoteWordProgress(exist); // + drop progress one level (floor at Lv 0; hardWord/keyWord kept)
        touched.push(exist);
        updated++;
      } else {
        const w = newWordV12(en, clean);
        byKey.set(key, w);
        DATA.words.push(w);
        touched.push(w);
        added++;
      }
    }
    // Phrase POS is normalized locally to phrase. (same rule as autoTidyWords): the list rendering already auto-displays phrase.,
    // here we fill the field so the flashcard/practice pages share the same source, and phrases skip phase ② (cn present = complete; IPA optional and non-blocking)
    touched.forEach(w => { if(/\s/.test(w.en) && w.pos !== 'phrase.') w.pos = 'phrase.'; });
    hubSave(); $('#smartInput').value = '';  renderWords();
    let msg = '成功导入 ' + added + ' 个';
    if(updated) msg += '，降级 ' + updated + ' 个已有词（释义已更新，各降一级）';
    if(skippedDeleted) msg += '，跳过已掌握 ' + skippedDeleted + ' 个';
    toast(msg); if(hint) hint.textContent = msg;
    // ── Phase ②: auto-fill POS/phonetics (only for words from this import; failure doesn't affect imported definitions) ──
    const miss2 = touched.filter(wordNeedsFill);
    if(miss2.length){
      try{
        if(hint) hint.textContent = '导入完成，AI 正在补全词性与音标…（0/' + miss2.length + '）';
        const r2 = await aiFillWords(miss2, hint);
        if(r2 === 'format'){
          const fMsg = msg + '；词性/音标补全格式异常，重新导入一次即可重试';
          toast(fMsg); if(hint) hint.textContent = fMsg;
        } else {
          const left = DATA.words.filter(wordNeedsFill).length;
          const okMsg = msg + (left ? '（其中 ' + left + ' 个 AI 查不到音标，不影响使用）' : '，均含词性与音标');
          toast(okMsg); if(hint) hint.textContent = okMsg;
        }
      }catch(e2){
        /* AI-ERR-RELAY-1: if phase ② (POS/phonetics fill-in) fails, the raw string must likewise never leak through — the definitions are already imported;
           sentence order must say "the words have been imported" first, then that fill-in didn't succeed, so she doesn't think the whole batch failed. */
        console.error('[words] 词性/音标补全失败', e2);
        const fMsg = msg + '；词性/音标补全没成（' + ((typeof aiErrMsg === 'function') ? aiErrMsg(e2) : '过一分钟可重试') + '），不影响已经导进来的词';
        toast(fMsg); if(hint) hint.textContent = fMsg;
      }
    }
  }catch(e){
    /* AI-ERR-RELAY-1 (11-01): previously stitched e.message verbatim into the user message ("AI extraction failed: in-site AI channel returned 502"),
       which was neither plain language nor a next step. Now goes through the shared layer aiErrMsg(): plain-language reason + next step + raw string only in console. */
    console.error('[words] AI 导入失败', e);
    const fMsg = 'AI 提取失败：' + ((typeof aiErrMsg === 'function') ? aiErrMsg(e) : '过一分钟可重试');
    toast(fMsg);
    if(hint) hint.textContent = fMsg;
  }finally{
    btn.disabled = false; btn.textContent = 'AI 导入';
  }
}

/* POS normalization: normalize the various forms returned by the AI into standard abbreviations (n./v./adj./adv./prep./conj./pron./num.),
   multiple POS joined with semicolons (e.g. n.;v.). Compatible with full English words / Chinese / with or without periods. */
function normPos(s){
  s = String(s || '').trim().toLowerCase();
  if(!s) return '';
  const parts = s.split(/[;/,、\s]+/).map(p => p.trim()).filter(Boolean);
  const dict = {
    n:'n.', noun:'n.', 名词:'n.',
    v:'v.', verb:'v.', 动词:'v.',
    adj:'adj.', adjective:'adj.', 形容词:'adj.',
    adv:'adv.', adverb:'adv.', 副词:'adv.',
    prep:'prep.', preposition:'prep.', 介词:'prep.',
    conj:'conj.', conjunction:'conj.', 连词:'conj.',
    pron:'pron.', pronoun:'pron.', 代词:'pron.',
    num:'num.', numeral:'num.', 数词:'num.',
    int:'int.', interjection:'int.', 感叹词:'int.',
    art:'art.', article:'art.', 冠词:'art.'
  };
  const out = [];
  for(const p of parts){
    const key = p.replace(/\.+$/, '');
    let v = dict[key] || dict[p];
    if(!v){
      if(/^n/.test(p)) v = 'n.';
      else if(/^v/.test(p)) v = 'v.';
      else if(/^adj/.test(p)) v = 'adj.';
      else if(/^adv/.test(p)) v = 'adv.';
      else if(/^prep/.test(p)) v = 'prep.';
      else if(/^conj/.test(p)) v = 'conj.';
      else if(/^pron/.test(p)) v = 'pron.';
      else if(/^num/.test(p)) v = 'num.';
      else if(/^int/.test(p)) v = 'int.';
      else if(/^art/.test(p)) v = 'art.';
      else v = p; // Keep the original value as a fallback
    }
    if(v && !out.includes(v)) out.push(v);
  }
  return out.join(';');
}

/* Determine whether a word "still needs AI fill-in" (extracted into its own function for unit testing):
   - Phrases (containing spaces): only need a Chinese definition; IPA is optional (models often can't find it and it shouldn't block "filled").
   - Single words: need cn + pos + ipa all present. */
function wordNeedsFill(w){
  const isPhrase = en => /\s/.test(String(en || ''));
  const phrase = isPhrase(w.en);
  const missCn = !(w.cn && w.cn.trim());
  if(phrase) return missCn;                                   // Phrases only check definition; IPA optional
  return missCn || !(w.pos && w.pos.trim()) || !(w.ipa && w.ipa.trim());
}

/* Fill a batch of words with complete AI data (cn/pos/ipa), 20 per batch to avoid exceeding tokens.
   Only fill missing fields, never overwrite existing data; phrase (containing spaces) POS is uniformly phrase., IPA optional
   (models often can't find it for phrases, so it's not a blocking condition for "filled").
   Phase ② of "AI import" uses it (9/17 Zhizhi: import should be complete right away, no second click on fill-in);
   🔴 Since 10/20 late night it is the **only caller** — the original "AI fill-in" button and backfillCn() were deleted at her request.
   Returns 'ok' | 'format' (AI response couldn't be parsed as a JSON array; already logged to console and aborted);
   network/API exceptions are thrown directly; the caller decides the message. */
async function aiFillWords(words, hint){
  const isPhrase = en => /\s/.test(String(en || ''));
  for(let i=0; i<words.length; i+=20){      // 20 per batch to avoid exceeding tokens
    const chunk = words.slice(i, i+20);
    const enList = chunk.map(w => w.en).join('\n');
    const sys = '你是英文词库助手。下面每行一个英文单词或词组。请给每个词返回：' +
      '①简洁中文释义（最多 3 个义项，用";"分隔）；' +
      '②词性，用标准英文缩写（n./v./adj./adv./prep./conj./pron./num.），多个词性用分号分隔如 n.;v.；' +
      '词组（含空格）务必输出 pos:"phrase."；' +
      '③音标，用 IPA 格式，如 /ˈælɡərɪðəm/（单词尽量给出，词组查不到可留空字符串）。' +
      '注意：每个词都必须给出①和②，不要留空；顺序与输入一致。' +
      '只返回 JSON 数组：[{"en":"algorithm","cn":"算法；运算法则","pos":"n.","ipa":"/ˈælɡərɪðəm/"}, ...]，不要任何解释文字、不要 markdown 围栏。';
    const content = await callRelay('words', [{ role:'system', content: sys }, { role:'user', content: enList }], 0.3);
    const arr = aiJson(content);
    if(!Array.isArray(arr)){
      console.error('[aiFillWords] AI 返回无法解析为 JSON 数组：', content);
      return 'format';
    }
    // Trim both sides to avoid the model adding leading/trailing spaces to en and breaking matching (old logic missed fills because of this)
    const map = {};
    arr.forEach(x => { if(x && x.en) map[String(x.en).toLowerCase().trim()] = x; });
    let filled = 0;
    chunk.forEach(w => {
      const it = map[String(w.en).toLowerCase().trim()];
      if(!it) return;
      if(!w.cn || !w.cn.trim()){ const c = String(it.cn || '').trim(); if(c){ w.cn = (salvageWordCn(c, w.ipa, isPhrase(w.en)).cn || c); filled++; } }
      if(isPhrase(w.en)){
        if(w.pos !== 'phrase.'){ w.pos = 'phrase.'; filled++; }   // Phrase POS uniformly phrase.
      } else if(!w.pos || !w.pos.trim()){ const p = normPos(it.pos); if(p){ w.pos = p; filled++; } }
      if(!w.ipa || !w.ipa.trim()){ const ipa = String(it.ipa || '').trim(); if(ipa){ w.ipa = ipa; filled++; } }
    });
    hubSave(); renderWords();
    if(hint) hint.textContent = 'AI 正在补全词性与音标… ' + Math.min(i+20, words.length) + '/' + words.length;
  }
  return 'ok';
}

/* 🔴 10/20 late night: the original `backfillCn()` (handler for the "AI fill-in" button) was removed entirely.
   Her exact words: "I actually wanted to remove the AI fill-in button... I want this feature to be complete as soon as it's imported."
   The only thing in it with lasting value = **re-cleaning all definitions in the bank through salvageWordCn** (her 9/7 request for "once and for all" formatting),
   now moved into steps ②③ of autoTidyWords and run automatically on page entry — the feature isn't lost, she just doesn't have to click.
   ⚠️ aiFillWords() stays: phase ② of AI import still uses it to fill POS/phonetics in one pass (key to "complete on import"). */

/* Drag a file into the box: read plain-text file content into the input, then go through the original "Import" flow (importSmart).
   .txt/.md/.csv/.json use text; .xlsx/.xls/.xlsm are parsed by SheetJS (lazy-loaded on demand from js/vendor/xlsx.full.min.js). */
function bindDrop(){
  const box = $('#smartInput');
  const zone = $('#dropZone') || box;
  ['dragenter','dragover'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add('drag-over'); }));
  ['dragleave','drop'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove('drag-over'); }));
  zone.addEventListener('drop', e => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if(!f) return;
    const m = f.name.match(/\.([a-z0-9]+)$/i);
    const ext = m ? m[1].toLowerCase() : '';
    if(ext === 'xlsx' || ext === 'xls' || ext === 'xlsm'){ handleExcelFile(f); return; }
    const okExt = ['txt','md','csv','json','text'].includes(ext);
    if(!okExt){ toast('目前只支持 .txt/.md/.csv/.json 文本文件，或 .xlsx/.xls Excel 文件'); return; }
    const reader = new FileReader();
    reader.onload = () => { box.value = reader.result; toast('已读入「'+f.name+'」，点「导入」即可'); };
    reader.onerror = () => toast('文件读取失败');
    reader.readAsText(f);
  });
}

/* Load the Excel parsing library on demand (about 880KB, downloaded only when an Excel file is dropped in, then cached by the browser). */
function ensureXLSX(){
  if(window.XLSX) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'js/vendor/xlsx.full.min.js?v=20260906a';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('解析库下载失败，请检查网络后重试'));
    document.head.appendChild(s);
  });
}

/* Excel file import: read the first sheet → convert rows to word entries.
   If all rows have Chinese definitions → import directly (definitions kept as-is, no AI, no quota usage);
   if any row lacks a definition → convert to text and fill the box, then click "AI import" to complete translations. */
async function handleExcelFile(f){
  const hint = $('#importHint');
  try{
    toast('正在读取 Excel…');
    await ensureXLSX();
    const buf = await f.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    if(!ws){ toast('Excel 里没有工作表'); return; }
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
    const entries = excelRowsToEntries(rows);
    if(!entries.length){ toast('Excel 里没识别到英文单词'); return; }
    if(entries.every(e => e.cn)){
      const byKey = new Map();
      DATA.words.forEach(w => { const k = String(w.en || '').toLowerCase(); if(k && !byKey.has(k)) byKey.set(k, w); });
      let added = 0, updated = 0, skippedDeleted = 0;
      entries.forEach(e => {
        const key = e.en.toLowerCase();
        const tomb = 'en:' + key;
        if((DATA.deletedIds || []).includes(tomb)){ skippedDeleted++; return; }   // Mastered/deleted: don't revive
        const r = salvageWordCn(e.cn, e.ipa, /\s/.test(e.en));   // Directly read definitions with the same cleanup rules (example sentences/frequency/inflection notes, etc.)
        const exist = byKey.get(key);
        if(exist){
          exist.cn = r.cn;                                       // Existing word: overwrite definition
          if(e.pos) exist.pos = normPos(e.pos);                  // Also fill in POS/phonetics
          if(e.ipa) exist.ipa = e.ipa; else if(r.ipa) exist.ipa = r.ipa;
          demoteWordProgress(exist);   // Drop progress one level (floor at Lv 0)
          updated++;
        } else {
          const w = newWordV12(e.en, r.cn);
          if(e.pos) w.pos = normPos(e.pos);
          if(e.ipa) w.ipa = e.ipa; else if(r.ipa) w.ipa = r.ipa;
          byKey.set(key, w);
          DATA.words.push(w);
          added++;
        }
      });
      hubSave(); $('#smartInput').value = '';  renderWords();
      let msg = 'Excel 直读导入 ' + added + ' 个（释义原样保留，未走 AI）';
      if(updated) msg += '，降级 ' + updated + ' 个已有词（释义已更新，各降一级）';
      if(skippedDeleted) msg += '，跳过已掌握 ' + skippedDeleted + ' 个';
      toast(msg); if(hint) hint.textContent = msg;
      return;
    }
    $('#smartInput').value = entries.map(e => e.cn ? (e.en + ' ' + e.cn) : e.en).join('\n');
    const miss = entries.filter(e => !e.cn).length;
    const msg = '已读入 ' + entries.length + ' 行（' + miss + ' 行缺释义），点「AI 导入」补全翻译';
    toast(msg); if(hint) hint.textContent = msg;
  }catch(err){
    /* AI-ERR-RELAY-1 (11-01): the Excel path isn't an AI failure (it's the parser library download / spreadsheet format), so don't apply aiErrMsg's
       AI wording; but the same rule applies: **the raw error string must never be spliced into the UI**. Parser download failures and spreadsheet
       errors have our own Chinese reasons, shown directly; everything else (English strings thrown by third-party parser libs) uses a generic sentence. */
    console.error('[words] Excel 导入失败', err);
    const m = String((err && err.message) || '');
    const why = (/[\u4e00-\u9fa5]/.test(m) && m) || '文件打不开，确认是 .xlsx / .xls 表格后可重试';
    toast('Excel 读取失败：' + why);
    if(hint) hint.textContent = 'Excel 读取失败：' + why;
  }
}

/* Excel row array → word entries: take the first pure-English word/phrase cell in each row as en; a cell containing Chinese is the definition
   (leading POS markers like "n. " are split into pos); pure POS cells (e.g. "n.") go to pos; leading row numbers are stripped automatically.
   Metadata cells from old word-bank tool exports (frequency/timestamp/phonetics/example sentences etc.) are filtered out and never become definitions. */
function excelRowsToEntries(rows){
  const out = [];
  const seen = new Set();
  (rows || []).forEach(cells => {
    if(!Array.isArray(cells)) return;
    const vals = cells.map(c => String(c == null ? '' : c).trim().replace(/^\d+[.、)]\s*/, ''))
      .map(s => s.trim()).filter(Boolean);
    if(!vals.length) return;
    let en = '';
    const cnParts = [], posParts = [];
    let ipa = '';
    for(const v of vals){
      const hasCn = /[一-鿿]/.test(v);
      if(!en && !hasCn && /^[A-Za-z][A-Za-z'.\-]*(?:\s+[A-Za-z][A-Za-z'.\-]*)*$/.test(v)){ en = v; continue; }
      if(hasCn){
        if(/^(?:词组|单词)?\d+(?:\s*[~～]\s*\d+)?\s*次(?:\s*(?:及以上|以上|\+))?$/.test(v)) continue;      // Word frequency 120~149 / phrase 11~19 / phrase 20 and above
        if(/\d{4}-\d{1,2}-\d{1,2}/.test(v)) continue;          // Date timestamp
        const ph = v.match(/^(?:phrase|phr|短语)\s*[.、:：]?\s*([一-鿿].*)$/i);   // phrase. tag → strip it; phrases keep no POS
        if(ph){ cnParts.push(ph[1]); continue; }
        const pm = v.match(/^((?:[A-Za-z]{1,4}\.\s*)+)([一-鿿].*)$/);
        if(pm){ posParts.push(pm[1].trim()); cnParts.push(pm[2]); } else cnParts.push(v);
        continue;
      }
      if(/^[A-Za-z]{1,4}\.$/i.test(v)){ posParts.push(v); continue; }
      if(!ipa && /[ˈˌːəɪʊɛɔæʃŋθðɑʌɜˑʒʤ]/.test(v)){ ipa = v.replace(/^[/\s]+|[/\s]+$/g, ''); continue; }  // Phonetic cell → ipa field
      /* Other pure-English cells (example sentences/error counts/misspelling records and other metadata) → discard, never become definitions */
    }
    if(!en) return;
    const key = en.toLowerCase();
    if(seen.has(key)) return;
    seen.add(key);
    out.push({ en, cn: cnParts.join('；'), pos: posParts.join(';'), ipa });
  });
  return out;
}

/* Merge duplicate words (added after she reported late on 10/20 that "the word bank grows with every import; most of them should have been merged"; changed to **automatic** the same night).
   Where duplicates come from: the import path itself dedupes by "lowercase English" (tested importing the same sheet 3 times, word count unchanged),
   but **cloud sync merges by id** — importing the same word once on each of two devices generates one id per side,
   and both are kept on merge → multiple copies of the same word appear in the bank. This function settles that account.
   Rule: per group keep "the one practiced longest" (higher level → most recent practice → earliest created),
   merge the other entries' subjective annotations (hard/important) and missing fields into it, then delete; answers/progress live on the word itself, no external references.
   ⚠️ **No tombstones written**: tombstones filter by en ('en:'+lowercase); writing a tombstone during merge would wipe out the retained entry too — this is a "merge", not a "delete".
   opts.silent=true → only return the count, no disk write and no re-render (for autoTidyWords to batch a single write). */
function mergeDuplicateWords(opts){
  const ws = DATA.words || [];
  const groups = new Map();
  ws.forEach(w => {
    const k = String(w.en || '').trim().toLowerCase();
    if(!k) return;
    if(!groups.has(k)) groups.set(k, []);
    groups.get(k).push(w);
  });
  let removed = 0;
  groups.forEach(list => {
    if(list.length < 2) return;
    list.sort((a, b) => (Number(b.level) || 0) - (Number(a.level) || 0)
      || (Number(b.lastPracticeAt) || 0) - (Number(a.lastPracticeAt) || 0)
      || (Number(a.ts) || 0) - (Number(b.ts) || 0));
    const keep = list[0];
    list.slice(1).forEach(w => {
      if(w.hardWord) keep.hardWord = true;      // Her subjective annotations must not be lost through merging
      if(w.keyWord) keep.keyWord = true;
      if(w.pos && !keep.pos) keep.pos = w.pos;
      if(w.ipa && !keep.ipa) keep.ipa = w.ipa;
      if(w.cn && !keep.cn) keep.cn = w.cn;
      DATA.words = DATA.words.filter(x => x.id !== w.id);
      removed++;
    });
  });
  if(!(opts && opts.silent)){ hubSave(); renderWords(); }
  return removed;
}

/* 🔴 10/20 late night (she approved): entering the word bank page **automatically tidies silently**, replacing the original "AI fill-in" button
   (the "Merge duplicate words" button I added last batch is also withdrawn — what she wants is "complete on import", not more buttons).
   Three steps in one, writing to disk + re-rendering only when there are actual changes (idempotent; the second visit is guaranteed zero-change):
     ① Merge duplicate words (keep only the longest-practiced entry per lowercase English word; hard/important/missing fields merged into the kept one)
     ② Re-clean all definitions in the bank through salvageWordCn (example sentence fragments / word frequency / inflection notes / unclosed grammar tags and other legacy junk; idempotent)
     ③ Normalize phrase (containing spaces) POS to phrase.
   ⚠️ Only ever writes local localStorage (hubSave) throughout; cloud sync has a 2.5s throttle + adaptive interval, so no extra KV hits from this. */
function autoTidyWords(){
  let dirty = false;
  try{
    const isPhrase = en => /\s/.test(String(en || ''));
    if(mergeDuplicateWords({ silent:true }) > 0) dirty = true;
    (DATA.words || []).forEach(w => {
      if(!w) return;
      if(typeof w.cn === 'string' && w.cn){
        try{
          const r = salvageWordCn(w.cn, w.ipa, isPhrase(w.en));
          if(r.cn !== w.cn){ w.cn = r.cn; dirty = true; }
          if(r.ipa && r.ipa !== String(w.ipa || '').trim()){ w.ipa = r.ipa; dirty = true; }
        }catch(_){}
      }
      if(isPhrase(w.en) && w.pos !== 'phrase.'){ w.pos = 'phrase.'; dirty = true; }
    });
    if(dirty){ hubSave(); renderWords(); }
  }catch(e){ console.warn('[autoTidyWords]', e); }
  return dirty;
}

function deleteWord(id){
  const w = DATA.words.find(x => x.id === id);
  DATA.words = DATA.words.filter(x => x.id !== id);
  // Always go through addWordTombstone: while writing the 'en:'+lowercase tombstone, it also revokes the reverse tombstone,
  // ensuring the "delete → add back → delete again" chain closes (otherwise a word added back once can never be deleted again).
  if(w && w.en && typeof addWordTombstone === 'function') addWordTombstone(w.en);
  hubSave();  renderWords();
}

/* Split pos + cn into "POS+Chinese" definition chunks, multiple POS laid out horizontally.
   e.g. pos="n.;v." cn="algorithm; operate" → n.algorithm / v.operate */
function formatMean(pos, cn){
  const cnStr = String(cn || '').trim();
  if(!cnStr) return '<span class="wl-sense"><span class="wl-sense-cn" style="color:var(--muted-light)">无释义</span></span>';
  const posList = String(pos || '').split(';').map(s => s.trim()).filter(Boolean);
  const cnList = cnStr.split('；').map(s => s.trim()).filter(Boolean);
  if(!posList.length){
    return `<span class="wl-sense"><span class="wl-sense-cn">${escapeHtml(cnStr)}</span></span>`;
  }
  if(cnList.length >= posList.length){
    return posList.map((p, i) => `<span class="wl-sense"><span class="wl-sense-pos">${escapeHtml(p)}</span><span class="wl-sense-cn">${escapeHtml(cnList[i])}</span></span>`).join('');
  }
  return `<span class="wl-sense"><span class="wl-sense-pos">${escapeHtml(posList[0])}</span><span class="wl-sense-cn">${escapeHtml(cnStr)}</span></span>`;
}

// design/59 · Word bank mastery stats bar (pure read-only, no event binding). Rules are fixed:
// Mastered = cleared===true and level≥5 (entered the 30-day bucket); learning = cleared===true and level<5; unmastered = the rest (subtraction fallback; the three sum to the total).
// Whole-bank scope: unaffected by search/filter, always counts all of DATA.words.
function renderBankStats(){
  const box = document.getElementById('bankStats');
  if(!box) return;
  const ws = wbWords() || [];   // design/78: data source goes through wbWords(), so counts change with the word bank
  let mastered = 0, learning = 0;
  ws.forEach(w => { if(!w) return; const lv = Number(w.level) || 0; if(w.cleared === true){ (lv >= 5) ? mastered++ : learning++; } });
  const fresh = ws.length - mastered - learning;
  const pct = n => ws.length ? (n / ws.length * 100) : 0;
  // Today's wrong-words entry (9/21): same rule as the study page empty state; since design/78 routed by word bank (wbTodayWrongEns); N=0 doesn't render the button
  let wrongEns = [];
  try{ wrongEns = wbTodayWrongEns() || []; }catch(e){ wrongEns = []; }
  const pc = n => pct(n).toFixed(1) + '%';
  /* 10/3 A version: progress bar enlarged (from 5px → 11px) + legend with percentages.
     The old line "Mastered 1275 · Learning 273 · Unmastered 236" was 12px small text, invisible at a glance. */
  box.classList.add('amp');
  box.innerHTML = '<span class="wl-stats-bar">' +
      '<i class="wl-stats-seg s-ok" style="width:' + pc(mastered) + '"></i>' +
      '<i class="wl-stats-seg s-mid" style="width:' + pc(learning) + '"></i>' +
      '<i class="wl-stats-seg s-new" style="width:' + pc(fresh) + '"></i>' +
    '</span>' +
    '<span class="wb-mlegend">' +
      '<span class="wb-ml"><i style="background:#1a7f45"></i>已掌握 <b>' + mastered + '</b> <span class="pct">' + pc(mastered) + '</span></span>' +
      '<span class="wb-ml"><i style="background:var(--primary-500)"></i>学习中 <b>' + learning + '</b> <span class="pct">' + pc(learning) + '</span></span>' +
      '<span class="wb-ml"><i style="background:var(--line)"></i>未掌握 <b>' + fresh + '</b> <span class="pct">' + pc(fresh) + '</span></span>' +
      (wrongEns.length ? '<button class="btn btn-sm" id="dailyWrongBankBtn" style="margin-left:auto;flex:none" title="重练今天答错/不认识的词">今日错词（' + wrongEns.length + '）</button>' : '') +
    '</span>';
  // Click looks up the live word object by en (words no longer in the bank are filtered out) and goes through the generic practice-again channel; practicing again doesn't modify/clear dailyWrong.
  // Initiated from the word bank tab: build pq first (questions render in the study view), then switch back to the study tab (pq.queue is non-empty, so switchWordTab won't regenerate questions)
  const dwb = document.getElementById('dailyWrongBankBtn');
  if(dwb && typeof startWrongReview === 'function'){
    dwb.addEventListener('click', () => {
      const words = wrongEns.map(en => (typeof findWordByEn === 'function') ? findWordByEn(en) : null).filter(Boolean);
      if(words){
        startWrongReview(words);
        if(typeof switchWordTab === 'function') switchWordTab('study');
      }
    });
  }
  renderTodayCard();   // 10/3 A version: today's review card (data from the same source as the stats bar)
}

/* ============================================================
   10/3 A version "Today's review card" — borrowing from MoMo's "daily memory curve, red segment = priority review"
   **All data comes from existing fields, zero new storage**:
     overdue/fresh ← wordIntervalDesc(w).next / .overdue (practice.js, globally available on the same page)
     wrong       ← wbTodayWrongEns() (today's wrong words, same rule as renderBankStats)
     learnedToday← w.cleared===true and has a timestamp from today (clearedAt/clearedDate fallback)
   The official word bank (read-only, no personal progress) doesn't render this card.
   ============================================================ */
function renderTodayCard(){
  const card = document.getElementById('wbTodayCard');
  if(!card) return;
  // Official word bank view: renderBankHead reveals bankOfficialBtns → use that to detect it
  const offBtn = document.getElementById('bankOfficialBtns');
  const official = !!(offBtn && !offBtn.hidden);
  const ws = wbWords() || [];
  if(official || !ws.length){ card.hidden = true; return; }

  // Flashcard polish T-08: today-card numbers now read from the unified snapshot instead of a separate calculation on the word bank page.
  if(typeof wbTodaySnapshot === 'function'){
    const snap = wbTodaySnapshot();
    const setSnap = (id, n) => {
      const el = document.getElementById(id);
      if(!el) return;
      el.textContent = String(n || 0);
      el.classList.toggle('is-zero', !(n > 0));
    };
    setSnap('wbNOverdue', snap.overdue);
    setSnap('wbNNew', snap.newCount);
    setSnap('wbNWrong', snap.wrong);
    setSnap('wbNLearned', snap.learnedToday);
    const total = snap.due;
    const title = document.getElementById('wbTodayTitle');
    const sub = document.getElementById('wbTodaySub');
    const go = document.getElementById('wbTodayGo');
    if(!total){
      if(title) title.textContent = snap.wrong ? ('今天没有到期词，有 ' + snap.wrong + ' 个答错待巩固') : '今天没有到期的词';
      if(sub) sub.textContent = snap.wrong ? '点下面按钮重练错词' : '可以学新词，或去口语 / 写作练';
      if(go) go.textContent = snap.wrong ? '重练错词' : '去学新词';
      card.hidden = false;
      return;
    }
    if(title) title.textContent = '今天要复习 ' + total + ' 个词';
    if(sub){
      const bits = [];
      if(snap.overdue) bits.push(snap.overdue + ' 个已过期');
      if(snap.newCount) bits.push(snap.newCount + ' 个新到期');
      if(snap.wrong) bits.push(snap.wrong + ' 个答错待巩固');
      if(snap.weak) bits.push(snap.weak + ' 个弱词待巩固');
      sub.textContent = bits.join(' · ');
    }
    if(go) go.textContent = '开始复习';
    card.hidden = false;
    return;
  }

  let overdue = 0, fresh = 0, maybe = 0, learnedToday = 0;
  const hasInfo = (typeof wordIntervalDesc === 'function');
  ws.forEach(w => {
    if(!w) return;
    if(w.cleared === true){
      const ts = Number(w.clearedAt || w.clearedDate || 0);
      if(ts){
        const d = new Date(ts);
        const t0 = new Date(); t0.setHours(0,0,0,0);
        if(d >= t0) learnedToday++;
      }
    }
    if(!hasInfo) return;
    /* ⚠️ 10-23 fix: this used to count "expired" with wordIntervalDesc().overdue, and treated "has next text" as "new high-frequency";
       neither is "due today" — the latter even counted "in 70 days", making the today card title exceed the book card (19 vs 14).
       Now fully same-source as the book card/capsule/list group: due = wbWordState().due, with overdue counted separately and the rest as newly due. */
    const st = wbWordState(w);
    if(!st.due) return;
    if(st.overdue) overdue++;
    else if((Number(w.level) || 0) < 5) fresh++;
    else maybe++;   // Due but Lv≥5 and not mastered: neither overdue nor "new"; track it separately so it isn't missed from the total
  });
  let wrong = 0;
  try{ wrong = (wbTodayWrongEns() || []).length; }catch(e){ wrong = 0; }

  /* 10-23 T-018: dim the row when the count is 0 (0 = nothing to handle today; dimming conveys that correctly); applies uniformly to all four cells. */
  const set = (id, n) => {
    const el = document.getElementById(id);
    if(!el) return;
    el.textContent = String(n);
    el.classList.toggle('is-zero', !(n > 0));
  };
  set('wbNOverdue', overdue); set('wbNNew', fresh);
  set('wbNWrong', wrong);   set('wbNLearned', learnedToday);

  const total = overdue + fresh + maybe;
  const title = document.getElementById('wbTodayTitle');
  const sub = document.getElementById('wbTodaySub');
  const go = document.getElementById('wbTodayGo');
  if(!total){
    if(title) title.textContent = wrong ? ('今天没有到期词，有 ' + wrong + ' 个答错待巩固') : '今天没有到期的词';
    if(sub) sub.textContent = wrong ? '点下面按钮重练错词' : '可以学新词，或去口语 / 写作练';
    if(go) go.textContent = wrong ? '重练错词' : '去学新词';
    card.hidden = false;
    return;
  }
  if(title) title.textContent = '今天要复习 ' + total + ' 个词';
  if(sub){
    const bits = [];
    if(overdue) bits.push(overdue + ' 个已过期');
    if(fresh)   bits.push(fresh + ' 个新到期');
    if(maybe)   bits.push(maybe + ' 个到期待巩固');
    if(wrong)   bits.push(wrong + ' 个答错待巩固');
    sub.textContent = bits.join(' · ');
  }
  if(go) go.textContent = '开始复习';
  card.hidden = false;
}

/* "Start review": if there are wrong words, practice them again first; otherwise go to the study page (new/due words are scheduled by the study page's existing logic) */
function todayCardGo(){
  let wrongEns = [];
  try{ wrongEns = wbTodayWrongEns() || []; }catch(e){ wrongEns = []; }
  if(wrongEns.length && typeof startWrongReview === 'function'){
    const words = wrongEns.map(en => (typeof findWordByEn === 'function') ? findWordByEn(en) : null).filter(Boolean);
    if(words.length){
      startWrongReview(words);
      if(typeof switchWordTab === 'function') switchWordTab('study');
      return;
    }
  }
  if(typeof switchWordTab === 'function') switchWordTab('study');
}

/* ===== 10-23 4-3 Word book library (version one: word book card grid) =====
   She approved in 10-5x: "I'm thinking we'll add many more word books later, so the current two-tab switcher simply won't work."
   ⇒ The top of the word bank tab is no longer a "choose one of two" switch bar, but a grid of "one card per word book" + "+ Add word book" at the end.
   🔴 Adding a new word book = one more card in the grid; the structure never changes — this is the crux of the design, don't change the layout for any particular book.
   All data comes from existing fields (each book's words / progress / due count were already being computed), zero new storage:
     count   ← words in the book
     due     ← same rule as wbDueCount (en non-empty and no schedule or already due)
     overdue ← same rule as renderTodayCard (wordIntervalDesc's overdue)
     mastered← same rule as wbMasteredCount (cleared===true and level>=5)
     wrong   ← that book's wrong-word count for today (recorded by wbRecordWrong)
   ⚠️ The official word bank (awl) is read-only and doesn't track due dates → its card shows "Learned N%" instead of "Due N", and has no overdue badge. */

// Stats for one book (pure read, no writes)
function wbDeckStats(key){
  const t = todayKey();
  const isCustom = key === 'custom';
  if(isCustom){
    const ws = (typeof DATA !== 'undefined' && Array.isArray(DATA.words)) ? DATA.words : [];
    let due = 0, overdue = 0, mastered = 0;
    const hasInfo = (typeof wordIntervalDesc === 'function');
    ws.forEach(w => {
      if(!w || typeof w.en !== 'string' || w.en.trim() === '') return;
      if(!w.nextReview || w.nextReview <= t) due++;
      if(w.cleared === true && (Number(w.level) || 0) >= 5) mastered++;
      if(hasInfo){ try{ const info = wordIntervalDesc(w); if(info && info.overdue) overdue++; }catch(e){} }
    });
    const n = ws.length;
    return { count: n, total: n, due, overdue, mastered, pct: n ? Math.round(mastered * 100 / n) : 0, loaded: true };
  }
  // Official word bank: **doesn't depend on whether the bank is loaded** — progress lives in localStorage prog (key = lowercase en),
  // derive "learned / due / mastered" from it. When no word has ever been practiced, prog is empty → the whole book counts as due, consistent with the study page.
  /* 11-20 Smart mode: combined stats across all three books; stats go through wordbank.js's wbSmartStats (same source for book cards / book details).
     total = deduplicated merged word count; mastered / learned = combined prog across the three books; due = total - not yet due. */
  if(key === 'smart'){
    var ss = (typeof wbSmartStats === 'function') ? wbSmartStats() : { total: 0, mastered: 0, learning: 0, notDue: 0 };
    return { count: ss.total, total: ss.total, due: Math.max(0, ss.total - ss.notDue), overdue: 0, mastered: ss.mastered, learned: ss.learning, pct: ss.total ? Math.round(ss.learning * 100 / ss.total) : 0, loaded: true };
  }
  const ent = (typeof OB_BANKS !== 'undefined' ? OB_BANKS : []).find(x => x.id === key);
  const total = (ent && ent.total) || 0;
  let prog = {};
  try{ prog = (window.__OB && window.__OB.banks && window.__OB.banks[key] && window.__OB.banks[key].prog) || {}; }catch(e){ prog = {}; }
  let mastered = 0, learned = 0, notDue = 0, overdue = 0;
  Object.keys(prog).forEach(k => {
    const p = prog[k] || {};
    if(p.cleared === true && (Number(p.level) || 0) >= 5) mastered++;
    if((Number(p.level) || 0) > 0 || p.lastReview || p.lastPracticeAt) learned++;
    if(p.nextReview && p.nextReview > t) notDue++;
    if(p.nextReview && p.nextReview < t) overdue++;
  });
  const due = Math.max(0, total - notDue);
  return { count: total, total, due, overdue, mastered, learned, pct: total ? Math.round(learned * 100 / total) : 0, loaded: true };
}


// All word books (custom is always first, then official word banks in registry order — adding a pack later only adds one line to the registry, and a card appears here automatically)
function wbDecks(){
  const out = [];
  const cs = wbDeckStats('custom');
  out.push({
    key: 'custom', title: '我的词库', official: false,
    meta: cs.count ? ('我导入的词 · ' + cs.count + ' 词') : '还没有单词',
    count: cs.count, due: cs.due, overdue: cs.overdue, mastered: cs.mastered, pct: cs.pct
  });
  const banks = (typeof OB_BANKS !== 'undefined' && Array.isArray(OB_BANKS)) ? OB_BANKS : [];
  banks.forEach(ent => {
    // 11-20 Smart mode: inserted after lstans and before phr (user habit: smart mode sits right next to answer words)
    if(ent.id === 'phr'){
      const st = wbDeckStats('smart');
      out.push({
        key: 'smart', title: '智能模式', official: true,
        meta: '按词的最高身份自动调配练法',
        count: st.count, due: st.due, overdue: 0, mastered: st.mastered, pct: st.pct
      });
    }
    // 11-20: smart is a virtual bank; a card was already inserted before phr above; skip this entry in OB_BANKS to avoid a duplicate card
    if(ent.id === 'smart') return;
    let meta = null;
    try{ meta = (typeof wbBankMeta === 'function') ? wbBankMeta(ent.id) : null; }catch(e){ meta = null; }
    const st = wbDeckStats(ent.id);
    out.push({
      key: ent.id, title: (meta && meta.name) ? meta.name : (ent.tag || ent.id),
      official: true, meta: (meta && meta.desc) ? meta.desc : ('官方词包 · ' + (st.total || ent.total || 0) + ' 词'),
      count: st.count, due: st.due, overdue: st.overdue, mastered: st.mastered, pct: st.pct    });
  });
  return out;
}

/* Icons use functions instead of const: if these two variables were const, page initialization (renderWords runs before this section)
   would hit a TDZ error "Cannot access before initialization". Function declarations are hoisted, so they're safe. */
function wbDeckIcon(kind){
  return kind === 'official'
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 10L12 5 2 10l10 5 10-5z"/><path d="M6 12v5c0 1.5 3 3 6 3s6-1.5 6-3v-5"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>';
}

function wbDeckCardHtml(d){
  const cur = (typeof wbActive === 'function' && wbActive() === d.key);
  const pctW = Math.max(0, Math.min(100, d.pct || 0));
  const numBlock = d.official
    ? '<div class="wb-deck-num"><b>' + pctW + '</b><span>% 已学</span></div>'
    : '<div class="wb-deck-num"><b>' + (d.due || 0) + '</b><span>待复习</span>' +
      (d.overdue ? '<span class="wb-deck-od">' + d.overdue + ' 已过期</span>' : '') + '</div>';
  const foot = d.official
    ? '<div class="wb-deck-foot">共 ' + (d.count || 0) + ' 词 · 已学 ' + pctW + '%<span class="wb-deck-go">背这本 →</span></div>'
    : '<div class="wb-deck-foot">共 ' + (d.count || 0) + ' 词 · 已掌握 ' + pctW + '%<span class="wb-deck-go">进这本 →</span></div>';
  return '<button type="button" class="wb-deck' + (d.official ? ' off' : '') + (cur ? ' cur' : '') + '" data-deck="' + d.key + '"' +
    ' aria-label="' + (d.title || '').replace(/"/g, '') + '">' +
    '<div class="wb-deck-top">' +
      '<span class="wb-deck-ic">' + (wbDeckIcon(d.official ? "official" : "custom")) + '</span>' +
      '<span class="wb-deck-tx"><span class="wb-deck-name">' + escapeHtml(d.title || '') + '</span>' +
      '<span class="wb-deck-meta">' + escapeHtml(d.meta || '') + '</span></span>' +
    '</div>' + numBlock +
    '<div class="wb-deck-bar"><i' + (d.official ? ' class="off"' : '') + ' style="width:' + pctW + '%"></i></div>' +
    foot + '</button>';
}

function wbRenderDeckGrid(){
  const box = document.getElementById('wbDecks');
  const head = document.getElementById('wbLibSub');
  const titleEl = document.getElementById('wbLibTitle');
  if(!box) return;
  const decks = wbDecks();
  const books = decks.length;
  const words = decks.reduce((n, d) => n + (d.count || 0), 0);
  if(head) head.textContent = '共 ' + books + ' 本 · 合计 ' + words + ' 词';
  if(titleEl) titleEl.textContent = '我的词书';
  box.innerHTML = decks.map(wbDeckCardHtml).join('') +
    '<button type="button" class="wb-deck--add" id="wbDeckAdd" aria-label="添加词书">' +
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>添加词书</button>';
  /* 11-20 Smart mode: the virtual bank's word count isn't accurate until all three books are loaded. If any of the three was already loaded, re-render the grid once
     after loading completes, so the smart mode card's count refreshes from the placeholder total to the real deduplicated count. Only once, no repeated triggering. */
  if(typeof obBankReady === 'function' && !window.__wbSmartDeckLoaded){
    var _smartHas = ['rdtext','lstext','lstans'].some(function(h){ return typeof wbLoaded === 'function' && wbLoaded(h); });
    if(_smartHas){
      Promise.resolve(obBankReady('smart')).then(function(){
        window.__wbSmartDeckLoaded = true;
        try{ wbRenderDeckGrid(); }catch(e){}
      }).catch(function(){});
    }
  }
}

/* Click a book card: switch to that book → expand its word list (soft switch, no page change).
   Click "+ Add word book": expand the import collapsible bar above and focus the input (same path as the button in the empty state). */
if(!window.__wbDeckBound){
  window.__wbDeckBound = true;
  document.addEventListener('click', function(e){
    const add = e.target.closest ? e.target.closest('#wbDeckAdd') : null;
    if(add){
      const impBody = document.getElementById('wlImpBody'), impBar = document.getElementById('wlImpBar'), impCard = document.getElementById('bankImportCard');
      if(impBody && impBar && impCard){
        impBody.hidden = false;
        impCard.classList.add('open');
        impBar.setAttribute('aria-expanded', 'true');
        impCard.scrollIntoView({ block: 'center', behavior: 'smooth' });
        const ta = document.getElementById('smartInput');
        if(ta) setTimeout(() => ta.focus({ preventScroll: true }), 260);
      }
      return;
    }
    const card = e.target.closest ? e.target.closest('.wb-deck') : null;
    if(!card || !card.dataset.deck) return;
    const id = card.dataset.deck;
    const cur = (typeof wbActive === 'function') ? wbActive() : 'custom';
    if(id !== cur){
      let name = '我的词库';
      try{ const m = wbBankMeta(id); name = (id === 'custom') ? '我的词库' : ((m && m.name) ? m.name : id); }catch(e2){}
      try{ wbSetActive(id); }catch(err){}
      wbSetStatusMode('all');   // 10-23 4-4: reset the filter to "All" when switching books — otherwise carrying "expired" from the previous book into the new one may show a blank list
      // Official word banks are fetched asynchronously: when switching over, the words haven't arrived yet; re-rendering directly would produce an empty list.
      // Wait for the word bank to be ready before rendering (during loading the list shows a one-line Chinese placeholder, not blank).
      const needFetch = (id !== 'custom') && !(typeof wbLoaded === 'function' && wbLoaded(id));
      if(needFetch){
        const box = document.getElementById('wordList');
        if(box && typeof renderEmpty === 'function') box.innerHTML = renderEmpty('词包加载中…');
        renderWords();
        Promise.resolve((typeof obBankReady === 'function') ? obBankReady(id) : null)
          .then(() => { renderWords(); })
          .catch(() => { if(box && typeof renderEmpty === 'function') box.innerHTML = renderEmpty('词包没加载出来，切回「我的词库」再试一次。'); });
      } else {
        renderWords();
      }
      try{ toast('已切换到「' + name + '」'); }catch(e3){}
    }
    // Bring the view to this book's word list
    const listSec = document.getElementById('wordList');
    if(listSec && listSec.scrollIntoView) listSec.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
}

if(document.readyState === 'loading'){
  document.addEventListener('DOMContentLoaded', wbBindCrumbBack);
} else {
  wbBindCrumbBack();
}

function renderWords(){
  wbRenderDeckGrid();   // 10-23 4-3: the word book grid refreshes on every re-render (numbers must keep up after switching banks/importing/deleting words)
  wbRenderCrumb();      // 10-23 4-4: breadcrumb (hidden for an empty bank; shows the book name after entering a book)
  const official = wbActive() !== 'custom';   // design/78: word bank tab dual view
  _bankReadonly = official;
  initErrFilter();   // Error bucket chips rebuilt when the word bank changes (with per-bucket word counts)
  renderBankHead(official);   // design/78: word bank card title/button group/import area switch with the word bank
  const kw = ($('#searchWord').value || '').toLowerCase();
  const src = wbWords() || [];
  let list = src.slice();
  if(official){
    // Official word bank keeps json order (sl 1→10 is already file order); only stable-sort by level (stable sort doesn't break the in-group sl order)
    list.sort((a,b) => (a.level || 0) - (b.level || 0));
  } else {
    list.reverse();
    list.sort((a,b) => (a.level || 0) - (b.level || 0)); // Lower levels come first
  }
  const type = WORD_FILTERS.type;
  if(!official && type !== 'all'){
    list = list.filter(w => {
      const isPhrase = /\s/.test(String(w.en || ''));
      return type === 'phrase' ? isPhrase : !isPhrase;
    });
  }
  const err = WORD_FILTERS.err;
  if(err !== 'all'){
    list = list.filter(w => bankErrTier(w) === err);
  }
  if(kw) list = list.filter(w => (w.en+' '+w.cn).toLowerCase().includes(kw));
  // 10-23 4-4: status capsule filters (All / Due / Overdue / Wrong / Mastered).
  // Placed last, and **count capsules using src before filtering** — otherwise after clicking "Overdue" the "All" number drops and it looks like words disappeared.
  wbRenderStatusChips(wbStatusCounts(src));
  list = wbApplyStatusFilter(list);
  // Old mc* → v1.2 migration (idempotent), write to disk after migration — official word banks are read-only at runtime, migration only for custom
  if(!official){
    let migrated = false;
    list.forEach(w => { const b = JSON.stringify(w); ensureWordV12(w); if(JSON.stringify(w) !== b) migrated = true; });
    if(migrated) hubSave();
  }
  $('#wordCount').textContent = src.length;
  renderBankStats();   // design/59: stats bar renders before the early return, so an empty list still shows 0/0/0

  const box = $('#wordList');
  _bankShown = {};   // Reset per-group paging counts; keep collapse state _bankExpanded
  if(list.length === 0){
    _bankGroups = {};
    /* 10/10 batch ④ empty-state fix: it used to always show "No matching words." — that's the **search-no-results** copy,
       shown when "the whole word bank is empty" (the user didn't search at all), making people think they searched wrong and couldn't find the entry.
       Now three cases: official word bank not loaded / word bank empty (point to import) / words exist but filter has no results. */
    const _hasFilter = !!kw || WORD_FILTERS.err !== 'all' || WORD_FILTERS.type !== 'all' || wbStatusMode() !== 'all';
    if(official && src.length === 0){
      // Official word bank is fixed at 570 words and shouldn't be empty; src empty = bank hasn't loaded successfully yet (in the load-failure retry flow)
      box.innerHTML = renderEmpty('词包加载中…');
    } else if(src.length === 0){
      // 10-23 4-2: give the empty bank an actionable exit (previously just a line of guidance; new users still had to find the button themselves).
      // Structure = site-wide .empty + one main line + one "Go to import" button (clicking it expands the import bar above in place, no page change).
      box.innerHTML = renderEmpty(
        '<div class="empty-t">还没有单词</div>' +
        '<div class="empty-s">把词粘进来（一行一个，中文意思跟在后面）就能开始背，也可以先背官方 570 个学术高频词。</div>' +
        '<div class="empty-acts">' +
          '<button class="btn btn-primary btn-sm" type="button" id="emptyOpenImport">去导入单词</button>' +
        '</div>'
      ) + '';
      const _eoi = document.getElementById('emptyOpenImport');
      if(_eoi) _eoi.addEventListener('click', () => {
        const impBody = document.getElementById('wlImpBody'), impBar = document.getElementById('wlImpBar'), impCard = document.getElementById('bankImportCard');
        if(impBody && impBar && impCard){
          impBody.hidden = false;
          impCard.classList.add('open');
          impBar.setAttribute('aria-expanded', 'true');
          impCard.scrollIntoView({ block: 'center', behavior: 'smooth' });
          const ta = document.getElementById('smartInput');
          if(ta) setTimeout(() => ta.focus({ preventScroll: true }), 260);
        }
      });
    } else if(_hasFilter){
      box.innerHTML = renderEmpty('没有匹配的单词。换个关键词，或把下面的筛选调回「全部」。');
    } else {
      box.innerHTML = renderEmpty('还没有单词。点上面的「+ 批量导入单词」把词粘进来（一行一个）。');
    }
    bankUpdateActionBar();
    return;
  }

  if(kw || wbStatusMode() !== 'all'){
    // Search / status capsule filter: flat single page (no more group headers, otherwise "Overdue only" would still have an "Overdue" group header — pure nonsense)
    _bankGroups = { flat: list };
    box.innerHTML = '<div class="wl-group open" data-group="flat"><div class="wl-group-body" data-body="flat"><ul class="wl-group-list"></ul></div></div>';
    renderGroupSlice('flat', list, box.querySelector('.wl-group-body'));
  } else {
    /* 10/3 A version: in custom view with all three filters on "All", group into five groups by **learning status**
       (Due today / Previously wrong / Learning / Mastered / Phrases); the first two groups expand by default.
       ⚠️ Any filter or search active always uses the original grouping (type/error/sl) — don't change existing filter behavior. */
    const useStatus = !official && err === 'all' && wbStatusMode() === 'all' && (!WORD_FILTERS || WORD_FILTERS.type === 'all');
    if(useStatus){
      const groups = groupByStatus(list);
      _bankGroups = {};
      groups.forEach(g => { _bankGroups[g.key] = g.items; });
      /* Expand "Due today" and "Previously wrong" by default; other groups stay collapsed if the user explicitly collapsed them (===false),
         otherwise (undefined, never clicked) default to collapsed — all five groups expanded is 1784 entries, too long; by default show only the two key groups.
         ⚠️ Test with ===false rather than !xxx, so "never clicked" and "manually collapsed" remain distinguishable. */
      if(groups[0] && groups[0].key === 's-due' && _bankExpanded['s-due'] !== false) _bankExpanded['s-due'] = true;
      if(groups[1] && groups[1].key === 's-wrong' && _bankExpanded['s-wrong'] !== false) _bankExpanded['s-wrong'] = true;
      box.innerHTML = '<div class="wb-groups">' + groups.map(g => statusGroupHeadHtml(g)).join('') + '</div>';
      groups.forEach(g => {
        if(_bankExpanded[g.key]){
          const body = box.querySelector(`[data-body="${g.key}"]`);
          if(body){ body.dataset.init = '1'; renderGroupSlice(g.key, g.items, body); }
        }
      });
    } else {
      // Error filter active → group by error count (most errors first); official → group by sl sub-list; custom → word/phrase groups, all collapsed by default
      const groups = (err !== 'all') ? groupByErr(list) : (official ? groupBySl(list) : groupByType(list));
      _bankGroups = {};
      groups.forEach(g => { _bankGroups[g.key] = g.items; });
      /* Pitfall fixed after the 10/3 A version landed: when a filter is active and a group has never been expanded (_bankExpanded empty),
         the group shell renders but the group body is empty → "filtered but can't see any words".
         Fix: groups never manually collapsed (undefined) expand by default; only explicit false (user clicked collapse) stays collapsed.

         ═══ 11-02 WD-OPEN-LAG-1 (she: "Opening the word bank just needs to render a few word-bank blocks, it's not like you have to render everything") ═══
         The official word bank branch used to set **all groups** expanded by default: question-stem high-frequency words 50 chapters × 30 entries first screen each
         = 1500 rows and 13176 DOM nodes (measured on the 390 build) in one visit to the word bank page; on her phone that was the 705ms long task.
         Changed to: only **the first group** expands by default, the rest stay collapsed; click a chapter to expand that chapter.
         Groups the user manually expanded are still respected (=== true stays expanded, === false stays collapsed); only "never clicked"
         changes from "default expanded" to "default collapsed".
         The custom view section (previous branch) is untouched and still expands the first two groups by default. */
      groups.forEach((g, gi) => {
        if(!official){                      // custom / filter view: keep the original rule
          if(_bankExpanded[g.key] === false){ /* User explicitly collapsed → respect it */ }
          else _bankExpanded[g.key] = true;
          return;
        }
        // Official word bank: never-clicked (undefined) groups only let the first group expand by default, rest collapsed
        if(_bankExpanded[g.key] === undefined) _bankExpanded[g.key] = (gi === 0);
      });
      box.innerHTML = groups.map(g => groupHeadHtml(g)).join('');
      groups.forEach(g => {   // Restore previously expanded groups (only render the first screen)
        if(_bankExpanded[g.key]){
          const body = box.querySelector(`[data-body="${g.key}"]`);
          if(body){ body.dataset.init = '1'; renderGroupSlice(g.key, g.items, body); }
        }
      });
    }
  }
  bankUpdateActionBar();
  syncCatBtns();   // Sync the major category button highlight/current value (initErrFilter may fall back to err=all)
}

/* design/78: the word deck card header switches with the deck. The custom view DOM is byte-for-byte equivalent to the pre-refactor version (title/button group restored);
   official: title=meta.name, subtitle=meta.desc (title carries meta.source), "Start learning/Reset progress" on the right,
   import area/type filter/bulk bar/review plan hidden. (The "AI complete" button was removed late on 10/20 at her request, so it is no longer listed here) */
function renderBankHead(official){
  const title = document.getElementById('bankTitle');
  const sub = document.getElementById('bankSub');
  const customBtns = document.getElementById('bankCustomBtns');
  const officialBtns = document.getElementById('bankOfficialBtns');
  const importCard = document.getElementById('bankImportCard');
  const planPanel = document.getElementById('planPanel');
  const typeCatBtn = document.querySelector('.wl-cat-btn[data-cat="type"]');
  const actionBar = document.getElementById('bankActionBar');
  if(!title || !customBtns || !officialBtns) return;   // Elements not ready (theoretically impossible)
  const isOff = !!official;
  if(isOff){
    const meta = (wbBankMeta(wbActive()) || {});
    title.textContent = meta.name || '学术阅读 AWL';
    sub.textContent = meta.desc || '';
    sub.title = meta.source || '';
    sub.hidden = !sub.textContent;
  } else {
    title.textContent = '我的词库';
    sub.textContent = ''; sub.title = ''; sub.hidden = true;
  }
  customBtns.hidden = isOff;
  officialBtns.hidden = !isOff;
  if(importCard) importCard.hidden = isOff;
  if(typeCatBtn) typeCatBtn.hidden = isOff;   // Official decks are all words: type filter is meaningless
  if(planPanel && isOff) planPanel.hidden = true;   // Review plan panel does not appear in the official view
  if(actionBar && isOff) actionBar.hidden = true;   // Official decks are read-only: bulk bar does not appear
}

/* ===== 10-23 4-4 deck view: breadcrumb + status pills + filter by status =====
   Collapse the old two-level "type / error" expansion (click a major category → expand minor categories → filter again) into one row of pills:
   All / Due for review / Overdue / Wrong answers / Mastered; click one to filter that batch.
   The numbers on the pills come from the same source and use the same criteria as the numbers on deck cards (both go through the wbDeckStats logic), so they cannot disagree. */
/* ⚠️ The "current filter" and "list" here must be functions/attached to window, not const —
   this block sits at the end of the file, while renderWords() runs during page initialization, at which point const would still be in the TDZ and throw directly
   (the WB_DECK_ICON_* code at 4-3 already hit this same trap). Function declarations are hoisted, so they are safe. */
function wbStatusMode(){ return window.__wbStatusMode || 'all'; }
function wbSetStatusMode(m){ window.__wbStatusMode = m || 'all'; }
function wbStatusDefs(){
  return [
    { mode: 'all',      label: '全部' },
    { mode: 'due',      label: '待复习' },
    { mode: 'overdue',  label: '已过期' },
    { mode: 'err',      label: '答错' },
    { mode: 'mastered', label: '已掌握' }
  ];
}

/* Four status checks for a word. Words in custom decks carry full scheduling fields (nextReview/level/cleared/errTotal),
   official word packs are read-only, and scheduling state lives in prog (keyed by lowercase en); read each side separately, do not mix them.
   ⚠️ 11-26 two fixes:
     ① Smart mode: the virtual deck's own prog is always empty (progress is stored per word in _smartHome in each home deck), while the word object itself is
        a reference to a word object in a home deck and already carries complete progress fields → read the word object directly (same criteria as custom).
        Reading banks['smart'].prog (always empty) previously marked every word as "due", with mastered/wrong/overdue always 0.
     ② Official branch "wrong answers" criteria: prog stores errTotal (PROG_FIELDS), but previously only p.mcLapses was read
        → "wrong answers" was always 0 for official decks. Changed to match bankErrTier and other places: errTotal first, mcLapses as fallback. */
function wbWordState(w){
  const t = todayKey();
  const bankId = (typeof wbActive === 'function') ? wbActive() : 'custom';
  const official = bankId !== 'custom';
  /* Smart mode: word objects carry progress fields, go through the word-object branch */
  if(!official || bankId === 'smart'){
    const nr = w && w.nextReview;
    const lv = Number(w && w.level) || 0;
    const errN = Number((w && w.errTotal != null) ? w.errTotal : (w && w.mcLapses || 0)) || 0;
    return {
      due: !nr || nr <= t,
      overdue: !!(nr && nr < t),
      err: errN > 0,
      mastered: (w && w.cleared === true) && lv >= 5
    };
  }
  let p = null;
  try{
    const prog = (window.__OB && window.__OB.banks && window.__OB.banks[bankId] && window.__OB.banks[bankId].prog) || {};
    p = prog[String((w && w.en) || '').toLowerCase()] || null;
  }catch(e){ p = null; }
  const lv = Number(p && p.level) || 0;
  const nr = p && p.nextReview;
  const errN = Number((p && p.errTotal != null) ? p.errTotal : (p && p.mcLapses || 0)) || 0;
  return {
    due: !nr || nr <= t,
    overdue: !!(nr && nr < t),
    err: errN > 0,
    mastered: (p && p.cleared === true) && lv >= 5
  };
}

/* How many words in the current deck (current word deck) are in each status — the number after the pill. */
function wbStatusCounts(list){
  const c = { all: 0, due: 0, overdue: 0, err: 0, mastered: 0 };
  (list || []).forEach(w => {
    const s = wbWordState(w);
    c.all++;
    if(s.due) c.due++;
    if(s.overdue) c.overdue++;
    if(s.err) c.err++;
    if(s.mastered) c.mastered++;
  });
  return c;
}

function wbApplyStatusFilter(list){
  const mode = wbStatusMode();
  if(mode === 'all' || !mode) return list;
  return (list || []).filter(w => wbWordState(w)[mode] === true);
}

/* Breadcrumb: shows "My word decks" in the deck library view, and "Word decks › Deck name" after entering a deck.
   When the library is empty the entire breadcrumb is hidden (the grid is at the top; no need to tell people which level they are on). */
function wbRenderCrumb(){
  const nav = document.getElementById('wbCrumb');
  const cur = document.getElementById('wbCrumbCur');
  if(!nav) return;
  const hasWords = (typeof wbWords === 'function' && (wbWords() || []).length > 0)
                || (typeof DATA !== 'undefined' && Array.isArray(DATA.words) && DATA.words.length > 0);
  nav.hidden = !hasWords;
  if(!hasWords) return;
  const bankId = (typeof wbActive === 'function') ? wbActive() : 'custom';
  let name = '我的词库';
  try{
    if(bankId !== 'custom'){ const m = wbBankMeta(bankId); name = (m && m.name) || bankId; }
  }catch(e){}
  if(cur) cur.textContent = name;
}

/* Status pills. Click one to change the filter in place and re-render the list, without a full page navigation. */
function wbRenderStatusChips(counts){
  const box = document.getElementById('wbStatusChips');
  if(!box) return;
  const c = counts || { all: 0, due: 0, overdue: 0, err: 0, mastered: 0 };
  box.innerHTML = wbStatusDefs().map(d => {
    const on = (wbStatusMode() === d.mode) ? ' active' : '';
    return '<button type="button" class="wb-chip' + on + '" data-st="' + d.mode + '">' +
             d.label + '<span class="wb-chip-n">' + (c[d.mode] || 0) + '</span>' +
           '</button>';
  }).join('');
  box.querySelectorAll('.wb-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      if(wbStatusMode() === btn.dataset.st) return;
      wbSetStatusMode(btn.dataset.st);
      renderWords();
    });
  });
}

/* Page initialization: clicking breadcrumb "Word decks" = return to the card grid (clear filters, bring the view back to the top grid) */
function wbBindCrumbBack(){
  const back = document.getElementById('wbCrumbBack');
  if(!back) return;
  back.addEventListener('click', () => {
    wbSetStatusMode('all');
    renderWords();
    const grid = document.getElementById('wbDeckGrid');
    if(grid && grid.scrollIntoView) grid.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
}
