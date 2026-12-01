/* === 学习计划（每日清单 + 每周 AI 排程） === */

/* ---------- 每周 AI 排程：常量/状态必须声明在 ready() 之前，
   因为 defer 脚本在 DOMInteractive 时同步执行 ready 回调，
   若变量还没初始化会导致「Cannot read properties of undefined」崩溃。 ---------- */
var SUB = {
  /* 9/30 同 data.js MODULES：听力 / 阅读站内没有题目，模板任务名必须标明是真题网站的活。
     「语料库听写」是听力里唯一站内真能做的（corpus.html），指向也修正成「语料库」页（旧文案写「去『听力』页」，但根本没有听力页）。 */
  listening: { name:'听力', tpl:['听力 P1 第1篇（真题网站）','语料库听写 1 组（去「语料库」页）','精听 P4 第1篇并跟读（真题网站）'] },
  reading:   { name:'阅读', tpl:['阅读 P1 第1篇（真题网站，20min）','阅读 P2 判断题 T/F/NG 专项（真题网站）','复盘今天阅读错题（真题网站）'] },
  writing:   { name:'写作', tpl:['写作 Task2 四段式练 1 篇','背 / 默写作模板 1 段','审题训练：5 个题目列提纲'] },
  speaking:  { name:'口语', tpl:['DeepSeek 口语对话 15min（P1 快问快答）','串题素材复述 1 个 P2，说满 2 分钟','录音自查流利度'] },
  mix:       { name:'综合', tpl:['阅读半篇 + 听力半套','DeepSeek 口语 10min','词库复习 20 词'] },
};
var WEEK = ['周日','周一','周二','周三','周四','周五','周六'];

/* ---------- 路线入口与填写稿（T-06）----------
   开始页只给两个选择；AI 填写与自建共用同一份编辑器数据。结果先写本机草稿，
   当前路线和本周任务均不动。T-07 再接 AI 结果预览。 */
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
/* 统一免责口径：AI 路线是参考，不是标准答案；有自己节奏时以个人规划为准。
   开始页、AI 表单页、预览页、已保存路线页共用这一处，避免各页措辞漂移。 */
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
/* 关闭入口：桌面/键盘用 Esc，手机用下滑/返回键；页内不再放顶部标题条。
   顶栏条（rt-top）已删：它跟卡片里的 h2 重复，且只在 760px 内铺白底、两侧露灰底。 */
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
  /* T-13：有旧诊断、且还没有当前路线/草稿时，给「迁移已有诊断」入口；迁移不覆盖已有任务和记录。 */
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
/* 会员拦截统一弹窗：盖在当前路线上，背景模糊；关掉后原页面原样还在。
   kind='locked' 非会员；kind='unknown' 会员状态没查到（不谎报要充值）。 */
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
    if(g === 'ok'){ routeVipGateClose(); }                 // 会员：关掉说明，回到原页重新操作
    else if(g === 'lock'){ routeOpenVipGate('locked'); }    // 确认非会员：转正常权限说明
    else { routeScheduleVipRecheck(); toast('还没查到，稍等会自动再试'); }
  });
}
function routeOpenLocked(){ routeOpenVipGate('locked'); }
/* T-14：权限未知（查询失败/超时）的诚实说明。不谎报要充值，给出「重新检测」出路，并已安排自动复查。 */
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
/* ---------- T-07：AI 路线结果与预览 ----------
   AI 结果先写 DATA.route.draft 预览草稿；保存前不覆盖 current、不动本周任务。
   校验铁律：不补默认日期、分数、时长；无考试日期不采信具体日期；结果不完整整份拒绝。 */
function routeNum(v){
  var n = parseFloat(v);
  return (isFinite(n) && n > 0) ? n : null;
}
/* ---------- T-10：修改与重新生成 ----------
   修改/重新生成都在「副本」上产出新候选，先进新路线预览（带对比），确认后才替换当前路线；
   取消只关预览，当前路线、本周任务、同步记录一律不动。 */
function routeWeekSum(route){
  return ROUTE_SUBJECTS.reduce(function(a, pair){
    var v = (route.weekly && route.weekly[pair[0]]) != null ? Number(route.weekly[pair[0]]) : 0;
    return a + (isFinite(v) ? v : 0);
  }, 0);
}
/* 把已保存路线回填成填写稿（修改 AI 路线 / 重新生成的输入）。 */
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
/* 把已保存路线回填成自建编辑器稿（修改自己制定的路线）。 */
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
/* 自建编辑器稿 → 路线候选（source:'self'）。 */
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
/* T-14：会员状态三态查询（与开始页、写作页、诊断页同源同口径）。
   返回 true（会员）/ false（非会员）/ null（权限未知，查询失败或超时，绝不等同于非会员）。 */
async function routeVipCheck(){
  try{ return await authVipCheck(); }catch(e){ return null; }
}
/* T-14：写操作闸。返回 'ok'（会员放行）/ 'lock'（非会员，开权限说明）/ 'unknown'（权限未知，
   暂锁并自动复查自愈，不谎报要充值、也不放行 —— 避免一次网络抖动把真会员误判为非会员造成假权限，
   或让非会员凭未知态蒙混过写操作。与 writing.js / 诊断页同源口径。 */
var routeVipRetryTries = 0;
function routeScheduleVipRecheck(){
  if(routeVipRetryTries >= 3) return;
  routeVipRetryTries++;
  setTimeout(async function(){
    try{ await authVipCheck(true); }catch(e){}   // 直查刷新缓存，下次操作读到最新值，自愈
  }, 3000);
}
async function routeWriteGate(){
  var v = await routeVipCheck();
  if(v === true) return 'ok';
  if(v === false) return 'lock';
  routeScheduleVipRecheck();
  return 'unknown';
}
/* 写操作统一入口：会员放行返回 true；非会员开权限说明；未知开「没查到」说明并安排复查，均返回 false。 */
async function routeWriteAllowed(){
  var g = await routeWriteGate();
  if(g === 'ok') return true;
  if(g === 'lock'){ routeOpenLocked(); return false; }
  routeOpenVipUnknown();
  return false;
}
/* 组装 routeplan 提示词：只规划路线本身（阶段/每周分配/里程碑），不输出每日任务。 */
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
/* AI JSON → 可预览的草稿路线。任何不合规整份返回 null（调用方不采信、不落库）。 */
function routeApplyAi(json, form){
  if(!json || typeof json !== 'object' || Array.isArray(json)) return null;
  if(!Array.isArray(json.stages) || !json.stages.length) return null;

  var examDate = form.examDate || '';
  var weekday = routeNum(form.weekday);
  var weekend = routeNum(form.weekend);
  var capTotal = (weekday || 0) * 5 + (weekend || 0) * 2;

  /* 每周时长：采信 AI，但合计不能超用户可投入时间（AI 没合理给时长则整份拒绝） */
  var weekly = {};
  ROUTE_SUBJECTS.forEach(function(pair){
    weekly[pair[0]] = routeNum(json.weekly && json.weekly[pair[0]]);
  });
  if(capTotal > 0){
    var sum = ROUTE_SUBJECTS.reduce(function(a, pair){ return a + (weekly[pair[0]] || 0); }, 0);
    if(sum > capTotal + 0.01) return null;
  }

  /* 阶段：过滤无 name；无考试日期时不采信具体日期（避免编造倒计时） */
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

  /* 里程碑：无考试日期时 due 置空 */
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

  /* 现状：完全从表单构建，不采信 AI 给的分数（没有成绩就不编分） */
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
/* 生成参考路线：先存填写稿（失败也保留）→ 调 AI → 校验 → 写草稿 → 开预览。失败保留表单可重试。 */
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
/* 保存路线（T-08）：只把草稿提升为当前路线，不动本周任务、不增删任务。
   幂等：无草稿时已有 current 视为已保存；草稿不完整或写入异常返回 false，保留草稿可重试。 */
function routeSaveRoute(){
  var st = routeEnsureState();
  if(!st.draft) return !!st.current;
  var d = st.draft;
  /* T-13：迁移路线可能还没有阶段（诊断不含阶段），允许保存；AI/自建路线仍要求有阶段。 */
  var migDraft = !!(d && d.source === 'migration');
  if(!d || !d.target || (!migDraft && (!Array.isArray(d.stages) || !d.stages.length))) return false;
  var prevCurrent = st.current, prevVersion = st.version, prevUpdatedAt = st.updatedAt, prevDraft = st.draft;
  try{
    var now = Date.now();
    var nextVersion = (Number(st.version) || 0) + 1;
    var saved = JSON.parse(JSON.stringify(d));   // 深拷贝，避免草稿与当前路线共享引用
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
    /* 落盘失败：回退内存状态，草稿与旧路线原样保留，可重试，不产生半份路线。 */
    st.current = prevCurrent;
    st.version = prevVersion;
    st.updatedAt = prevUpdatedAt;
    st.draft = prevDraft;
    return false;
  }
}
/* 预览/已保存页：未保存时标「尚未保存」给保存动作；已保存时显示「已保存」，只留完成。 */
function routeOpenPreview(){
  var st = routeEnsureState();
  var draft = st.draft;
  var current = st.current;
  var replacing = !!(draft && current);          // 有候选且已有当前路线：新路线预览（确认后替换）
  var route = draft || current;
  var saved = !draft && !!current;                // 只展示已保存的当前路线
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
    // 取消替换：当前路线不动，候选草稿保留，回到我的路线详情。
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
/* ---------- T-13：旧数据迁移 ----------
   把已有诊断（DATA.settings.diagnosis）能读出的内容迁入新路线，不覆盖已有任务和记录，
   缺失内容留空并提示确认。迁移是一次性、幂等、可重复执行的动作，状态只用于提示确认，不写成路线状态。 */
/* 诊断 → 路线候选：只迁可读内容，缺失留空，不用默认值冒充用户填写。 */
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
  ROUTE_SUBJECTS.forEach(function(pair){ weekly[pair[0]] = null; });   // 诊断没有每周分配，留空不伪造
  return {
    id:'rt_' + uid(), version:(DATA.route && DATA.route.version) || 0, source:'migration',
    savedAt:0, _ts:Date.now(), target:target, assessment:assessment,
    capacity:cap, weekly:weekly, stages:[], milestones:[], notes:{ focus:'', difficulty:'' }
  };
}
/* 迁移缺哪些内容：只列旧数据里确实没有、需要用户确认的字段。 */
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
  missing.push('stages');   // 诊断不含阶段，迁移后由用户补充
  missing.push('weekly');
  return missing;
}
/* 已落库的诊断生成任务 → 登记任务来源记录（旧任务一律保护，不覆盖、不当作可替换项）。 */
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
      if(!it || it.gen !== PLAN_GEN_TAG || !it.module) return;   // 只登记诊断生成的任务
      var exists = st.taskSources.some(function(s){ return s.taskId === it.id; });
      if(exists) return;                                         // 幂等：不重复登记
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
/* 执行迁移：建路线候选 → 登记任务来源（幂等）→ 写迁移状态 → 进预览待用户确认保存。 */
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
/* 目标与现状：四科「现状 → 目标」。无成绩显示「尚未评估」，不编分。 */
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
/* 阶段安排：按时间顺序展示，无具体日期时显示「弹性阶段」，不编造倒计时。 */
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
  /* 对比面板：标出与当前路线在目标、时长、阶段、里程碑上的变化。 */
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
  /* T-13：迁移草稿缺的内容留空，提示用户保存后可补充。 */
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
/* ---------- T-11：同步范围预览 ----------
   保存路线后，同步前先显示未来七天的新增、调整、保留范围，确认后才执行。
   默认只同步未来七天；考试不足七天时到考前一天为止，不在考试日后造任务。
   已完成任务、手动任务、用户改过的任务永远保留；只有仍保持原样且未完成的生成任务可调整。 */
/* 计算同步日期范围：默认未来七天；有考试日期且不足七天时到考前一天为止。 */
function routeSyncRange(route){
  var today = todayKey();
  var examDate = (route.target && route.target.examDate) || '';
  var endDay;
  if(examDate){
    var diff = Math.round((new Date(examDate + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000);
    if(diff >= 0 && diff < 7){
      endDay = addDays(examDate, -1);   // 到考前一天为止，不在考试日后造任务
    } else {
      endDay = addDays(today, 6);        // 未来七天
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
/* 生成建议任务：把路线每周四科时长摊到各天，尊重每日容量，超出则减少建议不硬塞。 */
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
  /* 按天汇总，超过当日容量就按比例缩减（不硬塞）。 */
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
/* T-12：用户改过某条任务（改文本 / 勾选 / 移动 / 删除）时，把对应任务来源记录置为保护，
   后续同步不再覆盖。没有来源记录的旧任务默认按用户已改过保护（见 routeSyncScope）。 */
function routeMarkTaskProtected(taskId){
  if(taskId == null) return false;
  var st = routeEnsureState();
  var src = (st.taskSources || []).filter(function(s){ return s.taskId === taskId; })[0];
  if(src && !src.protected){ src.protected = true; src._ts = Date.now(); return true; }
  return false;
}
/* 对比建议任务与 DATA.plans 现有任务，分类新增 / 调整 / 保留。 */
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
    /* 已完成 / 无来源记录（手动或旧任务）/ 被保护 → 保留，不调整。 */
    if(match.done || !src || src.protected){ return; }
    var srcHours = (src.suggestion && typeof src.suggestion.min === 'number') ? src.suggestion.min / 60 : null;
    if(srcHours != null && Math.abs(srcHours - task.hours) > 0.01){
      adjusted.push({ task: task, item: match });
    }
  });
  /* 统计保留：同步范围内的已完成与手动/改过任务。 */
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
/* 同步范围预览页。 */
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
  /* T-12：重复同步没有新增也没有调整时，明确说明路线没有新变化，不复制任务。 */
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
/* 打开同步范围预览（会员闸在入口已过）。 */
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
/* 执行同步：写入新增/调整任务，记录来源与同步记录，停留路线页显示结果。
   T-15：同步失败不谎报成功——路线仍已保存；本次操作编号（opId）在重试时复用，
   已加过的任务不重复添加，未完成的可接着执行；失败记「同步未确认」，由调用方给重试出口。 */
function routeDoSync(route, scope){
  var st = routeEnsureState();
  var now = Date.now();
  /* 同一路线版本有未确认的同步时，复用其操作编号，保证重试不重复添加。 */
  var pending = st.syncPending;
  var resuming = !!(pending && pending.routeVersion === route.version && pending.opId);
  var opId = resuming ? pending.opId : 'op_' + uid();
  /* 重试沿用上次未确认的计数，确认记录如实反映本次操作编号累计新增/调整。 */
  var addedCount = resuming ? (pending.added || 0) : 0;
  var adjustedCount = resuming ? (pending.adjusted || 0) : 0;
  var prevSynced = st.lastSyncedRouteVersion;
  var recId = null, ok = false;
  try{
    scope.added.forEach(function(task){
      /* 幂等：本次操作编号下同一天同科目已加过，跳过，不重复添加。 */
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
    st.syncPending = null;      // 确认完成，清除未确认标记
    hubSave();                  // 落盘失败会抛到 catch
    ok = true;
  }catch(e){
    /* 同步未完成：路线仍已保存；回退确认标记，记未确认状态，可重试。不显示虚假成功数量。 */
    if(recId){
      st.syncRecords = (st.syncRecords || []).filter(function(r){ return r.id !== recId; });
    }
    st.lastSyncedRouteVersion = prevSynced;
    st.syncPending = { opId: opId, routeVersion: route.version, startedAt: now, added: addedCount, adjusted: adjustedCount };
    try{ hubSave(); }catch(_){}
  }
  return ok;
}
/* ---------- T-09：我的路线详情 ----------
   展示目标与现状、路线概要、阶段安排、每周分配、本周衔接；无成绩/无考试日期如实显示，
   不编造倒计时和题型诊断。修改/重新生成/同步留 T-10/T-11，此处按钮如实说明，不假装功能。 */
function routeOpenRoute(){
  var route = routeEnsureState().current;
  if(!route){ routeOpenStart(); return; }
  var html = routeRouteHtml(route);
  routeShell(html.body, 'rt-page-route');
  var edit = document.getElementById('rtRouteEdit');
  if(edit) edit.addEventListener('click', async function(){
    if(!(await routeWriteAllowed())) return;
    // 修改：在当前路线副本上改。AI 路线回填填写稿，自己制定的路线回填编辑器。
    if(route.source === 'self'){ routeSeedEditorFromRoute(route); routeOpenEditor(); }
    else { routeSeedFormFromRoute(route); routeOpenForm('ai'); }
  });
  var regen = document.getElementById('rtRouteRegen');
  if(regen) regen.addEventListener('click', async function(){
    if(regen.disabled) return;                 // 防重复点击：生成中不再触发第二次
    if(!(await routeWriteAllowed())) return;    // 先过闸再禁用，避免被锁时按钮卡在禁用态
    regen.disabled = true;
    // 重新生成：取当前路线信息重跑 AI，产出新候选进对比预览，确认后才替换。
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
  /* T-14：写按钮按会员状态显示明确状态，不出现假权限。 */
  routeApplyWriteButtonState();
}
/* T-14：路线详情写按钮的会员状态。确认非会员时给写按钮标「需会员」，点击仍走权限说明（有明确升级路径），
   不假装可用；会员 / 未知保持原样。 */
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
  /* 路线概要：当前阶段取首个阶段名，无阶段如实显示；下一里程碑无则「暂无」。 */
  var curStage = (route.stages && route.stages[0]) ? route.stages[0].name : '暂无阶段';
  var ms = (route.milestones && route.milestones[0]) || null;
  var msText = ms ? ms.name : '暂无';
  var wd = route.capacity ? route.capacity.weekdayHours : null;
  var we = route.capacity ? route.capacity.weekendHours : null;
  var capTotal = (Number(wd) || 0) * 5 + (Number(we) || 0) * 2;
  var capText = (wd != null || we != null) ? capTotal + ' 小时' : '未填写';
  /* 每周分配：四科时长 + 比例（基于四科合计），合计与可投入时间不一致时明确说明。 */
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
  /* 本周衔接：按是否已同步到当前路线版本显示不同文案与按钮。 */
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
    /* T-15：上次同步未确认，路线仍已保存，给重试出口。 */
    syncSection = '<section class="rt-section"><h3>本周衔接</h3>'
      + '<p class="rt-sync-warn">上次同步没有完成，本周未确认，可重试。</p>'
      + '<div class="rt-actions"><button type="button" class="rt-btn primary" id="rtRouteSync">重新同步</button></div></section>';
  } else {
    syncSection = '<section class="rt-section"><h3>本周衔接</h3>'
      + '<p class="rt-note">保存路线不会改动本周任务；需要时可把路线建议同步到本周。</p>'
      + '<div class="rt-actions"><button type="button" class="rt-btn primary" id="rtRouteSync">同步到本周</button></div></section>';
  }
  /* T-13：迁移路线缺的内容留空，提示用户点「修改路线」补充确认。 */
  var migNote = '';
  if(st.migration && st.migration.done && (st.migration.missing || []).length){
    migNote = '<p class="rt-note">旧诊断已迁入；下面留空的部分，点「修改路线」补充确认。</p>';
  }
  /* 桌面：左栏放「目标与现状 + 阶段安排」，右栏放「路线概要 + 每周分配 + 本周衔接」，
     把原来 1545px 的纵向长条压到 1280×720 一屏内。窄屏按 DOM 顺序单列回落。 */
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
var DAILY = ['词库复习 / 生词复盘 20 词','服专注达：把最难的任务放在药效前 6 小时'];
/* 9/26 她拍板：阅读/听力任务名必须写清是哪一篇（她的冲刺计划按 part + 篇号排，如「阅读 P2 16–19」「听力 P4 1–6」）。
   旧口径「阅读不写 P1/P2/P3、听力不写 S1/S2」会把她写进输入框的 part 与篇号全抹掉，
   生成出来只剩「阅读 第1篇」——看不出今天该做哪个 part（她 9/26 报）。
   日计划(aiPlanItem)与周计划(aiWeekPlan)共用这一份，避免两边口径漂移。 */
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
/* ⭐ TDZ 铁律：页面级 const 必须在 ready() 之前——ready 回调在脚本求值期同步执行，
   声明放后面（render 附近）会在首次 render 时 hit TDZ 整页崩（9/17 reload 实测）。 */

/* ================= 备考诊断（第三十三批 · 规划 Tab 改造，10/2 她已拍板） =================
   定位：面向未来新考生的通用功能。问卷全可选 → 本地提取成绩/换算 → 免费诊断报告（诚实铁律）
   → 完整 N 天计划走会员（后续 commit）。诊断结果整体存 DATA.settings.diagnosis（已登记
   SYNC_SETTINGS_FIELDS，字段级较新者胜；保存必须自打 _fieldTs.diagnosis）。 */
var DIAG_SUBS = [['listening','听力'],['reading','阅读'],['writing','写作'],['speaking','口语']];
/* 来源标签 / 每 0.5 分保守需时（天，瓶颈取各科最大——官方口径「明显提分通常需数月/数百小时」，宁紧勿松）。
   ⭐ 10/2 commit3 修：这两个 var 原在 700 行附近（ready 注册之后），defer 执行期 readyState='interactive'，
   common.js ready(fn) 会同步执行 fn，首刷时 ready 回调内 diagBuildReport 读到的是提升后未赋值的
   undefined →「已诊断且有缺口的用户刷新即崩」。所有顶层 var 必须在 ready() 之前赋值（TDZ/提升铁律）。 */
var DIAG_SRC_LABEL = { mock:'模考记录', exam:'考试成绩', writing:'写作批改', practice:'口语练习', ref:'成绩换算', manual:'手动填写' };
var DIAG_RATE = { listening:18, reading:18, writing:35, speaking:35 };
/* 6 个可选时段（她自己的洞察：不问每天几小时，问一周哪些时段有空）。group: wd=工作日 / we=周末 */
var DIAG_SLOTS = [
  { k:'wdMorning',   label:'工作日早上', group:'wd' },
  { k:'wdForenoon',  label:'工作日上午', group:'wd' },
  { k:'wdAfternoon', label:'工作日下午', group:'wd' },
  { k:'wdEvening',   label:'工作日晚上', group:'wd' },
  { k:'weDay',       label:'周末白天',   group:'we' },
  { k:'weNight',     label:'周末晚上',   group:'we' },
];
/* 身份 → 默认时段模板（她可在问卷里任意改勾，模板只负责预填） */
var DIAG_IDENTITY = {
  worker:   { label:'上班族',   slots:['wdEvening','weDay','weNight'] },
  student:  { label:'在校生',   slots:['wdAfternoon','wdEvening','weDay','weNight'] },
  fulltime: { label:'全职备考', slots:['wdMorning','wdForenoon','wdAfternoon','wdEvening','weDay','weNight'] },
  other:    { label:'其他',     slots:['wdEvening','weDay'] },
};
/* 参考成绩 → 雅思 Band 锚点（降序）。施工方案 9.1 的换算基准；档间线性插值到 0.5。
   ⚠️ 这是「无 AI/无 token 时」的本地保守兜底；commit2 接 AI（diag key）后由 AI 评定覆盖。
   写作/口语锚点在方案只给了六级 550 一处，其余按「四六级与雅思写作口语体系不同、从低」补保守值。 */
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
var diagFormState = null;   // 问卷进行中的临时态（仅内存，不落库；点生成才存）

/* ---- commit2：AI 评定（diag key）常量。放 ready 前守 TDZ 铁律；函数声明在文件后部 ---- */
var DIAG_AI_REAL_SRC = { mock:1, exam:1, writing:1, practice:1 };  // 雅思实证来源，AI 不许动这些科的分


/* ══════════════════════════════════════════════════════════════════════════════
   会员专属 · 深度版诊断（10/6 10:50 她拍板）
   ① 免费版**全部改成会员** —— 非会员只保留本地诚实底座（不调 AI）。
   ② 深度版三块：老师评语 / 分项诊断 / 科目级处方 / 阶段计划+通过线。
   ③ 接站内真实数据：我另查了 DATA 的实际结构（她原本以为「题库没内置所以做不了」）——
      听力 mockRecords.parts = Section 1-4 对错；阅读 = Passage 1-3；写作 writingScores.result.breakdown
      = TR/CC/LR/GRA；口语 mockRecords.parts = P1/P2/P3 × FC/LR/GRA。
      → **Part/Section 级诊断本版就做**（她 10:52 拍板纳入）；
        **考点级**（哪道题、哪种题型丢分）要有题目本体 + 逐题作答明细 → 已列待办。
   ⚠️ 诚实铁律（10/6 定）：AI 只能「解释 evidence 里已有的数字」，**不许自己编分数或 Section 号** ——
      护栏会把不在 evidence 里的 label 全部丢弃。宁可少说，不许编。 */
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
   完整备考计划生成（第三十三批 commit3，新 callRelay key 'studyplan'，会员专属）
   定位：免费诊断 → 一键生成未来 14 天（距考更近按实际天数）每日任务：任务全部限定在
   站内白名单功能（每条都能一键跳进对应页面）、每条自带时长与完成标准、按距考倒排四档。
   护栏不达标整份不采；AI 失败绝不落库。落 DATA.plans（既有 plans 同步/墓碑机制，
   item 新字段 module/action/params/gen 随整项透传，_mergePlans 零改动）。
   ===================================================================================== */
var PLAN_GEN_TAG = 'diag';   // 生成项标记：重新生成只替换同日同标记的「未完成」项；已完成项与手动项保留
var PLAN_SPAN_MAX = 14;      // 单次排程上限（之后可重新生成滚动续排）
var PLAN_WL = {
  practice:  { file:'practice.html',  label:'听读练习', actions:{ listen:['part','count'], read:['part','count'], mock:['kind'] } },
  speaking:  { file:'speaking.html',  label:'口语练习', actions:{ practice:['part','qno'] } },
  materials: { file:'materials.html', label:'口语素材', actions:{ persona:[], story:[] } },
  writing:   { file:'writing.html',   label:'写作',     actions:{ template:[], fill:[], essay:[] } },
  words:     { file:'practice.html',  label:'背单词',   actions:{ review:[] } },
  corpus:    { file:'corpus.html',    label:'长难句',   actions:{ parse:['count'] } }
  /* 10-23 T-015：错句本整页删 → 白名单去掉 wrongbook（AI 不再生成「错题本复习」任务） */
};
/* ≤2 天保底三件套（本地硬护栏：AI 排别的也一律丢弃） */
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
   每日重排（第三十三批 commit4，新 callRelay key 'rebalance'，永久免费）
   只重排「今天」：已完成项与手动项本地原样保留不送 AI；AI 只决定今天未完成的生成项
   怎么重新分配。AI 没排进去的旧任务由本地顺延到明天（墓碑+carried，跨端不丢不重）。
   「今天只能学 X 分钟」→ capMin 压到 X，AI 按三级优先级取舍，本地容量护栏再兜底。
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
var rbBusy = false;   // 重排请求进行中（防重复点；顶层 var 必须在 ready 前赋值，见 TDZ 铁律）

/* ⭐ TDZ 铁律：页面级 const 必须在 ready() 之前——ready 回调在脚本求值期同步执行，
   声明放后面（render 附近）会在首次 render 时 hit TDZ 整页崩（9/17 reload 实测）。 */

/* 口语题库取题助手 bankAt 已迁 common.js（9/24：首页今日任务行也要用）。
/* AI 返回的任务里「题库N」→ 自动补真实题名：「口语 题库1」→「口语 题库1 Feeling bored」。
   AI 已自己带题名（题库N 后紧跟同题名）时不重复补；编号越界保持原样。 */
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

/* ---------- 子 Tab（P-1 · 10-24 重设计：三个分栏 → 两个） ----------
   她 11:3x 点头「计划页和回顾页设计得还行先就这样改派下去吧」
   （设计稿 design/计划页重设计-我的版本-2026-10-24.html）。
   · today  = 原「今日」+ 原「历史」：历史就是同一份清单换个日期，拆两页纯属历史原因
   · past   = 原「历史」日卡列表（一天一张卡，点开看明细）
   · 原「规划」不再占分栏：备考诊断改成「今天」页下端的一张固定入口卡（#diagRoot 挪进 #ptabToday）
   🔴 老值兼容：?sub=plan / ?sub=history / 旧的 sessionStorage 'plan' 一律映射到新值，
      她存过的书签不能变成空页（与 R-2 回顾页同一套做法）。
   三个 panel 始终在 DOM 只显隐，AI 回调里对 planText 的判空逻辑不受影响。
   视图态存 sessionStorage（全站惯例）；软导航重进本页 ready 重跑，恢复上次所在 Tab。 */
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
    /* 路线与进度隐藏今天面板；用 inline hidden 覆盖通用 .tab-panel.active。 */
    var todayPanel = document.getElementById('ptabToday');
    if(todayPanel) todayPanel.hidden = n !== 'today';
    var weekPanel = document.getElementById('ptabWeek');
    if(weekPanel) weekPanel.hidden = n !== 'week';
  }else{
    var tp = document.getElementById('ptabToday'); if(tp) tp.hidden = false;
    var wp = document.getElementById('ptabWeek'); if(wp) wp.hidden = true;
  }
}

/* 桌面按定稿把「添加任务 / 时间分配」放进右栏；窄屏恢复任务下方的旧顺序。
   只搬现有 DOM 节点，JS 钩子和功能不变。 */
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

/* ---------- 每日计划 ---------- */
ready(() => {
  var routeEntry = document.getElementById('routeEntry');
  if(routeEntry) routeEntry.addEventListener('click', function(){
    var st = routeEnsureState();
    if(st.draft){ routeOpenPreview(); return; }
    if(st.current){ routeOpenRoute(); return; }
    routeOpenStart();
  });
  if(routeLoadForm().source) routeEnsureState();
  // 软导航重新进入本页时，重置上次遗留的周计划状态（模块级全局），
  // 否则 currentWeek 会残留上一次生成的建议在内存里，与已清空的 DOM 不一致（f 类：跨页状态隔离）。
  currentWeek = null;
  $('#planDate').value = todayKey();
  $('#planDate').addEventListener('change', render);
  /* P-1：日期条左右翻天 + 「回到今天」。
     🔴 只改 #planDate 的值再派 change —— 复用既有渲染路径，不另开一套。
     ⚠️ 用 addDays()（common.js）做字符串日期算术，别用 new Date 直接加减（UTC 解析会错位）。 */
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
  /* PLAN-ENTRY-VISIBLE-1（10-30 A2）：可见骨架上的入口。
     她看到的是 .m-page 这套（旧卡整张 hidden），所以按钮必须绑在这里。
     数据逻辑一律转发到上面现成的 addItem / aiPlanItem / startEdit / deleteItem，不另造。 */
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
      /* 翻完把焦点还给输入框：手机上点完 ‹ › 直接就能写 */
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
    /* 任务筛选：只切显隐，不改数据、不重排顺序。选中态记在 sessionStorage，
       同一会话内切日期回来保持一致。
       PLANS-REDESIGN-CODE-1：她定稿稿里任务头右侧就是这三枚，不是新旧两套。
       🔴 按钮是自己绑的，不再依赖 syncSkeleton 里的判断；applyTaskFilter 两处调用
          （渲染后按当前项切一次 / 点击时切一次）用的是同一个函数，不会两套口径。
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
  bindEnterSubmit($('#planText'), $('#addPlan'));   // 9/22 之之：回车即添加（原 Ctrl+Enter；换行用 Shift+Enter）

  // commit4：每日重排工具条（静态 DOM，显隐由 render 管；只在有 AI 任务时可见）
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

  /* 10/4 01:15 丙版：「时间不够？」展开/收起（纯 UI，不碰 diagRebalance 逻辑） */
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
    // 恢复态：已有分钟数就默认展开，否则用户以为上次填的值丢了
    if(String((_rbMin && _rbMin.value) || '').trim()) setOpen(true);
    // Esc 收起（只在展开态生效，且不影响输入框的正常 Esc 行为）
    document.addEventListener('keydown', e => {
      if(e.key === 'Escape' && _rbBar.classList.contains('rb-open')) setOpen(false);
    });
  }

  // 子 Tab 切换 + 恢复上次所在 Tab（默认「今天」；P-1 起只剩 today / past 两个）
  document.querySelectorAll('#planTabs .pill-tab').forEach(b =>
    b.addEventListener('click', () => setPlanTab(b.dataset.ptab)));
  try{
    const lastTab = sessionStorage.getItem('hub_plan_ptab');
    /* P-1：老值（plan / history）也能恢复 —— setPlanTab 里有别名映射，这里不做判断 */
    if(lastTab && lastTab !== 'today') setPlanTab(lastTab);
  }catch(e){}
  /* 🔴 10-23 T-001：顶栏二级菜单「计划」落地分栏（?sub=today|plan|history）。
     放在「恢复上次 Tab」之后 —— 显式带参数来的请求优先于记忆（她是点了某个二级项才来的）。
     只读参数 → 调已有 setPlanTab，不碰任何切换逻辑。
     ⚠️ 必须 setTimeout(0) 延到 ready 同步体末尾：后面还有多处初始化会调 setPlanTab('today')，
        就地切会被覆盖（实测 ?sub=history 落地仍停在「今日」）。 */
  setTimeout(function(){
    try{
      const _tbSub = (typeof tbSubPending === 'function') ? tbSubPending('plans') : '';
      /* 老 plan / history 与新增 week 共用同一个切换入口。 */
      if(['today','week','past','plan','history'].indexOf(_tbSub) >= 0) setPlanTab(_tbSub);
    }catch(e){}
  }, 0);

  // 每周 AI 排程（第三十三批：规划 Tab 改造为「备考诊断」后旧 DOM 已移除；
  // aiWeekPlan/buildAndRender 函数一字未动地保留，仅在旧元素仍存在时绑定——软导航缓存页/旧预览不崩）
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
  renderDiagEntry();   // 备考诊断入口卡 / 已诊断概览（规划 Tab）
  renderPhaseBar();    // 路线图4 · 4a：备考阶段条（常驻三 Tab 之上，纯本地）

  // 首页「今日任务」空态卡「AI 帮我安排今天」的跳转信标：
  // 跳到本页后聚焦输入框并清除（一次性），不触碰任何 AI 排程逻辑。软导航重进本页 ready 会重跑，同样生效。
  try{
    if(sessionStorage.getItem('hub_focus_plan_input')){
      sessionStorage.removeItem('hub_focus_plan_input');
      setPlanTab('today');   // 首页「AI 帮我安排今天」信标 → 必落在「今日」Tab，聚焦输入框才可见
      const box = document.getElementById('mkAddText');
      if(box){ box.focus(); box.scrollIntoView({ block:'center' }); }
    }
  }catch(e){}
});

function currentDate(){ return $('#planDate').value || todayKey(); }

/* ===== 路线图4 · 4a（10/12）：备考阶段条（纯本地推导）=====
   三段信息：阶段徽章（沿用 diagPhaseOf 四档，不造第二套命名）+ 距考N天·倒数第W周 + 本周重点。
   零 AI 调用、零配额影响、免费/未登录可用；零 DATA 新字段（纯读）。
   「本周」= 滚动 7 天（今天 → 今天+6）——备考以考试日为锚，自然周（周一进制）与冲刺节奏错位。
   🔴 「本周重点」只聚合 **AI 生成项**（gen === PLAN_GEN_TAG，带 module）；
      手动项只有 text 没 module，靠正则猜 = 10/5「跳错模块」的老毛病，故明确不参与（她 10/12 认可）。
   三种边界：未设考试日期 → 引导去设置；已考完（daysLeft<0）→ 整条隐藏；本周无 AI 项 → 只隐重点段。 */
/* PLAN-ENTRY-VISIBLE-1（10-30 A2）：可见骨架的任务行里补「编辑 / 删除」两枚按钮。
   她看到的是 .m-page 这套骨架（旧卡整张 hidden），原来编辑删除只存在旧卡的 .plan-item 里
   —— 也就是说可见界面上根本没有这两个入口，不是「点了没反应」，是压根没有。
   做法：不再另造一套编辑器，直接在这行里把 .m-t 换成 input（与旧卡 startEdit 同语义：
   回车/失焦保存、Esc 取消），保存后走 hubSave() + render()。 */
/* 任务筛选（全部 / 待完成 / 已完成）——纯前端显隐，不写数据。
   PLANS-REDESIGN-CODE-1：她定稿的稿子里任务头右侧就是这三枚。实现上只切 display，
   顺序永远照 DATA 原序（不重排，避免「点一下筛选任务顺序变了」那种困惑）。 */
function applyTaskFilter(taskCard, items){
  var list = document.getElementById('mkTaskList');
  var filterEl = document.getElementById('mkFilter');
  if(!list || !filterEl) return;
  var cur = 'all';
  try{ cur = sessionStorage.getItem('hub_plan_taskfilter') || 'all'; }catch(e){}
  /* 11-12 PLANS-TRIM-1：任务不足两条时筛选没有意义，还会把唯一一条任务藏掉
     （上次选过「已完成」后重进、筛选按钮整排又被收起，没有按钮能切回）。
     一律退回「全部」并清掉会话里的旧筛选态，保证任务始终看得见。 */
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
  /* 按筛选后是否还有可见行，决定要不要显示「这类没有」的提示 */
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

/* 任务行结构（笔 2/3 按 SSR 定稿对齐）：
     [勾选框] [标题 / 第二行元信息（科目 · N 分钟 · 昨天顺延）] [去练 →] [编辑 删除]
   🔴 标题仍是 .m-t、科目仍是 .m-tagline —— 回归探针与其它脚本都在按这两个类名取值，
      改名等于把别人的判据打断。这里只把它们**包进** .m-taskbody / .m-tmeta，类名一个不动。
   🔴 分钟数是「从任务文本里抠出来的估计值」而非用户填的字段（planMinOf 只认「N 分钟」），
      抠不到就整段不显示，不编一个数字出来。 */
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

/* 行内编辑：把 .m-t 换成输入框，语义照旧卡 startEdit（Enter/失焦存、Esc 取消） */
function skeletonEdit(row, item, date){
  if(!row || !item) return;
  if(row.querySelector('.m-editinput')) return;
  /* 笔 2/3：标题现在包在 .m-taskbody 里（下面还有元信息那一行）。
     编辑时把**整个 body** 换成输入框 —— 只换 .m-t 会留下「科目 · 分钟」悬在输入框下面，
     看着像两套内容并排。取消/保存时再把 body 原样长回来。 */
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
    if(done) return;   /* Enter 保存后 render() 会换掉节点，随后那次 blur 会再进一次 → 直接挡掉 */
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
      routeMarkTaskProtected(item.id);   // T-12：用户改过文本 → 保护
      hubSave();
    }
    backT.textContent = (it ? it.text : v) || '';
    input.replaceWith(back);
    /* 保存走 render() 全量重画（元信息、分钟、顺延标记一起对齐）；
       取消则手动把元信息补回来 —— 不 render 是为了不丢「刚点的那一行」。 */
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

/* ═══ P-1R2（10-25）骨架接真数据 ═══
   只做三件事，全是对着已有节点「设 text / 设属性」：
     ① 阶段条 .m-phase —— 与 renderPhaseBar() 同一套口径（examCountdown + diagPhaseOf + AI 项聚合）
     ② 进度 3/7 + 进度条 —— 与 renderList 里的 done/total/pct 完全相同
     ③ 任务行 .m-task —— 按 DATA.plans 今天那条的 items 重建（数量/文案/勾选态/模块标签/直达）
   🔴 结构不动：.m-task 的类名组合（m-task / m-done / m-cb / m-t / m-tagline / m-jmp）与 1:1 基线一致。
   🔴 诊断卡 .m-dg 不在这里接 —— 它由 renderDiagEntry() 管（#diagRoot 那一套），
      本批只把它的「还没做过 / 已做过」文案与 DATA.settings.diagnosis 对齐。
   ⚠️ 骨架是「静态 4 行占位」：真任务少于 4 行时不多画、多于 4 行时按真实条数追加
      （append 同构节点，类名照抄，1:1 基线取的是第一行，不受影响）。 */
function syncSkeleton(date, isToday, items, done, total, pct){
  var mk = document.getElementById('mkToday');
  if(!mk) return;

  /* ── ① 阶段条 ──
     PLANS-REDESIGN-CODE-1：新骨架里 .m-phase 只留「阶段胶囊 + 距考天数」两段，
     「本周重点」挪到日期条副行（#mkDateSub，下面 ② 里填）。原来这里按
     span:nth-child(3) 取重点段，新结构没有第三个 span → 取到 null 会静默跳过，
     所以 focusEl 改成「有就用、没有就跳过」，判断点仍只落在 chip/timeEl 上。 */
  var phWrap = mk.querySelector('.m-phase');
  if(phWrap){
    var cd = (typeof examCountdown === 'function') ? examCountdown() : null;
    var chip = phWrap.querySelector('.m-chip');
    var timeEl = phWrap.querySelector('.m-phatime') || phWrap.querySelector('span:nth-child(2)');
    var focusEl = phWrap.querySelector('.m-phafocus');
    /* 🔴 PLAN-SKELETON-FAKE-1（10-29 A2）：这里原来是一条 `return`。
       它跳出的是**整个 syncSkeleton**，不只是这一段 —— 于是没设考试日期的用户
       （新用户、以及所有还没填日期的账号）后半段的「② 日期+进度」「③ 任务行」
       「④ 诊断卡」一律不执行，可见骨架就永远停死在 plans.html 里写死的假数据：
       日期永远是「10-24 · 周五」、进度永远「3/7 · 43%」、任务行永远是
       「背词：List 7 复习 / 听力 P1 精听一篇 / 口语 P2 卡牌练 3 张 / 写作 Task 1 图表一篇」。
       她随便打开计划页就会看到别人的任务和 10 月 24 号 —— 这就是「随便用一下就撞上」的那类。
       改法：把「有考试日期才画」的部分收进 if，没日期只跳过阶段条这一小块，
       后面进度/任务/诊断照常接（原注释写的就是这个意思，代码与注释不符）。 */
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
      /* 本周重点：与 renderPhaseBar 完全同一套（只聚合 AI 生成项，手动项没 module 不参与） */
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

  /* ── ② 日期条 + 今日进度 ──
     PLANS-REDESIGN-CODE-1（10-31）：新骨架里日期条与进度不再是一张 .m-mcard 里的一段，
     改成页头下方独立的 .m-datebar + 主栏顶部的 .m-summary。取容器改为按 id（#mkSumCard），
     不再用 cards[0] 这种下标 —— 下标一旦结构变了就会静默指向错的卡（本次重构的直接原因）。 */
  var dt = new Date(date + 'T00:00:00');
  var wk = ['周日','周一','周二','周三','周四','周五','周六'][dt.getDay()] || '';
  var dateRow = document.getElementById('mkDateRow');
  if(dateRow){
    var dtext = dateRow.querySelector('.m-datetext');
    var dtag = document.getElementById('mTodayTag');
    if(dtext) dtext.textContent = (dt.getMonth() + 1) + '月' + dt.getDate() + '日 · ' + wk;
    if(dtag) dtag.hidden = !isToday;
  }
  /* 日期副行 = 本周重点（与阶段条同一套口径：只聚合 AI 生成项） */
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
    /* 11-12 PLANS-TRIM-1：日期副行只在真有本周重点时出现；
       没有重点就留空并藏起来，不再用 date 加星期重复上面大字那句。 */
    dateSub.textContent = focusTxt2 ? ('本周重点：' + focusTxt2) : '';
    dateSub.hidden = !focusTxt2;
  }
  /* 任务区标题：翻到哪天就写哪天（PLAN-VISIBLE-4，11-02）。
     原来 h2 在 plans.html 里写死「今天的任务」，syncSkeleton 从没碰过它 ——
     翻到 11-01 标题仍是「今天的任务」，日期条已经变了，两处自相矛盾（她原话「非常明显的 bug」）。
     ⚠️ 只在 isToday 时用「今天的任务」这个固定说法，其余天数写「X 月 X 日的任务」，
        与日期条 .m-datetext 同一套格式（同一个月内天数也不省略月份，避免「1 日的任务」歧义）。 */
  var th2 = document.getElementById('mkTaskHeading');
  if(th2) th2.textContent = isToday ? '今天' : ((dt.getMonth() + 1) + ' 月 ' + dt.getDate() + ' 日');
  var taskCountEl = document.getElementById('mkTaskCount');
  if(taskCountEl) taskCountEl.textContent = total ? (total + ' 项') : '';
  var mdt = document.getElementById('mkDayToday');
  if(mdt) mdt.hidden = isToday;

  var sumCard = document.getElementById('mkSumCard');
  /* 11-12 PLANS-TRIM-1：0 条任务时收起整张进度卡（0/0 项、完成 0%、空进度条），
     空态只在 mkEmpty 说一次，不再一屏叠四处；有任务时照常显示。 */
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
      /* 主卡标题只放任务本身；「20 分钟」已经在右上统计里，不在标题重复。
         任务行同样把末尾分钟移到副行，正文本身一个字不改。 */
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

    /* 主卡按钮只做真事：能跳就跳到对应学习页；不能跳就回到那一行，不假装「开始练习」。 */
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

  /* 顺延提示（有 carried 才显示） */
  var carry = document.getElementById('mkCarry');
  if(carry){
    var carriedN = items.filter(function(i){ return i && i.carried; }).length;
    carry.hidden = !carriedN;
    var carryTx = carry.querySelector('.m-carry-tx');
    if(carryTx && carriedN) carryTx.innerHTML = '<b>' + carriedN + ' 项任务从昨天顺延</b>，已排在今天前面；没做完也不会丢。';
  }

  /* ── ③ 任务行 ── */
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
        /* 超过骨架占位数 → 追加同构节点（类名照抄） */
        row = document.createElement('div');
        row.className = 'm-task';
        row.innerHTML = skeletonRowHtml();
        taskList.appendChild(row);
      }
      /* 🔴 PLAN-SKELETON-STALE-1（10-29 A2）：这一行必须补上。
         下面「多出来的占位行隐藏」把没用到的骨架行写成 style.display='none'，
         而这里**从来没把 display 还原过** → 一旦某次渲染时任务少（0 条、1 条），
         那几行就被永久焊死成 none；之后再加任务、再进这一页，文字写进去了但行仍不显示。 */
      row.style.display = '';
      row.classList.toggle('m-done', !!it.done);
      var cb = row.querySelector('.m-cb');
      if(cb) cb.setAttribute('aria-checked', it.done ? 'true' : 'false');
      var t = row.querySelector('.m-t');
      if(t){
        var titleFull = String(it.text || '');
        /* 分钟统一放到下面一行，标题只留任务本身（设计稿是「口语 P2 素材串题 / 口语 · 20 分钟」）。
           只在末尾的「N 分钟」被移走，任务正文一个字不改。 */
        t.textContent = titleFull.replace(/\s*[（(]?\d+\s*分钟[）)]?\s*$/,'').trim() || titleFull;
      }
      var tag = row.querySelector('.m-tagline');
      if(tag){
        /* 笔 3：改用 planSubjectLabel —— 原来 moduleLabelOf('practice') 会原样印出英文 */
        var lab2 = (typeof planSubjectLabel === 'function') ? planSubjectLabel(it) : (it.module || '');
        tag.textContent = lab2;
        tag.style.display = lab2 ? '' : 'none';
      }
      /* 分钟：只在「标题里没写分钟」时才单独显示一小段。
         🔴 这条判断不能省 —— 手动加的任务，分钟本来就写在标题里
            （「听力 P1 精听一篇 30 分钟」），再在下面补一行「30 分钟」就是同一句话说两遍。
            实测截图里正是这个重复。AI 生成项 text 也强制含分钟数，同理不重复。
             只有 it.min 有值、而标题里没写分钟时才显示。 */
      var tmin = row.querySelector('.m-tmin');
      if(tmin){
        var fromText = (typeof planMinOf === 'function') ? planMinOf(it.text) : 0;
        var mins = (typeof it.min === 'number' && it.min) ? it.min : fromText;
        var showMin = !!mins;
        tmin.textContent = showMin ? (mins + ' 分钟') : '';
        tmin.style.display = showMin ? '' : 'none';
      }
      /* 顺延标记：昨天没做完自动挪过来的那几条，稿子里标成「昨天顺延」 */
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
      /* PLAN-ENTRY-VISIBLE-1：每行都要有编辑 / 删除（HTML 里那几行静态骨架也算） */
      var act = row.querySelector('.m-act');
      if(!act){
        act = document.createElement('span');
        act.className = 'm-act';
        act.innerHTML = '<button type="button" class="m-actbtn" data-mkedit title="编辑" aria-label="编辑">✎</button>'
                      + '<button type="button" class="m-actbtn" data-mkdel title="删除" aria-label="删除">✕</button>';
        row.appendChild(act);
      }
      /* 绑定只做一次；处理时按「当前这一行排第几」现取 item，避免闭包拿到旧数组 */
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
      /* 点整行 = 勾选/取消（与旧 .plan-item 的 checkbox 同语义） */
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
    /* 多出来的占位行（真任务比骨架少）→ 隐藏，不留空行 */
    for(var ri = items.length; ri < rows.length; ri++) rows[ri].style.display = 'none';

    /* 第一项待办在视觉上高亮，和上面的「先做这一项」主卡对应。
       只加类、不改 DOM 顺序：下面勾选/编辑仍按原下标取 items，不会点错任务。 */
    var firstOpenIdx = -1;
    for(var fi = 0; fi < items.length; fi++){ if(items[fi] && !items[fi].done){ firstOpenIdx = fi; break; } }
    for(var rj = 0; rj < rows.length; rj++) rows[rj].classList.remove('m-next');
    if(firstOpenIdx >= 0 && rows[firstOpenIdx]) rows[firstOpenIdx].classList.add('m-next');

    /* 空态：一条任务都没有时，整块任务列表换成两句诚实空态 */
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

    /* 筛选（全部 / 待完成 / 已完成）—— 纯前端过滤，不动数据。
       没有数据可筛时（只有一排筛选按钮而下面空着）反而更困惑，故 0 条时整排隐藏。 */
    var filterEl = document.getElementById('mkFilter');
    if(filterEl) filterEl.hidden = items.length < 2;
    applyTaskFilter(taskCard, items) ;
  }

  /* ── ④ 右栏：今天的时间分配 ──
     PLANS-REDESIGN-CODE-1 笔 3（10-31，按 design/plan-redesign-SSR-2026-10-30.html）：
     按每条任务的 module + min 真算，没有可算的数据就整卡隐藏 —— 不印「0 分钟」这种假统计。
     min 优先取 item.min（AI 生成的项都带），没有再按文字里的「N 分钟」猜（planMinOf）。 */
  renderTimeSplit(items);
  planArrangeWorkspace();

  /* ── ⑤ 诊断卡 ──
     PLANS-REDESIGN-CODE-1（10-31）：新骨架里**不再**放那张手写假诊断卡（.m-dg）。
     原先它和页面底部 #diagRoot 渲染的真诊断卡同时可见 → 页面上出现两个「备考诊断」，
     而且假卡永远是「还没做过」，真做过诊断的账号也是这句。
     现在诊断只剩 #diagRoot 那一套真功能，这里不再改它的文案（它自己会渲染对）。 */
}

/* PLANS-REDESIGN-CODE-1 笔 3（10-31）：右栏「今天的时间分配」。
   数据来源只有一条：任务自己的 module + min —— 不编、不按四科固定比例硬套。
   · 没有 module 的手写任务（比如「复习错题」）不进分科条，只进总时长
   · 一分可算的数据都没有 → 整卡隐藏（她的红线：站上不许有写死的演示数据）
   · module 中文名走 moduleLabelOf（与任务行标签、首页同一套 MODULES 口径） */
function renderTimeSplit(items){
  var card = document.getElementById('mkTimeCard');
  if(!card) return;
  var byMod = {}, total = 0;
  (items || []).forEach(function(it){
    if(!it) return;
    var m = (typeof it.min === 'number' && it.min) || (typeof planMinOf === 'function' ? planMinOf(it.text) : 0);
    if(!m) return;
    total += m;
    /* 按**科目**归并而不是按 module key：practice 底下 listen/read/mock 是不同科目，
       照 module 归并会把「听力」和「阅读」合成一条「练习」，分科条就失去意义了。 */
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
    /* 堆叠条按分钟数比例分配宽度，用 flex-grow 而非百分比，避免多科时四舍五入超出 100%。 */
    stack.innerHTML = keys.length ? keys.map(function(k, i){
      return '<i class="m-ts m-ts-c' + (i % 4) + '" style="flex:' + byMod[k] + ' 1 0"></i>';
    }).join('') : '';
  }
  var wrap = document.getElementById('mkTimeSplit');
  if(wrap){
    if(!keys.length){
      /* 有总时长但任务都没标科目（全是手写项）→ 不画空条，说一句实话 */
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
  // 边界①：未设考试日期 → 引导文案（照首页 hero-setdate 先例的措辞风格）
  if(!cd || !cd.hasExam || cd.daysLeft == null){
    host.hidden = false;
    host.className = 'phase-bar';
    host.innerHTML = '<div class="pb-line"><span class="pb-empty">还没设考试日期，阶段规划会按天倒数 '
      + '<a href="settings.html">去设置 →</a></span></div>';
    return;
  }
  // 边界②：已考完 → 整条隐藏（阶段无意义，不占位）
  if(cd.daysLeft < 0){ host.hidden = true; host.innerHTML = ''; return; }

  var days = cd.daysLeft;
  var ph = (typeof diagPhaseOf === 'function') ? diagPhaseOf(days) : null;
  var week = Math.max(1, Math.ceil(days / 7));

  // 本周重点：滚动 7 天内的 AI 生成项，按 module 聚合次数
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

  // 边界③：无 AI 项 → focusHtml 为空，重点段不渲染（阶段+时间照常）
  host.hidden = false;
  host.className = 'phase-bar';
  host.innerHTML = '<div class="pb-line">'
    + '<span class="pb-badge ph-' + (ph ? ph.k : 'foundation') + '">' + (ph ? ph.label : '备考中') + '</span>'
    + '<span class="pb-time">距考试 ' + days + ' 天 · 倒数第 ' + week + ' 周</span>'
    + focusHtml
    + '</div>';
}
/* module id → 中文科目名（复用 data.js MODULES 的 name，与侧栏/首页同源口径）。
   ⚠️ 不用 sprint.js 的 LABEL 表（那在它 IIFE 内部，外部取不到）；取不到就退回 id 本身。 */
function moduleLabelOf(id){
  try{
    for(var i = 0; i < (MODULES || []).length; i++){
      if(MODULES[i].id === id) return MODULES[i].name;
    }
  }catch(e){}
  return id;
}

/* PLANS-REDESIGN-CODE-1 笔 3（10-31）：任务里的 module 有两种来源，中文名不能只查 MODULES。
   ① 手写任务：没有 module 字段（不算科目）
   ② AI 生成任务：module 走 planGenJump / PLAN_WL 那套 key —— practice / speaking /
      materials / writing / words / corpus，**这些不是 MODULES 的 id**。
      实测：moduleLabelOf('practice') 原样返回 'practice'，任务行右侧标签会印出英文，
      右栏分科条也会出现「practice 25 分钟」这种半中半英的东西。
   ⇒ 这里先按 AI 那套 key 映射；命不中再退回 MODULES（手写任务将来若带科目 id 也照样对）。
      practice 还要按 action 拆：listen/read/mock 是听读、其余是背单词（与 planGenJump 同一口径）。 */
function planSubjectLabel(item){
  if(!item) return '';

  /* 手写任务没有 module，但标题里通常已经写明了科目（「口语 P2 素材串题 20 分钟」）。
     不补这层推断，任务行没有科目标签、右栏时间分配也会整块消失。
     先按标题关键词识别；命中不了就保持空，不硬塞「其他」。 */
  if(!item.module){
    var raw = String(item.text || '');
    if(/口语|素材|串题|Part\s*2|P2|P1/i.test(raw)) return '口语';
    if(/写作|作文|Task\s*2|Task\s*1|提纲/i.test(raw)) return '写作';
    if(/听力|精听|听写|Section\s*\d|S[1-4]/i.test(raw)) return '听力';
    if(/阅读|真题|Passage|Reading/i.test(raw)) return '阅读';
    if(/单词|词汇|词库|背词/i.test(raw)) return '背单词';
    return '';
  }

  /* 🔴 这张表必须写在函数**体内**，不能提成模块级 var。
     原因：本页 ready() 注册在第 367 行，而 defer 脚本执行时 readyState 已是
     'interactive' → ready() 会**同步**跑回调，那个时刻本轮脚本还没执行到函数定义
     后面的 var 赋值语句。函数声明整体提升所以能调，var 赋的值却是 undefined，
     一访问就 TypeError（实测：首帧整块 syncSkeleton 被 try/catch 静默吞掉，
     任务行与右栏全不渲染，看着像「改了没生效」）。 */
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

/* PLAN-ENTRY-VISIBLE-1（10-30 A2）：可选的输入框来源。
   可见骨架的添加行是 #mkAddText，旧卡那份是 #planText（整卡 hidden，用户看不到）。
   两个入口共用同一套数据逻辑，只是读值的地方不同 —— 不传参时仍读 #planText，旧行为零变化。 */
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

/* AI 安排今天：根据用户输入的一句话目标 + 考生画像，生成今日任务清单 */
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
  // 9/21：服药模块关闭时 AI prompt 不再拼服药上下文（此前无条件拼接，会把「专注达」发给无关用户）
  const medOn = (typeof medsModuleOn === 'function') ? medsModuleOn() : false;
  const medToday = (DATA.meds || []).filter(m => m.date === todayKey()).sort((a,b)=>b.ts-a.ts)[0];
  const medStr = !medOn ? ''
    : (medToday ? '今天已服专注达，药效窗口参考服药时间' : '今天未记录专注达');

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
    + (medStr ? '\n' + medStr : '')   // 模块关闭时完全不追加（留 '\n' 会喂给 AI 一行空噪声）
    + '\n\n请帮我安排今天的学习任务（JSON 数组），只输出任务名称，不要时间段和括号说明；考生明确说出的时长（如"背单词 40 分钟"）必须保留在任务名里，没说时长的任务不要编造时长。';

  const btn = $('#aiPlan');
  /* 可见骨架那枚「AI 安排今天」也要跟着转圈，否则用户点了没反馈 */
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
      // 9/23 她拍板：同名任务她就是要重复做（同一天排两条「听力 第2篇」），AI 安排的一律照加，
      // 不做同名去重（之前「拦未完成同名」把她的重复需求吞了）。AI 单次返回内部的重复极罕见，不处理。
      p.items.push({ id: uid(), text, done: false, updatedAt: Date.now() });
      added++;
    });
    hubSave();
    // 软导航可能在 AI 等待期间离开计划页；数据已落盘，DOM 不存在则跳过渲染（f 类：跨页闭包隔离）。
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
  it.updatedAt = Date.now();   // design/84：勾选/取消都戳时间戳——合并按新者整项胜，取消勾选才能传到另一端
  routeMarkTaskProtected(id);  // T-12：用户改过（勾选/取消）→ 保护，后续同步不覆盖
  hubSave(); render();
}

function deleteItem(id){
  const p = getPlan(currentDate()); if(!p) return;
  p.items = p.items.filter(i => i.id !== id);
  /* T-12：任务删除时，对应任务来源记录一并移除（来源与任务同寿命，T05 口径），
     避免留下指向不存在任务的脏记录，也避免删后重同步又把它复活。 */
  var st = routeEnsureState();
  st.taskSources = (st.taskSources || []).filter(function(s){ return s.taskId !== id; });
  // 登记墓碑：同步合并(_mergePlans)靠 DATA.deletedIds 识别「已删除项」，
  // 否则云端/另一设备仍含该项的旧副本会在下次拉取时复活（表现为「删了又回来」）。
  // 其他模块(corpus/dictation/scores/meds/speaking/words/writing 等)删除点都已 push 墓碑，计划模块此前漏了。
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

/* 9/24 她拍板：计划页任务行只留 编辑 + 删除。
   原「直接计时」(planModIdOf/planActiveSrc/onPlanTimerBtn) 与「↗ 跳转」(planJumpInfo/onPlanJump)
   整块删除；跳转能力迁到首页今日任务行（common.js planJumpInfo/planJumpUrl）。 */

function render(){
  const date = currentDate();
  const isToday = date === todayKey();
  // 自动延续：当查看的是「今天」且今天还没有任何计划条目时，
  // 把「前一天」所有未勾选（done:false）的任务复制过来（新 id、done:false、标记 carried），
  // 实现「昨天没做完 → 今天自动续上」。
  if(isToday){
    // 自动延续逻辑抽到 common.js ensureTodayPlanCarried()（首页也要触发，见 index.js）
    ensureTodayPlanCarried();
    // commit4：今日打卡（跨天首次写盘）；返回距上次打开的天数 → 决定是否提示「计划过期」
    var _openGap = touchPlanOpen();
  }
  const p = getPlan(date);
  const items = (p && Array.isArray(p.items)) ? p.items : [];
  const done = items.filter(i => i.done).length;
  const total = items.length;

  $('#dateLabel').textContent = (isToday ? '今天 · ' : '') + date;
  $('#planCount').textContent = done + ' / ' + total;

  /* P-1：日期条 —— 说清「现在看的是哪一天」，左右按钮翻前后天。
     🔴 一律走 #planDate 的既有流程（写值 + 派 change），不另开一套渲染路径。 */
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
  /* P-1R2（10-25）：把骨架里的假数据换成真数据（只填值，不动结构）。
     ⚠️ 必须放在 total/done/p 都算完之后 —— 下面要用；也在 renderPhaseBar 之后之外，
        所以这里自己算一遍 phase，不重复调 renderPhaseBar（它会写旧卡 #phaseBar）。 */
  try{ syncSkeleton(date, isToday, items, done, total, pct); }catch(e){}
  $('#planProgress').innerHTML = progressBar('完成进度', pct, 'var(--primary)');   // 10/12 美化批：--med 药用紫与页内语境不符 → teal 主色

  /* commit4：重排工具条只在「今天且有未完成 AI 任务」时出现；3 天没回来给过期提示 */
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
    /* 10/12 美化批：一行小字 → 居中浅底空态卡（样式见 plans.html ptPolishStyle） */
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
      const jmp = planGenJump(i);   // commit4：AI 生成项整行可点直达学习页；手动项照旧只能编辑
      /* 🔴 Q-3（10-24）：文本位本来就有 escapeHtml(i.text)，但**四处属性位直接插了 i.id**
         （data-toggle / data-id / data-edit / data-del）—— 注入串不含双引号时测不出来，
         含双引号就能跳出属性挂事件。id 虽是 uid() 生成，但云端同步 / 导入的历史数据不保证
         （common-merge.js 走「最后练习者胜」合并，不校验格式）。
         与属性位读回的 dataset 值仍是同一个字符串（escapeHtml 只转义 & < > " '）。
         ⚠️ 下面的 dataset 读取一行都没改：浏览器会把 &quot; 还原成 "，值仍然对得上。 */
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
    /* commit4：gen 行点击软导航；点勾选框/编辑/删除不跳 */
    box.querySelectorAll('.plan-item.jumpable').forEach(row => {
      row.addEventListener('click', e => {
        if(e.target && e.target.closest && e.target.closest('input,button')) return;
        const url = planJumpUrl({ file: row.dataset.gfile, open: row.dataset.gopen || '' });
        if(url) hubSoftGo(url);
      });
    });
  }

  renderHistory(date);
  /* 同一个 DATA.plans 只读汇总：本周与往日随勾选/新增/删除同步。 */
  renderDays();
  renderWeekOverview();
}

/* 三个空态同一副骨架（她 11-26 批注：今天/本周/往日长得都不一样）。 */
function planEmptyHtml(title, desc){
  return '<div class="m-empty plan-empty-unified">'
    + '<span class="m-empty-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="17" rx="3"/><path d="M8 2v4M16 2v4M8 11h8M8 15h5"/></svg></span>'
    + '<b>' + escapeHtml(title) + '</b><span>' + escapeHtml(desc) + '</span></div>';
}

/* 本周只读汇总：从今天起七天，不写存储、不补不存在的数据。 */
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

/* commit4：「3 天没回来」过期提示（#rbStale 在重排工具条上方） */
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
  // 10/1 晚 v2（她拍板）：每天一张独立日卡——日期块 + 完成度进度条 + 徽章；点开展开当天明细
  box.innerHTML = others.map(p => {
    const pItems = Array.isArray(p.items) ? p.items : [];
    const done = pItems.filter(i => i.done).length;
    const pct = pItems.length ? Math.round(done / pItems.length * 100) : 0;
    const dt = new Date(p.date + 'T00:00:00');
    const wd = isNaN(dt) ? '' : ('周' + '日一二三四五六'.charAt(dt.getDay()));
    /* 🔴 Q-3（10-24）：上面日期文本位早已 escapeHtml，但 data-open="${_pd}" 这处属性位裸插 ——
       注入串不含引号时测不出来，含引号就跳出属性。与其它 date 消费点（$('#planDate').value = b.dataset.open）
       仍取同一字符串，值不变。 */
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
      setPlanTab('today');   // 「打开编辑这天」：编辑器（日期/列表）在「今日」Tab，切回去填日期
      $('#planDate').value = b.dataset.open;
      render();
      const top = document.querySelector('.container .card');
      if(top) top.scrollIntoView({ behavior:'smooth', block:'start' });
    }));
}


/* ═══ PLAN-DAYS-1（10-27 她：「这个页面也有毛病」）：往日页签接真数据 ═══
   原来整个往日页签是静态演示壳（写死「共 12 天有记录 · 平均完成 68%」+ 4 张假日期卡），
   站上不许有写死的演示数据冒充真实状态。
   · 数据源 = DATA.plans（既有结构 [{date, items:[{text,done,carried}]}]）→ 🔴 只读，零新存储字段；
   · 口径：只统计有 items 的天 · 日期倒序 · 进度条 width = done/total · 全部完成同款加 m-full ·
     头部统计真算（各天完成率的平均，四舍五入）· 0 天给诚实空态；
   · 渲染时机：① 切到「往日」tab（setPlanTab）② 每次 render()（勾选/新增/删除/换日期都走它），
     不自起定时器、不新开数据通道。
   ⚠️ 「点开某天 → 当天明细 / 编辑这天」这层交互本来就不存在（原说明卡已删），本单不造。 */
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
    /* 日期解析：不能用 new Date('YYYY-MM-DD')（按 UTC 解析，北京 0~8 点会差一天）→ 补 T00:00:00 走本地 */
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
  /* 11-12 PLANS-TRIM-1：往日小卡现在能点，复用 renderHistory 里「打开编辑这天」的
     现成流程（切回今天 Tab、日期切到那天、render、滚到日期条）。卡片每次重建，逐卡绑定不叠加。 */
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

/* 无 AI：按弱项固定模板 + 任务量自动铺开 N 天（N 由任务数估算，2-7） */
function buildAndRender(customTasks){
  customTasks = customTasks || [];
  const weak = computeWeak();
  const weakK = [weak[0] && weak[0].k, weak[1] && weak[1].k].filter(Boolean);
  const baseTypes = ['reading','listening','writing','speaking','mix', weakK[0] || 'mix', weakK[1] || 'mix'];
  // 天数：有自定义任务按任务数估算（每约 2 条压一天），否则默认 5 天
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

/* 有 AI：让 DeepSeek 读懂文本框里的自由格式安排，智能分配到合适的天数（不再固定 7 天） */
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

  // 无 AI：按弱项 + 任务量自动铺开
  /* 🔴 10/20 深夜：原来判 relayToken（自备 Key 时代字段，10/1 已下线）→ 已登录用户也只会走
     「平铺」这条，AI 排期永远不触发。改判 aiAvailable()（common-ai.js 统一口径）。 */
  if(!aiAvailable()){
    const tasks = raw.split('\n').map(s => s.trim()).filter(Boolean);
    buildAndRender(tasks.length ? tasks : getCustomTasks());
    return;
  }

  // 提供未来 14 天可选日期清单，约束 AI 只从这些日期里选，避免它乱编日期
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
    // 软导航可能在 AI 等待期间离开计划页；仅当周计划容器仍在当前 DOM 才渲染（f 类：跨页闭包隔离）。
    if(document.getElementById('weekBox')) renderWeek();
    toast('AI 已把你的安排分配到 ' + currentWeek.length + ' 天');
  }catch(e){
    const wb = document.getElementById('weekBox');
    if(wb) wb.innerHTML = '<div class="card"><div class="muted">AI 服务暂不可用：' + escapeHtml(e.message) + '</div></div>';
  }
}

/* =====================================================================================
   备考诊断（第三十三批）
   流程：入口卡 → 全屏问卷（自动提取成绩/手填/高考四六级换算 + 身份 + 6 时段）→ 免费本地报告
   数据：DATA.settings.diagnosis（同步白名单已登记 'diagnosis'，保存自打 _fieldTs）
   诚实铁律：目标不切实际/时间不够/及格不等于够用——必须直说，不输出哄人的话。
   ===================================================================================== */

function diagRoundHalf(n){ const x = Number(n); if(!(x > 0)) return null; return Math.round(x*2)/2; }

/* ---------- 现状成绩提取：逐科独立降级（比方案的整份降级更诚实——哪科有据用哪科） ---------- */

/* 听/读/写 模考记录 → band。whole 优先（单篇 P1 偏简单会虚高），同粒度取最新。
   口径与 scores.js renderMockList 一致：score 型按 partWeight 加权；correct/total 汇总后 estimateBand。 */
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

/* 写作批改分：parsed 且 result.overall 可用的最新一条（口径同 writing.js 列表过滤） */
function diagWritingScoreBand(){
  const recs = (DATA.writingScores || []).filter(r => r && r.parsed && r.result && typeof r.result === 'object' && r.result.overall != null);
  recs.sort((a,b) => String(b.date||'').localeCompare(String(a.date||'')));
  const r = recs[0];
  return r ? { band: diagRoundHalf(r.result.overall), date:r.date } : null;
}

/* 口语日常练习四维均分。scores.js 可能已被软导航加载：在就直接用，不在用内置同口径轻量版。 */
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

/* ---------- 高考 / 四六级 → 雅思 Band 保守换算（锚点线性插值；无 AI 时的兜底） ---------- */

function diagRefBands(type, scoreRaw){
  const t = DIAG_REF_TABLE[type]; if(!t) return null;
  const score = Number(scoreRaw); if(!(score > 0)) return null;
  const out = {};
  DIAG_SUBS.forEach(([k]) => {
    const pts = t.anchors.map(a => [a[0], a[1][k]]);
    let v;
    if(score >= pts[0][0]){
      const span = Math.max(1, t.max - pts[0][0]);   // 超最高档：外推到满分，最多 +0.5
      v = pts[0][1] + 0.5 * Math.min(1, (score - pts[0][0]) / span);
    }else{
      v = null;
      for(let i = 1; i < pts.length; i++){
        if(score >= pts[i][0]){
          v = pts[i][1] + (pts[i-1][1] - pts[i][1]) * (score - pts[i][0]) / (pts[i-1][0] - pts[i][0]);
          break;
        }
      }
      if(v == null){   // 低于最低锚：在 floorBand 与最低锚间线性；低于 floorScore 不给估计（不可信）
        const lo = pts[pts.length - 1];
        if(score >= t.floorScore) v = t.floorBand[k] + (lo[1] - t.floorBand[k]) * (score - t.floorScore) / (lo[0] - t.floorScore);
      }
    }
    out[k] = v == null ? null : diagRoundHalf(v);
  });
  return out;
}

/* ---------- 档位 / 容量 / 诚实报告（纯函数，AI 版上线后本地版作为兜底保留） ---------- */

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
  /* 瓶颈科现实可达分（时间不够时用它说实话） */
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

/* ---------- 问卷临时态 ---------- */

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
      // 没动过预填值 → 保留原来源。必须数值比较：data-old="6.0" 而 String(6)==="6"，字符串比会误判手改
      st.src[k] = (!isNaN(old) && Math.abs(v - old) < 1e-9) ? st.src[k] : { s:'manual' };
    }else{
      st.bands[k] = null; st.src[k] = null;   // 清空=她明确表示这科不评估
    }
  });
  const rt = document.getElementById('dgRefType').value;
  const rs = parseFloat(document.getElementById('dgRefScore').value);
  st.ref = (rt && rs > 0) ? { type:rt, score:rs } : null;
  if(st.ref){   // 换算只补仍为空的科目，不覆盖她填的雅思分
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

/* ---------- 入口卡 / 概览（规划 Tab 内） ---------- */

function diagBandTxt(v){ return v == null ? '<span class="dg-na">未评估</span>' : v.toFixed(1); }

function renderDiagEntry(){
  const root = document.getElementById('diagRoot'); if(!root) return;
  const d = DATA.settings && DATA.settings.diagnosis;
  if(!d){
    /* 🔴 PLAN-DIAG-EMPTY-COPY-1（10-29，她 19:5x 口述）：空态文案从「推销口吻」改成「不吹嘘的引导」。
       她的原意：有清晰目标的人**不需要**诊断，按自己节奏走就行；实在没方向的小白才用这个，
       而 AI 出的是**参考**计划，不是标准答案 —— 每个人不一样，自己知道的才适合自己。
       旧文案「3 分钟看清你离目标多远 / 目标不切实际会直接告诉你，不哄人」是卖点式写法，
       她说「不要过度宣传、不装牛」，所以整段换掉；结构（hero / 步骤列表 / 两个按钮）一个字没动。
       11-09 修：点过「不用，按我自己的来」后，本次会话里这卡收成一句可逆的收起态，
       不再反复问要不要做诊断；想做时点收起态里那颗按钮即可。原引导卡一字未改。 */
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

/* 「不用，按我自己的来」（11-09 修 BTN-LOGIC-1）：她点这颗按钮是明确选了自己规划，
   不该再生成 AI 参考计划、更不该弹诊断报告全屏页。旧实现用默认表单 diagPersist +
   openDiagReport，结果仍进「制定方案」的报告，与按钮文案相反。
   现在只做三件事：本次会话记一个轻标记（sessionStorage，不进 DATA、不参与云同步、
   不新增同步字段）、把右栏引导卡收成可逆的收起态、落回「今天」Tab 聚焦添加任务输入框。
   不写 DATA.settings.diagnosis、不调 diagPersist / openDiagReport、不弹覆盖层。 */
/* 🔴 TDZ 铁律（见本文件头部与 :994）：ready() 回调在脚本求值期同步执行，
   那时下面的顶层 const 还没初始化会落进暂时性死区。所以这里一律用字面量，
   不声明任何顶层 const / var，保证首刷同步渲染时 diagDeclined() 就能读到会话标记。 */
function diagDeclined(){
  try{ return sessionStorage.getItem('hub_diag_declined') === '1'; }catch(e){ return false; }
}
function diagGoSelf(){
  try{ sessionStorage.setItem('hub_diag_declined', '1'); }catch(e){}
  renderDiagEntry();
  setPlanTab('today');
  /* 聚焦「今天」页真正可见的添加任务输入框：#mkAddText 是改版后的输入框；
     #planText 在 P-1R 隐藏的旧 .card 里（focus 无效），仅作兜底。 */
  let box = document.getElementById('mkAddText');
  if(!box || !box.offsetParent) box = document.getElementById('planText');
  if(box && box.offsetParent){ box.focus(); box.scrollIntoView({ block:'center' }); }
}

/* ---------- 全屏覆盖层（问卷 / 报告两屏） ---------- */

function closeDiagOverlay(){
  const ov = document.getElementById('diagOverlay');
  if(!ov) return;
  ov.hidden = true;
  ov.innerHTML = '';
  diagFormState = null;
  /* AI 请求可能在报告打开期间刚回来（只刷了 #dgAi）；关闭时把入口卡的「含 AI 评定」标等状态补齐 */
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
  /* 勾周末时段时给周末时长一个顺手默认（2h/段）；她手动改过数字后不再覆盖 */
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

/* ---------- 报告屏 ---------- */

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
    /* AI 个性化评定：本地诚实底座之上的免费增量，五态：stored/loading/idle/error/login */
    + '<section class="dg-sec dg-ai" id="dgAi" aria-live="polite"></section>'
    /* 完整备考计划生成（commit3）：会员专属，六态：idle/checking/loading/success/locked/error */
    + '<section class="dg-sec dg-plan" id="dgPlan" aria-live="polite"></section>'
    + '</div>'
    + '<div class="dg-foot"><button type="button" id="dgRedo2" class="btn-primary dg-block-btn">重新诊断 / 修改答案</button></div>'
    + '</div>';
  ov.hidden = false;
  document.getElementById('dgClose').addEventListener('click', closeDiagOverlay);
  document.getElementById('dgRedo2').addEventListener('click', openDiagForm);
  /* aiMode：'loading'=刚提交自动请求；'stored'=已有评定直接展示；'idle'=没评过/上次没成（给手动入口）。
     不传 aiMode（从概览重进）时现读 d.ai 自动推断——概览卡可能持有落库前的旧 d 闭包，不能信快照。 */
  if(aiMode === 'loading'){
    renderDiagAiBox('loading');
    diagRequestAi({ bands:d.bands, src:d.bandSrc });
  }else if(aiMode === 'stored' || (!aiMode && d.ai)){
    renderDiagAiBox('stored');
  }else{
    renderDiagAiBox('idle');
  }
  /* 计划区：现读 d.plan 推断（重新诊断会造新 diagnosis 对象，旧元信息清空、已落库任务保留，
     下次生成时 planPersist 按覆盖日期用墓碑替换同标记未完成项）。 */
  const _dp = DATA.settings.diagnosis && DATA.settings.diagnosis.plan;
  renderDiagPlanBox(_dp ? 'success' : 'idle');
  ov.scrollTop = 0;
}

/* =====================================================================================
   AI 个性化评定（第三十三批 commit2，新 callRelay key 'diag'）
   定位：本地诚实报告是永远可用的底座（verdict/缺口由我们自己的代码保证，AI 改不动它）；
   AI 只做增量——逐科评定依据 + 个性化建议。任何失败都不影响底座、不落半截结果。
   后端 functions/api/ai.js：diag 豁免每周 5 次兜底（10/2「诊断免费」拍板），仍需登录、
   仍受全站日闸/IP/分钟风控。
   ===================================================================================== */


/* ── 深度版：站内实证数据摘要（10/6）────────────────────────────────────────
   只汇总「站内真有的记录」，缺就是缺（AI 那边会在评语里点明「这科没数据」）。
   ⚠️ 听力/阅读的 mock 记录里 parts 就是 Section / Passage 级对错（correct/total 或 score），
      口语的 parts 是 p1/p2/p3 × fc/lr/gra，写作的 breakdown 是 TR/CC/LR/GRA —— 都已内置，**不需要题库**。
      唯独「考点级」（错的是哪道题、哪种题型）需要题目本体 + 逐题作答明细 → 已列待办。 */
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

  /* 口语整卷记录：kind==='speaking'（旧记录无 parts 但有 p1）*/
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

  /* 写作：最近一次 AI 批改的官方四项（结构化存在 result.breakdown）*/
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

/* 深度版 messages：本地问卷 + 站内实证证据 */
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

/* 站内可跳转目标白名单（处方动作只能指到这里 —— 站内没有的能力不许出现在按钮里） */
function diagProGoMap(){
  const m = {};
  Object.keys(PLAN_WL).forEach(mod => {
    const acts = PLAN_WL[mod].actions || {};
    Object.keys(acts).forEach(a => { m[mod + ':' + a] = { file: PLAN_WL[mod].file, label: PLAN_WL[mod].label }; });
  });
  return m;
}

/* ── 深度版护栏（10/6）──────────────────────────────────────────────────────
   诚实第一：① parts 的 label 必须真实存在于 evidence（**编造的 Section 号会被丢掉**）
             ② prescriptions 只给未达标科目写，动作必须映射到站内白名单
             ③ stages 天数总和 ≤ 距考天数
             任一关键块不合规就整份不采（沿用「AI 失败绝不落库」的既有口径）。 */
function diagProApplyAi(st, ai, r){
  const base = diagApplyAi(st, ai);
  if(!base) return null;
  const ev = diagProEvidence();

  /* ① 分项诊断：label 白名单 = evidence 里真实存在的标签 */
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
      if(!lab || !((allowLabel[k] || []).indexOf(lab) >= 0)) return null;   // 编造的标签 → 丢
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
  if(!Object.keys(parts).length) return null;      // 一条分项都站不住 → 整份不采（不显示半截）

  /* ② 处方：只给 focus 里的科目；动作必须映射到站内白名单 */
  const goMap = diagProGoMap();
  const focusSet = {};
  base.focus.forEach(k => { focusSet[k] = 1; });
  const prescriptions = (Array.isArray(ai.prescriptions) ? ai.prescriptions : []).map(x => {
    if(!x || typeof x !== 'object') return null;
    const k = String(x.sub || '');
    if(!focusSet[k]) return null;                                     // 已达标科目不给处方
    const actions = (Array.isArray(x.actions) ? x.actions : []).map(a => {
      if(!a || typeof a !== 'object') return null;
      const go = String(a.go || '');
      if(!goMap[go]) return null;                                      // 站内没这个功能 → 丢
      const text = (typeof a.text === 'string' ? a.text.trim().slice(0, 40) : '');
      if(!text) return null;
      return { text: text, go: go, file: goMap[go].file, label: goMap[go].label };
    }).filter(Boolean).slice(0, 3);
    const check = (typeof x.check === 'string' ? x.check.trim().slice(0, 50) : '');
    if(!actions.length || !check) return null;                          // 动作全被丢 or 没验收线 → 丢整条
    return { sub: k, why: (typeof x.why === 'string' ? x.why.trim().slice(0, 40) : ''), actions: actions, check: check };
  }).filter(Boolean).slice(0, 4);
  if(!prescriptions.length) return null;

  /* ③ 阶段计划：2-4 个；days 正整数且总和 ≤ 距考天数；subs ⊆ focus */
  const daysLeft = (r && r.cd && r.cd.hasExam) ? Number(r.days) : 0;
  const cap = (daysLeft > 0) ? daysLeft : 14;
  let used = 0;
  const stages = (Array.isArray(ai.stages) ? ai.stages : []).map(x => {
    if(!x || typeof x !== 'object') return null;
    const dd = Math.round(Number(x.days));
    if(!isFinite(dd) || dd <= 0) return null;
    if(used + dd > cap) return null;                                   // 超过剩余天数 → 丢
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

/* 纯护栏：AI JSON → 可落库 d.ai；关键字段不合规返回 null（调用方保留本地底座，不采半截）。
   实证科目（mock/考试/批改/练习）强制沿用她的真实分；AI 分值只对 ref/manual/空 科目生效。 */
/* 🔴 10/6 10:17 她批「已达标的科目也显示成『XX 优先』，非常不合常理」（真 bug，两道门都漏了）。
   过滤规则（**渲染层与落库层共用**，所以她**已经存过的旧记录**打开也会立刻变对）：
   gap = 目标 − 现状（用合并后的最终分，实证分优先）；gap < 0.5 = 已达标 → 不进优先清单、不占每周时间。 */
function diagAiGap(bands, k){
  const tg = (DATA.settings && DATA.settings.targets) || {};
  const t = Number(tg[k]) || 0;
  if(!t) return null;                 // 没设目标 → 不参与
  const v = bands ? bands[k] : null;
  if(v == null) return null;          // AI 没能给分 → 不参与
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
  if(bullets.some(x => x.length > 120)) return null;   // 冗长失控整份不采（比悄悄截断诚实，调用方可重试）
  const verdict = (typeof ai.verdict === 'string') ? ai.verdict.trim().slice(0, 500) : '';
  if(!verdict) return null;
  const clampBand = v => { const n = diagRoundHalf(v); return (n != null && n >= 3 && n <= 9) ? n : null; };
  const bands = {}, bandNotes = {};
  DIAG_SUBS.forEach(([k]) => {
    const isReal = !!(st.src[k] && DIAG_AI_REAL_SRC[st.src[k].s] && st.bands[k] != null);
    if(isReal) bands[k] = st.bands[k];   // 实证分：无视 AI 给值
    else bands[k] = (ai.bands && typeof ai.bands === 'object') ? clampBand(ai.bands[k]) : null;
    if(ai.bandNotes && typeof ai.bandNotes === 'object' && typeof ai.bandNotes[k] === 'string'){
      const note = ai.bandNotes[k].trim();
      if(note) bandNotes[k] = note.slice(0, 80);
    }
  });
  /* 🔴 10/6 10:17 她批「作文和口语已经达标，它却显示四门科全部都优先，非常不合常理」。
     根因两层：① prompt 只写了「focus 按优先级排列最该投入的科目」，**从没说已达标的不许进**；
             ② 前端校验只做了「合法 key + 去重 + 截 4 个」，**没剔除已达标的科目** → 两道门都漏了。
     现在双保险：prompt 写死规则（已重写）+ 这里按本地算的 gap 硬过滤。
     gap = 目标 − 现状，用**合并后的最终分**（实证分优先），<0.5 一律剔除；AI 没给分的科目也剔掉。 */
  const focus = diagAiFocusList(bands, ai.focus);
  /* 每周时间分配（新字段，缺失就整块不渲染，老记录零影响） */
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
    .filter(x => { const g = diagAiGap(bands, x.sub); return g == null || g >= 0.5; })   // 已达标的不占时间
    .slice(0, 4);
  const refNote = (typeof ai.refNote === 'string') ? ai.refNote.trim().slice(0, 200) : '';
  return { ts:Date.now(), bands, bandNotes, verdict, bullets, focus, weekly, refNote };
}

function diagFmtTs(ts){
  const x = new Date(ts), p = n => String(n).padStart(2, '0');
  return (x.getMonth() + 1) + '/' + x.getDate() + ' ' + p(x.getHours()) + ':' + p(x.getMinutes());
}

/* 请求 AI 评定。落库与 UI 解耦：成功必落 d.ai（覆盖层关了也不浪费），DOM 前一律先查元素。 */
/* 深度版请求（10/6 10:50 起）：会员闸在前 + 后端 diagpro 也拦（双保险）。
   老记录（d.ai）继续能看，但它没有 parts/prescriptions/stages —— 渲染层会自动标「轻量版 · 升级」。 */
async function diagRequestAi(st){
  try{
    const d0 = DATA.settings && DATA.settings.diagnosis;
    if(!d0) return;
    renderDiagAiBox('checking');
    let isVip = null;
    try{ isVip = await diagVipCheck(); }catch(e){ isVip = null; }
    /* 🔴 未知态（网络失败/超限）不再当非会员弹付费卡 —— 会员点一下才被告知要充值，
       是 10/6 她报「明明是 VIP 号却给我锁了」的同款病根。改成提示重试。 */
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
    else renderDiagEntry();   // 覆盖层已关：至少把入口卡的「含 AI 评定」刷出来
  }catch(e){
    if(!document.getElementById('dgAi')) return;   // 她已离开：静默，下次打开给手动重试
    renderDiagAiBox('error', (e && e.code === 'AUTH_REQUIRED') ? 'login' : 'fail');
  }finally{
    if(window.AiTask) window.AiTask.end();
  }
}

/* #dgAi 五态渲染：loading / stored / idle / error(fail|bad|login)。只刷本 section。 */
/* #dgAi 渲染（10/6 10:50 起 = 会员专属深度版）：七态
   checking / locked / loading / stored / error(bad|fail|login) / idle
   深度版四块：老师评语(verdict) + 分项诊断(parts) + 科目级处方(prescriptions) + 阶段计划(stages)，
   下面是原有六段（分值 / 依据 / 优先 / 每周时间 / 建议 / 换算说明）。
   ⚠️ 老记录（d.ai，无 pro 标记）仍能看，但会标「轻量版 · 升级深度版」——不假装它有深度内容。 */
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

    /* ① 老师评语：整段，不条目化 */
    const verdict = ai.verdict
      ? '<div class="dg-pro-verdict"><span class="dg-pro-tag">老师评语</span><p>' + escapeHtml(ai.verdict) + '</p></div>' : '';

    /* ② 分项诊断：label 已由护栏按 evidence 白名单校验过，这里只渲染 */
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

    /* ③ 科目级处方：动作只指向站内白名单（护栏已校验），点击直接跳对应功能 */
    const rxHtml = (Array.isArray(ai.prescriptions) ? ai.prescriptions : []).map((x, ix) => {
      const acts = (x.actions || []).map((a, ai2) => '<button type="button" class="dg-pro-act" data-pro-go="' + a.file + '" title="去' + escapeHtml(a.label) + '">' + escapeHtml(a.text) + '</button>').join('');
      return '<div class="dg-pro-rx"><div class="dg-pro-rx-h"><span class="dg-pro-rx-sub">' + escapeHtml(lab(x.sub)) + '</span>'
        + (x.why ? '<span class="dg-pro-rx-why">' + escapeHtml(x.why) + '</span>' : '') + '</div>'
        + '<div class="dg-pro-acts">' + acts + '</div>'
        + '<div class="dg-pro-check">验收 · ' + escapeHtml(x.check) + '</div></div>';
    }).join('');

    /* ④ 阶段计划 */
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
  /* idle：未评定（含上次失败后重进） */
  box.innerHTML = head + '<div class="dg-ai-msg">AI 会读你的模考记录、批改结果与练习数据，给一段老师评语 + 分项诊断 + 弱项处方 + 阶段计划。会员功能，一次约 15 秒。</div>'
    + '<button type="button" class="btn-primary dg-block-btn" id="dgAiGo">获取 AI 深度诊断</button>'
    + '<div class="dg-plan-note">开通后一次生成，结论长期有效；改了答案可以重新评定。</div>';
  document.getElementById('dgAiGo').addEventListener('click', () =>
    kick(d ? { bands:d.bands, src:d.bandSrc } : { bands:{}, src:{} }));
}

/* =====================================================================================
   完整备考计划生成（commit3）
   ===================================================================================== */

/* 本次要排的日期清单：距考更近按实际天数（考试当天 0 天也排 1 天保底），否则排 14 天；
   每天按工作日/周末给容量。已过考（负数）按无考试处理排满 14 天。 */
function planSpanDates(daysLeft, caps){
  const hasExamDays = daysLeft != null && daysLeft >= 0;
  const raw = hasExamDays ? Math.max(1, daysLeft) : PLAN_SPAN_MAX;
  const n = Math.max(1, Math.min(PLAN_SPAN_MAX, raw));
  const arr = [];
  for(let i = 0; i < n; i++){
    const iso = addDays(todayKey(), i);
    const dow = new Date(iso + 'T00:00:00').getDay();   // 禁 toISOString（UTC 跨日）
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

/* 组装 studyplan 请求：system 锁白名单/时长/倒排/容量，user 喂诊断上下文与日期清单 */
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

/* 纯护栏：AI JSON → 可落库的 days（tasks 带 min）。
   日期必须在清单内；module/action 必须在白名单；text 必须非空且含分钟数；
   params 只留白名单键；同日同 text 去重；当天累计超 capMin×1.15 从尾部砍（首条保留防空天）；
   ≤2 天只留保底三件套。任何不合规都只丢当条/当天；最终 0 天返回 null（调用方整份不采）。 */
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

/* 落库：覆盖日期内，旧的同标记未完成项登墓碑后替换；已完成生成项与手动项原样保留。
   元信息写 d.plan（settings.diagnosis 子对象，随既有字段级同步走）。 */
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

/* 会员闸：10/6 20:55 起直接复用 common.js 的 authVipCheck（与 writing.js 同源同口径，
   同一个 sessionStorage 键 + 同一个 vip_status 接口，避免两份实现再次跑偏）。
   🔴 老口径的病：catch 里 isVip=false 并把 '0' 写死进缓存 —— 一次网络抖动就把永久会员
   按成非会员，且跨刷新消不掉。查失败现在返回 null（未知），由调用方给「重试」出路，
   不再静默锁死。 */
async function diagVipCheck(){
  let v = null;
  try{ v = await authVipCheck(); }catch(e){ v = null; }
  return v === true;   // 未知态按「暂不拦」，并已请调用方提示重试
}

function diagGoToday(){
  closeDiagOverlay();
  setPlanTab('today');
  render();
}

/* 生成完整计划：会员闸 → studyplan → 护栏 → 落库 → 跳今日 Tab。任何失败不落库。 */
async function diagGenPlan(){
  const d0 = DATA.settings && DATA.settings.diagnosis;
  if(!d0 || !document.getElementById('dgPlan')) return;
  renderDiagPlanBox('checking');
  let isVip = null;
  try{ isVip = await diagVipCheck(); }catch(e){ isVip = null; }
  if(isVip === null){ renderDiagPlanBox('error', 'fail'); return; }   // 查不到 = 提示重试，不谎报要充值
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

/* #dgPlan 渲染：idle / checking / loading / success / locked / error(bad|fail|login)。只刷本 section。 */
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
  /* idle：从未生成 */
  box.innerHTML = head
    + '<div class="dg-ai-msg">把诊断变成每天的具体任务：AI 按你每天能学的时间，排好未来 ' + spanN
    + ' 天的任务清单——每件都能一键跳进对应功能开始做，时间不够时还能每天免费重排。</div>'
    + '<button type="button" class="btn-primary dg-block-btn" id="dgPlanGen">生成我的 ' + spanN + ' 天备考计划</button>'
    + '<div class="dg-plan-note">诊断永久免费 · 完整计划为会员功能 · 每日重排免费</div>';
  document.getElementById('dgPlanGen').addEventListener('click', diagGenPlan);
}

/* =====================================================================================
   每日重排（commit4）：gen 任务一键跳转 + rebalance 免费重排 + 3 天未回来提示
   ===================================================================================== */

/* gen 任务 → 跳转信息 planGenJump 定义在 common.js（首页 index.js 不加载本文件，必须共用）：
   module → PLAN_GEN_PAGES 落地页；speaking.practice 的 params.qno 经 bankAt 换题 id 走 ?open=，
   其余落地 ?autostart=1；file 映射与本文件 PLAN_WL 同源（探针断言一致性）。 */

/* rebalance 请求载荷：只送今天未完成的生成项（done 的与手动项本地保留，不送 AI）。 */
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

/* 重排落库（只动今天）：
   - 已完成项（含 gen）与手动项（无 module）原样保留；
   - 今天所有未完成 gen 项被新清单替换，旧 id 全部登墓碑（跨端不复活）；
   - AI 新清单没覆盖到的旧任务 → 顺延明天（新 id、carried:true、fromId 指回；明天已有同文本
     未完成项则不重复），严禁静默丢弃；
   - d.plan.ts 刷新（3 天过期提示以此为准）+ 自打 _fieldTs。 */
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
  p.items = fresh.concat(keep);   // 新任务在前；keep 自身相对顺序不变（done 项渲染时沉底）

  const d = DATA.settings && DATA.settings.diagnosis;
  if(d && d.plan){
    d.plan.ts = now;
    /* tasks 元信息重数：原排程日期范围内的 gen 项总数（顺延到明天的滚动项不计入本程） */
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
  /* 10/4 01:15 丙版：#rbAll 文案由「重新安排今天」缩为「重新安排」（省宽度） */
  if(a) a.textContent = busy ? '重排中…' : '重新安排';
  const c = document.getElementById('rbCapGo');
  if(c) c.textContent = busy ? '重排中…' : '压缩重排';
  /* 10/4 01:15：AI 跑的时候连「时间不够？」开关一起禁掉，避免中途点开导致状态错乱 */
  const m2 = document.getElementById('rbMore');
  if(m2){ m2.disabled = busy; m2.style.opacity = busy ? '.55' : ''; }
}

/* 每日重排：免费、无会员闸。onlyMin>0 = 「今天只能学 X 分钟」压缩。任何失败绝不落库。 */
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
    capMin = Math.max(10, Math.min(Math.round(onlyMin), todayRow.capMin));   // 下限 10 分钟，上限不超过日常容量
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
