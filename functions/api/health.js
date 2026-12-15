// Cloudflare Pages Function: /api/health —— 给外部可用性探测用的最小健康端点（OBS-01）
//
// 用途：UptimeRobot / 自建探针定时 GET，判断「站还活着 + KV 还能读」。
// 🔴 只回 ok 与 KV 可达性：**不暴露任何内部错误细节、版本、密钥、用户量**。
//    （故障细节走 Cloudflare Workers Logs；这里泄露细节等于给攻击者情报。）
//
// 返回：
//   200 { ok:true, kv:true, ts }      —— 正常
//   503 { ok:false, kv:false, ts }    —— KV 读失败（配额/绑定问题，需要人看）
// 加 ?deep=1 时才做一次「写→读→删」自检（每次消耗 2 次 KV 写，默认关闭，探测别开）。
import { corsHeaders } from './_cors.js';

export async function onRequest(context) {
  const { request, env } = context;
  const ts = Date.now();
  const headers = Object.assign({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  }, corsHeaders(request, env, { methods: 'GET, OPTIONS' }));

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: headers });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ ok: false, error: 'method' }), { status: 405, headers: headers });
  }

  const kv = env && env.SYNC_KV;
  if (!kv) {
    return new Response(JSON.stringify({ ok: false, kv: false, ts: ts, error: 'kv_not_bound' }), { status: 503, headers: headers });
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
    if (kvOk && url.searchParams.get('deep') === '1') {
      const k = 'health:deep:' + ts;
      await kv.put(k, '1', { expirationTtl: 60 });
      deepOk = (await kv.get(k)) === '1';
      try { await kv.delete(k); } catch (e) {}
    }
  } catch (e) { deepOk = false; }

  const ok = kvOk && (deepOk === null || deepOk === true);
  return new Response(JSON.stringify({
    ok: ok,
    kv: kvOk,
    ts: ts,
    ...(deepOk === null ? {} : { write: deepOk }),
  }), { status: ok ? 200 : 503, headers: headers });
}