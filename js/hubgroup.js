/* ==========================================================================
   Group-page template (one script shared by three pages) — plans-hub.html / study.html / me.html

   Background (her exact words at 18:41):
     "What I want isn't clicking that bottom button and having two things pop up… I just want a whole interface."
   She wasn't happy with the previous version (GROUPED_DOCK + group-panel overlay): an overlay isn't a page; she wanted a **full interface**.
   New approach: keep the bottom 4 slots unchanged (direct Home + three new pages Plan/Study/Me); tapping the last three **navigates to a full page**,
        with each module on the page as a card that opens the original plans.html / timer.html / … (zero changes to the original pages).

   The only differences among the three pages = data-hub-group on body, plus the one line of "Today's suggestion" copy.
   All logic lives in this script — adding a fourth group page only needs one more HTML file + one entry in GROUPS.
   ========================================================================== */
(function(){
  'use strict';

  /* ============ Group definitions (single source of truth) ============ */
  const GROUPS = {
    plans: {
      key:'plans', title:'计划', tagline:'今天要做什么、这周怎么排，都在计划里',
      items:[
        /* 10-21 22:4x: she decided "just drop the timer" → the timer card was removed.
           With only "Plan" left in the group, there was no point in a "group" → the mobile bottom-bar "Plan" slot was changed to go straight to plans.html. */
        { id:'plans',    name:'计划', desc:'每日清单 + AI 智能排周',   accent:true }
      ]
    },
    study: {
      key:'study', title:'学习', tagline:'模考、口语、写作、单词、句子——都在这儿',
      items:[
        /* 10/12 22:16 she decided "mock exams first": reordered to match the sidebar's PRIMARY_NAV rule */
        { id:'bank',     name:'模考', desc:'阅读 · 听力 · 写作 · 口语' },
        { id:'speaking', name:'口语', desc:'题库 + AI 串题 + 陪练' },
        { id:'writing',  name:'写作', desc:'模板 + AI 评分' },
        { id:'practice', name:'单词', desc:'学习与管理你的单词' },
        { id:'corpus',   name:'句子', desc:'长难句 · 错题 · 听写' }
      ]
    },
    /* 10-23 T-014: "Review" was promoted to a top-level top-bar entry (on par with Vocabulary / Sentences / Plan) and removed from this group at that time.
       🔴 Fixed in the same 10-23 batch: the premise "already promoted" **doesn't hold on mobile** —
       the whole top bar isn't rendered on mobile, the level capsules .tb-caps are display:none by default,
       and the "More" panel was folded into membership/settings in T-014 → mobile "Review" once had zero entry points (verified).
       It's now back on the "Me" group page as the mobile entry (dock's "Me" slot); the desktop top-bar capsule entry stays as before.
       About the highlight split when the same page appears in two places: group-page highlighting uses dockGroupOfPage's ownership mapping, not whether the item is in items. */
    me: {
      key:'me', title:'我的', tagline:'回顾、会员与设置',
      items:[
        { id:'review',   name:'回顾', desc:'模考成绩 + 学习轨迹' },
        { id:'vip',      name:'会员', desc:'轻量不限用 + 重度额度' },
        { id:'settings', name:'设置', desc:'同步 / AI / 数据 / 账号' }
      ]
    }
  };


/* ==========================================================================
   T-011 · unified layout for the three group pages (2026-10-23) — styles injected by hubgroup.js
   Why here instead of css/p/*.css: all three pages (me/study/plans-hub) **do not include** css/p/*.css,
   and adding a file would mean editing <head> in three HTML files + adding it to the SW's PRECORE; hubgroup.js is already
   shared by the three pages + already in PRECORE, so injecting adds zero requests.
   Visual baseline = the Speaking page's T-004: cockpit stat cells (.hg-stats) + full-width row cards (.hg-card).
   ⚠️ Rendering layer only: GROUPS data, link logic, and redirects are all untouched.
   ========================================================================== */
const HUBG_CSS = `
#hubGroupRoot{max-width:1040px;margin:0 auto}
.hg-head{padding:4px 2px 16px;border-bottom:1px solid var(--n-300);margin-bottom:18px}
.hg-head h1{margin:0 0 6px;font-size:24px;line-height:1.25;font-weight:700;letter-spacing:-.02em;color:var(--n-900)}
.hg-head p{margin:0;font-size:13.5px;line-height:1.7;color:var(--n-500)}
/* 状态摘要条（驾驶舱式三格；数据源必须真实存在，没有就整条不渲染 —— 见 renderStats） */
.hg-stats{display:grid;grid-template-columns:repeat(3,1fr);margin:0 0 18px;
  background:var(--n-0);border:1px solid var(--n-300);border-radius:16px;box-shadow:var(--sh-2);padding:18px 22px}
.hg-stat-cell{padding-right:18px;min-width:0}
.hg-stat-cell + .hg-stat-cell{padding-left:20px;border-left:1px solid var(--n-300)}
.hg-stat-k{font-size:12px;color:var(--n-500)}
.hg-stat-v{display:flex;align-items:baseline;gap:5px;margin-top:3px;font-size:20px;font-weight:700;
  color:var(--primary-700);font-variant-numeric:tabular-nums;line-height:1.1}
.hg-stat-v i{font-style:normal;font-size:12.5px;font-weight:500;color:var(--n-500)}
/* 入口卡：宽屏 2-3 列、窄屏单列 */
.hg-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
@media(max-width:860px){.hg-grid{grid-template-columns:repeat(2,1fr)}}
@media(max-width:520px){.hg-grid{grid-template-columns:1fr}}
.hg-card{
  display:flex;align-items:center;gap:13px;min-height:78px;padding:15px 16px;
  background:var(--n-0);border:1px solid var(--n-300);border-radius:14px;
  text-decoration:none;color:inherit;box-shadow:var(--sh-1);
  transition:border-color .16s,box-shadow .16s,background .16s;
}
.hg-card:active{transform:scale(.985)}
.hg-card:hover{border-color:var(--primary-200);background:var(--primary-50);box-shadow:var(--sh-2)}
.hg-card:focus-visible{outline:none;box-shadow:0 0 0 3px rgba(58,154,147,.25)}
.hg-card.cur{background:var(--primary-50);border-color:var(--primary-200)}
.hg-card.cur .hg-ic{background:var(--primary-200);color:var(--primary-800)}
.hg-card.accent{border-color:var(--primary-200)}
.hg-card.accent .hg-ic{background:var(--primary-200);color:var(--primary-800)}
.hg-ic{width:44px;height:44px;flex:none;border-radius:13px;background:var(--n-100);color:var(--n-500);
  display:flex;align-items:center;justify-content:center;transition:background .16s,color .16s}
.hg-ic svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.hg-tx{min-width:0;flex:1}
.hg-tx b{display:block;font-size:15.5px;font-weight:600;color:var(--n-800);line-height:1.3;letter-spacing:-.01em}
.hg-tx span{display:block;font-size:12.5px;color:var(--n-500);margin-top:3px;line-height:1.5}
.hg-ar{color:var(--n-400);flex:none}
.hg-ar svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
.hg-card:hover .hg-ar{color:var(--primary-600)}
.hg-note{margin:18px 2px 0;font-size:12.5px;line-height:1.75;color:var(--n-500)}
/* ===== 10-23 第一批 1-1：手机组页首屏补两处入口（她 17:0x「要我点头的都默认可以」）=====
   背景：手机端 ≤860 整条顶栏不渲染（B-1d），原来顶栏里的搜索框与头像登录入口在手机没有了。
   实测口径（1-1 示意图已给她看过）：手机端从来没搜过（.tb-search 自 T-011 起就 display:none），
   登录改走「我的→设置→引导键」两步。这两处就是补回来的唯一合理位置。 */
.hg-loginbar{
  display:flex;align-items:center;gap:12px;margin:0 0 14px;padding:13px 16px;
  background:var(--primary-50);border:1px solid var(--primary-100);border-radius:14px;
}
.hg-loginbar .lb-tx{min-width:0;flex:1}
.hg-loginbar b{display:block;font-size:13.5px;font-weight:600;color:var(--n-800);line-height:1.35}
.hg-loginbar span{display:block;font-size:12px;color:var(--n-500);margin-top:2px;line-height:1.5}
.hg-loginbar a.lb-a{
  flex:none;display:inline-flex;align-items:center;gap:5px;height:32px;padding:0 14px;
  background:var(--primary-500);color:var(--on-primary);border-radius:999px;
  font-size:13px;font-weight:600;text-decoration:none;transition:background .16s;
}
.hg-loginbar a.lb-a:hover{background:var(--primary-600)}
/* 搜索卡：与 hg-card 同构，只多一个「新」角标与按下去的浮层 */
.hg-search-card{cursor:pointer}
.hg-newbadge{
  flex:none;margin-left:2px;padding:1px 6px;border-radius:6px;background:var(--primary-100);
  /* 🔴 深色主题只重定义 --primary-50/100/500/700 四档 —— --primary-800 不翻，深底上深青字
     （实测 rgba(92,179,171,.22) 底 + #235e5a 字 = 几乎看不见）。改 --primary-700：深色下是亮青。 */
  color:var(--primary-700);font-size:10.5px;font-weight:700;letter-spacing:.02em;line-height:1.5;
}
/* 组页搜索浮层（复用全站 .ss-item/.ss-empty 样式，这里只管外框/位置） */
.hg-search{margin:0 0 14px}
.hg-search .hs-box{
  display:flex;align-items:center;gap:9px;padding:0 14px;height:44px;
  background:var(--n-0);border:1px solid var(--n-300);border-radius:12px;box-shadow:var(--sh-1);
}
.hg-search .hs-box:focus-within{border-color:var(--primary-400);box-shadow:0 0 0 3px rgba(58,154,147,.16)}
.hg-search .hs-box svg{width:17px;height:17px;flex:none;color:var(--n-400)}
.hg-search input{
  flex:1;min-width:0;border:0;background:none;outline:none;font:inherit;font-size:14px;color:var(--ink);
}
.hg-search input::placeholder{color:var(--n-400)}
.hg-search .hs-close{
  flex:none;width:28px;height:28px;border:0;background:none;border-radius:8px;cursor:pointer;
  color:var(--n-500);font-size:17px;line-height:1;
}
.hg-search .hs-close:hover{background:var(--n-100);color:var(--n-800)}
.hg-search .hs-list{margin-top:8px}
.hg-search .hs-list .ss-item{border-radius:10px}
/* 空态：引导文案 + 按钮，不许白板一块 */
.hg-empty{background:var(--n-0);border:1px solid var(--n-300);border-radius:14px;padding:22px 20px;text-align:center}
.hg-empty p{margin:0 0 12px;font-size:13.5px;line-height:1.7;color:var(--n-600)}
.hg-empty .btn{display:inline-flex;align-items:center;gap:6px}
/* 🔴 10-23：这里原本有一段 @media(max-width:860px){ body[data-hub-group] 隐藏顶栏 }，
   现已删 —— “手机端整条顶栏不渲染”已提到全站共享壳 css/common.css 的 ≤860 段
   （她 08:1x 原话「手机上栏全部摘掉」的**全站**范围）。
   三个组页也有 body[data-shell="top"]（实测），所以全站规则已经覆盖它们，留着只会两处 !important 打架；
   而且原来那句 body[data-hub-group] main.container{padding-top:14px !important} 还会把
   「≤560px 时 container padding-top:10px」的全站口径顶掉 → 组页与其他页在手机上反而不一致。 */
@media(max-width:720px){
  .hg-stats{grid-template-columns:1fr;gap:14px;padding:16px}
  .hg-stat-cell + .hg-stat-cell{padding-left:0;padding-top:14px;border-left:0;border-top:1px solid var(--n-300)}
}

/* ===== MOBILE-GROUP-1（11-09）：手机「学习 / 我的」两页各自的样子 =====
   study 用 Today 屏（问候 + 距考试 + 今日目标 + 接着练 + 双列入口），
   me 用个人中心（身份区 + 会员卡 + 单列常用列表）。
   只用本文件已注入的站点变量与字面色，不新增外部依赖。 */
.ln-hero{position:relative;overflow:hidden;border-radius:18px;padding:20px 18px 18px;margin:2px 2px 14px;color:#fff;background:linear-gradient(155deg,#3a8f87 0%,#2f7d76 58%,#256a64 100%);box-shadow:0 12px 26px -14px rgba(47,125,118,.7)}
.ln-hero::after{content:"";position:absolute;right:-50px;top:-60px;width:160px;height:160px;border-radius:50%;background:rgba(255,255,255,.10)}
.ln-date{font-size:11.5px;letter-spacing:.04em;opacity:.85;position:relative}
.ln-hi{font-size:22px;font-weight:750;letter-spacing:-.02em;margin:6px 0 3px;position:relative}
.ln-sub{font-size:12.5px;opacity:.9;position:relative}
.ln-goal{position:relative;margin-top:16px;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.22);border-radius:12px;padding:11px 13px}
.ln-goal .top{display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12px;font-weight:600}
.ln-goal .top b{font-size:12px;text-align:right}
.ln-track{height:6px;border-radius:999px;background:rgba(255,255,255,.28);margin-top:10px;overflow:hidden}
.ln-track i{display:block;height:100%;border-radius:999px;background:#fff;transition:width .3s}
.ln-resume{display:flex;align-items:center;gap:13px;background:var(--n-0);border:1px solid var(--n-300);border-radius:16px;padding:15px 16px;margin:0 2px 16px;box-shadow:var(--sh-1)}
.ln-resume .ic{width:44px;height:44px;flex:none;border-radius:14px;background:var(--primary-50);color:var(--primary-700);display:flex;align-items:center;justify-content:center}
.ln-resume .ic svg{width:23px;height:23px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.ln-resume .tx{flex:1;min-width:0}
.ln-resume .tx small{display:block;font-size:11.5px;color:var(--n-500)}
.ln-resume .tx b{display:block;font-size:14.5px;font-weight:700;color:var(--n-800);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ln-resume .go{flex:none;background:var(--primary-700);color:#fff;border-radius:999px;padding:8px 15px;font-size:12.5px;font-weight:700;text-decoration:none}
.sec-t{display:flex;justify-content:space-between;align-items:baseline;margin:0 2px 10px}
.sec-t b{font-size:14px;font-weight:700;color:var(--n-800)}
.sec-t span{font-size:11.5px;color:var(--n-500)}
.ln-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:0 2px}
.ln-tile{background:var(--n-0);border:1px solid var(--n-300);border-radius:14px;padding:13px 13px 12px;min-height:92px;box-shadow:var(--sh-1);display:flex;flex-direction:column;gap:5px;text-decoration:none;color:inherit}
.ln-tile .ic{width:30px;height:30px;border-radius:10px;background:var(--primary-50);color:var(--primary-700);display:flex;align-items:center;justify-content:center}
.ln-tile .ic svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.ln-tile b{font-size:13.5px;font-weight:700;color:var(--n-800)}
.ln-tile span{font-size:11px;color:var(--n-500);line-height:1.45}
.ln-tile.soft{background:transparent;border-style:dashed;box-shadow:none}
.ln-login{margin:16px 2px 0}
.me-id{display:flex;align-items:center;gap:13px;background:var(--n-0);border:1px solid var(--n-300);border-radius:16px;padding:16px;margin:2px 2px 12px;box-shadow:var(--sh-1)}
.me-av{width:52px;height:52px;flex:none;border-radius:50%;background:var(--primary-50);border:2px solid #fff;box-shadow:0 0 0 1px var(--n-300);color:var(--primary-700);display:flex;align-items:center;justify-content:center}
.me-av svg{width:26px;height:26px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.me-id .tx{flex:1;min-width:0}
.me-id .tx b{display:block;font-size:16px;font-weight:700;color:var(--n-800)}
.me-id .tx span{display:block;font-size:11.5px;color:var(--n-500);line-height:1.5;margin-top:2px}
.me-id .go{flex:none;border:1px solid var(--primary-500);color:var(--primary-700);border-radius:999px;padding:7px 13px;font-size:12px;font-weight:700;text-decoration:none}
.me-vip{display:flex;align-items:center;gap:12px;border-radius:16px;padding:15px 16px;margin:0 2px 18px;background:linear-gradient(120deg,var(--primary-50) 0%,#f2f9f7 62%,#fff 100%);border:1px solid #dceeea;box-shadow:var(--sh-1)}
.me-vip .ic{width:40px;height:40px;flex:none;border-radius:12px;background:var(--primary-700);color:#fff;display:flex;align-items:center;justify-content:center}
.me-vip .ic svg{width:21px;height:21px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.me-vip .tx{flex:1;min-width:0}
.me-vip .tx b{display:block;font-size:14px;font-weight:700;color:var(--n-800)}
.me-vip .tx span{display:block;font-size:11.5px;color:var(--n-600);margin-top:2px}
.me-vip .go{flex:none;color:var(--primary-700);font-size:12px;font-weight:700;text-decoration:none}
.me-list{background:var(--n-0);border:1px solid var(--n-300);border-radius:16px;overflow:hidden;box-shadow:var(--sh-1);margin:0 2px}
.me-row{display:flex;align-items:center;gap:12px;padding:14px 15px;text-decoration:none;color:inherit;border-bottom:1px solid var(--n-300)}
.me-row:last-child{border-bottom:0}
.me-row .ic{width:34px;height:34px;flex:none;border-radius:10px;background:#f1f5f6;color:var(--primary-700);display:flex;align-items:center;justify-content:center}
.me-row .ic svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.me-row .tx{flex:1;min-width:0}
.me-row .tx b{display:block;font-size:14px;font-weight:600;color:var(--n-800)}
.me-row .tx span{display:block;font-size:11.5px;color:var(--n-500);margin-top:1px}
.me-row .ar{color:var(--n-400);font-size:17px;flex:none}
.ln-search{margin:14px 2px 0}
html[data-theme="dark"] .hg-loginbar .lb-tx span,html[data-theme="dark"] .sec-t span,
html[data-theme="dark"] .ln-tile span,html[data-theme="dark"] .me-row .tx span,
html[data-theme="dark"] .me-id .tx span{color:var(--n-600)}
html[data-theme="dark"] .me-row .ar{color:var(--n-600)}
html[data-theme="dark"] .hg-stat-v i{color:var(--n-600)}
html[data-theme="dark"] .hg-loginbar a.lb-a,
html[data-theme="dark"] .hg-loginbar a.lb-a:hover{color:#123f3a}
html[data-theme="dark"] .me-av{border-color:var(--surface)}
html[data-theme="dark"] .me-vip{background:linear-gradient(120deg,var(--primary-50),var(--surface));border-color:var(--line)}
html[data-theme="dark"] .me-row .ic{background:var(--surface-2)}
@media(max-width:360px){
  .ln-grid{gap:8px}
  .ln-tile{padding:11px}
}

`;
function injectHubgCss(){
  if(document.getElementById('hubgT011Css')) return;
  const st = document.createElement('style');
  st.id = 'hubgT011Css';
  st.textContent = HUBG_CSS;
  document.head.appendChild(st);
}

/* Status summary bar — reads only real data; if it can't be obtained, the whole bar isn't rendered (taboo 3: no fake data).
   All data sources already exist:
     · calcStreak() (common.js:1260, consecutive study days; same rule as home/timer pages)
     · examCountdown() (common.js:1235, days to the exam)
     · counts of DATA.mockRecords / DATA.scores
   ⚠️ All three pages share the same summary (what she looks at is "how much I've studied", not which group);
      if any item is unavailable, show only the ones available; if all are unavailable → don't render the bar at all. */
function renderStats(){
  try{
    const cells = [];
    if(typeof calcStreak === 'function'){
      const n = calcStreak();
      cells.push({ k:'连续学习', v:String(n), u:'天' });
    }
    if(typeof examCountdown === 'function'){
      const cd = examCountdown();
      if(cd && cd.hasExam && cd.daysLeft != null && cd.daysLeft >= 0){
        cells.push({ k:'距考试', v:String(cd.daysLeft), u:'天' });
      }
    }
    let recN = 0;
    if(typeof DATA !== 'undefined'){
      recN = (DATA.mockRecords ? DATA.mockRecords.length : 0) + (DATA.scores ? DATA.scores.length : 0);
    }
    if(recN > 0) cells.push({ k:'已记录模考', v:String(recN), u:'次' });
    if(!cells.length) return '';
    return '<div class="hg-stats">' + cells.map(c =>
      '<div class="hg-stat-cell"><div class="hg-stat-k">' + esc(c.k) + '</div>'
      + '<div class="hg-stat-v">' + esc(c.v) + '<i>' + esc(c.u) + '</i></div></div>'
    ).join('') + '</div>';
  }catch(e){ return ''; }   // If any item is unavailable → don't render the bar at all; never leave a half-finished one
}

  function esc(s){
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
      { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]
    ));
  }

  /* 🔴 10/4 18:45 the group is **recognized from the URL**, not from a body attribute.
     Pitfall: soft navigation (softNavigate) **only swaps <main> content and doesn't touch <body> attributes** —
     probes proved it: "enter the group page from the bottom 'Plan' slot → 0 cards, shows 'page configuration error'",
     because data-hub-group on body stayed at home.html's value (= null).
     Both sources must be recognized: ① the file name in the URL (soft navigation calls pushState to change pathname, most reliable)
                    ② the body attribute (pathname is also correct on a direct first-screen open, as a double safety net). */
  function fromFile(f){
    f = String(f || '');
    if(f.indexOf('plans-hub') === 0) return 'plans';
    if(f.indexOf('study') === 0) return 'study';
    if(/^me(\.html)?$/.test(f)) return 'me';      // Use a regex rather than a prefix, to avoid things like member
    return null;
  }
  function hostGroup(){
    /* 🔴 10/6 01:12 **priority inversion** (this is the real root cause of "tap Plan/Me and everything renders as the Study page").
       The old code put `body[data-hub-group]` first — but soft navigation only swaps <main> and doesn't touch <body>,
       so that attribute stays forever on **the group page from the first hard load**, and every later group renders the same one.
       Now: ① current file (_hubCurrentFile, written uniformly by the navigation layer when it swaps main, most reliable)
            ② URL pathname (changes first on direct open / browser back)
            ③ body attribute (last fallback; the soft-navigation layer now syncs it, see common.js syncBodyPageAttrs) */
    const byFile = fromFile(typeof _hubCurrentFile !== 'undefined' ? _hubCurrentFile : '')
                || fromFile(location.pathname.split('/').pop() || '');
    if(byFile && GROUPS[byFile]) return byFile;
    const byBody = document.body.getAttribute('data-hub-group');
    if(byBody && GROUPS[byBody]) return byBody;
    return byFile || byBody;
  }

  /* Login check: same rule as common.js's top-bar avatar/status line (DATA.settings.syncCode + authToken()).
     Used only for the "not logged in" guide bar; the worst case of a wrong check is that bar showing once too often or once too rarely. */
  function isSignedIn(){
    try{
      var tok = (typeof authToken === 'function') ? authToken() : '';
      var code = (DATA && DATA.settings) ? DATA.settings.syncCode : '';
      return !!(tok && code);
    }catch(e){ return false; }
  }

  function render(){
    const root = document.getElementById('hubGroupRoot');
    const G = GROUPS[hostGroup()];
    if(!root || !G){ if(root) root.innerHTML = '<div class="empty">页面配置有误</div>'; return; }

    const pageById = (typeof PAGES !== 'undefined')
      ? id => PAGES.find(x => x.id === id) : null;
    const cur = (typeof _hubCurrentFile !== 'undefined' && _hubCurrentFile)
      || (typeof normalizePageFile === 'function' ? normalizePageFile(location.pathname.split('/').pop() || '') : '');

    const items = G.items.slice();
    if(G.key === 'me' && typeof hubIsAdmin === 'function' && hubIsAdmin()){
      items.unshift({ id:'teacher', name:'学生数据', desc:'绑定学生的学情（只读）' });
      /* Fifth batch PERM-ENTRY-1 (11-14): the site-owner panel card is root-only (panel_root); it does not appear for teacher */
      if(typeof hubIsRoot === 'function' && hubIsRoot()){
        items.unshift({ id:'admin', name:'站长面板', desc:'权限配置 · 用户 · 留痕' });
      }
    }

    injectHubgCss();
    const link = it => { const p = pageById ? pageById(it.id) : null; return p ? p.file : (it.id + '.html'); };
    const icon = it => { const p = pageById ? pageById(it.id) : null; return p ? p.icon : ''; };
    let settings = {};
    try{ settings = (typeof DATA !== 'undefined' && DATA && DATA.settings) ? DATA.settings : {}; }catch(e){}
    /* In the group page defer order, hubgroup.js is listed before common-sync.js, so authToken(), which isSignedIn() depends on,
       may not be defined yet at this moment; reading the same hub_auth_token key directly follows the same convention as common.js and is timing-independent. */
    const isLogin = (function(){
      try{ return !!(localStorage.getItem('hub_auth_token') && settings.syncCode); }
      catch(e){ return false; }
    })();
    const nick = (settings.name ? String(settings.name).trim() : '');

    /* All three layouts keep the same set of search ids, so wireSearchCard() needs no change at all */
    const SEARCH_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>';
    const searchBox = '<div class="hg-search ln-search" id="hgSearch" hidden>'
      + '<div class="hs-box">'
      +   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>'
      +   '<input type="text" id="hgSearchInput" placeholder="搜功能、查单词、搜句子" aria-label="搜索" autocomplete="off">'
      +   '<button type="button" class="hs-close" id="hgSearchClose" aria-label="收起搜索">&times;</button>'
      + '</div><div class="hs-list" id="hgSearchList"></div></div>';

    let h = '';
    if(G.key === 'study'){
      /* Learning: the Today screen. All numbers come only from real data — if no target is set / nothing has been practiced, don't draw fake progress and don't make up module names. */
      const now = new Date();
      const wk = ['周日','周一','周二','周三','周四','周五','周六'][now.getDay()];
      const hr = now.getHours();
      const hi = hr < 11 ? '早上好' : (hr < 14 ? '中午好' : (hr < 18 ? '下午好' : '晚上好'));
      const dateTx = (now.getMonth() + 1) + ' 月 ' + now.getDate() + ' 日 · ' + wk;
      let sub = '今天练一项就够';
      try{
        if(typeof examCountdown === 'function'){
          const cd = examCountdown();
          if(cd && cd.hasExam && cd.daysLeft != null && cd.daysLeft >= 0){
            sub = cd.daysLeft === 0 ? '就是今天，稳住' : ('离考试还有 ' + cd.daysLeft + ' 天，今天练一项就够');
          }
        }
      }catch(e){}
      let sec = 0, goal = 0;
      try{
        const t = (typeof todayKey === 'function') ? todayKey() : '';
        (DATA.sessions || []).forEach(s => { if(s && s.date === t) sec += (s.durationSec || 0); });
        goal = (DATA.settings && Number(DATA.settings.dailyGoalHours)) || 0;
      }catch(e){}
      const mins = Math.round(sec / 60);
      const pct = goal > 0 ? Math.min(100, Math.round(sec / (goal * 3600) * 100)) : 0;
      const goalTx = goal > 0
        ? ('今日已学 ' + mins + ' 分钟 / 目标 ' + goal + ' 小时')
        : (mins > 0 ? ('今日已学 ' + mins + ' 分钟 · 今天练过就算数') : '今天练过就算数');
      h += '<div class="ln-hero">'
        +   '<div class="ln-date">' + esc(dateTx) + '</div>'
        +   '<div class="ln-hi">' + esc(hi) + '，同学</div>'
        +   '<div class="ln-sub">' + esc(sub) + '</div>'
        +   '<div class="ln-goal"><div class="top"><span>今天的目标</span><b>' + esc(goalTx) + '</b></div>'
        +     '<div class="ln-track"><i style="width:' + pct + '%"></i></div></div>'
        + '</div>';
      let last = null;
      try{
        const arr = (DATA.sessions || []).filter(s => s && (s.subName || s.moduleName));
        arr.sort((a, b) => (b.startTs || 0) - (a.startTs || 0));
        last = arr[0] || null;
      }catch(e){}
      if(last){
        h += '<div class="ln-resume">'
          +   '<span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5l11 7-11 7z"/></svg></span>'
          +   '<span class="tx"><small>接着上次练</small><b>' + esc(String(last.subName || last.moduleName).slice(0, 18)) + '</b></span>'
          +   '<a class="go" href="home.html">去练 &rarr;</a></div>';
      }
      h += '<div class="sec-t"><b>全部练习</b><span>' + (items.length + 1) + ' 个入口</span></div>';
      h += '<div class="ln-grid">';
      for(const it of items){
        h += '<a class="ln-tile" href="' + link(it) + '" data-id="' + it.id + '">'
          +   '<span class="ic">' + icon(it) + '</span><b>' + esc(it.name) + '</b>'
          +   '<span>' + esc(it.desc || '') + '</span></a>';
      }
      h += '<a class="ln-tile soft" id="hgSearchCard" href="javascript:void 0" role="button">'
        +   '<span class="ic">' + SEARCH_SVG + '</span><b>搜索</b><span>找功能 · 查单词</span></a>';
      h += '</div>' + searchBox;
      if(!isLogin){
        h += '<div class="hg-loginbar ln-login" id="hgLoginBar">'
          +   '<span class="lb-tx"><b>未登录</b><span>登录后进度、错句、成绩都能跨设备同步</span></span>'
          +   '<a class="lb-a" href="login.html">去登录</a></div>';
      }
    } else if(G.key === 'me'){
      /* Mine: the personal center. The membership card only guides toward benefits; don't make up data that doesn't exist such as tier / expiry date. */
      const who = isLogin ? (nick || settings.syncCode || '同学') : '未登录';
      const desc = isLogin ? '进度、错句、成绩已跨设备同步' : '登录后进度、错句、成绩都能跨设备同步';
      const goTx = isLogin ? '去设置' : '去登录';
      const goHref = isLogin ? 'settings.html' : 'login.html';
      h += '<div class="me-id">'
        +   '<span class="me-av"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg></span>'
        +   '<span class="tx"><b>' + esc(who) + '</b><span>' + esc(desc) + '</span></span>'
        +   '<a class="go" href="' + goHref + '">' + esc(goTx) + '</a></div>';
      h += '<div class="me-vip">'
        +   '<span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9 6-9 12L3 9z"/><path d="M3 9h18"/></svg></span>'
        +   '<span class="tx"><b>会员 · 轻量不限用</b><span>写作不限篇，重活按功能额度</span></span>'
        +   '<a class="go" href="vip.html">了解 &rarr;</a></div>';
      h += '<div class="sec-t"><b>常用</b><span>' + (items.length + 1) + ' 个入口</span></div>';
      h += '<div class="me-list">';
      for(const it of items){
        h += '<a class="me-row" href="' + link(it) + '" data-id="' + it.id + '">'
          +   '<span class="ic">' + icon(it) + '</span>'
          +   '<span class="tx"><b>' + esc(it.name) + '</b><span>' + esc(it.desc || '') + '</span></span>'
          +   '<span class="ar">&rsaquo;</span></a>';
      }
      h += '<a class="me-row" id="hgSearchCard" href="javascript:void 0" role="button">'
        +   '<span class="ic">' + SEARCH_SVG + '</span>'
        +   '<span class="tx"><b>搜索</b><span>找功能、查单词、搜句子</span></span>'
        +   '<span class="ar">&rsaquo;</span></a>';
      h += '</div>' + searchBox;
    } else {
      /* plans group (orphan page): switch to a real today-status entry point; the rendering of the other groups stays untouched, character for character */
      const PLAN_ARROW = '<span class="ar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></span>';
      const PLAN_TODAY = '<span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M16 3v4M8 3v4M3 10h18"/><path d="M8 14h3M14 14h3M8 18h3"/></svg></span>';
      const PLAN_WEEK = '<span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19V9M10 19V5M16 19v-7M22 19H2"/></svg></span>';
      const PLAN_HIST = '<span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 7v5l3 2"/></svg></span>';

      let today = '';
      let todayItems = [];
      try{
        today = (typeof todayKey === 'function') ? todayKey() : '';
        const p = (DATA && Array.isArray(DATA.plans)) ? DATA.plans.find(x => x && x.date === today) : null;
        todayItems = (p && Array.isArray(p.items)) ? p.items.slice() : [];
      }catch(e){ todayItems = []; }
      const total = todayItems.length;
      const doneN = todayItems.filter(x => x && x.done).length;
      const pct = total ? Math.round(doneN / total * 100) : 0;
      let leftMin = 0;
      todayItems.forEach(x => {
        if(!x || x.done) return;
        const m = String(x.text || '').match(/(\d+)\s*分钟/);
        if(m) leftMin += Number(m[1]) || 0;
      });
      const ordered = todayItems.filter(x => x && !x.done).concat(todayItems.filter(x => x && x.done)).slice(0, 3);

      h += '<div class="su-plan-today">';
      h += '<section class="su-card su-plan-main">';
      h += '<div class="su-label">今天 · 真实任务</div>';
      if(total){
        h += '<div class="su-progress"><b>' + doneN + ' / ' + total + '</b><span>已完成' + (leftMin ? ' · 剩余约 ' + leftMin + ' 分钟' : '') + '</span></div>';
        h += '<div class="su-track"><i style="width:' + pct + '%"></i></div>';
        ordered.forEach(it => {
          h += '<div class="su-task-line' + (it.done ? ' done' : '') + '">'
            +   '<span class="cb" aria-hidden="true">' + (it.done ? '✓' : '') + '</span>'
            +   '<span class="tx">' + esc(String(it.text || '未命名任务')) + '</span>'
            + '</div>';
        });
        if(total > ordered.length) h += '<p class="su-fine">还有 ' + (total - ordered.length) + ' 项，进计划页看全部。</p>';
        h += '<div class="su-row" style="margin-top:14px"><a class="su-btn su-btn-primary" href="plans.html?sub=today">继续今天的计划 <span class="ar"></span></a></div>';
      }else{
        h += '<h2 style="font-size:24px;margin-top:8px">今天还没排任务</h2>';
        h += '<p class="su-muted" style="font-size:13px;line-height:1.7;margin:8px 0 0">没有任务不代表不用练。去计划页写一条今天想做的，或者让 AI 按弱项排一天。</p>';
        h += '<div class="su-row" style="margin-top:16px"><a class="su-btn su-btn-primary" href="plans.html?sub=today">去排今天的任务</a><a class="su-btn" href="home.html">先随便练一项</a></div>';
      }
      h += '</section>';

      h += '<aside class="su-card su-plan-side">';
      h += '<div><div class="su-label">Study status</div><h3 style="margin-top:6px">学习状态</h3>';
      const stats = renderStats();
      h += stats ? '<div class="su-plan-stats">' + stats + '</div>' : '<p class="su-note">还没有足够的学习记录，练过之后这里会出现连续天数和模考次数。</p>';
      h += '</div>';
      h += '<div class="su-plan-links">'
        +   '<a class="su-plan-link" href="plans.html"><b>打开完整计划页</b><span>日期切换 · 筛选 · 添加任务</span></a>'
        + '</div>';
      h += '</aside></div>';

      if(!isLogin){
        h += '<div class="hg-loginbar" id="hgLoginBar">'
          +   '<span class="lb-tx"><b>未登录</b><span>登录后今日任务、进度、错句、成绩都能跨设备同步</span></span>'
          +   '<a class="lb-a" href="login.html">去登录</a></div>';
      }

      h += '<div class="su-plan-grid">';
      const entries = [
        { href:'plans.html?sub=today', ic:PLAN_TODAY, b:'今日清单', s:'逐项打勾，完成情况一眼看清' },
        { href:'plans.html?sub=week', ic:PLAN_WEEK, b:'本周安排', s:'AI 排周与时间分配' },
        { href:'plans.html?sub=history', ic:PLAN_HIST, b:'往日记录', s:'每天完成了多少' }
      ];
      entries.forEach(e => {
        h += '<a class="su-plan-entry" href="' + e.href + '">' + e.ic + '<span><b>' + esc(e.b) + '</b><span>' + esc(e.s) + '</span></span>' + PLAN_ARROW + '</a>';
      });
      h += '</div>';

      h += '<a class="su-plan-search" id="hgSearchCard" href="javascript:void 0" role="button">'
        +   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>'
        +   '<span><b>搜索</b> <span style="color:var(--su-muted);font-size:11px">找功能、查单词、搜句子</span></span>'
        + '</a>';
      h += searchBox;
    }
    root.innerHTML = h;
    root.setAttribute('data-shown-group', G.key);
    wireSearchCard();
  }

  /* 10-23 1-1: group page search card — click to expand in place, no page jump, no new page.
     The input uses ssMatchPages already in common.js (Chinese matching of feature pages); for English words, ssNewWord + AI word lookup is
     too heavy, so here we only do the one thing 'jump to a feature page' — clicking a result soft-navigates there. */
  function wireSearchCard(){
    const card = document.getElementById('hgSearchCard');
    const box = document.getElementById('hgSearch');
    const input = document.getElementById('hgSearchInput');
    const list = document.getElementById('hgSearchList');
    const closeBtn = document.getElementById('hgSearchClose');
    if(!card || !box || !input || !list) return;
    if(card.__wired) return;
    card.__wired = true;

    const open = () => {
      box.hidden = false;
      card.hidden = true;
      try{ input.focus(); }catch(e){}
    };
    const close = () => {
      box.hidden = true;
      card.hidden = false;
      input.value = '';
      list.innerHTML = '';
    };
    card.addEventListener('click', e => { e.preventDefault(); open(); });
    if(closeBtn) closeBtn.addEventListener('click', close);

    let timer = null;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const q = (typeof ssNormQuery === 'function') ? ssNormQuery(input.value) : String(input.value || '').trim().toLowerCase();
        if(!q){ list.innerHTML = ''; return; }
        let hits = [];
        try{ hits = (typeof ssMatchPages === 'function') ? ssMatchPages(q) : []; }catch(e){ hits = []; }
        if(!hits.length){
          list.innerHTML = '<div class="ss-empty">没有匹配的功能</div>';
          return;
        }
        let html = '';
        for(const p of hits){
          html += '<button class="ss-item" type="button" data-file="' + p.file + '">'
            +   '<span class="ss-ico">' + p.icon + '</span>'
            +   '<span class="ss-name">' + escapeHtml(p.name) + '</span>'
            +   '<span class="ss-desc">' + escapeHtml(p.desc || '') + '</span>'
            + '</button>';
        }
        list.innerHTML = html;
        list.querySelectorAll('.ss-item[data-file]').forEach(btn => {
          btn.addEventListener('click', () => {
            const f = btn.getAttribute('data-file');
            if(!f) return;
            /* admin.html is self-contained with no shared shell: clicking a search result must be a full page jump, don't hand it to softNavigate */
            if(f === 'admin.html'){ location.href = f; return; }
            try{ if(typeof softNavigate === 'function'){ softNavigate({ href: f, file: f, id: f.replace(/\.html$/, '') }); return; } }catch(e){}
            location.href = f;
          });
        });
      }, 120);
    });
    input.addEventListener('keydown', e => {
      if(e.key === 'Escape') close();
      if(e.key === 'Enter'){
        const first = list.querySelector('.ss-item[data-file]');
        if(first) first.click();
      }
    });
  }

  /* ⚠️ Gating: render only after **both** conditions are satisfied (learned the hard way from real soft-navigation testing at 10/4 18:45).
     Condition A: common.js is ready (PAGES available)
     Condition B: **hostGroup() can recognize the group** — during soft navigation the script runs via eval, and **pushState may not have happened yet at that moment**,
              location.pathname is still the previous page (probe confirmed: pathname is already /plans-hub.html but
              at script execution time it reads the path of home.html -> group not recognized -> shows 'page configuration error').
     So when B is not satisfied, **keep waiting** (at most 40 times × 100ms = 4s) instead of erroring out immediately. */
  function boot(){
    let tries = 0;
    const tryRender = function(){
      const havePages = (typeof PAGES !== 'undefined');
      const haveGroup = !!hostGroup();
      if(havePages && haveGroup){ render(); return true; }
      if(havePages && !haveGroup && typeof _hubCurrentFile !== 'undefined' && _hubCurrentFile){
        // During soft navigation: _hubCurrentFile is written in advance by updateActiveNav, more reliable than pathname
        const f = String(_hubCurrentFile);
        if(f.indexOf('plans-hub') === 0) return render(), true;
        if(f.indexOf('study') === 0) return render(), true;
        if(f.indexOf('me') === 0) return render(), true;
      }
      return false;
    };
    if(tryRender()) return;
    const iv = setInterval(function(){
      tries++;
      if(tryRender()){ clearInterval(iv); return; }
      if(tries > 40){ clearInterval(iv); render(); }   // Fallback: better to show 'configuration error' than a blank screen
    }, 100);
  }
  if(document.readyState !== 'loading') boot();
  else document.addEventListener('DOMContentLoaded', boot);

  /* ---- 🔴 10/4 18:50 The must-answer question for cross-group soft navigation (probe confirmed) ----
     The previous version only rendered inside boot() and bound a few events, so:
       study.html -> click 'Plans' at the bottom -> plans-hub.html
       **What lands on screen is still the 'Learning' content** (h1=Learning, 4 cards) — because
       ① soft navigation only replaces <main>; the card list inside the old group's hubGroupRoot is still there;
       ② hubgroup.js is an IIFE; during soft navigation it does get eval'd again, but at that moment
          the 'hostGroup can recognize the group' check in boot() is not yet true (pushState not complete) -> falls into the fallback branch.
     The correct fix: register 're-render when the group changes' once with a **global singleton** (the window.__HUBG_WATCH marker prevents duplicates),
     watch <main>'s subtree changes — when jumping between group pages the root gets replaced/reused, and this catches all of it and repaints. */
  if(!window.__HUBG_WATCH){
    window.__HUBG_WATCH = true;
    let lastGroup = null;
    const repaint = function(){
      const root = document.getElementById('hubGroupRoot');
      if(!root) return;                 // Not a group page -> ignore
      const g = hostGroup();
      const shown = root.getAttribute('data-shown-group') || null;
      // Condition: the group is recognized AND (the group changed OR the cards haven't been drawn yet)
      if(g && (g !== lastGroup || g !== shown || !root.querySelector('.hg-card, .ln-hero, .me-id, .su-plan-today'))){
        lastGroup = g;
        render();
      }
    };
    window.addEventListener('popstate', function(){ setTimeout(repaint, 0); });
    window.addEventListener('hub:page-shown', function(){ setTimeout(repaint, 0); });
    /* After a role refresh the sidebar gets rebuilt, and the common cards on the 'Mine' group page must also be redrawn for the new role;
       clear lastGroup directly so the existing repaint condition runs one full render. */
    window.addEventListener('hub:role', function(){ lastGroup = null; setTimeout(repaint, 0); });
    document.addEventListener('visibilitychange', function(){ if(!document.hidden) repaint(); });
    try{
      const main = document.querySelector('main');
      if(main && window.MutationObserver){
        new MutationObserver(function(){ setTimeout(repaint, 0); })
          .observe(main, { childList:true, subtree:true });
      }
    }catch(e){}
    // Also run once for the first screen
    setTimeout(repaint, 0);
  }
})();
