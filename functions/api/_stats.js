// Cloudflare Pages Functions 共享模块（下划线开头 → 不参与路由）
// 付费漏斗的**服务端可信事件**（ANA-01）。
//
// 为什么单独一套：客户端埋点（/api/analytics）只能证明「浏览器点了什么」，
//   订单是否真开出、会员是否真到账，必须以服务端订单与 vip: 键为准 —— 这两件事在这里记。
//   客户端上报的 pricing_view / pay_click 仍走 /api/analytics，不在这里重复。
//
// 存储：`orderev:<YYYYMMDD>`（UTC 天）一个 JSON：
//   { created, submitted, paid, refunded, canceled, amount: 累计已收金额（元）, plans: {week:n,...} }
//   TTL 40 天（面板看近 7 天，留足余量）。
//
// ⚠️ KV 无原子自增：并发同一秒写同一天键可能少计 1 次。这只影响看板粒度，
//   **绝不参与任何权限/额度判断**（订单状态本身以 order:<id> 为真源）。
import { isShortPlanQuota } from './_vip.js';

export const EVENT_KEY_PREFIX = 'orderev:';

export function utcDay(d) {
  const x = d || new Date();
  const p = n => String(n).padStart(2, '0');
  return x.getUTCFullYear() + p(x.getUTCMonth() + 1) + p(x.getUTCDate());
}

/* 记一笔事件。extra: { amount, plan } 只在 paid 时传。 */
export async function recordOrderEvent(kv, name, extra) {
  if (!kv || !name) return;
  const key = EVENT_KEY_PREFIX + utcDay();
  try {
    let st = {};
    try { st = JSON.parse((await kv.get(key)) || '{}') || {}; } catch (e) { st = {}; }
    st[name] = (parseInt(st[name], 10) || 0) + 1;
    if (name === 'paid' && extra && Number(extra.amount) > 0) {
      st.amount = Math.round(((Number(st.amount) || 0) + Number(extra.amount)) * 100) / 100;
    }
    if (extra && extra.plan) {
      if (!st.plans || typeof st.plans !== 'object') st.plans = {};
      st.plans[extra.plan] = (parseInt(st.plans[extra.plan], 10) || 0) + 1;
    }
    /* 同键每秒最多 1 次写：失败静默（看板少 1 次，不影响任何人） */
    await kv.put(key, JSON.stringify(st), { expirationTtl: 40 * 86400 });
  } catch (e) { /* 统计永不连累主流程 */ }
}

/* 读近 N 天漏斗（admin 面板用）。返回 [{ day, ...计数 }]。 */
export async function readOrderEvents(kv, days) {
  const n = Math.max(1, Math.min(30, Number(days) || 7));
  const out = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const day = utcDay(d);
    let st = {};
    try { st = JSON.parse((await kv.get(EVENT_KEY_PREFIX + day)) || '{}') || {}; } catch (e) { st = {}; }
    out.push(Object.assign({ day: day, created: 0, submitted: 0, paid: 0, refunded: 0, canceled: 0, amount: 0, plans: {} }, st));
  }
  return out;
}

/* 短卡配额口径转发（admin 面板展示用，避免各页面再抄一份） */
export { isShortPlanQuota };