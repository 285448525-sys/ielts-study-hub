/* pay.html 业务脚本 · PAY-01 A 档人工收款订单闭环（2026-12-15）
   流程：选套餐 → /api/order create（服务端定价）→ 展示订单号 / 应转金额 / 收款码
        → 填付款备注 + 选微信/支付宝 → 我已转账 submit → 展示状态并轮询 get
        → 站长在后台 admin_confirm 后自动开会员。

   🔴 硬约束：
   ① 零价格字面量：档名与价格全部读 js/pricing.js 的 VIP_PLANS（与会员页同一份），
      本文件不出现任何 ¥ 数字 —— 改价只动 pricing.js 一处（服务端另有 functions/api/_vip.js PLANS）。
   ② 金额与订单状态**只认服务端返回值**：下单传 amount 只用于校验（过期缓存页会被 422 挡住），
      页面展示的订单金额 / 状态一律取 create / submit / get / my_orders 的 order 字段。
   ③ token 沿用站内唯一口径 localStorage.hub_auth_token，走 X-Session 头（与 common-sync 一致）。
   ④ 轮询保守：12 秒一次、页面不可见时停，只轮询未完成单（pending / submitted），终态即停。

   ⚠️ 与软导航的关系：本页会被软导航带进来，pay.html 自己引了 data-shell="top" 与整套共享外壳；
      ready() 由 common.js 提供，脚本按 defer 顺序在 common-* 之后执行。软导航重进本页会重跑，
      所以状态挂在 window.__payState 上、事件绑定判标记，避免重复定时器 / 重复监听。 */

/* 档位兜底默认 = month（30 天，站内主推档）。真实数据一律来自 VIP_PLANS。 */
var PAY_DEFAULT_PLAN = 'month';
/* 轮询间隔：保守 12 秒，避免白烧 KV 读额度；页面不可见时停。 */
var PAY_POLL_MS = 12000;
var PAY_ORDERS_SHOW = 8;

var PAY_STATUS = {
  pending:   { t: '待付款',        c: 'st-pending' },
  submitted: { t: '已提交 · 等确认', c: 'st-submitted' },
  paid:      { t: '已开通',        c: 'st-paid' },
  refunded:  { t: '已退款',        c: 'st-refunded' },
  canceled:  { t: '已取消',        c: 'st-canceled' }
};

/* 软导航重进时复用同一份状态（定时器/订单不丢），避免重复定时器叠加。 */
var payState = window.__payState || (window.__payState = {
  token: null,         /* 当前展示数据对应的登录 token：换了账号/退出就清空旧订单 */
  plan: null,          /* 当前选择档位（URL ?plan= 或未完成订单的档位） */
  order: null,         /* 当前展示的订单（全部字段来自服务端） */
  orders: [],          /* my_orders 最近订单 */
  ordersLoaded: false, /* 订单列表是否已拿到服务端答案（没拿到前不显示“还没有订单”） */
  ordersError: false,  /* 订单列表读取失败（显示重试而不是假空列表） */
  vip: null,           /* my_orders / me 返回的会员状态 */
  vipLoaded: false,    /* 会员状态是否已拿到服务端答案（没拿到前不显示“免费版”） */
  vipError: false,     /* 会员状态读取失败（网络类错误），显示重试而不是假状态 */
  me: null,            /* /api/auth action:'me' 返回的账号信息 */
  creating: false,
  submitting: false,
  pollBusy: false,
  pollTimer: null,
  channel: 'wechat_native',  /* wechat_native（自动扫码）| manual（人工转账） */
  codeUrl: ''                /* 当前订单的微信 Native code_url，只存在内存 */
});
/* 换号 / 退出 / 重新登录后 token 会变：旧账号的订单不能留在页面上。
   （同一设备换账号是最容易漏的隐私口子，这里统一在入口和 401 时清。） */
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

/* ---------- 小工具 ---------- */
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

/* 取档数据：优先 VIP_PLANS（唯一前端真源）；缺失时返回 null。 */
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
/* 读 URL 参数里的 plan（非法值一律回落默认档，不报错、不白屏） */
function payPlanKeyFromUrl(){
  try{
    var v = new URL(location.href).searchParams.get('plan');
    if(v && payPlanOf(v)) return v;
  }catch(e){}
  return PAY_DEFAULT_PLAN;
}
function payCurrentPlanKey(){ return payState.plan || payPlanKeyFromUrl(); }

/* 登录态：站内唯一口径 = localStorage.hub_auth_token（common-sync 的 authToken）。 */
function payToken(){
  try{
    if(typeof authToken === 'function') return authToken() || '';
    return localStorage.getItem('hub_auth_token') || '';
  }catch(e){ return ''; }
}
function payIsLoggedIn(){ return !!payToken(); }

/* 服务端订单是否还“未完成”（可提交/可轮询）。 */
function payIsActive(o){ return !!(o && (o.status === 'pending' || o.status === 'submitted')); }
/* 用户只能取消还没提交付款信息的单。submitted 之后钱可能已转出，
   必须由站长核账处理，前端不再给「取消」入口（服务端同样 409 拦截）。 */
function payCanUserCancel(o){ return !!(o && o.status === 'pending'); }

/* ---------- 接口封装 ---------- */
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

/* 页内消息条：kind = '' | 'bad' | 'good' */
function payNotice(text, kind){
  var el = document.getElementById('payMsg');
  if(!el) return;
  if(!text){ el.hidden = true; el.textContent = ''; el.className = 'pay-msg'; return; }
  el.hidden = false;
  el.textContent = text;
  el.className = 'pay-msg' + (kind === 'bad' ? ' bad' : kind === 'good' ? ' good' : '');
}

/* ---------- 登录 / 邮箱 ---------- */
/* 已登录时取邮箱：优先 me / my_orders 的 acct，其次 common-cloud 已写入的 syncCode。
   拿不到就显示中性提示，绝不编一个邮箱（备注填错站长认不到单）。 */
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

/* 登录分叉：未登录 = 提示条 + 主按钮置灰；已登录 = 显示邮箱条 + 读会员/订单。 */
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

/* 401：清 token（与 common-cloud 同口径），回到未登录态，给清晰指引。 */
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

/* ---------- 渲染：档位 / 会员 / 订单 ---------- */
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
      ? '当前有一单未完成，先取消或等站长确认后，才能换档位下新单。'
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

/* 未完成单才能取消；已开通/退款/取消都只读。 */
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

/* 微信 Native 二维码：只在本地由 code_url 生成 SVG，不把支付凭据发给第三方。 */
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
      desc.textContent = '站长已确认这笔转账。会员到期：' +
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

/* 主按钮可见性 / 文案，全部按服务端订单状态决定。 */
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

/* ---------- 服务端数据加载 ---------- */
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
    /* 恢复最近一单未完成订单：只在当前没有未完成单时自动接管，避免把用户正在看的单切走。 */
    var cur = payState.order;
    if(cur && payIsActive(cur)){
      /* 用服务端最新版本覆盖当前单（例如已被站长确认）。 */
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
  /* 新订单意味着当前档位就是这单的档位 */
  if(o.plan) payState.plan = o.plan;
  payRenderPlanPick();
}

/* ---------- 轮询（保守 12 秒；页面不可见停；终态停） ---------- */
function payStopPoll(){
  if(payState.pollTimer){
    clearTimeout(payState.pollTimer);
    payState.pollTimer = null;
  }
}
/* 软导航离开本页后 window 还在、DOM 已换掉 → 定时器必须自行退出，别在别的页面继续打接口。 */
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
        payNotice('站长已确认到账，会员已开通。', 'good');
        payLoadOrders(true);
      }else if(next.status === 'refunded' && was !== 'refunded'){
        payNotice('这单已登记退款，详情可联系站长。', 'bad');
        payLoadOrders(true);
      }else if(next.status === 'canceled' && was !== 'canceled'){
        payNotice('这单已被作废，如已转账请联系站长。', 'bad');
        payLoadOrders(true);
      }
    }else if(res.status === 404 || res.status === 403){
      /* 订单被清理 / 换了账号：当前单已不可见，停止轮询并让用户刷新列表。 */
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

/* ---------- 用户动作 ---------- */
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
  /* amount 只用于服务端校验（防过期缓存页显示旧价），服务端不采用前端金额。 */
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
        payNotice('站长已确认到账，会员已开通。', 'good');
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
    payNotice('当前还有一单没完成，先取消或等站长确认后再换档位。', 'bad');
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

/* ---------- 事件绑定 ---------- */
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
          /* 列表接口不含 code_url；重新拉一次详情，才能恢复历史 Native 订单的二维码。 */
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

/* 支付方式切换：自动扫码 / 人工转账；同时切步骤说明与当前订单展示。 */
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
      payRefreshActions();
      payRenderNativeQr();
    });
  });
}

/* 页面不可见暂停轮询；回到前台立刻查一次（或刷新订单列表）。 */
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

/* 入口：ready() 在 common.js 里；软导航重进本页会重跑，所以状态复用 + 绑定判标记。 */
ready(function(){
  payStopPoll();
  var tok = payToken();
  if(payState.token !== tok){
    /* 换号 / 退出 / 重新登录：旧账号的订单和会员状态一律清掉，重新拉。 */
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
  /* 软导航进来时 URL 可能带新参数 → 再渲染一次（幂等，纯读） */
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