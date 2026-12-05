/* 漏斗埋点上报：只收白名单事件，服务端按 UTC 日合并成一个 KV 键。
   匿名访客 ID 和 event_id 仅用于去重，不存邮箱、不进 DATA、不写用户学习数据。 */
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'Content-Type',
  'access-control-max-age': '86400'
};
const ALLOW = new Set(['home_view', 'exam_start', 'exam_submit', 'register_success', 'day_return']);

function json(obj, status){
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({ 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' }, CORS)
  });
}
function dayKey(d){
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate());
}
function ttlSeconds(){
  const now = new Date();
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  /* 键的保留期必须覆盖站长面板的读取窗口（admin.js 读近 7 天），留 1 天余量让当天键活过最后一次读取。
     原实现只给「到当天结束 + 1 天」= 24~48 小时，第 3 天起的键已过期，面板后 5 天恒为 0。 */
  return Math.max(3600, Math.ceil((end - now.getTime()) / 1000) + 8 * 86400);
}

export async function onRequest(context){
  const { request, env } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status:204, headers:CORS });
  if (request.method !== 'POST') return json({ ok:false, error:'method' }, 405);
  if (!env || !env.SYNC_KV) return json({ ok:false, error:'no_kv' }, 503);
  let body;
  try{ body = await request.json(); }catch(e){ return json({ ok:false, error:'bad_json' }, 400); }
  const event = String(body.event || '');
  if (!ALLOW.has(event)) return json({ ok:false, error:'bad_event' }, 400);
  const eid = String(body.eid || '').slice(0, 160);
  const visitor = String(body.visitor || '').slice(0, 80);
  const eidEvent = eid.split(':')[1];
  if (!/^[0-9]{8}:[a-z_]+:[A-Za-z0-9-]+$/.test(eid) || eidEvent !== event || !visitor) return json({ ok:false, error:'bad_params' }, 400);
  const day = eid.slice(0, 8);
  const key = 'funnel:' + day;
  const opts = { expirationTtl: ttlSeconds() };
  const raw = await env.SYNC_KV.get(key);
  let stat = {};
  try{ stat = JSON.parse(raw || '{}') || {}; }catch(e){ stat = {}; }
  if (!stat.days) stat.days = {};
  if (!stat.ids) stat.ids = [];
  if (stat.ids.length < 20000 && !stat.ids.includes(eid)) {
    stat.ids.push(eid);
    stat[event] = (parseInt(stat[event], 10) || 0) + 1;
    stat.days[day] = stat.days[day] || {};
    stat.days[day][event] = (parseInt(stat.days[day][event], 10) || 0) + 1;
    await env.SYNC_KV.put(key, JSON.stringify(stat), opts);
  }
  return json({ ok:true });
}
