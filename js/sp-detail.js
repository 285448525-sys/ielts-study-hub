/* === js/sp-detail.js · Speaking page Section F: detail page and saving ===
 *
 * 10-24 T-009 S-5: moved verbatim from js/speaking.js; the function bodies were not changed by a single character.
 * This file is taken from 12 segments / 761 lines of speaking.js.
 *
 * Content inventory:
 *   addLogicSteps / updateWordCount / appendStoryTools / tdSpeakRate   small display-layer helpers for the detail page
 *   openDetail                                                        **515 lines**, only the file address is swapped; the function body is never split
 *   spGoPracticeCat / gotoNextTopic / spBackToListWithFeedback         in-page navigation on the detail page
 *   saveDetail / deleteSpeaking                                       saving and deletion
 *   matLoadStore / matAddDetailBits                                    reading/writing the material library (called by Section G's chaining)
 *
 * 🔴 Red line 1: only the file address is swapped; the function bodies are unchanged by a single character (the sole T-009 requirement).
 * 🔴 Red line 2: all top-level declarations must use var / function —— soft navigation re-runs each file via window.eval,
 *   const only lives in the lexical scope of that one eval, and becomes undefined in a neighboring file.
 *   (const/let inside function bodies are unaffected; this file keeps them as-is.)
 * 🔴 Red line 3: no BOM.
 *
 * Dependencies (global functions; called only after all defer scripts have finished executing, so order does not matter):
 *   F → A ×4 · F → I ×4 · F → G ×2 · F → J ×2 · F → H ×2 · F → E ×2 · F → K ×1
 *   (there are cycles F↔E / F↔G / F↔I / F↔J / I↔J / G↔F, which do not block —— everything relies on defer having fully loaded before the calls)
 *
 * Load position: in speaking.html, placed after sp-diag.js and before speaking.js (F is the topmost domain).
 */
/* T-017d: the chaining logic is stored in the data as a single whole block of text (j.logicChain / j.mappingZh), not an array.
   The design spec requires numbered step blocks → here we cut it into several lines by sentence-ending punctuation / newlines / semicolons and wrap them as .td-step,
   adding .td-plain on the outer layer so CSS takes the "line-by-line numbering" branch.
   If it cannot be cut into 2 lines, keep the whole block as-is —— never force the split, so as not to break a sentence apart.
   Pure display layer: only reads the DOM text and rebuilds it; no data field is touched. */
function addLogicSteps(root){
  if(!root) return;
  root.querySelectorAll('.mat-logic').forEach(box => {
    if(box.dataset.tdSteps === '1') return;
    if(box.querySelector('li, .td-step')) { box.dataset.tdSteps = '1'; return; }
    const raw = (box.textContent || '').trim();
    if(!raw) return;
    let parts = raw.split(/\n+/).map(x => x.trim()).filter(Boolean);
    if(parts.length < 2){
      parts = raw.split(/(?<=[。；;！!？?])\s*/).map(x => x.trim()).filter(Boolean);
    }
    if(parts.length < 2) return;   // One sentence is enough; do not force the split
    box.classList.add('td-plain');
    box.innerHTML = parts.map(x => '<div class="td-step">' + escapeHtml(x) + '</div>').join('');
    box.dataset.tdSteps = '1';
  });
}

/* T-017d: answer word count. Computed on the fly, no dependency pulled in. */
function updateWordCount(){
  const ta = document.getElementById('p2Ans');
  const out = document.getElementById('p2WordCount');
  if(!out) return;
  const t = ta ? String(ta.value || '').trim() : '';
  const n = t ? t.split(/\s+/).filter(Boolean).length : 0;
  out.innerHTML = '已写 <b>' + n + '</b> 词 · 目标 220';
}

/* T-017d: the four toolbar buttons at the bottom of the chaining source text (design spec ⑤).
   The existing rendering already provides "copy / read aloud / keywords"; here we **only add the two missing ones**:
     · Adjust speech rate —— a three-step loop 0.7 → 1.0, state stored on el.dataset.tdRate (affects reading only, does not change data)
     · Show Chinese reference —— collapsible display of mappingZh (the chaining thoughts, which were always meant for Chinese readers); if absent, the whole button is not rendered
   No existing button or id is touched. */
function appendStoryTools(root, s, j){
  if(!root) return;
  const story = root.querySelector('.mat-story-en');
  if(!story) return;
  if(root.querySelector('.td-story-tools')) return;   // Already added
  const bar = document.createElement('div');
  bar.className = 'td-story-tools';

  /* The four buttons from design spec ⑤: read full text aloud / copy English / adjust speech rate / show Chinese reference.
   The first two already exist in the current rendering (in the card header's mp-actions, ids storySpeakBtn / storyCopyBtn),
   but the design spec requires them to sit in the toolbar **below the source text** → here we make two **forwarding buttons**;
   clicking them dispatches a click to the original buttons, so the read-aloud/copy logic is unchanged line for line and no original id is touched. */
  const mkForward = (id, label) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'td-tbtn';
    b.id = id;
    b.textContent = label;
    b.addEventListener('click', () => {
      const src = document.getElementById(id === 'tdCopyBtn' ? 'storyCopyBtn' : 'storySpeakBtn');
      if (src) src.click();
      else toast('这版稿子没有可朗读/复制的英文');
    });
    return b;
  };
  bar.appendChild(mkForward('tdSpeakBtn', '朗读全文'));
  bar.appendChild(mkForward('tdCopyBtn', '复制英文'));

  // Speech rate: three-step loop
  const rates = [0.7, 0.85, 1];
  const rateBtn = document.createElement('button');
  rateBtn.type = 'button';
  rateBtn.className = 'td-tbtn ghost';
  rateBtn.id = 'tdRateBtn';
  const paint = () => {
    const r = Number(root.dataset.tdRate || 0.85);
    rateBtn.textContent = '语速 ' + r.toFixed(2) + '×';
  };
  paint();
  rateBtn.addEventListener('click', () => {
    const cur = Number(root.dataset.tdRate || 0.85);
    const i = rates.indexOf(cur);
    const next = rates[(i + 1 + rates.length) % rates.length];
    root.dataset.tdRate = String(next);
    paint();
    toast('朗读语速 ' + next.toFixed(2) + '×');
  });
  bar.appendChild(rateBtn);

  // Chinese reference: only appears when mappingZh exists
  const zh = j && (j.mappingZh || (j.logicChain ? j.logicChain : ''));
  if(zh){
    const zhBtn = document.createElement('button');
    zhBtn.type = 'button';
    zhBtn.className = 'td-tbtn ghost';
    zhBtn.id = 'tdZhBtn';
    zhBtn.textContent = '看中文对照';
    const box = document.createElement('div');
    box.className = 'td-zhbox';
    box.hidden = true;
    box.innerHTML = String(zh).split(/\n+/).filter(Boolean).map(x => '<p>' + escapeHtml(x) + '</p>').join('');
    zhBtn.addEventListener('click', () => {
      box.hidden = !box.hidden;
      zhBtn.textContent = box.hidden ? '看中文对照' : '收起中文';
    });
    bar.appendChild(zhBtn);
    story.insertAdjacentElement('afterend', bar);
    bar.insertAdjacentElement('afterend', box);
    return;
  }
  story.insertAdjacentElement('afterend', bar);
}

/* Pass the speech rate to TTS when reading aloud (default 0.95, consistent with the whole site; the user's value is used only if they have changed it) */
function tdSpeakRate(){
  const root = document.getElementById('aiResult');
  const v = root ? Number(root.dataset.tdRate || 0) : 0;
  return (v >= 0.5 && v <= 1.5) ? v : 0.95;
}

function openDetail(id){
  const s = DATA.speaking.find(x => x.id === id);
  if(!s) return;
  __clearP2Timer();   // Fix(f): when switching topic / re-entering the detail page, first stop the leftover 2-minute countdown from the previous question
  curDetailId = id;
  $('#listView').hidden = true;
  $('#detailView').hidden = false;

  const title = s.titleEn || s.title || '';
  /* 10/2 (she approved): the detail header keeps only the main title —— the kicker (SPEAKING·PART x) / Chinese subtitle / tag row / average-score row are all deleted
     10-23 T-017d: the design spec brought part of it back —— three small tags (P2 / person / high-frequency) + a 23px title,
     with the Chinese subtitle staying in the question header. Tags are rendered **only when the data actually has them**; if absent, they are not rendered, never fabricated. */
  const __chips = [];
  if(s.type) __chips.push('<span class="td-chip part">' + escapeHtml(s.type) + '</span>');
  if(s.category) __chips.push('<span class="td-chip cat">' + escapeHtml(s.category) + '</span>');
  if(s.frequency) __chips.push('<span class="td-chip freq">' + escapeHtml(s.frequency) + '</span>');
  let html = '<div class="sp-topic-block">'
    + (__chips.length ? '<div class="td-chips">' + __chips.join('') + '</div>' : '')
    + '<div class="sp-detail-title">' + escapeHtml(title) + '</div>'
    + (s.promptZh ? '<div class="sp-detail-zh">' + escapeHtml(s.promptZh) + '</div>' : '')
    + '</div>';

  // P1 question list (each question can be opened + recorded + diagnosed); 9/15 Zhizhi: deleted the "Part 1 sub-questions…" explanation line
  if(s.type === 'P1' && s.questions && s.questions.length){
    html += '<ol class="sp-q-list">';
    s.questions.forEach((q, i) => { html += questionItemHtml(q, i, s); });
    html += '</ol>';
  }

  // P2 single-window answering (not split into sub-questions, answered all at once in 2 minutes)
  if(s.type === 'P2'){
    // P2 prompt card: the question + You should say: sub-prompts are merged into the same sp-prompt block with a white background and black text (consistent with the official question card)
    /* T-017d: the question + You should say are merged into one card; the four sub-prompts are turned into a numbered circle list.
       The Chinese subtitle has already been moved into the question header card, so it is not repeated here. */
    if(s.promptEn || (s.youShouldSay && s.youShouldSay.length)){
      html += '<div class="sp-prompt">';
      if(s.promptEn) html += '<div class="td-ysay-t">题目</div><div style="margin-bottom:12px">' + escapeHtml(s.promptEn) + '</div>';
      if(s.youShouldSay && s.youShouldSay.length){
        html += '<div class="td-ysay-t">You should say</div>'
          + '<div class="sp-ysay-list">'
          + s.youShouldSay.map(b => '<div>' + escapeHtml(b) + '</div>').join('')
          + '</div>';
      }
      html += '</div>';
    }

    /* T-017d: lift the answer card visually (light brand-colored card header + heavier shadow), so it is distinguishable at a glance from the "for reference" chaining card above.
       🔴 The card header is a newly added decorative layer that carries no logic; all business ids below are kept as-is, in the same order. */
    html += '<div class="sp-p2-answer">';
    html += '<div class="td-anshead">'
      +   '<span class="ic" aria-hidden="true">'
      +     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>'
      +   '</span>'
      +   '<h2>你的作答</h2>'
      +   '<span class="sub">照着上面串题原文讲一遍，或者用自己的话</span>'
      + '</div>';
    html += '<div class="td-ansbody">';
    // design/17 3.3: one-sentence note (stored in answers.p2.note, debounced 600ms cloud sync)
    html += '<input class="pd-input sp-note-input" id="p2Note" placeholder="一句话备注（提醒自己怎么答、用什么例子）" autocomplete="off">';
    html += '<textarea class="sp-ans" id="p2Ans" placeholder="在这里写下你的 Part 2 回答，目标讲满 2 分钟（约 220–260 词）…"></textarea>';
    html += '<div class="sp-q-btns">';
    html += '<button class="sp-diag" id="p2Diag" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:15px;height:15px;flex:none"><path d="M12 2l2.4 5.1 5.6.8-4 4.1 1 5.6-5-2.7-5 2.7 1-5.6-4-4.1 5.6-.8z"/></svg>AI 纠错</button>';
    html += '<button class="sp-ans-clear" id="p2Clear" type="button">清空</button>';
    html += '<button class="sp-timer-btn" id="p2TimerBtn" type="button" title="开始 2 分钟倒计时，逼自己讲满 2 分钟"><svg class="sp-timer-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2"/><path d="M9 2h6"/></svg>2分钟</button>';
    html += '<span class="sp-timer-display" id="p2TimerDisplay" hidden>02:00</span>';
    // T-017d: word count (computed on the fly, no new dependency; textarea.value.trim().split(/\s+/).length)
    html += '<span class="td-wordcount" id="p2WordCount">已写 <b>0</b> 词 · 目标 220</span>';
    html += '</div>';
    html += '<div class="sp-q-result" id="p2Result"></div>';
    html += '<div class="sp-rec-list" id="p2Records"></div>';
    html += '</div>';
    html += '</div>';
  }

  // P2 chaining material (logic + source text): comes from the AI chaining plan and is auto-filled; from design/82 the whole block is folded into the "More tools" collapse area
  if(s.type === 'P2'){
    // design/82: the collapse group default state is computed from the data (not persisted, recomputed every time the detail page is entered) ——
    // A chaining draft already exists → group A defaults to open; P3 questions already exist → group B defaults to open; group C is always collapsed by default
    const __p2a = (s.answers && s.answers.p2) || {};
    const storyHas = !!__p2a.aiStoryLink;
    const p3Has = !!(__p2a.p3 && Array.isArray(__p2a.p3.questions) && __p2a.p3.questions.length);
    const linkLabel = storyHas ? '重新生成串题思路' : 'AI 串题思路';
    /* 10/3 version B (she approved at 21:23): remove the "More tools" gray box entirely, and turn the two tools into **two side-by-side always-present cards**.
       ① Delete the whole "Sentence pattern reference" group (she said she does not use it; the data file patterns.json is not deleted, add it back if it is ever wanted in the future)
       ② "AI chaining thoughts" no longer collapses —— it is the most-used feature when writing P2, so hiding it is the worst loss
       ③ "P3 deep follow-ups" no longer collapses, promoted to an always-present purple card (#p3Area is already inside the detail-page container, unrelated to collapsing)
       All business ids are kept without exception: aiStoryLinkBtn / aiResult / p3GenBtn / p3Area / p3List / p3NextWrap / p3NextBtn / p3SaveWrap / p3SaveBtn */
    html += '<div class="sp-tools-wrap" id="p2ToolsWrap">';
    /* 🔴 SPK-CHUANTI-COMPACT-1 (10-29): flatten the layers of the chaining card.
       Original structure = outer card (.sp-tool-card with 16px radius + border + shadow) containing a gradient card header (.sp-tc-head with its own background color + bottom border line)
                + a hint row + a "chaining material" subtitle row + the content area (.sp-ai-result with yet another layer of padding) —— four stacked boxes,
                visually exactly the "big shell wrapping a small block" she described. The fix: keep only one block, with the title row and the content on the same plane (remove the gradient band
                and the bottom border line), move the buttons into the same row as the card header, and tighten the padding. Not a single id or class is touched; purely a visual layer.
       The emojis are also swapped for hand-drawn SVGs (anything she named gets swapped): 🌿 → leaf, ✍️ → pen, ⏱ → dial. */
    html += '<section class="sp-tool-card sp-tool-card-a" id="p2ToolA">';
    html +=   '<div class="sp-tc-head">'
      +     '<span class="sp-tc-ic" aria-hidden="true">'
      +       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 20A7 7 0 0 1 4 13c0-5 4-9 9-9a7 7 0 0 1 7 7c0 4-3 6-6 6h-1a2 2 0 0 0-1 3.5"/><path d="M11 20c-1.5-3 0-6 3-8"/></svg>'
      +     '</span>'
      +     '<b>AI 串题思路</b>'
      +     '<span class="sp-tc-hint-inline">把素材卡改写成这道题能用的版本</span>'
      +     '<button class="btn btn-sm" id="aiStoryLinkBtn" type="button">'
      +       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:14px;height:14px;margin-right:5px"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>'
      +       escapeHtml(linkLabel)
      +     '</button>'
      +   '</div>';
    html +=   '<div class="sp-ai-result" id="aiResult"></div>';
    html += '</section>';
    // Card B "P3 deep follow-ups": always present, purple theme (to distinguish it from the green card above), follow-up question by question
    html += '<section class="sp-tool-card sp-tool-card-p3" id="p2ToolB"' + (p3Has ? ' data-has-p3="1"' : '') + '>';
    html +=   '<div class="sp-tc-head">'
      +     '<span class="sp-tc-badge">P3 追问</span>'
      +     '<span class="sp-tc-sub" id="p3Hint">AI 读你刚讲的故事，一题一题追问</span>'
      +     '<button class="btn btn-sm btn-p3" id="p3GenBtn" type="button">开始追问</button>'
      +   '</div>';
    html +=   '<div class="sp-p3-area" id="p3Area" data-p3-state="idle" hidden>';
    html +=     '<div class="sp-p3-list" id="p3List"></div>';
    html +=     '<div class="sp-p3-next" id="p3NextWrap" hidden><button class="btn btn-med" id="p3NextBtn" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:14px;height:14px;vertical-align:-2px;margin-right:5px"><path d="M5 12h14"/><path d="M13 6l6 6-6 6"/></svg>再追问一题</button></div>';
    html +=     '<div class="sp-p3-save" id="p3SaveWrap" hidden><button class="btn btn-primary" id="p3SaveBtn" type="button">保存本题</button></div>';
    html +=     '<div class="sp-p3-exit" id="p3ExitWrap" hidden>不想再追问了？<button class="btn btn-sm" id="p3ExitBtn" type="button">练下一大题 →</button></div>';
    html +=   '</div>';
    html += '</section>';
    html += '</div>';

    /* SPK-BTN-DUP-1 (10-29) → updated 11-18: the in-page action row follows #p2BottomBar (see below, always shown in normal page flow).
       This .sp-action-row only keeps its ids (p2FinishBtn / p2NextBtn) as a hidden placeholder, rendering no visible buttons ——
       the binding section below and the P3 hint text look up nodes by these two ids; the historical dead-button bug happened because the nodes could not be found, so the nodes must not be deleted.
       (The original bottom fixed sticky bar .td-dock was deleted on 11-18, so its pair of visible buttons is no longer needed.) */
    html += '<div class="sp-action-row" id="p2ActionRow" hidden>';
    html += '<div class="sp-action-row-right">';
    html += '<button class="btn btn-med" id="p2FinishBtn" type="button">完成</button>';
    html += '<button class="btn btn-primary" id="p2NextBtn" type="button">下一大题 →</button>';
    html += '</div>';
    html += '</div>';

    /* SPK-BTN-DUP-1 (10-29) historical note: click handlers were once bound to the bottom sticky bar .td-dock's tdDockDone / tdDockNext,
       but the bindings were written before the innerHTML assignment, when the nodes did not exist yet → permanently dead buttons (she reported "marked as practiced but clicking does nothing").
       11-18: .td-dock was deleted entirely and these two bindings removed with it; page actions are now handled uniformly by #p2BottomBar below (already bound to real logic). */

    // Bottom action bar: finish / next big question. Always shown since 11-18 (normal page flow, replacing the deleted fixed sticky bar .td-dock),
    // Scroll to the bottom of the body to click it; no longer floating over and covering the content. Ids kept, compatible with old references.
    html += '<div class="sp-bottom-bar" id="p2BottomBar">';
    html += '<button class="btn btn-med" id="p2FinishBtn2" type="button">完成</button>';
    html += '<button class="btn btn-primary" id="p2NextBtn2" type="button">下一大题 →</button>';
    html += '</div>';

    /* 11-18 reported by her: delete the bottom fixed sticky bar .td-dock —— it was position:fixed and always pinned to the bottom,
       and while scrolling down it covered all the content below the body text. No action is lost: switch to the in-page normal-flow #p2BottomBar
       (finish / next big question, already bound to spBackToListWithFeedback / gotoNextTopic),
       which arrives with the scrolling content and does not cover the body text. p2ActionRow remains a hidden placeholder, rendered no second time. */
  }

  // Bottom action area: 9/15 Zhizhi — P1 deletes the three buttons "save / delete this question / next topic" (the draft is persisted automatically, no save needed);
  // P2's actions have been merged into the same row as the AI chaining thoughts above; here is only a P2 placeholder
  html += '<div class="sp-detail-actions">';
  html += '</div>';

  $('#detailBody').innerHTML = html;
  /* T-017d: the design spec's block order is "question header → chaining material (the protagonist) → your answer → P3 follow-ups",
     while the original code was "answer → chaining → P3". Here only the DOM order is adjusted: no generation logic is reordered and no id is touched:
     move the answer card behind the chaining card, then move the P3 bar behind the answer card. */
  if(s.type === 'P2'){
    const __wrap = $('#p2ToolsWrap'), __ans = document.querySelector('#detailBody .sp-p2-answer'), __p3 = $('#p2ToolB');
    if(__wrap && __ans && __p3 && __wrap.parentNode){
      __wrap.insertAdjacentElement('afterend', __ans);
      __ans.insertAdjacentElement('afterend', __p3);
    }
  }
  addLogicSteps($('#aiResult'));   // T-017d: the whole chaining logic → numbered step blocks (pure display layer)
  appendStoryTools($('#aiResult'), s, null);   // T-017d: the toolbar gains "speech rate / Chinese reference"
  updateWordCount();               // T-017d: initial word count
  spAutoGrowAll();   // 9/15: the input box of an already-saved draft is rendered at a height matching its content from the start

  // Bind events (9/15 Zhizhi: P1's save / delete / next-topic three buttons have been deleted; draft input is persisted automatically)
  if(s.type === 'P2'){
    // 9/22 Zhizhi: finish = return to the question-bank list + explicit feedback (toast / locate / highlight, spBackToListWithFeedback);
    // Next big question = go straight into the next question in the current filtered list order (gotoNextTopic rotates within the same Part)
    const fin = $('#p2FinishBtn');
    if(fin) fin.addEventListener('click', () => spBackToListWithFeedback(curDetailId));
    const nx = $('#p2NextBtn');
    if(nx) nx.addEventListener('click', () => gotoNextTopic());
    // The "finish / next big question" in the bottom action bar reuses the same logic
    const fin2 = $('#p2FinishBtn2');
    if(fin2) fin2.addEventListener('click', () => spBackToListWithFeedback(curDetailId));
    const nx2 = $('#p2NextBtn2');
    if(nx2) nx2.addEventListener('click', () => gotoNextTopic());

  }
  if(s.type === 'P2'){
    /* 10/3 version B (she approved at 21:23): remove the "More tools" gray box, turn the two tools into **side-by-side always-present cards** (<section>, not <details>),
       delete the whole "Sentence pattern reference" group (the data file data/patterns.json is kept, add it back if it is ever wanted in the future).
       —— So the "expand group" fallback for toolA.open / toolB.open is no longer needed below; only "scroll the result into view automatically" is kept. */
    const aiStoryLinkBtn = document.getElementById('aiStoryLinkBtn');
    if(aiStoryLinkBtn) aiStoryLinkBtn.addEventListener('click', () => { aiStoryLink(id); });
    // The chaining result renders content (final draft / no-Key guidance / no-material guidance / failure notice) → automatically scrolls into view (the card is always present; there is no such case as "still collapsed")
    const aiRes = document.getElementById('aiResult');
    if(aiRes){
      let __lastChildN = 0;
      new MutationObserver(() => {
        if(!aiRes.childNodes.length) return;
        if(aiRes.childNodes.length !== __lastChildN){
          __lastChildN = aiRes.childNodes.length;
          aiRes.scrollIntoView({ behavior:'smooth', block:'nearest' });
        }
      }).observe(aiRes, { childList: true });
    }
    // A new P3 question / guidance card renders into #p3List → automatically scrolls to the P3 area
    const p3AreaEl = document.getElementById('p3Area');
    const p3ListEl = document.getElementById('p3List');
    if(p3AreaEl && p3ListEl){
      new MutationObserver(() => {
        if(!p3ListEl.childNodes.length) return;
        p3AreaEl.scrollIntoView({ behavior:'smooth', block:'nearest' });
      }).observe(p3ListEl, { childList: true });
    }
    /* 10/3 version B: the "Don't want to follow up anymore? → practice the next big question" exit at the bottom of the P3 card (the second action she approved at 21:26) */
    const p3ExitBtn = document.getElementById('p3ExitBtn');
    if(p3ExitBtn) p3ExitBtn.addEventListener('click', () => { gotoNextTopic(); });
    // Debounced save of the note box (600ms → hubSave)
    const note = document.getElementById('p2Note');
    if(note){
      let __nt = null;
      note.addEventListener('input', () => {
        clearTimeout(__nt);
        __nt = setTimeout(() => {
          s.answers = s.answers || {};
          s.answers.p2 = s.answers.p2 || {};
          s.answers.p2.note = note.value.trim();
          s.answers.p2.noteTs = Date.now();
          hubSave();
        }, 600);
      });
    }
  }

  // Per-question expand + voice + AI diagnosis event bindings (including localStorage backfill)
  bindQuestionEvents(id);

  // 26 · P1 Q&A flow: one card per question + progress + stepping (only affects P1 detail display; data is not touched)
  if(s.type === 'P1') p1FlowInit(s);

  // P2 single-window event bindings (handwritten input + AI correction + submit records only; no recording)
  if(s.type === 'P2'){
    const p2Diag = document.getElementById('p2Diag');
    if(p2Diag) p2Diag.addEventListener('click', e => { e.stopPropagation(); diagnoseP2(id); });
    // Fix 9/13: the P2 large answer box also saves a draft on input (previously only via the "Save" button or AI diagnosis)
    const p2AnsEl = document.getElementById('p2Ans');
    if(p2AnsEl) p2AnsEl.addEventListener('input', () => {
      spDraftSave(id, 'p2', p2AnsEl.value);
      updateWordCount();   // T-017d: the word count updates live as input changes
    });
    // 9/22 Zhizhi: Enter triggers AI correction (Shift+Enter for a newline; the button being disabled during correction naturally prevents repeated clicks)
    bindEnterSubmit(p2AnsEl, p2Diag);
    const p2Clear = document.getElementById('p2Clear');
    if(p2Clear) p2Clear.addEventListener('click', e => {
      e.stopPropagation();
      const ta = $('#p2Ans');
      if(ta){ ta.value = ''; ta.dispatchEvent(new Event('input', { bubbles: true })); }   // 9/13: same as above; clearing the box also persists to storage
      const res = $('#p2Result'); if(res){ res.innerHTML = ''; res.style.display = 'none'; }
      // Only clear the current editing box and the diagnosis result; do not delete historical submit records
    });

    // P2 countdown button: one click starts a 2-minute countdown, stopping at 0; click again to reset and start over
    const p2TimerBtn = document.getElementById('p2TimerBtn');
    const p2TimerDisp = document.getElementById('p2TimerDisplay');
    if(p2TimerBtn && p2TimerDisp){
      const TOTAL = 120; // 2 minutes
      const fmt = s => { const m = Math.floor(s / 60), sec = s % 60; return String(m).padStart(2,'0') + ':' + String(sec).padStart(2,'0'); };
      /* 🔴 SPK-CHUANTI-COMPACT-1 (10-29): after the emoji was removed from the button text, the button structure becomes
         "<svg class="sp-timer-ic"> + text". If JS kept writing textContent, it would wipe out the SVG as well,
         so everything goes through here: keep the icon node, only replace the text after it. */
      const setTimerLabel = (btn, text) => {
        if(!btn) return;
        const ic = btn.querySelector('.sp-timer-ic');
        if(!ic){ btn.textContent = text; return; }
        [...btn.childNodes].forEach(n => { if(n.nodeType === 3) n.remove(); });
        btn.appendChild(document.createTextNode(text));
      };
      p2TimerBtn.addEventListener('click', e => {
        e.stopPropagation();
        // Fix 9/16: the button text said "stop", but clicking it again actually restarted from 02:00 —— the text and the behavior did not match.
        // Now: running → it really stops (collapses the timer display, the button returns to "⏱ 2 minutes"); not running → start over.
        if(window.__p2TimerId){
          __clearP2Timer();
          p2TimerDisp.hidden = true;
          p2TimerDisp.classList.remove('sp-timer-end');
          setTimerLabel(p2TimerBtn, '2分钟');
          p2TimerBtn.classList.remove('sp-timer-running');
          return;
        }
        __clearP2Timer();   // Fix(f): switch to a handle that can be cleaned up across pages; the original p2TimerBtn._timer was discarded along with the node and no one cleaned it up
        let left = TOTAL;
        p2TimerDisp.hidden = false;
        p2TimerDisp.textContent = fmt(left);
        p2TimerDisp.classList.remove('sp-timer-end');
        setTimerLabel(p2TimerBtn, '停止');
        p2TimerBtn.classList.add('sp-timer-running');
        // Auto-focus the input box, to make voice-input-to-text easier
        const ta = $('#p2Ans'); if(ta) ta.focus();
        window.__p2TimerId = setInterval(() => {
          // Fix(f): after the detail page is rebuilt (topic switch / finish) or soft navigation leaves the speaking page, these two nodes become detached from the document.
          // On detecting detachment, stop immediately, to avoid the heartbeat continuing to run on another page and popping an unrelated "⏰ 2 minutes up" after 2 minutes.
          if(!p2TimerDisp.isConnected){ __clearP2Timer(); return; }
          left--;
          if(left <= 0){
            __clearP2Timer();
            p2TimerDisp.textContent = '00:00';
            p2TimerDisp.classList.add('sp-timer-end');
            setTimerLabel(p2TimerBtn, '2分钟');
            p2TimerBtn.classList.remove('sp-timer-running');
            toast('2 分钟到，讲满啦');
            return;
          }
          p2TimerDisp.textContent = fmt(left);
        }, 1000);
      });
    }

    // P3 question-by-question follow-ups: ask question 1 first; after the candidate finishes answering, clicking "Next follow-up" continues asking based on the previous answer
    const MAX_P3 = 3;
    function getP2TextForP3(){
      const ta = $('#p2Ans');
      return (ta && ta.value.trim()) || (s.answers && s.answers.p2 && s.answers.p2.text) || '';
    }
    function ensureP3(){
      s.answers = s.answers || {}; s.answers.p2 = s.answers.p2 || {};
      s.answers.p2.p3 = s.answers.p2.p3 || {};
      if(!Array.isArray(s.answers.p2.p3.questions)) s.answers.p2.p3.questions = [];
      if(!Array.isArray(s.answers.p2.p3.answers)) s.answers.p2.p3.answers = [];
      if(!Array.isArray(s.answers.p2.p3.aiHelper)) s.answers.p2.p3.aiHelper = [];
      return s.answers.p2.p3;
    }
    function showP3Area(){
      const area = $('#p3Area'); if(area){ area.hidden = false; area.dataset.p3State = 'generated'; }
      const saveWrap = $('#p3SaveWrap'); if(saveWrap) saveWrap.hidden = false;
      /* 10/3 version B: the "practice the next big question" exit at the bottom (she approved at 21:26: "you can also choose to practice the next question directly").
         Always visible with each question asked —— after answering the current question, two exits sit side by side: ask one more follow-up / practice the next big question. */
      const exitWrap = $('#p3ExitWrap'); if(exitWrap) exitWrap.hidden = false;
      // Questions already generated: the button becomes "Regenerate P3", hinting that it can be regenerated
      const genBtn = $('#p3GenBtn');
      if(genBtn && area && area.dataset.p3State === 'generated'){
        genBtn.textContent = '重新生成';
      }
      // Top-bar hint updated to "N questions answered" (she wants to know how many the AI has prepared and how many remain)
      /* ⚠️ The real format of p3.questions / p3.answers is a [string array] (see the save site, answers.push(ta.value)),
         so they must be read as strings here; earlier they were mistakenly counted as objects a.text / q.q, so with real data the count was always 0 and the hint always fell back to the default text. */
      const hint = $('#p3Hint');
      if(hint){
        const p3 = ensureP3();
        const txtOf = v => (typeof v === 'string' ? v : (v && (v.text || v.q)) ) || '';
        const answered = p3.answers.filter(a => String(txtOf(a)).trim()).length;
        const total = p3.questions.filter(q => String(txtOf(q)).trim()).length;
        hint.textContent = answered
          ? ('已答 ' + answered + ' 题' + (total > answered ? '，这次共 ' + total + ' 题' : ''))
          : 'AI 读你刚讲的故事，一题一题追问';
      }
    }
    function updateP3NextBtn(){
      const p3 = ensureP3();
      const wrap = $('#p3NextWrap');
      if(wrap) wrap.hidden = (p3.questions.length >= MAX_P3);
    }
    async function genP3Step(step, prevQ, prevA){
      const p2Text = getP2TextForP3();
      const q = await window.MockGenP3.genNext(s, p2Text, step, prevQ, prevA, 'p3_followup');
      const p3 = ensureP3();
      p3.questions[step] = q;
      renderP3Step(s, $('#p3List'), step);
      updateP3NextBtn();
      showP3Area();
      hubSave();
    }
    async function genP3StepSafe(step, prevQ, prevA, btn, orig){
      if(btn){ btn.disabled = true; btn.textContent = '⏳ 生成中…'; }
      try{
        await genP3Step(step, prevQ, prevA);
      }catch(err){
        toast('P3 生成失败：' + err.message + '（已尝试兜底）');
        try{
          const q = window.MockGenP3.presetNext(step);
          const p3 = ensureP3();
          p3.questions[step] = q;
          renderP3Step(s, $('#p3List'), step);
          updateP3NextBtn();
          showP3Area();
          hubSave();
        }catch(_){}
      }finally{
        if(btn){ btn.disabled = false; if(orig) btn.innerHTML = orig; }
      }
    }

    const p3GenBtn = document.getElementById('p3GenBtn');
    if(p3GenBtn) p3GenBtn.addEventListener('click', e => {
      e.stopPropagation();
      // design/82: clicking the button expands group B (applies to first generation / inline second confirmation / regeneration)
      const toolB2 = document.getElementById('p2ToolB'); if(toolB2) toolB2.open = true;
      const p2Text = getP2TextForP3();
      if(!p2Text){ toast('请先在 P2 答题框写点东西，再生成 P3 追问'); return; }
      const p3 = ensureP3();
      // Questions already exist: inline two-step confirmation (design/81, replacing the native confirm) —— the first click turns into "click again to confirm clearing",
      // If not clicked again within 3 seconds it auto-reverts; only the second click really clears and regenerates. Clicking "Cancel" or timing out means zero data change.
      if(p3.questions.length && !p3GenBtn.dataset.confirming){
        const orig = p3GenBtn.innerHTML;
        clearTimeout(p3GenBtn._confirmT);
        p3GenBtn.dataset.confirming = '1';
        p3GenBtn.classList.add('confirming');
        p3GenBtn.innerHTML = '<span class="sp-confirm-txt">再点一次确认清空</span>';
        const cancel = document.createElement('button');
        cancel.className = 'btn btn-sm sp-confirm-cancel';
        cancel.type = 'button';
        cancel.textContent = '取消';
        cancel.addEventListener('click', ev => {
          ev.stopPropagation();
          clearTimeout(p3GenBtn._confirmT);
          p3GenBtn.innerHTML = orig;
          delete p3GenBtn.dataset.confirming;
          p3GenBtn.classList.remove('confirming');
          if(cancel.parentNode) cancel.parentNode.removeChild(cancel);
        });
        p3GenBtn.parentNode.insertBefore(cancel, p3GenBtn.nextSibling);
        p3GenBtn._confirmT = setTimeout(() => {
          if(cancel.parentNode) cancel.parentNode.removeChild(cancel);
          p3GenBtn.innerHTML = orig;
          delete p3GenBtn.dataset.confirming;
          p3GenBtn.classList.remove('confirming');
        }, 3000);
        return;
      }
      // Second click (confirm) or first time with no old questions: clear the confirmation state, then run the original generation flow
      if(p3GenBtn.dataset.confirming){
        clearTimeout(p3GenBtn._confirmT);
        delete p3GenBtn.dataset.confirming;
        p3GenBtn.classList.remove('confirming');
        const cc = p3GenBtn.parentNode && p3GenBtn.parentNode.querySelector('.sp-confirm-cancel');
        if(cc) cc.parentNode.removeChild(cc);
      }
      if(p3.questions.length){
        // Clear the old data, regenerate starting from question 0
        p3.questions = []; p3.answers = []; p3.aiHelper = [];
        const list = $('#p3List'); if(list) list.innerHTML = '';
        updateP3NextBtn();
      }
      const orig = p3GenBtn.innerHTML;
      genP3StepSafe(0, null, null, p3GenBtn, orig);
    });

    const p3NextBtn = document.getElementById('p3NextBtn');
    if(p3NextBtn) p3NextBtn.addEventListener('click', e => {
      e.stopPropagation();
      const p3 = ensureP3();
      const step = p3.questions.length;
      if(step >= MAX_P3) return;
      const prevQ = p3.questions[step - 1] || null;
      const prevTa = document.querySelector('#p3List .sp-p3-q[data-i="' + (step - 1) + '"] .sp-p3-textarea');
      const prevA = prevTa ? prevTa.value.trim() : '';
      const orig = p3NextBtn.innerHTML;
      genP3StepSafe(step, prevQ, prevA, p3NextBtn, orig);
    });
    const p3SaveBtn = document.getElementById('p3SaveBtn');
    if(p3SaveBtn) p3SaveBtn.addEventListener('click', e => {
      e.stopPropagation();
      const p3 = s.answers && s.answers.p2 && s.answers.p2.p3;
      if(!p3 || !Array.isArray(p3.questions)){ toast('还没有 P3 题目，先点上面的按钮生成'); return; }
      const answers = [];
      p3.questions.forEach((q, i) => {
        const ta = document.querySelector('#p3List .sp-p3-q[data-i="'+i+'"] .sp-p3-textarea');
        answers.push((ta && ta.value) || '');
      });
      p3.answers = answers;
      p3.tsSave = Date.now();
      s.updatedAt = Date.now();
      hubSave();
      toast('已保存 P3 答案');
    });

    // Backfill the P2 answer
    if(s.answers && s.answers.p2){
      const ta = $('#p2Ans');
      if(ta && s.answers.p2.text) ta.value = s.answers.p2.text;
      const noteEl = $('#p2Note');
      if(noteEl && s.answers.p2.note) noteEl.value = s.answers.p2.note;   // design/17: echo the note back
      const res = $('#p2Result');
      if(res && s.answers.p2.result){
        try{
          const j = JSON.parse(s.answers.p2.result);
          if(renderP2Diag(res, j, s.answers.p2.text)){ res.style.display = 'block'; }
          else { throw 0; }
        }catch(_){
          res.innerHTML = '<pre>' + escapeHtml(s.answers.p2.result) + '</pre>';
          res.style.display = 'block';
        }
      }
      // Backfill the AI chaining plan (design/87: the new structure goes through V2 rendering; the old structure falls back to the old rendering inside V2 and is kept as-is)
      if(s.answers.p2.aiStoryLink){
        renderStoryLinkV2($('#aiResult'), s.answers.p2.aiStoryLink, s);
        addLogicSteps($('#aiResult'));   // T-017d: the backfilled draft must also be split into numbered blocks
        appendStoryTools($('#aiResult'), s, s.answers.p2.aiStoryLink);
      }
      /* Backfill the already-generated P3 follow-up list + answers.
         10/3 version B: route everything uniformly through showP3Area() (this spot previously hand-copied the display logic, which missed the "N questions answered" hint
         and the "practice the next big question" exit —— with existing P3 data these two did not display; same root cause). */
      if(s.answers.p2.p3 && Array.isArray(s.answers.p2.p3.questions) && s.answers.p2.p3.questions.length){
        renderP3All(s, $('#p3List'));
        updateP3NextBtn();
        showP3Area();
      }
    }
    // design/87 draft restoration: stage one has already run (filling slots / before the final draft) → on opening the detail page, restore the draft state, do not call the AI again.
    // ⚠️ Do not do "auto-run AI on opening a question": the question-picking auto-linking assumed by the doc never existed in historical versions (button-triggered since 68027df,
    // the original 1156-line comment was only a matLoadStore section shell), and auto-triggering would break design/82's clean collapsed state and burn tokens on every new question opened.
    if(s.type === 'P2' && $('#aiResult')){
      const p2now = (s.answers && s.answers.p2) || {};
      if(p2now.linkDraft && p2now.linkDraft.plan){
        renderStoryLinkV2($('#aiResult'), p2now.linkDraft.plan, s);
      }
    }
    // Render the P2 submit history records
    renderSubmitRecords((s.answers.p2 && s.answers.p2.records) || [], $('#p2Records'), (rec) => {
      const ta = $('#p2Ans'); if(ta && rec.text != null){ ta.value = rec.text; ta.dispatchEvent(new Event('input', { bubbles: true })); }
      const res = $('#p2Result');
      if(res && rec.result){
        try{ const j = JSON.parse(rec.result); if(renderP2Diag(res, j, rec.text)){ res.style.display = 'block'; return; } }catch(_){}
        res.innerHTML = '<pre>' + escapeHtml(rec.result) + '</pre>'; res.style.display = 'block';
      }
    }, (i) => removeSubmitRecord(s, 'p2', i));
  }
}

function spGoPracticeCat(catId){
  // Show/hide aligned with the PRACTICE tab logic (the same one in speaking.js ready), and re-render with that category expanded
  spActivateTab('PRACTICE');
  $('#listView').hidden = true; $('#detailView').hidden = true; $('#mockView').hidden = true; $('#matView').hidden = true;
  // 10/2: after coach takes over, the question-bank detail's "practice this category" uniformly enters AI companion practice (catId is the sentence-pattern category; coach does not use it, so ignore it)
  if(window.__COACH_ON){
    $('#sentView').hidden = true; $('#coachView').hidden = false;
    try{ window.__coachShow && window.__coachShow(); }catch(_){}
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  $('#sentView').hidden = false;
  window.__SENT_OPEN = window.__SENT_OPEN || {};
  window.__SENT_OPEN[catId] = true;
  window.__SENT_CUR = null;
  if(typeof sentRender === 'function') sentRender();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* === The P1 detail page's "Next question": jump to the next P1 topic in the current filtered list ===
   Reuse the conditions the user just filtered by (curFreq/curCat/curSearch), cycling back to the first one at the end, for continuous practice. */
function gotoNextTopic(){
  let list = getFiltered();
  // Fix 9/16: "Next question" only rotates within the same Part (the question-bank tab is a merged P1+P2 list,
  // originally, clicking all the way down from P2 would sooner or later cross over into P1 topics, breaking the answering rhythm of P2)
  const cur = DATA.speaking.find(x => x.id === curDetailId);
  if(cur && cur.type){
    const same = list.filter(x => x.type === cur.type);
    if(same.length) list = same;
  }
  if(!list.length) return;
  const idx = list.findIndex(s => s.id === curDetailId);
  if(idx === -1){ openDetail(list[0].id); return; }   // The current question is not in the filter results (e.g. the filter was just changed) → open the first one
  const nextIdx = (idx + 1) % list.length;
  openDetail(list[nextIdx].id);
}

/* The unified "Finish" exit (9/22 Zhizhi: the original P1 flow's "Finish ✓" only popped a toast, and P2 finishing silently switched the view, with zero sense of feedback):
   Return to the question-bank list + three layers of feedback —— a toast with the number of questions practiced, locating the just-practiced card in the list, and a 1.5s highlight flash. */
function spBackToListWithFeedback(id){
  $('#listView').hidden = false;
  $('#detailView').hidden = true;
  renderList();
  try{
    const s = DATA.speaking.find(x => x.id === id);
    let n = 0;
    if(s && s.answers){
      Object.keys(s.answers).forEach(k => {
        const a = s.answers[k];
        if(a && ((a.records && a.records.length) || (a.text && String(a.text).trim()) || a.result)) n++;
      });
    }
    toast(n > 0 ? ('已保存 ✓ 本话题练过 ' + n + ' 题') : '已保存 ✓');
    const card = document.querySelector('.sp-card[data-id="' + id + '"]');
    if(card){
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.add('sp-card-flash');
      setTimeout(() => card.classList.remove('sp-card-flash'), 1600);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }catch(e){
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function saveDetail(id){
  const s = DATA.speaking.find(x => x.id === id);
  if(!s) return;
  // P2 single-window answer re-save (writes only text; does not overwrite the stored diagnosis result / duration)
  if(s.type === 'P2'){
    const ans = $('#p2Ans');
    if(ans && ans.value.trim()){
      s.answers = s.answers || {};
      s.answers.p2 = s.answers.p2 || {};
      s.answers.p2.text = ans.value.trim();
      s.answers.p2.ts = Date.now();
    }
  } else {
    // Fix 9/13: P1 originally saved nothing when "Save" was clicked (only AI diagnosis wrote to the store), yet the toast said "Saved" → fake feedback that lost data.
    // Now sync all the current sub-question input box values back; only fill in text/ts, keeping records and result.
    document.querySelectorAll('.sp-ans[data-qi]').forEach(ta => {
      const qi = ta.getAttribute('data-qi');
      const v = (ta.value || '').trim();
      if(!v) return;
      s.answers = s.answers || {};
      s.answers[qi] = { ...(s.answers[qi] || {}), text: v, ts: Date.now() };
    });
  }
  s.updatedAt = Date.now();
  hubSave();
  toast('已保存');
}

/* === Delete a speaking question (9/23: no blacklist anymore, official questions are all recoverable) ===
   The old logic wrote the deleted id into DATA.deletedIds as a "tombstone", never resurrected even across seasonal upgrades —— she approved removing it:
   the official questions in the question bank are all within the practice scope and should not be permanently hidden (the historical result was 100 questions showing only 99).
   Now deletion only affects the current session's array; after an upgrade / cross-device sync, all official questions come back (personal answers are still kept by id). */
function deleteSpeaking(id){
  const s = DATA.speaking.find(x => x.id === id);
  if(!s) return;
  DATA.speaking = DATA.speaking.filter(x => x.id !== id);
  hubSave();
  $('#detailView').hidden = true;
  $('#listView').hidden = false;
  curDetailId = null;
  renderList();
  toast('已隐藏该口语题（下次题库升级会自动回来）');
}

  /* === Material-generator linkage: a P2 topic pick hits personal material → the AI automatically matches a chaining plan === */
function matLoadStore(){
  if(DATA.materials && Array.isArray(DATA.materials.materials)) return DATA.materials;
  try{ const s = JSON.parse(localStorage.getItem('ielts_materials_v1')); if(s && Array.isArray(s.materials)) return s; }catch(_){}
  return null;
}

/* v7.2 detail fragment library: details the candidate filled in themselves / details filled in by AI on their behalf during chaining are deposited into the material library (DATA.materials.detailBits).
   Every detail she has memorized enters the pool, and afterwards, when chaining any question, they are injected into the AI as real facts —— recorded once, reused everywhere, no memory wasted.
   Deduplicate by (en|zh) text to prevent duplicate entries; returns the number of newly added entries on success. */
function matAddDetailBits(bits){
  if(!Array.isArray(bits) || !bits.length) return 0;
  const store = matLoadStore();
  if(!store) return 0;
  if(!Array.isArray(store.detailBits)) store.detailBits = [];
  const norm = x => String(x || '').trim().toLowerCase();
  let added = 0;
  bits.forEach(b => {
    if(!b) return;
    const en = String(b.en || '').trim(), zh = String(b.zh || '').trim();
    if(!en && !zh) return;
    if(store.detailBits.some(x => norm(x.en) === norm(en) && norm(x.zh) === norm(zh))) return;
    store.detailBits.push({ id: 'db' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), en, zh, from: b.from || '', ts: Date.now() });
    added++;
  });
  if(added) hubSave();
  return added;
}
