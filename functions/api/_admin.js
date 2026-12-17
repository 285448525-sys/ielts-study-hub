// Cloudflare Pages Functions shared module (leading underscore → not routed)
// Admin authentication (PAY-01 order management reuses the same rules as admin.js).
//
// Rules are exactly the same as functions/api/admin.js; do not invent another set:
//   ① logged in and role:<acct> === 'root'  → system admin (site owner)
//   ② otherwise has X-Admin-Key equal to env.ADMIN_KEY → admin
// ① is preferred because the site owner doesn't carry ADMIN_KEY on their phone.
import { readSession } from './auth.js';

function secretEqual(a, b) {
  const aa = String(a || '');
  const bb = String(b || '');
  if (!aa || !bb || aa.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa.charCodeAt(i) ^ bb.charCodeAt(i);
  return diff === 0;
}

/* Returns { ok:true, via:'root'|'key', acct } or { ok:false, status, error, msg } */
export async function checkAdmin(request, env) {
  const kv = env && env.SYNC_KV;
  let sess = null;
  if (kv) {
    try { sess = await readSession(kv, request, null, false); } catch (e) { sess = null; }
  }
  if (sess) {
    let role = '';
    try { role = (await kv.get('role:' + sess.acct)) || ''; } catch (e) {}
    if (role === 'root') return { ok: true, via: 'root', acct: sess.acct };
  }
  if (!env || !env.ADMIN_KEY) {
    return { ok: false, status: sess ? 403 : 503, error: sess ? 'forbidden' : 'no_admin_key',
      msg: sess ? '当前账号没有站长权限' : '未配置 ADMIN_KEY 环境变量（Cloudflare 后台 → Settings → Environment variables）' };
  }
  const key = String(request.headers.get('X-Admin-Key') || '');
  if (!key || !secretEqual(key, env.ADMIN_KEY)) {
    return { ok: false, status: sess ? 403 : 401, error: 'forbidden',
      msg: sess ? '当前账号没有站长权限' : '请登录站长账号，或使用找回权限' };
  }
  return { ok: true, via: 'key', acct: sess ? sess.acct : '' };
}