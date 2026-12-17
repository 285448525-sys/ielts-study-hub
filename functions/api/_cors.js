// Cloudflare Pages Functions shared module (leading underscore → not routed)
// CORS origin whitelist (SEC-01).
//
// Background: auth / sync / analytics / feedback / explain / roles previously all returned `Access-Control-Allow-Origin: *`.
//   Endpoints carrying X-Session with `*` let any third-party page make read/write requests through the user's browser (still needs a token, but one browser barrier less);
//   tracking endpoints with `*` also mean free writes for other sites.
//   ai.js has had the same-origin check since 10/10 (AI_ALLOW_ORIGIN / Origin.host == request host); the same rules are extracted here to share.
//
// Whitelist origins (two sources merged, exact match on full origin):
//   ① default: our main domain + explicitly listed Cloudflare Pages preview domains + local dev ports
//   ② env var ALLOW_ORIGIN (comma-separated concrete domains, e.g. `https://yasihub.com,https://www.yasihub.com`)
//   🔴 ORIGIN-01: no more blanket allowance for arbitrary https://*.pages.dev; any origin not in the two tables above is rejected.
// Extra rules:
//   · Origin host equals request host (including custom domains via CF proxy) → allow (same-origin is always legitimate)
//   · Origin missing (curl / server scripts / some sendBeacon) → no ACAO header returned;
//     these requests aren't subject to CORS anyway; real abuse prevention relies on Cloudflare-side rate limiting, not pretending to block here
//   · Origin not in whitelist → no ACAO (browser rejects), OPTIONS directly 403

const DEFAULT_ORIGINS = [
  'https://yasihub.com',
  'https://www.yasihub.com',
  // Cloudflare Pages preview domains (project names ielts-study-hub / legacy ielts-hub both kept; previews can change anytime)
  'https://ielts-study-hub.pages.dev',
  'https://ielts-hub.pages.dev',
  // Local dev / Playwright probes (_with_server defaults to 8778; wrangler pages dev commonly 8788/8898/8899)
  'http://127.0.0.1:8778',
  'http://127.0.0.1:8788',
  'http://127.0.0.1:8898',
  'http://127.0.0.1:8899',
  'http://localhost:8778',
  'http://localhost:8788',
  'http://localhost:8898',
  'http://localhost:8899',
];
/* Whitelist = DEFAULT_ORIGINS + concrete domains explicitly configured in env.ALLOW_ORIGIN (no wildcards, no fallback). */
function allowedList(env) {
  const list = DEFAULT_ORIGINS.slice();
  const raw = String((env && env.ALLOW_ORIGIN) || '').trim();
  if (raw) raw.split(',').map(s => s.trim()).filter(Boolean).forEach(s => { if (list.indexOf(s) < 0) list.push(s); });
  return list;
}
export function originAllowed(origin, request, env) {
  const o = String(origin || '').trim();
  if (!o) return false;
  if (o === 'null') return false;
  try {
    const u = new URL(o);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  } catch (e) { return false; }

  /* Same-origin: compare the full origin (protocol + host + port), avoiding an http origin on an https site
     being allowed just because the host matches. Local probes, pages.dev direct access, and custom domains still match by their own origin. */
  try {
    const reqOrigin = new URL(request.url).origin.toLowerCase();
    if (reqOrigin && reqOrigin !== 'null' && new URL(o).origin.toLowerCase() === reqOrigin) return true;
  } catch (e) {}

  const list = allowedList(env);
  return list.indexOf(o) >= 0;
}

/* Build the CORS headers returned to the browser.
   opts.methods / opts.headers are passed by each endpoint as needed (default POST, OPTIONS + X-Session). */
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
  /* Origin missing: no ACAO returned (see file header comment). Same-origin requests don't need it anyway. */
  if (opts.expose) h['access-control-expose-headers'] = opts.expose;
  return h;
}

/* Unified handling of OPTIONS preflight: whitelisted Origin → 204 + CORS headers;
   non-whitelisted / no Origin → 204 without ACAO (browser blocks it); explicit Origin requests outside the list get 403 directly. */
export function preflight(request, env, opts) {
  const origin = String((request && request.headers.get('Origin')) || '').trim();
  if (origin && !originAllowed(origin, request, env)) {
    return new Response(null, { status: 403, headers: { 'vary': 'Origin' } });
  }
  return new Response(null, { status: 204, headers: corsHeaders(request, env, opts) });
}