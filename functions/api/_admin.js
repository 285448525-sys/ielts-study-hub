// Cloudflare Pages Functions 共享模块（下划线开头 → 不参与路由）
// 管理员鉴权（PAY-01 订单管理复用 admin.js 同一套口径）。
//
// 口径与 functions/api/admin.js 完全一致，不许另造：
//   ① 登录态且 role:<acct> === 'root'  → 系统管理员（站长）
//   ② 否则带 X-Admin-Key 且等于 env.ADMIN_KEY → 管理员
// 选 ① 优先是因为站长本人在手机上不随身带 ADMIN_KEY。
import { readSession } from './auth.js';

function secretEqual(a, b) {
  const aa = String(a || '');
  const bb = String(b || '');
  if (!aa || !bb || aa.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa.charCodeAt(i) ^ bb.charCodeAt(i);
  return diff === 0;
}

/* 返回 { ok:true, via:'root'|'key', acct } 或 { ok:false, status, error, msg } */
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