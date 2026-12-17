/* R-4 second half (10-24): three kinds of scores merged into one column — read-only rendering, the data layer is untouched.
   Construction plan §3 batch 4: "merge the whole-paper / section / speaking-mock records into one column sorted by date, with a small label before each entry",
   "⚠️ each of the three record types keeps its delete and edit through the existing functions; don't touch the data-layer delete logic for the merge".

   Data sources (all read-only, not a single field changed):
     · whole paper = DATA.scores        (render() / deleteScore() in scores.js)
     · section     = DATA.mockRecords   (renderMockList() in scores.js)
     · speaking mock = DATA.mockRecords   (MockHistory.render() in mock-history.js)

   🔴 This file does only the "display layer":
     · read the three sources → normalize into the same kind of row → sort by date → render into #recAll
     · each row's "details / delete" buttons **forward to the original functions** (clicking delete goes through deleteScore /
       MockHistory's own deletion flow; this file does not write another deletion implementation)
     · no DATA field is changed, hubSave is not called

   ⚠️ None of the three original lists (#scoreList / #mkList / #mockHistoryList) was deleted — they remain
      the render targets of their respective modules; probes and soft-navigation re-runs both depend on them. Desktop defaults to collapsed "view one kind only". */
(function () {
  const KINDS = {
    whole:    { label: '整卷',     cls: 'rk-whole' },
    part:     { label: '分项',     cls: 'rk-part' },
    speaking: { label: '口语模考', cls: 'rk-speaking' }
  };
  const ACTIVE = { whole: true, part: true, speaking: true };
  let inited = false;

  const esc = s => (typeof escapeHtml === 'function')
    ? escapeHtml(s)
    : String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  /* Whole paper: four subjects + total. Any item missing or non-numeric → return null (the display layer shows "—" instead of NaN). */
  function overall(l, r, w, s) {
    const vals = [l, r, w, s];
    if (!vals.every(v => v != null && Number.isFinite(Number(v)))) return null;
    return Math.round((vals.reduce((a, v) => a + Number(v), 0) / 4) * 2) / 2;
  }

  /* ---- Read the three sources, normalize into rows ---- */
  function collect() {
    const out = [];
    const scores = (typeof DATA !== 'undefined' && Array.isArray(DATA.scores)) ? DATA.scores : [];
    scores.forEach(x => {
      const lo = overall(x.listening, x.reading, x.writing, x.speaking);
      out.push({
        kind: 'whole',
        date: String(x.date || ''),
        title: '听 ' + (x.listening == null ? '—' : x.listening) + ' · 读 ' + (x.reading == null ? '—' : x.reading) + ' · 写 ' + (x.writing == null ? '—' : x.writing) + ' · 说 ' + (x.speaking == null ? '—' : x.speaking),
        main: lo == null ? '—' : lo.toFixed(1),
        mainLabel: '总分',
        id: x.id,
        hasDetail: false
      });
    });

    const recs = (typeof DATA !== 'undefined' && Array.isArray(DATA.mockRecords)) ? DATA.mockRecords : [];
    recs.forEach(r => {
      /* Section: has parts and is not a full-paper speaking mock exam */
      if (Array.isArray(r.parts) && !(r.kind === 'speaking')) {
        const cfg = (typeof MOCK_TYPES !== 'undefined' && MOCK_TYPES[r.type]) || null;
        const hasScore = r.parts.some(p => typeof p.score === 'number');
        let main, mainLabel;
        if (hasScore) {
          const sum = r.parts.reduce((s, p) => s + (p.score || 0), 0);
          const n = r.parts.length || 1;
          main = (sum / n).toFixed(1);
          mainLabel = '均分';
        } else {
          const tc = r.parts.reduce((s, p) => s + (p.correct || 0), 0);
          const tt = r.parts.reduce((s, p) => s + (p.total || 0), 0);
          main = tt ? String(Math.round(tc / tt * 100) + '%') : '—';
          mainLabel = '正确率';
        }
        out.push({
          kind: 'part',
          /* 🔵 EXAM-E2 (10-26): this originally wrote only kind:'part' — so **whole-paper records were also tagged "section"**,
             `data-kind` was never whole, and "view last result / do it again" selecting rows by whole paper matched nothing at all (confirmed in the first run).
             Now the original granularity is carried out (gran), and the rendering layer decides from it whether to attach the two buttons;
             kind stays 'part' unchanged — it is reused by both the filter chips and delete forwarding (whole goes through #scoreList),
             changing it would also affect the delete path, which is beyond this batch's scope. */
          gran: r.granularity || 'part',
          src: r.src || '',
          type: r.type || '',
          ids: Array.isArray(r.ids) ? r.ids.slice() : null,
          date: String(r.date || ''),
          title: (cfg ? cfg.name : (r.type || '')) + ' · ' + (r.granularity === 'whole' ? '整卷' : '单项')
            + (r.note ? ' · ' + r.note : ''),
          main: main,
          mainLabel: mainLabel,
          id: r.id,
          hasDetail: Array.isArray(r.detail) && r.detail.length > 0
        });
        return;
      }
      /* Full-paper speaking mock exam: kind==='speaking' or legacy records (no parts but has p1) */
      if (r.kind === 'speaking' || (!Array.isArray(r.parts) && r.p1)) {
        out.push({
          kind: 'speaking',
          date: String(r.date || ''),
          title: 'P1 / P2 / P3 完整一场',
          main: (r.overall != null) ? String(r.overall) : '—',
          mainLabel: '总分',
          id: r.id,
          hasDetail: true
        });
      }
    });

    /* Sort by date (same-day entries by id descending, for stability) */
    out.sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))
      || String(b.id || '').localeCompare(String(a.id || '')));
    return out;
  }

  /* ---- Collapsed state (RV-RECALL-COL-1, 10-27) ----
     By default render only the first 5 rows + an "expand all N" button; expanded state renders everything.
     · filter chip change → force back to collapsed (set _recOpen=false in the chip callback, then render)
     · ?rec= hits a row hidden by the collapsed state → automatically enter the expanded state (checked in render)
     · zero persistence (collapse again on refresh = the "collapsed by default" she wanted) */
  let _recOpen = false;

  /* ---- Render ---- */
  function render() {
    const box = document.getElementById('recAll');
    if (!box) return;
    /* RV-REBUILD-FULL-1: the visible list is rendered uniformly by rvx-data.js as latest three / all;
       this module keeps only collect() data normalization and the existing jump capability, avoiding two sets of records overwriting each other. */
    if (document.getElementById('reviewMain')) return;
    const all = collect();
    const list = all.filter(x => ACTIVE[x.kind]);
    const cnt = document.getElementById('recAllCount');
    if (cnt) cnt.textContent = list.length ? ('共 ' + list.length + ' 条') : '';

    /* 🔴 RV-PAGE-REDESIGN-1 (10-29 note B): this section is now the **only** score-record list on the whole page
       (the duplicated "all records" in the rvx skeleton has been deleted), and the three counts originally attached to it
       (whole paper N / section N / speaking mock N) moved here, not a single number lost. */
    try {
      const chips = document.getElementById('recAllChips');
      if (chips) {
        const names = { whole: '整卷', part: '分项', speaking: '口语模考' };
        const n = { whole: 0, part: 0, speaking: 0 };
        all.forEach(x => { if (n[x.kind] != null) n[x.kind]++; });
        chips.querySelectorAll('.rvc').forEach(b => {
          const k = b.dataset.k;
          if (n[k] == null) return;
          b.textContent = names[k] + ' ' + n[k];
        });
      }
    } catch (e) {}

    if (!all.length) {
      box.innerHTML = window.RVE ? window.RVE.inline({ic:'table',title:'还没有记录',desc:'整卷、分项、口语模考都会汇总到这里，按日期排。',roomy:true}) : '<p class="muted" style="font-size:13.5px;margin:0">还没有任何记录。</p>';
      return;
    }
    if (!list.length) {
      box.innerHTML = window.RVE ? window.RVE.inline({ic:'table',title:'这一栏还没有记录',desc:'点上面的标签把它勾回来。',roomy:true}) : '<p class="muted" style="font-size:13.5px;margin:0">当前筛选下没有记录。</p>';
      return;
    }

    /* ?rec= hits a row hidden by the collapsed state → auto-expand */
    try {
      var _rid = '';
      try{ _rid = new URLSearchParams(location.search).get('rec') || ''; }catch(e){}
      if (_rid) {
        var _idx = list.findIndex(function(x){ return String(x.id) === String(_rid); });
        if (_idx >= 0 && _idx > 4) _recOpen = true;  // no need to expand even if the hit row is among the first 5
      }
    } catch(e) {}

    /* no button when there are fewer than 5 entries (render all) */
    var truncated = list.length > 5 && !_recOpen;
    var showList = truncated ? list.slice(0, 5) : list;

    box.innerHTML = showList.map(x => {
      const k = KINDS[x.kind] || KINDS.whole;
      /* EXAM-E2P (10-26): add data-rec-id — "view last result" must be able to locate this row by id.
         data-id already existed (used by delete/details forwarding); both have the same value, but the semantics are separate:
         data-id is the "operation target", data-rec-id is the "locating anchor" (E-2 only honors it when handling ?rec=). */
      return '<div class="rec-row rk-' + x.kind + '" data-id="' + esc(x.id) + '" data-rec-id="' + esc(x.id) + '" data-kind="' + x.kind + '"'
        + (x.gran ? ' data-gran="' + esc(x.gran) + '"' : '') + '>'
        + '<span class="rec-d">' + esc(x.date) + '</span>'
        + '<span class="rec-k ' + k.cls + '">' + k.label + '</span>'
        + '<span class="rec-t">' + esc(x.title) + '</span>'
        + '<span class="rec-s"><b>' + esc(x.main) + '</b><i>' + x.mainLabel + '</i></span>'
        + '<span class="rec-o"><button type="button" class="btn sm rec-det" data-id="' + esc(x.id) + '">详情</button>'
        + '<button type="button" class="btn sm danger rec-del" data-id="' + esc(x.id) + '">删除</button></span>'
        + '</div>';
    }).join('');

    /* RV-RECALL-COL-1: expand/collapse button */
    if (truncated || (_recOpen && list.length > 5)) {
      var btnLabel = _recOpen ? '收起' : ('展开全部 ' + list.length + ' 条');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn sm btn-primary rec-toggle';
      btn.style.cssText = 'display:block;margin:12px auto 0;min-height:36px';
      btn.textContent = btnLabel;
      btn.addEventListener('click', function(){
        _recOpen = !_recOpen;
        render();
      });
      box.appendChild(btn);
    }

    /* EXAM-E2P (10-26): ?rec=<id> locating — after rendering, find the row by data-rec-id, scroll it to the middle, and lightly highlight for 2 seconds.
       · not found (record deleted / old bookmark / garbage parameter) → **no error, no scroll**, the page proceeds normally (this is a hard requirement)
       · the highlight is temporary and fades out by itself after 2 seconds; the row's appearance must not be permanently changed
       · runs only once per page life (window flag); soft-navigation re-runs won't scroll back and forth repeatedly */
    try{
      if(!window.__recFocusDone){
        window.__recFocusDone = true;
        var _rid = '';
        try{ _rid = new URLSearchParams(location.search).get('rec') || ''; }catch(e){ _rid = ''; }
        if(_rid){
          var row = box.querySelector('.rec-row[data-rec-id="' + String(_rid).replace(/["\\\\]/g, '') + '"]');
          if(row){
            window.__lastScrollTarget = _rid;
            try{ row.scrollIntoView({ block: 'center', behavior: 'smooth' }); }catch(e){ row.scrollIntoView(); }
            row.classList.add('rec-focus');
            setTimeout(function(){ try{ row.classList.remove('rec-focus'); }catch(e){} }, 2000);
          }
        }
      }
    }catch(e){}

    /* ===== EXAM-E2 (10-26): add two buttons on full-paper record rows =====
       🔴 Attached here rather than to scores.js's #mkList: RV-CLEAN-1 hid the whole #tab-breakdown block,
          so the full-paper/section record lists (#scoreList / #mkList) are now **invisible and unclickable** —
          "all records" #recAll is the only visible record entry on this page (RV-CLEAN-1b moved it out specifically for this).
       · only for **full paper + src:bank** (single passages go through the existing "do it again" path, no duplicate here)
       · view last result → review.html?rec=<id> (this page is itself the review page; soft navigation re-runs the script on the same page to read ?rec=)
       · do it again → window.__hubOpenFullTestFromIds(ids) (the entry exposed by E-2P, the same path as clicking Start)
       · legacy records without ids → the buttons **still show**; clicking first confirms to explain the degradation; don't hide the buttons, don't silently randomize (B's explicit order)
       Idempotent: the DOM is rebuilt on every render; an element marker blocks duplicate binding before binding. */
    box.querySelectorAll('.rec-row[data-gran="whole"]').forEach(function(rowEl){
      const rid = rowEl.dataset.recId || '';
      if(rowEl.querySelector('.rec-redo')) return;
      /* use the fields carried out by collect directly; don't re-compare against DATA (the same id may have been filtered/overwritten) */
      const item = list.find(function(x){ return x && String(x.id) === rid; });
      if(!item || item.src !== 'bank') return;
      const hasIds = Array.isArray(item.ids) && item.ids.length === 3;
      const recType = item.type || 'reading';
      const span = document.createElement('span');
      span.className = 'rec-redo';
      span.innerHTML = '<button type="button" class="btn sm rec-last">看上次结果</button>'
        + '<button type="button" class="btn sm rec-again">重新做一遍</button>';
      const acts = rowEl.querySelector('.rec-o');
      if(acts && acts.parentNode) acts.parentNode.insertBefore(span, acts); else rowEl.appendChild(span);
      const lb = span.querySelector('.rec-last');
      const ab = span.querySelector('.rec-again');
      if(lb) lb.addEventListener('click', function(){
        if(!rid) return;
        location.href = 'review.html?rec=' + encodeURIComponent(rid);
      });
      if(ab) ab.addEventListener('click', function(){
        const opener = window.__hubOpenFullTestFromIds;
        if(typeof opener !== 'function'){ alert('重做入口还没就绪，请刷新页面后再试。'); return; }
        if(recType === 'listening'){
          alert('听力整卷重做会在下一批开放。现在可以点「看上次结果」看那场的成绩与错题。');
          return;
        }
        if(!hasIds){
          if(!confirm('这场是老记录，当时没存用的是哪几篇，将随机组一套新的。\n新卷和这场成绩不能直接比，继续？')) return;
          opener(null);
          return;
        }
        if(!opener(item.ids)){
          if(confirm('这套卷里有篇目已经找不到了（题库更新过），重做只能随机组一套新的。继续？')){
            opener(null);
          }
        }
      });
    });

    /* 🔴 Delete forwarding: **trigger a click on the original button**, letting the ready-made deletion logic in scores.js / mock-history.js
       run as-is (including confirm, tombstone, hubSave, re-render).
       This file does not write another deletion implementation — construction-plan red line "don't touch the data-layer deletion logic for the merge".
       Approach = find the corresponding button in the original list by kind, then .click():
         · whole    → #scoreList  button[data-del="<id>"]        (deleteScore)
         · part     → #mkList     button[data-del="<id>"]        (deletion in renderMockList)
         · speaking → #mockHistoryList .mock-hist-del[data-id]   (deletion in MockHistory)
       If not found, return silently (e.g. the record is outside the original list's filter range). */
    box.querySelectorAll('.rec-del').forEach(b => b.addEventListener('click', () => {
      const row = b.closest('.rec-row');
      if (!row) return;
      const kind = row.dataset.kind, id = row.dataset.id;
      let orig = null;
      if (kind === 'whole') orig = document.querySelector('#scoreList button[data-del="' + id + '"]');
      else if (kind === 'part') orig = document.querySelector('#mkList button[data-del="' + id + '"]');
      else if (kind === 'speaking') orig = document.querySelector('#mockHistoryList .mock-hist-del[data-id="' + id + '"]');
      if (orig) orig.click();
      setTimeout(render, 80);
    }));

    /* Details: don't copy the detail content (to avoid two sets of truth each saying its own thing), but send the user to the original list,
       and expand the corresponding collapsed block along the way. */
    box.querySelectorAll('.rec-det').forEach(b => b.addEventListener('click', () => {
      const row = b.closest('.rec-row');
      if (!row) return;
      const kind = row.dataset.kind;
      /* whole → the whole paper is already in #scoreList (inside the desktop collapsed block)
         part  → sections are in #mkList (in the "section mock exam" area)
         speaking → speaking mocks are in #mockHistoryList (in the "speaking" area) */
      const target = kind === 'part' ? '#mkList' : (kind === 'speaking' ? '#mockHistoryList' : '#scoreList');
      const el = document.querySelector(target);
      if (!el) return;
      const wrap = el.closest('details');
      if (wrap && !wrap.open) wrap.open = true;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }));
  }

  /* ---- Filter chips ---- */
  function initChips() {
    const wrap = document.getElementById('recAllChips');
    if (!wrap) return;
    wrap.querySelectorAll('.rvc').forEach(b => b.addEventListener('click', () => {
      const k = b.dataset.k;
      ACTIVE[k] = !ACTIVE[k];
      b.classList.toggle('active', ACTIVE[k]);
      _recOpen = false;  // RV-RECALL-COL-1: filter changes return to the collapsed state
      render();
    }));
  }

  function boot() {
    if (inited) return;
    inited = true;
    initChips();
    render();
  }

  if (typeof ready === 'function') ready(boot);
  else if (document.readyState !== 'loading') boot();
  else document.addEventListener('DOMContentLoaded', boot);

  /* redraw when data changes (a soft-navigation re-run of this file also lands here) */
  document.addEventListener('hub:data-merged', () => setTimeout(render, 50));

  window.RecAll = { render, collect };
})();
