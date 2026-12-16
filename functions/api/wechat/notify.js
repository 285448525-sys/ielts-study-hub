import { readOrder, saveOrder, TERMINAL_ORDER_STATUS, audit } from '../order.js';
import { grantPlan, planOf } from '../_vip.js';
import { recordOrderEvent } from '../_stats.js';
import { verifyNotify, decryptResource } from '../_wechat.js';

/* /api/wechat/notify —— 微信支付 API v3 回调（Native 扫码支付成功通知）。
   无用户 session；鉴权只靠微信签名 + 商户 API v3 密钥。只接受 POST，Cache-Control: no-store。 */

const RESPONSE_OK = { code: 'SUCCESS', message: '成功' };

function wxJson(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export async function onRequest(context) {
  try { return await handle(context); }
  catch (e) {
    /* 系统错误必须回 5xx，让微信重试；不把错误原文（可能含密钥相关细节）回给调用方。 */
    return wxJson({ code: 'FAIL', message: '系统错误' }, 500);
  }
}

async function handle(context) {
  const { request, env } = context;
  if (request.method !== 'POST') return wxJson({ code: 'FAIL', message: '只支持 POST' }, 405);
  if (!env || !env.SYNC_KV) return wxJson({ code: 'FAIL', message: '云端存储未绑定' }, 503);
  if (!env.WECHAT_API_KEY_V3 || !env.WECHAT_PRIVATE_KEY ||
      !env.WECHAT_MCHID || !env.WECHAT_CERT_SERIAL_NO) {
    return wxJson({ code: 'FAIL', message: '支付通道未配置' }, 503);
  }

  const rawBody = await request.text();
  const ok = await verifyNotify(env, request.headers, rawBody);
  if (!ok) return wxJson({ code: 'FAIL', message: '签名校验失败' }, 401);

  let payload;
  try { payload = JSON.parse(rawBody); } catch (e) { return wxJson({ code: 'FAIL', message: '报文格式错误' }, 400); }
  if (payload.event_type !== 'TRANSACTION.SUCCESS') {
    /* 非支付成功事件：确认收到即可，不发放会员。 */
    return wxJson(RESPONSE_OK);
  }

  let resource;
  try { resource = await decryptResource(env, payload.resource); }
  catch (e) { return wxJson({ code: 'FAIL', message: '资源解密失败' }, 400); }

  if (!resource || resource.state !== 'SUCCESS') return wxJson(RESPONSE_OK);
  const id = String(resource.out_trade_no || '');
  if (!/^o[0-9a-z]{6,40}$/.test(id)) return wxJson({ code: 'FAIL', message: '订单号非法' }, 400);

  const kv = env.SYNC_KV;
  const lockKey = 'orderlock:' + id;
  let locked = false;
  try {
    if (await kv.get(lockKey)) return wxJson({ code: 'FAIL', message: '订单正在处理' }, 409);
    await kv.put(lockKey, '1', { expirationTtl: 60 });
    locked = true;
  } catch (e) { /* 锁写失败不挡路：仍靠 status + vip.granted 幂等兜底 */ }

  let acctLockKey = '';
  let acctLocked = false;
  try {
    const order = await readOrder(kv, id);
    if (!order) return wxJson({ code: 'FAIL', message: '订单不存在' }, 404);
    if (order.payChannel !== 'wechat_native') return wxJson({ code: 'FAIL', message: '支付渠道不匹配' }, 400);
    if (TERMINAL_ORDER_STATUS[order.status]) return wxJson(RESPONSE_OK);
    if (order.status === 'paid' && order.grantedExpire) return wxJson(RESPONSE_OK);

    const cents = parseInt(resource.amount && resource.amount.total, 10);
    if (cents !== Math.round(Number(order.amount) * 100) ||
        String((resource.amount && resource.amount.currency) || 'CNY') !== 'CNY') {
      return wxJson({ code: 'FAIL', message: '金额不匹配' }, 400);
    }

    const plan = planOf(order.plan);
    if (!plan) return wxJson({ code: 'FAIL', message: '套餐不存在' }, 400);

    acctLockKey = 'orderlocka:' + order.acct;
    try {
      if (await kv.get(acctLockKey)) return wxJson({ code: 'FAIL', message: '账号正在处理' }, 409);
      await kv.put(acctLockKey, '1', { expirationTtl: 60 });
      acctLocked = true;
    } catch (e) {}

    const granted = await grantPlan(kv, order.acct, order.plan, 'order:' + order.id, order.id);
    if (!granted) return wxJson({ code: 'FAIL', message: '套餐发放失败' }, 400);

    const wasGranted = !!granted.alreadyGranted;
    order.status = 'paid';
    order.paidAt = order.paidAt || Date.now();
    order.grantedExpire = order.grantedExpire || (granted.vip && granted.vip.expire) || 0;
    order.confirmedBy = order.confirmedBy || 'wechat_notify';
    order.wxTransactionId = String(resource.transaction_id || '');
    order.wxNotifyAt = Date.now();
    order.wxNotifyCount = (parseInt(order.wxNotifyCount, 10) || 0) + 1;
    await saveOrder(kv, order);
    if (!wasGranted) {
      await recordOrderEvent(kv, 'paid', { amount: order.amount, plan: order.plan });
      await audit(kv, 'order_confirm', {
        id: order.id, acct: order.acct, plan: order.plan, amount: order.amount,
        days: order.days, expire: order.grantedExpire, via: 'wechat_notify',
      });
    }
    return wxJson(RESPONSE_OK);
  } finally {
    if (locked) { try { await kv.delete(lockKey); } catch (e) {} }
    if (acctLocked && acctLockKey) { try { await kv.delete(acctLockKey); } catch (e) {} }
  }
}
