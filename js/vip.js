/* === Member center (10/1 paid-plan first batch) ===
   The page skeleton is in vip.html; this file handles only two things:
   ① Render the price cards per Pricing.VIP_PLANS (since 10/12 the price data has moved to js/pricing.js — the site's only front-end source)
   ② Query /api/auth vip_status in real time to render the top status card (membership follows the account, not cached locally — expired status must be accurate)
   ⚠️ To change prices, edit js/pricing.js; price literals must never appear in this file again (pinned by tests/_probe_price_ref_1012.cjs). */

/* Free-quota wording: moved to pricing.js (FREE_AI_DESC).
   🔴 Do not declare a same-named const here — pricing.js and this file are in the same global scope, and a duplicate const declaration would directly
   kill the whole vip.js (hit this in practice on 10/12: cards / matrix / status card all stopped rendering, reporting Identifier has already been declared).
   To read it, fetch it dynamically: window.Pricing ? Pricing.FREE_AI_DESC : fallback literal. */
function freeAiDesc(){
  return (window.Pricing && window.Pricing.FREE_AI_DESC) || '写作批改每月 3 篇 · 其他 AI 每周 5 次 · 口语模考与高耗 AI 会员专属';
}


const VIP_ICON_GOLD = '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="#eab308" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M9.5 9L12 3l2.5 6M12 21L9.5 9M12 21l2.5-12"/></svg>';

ready(() => {
  renderVipPlans();
  renderVipMatrix();   // 10/12 batch 1: the comparison table is rendered by pricing.js (the original static table moved in)
  renderVipSemi();     // VIP-SEMI-1 (10-25): the activation area uses the "one screen, two steps" semi-self-service flow (the old renderVipHowPrice is retired)
  loadVipStatus();
});

/* ---------- comparison matrix (the 9-row wording of the original static table in vip.html, moved into pricing.js row by row equivalently) ---------- */
function renderVipMatrix(){
  const box = document.getElementById('vipMatrix');
  if(!box || !window.Pricing) return;
  Pricing.renderMatrix(box);
  /* KIMI-P5-5 (10-26): the draft calls the comparison table .kv-compare, while the shared layer js/pricing.js renders a bare <table>.
     Here we only add the class name so the draft's styles can hook on; no styles/logic are changed (the table body is still rendered by pricing.js). */
  const __kvT = box.querySelector('table');
  if(__kvT && !__kvT.classList.contains('kv-compare')) __kvT.classList.add('kv-compare');
}

/* ---------- activation method: one screen, two steps, semi-self-service (VIP-SEMI-1 · 10-25) ----------
   The form she approved: pick a tier → copy a line and go transfer → click "I've transferred". The amount itself is the order (the three tiers' prices are naturally mutually exclusive);
   no order number is generated. Constraints (red lines in the build spec):
   🔴 Prices always come from Pricing.VIP_PLANS; zero price literals in this function (the wording pinned by _probe_price_ref);
   🔴 The submission reuses /api/feedback — the exact same request body / rate limiting / login-state semantics as the feedback.js popup; zero new endpoints;
   🔴 Don't write membership state: activation is still done by the site admin via vip_grant on the admin console (the feedback row has a prefilled "go activate membership").
   The collection account is the only constant; if she changes the payment method, only this one line changes. */


function renderVipSemi(){
  const root = document.getElementById('vipSemi');
  if(!root) return;                       // Page structure isn't ready (shouldn't happen in theory; defensive fallback)

  let cur = 'month';                      // Default to the 30-day card (build spec §2: the primary tier)
  const loggedIn = !!(DATA.settings && DATA.settings.syncCode && typeof authToken === 'function' && authToken());
  const acct = (DATA.settings && DATA.settings.syncCode) || '';

  /* ---- Tier cards: the HTML keeps only the skeleton; price / name / daily average all come from VIP_PLANS ---- */
  const plansBox = document.getElementById('semiPlans');
  if(plansBox && window.Pricing){
    plansBox.innerHTML = Pricing.VIP_PLANS.map(p =>
      '<button class="semi-plan kv-plan' + (p.id === cur ? ' on' : '') + '" data-semi="' + p.id + '" type="button">'
      + '<span class="nm kv-nm">' + escapeHtml(p.name) + (p.id === 'week' ? '<span class="tag kv-tag">新人</span>' : '') + '</span>'
      + '<span class="pr kv-pr"><b>¥' + escapeHtml(p.price) + '</b>'
      + (p.orig ? '<s>¥' + escapeHtml(p.orig) + '</s>' : '') + '</span>'
      + '<span class="pd kv-pd">' + escapeHtml(p.perDay) + '</span>'
      + '</button>'
    ).join('');
    plansBox.querySelectorAll('button[data-semi]').forEach(b =>
      b.addEventListener('click', () => {
        cur = b.getAttribute('data-semi');
        plansBox.querySelectorAll('button[data-semi]').forEach(x => x.classList.toggle('on', x === b));
        renderSlip();
      }));
  }

  /* ---- Transfer line: the amount follows the tier ----
     10-26 VIP-NOCOPY-1 (her words at 22:3x): "Most people open the page on a computer and then pay on their phone.
     With phone payment it's inconvenient to copy the order, so don't write this copy, and don't make this copy button either.
     Just note it next to it: when paying, put your own email in the remark, and it will definitely be activated within 24 hours; if not, contact the site admin."
     → Delete the copy button and all copy logic (including the browser-native popup fallback — keeping a copy function nobody calls is dead code),
       and change the copy to the "remark your own email" wording: in the signed-in state, show her email directly (she knows her own account anyway). ---- */
  function renderSlip(){
    const el = document.getElementById('semiTxt');
    const p = (window.Pricing && Pricing.VIP_PLANS.find(x => x.id === cur)) || null;
    if(!el) return;
    /* Signed-in state: show her own email (DATA.settings.syncCode is her login account)
       Not signed in: show no email at all (we don't know who she is) */
    const acct = loggedIn ? ((DATA && DATA.settings && DATA.settings.syncCode) || '') : '';
    const mail = acct ? '你的邮箱 <b>' + escapeHtml(acct) + '</b>' : '你自己的邮箱';
    el.innerHTML = '扫上方收款码转 <b>' + (p ? escapeHtml('¥' + p.price) : '') + '</b>，付款时在备注里填上'
      + mail + '。<br>'
      + '24 小时内开通；超过 24 小时没开，把转账截图发给'
      + '<a href="#" data-fb-open class="kv-link">站长</a>。';
  }
  renderSlip();

  /* ---- Signed-in state branch: button group and copy ---- */
  const actsLogged = document.getElementById('semiActsLogged');
  const actsGuest  = document.getElementById('semiActsGuest');
  const lb = document.getElementById('semiLb');
  if(loggedIn){
    if(actsLogged) actsLogged.hidden = false;
    if(actsGuest)  actsGuest.hidden = true;
    /* 10-26 VIP-NOCOPY-1: the small label here was originally worded specifically to go with the copy button;
       the copy button is deleted (her point: copying from phone payment to computer is useless), changed to "scan this code to transfer". */
    if(lb) lb.textContent = '扫这个码转账';
  }else{
    if(actsLogged) actsLogged.hidden = true;
    if(actsGuest)  actsGuest.hidden = false;
    if(lb) lb.textContent = '先登录，再转账';
  }

  /* 10-26 VIP-NOCOPY-1: copy button and all copy logic removed (she at 22:3x:
     "With mobile payment, copying the order isn't convenient — don't write this copy text and don't add this copy button").
     The original copy-button handler + clipboard fallback function + native dialog fallback were all removed; no dead code left behind. */

  /* ---- Having trouble: open the site's existing feedback sheet (feedback.js exposes openFeedbackSheet) ---- */
  ['semiHelp', 'semiHelp2'].forEach(id => {
    const b = document.getElementById(id);
    if(b) b.addEventListener('click', () => {
      if(typeof window.openFeedbackSheet === 'function') window.openFeedbackSheet();
    });
  });

  /* ---- I've transferred: submit a feedback entry (reuses /api/feedback); on success the whole card switches to the completed state ---- */
  const doneBtn = document.getElementById('semiDone');
  if(doneBtn){
    doneBtn.addEventListener('click', async () => {
      const plan = (window.Pricing && Pricing.VIP_PLANS.find(x => x.id === cur)) || null;
      const amount = plan ? ('¥' + plan.price) : '';
      const planName = plan ? plan.name : '';
      const text = '会员订单 ' + amount + '（' + planName + '）\n账号：' + (acct || '未登录') + '\n来源：vip.html 半自助';
      const headers = { 'Content-Type': 'application/json' };
      const tok = (typeof authToken === 'function' && authToken()) || '';
      if(tok) headers['X-Session'] = tok;   // Include auth state → the admin feedback row shows acct directly, so the user doesn't have to report the account again
      doneBtn.disabled = true; doneBtn.textContent = '提交中…';
      try{
        const res = await fetch('/api/feedback', {
          method: 'POST', headers,
          body: JSON.stringify({
            text: text,
            imgs: [],                                   // No image attached: one KV write, lightweight
            contact: acct || '',
            page: 'vip.html',
            env: {
              w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1,
              ua: navigator.userAgent, dark: document.documentElement.getAttribute('data-theme') === 'dark',
              tz: (Intl.DateTimeFormat().resolvedOptions().timeZone || ''),
            },
          }),
        });
        const j = await res.json().catch(() => null);
        if(!res.ok || !j || !j.ok){
          doneBtn.disabled = false; doneBtn.textContent = '我已转账';
          alert((j && j.msg) || ('提交失败（HTTP ' + res.status + '），请稍后再试；急事可点「遇到问题」直接找我'));
          return;
        }
        /* Completed state: order summary (amount · tier · account) — amount/tier still come from VIP_PLANS, zero literals */
        const oid = document.getElementById('semiOid');
        if(oid) oid.textContent = amount + ' · ' + planName + ' · 账号 ' + (acct || '未登录');
        root.hidden = true;
        const doneCard = document.getElementById('semiDoneCard');
        if(doneCard) doneCard.hidden = false;
        const back = document.getElementById('semiBack');
        if(back) back.addEventListener('click', () => {
          doneCard.hidden = true; root.hidden = false;
          doneBtn.disabled = false; doneBtn.textContent = '我已转账';
        });
      }catch(e){
        doneBtn.disabled = false; doneBtn.textContent = '我已转账';
        alert('网络异常，提交没成功。稍后再试一次；急事可点「遇到问题」直接找我。');
      }
    });
  }
}

/* ---------- Price card ---------- */
function renderVipPlans(){
  const box = document.getElementById('vipPlans');
  if(!box) return;
  // 10/2 she approved: recommendation copy dynamically picks the card by remaining days (≤7 days → 7-day card / 8-30 → 30-day card / >30 → 90-day card), no longer fixed on the 30-day card
  const exam = (typeof nextExamDate === 'function') ? nextExamDate() : null;
  let daysLeft = 0;
  if(exam && !exam.passed && exam.raw){
    const ed = new Date(exam.raw + 'T00:00:00');
    const t0 = new Date(); t0.setHours(0,0,0,0);
    const v = Math.round((ed - t0) / 86400000);
    if(!isNaN(v) && v > 0) daysLeft = v;
  }
  const recId = daysLeft > 0 ? (daysLeft <= 7 ? 'week' : (daysLeft <= 30 ? 'month' : 'quarter')) : '';
  // Card DOM/copy are produced uniformly by pricing.js (class-based styles in common.css); the featured 30-day card is the position decided in the 10/2 plan B
  if(window.Pricing) Pricing.renderPlanCards(box, { featured:'month', recId:recId, recDays:daysLeft });
}

/* KIMI-P5-5 (10-26) · new loadVipStatus: only wraps .kv-status on the outer layer per the mockup (since 11-04 .kv-kicker is deleted),
   the three states' content, wording and interactions are unchanged line for line. Written into this file then assembled, to avoid template-string escaping traps inside scripts. */

/* ---------- Status card: not logged in / membership active / free tier ----------
   KIMI-P5-5 (10-26): the outer layer wraps .kv-status per the mockup (3px brand edge on the left + large title slot);
   11-04 EYEBROW-VIP-REMOVE-1: the .kv-kicker English eyebrow above (MEMBERSHIP · current status) has been deleted —
   she ordered on 11-04 "no more of that pointless title at the top of every page"; the only English decorative eyebrows site-wide were this one + the two on plans/review (deleted in v770),
   the three states' content, wording and interactions are unchanged line for line — only an extra wrapper layer was added so the mockup's two baselines match. */
async function loadVipStatus(){
  const box = document.getElementById('vipHero');
  if(!box) return;
  if(!authToken()){
    box.innerHTML = `
      <div class="kv-status">
        <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
          ${VIP_ICON_GOLD}
          <div style="flex:1;min-width:200px">
            <div style="font-weight:700;font-size:16px">先登录，再开通会员</div>
            <div class="muted" style="font-size:13px;margin-top:4px">会员跟账号走；没有账号的话，用邀请码注册即可。</div>
          </div>
          <a class="btn btn-primary" href="login.html" style="text-decoration:none">去登录 / 注册</a>
        </div>
      </div>`;
    return;
  }
  box.innerHTML = '<div class="kv-status"><div class="muted" style="font-size:13px">正在查询会员状态…</div></div>';
  let vip = null, acct = '';
  try{
    const j = await authApiPost({ action:'vip_status', token: authToken() });
    vip = j.vip || null;
    acct = j.acct || '';
  }catch(e){
    if(e && e.code === 'unauthorized'){
      box.innerHTML = `
        <div class="kv-status">
          <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
            ${VIP_ICON_GOLD}
            <div style="flex:1;min-width:200px">
              <div style="font-weight:700;font-size:16px">登录已过期</div>
              <div class="muted" style="font-size:13px;margin-top:4px">请到「设置 → 云端同步」重新登录后查看会员状态。</div>
            </div>
            <a class="btn" href="settings.html" style="text-decoration:none">去设置</a>
          </div>
        </div>`;
      return;
    }
    box.innerHTML = '<div class="kv-status"><div class="muted" style="font-size:13px">会员状态查询失败，请稍后刷新重试。</div></div>';
    return;
  }
  if(vip && vip.expire){
    /* expire handles two forms: milliseconds (issued by login/vip_status) and a YYYY-MM-DD string (legacy fallback).
       ⭐ Permanent member (she on 10/1: the site owner himself) expire=9999999999999 → shows "Permanently valid", no expiry date.
       (Also fixed an existing bug: milliseconds were parsed as a string date, so normal members' expiry date always displayed Invalid Date.) */
    const PERM = typeof vip.expire === 'number' && vip.expire >= 4102444800000;   // ≥ 2100-01-01 is treated as permanent
    let datePart;
    if(PERM){
      datePart = '永久有效';
    } else {
      const d = (typeof vip.expire === 'number') ? new Date(vip.expire) : new Date(String(vip.expire) + 'T00:00:00');
      const left = Math.max(1, Math.ceil((d.getTime() - Date.now()) / 86400000));
      datePart = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' 到期（还剩 ' + left + ' 天）';
    }
    box.innerHTML = `
      <div class="kv-status">
        <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
          ${VIP_ICON_GOLD}
          <div style="flex:1;min-width:200px">
            <div style="font-weight:700;font-size:16px">会员生效中 · ${escapeHtml(acct)}</div>
            <div class="muted" style="font-size:13px;margin-top:4px">${datePart} · 轻量 AI 不限用，重度按功能额度</div>
          </div>
          <span class="badge" style="background:var(--primary);color:var(--on-primary)">VIP</span>
        </div>
      </div>`;
  } else {
    box.innerHTML = `
      <div class="kv-status">
        <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
          ${VIP_ICON_GOLD}
          <div style="flex:1;min-width:200px">
            <div style="font-weight:700;font-size:16px">当前是免费版${acct ? ' · ' + escapeHtml(acct) : ''}</div>
            <div class="muted" style="font-size:13px;margin-top:4px">全部学习功能可用；免费体验：${escapeHtml(freeAiDesc())}；会员轻量 AI 不限用，重活按功能额度。</div>
          </div>
          <button class="btn btn-primary" id="vipGoPlans">升级会员</button>
        </div>
      </div>`;
    const g = document.getElementById('vipGoPlans');
    if(g) g.addEventListener('click', () => {
      const t = document.getElementById('vipPlans');
      if(t) t.scrollIntoView({ behavior:'smooth', block:'start' });
    });
  }
}
