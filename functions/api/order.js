// Cloudflare Pages Function: /api/order —— 订单、收款确认与会员自动开通（PAY-01 · A 档）
//
// 现状（上线前）：pay.html 是「个人收款码 + 加站长微信」，付款后站长在 admin 手工开会员，
//   **没有订单号、没有付款记录、没有退款留痕** —— 一旦超过几十人就对不上账。
// 本文件补上「人工收款也要能对账」的最小闭环（A 档：不做支付回调，商户资质到位后再接 B 档）。
//
// 用户侧（session token 走 X-Session / body.token）：
//   create      { plan }                         → 建单，服务端定金额（前端传价一律不认）
//   submit      { id, payMethod?, note? }        → 「我已转账」，pending → submitted
//   my_orders   {}                               → 我最近的订单（最多 30 单）
//   get         { id }                           → 单笔（只能看自己的；管理员可看任意）
//   cancel      { id, reason? }                  → 尚未确认的单，用户自己取消
//
// 管理员侧（root 角色 session 或 X-Admin-Key，口径同 admin.js）：
//   admin_list    { status?, limit? }            → 订单列表（默认最近 200）
//   dashboard     {}                              → 近 7 天经营看板（漏斗/已收金额/待确认）
//   admin_confirm { id, note? }                  → 确认到账 → 幂等开会员
//   admin_refund  { id, amount?, reason? }       → 登记退款（不自动回收已用时长，但留痕）
//   admin_cancel  { id, reason? }                → 作废未确认单
//
// KV 键（SYNC_KV）：
//   order:<id>      { id, acct, plan, planName, days, amount, status, createdAt,
//                     submittedAt, payMethod, payNote, paidAt, grantedExpire, confirmedBy,
//                     refundedAt, refundAmount, refundReason, canceledAt, cancelReason }
//                   status: pending | submitted | paid | refunded | canceled
//   orderu:<acct>   最近 30 单的 id 数组（用户「我的订单」索引用，避免全表 list）
//   orderlock:<id>  确认/退款的处理锁（TTL 60s，防重复点击双发会员）
//   audit:<ts>-<rnd> 管理动作审计（与 admin.js 同结构，面板「操作审计」可看到）
//   orderev:<day>   漏斗可信事件（见 _stats.js）
//
// 🔴 金额以后端 PLANS 为准；body.amount 若传了且与档位价不符 → 422（挡住过期缓存页）。
// 🔴 会员发放幂等：状态非 paid 才发；发完即写 status=paid + grantedExpire。
//    并发双击由 orderlock 兜住（KV 无原子锁，但 60s 窗口足够挡住人工重复点击）。
import { readSession } from './auth.js';
import { corsHeaders, preflight } from './_cors.js';
import { checkAdmin } from './_admin.js';
import { planOf, grantPlan, vipPublic } from './_vip.js';
import { recordOrderEvent, readOrderEvents } from './_stats.js';
import { signRequest, authHeader, randomNonce } from './_wechat.js';

const ORDER_TTL = 400 * 86400;       // 订单留 400 天（对账够用，KV 不无限涨）
const ORDERS_PER_USER = 30;          // 每人索引里保留最近 30 单
const ADMIN_LIST_LIMIT = 200;
const BOUNDED_READ_BATCH = 6;        // KV 批量读并发上限（每批 Promise.all）
const ADMIN_KEY_CAP = 4000;          // 管理列表拉键上限（保留原口径）
const STATUSES = ['pending', 'submitted', 'paid', 'refunded', 'canceled'];
export const TERMINAL_ORDER_STATUS = { refunded: true, canceled: true };
/* dashboard 虽无 admin_ 前缀，也必须走管理员口：admin.html 的 orderApi('dashboard')
   发的是 {action:'dashboard'}，原来只按前缀分流会被误当普通用户 action → 400 bad_action，
   看板一直是坏的。这里用显式动作名单，不靠命名约定猜。 */
const ADMIN_ACTIONS = ['dashboard'].concat(
  ['admin_list', 'admin_confirm', 'admin_refund', 'admin_cancel']);
const DASH_KEY_CAP = 1000;           // 看板扫描上限：看板只看待处理量，有界且早停，不拉全表
const WECHAT_CODE_TTL = 14 * 60;     // Native 二维码短时有效（秒），到期前请重新生成订单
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

/* 终态：已退款/已取消的单不再计入待处理；状态变更也一律拒绝（见 confirm/cancel）。 */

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
  } catch (e) { /* 审计写失败不连累主操作 */ }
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
  /* 邮箱只给本人 / 管理员：用户接口绝不回别人的邮箱 */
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

/* 用户索引：新单插到最前，保留最近 30 单 */
async function indexOrder(kv, acct, id) {
  const key = 'orderu:' + acct;
  let list = [];
  try { list = JSON.parse((await kv.get(key)) || '[]'); } catch (e) { list = []; }
  if (!Array.isArray(list)) list = [];
  list = [id].concat(list.filter(x => x !== id)).slice(0, ORDERS_PER_USER);
  try { await kv.put(key, JSON.stringify(list)); } catch (e) { /* 索引失败不影响下单：管理员仍能按 order: 前缀看到 */ }
}

/* 有界拉键：kv.list 按 UTF-8 字典序升序列键，而订单 id 的时间戳前缀也随创建时间递增。
   只取前 cap 个键 = 只看到最老的订单，订单量一过 cap，看板与列表就会漏掉最新待确认单。
   正确姿势：仍逐页取键，但滑窗只看最后 cap 个，读键数封顶、内存有界。
   分页/网络错误向上抛，由调用方决定降级还是走全局兜底。 */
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

/* 有界并发批读：每批最多 BOUNDED_READ_BATCH 个，Promise.all + 单键 try/catch。
   单键读坏/JSON 损坏只丢该条（返回 null 由调用方跳过），不连累整批。 */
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

/* 🔴 全局兜底（与 auth.js 分类口径一致）：任何未捕获异常都返回**带 CORS** 的人话 JSON，
   不再抛裸 500。KV 写入配额耗尽是线上实测真凶，优先翻译为 503 kv_busy；
   可选写（审计/索引/统计）仍由各自局部 try/catch 吞错，不会走到这里。
   业务校验错误仍由内部 json() 正常返回，不会被本兜底改写。 */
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

  /* ---- 管理员动作先分流：不走用户 session 校验，但必须过 root/ADMIN_KEY ---- */
  if (ADMIN_ACTIONS.indexOf(action) >= 0 || action.indexOf('admin_') === 0) {
    const gate = await checkAdmin(request, env);
    if (!gate.ok) return json({ ok: false, error: gate.error, msg: gate.msg }, gate.status, request, env);
    return handleAdmin(request, env, kv, body, gate);
  }

  /* ---- 用户动作：一律要登录（token 只认 X-Session / body.token，不收 ?session=） ---- */
  const sess = await readSession(kv, request, body, false);
  if (!sess) return json({ ok: false, error: 'unauthorized', msg: '登录已过期，请重新登录' }, 401, request, env);
  const acct = sess.acct;

  if (action === 'create') {
    const plan = planOf(body.plan);
    if (!plan) return json({ ok: false, error: 'bad_plan', msg: '套餐不存在，回会员页重新选一次' }, 422, request, env);
    /* 建单一次写 4 个 KV 键。限流：同账号每天最多 12 单、同 IP 每天最多 30 单，
       挡住循环下单把全站共享的 1000 次/日写配额烧穿。计数键按 UTC 日分片 + TTL 自愈。 */
    const _p = n => String(n).padStart(2, '0');
    const _d = new Date();
    const day = _d.getUTCFullYear() + _p(_d.getUTCMonth() + 1) + _p(_d.getUTCDate());
    const ipRaw = String((request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || '')).split(',')[0].trim();
    const rateKeys = ['orderrate:' + acct + ':' + day, 'orderip:' + (ipRaw || 'unknown') + ':' + day];
    const limits = [12, 30];
    /* 两段式：先读齐所有 used 并逐一比对上限，全部通过后再逐个写 used+1。
       原单段实现把写放在检查循环里，rateKeys=[账号,IP] 时若 IP 超限先返回 429，
       账号计数其实已被 +1 —— 被拒绝的请求仍会消耗账号日额度。 */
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
      /* 必须写回 used + 1，不能写常量 '1'：原实现每天第一次写 1，
         之后每次仍覆盖成 1，账号/IP 日限流永远不会累计生效。 */
      try { await kv.put(rateKeys[i], String(rateUsed[i] + 1), { expirationTtl: 172800 }); }
      catch (e) {
        if (/limit/i.test(String(e && e.message))) {
          return json({ ok: false, error: 'kv_busy', msg: '云端存储今日写入配额已用完，明早再试' }, 503, request, env);
        }
        /* 非配额异常：限流退化（不阻断下单），避免把用户正常支付挡在门外 */
      }
    }
    /* 前端若传了金额：只用于核对，绝不采用 */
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

    /* 微信 Native：建单后调微信下单拿 code_url。密钥只从 env 读，失败不放行无二维码订单。 */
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
        /* 下单失败：作废本单（未支付、无二维码不能留在用户订单列表里占额度）。 */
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
    /* submitted 重复提交只刷新备注，不重复记漏斗事件（看板 submitted 数不虚增）。 */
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
    /* 顺手回会员状态，pay.html 可以据此显示「已开通」 */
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
        /* 二维码 TTL 短于订单 TTL；过期后清掉内存串，免得仍显示扫不了的旧码。 */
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
    /* 已提交（用户说已转账、站长待核账）的单不允许用户自己取消：否则站长收到转账后
       发现单已 canceled，无法 confirm 开会员，钱单两空。要取消请走站长确认流程。 */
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

/* ================= 管理员动作 ================= */
async function handleAdmin(request, env, kv, body, gate) {
  const action = String(body.action || '');

  /* 经营看板（ANA-01）：近 7 天服务端可信漏斗 + 待处理订单 + 已收金额。
     所有数字来自 KV 真实订单/事件，前端不自己拼数字。 */
  if (action === 'dashboard') {
    const events = await readOrderEvents(kv, 7);
    /* 「浏览」来自客户端埋点 funnel:<UTC日>（ANA-01），仅供看板展示、不参与任何权限判断。
       与订单可信事件区分：这里只取 pricing_view 计数字段。 */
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
      const keys = await fetchOrderKeys(kv, DASH_KEY_CAP);   // 有界 + 只留最新 cap 个键
      const orders = await readOrdersBatched(kv, keys);      // 并发 ≤ 6，单键失败跳过
      for (const o of orders) {
        if (TERMINAL_ORDER_STATUS[o.status]) continue;
        if (o.status === 'submitted') pendingSub++;
        else if (o.status === 'pending') pendingNew++;
      }
    } catch (e) { /* 看板降级：待处理数为 0，不影响主流程 */ }
    return json({ ok: true, events: events,
      pending: { submitted: pendingSub, pending: pendingNew },
      revenue: Math.round(revenue * 100) / 100,
      msg: '近 7 天按 UTC 日统计' }, 200, request, env);
  }

  if (action === 'admin_list') {
    const want = String(body.status || '').trim();
    if (want && STATUSES.indexOf(want) < 0) return json({ ok: false, error: 'bad_status' }, 422, request, env);
    const limit = Math.min(ADMIN_LIST_LIMIT, Math.max(1, parseInt(body.limit, 10) || ADMIN_LIST_LIMIT));
    /* 先用 kv.list 的 limit 截断键（单页 1000、总量到 cap 早停），
       再按并发 ≤ 6 批读 —— 不再「拉到 4000 键后逐个 await kv.get」 */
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
    /* 账号级锁：grantPlan 的幂等只按「单个订单」判，同一账号的两张不同订单若被并发确认，
       两者都判定「未发放过」→ 各自加天数后互相覆盖 vip，其中一单的天数凭空丢失。
       这里用 orderlocka:<acct> 串行化同一账号的确认，锁 TTL 60s 自愈（KV 无原子 CAS，尽力而为）。 */
    let acctLockKey = '';
    let acctLocked = false;
    try {
      if (await kv.get(lockKey)) return json({ ok: false, error: 'busy', msg: '这一单正在处理，稍后刷新看结果' }, 409, request, env);
      await kv.put(lockKey, '1', { expirationTtl: 60 });
      locked = true;
    } catch (e) { /* 锁写失败不挡路：下面仍然靠 status 判定幂等 */ }
    try {
      const order = await readOrder(kv, id);
      if (!order) return json({ ok: false, error: 'not_found', msg: '订单不存在' }, 404, request, env);
      if (order.status === 'refunded' || order.status === 'canceled') {
        return json({ ok: false, error: 'invalid_status', msg: '这单已' + (order.status === 'refunded' ? '退款' : '取消') + '，不能再确认' }, 409, request, env);
      }
      /* 幂等：已经开过的直接回结果，不重复加天数 */
      if (order.status === 'paid') {
        return json({ ok: true, order: publicOrder(order, true), msg: '这单已确认过，未重复加天数' }, 200, request, env);
      }
      /* 账号级锁：拿不到就说明该账号另一单正在开会员，让用户稍后刷新（避免并发覆盖 lost update）。 */
      acctLockKey = 'orderlocka:' + order.acct;
      try {
        if (await kv.get(acctLockKey)) return json({ ok: false, error: 'busy', msg: '该账号的订单正在处理，稍后刷新再看' }, 409, request, env);
        await kv.put(acctLockKey, '1', { expirationTtl: 60 });
        acctLocked = true;
      } catch (e) { /* 锁写失败不挡路：下面仍靠 grantPlan 幂等 + status 兜底 */ }
      /* 深层幂等：order.id 作为幂等键传入，已发放过就只补订单字段，不重复加天数。
         KV 写失败（grantPlan 内部的 vip put / 下面的 saveOrder）直接向上抛，
         由全局兜底返回 503，绝不假装成功。 */
      const granted = await grantPlan(kv, order.acct, order.plan, 'order:' + order.id, order.id);
      if (!granted) return json({ ok: false, error: 'bad_plan', msg: '订单里的套餐已不存在，请人工处理' }, 422, request, env);
      const confirmedBy = gate.via === 'root' ? ('root:' + gate.acct) : 'admin_key';
      if (granted.alreadyGranted) {
        /* 会员此前已发放（上轮 grant 成功但订单状态没写进去）：只补写状态/字段，
           不再加天数、不重复记漏斗事件（避免看板营收重复累加）/审计。 */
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
    /* 只给真正已确认到账的单登记退款：submitted 只是用户说「我转了」，站长没核账；
       若允许此时退款，会虚增退款额，之后同一单仍能 confirm 再开会员。 */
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
    /* 口径：退款登记**不自动扣回**已用时长（legal.html 承诺的是「7 天内未超免费额度可退」，
       是否续用由站长与用户约定）。这里只留痕。 */
    return json({ ok: true, order: publicOrder(order, true) }, 200, request, env);
  }

  if (action === 'admin_cancel') {
    const id = String(body.id || '');
    const order = await readOrder(kv, id);
    if (!order) return json({ ok: false, error: 'not_found', msg: '订单不存在' }, 404, request, env);
    /* paid 走退款登记；refunded / canceled 是终态，不能再用作废覆盖（会抹掉退款对账口径） */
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
