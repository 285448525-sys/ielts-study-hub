/* === The single front-end source of pricing data (established 10/12, site-wide design overhaul batch 1) ===
   To change prices, touch only this file: change the numbers in VIP_PLANS → all site price cards / locked-state buttons / quota hints / pricing page follow automatically.
   🔴 No other file may contain price literals (¥19/¥69/¥129); except the 3 guard fallback literals collected in batch 3,
      and those 3 are pinned by tests/_probe_price_ref_1012.cjs to "when Pricing is loaded, values must come from here".
   Companion note: the server-side functions/api/ai.js has 7 spots where prices are hardcoded in copy (the price-change checklist is in the comment near L240 of that file).

   Tier structure = the three tiers from the original js/vip.js L17-21 moved in unchanged (her business decision, approved 10/2: 7 days 29→new-user 19 / 30 days main offer 69 /
   90 days anchor 129; the annual card was cut — candidate demand disappears with the exam date). perDay/save are display fields; remember to sync them when changing prices. */
const VIP_PLANS = [
  { id:'week',    name:'7 天卡',  price:'19',  orig:'39', unit:'7 天',  perDay:'≈ 2.7 元/天', save:'', tag:'新人首购 ¥19' },
  { id:'month',   name:'30 天卡', price:'69',  orig:'',   unit:'30 天', perDay:'≈ 2.3 元/天', save:'', tag:'主推 · 冲刺首选' },
  { id:'quarter', name:'90 天卡', price:'129', orig:'',   unit:'90 天', perDay:'≈ 1.4 元/天', save:'', tag:'' },
];

/* Free-quota rule: writing correction 3 essays per month · other AI 5 times per week · speaking mock exams and high-cost AI are members-only */
const FREE_AI_DESC = '写作批改每月 3 篇 · 其他 AI 每周 5 次 · 口语模考与高耗 AI 会员专属';

/* Comparison matrix (17 entries = the full table from prototype membership-pricing-page_ielts.html L446-549, moved in entry by entry).
   Structure: cat category + rows[{label, sub?, free, vip}].
   free/vip value semantics (renderMatrix is responsible for converting to DOM):
     'yes'    = ✓ fully available
     'lock'   = 🔒 members-only
      'text:x' = display text x directly (e.g. "10 sessions per week", "5 times per month")
     'dash'   = — (not applicable)
   🔴 Rule red line (violation = rework): no "Band" or "official IELTS guarantee" wording; price numbers always come from VIP_PLANS fields. */
const VIP_MATRIX = [
  { cat:'学习功能（会员不独占）', rows:[
    { label:'全部学习功能', sub:'单词 · 句子 · 口语题库 · 写作 · 回顾', free:'yes', vip:'yes' },
    { label:'每日清单与备考计划', sub:'手动排 + 手动打勾', free:'yes', vip:'yes' },
    { label:'计时与学习时长统计', sub:'番茄钟、暂停续记、模块归属', free:'yes', vip:'yes' },
    { label:'语料听写 / 长难句', free:'yes', vip:'yes' },
  ]},
  { cat:'AI 能力（这里才是会员的核心）', rows:[
    { label:'口语模考', sub:'AI 出题 + 评分 + 四维报告', free:'lock', vip:'text:每周 <b>10</b> 场' },
    /* W-FREE-4 (10-25): she approved "the writing page is free for everyone" — the free column changes from 🔒 to "3 essays per month".
       🔴 This 3 must match the AI_FREE_WRITING_TOTAL default in functions/api/ai.js (also 3 there);
          if she changes the environment variable later, this must follow, otherwise the page says 3 times while a different number is actually given. */
    { label:'写作批改', sub:'四项评分 + 逐句点评', free:'text:每月 <b>3</b> 篇', vip:'text:<b>不限篇</b>' },
    /* W-FREE-4: the template library is now fully free (W-FREE-3 removed the lock) → both the free column and the member column are green checkmarks, no more "unlock" text. */
    { label:'作文模板库', sub:'全部模板', free:'yes', vip:'yes' },
    { label:'串题素材生成', sub:'P2 一稿串多题 · AI 定制', free:'lock', vip:'text:每月 <b>5</b> 次' },
    { label:'完整备考计划生成', sub:'AI 排周，落地到每日清单', free:'lock', vip:'text:每月 <b>5</b> 次' },
    { label:'换季重映射 / 整套素材生成 / 深度诊断', sub:'比较耗算力的功能各自单独计', free:'lock', vip:'text:每项每月 <b>5</b> 次' },
    { label:'其他 AI 辅助', sub:'翻译 · 长难句解析 · 智能分配 · 口语诊断 · 听写检查', free:'text:每周共享 <b>5</b> 次', vip:'text:<b>不限次</b>' },
  ]},
  { cat:'数据与设备', rows:[
    { label:'多设备云同步', sub:'全部学习数据，不限量、不收费', free:'text:✓ 永久免费', vip:'yes' },
    { label:'学习数据导出', free:'yes', vip:'yes' },
    { label:'会员身份跟账号走', sub:'换设备登录自动生效', free:'dash', vip:'yes' },
  ]},
  { cat:'体验与支持', rows:[
    { label:'新功能抢先体验', free:'dash', vip:'text:<b>会员优先</b>' },
    { label:'专属主题 / 深度专注 / 效率报告', free:'dash', vip:'text:<span class="muted">持续更新中</span>' },
    { label:'额度用完时的提示', sub:'不弹窗、不自动跳页，不打断你手上那题', free:'yes', vip:'yes' },
    { label:'联系站长', sub:'微信直接发，问什么都回', free:'yes', vip:'yes' },
  ]},
];

/* ---------- copy getter (for dynamic concatenation; callers must not write literals themselves) ----------
   The week series uses special wording (marketing wording she approved on 10/2); other tiers simply give "name ¥price". */
function priceText(key){
  const p = VIP_PLANS.find(x => x.id === 'week') || VIP_PLANS[0];
  switch(key){
    case 'week':         return '¥' + p.price;                          // ¥19
    case 'weekOrig':     return '¥' + (p.orig || p.price);              // ¥39
    case 'weekFirst':    return '首购 ¥' + p.price + ' 起';              // first purchase from ¥19
    case 'weekBtn':      return '周卡 ¥' + p.price;                     // weekly card ¥19
    case 'weekUnlimited':return '周卡首购 ¥' + p.price + ' 轻量 AI 不限用';
    case 'month':        return '30 天卡 ¥' + (VIP_PLANS[1] || p).price;
    case 'quarter':      return '90 天卡 ¥' + (VIP_PLANS[2] || p).price;
    default:             return '¥' + p.price;
  }
}
/* Widget: "first purchase ¥19 · original price ¥39" (shows only the current price when orig is absent). Used for dynamic copy slots such as the VIP activation methods. */
function priceChip(id){
  const p = VIP_PLANS.find(x => x.id === id);
  if(!p) return '';
  return escapeHtml('¥' + p.price) + (p.orig ? ' <span class="muted">· 原价 ¥' + escapeHtml(p.orig) + '</span>' : '');
}

/* ---------- price card (shared by vip.html and pricing.html; class-based, inline styles forbidden) ----------
   The output DOM is equivalent to the original inline version in vip.js: card count/copy/badge/button data-vbuy all unchanged (zero-visual-change acceptance point).
   opts.featured sets the featured card id (default month); with opts.freeCard=true an extra free-version card is rendered (for the pricing page).
   opts.recId/opts.recDays control the "N days until the exam, X covers it exactly" recommendation row (not rendered when absent). */
function renderPlanCards(box, opts){
  if(!box) return;
  opts = opts || {};
  const featuredId = opts.featured || 'month';
  const recId = opts.recId || '', recDays = opts.recDays || 0;
  const cards = [];
  if(opts.freeCard){
    cards.push('<div class="plan-card plan-card--free">'
      + '<div class="plan-name">免费版</div>'
      + '<div class="plan-price"><span class="plan-price-num">¥0</span><span class="plan-price-unit">/ 永久</span></div>'
      + '<div class="plan-perday muted">不设试用期 · 不绑卡</div>'
      + '<ul class="plan-list muted">'
      + '<li>全部学习功能（单词/句子/口语/写作/回顾）</li>'
      + '<li>每日清单 + 手动打勾</li>'
      + '<li>多设备云同步与导出，永久免费</li>'
      + '<li>AI 免费体验：' + escapeHtml(FREE_AI_DESC) + '</li>'
      + '</ul>'
      + '<a class="btn plan-buy" href="' + (opts.freeHref || 'home.html') + '">先按免费版用</a>'
      + '</div>');
  }
  VIP_PLANS.forEach(p => {
    const featured = p.id === featuredId;
    const isRec = p.id === recId && recDays > 0;
    const recTxt = isRec ? '距你的考试还有 ' + recDays + ' 天，' + p.name + '刚好覆盖 →' : '';
    cards.push('<div class="plan-card' + (featured ? ' plan-card--featured' : '') + '">'
      + (p.tag ? '<span class="plan-badge">' + escapeHtml(p.tag) + '</span>' : '')
      + '<div class="plan-name">' + escapeHtml(p.name) + '</div>'
      + '<div class="plan-price"><span class="plan-price-num">¥' + escapeHtml(p.price) + '</span>'
      + '<span class="plan-price-unit">/ ' + escapeHtml(p.unit) + '</span>'
      + (p.orig ? '<span class="plan-price-orig muted">¥' + escapeHtml(p.orig) + '</span>' : '')
      + '</div>'
      + '<div class="plan-perday muted">' + escapeHtml(p.perDay)
      + (p.save ? ' · <b class="plan-save">' + escapeHtml(p.save) + '</b>' : '') + '</div>'
      + '<ul class="plan-list muted">'
       + '<li>轻量 AI 不限用，重活按功能额度</li>'
      + '<li>会员专属功能（上线即用）</li>'
      + '<li>跟账号走，多设备通用</li>'
      + '</ul>'
      + (recTxt ? '<div class="plan-rec">' + escapeHtml(recTxt) + '</div>' : '')
      /* P2-VIP-DEL (10-27): the original <button data-vbuy> "Activate now" → clicking it scrolled to the activation-methods card #vipHowto.
         After the activation-methods card (tiers + dual codes + I've transferred) was moved wholesale to the new page pay.html, "scroll over" had no landing point left,
         so this is changed to a direct-jump link. <a> instead of <button>: an a href is naturally right-clickable / new-tab / keyboard-accessible.
         🔴 The parameter value takes p.id (week / month / quarter, from VIP_PLANS above), not the draft's 7d/30d/90d.
         ⚠️ This file is shared by the vip / materials / speaking / admin four pages → after changing it, walk through all four pages. */
      + '<a class="btn' + (featured ? ' btn-primary' : '') + ' plan-buy" href="pay.html?plan=' + encodeURIComponent(p.id) + '">立即开通</a>'
      + '</div>');
  });
  box.innerHTML = cards.join('');
}

/* ---------- comparison matrix (vip.html rule vs pricing.html rule) ----------
   opts.legacy=true: exactly reproduces the 9 content rows of vip.html's original static table (learning features 1 + AI 5 + data and devices 3,
   experience and support categories not rendered) — the old page's content neither grows nor shrinks out of thin air.
   Default is the full 17 rows (for the pricing page). See the VIP_MATRIX comment for free/vip semantics.
   ⚠️ legacy's free/vip values follow the original static table and are not equivalent to the same rows in the full version (the original table merged "essay template library" into the AI 5 rows,
   so legacy mode takes the first 5 AI entries = speaking mock exam / writing correction / question-linking material / complete prep plan / other assistance, matching the original table).
    ⚠️ W-FREE-4 (10-25): she approved "the writing page is free for everyone" → writing correction free changes from lock to 3 essays per month,
      essay template library free changes from lock to yes. The five legacy rows are **untouched** (they are the historical comparison baseline). */
function _cellHtml(v, col){
  if(v === 'yes')  return '<td class="' + col + ' yes"><svg aria-label="支持"><use href="#i-check"/></svg></td>';
  if(v === 'lock') return '<td class="' + col + ' no"><svg aria-hidden="true"><use href="#i-lock"/></svg>会员专属</td>';
  if(v === 'dash') return '<td class="' + col + ' dash">—</td>';
  if(typeof v === 'string' && v.indexOf('text:') === 0) return '<td class="' + col + '">' + v.slice(5) + '</td>';
  return '<td class="' + col + ' dash">—</td>';
}
function renderMatrix(box, opts){
  if(!box) return;
  opts = opts || {};
  let rows = [];
  VIP_MATRIX.forEach(sec => {
    let list = sec.rows;
    if(opts.legacy){
      // vip.html original-table rule: the learning-features category has only the 1st entry (the original table merged 4 entries into one row "all learning features"),
      // AI category first 5 entries, data and devices first 3 entries, experience and support not rendered
      if(sec.cat.indexOf('学习功能') === 0) list = sec.rows.slice(0, 1);
      else if(sec.cat.indexOf('AI') === 0) list = sec.rows.slice(0, 5);
      else if(sec.cat.indexOf('数据与设备') === 0) list = sec.rows.slice(0, 3);
      else return;
    }
    rows.push('<tr class="cat"><th colspan="3" scope="colgroup">' + escapeHtml(sec.cat) + '</th></tr>');
    list.forEach(r => {
      rows.push('<tr><th scope="row">' + escapeHtml(r.label)
        + (r.sub ? '<small>' + escapeHtml(r.sub) + '</small>' : '') + '</th>'
        + _cellHtml(r.free, 'free') + _cellHtml(r.vip, 'c3') + '</tr>');
    });
  });
  box.innerHTML = '<div class="mx-scroll" tabindex="0" role="region" aria-label="功能对比表，可横向滚动">'
    + '<table><caption class="sr">免费版与会员功能对比矩阵</caption>'
    + '<thead><tr><th scope="col">功能</th><th scope="col">免费版</th><th scope="col" class="c3">会员</th></tr></thead>'
    + '<tbody>' + rows.join('') + '</tbody></table></div>'
    + '<div class="mx-foot">'
    + '<span><svg aria-hidden="true"><use href="#i-check"/></svg>勾 = 完整可用</span>'
    + '<span><svg aria-hidden="true"><use href="#i-lock"/></svg>锁 = 会员专属</span>'
    + '<span>小屏可左右滑动表格，首列固定</span>'
    + '</div>';
}

window.Pricing = { VIP_PLANS, VIP_MATRIX, FREE_AI_DESC, priceChip, priceText, renderPlanCards, renderMatrix };
