// Cloudflare Pages Functions 共享模块（下划线开头 → 不参与路由）
// 会员口径唯一服务端来源：档位表 + 发天 / 判档 / 短卡配额。
//
// ⚠️ 为什么要有这个文件（PAY-01）：
//   addVipDays / vipTierDays / isShortPlanQuota 原先各自长在 auth.js（admin.js 还抄了一份 vipTierDays），
//   订单模块要发会员就得再抄第三份 —— 三份口径迟早不同步（历史上正则是这么翻车的）。
//   现在：auth.js / admin.js / order.js 一律 import 这里，谁也不许再写副本。
//
// 🔴 这些规则是踩坑后定的业务口径，**改行为前先读 auth.js 里的历史注释**：
//   · 有效期内续期：从现到期日顺延（不降级）
//   · 已过期再买：从现在起算新档（不继承历史大档）
//   · 7 天卡：不新增「全额配额期」，余额度期结束后按 1/4 配额（isShortPlanQuota）
//   · 永久会员：expire = VIP_PERMANENT_EXPIRE（2286 年），所有 `expire > now` 判定零改动

/* 档位表：**服务端价格真源**。
   ⚠️ 必须与 js/pricing.js 的 VIP_PLANS 一致（价格 19/69/129，天数 7/30/90）。
      前端传价一律不可信：order.js 只认这里的 price/days。
      改价时两个文件一起改；tests/_ci_static.cjs 会做一致性比对，不一致 CI 直接红。 */
export const PLANS = {
  week:    { id: 'week',    name: '7 天卡',  days: 7,  price: 19,  orig: 39 },
  month:   { id: 'month',   name: '30 天卡', days: 30, price: 69,  orig: 0  },
  quarter: { id: 'quarter', name: '90 天卡', days: 90, price: 129, orig: 0  },
};

export const VIP_PERMANENT_EXPIRE = 9999999999999;   // = 2286-11-20，够「永久」

export function planOf(id) {
  const k = String(id || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(PLANS, k) ? PLANS[k] : null;
}

/* 只认可靠档位；老记录用首次开通到到期的总天数做保守推断。
   7/14 天视为周卡档，29~31 天视为月卡档，更长的视为季卡档。 */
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

/* 给账号加会员天数（在现有 expire 上累加，已过期则从现在起算）。
   note 仅用于新开记录；已有 note / grantedAt 一律保留，续期不改备注。
   grantedId：订单确认场景传入订单 id，与本次加天数**同一次 kv.put** 写入
   vip.granted 幂等锚点数组（PAY-01 深层幂等：写失败则整天数与锚点都不生效，
   不会「天数已加但订单 id 没记」导致重试重复发会员）。
   返回写入后的会员记录（调用方可直接回给前端/写审计）。 */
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
  /* 有效期内的历史大档不降级：30 天会员续 7 天，前面的全额期仍是全额。
     但已经过期的旧档不再参与：过期后再买 7 天卡就是 7 天档，不能靠历史大档白拿全额。 */
  const planDays = Math.max(days, prevTierDays || 0);
  next.planDays = planDays;
  next.plan = planDays <= 7 ? 'week' : (planDays <= 30 ? 'month' : 'quarter');
  /* fullUntil 记录「全额配额期」到哪一刻：新买 30/90 天从本次顺延起点重算；
     7 天卡不新增全额期。老记录没有该字段时按原档位保守推算剩余全额段。 */
  let prevFullUntil = Number(next.fullUntil || 0);
  if (!prevFullUntil && active && prevTierDays > 7) {
    prevFullUntil = Math.min(prevExpire, now + prevTierDays * 86400000);
  }
  next.fullUntil = days > 7 ? (base + days * 86400000) : prevFullUntil;
  next.grantedAt = next.grantedAt || now;
  if (note && !next.note) { next.note = note; next.grantedAt = next.grantedAt || now; }
  /* 幂等锚点：已发放订单 id 记入 granted 数组，与加天数在同一次 kv.put 里落盘 */
  if (grantedId) {
    if (!Array.isArray(next.granted)) next.granted = [];
    if (next.granted.indexOf(grantedId) < 0) next.granted.push(grantedId);
  }
  await kv.put('vip:' + acct, JSON.stringify(next));
  return next;
}

/* 按档位发会员（订单确认用）。plan 非法时返回 null，由调用方回 422。
   orderId：订单 id，用于深层幂等 —— 先查 vip.granted 是否已发放过该单：
     · 已发过 → 原样返回记录并置 alreadyGranted=true，**不重复加天数**（调用方只补订单字段）；
     · 未发过 → 加天数并把 orderId 写进 granted（同一次 kv.put）。
   KV 写失败会直接向上抛，绝不假装成功（由 order.js 全局兜底翻译成 503）。 */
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

/* 对外口径的会员状态（与 auth.js login/vip_status 下发结构一致）。
   过期 / 无记录 → null。 */
export function vipPublic(vip) {
  if (!vip || !vip.expire || vip.expire <= Date.now()) return null;
  return { type: vip.type || 'base', expire: vip.expire };
}