// 9/24：等级（Lv）筛选已下线——DHP 上线后 Lv 只是半衰期的显示代理，筛选它没有实际意义。
const WORD_FILTERS = { type: 'all', err: 'all' };

function setWordFilterType(type){
  WORD_FILTERS.type = type;
  document.querySelectorAll('#filterType .chip').forEach(b => b.classList.toggle('active', b.dataset.type === type));
}
function setWordFilterErr(err){
  WORD_FILTERS.err = err;
  document.querySelectorAll('#filterErr .chip').forEach(b => b.classList.toggle('active', b.dataset.err === err));
}

/* ===== 词库列表：分组折叠 + 分页渲染 + 勾选练习（1400+ 词防卡顿，9/17）=====
   渲染策略：默认按大类折叠（组头可点展开/收起），展开时每组先渲染 30 条、
   「展开更多」按钮逐步追加；收起时清空组体释放 DOM。搜索时平铺分页。
   删除/勾选/展开全部走 #wordList 容器级事件委托，不再逐条绑定。 */
const BANK_PAGE_SIZE = 30;              // 每组首屏条数 / 「展开更多」步长
let _bankExpanded = {};                 // 组折叠状态 {groupKey:bool}，默认全折叠
let _bankShown = {};                    // 各组已渲染条数 {groupKey:n}
let _bankChecked = new Set();           // 勾选中的词 id（内存，跨筛选保留）
let _bankGroups = {};                   // 当前渲染的分组快照 {groupKey:[word,...]}，供「展开更多」取数
let _bankReadonly = false;              // design/78：官方词库视图=只读行（无勾选/删除），renderWords 按词库设置

function bankErrTier(w){
  const e = Number((w.errTotal != null) ? w.errTotal : (w.mcLapses || 0)) || 0;
  if(e <= 0) return null;
  return e >= 5 ? '5p' : String(e);
}
function errTierLabel(t){ return t === '5p' ? '错 5 次及以上' : '错 ' + t + ' 次'; }

/* 「错误」筛选 chips（带各档词数）。chips 随词库变化重建，调用点=renderWords 开头。 */
function initErrFilter(){
  const box = $('#filterErr');
  if(!box) return;
  const counts = { '1':0, '2':0, '3':0, '4':0, '5p':0 };
  // design/78：数据源走 wbWords()（custom=DATA.words / official=内存词包）；ensureWordV12 迁移仅 custom 需要
  const _ob = wbActive() !== 'custom';
  (wbWords() || []).forEach(w => { if(!_ob) ensureWordV12(w); const t = bankErrTier(w); if(t) counts[t]++; });
  let html = '<button class="chip" data-err="all">全部</button>';
  ['1','2','3','4','5p'].forEach(t => {
    if(counts[t] > 0) html += `<button class="chip" data-err="${t}">${errTierLabel(t)}（${counts[t]}）</button>`;
  });
  box.innerHTML = html;
  // 该档已无词（删光）时回退「全部」（重建 chips 后若当前档位已无对应词，筛选会空列表）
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
   10/3 A 版「按学习状态分组」—— 借鉴竞品的「优先复习」思路
   五组：今天要复习 / 答错过的词 / 学习中 / 已掌握 / 词组·短语
   **数据全部来自现有字段**（wordIntervalDesc / errTotal / level / cleared / en 含空格），
   与筛选/搜索正交：只在「custom 视图 + 无搜索词 + 无筛选」时启用，其余走原分组。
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
    if(/\s/.test(en)){ phrase.push(w); return; }   // 词组独立成组，不进学习状态
    const lv = Number(w.level) || 0;
    const errN = Number(w.errTotal != null ? w.errTotal : (w.mcLapses || 0)) || 0;
    const info = wbWordDue(w);
    if(errN > 0) wrong.push(w);
    /* 「今天要复习」= 真的到期（含逾期）且尚未掌握。
       ⚠️ 10-23 修：原来判的是 `info.overdue || info.next`，而 info.next 是**文案**——
       只要排期没空着它就有值（连「70 天后」也算），于是「今天要复习」把所有未掌握词
       全装了进来（实测 24 词：今日卡说 19、书卡说 14、列表组里也 19，三个数三个样）。
       现在统一用与书卡/胶囊同一个判定 wbWordState().due，三处口径一致。 */
    if(w.cleared !== true && wbWordState(w).due) due.push(w);
    if(w.cleared === true){ (lv >= 5) ? mastered.push(w) : learning.push(w); }
    else learning.push(w);
  });
  /* 组内排序：今天要复习按到期紧急度（过期优先）→ 答错次数多在前 */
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
  // 错得多的档在前；同档内错误次数多的词排前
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
  // design/58 块3：词库行内展示下次复习时间（只读，wordIntervalDesc 定义在 practice.js，同页全局可用）
  const _info = (typeof wordIntervalDesc === 'function') ? wordIntervalDesc(w) : null;
  const dueText = (_info && _info.next) ? _info.next : '';
  const dueCls = (_info && _info.overdue) ? ' overdue' : '';
  const isPhrase = /\s/.test(String(w.en || ''));
  const meanHtml = isPhrase
    ? `<span class="wl-sense"><span class="wl-sense-pos">phrase.</span><span class="wl-sense-cn">${escapeHtml(w.cn || '')}</span></span>`
    : formatMean(w.pos, w.cn);
  const errN = Number((w.errTotal != null) ? w.errTotal : (w.mcLapses || 0)) || 0;
  /* 10/3 A 版：词条改横向行布局（.row）—— 勾选 + 单词（定宽 132px）+ 释义（占满）+ 标签组 + 删除。
     标签从原来孤零零一个「Lv N」扩到最多 3 个（到期/过期 · 错 N · Lv N），三个维度一眼可辨。
     官方词包仍走 obBankItemHtml（只读行，无 checkbox/删除），那边不受影响。 */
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

/* design/78：官方词包按 sl 子列表分组（awl.json sl 1–10，第 1 组=最高频 60 词，第 10 组=30 词）。
   组名不带词数——wl-group-count 徽标已显示 items.length。
   10-24：题干高频词（qstem）50 章，组名要显示「535次及以上」「47~70次」这类频次区间 ——
   词包里带了 meta.chapters（idx→name），有就优先用它，没有就退回「第 N 组」。 */
function groupBySl(list){
  const buckets = {};
  list.forEach(w => { const s = Number(w.sl) || 10; (buckets[s] || (buckets[s] = [])).push(w); });
  /* 取当前活动词包的 chapters 映射（仅官方包有；custom 不走到这） */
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

/* design/78：官方词包只读行——复用 bankItemHtml 的 Lv / 下次复习 / 错次展示，
   去掉 checkbox 与删除按钮，行点击无操作（详情面板是以后的任务）。 */
function obBankItemHtml(w){
  const lv = (w.level != null) ? (Number(w.level) || 0) : 0;
  // design/58 块3：词库行内展示下次复习时间（只读，wordIntervalDesc 定义在 practice.js，同页全局可用）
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

/* 向组体追加下一页条目，并维护「展开更多」按钮 */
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
    // 收起时清空组体释放 DOM（防展开过多后 DOM 常驻拖慢页面）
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

/* 勾选词 id → 小写 en 列表（供 startSessionFromPool） */
function bankCheckedEns(){
  const ids = Array.from(_bankChecked);
  return (DATA.words || []).filter(w => ids.includes(w.id)).map(w => String(w.en || '').trim().toLowerCase());
}

/* ===== 大分类折叠面板（9/17 定稿：类型/等级/错误三个大分类按钮，默认全收起，
   点哪个展开哪个的小分类 chips 行；筛选非「全部」时按钮高亮并显示当前值）===== */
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
  /* 10/3 A 版：今日复习卡「开始复习」+ AI 导入折叠条展开/收起（两个纯 UI 状态，无数据改动） */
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
  /* 🔴 10/20 深夜（她拍板）：词库自己整理，不给按钮。
     原「AI 补全」按钮删除；我上一批加的「合并重复词」按钮也一并删除 —— 她的原话：
     「我其实想把 AI 补全这个按钮去掉，你还给我又加一个按钮，我希望这个功能导入的时候就是完全体」。
     两者的作用全部下沉到这里：**进页面自动静默跑一遍**（重复词合并 + 释义清洗 + 词组词性归一）。 */
  try{ if(typeof autoTidyWords === 'function') autoTidyWords(); }catch(e){ console.warn('[ready:autoTidyWords]', e); }
  /* 云端合并完成后再跑一次：跨设备重复词恰恰是合并那一刻并进来的（两端各一个 id）。
     autoTidyWords 幂等，第二次若已无重复则零改动、不落盘、不重渲染。 */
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
  // 词库列表事件委托（一次绑定，替代旧版逐条 addEventListener —— 1400+ 词不再卡顿）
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
    /* 🔴 10/6 02:25 修「学习中 / 已掌握 / 词组短语 点了没反应」。
       这五个状态分组是用**原生 <details> + <summary>** 渲染的（statusGroupHeadHtml），
       而条目是**懒渲染**的 —— 只有展开那一刻才 renderGroupSlice 往 <ul> 里塞词。
       此前唯一会触发填充的入口是 `.wl-group-head` 那条 click 委托（那是**普通分组**用的自定义按钮），
       <summary> 点开的 details 走浏览器原生展开，谁也不去填 → 组体里只有一个空 <ul>
       → 展开了个寂寞，看起来就是「点了没反应」。
       默认展开的两组（s-due「今天要复习」/ s-wrong「答错过的词」）因为渲染时就填过，所以只有那两组正常
       —— 和她「就这三个模块点不动」完全对上。
       ⚠️ toggle 事件**不冒泡**，只能在捕获阶段（第三参 true）从祖先上接到。
       顺带把 _bankExpanded 同步了：以前用原生 details 展开后，下次 renderWords 又把它收回去。 */
    listBox.addEventListener('toggle', e => {
      const d = (e.target && e.target.closest) ? e.target.closest('details.wb-grp') : null;
      if(!d) return;
      const key = d.dataset.group || '';
      /* ⚠️ 类名是 wb-grp-body（**wb**），别写成 wl-group-body —— 那是 groupHeadHtml 那套
         「官方词包/筛选分组」用的容器名。两个函数各写各的，20261006 踩过一次：
         写成 wl- → querySelector 返回 null → 下面 if(!body) return 直接静默退出
         → 展开是个空壳，正是「这三个模块点了没反应」的成因。 */
      const body = d.querySelector('.wb-grp-body');
      if(!body) return;
      _bankExpanded[key] = !!d.open;
      if(d.open){
        if(body.querySelector('.wl-group-list li')) return;   // 渲染时就展开的组已填过，别重复塞
        body.dataset.init = '1';
        renderGroupSlice(key, _bankGroups[key] || [], body);
      }else{
        body.innerHTML = '<ul class="wl-group-list"></ul>';   // 收起即释放 DOM，与 toggleBankGroup 同策略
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
  // ── design/78：官方词库视图按钮 ──
  const offStart = $('#officialStartBtn');
  if(offStart){
    offStart.addEventListener('click', () => {
      if(wbActive() !== 'awl') wbSetActive('awl');
      pq = null;
      switchWordTab('study');   // pq 为空 → switchWordTab 内部 autoStartSeeWord() 出题，不重复调用
    });
  }
  const offReset = $('#officialResetBtn');
  if(offReset){
    offReset.addEventListener('click', () => {
      // 两步内联确认：首次点击进入武装态（3 秒不复点自动还原），再点才真正重置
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
  // 切换词库：重置筛选与折叠/分页/勾选状态后重渲（renderWords 按 wbActive 取数）
  // 11-01 卡死修复：换库瞬间主线程刚经历序列化落盘，立即全量重渲（2779 词整包 DOM 重建）
  // 会把点击响应整段堵死 → 「页面无响应」。先让浏览器出一帧再重渲，点击立刻有反馈。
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

/* 从任意文本抽取英文词、原文中文释义与行首词性标记（不翻译，只取原文已有内容）：
   供「无 Key 降级」与复用。中英文混排时取中文前面的英文片段作词、中文部分作释义；
   纯英文行只取首个英文词/词组，释义为空。英文尾部的词性标记（n./v./adj./phrase. 等）
   剥离为 pos、不并入词形——避免「algorithm n. 算法」被存成「algorithm n.」；词性信息
   也不浪费，降级导入时一并补全，导入即完全体。 */
function extractWords(raw){
  const rows = [];
  const seen = new Set();
  /* 尾部词性标记：n. v. adj. adv. prep. conj. pron. num. phrase.，可多个以 ; , 分隔 */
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
    /* 先剥离尾部词性标记再提取英文：修正词形，顺带提取为 pos（词性信息不浪费，
       且 ; , 分隔的多个词性不会因英文正则不匹配 ; 而被截断） */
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

/* 新建单词对象（v1.2 字段默认值）。新词 level=0、nextReview=今天、lastReview=null（未学过）。 */
function newWordV12(en, cn){
  const w = {
    id: uid(), en, cn: cn || '', ts: Date.now(),
    hardWord: false, keyWord: false, pos: '', ipa: ''
  };
  return resetWordProgress(w);
}

/* 把单词进度归零到第一阶段（level 0 / 今天到期）。
   🔴 10/20 深夜起**只给「新建词」用**：已有词重新导入改走 demoteWordProgress（降一级，见下方）。
   两处共用同一口径写字段，保证永不漂移。
   只动客观进度字段：cn/pos/ipa 属内容、由调用方处理；hardWord / keyWord 是她的主观
   标注（词还是难的、还是重点），重置进度时保留；ts / id / en 一律不动。
   ⚠️ resetEpoch（9/17）：每次重置 +1。云合并 _mergeWords 对 level/errTotal/nextReview 等
   字段走「取较大/较晚」单向收敛，导致本机重置出来的 0 会被另一端旧的最大值拉回去
   ——表现为「重新导入想从头背，过一会儿进度又变回去了」。epoch 让「重置」这个
   主观意图能跨设备传播：epoch 大者该组进度字段整组胜出，epoch 相同才走原 max 口径。 */
function resetWordProgress(w){
  w.resetEpoch = (Number(w.resetEpoch) || 0) + 1;
  w.lastPracticeAt = null;   // design/84：重置后清「最后练习时间」，避免旧值在同世代合并时把过期状态判为新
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
  w.hist = [];   // design/59：重置进度=从零开始，作答历史随 resetEpoch 组语义一并清空
  return w;
}

/* 🔴 10/20 深夜（她拍板）：已有词「重新导入」= 降一级，不是归零。
   旧口径是 resetWordProgress（level 0 + 今天重背）——她记着的规矩是「合并的话原来的单词会降一个等级」，
   归零太狠：一个已经 Lv 6（60 天档）的词，只是列表里又出现一次，就被打回今天重背。
   新口径：等级 -1，最早降到 0；下次复习按降后那档的标准间隔排（Lv 0 = 1 天）。
   ⚠️ 必须同时动 dh：design/77 起 level 只是 dh 的显示代理（displayLevelFromH 由 dh 反推），
      只改 level 不动 dh → 下次答对时 `w.level = displayLevelFromH(w.dh)` 会把它又算回原等级，降级等于没发生。
   ⚠️ resetEpoch 照旧 +1：让「降级」这个意图能跨设备传播（epoch 大者整组进度字段胜出，见上方注释）。
   只动记忆强度这一条轴：errTotal / hist / lastReview / dd / hardWord / keyWord 是「历史与主观标注」，一律保留。 */
function demoteWordProgress(w){
  w.resetEpoch = (Number(w.resetEpoch) || 0) + 1;
  const lv = Math.max(0, (Number(w.level) || 0) - 1);
  const gap = (typeof LEVEL_INTERVAL !== 'undefined' && Number(LEVEL_INTERVAL[lv]) > 0)
    ? Number(LEVEL_INTERVAL[lv]) : 1;
  w.level = lv;
  w.dh = gap;
  w.nextReview = (typeof addDays === 'function') ? addDays(todayKey(), gap) : todayKey();
  w.cleared = false;      // 降过级的词一律回复习队列（否则 Lv 5/6/7 仍标「已掌握」不会再来）
  w.okStreak = 0;         // 连击属短期状态，退一档即断开；累计错次 errTotal 不抹
  w.errStreak = 0;
  return w;
}

/* 主入口：粘贴任意内容 → AI 挑出所有英文词 + 直出中文释义 → 批量导入。
   未配置 DeepSeek Key 时降级为纯正则抽取（不翻译），保证无 Key 也能用。 */
async function importSmart(){
  const raw = $('#smartInput').value.trim();
  const hint = $('#importHint');
  const btn = $('#smartImport');
  if(!raw){ toast('先粘贴点内容（单词 / 句子 / 段落都行）'); return; }

  // ── 降级：AI 不可用（未登录且没自备 Key）→ 正则抽取，不翻译 ──
  // 🔴 10/20 深夜修：原来判 `!DATA.settings.relayToken`（自备 Key 时代的字段，10/1 已下线）
  //    → 已登录用户也永远走这条降级路，表现为「AI 翻译补全没了」。改用 aiAvailable()（common-ai.js）。
  if(!aiAvailable()){
    const rows = extractWords(raw);
    if(!rows.length){ toast('没有识别到有效英文单词'); return; }
    const byKey = new Map();
    DATA.words.forEach(w => { const k = String(w.en || '').toLowerCase(); if(k && !byKey.has(k)) byKey.set(k, w); });
    let added = 0, updated = 0, skippedDeleted = 0;
    rows.forEach(r => {
      const key = r.en.toLowerCase();
      const tomb = 'en:' + key;
      if((DATA.deletedIds || []).includes(tomb)){ skippedDeleted++; return; }   // 已掌握/已删除：不复活
      /* 降级路径也从原文提取中文释义与词性（extractWords 现在返回 cn/pos），与 AI 路径
         同口径清洗，导入即完全体，不再把释义/词性丢掉。 */
      const clean = salvageWordCn(r.cn || '', '', /\s/.test(r.en)).cn || (r.cn || '');
      const pos = r.pos ? normPos(r.pos) : '';
      const exist = byKey.get(key);
      if(exist){
        /* 已有词：原文带了中文就补释义、带了词性就补词性（都只补空、不覆盖已有），再降一级。 */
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
    /* 降级路径现在从原文提取中文释义；原文没有中文的纯英文词仍无释义，
       登录后重新导入一次即可让 AI 补全（且按新口径只是降一级，不会归零）。 */
    const guestTip = '。当前未登录，已从原文提取中文释义；原文没有中文的词，登录后重新导入一次即可自动补全。';
    toast(msg); if(hint) hint.textContent = msg + guestTip;
    return;
  }

  // ── 正常：调 DeepSeek 抽词 + 直出中文释义 → 再自动补词性/音标（导入即完全体，9/17 之之：
  //    不再要求她导入后手动点「AI 补全」。两阶段制：阶段①抽词+释义输出小、绝不截断；
  //    阶段②完全体（含 ipa/pos）按 20/批走「AI 补全」同一套批量逻辑，批间落盘渐进渲染。 ──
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
    const touched = [];   // 本次导入涉及（新增+重置）的词对象：阶段②只对这批补全，不碰全库
    for(const item of arr){
      const en = String((item && item.en) || '').trim();
      const cn = String((item && item.cn) || '').trim();
      if(!en) continue;
      const key = en.toLowerCase();
      const tomb = 'en:' + key;
      if((DATA.deletedIds || []).includes(tomb)){ skippedDeleted++; continue; }   // 已掌握/已删除：不复活
      const clean = salvageWordCn(cn, '', /\s/.test(en)).cn || cn;   // 修复：旧代码调 isPhrase(en)，但该标识符在词法作用域内不存在 → ReferenceError 导致 AI 导入永远失败
      const exist = byKey.get(key);
      if(exist){
        exist.cn = clean;          // 已有词：覆盖释义（同口径清洗）
        demoteWordProgress(exist); // + 进度降一级（最早到 Lv 0；hardWord/keyWord 保留）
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
    // 词组词性本地即统一 phrase.（与 autoTidyWords 同口径）：列表渲染本就自动显示 phrase.，
    // 这里补齐字段让背词/练习页同源，且词组不进阶段②（cn 已有即完全体，音标可选不阻塞）
    touched.forEach(w => { if(/\s/.test(w.en) && w.pos !== 'phrase.') w.pos = 'phrase.'; });
    hubSave(); $('#smartInput').value = '';  renderWords();
    let msg = '成功导入 ' + added + ' 个';
    if(updated) msg += '，降级 ' + updated + ' 个已有词（释义已更新，各降一级）';
    if(skippedDeleted) msg += '，跳过已掌握 ' + skippedDeleted + ' 个';
    toast(msg); if(hint) hint.textContent = msg;
    // ── 阶段②：自动补全词性/音标（只对本次导入的词；失败不影响已导入的释义） ──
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
        /* AI-ERR-RELAY-1：阶段②（补全词性/音标）失败同样不许透原始串 —— 释义已经导进来了，
           这句话的顺序要先说「词已经导好」，再说补全没成，别让她以为整批白导。 */
        console.error('[words] 词性/音标补全失败', e2);
        const fMsg = msg + '；词性/音标补全没成（' + ((typeof aiErrMsg === 'function') ? aiErrMsg(e2) : '过一分钟可重试') + '），不影响已经导进来的词';
        toast(fMsg); if(hint) hint.textContent = fMsg;
      }
    }
  }catch(e){
    /* AI-ERR-RELAY-1（11-01）：原来把 e.message 原样拼给用户（「AI 提取失败：站内 AI 通道返回 502」），
       既不说人话也不说下一步。改走共享层 aiErrMsg()：原因说人话 + 带下一步 + 原始串只进 console。 */
    console.error('[words] AI 导入失败', e);
    const fMsg = 'AI 提取失败：' + ((typeof aiErrMsg === 'function') ? aiErrMsg(e) : '过一分钟可重试');
    toast(fMsg);
    if(hint) hint.textContent = fMsg;
  }finally{
    btn.disabled = false; btn.textContent = 'AI 导入';
  }
}

/* 词性归一化：把 AI 返回的各种写法规范为标准缩写（n./v./adj./adv./prep./conj./pron./num.），
   多个词性用分号连接（如 n.;v.）。兼容英文全写 / 中文 / 带不带点。 */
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
      else v = p; // 兜底保留原值
    }
    if(v && !out.includes(v)) out.push(v);
  }
  return out.join(';');
}

/* 判断一个词是否「仍需 AI 补全」（抽成独立函数便于单测）：
   - 词组（含空格）：只需中文释义，音标可选（模型常查不到，不应阻塞"已补全"）；
   - 单词：需 cn + pos + ipa 三者齐全。 */
function wordNeedsFill(w){
  const isPhrase = en => /\s/.test(String(en || ''));
  const phrase = isPhrase(w.en);
  const missCn = !(w.cn && w.cn.trim());
  if(phrase) return missCn;                                   // 词组只看释义，音标可选
  return missCn || !(w.pos && w.pos.trim()) || !(w.ipa && w.ipa.trim());
}

/* AI 完全体填充一批词（cn/pos/ipa），每批 20 个防超 token。
   只补缺失字段、绝不覆盖已有数据；词组（含空格）词性统一为 phrase.，音标可选
   （模型对词组常查不到，不作为「已补全」的阻塞条件）。
   「AI 导入」的阶段②用它（9/17 之之：导入时就该是完全体，不要二次点补全）；
   🔴 10/20 深夜起它是**唯一的调用方** —— 原「AI 补全」按钮连同 backfillCn() 已按她要求删除。
   返回 'ok' | 'format'（AI 返回无法解析为 JSON 数组，已打印控制台并中断）；
   网络/接口异常直接 throw，由调用方定提示语。 */
async function aiFillWords(words, hint){
  const isPhrase = en => /\s/.test(String(en || ''));
  for(let i=0; i<words.length; i+=20){      // 每批 20 个，防超 token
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
    // 两端都 trim，避免模型在 en 上附带首尾空格导致匹配失败（旧逻辑因此漏填）
    const map = {};
    arr.forEach(x => { if(x && x.en) map[String(x.en).toLowerCase().trim()] = x; });
    let filled = 0;
    chunk.forEach(w => {
      const it = map[String(w.en).toLowerCase().trim()];
      if(!it) return;
      if(!w.cn || !w.cn.trim()){ const c = String(it.cn || '').trim(); if(c){ w.cn = (salvageWordCn(c, w.ipa, isPhrase(w.en)).cn || c); filled++; } }
      if(isPhrase(w.en)){
        if(w.pos !== 'phrase.'){ w.pos = 'phrase.'; filled++; }   // 词组词性统一为 phrase.
      } else if(!w.pos || !w.pos.trim()){ const p = normPos(it.pos); if(p){ w.pos = p; filled++; } }
      if(!w.ipa || !w.ipa.trim()){ const ipa = String(it.ipa || '').trim(); if(ipa){ w.ipa = ipa; filled++; } }
    });
    hubSave(); renderWords();
    if(hint) hint.textContent = 'AI 正在补全词性与音标… ' + Math.min(i+20, words.length) + '/' + words.length;
  }
  return 'ok';
}

/* 🔴 10/20 深夜：原 `backfillCn()`（「AI 补全」按钮的处理器）已整体删除。
   她的原话：「我其实想把 AI 补全这个按钮去掉……我希望这个功能导入的时候就是完全体」。
   它里面唯一有长期价值的东西 = **全库释义过 salvageWordCn 重洗**（她 9/7 要的「一劳永逸」格式化），
   已搬进 autoTidyWords 的 ②③ 步，由进页面自动执行接管 —— 功能不丢，只是不用她点。
   ⚠️ aiFillWords() 保留：AI 导入的「阶段②」还要用它把词性/音标一次补齐（导入即完全体的关键）。 */

/* 拖文件进框：读取纯文本文件内容并填入输入框，随后走原「导入」流程（importSmart）。
   .txt/.md/.csv/.json 走文本；.xlsx/.xls/.xlsm 由 SheetJS 解析（按需懒加载 js/vendor/xlsx.full.min.js）。 */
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

/* 按需加载 Excel 解析库（约 880KB，只在拖入 Excel 时才下载一次，之后浏览器缓存）。 */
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

/* Excel 文件导入：读第一个 Sheet → 行转词条。
   全部行都带中文释义 → 直接入库（释义原样保留，不走 AI、不耗额度）；
   有行缺释义 → 转文本填框，点「AI 导入」补全翻译。 */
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
        if((DATA.deletedIds || []).includes(tomb)){ skippedDeleted++; return; }   // 已掌握/已删除：不复活
        const r = salvageWordCn(e.cn, e.ipa, /\s/.test(e.en));   // 直读释义同口径清洗（例句/词频/屈折说明等）
        const exist = byKey.get(key);
        if(exist){
          exist.cn = r.cn;                                       // 已有词：覆盖释义
          if(e.pos) exist.pos = normPos(e.pos);                  // 顺带补词性/音标
          if(e.ipa) exist.ipa = e.ipa; else if(r.ipa) exist.ipa = r.ipa;
          demoteWordProgress(exist);   // 进度降一级（最早到 Lv 0）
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
    /* AI-ERR-RELAY-1（11-01）：Excel 这条不是 AI 失败（是解析库下载 / 表格格式），不套 aiErrMsg
       的 AI 话术；但同一条口径要守：**原始报错串绝不拼进界面**。解析库下载失败和表格异常
       我们自己都写了中文原因，直接透出；其它（第三方解析库抛的英文串）走通用句。 */
    console.error('[words] Excel 导入失败', err);
    const m = String((err && err.message) || '');
    const why = (/[\u4e00-\u9fa5]/.test(m) && m) || '文件打不开，确认是 .xlsx / .xls 表格后可重试';
    toast('Excel 读取失败：' + why);
    if(hint) hint.textContent = 'Excel 读取失败：' + why;
  }
}

/* Excel 行数组 → 词条：每行取第一个纯英文词/词组单元格为 en；含中文的单元格为释义
   （行首词性标记如 "n. " 拆出归 pos）；纯词性单元格（如 "n."）归 pos；自动剥行首序号。
   老词库工具导出表的元数据 cell（词频/时间戳/音标/例句等）一律过滤，不进释义。 */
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
        if(/^(?:词组|单词)?\d+(?:\s*[~～]\s*\d+)?\s*次(?:\s*(?:及以上|以上|\+))?$/.test(v)) continue;      // 词频 120~149次 / 词组11~19次 / 词组20次及以上
        if(/\d{4}-\d{1,2}-\d{1,2}/.test(v)) continue;          // 日期时间戳
        const ph = v.match(/^(?:phrase|phr|短语)\s*[.、:：]?\s*([一-鿿].*)$/i);   // phrase. 标签 → 剥掉，词组不留词性
        if(ph){ cnParts.push(ph[1]); continue; }
        const pm = v.match(/^((?:[A-Za-z]{1,4}\.\s*)+)([一-鿿].*)$/);
        if(pm){ posParts.push(pm[1].trim()); cnParts.push(pm[2]); } else cnParts.push(v);
        continue;
      }
      if(/^[A-Za-z]{1,4}\.$/i.test(v)){ posParts.push(v); continue; }
      if(!ipa && /[ˈˌːəɪʊɛɔæʃŋθðɑʌɜˑʒʤ]/.test(v)){ ipa = v.replace(/^[/\s]+|[/\s]+$/g, ''); continue; }  // 音标 cell → ipa 字段
      /* 其余纯英文 cell（例句/错误数/误拼记录等元数据）→ 丢弃，不进释义 */
    }
    if(!en) return;
    const key = en.toLowerCase();
    if(seen.has(key)) return;
    seen.add(key);
    out.push({ en, cn: cnParts.join('；'), pos: posParts.join(';'), ipa });
  });
  return out;
}

/* 合并重复词（10/20 深夜她报「词库越导越多，按理大部分该被合并掉」后加；同夜改为**自动执行**）。
   重复是怎么来的：导入路径本身按「英文小写」去重（实测连导 3 次同一份表，词数不变），
   但**云同步是按 id 合并**的 —— 在两台设备上各导一次同一个词，两端会各生成一个 id，
   合并时两条都留下 → 词库里出现同一个词的多个副本。这个函数就是清这种账的。
   口径：每组保留「练得最久的那条」（level 高 → 最近练习 → 最早创建），
   把其余条目的主观标注（难词/重点）和缺失字段并进来再删；答案/进度存在词自己身上，不涉及外部引用。
   ⚠️ **不写墓碑**：墓碑按 en 过滤（'en:'+小写），合并时写墓碑会把保留下来的那条一起抹掉 —— 这是「合并」不是「删除」。
   opts.silent=true → 只返回条数，不落盘不重渲染（给 autoTidyWords 凑一次批量写用）。 */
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
      if(w.hardWord) keep.hardWord = true;      // 她的主观标注不能因为合并弄丢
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

/* 🔴 10/20 深夜（她拍板）：进词库页**自动静默整理一遍**，取代原来的「AI 补全」按钮
   （我上一批加的「合并重复词」按钮也一并撤销 —— 她要的是「导入的时候就是完全体」，不是更多按钮）。
   三步合一，只在真的有改动时才落盘 + 重渲染（幂等，第二次进来必定零改动）：
     ① 合并重复词（同一英文小写只留练得最久的一条，难词/重点/缺失字段并入保留项）
     ② 全库释义过 salvageWordCn 重洗（例句残片 / 词频 / 屈折说明 / 未闭合语法标注等老垃圾；幂等）
     ③ 词组（含空格）词性统一为 phrase.
   ⚠️ 全程只写本机 localStorage（hubSave）；云同步有 2.5s 节流 + 自适应间隔，不会因此多打 KV。 */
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
  // 统一走 addWordTombstone：写 'en:'+小写墓碑的同时撤销反向墓碑，
  // 保证「删除 → 加回来 → 再删除」这条链闭得上（否则加回来过一次的词就永远删不掉了）。
  if(w && w.en && typeof addWordTombstone === 'function') addWordTombstone(w.en);
  hubSave();  renderWords();
}

/* 把 pos + cn 拆成「词性+中文」释义块，多词性横向排列。
   例如 pos="n.;v." cn="算法；运转" → n.算法 / v.运转 */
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

// design/59 · 词库掌握度统计条（纯只读，无事件绑定）。口径写死：
// 已掌握 = cleared===true 且 level≥5（进入 30 天档）；学习中 = cleared===true 且 level<5；未掌握 = 其余（减法兜底，三项和恒等于总数）。
// 全库口径：不受搜索/筛选影响，永远统计整个 DATA.words。
function renderBankStats(){
  const box = document.getElementById('bankStats');
  if(!box) return;
  const ws = wbWords() || [];   // design/78：数据源走 wbWords()，计数随词库切换变化
  let mastered = 0, learning = 0;
  ws.forEach(w => { if(!w) return; const lv = Number(w.level) || 0; if(w.cleared === true){ (lv >= 5) ? mastered++ : learning++; } });
  const fresh = ws.length - mastered - learning;
  const pct = n => ws.length ? (n / ws.length * 100) : 0;
  // 今日错词入口（9/21）：与学习页空态同口径；design/78 起按词库路由（wbTodayWrongEns），N=0 不渲染按钮
  let wrongEns = [];
  try{ wrongEns = wbTodayWrongEns() || []; }catch(e){ wrongEns = []; }
  const pc = n => pct(n).toFixed(1) + '%';
  /* 10/3 A 版：进度条放大（原 5px → 11px）+ 图例带百分比。
     原来那行「已掌握 1275 · 学习中 273 · 未掌握 236」是 12px 小字，扫一眼看不到。 */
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
  // 点击按 en 取活词对象（已不在词库的自动过滤）走通用重练通道；重练不修改/不清空 dailyWrong。
  // 词库 tab 发起：先建 pq（题渲染在学习视图）再切回学习 tab（pq.queue 非空，switchWordTab 不会重开出题）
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
  renderTodayCard();   // 10/3 A 版：今日复习卡（与统计条同源数据）
}

/* ============================================================
   10/3 A 版「今日复习卡」—— 借鉴墨墨「当日记忆曲线，红色段=优先复习」
   **数据全部来自现有字段，零新增存储**：
     overdue/fresh ← wordIntervalDesc(w).next / .overdue（practice.js，同页全局可用）
     wrong       ← wbTodayWrongEns()（今日错词，与 renderBankStats 同口径）
     learnedToday← w.cleared===true 且有当天时间戳（clearedAt/clearedDate 兜底）
   官方词包（只读、无个人进度）不渲染这张卡。
   ============================================================ */
function renderTodayCard(){
  const card = document.getElementById('wbTodayCard');
  if(!card) return;
  // 官方词包视图：renderBankHead 会把 bankOfficialBtns 显出来 → 据此判断
  const offBtn = document.getElementById('bankOfficialBtns');
  const official = !!(offBtn && !offBtn.hidden);
  const ws = wbWords() || [];
  if(official || !ws.length){ card.hidden = true; return; }

  // 背词成品优化 T-08：今日卡数字改读统一快照，不再在词库页另算一套。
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
    /* ⚠️ 10-23 修：原来这里用 wordIntervalDesc().overdue 数「已过期」，再拿「有 next 文案」当「新高频」，
       两样都不是「今天到不到期」——后者连「70 天后」也算，导致今日卡标题比书卡多出一截（19 vs 14）。
       现在与书卡/胶囊/列表组完全同源：到期 = wbWordState().due，其中逾期单列、其余算新到期。 */
    const st = wbWordState(w);
    if(!st.due) return;
    if(st.overdue) overdue++;
    else if((Number(w.level) || 0) < 5) fresh++;
    else maybe++;   // 已到期但 Lv≥5 且未掌握：既不逾期也算不上「新」，单独记着，别从总数里漏掉
  });
  let wrong = 0;
  try{ wrong = (wbTodayWrongEns() || []).length; }catch(e){ wrong = 0; }

  /* 10-23 T-018：计数为 0 时压暗一行（0 = 今天没东西要处理，压暗才传达对）；四个格子统一适用。 */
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

/* 「开始复习」：有错词先重练错词，否则进学习页（新词/到期词由学习页既有逻辑排） */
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

/* ===== 10-23 4-3 词书库（版一：词书卡片网格）=====
   她 10-5x 拍板：「我是想着后续要多加很多词书进去，所以现在这样两个栏切换完全不行」。
   ⇒ 词库 tab 顶部不再是「二选一切换条」，而是「所有词书一张卡」的网格 + 末尾「+ 添加词书」。
   🔴 加新词书 = 网格里多一张卡，结构永远不变 —— 这是本方案的命门，别为了某本书改布局。
   数据全部来自现有字段（每本书的 words / 进度 / 待复习数本来就在算），零新增存储：
     count   ← 书内词数
     due     ← 同 wbDueCount 口径（en 非空 且 无排程或已到期）
     overdue ← 同 renderTodayCard 口径（wordIntervalDesc 的 overdue）
     mastered← 同 wbMasteredCount 口径（cleared===true 且 level>=5）
     wrong   ← 该书今日错词数（wbRecordWrong 落的账）
   ⚠️ 官方词包（awl）只读、不记到期 → 它的卡显示「已学 N%」而不是「待复习 N」，也不出过期小签。 */

// 一本书的统计（纯读，不写库）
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
  // 官方词包：**不依赖词包是否已加载** —— 进度本来就落在 localStorage 的 prog（键 = 小写 en），
  // 用它反推「已学 / 待复习 / 已掌握」。全部词都没练过时 prog 为空 → 整本都算待复习，与学习页口径一致。
  /* 11-20 智能模式：三本合计口径，统计走 wordbank.js 的 wbSmartStats（词书卡 / 词书详情同源）。
     total = 合并去重词数；mastered / learned = 三本 prog 合计；due = total - 未到期。 */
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


// 全部词书（custom 恒第一本，其后按官方词包注册表顺序 —— 以后加包只加一行注册表，这边自动多一张卡）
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
    // 11-20 智能模式：插在 lstans 之后、phr 之前（用户习惯：答案词旁边就是智能模式）
    if(ent.id === 'phr'){
      const st = wbDeckStats('smart');
      out.push({
        key: 'smart', title: '智能模式', official: true,
        meta: '按词的最高身份自动调配练法',
        count: st.count, due: st.due, overdue: 0, mastered: st.mastered, pct: st.pct
      });
    }
    // 11-20：smart 是虚拟库，上面已在 phr 前插入一张卡；OB_BANKS 里的这条跳过，避免重复出卡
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

/* 图标用函数而不是 const：这两个变量若写成 const，页面初始化时（renderWords 早于本段执行）
   会撞上 TDZ 报「Cannot access before initialization」。函数声明会提升，安全。 */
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
  /* 11-20 智能模式：虚拟库词数要等三本加载完才准。若三本里已有加载过的，加载完成后补渲一次网格，
     让智能模式卡的词数从占位合计刷新成合并去重后的真实词数。只补一次，不反复触发。 */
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

/* 点书卡：切到那本书 → 展开它的词列表（软切，不换页）。
   点「+ 添加词书」：展开上面的导入折叠条并聚焦输入框（与空态那个按钮同一条路）。 */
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
      wbSetStatusMode('all');   // 10-23 4-4：换书时筛子回「全部」——不然带着上一本的「已过期」进新书，可能一片空白
      // 官方词包是异步 fetch 的：切过去时词还没到，直接重渲会得到空列表。
      // 先等词包 ready 再渲（加载期间列表给一行中文占位，不是空白）。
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
    // 把视线带到这本的词列表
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
  wbRenderDeckGrid();   // 10-23 4-3：词书网格每次重渲都跟着刷新（切库/导入/删词后数字要跟上）
  wbRenderCrumb();      // 10-23 4-4：面包屑（空库不出，进书后显示这本书名）
  const official = wbActive() !== 'custom';   // design/78：词库 tab 双视图
  _bankReadonly = official;
  initErrFilter();   // 错误档 chips 随词库变化重建（带各档词数）
  renderBankHead(official);   // design/78：词库卡标题/按钮组/导入区按词库切换
  const kw = ($('#searchWord').value || '').toLowerCase();
  const src = wbWords() || [];
  let list = src.slice();
  if(official){
    // 官方词包保持 json 顺序（sl 1→10 已是文件序），仅按等级稳定排序（稳定排序不破坏组内 sl 序）
    list.sort((a,b) => (a.level || 0) - (b.level || 0));
  } else {
    list.reverse();
    list.sort((a,b) => (a.level || 0) - (b.level || 0)); // 等级低的排在前面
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
  // 10-23 4-4：状态胶囊筛选（全部/待复习/已过期/答错/已掌握）。
  // 放在最后，且**统计胶囊时用未筛前的 src**——否则点「已过期」后「全部」的数字会跟着掉，看着像词变少了。
  wbRenderStatusChips(wbStatusCounts(src));
  list = wbApplyStatusFilter(list);
  // 旧 mc* → v1.2 迁移（幂等），迁移后落盘——官方词包运行时只读，迁移仅 custom
  if(!official){
    let migrated = false;
    list.forEach(w => { const b = JSON.stringify(w); ensureWordV12(w); if(JSON.stringify(w) !== b) migrated = true; });
    if(migrated) hubSave();
  }
  $('#wordCount').textContent = src.length;
  renderBankStats();   // design/59：统计条在 early return 之前渲染，空列表也显示 0/0/0

  const box = $('#wordList');
  _bankShown = {};   // 重置各组分页计数；折叠状态 _bankExpanded 保留
  if(list.length === 0){
    _bankGroups = {};
    /* 10/10 批④ 空态修正：原来一律显示「没有匹配的单词。」——那是**搜索无结果**的文案，
       出现在「整个词库为空」（用户根本没搜）时，会让人以为是自己搜错了、找不到入口。
       现在分三种：官方词包未加载 / 词库为空（给导入指路）/ 有词但筛选无结果。 */
    const _hasFilter = !!kw || WORD_FILTERS.err !== 'all' || WORD_FILTERS.type !== 'all' || wbStatusMode() !== 'all';
    if(official && src.length === 0){
      // 官方词包固定 570 词不应为空；src 为空 = 词包尚未加载成功（走加载失败重试流程中）
      box.innerHTML = renderEmpty('词包加载中…');
    } else if(src.length === 0){
      // 10-23 4-2：空词库给一条能直接动手的出口（原来只有一句指路文案，新用户还得自己找按钮）。
      // 结构 = 全站 .empty + 一句主文案 + 一个「去导入」按钮（点了就地展开上面那条导入条，不换页）。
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
    // 搜索 / 状态胶囊筛选：平铺一页（不再套分组头，否则「只看已过期」里面还挂一个「已过期」组头，纯属废话）
    _bankGroups = { flat: list };
    box.innerHTML = '<div class="wl-group open" data-group="flat"><div class="wl-group-body" data-body="flat"><ul class="wl-group-list"></ul></div></div>';
    renderGroupSlice('flat', list, box.querySelector('.wl-group-body'));
  } else {
    /* 10/3 A 版：custom 视图 + 三个筛选都在「全部」时，按**学习状态**分五组
       （今天要复习 / 答错过 / 学习中 / 已掌握 / 词组），默认展开前两组。
       ⚠️ 任何筛选或搜索激活时一律走原分组（类型/错误/sl）—— 不改既有筛选行为。 */
    const useStatus = !official && err === 'all' && wbStatusMode() === 'all' && (!WORD_FILTERS || WORD_FILTERS.type === 'all');
    if(useStatus){
      const groups = groupByStatus(list);
      _bankGroups = {};
      groups.forEach(g => { _bankGroups[g.key] = g.items; });
      /* 默认展开「今天要复习」和「答错过的词」；其余组若用户显式收起过（===false）则保持收起，
         否则（undefined，从未点过）默认收起 —— 五组全展开 1784 条太长，默认只看重点两组。
         ⚠️ 用 ===false 判定而非 !xxx，这样「从未点过」与「手动收起」能区分开。 */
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
      // 错误筛选激活 → 按错误次数分组（错得多的在前）；官方 → 按 sl 子列表分组；custom → 单词/词组分组，默认全折叠
      const groups = (err !== 'all') ? groupByErr(list) : (official ? groupBySl(list) : groupByType(list));
      _bankGroups = {};
      groups.forEach(g => { _bankGroups[g.key] = g.items; });
      /* 10/3 A 版接入后修的坑：筛选激活时若该组从未展开过（_bankExpanded 为空），
         组壳会渲染出来但组体是空的 → 「筛了却看不到词」。
         修法：没手动折叠过的组（undefined）默认展开；只有显式 false（用户点过收起）才保持收起。

         ═══ 11-02 WD-OPEN-LAG-1（她：「打开词库就是渲染几个词库的块就行了，又不是叫你渲染所有词」）═══
         官方词库这条分支原来把**所有组**都设成默认展开：题干高频词 50 章 × 每组首屏 30 条
         = 进词库页一次就塞 1500 行、13176 个 DOM 节点（实测 390 档），她手机上这就是那 705ms 长任务。
         改成：默认只展开**第一组**，其余收起，点哪章展哪章。
         用户手动点开过的组照旧尊重（=== true 保留展开，=== false 保留收起），只是「从没点过」的
         从「默认展开」改成「默认收起」。
         custom 视图那段（上一分支）不动，仍默认展开前两组。 */
      groups.forEach((g, gi) => {
        if(!official){                      // custom / 筛选视图：沿用原口径
          if(_bankExpanded[g.key] === false){ /* 用户显式收起过 → 尊重 */ }
          else _bankExpanded[g.key] = true;
          return;
        }
        // 官方词库：没点过的（undefined）只让第一组默认展开，其余收起
        if(_bankExpanded[g.key] === undefined) _bankExpanded[g.key] = (gi === 0);
      });
      box.innerHTML = groups.map(g => groupHeadHtml(g)).join('');
      groups.forEach(g => {   // 恢复此前展开的组（只渲染首屏）
        if(_bankExpanded[g.key]){
          const body = box.querySelector(`[data-body="${g.key}"]`);
          if(body){ body.dataset.init = '1'; renderGroupSlice(g.key, g.items, body); }
        }
      });
    }
  }
  bankUpdateActionBar();
  syncCatBtns();   // 同步大分类按钮高亮/当前值（initErrFilter 可能回退 err=all）
}

/* design/78：词库卡头部按词库切换。custom 视图 DOM 与改造前逐字节等价（标题/按钮组还原）；
   official：标题=meta.name、副标题=meta.desc（title 收 meta.source）、右侧「开始学习/重置进度」、
   隐藏导入区/类型筛选/批量条/复习计划。（「AI 补全」按钮已于 10/20 深夜按她要求删除，故此表不再列它） */
function renderBankHead(official){
  const title = document.getElementById('bankTitle');
  const sub = document.getElementById('bankSub');
  const customBtns = document.getElementById('bankCustomBtns');
  const officialBtns = document.getElementById('bankOfficialBtns');
  const importCard = document.getElementById('bankImportCard');
  const planPanel = document.getElementById('planPanel');
  const typeCatBtn = document.querySelector('.wl-cat-btn[data-cat="type"]');
  const actionBar = document.getElementById('bankActionBar');
  if(!title || !customBtns || !officialBtns) return;   // 元素未就绪（理论上不会发生）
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
  if(typeCatBtn) typeCatBtn.hidden = isOff;   // 官方全是单词：类型筛选无意义
  if(planPanel && isOff) planPanel.hidden = true;   // 复习计划面板官方视图不出现
  if(actionBar && isOff) actionBar.hidden = true;   // 官方只读：批量条不出现
}

/* ===== 10-23 4-4 进书视图：面包屑 + 状态胶囊 + 按状态筛 =====
   把原来「类型 / 错误」两级展开（点大类→展小类→再筛）压成一行胶囊：
   全部 / 待复习 / 已过期 / 答错 / 已掌握，点哪个筛哪批。
   胶囊上的数字跟书卡上的数字同源同口径（都走 wbDeckStats 那套判定），不会互相对不上。 */
/* ⚠️ 这里的「当前筛」和「清单」必须用函数/挂 window，不能写 const ——
   本段在文件末尾，而 renderWords() 在页面初始化时就跑，那时 const 还在 TDZ 里会直接报错
   （4-3 的 WB_DECK_ICON_* 已经踩过一次同样的坑）。函数声明会提升，安全。 */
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

/* 一个词的四个状态判定。custom 的词带完整调度字段（nextReview/level/cleared/errTotal），
   官方词包是只读的，调度状态在 prog（键=小写 en）里，两边分别取，别混着用。
   ⚠️ 11-26 修两处：
     ① 智能模式：虚拟库自身 prog 恒空（进度按每词 _smartHome 落各 home 库），而词对象就是
        各 home 库词对象的引用、自带完整进度字段 → 直接读词对象（与 custom 同口径）。
        原来读 banks['smart'].prog（恒空）→ 所有词都被判「到期」、已掌握/答错/过期恒为 0。
     ② 官方分支「答错」口径：prog 存的是 errTotal（PROG_FIELDS），原来只读 p.mcLapses
        → 官方词库「答错」恒为 0。改为与 bankErrTier 等处一致：errTotal 优先、mcLapses 兜底。 */
function wbWordState(w){
  const t = todayKey();
  const bankId = (typeof wbActive === 'function') ? wbActive() : 'custom';
  const official = bankId !== 'custom';
  /* 智能模式：词对象自带进度字段，走词对象分支 */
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

/* 当前这本书（当前词库）按状态各有多少词 —— 胶囊后面那个数字。 */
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

/* 面包屑：词书库里显示「我的词书」，进了某一本显示「词书库 › 书名」。
   空库时面包屑整条不显示（顶上就是网格，不需要告诉人自己在哪一层）。 */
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

/* 状态胶囊。点一下就地换筛选并重渲列表，不整页跳。 */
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

/* 页面初始化：面包屑「词书库」点一下 = 回到卡片网格（清筛选、视线带回顶部网格） */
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
