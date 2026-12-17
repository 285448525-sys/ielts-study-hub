/* 10-23 W-1: curCat = null means "no category restriction" (the filter strip now defaults to All).
   The old logic of "falling back to the first category if nothing is selected" has been removed — the first screen must show 8+ of the 42 sets at once. */
var curCat = null;
var curId = null;
var curTab = 'tpl';
var tplSearch = '';
/* ===== 10-23 W-3: filter memory (plan §4.2) =====
   Only store UI preferences (band / category / view / keyword) → localStorage; do not put them in DATA.settings or include them in cloud sync.
   Same reasoning as TPL_GUIDE_KEY: these are lightweight UI preferences; do not touch the cross-client contract in SYNC_SETTINGS_FIELDS.
   Stored values are restored on page entry; illegal values (e.g. a historical category that was deleted) always fall back to defaults so the page never gets stuck with an empty list. */
const WRT_FILTER_KEY = 'w_filter';
function readFilter(){
  try{
    const j = JSON.parse(localStorage.getItem(WRT_FILTER_KEY) || '{}') || {};
    return {
      lv: typeof j.lv === 'string' ? j.lv : 'all',
      cat: typeof j.cat === 'string' ? j.cat : null,
      view: (j.view === 'list' || j.view === 'grid') ? j.view : null,
      q: typeof j.q === 'string' ? j.q : ''
    };
  }catch(e){ return { lv:'all', cat:null, view:null, q:'' }; }
}
function writeFilter(){
  try{
    localStorage.setItem(WRT_FILTER_KEY, JSON.stringify({ lv: curLevel, cat: curCat, view: tplView, q: tplSearch }));
  }catch(e){}
}
var bankSearch = '';
/* 10/10: template band filter ('all' or '5.5' / '6.0' / '6.5' / '7.0').
   One band = 0.5 points; render the button only for bands that actually have templates (do not show 0 for empty bands, which would make the site look empty). */
var curLevel = 'all';
/* 10/21 (she decided design/112): two template list views — 'grid' cards (default) / 'list' list; whichever she picks is stored in localStorage. */
var tplView = 'grid';
try{ if(localStorage.getItem('wrtTplView') === 'list') tplView = 'list'; }catch(e){}

/* 9/16 fix: unify the word-count criteria across the whole site into this one function. Before the fix, four places each counted differently and the numbers did not line up:
   - the live word count on the AI scoring tab used /\S+/g
   - the live word count on the past-exam tab used /\b[\w'-]+\b/g (two numbers for the same sentence/bootstrap; with pure Chinese the former counted 1 and the latter 0)
   - the thresholds in scoreEssay / examStopAndScore used essay.length (that is a **character count**; 30 words ≈ 390 characters, so it passed straight through)
   IELTS officially counts words by "non-whitespace character runs", so here /\S+/g is used to align with the existing criteria of the AI scoring tab on this site. */
function wtCountWords(text){ return (String(text || '').trim().match(/\S+/g) || []).length; }
/* ===== WRT-PENDANT-1 (10-27 she said: "ideally there'd be an AI-is-grading animation after you click submit") =====
   The three submit points (template scoring / whole essay on the scoring tab / exam submission) previously had only a line of static gray text,
   and the wording was inconsistent (two Chinese, one English), so for ten-plus seconds after submission the page looked frozen.
   Here it is made into one shared placeholder: a line of "Grading in progress" plus three bouncing dots, with a single exit path.
   ⚠️ Wording must stick to the facts: say only "Grading in progress", with no promised number of seconds (10-27 rule: no unfulfilled promises).
   ⚠️ Three entry points in, three entry points out: normal score output, AI error, and user abort must all clear it,
       otherwise the previous "Grading in progress" would still be hanging the next time. Cleanup before/after paint is in each entry point's finally. */
function wtScoringHtml(label){
  return '<div class="wt-scoring" role="status" aria-live="polite">'
    + '<span class="wt-scoring-dots" aria-hidden="true"><i></i><i></i><i></i></span>'
    + '<span class="wt-scoring-t">' + escapeHtml(label || 'AI 正在批改中') + '</span>'
    + '</div>';
}
/* 9/17 decided by Zhizhi: scoring thresholds differ by task type per official requirements — Task 1 ≥150 words, Task 2 ≥250 words.
   The instructions printed for candidates on the past-exam page have always said "Write at least 250/150 words"; the threshold must match that. */
function wtMinWords(type){ return type === '大作文' ? 250 : 150; }
/* Dynamic profile of the writing target score (monetization): the target-score wording in prompts is generated here */
function wtTargetText(){
  const T = (DATA.settings && DATA.settings.targets) || {};
  const w = parseFloat(T.writing), o = parseFloat(T.overall);
  /* 10/2 fix: the stored value for an empty target score is the number 0 (data.js default / settings save criteria),
     checking only isNaN is not enough — 0 would pass through as "writing target 0 (overall 0)". 0 is always treated as unset (site-wide same criteria). */
  if(w > 0) return '考生目标写作 ' + w + ' 分' + (o > 0 ? '（总分 ' + o + '）' : '');
  if(o > 0) return '考生目标总分 ' + o + ' 分（写作单项目标未单独填写，按与总分匹配的水平给分）';
  return '考生未填写目标分，按雅思官方评分标准正常给分，不预设水平';
}


function switchWriteTab(tab){
  curTab = tab;
  /* 10/11 item 7: the mock exam page (bank.html) has no #writeTabs / #examPanel — return directly,
     otherwise the null access here would throw. The past-exam flow itself does not call this function (exitExam goes through the #examHome branch). */
  const _tabs = $('#writeTabs'); if(!_tabs) return;
  const btn = _tabs.querySelector('[data-tab="' + tab + '"]');
  _tabs.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('active', x === btn));
  $('#tplPanel').hidden = tab !== 'tpl';
  $('#bankPanel').hidden = tab !== 'bank';
  $('#scorePanel').hidden = tab !== 'score';
  const _ep = $('#examPanel'); if(_ep) _ep.hidden = tab !== 'exam';   // 10/11: past-exam tab retired, default fallback
  $('#dictationPanel').hidden = tab !== 'dictation';
  if(tab === 'bank') renderBank();
  if(tab === 'score') renderScoreHist();
  if(tab === 'exam') renderExamList();
}

/* 10/2 template membership gate state: must be declared before the ready( call — the ready callback in common.js executes synchronously (in the defer case),
   declaring it later causes a TDZ "Cannot access before initialization" (an old trap, see the HANDOFF iron rules) */
/* ===== P0 substance: verbatim anchors of examiner scoring criteria (official band descriptor phrases, quoted without changing a single word) =====
   🔴 moved here late on 10/8 (originally at line 511, after the ready call) — the real root cause of "practice start / all past exams unclickable" on her side:
   the ready callback executes synchronously (common.js's ready runs immediately in defer/soft-navigation scenarios), and she had saved a template scoring result →
   startup rendering essayScoreHtml→anchorHtml→anchorMatch read ANCHOR_PHRASES → the const was still in TDZ →
   ReferenceError broke the whole ready chain → all later button bindings (#scoreTopicSave / bindExam) never executed.
   Iron rule (established 10/3): **all module-level constants read by the ready synchronous call chain must be declared before ready.** */
const ANCHOR_TABLE_EN = [
'TR·B7: presents a clear position throughout the response',
'TR·B7: presents, extends and supports main ideas',
'TR·B6: presents a relevant position although the conclusions may become unclear or repetitive',
'TR·B6: presents relevant main ideas but some may be inadequately developed or unclear',
'TR·B5: expresses a position but the development is not always clear throughout',
'TR·B5: presents some main ideas but these are limitedly developed and repetitive',
'TR·B4: presents a position but this is unclear',
'CC·B7: logically organises information and ideas; there is clear progression throughout',
'CC·B6: arranges information and ideas coherently and there is a clear overall progression',
'CC·B6: uses cohesive devices effectively, but cohesion may be faulty or mechanical at times',
'CC·B5: makes inadequate, inaccurate or over-use of cohesive devices',
'CC·B4: presents information and ideas but these are not arranged coherently',
'LR·B7: uses a sufficient range of vocabulary to allow some flexibility and precision',
'LR·B6: uses an adequate range of vocabulary for the task',
'LR·B6: attempts less common vocabulary but with some inaccuracy',
'LR·B5: uses a limited range of vocabulary, but this is minimally adequate for simple tasks',
'LR·B5: makes noticeable errors in spelling or word formation',
'LR·B4: uses only basic vocabulary which may be used repetitively or with some inaccuracy',
'GRA·B7: uses a variety of complex structures',
'GRA·B7: produces frequent error-free sentences',
'GRA·B6: uses a mix of simple and complex sentence forms',
'GRA·B6: makes some errors in grammar and punctuation but they rarely reduce communication',
'GRA·B5: uses only a limited range of structures',
'GRA·B5: attempts complex sentences but these tend to be less accurate than simple sentences',
'GRA·B4: uses only a very limited range of structures'
].join('\n');

const ANCHOR_PHRASES = ANCHOR_TABLE_EN.split('\n').map(l => {
  const m = l.match(/^(TR|CC|LR|GRA|TA)·B(\d):\s*(.+)$/);
  return m ? { dim: m[1], band: +m[2], ph: m[3] } : null;
}).filter(Boolean);

/* 🔴 Moved up for the same reason late on 10/8: examTimer was originally at line 1558 (after var hoisting its value is still undefined) → any code in the ready chain
   that reached exam* got undefined (reproduced on her side: "Cannot set properties of undefined (setting 'cur')").
   Clear the old heartbeat handle before re-running on soft navigation (original logic retained). */
if(window.examTimer && window.examTimer.tick){ clearInterval(window.examTimer.tick); }
var examTimer = { start: 0, elapsed: 0, running: false, tick: null, cur: null,
                  mode:'up', limitMs:0, locked:false };

/* 10/8 evening: cache a copy of the scoring history list (after reverse), so clicking a row can fetch the original record in the full-screen record view.
   ⚠️ Must be declared before ready: renderScoreHist is called earlier both in the ready chain and in switchShareTab. */
let _histList = [];

let tplVip = null;   // null=unknown/querying (details temporarily locked, rechecked by scheduleVipRecheck); true/false = confirmed

ready(() => {
  /* 🔴 10/11 item 7: past writing exams have been moved into the "Mock exams" main tab (bank.html).
     writing.js is now shared by two pages: writing.html (templates/phrases/scoring, has #writeTabs) and
     bank.html (only runs the past-exam part of the "Writing" pane, no #writeTabs).
     Test = whether #writeTabs exists: if absent = mock exam page → initialize only the past-exam list;
     all other writing-page DOM binding is skipped entirely (those elements do not exist on the bank page; not skipping would null-error and break the whole ready chain). */
  if(!$('#writeTabs')){
    if($('#examList')){ bindExam(); renderExamList(); renderWritingFullEntry(); }   /* Added 10/14: full essay mock exam entry card */
    return;
  }
  // Migration: clean parenthesized suffixes from writing template category names/titles (e.g. "Opinion type (first priority)" → "Opinion type"), rewrite in place and save
  migrateWritingCategoryNames();

  // Tab switching
  $('#writeTabs').querySelectorAll('[data-tab]').forEach(b => {
    b.addEventListener('click', () => switchWriteTab(b.dataset.tab));
  });
  /* 🔴 10-23 T-001: top-bar secondary menu "Writing" lands on tabbed layout (?sub=tpl|bank|score).
     🔺 Must be written here, not at the end of ready — renderList/renderScoreHist below will redraw the list,
     switching too late looks like "flash the default tab first, then jump". Here it only reads the parameter → calls existing switchWriteTab.
     Prefer reading the sessionStorage signal (during soft navigation location.search has not updated yet, see common.js tbSubPending). */
  try{
    const _tbSub = (typeof tbSubPending === 'function') ? tbSubPending('writing') : '';
    if(_tbSub === 'tpl' || _tbSub === 'bank' || _tbSub === 'score') switchWriteTab(_tbSub);
  }catch(e){}

  /* ===== 10-23 W-3: restore filter memory first, then render for the first time =====
     ⚠️ Hard ordering requirement: I originally put the restore patch in the latter half of ready, while renderCats() had already run at this line,
     so "remembered category/band" was overwritten by the first render with defaults (memory lost after browser refresh, caught by a probe).
     Legality of category/band is still backstopped by validation in renderCats (historical category deleted → fall back to no category). */
  try{
    const _f = readFilter();
    if(_f.view) tplView = _f.view;
    tplSearch = (_f.q || '').toLowerCase();
    if(_f.lv && _f.lv !== 'all') curLevel = _f.lv;
    if(_f.cat) curCat = _f.cat;
    const _si = document.getElementById('tplSearch');
    if(_si && _f.q) _si.value = _f.q;
  }catch(e){}
  // Template library
  renderCats();
  // Membership gate: after checking, refresh the list (🔓/🔒 badge) and current detail (if still on the locked view, unlock and re-render)
  queryVipGate().then(v => { renderList(); if(curId && !$('#detailCard').hidden) openTpl(curId); scheduleVipRecheck(); });
  $('#backBtn').addEventListener('click', () => { $('#detailCard').hidden = true; $('#listCard').hidden = false; document.querySelector('.write-layout')?.classList.remove('detail-open'); });
  /* 10-23 she asked to delete the full-width "+ Add template" button and the "Delete template" button →
     these two bindings are changed to "bind only if the element exists". The #addCard form and the addTpl()/delTpl() functions are all retained
     (she wants the add entry point implemented elsewhere later, reusing this set directly; delTpl's tombstone mechanism is also kept for old-data compatibility). */
  const __addBtn = $('#addBtn');
  if(__addBtn) __addBtn.addEventListener('click', () => { $('#addCard').hidden = false; $('#listCard').hidden = true; $('#detailCard').hidden = true; });
  $('#a_cancel').addEventListener('click', () => { $('#addCard').hidden = true; $('#listCard').hidden = false; });
  $('#a_save').addEventListener('click', addTpl);
  const __delBtn = $('#delBtn');
  if(__delBtn) __delBtn.addEventListener('click', delTpl);
  $('#tplRecheckBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '检测中…';
    queryVipGate._tries = 0;
    await queryVipGate(true);          // Bypass cache and query the backend directly
    renderList();
    if(curId && !$('#detailCard').hidden) openTpl(curId);
    scheduleVipRecheck();
    btn.disabled = false; btn.textContent = '我是会员，重新检测一下';
    if(tplVip === true) toast('已识别为会员，模板已解锁');
    else if(tplVip === false) toast('这个账号当前不是会员，请到「会员」页查看');
    else toast('网络不通，没查到。稍等几秒会自动再试一次');
  });

  // Template inline dictation: use the template skeleton as the dictation source (self-contained dictation UI + AI grading)
  $('#tplDictBtn').addEventListener('click', () => openTplDict(curId));
  $('#wtDictBack').addEventListener('click', () => switchWriteTab('tpl'));
  $('#wtDictSubmit').addEventListener('click', submitWtDict);
  $('#wtDictClear').addEventListener('click', () => { if(wtDictCurrent){ $('#wtDictInput').value = ''; clearWtDictDraft(wtDictCurrent.id); } toast('已清空，重新默写'); });
  $('#wtDictDiscardDraft').addEventListener('click', () => { if(wtDictCurrent){ clearWtDictDraft(wtDictCurrent.id); $('#wtDictInput').value = ''; $('#wtDictResult').hidden = true; $('#wtDictResult').innerHTML = ''; toast('已放弃草稿'); } });

  // AI scoring
  $('#scoreBtn').addEventListener('click', scoreEssay);
  $('#tplScoreBtn').addEventListener('click', scoreTemplate);
  $('#tplCopyBtn').addEventListener('click', copyFilled);

  // P1: "Locate in original" event delegation for grammar-error cards (dynamically rendered cards need no re-binding)
  document.addEventListener('click', e => {
    const locBtn = e.target.closest ? e.target.closest('.ts-loc') : null;
    if(locBtn){
      const gramCard = locBtn.closest('.ts-gram');
      const sEl = gramCard ? gramCard.querySelector('s') : null;
      if(!locateInPage(sEl ? sEl.textContent : '')) toast('原文里没定位到这句');
    }
  });

  // A4 live word count
  const wcEl = $('#scoreWordCount');
  const wcInput = $('#scoreEssay');
  if(wcEl && wcInput){
    // 9/16 fix: word count goes through wtCountWords, same criteria as the scoring threshold (originally /\S+/g here, /\b[\w'-]+\b/g on the past-exam page)
    // 9/17: highlight threshold follows the selected task type (Task 1 150 / Task 2 250)
    const updWc = () => {
      const n = wtCountWords(wcInput.value);
      const min = wtMinWords($('#scoreType') ? $('#scoreType').value : '大作文');
      wcEl.textContent = n + ' 词';
      wcEl.style.color = n >= min ? 'var(--primary)' : 'var(--warn-ink)';
    };
    wcInput.addEventListener('input', updWc);
    const stEl = $('#scoreType');
    if(stEl) stEl.addEventListener('change', updWc);   // When the task type changes, the threshold changes with it
    updWc();
  }

  // 10/8 topic box: draft stored in localStorage (wt_score_topic_v1), not at the DATA top level (avoids having to register mergeData)
  const topicTa = $('#scoreTopic');
  if(topicTa){
    const TOPIC_KEY = 'wt_score_topic_v1';
    const topicChipRender = () => {
      const has = !!topicTa.value.trim();
      const clearBtn = $('#scoreTopicClear'), chip = $('#scoreTopicChip');
      if(clearBtn) clearBtn.style.display = has ? '' : 'none';
      if(chip) chip.textContent = has ? '已存题目：AI 评分会按它判切题度并给思路' : '';
    };
    try{ const saved = localStorage.getItem(TOPIC_KEY); if(saved) topicTa.value = saved; }catch(e){}
    topicTa.addEventListener('input', topicChipRender);
    topicTa.addEventListener('change', () => { try{ localStorage.setItem(TOPIC_KEY, topicTa.value.trim()); }catch(e){} });   // Auto-save on blur, in case the user forgets to click save
    $('#scoreTopicSave').addEventListener('click', () => {
      try{ localStorage.setItem(TOPIC_KEY, topicTa.value.trim()); }catch(e){}
      topicChipRender();
      if(topicTa.value.trim()){
        /* 10/8 she decided: clicking save = go straight to the full-screen past-exam view (question left, answer right), not merely focus the input box */
        openExamCustom();
      } else toast('先把题干粘进上面的框');
    });
    $('#scoreTopicClear').addEventListener('click', () => { topicTa.value = ''; try{ localStorage.removeItem(TOPIC_KEY); }catch(e){} topicChipRender(); });
    topicChipRender();
  }

  // A1 scoring records
  renderScoreHist();
  const histClear = $('#scoreHistClear');
  if(histClear) histClear.addEventListener('click', () => {
    if(!confirm('确定清空全部评分记录？')) return;
    // Fix (a seeding revival): writingScores is union-merged by id in SYNC_ARRAY_FIELDS and filtered by deletedIds tombstones.
    // The original implementation simply set an empty array without writing tombstones → the next cloud sync merged the old cloud records back in as-is (deleted items came back).
    // Tombstone criteria align with common.js mergeData's delKey: prefer id, fall back to ts for old records without id.
    (DATA.writingScores || []).forEach(r => {
      const k = (r && r.id != null) ? r.id : (r && r.ts != null) ? r.ts : null;
      if(k != null){
        DATA.deletedIds = DATA.deletedIds || [];
        if(!DATA.deletedIds.includes(k)) DATA.deletedIds.push(k);
      }
    });
    DATA.writingScores = [];
    hubSave();
    renderScoreHist();
    toast('已清空');
  });

  // Phrase bank
  $('#bankFilter').addEventListener('change', renderBank);
  /* W-3: search-box input binding (restore was already done at the very front of ready, before the first renderCats) */
  const tplSearchEl = document.getElementById('tplSearch');
  if(tplSearchEl){
    /* Plan §4.1: instant filtering on input (300ms debounce) — originally every keystroke re-rendered the whole list, and 42 cards were visibly laggy */
    let _tq = null;
    tplSearchEl.addEventListener('input', () => {
      clearTimeout(_tq);
      _tq = setTimeout(() => {
        tplSearch = tplSearchEl.value.trim().toLowerCase();
        writeFilter();
        renderList();
      }, 300);
    });
  }
  /* 10/21 (she decided design/112): grid / list toggle. Switching only re-renders the list and does not touch filter state; her choice is stored in localStorage. */
  const tplViewEl = document.getElementById('tplView');
  if(tplViewEl){
    tplViewEl.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => {
      tplView = (b.dataset.view === 'list') ? 'list' : 'grid';
      try{ localStorage.setItem('wrtTplView', tplView); }catch(e){}
      writeFilter();
      markTplViewBtns();
      renderList();
    }));
    markTplViewBtns();
  }
  const bankSearchEl = document.getElementById('bankSearch');
  if(bankSearchEl) bankSearchEl.addEventListener('input', () => { bankSearch = bankSearchEl.value.trim().toLowerCase(); renderBank(); });
  $('#bankAddBtn').addEventListener('click', () => { $('#bankAddCard').hidden = false; });
  $('#ba_cancel').addEventListener('click', () => { $('#bankAddCard').hidden = true; });
  $('#ba_save').addEventListener('click', addPhrase);
  $('#ba_aiImport').addEventListener('click', aiImportPhrases);

  // Past writing exams
  bindExam();
});

/* ===== Template library ===== */
// Note: cleanCatName has been moved up to common.js (shared utility; pages that do not load writing.js also need it)
// Migration: clean the category/title of every template in DATA.writing in place (remove parenthesized suffixes) and persist, so rendering/filtering are consistent throughout
function migrateWritingCategoryNames(){
  let changed = false;
  (DATA.writing || []).forEach(t => {
    if(!t) return;
    if(typeof t.category === 'string'){
      const c = cleanCatName(t.category);
      if(c !== t.category){ t.category = c; changed = true; }
    }
    if(typeof t.title === 'string'){
      const ti = cleanCatName(t.title);
      if(ti !== t.title){ t.title = ti; changed = true; }
    }
  });
  if(changed) hubSave();
}
/* ===== 10-23 W-1: horizontal filter strip (takes over the 15 filters after removing the left column) =====
   Plan §2.2: three grouped sections — target band (All + bands that have templates) / Task 2 five categories / Task 1 four categories;
   1px vertical divider between sections; no wrapping, horizontally scrollable (CSS .wb-filters overflow-x:auto).
   🔴 Read-only data: category order, counts, and band set are all still derived from DATA.writing as before; not a single one of the 42 templates was changed.
   🔴 Keep the old function name renderCats (external call sites unchanged); internally it now renders the filter strip + list. */
function renderCats(){
  const CAT_TASK2 = ['观点型','讨论型','优缺点型','Report','双问题型'];
  const CAT_TASK1 = ['动态图','静态图','地图题','流程图'];
  const order = CAT_TASK2.concat(CAT_TASK1);
  const extra = [];
  DATA.writing.forEach(t => { const c = cleanCatName(t.category); if(!order.includes(c) && !extra.includes(c)) extra.push(c); });
  const all = order.concat(extra);
  const cntOf = c => DATA.writing.filter(t => cleanCatName(t.category) === c).length;
  /* Target bands: fixed table ∪ actual bands in data, keeping only bands with templates (same criteria as before the change, see the 10/11 fix note) */
  const LV_ORDER = ['5.5', '6.0', '6.5', '7.0'];
  const lvOf = t => t.level || '5.5';
  const lvCount = lv => DATA.writing.filter(t => lvOf(t) === lv).length;
  const lvExtra = [];
  DATA.writing.forEach(t => { const lv = lvOf(t); if(LV_ORDER.indexOf(lv) < 0 && lvExtra.indexOf(lv) < 0) lvExtra.push(lv); });
  const lvChips = LV_ORDER.concat(lvExtra).filter(lv => lvCount(lv) > 0);
  if(curLevel !== 'all' && !lvChips.includes(curLevel)) curLevel = 'all';
  /* W-3: a remembered category may have been deleted/renamed → fall back to "any category" so the page never gets stuck with an empty list */
  if(curCat && !all.includes(curCat)) curCat = null;
  /* "All" = select all within the current Task group (does not cross Task 1/Task 2); click a category chip to switch curCat */
  const task2All = CAT_TASK2.filter(c => cntOf(c) > 0);
  const task1All = CAT_TASK1.filter(c => cntOf(c) > 0);

  /* Q-2 (10-24): lv comes from t.level (template data, which can arrive via import/cloud sync),
     both the attribute slot and the text slot go through escapeHtml — same criteria as the adjacent chipCat. */
  const chipLv = lv => '<button type="button" class="fchip' + (curLevel === lv ? ' on' : '')
    + '" data-lv="' + escapeHtml(lv) + '">' + (lv === 'all' ? '全部' : escapeHtml(lv))
    + '<span class="lv-cnt">' + (lv === 'all' ? DATA.writing.length : lvCount(lv)) + '</span></button>';
  const chipCat = c => '<button type="button" class="fchip' + (curCat === c ? ' on' : '')
    + '" data-cat="' + escapeHtml(c) + '">' + escapeHtml(c)
    + '<span class="lv-cnt">' + cntOf(c) + '</span></button>';

  const host = $('#wbFilters');
  if(!host){ renderList(); return; }
  let html = '<span class="flb">目标分</span>' + chipLv('all') + lvChips.map(chipLv).join('');
  html += '<span class="fsep" role="separator"></span>';
  html += '<span class="flb">Task 2</span>' + task2All.map(chipCat).join('');
  if(extra.length) html += extra.map(chipCat).join('');   /* Custom categories go at the end of the Task 2 section */
  html += '<span class="fsep" role="separator"></span>';
  html += '<span class="flb">Task 1</span>' + task1All.map(chipCat).join('');
  host.innerHTML = html;

  host.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => {
    /* Clicking the same category again = deselect (back to any category) — after removing the left column there is no "back to all" button, this is the only exit */
    curCat = (curCat === b.dataset.cat) ? null : b.dataset.cat;
    writeFilter(); renderCats();
  }));
  host.querySelectorAll('[data-lv]').forEach(b => b.addEventListener('click', () => {
    curLevel = b.dataset.lv; writeFilter(); renderCats();
  }));
  renderList();
}

/* 10/21 (she decided, two points in design/112): ① show "structure tip + first sentence of the skeleton" on the card, so you can judge whether to use a set without opening it;
   ② add a list view so you can scan more sets on one screen. Both are display-only and do not touch template data; truncation (2 lines each) is handled by CSS in writing.html. */
function skeletonFirstLine(sk){
  const para = String(sk || '').split('\n').map(s => s.trim()).filter(Boolean)[0] || '';
  const m = para.match(/^[\s\S]*?[.!?](?=\s|$)/);
  return (m ? m[0] : para).trim();
}
function skeletonParaCount(sk){
  return String(sk || '').split(/\n\s*\n/).filter(s => s.trim()).length;
}
function tplCardHtml(t, lockTag){
  const tt = cleanCatName(t.title);
  const cat = t.category || '';
  const lv = t.level || '5.5';
  const meta = '<div class="tpl-meta"><span class="tpl-lv">目标 ' + escapeHtml(lv) + ' 分</span>'
    + ((cat && cat !== tt) ? '<span class="tpl-cat">' + escapeHtml(cat) + '</span>' : '') + '</div>';
  const tips = String(t.tips || '').trim();
  /* P0 decorative symbol B (finalized 11-12): notice bars containing a warning triangle are changed to a small "Note" tag; the wording in data is not changed at all, only collapsed at the render layer here. */
  const tipWarn = tips.indexOf('⚠️') >= 0;
  const tipTxt = tipWarn ? tips.replace('⚠️', '').trim() : tips;
  const sk = skeletonFirstLine(t.skeleton);
  const pa = skeletonParaCount(t.skeleton);
  /* Q-2 (10-24): t.id inserted directly into an attribute slot — IDs in historical data from cloud sync/import are not guaranteed to be generated by uid(),
     and a quote could break out of the attribute and attach an event. All attribute slots must go through escapeHtml (it escapes both " and ', see data.js:2990). */
  return '<div class="card tpl-card" data-id="' + escapeHtml(t.id) + '" style="position:relative">'
    + lockTag + '<b>' + escapeHtml(tt) + '</b>' + meta
    + (tips ? '<div class="tpl-tip' + (tipWarn ? ' p0-tip-b' : '') + '">'
             + (tipWarn ? '<span class="p0-tag">注意</span>' : '') + escapeHtml(tipTxt) + '</div>' : '')
    + (sk ? '<div class="tpl-sk">' + escapeHtml(sk) + '</div>' : '')
    + '<div class="tpl-foot"><span>' + (pa ? pa + ' 段' : '') + '</span><span class="tpl-go">打开模板 →</span></div>'
    + '</div>';
}
function tplRowHtml(t, locked){
  const tt = cleanCatName(t.title);
  const cat = t.category || '';
  const lv = t.level || '5.5';
  const tips = String(t.tips || '').trim();
  /* P0 decorative symbol B (finalized 11-12): list view and grid view use the same tips; the warning triangle is likewise collapsed to a "Note" tag. */
  const tipWarn = tips.indexOf('⚠️') >= 0;
  const tipTxt = tipWarn ? tips.replace('⚠️', '').trim() : tips;
  const pa = skeletonParaCount(t.skeleton);
  return '<div class="tl-row" data-id="' + escapeHtml(t.id) + '">'
    + '<span class="tpl-lv">' + escapeHtml(lv) + '</span>'
    + '<span style="min-width:0">'
    +   '<span class="tl-t">' + (locked ? '<span class="tl-lock" title="会员专属">🔒</span>' : '') + escapeHtml(tt) + '</span>'
    +   (tips ? '<span class="tl-sub' + (tipWarn ? ' p0-tip-b' : '') + '">'
    +          (tipWarn ? '<span class="p0-tag">注意</span>' : '') + escapeHtml(tipTxt) + '</span>' : '')
    + '</span>'
    + '<span class="tl-dim tl-cat">' + escapeHtml(cat) + '</span>'
    + '<span class="tl-dim tl-pa">' + (pa ? pa + ' 段' : '') + '</span>'
    + '<span class="tl-go">打开 →</span></div>';
}
function markTplViewBtns(){
  const el = document.getElementById('tplView');
  if(!el) return;
  el.querySelectorAll('[data-view]').forEach(b => {
    const on = (b.dataset.view === tplView);
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function renderList(){
  /* 10-23 W-1: after removing the left column, no longer "view one category at a time" — the filter strip is grouped by section,
     selecting a category = filter to that category; none selected (curCat empty) = all under that Task.
     Compatible with old behavior: when curCat matches a specific category, still only that category is shown (written when a chip is clicked). */
  let list = curCat ? DATA.writing.filter(t => cleanCatName(t.category) === curCat) : DATA.writing.slice();
  // 10/10: target band filter (old data with no level → treated as 5.5, same criteria as renderCats)
  if(curLevel !== 'all') list = list.filter(t => (t.level || '5.5') === curLevel);
  /* W-3: search criteria = template name + category + first sentence of skeleton (plan §4.1), originally "template name + category" */
  if(tplSearch){
    list = list.filter(t => {
      const hay = (cleanCatName(t.title) + ' ' + (t.category || '') + ' ' + skeletonFirstLine(t.skeleton) + ' ' + String(t.skeleton || '')).toLowerCase();
      return hay.indexOf(tplSearch) !== -1;
    });
  }
  /* W-FREE-3 (10-25): she decided "the essay page should be free for everyone too" → the template library is no longer membership-locked.
     Originally (tplVip !== true), changed to always false so the lockTag / tplRowHtml(t, locked) badges automatically disappear,
     and none of the call sites below need to change.
     ⚠️ Dead code (renderTplLocked / restoreTplBlocks / queryVipGate / scheduleVipRecheck / tplVip /
        #tplLockCard) is deliberately **not removed** in this batch — she may change her mind; letting the behavior pass through while the code spins harmlessly. */
  const locked = false;
  const lockTag = locked ? '<span class="badge" style="position:absolute;top:10px;right:10px" title="会员专属">🔒</span>' : '';
  /* 10/4 (her 12:57 feedback: "there's an empty shell card nested in the template list"):
     template titles are often the same as the category name (both called "Opinion type"), and the original implementation unconditionally rendered two rows → the same phrase displayed twice,
     looking like an empty shell card. When the title matches the category, the category row is no longer rendered twice.
     10/10: that row was changed to "target band badge + (optional) category", so each card shows at a glance which band it is.
     10/21: card content and list row were split into the two render functions above; both views share the same filter results. */
  const box = $('#tplList');
  if(tplView === 'list'){
    box.className = 'tpl-list';
    box.innerHTML = '<div class="tl-row th" aria-hidden="true"><span>目标分</span><span>模板 / 结构提示</span>'
      + '<span>题型</span><span>段数</span><span class="tl-go">打开</span></div>'
      + list.map(t => tplRowHtml(t, locked)).join('');
  } else {
    box.className = 'grid';
    box.innerHTML = list.map(t => tplCardHtml(t, lockTag)).join('');
  }
  $('#empty').hidden = list.length > 0;
  /* W-1: set count in the title row (42 sets across the whole library · Task 2 N / Task 1 M) — read-only statistic, not part of filtering */
  const cntEl = document.getElementById('tplCountText');
  if(cntEl){
    const T2 = ['观点型','讨论型','优缺点型','Report','双问题型'];
    const big = DATA.writing.filter(t => T2.includes(cleanCatName(t.category))).length;
    cntEl.textContent = DATA.writing.length + ' 套 · 大作文 ' + big + ' / 小作文 ' + (DATA.writing.length - big);
  }
  box.querySelectorAll('[data-id]').forEach(c => c.addEventListener('click', () => openTpl(c.dataset.id)));
}

/* 10/2 (she decided): essay templates = members only. Display-layer lock:
   free users can see the template list (title + category + 🔒 badge, leaving a conversion hook), but opening the detail shows only the membership guide card;
   template body/fill-in exercises/complete sentences/dictation/scoring entry are all not rendered.
   ⚠️ Limitation (stated honestly): template data is still in local DATA (distributed with cloud sync), and the front-end lock only prevents "viewing on the page";
   it cannot stop someone who understands devtools from digging through local data; hard isolation would require moving templates server-side with authenticated delivery (breaks offline availability, not done for now).
   Membership check: call authApiPost({action:'vip_status'}), result stored in sessionStorage (session-level, rechecked on session change).
   Self-created templates are temporarily locked like official ones; to allow "seeing one's own", templates need a built-in/self-created marker field. */


/* 🔴 rewritten 10/6 20:55 (she reported "I'm clearly a VIP account, but the writing page locked me out").
   The flaw in the old approach: in catch, tplVip=false and '0' was written into sessionStorage — one network blip/
   Worker limit (1101)/401 would permanently record the account as non-member, and since sessionStorage survives refresh,
   the "refresh this page" hint on the lock card was effectively useless; vip.html queried live → the two pages contradicted each other.
   New approach: query failure = null (unknown) → treat as "don't lock for now" and automatically recheck later; only a confirmed non-member is locked out. */
async function queryVipGate(force){
  let v = null;
  try{ v = await authVipCheck(!!force); }catch(e){ v = null; }
  tplVip = (v === null) ? null : v;   // null = unknown (content not unlocked, but will be rechecked)
  return tplVip;
}

/* Fallback recheck for the unknown state: ask again after 3 seconds, keep retrying on failure (up to 3 times), to avoid permanent lockout.
   During recheck the lock card still shows normally, but when she refreshes or switches back to the page it self-heals; no manual cache clearing needed. */
function scheduleVipRecheck(){
  if(tplVip !== null) return;
  if((queryVipGate._tries || 0) >= 3) return;
  queryVipGate._tries = (queryVipGate._tries || 0) + 1;
  setTimeout(async () => {
    await queryVipGate(true);
    renderList();
    if(curId && !$('#detailCard').hidden) openTpl(curId);
    scheduleVipRecheck();
  }, 3000);
}

/* Locked view: hide all template content blocks, show the membership guide card */
function renderTplLocked(){
  document.querySelectorAll('#detailCard .tpl-edit, #detailCard .tpl-text').forEach(el => el.style.display = 'none');
  const hideIds = ['tips','tplDictBtn','delBtn'];
  hideIds.forEach(id => { const el = document.getElementById(id); if(el) el.style.display = 'none'; });
  const pr = document.getElementById('practice'); if(pr) pr.innerHTML = '';
  const pv = document.getElementById('preview'); if(pv) pv.innerHTML = '';
  const sb = document.getElementById('tplScoreBox'); if(sb){ sb.hidden = true; sb.innerHTML = ''; }
  const lock = document.getElementById('tplLockCard'); if(lock) lock.hidden = false;
}

/* Unlock restore: when a member opens the detail, restore the display of locked blocks */
function restoreTplBlocks(){
  document.querySelectorAll('#detailCard .tpl-edit, #detailCard .tpl-text').forEach(el => el.style.display = '');
  ['tips','tplDictBtn','delBtn'].forEach(id => { const el = document.getElementById(id); if(el) el.style.display = ''; });
  const lock = document.getElementById('tplLockCard'); if(lock) lock.hidden = true;
}

/* 10/10 template usage guide: when opening a template, show "How to use" first; once practiced, it can be collapsed.
   "I got it, collapse" = permanently collapse the usage block for that template (localStorage stores a list of ids).
   ⚠️ Deliberately **not put in DATA.settings, not included in cloud sync** — this is a lightweight UI preference, avoiding touching the cross-client contract in SYNC_SETTINGS_FIELDS
   (one less field means one less "changed but not effective" risk). After collapsing, the title bar keeps "Expand to see how to use" so it can be opened again anytime. */
const TPL_GUIDE_KEY = 'hub_tpl_guide_hidden_v1';
function tplGuideHiddenList(){
  try{
    const a = JSON.parse(localStorage.getItem(TPL_GUIDE_KEY) || '[]');
    return Array.isArray(a) ? a.filter(x => typeof x === 'string') : [];
  }catch(e){ return []; }
}
function tplGuideSetHidden(id, hidden){
  try{
    const a = tplGuideHiddenList().filter(x => x !== id);
    if(hidden) a.push(id);
    localStorage.setItem(TPL_GUIDE_KEY, JSON.stringify(a));
  }catch(e){}
}
function renderTplGuide(t){
  const box = $('#tips'), body = $('#tipsBody'), btn = $('#tgToggle');
  if(!box) return;
  /* Use style.display rather than the hidden attribute — same mechanism as the hideIds in renderTplLocked/restoreTplBlocks,
     mixing the two would produce ghost empty frames when toggling locked → unlocked back and forth. */
  if(!t || !t.tips){ box.style.display = 'none'; return; }
  box.style.display = '';
  if(body) body.innerHTML = escapeHtml(t.tips).replace(/\n/g, '<br>');
  const hid = tplGuideHiddenList().includes(t.id);
  box.classList.toggle('collapsed', hid);
  if(btn){
    btn.textContent = hid ? '展开看用法' : '我记住了，收起';
    btn.setAttribute('aria-expanded', String(!hid));
    if(!btn.dataset.bound){
      btn.dataset.bound = '1';
      btn.addEventListener('click', function(){
        const cur = DATA.writing.find(x => x.id === curId);
        if(!cur) return;
        const willHide = !$('#tips').classList.contains('collapsed');
        tplGuideSetHidden(cur.id, willHide);
        renderTplGuide(cur);
      });
    }
  }
}

function openTpl(id){
  const t = DATA.writing.find(x => x.id === id);
  if(!t) return;
  curId = id;
  $('#listCard').hidden = true; $('#detailCard').hidden = false;
  document.querySelector('.write-layout')?.classList.add('detail-open');
  $('#dTitle').textContent = cleanCatName(t.title);
  /* W-2: fill out the header row — target band badge + "Task 2 · 4 paragraphs · ~N words" */
  const lvEl = document.getElementById('dLv');
  if(lvEl){ const lv = t.level || '5.5'; lvEl.textContent = lv + ' 分'; lvEl.hidden = false; }
  const metaEl = document.getElementById('dMeta');
  if(metaEl){
    const T2 = ['观点型','讨论型','优缺点型','Report','双问题型'];
    const kind = T2.includes(cleanCatName(t.category)) ? '大作文' : '小作文';
    const paras = String(t.skeleton || '').split(/\n\s*\n/).filter(x => x.trim()).length;
    /* Word count: number of English words in the skeleton (counted after removing full-width-bracket placeholders) — only an "approximately" magnitude, no need to be exact */
    const plain = String(t.skeleton || '').replace(/【[^】]*】/g, 'x');
    const words = (plain.match(/[A-Za-z][A-Za-z'-]*/g) || []).length;
    metaEl.textContent = [kind, paras ? paras + ' 段' : '', words ? '约 ' + Math.round(words / 10) * 10 + ' 词' : ''].filter(Boolean).join(' · ');
  }
  /* W-FREE-3 (10-25): membership gate removed — essays are free for everyone, go straight to restoreTplBlocks() below.
     This line used to be `if(tplVip !== true){ renderTplLocked(); return; }` (added 10/2 at her decision),
     an independent lock from :535 above: changing only the list badge would still pop the lock card when opening the detail. */
  restoreTplBlocks();
  /* The original "Essay skeleton" text block was removed (she said on 10/1: it duplicated the fill-in exercise/complete sentences); the skeleton data is still the source for fill-in/dictation/scoring, only the display was removed */
  renderTplGuide(t);   // 10/10: how to use this template (including "I got it, collapse")
  const sb = $('#tplScoreBox');
  if(sb){ sb.hidden = true; sb.innerHTML = ''; }   // Clear the previous score when switching templates
  buildPractice(t.skeleton);
}

// Fill-in box width: measured precisely with a hidden mirror <span> using the real rendered font, so it grows with the text and never overflows
let __phMirror = null;
function fitInput(inp){
  if(!__phMirror){
    __phMirror = document.createElement('span');
    __phMirror.style.position = 'absolute';
    __phMirror.style.visibility = 'hidden';
    __phMirror.style.whiteSpace = 'pre';
    __phMirror.style.left = '-9999px';
    __phMirror.style.top = '0';
    document.body.appendChild(__phMirror);
  }
  /* 10/8 evening: changed the width-measurement basis from data-ph (which may be a long hint) to the "visible placeholder", otherwise a long hint would blow the box up;
     lower bound 60→34 (short labels like "Topic" no longer get stretched); upper bound 240 (long text scrolls inside the box instead of widening indefinitely). */
  const t = (inp.value || inp.placeholder || ' ');
  // Copy the input's real font styles so measurement and rendering match exactly (canvas font-stack measurement falls back to the default font, resulting in too-narrow widths)
  const cs = window.getComputedStyle(inp);
  __phMirror.style.font = cs.font;
  __phMirror.style.fontFamily = cs.fontFamily;
  __phMirror.style.fontSize = cs.fontSize;
  __phMirror.style.fontWeight = cs.fontWeight;
  __phMirror.style.fontStyle = cs.fontStyle;
  __phMirror.style.letterSpacing = cs.letterSpacing;
  __phMirror.textContent = t;
  // Actual occupied width = text width + input left/right padding + left/right border (under box-sizing:border-box all count toward width)
  const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const borderX = parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
  const w = Math.min(Math.max(__phMirror.offsetWidth + padX + borderX + 6, 34), 240);   // +6px buffer; lower bound 34 / upper bound 240
  inp.style.width = w + 'px';
}

/* ===== 10-23 W-2: split fill-in practice into one card per "paragraph" (plan §3.3) =====
   Her words at 15:0x: "I feel we shouldn't split it sentence by sentence, but we can split it paragraph by paragraph".
   Split basis = blank lines already present in the skeleton (4 paragraphs per set = 3 blank lines) → one .psec card per paragraph.
   The body inside a paragraph is still one continuous stretch of English (not further split at periods), reading the same as the original template.
   Do not change the skeleton data itself; phIdx still increments in whole-text order — filledState()/updatePreview()
   both rely on the order of .ph-input in the DOM, and assembling into the DOM by paragraph keeps that order unchanged, so the index criteria are completely unchanged. */
const P_SEC_NAMES = ['开头 · 表态', '主体一 · 第一个理由', '主体二 · 让步与反驳', '结尾 · 收口'];
function buildPractice(skeleton){
  const paras = String(skeleton || '').split(/\n\s*\n/).filter(x => x.trim());
  let html = '';
  let phIdx = 0;
  paras.forEach((para, pi) => {
    let inner = '';
    const parts = para.split(/(【[^】]*】)/g);
    parts.forEach(p => {
      const m = p.match(/^【(.+?)】$/);
      if(m){
        const esc = escapeHtml(m[1]);
        /* 10/8 evening her feedback: a full example sentence crammed into the placeholder hint stretched the input box to 525px. Long hints (>10 chars) become small text above the box,
           and the input itself carries no long placeholder (width follows only what is typed); the full hint is still kept in title + data-ph (for building the prompt). */
        const longPh = String(m[1] || '').length > 10;
        const phShown = longPh ? '' : esc;
        inner += '<span class="ph-wrap' + (longPh ? ' ph-wrap-long' : '') + '" data-idx="' + phIdx + '">'
              +   (longPh ? '<span class="ph-label">' + esc + '</span>' : '')
              +   '<input class="ph-input" data-ph="' + esc + '" placeholder="' + phShown + '" title="' + esc + '">'
              +   '<button class="ph-hint" type="button" data-ph="' + esc + '" title="AI 给这个空的建议"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:14px;height:14px;vertical-align:-2px" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 1 4 10.5c-.8.7-1 1.5-1 2.5h-6c0-1-.2-1.8-1-2.5A6 6 0 0 1 12 3z"/></svg></button>'
              +   '<span class="ph-hint-box" data-for="' + esc + '" hidden></span>'
              + '</span>';
        phIdx++;
      } else { inner += escapeHtml(p); }
    });
    /* Paragraph names: the first 4 paragraphs use fixed names (the Task 2 body follows these four steps); beyond 4 paragraphs use generic names — no data changes */
    const nm = P_SEC_NAMES[pi] || ('第 ' + (pi + 1) + ' 段');
    html += '<section class="psec" data-p="' + pi + '">'
      +   '<div class="psec-h"><span class="pnum">' + (pi + 1) + '</span>'
      +     '<span class="psec-nm">' + escapeHtml(nm) + '</span>'
      +     '<span class="psec-meta" data-p="' + pi + '"></span></div>'
      +   '<div class="psec-b">' + inner + '</div>'
      + '</section>';
  });
  const box = $('#practice');
  box.innerHTML = html;
  box.querySelectorAll('.ph-input').forEach(inp => {
    fitInput(inp);
    /* W-2: mark filled fields with .filled (dashed→solid + light green background), remove it when emptied again */
    const syncFilled = () => inp.classList.toggle('filled', !!inp.value.trim());
    syncFilled();
    inp.addEventListener('input', () => { fitInput(inp); syncFilled(); updatePreview(); });
  });
  box.querySelectorAll('.ph-hint').forEach(btn => btn.addEventListener('click', () => hintBlank(btn)));
  updatePreview();
}

async function hintBlank(btn){
  const wrap = btn.closest('.ph-wrap');
  if(!wrap) return;
  const inp = wrap.querySelector('.ph-input');
  const box = wrap.querySelector('.ph-hint-box');
  if(!box) return;
  const ph = inp.dataset.ph;   // Placeholder hint text is still used to build the prompt
  const t = DATA.writing.find(x => x.id === curId);
  const others = [];
  document.querySelectorAll('.ph-input').forEach(el => { const v = el.value.trim(); if(v) others.push(el.dataset.ph + ' → ' + v); });
  box.hidden = false;
  box.innerHTML = '<span class="ph-load">AI 想这个空的填法…</span>';
  /* 10/2 fix: vocabulary difficulty rules follow the target score (same criteria as wtTargetText() above) — previously the header was dynamic,
     but rule 5 still hard-coded "target score only 5.5", so users at ≥6 received two mutually exclusive instructions.
     If the writing target is unset, use the overall target; if both unset (0), use the 5.5 band. */
  const _T = (DATA.settings && DATA.settings.targets) || {};
  const _w = parseFloat(_T.writing), _o = parseFloat(_T.overall);
  const _band = _w > 0 ? _w : (_o > 0 ? _o : 0);
  const vocabRule = _band >= 6
    ? '5. 【词汇难度与目标分匹配】考生目标分 ' + _band + ' 分：可以使用该分数段地道、准确的雅思写作词汇与搭配（如 phenomenon / significant / contribute to / play a role in 这一档），允许复合句；但用词必须自然准确，不许为了显高级堆砌生僻大词或自己没把握的表达。'
    : '5. 【词汇难度硬限制】目标分只要 5.5，所以你给的英文**必须全部是高中（高考）词汇范围内的词**，绝对不许用雅思高级词/学术词/生僻词。判定标准：每个单词都应该是普通高中生认识、能拼写出来的词（如 people / job / money / important / because / improve / environment / health / problem / government / children）。禁止出现以下类型：长词（如 phenomenon / significant / crucial / beneficial / consequently / undermine）、抽象学术词、GRE/雅思词汇。如果某个意思只能用难词表达，就换一种更简单的说法，不要硬塞难词。填进去的词组合必须是她看得懂、自己也能写出来的词。';
  const messages = [
    { role:'system', content:
`你是雅思写作陪练。本产品采用"模板骨架 + 现场填空"的备考方法，${wtTargetText()}。
现在考生卡在一个填空位上，需要你给一个**适合填进这个空**的英文（短语或短句，1-6 词最佳，必须是地道的雅思写作表达）。
只输出 JSON，不要解释、不要 markdown 围栏：
{"fill":"填进空的英文（不要带括号、不要带句号）","why":"一句中文说明为什么合适、贴什么题"}
规则：
1. 必须与模板语境、她已填的其他空的话题一致，不能跑题。
2. 优先给"按话题领域、能填进空里的实质内容词组"（如 get a good job / protect the environment / live a healthy life / help poor people）——也就是模板之外的"内容搭配"，而不是衔接词/过渡句（模板里 already 自带那些，无需再给）。
3. 不要造长难句，填空就是填空，短而准。
4. 若空是"观点/话题"类，给一个可替换的名词短语或 -ing 短语。
${vocabRule}` },
    { role:'user', content:
`模板分类：${t ? t.category : ''}
模板标题：${t ? t.title : ''}
模板骨架（【】是填空位，不要评价骨架）：
${t ? t.skeleton : ''}

她已填的其他空：
${others.join('\n') || '（还没填其他空）'}

当前这个空的占位提示是：【${ph}】
请给适合填进【${ph}】的英文与一句中文说明。` }
  ];
  try{
    const content = await callRelay('writing_hint', messages, 0.5);   // The service parameter is unused; messages are simply forwarded, no backend change needed
    const r = aiJson(content);
    if(!r || !r.fill){ box.innerHTML = '<span class="ph-hint-err">AI 没给到建议，换个空或手填吧</span>'; return; }
    box.innerHTML = '<span class="ph-fill">' + escapeHtml(r.fill) + '</span>'
      + (r.why ? '<span class="ph-why">' + escapeHtml(r.why) + '</span>' : '')
      + '<button class="ph-use" type="button">填入</button>';
    const useBtn = box.querySelector('.ph-use');
    if(useBtn) useBtn.addEventListener('click', () => {
      if(inp){ inp.value = r.fill; inp.dispatchEvent(new Event('input')); }
      box.hidden = true; box.innerHTML = '';
    });
  }catch(e){
    box.innerHTML = '<span class="ph-hint-err">AI 调不通：' + escapeHtml(e.message) + '</span>';
  }
}

function updatePreview(){
  const t = DATA.writing.find(x => x.id === curId);
  if(!t) return;
  // Fix (e escape discipline): the skeleton is user-addable/editable data (addTpl); it was previously inserted into innerHTML unescaped — if the skeleton contains < >
  // it would break the structure or even inject tags. Escape the whole thing first, then do fill-in replacement (bracketed placeholder tokens and placeholder text are unaffected by escapeHtml, split/join criteria unchanged),
  // and the filled-in values themselves have already gone through escapeHtml in the next step.
  let out = escapeHtml(t.skeleton);
  document.querySelectorAll('.ph-input').forEach(inp => {
    const ph = inp.dataset.ph;
    const val = inp.value.trim();
    out = out.split('【' + ph + '】').join(val ? escapeHtml(val) : '【' + ph + '】');
  });
  $('#preview').innerHTML = out.replace(/\n/g, '<br>');
  const st = filledState();
  const hint = $('#tplFillHint');
  if(hint){
    hint.textContent = st.blank > 0 ? ('还有 ' + st.blank + ' 个空没填') : (st.total ? '空都填好了，可以评分' : '');
  }
  /* W-2: overall progress at the top "N/M filled" + per paragraph "N blanks · M filled" */
  const prog = $('#tplProgress');
  if(prog){
    prog.textContent = st.total ? ('已填 ' + (st.total - st.blank) + '/' + st.total) : '';
  }
  document.querySelectorAll('#practice .psec').forEach(sec => {
    const meta = sec.querySelector('.psec-meta');
    if(!meta) return;
    const ins = sec.querySelectorAll('.ph-input');
    const done = [...ins].filter(i => i.value.trim()).length;
    meta.textContent = ins.length + ' 空 · 已填 ' + done;
  });
}

/* ===== Template fill-in → AI scores against the official 4 criteria ===== */
/* Get the "filled-in plain text" (do not use #preview's HTML, to avoid escaping pollution)
   Fallback rule: strip fill-in slots the user left entirely blank from the assembled text (using ____ as a placeholder),
   so Chinese placeholders in full-width brackets (such as a topic slot) do not go verbatim to the AI, and blank boxes are not counted as errors. */
function filledState(){
  const t = DATA.writing.find(x => x.id === curId);
  if(!t) return { text:'', total:0, blank:0, filled:[], skipped:[] };
  let out = t.skeleton;
  let total = 0, blank = 0;
  const filled = [];
  const skipped = [];
  document.querySelectorAll('.ph-input').forEach(inp => {
    total++;
    const ph = inp.dataset.ph;
    const val = inp.value.trim();
    if(!val){ blank++; skipped.push(ph); }
    else filled.push(ph + ' → ' + val);
    // Blank boxes use ____ as a placeholder (clearly "skipped here"), filled boxes are replaced with what the user typed
    out = out.split('【' + ph + '】').join(val || '____');
  });
  return { text: out.trim(), total, blank, filled, skipped, tpl: t };
}

/* 10/8 evening: ANCHOR_TABLE_EN / ANCHOR_PHRASES were moved up to the top of the file (before ready) — see the comment there for the reason.
   The original location keeps a placeholder note to prevent anyone from thinking something was omitted. */

function normEn(s){
  return (s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}
// Prevent the AI from fabricating verbatim quotes: a quote must match a phrase in the table bidirectionally by containment; on a hit, always render the table's exact wording; on a miss, return null (do not render)
function anchorMatch(a){
  if(typeof ANCHOR_PHRASES === 'undefined' || !Array.isArray(ANCHOR_PHRASES)) return null;   // 10/8 fallback: never throw even if the table is unavailable
  if(!a || !a.quote) return null;
  const q = normEn(a.quote);
  if(q.split(' ').length < 4) return null;
  for(const p of ANCHOR_PHRASES){
    const ph = normEn(p.ph);
    if(q.includes(ph) || ph.includes(q)){
      return { dim: a.dim || p.dim, band: a.band || p.band, quote: p.ph };
    }
  }
  return null;
}
function anchorHtml(a){
  const m = anchorMatch(a);
  if(!m) return '';
  return '<div class="ts-anchor">📘 考官评分标准（' + escapeHtml(m.dim) + ' · Band ' + m.band + ' 原话）：<em>"' + escapeHtml(m.quote) + '"</em></div>';
}
function goodHtml(good){
  const g = (Array.isArray(good) ? good : []).filter(Boolean);
  if(!g.length) return '';
  return '<div class="ts-sec"><h4>考官会喜欢这句</h4>' +
         g.map(x => '<div class="ts-good">' + escapeHtml(x) + '</div>').join('') + '</div>';
}
// gap.target is always computed on the front end (overall rounded up to the next 0.5); never trust the number given by the AI
function gapHtml(gap, overall){
  if(!gap || !Array.isArray(gap.steps)) return '';
  const steps = gap.steps.filter(Boolean).slice(0, 3);
  if(!steps.length) return '';
  const target = (overall != null && overall >= 0 && overall < 9)
    ? (Math.floor(overall * 2) / 2 + 0.5) : 6.0;
  return '<div class="ts-sec"><h4>距 ' + target + ' 只差这 ' + steps.length + ' 步</h4>' +
         '<div class="ts-gap"><ol>' + steps.map(s => '<li>' + escapeHtml(s) + '</li>').join('') + '</ol></div></div>';
}

/* ===== P1: grammar-error card linkage (locate in original / tag frequency counts) ===== */

// Shared grammar block: used by tplScoreHtml / essayScoreHtml / examStopAndScore
function gramSectionHtml(gram){
  const g = (Array.isArray(gram) ? gram : []).filter(x => x && (x.wrong || x.fix));
  let h = '<div class="ts-sec"><h4>语法 / 表达问题</h4>';
  if(!g.length) return h + '<div class="muted" style="font-size:13.5px">没挑出明显语法错误。</div></div>';
  g.forEach(item => {
    h += '<div class="ts-gram">'
       + (item.wrong ? '<s>' + escapeHtml(item.wrong) + '</s> → ' : '')
       + '<b>' + escapeHtml(item.fix || '') + '</b>'
       + (item.why ? '<br><span class="muted">' + escapeHtml(item.why) + '</span>' : '')
       + '<span class="ts-gram-foot">'
       + (item.tag ? '<span class="hist-tagchip">' + escapeHtml(item.tag) + '</span>' : '')
       + '<button class="ts-loc" type="button">📍 定位原文</button>'
       + '</span>'
       + anchorHtml(item.anchor)
       + '</div>';
  });
  return h + '</div>';
}
// Locate in original: whole-essay scoring textarea (selection highlight) → past-exam mock replay of original text (mark highlight) → template fill-in boxes (outline highlight)
function locateInPage(needle){
  const n = (needle || '').trim();
  if(!n) return false;
  const nLow = n.toLowerCase();
  const ta = document.getElementById('scoreEssay');
  if(ta && ta.value && ta.offsetParent !== null){
    const i = ta.value.toLowerCase().indexOf(nLow);
    if(i >= 0){
      ta.focus();
      ta.setSelectionRange(i, i + n.length);
      ta.scrollIntoView({ block:'center', behavior:'smooth' });
      return true;
    }
  }
  const orig = document.getElementById('examEssayOrig');
  if(orig && orig.textContent && orig.offsetParent !== null){
    const t = orig.textContent;
    const i = t.toLowerCase().indexOf(nLow);
    if(i >= 0){
      orig.innerHTML = escapeHtml(t.slice(0, i)) + '<mark>' + escapeHtml(t.slice(i, i + n.length)) + '</mark>' + escapeHtml(t.slice(i + n.length));
      orig.scrollIntoView({ block:'center', behavior:'smooth' });
      return true;
    }
  }
  const inputs = Array.from(document.querySelectorAll('#practice .ph-input'))
    .filter(el => el.value && el.value.trim().length >= 2 && nLow.includes(el.value.trim().toLowerCase()));
  if(inputs.length){
    inputs.forEach(el => el.classList.add('ph-loc'));
    inputs[0].scrollIntoView({ block:'center', behavior:'smooth' });
    setTimeout(() => inputs.forEach(el => el.classList.remove('ph-loc')), 4000);
    return true;
  }
  return false;
}
// Summary at the top of scoring records: sparkline of the last 10 scores (dashed line = target 6.0) + top 3 frequent errors (counted by tag)
function histSummaryHtml(){
  const recs = (DATA.writingScores || []).filter(r => r && r.parsed && r.result && typeof r.result === 'object' && r.result.overall != null);
  if(recs.length < 2) return '';
  const scores = recs.slice(-10).map(r => Number(r.result.overall) || 0);
  const avg = (scores.reduce((a,b) => a+b, 0) / scores.length).toFixed(1);
  const cur = scores[scores.length-1].toFixed(1);
  const W = 180, H = 44, P = 4;
  const lo = Math.min(...scores, 5.5), hi = Math.max(...scores, 6.5);
  const pts = scores.map((s, i) => {
    const x = scores.length > 1 ? P + i * (W - 2*P) / (scores.length - 1) : W / 2;
    const y = H - P - (s - lo) / ((hi - lo) || 1) * (H - 2*P);
    return x.toFixed(1) + ',' + y.toFixed(1);
  }).join(' ');
  const yT = H - P - (6 - lo) / ((hi - lo) || 1) * (H - 2*P);
  const tagCnt = {};
  recs.slice(-10).forEach(r => (Array.isArray(r.result.grammar) ? r.result.grammar : []).forEach(g => {
    if(g && g.tag) tagCnt[g.tag] = (tagCnt[g.tag] || 0) + 1;
  }));
  const top = Object.entries(tagCnt).sort((a,b) => b[1] - a[1]).slice(0, 3);
  let h = '<div class="hist-summary">';
  h += '<svg class="hist-spark" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="近10次评分趋势">'
     + '<line x1="' + P + '" y1="' + yT.toFixed(1) + '" x2="' + (W-P) + '" y2="' + yT.toFixed(1) + '" stroke="var(--line)" stroke-width="1" stroke-dasharray="4 3"/>'
     + '<polyline points="' + pts + '" fill="none" stroke="var(--primary)" stroke-width="2"/>'
     + '</svg>';
  h += '<div class="hist-sum-t"><b>近 ' + scores.length + ' 次均分 ' + avg + '</b>'
     + '<span class="muted">最新 ' + cur + ' ｜ 虚线 = 目标 6.0</span>';
  if(top.length){
    h += '<div class="hist-top">' + top.map(t => '<span class="hist-tagchip">' + escapeHtml(t[0]) + ' ×' + t[1] + '</span>').join('') + '</div>';
  }
  h += '</div></div>';
  return h;
}

async function scoreTemplate(){
  const s = filledState();
  if(!s.tpl){ toast('先打开一个模板'); return; }
  if(s.total === 0){ toast('这个模板没有填空位'); return; }
  if(s.blank === s.total){ toast('先把空填上再评分'); return; }
  if(s.blank > 0 && !confirm('还有 ' + s.blank + ' 个空没填，仍然要让 AI 评分吗？（留空的框不算错，AI 只评你填了的部分）')) return;

  const isTask1 = /^(动态图|静态图|地图题|流程图)$/.test(s.tpl.category || '');
  const dimName = isTask1 ? 'TA（Task Achievement 任务完成）' : 'TR（Task Response 任务回应）';

  const btn = $('#tplScoreBtn');
  const btnHtml = btn.innerHTML;   // B2: cache the original SVG, restore it after scoring
  const box = $('#tplScoreBox');
  btn.disabled = true; btn.textContent = '评分中…';
  box.hidden = false;
  box.innerHTML = wtScoringHtml('AI 正在批改中');   /* WRT-PENDANT-1 */

  const messages = [
    { role:'system', content:
`你是雅思写作考官，按官方四项评分标准给分：${dimName}、CC（Coherence & Cohesion 连贯与衔接）、LR（Lexical Resource 词汇）、GRA（Grammatical Range & Accuracy 语法）。
${wtTargetText()}。本产品的备考方法是"模板骨架 + 现场填空"，这是产品设定。

⚠️ 铁律（违反就算答错）：
1. 这是"模板骨架 + 她填的内容"的产物，可能只有一句或一小段。不许因为篇幅短、字数不足、不是完整作文而扣分或提这件事。
2. 只评价她填进去的内容（是否贴题、搭配是否地道、语法是否接得上、逻辑有没有断层），模板框架本身一个字都不许评价，更不许建议她换模板/换句式。
3. 分数按"如果整篇都是这个水平，大概是几分"来给，0-9，可用 0.5。
3b. 评分口径（WRT-BAND-UP-1 10-27 起）：**按官方细则给原始档，不要自己上浮**。真实考场上考官按考生实际表现给分、不会反复挑刺，所以你自己评的时候按正常考生的宽严尺度来，别刻意刁难；但**分数上浮由页面程序统一加 0.5（封顶 9.0），你这边再加一次就是双重上调**。你就按细则评，给出你认为真实的档位。铁律 1、2 优于此：篇幅短、只填了一小段照样不扣分。
4. 理由必须短、具体、能改：每维度一句话（不超过 40 字），直接说问题在哪或哪里做得对，不要"建议丰富词汇"这种空话。
5. 语法错误逐条列，含原错处、改法、一句话错因；同类错误合并成一条。没有明显错误就给空数组。
6. 全部用简体中文（错句和改法里的英文原文保留英文）。
7. 完整文本里出现的 ____ 是她**主动整框留空、选择跳过的填空位，不是没写完，更不算错误**。绝对不要因为 ____ 的存在扣分、不要把它当成"遗漏/未完成"来评价、不要在语法问题里列出它。只评她实际填了文字的部分。

8. good：从她填的内容里挑 1-2 句写得地道/立场清晰的原句（必须是完整文本里一字不改的原句），每条格式"原句 —— 半句说明为什么好"。没有够格的就给空数组。
9. grammar 每条加 anchor 字段：从下方短语表挑一条与该错误最对应的官方评分原话，一字不改地照抄，标明分项与档位；表里没有贴切的就省略 anchor 字段，不要自己编原话。gap：如果这段整体水平要上一个 0.5 分档，写 2-3 条最关键的改法，每条不超过 30 字、点名分项（如 TR/CC/LR/GRA）。每条标 tag，只能从这个集合选：搭配/中式/时态/单复数/冠词/介词/句式/用词/其他。

【官方评分原话短语表（引用时一字不改）】
${ANCHOR_TABLE_EN}

只输出 JSON，不要解释、不要 markdown 围栏：
{"overall":5.5,"breakdown":{"TR":5.5,"CC":6.0,"LR":5.5,"GRA":5.0},"reasons":{"TR":"","CC":"","LR":"","GRA":""},"grammar":[{"wrong":"","fix":"","why":"","tag":"搭配","anchor":{"dim":"TR","band":5,"quote":""}}],"good":["原句 —— 为什么好"],"gap":{"steps":["",""]},"fixes":[""]}
（小作文时 breakdown/reasons 的第一项 key 也用 "TR"，我知道它代表 TA。fixes 是"这段最优先改的 1-2 件事"，gap 是升级版，两者都要给。）` },
    { role:'user', content:
`模板分类：${s.tpl.category}
模板标题：${s.tpl.title}
模板骨架（不要评价它）：
${s.tpl.skeleton}

我填的内容（空位 → 我填的，只列填了的）：
${s.filled.join('\n') || '（全部留空）'}

我主动整框跳过、没填的空（这些不算错，文本里对应 ____，不要评价）：
${s.skipped.length ? s.skipped.map(p => '【' + p + '】').join('、') : '（无，都填了）'}

拼出来的完整文本（评这个，____ 是跳过的空，不算错）：
${s.text}` }
  ];

  try{
    /* WRT-JSONTRUNC-1 (10-27): the JSON for writing grading is much longer than elsewhere (overall+breakdown+reasons+grammar item by item
       +good+gap+dims four subitems); the default 4096 output window gets truncated on long essays → parse failure → the page falls back to "show original text".
       Precedent = common-ai.js:169 uses 8192 for the same parameter in material deep-dive. Apply it to all three writing_score calls together, for consistent criteria. */
    /* 🔴 WRT-JSONLOOSE-1 (10-27 deeper hardening after she reported "you fixed a bug into existence"):
       json_mode makes the server require response_format:{type:'json_object'} (supported in functions/api/ai.js:332, already used in three places in plans.js),
       suppressing malformed outputs like "first character is (" or "explanatory text around the JSON" at the source. */
    const content = await callRelay('writing_score', messages, 0.35, { max_tokens: 8192, json_mode: true });
    /* 🔴 Regression fix for 88659bd3: that commit accidentally replaced wtBandUp with wtValid, disabling the entire +0.5 uplift (she re-reported an empty score of 5/5/5/4.5 at 16:0x).
       Correct chain = structural validation first (incomplete objects never reach rendering) → then deterministic +0.5 (not dependent on the prompt). */
    /* WRT-TRUNC-1: after wtValid rejects incomplete objects, first try a truncation fallback — in her case the AI had already given 5.5 and most of the grammar points,
       and forcing a full "show original text" made her resubmit, which was not the result she wanted. If it can be rescued, render it; only degrade if it cannot. */
    let r = wtSalvageScore(aiJson(content), content);
    if(!r){
      box.innerHTML = '<div class="ts-sec"><h4>AI 原文（没按格式回）</h4><div style="white-space:pre-wrap;font-size:13.5px;line-height:1.8">' + escapeHtml(content) + '</div></div>';
      DATA.writingScores.push({ id: uid(), date: todayKey(), mode:'template', tplId: s.tpl.id, tplTitle: s.tpl.title, tplCat: s.tpl.category, essay: s.text, result: content, parsed:false });
      hubSave();
      return;
    }
    box.innerHTML = tplScoreHtml(r, isTask1);
    DATA.writingScores.push({ id: uid(), date: todayKey(), mode:'template', tplId: s.tpl.id, tplTitle: s.tpl.title, tplCat: s.tpl.category, essay: s.text, result: r, parsed:true });
    writeSyncMock(isTask1 ? '小作文' : '大作文', r);   // Plan 23: template scores also feed back into the dashboard
    hubSave();
    toast('评分完成');
  }catch(e){
    box.innerHTML = '<div class="ts-load">AI 调不通：' + escapeHtml(e.message) + '</div>';
  }finally{
    btn.disabled = false; btn.innerHTML = btnHtml;   // B2: restore SVG
    renderScoreHist();
  }
}

function tplScoreHtml(r, isTask1){
  const labels = {
    TR:  isTask1 ? 'TA 任务完成' : 'TR 任务回应',
    CC:  'CC 连贯衔接',
    LR:  'LR 词汇',
    GRA: 'GRA 语法'
  };
  const bd = r.breakdown || {};
  const rs = r.reasons || {};
  let html = '';
  html += '<div class="ts-top"><span class="ts-overall">' + escapeHtml(r.overall != null ? r.overall : '—') + '</span>' +
          '<span class="muted" style="font-size:13px">这段的水平折算总分（0-9）</span></div>';
  html += '<div class="ts-dims">';
  ['TR','CC','LR','GRA'].forEach(k => {
    html += '<div class="ts-dim"><div class="ts-dim-h"><b>' + escapeHtml(bd[k] != null ? bd[k] : '—') + '</b>' + labels[k] + '</div>' +
            (rs[k] ? '<div class="ts-dim-r">' + escapeHtml(rs[k]) + '</div>' : '') + '</div>';
  });
  html += '</div>';
  /* 10/2 fix: render the grammar block only for new records that actually went through a grammar check — records from before P1 have no grammar field,
     rendering it unconditionally would add a fabricated "no obvious grammar errors found" line to old records (no check was performed at the time).
     For new records, when the model returns an empty array, that line still displays normally (it is a real conclusion). */
  if(Array.isArray(r.grammar)) html += gramSectionHtml(r.grammar);
  html += goodHtml(r.good);
  const gapCard = gapHtml(r.gap, r.overall);
  if(gapCard){
    html += gapCard;
  } else {
    // Compatible fallback: if the AI gives no gap or it is an old record → keep the original "fix this first"
    const fixes = Array.isArray(r.fixes) ? r.fixes.filter(Boolean) : [];
    if(fixes.length){
      html += '<div class="ts-sec"><h4>最优先改这个</h4><div class="ts-fix">' + fixes.map(escapeHtml).join('<br>') + '</div></div>';
    }
  }
  return html;
}

/* Whole-essay score rendering (shared by scoreEssay and the whole-essay path in histDetailHtml) */
/* 10/8 evening she requested (modeled on Ai Tingxie): accordions for the four criteria that can be opened, with subitems per official scoring standard.
   Shared by two rendering paths: whole-essay scoring (essayScoreHtml) and exam submission (examStopAndScore).
   Old records without dims → return an empty string, both paths skip automatically. */
/* ===== 10/10 batch ③: unified rendering of scoring results (the "essay left / grading right" layout she approved) =====
   Shared by three paths: whole-essay scoring (scoreEssay→#scoreResultBody), past-exam submission (examStopAndScore→#examResult),
   record replay (openRecordExamView→#examResult).
   ⚠️ The exam full screen is already two columns (question/my essay left · scoring right), so those two paths only hook up:
     ① right column #examResult = srPanelHtml (right-column content only, no left column)
     ② left column #examEssayOrig = srAnnotate (original text with inline annotations)
   **None of the original blocks are deleted** (four-criterion accordion / examiner standard comparison / good sentences / distance to next band / long & complex sentences / improvement suggestions); only presentation and order are adjusted.
   Consistent industry practice (Aibingo original paper left / analysis right / iWrite four-dimensional star ratings / CSDN DeepSeek grading's inline location wrapping): see design/95. */

/* Inline annotations: grammar error spots → red wavy underline; good original sentences → green solid underline. Skip if not found (AI fragments may not match the original verbatim). */
function srAnnotate(essay, r){
  const src = String(essay || '');
  if(!src) return '';
  if(!r || typeof r !== 'object') return escapeHtml(src);
  const cand = [];
  (Array.isArray(r.grammar) ? r.grammar : []).forEach(g => {
    if(!g || !g.wrong) return;
    const tip = (g.fix ? '改成：' + g.fix : '') + (g.why ? ((g.fix ? ' ｜ ' : '') + g.why) : '');
    cand.push({ text: String(g.wrong), cls: 'mk-bad', tip: tip });
  });
  (Array.isArray(r.good) ? r.good : []).forEach(s => {
    const t = String(s || '').trim();
    const sent = t.split(/\s+——\s+|\s+--\s+/)[0].trim();   // "Original sentence —— why it is good"
    if(sent.length >= 8) cand.push({ text: sent, cls: 'mk-good', tip: t });
  });
  if(!cand.length) return escapeHtml(src);
  const hay = src.toLowerCase();
  const taken = [], hits = [];
  // Place longer strings first to avoid short strings taking overlapping ranges; for repeated occurrences of the same fragment, only the first is used
  cand.sort((a, b) => b.text.length - a.text.length).forEach(c => {
    const needle = c.text.toLowerCase();
    if(!needle) return;
    let from = 0, idx = -1;
    while((idx = hay.indexOf(needle, from)) >= 0){
      const end = idx + needle.length;
      if(!taken.some(p => idx < p[1] && end > p[0])){ taken.push([idx, end]); hits.push({ from: idx, to: end, cls: c.cls, tip: c.tip }); break; }
      from = idx + 1;
    }
  });
  if(!hits.length) return escapeHtml(src);
  hits.sort((a, b) => a.from - b.from);
  let out = '', pos = 0;
  hits.forEach(h => {
    /* B-1c small step 1 (P0 bug③ fallback): the ::after hint is hidden on mobile (≤640px),
       add title + aria-label — long-press/screen reader still conveys what the marker means.
       (Desktop hover still uses ::after; the two coexist without conflict.) */
    out += escapeHtml(src.slice(pos, h.from))
         + '<mark class="mk ' + h.cls + '" data-tip="' + escapeHtml(h.tip) + '"'
         + ' title="' + escapeHtml(h.tip) + '" aria-label="' + escapeHtml(h.tip) + '">'
         + escapeHtml(src.slice(h.from, h.to)) + '</mark>';
    pos = h.to;
  });
  return out + escapeHtml(src.slice(pos));
}

/* Sentence-by-sentence revision: original (struck through) → changed to → reason (+ tag + locate in original). Data source = r.grammar (same source as the old "Grammar/expression issues", only the presentation changed). */
function srFixList(gram){
  const g = (Array.isArray(gram) ? gram : []).filter(x => x && (x.wrong || x.fix));
  if(!g.length) return '';
  let h = '<div class="sr-sec"><h2>逐句修改建议（' + g.length + ' 条）</h2>';
  g.forEach(item => {
    h += '<div class="fx">';
    if(item.wrong) h += '<div class="fx-row fx-old"><span class="fx-k">原文</span><s>' + escapeHtml(item.wrong) + '</s></div>';
    if(item.fix)   h += '<div class="fx-row fx-new"><span class="fx-k">改成</span><b>' + escapeHtml(item.fix) + '</b></div>';
    if(item.why)   h += '<div class="fx-why">' + (item.tag ? '<span class="fx-tag">' + escapeHtml(item.tag) + '</span>' : '') + escapeHtml(item.why) + '</div>';
    h += '<div class="fx-foot"><button class="ts-loc" type="button">📍 定位原文</button></div>';
    h += anchorHtml(item.anchor);
    h += '</div>';
  });
  return h + '</div>';
}

/* Four-score grid */
function srDimsGrid(r, isTask1){
  const bd = (r && r.breakdown) || {};
  const N = { TR: (isTask1 ? '任务完成' : '任务回应'), CC: '连贯衔接', LR: '词汇', GRA: '语法' };
  const keys = ['TR', 'CC', 'LR', 'GRA'].filter(k => bd[k] != null);
  if(!keys.length) return '';
  let h = '<div class="sr-grid">';
  keys.forEach(k => {
    h += '<div class="sr-g"><b>' + escapeHtml(String(bd[k])) + '</b><span>' + escapeHtml(N[k]) + '</span><i>' + (k === 'TR' && isTask1 ? 'TA' : k) + '</i></div>';
  });
  return h + '</div>';
}

/* Relevance bar (only appears when there is a question; old records without the field skip automatically) */
function srTopicHtml(r){
  const t = r && r.topicJudge;
  if(!t || !t.verdict) return '';
  const v = String(t.verdict);
  const cls = v === '切题' ? '' : (v === '偏题' ? ' bad' : ' warn');
  return '<div class="sr-topic' + cls + '"><b>切题度：' + escapeHtml(v) + '</b>'
    + (t.reason ? '<p>' + escapeHtml(t.reason) + '</p>' : '')
    + (Array.isArray(t.approach) && t.approach.length
        ? '<p class="sr-topic-ap"><b>这道题可以怎么讲：</b></p><ul>' + t.approach.map(x => '<li>' + escapeHtml(x) + '</li>').join('') + '</ul>'
        : '')
    + '</div>';
}

/* Long / complex sentence analysis */
function srLongHtml(ls){
  const a = (Array.isArray(ls) ? ls : []).filter(Boolean);
  if(!a.length) return '';
  let h = '<div class="sr-sec"><h2>长 / 复杂句分析</h2>';
  a.forEach((x, i) => {
    h += '<div class="fx"><div class="fx-row"><span class="fx-k">第 ' + (i + 1) + ' 句</span><span>' + escapeHtml(x.sentence || '') + '</span></div>'
       + '<div class="fx-why">' + (x.wordCount != null ? '<span class="fx-tag">' + escapeHtml(String(x.wordCount)) + ' 词</span>' : '') + escapeHtml(x.suggestion || '') + '</div></div>';
  });
  return h + '</div>';
}

/* Improvement suggestions */
function srSuggestHtml(sug){
  const a = (Array.isArray(sug) ? sug : []).filter(Boolean);
  if(!a.length) return '';
  return '<div class="sr-sec"><h2>改进建议</h2><ul class="sr-ul">' + a.map(s => '<li>' + escapeHtml(s) + '</li>').join('') + '</ul></div>';
}

/* Right column: scores + grading (shared by three paths). When opts.overall=false, the overall-score bar is not output (in the two-column layout the overall score is in the left column header). */
function srPanelHtml(r, isTask1, opts){
  if(!r || typeof r !== 'object') return '';
  const showOverall = !(opts && opts.overall === false);
  let h = '';
  if(showOverall){
    h += '<div class="sr-scorehead"><span class="sr-overall">' + escapeHtml(r.overall != null ? r.overall : '—') + '</span><span class="sr-overall-u">预估总分</span></div>';
  }
  h += srDimsGrid(r, isTask1);
  h += srTopicHtml(r);
  h += dimsAccordionHtml(r, isTask1);
  h += srFixList(r.grammar);
  if(Array.isArray(r.grammar) && !r.grammar.filter(x => x && (x.wrong || x.fix)).length){
    h += '<div class="sr-sec"><h2>逐句修改建议</h2><p class="muted" style="font-size:13px;margin:0">没挑出明显的语法或表达问题。</p></div>';
  }
  const anchors = (Array.isArray(r.anchors) ? r.anchors : []).map(anchorHtml).filter(Boolean);
  if(anchors.length) h += '<div class="sr-sec"><h2>考官评分标准对照</h2>' + anchors.join('') + '</div>';
  h += goodHtml(r.good);
  h += gapHtml(r.gap, r.overall);
  h += srLongHtml(r.longSentences);
  h += srSuggestHtml(r.suggestions);
  return h;
}

/* Two-column whole essay: essay on the left (with inline annotations) / grading on the right. For containers without a built-in left/right structure (the scoring panel #scoreResultBody). */
function srResultHtml(essay, r, isTask1){
  const wc = wtCountWords(essay || '');
  const ov = (r && r.overall != null) ? String(r.overall) : '—';
  return '<div class="sr-wrap">'
    + '<section class="sr-left">'
    +   '<div class="sr-left-h">My response</div>'
    +   '<article class="sr-essay">' + srAnnotate(essay, r) + '</article>'
    +   '<div class="sr-legend"><span><i class="sw bad"></i>表达问题</span><span><i class="sw good"></i>好句</span></div>'
    + '</section>'
    + '<section class="sr-right">'
    +   '<div class="sr-scorehead"><span class="sr-overall">' + escapeHtml(ov) + '</span><span class="sr-overall-u">预估总分</span>'
    +     '<span class="sr-head-meta">' + (isTask1 ? '小作文 Task 1' : '大作文 Task 2') + ' · ' + wc + ' 词</span></div>'
    +   srPanelHtml(r, isTask1, { overall: false })
    + '</section>'
    + '</div>';
}

function dimsAccordionHtml(r, isTask1){
  if(!r || !r.dims || typeof r.dims !== 'object') return '';
  const DIMN = { TR: (isTask1 ? '任务完成度 TA' : '任务回应 TR'), CC: '连贯与衔接 CC', LR: '词汇丰富度 LR', GRA: '语法多样性与准确性 GRA' };
  let rows = '';
  ['TR','CC','LR','GRA'].forEach(k => {
    const d = r.dims[k]; if(!d) return;
    const band = (r.breakdown && r.breakdown[k] != null) ? r.breakdown[k] : '';
    const items = Array.isArray(d.items) ? d.items : [];
    rows += '<details class="sc-dim">'
      + '<summary><span class="sc-dim-name">' + escapeHtml(DIMN[k]) + '</span>'
      +   '<b class="sc-dim-band">' + escapeHtml(String(band)) + '</b><span class="sc-dim-caret">▾</span></summary>'
      + '<div class="sc-dim-body">' + (items.length ? items.map(it =>
            '<div class="sc-dim-item"><b>' + escapeHtml(String(it && it.band != null ? it.band : '')) + '</b>'
            + '<div><div class="sc-dim-item-name">' + escapeHtml((it && it.name) || '') + '</div>'
            + (((it && it.note) ? '<div class="sc-dim-item-note">' + escapeHtml(it.note) + '</div>' : '')) + '</div></div>').join('')
          : '<p class="muted" style="margin:0;font-size:13px">（本条记录没有分项明细）</p>') + '</div></details>';
  });
  return rows ? '<div class="score-section"><h4>评分详情（点开每个维度看分项）</h4>' + rows + '</div>' : '';
}

/* 10/10 batch ③: the content in the right column of full-essay scoring now uniformly goes through srPanelHtml.
   Keep this function name (backward compatibility) — the three call sites histDetailHtml / scoreEssay / openRecordExamView are upgraded automatically.
   The old implementation (overall score bar + inline task-relevance block + four score-breakdown items + accordion + anchors + good + gap + grammar card + complex sentences + suggestions)
   has had all of its content merged into srPanelHtml; only the presentation and ordering were rearranged to match the mockup she approved. */
function essayScoreHtml(r, isTask1){ return srPanelHtml(r, isTask1); }

/* ===== Scoring records (A1) ===== */
/* ⚠️ Self-caught on the evening of 10/8: _histList was originally declared here, but renderScoreHist in the ready chain (line 189) and
   switchWriteTab (line 38) both call it earlier → another TDZ (of the same kind as the one I fixed tonight).
   It has been moved up to the module area at the top of the file (before ready). */
function renderScoreHist(){
  const box = $('#scoreHistList');
  if(!box) return;
  const sumBox = document.getElementById('scoreHistSummary');
  if(sumBox) sumBox.innerHTML = histSummaryHtml();
  const list = (DATA.writingScores || []).slice().reverse().slice(0, 20);
  if(!list.length){ box.innerHTML = '<div class="hist-empty">还没有评分记录，去上面评一篇吧。</div>'; return; }
  _histList = list;   // When a row is clicked, retrieve the original record by index (already reversed)
  box.innerHTML = list.map((rec, i) => {
    const modeTag = rec.mode === 'template' ? '模板评分' : (rec.mode === 'exam' ? '真题模考' : '整篇评分');
    /* Evening of 10/8, she requested: use **a few words on the bar to summarize what the question is about** (the AI brief field);
       old records have no brief → fallback: for self-practice use the prompt text, for real exam questions use the #ID, for templates use the template name. */
    const brief = (() => {
      const b = rec.result && rec.result.brief;
      if(b) return String(b);
      if(rec.mode === 'template') return rec.tplTitle || '模板';
      const q = rec.topic || '';
      if(q) return q.length > 16 ? q.slice(0, 16) + '…' : q;
      if(rec.examNo) return '真题 #' + rec.examNo;
      return rec.type || '整篇';
    })();
    const tip = rec.topic || brief;
    const overall = (!rec.parsed || !rec.result || rec.result.overall == null) ? '未解析' : rec.result.overall;
    return '<div class="hist-row" data-idx="' + i + '" title="' + escapeHtml(tip) + '">'
      + '<div class="hist-h">'
      +   '<span class="hist-date">' + escapeHtml(rec.date || '') + '</span>'
      +   '<span class="hist-tag">' + modeTag + '</span>'
      +   '<span class="hist-title">' + escapeHtml(brief) + '</span>'
      +   '<span class="hist-score">' + escapeHtml(String(overall)) + '</span>'
      +   '<span class="hist-caret">›</span>'
      + '</div>'
      + '</div>';
  }).join('');
  /* Evening of 10/8, she requested: no expand/collapse; one click should go straight to the full-screen view of 'question + my essay on the left / scoring on the right' */
  box.querySelectorAll('.hist-row').forEach(row => {
    row.addEventListener('click', () => {
      const i = Number(row.dataset.idx);
      const rec = _histList[i];
      if(rec) openRecordExamView(rec);
    });
  });
}

function histDetailHtml(rec){
  const r = rec.result;
  if(!rec.parsed || !r || typeof r === 'string'){
    const raw = typeof r === 'string' ? r : JSON.stringify(r, null, 2);
    return '<pre style="white-space:pre-wrap;font-size:12.5px;line-height:1.7;margin:0">' + escapeHtml(raw) + '</pre>';
  }
  // Template scoring → reuse tplScoreHtml
  if(rec.mode === 'template'){
    // Fix (d prefix heuristic): originally used a regex on tplTitle matching the Chinese word for 'short essay' to detect Task1, but the default template title is 'dynamic chart (line/bar with years)'
    // Titles like this do not contain the Chinese word for 'short essay' → when history records are re-rendered, Task1 templates are mislabeled as TR (Task Response).
    // Prefer the category persisted at scoring time (same criterion as scoreTemplate); for old records without tplCat, fall back to prefix matching.
    const cat = rec.tplCat || rec.tplTitle || '';
    const isTask1 = /^(动态图|静态图|地图题|流程图)/.test(cat) || /小作文/.test(rec.tplTitle || '');
    return tplScoreHtml(r, isTask1);
  }
  // Full-essay scoring → shared rendering (includes examiner anchors / positive feedback / gap cards)
  return essayScoreHtml(r, rec.type === '小作文');
}

function copyFilled(){
  const s = filledState();
  if(!s.text){ toast('还没内容'); return; }
  const done = () => toast('已复制填好的内容');
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(s.text).then(done).catch(() => fallbackCopy(s.text, done));
  } else fallbackCopy(s.text, done);
}
function fallbackCopy(text, cb){
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
  document.body.appendChild(ta); ta.select();
  try{ document.execCommand('copy'); cb(); }catch(e){ toast('复制失败，手动选中吧'); }
  document.body.removeChild(ta);
}

function addTpl(){
  const cat = $('#a_cat').value;
  const title = $('#a_title').value.trim();
  const skeleton = $('#a_skeleton').value.trim();
  if(!title || !skeleton){ toast('请填标题和骨架'); return; }
  DATA.writing.push({ id: uid(), category: cat, title, skeleton, tips: $('#a_tips').value.trim() });
  hubSave();
  // Fix on 9/16: the form was not cleared after saving (addPhrase does clear it; this was an omission) → when 'Add template' is clicked again
  // The previous title/skeleton/prompt was still sitting in the input fields; adding several in a row would save the old skeleton as a new template, creating duplicates.
  $('#a_title').value = '';
  $('#a_skeleton').value = '';
  $('#a_tips').value = '';
  curCat = cat;
  $('#addCard').hidden = true; $('#listCard').hidden = false;
  renderCats(); renderList();
  toast('已添加模板');
}

function delTpl(){
  if(!curId) return;
  if(!confirm('确定删除这个模板？')) return;
  DATA.writing = DATA.writing.filter(x => x.id !== curId);
  DATA.deletedIds = DATA.deletedIds || [];
  if(curId != null && !DATA.deletedIds.includes(curId)) DATA.deletedIds.push(curId);
  hubSave();
  $('#detailCard').hidden = true; $('#listCard').hidden = false;
  document.querySelector('.write-layout')?.classList.remove('detail-open');
  curId = null;
  renderCats(); renderList();
  toast('已删除');
}

/* ===== Inline template dictation (self-contained implementation, does not depend on dictation.js) =====
   Use the template skeleton as the dictation source, reusing common.js's callRelay + aiJson for AI grading.
   Convert full-width-bracketed fill-in placeholders in the skeleton to ____ first; on submission, leaving the whole blank empty is not counted as an error. */
function wtSplitSentences(text){
  return (text || '').split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
}
function wtComputeWeak(sourceId){
  const map = {};
  (DATA.dictationLogs || []).forEach(l => {
    if(l.sourceId !== sourceId || !Array.isArray(l.mistakes)) return;
    l.mistakes.forEach(m => { const k = String(m.loc); if(k && k !== '0') map[k] = (map[k] || 0) + 1; });
  });
  return map;
}

// Normalize text into a sequence of lowercase English words only (only English words count; punctuation/underscores/hyphens/symbols are all ignored)
function wtNormalizeWords(text){
  return (text || '').toLowerCase()
    .replace(/[^a-z\s]/g, ' ')   // Replace all non-letter characters with spaces
    .replace(/\s+/g, ' ').trim()
    .split(' ').filter(Boolean);
}

// Fallback filter for false positives the AI may still return: fill-in-blank differences, no difference after normalization, AI-invented diffs
function wtFilterMistakes(ms, sourceText){
  return (ms || []).filter(m => {
    const w = String(m.wrong || '');
    const r = String(m.right || '');
    // 1. Template fill-in-slot difference: right contains ____ but wrong does not — just an omitted or extra fill-in slot
    if(r.includes('____') && !w.includes('____')) return false;
    // 2. Word sequences are identical after normalization → ignore (case/space/punctuation/missing hyphen, etc.)
    if(wtNormalizeWords(w).join(' ') === wtNormalizeWords(r).join(' ')) return false;
    // 3. wrong is an AI-invented diff (contains an arrow)
    if(w.includes('→')) return false;
    // 4. The user side has no substantive English content and that position in the original sentence contains a skippable fragment (fill-in slot/parentheses/bracketed placeholder), not counted as an error
    if(sourceText){
      const wWords = wtNormalizeWords(w);
      if(!wWords.length){
        const sents = wtSplitSentences(sourceText);
        const idx = Number(m.loc || '0') - 1;
        if(idx >= 0 && idx < sents.length){
          const src = sents[idx];
          if(/____|[（(].*?[）)]|【.*?】/.test(src)) return false;
        }
      }
    }
    return true;
  });
}

let wtDictCurrent = null;   // Current dictation source {id,title,text}
let wtDictSentences = [];   // Array of sentences after splitting the current source (1-based, matching the numbering in the checkbox area)
let wtDictWeak = {};        // Current source loc -> historical error count

// ---- Template dictation draft (transient localStorage, resumable after switching away/refresh; not in cloud sync)----
/* Fix (f/b): when writing.js is re-evaluated by soft navigation, this var statement resets the debounce handle to null and the old setTimeout is left uncleaned —
   saveWtDictDraft in the old eval closure still fires as usual, while #wtDictInput may already have been destroyed by the page switch → callback crash.
   Clear the old handle before redeclaring; add a missing-element guard inside collectWtDictDraft. */
if(window.wtDictDraftTimer){ clearTimeout(window.wtDictDraftTimer); }
var wtDictDraftTimer = null;
function wtDictDraftKey(id){ return 'ielts_wt_dict_draft_' + id; }
function loadWtDictDraft(id){
  try{
    const raw = localStorage.getItem(wtDictDraftKey(id));
    if(!raw) return null;
    const d = JSON.parse(raw);
    if(!d || (!d.text && !(d.checked && d.checked.length) && !d.result)) return null;
    return d;
  }catch(e){ return null; }
}
function collectWtDictDraft(){
  if(!wtDictCurrent) return null;
  // Fix (h, empty-data degradation): the debounce timer callback may fire after the page has already switched, and #wtDictInput/#wtDictResult may no longer exist
  const inpEl = $('#wtDictInput');
  const resEl = $('#wtDictResult');
  if(!inpEl || !resEl) return null;
  const text = inpEl.value || '';
  const checked = [];
  document.querySelectorAll('.wt-dict-sent-chk').forEach(c => { if(c.checked) checked.push(Number(c.dataset.idx)); });
  const resultHtml = resEl.hidden ? '' : resEl.innerHTML;
  const hasText = text.trim().length > 0;
  const hasPick = checked.length > 0 && checked.length !== wtDictSentences.length; // Only save the checkbox selection when it is not the 'select all default' (select all = no information)
  if(!hasText && !hasPick && !resultHtml) return null;
  return { text, checked: hasPick ? checked : [], result: resultHtml, ts: Date.now() };
}
function saveWtDictDraft(){
  if(!wtDictCurrent) return;
  const d = collectWtDictDraft();
  if(!d){ try{ localStorage.removeItem(wtDictDraftKey(wtDictCurrent.id)); }catch(e){} return; }
  try{ localStorage.setItem(wtDictDraftKey(wtDictCurrent.id), JSON.stringify(d)); }catch(e){}
}
function scheduleWtDictDraftSave(){
  if(wtDictDraftTimer) clearTimeout(wtDictDraftTimer);
  wtDictDraftTimer = setTimeout(saveWtDictDraft, 400);
}
function clearWtDictDraft(id){
  try{ localStorage.removeItem(wtDictDraftKey(id)); }catch(e){}
  const note = $('#wtDictDraftNote'); if(note) note.hidden = true;
}
function wtAgoText(ts){
  const diff = Date.now() - (ts || 0);
  const m = Math.floor(diff / 60000);
  if(m < 1) return '刚刚';
  if(m < 60) return m + ' 分钟前';
  const h = Math.floor(m / 60);
  if(h < 24) return h + ' 小时前';
  return Math.floor(h / 24) + ' 天前';
}
function showWtDictDraftNote(ts){
  const note = $('#wtDictDraftNote');
  if(!note) return;
  note.hidden = false;
  const ago = $('#wtDictDraftNoteAgo'); if(ago) ago.textContent = wtAgoText(ts);
}

// Update the selected-sentence count in the collapse header of 'Sentences to dictate' in real time
function updateWtSentCount(){
  const el = $('#wtDictSentCount');
  if(!el) return;
  let n = 0;
  document.querySelectorAll('.wt-dict-sent-chk').forEach(c => { if(c.checked) n++; });
  el.textContent = n;
}

// Peek at the original text: show only the sentences currently checked for dictation (in original order); do not show unchecked sentences
function renderWtSrcView(){
  const box = $('#wtDictSrc');
  if(!box || !wtDictSentences.length) return;
  const checked = new Set();
  document.querySelectorAll('.wt-dict-sent-chk').forEach(c => { if(c.checked) checked.add(Number(c.dataset.idx)); });
  const kept = wtDictSentences
    .map((t, i) => ({ n: i + 1, t }))
    .filter(o => checked.has(o.n))
    .map(o => o.n + '. ' + o.t);
  box.textContent = kept.length ? kept.join('\n\n') : '（本次没有勾选要默写的句子）';
}

function openTplDict(tplId){
  const t = DATA.writing.find(x => x.id === tplId);
  if(!t) return;
  // Skeleton → plain dictation text: replace each full-width-bracketed placeholder slot with ____ so leaving the whole blank empty is not counted as an error
  const plain = (t.skeleton || '').replace(/【[^】]*】/g, '____');
  wtDictCurrent = { id: 'tpl_' + t.id, title: cleanCatName(t.title) + '（模板默写）', text: plain };
  wtDictSentences = wtSplitSentences(plain);   // Split by sentence for use by the checkbox area and submission filtering

  switchWriteTab('dictation');   // Switch to the dictation panel

  $('#wtDictTitle').textContent = wtDictCurrent.title;
  renderWtSrcView();          // Preset the original text to the checked sentences (hidden by default; click 'Peek at original' to expand)
  $('#wtDictSrc').hidden = true;
  $('#wtDictPeek').setAttribute('aria-expanded', 'false');
  $('#wtDictInput').value = '';
  $('#wtDictResult').hidden = true;
  $('#wtDictResult').innerHTML = '';

  // Historically frequent errors (loc -> count), used to mark 'frequent-error sentences' in the checkbox area and to auto-prioritize the 'Redictate error sentences' toggle
  const weak = wtComputeWeak(wtDictCurrent.id);
  wtDictWeak = weak;

  // Sentence checkbox area: all checked by default (= dictate all this time); frequent-error sentences are marked with ★
  const pick = $('#wtDictSentPick');
  if(pick){
    if(!wtDictSentences.length){
      pick.innerHTML = '<span class="muted">本模板无法按句拆分，将整篇默写。</span>';
    } else {
      pick.innerHTML = '<div style="margin-bottom:6px;font-weight:600">选择本次要默写的句子（默认全选）：</div>'
        + wtDictSentences.map((s, i) => {
            const n = i + 1;
            const w = weak[n] || 0;
            const tag = w > 0 ? ' <span class="dict-weak-tag" title="历史错 ' + w + ' 次">★常错×' + w + '</span>' : '';
            const prev = s.length > 22 ? s.slice(0, 22) + '…' : s;
            return '<label class="dict-sent-item" style="display:block;margin:3px 0;cursor:pointer">'
              + '<input type="checkbox" class="wt-dict-sent-chk" data-idx="' + n + '" checked> 第' + n + '句：' + escapeHtml(prev) + tag
              + '</label>';
          }).join('');
    }
    // Checkbox changes update the collapse header count in real time
    pick.querySelectorAll('.wt-dict-sent-chk').forEach(c => { c.addEventListener('change', updateWtSentCount); });
  }
  updateWtSentCount();   // Initially all checked → show the total sentence count

  // Draft restore: if there was an unfinished dictation before the last switch-away/refresh, restore the checked sentences + input + graded result
  const draft = loadWtDictDraft(wtDictCurrent.id);
  if(draft){
    if(draft.checked && draft.checked.length){
      pick.querySelectorAll('.wt-dict-sent-chk').forEach(c => {
        c.checked = draft.checked.indexOf(Number(c.dataset.idx)) >= 0;
      });
      updateWtSentCount();
      renderWtSrcView();
    }
    if(draft.text){ $('#wtDictInput').value = draft.text; }
    if(draft.result){
      const box = $('#wtDictResult');
      box.hidden = false; box.innerHTML = draft.result;
    }
    showWtDictDraftNote(draft.ts);
  }

  // Input and checkbox changes → debounced draft save (resumable after switching away/refresh)
  // Fix on 9/16: #wtDictInput is persistent DOM; originally addEventListener was attached once every time dictation was entered
  // (measured: entering 3 times = 3 input listeners). All these listeners point to the same debounce handle and clearTimeout each other,
  // only one write actually lands and there is no visible consequence, but the closures keep accumulating. Add a one-time flag and bind only on the first entry.
  const dictInp = $('#wtDictInput');
  if(dictInp && !dictInp.dataset.dictBound){
    dictInp.dataset.dictBound = '1';
    dictInp.addEventListener('input', scheduleWtDictDraftSave);
  }
  pick.querySelectorAll('.wt-dict-sent-chk').forEach(c => { c.addEventListener('change', scheduleWtDictDraftSave); });

  // 'Redictate error sentences' toggle: when enabled, automatically check only frequent-error sentences (uncheck the rest), implementing 're-dictate previously missed sentences before each session'
  const redo = $('#wtDictRedoWrong');
  if(redo){
    redo.onchange = () => {
      const only = redo.checked;
      pick.querySelectorAll('.wt-dict-sent-chk').forEach(c => {
        const n = Number(c.dataset.idx);
        const isWeak = (wtDictWeak[n] || 0) > 0;
        c.checked = only ? isWeak : true;   // On = check only frequent-error sentences; off = restore all checked
      });
      if(!$('#wtDictSrc').hidden) renderWtSrcView();   // If the original text is already expanded, refresh it in sync with the checked sentences
      updateWtSentCount();   // The checked count changed → update the collapse header
      toast(only ? '已自动勾选常错句，本次只重默错过的句子' : '已恢复全选');
    };
  }
  // Peek at original text: expand/collapse (fold) — show only the sentences checked for this dictation, not all of them
  const peek = $('#wtDictPeek');
  if(peek){
    peek.onclick = () => {
      const hidden = $('#wtDictSrc').hidden;
      if(hidden) renderWtSrcView();          // Refresh the content according to the current checkbox selection before expanding
      $('#wtDictSrc').hidden = !hidden;
      peek.setAttribute('aria-expanded', String(hidden));
      const p0Ic = peek.querySelector('svg.p0-ic');
      peek.innerHTML = (p0Ic ? p0Ic.outerHTML : '') + (hidden ? ' 收起原文' : ' 偷看原文');
    };
  }

  // Historical tips
  const logs = (DATA.dictationLogs || []).filter(l => l.sourceId === wtDictCurrent.id);
  const times = logs.length;
  const totalMistakes = logs.reduce((a, l) => a + (Array.isArray(l.mistakes) ? l.mistakes.length : 0), 0);
  $('#wtDictHint').textContent = '已默 ' + times + ' 次 · 历史错 ' + totalMistakes + ' 处';

  toast('已进入模板默写：' + cleanCatName(t.title) + '。骨架里的填空位整框留空不算错。');
}

async function submitWtDict(){
  if(!wtDictCurrent) return;
  const userText = $('#wtDictInput').value.trim();
  if(!userText){ toast('先把整段默出来再提交'); return; }

  const btn = $('#wtDictSubmit');
  btn.disabled = true; btn.textContent = '核对中…';
  const box = $('#wtDictResult');
  box.hidden = false;
  box.innerHTML = '<div class="ts-load">AI 正在逐句比对你的默写，十几秒…</div>';

  // Take only the sentences the user checked for dictation (positive selection); number them consecutively 1..N in check order, matching the student's dictation line order one-to-one and eliminating loc misalignment
  const checked = [];
  document.querySelectorAll('.wt-dict-sent-chk').forEach(c => { if(c.checked) checked.push(Number(c.dataset.idx)); });
  if(!checked.length && wtDictSentences.length){
    toast('请至少勾选一句要默写的句子');
    btn.disabled = false; btn.textContent = '提交核对';
    return;
  }
  // picked: [{orig: original sentence number, text}] in the original check order; consecutive number k=1..N corresponds to the student's k-th dictation line
  const picked = wtDictSentences
    .map((t, i) => ({ orig: i + 1, text: t }))
    .filter(o => checked.includes(o.orig));
  const srcNumbered = picked.map((o, k) => (k + 1) + '. ' + o.text).join('\n');
  // origByK: consecutive number k+1 -> original sentence number, used to map the loc returned by the AI back to the original template sentence for weakHistory
  const origByK = {};
  picked.forEach((o, k) => { origByK[k + 1] = o.orig; });
  const weakBefore = wtComputeWeak(wtDictCurrent.id);

  const messages = [
    { role:'system', content:
`你是雅思写作默写陪练。给定「标准原文（已按句编号）」和「学生默写」，找出英文单词层面的差异。
【预处理规则】比对前，请在心里对「标准原文」和「学生默写」统一做如下标准化：
1. 只保留英文字母和空格；删除所有标点、下划线、横线、连字符、数字、中文、括号、【】、() 等符号。
2. 全部转小写。
3. 连续空格合并为单空格；首尾空格去掉。
4. 原文中的 ____（连续下划线）是模板骨架的「填空位」，不是需要默写的英文单词，标准化时直接删除。学生没写这个填空位不算错。
5. 学生输入里的占位符 -- — ___ 【】 () 等也直接删除。

比对只基于标准化后的纯英文单词序列：单词顺序一致、拼写一致即为正确。标点和各种符号差异一律不算错。
对齐规则（关键）：下方「标准原文」已按勾选顺序连续编号为 1、2、3…；「学生默写」请按行拆分，第 k 行对应标准原文第 k 句（即学生默写第 1 行对标准第 1 句，第 2 行对标准第 2 句，依此类推）。不要跨行对齐，不要因为某行多写/少写就整体错位。
铁律：
1. loc 使用下方「标准原文」给出的连续编号（如 "2" 表示第 2 句）；无法归到某句用 "0"。
2. 未被跳过的句子定位差异，type 分：漏写 / 错词 / 拼写 / 语法 / 语序。
3. 拼写错误在 type 标"拼写"，在清单里附带即可，不要像语法错那样在正文重点标红。
4. 连字符豁免：标准原文里带连字符的词（如 short-lived），学生默写若只是少了横杠写成 short lived、或连写成 shortlived、或换成空格，这属于语音输入常见现象，【不算错】。词义与单词组成一致即可视为正确；只有换成完全不同的词才判错。
5. wrong 字段必须是学生原始输入里真实存在的连续英文片段，漏写则空字符串。严禁返回 AI 自己生成的带横线、箭头或合并符号的 diff。
6. 返回严格 JSON：
{"overall":"一句话总体反馈","mistakes":[{"loc":"3","wrong":"学生写法(漏写则空字符串)","right":"正确写法","type":"漏写|错词|拼写|语法|语序","note":"一句说明"}],"weakHistory":[{"loc":"3","times":历史出错次数}]}
only JSON，无解释无围栏。` },
    { role:'user', content:
`标准原文（句编号请沿用）：
${srcNumbered}

学生默写：
${userText}

历史常错统计（loc -> 历史出错次数）：
${JSON.stringify(weakBefore)}` }
  ];

  try{
    const content = await callRelay('dictation_check', messages, 0.4);
    const r = aiJson(content);
    if(!r){
      box.innerHTML = '<div class="ts-sec"><h4>AI 原文（没按格式回）</h4><div style="white-space:pre-wrap;font-size:13.5px;line-height:1.8">' + escapeHtml(content) + '</div></div>';
      return;
    }
    const rawMistakes = Array.isArray(r.mistakes) ? r.mistakes : [];
    // Filter out exemptions the AI may still return: case/space/punctuation/missing hyphen/unfilled blank slot, etc., are not counted as errors
    const pickedSource = picked.map(o => o.text).join('\n');
    const mistakes = wtFilterMistakes(rawMistakes, pickedSource);
    const overall = mistakes.length === 0 ? '太棒了！英文单词序列与原文一致，没有实质差异。' : (r.overall || '核对完成。');
    let html = '<div class="ts-sec"><h4>总体反馈</h4><div style="line-height:1.8">' + escapeHtml(overall) + '</div></div>';
    if(mistakes.length){
      html += '<div class="ts-sec"><h4>差异明细（' + mistakes.length + ' 处）</h4><div style="display:flex;flex-direction:column;gap:8px;margin-top:6px">';
      mistakes.forEach(m => {
        const loc = m.loc || '0';
        const origLoc = origByK[Number(loc)] || Number(loc);   // Consecutive number -> original template sentence number
        const wrong = m.wrong ? escapeHtml(m.wrong) : '<span class="muted">（漏写）</span>';
        const right = m.right ? escapeHtml(m.right) : '';
        html += '<div class="ts-fix" style="padding:8px 10px;border:1px solid var(--line);border-radius:8px">'
          + '<b>第' + origLoc + '句</b> · ' + escapeHtml(m.type || '差异') + '：你写 <code>' + wrong + '</code> → 应为 <code>' + right + '</code>'
          + (m.note ? '<div class="muted" style="font-size:12.5px;margin-top:4px">' + escapeHtml(m.note) + '</div>' : '')
          + '</div>';
      });
      html += '</div></div>';
    } else {
      html += '<div class="ts-fix">✅ 没有实质差异，默写得很准。</div>';
    }
    box.innerHTML = html;

    // Record to dictationLogs: map the filtered consecutive loc back to the original template sentence number to keep frequent-error stats accurate
    const mappedMistakes = mistakes.map(m => {
      const k = Number(m.loc);
      return Object.assign({}, m, { loc: String(origByK[k] != null ? origByK[k] : (m.loc || '0')) });
    });
    DATA.dictationLogs = DATA.dictationLogs || [];
    DATA.dictationLogs.push({ sourceId: wtDictCurrent.id, title: wtDictCurrent.title, date: todayKey(), mistakes: mappedMistakes });
    hubSave();
    clearWtDictDraft(wtDictCurrent.id);   // Submission succeeded → this dictation session is complete; clear the draft
  }catch(e){
    box.innerHTML = '<div class="ts-load">AI 调不通：' + escapeHtml(e.message) + '</div>';
  }finally{
    btn.disabled = false; btn.textContent = '提交核对';
  }
}

/* ===== Universal phrase bank (table: English | Chinese/example sentence | actions) ===== */
function renderBank(){
  const filter = $('#bankFilter').value;
  let list = DATA.writingPhrases.filter(p => filter === 'all' || p.type === filter);
  if(bankSearch){ list = list.filter(p => ((p.en||'')+' '+(p.cn||'')+' '+(p.tag||'')+' '+(p.example||'')).toLowerCase().indexOf(bankSearch) !== -1); }
  const box = $('#bankList');
  if(!list.length){ box.innerHTML = '<div class="muted">' + (DATA.writingPhrases.length ? '没有匹配“'+escapeHtml(bankSearch)+'”的语料。' : '还没有语料。点「+ 新增语料」添加，或先用默认起步语料。') + '</div>'; return; }
  const rows = list.map(p => {
    const ex = p.example ? '<div class="bank-ex">例：' + escapeHtml(p.example) + '</div>' : '';
    const cn = p.cn ? '<div class="bank-detail">' + escapeHtml(p.cn) + '</div>' : '';
    const tag = p.tag ? '<span class="bank-tag">' + escapeHtml(p.tag) + '</span>' : '';
    return '<tr data-id="' + escapeHtml(p.id) + '">'
      + '<td class="bank-td-en">' + escapeHtml(p.en) + ' ' + tag + '</td>'
      + '<td class="bank-td-cn">' + (cn || '') + (ex || '') + '</td>'
      + '<td class="bank-td-actions"><button class="bank-del" type="button">删除</button></td>'
      + '</tr>';
  }).join('');
  box.innerHTML = '<table class="bank-table"><colgroup><col class="col-en"><col class="col-cn"><col class="col-act" style="width:70px"></colgroup><thead><tr><th>英文</th><th>中文 / 例句</th><th style="width:70px">操作</th></tr></thead><tbody>' + rows + '</tbody></table>';
  box.querySelectorAll('.bank-del').forEach(btn => {
    btn.addEventListener('click', () => { const tr = btn.closest('tr'); if(tr) delPhrase(tr.dataset.id); });
  });
}
function addPhrase(){
  const type = $('#ba_type').value;
  const en = $('#ba_en').value.trim();
  if(!en){ toast('请填英文'); return; }
  DATA.writingPhrases.push({ id: uid(), type, en, cn: $('#ba_cn').value.trim(), tag: $('#ba_tag').value.trim(), example: $('#ba_ex').value.trim() });
  hubSave();
  $('#ba_en').value = $('#ba_cn').value = $('#ba_tag').value = $('#ba_ex').value = '';
  $('#bankAddCard').hidden = true;
  renderBank();
  toast('已添加');
}
function delPhrase(id){
  if(!confirm('删除这条语料？')) return;
  DATA.writingPhrases = DATA.writingPhrases.filter(x => x.id !== id);
  DATA.deletedIds = DATA.deletedIds || [];
  if(id != null && !DATA.deletedIds.includes(id)) DATA.deletedIds.push(id);
  hubSave();
  renderBank();
}

/* AI smart import: paste any English material → AI splits it into reusable phrases/sentence patterns + adds Chinese + classifies by domain → persists to DATA.writingPhrases
   Domain (type) is the primary classification dimension (= the 12 enum values of bankFilter); do not use a binary 'phrase/sentence pattern' bucket; express functional distinctions with tag. */
async function aiImportPhrases(){
  const box = $('#ba_bulkInput');
  const raw = (box && box.value || '').trim();
  if(!raw){ toast('先粘贴要导入的内容'); return; }
  const btn = $('#ba_aiImport');
  const hint = $('#ba_importHint');
  btn.disabled = true; btn.textContent = 'AI 识别中…';
  if(hint) hint.textContent = '正在拆分词组/句式并按领域分类…';
  try{
    const DOMAINS = ['教育','科技','环境','健康','文化','社会','政府','经济','犯罪','交通','工作','通用'];
    const DOMAIN_SET = new Set(DOMAINS);
    const messages = [
      { role:'system', content:
`你是雅思写作语料整理助手。用户输入一段英文材料（文章、笔记、词表、网页复制均可，可能夹中文），请整理成可直接套进写作模板的「词组 / 句式」语料。
要求：
1) 按语义切分成独立的条目（一个词组或一句可用句式=一条，不要把整段当一个条目，也不要拆得过于零碎）。
2) 每条给出：
   en（英文原词/短语/句式，保留原样含标点）、
   cn（准确中文释义）、
   type（领域，必须从以下 12 个里选最贴切的一个：教育、科技、环境、健康、文化、社会、政府、经济、犯罪、交通、工作、通用；无法确定时填「通用」）、
   tag（功能标签，从 支持、反对、原因、方案、意义、影响、观点、对比、举例、因果、结论、建议 里选最贴切的一个，没有就填空字符串）、
   example（用该词组的例句，没有就填空字符串）。
3) 领域(type)是主分类维度，不要另设「词组/句式」这样的二元分类；功能上的区分用 tag 表达。
4) 只输出严格 JSON，无解释无围栏：{"items":[{"en":"","cn":"","type":"通用","tag":"","example":""}]}` },
      { role:'user', content: raw }
    ];
    const content = await callRelay('writing_bank', messages, 0.3);
    const r = aiJson(content);
    const items = (r && Array.isArray(r.items)) ? r.items : [];
    if(!items.length){ toast('AI 没识别出条目，换个格式再试'); if(hint) hint.textContent = '未识别到条目'; return; }
    const existing = new Set((DATA.writingPhrases || []).map(p => (p.en || '').toLowerCase()));
    DATA.writingPhrases = DATA.writingPhrases || [];
    let added = 0, skipped = 0;
    items.forEach(it => {
      const en = (it.en || '').trim();
      const cn = (it.cn || '').trim();
      if(!en) return;
      const key = en.toLowerCase();
      if(existing.has(key)){ skipped++; return; }
      existing.add(key);
      let type = (it.type || '通用').trim();
      if(!DOMAIN_SET.has(type)) type = '通用';
      DATA.writingPhrases.push({ id: uid(), type, en, cn, tag: (it.tag || '').trim(), example: (it.example || '').trim() });
      added++;
    });
    if(added){ hubSave(); renderBank(); }
    let msg = added ? ('AI 导入 ' + added + ' 条') : '没有新增（可能都重复）';
    if(skipped) msg += '，跳过重复 ' + skipped + ' 条';
    toast(msg);
    if(hint) hint.textContent = msg;
    if(box) box.value = '';
    $('#bankAddCard').hidden = true;
  }catch(e){
    /* AI-ERR-RELAY-1 (11-01): same as above; the raw error string is no longer shown in the UI and uniformly goes through the shared layer aiErrMsg(). */
    console.error('[writing] AI 导入失败', e);
    const why = (typeof aiErrMsg === 'function') ? aiErrMsg(e) : '过一分钟可重试';
    toast('AI 导入失败：' + why);
    if(hint) hint.textContent = '导入失败：' + why;
  }finally{
    btn.disabled = false; btn.textContent = 'AI 识别并导入';
  }
}

/* ===== AI essay scoring ===== */
/* Official IELTS scoring criteria (condensed version, shared by the LR/GRA prompts; assign band scores against each level) */
const RULES_LR = [
'【LR 词汇】',
'9 词汇丰富，能自然使用并掌握复杂的词汇特征；极少轻微错误，仅属笔误。',
'8 流畅灵活地使用丰富词汇，达意准确；熟练使用不常用词汇，但词语选择/搭配偶有错误；拼写/构词错误极少。',
'7 词汇足够，体现一定灵活性与准确性；使用不常见词汇，对语体与搭配有一定认识；选词、拼写/构词可能偶尔出错。',
'6 词汇足够开展写作任务；试图使用不常用词汇但有时不准确；拼写/构词有错误但不影响交流。',
'5 词汇范围有限，但能达到写作任务的最低限度；拼写/构词可能有明显错误，给读者造成一定阅读困难。',
'4 只使用基本词汇，有时重复或用词不当；构词/拼写掌握有限；错误可能造成阅读困难。',
'3 词汇及表达方式非常有限，构词/拼写掌握非常有限；错误可能严重影响信息传达。',
'2 词汇使用极其有限，基本未能掌握构词/拼写。',
'1 仅能孤立地使用少数单词。'
].join('\n');

const RULES_GRA = [
'【GRA 语法】',
'9 完全灵活准确地运用丰富多样的语法结构；极少轻微错误，仅属笔误。',
'8 运用丰富多样的语法结构；大多数句子准确；极偶然出现错误或不当。',
'7 运用各种复杂语法结构；多数句子准确；语法标点掌握较好，但有时有少许错误。',
'6 综合使用简单与复杂句式；语法标点有些错误，但很少影响交流。',
'5 仅能使用有限语法结构；复杂句准确性常不及简单句；可能经常出现语法标点错误，造成一定阅读困难。',
'4 语法结构非常有限，只能偶尔使用从句；一些结构正确但错误占多数，标点经常出错。',
'3 尝试造句，但语法标点错误占多数，意思被扭曲。',
'2 除预先背诵的短语外，无法造句。',
'1 完全无法造句。'
].join('\n');

const RULES_TASK1 = [
'【TA 任务完成】',
'9 完全满足所有写作任务要求；清晰呈现充分展开的内容。',
'8 充分涵盖所有任务要求；就主要内容/要点进行清晰恰当的呈现、强调与阐述。',
'7 涵盖任务要求；清晰地呈现主要趋势、区别或不同阶段的概述；清晰呈现与强调主要内容/要点，但未能更充分展开。',
'6 根据任务要求作文；选择恰当的信息概述；呈现并充分强调主要内容/要点，但有时含不相关、不恰当或不准确的细节。',
'5 基本能就任务作文，但格式有时不当；机械地描述细节，缺乏清晰概述；有时未能用数据支持所描述的内容。',
'4 试图行文但未包含所有主要信息/要点；格式有时不恰当；有时混淆主要信息与细节。',
'3 可能因完全曲解任务而未能行文；观点有限，大部分不相关或重复。',
'2 写作内容与任务几乎无关。',
'1 写作内容与任务几乎无关。',
'【CC 连贯与衔接】',
'9 衔接手段运用自如，行文连贯；熟练地运用分段。',
'8 信息与观点有逻辑排序；各种衔接手段运用得当；充分且合理地使用分段。',
'7 有逻辑地组织信息与观点；清晰的行文推进贯穿全文；恰当地使用一系列衔接手段，尽管有时不足或过多。',
'6 连贯组织信息与观点，总体能清晰推进行文；有效使用衔接手段，但句内句间有时有误或过于机械；有时无法保持一贯清晰的指代。',
'5 有一定组织性，但总体有时缺乏清晰的行文推进；衔接手段不足、不准确或过度；指代与替换不足致行文重复。',
'4 呈现了信息与观点，但未能连贯组织、未能清晰推进行文；使用一些基本衔接，但有时不准确或重复。',
'3 不能有逻辑地组织观点；衔接手段非常有限，有时未能体现观点间的逻辑。',
'2 在内容组织方面能力非常有限。',
'1 未能传达任何信息。'
].join('\n') + '\n' + RULES_LR + '\n' + RULES_GRA;

const RULES_TASK2 = [
'【TR 任务回应】',
'9 全面地回应各部分写作任务；提出充分展开的观点，以及相关、充分延伸、论据充分的论点。',
'8 充分地回应各部分写作任务；进行较充分展开的回应，提出相关、延伸且含有论据的论点。',
'7 回应各部分写作任务；回应过程中始终呈现清晰观点；呈现、发展主要论点并论证，但有时过于一概而论/论点缺乏重点；每个段落有清晰的中心主题。',
'6 回应了各部分写作任务，但某些部分论证可能更充分；提出切题观点，尽管结论有时不甚清晰或重复；提出多个相关主要论点，但某些未充分展开或不甚清晰。',
'5 仅回应了部分写作任务；格式有时不当；表述观点但展开论证未能保持一贯清晰，可能缺乏结论；主要论点十分有限且未充分展开；有时出现无关细节。',
'4 仅最低限度地回应写作任务或所答相关性不大；观点不清晰；主要论点难以确认，可能重复、不相关或缺乏论据支持。',
'3 未能足以回应任一部分写作任务；未能表达清晰论点；论点甚少且基本未展开或观点不切题。',
'2 几乎未回应写作任务；未能表达观点；可能试图提出一两个论点但未展开论证。',
'1 写作内容与写作任务几乎无关。',
'【CC 连贯与衔接】',
'9 衔接手段运用自如，行文连贯；熟练地运用分段。',
'8 信息与观点有逻辑排序；各种衔接手段运用得当；充分且合理地使用分段。',
'7 有逻辑地组织信息与观点；清晰的行文推进贯穿全文；恰当地使用一系列衔接手段，尽管有时不足或过多。',
'6 连贯组织信息与观点，总体能清晰推进行文；有效使用衔接手段，但句内句间有时有误或过于机械；有时无法保持一贯清晰的指代；使用段落写作，但未能保持段落间逻辑。',
'5 有一定组织性，但总体有时缺乏清晰的行文推进；衔接手段不足、不准确或过度；指代与替换不足致行文重复；没有使用段落写作或分段不足。',
'4 呈现了信息与观点，但未能连贯组织、未能清晰推进行文；使用一些基本衔接，但有时不准确或重复；没有使用段落写作或分段造成疑惑。',
'3 不能有逻辑地组织观点；衔接手段非常有限，有时未能体现观点间的逻辑。',
'2 在内容组织方面能力非常有限。',
'1 未能传达任何信息。'
].join('\n') + '\n' + RULES_LR + '\n' + RULES_GRA;

async function scoreEssay(){
  const essay = $('#scoreEssay').value.trim();
  const type = $('#scoreType').value;
  const topic = $('#scoreTopic') ? $('#scoreTopic').value.trim() : '';   // 10/8 question field (optional)
  // The 9/16/9/17 word-count gate was retired by her decision on 10/8 (same rule as real-exam submission): scoring is allowed even if the word count is not met; the AI advises writing enough;
  // Missing ≤10 words incurs no penalty; only missing >10 words incurs a penalty (written into the prompt's 'Word Count Rule' section). Only blank submissions are blocked.
  const min = wtMinWords(type);
  const wc = wtCountWords(essay);
  if(!wc){ toast('先粘贴或写下你的作文，再开始评分'); return; }

  const isTask1 = type === '小作文';
  const dim = isTask1 ? 'TA（Task Achievement 任务完成）' : 'TR（Task Response 任务回应）';

  const btn = $('#scoreBtn');
  const btnHtml = btn.innerHTML;   // Cache the original text and restore it after scoring
  btn.disabled = true; btn.textContent = '评分中…';
  const resultEl = $('#scoreResult');
  const bodyEl = $('#scoreResultBody');
  resultEl.style.display = 'block';
  bodyEl.innerHTML = wtScoringHtml('AI 正在批改中');   /* WRT-PENDANT-1 */

  /* 10/8 when a question is present, append a task-relevance assessment requirement (no question = exactly the same as the old AI prompt) */
  const topicBlock = topic ? `
8. 用户消息里提供了「题目」。额外输出 topicJudge：
   a. verdict：只能选「切题」「部分偏题」「偏题」——判全文是否真正回答了题目问的问题（立场有没有答、论点有没有跑出题目范围）。
   b. reason：≤40 字说明判定理由；偏题时点出哪几段跑题。
   c. approach：2-3 条「这道题可以怎么讲」——立场选项或论点方向，每条 ≤40 字，简体中文。
   顶层 JSON 加 "topicJudge":{"verdict":"","reason":"","approach":["",""]}；没有题目就绝不输出该字段。` : '';

  const messages = [
    { role:'system', content:
`你是雅思写作${isTask1 ? ' Task 1 小作文（学术类图表/数据题）' : ' Task 2 大作文（议论文）'}考官，按官方评分细则给分，以真实考官对普通考生的宽严尺度评（WRT-SCORE-SOFT-1）。
评分标准：${dim}、CC（Coherence & Cohesion 连贯与衔接）、LR（Lexical Resource 词汇）、GRA（Grammatical Range & Accuracy 语法）。

【${isTask1 ? 'Task 1 小作文' : 'Task 2 大作文'}官方评分细则（逐档对照评分）】
${isTask1 ? RULES_TASK1 : RULES_TASK2}

输出要求：
1. 对照细则逐档比对，给出 0-9 的预估分（可用 0.5）。
1b. 评分口径（WRT-BAND-UP-1 10-27 起）：**按官方细则给原始档，不要自己上浮**——分数上浮由页面程序统一 +0.5（封顶 9.0）完成，你再加一次就是双重上调。按正常考生的宽严尺度评，不刻意刁难；语法错误照列、复杂句照指，不放松判错。
2. breakdown 第一项 key 统一用 "TR" 输出（${isTask1 ? '小作文时我知道它代表 TA' : '即 TR'}）。
3. 指出文中超过 35 词或含多层从句的复杂句，给出简化建议。
4. 全部用简体中文。

5. anchors：从下方短语表挑 1-3 条与这篇最突出的问题对应的官方评分原话（一字不改照抄），标明分项与档位；表里没有贴切的就给空数组，不要自己编原话。
6. good：从作文里挑 1-2 句写得地道的原句（一字不改），每条格式"原句 —— 半句说明为什么好"；gap：距下一个 0.5 分档最关键的 2-3 条改法，每条 ≤30 字、点名分项。
7. grammar：逐条列出语法/表达错误，含原错处、改法、一句错因；每条标 tag，只能从这个集合选：搭配/中式/时态/单复数/冠词/介词/句式/用词/其他；同类错误合并成一条；没有明显错误就给空数组。
${topicBlock}
【词数规则（真实考试口径，10/8 她拍板）】用户消息会给出「本次实际词数 / 最低要求」。
缺口 ≤10 词：不因词数扣分；缺口 >10 词：在 TR/TA 中体现但总差距不超过 0.5，并在 gap 里给一条「下次写够词数」提醒。
绝不因词数单项把总分压到明显不合理的档位。

【官方评分原话短语表（引用时一字不改）】
${ANCHOR_TABLE_EN}

8. brief：≤10 个简体汉字，概括这道题在讲什么（评分记录列表用，例：广告是否让人乱花钱）。
9. dims：按官方评分标准的**子项**拆解，四个维度各给 items（每项：name 中文分项名、band 0.5 粒度、note ≤50 字中文说明）：
   TR/TA：任务回应、完整回应题目、立场清晰一致、论证充分具体、字数合适
   CC：段落组织与推进、衔接手段使用、指代与逻辑清晰
   LR：词汇量与多样性、搭配准确性、拼写与词形
   GRA：句式多样性、语法准确性、标点与断句
   每项 band 与该维度 breakdown 的差距不超过 1；每维度至少 2 项。

只输出严格 JSON，不要其他文字：
{"overall":6.0,"breakdown":{"TR":6.0,"CC":6.0,"LR":6.0,"GRA":5.5},"anchors":[{"dim":"TR","band":5,"quote":""}],"good":["原句 —— 为什么好"],"gap":{"steps":["",""]},"grammar":[{"wrong":"","fix":"","why":"","tag":"搭配"}],"longSentences":[{"sentence":"原文句子","wordCount":42,"suggestion":"拆分建议"}],"suggestions":["建议1","建议2","建议3"],"brief":"≤10字概括这道题讲什么","dims":{"TR":{"items":[{"name":"任务回应","band":6,"note":""}]},"CC":{"items":[{"name":"段落组织与推进","band":6,"note":""}]},"LR":{"items":[{"name":"词汇量与多样性","band":6,"note":""}]},"GRA":{"items":[{"name":"句式多样性","band":6,"note":""}]}}}` },
    { role:'user', content: (topic ? '题目：\n' + topic + '\n\n' : '') + '题型：' + type + '\n\n本次实际词数：' + wc + '（最低要求 ' + min + ' 词）\n\n作文：\n' + essay }
  ];

  try{
    const content = await callRelay('writing_score', messages, 0.4, { max_tokens: 8192, json_mode: true });   /* WRT-JSONTRUNC-1 + WRT-JSONLOOSE-1 */
    // Bug18: reuse aiJson parsing (it already handles ```json fences and surrounding chatter) to avoid duplicate parsing logic
    /* Same as 1114: first use wtValid to block incomplete results, then wtBandUp to apply +0.5 (88659bd3 once lost the upward adjustment) */
    /* WRT-TRUNC-1: after wtValid blocks an incomplete object, try truncated-output salvage first — in her case the AI had already given 5.5 and most of the grammar,
       displaying the whole raw response was equivalent to forcing her to resubmit, which was not what she wanted. Render it if it can be salvaged; degrade only if it cannot. */
    let result = wtSalvageScore(aiJson(content), content);
    if(!result){
      // JSON parsing failed → fall back to displaying the raw text
      bodyEl.innerHTML = '<div class="score-section"><h4>AI 原文（没按格式回）</h4><div style="white-space:pre-wrap;font-size:14px;line-height:1.8">' + escapeHtml(content) + '</div></div>';
      DATA.writingScores.push({ id: uid(), date: todayKey(), type, topic, essay, result: content, parsed: false });
      hubSave();
      return;
    }

    // Render the result (shared essayScoreHtml: includes examiner anchors / positive feedback / gap cards)
    // 10/10 batch ③: full-essay scoring → two columns, essay with inline annotations on the left / feedback on the right
    bodyEl.innerHTML = srResultHtml(essay, result, isTask1);

    // Save the record
    DATA.writingScores.push({ id: uid(), date: todayKey(), type, topic, essay, result, parsed: true });
    writeSyncMock(type, result);   // Plan 23: feed back into the section mock-exam dashboard
    hubSave();
    toast('评分完成');
  }catch(e){
    bodyEl.innerHTML = '<p class="muted">AI 服务暂不可用：' + escapeHtml(e.message) + '</p><p class="muted" style="font-size:13px">过一会儿再试；一直这样就去「意见反馈」告诉我。</p>';
  }finally{
    btn.disabled = false; btn.innerHTML = btnHtml;
    renderScoreHist();
  }
}

/* ===== WRT-BAND-UP-1 (10-27, she reported twice: 'Did you change the scoring Prompt? I told you the overall is far too low;
   raise the overall by 0.5') =====
   The previous WRT-SCORE-SOFT-1 approach was **asking the model in the prompt to raise the band by half a band itself**, which did not work in practice:
   the model scored two essays of the same type 5.5 and 5.0 respectively (her two screenshots), showing it did not reliably follow that instruction.
   The approach is now **deterministic upward adjustment on the code side**, no longer relying on model cooperation:
   once the parsed result is available, add +0.5 to overall and all four breakdown items together, capped at 9.0.
   Why:
   ① She reported it twice in a row, showing that 'soft adjustment via prompt' did not deliver in production;
   ② Code-side addition is **constant and verifiable** — the same AI output always yields the same adjusted score, no adjusting this time and not next time;
   ③ Only scores change, error detection does not (grammar errors are still listed, complex sentences still pointed out), and note and anchors are preserved verbatim.
   ⚠️ Only apply this to material with 'positive points added'; do not round to a band that does not exist; AI's 4.5 plus the adjustment is 5.0 (a valid band).
   ⚠️ Idempotent: a `_bandup` marker is added so the same result object is not adjusted twice (prevents double-add on re-render/re-save). */
/* 🔴 WRT-JSONLOOSE-1 (10-27, deeper root-cause reinforcement from her 16:0x screenshot of 'AI raw response (did not follow the format)'):
   the three feedback paths originally checked only `if(!result)` — for **truncated/malformed** output, aiJson strips out an incomplete object from inside and returns it
   (verified: for the cut-off JSON in the screenshot, aiJson returned {"TR":5.5,"CC":5.5,"LR":5.5,"GRA":5}, not null),
   so !result evaluated as 'success' and the incomplete object went straight into srPanelHtml rendering → the page showed a mess of raw JSON with broken formatting.
   Fix: a scoring result counts as successful only if it is **structurally complete**; a single missing key is treated as a parse failure → take the 'show raw response + please retry' degradation path,
   never let a half object into rendering. Requirements: overall is a number, all four breakdown items present, grammar is an array, good is an array.
   ⚠️ Validation only — do not change any field or rendering form; when validation fails, the page shows the raw response (the kind she is seeing now),
      but with a clear 'Please retry' toast. */
/* ===== WRT-TRUNC-1 (10-27, she reported: 'You've fixed this into a bug') =====
   Symptom: the writing scoring result showed 'AI raw response (did not follow the format)' plus a large block of raw JSON.
   The root cause was not that the AI failed to follow the format, but that **the output was truncated by max_tokens** — in her screenshot the JSON stopped at
   item 5 of `gap.grammar`, at `"why":"after 'means' a base verb is wrongly attached, 'old' cannot serve as a noun`, and everything after it —
   longSentences / suggestions / brief / dims — was gone. A truncated string passed through aiJson() necessarily returns null,
   so the degradation branch pasted the raw response.
   Immediate cause: on 10-27, WRT-SCORE-SOFT-1 added a whole 'scoring mindset calibration' section to the prompt,
   which also lengthened the output (dims requires ≥2 items for each of the four dimensions) and broke through the default 4096 limit.
   This change does two things: ① explicitly request 8192 in all three writing_score calls (server cap MAX_MAX_TOKENS=8192);
                ② if it is still truncated, salvage as much generated content as possible (only up to the last complete field),
                   instead of throwing the whole thing away and showing the raw response — having a score is better than a pile of JSON.
   ⚠️ aiJson itself lives in js/common-ai.js (shared layer, A1 territory); here we only add a page-level fallback and do not touch it. */
function wtSalvageScoreJson(content){
  if(!content) return null;
  let s = String(content).trim();
  s = s.replace(/^```(?:json)?\s*/i, '');
  const i0 = s.indexOf('{');
  if(i0 === -1) return null;
  /* Algorithm: **scan-based truncation repair**. The cut point usually lands inside a string literal (e.g. `"why":"after 'means'...`),
     any trick of 'chop a piece off the tail and add closing brackets' is unreliable — because the tail itself may be inside an unclosed quote,
     and whichever comma you cut back to may cut off a key. The correct approach = walk the character stream once and record **the last 'safe comma' at each container level**
     (i.e. the comma is immediately followed by a complete value, not a half string), then start from the innermost level,
     close any unclosed string first and fill in the closing brackets according to the stack, trying candidates one by one and taking the first that parses.
     The object salvaged this way is a **semantically complete prefix** and never contains half a sentence. */
  const cut = s.slice(i0);
  /* Single-pass scan: stack + the last 'verified complete' comma position at each level
     🔴 Rework fix (caught by a probe): the original version treated the last comma seen as a safe comma, but **a comma itself
     does not mean the value after it is complete** — in her string `…,{"score":5,"why":"means then wrongly followed by a base verb, old cannot be a noun`
     the last comma was right before the half string, so backing off to it still left half a sentence.
     Correct approach = **deferred confirmation**: record a comma only as a candidate position 'pending', and wait for evidence that the next **value has truly ended**
     (the next comma / a closing } ]) before promoting the previous pending position to safe. This way, at a safe position
     'what comes before the comma is guaranteed to be one complete field'. */
  const stack = [];           /* Element = { ch: '{'|'[' , safe: -1 } */
  let inStr = false, esc = false, pending = -1;
  const promote = () => {
    if(pending >= 0 && stack.length) stack[stack.length - 1].safe = pending;
    pending = -1;
  };
  for(let i = 0; i < cut.length; i++){
    const ch = cut[i];
    if(inStr){
      if(esc){ esc = false; continue; }
      if(ch === '\\'){ esc = true; continue; }
      if(ch === '"') inStr = false;
      continue;
    }
    if(ch === '"'){ inStr = true; continue; }
    if(ch === '{' || ch === '['){ stack.push({ ch, safe: -1 }); pending = -1; continue; }
    if(ch === ','){
      /* Encountering a new comma = the previous value has ended → only then can the previous pending position be promoted to safe */
      promote();
      pending = i;
      continue;
    }
    if(ch === '}' || ch === ']'){
      /* Container closing = the last value inside it has also ended */
      promote();
      if(stack.length) stack.pop();
      continue;
    }
  }
  /* Candidate 1: back off to the 'last complete value' and then close things out (recommended path)
     ⚠️ This version is the post-rework correction. Originally, 'just add a quote to the unclosed string' was first in line,
     but with her kind of truncation (`"why":"means then wrongly followed by a base verb, old cannot be a noun`) it would **keep the half sentence verbatim** as
     a complete diagnostic → the user saw cut-off Chinese. The acceptance probe caught this.
     Correct order: **first back off to just before the last safe comma** (that is guaranteed to be the position where the previous complete field ended),
     and only if nothing usable can be salvaged, fall back to accepting the 'add a quote' version. */
  const closers = () => stack.map(o => (o.ch === '{' ? '}' : ']')).reverse().join('');
  const cands = [];
  /* ① Back off level by level to the last **verified complete** comma (innermost first, preserving the most generated content)
     ⚠️ Second rework (caught by the probe a second time): using only `safe` is not enough. When the cut lands inside a string,
     the last pending position never gets promoted by a 'next comma/closing bracket' — so `safe` stays at an earlier position,
     and backing off to it keeps the entire offending item (including the half why sentence).
     Therefore **also try `pending`**: backing off to `pending` (the position **before** that comma, i.e. just ahead of the comma) is equivalent to
     'dropping the whole item currently being written', which is more honest than keeping half a sentence (users would rather miss one suggestion than see cut-off Chinese).
     Both levels of candidates go into the list and are handed to `JSON.parse` one by one: the first one that parses and has complete fields wins. */
  const trail = stack.slice();
  for(let k = trail.length - 1; k >= 0; k--){
    const cutAt = (i) => {
      if(!(i > 0)) return;
      const head = cut.slice(0, i);
      const cl = trail.slice(0, k).map(o => (o.ch === '{' ? '}' : ']')).reverse().join('');
      cands.push(head + cl);
    };
    /* Prefer the `pending` version (drop the half-written item) — it is the candidate that contains no half sentence */
    if(k === trail.length - 1 && typeof pending === 'number' && pending > 0) cutAt(pending);
    cutAt(trail[k].safe);
  }
  /* ② Fallback: if the string is unclosed, add a quote + close things out (may contain half a sentence, but better than nothing, so it goes last)
        If the string is already closed, simply adding the closing brackets is equivalent to 'value complete, only the container was left open'. */
  if(inStr) cands.push(cut + '"' + closers());
  cands.push(cut + closers());
  for(const patched of cands){
    try {
      const obj = JSON.parse(patched);
      /* Only accept objects that carry a score — so we do not salvage an empty shell like {"overall":5.5} as the result */
      if(obj && obj.overall != null && obj.breakdown) return { obj, truncated: true };
    } catch(e){}
  }
  return null;
}

/* WRT-TRUNC-1: unified scoring entry point — first validate structure, if that fails try truncated-output salvage, then apply the deterministic +0.5 last.
   The order cannot be changed: wtValid first blocks malformed objects (incomplete ones never reach rendering), salvage then catches 'truncated but salvageable' ones,
   and wtBandUp only performs the upward adjustment (idempotent). If any step fails to produce a valid result, return null → the upper layer degrades to showing the raw response. */
function wtSalvageScore(parsed, rawContent){
  const v = wtValid(parsed);
  if(v) return wtBandUp(v);
  const sv = wtSalvageScoreJson(rawContent);
  if(sv) return wtBandUp(sv.obj);
  return null;
}
function wtValid(r){
  if(!r || typeof r !== 'object' || Array.isArray(r)) return null;
  if(r.overall == null || !isFinite(Number(r.overall))) return null;
  const bd = r.breakdown;
  if(!bd || typeof bd !== 'object') return null;
  if(['TR', 'CC', 'LR', 'GRA'].some(k => bd[k] == null || !isFinite(Number(bd[k])))) return null;
  if(!Array.isArray(r.grammar)) return null;
  if(r.good != null && !Array.isArray(r.good)) return null;
  return r;
}
function wtBandUp(result){
  if(!result || typeof result !== 'object') return result;
  if(result._bandup) return result;                       /* Idempotent: do nothing if already adjusted */
  const UP = 0.5, CAP = 9.0;
  const bump = v => {
    const n = Number(v);
    if(!isFinite(n)) return v;
    return Math.min(CAP, Math.round((n + UP) * 2) / 2);   /* Keep the 0.5 band step, capped at 9.0 */
  };
  if(result.overall != null) result.overall = bump(result.overall);
  if(result.breakdown && typeof result.breakdown === 'object'){
    Object.keys(result.breakdown).forEach(k => {
      if(result.breakdown[k] != null) result.breakdown[k] = bump(result.breakdown[k]);
    });
  }
  /* The per-item band values in dims are display-only; raise them along with the rest to avoid an inconsistency like 'overall 5.5 but all four items are 5' */
  if(result.dims && typeof result.dims === 'object'){
    Object.keys(result.dims).forEach(d => {
      const items = result.dims[d] && result.dims[d].items;
      if(Array.isArray(items)){
        items.forEach(it => { if(it && it.band != null) it.band = bump(it.band); });
      }
    });
  }
  /* 🔴 WRT-BAND-UP-1 follow-up (B's fourth constraint on 10-27): what is printed in anchors is 'examiner's original wording · Band N',
     which is the **original band assigned by the model**. If all scores are raised by 0.5 but this is left alone, the page shows a contradiction like
     'overall 6.0, but the examiner band descriptor reference says Band 5'. Apply the same +0.5 to each entry, capped at 9.0.
     ⚠️ Only raise the number; leave the quote's original wording byte-for-byte unchanged (it is official source text — changing it would make it no longer the original). */
  if(Array.isArray(result.anchors)){
    result.anchors.forEach(a => { if(a && a.band != null) a.band = bump(a.band); });
  }
  /* grammar[].anchor is another embedded form (some prompts attach it to the error location); treat it the same way */
  if(Array.isArray(result.grammar)){
    result.grammar.forEach(g => { if(g && g.anchor && g.anchor.band != null) g.anchor.band = bump(g.anchor.band); });
  }
  try { Object.defineProperty(result, '_bandup', { value: 1, enumerable: false }); }
  catch(e){ result._bandup = 1; }
  return result;
}

/* Plan 23: feed writing AI scoring results back into the review page's 'Section mock exams' dashboard (DATA.mockRecords, type:'writing').
   Weighting: Task 1 ×1, Task 2 ×2 (consistent with MOCK_TYPES.writing). Do not stack multiple entries for the same date and question type — use overwrite-style updates. */
function writeSyncMock(type, result){
  if(!result || typeof result.overall === 'undefined') return;
  const isTask1 = type === '小作文';
  const t1 = isTask1 ? Number(result.overall) : (result.breakdown && result.breakdown.TA != null ? Number(result.breakdown.TA) : null);
  const t2 = !isTask1 ? Number(result.overall) : (result.breakdown && result.breakdown.TR != null ? Number(result.breakdown.TR) : null);
  // Use the four-dimension mean from breakdown as the fallback for missing items
  const dims = result.breakdown ? ['TR','CC','LR','GRA'].map(k => result.breakdown[k]).filter(v => v != null).map(Number) : [];
  const fallback = dims.length ? Math.round(dims.reduce((a,b)=>a+b,0)/dims.length*2)/2 : Number(result.overall);
  const parts = [];
  if(isTask1){
    if(t1 != null) parts.push({ label:'Task 1', score:t1, weight:1 });
    parts.push({ label:'Task 2', score:fallback, weight:2 });
  } else {
    parts.push({ label:'Task 1', score:fallback, weight:1 });
    if(t2 != null) parts.push({ label:'Task 2', score:t2, weight:2 });
  }
  const wsum = parts.reduce((s,x)=>s+x.weight,0);
  const overall = Math.round(parts.reduce((s,x)=>s+x.score*x.weight,0)/wsum*2)/2;
  // Overwrite-style: keep only one entry per date and question type
  const date = todayKey();
  const existing = DATA.mockRecords.find(r => r.type === 'writing' && r.date === date && r.ai === true);
  if(existing){ existing.parts = parts; existing.overall = overall; existing.note = 'AI 评分自动同步'; }
  else { DATA.mockRecords.unshift({ id:uid(), date, granularity:'whole', type:'writing',  parts, overall, note:'AI 评分自动同步', ai:true }); }
}

/* ===================== Writing real-exam questions module ===================== */
/* Fix (f, scenario state isolation): writing.js gets re-run by soft navigation via window.eval, and this var statement resets examTimer to a new object,
   losing the old setInterval handle with nobody to clean it up — after leaving the writing page the old heartbeat keeps ticking every second while #examTimerText is no longer in the DOM,
   so examTick throws a TypeError on null.textContent every second. Clear the old handle before redeclaring; add a self-stop fallback in examTick when the element is missing. */
/* Evening of 10/8: the examTimer declaration and old-heartbeat cleanup have been moved up to the top of the file (before ready) — see the comment there for the reason. */

/* Task 2 = 40 minutes / Task 1 = 20 minutes: consistent with the printed instructions on the real-exam page (same source of truth as wtMinWords).
   On 10/8 she decided: retire the whole exam-mode/forced-stop feature — keep a constant countdown, and when time is up show a dialog letting her choose (submit / keep writing). */
var EXAM_LIMIT_MIN = { big: 40, small: 20 };
function examLimitMs(isBig){ return (EXAM_LIMIT_MIN[isBig ? 'big' : 'small'] || 40) * 60000; }

function fmtExamTime(ms){
  const s = Math.floor(ms/1000);
  const h = Math.floor(s/3600), m = Math.floor((s%3600)/60), sec = s%60;
  const p = n => String(n).padStart(2,'0');
  return p(h)+':'+p(m)+':'+p(sec);
}
function examUsedMs(){ return examTimer.elapsed + (examTimer.running ? Date.now()-examTimer.start : 0); }
function examTick(){
  const el = $('#examTimerText');
  if(!el){   // Fix (f): the element was destroyed with the page switch → self-stop the heartbeat, avoiding a TypeError every second and blocking cross-page residue
    if(examTimer.tick){ clearInterval(examTimer.tick); examTimer.tick = null; }
    return;
  }
  const ms = examUsedMs();
  const isDown = examTimer.mode === 'down';
  const remain = isDown ? (examTimer.limitMs - ms) : 0;
  el.textContent = fmtExamTime(isDown ? Math.max(0, remain) : ms);
  const wrap = $('#examTimerWrap');
  if(wrap){
    wrap.classList.toggle('over', isDown && remain <= 0);
    wrap.classList.toggle('warn', isDown && remain > 0 && remain <= 5 * 60000);
  }
  if(isDown && remain <= 0 && examTimer.running) examTimeUp();
}
/* On 10/8 she approved redoing the time-up behavior: no more forced stop (the old locked textarea + red bar + unlock checkbox are all retired) —
   pause the timer, save the draft, and show an English dialog letting her choose Submit now / Keep writing. */
function examTimeUp(){
  examPauseTimer();
  if(examTimer.tick){ clearInterval(examTimer.tick); examTimer.tick = null; }
  examSaveDraft();
  const ta = $('#examEssay');
  const n = wtCountWords(ta ? ta.value : '');
  const min = wtMinWords(examTimer.cur && examTimer.cur.kind === 'big' ? '大作文' : '小作文');
  const w = $('#examTuWords');
  if(w) w.textContent = 'You wrote ' + n + ' words (min ' + min + ').' + (n < min ? ' Under the minimum — but it is your call.' : '');
  const tb = $('#examTimerBtn'); if(tb) tb.textContent = '继续';
  const m = $('#examTimeUpModal'); if(m) m.hidden = false;
}
/* Dialog with two choices: submit for scoring / keep writing (switch to count-up timing, Finish always available, never locked again) */
function examTimeUpSubmit(){
  const m = $('#examTimeUpModal'); if(m) m.hidden = true;
  examStopAndScore();
}
function examTimeUpKeep(){
  const m = $('#examTimeUpModal'); if(m) m.hidden = true;
  examStartTimer('up', 0);
  toast('计时切为正计时，继续写；随时点 Finish section 提交');
}
function examResetLock(){
  const ta = $('#examEssay'); if(ta) ta.readOnly = false;
  const m = $('#examTimeUpModal'); if(m) m.hidden = true;
  const wrap = $('#examTimerWrap'); if(wrap) wrap.classList.remove('over','warn');
  const tb = $('#examTimerBtn'); if(tb) tb.disabled = false;
}
function examSaveDraft(){
  try{
    const cur = examTimer.cur || {};
    const ta = $('#examEssay');
    if(!cur.kind || cur.no == null || !ta) return;
    const txt = ta.value || '';
    const key = 'ielts_wt_draft_' + cur.kind + '_' + cur.no;
    /* 10/8 once a self-practice question is submitted → the draft must be cleared and must not be saved again (otherwise Exit saves another copy of the already-submitted essay,
       and the next session pops 'Draft found' and lets her restore an essay she already handed in — a flow bug caught by the probe) */
    if(cur.custom && cur.submitted){ localStorage.removeItem(key); return; }
    /* ═══ AUDIT-D2-1-PROTECT (10/28) · protection against old overwriting new ═══
       Reproduced data-loss scenario (the probe actually ran it): Tab A writes 102 words → Tab B opens the same question and chooses 'Keep writing',
       rewrites it to 132 words → back in Tab A, click exit → A triggers this function and **unconditionally** overwrites B's 132 words with A's older content.
       Zero errors and zero prompts throughout; B's essay vanished into thin air.
       🔴 Criteria (only skip the write when all three hold, to avoid harming content she is actively writing):
         ① The stored copy's date is **older than the date of my current write** (meaning someone else wrote it later);
         ② The stored body text is **different from what I read on entry** (meaning it is not my own draft but was changed by someone else);
         ③ The stored body text is **different from what I am about to write** (not the same copy, so skipping actually matters).
       Conversely: as long as my current content has changed (she is still typing), or the stored copy is still the one I read on entry,
       overwrite as before — **normal single-tab save behavior has not changed by a single character**, nor has the 'last write wins' rule.
       ⚠️ No confirmation dialog (she dislikes being asked): just a brief toast, and leave the newer copy in storage rather than losing it. */
    try{
      const _raw = localStorage.getItem(key);
      if(_raw && txt.trim()){
        const _old = JSON.parse(_raw);
        if(_old && typeof _old.essay === 'string' && _old.essay !== txt){
          const _oldDate = Number(_old.date) || 0;
          const _mineDate = Number(cur._draftDate) || 0;      /* The date of the copy I had on entry / from my last write */
          const _baseTxt = (typeof cur._draftBase === 'string') ? cur._draftBase : null;
          const _otherNewer = _oldDate > _mineDate;
          const _notMyBase = (_baseTxt === null) ? false : (_old.essay !== _baseTxt);
          if(_otherNewer && _notMyBase){
            /* Someone else wrote later and it is not the copy I hold → yield to it, do not overwrite */
            console.warn('[writing] 草稿已被另一处更新，本次不覆盖（AUDIT-D2-1-PROTECT）',
              { key: key, mine: _mineDate, theirs: _oldDate });
            try{ if(typeof toast === 'function') toast('这份草稿已在别处更新，本次保留较新的那份'); }catch(e){}
            return;
          }
        }
      }
    }catch(e){ /* The protection itself must not interrupt normal saves */ }
    if(txt.trim()){
      const _d = Date.now();
      localStorage.setItem(key, JSON.stringify({ essay: txt, date: _d }));
      cur._draftDate = _d;        /* Record 'the date of the copy I last wrote' */
      cur._draftBase = txt;       /* Record 'the body text I last wrote' for the next comparison */
    } else localStorage.removeItem(key);
    wtSavedFlash();   /* 10/15 benchmarking against AiTingXie: flash 'Saved' on the right side of the top bar (only when the write actually succeeds) */
  }catch(e){ console.warn('draft save failed', e); }
}
/* 10/15 autosave indicator (writing shell) */
var _wtSavedT = null;
function wtSavedFlash(){
  var el = document.getElementById('wtSaved'); if(!el) return;
  el.hidden = false; el.classList.add('on');
  if(_wtSavedT) clearTimeout(_wtSavedT);
  _wtSavedT = setTimeout(function(){ el.classList.remove('on'); }, 1600);
}
function examStartTimer(mode, limitMs){
  examTimer.mode = (mode === 'down' && Number(limitMs) > 0) ? 'down' : 'up';
  examTimer.limitMs = Number(limitMs) || 0;
  examTimer.start = Date.now(); examTimer.elapsed = 0; examTimer.running = true;
  examResetLock();
  if(examTimer.tick) clearInterval(examTimer.tick);
  examTimer.tick = setInterval(examTick, 1000); examTick();
  /* Early exit with a blank sheet no longer stops the timer/disables buttons; here we add a fallback to clear the 'Submitted' disabled state left over from the previous session. */
  const tb = $('#examTimerBtn'); if(tb){ tb.textContent = '暂停'; tb.disabled = false; }
}
function examPauseTimer(){
  if(!examTimer.running) return;
  examTimer.elapsed += Date.now()-examTimer.start; examTimer.running = false; examTick();
}
function examResumeTimer(){
  if(examTimer.running) return;
  examTimer.start = Date.now(); examTimer.running = true; examTick();
}
function examStopTimer(){
  examPauseTimer();
  if(examTimer.tick){ clearInterval(examTimer.tick); examTimer.tick = null; }
}

// Summary of the question within 10 characters (replaces the card's original title / the collapse-bar title)
function summarizeExamTitle(kind, it){
  // Prefer each question's built-in Chinese summary if present; otherwise extract the core phrase from the English/Chinese question text
  if(it.summary && it.summary.trim()) return it.summary.trim();   // No word limit: summarize the question in one fluent sentence
  const src = kind === 'big'
    ? (it.zh || it.en || '')
    : (it.title || '');
  const s = (src || '').replace(/\s+/g, ' ').trim();
  if(!s) return (kind === 'big' ? '大作文' : '小作文');
  // Remove common lead-in words
  const cleaned = s.replace(/^(some people think|some people believe|in some countries|it is sometimes argued|many people believe)\s*,?\s*/i, '');
  return cleaned.slice(0, 30);   // When there is no summary, fall back to truncation; 30 characters is enough to keep one complete sentence
}

/* ===== 10/14 full writing mock exam (she requested: writing should also support assembled papers, Task 1 short essay + Task 2 long essay back-to-back for 60 minutes) =====
   Structurally identical to the reading/listening 'full mock exam': entry card → random paper assembly → full-screen computer-based test → submission.
   Difference: two essays in one session — finishing Task 1 (Finish section) automatically switches to Task 2, sharing a single 60-minute total countdown.
   ⚠️ Reuse openExam's existing rendering (question text/answer area/font size/scoring) and only add a layer of 'back-to-back orchestration' around it. */
const WRT_FULL = { active: false, items: null, idx: 0, deadline: 0, drafts: {} };   /* 10/15 drafts[0/1] = Task1/Task2 drafts */

/* 10/15 Task 1/2 switcher (bottom bar, same style as the reading passage switcher).
   She said: 'in the writing mock exam you should be able to switch back and forth between the two essays' — previously it was one-way only, and drafts were lost. */
/* 10/15 element-level binding (document delegation was measured not to fire in the bank.html soft-navigation/eval environment — after a click
   WRT_FULL.idx did not change and Part did not change. Switched to binding the buttons directly, 100% reachable.) */
function wrtBindSwitch(){
  document.querySelectorAll('[data-wrt-switch]').forEach(function(btn){
    if(btn.__wrtBound) return; btn.__wrtBound = true;
    btn.addEventListener('click', function(ev){
      ev.stopPropagation();
      var to = parseInt(btn.getAttribute('data-wrt-switch'), 10);
      if(to === WRT_FULL.idx) return;
      wrtSaveDraft();
      WRT_FULL.idx = to;
      openFullTask();
    });
  });
}

function wrtSwitchHtml(){
  if(!(WRT_FULL.active)) return "";
  var cur = WRT_FULL.idx;
  /* 🔴 On 10/20 at 18:2x she decided on Q1: 'Use none of them (A segmented control / B underlined Tab / C step bar),
     go look at how the real exam is designed and just build that; I think the real exam is close to 2 but not the same either'
     → build it to match the **real computer-based exam** (verified against three independent sources, current as of 2026-10):
       · englishups.com/?p=5145 (replica of the official familiarisation test):
         "Use the tabs at the bottom of the screen to switch between tasks"
       · New Channel hands-on experience post: 'you only need to click the task1 or task2 button at the bottom of the screen to switch'
       · Xiaozhan senior teacher's personal test: 'the task bar at the lower left shows labels for task 1 and task 2, and students can choose either freely'
     Real form = **two adjacent task tabs on the left of the bottom bar** (selected one is a white block with dark text, unselected is transparent with gray text),
     not a segmented control's 'pill shell + inner sliding thumb' (A), not 'text + underline' (B),
     with no ‹ › arrows at all (both Tasks are already visible side by side, so the arrows are pure redundancy) and no duplicated 'Task 1 / 2' text.
     Styles live in the `.exam-bar` section of bank.html (this batch rewrote all the dead code that was hung on the wrong selector).
     ⚠️ #examStepBadge / #examStepLabel have been moved into the static footer HTML (outside #examBarLeft) —
        because this function's return value directly overwrites #examBarLeft via innerHTML, nodes left here would be deleted,
        and openExam() assigns to them **without a guard** ($('#examStepLabel').textContent) → TypeError. */
  return '<button class="ex-pg' + (cur === 0 ? ' on' : '') + '" type="button" data-wrt-switch="0"'
      + (cur === 0 ? ' aria-current="true"' : '') + '>Task 1</button>'
    + '<button class="ex-pg' + (cur === 1 ? ' on' : '') + '" type="button" data-wrt-switch="1"'
      + (cur === 1 ? ' aria-current="true"' : '') + '>Task 2</button>';
}

function renderWritingFullEntry(){
  const box = $('#writingFullEntry');
  if(!box) return;
  const data = window.WRITING_PROMPTS || { big:[], small:[] };
  const nBig = (data.big || []).length, nSmall = (data.small || []).length;
  if(!nBig || !nSmall){ box.innerHTML = ''; return; }
  box.innerHTML =
    '<div class="full-card">'
    +  '<div class="fc-num">2</div>'
    +  '<div class="fc-body"><b>Full Writing Test · 完整写作模考</b>'
    +    '<span>2 tasks · 60 minutes · Task 1 小作文 + Task 2 大作文</span>'
    +    '<div class="fc-pills"><span class="fc-pill">随机组卷 · 大小作文各抽 1 篇</span>'
    +    '<span class="fc-pill">每次 Start 重新抽</span>'
    +    '<span class="fc-pill">两篇连考 · 到点不强制收卷</span></div>'
    +  '</div>'
    +  '<button class="btn-primary" type="button" id="wrtFullStart">Start Test</button>'
    + '</div>';
  const btn = $('#wrtFullStart');
  if(btn) btn.addEventListener('click', startWritingFull);
}

/* 🔧 Fix on 11-18 (product issue found by the regression probe): after the 11-16 four-tile writing redesign, the entire 'Full writing mock exam' entry card disappeared.
   Measurement showed #writingFullEntry had 0 characters of content while WRITING_PROMPTS data was complete (big 70 / small 25) —
   meaning the one renderWritingFullEntry() call at boot ran before the data was ready (what it drew was immediately cleared by !nBig||!nSmall).
   Add a fallback here: redraw once after scripts are ready and once after load; when the exam pane opens, wr-tabs provides another fallback (see wr-tabs.js). */
function ensureWritingFullEntry(){
  try{ if(typeof renderWritingFullEntry === 'function') renderWritingFullEntry(); }catch(e){}
}
window.ensureWritingFullEntry = ensureWritingFullEntry;
if(document.readyState !== 'loading'){ setTimeout(ensureWritingFullEntry, 0); }
else { document.addEventListener('DOMContentLoaded', ensureWritingFullEntry); }
window.addEventListener('load', ensureWritingFullEntry);
window.addEventListener('pageshow', ensureWritingFullEntry);
document.addEventListener('hub:data-merged', ensureWritingFullEntry);

/* ===== EXAM-TIMER-CHOICE-1 (10-31) whether to time the writing side =====
   Her final call on 11-01 at 0:0x: writing mock exams may be timed, practice is untimed → actual implemented rule (decided by B):
   both the full writing mock exam and individual writing tasks (Task 1 / Task 2) show a choice dialog, with an adjustable duration.
   🔴 The full mock exam asks only once, at the moment 'Start' is clicked — Task1↔Task2 switching repeatedly goes through openFullTask,
      and asking there would mean asking on every switch. So the answer is stored in WRT_FULL.timerMin and reused on switches. */
function wrtTimerGate(scene, defMin, cb){
  if(!window.ExamTimerChoice){ cb(defMin); return; }   /* If the script did not load → use the official default duration and do not block the flow */
  window.ExamTimerChoice.show(scene, defMin ? { def: defMin } : null, function(min){
    /* EXAM-TIMER-POP-FIX-1: ✕/Esc = abandon this task → return to the writing home page (the list is already in the DOM; just show it) */
    if(min === 'exit'){ const home = document.getElementById('examHome'); if(home) home.hidden = false; return; }
    cb(min);
  });
}
/* Translate the 'minute count' into the two arguments of examStartTimer: 0/null = untimed (count up) */
function wrtTimerArgs(min){
  return (min > 0) ? ['down', min * 60000] : ['up', 0];
}

function startWritingFull(){
  const data = window.WRITING_PROMPTS || { big:[], small:[] };
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const small = pick(data.small || []);
  const big = pick(data.big || []);
  if(!small || !big){ if(typeof toast === 'function') toast('题库未加载完，稍后再试'); return; }
  wrtTimerGate('wrt_full', 60, function(min){
    WRT_FULL.active = true;
    WRT_FULL.items = { small, big };
    WRT_FULL.idx = 0;
    /* A new full mock exam must clear the previous session's two-task drafts: idx 0/1 reuse the same set of keys,
       and without clearing, the previous session's Task1/Task2 text would overwrite the answer boxes for the new questions. */
    WRT_FULL.drafts = {};
    WRT_FULL.timerMin = (min > 0) ? Math.round(min) : 0;
    /* Total duration: if timing was chosen, use the chosen value (default 60 minutes = official Task1 20 + Task2 40); if untimed, use 0 */
    WRT_FULL.deadline = Date.now() + WRT_FULL.timerMin * 60 * 1000;
    openFullTask();
  });
}

/* Open the current task (Task 1 → Task 2 order) */
/* 10/15 dual drafts: save before switching away, restore after switching back.
   Previously applyAnswer/renderExam would clear the textarea, so Task1 was blank when you switched back. */
function wrtSaveDraft(){
  var ta = document.querySelector('#examPractice textarea');
  if(ta && WRT_FULL.active) WRT_FULL.drafts[WRT_FULL.idx] = ta.value;
}
function wrtRestoreDraft(){
  var ta = document.querySelector('#examPractice textarea');
  if(ta){
    var v = WRT_FULL.drafts[WRT_FULL.idx];
    /* Restore only if a draft was actually stored in memory this session. When there is no draft, keep whatever the textarea already has restored from
       localStorage/'Keep writing'; do not overwrite it with an empty string. */
    if(typeof v === 'string'){
      ta.value = v;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
}

/* 10/15 writing mock exam colour scheme + font size (Option panel → Colour / Size)
   Font size reuses the existing 10/8 EXAM_FONT_KEY (examFontApply's three steps Regular20/Large23/XL27); do not introduce a second system;
   the colour scheme is new to this page (the reading/listening three themes live in bank.html; the writing page had none before). Both are stored locally and are not put into DATA. */
const WRT_THEME_KEY = 'ielts_wt_theme_v1';
function wrtThemeLevel(){ try{ const v = localStorage.getItem(WRT_THEME_KEY); return (v === 'dark' || v === 'yellow') ? v : 'light'; }catch(e){ return 'light'; } }
function wrtThemeApply(){
  const pr = document.getElementById('examPractice');
  const panel = document.getElementById('examPanel');
  if(!pr && !panel) return;
  const lv = wrtThemeLevel();
  [pr, panel].forEach(el => {
    if(!el) return;
    el.classList.remove('ct-dark','ct-yellow');
    if(lv === 'dark') el.classList.add('ct-dark');
    if(lv === 'yellow') el.classList.add('ct-yellow');
  });
}
function wrtThemeSet(v){ try{ localStorage.setItem(WRT_THEME_KEY, v); }catch(e){} wrtThemeApply(); }
function wrtSizeSet(v){ try{ localStorage.setItem(EXAM_FONT_KEY, String(v === 'large' ? 1 : v === 'xl' ? 2 : 0)); }catch(e){} examFontApply(); }
/* Check the current step when opening the panel (otherwise it always shows the default value) */
function wrtOptionSync(){
  const t = wrtThemeLevel(), f = examFontLevel();
  const ct = document.querySelector('#exOptionPanel input[name="exCt"][value="' + t + '"]'); if(ct) ct.checked = true;
  const sz = f === 1 ? 'large' : f === 2 ? 'xl' : 'regular';
  const ts = document.querySelector('#exOptionPanel input[name="exTs"][value="' + sz + '"]'); if(ts) ts.checked = true;
}

function openFullTask(){
  const it = WRT_FULL.idx === 0 ? WRT_FULL.items.small : WRT_FULL.items.big;
  const kind = WRT_FULL.idx === 0 ? 'small' : 'big';
  /* 🔴 This must go through Direct (no dialog): the full mock exam already asked once at 'Start',
     and Task1↔Task2 switching enters this function repeatedly; going through openExam would pop the dialog on every switch. */
  openExamDirect(it, kind, WRT_FULL.timerMin);
  /* openExamDirect starts the timer at 20/40 for a single task internally — back-to-back needs 'remaining time for the whole session'.
     🔴 EXAM-TIMER-CHOICE-1: if the whole session was set to untimed (timerMin===0), we must **not** impose a 60-minute countdown;
        switch to count-up and keep the elapsed time; if timed, start from the remaining total duration. */
  if(WRT_FULL.timerMin === 0){
    examStartTimer('up', 0);
  } else {
    const left = Math.max(1, Math.round((WRT_FULL.deadline - Date.now()) / 1000));
    examStartTimer('down', left * 1000);
  }
  /* Label in the top bar indicating which task of the full mock exam is active */
  const pl = $('#examPartLabel'); if(pl) pl.textContent = 'Task ' + (WRT_FULL.idx + 1);
  const sb = $('#examStepBadge'); if(sb) sb.textContent = String(WRT_FULL.idx + 1);
  const sl = $('#examStepLabel'); if(sl) sl.textContent = 'Task ' + (WRT_FULL.idx + 1);
    const fin = $('#examFinish'); if(fin) fin.textContent = WRT_FULL.idx === 0 ? 'Finish section → Task 2' : 'Finish section';
  wrtRestoreDraft();
  const bar = document.getElementById('examBarLeft'); if(bar) bar.innerHTML = wrtSwitchHtml();
  wrtBindSwitch();   /* 10/15 element-level binding (document delegation does not fire under soft navigation) */
  /* 10/15 add the Option panel entry (the writing page originally had no ☰) */
  if(!document.getElementById('exOptionPanel')) wrtInjectOption();
  /* 10/15 reapply the colour scheme/font size to the current shell on every task switch (otherwise the settings are lost after switching) */
  wrtThemeApply(); examFontApply(); wrtOptionSync();
}

/* Submitting Task 1 → switch directly to Task 2 (do not exit full screen); submitting Task 2 → follow the original scoring flow */
function writingFullAdvance(){
  wrtSaveDraft();
  if(!WRT_FULL.active) return false;
  if(WRT_FULL.idx === 0){
    WRT_FULL.idx = 1;
    setTimeout(openFullTask, 60);
    return true;   /* Taken over; do not exit */
  }
  WRT_FULL.active = false;
  return false;    /* Last task: hand back to the original flow */
}

function renderExamList(){
  const data = window.WRITING_PROMPTS || { big:[], small:[] };
  const _fel = $('#examFilter'), _sel = $('#examSubFilter');   // 10/11 item 7: shared by both pages, tolerant of missing values
  const filter = (_fel ? _fel.value : '') || 'all';
  const subFilter = (_sel ? _sel.value : '') || 'all';
  const box = $('#examList');
  if(!box) return;

  // Automatic question-type detection (10/2: Task 2 expanded to 5 types — advantages/disadvantages type and double-question type split out from Report/opinion type)
  function detectBigSubType(en, meta){
    const t = (en || '').toLowerCase(), m = (meta || '').toLowerCase();
    if(/discuss both (views|sides)|discuss these two points/.test(t)) return '讨论型';
    if(/advantages? and disadvantages|advantages? outweigh|benefits? and drawbacks?|positive or negative/.test(t)) return '优缺点型';
    if(/to what extent do you agree or disagree|do you agree or disagree|what is your opinion/.test(t)) return '观点型';
    if(/what are the (main )?(causes|reasons|problems|solutions|effects|impacts)/.test(t) || m.indexOf('report') >= 0) return 'Report';
    /* Double-question type: two or more question marks appear in a single prompt (e.g. Why is this the case? Do you think…), and it did not fall into any category above */
    if(((en || '').match(/\?/g) || []).length >= 2) return '双问题型';
    return '观点型';
  }
  function detectSmallSubType(title){
    const t = (title || '').toLowerCase();
    if(!t) return '未分类';
    if(/\b(process|flow|cycle|life cycle|stages|diagram|is made|how .* (is|are))\b/.test(t)) return '流程图';
    if(/\b(plan|map|layout)\b|development of (an|the) (area|town|city|site)/.test(t)) return '地图题';
    if(/\b(19|20)\d{2}\b[\s\S]*\b(19|20)\d{2}\b|between .*\d{4}.* and .*\d{4}|from .*\d{4}.* to .*\d{4}|over .*(period|years|decades)|from .* to .* (years|period)/.test(t)) return '动态图';
    return '静态图';
  }

  // Build an examNo → latest scoring record index (used for card checkmarks + overall score)
  const scoreMap = {};
  (DATA.writingScores || []).forEach(rec => {
    // Fix (g key convention): Task 1 real-exam records store examNo with a 'T' prefix ('T3', see the write in examStopAndScore),
    // while recKey below uses the bare question number (3) → keys do not match, so after practising a Task 1 real-exam question the ✓ and estimated score never show. Strip the prefix to normalize, keeping old records compatible.
    const key = (rec.type === '大作文' ? 'big:' : 'small:') + String(rec.examNo != null ? rec.examNo : '').replace(/^T/, '');
    // Take only the first entry (the most recently written is the last one; here it is overwritten to the latest)
    scoreMap[key] = rec;
  });

  const makeItem = (it, kind) => {
    const typeLabel = kind === 'big' ? '大作文' : '小作文';
    const subType = it.subType || '未分类';
    const meta = kind === 'big' ? (it.meta || '') : ('雅思预测 · ' + typeLabel);
    const zh = kind === 'big' ? it.zh : '';
    const en = kind === 'big' ? it.en : (it.title || '');
    const summary = summarizeExamTitle(kind, it);
    // Match scoring records
    const recKey = (kind === 'big' ? 'big:' : 'small:') + it.no;
    const rec = scoreMap[recKey];
    const doneMark = rec ? '<span class="ei-done" title="已练过">✓</span>' : '';
    const scoreMark = rec && rec.result && rec.result.overall != null
      ? '<span class="ei-score" title="预估总分">'+escapeHtml(rec.result.overall)+'<i>/9</i></span>'
      : '';
    // Original-text preview (take the first 40 characters of the essay)
    const preview = rec && rec.essay
      ? '<div class="ei-prev">'+escapeHtml(rec.essay.replace(/\s+/g,' ').slice(0, 40))+(rec.essay.length > 40 ? '…' : '')+'</div>'
      : '<div class="ei-prev ei-prev-empty">尚未练习</div>';
    const chartThumb = (kind !== 'big' && it.img && it.img.length)
      ? '<div class="ei-chart"><img src="assets/writing/'+escapeHtml(it.img[0])+'" alt="chart" loading="lazy" decoding="async"></div>'
      : '';
    return '<div class="exam-item'+(rec ? ' is-done' : '')+'" data-kind="'+kind+'" data-no="'+it.no+'">'
      + '<div class="ei-top">'
      + '<span class="ei-no">#'+(kind==='big'?it.no:'T'+it.no)+'</span>'
      + doneMark
      + '<span class="ei-type">'+typeLabel+'</span>'
      + '<span class="ei-sub">'+escapeHtml(subType)+'</span>'
      + scoreMark
      + '</div>'
      + '<div class="ei-meta">'+escapeHtml(meta)+'</div>'
      + '<div class="ei-title">'+escapeHtml(summary)+'</div>'
      + preview
      + chartThumb
      + '</div>';
  };

  let html = '';
  const kinds = filter === 'all' ? ['big','small'] : [filter];
  kinds.forEach(kind => {
    const typeLabel = kind === 'big' ? '大作文' : '小作文';
    let items = (data[kind] || []).slice();
    items.forEach(it => { it.subType = kind === 'big' ? detectBigSubType(it.en, it.meta) : detectSmallSubType(it.title); });
    const groups = {};
    items.forEach(it => { (groups[it.subType] = groups[it.subType] || []).push(it); });
    /* Fix on 10/2: the ordering table must match all groups in detectBigSubType — previously the newly split-out
       'advantages/disadvantages type / double-question type' were missing, so questions assigned to those groups (e.g. Task 2 #56) created a group but were never rendered. */
    const order = kind === 'big' ? ['观点型','讨论型','优缺点型','双问题型','Report','未分类'] : ['动态图','静态图','地图题','流程图','未分类'];
    order.filter(st => groups[st] && groups[st].length).forEach(st => {
      if(subFilter !== 'all' && st !== subFilter) return;
      const list = groups[st];
      html += '<div class="exam-group-title"><span class="exam-kind-tag">'+typeLabel+'</span><span class="exam-sub-tag">'+escapeHtml(st)+'</span><span class="exam-count">'+list.length+' 题</span></div>';
      html += list.map(it => makeItem(it, kind)).join('');
    });
  });

  box.innerHTML = html || '<div class="muted">没有符合筛选条件的题目</div>';
  box.querySelectorAll('.exam-item').forEach(el => {
    el.addEventListener('click', () => {
      const kind = el.dataset.kind, no = Number(el.dataset.no);
      const item = (kind==='big'?data.big:data.small).find(x => x.no === no);
      openExam(item, kind);
    });
  });
}

/* 10/8 three font-size steps (aligned with official computer-based Test Text Size: Regular 20 / Large 23 / Extra large 27 — official basis:
   IDP website 'How IELTS on Computer works' + official Quick Guide, two independent sources agree).
   0=Regular 1=Large 2=Extra large, stored locally (not in DATA, so no mergeData registration needed); scope = question text + answer area. */
const EXAM_FONT_KEY = 'ielts_wt_font_v1';
function examFontLevel(){
  try{ const v = Number(localStorage.getItem(EXAM_FONT_KEY)); return (v === 1 || v === 2) ? v : 0; }catch(e){ return 0; }
}
function examFontApply(){
  const pr = $('#examPractice'); if(!pr) return;
  const lv = examFontLevel();
  pr.classList.remove('exam-fs-0','exam-fs-1','exam-fs-2');
  pr.classList.add('exam-fs-' + lv);
  /* 10/16: the Aa font-size button has been removed; font size now goes through ☰ Size (wrtSizeSet) */
}
/* 🔴 10/20 mock-exam lock (writing computer-based test): all three entry points (openRecordExamView / openExam / direct from the scoring panel)
   add body.exam-fullscreen, and exit uniformly goes through exitExam(). Two functions are wrapped here
   to avoid 'class added but lock forgotten' — the 10/15 lesson was that bank.js added EXAM_STATE reporting,
   writing/speaking both missed it, and a SW update logged the user out.
   ① examEnterLock: acquire the lock + report to SW 'exam in progress'
   ② examExitLock: release the lock + cancel SW protection (flushHeal=true = perform the pending refresh only when truly leaving the exam) */
function examEnterLock(){
  try{
    if(typeof hubExamLock === 'function') hubExamLock(true, '写作进行中，先交卷或退出再切换页面');
    if(navigator.serviceWorker && navigator.serviceWorker.controller){
      navigator.serviceWorker.controller.postMessage({ type: 'EXAM_STATE', inExam: true });
    }
  }catch(e){}
}
function examExitLock(flushHeal){
  try{
    if(typeof hubExamLock === 'function') hubExamLock(false, '', !!flushHeal);
    if(navigator.serviceWorker && navigator.serviceWorker.controller){
      navigator.serviceWorker.controller.postMessage({ type: 'EXAM_STATE', inExam: false });
    }
  }catch(e){}
}

/* Evening of 10/8, she requested: clicking a scoring record → go straight to the full-screen view of 'question + my essay on the left / scoring result on the right'
   (replacing the old expand/collapse). Reuse the #examPractice layout; do not start the timer, hide Finish; exiting returns to the scoring panel. */
function openRecordExamView(rec){
  if(!rec || !rec.result) return;
  const isBig = rec.type !== '小作文';
  examTimer.cur = { viewRec: true };
  $('#examPanel').hidden = false;
  $('#tplPanel').hidden = true; $('#bankPanel').hidden = true; $('#scorePanel').hidden = true; $('#dictationPanel').hidden = true;
  $('#examHome').hidden = true;
  $('#examPractice').hidden = false;
  document.body.classList.add('exam-fullscreen');
  examEnterLock();
  const partNo = isBig ? 2 : 1;
  $('#examPartLabel').textContent = 'Task ' + partNo;
  $('#examStepBadge').textContent = String(partNo);
  $('#examStepLabel').textContent = 'Task ' + partNo;
  wrtSyncStaticTask(partNo);
  $('#examInstr').textContent = isBig ? 'You should spend about 40 minutes on this task. Write at least 250 words.'
                                      : 'You should spend about 20 minutes on this task. Write at least 150 words.';
  /* Three-level fallback for question source: self-practice record has the prompt text stored → real-exam question looked up by number in the bank (including charts) → template record uses the template name */
  let qHtml = '';
  if(rec.topic){
    qHtml = '<div class="ei-en">' + escapeHtml(rec.topic) + '</div>';
  } else if(rec.examNo){
    const isSmall = String(rec.examNo).charAt(0) === 'T';
    const no = Number(String(rec.examNo).replace(/^T/, ''));
    const bank = window.WRITING_PROMPTS || { big: [], small: [] };
    const it = (isSmall ? bank.small : bank.big).find(x => x.no === no);
    if(it){
      if(it.img && it.img.length){ qHtml += '<div class="eq-charts">' + it.img.map(f => '<img src="assets/writing/' + escapeHtml(f) + '" alt="chart" loading="lazy" decoding="async">').join('') + '</div>'; }
      qHtml += '<div class="ei-en">' + escapeHtml(isSmall ? (it.title || '') : (it.en || '')) + '</div>';
    }
  } else if(rec.tplTitle){
    qHtml = '<div class="ei-en">' + escapeHtml(rec.tplTitle) + '</div>';
  }
  $('#examQuestion').innerHTML = qHtml || '<div class="muted">（这条记录没有保存题目）</div>';
  $('#examQNote').textContent = '';
  const fold = $('#examEssayFold'); if(fold){ fold.hidden = false; fold.open = true; }
  const eo = $('#examEssayOrig'); if(eo) eo.innerHTML = srAnnotate(rec.essay || '', rec.result);
  const ta = $('#examEssay'); if(ta){ ta.hidden = true; ta.value = ''; }
  const ft = $('#examAFoot'); if(ft) ft.hidden = true;
  const rbox = $('#examResult');
  if(rbox){ rbox.hidden = false; rbox.innerHTML = srPanelHtml(rec.result, rec.type === '小作文'); }
  const tw = $('#examTimerWrap'); if(tw) tw.style.display = 'none';   // Review records should not show the timer
  const fin = $('#examFinish'); if(fin) fin.hidden = true;            // Nor should they have Finish
  examFontApply();
}

/* 10/14 word-count hint: when below the target, show a prominent hint (warm color + how many words short); restore the neutral color once met.
   Tiers: Task 2 essay 250 / Task 1 150 (official computer-based test requirement, per IDP's official site).
   Three places originally each wrote textContent; all now go through this one helper so none are missed.

   🔴 MOCK-WRT-BAR-1 (reported by her 10-28, implemented 10-30): she requires the "Task 1 needs another 150 words" copy
   **not to be displayed at all**. She only objected to the copy, not the color hint — so the `low` class still toggles on meeting the target
   (the numbers stay warm-colored, so it's obvious at a glance when short), just without the "needs another N words" text. */
function examShowCount(n, kind){
  const el = document.getElementById('examWordCount');
  if(!el) return;
  const target = (kind === 'small') ? 150 : 250;
  el.textContent = 'Word count: ' + n;
  if(n >= target) el.classList.remove('low');
  else el.classList.add('low');
}

/* EXAM-TIMER-CHOICE-1: single-piece writing (Task 1 / Task 2) asks on entry whether to time it.
   Defaults to the official durations (Task2 40 / Task1 20); the options follow the task type. */
function openExam(item, kind){
  if(!examTimer) return;
  var defMin = (kind === 'big') ? 40 : 20;
  wrtTimerGate('wrt', defMin, function(min){
    openExamDirect(item, kind, (min > 0) ? Math.round(min) : 0);
  });
}
/* Self-practice questions (scoring tab "Save question, start practice") also ask once first; default 40 minutes */
function openExamCustom(){
  if(!examTimer) return;
  wrtTimerGate('wrt', 40, function(min){
    openExamCustomDirect((min > 0) ? Math.round(min) : 0);
  });
}

function openExamDirect(item, kind, timerMin){
  if(!examTimer) return;   // 10/8 fallback: initialization errors must not throw a TypeError and interrupt the flow (she actually hit this on her side)
  examTimer.cur = { kind, no: item.no };
  /* 🔴 WRT-SPACE-1 (10-27 she: "this writing practice page isn't polished enough, the sizing is off, spacing and such all look weird"):
     one of the root causes is here — #examPractice lives inside #examPanel, but this entry point only opened #examPractice
     and **forgot to open the parent #examPanel**, so the entire exam view had display: none and every element was 0x0.
     The other two entry points (openRecordExamView / self-practice in the scoring tab) both set `$('#examPanel').hidden = false`;
     only this real-question list entry point missed it — of the three ways into the exam, the most commonly used one was broken.
     (The "cramped together, weird spacing" look in her screenshot was caused by layout miscalculating under a parent with display: none.) */
  const _panel = $('#examPanel'); if(_panel) _panel.hidden = false;
  $('#examHome').hidden = true;
  $('#examPractice').hidden = false;
  if(!document.getElementById('exOptionPanel')) wrtInjectOption();
  document.body.classList.add('exam-fullscreen');   // Enter full-screen immersive mode
  examEnterLock();
  const isBig = kind === 'big';
  const partNo = isBig ? 2 : 1;
  const typeLabel = isBig ? '大作文 Task 2' : '小作文 Task 1';
  /* 10/15 added null guards: these three nodes are all emitted by the switcher in assembled mock exams; a missing one must not break the whole block */
  const pl = $('#examPartLabel'); if(pl) pl.textContent = 'Task ' + partNo;
  const sb = $('#examStepBadge'); if(sb) sb.textContent = String(partNo);
  const sl = $('#examStepLabel'); if(sl) sl.textContent = 'Task ' + partNo;
  $('#examInstr').textContent = isBig
    ? 'You should spend about 40 minutes on this task. Write at least 250 words.'
    : 'You should spend about 20 minutes on this task. Write at least 150 words.';
  if(isBig){
    $('#examQuestion').innerHTML =
      '<div class="ei-en">' + escapeHtml(item.en) + '</div>';
    $('#examQNote').textContent = 'Give reasons for your answer and include any relevant examples from your own knowledge or experience.';
  } else {
    const charts = (item.img && item.img.length)
      ? '<div class="eq-charts">' + item.img.map(f => '<img src="assets/writing/'+escapeHtml(f)+'" alt="chart" loading="lazy" decoding="async">').join('') + '</div>'
      : '';
    $('#examQuestion').innerHTML = charts + '<div class="ei-en">' + escapeHtml(item.title) + '</div>';
    $('#examQNote').textContent = 'Summarise the information by selecting and reporting the main features, and make comparisons where relevant.';
  }
  $('#examEssay').value = '';

  // Draft recovery: if this question already has an unsubmitted draft, show a dialog asking "Start over / Continue writing"
  let draftEssay = '';
  /* AUDIT-D2-1-PROTECT: record the date and body of "the copy I read when I entered".
     examSaveDraft() uses these two values to tell whether the stored copy is the one in hand; if not, someone else changed it later. */
  let draftDate0 = 0, draftBase0 = null;
  try{
    const dk = 'ielts_wt_draft_' + kind + '_' + item.no;
    const raw = localStorage.getItem(dk);
    if(raw){
      const d = JSON.parse(raw);
      if(d && d.essay && d.essay.trim()){
        draftEssay = d.essay;
        draftDate0 = Number(d.date) || 0;
        draftBase0 = d.essay;
      }
    }
  }catch(e){ console.warn('draft read failed', e); }
  /* AUDIT-D2-1-PROTECT (10/28): attach the date and body of "the copy I read when I entered" to cur;
     examSaveDraft() uses them before writing to decide whether the stored copy is the one in hand (not = someone else changed it later, so don't overwrite). */
  if(examTimer.cur){
    examTimer.cur._draftDate = draftDate0;
    examTimer.cur._draftBase = draftBase0;
  }
  if(draftEssay){
    const ok = window.confirm('A draft was found for this task.\n\nOK = continue (restore draft)\nCancel = start over (clear draft)');
    if(ok){
      $('#examEssay').value = draftEssay;
    } else {
      try{ localStorage.removeItem('ielts_wt_draft_' + kind + '_' + item.no); }catch(e){}
      $('#examEssay').value = '';
      /* AUDIT-D2-1-PROTECT: "Start over" = she actively discards the old draft, so the baseline is reset to zero as well,
          otherwise later normal saves would be misjudged as "someone else updated it" and skipped. */
      if(examTimer.cur){ examTimer.cur._draftDate = 0; examTimer.cur._draftBase = null; }
    }
    // 9/16 fix: likewise route through wtCountWords (the original /\b[\w'-]+\b/g counted 0 words for Chinese, inconsistent with the AI scoring tab)
    const n = wtCountWords($('#examEssay').value);
    examShowCount(n, examTimer.cur ? examTimer.cur.kind : 'big');
  } else {
    // Fix: the original code unconditionally zeroed the word count after the if block, so a just-restored draft's word count was immediately overwritten to 0
    examShowCount(0, examTimer.cur ? examTimer.cur.kind : 'big');
  }
  $('#examResult').hidden = true;
  const fold = $('#examEssayFold'); if(fold){ fold.hidden = true; fold.open = false; }   // My essay collapsible section: shown only after submission, hidden during practice (9/10 Zhizhi)
  const eo = $('#examEssayOrig'); if(eo) eo.textContent = '';
  $('#examEssay').hidden = false;   // Restore the input area (hidden when the previous question was submitted)
  const ft = $('#examAFoot'); if(ft) ft.hidden = false;
  // 10/8 she approved: the exam-mode checkbox is retired — always countdown (Task 2 40min / Task 1 20min); when time is up, a dialog lets you choose
  const _tw = $('#examTimerWrap'); if(_tw) _tw.style.display = '';   // Restore when coming back from the "record review" view
  const _fin = $('#examFinish'); if(_fin) _fin.hidden = false;
  wrtThemeApply();   // The color tier persists across questions like font size; panel and paper are restored together
  examFontApply();   // 10/8 three official font sizes: apply the local setting on entry
  /* EXAM-TIMER-CHOICE-1: start the timer according to the selection box result. null/0 = no timing → count up instead (examLimitMs no longer applies) */
  var _wa = wrtTimerArgs(timerMin);
  examStartTimer(_wa[0], _wa[1]);
}

/* 10/8 she approved: scoring panel "Save question, start practice" → straight into the full-screen real-question view (question left, answer right, reusing #examPractice).
   cur.custom marks a self-practice question: scoring goes through the same examStopAndScore chain (prompt includes the question → on-topic judgment),
   stored with examNo empty and topic carrying the question stem. */
function openExamCustomDirect(timerMin){
  if(!examTimer) return;   // 10/8 fallback: initialization errors must not throw a TypeError and interrupt the flow (she actually hit this on her side)
  const isBig = $('#scoreType').value !== '小作文';
  const topic = ($('#scoreTopic') ? $('#scoreTopic').value.trim() : '') || (function(){ try{ return localStorage.getItem('wt_score_topic_v1') || ''; }catch(e){ return ''; } })();
  examTimer.cur = { kind: isBig ? 'big' : 'small', no: 'custom', custom: true };
  /* ⚠️ #examPractice lives inside #examPanel, while the entry point is in the scoring tab — examPanel must be opened along with it,
     and all other tab panels (including the scoring panel itself) must be hidden at the same time, otherwise a strip of the scoring page sits on top of the full-screen exam
     (she caught this in a 16:16 screenshot; same family of lessons as showOnlyMockView in mock exams: don't expect the tab switcher to handle view mutual exclusion). */
  $('#examPanel').hidden = false;
  $('#tplPanel').hidden = true;
  $('#bankPanel').hidden = true;
  $('#scorePanel').hidden = true;
  $('#dictationPanel').hidden = true;
  $('#examHome').hidden = true;
  $('#examPractice').hidden = false;
  document.body.classList.add('exam-fullscreen');
  examEnterLock();
  const partNo = isBig ? 2 : 1;
  $('#examPartLabel').textContent = 'Task ' + partNo;
  $('#examStepBadge').textContent = String(partNo);
  $('#examStepLabel').textContent = 'Task ' + partNo;
  wrtSyncStaticTask(partNo);
  $('#examInstr').textContent = isBig
    ? 'You should spend about 40 minutes on this task. Write at least 250 words.'
    : 'You should spend about 20 minutes on this task. Write at least 150 words.';
  $('#examQuestion').innerHTML = '<div class="ei-en">' + escapeHtml(topic) + '</div>';
  $('#examQNote').textContent = isBig
    ? 'Give reasons for your answer and include any relevant examples from your own knowledge or experience.'
    : 'Summarise the information by selecting and reporting the main features, and make comparisons where relevant.';
  // Draft recovery (same English dialog wording as openExam)
  let draftEssay = '';
  let draftDate0 = 0, draftBase0 = null;
  try{
    const raw = localStorage.getItem('ielts_wt_draft_' + examTimer.cur.kind + '_custom');
    if(raw){
      const d = JSON.parse(raw);
      if(d && d.essay && d.essay.trim()){
        draftEssay = d.essay;
        draftDate0 = Number(d.date) || 0;
        draftBase0 = d.essay;
      }
    }
  }catch(e){ console.warn('draft read failed', e); }
  /* AUDIT-D2-1-PROTECT: self-practice questions attach the baseline the same way */
  if(examTimer.cur){
    examTimer.cur._draftDate = draftDate0;
    examTimer.cur._draftBase = draftBase0;
  }
  if(draftEssay){
    const ok = window.confirm('A draft was found for this task.\n\nOK = continue (restore draft)\nCancel = start over (clear draft)');
    $('#examEssay').value = ok ? draftEssay : '';
    if(!ok){
      try{ localStorage.removeItem('ielts_wt_draft_' + examTimer.cur.kind + '_custom'); }catch(e){}
      /* AUDIT-D2-1-PROTECT: same as above, baseline reset to zero after actively discarding */
      if(examTimer.cur){ examTimer.cur._draftDate = 0; examTimer.cur._draftBase = null; }
    }
  } else $('#examEssay').value = '';
  const n = wtCountWords($('#examEssay').value);
  examShowCount(n, examTimer.cur ? examTimer.cur.kind : 'big');
  $('#examResult').hidden = true;
  const fold = $('#examEssayFold'); if(fold){ fold.hidden = true; fold.open = false; }
  const eo = $('#examEssayOrig'); if(eo) eo.textContent = '';
  $('#examEssay').hidden = false;
  const ft = $('#examAFoot'); if(ft) ft.hidden = false;
  const _tw = $('#examTimerWrap'); if(_tw) _tw.style.display = '';   // Restore when coming back from the "record review" view
  const _fin = $('#examFinish'); if(_fin) _fin.hidden = false;
  examFontApply();   // 10/8 three official font sizes: apply the local setting on entry
  /* EXAM-TIMER-CHOICE-1: start the timer according to the selection box result. null/0 = no timing → count up instead (examLimitMs no longer applies) */
  var _wa = wrtTimerArgs(timerMin);
  examStartTimer(_wa[0], _wa[1]);
}

function examStopAndScore(){
  // Auto-scoring (reuses the official 4-dimension prompt). Implemented independently here to avoid depending on scoreEssay's DOM.
  const essay = $('#examEssay').value.trim();
  const cur = examTimer.cur || {};
  const type = cur.kind === 'big' ? '大作文' : '小作文';
  /* 10/8 self-practice question (cur.custom) scoring with a question: the prompt appends an on-topic judgment (same as the scoring panel 10/8 version);
     the real-question flow has no question → identical to the old prompt. */
  const customTopic = cur.custom ? (function(){ try{ return localStorage.getItem('wt_score_topic_v1') || ''; }catch(e){ return ''; } })() : '';
  // The "insufficient word count block" from 9/16/9/17 was retired by her decision on 10/8: you can submit without writing enough; the AI reminds you in its feedback that you should write enough.
  // Actual rule: up to 10 words short is not penalized; only more than 10 words short is penalized (written into the prompt, see [Word-count rules]). Only blank papers are blocked.
  const min = wtMinWords(type);
  const wc2 = wtCountWords(essay);
  if(!wc2){ toast('Nothing to score yet — write your response first.'); return; }
  const isTask1 = type === '小作文';
  const dim = isTask1 ? 'TA（Task Achievement 任务完成）' : 'TR（Task Response 任务回应）';
  const btn = $('#examScoreBtn');   // The manual scoring button may not exist (HTML doesn't provide it); null-safe
  // Fix: the finally block originally referenced an undeclared btnHtml (the scope only has scoreEssay/scoreTemplate's own local
  // btnHtml) → ReferenceError; and when btn is null, btn.disabled also throws a TypeError. Cache it where declared + unified guard in finally.
  const btnHtml = btn ? btn.innerHTML : '';
  if(btn){ btn.disabled = true; btn.textContent = '评分中…'; }
  /* WRT-TIMER-1 (10-27 she: "it keeps timing after submission — that logic is wrong"):
     submitting = this essay is done, so the timer must stop on the spot. Originally only exitExam() called examStopTimer(),
     and she doesn't leave after submitting and getting a score → setInterval keeps running every second and the on-screen timer reading keeps climbing.
     Placed after the "validation passed, really about to send the request" point (the timer must not stop before the blank-paper return:
     at that moment she is still in practice state, so the timer should keep running). */
  examStopTimer();
  /* WRT-TIMER-2 companion: the buttons must be put away too. Otherwise "Pause/Resume" is still there,
     and a single click on examResumeTimer() restarts the timer — stopping the timer achieves nothing. */
  const _tb0 = $('#examTimerBtn');
  if(_tb0){ _tb0.textContent = 'Submitted'; _tb0.disabled = true; }
  const box = $('#examResult');
  box.hidden = false;
  box.innerHTML = wtScoringHtml('AI 正在批改中');   /* WRT-PENDANT-1 */
  /* 10/8 when there is a question (self-practice), append the on-topic judgment requirement */
  const topicBlock = customTopic ? `
8. 用户消息里提供了「题目」。额外输出 topicJudge：
   a. verdict：只能选「切题」「部分偏题」「偏题」——判全文是否真正回答了题目问的问题（立场有没有答、论点有没有跑出题目范围）。
   b. reason：≤40 字说明判定理由；偏题时点出哪几段跑题。
   c. approach：2-3 条「这道题可以怎么讲」——立场选项或论点方向，每条 ≤40 字，简体中文。
   顶层 JSON 加 "topicJudge":{"verdict":"","reason":"","approach":["",""]}；没有题目就绝不输出该字段。` : '';
  const messages = [
    { role:'system', content:
`你是雅思写作${isTask1 ? ' Task 1 小作文（学术类图表/数据题）' : ' Task 2 大作文（议论文）'}考官，按官方评分细则给分，以真实考官对普通考生的宽严尺度评（WRT-SCORE-SOFT-1）。
评分标准：${dim}、CC（Coherence & Cohesion 连贯与衔接）、LR（Lexical Resource 词汇）、GRA（Grammatical Range & Accuracy 语法）。
${isTask1 ? RULES_TASK1 : RULES_TASK2}
输出要求：
1. 对照细则逐档比对，给出 0-9 的预估分（可用 0.5）。
1b. 评分口径（WRT-BAND-UP-1 10-27 起）：**按官方细则给原始档，不要自己上浮**——分数上浮由页面程序统一 +0.5（封顶 9.0）完成，你再加一次就是双重上调。按正常考生的宽严尺度评，不刻意刁难；语法错误照列、复杂句照指，不放松判错。
2. breakdown 第一项 key 统一用 "TR" 输出（${isTask1 ? '小作文时我知道它代表 TA' : '即 TR'}）。
3. 指出文中超过 35 词或含多层从句的复杂句，给出简化建议。
4. 全部用简体中文。
5. anchors：从下方短语表挑 1-3 条与这篇最突出的问题对应的官方评分原话（一字不改照抄），标明分项与档位；表里没有贴切的就给空数组，不要自己编原话。
6. good：从作文里挑 1-2 句写得地道的原句（一字不改），每条格式"原句 —— 半句说明为什么好"；gap：距下一个 0.5 分档最关键的 2-3 条改法，每条 ≤30 字、点名分项。
7. grammar：逐条列出语法/表达错误，含原错处、改法、一句错因；每条标 tag，只能从这个集合选：搭配/中式/时态/单复数/冠词/介词/句式/用词/其他；同类错误合并成一条；没有明显错误就给空数组。
${topicBlock}
【词数规则（真实考试口径，10/8 她拍板）】用户消息会给出「本次实际词数 / 最低要求」。
缺口 ≤10 词：不因词数扣分；缺口 >10 词：在 TR/TA 中体现但总差距不超过 0.5，并在 gap 里给一条「下次写够词数」提醒。
绝不因词数单项把总分压到明显不合理的档位。

【官方评分原话短语表（引用时一字不改）】
${ANCHOR_TABLE_EN}

8. brief：≤10 个简体汉字，概括这道题在讲什么（评分记录列表用，例：广告是否让人乱花钱）。
9. dims：按官方评分标准的**子项**拆解，四个维度各给 items（每项：name 中文分项名、band 0.5 粒度、note ≤50 字中文说明）：
   TR/TA：任务回应、完整回应题目、立场清晰一致、论证充分具体、字数合适
   CC：段落组织与推进、衔接手段使用、指代与逻辑清晰
   LR：词汇量与多样性、搭配准确性、拼写与词形
   GRA：句式多样性、语法准确性、标点与断句
   每项 band 与该维度 breakdown 的差距不超过 1；每维度至少 2 项。

只输出严格 JSON，不要其他文字：
{"overall":6.0,"breakdown":{"TR":6.0,"CC":6.0,"LR":6.0,"GRA":5.5},"anchors":[{"dim":"TR","band":5,"quote":""}],"good":["原句 —— 为什么好"],"gap":{"steps":["",""]},"grammar":[{"wrong":"","fix":"","why":"","tag":"搭配"}],"longSentences":[{"sentence":"原文句子","wordCount":42,"suggestion":"拆分建议"}],"suggestions":["建议1","建议2","建议3"],"brief":"≤10字概括这道题讲什么","dims":{"TR":{"items":[{"name":"任务回应","band":6,"note":""}]},"CC":{"items":[{"name":"段落组织与推进","band":6,"note":""}]},"LR":{"items":[{"name":"词汇量与多样性","band":6,"note":""}]},"GRA":{"items":[{"name":"句式多样性","band":6,"note":""}]}}}` },
    { role:'user', content: (customTopic ? '题目：\n' + customTopic + '\n\n' : '') + '题型：' + type + '\n\n本次实际词数：' + wc2 + '（最低要求 ' + min + ' 词）\n\n作文：\n' + essay }
  ];
  (async () => {
    try{
      const content = await callRelay('writing_score', messages, 0.4, { max_tokens: 8192, json_mode: true });   /* WRT-JSONTRUNC-1 + WRT-JSONLOOSE-1 */
      /* The scoring request has returned successfully = this exam has been submitted, so release the site-wide exam lock immediately; even if the AI format is malformed below
         and we take the early exit, the user should not stay locked in "exam in progress".
         But in a full mock exam, Task1 reaching time-up via examTimeUpSubmit also lands here; at that point WRT_FULL.active is still true and
         Task2 is not done, so navigation must not be unlocked when Task1 is submitted — only unlock for non-mock exams (or when the last piece of a mock exam has active set to false). */
      if(!(typeof WRT_FULL !== 'undefined' && WRT_FULL && WRT_FULL.active)) examExitLock(false);
      /* Same as 1114: wtValid first to reject malformed results, then wtBandUp applies +0.5 (88659bd3 once lost the upward adjustment) */
      /* WRT-TRUNC-1: after wtValid rejects a malformed object, try the truncation fallback first — that time the AI had already given 5.5 and most of the grammar,
         but showing the whole thing as raw text would force her to resubmit, which is not the result she wanted. If it can be salvaged, render it; only degrade if it can't. */
      let result = wtSalvageScore(aiJson(content), content);
      if(!result){
        box.innerHTML = '<div class="ts-sec"><h4>AI 原文（没按格式回）</h4><div style="white-space:pre-wrap;font-size:14px;line-height:1.8">'+escapeHtml(content)+'</div></div>';
        toast('AI 返回格式异常，已显示原文');
        return;
      }
      // 10/10 batch ③: right column = unified correction panel (srPanelHtml, same source as full-essay scoring / record review);
      // Left column "My response" = original text with inline annotations (red wavy underline for grammar errors / green line for good sentences)
      box.innerHTML = srPanelHtml(result, isTask1);
      // After submission: right column = AI scoring (input area hidden); left column question stays expanded, my essay collapsed by default and expandable for review
      $('#examEssay').hidden = true;
      const ft2 = $('#examAFoot'); if(ft2) ft2.hidden = true;
      const eo2 = $('#examEssayOrig'); if(eo2) eo2.innerHTML = srAnnotate(essay, result);
      const fo2 = $('#examEssayFold'); if(fo2) fo2.hidden = false;   // After submission the left column shows "My essay" for review (9/10 Zhizhi)
      // Persist: real-question mock exam scoring records are saved (survive refresh) and flow back to the "section mock exams" dashboard on the review page
      try{
        const cur = examTimer.cur || {};
        const examType = type; // 'big essay' / 'small essay'
        DATA.writingScores = DATA.writingScores || [];
        DATA.writingScores.push({
          id: uid(), date: todayKey(), mode:'exam',
          examNo: cur.custom ? '' : (cur.no != null ? (cur.kind==='big' ? cur.no : 'T'+cur.no) : ''),   // 10/8 fix: self-practice questions no longer compute 'Tcustom'
          topic: cur.custom ? customTopic : undefined,
          type: examType, essay: essay, result: result, parsed: true
        });
        hubSave();
        /* 10/8 evening hardening (she reported "submit → hard refresh → scoring record gone"; couldn't reproduce locally or online via the same path = suspicion of environment-state divergence;
           but localStorage writes can be silently swallowed by concurrent writes/quota/private browsing mode) → read back and verify immediately after saving:
           if the record isn't there, re-save it as-is once (hubSave is idempotent); if it's still missing, leave a warning for diagnosis — never lose it silently. */
        try{
          const _last = DATA.writingScores[DATA.writingScores.length - 1];
          const _chk = JSON.parse(localStorage.getItem(HUB_KEY) || '{}');
          if(!Array.isArray(_chk.writingScores) || !_chk.writingScores.some(x => x && x.id === _last.id)){
            localStorage.setItem(HUB_KEY, JSON.stringify(DATA));
            console.warn('exam score: localStorage 回读缺失，已补写一次', _last.id);
          }
        }catch(_e){ console.warn('exam score: 回读校验失败', _e); }
        writeSyncMock(examType, result); // Consistent with full-essay scoring, flow back to the section mock exam dashboard
        /* 10/8 self-practice submission succeeded → mark as submitted (Exit uses this to skip saving a draft) + clear this session's draft:
           otherwise the next session pops "found a draft", making her restore an essay she already submitted */
        if(cur.custom){
          examTimer.cur.submitted = true;
          try{ localStorage.removeItem('ielts_wt_draft_' + cur.kind + '_custom'); }catch(e){}
        }
        renderScoreHist(); // Refresh the record list of the "AI scoring" tab in sync
      }catch(e){ console.warn('exam score save failed', e); }
      toast('评分完成');
    }catch(e){
      box.innerHTML = '<p class="muted">AI 服务暂不可用：'+escapeHtml(e.message)+'</p><p class="muted" style="font-size:13px">过一会儿再试；一直这样就去「意见反馈」告诉我。</p>';
    }finally{
      // Fix: the original finally had no null guard (btn may be null) and referenced an undeclared btnHtml → that block threw every time it ran
      if(btn){ btn.disabled = false; btn.innerHTML = btnHtml; }
    }
  })();
}

/* ===== Writing computer-based exam shell (the DOM of #examPractice) =====
   🔴 10/11 item 7: after writing real questions moved into the "mock exam" big tab, the computer-based exam UI is used by **two entry points** —
     ① writing.html: scoring tab "Save question, start practice" → openExamCustom() (self-practice)
     ② bank.html: click a real question in the writing pane → openExam()
   The same DOM (top bar / question left / answer right / bottom bar / time-up dialog) is no longer copied into both HTML files;
   it is injected from here instead — change one place and both pages stay in sync, no drift.
   Each page has an empty <section id="examPractice" hidden></section>; ensureExamShell() fills it idempotently. */
/* 🔴 10/16 unify top/bottom bars across the three subjects: the writing shell injects the same .ex-top/.ex-bar/.ex-option styles as reading
   (extracted value by value from bank.html's inline styles so the two can't drift; writing.html has no inline CSS, so it takes effect from here) */
function wrtShellStyle(){
  if(document.getElementById("wrtShellStyle")) return;
  var st = document.createElement("style"); st.id = "wrtShellStyle";
  st.textContent = ".ex-name{font-size:12px;font-weight:700;color:#111;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:none}\n.ex-name small{font-weight:400;color:#333;margin-left:8px;font-size:11.5px}\n.ex-timer{margin:0 auto;font-variant-numeric:tabular-nums;font-weight:700;font-size:12px;color:#111;background:none;border:none;border-radius:0;padding:0}\n.ex-timer.warn{color:#b3261e;animation:exblink 1s step-start infinite}\n.ex-timer.soon{color:#8a5a00}\n.ex-icons{display:flex;gap:6px;margin-left:auto;position:relative;align-items:center}\n.ex-ico{height:36px;min-height:36px;padding:0 12px;border:1px solid var(--line,#dfe3e8);border-radius:8px;background:var(--surface,#fff);color:#111;font:inherit;font-size:13px;font-weight:500;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;line-height:1.2;transition:border-color .15s,background .15s,color .15s}\n.ex-ico:hover{border-color:var(--primary);background:var(--primary-50);color:var(--primary-900)}\n.ex-ico:active{transform:scale(.97)}\n.ex-ico svg{width:16px;height:16px}\n.ex-ico.ex-toolbtn{width:36px;padding:0}\n.ex-menubtn{font-size:16px}\n@media(max-width:860px){.ex-ico{height:32px;min-height:32px;padding:0 10px;font-size:12px}.ex-ico.ex-toolbtn{width:32px;padding:0}.ex-ico svg{width:15px;height:15px}.ex-icons{gap:5px}}\n.ex-saved.on{opacity:1}\n.ex-option.on{display:block}\n.ex-option .ex-opx{position:absolute;top:18px;right:22px;border:none;background:#f1f3f5;color:#333;width:38px;height:38px;border-radius:50%;font-size:17px;cursor:pointer}\n.ex-option h3{text-align:center;font-size:20px;font-weight:600;margin:34px 0 22px;color:#111}\n.ex-oplist,.ex-opsub{max-width:560px;margin:0 auto;border:1px solid #e3e5e8}\n.ex-opsub{display:none}\n.ex-opsub.on{display:block}\n.ex-oprow{display:flex;align-items:center;gap:14px;padding:15px 22px;border-bottom:1px solid #e3e5e8;font-size:16px;cursor:pointer;background:#fff;color:#111}\n.ex-oprow:last-child{border-bottom:none}\n.ex-oprow:hover{background:#f7f8fa}\n.ex-opsub .ex-oprow{justify-content:center}\n.ex-oprow input{position:absolute;opacity:0;pointer-events:none}\n.ex-oprow:has(input:checked){background:var(--primary-50);font-weight:700}\n.ex-opback{max-width:560px;margin:14px auto 0;text-align:center}\n.ex-opback button{border:1px solid #c6ccd4;background:#fff;border-radius:7px;padding:7px 18px;font:inherit;font-size:13.5px;cursor:pointer}\n#examRoot.ct-dark .ex-top,#examRoot.ct-dark .ex-foot,#examRoot.ct-dark .ex-bar,#examRoot.ct-dark .ex-main,#examRoot.ct-dark .ex-article,#examRoot.ct-dark .ex-qcol,#examRoot.ct-dark .ex-listen,#examRoot.ct-dark .ex-split{background:#161616;border-color:#5a5f66}\n#examRoot.ct-dark .ex-top{background:#161616}\n#examRoot.ct-dark .ex-top .ex-name,#examRoot.ct-dark .ex-top .ex-timer{color:#f2f2f2}\n#examRoot.ct-yellow .ex-top{background:#161616}\n#examRoot.ct-yellow .ex-top .ex-name,#examRoot.ct-yellow .ex-top .ex-timer{color:#f0e3a8}\n#examRoot.ct-yellow .ex-top small,#examRoot.ct-yellow .ex-part span{color:#c9bd85 !important}\n#examRoot.ct-yellow .ex-top,#examRoot.ct-yellow .ex-foot,#examRoot.ct-yellow .ex-bar,#examRoot.ct-yellow .ex-main,#examRoot.ct-yellow .ex-article,#examRoot.ct-yellow .ex-qcol,#examRoot.ct-yellow .ex-listen,#examRoot.ct-yellow .ex-split{background:#161616;border-color:#5a5f66}\n.ex-ctx.on{display:flex}\n.ex-ctx button{display:inline-flex;align-items:center;gap:5px;border:none;background:transparent;font:inherit;\n  font-size:13px;color:#111;padding:7px 10px;border-radius:6px;cursor:pointer;white-space:nowrap;min-height:36px}\n.ex-ctx button:hover{background:var(--primary-50);color:var(--primary-900)}\n.ex-ctx hr{flex:none;border:none;border-left:1px solid var(--line);width:0;height:20px;margin:0 3px}\n.ex-nav{flex:1;min-width:0;display:flex;align-items:center;gap:8px;min-height:22px}\n.ex-pg{flex:none;border:1px solid var(--n-400);background:#fff;border-radius:5px;padding:3px 9px;font:inherit;\n  font-size:12px;font-weight:600;color:#111;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:4px;line-height:1.35}\n.ex-pg:hover:not([disabled]){background:#f2f4f6}\n.ex-pg[disabled]{opacity:.4;cursor:default}\n.ex-pgar{color:var(--muted);font-size:13px;line-height:1}\n.ex-nav--plain .ex-nums{justify-content:center}\n.ex-num{position:relative;flex:none;width:26px;height:20px;border:none;background:none;padding:0;margin:0;\n  font:inherit;font-size:12.5px;font-weight:600;color:#111;cursor:pointer;font-variant-numeric:tabular-nums}\n.ex-num::before{content:\"\";position:absolute;left:4px;right:4px;top:0;height:2px;background:#c9ced6;border-radius:1px}\n.ex-num--done::before{height:2.5px;background:#111}\n.ex-num--cur{box-shadow:inset 0 0 0 1.5px #111;border-radius:3px}\n.ex-num--flag::after{content:\"\\u2691\";position:absolute;left:50%;top:-10px;transform:translateX(-50%);\n  font-size:10px;line-height:1;color:#b3261e;font-weight:400}\n.ex-num:hover{background:#eef0f2;border-radius:3px}\n.ex-num:hover{background:#eef0f2;border-radius:3px}\n/* W-WRTSHELL（10-25）这批原本是「手机值」却漏了 @media 外壳，桌面上也生效：\n   .ex-bar{flex-direction:column} 把底栏从横排掰成竖排两行（44px → 88px+），\n   .ex-top{flex-wrap:wrap} 把顶栏换行 —— 两者叠加让整个壳超过 100vh，\n   上下两条栏一起被视口裁掉（她截图那个样子）。\n   注入的 <style> 排在 head 最后、与 bank.html 的 .wt-bar 特异性同为 (0,1,0) → 注入的赢。\n   修法 = 把手机值收进 @media，桌面段（.ex-actions 布局 + 退出键配色）留在外面。 */\n.ex-top{display:flex;align-items:center;gap:12px;padding:4px 14px;background:#fff;border-bottom:1px solid var(--line);flex:none;min-height:36px}\n.ex-bar{flex:none;background:#eef0f2;border-top:1px solid #dfe3e8;display:flex;flex-direction:column;align-items:stretch}\n.ex-strip{flex:none;height:20px;display:flex;align-items:center;gap:6px;padding:0 14px;font-size:10.5px;line-height:1;color:#8b939b;white-space:nowrap;overflow:hidden}\n.ex-strip-b{font-weight:700;color:#5b6570;letter-spacing:.01em}\n.ex-strip-d{opacity:.55}\n.ex-strip-t{opacity:.85}\n[data-theme=\"dark\"] .ex-top{background:#161616;border-bottom-color:#3a3f45}\n[data-theme=\"dark\"] .ex-bar{background:#1c1e20;border-top-color:#3a3f45}\n[data-theme=\"dark\"] .ex-strip{color:#8a9199}\n[data-theme=\"dark\"] .ex-strip-b{color:#c7ccd3}\n.ex-bar-main{height:44px;max-height:44px;padding:0 12px;display:flex;flex-direction:row;align-items:center;gap:10px}.ex-actions{overflow:visible}@media(max-width:860px){.ex-bar{height:auto}.ex-bar-main{height:auto;min-height:44px;max-height:none;padding:6px 10px;gap:6px;flex-wrap:wrap}.ex-actions{gap:6px}.ex-actions .btn{height:38px;padding:0 12px;font-size:12.5px;border-radius:9px}.ex-strip{height:18px;padding:0 10px}}\n.ex-actions{display:flex;gap:8px;flex:none;justify-content:flex-end;align-items:center}\n.ex-actions .btn-ghost[data-exit]{border-color:var(--red,#d93025);color:#d93025}\n.ex-actions .btn-ghost[data-exit]:hover{background:#fdf3f2;border-color:#d93025;color:#d93025}\n@media(max-width:860px){\n.ex-top{flex-wrap:wrap;gap:8px}\n.ex-bar{padding:5px 8px 7px;gap:5px;flex-direction:column}\n.ex-pg{padding:4px 8px;font-size:11.5px;gap:4px}\n.ex-pg .ex-pgar{font-size:12px}\n.ex-nums{gap:1px}\n.ex-num{width:24px;font-size:12px}\n}\n@media(max-width:420px){\n.ex-pg{padding:4px 7px;font-size:11px}\n.ex-nums{justify-content:flex-start}\n}\n/* W-WRTSHELL §1.2：底栏补了 .ex-bar-main 行容器之后，.wt-bar 里那套 height/padding/\n   flex-direction 会和 .ex-bar-main 打架（.wt-bar 写在 bank.html:1095，先出现；布局属性\n   一律收掉，只留视觉：背景、边框、以及 .ex-pg 那套胶囊样式）。\n   🔴 这里**不能**再写 flex-direction:row —— 它会和 @media 里的 .ex-bar{column} 拼特异性（都是 (0,1,0)）\n   而它排在后面，手机上会赢 → 把手机底栏从竖排掰回横排（实测 B1 报红）。桌面本来就吃\n   flex-direction 的初始值 row，不用写。 */\n.wt-bar{height:auto;max-height:none;padding:0}\n/* MOCK-WRT-BAR-1（10-28 她报，10-30 施工）：Pause/Exit 要落右下角。\n   根因：.ex-bar-main 是 flex 0 1 auto，宽度只由内容撑开（桌面 1280 实测 489px，底栏 1265px），\n   .ex-actions 的 justify-content:flex-end 没有余量可用 → 三枚按钮停在左边。\n   手机更糟：<=860 时 .ex-bar-main 是竖排两行（约 76px），这条却把它钳在 44px，\n   动作那排整排溢出底栏下沿掉出视口（360/390/412 三档实测）。\n   修法：桌面让 main 撑满底栏宽度（高度仍 44 单行）；手机把高度钳制放开成 auto。\n   注：三枚按钮合计 293px，360 宽手机放不下「全在屏幕右半」，判据是\n   「底边回到视口内 + 右键贴底栏右内边距」，不是「都在屏幕右半」。 */\n.wt-bar > .ex-bar-main{height:44px;width:100%}\n/* MOCK-WRT-BAR-1（10-28 她报，10-30 施工）：手机档底栏三枚按钮没落在右下角，而是掉出视口。\n   根因是上面那条 .wt-bar > .ex-bar-main{height:44px} 没有 media 外壳 —— 桌面端 44px 单行是对的（nav 与 actions 并排），但 <=860 时 .ex-bar{flex-direction:column} 生效、main 变成竖排两行（导航 32 + 动作 32 + gap = 76px），而这条仍把它钳在 44px：底栏 44 / main 76 → 动作那排整排溢出底栏下沿，按钮 bottom 857 掉到 844 视口外（实测 360/390/412 三档全中，桌面 1280/1440 正常）。另外 main 只占 325px（没撑满 390 的底栏），.ex-actions 的 justify-content:flex-end 没有余量可用 → 按钮看着贴左下。修法：手机档把 main 的高度钳制放开成 auto，并让它撑满底栏宽度，flex-end 才真落到右侧。   三枚按钮合计 293px，360 宽手机物理上放不下「全部靠右半屏」，所以判据是「底边回到视口内 +右键贴底栏右内边距」，不是「都在屏幕右半」。 */\n@media(max-width:860px){\n.wt-bar > .ex-bar-main{height:auto;max-height:none;width:100%}\n}";
  document.head.appendChild(st);
}

/* ===== 10/20 writing shell fullscreen button (she approved Q2: put it left of ☰ in the top bar) =====
   Why writing needs its own copy: reading/listening fullscreen lives in js/bank.js (#exFsBtn + paintFsIcon),
   while writing uses the examShellHtml() shell in js/writing.js; the two shells don't reference each other — tested on 10/20,
   the writing top bar had hasFs:false (no fullscreen entry at all). The icon is **byte-for-byte identical** to bank.js's ICO_FULL/ICO_FULL_X
   (four corners pointing out / four corners pointing in), so all three channels look the same when clicked. */
/* ⚠️ Must be written as a **function**, not a var constant: ensureExamShell() is triggered synchronously in ready()
   (when document.readyState is already complete, ready is a synchronous callback), and at that point this file's top-level var assignments haven't run yet
   → var hoists to undefined → the top-bar button's innerHTML becomes the string "undefined" (actually hit this in testing).
   Function declarations are hoisted whole and their bodies are literals, so they have a value whenever called. */
/* UNIFIED-EXAM-UI-3 change 1 (10-31): fullscreen button switched to pure four-corner arrows, byte-identical to bank.js's ICO_FULL */
function wrtIcoFull(){ return '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H3v5"/><path d="M16 3h5v5"/><path d="M21 16v5h-5"/><path d="M3 16v5h5"/></svg>'; }
function wrtIcoFullX(){ return '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8h5V3"/><path d="M21 8h-5V3"/><path d="M16 21v-5h5"/><path d="M8 21v-5H3"/></svg>'; }
function wrtFsOn(){ return !!(document.fullscreenElement || document.webkitFullscreenElement); }
function paintWrtFsIcon(){
  var b = document.getElementById('wrtFsBtn'); if(!b) return;
  var on = wrtFsOn();
  b.innerHTML = on ? wrtIcoFullX() : wrtIcoFull();
  b.title = on ? 'Exit full screen' : 'Full screen';
  b.setAttribute('aria-label', b.title);
}
function wrtToggleFullscreen(){
  try{
    if(!wrtFsOn()){
      var d = document.documentElement;
      var req = d.requestFullscreen || d.webkitRequestFullscreen;
      if(req){ var r = req.call(d); if(r && r.catch) r.catch(function(){}); }
    } else {
      var ex = document.exitFullscreen || document.webkitExitFullscreen;
      if(ex){ var r2 = ex.call(document); if(r2 && r2.catch) r2.catch(function(){}); }
    }
  }catch(e){}
}
function wireWrtFs(){
  var fs = document.getElementById('wrtFsBtn');
  if(fs && !fs.__fsBound){ fs.__fsBound = true; fs.addEventListener('click', function(ev){ ev.preventDefault(); wrtToggleFullscreen(); }); }
  paintWrtFsIcon();
  if(!window.__WRT_FS_ICON){
    window.__WRT_FS_ICON = true;
    ['fullscreenchange','webkitfullscreenchange'].forEach(function(ev){ document.addEventListener(ev, paintWrtFsIcon); });
  }
}
/* 10/20: single-piece practice (non-sequential exam) puts a **non-clickable** current-task label on the left of the bottom bar —
   same look as the sequential exam's tabs; otherwise the bottom bar has only the three buttons on the right and nothing on the left, visually unbalanced. */
function wrtSyncStaticTask(partNo){
  if(WRT_FULL && WRT_FULL.active) return;
  var el = document.getElementById('examBarLeft');
  if(el) el.innerHTML = '<span class="ex-pg on ex-pg--static">Task ' + partNo + '</span>';
}

function examShellHtml(){
  /* 🔴 10/16 she: "sync the top and bottom bars to the reading interface — one button in the top-right for font and theme, and delete the third one for audio"
     → top/bottom bars changed to be **isomorphic** with the reading shell (bank.js shellHtml/barHtml): .ex-top (article name left | timer center | ☰ right)
       + .ex-bar (Task switcher slot left | Pause/Exit/Finish right, Exit with red outline, Finish solid teal — same as .ex-actions).
     Styles injected by wrtShellStyle() (synced value by value with bank.html's inline .ex-top/.ex-bar; also takes effect when writing.html has no inline CSS).
     Removed: Aa·Regular font-size button (moved into ☰ → Size), Exit full screen (top bar keeps only ☰), top-bar ⏸ icon (moved to bottom-bar Pause).
     All original ids retained (examTimerText/examFinish/examExit/examStepLabel…) → zero logic migration. */
  return `
    <header class="ex-top">
      <a class="ex-brand" href="home.html" title="yasihub.com" aria-label="yasihub.com">
        <i aria-hidden="true"><svg viewBox="0 0 512 512" width="16" height="16" fill="none"><g fill="#fff" stroke="#fff" stroke-width="38" stroke-linejoin="round" stroke-linecap="round"><path d="M256 136 L344 194 L256 252 L168 194 Z"/><path d="M160 304 L212 304 L256 362 L300 304 L352 304 L352 354 Q352 394 256 394 Q160 394 160 354 Z"/></g></svg></i>
        <span>yasihub.com</span>
      </a>
      <div class="ex-name">Writing</div>
      <span class="ex-timer" id="examTimerWrap"><span id="examTimerText">00:00:00</span></span>
      <div class="ex-icons">
        <button class="ex-ico ex-top-pause" id="examTimerBtn" type="button" title="Pause">暂停</button>
        <span class="ex-saved" id="wtSaved" hidden>Saved</span>
        <button class="ex-ico ex-toolbtn" id="wrtFsBtn" type="button" title="Full screen" aria-label="Full screen">${wrtIcoFull()}</button>
        <button class="ex-ico ex-menubtn" type="button" title="Option"><svg class="p0-ic" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
      </div>
    </header>

    <div class="exam-body">
      <section class="task-band" aria-labelledby="examPartLabel">
        <h1 class="exam-part" id="examPartLabel">Task 2</h1>
        <p class="exam-instr" id="examInstr">You should spend about 40 minutes on this task. Write at least 250 words.</p>
      </section>
      <div class="exam-split">
        <article class="exam-q">
          <div class="exam-q-body-wrap" id="examQBodyWrap">
            <p class="exam-q-lead">Write about the following topic:</p>
            <div class="exam-q-body" id="examQuestion"></div>
            <p class="exam-q-note" id="examQNote"></p>
          </div>
          <details class="exam-essay-fold" id="examEssayFold" hidden>
            <summary class="exam-essay-fold-sum">My response</summary>
            <div class="exam-essay-orig" id="examEssayOrig"></div>
          </details>
        </article>

        <div class="exam-a">
          <textarea id="examEssay" class="exam-textarea" placeholder="Type your response here..."></textarea>
          <div class="exam-a-foot" id="examAFoot">
            <span class="exam-wc" id="examWordCount">Word count: 0</span>
          </div>
          <div id="examResult" class="tpl-score" hidden></div>
        </div>
      </div>
    </div>

    <!-- W-WRTSHELL（10-25）：底栏补 .ex-bar-main 行容器 —— 与阅读/听力壳（js/bank.js:1398）
         同构，「导航 + 动作」两块的横向布局归它管，.wt-bar 只留视觉。
         原来靠 .wt-bar{flex-direction:row} 硬掰成横排，而注入样式的 .ex-bar{flex-direction:column}
         与它特异性相同、又排在 head 最后 → 注入的赢 → 底栏变竖排两行 → 壳超 100vh、上下栏被裁掉。 -->
    <footer class="ex-bar wt-bar">
      <div class="ex-bar-main">
        <div class="ex-nav wrt-nav" id="exNavW">
          <span class="exam-step" id="examStepBadge" hidden>2</span>
          <span class="exam-step-label" id="examStepLabel" hidden>Task 2</span>
          <div class="ex-pgs" id="examBarLeft"><span class="ex-pg on ex-pg--static">Task 2</span></div>
        </div>
        <div class="ex-actions">
          <button type="button" class="btn btn-ghost" id="examExit">Exit</button>
          <button type="button" class="btn btn-primary" id="examFinish">Finish section</button>
        </div>
      </div>
    </footer>

    <!-- 10/8 她拍板：到点不再强制停笔，弹框让她自己选（提交 / 继续写）——英文保持沉浸 -->
    <div id="examTimeUpModal" class="exam-tu-overlay" hidden>
      <div class="exam-tu-card">
        <p class="exam-tu-title">Time is up!</p>
        <p class="exam-tu-sub" id="examTuWords"></p>
        <div class="exam-tu-actions">
          <button type="button" class="btn-exam-ghost" id="examTuSubmit">Submit now</button>
          <button type="button" class="btn-exam-exit" id="examTuKeep">Keep writing</button>
        </div>
      </div>
    </div>`;
}
function ensureExamShell(){
  /* WL-1 (10-25): inject the computer-based exam shell styles first; the order must be before filling the DOM.
     Measured baseline without injection: .ex-bar-main height 54 (bank is 44) · .ex-top is a bare block at 77px ·
     three bottom-bar buttons 21px tall / 2px default border / 0 radius · #wrtShellStyle doesn't exist.
     Inject only when "this page lacks bank's inline baseline styles": bank.html already has .ex-bar-main{height:44px} at :792
     and .wt-bar at :1101; the injected .wt-bar{padding:0} would override its 0 22px padding (visual regression).
     Criterion is "does the stylesheet contain that baseline rule": the DOM isn't filled yet (can't use measured heights),
     and the current filename can't be used either (soft navigation only swaps main; location lags behind). */
  var hasBankBase = false;
  try{
    for(var si = 0; si < document.styleSheets.length; si++){
      var sh = document.styleSheets[si], rules = null;
      try{ rules = sh.cssRules; }catch(e){ continue; }
      if(!rules) continue;
      for(var ri = 0; ri < rules.length; ri++){
        var r = rules[ri];
        if(!r || !r.selectorText) continue;
        if(/^\.ex-bar-main$/.test(r.selectorText.trim()) &&
           /height\s*:\s*\d/.test((r.style && r.style.cssText) || '')){ hasBankBase = true; break; }
      }
      if(hasBankBase) break;
    }
  }catch(e){}
  if(!hasBankBase){
    try{ wrtShellStyle(); }catch(e){ console.warn('[wrt] 机考壳样式注入失败', e); }
  }

  const host = document.getElementById('examPractice');
  if(!host || host.getAttribute('data-shell') === '1'){
    /* 10/20: when the shell already exists, still refresh the fullscreen icon (after entering/exiting fullscreen and returning to the exam, the icon must reflect the current state) */
    if(host) wireWrtFs();
    return false;             /* Nothing newly created: the caller uses this to decide whether to rebind listeners */
  }
  host.innerHTML = examShellHtml();
  host.setAttribute('data-shell', '1');
  wireWrtFs();          /* 10/20 she Q2: the fullscreen button left of ☰ in the top bar (bind click + refresh current icon state) */
  return true;              /* A new shell was created this time → all nodes are new; old listeners are gone with the old nodes */
}

/* ===== WRT-PANE-SHELL-GAP-1 (11-01) writing pane shell lost after soft navigation =====
   Symptom (dug out on a real machine by acceptance probe B1): soft-navigate back to the mechanics page then back to the question bank, switch to the writing tab,
   click "Full writing mock exam / Writing single piece" → the timer-choice dialog pops up normally, and nothing happens after choosing.

   🔴 Root cause (measured, not guessed): bank.js's _wrtLoadOnce has a gate that "already loaded, so don't append again"
   (`if(typeof window.renderExamList === 'function') return Promise.resolve();`,
   rationale in the comment there: writing.js has top-level consts, and re-executing throws already declared).
   So after soft navigation replaces the entire <main>:
     · #examPractice becomes the **empty container** in bank.html (data-shell gone, #examInstr all gone)
     · writing.js doesn't re-run → the bindExam() call in ready() doesn't re-run either
     · Result: the shell can never be restored; `$('#examInstr').textContent = …` in openExamDirect throws TypeError,
       #examHome is already hidden and #examPractice is blank → the pane is stuck, and Exit has no listener either (clicking does nothing in testing).
   Measured evidence (after one round trip): data-shell=null, #examInstr=false, childCount=0,
   while window.renderExamList is still a function and there are still 3 data-late scripts — the scripts are there, the artifacts are there, the shell is gone.

   Fix = idempotent re-entry: new shell = new nodes → must rebind the whole set; old shell = already bound → don't touch a single character.
   Using element state here instead of a global flag is exactly right: the shell only disappears when soft navigation swaps main,
   and "it disappeared" is precisely the only moment rebinding is needed (only scenarios like the top bar that rebuild innerHTML every round can't use element markers). */
function ensureExamPane(){
  var host = document.getElementById('examPractice');
  if(!host) return false;
  var hadShell = host.getAttribute('data-shell') === '1';
  if(hadShell){
    ensureExamShell();       /* Shell present: just refresh the fullscreen icon in passing; don't rebind */
    return false;
  }
  bindExam();                /* Shell absent (first page entry or just cleared by soft navigation) → inject + rebind the whole set */
  return true;
}
window.wrtEnsurePane = ensureExamPane;

function bindExam(){
  ensureExamShell();   // Inject the computer-based exam shell first (shared by both pages, see above) — must be before any access to #examPractice's children
  const f = $('#examFilter');
  const sf = $('#examSubFilter');
  const updateSubOptions = () => {
    if(!sf) return;
    const val = f ? f.value : 'all';
    let opts = '<option value="all">所有题型</option>';
    if(val === 'big'){
      opts += '<option value="观点型">观点型</option>'
            + '<option value="讨论型">讨论型</option>'
            + '<option value="优缺点型">优缺点型</option>'
            + '<option value="双问题型">双问题型</option>'
            + '<option value="Report">Report</option>';
    } else if(val === 'small'){
      opts += '<option value="动态图">动态图</option>'
            + '<option value="静态图">静态图</option>'
            + '<option value="地图题">地图题</option>'
            + '<option value="流程图">流程图</option>';
    }
    sf.innerHTML = opts;
    sf.value = 'all';
  };
  /* M-3 (10-24): sync the two selects' options into text chips.
     🔴 Not one line of filtering logic changed — the select stays in the DOM (just hidden); clicking a chip = write value + dispatch change,
        the existing listeners in the next two lines run as-is (renderExamList / updateSubOptions both read select.value).
     Must be called after every updateSubOptions (the sub-type row is dynamic; essay vs. letter options differ). */
  const syncFilterChips = () => {
    [['#examFilter', '#examFilterChips'], ['#examSubFilter', '#examSubFilterChips']].forEach(([selSel, chipSel]) => {
      const sel = $(selSel), wrap = $(chipSel);
      if(!sel || !wrap) return;
      wrap.innerHTML = Array.from(sel.options).map(o =>
        `<button type="button" class="wrt-chip${o.value === sel.value ? ' active' : ''}" data-v="${escapeHtml(o.value)}">${escapeHtml(o.textContent)}</button>`
      ).join('');
      /* Binding: bind only once (marked with __m3Bound so soft-navigation re-runs don't stack) */
      if(!wrap.__m3Bound){
        wrap.__m3Bound = true;
        wrap.addEventListener('click', (e) => {
          const b = e.target.closest('.wrt-chip');
          if(!b) return;
          e.preventDefault();
          sel.value = b.dataset.v;
          wrap.querySelectorAll('.wrt-chip').forEach(c => c.classList.toggle('active', c === b));
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        });
      }
    });
  };
  if(f){ f.addEventListener('change', () => { updateSubOptions(); syncFilterChips(); renderExamList(); }); }
  if(sf){ sf.addEventListener('change', renderExamList); }
  updateSubOptions();
  syncFilterChips();

  const exitExam = () => {
    // Auto-save the draft before exit (only when there is content) — extracted into examSaveDraft on 9/30; also save when stopping writing
    examSaveDraft();
    examResetLock();
    examStopTimer();
    document.body.classList.remove('exam-fullscreen');
    examExitLock(true);   /* 🔴 10/20: actually leaving the writing exam → unlock navigation + cancel SW protection + execute pending refresh */
    $('#examPractice').hidden = true;
    /* 🔴 WRT-PANEL-FIX (10-27 she: "what did you people do, the whole writing feature is unusable, don't fix things blindly"):
       This closes out WRT-SPACE-1 — that change made openExam open the outer #examPanel (which had been missed),
       but **didn't correspondingly close it on exit**. So after leaving the exam room #examPanel still sat in the "expanded" state on top of
       the template page; when the user clicks the "scoring" tab again, the scoring panel is covered by it → the page looks completely blank,
       which she experienced as "the whole writing feature is unusable".
       Add the closing here, strictly paired with openExam's opening. */
    /* 🔴 MOCK-WRT-EXIT-BLANK-1 (10-29 she: "exiting the writing mock exam turns into a blank page"):
       The premise of the fix above only holds for **writing.html** — there #examPanel is an overlay container directly under main
       (`<div id="examPanel" hidden>` containing #examHome/#examPractice),
       and the flat page body is outside it, so closing it is only natural.
       But **bank.html's #examPanel is the content container of the writing pane**
       (`#pane-writing > #examPanel`, containing the real-question list #examHome) —
       closing it = the entire writing tab is left with an empty pane, and the page body height collapses to 158px,
       exactly the blank page she captured in her screenshot, "only the top bar + stats bar left".
       Criterion: closest('.mock-pane') — if #examPanel lives inside a mock-pane, it's a content container and must not be closed.
       (writing.html has no .mock-pane, so behavior is unchanged from before.) */
    const _panel = $('#examPanel');
    if(_panel && !_panel.closest('.mock-pane')) _panel.hidden = true;
    /* WRT-PENDANT-1: put the result area away on exit. Otherwise the "grading in progress" placeholder stays here,
       and the next time you enter the exam room you first see last session's still-animating three dots, as if it's stuck. */
    const _er = $('#examResult'); if(_er){ _er.innerHTML = ''; _er.hidden = true; }
    /* 10/8: self-practice questions return to the scoring panel (the question box stays); the real-question flow goes back to the list as before.
       10/8 she requested: after exiting fullscreen, the essay syncs back to the scoring panel's input box —
       only overwrite when there is content and it's genuinely different (to avoid wiping out the outer content she already pasted); dispatch input so the word-count badge refreshes too. */
    if(examTimer.cur && examTimer.cur.viewRec){ switchWriteTab('score'); }
    else if(examTimer.cur && examTimer.cur.custom){
      const ee = $('#examEssay'), se = $('#scoreEssay');
      if(ee && se && ee.value.trim() && se.value.trim() !== ee.value.trim()){
        se.value = ee.value;
        se.dispatchEvent(new Event('input', { bubbles: true }));
      }
      switchWriteTab('score');
    }
    else $('#examHome').hidden = false;
  };
  const back = $('#examBack');
  if(back) back.addEventListener('click', exitExam);
  const exitBtn = $('#examExit');
  if(exitBtn) exitBtn.addEventListener('click', exitExam);
  /* 10/16: Exit full screen / Aa font-size buttons removed (top bar keeps only ☰; font size/theme are in the ☰ panel) */

  const finish = $('#examFinish');
  if(finish) finish.addEventListener('click', () => {
    /* 10/14 full essay mock exam: submitting Task 1 doesn't exit, it switches straight to Task 2 (60 minutes total shared) */
    if(writingFullAdvance()) return;
    examStopAndScore();
  });

  const tb = $('#examTimerBtn');
  if(tb) tb.addEventListener('click', () => {
    if(examTimer.running){ examPauseTimer(); tb.textContent = '继续'; }
    else { examResumeTimer(); tb.textContent = '暂停'; }
  });
  /* 10/8: time-up dialog with two choices (the exam-mode checkbox and unlock button retired with the forced-stop mechanism) */
  const tuSubmit = $('#examTuSubmit');
  if(tuSubmit) tuSubmit.addEventListener('click', examTimeUpSubmit);
  const tuKeep = $('#examTuKeep');
  if(tuKeep) tuKeep.addEventListener('click', examTimeUpKeep);
  const essay = $('#examEssay');
  if(essay) essay.addEventListener('input', () => {
    const n = wtCountWords(essay.value);
    examShowCount(n, examTimer.cur ? examTimer.cur.kind : 'big');
  });
  const sb = $('#examScoreBtn');
  if(sb) sb.addEventListener('click', examStopAndScore);

}

/* ===== 10/15 add Option panel to writing mock exam (☰ → Colour / Size) =====
   She: "doesn't that framework have an option thing? you didn't do that either" — reading/listening top bars have ☰ (Colour/Size/Audio),
   writing didn't. Add the same here (writing has no audio, so only Colour + Size).
   Styles reuse bank.html's .ex-option/.ex-oprow (the writing pane inside bank uses bank.html's CSS). */
function wrtInjectOption(){
  if(document.getElementById('exOptionPanel')) return;
  var panel = document.createElement('div');
  panel.className = 'ex-option';
  panel.id = 'exOptionPanel';
  panel.innerHTML =
      '<button type="button" class="ex-opx" data-opclose>\u2715</button>'
    + '<h3>Options</h3>'   /* 10/22 official cross-check: the heading is the plural Options */
    + '<div class="ex-oplist" id="exOptMain">'
    +   '<div class="ex-oprow" data-sub="colour">Colour<span class="ar">\u203A</span></div>'
    +   '<div class="ex-oprow" data-sub="size">Size<span class="ar">\u203A</span></div>'
    + '</div>'
    + '<div class="ex-opsub" id="exOptColour">'
    +   '<label class="ex-oprow" data-theme=""><input type="radio" name="exCt" value="light" checked> Black on white</label>'
    +   '<label class="ex-oprow" data-theme="dark"><input type="radio" name="exCt" value="dark"> White on black</label>'
    +   '<label class="ex-oprow" data-theme="yellow"><input type="radio" name="exCt" value="yellow"> Yellow on black</label>'
    + '</div>'
    + '<div class="ex-opsub" id="exOptSize">'
    +   '<label class="ex-oprow" data-fs=""><input type="radio" name="exTs" value="regular" checked> Regular</label>'
    +   '<label class="ex-oprow" data-fs="large"><input type="radio" name="exTs" value="large"> Large</label>'
    +   '<label class="ex-oprow" data-fs="xl"><input type="radio" name="exTs" value="xl"> Extra large</label>'
    + '</div>'
    + '<div class="ex-opback"><button type="button" data-opback>\u2039 Back</button></div>';
  var root = document.getElementById('examPanel') || document.getElementById('examPractice') || document.body;
  root.appendChild(panel);
  /* Add ☰ button to the top bar (the left side of the writing top bar was originally empty) */
  var head = document.querySelector('#examPractice .ex-top .ex-icons');
  if(head && !head.querySelector('.ex-menubtn')){
    head.removeAttribute('aria-hidden');   /* 10/15 originally aria-hidden=true; putting buttons inside would make them invisible to screen readers */
    var btn = document.createElement('button');
    btn.className = 'ex-ico ex-menubtn';
    btn.type = 'button';
    btn.title = 'Option';
    btn.setAttribute('aria-label', 'Option');
    btn.innerHTML = '<svg class="p0-ic" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
    head.appendChild(btn);
  }
  /* 10/15 switched to element-level binding (panel-level delegation tested as ineffective in soft-navigation/eval environments; removed) */
  wrtBindOption();
}

/* 10/15 Option panel element-level binding */
function wrtBindOption(){
  var panel = document.getElementById('exOptionPanel');
  if(!panel || panel.__bound) return;
  panel.__bound = true;
  panel.querySelectorAll('.ex-oprow[data-sub]').forEach(function(row){
    row.addEventListener('click', function(ev){
      ev.stopPropagation();
      var key = row.getAttribute('data-sub');
      var main = document.getElementById('exOptMain');
      if(main) main.style.display = 'none';
      panel.querySelectorAll('.ex-opsub').forEach(function(x){
        x.style.display = (x.id === 'exOpt' + key.charAt(0).toUpperCase() + key.slice(1)) ? 'block' : 'none';
      });
      var back = panel.querySelector('[data-opback]'); if(back) back.style.display = '';
    });
  });
  panel.querySelectorAll('[data-opback]').forEach(function(b){
    b.addEventListener('click', function(ev){
      ev.stopPropagation();
      var m = document.getElementById('exOptMain'); if(m) m.style.display = '';
      panel.querySelectorAll('.ex-opsub').forEach(function(x){ x.style.display = 'none'; });
      b.style.display = 'none';
    });
  });
  var oc = panel.querySelector('[data-opclose]');
  if(oc) oc.addEventListener('click', function(ev){ ev.stopPropagation(); panel.classList.remove('on'); });
  /* 10/15 ☰ is in the top bar, not inside the panel — the original lookup inside the panel was always null (☰ could never open the panel); changed to look in the top bar */
  var mb = document.querySelector('#examPractice .ex-top .ex-menubtn');
  if(mb && !mb.__wrtBound){
    mb.__wrtBound = true;
    mb.addEventListener('click', function(ev){
      ev.stopPropagation();
      panel.classList.toggle('on');
      if(panel.classList.contains('on')){
        /* Reopening from a submenu returns to the root level; the root level has no previous level to go back to, so Back must be hidden. */
        var m = document.getElementById('exOptMain'); if(m) m.style.display = '';
        panel.querySelectorAll('.ex-opsub').forEach(function(x){ x.style.display = 'none'; });
        var back = panel.querySelector('[data-opback]'); if(back) back.style.display = 'none';
        wrtOptionSync();
      }
    });
  }
  panel.querySelectorAll('input[name="exCt"]').forEach(function(r){
    r.addEventListener('change', function(){ if(r.checked) wrtThemeSet(r.value); });
  });
  panel.querySelectorAll('input[name="exTs"]').forEach(function(r){
    r.addEventListener('change', function(){ if(r.checked) wrtSizeSet(r.value); });
  });
}

/* WRT-TIP-1b (10-27 rework): .mk green block hover tooltip flip to prevent clipping
   Default ::after anchors top-left (left:0 / bottom: calc(100% + 8px)).
   Two checks combined:
   ① Vertical (kept): mark's top distance to viewport < 80px → data-flip=1 (flip below)
   ② Horizontal (new): mark's right edge + tooltip width 280 + padding 8 > nearest container's right edge
     → data-flipx=1 (anchor right, don't extend left into the right column)
   Nearest container = walk up from the mark to the first ancestor with "position:relative/absolute/fixed
   or overflow not visible" — review view .sr-left / mock exam view .exam-q
   are both independent panels with the right column beside them, so viewport width can't be used.
   Delegated on document, so both pages (writing.html + bank.html writing modal) get it. */
function _findTipContainer(el){
  var cur = el;
  while(cur && cur !== document.body && cur !== document.documentElement){
    var cs = null;
    try{ cs = getComputedStyle(cur); }catch(_){}
    if(cs){
      var pos = cs.getPropertyValue('position');
      var ox = cs.getPropertyValue('overflow-x');
      if(pos === 'relative' || pos === 'absolute' || pos === 'fixed' || pos === 'sticky') return cur;
      if(ox && ox !== 'visible') return cur;
    }
    cur = cur.parentElement;
  }
  return document.documentElement;
}
document.addEventListener('mouseover', function(ev){
  var m = ev.target.closest && ev.target.closest('mark.mk[data-tip]');
  if(!m) return;
  var rect = m.getBoundingClientRect();
  var spaceAbove = rect.top;
  m.setAttribute('data-flip', spaceAbove < 80 ? '1' : '0');
  // Horizontal: find the nearest container, compute the right edge
  var container = _findTipContainer(m);
  var cRect = container.getBoundingClientRect();
  var rightEdge = rect.right + 288;   // Tooltip width 280 + padding 8
  var cRight = cRect.right;
  if(rightEdge > cRight){ m.setAttribute('data-flipx', '1'); }
  else{ m.removeAttribute('data-flipx'); }
});
document.addEventListener('mouseout', function(ev){
  var m = ev.target.closest && ev.target.closest('mark.mk[data-tip]');
  if(m){ m.removeAttribute('data-flip'); m.removeAttribute('data-flipx'); }
});


