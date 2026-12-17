ready(() => {
  renderRecordStats();
  renderHeatmap();
  renderDays();
});

/* 🔴 R-5 (10-24): the three numbers above the rail heatmap.
   All reuse existing rules; not a single new algorithm was written:
     · Streak          → calcStreak() (common.js, the same function used by #railStreakN on the home page)
     · Active in last 30 days → same per-day aggregation as renderHeatmap below (byDay[date] += durationSec),
                      count days with durationSec>0. The window must match the heatmap (last 30 days), otherwise
                      "active 23/30 days" won't line up with the cells below.
     · Total focus     → sum of durationSec in DATA.sessions (same algorithm as total in renderDays).
   Why a separate function instead of stuffing it into renderHeatmap: the heatmap block has been revised several times,
   and keeping this separate means changing the heatmap won't accidentally knock over these three numbers. */
function renderRecordStats(){
  const sessions = Array.isArray(DATA.sessions) ? DATA.sessions : [];

  // 1) Streak — borrow it directly from common.js, don't rewrite (the home page uses it too; the two numbers must always be equal)
  const streakEl = document.getElementById('rvStatStreak');
  if(streakEl){
    const s = (typeof calcStreak === 'function') ? calcStreak() : 0;
    streakEl.textContent = String(s);
  }

  // 2) Active days in the last 30 — same 30-day window as the heatmap
  const byDay = {};
  sessions.forEach(s => { if(s && s.date && Number.isFinite(s.durationSec)) byDay[s.date] = (byDay[s.date] || 0) + s.durationSec; });
  const activeEl = document.getElementById('rvStatActive');
  if(activeEl){
    let active = 0;
    for(let i = 0; i < 30; i++){
      const d = new Date(); d.setDate(d.getDate() - i);
      if((byDay[todayKey(d)] || 0) > 0) active++;
    }
    activeEl.textContent = String(active);
  }

  // 3) Total focus time — sum all sessions; switch to "hours" only above 1 hour, otherwise give "minutes"
  const focusEl = document.getElementById('rvStatFocus');
  const unitEl = document.getElementById('rvStatFocusUnit');
  if(focusEl){
    const sec = sessions.reduce((a, s) => a + (s && Number.isFinite(s.durationSec) ? s.durationSec : 0), 0);
    if(sec >= 3600){
      focusEl.textContent = (Math.round(sec / 360) / 10).toFixed(1);
      if(unitEl) unitEl.textContent = '小时';
    }else{
      focusEl.textContent = String(Math.round(sec / 60));
      if(unitEl) unitEl.textContent = '分钟';
    }
  }
}

function renderHeatmap(){
  const sessions = Array.isArray(DATA.sessions) ? DATA.sessions : [];   // h type: corrupt/legacy data missing sessions no longer crashes the whole page
  const byDay = {};
  // Same rule as renderRecordStats:28: cloud sync/old versions may bring null or bad records; guard first, then aggregate
  sessions.forEach(s => { if(s && s.date && Number.isFinite(s.durationSec)) byDay[s.date] = (byDay[s.date]||0) + s.durationSec; });
  const days = [];
  for(let i=29;i>=0;i--){
    const d = new Date(); d.setDate(d.getDate()-i);
    days.push({ key: todayKey(d), sec: byDay[todayKey(d)] || 0, today: i===0 });
  }
  $('#heatmap').innerHTML = '<div class="cal-heatmap">' + days.map(d => {
    const alpha = Math.min(1, d.sec / 14400); // max at 4h
    const bg = d.sec ? `rgba(58,154,147,${0.15 + alpha*0.85})` : '';
    const col = d.sec ? '#fff' : '';
    return `<div class="cal-day ${d.sec?'has':''} ${d.today?'today':''}" title="${d.key} ${fmtHM(d.sec)}" style="${bg?'background:'+bg+';color:'+col:''}">${d.key.slice(5)}</div>`;
  }).join('') + '</div>';

  const scale = [
    { c: 'var(--line)', t: '无（没学）' },
    { c: 'rgba(58,154,147,.3)', t: '较少（<1h）' },
    { c: 'rgba(58,154,147,.55)', t: '中等（1-2h）' },
    { c: 'rgba(58,154,147,.8)', t: '较多（2-4h）' },
    { c: 'rgba(58,154,147,1)', t: '很多（≥4h）' },
  ];
  $('#heatLegend').innerHTML = scale.map(s =>
    `<span class="sw"><span class="dot" style="background:${s.c}"></span>${s.t}</span>`
  ).join('');
}

function renderDays(){
  const wd = ['周日','周一','周二','周三','周四','周五','周六'];
  const getWeekday = dStr => wd[new Date(dStr.replace(/-/g,'/')).getDay()];
  const byDay = {};
  (Array.isArray(DATA.sessions) ? DATA.sessions : []).forEach(s => {
    if(!s || !s.date || !Number.isFinite(s.durationSec)) return;
    byDay[s.date] = byDay[s.date] || [];
    byDay[s.date].push(s);
  });
  const keys = Object.keys(byDay).sort().reverse();
  const box = $('#dayList');
  if(keys.length === 0){ box.innerHTML = renderEmpty('暂无历史记录。'); return; }
  box.innerHTML = keys.map(k => {
    const arr = byDay[k];
    const total = arr.reduce((a,s) => a + s.durationSec, 0);
    const pause = arr.reduce((a,s) => a + (s.pauseSec||0), 0);
    const parts = {};
    // HIST-SUBNAME-UNDEF-1 (11-12 site-wide bug hunt): study records from the old format / cloud sync may only have
    // moduleName and no subName (rv-record.js explicitly says both field sets coexist). Previously s.subName was used directly
    // as the key and also concatenated into chip-name, rendering the literal undefined. Now it falls back subName → moduleName → "Study" (the study module label)
    // as fallback; the aggregation rule (accumulate durationSec by name) is untouched, and no data is written back.
    const partName = s => {
      const sub = (s && s.subName != null && String(s.subName).trim() !== '') ? String(s.subName).trim() : '';
      const mod = (s && s.moduleName != null && String(s.moduleName).trim() !== '') ? String(s.moduleName).trim() : '';
      return sub || mod || '学习';
    };
    arr.forEach(s => { const n = partName(s); parts[n] = (parts[n]||0) + s.durationSec; });
    const isLong = total >= 3600;
    const chips = Object.entries(parts).sort((a,b)=>b[1]-a[1]).map(([n,s]) => {
      const longCls = (isLong && s >= 3600) ? ' chip-long' : '';
      return `<span class="chip${longCls}"><span class="chip-name">${escapeHtml(String(n))}</span><span class="chip-val">${fmtHM(s)}</span></span>`;
    }).join('');
    let focusChip = '';
    if(pause > 0){
      const focusPct = (total + pause) > 0 ? Math.round(total/(total+pause)*100) : 100;
      focusChip = `<span class="chip-focus">专注 <b>${focusPct}%</b></span>`;
    }
    return `<div class="day-card">
      <div class="day-header">
        <span class="day-date">${k}<span class="weekday">${getWeekday(k)}</span></span>
        <span class="day-total">总时长 ${fmtHM(total)}</span>
      </div>
      <div class="day-chips">${chips}${focusChip}</div>
    </div>`;
  }).join('');
}



