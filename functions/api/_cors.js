// Cloudflare Pages Functions 共享模块（下划线开头 → 不参与路由）
// CORS 来源白名单（SEC-01）。
//
// 背景：auth / sync / analytics / feedback / explain / roles 原先一律回 `Access-Control-Allow-Origin: *`。
//   带 X-Session 的接口用 `*` 会让任何第三方页面都能借用户浏览器发起读写（仍需 token，但少了一道浏览器闸）；
//   埋点接口用 `*` 也等于给别站开了免费写入。
//   ai.js 10/10 已有同源判定（AI_ALLOW_ORIGIN / Origin.host == 请求 host），这里把同一套口径抽出来共用。
//
// 白名单来源（按优先级）：
//   ① 环境变量 ALLOW_ORIGIN（逗号分隔，如 `https://yasihub.com,https://www.yasihub.com`）
//   ② 默认：本站主域名 + Cloudflare Pages 预览域 + 本地开发端口
// 额外规则：
//   · Origin 的 host 与请求 host 相同（含自定义域走 CF 代理）→ 放行（同源永远合法）
//   · Origin 缺失（curl / 服务端脚本 / 部分 sendBeacon）→ 不回 ACAO 头；
//     这类请求本来就不受 CORS 约束，真正的防刷靠 Cloudflare 侧限流，不在这里假装能挡
//   · Origin 不在白名单 → 不回 ACAO（浏览器拒绝），OPTIONS 直接 403

const DEFAULT_ORIGINS = [
  'https://yasihub.com',
  'https://www.yasihub.com',
  // Cloudflare Pages 预览域（项目名 ielts-study-hub / 历史 ielts-hub 都留着，预览随时可能换）
  'https://ielts-study-hub.pages.dev',
  'https://ielts-hub.pages.dev',
  // 本地开发 / Playwright 探针（_with_server 默认 8778；wrangler pages dev 常见 8788/8898/8899）
  'http://127.0.0.1:8778',
  'http://127.0.0.1:8788',
  'http://127.0.0.1:8898',
  'http://127.0.0.1:8899',
  'http://localhost:8778',
  'http://localhost:8788',
  'http://localhost:8898',
  'http://localhost:8899',
];

/* 允许的 *.pages.dev 预览（Cloudflare 每个预览部署一个随机子域） */
function isPagesPreview(origin) {
  try {
    const u = new URL(origin);
    return u.protocol === 'https:' && /\.pages\.dev$/i.test(u.hostname);
  } catch (e) { return false; }
}

function allowedList(env) {
  const raw = String((env && env.ALLOW_ORIGIN) || '').trim();
  if (!raw) return DEFAULT_ORIGINS.slice();
  const list = raw.split(',').map(s => s.trim()).filter(Boolean);
  return list.length ? list : DEFAULT_ORIGINS.slice();
}

/* 判定某个 Origin 是否放行。返回 true/false。 */
export function originAllowed(origin, request, env) {
  const o = String(origin || '').trim();
  if (!o) return false;
  if (o === 'null') return false;
  try {
    const u = new URL(o);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  } catch (e) { return false; }

  /* 同源：Origin 的 host 与请求 host 一致 → 永远放行（本地探针、pages.dev 直连、自定义域都覆盖） */
  try {
    const reqHost = String((request && request.headers.get('host')) || '').toLowerCase();
    if (reqHost && new URL(o).host.toLowerCase() === reqHost) return true;
  } catch (e) {}

  const list = allowedList(env);
  for (let i = 0; i < list.length; i++) {
    if (list[i] === o) return true;
    /* 允许配置 `https://*.example.com` 这样的通配（只支持最左一段通配，避免误判） */
    if (list[i].indexOf('*.') > 0) {
      const base = list[i].slice(list[i].indexOf('*.') + 2);
      try {
        const u = new URL(o);
        if (u.hostname === base || u.hostname.endsWith('.' + base)) return true;
      } catch (e) {}
    }
  }
  return isPagesPreview(o);
}

/* 生成回给浏览器的 CORS 头。
   opts.methods / opts.headers 由各接口按自己需要传（默认 POST, OPTIONS + X-Session）。 */
export function corsHeaders(request, env, opts) {
  opts = opts || {};
  const origin = String((request && request.headers.get('Origin')) || '').trim();
  const h = {
    'access-control-allow-methods': opts.methods || 'POST, OPTIONS',
    'access-control-allow-headers': opts.headers || 'Content-Type, X-Session',
    'access-control-max-age': '86400',
    'vary': 'Origin',
  };
  if (origin && originAllowed(origin, request, env)) {
    h['access-control-allow-origin'] = origin;
  }
  /* Origin 缺失：不回 ACAO（见文件头注释）。同源请求本来就不需要它。 */
  if (opts.expose) h['access-control-expose-headers'] = opts.expose;
  return h;
}

/* OPTIONS 预检的统一处理：白名单内的 Origin → 204 + CORS 头；
   白名单外 / 无 Origin → 204 但不带 ACAO（浏览器会拦），显式带 Origin 的越权请求直接 403。 */
export function preflight(request, env, opts) {
  const origin = String((request && request.headers.get('Origin')) || '').trim();
  if (origin && !originAllowed(origin, request, env)) {
    return new Response(null, { status: 403, headers: { 'vary': 'Origin' } });
  }
  return new Response(null, { status: 204, headers: corsHeaders(request, env, opts) });
}