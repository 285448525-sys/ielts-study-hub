/* ielts-hub Service Worker — 2026-09-20 重写（预缓存核心壳 + 分级缓存，弱网/离线可打开）
   历史脉络（勿删注释，防后人再走弯路）：
   - 8/30 旧版「network-first + 回退缓存」在农村弱网回退旧 JS/CSS →「改了不生效」顽疾；
   - 9/4 改为「全网络直通 + 主动注销」——治了顽疾但离线完全不可用；
   - 现版：HTML network-first（保部署后先拿新 HTML）+ 静态资源 stale-while-revalidate
     （缓存键一律去 ?v= 的 pathname，不受手工版本号影响）+ 核心壳预缓存（离线首开可用）。
     版本一致性兜底 = 页面侧 navDeployProbe / navSelfHealReload 自愈机制（common.js，禁删）。
     离线态（design/79）由 common.js 的 online/offline 监听在页面侧驱动（状态灯 + 自愈离线闸），
     SW 不参与离线态的判定与渲染，缓存策略本文件零改动。
     本文件 activate 时发的 `SW_UPDATED` 消费端也在 common.js（maybeShowSwUpdatePrompt，
     design/78）：页面收到后只弹提示条，**是否刷新由用户点击决定，SW 侧绝不自动 reload**。 */
const CACHE = 'ielts-hub-v1035'; // 12-21 v1030 = 单词页词库商城视图补回桌面左右留白（不再贴侧栏/视口边）； 12-21 v1029 = 口语页视觉对齐：工具栏 44px、题库 20px 圆角、青柠主按钮、记录空态/素材/模考头图统一； 12-21 v1028 = 写作页视觉对齐：工具栏 44px、列表 20px 圆角、青柠主按钮、空态与记录卡统一； 12-21 v1027 = 内页首页视觉对齐落地页：更大 Hero 与问候、图标化指标卡、舒展任务卡与模块、开工三步/完成度/快速入口统一圆角与按钮；三套主题与深色同步； 12-21 v1026 = 落地页二轮精修：适用人群条、FAQ 首条展开、滚动微动效、320 字标留白； 12-21 v1025 = 落地页官网级升级：十区完整首页、英文品牌大标、组合式产品首屏、四步闭环演示、五个产品模块、学习成果、FAQ 与完整页脚；三套主题配色与考场态未动； 12-21 v1024 = 恢复原来三套主题配色（青墨/冷色/暖灰原值，旧青色硬编码仍走主题 token）；注销页收成单颗红色按钮+弹窗内说明/验证/确定注销；借鉴参考站微调卡片悬停与键盘焦点环； 12-21 v1023 = 主题 token 收口与旧青色清理； 12-21 v1022 = 回顾页主题色统一； 12-21 v1021 = 口语模块五栏目外边距统一； 12-21 v1020 = 窄桌面顶栏横滚条左右渐隐，避免半截标签硬切； 12-21 v1019 = 全站截图复查修复：bank 侧栏激活图标白底白字、深色下实底主色控件/链接/按钮文字统一走 --on-bright-primary（404/首页/口语/组页/单词/写作/设置等）、素材工作台顶栏与侧栏对齐松石玻璃壳、首页快捷入口箭头提亮； 12-21 v1018 = 第二轮冗余清理：删 12 个全站未用 CSS token、--mod-soft 死赋值、被新顶栏层完全覆盖的旧顶栏规则、材质页残留 --mat-danger； 12-21 v1017 = 顶栏视觉升级：松石玻璃导航条（品牌徽章+HUB标、玻璃托槽药丸页签、渐变环头像、玻璃搜索/铃铛、青柠底线）； 12-21 v1016 = 冗余代码清理：删死脚本 corpus-tabs.js、home.min.css 副本（改直引 home.css）、死函数/未用 CSS 变量/空规则与重复块、未用写作图； 12-21 v1015 = 首页指标卡修复：窄桌面（861–1279 宽）改 2×2、副文案可换行不再省略号截断（常错词 3 位数也能看全）、进度条底对齐； 12-21 v1014 = 单词页桌面布局修复（学习页单列 + hero 不被压缩 + 统计卡自然高度不再把筛选条挤出卡片）； 12-21 v1013 = admin 页 UI 整体优化（顶栏/页签/KPI/表格/表单/权限矩阵/反馈/登录门/窄屏/深浅三外观 + 趋势图响应式）； 12-21 v1012 = 遗留修复：回顾页筛选/看全部命中区与 320 排布、目标未设不再显示已达标、窄桌面顶栏滚轮可达、review 清 :root 覆盖； 12-21 v1011 = 第1批：common.min.css/common-theme.css 改为 scripts/build-css.cjs 生成（补间距/字号/圆角刻度 token，清 4 页重复 :root 覆盖）后刷新离线缓存； 12-21 v1010 = 验收修复：顶栏窄屏不再挤出「更多」/铃铛/头像、素材页顶栏与步骤条、计划页点击区、单词页样式升版后刷新离线缓存； 12-21 v1009 = 任务2统一首屏主题启动与公共变量层，回顾/素材/独立页移除私有色板，新增 theme-boot 与 common-theme 后刷新离线缓存； 12-21 v1008 = 落地页修复：口语/回顾截图不再被裁切（按原比例展示）、真题词库卡挪到机考旁重排 bento、四张截图按当前站内界面重截（计划页换成改版后的今天视图）并统一 ?v=933、hero「89」浮卡不再压住截图顶栏； 12-21 v1007 = 第七轮复查：设置页头像按钮补无障碍名称、落地页 320 宽顶部条不折行； 12-21 v1006 = 第六轮 PINE & LIME 视觉升级：全新落地页（含深色）、首页深松石 hero、全站视觉层（按钮/卡片/标签/侧栏）； 12-21 v1005 = 合并远端后第五轮：空态按钮 44px、bank 整套/筛选 tab 点击区、机经记录深色空态对比度、计划周切换/路线关闭/诊断跳过按钮 44px 后刷新离线缓存； 12-21 v1004 = 深色主题对比度、17 个次要页可访问性、点击区 44px、折叠视图（--expand）检查修复； 12-17 v1003 = 修 js/qrcode.js 尾部截断的 UMD 残片（window.qrcode 未定义 → 原生扫码二维码生成失败）； 12-16 v1002 = 新增微信 Native 自动扫码：本地二维码库、下单/回调路由与状态轮询后刷新离线缓存； 12-16 v1001 = 修 history/rec-all 脏数据 NaN、登录页加载 common-sync、SW 根路径离线兜底、补教师/材料等预缓存后刷新离线缓存； // 12-16 v1000 = 修写作草稿覆盖/交卷计时按钮/评分解锁、支付 submitted 取消入口、口语草稿离页落盘后刷新离线缓存； // 12-16 v999 = 模考倒计时切回前台补算与 current tick 修正后刷新离线缓存； // 12-15 v998 = 修反馈附件 TTL、后台账号转义、AI 上游配置校验与模考倒计时后台漂移后刷新离线缓存； // 12-15 v997 = 修公共 JS 版本串、KV 限流与 AI 任务牌签名、同步/合并边界后刷新离线缓存； // 12-15 v996 = 修回顾页整卷记录分类； // 12-15 v995 = 修 AI 讲解 HTML 注入与计时提示分钟； // 12-15 v994 = 修关页上传 token 进 body、退出登录残留 AI Key/角色缓存； // 12-15 v993 = 再修回顾页脏数据白屏与倒计时/历史筛选； // 12-15 v992 = 修复后台存储型 XSS、订单状态边界、看板漏新单、beacon token 泄漏后刷新离线缓存； // 12-15 v991 = 商业化整改（订单/注销/埋点/同步节流/CORS）后刷新离线缓存； // 12-14 v990 = 删除服药功能，清理页面/脚本/样式与预缓存清单； // 12-14 v989 = 单词模块交互与设置显示修复后刷新离线缓存； // 12-10 v988 = 全站 21 页样式壳从 common.css 换成压缩副本 common.min.css（离线预缓存清单同步换源），引用串统一升 20261210a； // 12-06 v987 = 体验细节修复（落地页 hero 数字与权益表列宽、顶栏搜索与铃铛、首页 0 词、词库商城、口语筛选框）；历史版本注记沉 memories/ielts-study-hub/archive/sw_历史注记_2026-12-10.md
/* 核心壳预缓存清单（Node 脚本枚举目录生成，2026-09-20；与 14 页实际引用核对无遗漏）。
   不含 js/vendor/xlsx.full.min.js（861KB 体积大 → 走运行时 SWR 缓存）。 */
  /* SW-INSTALL-SLIM-1（11-04 夜，领头牛终裁 47 条/2504KB 版）：install 只装 47 条，按「掉了最疼」排序——
     core js 9 → common.css → sfx 12 → 25 个 html 放尾（network-first 被 abort 损失最小）。
     配套：6 条一波分波下发 + 单条超时 min(20s,剩余deadline) + 全局 30s deadline；idle 补装 92 条属第二批（A1）。
     红线：html 一条不许摘——fetch 处 isKnownPage 查本数组判「登记过的真页面」，摘了离线 503 退化成冒充首页。 */
const PRECORE = [
  '/js/common.js',
  '/js/common-shell.js',
  '/js/common-pwa.js',
  '/js/theme-boot.js',
  '/js/data.js',
  '/js/data-static.js',
  '/js/common-merge.js',
  '/js/common-sync.js',
  '/js/common-ai.js',
  '/js/common-cloud.js',
  // —— 9 条 core js（common*/data* 家族 0.61MB）：任何页面开机都要 ——
  '/css/common.min.css',  // 12-10 v988 全站样式壳改用压缩副本（136KB，源 common.css 保留可维护）
  '/css/common-theme.css',
  '/sfx/bubble/8.wav',
  '/sfx/bubble/1.wav',
  '/sfx/bubble/6.wav',
  '/sfx/bubble/4.wav',
  '/sfx/bubble/3.wav',
  '/sfx/bubble/2.wav',
  '/sfx/bubble/5.wav',
  '/sfx/bubble/enter.mp3',
  '/sfx/bubble/7.wav',
  '/sfx/correct.mp3',
  '/sfx/keys/default.mp3',
  '/sfx/error.mp3',
  // —— sfx 12（bubble 9 + default/correct/error）：原 138 条并发时排 76+ 位被淘汰，听写首键无声 ——
  '/speaking.html',
  '/bank.html',
  '/practice.html',
  '/admin.html',
  '/writing.html',
  '/settings.html',
  '/plans.html',
  '/materials.html',
  '/login.html',
  '/timer.html',
  '/corpus.html',
  '/index.html',
  '/404.html',
  '/vip.html',
  '/beginner.html',
  '/home.html',
  '/legal.html',
  '/review.html',
  '/pay.html',
  '/study.html',
  '/plans-hub.html',
  '/help.html',
  '/me.html',
  '/errorbook.html',
  '/announce.html',
  '/teacher.html',
  // —— 26 个 html（1.16MB）放尾；isKnownPage 依赖本数组，一条不许少 ——
];

/* HTML 导航 network-first 的网络超时（弱网 4s 拿不到就回退缓存，绝不让用户干等白屏） */
/* 10/8 晚 4s→10s：她的网络到 pages.dev 经常 >4s，此前每次加载都在 4s 处放弃回落旧缓存，
   = 她永远拿不到新版 HTML 的第二把锁（第一把 = install 挂起，已修）。race 首个成功即返回，
   快网络不受影响；只有慢网络时多等几秒换来「必然拿到新版」。 */
const NAV_TIMEOUT_MS = 10000;

let _swIsUpdate = false;   // 10/8 晚：install 时记录本次是「更新」还是「首次安装」，activate 只在更新时迁移旧页面
// 10-24 W-1（A3 报的真 bug「ready is not defined」，全文见 交接/方案/ready未定义根因与修复-2026-10-24.md）：
// install 里 PRECORE 预缓存的 Promise 存到模块级，activate 先 await 它再删旧缓存。
// 病根：原来 activate 一进门就 caches.delete 掉所有非当前版本缓存，而新缓存可能还没落盘完
//   → 窗口期内页面请求 /js/common-shell.js?v=xxx：缓存里没有、网络又一抖 → 拿到 503 的 JS。
//   浏览器把 503 的 script 当执行成功 → window.ready 从未定义 → 25 个页面脚本集体罁绎。
// 线上实证：vip.html 40 轮 1 次异常（typeof ready=undefined、价格卡 0 张）。
// 不动单条超时钳位（10/8 晚修 install 挂起的，动了回归）；不动 skipWaiting 位置。

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    _swIsUpdate = !!self.registration.active;   // 已有 active SW = 本次是版本更替；无 = 首次安装
    const cache = await caches.open(CACHE);
    // 逐条预缓存且单条失败不炸整体（cache:'reload' 绕过 HTTP 缓存拿部署源最新）：
    // 某一条 404/弱网失败只丢那一条的离线可用，不能让整个 install 失败导致 SW 永远装不上
    // ⚠️ 10/8 晚致命修复：慢网络下单条 fetch 可能无限挂起（不报错不返回）→ await 永远不结束
    //    → skipWaiting 永远不执行 → 新版本永远不接管 → 用户无论怎么刷新都卡旧版（她 10/8 晚实锤，
    //    无痕窗口正常+正常窗口卡旧版=唯一能解释的机制）。每条加 10s 硬超时。
    const fetchPrecache = async (u, timeoutMs) => {
      try{
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), timeoutMs || 20000);
        const res = await fetch(u, { cache: 'reload', signal: ctl.signal });
        clearTimeout(timer);
        if(res && res.ok){ await cache.put(u, res); }
      }catch(_){ /* 单条失败/超时静默：只丢该条的离线可用 */ }
    };
    // SW-INSTALL-SLIM-1（11-04 夜定稿，领头牛裁定=三方案合并）：6 条一波分波下发——原 138 条 Promise.all
    // 并发时每条的 10s 定时器同时起跑，排队时间全算进自己的超时窗口，sfx 排 76+ 位 fetch 还没开始 timer
    // 已数完（实测装成 0~2/17 随机态、听写首键无声）。分波后排队病自愈，单条超时恢复 20s 弱网保护：
    // （原写「30KB/s 下波2 10s 会整波 abort」——30KB/s 源自流体模型推算，已被 B1 实测长尾 2.58/2.64
    //  否掉：均分模型预测 2.89、流体模型预测 1.00，现实贴近均分端。真实门槛 65~73KB/s，
    //  台账口径=「40KB/s 以下不承诺保命底线，只承诺 core 6 条」。20s 钳位仍是对的方向，只是别拿 30KB/s 当承诺。）
    // 且每波单条用 min(20s, 剩余 deadline) 钳住（B1 合并方案）——只查波首会把最坏耗时拖到 40s，钳住后=30s 整。
    // allSettled 在这里是纯防御层，不是承重件（11-04 B2 审计 + A1 复核）：
    //   真正让「单条 abort 不炸整波」的是 fetchPrecache 自带的 try/catch（sw.js:582-593）——
    //   它是 async 函数、catch 吞掉全部异常、永不 reject，所以 map 出来的 6 个 promise 100% fulfilled，
    //   Promise.all 与 allSettled 在上面的输入下行为完全一致、零可观测差异。
    //   保留 allSettled 的收益只有一个：以后有人往 map 里塞可能 reject 的东西，也不会炸整波。
    //   不要把 allSettled 写成「承重件」——将来要么误以为改回 all 会坏，要么在别处依赖错对象。
    // deadline break 后代码直接掉出循环走 skipWaiting，_precoreReady 循环外赋值一次、break 后必 resolve
    // ——activate（下方 await _precoreReady）绝不挂死，10/8「怎么刷都卡旧版」底线不变。
    // 47 条装完耗时：B1 线上实测 10.0s（v763）/ 9.1s（v4 定稿），本机乐观值，她的网络未知；
    //   ~17s 是 151KB/s 的推算值，别当实测引用。
    // 验收：装成条数必须=47 整（防最后一波 await 漏写提前 resolve）。
    const _slimT0 = Date.now();
    _precoreReady = (async () => {
      for(let i = 0; i < PRECORE.length; i += 6){
        const remain = 30000 - (Date.now() - _slimT0);   // 30s 全局 deadline
        if(remain <= 0) break;                            // 弱网弃装尾部（html 掉了不心疼，卡旧版才是大忌）
        const per = Math.min(20000, remain);              // 单条 20s 上限，但不超过剩余 deadline
        await Promise.allSettled(PRECORE.slice(i, i + 6).map(u => fetchPrecache(u, per)));
      }
    })();
    await _precoreReady;
    await self.skipWaiting();
  })());
});

/* 10/15 修「模考突然刷新跳出」：记录哪些页面正在考试中（由页面主动上报）。
   SW 更新时跳过这些页面，避免把正在答题的人刷出去。 */
const _examClients = new Set();
self.addEventListener('message', function(ev){
  const d = ev && ev.data;
  if(!d || !d.type) return;
  if(d.type === 'EXAM_STATE' && ev.source && ev.source.id){
    if(d.inExam) _examClients.add(ev.source.id);
    else _examClients.delete(ev.source.id);
  }
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    // 10-24 W-1：先等新 PRECORE 真的落盘，再删旧缓存。
    //    否则「先删后取」的窗口期里，页面拿不到 JS/CSS（缓存空的、网络抖）→ 503 script → ready 未定义。
    //    _precoreReady 在 install 里就建好，正常情况下到这里早已 resolve，几乎零延迟；
    //    只有「install 还没跑完就 activate」的病态场景才会真的等 —— 那正是要治的。
    try{ await _precoreReady; }catch(_){}
    // 删除所有非当前版本缓存（含历史 v1~v13）
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
    // 通知已打开页面「SW 已更新」。
    // 🔴 10-23 HOTFIX 部署风暴：撤掉 activate 的 Client.navigate 强制刷新，只发提示条。
    // 原设计（10/8 晚）：仅版本更替时把已打开页面 c.navigate(c.url) 直接刷到新版，用户零操作。
    // 问题 = 施工进入多窗口流水线后一天 bump 31 次 SW（平均 23 分钟一次）：她每次切回标签页
    // 都可能被「无声刷新」一次 —— 页面突然重载 = 她报的「UI 一会有问题一会又恢复 / 点进子页弹回别的页」
    // （c.navigate 落在页面当前 URL 上，若那一刻她正在旧页链接上，就被刷回旧页）。
    // 现在：activate 只 postMessage；前端 common-pwa.js 的「发现新版本」条每会话最多弹 1 次、
    // 真正的版本收口交给 common-shell.js 的部署探针（10 分钟一轮、软导航中不打断、页面稳定才刷）。
    // （10/15 考试中不发强刷的守卫随之失效为纯提示，保留 _examClients 记录不动。）
    try{
      const cs = await self.clients.matchAll({ type: 'window' });
      cs.forEach(c => {
        try{
          try{ c.postMessage({ type: 'SW_UPDATED', version: CACHE, deferred: _examClients.has(c.id) }); }catch(_){}
        }catch(_){}
      });
    }catch(_){}
    // SLIM-2：activate 全部收尾（含旧 cache 清理与 claim）之后才排 idle 补装。
    // 放这里是刻意的：补装若跑在 activate 前面，就等于把瘦身又拖回原样。
    _idleKick();
  })());
});

/* ---- 分级③：idle 补装 92 条 / 4039KB（SLIM-2，11-04 夜）-----------------------------
   ⚠️ 红线：本段的 Promise 是独立的，**绝不并入 _precoreReady**。
   _precoreReady 一旦被拖到补装完成，activate 的 await（上面那行）就会挂到补装结束，
   瘦身当场白做 —— 这是第一批定的硬红线，谁改谁负责。
   ⚠️ 为什么补装：install 只装 47 条（2504KB）。原 138 条里剩下 91 条（3611KB）+ v769 新增的查词索引 1 条（428KB）
   = 本批 92 条 / 4039KB（PRECORE 47 + IDLE 92 = 139 条，比原 138 条多的那 1 条就是 _index.json）
   在线时 89 条裸路径命中率为零（页面请求带 ?v= 走精确键），只在断网时兜底。
   放 idle 装的收益不是「打开更快」，是「部署重装窗口不被这 3.5MB 拖长」。
   纪律：导航 fetch 进行中时暂停（不跟页面抢带宽）、3g/slow-2g 不补、
   单条失败同会话内退避最多 3 次。
*/
const IDLE_PRECACHE = [
  '/js/teacher.js', '/css/p/teacher.css', '/css/p/materials-workbench.css', '/css/p/landing-fonts.css', '/css/p/landing.css', '/js/landing.js',   // 12-21 落地页升级：专属样式与交互，离线兜底
  '/js/bank-records.js', '/js/bank-side.js',   // 11-13 BANK-EXTEND-1 第 1 期：机经三板块增强模块，离线兜底；上方 92 条 / 139 条为 v764 当时账面，不篡改历史叙述
  '/js/es-b.js',   // 11-12 笔8 新增：空状态 B 共享增强模块，离线兜底；上方 92 条 / 139 条为 v764 当时账面，不篡改历史叙述
  '/js/phrase-drill.js', '/css/p/phrase-drill.css', '/data/phrase-drill.json',   // 12-02 单词模块侧栏「词组」：脚本/样式/角色表，离线兜底
  '/js/analytics.js',   // 12-02 v985 漏斗埋点：离线兜底
  '/css/common.min.css',   // 首页 CSS 由清单下方 /css/p/home.css 覆盖（原 home.min.css 副本已删）
  '/data/official-banks/_index.json',   // SS-DICT-LOCAL-1：查词本地索引（6462 词 / 418KB）
  '/css/exam-shell.css', '/css/shell-unify.css', '/css/p/bank.css', '/css/p/beginner.css', '/css/p/corpus.css', '/css/p/corpus-main.css', '/css/p/home.css',
  '/css/p/login.css', '/css/p/materials.css', '/css/p/pay.css',
  '/css/p/hub-shell.css', '/css/p/plans.css', '/css/p/practice.css', '/css/p/review.css', '/css/p/review-main.css', '/css/p/route.css', '/css/p/settings.css',
  '/css/p/speaking.css', '/css/p/speaking-main.css', '/css/p/timer.css', '/css/p/vip.css', '/css/p/writing.css', '/css/p/writing-main.css', '/css/p/word-master.css',
  '/data/announce.json', '/data/materialsets.json', '/data/official-banks/awl.json', '/data/official-banks/lstans.json',
  '/data/official-banks/qstem.json', '/data/scenes.json', '/data/sentences.json', '/data/writing_prompts.json',
  '/favicon.ico', '/favicon.svg', '/icons/apple-touch-icon.png', '/icons/favicon-16x16.png',
  '/icons/favicon-32x32.png', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png',
  '/js/announce.js', '/js/av-picker.js', '/js/bank-groups.js', '/js/bank.js',
  '/js/coach.js', '/js/corpus.js', '/js/dhp_policy.js', '/js/exam-timer.js',
  '/js/factory-writing.js', '/js/feedback.js', '/js/history.js', '/js/home-quick.js',
  '/js/hub-side-shell.js', '/js/hubgroup.js', '/js/index.js', '/js/materials.js',
  '/js/mock-history.js', '/js/mock-report.js', '/js/mock-summary.js', '/js/mock.js',
  '/js/pay.js', '/js/qrcode.js', '/js/plans.js', '/js/practice.js', '/js/pricing.js',
  '/js/progress.js', '/js/rec-all.js', '/js/review.js', '/js/rv-record.js',
  '/js/rvx-data.js', '/js/scene-drill.js', '/js/scores.js', '/js/sentence-drill.js',
  '/js/settings.js', '/js/sp-core.js', '/js/sp-detail.js', '/js/sp-diag.js',
  '/js/sp-late.js', '/js/sp-list.js', '/js/sp-p3.js', '/js/sp-q.js',
  '/js/sp-stats.js', '/js/sp-story.js', '/js/sp-timer.js', '/js/speaking-practice.js',
  '/js/speaking.js', '/js/sprint.js', '/js/timer.js', '/js/vip.js',
  '/js/rv-tabs.js', '/js/wb-tabs.js', '/js/wr-tabs.js', '/js/spt-tabs.js', '/js/corpus-main.js', '/js/wd-dict.js', '/js/wordbank.js', '/js/words.js', '/js/writing.js',
  '/js/writing_prompts.js', '/manifest.json', '/sfx/mechanical/1.wav', '/sfx/mechanical/2.wav',
  '/sfx/mechanical/3.wav', '/sfx/mechanical/4.wav', '/sfx/mechanical/5.wav',
];

let _idleStarted = false;          // 同会话只启一次
const _idleFail = Object.create(null);   // path -> 已失败次数（退避用，最多 3）
let _navInFlight = 0;              // 进行中的页面导航数，>0 时补装让路

function _idleNetOk(){
  try{
    const c = self.navigator && self.navigator.connection;
    if(!c) return true;            // 老浏览器无 connection API：按可补装处理
    const t = c.effectiveType || '';
    if(t === 'slow-2g' || t === '2g' || t === '3g') return false;
    if(c.saveData) return false;   // 她开了省流量：不补
    return true;
  }catch(_){ return true; }
}

/* 单条补装：失败记一次，同一会话最多试 3 次 */
async function _idleOne(u){
  const tried = _idleFail[u] | 0;
  if(tried >= 3) return;
  try{
    const hit = await caches.match(u);
    if(hit) return;                            // 已有副本（install 装的或导航顺手写的）
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    let res = null;
    try{
      res = await fetch(u, { cache: 'reload', signal: ctl.signal });
    }finally{
      clearTimeout(timer);   // 11-04 B2 指出：原来只在成功路径 clear，fetch 抛异常时 timer 白跑 20 秒，
                             // 会把 SW 存活期拖长（SW 空闲 30 秒就会被浏览器回收，这 20 秒很贵）
    }
    if(res && res.ok){
      const cache = await caches.open(CACHE);
      await cache.put(u, res);
    }
  }catch(_){
    _idleFail[u] = (_idleFail[u] | 0) + 1;
  }
}

/* 补装主循环：一条一条来（不并发，绝不跟页面抢带宽），每步前查让路条件 */
async function _idleRun(){
  for(const u of IDLE_PRECACHE){
    if(_navInFlight > 0){                      // 页面正在拉东西：等它，最多等 5 秒再试
      let waited = 0;
      while(_navInFlight > 0 && waited < 5000){
        await new Promise(r => setTimeout(r, 200));
        waited += 200;
      }
    }
    if(!_idleNetOk()) return;                  // 网络变差：本次不补了
    if((_idleFail[u] | 0) >= 3) continue;
    await _idleOne(u);
    await new Promise(r => setTimeout(r, 60));  // 条间小间隔，留出主线程
  }
}

/* 启动：activate 完成后（clients.claim 之后）才排 idle，绝不早于 install/activate */
function _idleKick(){
  if(_idleStarted) return;
  _idleStarted = true;
  const go = () => { try{ _idleRun(); }catch(_){} };
  if(self.requestIdleCallback) self.requestIdleCallback(go, { timeout: 8000 });
  else setTimeout(go, 8000);
}
/* ---- 工具：响应是否可入缓存（只缓存同源 200 全量响应，防 206/opaque 混入） ---- */
function cacheable(res){
  return res && res.status === 200 && res.type === 'basic';
}

/* ---- 工具：把响应写入缓存 ----
   ⚠️ 10/8 晚 关键修复：此前一律按「去掉 ?v= 的 pathname」存 —— 于是版本号形同虚设：
   只要缓存里有一份旧副本，请求任何 ?v= 都命中它、拿到旧文件（她侧「线上是对的/我这边是旧的」
   这个持续两个月的病灶的技术根基之一；Workbox 的默认行为是按**完整 URL 含 query** 缓存）。
   现在：带 ?v= 的按完整 URL 存（各自独立），不带 query 的仍按 pathname 存（预缓存/离线兜底）。 */
function putInCache(url, res){
  const key = url.search ? (url.pathname + url.search) : url.pathname;
  /* ⚠️ 必须先同步 clone：放进 .then 里再造副本时，响应体可能已被页面读走 →
     clone 抛「body already used」被 catch 静默吞掉 = 什么都没缓存（vsemantics 探针②实抓）。 */
  let copy;
  try{ copy = res.clone(); }catch(_e){ return Promise.resolve(); }
  return caches.open(CACHE)
    .then(c => c.put(new Request(key), copy))
    .catch(() => {});
}

/* ---- 分级①：页面导航 network-first（4s 超时）→ 缓存该页 → 缓存 /home.html ---- */
async function handleNavigate(req, url){
  // 网络请求竞速 4s；成功顺手写缓存（后台继续，不阻塞响应路径）
  const netPromise = fetch(req).then(res => {
    if(cacheable(res)) putInCache(url, res);
    return res;
  }).catch(() => null);
  // ⚠️ fetch 离线/失败时 netPromise 是「resolve(null)」而非 reject——
  //    必须对「拿到 null」也走缓存兜底，绝不能把 null 交给 respondWith（= 网络错误页）
  let net = null;
  try{
    net = await Promise.race([
      netPromise,
      new Promise((_, rej) => setTimeout(() => rej(new Error('nav timeout')), NAV_TIMEOUT_MS))
    ]);
  }catch(_){ /* 超时 → 走缓存兜底；netPromise 继续后台完成写缓存 */ }
  if(net) return net;
  let cached = await caches.match(url.pathname);
  /* 10/5 15:25 站长面板：CF 把 /admin.html **308 跳到 /admin**（无扩展名），
     而 putInCache 的键是 pathname —— 首次网络失败时 caches.match('/admin') 拿不到
     （预缓存里存的是 '/admin.html'），就掉进下面的 home 兜底 → 手机上「打不开/莫名跳主页」。
     这里补一次「去扩展名再试」，覆盖所有同类 308 页面（不是只给 admin 打补丁）。 */
  if(!cached && /\.html$/.test(url.pathname) === false){
    const alt = await caches.match(url.pathname + '.html');
    if(alt) cached = alt;
  }
  /* 根路径离线兜底：访问 '/' 时 pathname 是 '/'，预缓存里存的是 '/index.html'，上面两处都命中不到
     （'/' 既不是 .html，'/'+'.html'='/..html' 也不存在）→ 离线打开首页会掉进 503。补一次目录索引查询。 */
  if(!cached && /\/$/.test(url.pathname)){
    const idx = await caches.match(url.pathname + 'index.html');
    if(idx) cached = idx;
  }
  if(cached) return cached;
  /* 10/5：管理员页面**绝不能回退到学习主页** —— 那既是误导（她会以为自己在看学习站）
     也等于把一个内部工具暴露给误点的人。给它明确 503，附一句人话说明。 */
  /* 已下线页面的老链接兜底：离线/弱网时回落到写作页，避免白屏。 */
   if(url.pathname === '/wrongbook.html' || url.pathname === '/wrongbook'){
     const wbShell = await caches.match('/writing.html');
     if(wbShell) return wbShell;
     return Response.redirect(url.origin + '/writing', 302);
   }
  if(url.pathname === '/admin' || url.pathname === '/admin.html'){
    const finalAdmin = await netPromise;
    return finalAdmin || new Response('站长面板暂时离线（网络未连通）。连上网络后重试；完整网址 + Ctrl+F5 可强制刷新。',
      { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
   /* 🔴 10-23 HOTFIX-2：这里原来是 `await caches.match('/home.html')` 无条件兜底 ——
     即**任何页面**在「网络失败/超时 + 该页不在缓存」时都会拿到**首页文档**当自己的内容。
     客户端 softNavigate 拿到后 DOMParser 解析，把首页的 <main> 塞进当前页 ——
     结果是「地址与标题是模考、内容却是别的页」，且完全无声（她报「点模考出现别的页面」的第二条根因）。
     现在按目标身份分开处理：
       ① 目标是**登记过的真页面**（PRECORE 里的 .html）→ 只认它自己的缓存副本；
          拿不到返回 503 + 人话文案，让客户端走「整页跳转」兜底 —— 绝不拿别的页冒充，
          因为静默错页比报错难查一百倍（这次就是这么被藏住的）。
       ② 目标是未知路径（手输 / 老书签 / 拼错）→ 保留退回首页，那是「友好的 404」，
          不是把首页冒充成她点的页面。
     判据直接复用 PRECORE 名单，不另造一份清单（漏维护就会重新长出这个 bug）。 */
  const asPagePath = url.pathname.replace(/\/$/, '/index.html');
  const isKnownPage = PRECORE.some(f => f === url.pathname || f === asPagePath);
  if(isKnownPage){
    const selfRetry = await netPromise;            // 再给后台那次网络请求一次收口机会
    if(selfRetry && selfRetry.status === 200) return selfRetry;
    return new Response('这一页暂时没能加载出来（网络没连上，本地也还没有它的副本）。检查网络后重试即可。',
      { status: 503, statusText: 'Offline', headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
   const shell = await caches.match('/404.html');   // 未知路径的友好兜底，返回真正的 404 页
   if(shell) return shell;
  // 缓存全无（如首次访问即弱网）：等网络最终结果，仍失败给明确 503（绝不白屏无响应）
  const final = await netPromise;
  return final || new Response('离线', { status: 503, statusText: 'Offline' });
}

/* ---- 分级②：静态资源 stale-while-revalidate ----
   ⚠️ 10/8 晚 关键修复（?v= 语义）：带版本号的请求 = 内容契约，**精确键未命中必须走网络**
   （CF Pages 对任意 ?v= 都返回当前部署的文件体，所以旧页面请求旧 ?v= 也能立刻拿到新代码）。
   此前无脑 caches.match(pathname) 会把旧副本灌给新/旧任何 ?v= 的请求 → 版本号被架空。 */
async function handleStatic(req, url){
  if(url.search){
    const exact = await caches.match(url.pathname + url.search);
    if(exact){
      fetch(req).then(res => { if(cacheable(res)) putInCache(url, res); }).catch(() => {});   // 后台刷新同 ?v= 副本
      return exact;
    }
    const net = await fetch(req).then(res => { if(cacheable(res)) putInCache(url, res); return res; }).catch(() => null);
    if(net) return net;
    const bare = await caches.match(url.pathname);   // 离线：回落预缓存的裸路径副本
    // 10-24 W-1 ②：.js/css 硬走一次网络，让浏览器报明确网络错误（不给 503 script）
    if(/\.(js|css)$/.test(url.pathname)){
      const hard = await fetch(req).catch(() => null);
      return hard || bare || Response.error();   // Response.error() = 网络故障，浏览器会当脚本加载失败处理
    }
    return bare || new Response('离线', { status: 503, statusText: 'Offline' });
  }
  const cached = await caches.match(url.pathname);
  /* T18（v768）：Audio/Video 元素的 media 请求命中缓存时直接返回，**不再后台重拉**。
     为什么单挑 audio：
       · `destination === 'audio'` 只可能来自 Audio/Video 元素，页面自己的 fetch 恒为 ''，
         所以带 Range 的 fetch 也不会被误判（B2 实测确认）。
       · 这批流量是实打实的浪费：只播 Audio、完全不碰 warmCache 的对照组 = 11 笔 / 505246B，
         与「进一次听写」的总流量一模一样（她一天开十次听写就是 5MB）。
       · 音效是「播一次就完」的即时文件，不 revalidate 没有陈旧风险；
         真要换音效，warmCache 的显式 fetch+put（destination=''）仍走原路径，能补写。
     禁区：非 audio 的资源（js/css/json/png/ico/mp3/webmanifest）SWR 行为一字不动。
     安全性已实测：Audio 要 Range 却收到 200 全量时可以正常播放
     （playing=true、duration=0.348866、readyState=4、error=null、currentTime 走完）。 */
  if(cached && req.destination === 'audio') return cached;
  const netPromise = fetch(req).then(res => {
    if(cacheable(res)) putInCache(url, res);
    return res;
  }).catch(() => null);
  if(cached){
    netPromise.catch(() => {});   // 后台 revalidate，失败静默
    return cached;
  }
  // 10-24 W-1 ②：同上 —— js/css 不给 503，让浏览器自己报网络错误
  const net = await netPromise;
  if(net) return net;
  if(/\.(js|css)$/.test(url.pathname)) return Response.error();
  return new Response('离线', { status: 503, statusText: 'Offline' });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if(req.method !== 'GET') return;                    // 非 GET 透传
  let url;
  try{ url = new URL(req.url); }catch(_){ return; }
  if(url.origin !== location.origin) return;          // 跨域（api.deepseek.com 等）透传，不缓存不回退
  if(url.pathname.startsWith('/api/')) return;        // 云同步 API 永远透传
  if(url.search.indexOf('_probe') > -1) return;       // navDeployProbe 部署探针永远透传（保自愈机制有效）

  // ① 页面导航（request.mode==='navigate' 或 .html）→ network-first
  if(req.mode === 'navigate' || /\.html$/.test(url.pathname)){
    _navInFlight++;                     // SLIM-2：页面导航进行中，idle 补装让路
    e.respondWith(handleNavigate(req, url).finally(() => { _navInFlight--; }));
    return;
  }
  // ①-b 题库数据（答案 / 原文 / 时间轴 / 目录）：network-first，别再让 SWR 把旧答案灌给她
  //    她 11-05「答案改了没生效 / 说过好几遍」：这些文件不带 ?v=，原走 ② 的 SWR ——
  //    handleStatic 命中旧缓存就直接返回（后台才 revalidate），改了键她浏览器当天都拿不到。
  //    现在优先走网络、拿到就顺手更新缓存；断网才回落缓存副本（离线做题不受影响）。
  if(url.pathname.startsWith('/bank/') && /\.json$/.test(url.pathname)){
    e.respondWith(
      fetch(req).then(res => { if(cacheable(res)) putInCache(url, res); return res; })
        .catch(() => caches.match(url.pathname).then(c => c || new Response('离线', { status: 503, statusText: 'Offline' })))
    );
    return;
  }
  // ② 静态资源 → stale-while-revalidate
  if(/\.(js|css|json|png|jpg|jpeg|svg|ico|webp|gif|woff2?|ttf|mp3|wav|webmanifest)$/.test(url.pathname)){
    e.respondWith(handleStatic(req, url));
    return;
  }
  // ③ 其他同源 GET → network-first 失败回退缓存
  e.respondWith(
    fetch(req).then(res => {
      if(cacheable(res)) putInCache(url, res);
      return res;
    }).catch(() =>
      caches.match(url.pathname).then(c => c || Promise.reject(new Error('offline')))
    ).catch(() => new Response('离线', { status: 503, statusText: 'Offline' }))
  );
});
