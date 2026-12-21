// Cloudflare Pages Function: /api/sync
// 按「登录账号」读写 KV（SYNC_KV）。
//   ⭐ 10/21 起账号 = 邮箱 + 密码（/api/auth：email_register/login/change/email_reset/logout），
//   本接口凭 session token（X-Session 头；关页 sendBeacon 兜底走 POST body.token）读写数据——
//   「手机号即凭证」的旧通道（X-Sync-Key / ?code=）已彻底下线，那正是本次改造要还的账。
//   相同账号 = 同一份云端数据（多设备共享）。
//
// 前端约定：
//   GET    /api/sync  (X-Session: <token>) -> 返回 { data, ts, updatedAt } 或 404 / 401
//   PUT    /api/sync  (X-Session: <token>) body { data, ts, deviceId } -> { ok:true, ts }
//   DELETE /api/sync  (X-Session: <token>) -> { ok:true }
//
// ⭐ 9/30 v2：乐观锁 + 影子 meta（修「同步经常不同步 / 被覆盖」）
//   1) PUT 可携带 baseTs（= 客户端最后一次看到的云端 ts）。
//      云端现存 ts 与之不符 -> 409 { ok:false, error:'conflict', ts:<服务端当前ts> }，
//      服务端**拒绝覆盖**。客户端收到 409 后自行拉取云端 -> 合并 -> 带新 baseTs 重试。
//      旧客户端不带 baseTs：维持原「无条件覆盖」语义，向后兼容（不做破坏性变更）。
//      根因回顾：此前 PUT 完全无版本校验，任何一端都能无条件整份覆盖云端，
//      两台设备各自 push 自己的快照 = 互相抹掉对方进度（她实测到的数据回滚/丢，不是配额问题）。
//   2) meta 影子键 meta:<ns>，只存 { ts, bytes, hash }（约 200B）。
//      （ns = 账号命名空间：10/21 起只有邮箱 e:<email> 一种；老手机号/用户名键名只读保留）
//      GET ?meta=1 时先读它做「云端有没有变」的轻量探测 —— 没变就完全不下载 1.7MB 全量，
//      流量与 CPU 降两个数量级（轮询因此可以加密到 12s 而不增加负担）。
//      meta 缺失（本次部署前写入的老数据）时按需从主键算出来并懒写回，自愈。
//
// CORS：前端用自定义请求头 X-Session，浏览器会先发 OPTIONS 预检。本函数显式处理
//       OPTIONS 并回完整的 CORS 响应头（Allow-Methods / Allow-Headers），否则预检失败
//       浏览器会报 "Failed to fetch"，真实请求根本不会发出。
//
// 部署：先建 KV 命名空间 + 在 wrangler.toml 绑定 SYNC_KV，再 `wrangler pages deploy .`

import { readSession } from './auth.js';
import { corsHeaders, preflight } from './_cors.js';

const CORS_OPTS = { methods: 'GET, PUT, POST, DELETE, OPTIONS' };

/* 每个请求绑定一次 request/env，返回本请求专用的 json()。
   响应头统一走 _cors.js 的 Origin 白名单（SEC-01），不再回 '*'。 */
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

/* djb2 字符串哈希 —— 必须与前端 js/common.js 的 hashData() 逐位一致，
   否则「云端内容是否变化」的探测会永远失配（退化为每次全量下载——不省钱但功能仍正确）。
   两边都用 <<5 触发 ToInt32，溢出行为完全一致。 */
function djb2(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h) + s.charCodeAt(i);
  return String(h);
}

/* 从完整 blob 字符串里抽出 { ts, bytes, hash } 做 meta 影子键的小体积内容 */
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

/* 🔴 10/5 17:10 修正（16:45 版误诊为 CPU）：debug 实测 err = "KV put() limit exceeded for the day."
   —— 她截图里 `PUT /api/sync 500` 的真凶 = **KV 每日写入配额耗尽**（我当天探针写爆的，
   与 14:46 那次「云同步挂掉」是同一个配额的第二次烧穿）。
   配额北京时间早 8 点重置，代码无法绕过；能做的是把错误说成人话 + 保证本机数据不动。 */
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

  // 预检请求：直接回 204 + CORS 头（白名单外显式越权 → 403），不进入业务逻辑
  if (request.method === 'OPTIONS') {
    return preflight(request, env, CORS_OPTS);
  }

  const url = new URL(request.url);

  // KV 未绑定：给出明确提示而非抛错（避免浏览器收到无 CORS 头的 500 → Failed to fetch）
  if (!env || !env.SYNC_KV) {
    return json({ ok: false, error: '云端存储未启用（请在 Cloudflare Pages 设置里绑定 SYNC_KV 命名空间）' }, 503);
  }
  /* 关页 sendBeacon 无法带自定义头：只有「头部无 session 且本次是 POST」才需要读 body 取 token。
     先做体积闸再解析，避免匿名超大 body 在鉴权前被完整 JSON.parse；
     有 X-Session 的正常请求完全不预读，body 只由后面的写盘路径读一次。 */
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
    } catch (e) { /* 非法 JSON 留给下面的统一校验返回 400 */ }
  }

  // ⭐ 10/1 鉴权：X-Session 头优先，关页 sendBeacon 才用 body.token；统一查 session → 解出账号。
  //    无 token / token 过期 / 非法 → 401，前端据此提示重新登录（本机数据绝不动）。
  const sess = await readSession(env.SYNC_KV, request, beaconBody, false);
  let acct = sess ? sess.acct : '';
  if (!acct) {
    return json({ ok: false, error: 'unauthorized', msg: '登录已过期，请重新登录' }, 401);
  }

  const ns = acct.indexOf('@') >= 0 ? 'e:' + acct : acct;
  const key = 'sync:' + ns;
  const metaKey = 'meta:' + ns;

  if (request.method === 'GET') {
    // ⭐ 9/30：轻量探测。只回 {ts,bytes,hash}（约 200B），云端没变就不必搬运整份 1.7MB。
    if (url.searchParams.get('meta') === '1') {
      let mRaw = null;
      try { mRaw = await env.SYNC_KV.get(metaKey); } catch (e) {}
      if (mRaw) {
        try { return json(JSON.parse(mRaw)); } catch (e) { /* meta 损坏：落到下面重算 */ }
      }
      const raw = await env.SYNC_KV.get(key);
      if (!raw) return json({ ok: false, error: 'no data' }, 404);
      const m = metaFromRaw(raw);
      // 老数据（本次部署前写入的）没有 meta：顺手补写，下次起就是纯 200B 探测（自愈）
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
    // body 已由上面的体积闸校验：有 X-Session 时在这里读一次，beacon 路径复用预读的字节。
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

    /* ⭐ 9/30 乐观锁：带 baseTs 的请求必须建立在「客户端已知的最新云端版本」之上。
       现存 ts 与 baseTs 不符 = 期间有别的设备/标签页写过 -> 拒绝整份覆盖，
       让客户端先合并再重试。不带 baseTs（老客户端）维持无条件覆盖，向后兼容。 */
    const hasBase = (body.baseTs != null && body.baseTs !== '' && !isNaN(Number(body.baseTs)));
    const baseTs = hasBase ? Number(body.baseTs) : 0;
    if (hasBase) {
      /* 2026-12-22 性能修复：优先从 meta 影子键（~200B）读 ts，不再整份读取/JSON.parse 3MB 云端数据；
         meta 缺失时再回退读主键（老数据兼容）。大账号 3MB 时旧写法会把 Workers CPU 打满报 1102。 */
      let curTs = 0;
      try {
        const mRaw = await env.SYNC_KV.get(metaKey);
        if (mRaw) { const m = JSON.parse(mRaw); curTs = (m && m.ts != null && !isNaN(Number(m.ts))) ? Number(m.ts) : 0; }
      } catch (e) {}
      if (!curTs) {
        const cur = await env.SYNC_KV.get(key);
        if (cur) {
          try { const o = JSON.parse(cur); curTs = (o && o.ts != null && !isNaN(Number(o.ts))) ? Number(o.ts) : 0; } catch (e) {}
        }
      }
      if (curTs && curTs !== baseTs) {
        return json({
          ok: false, error: 'conflict', conflict: true,
          ts: curTs,   // 客户端拿它当新的 baseTs（也可先拉云merge）
          updatedAt: Date.now(),
        }, 409);
      }
    }

    // design/62 安全兜底：AI Key 严禁落云端。
    // 即使老客户端 / 旧缓存页面仍带 relayToken 上传，服务端也在此剥离；
    // 下一次 PUT 会整体覆盖，云端存量 Key 随之被清掉。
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
      // meta 影子键：给轮询做 200B 级探测用。写入失败不影响主流程（下次按需重算）。
      try {
        // 2026-12-22：客户端已带 dataHash 时直接复用，避免服务端再 JSON.stringify(3MB)+逐字符 djb2 超 CPU
        const metaHash = (typeof body.dataHash === 'string' && body.dataHash) ? body.dataHash : djb2(JSON.stringify(stored.data));
        const m = { ts: stored.ts, bytes: value.length, hash: metaHash };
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
    try { await env.SYNC_KV.delete(metaKey); } catch (e) {}   // meta 跟着删，否则残留会让客户端以为云端还有数据
    return json({ ok: true });
  }

  return json({ ok: false, error: 'method not allowed' }, 405);
}
