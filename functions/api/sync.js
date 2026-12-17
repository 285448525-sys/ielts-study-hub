// Cloudflare Pages Function: /api/sync
// Read/write KV (SYNC_KV) keyed by "logged-in account".
//   ⭐ Since 10/21 the account = email + password (/api/auth: email_register/login/change/email_reset/logout),
//   this endpoint reads/writes data with a session token (X-Session header; page-close sendBeacon falls back to POST body.token) —
//   the old "phone number as credential" channel (X-Sync-Key / ?code=) is fully retired — that was exactly the technical debt this rework paid off.
//   Same account = same cloud data (shared across devices).
//
// Frontend contract:
//   GET    /api/sync  (X-Session: <token>) -> returns { data, ts, updatedAt } or 404 / 401
//   PUT    /api/sync  (X-Session: <token>) body { data, ts, deviceId } -> { ok:true, ts }
//   DELETE /api/sync  (X-Session: <token>) -> { ok:true }
//
// ⭐ 9/30 v2: optimistic lock + shadow meta (fixes "sync often doesn't sync / gets overwritten")
//   1) PUT may carry baseTs (= the cloud ts the client last saw).
//      if the current cloud ts doesn't match -> 409 { ok:false, error:'conflict', ts:<server's current ts> },
//      the server **refuses to overwrite**. On 409 the client pulls the cloud copy -> merges -> retries with the new baseTs.
//      Old clients that don't send baseTs: keep the original "unconditional overwrite" semantics for backward compatibility (no breaking change).
//      Root-cause recap: previously PUT had no version check at all; any client could unconditionally overwrite the whole cloud copy,
//      so two devices each pushing their own snapshot = wiping out each other's progress (the data rollback/loss she reproduced was not a quota issue).
//   2) Shadow meta key meta:<ns> stores only { ts, bytes, hash } (~200B).
//      (ns = account namespace: since 10/21 only email e:<email>; legacy phone-number/username key names are kept read-only)
//      on GET ?meta=1, read it first for a lightweight "did the cloud change" probe — if unchanged, don't download the full 1.7MB at all,
//      cutting traffic and CPU by two orders of magnitude (so polling can be tightened to 12s without added load).
//      if meta is missing (old data written before this deploy), compute it on demand from the main key and lazily write it back; self-healing.
//
// CORS: the frontend uses the custom X-Session header, so the browser sends an OPTIONS preflight first. This function explicitly handles
//       OPTIONS and returns complete CORS headers (Allow-Methods / Allow-Headers); otherwise the preflight fails
//       and the browser reports "Failed to fetch" — the real request is never sent.
//
// Deploy: first create the KV namespace + bind SYNC_KV in wrangler.toml, then `wrangler pages deploy .`

import { readSession } from './auth.js';
import { corsHeaders, preflight } from './_cors.js';

const CORS_OPTS = { methods: 'GET, PUT, POST, DELETE, OPTIONS' };

/* Bind request/env once per request and return a per-request json().
   Response headers go through _cors.js's Origin whitelist uniformly (SEC-01); no longer return '*'. */
function jsonFor(request, env) {
  const cors = corsHeaders(request, env, CORS_OPTS);
  return function json(obj, status) {
    return new Response(JSON.stringify(obj), {
      status: status || 200,
      headers: Object.assign({
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      }, cors),
    });
  };
}

/* djb2 string hash — must match hashData() in frontend js/common.js bit for bit,
   otherwise the "did cloud content change" probe would always mismatch (degrading to a full download every time — no savings, but still functionally correct).
   Both sides use <<5 to trigger ToInt32, so overflow behavior is identical. */
function djb2(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h) + s.charCodeAt(i);
  return String(h);
}

/* Extract { ts, bytes, hash } from the full blob string as the small payload of the meta shadow key */
function metaFromRaw(raw) {
  try {
    const obj = JSON.parse(raw);
    const dataStr = JSON.stringify(obj && obj.data !== undefined ? obj.data : null);
    return {
      ts: (obj && obj.ts != null && !isNaN(Number(obj.ts))) ? Number(obj.ts) : 0,
      bytes: raw.length,
      hash: djb2(dataStr),
    };
  } catch (e) {
    return { ts: 0, bytes: raw.length, hash: djb2(raw) };
  }
}

/* 🔴 10/5 17:10 correction (the 16:45 version misdiagnosed it as CPU): debug measured err = "KV put() limit exceeded for the day."
   — the real culprit behind `PUT /api/sync 500` in her screenshot = **KV daily write quota exhausted** (burned through by my probes that day;
   the same quota's second burnout, same as the 14:46 "cloud sync down" incident).
   The quota resets at 8 AM Beijing time and code cannot bypass it; what we can do is put the error in plain language + make sure local data isn't touched. */
export async function onRequest(context) {
  const json = jsonFor(context.request, context.env);
  try {
    return await handleRequest(context, json);
  } catch (err) {
    const msg = String((err && err.message) || err || '');
    if (/KV put\(\) limit exceeded|KV .* limit/i.test(msg)) {
      return json({ ok: false, error: 'kv_busy',
        msg: '云端存储今日写入配额已用完（每天北京时间 8 点重置）。本机数据完整无缺，明早会自动恢复同步。' }, 503);
    }
    if (/1101|Worker exceeded|K exceeded|CPU|crypto|quota/i.test(msg)) {
      return json({ ok: false, error: 'server_busy',
        msg: '服务暂时繁忙，请稍后再试 —— 本机数据没有丢，只是没能同步上去。' }, 503);
    }
    return json({ ok: false, error: 'server_error', msg: '同步服务出错了，请稍后再试（本机数据不受影响）' }, 500);
  }
}

async function handleRequest(context, json) {
  const { request, env } = context;

  // Preflight request: directly return 204 + CORS headers (origin outside whitelist explicitly denied → 403), without entering business logic
  if (request.method === 'OPTIONS') {
    return preflight(request, env, CORS_OPTS);
  }

  const url = new URL(request.url);

  // KV not bound: return a clear message rather than throwing (avoids the browser getting a 500 without CORS headers → Failed to fetch)
  if (!env || !env.SYNC_KV) {
    return json({ ok: false, error: '云端存储未启用（请在 Cloudflare Pages 设置里绑定 SYNC_KV 命名空间）' }, 503);
  }
  /* Page-close sendBeacon can't carry custom headers: only when "no session in headers and this is a POST" do we need to read the body for a token.
     Apply a size gate before parsing, avoiding a full JSON.parse of huge anonymous bodies before auth;
     normal requests with X-Session don't pre-read at all — the body is read once, only by the write path below. */
  let beaconBody = null;
  let preBuf = null;
  const MAX_BODY = 5 * 1024 * 1024;
  const hasHeaderSession = !!String(request.headers.get('X-Session') || '').trim();
  if (request.method === 'POST' && !hasHeaderSession) {
    try {
      preBuf = await request.clone().arrayBuffer();
    } catch (e) {
      return json({ ok: false, error: '读取请求体失败' }, 400);
    }
    if (preBuf.byteLength > MAX_BODY) {
      return json({ ok: false, error: '请求体超过 5MB 限制' }, 413);
    }
    try {
      const parsed = JSON.parse(new TextDecoder().decode(preBuf));
      if (parsed && typeof parsed === 'object') beaconBody = parsed;
    } catch (e) { /* Invalid JSON is left to the unified validation below to return 400 */ }
  }

  // ⭐ 10/1 auth: X-Session header takes priority; only page-close sendBeacon uses body.token; uniformly look up session → resolve account.
  //    no token / token expired / invalid → 401; the frontend prompts re-login accordingly (local data is never touched).
  const sess = await readSession(env.SYNC_KV, request, beaconBody, false);
  let acct = sess ? sess.acct : '';
  if (!acct) {
    return json({ ok: false, error: 'unauthorized', msg: '登录已过期，请重新登录' }, 401);
  }

  const ns = acct.indexOf('@') >= 0 ? 'e:' + acct : acct;
  const key = 'sync:' + ns;
  const metaKey = 'meta:' + ns;

  if (request.method === 'GET') {
    // ⭐ 9/30: lightweight probe. Returns only {ts,bytes,hash} (~200B); if the cloud hasn't changed, no need to move the full 1.7MB.
    if (url.searchParams.get('meta') === '1') {
      let mRaw = null;
      try { mRaw = await env.SYNC_KV.get(metaKey); } catch (e) {}
      if (mRaw) {
        try { return json(JSON.parse(mRaw)); } catch (e) { /* meta corrupt: fall through to recompute below */ }
      }
      const raw = await env.SYNC_KV.get(key);
      if (!raw) return json({ ok: false, error: 'no data' }, 404);
      const m = metaFromRaw(raw);
      // Old data (written before this deploy) has no meta: write it back along the way; from next time it's a pure 200B probe (self-healing)
      try {
        const p = env.SYNC_KV.put(metaKey, JSON.stringify(m));
        if (context && typeof context.waitUntil === 'function') context.waitUntil(p);
      } catch (e) {}
      return json(m);
    }

    const raw = await env.SYNC_KV.get(key);
    if (!raw) return json({ ok: false, error: 'no data' }, 404);
    return new Response(raw, {
      headers: Object.assign({
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      }, corsHeaders(request, env, CORS_OPTS)),
    });
  }

  if (request.method === 'PUT' || request.method === 'POST') {
    // The body has been size-gated above: with X-Session it's read once here; the beacon path reuses the pre-read bytes.
    let buf;
    if (preBuf) {
      buf = preBuf;
    } else {
      try {
        buf = await request.arrayBuffer();
      } catch (e) {
        return json({ ok: false, error: '读取请求体失败' }, 400);
      }
      if (buf.byteLength > MAX_BODY) {
        return json({ ok: false, error: '请求体超过 5MB 限制' }, 413);
      }
    }
    let body;
    try {
      body = JSON.parse(new TextDecoder().decode(buf));
    } catch (e) {
      return json({ ok: false, error: '请求体不是合法 JSON' }, 400);
    }
    if (!body || typeof body !== 'object' || !body.data) {
      return json({ ok: false, error: '缺少 data 字段' }, 400);
    }

    /* ⭐ 9/30 optimistic lock: a request with baseTs must be based on "the latest cloud version the client knows about".
       Current ts != baseTs = another device/tab wrote in the meantime -> refuse the whole overwrite,
       let the client merge first and retry. Requests without baseTs (old clients) keep unconditional overwrite for backward compatibility. */
    const hasBase = (body.baseTs != null && body.baseTs !== '' && !isNaN(Number(body.baseTs)));
    const baseTs = hasBase ? Number(body.baseTs) : 0;
    if (hasBase) {
      const cur = await env.SYNC_KV.get(key);
      if (cur) {
        let curTs = 0;
        try { const o = JSON.parse(cur); curTs = (o && o.ts != null && !isNaN(Number(o.ts))) ? Number(o.ts) : 0; } catch (e) {}
        if (curTs !== baseTs) {
          return json({
            ok: false, error: 'conflict', conflict: true,
            ts: curTs,   // The client uses this as the new baseTs (or can pull the cloud copy and merge first)
            updatedAt: Date.now(),
          }, 409);
        }
      }
    }

    // design/62 security backstop: AI keys must never be stored in the cloud.
    // Even if old clients / stale cached pages still upload relayToken, the server strips it here;
    // the next PUT overwrites the whole blob, so the existing key in the cloud gets cleared along with it.
    if (body.data && body.data.settings && typeof body.data.settings === 'object') {
      delete body.data.settings.relayToken;
    }
    const stored = {
      data: body.data,
      ts: Date.now(),
      deviceId: body.deviceId || null,
      updatedAt: new Date().toISOString(),
    };
    try {
      const value = JSON.stringify(stored);
      if (value.length > 25 * 1024 * 1024) {
        return json({ ok: false, error: '单条数据超过 Cloudflare KV 25MB 上限（当前 ' + Math.round(value.length / 1024 / 1024) + 'MB）' }, 413);
      }
      await env.SYNC_KV.put(key, value);
      // meta shadow key: for 200B-level polling probes. Write failure doesn't affect the main flow (recomputed on demand next time).
      try {
        const m = { ts: stored.ts, bytes: value.length, hash: djb2(JSON.stringify(stored.data)) };
        const p = env.SYNC_KV.put(metaKey, JSON.stringify(m));
        if (context && typeof context.waitUntil === 'function') context.waitUntil(p);
        return json({ ok: true, ts: stored.ts, bytes: m.bytes, hash: m.hash });
      } catch (e) {
        return json({ ok: true, ts: stored.ts });
      }
    } catch (e) {
      return json({ ok: false, error: '云端存储暂时写入失败，请稍后再试（本机数据不受影响）' }, 500);
    }
  }

  if (request.method === 'DELETE') {
    await env.SYNC_KV.delete(key);
    try { await env.SYNC_KV.delete(metaKey); } catch (e) {}   // Delete meta along with it; otherwise the leftover would make clients think the cloud still has data
    return json({ ok: true });
  }

  return json({ ok: false, error: 'method not allowed' }, 405);
}
