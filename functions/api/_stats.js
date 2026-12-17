// Cloudflare Pages Functions shared module (leading underscore → not routed)
// **Server-trusted events** for the paid funnel (ANA-01).
//
// Why a separate set: client-side tracking (/api/analytics) can only prove "what the browser clicked",
//   whether the order was really created and whether membership really arrived must be based on server-side orders and vip: keys — those two things are recorded here.
//   Client-reported pricing_view / pay_click still go through /api/analytics and aren't duplicated here.
//
// Storage: one JSON per `orderev:<YYYYMMDD>` (UTC day):
//   { created, submitted, paid, refunded, canceled, amount: cumulative received amount (CNY), plans: {week:n,...} }
//   TTL 40 days (the dashboard looks at the last 7 days, plenty of margin).
//
// ⚠️ KV has no atomic increment: concurrent writes to the same day key in the same second may undercount by 1. This only affects dashboard granularity,
//   **never participates in any permission/quota decision** (order status itself is sourced from order:<id>).
import { isShortPlanQuota } from './_vip.js';

export const EVENT_KEY_PREFIX = 'orderev:';

export function utcDay(d) {
  const x = d || new Date();
  const p = n => String(n).padStart(2, '0');
  return x.getUTCFullYear() + p(x.getUTCMonth() + 1) + p(x.getUTCDate());
}

/* Record one event. extra: { amount, plan } passed only for paid. */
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
    /* At most 1 write per second per key: failures are silent (dashboard loses 1 count, affects nobody) */
    await kv.put(key, JSON.stringify(st), { expirationTtl: 40 * 86400 });
  } catch (e) { /* Stats never hold up the main flow */ }
}

/* Read the funnel for the last N days (for admin panel). Returns [{ day, ...counts }]. */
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

/* Forward short-card quota rules (for admin panel display, so pages don't copy them again) */
export { isShortPlanQuota };