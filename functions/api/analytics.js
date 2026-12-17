/* Funnel event reporting: only whitelisted events are accepted, and the server merges them into one KV key per UTC day.
   Anonymous visitor IDs and event_id are used only for deduplication; no email is stored, nothing enters DATA, and no user learning data is written. */
import { corsHeaders, preflight } from './_cors.js';

const CORS_OPTS = { headers: 'Content-Type' };
const ALLOW = new Set([
  'home_view', 'exam_start', 'exam_submit', 'register_success', 'day_return',
  /* ANA-01: new events for the payment funnel and login funnel (the server-side whitelist is the sole admission criterion) */
  'pricing_view', 'pay_click', 'register_start', 'login_success',
]);
const MAX_BATCH = 10;   // Per-batch cap for a single report (ANA-01)
const EID_RE = /^[0-9]{8}:[a-z_]+:[A-Za-z0-9-]+$/;

/* Single-event validation: valid → { event, eid, visitor, day }; invalid → null (skipped in a batch, without failing the whole batch).
   visitor may be supplied per item or shared across the batch via body.visitor. Rules are exactly the same as for single-item reporting. */
function normalizeItem(it, fallbackVisitor) {
  if (!it || typeof it !== 'object') return null;
  const event = String(it.event || '');
  if (!ALLOW.has(event)) return null;
  const eid = String(it.eid || '').slice(0, 160);
  const visitor = String(it.visitor || fallbackVisitor || '').slice(0, 80);
  const eidEvent = eid.split(':')[1];
  if (!EID_RE.test(eid) || eidEvent !== event || !visitor) return null;
  const day = eid.slice(0, 8);
  if (day !== dayKey(new Date())) return null;   // Same policy as the batch branch: do not accept forged or historical day keys
  return { event: event, eid: eid, visitor: visitor, day: day };
}
function dayKey(d){
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate());
}
function ttlSeconds(){
  const now = new Date();
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  /* The key's retention must cover the site owner's panel read window (admin.js reads the last 7 days), with 1 extra day so today's key survives the final read.
     The original implementation only gave "until end of day + 1 day" = 24~48 hours, so keys from day 3 onward had already expired and the panel showed 0 for the last 5 days. */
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
  /* ANA-04: lightweight fallback — even on KV or parse errors, return JSON so Cloudflare does not emit an HTML stack trace. */
  try {
    if (request.method === 'OPTIONS') return preflight(request, env, CORS_OPTS);
    if (request.method !== 'POST') return json({ ok:false, error:'method' }, 405);
    if (!env || !env.SYNC_KV) return json({ ok:false, error:'no_kv' }, 503);
    let body;
    try{ body = await request.json(); }catch(e){ return json({ ok:false, error:'bad_json' }, 400); }
    if (!body || typeof body !== 'object') return json({ ok:false, error:'bad_json' }, 400);

    const opts = { expirationTtl: ttlSeconds() };

    /* ── Batch reporting (ANA-01): body.events = [...up to 10 items] ──────────────
       Reuse single-item validation and deduplication for each item; invalid items are skipped without failing the batch.
       Each day key is read once and written once after the whole batch is accumulated (if the batch spans days, each day key is read/written once). */
    if (Array.isArray(body.events)) {
      const events = body.events;
      if (events.length > MAX_BATCH) return json({ ok:false, error:'too_many' }, 400);
      const fallbackVisitor = String(body.visitor || '').slice(0, 80);
      const groups = new Map();
      let accepted = 0, skipped = 0;
      for (const it of events) {
        const v = normalizeItem(it, fallbackVisitor);
        if (!v) { skipped++; continue; }
        /* ANA-02: batch reporting accepts only today's UTC day key (tolerance 0). Anonymously constructed historical day keys would create a KV key for every past day,
           amplifying write quota and polluting the dashboard; the single-item compatibility path uses the same gate (normalizeItem plus explicit validation). */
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
        /* ANA-03: in historical KV, ids may be a string or an object; calling .length/.includes directly would 500 — guard it into an array. */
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

    /* ── Single-item reporting (legacy call compatibility): failure semantics unchanged (bad_event / bad_params) ── */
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
