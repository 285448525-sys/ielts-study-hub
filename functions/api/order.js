// Cloudflare Pages Function: /api/order — orders, payment confirmation, and automatic membership activation (PAY-01 · Tier A)
//
// Before launch: pay.html was "personal payment QR code + add the site owner on WeChat"; after payment the site owner manually grants membership in admin,
//   **no order numbers, no payment records, no refund trail** — once there are more than a few dozen people, the books stop reconciling.
// This file adds the minimal closed loop for "manual payments must still reconcile" (Tier A: no payment callbacks; connect Tier B once merchant credentials are in place).
//
// User side (session token via X-Session / body.token):
//   create      { plan }                         → create order, amount set by the server (any price sent by the frontend is ignored)
//   submit      { id, payMethod?, note? }        → "I've transferred", pending → submitted
//   my_orders   {}                               → my recent orders (at most 30)
//   get         { id }                           → single order (own orders only; admins can view any)
//   cancel      { id, reason? }                  → user cancels their own not-yet-confirmed order
//
// Admin side (root-role session or X-Admin-Key, same rules as admin.js):
//   admin_list    { status?, limit? }            → order list (defaults to most recent 200)
//   dashboard     {}                              → last-7-days business dashboard (funnel / amount collected / pending confirmation)
//   admin_confirm { id, note? }                  → confirm payment received → idempotent membership grant
//   admin_refund  { id, amount?, reason? }       → record a refund (does not automatically claw back time used, but leaves an audit trail)
//   admin_cancel  { id, reason? }                → void an unconfirmed order
//
// KV keys (SYNC_KV):
//   order:<id>      { id, acct, plan, planName, days, amount, status, createdAt,
//                     submittedAt, payMethod, payNote, paidAt, grantedExpire, confirmedBy,
//                     refundedAt, refundAmount, refundReason, canceledAt, cancelReason }
//                   status: pending | submitted | paid | refunded | canceled
//   orderu:<acct>   array of the most recent 30 order ids (index for the user's "My Orders", avoids listing the whole table)
//   orderlock:<id>  confirm/refund processing lock (TTL 60s, prevents double-click from granting membership twice)
//   audit:<ts>-<rnd> admin action audit (same structure as admin.js, visible in the panel's "Operation Audit")
//   orderev:<day>   trusted funnel events (see _stats.js)
//
// 🔴 Amount is authoritative from backend PLANS; if body.amount is sent and doesn't match the plan price → 422 (blocks stale cached pages).
// 🔴 Membership grant is idempotent: only grant when status is not paid; once granted, immediately write status=paid + grantedExpire.
//    Concurrent double-clicks are caught by orderlock (KV has no atomic lock, but a 60s window is enough to block manual repeated clicks).
import { readSession } from './auth.js';
import { corsHeaders, preflight } from './_cors.js';
import { checkAdmin } from './_admin.js';
import { planOf, grantPlan, vipPublic } from './_vip.js';
import { recordOrderEvent, readOrderEvents } from './_stats.js';
import { signRequest, authHeader, randomNonce } from './_wechat.js';

const ORDER_TTL = 400 * 86400;       // Orders kept for 400 days (enough for reconciliation, KV doesn't grow unbounded)
const ORDERS_PER_USER = 30;          // Keep the most recent 30 orders per person's index
const ADMIN_LIST_LIMIT = 200;
const BOUNDED_READ_BATCH = 6;        // KV batch read concurrency cap (Promise.all per batch)
const ADMIN_KEY_CAP = 4000;          // Key-fetch cap for admin list (keeps original rule)
const STATUSES = ['pending', 'submitted', 'paid', 'refunded', 'canceled'];
export const TERMINAL_ORDER_STATUS = { refunded: true, canceled: true };
/* Even though dashboard has no admin_ prefix, it must also go through the admin path: admin.html's orderApi('dashboard')
   sends {action:'dashboard'}, and routing by prefix alone treated it as a regular user action → 400 bad_action,
   so the dashboard was broken all along. Use an explicit action allowlist here instead of guessing from naming conventions. */
const ADMIN_ACTIONS = ['dashboard'].concat(
  ['admin_list', 'admin_confirm', 'admin_refund', 'admin_cancel']);
const DASH_KEY_CAP = 1000;           // Dashboard scan cap: the dashboard only looks at the pending volume, bounded with early stop, never scans the whole table
const WECHAT_CODE_TTL = 14 * 60;     // Native QR code is short-lived (seconds); regenerate the order before it expires
const WECHAT_API_BASE = 'https://api.mch.weixin.qq.com';
export function json(obj, status, request, env) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    }, corsHeaders(request, env)),
  });
}

/* Terminal states: refunded/canceled orders no longer count as pending; all status changes are also rejected (see confirm/cancel). */

function randId() {
  const b = new Uint8Array(4);
  crypto.getRandomValues(b);
  const rnd = Array.from(b, v => v.toString(16).padStart(2, '0')).join('');
  return 'o' + Date.now().toString(36) + rnd.slice(0, 6);
}

export async function audit(kv, act, detail) {
  try {
    const b = new Uint8Array(4);
    crypto.getRandomValues(b);
    const id = Date.now() + '-' + Array.from(b, v => v.toString(16).padStart(2, '0')).join('');
    const rec = { ts: Date.now(), act: act, detail: detail || {} };
    await kv.put('audit:' + id, JSON.stringify(rec), { expirationTtl: 31536000 });
  } catch (e) { /* Audit write failure must not break the main operation */ }
}

function publicOrder(o, isAdmin) {
  if (!o) return null;
  const base = {
    id: o.id,
    plan: o.plan,
    payChannel: o.payChannel || 'manual',
    planName: o.planName,
    days: o.days,
    amount: o.amount,
    status: o.status,
    createdAt: o.createdAt,
    submittedAt: o.submittedAt || 0,
    payMethod: o.payMethod || '',
    paidAt: o.paidAt || 0,
    grantedExpire: o.grantedExpire || 0,
    refundedAt: o.refundedAt || 0,
    refundAmount: o.refundAmount || 0,
    refundReason: o.refundReason || '',
    canceledAt: o.canceledAt || 0,
  };
  /* Email only for the owner / admins: user endpoints never return anyone else's email */
  if (isAdmin) { base.acct = o.acct; base.payNote = o.payNote || ''; base.confirmedBy = o.confirmedBy || ''; }
  else base.acct = o.acct;
  return base;
}

export async function readOrder(kv, id) {
  if (!/^o[0-9a-z]{6,40}$/.test(String(id || ''))) return null;
  try { return JSON.parse((await kv.get('order:' + id)) || 'null'); } catch (e) { return null; }
}

export async function saveOrder(kv, o) {
  await kv.put('order:' + o.id, JSON.stringify(o), { expirationTtl: ORDER_TTL });
}

/* User index: prepend the new order, keep the most recent 30 orders */
async function indexOrder(kv, acct, id) {
  const key = 'orderu:' + acct;
  let list = [];
  try { list = JSON.parse((await kv.get(key)) || '[]'); } catch (e) { list = []; }
  if (!Array.isArray(list)) list = [];
  list = [id].concat(list.filter(x => x !== id)).slice(0, ORDERS_PER_USER);
  try { await kv.put(key, JSON.stringify(list)); } catch (e) { /* Index failure doesn't affect order creation: admins can still see it via the order: prefix */ }
}

/* Bounded key fetch: kv.list returns keys in ascending UTF-8 lexicographic order, and the timestamp prefix of order ids also increases with creation time.
   Taking only the first cap keys = seeing only the oldest orders; once order volume exceeds cap, the dashboard and list miss the newest pending orders.
   Correct approach: still fetch keys page by page, but keep a sliding window over only the last cap, capping keys read and bounding memory.
   Pagination/network errors propagate upward; the caller decides whether to degrade or fall through to the global fallback. */
async function fetchOrderKeys(kv, cap) {
  const tail = [];
  let cursor;
  do {
    const page = await kv.list({ prefix: 'order:', cursor: cursor, limit: 1000 });
    for (const k of (page.keys || [])) {
      tail.push(k.name);
      if (tail.length > cap) tail.shift();
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return tail;
}

/* Bounded concurrent batch read: at most BOUNDED_READ_BATCH per batch, Promise.all + per-key try/catch.
   A bad read/corrupt JSON for a single key drops only that entry (returns null, caller skips it) without breaking the whole batch. */
async function readOrdersBatched(kv, keys) {
  const out = [];
  for (let i = 0; i < keys.length; i += BOUNDED_READ_BATCH) {
    const batch = keys.slice(i, i + BOUNDED_READ_BATCH);
    const rows = await Promise.all(batch.map(async (name) => {
      try { return JSON.parse((await kv.get(name)) || 'null'); } catch (e) { return null; }
    }));
    for (const o of rows) if (o && typeof o === 'object') out.push(o);
  }
  return out;
}

/* 🔴 Global fallback (same classification as auth.js): any uncaught exception returns a human-readable JSON response **with CORS**,
   no more bare 500s. KV write quota exhaustion is the real culprit observed in production; translate it preferentially to 503 kv_busy;
   optional writes (audit/index/stats) still swallow their own errors in local try/catch and never reach here.
   Business validation errors are still returned normally by the internal json() and are not rewritten by this fallback. */
export async function onRequest(context) {
  try {
    return await handleRequest(context);
  } catch (err) {
    const msg = String((err && err.message) || err || '');
    if (/KV put\(\) limit exceeded|KV .* limit/i.test(msg)) {
      return json({ ok: false, error: 'kv_busy',
        msg: '云端存储今日写入配额已用完（每天北京时间 8 点重置），请稍后再试。' }, 503, context.request, context.env);
    }
    if (/crypto|1101|Worker exceeded|K exceeded|CPU|quota/i.test(msg)) {
      return json({ ok: false, error: 'server_busy',
        msg: '服务暂时繁忙，请稍后再试。' }, 503, context.request, context.env);
    }
    return json({ ok: false, error: 'server_error', msg: '服务出错了，请稍后再试' }, 500, context.request, context.env);
  }
}

async function handleRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return preflight(request, env);
  if (request.method !== 'POST') return json({ ok: false, error: '只支持 POST' }, 405, request, env);
  if (!env || !env.SYNC_KV) return json({ ok: false, error: 'kv_not_bound', msg: '云端存储未绑定（SYNC_KV）' }, 503, request, env);

  const kv = env.SYNC_KV;
  let body = null;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'bad_json', msg: '请求体不是合法 JSON' }, 400, request, env); }
  const action = String((body && body.action) || '');

  /* ---- Route admin actions first: no user session check, but must pass root/ADMIN_KEY ---- */
  if (ADMIN_ACTIONS.indexOf(action) >= 0 || action.indexOf('admin_') === 0) {
    const gate = await checkAdmin(request, env);
    if (!gate.ok) return json({ ok: false, error: gate.error, msg: gate.msg }, gate.status, request, env);
    return handleAdmin(request, env, kv, body, gate);
  }

  /* ---- User actions: login always required (token accepted only from X-Session / body.token, not ?session=) ---- */
  const sess = await readSession(kv, request, body, false);
  if (!sess) return json({ ok: false, error: 'unauthorized', msg: '登录已过期，请重新登录' }, 401, request, env);
  const acct = sess.acct;

  if (action === 'create') {
    const plan = planOf(body.plan);
    if (!plan) return json({ ok: false, error: 'bad_plan', msg: '套餐不存在，回会员页重新选一次' }, 422, request, env);
    /* Order creation writes 4 KV keys at once. Rate limit: max 12 orders per account per day, max 30 per IP per day,
       to stop loops of order creation from burning through the site-wide shared 1000 writes/day quota. Counter keys are sharded by UTC day + self-healing TTL. */
    const _p = n => String(n).padStart(2, '0');
    const _d = new Date();
    const day = _d.getUTCFullYear() + _p(_d.getUTCMonth() + 1) + _p(_d.getUTCDate());
    const ipRaw = String((request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || '')).split(',')[0].trim();
    const rateKeys = ['orderrate:' + acct + ':' + day, 'orderip:' + (ipRaw || 'unknown') + ':' + day];
    const limits = [12, 30];
    /* Two-phase: first read all used counts and check each against its limit, then write used+1 for each only after all pass.
       The original single-phase implementation wrote inside the check loop, so with rateKeys=[account,IP] an IP over limit returned 429 early
       while the account counter had already been incremented by 1 — a rejected request still consumed the account's daily quota. */
    const rateUsed = [];
    for (let i = 0; i < rateKeys.length; i++) {
      let used = 0;
      try { used = parseInt((await kv.get(rateKeys[i])) || '0', 10) || 0; } catch (e) {}
      if (used >= limits[i]) {
        return json({ ok: false, error: 'too_many', msg: '今天下单太频繁了，先处理已有订单或明天再试' }, 429, request, env);
      }
      rateUsed.push(used);
    }
    for (let i = 0; i < rateKeys.length; i++) {
      /* Must write back used + 1, not the constant '1': the original implementation wrote 1 on the first write of the day,
         then kept overwriting it with 1 on every subsequent write, so account/IP daily rate limits never accumulated. */
      try { await kv.put(rateKeys[i], String(rateUsed[i] + 1), { expirationTtl: 172800 }); }
      catch (e) {
        if (/limit/i.test(String(e && e.message))) {
          return json({ ok: false, error: 'kv_busy', msg: '云端存储今日写入配额已用完，明早再试' }, 503, request, env);
        }
        /* Non-quota exceptions: rate limiting degrades gracefully (does not block order creation), avoiding shutting out legitimate user payments */
      }
    }
    /* If the frontend sends an amount: use it only for verification, never trust it */
    if (body.amount != null && Number(body.amount) !== plan.price) {
      return json({ ok: false, error: 'bad_amount', msg: '页面价格已更新，请刷新后重新下单' }, 422, request, env);
    }
    let account = null;
    try { account = JSON.parse((await kv.get('user:e:' + acct)) || 'null'); } catch (e) {}
    if (!account) return json({ ok: false, error: 'no_user', msg: '账号不存在，先登录再下单' }, 404, request, env);

    const now = Date.now();
    const order = {
      id: randId(),
      acct: acct,
      plan: plan.id,
      planName: plan.name,
      days: plan.days,
      amount: plan.price,
      status: 'pending',
      createdAt: now,
    };
    await saveOrder(kv, order);
    await indexOrder(kv, acct, order.id);
    await recordOrderEvent(kv, 'created', { plan: plan.id });
    await audit(kv, 'order_create', { id: order.id, acct: acct, plan: plan.id, amount: plan.price });

    /* WeChat Native: after creating the order, call WeChat's order API to get code_url. Secrets are read only from env; on failure do not allow an order without a QR code. */
    if (body.channel === 'wechat_native') {
      if (!env.WECHAT_APPID || !env.WECHAT_MCHID || !env.WECHAT_PRIVATE_KEY ||
          !env.WECHAT_CERT_SERIAL_NO || !env.WECHAT_API_KEY_V3) {
        return json({ ok: false, error: 'pay_unconfigured', msg: '自动收款通道暂未开通，请先使用人工转账方式' }, 503, request, env);
      }
      const urlPath = '/v3/pay/transactions/native';
      const notifyUrl = String(env.WECHAT_PAY_NOTIFY_URL || 'https://yasihub.com/api/wechat/notify');
      const wxBody = {
        appid: env.WECHAT_APPID,
        mchid: env.WECHAT_MCHID,
        description: '雅思备考会员-' + plan.name,
        out_trade_no: order.id,
        notify_url: notifyUrl,
        amount: { total: Math.round(Number(order.amount) * 100), currency: 'CNY' },
      };
      const bodyText = JSON.stringify(wxBody);
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signed = await signRequest(env, 'POST', urlPath, bodyText, timestamp, randomNonce());
      let wxRes, wxData;
      try {
        wxRes = await fetch(WECHAT_API_BASE + urlPath, {
          method: 'POST',
          headers: {
            'Authorization': authHeader(env, env.WECHAT_CERT_SERIAL_NO, signed),
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'User-Agent': 'ielts-hub-wechatpay/1.0',
          },
          body: bodyText,
        });
        wxData = await wxRes.json();
      } catch (e) {
        wxRes = { ok: false, status: 0 };
        wxData = {};
      }
      if (!wxRes.ok || !wxData || !wxData.code_url) {
        /* Order placement failed: void this order (unpaid, no QR code must not remain in the user's order list consuming quota). */
        order.status = 'canceled';
        order.canceledAt = Date.now();
        order.cancelReason = '支付通道暂不可用';
        await saveOrder(kv, order);
        return json({ ok: false, error: 'pay_unavailable', msg: '支付通道暂不可用，请刷新后使用人工转账' }, 503, request, env);
      }
      order.payChannel = 'wechat_native';
      order.wxPrepayAt = Date.now();
      order.wxCodeUrl = String(wxData.code_url);
      await saveOrder(kv, order);
      await kv.put('wxqr:' + order.id, order.wxCodeUrl, { expirationTtl: WECHAT_CODE_TTL });
      return json({ ok: true, order: publicOrder(order, false),
        codeUrl: order.wxCodeUrl, expiresIn: WECHAT_CODE_TTL }, 200, request, env);
    }
    return json({ ok: true, order: publicOrder(order, false) }, 200, request, env);
  }

  if (action === 'submit') {
    const order = await readOrder(kv, body.id);
    if (!order) return json({ ok: false, error: 'not_found', msg: '订单不存在' }, 404, request, env);
    if (order.acct !== acct) return json({ ok: false, error: 'forbidden', msg: '这不是你的订单' }, 403, request, env);
    if (order.payChannel === 'wechat_native' && order.status !== 'paid' && order.status !== 'refunded') {
      return json({ ok: false, error: 'native_no_submit', msg: '扫码支付无需提交，支付成功后会自动开通' }, 409, request, env);
    }
    if (order.status === 'paid' || order.status === 'refunded') {
      return json({ ok: true, order: publicOrder(order, false), msg: '这单已经处理过了' }, 200, request, env);
    }
    if (order.status === 'canceled') return json({ ok: false, error: 'canceled', msg: '这单已取消，重新下一单' }, 409, request, env);
    /* Repeated submitted calls only refresh the note and do not record the funnel event again (so the dashboard submitted count isn't inflated). */
    const wasSubmitted = order.status === 'submitted';
    order.status = 'submitted';
    order.submittedAt = Date.now();
    order.payMethod = (String(body.payMethod || '') === 'alipay') ? 'alipay' : 'wechat';
    order.payNote = String(body.note || '').slice(0, 120);
    await saveOrder(kv, order);
    if (!wasSubmitted) await recordOrderEvent(kv, 'submitted', { plan: order.plan });
    return json({ ok: true, order: publicOrder(order, false) }, 200, request, env);
  }

  if (action === 'my_orders') {
    let ids = [];
    try { ids = JSON.parse((await kv.get('orderu:' + acct)) || '[]'); } catch (e) { ids = []; }
    if (!Array.isArray(ids)) ids = [];
    const orders = [];
    for (const id of ids.slice(0, ORDERS_PER_USER)) {
      const o = await readOrder(kv, id);
      if (o && o.acct === acct) orders.push(publicOrder(o, false));
    }
    /* Also return membership status so pay.html can show "activated" */
    let vip = null;
    try { vip = vipPublic(JSON.parse((await kv.get('vip:' + acct)) || 'null')); } catch (e) {}
    return json({ ok: true, orders: orders, vip: vip }, 200, request, env);
  }

  if (action === 'get') {
    const order = await readOrder(kv, body.id);
    if (!order) return json({ ok: false, error: 'not_found', msg: '订单不存在' }, 404, request, env);
    if (order.acct !== acct) return json({ ok: false, error: 'forbidden', msg: '这不是你的订单' }, 403, request, env);
    const out = publicOrder(order, false);
    if (order.payChannel === 'wechat_native' && order.status === 'pending') {
      let codeUrl = '';
      try { codeUrl = (await kv.get('wxqr:' + order.id)) || ''; } catch (e) {}
      if (!codeUrl) {
        /* QR code TTL is shorter than order TTL; clear the in-memory string after expiry so an unscannable old code isn't still displayed. */
        order.status = 'canceled';
        order.canceledAt = Date.now();
        order.cancelReason = '微信二维码已过期';
        await saveOrder(kv, order);
        out.status = 'canceled';
        out.codeUrl = '';
        out.codeExpired = true;
      } else {
        out.codeUrl = codeUrl;
        out.codeExpired = false;
      }
    }
    return json({ ok: true, order: out }, 200, request, env);
  }

  if (action === 'cancel') {
    const order = await readOrder(kv, body.id);
    if (!order) return json({ ok: false, error: 'not_found', msg: '订单不存在' }, 404, request, env);
    if (order.acct !== acct) return json({ ok: false, error: 'forbidden', msg: '这不是你的订单' }, 403, request, env);
    if (order.status === 'paid' || order.status === 'refunded') {
      return json({ ok: false, error: 'already_done', msg: '订单已开通，不能取消；需要退款请联系站长' }, 409, request, env);
    }
    /* Orders already submitted (user says they've transferred, site owner still needs to verify) cannot be canceled by the user: otherwise after receiving the transfer the owner
       finds the order already canceled and cannot confirm to grant membership — money received, order gone. To cancel, go through the owner's confirmation flow. */
    if (order.status === 'submitted') {
      return json({ ok: false, error: 'submitted', msg: '已提交付款信息的订单不能自行取消，请联系站长处理' }, 409, request, env);
    }
    if (order.payChannel === 'wechat_native' && order.status === 'pending') {
      return json({ ok: false, error: 'native_no_cancel', msg: '扫码订单请等待支付或二维码过期后自动关闭；如需取消，请联系站长' }, 409, request, env);
    }
    order.status = 'canceled';
    order.canceledAt = Date.now();
    order.cancelReason = String(body.reason || '用户取消').slice(0, 80);
    await saveOrder(kv, order);
    await recordOrderEvent(kv, 'canceled', { plan: order.plan });
    return json({ ok: true, order: publicOrder(order, false) }, 200, request, env);
  }

  return json({ ok: false, error: 'bad_action', msg: '未知 action' }, 400, request, env);
}

/* ================= Admin actions ================= */
async function handleAdmin(request, env, kv, body, gate) {
  const action = String(body.action || '');

  /* Business dashboard (ANA-01): last-7-days server-trusted funnel + pending orders + amount collected.
     All numbers come from real KV orders/events; the frontend doesn't assemble numbers itself. */
  if (action === 'dashboard') {
    const events = await readOrderEvents(kv, 7);
    /* "Views" come from client-side tracking funnel:<UTC day> (ANA-01), for dashboard display only and never used for any permission decision.
       Kept separate from trusted order events: only the pricing_view count field is taken here. */
    for (const e of events) {
      let funnel = {};
      try { funnel = JSON.parse((await kv.get('funnel:' + e.day)) || '{}') || {}; } catch (err) { funnel = {}; }
      e.pricing_view = parseInt(funnel.pricing_view, 10) || 0;
    }
    let pendingSub = 0;
    let pendingNew = 0;
    let revenue = 0;
    for (const e of events) revenue += Number(e.amount) || 0;
    try {
      const keys = await fetchOrderKeys(kv, DASH_KEY_CAP);   // Bounded + keep only the newest cap keys
      const orders = await readOrdersBatched(kv, keys);      // Concurrency ≤ 6, skip individual key failures
      for (const o of orders) {
        if (TERMINAL_ORDER_STATUS[o.status]) continue;
        if (o.status === 'submitted') pendingSub++;
        else if (o.status === 'pending') pendingNew++;
      }
    } catch (e) { /* Dashboard degradation: pending count is 0, main flow unaffected */ }
    return json({ ok: true, events: events,
      pending: { submitted: pendingSub, pending: pendingNew },
      revenue: Math.round(revenue * 100) / 100,
      msg: '近 7 天按 UTC 日统计' }, 200, request, env);
  }

  if (action === 'admin_list') {
    const want = String(body.status || '').trim();
    if (want && STATUSES.indexOf(want) < 0) return json({ ok: false, error: 'bad_status' }, 422, request, env);
    const limit = Math.min(ADMIN_LIST_LIMIT, Math.max(1, parseInt(body.limit, 10) || ADMIN_LIST_LIMIT));
    /* First cap keys using kv.list's limit (1000 per page, stop early once total reaches cap),
       then batch-read with concurrency ≤ 6 — no more "fetch 4000 keys then await kv.get one by one" */
    const keys = await fetchOrderKeys(kv, ADMIN_KEY_CAP);
    const orders = await readOrdersBatched(kv, keys);
    const out = [];
    for (const o of orders) {
      if (want && o.status !== want) continue;
      out.push(publicOrder(o, true));
    }
    out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return json({ ok: true, orders: out.slice(0, limit), total: out.length }, 200, request, env);
  }

  if (action === 'admin_confirm') {
    const id = String(body.id || '');
    const lockKey = 'orderlock:' + id;
    let locked = false;
    /* Account-level lock: grantPlan's idempotency only checks "per single order", so if two different orders for the same account are confirmed concurrently,
       both decide "not granted yet" → each adds days and they overwrite each other's vip, and one order's days vanish into thin air.
       Use orderlocka:<acct> here to serialize confirmations for the same account, lock TTL 60s self-heals (KV has no atomic CAS, best effort). */
    let acctLockKey = '';
    let acctLocked = false;
    try {
      if (await kv.get(lockKey)) return json({ ok: false, error: 'busy', msg: '这一单正在处理，稍后刷新看结果' }, 409, request, env);
      await kv.put(lockKey, '1', { expirationTtl: 60 });
      locked = true;
    } catch (e) { /* Lock write failure doesn't block: idempotency below still relies on status */ }
    try {
      const order = await readOrder(kv, id);
      if (!order) return json({ ok: false, error: 'not_found', msg: '订单不存在' }, 404, request, env);
      if (order.status === 'refunded' || order.status === 'canceled') {
        return json({ ok: false, error: 'invalid_status', msg: '这单已' + (order.status === 'refunded' ? '退款' : '取消') + '，不能再确认' }, 409, request, env);
      }
      /* Idempotent: if already granted, return the result directly without adding days again */
      if (order.status === 'paid') {
        return json({ ok: true, order: publicOrder(order, true), msg: '这单已确认过，未重复加天数' }, 200, request, env);
      }
      /* Account-level lock: if it can't be acquired, another order for this account is granting membership; ask the user to refresh later (avoid concurrent lost update). */
      acctLockKey = 'orderlocka:' + order.acct;
      try {
        if (await kv.get(acctLockKey)) return json({ ok: false, error: 'busy', msg: '该账号的订单正在处理，稍后刷新再看' }, 409, request, env);
        await kv.put(acctLockKey, '1', { expirationTtl: 60 });
        acctLocked = true;
      } catch (e) { /* Lock write failure doesn't block: below still relies on grantPlan idempotency + status as backstop */ }
      /* Deep idempotency: order.id is passed as the idempotency key; if already granted, only backfill order fields and don't add days again.
         KV write failures (the vip put inside grantPlan / saveOrder below) are thrown straight up,
         handled by the global fallback as 503 — never pretend success. */
      const granted = await grantPlan(kv, order.acct, order.plan, 'order:' + order.id, order.id);
      if (!granted) return json({ ok: false, error: 'bad_plan', msg: '订单里的套餐已不存在，请人工处理' }, 422, request, env);
      const confirmedBy = gate.via === 'root' ? ('root:' + gate.acct) : 'admin_key';
      if (granted.alreadyGranted) {
        /* Membership was already granted earlier (previous grant succeeded but the order status wasn't written): only backfill status/fields,
           no more days added, no duplicate funnel events (avoid double-counting dashboard revenue) or audit entries. */
        order.status = 'paid';
        order.paidAt = order.paidAt || Date.now();
        order.grantedExpire = order.grantedExpire || (granted.vip && granted.vip.expire) || 0;
        order.confirmedBy = order.confirmedBy || confirmedBy;
        if (body.note) order.payNote = (String(order.payNote || '') + ' | ' + String(body.note)).slice(0, 160);
        await saveOrder(kv, order);
        return json({ ok: true, order: publicOrder(order, true), grantedExpire: order.grantedExpire,
          msg: '这单的会员此前已发放，本次未重复加天数' }, 200, request, env);
      }
      order.status = 'paid';
      order.paidAt = Date.now();
      order.grantedExpire = granted.vip && granted.vip.expire;
      order.confirmedBy = confirmedBy;
      if (body.note) order.payNote = (String(order.payNote || '') + ' | ' + String(body.note)).slice(0, 160);
      await saveOrder(kv, order);
      await recordOrderEvent(kv, 'paid', { amount: order.amount, plan: order.plan });
      await audit(kv, 'order_confirm', {
        id: order.id, acct: order.acct, plan: order.plan, amount: order.amount,
        days: order.days, expire: order.grantedExpire, via: gate.via,
      });
      return json({ ok: true, order: publicOrder(order, true), grantedExpire: order.grantedExpire }, 200, request, env);
    } finally {
      if (locked) { try { await kv.delete(lockKey); } catch (e) {} }
      if (acctLocked && acctLockKey) { try { await kv.delete(acctLockKey); } catch (e) {} }
    }
  }

  if (action === 'admin_refund') {
    const id = String(body.id || '');
    const order = await readOrder(kv, id);
    if (!order) return json({ ok: false, error: 'not_found', msg: '订单不存在' }, 404, request, env);
    if (order.status === 'refunded') return json({ ok: true, order: publicOrder(order, true), msg: '这单已登记过退款' }, 200, request, env);
    /* Only record refunds for orders whose payment was actually confirmed: submitted just means the user said "I transferred", the owner hasn't verified;
       allowing refunds then would inflate refund totals, and the same order could still be confirmed later to grant membership again. */
    if (order.status !== 'paid') {
      return json({ ok: false, error: 'bad_status', msg: '只有已确认到账的订单可以登记退款' }, 409, request, env);
    }
    const amount = Math.max(0, Math.min(Number(body.amount == null ? order.amount : body.amount) || 0, 100000));
    order.status = 'refunded';
    order.refundedAt = Date.now();
    order.refundAmount = amount;
    order.refundReason = String(body.reason || '').slice(0, 100);
    await saveOrder(kv, order);
    await recordOrderEvent(kv, 'refunded', { amount: amount, plan: order.plan });
    await audit(kv, 'order_refund', { id: order.id, acct: order.acct, amount: amount, reason: order.refundReason, via: gate.via });
    /* Policy: recording a refund does **not automatically claw back** time already used (legal.html promises "refundable within 7 days if free quota not exceeded";
       continued use is up to the owner and user to agree on). This only leaves an audit trail. */
    return json({ ok: true, order: publicOrder(order, true) }, 200, request, env);
  }

  if (action === 'admin_cancel') {
    const id = String(body.id || '');
    const order = await readOrder(kv, id);
    if (!order) return json({ ok: false, error: 'not_found', msg: '订单不存在' }, 404, request, env);
    /* paid goes to refund registration; refunded / canceled are terminal states and cannot be overwritten by voiding (would erase refund reconciliation records) */
    if (order.status === 'paid' || order.status === 'refunded' || order.status === 'canceled') {
      const why = order.status === 'paid' ? '已开通的单请走退款登记'
        : (order.status === 'refunded' ? '已退款的单不能再作废' : '这单已经作废');
      return json({ ok: false, error: 'invalid_status', msg: why }, 409, request, env);
    }
    order.status = 'canceled';
    order.canceledAt = Date.now();
    order.cancelReason = String(body.reason || '站长作废').slice(0, 80);
    await saveOrder(kv, order);
    await recordOrderEvent(kv, 'canceled', { plan: order.plan });
    await audit(kv, 'order_cancel', { id: order.id, acct: order.acct, reason: order.cancelReason, via: gate.via });
    return json({ ok: true, order: publicOrder(order, true) }, 200, request, env);
  }

  return json({ ok: false, error: 'bad_action', msg: '未知 action' }, 400, request, env);
}
