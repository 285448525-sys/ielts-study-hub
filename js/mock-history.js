/* Speaking mock exam · history rendering (reusable)
   Pick speaking full-test mock records from DATA.mockRecords (kind==='speaking', or old records with no parts but with p1),
   render as "expandable report cards": overall band + six dimensions + AI overall comment + per-question transcript (P1/P2/P3) + delete.
   Called by both mock.html (persistent history area) and review.html (🎤 Speaking mock tab).
   Note: this file only reads DATA.mockRecords and renders; it does not modify business data; deletion goes through confirm + hubSave. */
(function(){
  const EH = (typeof escapeHtml === 'function')
    ? escapeHtml
    : (s => String(s == null ? '' : s)
        .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
        .replace(/"/g,'&quot;').replace(/'/g,'&#39;'));

  function isSpeakingRec(r){
    return r && (r.kind === 'speaking' || (!Array.isArray(r.parts) && r.p1));
  }

  /* ── 10/6 09:27 rework per her feedback (record row)────────────────────────────────────────
     The old rendering showed "pronunciation N" side by side with the overall band; she said "no need to show the pronunciation score, the overall band is enough" —
     verification confirmed she was right: **the pronunciation score was not earned in this mock**; it is a fixed score entered manually in settings
     (pronunciationScore; AI only gives the three dimensions FC fluency / LR lexical / GRA grammar), basically the same value across the 4 records,
     putting it on the score report is just noise and easy to misread as "how did pronunciation score this time".
     → record row changed to: **overall band (primary) + grammar / lexical (secondary)**. Grammar and lexical come from averaging the
     gra / lr values of parts.p1/p2/p3 (skipping the unanswered part); old records (only five dims) read dims.grammar / lexical.
     ⚠️ Weighting rule: average only Parts where `!p.unanswered && p[key] != null` —
        letting an unanswered Part drag the average down is wrong (the official rule also excludes unanswered parts). */
  function dimAvg(rec, key){
    let vals = [];
    const parts = rec && rec.parts;
    if(parts){
      ['p1','p2','p3'].forEach(k => {
        const p = parts[k];
        if(p && !p.unanswered && p[key] != null && isFinite(Number(p[key]))) vals.push(Number(p[key]));
      });
    }else if(rec && rec.dims){
      const v = (key === 'gra') ? rec.dims.grammar : rec.dims.lexical;
      if(v != null && isFinite(Number(v))) vals.push(Number(v));
    }
    if(!vals.length) return null;
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    return Math.round(avg * 10) / 10;          // One decimal place is enough
  }
  const dimBadge = (lab, v) => (v == null ? '' :
    '<span class="mock-hist-dim">' + lab + ' <b>' + v.toFixed(1) + '</b></span>');

  function reportBlock(rec){
    // New records (from 2026-08-19, four dimensions split into P1/P2/P3 + per-question corrections): render the full "question / answer / what was wrong / what to change"
    if(rec.parts){
      return (window.MockReport)
        ? window.MockReport.render({
            overall: rec.overall,
            pronMode: rec.pronMode,
            pronunciationScore: rec.pronunciationScore,
            parts: rec.parts,
            summary: rec.summary,
            p1: rec.p1, p2: rec.p2, p3: rec.p3
          })
        : '';
    }
    // Old records (full-test five dimensions): reuse MockReport.render for overall band + six dimensions + overall comment (pronunciation dimension marked "self-set")
    const rpt = (window.MockReport) ? window.MockReport.render({ dims: rec.dims, overall: rec.overall, summary: rec.summary }) : '';
    const qa = arr => (arr || []).map(x =>
      '<li><b>Q：</b>' + EH(x.q) + '<br><b>A：</b>' + EH(x.transcript || '(空)') + '</li>').join('');
    const p2 = rec.p2
      ? '<li><b>P2 题目（英文）：</b>' + EH(rec.p2.promptEn || '') + '<br><b>你的陈述：</b>' + EH(rec.p2.transcript || '(空)') + '</li>'
      : '';
    const hasTrans = (rec.p1 && rec.p1.length) || rec.p2 || (rec.p3 && rec.p3.length);
    const trans = hasTrans
      ? '<div class="mock-hist-trans"><div class="mock-hist-trans-title">逐题转写</div>'
        + (rec.p1 && rec.p1.length ? '<div class="mock-hist-sec">Part 1</div><ul class="mock-hist-qa">' + qa(rec.p1) + '</ul>' : '')
        + (rec.p2 ? '<div class="mock-hist-sec">Part 2</div><ul class="mock-hist-qa">' + p2 + '</ul>' : '')
        + (rec.p3 && rec.p3.length ? '<div class="mock-hist-sec">Part 3</div><ul class="mock-hist-qa">' + qa(rec.p3) + '</ul>' : '')
        + '</div>'
      : '';
    return rpt + trans;
  }

  function render(listEl, opts){
    opts = opts || {};
    if(!listEl) return;
    const all = (typeof DATA !== 'undefined' && DATA.mockRecords) ? DATA.mockRecords : [];
    const recs = all.filter(isSpeakingRec)
      .sort((a, b) => (b.ts || 0) - (a.ts || 0) || String(b.date || '').localeCompare(String(a.date || '')));

    if(opts.countEl) opts.countEl.textContent = recs.length ? ('（' + recs.length + ' 次）') : '';

    if(!recs.length){
      listEl.innerHTML = '<p class="muted">还没有口语模考记录。完成一次模考后，记录会出现在这里，刷新也不会丢。</p>';
      return;
    }

    listEl.innerHTML = recs.map(r => {
      const overall = (r.overall != null) ? r.overall : '—';
      return '<div class="mock-hist-card" data-id="' + r.id + '">'
        + '<div class="mock-hist-head">'
        +   '<div class="mock-hist-meta"><b>' + EH(r.date || '') + '</b>'
        +     ' <span class="badge overall">总分 ' + EH(String(overall)) + '</span>'
        /* 10/6: pronunciation score removed (a fixed score from settings, not this attempt's result); add grammar / lexical */
        +     dimBadge('语法', dimAvg(r, 'gra'))
        +     dimBadge('词汇', dimAvg(r, 'lr'))
        +   '</div>'
        +   '<div class="mock-hist-ops">'
        +     '<button class="btn sm mock-hist-toggle" data-id="' + r.id + '">展开 ▾</button>'
        +     '<button class="btn sm danger mock-hist-del" data-id="' + r.id + '">删除</button>'
        +   '</div>'
        + '</div>'
        + '<div class="mock-hist-body" id="mh-' + r.id + '" hidden>' + reportBlock(r) + '</div>'
        + '</div>';
    }).join('');

    listEl.querySelectorAll('.mock-hist-toggle').forEach(b => b.addEventListener('click', () => {
      const body = document.getElementById('mh-' + b.dataset.id);
      if(!body) return;
      const hide = body.hidden;
      body.hidden = !hide;
      b.textContent = hide ? '收起 ▴' : '展开 ▾';
    }));

    listEl.querySelectorAll('.mock-hist-del').forEach(b => b.addEventListener('click', () => {
      const rec = all.find(x => x.id === b.dataset.id);
      if(!rec) return;
      if(!confirm('删除 ' + (rec.date || '') + ' 的这次口语模考记录？此操作不可恢复。')) return;
      DATA.mockRecords = all.filter(x => x.id !== b.dataset.id);
      DATA.deletedIds = DATA.deletedIds || [];
      if(b.dataset.id != null && !DATA.deletedIds.includes(b.dataset.id)) DATA.deletedIds.push(b.dataset.id);
      hubSave();
      render(listEl, opts);
      if(typeof toast === 'function') toast('已删除该模考记录');
    }));
  }

  window.MockHistory = { render, isSpeakingRec };

  // Auto-render: when the page contains #mockHistoryList (mock.html persistent area / review.html speaking-mock tab),
  // render once after DOM is ready. Under soft navigation review.js re-evals this file to trigger it again.
  if(typeof ready === 'function'){
    ready(() => {
      const list = document.getElementById('mockHistoryList');
      if(list) render(list, { countEl: document.getElementById('mockHistCount') });
    });
  }
})();
