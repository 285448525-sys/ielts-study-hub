// Cloudflare Pages Function: /api/health —— 给外部可用性探测用的最小健康端点（OBS-01）
//
// 用途：UptimeRobot / 自建探针定时 GET，判断「站还活着 + KV 还能读」。
// 🔴 只回 ok 与 KV 可达性：**不暴露任何内部错误细节、版本、密钥、用户量**。
//    （故障细节走 Cloudflare Workers Logs；这里泄露细节等于给攻击者情报。）
//
// 返回：
//   200 { ok:true, kv:true, ts }      —— 正常
//   503 { ok:false, kv:false, ts }    —— KV 读失败（配额/绑定问题，需要人看）
// 加 ?deep=1 做一次「写→读→删」自检（每次消耗 2 次 KV 写，默认关闭，探测别开）。
// 🔴 KV-02：生产环境彻底禁用 deep 写自检；仅非生产 + env.HEALTH_KEY 匹配 X-Health-Key 才允许，
//   否则返回 403（仅只读探测仍可用），避免匿名请求打爆免费 KV 的 1000 写/天。
//   生产判定：请求带 CF-RAY（CF Pages 正式环境），或 env.ENVIRONMENT / env.CF_ENV / env.NODE_ENV 含 production/prod。
import { corsHeaders } from './_cors.js';

export async function onRequest(context) {
  const { request, env } = context;
  const ts = Date.now();
  /* CF Workers/Pages 正式环境固定带 CF-RAY；本地 wrangler dev 无此头。
     它是生产判定的可靠信号，env 里没显式设 ENVIRONMENT 时也能禁用生产 deep 写。 */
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
    /* 读一个几乎必然不存在的键：能返回 null 就说明 KV 可用（不消耗写配额） */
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
      /* 🔴 KV-02：生产环境一律拒绝 deep；非生产也必须提供正确的 HEALTH_KEY，否则 403。
         这条路径之外只有上面的只读 kv.get，匿名探测永远不会触发 KV 写。 */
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