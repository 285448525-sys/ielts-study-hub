// Cloudflare Pages Function: /api/ai
// On-site AI relay: browser → this site's Function → DeepSeek (OpenAI-compatible /chat/completions).
// Reason for existence: visitors can use all site-wide AI features (speaking practice, vocabulary translation,
// long-sentence parsing, writing correction, topic-linking material, ...) without applying for or entering an API Key themselves. The Key lives only in server-side environment variables and is never sent down to the browser.
//
// Required environment variables (Cloudflare Pages → Settings → Environment variables; secrets should be set as Secret):
//   AI_API_KEY           Required. DeepSeek's sk-xxxx (or a Key from any OpenAI-compatible service).
//   AI_BASE_URL          Optional, default https://api.deepseek.com/v1; only https and non-localhost/non-private-network addresses are accepted,
//                        to prevent a misconfiguration from carrying the server secret to an internal network or a plaintext HTTP upstream.
//   AI_MODEL             Optional, default deepseek-chat
//   AI_TASK_SECRET       Optional, HMAC secret for the member heavy-task handoff token; if unset, falls back to deriving it from AI_API_KEY,
//                        using a separate Secret instead lets you rotate the API Key without invalidating in-flight task tokens.
//   AI_DAILY_LIMIT       Optional, site-wide daily call cap, default 3000
//   AI_IP_LIMIT          Optional, per-IP daily cap, default 1000 (raised from 200 on 10/6: this gate runs before the member check,
//                          even the site owner is subject to it; 200 was not enough at a 20-user scale)
//   AI_USER_WEEKLY_LIMIT Optional, weekly lightweight-AI fallback quota for free accounts, default 5.
//                        Final policy on 11-15: free writing correction is 3 pieces per month; speaking mock exams and high-cost AI are member-only;
//                        members have no limit on lightweight AI or writing correction, and each heavy task has its own quota.
//                        (The former AI_USER_DAILY_LIMIT=10 daily fallback policy is retired.)
//   AI_FREE_MOCK_MONTHLY retired: no free attempts for speaking mock exams anymore; full mock exams are member-only.
//   AI_FREE_WRITING_TOTAL Optional, free writing-correction attempts per calendar month, default 3 (set to 0 to make it member-only)
//   AI_RATE_PER_MIN      Optional, per-account calls-per-minute cap (anti-script abuse), default 10; members are limited too
// Access rules (approved by her on 10/1: "AI requires login"): the login gate comes before everything else — if not logged in (no/invalid X-Session)
// always return 401 auth_required; even if AI_API_KEY is unset, do not leak any information to logged-out users.
// When AI_API_KEY is unset (for logged-in users) return 501 { ok:false, error:'relay_not_configured' }.
// Members skip the free lightweight-quota gate; heavy tasks are counted independently under QUOTA_LIMITS below, and 7-day cards count as one quarter of the quota.
//
// Why only whitelisted fields are forwarded: the request body comes from the browser. If the whole thing were relayed upstream, anyone could use this site's Key
// to call arbitrary parameters (or even switch model to an expensive one). Therefore only model/messages/temperature/max_tokens/
// response_format are taken; everything else is ignored.
//
// Rate-limit implementation note: counters live in SYNC_KV, spread across "day + 10 rotating buckets" keys to avoid KV's "one write per second per key
// limit. Current traffic (tens to hundreds per day) is well within that; if it ever reaches tens of thousands a day, switch to D1 / Durable Objects.
//
// Metering key list (the admin panel /api/admin overview aggregates these keys):
//   aiq:<day>:<bucket>            site-wide total for today (10 rotating buckets, TTL 48h)
//   aiqip:<ip>:<day>:<bucket>     per-IP today (TTL 48h)
//   aiqa:<acct>:<day>:<bucket>    per-account today (TTL 48h) — panel "AI calls today"
//   aiqw:<acct>:<YYYY-Www>        weekly fallback counter for free accounts (TTL 10 days)
//   aiqmo:<acct>:<YYYY-MM>        ⛔ retired: old free mock-exam month key, no longer read or written
//   aiqmo:<acct>:<YYYY-MM>:writing free writing-correction monthly quota (TTL 40 days)
//   aiqv2:<acct>:<group>:<period> member heavy-task period quota (TTL 40 days)
//   aiqtask:<acct>:<group>:<period>:<token> member heavy-task handoff token (24 hours, at most 40 successful calls)
//   aiqt:<acct>:writing           ⛔ no longer read or written since 10-25 W-FREE-2 (old lifetime writing counter, obsolete — do not use again)
//   aiqm:<acct>:<day>:<HHMM>      per-minute abuse control (TTL 2 minutes, self-healing)
//   aiqwv:<acct>:<YYYY-Www>       ⛔ **no longer written** late on 10/20 (the panel now uses aistat: to sum the last 7 days,
//                                 there are no readers left in the repo); existing old keys will expire naturally via TTL — do not add them back.
//   aiqmv:<acct>:<YYYY-MM>        panel "AI calls this month" (TTL 400 days, UTC calendar month, written only once)

/* CORS (SEC-01 unified policy, see _cors.js):
    Same-origin (Origin host == request host) is always allowed; cross-origin is allowed only for the ALLOW_ORIGIN whitelist / pages.dev previews.
    Historically this file had a separate AI_ALLOW_ORIGIN setting: here it is **merged into** the whitelist rather than discarded
    (this neither loosens things — cross-origin still has to be on the whitelist — nor breaks explicitly configured deployments).
    ⚠️ Browser requests carry X-Session / X-Ai-Task, so the preflight whitelist must allow them; successful responses must expose X-Ai-Task. */
import { readSession } from './auth.js';
import { corsHeaders, preflight } from './_cors.js';

const AI_CORS_OPTS = {
  methods: 'POST, OPTIONS',
  headers: 'Content-Type, X-Session, X-Ai-Task',
  expose: 'X-Ai-Task',
};

/* Merge AI_ALLOW_ORIGIN (the historical dedicated setting) into the general whitelist; do not modify context.env. */
function corsEnv(env) {
  const ai = String((env && env.AI_ALLOW_ORIGIN) || '').trim();
  if (!ai) return env;
  const merged = [String((env && env.ALLOW_ORIGIN) || '').trim(), ai].filter(Boolean).join(',');
  return Object.assign({}, env, { ALLOW_ORIGIN: merged });
}

/* CORS headers for this request: request is attached by onRequest to env.__request (env is a per-request copy, not shared across requests). */
function corsFor(env) {
  const e = corsEnv(env);
  return corsHeaders(e && e.__request, e, AI_CORS_OPTS);
}

const DEFAULT_BASE = 'https://api.deepseek.com/v1';
const DEFAULT_MODEL = 'deepseek-chat';
const MAX_INPUT_CHARS = 60000;      // Character cap after messages are serialized, to keep oversized requests from blowing up the upstream
const MAX_BODY_BYTES = 600000;      // Request-body size gate before JSON parsing: only blocks obviously oversized bodies; the precise cap is handled by the character gate below.
                                    // It cannot be set to 180000 (3x the character cap): each Chinese character is 3 bytes, so a 60000-character body is ~180000 bytes,
                                    // and adding JSON structure overhead necessarily exceeds 180000, which would misclassify legitimate full-size requests as 413 before parsing.
const UPSTREAM_TIMEOUT_MS = 55000;  // Pages Function limit is 60s (free-tier CPU/wall clock), leaving a 5s margin
const DAY_MS = 86400000;
const PERMANENT_VIP_EXPIRE = 9999999999999;
const QUOTA_TTL = 3456000;
const QUOTA_TASK_TTL = 86400;
const QUOTA_TASK_MAX_CALLS = 40;
const QUOTA_LIMITS = {
  mock_exam: { limit: 10, period: 'week', label: '口语模考' },
  chuan: { limit: 5, period: 'month', label: '串题' },
  material: { limit: 5, period: 'month', label: '整套素材生成' },
  remap: { limit: 5, period: 'month', label: '换季重映射' },
  studyplan: { limit: 5, period: 'month', label: '完整备考计划' },
  diagpro: { limit: 5, period: 'month', label: '深度诊断' },
  routeplan: { limit: 5, period: 'month', label: '路线规划' },
};
const SERVICE_PRIORITY = {
  p3_followup: 5,
  writing_score: 10,
  material_plan: 20,
  material: 20,
  material_persona: 20,
  material_fixen: 20,
  material_remap: 20,
  speaking_chuan_plan: 20,
  speaking_chuan_final: 20,
  studyplan: 20,
  diagpro: 20,
  mock_q: 20,
  mock_score: 20,
  mock_summary: 20,
};
const SERVICE_RULES = {
  diag: { max: 4096 },
  rebalance: { max: 1500 },
  daily: { max: 4096 },
  weekly: { max: 4096 },
  words: { max: 256 },
  longsent: { max: 4096 },
  translate: { max: 4096 },
  trans: { max: 4096 },
  dictation_check: { max: 4096 },
  errorbook: { max: 4096 },
  gpt: { max: 4000 },
  pattern_judge: { max: 150 },
  sentence_check: { max: 600 },
  speaking_aihelper: { max: 4096 },
  speaking_coach: { max: 1400 },
  speaking_diagnose: { max: 4096 },
  p3_aihelper: { max: 4096 },
  p3_review: { max: 4096 },
  p3_followup: { max: 4096 },
  writing_hint: { max: 4096 },
  writing_bank: { max: 4096 },
  writing_score: { max: 8192 },
  mock_q: { max: 4096, quota: 'mock_exam' },
  mock_score: { max: 4096, quota: 'mock_exam' },
  mock_summary: { max: 4096 },
  speaking_chuan_plan: { max: 4096, quota: 'chuan' },
  speaking_chuan_final: { max: 4096, quota: 'chuan' },
  /* Generating the questionnaire is a prerequisite for the whole material set, so it only checks the quota without consuming an attempt: otherwise one complete flow would use up 2 attempts,
     which conflicts with the "5 full material sets per month" policy. */
  material_plan: { max: 8192, quota: 'material', gateOnly: true },
  material: { max: 8192, quota: 'material' },
  material_persona: { max: 4096, quota: 'material' },
  material_fixen: { max: 4096, quota: 'material' },
  material_remap: { max: 8192, quota: 'remap' },
  studyplan: { max: 4000, quota: 'studyplan' },
  diagpro: { max: 3000, quota: 'diagpro' },
  routeplan: { max: 4000, quota: 'routeplan' },
};

function quotaSuffix(period, now) {
  return period === 'week' ? isoWeekKey(now) : monthKey(now);
}

function quotaKey(acct, group, period, now) {
  return 'aiqv2:' + acct + ':' + group + ':' + quotaSuffix(period, now);
}

function quotaTaskPrefixKey(acct, group, period, now) {
  return 'aiqtask:' + acct + ':' + group + ':' + quotaSuffix(period, now) + ':';
}

function shortPlanQuota(vip, now) {
  if (!vip || !vip.expire || vip.expire >= PERMANENT_VIP_EXPIRE) return false;
  /* fullUntil = the end of the already-paid full-quota period. If it is still in the future past this point, only a short-card tail remains → 1/4.
     Older records without fullUntil fall back to tier detection (30/90-day tiers still count as full amount, so the last week is not penalized). */
  const fullUntil = Number(vip.fullUntil || 0);
  if (fullUntil > 0) return (now || Date.now()) >= fullUntil;
  const planDays = vipTierDays(vip);
  if (planDays > 0) return planDays <= 7;
  if (vip.plan === 'week' || vip.plan === '7d') return true;
  if (vip.plan === 'month' || vip.plan === 'quarter' || vip.plan === 'permanent') return false;
  /* When reliable tier information is unavailable, let it through: better to let an old member use a bit more than to wrongly downgrade a renewing long-time user to 1/4. */
  return false;
}

/* Tier records only the "largest tier ever purchased"; do not infer it from total remaining days: buying a 7-day card twice still leaves a 7-day tier. */
function vipTierDays(vip) {
  if (!vip || typeof vip !== 'object') return 0;
  const explicit = Number(vip.planDays || vip.grantedDays || 0);
  if (explicit > 0) return explicit;
  const plan = String(vip.plan || '').toLowerCase();
  if (plan === 'week' || plan === '7d') return 7;
  if (plan === 'month' || plan === '30d') return 30;
  if (plan === 'quarter' || plan === '90d') return 90;
  if (plan === 'permanent') return 3650;
  if (vip.grantedAt && vip.expire && vip.expire > vip.grantedAt) {
    const inferredDays = Math.round((vip.expire - vip.grantedAt) / DAY_MS);
    if (inferredDays > 0 && inferredDays <= 14) return 7;
    if (inferredDays >= 29 && inferredDays <= 92) return inferredDays <= 31 ? 30 : 90;
  }
  return 0;
}

function limitOf(group, vip) {
  const def = QUOTA_LIMITS[group];
  if (!vip.quarter) return def.limit;
  return Math.max(1, Math.floor(def.limit / 4));
}

function quotaMessage(group, vip) {
  const def = QUOTA_LIMITS[group];
  const total = limitOf(group, vip);
  if (def.period === 'week') return `${def.label}这周跑满 ${total} 场啦，先让 AI 喝口水，下周满血回来`;
  return `${def.label}这个月跑满 ${total} 次啦，先让 AI 喝口水，下月再接着忙`;
}

function readNumber(kv, key) {
  return kv.get(key).then(v => parseInt(v || '0', 10) || 0).catch(() => 0);
}

function makeTaskToken() {
  try {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID().replace(/-/g, '');
    if (c && typeof c.getRandomValues === 'function') {
      const bytes = c.getRandomValues(new Uint8Array(12));
      return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }
  } catch (e) {}
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

/* Task handoff tokens must be server-issued: format + HMAC signature + account/group/period binding are all required.
   Older versions only checked the format, so a client could discard the old token and forge a new one to repeatedly get 40 "same-task" calls, bypassing the period quota. */
async function taskSigningKey(env) {
  const raw = String((env && env.AI_TASK_SECRET) || '');
  if (raw) return new TextEncoder().encode(raw);
  /* When no dedicated secret is configured, fall back to deriving it from AI_API_KEY (still a server secret, never returned to the browser);
     if neither exists, both signing and verification fail, the task-token feature turns itself off, and ordinary quotas are unaffected. */
  const fallback = String((env && env.AI_API_KEY) || '');
  if (!fallback) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('ai-task|' + fallback));
  return new Uint8Array(digest);
}

async function signTaskToken(env, acct, group, period, suffix, token) {
  const key = await taskSigningKey(env);
  if (!key) return '';
  const payload = acct + '|' + group + '|' + period + '|' + suffix + '|' + token;
  const sig = await crypto.subtle.sign('HMAC', await crypto.subtle.importKey(
    'raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  ), new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig), b => b.toString(16).padStart(2, '0')).join('');
}

async function validTaskToken(token, ctx) {
  if (!/^[A-Za-z0-9_-]{8,64}\.[0-9a-f]{64}$/.test(token)) return false;
  const [id, sig] = token.split('.');
  return await signTaskToken(ctx.env, ctx.acct, ctx.group, ctx.period, ctx.suffix, id) === sig;
}

function normalizeService(rawService, clean) {
  const known = Object.prototype.hasOwnProperty.call(SERVICE_RULES, rawService);
  if (!known) return { service: rawService, valid: false };
  const sys = clean.filter(m => m.role === 'system').map(m => String(m.content || '')).join('\n');
  const text = sys.slice(0, 12000);
  let detected = null;
  if (/\[STATION_TASK:mock_exam\]/.test(text)) detected = 'mock_q';
  else if (/你是雅思写作考官|官方评分原话短语表/.test(text)) detected = 'writing_score';
  else if (/生成从今天到考试日的完整每日任务计划/.test(text)) detected = 'studyplan';
  else if (/你是一位雅思写作与口语主讲老师/.test(text)) detected = 'diagpro';
  else if (/你是雅思口语 P2 串题规划师|你是雅思口语 P2 串题成稿助手|从这段雅思口语 P2 讲稿提取/.test(text)) detected = 'speaking_chuan_final';
  else if (/你是雅思口语串题覆盖挖掘助手/.test(text)) detected = 'material_remap';
  else if (/你是雅思口语素材规划师/.test(text)) detected = 'material_plan';
  else if (/你是雅思口语人设分析师/.test(text)) detected = 'material_persona';
  else if (/你是英语润色助手/.test(text)) detected = 'material_fixen';
  else if (/你是雅思口语「串题素材」整理教练|【P2 题库对照清单】/.test(text)) detected = 'material';
  else if (/You are an IELTS Speaking Part 3 follow-up question generator/.test(text)) detected = 'p3_followup';
  else if (/You are an IELTS speaking examiner/.test(text)) detected = 'mock_score';
  else if (/You are an IELTS speaking error analyst/.test(text)) detected = 'mock_summary';
  if (!detected) return { service: rawService, valid: true };
  const rawPriority = SERVICE_PRIORITY[rawService] || 0;
  const detectedPriority = SERVICE_PRIORITY[detected] || 0;
  const service = detectedPriority > rawPriority ? detected : rawService;
  return { service: service, valid: true, corrected: service !== rawService };
}

function json(obj, status, env) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    }, corsFor(env)),
  });
}

function dayKey(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate());
}

/* Calendar-month keys (UTC): writing-correction and heavy-task monthly quotas reset on a calendar-month basis; the month is in the key, so TTL only guards leftovers. */
function monthKey(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1);
}

/* ISO week keys (UTC, Monday start): the "5 per week" fallback resets on a calendar week. Standard ISO 8601 week-number algorithm. */
function isoWeekKey(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dn = (t.getUTCDay() + 6) % 7;               // Monday=0 … Sunday=6
  t.setUTCDate(t.getUTCDate() - dn + 3);            // Move to Thursday of this week (the ISO week anchor)
  const ft = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  const fdn = (ft.getUTCDay() + 6) % 7;
  ft.setUTCDate(ft.getUTCDate() - fdn + 3);         // Thursday of the week containing January 4 = week 1 anchor
  const week = 1 + Math.round((t - ft) / (7 * 86400000));
  return t.getUTCFullYear() + '-W' + String(week).padStart(2, '0');
}

/* Counter keys rotate across 10 buckets: multiple calls within the same second land on different keys, avoiding the KV write-frequency limit. */
function bucketOf(d) { return Math.floor(d.getUTCMinutes() % 10); }

async function bumpCount(kv, prefix, day, bucket) {
  const key = prefix + ':' + day + ':' + bucket;
  let n = 1;
  try {
    const cur = await kv.get(key);
    n = (cur ? parseInt(cur, 10) : 0) + 1;
    await kv.put(key, String(n), { expirationTtl: 172800 });
  } catch (e) { /* A counting failure does not affect the main flow: better to skip rate limiting than to make AI unusable */ }
  return n;
}

async function sumBuckets(kv, prefix, day) {
  let total = 0;
  for (let b = 0; b < 10; b++) {
    try {
      const v = await kv.get(prefix + ':' + day + ':' + b);
      if (v) total += parseInt(v, 10) || 0;
    } catch (e) {}
  }
  return total;
}

export async function onRequest(context) {
  const { request } = context;
  /* env is a per-request copy (do not pollute context.env in place); request is attached here so json()/corsFor() can get this request's Origin/Host
     without changing more than 20 json() call sites. */
  const env = Object.assign({}, context.env);
  env.__request = request;

  if (request.method === 'OPTIONS') {
    return preflight(request, corsEnv(env), AI_CORS_OPTS);
  }
  if (request.method !== 'POST') {
    return json({ ok: false, error: '只支持 POST' }, 405, env);
  }
  if (!env || !env.SYNC_KV) {
    return json({ ok: false, error: 'kv_not_bound', msg: '云端存储未绑定（SYNC_KV）' }, 503, env);
  }

  /* Login gate: logged-out requests always get 401 (checked before AI_API_KEY — do not leak anything to logged-out users even when no Key is configured) */
  const sess = await readSession(env.SYNC_KV, request);
  const acct = sess ? sess.acct : null;
  if (!acct) {
    return json({ ok: false, error: 'auth_required', msg: '请先登录，登录后即可使用 AI 功能' }, 401, env);
  }

  const apiKey = (env && env.AI_API_KEY) || '';
  if (!apiKey) {
    return json({ ok: false, error: 'relay_not_configured', msg: '站内 AI 通道未配置（缺 AI_API_KEY）' }, 501, env);
  }

  /* Check the declared length first: reject oversized requests before request.json() parsing, so memory/CPU is not spent
     on bodies that MAX_INPUT_CHARS would reject anyway. Chunked requests without Content-Length are still covered by the character gate below. */
  const declaredBytes = parseInt(request.headers.get('content-length') || '0', 10) || 0;
  if (declaredBytes > MAX_BODY_BYTES) {
    return json({ ok: false, error: '请求体过大（上限 ' + MAX_BODY_BYTES + ' 字节）' }, 413, env);
  }
  let body = null;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: '请求体不是合法 JSON' }, 400, env); }

  const messages = Array.isArray(body && body.messages) ? body.messages : null;
  if (!messages || !messages.length) {
    return json({ ok: false, error: '缺少 messages' }, 400, env);
  }
  // Keep only the role/content fields, and content must be a string or an array (multimodal text blocks)
  const clean = [];
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    const role = (m.role === 'assistant' || m.role === 'system') ? m.role : 'user';
    if (typeof m.content === 'string') clean.push({ role, content: m.content });
    else if (Array.isArray(m.content)) clean.push({ role, content: m.content });
  }
  if (!clean.length) return json({ ok: false, error: 'messages 为空或格式不支持' }, 400, env);

  const chars = JSON.stringify(clean).length;
  if (chars > MAX_INPUT_CHARS) {
    return json({ ok: false, error: '输入过长（上限 ' + MAX_INPUT_CHARS + ' 字符）' }, 413, env);
  }

  // service is whitelisted first and then corrected by a prompt fingerprint: prevents the browser from renaming a heavy task as a cheap feature to dodge the quota.
  const rawService = String((body && body.service) || '').trim();
  const resolved = normalizeService(rawService, clean);
  if (!resolved.valid) {
    return json({ ok: false, error: 'bad_service', msg: '这个 AI 功能没有登记，刷新页面再试一次吧' }, 400, env);
  }
  const service = resolved.service;
  const rule = SERVICE_RULES[service];

  /* ---- Quotas: site-wide daily + per-IP daily ---- */
  const now = new Date();
  const day = dayKey(now);
  const bucket = bucketOf(now);
  const dailyLimit = parseInt((env && env.AI_DAILY_LIMIT) || '3000', 10) || 3000;
  /* At 10/6 12:25 she decided to "raise the IP limit now": 200 → 1000.
     Why it had to change: this gate is written **before "figure out whether you are a member"** → **even permanent members (including her) were still limited**.
     On 10/6 she could not use AI for the rest of the day because "my probes used up all 200 calls" (the probes shared her IP).
     Basis for 1000: even if all 20 users are on the same network at 50 calls/day each, that is only 1000;
     1000 calls per IP per day ≈ 3 million tokens ≈ ¥6-10, which is still acceptable as a fallback cost against small-account abusers
     (what actually stops abusers is "phone number required to register" + "5 free calls per account per week", not this IP gate).
     ⚠️ You can change it any time in the Cloudflare dashboard by setting the environment variable `AI_IP_LIMIT`, which overrides this default.
     ⚠️ Raising the limit **does not** mean it is OK to freely run live AI probes — the probe's default skip gate (ALLOW_LIVE_AI) must stay in place. */
  const ipLimit = parseInt((env && env.AI_IP_LIMIT) || '1000', 10) || 1000;
  const ip = (request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown').split(',')[0].trim();

  const usedTotal = await sumBuckets(env.SYNC_KV, 'aiq', day);
  if (usedTotal >= dailyLimit) {
    return json({ ok: false, error: 'daily_limit', msg: '站内 AI 通道今日额度已用完' }, 429, env);
  }
  const usedIp = await sumBuckets(env.SYNC_KV, 'aiqip:' + ip, day);
  if (usedIp >= ipLimit) {
    return json({ ok: false, error: 'ip_limit', msg: '今日调用次数已达上限' }, 429, env);
  }
  /* Member identity (framework first put in place on the evening of 10/1): vip:<acct>.expire not expired = member.
     Members are exempt from AI_USER_DAILY_LIMIT (the benefit policy follows the Doubao plan of "unlimited AI for members" for now;
     when she approves a policy change, only this spot needs to change). The vip key exists only on the server and never enters DATA cloud sync (the client could tamper with it). */
  let vipRecord = null;
  try {
    const v = JSON.parse((await env.SYNC_KV.get('vip:' + acct)) || 'null');
    if (v && v.expire && v.expire > Date.now()) vipRecord = v;
  } catch (e) {}
  const isVip = !!vipRecord;
  const vipQuota = { quarter: shortPlanQuota(vipRecord, now) };

  /* The 5 free calls per week only apply to lightweight AI; writing correction is separately capped at 3 pieces per month, and heavy tasks are member-only.
     diag and rebalance remain free and do not count toward the weekly quota; members have no limit on lightweight AI or writing correction. */
  const week = isoWeekKey(now);
  const weekLimit = parseInt((env && env.AI_USER_WEEKLY_LIMIT) != null ? env.AI_USER_WEEKLY_LIMIT : '5', 10) || 0;
  const freeWeeklyService = !isVip && !rule.quota && service !== 'writing_score'
    && service !== 'diag' && service !== 'rebalance';
  if (weekLimit > 0 && freeWeeklyService) {
    let usedWeek = 0;
    try { usedWeek = parseInt((await env.SYNC_KV.get('aiqw:' + acct + ':' + week)) || '0', 10) || 0; } catch (e) {}
    if (usedWeek >= weekLimit) {
      return json({ ok: false, error: 'user_limit', msg: '本周 ' + weekLimit + ' 次免费 AI 用光啦，让 AI 喝口水，下周满血回来；开会员可以接着用' }, 429, env);
    }
  }

  /* ---- Per-feature quotas: free writing correction 3 pieces/month; each member heavy task counted independently ----
     Member heavy tasks use a server-signed handoff token to merge multiple model calls within one task;
     the token cannot be forged, and is persisted only after a 2xx success, so failures do not consume quota. */
  const month = monthKey(now);
  const period = rule.quota ? QUOTA_LIMITS[rule.quota].period : null;
  const quotaPeriodKey = rule.quota ? quotaKey(acct, rule.quota, period, now) : null;
  const quotaUsed = rule.quota ? await readNumber(env.SYNC_KV, quotaPeriodKey) : 0;
  const quotaTaskHeader = rule.quota ? String((request.headers.get('X-Ai-Task') || '')).trim() : '';
  const taskPrefix = rule.quota ? quotaTaskPrefixKey(acct, rule.quota, period, now) : '';
  let quotaTaskKey = null;
  let quotaTaskUsed = 0;
  let quotaTaskValid = false;
  if (rule.quota && await validTaskToken(quotaTaskHeader, {
    env: env, acct: acct, group: rule.quota, period: period, suffix: quotaSuffix(period, now),
  })) {
    quotaTaskKey = taskPrefix + quotaTaskHeader.split('.')[0];
    quotaTaskUsed = await readNumber(env.SYNC_KV, quotaTaskKey);
    quotaTaskValid = quotaTaskUsed > 0 && quotaTaskUsed < QUOTA_TASK_MAX_CALLS;
  }
  const quotaTotal = rule.quota ? limitOf(rule.quota, vipQuota) : 0;
  const quotaHit = !!(rule.quota && quotaUsed >= quotaTotal && !quotaTaskValid);
  const quotaTaskId = quotaTaskValid ? quotaTaskHeader.split('.')[0] : makeTaskToken();
  let quotaTaskToken = '';
  if (rule.quota) {
    const sig = await signTaskToken(env, acct, rule.quota, period, quotaSuffix(period, now), quotaTaskId);
    quotaTaskToken = sig ? (quotaTaskId + '.' + sig) : '';
  }
  const quotaTaskFinalKey = rule.quota ? taskPrefix + quotaTaskId : '';
  if (!isVip) {
    if (rule.quota) {
      return json({ ok: false, error: 'vip_required', msg: '这个功能比较费算力，先给会员开放；普通账号的其他学习功能照常用' }, 403, env);
    }
    if (service === 'writing_score') {
      const wt = parseInt((env && env.AI_FREE_WRITING_TOTAL) != null ? env.AI_FREE_WRITING_TOTAL : '3', 10) || 0;
      if (wt <= 0) {
        return json({ ok: false, error: 'vip_required', msg: '写作批改是会员专属功能' }, 403, env);
      }
      let wUsed = 0;
      try { wUsed = parseInt((await env.SYNC_KV.get('aiqmo:' + acct + ':' + month + ':writing')) || '0', 10) || 0; } catch (e) {}
      if (wUsed >= wt) {
        return json({ ok: false, error: 'writing_limit',
          msg: '本月 ' + wt + ' 篇免费批改用光啦，AI 先去喝口水，下月再来；会员不限篇' }, 429, env);
      }
    }
  } else if (quotaHit) {
    return json({ ok: false, error: 'quota_limit', msg: quotaMessage(rule.quota, vipQuota) }, 429, env);
  }

  /* Per-minute abuse control (anti-script abuse, adopted from the Doubao 10/1 plan; members are limited too — it guards against misuse of the site's Key):
     AI_RATE_PER_MIN defaults to 10 calls/minute (Doubao suggested 1/minute, which is too tight and would hurt continuous conversation, so it was relaxed to 10,
     pending her approval). Keys are sharded by minute and self-heal with a 2-minute TTL. */
  const ratePerMin = parseInt((env && env.AI_RATE_PER_MIN) || '10', 10) || 10;
  const p2 = n => String(n).padStart(2, '0');
  const minKey = 'aiqm:' + acct + ':' + day + ':' + p2(now.getUTCHours()) + p2(now.getUTCMinutes());
  let usedMin = 0;
  try { usedMin = parseInt((await env.SYNC_KV.get(minKey)) || '0', 10) || 0; } catch (e) {}
  if (usedMin >= ratePerMin) {
    return json({ ok: false, error: 'rate_limit', msg: '调用太频繁，请稍后再试' }, 429, env);
  }

  const base = ((env && env.AI_BASE_URL) || DEFAULT_BASE).replace(/\/+$/, '');
  const model = (env && env.AI_MODEL) || DEFAULT_MODEL;
  let maxTokens = parseInt(body && body.max_tokens, 10);
  if (!maxTokens || isNaN(maxTokens) || maxTokens <= 0) maxTokens = rule.max;
  /* SS-DICT-LOCAL-1 (11-04): dictionary lookup is micro-content (at most four short fields per word), so the default 4096 window is a pure waste of generation time.
     Only when service==='words' and the frontend did not explicitly pass max_tokens does it fall back to 256; every other service is left untouched. */
  if (maxTokens > rule.max) maxTokens = rule.max;
  let temperature = Number(body && body.temperature);
  if (isNaN(temperature) || temperature < 0) temperature = 0.7;
  if (temperature > 2) temperature = 2;

  const upstreamBody = {
    model,
    messages: clean,
    temperature,
    max_tokens: maxTokens,
    stream: false,
    /* Switching to Bailian on 12-14: qwen3.x and deepseek-v4.x-flash enable thinking mode by default,
       reasoning_tokens are billed as output and are often more than ten times the main text (measured: one sentence 18 tokens → 2 tokens after turning it off).
       Tasks such as correction/translation/sentence splitting do not need a chain of thought, so it is hard-disabled.
       ⚠️ Hard-coded on the server and not accepted from the browser — same security policy as "only whitelisted fields are forwarded" above. */
    enable_thinking: false,
  };
  // Scenarios that need strict JSON output (vocabulary import / scoring) are explicitly declared by the frontend
  if (body && body.json_mode === true) upstreamBody.response_format = { type: 'json_object' };

  let baseUrl;
  try { baseUrl = new URL(base); } catch (e) { return json({ ok: false, error: 'bad_ai_base_url', msg: 'AI 上游地址配置无效' }, 500, env); }
  const baseHost = baseUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLocalHost = baseHost === 'localhost' || baseHost === '127.0.0.1' || baseHost === '::1'
    || baseHost === '0.0.0.0'
    || baseHost.endsWith('.localhost') || baseHost.endsWith('.local') || baseHost.endsWith('.internal');
  const isPrivateIp = /^(10|127)\./.test(baseHost) || /^192\.168\./.test(baseHost)
    || /^169\.254\./.test(baseHost) || /^172\.(1[6-9]|2\d|3[01])\./.test(baseHost)
    || /^(fc|fd|fe[89ab])/i.test(baseHost);
  if (baseUrl.protocol !== 'https:' || isLocalHost || isPrivateIp) {
    return json({ ok: false, error: 'bad_ai_base_url', msg: 'AI 上游地址必须是公网 https 地址' }, 500, env);
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
  let upstream;
  try {
    upstream = await fetch(baseUrl.origin + baseUrl.pathname.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'authorization': 'Bearer ' + apiKey,
      },
      body: JSON.stringify(upstreamBody),
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    const aborted = (e && e.name === 'AbortError');
    return json({ ok: false, error: aborted ? 'upstream_timeout' : 'upstream_error', msg: aborted ? 'AI 响应超时' : '无法连接 AI 服务' }, (aborted ? 504 : 502), env);
  }
  clearTimeout(timer);

  const text = await upstream.text();
  if (!upstream.ok) {
    return json({ ok: false, error: 'upstream_' + upstream.status, msg: 'AI 服务暂时不可用，请稍后再试' }, (upstream.status === 429 ? 429 : 502), env);
  }

  /* Only a real 2xx is counted against quota: upstream errors / timeouts / an invalid Key should not eat the user's quota.
     🔴 10/5 P0 fix for "all counter writes lost" (she reported that the admin panel's "AI calls today" was always 0):
        The four counter blocks below were all "fire and forget" — bumpCount(...) was not awaited and (async()=>{})() was not waited on,
        so the function reached return and sent the response; Workers **do not guarantee that those dangling async writes finish after the response is returned**,
        with the result that none of the five keys aiq / aiqa / aiqw / aiqmo / aiqm **were ever written**.
        Measured consequence (before the fix): panel AI today always 0, and the free users' weekly quota / mock-exam monthly quota / per-minute abuse control **all failed**
        — 13 consecutive calls all returned 200 (rate-limit threshold 10/min), i.e. unlimited abuse with no cost ceiling.
        Fix: counters must be **persisted before the response is returned**.
        ⚠️ 10/5 second correction: **await must be used here, not context.waitUntil()**.
        The gate at lines 176-260 is "read aiqw/aiqm first to judge over-quota → let through"; if counters are persisted only after the response is returned,
        the next request still reads the old value → guaranteed over-issuance (first waitUntil fix measured: weekly quota 5 allowed 6,
        per-minute abuse control 10 allowed 12, with 2 probe failures in each of probe segments 2/3). **"Check" and "count" must be chained into the same
        await chain, or the gate does not hold.** The cost is one extra KV round trip per call (same order as the dozen-plus kv.get calls already in this function).
        ⚠️ Structure only: thresholds / key names / TTL / service names / free-member tiering are all left untouched. */
  await (async () => {
    /* The branches are independent; they are all pushed into jobs and awaited once with Promise.all — only one extra KV round trip, no serial stacking */
    const jobs = [
      /* ① Three "day + 10 rotating buckets" counters: site-wide total / per-IP / per-account (the panel reads aiqa:) */
      bumpCount(env.SYNC_KV, 'aiq', day, bucket),
      bumpCount(env.SYNC_KV, 'aiqip:' + ip, day, bucket),
      bumpCount(env.SYNC_KV, 'aiqa:' + acct, day, bucket),   // Per-account metering (members are counted too: the panel's "AI calls today" needs to show member usage; they are just exempt from the quota gate)
    ];

    /* Free writing monthly quota / weekly fallback / member heavy-task period quota and handoff tokens. */
    if (isVip && rule.quota && !rule.gateOnly) {
      jobs.push((async () => {
        try {
          if (!quotaTaskValid) {
            await env.SYNC_KV.put(quotaTaskFinalKey, String(quotaTaskUsed + 1), { expirationTtl: QUOTA_TASK_TTL });
            const cur = await readNumber(env.SYNC_KV, quotaPeriodKey);
            await env.SYNC_KV.put(quotaPeriodKey, String(cur + 1), { expirationTtl: QUOTA_TTL });
          } else {
            const taskCalls = await readNumber(env.SYNC_KV, quotaTaskFinalKey);
            await env.SYNC_KV.put(quotaTaskFinalKey, String(taskCalls + 1), { expirationTtl: QUOTA_TASK_TTL });
          }
        } catch (e) {}
      })());
    }

    if (!isVip) {
      if (service === 'writing_score') {
        jobs.push((async () => {
          try {
            const lk = 'aiqmo:' + acct + ':' + month + ':writing';
            const cur = parseInt((await env.SYNC_KV.get(lk)) || '0', 10) || 0;
            await env.SYNC_KV.put(lk, String(cur + 1), { expirationTtl: 3456000 });
          } catch (e) {}
        })());
      }
      if (freeWeeklyService) {
        jobs.push((async () => {
          try {
            const wk = 'aiqw:' + acct + ':' + week;
            const cur = parseInt((await env.SYNC_KV.get(wk)) || '0', 10) || 0;
            await env.SYNC_KV.put(wk, String(cur + 1), { expirationTtl: 864000 });
          } catch (e) {}
        })());
      }
    }

    /* ②b 🔴 10/6 11:22 added the "per-account this month" counter key `aiqmv:` (TTL 400 days)
        Cause: on 10/5 P1 someone added the panel's "week/month" dimension — **the read side was written, the write side was missed**:
        neither `aiqwv:` nor `aiqmv:` was ever written anywhere in the repo; they were only read in admin.js.
        Measured consequence: the panel's "AI calls this week/month" froze at that day's leftover value from 10/5 (she saw 197/197),
        and the derived "whether real users have used AI this month" was always 0 → the panel falsely reported "real users have not used AI once this month".
        ⚠️ This week (`aiqwv:`) is **still not restored**: the panel instead sums the last 7 days from existing `aistat:` daily data (see admin.js),
           with zero added writes. Only the month key is added here, **+1 write per call (get does not count against quota; only put does)**.
        ⚠️ Policy: **all users are written, including members**, consistent with `aiqa:` daily metering — the panel needs to see member usage.
        ⚠️ Services exempt from free quotas (diag/rebalance) are written too: they also spend DeepSeek money. */
    jobs.push((async () => {
      try {
        const mk = 'aiqmv:' + acct + ':' + month;
        const cur = parseInt((await env.SYNC_KV.get(mk)) || '0', 10) || 0;
        await env.SYNC_KV.put(mk, String(cur + 1), { expirationTtl: 34560000 });
      } catch (e) {}
    })());

    /* ③ Per-minute abuse-control counter (TTL 2 minutes, self-healing; a write failure does not affect the main flow, same policy as bumpCount) */
    jobs.push((async () => {
      try {
        const curMin = parseInt((await env.SYNC_KV.get(minKey)) || '0', 10) || 0;
        await env.SYNC_KV.put(minKey, String(curMin + 1), { expirationTtl: 120 });
      } catch (e) {}
    })());

    /* ④ 🔴 Late on 10/20 removed the two writes for "panel long-period aggregation" (P0 zero-cost write reduction) —
       They were the two long-TTL keys added on 10/5, and now neither should be written:
         · aiqwv:<acct>:<YYYY-Www> — **there are no readers anywhere in the repo**. admin.js:333-446 was explicitly changed to
           "this week's calls = sum of the last 7 calendar days' aistat: daily data", and its comment says it "replaces the never-written
           aiqwv:, with zero added writes". Still writing it here = a pure waste of 1 write.
         · aiqmv:<acct>:<YYYY-MM> — **already written once in ②b above** (same key, same cur+1,
           same TTL 34560000); this block is the second write within the same call, with an identical value.
           Removing it does not change any reader's result (admin.js:338 / :664 still reads the copy written by ②b).
       ⚠️ Only statistics keys are deleted; **not a single gate key was touched**: aiqw (weekly fallback) / aiqmo (mock-exam month) / aiqm (per-minute abuse control)
          / aiqip (IP) / aiq / aiqa are all unchanged, so free quotas and abuse-control behavior are exactly the same.
       ⚠️ Writes per call drop from 8~11 → 6~9 (free users include 3 conditional writes for aiqw/aiqmo/aiqt).
       ⚠️ Existing old aiqwv: keys are not cleaned up; they expire naturally after 400 days, and since no one reads them they affect nothing. */
    /* ⑤ Merged panel-statistics writes (10/5 14:42 P0 fix for the KV quota incident) —
       🔴 What happened: Cloudflare's free tier allows **only 1000 writes per day to KV** (not 1000MB; per-key size is irrelevant).
           That day I added 5 statistics keys for the P3 panel (aiday/aidayu/aitok/aitoku/aitoks),
           **doubling writes per AI call from 5 to 10**, then ran 8 more rounds of probes ≈2900 writes → quota blown →
           **her cloud sync went down outright** (reporting "KV put() limit exceeded for the day").

       ✅ Fix (plan A: merge 5 keys into 1): pack the statistics for the day **into one JSON value**,
          one get + one put completes it → **writes per call 10 → 6** (40% saved), with no feature removed.
          Key name aistat:<YYYYMMDD>, value shaped like {"n":calls,"pt":promptTok,"ct":completionTok,"svc":{"mock_q":3,...}}
          ⚠️ Whitelist service keys before putting them into the JSON to avoid arbitrary string bloat (the outer key name is already saved, but the value still needs guarding).
          ⚠️ Read-modify-write is not atomic (KV has no incr); under extreme concurrency it may undercount by 1~2 — this only affects panel statistics granularity,
             **it never affects any quota gate** (gates use the independent keys in ①②③; that logic was not changed at all). */
    jobs.push((async () => {
      try {
        const sKey = 'aistat:' + day;
        let pt = 0, ct = 0;
        try {
          const uj = JSON.parse(text);
          if (uj && uj.usage) {
            pt = parseInt(uj.usage.prompt_tokens, 10) || 0;
            ct = parseInt(uj.usage.completion_tokens, 10) || 0;
          }
        } catch (e) {}
        const svc = /^[a-z0-9_]{1,32}$/.test(service) ? service : 'other';
        let st = null;
        try { st = JSON.parse((await env.SYNC_KV.get(sKey)) || 'null'); } catch (e) {}
        if (!st || typeof st !== 'object') st = { n: 0, pt: 0, ct: 0, svc: {} };
        if (!st.svc || typeof st.svc !== 'object') st.svc = {};
        st.n = (st.n || 0) + 1;
        st.pt = (st.pt || 0) + pt;
        st.ct = (st.ct || 0) + ct;
        st.svc[svc] = (st.svc[svc] || 0) + 1;
        /* At 10/6 12:45 she asked to "configure unit prices so we can see how much has actually been spent". Two supporting changes (**two more fields on the same key, 0 extra writes**):
           ① m = the real model name from the upstream response — the official docs have retired `deepseek-chat` in favor of flash / v4-pro,
               and I cannot read `AI_MODEL` in the Cloudflare dashboard, so **this field in the response is the only way to confirm which one she actually used**;
           ② pch = input tokens that hit the cache. The official flash "cache hit" input price is only 1/50 of a miss ($0.003 vs $0.15),
               and this site's system prompt is long and fixed; officially that pattern often yields >80% hits → without distinguishing cache hits, **cost would be overestimated by several times**. */
        try {
          const uj = JSON.parse(text);
          if (uj && uj.model) st.m = String(uj.model).slice(0, 40);
          if (uj && uj.usage && uj.usage.prompt_cache_hit_tokens != null) {
            st.pch = (st.pch || 0) + (parseInt(uj.usage.prompt_cache_hit_tokens, 10) || 0);
          }
        } catch (e) {}
        await env.SYNC_KV.put(sKey, JSON.stringify(st), { expirationTtl: 34560000 });
      } catch (e) {}
    })());

    await Promise.all(jobs);
  })();

  // Relay the upstream response body directly (the frontend's existing choices[0].message.content parsing needs no change)
  return new Response(text, {
    status: 200,
    headers: Object.assign({
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-ai-model': model,
      ...(quotaTaskToken ? { 'x-ai-task': quotaTaskToken } : {}),
    }, corsFor(env)),
  });
}
