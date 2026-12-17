// Cloudflare Pages Function: /api/health — minimal health endpoint for external availability probes (OBS-01)
//
// Purpose: UptimeRobot / self-hosted probes periodically GET it to check "the site is alive + KV is still readable".
// 🔴 Returns only ok and KV reachability: **never exposes any internal error details, versions, keys, or user counts**.
//    (failure details go to Cloudflare Workers Logs; leaking details here gives attackers intelligence.)
//
// Returns:
//   200 { ok:true, kv:true, ts }      — normal
//   503 { ok:false, kv:false, ts }    — KV read failed (quota/binding issue, needs human attention)
// Adding ?deep=1 runs a "write→read→delete" self-check (costs 2 KV writes each time; off by default, don't enable it in probes).
// 🔴 KV-02: the deep write self-check is completely disabled in production; allowed only when non-production + env.HEALTH_KEY matches X-Health-Key,
//   otherwise returns 403 (read-only probes still work), preventing anonymous requests from exhausting the free KV's 1000 writes/day.
//   Production detection: the request has CF-RAY (CF Pages production environment), or env.ENVIRONMENT / env.CF_ENV / env.NODE_ENV contains production/prod.
import { corsHeaders } from './_cors.js';

export async function onRequest(context) {
  const { request, env } = context;
  const ts = Date.now();
  /* CF Workers/Pages production always includes CF-RAY; local wrangler dev doesn't have this header.
     It's a reliable production signal, disabling production deep writes even when ENVIRONMENT isn't explicitly set in env. */
  const isProd = !!(context && context.request && context.request.headers.get('CF-RAY'))
    || /(^|[^a-z])(production|prod)([^a-z]|$)/.test(
      [env && env.ENVIRONMENT, env && env.CF_ENV, env && env.NODE_ENV].filter(Boolean).join(' ').toLowerCase());
  const jsonHeaders = Object.assign({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  }, (() => { try { return corsHeaders(request, env, { methods: 'GET, OPTIONS' }); } catch (e) { return {}; } })());

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: jsonHeaders });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ ok: false, error: 'method' }), { status: 405, headers: jsonHeaders });
  }

  const kv = env && env.SYNC_KV;
  if (!kv) {
    return new Response(JSON.stringify({ ok: false, kv: false, ts: ts, error: 'kv_not_bound' }), { status: 503, headers: jsonHeaders });
  }

  let kvOk = false;
  try {
    /* Read a key that almost certainly doesn't exist: returning null proves KV is usable (no write quota consumed) */
    await kv.get('health:probe');
    kvOk = true;
  } catch (e) {
    kvOk = false;
  }

  let deepOk = null;
  try {
    const url = new URL(request.url);
    if (url.searchParams.get('deep') === '1') {
      const keyCfg = String((env && env.HEALTH_KEY) || '');
      const keyGot = String(request.headers.get('X-Health-Key') || '');
      /* 🔴 KV-02: production always rejects deep; non-production must also provide the correct HEALTH_KEY, otherwise 403.
         Outside this path only the read-only kv.get above runs; anonymous probes never trigger a KV write. */
      if (isProd || !keyCfg || keyGot !== keyCfg) {
        return new Response(JSON.stringify({ ok:false, error:'forbidden' }), {
          status:403, headers: jsonHeaders
        });
      }
      if (kvOk) {
        const k = 'health:deep:' + ts;
        await kv.put(k, '1', { expirationTtl: 60 });
        deepOk = (await kv.get(k)) === '1';
        try { await kv.delete(k); } catch (e) {}
      }
    }
  } catch (e) { deepOk = false; }

  const ok = kvOk && (deepOk === null || deepOk === true);
  return new Response(JSON.stringify({
    ok: ok,
    kv: kvOk,
    ts: ts,
    ...(deepOk === null ? {} : { write: deepOk }),
  }), { status: ok ? 200 : 503, headers: jsonHeaders });
}