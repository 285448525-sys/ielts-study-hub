/* MOCK_TYPES / BAND_TABLE / partIsScore / partWeight / estimateBand / targetCorrectFor
   moved to common.js (10/1: the homepage sprint card also needs this estimation logic, and home.html doesn't load scores.js).
   This file keeps only the review page's entry and rendering logic. */

/* 10/17 #9 level 3: question-type short codes → Chinese labels + progress bar colors.
   🔴 Must be declared before ready(): ready() synchronously calls renderMock(), and renderQtypeStats() is a function declaration (hoisted)
   — if this variable isn't initialized ahead of time, you get the weird error "function exists but label table is still undefined" (hit in 10/17 testing). */
var QTYPE_LABELS = {
  fill:   { name: '填空题',     color: 'var(--vocab)' },
  single: { name: '单选题',     color: 'var(--mock)' },
  multi:  { name: '多选题',     color: 'var(--med)' },
  match:  { name: '匹配题',     color: 'var(--warn)' },
  head:   { name: 'Heading 题', color: 'var(--primary)' },
  para:   { name: '段落匹配题', color: 'var(--vocab)' },
  map:    { name: '地图题',     color: 'var(--mock)' },
  other:  { name: '其他题型',   color: 'var(--muted)' },
};
ready(() => {
  $('#scoreDate').value = todayKey();
  $('#addScore').addEventListener('click', addScore);
  /* Tab switching
     R-2: this page's tabs went from 4 items to 2 (scores / trajectory). The original three panels (#tab-breakdown /
     #tab-overall / #tab-speaking) are mounted inside #tab-score and are no longer .tab-panel,
     so here "clear all .tab-panel" won't hurt them — they show/hide together with the outer #tab-score.
     ⚠️ Don't change to "clear by parent container": this page's .tab-panel now only has #tab-score and #tab-record,
        laid flat under .review-pane, clearing all is exactly what's wanted.
     ⚠️ Added a null check for t: besides this page's two, there are .tab-btn elsewhere on the page,
        clicking them may mean $('#tab-xxx') doesn't exist, and the old code would throw a TypeError. */
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      const t = $('#tab-' + btn.dataset.tab);
      if(t) t.classList.add('active');
    });
  });
  // Section mocks (full test / single passage or single skill)
  $('#mkDate').value = todayKey();
  $('#mkGran').addEventListener('change', onMockGran);
  $('#mkType').addEventListener('change', onMockType);
  $('#mkAdd').addEventListener('click', addMock);
  if($('#mkFilter')) $('#mkFilter').addEventListener('change', renderMock);   // 9/13: stats + list both follow the range filter (originally only stats refreshed, list didn't → inconsistent conventions)
  // 9/29 Zhizhi: the detail-records list has its own filter (subject / full-paper vs single-passage); it applies only to the list and does not affect the stats scope above
  if($('#mkListType')) $('#mkListType').addEventListener('change', renderMockList);
  if($('#mkListGran')) $('#mkListGran').addEventListener('change', renderMockList);
  onMockType();
  onMockGran();   // 9/10: default granularity = single item; on init, put "select Part / correct count" into the visible state
  renderMock();
  render();
});

function overall(l, r, w, s){
  const avg = (Number(l) + Number(r) + Number(w) + Number(s)) / 4;
  return Math.round(avg * 2) / 2;
}

/* 🔴 SCORE-REFRESH-1 (10-29, found in A2 self-check):
   The blocks at the top of the scores screen (total score ring / trend chart / score records / per-section accuracy) are all drawn by
   paintAll() in js/rvx-data.js and render() in js/rec-all.js — **not this file's render()**.
   This file used to render() only its own old panel (long since hidden by CSS cleanup),
   so "fill in four section scores → Save" saved successfully and the toast popped, but the on-screen total was still "—",
   the trend chart stayed empty, and a new record only appeared after a page refresh — she hit this on the first casual click.
   This adds one unified "redraw after save" pass, used by all three save/delete entry points (full-paper score, section mock, delete record). */
function repaintReview(){
  try{ if(typeof window.hubRepaintReviewE === 'function') window.hubRepaintReviewE(); }catch(e){}
  try{ if(window.RecAll && typeof window.RecAll.render === 'function') window.RecAll.render(); }catch(e){}
}
window.repaintReview = repaintReview;

function addScore(){
  const date = $('#scoreDate').value || todayKey();
  const l = $('#scL').value, r = $('#scR').value, w = $('#scW').value, s = $('#scS').value;
  if(l === '' || r === '' || w === '' || s === ''){ toast('四项分数都要填'); return; }
  // Validate range 0–9 and a multiple of 0.5
  const vals = [l, r, w, s];
  for(const v of vals){
    const n = Number(v);
    if(isNaN(n) || n < 0 || n > 9){ toast('分数必须在 0–9 之间'); return; }
    if(Math.abs(n * 2 - Math.round(n * 2)) > 1e-9){ toast('分数须为 0.5 的整数倍（如 5.5、6.0）'); return; }
  }
  // Duplicate check for the same date
  const existing = DATA.scores.find(x => x.date === date);
  if(existing && !confirm(date + ' 已有记录，是否覆盖？')) return;
  if(existing){
    existing.listening = Number(l);
    existing.reading = Number(r);
    existing.writing = Number(w);
    existing.speaking = Number(s);
    existing.note = $('#scNote').value.trim();
  } else {
    DATA.scores.push({
      id: uid(), date,
      listening: Number(l), reading: Number(r), writing: Number(w), speaking: Number(s),
      note: $('#scNote').value.trim()
    });
  }
  hubSave();
  $('#scL').value = $('#scR').value = $('#scW').value = $('#scS').value = '';
  $('#scNote').value = '';
  render();
  repaintReview();
  toast('已保存 ' + date + ' 成绩');
}

function deleteScore(id){
  const rec = DATA.scores.find(x => x.id === id);
  if(!rec) return;
  if(!confirm('确定删除 ' + rec.date + ' 的成绩？此操作不可恢复。')) return;
  DATA.scores = DATA.scores.filter(x => x.id !== id);
  DATA.deletedIds = DATA.deletedIds || [];
  if(id != null && !DATA.deletedIds.includes(id)) DATA.deletedIds.push(id);
  hubSave(); render(); repaintReview();
}

function render(){
  const list = DATA.scores.slice().sort((a,b) => String(b.date||'').localeCompare(String(a.date||'')));
  const t = DATA.settings.targets || {};
  const targetOverall = t.overall || 0;
  const hasTargets = targetOverall > 0;

  /* R-3 (10-24): overview five cards + four-subject comparison bars + action suggestion merged into one focus block.
     No new stats logic: total = overall(), target = DATA.settings.targets,
     countdown = examCountdown(), sessions taken = list.length — all old values computed before render,
     just written into the focus block's big text / bottom two cells / conclusion line. */
  const cd = examCountdown();
  const examMd = cd.md || '考试';
  /* EMP-1: examCountdown() lives in the shared layer; when no exam date is set it returns '--' (looks like a failed read) → this page shows '—' */
  const dLabel = (cd.label === '--' || cd.label == null) ? '—' : cd.label;
  const latest = list.length ? list[0] : null;
  const latestLo = latest ? overall(latest.listening, latest.reading, latest.writing, latest.speaking) : null;

  /* ---- Focus block header / big total score ---- */

  /* EMP-1 (10-26): empty-state action card. Draft = design/_mockup-full-site-empty-state-system-2026-10-26.html
     Four pieces = icon (tells people what scenario this is) + title (current state) + one-line guidance (where to go next) + primary button.
     Adds a "next step" over the old single gray line, and visually separates "no data yet (normal)" from "page crashed". */
  function emptyStateHtml(o){
    o = o || {};
    var ico = o.ico || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="width:26px;height:26px"><path d="M4 19.5V5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v14"/><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H19"/><path d="M8 7h7M8 11h5"/></svg>';
    var acts = '';
    if(o.primary){ acts += '<button class="btn-primary" type="button" data-emp="' + o.primary.act + '">' + o.primary.label + '</button>'; }
    if(o.ghost){ acts += '<button class="btn-ghost" type="button" data-emp="' + o.ghost.act + '">' + o.ghost.label + '</button>'; }
    return '<div class="empty-state">'
      + '<div class="es-ico" aria-hidden="true">' + ico + '</div>'
      + '<div class="es-title">' + (o.title || '') + '</div>'
      + (o.desc ? '<div class="es-desc">' + o.desc + '</div>' : '')
      + (acts ? '<div class="es-actions">' + acts + '</div>' : '')
      + '</div>';
  }
  const setTxt = (id, v) => { const el = document.getElementById(id); if(el) el.textContent = v; };
  setTxt('rvFocusLab', list.length ? '最近一次' : '还没有成绩记录');
  setTxt('rvFocusDate', latest ? String(latest.date || '') : '');
  setTxt('rvFocusNum', latestLo != null ? latestLo.toFixed(1) : '—');   /* EMP-1: '--' looks like a failed read → '—' */
  setTxt('rvFocusUnit', '总分 · 目标 ' + (hasTargets ? targetOverall.toFixed(1) : '未设'));
  /* Bottom two cells: countdown and sessions taken **must stay permanent** (the two numbers she most wants to see every day) */
  setTxt('rvFocusCdLab', '距 ' + (examMd || '考试') + ' 还有');
  setTxt('rvFocusCdVal', dLabel);
  setTxt('rvFocusCount', String(list.length));

  /* ---- Legacy container #scoreStats: only carries the "no scores yet" guidance in the empty state ----
     After R-3 the focus block itself shows total/target/countdown/session count, so those five cards would be the same thing a fourth time → not rendered in the normal state.
     The empty state still uses the original statCard + renderEmpty combo (CSS decides visibility via :has(.empty)). */
  const statBox = $('#scoreStats');
  if(statBox){
    if(list.length === 0){
      statBox.innerHTML =
        statCard('距 ' + (examMd || '考试') + ' 还有', dLabel, 'var(--warn)') +
        (hasTargets ? statCard('本场目标', targetOverall.toFixed(1), 'var(--med)') : statCard('本场目标', '未设', 'var(--muted)')) +
        '<div style="grid-column:1/-1">' + emptyStateHtml({
          title:'还没有做过模考',
          desc:'先去模考页做一套真题，成绩和轨迹会自动累积到这里，一眼看清哪科最弱。',
          primary:{ act:'goMock', label:'去做一套模考' },
          ghost:{ act:'goAddScore', label:'手动录一次成绩' }
        }) + '</div>';
    } else {
      statBox.innerHTML = '';
    }
  }

  // bars (latest vs target) — changed to a "X points behind" comparison; the biggest gap is pinned on top in red
  const barBox = $('#scoreBars');
  if(list.length === 0){
    // 10/10 batch ④: give guidance in the empty state (the old "No data." was a pure placeholder; new users didn't know they had to enter data on this page themselves)
    barBox.innerHTML = emptyStateHtml({
      title:'还没有四科成绩',
      desc:'把一次模考的四科分填进去，这里就会显示各科与目标的差距。',
      primary:{ act:'goAddScore', label:'添加真题成绩' }
    });
  } else if(!hasTargets){
    barBox.innerHTML = emptyStateHtml({
      title:'还没设目标分数',
      desc:'设一个目标总分与四科目标，这里才能算出「还差多少」。',
      primary:{ act:'goSettings', label:'去设置目标' }
    });
  } else {
    const x = list[0];
    const mods = [
      { name:'听力', icon:'🎧', color:'var(--mock)', val:x.listening, target:t.listening||0 },
      { name:'阅读', icon:'📖', color:'var(--vocab)', val:x.reading,   target:t.reading||0 },
      { name:'写作', icon:'✏️', color:'var(--warn)',  val:x.writing,   target:t.writing||0 },
      { name:'口语', icon:'🗣', color:'var(--med)',   val:x.speaking,  target:t.speaking||0 },
    ];
    mods.forEach(m => { m.gap = Math.round((m.val - m.target) * 2) / 2; });
    mods.sort((a, b) => a.gap - b.gap);              // smallest gap (most negative = biggest shortfall) pinned on top
    const worstGap = mods[0].gap;
    barBox.innerHTML = mods.map(m => {
      const isWorst = m.gap === worstGap && m.gap < 0;   // mark red only when there is a real shortfall (negative gap)
      const tag = m.gap < 0 ? '还差 ' + Math.abs(m.gap).toFixed(1) + ' 分'
                : (m.gap > 0 ? '已超 ' + m.gap.toFixed(1) + ' 分' : '已达标');
      const cls = m.gap < 0 ? 'down' : 'up';
      return `<div class="gap-row${isWorst ? ' gap-worst' : ''}">
        <span class="gap-ic" style="color:${m.color}">${m.icon}</span>
        <span class="gap-name">${m.name}</span>
        <span class="gap-val">${m.val} / 目标 ${m.target}</span>
        <span class="badge ${cls} gap-tag">${tag}</span>
      </div>`;
    }).join('');
  }

  // Action suggestion (weakest item) — since R-3, it is the one-line conclusion at the bottom of the focus block
  const tipBox = $('#actionTip');
  if(tipBox){
    if(list.length === 0 || !hasTargets){
      tipBox.innerHTML = '';
    } else {
      const x = list[0];
      const mods = [
        { name:'听力', val:x.listening, target:t.listening||0 },
        { name:'阅读', val:x.reading,   target:t.reading||0 },
        { name:'写作', val:x.writing,   target:t.writing||0 },
        { name:'口语', val:x.speaking,  target:t.speaking||0 },
      ];
      mods.forEach(m => { m.gap = Math.round((m.val - m.target) * 2) / 2; });
      mods.sort((a, b) => a.gap - b.gap);
      const w = mods[0];
      /* 10-24 she banned emoji: the two original lines had 💡 / 🎉 → removed, text only */
      if(w.gap < 0){
        tipBox.innerHTML = '最弱项 <b>' + w.name + '</b>（差 ' + Math.abs(w.gap).toFixed(1) + ' 分），先补它：'
          + '<a href="practice.html" class="tip-link">去练' + w.name + ' →</a>';
      } else {
        tipBox.innerHTML = '四项均已达目标，保持节奏即可。';
      }
    }
  }

  // list
  const box = $('#scoreList');
  if(list.length === 0){
    box.innerHTML = renderEmpty('还没有成绩记录。点下面「添加真题成绩」录一条，这里会按时间列出每次成绩。');
    /* 🔴 R-4: the trend chart must **be drawn even in the empty state** (renderTrend has its own "no mock scores yet" empty-state copy),
       otherwise that block stays a blank board until scores are entered for the first time. The old direct return here skipped it. */
    renderTrend();
    return;
  }
  box.innerHTML = list.map(x => {
    const lo = overall(x.listening, x.reading, x.writing, x.speaking);
    const diff = Math.round((lo - targetOverall) * 2) / 2;
    const reached = diff >= 0;
    return `<div class="score-row">
      <strong style="min-width:96px">${x.date}</strong>
      <span class="badge l">听 ${x.listening}</span>
      <span class="badge r">读 ${x.reading}</span>
      <span class="badge w">写 ${x.writing}</span>
      <span class="badge s">口 ${x.speaking}</span>
      <span class="badge overall">总分 ${lo.toFixed(1)}</span>
      <span class="badge ${reached ? 'up' : 'down'}">${reached ? '已达标' : '还差 ' + Math.abs(diff).toFixed(1) + ' 分'}</span>
      ${x.note ? `<span class="muted">${escapeHtml(x.note)}</span>` : ''}
      <button class="plan-del" data-del="${x.id}" title="删除" style="margin-left:auto">✕</button>
    </div>`;
  }).join('');
  box.querySelectorAll('button[data-del]').forEach(b =>
    b.addEventListener('click', () => deleteScore(b.dataset.del)));

  /* 🔴 R-4 (10-24): hook up renderTrend — this function had never been called once since launch
     (there was no #trendChart container anywhere, so it returned on its first line). This batch adds the container + calls it here,
     and it redraws after deleting/adding scores too, not just once on first render. */
  renderTrend();
}

/* ===== Score trend line chart (SVG) ===== */
function renderTrend(){
  const box = $('#trendChart'); if(!box) return;
  const list = DATA.scores.slice().sort((a,b) => String(a.date||'').localeCompare(String(b.date||'')));
  if(list.length === 0){
    box.innerHTML = renderEmpty('还没有模考成绩，考完第一场就来填吧。');
    return;
  }
  if(list.length === 1){
    // Single point: draw a "current vs target" comparison + progress copy (no longer just a placeholder)
    const t = DATA.settings.targets || {};
    const s = list[0];
    const W = 660, H = 300, padL = 34, padR = 16, padT = 16, padB = 34;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const Y = v => padT + plotH * (1 - Math.max(0, Math.min(9, v)) / 9);
    const X = padL + plotW / 2;
    const series = [
      { key:'listening', name:'听力', color:'var(--mock)', target:t.listening||5.5 },
      { key:'reading',   name:'阅读', color:'var(--vocab)', target:t.reading||6.5 },
      { key:'writing',   name:'写作', color:'var(--warn)',  target:t.writing||5.5 },
      { key:'speaking',   name:'口语', color:'var(--med)',   target:t.speaking||5.5 },
    ];
    let grid = '';
    for(let g = 0; g <= 9; g++){ const gy = Y(g); grid += `<line x1="${padL}" y1="${gy}" x2="${W-padR}" y2="${gy}" style="stroke:var(--line)" stroke-width="1"/>`; grid += `<text x="${padL-6}" y="${gy+4}" text-anchor="end" font-size="10" style="fill:var(--muted)">${g}</text>`; }
    let body = '';
    series.forEach(se => {
      const v = s[se.key], cy = Y(v), ty = Y(se.target);
      body += `<line x1="${padL}" y1="${ty}" x2="${W-padR}" y2="${ty}" stroke="${se.color}" stroke-width="1.5" stroke-dasharray="5 4" opacity=".6"/>`;
      body += `<circle cx="${X}" cy="${cy}" r="6" style="fill:${se.color}"/>`;
      body += `<text x="${X+12}" y="${cy+4}" font-size="12" style="fill:var(--ink);font-weight:700">${se.name} ${v}</text>`;
      body += `<text x="${W-padR}" y="${ty-4}" text-anchor="end" font-size="10" style="fill:${se.color}">目标 ${se.target}</text>`;
    });
    box.innerHTML = `<div style="overflow-x:auto"><svg viewBox="0 0 ${W} ${H}" width="100%" style="min-width:520px">${grid}${body}</svg></div>`
      + `<div class="rv-trend-note">只有 1 次模考，先画出「当前 vs 目标」。再考 1 次就能看到完整趋势。</div>`;
    return;
  }
  /* 🔴 R-REC-2 (10-25): tier by session count. Her original words: "the score trend, just three exams, do we really need such a big line chart
     I feel it's unnecessary" — 3 points show no trend, only magnitude; the line is noise, not information.
       0 sessions → empty state (already returned above)   1 session → four lines of big text (already returned above)
       2~3 sessions → horizontal session bars + target comparison   4~7 sessions → compact line chart   8+ sessions → full-size line chart
     Tiers switch automatically on list.length; she doesn't have to choose manually. Data structure / #trendChart / DATA.scores untouched. */
  const SERIES = [
    { key:'listening', name:'听力', short:'听', color:'var(--mock)',   target:5.5 },
    { key:'reading',   name:'阅读', short:'读', color:'var(--vocab)',  target:6.5 },
    { key:'writing',   name:'写作', short:'写', color:'var(--warn)',   target:5.5 },
    { key:'speaking',  name:'口语', short:'口', color:'var(--med)',    target:5.5 },
  ];
  const tg = DATA.settings.targets || {};
  const tgtOf = se => Number(tg[se.key] != null ? tg[se.key] : se.target) || se.target;
  /* Score 0~9 → bar length percentage (same mapping as the line chart's Y axis; the "high/low" read from both places must agree) */
  const pctOf = v => Math.max(0, Math.min(100, Math.max(0, Math.min(9, Number(v) || 0)) / 9 * 100));

  /* ── 2~3 sessions: session bars + target comparison (no line chart) ── */
  if(list.length <= 3){
    const cards = list.map((s, i) => {
      const isLast = (i === list.length - 1);
      const rows = SERIES.map(se => {
        const v = s[se.key];
        return '<div class="rt-r"><i style="background:' + se.color + '"></i>'
          + '<span class="rt-nm">' + se.short + '</span>'
          + '<span class="rt-bar"><i style="width:' + pctOf(v) + '%;background:' + se.color + '"></i></span>'
          + '<b>' + v + '</b></div>';
      }).join('');
      return '<div class="rt-st' + (isLast ? ' rt-cur' : '') + '">'
        + '<div class="rt-d">' + String(s.date || '').slice(5) + '</div>'
        + '<div class="rt-lb">第 ' + (i + 1) + ' 场' + (isLast ? ' · 最新' : '') + '</div>'
        + '<div class="rt-rows">' + rows + '</div></div>';
    }).join('<span class="rt-arrow">›</span>');

    /* Target comparison: bar = current score, black vertical line = target score position, gap written on the right */
    const latest = list[list.length - 1];
    const trows = SERIES.map(se => {
      const cur = Number(latest[se.key]) || 0, goal = tgtOf(se);
      const ok = cur >= goal;
      const gap = ok
        ? (cur > goal ? '已超过' : '已达标')
        : ('还差 ' + (Math.round((goal - cur) * 2) / 2).toFixed(1));
      return '<div class="rt-tg"><span class="rt-nm">' + se.name + '</span>'
        + '<span class="rt-bar"><i class="rt-fill" style="width:' + pctOf(cur) + '%;background:' + se.color + '"></i>'
        + '<i class="rt-tick" style="left:' + pctOf(goal) + '%"></i></span>'
        + '<span class="rt-val">' + latest[se.key] + '</span>'
        + '<span class="rt-gap" style="color:' + (ok ? 'var(--ok)' : 'var(--warn)') + '">' + gap + '</span></div>';
    }).join('');

    box.innerHTML = '<div class="rt-streak">' + cards + '</div>'
      + '<div class="rt-tgt">' + trows + '</div>'
      + '<div class="rv-trend-note">黑竖线是目标分。条是当前分，线在条右边 = 还没到，线在条左边 = 已超过。</div>';
    return;
  }

  /* ── 4+ sessions: line chart. 4~7 sessions use the compact version (half height, grid keeps only the 4/6/8 lines, numbers dropped) ── */
  const compact = list.length <= 7;
  const W = 660, H = compact ? 180 : 300, padL = 34, padR = 16, padT = 16, padB = 34;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const X = i => padL + (list.length === 1 ? plotW/2 : plotW * i / (list.length - 1));
  const Y = v => padT + plotH * (1 - Math.max(0, Math.min(9, v)) / 9);
  const series = [
    { key:'listening', name:'听力', color:'var(--mock)' },
    { key:'reading',   name:'阅读', color:'var(--vocab)' },
    { key:'writing',   name:'写作', color:'var(--warn)' },
    { key:'speaking',  name:'口语', color:'var(--med)' },
  ];
  let grid = '';
  /* Grid: compact version draws only the 4/6/8 lines with no numbers (10 lines in a short chart are pure noise); full version keeps 0~9 with numbers */
  const gridVals = compact ? [4, 6, 8] : [0,1,2,3,4,5,6,7,8,9];
  for(const g of gridVals){
    const gy = Y(g);
    grid += `<line x1="${padL}" y1="${gy}" x2="${W-padR}" y2="${gy}" style="stroke:var(--line)" stroke-width="1"/>`;
    if(!compact) grid += `<text x="${padL-6}" y="${gy+4}" text-anchor="end" font-size="10" style="fill:var(--muted)">${g}</text>`;
  }
  let xlabels = '';
  list.forEach((s, i) => { xlabels += `<text x="${X(i)}" y="${H-padB+16}" text-anchor="middle" font-size="10" style="fill:var(--muted)">${s.date.slice(5)}</text>`; });
  let paths = '';
  series.forEach(se => {
    const pts = list.map((s,i) => X(i) + ',' + Y(s[se.key]));
    paths += `<polyline points="${pts.join(' ')}" fill="none" style="stroke:${se.color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
    list.forEach((s,i) => { paths += `<circle cx="${X(i)}" cy="${Y(s[se.key])}" r="3" style="fill:${se.color}"/>`; });
  });
  const legend = series.map(se => `<span style="display:inline-flex;align-items:center;gap:5px;margin-right:12px;font-size:12px"><span style="width:11px;height:11px;border-radius:3px;background:${se.color}"></span>${se.name}</span>`).join('');
  box.innerHTML = `<div style="overflow-x:auto"><svg viewBox="0 0 ${W} ${H}" width="100%" style="min-width:520px">${grid}${paths}${xlabels}</svg></div><div style="margin-top:8px">${legend}</div>`;
  if(compact) box.innerHTML += `<div class="rv-trend-note">已经有 ${list.length} 场成绩，这里能看出走向了。</div>`;
}

/* ===== Section mock accuracy (full paper / single passage item) ===== */
function onMockType(){
  const cfg = MOCK_TYPES[$('#mkType').value];
  $('#mkPart').innerHTML = cfg.parts.map(p => `<option value="${p.label}">${p.label}</option>`).join('');
  if($('#mkGran').value === 'whole') renderPartInputs();
  else renderSinglePartInput();
}
function onMockGran(){
  const whole = $('#mkGran').value === 'whole';
  /* 9/10: after the five controls merged into one row, the two cells in single-item mode each have their own id, hidden together when switching to full paper */
  $('#mkPartPick').hidden = whole;
  $('#mkPartInputWrap').hidden = whole;
  $('#mkParts').hidden = !whole;
  if(whole) renderPartInputs();
  else renderSinglePartInput();
}
function renderSinglePartInput(){
  const cfg = MOCK_TYPES[$('#mkType').value];
  const isScore = cfg.mode === 'score';
  $('#mkPartInputLabel').textContent = isScore ? '得分（0–9，可 .5）' : '答对题数';
  const inp = $('#mkPartInput');
  inp.type = 'number';
  inp.min = '0';
  inp.placeholder = isScore ? '0–9' : '0';
  if(isScore){
    inp.step = '0.5';
    inp.max = '9';
  } else {
    inp.removeAttribute('step');
    inp.removeAttribute('max');
  }
}
function renderPartInputs(){
  const cfg = MOCK_TYPES[$('#mkType').value];
  const isScore = cfg.mode === 'score';
  $('#mkParts').className = isScore ? 'mk-parts mk-parts-grid' : 'mk-parts mk-parts-inline';
  $('#mkParts').innerHTML = cfg.parts.map(p => {
    const label = p.label;
    const def = cfg.parts.find(x => x.label === label) || {};
    if(isScore){
      return `<div class="mk-part mk-part-grid">
        <div class="mk-part-label">${label}</div>
        <div class="mk-part-inputs">
          <div><label>得分（0–9，可 .5）</label><input type="number" step="0.5" min="0" max="9" class="mk-score" data-part="${label}" placeholder="选填" /></div>
        </div>
      </div>`;
    }
    return `<div class="mk-part mk-part-inline">
      <span class="mk-part-label">${label}</span>
      <input type="number" min="0" class="mk-correct" data-part="${label}" placeholder="0" />
      <input type="hidden" class="mk-total" data-part="${label}" value="${def.defaultTotal || ''}" />
    </div>`;
  }).join('');
}

/* EMP-1 (10-26): action button on the empty-state card.
   Uses document delegation + element-level idempotent markers: after a soft navigation replaces <main> the button is new, and a window-level marker would block rebinding. */
document.addEventListener('click', function(ev){
  var b = ev.target && ev.target.closest ? ev.target.closest('[data-emp]') : null;
  if(!b) return;
  ev.preventDefault();
  var act = b.getAttribute('data-emp');
  try{
    if(act === 'goMock'){ location.href = 'bank.html'; return; }
    if(act === 'goSettings'){ location.href = 'settings.html?pane=targets'; return; }
    if(act === 'goAddScore'){
      var w = document.getElementById('mkAddWrap');
      if(w){ w.open = true; w.scrollIntoView({ block:'center', behavior:'smooth' }); }
      return;
    }
  }catch(e){}
});

function addMock(){
  const type = $('#mkType').value;
  const cfg = MOCK_TYPES[type];
  const gran = $('#mkGran').value;
  const date = $('#mkDate').value || todayKey();
  const isScore = cfg.mode === 'score';
  const parts = [];
  let bad = false;
  if(gran === 'part'){
    const label = $('#mkPart').value;
    const v = ($('#mkPartInput').value || '').trim();
    if(v === ''){ toast('请填写' + (isScore ? '得分' : '答对题数')); return; }
    if(isScore){
      const num = Number(v);
      if(!(num >= 0) || num > 9 || Math.abs(num * 2 - Math.round(num * 2)) > 1e-9){
        toast('得分必须在 0–9 之间且为 0.5 的整数倍'); return;
      }
      parts.push({ label, score: num });
    } else {
      const def = cfg.parts.find(p => p.label === label) || {};
      const tv = Number(def.defaultTotal || 0);
      if(!(tv > 0)){ toast('该 Part 无默认总题数'); return; }
      const cv = Number(v);
      if(!(cv >= 0) || cv > tv){ toast('答对必须是 0~' + tv + ' 之间（' + label + '）'); return; }
      parts.push({ label, correct: cv, total: tv });
    }
  } else {
    document.querySelectorAll('#mkParts .mk-part').forEach(row => {
      const label = row.querySelector('.mk-correct, .mk-score').dataset.part;
      if(isScore){
        const sv = (row.querySelector('.mk-score').value || '').trim();
        if(sv === '') return;
        const v = Number(sv);
        if(!(v >= 0) || v > 9){ toast('得分必须在 0–9 之间（' + label + '）'); bad = true; return; }
        parts.push({ label, score: v });
      } else {
        const c = (row.querySelector('.mk-correct').value || '').trim();
        const t = (row.querySelector('.mk-total').value || '').trim();
        // ⚠️ Parts where only the total question count was filled (prefilled default) but not the correct count must be skipped — otherwise they'd be saved as an all-zero fake record of "0 correct / total questions"
        if(c === '') return;
        const cv = Number(c), tv = Number(t);
        if(!(tv > 0)){ toast('总题数必须大于 0（' + label + '）'); bad = true; return; }
        if(!(cv >= 0) || cv > tv){ toast('答对必须是 0~总题数 之间（' + label + '）'); bad = true; return; }
        parts.push({ label, correct: cv, total: tv });
      }
    });
  }
  if(bad) return;
  if(parts.length === 0){ toast('至少填一个 part 的' + (isScore ? '得分' : '答对 / 总题数')); return; }
  DATA.mockRecords.unshift({ id:uid(), date, granularity:gran, type, parts });
  hubSave();
  if(gran === 'whole') renderPartInputs();
  else $('#mkPartInput').value = '';
  renderMock();
  /* SCORE-REFRESH-1: section mocks must also refresh the blocks at the top of the screen, otherwise the new record doesn't appear in "all records" and the trend chart doesn't move */
  try{ if(typeof repaintReview === 'function') repaintReview(); }catch(e){}
  // Full paper + objective questions: also estimate the IELTS band for the paper
  let msg = '已保存分项模考';
  if(gran === 'whole' && !isScore){
    const tc = parts.reduce((s,p) => s + p.correct, 0);
    const tt = parts.reduce((s,p) => s + p.total, 0);
    const band = estimateBand(type, tc, tt);
    if(band != null) msg += '（' + cfg.name + '整卷约 ' + band.toFixed(1) + ' 分）';
    // 9/15 target-gap feedback: target correct count derived from the target band on the settings page (Listening 5.5→21, Reading 6.5→28)
    const n = targetCorrectFor(type, (DATA.settings.targets || {})[type]);
    if(n != null){
      if(tc >= n) msg += '，已达' + cfg.name + '目标 ' + n + ' 个 ✓';
      else msg += '，距' + cfg.name + '目标 ' + n + ' 个还差 ' + (n - tc) + ' 个';
    }
  }
  toast(msg);
}

/* partIsScore / partWeight / estimateBand moved to common.js (10/1) */

/* Aggregate four-dimension averages from everyday practice records on the speaking page.
   New records may have no score after the scoring mechanism was disabled, but as long as old records / scores after restoration still have score, it is usable.
   Returns a { sum, wsum } object; labels match MOCK_TYPES.speaking.parts. */
function aggregateSpeakingPracticeScores(cutoffTs){
  const byPart = {};
  let totalSum = 0, totalW = 0;
  (DATA.speaking || []).forEach(s => {
    if(!s || !s.answers) return;
    const allAns = Object.values(s.answers);
    allAns.forEach(a => {
      (a && a.records || []).forEach(r => {
        if(!r || !r.score) return;
        if(cutoffTs && r.ts && r.ts < cutoffTs) return;   // Last ten days: old data without ts carries no date and can't be assigned to a window, so keep it
        const map = [
          { k:'fluency',      l:'流利度 Fluency', w:1 },
          { k:'vocabulary',   l:'词汇 Lexical',   w:1 },
          { k:'grammar',      l:'语法 Grammar',    w:1 },
          { k:'pronunciation',l:'发音 Pronunciation', w:1 }
        ];
        map.forEach(m => {
          const v = parseFloat(r.score[m.k]);
          if(isNaN(v)) return;
          const p = byPart[m.l] || (byPart[m.l] = { sum:0, wsum:0 });
          p.sum += v; p.wsum += 1;
          totalSum += v; totalW += 1;
        });
      });
      // Legacy data compatibility: a.score hangs directly on the answer (not a records array)
      if(a.score && !Array.isArray(a.records)){
        const map = [
          { k:'fluency',      l:'流利度 Fluency', w:1 },
          { k:'vocabulary',   l:'词汇 Lexical',   w:1 },
          { k:'grammar',      l:'语法 Grammar',    w:1 },
          { k:'pronunciation',l:'发音 Pronunciation', w:1 }
        ];
        map.forEach(m => {
          const v = parseFloat(a.score[m.k]);
          if(isNaN(v)) return;
          const p = byPart[m.l] || (byPart[m.l] = { sum:0, wsum:0 });
          p.sum += v; p.wsum += 1;
          totalSum += v; totalW += 1;
        });
      }
    });
  });
  return { byPart, overall: totalW ? { sum: totalSum, wsum: totalW } : null };
}

/* Determine whether a record is a full speaking mock → moved to common.js (10/1, isSpeakingMockRec) */

/* Aggregate one full speaking mock record into the four-dimension structure needed by "section mock".
   New format: parts.p1/p2/p3 contain {fc,lr,gra,overall}, pronunciation taken from pronunciationScore
   Old format: dims contain {fluency,lexical,grammar,pronunciation}
   Returns { byPart, overall }; overall uses the record's total Band, the four dimensions feed the progress bars below. */
function aggregateSpeakingMockRecord(r){
  const byPart = {};
  let dimSum = 0, dimW = 0;

  // New format
  if(r.parts && typeof r.parts === 'object' && !Array.isArray(r.parts)){
    ['p1','p2','p3'].forEach(k => {
      const p = r.parts[k];
      if(!p) return;
      const map = [
        { k:'fc',  l:'流利度 Fluency' },
        { k:'lr',  l:'词汇 Lexical' },
        { k:'gra', l:'语法 Grammar' }
      ];
      map.forEach(m => {
        const v = parseFloat(p[m.k]);
        if(isNaN(v)) return;
        const pa = byPart[m.l] || (byPart[m.l] = { sum:0, wsum:0 });
        pa.sum += v; pa.wsum += 1;
        dimSum += v; dimW += 1;
      });
    });
    const pron = parseFloat(r.pronunciationScore);
    if(!isNaN(pron)){
      const pa = byPart['发音 Pronunciation'] || (byPart['发音 Pronunciation'] = { sum:0, wsum:0 });
      pa.sum += pron; pa.wsum += 1;
      dimSum += pron; dimW += 1;
    }
  }

  // Old format
  if(r.dims && typeof r.dims === 'object'){
    const map = [
      { k:'fluency',     l:'流利度 Fluency' },
      { k:'lexical',     l:'词汇 Lexical' },
      { k:'grammar',     l:'语法 Grammar' },
      { k:'pronunciation', l:'发音 Pronunciation' }
    ];
    map.forEach(m => {
      const v = parseFloat(r.dims[m.k]);
      if(isNaN(v)) return;
      const pa = byPart[m.l] || (byPart[m.l] = { sum:0, wsum:0 });
      pa.sum += v; pa.wsum += 1;
      dimSum += v; dimW += 1;
    });
  }

  const overall = parseFloat(r.overall);
  if(isNaN(overall)) return null;
  return { byPart, overall: { sum: overall, wsum: 1 } };
}

/* Lower bound of the last-ten-days window (Zhizhi 9/10: range filter changed to All / Last ten days).
   Including today, 10 calendar days total; built from local date parts, toISOString is forbidden (UTC+8 would roll back one day). */
function mkRecentCutoff(){
  const d = new Date();
  d.setDate(d.getDate() - 9);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function mkRecentCutoffTs(){
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime() - 9 * 86400000;
}

/* 10/17 #9 level 3: accuracy by question type.
   Data source = mockRecords[].detail[].t (question type short code) persisted by the practice page (js/bank.js) on submit.
   🔴 Three rules to remember:
   ① Only per-question details from "real answers on the practice page" are counted — records manually entered on the review page have no detail and naturally don't enter this block;
   ② Question type codes come from bank.js's qtypeCode(), same source as the practice page's render branches
      (she corrected on 10/15 that "paragraph matching ≠ Heading questions"; both sides must use the same definition, otherwise stats contradict the paper);
   ③ detail only started being stored on 10/16, and the question-type field only on 10/17 →
      historical records lack it; this must **skip rather than show 0%** (0% reads as "all wrong" = a false statement). */

/* Aggregate by question type (same "All / Last ten days" scope as mockAggregate) */
function qtypeAggregate(range){
  const agg = {};
  const cutoff = range === 'recent' ? mkRecentCutoff() : '';
  DATA.mockRecords.forEach(r => {
    if(cutoff && String(r.date || '') < cutoff) return;
    const det = Array.isArray(r.detail) ? r.detail : null;
    if(!det) return;
    det.forEach(d => {
      const code = (d && d.t) ? String(d.t) : '';
      if(!code) return;                       /* Old records have no question-type field → skip, neither error nor count as 0 */
      const a = agg[code] || (agg[code] = { c: 0, t: 0 });
      a.t++; if(d.ok) a.c++;
    });
  });
  return agg;
}

function renderQtypeStats(){
  const box = $('#mkQtStats'); if(!box) return;
  const range = $('#mkFilter') ? $('#mkFilter').value : 'all';
  const agg = qtypeAggregate(range);
  const codes = Object.keys(agg).filter(c => agg[c].t > 0);
  if(!codes.length){
    box.innerHTML = renderEmpty('还没有可统计的做题明细。在做题页交卷后，这里会按题型算正确率（手动录入的记录没有逐题信息，不计入）。');
    return;
  }
  codes.sort((a, b) => (agg[a].c / agg[a].t) - (agg[b].c / agg[b].t));   /* Accuracy low → high, weakest pinned on top */
  const total = codes.reduce((s, c) => s + agg[c].t, 0);
  const worst = codes[0], wcfg = QTYPE_LABELS[worst] || { name: worst };
  box.innerHTML = codes.map(c => {
    const a = agg[c], cfg = QTYPE_LABELS[c] || { name: c, color: 'var(--primary)' };
    return progressBar(cfg.name + '　' + a.c + '/' + a.t, a.c / a.t * 100, cfg.color);
  }).join('')
    + '<p class="mk-qt-note">共 ' + total + ' 道题（只算做题页真实作答；手动录入的记录没有逐题信息）。'
    + '正确率最低的是 <b>' + escapeHtml(wcfg.name) + '</b>（' + agg[worst].c + '/' + agg[worst].t
    + '，' + Math.round(agg[worst].c / agg[worst].t * 100) + '%），建议优先练它。</p>';
}

function mockAggregate(range){
  const byType = {}, byPart = {};
  const recent = range === 'recent';
  const cutoff = recent ? mkRecentCutoff() : '';
  const cutoffTs = recent ? mkRecentCutoffTs() : 0;

  DATA.mockRecords.forEach(r => {
    if(recent && String(r.date || '') < cutoff) return;   // Last ten days: 'YYYY-MM-DD' lexicographic order equals chronological order

    // ① Full speaking mock records → feed into the "section mock" speaking stats
    if(isSpeakingMockRec(r)){
      const sp = aggregateSpeakingMockRecord(r);
      if(!sp) return;
      const ta = byType.speaking || (byType.speaking = { c:0, t:0, sum:0, wsum:0 });
      ta.sum += sp.overall.sum; ta.wsum += sp.overall.wsum;
      Object.entries(sp.byPart).forEach(([label, p]) => {
        const key = 'speaking|' + label;
        const pa = byPart[key] || (byPart[key] = { c:0, t:0, sum:0, wsum:0 });
        pa.sum += p.sum; pa.wsum += p.wsum;
      });
      return;
    }

    // ② Regular section mock records (Listening/Reading/Writing/speaking section)
    if(!Array.isArray(r.parts)) return;
    const cfg = MOCK_TYPES[r.type];
    if(!cfg) return;
    const ta = byType[r.type] || (byType[r.type] = { c:0, t:0, sum:0, wsum:0 });
    r.parts.forEach(p => {
      if(partIsScore(p)){
        const w = partWeight(cfg, p.label);
        ta.sum += p.score * w; ta.wsum += w;   // ⚠️ The numerator must be multiplied by the weight, otherwise Task2 (weight 2) gets diluted → writing average falsely low (e.g. 5.5→3.7)
        const pa = byPart[r.type + '|' + p.label] || (byPart[r.type + '|' + p.label] = { c:0, t:0, sum:0, wsum:0 });
        pa.sum += p.score * w; pa.wsum += w;
      } else if(typeof p.correct === 'number' && typeof p.total === 'number'){
        ta.c += p.correct; ta.t += p.total;
        const pa = byPart[r.type + '|' + p.label] || (byPart[r.type + '|' + p.label] = { c:0, t:0, sum:0, wsum:0 });
        pa.c += p.correct; pa.t += p.total;
      }
    });
  });

  // ③ No full mock and no section mock for speaking → fall back to everyday practice scores from the speaking page
  const speakingHasMock = byType.speaking && byType.speaking.wsum > 0;
  if(!speakingHasMock){
    const sp = aggregateSpeakingPracticeScores(cutoffTs);   // Last-ten-days pass: everyday practice scores likewise counted only within the window
    if(sp.overall){
      byType.speaking = byType.speaking || { c:0, t:0, sum:0, wsum:0 };
      byType.speaking.sum += sp.overall.sum;
      byType.speaking.wsum += sp.overall.wsum;
      Object.entries(sp.byPart).forEach(([label, p]) => {
        const key = 'speaking|' + label;
        const pa = byPart[key] || (byPart[key] = { c:0, t:0, sum:0, wsum:0 });
        pa.sum += p.sum; pa.wsum += p.wsum;
      });
    }
  }

  return { byType, byPart };
}

function renderMockStats(){
  const range = $('#mkFilter') ? $('#mkFilter').value : 'all';   // 'all' | 'recent' (no longer filtered by granularity since 9/10)
  const { byType, byPart } = mockAggregate(range);
  const keys = Object.keys(MOCK_TYPES);
  const hasAny = DATA.mockRecords.length > 0 || (aggregateSpeakingPracticeScores().overall != null);
  const hasData = keys.some(k => byType[k] && (byType[k].wsum > 0 || byType[k].t > 0));
  const tbox = $('#mkTypeStats');
  if(!hasAny){
    tbox.innerHTML = renderEmpty('还没有分项模考记录。用上面的「添加分项记录」录一条（选科目、Part、答对题数），这里就能看题型正确率。');
  } else if(range === 'recent' && !hasData){
    tbox.innerHTML = renderEmpty('近十天还没有模考记录。');
  } else {
    /* 9/13 fix for "format keeps changing": card titles used to change copy with data state ("🎧 Listening · 22/40" ↔ "🎧 Listening (none yet)" ↔ "🗣 Speaking average"),
       so card widths jumped on every re-layout. Now the title is always "icon + subject", the value slot is uniformly number when data exists / — when not,
       and details (c/t, average) are handled by "Performance by Part" below. */
    tbox.innerHTML = '<div class="stat-grid">' + keys.map(ty => {
      const cfg = MOCK_TYPES[ty], a = byType[ty];
      if(cfg.mode === 'score'){
        const has = a && a.wsum > 0;
        return statCard(cfg.icon + ' ' + cfg.name, has ? (a.sum / a.wsum).toFixed(1) : '—', has ? cfg.color : 'var(--muted)');
      }
      const has = a && a.t > 0;
      return statCard(cfg.icon + ' ' + cfg.name, has ? Math.round(a.c / a.t * 100) + '%' : '—', has ? cfg.color : 'var(--muted)');
    }).join('') + '</div>';
  }
  const pbox = $('#mkPartStats');
  if(!hasAny || (range === 'recent' && !hasData)){
    // 10/10 batch ④: give guidance in the empty state (old "No data.")
    pbox.innerHTML = renderEmpty('还没有分项模考记录。用上面的「添加分项记录」录一条（选科目、Part、答对题数），各 Part 表现就出来了。');
  } else {
    pbox.innerHTML = keys.map(ty => {
      const cfg = MOCK_TYPES[ty];
      const modeTag = cfg.mode === 'score' ? '（各任务均分）' : '（正确率）';
      /* 9/15 Zhizhi: Part rows without data are simply not rendered — a screen full of "(none) 0%" made her think the stats were broken;
         only subject groups/rows with data are shown (same rule as the list; empty data ≠ broken). */
      const rows = cfg.parts.map(p => {
        const a = byPart[ty + '|' + p.label];
        if(cfg.mode === 'score'){
          if(!a || a.wsum === 0) return '';
          const avg = a.sum / a.wsum;
          return progressBar(cfg.icon + ' ' + p.label + '　' + avg.toFixed(1), avg / 9 * 100, cfg.color);
        }
        if(!a || a.t === 0) return '';
        const pct = a.c / a.t * 100;
        return progressBar(cfg.icon + ' ' + p.label + '　' + a.c + '/' + a.t, pct, cfg.color);
      }).filter(Boolean).join('');
      return rows ? '<div class="mk-grp"><div class="mk-grp-title">' + cfg.icon + ' ' + cfg.name + ' ' + modeTag + '</div>' + rows + '</div>' : '';
    }).filter(Boolean).join('') || renderEmpty('已录科目之外的 Part 还没有数据。');
  }
  renderQtypeStats();   /* 10/17 #9 level 3: question-type accuracy stats (follows the same range filter) */
}

/* 10/17 #9 level 2: format seconds as M:SS (time-used display). Page-local only, no global namespace pollution. */
function fmtUsedSec(sec){
  sec = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(sec / 60), s = sec % 60;
  return m + ':' + (s < 10 ? '0' : '') + s;
}

/* 10/17 #9 level 2: per-question detail expandable block.
   Data comes from mockRecords[].detail[] ({qn,user,right,ok}) persisted by bank.js doSubmit().
   🔴 Before this, per-question detail lived only in memory — lost on refresh, so historical records have no detail;
   this must tolerate its absence (no detail → don't render this entry point, not an error). */
function mkDetailHtml(r){
  const det = Array.isArray(r.detail) ? r.detail : null;
  if(!det || !det.length) return '';
  const wrong = det.filter(d => !d.ok).length;
  const chips = det.map(d => d.ok
    ? `<span class="mk-dq ok" title="答对"><b>${escapeHtml(d.qn)}</b></span>`
    : `<span class="mk-dq no" title="答错"><b>${escapeHtml(d.qn)}</b><i>${escapeHtml(d.right || '—')}</i><em>${escapeHtml(d.user || '—')}</em></span>`
  ).join('');
  const head = (r.usedSec ? `用时 ${fmtUsedSec(r.usedSec)} · ` : '') + `逐题明细（${det.length} 题，错 ${wrong}）`;
  return `<button type="button" class="mk-det-btn" data-det="${r.id}" aria-expanded="false">详情</button>`
    + `<div class="mk-det" hidden>`
    +   `<div class="mk-det-head">${head}</div>`
    +   `<div class="mk-det-grid">${chips}</div>`
    +   `<div class="mk-det-legend"><span class="lg ok"></span>答对<span class="lg no"></span>答错 · 灰底数字=正确答案，红字=你的答案</div>`
    + `</div>`;
}

function renderMockList(){
  const box = $('#mkList');
  /* 9/13 fix for split definitions: the range filter (All/Last ten days) used to apply only to the "performance stats" above,
     while the list always showed everything — so "nothing above, records below", and modules seemed to appear and disappear when switching filters.
     Now the list and stats share the mkFilter definition ('YYYY-MM-DD' lexicographic order equals chronological order, same as mockAggregate). */
  const range = $('#mkFilter') ? $('#mkFilter').value : 'all';
  const cutoff = range === 'recent' ? mkRecentCutoff() : '';
  let partRecs = DATA.mockRecords.filter(r => Array.isArray(r.parts)); // Show section records only; full speaking mocks go through their dedicated tab
  if(cutoff) partRecs = partRecs.filter(r => String(r.date || '') >= cutoff);
  /* 9/29 Zhizhi: the list's own filter — subject (Listening/Reading/Speaking/Writing) + granularity (whole paper / single passage).
     All four subjects have the granularity field (the entry form already distinguishes whole/part), so the filter is universal and needn't be disabled per subject. */
  const fType = $('#mkListType') ? $('#mkListType').value : 'all';
  const fGran = $('#mkListGran') ? $('#mkListGran').value : 'all';
  const _filtered = fType !== 'all' || fGran !== 'all';
  if(fType !== 'all') partRecs = partRecs.filter(r => r.type === fType);
  if(fGran !== 'all') partRecs = partRecs.filter(r => (r.granularity || 'part') === fGran);
  if(partRecs.length === 0){
    box.innerHTML = renderEmpty(_filtered ? '该筛选条件下暂无记录。换个科目或粒度试试。'
      : (range === 'recent' ? '近十天没有分项模考记录（上方统计同口径）。' : '还没有分项记录。用上面的「添加分项记录」录一条，这里就会按时间列出来。'));
    return;
  }
  const list = partRecs.slice().sort((a,b) => String(b.date||'').localeCompare(String(a.date||''))).filter(r => MOCK_TYPES[r.type]);   // Guard against crashes on old records with missing dates/unknown type (same rule as mockAggregate)
  box.innerHTML = list.map(r => {
    const cfg = MOCK_TYPES[r.type];
    const hasScore = r.parts.some(partIsScore);
    let overallBadge;
    if(hasScore){
      const sum = r.parts.filter(partIsScore).reduce((s,p) => s + p.score * partWeight(cfg, p.label), 0);
      const wsum = r.parts.filter(partIsScore).reduce((s,p) => s + partWeight(cfg, p.label), 0);
      const avg = wsum ? sum / wsum : 0;
      overallBadge = `<span class="badge overall">均分 ${avg.toFixed(1)}</span>`;
    } else {
      const tc = r.parts.reduce((s,p) => s + (p.correct||0), 0);
      const tt = r.parts.reduce((s,p) => s + (p.total||0), 0);
      const pct = tt ? Math.round(tc/tt*100) : 0;
      overallBadge = `<span class="badge overall">${pct}%</span>`;
    }
    /* RV2-DETAIL-UNDEF-1 (11-03, B1 reported "undefined 9/10 appears in the detail modal header"):
       parts[0] of old-format records has no label field, and the template spliced undefined straight into the badge.
       Fallback uses the same tier copy as the rest of the page: the nth tier name from that subject's parts definition (P1/P2…),
       and if there is no matching tier, fall back to 'Part' — never put undefined in front of the user. */
    const partLabelOf = (p, i) => {
      const raw = p && p.label;
      if (raw != null && String(raw).trim() !== '') return String(raw);
      const def = (cfg.parts || [])[i];
      if (def && def.label) return def.label;
      return 'Part';
    };
    const partsHtml = r.parts.map((p, i) => partIsScore(p)
      ? `<span class="badge">${partLabelOf(p, i)} · ${p.score}</span>`
      : `<span class="badge">${partLabelOf(p, i)} ${p.correct||0}/${p.total||0}</span>`).join(' ');
    // Full-paper objective questions: also estimate the paper band + target-gap feedback (target correct count derived from the target band on the settings page, 9/15)
    let estBadge = '';
    if(r.granularity === 'whole' && !hasScore){
      const tc = r.parts.reduce((s,p) => s + (p.correct||0), 0);
      const tt = r.parts.reduce((s,p) => s + (p.total||0), 0);
      const band = estimateBand(r.type, tc, tt);
      if(band != null) estBadge = ` <span class="badge up">约 ${band.toFixed(1)} 分</span>`;
      const n = targetCorrectFor(r.type, (DATA.settings.targets || {})[r.type]);
      if(n != null) estBadge += tc >= n
        ? ` <span class="badge up">已达 ${n} 个 ✓</span>`
        : ` <span class="badge">差 ${n - tc} 到 ${n}</span>`;
    }
    /* ⚠️ EXAM-E2's two buttons are **not here**: RV-CLEAN-1 hides the entire #tab-breakdown block (including the #mkList rendered by this function),
       so anything mounted here would render invisible and unclickable. They are mounted on the only visible records entry
       `.rvx-page > #recAll` (the .rec-row[data-kind="whole"] section in js/rec-all.js). Don't move them back. */
    return `<div class="score-row mk-row">
      <strong class="mk-date">${r.date}</strong>
      <span class="badge ${r.type[0]}">${cfg.icon} ${cfg.name}</span>
      <span class="badge">${r.granularity==='whole'?'整卷':'单项'}</span>
      ${overallBadge}${estBadge}
      <span class="mk-parts-inline">${partsHtml}</span>
      <button class="plan-del mk-del" data-del="${r.id}" title="删除">✕</button>
      ${mkDetailHtml(r)}
      ${r.note ? `<div class="muted mk-note">${escapeHtml(r.note)}</div>` : ''}
    </div>`;
  }).join('');
  /* 10/17 #9 level 2: expand / collapse detail. Toggle in place without re-rendering the whole table (avoids losing scroll position). */
  box.querySelectorAll('button[data-det]').forEach(b => b.addEventListener('click', () => {
    const det = b.parentNode.querySelector('.mk-det');
    if(!det) return;
    const open = det.hidden;
    det.hidden = !open;
    b.setAttribute('aria-expanded', open ? 'true' : 'false');
    b.classList.toggle('on', open);
    b.textContent = open ? '收起' : '详情';
  }));
  box.querySelectorAll('button[data-del]').forEach(b => b.addEventListener('click', () => {
    if(confirm('删除这条分项模考？')){ DATA.mockRecords = DATA.mockRecords.filter(x => x.id !== b.dataset.del); DATA.deletedIds = DATA.deletedIds || []; if(b.dataset.del != null && !DATA.deletedIds.includes(b.dataset.del)) DATA.deletedIds.push(b.dataset.del); hubSave(); renderMock(); try{ if(typeof repaintReview === 'function') repaintReview(); }catch(e){} }
  }));

}
function renderMock(){ renderMockStats(); renderMockList(); }

