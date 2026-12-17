/* ════════════════════════════════════════════════════════════════════
   R-REC-1 batch 2 (2026-10-25): the record page's five blocks wired to real data
   ════════════════════════════════════════════════════════════════════
   At 16:5x she said "the second page needs a complete redesign" → batch 1 did the structure, this batch fills in the data.

   🔴 Three hard constraints (construction plan §2 / §3)
     ① **Zero new storage fields**: compute everything from the existing data in DATA.sessions / DATA.speaking / DATA.dictationLogs /
        DATA.writing / DATA.words; no new persisted field is added.
     ② **Don't touch old functions**: history.js / progress.js / speaking-practice.js unchanged, not one line;
        they keep writing to the old ids (the five rvRecordStats ids are still there).
     ③ **All old container ids remain**: heatmap / heatLegend / dayList / spPracticeList stay as-is.

   ⚠️ Soft navigation re-runs this script → every block is idempotent (check the marker before binding events; the pure render functions can be called freely).
   ════════════════════════════════════════════════════════════════════ */
(function(){
  'use strict';

  var $ = function(s){ return document.querySelector(s); };
  var pad2 = function(n){ return (n < 10 ? '0' : '') + n; };

  /* ─────────── ② What did you study today (timeline) ───────────
     Data: entries in DATA.sessions where date === today, sorted by startTs descending, at most 8 entries.
     Each entry = time + module name + duration + one key number.
     ⚠️ The "key number" is not hardcoded: if durationSec exists use the duration; count speaking rounds from DATA.speaking practice records;
        for things like number of answers that only the module itself knows, write only the duration (better to omit than to make up). */
  function renderTimeline(){
    var host = document.querySelector('.rp-tl');
    if(!host) return;
    var today = todayKey();
    var list = (DATA.sessions || []).filter(function(s){ return s && s.date === today; })
      .slice().sort(function(a, b){ return (Number(b.startTs) || 0) - (Number(a.startTs) || 0); });
    if(!list.length){
      host.innerHTML = '<div class="rp-tl-i"><div class="rp-w">今天还没开始，先去学 20 分钟 '
        + '<a href="timer.html" style="color:var(--primary-700);font-weight:650">开始计时 →</a></div></div>';
      return;
    }
    var out = list.slice(0, 8).map(function(s, i){
      var t = s.startTs ? new Date(Number(s.startTs)) : null;
      var hhmm = t ? (pad2(t.getHours()) + ':' + pad2(t.getMinutes())) : '--:--';
      var nm = String(s.subName || '').trim() || String(s.moduleName || '').trim() || '学习';
      var mod = String(s.moduleName || '').trim();
      var sec = Number(s.durationSec) || 0;
      var dur = sec >= 3600 ? ((Math.round(sec / 360) / 10).toFixed(1) + ' 小时')
                            : (Math.round(sec / 60) + ' 分钟');
      var title = mod ? (mod + ' · ' + nm) : nm;
      return '<div class="rp-tl-i' + (i === 0 ? ' rp-today' : '') + '">'
        + '<div class="rp-t">' + hhmm + '</div>'
        + '<div class="rp-w">' + escapeHtml(title) + ' <span>' + dur + '</span></div></div>';
    }).join('');
    host.innerHTML = out;
  }

  /* ─────────── ③ This week's rhythm (weekly calendar bar) ───────────
     Data: same per-day aggregation as the heatmap (byDay[date] += durationSec), taking this week's 7 days.
     Four levels: <1h / 1-2h / 2-4h / ≥4h (build spec §III.2 explicitly says "no five levels").
     Click a day → scroll to "All records" and filter to that day. */
  function renderWeek(){
    var host = document.querySelector('.rp-week');
    if(!host) return;
    var byDay = {};
    (DATA.sessions || []).forEach(function(s){
      if(s && s.date) byDay[s.date] = (byDay[s.date] || 0) + (Number(s.durationSec) || 0);
    });
    /* This week = the 7 days starting from Monday (Monday to Sunday; Chinese convention) */
    var now = new Date();
    var dow = (now.getDay() + 6) % 7;         // Monday=0
    var monday = new Date(now.getTime() - dow * 86400e3);
    var names = ['周一','周二','周三','周四','周五','周六','周日'];
    var today = todayKey();
    var cells = [];
    for(var i = 0; i < 7; i++){
      var d = new Date(monday.getTime() + i * 86400e3);
      var key = todayKey(d);
      var sec = byDay[key] || 0;
      var h = Math.round(sec / 360) / 10;     // 1 decimal place
      var lv = sec <= 0 ? '' : (h < 1 ? 'rp-l1' : (h < 2 ? 'rp-l2' : (h < 4 ? 'rp-l3' : 'rp-l4')));
      var isToday = key === today;
      cells.push('<div class="rp-wd' + (isToday ? ' rp-today' : '') + '" data-day="' + key + '">'
        + '<div class="rp-d">' + (isToday ? '今天' : names[i]) + '</div>'
        + '<div class="rp-cell ' + lv + '">' + (sec > 0 ? h.toFixed(1) : '--') + '</div></div>');
    }
    host.innerHTML = cells.join('');
    if(!host.__rvWeekBound){
      host.__rvWeekBound = true;
      host.addEventListener('click', function(ev){
        var t = ev.target;
        var wd = t && t.closest ? t.closest('[data-day]') : null;
        if(!wd) return;
        var day = wd.getAttribute('data-day');
        filterAll(day);
      });
    }
  }

  /* ─────────── ④ All records (three types merged + filter + load more) ───────────
     Three data sources:
       · Study duration = DATA.sessions (each entry's subName/moduleName/durationSec/date/startTs)
       · Speaking practice = entries in DATA.speaking with practice traces (practiceCount/lastPractice etc. per the existing convention)
       · Dictation mistakes = DATA.dictationLogs (each entry's text/en/createdAt)
       · Mock exam records = DATA.mockRecords (already on page 1, here just so the filter can reach them)
     Unified into { date, kind, title, sub, tag }, then sorted by date descending, 20 per page.
     ⚠️ Her account has 940 entries; rendering them all at once would lag → 20 by default + load more. */
  var ALL = [];            // Merged full set
  var SHOWN = 20;          // Number of entries currently shown
  var FILTER = 'all';      // Current filter
  var DAY_FILTER = null;   // The day carried over from clicking the weekly calendar

  function collectAll(){
    var out = [];
    /* ① Study duration */
    (DATA.sessions || []).forEach(function(s){
      if(!s || !s.date) return;
      var nm = String(s.subName || '').trim() || String(s.moduleName || '').trim() || '学习';
      var sec = Number(s.durationSec) || 0;
      var dur = sec >= 3600 ? ((Math.round(sec / 360) / 10).toFixed(1) + ' 小时') : (Math.round(sec / 60) + ' 分钟');
      var t = s.startTs ? new Date(Number(s.startTs)) : null;
      out.push({
        date: s.date, ts: Number(s.startTs) || 0, kind: 'time',
        title: (s.moduleName ? s.moduleName + ' · ' : '') + nm,
        sub: dur + (t ? (' · ' + pad2(t.getHours()) + ':' + pad2(t.getMinutes()) + ' 开始') : ''),
        tag: '时长', tagCls: 'rp-k-time'
      });
    });
    /* ② Speaking practice
      🔴 Actual structure: P2 → s.answers.p2.records[]; P1 → s.answers[qi].records[]
         (topicRecords() in js/speaking-practice.js uses this same convention)
         My first version read practiceCount / lastPractice — those two fields don't exist in the real data,
         so all speaking records got filtered out and .rp-k-sp never appeared (reported missing 1:1).
       Here each record becomes its own row; the time comes from ts / createdAt inside the record; if absent, don't show that day. */
    (DATA.speaking || []).forEach(function(sp){
      if(!sp) return;
      var recs = [];
      if(sp.type === 'P2'){
        recs = (sp.answers && sp.answers.p2 && sp.answers.p2.records) || [];
      }else{
        var ans = sp.answers || {};
        (sp.questions || []).forEach(function(q, qi){
          var rr = (ans[qi] && ans[qi].records) || [];
          rr.forEach(function(r){ recs.push(r); });
        });
      }
      if(!recs.length) return;
      var title = String(sp.titleEn || sp.titleZh || '话题').slice(0, 40);
      recs.forEach(function(r){
        var when = Number(r.ts || r.createdAt || r.at || 0);
        if(!when) return;                              // Old records without a timestamp don't participate in sorting
        var d = new Date(when);
        out.push({
          date: todayKey(d), ts: when, kind: 'sp',
          title: '口语 · ' + title,
          sub: (r.part === 'P2' ? 'P2 单题练习' : 'P1 单题练习')
               + (r.band != null ? (' · 评分 ' + r.band) : ''),
          tag: '口语', tagCls: 'rp-k-sp'
        });
      });
    });
    /* ③ Dictation mistakes */
    (DATA.dictationLogs || []).forEach(function(l){
      if(!l) return;
      var when = Number(l.createdAt) || 0;
      var d = new Date(when || Date.now());
      out.push({
        date: todayKey(d), ts: when, kind: 'dic',
        title: '默写错题 · ' + String(l.text || l.en || '').slice(0, 30),
        sub: l.en && l.text ? String(l.en).slice(0, 40) : '记错一次',
        tag: '默写', tagCls: 'rp-k-dic'
      });
    });
    /* ④ Mock exam records */
    (DATA.mockRecords || []).forEach(function(r){
      if(!r) return;
      var when = Number(r.createdAt || r.ts || 0);
      var d = new Date(when || Date.now());
      out.push({
        date: todayKey(d), ts: when, kind: 'mock',
        title: '模考 · ' + (String(r.kind || r.module || '整卷')),
        sub: r.band != null ? ('总分 ' + r.band) : '已交卷',
        tag: '模考', tagCls: 'rp-k-mock'
      });
    });
    out.sort(function(a, b){ return (b.ts || 0) - (a.ts || 0) || String(b.date).localeCompare(String(a.date)); });
    return out;
  }

  function filterAll(day){
    if(day){ DAY_FILTER = day; }
    renderAll();
  }

  function renderAll(){
    var listHost = document.querySelector('.rp-flist');
    if(!listHost) return;
    var rows = ALL;
    if(FILTER !== 'all') rows = rows.filter(function(r){ return r.kind === FILTER; });
    if(DAY_FILTER) rows = rows.filter(function(r){ return r.date === DAY_FILTER; });
    if(!rows.length){
      listHost.innerHTML = '<div class="rp-frow-i"><span class="rp-bd"><b>还没有记录</b>'
        + '<span class="rp-sub">' + (DAY_FILTER ? '这一天没有记录' : '先去学一会儿，这里就会有') + '</span></span></div>';
      return;
    }
    var page = rows.slice(0, SHOWN);
    var more = rows.length > SHOWN;
    listHost.innerHTML = page.map(function(r){
      return '<div class="rp-frow-i">'
        + '<span class="rp-dt">' + String(r.date).slice(5) + '</span>'
        + '<span class="rp-bd"><b>' + escapeHtml(r.title) + '</b>'
        + '<span class="rp-sub">' + escapeHtml(r.sub) + '</span></span>'
        + '<span class="rp-rt"><span class="rp-tag ' + r.tagCls + '">' + r.tag + '</span></span></div>';
    }).join('')
    + (more ? '<div class="rp-frow-i" style="justify-content:center;border:0"><button class="rp-btn rp-btn-sm" id="rvLoadMore">加载更多（还有 ' + (rows.length - SHOWN) + ' 条）</button></div>' : '');
    if(DAY_FILTER){
      listHost.insertAdjacentHTML('afterbegin',
        '<div class="rp-frow-i" style="border:0;background:var(--primary-50)"><span class="rp-bd"><b>只看 '
        + DAY_FILTER + '</b></span><span class="rp-rt"><button class="rp-btn rp-btn-sm" id="rvClearDay">显示全部</button></span></div>');
    }
  }

  /* Filter buttons: click toggles FILTER and redraws (event delegation, idempotent) */
  function bindFilters(){
    var box = document.querySelector('.rp-filters');
    if(!box || box.__rvFBound) return;
    box.__rvFBound = true;
    box.addEventListener('click', function(ev){
      var t = ev.target;
      var btn = t && t.closest ? t.closest('.rp-f') : null;
      if(!btn) return;
      var map = { '全部': 'all', '学习时长': 'time', '口语练习': 'sp', '默写错题': 'dic', '模考记录': 'mock' };
      var label = (btn.textContent || '').trim();
      FILTER = map[label] || 'all';
      DAY_FILTER = null;
      SHOWN = 20;
      Array.prototype.forEach.call(box.querySelectorAll('.rp-f'), function(b){
        b.classList.toggle('rp-on', b === btn);
      });
      renderAll();
    });
  }

  /* "Load more / Show all" in the list area — delegated to document (soft-nav reruns don't double-bind) */
  if(!window.__rvAllClick){
    window.__rvAllClick = function(ev){
      var t = ev.target;
      if(!t || !t.closest) return;
      if(t.closest('#rvLoadMore')){ SHOWN += 20; renderAll(); return; }
      if(t.closest('#rvClearDay')){ DAY_FILTER = null; SHOWN = 20; renderAll(); return; }
    };
    document.addEventListener('click', window.__rvAllClick);
  }

  /* ─────────── ⑤ Achievements ───────────
     6 of them: 7-day streak / 1000 words memorized / first mock exam / 30-day streak / 50 speaking rounds / mistakes cleared to zero.
     Locked ones show "N to go" (build spec §III.4). All use existing conventions — no manual claiming, no popups. */
  function renderAch(){
    var host = document.querySelector('.rp-ach');
    if(!host) return;
    var streak = (typeof calcStreak === 'function') ? calcStreak() : 0;
    var wordN = (DATA.words || []).length;
    var mockN = (DATA.mockRecords || []).length;
    /* Speaking rounds = number of records across all topics (same convention as collectAll above; don't count practiceCount again) */
    var spRounds = 0;
    (DATA.speaking || []).forEach(function(sp){
      if(!sp) return;
      if(sp.type === 'P2'){ spRounds += ((sp.answers && sp.answers.p2 && sp.answers.p2.records) || []).length; }
      else {
        var ans = sp.answers || {};
        (sp.questions || []).forEach(function(q, qi){ spRounds += ((ans[qi] && ans[qi].records) || []).length; });
      }
    });
    var wrongN = (DATA.words || []).filter(function(w){ return w && w.hardWord; }).length;
    var defs = [
      { t: '连续 7 天',  ok: streak >= 7,  left: Math.max(0, 7 - streak),  unit: '天' },
      { t: '背词 1000', ok: wordN >= 1000, left: Math.max(0, 1000 - wordN), unit: '个' },
      { t: '首场模考',  ok: mockN >= 1,    left: Math.max(0, 1 - mockN),    unit: '场' },
      { t: '连续 30 天', ok: streak >= 30, left: Math.max(0, 30 - streak), unit: '天' },
      { t: '口语 50 轮', ok: spRounds >= 50, left: Math.max(0, 50 - spRounds), unit: '轮' },
      { t: '错题清零',  ok: wrongN <= 0,   left: wrongN,                    unit: '个' }
    ];
    host.innerHTML = defs.map(function(d){
      var sub = d.ok ? '已达成' : (d.left > 0 ? ('还差 ' + d.left + ' ' + d.unit) : '还差一点');
      return '<div class="rp-ac' + (d.ok ? ' rp-on' : ' rp-lock') + '">'
        + '<span class="rp-ic">' + (d.ok ? '◆' : '◇') + '</span>'
        + '<span class="rp-tx"><b>' + d.t + '</b><span>' + sub + '</span></span></div>';
    }).join('');
  }

  /* ─────────── ⑥ My data ───────────
     Three rows: number of study records + export / number of mistake-book entries + go view / cloud sync status.
     Export reuses the settings page's existing export capability (build spec §III.5: don't write a new one). */
  function renderMyData(){
    var host = document.querySelector('.rp-data');
    if(!host) return;
    var sessN = (DATA.sessions || []).length;
    var mockN = (DATA.mockRecords || []).length;
    var wordN = (DATA.words || []).length;
    var wrongN = (DATA.words || []).filter(function(w){ return w && w.hardWord; }).length;
    var dicN = (DATA.dictationLogs || []).length;
    /* AUDIT-D1-1 (10-28 SSR audit section D1-1): originally only checked syncCode, not token,
       so after the token expired this still showed "Account bound" while the top bar / settings / member pages all showed "Not logged in" → her click did nothing.
       Unified the convention to the site-wide single standard (exactly consistent with common.js:625 avatar menu and settings.js:170 renderAuthUI):
         **syncCode && authToken()** — both must be true to count as bound.
       authToken() has its own try/catch (common-sync.js:184), so the outer try here only needs to guard against DATA being empty.
       ⚠️ Reverse assertion: on normal login syncCode and token both exist → still shows "Account bound", no false downgrade;
         normal logout authLogout() clears both at once, so no half-state appears. */
    var syncTxt = '未登录';
    try{
      if(DATA.settings && DATA.settings.syncCode
         && typeof authToken === 'function' && authToken()) syncTxt = '已绑定账号';
    }catch(e){}
    host.innerHTML =
      '<div class="rp-frow-i" style="border:0;padding:8px 0">'
      + '<span class="rp-bd"><b>学习记录</b><span class="rp-sub">' + sessN + ' 条计时 · ' + mockN + ' 场模考 · ' + wordN + ' 词</span></span>'
      + '<span class="rp-rt"><button class="rp-btn rp-btn-sm" id="rvExportData">导出</button></span></div>'
      + '<div class="rp-frow-i" style="border:0;padding:8px 0">'
      + '<span class="rp-bd"><b>错题本</b><span class="rp-sub">' + wrongN + ' 个词 · ' + dicN + ' 条默写错句</span></span>'
      + '<span class="rp-rt"><button class="rp-btn rp-btn-sm" id="rvGoWrong">去看</button></span></div>'
      + '<div class="rp-frow-i" style="border:0;padding:8px 0">'
      + '<span class="rp-bd"><b>云同步</b><span class="rp-sub">' + syncTxt + '</span></span>'
      + '<span class="rp-rt"><span class="rp-tag rp-k-time">' + (syncTxt === '未登录' ? '本地' : '正常') + '</span></span></div>';
    /* Export: reuse the settings page's export capability (exportData is in settings.js, callable site-wide) */
    if(!host.__rvMyBound){
      host.__rvMyBound = true;
      host.addEventListener('click', function(ev){
        var t = ev.target;
        if(!t || !t.closest) return;
        if(t.closest('#rvExportData')){
          ev.preventDefault();
          if(typeof exportData === 'function'){
            try{ exportData(); }catch(e){ if(typeof toast === 'function') toast('导出失败，去设置页试试'); }
          }else if(typeof toast === 'function'){ toast('导出入口在设置页 · 数据备份'); }
          return;
        }
        if(t.closest('#rvGoWrong')){
          ev.preventDefault();
          if(typeof hubSoftGo === 'function') hubSoftGo('corpus.html#eb');
          else location.href = 'corpus.html#eb';
          return;
        }
      });
    }
  }

  /* ─────────── Unified entry point (idempotent, safe on soft-nav reruns) ─────────── */
  function renderAllPanels(){
    try{ renderTimeline(); }catch(e){}
    try{ renderWeek(); }catch(e){}
    try{ ALL = collectAll(); renderAll(); bindFilters(); }catch(e){}
    try{ renderAch(); }catch(e){}
    try{ renderMyData(); }catch(e){}
  }

  ready(renderAllPanels);
  /* Merge data / refresh once more after switching to the records page (DATA may arrive late) */
  document.addEventListener('hub:data-merged', function(){ try{ renderAllPanels(); }catch(e){} });
  window.__rvRecordRefresh = renderAllPanels;
})();
