/* pay.html business script · PAY-01 A-tier manual-payment order loop (2026-12-15)
   Flow: choose a plan → /api/order create (server-side pricing) → show order number / amount due / payment QR code
        → fill in the payment note + choose WeChat/Alipay → "I've transferred" submit → show status and poll get
        → after the site owner does admin_confirm in the backend, membership activates automatically.

   🔴 Hard constraints:
   ① Zero price literals: plan names and prices all read VIP_PLANS from js/pricing.js (the same copy as the membership page);
      this file contains no ¥ numbers — changing prices touches only pricing.js in one place (the server has its own functions/api/_vip.js PLANS).
   ② Amount and order status **trust only server return values**: the amount passed when creating an order is only for validation (a stale cached page gets rejected with 422);
      the order amount / status shown on the page always come from the order field of create / submit / get / my_orders.
   ③ token uses the site's single standard, localStorage.hub_auth_token, sent via the X-Session header (same as common-sync).
   ④ Conservative polling: once every 12 seconds, stops when the page is not visible, polls only unfinished orders (pending / submitted), stops at a terminal state.

   ⚠️ Relationship with soft navigation: this page is brought in by soft navigation, and pay.html itself references data-shell="top" and the full shared shell;
      ready() is provided by common.js, and scripts execute in defer order after common-*. Re-entering this page via soft navigation re-runs it,
      so state hangs on window.__payState and event binding checks a flag, avoiding duplicate timers / duplicate listeners. */

/* Plan fallback default = month (30 days, the site's flagship plan). Real data always comes from VIP_PLANS. */
var PAY_DEFAULT_PLAN = 'month';
/* Polling interval: a conservative 12 seconds to avoid burning KV read quota; stops when the page is not visible. */
var PAY_POLL_MS = 12000;
var PAY_ORDERS_SHOW = 8;

var PAY_STATUS = {
  pending:   { t: '待付款',        c: 'st-pending' },
  submitted: { t: '已提交 · 等确认', c: 'st-submitted' },
  paid:      { t: '已开通',        c: 'st-paid' },
  refunded:  { t: '已退款',        c: 'st-refunded' },
  canceled:  { t: '已取消',        c: 'st-canceled' }
};

/* Reuse the same state when re-entering via soft navigation (timers/orders aren't lost), avoiding stacked duplicate timers. */
var payState = window.__payState || (window.__payState = {
  token: null,         /* Login token corresponding to the currently displayed data: clear old orders when switching accounts / logging out */
  plan: null,          /* Currently selected plan (from URL ?plan= or the plan of an unfinished order) */
  order: null,         /* Currently displayed order (all fields come from the server) */
  orders: [],          /* Most recent order from my_orders */
  ordersLoaded: false, /* Whether the order list has a server answer yet (don't show "no orders yet" before it arrives) */
  ordersError: false,  /* Failed to load the order list (show retry instead of a fake empty list) */
  vip: null,           /* Membership status returned by my_orders / me */
  vipLoaded: false,    /* Whether membership status has a server answer yet (don't show "Free plan" before it arrives) */
  vipError: false,     /* Failed to load membership status (network-type error); show retry instead of a fake status */
  me: null,            /* Account info returned by /api/auth action:'me' */
  creating: false,
  submitting: false,
  pollBusy: false,
  pollTimer: null,
  channel: 'wechat_native',  /* wechat_native (automatic QR scan) | manual (manual transfer) */
  codeUrl: ''                /* WeChat Native code_url of the current order; lives in memory only */
});
/* After switching accounts / logging out / re-login the token changes: the old account's orders must not remain on the page.
   (Switching accounts on the same device is the easiest privacy leak to miss; cleared uniformly here at entry and on 401.) */
function payResetAccountState(){
  payState.order = null;
  payState.orders = [];
  payState.ordersLoaded = false;
  payState.ordersError = false;
  payState.vip = null;
  payState.vipLoaded = false;
  payState.vipError = false;
  payState.me = null;
  payState.codeUrl = '';
  payRenderNativeQr();
  payStopPoll();
}

/* ---------- Helpers ---------- */
function payEsc(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}
function payPad(n){ return (n < 10 ? '0' : '') + n; }
function payDate(ts){
  var n = Number(ts) || 0;
  if(!n) return '—';
  try{
    var d = new Date(n);
    return d.getFullYear() + '-' + payPad(d.getMonth() + 1) + '-' + payPad(d.getDate()) +
      ' ' + payPad(d.getHours()) + ':' + payPad(d.getMinutes());
  }catch(e){ return '—'; }
}

/* Get plan data: prefer VIP_PLANS (the single frontend source of truth); return null when missing. */
function payPlanOf(key){
  try{
    if(typeof VIP_PLANS === 'undefined' || !Array.isArray(VIP_PLANS)) return null;
    var k = key || PAY_DEFAULT_PLAN;
    var hit = null;
    for(var i = 0; i < VIP_PLANS.length; i++){
      if(VIP_PLANS[i] && VIP_PLANS[i].id === k){ hit = VIP_PLANS[i]; break; }
    }
    if(!hit){
      for(var j = 0; j < VIP_PLANS.length; j++){
        if(VIP_PLANS[j] && VIP_PLANS[j].id === PAY_DEFAULT_PLAN){ hit = VIP_PLANS[j]; break; }
      }
    }
    return hit;
  }catch(e){ return null; }
}
/* Read plan from the URL parameter (invalid values fall back to the default plan; no error, no blank screen) */
function payPlanKeyFromUrl(){
  try{
    var v = new URL(location.href).searchParams.get('plan');
    if(v && payPlanOf(v)) return v;
  }catch(e){}
  return PAY_DEFAULT_PLAN;
}
function payCurrentPlanKey(){ return payState.plan || payPlanKeyFromUrl(); }

/* Login state: the site's single standard = localStorage.hub_auth_token (common-sync's authToken). */
function payToken(){
  try{
    if(typeof authToken === 'function') return authToken() || '';
    return localStorage.getItem('hub_auth_token') || '';
  }catch(e){ return ''; }
}
function payIsLoggedIn(){ return !!payToken(); }

/* Whether the server-side order is still "unfinished" (submittable/pollable). */
function payIsActive(o){ return !!(o && (o.status === 'pending' || o.status === 'submitted')); }
/* Users can only cancel orders whose payment info hasn't been submitted yet. After submitted the money may already be transferred,
   which must be handled by the site owner reconciling accounts; the frontend no longer offers a "Cancel" entry (the server likewise rejects with 409). */
function payCanUserCancel(o){ return !!(o && o.status === 'pending'); }

/* ---------- API wrappers ---------- */
function payApi(path, action, payload){
  var body = { action: action };
  if(payload){
    for(var k in payload){
      if(Object.prototype.hasOwnProperty.call(payload, k)) body[k] = payload[k];
    }
  }
  var headers = { 'Content-Type': 'application/json' };
  var tok = payToken();
  if(tok) headers['X-Session'] = tok;
  return fetch(path, {
    method: 'POST',
    headers: headers,
    body: JSON.stringify(body),
    cache: 'no-store'
  }).then(function(r){
    return r.json().catch(function(){ return {}; }).then(function(j){
      return { ok: r.ok, status: r.status, j: j || {} };
    });
  }).catch(function(){
    return { ok: false, status: 0, j: { error: 'network', msg: '网络不太稳定，检查一下网络后再试' } };
  });
}
function payErrText(res){
  var j = res && res.j || {};
  if(res && res.status === 401) return '登录已过期，请重新登录后再付款。';
  if(j.msg) return String(j.msg);
  if(res && res.status === 0) return '网络不太稳定，检查一下网络后再试。';
  if(res && res.status === 503) return '云端存储暂时不可用，稍后再试。';
  return '操作没成功（HTTP ' + (res && res.status) + '），稍后再试。';
}

/* In-page message bar: kind = '' | 'bad' | 'good' */
function payNotice(text, kind){
  var el = document.getElementById('payMsg');
  if(!el) return;
  if(!text){ el.hidden = true; el.textContent = ''; el.className = 'pay-msg'; return; }
  el.hidden = false;
  el.textContent = text;
  el.className = 'pay-msg' + (kind === 'bad' ? ' bad' : kind === 'good' ? ' good' : '');
}

/* ---------- Login / email ---------- */
/* When logged in, get the email: prefer acct from me / my_orders, then the syncCode already written by common-cloud.
   If unavailable, show a neutral hint and never make up an email (a wrong note means the site owner can't match the order). */
function payKnownEmail(){
  try{
    if(payState.me && payState.me.acct && String(payState.me.acct).indexOf('@') > 0) return String(payState.me.acct);
  }catch(e){}
  try{
    if(payState.orders && payState.orders[0] && payState.orders[0].acct && String(payState.orders[0].acct).indexOf('@') > 0){
      return String(payState.orders[0].acct);
    }
  }catch(e){}
  try{
    if(typeof DATA !== 'undefined' && DATA && DATA.settings && DATA.settings.syncCode &&
       String(DATA.settings.syncCode).indexOf('@') > 0){
      return String(DATA.settings.syncCode);
    }
  }catch(e){}
  return '';
}
function payFillEmail(){
  var el = document.getElementById('userEmail');
  var inp = document.getElementById('payNote');
  var mail = payKnownEmail();
  if(el) el.textContent = mail || '（读取中…，稍等或点右上角头像查看账号邮箱）';
  if(inp){
    inp.placeholder = mail ? ('例如 ' + mail) : '例如 you@example.com';
    if(!inp.value && mail) inp.value = mail;
  }
}

/* Login branch: logged out = hint bar + primary button greyed out; logged in = show email bar + load membership/orders. */
function payRenderLoginBranch(){
  var logged = payIsLoggedIn();
  var hint = document.getElementById('loginHint');
  var note = document.getElementById('loggedNote');
  if(hint) hint.hidden = logged;
  if(note) note.hidden = !logged;
  if(logged){
    payFillEmail();
  }else{
    payState.token = '';
    payResetAccountState();
  }
  payRenderVip();
  payRenderOrders();
  payRenderOrder();
}

/* 401: clear the token (same standard as common-cloud), return to the logged-out state, and give clear guidance. */
function payHandle401(){
  try{
    if(typeof setAuthToken === 'function') setAuthToken('');
    else localStorage.removeItem('hub_auth_token');
  }catch(e){}
  payState.token = '';
  payResetAccountState();
  payRenderLoginBranch();
  payNotice('登录已过期，请重新登录后再付款。', 'bad');
}

/* ---------- Rendering: plans / membership / orders ---------- */
function payRenderSummary(){
  var key = payCurrentPlanKey();
  var p = payPlanOf(key);
  var nameEl = document.getElementById('pName');
  var priceEl = document.getElementById('pPrice');
  var unitEl = document.getElementById('pPlanUnit');
  var dayEl = document.getElementById('pPerDay');
  if(!p){
    if(nameEl) nameEl.textContent = '会员';
    if(priceEl) priceEl.textContent = '以会员页为准';
    if(unitEl) unitEl.textContent = '';
    if(dayEl) dayEl.textContent = '价格请回会员页确认';
    return;
  }
  var o = payState.order;
  var active = payIsActive(o);
  var useOrderAmount = active && typeof o.amount === 'number';
  if(nameEl) nameEl.textContent = active && o.planName ? o.planName : (p.name || '');
  if(priceEl) priceEl.textContent = useOrderAmount ? ('¥' + o.amount) : (p.price ? ('¥' + p.price) : '以会员页为准');
  if(unitEl) unitEl.textContent = p.unit ? (' / ' + p.unit) : '';
  if(useOrderAmount){
    if(dayEl) dayEl.textContent = '订单金额由服务端确定 · 下单时间 ' + payDate(o.createdAt);
  }else{
    if(dayEl) dayEl.textContent = [p.perDay, p.save].filter(Boolean).join(' · ') || '按会员页价格结算';
  }
}

function payRenderPlanPick(){
  var box = document.getElementById('planPick');
  var hint = document.getElementById('planPickHint');
  if(!box) return;
  var plans = [];
  try{ if(typeof VIP_PLANS !== 'undefined' && Array.isArray(VIP_PLANS)) plans = VIP_PLANS; }catch(e){}
  if(!plans.length){
    box.innerHTML = '';
    if(hint) hint.textContent = '套餐数据还没加载好，刷新页面再试。';
    return;
  }
  var cur = payCurrentPlanKey();
  var active = payIsActive(payState.order);
  var html = '';
  for(var i = 0; i < plans.length; i++){
    var p = plans[i];
    if(!p || !p.id) continue;
    html += '<button type="button" data-plan="' + payEsc(p.id) + '"' + (p.id === cur ? ' class="on"' : '') +
      (active ? ' disabled' : '') + '>' + payEsc(p.name) + ' · ¥' + payEsc(p.price) + '</button>';
  }
  box.innerHTML = html;
  if(hint){
    hint.textContent = active
      ? ((payState.order && payState.order.payChannel === 'wechat_native')
          ? '当前有一单未完成，请等扫码支付成功或二维码过期关闭后，再换档位下新单。'
          : '当前有一单未完成，先取消或等站长确认后，才能换档位下新单。')
      : '点档位可切换；下单后的金额一律以服务端返回为准。';
  }
}

function payRenderVip(){
  var el = document.getElementById('vipState');
  if(!el) return;
  if(!payIsLoggedIn()){ el.textContent = '未登录'; return; }
  if(!payState.vipLoaded){ el.textContent = payState.vipError ? '状态读取失败，点「刷新」重试' : '读取中…'; return; }
  var v = payState.vip;
  if(v && Number(v.expire) > Date.now()){
    el.textContent = '会员生效中 · 到期 ' + payDate(v.expire).slice(0, 10);
  }else{
    el.textContent = '免费版 · 未开通';
  }
}

function payStatusHtml(status){
  var s = PAY_STATUS[status] || { t: status || '未知', c: '' };
  return '<span class="pay-statepill ' + s.c + '">' + payEsc(s.t) + '</span>';
}

/* Only unfinished orders can be cancelled; activated/refunded/cancelled are all read-only. */
function payRenderOrder(){
  var o = payState.order;
  var box = document.getElementById('orderBox');
  var idEl = document.getElementById('orderId');
  var amountEl = document.getElementById('orderAmount');
  var statusEl = document.getElementById('orderStatus');
  var cancelBtn = document.getElementById('cancelOrderBtn');
  if(box){
    box.hidden = !o;
    if(o){
      if(idEl) idEl.textContent = o.id || '—';
      if(amountEl) amountEl.textContent = (typeof o.amount === 'number') ? ('¥' + o.amount) : '¥—';
      if(statusEl) statusEl.innerHTML = payStatusHtml(o.status);
      if(cancelBtn) cancelBtn.hidden = !payCanUserCancel(o);
    }
  }
  payRenderReceived(o);
  payRenderNote(o);
  payRenderNativeQr();
  payRefreshActions();
}

/* WeChat Native QR code: generate the SVG locally from code_url only; never send payment credentials to third parties. */
function payRenderNativeQr(){
  var el = document.getElementById('wxNativeQr');
  if(!el) return;
  var url = payState.codeUrl || '';
  var o = payState.order;
  if(!url || !o || o.payChannel !== 'wechat_native' || o.status !== 'pending'){
    el.textContent = (!o || o.payChannel !== 'wechat_native') ? '选择「微信自动扫码」并生成订单后显示二维码'
      : (o.status === 'paid' ? '支付成功，会员已开通' : '订单已结束，如需继续请重新下单');
    return;
  }
  try{
    if(typeof window.qrcode !== 'function') throw new Error('qr lib missing');
    var qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    el.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    var svg = el.querySelector('svg');
    if(svg){ svg.setAttribute('role','img'); svg.setAttribute('aria-label','微信支付二维码'); }
  }catch(e){
    el.textContent = '二维码生成失败，请刷新页面重试';
  }
}

function payRenderNote(o){
  var row = document.getElementById('noteRow');
  var inp = document.getElementById('payNote');
  var show = !!(o && o.status === 'pending' &&
    (o.payChannel || 'manual') !== 'wechat_native' && payState.channel === 'manual');
  if(row) row.hidden = !show;
  if(inp) inp.disabled = !show || payState.submitting;
  if(show) payFillEmail();
}

function payRenderReceived(o){
  var recv = document.getElementById('receivedBlock');
  var title = document.getElementById('recvTitle');
  var desc = document.getElementById('recvDesc');
  var notYet = document.getElementById('notYetBtn');
  if(!recv) return;
  if(!o || (o.status !== 'submitted' && o.status !== 'paid')){
    recv.classList.remove('show');
    return;
  }
  recv.classList.add('show');
  if(o.status === 'paid'){
    if(title) title.textContent = '已开通，会员生效中';
    if(desc){
      var paidLead = (o.payChannel === 'wechat_native')
        ? '微信扫码支付成功，会员已自动开通。'
        : '站长已确认到账，会员已开通。';
      desc.textContent = paidLead + '会员到期：' +
        (o.grantedExpire ? payDate(o.grantedExpire).slice(0, 10) : '以会员页为准') +
        '。会员跟着账号走，换设备登录自动生效。';
    }
    if(notYet) notYet.hidden = true;
  }else{
    if(title) title.textContent = '已提交，等站长确认';
    if(desc){
      desc.textContent = '订单 ' + (o.id || '') + ' 已提交。站长按实际到账确认后会自动开通，一般当天。' +
        '如果转错金额或需要取消，请直接联系站长，不要自行重复下单。' +
        '本页每 ' + Math.round(PAY_POLL_MS / 1000) + ' 秒刷新一次状态（切到后台会暂停）。';
    }
    if(notYet) notYet.hidden = true;
  }
}

/* Primary button visibility / copy are all determined by the server-side order status. */
function payRefreshActions(){
  var o = payState.order;
  var logged = payIsLoggedIn();
  var createBtn = document.getElementById('createBtn');
  var doneBtn = document.getElementById('doneBtn');
  var active = payIsActive(o);
  if(createBtn){
    createBtn.hidden = active;
    createBtn.textContent = payState.creating ? '正在生成订单…' : (o ? '再下一单' : '生成订单，去付款');
    createBtn.disabled = !logged || payState.creating || !payPlanOf(payCurrentPlanKey());
    if(!logged) createBtn.setAttribute('title', '请先登录再付款');
    else createBtn.removeAttribute('title');
  }
  if(doneBtn){
    var manualPending = !!(o && o.status === 'pending' &&
      (o.payChannel || 'manual') !== 'wechat_native' && payState.channel === 'manual');
    doneBtn.hidden = !manualPending;
    doneBtn.textContent = payState.submitting ? '正在提交…' : '我已转账';
    doneBtn.disabled = !logged || payState.submitting || !manualPending;
  }
  var cancelBtn = document.getElementById('cancelOrderBtn');
  if(cancelBtn) cancelBtn.hidden = !payCanUserCancel(o);
  var refreshBtn = document.getElementById('refreshOrderBtn');
  if(refreshBtn) refreshBtn.hidden = !o;
}

function payRenderOrders(){
  var card = document.getElementById('ordersCard');
  var list = document.getElementById('ordersList');
  if(!card || !list) return;
  var logged = payIsLoggedIn();
  card.hidden = !logged;
  if(!logged){ list.innerHTML = ''; return; }
  var orders = payState.orders || [];
  if(!orders.length){
    var emptyTxt = !payState.ordersLoaded
      ? '订单读取中…'
      : (payState.ordersError ? '订单列表读取失败，点「刷新」重试。' : '还没有订单。生成订单后会显示在这里。');
    list.innerHTML = '<div class="pay-oempty">' + emptyTxt + '</div>';
    return;
  }
  var html = '';
  for(var i = 0; i < orders.length && i < PAY_ORDERS_SHOW; i++){
    var o = orders[i] || {};
    html += '<div class="pay-orow">' +
      '<div class="pay-orow-main">' +
        '<div class="pay-orow-t">' + payEsc(o.planName || o.plan || '会员') + payStatusHtml(o.status) + '</div>' +
        '<div class="pay-orow-s">' +
          (typeof o.amount === 'number' ? ('¥' + o.amount + ' · ') : '') +
          payEsc(o.id || '') + ' · ' + payDate(o.createdAt) +
        '</div>' +
      '</div>' +
      '<div class="pay-orow-acts">' +
        '<button class="pay-backs" type="button" data-oid="' + payEsc(o.id) + '" data-oact="view">查看</button>' +
        (payCanUserCancel(o) ? '<button class="pay-backs" type="button" data-oid="' + payEsc(o.id) + '" data-oact="cancel">取消</button>' : '') +
      '</div>' +
    '</div>';
  }
  if(orders.length > PAY_ORDERS_SHOW){
    html += '<div class="pay-oempty">只显示最近 ' + PAY_ORDERS_SHOW + ' 单，共 ' + orders.length + ' 单。</div>';
  }
  list.innerHTML = html;
}

/* ---------- Server data loading ---------- */
function payLoadMe(){
  if(!payIsLoggedIn()) return Promise.resolve();
  return payApi('/api/auth', 'me').then(function(res){
    if(res.status === 401){ payHandle401(); return; }
    if(res.ok && res.j && res.j.ok){
      payState.me = res.j;
      if(res.j.vip !== undefined){ payState.vip = res.j.vip || null; payState.vipLoaded = true; payState.vipError = false; }
      payRenderVip();
      payRenderLoginBranch();
    }
  });
}

function payLoadOrders(quiet){
  if(!payIsLoggedIn()){
    payRenderOrders();
    return Promise.resolve();
  }
  return payApi('/api/order', 'my_orders').then(function(res){
    if(res.status === 401){ payHandle401(); return; }
    if(!res.ok || !res.j || !res.j.ok){
      if(!quiet) payNotice(payErrText(res), 'bad');
      payState.ordersLoaded = true;
      if(!payState.orders.length){ payState.ordersError = true; payRenderOrders(); }
      if(!payState.vipLoaded){ payState.vipError = true; payRenderVip(); }
      return;
    }
    payState.orders = Array.isArray(res.j.orders) ? res.j.orders : [];
    payState.ordersLoaded = true;
    payState.ordersError = false;
    payState.vip = res.j.vip || null;
    payState.vipLoaded = true;
    payState.vipError = false;
    payRenderVip();
    payRenderOrders();
    payFillEmail();
    /* Restore the most recent unfinished order: only take over automatically when there is no current unfinished order, avoiding switching away from the one the user is viewing. */
    var cur = payState.order;
    if(cur && payIsActive(cur)){
      /* Overwrite the current order with the latest server version (e.g. already confirmed by the site owner). */
      var same = null;
      for(var i = 0; i < payState.orders.length; i++){
        if(payState.orders[i] && payState.orders[i].id === cur.id){ same = payState.orders[i]; break; }
      }
      if(same) payApplyOrder(same);
      else paySchedulePoll();
    }else{
      var act = null;
      for(var j = 0; j < payState.orders.length; j++){
        if(payIsActive(payState.orders[j])){ act = payState.orders[j]; break; }
      }
      if(act) paySetOrder(act, { quiet: true });
      else payStopPoll();
    }
  });
}

function payApplyOrder(o, opts){
  if(!o || !o.id) return;
  var sameOrder = payState.order && payState.order.id === o.id;
  payState.order = o;
  if(typeof o.codeUrl === 'string') payState.codeUrl = o.codeUrl;
  else if(!sameOrder) payState.codeUrl = '';
  if(o.plan) payState.plan = o.plan;
  payRenderSummary();
  payRenderPlanPick();
  payRenderOrder();
  if(payIsActive(o)) paySchedulePoll();
  else payStopPoll();
  if(opts && opts.scroll){
    var box = document.getElementById('orderBox');
    if(box && box.scrollIntoView){ try{ box.scrollIntoView({ behavior: 'smooth', block: 'center' }); }catch(e){} }
  }
}
function paySetOrder(o, opts){
  if(!o || !o.id) return;
  payApplyOrder(o, opts);
  /* A new order means the current plan is that order's plan */
  if(o.plan) payState.plan = o.plan;
  payRenderPlanPick();
}

/* ---------- Polling (conservative 12 seconds; stops when page invisible; stops at terminal state) ---------- */
function payStopPoll(){
  if(payState.pollTimer){
    clearTimeout(payState.pollTimer);
    payState.pollTimer = null;
  }
}
/* After soft navigation leaves this page, window still exists but the DOM has been replaced → the timer must exit on its own; don't keep hitting APIs on another page. */
function payPageAlive(){ return !!document.getElementById('orderBox'); }
function paySchedulePoll(){
  payStopPoll();
  if(!payIsLoggedIn() || document.hidden || !payPageAlive()) return;
  var o = payState.order;
  if(!payIsActive(o)) return;
  payState.pollTimer = setTimeout(function(){
    payState.pollTimer = null;
    payPollOnce();
  }, PAY_POLL_MS);
}
function payPollOnce(){
  var o = payState.order;
  if(!payIsActive(o) || document.hidden || !payPageAlive() || payState.pollBusy){
    paySchedulePoll();
    return;
  }
  payState.pollBusy = true;
  payApi('/api/order', 'get', { id: o.id }).then(function(res){
    if(res.status === 401){ payHandle401(); return; }
    if(res.ok && res.j && res.j.order){
      var was = o.status;
      var next = res.j.order;
      var beforeCode = payState.codeUrl;
      var expired = !!next.codeExpired;
      payApplyOrder(next);
      if(expired && (beforeCode || (next && next.payChannel === 'wechat_native'))){
        payNotice('二维码已失效，请重新选档位下单后再扫码。', 'bad');
      }
      if(next.status === 'paid' && was !== 'paid'){
        payNotice(next.payChannel === 'wechat_native' ? '支付成功，会员已自动开通。' : '站长已确认到账，会员已开通。', 'good');
        payLoadOrders(true);
      }else if(next.status === 'refunded' && was !== 'refunded'){
        payNotice('这单已登记退款，详情可联系站长。', 'bad');
        payLoadOrders(true);
      }else if(next.status === 'canceled' && was !== 'canceled'){
        payNotice('这单已取消，如已付款请联系站长。', 'bad');
        payLoadOrders(true);
      }
    }else if(res.status === 404 || res.status === 403){
      /* Order cleaned up / account switched: the current order is no longer visible; stop polling and let the user refresh the list. */
      payState.order = null;
      payStopPoll();
      payRenderSummary();
      payRenderPlanPick();
      payRenderOrder();
      payNotice('这单已不存在或不属于当前账号，刷新「我的订单」看看。', 'bad');
      payLoadOrders(true);
    }
  }).then(function(){
    payState.pollBusy = false;
    paySchedulePoll();
  }, function(){
    payState.pollBusy = false;
    paySchedulePoll();
  });
}

/* ---------- User actions ---------- */
function payCreateOrder(){
  if(!payIsLoggedIn()){
    payNotice('请先登录。会员跟账号走，登录后再下单。', 'bad');
    payRenderLoginBranch();
    return;
  }
  if(payState.creating) return;
  var key = payCurrentPlanKey();
  var p = payPlanOf(key);
  if(!p){
    payNotice('套餐数据还没加载好，刷新页面再试。', 'bad');
    return;
  }
  payState.creating = true;
  payRefreshActions();
  payNotice('');
  try{ if(window.__hubAnalytics) window.__hubAnalytics.track('pay_click'); }catch(e){}
  var payload = { plan: key, channel: payState.channel };
  /* amount is only used for server-side validation (to prevent a stale cached page from showing an old price); the server does not use the frontend amount. */
  var priceNum = Number(p.price);
  if(isFinite(priceNum) && priceNum > 0) payload.amount = priceNum;
  payApi('/api/order', 'create', payload).then(function(res){
    if(res.status === 401){ payHandle401(); return; }
    if(!res.ok || !res.j || !res.j.ok || !res.j.order){
      if(res.j && res.j.error === 'pay_unconfigured'){
        payNotice('自动收款通道暂未开通。请切到「人工转账」页签。', 'bad');
        return;
      }
      payNotice(payErrText(res), 'bad');
      return;
    }
    payState.codeUrl = res.j.codeUrl || '';
    if(payState.channel === 'wechat_native'){
      payNotice(res.j.codeUrl ? '二维码已生成，用微信扫码付款；支付成功后本页自动开通。' : '订单已生成，请刷新页面重试。', 'good');
    }else{
      payNotice('订单已生成。按左栏金额转账，回来点「我已转账」。', 'good');
    }
    paySetOrder(res.j.order, { scroll: true });
    payLoadOrders(true);
  }).then(function(){
    payState.creating = false;
    payRefreshActions();
  }, function(){
    payState.creating = false;
    payRefreshActions();
    payNotice('网络不太稳定，订单可能没生成。点「刷新」确认一下再重试。', 'bad');
  });
}

function payActiveMethod(){
  var on = document.querySelector('[data-pay-tab].on');
  var v = on ? on.getAttribute('data-pay-tab') : 'wechat';
  return v === 'alipay' ? 'alipay' : 'wechat';
}

function paySubmitOrder(){
  var o = payState.order;
  if(!o || o.status !== 'pending'){
    if(o && o.status === 'submitted') payNotice('这单已经提交过了，等站长确认就好。', 'good');
    return;
  }
  if(!payIsLoggedIn()){
    payNotice('登录已过期，请重新登录后再提交。', 'bad');
    payRenderLoginBranch();
    return;
  }
  if(payState.submitting) return;
  var inp = document.getElementById('payNote');
  var note = inp ? String(inp.value || '').trim() : '';
  if(!note){
    payNotice('请先填一下转账时写的留言备注（建议填注册邮箱），否则站长对不上账。', 'bad');
    if(inp) inp.focus();
    return;
  }
  payState.submitting = true;
  payRefreshActions();
  payNotice('');
  payApi('/api/order', 'submit', { id: o.id, payMethod: payActiveMethod(), note: note }).then(function(res){
    if(res.status === 401){ payHandle401(); return; }
    if(!res.ok || !res.j || !res.j.ok){
      if(res.j && res.j.error === 'canceled'){
        payNotice('这单已取消，重新下一单吧。', 'bad');
        payLoadOrders(true);
      }else{
        payNotice(payErrText(res), 'bad');
      }
      return;
    }
    if(res.j.order){
      paySetOrder(res.j.order);
      if(res.j.order.status === 'paid') payNotice('这单已经处理过了，会员已开通。', 'good');
      else if(res.j.order.status === 'refunded') payNotice('这单已登记退款，如有疑问请联系站长。', 'bad');
      else payNotice('已提交「我已转账」，站长确认到账后会自动开通。', 'good');
      payLoadOrders(true);
    }
  }).then(function(){
    payState.submitting = false;
    payRenderNote(payState.order);
    payRefreshActions();
  }, function(){
    payState.submitting = false;
    payRenderNote(payState.order);
    payRefreshActions();
    payNotice('网络不太稳定，提交结果不确定，点「刷新状态」确认一下。', 'bad');
  });
}

function payCancelOrder(id){
  var o = payState.order;
  if(id){
    var hit = null;
    for(var i = 0; i < payState.orders.length; i++){
      if(payState.orders[i] && payState.orders[i].id === id){ hit = payState.orders[i]; break; }
    }
    if(!hit){ payNotice('订单列表已更新，请刷新后再操作。', 'bad'); return; }
    o = hit;
  }
  if(!o || !payCanUserCancel(o)){
    if(o && o.status === 'submitted') payNotice('已提交付款信息的订单不能自行取消，请联系站长处理。', 'bad');
    return;
  }
  if(typeof confirm === 'function' && !confirm('确定取消这单吗？如果已经转过账，请先联系站长，别让钱和订单对不上。')) return;
  payNotice('');
  payApi('/api/order', 'cancel', { id: o.id, reason: '用户在本页取消' }).then(function(res){
    if(res.status === 401){ payHandle401(); return; }
    if(!res.ok || !res.j || !res.j.ok){
      payNotice(payErrText(res), 'bad');
      payLoadOrders(true);
      return;
    }
    if(res.j.order) paySetOrder(res.j.order);
    payNotice('订单已取消。', 'good');
    payLoadOrders(true);
  });
}

function payRefreshOrder(){
  var o = payState.order;
  if(!o){ payLoadOrders(false); return; }
  var btn = document.getElementById('refreshOrderBtn');
  if(btn){ btn.disabled = true; btn.textContent = '刷新中…'; }
  payApi('/api/order', 'get', { id: o.id }).then(function(res){
    if(res.status === 401){ payHandle401(); return; }
    if(res.ok && res.j && res.j.order){
      var was = o.status;
      payApplyOrder(res.j.order);
      if(res.j.order.status === 'paid' && was !== 'paid'){
        payNotice(res.j.order.payChannel === 'wechat_native' ? '支付成功，会员已自动开通。' : '站长已确认到账，会员已开通。', 'good');
        payLoadOrders(true);
      }else{
        payNotice('订单状态已刷新。', 'good');
      }
    }else{
      payNotice(payErrText(res), 'bad');
      payLoadOrders(true);
    }
  }).then(function(){
    if(btn){ btn.disabled = false; btn.textContent = '刷新状态'; }
  }, function(){
    if(btn){ btn.disabled = false; btn.textContent = '刷新状态'; }
  });
}

function payChoosePlan(id){
  if(payIsActive(payState.order)){
    payNotice(payState.order.payChannel === 'wechat_native'
      ? '当前还有一单没完成，请等扫码支付成功或二维码过期关闭后再换档位。'
      : '当前还有一单没完成，先取消或等站长确认后再换档位。', 'bad');
    return;
  }
  if(!payPlanOf(id)) return;
  payState.plan = id;
  try{
    var u = new URL(location.href);
    u.searchParams.set('plan', id);
    history.replaceState(null, '', u.pathname + u.search + u.hash);
  }catch(e){}
  payNotice('');
  payRenderSummary();
  payRenderPlanPick();
}

/* ---------- Event binding ---------- */
function payBindActs(){
  var createBtn = document.getElementById('createBtn');
  var doneBtn = document.getElementById('doneBtn');
  var notYet = document.getElementById('notYetBtn');
  var cancelBtn = document.getElementById('cancelOrderBtn');
  var refreshBtn = document.getElementById('refreshOrderBtn');
  var ordersRefresh = document.getElementById('ordersRefreshBtn');
  if(createBtn && !createBtn.dataset.bound){
    createBtn.dataset.bound = '1';
    createBtn.addEventListener('click', payCreateOrder);
  }
  if(doneBtn && !doneBtn.dataset.bound){
    doneBtn.dataset.bound = '1';
    doneBtn.addEventListener('click', paySubmitOrder);
  }
  if(notYet && !notYet.dataset.bound){
    notYet.dataset.bound = '1';
    notYet.addEventListener('click', function(){ payCancelOrder(); });
  }
  if(cancelBtn && !cancelBtn.dataset.bound){
    cancelBtn.dataset.bound = '1';
    cancelBtn.addEventListener('click', function(){ payCancelOrder(); });
  }
  if(refreshBtn && !refreshBtn.dataset.bound){
    refreshBtn.dataset.bound = '1';
    refreshBtn.addEventListener('click', payRefreshOrder);
  }
  if(ordersRefresh && !ordersRefresh.dataset.bound){
    ordersRefresh.dataset.bound = '1';
    ordersRefresh.addEventListener('click', function(){ payLoadOrders(false); });
  }
  var planBox = document.getElementById('planPick');
  if(planBox && !planBox.dataset.bound){
    planBox.dataset.bound = '1';
    planBox.addEventListener('click', function(e){
      var b = e.target && e.target.closest ? e.target.closest('[data-plan]') : null;
      if(!b || b.disabled) return;
      payChoosePlan(b.getAttribute('data-plan'));
    });
  }
  var list = document.getElementById('ordersList');
  if(list && !list.dataset.bound){
    list.dataset.bound = '1';
    list.addEventListener('click', function(e){
      var b = e.target && e.target.closest ? e.target.closest('[data-oact]') : null;
      if(!b) return;
      var id = b.getAttribute('data-oid');
      var act = b.getAttribute('data-oact');
      if(act === 'cancel'){ payCancelOrder(id); return; }
      for(var i = 0; i < payState.orders.length; i++){
        if(payState.orders[i] && payState.orders[i].id === id){
          var chosen = payState.orders[i];
          /* The list API doesn't include code_url; fetch the detail again to restore the QR code for a historical Native order. */
          if(chosen.payChannel === 'wechat_native' && chosen.status === 'pending'){
            payApi('/api/order', 'get', { id: id }).then(function(res){
              if(res && res.ok && res.j && res.j.ok && res.j.order) paySetOrder(res.j.order, { scroll: true });
              else paySetOrder(chosen, { scroll: true });
              payNotice('');
            });
          }else{
            paySetOrder(chosen, { scroll: true });
            payNotice('');
          }
          break;
        }
      }
    });
  }
}

/* Payment method switch: automatic QR scan / manual transfer; also switches the step instructions and current order display. */
function payBindQrTabs(){
  var tabs = document.querySelectorAll('[data-pay-tab]');
  var panels = document.querySelectorAll('[data-qr-panel]');
  if(!tabs.length || !panels.length) return;
  tabs.forEach(function(tab){
    if(tab.dataset.bound) return;
    tab.dataset.bound = '1';
    tab.addEventListener('click', function(){
      var key = tab.getAttribute('data-pay-tab') === 'manual' ? 'manual' : 'wechat_native';
      payState.channel = key;
      tabs.forEach(function(t){
        var on = t === tab;
        t.classList.toggle('on', on);
        t.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      panels.forEach(function(p){
        p.classList.toggle('on', p.getAttribute('data-qr-panel') === key);
      });
      var nativeSteps = document.getElementById('nativeSteps');
      var manualSteps = document.getElementById('manualSteps');
      if(nativeSteps) nativeSteps.hidden = key !== 'wechat_native';
      if(manualSteps) manualSteps.hidden = key !== 'manual';
      var eff = document.getElementById('pEffective');
      if(eff) eff.textContent = (key === 'manual') ? '站长确认到账后开通' : '支付成功后自动开通';
      payRefreshActions();
      payRenderNativeQr();
    });
  });
}

/* Pause polling while the page is invisible; check once immediately upon returning to the foreground (or refresh the order list). */
function payBindVisibility(){
  if(window.__payVisBound) return;
  window.__payVisBound = 1;
  document.addEventListener('visibilitychange', function(){
    if(document.hidden){ payStopPoll(); return; }
    if(!payPageAlive() || !payIsLoggedIn()) return;
    if(payState.order && payIsActive(payState.order)) payPollOnce();
    else payLoadOrders(true);
  });
}

/* Entry: ready() lives in common.js; re-entering this page via soft navigation re-runs it, so reuse state + check flags before binding. */
ready(function(){
  payStopPoll();
  var tok = payToken();
  if(payState.token !== tok){
    /* Switching accounts / logging out / re-login: always clear the old account's orders and membership status, then reload. */
    payState.token = tok;
    payResetAccountState();
  }
  payState.plan = (payIsActive(payState.order) && payState.order.plan) ? payState.order.plan : payPlanKeyFromUrl();
  payRenderSummary();
  payRenderPlanPick();
  payRenderLoginBranch();
  payRenderOrder();
  payRenderOrders();
  payBindActs();
  payBindQrTabs();
  payBindVisibility();
  if(payIsLoggedIn()){
    payLoadMe();
    payLoadOrders(false);
  }
  /* Arriving via soft navigation may bring new URL parameters → render once more (idempotent, read-only) */
  if(!window.__payPopBound){
    window.__payPopBound = 1;
    window.addEventListener('popstate', function(){
      if(!payPageAlive()) return;
      payStopPoll();
      payState.plan = payPlanKeyFromUrl();
      payRenderSummary();
      payRenderPlanPick();
      payRenderLoginBranch();
      payRenderOrder();
      if(payState.order && payIsActive(payState.order)) paySchedulePoll();
    });
  }
});