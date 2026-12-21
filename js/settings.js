// 10-23 T-002 步5：applyFontScale / applyReduceMotion 定义在 js/common.js（每页都要能用），
// 这里只负责表单回填与落库后的即时应用。
// 11-19：settings.js 依赖 common-shell.js 暴露的全局 $。从 me.html 桌面端 location.replace 过来时，
// 若 saveSettings 在 common-shell 就绪前被触发，会出现「$ is not defined」→ 保存静默失败。
// 这里补同签名兜底，不改变已有行为；common-shell 后续赋值同实现。
if (typeof window.$ !== 'function') {
  window.$ = function (s) { return document.querySelector(s); };
}

/* ═══ SET-2b（10-27）· 偏好类开关的防抖保存 ═══
   她 10:0x 报「三档切换会卡住」：每次点击同步 hubSave() = 全量 JSON.stringify(DATA) +
   localStorage.setItem，她真实 DATA 几千条单词/记录（1~3MB）序列化 50~150ms，主线程上就是一顿。
   → 深色三档 / 正文字号三档这几个**纯偏好开关**改走 500ms 防抖；主题立即应用（不等落盘）。
   🔴 只换偏好类开关的保存调用。**表单保存路径（saveSettings / 改密 / 目标等）的 hubSave()
      一个都不许动** —— 那些是显式保存动作，必须即时落盘。
   🔴 js/data.js 是 A 的领地，hubSave 本体一行不动。 */
var _setSaveTimer = null;
function setSaveSoon(){
  clearTimeout(_setSaveTimer);
  _setSaveTimer = setTimeout(function(){
    _setSaveTimer = null;
    if(typeof hubSave === 'function') hubSave();
  }, 500);
}
/* 兜底：500ms 防抖窗口内关页，冲刷一次落盘，不丢偏好。
   🔴 页内已有 beforeunload 监听就复用（先查），别绑两份。 */
(function bindSetSaveFlush(){
  if(window.__setSaveFlushBound) return;
  window.__setSaveFlushBound = true;
  window.addEventListener('beforeunload', function(){
    if(_setSaveTimer){ clearTimeout(_setSaveTimer); _setSaveTimer = null; if(typeof hubSave === 'function') hubSave(); }
  });
})();

/* SET-TARGET-1（11-17）：四科「当前分」只读展示最近一次四科齐全的成绩；
   没有完整记录就显示「—」。只读 DATA.scores，不写任何字段。 */
function latestFullScore(){
  if(typeof DATA === 'undefined' || !DATA || !Array.isArray(DATA.scores)) return null;
  var keys = ['listening','reading','writing','speaking'];
  var list = DATA.scores.filter(function(x){
    if(!x) return false;
    for(var i = 0; i < keys.length; i++){
      var v = x[keys[i]];
      if(v == null || v === '' || !isFinite(Number(v))) return false;
    }
    return true;
  });
  if(!list.length) return null;
  list.sort(function(a,b){ return String(b.date || '').localeCompare(String(a.date || '')); });
  return list[0];
}
function paintCurrentScores(){
  var last = latestFullScore();
  document.querySelectorAll('[data-cur]').forEach(function(b){
    var v = last ? Number(last[b.getAttribute('data-cur')]) : NaN;
    if(isFinite(v)){
      b.textContent = v.toFixed(1);
      b.classList.remove('none');
    }else{
      b.textContent = '—';
      b.classList.add('none');
    }
  });
}

// 把当前 DATA.settings 回填到设置页表单（登录合并云端数据后调用，确保「目标分数/每日目标」等可见恢复）
function populateSettingsForm(){
  const s = DATA.settings || {};
  if($('#sName')) $('#sName').value = s.name || '';
  if($('#sExam')) $('#sExam').value = s.examDate || '';
  /* 10/2（她拍板）：「距考试 N 天」徽章整删（顶得布局很丑）——settingsCountdown 相关渲染退役；考试倒计时首页/冲刺卡仍有 */
  if($('#sGoal')) $('#sGoal').value = s.dailyGoalHours || '';
  /* SET-2（10-26）：主题回填改成 **三档 seg**（月亮开关与「跟随系统」checkbox 已删）。
     口径：直接按 DATA.settings.theme 点亮一档 —— auto 就高亮「跟随系统」，
     **不再**按当前屏幕深浅去点亮月亮（那是旧语义，两套状态会打架）。
     这里用 window.__set2PaintTheme（绑定段里注册），拿不到就退化成内联实现。 */
  try{
    var _themeVal = (s.theme === 'dark' || s.theme === 'auto') ? s.theme : 'light';
    if(typeof window.__set2PaintTheme === 'function'){ window.__set2PaintTheme(); }
    else{
      var _tabs = document.querySelectorAll('.set-theme-tab[data-theme-val]');
      Array.prototype.forEach.call(_tabs, function(b){
        var on = b.getAttribute('data-theme-val') === _themeVal;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      });
    }
  }catch(e){}

  /* KIMI-THEME-1（10-26）：主题外观三选一回填（独立 localStorage 键，不进 DATA.settings ——
     同步白名单归 A 管，外观偏好本机优先，避免动共享层）。
     缺省 ink（青墨学术）＝她的默认；A 还没落地变量前，这一行点了不换颜色但也不报错。 */
  try{
    var _scheme = localStorage.getItem('hub_theme_scheme') || 'ink';
    if (_scheme !== 'ink' && _scheme !== 'cool' && _scheme !== 'warm') _scheme = 'ink';
    document.querySelectorAll('.set-scheme-tab[data-scheme]').forEach(function(b){
      var on = b.getAttribute('data-scheme') === _scheme;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }catch(e){}

  const t = s.targets || {};
  if($('#tOverall')) $('#tOverall').value = t.overall || '';
  if($('#tListening')) $('#tListening').value = t.listening || '';
  if($('#tReading')) $('#tReading').value = t.reading || '';
  if($('#tWriting')) $('#tWriting').value = t.writing || '';
  if($('#tSpeaking')) $('#tSpeaking').value = t.speaking || '';

  if($('#sPron')) $('#sPron').value = (s.pronunciationScore != null ? s.pronunciationScore : '');
  if($('#sFlu')) $('#sFlu').value = (s.fluencyScore != null ? s.fluencyScore : '');
  paintCurrentScores();
  /* F-4（10-25）：#sChime / #sReduceMotion 两个控件已删掉（settings.html 里实测 0 处）→ 回填这两行是纯空转，清掉。字段 chimeOnDone / reduceMotion 一律保留（同步白名单里，数据不丢）。 */
  // 10-23 T-002 步5：正文字号（缺省 md=标准）与减少动效（缺省关）回填
  const _font = (s.fontScale === 'sm' || s.fontScale === 'lg') ? s.fontScale : 'md';
  if(typeof applyFontScale === 'function') applyFontScale(_font);
  /* 10/3 22:55：#sAcct 登录表单已删（她拍板「未登录不裸填账号密码，改成引导去 login.html」），
     预填逻辑一并移除。 */
}

ready(() => {
  populateSettingsForm();
  renderSyncState();

  /* ===== SET-AV-POP-FIX-1（10/29）：头像弹层跟随头像按钮定位 =====
     她 16:1x 报「点了一下头像，结果出来是这样的」（弹层错成整条宽铺开、掉在账号卡下方）。
     🔴 根因：#avatarCard 是 .set-topbar 的兄弟节点、本身 0 宽无定位，而 .av-pop 是
        `position:absolute; left:0; right:0` → 左右参照物变成**整条 .set-topbar**（1132px），
        于是弹层被拉成整条宽、而不是贴着头像。
     🔴 不碰共享层：js/av-picker.js 归 A1，这里只在页面层给弹层坐标。
     ✅ 用法：打开后（av-picker 的 avOpen 把 card.hidden 置 false）下一帧按按钮实测位置算 fixed 坐标；
        窗口缩放/滚动都重算，越界时夹在视口内。窄屏仍走 CSS 的居中卡片形态（≤640 那段不动）。 */
  (function bindAvatarPopPos(){
    var btn  = document.getElementById('acctAvatarBtn');
    var card = document.getElementById('avatarCard');
    if(!btn || !card) return;
    if(btn.__avPopPosBound) return;   /* 元素级幂等：软导航换节点后要重新绑 */
    btn.__avPopPosBound = true;

    function place(){
      if(card.hidden) return;
      var pop = card.querySelector('.av-pop');
      if(!pop) return;
      var r = btn.getBoundingClientRect();
      var W = Math.min(360, window.innerWidth - 32);
      /* 左边缘对齐头像左边（-8 = 让圆按钮的视觉中心对到弹层内边距），越界夹回视口 */
      var left = Math.max(12, Math.min(r.left - 8, window.innerWidth - W - 12));
      pop.style.position = 'fixed';
      pop.style.left = left + 'px';
      pop.style.right = 'auto';
      pop.style.width = W + 'px';
      pop.style.top = (r.bottom + 8) + 'px';
      pop.style.transform = 'none';
      pop.style.maxHeight = Math.max(220, window.innerHeight - r.bottom - 24) + 'px';
      pop.style.overflowY = 'auto';
    }
    /* 两帧：第一帧让 av-picker 的 avOpen 跑完（它会把 card.hidden 置 false），第二帧量 */
    btn.addEventListener('click', function(){
      requestAnimationFrame(function(){ requestAnimationFrame(place); });
    });
    /* 关闭时把内联坐标清掉，别把 fixed 残留在下次（下次打开会重算，但清干净更稳） */
    ['avPopClose','avPopDone'].forEach(function(id){
      var el = document.getElementById(id);
      if(el && !el.__avPopResetBound){
        el.__avPopResetBound = true;
        el.addEventListener('click', function(){
          var pop = card.querySelector('.av-pop');
          if(pop){ pop.style.cssText = ''; }
        });
      }
    });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);

    /* 点外部关闭：验收口径要求「Esc / 点外部 / 完成键都能关」。
       Esc(av-picker.js:220) 与完成键/关闭键已有；点外部原来没有，补在页面层。
       ⚠️ 用 mousedown 且判 closest，避免拖选头像时误关（avatar 网格里按下再抬起算内部）。 */
    if(!document.__setAvPopOutsideBound){
      document.__setAvPopOutsideBound = true;
      document.addEventListener('mousedown', function(e){
        var c = document.getElementById('avatarCard');
        if(!c || c.hidden) return;
        if(e.target.closest('#avatarCard') || e.target.closest('#acctAvatarBtn')) return;
        c.hidden = true;
        var b = document.getElementById('acctAvatarBtn');
        if(b) b.setAttribute('aria-expanded', 'false');
      });
    }
  })();

  // 10/1 晚 · 自动保存（她拍板删「保存全部设置」条）：任一设置项 change → 600ms 防抖 → saveSettings
  // 主题开关有自己的即时 handler，不走这条防抖通道
  const AUTO_SAVE_IDS = ['sName','sExam','sGoal','tOverall','tListening','tReading','tWriting','tSpeaking','sPron','sFlu'];   /* F-4：sChime 已删（S-1），留着它只是空转 */
  let _autoSaveTimer = null;
  const autoSave = () => { clearTimeout(_autoSaveTimer); _autoSaveTimer = setTimeout(saveSettings, 600); };
  /* 🔴 10/4 16:50：原来**只绑 change**。change 只在「值改变且失焦」时触发 ——
     她 16:40 报「设置页改了个寂寞、点不动」，探针 `_tmp_inp` 实锤：逐字输入后
     `DATA.settings.targets` 仍是 no-DATA（没失焦 → change 没跑 → **填的东西没存**）。
     表现就是「我明明填了/点了，一刷新就没」，很容易被当成「点不动」。
     修：**input（每次按键）+ change（失焦）都绑**，防抖 600ms 不变，输入过程本身就有可见反馈。 */
  AUTO_SAVE_IDS.forEach(id => {
    const el = document.getElementById(id); if(!el) return;
    el.addEventListener('input', autoSave);
    el.addEventListener('change', autoSave);
  });
  /* KIMI-THEME-1（10-26）：主题外观三选一。
     🔴 写入三样：localStorage 键 hub_theme_scheme（本机外观偏好，不进 DATA.settings ——
        同步白名单归 A 管，不动共享层）+ documentElement.dataset.scheme（A 的 CSS 按 [data-scheme] 写变量）。
     ⚠️ 不动 #sThemeToggle / #sThemeAuto 一行 —— 深浅（light/dark/auto）与三套外观是两组正交的东西。
     🔴 SET-RE-BRK-1（10/28）：幂等标记必须打**元素上**，原来是 window.__wmSchemeBound ——
        软导航换 <main> 后按钮是全新节点、但 window 上的标记还在 → 永不重绑 →
        她点「主题外观」只有 av-picker 那条全局劫持在跑（下面 bindThemeSeg 同口径修过，这里漏了）。 */
  (function bindSchemeSeg(){
    var _schemeTabs = document.querySelectorAll('.set-scheme-tab[data-scheme]');
    if(!_schemeTabs.length) return;
    var _box = _schemeTabs[0].parentElement;
    if(!_box || _box.__setSchemeBound) return;
    _box.__setSchemeBound = true;
    function paintSchemeTabs(v){
      _schemeTabs.forEach(function(x){
        var on = x.getAttribute('data-scheme') === v;
        x.classList.toggle('on', on);
        x.setAttribute('aria-checked', on ? 'true' : 'false');
      });
    }
    _schemeTabs.forEach(function(b){
      b.addEventListener('click', function(){
        var v = b.getAttribute('data-scheme') || 'ink';
        paintSchemeTabs(v);
        try{ localStorage.setItem('hub_theme_scheme', v); }catch(e){}
        /* 主题属性只由公共 applyScheme 写：ink 删除属性，cool / warm 写属性。
           页面层不再直接 setAttribute，避免 ink 同时存在两套写入口径。 */
        try{ if(typeof applyScheme === 'function') applyScheme(); }catch(e){}
        try{ if(typeof toast === 'function') toast('主题外观已切换'); }catch(e){}
      });
    });
    /* 初始化同时恢复属性所对应的选中态；ink / 非法值统一按缺省 ink。 */
    var _saved = localStorage.getItem('hub_theme_scheme');
    if(_saved !== 'cool' && _saved !== 'warm') _saved = 'ink';
    paintSchemeTabs(_saved);
  })();

  /* ═══ SET-1（10-26）· 身份卡「点用户名就地改名」 ═══
     稿子 design/_样子稿-设置页合并账号-2026-10-26.html：点 .me-name → 变输入框 + 保存/取消；
     Enter 保存、Esc 取消。**保存仍走原来那条路**（#sName 的 input/change → 600ms 防抖 → saveSettings），
     所以这里不新造保存逻辑：切到输入态时把当前值灌进 #sName，改完派发 input，
     再借 AUTO_SAVE_IDS 里已绑的通道落库（零新逻辑）。
     🔴 幂等标记打元素上（软导航换 <main> 后元素是新的，window 级标记会挡住重绑）。 */
  (function bindInlineRename(){
    var row = $('#nameRow'), edit = $('#editRow'), txt = $('#nameTxt');
    var inp = $('#sName'), saveBtn = $('#nameSave'), cancelBtn = $('#nameCancel');
    if(!row || !edit || !txt || !inp) return;
    if(txt.__set1Bound) return;
    txt.__set1Bound = true;

    function openEdit(){
      edit.hidden = false;
      row.hidden = true;
      inp.value = (DATA.settings && DATA.settings.name) || '';
      try{ inp.focus(); inp.select && inp.select(); }catch(e){}
    }
    function closeEdit(){
      edit.hidden = true;
      row.hidden = false;
    }
    function commit(){
      var v = String(inp.value || '').trim();
      if(v.length > 24) v = v.slice(0, 24);
      inp.value = v;
      /* 走既有保存路径：直接调 saveSettings()（与 AUTO_SAVE_IDS 那套防抖落到同一个函数），
         然后把输入框失焦 —— 防抖那支只在 input/change 时才跑，这里显式调更稳，
         也不会因为只派发事件而漏掉 _fieldTs 打戳（云端合并靠它判谁新）。 */
      try{
        if(typeof saveSettings === 'function') saveSettings();
      }catch(e){}
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      if(txt) txt.textContent = v || (DATA.settings && DATA.settings.syncCode) || '未登录';
      closeEdit();
      try{ if(typeof toast === 'function') toast('用户名已保存'); }catch(e){}
    }

    txt.addEventListener('click', openEdit);
    txt.addEventListener('keydown', function(ev){
      if(ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); openEdit(); }
    });
    if(saveBtn) saveBtn.addEventListener('click', commit);
    if(cancelBtn) cancelBtn.addEventListener('click', closeEdit);
    inp.addEventListener('keydown', function(ev){
      if(ev.key === 'Enter'){ ev.preventDefault(); commit(); }
      else if(ev.key === 'Escape'){ ev.preventDefault(); closeEdit(); }
    });
  })();

  /* ═══ SET-2（10-26 · 她 18:2x）· 深色模式三档滑块 ═══
     原「月亮开关（#sThemeToggle）+ 跟随系统（#sThemeAuto）」两处绑定**整块退役** —— 两个元素已在 HTML 里删掉。
     现在一个三档 seg 表达同一件事：日间=light / 夜间=dark / 跟随系统=auto。
     值仍写 DATA.settings.theme（applyTheme 的 auto 分支与 TH-SYS 监听一行没动）。
     🔴 幂等标记打**元素上**（__set2Bound）——软导航换 <main> 后元素是新的，window 级标记会挡住重绑。 */
  (function bindThemeSeg(){
    var tabs = document.querySelectorAll(".set-theme-tab[data-theme-val]");
    if(!tabs.length) return;
    var box = tabs[0].parentElement;
    if(!box || box.__set2Bound) return;
    box.__set2Bound = true;
    function paint(){
      var v = (DATA.settings && DATA.settings.theme) || "light";
      if(v !== "dark" && v !== "auto") v = "light";
      tabs.forEach(function(b){
        var on = b.getAttribute("data-theme-val") === v;
        b.classList.toggle("on", on);
        b.setAttribute("aria-checked", on ? "true" : "false");
      });
    }
    box.addEventListener("click", function(ev){
      var b = ev.target && ev.target.closest ? ev.target.closest(".set-theme-tab[data-theme-val]") : null;
      if(!b) return;
      ev.preventDefault();
      var v = b.getAttribute("data-theme-val");
      if(v !== "light" && v !== "dark" && v !== "auto") return;
      DATA.settings.theme = v;
      applyTheme();
      setSaveSoon();   /* SET-2b：全量落盘走 500ms 防抖，主题本身已即时应用 */
      if(DATA.settings.syncCode) scheduleCloudUpload();
      paint();
      try{ if(typeof toast === "function"){
        toast(v === "auto" ? "已改为跟随系统" : (v === "dark" ? "已切到夜间" : "已切到日间"));
      } }catch(e){}
    });
    paint();                       /* 首屏按 DATA.settings.theme 点亮（auto 高亮「跟随系统」，不再看屏幕深浅） */
    window.__set2PaintTheme = paint;  /* 云端合并/其它入口改了 theme 后可重刷 */
  })();
  /* SET-FONT-1（10-27）：正文字号三档没有绑定——HTML 里三个 .av-tab[data-font] 按钮点了没反应。
     跟上面 bindThemeSeg 同口径：点击 → 即时 applyFontScale → 500ms 防抖落盘。
     幂等标记打元素上（软导航换壳后重绑不撞车）。 */
  (function bindFontSizeSeg(){
    var tabs = document.querySelectorAll('.set-font-tabs [data-font]');
    if(!tabs.length) return;
    var box = tabs[0].parentElement;
    if(!box || box.__setFontSegBound) return;
    box.__setFontSegBound = true;
    function paint(){
      var v = DATA.settings.fontScale;
      if(v !== 'sm' && v !== 'lg') v = 'md';
      tabs.forEach(function(b){
        var on = b.getAttribute('data-font') === v;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      });
    }
    box.addEventListener('click', function(ev){
      var b = ev.target && ev.target.closest ? ev.target.closest('[data-font]') : null;
      if(!b) return;
      ev.preventDefault();
      var v = b.getAttribute('data-font');
      if(v !== 'sm' && v !== 'md' && v !== 'lg') return;
      DATA.settings.fontScale = v;
      /* SET-RE-BRK-1（10/28）：settings.html 内联那份额外绑定已退役，它原先负责写的
         _fieldTs.fontScale（云端合并的「哪个字段更新」依据）挪到这里，语义一字不动。 */
      DATA.settings._fieldTs = DATA.settings._fieldTs || {};
      DATA.settings._fieldTs.fontScale = Date.now();
      if(typeof applyFontScale === 'function') applyFontScale(v);
      setSaveSoon();   /* 防抖落盘，字号本身已即时应用 */
      if(DATA.settings.syncCode && typeof scheduleCloudUpload === 'function') scheduleCloudUpload();
      paint();
      try{ if(typeof toast === 'function') toast(v === 'lg' ? '字号已调大' : (v === 'sm' ? '字号已调小' : '字号已恢复标准')); }catch(e){}
    });
    paint();
  })();

  /* 🔴 S-2（10-25）：下面四行裸绑定**整块删除** —— 她 00:4x「叫你把数据备份页删掉啊」。
     原写法是 $('#exportBtn').addEventListener(...) 等四行，**没有判空**：
     $ = document.querySelector（js/common-shell.js:7），取不到就返回 null →
     删了 HTML 后第 76 行立刻抛 TypeError: Cannot read properties of null，
     **后面 27 处 $('#...') 绑定全部不执行**（保存/回填/字号/主题全废）。
     这不是理论风险 = #resetBtn 那次事故的翻版（settings.html 原有注释记录）。
     ⇒ 四个 id 全没了，绑了也没意义 → 直接删，不是加判空。
     ⚠️ exportData / importData / resetData 三个**函数本体保留不删**（在下面），
        将来想恢复只差补 HTML。 */

  /* 10/3 22:55：登录 / 设密码的表单与按钮已整块删除（她拍板「未登录就显示未登录 + 一个按钮
     引导去专门的登录页」）。authLogin / authRegister / authFinishRegister 函数本身在
     common.js 一字未动，login.html 继续用 —— 这里只是设置页不再调它们。
     被删的绑定：#syncLoginBtn click / #sPass keydown(Enter) / #syncRegisterBtn click。 */
  $('#syncChangeBtn').addEventListener('click', () => {
    const f = $('#syncChangeForm');
    if(f) f.style.display = (f.style.display === 'none' || !f.style.display) ? '' : 'none';
  });
  $('#syncChangeSave').addEventListener('click', async () => {
    const r = await authChangePassword($('#sOldPass') ? $('#sOldPass').value : '', $('#sNewPass') ? $('#sNewPass').value : '');
    if(r.ok){
      const f = $('#syncChangeForm'); if(f) f.style.display = 'none';
      const o = $('#sOldPass'), n = $('#sNewPass');
      if(o) o.value = ''; if(n) n.value = '';
    }
  });
  $('#syncLogoutBtn').addEventListener('click', async () => {
    if(!confirm('退出登录后停止云同步（本机数据保留）。确定退出？')) return;
    await authLogout();
    renderAuthUI();
  });
  // 检查同步状态 / 立即同步到云端 两按钮已删（她 10/1 晚拍板：自动同步足够，syncDiagnose 函数保留备用）
  renderAuthUI();
  /* ACCT-01：绑定「注销账号」入口与二次确认弹层（元素级幂等，软导航重跑本文件不叠加） */
  bindDeleteAccount();

  // 云端合并完成后回填表单：登录/其他设备同步后，让「目标分数/每日目标」等立即可见。
  // 若用户正在表单里输入（焦点在某设置输入框），则不覆盖，避免打断输入。
  document.addEventListener('hub:data-merged', () => {
    const a = document.activeElement;
    if(a && a.tagName === 'INPUT' && /^[ts]/.test(a.id || '')) return;
    populateSettingsForm();
  });
});

function saveSettings(){
  // 只给「真的变了」的字段赋值+打 _fieldTs 时间戳。
  // ⚠️ 旧写法无差别全字段盖 now：新设备上只改个主题/随便存一次，全 0 的 targets（默认值=未填）
  // 也被打上最新时间戳 → 登录合并时「本机较新」压过云端真值 → 目标分换设备同步丢失（之之 9/6 反馈，S2/S5 复现）。
  const now = Date.now();
  DATA.settings._fieldTs = DATA.settings._fieldTs || {};
  const _set = (f, v) => {
    if(JSON.stringify(DATA.settings[f]) !== JSON.stringify(v)){
      DATA.settings[f] = v;
      DATA.settings._fieldTs[f] = now;
    }
  };
  _set('name', $('#sName').value.trim());
  _set('examDate', $('#sExam').value);
  // 一律清空历史多场日程数组：examDate 是唯一有效来源。旧逻辑仅在有值时清，
  // 会漏掉「用户清空日期」——残留的 examDates 会让 nextExamDate() 回退显示已废弃的旧档期（倒计时复活）
  _set('examDates', []);
  _set('dailyGoalHours', parseFloat($('#sGoal').value) || 0);
  /* SET-2（10-26）：主题**不再从控件读**。
     旧写法读 #sThemeAuto / #sThemeToggle 的 checked —— 两个元素已删，恒 null →
     表达式恒走 'light' 分支，等于「随便动一下别的设置就把她的夜间/跟随系统打回日间」。
     现在：theme 由三档 seg 的点击直接写进 DATA.settings.theme（bindThemeSeg），
     这里只做「值合法化兜底」，不覆盖她的选择。 */
  (function(){
    var _t = DATA.settings.theme;
    if(_t !== 'dark' && _t !== 'auto') _t = 'light';
    _set('theme', _t);
  })();
  _set('targets', {
    overall: parseFloat($('#tOverall').value) || 0,
    listening: parseFloat($('#tListening').value) || 0,
    reading: parseFloat($('#tReading').value) || 0,
    writing: parseFloat($('#tWriting').value) || 0,
    speaking: parseFloat($('#tSpeaking').value) || 0,
  });
  // syncCode（云端账号）只由登录流程写入，不再随「保存设置」表单乱写——密码体系下账号=登录态的一部分
  // 自动同步默认开启；退出登录/注销会关掉它，保存设置不得静默恢复（否则用户已登出仍反复提示同步）。
  if(DATA.settings.autoSync == null) _set('autoSync', true);
  // 9/20 恢复：固定发音分 / 流利度分（0–9）由用户自填，空=不计入总分。字段一直在云同步列表里（换设备会带回）。
  // ⚠️ 三条铁律：① 输入框缺失时**绝不写 null**（会静默清掉已存值）；② 空串 → null（不填=不计入）；
  // ③ 0 是合法值必须落库（禁用 `parseFloat(x)||null`——会把 0 吞成没填）。
  const _band = (sel) => {
    const el = $(sel); if(!el) return undefined;          // 框不在：不动原值
    const v = String(el.value).trim(); if(v === '') return null;
    const x = parseFloat(v); return isNaN(x) ? null : x;
  };
  const _pron = _band('#sPron'); if(_pron !== undefined) _set('pronunciationScore', _pron);
  const _flu = _band('#sFlu');   if(_flu  !== undefined) _set('fluencyScore', _flu);
  /* F-4（10-25）：这里原来还有 3 行 `if($('#sChime'/'#sAdhd'/'#sReduceMotion')) _set(...)`，
     三个控件都已分别被 S-1 / S-1b 删掉（settings.html 实测 0 处）→ 纯空转，已清。
     ⚠️ 字段 chimeOnDone / reduceMotion **一律保留**在 common-sync.js 的
     SYNC_SETTINGS_FIELDS 白名单里，数据一条不丢。
     ⚠️ 历史教训留档：这几行原先是**裸读**（$('#sChime').checked），元素一没就抛 TypeError
     中断整个 saveSettings →「设置保存了但后面几项没落库」；S-1 当时先改成判空，本批才彻底清。 */
  hubSave(); applyTheme();
  if(DATA.settings.syncCode) scheduleCloudUpload();   // 已登录则立即同步（含发音分等）到云端
  toast(DATA.settings.syncCode ? '设置已保存（已同步云端）' : '设置已保存');   // 未登录不谎报「已同步」
}

/* ===== design/80 安装到桌面（四态渲染，只放设置页） =====
   10/1 晚整卡已删（她拍板）：renderPwaCard/bindPwaCard 连同 #pwaCard 一起退役，
   安装入口保留在首页底部轻量条「📦 安装到桌面」。 */

/* AI Key 设置模块已下线（她 10/1 拍板：商业化后 AI 一律走站内通道，用户不接触 Key）。
   saveRelay/testAIConnection/setAiStatus/setAiLoading 已删；存量 DATA.settings.relayToken
   字段保留原地（callRelay 的 auto 逻辑继续认它，本机已存 Key 的设备零迁移）。 */

/* 讯飞语音配置已移除（录音 / 转写功能已下线，发音分改由设置里的固定分提供） */


/* ===== 10/1 账号 + 密码 认证UI（10/21 起账号只认邮箱） =====
   服务端 /api/auth（email_register/login/change/email_reset/logout），session token 由 common.js 管理。
   10/3 22:55：未登录态不再裸填表单 —— 改成「未登录 + 说明 + 一个去 login.html 的引导键」
   （DOM #syncLoginForm 整块删除，换成 #syncGuestBox；改密/退出仍留本页）。
   10/21：手机号/用户名通道前后端全删，登录注册只在 login.html 完成，本页只管改密与退出。
   恢复码机制已整套下线（她 10/1 拍板）。*/
function renderAuthUI(){
  const loggedIn = !!(DATA.settings.syncCode && typeof authToken === 'function' && authToken());
  const ub = $('#syncUserBox'), gb = $('#syncGuestBox');   // ← #syncLoginForm 已删
  if(ub) ub.style.display = loggedIn ? '' : 'none';
  if(gb) gb.hidden = loggedIn;
  const el = $('#syncUserAcct');
  /* 10/5 她 14:29：「用户名不是显示已登录这个是账号吗？用户名可以用我填写的用户名」
     → 顶栏大字改显示昵称（settings.name，即「个人设置」里填的 Camille）；
       没填昵称时才退回账号（syncCode），避免顶部空白。 */
  if(el) el.textContent = loggedIn ? ((DATA.settings.name || '').trim() || (DATA.settings.syncCode || '')) : '未登录';
  const st = $('#syncState');
  if(st && !loggedIn) st.textContent = '数据只存在这台设备';
  /* SET-1（10-26）：身份卡上的用户名 span 也一起刷（就地改名那套的显示位）。
     口径与上面 syncUserAcct 完全一致：有昵称显示昵称，否则退回账号，未登录显示「未登录」。 */
  const nt = $('#nameTxt');
  if(nt) nt.textContent = loggedIn ? ((DATA.settings.name || '').trim() || (DATA.settings.syncCode || '')) : '未登录';
  /* ACCT-01：登录态变化时同步「注销账号」入口的可用状态 */
  paintDeleteAcctEntry();
}

/* ═══ ACCT-01（12-15）· 账号自助注销 ═══
   后端 functions/api/auth.js 的 delete_account：登录态 + 二次验证（当前密码或 6 位邮箱验证码）。
   界面分两层：
     · settings.html 只留一颗红色「注销账号」按钮（#deleteAcctBtn）；
     · 二次确认弹层（#deleteAcctPop）—— 内含注销影响说明、密码/邮箱验证码校验与「确定注销」。
   🔴 绝不自动调用删除：只有用户主动点「确定注销」且验证字段合法时才 POST。
   🔴 幂等标记打元素上（软导航会 window.eval 重跑本文件，换的是新节点；window 级标记会挡住重绑）。 */
function acctDeleteLoggedIn(){
  return !!(DATA && DATA.settings && DATA.settings.syncCode &&
    typeof authToken === 'function' && authToken());
}

function paintDeleteAcctEntry(){
  const btn = $('#deleteAcctBtn'), hint = $('#deleteAcctHint');
  if(!btn) return;
  const on = acctDeleteLoggedIn();
  btn.disabled = !on;
  btn.setAttribute('aria-disabled', on ? 'false' : 'true');
  if(hint){
    hint.hidden = on;
    hint.textContent = on ? '' : '登录后才能注销账号。';
  }
}

function bindDeleteAccount(){
  const trigger = $('#deleteAcctBtn');
  const pop = $('#deleteAcctPop'), back = $('#deleteAcctBackdrop');
  if(!trigger || !pop || !back) return;
  paintDeleteAcctEntry();
  if(trigger.__acctDelBound) return;
  trigger.__acctDelBound = true;

  const pass = $('#deleteAcctPass'), code = $('#deleteAcctCode');
  const send = $('#deleteAcctSendCode'), go = $('#deleteAcctGo');
  const cancel = $('#deleteAcctCancel'), err = $('#deleteAcctErr');
  const closeBtn = $('#deleteAcctClose'), emailEl = $('#deleteAcctEmail');
  let mode = 'password';
  let busy = false;
  let cdTimer = null;
  let cd = 0;

  function setErr(t){ if(err) err.textContent = t || ''; }
  function refreshGo(){
    const v = mode === 'password'
      ? (pass ? String(pass.value || '') : '')
      : (code ? String(code.value || '').trim() : '');
    const ok = mode === 'password' ? v.length > 0 : /^\d{6}$/.test(v);
    if(go){
      go.disabled = busy || !ok;
      go.textContent = busy ? '正在注销…' : '确定注销';
    }
  }
  function setMode(m){
    mode = m === 'code' ? 'code' : 'password';
    pop.querySelectorAll('[data-del-mode]').forEach(function(b){
      const on = b.getAttribute('data-del-mode') === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    pop.querySelectorAll('[data-del-pane]').forEach(function(p){
      p.hidden = p.getAttribute('data-del-pane') !== mode;
    });
    setErr('');
    refreshGo();
    try{ (mode === 'password' ? pass : code).focus(); }catch(e){}
  }
  function open(){
    paintDeleteAcctEntry();
    if(!acctDeleteLoggedIn()){
      try{ if(typeof toast === 'function') toast('请先登录后再注销账号'); }catch(e){}
      return;
    }
    if(emailEl) emailEl.textContent = (DATA.settings && DATA.settings.syncCode) || '当前账号';
    if(pass) pass.value = '';
    if(code) code.value = '';
    busy = false;
    setMode('password');
    refreshGo();
    back.hidden = false;
    pop.hidden = false;
    /* 默认聚焦「取消」—— 误触 Enter 不会直接注销 */
    try{ if(cancel && cancel.focus) cancel.focus(); }catch(e){}
  }
  function close(){
    if(busy) return;
    back.hidden = true;
    pop.hidden = true;
    setErr('');
    if(cdTimer){ clearTimeout(cdTimer); cdTimer = null; cd = 0; }
    if(send){ send.disabled = false; send.textContent = '获取验证码'; }
  }
  function tick(){
    if(!send) return;
    if(cd > 0){
      send.disabled = true;
      send.textContent = cd + ' 秒后重发';
      cd--;
      cdTimer = setTimeout(tick, 1000);
    }else{
      cdTimer = null;
      send.disabled = false;
      send.textContent = '获取验证码';
    }
  }
  function sendCode(){
    if(busy || !send || send.disabled) return;
    const email = String((DATA.settings && DATA.settings.syncCode) || '').trim().toLowerCase();
    if(!email){ setErr('当前账号缺少邮箱，请重新登录后再试'); return; }
    send.disabled = true;
    send.textContent = '发送中…';
    setErr('');
    authApiPost({ action: 'email_code', email: email }).then(function(){
      setErr('验证码已发送，请到邮箱查收（10 分钟内有效）');
      cd = 60;
      tick();
    }).catch(function(e){
      setErr((e && e.message) || '验证码发送失败，请稍后再试');
      send.disabled = false;
      send.textContent = '获取验证码';
    });
  }
  function finishDeleted(j){
    /* 1) 先让本地登录态失效：任何云同步轮询/上传立即无 token 可用 */
    try{ if(typeof setAuthToken === 'function') setAuthToken(''); }catch(e){}
    try{ if(typeof vipFlagClear === 'function') vipFlagClear(); }catch(e){}
    /* 2) 只清「账号标识 / 登录态」这类显示字段，**绝不强行清本机学习数据**。
          后端已删云端；本机 sessions/words/scores 等是用户自己的记录，误删不可恢复。
          如需连本机一起清空，由用户自行清除本浏览器中本站的数据（页面不再代替用户删除）。 */
    try{
      DATA.settings = DATA.settings || {};
      /* ACCT-02：必须连 relayToken（AI Key）一起清空 —— hubSave 会调 saveCredsMirror，
         把 syncCode / relayToken 原样写回 localStorage 主 blob 与隔离凭证键；
         只清 syncCode 会让 Key 跟着主 blob 留在本机，注销后仍可被 callRelay 读走。 */
      DATA.settings.syncCode = '';
      DATA.settings.relayToken = '';
      DATA.settings.autoSync = false;
      /* 身份字段的云端合并时间戳一并作废，避免下次合并又把这些字段判成「本机较新」带回来 */
      try{
        if(DATA.settings._fieldTs){
          delete DATA.settings._fieldTs.syncCode;
          delete DATA.settings._fieldTs.relayToken;
        }
      }catch(e){}
    }catch(e){}
    /* 3) 落盘：只把账号字段写回，学习数据一条不少 */
    try{ if(typeof hubSave === 'function') hubSave(); }catch(e){}
    /* 4) 再删一次 token / 凭证镜像兜底（setAuthToken 缺失或 hubSave 抛错时也不留账号态） */
    try{
      if(typeof AUTH_TOKEN_KEY === 'string') localStorage.removeItem(AUTH_TOKEN_KEY);
      else localStorage.removeItem('hub_auth_token');
      if(typeof CREDS_KEY === 'string') localStorage.removeItem(CREDS_KEY);
      else localStorage.removeItem('ielts_hub_credentials_v1');
    }catch(e){}
    try{ if(typeof renderAuthUI === 'function') renderAuthUI(); }catch(e){}
    try{ if(typeof renderSyncState === 'function') renderSyncState(); }catch(e){}
    try{
      if(typeof toast === 'function'){
        /* 后端成功 msg 会提示「本地数据也请一并清除」，但本页刻意保留本机学习记录 → 用自己的口径，避免自相矛盾 */
        toast((j && Number(j.failed) > 0)
          ? ((j && j.msg) || '账号已注销，但部分历史记录清理失败，可稍后重试')
          : '账号已注销，已退出登录；本机学习记录仍保留');
      }
    }catch(e){}
    setTimeout(function(){ location.replace('home.html'); }, 900);
  }
  function doDelete(){
    if(busy) return;
    /* 🔴 token 用 localStorage.hub_auth_token，按接口口径走 X-Session 头（不把 token 塞进 body）。
       authApiPost 不带 X-Session，这里单独 POST；错误对象形态与 authApiPost 保持一致（message/code/status）。 */
    const token = (function(){ try{ return localStorage.getItem('hub_auth_token') || ''; }catch(e){ return ''; } })();
    const payload = { action: 'delete_account' };
    if(mode === 'password'){
      const p = pass ? String(pass.value || '') : '';
      if(!p){ setErr('请输入当前登录密码'); refreshGo(); return; }
      payload.password = p;
    }else{
      const c = code ? String(code.value || '').trim() : '';
      if(!/^\d{6}$/.test(c)){ setErr('请输入 6 位邮箱验证码'); refreshGo(); return; }
      payload.code = c;
    }
    busy = true;
    refreshGo();
    setErr('正在注销，请稍候…');
    fetch('api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session': token },
      body: JSON.stringify(payload)
    }).then(function(res){
      return res.json().catch(function(){ return null; }).then(function(j){
        if(!res.ok || !j || !j.ok){
          const e = new Error((j && j.msg) || ('注销失败（HTTP ' + res.status + '）'));
          e.code = (j && j.error) || 'DELETE_FAIL';
          e.status = res.status;
          throw e;
        }
        return j;
      });
    }).then(function(j){
      busy = false;
      /* 成功：立刻收起弹层，再清本地账号态并回首页（不自动调用，本函数只由确认键触发） */
      back.hidden = true;
      pop.hidden = true;
      finishDeleted(j);
    }).catch(function(e){
      busy = false;
      if(e && e.code === 'unauthorized'){
        setErr('登录已过期，请重新登录后再试');
        try{ if(typeof setAuthToken === 'function') setAuthToken(''); }catch(_){}
        try{ if(typeof renderAuthUI === 'function') renderAuthUI(); }catch(_){}
        setTimeout(function(){ try{ close(); }catch(_){} }, 1200);
      }else{
        setErr(((e && e.message) || '注销失败，请稍后再试') +
          (e && e.code ? '（' + e.code + '）' : ''));
      }
      refreshGo();
    });
  }

  trigger.addEventListener('click', open);
  if(cancel) cancel.addEventListener('click', close);
  if(closeBtn) closeBtn.addEventListener('click', close);
  back.addEventListener('click', close);
  if(go) go.addEventListener('click', doDelete);
  if(send) send.addEventListener('click', sendCode);
  pop.querySelectorAll('[data-del-mode]').forEach(function(b){
    b.addEventListener('click', function(){ setMode(b.getAttribute('data-del-mode')); });
  });
  if(pass){
    pass.addEventListener('input', refreshGo);
    pass.addEventListener('keydown', function(e){ if(e.key === 'Enter'){ e.preventDefault(); doDelete(); } });
  }
  if(code){
    code.addEventListener('input', refreshGo);
    code.addEventListener('keydown', function(e){ if(e.key === 'Enter'){ e.preventDefault(); doDelete(); } });
  }

  /* Esc = 取消。全局只绑一次；具体关闭动作指向当前页面的 close（软导航重绑时更新）。 */
  window.__acctDeleteClose = close;
  if(!window.__acctDeleteEscBound){
    window.__acctDeleteEscBound = true;
    document.addEventListener('keydown', function(e){
      if(e.key !== 'Escape') return;
      const p = document.getElementById('deleteAcctPop');
      if(!p || p.hidden) return;
      if(typeof window.__acctDeleteClose === 'function') window.__acctDeleteClose();
    });
  }
}

function exportData(){
  const blob = new Blob([JSON.stringify(DATA, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ielts_hub_backup_' + todayKey() + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);   // 下载启动后回收 blob URL
  toast('已导出备份');
}

function importData(file){
  const r = new FileReader();
  r.onload = () => { try{
    const obj = JSON.parse(r.result);
    // Bug14：校验根对象，缺失数组字段用默认值补齐，避免导入后字段丢失/崩溃
    if(!obj || typeof obj !== 'object' || Array.isArray(obj)){ toast('文件格式错误（根必须是对象）'); return; }
    // 智能合并导入（v20260823w）：只把「本地没有的内容」补进来，本地已有的（更新/更多）绝不覆盖。
    //   - 数组字段：备份中本地不存在的元素才追加（有 id 的按 id 去重，无 id 的按序列化去重）
    //   - settings：本地已非空的值优先，备份只补本地为空的字段
    //   - 其他顶层字段：本地有则用本地，本地无才取备份
    //   - 口语 speaking：走 mergeSpeakingKeepAnswers（官方题基准 + 回填答案，不新增非官方题）
    const ARRAY_FIELDS = ['sessions','notes','meds','words','plans','corpus','scores','errorbook',
      'energy','checkins','writing','writingScores','speakingStories','mockRecords','longSent','dictationSources','dictationLogs'];
    const result = {};
    // 1) 顶层标量/对象字段：本地优先，本地无才取备份
    for(const k of Object.keys(DATA)){
      if(ARRAY_FIELDS.includes(k)) continue;          // 数组单独处理
      if(k === 'settings') continue;                  // settings 单独处理
      result[k] = (DATA[k] !== undefined && DATA[k] !== null && !(Array.isArray(DATA[k]) && DATA[k].length === 0))
        ? DATA[k] : (obj[k] !== undefined ? obj[k] : DATA[k]);
    }
    // 2) 数组字段：本地为基准，补入备份中本地没有的元素
    for(const f of ARRAY_FIELDS){
      const localArr = Array.isArray(DATA[f]) ? DATA[f] : [];
      const bakArr = Array.isArray(obj[f]) ? obj[f] : [];
      const merged = localArr.slice();
      if(bakArr.length){
        // 去重键：有 id 字段用 id，否则用序列化
        const seen = new Set(localArr.map(it => (it && it.id != null) ? String(it.id) : JSON.stringify(it)));
        for(const it of bakArr){
          const key = (it && it.id != null) ? String(it.id) : JSON.stringify(it);
          if(!seen.has(key)){ merged.push(it); seen.add(key); }
        }
      }
      result[f] = merged;
    }
    // 3) settings：本地已非空优先，备份只补缺
    result.settings = Object.assign({}, obj.settings || {}, DATA.settings || {});
    DATA = result;
    // 4) 口语：官方题基准 + 回填答案（本地 + 备份双向），不新增非官方题
    if(typeof mergeSpeakingKeepAnswers === 'function'){
      DATA.speaking = mergeSpeakingKeepAnswers(DATA.speaking);
      DATA.speakingVersion = SPEAKING_BANK_VERSION;
    }
    hubSave(); location.reload();
  }catch(e){
    const box = document.getElementById('importErr');
    if(box) box.innerHTML = '<div class="ui-err-card">'
      + '<span class="ui-err-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.3v.2"/></svg></span>'
      + '<div class="ui-err-body"><h4 class="ui-err-title">导入失败</h4><ul class="ui-err-list"><li>文件不是有效的 JSON 备份</li><li>请确认是从本站点「导出 JSON」得到的文件</li></ul></div>'
      + '<button class="ui-err-close" type="button" aria-label="关闭" onclick="this.closest(\'.ui-err-box\').innerHTML=\'\'">×</button>'
      + '</div>';
    toast('文件格式错误');
  } };
  r.readAsText(file);
}

function resetData(){
  if(confirm('⚠️ 确定清空所有数据？此操作不可恢复，请先导出备份。')){
    // Bug13：初始化全部顶层数组，避免清空后字段丢失导致页面报错
    const settings = DATA.settings;
    DATA = {
      sessions:[], notes:[], meds:[], words:[], plans:[], corpus:[], scores:[],
      errorbook:[], energy:[], checkins:[], speaking:[], speakingStories:[],
      writing:[], writingScores:[], mockRecords:[],
      settings,
      // 墓碑必须保留：① data.js 写作模板迁移靠 deletedIds 识别「用户手动删过的模板」，丢了会把已删模板全部复活；
      // ② 多设备合并时靠墓碑过滤已删内容
      deletedIds: DATA.deletedIds || [],
      deletedWrongKeys: DATA.deletedWrongKeys || []
    };
    clearActive();   // 清计时恢复锚点：sessions 已空，timer.js 的「已结算」防护拦不住，会按本地锚点把旧计时复活
    hubSave();
    toast('已清空数据');
    // 已登录：必须抢在 30s 自动 cloudDownload 轮询之前，把「空数据+墓碑」强制推上云端（不等 60s 防抖），
    // 否则本机清空后云端仍是旧数据，下次拉取会被整份合并回来——清空等于白清。
    const reload = () => setTimeout(() => location.reload(), 500);
    if(settings.syncCode && typeof cloudUpload === 'function'){
      // ⭐ 9/30 noLock：清数据是「刻意要用空数据覆盖云端」，必须跳过乐观锁。
      //     不跳的话会因为 baseTs 陈旧而拿到 409 → 自动 cloudDownload 合并 → 刚清空的数据被云端整份复活。
      /* 🔴 SYNC-FIX-1：这条是「显式清空」，必须越过官方内容就绪闸（allowMissingOfficial）。
         理由：清空的语义就是要把云端也清成空；若被闸挡住，云端旧数据会在下次 30s 轮询整份合并
         回来，她刚清空的记录原地复活（数据丢失级的反向事故）。 */
      Promise.resolve(cloudUpload(false, true, { noLock: true, allowMissingOfficial: true })).then(ok => {
        if(ok === false){
          // 上传失败（断网等）：本地已清但云端仍是旧数据。记补传标记，下次启动 initCloudSync 强制补传，
          // 避免云端旧数据抢先合并回来复活。
          try{ localStorage.setItem('hub_reset_pending', '1'); }catch(e){}
          toast('本地已清空，但云端同步失败，已记待补传');
        }
        reload();
      });
    } else {
      reload();
    }
  }
}
