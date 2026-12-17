// Cloudflare Pages Functions shared module (leading underscore → not routed)
// Single server-side source of membership rules: tier table + add days / tier lookup / short-card quota.
//
// ⚠️ Why this file exists (PAY-01):
//   addVipDays / vipTierDays / isShortPlanQuota used to live separately in auth.js (admin.js also copied vipTierDays),
//   and the order module would have to copy a third — three copies would drift sooner or later (that's how the regex blew up historically).
//   Now: auth.js / admin.js / order.js all import from here; nobody may write another copy.
//
// 🔴 These rules are business decisions made after getting burned; **read the history comments in auth.js before changing behavior**:
//   · Renewal within validity: extends from the current expiry date (no downgrade)
//   · Purchase after expiry: starts a new tier from now (no inheriting a historical higher tier)
//   · 7-day card: doesn't add a new "full quota period"; after the remaining quota period ends, quota is 1/4 (isShortPlanQuota)
//   · Lifetime membership: expire = VIP_PERMANENT_EXPIRE (year 2286); all `expire > now` checks unchanged

/* Tier table: **server-side price source of truth**.
   ⚠️ Must match VIP_PLANS in js/pricing.js (prices 19/69/129, days 7/30/90).
      Prices sent by the frontend are never trusted: order.js only accepts price/days from here.
      When changing prices, change both files together; tests/_ci_static.cjs checks consistency, and CI fails on mismatch. */
export const PLANS = {
  week:    { id: 'week',    name: '7 天卡',  days: 7,  price: 19,  orig: 39 },
  month:   { id: 'month',   name: '30 天卡', days: 30, price: 69,  orig: 0  },
  quarter: { id: 'quarter', name: '90 天卡', days: 90, price: 129, orig: 0  },
};

export const VIP_PERMANENT_EXPIRE = 9999999999999;   // = 2286-11-20, long enough to be "permanent"

export function planOf(id) {
  const k = String(id || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(PLANS, k) ? PLANS[k] : null;
}

/* Only trust known tiers; for old records, conservatively infer from the total days from first activation to expiry.
   7/14 days treated as weekly-card tier, 29~31 days as monthly-card tier, longer as quarterly-card tier. */
export function vipTierDays(vip) {
  if (!vip || typeof vip !== 'object') return 0;
  const explicit = Number(vip.planDays || vip.grantedDays || 0);
  if (explicit > 0) return explicit;
  const plan = String(vip.plan || '').toLowerCase();
  if (plan === 'week' || plan === '7d') return 7;
  if (plan === 'month' || plan === '30d') return 30;
  if (plan === 'quarter' || plan === '90d') return 90;
  if (plan === 'permanent') return 3650;
  if (vip.grantedAt && vip.expire && vip.expire > vip.grantedAt) {
    const inferredDays = Math.round((vip.expire - vip.grantedAt) / 86400000);
    if (inferredDays > 0 && inferredDays <= 14) return 7;
    if (inferredDays >= 29 && inferredDays <= 92) return inferredDays <= 31 ? 30 : 90;
  }
  return 0;
}

export function isShortPlanQuota(vip) {
  if (!vip || !vip.expire || vip.expire >= VIP_PERMANENT_EXPIRE) return false;
  const fullUntil = Number(vip.fullUntil || 0);
  if (fullUntil > 0) return Date.now() >= fullUntil;
  const tierDays = vipTierDays(vip);
  if (tierDays > 0) return tierDays <= 7;
  return false;
}

/* Add membership days to an account (accumulates on the existing expire; if expired, starts from now).
   note is only used for new records; existing note / grantedAt are always preserved — renewals don't change the note.
   grantedId: passed in order confirmation scenarios with the order id, written in **the same kv.put** as this day addition
   into the vip.granted idempotency anchor array (PAY-01 deep idempotency: if the write fails, neither the days nor the anchor take effect,
   so there's no "days added but order id not recorded" causing duplicate grants on retry).
   Returns the membership record after writing (callers can return it to the frontend / write to audit directly). */
export async function addVipDays(kv, acct, days, note, grantedId) {
  let cur = null;
  try { cur = JSON.parse((await kv.get('vip:' + acct)) || 'null'); } catch (e) {}
  const now = Date.now();
  const prevExpire = (cur && cur.expire) || 0;
  const active = prevExpire > now;
  const base = active ? prevExpire : now;
  const expire = base + days * 86400000;
  const next = (cur && typeof cur === 'object') ? cur : {};
  const prevTierDays = active ? vipTierDays(cur) : 0;
  next.type = next.type || (note ? 'base' : 'invite');
  next.expire = expire;
  /* Historical higher tiers within validity don't downgrade: a 30-day member renewing 7 days keeps the full quota for the earlier full-quota period.
     But already-expired old tiers no longer count: after expiry, buying a 7-day card is just the 7-day tier — you can't get full quota free from a historical higher tier. */
  const planDays = Math.max(days, prevTierDays || 0);
  next.planDays = planDays;
  next.plan = planDays <= 7 ? 'week' : (planDays <= 30 ? 'month' : 'quarter');
  /* fullUntil records the moment the "full quota period" ends: a new 30/90-day purchase is recalculated from the start of this extension;
     7-day cards do not add a full quota period. For old records without this field, conservatively estimate the remaining full period based on the original tier. */
  let prevFullUntil = Number(next.fullUntil || 0);
  if (!prevFullUntil && active && prevTierDays > 7) {
    prevFullUntil = Math.min(prevExpire, now + prevTierDays * 86400000);
  }
  next.fullUntil = days > 7 ? (base + days * 86400000) : prevFullUntil;
  next.grantedAt = next.grantedAt || now;
  if (note && !next.note) { next.note = note; next.grantedAt = next.grantedAt || now; }
  /* Idempotency anchor: IDs of already granted orders are recorded in the granted array and persisted in the same kv.put as the days extension */
  if (grantedId) {
    if (!Array.isArray(next.granted)) next.granted = [];
    if (next.granted.indexOf(grantedId) < 0) next.granted.push(grantedId);
  }
  await kv.put('vip:' + acct, JSON.stringify(next));
  return next;
}

/* Grant membership by tier (for order confirmation). Returns null for an invalid plan; the caller responds with 422.
   orderId: order ID for deep idempotency — first check whether vip.granted already contains the order:
     · Already granted → return the record unchanged with alreadyGranted=true, **do not add days again** (the caller only fills in order fields);
     · Not granted → add days and write orderId into granted (in the same kv.put).
   KV write failures are thrown upward immediately and never faked as success (the global fallback in order.js translates them to 503). */
export async function grantPlan(kv, acct, planId, note, orderId) {
  const plan = planOf(planId);
  if (!plan) return null;
  const key = 'vip:' + acct;
  let cur = null;
  try { cur = JSON.parse((await kv.get(key)) || 'null'); } catch (e) {}
  const granted = (cur && Array.isArray(cur.granted)) ? cur.granted : [];
  if (orderId && granted.indexOf(orderId) >= 0) {
    return { plan, vip: (cur && typeof cur === 'object') ? cur : {}, alreadyGranted: true };
  }
  const rec = await addVipDays(kv, acct, plan.days, note, orderId);
  return { plan, vip: rec, alreadyGranted: false };
}

/* Membership state in the external API shape (consistent with the structure returned by auth.js login/vip_status).
   Expired / no record → null. */
export function vipPublic(vip) {
  if (!vip || !vip.expire || vip.expire <= Date.now()) return null;
  return { type: vip.type || 'base', expire: vip.expire };
}