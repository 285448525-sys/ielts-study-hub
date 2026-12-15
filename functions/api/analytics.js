/* 漏斗埋点上报：只收白名单事件，服务端按 UTC 日合并成一个 KV 键。
   匿名访客 ID 和 event_id 仅用于去重，不存邮箱、不进 DATA、不写用户学习数据。 */
import { corsHeaders, preflight } from './_cors.js';

const CORS_OPTS = { headers: 'Content-Type' };
const ALLOW = new Set([
  'home_view', 'exam_start', 'exam_submit', 'register_success', 'day_return',
  /* ANA-01：付费漏斗与登录漏斗新增事件（服务端白名单是唯一准入判据） */
  'pricing_view', 'pay_click', 'register_start', 'login_success',
]);
const MAX_BATCH = 10;   // 批量上报单次上限（ANA-01）
const EID_RE = /^[0-9]{8}:[a-z_]+:[A-Za-z0-9-]+$/;

/* 单条事件校验：合法 → { event, eid, visitor, day }；非法 → null（批量里跳过，不连累整批）。
   visitor 允许逐条给，也允许整批共用 body.visitor。规则与单条上报完全一致。 */
function normalizeItem(it, fallbackVisitor) {
  if (!it || typeof it !== 'object') return null;
  const event = String(it.event || '');
  if (!ALLOW.has(event)) return null;
  const eid = String(it.eid || '').slice(0, 160);
  const visitor = String(it.visitor || fallbackVisitor || '').slice(0, 80);
  const eidEvent = eid.split(':')[1];
  if (!EID_RE.test(eid) || eidEvent !== event || !visitor) return null;
  const day = eid.slice(0, 8);
  if (day !== dayKey(new Date())) return null;   // 与批量分支同口径：不接受伪造/历史日键
  return { event: event, eid: eid, visitor: visitor, day: day };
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
  const json = (obj, status) => {
    let cors = {};
    try{ cors = corsHeaders(request, env, CORS_OPTS); }catch(e){}
    return new Response(JSON.stringify(obj), {
      status: status || 200,
      headers: Object.assign({ 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' }, cors)
    });
  };
  /* ANA-04：轻量兜底——KV 异常/解析异常也返回 JSON，Cloudflare 不会吐 HTML 栈。 */
  try {
    if (request.method === 'OPTIONS') return preflight(request, env, CORS_OPTS);
    if (request.method !== 'POST') return json({ ok:false, error:'method' }, 405);
    if (!env || !env.SYNC_KV) return json({ ok:false, error:'no_kv' }, 503);
    let body;
    try{ body = await request.json(); }catch(e){ return json({ ok:false, error:'bad_json' }, 400); }
    if (!body || typeof body !== 'object') return json({ ok:false, error:'bad_json' }, 400);

    const opts = { expirationTtl: ttlSeconds() };

    /* ── 批量上报（ANA-01）：body.events = [...最多 10 条] ──────────────
       逐条复用单条的校验与去重；非法条目跳过不连累整批。
       同一天键只读一次，整批累计完只写一次（跨天则每个天键各读/写一次）。 */
    if (Array.isArray(body.events)) {
      const events = body.events;
      if (events.length > MAX_BATCH) return json({ ok:false, error:'too_many' }, 400);
      const fallbackVisitor = String(body.visitor || '').slice(0, 80);
      const groups = new Map();
      let accepted = 0, skipped = 0;
      for (const it of events) {
        const v = normalizeItem(it, fallbackVisitor);
        if (!v) { skipped++; continue; }
        /* ANA-02：批量只接受当天 UTC 日键（容差 0）。匿名构造的历史日键会为过去每天新建 KV 键，
           放大写配额并污染看板；单条兼容路径也用同一把闸（normalizeItem 与显式校验）。 */
        if (v.day !== dayKey(new Date())) { skipped++; continue; }
        accepted++;
        let g = groups.get(v.day);
        if (!g) { g = { items: [] }; groups.set(v.day, g); }
        g.items.push(v);
      }
      for (const [day, g] of groups) {
        const key = 'funnel:' + day;
        const raw = await env.SYNC_KV.get(key);
        let stat = {};
        try{ stat = JSON.parse(raw || '{}') || {}; }catch(e){ stat = {}; }
        if (!stat.days || typeof stat.days !== 'object' || Array.isArray(stat.days)) stat.days = {};
        /* ANA-03：历史 KV 里 ids 可能是字符串/对象，直接 .length/.includes 会 500；守卫成数组。 */
        if (!Array.isArray(stat.ids)) stat.ids = [];
        let changed = false;
        for (const v of g.items) {
          if (stat.ids.length >= 20000 || stat.ids.includes(v.eid)) continue;
          stat.ids.push(v.eid);
          stat[v.event] = (parseInt(stat[v.event], 10) || 0) + 1;
          if (!stat.days[day] || typeof stat.days[day] !== 'object' || Array.isArray(stat.days[day])) stat.days[day] = {};
          stat.days[day][v.event] = (parseInt(stat.days[day][v.event], 10) || 0) + 1;
          changed = true;
        }
        if (changed) await env.SYNC_KV.put(key, JSON.stringify(stat), opts);
      }
      return json({ ok:true, accepted: accepted, skipped: skipped });
    }

    /* ── 单条上报（兼容旧调用）：失败语义保持不变（bad_event / bad_params） ── */
    const event = String(body.event || '');
    if (!ALLOW.has(event)) return json({ ok:false, error:'bad_event' }, 400);
    const eid = String(body.eid || '').slice(0, 160);
    const visitor = String(body.visitor || '').slice(0, 80);
    const eidEvent = eid.split(':')[1];
    if (!EID_RE.test(eid) || eidEvent !== event || !visitor) return json({ ok:false, error:'bad_params' }, 400);
    const day = eid.slice(0, 8);
    if (day !== dayKey(new Date())) return json({ ok:false, error:'bad_day' }, 400);
    const key = 'funnel:' + day;
    const raw = await env.SYNC_KV.get(key);
    let stat = {};
    try{ stat = JSON.parse(raw || '{}') || {}; }catch(e){ stat = {}; }
    if (!stat.days || typeof stat.days !== 'object' || Array.isArray(stat.days)) stat.days = {};
    if (!Array.isArray(stat.ids)) stat.ids = [];
    if (stat.ids.length < 20000 && !stat.ids.includes(eid)) {
      stat.ids.push(eid);
      stat[event] = (parseInt(stat[event], 10) || 0) + 1;
      if (!stat.days[day] || typeof stat.days[day] !== 'object' || Array.isArray(stat.days[day])) stat.days[day] = {};
      stat.days[day][event] = (parseInt(stat.days[day][event], 10) || 0) + 1;
      await env.SYNC_KV.put(key, JSON.stringify(stat), opts);
    }
    return json({ ok:true });
  } catch (e) {
    return json({ ok:false, error:'internal' }, 500);
  }
}
