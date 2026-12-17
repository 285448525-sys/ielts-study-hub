/* === Study plans (daily checklist + weekly AI scheduling) === */

/* ---------- Weekly AI scheduling: constants/state must be declared before ready(),
   because defer scripts execute the ready callback synchronously at DOMInteractive;
   if the variable isn't initialized yet, it causes a "Cannot read properties of undefined" crash. ---------- */
var SUB = {
  /* 9/30 same as data.js MODULES: there are no listening / reading questions in the site, so template task names must state that the work is done on a real-test website.
     "Corpus dictation" is the only listening activity actually doable in-site (corpus.html), and its link was corrected to the "Corpus" page (old copy said "go to the 'Listening' page", but there is no listening page at all). */
  listening: { name:'听力', tpl:['听力 P1 第1篇（真题网站）','语料库听写 1 组（去「语料库」页）','精听 P4 第1篇并跟读（真题网站）'] },
  reading:   { name:'阅读', tpl:['阅读 P1 第1篇（真题网站，20min）','阅读 P2 判断题 T/F/NG 专项（真题网站）','复盘今天阅读错题（真题网站）'] },
  writing:   { name:'写作', tpl:['写作 Task2 四段式练 1 篇','背 / 默写作模板 1 段','审题训练：5 个题目列提纲'] },
  speaking:  { name:'口语', tpl:['DeepSeek 口语对话 15min（P1 快问快答）','串题素材复述 1 个 P2，说满 2 分钟','录音自查流利度'] },
  mix:       { name:'综合', tpl:['阅读半篇 + 听力半套','DeepSeek 口语 10min','词库复习 20 词'] },
};
var WEEK = ['周日','周一','周二','周三','周四','周五','周六'];

/* ---------- Route entry and draft form (T-06) ----------
   The start page offers only two choices; AI filling and manual building share the same editor data. Results are first written to a local draft,
   leaving the current route and this week's tasks untouched. T-07 will then hook up the AI result preview. */
var ROUTE_SUBJECTS = [['listening','听力'], ['reading','阅读'], ['writing','写作'], ['speaking','口语']];
var ROUTE_SYNC_ACTIONS = { listening:'听力 精听', reading:'阅读 限时练习', writing:'写作 练习', speaking:'口语 练习' };
var ROUTE_SCORE_KEY = 'ielts_route_form_v1';
var ROUTE_FORM_DEFAULT = {
  source:'ai', examDate:'', targetOverall:'6.5',
  targets:{ listening:'6.0', reading:'6.5', writing:'5.5', speaking:'5.5' },
  scores:{ listening:'尚未评估', reading:'尚未评估', writing:'尚未评估', speaking:'尚未评估' },
  sources:{ listening:'', reading:'', writing:'', speaking:'' },
  weekday:'', weekend:'', focus:'', difficulty:'',
  stage:'', pass:'', milestone:'',
  weekly:{ listening:'', reading:'', writing:'', speaking:'' }
};

function routeEnsureState(){
  if(!DATA.route || typeof DATA.route !== 'object'){
    DATA.route = { current:null, draft:null, taskSources:[], syncRecords:[], version:0, updatedAt:0, lastSyncedRouteVersion:null, syncPending:null, migration:{ done:false, migratedAt:null, missing:[] } };
  }
  if(typeof DATA.route.draft !== 'object' || DATA.route.draft === null) DATA.route.draft = null;
  return DATA.route;
}
function routeFormDefault(){ return JSON.parse(JSON.stringify(ROUTE_FORM_DEFAULT)); }
function routeLoadForm(){
  var form = routeFormDefault();
  try{
    var raw = sessionStorage.getItem(ROUTE_SCORE_KEY);
    if(raw){
      var saved = JSON.parse(raw);
      if(saved && typeof saved === 'object') Object.keys(form).forEach(function(k){
        var v = saved[k];
        if(v == null) return;
        form[k] = (v && typeof v === 'object' && !Array.isArray(v)) ? Object.assign({}, v) : v;
      });
      if(Array.isArray(saved.selfTasks)) form.selfTasks = saved.selfTasks;
      if(Array.isArray(saved.stages)) form.stages = saved.stages;
    }
  }catch(e){}
  return form;
}
function routeSaveForm(form){
  try{ sessionStorage.setItem(ROUTE_SCORE_KEY, JSON.stringify(form)); }catch(e){}
}
function routeHtmlEsc(value){
  return String(value == null ? '' : value).replace(/[&<>"']/g, function(c){
    return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
  });
}
function routeScoreOptions(selected){
  var values = ['尚未评估','4.5','5.0','5.5','6.0','6.5','7.0','7.5','8.0'];
  return values.map(function(v){ return '<option' + (v === selected ? ' selected' : '') + '>' + v + '</option>'; }).join('');
}
function routeSourceOptions(selected){
  var values = [['','选择来源'], ['mock','模考记录'], ['exam','考试成绩'], ['writing','写作批改'], ['practice','口语练习'], ['ref','成绩换算'], ['manual','手动填写'], ['other','其他']];
  return values.map(function(p){ return '<option value="' + p[0] + '"' + (p[0] === selected ? ' selected' : '') + '>' + p[1] + '</option>'; }).join('');
}
function routeOverlayRoot(){ return document.getElementById('routeOverlay'); }
/* Unified disclaimer: the AI route is a reference, not a standard answer; when you have your own pace, your personal plan takes precedence.
   Shared by the start page, AI form page, preview page, and saved-route page to keep wording from drifting between pages. */
var ROUTE_AI_NOTE = 'AI 路线仅供参考，需结合自身基础与进度调整；已有稳定节奏时，优先沿用个人规划。';
var ROUTE_SELF_NOTE = '路线按个人节奏制定；AI 建议仅作补充，不作为执行标准。';
function routeAiNote(extraClass, selfRoute){
  var infoIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>';
  return '<p class="rt-ai-note' + (extraClass ? ' ' + extraClass : '') + '">' + infoIcon + '<span>' + (selfRoute ? ROUTE_SELF_NOTE : ROUTE_AI_NOTE) + '</span></p>';
}
function routeCloseOverlay(){
  var gate = document.getElementById('vipGateMask');
  if(gate) gate.remove();
  vipGateState = null;
  var root = routeOverlayRoot();
  if(!root) return;
  root.hidden = true;
  root.innerHTML = '';
}
/* Close entry: Esc on desktop/keyboard, swipe-down/back key on mobile; no top title bar inside the page anymore.
   The top bar (rt-top) has been removed: it duplicated the card's h2, and it only painted a white background within 760px, exposing grey on both sides. */
function bindRouteClose(root){
  if(!root) return;
  root.addEventListener('keydown', function(e){
    if(e.key === 'Escape' && !root.hidden){ e.preventDefault(); routeCloseOverlay(); }
  });
}
function routeShell(body, pageClass){
  var root = routeOverlayRoot();
  if(!root) return;
  var staleGate = document.getElementById('vipGateMask');
  if(staleGate) staleGate.remove();
  vipGateState = null;
  var routeTab = document.getElementById('ptabRoute');
  if(root.classList.contains('rt-inline-shell') && routeTab && !routeTab.classList.contains('active')){
    var tabs = document.querySelectorAll('#planTabs .pill-tab');
    tabs.forEach(function(tab){ var active = tab.dataset.ptab === 'route'; tab.classList.toggle('active', active); tab.setAttribute('aria-selected', active ? 'true' : 'false'); });
    ['today', 'week', 'route'].forEach(function(key){
      var panel = document.getElementById('ptab' + key.charAt(0).toUpperCase() + key.slice(1));
      if(panel){ panel.classList.toggle('active', key === 'route'); panel.hidden = key !== 'route'; }
    });
    var board = document.getElementById('plBoard');
    if(board) board.dataset.view = 'route';
    var title = document.getElementById('plViewTitle');
    var sub = document.getElementById('plViewSub');
    if(title) title.textContent = '路线';
    if(sub) sub.textContent = '规划阶段与每周时间。';
    try{ sessionStorage.setItem('hub_plan_ptab', 'route'); }catch(e){}
  }
  if(root.classList.contains('rt-inline-shell')){
    var host = document.getElementById('routeWorkspace');
    if(host && root.parentNode !== host) host.appendChild(root);
  }
  root.hidden = false;
  root.innerHTML = '<div class="rt-page' + (pageClass ? ' ' + pageClass : '') + '"><button type="button" class="rt-x" id="rtClose" aria-label="关闭">×</button>'
    + '<div class="rt-body">' + body + '</div></div>';
  var close = document.getElementById('rtClose');
  if(close) close.addEventListener('click', function(){
    if(root.classList.contains('rt-inline-shell') && typeof setPlanTab === 'function') setPlanTab('today');
    else routeCloseOverlay();
  });
  bindRouteClose(root);
}
function routeOpenStart(){
  var st = routeEnsureState();
  /* T-13: when old diagnostics exist and there is no current route/draft yet, provide a "Migrate existing diagnostics" entry; migration does not overwrite existing tasks or records. */
  var canMigrate = !!(DATA.settings && DATA.settings.diagnosis) && !st.current && !st.draft;
  var arrow = '<svg class="rt-opt-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  var migrate = canMigrate
    ? '<button type="button" class="rt-migrate" id="rtStartMigrate"><span><b>迁移已有诊断</b><em>沿用之前填过的目标与成绩</em></span>' + arrow + '</button>'
    : '';
  var aiCard = '<button type="button" class="rt-opt" id="rtStartAi">'
    + '<span class="rt-opt-head"><span class="rt-opt-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Z"/><path d="m18.5 15 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z"/></svg></span>'
    + '<span class="rt-opt-copy"><b>让 AI 帮我规划</b><span>按你的基础和可投入时间，生成分阶段路线。</span></span>' + arrow + '</span>'
    + '<span class="rt-opt-steps"><span><i>01</i>填写目标与当前成绩</span><span><i>02</i>设定考试日期与每周时间</span><span><i>03</i>生成阶段、任务与里程碑</span><span><i>04</i>预览确认后保存并同步</span></span>'
    + '<span class="rt-opt-foot">约 2 分钟 · 生成后可逐项修改</span></button>';
  var selfCard = '<button type="button" class="rt-opt" id="rtStartSelf">'
    + '<span class="rt-opt-head"><span class="rt-opt-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h5M8 17h3"/></svg></span>'
    + '<span class="rt-opt-copy"><b>自己制定路线</b><span>已有节奏就直接建，按自己的安排推进。</span></span>' + arrow + '</span>'
    + '<span class="rt-opt-steps"><span><i>01</i>填写目标与考试日期</span><span><i>02</i>设定阶段重点与达成标准</span><span><i>03</i>安排每周四科时间</span><span><i>04</i>确认任务并保存同步</span></span>'
    + '<span class="rt-opt-foot">完全按个人节奏 · 不受 AI 建议限制</span></button>';
  var railRows = [
    ['01','阶段划分','基础、强化、冲刺的时间边界'],
    ['02','每周重点','四科时间分配与当周目标'],
    ['03','里程碑','阶段验收标准与模考节点'],
    ['04','可随时调整','改目标、改时间都不影响历史记录'],
    ['05','任务同步','确认后写入本周，可逐条改动'],
    ['06','历史保留','换路线不会清空往日记录']
  ].map(function(r){ return '<li><i>' + r[0] + '</i><div><b>' + r[1] + '</b><span>' + r[2] + '</span></div></li>'; }).join('');
  var body = '<div class="rt-card rt-start" aria-label="规划路线">'
    + '<div class="rt-start-grid"><div class="rt-start-main">' + migrate + aiCard + selfCard + '</div>'
    + '<aside class="rt-start-rail" aria-label="规划说明"><div class="rt-rail-card"><h2>路线包含什么</h2><p>生成后会写入计划页，并同步到本周任务。</p><ul class="rt-rail-list">' + railRows + '</ul></div>'
    + routeAiNote() + '</aside></div></div>';
  routeShell(body, 'rt-page-start');
  var mig = document.getElementById('rtStartMigrate');
  if(mig) mig.addEventListener('click', async function(){
    if(!(await routeWriteAllowed())) return;
    routeMigrateDiag();
  });
  var ai = document.getElementById('rtStartAi');
  var self = document.getElementById('rtStartSelf');
  if(ai) ai.addEventListener('click', async function(){
    if(!(await routeWriteAllowed())) return;
    routeOpenForm('ai');
  });
  if(self) self.addEventListener('click', async function(){
    if(!(await routeWriteAllowed())) return;
    routeOpenEditor();
  });
}
/* Unified membership gate modal: overlays the current route with a blurred background; after closing, the original page remains as it was.
   kind='locked' non-member; kind='unknown' membership status couldn't be determined (don't falsely claim a payment is required). */
var vipGateState = null;
function routeVipGateClose(){
  var mask = document.getElementById('vipGateMask');
  if(mask) mask.remove();
  var prev = vipGateState && vipGateState.lastFocus;
  vipGateState = null;
  if(prev && prev.focus) prev.focus();
}
function routeOpenVipGate(kind){
  var root = routeOverlayRoot() || document.body;
  var old = document.getElementById('vipGateMask');
  if(old) old.remove();
  var unknown = kind === 'unknown';
  var lockIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';
  var infoIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>';
  var check = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 13 4 4L19 7"/></svg>';
  var perks = unknown ? '' :
    '<ul class="vip-gate-perks">'
      + '<li>' + check + '<span>按你的基础与可投入时间，生成分阶段路线</span></li>'
      + '<li>' + check + '<span>阶段重点、每周时间分配、里程碑一次给全</span></li>'
      + '<li>' + check + '<span>确认后写入计划页并同步本周，可随时逐项调整</span></li>'
      + '<li>' + check + '<span>改目标、改时间都不影响已完成的记录</span></li>'
    + '</ul>';
  var legacyLockedTitle = '路线功能需要会员';
  var actions = unknown
    ? '<div class="vip-gate-actions"><button type="button" class="vip-gate-btn primary" id="rtUnknownRecheck">重新检测</button>'
      + '<button type="button" class="vip-gate-btn" id="rtUnknownBack">返回</button></div>'
    : '<div class="vip-gate-actions"><a class="vip-gate-btn primary" href="vip.html" id="vipGateGo">查看会员</a>'
      + '<button type="button" class="vip-gate-btn" id="rtLockedBack">返回</button></div>';
  var mask = document.createElement('div');
  mask.className = 'vip-gate-mask';
  mask.id = 'vipGateMask';
  mask.innerHTML = '<div class="vip-gate-card rt-locked" role="dialog" aria-modal="true" aria-labelledby="vipGateTitle">'
    + '<button type="button" class="vip-gate-close" id="vipGateClose" aria-label="关闭">×</button>'
    + '<div class="vip-gate-badge">' + (unknown ? infoIcon : lockIcon) + (unknown ? '会员状态' : '会员功能') + '</div>'
    + '<h2 id="vipGateTitle">' + (unknown ? '暂时没查到会员状态' : legacyLockedTitle) + '</h2>'
    + '<p class="vip-gate-desc">' + (unknown
        ? '网络没连上，没法确认你的会员状态。稍等几秒会自动重试；也可以手动重新检测。'
        : '已有路线仍可查看。新建、自建、生成、编辑和同步需要有效会员。') + '</p>'
    + perks + actions + '</div>';
  vipGateState = { lastFocus: document.activeElement };
  root.appendChild(mask);
  var close = document.getElementById('vipGateClose');
  if(close) close.focus();
  var back = document.getElementById(unknown ? 'rtUnknownBack' : 'rtLockedBack');
  if(back) back.addEventListener('click', routeVipGateClose);
  if(close) close.addEventListener('click', routeVipGateClose);
  mask.addEventListener('click', function(e){ if(e.target === mask) routeVipGateClose(); });
  mask.addEventListener('keydown', function(e){
    if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); routeVipGateClose(); return; }
    if(e.key !== 'Tab') return;
    var focusables = Array.prototype.slice.call(mask.querySelectorAll('button,a[href]'));
    if(!focusables.length) return;
    var first = focusables[0], last = focusables[focusables.length - 1];
    if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
    else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
  });
  var recheck = document.getElementById('rtUnknownRecheck');
  if(recheck) recheck.addEventListener('click', async function(){
    recheck.disabled = true;
    recheck.textContent = '检测中…';
    routeVipRetryTries = 0;
    var g = await routeWriteGate();
    recheck.disabled = false;
    recheck.textContent = '重新检测';
    if(g === 'ok'){ routeVipGateClose(); }                 // Membership: close the explanation and return to the original page to try again
    else if(g === 'lock'){ routeOpenVipGate('locked'); }    // Confirmed non-member: switch to the normal permission explanation
    else { routeScheduleVipRecheck(); toast('还没查到，稍等会自动再试'); }
  });
}
function routeOpenLocked(){ routeOpenVipGate('locked'); }
/* T-14: honest explanation for unknown permission (query failed/timed out). Don't falsely claim payment is required; offer a "Re-check" way out, with an automatic retry already scheduled. */
function routeOpenVipUnknown(){ routeOpenVipGate('unknown'); }
function routeCaptureForm(){
  var form = routeFormDefault();
  var el = function(id){ return document.getElementById(id); };
  var setText = function(key, id){ var node = el(id); if(node) form[key] = node.value; };
  setText('examDate', 'rtExamDate');
  setText('targetOverall', 'rtTargetOverall');
  setText('weekday', 'rtWeekday');
  setText('weekend', 'rtWeekend');
  setText('focus', 'rtFocus');
  setText('difficulty', 'rtDifficulty');
  ROUTE_SUBJECTS.forEach(function(pair){
    var target = el('rtTarget_' + pair[0]), score = el('rtScore_' + pair[0]), source = el('rtSource_' + pair[0]);
    if(target) form.targets[pair[0]] = target.value;
    if(score) form.scores[pair[0]] = score.value;
    if(source) form.sources[pair[0]] = source.value;
  });
  return form;
}
function routeOpenForm(source){
  var form = routeLoadForm();
  form.source = source === 'self' ? 'self' : 'ai';
  var rows = ROUTE_SUBJECTS.map(function(pair){
    var key = pair[0], label = pair[1];
    return '<div class="rt-score"><b>' + label + '</b><select id="rtScore_' + key + '" aria-label="' + label + '当前成绩">' + routeScoreOptions(form.scores[key]) + '</select><select id="rtSource_' + key + '" aria-label="' + label + '成绩来源">' + routeSourceOptions(form.sources[key]) + '</select></div>';
  }).join('');
  var targets = ROUTE_SUBJECTS.map(function(pair){
    var key = pair[0];
    return '<label>' + pair[1] + '目标<select id="rtTarget_' + key + '">' + routeScoreOptions(form.targets[key]).replace('尚未评估', '') + '</select></label>';
  }).join('');
  var isSelf = form.source === 'self';
  var body = '<div class="rt-card"><div class="rt-form">'
    + '<section class="rt-section"><h3>目标</h3><div class="rt-fields"><label>目标总分<select id="rtTargetOverall"><option>6.0</option><option>6.5</option><option>7.0</option><option>7.5</option></select></label><label>考试日期<input type="date" id="rtExamDate"></label></div>' + (isSelf ? '' : '<div class="rt-fields four" style="margin-top:12px">' + targets + '</div>') + '</section>'
    + (isSelf ? '' : '<section class="rt-section"><h3>现状</h3>' + rows + '</section>')
    + '<section class="rt-section rt-span"><h3>时间</h3><div class="rt-fields four"><label>工作日每天<input type="number" id="rtWeekday" min="0" max="12" step="0.5" inputmode="decimal"></label><label>周末每天<input type="number" id="rtWeekend" min="0" max="12" step="0.5" inputmode="decimal"></label><label>希望侧重<input type="text" id="rtFocus"></label><label>实际困难<input type="text" id="rtDifficulty"></label></div></section>'
    + '</div><div class="rt-actions">' + (isSelf ? '' : '<button type="button" class="rt-btn" id="rtBackStart">返回</button>') + '<button type="button" class="rt-btn primary" id="rtContinue">' + (isSelf ? '保存路线' : '生成参考路线') + '</button></div>'
    + routeAiNote('plain', isSelf)
    + '<p class="rt-note" id="rtFormStatus">内容会保留在本机，返回或刷新后继续。</p></div>';
  routeShell(body);
  document.getElementById('rtTargetOverall').value = form.targetOverall;
  document.getElementById('rtExamDate').value = form.examDate;
  document.getElementById('rtWeekday').value = form.weekday;
  document.getElementById('rtWeekend').value = form.weekend;
  document.getElementById('rtFocus').value = form.focus;
  document.getElementById('rtDifficulty').value = form.difficulty;
  var back = document.getElementById('rtBackStart');
  if(back) back.addEventListener('click', routeOpenStart);
  var cont = document.getElementById('rtContinue');
  if(cont) cont.addEventListener('click', function(){
    var next = routeCaptureForm();
    routeSaveForm(next);
    if(isSelf){
      var status = document.getElementById('rtFormStatus');
      if(status) status.textContent = '填写已留在本机；路线保存将在下一步接入。';
    } else {
      routeGenAiRoute(next, cont);
    }
  });
  ['rtTargetOverall','rtExamDate','rtWeekday','rtWeekend','rtFocus','rtDifficulty'].forEach(function(id){
    var node = document.getElementById(id);
    if(node) node.addEventListener('input', function(){ routeSaveForm(routeCaptureForm()); });
  });
  ROUTE_SUBJECTS.forEach(function(pair){
    ['rtTarget_','rtScore_','rtSource_'].forEach(function(prefix){
      var node = document.getElementById(prefix + pair[0]);
      if(node) node.addEventListener('change', function(){ routeSaveForm(routeCaptureForm()); });
    });
  });
}
var routeSelfState = null;
var ROUTE_SELF_STAGES = [
  { name:'基础', focus:'补词汇语法', standard:'基础题达标' },
  { name:'强化', focus:'弱项专项练', standard:'限时练习达标' },
  { name:'冲刺', focus:'模考与复盘', standard:'模考稳定达标' }
];
function routeSelfNumber(value, min, max){
  var n = Number(value);
  return isFinite(n) && n >= min && n <= max ? n : null;
}
function routeSelfBand(value){ return routeSelfNumber(value, 4, 9); }
function routeSelfMinutes(value){ return routeSelfNumber(value, 5, 480); }
function routeSelfSeed(form){
  var targets = (DATA.settings && DATA.settings.targets) || {};
  var seeded = form || routeFormDefault();
  var selfTasks = Array.isArray(seeded.selfTasks) ? seeded.selfTasks : null;
  seeded.source = 'self';
  seeded.targetOverall = targets.overall ? String(targets.overall) : (seeded.targetOverall || '');
  seeded.examDate = (DATA.settings && DATA.settings.examDate) || seeded.examDate || '';
  seeded.targets = seeded.targets || {};
  ROUTE_SUBJECTS.forEach(function(pair){
    if(targets[pair[0]] != null) seeded.targets[pair[0]] = String(targets[pair[0]]);
  });
  if(!Array.isArray(seeded.stages) || !seeded.stages.length) seeded.stages = JSON.parse(JSON.stringify(ROUTE_SELF_STAGES));
  seeded.weekly = seeded.weekly || {};
  if(selfTasks) seeded.selfTasks = selfTasks;
  else delete seeded.selfTasks;
  return seeded;
}
function routeSelfGoalHtml(){
  var form = routeSelfState.form;
  return '<div class="rt-self-section"><h3>目标</h3><div class="rt-fields"><label>目标总分<input id="rtSelfTarget" type="number" min="4" max="9" step="0.5" inputmode="decimal" value="' + routeHtmlEsc(form.targetOverall) + '"></label><label>考试日期<input id="rtSelfDate" type="date" value="' + routeHtmlEsc(form.examDate) + '"></label></div>'
    + '<div class="rt-self-subscores"><h3>四科目标小分</h3><div class="rt-fields four">' + ROUTE_SUBJECTS.map(function(pair){
      return '<label>' + pair[1] + '<input type="number" min="4" max="9" step="0.5" inputmode="decimal" data-self-target="' + pair[0] + '" value="' + routeHtmlEsc(form.targets[pair[0]]) + '"></label>';
    }).join('') + '</div><p class="rt-note">与设置页的目标和考试日期同步。</p></div></div>';
}
function routeSelfStagesHtml(){
  return '<div class="rt-self-stage-list">' + routeSelfState.form.stages.map(function(stage, i){
    return '<section class="rt-self-stage"><div class="rt-self-stage-top"><span>' + String(i + 1).padStart(2, '0') + '</span><input aria-label="阶段名称" maxlength="16" data-self-stage="' + i + '" data-field="name" value="' + routeHtmlEsc(stage.name) + '"><button type="button" class="rt-self-icon" data-self-remove-stage="' + i + '" aria-label="删除阶段">×</button></div><label>阶段重点<input maxlength="120" data-self-stage="' + i + '" data-field="focus" placeholder="如：补词汇语法" value="' + routeHtmlEsc(stage.focus) + '"></label><label>达成标准<input maxlength="120" data-self-stage="' + i + '" data-field="standard" placeholder="如：基础题达标" value="' + routeHtmlEsc(stage.standard) + '"></label></section>';
  }).join('') + '</div><button type="button" class="rt-btn rt-self-add" id="rtSelfAddStage">＋ 添加阶段</button>';
}
function routeSelfWeeklyHtml(){
  var form = routeSelfState.form;
  return '<div class="rt-self-section"><h3>每周四科时间</h3><div class="rt-fields four">' + ROUTE_SUBJECTS.map(function(pair){
    return '<label>' + pair[1] + '<input type="number" min="0" max="40" step="0.5" inputmode="decimal" data-self-weekly="' + pair[0] + '" value="' + routeHtmlEsc(form.weekly[pair[0]]) + '"></label>';
  }).join('') + '</div></div><div class="rt-self-section rt-self-capacity"><h3>每天可投入</h3><div class="rt-fields"><label>工作日每天<input id="rtSelfWeekday" type="number" min="0" max="12" step="0.5" inputmode="decimal" value="' + routeHtmlEsc(form.weekday) + '"></label><label>周末每天<input id="rtSelfWeekend" type="number" min="0" max="12" step="0.5" inputmode="decimal" value="' + routeHtmlEsc(form.weekend) + '"></label></div></div>';
}
function routeSelfTasksHtml(){
  var days = routeSelfState.form.selfTasks || [];
  var active = days[routeSelfState.activeDay] || days[0];
  if(!active) return '<p class="rt-empty">按当前每日可投入时间，未来 7 天没有生成任务。可返回上一步增加时间。</p>';
  var total = active.tasks.reduce(function(sum, task){ return sum + (Number(task.min) || 0); }, 0);
  return '<div class="rt-self-days" role="tablist" aria-label="未来 7 天">' + days.map(function(day, i){
    var date = new Date(day.day + 'T12:00:00');
    return '<button type="button" role="tab" aria-selected="' + (i === routeSelfState.activeDay) + '" class="rt-self-day' + (i === routeSelfState.activeDay ? ' active' : '') + '" data-self-day="' + i + '"><b>' + (date.getMonth() + 1) + '/' + date.getDate() + '</b>' + (i === 0 ? '今天' : ['周日','周一','周二','周三','周四','周五','周六'][date.getDay()]) + '</button>';
  }).join('') + '</div><div class="rt-self-day-head"><h3>' + active.day + (routeSelfState.activeDay === 0 ? ' · 今天' : '') + '</h3><span>' + active.tasks.length + ' 项 · ' + total + ' 分钟</span></div>'
    + '<div class="rt-self-task-list">' + active.tasks.map(function(task, i){
      return '<div class="rt-self-task"><input aria-label="任务内容" data-self-task="' + i + '" data-field="text" value="' + routeHtmlEsc(task.text) + '"><label class="rt-self-duration"><input aria-label="任务分钟数" type="number" min="5" max="480" step="5" data-self-task="' + i + '" data-field="min" value="' + routeHtmlEsc(task.min) + '">分</label><select aria-label="任务科目" data-self-task="' + i + '" data-field="subject">' + ROUTE_SUBJECTS.map(function(pair){ return '<option value="' + pair[0] + '"' + (task.subject === pair[0] ? ' selected' : '') + '>' + pair[1] + '</option>'; }).join('') + '</select><button type="button" class="rt-self-icon" data-self-remove-task="' + i + '" aria-label="删除任务">×</button></div>';
    }).join('') + '</div><button type="button" class="rt-btn rt-self-add" id="rtSelfAddTask">＋ 添加当天任务</button>';
}
function routeSelfSummaryHtml(){
  var form = routeSelfState.form;
  var tasks = form.selfTasks || [];
  var count = tasks.reduce(function(sum, day){ return sum + day.tasks.length; }, 0);
  var minutes = tasks.reduce(function(sum, day){ return sum + day.tasks.reduce(function(n, task){ return n + (Number(task.min) || 0); }, 0); }, 0);
  var total = ROUTE_SUBJECTS.reduce(function(sum, pair){ return sum + (Number(form.weekly[pair[0]]) || 0); }, 0);
  return '<aside class="rt-self-summary" aria-label="路线摘要"><h3>路线概要</h3><div class="rt-kv"><span>目标总分</span><strong>' + routeHtmlEsc(form.targetOverall || '未填写') + (form.targetOverall ? ' 分' : '') + '</strong></div><div class="rt-self-summary-scores">' + ROUTE_SUBJECTS.map(function(pair){ return '<span>' + pair[1] + '<b>' + routeHtmlEsc(form.targets[pair[0]] || '—') + '</b></span>'; }).join('') + '</div><div class="rt-kv"><span>考试日期</span><strong>' + routeHtmlEsc(form.examDate || '未填写') + '</strong></div><div class="rt-kv"><span>当前阶段</span><strong>' + routeHtmlEsc(form.stages[0] ? form.stages[0].name : '暂无阶段') + '</strong></div><section><h3>阶段安排</h3>' + form.stages.map(function(stage){ return '<div class="rt-self-summary-stage"><b>' + routeHtmlEsc(stage.name || '未命名') + '</b><span>' + routeHtmlEsc(stage.focus || '未填写重点') + '</span></div>'; }).join('') + '</section><section><h3>每周分配</h3>' + ROUTE_SUBJECTS.map(function(pair){ return '<div class="rt-kv"><span>' + pair[1] + '</span><strong>' + (Number(form.weekly[pair[0]]) || 0) + 'h</strong></div>'; }).join('') + '<div class="rt-kv"><span>四科合计</span><strong>' + total + ' 小时 / 周</strong></div><div class="rt-kv"><span>每日可投入</span><strong>工作日 ' + (Number(form.weekday) || 0) + 'h · 周末 ' + (Number(form.weekend) || 0) + 'h</strong></div></section>' + (routeSelfState.step === 3 ? '<div class="rt-kv"><span>未来 7 天</span><strong>' + count + ' 项 · ' + minutes + ' 分钟</strong></div>' : '') + '<p class="rt-self-save-note">保存后自动同步到今天和本周，已完成或手动改过的任务保持不变。</p>' + routeAiNote('plain', true) + '</aside>';
}
function routeSelfRefreshSummary(){
  var current = document.querySelector('.rt-self-summary');
  if(current) current.outerHTML = routeSelfSummaryHtml();
}
function routeSelfCapture(){
  var form = routeSelfState && routeSelfState.form;
  if(!form) return;
  var value = function(id){ var node = document.getElementById(id); return node ? node.value : null; };
  if(routeSelfState.step === 0){
    form.targetOverall = value('rtSelfTarget') || '';
    form.examDate = value('rtSelfDate') || '';
    ROUTE_SUBJECTS.forEach(function(pair){ var node = document.querySelector('[data-self-target="' + pair[0] + '"]'); if(node) form.targets[pair[0]] = node.value; });
  }else if(routeSelfState.step === 1){
    document.querySelectorAll('[data-self-stage]').forEach(function(node){ form.stages[Number(node.dataset.selfStage)][node.dataset.field] = node.value; });
  }else if(routeSelfState.step === 2){
    ROUTE_SUBJECTS.forEach(function(pair){ var node = document.querySelector('[data-self-weekly="' + pair[0] + '"]'); if(node) form.weekly[pair[0]] = node.value; });
    form.weekday = value('rtSelfWeekday') || '';
    form.weekend = value('rtSelfWeekend') || '';
  }else if(routeSelfState.step === 3){
    if(!Array.isArray(form.selfTasks) || !form.selfTasks.length) return;
    var tasks = form.selfTasks[routeSelfState.activeDay].tasks;
    document.querySelectorAll('[data-self-task]').forEach(function(node){ tasks[Number(node.dataset.selfTask)][node.dataset.field] = node.value; });
  }
}
function routeSelfRender(){
  var titles = ['自己制定路线','安排备考阶段','确定每周节奏','调整每日任务'];
  var next = ['下一步：安排阶段','下一步：每周节奏','生成未来 7 天任务','保存并同步路线'];
  var html = '<div class="rt-self-wizard"><ol class="rt-self-steps">' + ['目标|分数与日期','阶段|重点与标准','节奏|每周时间','任务|未来 7 天'].map(function(text, i){
    var parts = text.split('|');
    return '<li><button type="button" class="rt-self-step' + (i === routeSelfState.step ? ' active' : '') + '" data-self-step="' + i + '"' + (i > routeSelfState.maxStep ? ' disabled' : '') + '><span>' + String(i + 1).padStart(2, '0') + '</span><b>' + parts[0] + '</b><small>' + parts[1] + '</small></button></li>';
  }).join('') + '</ol><section class="rt-self-editor"><header><h2>' + titles[routeSelfState.step] + '</h2></header><div class="rt-self-form">' + [routeSelfGoalHtml,routeSelfStagesHtml,routeSelfWeeklyHtml,routeSelfTasksHtml][routeSelfState.step]() + '</div><p class="rt-note rt-self-status" id="rtSelfStatus" role="status"></p><footer><button type="button" class="rt-btn" id="rtSelfBack">' + (routeSelfState.step === 0 ? '返回' : '上一步') + '</button><button type="button" class="rt-btn primary" id="rtSelfContinue">' + next[routeSelfState.step] + '</button></footer></section>' + routeSelfSummaryHtml() + '</div>';
  routeShell(html, 'rt-page-self');
}
function routeSelfValidate(step){
  var form = routeSelfState.form;
  if(step === 0){
    if(!form.examDate || !routeSelfBand(form.targetOverall) || ROUTE_SUBJECTS.some(function(pair){ return !routeSelfBand(form.targets[pair[0]]); })){
      return '请填写目标总分、四科小分和考试日期，分数为 4–9。';
    }
  }else if(step === 1){
    if(!form.stages.length || form.stages.some(function(stage){ return !stage.name.trim() || !stage.focus.trim() || !stage.standard.trim(); })) return '请填全每个阶段的名称、重点和达成标准。';
  }else if(step === 2){
    if(ROUTE_SUBJECTS.some(function(pair){ return routeSelfNumber(form.weekly[pair[0]], 0, 40) == null; }) || !routeSelfNumber(form.weekday, 0, 12) || !routeSelfNumber(form.weekend, 0, 12)) return '每周时间为 0–40 小时，每天可投入需大于 0 且不超过 12 小时。';
    if(!ROUTE_SUBJECTS.some(function(pair){ return Number(form.weekly[pair[0]]) > 0; })) return '请先安排至少一科的每周时间。';
  }else{
    var invalid = (form.selfTasks || []).some(function(day){ return day.tasks.some(function(task){ return !task.text.trim() || !routeSelfMinutes(task.min); }); });
    if(invalid) return '请填全任务内容，时长为 5–480 分钟。';
  }
  return '';
}
function routeSelfGenerateTasks(){
  var candidate = routeBuildSelfRoute(routeSelfState.form);
  candidate.selfTasks = null;
  var days = {};
  var generatedDays = routeSyncRange(candidate);
  candidate.selfTasks = null;
  routeSyncSuggestedTasks(candidate).forEach(function(task){
    var day = days[task.day] || (days[task.day] = { day:task.day, tasks:[] });
    if(day) day.tasks.push({ id:'self_' + uid(), subject:task.subject, text:task.text, min:Math.round(task.hours * 60), hours:task.hours });
  });
  candidate.selfTasks = generatedDays.map(function(day){ return days[day.key] || { day:day.key, tasks:[] }; });
  routeSelfState.form.selfTasks = candidate.selfTasks;
}
function routeSelfSyncSettings(form){
  DATA.settings = DATA.settings || {};
  var targets = DATA.settings.targets = DATA.settings.targets || {};
  var timestamps = DATA.settings._fieldTs = DATA.settings._fieldTs || {};
  var now = Date.now();
  targets.overall = Number(form.targetOverall);
  DATA.settings.examDate = form.examDate;
  DATA.settings.examDates = [];
  timestamps.targets = now;
  timestamps.examDate = now;
  timestamps.examDates = now;
  ROUTE_SUBJECTS.forEach(function(pair){ targets[pair[0]] = Number(form.targets[pair[0]]); });
  if(typeof populateSettingsForm === 'function') populateSettingsForm();
}
function routeSelfSave(){
  var candidate = routeBuildSelfRoute(routeSelfState.form);
  var st = routeEnsureState();
  var savedAt = Date.now();
  candidate.version = (Number(st.version) || 0) + 1;
  candidate.savedAt = savedAt;
  candidate._ts = savedAt;
  if(!routeDoSync(candidate, routeSyncScope(candidate))) return false;
  var previous = st.current;
  st.current = candidate;
  st.version = candidate.version;
  st.updatedAt = savedAt;
  st.draft = null;
  routeSelfSyncSettings(routeSelfState.form);
  routeSelfState = null;
  routeSaveForm(routeSelfSeed());
  hubSave();
  routeOpenRoute();
  toast(previous ? '路线已更新，并同步到今天和本周' : '路线已保存，并同步到今天和本周');
  return true;
}
function routeOpenEditor(){
  if(!routeSelfState) routeSelfState = { form:routeSelfSeed(routeLoadForm()), step:0, maxStep:Array.isArray(routeLoadForm().selfTasks) ? 3 : 0, activeDay:0 };
  if(routeSelfState.step === 3 && !Array.isArray(routeSelfState.form.selfTasks)) routeSelfGenerateTasks();
  routeSelfRender();
}
document.addEventListener('input', function(e){
  if(!routeSelfState) return;
  var node = e.target;
  var form = routeSelfState.form;
  if(node.id === 'rtSelfTarget') form.targetOverall = node.value;
  if(node.id === 'rtSelfDate') form.examDate = node.value;
  if(node.id === 'rtSelfWeekday') form.weekday = node.value;
  if(node.id === 'rtSelfWeekend') form.weekend = node.value;
  if(node.dataset.selfTarget) form.targets[node.dataset.selfTarget] = node.value;
  if(node.dataset.selfWeekly) form.weekly[node.dataset.selfWeekly] = node.value;
  if(node.dataset.selfStage != null) form.stages[Number(node.dataset.selfStage)][node.dataset.field] = node.value;
  if(node.dataset.selfTask != null) form.selfTasks[routeSelfState.activeDay].tasks[Number(node.dataset.selfTask)][node.dataset.field] = node.value;
  routeSaveForm(form);
  routeSelfRefreshSummary();
});
document.addEventListener('click', async function(e){
  if(!routeSelfState) return;
  var step = e.target.closest('[data-self-step]');
  if(step && !step.disabled){
    routeSelfCapture();
    routeSelfState.step = Number(step.dataset.selfStep);
    routeSelfRender();
    return;
  }
  var day = e.target.closest('[data-self-day]');
  if(day){ routeSelfCapture(); routeSelfState.activeDay = Number(day.dataset.selfDay); routeSelfRender(); return; }
  var removeStage = e.target.closest('[data-self-remove-stage]');
  if(removeStage){ routeSelfCapture(); routeSelfState.form.stages.splice(Number(removeStage.dataset.selfRemoveStage), 1); routeSelfRender(); return; }
  if(e.target.closest('#rtSelfAddStage')){ routeSelfCapture(); routeSelfState.form.stages.push({name:'新阶段',focus:'',standard:''}); routeSelfRender(); return; }
  var removeTask = e.target.closest('[data-self-remove-task]');
  if(removeTask){ routeSelfCapture(); routeSelfState.form.selfTasks[routeSelfState.activeDay].tasks.splice(Number(removeTask.dataset.selfRemoveTask), 1); routeSelfRender(); return; }
  if(e.target.closest('#rtSelfAddTask')){ routeSelfCapture(); routeSelfState.form.selfTasks[routeSelfState.activeDay].tasks.push({id:'self_' + uid(),subject:'listening',text:'',min:30,hours:0.5}); routeSelfRender(); return; }
  if(e.target.closest('#rtSelfBack')){
    routeSelfCapture();
    if(routeSelfState.step === 0){ routeSaveForm(routeSelfState.form); routeSelfState = null; routeOpenStart(); }
    else { routeSelfState.step--; routeSelfRender(); }
    return;
  }
  if(e.target.closest('#rtSelfContinue')){
    routeSelfCapture();
    var error = routeSelfValidate(routeSelfState.step);
    if(error){ document.getElementById('rtSelfStatus').textContent = error; return; }
    routeSaveForm(routeSelfState.form);
    if(routeSelfState.step < 3){
      routeSelfState.step++;
      routeSelfState.maxStep = Math.max(routeSelfState.maxStep, routeSelfState.step);
      if(routeSelfState.step === 3) routeSelfGenerateTasks();
      routeSelfRender();
      return;
    }
    var button = e.target.closest('#rtSelfContinue');
    button.disabled = true;
    try{ if(await routeWriteAllowed()) routeSelfSave(); }
    finally{ if(document.contains(button)) button.disabled = false; }
  }
});
/* ---------- T-07: AI route results and preview ----------
   AI results are first written to DATA.route.draft as a preview draft; before saving, current is not overwritten and this week's tasks are untouched.
   Validation iron rules: never fill in default dates, scores, or durations; without an exam date, don't trust specific dates; reject the entire result if incomplete. */
function routeNum(v){
  var n = parseFloat(v);
  return (isFinite(n) && n > 0) ? n : null;
}
/* ---------- T-10: Edit and regenerate ----------
   Both edit/regenerate produce a new candidate on a "copy", which first enters a new-route preview (with comparison); only after confirmation does it replace the current route;
   cancelling just closes the preview — the current route, this week's tasks, and sync records all remain untouched. */
function routeWeekSum(route){
  return ROUTE_SUBJECTS.reduce(function(a, pair){
    var v = (route.weekly && route.weekly[pair[0]]) != null ? Number(route.weekly[pair[0]]) : 0;
    return a + (isFinite(v) ? v : 0);
  }, 0);
}
/* Backfill a saved route into the draft form (the input for editing an AI route / regenerating). */
function routeSeedFormFromRoute(route){
  var form = routeFormDefault();
  form.source = 'ai';
  var t = route.target || {};
  form.examDate = t.examDate || '';
  form.targetOverall = (t.overall != null) ? String(t.overall) : '6.5';
  ROUTE_SUBJECTS.forEach(function(pair){
    var key = pair[0];
    form.targets[key] = (t[key] != null) ? String(t[key]) : '6.0';
    var a = (route.assessment && route.assessment[key]) || {};
    form.scores[key] = (a.score != null) ? String(a.score) : '尚未评估';
    form.sources[key] = a.source || '';
  });
  var cap = route.capacity || {};
  form.weekday = (cap.weekdayHours != null) ? String(cap.weekdayHours) : '';
  form.weekend = (cap.weekendHours != null) ? String(cap.weekendHours) : '';
  var notes = route.notes || {};
  form.focus = notes.focus || '';
  form.difficulty = notes.difficulty || '';
  routeSaveForm(form);
  return form;
}
/* Backfill a saved route into the manual-builder editor draft (editing a route you created yourself). */
function routeSeedEditorFromRoute(route){
  var form = routeLoadForm();
  form.selfTasks = JSON.parse(JSON.stringify(route.selfTasks || []));
  routeSelfState = null;
  form.source = 'self';
  var t = route.target || {};
  form.targetOverall = (t.overall != null) ? String(t.overall) : '6.5';
  form.examDate = t.examDate || '';
  form.stages = (route.stages || []).map(function(stage){ return { name:stage.name || '', focus:stage.focus || '', standard:stage.standard || '' }; });
  ROUTE_SUBJECTS.forEach(function(pair){
    form.targets[pair[0]] = (t[pair[0]] != null) ? String(t[pair[0]]) : '';
    form.weekly[pair[0]] = (route.weekly && route.weekly[pair[0]] != null) ? String(route.weekly[pair[0]]) : '';
  });
  var cap = route.capacity || {};
  form.weekday = cap.weekdayHours != null ? String(cap.weekdayHours) : '';
  form.weekend = cap.weekendHours != null ? String(cap.weekendHours) : '';
  routeSaveForm(form);
  return form;
}
/* Self-built editor draft → route candidate (source:'self'). */
function routeBuildSelfRoute(form){
  var weekly = {};
  ROUTE_SUBJECTS.forEach(function(pair){
    var value = form.weekly && form.weekly[pair[0]];
    weekly[pair[0]] = value === '' || value == null ? 0 : routeNum(value);
  });
  var allocation = {};
  ROUTE_SUBJECTS.forEach(function(pair){ allocation[pair[0]] = weekly[pair[0]]; });
  var stages = (form.stages || []).map(function(stage){ return { name:stage.name, start:'', end:'', focus:stage.focus, allocation:allocation, standard:stage.standard }; });
  var target = { overall:routeNum(form.targetOverall), listening:routeNum(form.targets.listening), reading:routeNum(form.targets.reading), writing:routeNum(form.targets.writing), speaking:routeNum(form.targets.speaking), examDate:form.examDate || null };
  var assessment = {};
  ROUTE_SUBJECTS.forEach(function(pair){ assessment[pair[0]] = { score:null, source:null }; });
  return {
    id:(DATA.route && DATA.route.current && DATA.route.current.source === 'self') ? DATA.route.current.id : 'rt_' + uid(), version:(DATA.route && DATA.route.version) || 0, source:'self',
    savedAt:0, _ts:Date.now(), target:target, assessment:assessment,
    capacity:{ weekdayHours:routeNum(form.weekday), weekendHours:routeNum(form.weekend), slots:[] },
    weekly:weekly, stages:stages, milestones:[],
    selfTasks:Array.isArray(form.selfTasks) ? JSON.parse(JSON.stringify(form.selfTasks)) : null,
    notes:{ focus:'', difficulty:'' }
  };
}
/* T-14: three-state membership query (same source and semantics as the start page, writing page, and diagnosis page).
   Returns true (member) / false (non-member) / null (permission unknown — query failed or timed out; never equivalent to non-member). */
async function routeVipCheck(){
  try{ return await authVipCheck(); }catch(e){ return null; }
}
/* T-14: write-operation gate. Returns 'ok' (member, allowed) / 'lock' (non-member, show permission explanation) / 'unknown' (permission unknown;
   temporarily locked with automatic re-check for self-healing — never falsely claiming a subscription is needed, and never letting it through — avoiding a network blip misjudging a real member as non-member and creating a fake permission state,
   or letting a non-member slip through a write operation on unknown status. Same source and semantics as writing.js / the diagnosis page. */
var routeVipRetryTries = 0;
function routeScheduleVipRecheck(){
  if(routeVipRetryTries >= 3) return;
  routeVipRetryTries++;
  setTimeout(async function(){
    try{ await authVipCheck(true); }catch(e){}   // Direct query refreshes the cache; the next operation reads the latest value — self-healing
  }, 3000);
}
async function routeWriteGate(){
  var v = await routeVipCheck();
  if(v === true) return 'ok';
  if(v === false) return 'lock';
  routeScheduleVipRecheck();
  return 'unknown';
}
/* Unified entry for write operations: members pass and return true; non-members see the permission explanation; unknown status shows the "couldn't check" explanation and schedules a re-check; both return false. */
async function routeWriteAllowed(){
  var g = await routeWriteGate();
  if(g === 'ok') return true;
  if(g === 'lock'){ routeOpenLocked(); return false; }
  routeOpenVipUnknown();
  return false;
}
/* Assemble the routeplan prompt: plan only the route itself (phases / weekly allocation / milestones), no daily tasks. */
function routePlanMessages(form){
  var payload = {
    examDate: form.examDate || '',
    targetOverall: form.targetOverall || '',
    targets: form.targets || {},
    scores: form.scores || {},
    weekday: form.weekday || '',
    weekend: form.weekend || '',
    focus: form.focus || '',
    difficulty: form.difficulty || ''
  };
  var sys = '你是一位雅思备考规划老师。根据考生填写的信息，规划一条从当前情况到目标分数的学习路线。'
    + '只输出一个 JSON 对象，不要任何解释、注释或多余文字。JSON 字段如下：\n'
    + '{\n'
    + '  "weekly": { "listening": 数字, "reading": 数字, "writing": 数字, "speaking": 数字 },\n'
    + '  "stages": [ { "name": "阶段名", "start": "YYYY-MM-DD或空", "end": "YYYY-MM-DD或空", "focus": "阶段重点", "allocation": { "listening": 数字, "reading": 数字, "writing": 数字, "speaking": 数字 }, "standard": "达成标准" } ],\n'
    + '  "milestones": [ { "name": "里程碑", "due": "YYYY-MM-DD或空", "note": "说明或空" } ]\n'
    + '}\n'
    + '硬性规则：\n'
    + '- 每周时长合计不能超过考生可投入时间（工作日每天小时数×5 + 周末每天小时数×2）。超出视为不合理，整份会被拒绝。\n'
    + '- 考生没填考试日期时，阶段 start/end 与里程碑 due 一律留空，用「起步/强化/冲刺」等弹性阶段名，绝不编造日期或倒计时。\n'
    + '- 考生成绩为「尚未评估」时，不要编造当前分数，路线侧重评估任务与基础建议。\n'
    + '- 阶段 allocation 四科之和不超过该阶段可投入时间；无法精确分配时在 standard 里说明，不硬塞数字。\n'
    + '- 只规划路线本身（阶段、每周分配、里程碑），不要输出每日任务清单。';
  return [
    { role:'system', content:sys },
    { role:'user', content:'请按约定的 JSON 格式为下面这位考生规划路线：\n' + JSON.stringify(payload) }
  ];
}
/* AI JSON → previewable draft route. Any non-compliance returns null for the whole thing (callers don't trust it, don't persist it). */
function routeApplyAi(json, form){
  if(!json || typeof json !== 'object' || Array.isArray(json)) return null;
  if(!Array.isArray(json.stages) || !json.stages.length) return null;

  var examDate = form.examDate || '';
  var weekday = routeNum(form.weekday);
  var weekend = routeNum(form.weekend);
  var capTotal = (weekday || 0) * 5 + (weekend || 0) * 2;

  /* Weekly duration: trust the AI, but the total must not exceed the user's available time (if the AI gives unreasonable durations, reject the whole thing) */
  var weekly = {};
  ROUTE_SUBJECTS.forEach(function(pair){
    weekly[pair[0]] = routeNum(json.weekly && json.weekly[pair[0]]);
  });
  if(capTotal > 0){
    var sum = ROUTE_SUBJECTS.reduce(function(a, pair){ return a + (weekly[pair[0]] || 0); }, 0);
    if(sum > capTotal + 0.01) return null;
  }

  /* Phases: filter out entries without a name; when there's no exam date, don't trust specific dates (avoid fabricating a countdown) */
  var stages = [];
  json.stages.forEach(function(st){
    if(!st || typeof st !== 'object') return;
    var name = String(st.name == null ? '' : st.name).trim();
    if(!name) return;
    var stage = {
      name: name,
      start: examDate ? String(st.start || '').trim() : '',
      end: examDate ? String(st.end || '').trim() : '',
      focus: String(st.focus == null ? '' : st.focus).trim(),
      allocation: {},
      standard: String(st.standard == null ? '' : st.standard).trim()
    };
    ROUTE_SUBJECTS.forEach(function(pair){
      stage.allocation[pair[0]] = routeNum(st.allocation && st.allocation[pair[0]]);
    });
    stages.push(stage);
  });
  if(!stages.length) return null;

  /* Milestones: leave due empty when there's no exam date */
  var milestones = [];
  if(Array.isArray(json.milestones)){
    json.milestones.forEach(function(ms){
      if(!ms || typeof ms !== 'object') return;
      var name = String(ms.name == null ? '' : ms.name).trim();
      if(!name) return;
      milestones.push({
        name: name,
        due: examDate ? String(ms.due || '').trim() : '',
        note: String(ms.note == null ? '' : ms.note).trim() || null
      });
    });
  }

  /* Current status: built entirely from the form; don't trust scores given by the AI (no score means don't make one up) */
  var assessment = {};
  ROUTE_SUBJECTS.forEach(function(pair){
    var key = pair[0];
    var src = (form.sources && form.sources[key]) || '';
    assessment[key] = { score: routeNum(form.scores && form.scores[key]), source: src || null };
  });

  var target = {
    overall: routeNum(form.targetOverall),
    listening: routeNum(form.targets && form.targets.listening),
    reading: routeNum(form.targets && form.targets.reading),
    writing: routeNum(form.targets && form.targets.writing),
    speaking: routeNum(form.targets && form.targets.speaking),
    examDate: examDate || null
  };

  var route = {
    id: 'rt_' + uid(),
    version: (DATA.route && DATA.route.version) || 0,
    source: 'ai',
    savedAt: 0,
    _ts: Date.now(),
    target: target,
    assessment: assessment,
    capacity: { weekdayHours: weekday, weekendHours: weekend, slots: [] },
    weekly: weekly,
    stages: stages,
    milestones: milestones,
    notes: { focus: form.focus || '', difficulty: form.difficulty || '' }
  };
  return route;
}
/* Generate reference route: save the filled-in form first (keep it even on failure) → call AI → validate → write draft → open preview. On failure the form is kept for retry. */
async function routeGenAiRoute(form, btn){
  var status = document.getElementById('rtFormStatus');
  if(status) status.textContent = '正在生成参考路线，通常十几秒…';
  if(btn) btn.disabled = true;
  try{
    if(window.AiTask) window.AiTask.start('routeplan');
    var raw = await callRelay('routeplan', routePlanMessages(form), 0.4, { max_tokens:4000, json_mode:true });
    var ai = routeApplyAi(aiJson(raw), form);
    if(!ai){
      if(status) status.textContent = 'AI 这次给的路线没过本地校验（时长或阶段不合规），没有生成预览；填写内容已保留，可重试。';
      return;
    }
    routeEnsureState().draft = ai;
    hubSave();
    routeOpenPreview();
  }catch(e){
    var msg = (typeof aiErrMsg === 'function') ? aiErrMsg(e) : '生成没成功，填写内容已保留，可重试。';
    if(status) status.textContent = msg;
  }finally{
    if(btn) btn.disabled = false;
    if(window.AiTask) window.AiTask.end();
  }
}
/* Save route (T-08): only promotes the draft to the current route; doesn't touch this week's tasks, doesn't add or delete tasks.
   Idempotent: with no draft, an existing current counts as already saved; an incomplete draft or write error returns false and keeps the draft for retry. */
function routeSaveRoute(){
  var st = routeEnsureState();
  if(!st.draft) return !!st.current;
  var d = st.draft;
  /* T-13: migrated routes may not have phases yet (the diagnosis contains no phases), so saving is allowed; AI/self-built routes still require phases. */
  var migDraft = !!(d && d.source === 'migration');
  if(!d || !d.target || (!migDraft && (!Array.isArray(d.stages) || !d.stages.length))) return false;
  var prevCurrent = st.current, prevVersion = st.version, prevUpdatedAt = st.updatedAt, prevDraft = st.draft;
  try{
    var now = Date.now();
    var nextVersion = (Number(st.version) || 0) + 1;
    var saved = JSON.parse(JSON.stringify(d));   // Deep copy so the draft and the current route don't share references
    saved.version = nextVersion;
    saved.savedAt = now;
    saved._ts = now;
    st.current = saved;
    st.version = nextVersion;
    st.updatedAt = now;
    st.draft = null;
    hubSave();
    return true;
  }catch(e){
    /* Persist failure: roll back in-memory state; the draft and old route remain intact, retry is possible, no half-written route is produced. */
    st.current = prevCurrent;
    st.version = prevVersion;
    st.updatedAt = prevUpdatedAt;
    st.draft = prevDraft;
    return false;
  }
}
/* Preview/saved page: when unsaved, mark "Not saved yet" and show the save action; when saved, show "Saved" and leave only the completion action. */
function routeOpenPreview(){
  var st = routeEnsureState();
  var draft = st.draft;
  var current = st.current;
  var replacing = !!(draft && current);          // Candidate exists and a current route already exists: new route preview (replaces after confirmation)
  var route = draft || current;
  var saved = !draft && !!current;                // Show only the saved current route
  if(!route){ routeOpenStart(); return; }
  var html = routePreviewHtml(route, saved, replacing, current);
  routeShell(html.body);
  var save = document.getElementById('rtPreviewSave');
  if(save) save.addEventListener('click', function(){
    if(replacing){
      if(routeSaveRoute()){ toast('已替换为新路线，本周任务未改动'); routeOpenRoute(); }
      else toast('替换没成功，草稿还在本机，可重试');
    } else if(routeSaveRoute()){
      toast('路线已保存'); routeOpenPreview();
    } else toast('保存没成功，草稿还在本机，可重试');
  });
  var done = document.getElementById('rtPreviewDone');
  if(done) done.addEventListener('click', routeCloseOverlay);
  var edit = document.getElementById('rtPreviewEdit');
  if(edit) edit.addEventListener('click', function(){
    if(route.source === 'self'){ routeSeedEditorFromRoute(route); routeOpenEditor(); }
    else { routeSeedFormFromRoute(route); routeOpenForm('ai'); }
  });
  var cancel = document.getElementById('rtPreviewCancel');
  if(cancel) cancel.addEventListener('click', function(){
    // Cancel replacement: the current route is untouched, the candidate draft is kept, and we return to My Route details.
    toast('已取消，当前路线未改动');
    routeOpenRoute();
  });
  var drop = document.getElementById('rtPreviewDrop');
  if(drop) drop.addEventListener('click', function(){
    routeEnsureState().draft = null;
    hubSave();
    routeOpenStart();
  });
}
/* ---------- T-13: legacy data migration ----------
   Migrate what can be read from the existing diagnosis (DATA.settings.diagnosis) into the new route without overwriting existing tasks and records;
   leave missing content blank and prompt for confirmation. Migration is a one-off, idempotent, repeatable action; its status is only used to prompt confirmation, not written as route state. */
/* Diagnosis → route candidate: migrate only readable content; leave missing fields blank; don't pass off defaults as user input. */
function routeDiagToRoute(){
  var d = DATA.settings && DATA.settings.diagnosis;
  if(!d || typeof d !== 'object') return null;
  var s = DATA.settings || {};
  var tg = s.targets || {};
  var target = {
    overall: routeNum(tg.overall),
    listening: routeNum(tg.listening),
    reading: routeNum(tg.reading),
    writing: routeNum(tg.writing),
    speaking: routeNum(tg.speaking),
    examDate: (s.examDate ? String(s.examDate) : null)
  };
  var assessment = {};
  ROUTE_SUBJECTS.forEach(function(pair){
    var k = pair[0];
    var band = (d.bands && d.bands[k] != null) ? d.bands[k] : null;
    var src = (d.bandSrc && d.bandSrc[k] && d.bandSrc[k].s) ? d.bandSrc[k].s : null;
    assessment[k] = { score: band, source: src };
  });
  var cap = {};
  cap.weekdayHours = (d.wdHours != null && d.wdHours > 0) ? d.wdHours : null;
  cap.weekendHours = (d.weHours != null && d.weHours > 0) ? d.weHours : null;
  cap.slots = (d.slots || []).slice();
  var weekly = {};
  ROUTE_SUBJECTS.forEach(function(pair){ weekly[pair[0]] = null; });   // Diagnosis has no weekly allocation; leave it blank, don't fake it
  return {
    id:'rt_' + uid(), version:(DATA.route && DATA.route.version) || 0, source:'migration',
    savedAt:0, _ts:Date.now(), target:target, assessment:assessment,
    capacity:cap, weekly:weekly, stages:[], milestones:[], notes:{ focus:'', difficulty:'' }
  };
}
/* What migration is missing: list only fields that are truly absent from the old data and need user confirmation. */
function routeDiagMissing(){
  var s = DATA.settings || {};
  var tg = s.targets || {};
  var d = s.diagnosis;
  var missing = [];
  if(!s.examDate) missing.push('target.examDate');
  if(routeNum(tg.overall) == null) missing.push('target.overall');
  ROUTE_SUBJECTS.forEach(function(pair){
    var k = pair[0];
    if(routeNum(tg[k]) == null) missing.push('target.' + k);
    if(!d || !d.bands || d.bands[k] == null) missing.push('assessment.' + k + '.score');
  });
  if(!d || !(d.wdHours > 0)) missing.push('capacity.weekdayHours');
  if(!d || !(d.weHours > 0)) missing.push('capacity.weekendHours');
  if(!d || !(d.slots && d.slots.length)) missing.push('capacity.slots');
  missing.push('stages');   // Diagnosis contains no phases; the user fills them in after migration
  missing.push('weekly');
  return missing;
}
/* Persisted diagnosis-generated tasks → register task source records (all old tasks are protected: never overwritten, never treated as replaceable). */
function routeRegisterDiagTaskSources(route){
  var st = routeEnsureState();
  var baselineVersion = route.version || 1;
  var opId = 'mig_' + uid();
  var now = Date.now();
  var registered = 0;
  st.taskSources = st.taskSources || [];
  (DATA.plans || []).forEach(function(p){
    if(!p || !Array.isArray(p.items)) return;
    p.items.forEach(function(it){
      if(!it || it.gen !== PLAN_GEN_TAG || !it.module) return;   // Register only diagnosis-generated tasks
      var exists = st.taskSources.some(function(s){ return s.taskId === it.id; });
      if(exists) return;                                         // Idempotent: no duplicate registration
      st.taskSources.push({
        id: uid(), taskId: it.id, planDate: p.date, routeId: route.id, routeVersion: baselineVersion,
        suggestion: { text: it.text, module: it.module, min: (typeof it.min === 'number' ? it.min : null) },
        syncedContent: { text: it.text, done: !!it.done, updatedAt: now },
        protected: true, origin: 'migration', opId: opId, _ts: now
      });
      registered++;
    });
  });
  return registered;
}
/* Execute migration: build route candidate → register task sources (idempotent) → write migration status → enter preview awaiting user confirmation to save. */
function routeMigrateDiag(){
  var st = routeEnsureState();
  var route = routeDiagToRoute();
  if(!route) return;
  if(!st.migration || !st.migration.done){
    routeRegisterDiagTaskSources(route);
    st.migration = { done:true, migratedAt:Date.now(), missing: routeDiagMissing() };
  }
  st.draft = route;
  hubSave();
  routeOpenPreview();
}
/* Goals and current status: four subjects "current → goal". With no scores show "Not assessed yet"; don't make up scores. */
function routeScoreRows(route){
  var t = route.target || {};
  return ROUTE_SUBJECTS.map(function(pair){
    var key = pair[0];
    var a = (route.assessment && route.assessment[key]) || {};
    var score = (a.score != null) ? a.score : '尚未评估';
    var tgt = (t[key] != null) ? t[key] : '—';
    return '<div class="rt-score-row"><span class="rt-sub">' + pair[1] + '</span><span class="rt-cur">' + routeHtmlEsc(score) + '</span><span class="rt-arrow">→</span><span class="rt-tgt">' + routeHtmlEsc(tgt) + '</span></div>';
  }).join('');
}
/* Phase schedule: display in chronological order; when there are no specific dates show "Flexible phase"; don't fabricate a countdown. */
function routeStagesHtml(route){
  var list = (route.stages || []).map(function(st){
    var alloc = st.allocation || {};
    var allocText = ROUTE_SUBJECTS.map(function(pair){
      var v = alloc[pair[0]];
      return v != null ? pair[1] + ' ' + v + 'h' : null;
    }).filter(Boolean).join(' · ');
    var timeText = (st.start && st.end) ? st.start + ' – ' + st.end : '弹性阶段';
    return '<div class="rt-stage"><div class="rt-stage-head"><b>' + routeHtmlEsc(st.name) + '</b><span class="rt-stage-time">' + routeHtmlEsc(timeText) + '</span></div>'
      + (st.focus ? '<p class="rt-stage-focus">' + routeHtmlEsc(st.focus) + '</p>' : '')
      + (allocText ? '<div class="rt-stage-alloc">' + routeHtmlEsc(allocText) + '</div>' : '')
      + (st.standard ? '<p class="rt-stage-std">' + routeHtmlEsc(st.standard) + '</p>' : '')
      + '</div>';
  }).join('');
  return list ? '<div class="rt-stage-list">' + list + '</div>' : '';
}
function routePreviewHtml(route, saved, replacing, current){
  var t = route.target || {};
  var examText = t.examDate ? t.examDate : '还没定';
  var overallText = (t.overall != null) ? t.overall + ' 分' : '还没定';
  var scoreRows = routeScoreRows(route);
  var stagesHtml = routeStagesHtml(route);
  var weekHtml = ROUTE_SUBJECTS.map(function(pair){
    var v = (route.weekly && route.weekly[pair[0]]) != null ? route.weekly[pair[0]] : null;
    return '<div class="rt-week-row"><span class="rt-sub">' + pair[1] + '</span><b>' + (v != null ? v + 'h' : '未给') + '</b></div>';
  }).join('');
  var ms = (route.milestones && route.milestones[0]) || null;
  var msText = ms ? (ms.due ? ms.name + '（' + ms.due + '）' : ms.name) : '暂无';
  var actions;
  if(replacing){
    actions = '<button type="button" class="rt-btn" id="rtPreviewCancel">取消</button>'
      + '<button type="button" class="rt-btn" id="rtPreviewEdit">修改信息</button>'
      + '<button type="button" class="rt-btn primary" id="rtPreviewSave">用新路线替换</button>';
  } else if(saved){
    actions = '<button type="button" class="rt-btn primary" id="rtPreviewDone">完成</button>';
  } else {
    actions = '<button type="button" class="rt-btn" id="rtPreviewDrop">放弃草稿</button>'
      + '<button type="button" class="rt-btn" id="rtPreviewEdit">修改信息</button>'
      + '<button type="button" class="rt-btn primary" id="rtPreviewSave">保存路线</button>';
  }
  var tagText = replacing ? '确认后替换' : (saved ? '已保存' : '尚未保存');
  var titleText = replacing ? '新路线预览' : (saved ? '已保存路线' : '参考路线');
  var leadText = replacing ? '确认后替换当前路线；替换不会改动本周任务。'
    : (saved ? '路线已保存，可随时查看。保存不会改动本周任务。' : '预览看到的内容，保存后就是你的路线。现在还没有改动本周任务。');
  /* Comparison panel: highlight changes versus the current route in goals, duration, phases, and milestones. */
  var diffHtml = '';
  if(replacing && current){
    var oldT = current.target || {};
    var oldOverall = (oldT.overall != null) ? oldT.overall : '还没定';
    var newOverall = (t.overall != null) ? t.overall : '还没定';
    var oldSum = routeWeekSum(current);
    var newSum = routeWeekSum(route);
    var oldStages = (current.stages || []).length;
    var newStages = (route.stages || []).length;
    var oldMs = (current.milestones || []).length;
    var newMs = (route.milestones || []).length;
    diffHtml = '<section class="rt-section rt-diff"><h3>与当前路线的变化</h3>'
      + '<div class="rt-diff-item"><span>目标</span><b>' + routeHtmlEsc(oldOverall) + ' → ' + routeHtmlEsc(newOverall) + ' 分</b></div>'
      + '<div class="rt-diff-item"><span>每周时间</span><b>' + oldSum + ' → ' + newSum + ' 小时</b></div>'
      + '<div class="rt-diff-item"><span>阶段</span><b>' + oldStages + ' → ' + newStages + ' 个阶段</b></div>'
      + '<div class="rt-diff-item"><span>里程碑</span><b>' + oldMs + ' → ' + newMs + ' 个</b></div>'
      + '</section>';
  }
  /* T-13: leave missing content in the migration draft blank; prompt the user that it can be filled in after saving. */
  var migNote = (route.source === 'migration' && !saved)
    ? '<p class="rt-note">旧诊断已迁入；留空的部分保存后可点「修改路线」补充。</p>' : '';
  return {
    body: '<div class="rt-card rt-preview">'
    + '<div class="rt-preview-head"><span class="rt-tag">' + tagText + '</span><h2>' + titleText + '</h2>'
    + '<p class="rt-lead">' + leadText + '</p></div>'
    + migNote
    + diffHtml
    + '<section class="rt-section"><h3>目标与现状</h3>'
    + '<div class="rt-kv"><span>考试日期</span><strong>' + routeHtmlEsc(examText) + '</strong></div>'
    + '<div class="rt-kv"><span>目标总分</span><strong>' + routeHtmlEsc(overallText) + '</strong></div>'
    + '<div class="rt-score-list">' + scoreRows + '</div></section>'
    + '<section class="rt-section"><h3>阶段安排</h3>' + (stagesHtml || '<p class="rt-empty">暂无阶段</p>') + '</section>'
    + '<section class="rt-section"><h3>每周分配</h3><div class="rt-week-list">' + weekHtml + '</div></section>'
    + '<section class="rt-section"><h3>下一里程碑</h3><p class="rt-ms">' + routeHtmlEsc(msText) + '</p></section>'
    + ((route.source === 'ai' || route.source === 'self') ? routeAiNote('plain', route.source === 'self') : '')
    + '<div class="rt-actions">' + actions + '</div>'
    + '</div>'
  };
}
/* ---------- T-11: sync scope preview ----------
   After saving a route, show the add/adjust/keep scope for the next seven days before syncing; execute only after confirmation.
   Default is to sync only the next seven days; if the exam is less than seven days away, stop at the day before the exam — never create tasks after the exam date.
   Completed tasks, manual tasks, and user-edited tasks are always kept; only generated tasks that remain unchanged and incomplete can be adjusted. */
/* Compute the sync date range: default next seven days; if there's an exam date less than seven days away, stop at the day before the exam. */
function routeSyncRange(route){
  var today = todayKey();
  var examDate = (route.target && route.target.examDate) || '';
  var endDay;
  if(examDate){
    var diff = Math.round((new Date(examDate + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000);
    if(diff >= 0 && diff < 7){
      endDay = addDays(examDate, -1);   // Stop at the day before the exam; don't create tasks after the exam date
    } else {
      endDay = addDays(today, 6);        // Next seven days
    }
  } else {
    endDay = addDays(today, 6);
  }
  var days = [];
  var cap = route.capacity || {};
  var wd = (cap.weekdayHours != null) ? Number(cap.weekdayHours) : null;
  var we = (cap.weekendHours != null) ? Number(cap.weekendHours) : null;
  var cur = today;
  var guard = 0;
  while(cur <= endDay && guard < 30){
    var dow = new Date(cur + 'T00:00:00').getDay();
    var isWeekend = (dow === 0 || dow === 6);
    var capacity = isWeekend ? we : wd;
    days.push({ key: cur, isWeekend: isWeekend, capacity: (capacity != null && capacity > 0) ? capacity : 0 });
    cur = addDays(cur, 1);
    guard++;
  }
  return days;
}
/* Generate suggested tasks: spread the route's weekly four-subject hours across days, respect daily capacity, and trim suggestions rather than force-fitting when over capacity. */
function routeSyncSuggestedTasks(route){
  if(route.source === 'self' && Array.isArray(route.selfTasks)){
    return route.selfTasks.reduce(function(all, day){
      day.tasks.forEach(function(task){
        var min = Number(task.min);
        if(!task.text || !isFinite(min) || min <= 0) return;
        all.push({ day:day.day, subject:task.subject, label:task.subject, hours:min / 60, text:task.text, selfId:task.id || null });
      });
      return all;
    }, []);
  }
  var days = routeSyncRange(route);
  if(!days.length) return [];
  var weekly = route.weekly || {};
  var numDays = days.length;
  var tasks = [];
  ROUTE_SUBJECTS.forEach(function(pair){
    var subject = pair[0], label = pair[1];
    var total = routeNum(weekly[subject]);
    if(total == null) return;
    var perDay = total / numDays;
    days.forEach(function(day){
      if(perDay <= 0) return;
      tasks.push({
        day: day.key, subject: subject, label: label,
        hours: perDay,
        text: ROUTE_SYNC_ACTIONS[subject] || label
      });
    });
  });
  /* Aggregate per day; if over that day's capacity, scale down proportionally (no force-fitting). */
  var byDay = {};
  tasks.forEach(function(t){ (byDay[t.day] = byDay[t.day] || []).push(t); });
  Object.keys(byDay).forEach(function(dayKey){
    var dayInfo = days.filter(function(d){ return d.key === dayKey; })[0];
    var cap = dayInfo ? dayInfo.capacity : 0;
    var list = byDay[dayKey];
    var sum = list.reduce(function(a, t){ return a + t.hours; }, 0);
    if(cap > 0 && sum > cap){
      var scale = cap / sum;
      list.forEach(function(t){ t.hours = t.hours * scale; });
    } else if(cap <= 0){
      list.forEach(function(t){ t.hours = 0; });
    }
  });
  return tasks.filter(function(t){ return t.hours > 0; });
}
/* T-12: when the user edits a task (text change / check / move / delete), mark the corresponding task source record as protected,
   so later syncs never overwrite it. Old tasks without source records are protected by default as user-edited (see routeSyncScope). */
function routeMarkTaskProtected(taskId){
  if(taskId == null) return false;
  var st = routeEnsureState();
  var src = (st.taskSources || []).filter(function(s){ return s.taskId === taskId; })[0];
  if(src && !src.protected){ src.protected = true; src._ts = Date.now(); return true; }
  return false;
}
/* Compare suggested tasks with existing tasks in DATA.plans and classify as add / adjust / keep. */
function routeSyncScope(route){
  var st = routeEnsureState();
  var suggested = routeSyncSuggestedTasks(route);
  var sources = {};
  (st.taskSources || []).forEach(function(s){ sources[s.taskId] = s; });
  var added = [];
  var adjusted = [];
  var removed = [];
  var keptDone = 0;
  var keptManual = 0;
  suggested.forEach(function(task){
    var plan = getPlan(task.day);
    var items = (plan && plan.items) ? plan.items : [];
    var match = items.filter(function(it){ return it.module === task.subject; })[0];
    if(task.selfId){
      var exact = items.filter(function(it){ return it.id === task.selfId; })[0];
      if(exact){
        match = exact;
        var exactSource = sources[match.id];
        if(exactSource && !exactSource.protected && !match.done && (match.text !== task.text || Number(match.min) !== Math.round(task.hours * 60))) adjusted.push({ task:task, item:match });
        return;
      }
      if(route.source === 'self'){ added.push(task); return; }
    }
    if(!match){ added.push(task); return; }
    var src = sources[match.id];
    /* Completed / no source record (manual or legacy task) / protected → keep, don't adjust. */
    if(match.done || !src || src.protected){ return; }
    var srcHours = (src.suggestion && typeof src.suggestion.min === 'number') ? src.suggestion.min / 60 : null;
    if(srcHours != null && Math.abs(srcHours - task.hours) > 0.01){
      adjusted.push({ task: task, item: match });
    }
  });
  /* Count kept tasks: completed and manual/edited tasks within the sync range. */
  var rangeDays = routeSyncRange(route).map(function(d){ return d.key; });
  rangeDays.forEach(function(day){
    var plan = getPlan(day);
    if(!plan || !plan.items) return;
    plan.items.forEach(function(it){
      var src = sources[it.id];
      if(it.done){ keptDone++; return; }
      if(!src || src.protected){ keptManual++; return; }
      if(route.source === 'self' && Array.isArray(route.selfTasks) && src.routeId === route.id && src.origin === 'sync' && !suggested.some(function(task){ return task.selfId === it.id; })) removed.push({ task:it, day:day });
    });
  });
  return {
    added: added, adjusted: adjusted, removed: removed,
    kept: { done: keptDone, manual: keptManual },
    counts: { added: added.length, adjusted: adjusted.length, removed: removed.length, kept: keptDone + keptManual }
  };
}
/* Sync scope preview page. */
function routeSyncHtml(scope, unconfirmed){
  var addedItems = scope.added.map(function(t){
    return '<div class="rt-sync-item">' + routeHtmlEsc(t.text) + '</div>';
  }).join('');
  var adjustedItems = scope.adjusted.map(function(a){
    return '<div class="rt-sync-item">' + routeHtmlEsc(a.task.text) + '</div>';
  }).join('');
  var keepItems = '';
  if(scope.kept.done > 0) keepItems += '<div class="rt-sync-item">已完成的任务</div>';
  if(scope.kept.manual > 0) keepItems += '<div class="rt-sync-item">手动添加和你改过的任务</div>';
  if(!keepItems) keepItems = '<div class="rt-sync-item muted">没有需要保留的任务</div>';
  if(!addedItems) addedItems = '<div class="rt-sync-item muted">没有需要新增的任务</div>';
  if(!adjustedItems) adjustedItems = '<div class="rt-sync-item muted">没有需要调整的任务</div>';
  /* T-12: when repeated syncs produce no additions and no adjustments, explicitly state that the route has no new changes; don't duplicate tasks. */
  var noChange = (scope.counts.added === 0 && scope.counts.adjusted === 0);
  var lead = noChange ? '路线没有新变化，本次不会改动本周任务。' : '只处理未来七天，确认后才会改动任务。';
  var notice = unconfirmed ? '<p class="rt-sync-warn">上次同步没有完成，本周未确认，可重试。</p>' : '';
  return {
    body: '<div class="rt-card rt-sync">'
    + '<div class="rt-sync-head"><h2>同步到本周</h2><p class="rt-lead">' + lead + '</p></div>'
    + notice
    + '<section class="rt-sync-group"><h3>新增 <span>' + scope.counts.added + ' 项</span></h3><div class="rt-sync-items">' + addedItems + '</div></section>'
    + '<section class="rt-sync-group"><h3>调整 <span>' + scope.counts.adjusted + ' 项</span></h3><div class="rt-sync-items">' + adjustedItems + '</div></section>'
    + '<section class="rt-sync-group keep"><h3>保留 <span>' + scope.counts.kept + ' 项</span></h3><div class="rt-sync-items">' + keepItems + '</div></section>'
    + '<div class="rt-sync-actions"><button type="button" class="rt-btn" id="rtSyncCancel">取消</button><button type="button" class="rt-btn primary" id="rtSyncConfirm">确认同步</button></div>'
    + '</div>'
  };
}
/* Open the sync scope preview (membership gate already passed at the entry). */
function routeOpenSync(){
  var route = routeEnsureState().current;
  if(!route){ routeOpenRoute(); return; }
  var scope = routeSyncScope(route);
  var st = routeEnsureState();
  var unconfirmed = !!(st.syncPending && st.syncPending.routeVersion === route.version);
  var html = routeSyncHtml(scope, unconfirmed);
  routeShell(html.body);
  var cancel = document.getElementById('rtSyncCancel');
  if(cancel) cancel.addEventListener('click', function(){ routeOpenRoute(); });
  var confirm = document.getElementById('rtSyncConfirm');
  if(confirm) confirm.addEventListener('click', function(){
    var ok = routeDoSync(route, scope);
    if(ok){ toast('已同步到本周'); routeOpenRoute(); }
    else { toast('同步没完成，本周未确认，可重试'); routeOpenSync(); }
  });
}
/* Execute sync: write added/adjusted tasks, record sources and a sync record, stay on the route page to show the result.
   T-15: sync failure must not falsely report success — the route is still saved; this operation's ID (opId) is reused on retry,
   tasks already added are not added again, and unfinished work continues; on failure record "sync unconfirmed" and let the caller provide a retry path. */
function routeDoSync(route, scope){
  var st = routeEnsureState();
  var now = Date.now();
  /* When the same route version has an unconfirmed sync, reuse its operation ID to guarantee retries don't add duplicates. */
  var pending = st.syncPending;
  var resuming = !!(pending && pending.routeVersion === route.version && pending.opId);
  var opId = resuming ? pending.opId : 'op_' + uid();
  /* Retry carries over the previous unconfirmed counts; the confirmation record faithfully reflects cumulative additions/adjustments for this operation ID. */
  var addedCount = resuming ? (pending.added || 0) : 0;
  var adjustedCount = resuming ? (pending.adjusted || 0) : 0;
  var prevSynced = st.lastSyncedRouteVersion;
  var recId = null, ok = false;
  try{
    scope.added.forEach(function(task){
      /* Idempotent: under this operation ID, if the same day and subject were already added, skip — don't add again. */
      var dup = (st.taskSources || []).some(function(s){
        return s.opId === opId && s.planDate === task.day && s.suggestion && s.suggestion.module === task.subject && (!task.selfId || s.taskId === task.selfId);
      });
      if(dup) return;
      var plan = ensurePlan(task.day);
      var min = Math.round(task.hours * 60);
      var item = { id: task.selfId || uid(), text: task.text, done: false, updatedAt: now, module: task.subject, min: min };
      plan.items.push(item);
      st.taskSources.push({
        id: uid(), taskId: item.id, planDate: task.day, routeId: route.id, routeVersion: route.version,
        suggestion: { text: task.text, module: task.subject, min: min },
        syncedContent: { text: item.text, done: false, updatedAt: now },
        protected: false, origin: 'sync', opId: opId, _ts: now
      });
      addedCount++;
    });
    scope.adjusted.forEach(function(a){
      var plan = getPlan(a.task.day);
      if(!plan) return;
      var item = plan.items.filter(function(it){ return it.id === a.item.id; })[0];
      if(!item) return;
      var min = Math.round(a.task.hours * 60);
      item.text = a.task.text; item.module = a.task.subject; item.min = min; item.updatedAt = now;
      var src = (st.taskSources || []).filter(function(s){ return s.taskId === item.id; })[0];
      if(src){
        src.suggestion = { text: item.text, module: item.module, min: min };
        src.syncedContent = { text: item.text, done: item.done, updatedAt: now };
      }
      adjustedCount++;
    });
    (scope.removed || []).forEach(function(entry){
      var plan = getPlan(entry.day);
      if(!plan) return;
      plan.items = plan.items.filter(function(item){ return item.id !== entry.task.id; });
      st.taskSources = st.taskSources.filter(function(source){ return source.taskId !== entry.task.id; });
    });
    recId = uid();
    st.syncRecords = st.syncRecords || [];
    st.syncRecords.push({
      id: recId, opId: opId, routeId: route.id, routeVersion: route.version,
      startedAt: now, finishedAt: now,
      added: addedCount, adjusted: adjustedCount, kept: scope.counts.kept,
      status: 'confirmed', _ts: now
    });
    st.lastSyncedRouteVersion = route.version;
    st.syncPending = null;      // Confirmed; clear the unconfirmed flag
    hubSave();                  // Persist failures are thrown to catch
    ok = true;
  }catch(e){
    /* Sync incomplete: the route is still saved; roll back the confirmation flag, record unconfirmed status, retry is possible. Don't show fake success counts. */
    if(recId){
      st.syncRecords = (st.syncRecords || []).filter(function(r){ return r.id !== recId; });
    }
    st.lastSyncedRouteVersion = prevSynced;
    st.syncPending = { opId: opId, routeVersion: route.version, startedAt: now, added: addedCount, adjusted: adjustedCount };
    try{ hubSave(); }catch(_){}
  }
  return ok;
}
/* ---------- T-09: My Route details ----------
   Show goals and current status, route summary, phase schedule, weekly allocation, and this week's connection; display missing scores/exam dates honestly,
   don't fabricate countdowns or question-type diagnoses. Edit/regenerate/sync are left to T-10/T-11; buttons here explain honestly and don't pretend the feature exists. */
function routeOpenRoute(){
  var route = routeEnsureState().current;
  if(!route){ routeOpenStart(); return; }
  var html = routeRouteHtml(route);
  routeShell(html.body, 'rt-page-route');
  var edit = document.getElementById('rtRouteEdit');
  if(edit) edit.addEventListener('click', async function(){
    if(!(await routeWriteAllowed())) return;
    // Edit: edit a copy of the current route. AI routes prefill the form; self-made routes prefill the editor.
    if(route.source === 'self'){ routeSeedEditorFromRoute(route); routeOpenEditor(); }
    else { routeSeedFormFromRoute(route); routeOpenForm('ai'); }
  });
  var regen = document.getElementById('rtRouteRegen');
  if(regen) regen.addEventListener('click', async function(){
    if(regen.disabled) return;                 // Prevent double clicks: no second trigger while generating
    if(!(await routeWriteAllowed())) return;    // Pass the gate first, then disable, so the button doesn't get stuck disabled when locked
    regen.disabled = true;
    // Regenerate: take current route info, re-run AI, produce a new candidate into the comparison preview; replace only after confirmation.
    routeGenAiRoute(routeSeedFormFromRoute(route), regen);
  });
  var sync = document.getElementById('rtRouteSync');
  if(sync) sync.addEventListener('click', async function(){
    if(!(await routeWriteAllowed())) return;
    routeOpenSync();
  });
  var recheck = document.getElementById('rtRouteRecheck');
  if(recheck) recheck.addEventListener('click', async function(){
    if(!(await routeWriteAllowed())) return;
    routeOpenSync();
  });
  var viewWeek = document.getElementById('rtRouteViewWeek');
  if(viewWeek) viewWeek.addEventListener('click', function(){
    routeCloseOverlay();
    setPlanTab('week');
  });
  var viewToday = document.getElementById('rtRouteViewToday');
  if(viewToday) viewToday.addEventListener('click', function(){
    routeCloseOverlay();
    try{ sessionStorage.setItem('hub_plan_ptab', 'today'); sessionStorage.removeItem('hub_plan_taskfilter'); }catch(e){}
    setPlanTab('today');
    if(typeof render === 'function') render();
  });
  /* T-14: write buttons show explicit state based on membership status; no fake permissions. */
  routeApplyWriteButtonState();
}
/* T-14: membership state for write buttons on route details. When confirmed non-member, mark write buttons "Members only"; clicking still goes through the permission explanation (with a clear upgrade path),
   never pretending to be usable; member / unknown stay as-is. */
function routeApplyWriteButtonState(){
  var ids = ['rtRouteEdit','rtRouteRegen','rtRouteSync','rtRouteRecheck'];
  routeVipCheck().then(function(v){
    if(v !== false) return;
    ids.forEach(function(id){
      var el = document.getElementById(id);
      if(!el || el.classList.contains('rt-btn-vip')) return;
      el.classList.add('rt-btn-vip');
      if(!el.querySelector('.rt-vip-tag')){
        var tag = document.createElement('span');
        tag.className = 'rt-vip-tag';
        tag.textContent = '需会员';
        el.appendChild(tag);
      }
    });
  }).catch(function(){});
}
function routeRouteHtml(route){
  var t = route.target || {};
  var examText = t.examDate ? t.examDate : '还没定';
  var overallText = (t.overall != null) ? t.overall + ' 分' : '还没定';
  var scoreRows = routeScoreRows(route);
  var stagesHtml = routeStagesHtml(route) || '<p class="rt-empty">暂无阶段</p>';
  /* Route summary: current phase takes the first phase name; shows honestly when there are no phases; next milestone shows "None" when absent. */
  var curStage = (route.stages && route.stages[0]) ? route.stages[0].name : '暂无阶段';
  var ms = (route.milestones && route.milestones[0]) || null;
  var msText = ms ? ms.name : '暂无';
  var wd = route.capacity ? route.capacity.weekdayHours : null;
  var we = route.capacity ? route.capacity.weekendHours : null;
  var capTotal = (Number(wd) || 0) * 5 + (Number(we) || 0) * 2;
  var capText = (wd != null || we != null) ? capTotal + ' 小时' : '未填写';
  /* Weekly allocation: four-subject durations + percentages (based on the four-subject total); explicitly note when the total differs from available time. */
  var weekRows = ROUTE_SUBJECTS.map(function(pair){
    var v = (route.weekly && route.weekly[pair[0]]) != null ? route.weekly[pair[0]] : null;
    return { label: pair[1], v: v };
  });
  var weekSum = weekRows.reduce(function(a, r){ return a + (Number(r.v) || 0); }, 0);
  var weekHtml = weekRows.map(function(r){
    var pct = (weekSum > 0 && r.v != null) ? Math.round(r.v / weekSum * 100) : null;
    return '<div class="rt-week-row"><span class="rt-sub">' + r.label + '</span><b>' + (r.v != null ? r.v + 'h' : '未给') + '</b>'
      + (pct != null ? '<span class="rt-pct">' + pct + '%</span>' : '') + '</div>';
  }).join('');
  var weekNote = '';
  if(wd != null || we != null){
    if(weekSum > 0 && Math.abs(weekSum - capTotal) > 0.01){
      weekNote = '<p class="rt-note">四科合计 ' + weekSum + ' 小时，与可投入时间 ' + capTotal + ' 小时不完全一致，可按需微调。</p>';
    }
  }
  /* This week's connection: show different copy and buttons depending on whether this week has been synced to the current route version. */
  var st = routeEnsureState();
  var synced = (st.lastSyncedRouteVersion === route.version);
  var pending = st.syncPending;
  var syncSection;
  if(route.source === 'self'){
    syncSection = '<section class="rt-section"><h3>今日与本周</h3>'
      + (pending && pending.routeVersion === route.version ? '<p class="rt-sync-warn">路线已保存，上次任务同步没有完成。</p>' : '<p class="rt-note">保存路线时已自动同步到今天和本周，已完成或手动改过的任务保持不变。</p>')
      + '<div class="rt-actions">' + (pending && pending.routeVersion === route.version ? '<button type="button" class="rt-btn primary" id="rtRouteSync">重新同步</button>' : '') + '<button type="button" class="rt-btn" id="rtRouteViewToday">查看今天</button><button type="button" class="rt-btn primary" id="rtRouteViewWeek">查看本周</button></div></section>';
  }
  else if(synced){
    var lastRec = (st.syncRecords || []).filter(function(r){ return r.routeVersion === route.version && r.status === 'confirmed'; }).pop();
    var syncText = lastRec ? '已同步到本周：新增 ' + lastRec.added + ' 项，调整 ' + lastRec.adjusted + ' 项，保留 ' + lastRec.kept + ' 项。' : '已同步，可查看本周任务。';
    syncSection = '<section class="rt-section"><h3>本周衔接</h3>'
      + '<p class="rt-note">' + syncText + '</p>'
      + '<div class="rt-actions"><button type="button" class="rt-btn" id="rtRouteRecheck">检查本周变化</button><button type="button" class="rt-btn primary" id="rtRouteViewWeek">查看本周</button></div></section>';
  } else if(pending && pending.routeVersion === route.version){
    /* T-15: last sync unconfirmed, route still saved — provide a retry path. */
    syncSection = '<section class="rt-section"><h3>本周衔接</h3>'
      + '<p class="rt-sync-warn">上次同步没有完成，本周未确认，可重试。</p>'
      + '<div class="rt-actions"><button type="button" class="rt-btn primary" id="rtRouteSync">重新同步</button></div></section>';
  } else {
    syncSection = '<section class="rt-section"><h3>本周衔接</h3>'
      + '<p class="rt-note">保存路线不会改动本周任务；需要时可把路线建议同步到本周。</p>'
      + '<div class="rt-actions"><button type="button" class="rt-btn primary" id="rtRouteSync">同步到本周</button></div></section>';
  }
  /* T-13: leave missing content in migrated routes blank; prompt the user to click "Edit route" to fill it in and confirm. */
  var migNote = '';
  if(st.migration && st.migration.done && (st.migration.missing || []).length){
    migNote = '<p class="rt-note">旧诊断已迁入；下面留空的部分，点「修改路线」补充确认。</p>';
  }
  /* Desktop: left column holds "Goals & current status + Phase schedule", right column holds "Route summary + Weekly allocation + This week's connection",
     compressing the former 1545px vertical strip into one 1280×720 screen. Narrow screens fall back to a single column in DOM order. */
  return {
    body: '<div class="rt-card rt-route">'
    + '<div class="rt-route-head"><div><span class="rt-tag">已保存</span><h2>我的路线</h2>'
    + '<p class="rt-lead">' + routeHtmlEsc(examText) + '起的备考路线，保存后长期有效。</p></div>'
    + '<div class="rt-actions rt-route-head-actions"><button type="button" class="rt-btn" id="rtRouteEdit">修改路线</button>' + (route.source === 'self' ? '' : '<button type="button" class="rt-btn" id="rtRouteRegen">重新生成</button>') + '</div></div>'
    + migNote
    + '<div class="rt-route-grid">'
    + '<div class="rt-route-main">'
    + '<section class="rt-section"><h3>目标与现状</h3>'
    + '<div class="rt-facts"><div class="rt-kv"><span>考试日期</span><strong>' + routeHtmlEsc(examText) + '</strong></div>'
    + '<div class="rt-kv"><span>目标总分</span><strong>' + routeHtmlEsc(overallText) + '</strong></div>'
    + '<div class="rt-kv"><span>每周可投入</span><strong>' + routeHtmlEsc(capText) + '</strong></div></div>'
    + '<div class="rt-score-list">' + scoreRows + '</div></section>'
    + '<section class="rt-section"><h3>阶段安排</h3>' + stagesHtml + '</section>'
    + '</div>'
    + '<aside class="rt-route-side">'
    + '<section class="rt-section"><h3>路线概要</h3>'
    + '<div class="rt-kv"><span>当前阶段</span><strong>' + routeHtmlEsc(curStage) + '</strong></div>'
    + (route.source === 'self' ? '' : '<div class="rt-kv"><span>下一里程碑</span><strong>' + routeHtmlEsc(msText) + '</strong></div>') + '</section>'
    + '<section class="rt-section"><h3>每周分配</h3><div class="rt-week-list">' + weekHtml + '</div>' + weekNote + '</section>'
    + syncSection
    + ((route.source === 'ai' || route.source === 'self') ? routeAiNote('plain', route.source === 'self') : '')
    + '</aside></div></div>'
  };
}
var DAILY = ['词库复习 / 生词复盘 20 词'];
/* 9/26 she approved: reading/listening task names must state exactly which passage (her sprint plan is ordered by part + passage number, e.g. "Reading P2 16–19" / "Listening P4 1–6").
   The old rule "don't write P1/P2/P3 for reading, don't write S1/S2 for listening" wiped out all the part and passage numbers she typed into the input box,
   leaving only "Reading Passage 1" — impossible to tell which part to do today (she reported this on 9/26).
   Daily plan (aiPlanItem) and weekly plan (aiWeekPlan) share this one copy so the two don't drift apart. */
var PART_RULE = '\n'
  + '【阅读 / 听力必须标出是哪一篇（part 标注）】\n'
  + '- 阅读 = Passage，写作 P1/P2/P3；听力 = Section，按本产品的命名习惯写作 P1/P2/P3/P4（**严禁写 S1/S2**）。\n'
  + '- 任务名固定为「科目 + Part + 第N篇」，如「阅读 P2 第1篇」「听力 P4 第1篇」。\n'
  + '- 考生写出了 part 与篇号区间（如「阅读 P2 1–5」「听力 P4 1–6」「P2 16–19 (4)」「P4 19–23(5)+P3 1–2(2)」）：**严格按考生写的 part 与起始篇号逐个展开**，一个篇号一个独立任务——「阅读 P2 16–19」→「阅读 P2 第16篇」「阅读 P2 第17篇」「阅读 P2 第18篇」「阅读 P2 第19篇」；多 part 组合（如「P4 19–23 + P3 1–2」）按考生写的先后顺序依次展开，各段从考生写的起点开始编号。\n'
  + '- 考生只写了 part 没写篇号（如「阅读 P2」「听力 P4 3 篇」）：从「第1篇」起编，编到考生写的篇数。\n'
  + '- 考生没写 part（如「R3」「L4」「阅读 3 篇」「听力 4 篇」）：**由你按 P1→P2→P3(→P4) 顺序依次分配具体 part**——「R3」→「阅读 P1 第1篇」「阅读 P2 第1篇」「阅读 P3 第1篇」；「L4」→「听力 P1 第1篇」「听力 P2 第1篇」「听力 P3 第1篇」「听力 P4 第1篇」（篇数超过 4 就从 P1 再轮一轮）。**绝不输出不带 part 的「阅读 第1篇」「听力 第2篇」**。\n'
  + '- ⚠️ 括号里的数字（如「P2 16–19 (4)」的 (4)）只是篇数小计，**不要写进任务名**；任务名一律不带括号说明。\n'
  + '- 考生同时写了时长（如「听力 P4 30 分钟」）：时长放在最后，如「听力 P4 第1篇 30 分钟」。\n';
var currentWeek = null;
/* ⭐ TDZ iron rule: page-level consts must come before ready() — the ready callback runs synchronously during script evaluation,
   so declaring them later (near render) hits the TDZ on first render and crashes the whole page (reproduced on 9/17 reload). */

/* ================= Exam prep diagnosis (batch 33 · Planning tab redesign, she approved on 10/2) =================
   Positioning: a general feature for future new test candidates. All-optional questionnaire → local score extraction/conversion → free diagnosis report (honesty iron rule)
   → full N-day plan requires membership (later commit). The whole diagnosis result is stored in DATA.settings.diagnosis (already registered in
   SYNC_SETTINGS_FIELDS, newer field-level value wins; saving must set _fieldTs.diagnosis itself). */
var DIAG_SUBS = [['listening','听力'],['reading','阅读'],['writing','写作'],['speaking','口语']];
/* Source labels / conservative time needed per 0.5 band (days; bottleneck takes the max across subjects — official guidance says "significant gains usually take months/hundreds of hours", err tight rather than loose).
   ⭐ 10/2 commit3 fix: these two vars were originally around line 700 (after ready registration); during deferred execution readyState='interactive',
   common.js ready(fn) executes fn synchronously, so on first load diagBuildReport inside the ready callback read the hoisted-but-unassigned
   undefined → "users who already had a diagnosis with a gap crashed on refresh". All top-level vars must be assigned before ready() (TDZ/hoisting iron rule). */
var DIAG_SRC_LABEL = { mock:'模考记录', exam:'考试成绩', writing:'写作批改', practice:'口语练习', ref:'成绩换算', manual:'手动填写' };
var DIAG_RATE = { listening:18, reading:18, writing:35, speaking:35 };
/* Six selectable time slots (her own insight: don't ask how many hours per day, ask which slots are free in a week). group: wd=weekday / we=weekend */
var DIAG_SLOTS = [
  { k:'wdMorning',   label:'工作日早上', group:'wd' },
  { k:'wdForenoon',  label:'工作日上午', group:'wd' },
  { k:'wdAfternoon', label:'工作日下午', group:'wd' },
  { k:'wdEvening',   label:'工作日晚上', group:'wd' },
  { k:'weDay',       label:'周末白天',   group:'we' },
  { k:'weNight',     label:'周末晚上',   group:'we' },
];
/* Identity → default time-slot template (she can change any checkbox in the questionnaire; the template only pre-fills) */
var DIAG_IDENTITY = {
  worker:   { label:'上班族',   slots:['wdEvening','weDay','weNight'] },
  student:  { label:'在校生',   slots:['wdAfternoon','wdEvening','weDay','weNight'] },
  fulltime: { label:'全职备考', slots:['wdMorning','wdForenoon','wdAfternoon','wdEvening','weDay','weNight'] },
  other:    { label:'其他',     slots:['wdEvening','weDay'] },
};
/* Reference score → IELTS Band anchor (descending). Conversion baseline from construction plan 9.1; linear interpolation between tiers to 0.5.
   ⚠️ This is the local conservative fallback for "no AI / no token" cases; after commit2 adds AI (diag key), AI assessment overrides it.
   The plan gave only one CET-6 550 anchor for writing/speaking; the rest are filled with conservative values on the principle that "CET-4/6 and IELTS writing/speaking systems differ, so err low". */
var DIAG_REF_TABLE = {
  gaokao: { label:'高考英语', max:150, anchors:[
    [140, { listening:6.0, reading:6.5, writing:6.0, speaking:6.0 }],
    [130, { listening:5.75, reading:6.0, writing:5.5, speaking:5.5 }],
    [120, { listening:5.25, reading:5.5, writing:5.0, speaking:5.0 }],
  ], floorScore:90,  floorBand:{ listening:4.5, reading:4.5, writing:4.0, speaking:4.0 } },
  cet4: { label:'大学英语四级', max:710, anchors:[
    [550, { listening:6.0, reading:6.5, writing:5.5, speaking:5.5 }],
    [500, { listening:5.5, reading:6.0, writing:5.0, speaking:5.0 }],
    [425, { listening:4.75, reading:5.0, writing:4.5, speaking:4.5 }],
  ], floorScore:380, floorBand:{ listening:4.0, reading:4.0, writing:3.5, speaking:3.5 } },
  cet6: { label:'大学英语六级', max:710, anchors:[
    [550, { listening:6.5, reading:7.0, writing:6.0, speaking:6.0 }],
    [500, { listening:6.0, reading:6.5, writing:5.5, speaking:5.5 }],
    [425, { listening:5.0, reading:5.5, writing:4.5, speaking:4.5 }],
  ], floorScore:380, floorBand:{ listening:4.0, reading:4.5, writing:4.0, speaking:4.0 } },
};
var DIAG_PHASES = [
  { k:'foundation', min:21,  label:'基础构建期', desc:'距考 ≥21 天：打基础，四科均衡偏听读（听读提分空间最大），写作口语开始积累素材。' },
  { k:'weak',       min:8,   label:'弱项倾斜期', desc:'距考 8–20 天：向弱项倾斜，写作口语要开始成篇输出，听读保持题感。' },
  { k:'sprint',     min:3,   label:'真题冲刺期', desc:'距考 3–7 天：只做真题 / 模考 + 口语串题，不碰新知识、不学新技巧。' },
  { k:'safeguard',  min:-999,label:'考前保底期', desc:'距考 ≤2 天：只保能拿的分——背单词 30 分钟 + 口语 P1 快答 + 写作模板默写。' },
];
var diagFormState = null;   // Temporary state while the questionnaire is in progress (memory only, not persisted; saved only on Generate)

/* ---- commit2: AI assessment (diag key) constants. Placed before ready to honor the TDZ iron rule; function declarations are later in the file ---- */
var DIAG_AI_REAL_SRC = { mock:1, exam:1, writing:1, practice:1 };  // IELTS empirical source; the AI must not touch scores for these subjects


/* ══════════════════════════════════════════════════════════════════════════════
   Members only · Deep diagnosis (she approved 10/6 10:50)
   ① The free version is **entirely moved to members** — non-members keep only the local honest foundation (no AI calls).
   ② Deep version has three blocks: teacher comments / itemized diagnosis / subject-level prescriptions / phase plan + passing line.
   ③ Uses real in-site data: I separately checked the actual DATA structure (she originally thought "can't do it because there's no built-in question bank") —
      listening mockRecords.parts = Section 1-4 right/wrong; reading = Passage 1-3; writing writingScores.result.breakdown
      = TR/CC/LR/GRA; speaking mockRecords.parts = P1/P2/P3 × FC/LR/GRA.
      → **Part/Section-level diagnosis ships in this version** (she approved inclusion at 10:52);
        **question-point level** (which question, which question type lost points) needs the question content + per-question answer details → already on the todo list.
   ⚠️ Honesty iron rule (set 10/6): the AI may only "explain numbers already present in the evidence"; **it must not invent scores or Section numbers** —
      the guardrail drops any label not present in the evidence. Better to say less than to make things up. */
var DIAG_PRO_SYSTEM =
'你是一位雅思写作与口语主讲老师，同时是备考规划师 —— 你带过大量 5.5 冲 6.5、6 冲 7 的学生。\n'
+ '你的判断标准是「考官怎么给分」，不是「怎么让考生开心」。像老师备课那样：先算差距，再排投入次序。\n'
+ '只输出一个 JSON 对象，不要输出 JSON 以外的任何文字，也不要 markdown 代码围栏。\n'
+ '\n'
+ '【铁律 · 只解释，不编造】\n'
+ '输入里的 evidence 是系统从考生站内真实记录里取出来的原始数据。\n'
+ '- **只允许引用 evidence 里真实存在的数字与名称**（分数、对错数、Section/Passage/P1-P3 标签、日期）。\n'
+ '- **绝对不许自己编分数、不许编 Section/Passage/Part 名称、不许编「她错了哪道题」。**\n'
+ '- evidence 里某科没有数据 → parts 里就不给这一科；在 verdict 里用一句话说明「这科没有可依据的记录，先做一次模考」。\n'
+ '- 输入里 source 为 mock/exam/writing/practice 的分数是雅思实证成绩，必须原样沿用；你只对 ref（校外换算）、manual（手填）或 null 的科目给估计。\n'
+ '\n'
+ '【第一步 · 先算差距，再排优先级】\n'
+ '1) gap = 目标分 − 现状分（0.5 步进）。\n'
+ '2) **只有 gap ≥ 0.5 的科目才允许进 focus。**已达标科目绝对不许进 —— 给已达标的科目标「优先」在专业上说不通。\n'
+ '3) 四科全部达标时 focus 给空数组 []。\n'
+ '4) focus 内按「提分性价比 = gap ÷ 需要的有效投入」从高到低：听力/阅读靠技巧见效最快但高分段陡增；\n'
+ '   写作/口语判分主观、无法速成；距考 ≤ 14 天只保最容易拿到的那一科。\n'
+ '\n'
+ '【第二步 · 换算基准（校外成绩才用，不得凭空夸大或贬低）】\n'
+ '高考英语 120/150 → 听力 5.0-5.5、阅读 5.5、口语 5.0、写作 5.0\n'
+ '高考英语 130/150 → 听力 5.5-6.0、阅读 6.0、口语 5.5、写作 5.5\n'
+ '高考英语 140+/150 → 听力 6.0+、阅读 6.5+、口语 6.0、写作 6.0\n'
+ 'CET-4 425 及格线 → 听力 4.5-5.0（及格≠够用）；CET-4 500+ → 听力 5.5、阅读 6.0；CET-4 550+ → 听力 6.0、阅读 6.5\n'
+ 'CET-6 550+ → 听力 6.5、阅读 7.0、口语 6.0、写作 6.0；六级高分对雅思帮助有限（判分体系不同），必须说明。\n'
+ '\n'
+ '【第三步 · 诚实底线】\n'
+ '- 提分难度必须说清：听力阅读提分快但高分段空间小；写作口语无法速成。\n'
+ '- 目标 7.0 而现状 4.5，必须说「需要 6 个月以上」，不许迎合。\n'
+ '- 距考 ≤ 14 天：必须写明「这个目标现在来不及」，然后给**保底动作**，不许出现「再冲一冲」「加强练习」这类空话。\n'
+ '\n'
+ '【第四步 · verdict 老师评语】\n'
+ '- 一整段话（3-5 句、≤300 字），像真实老师写在成绩单末尾的评语，不要条目化、不要 markdown 列表。\n'
+ '- 结构：先说她的问题本质是什么 → 再说最该做的一件事 → 最后一句给心态（考前几天要给现实但不打击）。\n'
+ '- 出现「数据不足」的科目要在这里点明，不要假装有依据。\n'
+ '\n'
+ '【第五步 · parts 分项诊断（只用 evidence 里真实存在的标签）】\n'
+ '- 听力：逐 Section（label/correct/total）；阅读：逐 Passage；口语：逐 P1/P2/P3（可带 FC/LR/GRA）；写作：TR/CC/LR/GRA。\n'
+ '- 每项 note ≤ 40 字，必须基于它自己的 correct/total 或维度分说话（例：Section 3 正确率 6/10，是全卷最弱一节）。\n'
+ '- 不要评价 evidence 里没有的维度。\n'
+ '\n'
+ '【第六步 · prescriptions 科目级处方】\n'
+ '- 只给 focus 里的科目写；每科 2-3 个动作 + 1 条验收标准。\n'
+ '- 动作的 go 只能从这些里选（对应站内真实存在的功能，不许编）：\n'
+ '  practice:listen 听音练习 · practice:read 阅读练习 · practice:mock 听力阅读模考 ·\n'
+ '  speaking:practice 口语练习 · writing:template 写作模板 · writing:fill 写作填空 · writing:essay 写作批改 ·\n'
+ '  words:review 背单词 · materials:practice 口语素材\n'
+ '- 动作 text ≤ 40 字，说清做什么；验收 check ≤ 50 字，必须可判断（例：连续 7 天听写正确率 ≥ 70%）。\n'
+ '\n'
+ '【第七步 · stages 阶段计划】\n'
+ '- 2-4 个阶段；days 之和**不得超过**输入里的 daysLeft；每阶段给 title、days、do（≤3 条）、pass（≤40 字，可判断）。\n'
+ '- 阶段顺序 = 从「保最容易拿到的分」到「补最贵的分」；越临近考试越保守。\n'
+ '\n'
+ '【输出 JSON（只输出这个对象）】\n'
+ '{\n'
+ '  "bands": {"listening": 数字或 null, "reading": 数字或 null, "writing": 数字或 null, "speaking": 数字或 null},\n'
+ '  "bandNotes": {"listening": "一句依据", "reading": "...", "writing": "...", "speaking": "..."},\n'
+ '  "verdict": "3-5 句老师评语，一整段，不要列表",\n'
+ '  "focus": ["只放未达标科目，按性价比从高到低"],\n'
+ '  "weekly": [{"sub": "科目 key", "hours": 数字, "why": "为什么给这个时间"}],\n'
+ '  "parts": {"listening": [{"label": "Section 1", "note": "≤40 字"}], "reading": [], "speaking": [], "writing": []},\n'
+ '  "prescriptions": [{"sub": "科目 key", "why": "≤40 字", "actions": [{"text": "≤40 字", "go": "practice:listen"}], "check": "≤50 字"}],\n'
+ '  "stages": [{"title": "≤12 字", "days": 数字, "subs": ["科目 key"], "do": ["≤30 字"], "pass": "≤40 字"}],\n'
+ '  "bullets": ["4-6 条，每条 ≤60 字：做什么 · 每周多少量 · 怎么算完成"],\n'
+ '  "refNote": "校外成绩换算可信度一句说明；没有就给空字符串"\n'
+ '}\n'
+ '分数只允许 0.5 步进、范围 3.0-9.0；没有依据的科目给 null，不许编造。';

/* =====================================================================================
   Full study plan generation (batch 33 commit3, new callRelay key 'studyplan', members only)
   Positioning: free diagnosis → one-click generation of daily tasks for the next 14 days (or the actual number of days if the exam is closer): all tasks restricted to
   whitelisted in-site features (each can jump to the corresponding page in one click), each carries its own duration and completion criteria, four tiers reverse-ordered from the exam date.
   Non-compliant drafts are rejected whole; AI failures never persist. Stored in DATA.plans (existing plans sync/tombstone mechanism,
   new item fields module/action/params/gen pass through with the whole item, _mergePlans unchanged).
   ===================================================================================== */
var PLAN_GEN_TAG = 'diag';   // Generation tag: regeneration replaces only "incomplete" items with the same tag on the same day; completed and manual items are kept
var PLAN_SPAN_MAX = 14;      // Single scheduling cap (regenerate later to roll the schedule forward)
var PLAN_WL = {
  practice:  { file:'practice.html',  label:'听读练习', actions:{ listen:['part','count'], read:['part','count'], mock:['kind'] } },
  speaking:  { file:'speaking.html',  label:'口语练习', actions:{ practice:['part','qno'] } },
  materials: { file:'materials.html', label:'口语素材', actions:{ persona:[], story:[] } },
  writing:   { file:'writing.html',   label:'写作',     actions:{ template:[], fill:[], essay:[] } },
  words:     { file:'practice.html',  label:'背单词',   actions:{ review:[] } },
  corpus:    { file:'corpus.html',    label:'长难句',   actions:{ parse:['count'] } }
  /* 10-23 T-015: the wrong-sentence notebook page was removed entirely → drop wrongbook from the whitelist (the AI no longer generates "wrong-answer notebook review" tasks) */
};
/* Three-item minimum for ≤2 days (local hard guardrail: anything else the AI schedules is discarded) */
var PLAN_SAFE = { words:['review'], speaking:['practice'], writing:['template'] };
var PLAN_AI_SYSTEM =
  '你是资深雅思备考教练。根据考生的诊断数据，生成从今天到考试日的完整每日任务计划。只输出一个 JSON 对象，禁止输出 JSON 以外的任何字。\n'
  + '\n'
  + '【任务只能来自下面的站内功能白名单——每个任务都必须能一键跳进对应功能，严禁编造白名单以外的任务、资料或 App】\n'
  + '1. {"module":"practice","action":"listen"} 听力精练：params.part 填 1-4（对应 Section 1-4），params.count 填篇数\n'
  + '2. {"module":"practice","action":"read"} 阅读精练：params.part 填 1-3，params.count 填篇数\n'
  + '3. {"module":"practice","action":"mock"} 限时模考：params.kind 只能填 listening、reading 或 full\n'
  + '4. {"module":"speaking","action":"practice"} 口语题库练习：params.part 填 1 或 2，params.qno 填题号\n'
  + '5. {"module":"materials","action":"persona"} 口语素材-人设准备；{"module":"materials","action":"story"} 口语素材-串题故事；均无 params\n'
  + '6. {"module":"writing","action":"template"} 写作模板背诵默写；action 为 fill 是模板套填；action 为 essay 是完整成篇；均无 params\n'
  + '7. {"module":"words","action":"review"} 背单词，无 params，固定 30 分钟\n'
  + '8. {"module":"corpus","action":"parse"} 长难句拆解：params.count 填句数\n'
  + '\n'
  + '【每条任务必须自带时长和完成标准】\n'
  + 'text 格式：模块加具体内容与数量，括号内写阿拉伯数字加「分钟」，必须包含「分钟」二字。\n'
  + '正例：听力 Section 4 第 1 篇精听（25 分钟）｜写作 观点型模板默写（30 分钟）｜口语 P1 题库第 3 题快答（20 分钟）｜背单词（30 分钟）\n'
  + '反例（严禁）：练听力｜保持语感｜加强阅读｜背单词（不带分钟数）\n'
  + '每个 task 对象：{"text":字符串,"module":白名单 key,"action":白名单 action,"params":{}}\n'
  + '\n'
  + '【倒排原则：越临近考试越保守】\n'
  + '- 距考 ≥21 天：打基础，四科均衡略偏听读输入项；写作口语从模板和 Part 1 积累起步\n'
  + '- 距考 8-20 天：向最大缺口科目倾斜，写作口语必须有成篇或开口输出\n'
  + '- 距考 3-7 天：只排真题精练、限时模考、口语串题，严禁排新知识、新技巧、没做过的题型\n'
  + '- 距考 ≤2 天：只允许三类保底任务：words/review 背单词（30 分钟）、speaking/practice 口语 Part 1 快答、writing/template 写作模板默写\n'
  + '- 没有考试日期时：按基础期口径均衡排满给定天数\n'
  + '\n'
  + '【容量是硬约束】\n'
  + 'dates 清单里每天给了 capMin（当天最多可学分钟）。当天所有任务分钟数之和严禁超过 capMin；宁可少排一件，也不许超。\n'
  + '\n'
  + '【输出 JSON（dates 里的每一天都要排，不许跳天、不许编造清单外日期）】\n'
  + '{"days":[{"date":"YYYY-MM-DD","focus":"当天主题，10 字以内","tasks":[...]}]}\n'
  + '每天 2-5 件任务。只输出 JSON。';

/* =====================================================================================
   Daily rebalance (batch 33 commit4, new callRelay key 'rebalance', permanently free)
   Rebalance "today" only: completed items and manual items are kept locally as-is and not sent to the AI; the AI only decides how to redistribute
   today's incomplete generated items. Old tasks the AI didn't schedule are carried over locally to tomorrow (tombstone + carried, so nothing is lost or duplicated across devices).
   "I can only study X minutes today" → capMin is clamped to X; the AI trades off by three-level priority, and the local capacity guardrail backstops it.
   ===================================================================================== */
var REBALANCE_AI_SYSTEM =
  '你是资深雅思备考教练。考生今天的计划需要重新安排。只输出今天一天的 JSON 对象，禁止输出 JSON 以外的任何字。\n'
  + '\n'
  + '【任务只能来自站内功能白名单，与生成完整计划时完全相同】\n'
  + '{"module":"practice","action":"listen"} 听力精练（params.part 1-4、params.count 篇数）；'
  + 'action="read" 阅读精练（part 1-3）；action="mock" 限时模考（params.kind=listening/reading/full）\n'
  + '{"module":"speaking","action":"practice"} 口语题库（params.part 1 或 2、params.qno 题号）\n'
  + '{"module":"materials","action":"persona"} 人设准备；{"module":"materials","action":"story"} 串题故事；无 params\n'
  + '{"module":"writing","action":"template"} 模板默写；"fill" 模板套填；"essay" 完整成篇；无 params\n'
  + '{"module":"words","action":"review"} 背单词，固定 30 分钟，无 params\n'
  + '{"module":"corpus","action":"parse"} 长难句拆解（params.count 句数）\n'
  + '\n'
  + '【铁律：未完成的任务严禁静默丢弃】\n'
  + 'pending 里是今天还没做的任务，carried=true 的是「昨天未完成、已顺延到今天」的，必须优先安排，\n'
  + '不得因为想换新任务就把它们吞掉。容量实在排不下时，优先保留 carried 与保底类，\n'
  + '排不进的任务不要再写进输出（系统会自动把它们顺延到明天，不算丢弃），但绝不允许凭空忽略后什么都不交代。\n'
  + '\n'
  + '【容量是硬约束】capMin 是今天实际可用的分钟数，所有任务分钟数之和严禁超过 capMin，宁可少排。\n'
  + '当 onlyMin 有值（考生说今天只能学这么多分钟）时，capMin 已经等于它，按下面顺序砍任务：\n'
  + '① 先砍了解性/新知识类：materials.persona、materials.story、corpus.parse\n'
  + '② 再砍重复练习类：practice.listen/read/mock、speaking.practice 的 Part 2、writing.fill、writing.essay\n'
  + '③ 最后才动保底类：words.review 背单词、speaking.practice 的 Part 1 快答、writing.template 模板默写\n'
  + '绝不允许简单按比例砍。时间再少也要尽量保住一件保底类。\n'
  + '\n'
  + '【每条 text 必须含具体内容数量与阿拉伯数字「分钟」，60 字以内，例如：听力 Section 3 第 1 篇精听（25 分钟）】\n'
  + '\n'
  + '【输出 JSON（只允许 date 等于今天这一天）】\n'
  + '{"days":[{"date":"YYYY-MM-DD","focus":"今天主题，10 字以内","tasks":[...]}]}\n'
  + '2-5 件任务。只输出 JSON。';
var rbBusy = false;   // Rebalance request in progress (prevents double clicks; top-level vars must be assigned before ready, see the TDZ iron rule)

/* ⭐ TDZ iron rule: page-level consts must come before ready() — the ready callback runs synchronously during script evaluation,
   so declaring them later (near render) hits the TDZ on first render and crashes the whole page (reproduced on 9/17 reload). */

/* Speaking question-bank helper bankAt has moved to common.js (9/24: the homepage today's-task row needs it too).
/* For tasks returned by the AI, "Question Bank N" → automatically append the real title: "Speaking Question Bank 1" → "Speaking Question Bank 1 Feeling bored".
   If the AI already carries the title itself (same title right after Question Bank N), don't append again; leave out-of-range numbers as-is. */
function enrichSpeakingTasks(arr){
  return (Array.isArray(arr) ? arr : []).map(t0 => {
    const s = String(t0);
    if(s.indexOf('题库') === -1) return s;
    return s.replace(/题库(\d+)/g, (m, ns, off) => {
      const q = bankAt(ns);
      if(!q) return m;
      const title = String(q.titleEn || q.titleZh || '').trim();
      if(!title) return m;
      const after = s.slice(off + m.length).replace(/^[\s：:、]*/, '');
      if(after.slice(0, title.length).toLowerCase() === title.toLowerCase()) return m;
      return '题库' + ns + ' ' + title;
    });
  });
}

/* ---------- Sub-tabs (P-1 · 10-24 redesign: three panes → two) ----------
   She nodded at 11:3x: "The plan page and review page designs are fine, let's just implement and dispatch it like this"
   (design file design/plan-page-redesign-my-version-2026-10-24.html).
   · today  = former "Today" + former "History": history is the same list with a different date; splitting them into two pages was purely historical
   · past   = former "History" day-card list (one card per day, click to see details)
   · former "Planning" no longer occupies a pane: exam prep diagnosis becomes a fixed entry card at the bottom of the "Today" page (#diagRoot moved into #ptabToday)
   🔴 Legacy value compatibility: ?sub=plan / ?sub=history / old sessionStorage 'plan' all map to the new values,
      so bookmarks she saved can't turn into blank pages (same approach as the R-2 review page).
   All three panels always stay in the DOM and are only shown/hidden; the planText empty-check logic in AI callbacks is unaffected.
   View state is stored in sessionStorage (site-wide convention); re-entering this page via soft navigation re-runs ready and restores the last tab. */
const PLAN_TAB_ALIAS = { plan: 'today', history: 'week', past: 'week', score: 'today', route: 'route' };
function setPlanTab(name){
  const tabs = document.querySelectorAll('#planTabs .pill-tab');
  if(!tabs.length) return;
  const alias = PLAN_TAB_ALIAS[name] || name;
  const n = ['today', 'week', 'route'].indexOf(alias) >= 0 ? alias : 'today';
  tabs.forEach(b => {
    const active = b.dataset.ptab === n;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  ['today', 'week', 'route'].forEach(function(key){
    const id = key === 'past' ? 'ptabHistory' : ('ptab' + key.charAt(0).toUpperCase() + key.slice(1));
    const panel = document.getElementById(id);
    if(panel){
      panel.classList.toggle('active', n === key);
      panel.setAttribute('aria-hidden', n === key ? 'false' : 'true');
    }
  });
  const board = document.getElementById('plBoard');
  if(board) board.dataset.view = n;
  const title = document.getElementById('plViewTitle');
  const sub = document.getElementById('plViewSub');
  if(title) title.textContent = n === 'today' ? '今天' : (n === 'week' ? '进度' : '路线');
  if(sub) sub.textContent = n === 'today' ? '从第一项开始，做完就打勾。'
    : (n === 'week' ? '本周安排与往日记录。' : '规划阶段与每周时间。');
  try{ sessionStorage.setItem('hub_plan_ptab', n); }catch(e){}
  if(n === 'week'){ renderWeekOverview(); renderDays(); }
  if(n === 'route'){
    var st = routeEnsureState();
    if(st.draft) routeOpenPreview();
    else if(st.current) routeOpenRoute();
    else routeOpenStart();
  }
  if(n !== 'route'){
    var overlay = routeOverlayRoot();
    if(overlay && overlay.classList.contains('rt-inline-shell')){ overlay.hidden = true; overlay.innerHTML = ''; }
  }
  if(n !== 'today'){
    /* Route and progress hide the today panel; inline hidden overrides the generic .tab-panel.active. */
    var todayPanel = document.getElementById('ptabToday');
    if(todayPanel) todayPanel.hidden = n !== 'today';
    var weekPanel = document.getElementById('ptabWeek');
    if(weekPanel) weekPanel.hidden = n !== 'week';
  }else{
    var tp = document.getElementById('ptabToday'); if(tp) tp.hidden = false;
    var wp = document.getElementById('ptabWeek'); if(wp) wp.hidden = true;
  }
}

/* Desktop, per the final design, puts "Add task / Time allocation" in the right column; narrow screens restore the old order below tasks.
   Only existing DOM nodes are moved; JS hooks and behavior unchanged. */
function planArrangeWorkspace(){
  var wide = window.innerWidth > 1024;
  var today = document.getElementById('ptabToday');
  if(today) today.classList.toggle('pl-has-tasks', !!(DATA.plans || []).some(function(p){ return p.date === (document.getElementById('planDate') || {}).value && (p.items || []).length; }));
  var mk = document.getElementById('mkToday');
  if(!mk) return;
  var ws = mk.querySelector('.m-ws');
  var sideCol = mk.querySelector('.m-sidecol');
  var oldAdd = mk.querySelector('.m-maincol > .m-addcard');
  if(wide){
    if(oldAdd && sideCol) sideCol.insertBefore(oldAdd, sideCol.firstChild);
    mk.classList.add('pl-use-existing-add');
  }else if(oldAdd && sideCol && oldAdd.parentElement === sideCol){
    var mainCol = mk.querySelector('.m-maincol');
    var anchor = document.getElementById('plOldAddToggle');
    if(mainCol) mainCol.insertBefore(oldAdd, anchor);
  }
  var progress = document.querySelector('#ptabWeek .pl-week');
  var past = document.getElementById('ptabHistory');
  if(progress && past && past.parentNode !== progress){
    progress.insertBefore(past, document.getElementById('plWeekManage'));
  }
  if(past) past.hidden = false;
}

/* ---------- Daily plan ---------- */
ready(() => {
  var routeEntry = document.getElementById('routeEntry');
  if(routeEntry) routeEntry.addEventListener('click', function(){
    var st = routeEnsureState();
    if(st.draft){ routeOpenPreview(); return; }
    if(st.current){ routeOpenRoute(); return; }
    routeOpenStart();
  });
  if(routeLoadForm().source) routeEnsureState();
  // When re-entering this page via soft navigation, reset the leftover weekly-plan state (module-level global),
  // otherwise currentWeek keeps the previously generated suggestion in memory, inconsistent with the cleared DOM (class f: cross-page state isolation).
  currentWeek = null;
  $('#planDate').value = todayKey();
  $('#planDate').addEventListener('change', render);
  /* P-1: date bar left/right day navigation + "Back to today".
     🔴 Only change the value of #planDate and dispatch change — reuse the existing render path, don't build a second one.
     ⚠️ Use addDays() (common.js) for string date arithmetic; don't add/subtract with new Date directly (UTC parsing shifts the date). */
  (function bindDayNav(){
    const dEl = document.getElementById('planDate');
    const step = function(n){
      if(!dEl) return;
      const base = dEl.value || todayKey();
      dEl.value = addDays(base, n);
      dEl.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const pv = document.getElementById('ptDayPrev'), nx = document.getElementById('ptDayNext'), td = document.getElementById('ptDayToday');
    if(pv) pv.addEventListener('click', function(){ step(-1); });
    if(nx) nx.addEventListener('click', function(){ step(1); });
    if(td) td.addEventListener('click', function(){ if(dEl){ dEl.value = todayKey(); dEl.dispatchEvent(new Event('change', { bubbles: true })); } });
  })();
  $('#addPlan').addEventListener('click', addItem);
  $('#aiPlan').addEventListener('click', aiPlanItem);
  /* PLAN-ENTRY-VISIBLE-1 (10-30 A2): entries on the visible skeleton.
     What she sees is the .m-page set (the old card is entirely hidden), so buttons must be bound here.
     All data logic forwards to the existing addItem / aiPlanItem / startEdit / deleteItem above; nothing new is built. */
  (function bindSkeletonEntries(){
    var mkIn = document.getElementById('mkAddText');
    var mkAdd = document.getElementById('mkAddBtn');
    var mkAi = document.getElementById('mkAiBtn');
    var mkPrev = document.getElementById('mkDayPrev');
    var mkNext = document.getElementById('mkDayNext');
    var mkToday = document.getElementById('mkDayToday');
    var dEl = document.getElementById('planDate');
    var step = function(n){
      if(!dEl) return;
      var base = dEl.value || todayKey();
      dEl.value = addDays(base, n);
      dEl.dispatchEvent(new Event('change', { bubbles: true }));
      /* Return focus to the input after paging: on mobile, after tapping ‹ › you can write immediately */
      if(mkIn) mkIn.focus();
    };
    if(mkAdd) mkAdd.addEventListener('click', function(){ addItem(mkIn); });
    if(mkAi) mkAi.addEventListener('click', function(){ aiPlanItem(mkIn); });
    if(mkIn) mkIn.addEventListener('keydown', function(e){
      if(e.key === 'Enter'){ e.preventDefault(); addItem(mkIn); }
    });
    if(mkPrev) mkPrev.addEventListener('click', function(){ step(-1); });
    if(mkNext) mkNext.addEventListener('click', function(){ step(1); });
    var addEntry = document.getElementById('plAddEntry');
    if(addEntry) addEntry.addEventListener('click', function(){
      setPlanTab('today');
      if(mkIn){ mkIn.focus(); mkIn.scrollIntoView({ block:'center', behavior:'auto' }); }
    });
    if(mkToday) mkToday.addEventListener('click', function(){ if(dEl){ dEl.value = todayKey(); dEl.dispatchEvent(new Event('change', { bubbles: true })); } });
    /* Task filter: toggles visibility only; doesn't change data or reorder. The selected state is stored in sessionStorage,
       so switching dates within the same session stays consistent.
       PLANS-REDESIGN-CODE-1: in her final design, the task header's right side has exactly these three buttons, not old and new sets.
       🔴 The buttons are bound here directly and no longer depend on the check in syncSkeleton; the two applyTaskFilter call sites
          (once after render applying the current filter / once on click) use the same function, so there are no two sets of semantics.
    */
    var mkFilter = document.getElementById('mkFilter');
    if(mkFilter) mkFilter.addEventListener('click', function(e){
      var b2 = e.target && e.target.closest ? e.target.closest('.m-fbtn') : null;
      if(!b2) return;
      var v = b2.getAttribute('data-mfilter') || 'all';
      try{ sessionStorage.setItem('hub_plan_taskfilter', v); }catch(err){}
      var cur2 = (typeof getPlan === 'function') ? getPlan(currentDate()) : null;
      applyTaskFilter(document.getElementById('mkTaskCard'), (cur2 && cur2.items) || []);
    });
  })();
  bindEnterSubmit($('#planText'), $('#addPlan'));   // 9/22 Zhizhi: Enter adds immediately (originally Ctrl+Enter; use Shift+Enter for a newline)

  // commit4: daily rebalance toolbar (static DOM, visibility managed by render; visible only when there are AI tasks)
  const _rbAll = document.getElementById('rbAll');
  if(_rbAll) _rbAll.addEventListener('click', () => diagRebalance(0));
  const _rbCapGo = document.getElementById('rbCapGo');
  const _rbMin = document.getElementById('rbMin');
  if(_rbCapGo) _rbCapGo.addEventListener('click', () => {
    const v = parseInt((_rbMin && _rbMin.value) || '0', 10);
    if(!(v > 0)){ toast('填一下今天能学多少分钟，比如 30'); return; }
    diagRebalance(v);
  });
  if(_rbMin) _rbMin.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); _rbCapGo.click(); } });

  /* 10/4 01:15 version C: "Not enough time?" expand/collapse (pure UI, doesn't touch diagRebalance logic) */
  const _rbMore = document.getElementById('rbMore');
  const _rbBar  = document.getElementById('rbBar');
  if(_rbMore && _rbBar){
    const setOpen = (open) => {
      _rbBar.classList.toggle('rb-open', open);
      _rbMore.setAttribute('aria-expanded', open ? 'true' : 'false');
      _rbMore.textContent = open ? '收起' : '时间不够？';
      if(open){ const m = document.getElementById('rbMin'); if(m) m.focus(); }
    };
    _rbMore.addEventListener('click', () => setOpen(!_rbBar.classList.contains('rb-open')));
    // Restore state: expand by default if minutes were already entered, otherwise the user thinks the value from last time was lost
    if(String((_rbMin && _rbMin.value) || '').trim()) setOpen(true);
    // Esc collapses (only effective when expanded, and doesn't affect the input's normal Esc behavior)
    document.addEventListener('keydown', e => {
      if(e.key === 'Escape' && _rbBar.classList.contains('rb-open')) setOpen(false);
    });
  }

  // Sub-tab switching + restore the last tab (defaults to "Today"; since P-1 only today / past remain)
  document.querySelectorAll('#planTabs .pill-tab').forEach(b =>
    b.addEventListener('click', () => setPlanTab(b.dataset.ptab)));
  try{
    const lastTab = sessionStorage.getItem('hub_plan_ptab');
    /* P-1: legacy values (plan / history) can also be restored — setPlanTab has alias mapping, so no check is needed here */
    if(lastTab && lastTab !== 'today') setPlanTab(lastTab);
  }catch(e){}
  /* 🔴 10-23 T-001: top bar secondary menu "Plan" landing pane (?sub=today|plan|history).
     Placed after "restore last tab" — explicit parameter requests take priority over memory (she only arrives after clicking a secondary item).
     Read params only → call the existing setPlanTab; don't touch any switching logic.
     ⚠️ Must setTimeout(0) to defer to the end of the ready synchronous body: several later initializations call setPlanTab('today'),
        so switching in place gets overwritten (observed: landing with ?sub=history still stayed on "Today"). */
  setTimeout(function(){
    try{
      const _tbSub = (typeof tbSubPending === 'function') ? tbSubPending('plans') : '';
      /* Legacy plan / history and the newly added week share the same switching entry. */
      if(['today','week','past','plan','history'].indexOf(_tbSub) >= 0) setPlanTab(_tbSub);
    }catch(e){}
  }, 0);

  // Weekly AI scheduling (batch 33: old DOM removed after the Planning tab was redesigned into "Exam prep diagnosis";
  // aiWeekPlan/buildAndRender functions are kept unchanged, bound only when old elements still exist — so soft-navigation cached pages/old previews don't crash)
  const _wt = document.getElementById('weekTasks');
  if(_wt){
    _wt.value = DATA.settings.weeklyTasks || '';
    document.getElementById('aiWeek').addEventListener('click', aiWeekPlan);
    document.getElementById('genWeek').addEventListener('click', () => {
      DATA.settings.weeklyTasks = _wt.value.trim();
      hubSave();
      buildAndRender(getCustomTasks());
    });
  }

  render();
  planArrangeWorkspace();
  if(window.__planWorkspaceResize) window.removeEventListener('resize', window.__planWorkspaceResize);
  window.__planWorkspaceResize = planArrangeWorkspace;
  window.addEventListener('resize', window.__planWorkspaceResize);
  renderDiagEntry();   // Exam prep diagnosis entry card / diagnosed overview (Planning tab)
  renderPhaseBar();    // Roadmap 4 · 4a: exam prep phase bar (always above the three tabs, purely local)

  // Navigation beacon for the homepage "Today's tasks" empty-state card "AI, plan my day":
  // After jumping to this page, focus the input and clear it (one-shot); doesn't touch any AI scheduling logic. Re-entering via soft navigation re-runs ready, same effect.
  try{
    if(sessionStorage.getItem('hub_focus_plan_input')){
      sessionStorage.removeItem('hub_focus_plan_input');
      setPlanTab('today');   // Homepage "AI, plan my day" beacon → must land on the "Today" tab; the input is only visible there when focused
      const box = document.getElementById('mkAddText');
      if(box){ box.focus(); box.scrollIntoView({ block:'center' }); }
    }
  }catch(e){}
});

function currentDate(){ return $('#planDate').value || todayKey(); }

/* ===== Roadmap 4 · 4a (10/12): exam prep phase bar (purely local derivation) =====
   Three pieces of info: phase badge (reuses diagPhaseOf's four tiers, no second naming scheme) + N days to exam · week W from the end + this week's focus.
   Zero AI calls, zero quota impact, works free/logged out; zero new DATA fields (read-only).
   "This week" = rolling 7 days (today → today+6) — prep is anchored to the exam date; natural weeks (starting Monday) mismatch sprint rhythm.
   🔴 "This week's focus" aggregates **AI-generated items only** (gen === PLAN_GEN_TAG, with module);
      manual items only have text and no module; guessing by regex is the old 10/5 "jumped to wrong module" bug, so they're explicitly excluded (she agreed 10/12).
   Three boundaries: no exam date set → guide to settings; exam already over (daysLeft<0) → hide the whole bar; no AI items this week → hide only the focus section. */
/* PLAN-ENTRY-VISIBLE-1 (10-30 A2): add "Edit / Delete" buttons to task rows in the visible skeleton.
   What she sees is the .m-page skeleton (the old card is entirely hidden); edit/delete used to exist only in the old card's .plan-item
   — meaning the visible UI had no such entries at all, not "clicking does nothing" but simply absent.
   Approach: no separate editor; in this row, replace .m-t with an input (same semantics as the old card's startEdit:
   Enter/blur saves, Esc cancels); after saving go through hubSave() + render(). */
/* Task filter (All / To do / Done) — pure front-end visibility, no data writes.
   PLANS-REDESIGN-CODE-1: in her final design, the task header's right side has exactly these three buttons. Implementation only toggles display;
   order always follows DATA's original order (no reordering, avoiding the confusion of "task order changes when I click a filter"). */
function applyTaskFilter(taskCard, items){
  var list = document.getElementById('mkTaskList');
  var filterEl = document.getElementById('mkFilter');
  if(!list || !filterEl) return;
  var cur = 'all';
  try{ cur = sessionStorage.getItem('hub_plan_taskfilter') || 'all'; }catch(e){}
  /* 11-12 PLANS-TRIM-1: with fewer than two tasks the filter is meaningless and can hide the only task
     (previously: after selecting "Done" and re-entering, the filter button row is collapsed again, leaving no button to switch back).
     Always fall back to "All" and clear the stale filter state in the session, so tasks are always visible. */
  if(items.length < 2){
    cur = 'all';
    try{ sessionStorage.removeItem('hub_plan_taskfilter'); }catch(e){}
  }
  var rows = list.querySelectorAll('.m-task');
  items.forEach(function(it, idx){
    var row = rows[idx];
    if(!row) return;
    var show = cur === 'all' || (cur === 'done' ? !!it.done : !it.done);
    if(show) row.removeAttribute('data-mfiltered');
    else row.setAttribute('data-mfiltered', '1');
  });
  /* Based on whether any visible rows remain after filtering, decide whether to show the "none in this category" hint */
  var any = items.some(function(it){ return cur === 'all' || (cur === 'done' ? !!it.done : !it.done); });
  var emptyEl = document.getElementById('mkEmpty');
  if(emptyEl && items.length){
    emptyEl.hidden = any;
    if(!any){
      var b = emptyEl.querySelector('b'), sp = emptyEl.querySelector('span:not(.m-empty-ic)');
      if(b) b.textContent = cur === 'done' ? '还没有完成的任务' : '这一类都做完了';
      if(sp) sp.textContent = cur === 'done' ? '勾掉一条就会出现在这里。' : '切回「全部」看看今天的安排。';
    }
  }
  Array.prototype.forEach.call(filterEl.querySelectorAll('.m-fbtn'), function(b2){
    var on = b2.getAttribute('data-mfilter') === cur;
    b2.classList.toggle('active', on);
    b2.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

/* Task row structure (draft 2/3 aligned to the SSR final design):
     [checkbox] [title / second-line meta (subject · N minutes · carried from yesterday)] [Practice →] [Edit Delete]
   🔴 The title is still .m-t and the subject is still .m-tagline — regression probes and other scripts read values by these two class names;
      renaming them would break other people's assertions. Here we only **wrap them** in .m-taskbody / .m-tmeta; class names unchanged.
   🔴 The minute count is an "estimate scraped from the task text", not a user-entered field (planMinOf only recognizes the "N minutes" pattern);
      if it can't be scraped, omit the whole segment — don't invent a number. */
function skeletonRowHtml(){
  return '<span class="m-cb"></span>'
       + '<span class="m-taskbody">'
       +   '<span class="m-t"></span>'
       +   '<span class="m-tmeta">'
       +     '<span class="m-tagline"></span>'
       +     '<span class="m-tmin"></span>'
       +     '<span class="m-tcarry" hidden>昨天顺延</span>'
       +   '</span>'
       + '</span>'
       + '<span class="m-jmp">去练 <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m10 6 6 6-6 6"/></svg></span>'
       + '<span class="m-act">'
       +   '<button type="button" class="m-actbtn" data-mkedit title="编辑" aria-label="编辑">✎</button>'
       +   '<button type="button" class="m-actbtn" data-mkdel title="删除" aria-label="删除">✕</button>'
       + '</span>';
}

/* Inline editing: replace .m-t with an input; semantics follow the old card's startEdit (Enter/blur saves, Esc cancels) */
function skeletonEdit(row, item, date){
  if(!row || !item) return;
  if(row.querySelector('.m-editinput')) return;
  /* Draft 2/3: the title is now wrapped in .m-taskbody (with the meta line below it).
     When editing, replace the **whole body** with the input — replacing only .m-t would leave "subject · minutes" hanging below the input,
     looking like two sets of content side by side. On cancel/save, restore the body as it was. */
  var body = row.querySelector('.m-taskbody');
  var t = row.querySelector('.m-t');
  if(!body || !t) return;
  var input = document.createElement('input');
  input.type = 'text';
  input.className = 'm-editinput';
  input.value = item.text || '';
  body.replaceWith(input);
  input.focus();
  input.select();
  var cancelled = false, done = false;
  function finish(save){
    if(done) return;   /* After Enter saves, render() replaces the node, and the subsequent blur enters again → block it outright */
    done = true;
    var v = input.value.trim();
    var back = document.createElement('span');
    back.className = 'm-taskbody';
    var backT = document.createElement('span');
    backT.className = 'm-t';
    var backMeta = document.createElement('span');
    backMeta.className = 'm-tmeta';
    back.appendChild(backT); back.appendChild(backMeta);
    var cur = (typeof getPlan === 'function') ? getPlan(date) : null;
    var it = cur && cur.items ? cur.items.filter(function(x){ return x.id === item.id; })[0] : null;
    if(save && v && it && v !== it.text){
      it.text = v; it.updatedAt = Date.now();
      routeMarkTaskProtected(item.id);   // T-12: user edited the text → protect
      hubSave();
    }
    backT.textContent = (it ? it.text : v) || '';
    input.replaceWith(back);
    /* Saving goes through render() for a full redraw (meta, minutes, and carried flag aligned together);
       canceling restores the meta manually — not rendering is to avoid losing "the row just clicked". */
    if(save){ render(); }
    else{
      var lab3 = it && it.module && typeof moduleLabelOf === 'function' ? moduleLabelOf(it.module) : '';
      var tag3 = document.createElement('span');
      tag3.className = 'm-tagline'; tag3.textContent = lab3; tag3.style.display = lab3 ? '' : 'none';
      backMeta.appendChild(tag3);
      var min3 = it ? ((typeof it.min === 'number' && it.min) || (typeof planMinOf === 'function' ? planMinOf(it.text) : 0)) : 0;
      if(min3){ var m3 = document.createElement('span'); m3.className = 'm-tmin'; m3.textContent = min3 + ' 分钟'; backMeta.appendChild(m3); }
      if(it && it.carried){ var c3 = document.createElement('span'); c3.className = 'm-tcarry'; c3.textContent = '昨天顺延'; backMeta.appendChild(c3); }
    }
  }
  input.addEventListener('blur', function(){ if(!cancelled) finish(true); }, {once:true});
  input.addEventListener('keydown', function(e){
    e.stopPropagation();
    if(e.key === 'Enter'){ e.preventDefault(); if(!cancelled) finish(true); }
    else if(e.key === 'Escape'){ e.preventDefault(); cancelled = true; finish(false); }
  });
}

/* ═══ P-1R2 (10-25) skeleton wired to real data ═══
   Only three things, all "set text / set attributes" on existing nodes:
     ① phase bar .m-phase — same semantics as renderPhaseBar() (examCountdown + diagPhaseOf + AI item aggregation)
     ② progress 3/7 + progress bar — exactly the same done/total/pct as in renderList
     ③ task rows .m-task — rebuilt from the items of today's entry in DATA.plans (count/copy/checked state/module tag/direct link)
   🔴 Structure unchanged: .m-task's class name combination (m-task / m-done / m-cb / m-t / m-tagline / m-jmp) matches the 1:1 baseline.
   🔴 The diagnosis card .m-dg is not wired here — it's managed by renderDiagEntry() (the #diagRoot set);
      this batch only aligns its "not done yet / done" copy with DATA.settings.diagnosis.
   ⚠️ The skeleton is "4 static placeholder rows": don't draw more when real tasks are fewer than 4, and append by real count when more than 4
      (append isomorphic nodes with class names copied; the 1:1 baseline takes the first row, so it's unaffected). */
function syncSkeleton(date, isToday, items, done, total, pct){
  var mk = document.getElementById('mkToday');
  if(!mk) return;

  /* ── ① Phase bar ──
     PLANS-REDESIGN-CODE-1: in the new skeleton .m-phase keeps only two segments, "phase capsule + days to exam";
     "this week's focus" moved to the date bar sub-line (#mkDateSub, filled in ② below). Originally this read the focus segment via
     span:nth-child(3); the new structure has no third span → null would silently skip, so focusEl became
     "use it if present, skip if not", and the check still lands only on chip/timeEl. */
  var phWrap = mk.querySelector('.m-phase');
  if(phWrap){
    var cd = (typeof examCountdown === 'function') ? examCountdown() : null;
    var chip = phWrap.querySelector('.m-chip');
    var timeEl = phWrap.querySelector('.m-phatime') || phWrap.querySelector('span:nth-child(2)');
    var focusEl = phWrap.querySelector('.m-phafocus');
    /* 🔴 PLAN-SKELETON-FAKE-1 (10-29 A2): this used to be a `return`.
       It exited **the entire syncSkeleton**, not just this block — so users without an exam date
       (new users, and every account that hasn't filled in a date) skipped the later "② date + progress", "③ task rows",
       and "④ diagnosis card" sections entirely, and the visible skeleton stayed frozen forever on the fake data hardcoded in plans.html:
       date always "10-24 · Friday", progress always "3/7 · 43%", task rows always
       "Vocabulary: List 7 review / Listening P1 one intensive listen / Speaking P2 practice 3 cue cards / Writing Task 1 one chart".
       She could open the plan page casually and see someone else's tasks and October 24 — exactly the kind of "hit it just by using the site" bug.
       Fix: wrap the "only draw when there's an exam date" part in an if; with no date, skip only the phase bar block,
       and let progress/tasks/diagnosis continue as usual (the original comment said exactly this; the code didn't match the comment). */
    if(!cd || !cd.hasExam || cd.daysLeft == null){
      if(chip) chip.textContent = '备考中';
      if(timeEl) timeEl.innerHTML = '还没设考试日期 · <a href="settings.html" style="color:var(--p600);font-weight:650">去设置 →</a>';
      if(focusEl) focusEl.textContent = '';
    }else{
      var days = cd.daysLeft;
      var ph = (typeof diagPhaseOf === 'function') ? diagPhaseOf(days) : null;
      var week = Math.max(1, Math.ceil(days / 7));
      if(chip) chip.textContent = ph ? ph.label : '备考中';
      if(timeEl) timeEl.innerHTML = '距考试 <b>' + days + '</b> 天 · 倒数第 ' + week + ' 周';
      /* This week's focus: exactly the same set as renderPhaseBar (aggregates AI-generated items only; manual items have no module and don't participate) */
      if(focusEl){
        var focusTxt = '';
        try{
          var tk = todayKey(), keys = [];
          for(var i = 0; i < 7; i++) keys.push(addDays(tk, i));
          var cnt = {};
          (DATA.plans || []).forEach(function(p2){
            if(!p2 || keys.indexOf(p2.date) === -1) return;
            (p2.items || []).forEach(function(it){
              if(!it || it.gen !== PLAN_GEN_TAG || !it.module) return;
              cnt[it.module] = (cnt[it.module] || 0) + 1;
            });
          });
          var top = Object.keys(cnt).sort(function(a, b){ return cnt[b] - cnt[a]; }).slice(0, 2);
          if(top.length) focusTxt = top.map(moduleLabelOf).join(' · ');
        }catch(e){}
        focusEl.innerHTML = focusTxt ? ('本周重点：<b>' + focusTxt + '</b>') : '';
        focusEl.style.display = focusTxt ? '' : 'none';
      }
    }
  }

  /* ── ② Date bar + today's progress ──
     PLANS-REDESIGN-CODE-1 (10-31): in the new skeleton the date bar and progress are no longer a section inside one .m-mcard;
     they became an independent .m-datebar below the page header + .m-summary at the top of the main column. Container lookup now uses the id (#mkSumCard),
     no longer an index like cards[0] — once the structure changes, an index silently points at the wrong card (the direct cause of this refactor). */
  var dt = new Date(date + 'T00:00:00');
  var wk = ['周日','周一','周二','周三','周四','周五','周六'][dt.getDay()] || '';
  var dateRow = document.getElementById('mkDateRow');
  if(dateRow){
    var dtext = dateRow.querySelector('.m-datetext');
    var dtag = document.getElementById('mTodayTag');
    if(dtext) dtext.textContent = (dt.getMonth() + 1) + '月' + dt.getDate() + '日 · ' + wk;
    if(dtag) dtag.hidden = !isToday;
  }
  /* Date sub-line = this week's focus (same semantics as the phase bar: aggregates AI-generated items only) */
  var dateSub = document.getElementById('mkDateSub');
  if(dateSub){
    var focusTxt2 = '';
    try{
      var tk2 = todayKey(), keys2 = [];
      for(var q = 0; q < 7; q++) keys2.push(addDays(tk2, q));
      var cnt2 = {};
      (DATA.plans || []).forEach(function(p3){
        if(!p3 || keys2.indexOf(p3.date) === -1) return;
        (p3.items || []).forEach(function(it2){
          if(!it2 || it2.gen !== PLAN_GEN_TAG || !it2.module) return;
          cnt2[it2.module] = (cnt2[it2.module] || 0) + 1;
        });
      });
      var top2 = Object.keys(cnt2).sort(function(a, b){ return cnt2[b] - cnt2[a]; }).slice(0, 2);
      if(top2.length) focusTxt2 = top2.map(moduleLabelOf).join(' · ');
    }catch(e){}
    /* 11-12 PLANS-TRIM-1: the date sub-line appears only when there really is a focus for this week;
       with no focus, leave it empty and hidden, no longer repeating the big line above with date plus weekday. */
    dateSub.textContent = focusTxt2 ? ('本周重点：' + focusTxt2) : '';
    dateSub.hidden = !focusTxt2;
  }
  /* Task section title: whichever day you page to, write that day (PLAN-VISIBLE-4, 11-02).
     The h2 in plans.html used to be hardcoded as "Today's tasks", and syncSkeleton never touched it —
     paging to 11-01 still showed "Today's tasks" while the date bar had changed — two places contradicting each other (her words: "a very obvious bug").
     ⚠️ Use the fixed wording "Today's tasks" only when isToday; for other days write "Tasks for Month X Day X",
        same format as the date bar's .m-datetext (even within the same month, don't omit the month, avoiding the "1st's tasks" ambiguity). */
  var th2 = document.getElementById('mkTaskHeading');
  if(th2) th2.textContent = isToday ? '今天' : ((dt.getMonth() + 1) + ' 月 ' + dt.getDate() + ' 日');
  var taskCountEl = document.getElementById('mkTaskCount');
  if(taskCountEl) taskCountEl.textContent = total ? (total + ' 项') : '';
  var mdt = document.getElementById('mkDayToday');
  if(mdt) mdt.hidden = isToday;

  var sumCard = document.getElementById('mkSumCard');
  /* 11-12 PLANS-TRIM-1: with 0 tasks, collapse the whole progress card (0/0 items, 0% complete, empty progress bar);
     the empty state is stated once in mkEmpty only, not stacked in four places on one screen; with tasks it shows as usual. */
  if(sumCard) sumCard.hidden = !total;
  if(sumCard){
    var remaining = Math.max(0, total - done);
    var firstPending = items.filter(function(it){ return it && !it.done; })[0];
    var planMin = 0, doneMin = 0;
    items.forEach(function(it3){
      var mMin = (typeof it3.min === 'number' && it3.min) || (typeof planMinOf === 'function' ? planMinOf(it3.text) : 0);
      planMin += mMin;
      if(it3.done) doneMin += mMin;
    });
    var remainMin = Math.max(0, planMin - doneMin);

    var nextTitle = document.getElementById('mkNextTitle');
    var nextMeta = document.getElementById('mkNextMeta');
    var nextBtn = document.getElementById('mkNextBtn');
    var nextBtnText = document.getElementById('mkNextBtnText');
    if(firstPending){
      var firstRaw = String(firstPending.text || '未命名任务');
      /* The main card title holds only the task itself; "20 minutes" is already in the top-right stats, so it isn't repeated in the title.
         Task rows likewise move the trailing minutes to the sub-line; the body text itself is unchanged word for word. */
      var firstClean = firstRaw.replace(/\s*[（(]?\d+\s*分钟[）)]?\s*$/,'').trim() || firstRaw;
      if(nextTitle) nextTitle.textContent = firstClean;
      var metaParts = [];
      var subj = (typeof planSubjectLabel === 'function') ? planSubjectLabel(firstPending) : '';
      if(subj) metaParts.push(subj);
      var fromTitle = (typeof planMinOf === 'function') ? planMinOf(firstPending.text) : 0;
      var firstMin = (typeof firstPending.min === 'number' && firstPending.min) ? firstPending.min : fromTitle;
      if(firstMin) metaParts.push(firstMin + ' 分钟');
      if(nextMeta) nextMeta.textContent = metaParts.join(' · ') || '待完成';
      var j0 = (typeof planGenJump === 'function') ? planGenJump(firstPending) : null;
      if(nextBtn){
        nextBtn.hidden = false;
        nextBtn.setAttribute('data-jump', j0 ? '1' : '0');
      }
      if(nextBtnText) nextBtnText.textContent = j0 ? '开始练习' : '去做这一项';
    }else{
      if(nextTitle) nextTitle.textContent = '今天的任务都做完了';
      if(nextMeta) nextMeta.textContent = '清单已清空，可以休息一下。';
      if(nextBtn) nextBtn.hidden = true;
    }

    var remainNum = document.getElementById('mkRemainNum');
    var remainUnit = document.getElementById('mkRemainUnit');
    if(remainNum) remainNum.textContent = remainMin ? String(remainMin) : (planMin ? '0' : '—');
    if(remainUnit) remainUnit.textContent = planMin ? '分钟剩余' : '未标时长';
    var openCount = document.getElementById('mkOpenCount');
    var donePct = document.getElementById('mkDonePct');
    if(openCount) openCount.textContent = remaining ? (remaining + ' 项待完成') : '全部完成';
    if(donePct) donePct.textContent = done + '/' + total + ' 已完成';

    var bar = sumCard.querySelector('.m-bar i');
    if(bar) bar.style.width = Math.round(pct) + '%';
    var barWrap = sumCard.querySelector('.m-bar');
    if(barWrap) barWrap.setAttribute('aria-valuenow', String(Math.round(pct)));

    /* Main card buttons only do real things: if navigation is possible, jump to the corresponding study page; if not, return to that row — never pretend to "start practice". */
    if(nextBtn && !nextBtn.__mkNextBound){
      nextBtn.__mkNextBound = true;
      nextBtn.addEventListener('click', function(){
        var cur = (typeof getPlan === 'function') ? getPlan(date) : null;
        var list = (cur && cur.items) || [];
        var idx = -1, i = 0;
        for(i = 0; i < list.length; i++){ if(list[i] && !list[i].done){ idx = i; break; } }
        if(idx < 0) return;
        var j = (typeof planGenJump === 'function') ? planGenJump(list[idx]) : null;
        if(j && j.file){
          if(typeof window.hubSoftGo === 'function') window.hubSoftGo(j.file, j.open || null);
          else location.href = j.file + (j.open ? ('?' + j.open) : '');
          return;
        }
        var allBtn = document.querySelector('#mkFilter [data-mfilter="all"]');
        if(allBtn && !allBtn.classList.contains('active')) allBtn.click();
        var rowEl = document.getElementById('mkTaskList');
        var rows0 = rowEl ? rowEl.querySelectorAll('.m-task') : [];
        if(rows0[idx]){
          rows0[idx].scrollIntoView({ behavior:'smooth', block:'center' });
          rows0[idx].classList.add('m-next-flash');
          setTimeout(function(){ rows0[idx].classList.remove('m-next-flash'); }, 1400);
        }
      });
    }
  }

  /* Carried-over hint (shown only when carried is present) */
  var carry = document.getElementById('mkCarry');
  if(carry){
    var carriedN = items.filter(function(i){ return i && i.carried; }).length;
    carry.hidden = !carriedN;
    var carryTx = carry.querySelector('.m-carry-tx');
    if(carryTx && carriedN) carryTx.innerHTML = '<b>' + carriedN + ' 项任务从昨天顺延</b>，已排在今天前面；没做完也不会丢。';
  }

  /* ── ③ Task rows ── */
  var taskCard = document.getElementById('mkTaskCard');
  var taskList = document.getElementById('mkTaskList');
  if(taskCard && taskList){
    var rows = taskList.querySelectorAll('.m-task');
    if(rows.length !== items.length){
      taskList.innerHTML = items.map(function(){ return '<div class="m-task">' + skeletonRowHtml() + '</div>'; }).join('');
      rows = taskList.querySelectorAll('.m-task');
    }
    items.forEach(function(it, idx){
      var row = rows[idx];
      if(!row){
        /* More than the skeleton placeholder count → append isomorphic nodes (class names copied verbatim) */
        row = document.createElement('div');
        row.className = 'm-task';
        row.innerHTML = skeletonRowHtml();
        taskList.appendChild(row);
      }
      /* 🔴 PLAN-SKELETON-STALE-1 (10-29 A2): this line must be added.
         The "hide extra placeholder rows" logic below sets unused skeleton rows to style.display='none',
         and this code **never restored display** → once a render had few tasks (0 or 1), those rows were permanently welded to none;
         after adding tasks and re-entering the page, the text was written in but the rows still didn't show. */
      row.style.display = '';
      row.classList.toggle('m-done', !!it.done);
      var cb = row.querySelector('.m-cb');
      if(cb) cb.setAttribute('aria-checked', it.done ? 'true' : 'false');
      var t = row.querySelector('.m-t');
      if(t){
        var titleFull = String(it.text || '');
        /* Minutes uniformly go on the line below; the title keeps only the task itself (the design says "Speaking P2 material threading / Speaking · 20 minutes").
           Only the trailing "N minutes" is moved; the task body text is unchanged word for word. */
        t.textContent = titleFull.replace(/\s*[（(]?\d+\s*分钟[）)]?\s*$/,'').trim() || titleFull;
      }
      var tag = row.querySelector('.m-tagline');
      if(tag){
        /* Draft 3: switch to planSubjectLabel — moduleLabelOf('practice') used to print raw English */
        var lab2 = (typeof planSubjectLabel === 'function') ? planSubjectLabel(it) : (it.module || '');
        tag.textContent = lab2;
        tag.style.display = lab2 ? '' : 'none';
      }
      /* Minutes: show a separate small segment only when the title doesn't already contain minutes.
         🔴 This check can't be skipped — for manually added tasks, the minutes are already written in the title
            ("Listening P1 one intensive listen 30 minutes"); adding another "30 minutes" line below says the same thing twice.
            The screenshot from testing showed exactly this duplication. AI-generated item text also always contains minutes, so same logic, no duplication.
             Only show when it.min has a value and the title doesn't mention minutes. */
      var tmin = row.querySelector('.m-tmin');
      if(tmin){
        var fromText = (typeof planMinOf === 'function') ? planMinOf(it.text) : 0;
        var mins = (typeof it.min === 'number' && it.min) ? it.min : fromText;
        var showMin = !!mins;
        tmin.textContent = showMin ? (mins + ' 分钟') : '';
        tmin.style.display = showMin ? '' : 'none';
      }
      /* Carried flag: the few items auto-moved because they weren't finished yesterday; the design labels them "carried from yesterday" */
      var tcarry = row.querySelector('.m-tcarry');
      if(tcarry) tcarry.hidden = !it.carried;
      var jmp = row.querySelector('.m-jmp');
      if(jmp){
        var j = (typeof planGenJump === 'function') ? planGenJump(it) : null;
        jmp.style.display = j ? '' : 'none';
        if(j && !jmp.__p1r2Bound){
          jmp.__p1r2Bound = true;
          jmp.addEventListener('click', function(ev){
            ev.stopPropagation();
            var cur = (typeof planGenJump === 'function') ? planGenJump(it) : null;
            if(!cur) return;
            if(typeof window.hubSoftGo === 'function') window.hubSoftGo(cur.file, cur.open || null);
            else location.href = cur.file + (cur.open ? ('?' + cur.open) : '');
          });
        }
      }
      /* PLAN-ENTRY-VISIBLE-1: every row needs edit / delete (including the static skeleton rows in the HTML) */
      var act = row.querySelector('.m-act');
      if(!act){
        act = document.createElement('span');
        act.className = 'm-act';
        act.innerHTML = '<button type="button" class="m-actbtn" data-mkedit title="编辑" aria-label="编辑">✎</button>'
                      + '<button type="button" class="m-actbtn" data-mkdel title="删除" aria-label="删除">✕</button>';
        row.appendChild(act);
      }
      /* Bind only once; at handling time, fetch the item by "which row this currently is" to avoid closures capturing stale arrays */
      if(!row.__mkActs){
        row.__mkActs = true;
        act.addEventListener('click', function(ev){
          var b2 = ev.target && ev.target.closest ? ev.target.closest('.m-actbtn') : null;
          if(!b2) return;
          ev.stopPropagation();
          var cur0 = (typeof getPlan === 'function') ? getPlan(date) : null;
          var list0 = (cur0 && cur0.items) || [];
          var k0 = Array.prototype.indexOf.call(taskList.querySelectorAll('.m-task'), row);
          var it0 = list0[k0];
          if(!it0) return;
          if(b2.hasAttribute('data-mkdel')){
            if(typeof deleteItem === 'function') deleteItem(it0.id);
          }else{
            skeletonEdit(row, it0, date);
          }
        });
      }
      /* Click the whole row = check/uncheck (same semantics as the old .plan-item checkbox) */
      if(!row.__p1r2Toggle){
        row.__p1r2Toggle = true;
        row.addEventListener('click', function(ev){
          if(ev.target && ev.target.closest && ev.target.closest('.m-jmp')) return;
          if(ev.target && ev.target.closest && ev.target.closest('.m-act')) return;
          if(ev.target && ev.target.tagName === 'INPUT') return;
          var cur = (typeof getPlan === 'function') ? getPlan(date) : null;
          var list = (cur && cur.items) || [];
          var k = Array.prototype.indexOf.call(taskList.querySelectorAll('.m-task'), row);
          var target = list[k];
          if(target && typeof toggleItem === 'function') toggleItem(target.id);
        });
      }
    });
    /* Extra placeholder rows (fewer real tasks than the skeleton) → hide, leave no blank rows */
    for(var ri = items.length; ri < rows.length; ri++) rows[ri].style.display = 'none';

    /* The first to-do is visually highlighted, matching the "Do this first" main card above.
       Only add a class; don't change DOM order: the check/edit handlers below still index into items, so no wrong task is clicked. */
    var firstOpenIdx = -1;
    for(var fi = 0; fi < items.length; fi++){ if(items[fi] && !items[fi].done){ firstOpenIdx = fi; break; } }
    for(var rj = 0; rj < rows.length; rj++) rows[rj].classList.remove('m-next');
    if(firstOpenIdx >= 0 && rows[firstOpenIdx]) rows[firstOpenIdx].classList.add('m-next');

    /* Empty state: when there are no tasks at all, replace the whole task list with two honest empty-state lines */
    var emptyEl = document.getElementById('mkEmpty');
    if(emptyEl) emptyEl.hidden = items.length > 0;
    if(!items.length){
      taskList.style.display = 'none';
      var emptyB = emptyEl && emptyEl.querySelector('b');
      var emptyS = emptyEl && emptyEl.querySelector('span:not(.m-empty-ic)');
      if(emptyB) emptyB.textContent = isToday ? '今天还没有任务' : ((dt.getMonth() + 1) + ' 月 ' + dt.getDate() + ' 日还没有任务');
      if(emptyS) emptyS.textContent = '从一件具体的小事开始，做完就在这里打勾。';
    }
    else taskList.style.display = '';

    /* Filter (All / To do / Done) — pure front-end filtering, no data changes.
       When there's nothing to filter (just a row of filter buttons above an empty area) it's more confusing, so hide the whole row when there are 0 tasks. */
    var filterEl = document.getElementById('mkFilter');
    if(filterEl) filterEl.hidden = items.length < 2;
    applyTaskFilter(taskCard, items) ;
  }

  /* ── ④ Right column: today's time allocation ──
     PLANS-REDESIGN-CODE-1 draft 3 (10-31, per design/plan-redesign-SSR-2026-10-30.html):
     genuinely computed from each task's module + min; hide the whole card when there's no computable data — don't print fake stats like "0 minutes".
     min prefers item.min (all AI-generated items have it); otherwise guess from "N minutes" in the text (planMinOf). */
  renderTimeSplit(items);
  planArrangeWorkspace();

  /* ── ⑤ Diagnosis card ──
     PLANS-REDESIGN-CODE-1 (10-31): the new skeleton **no longer** contains that hand-written fake diagnosis card (.m-dg).
     It used to be visible at the same time as the real diagnosis card rendered by #diagRoot at the page bottom → two "Exam prep diagnosis" blocks on the page,
     and the fake card always said "not done yet", even for accounts that had actually done a diagnosis.
     Now diagnosis is only the real feature under #diagRoot; its copy is no longer changed here (it renders correctly on its own). */
}

/* PLANS-REDESIGN-CODE-1 draft 3 (10-31): right column "Today's time allocation".
   Only one data source: each task's own module + min — no inventing, no forcing fixed four-subject ratios.
   · Hand-written tasks without a module (e.g. "review wrong answers") don't enter the subject bars, only the total duration
   · No computable data at all → hide the whole card (her red line: no hardcoded demo data on the site)
   · module Chinese names go through moduleLabelOf (same MODULES source as task row tags and the homepage) */
function renderTimeSplit(items){
  var card = document.getElementById('mkTimeCard');
  if(!card) return;
  var byMod = {}, total = 0;
  (items || []).forEach(function(it){
    if(!it) return;
    var m = (typeof it.min === 'number' && it.min) || (typeof planMinOf === 'function' ? planMinOf(it.text) : 0);
    if(!m) return;
    total += m;
    /* Group by **subject**, not by module key: under practice, listen/read/mock are different subjects;
       grouping by module would merge "Listening" and "Reading" into one "Practice" bar, defeating the purpose of the subject breakdown. */
    var sub = (typeof planSubjectLabel === 'function') ? planSubjectLabel(it) : '';
    if(sub) byMod[sub] = (byMod[sub] || 0) + m;
  });
  if(!total){ card.hidden = true; return; }
  card.hidden = false;

  var totEl = document.getElementById('mkTimeTotal');
  if(totEl){
    var h = Math.floor(total / 60), mi = total % 60;
    var parts = [];
    if(h) parts.push('<strong>' + h + '</strong><span>小时</span>');
    if(mi) parts.push('<strong>' + mi + '</strong><span>分钟</span>');
    totEl.innerHTML = parts.join('');
  }

  var keys = Object.keys(byMod).sort(function(a, b){ return byMod[b] - byMod[a]; });
  var stack = document.getElementById('mkTimeStack');
  if(stack){
    /* The stacked bar allocates width proportionally to minutes using flex-grow rather than percentages, avoiding rounding pushing past 100% with many subjects. */
    stack.innerHTML = keys.length ? keys.map(function(k, i){
      return '<i class="m-ts m-ts-c' + (i % 4) + '" style="flex:' + byMod[k] + ' 1 0"></i>';
    }).join('') : '';
  }
  var wrap = document.getElementById('mkTimeSplit');
  if(wrap){
    if(!keys.length){
      /* Total duration exists but no task has a subject (all hand-written items) → don't draw an empty bar; state the fact plainly */
      wrap.innerHTML = '<p class="m-timesplit-na">这些任务还没标科目，先把它们做完就是最好的安排。</p>';
    }else{
      wrap.innerHTML = keys.map(function(k, i){
        var v = byMod[k];
        return '<div class="m-trow"><span class="m-tdot m-ts-c' + (i % 4) + '"></span>'
             + '<span class="m-tlab">' + escapeHtml(k) + '</span>'
             + '<span class="m-tmin">' + v + ' 分钟</span></div>';
      }).join('');
    }
  }

  var kick = document.getElementById('mkTimeKicker');
  if(kick) kick.textContent = '按今天的任务算出 ' + total + ' 分钟' + (keys.length ? '' : '（未标科目）');
}

function renderPhaseBar(){
  var host = document.getElementById('phaseBar');
  if(!host) return;

  var cd = (typeof examCountdown === 'function') ? examCountdown() : null;
  // Boundary ①: no exam date set → guidance copy (wording style follows the homepage hero-setdate precedent)
  if(!cd || !cd.hasExam || cd.daysLeft == null){
    host.hidden = false;
    host.className = 'phase-bar';
    host.innerHTML = '<div class="pb-line"><span class="pb-empty">还没设考试日期，阶段规划会按天倒数 '
      + '<a href="settings.html">去设置 →</a></span></div>';
    return;
  }
  // Boundary ②: exam already over → hide the whole bar (phases are meaningless; don't take up space)
  if(cd.daysLeft < 0){ host.hidden = true; host.innerHTML = ''; return; }

  var days = cd.daysLeft;
  var ph = (typeof diagPhaseOf === 'function') ? diagPhaseOf(days) : null;
  var week = Math.max(1, Math.ceil(days / 7));

  // This week's focus: AI-generated items within the rolling 7 days, aggregated by module count
  var focusHtml = '';
  try{
    var tk = todayKey();
    var keys = [];
    for(var i = 0; i < 7; i++) keys.push(addDays(tk, i));
    var cnt = {};
    (DATA.plans || []).forEach(function(p){
      if(!p || keys.indexOf(p.date) === -1) return;
      (p.items || []).forEach(function(it){
        if(!it || it.gen !== PLAN_GEN_TAG || !it.module) return;
        cnt[it.module] = (cnt[it.module] || 0) + 1;
      });
    });
    var top = Object.keys(cnt).sort(function(a, b){ return cnt[b] - cnt[a]; }).slice(0, 2);
    if(top.length){
      focusHtml = '<span class="pb-focus">本周重点：<b>' + top.map(moduleLabelOf).join(' · ') + '</b></span>';
    }
  }catch(e){}

  // Boundary ③: no AI items → focusHtml is empty, the focus section isn't rendered (phase + time as usual)
  host.hidden = false;
  host.className = 'phase-bar';
  host.innerHTML = '<div class="pb-line">'
    + '<span class="pb-badge ph-' + (ph ? ph.k : 'foundation') + '">' + (ph ? ph.label : '备考中') + '</span>'
    + '<span class="pb-time">距考试 ' + days + ' 天 · 倒数第 ' + week + ' 周</span>'
    + focusHtml
    + '</div>';
}
/* module id → Chinese subject name (reuses data.js MODULES' name, same source as the sidebar/homepage).
   ⚠️ Don't use sprint.js's LABEL table (it's inside its IIFE, inaccessible from outside); if unavailable, fall back to the id itself. */
function moduleLabelOf(id){
  try{
    for(var i = 0; i < (MODULES || []).length; i++){
      if(MODULES[i].id === id) return MODULES[i].name;
    }
  }catch(e){}
  return id;
}

/* PLANS-REDESIGN-CODE-1 note 3 (10-31): a task's module has two sources; the Chinese label can't just look up MODULES.
   ① Hand-written tasks: no module field (not counted as a subject)
   ② AI-generated tasks: module uses the planGenJump / PLAN_WL key set — practice / speaking /
      materials / writing / words / corpus; **these are NOT MODULES ids**.
      Verified: moduleLabelOf('practice') returns 'practice' verbatim, so the task row's right-side label prints English,
      and the right column's subject bar shows half-Chinese-half-English things like "practice 25 minutes".
   ⇒ Map by the AI key set first; fall back to MODULES on a miss (hand-written tasks with a subject id will still work).
      practice also needs splitting by action: listen/read/mock are listening/reading; the rest is word memorization (same convention as planGenJump). */
function planSubjectLabel(item){
  if(!item) return '';

  /* Hand-written tasks have no module, but the title usually already names the subject ("Speaking P2 material drill 20 minutes").
   Without this inference layer, the task row gets no subject label and the right column's time allocation disappears entirely.
   Detect by title keywords first; if nothing matches, leave it empty — don't force in "Other". */
  if(!item.module){
    var raw = String(item.text || '');
    if(/口语|素材|串题|Part\s*2|P2|P1/i.test(raw)) return '口语';
    if(/写作|作文|Task\s*2|Task\s*1|提纲/i.test(raw)) return '写作';
    if(/听力|精听|听写|Section\s*\d|S[1-4]/i.test(raw)) return '听力';
    if(/阅读|真题|Passage|Reading/i.test(raw)) return '阅读';
    if(/单词|词汇|词库|背词/i.test(raw)) return '背单词';
    return '';
  }

  /* 🔴 This table must live **inside** the function body — it can't be hoisted to a module-level var.
   Reason: this page registers ready() at line 367, and when a defer script runs, readyState is already
   'interactive' → ready() runs its callback **synchronously**; at that moment this script hasn't yet reached
   the var assignment statement after the function definition. Function declarations hoist wholesale so the call works, but the var value is undefined,
   and any access throws a TypeError (verified: on the first frame the whole syncSkeleton block is silently swallowed by try/catch,
   task rows and the right column render nothing — looks like "the change didn't take effect"). */
  var LABEL = {
    practice:'练习', speaking:'口语', materials:'口语素材',
    writing:'写作', words:'背单词', corpus:'长难句'
  };

  var m = String(item.module);
  if(m === 'practice'){
    var act = String(item.action || '');
    var txt = String((item.params && item.params.text) || item.text || '');
    if(/listen/i.test(act) || /听力|精听|听写/.test(txt)) return '听力';
    if(/read/i.test(act) || /阅读/.test(txt)) return '阅读';
    if(/mock/i.test(act) || /模考/.test(txt)) return '模考';
    if(/单词|词汇|词库|背词/.test(txt)) return '背单词';
    return '练习';
  }
  return LABEL[m] || moduleLabelOf(m);
}

function getPlan(date){ return DATA.plans.find(p => p.date === date); }

function ensurePlan(date){
  let p = getPlan(date);
  if(!p){ p = { id: uid(), date, items: [] }; DATA.plans.push(p); }
  return p;
}

/* PLAN-ENTRY-VISIBLE-1 (10-30 A2): optional input source.
   The visible skeleton's add row is #mkAddText; the old card's is #planText (whole card hidden, users can't see it).
   Both entries share the same data logic, only the place they read the value differs — without a param it still reads #planText, so old behavior is unchanged. */
function planInputEl(src){ return (src && typeof src.value === 'string') ? src : $('#planText'); }

function addItem(src){
  const _src = planInputEl(src);
  if(!_src) return;
  const raw = _src.value.trim();
  if(!raw){ toast('先写点计划内容'); return; }
  const lines = raw.split('\n').map(s => s.trim()).filter(Boolean);
  if(!lines.length){ toast('先写点计划内容'); return; }
  const p = ensurePlan(currentDate());
  const _now = Date.now();
  lines.forEach(text => p.items.push({ id: uid(), text, done: false, updatedAt: _now }));
  hubSave();
  _src.value = '';
  render();
  toast('已添加 ' + lines.length + ' 个任务');
}

/* AI plans today: generate today's task list from the user's one-line goal + candidate profile */
async function aiPlanItem(src){
  const _src = planInputEl(src);
  if(!_src) return;
  const raw = _src.value.trim();
  if(!raw){ toast('先写一句今天想完成的目标'); return; }

  const weak = computeWeak();
  const latest = DATA.scores.slice().sort((a,b)=>b.date.localeCompare(a.date))[0];
  const t = DATA.settings.targets || {};
  const weakStr = weak.length ? weak.map(w => w.name + (w.gap >= 0 ? (' 差' + w.gap) : ' 已达标')).join('、') : '未设置目标分数，无法计算弱项';
  const latestStr = latest ? ('听' + latest.listening + '/读' + latest.reading + '/写' + latest.writing + '/口' + latest.speaking) : '暂无';
  const targetStr = '听' + (t.listening||'?') + '/读' + (t.reading||'?') + '/写' + (t.writing||'?') + '/口' + (t.speaking||'?');
  const cd = examCountdown();
  const dLeft = cd.daysLeft;
  const sys = '你是雅思备考日计划教练。考生会写一句话描述今天想完成的目标，常使用考生自己的缩写习惯（L=听力篇数、R=阅读篇数）。请读懂考生真实意图，仅对用户明确提到的目标进行拆分与排序，生成今日任务清单。\n'
    + '\n'
    + '【考生的缩写与含义（必须先理解再拆分）】\n'
    + '- L = 听力（篇数）。"L4" = 今天做 4 篇听力，展开成 4 个独立任务；命名见下方【阅读 / 听力必须标出是哪一篇】。\n'
    + '- R = 阅读（篇数）。"R3" = 今天做 3 篇阅读，展开成 3 个独立任务；命名同样见下方【阅读 / 听力必须标出是哪一篇】。\n'
    + '- "L4 R3""L4+R3""听力4 阅读3"等都表示听力 4 篇 + 阅读 3 篇，各自展开成对应篇数的平白编号任务。\n'
    + '- 口N / 口语N（N=数字）= 今天练 N 道口语题，展开成 N 个独立任务，命名"口语 P1 第1题""口语 P2 第1题"…（按 P1→P2 轮流编号，一律用"第N题"，禁用"第N刷"）；考生写明各 Part 题数（如"口1 P1 口2 P2"）则严格按写明的分布展开。\n'
    + '- ⚠️ 考生写了题库编号（如"题库1-5""口语题库12-16""口语 题3、7、9""题库20"）：每个编号一个独立任务，命名固定为「口语 题库N」（N 替换为编号，如"口语 题库1""口语 题库2"…"口语 题库20"）。**不要自己编题名、不要加时长/做法说明**——系统会自动在任务名后补上真实题名。考生写"题库1-5"就是题库第 1 到第 5 共 5 个任务，逐个列出。\n'
    + '- 写N / 写作N（N=数字）或"写N篇" = 今天写 N 篇作文，全部拆开成"写作 第1篇""写作 第2篇"…"写作 第N篇"；考生写明 Task1/Task2 则按写明的照写。\n'
    + '- 模考 = 完整限时模考（默认听力模考+阅读模考）；"口语1h"这类只写时长的口语 = 1 个任务按原话保留；背词/背单词 = 背单词（用户写了时长就按用户的写，没写才默认 30 分钟）。这些按用户原话保留，不擅自改动作。\n'
    + '\n'
    + '【任务要求】\n'
    + '① 只写任务本身，不要带时间段、不要用括号加说明；**考生原话里明确说出的时长必须原样保留在任务名里**（如"背单词 1 小时"→"背单词 1 小时"、"听力 20 分钟"→"听力 20 分钟"），这是考生自己的安排，严禁丢掉或擅自改数；考生没说时长的任务不要编造时长；\n'
    + '② 严格保留用户原句的科目与动作（"过一遍"不改"背诵默写"，"复习"不改"背诵"），不增加用户没要求的动作；\n'
    + '③ 只生成用户明确提到的学习任务，禁止基于弱项自行添加"阅读模考""听力模考"等未提及任务；弱项仅用于排序；\n'
    + '④ 弱项科目多排、优先排；同类任务分散；最难排最前；\n'
    + '⑤ 模考/套题必须整体出现（"听力限时模考""阅读限时模考"），不拆成单篇、也不标 part；\n'
    + '⑥ 输入含顿号/逗号/"各"并列的多个独立单元，必须拆成独立任务并保留原名称（如"观点型、讨论型模板各默写一遍"→"观点型模板默写一遍""讨论型模板默写一遍"）；\n'
    + '⑦ L/R 缩写必须按上面展开成独立任务，不得原样保留"L4""R3"这种缩写。\n'
    + '⑧ 口语题数缩写（口N/口语N）与写作篇数缩写（写N/写作N/写N篇）同样必须展开成独立任务，不得原样保留"口3""写2"。\n'
    + PART_RULE
    + '\n'
    + '输出严格 JSON 数组：["任务1","任务2",...]。只输出 JSON，不要解释。';
  const user = '我今天想完成：' + raw
    + '\n\n弱项排序（差得最多在前）：' + weakStr
    + '\n最近模考：' + latestStr + '\n目标：' + targetStr
    + (dLeft !== null && dLeft > 0 ? '\n距考试 ' + dLeft + ' 天' : '')
    + '\n\n请帮我安排今天的学习任务（JSON 数组），只输出任务名称，不要时间段和括号说明；考生明确说出的时长（如"背单词 40 分钟"）必须保留在任务名里，没说时长的任务不要编造时长。';

  const btn = $('#aiPlan');
  /* The visible skeleton's "AI plans today" button must spin too, otherwise the user gets no feedback after clicking */
  const mkBtn = document.getElementById('mkAiBtn');
  if(btn) btn.disabled = true;
  if(mkBtn) mkBtn.disabled = true;
  if(btn) btn.textContent = '安排中…';
  if(mkBtn) mkBtn.textContent = '安排中…';
  try{
    const content = await callRelay('daily', [
      { role:'system', content: sys },
      { role:'user', content: user }
    ], 0.5);
    const arr = aiJson(content);
    if(!Array.isArray(arr) || arr.length === 0) throw new Error('AI 返回格式异常');
    const tasks = enrichSpeakingTasks(arr.map(x => String(x).trim()).filter(Boolean));
    if(!tasks.length) throw new Error('AI 没有生成任务');
    const p = ensurePlan(currentDate());
    let added = 0;
    tasks.forEach(text => {
      // 9/23 she approved: she really does want to repeat same-named tasks (two "Listening Passage 2" entries in one day), so AI-scheduled ones are always added as-is,
      // no same-name dedup (the earlier "block unfinished same-name" check swallowed her repeat requirement). Duplicates within a single AI response are extremely rare; not handled.
      p.items.push({ id: uid(), text, done: false, updatedAt: Date.now() });
      added++;
    });
    hubSave();
    // Soft navigation may leave the plans page while waiting for AI; data is already persisted, so skip rendering if the DOM doesn't exist (class f: cross-page closure isolation).
    if(!document.getElementById('planText')) return;
    _src.value = '';
    render();
    toast('AI 已安排今天 ' + added + ' 个任务');
  }catch(e){
    toast('AI 安排失败：' + e.message);
  }finally{
    if(btn){ btn.disabled = false; btn.textContent = 'AI 安排今天'; }
    if(mkBtn){ mkBtn.disabled = false; mkBtn.textContent = 'AI 安排今天'; }
  }
}

function toggleItem(id){
  const p = getPlan(currentDate()); if(!p) return;
  const it = p.items.find(i => i.id === id); if(!it) return;
  it.done = !it.done;
  it.updatedAt = Date.now();   // design/84: both checking and unchecking stamp the timestamp — merge takes the newer whole item, so unchecking can propagate to the other end
  routeMarkTaskProtected(id);  // T-12: user modified (checked/unchecked) → protected, later syncs won't overwrite
  hubSave(); render();
}

function deleteItem(id){
  const p = getPlan(currentDate()); if(!p) return;
  p.items = p.items.filter(i => i.id !== id);
  /* T-12: when a task is deleted, its task-source record is removed too (source and task share the same lifetime, T05 convention),
     avoiding dirty records that point to nonexistent tasks, and preventing it from being resurrected by a re-sync after deletion. */
  var st = routeEnsureState();
  st.taskSources = (st.taskSources || []).filter(function(s){ return s.taskId !== id; });
  // Register a tombstone: sync merge (_mergePlans) uses DATA.deletedIds to recognize "deleted items",
  // otherwise an old copy still containing the item in the cloud / on another device will be resurrected on the next pull (symptom: "deleted but it comes back").
  // All other modules' (corpus/dictation/scores/speaking/words/writing etc.) deletion points already push tombstones; the plans module was previously missing this.
  DATA.deletedIds = DATA.deletedIds || [];
  if(id != null && !DATA.deletedIds.includes(id)) DATA.deletedIds.push(id);
  hubSave(); render();
}

function startEdit(id){
  const p = getPlan(currentDate()); if(!p) return;
  const it = p.items.find(i => i.id === id); if(!it) return;
  const span = document.querySelector('.plan-text[data-id="' + id + '"]');
  if(!span) return;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'plan-input';
  input.value = it.text;
  input.dataset.editId = id;
  span.replaceWith(input);
  input.focus();
  input.select();

  let cancelled = false;
  function finish(save){
    const v = input.value.trim();
    if(save && v && v !== it.text){ it.text = v; it.updatedAt = Date.now(); routeMarkTaskProtected(id); hubSave(); }
    render();
  }
  input.addEventListener('blur', () => { if(!cancelled) finish(true); }, {once:true});
  input.addEventListener('keydown', e => {
    if(e.key === 'Enter'){ e.preventDefault(); finish(true); }
    else if(e.key === 'Escape'){ e.preventDefault(); cancelled = true; finish(false); }
  });
}

/* 9/24 she approved: the plans page task row keeps only Edit + Delete.
   The old "start timer directly" (planModIdOf/planActiveSrc/onPlanTimerBtn) and "↗ jump" (planJumpInfo/onPlanJump)
   blocks were removed entirely; jump capability moved to the home page's today task row (common.js planJumpInfo/planJumpUrl). */

function render(){
  const date = currentDate();
  const isToday = date === todayKey();
  // Auto-carry: when viewing "today" and today has no plan entries yet,
  // copy over all unchecked (done:false) tasks from "the previous day" (new id, done:false, marked carried),
  // implementing "didn't finish yesterday → auto-continued today".
  if(isToday){
    // Auto-carry logic extracted to common.js ensureTodayPlanCarried() (the home page must trigger it too, see index.js)
    ensureTodayPlanCarried();
    // commit4: today check-in (first disk write across a day boundary); returns days since last open → decides whether to show the "plan expired" hint
    var _openGap = touchPlanOpen();
  }
  const p = getPlan(date);
  const items = (p && Array.isArray(p.items)) ? p.items : [];
  const done = items.filter(i => i.done).length;
  const total = items.length;

  $('#dateLabel').textContent = (isToday ? '今天 · ' : '') + date;
  $('#planCount').textContent = done + ' / ' + total;

  /* P-1: date bar — make clear "which day is being viewed"; left/right buttons step through adjacent days.
     🔴 Always go through #planDate's existing flow (set value + dispatch change); don't open a separate render path. */
  const _dl = document.getElementById('ptDayLab'), _ds = document.getElementById('ptDaySub');
  const _dToday = document.getElementById('ptDayToday');
  if(_dl){
    const _dt = new Date(date + 'T00:00:00');
    const _wk = ['周日','周一','周二','周三','周四','周五','周六'][_dt.getDay()] || '';
    _dl.textContent = isToday ? '今天' : ((_dt.getMonth()+1) + ' 月 ' + _dt.getDate() + ' 日');
    if(_ds) _ds.textContent = date + ' · ' + _wk;
    if(_dToday) _dToday.hidden = isToday;
  }

  const pct = total ? done / total * 100 : 0;
  /* P-1R2 (10-25): replace the skeleton's fake data with real data (fill values only, don't touch structure).
     ⚠️ Must come after total/done/p are all computed — they're used below; it's also outside renderPhaseBar,
        so compute phase locally here instead of calling renderPhaseBar again (it writes the old card #phaseBar). */
  try{ syncSkeleton(date, isToday, items, done, total, pct); }catch(e){}
  $('#planProgress').innerHTML = progressBar('完成进度', pct, 'var(--primary)');   // 10/12 polish batch: --med medicinal purple clashes with the page context → teal primary color

  /* commit4: the rebalance toolbar appears only on "today with unfinished AI tasks"; if the user hasn't returned for 3 days, show an expiry hint */
  const hasGenPending = items.some(i => i && i.module && !i.done);
  const rbBar = document.getElementById('rbBar');
  if(rbBar){
    const manageBody = document.getElementById('plManageBody');
    if(manageBody && rbBar.parentElement !== manageBody) manageBody.appendChild(rbBar);
    rbBar.hidden = !(isToday && hasGenPending);
  }
  const rbStale = document.getElementById('rbStale');
  const manageBody = document.getElementById('plManageBody');
  if(rbStale && manageBody && rbStale.parentElement !== manageBody) manageBody.insertBefore(rbStale, manageBody.firstChild);
  renderRbStale(isToday && hasGenPending && _openGap >= 3 ? _openGap : 0);

  const box = $('#planList');
  if(total === 0){
    /* 10/12 polish batch: one line of small text → centered light-background empty-state card (styles in plans.html ptPolishStyle) */
    box.innerHTML = '<div class="plan-empty">'
      + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M16 3v4M8 3v4M3 10h18"/><path d="M9 15l2 2 4-4"/></svg>'
      + '<b>这天还没有计划</b>'
      + '<span>在上面写下任务加一条，或点「AI 安排今天」让 AI 帮你排</span>'
      + '</div>';
  } else {
    const carriedCount = items.filter(i => i.carried).length;
    const carriedTip = carriedCount
      ? `<div class="plan-carry-tip">↻ 其中 ${carriedCount} 条是昨天未完成的，已自动延续到今天</div>`
      : '';
    box.innerHTML = carriedTip + items.map(i => {
      const jmp = planGenJump(i);   // commit4: AI-generated items are fully clickable to go straight to the study page; manual items remain edit-only as before
      /* 🔴 Q-3 (10-24): the text slot already had escapeHtml(i.text), but **four attribute slots inserted i.id directly**
         (data-toggle / data-id / data-edit / data-del) — an injection string without double quotes can't be caught in testing,
         but one with double quotes escapes the attribute and attaches events. Although ids come from uid(), history data from cloud sync / import isn't guaranteed
         (common-merge.js merges with "last practitioner wins" and doesn't validate format).
         The dataset value read back from the attribute slot is still the same string (escapeHtml only escapes & < > " ').
         ⚠️ None of the dataset reads below changed: the browser restores &quot; to ", so values still match. */
      const _id = escapeHtml(i.id);
      return `
      <div class="plan-item ${i.done ? 'done' : ''} ${i.carried ? 'carried' : ''} ${jmp ? 'jumpable' : ''}"${
        jmp ? ` data-gfile="${escapeHtml(jmp.file)}"${jmp.open ? ` data-gopen="${escapeHtml(jmp.open)}"` : ''}`
            + ` title="去${escapeHtml(jmp.label)}，点击直达并自动计时"` : ''}>
        <input type="checkbox" ${i.done ? 'checked' : ''} data-toggle="${_id}" />
        <span class="plan-text ${jmp ? 'js-jump-text' : ''}" data-id="${_id}"${jmp ? '' : ' title="点击编辑"'}>${escapeHtml(i.text)}</span>
        <button class="plan-edit" data-edit="${_id}" title="编辑">✎</button>
        <button class="plan-del" data-del="${_id}" title="删除">✕</button>
      </div>
    `;
    }).join('');
    box.querySelectorAll('input[data-toggle]').forEach(c =>
      c.addEventListener('change', () => toggleItem(c.dataset.toggle)));
    box.querySelectorAll('.plan-text[data-id]:not(.js-jump-text)').forEach(s =>
      s.addEventListener('click', () => startEdit(s.dataset.id)));
    box.querySelectorAll('button[data-edit]').forEach(b =>
      b.addEventListener('click', () => startEdit(b.dataset.edit)));
    box.querySelectorAll('button[data-del]').forEach(b =>
      b.addEventListener('click', () => deleteItem(b.dataset.del)));
    /* commit4: clicking a gen row soft-navigates; clicking the checkbox/edit/delete doesn't jump */
    box.querySelectorAll('.plan-item.jumpable').forEach(row => {
      row.addEventListener('click', e => {
        if(e.target && e.target.closest && e.target.closest('input,button')) return;
        const url = planJumpUrl({ file: row.dataset.gfile, open: row.dataset.gopen || '' });
        if(url) hubSoftGo(url);
      });
    });
  }

  renderHistory(date);
  /* Read-only aggregation over the same DATA.plans: this week and past days stay in sync with checking/adding/deleting. */
  renderDays();
  renderWeekOverview();
}

/* Three empty states share one skeleton (her 11-26 note: today/week/past days all looked different). */
function planEmptyHtml(title, desc){
  return '<div class="m-empty plan-empty-unified">'
    + '<span class="m-empty-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="17" rx="3"/><path d="M8 2v4M16 2v4M8 11h8M8 15h5"/></svg></span>'
    + '<b>' + escapeHtml(title) + '</b><span>' + escapeHtml(desc) + '</span></div>';
}

/* This-week read-only summary: seven days starting today; writes nothing and fabricates no missing data. */
function renderWeekOverview(){
  const box = document.getElementById('plWeekGrid');
  if(!box) return;
  if(!window.__plWeekOffset) window.__plWeekOffset = 0;
  const start = addDays(todayKey(), window.__plWeekOffset * 7);
  const days = [];
  for(let i = 0; i < 7; i++) days.push(addDays(start, i));
  const rangeEl = document.getElementById('plWeekRange');
  if(rangeEl){
    const a = new Date(start + 'T00:00:00'), b = new Date(days[6] + 'T00:00:00');
    rangeEl.textContent = (a.getMonth() + 1) + '月' + a.getDate() + '日 — ' + (b.getMonth() + 1) + '月' + b.getDate() + '日';
  }
  const srcEl = document.getElementById('plWeekSource');
  if(srcEl){
    const route = (typeof routeEnsureState === 'function') ? routeEnsureState() : null;
    srcEl.textContent = (route && route.current) ? '按当前路线' : '手动安排';
  }
  const backEl = document.getElementById('plWeekToday');
  if(backEl) backEl.hidden = !window.__plWeekOffset;
  const prevEl = document.getElementById('plWeekPrev');
  if(prevEl && !prevEl.__bound){
    prevEl.__bound = true;
    prevEl.addEventListener('click', function(){ window.__plWeekOffset = (window.__plWeekOffset || 0) - 1; renderWeekOverview(); });
  }
  const nextEl = document.getElementById('plWeekNext');
  if(nextEl && !nextEl.__bound){
    nextEl.__bound = true;
    nextEl.addEventListener('click', function(){ window.__plWeekOffset = (window.__plWeekOffset || 0) + 1; renderWeekOverview(); });
  }
  if(backEl && !backEl.__bound){
    backEl.__bound = true;
    backEl.addEventListener('click', function(){ window.__plWeekOffset = 0; renderWeekOverview(); });
  }
  const records = (DATA.plans || []).filter(function(p){
    return p && days.indexOf(p.date) >= 0 && Array.isArray(p.items) && p.items.length;
  });
  if(!records.length){
    box.innerHTML = planEmptyHtml('这七天还没有计划', '回到今天添加第一条任务，或展开下面的生成计划。');
  }else{
    box.innerHTML = days.map(function(date){
      const p = getPlan(date);
      const items = p && Array.isArray(p.items) ? p.items.filter(Boolean) : [];
      const total = items.length;
      const done = items.filter(function(it){ return !!it.done; }).length;
      const left = total - done;
      const leftMin = items.reduce(function(sum, it){
        if(it.done) return sum;
        return sum + ((typeof it.min === 'number' && it.min) || (typeof planMinOf === 'function' ? planMinOf(it.text) : 0));
      }, 0);
      const dt = new Date(date + 'T00:00:00');
      const week = ['周日','周一','周二','周三','周四','周五','周六'][dt.getDay()] || '';
      const isToday = date === start;
      const mins = items.reduce(function(sum2, it){
        return sum2 + ((typeof it.min === 'number' && it.min) || (typeof planMinOf === 'function' ? planMinOf(it.text) : 0));
      }, 0);
      return '<button type="button" class="pl-week-day' + (isToday ? ' is-today' : '') + '" data-weekdate="' + escapeHtml(date) + '" aria-label="打开 ' + escapeHtml(date) + ' 的任务">'
        + '<span class="pl-week-date"><b>' + (dt.getMonth() + 1) + '/' + dt.getDate() + ' · ' + week + '</b></span>'
        + '<span class="pl-week-count">' + total + '<small>项</small></span>'
        + '<span class="pl-week-min">' + mins + ' 分钟</span>'
        + '<span class="pl-week-open">查看当天 →</span></button>';
    }).join('');
    box.querySelectorAll('[data-weekdate]').forEach(function(card){
      card.addEventListener('click', function(){
        const d = document.getElementById('planDate');
        if(!d) return;
        d.value = card.getAttribute('data-weekdate');
        setPlanTab('today');
        d.dispatchEvent(new Event('change', { bubbles:true }));
      });
    });
  }
}

/* commit4: "3 days away" expiry hint (#rbStale sits above the rebalance toolbar) */
function renderRbStale(gap){
  const host = document.getElementById('rbStale');
  if(!host) return;
  if(!gap){ host.innerHTML = ''; return; }
  host.innerHTML = '<div class="rb-stale">🗓 距你上次打开已 ' + gap
    + ' 天，今天的计划可能已经不顺手了——<button type="button" class="btn btn-sm" id="rbStaleGo">重新安排今天</button></div>';
  const b = document.getElementById('rbStaleGo');
  if(b) b.addEventListener('click', () => diagRebalance(0));
}

function renderHistory(curDate){
  const others = DATA.plans
    .filter(p => p.date !== curDate && Array.isArray(p.items) && p.items.length)
    .slice().sort((a,b) => b.date.localeCompare(a.date));
  const box = $('#histPlans');
  if(others.length === 0){
    box.innerHTML = planEmptyHtml('还没有其它日期的计划', '在「今天」页添加任务后，往日记录会按天汇总在这里。');
    return;
  }
  // 10/1 evening v2 (she approved): one independent day card per day — date block + completion progress bar + badges; click to expand that day's details
  box.innerHTML = others.map(p => {
    const pItems = Array.isArray(p.items) ? p.items : [];
    const done = pItems.filter(i => i.done).length;
    const pct = pItems.length ? Math.round(done / pItems.length * 100) : 0;
    const dt = new Date(p.date + 'T00:00:00');
    const wd = isNaN(dt) ? '' : ('周' + '日一二三四五六'.charAt(dt.getDay()));
    /* 🔴 Q-3 (10-24): the date text slot above already had escapeHtml, but this attribute slot data-open="${_pd}" was inserted raw —
       an injection string without quotes can't be caught in testing, but with quotes it escapes the attribute. Other date consumers ($('#planDate').value = b.dataset.open)
       still read the same string, so the value is unchanged. */
    const _pd = escapeHtml(p.date);
    const itemsHtml = pItems.map(i =>
      `<div class="hist-item ${i.done ? 'done' : ''}"><span class="hist-dot">${i.done ? '✓' : ''}</span><span class="hist-txt">${escapeHtml(i.text)}</span></div>`
    ).join('');
    return `<details class="hist-plan">
      <summary>
        <span class="hist-date"><b>${_pd.slice(8, 10)}</b><small>${_pd.slice(5, 7)}月 ${wd}</small></span>
        <span class="hist-mid"><span class="hist-bar"><i class="${pct === 100 ? 'full' : ''}" style="width:${pct}%"></i></span><small class="hist-pct">${pct}%</small></span>
        <span class="badge">${done} / ${p.items.length} 完成</span>
        <span class="hist-chev">▸</span>
      </summary>
      <div class="hist-body">
        ${itemsHtml}
        <div class="hist-foot"><button class="btn btn-sm btn-ghost" data-open="${_pd}">打开编辑这天 ↗</button></div>
      </div>
    </details>`;
  }).join('');
  box.querySelectorAll('button[data-open]').forEach(b =>
    b.addEventListener('click', e => {
      e.stopPropagation();
      setPlanTab('today');   // "Open and edit this day": the editor (date/list) lives in the "Today" tab; switch back and fill in the date
      $('#planDate').value = b.dataset.open;
      render();
      const top = document.querySelector('.container .card');
      if(top) top.scrollIntoView({ behavior:'smooth', block:'start' });
    }));
}


/* ═══ PLAN-DAYS-1 (10-27 she: "this page has problems too"): wire the Past Days tab to real data ═══
   The whole Past Days tab used to be a static demo shell (hardcoded "12 days on record · 68% average completion" + 4 fake date cards);
   the site must not have hardcoded demo data masquerading as real state.
   · Data source = DATA.plans (existing structure [{date, items:[{text,done,carried}]}]) → 🔴 read-only, zero new storage fields;
   · Conventions: only count days with items · dates in descending order · progress bar width = done/total · fully complete gets the same m-full ·
     header stats computed for real (average of per-day completion rates, rounded) · 0 days gets an honest empty state;
   · Render timing: ① switching to the "Past Days" tab (setPlanTab) ② every render() (checking/adding/deleting/changing date all go through it),
     no self-started timers, no new data channel.
   ⚠️ The "click a day → that day's details / edit this day" interaction never existed (the original info card was removed); this ticket doesn't build it. */
function renderDays(){
  const box = document.getElementById('mDays'); if(!box) return;
  const head = document.getElementById('mDaysHead');
  const days = (DATA.plans || [])
    .filter(p => p && p.date && p.date < todayKey() && Array.isArray(p.items) && p.items.length)
    .slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if(!days.length){
    box.innerHTML = planEmptyHtml('还没有计划记录', '在「今天」页添加任务，完成后这里按天汇总。');
    if(head) head.textContent = '';
    return;
  }
  let sum = 0;
  box.innerHTML = days.map(p => {
    const total = p.items.length;
    const done = p.items.filter(i => i.done).length;
    const pct = total ? Math.round(done / total * 100) : 0;
    sum += total ? done / total : 0;
    const dstr = String(p.date);
    /* Date parsing: don't use new Date('YYYY-MM-DD') (parses as UTC; between 00:00 and 08:00 Beijing time it's off by a day) → append T00:00:00 to parse as local */
    const dt = new Date(dstr + 'T00:00:00');
    const wd = isNaN(dt) ? '' : (WEEK[dt.getDay()] || '');
    const mins = p.items.reduce(function(sum2, it){
      return sum2 + ((typeof it.min === 'number' && it.min) || (typeof planMinOf === 'function' ? planMinOf(it.text) : 0));
    }, 0);
    return '<div class="m-day' + (pct === 100 ? ' m-full' : '') + '" data-open="' + escapeHtml(dstr) + '" title="打开编辑这天">'
      + '<div class="m-dh"><span class="m-dd">' + escapeHtml(dstr.slice(5, 7)) + '/' + escapeHtml(dstr.slice(8, 10)) + '</span>'
      + '<span class="m-dm">' + escapeHtml(wd) + (mins ? ' · ' + mins + ' 分钟' : '') + '</span></div>'
      + '<div class="m-db"><i style="width:' + pct + '%"></i></div>'
      + '<div class="m-df">' + (pct === 100 ? '<span>全部完成</span><span>' + done + '/' + total + '</span>'
                                            : '<span>' + done + '/' + total + '</span><span>' + pct + '%</span>')
      + '</div></div>';
  }).join('');
  /* 11-12 PLANS-TRIM-1: past-day mini cards are now clickable, reusing renderHistory's existing "open and edit this day"
     flow (switch back to Today tab, set date to that day, render, scroll to the date bar). Cards are rebuilt every time; per-card binding doesn't stack. */
  box.querySelectorAll('.m-day[data-open]').forEach(card =>
    card.addEventListener('click', () => {
      setPlanTab('today');
      const pd = document.getElementById('planDate');
      if(pd) pd.value = card.getAttribute('data-open');
      render();
      const bar = document.querySelector('#ptabToday .m-datebar');
      if(bar) bar.scrollIntoView({ behavior:'smooth', block:'start' });
    }));
  if(head) head.textContent = '共 ' + days.length + ' 天有记录 · 平均完成 ' + Math.round(sum / days.length * 100) + '%';
}

function upcomingDates(n){
  const arr = [];
  const start = new Date(); start.setHours(0,0,0,0);
  for(let i = 0; i < n; i++){ const d = new Date(start); d.setDate(start.getDate() + i); arr.push(d); }
  return arr;
}
function getCustomTasks(){
  const raw = (DATA.settings.weeklyTasks || '').trim();
  return raw ? raw.split('\n').map(s => s.trim()).filter(Boolean) : [];
}
function computeWeak(){
  const t = DATA.settings.targets || {};
  const latest = DATA.scores.slice().sort((a,b)=>b.date.localeCompare(a.date))[0];
  const subs = [['listening','听力',t.listening||0],['reading','阅读',t.reading||0],['writing','写作',t.writing||0],['speaking','口语',t.speaking||0]];
  return subs.map(([k,name,tg]) => ({ k, name, gap: latest ? Math.round((tg-(latest[k]||0))*2)/2 : tg }))
    .filter(x => x.gap > 0)
    .sort((a,b)=>b.gap-a.gap);
}

/* No AI: fixed template based on weak areas + task volume auto-spread over N days (N estimated from task count, 2-7) */
function buildAndRender(customTasks){
  customTasks = customTasks || [];
  const weak = computeWeak();
  const weakK = [weak[0] && weak[0].k, weak[1] && weak[1].k].filter(Boolean);
  const baseTypes = ['reading','listening','writing','speaking','mix', weakK[0] || 'mix', weakK[1] || 'mix'];
  // Days: with custom tasks, estimate from task count (about 2 tasks per day); otherwise default to 5 days
  const n = customTasks.length
    ? Math.max(2, Math.min(7, Math.ceil(customTasks.length / 2)))
    : 5;
  const dates = upcomingDates(n);
  currentWeek = [];
  for(let i = 0; i < n; i++){
    const d = dates[i];
    const key = todayKey(d);
    const type = baseTypes[i % baseTypes.length];
    const tasks = [];
    if(type === weakK[0] || type === weakK[1]){
      tasks.push('⚠️ 重点突破：' + SUB[type].name + ' 加练 1 组');
    }
    tasks.push(...SUB[type].tpl);
    tasks.push(...DAILY);
    currentWeek.push({ key, date: d, type, tasks });
  }
  customTasks.forEach((t, i) => {
    const dayIdx = i % n;
    currentWeek[dayIdx].tasks.splice(1, 0, '📌 ' + t);
  });
  renderWeek();
}

function renderWeek(){
  if(!currentWeek){ $('#weekBox').innerHTML = renderEmpty('点「AI 帮我想」或「按弱项生成」先看建议。'); return; }
  let html = '<div class="plan-meta" style="margin:4px 0 10px"><h2 style="margin:0">计划安排（' + currentWeek.length + ' 天）</h2>'
    + '<button class="btn btn-sm" id="fillAllBtn">全部填入学习计划</button></div>';
  html += currentWeek.map((day, idx) => {
    const wd = WEEK[day.date.getDay()];
    const tag = day.focus ? '<span class="badge">' + escapeHtml(day.focus) + '</span>' : '';
    return `<div class="card">
      <div class="plan-meta">
        <h2 style="margin:0">${day.key} · ${wd}</h2>
        ${tag}<button class="btn btn-sm" data-fill="${idx}">填入</button>
      </div>
      <ul class="suggest-list">${day.tasks.map(t => `<li>${escapeHtml(t)}</li>`).join('')}</ul>
    </div>`;
  }).join('');
  $('#weekBox').innerHTML = html;
  const all = document.getElementById('fillAllBtn');
  if(all) all.addEventListener('click', fillAll);
  $('#weekBox').querySelectorAll('button[data-fill]').forEach(b =>
    b.addEventListener('click', () => fillDay(Number(b.dataset.fill))));
}

function fillDay(idx){
  const day = currentWeek[idx]; if(!day) return;
  let plan = DATA.plans.find(p => p.date === day.key);
  if(!plan){ plan = { id: uid(), date: day.key, items: [] }; DATA.plans.push(plan); }
  const before = plan.items.length;
  day.tasks.forEach(t => { if(!plan.items.some(i => String(i.text||'').trim().toLowerCase() === String(t).trim().toLowerCase())) plan.items.push({ id: uid(), text: t, done: false, updatedAt: Date.now() }); });
  hubSave();
  toast('已把 ' + day.key + ' 的建议加入学习计划（新增 ' + (plan.items.length - before) + ' 项）');
}
function fillAll(){
  if(!currentWeek) return;
  let total = 0;
  currentWeek.forEach((day, idx) => {
    const before = (DATA.plans.find(p => p.date === day.key) || {items:[]}).items.length;
    fillDay(idx);
    const after = (DATA.plans.find(p => p.date === day.key) || {items:[]}).items.length;
    total += after - before;
  });
  toast('整周已生成，共新增 ' + total + ' 项到学习计划');
}

/* With AI: let DeepSeek understand the free-form schedule in the text box and intelligently distribute it across a suitable number of days (no longer fixed at 7) */
async function aiWeekPlan(){
  const raw = $('#weekTasks').value.trim();
  DATA.settings.weeklyTasks = raw;
  hubSave();
  if(!raw){ toast('先在上面写下接下来几天要做的任务（含具体安排）'); return; }

  const weak = computeWeak();
  const latest = DATA.scores.slice().sort((a,b)=>b.date.localeCompare(a.date))[0];
  const t = DATA.settings.targets || {};
  const dailyHours = DATA.settings.dailyGoalHours || 0;
  const cd = examCountdown();
  const dLeft = cd.daysLeft;
  const weakStr = weak.length ? weak.map(w => w.name + (w.gap >= 0 ? (' 差' + w.gap) : ' 已达标')).join('、') : '未设置目标分数，无法计算弱项';
  const latestStr = latest ? ('听' + latest.listening + '/读' + latest.reading + '/写' + latest.writing + '/口' + latest.speaking) : '暂无';
  const targetStr = '听' + (t.listening||'?') + '/读' + (t.reading||'?') + '/写' + (t.writing||'?') + '/口' + (t.speaking||'?');

  // No AI: auto-spread by weak areas + task volume
  /* 🔴 10/20 late night: used to check relayToken (a field from the bring-your-own-key era, retired on 10/1) → even logged-in users only took
     the "flat spread" branch, and AI scheduling never triggered. Now checks aiAvailable() (unified convention in common-ai.js). */
  if(!aiAvailable()){
    const tasks = raw.split('\n').map(s => s.trim()).filter(Boolean);
    buildAndRender(tasks.length ? tasks : getCustomTasks());
    return;
  }

  // Provide a list of selectable dates for the next 14 days; constrain AI to choose only from these dates to keep it from inventing dates
  const span = 14;
  const optDates = [];
  for(let i = 0; i < span; i++){
    const iso = addDays(todayKey(), i);
    const dt = new Date(iso + 'T00:00:00');
    const wd = WEEK[dt.getDay()];
    const label = i === 0 ? '今天' : (i === 1 ? '明天' : wd);
    optDates.push({ iso, wd, label });
  }
  const dateListStr = optDates.map(d => d.iso + '（' + d.label + '）').join('、');

  const sys = '你是资深雅思备考计划教练。考生会在文本框里写下"接下来几天内要做的一些任务 + 具体安排"，可能是自由格式（含"今天/明天/周X/上午/下午/具体日期"等时间词），也可能只是一份任务清单，且常使用考生自己的缩写习惯。请读懂考生的真实意图，把这些任务智能分配到合适的日期。\n'
    + '\n'
    + '【考生的缩写与含义（必须先理解再分配）】\n'
    + '- L = 听力（Listening）。"L4" = 做 4 篇听力练习；"L" 后数字 = 篇数。每篇约 15 分钟（做题 5–6 分钟 + 重听错题复盘约等量）。展开成独立任务时命名见下方【阅读 / 听力必须标出是哪一篇】。\n'
    + '- R = 阅读（Reading）。"R3" = 做 3 篇阅读练习；"R" 后数字 = 篇数。每篇约 40 分钟（做题 20 分钟 + 长难句/错题复盘 20 分钟）。展开时命名同样见下方【阅读 / 听力必须标出是哪一篇】。\n'
    + '- "L4 R3""L4+R3""听力4 阅读3"等都表示听力 4 篇 + 阅读 3 篇，必须各自展开成对应篇数的独立任务。\n'
    + '- 模考 = 完整限时模考。只写"模考"默认 = 听力模考（4 part，约 60 分钟）+ 阅读模考（3 passage，约 60 分钟）；可写"听力模考""阅读模考"单独一门。模考必须整体出现，不拆成段落；模考后必须紧跟对应复盘（听力重听错题 / 阅读错题复盘）。\n'
    + '- 口N / 口语N（N=数字）= N 道口语题，展开成"口语 P1 第1题""口语 P2 第1题""口语 P1 第2题"…（按 P1→P2 轮流编号，N 个独立任务，可分摊到不同天；一律用"第N题"，禁用"第N刷"）；考生写明各 Part 分布则严格照写。只写时长的（"口语 30min/1h"）仍记作 1 个任务，名称如"口语 30 分钟"。\n'
    + '- ⚠️ 考生写了题库编号（如"题库1-5""口语题库12-16"）：每个编号一个独立任务，命名固定为「口语 题库N」——不要自己编题名、不要加时长/做法说明（系统会自动补真实题名）；"题库1-5"= 5 个任务，可分摊到不同天。\n'
    + '- 写N / 写作N（N=数字）或"写N篇" = N 篇作文，全部拆开成"写作 第1篇""写作 第2篇"…（每篇约 40 分钟：写作 20 分钟 + 对照模板复盘 20 分钟，可分摊到不同天）；模板背诵/套填/审题这类非成篇练习仍按原话 1 个任务。\n'
    + '- 背词 / 背单词 / 词库 = 背单词，固定每日约 30 分钟，记作"背单词 30 分钟"。\n'
    + '\n'
    + '【分配规则】\n'
    + '1. 考生写了明确时间词（今天/明天/周X/上午/下午/具体日期）的，严格按时间词归位，不要自行挪动。\n'
    + '2. 没有明确时间词的，根据任务总量判断需要几天：任务少压 2–3 天，任务多铺 4–7 天，不强行塞满 7 天也不全堆 1 天。\n'
    + '3. 容量估算：用上面的单篇耗时把 L/R/模考/口语/背词折算成分钟，对照后台"每天目标学习时长"（' + dailyHours + ' 小时）；考生明确写出的 L/R/模考篇数优先尊重，接近上限也不要擅自删减篇数——超载用"拆到更多天"解决。\n'
    + '4. 考生列出的任务（含每个 L/R 篇数）必须全部分配，不能遗漏；列得多就提高每天密度或增加天数（上限 7 天）。\n'
    + '5. 每个任务只写名称，不要括号说明；**考生原话里明确写出的时长必须原样保留在任务名里**（如"口语 30 分钟""背单词 1 小时"），这是考生自己的安排，严禁丢掉或擅自改数；考生没写时长的任务不要编造预估时长；任务名称用平白中文（如"听力 P4 第1篇""阅读 P2 第16篇""写作 第1篇""口语 P1 第1题""模考 听力+阅读"），不要出现 S1/S2、S3/S4 这类代号；模考/刷题后必须紧跟对应复盘（错题复盘 / 精听 / 精读）；L 篇之间、R 篇之间同类分散避免疲劳；最难的 task 排最前。\n'
    + '6. 口语题库必须按天拆分，一天只过一部分。\n'
    + '7. 每天可补 1 条例行（背单词 30 分钟）；最难的 task 排最前。\n'
    + PART_RULE
    + '\n'
    + '只从下面提供的日期清单里选日期，不要发明其它日期：\n' + dateListStr + '\n'
    + '输出严格 JSON：{"days":[{"date":"YYYY-MM-DD（必须是上面清单里的某一天）","focus":"当天主题（如 听力突破 / 混合 / 写作）","tasks":["任务1","任务2",...]}]}。days 的数量由你根据任务量自行决定（通常 2–7 天）。只输出 JSON，不要解释。';
  const user = '接下来几天我想做的事（原文）：\n' + raw
    + '\n\n考生画像：\n弱项（差得最多在前）：' + weakStr
    + '\n最近模考：' + latestStr + '\n目标分数：' + targetStr
    + '\n每天目标学习时长：' + dailyHours + ' 小时'
    + (dLeft !== null && dLeft > 0 ? '\n距考试 ' + dLeft + ' 天' : '')
    + '\n\n请智能分配到合适的日期（JSON）。注意：有具体时间词的严格按时间词归位；没有的按任务量决定天数（2-7 天）；所有任务必须分配完；任务只写名称不要括号说明，考生明确写出的时长必须保留在任务名里，没写时长不要编。';

  $('#weekBox').innerHTML = '<div class="card"><div class="muted">正在让 AI 读懂你的安排并分配…</div></div>';
  try{
    const content = await callRelay('weekly', [
      { role:'system', content: sys },
      { role:'user', content: user }
    ], 0.6);
    const j = aiJson(content);
    const validSet = new Set(optDates.map(d => d.iso));
    const days = (j && Array.isArray(j.days)) ? j.days.filter(d => d && validSet.has(d.date)) : [];
    if(days.length === 0){
      const wb = document.getElementById('weekBox');
      if(wb) wb.innerHTML = '<div class="card"><div class="muted">AI 返回格式异常，原文如下：\n\n' + escapeHtml(content) + '</div></div>';
      return;
    }
    currentWeek = days.map(d => {
      const dt = new Date(d.date + 'T00:00:00');
      return {
        key: d.date,
        date: dt,
        type: 'mix',
        focus: (Array.isArray(d.focus) ? d.focus.join(' / ') : (d.focus == null ? '' : String(d.focus))),
        tasks: Array.isArray(d.tasks) ? enrichSpeakingTasks(d.tasks.map(String)) : []
      };
    }).sort((a, b) => a.key.localeCompare(b.key));
    // Soft navigation may leave the plans page while waiting for AI; render only if the week-plan container is still in the current DOM (class f: cross-page closure isolation).
    if(document.getElementById('weekBox')) renderWeek();
    toast('AI 已把你的安排分配到 ' + currentWeek.length + ' 天');
  }catch(e){
    const wb = document.getElementById('weekBox');
    if(wb) wb.innerHTML = '<div class="card"><div class="muted">AI 服务暂不可用：' + escapeHtml(e.message) + '</div></div>';
  }
}

/* =====================================================================================
   Exam-prep diagnosis (batch 33)
   Flow: entry card → full-screen questionnaire (auto-extracted scores/manual entry/gaokao & CET-4/6 conversion + identity + 6 time slots) → free local report
   Data: DATA.settings.diagnosis (sync whitelist already registers 'diagnosis'; saving stamps _fieldTs itself)
   Honesty rule: unrealistic goal / not enough time / passing isn't the same as good enough — must say it plainly, never output soothing words.
   ===================================================================================== */

function diagRoundHalf(n){ const x = Number(n); if(!(x > 0)) return null; return Math.round(x*2)/2; }

/* ---------- Current score extraction: per-subject independent degradation (more honest than degrading the whole plan — use whatever evidence exists for each subject) ---------- */

/* Listening/reading/writing mock records → band. Prefer whole (a single P1 passage is easier and inflates the score); at the same granularity take the latest.
   Same convention as scores.js renderMockList: score type weighted by partWeight; correct/total aggregated then estimateBand. */
function diagMockTypeBand(type){
  const recs = (DATA.mockRecords || []).filter(r => r && r.type === type && Array.isArray(r.parts) && MOCK_TYPES[r.type]);
  const dateKey = r => String(r.date || '');
  recs.sort((a,b) => dateKey(b).localeCompare(dateKey(a)) || ((b.ts||0)-(a.ts||0)));
  for(const preferWhole of [true,false]){
    for(const r of recs){
      if(preferWhole && (r.granularity === 'part')) continue;
      try{
        const cfg = MOCK_TYPES[type];
        if(r.parts.some(partIsScore)){
          let s = 0, w = 0;
          r.parts.filter(partIsScore).forEach(p => {
            s += Number(p.score) * partWeight(cfg, p.label);
            w += partWeight(cfg, p.label);
          });
          if(w > 0) return { band: diagRoundHalf(s/w), date:r.date };
        }else{
          const c = r.parts.reduce((x,p) => x + (Number(p.correct)||0), 0);
          const t = r.parts.reduce((x,p) => x + (Number(p.total)||0), 0);
          if(t > 0){ const b = estimateBand(type, c, t); if(b != null) return { band: diagRoundHalf(b), date:r.date }; }
        }
      }catch(e){}
    }
  }
  return null;
}

function diagSpeakingMockBand(){
  const recs = (DATA.mockRecords || []).filter(r => { try{ return isSpeakingMockRec(r); }catch(e){ return false; } });
  recs.sort((a,b) => String(b.date||'').localeCompare(String(a.date||'')) || ((b.ts||0)-(a.ts||0)));
  const r = recs[0];
  if(r && Number(r.overall) > 0) return { band: diagRoundHalf(r.overall), date:r.date };
  return null;
}

/* Writing correction score: the latest entry that is parsed and has a usable result.overall (same filter as writing.js's list) */
function diagWritingScoreBand(){
  const recs = (DATA.writingScores || []).filter(r => r && r.parsed && r.result && typeof r.result === 'object' && r.result.overall != null);
  recs.sort((a,b) => String(b.date||'').localeCompare(String(a.date||'')));
  const r = recs[0];
  return r ? { band: diagRoundHalf(r.result.overall), date:r.date } : null;
}

/* Speaking daily-practice average of the four dimensions. scores.js may already be loaded via soft navigation: use it if present, otherwise use the built-in lightweight version with the same convention. */
function diagSpeakingPracticeBand(){
  let agg = null;
  try{ if(typeof aggregateSpeakingPracticeScores === 'function') agg = aggregateSpeakingPracticeScores(); }catch(e){}
  if(agg && agg.overall) return { band: diagRoundHalf(agg.overall.sum / agg.overall.wsum) };
  let sum = 0, n = 0;
  const eat = sc => { ['fluency','vocabulary','grammar','pronunciation'].forEach(k => {
    const v = parseFloat(sc && sc[k]); if(!isNaN(v)){ sum += v; n++; }
  });};
  (DATA.speaking || []).forEach(s => {
    if(!s || !s.answers) return;
    Object.values(s.answers).forEach(a => {
      (a && a.records || []).forEach(r => { if(r && r.score) eat(r.score); });
      if(a && a.score && !Array.isArray(a.records)) eat(a.score);
    });
  });
  return n ? { band: diagRoundHalf(sum/n) } : null;
}

function diagLatestExam(){
  const arr = (DATA.scores || []).filter(s => s && s.date);
  arr.sort((a,b) => String(b.date).localeCompare(String(a.date)));
  return arr[0] || null;
}

/* → { bands:{listening:5.5|null,...}, src:{listening:{s,date}|null} } */
function diagExtractBands(){
  const bands = { listening:null, reading:null, writing:null, speaking:null };
  const src = { listening:null, reading:null, writing:null, speaking:null };
  const exam = diagLatestExam();
  DIAG_SUBS.forEach(([k]) => {
    let v = null;
    if(k === 'speaking') v = diagSpeakingMockBand();
    else v = diagMockTypeBand(k);   // listening / reading / writing
    if(v){ bands[k] = v.band; src[k] = { s:'mock', date:v.date }; return; }
    if(exam && Number(exam[k]) > 0){ bands[k] = diagRoundHalf(exam[k]); src[k] = { s:'exam', date:exam.date }; return; }
    if(k === 'writing'){ const w = diagWritingScoreBand(); if(w){ bands[k] = w.band; src[k] = { s:'writing', date:w.date }; return; } }
    if(k === 'speaking'){ const p = diagSpeakingPracticeBand(); if(p){ bands[k] = p.band; src[k] = { s:'practice' }; return; } }
  });
  return { bands, src };
}

/* ---------- Gaokao / CET-4/6 → IELTS Band conservative conversion (linear interpolation between anchors; fallback when there's no AI) ---------- */

function diagRefBands(type, scoreRaw){
  const t = DIAG_REF_TABLE[type]; if(!t) return null;
  const score = Number(scoreRaw); if(!(score > 0)) return null;
  const out = {};
  DIAG_SUBS.forEach(([k]) => {
    const pts = t.anchors.map(a => [a[0], a[1][k]]);
    let v;
    if(score >= pts[0][0]){
      const span = Math.max(1, t.max - pts[0][0]);   // Above the top tier: extrapolate toward full marks, at most +0.5
      v = pts[0][1] + 0.5 * Math.min(1, (score - pts[0][0]) / span);
    }else{
      v = null;
      for(let i = 1; i < pts.length; i++){
        if(score >= pts[i][0]){
          v = pts[i][1] + (pts[i-1][1] - pts[i][1]) * (score - pts[i][0]) / (pts[i-1][0] - pts[i][0]);
          break;
        }
      }
      if(v == null){   // Below the lowest anchor: linear between floorBand and the lowest anchor; below floorScore give no estimate (untrustworthy)
        const lo = pts[pts.length - 1];
        if(score >= t.floorScore) v = t.floorBand[k] + (lo[1] - t.floorBand[k]) * (score - t.floorScore) / (lo[0] - t.floorScore);
      }
    }
    out[k] = v == null ? null : diagRoundHalf(v);
  });
  return out;
}

/* ---------- Tier / capacity / honest report (pure functions; after the AI version ships, the local version stays as fallback) ---------- */

function diagPhaseOf(days){
  if(days == null) return null;
  return DIAG_PHASES.find(p => days >= p.min) || DIAG_PHASES[DIAG_PHASES.length-1];
}

function diagCapacity(d){
  const wdMin = Math.round((Math.max(0, Number(d.wdHours) || 0)) * 60);
  const weMin = Math.round((Math.max(0, Number(d.weHours) || 0)) * 60);
  const weekMin = wdMin * 5 + weMin * 2;
  return { wdMin, weMin, weekMin, avgMin: Math.round(weekMin/7) };
}

function diagBuildReport(d){
  const tg = (DATA.settings && DATA.settings.targets) || {};
  const cd = examCountdown();
  const days = cd.daysLeft;
  const phase = diagPhaseOf(days);
  const caps = diagCapacity(d);
  const gaps = {};
  DIAG_SUBS.forEach(([k]) => {
    const cur = d.bands ? d.bands[k] : null, want = Number(tg[k]);
    gaps[k] = (cur != null && want > 0) ? Math.round((want - cur) * 2) / 2 : null;
  });
  let maxGap = 0, maxSub = null;
  DIAG_SUBS.forEach(([k,lab]) => { if(gaps[k] != null && gaps[k] > maxGap){ maxGap = gaps[k]; maxSub = k; } });
  const maxLab = maxSub ? (DIAG_SUBS.find(x => x[0] === maxSub) || [])[1] : '';
  const targetsMissing = DIAG_SUBS.filter(([k]) => !(Number(tg[k]) > 0)).map(([,lab]) => lab);
  const bandsMissing = DIAG_SUBS.filter(([k]) => !d.bands || d.bands[k] == null).map(([,lab]) => lab);
  let needDays = 0;
  DIAG_SUBS.forEach(([k]) => { if(gaps[k] > 0) needDays = Math.max(needDays, Math.round(gaps[k]/0.5) * DIAG_RATE[k]); });
  /* Realistically reachable score for the bottleneck subject (use it to tell the truth when time is short) */
  const reachable = {};
  if(days != null && maxSub){
    const cur = d.bands[maxSub] || 0;
    reachable[maxSub] = diagRoundHalf(Math.min(Number(tg[maxSub])||9, cur + Math.floor(days / DIAG_RATE[maxSub] * 2) / 2));
  }

  let verdict = { k:'unknown', text:'信息还不够，没法给你打包票。' };
  if(maxGap <= 0 && bandsMissing.length < 4 && DIAG_SUBS.some(([k]) => d.bands && d.bands[k] != null && Number(tg[k]) > 0 && d.bands[k] >= Number(tg[k]))){
    verdict = { k:'reached', text:'按现有成绩，你已经达到目标分了。接下来重点是稳住状态、熟悉考试流程，别手生。' };
  }else if(maxGap > 0){
    if(days == null){
      verdict = { k:'unknown', text:'缺口已经能看出来（' + maxLab + '差 ' + maxGap + ' 分），但你还没设考试日期，时间够不够没法判断——先去「我的」填上考试日期。' };
    }else if(days <= 2){
      verdict = { k:'no', text:'说实话：只剩 ' + days + ' 天，现在学新东西性价比极低，' + maxLab + '不可能在这几天提 ' + maxGap + ' 分。只做三件能保底的事：背单词 30 分钟、口语 Part 1 快答、写作模板默写。' };
    }else if(days <= 7 && maxGap >= 1){
      verdict = { k:'no', text:'说实话：' + days + ' 天内把' + maxLab + '从 ' + d.bands[maxSub] + ' 提到 ' + tg[maxSub] + '（+' + maxGap + '）基本不可能——雅思一次明显提分通常需要数百小时。别再铺新内容，这几天只做真题模考和保底三件事。' };
    }else{
      const longShot = d.bands[maxSub] <= 4.5 && Number(tg[maxSub]) >= 7;
      if(longShot && days < 180){
        verdict = { k:'no', text:'说实话：从 ' + d.bands[maxSub] + ' 分到 7.0 通常是 6 个月以上的工程，你只有 ' + days + ' 天。' + days + ' 天内' + maxLab + '现实可达约 ' + (reachable[maxSub]||'--') + ' 分。建议把这次考试当模考，同时报一场更晚的。' };
      }else if(days >= needDays * 1.25){
        verdict = { k:'yes', text:'时间够用：补上最大缺口（' + maxLab + ' +' + maxGap + '）约需 ' + needDays + ' 天，你有 ' + days + ' 天，还留得出复盘和模考的余量。' };
      }else if(days >= needDays * 0.7){
        verdict = { k:'tight', text:'时间偏紧：补' + maxLab + '的缺口约需 ' + needDays + ' 天，你有 ' + days + ' 天。时间必须集中投给' + maxLab + '；按现实节奏，' + days + ' 天' + maxLab + '大约能到 ' + (reachable[maxSub]||tg[maxSub]) + ' 分。' };
      }else{
        verdict = { k:'no', text:'说实话：时间不够。补' + maxLab + ' ' + maxGap + ' 分约需 ' + needDays + ' 天，你只有 ' + days + ' 天。' + days + ' 天内' + maxLab + '现实可达约 ' + (reachable[maxSub]||'--') + ' 分——要么调低目标，要么把这次当练兵、准备再考一次。' };
      }
    }
  }else if(bandsMissing.length === 4){
    verdict = { k:'unknown', text:'还没有任何现状成绩，先做一次模考，或填一个高考 / 四六级分数，结论会立刻具体起来。' };
  }

  const bullets = [];
  if(!cd.hasExam) bullets.push('你还没设置考试日期，时间策略没法倒排。去「我的」填好考试日期后重新诊断，结论会准很多。');
  if(targetsMissing.length) bullets.push('目标分没填全（缺：' + targetsMissing.join('、') + '），这些科目没算缺口。');
  if(bandsMissing.length) bullets.push(bandsMissing.join('、') + ' 没有成绩依据，计划只能按目标分倒推；建议先做一次对应科目的模考校准。');
  if(d.ref && DIAG_SUBS.some(([k]) => d.bandSrc && d.bandSrc[k] && d.bandSrc[k].s === 'ref')){
    const refName = (DIAG_REF_TABLE[d.ref.type] || {}).label || '校外成绩';
    bullets.push(refName + '与雅思的题型、评分差异很大，换算分只是保守起点，建议用一套雅思真题模考校准。');
    if(d.ref.type === 'cet4' && d.ref.score < 500) bullets.push('特别提醒：四级及格不等于雅思够用——四级 425 大约只对应雅思 4.5–5.0，而多数学校门槛是 5.5 / 6.0。');
  }
  if(gaps.writing >= 1) bullets.push('写作差 ' + gaps.writing + ' 分：写作是输出项，每 0.5 分通常要 4–6 周成篇练习加批改，考前几天突击没有用。');
  if(gaps.speaking >= 1) bullets.push('口语差 ' + gaps.speaking + ' 分：口语也是输出项，每 0.5 分约需 4–6 周持续开口，最后一周只能保流利度、提不了档。');
  if((gaps.listening > 0 || gaps.reading > 0) && (gaps.listening < 1.5 && gaps.reading < 1.5)) bullets.push('听读是输入项、提分最快（每 0.5 分约 2–3 周精练），时间紧时优先把时间投在这里。');
  if(gaps.listening >= 1.5 || gaps.reading >= 1.5) bullets.push('听读缺口不小：6.5 以下靠精练真题提分快，6.5 以上每一步都更慢，要留足时间。');
  if(caps.weekMin <= 0) bullets.push('你填的每周可学时间是 0——计划排不出来，至少给工作日或周末填一点时间。');
  else bullets.push('你一周约有 ' + (caps.weekMin/60).toFixed(1) + ' 小时可学（工作日 ' + (d.weHours!=null && d.wdHours!=null ? d.wdHours : '--') + ' 小时/天，周末 ' + d.weHours + ' 小时/天）。');
  if(phase) bullets.push(phase.desc);

  return { tg, cd, days, phase, caps, gaps, maxGap, maxSub, maxLab, needDays,
           targetsMissing, bandsMissing, verdict, bullets, reachable };
}

/* ---------- Questionnaire transient state ---------- */

function diagDefaultForm(){
  const ex = diagExtractBands();
  const s = DATA.settings || {};
  const dH = Number(s.dailyGoalHours) > 0 ? Number(s.dailyGoalHours) : 1.5;
  return { identity:'other', slots:DIAG_IDENTITY.other.slots.slice(), wdHours:dH, weHours:4,
           ref:null, bands:ex.bands, src:ex.src };
}

function diagCloneForm(d){
  return { identity:d.identity || 'other', slots:(d.slots || []).slice(),
           wdHours:d.wdHours, weHours:d.weHours, ref:d.ref || null,
           bands:Object.assign({ listening:null, reading:null, writing:null, speaking:null }, d.bands || {}),
           src:Object.assign({ listening:null, reading:null, writing:null, speaking:null }, d.bandSrc || {}) };
}

function diagCollectForm(){
  const st = diagFormState; if(!st) return null;
  DIAG_SUBS.forEach(([k]) => {
    const el = document.getElementById('dgB_' + k);
    const old = parseFloat(el.getAttribute('data-old'));
    const v = parseFloat(el.value);
    if(v >= 0 && v <= 9){
      st.bands[k] = diagRoundHalf(v);
      // Prefilled value untouched → keep the original source. Must compare numerically: data-old="6.0" but String(6)==="6"; a string comparison falsely flags manual edits
      st.src[k] = (!isNaN(old) && Math.abs(v - old) < 1e-9) ? st.src[k] : { s:'manual' };
    }else{
      st.bands[k] = null; st.src[k] = null;   // Cleared = she explicitly means this subject isn't assessed
    }
  });
  const rt = document.getElementById('dgRefType').value;
  const rs = parseFloat(document.getElementById('dgRefScore').value);
  st.ref = (rt && rs > 0) ? { type:rt, score:rs } : null;
  if(st.ref){   // Conversion only fills subjects still empty; never overwrites the IELTS scores she entered
    const rb = diagRefBands(st.ref.type, st.ref.score);
    if(rb) DIAG_SUBS.forEach(([k]) => { if(st.bands[k] == null && rb[k] != null){ st.bands[k] = rb[k]; st.src[k] = { s:'ref' }; } });
  }
  st.identity = document.getElementById('dgIdentity').value || 'other';
  st.slots = DIAG_SLOTS.map(s => s.k).filter(k => {
    const el = document.getElementById('dgSlot_' + k); return el && el.checked;
  });
  const wd = parseFloat(document.getElementById('dgWdHours').value);
  const we = parseFloat(document.getElementById('dgWeHours').value);
  st.wdHours = (wd > 0) ? wd : 0;
  st.weHours = (we > 0) ? we : 0;
  return st;
}

function diagPersist(st){
  const d = { v:1, ts:Date.now(), identity:st.identity, slots:st.slots,
              wdHours:st.wdHours, weHours:st.weHours, ref:st.ref,
              bands:st.bands, bandSrc:st.src };
  DATA.settings.diagnosis = d;
  DATA.settings._fieldTs = DATA.settings._fieldTs || {};
  DATA.settings._fieldTs.diagnosis = Date.now();
  hubSave();
  return d;
}

/* ---------- Entry card / overview (inside the Planning tab) ---------- */

function diagBandTxt(v){ return v == null ? '<span class="dg-na">未评估</span>' : v.toFixed(1); }

function renderDiagEntry(){
  const root = document.getElementById('diagRoot'); if(!root) return;
  const d = DATA.settings && DATA.settings.diagnosis;
  if(!d){
    /* 🔴 PLAN-DIAG-EMPTY-COPY-1 (10-29, dictated by her at 19:5x): changed the empty-state copy from "sales-pitch tone" to "guidance that doesn't boast".
       Her intent: people with a clear goal **don't need** the diagnosis — they can go at their own pace; only beginners with truly no direction use this,
       and what AI produces is a **reference** plan, not the standard answer — everybody is different; what you know yourself is what suits you.
       The old copy "See how far you are from your goal in 3 minutes / if your goal is unrealistic we'll tell you straight, no coddling" was selling-point wording;
       she said "no over-promotion, no showing off", so the whole block was replaced; the structure (hero / step list / two buttons) wasn't touched at all.
       11-09 fix: after clicking "No thanks, I'll go my own way", this card collapses to a one-line reversible collapsed state for the session,
       no longer repeatedly asking whether to do the diagnosis; to do it, just click the button in the collapsed state. The original guide card is unchanged. */
    if(diagDeclined()){
      root.innerHTML =
        '<div class="card dg-hero dg-self">'
        + '<p class="dg-hero-p">按自己的走法来就行。</p>'
        + '<button type="button" id="dgStart" class="dg-text-btn">需要的话，做一次诊断</button>'
        + '</div>';
      document.getElementById('dgStart').addEventListener('click', function(){
        try{ sessionStorage.removeItem('hub_diag_declined'); }catch(e){}
        openDiagForm();
      });
      return;
    }
    root.innerHTML =
      '<div class="card dg-hero">'
      + '<div class="dg-hero-ic p0-target-b">' + '<svg class="p0-ic" viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/></svg>' + '</div>'
      + '<h2>备考诊断</h2>'
      + '<p class="dg-hero-p">有清晰的目标和节奏，就不需要这一步，按自己的走法来就行。'
      + '<br>实在没方向的话，可以让 AI 结合你的情况出一份参考计划。</p>'
      + '<ul class="dg-hero-steps">'
      + '<li>会读你在站内的模考与练习成绩；没有也能手填，或用高考 / 四六级成绩换算</li>'
      + '<li>还要知道你一周哪些时段真的有空</li>'
      + '<li>出来的是一份参考，不是标准答案——适合你的节奏，还是你自己最清楚</li>'
      + '</ul>'
      + '<button type="button" id="dgStart" class="btn-primary dg-block-btn">需要的话，做一次诊断</button>'
      + '<button type="button" id="dgSkip" class="dg-text-btn">不用，按我自己的来</button>'
      + '</div>';
    document.getElementById('dgStart').addEventListener('click', openDiagForm);
    document.getElementById('dgSkip').addEventListener('click', diagGoSelf);
    return;
  }
  const r = diagBuildReport(d);
  const chips = DIAG_SUBS.map(([k,lab]) => {
    const cur = d.bands[k], t = Number(r.tg[k]);
    const gap = r.gaps[k];
    return '<div class="dg-chip"><span class="dg-chip-lab">' + lab + '</span>'
      + '<span class="dg-chip-bands">' + diagBandTxt(cur) + ' → ' + (t > 0 ? t.toFixed(1) : '<span class="dg-na">--</span>') + '</span>'
      + (gap > 0 ? '<span class="dg-chip-gap">差 ' + gap.toFixed(1) + '</span>' : (cur != null && t > 0 ? '<span class="dg-chip-ok">已达线</span>' : ''))
      + '</div>';
  }).join('');
  root.innerHTML =
    '<div class="card dg-summary">'
    + '<div class="dg-sum-head"><div><div class="dg-sum-title">备考诊断'
    + (d.ai ? '<span class="dg-sum-ai">含 AI 评定</span>' : '') + '</div>'
    + '<div class="dg-sum-sub">' + (r.phase ? escapeHtml(r.phase.label) + ' · ' : '') + (r.cd.hasExam ? '距考试 ' + r.days + ' 天' : '未设置考试日期')
    + ' · 每周约 ' + (r.caps.weekMin/60).toFixed(1) + ' 小时</div></div>'
    + '<button type="button" id="dgRedo" class="dg-text-btn">重新诊断</button></div>'
    + '<div class="dg-verdict dg-v-' + r.verdict.k + '">' + escapeHtml(r.verdict.text) + '</div>'
    + '<div class="dg-chips">' + chips + '</div>'
    + (d.plan ? '<div class="dg-planline"><span class="dg-planline-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M16 3v4M8 3v4M3 10h18"/></svg></span><span class="dg-planline-txt">已生成 '
      + d.plan.days + ' 天计划 · ' + planMd(d.plan.firstDate) + ' 起 · ' + d.plan.tasks + ' 个任务</span>'
      + '<button type="button" id="dgGoToday" class="dg-text-btn">去今日任务</button></div>' : '')
    + '<button type="button" id="dgView" class="btn-primary dg-block-btn">查看完整诊断报告</button>'
    + '</div>';
  document.getElementById('dgRedo').addEventListener('click', openDiagForm);
  document.getElementById('dgView').addEventListener('click', () => openDiagReport());
  const _go = document.getElementById('dgGoToday');
  if(_go) _go.addEventListener('click', diagGoToday);
}

/* "No thanks, I'll go my own way" (11-09 fix BTN-LOGIC-1): clicking this button is her explicitly choosing her own planning;
   it must not generate an AI reference plan, let alone pop the full-screen diagnosis report. The old implementation used the default form diagPersist +
   openDiagReport, so the result still went into the "make a plan" report — the opposite of the button's label.
   Now it does only three things: record a lightweight flag for the session (sessionStorage; not in DATA, not part of cloud sync,
   no new sync fields), collapse the right column's guide card into a reversible collapsed state, and return to the "Today" tab, focusing the add-task input.
   Doesn't write DATA.settings.diagnosis, doesn't call diagPersist / openDiagReport, doesn't pop an overlay. */
/* 🔴 TDZ iron rule (see the file header and :994): the ready() callback runs synchronously during script evaluation,
   when the top-level consts below aren't initialized yet and fall into the temporal dead zone. So always use literals here;
   declare no top-level const / var, ensuring diagDeclined() can read the session flag during the first synchronous render. */
function diagDeclined(){
  try{ return sessionStorage.getItem('hub_diag_declined') === '1'; }catch(e){ return false; }
}
function diagGoSelf(){
  try{ sessionStorage.setItem('hub_diag_declined', '1'); }catch(e){}
  renderDiagEntry();
  setPlanTab('today');
  /* Focus the add-task input actually visible on the "Today" page: #mkAddText is the redesigned input;
     #planText lives in the old .card hidden by P-1R (focus has no effect), so it's only a fallback. */
  let box = document.getElementById('mkAddText');
  if(!box || !box.offsetParent) box = document.getElementById('planText');
  if(box && box.offsetParent){ box.focus(); box.scrollIntoView({ block:'center' }); }
}

/* ---------- Full-screen overlay (questionnaire / report, two screens) ---------- */

function closeDiagOverlay(){
  const ov = document.getElementById('diagOverlay');
  if(!ov) return;
  ov.hidden = true;
  ov.innerHTML = '';
  diagFormState = null;
  /* The AI request may have just returned while the report was open (only #dgAi was refreshed); when closing, fill in the entry card's "includes AI assessment" badge and other states */
  if(document.getElementById('diagRoot')) renderDiagEntry();
}

function openDiagForm(){
  diagFormState = (DATA.settings && DATA.settings.diagnosis)
    ? diagCloneForm(DATA.settings.diagnosis) : diagDefaultForm();
  renderDiagForm();
}

function renderDiagForm(){
  const st = diagFormState;
  const ov = document.getElementById('diagOverlay'); if(!ov) return;
  const tg = (DATA.settings && DATA.settings.targets) || {};
  const cd = examCountdown();
  const slotChk = (g) => DIAG_SLOTS.filter(s => s.group === g).map(s =>
    '<label class="dg-slot" for="dgSlot_' + s.k + '"><input type="checkbox" id="dgSlot_' + s.k + '"'
    + (st.slots.indexOf(s.k) >= 0 ? ' checked' : '') + '><span>' + s.label + '</span></label>').join('');
  const bandInput = (k, lab) => {
    const v = st.bands[k], sr = st.src[k];
    return '<div class="dg-band-field"><label for="dgB_' + k + '">' + lab + '</label>'
      + '<input type="number" id="dgB_' + k + '" class="dg-num" data-old="' + (v == null ? '' : v.toFixed(1)) + '"'
      + ' value="' + (v == null ? '' : v.toFixed(1)) + '" min="0" max="9" step="0.5" inputmode="decimal" placeholder="--">'
      + '<span class="dg-band-src">' + (sr ? escapeHtml(DIAG_SRC_LABEL[sr.s] || sr.s) + (sr.date ? ' ' + sr.date.slice(5) : '') : '可留空') + '</span></div>';
  };
  const identOpts = Object.keys(DIAG_IDENTITY).map(k =>
    '<option value="' + k + '"' + (st.identity === k ? ' selected' : '') + '>' + DIAG_IDENTITY[k].label + '</option>').join('');
  const refOpts = [['','没考过雅思，也不填校外成绩'],['gaokao','高考英语（满分 150）'],['cet4','大学英语四级'],['cet6','大学英语六级']]
    .map(o => '<option value="' + o[0] + '"' + ((st.ref && st.ref.type) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('');
  const autoFound = DIAG_SUBS.some(([k]) => st.bands[k] != null && st.src[k] && st.src[k].s !== 'manual');
  ov.innerHTML =
    '<div class="dg-page">'
    + '<div class="dg-top"><strong>备考诊断</strong><button type="button" id="dgClose" class="dg-x" aria-label="关闭">×</button></div>'
    + '<div class="dg-body">'
    + (!cd.hasExam ? '<div class="dg-warn">还没设置考试日期，时间策略没法倒排。<a href="settings.html">去设置考试日期</a>（设置完回到本页重新打开即可）</div>' : '')
    + '<section class="dg-sec"><h3>① 你现在的水平</h3>'
    + (autoFound ? '<p class="dg-hint">已自动读取你在站内的成绩（可直接修改，数字就是你的真实估计）：</p>'
                : '<p class="dg-hint">没找到你的模考成绩。可以先做模考，或现在手填，也可以用下面的高考 / 四六级成绩换算。</p>')
    + '<div class="dg-band-grid">' + DIAG_SUBS.map(([k,lab]) => bandInput(k, lab)).join('') + '</div>'
    + '<div class="dg-ref-row"><select id="dgRefType">' + refOpts + '</select>'
    + '<input type="number" id="dgRefScore" class="dg-num" value="' + (st.ref ? st.ref.score : '') + '" min="0" inputmode="numeric" placeholder="填分数，如 480 / 120"></div>'
    + '<p class="dg-hint">校外成绩只用来补你留空的科目，且按保守口径换算；以雅思真题模考分为最准。</p>'
    + '</section>'
    + '<section class="dg-sec"><h3>② 你的目标与考试</h3>'
    + '<div class="dg-readonly-row"><span>目标分</span><span>'
    + DIAG_SUBS.map(([k,lab]) => lab + ' ' + (Number(tg[k]) > 0 ? tg[k] : '--')).join(' · ')
    + (Number(tg.overall) > 0 ? ' · 总分 ' + tg.overall : '') + '</span>'
    + '<a href="settings.html">修改</a></div>'
    + '<div class="dg-readonly-row"><span>考试日期</span><span>' + (cd.hasExam ? cd.raw + '（' + cd.label + '）' : '未设置') + '</span>'
    + '<a href="settings.html">修改</a></div>'
    + '</section>'
    + '<section class="dg-sec"><h3>③ 你一周哪些时段有空</h3>'
    + '<div class="dg-field-row"><label for="dgIdentity">你的身份</label><select id="dgIdentity">' + identOpts + '</select></div>'
    + '<p class="dg-hint">勾选通常能学习的时段（选身份会先帮你勾一套，可随意改）：</p>'
    + '<div class="dg-slots"><div class="dg-slot-group"><span class="dg-slot-gl">工作日</span>' + slotChk('wd') + '</div>'
    + '<div class="dg-slot-group"><span class="dg-slot-gl">周末</span>' + slotChk('we') + '</div></div>'
    + '<div class="dg-field-row"><label for="dgWdHours">工作日每天能学</label>'
    + '<input type="number" id="dgWdHours" class="dg-num dg-hours" value="' + st.wdHours + '" min="0" step="0.5" inputmode="decimal"> 小时</div>'
    + '<div class="dg-field-row"><label for="dgWeHours">周末每天能学</label>'
    + '<input type="number" id="dgWeHours" class="dg-num dg-hours" value="' + st.weHours + '" min="0" step="0.5" inputmode="decimal"> 小时</div>'
    + '</section>'
    + '</div>'
    + '<div class="dg-foot"><button type="button" id="dgGen" class="btn-primary dg-block-btn">生成我的诊断报告（免费）</button>'
    + '<button type="button" id="dgSkip2" class="dg-text-btn">全部跳过，直接用默认</button></div>'
    + '</div>';
  ov.hidden = false;
  document.getElementById('dgClose').addEventListener('click', closeDiagOverlay);
  document.getElementById('dgGen').addEventListener('click', () => {
    const st2 = diagCollectForm();
    const d = diagPersist(st2);
    renderDiagEntry();
    openDiagReport(d, 'loading');
  });
  document.getElementById('dgSkip2').addEventListener('click', () => {
    diagFormState = diagDefaultForm();
    const d = diagPersist(diagFormState);
    renderDiagEntry();
    openDiagReport(d, 'loading');
  });
  document.getElementById('dgIdentity').addEventListener('change', e => {
    const tpl = DIAG_IDENTITY[e.target.value] || DIAG_IDENTITY.other;
    DIAG_SLOTS.forEach(s => { const el = document.getElementById('dgSlot_' + s.k); if(el) el.checked = tpl.slots.indexOf(s.k) >= 0; });
  });
  /* When checking a weekend time slot, give the weekend duration a convenient default (2h/slot); once she has manually changed the number, don't overwrite it */
  let weTouched = false;
  const weInput = document.getElementById('dgWeHours');
  weInput.addEventListener('input', () => { weTouched = true; });
  DIAG_SLOTS.filter(s => s.group === 'we').forEach(s => {
    document.getElementById('dgSlot_' + s.k).addEventListener('change', () => {
      if(weTouched) return;
      const n = DIAG_SLOTS.filter(x => x.group === 'we' && document.getElementById('dgSlot_' + x.k).checked).length;
      if(n > 0) weInput.value = n * 2;
    });
  });
  ov.scrollTop = 0;
}

/* ---------- Report screen ---------- */

function openDiagReport(d, aiMode){
  d = d || (DATA.settings && DATA.settings.diagnosis);
  const ov = document.getElementById('diagOverlay'); if(!ov || !d) return;
  const r = diagBuildReport(d);
  const rows = DIAG_SUBS.map(([k,lab]) => {
    const cur = d.bands[k], t = Number(r.tg[k]), gap = r.gaps[k], sr = d.bandSrc[k];
    return '<tr><td>' + lab + '</td><td>' + (cur == null ? '--' : cur.toFixed(1))
      + (sr ? '<div class="dg-rsrc">' + escapeHtml(DIAG_SRC_LABEL[sr.s] || sr.s) + (sr.date ? ' · ' + sr.date : '') + '</div>' : '') + '</td>'
      + '<td>' + (t > 0 ? t.toFixed(1) : '--') + '</td>'
      + '<td>' + (gap == null ? '--' : (gap > 0 ? '差 ' + gap.toFixed(1) : '已达线')) + '</td></tr>';
  }).join('');
  ov.innerHTML =
    '<div class="dg-page">'
    + '<div class="dg-top"><strong>诊断报告</strong><button type="button" id="dgClose" class="dg-x" aria-label="关闭">×</button></div>'
    + '<div class="dg-body">'
    + '<div class="dg-verdict dg-v-' + r.verdict.k + ' dg-verdict-lg">' + escapeHtml(r.verdict.text) + '</div>'
    + '<div class="dg-cards">'
    + '<div class="dg-mini card"><div class="dg-mini-k">距考试</div><div class="dg-mini-v">' + (r.cd.hasExam ? r.days + ' 天' : '--') + '</div>'
    + '<div class="dg-mini-s">' + (r.phase ? escapeHtml(r.phase.label) : '先设考试日期') + '</div></div>'
    + '<div class="dg-mini card"><div class="dg-mini-k">每周可学</div><div class="dg-mini-v">' + (r.caps.weekMin/60).toFixed(1) + 'h</div>'
    + '<div class="dg-mini-s">工作日 ' + d.wdHours + 'h · 周末 ' + d.weHours + 'h</div></div>'
    + '<div class="dg-mini card"><div class="dg-mini-k">最大缺口</div><div class="dg-mini-v">' + (r.maxSub ? r.maxLab + ' +' + r.maxGap.toFixed(1) : '--') + '</div>'
    + '<div class="dg-mini-s">' + (r.needDays > 0 ? '约需 ' + r.needDays + ' 天' : '保持题感即可') + '</div></div>'
    + '</div>'
    + '<section class="dg-sec"><h3>四科明细</h3>'
    + '<table class="dg-table"><thead><tr><th>科目</th><th>现状</th><th>目标</th><th>缺口</th></tr></thead><tbody>'
    + rows + '</tbody></table></section>'
    + '<section class="dg-sec"><h3>给你的实话</h3><ul class="dg-bullets">'
    + r.bullets.map(b => '<li>' + escapeHtml(b).replace(
        '去「我的」填好考试日期后重新诊断，结论会准很多。',
        '<a href="settings.html">去「我的」填考试日期</a>，填完重新诊断结论会准很多。') + '</li>').join('')
    + '</ul></section>'
    /* AI personalized assessment: a free increment on top of the honest local base, five states: stored/loading/idle/error/login */
    + '<section class="dg-sec dg-ai" id="dgAi" aria-live="polite"></section>'
    /* Full study plan generation (commit3): members only, six states: idle/checking/loading/success/locked/error */
    + '<section class="dg-sec dg-plan" id="dgPlan" aria-live="polite"></section>'
    + '</div>'
    + '<div class="dg-foot"><button type="button" id="dgRedo2" class="btn-primary dg-block-btn">重新诊断 / 修改答案</button></div>'
    + '</div>';
  ov.hidden = false;
  document.getElementById('dgClose').addEventListener('click', closeDiagOverlay);
  document.getElementById('dgRedo2').addEventListener('click', openDiagForm);
  /* aiMode: 'loading' = just submitted an automatic request; 'stored' = an assessment exists, show it directly; 'idle' = never assessed/last attempt failed (show manual entry).
     When aiMode isn't passed (re-entering from the overview), infer by reading d.ai live — the overview card may hold a stale d closure from before persistence; don't trust the snapshot. */
  if(aiMode === 'loading'){
    renderDiagAiBox('loading');
    diagRequestAi({ bands:d.bands, src:d.bandSrc });
  }else if(aiMode === 'stored' || (!aiMode && d.ai)){
    renderDiagAiBox('stored');
  }else{
    renderDiagAiBox('idle');
  }
  /* Plan section: infer by reading d.plan live (re-diagnosing creates a new diagnosis object; old metadata is cleared, persisted tasks are kept,
     and on the next generation planPersist replaces same-marked unfinished items with tombstones according to the covered dates). */
  const _dp = DATA.settings.diagnosis && DATA.settings.diagnosis.plan;
  renderDiagPlanBox(_dp ? 'success' : 'idle');
  ov.scrollTop = 0;
}

/* =====================================================================================
   AI personalized assessment (batch 33 commit2, new callRelay key 'diag')
   Positioning: the honest local report is the always-available base (verdict/gaps guaranteed by our own code; AI can't change it);
   AI only adds increments — per-subject assessment evidence + personalized advice. Any failure leaves the base untouched and never persists half-baked results.
   Backend functions/api/ai.js: diag is exempt from the weekly-5 fallback (10/2 "diagnosis is free" decision), but still requires login
   and is still subject to site-wide daily gate / IP / per-minute risk controls.
   ===================================================================================== */


/* ── Deep version: on-site evidence data summary (10/6) ────────────────────────
   Only summarizes "records that actually exist on the site"; missing is missing (the AI will point out "no data for this subject" in its comments).
   ⚠️ In listening/reading mock records, parts are Section / Passage-level right/wrong (correct/total or score);
      speaking's parts are p1/p2/p3 × fc/lr/gra, writing's breakdown is TR/CC/LR/GRA — all built in, **no question bank needed**.
      Only "question-point level" (which question was wrong, which question type) requires the question itself + per-question answer details → already on the todo list. */
function diagProEvidence(){
  const D = DATA || {};
  const mock = Array.isArray(D.mockRecords) ? D.mockRecords : [];
  const byDate = (a, b) => String(b.date || '').localeCompare(String(a.date || '')) || ((b.ts || 0) - (a.ts || 0));
  const num = v => (v == null || !isFinite(Number(v))) ? null : Number(v);
  const ev = { mockBySub: {}, handScores: [], errorbookN: 0, checkinsN: 0, daysLeft: 0, note: '' };

  ['listening', 'reading'].forEach(t => {
    const recs = mock.filter(r => r && r.type === t && Array.isArray(r.parts) && r.parts.length).sort(byDate);
    const r = recs[0];
    if(!r) return;
    ev.mockBySub[t] = {
      date: r.date || '',
      parts: r.parts.slice(0, 6).map(p => ({
        label: String(p.label || ''),
        score: num(p.score), correct: num(p.correct), total: num(p.total),
      })).filter(p => p.label),
    };
  });

  /* Full speaking-test records: kind==='speaking' (old records have no parts but have p1) */
  const spk = mock.filter(r => r && (r.kind === 'speaking' || (!Array.isArray(r.parts) && (r.p1 || r.p2)))).sort(byDate)[0];
  if(spk){
    const g = (p) => (p && typeof p === 'object' && !Array.isArray(p))
      ? { fc: num(p.fc), lr: num(p.lr), gra: num(p.gra), unanswered: !!p.unanswered } : null;
    const P = (spk.parts && typeof spk.parts === 'object') ? spk.parts : null;
    if(P && (P.p1 || P.p2 || P.p3)){
      ev.mockBySub.speaking = { date: spk.date || '', overall: num(spk.overall), p1: g(P.p1), p2: g(P.p2), p3: g(P.p3) };
    }else if(spk.dims && typeof spk.dims === 'object'){
      ev.mockBySub.speaking = { date: spk.date || '', overall: num(spk.overall), dims: spk.dims };
    }
  }

  /* Writing: the four official criteria from the latest AI correction (structured under result.breakdown) */
  const ws = (Array.isArray(D.writingScores) ? D.writingScores : [])
    .filter(x => x && x.parsed && x.result && typeof x.result === 'object' && x.result.breakdown)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  if(ws[0]){
    const bd = ws[0].result.breakdown || {};
    ev.mockBySub.writing = {
      date: ws[0].date || '', cat: ws[0].tplCat || '', overall: num(ws[0].result.overall),
      TR: num(bd.TR), CC: num(bd.CC), LR: num(bd.LR), GRA: num(bd.GRA),
    };
  }

  ev.handScores = (Array.isArray(D.scores) ? D.scores : []).slice(-4)
    .map(x => ({ date: x.date || '', listening: num(x.listening), reading: num(x.reading), writing: num(x.writing), speaking: num(x.speaking) }));
  ev.errorbookN = Array.isArray(D.errorbook) ? D.errorbook.length : 0;
  ev.checkinsN = Array.isArray(D.checkins) ? D.checkins.length : 0;
  ev.note = '以上全部来自站内真实记录；某科没有数据就直接说没有，不要推测。';
  return ev;
}

/* Deep version messages: local questionnaire + on-site evidence */
function diagProMessages(st, r){
  const tg = {};
  DIAG_SUBS.forEach(([k]) => { tg[k] = Number(r.tg[k]) > 0 ? Number(r.tg[k]) : null; });
  if(Number(r.tg.overall) > 0) tg.overall = Number(r.tg.overall);
  const ev = diagProEvidence();
  ev.daysLeft = r.cd.hasExam ? r.days : 0;
  const payload = {
    now: todayKey(),
    exam: r.cd.hasExam ? { date: r.cd.raw, daysLeft: r.days } : null,
    target: tg,
    bands: DIAG_SUBS.map(([k]) => ({ sub: k, band: (st.bands[k] == null ? null : st.bands[k]), source: (st.src[k] ? st.src[k].s : null) })),
    refExam: st.ref || null,
    weeklyCapacity: { weekdayHoursPerDay: st.wdHours, weekendHoursPerDay: st.weHours, totalMinutesPerWeek: r.caps.weekMin },
    identity: st.identity,
    localConclusion: { key: r.verdict.k, needDays: r.needDays, text: r.verdict.text },
    evidence: ev,
  };
  return [
    { role: 'system', content: DIAG_PRO_SYSTEM },
    { role: 'user', content: '请按约定的 JSON 格式，为下面这位考生做深度评定：\n' + JSON.stringify(payload) },
  ];
}

/* Whitelist of on-site navigable targets (prescription actions may only point here — capabilities the site doesn't have must not appear in buttons) */
function diagProGoMap(){
  const m = {};
  Object.keys(PLAN_WL).forEach(mod => {
    const acts = PLAN_WL[mod].actions || {};
    Object.keys(acts).forEach(a => { m[mod + ':' + a] = { file: PLAN_WL[mod].file, label: PLAN_WL[mod].label }; });
  });
  return m;
}

/* ── Deep version guardrails (10/6) ──────────────────────────────────────────
   Honesty first: ① parts labels must actually exist in evidence (**fabricated Section numbers are dropped**)
             ② prescriptions are written only for subjects below target, and actions must map to the on-site whitelist
             ③ the sum of stages' days ≤ days until the exam
             If any key block is non-compliant, the whole result is rejected (following the existing "AI failure never persists" convention). */
function diagProApplyAi(st, ai, r){
  const base = diagApplyAi(st, ai);
  if(!base) return null;
  const ev = diagProEvidence();

  /* ① Itemized diagnosis: label whitelist = labels that actually exist in evidence */
  const allowLabel = {};
  const put = (k, lab) => { if(!allowLabel[k]) allowLabel[k] = []; if(lab && allowLabel[k].indexOf(lab) < 0) allowLabel[k].push(lab); };
  const L = ev.mockBySub.listening, R = ev.mockBySub.reading, S = ev.mockBySub.speaking, W = ev.mockBySub.writing;
  (L && L.parts || []).forEach(p => put('listening', p.label));
  (R && R.parts || []).forEach(p => put('reading', p.label));
  if(S){ ['p1', 'p2', 'p3'].forEach(k => { if(S[k]) put('speaking', k.toUpperCase()); }); }
  if(W){ ['TR', 'CC', 'LR', 'GRA'].forEach(k => { if(W[k] != null) put('writing', k); }); }

  const parts = {};
  const src = (ai.parts && typeof ai.parts === 'object') ? ai.parts : {};
  DIAG_SUBS.forEach(([k]) => {
    const list = Array.isArray(src[k]) ? src[k] : [];
    const rows = list.map(x => {
      if(!x || typeof x !== 'object') return null;
      const lab = String(x.label || '').trim();
      if(!lab || !((allowLabel[k] || []).indexOf(lab) >= 0)) return null;   // Fabricated label → drop
      const o = { label: lab, note: (typeof x.note === 'string' ? x.note.trim().slice(0, 40) : '') };
      if(x.correct != null) o.correct = Number(x.correct);
      if(x.total != null) o.total = Number(x.total);
      if(x.dims && typeof x.dims === 'object'){
        o.dims = {};
        ['fc', 'lr', 'gra'].forEach(d => { if(x.dims[d] != null) o.dims[d] = Number(x.dims[d]); });
        if(!Object.keys(o.dims).length) delete o.dims;
      }
      return (o.note || o.correct != null || o.dims) ? o : null;
    }).filter(Boolean).slice(0, 6);
    if(rows.length) parts[k] = rows;
  });
  if(!Object.keys(parts).length) return null;      // If not a single item holds up → reject the whole result (don't show a half-finished one)

  /* ② Prescriptions: only for subjects in focus; actions must map to the on-site whitelist */
  const goMap = diagProGoMap();
  const focusSet = {};
  base.focus.forEach(k => { focusSet[k] = 1; });
  const prescriptions = (Array.isArray(ai.prescriptions) ? ai.prescriptions : []).map(x => {
    if(!x || typeof x !== 'object') return null;
    const k = String(x.sub || '');
    if(!focusSet[k]) return null;                                     // No prescriptions for subjects already at target
    const actions = (Array.isArray(x.actions) ? x.actions : []).map(a => {
      if(!a || typeof a !== 'object') return null;
      const go = String(a.go || '');
      if(!goMap[go]) return null;                                      // The site doesn't have this feature → drop
      const text = (typeof a.text === 'string' ? a.text.trim().slice(0, 40) : '');
      if(!text) return null;
      return { text: text, go: go, file: goMap[go].file, label: goMap[go].label };
    }).filter(Boolean).slice(0, 3);
    const check = (typeof x.check === 'string' ? x.check.trim().slice(0, 50) : '');
    if(!actions.length || !check) return null;                          // All actions dropped or no acceptance criterion → drop the whole entry
    return { sub: k, why: (typeof x.why === 'string' ? x.why.trim().slice(0, 40) : ''), actions: actions, check: check };
  }).filter(Boolean).slice(0, 4);
  if(!prescriptions.length) return null;

  /* ③ Stage plan: 2-4 stages; days is a positive integer and the sum ≤ days until exam; subs ⊆ focus */
  const daysLeft = (r && r.cd && r.cd.hasExam) ? Number(r.days) : 0;
  const cap = (daysLeft > 0) ? daysLeft : 14;
  let used = 0;
  const stages = (Array.isArray(ai.stages) ? ai.stages : []).map(x => {
    if(!x || typeof x !== 'object') return null;
    const dd = Math.round(Number(x.days));
    if(!isFinite(dd) || dd <= 0) return null;
    if(used + dd > cap) return null;                                   // Exceeds remaining days → drop
    const doList = (Array.isArray(x.do) ? x.do : []).map(v => String(v || '').trim()).filter(Boolean).slice(0, 3);
    const pass = (typeof x.pass === 'string' ? x.pass.trim().slice(0, 40) : '');
    const title = (typeof x.title === 'string' ? x.title.trim().slice(0, 12) : '');
    if(!title || !doList.length || !pass) return null;
    used += dd;
    const subs = (Array.isArray(x.subs) ? x.subs : []).map(String).filter(k => focusSet[k]).slice(0, 4);
    return { title: title, days: dd, subs: subs, do: doList, pass: pass };
  }).filter(Boolean).slice(0, 4);
  if(stages.length < 2) return null;

  return Object.assign({}, base, { parts: parts, prescriptions: prescriptions, stages: stages, pro: 1 });
}

/* Pure guardrail: AI JSON → persistable d.ai; returns null if key fields are non-compliant (caller keeps the local base, doesn't accept half).
   Subjects with empirical data (mock/exam/correction/practice) forcibly keep her real scores; AI scores only apply to ref/manual/empty subjects. */
/* 🔴 10/6 10:17 she flagged "subjects already at target are shown as 'XX priority' too, which makes no sense" (a real bug; both gates missed it).
   Filter rule (**shared by the render layer and the persist layer**, so her **already-saved old records** also become correct immediately when opened):
   gap = target − current (using the merged final score, empirical score first); gap < 0.5 = at target → not in the priority list, takes no weekly time. */
function diagAiGap(bands, k){
  const tg = (DATA.settings && DATA.settings.targets) || {};
  const t = Number(tg[k]) || 0;
  if(!t) return null;                 // No target set → not included
  const v = bands ? bands[k] : null;
  if(v == null) return null;          // AI couldn't provide a score → not included
  return Math.round((t - v) * 2) / 2;
}
function diagAiFocusList(bands, raw){
  return (Array.isArray(raw) ? raw : [])
    .map(x => String(x))
    .filter(k => DIAG_SUBS.some(([x2]) => x2 === k))
    .filter((k, i, a) => a.indexOf(k) === i)
    .filter(k => { const g = diagAiGap(bands, k); return g != null && g >= 0.5; })
    .slice(0, 4);
}
function diagApplyAi(st, ai){
  if(!ai || typeof ai !== 'object' || Array.isArray(ai)) return null;
  if(!Array.isArray(ai.bullets)) return null;
  const bullets = ai.bullets.map(x => (typeof x === 'string') ? x.trim() : '').filter(Boolean).slice(0, 8);
  if(!bullets.length) return null;
  if(bullets.some(x => x.length > 120)) return null;   // Verbose/out of control → reject the whole result (more honest than silently truncating; caller can retry)
  const verdict = (typeof ai.verdict === 'string') ? ai.verdict.trim().slice(0, 500) : '';
  if(!verdict) return null;
  const clampBand = v => { const n = diagRoundHalf(v); return (n != null && n >= 3 && n <= 9) ? n : null; };
  const bands = {}, bandNotes = {};
  DIAG_SUBS.forEach(([k]) => {
    const isReal = !!(st.src[k] && DIAG_AI_REAL_SRC[st.src[k].s] && st.bands[k] != null);
    if(isReal) bands[k] = st.bands[k];   // Empirical score: ignore the value AI gives
    else bands[k] = (ai.bands && typeof ai.bands === 'object') ? clampBand(ai.bands[k]) : null;
    if(ai.bandNotes && typeof ai.bandNotes === 'object' && typeof ai.bandNotes[k] === 'string'){
      const note = ai.bandNotes[k].trim();
      if(note) bandNotes[k] = note.slice(0, 80);
    }
  });
  /* 🔴 10/6 10:17 she flagged "writing and speaking are already at target, yet it shows all four subjects as priority, which makes no sense".
     Two layers of root cause: ① the prompt only said "focus lists the subjects most worth investing in, in priority order" — **it never said subjects already at target must be excluded**;
             ② frontend validation only did "valid key + dedupe + truncate to 4" — **it didn't remove subjects already at target** → both gates missed it.
     Now double insurance: rules hardcoded in the prompt (rewritten) + hard filtering here by the locally computed gap.
     gap = target − current, using the **merged final score** (empirical score first); anything <0.5 is removed; subjects AI didn't score are removed too. */
  const focus = diagAiFocusList(bands, ai.focus);
  /* Weekly time allocation (new field; if missing, the whole block doesn't render — zero impact on old records) */
  const weekly = (Array.isArray(ai.weekly) ? ai.weekly : [])
    .map(x => {
      if(!x || typeof x !== 'object') return null;
      const k = String(x.sub || '');
      if(!DIAG_SUBS.some(([k2]) => k2 === k)) return null;
      const h = Number(x.hours);
      if(!isFinite(h) || h <= 0 || h > 20) return null;
      const why = (typeof x.why === 'string') ? x.why.trim().slice(0, 40) : '';
      return { sub:k, hours:Math.round(h * 2) / 2, why:why };
    })
    .filter(Boolean)
    .filter(x => { const g = diagAiGap(bands, x.sub); return g == null || g >= 0.5; })   // At-target subjects take no time
    .slice(0, 4);
  const refNote = (typeof ai.refNote === 'string') ? ai.refNote.trim().slice(0, 200) : '';
  return { ts:Date.now(), bands, bandNotes, verdict, bullets, focus, weekly, refNote };
}

function diagFmtTs(ts){
  const x = new Date(ts), p = n => String(n).padStart(2, '0');
  return (x.getMonth() + 1) + '/' + x.getDate() + ' ' + p(x.getHours()) + ':' + p(x.getMinutes());
}

/* Request AI assessment. Persistence and UI are decoupled: success always persists d.ai (not wasted even if the overlay was closed); always check for the element before touching the DOM. */
/* Deep version request (from 10/6 10:50): membership gate in front + backend diagpro also blocks (double insurance).
   Old records (d.ai) remain viewable, but they have no parts/prescriptions/stages — the render layer automatically marks them "light version · upgrade". */
async function diagRequestAi(st){
  try{
    const d0 = DATA.settings && DATA.settings.diagnosis;
    if(!d0) return;
    renderDiagAiBox('checking');
    let isVip = null;
    try{ isVip = await diagVipCheck(); }catch(e){ isVip = null; }
    /* 🔴 Unknown state (network failure / over limit) no longer pops the payment card as if non-member — members clicking once and only then being told to top up
       is the same root cause she reported on 10/6: "I'm clearly a VIP account but it locked me out". Changed to a retry prompt. */
    if(isVip === null){ renderDiagAiBox('error', 'fail'); return; }
    if(!isVip){ renderDiagAiBox('locked'); return; }
    if(window.AiTask) window.AiTask.start('diagpro');
    const r = diagBuildReport(d0);
    const raw = await callRelay('diagpro', diagProMessages(st, r), 0.3, { max_tokens:3000, json_mode:true });
    const ai = diagProApplyAi(st, aiJson(raw), r);
    if(!ai){
      const box0 = document.getElementById('dgAi'); if(box0) renderDiagAiBox('error', 'bad');
      return;
    }
    const d = DATA.settings && DATA.settings.diagnosis;
    if(!d) return;
    DATA.settings.diagnosis = Object.assign({}, d, { ai });
    DATA.settings._fieldTs = DATA.settings._fieldTs || {};
    DATA.settings._fieldTs.diagnosis = Date.now();
    hubSave();
    if(document.getElementById('dgAi')) renderDiagAiBox('stored');
    else renderDiagEntry();   // Overlay already closed: at least refresh the entry card's "includes AI assessment" badge
  }catch(e){
    if(!document.getElementById('dgAi')) return;   // She has left the page: stay silent; next open offers manual retry
    renderDiagAiBox('error', (e && e.code === 'AUTH_REQUIRED') ? 'login' : 'fail');
  }finally{
    if(window.AiTask) window.AiTask.end();
  }
}

/* #dgAi five-state render: loading / stored / idle / error(fail|bad|login). Only refreshes this section. */
/* #dgAi render (from 10/6 10:50 = members-only deep version): seven states
   checking / locked / loading / stored / error(bad|fail|login) / idle
   Deep version has four blocks: teacher verdict (verdict) + itemized diagnosis (parts) + subject-level prescriptions (prescriptions) + stage plan (stages),
   followed by the original six sections (scores / evidence / priorities / weekly time / advice / conversion notes).
   ⚠️ Old records (d.ai, no pro flag) remain viewable but are marked "light version · upgrade to deep version" — we don't pretend they have deep content. */
function renderDiagAiBox(mode, sub){
  const box = document.getElementById('dgAi'); if(!box) return;
  const d = DATA.settings && DATA.settings.diagnosis;
  const lab = (k) => (DIAG_SUBS.find(x => x[0] === k) || [,''])[1];
  const head = '<div class="dg-ai-head"><span class="dg-ai-badge">AI</span><strong>AI 深度诊断</strong>'
    + '<span class="dg-ai-free">会员功能</span></div>';
  const kick = (st) => { renderDiagAiBox('loading'); diagRequestAi(st); };

  if(mode === 'checking'){
    box.innerHTML = head + '<div class="dg-ai-loading"><span class="dg-spinner" aria-hidden="true"></span>正在确认会员权益…</div>';
    return;
  }
  if(mode === 'locked'){
    box.innerHTML = head
      + '<div class="dg-plan-lock-msg">🔒 AI 深度诊断是会员功能。开通后得到：</div>'
      + '<ul class="dg-plan-perks">'
      + '<li>一段老师手写风格的评语：你的问题本质是什么、最该做哪一件事</li>'
      + '<li>分项诊断：听力逐 Section、阅读逐 Passage、口语逐 P1-P3、写作 TR/CC/LR/GRA</li>'
      + '<li>每个未达标科目一张处方：2-3 个动作（能一键跳进站内功能）+ 一条验收标准</li>'
      + '<li>阶段计划：从保最容易拿的分，到补最贵的分，每阶段都有通过线</li>'
      + '</ul>'
      + '<a class="btn-primary dg-block-btn" href="vip.html" style="text-decoration:none;text-align:center">开通会员 · 周卡 ¥19</a>'
      + '<div class="dg-plan-note">诊断结论与每日重排永久免费；深度诊断与完整计划是会员功能。</div>';
    return;
  }
  if(mode === 'loading'){
    box.innerHTML = head + '<div class="dg-ai-loading"><span class="dg-spinner" aria-hidden="true"></span>'
      + '正在读你的模考记录、批改结果与练习数据，做深度诊断，通常 15 秒左右…</div>';
    return;
  }
  if(mode === 'stored' && d && d.ai){
    const ai = d.ai;
    const isPro = !!ai.pro;
    const bandCards = DIAG_SUBS.map(([k, l]) => {
      const v = ai.bands[k], real = !!(d.bandSrc[k] && DIAG_AI_REAL_SRC[d.bandSrc[k].s] && d.bands[k] != null);
      return '<div class="dg-ai-band"><span class="dg-ai-band-lab">' + l + (real ? '<i class="dg-ai-tag">沿用你的'
        + escapeHtml(DIAG_SRC_LABEL[d.bandSrc[k].s] || d.bandSrc[k].s) + '</i>' : '') + '</span>'
        + '<b>' + (v == null ? '--' : v.toFixed(1)) + '</b>'
        + (ai.bandNotes[k] ? '<span class="dg-ai-band-note">' + escapeHtml(ai.bandNotes[k]) + '</span>' : '') + '</div>';
    }).join('');
    const fList = diagAiFocusList(ai.bands, ai.focus);
    const focus = fList.length
      ? '<div class="dg-ai-focus">' + fList.map(k => '<span class="dg-ai-fchip">' + escapeHtml(lab(k)) + ' 优先</span>').join('') + '</div>' : '';
    const wList = (Array.isArray(ai.weekly) ? ai.weekly : []).filter(x => x && x.sub)
      .filter(x => { const g = diagAiGap(ai.bands, x.sub); return g == null || g >= 0.5; });
    const weekly = wList.length
      ? '<div class="dg-ai-weekly"><div class="dg-ai-weekly-t">每周时间这样分</div>'
        + wList.map(w => '<div class="dg-ai-weekly-row"><span class="dg-ai-weekly-sub">' + escapeHtml(lab(w.sub)) + '</span>'
          + '<span class="dg-ai-weekly-h">' + (Number(w.hours) || 0) + ' 小时</span>'
          + (w.why ? '<span class="dg-ai-weekly-why">' + escapeHtml(w.why) + '</span>' : '') + '</div>').join('')
        + '</div>' : '';

    /* ① Teacher verdict: a whole paragraph, not itemized */
    const verdict = ai.verdict
      ? '<div class="dg-pro-verdict"><span class="dg-pro-tag">老师评语</span><p>' + escapeHtml(ai.verdict) + '</p></div>' : '';

    /* ② Itemized diagnosis: labels already validated by the guardrail against the evidence whitelist; render only here */
    const partsHtml = (ai.parts && typeof ai.parts === 'object')
      ? DIAG_SUBS.map(([k, l]) => {
          const rows = Array.isArray(ai.parts[k]) ? ai.parts[k] : [];
          if(!rows.length) return '';
          return '<div class="dg-pro-parts"><div class="dg-pro-parts-t">' + escapeHtml(l) + '</div>'
            + rows.map(p => {
                let numTxt = '';
                if (p.correct != null && p.total != null) numTxt = ' ' + p.correct + '/' + p.total;
                else if(p.score != null) numTxt = ' ' + p.score;
                let dims = '';
                if(p.dims && typeof p.dims === 'object'){
                  const dn = [];
                  if(p.dims.fc != null) dn.push('流利 ' + p.dims.fc);
                  if(p.dims.lr != null) dn.push('词汇 ' + p.dims.lr);
                  if(p.dims.gra != null) dn.push('语法 ' + p.dims.gra);
                  if(dn.length) dims = '（' + dn.join(' · ') + '）';
                }
                return '<div class="dg-pro-parts-row"><span class="dg-pro-parts-l">' + escapeHtml(p.label) + numTxt + dims + '</span>'
                  + (p.note ? '<span class="dg-pro-parts-n">' + escapeHtml(p.note) + '</span>' : '') + '</div>';
              }).join('') + '</div>';
        }).join('')
      : '';

    /* ③ Subject-level prescriptions: actions point only to the on-site whitelist (already validated by the guardrail); clicking jumps straight to the corresponding feature */
    const rxHtml = (Array.isArray(ai.prescriptions) ? ai.prescriptions : []).map((x, ix) => {
      const acts = (x.actions || []).map((a, ai2) => '<button type="button" class="dg-pro-act" data-pro-go="' + a.file + '" title="去' + escapeHtml(a.label) + '">' + escapeHtml(a.text) + '</button>').join('');
      return '<div class="dg-pro-rx"><div class="dg-pro-rx-h"><span class="dg-pro-rx-sub">' + escapeHtml(lab(x.sub)) + '</span>'
        + (x.why ? '<span class="dg-pro-rx-why">' + escapeHtml(x.why) + '</span>' : '') + '</div>'
        + '<div class="dg-pro-acts">' + acts + '</div>'
        + '<div class="dg-pro-check">验收 · ' + escapeHtml(x.check) + '</div></div>';
    }).join('');

    /* ④ Stage plan */
    const stHtml = (Array.isArray(ai.stages) ? ai.stages : []).map(x =>
      '<div class="dg-pro-stage"><div class="dg-pro-stage-h"><b>' + escapeHtml(x.title) + '</b><span>' + x.days + ' 天</span></div>'
      + '<ul class="dg-pro-stage-do">' + (x.do || []).map(v => '<li>' + escapeHtml(v) + '</li>').join('') + '</ul>'
      + '<div class="dg-pro-stage-p">通过线 · ' + escapeHtml(x.pass) + '</div></div>').join('');

    box.innerHTML = head
      + (isPro ? '' : '<div class="dg-pro-oldnote">这是升级前的轻量版评定。开通会员并重新评定，可得老师评语、分项诊断、处方与阶段计划。</div>')
      + verdict
      + (partsHtml ? '<div class="dg-pro-sec-t">分项诊断</div>' + partsHtml : '')
      + (rxHtml ? '<div class="dg-pro-sec-t">弱项处方</div><div class="dg-pro-rxs">' + rxHtml + '</div>' : '')
      + (stHtml ? '<div class="dg-pro-sec-t">阶段计划</div><div class="dg-pro-stages">' + stHtml + '</div>' : '')
      + '<div class="dg-pro-sec-t">四科结论</div>'
      + '<p class="dg-ai-verdict">' + escapeHtml(ai.verdict || '') + '</p>'
      + focus
      + '<div class="dg-ai-bands">' + bandCards + '</div>'
      + weekly
      + '<ul class="dg-ai-bullets">' + (ai.bullets || []).map(b => '<li>' + escapeHtml(b) + '</li>').join('') + '</ul>'
      + (ai.refNote ? '<div class="dg-ai-ref">' + escapeHtml(ai.refNote) + '</div>' : '')
      + '<div class="dg-ai-ts">AI 评定时间 ' + diagFmtTs(ai.ts) + '（结论仅供参考，最终以你的雅思真题模考分为准）</div>';
    box.querySelectorAll('[data-pro-go]').forEach(b => b.addEventListener('click', () => {
      const url = b.getAttribute('data-pro-go');
      if(url) hubSoftGo(url);
    }));
    return;
  }
  if(mode === 'error' && sub === 'login'){
    box.innerHTML = head + '<div class="dg-ai-msg">登录后可以获取 AI 深度诊断。</div>'
      + '<a class="btn-primary dg-block-btn" href="login.html" style="text-decoration:none;text-align:center">去登录 / 注册</a>';
    return;
  }
  if(mode === 'error'){
    const msg = sub === 'vip'
      ? '深度诊断是会员功能，开通后即可获取。'
      : (sub === 'bad' ? 'AI 这次返回的内容不完整，换个时间再试一次。'
        : '深度诊断暂时没拿到（网络或服务波动）。上面的本地结论不受影响，可以先用。');
    box.innerHTML = head + '<div class="dg-ai-msg">' + msg + '</div>'
      + '<button type="button" class="dg-text-btn" id="dgAiRetry">重试深度诊断</button>';
    document.getElementById('dgAiRetry').addEventListener('click', () =>
      kick(d ? { bands:d.bands, src:d.bandSrc } : { bands:{}, src:{} }));
    return;
  }
  /* idle: not assessed (including re-entering after a previous failure) */
  box.innerHTML = head + '<div class="dg-ai-msg">AI 会读你的模考记录、批改结果与练习数据，给一段老师评语 + 分项诊断 + 弱项处方 + 阶段计划。会员功能，一次约 15 秒。</div>'
    + '<button type="button" class="btn-primary dg-block-btn" id="dgAiGo">获取 AI 深度诊断</button>'
    + '<div class="dg-plan-note">开通后一次生成，结论长期有效；改了答案可以重新评定。</div>';
  document.getElementById('dgAiGo').addEventListener('click', () =>
    kick(d ? { bands:d.bands, src:d.bandSrc } : { bands:{}, src:{} }));
}

/* =====================================================================================
   Full study plan generation (commit3)
   ===================================================================================== */

/* Date list to schedule this time: if the exam is near, use the actual number of days (0 days on exam day still schedules 1 day as a floor), otherwise 14 days;
   each day's capacity set by weekday/weekend. Exam already passed (negative) is treated as no exam and fills all 14 days. */
function planSpanDates(daysLeft, caps){
  const hasExamDays = daysLeft != null && daysLeft >= 0;
  const raw = hasExamDays ? Math.max(1, daysLeft) : PLAN_SPAN_MAX;
  const n = Math.max(1, Math.min(PLAN_SPAN_MAX, raw));
  const arr = [];
  for(let i = 0; i < n; i++){
    const iso = addDays(todayKey(), i);
    const dow = new Date(iso + 'T00:00:00').getDay();   // Don't use toISOString (UTC day-boundary issues)
    const weekend = dow === 0 || dow === 6;
    arr.push({ iso, weekend, capMin: weekend ? caps.weMin : caps.wdMin });
  }
  return arr;
}

function planMd(iso){
  if(!iso) return '';
  const x = new Date(iso + 'T00:00:00');
  return isNaN(x.getTime()) ? String(iso) : ((x.getMonth() + 1) + ' 月 ' + x.getDate() + ' 日');
}

/* Assemble the studyplan request: system locks the whitelist/durations/backward scheduling/capacity; user feeds the diagnosis context and date list */
function planBuildMessages(d, r, dates){
  const tg = {};
  DIAG_SUBS.forEach(([k]) => { tg[k] = Number(r.tg[k]) > 0 ? Number(r.tg[k]) : null; });
  if(Number(r.tg.overall) > 0) tg.overall = Number(r.tg.overall);
  const payload = {
    now: todayKey(),
    exam: r.cd.hasExam ? { date:r.cd.raw, daysLeft:r.days } : null,
    phase: r.phase ? r.phase.k : null,
    target: tg,
    bands: DIAG_SUBS.map(([k]) => ({ sub:k, band:(d.bands[k] == null ? null : d.bands[k]),
      source:(d.bandSrc[k] ? d.bandSrc[k].s : null) })),
    gaps: r.gaps,
    capacity: { weekdayMin:r.caps.wdMin, weekendMin:r.caps.weMin, totalMinutesPerWeek:r.caps.weekMin },
    localConclusion: { key:r.verdict.k, needDays:r.needDays, text:r.verdict.text },
    dates: dates.map(x => ({ date:x.iso, weekend:x.weekend, capMin:x.capMin }))
  };
  return [
    { role:'system', content:PLAN_AI_SYSTEM },
    { role:'user', content:'请按约定的 JSON 格式为下面这位考生排完整每日计划：\n' + JSON.stringify(payload) }
  ];
}

function planMinOf(text){
  const m = String(text).match(/(\d+(?:\.\d+)?)\s*分钟/);
  return m ? Math.round(parseFloat(m[1])) : 0;
}

/* Pure guardrail: AI JSON → persistable days (tasks carry min).
   Dates must be in the list; module/action must be in the whitelist; text must be non-empty and contain the minutes;
   params keeps only whitelisted keys; dedupe same-day same-text; if a day's total exceeds capMin×1.15, cut from the tail (keep the first entry so no day is empty);
   ≤2 days keeps only the guaranteed three-item set. Any non-compliance drops only that entry/day; if 0 days remain, return null (caller rejects the whole result). */
function planApplyAi(json, dates, daysLeft){
  if(!json || typeof json !== 'object' || !Array.isArray(json.days)) return null;
  const capOf = {};
  dates.forEach(x => { capOf[x.iso] = x.capMin; });
  const allowDate = iso => Object.prototype.hasOwnProperty.call(capOf, iso);
  const safe = daysLeft != null && daysLeft >= 0 && daysLeft <= 2;
  const out = [];
  const seenDate = new Set();
  for(const day of json.days){
    if(!day || typeof day !== 'object' || !allowDate(day.date) || seenDate.has(day.date)) continue;
    if(!Array.isArray(day.tasks)) continue;
    seenDate.add(day.date);
    const focus = (typeof day.focus === 'string') ? day.focus.trim().slice(0, 10) : '';
    const cap = Math.round((capOf[day.date] || 0) * 1.15);
    const tasks = [];
    const seenText = new Set();
    let usedMin = 0;
    for(const t0 of day.tasks){
      if(!t0 || typeof t0 !== 'object') continue;
      const text = String(t0.text == null ? '' : t0.text).trim();
      if(!text || text.length > 60) continue;
      const min = planMinOf(text);
      if(min <= 0) continue;
      const mod = PLAN_WL[t0.module];
      if(!mod || !Object.prototype.hasOwnProperty.call(mod.actions, t0.action)) continue;
      if(safe && (PLAN_SAFE[t0.module] || []).indexOf(t0.action) === -1) continue;
      const params = {};
      const allowParams = mod.actions[t0.action] || [];
      if(t0.params && typeof t0.params === 'object' && !Array.isArray(t0.params)){
        allowParams.forEach(k => {
          const v = t0.params[k];
          if(typeof v === 'number' && isFinite(v)) params[k] = v;
          else if(typeof v === 'string'){ const s = v.trim(); if(s && s.length <= 12) params[k] = s; }
        });
      }
      if(seenText.has(text)) continue;
      if(cap > 0 && tasks.length && usedMin + min > cap) continue;
      seenText.add(text); usedMin += min;
      tasks.push({ text, min, module:t0.module, action:t0.action, params });
    }
    if(tasks.length) out.push({ date:day.date, focus, tasks });
  }
  return out.length ? out : null;
}

/* Persist: within the covered dates, old same-marked unfinished items are tombstoned then replaced; completed generated items and manual items are kept as-is.
   Metadata written to d.plan (a settings.diagnosis sub-object, carried by the existing field-level sync). */
function planPersist(days){
  let added = 0;
  const tombstones = [];
  days.forEach(day => {
    const p = ensurePlan(day.date);
    p.items = Array.isArray(p.items) ? p.items : [];
    p.items.forEach(it => { if(it && it.gen === PLAN_GEN_TAG && !it.done) tombstones.push(it.id); });
    p.items = p.items.filter(it => !(it && it.gen === PLAN_GEN_TAG && !it.done));
    day.tasks.forEach(t => {
      p.items.push({ id:uid(), text:t.text, done:false, updatedAt:Date.now(),
        module:t.module, action:t.action, params:t.params, gen:PLAN_GEN_TAG });
      added++;
    });
  });
  if(tombstones.length){
    DATA.deletedIds = DATA.deletedIds || [];
    tombstones.forEach(id => { if(DATA.deletedIds.indexOf(id) === -1) DATA.deletedIds.push(id); });
  }
  const d = DATA.settings && DATA.settings.diagnosis;
  if(d){
    d.plan = { ts:Date.now(), days:days.length, firstDate:days[0].date,
               lastDate:days[days.length - 1].date, tasks:added };
    DATA.settings._fieldTs = DATA.settings._fieldTs || {};
    DATA.settings._fieldTs.diagnosis = Date.now();
  }
  hubSave();
  return { added, replaced:tombstones.length };
}

/* Membership gate: from 10/6 20:55, directly reuse common.js's authVipCheck (same source and same convention as writing.js,
   same sessionStorage key + same vip_status endpoint, so two implementations don't drift apart again).
   🔴 The old approach's flaw: in catch, isVip=false and '0' hardcoded into the cache — one network hiccup treated a lifetime member
   as a non-member, and it couldn't be cleared across refreshes. A failed lookup now returns null (unknown), and the caller offers a "retry" way out,
   no longer silently locking users out. */
async function diagVipCheck(){
  let v = null;
  try{ v = await authVipCheck(); }catch(e){ v = null; }
  return v === true;   // Unknown state is treated as "don't block for now", and the caller has been asked to show a retry prompt
}

function diagGoToday(){
  closeDiagOverlay();
  setPlanTab('today');
  render();
}

/* Generate the full plan: membership gate → studyplan → guardrail → persist → jump to Today tab. Any failure means no persistence. */
async function diagGenPlan(){
  const d0 = DATA.settings && DATA.settings.diagnosis;
  if(!d0 || !document.getElementById('dgPlan')) return;
  renderDiagPlanBox('checking');
  let isVip = null;
  try{ isVip = await diagVipCheck(); }catch(e){ isVip = null; }
  if(isVip === null){ renderDiagPlanBox('error', 'fail'); return; }   // Lookup inconclusive = show retry prompt; don't falsely claim they need to top up
  if(!isVip){ renderDiagPlanBox('locked'); return; }
  renderDiagPlanBox('loading');
  if(window.AiTask) window.AiTask.start('studyplan');
  try{
    const d = DATA.settings.diagnosis;
    const r = diagBuildReport(d);
    const dates = planSpanDates(r.days, r.caps);
    const raw = await callRelay('studyplan', planBuildMessages(d, r, dates), 0.4, { max_tokens:4000, json_mode:true });
    const plan = planApplyAi(aiJson(raw), dates, r.days);
    if(!plan){
      if(document.getElementById('dgPlan')) renderDiagPlanBox('error', 'bad');
      return;
    }
    const st = planPersist(plan);
    renderDiagEntry();
    toast('已生成 ' + plan.length + ' 天、' + st.added + ' 个任务，去今日 Tab 开始做');
    diagGoToday();
  }catch(e){
    if(!document.getElementById('dgPlan')) return;
    if(e && e.code === 'AUTH_REQUIRED') renderDiagPlanBox('error', 'login');
    else if(e && e.code === 'vip_required') renderDiagPlanBox('locked');
    else renderDiagPlanBox('error', 'fail');
  }finally{
    if(window.AiTask) window.AiTask.end();
  }
}

/* #dgPlan render: idle / checking / loading / success / locked / error(bad|fail|login). Only refreshes this section. */
function renderDiagPlanBox(mode, sub){
  const box = document.getElementById('dgPlan'); if(!box) return;
  const d = DATA.settings && DATA.settings.diagnosis;
  const head = '<div class="dg-ai-head"><span class="dg-plan-badge">计</span><strong>完整备考计划</strong>'
    + '<span class="dg-ai-free">会员功能</span></div>';
  const spanN = (function(){
    if(!d) return PLAN_SPAN_MAX;
    const r = diagBuildReport(d);
    return planSpanDates(r.days, r.caps).length;
  })();
  if(mode === 'checking'){
    box.innerHTML = head + '<div class="dg-ai-loading"><span class="dg-spinner" aria-hidden="true"></span>正在确认会员权益…</div>';
    return;
  }
  if(mode === 'loading'){
    box.innerHTML = head + '<div class="dg-ai-loading"><span class="dg-spinner" aria-hidden="true"></span>'
      + '正在按你的容量倒排 ' + spanN + ' 天任务（全部可一键跳去做），通常 15 秒左右…</div>';
    return;
  }
  if(mode === 'success' && d && d.plan){
    const p = d.plan;
    box.innerHTML = head
      + '<div class="dg-plan-done">✓ 已生成计划：' + planMd(p.firstDate) + ' 起 ' + p.days + ' 天，共 ' + p.tasks + ' 个任务。'
      + '任务已排进每日计划，做完一件勾一件。</div>'
      + '<button type="button" class="btn-primary dg-block-btn" id="dgPlanGo">去今日任务开始做</button>'
      + '<button type="button" class="dg-text-btn" id="dgPlanAgain">重新生成计划</button>';
    document.getElementById('dgPlanGo').addEventListener('click', diagGoToday);
    document.getElementById('dgPlanAgain').addEventListener('click', diagGenPlan);
    return;
  }
  if(mode === 'locked'){
    box.innerHTML = head
      + '<div class="dg-plan-lock-msg">🔒 完整备考计划是会员功能。开通后一键得到：</div>'
      + '<ul class="dg-plan-perks">'
      + '<li>未来 ' + spanN + ' 天每天具体做什么，2-5 件事，全部能一键跳进对应功能</li>'
      + '<li>严格按你每天可学的分钟数排，不超量；按距考天数倒排，越临近越保守</li>'
      + '<li>每天免费自动重排：没做完的顺延不丢，时间不够按优先级压缩</li>'
      + '</ul>'
      + '<a class="btn-primary dg-block-btn" href="vip.html" style="text-decoration:none;text-align:center">开通会员 · 周卡 ¥19</a>'
      + '<div class="dg-plan-note">诊断报告与每日重排永久免费。</div>';
    return;
  }
  if(mode === 'error' && sub === 'login'){
    box.innerHTML = head + '<div class="dg-ai-msg">登录后才能生成完整备考计划。</div>'
      + '<a class="btn-primary dg-block-btn" href="login.html" style="text-decoration:none;text-align:center">去登录 / 注册</a>';
    return;
  }
  if(mode === 'error'){
    const msg = sub === 'bad' ? 'AI 这次排的计划没过本地校验（任务或时长不合规），没有落库，再试一次。'
      : '计划暂时没拿到（网络或服务波动），没有写入任何任务，再试一次。';
    box.innerHTML = head + '<div class="dg-ai-msg">' + msg + '</div>'
      + '<button type="button" class="dg-text-btn" id="dgPlanRetry">重试生成</button>';
    document.getElementById('dgPlanRetry').addEventListener('click', diagGenPlan);
    return;
  }
  /* idle: never generated */
  box.innerHTML = head
    + '<div class="dg-ai-msg">把诊断变成每天的具体任务：AI 按你每天能学的时间，排好未来 ' + spanN
    + ' 天的任务清单——每件都能一键跳进对应功能开始做，时间不够时还能每天免费重排。</div>'
    + '<button type="button" class="btn-primary dg-block-btn" id="dgPlanGen">生成我的 ' + spanN + ' 天备考计划</button>'
    + '<div class="dg-plan-note">诊断永久免费 · 完整计划为会员功能 · 每日重排免费</div>';
  document.getElementById('dgPlanGen').addEventListener('click', diagGenPlan);
}

/* =====================================================================================
   Daily rebalance (commit4): one-click jump for gen tasks + free rebalance + 3-days-away prompt
   ===================================================================================== */

/* gen task → jump info: planGenJump is defined in common.js (the home page's index.js doesn't load this file, so it must be shared):
   module → PLAN_GEN_PAGES landing page; speaking.practice's params.qno is swapped for the question id via bankAt and goes through ?open=,
   everything else lands with ?autostart=1; the file mapping shares its source with this file's PLAN_WL (a probe asserts consistency). */

/* rebalance request payload: send only today's unfinished generated items (done items and manual items stay local, not sent to AI). */
function planRebalanceMessages(d, r, todayRow, capMin, onlyMin, pending){
  const t = todayKey();
  const p = getPlan(t);
  const doneToday = (p && Array.isArray(p.items)) ? p.items.filter(i => i && i.done).length : 0;
  const payload = {
    today: todayRow.iso,
    daysLeft: r.days,
    phase: r.phase ? r.phase.k : null,
    capacity: { weekdayMin:r.caps.wdMin, weekendMin:r.caps.weMin },
    capMin: capMin,
    onlyMin: onlyMin || 0,
    gaps: r.gaps,
    localConclusion: { key:r.verdict.k, text:r.verdict.text },
    doneToday: doneToday,
    pending: pending.map(i => ({
      text: i.text, module: i.module, action: i.action,
      carried: !!i.carried, minutes: planMinOf(i.text)
    }))
  };
  return [
    { role:'system', content:REBALANCE_AI_SYSTEM },
    { role:'user', content:'请按约定的 JSON 格式重新安排考生今天的任务：\n' + JSON.stringify(payload) }
  ];
}

/* Rebalance persistence (touches only today):
   - Completed items (including gen) and manual items (no module) are kept as-is;
   - All of today's unfinished gen items are replaced by the new list; all old ids get tombstones (no resurrection across devices);
   - Old tasks not covered by AI's new list → rolled over to tomorrow (new id, carried:true, fromId pointing back; if tomorrow already has an unfinished item with the same text,
     don't duplicate), silently discarding is strictly forbidden;
   - d.plan.ts refreshed (the 3-day expiry prompt uses this) + stamps _fieldTs itself. */
function planRebalancePersist(day){
  const t = todayKey();
  const p = ensurePlan(t);
  p.items = Array.isArray(p.items) ? p.items : [];
  const oldGen = p.items.filter(i => i && i.module && !i.done);
  const keep = p.items.filter(i => !(i && i.module && !i.done));
  const newTexts = new Set(day.tasks.map(x => x.text));
  const moved = oldGen.filter(i => !newTexts.has(i.text));

  const tm = addDays(t, 1);
  let movedAdded = 0;
  if(moved.length){
    const tp = ensurePlan(tm);
    tp.items = Array.isArray(tp.items) ? tp.items : [];
    const existTexts = new Set(tp.items.filter(i => i && !i.done).map(i => i.text));
    moved.forEach(i => {
      if(existTexts.has(i.text)) return;
      existTexts.add(i.text);
      tp.items.push({ id:uid(), text:i.text, done:false, updatedAt:Date.now(),
        module:i.module, action:i.action, params:i.params || {}, gen:PLAN_GEN_TAG,
        carried:true, fromId:i.id });
      movedAdded++;
    });
  }

  const tombstones = oldGen.map(i => i.id);
  if(tombstones.length){
    DATA.deletedIds = DATA.deletedIds || [];
    tombstones.forEach(id => { if(DATA.deletedIds.indexOf(id) === -1) DATA.deletedIds.push(id); });
  }

  const now = Date.now();
  const fresh = day.tasks.map(x => ({ id:uid(), text:x.text, done:false, updatedAt:now,
    module:x.module, action:x.action, params:x.params, gen:PLAN_GEN_TAG }));
  p.items = fresh.concat(keep);   // New tasks first; keep items retain their relative order (done items sink to the bottom when rendered)

  const d = DATA.settings && DATA.settings.diagnosis;
  if(d && d.plan){
    d.plan.ts = now;
    /* tasks metadata recount: total gen items within the original scheduled date range (rolled-over items carried to tomorrow don't count toward this run) */
    let n = 0;
    (DATA.plans || []).forEach(pl => {
      if(pl && pl.date >= d.plan.firstDate && pl.date <= d.plan.lastDate && Array.isArray(pl.items)){
        n += pl.items.filter(it => it && it.module).length;
      }
    });
    d.plan.tasks = n;
    DATA.settings._fieldTs = DATA.settings._fieldTs || {};
    DATA.settings._fieldTs.diagnosis = now;
  }
  hubSave();
  return { added: fresh.length, moved: movedAdded, replaced: oldGen.length };
}

function setRbBusy(busy){
  rbBusy = !!busy;
  ['rbAll','rbCapGo'].forEach(id => {
    const b = document.getElementById(id);
    if(b) b.disabled = busy;
  });
  const a = document.getElementById('rbAll');
  /* 10/4 01:15 version C: #rbAll label shortened from "Rearrange today" to "Rearrange" (saves width) */
  if(a) a.textContent = busy ? '重排中…' : '重新安排';
  const c = document.getElementById('rbCapGo');
  if(c) c.textContent = busy ? '重排中…' : '压缩重排';
  /* 10/4 01:15: while AI is running, disable the "Not enough time?" toggle as well, preventing state confusion if opened mid-run */
  const m2 = document.getElementById('rbMore');
  if(m2){ m2.disabled = busy; m2.style.opacity = busy ? '.55' : ''; }
}

/* Daily rebalance: free, no membership gate. onlyMin>0 = "can only study X minutes today" compression. Any failure absolutely never persists. */
async function diagRebalance(onlyMin){
  if(rbBusy) return;
  const t = todayKey();
  const p0 = getPlan(t);
  const pending = (p0 && Array.isArray(p0.items)) ? p0.items.filter(i => i && i.module && !i.done) : [];
  if(!pending.length){ toast('今天还没有可重排的 AI 任务'); return; }
  const d = DATA.settings && DATA.settings.diagnosis;
  if(!d){ toast('诊断数据缺失，先去「规划」完成诊断'); return; }

  const r = diagBuildReport(d);
  const dates = planSpanDates(r.days, r.caps);
  const todayRow = dates[0];
  let capMin = todayRow.capMin;
  if(onlyMin && onlyMin > 0){
    capMin = Math.max(10, Math.min(Math.round(onlyMin), todayRow.capMin));   // Floor 10 minutes; ceiling no more than the usual capacity
  }

  setRbBusy(true);
  try{
    const msgs = planRebalanceMessages(d, r, todayRow, capMin, (onlyMin && onlyMin > 0) ? capMin : 0, pending);
    const raw = await callRelay('rebalance', msgs, 0.4, { max_tokens:1500, json_mode:true });
    const out = planApplyAi(aiJson(raw), [{ iso:t, weekend:todayRow.weekend, capMin:capMin }], r.days);
    const day = out && out.length === 1 && out[0].date === t ? out[0] : null;
    if(!day){ toast('重排结果没过本地校验（任务或时长不合规），原计划未动'); return; }
    const st = planRebalancePersist(day);
    toast('已重新安排今天：' + st.added + ' 件任务' + (st.moved ? '，' + st.moved + ' 件顺延到明天' : ''));
    render();
    renderDiagEntry();
  }catch(e){
    if(e && e.code === 'AUTH_REQUIRED') toast('登录后才能使用每日重排');
    else if(e && e.code === 'user_limit') toast(e.msg || '免费额度暂时用完，稍后再试');
    else toast('重排没成功（网络或服务波动），原计划未动');
  }finally{
    setRbBusy(false);
  }
}
