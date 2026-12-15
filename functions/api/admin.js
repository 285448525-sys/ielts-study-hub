// Cloudflare Pages Function: /api/admin —— 站长管理面板后端（她 10/1 要求：不进 CF 后台也能管站）
// 页面入口 = admin.html（noindex，不进站内导航，不进 SW 预缓存）。
//
// 安全模型：已登录的 root 凭 X-Session 直接进入；首次授权 / 找回权限仍可用 X-Admin-Key。
// 两种身份都在服务端逐项校验，任何读取异常均不放行。面板与学习站完全独立（admin.html 不加载 common.js）。
//
// 能力（她点名的「看到所有用户的数据」 + 商业化第一块基建）：
//   overview       一次性拉全量：用户列表（账号+注册时间）、邀请码列表（码/限用/已用）、
//                  AI 用量三维度（今日 aiqa: / 本周 aiqwv: / 本月 aiqmv:，含全站合计与分账号明细）、
//                  活跃 session 数、会员列表、意见反馈列表
//                  ⚠️ 10/5 P1：周/月维度依赖 ai.js 侧新写的 aiqwv: / aiqmv: 长 TTL 聚合键
//                     （TTL 400 天，自然月/ISO 周 UTC 口径，与额度闸同源）。
//   invite_mint    生成邀请码（随机 8 位或自定义 4-16 位字母数字；max = 可用次数）
//   invite_revoke  作废邀请码（直接删 inv:<code> 键；已注册的账号不受影响）
//   vip_grant      给账号开会员（10/1 晚她授权先搭框架）：KV 键 vip:<acct> = { type, expire, grantedAt, note }，
//                  续费 = max(现 expire, now) + days 顺延；只允许给已注册账号开（防手滑开错号）
//   vip_revoke     撤销会员（删 vip:<acct> 键）
//   fb_list        意见反馈列表（10/2 新增）：只含元数据（文字/页面/环境/已读态/图数），**绝不带图片体**
//   fb_get         单条详情（含图片 base64，admin.html 前端拼 data URL 显示大图）
//   fb_read        标记已读/未读 { id, read }
//   fb_del         删除一条（连同图片体，不可恢复 → 前端必须 confirm）
//   ⭐ 10/21 三级权限（导师要求普通用户 / 管理员 / 系统管理员三层，上级能指定与取消下级）：
//   role_set       按邮箱设为/取消「管理员（机构教师）」或「系统管理员」：KV role:<email> = 'teacher' | 'root'，
//                  传空角色 = 删除该键（取消）。**角色只存服务端，绝不进 DATA**（DATA 整份上云可被用户改）。
//   bind_set       维护某个管理员绑定的学生名单：KV bind:<email> = ["a@x.com", ...]（整份覆盖，空数组=清空）。
//                  ⚠️ KV 写量：这两条只在站长点按钮那一刻各写 1 次（+1 条审计），不轮询、不缓存刷新写。
// 不做（风险控制，等真需要再说）：改/删用户数据、踢 session。
//
// ⚠️ 会员状态安全口径：vip:<acct> 只存 KV 服务端（站长面板发放），**绝不进 DATA 云同步 blob**
//    ——DATA 在客户端可被用户随意改，会员状态进 DATA 等于白送。前端显示会员态走 /api/auth
//    login 响应（vip 字段）或后续轻接口，一律以服务端为准。
//
// KV 键口径与 ai.js / auth.js 对齐：
//   user:<acct> / sess:<token> / inv:<CODE> / vip:<acct>
//   aiqa:<acct>:<YYYYMMDD>:<bucket>   —— ai.js 的按账号 AI 计量（10 个分钟桶轮转，TTL 48h）
//   aiqwv:<acct>:<YYYY-Www>           —— 面板「本周 AI 次数」（长 TTL 聚合键，TTL 400 天）
//   aiqmv:<acct>:<YYYY-MM>            —— 面板「本月 AI 次数」（长 TTL 聚合键，自然月 UTC）
//   fb:<id> / fbimg:<id>               —— feedback.js 的意见反馈（正文 / 图片体，分键避免列表拉图）
//   permcfg                            —— 11-14 第三批权限配置（perm_get/perm_set 读写，roles.js 读）：
//                                          { user:{14 键 bool}, teacher:{14 键 bool} }，root 不进配置

import { PERM_DEFAULTS, loadPermCfg } from './roles.js';   // 11-14 第三批：权限默认矩阵与配置校验唯一权威来源
import { rotateAuthGen, readSession } from './auth.js';
import { corsHeaders, preflight } from './_cors.js';
import { vipTierDays, VIP_PERMANENT_EXPIRE } from './_vip.js';   // 档位/永久会员常量唯一来源

const CORS_OPTS = { headers: 'Content-Type, X-Admin-Key, X-Session' };
const INV_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // 与旧恢复码同口径：去易混字符

function dayKeyUTC(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate());
}

/* 自然月键（UTC）：面板「本月 AI 次数」口径，与 ai.js 的 monthKey / auth.js ai_usage 三处同源。
   她 10/5 拍板用自然月（对齐模考额度的 aiqmo 键），不用滚动 30 天。 */
function monthKeyUTC(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1);
}

/* ISO 周键（UTC，周一起始）：面板「本周 AI 次数」口径。
   ⚠️ 这段算法必须与 ai.js 的 isoWeekKey()、auth.js ai_usage 里的 isoWeekOf() **逐位一致**（三处同款，
   周四锚点法 + Math.round）。改任何一处必须同步另两处，否则面板周数会与额度扣减对不上。
   已用已知答案验证：2026-01-01→2026-W01 / 2025-12-29→2026-W01 / 2024-12-30→2025-W01 /
   2021-01-01→2020-W53 / 2026-10-05→2026-W41。 */
function isoWeekKeyUTC(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dn = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - dn + 3);
  const ft = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  const fdn = (ft.getUTCDay() + 6) % 7;
  ft.setUTCDate(ft.getUTCDate() - fdn + 3);
  const w = 1 + Math.round((t - ft) / (7 * 86400000));
  return t.getUTCFullYear() + '-W' + String(w).padStart(2, '0');
}

function randInviteCode() {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  let s = '';
  for (let i = 0; i < 8; i++) s += INV_ALPHABET[b[i] % INV_ALPHABET.length];
  return s;
}

function secretEqual(a, b) {
  const aa = String(a || '');
  const bb = String(b || '');
  let diff = aa.length ^ bb.length;
  for (let i = 0; i < Math.max(aa.length, bb.length); i++) {
    diff |= (aa.charCodeAt(i) || 0) ^ (bb.charCodeAt(i) || 0);
  }
  return diff === 0;
}

/* KV list 分页拉全（她的量级远不到一页 1000，循环只是防御性兜底） */
async function listAll(kv, prefix) {
  const out = [];
  let cursor;
  do {
    const page = await kv.list({ prefix: prefix, cursor: cursor });
    for (const k of (page.keys || [])) out.push(k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out;
}

/* ===== 10/16 邮箱账号支持（她报「换邮箱登录后一直未登录」时一并修的联动面）=====
   口径与 /api/auth 完全一致（见其 acctKey()）：
     · 账号本体（acct）= 裸邮箱；面板上显示、以及 vip:/manual:/aiq* 等
       按账号存的键，**一律用裸 acct**（auth.js 就是这么写的）；
     · 只有「用户记录」带命名空间前缀：邮箱 → user:e:<email>，其余 → user:<账号>。
   所以：从 KV 键反推账号名时要**剥掉 e: 前缀**，读写用户记录时要**用 userKeyOf() 补前缀**。
   此前面板只认 6-20 位用户名/手机号 → 邮箱账号在列表里显示成 e:xxx@yy.com、发会员写错键
   （vip:e:... ≠ vip:xxx@yy.com → 登录读到的是 null，会员等于没开）。

   ⭐ 10/21 账号收窄为邮箱-only，本文件的 isAcct 也一并收窄（她原话「面板也改了吧」）：
   管理面的 vip_grant / judge_set 入参校验现在只认邮箱，与 /api/auth、/api/sync、
   admin.html 前端四处完全同口径。
   ⚠️ 代价（已知，不是 bug）：10/21 之前注册的手机号/用户名存量账号（含我留下的探针号）
   键名是 user:<acct>，它们仍会出现在概览列表里（overview 是只读统计，不受影响），
   但「发会员 / 人工改判真人探针」这两项操作对它们会返 bad_acct。
   清理存量探针号走 probe_clean，它按账号名匹配、不经过 isAcct，不受本次收窄影响。 */
function isAcct(a) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(a || '')); }
function bareAcct(keyName, prefixLen) { return String(keyName).slice(prefixLen).replace(/^e:/, ''); }
function userKeyOf(acct) {
  const a = String(acct || '').trim().toLowerCase();
  return a.indexOf('@') >= 0 ? 'user:e:' + a : 'user:' + a;
}

/* 由 'YYYYMMDD' 形式的 dayKey 反推其所属 ISO 周键。
   aitok:<day> 的键里只有日期，要按周筛就得反推 —— 算法与 isoWeekKeyUTC 同款（周四锚点法），
   改一处必须同步另两处（ai.js / auth.js）。 */
/* ── KV 批量读（10/6 11:50）──────────────────────────────────────────────────
   病根：overview 是「先 list、再**逐键串行** get」。CF KV 的 get 每次一个网络往返，
   而她从国内访问 CF 免费版 RTT 约 150-250ms —— 串行上千次就是**几分钟**（她实测「快一分钟」）。
   修法：分批并发。**Workers 免费版每次请求最多 6 个并发 I/O**，所以 batch 取 6（设 20 也被限到 6）。
   ⚠️ 真正把量降下来的办法是把「按账号的日/月用量」从「每账号一个键」改成「每天/每月一个键里装
   byAcct map」—— 那是下一步（P0-1b），本步先抢时间。 */
let _kvReads = 0;          // 10/6：本次聚合读了多少个 KV 键（面板上显示，让她能判断快慢）
const KV_BATCH = 6;
async function kvGetMany(kv, keys) {
  const out = new Array(keys.length);
  _kvReads += keys.length;
  for (let i = 0; i < keys.length; i += KV_BATCH) {
    const slice = keys.slice(i, i + KV_BATCH);
    const vals = await Promise.all(slice.map(k => Promise.resolve(kv.get(k)).catch(() => null)));
    for (let j = 0; j < slice.length; j++) out[i + j] = vals[j];
  }
  return out;
}

function weekOfDayKey(ds) {
  const s = String(ds || '');
  /* ⚠️ 严格校验：'+'' === 0'，空串会通过 isFinite 检查 → 算出 1899-W48 这种垃圾周键。
     必须先卡长度与「全数字」，再取值。 */
  if (!/^\d{8}$/.test(s)) return '';
  const y = parseInt(s.slice(0, 4), 10);
  const m = parseInt(s.slice(4, 6), 10) - 1;
  const d = parseInt(s.slice(6, 8), 10);
  if (!isFinite(y) || !isFinite(m) || !isFinite(d) || m < 0 || m > 11 || d < 1 || d > 31) return '';
  return isoWeekKeyUTC(new Date(Date.UTC(y, m, d)));
}

/* ---- 操作审计（10/5 P3）：谁在什么时候对谁做了什么 ----
   键：audit:<毫秒时间戳>-<随机后缀>（毫秒保证天然按时间排序，随机后缀防同毫秒互相覆盖）
   记录全部管理动作，是**只增不删**的账本 —— 将来内测多人时，"谁被谁开了会员"唯一可查的地方。
   ⚠️ 不含任何密钥（X-Admin-Key 绝不入库）。 */
async function audit(kv, act, detail) {
  try {
    const b = new Uint8Array(4);
    crypto.getRandomValues(b);
    const id = Date.now() + '-' + Array.from(b, v => v.toString(16).padStart(2, '0')).join('');
    const rec = { ts: Date.now(), act: act, detail: detail || {} };
    await kv.put('audit:' + id, JSON.stringify(rec), { expirationTtl: 31536000 });   // 留一年
  } catch (e) { /* 审计写失败绝不能连带失败主操作 */ }
}

/* ---- 真人 / 探针判定（10/5 P3 她要「能区分到底是不是真人登录」）----
   她站里的账号大部分是 AI 写探针时注册的一次性测试号（截图 16 个里约 14 个），
   把它们混在真实用户里会污染所有用量/转化统计。

   ⭐ 判定**不靠猜账号名**，靠三条硬信号（可靠度从高到低）：
     ① 有云端数据  sync:<acct> 键存在 —— 真人注册后一定会同步学习数据；探针只登录不碰业务
     ② 有 AI 用量  aiqmv:<acct>:<YYYY-MM> 有值 —— 真人用 AI 功能
     ③ 走邀请码    vip:<acct>.note 含 'invite:' —— 她主动发码给的人
   账号名只作**辅助提示**（probe/test/ux/wx 这类前缀），因为真人也可能叫 testuser，
   反过来探针也可能起别的名 —— 命名永远不能当判据，只能当线索。

   判定结果三态：
     real  真人    —— 有 sync: 或 有 aiqmv:
     probe  探针    —— 三条硬信号全无，且账号名命中探针模式
     idle   待观察  —— 三条硬信号全无，名字也不像探针（可能刚注册还没动手）
   ⚠️ 允许人工推翻：手动标记存 manual:<acct>，覆盖自动判定。
   ⚠️ 绝不自动删号（删账号是破坏性操作，必须她本人勾选确认）。 */
/* 探针账号名模式。⚠️ 名单必须覆盖**所有历史探针用过的前缀**，否则漏掉的前缀会靠
   「有 AI 用量」信号被判成真人（10/5 她截图里满屏 pqb* 就是这样被判错的）。
   已知前缀来源：
     probe* / test*      —— 9/30~10/4 各批探针
     ux* / wx* / kw* / fix*  —— 10/3 那批
     pqa* pqb* pqc* pqd* pqf*  —— 10/5 我自己那批（额度探针段1~段6）
     p1* / p3*（p1probe / p1v / p3v / p3tok / p1fin / p1probe）—— 10/5 P1/P3 验证
   ⚠️ 只匹配**开头**且后面只接分隔符/数字/字母，`p1` 这类要写全避免误伤真人账号。 */
const PROBE_NAME_RE = /^(probe|test|qa|debug|tmp|demo|fake|ux|wx|kw|fix|ci|pqa|pqb|pqc|pqd|pqe|pqf|p1probe|p1fin|p1v|p3probe|p3v|p3tok)[-_0-9a-z]*/i;
async function judgeAccounts(kv, users, usageMonth) {
  /* 三个前缀各拉一次全量键，避免逐账号 N 次 kv.get */
  const syncKeys = await listAll(kv, 'sync:');
  const vipKeys = await listAll(kv, 'vip:');
  const monthUsers = new Set(Object.keys(usageMonth || {}));
  const hasSync = new Set(syncKeys.map(k => bareAcct(k, 5)));   /* 10/16：sync:e:<email> 也算数 */
  const vipNote = {};
  for (const k of vipKeys) {
    try {
      const v = JSON.parse((await kv.get(k)) || 'null');
      if (v) vipNote[k.slice(4)] = String(v.note || '');
    } catch (e) {}
  }
  /* 人工标记优先（她手动推翻的永远算数） */
  const manual = {};
  for (const k of await listAll(kv, 'manual:')) {
    try { manual[k.slice(7)] = JSON.parse((await kv.get(k)) || 'null'); } catch (e) {}
  }

  for (const u of users) {
    const a = u.acct;
    const sig = [];
    if (hasSync.has(a)) sig.push('sync');
    if (monthUsers.has(a)) sig.push('ai');
    if (/invite:/.test(vipNote[a] || '')) sig.push('invite');
    let verdict;
    /* ⭐ 10/5 P1 修正（她 14:26 截图「这些全都是 AI 跑的呀」）：
       **src 标记优先于一切信号推断**。事故原委 = 判「真人」的第二条信号是「有 AI 用量」，
       而我写探针时每个废号都真调了 AI → 满屏 pqb* 全被判成「真人 · 有AI用量」，把判定打败。
       现在探针注册时带 src:'probe' 自报家门 → 无论它发了多少次 AI、是否有云端数据，一律判探针。
       判定优先级：**manual（她手动改） > src（注册来源，确证） > 名字线索 > 信号推断 > 待观察**。

       ⚠️ 名字线索提到信号**之前**（10/5 二次修正）：本次之前注册的老探针号**没有 src 字段**，
         改代码不会追溯回填 —— 若仍按「有信号 = 真人」，那批老号依旧显示「真人·有AI用量」
         （她截图里就是这批）。**名字命中探针模式时直接判探针、不再看信号**，
         宁可把极少数真人的 testuser 误判成探针（她可点「改」一键翻回来），
         也不能让几十个探针号继续冒充真人污染统计。 */
    const nameProbe = PROBE_NAME_RE.test(a);
    if (u.src === 'probe') { verdict = 'probe'; sig.unshift('探针注册'); }
    else if (nameProbe) verdict = 'probe';
    else if (sig.length) verdict = 'real';
    else verdict = 'idle';
    u.sig = sig;
    u.nameHint = nameProbe;
    // 名字只是统计线索，不能单独成为不可逆删号的依据；有学习信号的账号必须保护。
    const _manualReal = manual[a] === 1 || manual[a] === '1';
    const _manualProbe = manual[a] === 0 || manual[a] === '0';
    u.probeCleanEligible = !_manualReal
      && (_manualProbe || u.src === 'probe' || (nameProbe && sig.length === 0));
    /* 人工标记覆盖自动判定；manual 为 1=真人 0=探针 */
    if (manual[a] != null) u.verdict = (manual[a] === 1 || manual[a] === '1') ? 'real' : 'probe';
    else u.verdict = verdict;
  }
  return users;
}

/* 聚合一个「长 TTL 聚合键」前缀成 { acct: 次数 }。键形如 <prefix>:<acct>:<period>。
   只统计 period === 当前 period 的键（上周/上月的残值不串进本期）。
   键由 ai.js 在每次成功调用后写入（TTL 400 天），与 ai_usage 读的是同一份 KV 真值。 */
async function aggPeriod(kv, prefix, period) {
  const out = {};
  const keys = await listAll(kv, prefix);
  const periodKeys = keys.filter(name => { const p = name.split(':'); return p.length === 3 && p[2] === period; });
  const vals = await kvGetMany(kv, periodKeys);
  periodKeys.forEach((name, i) => {
    const n = parseInt(vals[i] || '0', 10) || 0;
    if (!n) return;
    const acct = name.split(':')[1];
    out[acct] = (out[acct] || 0) + n;
  });
  return out;
}

export async function onRequest(context) {
  const { request, env } = context;
  const json = (obj, status) => new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    }, corsHeaders(request, env, CORS_OPTS)),
  });
  if (request.method === 'OPTIONS') return preflight(request, env, CORS_OPTS);
  if (request.method !== 'POST') return json({ ok: false, error: '只支持 POST' }, 405);
  if (!env || !env.SYNC_KV) return json({ ok: false, error: 'kv_not_bound', msg: '云端存储未绑定（SYNC_KV）' }, 503);
  const kv = env.SYNC_KV;
  let root = false;
  const sess = await readSession(kv, request, null, false);
  if (sess) {
    try { root = (await kv.get('role:' + sess.acct)) === 'root'; } catch (e) {}
  }
  if (root) {
    let rootBody = {};
    try { rootBody = await request.json(); } catch (e) {}
    return handleAdmin(context, rootBody, json);
  }
  if (!env.ADMIN_KEY) return json({ ok: false, error: sess ? 'forbidden' : 'no_admin_key', msg: sess ? '当前账号没有站长权限' : '未配置 ADMIN_KEY 环境变量（Cloudflare 后台 → Settings → Environment variables）' }, sess ? 403 : 503);
  const key = String(request.headers.get('X-Admin-Key') || '');
  if (!key || !secretEqual(key, env.ADMIN_KEY)) return json({ ok: false, error: 'forbidden', msg: sess ? '当前账号没有站长权限' : '请登录站长账号，或使用找回权限' }, sess ? 403 : 401);

  let body = {};
  try { body = await request.json(); } catch (e) {}
  return handleAdmin(context, body, json);
}

async function handleAdmin(context, body, json) {
  const { env } = context;
  const kv = env.SYNC_KV;
  const action = body.action;
  const day = dayKeyUTC(new Date());

  /* ---------- 面板一次拉全 ---------- */
  if (action === 'overview') {
    const _t0 = Date.now();
    _kvReads = 0;
    /* 10/6 12:20：默认**不读**「今日按账号」那 910 个键（面板最重的开销）。
       前端要那列明细时传 withUsage:1 单独重拉。 */
    const wantUsage = !!body.withUsage;          // 10/6 11:55：把聚合耗时返回去，别让她再靠猜
    const userKeys = await listAll(kv, 'user:');
    const _uRecs = await kvGetMany(kv, userKeys);          // 10/6 并发读（原来 N 次串行）
    const users = [];
    userKeys.forEach((name, _ui) => {
      const acct = bareAcct(name, 5);   /* 10/16：剥掉邮箱的 e: 前缀，账号本体才是判据 */
      let created = null, src = '';
      try {
        const rec = JSON.parse(_uRecs[_ui] || '{}') || {};
        created = rec.created || null;
        /* 10/5 P1：读注册来源标记（auth.js register 写入，'probe' 或 'real'）。
           老账号没有这个字段 → 空串 → 走信号推断，零迁移。 */
        src = rec.src === 'probe' ? 'probe' : (rec.src === 'real' ? 'real' : '');
      } catch (e) {}
      users.push({ acct: acct, created: created, src: src });
    });
    users.sort((a, b) => (a.created || 0) - (b.created || 0));

    const invKeys = await listAll(kv, 'inv:');
    const invites = [];
    for (const name of invKeys) {
      try {
        const v = JSON.parse((await kv.get(name)) || '{}');
        invites.push({ code: name.slice(4), max: v.max || 0, used: v.used || 0, created: v.created || null, vipDays: v.vipDays || 0 });
      } catch (e) {}
    }
    invites.sort((a, b) => (b.created || 0) - (a.created || 0));

    /* 今日 AI 用量：键形如 aiqa:<acct>:<day>:<bucket>，只聚合今天的 */
    /* ═══ 10/6 12:20「今日按账号」改按需读 ═══
       这里是面板最重的开销：键形 aiqa:<acct>:<day>:<bucket>（桶 0-9）→ 91 账号 × 10 = **约 910 次**。
       而它只服务两处：用户表的「今日 AI」列、以及给「真人本月/今日」做减数。
       做法：**默认不读**（`wantUsage=0`）→ 概览只花约 210 次读（2-5 秒）；
       真要看「今日每人多少」时，前端显式传 `withUsage=1` 单独重拉一次。
       ⚠️ 「今日全站调用」这个数**不依赖它** —— `aistat:<day>` 里本来就记着当天总数（下面读它）。 */
    const usage = {};
    let aiToday = 0;
    if (wantUsage) {
      const usageKeys = (await listAll(kv, 'aiqa:')).filter(name => {
        const p = name.split(':');
        return p.length === 4 && p[2] === day;
      });
      const usageVals = await kvGetMany(kv, usageKeys);
      usageKeys.forEach((name, i) => {
        const n = parseInt(usageVals[i] || '0', 10) || 0;
        if (!n) return;
        usage[name.split(':')[1]] = (usage[name.split(':')[1]] || 0) + n;
      });
    }

    /* 10/5 P1（她要「本月/本周」维度）：读 ai.js 侧新写的长 TTL 聚合键。
       aiqa: 只有 48h TTL 存不下月维度，故 ai.js 另写 aiqwv:（周）/ aiqmv:（月），TTL 400 天。
       口径：周 = ISO 周（周一至周日，UTC），月 = 自然月（UTC）—— 均与额度闸同源。
       残值处理：只聚合 period === 当前 period 的键，上周/上月残值不串进本期。 */
    const week = isoWeekKeyUTC(new Date());
    const month = monthKeyUTC(new Date());
    /* ⚠️ 10/6 11:22：`aiqwv:` 从来没被写入过（10/5 加维度时只写了读侧），所以这里的 aiWeek
       一直是 0/残值。**不再依赖它** —— 改用已在写的 `aistat:` 日数据累加最近 7 天：
       口径与「今日 AI 调用」「用量趋势」同源，且**零新增写量**。
       `usageWeek`（按账号的本周分布）同理为空，面板那一列显示 — 不伪造。 */
    const usageWeek = {};
    const usageMonth = await aggPeriod(kv, 'aiqmv:', month);
    const aiMonth = Object.keys(usageMonth).reduce((s, k) => s + usageMonth[k], 0);

    /* 10/5 P3 · 成本估算 + 10/5 14:42 P0 · 键合并 ——
       ⭐ 原来 5 个统计键（aitok:/aitoku:/aitoks:/aiday:/aidayu:）**每键 1 次写 = 每次调用 5 次写**，
          CF 免费版 KV 每天只有 1000 次写 → 我今天把单次调用写量从 5 翻到 10 再连跑 8 轮探针，
          **配额爆 → 她的云同步直接挂**。现已合并成 **1 个** `aistat:<YYYYMMDD>`，
          值 = {n:次数, pt:promptTok, ct:completionTok, svc:{service:次数}}（一次 get+put）。
       ⚠️ **闸门键（aiq/aiqip/aiqa/aiqm/aiqw/aiqmo）一个都没动** —— 本次只压缩纯统计。
       ⚠️ 分账号 token 维度**已放弃**：合并键按天存、不带账号，拆开需要 5 倍写量，与省配额相悖。
          面板「每账号本月成本」改用**按天全站均摊**不可行 → 该列显示为「—」并在表头注明。
          （她的诉求是「看趋势」不是「精确到人头的成本」，可接受。）
       单价读环境变量 AI_PRICE_IN / AI_PRICE_OUT（元/百万 token）——**代码里不写死价**。
       env 未配 → priceOk=false，前端显示「未配置单价」不瞎算。 */
    /* 10/6 11:35 她 11:33 报「成本趋势显示不出来，懒得去 DeepSeek 平台看」。
       根因：**环境变量 AI_PRICE_IN/OUT 从没配过** → priceOk=false → yuanPerM() 恒返回 0
       → 成本曲线贴地、总览显示「未配单价」。我**不写死官方价**（查到的公开价互相矛盾，且模型端点
       可能已下线，写死等于骗人）→ 改成**面板里可配**：她填一次存进 KV，之后成本曲线就有数。
       优先级：环境变量 > KV 存的 > 未配置。priceSource 一起返回，前端要显示「依据是什么」。 */
    /* 10/6 12:45 她要求「配单价好看到底花了多少」。**内置官方价兜底** —— 不用她先去后台配才有数。
       来源：DeepSeek 官方文档（api-docs.deepseek.com/quick_start/pricing，2026-10-06 查）
             deepseek-flash 离峰价 $0.15 / $0.60 每百万 token，缓存命中 $0.003
             × 汇率 6.71（当日中间价）= ¥1.0065 / ¥4.026 / ¥0.0201
       ⚠️ 她 Cloudflare 后台配的 `AI_MODEL` 我读不到（代码只看得到默认值），
          所以这里**先按 flash 配**；ai.js 从今天起会把上游响应里的真实模型名写进 aistat.m，
          面板会显示「实际用的模型」—— 若不是 flash，按显示的那个改价即可（价差 4 倍）。
       ⚠️ 官方有峰谷分时（UTC 01-04、06-10 点翻倍），这里是离峰价，属于**偏低估算**。 */
    const OFFICIAL_FLASH = { in: 1.0065, hit: 0.0201, out: 4.026, label: 'DeepSeek 官方 deepseek-flash 离峰价（2026-10 官方文档 × 汇率 6.71）' };
    let priceIn = parseFloat(env.AI_PRICE_IN);
    let priceOut = parseFloat(env.AI_PRICE_OUT);
    let priceHit = parseFloat(env.AI_PRICE_IN_HIT);
    let priceSource = 'env';
    if (!(isFinite(priceIn) && isFinite(priceOut))) {
      let pv = null;
      try { pv = JSON.parse((await kv.get('admin:price')) || 'null'); } catch (e) {}
      if (pv && isFinite(parseFloat(pv.in)) && isFinite(parseFloat(pv.out))) {
        priceIn = parseFloat(pv.in); priceOut = parseFloat(pv.out);
        priceHit = isFinite(parseFloat(pv.hit)) ? parseFloat(pv.hit) : priceIn * 0.02;
        priceSource = 'kv';
      } else {
        priceIn = OFFICIAL_FLASH.in; priceOut = OFFICIAL_FLASH.out; priceHit = OFFICIAL_FLASH.hit;
        priceSource = 'official';
      }
    }
    if (!isFinite(priceHit)) priceHit = priceIn * 0.02;   // 缓存命中价没配就按 2% 估（官方 flash 恰好是这个比例）
    const priceOk = true;                                   // 有内置官方价兜底 → 成本永远算得出来
    const priceLabel = (priceSource === 'official') ? OFFICIAL_FLASH.label : (priceSource === 'env' ? '环境变量' : '本面板设置');
    /* ⚠️ 10/6 11:35 修成本公式：原来 `tok/1e6 * (priceIn + priceOut)` —— 把输入输出**合并成一个 tok**
       再同时乘「输入价 + 输出价」，等于假设每个 token 输入费和输出费各收一次，**成本虚高约一倍**。
       正确：`pt/1e6*priceIn + ct/1e6*priceOut`。`aistat:` 里本来就分开存了 pt/ct，这里要用上。 */
    /* 缓存命中的输入价只有未命中的 2%（官方 flash：$0.003 vs $0.15），
       本站 system prompt 长且固定、命中率常 >80% → **不区分会把成本高估好几倍**。 */
    const yuanOf = function (pt, ct, pch) {
      const hit = Math.min(pch || 0, pt || 0);
      const miss = Math.max(0, (pt || 0) - hit);
      return (miss / 1e6) * priceIn + (hit / 1e6) * priceHit + (ct / 1e6) * priceOut;
    };
    /* 读合并统计键：一次 listAll + 每键一次 get，值里含当日全部统计 */
    const statKeys = await listAll(kv, 'aistat:');
    const statByDay = {};          // YYYYMMDD → {n,pt,ct,svc}
    let tokToday = 0, tokTodayPt = 0, tokTodayCt = 0, tokTodayPch = 0;
    let todayModel = '';   // 10/6：从 aistat 里读出「实际用的模型」（她后台的 AI_MODEL 我读不到）
    const statVals = await kvGetMany(kv, statKeys);
    for (let si = 0; si < statKeys.length; si++) {
      const k = statKeys[si];
      const p = k.split(':');
      if (p.length !== 2 || !/^\d{8}$/.test(p[1])) continue;
      let v = null;
      try { v = JSON.parse(statVals[si] || 'null'); } catch (e) {}
      if (!v || typeof v !== 'object') continue;
      const ptN = parseInt(v.pt, 10) || 0, ctN = parseInt(v.ct, 10) || 0;
      const tt = ptN + ctN;
      const pchN = parseInt(v.pch, 10) || 0;
      statByDay[p[1]] = { n: parseInt(v.n, 10) || 0, tok: tt, pt: ptN, ct: ctN, pch: pchN,
        model: v.m ? String(v.m) : '', svc: v.svc && typeof v.svc === 'object' ? v.svc : {} };
      if (v.m) todayModel = String(v.m);
      if (p[1] === day) {
        tokToday = tt; tokTodayPt = ptN; tokTodayCt = ctN; tokTodayPch = pchN;
        /* 今日全站调用数直接用 aistat 里已记的 n（**不再依赖那 910 个 aiqa 键**） */
        if (wantUsage) aiToday += 0; else aiToday = parseInt(v.n, 10) || 0;
      }
    }
    let tokWeek = 0, tokMonth = 0, tokWeekPt = 0, tokWeekCt = 0, tokWeekPch = 0;
    let tokMonthPt = 0, tokMonthCt = 0, tokMonthPch = 0;
    for (const ds in statByDay) {
      const t = statByDay[ds].tok;
      if (!t) continue;
      if (weekOfDayKey(ds) === week) {
        tokWeek += t; tokWeekPt += statByDay[ds].pt; tokWeekCt += statByDay[ds].ct; tokWeekPch += statByDay[ds].pch;
      }
      if (ds.slice(0, 6) === month.replace('-', '')) {
        tokMonth += t; tokMonthPt += statByDay[ds].pt; tokMonthCt += statByDay[ds].ct; tokMonthPch += statByDay[ds].pch;
      }
    }
    const tokByAcct = {};          // 合并键不带账号 → 恒空（前端已兜底为「—」）

    /* 用量趋势（近 30 天）：数据全在合并键里，n=次数 / tok=token */
    const TREND_DAYS = 30;
    const dayKeys = new Set();
    const nowMs = Date.now();
    for (let i = 0; i < TREND_DAYS; i++) {
      const dt = new Date(nowMs - i * 86400000);
      const p = n => String(n).padStart(2, '0');
      dayKeys.add(dt.getUTCFullYear() + p(dt.getUTCMonth() + 1) + p(dt.getUTCDate()));
    }
    /* 排成时间升序的数组，前端直接画（不排序会让图乱序）；无数据的日期不返回、不补零 */
    const trend = Array.from(dayKeys).sort()
      .filter(d => statByDay[d] && statByDay[d].n > 0)
      .map(d => ({ day: d, calls: statByDay[d].n, tok: statByDay[d].tok,
        pt: statByDay[d].pt, ct: statByDay[d].ct,
        cost: yuanOf(statByDay[d].pt, statByDay[d].ct, statByDay[d].pch) }));
    const trendTotals = { calls: 0, tok: 0, cost: 0 };
    for (const t of trend) { trendTotals.calls += t.calls; trendTotals.tok += t.tok; trendTotals.cost += t.cost; }
    /* 本周调用 = 最近 7 个自然日的 aistat 日数据累加（替代从不写入的 aiqwv:，零新增写量） */
    const weekKeys = new Set();
    for (let i = 0; i < 7; i++) {
      const dt = new Date(nowMs - i * 86400000);
      const p = n => String(n).padStart(2, '0');
      weekKeys.add(dt.getUTCFullYear() + p(dt.getUTCMonth() + 1) + p(dt.getUTCDate()));
    }
    let aiWeek = 0;
    for (const d of weekKeys) { if (statByDay[d] && statByDay[d].n > 0) aiWeek += statByDay[d].n; }

    /* 分功能统计：合并键的 svc 字段（{"mock_q":3,...}），只取今天 */
    const byService = {};
    if (statByDay[day] && statByDay[day].svc) {
      for (const svc in statByDay[day].svc) {
        const n = parseInt(statByDay[day].svc[svc], 10) || 0;
        if (n) byService[svc] = (byService[svc] || 0) + n;
      }
    }
    const svcSorted = Object.keys(byService).map(k => ({ svc: k, n: byService[k] })).sort((a, b) => b.n - a.n);

    /* 10/5 P3 · 真人/探针判定（她要「能区分到底是不是真人登录」） */
    await judgeAccounts(kv, users, usageMonth);
    const nReal = users.filter(u => u.verdict === 'real').length;
    const nProbe = users.filter(u => u.verdict === 'probe').length;
    /* 真人/探针各自的 AI 用量与成本（她真正关心的是这部分，不是被探针污染的全站数） */
    const aiMonthReal = users.filter(u => u.verdict === 'real')
      .reduce((s, u) => s + (usageMonth[u.acct] || 0), 0);
    /* ⚠️ 诚实口径：分账号的 pt/ct 已放弃（10/5 P3 键合并时明确弃用，5 倍写量不值），
       只有合计 token → 真人的成本**无法精确拆分**，这里按「全站均值单价」折算，标注为估算。 */
    const costMonth = yuanOf(tokMonthPt, tokMonthCt, tokMonthPch);
    const costMonthReal = aiMonth > 0 ? costMonth * aiMonthReal / aiMonth : 0;

    /* 10/5 P3 · 操作审计（谁何时给谁开了会员 —— 内测多人时唯一可查的地方） */
    const auditKeys = await listAll(kv, 'audit:');
    const audits = [];
    for (const name of auditKeys) {
      try {
        const v = JSON.parse((await kv.get(name)) || 'null');
        if (v && v.ts) audits.push(v);
      } catch (e) {}
    }
    audits.sort((a, b) => b.ts - a.ts);

    const sessCount = (await listAll(kv, 'sess:')).length;

    /* 漏斗：只收集最近 7 天的按天汇总键；键内已按 event_id 去重，这里只做展示聚合。 */
    const funnel = { home_view:0, exam_start:0, exam_submit:0, day_return:0, register_success:0, days:{} };
    const funnelKeys = [];
    for (let i = 0; i < 7; i++) {
      const dt = new Date(Date.now() - i * 86400000);
      funnelKeys.push('funnel:' + dayKeyUTC(dt));
    }
    const funnelVals = await kvGetMany(kv, funnelKeys);
    funnelVals.forEach(raw => {
      let stat = null;
      try{ stat = JSON.parse(raw || 'null'); }catch(e){}
      if (!stat || typeof stat !== 'object') return;
      for (const event of Object.keys(funnel)) {
        if (event === 'days') continue;
        funnel[event] += parseInt(stat[event], 10) || 0;
      }
      for (const d of Object.keys(stat.days || {})) {
        funnel.days[d] = stat.days[d];
      }
    });

    /* 会员列表：vip:<acct> = { type, expire(ms), grantedAt, note }；到期剩余天数一并算好。
       永久会员（她 10/1：站长本人）expire=9999999999999（2286 年）→ permanent 标记，前端显示「永久」不显示天数。 */
    const vipKeys = await listAll(kv, 'vip:');
    const now = Date.now();
    const vips = [];
    for (const name of vipKeys) {
      try {
        const v = JSON.parse((await kv.get(name)) || 'null');
        if (!v || !v.expire) continue;
        vips.push({ acct: name.slice(4), type: v.type || 'base', expire: v.expire, permanent: v.expire >= VIP_PERMANENT_EXPIRE, daysLeft: Math.ceil((v.expire - now) / 86400000), note: v.note || '' });
      } catch (e) {}
    }
    vips.sort((a, b) => a.expire - b.expire);   // 快到期的排前面

    /* ⭐ 10/21 三级权限：角色清单（只读聚合，量很小 —— role: 键一般就几个）
       ⚠️ 这里只读不写，不增加 KV 写量；授权动作全在 role_set / bind_set 里发生。 */
    const roleKeys = await listAll(kv, 'role:');
    const roleVals = await kvGetMany(kv, roleKeys);
    const roles = [];
    for (let ri = 0; ri < roleKeys.length; ri++) {
      const rAcct = roleKeys[ri].slice(5);                 // 'role:' = 5 字符
      const rVal = String(roleVals[ri] || '');
      if (rVal !== 'teacher' && rVal !== 'root') continue;  // 非法值当没有（fail closed）
      let rStudents = [];
      try {
        const a = JSON.parse((await kv.get('bind:' + rAcct)) || '[]');
        if (Array.isArray(a)) rStudents = a.map(s => String(s || '').trim().toLowerCase()).filter(s => isAcct(s));
      } catch (e) {}
      roles.push({ acct: rAcct, role: rVal, students: rStudents });
    }

    /* 意见反馈（10/2）：只拉元数据，图片体在 fbimg:<id> 另行按需取。
       her 反馈量级很小（几十~几百条），一次性聚合进 overview 省一个往返。 */
    const fbKeys = await listAll(kv, 'fb:');
    const feedbacks = [];
    for (const name of fbKeys) {
      try {
        const v = JSON.parse((await kv.get(name)) || 'null');
        if (!v || !v.id) continue;
        feedbacks.push(v);
      } catch (e) {}
    }
    feedbacks.sort((a, b) => (b.ts || 0) - (a.ts || 0));   // 新的在前
    const fbUnread = feedbacks.filter((v) => !v.read).length;

    return json({ ok: true, day: day, week: week, month: month,
      users: users, invites: invites,
      usage: usage, aiToday: aiToday,
      usageWeek: usageWeek, aiWeek: aiWeek,
      usageMonth: usageMonth, aiMonth: aiMonth,
      /* 10/5 P3：真人/探针判定 + 只看真人的口径 */
      nReal: nReal, nProbe: nProbe, nIdle: users.length - nReal - nProbe, aiMonthReal: aiMonthReal,
      /* 10/5 P3：成本 + 分功能 */
      priceOk: priceOk, priceIn: priceOk ? priceIn : 0, priceOut: priceOk ? priceOut : 0, priceSource: priceSource,
      tokToday: tokToday, tokWeek: tokWeek, tokMonth: tokMonth, tokByAcct: tokByAcct,
      funnel: funnel,
      costToday: yuanOf(tokTodayPt, tokTodayCt, tokTodayPch), costWeek: yuanOf(tokWeekPt, tokWeekCt, tokWeekPch), costMonth: costMonth,
      costMonthReal: costMonthReal, byService: svcSorted,
      /* 10/5 P3 · 用量趋势（近 30 天，无数据日不返回） */
      trend: trend, trendTotals: trendTotals, trendDays: TREND_DAYS,
      /* 10/5 P3：操作审计 */
      audits: audits.slice(0, 100),
      sessCount: sessCount, vips: vips, feedbacks: feedbacks, fbUnread: fbUnread,
      roles: roles,
      tookMs: Date.now() - _t0, kvReads: _kvReads, usageLoaded: wantUsage,
      priceLabel: priceLabel, priceHit: priceHit, todayModel: todayModel, todayPch: tokTodayPch });
  }

  /* ---------- 设置 AI 单价（10/6 11:35）----------
     她 11:33 说「成本趋势显示不出来…懒得去 DeepSeek 平台看」。根因是 env 没配 `AI_PRICE_IN/OUT`
     → `priceOk=false` → 成本恒为 0。我不写死官方价（公开价互相矛盾、端点可能已下线），
     改成**在面板里填一次、存 KV**，之后成本曲线立刻有数。env 仍然优先（要改走 CF 后台）。
     存键：`admin:price` = {in, out, at}（元 / 百万 tokens）。 */
  if (action === 'price_set' || action === 'price_clear') {
    if (action === 'price_clear') {
      await kv.delete('admin:price');
      await audit(kv, 'price_clear', {});
      return json({ ok: true, cleared: true });
    }
    const pin = parseFloat(body.in), pout = parseFloat(body.out);
    if (!isFinite(pin) || !isFinite(pout) || pin < 0 || pout < 0) {
      return json({ ok: false, error: 'bad_price', msg: '单价要是非负数字（元 / 百万 tokens）' }, 400);
    }
    if (pin > 1000 || pout > 1000) {
      return json({ ok: false, error: 'bad_price', msg: '单价看起来不对：每百万 tokens 不可能超过 ¥1000' }, 400);
    }
    await kv.put('admin:price', JSON.stringify({ in: pin, out: pout, at: Date.now() }));
    await audit(kv, 'price_set', { in: pin, out: pout });
    return json({ ok: true, in: pin, out: pout });
  }

  /* ---------- 生成邀请码 ---------- */
  if (action === 'invite_mint') {
    /* ⚠️ 不用 `|| 1` 兜底：max 填 0/留空/非数字要明确报 bad_max，而不是静默发一个 max=1 的码 */
    const max = parseInt(body.max, 10);
    if (!Number.isFinite(max) || max < 1 || max > 1000) return json({ ok: false, error: 'bad_max', msg: '可用次数限 1-1000' }, 400);
    let code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) code = randInviteCode();
    if (code.length < 4 || code.length > 16) return json({ ok: false, error: 'bad_code', msg: '自定义邀请码须 4-16 位字母数字' }, 400);
    if (await kv.get('inv:' + code)) return json({ ok: false, error: 'invite_exists', msg: '该邀请码已存在' }, 409);
    if (await kv.get('inv2e:' + code)) return json({ ok: false, error: 'invite_exists', msg: '该邀请码已被用户邀请码占用' }, 409);
    /* vipDays（她 10/1 内测码语义）：>0 = 用此码注册自动开会员 N 天；0/留空 = 纯注册码不送会员 */
    const vipDays = parseInt(body.vipDays, 10);
    const rec = { max: max, used: 0, created: Date.now() };
    rec.vipDays = Number.isFinite(vipDays) && vipDays > 0 ? Math.min(vipDays, 3650) : 0;
    await kv.put('inv:' + code, JSON.stringify(rec));
    await audit(kv, 'invite_mint', { code: code, max: max, vipDays: rec.vipDays || 0 });
    return json({ ok: true, code: code, max: max, vipDays: rec.vipDays || 0 });
  }

  /* ---------- 作废邀请码 ---------- */
  if (action === 'invite_revoke') {
    const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return json({ ok: false, error: 'bad_code', msg: '缺少邀请码' }, 400);
    await kv.delete('inv:' + code);
    return json({ ok: true, code: code });
  }

  /* ---------- 开通/续费会员（她收到转账后在这里手动开；档位价格是她的商业决策，面板只管时长） ---------- */
  if (action === 'vip_grant') {
    const acct = String(body.acct || '').trim().toLowerCase();
    if (!isAcct(acct)) return json({ ok: false, error: 'bad_acct', msg: '账号格式：邮箱' }, 400);
    const permanent = !!body.permanent;   // 她 10/1 拍板：站长本人要永久会员——expire 用超大值（2286 年），所有判定（expire > now）零改动
    const days = permanent ? 1 : parseInt(body.days, 10);
    if (!Number.isFinite(days) || days < 1 || days > 3650) return json({ ok: false, error: 'bad_days', msg: '会员天数限 1-3650' }, 400);
    if (!(await kv.get(userKeyOf(acct)))) return json({ ok: false, error: 'no_user', msg: '该账号还没注册（会员只开给已注册账号）' }, 404);
    let cur = null;
    try { cur = JSON.parse((await kv.get('vip:' + acct)) || 'null'); } catch (e) {}
    /* 未过期则从现到期日顺延（续费不吃亏），已过期/新开从现在起算；永久=直接覆盖成超大值 */
    const now = Date.now();
    const prevExpire = (cur && cur.expire) || 0;
    const active = !permanent && prevExpire > now && prevExpire < VIP_PERMANENT_EXPIRE;
    const base = active ? prevExpire : now;
    const prevTierDays = active ? vipTierDays(cur) : 0;
    const planDays = permanent ? 0 : Math.max(days, prevTierDays);
    const plan = permanent ? 'permanent' : (planDays <= 7 ? 'week' : (planDays <= 30 ? 'month' : 'quarter'));
    /* fullUntil = 全额配额期结束点：续 7 天不新增全额期，过期后再买 7 天也不会沿用小档。 */
    let prevFullUntil = Number((cur && cur.fullUntil) || 0);
    if (!prevFullUntil && active && prevTierDays > 7) {
      prevFullUntil = Math.min(prevExpire, now + prevTierDays * 86400000);
    }
    const fullUntil = permanent ? 0 : (days > 7 ? (base + days * 86400000) : prevFullUntil);
    /* 永久会员不可被有限期发放降级：保留原记录，只追加一条审计即可（面板会提示未变更）。 */
    if (!permanent && cur && cur.expire >= VIP_PERMANENT_EXPIRE) {
      await audit(kv, 'vip_grant_skipped', { acct: acct, days: days, permanent: false, reason: 'already_permanent' });
      return json({ ok: true, acct: acct, permanent: true, expire: cur.expire, daysLeft: null,
        msg: '该账号已是永久会员，本次有限期发放已跳过（未降档）' });
    }
    const rec = {
      type: 'base',                                        // 单档会员（她拍板：免费版→基础会员，无复杂分级）
      expire: permanent ? VIP_PERMANENT_EXPIRE : base + days * 86400000,
      plan: plan,
      planDays: planDays,
      fullUntil: fullUntil,
      grantedAt: (cur && cur.grantedAt) || now,
      note: permanent ? (String(body.note || '').slice(0, 90) + ' [永久]').slice(0, 100) : String(body.note || '').slice(0, 100),
    };
    await kv.put('vip:' + acct, JSON.stringify(rec));
    /* 审计：区分「新开 / 续费 / 改永久」三种情形 —— 将来对账时这是唯一线索 */
    const prevLeft = cur && cur.expire ? Math.ceil((cur.expire - Date.now()) / 86400000) : null;
    const kind = permanent ? 'set_permanent' : (cur && cur.expire > Date.now() ? 'renew' : 'grant');
    await audit(kv, 'vip_' + kind, {
      acct: acct, days: permanent ? 0 : days, permanent: permanent,
      expire: rec.expire, prevDaysLeft: prevLeft, note: rec.note || '',
    });
    return json({ ok: true, acct: acct, permanent: permanent, expire: rec.expire, daysLeft: permanent ? null : Math.ceil((rec.expire - Date.now()) / 86400000) });
  }

  /* ---------- 撤销会员 ---------- */
  if (action === 'vip_revoke') {
    const acct = String(body.acct || '').trim().toLowerCase();
    if (!acct) return json({ ok: false, error: 'bad_acct', msg: '缺少账号' }, 400);
    /* 撤销前先看一眼原值，审计里记清「撤的是个什么状态的会员」（否则事后无从追） */
    let prev = null;
    try { prev = JSON.parse((await kv.get('vip:' + acct)) || 'null'); } catch (e) {}
    await kv.delete('vip:' + acct);
    await audit(kv, 'vip_revoke', {
      acct: acct,
      hadVip: !!(prev && prev.expire),
      prevExpire: (prev && prev.expire) || 0,
      prevNote: (prev && prev.note) || '',
    });
    return json({ ok: true, acct: acct });
  }

  /* ---------- 人工标记真人/探针（10/5 P3 她要能自己推翻自动判定） ----------
     存 manual:<acct> = 1（真人）/ 0（探针）。传 clear:1 则删除标记、回到自动判定。 */
  /* ---------- 清理探针账号（10/6 11:35 她要「一键清理按钮」）----------------
     ⚠️ **不可逆**：真删 KV 键。所以三道保险：
       ① 默认 **dryRun**，只回「将要删的清单 + 数量」，让她先看清再决定；
       ② 真删必须回传 `confirm:'DELETE_PROBES'`，前端弹层要她手动输入确认；
       ③ 全程写审计（谁在什么时候删了多少）。
     清理使用比面板判定更严格的 probeCleanEligible：名字线索只能在零学习信号时参与删号；
     明确 src:'probe' 仍可清理，人工标成「真人」的账号永远排除。
     顺带清掉这些账号名下的 AI 计数键，否则删了号、计数还留着，总览成本会虚高。 */
  if (action === 'probe_clean') {
    const _tp = Date.now();
     /* 复用 overview 的信号聚合，但最终删号必须另过 probeCleanEligible，不能只看 verdict。 */
    const userKeys = await listAll(kv, 'user:');
    const _uRecs = await kvGetMany(kv, userKeys);          // 10/6 并发读（原来 N 次串行）
    const users = [];
    userKeys.forEach((name, _ui) => {
      const acct = bareAcct(name, 5);   /* 10/16：剥掉邮箱的 e: 前缀（与 overview 同口径） */
      let created = null, src = '';
      try {
        const rec = JSON.parse(_uRecs[_ui] || '{}') || {};
        created = rec.created || null;
        src = rec.src === 'probe' ? 'probe' : (rec.src === 'real' ? 'real' : '');
      } catch (e) {}
      users.push({ acct: acct, created: created, src: src });
    });
    const usageMonth = await aggPeriod(kv, 'aiqmv:', monthKeyUTC(new Date()));
    const judged = await judgeAccounts(kv, users, usageMonth);
    const createdOf = {};
    users.forEach(u => { createdOf[u.acct] = u.created || 0; });
    /* 10/11：一次最多删 CLEAN_LIMIT 个。原因：删一个探针 = 删 5 个基础键 + 扫 6 个 AI 计数前缀，
       探针攒到几百个时单次请求会烧掉大把 KV 写配额 —— 她 10/5、10/6 各烧穿过一次（免费版 1000 写/天）。
       按 created 升序删（最陈旧的先走），连点几次自然把积压清完，也不会每次都反复删同一批。 */
    const CLEAN_LIMIT = 20;
     const probes = judged.filter(u => u.probeCleanEligible).map(u => u.acct);
    probes.sort((a, b) => (createdOf[a] || 0) - (createdOf[b] || 0));
    if (String(body.confirm || '') !== 'DELETE_PROBES') {
      return json({ ok: true, dryRun: true, count: probes.length, accts: probes.slice(0, 300),
        tookMs: Date.now() - _tp, kvReads: _kvReads, limit: CLEAN_LIMIT });
    }
    if (!probes.length) return json({ ok: true, deleted: 0, keys: 0, remaining: 0, note: '没有判定为探针的账号' });
    let batch = probes.slice(0, CLEAN_LIMIT);
    /* 最后一位 root 即使被误判成探针也不许删 role 键，否则可能永久锁死后台（ADMIN_KEY 未配置时）。
       这里只跳过删除，不改动其他探针的清理。 */
    const rootKeys = await listAll(kv, 'role:');
    const rootAccts = [];
    for (const k of rootKeys) {
      try { if ((await kv.get(k)) === 'root') rootAccts.push(k.slice(5)); } catch (e) {}
    }
    batch = batch.filter(a => !(rootAccts.length <= 1 && rootAccts.indexOf(a) >= 0));
    if (!batch.length) return json({ ok: true, deleted: 0, keys: 0, remaining: probes.length, note: '候选账号含最后一位系统管理员，已跳过清理' });
    let deleted = 0, keys = 0;
    let inviteKeys = [], feedbackKeys = [];
    try { inviteKeys = await listAll(kv, 'inv2e:'); } catch (e) {}
    try { feedbackKeys = await listAll(kv, 'fb:'); } catch (e) {}
    for (const a of batch) {
      for (const k of [userKeyOf(a), 'vip:' + a, 'manual:' + a, 'role:' + a, 'bind:' + a,
                       'invst:' + a, 'fail:' + a, 'ecfail:' + a, 'ec:' + a,
                       'ec_cd:' + a, 'ec_lock:' + a]) {
        try { if (await kv.get(k)) { await kv.delete(k); keys++; } } catch (e) {}
      }
      try { await rotateAuthGen(kv, a); keys++; } catch (e) {}
      for (const name of inviteKeys) {
        let owner = '';
        try { owner = String((await kv.get(name)) || ''); } catch (e) {}
        if (owner !== a) continue;
        try { await kv.delete(name); keys++; } catch (e) {}
      }
      for (const name of feedbackKeys) {
        let rec = null;
        try { rec = JSON.parse((await kv.get(name)) || 'null'); } catch (e) {}
        if (!rec || rec.acct !== a) continue;
        try { await kv.delete(name); keys++; } catch (e) {}
        const imgKey = 'fbimg:' + String(name).slice(3);
        try { if (await kv.get(imgKey)) { await kv.delete(imgKey); keys++; } } catch (e) {}
      }
      deleted++;
    }
    /* 按账号的 AI 计数键（键形 <prefix>:<acct>:…）——逐前缀扫一遍，别按账号扫 6 轮。
       ⚠️ 前缀要与 ai.js 写入的完全一致：aiqa 今日(48h) / aiqwv 周 / aiqmv 月 / aiqmo 模考月 /
          aiqt 写作批改 / aiqm 分钟风控。**全站的 aiq / aiqip 不带账号，不动。** */
    let sessionKeys = [], emailCodeKeys = [];
    try { sessionKeys = await listAll(kv, 'sess:'); } catch (e) {}
    try { emailCodeKeys = await listAll(kv, 'ec_d:'); } catch (e) {}
    for (const name of sessionKeys) {
      let owner = '';
      try { owner = JSON.parse((await kv.get(name)) || 'null'); } catch (e) {}
      owner = owner && owner.acct ? owner.acct : '';
      if (!set[owner]) continue;
      try { await kv.delete(name); keys++; } catch (e) {}
    }
    for (const name of emailCodeKeys) {
      const parts = name.split(':');
      const owner = parts.length >= 2 ? parts[1] : '';
      if (!set[owner]) continue;
      try { await kv.delete(name); keys++; } catch (e) {}
    }
    for (const prefix of ['aiqa:', 'aiqw:', 'aiqwv:', 'aiqmv:', 'aiqmo:', 'aiqv2:', 'aiqtask:', 'aiqt:', 'aiqm:']) {
      let names = [];
      try { names = await listAll(kv, prefix); } catch (e) { continue; }
      for (const name of names) {
        const parts = name.split(':');
        if (parts.length >= 2 && set[parts[1]]) { try { await kv.delete(name); keys++; } catch (e) {} }
      }
    }
    await audit(kv, 'probe_clean', { deleted: deleted, keys: keys, remaining: probes.length - batch.length });
    return json({ ok: true, deleted: deleted, keys: keys,
      remaining: probes.length - batch.length, limit: CLEAN_LIMIT });
  }

  if (action === 'judge_set') {
    const acct = String(body.acct || '').trim().toLowerCase();
    if (!isAcct(acct)) return json({ ok: false, error: 'bad_acct', msg: '账号格式：邮箱' }, 400);
    if (body.clear) {
      await kv.delete('manual:' + acct);
      await audit(kv, 'judge_clear', { acct: acct });
      return json({ ok: true, acct: acct, manual: null });
    }
    const isReal = (body.verdict === 'real' || body.verdict === 1 || body.verdict === '1') ? 1 : 0;
    await kv.put('manual:' + acct, String(isReal));
    await audit(kv, isReal ? 'judge_mark_real' : 'judge_mark_probe', { acct: acct });
    return json({ ok: true, acct: acct, manual: isReal });
  }

  /* ⭐ 10/21 三级权限 · 指定/取消管理员（role_set）───────────────────────────
     角色口径（锁死，不得自行改定义）：
       · 普通用户   = 现有注册考生，role 无键即此层
       · teacher    = 管理员（机构教师），由系统管理员指定；只读看绑定学生的学习数据与提交
       · root       = 系统管理员（站长台本人）
     写入口只有这里；/api/roles 只读不写。
     KV 写量：正常 1 次（role:<acct>，取消时是 delete）+ 1 条审计 = 每次点击 2 次写，不轮询。 */
  if (action === 'role_set') {
    const acct = String(body.acct || '').trim().toLowerCase();
    const role = String(body.role || '').trim().toLowerCase();
    if (!isAcct(acct)) return json({ ok: false, error: 'bad_acct', msg: '账号格式：邮箱' }, 400);
    if (role && role !== 'teacher' && role !== 'root') {
      return json({ ok: false, error: 'bad_role', msg: '角色只能是 teacher（管理员）或 root（系统管理员）' }, 400);
    }
    /* 只给已注册账号授权：防手滑把邮箱打错 → 造出一个永远没人能登录的「管理员」 */
    if (!(await kv.get(userKeyOf(acct)))) {
      return json({ ok: false, error: 'no_user', msg: '该邮箱还没注册（角色只能给已注册账号）' }, 404);
    }
    let prev = '';
    try { prev = String((await kv.get('role:' + acct)) || ''); } catch (e) {}
    /* 把最后一个 root 改成 teacher 同样是权限丢失：不只「取消角色」要拦截，
       降级也要走同一道最后 root 保护。 */
    if (prev === 'root' && role && role !== 'root') {
      const keys = await listAll(kv, 'role:');
      let roots = 0;
      for (const k of keys) {
        try { if ((await kv.get(k)) === 'root') roots++; } catch (e) {}
      }
      if (roots <= 1) {
        return json({ ok: false, error: 'last_root', msg: '不能取消最后一个系统管理员；请先指定另一位系统管理员' }, 409);
      }
    }
    if (!role) {
      /* 取消：删角色键。绑定名单保留 —— 以后重新授权时名单还在，不用重录；
         但在没有 role 的情况下名单没有任何效力（/api/roles 先判角色再判名单）。 */
      if (prev === 'root') {
        /* 防呆：取消最后一个 root 会让 root 面板和接口全部失效；
           ADMIN_KEY 未配置时连恢复入口都没有，属于不可逆权限丢失。 */
        const keys = await listAll(kv, 'role:');
        let roots = 0;
        for (const k of keys) {
          try { if ((await kv.get(k)) === 'root') roots++; } catch (e) {}
        }
        if (roots <= 1) {
          return json({ ok: false, error: 'last_root', msg: '不能取消最后一个系统管理员；请先指定另一位系统管理员' }, 409);
        }
      }
      await kv.delete('role:' + acct);
      await audit(kv, 'role_revoke', { acct: acct, prev: prev || '', keptBind: true });
      return json({ ok: true, acct: acct, role: '' });
    }
    await kv.put('role:' + acct, role);
    await audit(kv, 'role_set', { acct: acct, role: role, prev: prev || '' });
    return json({ ok: true, acct: acct, role: role });
  }

  /* ⭐ 10/21 三级权限 · 维护管理员绑定的学生名单（bind_set）────────────────────
     整份覆盖语义（前端传完整数组）：传 [] = 清空。去重 + 最多 50 个 + 必须是合法邮箱。
     只允许给**当前确实是管理员**的账号建名单，避免「先建名单后授权」留下无主数据。
     KV 写量：1 次（bind:<acct>，空数组时 delete）+ 1 条审计。 */
  if (action === 'bind_set') {
    const acct = String(body.acct || '').trim().toLowerCase();
    if (!isAcct(acct)) return json({ ok: false, error: 'bad_acct', msg: '账号格式：邮箱' }, 400);
    let cur = '';
    try { cur = String((await kv.get('role:' + acct)) || ''); } catch (e) {}
    if (cur !== 'teacher' && cur !== 'root') {
      return json({ ok: false, error: 'bad_role', msg: '这个账号还不是管理员，先设角色再绑学生' }, 400);
    }
    const raw = Array.isArray(body.students) ? body.students : [];
    const list = [];
    for (const s of raw) {
      const e = String(s || '').trim().toLowerCase();
      if (!e) continue;
      if (!isAcct(e)) return json({ ok: false, error: 'bad_student', msg: '学生账号格式：邮箱（' + e.slice(0, 40) + '）' }, 400);
      if (e === acct) return json({ ok: false, error: 'bad_student', msg: '不能把自己绑成自己的学生' }, 400);
      if (list.indexOf(e) < 0) list.push(e);
    }
    if (list.length > 50) return json({ ok: false, error: 'too_many', msg: '一个管理员最多绑 50 个学生' }, 400);
    if (!list.length) await kv.delete('bind:' + acct);
    else await kv.put('bind:' + acct, JSON.stringify(list));
    await audit(kv, 'bind_set', { acct: acct, count: list.length, students: list.slice(0, 50).join(',') });
    return json({ ok: true, acct: acct, students: list });
  }

  /* ⭐ 11-14 第三批「两页接规矩」· 权限配置读写（perm_get / perm_set）──────────
     配置键 permcfg = { user:{14 键 bool}, teacher:{14 键 bool} }，整份覆盖语义。
     校验唯一权威 = roles.js 的 PERM_DEFAULTS（键集合必须与之逐键一致，缺/多/非 bool 都拒）。
     🔴 root 档**结构性锁死**：不在配置形状里，传了也直接拒 —— root 永远全量 true。
     🔴 fail closed：写校验失败绝不半写；读侧（roles.js action=perm）坏配置整份回落默认表。
     KV 写量：perm_set 每次点击 1 次（permcfg）+ 1 条审计 = 2 次，与 role_set 同量级。
     perm_get 零写、1 次读。 */
  if (action === 'perm_get') {
    /* 与 /api/roles?action=perm 共用一份校验：配置坏了两边都整份回落，绝不半用 */
    const p = await loadPermCfg(kv);
    return json({
      ok: true,
      cfg: p.cfg,
      source: p.source,
      hasCfg: p.hasCfg,     // 区分「没保存过」与「保存过但坏了，当前按默认口径生效」
      defaults: PERM_DEFAULTS
    });
  }

  if (action === 'perm_set') {
    const incoming = body.cfg;
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
      return json({ ok: false, error: 'bad_cfg', msg: '配置形状不对（要 user/teacher 两档整份矩阵）' }, 400);
    }
    const clean = {};
    for (const r of ['user', 'teacher']) {
      const src = incoming[r];
      if (!src || typeof src !== 'object' || Array.isArray(src)) {
        return json({ ok: false, error: 'bad_cfg', msg: '缺少 ' + (r === 'user' ? '普通用户' : '机构教师') + ' 档' }, 400);
      }
      const dst = {};
      for (const k of Object.keys(PERM_DEFAULTS[r])) {
        if (typeof src[k] !== 'boolean') {
          return json({ ok: false, error: 'bad_cfg', msg: '权限点 ' + k + ' 的值必须是 开/关' }, 400);
        }
        dst[k] = src[k];
      }
      if (Object.keys(src).length !== Object.keys(PERM_DEFAULTS[r]).length) {
        return json({ ok: false, error: 'bad_cfg', msg: '权限点清单与系统口径不一致（有多/有少）' }, 400);
      }
      clean[r] = dst;
    }
    if (incoming.root !== undefined) {
      return json({ ok: false, error: 'root_locked', msg: '系统管理员档是锁死的，不能配置' }, 400);
    }
    await kv.put('permcfg', JSON.stringify(clean));
    /* 审计详情：逐键记 diff（相对默认表），留痕页能直接看到「改了什么」 */
    const diffs = [];
    for (const r of ['user', 'teacher']) {
      for (const k of Object.keys(PERM_DEFAULTS[r])) {
        if (clean[r][k] !== PERM_DEFAULTS[r][k]) diffs.push(r + '.' + k + '=' + (clean[r][k] ? 'on' : 'off'));
      }
    }
    await audit(kv, 'perm_set', { diffs: diffs.join(','), n: diffs.length });
    return json({ ok: true, cfg: clean, source: 'config', changed: diffs.length });
  }

  /* ---------- 操作审计列表（10/5 P3）---------- */
  if (action === 'audit_list') {
    const keys = await listAll(kv, 'audit:');
    const list = [];
    for (const name of keys) {
      try {
        const v = JSON.parse((await kv.get(name)) || 'null');
        if (v && v.ts) list.push(v);
      } catch (e) {}
    }
    list.sort((a, b) => b.ts - a.ts);          // 新的在前
    return json({ ok: true, audits: list.slice(0, 200) });   // 一次最多回 200 条，够她看了
  }

  /* ---------- 意见反馈（10/2）----------
     ⚠️ id 一律白名单化再拼键：fb:<id> 里的 id 来自用户提交，只允许 [0-9a-f-]{1,64}，
        挡掉 '../' 'a:b' 这类把键写到别的命名空间去的构造。 */
  const fbId = () => {
    const s = String(body.id || '').trim();
    return /^[0-9a-f-]{1,64}$/i.test(s) ? s : '';
  };

  if (action === 'fb_list') {
    const keys = await listAll(kv, 'fb:');
    const list = [];
    for (const name of keys) {
      try {
        const v = JSON.parse((await kv.get(name)) || 'null');
        if (v && v.id) list.push(v);
      } catch (e) {}
    }
    list.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    return json({ ok: true, feedbacks: list, unread: list.filter((v) => !v.read).length });
  }

  if (action === 'fb_get') {
    const id = fbId();
    if (!id) return json({ ok: false, error: 'bad_id', msg: '缺少/非法 id' }, 400);
    let rec = null;
    try { rec = JSON.parse((await kv.get('fb:' + id)) || 'null'); } catch (e) {}
    if (!rec) return json({ ok: false, error: 'not_found', msg: '反馈不存在或已删除' }, 404);
    let imgs = [];
    if (rec.imgs) {
      try { imgs = JSON.parse((await kv.get('fbimg:' + id)) || '[]') || []; } catch (e) {}
    }
    return json({ ok: true, fb: rec, imgs: imgs });
  }

  if (action === 'fb_read') {
    const id = fbId();
    if (!id) return json({ ok: false, error: 'bad_id', msg: '缺少/非法 id' }, 400);
    let rec = null;
    try { rec = JSON.parse((await kv.get('fb:' + id)) || 'null'); } catch (e) {}
    if (!rec) return json({ ok: false, error: 'not_found', msg: '反馈不存在或已删除' }, 404);
    rec.read = body.read ? 1 : 0;
    await kv.put('fb:' + id, JSON.stringify(rec));
    return json({ ok: true, id: id, read: rec.read });
  }

  if (action === 'fb_del') {
    const id = fbId();
    if (!id) return json({ ok: false, error: 'bad_id', msg: '缺少/非法 id' }, 400);
    await kv.delete('fb:' + id);
    await kv.delete('fbimg:' + id);
    return json({ ok: true, id: id });
  }

  return json({ ok: false, error: 'bad_action', msg: '未知 action' }, 400);
}
