// Cloudflare Pages Function: /api/auth —— 邮箱 + 密码登录（注册 / 登录 / 改密码 / 找回 / 登出）
//
// ⭐ 10/21 她拍板：**只能邮箱登录**——手机号 / 用户名的注册与登录通道前后端全部删除。
//   现在账号只有一个形态：一个真实邮箱（必须收得到验证码）。
//   · email_code      给邮箱发 6 位验证码（Resend；60s 冷却 / 每天 5 封）
//   · email_register  邮箱 + 验证码 + 密码 + 邀请码(选填) → PBKDF2 存哈希（绝不存明文）
//   · login           邮箱 + 密码 → 验密码，发 30 天 session token（/api/sync 凭 X-Session 读写）
//   · change          登录态下验旧密码 → 换新密码（旧登录凭证全部失效，需重新登录）
//   · email_reset     邮箱 + 验证码 → 重设密码（忘了密码的唯一自救路）
//   · logout          删 session
//   已删除：老的 `action:'register'`（手机号/用户名 + 密码）与 body.phone 兼容入参。
//   老的手机号/用户名账号在 KV 里仍是 user:<acct> / sync:<acct> 键，数据一条没删，
//   只是再也登不进来（她 10/21 明确要的取舍）；需要找回请找站长手工处理。
//
// 邀请码分两套，注册时填了码只按其中一套生效：
//   ① 站长内测码 inv:<CODE> = { max, used, created, vipDays? }，由 /api/admin 生成；
//      vipDays > 0 送对应天数会员，vipDays = 0 只计使用次数，老码无该字段按 30 天兜底。
//   ② 用户裂变码 inv2e:<CODE> = <邀请人邮箱>，注册时双方各得 7 天，邀请人累计最多 30 天。
// 注册成功才消耗内测码、才发放会员；注册失败不吃码、不发放。
//
// KV 键（SYNC_KV）：
//   user:e:<email> { salt, hash, created, via:'email' }  —— PBKDF2-SHA256 10 万次迭代 + 随机盐
//                  （rechash 是恢复码时代的遗留字段：存量账号还带着，新注册/改密不再写入，留着无害）
//   user:<acct>    —— 10/21 前手机号/用户名账号的老记录，只读保留、不再写入（见下方兼容口径）
//   sess:<token>   { acct }                           —— TTL 30 天（30 天后需重新登录）
//   fail:<acct>    登录失败计数（10 次锁 15 分钟，防在线爆破；TTL 自愈）
//   authgen:<acct> 登录代次（改密/找回后 +1，旧登录凭证立即失效）
//   ecfail:<email> 邮箱验证码失败计数（10 次锁 15 分钟；TTL 自愈）
//   inv:<CODE>     { max, used, created, vipDays? }      —— 站长邀请码（注册选填；vipDays=送会员天数；无 TTL）
//   inv2e:<CODE>   <邀请人邮箱>                        —— 用户邀请码反查（my_invite / 裂变发放）
//   数据键 sync:e:<email> / meta:e:<email> 归 /api/sync 管。
//
// 兼容口径（老账号）：
//   · 10/21 前用手机号/用户名注册的账号：云端记录与学习数据**一条都没删**（user:<acct> / sync:<acct>），
//     但登录入口已随本次改造下线——她明确要「只留邮箱登录」。需要恢复请找站长手工迁移。
//   · 老的「register 允许无密码号直接设密码」通道一并删除：它正是「第一个知道号码的人接管该号」
//     的漏洞面，留着等于给已下线的手机号通道开一扇后门。

/* 🔴 SEC-01（12-15）：CORS 不再回 `*` —— 见 _cors.js 的来源白名单说明。
   每个请求按 Origin 现算，白名单外的 Origin 不回 ACAO（浏览器拒绝）。 */
import { corsHeaders, preflight } from './_cors.js';
/* 🔴 PAY-01（12-15）：会员口径（发天/判档/短卡配额）抽到 _vip.js 共用，
   本文件与 admin.js、order.js 引用同一份。**不许再在本文件里写副本。** */
import { addVipDays, isShortPlanQuota, vipTierDays, vipPublic } from './_vip.js';
/* 🔴 10/5 17:10 修正诊断（此前误诊为 CPU/PBKDF2，已撤销）：
   debug 字段实测 err = "KV put() limit exceeded for the day." ——
   **真凶 = KV 免费版每日写入配额（1000 次/天）耗尽**，不是 CPU。
   证据链：register(put user:) / login(put sess:) / sync(put sync:) 全 500；
   logout（不写 KV）200 正常；pbkdf2 10 万次**每次都跑完了**（错误发生在 put 那一行）。
   配额按 UTC 天重置（北京时间早 8 点），代码无法绕过 —— 能做的只有把错误说成人话。
   ⚠️ 根因是我当天跑了十几轮探针（每轮多次注册/登录/同步，全是 KV 写）。
   🔑 探针纪律：跑真接口的探针**当天写入次数也要预算**，别一天烧穿两次。 */
const PBKDF2_ITER = 100000;
const SESS_TTL = 30 * 24 * 3600;          // session 30 天
const LOCK_TTL = 15 * 60;                 // 失败锁定 15 分钟
const MAX_FAILS = 10;
const CODE_FAIL_TTL = 15 * 60;            // 邮箱验证码失败锁定 15 分钟
const MAX_CODE_FAILS = 10;
/* 10/13 注册限流：邮箱验证码挡假邮箱；一人拿一批真邮箱仍可批量注册薅邀请 → 同 IP 每日上限 */
const REG_PER_IP_PER_DAY = 10;
// ⭐ 10/21 她拍板：账号只能是邮箱。手机号/用户名注册登录前后端全删，正则收窄成纯邮箱。
//   格式口径与前端 login.html / functions/api/sync.js / admin.js 完全一致，改一处必须同步另三处。
/* ⚠️ 10/21 三级权限：本常量与 acctKey() 已 export —— functions/api/roles.js 直接 import 复用，
   不许在别的接口里再写一份正则（历史上三处拷贝不同步 → 401 → token 被清）。 */
export const ACCT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/* ===== 邀请裂变常量与工具（10/13 她拍板） ===== */
const INVITE_REWARD_DAYS = 7;    /* 双方各得 7 天 */
const INVITE_CAP_DAYS = 30;      /* 每人累计收益上限 30 天（≈ 最多邀 4 人） */

/* 邀请码 = 邮箱的 PBKDF2 哈希前 8 位：稳定（同邮箱永远同码）、不可逆、免存储。 */
async function inviteCodeOf(kv, acct) {
  try {
    const salt = 'a1b2c3d4e5f60718';   /* 🔴 必须是合法 hex：pbkdf2() 内部走 hexToBuf(salt)，非 hex 会抛异常 → 500 */
    const h = await pbkdf2(String(acct || ''), salt);
    return h.slice(0, 8).toUpperCase();
  } catch (e) { return ''; }
}

/* 反查：邀请码 → 账号。邀请码是邮箱哈希，无法直接反推，
   所以注册时把「邀请码 → 被邀人邮箱」的映射存下来（inv2e:<code>），仅用于发放。 */
async function acctOfInvite(kv, code) {
  try { return (await kv.get('inv2e:' + code)) || ''; } catch (e) { return ''; }
}

/* 站长邀请码：先读有效性，再在账号落库成功后消耗并发会员。
   账号写入失败时绝不消耗，避免重试时码已少一次或会员发到不存在的账号。 */
async function adminInviteOf(kv, code) {
  if (!code) return null;
  let inv = null;
  try { inv = JSON.parse((await kv.get('inv:' + code)) || 'null'); } catch (e) { return null; }
  if (!inv || !Number.isFinite(Number(inv.max)) || Number(inv.max) < 1) return null;
  if ((Number(inv.used) || 0) >= Number(inv.max)) return null;
  return inv;
}

async function consumeAdminInvite(kv, code, acct) {
  const inv = await adminInviteOf(kv, code);
  if (!inv) return { ok: false };
  inv.used = (Number(inv.used) || 0) + 1;
  await kv.put('inv:' + code, JSON.stringify(inv));
  const rawDays = Number(inv.vipDays == null ? 30 : inv.vipDays);
  const days = Number.isFinite(rawDays) && rawDays > 0
    ? Math.min(Math.round(rawDays), 3650)
    : 0;
  if (days > 0) await addVipDays(kv, acct, days, 'invite:' + code);
  return { ok: true, days: days };
}

/* 发放：给邀请人和被邀人各加 INVITE_REWARD_DAYS 天会员。
   上限判定只看邀请人累计（被邀人想再邀也走自己的码，互不占用）。 */
async function grantInvite(kv, inviteCode, invitedAcct) {
  const inviterAcct = await acctOfInvite(kv, inviteCode);
  if (!inviterAcct || inviterAcct === invitedAcct) return { ok: false, msg: '自邀无效' };
  let st = { invited: 0, earnedDays: 0 };
  try { st = JSON.parse((await kv.get('invst:' + inviterAcct)) || 'null') || st; } catch (e) {}
  const remaining = INVITE_CAP_DAYS - (st.earnedDays || 0);
  if (remaining < INVITE_REWARD_DAYS) return { ok: false, msg: '对方邀请额度已用完' };
  /* 被邀人得额度 */
  await addVipDays(kv, invitedAcct, INVITE_REWARD_DAYS);
  /* 邀请人得额度 + 累计 */
  await addVipDays(kv, inviterAcct, INVITE_REWARD_DAYS);
  st.invited = (st.invited || 0) + 1;
  st.earnedDays = (st.earnedDays || 0) + INVITE_REWARD_DAYS;
  await kv.put('invst:' + inviterAcct, JSON.stringify(st));
  return { ok: true, earnedDays: st.earnedDays };
}

/* addVipDays / vipTierDays / isShortPlanQuota 已移到 ./_vip.js（PAY-01）。
   业务口径一行未改 —— 有效期内顺延不降级、过期重算、7 天卡不新增全额期。 */

/* 🔴 10/21：账号 → KV 键名统一入口。邮箱-only 后只剩 user:e:<email> 一种形态。
   老手机号/用户名账号的 user:<acct> 键仍在云端（数据一条没删），但已无登录入口；
   这里保留 else 分支，是为了 admin 面板清理存量探针账号时键名能对上，不是给新账号用的。 */
export function acctKey(acct) {
  const a = String(acct || '').trim().toLowerCase();
  return a.indexOf('@') >= 0 ? 'user:e:' + a : 'user:' + a;
}

/* json(obj, status, cors)。handleRequest 内部会用闭包包一层不带 cors 的同名函数，
   40 多个调用点因此不用改。 */
function makeJson(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    }, cors || {}),
  });
}

function badEmail(p) { return !ACCT_RE.test(String(p || '')); }
function badPass(p) { return typeof p !== 'string' || p.length < 6 || p.length > 64; }

function bufToHex(buf) {
  const v = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < v.length; i++) s += v[i].toString(16).padStart(2, '0');
  return s;
}
function hexToBuf(hex) {
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}
function randHex(nBytes) {
  const b = new Uint8Array(nBytes);
  crypto.getRandomValues(b);
  return bufToHex(b);
}
function secureSixDigitCode() {
  const b = new Uint8Array(4);
  crypto.getRandomValues(b);
  const v = new DataView(b.buffer).getUint32(0, false);
  return String(100000 + (v % 900000));
}
function hashEqual(a, b) {
  const aa = String(a || '');
  const bb = String(b || '');
  let diff = aa.length ^ bb.length;
  for (let i = 0; i < Math.max(aa.length, bb.length); i++) {
    diff |= (aa.charCodeAt(i) || 0) ^ (bb.charCodeAt(i) || 0);
  }
  return diff === 0;
}
/* 🔴 10/5 16:45 CPU 超限保护：
   Workers 免费版 CPU 限额很小，PBKDF2 迭代一高就抛 "error code: 1101"（裸 500，前端只看到
   "Failed to load resource: 500"，完全不知道发生了什么）。
   这里包一层：① 迭代数再高也不抛，② 真超限时抛出**带 error code 的人话错误**，
   前端可以提示"服务繁忙，请稍后再试"而不是让用户以为密码错了。 */
async function pbkdf2(password, saltHex) {
  try {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: hexToBuf(saltHex), iterations: PBKDF2_ITER }, key, 256);
    return bufToHex(bits);
  } catch (e) {
    const err = new Error('密码加密失败：算力配额已用尽（今日调用过多）。请稍后再试，或联系站长。');
    err.code = 'crypto_busy';
    err.cause = e;
    throw err;
  }
}

/* 失败计数：达到上限返回 true（已锁）。锁定期内直接拒绝，不给验证机会 */
async function failLock(kv, kind, acct, fails) {
  const key = 'fail' + kind + ':' + acct;
  if (fails) {
    const n = parseInt((await kv.get(key)) || '0', 10) + 1;
    await kv.put(key, String(n), { expirationTtl: LOCK_TTL });
    return n >= MAX_FAILS;
  }
  return parseInt((await kv.get(key)) || '0', 10) >= MAX_FAILS;
}
const failClear = (kv, kind, acct) => kv.delete('fail' + kind + ':' + acct).catch(() => {});

async function codeFailLocked(kv, email) {
  const key = 'ecfail:' + email;
  try { return (parseInt((await kv.get(key)) || '0', 10) || 0) >= MAX_CODE_FAILS; }
  catch (e) { return false; }
}
async function codeFailAdd(kv, email) {
  const key = 'ecfail:' + email;
  try {
    const n = (parseInt((await kv.get(key)) || '0', 10) || 0) + 1;
    await kv.put(key, String(n), { expirationTtl: CODE_FAIL_TTL });
  } catch (e) {}
}
const codeFailClear = (kv, email) => kv.delete('ecfail:' + email).catch(() => {});

/* ═══ ACCT-02（12-15）· 注销时的数据清理工具 ═══ */
const CLEAN_CAP = 2000;     /* session / 反馈：单次请求每个前缀最多处理 2000 个键（KV 写配额保护，剩余交下次重试） */
const SCAN_CAP = 5000;      /* 订单 / 审计：全量分页的兜底安全上限，防止超大表一次跑爆 Worker */
function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
/* 邮箱深度脱敏：审计 detail 里的 acct / students（逗号拼接）/ diffs 等都可能夹带邮箱，
   只按字段名精确匹配会漏。这里把所有字符串值中出现的该邮箱（大小写不敏感）换成 [已注销]。 */
function redactEmailDeep(node, acct) {
  let hit = false;
  /* 前后加「邮箱字符」边界：防止 a@x.com 把 ba@x.com 的尾巴也替换掉（误伤他人账号） */
  const re = new RegExp('(^|[^A-Za-z0-9._%+\\-])' + escRe(acct) + '(?![A-Za-z0-9._%+\\-])', 'gi');
  (function walk(o) {
    if (!o || typeof o !== 'object') return;
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (typeof v === 'string') {
        const nv = v.replace(re, '$1[已注销]');
        if (nv !== v) { o[k] = nv; hit = true; }
      } else if (v && typeof v === 'object') walk(v);
    }
  })(node);
  return hit;
}
/* list 返回的键可能带 expiration（unix 秒）。重写匿名化内容时保持原到期时间；
   读不到到期信息就退回该前缀的默认 TTL —— 绝不把有 TTL 的记录写成永久。 */
function ttlLeftOf(item, fallback) {
  const exp = Number(item && (item.expiration || (item.metadata && item.metadata.expiration))) || 0;
  if (exp > 0) {
    const left = Math.floor(exp - Date.now() / 1000);
    return Math.max(60, Math.min(left, 400 * 86400));
  }
  return fallback;
}

/* ═══ KV-01（12-15）验证码键合并：`ec:<email>` 一个 JSON 存三件事 ═══
   原实现「码 / 60s 冷却 / 当日发送数」= 三个键三次写（10/13 起），每次发信 4 写（含发送锁）。
   现在：{ code, exp(码有效期 ms), cd(下次可发 ms), day(UTC 日), n(当日已发) } 一次读写。
   老格式（裸验证码字符串 + ec_cd:/ec_d: 键）**继续兼容读**：读到裸字符串按 KV TTL 判有效期，
   冷却与当日计数当作 0 —— 存量用户在 10 分钟过渡期内不会被打回。
   ⚠️ 顺序铁律不变（10/22 线上故障修过的）：**先发信成功，再写这个键**；
      发信失败不产生冷却、不计当日次数，用户可立刻重试。 */
function ecState(raw) {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw);
    if (o && typeof o === 'object' && typeof o.code === 'string') {
      return { code: o.code, exp: Number(o.exp) || 0, cd: Number(o.cd) || 0,
        day: String(o.day || ''), n: parseInt(o.n, 10) || 0 };
    }
  } catch (e) { /* 不是 JSON → 老格式裸码 */ }
  return { code: String(raw), exp: 0, cd: 0, day: '', n: 0, legacy: true };
}
function ecValid(p, code) {
  if (!p || !p.code || !code || p.code !== code) return false;
  if (p.legacy) return true;                 // 老键的 TTL 就是有效期
  return p.exp > Date.now();
}
/* 键的 TTL：活过当天（面板/计数要用）+ 1 小时余量；码本身的有效期靠内部 exp 判。 */
function ecTtl(nowMs) {
  const d = new Date(nowMs);
  const endOfDay = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) + 3600 * 1000;
  return Math.max(3600, Math.ceil((endOfDay - nowMs) / 1000));
}

async function authGenOf(kv, acct) {
  try { return parseInt((await kv.get('authgen:' + acct)) || '0', 10) || 0; } catch (e) { return 0; }
}
async function newSession(kv, acct) {
  const gen = await authGenOf(kv, acct);
  const token = randHex(32);
  await kv.put('sess:' + token, JSON.stringify({ acct, gen }), { expirationTtl: SESS_TTL });
  return token;
}
async function bumpAuthGen(kv, acct) {
  const gen = await authGenOf(kv, acct);
  await kv.put('authgen:' + acct, String(gen + 1));
}

/* 从 body / X-Session 头取 token；allowQuery 仅给确有 ?session= 需求的历史入口放行。
   公开导出给其他 /api/* 复用：统一校验 token 格式、账号存在、显式过期与登录代次。 */
export async function readSession(kv, request, body, allowQuery) {
  let tok = String((request.headers.get('X-Session') || (body && body.token) || '')).trim();
  if (!tok && allowQuery && request && request.url) {
    try { tok = String(new URL(request.url).searchParams.get('session') || '').trim(); } catch (e) {}
  }
  if (!tok || !/^[0-9a-f]{32,128}$/.test(tok)) return null;
  try {
    const raw = await kv.get('sess:' + tok);
    if (!raw) return null;
    const s = JSON.parse(raw);
    const acct = String((s && s.acct) || '').trim().toLowerCase();
    if (!acct || !ACCT_RE.test(acct)) return null;
    if (!(await kv.get(acctKey(acct)))) return null;
    if (s && s.exp != null && Number(s.exp) > 0 && Date.now() > Number(s.exp)) return null;
    const gen = await authGenOf(kv, acct);
    const sessGen = parseInt((s && s.gen) || '0', 10) || 0;
    if (sessGen !== gen) return null;
    return { acct, tok };
  } catch (e) { return null; }
}

const sessionOf = (kv, request, body) => readSession(kv, request, body, false);
export async function rotateAuthGen(kv, acct) {
  const gen = await authGenOf(kv, acct);
  await kv.put('authgen:' + acct, String(gen + 1));
  return gen + 1;
}

/* 🔴 10/5 16:45 全局兜底：任何未捕获异常都返回人话 JSON，不再抛裸 500。
   背景：Workers 免费版 CPU 超限时抛 `error code: 1101`，浏览器只看到
   「Failed to load resource: 500」，用户完全不知道发生了什么（她 16:37 的截图就是这）。
   这里把最可能的两种（算力超限 / 其他）翻译成能看懂的话，前端可据此提示。
   ⚠️ 只包「返回错误」不吞业务：真正的鉴权/校验错误仍由内部 json() 正常返回。 */
export async function onRequest(context) {
  try {
    return await handleRequest(context);
  } catch (err) {
    /* 🔴 10/5 17:10：分类已按 debug 实测修正 —— 真凶是「KV put() limit exceeded for the day」，
       不是 CPU（16:45 那版误诊，PBKDF2 已撤销降级恢复 10 万）。
       响应不再带 debug 字段（信息已确认，不往外漏内部细节）。 */
    const cors = corsHeaders(context.request, context.env);
    const msg = String((err && err.message) || err || '');
    if (/KV put\(\) limit exceeded|KV .* limit/i.test(msg)) {
      return makeJson({ ok: false, error: 'kv_busy',
        msg: '云端存储今日写入配额已用完（每天北京时间 8 点重置）。你的密码和本机数据都没问题，明早即可正常注册/登录/同步。' }, 503, cors);
    }
    if (/crypto|1101|Worker exceeded|K exceeded|CPU|quota/i.test(msg)) {
      return makeJson({ ok: false, error: 'server_busy',
        msg: '服务暂时繁忙，请稍后再试 —— 你的密码和本机数据都没问题。' }, 503, cors);
    }
    return makeJson({ ok: false, error: 'server_error',
      msg: '服务出错了，请稍后再试' }, 500, cors);
  }
}

async function handleRequest(context) {
  const { request, env } = context;
  /* SEC-01：CORS 按 Origin 现算；本函数内所有 json() 都走这个闭包，行为与原 `*` 唯一差别是白名单外不回 ACAO */
  const cors = corsHeaders(request, env);
  const json = (obj, status) => makeJson(obj, status, cors);
  if (request.method === 'OPTIONS') return preflight(request, env);
  if (request.method !== 'POST') return json({ ok: false, error: '只支持 POST' }, 405);
  if (!env || !env.SYNC_KV) return json({ ok: false, error: 'kv_not_bound', msg: '云端存储未绑定（SYNC_KV）' }, 503);

  let body = null;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'bad_json', msg: '请求体不是合法 JSON' }, 400); }
  const kv = env.SYNC_KV;
  const action = body && body.action;

  /* ---------- 🔴 10/21 已下线：老「register」（手机号/用户名 + 密码）----------
     她拍板「只能邮箱登录」，该分支连同 body.phone 兼容入参整体删除。
     老的调用方（旧版页面缓存里可能还有）会落到文件末尾的 bad_action 兜底，
     前端拿到的是通用错误——不保留任何能创建非邮箱账号的入口。
     注册唯一入口 = 下面 email_register（邮箱 + 验证码 + 密码）。 */

  /* ---------- 邮箱验证码：发送（10/13 她拍板：注册改邮箱+验证码，堵邀请码被薅）----------
     为什么做：原「手机号/用户名 + 密码」的 ACCT_RE 只校验格式不校验真实性 → 123456/aaaaaa
     都能注册，一个真人可无限换号薅邀请会员（她 21:4x 发现的风险，属实）。
     邮箱验证码 = 每个账号必须能收信，注册成本从 0 变成「一个真实邮箱」。
     档位：Resend 免费 3000 封/月（她去注册并配 MAIL_API_KEY / MAIL_FROM 到 CF 环境变量）。
     ⚠️ 未配 MAIL_API_KEY 时返回 mail_not_configured，前端提示「验证码服务未开通」，
        不影响原有 register/login（老账号照常登录，零回归）。 */
  if (action === 'email_code') {
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return json({ ok: false, error: 'bad_email', msg: '邮箱格式不太对，检查一下？' }, 400);
    }
    if (!env.MAIL_API_KEY || !env.MAIL_FROM) {
      return json({ ok: false, error: 'mail_not_configured', msg: '验证码服务还没开通（站长未配置邮件密钥）' }, 503);
    }
    /* 频率护栏（防刷信 + 防烧 KV）：
       ① 同一邮箱 60 秒内只能发一次（ec_cd:<email>）
       ② 同一邮箱每天最多 5 封（ec_d:<email>:<UTC day>）
       ③ 验证码本身 TTL 10 分钟（ec:<email>）
       ④ 5 秒「发送中」锁（ec_lock:<email>）：连点时只放行一封，其余提示「上一封还在发」
       🔴 10/22 她朋友实测故障：KV 曾写在发信**之前** → 发信失败（403 域名未验证）冷却照样生效，
          用户连试三次每次白等一分钟还被「60 秒后再试」挡住。现在**三个计数键一律挪到发信成功之后**，
          失败时只删发送锁、不写冷却与计数 —— 失败可以立刻重试（60 秒与每日 5 封的护栏只在
          「真的发出去了」时才生效，防刷能力不降）。 */
    const _p = n => String(n).padStart(2, '0');
    const _d = new Date();
    const day = _d.getUTCFullYear() + _p(_d.getUTCMonth() + 1) + _p(_d.getUTCDate());
    /* KV-01：冷却 + 当日计数都从同一个 `ec:` JSON 读（原 ec_cd:/ec_d: 两个键退役，但仍兼容老值） */
    const ecKey = 'ec:' + email;
    const ecPrev = ecState(await kv.get(ecKey));
    if (ecPrev && ecPrev.cd > Date.now()) {
      const left = Math.max(1, Math.ceil((ecPrev.cd - Date.now()) / 1000));
      return json({ ok: false, error: 'too_soon', msg: '验证码刚发过，' + left + ' 秒后再试一次' }, 429);
    }
    const dayCnt = ((ecPrev && ecPrev.day === day) ? ecPrev.n : 0) + 1;
    if (dayCnt > 5) {
      return json({ ok: false, error: 'too_many', msg: '今天验证码发得够多了，明天再试（或先用账号密码登录）' }, 429);
    }
    /* 5 秒发送锁：已存在 → 上一封还在发，直接挡回（不发第二封）。
       ⚠️ 锁写失败**不挡路**：10/22 线上实测，配额相关的 put 异常文案不止一种
       （"KV put() limit exceeded for the day." 之外还有别的），早先版本把非 limit 的
       异常原样 rethrow → 用户看到「服务出错了」而其实只是这把锁没写上。
       现在：写锁失败只降级（不加锁继续走），真正要命的三个键写在发信成功之后、那边才拦。 */
    const lockKey = 'ec_lock:' + email;
    let locked = false;
    try {
      if (await kv.get(lockKey)) {
        return json({ ok: false, error: 'sending', msg: '上一封还在发，等几秒再点' }, 429);
      }
      await kv.put(lockKey, '1', { expirationTtl: 5 });
      locked = true;
    } catch (e) {
      if (/limit/i.test(String(e && e.message))) {
        return json({ ok: false, error: 'kv_busy', msg: '云端存储今日写入配额已用完，明早再试' }, 503);
      }
      /* 其他异常：放弃这把锁（TTL 只有 5 秒，损失极小），不让用户卡在 500 */
    }
    /* IP 维度护栏（10/22 只按邮箱限流的补强）：同一 IP 每天最多 20 封验证码，
       挡住「换不同邮箱群发」把 Resend 额度和 KV 写配额一起烧穿。键按 UTC 日分片 + TTL 自愈；
       读失败不挡路（只降为按邮箱限流），写失败也不把已发出的信判成失败。 */
    const ipRaw = String((request && (request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For'))) || '').split(',')[0].trim();
    const ip = ipRaw || 'unknown';
    const ecIpKey = 'ecip:' + ip + ':' + day;
    let ecIpCnt = 0;
    try { ecIpCnt = parseInt((await kv.get(ecIpKey)) || '0', 10) || 0; } catch (e) {}
    if (ecIpCnt >= 20) {
      await clearLock();
      return json({ ok: false, error: 'too_many', msg: '当前网络今天验证码请求太多了，换个网络或明天再试' }, 429);
    }
    /* 发信成功才把 IP 计数 +1（沿用「先发信成功再写计数」铁律）。 */
    const bumpIpCount = async () => {
      try {
        await kv.put(ecIpKey, String(ecIpCnt + 1), { expirationTtl: 172800 });
      } catch (e) {}
    };
    const code = secureSixDigitCode();
    /* 发信（Resend REST）。🔴 10/22 改顺序：**先发信、成功后才写 KV**（码/冷却/当日计数）。
       失败只删发送锁，用户可立刻重试；不再出现「没发出去却锁 60 秒」。
        错误原因改成人话 + code；上游原文不再回浏览器，避免把邮件服务细节带出去。
       🔴 10/16 修（线上 email_code 实测：合法邮箱稳定 502，20 秒无响应被 CF 掐断）：
       原实现 fetch **没有超时**，上游一旦不响应（额度/密钥/DNS 任一异常），Worker 会一直挂到
       被 CF 强制断开 → 返回的是 CF 自己的 502 纯文本页（不是我们的 JSON）→ 前端连错误码都拿不到，
        邮箱注册整条路走不通，且无从定位。现在 10s 超时 + 返回可读错误码，不回上游原文。 */
    const clearLock = async () => { if (!locked) return; try { await kv.delete(lockKey); } catch (e) {} };
    const ctrl = new AbortController();
    const _to = setTimeout(function(){ try{ ctrl.abort(); }catch(e){} }, 10000);
    /* 上游 403 + 「只能发给站长本人」= 发件域名未验证（10/22 实测确认）。
       这不是稍后能好的问题（不发到任何人），必须讲清楚，别让人反复干等。 */
    const mailFail = (status, text) => {
      const t = String(text || '');
      if (status === 403 && /can only send testing emails/i.test(t)) {
        return { error: 'mail_domain_unverified', code: 'mail_domain_unverified',
          msg: '发件域名还没验证，现在只能发到站长本人邮箱。站长需去 resend.com/domains 验证域名后，把 MAIL_FROM 换成该域名的地址' };
      }
      return { error: 'mail_failed', code: 'resend_' + (status || 'unknown'),
        msg: '验证码没发出去（邮件服务返回 ' + status + '），稍后再试' };
    };
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'authorization': 'Bearer ' + env.MAIL_API_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: env.MAIL_FROM,
          to: [email],
          subject: '雅思备考 Hub · 登录验证码',
          html: '<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:420px;margin:0 auto;padding:24px">'
            + '<p style="font-size:15px;color:#111;margin:0 0 12px">你的登录验证码是：</p>'
            + '<p style="font-size:32px;font-weight:800;letter-spacing:6px;color:#1a4542;margin:0 0 16px">' + code + '</p>'
            + '<p style="font-size:13px;color:#666;margin:0">10 分钟内有效。如果这不是你本人操作，忽略这封邮件即可。</p>'
            + '</div>'
        })
      });
      clearTimeout(_to);
      if (!r.ok) {
        const t = await r.text().catch(function(){ return ''; });
        await clearLock();
        const f = mailFail(r.status, t);
        /* 🔴 10/22 线上实测：yasihub.com（CF 主域名代理）会把函数返回的 502 响应体
           替换成 CF 自己的「error code: 502」纯文本 → 前端 post() 走 catch，
           只看到「网络异常」，mail_domain_unverified 这些人话一条都显示不出来。
           发信失败是**业务错误**不是网关错误 → 统一用 200 + ok:false，
           让主域名也原样透传我们的 JSON（cf-cache-status: DYNAMIC 不影响 200）。 */
        return json({ ok: false, error: f.error, code: f.code, msg: f.msg });
      }
      /* 走到这里 = 邮件服务已接收（真正发没发到由 Resend 负责，这里以 2xx 为准）。
         下面的 KV 写入才是「这封真的算发过」的记账。 */
    } catch (e) {
      clearTimeout(_to);
      await clearLock();
      const abort = e && e.name === 'AbortError';
      const f = { error: 'mail_failed', code: abort ? 'resend_timeout' : 'resend_network',
        msg: abort ? '验证码没发出去（邮件服务 10 秒没响应），稍后再试'
                  : '验证码没发出去（网络问题），稍后再试' };
      return json({ ok: false, error: f.error, code: f.code, msg: f.msg });
    }
    /* 发信成功：现在才写**一个**键（码 + 冷却 + 当日计数打包）。
       ⚠️ 这里不能失败：码已进用户邮箱，写不进去就验不了。写入抛异常（配额满）时
       返回明确错误，让她直接用收到的码 / 明早再试，**不能返回 ok 假装成功**。 */
    try {
      const nowMs = Date.now();
      await kv.put(ecKey, JSON.stringify({
        code: code,
        exp: nowMs + 600 * 1000,      // 码 10 分钟有效（与原 TTL 一致，写在内部便于合并后判过期）
        cd: nowMs + 60 * 1000,        // 60 秒内不许再发
        day: day,
        n: dayCnt,                    // 当日已发封数
      }), { expirationTtl: ecTtl(nowMs) });
      try { if (await kv.get('ecfail:' + email)) await codeFailClear(kv, email); } catch (e) {}
      await bumpIpCount();
      try { if (locked) await kv.delete(lockKey); } catch (e) {}
    } catch (e) {
      if (/limit/i.test(String(e && e.message))) {
        return json({ ok: false, error: 'kv_busy', code: 'kv_busy_after_send',
          msg: '验证码已经发到你的邮箱，但服务端记录失败（今日写入配额用完）。请直接使用收到的验证码；不行就明早再试' }, 503);
      }
      return json({ ok: false, error: 'kv_busy', code: 'kv_write_failed',
        msg: '验证码已经发到你的邮箱，但服务端记录失败。请直接使用收到的验证码，或稍后重试' }, 503);
    }
    return json({ ok: true, msg: '验证码已发送，10 分钟内有效' });
  }

  /* ---------- 邮箱注册：验证码 + 设密码（10/13 她拍板「邮箱+密码+验证码注册」）----------
     注册要验证码（证明邮箱真实存在，挡批量薅邀请）；**之后登录只走普通 login**
     （账号填邮箱 + 密码，不用天天收码，体验顺）。
     邮箱账号用 e:<email> 命名空间与老手机号账号（user:<acct>）隔离，互不覆盖。
     inviteCode 选填：优先认站长内测码，其次认用户裂变码；账号落库成功才发放。 */
  if (action === 'email_register') {
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();
    const password = String(body.password || '');
    const invCode = String(body.inviteCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !/^\d{6}$/.test(code)) {
      return json({ ok: false, error: 'bad_params', msg: '邮箱或验证码格式不对' }, 400);
    }
    if (badPass(password)) {
      return json({ ok: false, error: 'bad_password', msg: '密码至少 6 位（最长 64 位）' }, 400);
    }
    if (await codeFailLocked(kv, email)) {
      return json({ ok: false, error: 'code_locked', msg: '尝试次数过多，请 15 分钟后再试' }, 429);
    }
    const saved = ecState(await kv.get('ec:' + email));
    if (!ecValid(saved, code)) {
      await codeFailAdd(kv, email);
      return json({ ok: false, error: 'bad_code', msg: '验证码不对或已过期，重新发一个试试' }, 400);
    }
    await codeFailClear(kv, email);
    const acct = email;   /* 键名前缀由 acctKey 统一加，这里存裸邮箱 */
    /* 幂等：已注册过的邮箱直接提示去登录，不覆盖已有哈希（防重复注册把老号洗掉） */
    let exist = null;
    try { exist = JSON.parse((await kv.get(acctKey(acct))) || 'null'); } catch (e) {}
    if (exist && exist.hash) {
      return json({ ok: false, error: 'exists', msg: '这个邮箱已经注册过了，直接用邮箱 + 密码登录' }, 409);
    }
    const salt = randHex(16);
    /* 同 IP 每日注册上限（只作用于邮箱注册；老 register 与找回密码 email_reset 都不受限） */
    const _ip = String(request.headers.get('CF-Connecting-IP') || 'unknown');
    const _dd = new Date();
    const _day = _dd.getUTCFullYear() + String(_dd.getUTCMonth() + 1).padStart(2, '0') + String(_dd.getUTCDate()).padStart(2, '0');
    const _ipKey = 'regip:' + _ip + ':' + _day;
    const _ipN = parseInt((await kv.get(_ipKey)) || '0', 10) + 1;
    if (_ipN > REG_PER_IP_PER_DAY) {
      return json({ ok: false, error: 'too_many_reg', msg: '今天这台设备注册得够多了，明天再试' }, 429);
    }
    try { await kv.put(_ipKey, String(_ipN), { expirationTtl: 86400 }); } catch (e) {}

    const rec = { email, via: 'email', created: Date.now(), salt, hash: await pbkdf2(password, salt) };
    /* ---------- 邀请码（10/1 内测码 + 10/13 裂变码）----------
       站长码按 inv:<CODE> 限次消耗并按设定天数开会员；用户码按 inv2e: 反查邀请人，
       双方各得 7 天、邀请人累计上限 30 天。两套码都只在账号落库成功后发放。
       幂等：同一邮箱重复注册走 exists 拦；同一裂变码不会给同一个人重复发奖。 */
    let adminInvite = null;
    if (invCode) {
      adminInvite = await adminInviteOf(kv, invCode);
      if (!adminInvite) {
        const inviterAcct = await acctOfInvite(kv, invCode);
        if (!inviterAcct) return json({ ok: false, error: 'bad_invite', msg: '邀请码无效或已用完' }, 403);
      }
    }
    if (invCode) rec.invitedBy = invCode;
    await rotateAuthGen(kv, acct);
    try { await kv.put(acctKey(acct), JSON.stringify(rec)); } catch (e) {
      if (/limit/i.test(String(e && e.message))) {
        return json({ ok: false, error: 'kv_busy', msg: '云端存储今日写入配额已用完，明早再注册' }, 503);
      }
      throw e;
    }
    if (invCode) {
      try {
        if (adminInvite) await consumeAdminInvite(kv, invCode, acct);
        else await grantInvite(kv, invCode, acct);
      } catch (e) { /* 发放失败不阻塞注册 */ }
    }
    try { await kv.delete('ec:' + email); } catch (e) {}
    /* 建邀请反查索引：别人注册时填我的码，服务端要能反查到「是我邀请的」。
       码 = 邮箱哈希，不可逆，所以正查一遍存下来（幂等，重复注册不覆盖）。 */
    try { await kv.put('inv2e:' + await inviteCodeOf(kv, acct), acct); } catch (e) {}
    /* 注册即登录：直接发 session，前端少一步 */
    const token = await newSession(kv, acct);
    return json({ ok: true, token, acct: email, isNew: true, msg: '注册成功，已自动登录' });
  }

  /* ---------- 登录：邮箱 + 密码 ---------- */
  if (action === 'login') {
    const acct = String(body.acct || body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (badEmail(acct) || badPass(password)) return json({ ok: false, error: 'bad_credentials', msg: '账号或密码不正确' }, 400);
    if (await failLock(kv, '', acct, false)) return json({ ok: false, error: 'locked', msg: '尝试次数过多，请 15 分钟后再试' }, 429);
    let rec = null;
    try { rec = JSON.parse((await kv.get(acctKey(acct))) || 'null'); } catch (e) {}
    if (!rec) {
      /* 账号不存在与密码错误统一返回同一错误码/状态，且照样跑一次 PBKDF2：
         原来返回 no_user/404 且在哈希前早退，能枚举邮箱是否注册，也有明显时序差。 */
      try { await pbkdf2(password, '0000000000000000'); } catch (e) {}
      /* 不存在账号也累计同一失败计数：否则「存在账号第 11 次返回 locked/429、不存在账号永远 401」
         仍能反推邮箱是否注册（锁定状态这一维泄露存在性），且不存在账号可被无限次打 PBKDF2。 */
      try { await failLock(kv, '', acct, true); } catch (e) {}
      return json({ ok: false, error: 'bad_credentials', msg: '账号或密码不正确' }, 401);
    }
    const h = await pbkdf2(password, rec.salt);
    if (!hashEqual(h, rec.hash)) {
      await failLock(kv, '', acct, true);
      return json({ ok: false, error: 'bad_credentials', msg: '账号或密码不正确' }, 401);
    }
    await failClear(kv, '', acct);
    const token = await newSession(kv, acct);
    /* 会员状态随登录响应下发（10/1 晚框架）：vip:<acct> 只在服务端（面板发放），
       前端只读不可改；未开通/已过期 → vip: null。 */
    let vip = null;
    try {
      const v = JSON.parse((await kv.get('vip:' + acct)) || 'null');
      if (v && v.expire && v.expire > Date.now()) vip = { type: v.type || 'base', expire: v.expire };
    } catch (e) {}
    return json({ ok: true, token, acct, vip });
  }

  /* ---------- 修改密码（需登录态） ---------- */
  if (action === 'change') {
    const sess = await sessionOf(kv, request, body);
    if (!sess) return json({ ok: false, error: 'unauthorized', msg: '登录已过期，请重新登录' }, 401);
    const oldPassword = String(body.oldPassword || '');
    const newPassword = String(body.newPassword || '');
    if (badPass(newPassword)) return json({ ok: false, error: 'bad_password', msg: '新密码至少 6 位（最长 64 位）' }, 400);
    let rec = null;
    try { rec = JSON.parse((await kv.get(acctKey(sess.acct))) || 'null'); } catch (e) {}
    if (!rec) return json({ ok: false, error: 'no_user', msg: '账号异常（无密码记录）' }, 404);
    const oldH = await pbkdf2(oldPassword, rec.salt);
    if (!hashEqual(oldH, rec.hash)) return json({ ok: false, error: 'bad_old', msg: '当前密码不正确' }, 401);
    const salt = randHex(16);
    rec.salt = salt;
    rec.hash = await pbkdf2(newPassword, salt);
    /* 先把新密码落盘，成功后才递增登录代次：反过来写时若 kv.put 撞到配额上限，
       密码没改却把所有旧登录态踢下线（用户看到「密码没变但全设备被登出」）。 */
    try {
      await kv.put(acctKey(sess.acct), JSON.stringify(rec));
    } catch (e) {
      if (/limit/i.test(String(e && e.message))) {
        return json({ ok: false, error: 'kv_busy', msg: '云端存储今日写入配额已用完，明早再试' }, 503);
      }
      throw e;
    }
    await bumpAuthGen(kv, sess.acct);
    return json({ ok: true });
  }

  /* ---------- 找回密码：邮箱验证码重置（10/13 豆包评审点名补齐）----------
     流程：输邮箱 → 收验证码（复用 email_code）→ 填验证码 + 新密码 → 这里重置。
     10/21 后账号只有邮箱一种形态，这条就是全站唯一的自救路，没有「另一种账号」要提示。 */
  if (action === 'email_reset') {
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();
    const password = String(body.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !/^\d{6}$/.test(code)) {
      return json({ ok: false, error: 'bad_params', msg: '邮箱或验证码格式不对' }, 400);
    }
    if (badPass(password)) {
      return json({ ok: false, error: 'bad_password', msg: '新密码至少 6 位（最长 64 位）' }, 400);
    }
    if (await codeFailLocked(kv, email)) {
      return json({ ok: false, error: 'code_locked', msg: '尝试次数过多，请 15 分钟后再试' }, 429);
    }
    const saved = ecState(await kv.get('ec:' + email));
    if (!ecValid(saved, code)) {
      await codeFailAdd(kv, email);
      return json({ ok: false, error: 'bad_code', msg: '验证码不对或已过期，重新发一个试试' }, 400);
    }
    await codeFailClear(kv, email);
    const key = acctKey(email);          /* 邮箱账号 → user:e:<email> */
    let rec = null;
    try { rec = JSON.parse((await kv.get(key)) || 'null'); } catch (e) {}
    if (!rec || !rec.hash) {
      return json({ ok: false, error: 'no_user', msg: '这个邮箱还没注册过，先去注册' }, 404);
    }
    const salt = randHex(16);
    rec.salt = salt;
    rec.hash = await pbkdf2(password, salt);
    try { await kv.put(key, JSON.stringify(rec)); } catch (e) {
      if (/limit/i.test(String(e && e.message))) {
        return json({ ok: false, error: 'kv_busy', msg: '云端存储今日写入配额已用完，明早再试' }, 503);
      }
      throw e;
    }
    /* 新密码落盘之后才踢旧登录态：写失败时密码未变，旧会话也不该被误踢。 */
    await bumpAuthGen(kv, email);
    try { await kv.delete('ec:' + email); } catch (e) {}
    return json({ ok: true, msg: '密码已重置，用新密码登录吧' });
  }

  /* ---------- 我的邀请码（需登录态）----------
     规则：码 = 邮箱 PBKDF2 哈希前 8 位（稳定、不可逆、不需要额外存储）。
     随时可看（她 22:5x：自己的验证码随时可以看，用来分享给朋友）。 */
  if (action === 'my_invite') {
    const sess = await sessionOf(kv, request, body);
    if (!sess) return json({ ok: false, error: 'unauthorized', msg: '登录已过期，请重新登录' }, 401);
    /* 🔴 每一步独立 try：邀请码是「随时可看」的核心需求，任何一步（哈希/KV）出岔子
       都只降级、绝不 500 —— 宁可少回战绩，也要把码给到她。 */
    let code = '';
    try { code = await inviteCodeOf(kv, sess.acct); } catch (e) {}
    try {
      if (code && !(await kv.get('inv2e:' + code))) await kv.put('inv2e:' + code, sess.acct);
    } catch (e) {}
    /* 顺手回邀请战绩：已邀几人 + 累计获得天数（她要看「我还差几人到顶」） */
    let invited = 0, earnedDays = 0;
    try {
      const st = JSON.parse((await kv.get('invst:' + sess.acct)) || 'null');
      if (st) { invited = st.invited || 0; earnedDays = st.earnedDays || 0; }
    } catch (e) {}
    return json({ ok: true, code, invited, earnedDays, capDays: INVITE_CAP_DAYS, rewardDays: INVITE_REWARD_DAYS });
  }

  /* ---------- 查询某个邀请码是否有效（注册页实时校验用，不需要登录）----------
     只回「有没有效 + 邀请人是谁（脱敏）」，不回任何会员/隐私信息。 */
  if (action === 'invite_check') {
    /* 🔴 整体 try：别再让任何未捕获异常变成裸 500（注册页要靠它实时提示） */
    try {
    const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return json({ ok: false, error: 'bad_code', msg: '邀请码不能为空' }, 400);
    const adminInv = await adminInviteOf(kv, code);
    if (adminInv) {
      const left = Math.max(0, Number(adminInv.max) - (Number(adminInv.used) || 0));
      const days = Number(adminInv.vipDays == null ? 30 : adminInv.vipDays);
      return json({ ok: true, valid: true, remainingUses: left, vipDays: Number.isFinite(days) ? days : 0,
        msg: left > 0 ? ('有效 · 还能用于 ' + left + ' 次注册') : '这个邀请码已用完' });
    }
    const acct = await acctOfInvite(kv, code);
    if (!acct) return json({ ok: false, error: 'not_found', msg: '这个邀请码不存在，检查一下？' }, 404);
    let earnedDays = 0;
    try {
      const st = JSON.parse((await kv.get('invst:' + acct)) || 'null');
      if (st) earnedDays = st.earnedDays || 0;
    } catch (e) {}
    /* 与 my_invite 共用常量；战绩读不到按 0 算 —— 码有效就放行，不因统计失败卡住注册 */
    const remaining = Math.max(0, INVITE_CAP_DAYS - earnedDays);
    return json({ ok: true, valid: true, remainingDays: remaining,
      msg: remaining > 0 ? ('有效 · 对方还能再邀 ' + Math.floor(remaining / INVITE_REWARD_DAYS) + ' 人') : '对方邀请额度已用完' });
    } catch (e) {
      return json({ ok: false, error: 'check_failed', msg: '这个邀请码暂时查不了，稍后再试' }, 500);
    }
  }

  /* ---------- 查询会员状态（需登录态；会员中心页实时校验用） ----------
     vip:<acct> 只存服务端（面板 vip_grant 发放），前端只读；过期自动判 null。 */
  if (action === 'vip_status') {
    const sess = await sessionOf(kv, request, body);
    if (!sess) return json({ ok: false, error: 'unauthorized', msg: '登录已过期，请重新登录' }, 401);
    let vip = null;
    try {
      const v = JSON.parse((await kv.get('vip:' + sess.acct)) || 'null');
      if (v && v.expire && v.expire > Date.now()) vip = { type: v.type || 'base', expire: v.expire };
    } catch (e) {}
    return json({ ok: true, acct: sess.acct, vip });
  }

  /* ---------- 查询 AI 免费额度用量（免费轻量每周 5 次；写作每月 3 篇；模考会员专属） ----------
     默认阈值改这里要同步 ai.js + vip.html 对比表。 */
  if (action === 'ai_usage') {
    const sess = await sessionOf(kv, request, body);
    if (!sess) return json({ ok: false, error: 'unauthorized', msg: '登录已过期，请重新登录' }, 401);
    let vip = null;
    let vipRecord = null;
    try {
      const v = JSON.parse((await kv.get('vip:' + sess.acct)) || 'null');
      if (v && v.expire && v.expire > Date.now()) {
        vipRecord = v;
        vip = { type: v.type || 'base', expire: v.expire };
      }
    } catch (e) {}
    const g = async k => { try { return parseInt((await kv.get(k)) || '0', 10) || 0; } catch (e) { return 0; } };
    const _p = n => String(n).padStart(2, '0');
    const _d = new Date();
    const isoWeekOf = d => {
      const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
      const dn = (t.getUTCDay() + 6) % 7;
      t.setUTCDate(t.getUTCDate() - dn + 3);
      const ft = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
      const fdn = (ft.getUTCDay() + 6) % 7;
      ft.setUTCDate(ft.getUTCDate() - fdn + 3);
      const w = 1 + Math.round((t - ft) / (7 * 86400000));
      return t.getUTCFullYear() + '-W' + String(w).padStart(2, '0');
    };
    const month = _d.getUTCFullYear() + '-' + _p(_d.getUTCMonth() + 1);
    const week = isoWeekOf(_d);
    const writingUsed = await g('aiqmo:' + sess.acct + ':' + month + ':writing');
    const weeklyUsed = await g('aiqw:' + sess.acct + ':' + week);
    const shortQuota = isShortPlanQuota(vipRecord);
    const heavyDefs = {
      mock_exam: { limit: 10, period: 'week', reset: 'weekly' },
      chuan: { limit: 5, period: 'month', reset: 'monthly' },
      material: { limit: 5, period: 'month', reset: 'monthly' },
      remap: { limit: 5, period: 'month', reset: 'monthly' },
      studyplan: { limit: 5, period: 'month', reset: 'monthly' },
      diagpro: { limit: 5, period: 'month', reset: 'monthly' },
    };
    const heavy = {};
    for (const group in heavyDefs) {
      const def = heavyDefs[group];
      const total = vipRecord ? (shortQuota ? Math.max(1, Math.floor(def.limit / 4)) : def.limit) : 0;
      const suffix = def.period === 'week' ? week : month;
      const used = await g('aiqv2:' + sess.acct + ':' + group + ':' + suffix);
      heavy[group] = { used: used, total: total, remaining: Math.max(0, total - used), reset: def.reset };
    }
    const freeWriting = parseInt((env && env.AI_FREE_WRITING_TOTAL) != null ? env.AI_FREE_WRITING_TOTAL : '3', 10) || 0;
    const freeWeekly = parseInt((env && env.AI_USER_WEEKLY_LIMIT) != null ? env.AI_USER_WEEKLY_LIMIT : '5', 10) || 0;
    return json({
      ok: true, acct: sess.acct, vip,
      mock:   { used: heavy.mock_exam.used, total: heavy.mock_exam.total, reset: heavy.mock_exam.reset },
      writing:{ used: writingUsed, total: vipRecord ? 0 : freeWriting, reset: 'monthly' },
      weekly: { used: weeklyUsed, total: freeWeekly },
      heavy: heavy,
    });
  }

  /* me：一次登录态查询把「账号 + 会员 + 邀请码 + 额度」打包给前端。
     pay.js 原本调 action:'me' 却没这个分支 → 前端把 400 当没登录。
     这里只读不写 KV；客户端用它刷新会员卡片 / 支付页状态。 */
  if (action === 'me') {
    const sess = await sessionOf(kv, request, body);
    if (!sess) return json({ ok: false, error: 'unauthorized', msg: '登录已过期，请重新登录' }, 401);
    let vip = null;
    try { vip = vipPublic(JSON.parse((await kv.get('vip:' + sess.acct)) || 'null')); } catch (e) {}
    let code = '';
    try { code = await inviteCodeOf(kv, sess.acct); } catch (e) {}
    return json({ ok: true, acct: sess.acct, vip, inviteCode: code });
  }

  /* delete_account（ACCT-01 / ACCT-02）：自助注销。
     二次验证：当前密码 **或** 邮箱验证码（与找回密码同一套 ecfail 锁定）。
     🔴 ACCT-02（12-15）：密码分支补失败锁定 —— 复用 login 的 fail:<acct>（10 次锁 15 分钟），
        否则「已登录 + 在线爆破密码」就能把注销这道门试穿。
     删除顺序（KV 无事务，必须按风险排）：
       ① 先递增 authgen + 删当前 session，再**物理删除该账号全部 sess: 键**。
          rotateAuthGen 只让旧 token 校验不过，sess:<token> 里的明文邮箱仍留到 30 天 TTL；
          用户换过设备就有多个键，只删当前 tok 等于把邮箱留在云端 → 必须逐个按 acct 匹配删掉。
       ② 再删资料 / 同步数据 / 会员 / 订单索引 / 邀请战绩 / 配额等，并匿名化：
          反馈 fb:<id>（acct/contact/text）与附件 fbimg:<id>、订单 order:<id>（acct/payNote，不删单）、
          审计 audit:<id> 里该邮箱字段（账本只增不删，只脱敏）。
       ③ 最后删 user:e: 本体 —— 万一上面有删除失败，用户还能登录重试；
          inviteCode 反查键 inv2e: 若已被本人使用（值 = 本人邮箱）则删除，值为他人则保留（不牵连别人）。
     ⚠️ KV 删除/重写也算写配额；list({prefix}) 一律分页：session/反馈单次各上限 2000 个键，
        订单/审计全量分页并设安全上限；任一段失败都只记 failed、绝不连累主注销流程。 */
  if (action === 'delete_account') {
    const sess = await sessionOf(kv, request, body);
    if (!sess) return json({ ok: false, error: 'unauthorized', msg: '登录已过期，请重新登录' }, 401);
    const acct = sess.acct;
    const password = String(body.password || '');
    const code = String(body.code || '').trim();
    if (!password && !/^\d{6}$/.test(code)) {
      return json({ ok: false, error: 'need_verify', msg: '请输入密码或邮箱验证码确认注销' }, 400);
    }
    if (password) {
      /* ACCT-02：与 login 共用 fail:<acct> 锁（10 次锁 15 分钟）。先判是否已锁，再验密码。 */
      if (await failLock(kv, '', acct, false)) {
        return json({ ok: false, error: 'locked', msg: '尝试次数过多，请 15 分钟后再试' }, 429);
      }
      let rec = null;
      try { rec = JSON.parse((await kv.get(acctKey(acct))) || 'null'); } catch (e) {}
      if (!rec || !rec.hash || !hashEqual(await pbkdf2(password, rec.salt), rec.hash)) {
        const lockedNow = await failLock(kv, '', acct, true);
        return lockedNow
          ? json({ ok: false, error: 'locked', msg: '密码错误次数过多，注销已锁定 15 分钟' }, 429)
          : json({ ok: false, error: 'bad_password', msg: '密码不正确，注销未执行' }, 401);
      }
      await failClear(kv, '', acct);
    } else {
      if (await codeFailLocked(kv, acct)) {
        return json({ ok: false, error: 'code_locked', msg: '尝试次数过多，请 15 分钟后再试' }, 429);
      }
      const saved = ecState(await kv.get('ec:' + acct));
      if (!ecValid(saved, code)) {
        await codeFailAdd(kv, acct);
        return json({ ok: false, error: 'bad_code', msg: '验证码不对或已过期，注销未执行' }, 400);
      }
      await codeFailClear(kv, acct);
    }

    let deleted = 0, failed = 0;
    let sessions = 0, feedback = 0, fbImages = 0, ordersAnon = 0, auditsAnon = 0;
    const del = async k => {
      try { await kv.delete(k); deleted++; } catch (e) { failed++; }
    };

    /* ① 先让登录态全部失效：改代次 + 删当前 token（两个键写失败也要继续，不能让用户卡在半注销）。
       再把该账号的**所有 sess: 键物理删除** —— rotateAuthGen 只让旧 token 校验不过，
       sess:<token> 里的明文邮箱仍会留到 30 天 TTL；换过设备就有多个键，只删当前 tok 不够。 */
    try { await rotateAuthGen(kv, acct); } catch (e) {}
    try { await kv.delete('sess:' + sess.tok); } catch (e) {}
    try {
      let cursor, n = 0;
      do {
        const page = await kv.list({ prefix: 'sess:', cursor: cursor }).catch(() => ({ keys: [], list_complete: true }));
        for (const item of (page.keys || [])) {
          const name = item && item.name;
          if (name) {
            let s = null;
            try { s = JSON.parse((await kv.get(name)) || 'null'); } catch (e) {}
            if (s && String((s.acct) || '').trim().toLowerCase() === acct) {
              await del(name);
              sessions++;
            }
          }
          if (++n >= CLEAN_CAP) break;        // 单次上限 2000 个键，剩余交给下次重试
        }
        cursor = page.list_complete ? undefined : page.cursor;
        if (n >= CLEAN_CAP) break;
      } while (cursor);
    } catch (e) { /* 枚举失败不连累主注销流程 */ }

    /* ② 枚举需要删除的键：精确键 + 有边界的 list 前缀，避免全库扫描与误删他人。
       订单索引 orderu: 在 keys 里直接删；订单本体（order:）另走下面的全量分页匿名化。 */
    const keys = [
      'sync:e:' + acct, 'meta:e:' + acct, 'vip:' + acct,
      'invst:' + acct, 'fail:' + acct, 'ecfail:' + acct, 'ec:' + acct,
      'ec_lock:' + acct, 'role:' + acct, 'bind:' + acct, 'manual:' + acct,
      'orderu:' + acct,
    ];
    const prefixes = ['aiqa:', 'aiqw:', 'aiqwv:', 'aiqmv:', 'aiqmo:', 'aiqv2:', 'aiqtask:', 'aiqt:', 'aiqm:'];
    for (const k of keys) await del(k);
    let aiDone = 0;   // 只统计配额键的删除量：单次上限 500，剩余交给重试（不受上面 session 计数影响）
    for (const p of prefixes) {
      /* aiqa:<acct>:... / aiqw:<acct>:... 等，前缀第二截必须是本账号，绝不按裸前缀全删 */
      let cursor;
      do {
        const page = await kv.list({ prefix: p + acct, cursor: cursor }).catch(() => ({ keys: [], list_complete: true }));
        for (const item of (page.keys || [])) {
          const name = item.name;
          const tail = name.slice((p + acct).length);
          if (!tail || (tail.charAt(0) !== ':' && tail.charAt(0) !== '@')) continue;  // 防 aiqa:user@... 撞前缀
          await del(name);
          aiDone++;
          if (aiDone >= 500) break;
        }
        cursor = page.list_complete ? undefined : page.cursor;
        if (aiDone >= 500) break;
      } while (cursor);
      if (aiDone >= 500) break;
    }
    /* 邀请码反查：只删确实指向本人的映射；root 角色若被删，站长可用 ADMIN_KEY 继续管理 */
    try {
      const codeOfMe = await inviteCodeOf(kv, acct);
      if (codeOfMe && (await kv.get('inv2e:' + codeOfMe)) === acct) await del('inv2e:' + codeOfMe);
    } catch (e) {}
    /* ②b 反馈：该账号提交过的 fb:<id> 正文匿名化（清 acct/contact/text），并删除 fbimg:<id> 图片附件。
       反馈是单向只写、按 fb: 前缀枚举；分页单次上限 2000 个键，任一条处理失败只记 failed、不中断主流程。 */
    try {
      let cursor, n = 0;
      do {
        const page = await kv.list({ prefix: 'fb:', cursor: cursor }).catch(() => ({ keys: [], list_complete: true }));
        for (const item of (page.keys || [])) {
          const name = item && item.name;
          const id = name ? name.slice(3) : '';          // 'fb:' 长度 = 3（fbimg:/fbseq/fbr: 不会命中此前缀）
          if (id) {
            let rec = null;
            try { rec = JSON.parse((await kv.get(name)) || 'null'); } catch (e) {}
            /* 只处理明确属于该账号的反馈；匿名反馈（acct 为空）无从归属，保持原样 */
            if (rec && String((rec.acct) || '').trim().toLowerCase() === acct) {
              try { await kv.delete('fbimg:' + id); fbImages++; deleted++; } catch (e) { failed++; }
              rec.acct = '';
              rec.contact = '';
              rec.text = '';
              rec.anonymized = true;
              try {
                const ttl = ttlLeftOf(item, 0);          // 反馈原本无 TTL：fallback 0 = 不设过期
                await kv.put(name, JSON.stringify(rec), ttl ? { expirationTtl: ttl } : undefined);
                feedback++;
              } catch (e) { failed++; }
            }
          }
          if (++n >= CLEAN_CAP) break;
        }
        cursor = page.list_complete ? undefined : page.cursor;
        if (n >= CLEAN_CAP) break;
      } while (cursor);
    } catch (e) { /* 反馈清理失败不连累主注销流程 */ }

    /* ②c 订单：**不能删**（财务留痕），但必须对该账号全部订单匿名化 acct/payNote。
       旧实现只读 orderu: 索引最近 30 单；这里改为全量分页 list('order:')、逐单比对 acct。 */
    try {
      let cursor, n = 0;
      do {
        const page = await kv.list({ prefix: 'order:', cursor: cursor }).catch(() => ({ keys: [], list_complete: true }));
        for (const item of (page.keys || [])) {
          const name = item && item.name;
          if (name) {
            let o = null;
            try { o = JSON.parse((await kv.get(name)) || 'null'); } catch (e) {}
            if (o && String((o.acct) || '').trim().toLowerCase() === acct) {
              o.acct = '[已注销]';
              o.payNote = '';
              o.anonymized = true;
              try {
                await kv.put(name, JSON.stringify(o), { expirationTtl: ttlLeftOf(item, 400 * 86400) });
                ordersAnon++;
              } catch (e) { failed++; }
            }
          }
          if (++n >= SCAN_CAP) break;
        }
        cursor = page.list_complete ? undefined : page.cursor;
        if (n >= SCAN_CAP) break;
      } while (cursor);
    } catch (e) { /* 订单匿名化失败不连累主注销流程 */ }

    /* ②d 审计：管理动作账本只增不删，但 detail 里夹带邮箱（acct / students 逗号串 / diffs 等）。
       对该账号的邮箱做深度脱敏，到期时间沿用原记录，绝不续成永久。 */
    try {
      let cursor, n = 0;
      do {
        const page = await kv.list({ prefix: 'audit:', cursor: cursor }).catch(() => ({ keys: [], list_complete: true }));
        for (const item of (page.keys || [])) {
          const name = item && item.name;
          if (name) {
            let rec = null;
            try { rec = JSON.parse((await kv.get(name)) || 'null'); } catch (e) {}
            if (rec && redactEmailDeep(rec, acct)) {
              try {
                await kv.put(name, JSON.stringify(rec), { expirationTtl: ttlLeftOf(item, 31536000) });
                auditsAnon++;
              } catch (e) { failed++; }
            }
          }
          if (++n >= SCAN_CAP) break;
        }
        cursor = page.list_complete ? undefined : page.cursor;
        if (n >= SCAN_CAP) break;
      } while (cursor);
    } catch (e) { /* 审计脱敏失败不连累主注销流程 */ }

    /* ③ 账号本体最后删：上面的删除失败时用户仍可重新登录再次注销 */
    await del(acctKey(acct));
    return json({ ok: true, deleted: deleted, failed: failed,
      sessions: sessions, feedback: feedback, fbImages: fbImages, ordersAnon: ordersAnon, auditsAnon: auditsAnon,
      msg: failed ? '账号已注销，但部分历史记录清理失败，可稍后重试' : '账号已注销，本地数据也请一并清除' });
  }

  /* ---------- 登出 ---------- */
  if (action === 'logout') {
    const sess = await sessionOf(kv, request, body);
    if (sess) { try { await kv.delete('sess:' + sess.tok); } catch (e) {} }
    return json({ ok: true });
  }

  return json({ ok: false, error: 'bad_action', msg: '未知 action' }, 400);
}
