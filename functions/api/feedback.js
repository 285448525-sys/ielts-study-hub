// Cloudflare Pages Function: /api/feedback — user feedback (she approved on 10/2: dual entry points in the More drawer + settings page)
//
// Positioning: data that is **write-only to the server**. Never enters DATA, never enters the cloud sync blob
//    (same rationale as vip:<acct>: DATA is client-modifiable, and syncing it all to the cloud would blow up the blob).
//    The frontend only collects + submits; viewing/managing all goes through /api/admin (X-Admin-Key auth).
//
// KV keys (SYNC_KV, fully isolated from the user/sess/inv/vip/ai* prefixes):
//   fb:<id>      feedback body JSON (contains ts/acct/anon/page/text/contact/imgs count/env/read)
//   fbimg:<id>   JSON array of all images for this feedback ([{"mime","b64"}]) — written in one go,
//                not one write per image (KV write quota is precious; and the admin list only reads fb: and doesn't touch image bodies)
//   fbr:<ip>:<YYYYMMDD>:<0-9>  rate-limit counter (10-minute buckets × 10 rotation = one cycling key per day, same convention as ai.js)
//   fbseq        auto-increment sequence (for ids; KV has no atomic increment, read-modify-write, at her scale there's no concurrency risk)
//
// Hard validation chain (reject on any failure, never "accept leniently"):
//   1. SYNC_KV not bound            → 503
//   2. Same IP ≥5 submissions today → 429
//   3. text empty or >1000 chars   → 400
//   4. >3 images / mime not whitelisted / decoded >150KB / base64 >200KB → 413
//   5. Site-wide fbseq >5000        → 503 (prevent KV flooding)
//
// ⚠️ The KV storage math for images (she has approved): frontend compresses each image to ≤120KB, ≤3 per feedback → about 380KB per feedback.
//    Free-tier KV storage is 1GB, 1000 writes/day; each feedback only writes twice (1 images + 1 body),
//    even 100 feedbacks with images is only ~30MB / 3%. If tighter limits are needed later, only change the MAX_IMG_KB / MAX_IMGS constants below.
//
// Login state is **optional**: a valid X-Session → record acct; missing/invalid can still submit (a short anon id makes the same person recognizable).
// Never reject for "not logged in" — feedback is a low-frequency goodwill channel; shutting the door only drives people to WeChat.

import { readSession } from './auth.js';
import { corsHeaders, preflight } from './_cors.js';

const MAX_TEXT = 1000;          // Text limit (she needs to describe the problem clearly, but it's not a message board)
const MAX_IMGS = 3;             // At most 3 images
const MAX_IMG_KB = 150;         // Per-image decoded size cap (frontend compresses to 120, leaving margin)
const MAX_B64_CHARS = 200 * 1024;   // Base64 string length cap (prevent huge strings from blowing up CPU, ≈150KB binary)
const MAX_TOTAL_KB = 420;       // Total image size cap per feedback (KV single value is 25MB; this is far below)
const DAILY_LIMIT = 5;          // Submissions per IP per day (suggested value she approved on 10/2)
const TOTAL_LIMIT = 5000;       // Site-wide total protection: reject outright when exceeded, tell users to go to WeChat
const IMG_MIME = ['image/jpeg', 'image/png'];   // Frontend always converts to JPEG; PNG stays whitelisted (1x1 probes / special images)

function dayKeyUTC(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate());
}

/* 10-minute bucket (0-9) — same convention as ai.js bucketOf: 10 buckets rotate through the day, sumBuckets adds them all up for the day */
function bucketOf(d) { return Math.floor(d.getUTCMinutes() % 10); }

async function sumBuckets(kv, prefix, day) {
  let n = 0;
  for (let b = 0; b < 10; b++) {
    const v = parseInt((await kv.get(prefix + ':' + day + ':' + b)) || '0', 10) || 0;
    n += v;
  }
  return n;
}

/* base64 → approximate byte count (atob is expensive in KV/Worker; estimating from length is enough, the error doesn't affect limit checks) */
function approxBytes(b64) { return Math.floor(b64.length * 3 / 4); }

function clientIp(request) {
  return String(request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown')
    .split(',')[0].trim();
}

/* Short anonymous id: lets multiple feedbacks from the same person be recognized (contains no identity info, purely random) */
function anonId() {
  const b = new Uint8Array(4);
  crypto.getRandomValues(b);
  let s = '';
  for (let i = 0; i < 4; i++) s += ('0123456789abcdef')[b[i] % 16];
  return s;
}

function randId() {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  let s = '';
  for (let i = 0; i < 8; i++) s += ('0123456789abcdef')[b[i] % 16];
  return s;
}

/* Keep only 6 whitelisted keys in env; **drop** the rest (prevents the frontend from casually stuffing study data in to exfiltrate it) */
function pickEnv(raw) {
  const e = (raw && typeof raw === 'object') ? raw : {};
  const out = {};
  const w = parseInt(e.w, 10), h = parseInt(e.h, 10), dpr = parseFloat(e.dpr);
  if (Number.isFinite(w) && w > 0 && w < 20000) out.w = w;
  if (Number.isFinite(h) && h > 0 && h < 20000) out.h = h;
  if (Number.isFinite(dpr) && dpr > 0 && dpr < 10) out.dpr = Math.round(dpr * 100) / 100;
  if (typeof e.ua === 'string' && e.ua.length) out.ua = e.ua.slice(0, 180);
  out.dark = !!e.dark;
  if (typeof e.tz === 'string' && e.tz.length) out.tz = e.tz.slice(0, 40);
  return out;
}

export async function onRequest(context) {
  const { request, env } = context;
  const json = (obj, status) => new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    }, corsHeaders(request, env)),
  });
  if (request.method === 'OPTIONS') return preflight(request, env);
  /* Health probe: GET — only reports "whether KV is bound" + current limits, never writes any key
     (red line: never send PUT to production /api/sync with curl; same discipline applies here; the probe must come before the POST block, otherwise it's unreachable) */
  if (request.method === 'GET') {
    return json({ ok: true, bound: !!(env && env.SYNC_KV), limits: { maxText: MAX_TEXT, maxImgs: MAX_IMGS, daily: DAILY_LIMIT } });
  }
  if (request.method !== 'POST') return json({ ok: false, error: 'method', msg: '只支持 POST' }, 405);
  if (!env || !env.SYNC_KV) return json({ ok: false, error: 'kv_not_bound', msg: '云端存储未绑定（SYNC_KV），暂时收不到反馈' }, 503);
  const kv = env.SYNC_KV;

  let body = {};
  try { body = await request.json(); } catch (e) {}
  if (!body || typeof body !== 'object') return json({ ok: false, error: 'bad_body', msg: '请求格式不对' }, 400);

  /* ---- 2. Rate limit (check first, cheap and blocks bots) ---- */
  const now = new Date();
  const day = dayKeyUTC(now);
  const ip = clientIp(request);
  if (await sumBuckets(kv, 'fbr:' + ip, day) >= DAILY_LIMIT) {
    return json({ ok: false, error: 'daily_limit', msg: '今天已经提交过 ' + DAILY_LIMIT + ' 条了，明天再来吧（急事可在弹层底部点「等不及回复？加站长微信」直接找我）' }, 429);
  }

  /* ---- 3. Text ---- */
  const text = String(body.text == null ? '' : body.text).trim();
  if (!text) return json({ ok: false, error: 'empty_text', msg: '请写一下遇到的问题' }, 400);
  if (text.length > MAX_TEXT) return json({ ok: false, error: 'text_too_long', msg: '文字太长了，请精简到 ' + MAX_TEXT + ' 字以内' }, 400);

  /* ---- 4. Images ---- */
  const imgsIn = Array.isArray(body.imgs) ? body.imgs : [];
  if (imgsIn.length > MAX_IMGS) return json({ ok: false, error: 'too_many_imgs', msg: '最多 ' + MAX_IMGS + ' 张截图' }, 413);
  const imgs = [];
  let totalBytes = 0;
  for (let i = 0; i < imgsIn.length; i++) {
    const it = imgsIn[i] || {};
    const mime = String(it.mime || '');
    const b64 = String(it.b64 || '');
    if (IMG_MIME.indexOf(mime) < 0) return json({ ok: false, error: 'bad_mime', msg: '图片格式不支持（请用 JPG/PNG）' }, 413);
    if (!b64 || b64.length > MAX_B64_CHARS) return json({ ok: false, error: 'img_too_big', msg: '第 ' + (i + 1) + ' 张图太大了，换一张或先截图再传' }, 413);
    const bytes = approxBytes(b64);
    if (bytes > MAX_IMG_KB * 1024) return json({ ok: false, error: 'img_too_big', msg: '第 ' + (i + 1) + ' 张图太大了' }, 413);
    totalBytes += bytes;
    imgs.push({ mime: mime, b64: b64 });
  }
  if (totalBytes > MAX_TOTAL_KB * 1024) return json({ ok: false, error: 'total_too_big', msg: '图片加起来太大了，减一张试试' }, 413);

  /* ---- 5. Total volume protection ---- */
  let seq = parseInt((await kv.get('fbseq')) || '0', 10) || 0;
  if (seq >= TOTAL_LIMIT) {
    return json({ ok: false, error: 'full', msg: '反馈箱暂时满了，请点弹层底部的「等不及回复？加站长微信」直接告诉我' }, 503);
  }

  /* ---- Login state (optional) ---- */
  let acct = null;
  const sess = await readSession(kv, request);
  if (sess) acct = String(sess.acct).slice(0, 90);

  /* ---- Persist ---- */
  const id = String(seq + 1) + '-' + randId();
  const page = String(body.page == null ? '' : body.page).slice(0, 60);
  const contact = String(body.contact == null ? '' : body.contact).trim().slice(0, 60);
  const rec = {
    id: id,
    ts: Date.now(),
    acct: acct,
    anon: acct ? null : anonId(),
    page: page,
    text: text,
    contact: contact,
    imgs: imgs.length,
    env: pickEnv(body.env),
    read: 0,
  };
  /* Write images first: the body only stores the image count, the admin list doesn't touch image bodies; the feedback only counts once the body write succeeds */
  const FEEDBACK_TTL = 180 * 86400;       // Feedback body/images kept for 180 days, so attachments don't occupy KV indefinitely
  if (imgs.length) await kv.put('fbimg:' + id, JSON.stringify(imgs), { expirationTtl: FEEDBACK_TTL });
  await kv.put('fb:' + id, JSON.stringify(rec), { expirationTtl: FEEDBACK_TTL });
  await kv.put('fbseq', String(seq + 1));
  /* Rate-limit counter: current bucket +1 (not "daily total" — that would grow exponentially; bucket values increase monotonically so sumBuckets can accumulate correctly) */
  const bKey = 'fbr:' + ip + ':' + day + ':' + bucketOf(now);
  const cur = parseInt((await kv.get(bKey)) || '0', 10) || 0;
  await kv.put(bKey, String(cur + 1), { expirationTtl: 172800 });

  return json({ ok: true, id: id, ts: rec.ts });
}
