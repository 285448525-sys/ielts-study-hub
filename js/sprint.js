/* Review page · Mock Exam Tab pre-exam sprint card (added to the home page 9/30; 10/1 she approved moving it to the review page — the big amber card on the home page wasn't aesthetically pleasing).
   Appears only within ≤14 days of the exam; disappears automatically after the exam (daysLeft < 0); doesn't appear if no exam date is set.

   Why it exists: long-term accumulation pages (home page/trajectory) only answer "how long did I study today / how many words did I memorize / task checklist".
   But someone taking a computer-based test in 9 days really wants to know three other things:
     1. How far am I from my target score
     2. How much have I practiced in each of the four subjects, and which one is neglected (self-study makes it easiest to skew without realizing)
     3. What to do the day before / on exam day, and how computer-based differs from paper-based
   This card answers only these three questions. Render host = #dashSprint at the top of the review page's Mock Exam Tab (id keeps the old name; zero changes to probes/historical references).

   Constraint: read-only DATA, no writing to storage, no new DATA fields (so mergeData doesn't need touching).
   Globals depended on: DATA, MODULES, ready, todayKey, examCountdown, escapeHtml. */
(function () {
  const SKILLS = ['listening', 'reading', 'writing', 'speaking'];
  const LABEL = { vocab: '词汇', listening: '听力', reading: '阅读', writing: '写作', speaking: '口语' };

  function pad(n) { return String(n).padStart(2, '0'); }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function last7Keys() {
    const out = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) out.push(ymd(new Date(now.getTime() - i * 86400000)));
    return out;
  }

  /* session.moduleId is usually a top-level id (vocab / listening / …), but historical data may also store a sub-id
     (e.g. vocab_review) — normalize both to the top level, otherwise the four-subject stats will miss entries. */
  function topOf(id) {
    if (!id) return null;
    if (LABEL[id]) return id;
    try {
      for (const m of MODULES) {
        if (m.children && m.children.some(c => c.id === id)) return m.id;
      }
    } catch (e) {}
    return null;
  }

  function weekMinutes() {
    const keys = last7Keys();
    const by = { vocab: 0, listening: 0, reading: 0, writing: 0, speaking: 0 };
    const list = (DATA && DATA.sessions) || [];
    for (const s of list) {
      if (!s || keys.indexOf(s.date) < 0) continue;
      const t = topOf(s.moduleId);
      if (t && by[t] != null) by[t] += Number(s.durationSec) || 0;
    }
    const out = {};
    Object.keys(by).forEach(k => { out[k] = Math.round(by[k] / 60); });
    return out;
  }

  function minsText(m) {
    if (!m) return '0m';
    if (m < 60) return m + 'm';
    const h = Math.floor(m / 60), r = m % 60;
    return r ? h + 'h' + r + 'm' : h + 'h';   /* 10/2 (her feedback): uppercase H/M changed to lowercase h/m, narrower and less jarring (continuation of the 10/1 compact format) */
  }

  function phaseOf(d) {
    if (d === 0) return '今天考';
    if (d === 1) return '明天考';
    if (d <= 3) return '临考前';
    if (d <= 7) return '最后一周';
    return '冲刺期';
  }

  /* Target score vs current level (10/1 she approved v2): data source = the review page's "per-item record list" DATA.mockRecords (numbers she imported herself).
     The old version used DATA.scores (manually entered in the Scores tab, with only two old records from August) → listening showed 4.5 and she caught it; that approach was scrapped.
     Window = the last 7 days (including today). Algorithm (she designed it, demanding "maximum precision"):
     - Listening/Reading: bucket by part — split the whole paper and put each item into its own bucket; per bucket "Σcorrect ÷ number of exams" = average correct count for that part;
       Σ of all part averages = virtual whole-paper total correct count → proportionally scale to 40 and look up the band table for the tier.
     - Writing: Task 1 average, Task 2 average, then combine by weight (T1×1, T2×2) (consistent with the list's "average score" rule).
     - Speaking: full mock exam on the speaking page (kind==='speaking', auto-saved) takes overall directly; manually entered four-dimension items are combined by weight.
     - No data for that subject within 7 days → fall back to the most recent estimable record for that subject (any date); the rule is explained in the subtitle (she found the inline date label redundant and it was removed, 10/1). */
  function sprint7dCutoff(){
    const d = new Date(); d.setDate(d.getDate() - 6);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  /* Accumulate a record's parts by bucket (the accuracy bucket records c/tot/n, the score bucket records s/w/n) */
  function bucketAdd(buckets, r, cfg){
    (r.parts || []).forEach(p => {
      if(!p || !p.label) return;
      const b = buckets[p.label] || (buckets[p.label] = { n:0, c:0, tot:0, s:0, w:0 });
      if(typeof p.score === 'number'){
        b.s += p.score; b.w += partWeight(cfg, p.label); b.n += 1;
      } else if(typeof p.correct === 'number' && typeof p.total === 'number' && p.total > 0){
        b.c += p.correct; b.tot += p.total; b.n += 1;
      }
    });
  }
  /* Bucket → the band for that subject. Listening/Reading: Σ average correct per part ÷ average question count → convert via the 40-point table;
     Writing: average each part first, then combine by weight (T2 weight 2, so a heavily practiced part won't dilute the other). */
  function bandFromBuckets(type, cfg, buckets){
    let any = false;
    if(cfg.mode === 'score'){
      let num = 0, den = 0;
      Object.keys(buckets).forEach(k => {
        const b = buckets[k];
        if(b.n > 0 && b.w > 0){
          const w = partWeight(cfg, k);
          num += (b.s / b.n) * w; den += w; any = true;
        }
      });
      return any ? num / den : null;
    }
    let sum = 0, tot = 0;
    Object.keys(buckets).forEach(k => {
      const b = buckets[k];
      if(b.n > 0){ sum += b.c / b.n; tot += b.tot / b.n; any = true; }
    });
    return any ? estimateBand(type, sum, tot) : null;
  }
  /* Estimate a single record's score independently (for fallback: a subject with no data in 7 days uses its most recent record) */
  function bandFromRec(type, cfg, r){
    const parts = Array.isArray(r.parts) ? r.parts : [];
    if(cfg.mode === 'score'){
      let num = 0, den = 0;
      parts.forEach(p => {
        if(typeof p.score === 'number'){ const w = partWeight(cfg, p.label); num += p.score * w; den += w; }
      });
      return den > 0 ? num / den : null;
    }
    let c = 0, t = 0;
    parts.forEach(p => { if(typeof p.correct === 'number' && typeof p.total === 'number'){ c += p.correct; t += p.total; } });
    return t > 0 ? estimateBand(type, c, t) : null;
  }
  function recentAvgs(){
    const cutoff = sprint7dCutoff();
    const recs = ((DATA && DATA.mockRecords) || [])
      .filter(r => r && (MOCK_TYPES[r.type] || isSpeakingMockRec(r)))
      .slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const buckets = {}, bands7 = {}, fallback = {};
    SKILLS.forEach(k => { buckets[k] = {}; bands7[k] = []; });
    recs.forEach(r => {
      const isSpMock = isSpeakingMockRec(r);
      const ty = isSpMock ? 'speaking' : r.type;
      const cfg = MOCK_TYPES[ty]; if(!cfg) return;
      const date = String(r.date || '');
      const in7 = !!date && date >= cutoff;
      if(isSpMock){
        const ov = parseFloat(r.overall);
        if(!isNaN(ov)){
          if(in7) bands7.speaking.push(ov);
          if(!fallback.speaking) fallback.speaking = { band: ov, date: date };
        }
        return;
      }
      if(!fallback[ty]){
        const bd = bandFromRec(ty, cfg, r);
        if(bd != null) fallback[ty] = { band: bd, date: date };
      }
      if(in7) bucketAdd(buckets[ty], r, cfg);
    });
    const avg = {}, fromFallback = {};
    SKILLS.forEach(k => {
      if(k === 'speaking'){
        if(bands7.speaking.length) avg[k] = bands7.speaking.reduce((a, b) => a + b, 0) / bands7.speaking.length;
      } else {
        const bd = bandFromBuckets(k, MOCK_TYPES[k], buckets[k]);
        if(bd != null) avg[k] = bd;
      }
      if(avg[k] == null && fallback[k]){ avg[k] = fallback[k].band; fromFallback[k] = fallback[k].date; }
    });
    return { avg: avg, fb: fromFallback };
  }
  function renderGap(d) {
    const tg = ((DATA && DATA.settings) && DATA.settings.targets) || {};
    const hasTarget = SKILLS.some(k => Number(tg[k]) > 0) || Number(tg.overall) > 0;

    const rec = recentAvgs();
    const anyScore = SKILLS.some(k => rec.avg[k] != null);
    if (!anyScore) {
      return '<div class="sp-card">'
        + '<div class="sp-card-h">离目标还差多少</div>'
        + '<p class="sp-empty">还没导入过能估分的模考记录（整卷或单项都行）。在下方录入一条，这里会按最近 7 天算你和目标的差距。</p>'
        + '</div>';
    }
    if (!hasTarget) {
      return '<div class="sp-card">'
        + '<div class="sp-card-h">离目标还差多少</div>'
        + '<p class="sp-empty">还没设目标分，去<a href="settings.html">设置</a>填一下，这里会按科算差距。</p>'
        + '</div>';
    }

    let rows = '';
    let worst = null;
    const fbKeys = [];
    SKILLS.forEach(k => {
      const t = Number(tg[k]) || 0;
      const got = rec.avg[k];
      if (got == null) return;                 // Never recorded this subject (not even a fallback record) → don't compare
      const fb = rec.fb[k]; if (fb) fbKeys.push(LABEL[k]);
      if (!t) return;                          // Can't compare if no goal is set for this subject either
      const diff = Math.round((got - t) * 10) / 10;
      if (worst === null || diff < worst.diff) worst = { k: k, diff: diff };
      const cls = diff >= 0 ? 'ok' : (diff >= -0.5 ? 'near' : 'bad');
      const dtxt = diff > 0 ? ('超 ' + diff.toFixed(1)) : (diff === 0 ? '持平' : ('差 ' + Math.abs(diff).toFixed(1)));
      rows += '<div class="sp-gap-row">'
        + '<span class="sp-gap-k">' + LABEL[k] + '</span>'
        + '<span class="sp-gap-bar"><i class="' + cls + '" style="width:' + Math.min(100, Math.round(got / 9 * 100)) + '%"></i></span>'
        + '<span class="sp-gap-v">' + got.toFixed(1) + '<em>/' + (t ? t.toFixed(1) : '—') + '</em></span>'
        + '<span class="sp-gap-d ' + cls + '">' + dtxt + '</span>'
        + '</div>';
    });
    if (!rows) {
      return '<div class="sp-card">'
        + '<div class="sp-card-h">离目标还差多少</div>'
        + '<p class="sp-empty">只设了总分，单科目标没填或没导入过分项记录，按科比不了。去'
        + '<a href="settings.html">设置</a>把单科目标补上更直观。</p>'
        + '</div>';
    }
    // Say the actual remaining days, don't hardcode a day count
    const tip = (worst && worst.diff < 0)
      ? (d > 1
        ? '<p class="sp-tip">最大缺口是<b>' + LABEL[worst.k] + '</b>（差 ' + Math.abs(worst.diff).toFixed(1) + ' 分）——最后 ' + d + ' 天优先砸它，性价比最高。</p>'
        : '<p class="sp-tip">最大缺口是<b>' + LABEL[worst.k] + '</b>（差 ' + Math.abs(worst.diff).toFixed(1) + ' 分）——没时间补了，考场上先做有把握的题，别恋战。</p>')
      : '<p class="sp-tip">都已达标，保持手感就行，别在最后几天换方法。</p>';
    const sub = '近 7 天模考均分' + (fbKeys.length ? ' · ' + fbKeys.join('、') + ' 按最近一次' : '');
    return '<div class="sp-card">'
      + '<div class="sp-card-h">离目标还差多少<span class="sp-card-sub">' + sub + '</span></div>'
      + rows + tip + '</div>';
  }

  /* Practice distribution across the four subjects over the last 7 days + weakest-subject hint */
  function renderSpread() {
    const by = weekMinutes();
    const max = Math.max.apply(null, Object.keys(by).map(k => by[k]).concat([1]));
    let rows = '';
    Object.keys(by).forEach(k => {
      const m = by[k];
      const pct = Math.round(m / max * 100);
      const zero = m === 0;
      rows += '<div class="sp-sp-row' + (zero ? ' zero' : '') + '">'
        + '<span class="sp-sp-k">' + LABEL[k] + '</span>'
        + '<span class="sp-sp-bar"><i style="width:' + (zero ? 0 : Math.max(4, pct)) + '%"></i></span>'
        + '<span class="sp-sp-v">' + (zero ? '0' : minsText(m)) + '</span>'
        + '</div>';
    });
    return '<div class="sp-card">'
      + '<div class="sp-card-h">近 7 天练了什么<span class="sp-card-sub">按计时记录</span></div>'
      + rows + '</div>';
  }

  /* The whole "Practice this first today: XX" block has been deleted (10/1 she decided: the site shouldn't dictate what to practice today; she has her own pace).
     The accompanying GO/GO_TEXT jump table and why copy were deleted in the same batch. */

  /* Computer-based test notes / pre-exam checklist. Only write rules that are certain (official wording); never write anything uncertain.
     10/1 she decided: **only show when it's really the week before the exam (≤7 days)**; do not show at 8 days or earlier;
     ≤2 days switches to the "day before / exam day" view; ≤3 days expanded by default. */
  function checklist(d) {
    if (d > 7) return '';
    const week = [
      ['写作改成打字', 'Task 1 至少 150 词 / 20 分钟，Task 2 至少 250 词 / 40 分钟。机考屏幕上会实时显示字数，但<b>时间到会自动收卷</b>，先在草稿上列提纲再动手。'],
      ['听力只有 2 分钟检查', '机考听力结束后给 2 分钟检查拼写（纸笔是 10 分钟），没有时间回头大改。'],
      ['阅读没有誊写时间', '答案直接点选/输入，省了誊答题卡的 10 分钟，但也意味着不能最后统一改答案。'],
      ['每天一套完整模考', '听力+阅读+写作连着做，练的是连续 2 小时 45 分钟的体力，不是单科正确率。'],
      ['口语可能在另一天', '机考口语通常安排在笔试当天或前后几天，以考点通知为准。']
    ];
    const eve = [
      ['证件和准考证', '报名用哪个证件就带哪个（身份证 / 护照），准考证提前打印好。'],
      ['提前 30 分钟到', '迟到不能进，也没法补考。先查好考点地址和路线，算上堵车。'],
      ['今晚别练新题', '过一遍错词、P2 高频题、写作模板就够了。临时塞新东西只会让你慌。'],
      ['考场上先做设备测试', '耳机音量和屏幕亮度开考前有测试环节，别跳过。'],
      ['出分是 3–5 天', '机考一般 3–5 天出成绩，比纸笔快很多。']
    ];
    const list = d <= 2 ? eve : week;
    const title = d <= 2 ? '考前一天 / 当天' : '考前一周 · 机考须知';
    let html = '';
    list.forEach(x => {
      html += '<div class="sp-ck-item"><b>' + x[0] + '</b><span>' + x[1] + '</span></div>';
    });
    return '<details class="sp-ck"' + (d <= 3 ? ' open' : '') + '>'
      + '<summary class="sp-ck-sum">' + title + '<span class="sp-ck-n">' + list.length + ' 条</span></summary>'
      + '<div class="sp-ck-body">' + html
      + '<p class="sp-ck-note">以上是 IELTS 官方机考的通用规则，具体以你收到的考点通知为准。</p>'
      + '</div></details>';
  }

  function render() {
    const host = document.getElementById('dashSprint');
    if (!host) return;
    try {
      const cd = (typeof examCountdown === 'function') ? examCountdown() : null;
      const d = cd ? cd.daysLeft : null;
      // Only appears when "there is an exam date and 0 ≤ remaining days ≤ 14"; after the exam / no date set → the whole card is not rendered
      if (d === null || d < 0 || d > 14) { host.innerHTML = ''; host.hidden = true; return; }
      host.hidden = false;
      host.innerHTML =
        '<div class="sp-head">'
        + '<span class="sp-days">' + d + '<em>天</em></span>'
        + '<span class="sp-head-t">距考试 ' + d + ' 天 · ' + phaseOf(d) + '</span>'
        + '<a class="sp-head-a" href="settings.html">改日期</a>'
        + '</div>'
        + '<div class="sp-grid">' + renderGap(d) + renderSpread() + '</div>'
        + checklist(d);
    } catch (e) {
      console.warn('sprint render failed', e);
      host.innerHTML = ''; host.hidden = true;
    }
  }

  ready(function () { render(); });
  // Data may change after the cloud merge (e.g. another device just recorded a score), so re-render once
  document.addEventListener('hub:data-merged', function () { render(); });
  document.addEventListener('hub:session-saved', function () { render(); });
  window.renderSprint = render;
})();
