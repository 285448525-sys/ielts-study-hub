// Cloudflare Pages Function: /audio — same-origin proxy for listening audio (she, 11-26: "third-party source problem in the browser, fix it")
//
// Root cause (measured, not speculation):
//   · Listening audio directly referenced third-party image host static.9fnnn.com as-is (all 347 URLs returned HTTP 200/206, audio/mpeg,
//     correct mp3 magic bytes, CORS `*`, files themselves are not broken); measured in a clean local browser: readyState=4, normal duration, no errors.
//   · Failure only happens when **the user's network can't reach that third-party source** (her: "others' work, yours doesn't").
//   · Total audio size 3.17GB (347 files, avg 9.1MB) — self-hosting in the repo isn't realistic.
// Solution:
//   · The browser now fetches audio from **our own domain** `/audio?u=<third-party path>`; this Function goes back to
//     static.9fnnn.com at the Cloudflare edge and streams it back. The user-to-our-domain link is stable, third-party reachability is covered at the edge,
//     completely eliminating the "direct cross-origin third-party source" single point of failure.
//   · The path goes in query parameter `u` (deliberately not /audio/* with [...path].js — bracketed filenames make CF Pages
//     build fail outright, already hit in testing), pass through Range (media seeking/chunking needs 206), keep
//     Content-Type / Content-Length / Content-Range / Accept-Ranges so audio plays and seeks normally.
//
// Red line: only proxy this one upstream, static.9fnnn.com; `u` must be a pure path, protocol/host injection forbidden (SSRF prevention).
//       Non-2xx from upstream returns 502, left to the frontend's existing error fallback.

const UPSTREAM = 'https://static.9fnnn.com/';

// Response headers allowed to pass through (needed for media playback); all other headers are never passed through, to avoid leaking upstream internals.
const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];

export async function onRequest(context) {
  const { request } = context;
  const u = new URL(request.url).searchParams.get('u');
  if (!u) return new Response('missing audio path', { status: 400 });

  // Accept pure paths only: no protocol, host, backslash, or protocol-relative (prevents SSRF redirecting requests to arbitrary hosts)
  if (u.indexOf('//') >= 0 || u.indexOf(':') >= 0 || u.indexOf('\\') >= 0 || u.indexOf('@') >= 0) {
    return new Response('bad audio path', { status: 400 });
  }
  const target = UPSTREAM + u;

  // Pass through Range (media chunking/seeking); no other request headers, keeping edge origin fetches clean
  const upHeaders = new Headers();
  const range = request.headers.get('range');
  if (range) upHeaders.set('range', range);

  let upstream;
  try {
    // redirect:'manual': u is already locked to a single-host pure path; if upstream redirects to another host, we must never fetch it cross-host on its behalf,
    // otherwise the "only proxy static.9fnnn.com" red line could be bypassed by a 302. All 3xx treated as failure.
    upstream = await fetch(target, { method: 'GET', headers: upHeaders, redirect: 'manual' });
  } catch (e) {
    return new Response('audio upstream unreachable', {
      status: 502,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  }

  if (!upstream.ok) {
    return new Response('audio upstream error ' + upstream.status, {
      status: 502,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  }

  const out = new Headers();
  for (const h of PASS_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  // Audio files are immutable files named by unique ID: long edge cache, fetched once from origin then shared site-wide, saving Function invocations.
  // No CORS: in-site <audio> is a same-origin request and doesn't need ACAO; a wildcard header would give third-party sites free bandwidth.
  out.set('cache-control', 'public, max-age=86400');

  // Stream back (preserve upstream status: 200 full / 206 partial)
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
