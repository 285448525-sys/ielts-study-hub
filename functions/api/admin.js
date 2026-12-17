// Cloudflare Pages Function: /api/admin — backend for the site owner's admin panel (her 10/1 request: manage the site without entering the CF dashboard)
// Page entry = admin.html (noindex, excluded from site navigation, excluded from SW precache).
//
// Security model: a logged-in root enters directly with X-Session; initial authorization / permission recovery can still use X-Admin-Key.
// Both identities are verified item by item on the server; any read exception is denied access. The panel is completely independent of the study site (admin.html does not load common.js).
//
// Capabilities (the "see all users' data" she explicitly named + the first piece of monetization infrastructure):
//   overview       Fetch everything at once: user list (account + registration time), invite-code list (code/usage limit/times used),
//                  AI usage in three dimensions (today aiqa: / this week aiqwv: / this month aiqmv:, including site-wide totals and per-account breakdowns),
//                  active session count, membership list, feedback list
//                  ⚠️ 10/5 P1: week/month dimensions rely on new long-TTL aggregate keys written on the ai.js side: aiqwv: / aiqmv:
//                     (TTL 400 days, calendar-month/ISO-week UTC convention, same source as the quota gate).
//   invite_mint    Generate an invite code (random 8 characters or custom 4-16 alphanumeric characters; max = number of uses)
//   invite_revoke  Revoke an invite code (delete the inv:<code> key directly; already registered accounts are unaffected)
//   vip_grant      Grant membership to an account (authorized by her on the evening of 10/1 to build the framework first): KV key vip:<acct> = { type, expire, grantedAt, note },
//                  renewal = max(current expire, now) + days extension; only registered accounts may be granted (to prevent accidentally opening membership for the wrong account)
//   vip_revoke     Revoke membership (delete the vip:<acct> key)
//   fb_list        Feedback list (added 10/2): metadata only (text/page/environment/read state/image count), **never the image body**
//   fb_get         Single detail (including image base64; admin.html front end assembles a data URL to display the full image)
//   fb_read        Mark as read/unread { id, read }
//   fb_del         Delete one entry (including its image body, unrecoverable → the front end must confirm)
//   ⭐ 10/21 three-tier roles (the mentor required three levels: ordinary user / administrator / system administrator; a higher level can assign and cancel lower levels):
//   role_set       Set/cancel "administrator (institution teacher)" or "system administrator" by email: KV role:<email> = 'teacher' | 'root',
//                  passing an empty role = delete that key (cancel). **Roles are stored server-side only, never in DATA** (the entire DATA blob is in the cloud and can be modified by users).
//   bind_set       Maintain the student list bound to an administrator: KV bind:<email> = ["a@x.com", ...] (whole-list overwrite, empty array = clear).
//                  ⚠️ KV write volume: these two writes happen only once each when the site owner clicks the button (+1 audit entry); no polling, no cache-refresh writes.
// Not doing (risk control, revisit only if truly needed): modifying/deleting user data, kicking sessions.
//
// ⚠️ Membership-state security policy: vip:<acct> is stored only in server-side KV (issued via the owner panel), **never in the DATA cloud-sync blob**
//    — DATA can be freely modified by users on the client; putting membership state in DATA would be giving it away. The front end reads membership state via the /api/auth
//    login response (vip field) or a later lightweight endpoint; the server is always the source of truth.
//
// KV key conventions aligned with ai.js / auth.js:
//   user:<acct> / sess:<token> / inv:<CODE> / vip:<acct>
//   aiqa:<acct>:<YYYYMMDD>:<bucket>   — ai.js per-account AI metering (10 rotating minute buckets, TTL 48h)
//   aiqwv:<acct>:<YYYY-Www>           — panel "AI calls this week" (long-TTL aggregate key, TTL 400 days)
//   aiqmv:<acct>:<YYYY-MM>            — panel "AI calls this month" (long-TTL aggregate key, calendar month UTC)
//   fb:<id> / fbimg:<id>               — feedback.js feedback (body / image body, separate keys to avoid pulling images in list queries)
//   permcfg                            — 11-14 third-batch permission config (perm_get/perm_set read/write, roles.js reads):
//                                          { user:{14 bool keys}, teacher:{14 bool keys} }; root is not in the config

import { PERM_DEFAULTS, loadPermCfg } from './roles.js';   // 11-14 third batch: single authoritative source for the default permission matrix and config validation
import { rotateAuthGen, readSession } from './auth.js';
import { corsHeaders, preflight } from './_cors.js';
import { vipTierDays, VIP_PERMANENT_EXPIRE } from './_vip.js';   // Single source of truth for tier/permanent membership constants

const CORS_OPTS = { headers: 'Content-Type, X-Admin-Key, X-Session' };
const INV_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // Same convention as old recovery codes: drop confusing characters

function dayKeyUTC(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate());
}

/* Calendar-month key (UTC): the panel's "AI calls this month" convention, sharing one source with ai.js monthKey / auth.js ai_usage.
   She approved on 10/5 using the calendar month (aligned with the mock-exam quota key aiqmo), not a rolling 30 days. */
function monthKeyUTC(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1);
}

/* ISO week key (UTC, Monday start): the panel's "AI calls this week" convention.
   ⚠️ This algorithm must match ai.js's isoWeekKey() and auth.js's ai_usage isoWeekOf() **bit for bit** (same implementation in all three places,
   Thursday anchor method + Math.round). Changing any one place requires syncing the other two, or the panel's week counts will disagree with quota deductions.
   Verified against known answers: 2026-01-01→2026-W01 / 2025-12-29→2026-W01 / 2024-12-30→2025-W01 /
   2021-01-01→2020-W53 / 2026-10-05→2026-W41. */
function isoWeekKeyUTC(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dn = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - dn + 3);
  const ft = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  const fdn = (ft.getUTCDay() + 6) % 7;
  ft.setUTCDate(ft.getUTCDate() - fdn + 3);
  const w = 1 + Math.round((t - ft) / (7 * 86400000));
  return t.getUTCFullYear() + '-W' + String(w).padStart(2, '0');
}

function randInviteCode() {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  let s = '';
  for (let i = 0; i < 8; i++) s += INV_ALPHABET[b[i] % INV_ALPHABET.length];
  return s;
}

function secretEqual(a, b) {
  const aa = String(a || '');
  const bb = String(b || '');
  let diff = aa.length ^ bb.length;
  for (let i = 0; i < Math.max(aa.length, bb.length); i++) {
    diff |= (aa.charCodeAt(i) || 0) ^ (bb.charCodeAt(i) || 0);
  }
  return diff === 0;
}

/* Fetch all via paginated KV list (her volume is far below one page of 1000; the loop is just a defensive fallback) */
async function listAll(kv, prefix) {
  const out = [];
  let cursor;
  do {
    const page = await kv.list({ prefix: prefix, cursor: cursor });
    for (const k of (page.keys || [])) out.push(k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out;
}

/* ===== 10/16 email-account support (fixed together with the related surfaces when she reported "still shown as logged out after switching to email login")=====
   Fully aligned with /api/auth (see its acctKey()):
     · Account identity (acct) = bare email; what is displayed in the panel, and all keys stored per account such as vip:/manual:/aiq*,
       **always use the bare acct** (that is how auth.js writes them);
     · Only "user records" carry a namespace prefix: email → user:e:<email>, others → user:<account>.
   So: when deriving an account name from a KV key, **strip the e: prefix**; when reading/writing user records, **add the prefix with userKeyOf()**.
   Previously the panel accepted only 6-20 character usernames/phone numbers → email accounts appeared in the list as e:xxx@yy.com, and granting membership wrote the wrong key
   (vip:e:... ≠ vip:xxx@yy.com → login read null, so membership effectively did not exist).

   ⭐ 10/21 accounts narrowed to email-only, and isAcct in this file was narrowed too (her words: "change the panel as well"):
   admin-side vip_grant / judge_set input validation now accepts only emails, fully aligned across four places: /api/auth, /api/sync,
   and the admin.html front end.
   ⚠️ Known cost, not a bug: legacy accounts registered before 10/21 with phone numbers/usernames (including probe accounts I left behind)
   have keys named user:<acct>; they still appear in the overview list (overview is read-only statistics and unaffected),
   but the operations "grant membership / manually override real-human-or-probe verdict" will return bad_acct for them.
   Cleaning up legacy probe accounts goes through probe_clean, which matches by account name and does not pass through isAcct, so it is unaffected by this narrowing. */
function isAcct(a) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(a || '')); }
function bareAcct(keyName, prefixLen) { return String(keyName).slice(prefixLen).replace(/^e:/, ''); }
function userKeyOf(acct) {
  const a = String(acct || '').trim().toLowerCase();
  return a.indexOf('@') >= 0 ? 'user:e:' + a : 'user:' + a;
}

/* Derive the ISO week key from a dayKey in 'YYYYMMDD' form.
   Keys like aitok:<day> contain only the date; to filter by week we must derive it — same algorithm as isoWeekKeyUTC (Thursday anchor method);
   changing one place requires syncing the other two (ai.js / auth.js). */
/* ── KV batch reads (10/6 11:50)──────────────────────────────────────────────────
   Root cause: overview did "list first, then **serial get key by key**". Each CF KV get is a network round trip,
   and her access from mainland China to CF free tier has an RTT of about 150-250ms — thousands of serial gets meant **minutes** (she measured "nearly a minute").
   Fix: batched concurrency. **Workers free tier allows at most 6 concurrent I/O per request**, so batch is 6 (setting 20 is still capped at 6).
   ⚠️ The real way to reduce volume is to change "daily/monthly usage per account" from "one key per account" to "one key per day/month containing a
   byAcct map" — that is the next step (P0-1b); this step buys time first. */
let _kvReads = 0;          // 10/6: how many KV keys this aggregation read (shown in the panel so she can judge speed)
const KV_BATCH = 6;
async function kvGetMany(kv, keys) {
  const out = new Array(keys.length);
  _kvReads += keys.length;
  for (let i = 0; i < keys.length; i += KV_BATCH) {
    const slice = keys.slice(i, i + KV_BATCH);
    const vals = await Promise.all(slice.map(k => Promise.resolve(kv.get(k)).catch(() => null)));
    for (let j = 0; j < slice.length; j++) out[i + j] = vals[j];
  }
  return out;
}

function weekOfDayKey(ds) {
  const s = String(ds || '');
  /* ⚠️ Strict validation: '+'' === 0', so an empty string passes isFinite → produces junk week keys like 1899-W48.
     Check length and "all digits" first, then take the value. */
  if (!/^\d{8}$/.test(s)) return '';
  const y = parseInt(s.slice(0, 4), 10);
  const m = parseInt(s.slice(4, 6), 10) - 1;
  const d = parseInt(s.slice(6, 8), 10);
  if (!isFinite(y) || !isFinite(m) || !isFinite(d) || m < 0 || m > 11 || d < 1 || d > 31) return '';
  return isoWeekKeyUTC(new Date(Date.UTC(y, m, d)));
}

/* ---- Operation audit (10/5 P3): who did what to whom and when ----
   Key: audit:<millisecond timestamp>-<random suffix> (milliseconds give natural chronological ordering; the random suffix prevents same-millisecond overwrites)
   Records every admin action in an **append-only, never-deleted** ledger — when the beta has multiple people, the only place to check "who granted membership to whom".
   ⚠️ Contains no secrets (X-Admin-Key is never stored). */
async function audit(kv, act, detail) {
  try {
    const b = new Uint8Array(4);
    crypto.getRandomValues(b);
    const id = Date.now() + '-' + Array.from(b, v => v.toString(16).padStart(2, '0')).join('');
    const rec = { ts: Date.now(), act: act, detail: detail || {} };
    await kv.put('audit:' + id, JSON.stringify(rec), { expirationTtl: 31536000 });   // Keep for one year
  } catch (e) { /* An audit write failure must never fail the main operation along with it */ }
}

/* ---- Real human / probe detection (10/5 P3; she wanted to "tell whether it is actually a real person logging in")----
   Most accounts on her site are one-off test accounts registered while AI wrote probes (about 14 of 16 in the screenshots),
   mixing them with real users pollutes all usage/conversion statistics.

   ⭐ Detection **does not guess from account names**; it uses three hard signals (reliability high to low):
     ① Cloud data exists  sync:<acct> key present — real users sync study data after registering; probes only log in and never touch the business logic
     ② AI usage exists  aiqmv:<acct>:<YYYY-MM> has a value — real users use AI features
     ③ Invite code used    vip:<acct>.note contains 'invite:' — people she actively sent a code to
   Account names are only a **supporting hint** (prefixes like probe/test/ux/wx), because real users may be named testuser,
   and conversely probes may use other names — naming can never be the criterion, only a clue.

   Three verdict states:
     real   real human    — has sync: or has aiqmv:
     probe  probe         — none of the three hard signals, and the account name matches a probe pattern
     idle   to observe    — none of the three hard signals, and the name does not look like a probe (may have just registered and not acted yet)
   ⚠️ Manual override allowed: manual marks are stored in manual:<acct> and override the automatic verdict.
   ⚠️ Never delete accounts automatically (deletion is destructive and must be checked and confirmed by her personally). */
/* Probe account name patterns. ⚠️ The list must cover **every prefix ever used by historical probes**, otherwise missed prefixes will be
   classified as real humans via the "has AI usage" signal (that is exactly how the screenful of pqb* in her 10/5 screenshot was misclassified).
   Known prefix sources:
     probe* / test*      — probe batches from 9/30~10/4
     ux* / wx* / kw* / fix*  — the 10/3 batch
     pqa* pqb* pqc* pqd* pqf*  — my own batch on 10/5 (quota probe segments 1~6)
     p1* / p3* (p1probe / p1v / p3v / p3tok / p1fin / p1probe) — 10/5 P1/P3 verification
   ⚠️ Match only the **beginning** and allow only separators/digits/letters after it; write short ones like `p1` in full to avoid harming real accounts. */
const PROBE_NAME_RE = /^(probe|test|qa|debug|tmp|demo|fake|ux|wx|kw|fix|ci|pqa|pqb|pqc|pqd|pqe|pqf|p1probe|p1fin|p1v|p3probe|p3v|p3tok)[-_0-9a-z]*/i;
async function judgeAccounts(kv, users, usageMonth) {
  /* Pull all keys once per prefix, avoiding N kv.get calls per account */
  const syncKeys = await listAll(kv, 'sync:');
  const vipKeys = await listAll(kv, 'vip:');
  const monthUsers = new Set(Object.keys(usageMonth || {}));
  const hasSync = new Set(syncKeys.map(k => bareAcct(k, 5)));   /* 10/16: sync:e:<email> also counts */
  const vipNote = {};
  for (const k of vipKeys) {
    try {
      const v = JSON.parse((await kv.get(k)) || 'null');
      if (v) vipNote[k.slice(4)] = String(v.note || '');
    } catch (e) {}
  }
  /* Manual marks take priority (what she overrides by hand always counts) */
  const manual = {};
  for (const k of await listAll(kv, 'manual:')) {
    try { manual[k.slice(7)] = JSON.parse((await kv.get(k)) || 'null'); } catch (e) {}
  }

  for (const u of users) {
    const a = u.acct;
    const sig = [];
    if (hasSync.has(a)) sig.push('sync');
    if (monthUsers.has(a)) sig.push('ai');
    if (/invite:/.test(vipNote[a] || '')) sig.push('invite');
    let verdict;
    /* ⭐ 10/5 P1 fix (her 14:26 screenshot: "these were all run by AI"):
       **The src marker takes priority over all signal inference**. Root cause of the incident: the second signal for judging "real human" was "has AI usage",
       but I had actually called AI from every throwaway probe account → the screenful of pqb* was all judged "real human · has AI usage", defeating the detector.
       Probes now register with src:'probe' to declare themselves → regardless of how many AI calls they make or whether they have cloud data, they are always judged probes.
       Detection priority: **manual (changed by her) > src (registration source, confirmed) > name clue > signal inference > to observe**.

       ⚠️ Name clues moved **ahead of** signals (10/5 second fix): older probe accounts registered before this change **have no src field**,
         and changing the code does not backfill them — if "has signal = real human" still applied, that batch would keep showing as "real human · has AI usage"
         (that is exactly the batch in her screenshot). **When a name matches a probe pattern, judge it a probe directly and do not look at signals**,
         better to misjudge a tiny number of real testuser accounts as probes (she can click "change" to flip them back in one step),
         than let dozens of probe accounts keep masquerading as real humans and pollute statistics. */
    const nameProbe = PROBE_NAME_RE.test(a);
    if (u.src === 'probe') { verdict = 'probe'; sig.unshift('探针注册'); }
    else if (nameProbe) verdict = 'probe';
    else if (sig.length) verdict = 'real';
    else verdict = 'idle';
    u.sig = sig;
    u.nameHint = nameProbe;
    // A name is only a statistical clue and cannot by itself justify irreversible account deletion; accounts with learning signals must be protected.
    const _manualReal = manual[a] === 1 || manual[a] === '1';
    const _manualProbe = manual[a] === 0 || manual[a] === '0';
    u.probeCleanEligible = !_manualReal
      && (_manualProbe || u.src === 'probe' || (nameProbe && sig.length === 0));
    /* Manual marks override the automatic verdict; manual 1 = real human, 0 = probe */
    if (manual[a] != null) u.verdict = (manual[a] === 1 || manual[a] === '1') ? 'real' : 'probe';
    else u.verdict = verdict;
  }
  return users;
}

/* Aggregate one "long-TTL aggregate key" prefix into { acct: count }. Keys look like <prefix>:<acct>:<period>.
   Only keys with period === the current period are counted (leftovers from last week/month do not leak into this period).
   Keys are written by ai.js after each successful call (TTL 400 days) and are the same KV source of truth read by ai_usage. */
async function aggPeriod(kv, prefix, period) {
  const out = {};
  const keys = await listAll(kv, prefix);
  const periodKeys = keys.filter(name => { const p = name.split(':'); return p.length === 3 && p[2] === period; });
  const vals = await kvGetMany(kv, periodKeys);
  periodKeys.forEach((name, i) => {
    const n = parseInt(vals[i] || '0', 10) || 0;
    if (!n) return;
    const acct = name.split(':')[1];
    out[acct] = (out[acct] || 0) + n;
  });
  return out;
}

export async function onRequest(context) {
  const { request, env } = context;
  const json = (obj, status) => new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    }, corsHeaders(request, env, CORS_OPTS)),
  });
  if (request.method === 'OPTIONS') return preflight(request, env, CORS_OPTS);
  if (request.method !== 'POST') return json({ ok: false, error: '只支持 POST' }, 405);
  if (!env || !env.SYNC_KV) return json({ ok: false, error: 'kv_not_bound', msg: '云端存储未绑定（SYNC_KV）' }, 503);
  const kv = env.SYNC_KV;
  let root = false;
  const sess = await readSession(kv, request, null, false);
  if (sess) {
    try { root = (await kv.get('role:' + sess.acct)) === 'root'; } catch (e) {}
  }
  if (root) {
    let rootBody = {};
    try { rootBody = await request.json(); } catch (e) {}
    return handleAdmin(context, rootBody, json);
  }
  if (!env.ADMIN_KEY) return json({ ok: false, error: sess ? 'forbidden' : 'no_admin_key', msg: sess ? '当前账号没有站长权限' : '未配置 ADMIN_KEY 环境变量（Cloudflare 后台 → Settings → Environment variables）' }, sess ? 403 : 503);
  const key = String(request.headers.get('X-Admin-Key') || '');
  if (!key || !secretEqual(key, env.ADMIN_KEY)) return json({ ok: false, error: 'forbidden', msg: sess ? '当前账号没有站长权限' : '请登录站长账号，或使用找回权限' }, sess ? 403 : 401);

  let body = {};
  try { body = await request.json(); } catch (e) {}
  return handleAdmin(context, body, json);
}

async function handleAdmin(context, body, json) {
  const { env } = context;
  const kv = env.SYNC_KV;
  const action = body.action;
  const day = dayKeyUTC(new Date());

  /* ---------- panel fetch-all ---------- */
  if (action === 'overview') {
    const _t0 = Date.now();
    _kvReads = 0;
    /* 10/6 12:20: by default **do not read** the 910 keys for "today by account" (the panel's heaviest cost).
       The front end passes withUsage:1 to re-fetch that column separately when it is needed. */
    const wantUsage = !!body.withUsage;          // 10/6 11:55: return the aggregation time so she no longer has to guess
    const userKeys = await listAll(kv, 'user:');
    const _uRecs = await kvGetMany(kv, userKeys);          // 10/6 concurrent reads (previously N serial reads)
    const users = [];
    userKeys.forEach((name, _ui) => {
      const acct = bareAcct(name, 5);   /* 10/16: strip the email's e: prefix; the bare account is the criterion */
      let created = null, src = '';
      try {
        const rec = JSON.parse(_uRecs[_ui] || '{}') || {};
        created = rec.created || null;
        /* 10/5 P1: read the registration source marker (written by auth.js register, 'probe' or 'real').
           Legacy accounts lack this field → empty string → fall back to signal inference, zero migration. */
        src = rec.src === 'probe' ? 'probe' : (rec.src === 'real' ? 'real' : '');
      } catch (e) {}
      users.push({ acct: acct, created: created, src: src });
    });
    users.sort((a, b) => (a.created || 0) - (b.created || 0));

    const invKeys = await listAll(kv, 'inv:');
    const invites = [];
    for (const name of invKeys) {
      try {
        const v = JSON.parse((await kv.get(name)) || '{}');
        invites.push({ code: name.slice(4), max: v.max || 0, used: v.used || 0, created: v.created || null, vipDays: v.vipDays || 0 });
      } catch (e) {}
    }
    invites.sort((a, b) => (b.created || 0) - (a.created || 0));

    /* Today's AI usage: keys look like aiqa:<acct>:<day>:<bucket>; aggregate today's only */
    /* ═══ 10/6 12:20 "today by account" changed to on-demand reads ═══
       This is the panel's heaviest cost: keys of the form aiqa:<acct>:<day>:<bucket> (buckets 0-9) → 91 accounts × 10 = **about 910 reads**.
       It serves only two purposes: the "AI today" column in the user table, and a subtractend for "real human this month/today".
       Approach: **do not read by default** (`wantUsage=0`) → overview spends only about 210 reads (2-5 seconds);
       when she actually wants to see "how much per person today", the front end explicitly passes `withUsage=1` for a separate re-fetch.
       ⚠️ The "site-wide calls today" figure **does not depend on it** — `aistat:<day>` already records that day's total (read below). */
    const usage = {};
    let aiToday = 0;
    if (wantUsage) {
      const usageKeys = (await listAll(kv, 'aiqa:')).filter(name => {
        const p = name.split(':');
        return p.length === 4 && p[2] === day;
      });
      const usageVals = await kvGetMany(kv, usageKeys);
      usageKeys.forEach((name, i) => {
        const n = parseInt(usageVals[i] || '0', 10) || 0;
        if (!n) return;
        usage[name.split(':')[1]] = (usage[name.split(':')[1]] || 0) + n;
      });
    }

    /* 10/5 P1 (she asked for "this month/this week" dimensions): read the new long-TTL aggregate keys on the ai.js side.
       aiqa: has only a 48h TTL and cannot hold a month dimension, so ai.js also writes aiqwv: (week) / aiqmv: (month), TTL 400 days.
       Convention: week = ISO week (Monday to Sunday, UTC), month = calendar month (UTC) — both share the same source as the quota gate.
       Leftover handling: only aggregate keys whose period === current period; last week's/last month's leftovers do not leak into this period. */
    const week = isoWeekKeyUTC(new Date());
    const month = monthKeyUTC(new Date());
    /* ⚠️ 10/6 11:22: `aiqwv:` was never written (when the dimension was added on 10/5 only the read side was written), so aiWeek here
       has always been 0/stale. **Stop relying on it** — instead sum the last 7 days of `aistat:` daily data, which is being written:
       same source as "AI calls today" and "usage trend", and **zero additional write volume**.
       `usageWeek` (per-account weekly distribution) is likewise empty, so that panel column shows — rather than fabricated numbers. */
    const usageWeek = {};
    const usageMonth = await aggPeriod(kv, 'aiqmv:', month);
    const aiMonth = Object.keys(usageMonth).reduce((s, k) => s + usageMonth[k], 0);

    /* 10/5 P3 · cost estimation + 10/5 14:42 P0 · key consolidation ——
       ⭐ Originally 5 statistics keys (aitok:/aitoku:/aitoks:/aiday:/aidayu:) **1 write per key = 5 writes per call**,
          and CF free-tier KV allows only 1000 writes/day → today I doubled per-call writes from 5 to 10 and ran 8 more probe rounds,
          **blowing the quota → her cloud sync went down completely**. Now consolidated into **1** `aistat:<YYYYMMDD>`,
          value = {n:count, pt:promptTok, ct:completionTok, svc:{service:count}} (one get + put).
       ⚠️ **Not a single gate key (aiq/aiqip/aiqa/aiqm/aiqw/aiqmo) was touched** — this change only compresses pure statistics.
       ⚠️ The per-account token dimension **has been abandoned**: the consolidated key is stored per day with no account, splitting it would need 5× the writes, defeating the quota saving.
          The panel's "monthly cost per account" cannot be derived by **evenly splitting the site-wide daily total** either → that column shows "—" with a note in the header.
          (Her need is "see the trend" not "cost precise down to each person", so this is acceptable.)
       Unit prices are read from environment variables AI_PRICE_IN / AI_PRICE_OUT (yuan per million tokens) — **prices are not hardcoded**.
       env unset → priceOk=false, the front end shows "unit price not configured" rather than guessing. */
    /* 10/6 11:35 At 11:33 she reported "the cost trend does not display; I can't be bothered to check the DeepSeek platform".
       Root cause: **environment variables AI_PRICE_IN/OUT were never configured** → priceOk=false → yuanPerM() always returned 0
       → the cost curve hugged the floor and the overview showed "unit price not configured". I **do not hardcode the official price** (the public figures found contradict each other, and the model endpoint
       may have been retired; hardcoding would be deceptive) → changed to **configurable in the panel**: she fills it in once, stored in KV, and the cost curve then has data.
       Priority: environment variable > value stored in KV > not configured. priceSource is returned along with it so the front end can show "what this is based on". */
    /* 10/6 12:45 She asked to "configure the unit price so we can see exactly how much was spent". **Built-in official price as a fallback** — no need for her to configure the backend first.
       Source: DeepSeek official docs (api-docs.deepseek.com/quick_start/pricing, checked 2026-10-06)
             deepseek-flash off-peak price $0.15 / $0.60 per million tokens, cache hit $0.003
             × exchange rate 6.71 (that day's midpoint rate) = ¥1.0065 / ¥4.026 / ¥0.0201
       ⚠️ I cannot read the `AI_MODEL` she configured in the Cloudflare dashboard (the code only sees the default),
          so this is **configured for flash for now**; starting today ai.js will write the real model name from the upstream response into aistat.m,
          and the panel will display the "actual model used" — if it is not flash, just adjust the price to match what is shown (a 4× price difference).
       ⚠️ The official pricing has peak/off-peak time bands (doubled at UTC 01-04 and 06-10); this uses the off-peak price, so it is a **low-side estimate**. */
    const OFFICIAL_FLASH = { in: 1.0065, hit: 0.0201, out: 4.026, label: 'DeepSeek 官方 deepseek-flash 离峰价（2026-10 官方文档 × 汇率 6.71）' };
    let priceIn = parseFloat(env.AI_PRICE_IN);
    let priceOut = parseFloat(env.AI_PRICE_OUT);
    let priceHit = parseFloat(env.AI_PRICE_IN_HIT);
    let priceSource = 'env';
    if (!(isFinite(priceIn) && isFinite(priceOut))) {
      let pv = null;
      try { pv = JSON.parse((await kv.get('admin:price')) || 'null'); } catch (e) {}
      if (pv && isFinite(parseFloat(pv.in)) && isFinite(parseFloat(pv.out))) {
        priceIn = parseFloat(pv.in); priceOut = parseFloat(pv.out);
        priceHit = isFinite(parseFloat(pv.hit)) ? parseFloat(pv.hit) : priceIn * 0.02;
        priceSource = 'kv';
      } else {
        priceIn = OFFICIAL_FLASH.in; priceOut = OFFICIAL_FLASH.out; priceHit = OFFICIAL_FLASH.hit;
        priceSource = 'official';
      }
    }
    if (!isFinite(priceHit)) priceHit = priceIn * 0.02;   // If the cache-hit price is not configured, estimate it at 2% (official flash happens to have exactly that ratio)
    const priceOk = true;                                   // With the built-in official price fallback → cost is always computable
    const priceLabel = (priceSource === 'official') ? OFFICIAL_FLASH.label : (priceSource === 'env' ? '环境变量' : '本面板设置');
    /* ⚠️ 10/6 11:35 fixed the cost formula: it was `tok/1e6 * (priceIn + priceOut)` — combining input and output **into one tok**
       and multiplying by "input price + output price" at once, which assumes every token is charged both an input fee and an output fee, **roughly doubling the cost**.
       Correct: `pt/1e6*priceIn + ct/1e6*priceOut`. `aistat:` already stores pt/ct separately, so use them here. */
    /* Cache-hit input price is only 2% of a miss (official flash: $0.003 vs $0.15),
       and this site's system prompt is long and fixed with a hit rate often >80% → **not distinguishing them overstates cost by several times**. */
    const yuanOf = function (pt, ct, pch) {
      const hit = Math.min(pch || 0, pt || 0);
      const miss = Math.max(0, (pt || 0) - hit);
      return (miss / 1e6) * priceIn + (hit / 1e6) * priceHit + (ct / 1e6) * priceOut;
    };
    /* Read the consolidated statistics keys: one listAll plus one get per key; the value contains all of that day's statistics */
    const statKeys = await listAll(kv, 'aistat:');
    const statByDay = {};          // YYYYMMDD → {n,pt,ct,svc}
    let tokToday = 0, tokTodayPt = 0, tokTodayCt = 0, tokTodayPch = 0;
    let todayModel = '';   // 10/6: read the "actual model used" from aistat (I cannot read her dashboard's AI_MODEL)
    const statVals = await kvGetMany(kv, statKeys);
    for (let si = 0; si < statKeys.length; si++) {
      const k = statKeys[si];
      const p = k.split(':');
      if (p.length !== 2 || !/^\d{8}$/.test(p[1])) continue;
      let v = null;
      try { v = JSON.parse(statVals[si] || 'null'); } catch (e) {}
      if (!v || typeof v !== 'object') continue;
      const ptN = parseInt(v.pt, 10) || 0, ctN = parseInt(v.ct, 10) || 0;
      const tt = ptN + ctN;
      const pchN = parseInt(v.pch, 10) || 0;
      statByDay[p[1]] = { n: parseInt(v.n, 10) || 0, tok: tt, pt: ptN, ct: ctN, pch: pchN,
        model: v.m ? String(v.m) : '', svc: v.svc && typeof v.svc === 'object' ? v.svc : {} };
      if (v.m) todayModel = String(v.m);
      if (p[1] === day) {
        tokToday = tt; tokTodayPt = ptN; tokTodayCt = ctN; tokTodayPch = pchN;
        /* Site-wide call count for today directly uses n already recorded in aistat (**no longer relying on those 910 aiqa keys**) */
        if (wantUsage) aiToday += 0; else aiToday = parseInt(v.n, 10) || 0;
      }
    }
    let tokWeek = 0, tokMonth = 0, tokWeekPt = 0, tokWeekCt = 0, tokWeekPch = 0;
    let tokMonthPt = 0, tokMonthCt = 0, tokMonthPch = 0;
    for (const ds in statByDay) {
      const t = statByDay[ds].tok;
      if (!t) continue;
      if (weekOfDayKey(ds) === week) {
        tokWeek += t; tokWeekPt += statByDay[ds].pt; tokWeekCt += statByDay[ds].ct; tokWeekPch += statByDay[ds].pch;
      }
      if (ds.slice(0, 6) === month.replace('-', '')) {
        tokMonth += t; tokMonthPt += statByDay[ds].pt; tokMonthCt += statByDay[ds].ct; tokMonthPch += statByDay[ds].pch;
      }
    }
    const tokByAcct = {};          // The consolidated key has no account → always empty (the front end already shows "—")

    /* Usage trend (last 30 days): all data lives in the consolidated keys, n = call count / tok = tokens */
    const TREND_DAYS = 30;
    const dayKeys = new Set();
    const nowMs = Date.now();
    for (let i = 0; i < TREND_DAYS; i++) {
      const dt = new Date(nowMs - i * 86400000);
      const p = n => String(n).padStart(2, '0');
      dayKeys.add(dt.getUTCFullYear() + p(dt.getUTCMonth() + 1) + p(dt.getUTCDate()));
    }
    /* Return as a chronologically ascending array for the front end to draw directly (without sorting the chart is out of order); days with no data are not returned and not zero-filled */
    const trend = Array.from(dayKeys).sort()
      .filter(d => statByDay[d] && statByDay[d].n > 0)
      .map(d => ({ day: d, calls: statByDay[d].n, tok: statByDay[d].tok,
        pt: statByDay[d].pt, ct: statByDay[d].ct,
        cost: yuanOf(statByDay[d].pt, statByDay[d].ct, statByDay[d].pch) }));
    const trendTotals = { calls: 0, tok: 0, cost: 0 };
    for (const t of trend) { trendTotals.calls += t.calls; trendTotals.tok += t.tok; trendTotals.cost += t.cost; }
    /* This week's calls = sum of aistat daily data for the last 7 calendar days (replacing aiqwv:, which was never written, with zero added write volume) */
    const weekKeys = new Set();
    for (let i = 0; i < 7; i++) {
      const dt = new Date(nowMs - i * 86400000);
      const p = n => String(n).padStart(2, '0');
      weekKeys.add(dt.getUTCFullYear() + p(dt.getUTCMonth() + 1) + p(dt.getUTCDate()));
    }
    let aiWeek = 0;
    for (const d of weekKeys) { if (statByDay[d] && statByDay[d].n > 0) aiWeek += statByDay[d].n; }

    /* Per-feature statistics: the svc field of the consolidated key ({"mock_q":3,...}), today only */
    const byService = {};
    if (statByDay[day] && statByDay[day].svc) {
      for (const svc in statByDay[day].svc) {
        const n = parseInt(statByDay[day].svc[svc], 10) || 0;
        if (n) byService[svc] = (byService[svc] || 0) + n;
      }
    }
    const svcSorted = Object.keys(byService).map(k => ({ svc: k, n: byService[k] })).sort((a, b) => b.n - a.n);

    /* 10/5 P3 · real human / probe detection (she wanted to "tell whether it is actually a real person logging in") */
    await judgeAccounts(kv, users, usageMonth);
    const nReal = users.filter(u => u.verdict === 'real').length;
    const nProbe = users.filter(u => u.verdict === 'probe').length;
    /* AI usage and cost for real humans and probes separately (what she actually cares about is this part, not the site-wide numbers polluted by probes) */
    const aiMonthReal = users.filter(u => u.verdict === 'real')
      .reduce((s, u) => s + (usageMonth[u.acct] || 0), 0);
    /* ⚠️ Honest disclosure: per-account pt/ct has been abandoned (explicitly dropped during the 10/5 P3 key consolidation; 5× writes not worth it),
       only aggregate tokens exist → real-human costs **cannot be split precisely**, so this converts using the "site-wide average unit price" and is labeled an estimate. */
    const costMonth = yuanOf(tokMonthPt, tokMonthCt, tokMonthPch);
    const costMonthReal = aiMonth > 0 ? costMonth * aiMonthReal / aiMonth : 0;

    /* 10/5 P3 · operation audit (who granted membership to whom and when — the only place to check once the beta has multiple people) */
    const auditKeys = await listAll(kv, 'audit:');
    const audits = [];
    for (const name of auditKeys) {
      try {
        const v = JSON.parse((await kv.get(name)) || 'null');
        if (v && v.ts) audits.push(v);
      } catch (e) {}
    }
    audits.sort((a, b) => b.ts - a.ts);

    const sessCount = (await listAll(kv, 'sess:')).length;

    /* Funnel: only collect daily summary keys from the last 7 days; keys are already deduplicated by event_id, this only aggregates for display. */
    const funnel = { home_view:0, exam_start:0, exam_submit:0, day_return:0, register_success:0, days:{} };
    const funnelKeys = [];
    for (let i = 0; i < 7; i++) {
      const dt = new Date(Date.now() - i * 86400000);
      funnelKeys.push('funnel:' + dayKeyUTC(dt));
    }
    const funnelVals = await kvGetMany(kv, funnelKeys);
    funnelVals.forEach(raw => {
      let stat = null;
      try{ stat = JSON.parse(raw || 'null'); }catch(e){}
      if (!stat || typeof stat !== 'object') return;
      for (const event of Object.keys(funnel)) {
        if (event === 'days') continue;
        funnel[event] += parseInt(stat[event], 10) || 0;
      }
      for (const d of Object.keys(stat.days || {})) {
        funnel.days[d] = stat.days[d];
      }
    });

    /* Membership list: vip:<acct> = { type, expire(ms), grantedAt, note }; remaining days until expiry are computed too.
       Permanent membership (she said on 10/1: the site owner herself) has expire=9999999999999 (year 2286) → permanent flag, and the front end shows "permanent" instead of a day count. */
    const vipKeys = await listAll(kv, 'vip:');
    const now = Date.now();
    const vips = [];
    for (const name of vipKeys) {
      try {
        const v = JSON.parse((await kv.get(name)) || 'null');
        if (!v || !v.expire) continue;
        vips.push({ acct: name.slice(4), type: v.type || 'base', expire: v.expire, permanent: v.expire >= VIP_PERMANENT_EXPIRE, daysLeft: Math.ceil((v.expire - now) / 86400000), note: v.note || '' });
      } catch (e) {}
    }
    vips.sort((a, b) => a.expire - b.expire);   // Sort those expiring soon first

    /* ⭐ 10/21 three-tier roles: role list (read-only aggregation, very small — there are usually only a few role: keys)
       ⚠️ Read-only here, no writes, no KV write volume; all authorization happens in role_set / bind_set. */
    const roleKeys = await listAll(kv, 'role:');
    const roleVals = await kvGetMany(kv, roleKeys);
    const roles = [];
    for (let ri = 0; ri < roleKeys.length; ri++) {
      const rAcct = roleKeys[ri].slice(5);                 // 'role:' = 5 characters
      const rVal = String(roleVals[ri] || '');
      if (rVal !== 'teacher' && rVal !== 'root') continue;  // Treat invalid values as absent (fail closed)
      let rStudents = [];
      try {
        const a = JSON.parse((await kv.get('bind:' + rAcct)) || '[]');
        if (Array.isArray(a)) rStudents = a.map(s => String(s || '').trim().toLowerCase()).filter(s => isAcct(s));
      } catch (e) {}
      roles.push({ acct: rAcct, role: rVal, students: rStudents });
    }

    /* Feedback (10/2): pull metadata only; image bodies are fetched separately on demand from fbimg:<id>.
       Her feedback volume is small (tens to hundreds), so aggregating it into overview in one go saves a round trip. */
    const fbKeys = await listAll(kv, 'fb:');
    const feedbacks = [];
    for (const name of fbKeys) {
      try {
        const v = JSON.parse((await kv.get(name)) || 'null');
        if (!v || !v.id) continue;
        feedbacks.push(v);
      } catch (e) {}
    }
    feedbacks.sort((a, b) => (b.ts || 0) - (a.ts || 0));   // Newest first
    const fbUnread = feedbacks.filter((v) => !v.read).length;

    return json({ ok: true, day: day, week: week, month: month,
      users: users, invites: invites,
      usage: usage, aiToday: aiToday,
      usageWeek: usageWeek, aiWeek: aiWeek,
      usageMonth: usageMonth, aiMonth: aiMonth,
      /* 10/5 P3: real human / probe detection + real-humans-only view convention */
      nReal: nReal, nProbe: nProbe, nIdle: users.length - nReal - nProbe, aiMonthReal: aiMonthReal,
      /* 10/5 P3: cost + per-feature statistics */
      priceOk: priceOk, priceIn: priceOk ? priceIn : 0, priceOut: priceOk ? priceOut : 0, priceSource: priceSource,
      tokToday: tokToday, tokWeek: tokWeek, tokMonth: tokMonth, tokByAcct: tokByAcct,
      funnel: funnel,
      costToday: yuanOf(tokTodayPt, tokTodayCt, tokTodayPch), costWeek: yuanOf(tokWeekPt, tokWeekCt, tokWeekPch), costMonth: costMonth,
      costMonthReal: costMonthReal, byService: svcSorted,
      /* 10/5 P3 · usage trend (last 30 days, days with no data are not returned) */
      trend: trend, trendTotals: trendTotals, trendDays: TREND_DAYS,
      /* 10/5 P3: operation audit */
      audits: audits.slice(0, 100),
      sessCount: sessCount, vips: vips, feedbacks: feedbacks, fbUnread: fbUnread,
      roles: roles,
      tookMs: Date.now() - _t0, kvReads: _kvReads, usageLoaded: wantUsage,
      priceLabel: priceLabel, priceHit: priceHit, todayModel: todayModel, todayPch: tokTodayPch });
  }

  /* ---------- set AI unit price (10/6 11:35)----------
     At 11:33 she said "the cost trend does not display... I can't be bothered to check the DeepSeek platform". Root cause: env did not have `AI_PRICE_IN/OUT` configured
     → `priceOk=false` → cost always 0. I do not hardcode the official price (public figures contradict each other and the endpoint may have been retired),
     so it is now **filled in once in the panel and stored in KV**, after which the cost curve immediately has data. env still takes priority (to change it, go through the CF dashboard).
     Storage key: `admin:price` = {in, out, at} (yuan per million tokens). */
  if (action === 'price_set' || action === 'price_clear') {
    if (action === 'price_clear') {
      await kv.delete('admin:price');
      await audit(kv, 'price_clear', {});
      return json({ ok: true, cleared: true });
    }
    const pin = parseFloat(body.in), pout = parseFloat(body.out);
    if (!isFinite(pin) || !isFinite(pout) || pin < 0 || pout < 0) {
      return json({ ok: false, error: 'bad_price', msg: '单价要是非负数字（元 / 百万 tokens）' }, 400);
    }
    if (pin > 1000 || pout > 1000) {
      return json({ ok: false, error: 'bad_price', msg: '单价看起来不对：每百万 tokens 不可能超过 ¥1000' }, 400);
    }
    await kv.put('admin:price', JSON.stringify({ in: pin, out: pout, at: Date.now() }));
    await audit(kv, 'price_set', { in: pin, out: pout });
    return json({ ok: true, in: pin, out: pout });
  }

  /* ---------- generate invite code ---------- */
  if (action === 'invite_mint') {
    /* ⚠️ Do not fall back with `|| 1`: if max is 0/blank/non-numeric, report bad_max explicitly rather than silently issuing a code with max=1 */
    const max = parseInt(body.max, 10);
    if (!Number.isFinite(max) || max < 1 || max > 1000) return json({ ok: false, error: 'bad_max', msg: '可用次数限 1-1000' }, 400);
    let code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) code = randInviteCode();
    if (code.length < 4 || code.length > 16) return json({ ok: false, error: 'bad_code', msg: '自定义邀请码须 4-16 位字母数字' }, 400);
    if (await kv.get('inv:' + code)) return json({ ok: false, error: 'invite_exists', msg: '该邀请码已存在' }, 409);
    if (await kv.get('inv2e:' + code)) return json({ ok: false, error: 'invite_exists', msg: '该邀请码已被用户邀请码占用' }, 409);
    /* vipDays (her 10/1 beta-code semantics): >0 = registering with this code automatically grants N days of membership; 0/blank = registration-only code with no membership */
    const vipDays = parseInt(body.vipDays, 10);
    const rec = { max: max, used: 0, created: Date.now() };
    rec.vipDays = Number.isFinite(vipDays) && vipDays > 0 ? Math.min(vipDays, 3650) : 0;
    await kv.put('inv:' + code, JSON.stringify(rec));
    await audit(kv, 'invite_mint', { code: code, max: max, vipDays: rec.vipDays || 0 });
    return json({ ok: true, code: code, max: max, vipDays: rec.vipDays || 0 });
  }

  /* ---------- revoke invite code ---------- */
  if (action === 'invite_revoke') {
    const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return json({ ok: false, error: 'bad_code', msg: '缺少邀请码' }, 400);
    await kv.delete('inv:' + code);
    return json({ ok: true, code: code });
  }

  /* ---------- grant/renew membership (she grants it manually here after receiving a transfer; tier pricing is her business decision, the panel only handles duration) ---------- */
  if (action === 'vip_grant') {
    const acct = String(body.acct || '').trim().toLowerCase();
    if (!isAcct(acct)) return json({ ok: false, error: 'bad_acct', msg: '账号格式：邮箱' }, 400);
    const permanent = !!body.permanent;   // She decided on 10/1: the site owner gets permanent membership — expire uses a huge value (year 2286), so all checks (expire > now) need zero changes
    const days = permanent ? 1 : parseInt(body.days, 10);
    if (!Number.isFinite(days) || days < 1 || days > 3650) return json({ ok: false, error: 'bad_days', msg: '会员天数限 1-3650' }, 400);
    if (!(await kv.get(userKeyOf(acct)))) return json({ ok: false, error: 'no_user', msg: '该账号还没注册（会员只开给已注册账号）' }, 404);
    let cur = null;
    try { cur = JSON.parse((await kv.get('vip:' + acct)) || 'null'); } catch (e) {}
    /* If not expired, extend from the current expiry (renewal loses nothing); if expired/new grant, start from now; permanent = overwrite directly with the huge value */
    const now = Date.now();
    const prevExpire = (cur && cur.expire) || 0;
    const active = !permanent && prevExpire > now && prevExpire < VIP_PERMANENT_EXPIRE;
    const base = active ? prevExpire : now;
    const prevTierDays = active ? vipTierDays(cur) : 0;
    const planDays = permanent ? 0 : Math.max(days, prevTierDays);
    const plan = permanent ? 'permanent' : (planDays <= 7 ? 'week' : (planDays <= 30 ? 'month' : 'quarter'));
    /* fullUntil = end of the full-quota period: a 7-day renewal adds no full-quota period, and buying another 7 days after expiry does not carry over the smaller tier. */
    let prevFullUntil = Number((cur && cur.fullUntil) || 0);
    if (!prevFullUntil && active && prevTierDays > 7) {
      prevFullUntil = Math.min(prevExpire, now + prevTierDays * 86400000);
    }
    const fullUntil = permanent ? 0 : (days > 7 ? (base + days * 86400000) : prevFullUntil);
    /* A permanent membership cannot be downgraded by a finite-term grant: keep the original record and just append an audit entry (the panel will indicate no change). */
    if (!permanent && cur && cur.expire >= VIP_PERMANENT_EXPIRE) {
      await audit(kv, 'vip_grant_skipped', { acct: acct, days: days, permanent: false, reason: 'already_permanent' });
      return json({ ok: true, acct: acct, permanent: true, expire: cur.expire, daysLeft: null,
        msg: '该账号已是永久会员，本次有限期发放已跳过（未降档）' });
    }
    const rec = {
      type: 'base',                                        // Single membership tier (she decided: free → basic membership, no complex tiers)
      expire: permanent ? VIP_PERMANENT_EXPIRE : base + days * 86400000,
      plan: plan,
      planDays: planDays,
      fullUntil: fullUntil,
      grantedAt: (cur && cur.grantedAt) || now,
      note: permanent ? (String(body.note || '').slice(0, 90) + ' [永久]').slice(0, 100) : String(body.note || '').slice(0, 100),
    };
    await kv.put('vip:' + acct, JSON.stringify(rec));
    /* Audit: distinguish "new grant / renewal / changed to permanent" — the only clue when reconciling accounts later */
    const prevLeft = cur && cur.expire ? Math.ceil((cur.expire - Date.now()) / 86400000) : null;
    const kind = permanent ? 'set_permanent' : (cur && cur.expire > Date.now() ? 'renew' : 'grant');
    await audit(kv, 'vip_' + kind, {
      acct: acct, days: permanent ? 0 : days, permanent: permanent,
      expire: rec.expire, prevDaysLeft: prevLeft, note: rec.note || '',
    });
    return json({ ok: true, acct: acct, permanent: permanent, expire: rec.expire, daysLeft: permanent ? null : Math.ceil((rec.expire - Date.now()) / 86400000) });
  }

  /* ---------- revoke membership ---------- */
  if (action === 'vip_revoke') {
    const acct = String(body.acct || '').trim().toLowerCase();
    if (!acct) return json({ ok: false, error: 'bad_acct', msg: '缺少账号' }, 400);
    /* Look at the original value before revoking so the audit records clearly "what state the revoked membership was in" (otherwise there is no way to trace it later) */
    let prev = null;
    try { prev = JSON.parse((await kv.get('vip:' + acct)) || 'null'); } catch (e) {}
    await kv.delete('vip:' + acct);
    await audit(kv, 'vip_revoke', {
      acct: acct,
      hadVip: !!(prev && prev.expire),
      prevExpire: (prev && prev.expire) || 0,
      prevNote: (prev && prev.note) || '',
    });
    return json({ ok: true, acct: acct });
  }

  /* ---------- manually mark real human/probe (10/5 P3; she wanted to override the automatic verdict herself) ----------
     Store manual:<acct> = 1 (real human) / 0 (probe). Passing clear:1 deletes the mark and returns to automatic detection. */
  /* ---------- clean up probe accounts (10/6 11:35, she wanted a "one-click cleanup button")----------------
     ⚠️ **Irreversible**: actually deletes KV keys. Hence three safeguards:
       ① Default **dryRun**, returning only "the list of keys to delete + count" so she can review before deciding;
       ② Real deletion requires `confirm:'DELETE_PROBES'` to be passed back, and the front-end dialog requires her to type the confirmation manually;
       ③ Audit is written throughout (who deleted how many and when).
     Cleanup uses probeCleanEligible, stricter than the panel verdict: name clues can participate in deletion only when there are zero learning signals;
     an explicit src:'probe' can still be cleaned up, while accounts manually marked "real human" are always excluded.
     Also clear the AI counter keys under these account names, otherwise the account is deleted but the counters remain and the overview cost is inflated. */
  if (action === 'probe_clean') {
    const _tp = Date.now();
     /* Reuse overview's signal aggregation, but final account deletion must additionally pass probeCleanEligible — never rely on verdict alone. */
    const userKeys = await listAll(kv, 'user:');
    const _uRecs = await kvGetMany(kv, userKeys);          // 10/6 concurrent reads (previously N serial reads)
    const users = [];
    userKeys.forEach((name, _ui) => {
      const acct = bareAcct(name, 5);   /* 10/16: strip the email's e: prefix (same convention as overview) */
      let created = null, src = '';
      try {
        const rec = JSON.parse(_uRecs[_ui] || '{}') || {};
        created = rec.created || null;
        src = rec.src === 'probe' ? 'probe' : (rec.src === 'real' ? 'real' : '');
      } catch (e) {}
      users.push({ acct: acct, created: created, src: src });
    });
    const usageMonth = await aggPeriod(kv, 'aiqmv:', monthKeyUTC(new Date()));
    const judged = await judgeAccounts(kv, users, usageMonth);
    const createdOf = {};
    users.forEach(u => { createdOf[u.acct] = u.created || 0; });
    /* 10/11: delete at most CLEAN_LIMIT per request. Reason: deleting one probe = deleting 5 base keys + scanning 6 AI counter prefixes,
       and when probes pile up into the hundreds a single request burns a lot of the KV write quota — she blew through it on both 10/5 and 10/6 (free tier 1000 writes/day).
       Delete in ascending created order (oldest first); clicking a few times naturally clears the backlog without repeatedly deleting the same batch each time. */
    const CLEAN_LIMIT = 20;
     const probes = judged.filter(u => u.probeCleanEligible).map(u => u.acct);
    probes.sort((a, b) => (createdOf[a] || 0) - (createdOf[b] || 0));
    if (String(body.confirm || '') !== 'DELETE_PROBES') {
      return json({ ok: true, dryRun: true, count: probes.length, accts: probes.slice(0, 300),
        tookMs: Date.now() - _tp, kvReads: _kvReads, limit: CLEAN_LIMIT });
    }
    if (!probes.length) return json({ ok: true, deleted: 0, keys: 0, remaining: 0, note: '没有判定为探针的账号' });
    let batch = probes.slice(0, CLEAN_LIMIT);
    /* The last root may never have its role key deleted even if misclassified as a probe, otherwise the backend can be permanently locked out (when ADMIN_KEY is not configured).
       This only skips deletion and does not change the cleanup of other probes. */
    const rootKeys = await listAll(kv, 'role:');
    const rootAccts = [];
    for (const k of rootKeys) {
      try { if ((await kv.get(k)) === 'root') rootAccts.push(k.slice(5)); } catch (e) {}
    }
    batch = batch.filter(a => !(rootAccts.length <= 1 && rootAccts.indexOf(a) >= 0));
    if (!batch.length) return json({ ok: true, deleted: 0, keys: 0, remaining: probes.length, note: '候选账号含最后一位系统管理员，已跳过清理' });
    let deleted = 0, keys = 0;
    let inviteKeys = [], feedbackKeys = [];
    try { inviteKeys = await listAll(kv, 'inv2e:'); } catch (e) {}
    try { feedbackKeys = await listAll(kv, 'fb:'); } catch (e) {}
    for (const a of batch) {
      for (const k of [userKeyOf(a), 'vip:' + a, 'manual:' + a, 'role:' + a, 'bind:' + a,
                       'invst:' + a, 'fail:' + a, 'ecfail:' + a, 'ec:' + a,
                       'ec_cd:' + a, 'ec_lock:' + a]) {
        try { if (await kv.get(k)) { await kv.delete(k); keys++; } } catch (e) {}
      }
      try { await rotateAuthGen(kv, a); keys++; } catch (e) {}
      for (const name of inviteKeys) {
        let owner = '';
        try { owner = String((await kv.get(name)) || ''); } catch (e) {}
        if (owner !== a) continue;
        try { await kv.delete(name); keys++; } catch (e) {}
      }
      for (const name of feedbackKeys) {
        let rec = null;
        try { rec = JSON.parse((await kv.get(name)) || 'null'); } catch (e) {}
        if (!rec || rec.acct !== a) continue;
        try { await kv.delete(name); keys++; } catch (e) {}
        const imgKey = 'fbimg:' + String(name).slice(3);
        try { if (await kv.get(imgKey)) { await kv.delete(imgKey); keys++; } } catch (e) {}
      }
      deleted++;
    }
    /* Per-account AI counter keys (keys look like <prefix>:<acct>:…) — scan once per prefix, not 6 rounds per account.
       ⚠️ Prefixes must exactly match what ai.js writes: aiqa today (48h) / aiqwv week / aiqmv month / aiqmo mock-exam month /
          aiqt writing correction / aiqm minute-level rate limit. **Site-wide aiq / aiqip carry no account and are not touched.** */
    let sessionKeys = [], emailCodeKeys = [];
    try { sessionKeys = await listAll(kv, 'sess:'); } catch (e) {}
    try { emailCodeKeys = await listAll(kv, 'ec_d:'); } catch (e) {}
    for (const name of sessionKeys) {
      let owner = '';
      try { owner = JSON.parse((await kv.get(name)) || 'null'); } catch (e) {}
      owner = owner && owner.acct ? owner.acct : '';
      if (!set[owner]) continue;
      try { await kv.delete(name); keys++; } catch (e) {}
    }
    for (const name of emailCodeKeys) {
      const parts = name.split(':');
      const owner = parts.length >= 2 ? parts[1] : '';
      if (!set[owner]) continue;
      try { await kv.delete(name); keys++; } catch (e) {}
    }
    for (const prefix of ['aiqa:', 'aiqw:', 'aiqwv:', 'aiqmv:', 'aiqmo:', 'aiqv2:', 'aiqtask:', 'aiqt:', 'aiqm:']) {
      let names = [];
      try { names = await listAll(kv, prefix); } catch (e) { continue; }
      for (const name of names) {
        const parts = name.split(':');
        if (parts.length >= 2 && set[parts[1]]) { try { await kv.delete(name); keys++; } catch (e) {} }
      }
    }
    await audit(kv, 'probe_clean', { deleted: deleted, keys: keys, remaining: probes.length - batch.length });
    return json({ ok: true, deleted: deleted, keys: keys,
      remaining: probes.length - batch.length, limit: CLEAN_LIMIT });
  }

  if (action === 'judge_set') {
    const acct = String(body.acct || '').trim().toLowerCase();
    if (!isAcct(acct)) return json({ ok: false, error: 'bad_acct', msg: '账号格式：邮箱' }, 400);
    if (body.clear) {
      await kv.delete('manual:' + acct);
      await audit(kv, 'judge_clear', { acct: acct });
      return json({ ok: true, acct: acct, manual: null });
    }
    const isReal = (body.verdict === 'real' || body.verdict === 1 || body.verdict === '1') ? 1 : 0;
    await kv.put('manual:' + acct, String(isReal));
    await audit(kv, isReal ? 'judge_mark_real' : 'judge_mark_probe', { acct: acct });
    return json({ ok: true, acct: acct, manual: isReal });
  }

  /* ⭐ 10/21 three-tier roles · assign/cancel administrator (role_set)───────────────────────────
     Role definitions (locked, not to be changed on our own):
       · Ordinary user = existing registered candidates, the default when there is no role key
       · teacher = administrator (institution teacher), assigned by a system administrator; read-only access to bound students' study data and submissions
       · root = system administrator (the site owner herself)
     The only write entry point is here; /api/roles is read-only.
     KV write volume: normally 1 write (role:<acct>, a delete when canceling) + 1 audit = 2 writes per click, no polling. */
  if (action === 'role_set') {
    const acct = String(body.acct || '').trim().toLowerCase();
    const role = String(body.role || '').trim().toLowerCase();
    if (!isAcct(acct)) return json({ ok: false, error: 'bad_acct', msg: '账号格式：邮箱' }, 400);
    if (role && role !== 'teacher' && role !== 'root') {
      return json({ ok: false, error: 'bad_role', msg: '角色只能是 teacher（管理员）或 root（系统管理员）' }, 400);
    }
    /* Only authorize registered accounts: prevents a typo in an email from creating an "administrator" nobody can ever log into */
    if (!(await kv.get(userKeyOf(acct)))) {
      return json({ ok: false, error: 'no_user', msg: '该邮箱还没注册（角色只能给已注册账号）' }, 404);
    }
    let prev = '';
    try { prev = String((await kv.get('role:' + acct)) || ''); } catch (e) {}
    /* Demoting the last root to teacher is also a loss of permission: not only "canceling a role" must be blocked,
       demotion must go through the same last-root protection. */
    if (prev === 'root' && role && role !== 'root') {
      const keys = await listAll(kv, 'role:');
      let roots = 0;
      for (const k of keys) {
        try { if ((await kv.get(k)) === 'root') roots++; } catch (e) {}
      }
      if (roots <= 1) {
        return json({ ok: false, error: 'last_root', msg: '不能取消最后一个系统管理员；请先指定另一位系统管理员' }, 409);
      }
    }
    if (!role) {
      /* Cancel: delete the role key. Keep the bound list — it persists for future re-authorization and does not need re-entry;
         but without a role the list has no effect whatsoever (/api/roles checks the role first, then the list). */
      if (prev === 'root') {
        /* Foolproofing: canceling the last root disables the entire root panel and API;
           with ADMIN_KEY unconfigured there is even no recovery entry point — an irreversible loss of permission. */
        const keys = await listAll(kv, 'role:');
        let roots = 0;
        for (const k of keys) {
          try { if ((await kv.get(k)) === 'root') roots++; } catch (e) {}
        }
        if (roots <= 1) {
          return json({ ok: false, error: 'last_root', msg: '不能取消最后一个系统管理员；请先指定另一位系统管理员' }, 409);
        }
      }
      await kv.delete('role:' + acct);
      await audit(kv, 'role_revoke', { acct: acct, prev: prev || '', keptBind: true });
      return json({ ok: true, acct: acct, role: '' });
    }
    await kv.put('role:' + acct, role);
    await audit(kv, 'role_set', { acct: acct, role: role, prev: prev || '' });
    return json({ ok: true, acct: acct, role: role });
  }

  /* ⭐ 10/21 three-tier roles · maintain an administrator's bound student list (bind_set)────────────────────
     Whole-list overwrite semantics (front end sends the full array): passing [] = clear. Deduplicate + at most 50 entries + must be valid emails.
     Only accounts **currently actually administrators** may have a list, to avoid orphaned data from "create list first, authorize later".
     KV write volume: 1 write (bind:<acct>, a delete for an empty array) + 1 audit. */
  if (action === 'bind_set') {
    const acct = String(body.acct || '').trim().toLowerCase();
    if (!isAcct(acct)) return json({ ok: false, error: 'bad_acct', msg: '账号格式：邮箱' }, 400);
    let cur = '';
    try { cur = String((await kv.get('role:' + acct)) || ''); } catch (e) {}
    if (cur !== 'teacher' && cur !== 'root') {
      return json({ ok: false, error: 'bad_role', msg: '这个账号还不是管理员，先设角色再绑学生' }, 400);
    }
    const raw = Array.isArray(body.students) ? body.students : [];
    const list = [];
    for (const s of raw) {
      const e = String(s || '').trim().toLowerCase();
      if (!e) continue;
      if (!isAcct(e)) return json({ ok: false, error: 'bad_student', msg: '学生账号格式：邮箱（' + e.slice(0, 40) + '）' }, 400);
      if (e === acct) return json({ ok: false, error: 'bad_student', msg: '不能把自己绑成自己的学生' }, 400);
      if (list.indexOf(e) < 0) list.push(e);
    }
    if (list.length > 50) return json({ ok: false, error: 'too_many', msg: '一个管理员最多绑 50 个学生' }, 400);
    if (!list.length) await kv.delete('bind:' + acct);
    else await kv.put('bind:' + acct, JSON.stringify(list));
    await audit(kv, 'bind_set', { acct: acct, count: list.length, students: list.slice(0, 50).join(',') });
    return json({ ok: true, acct: acct, students: list });
  }

  /* ⭐ 11-14 third batch "two-page handover rules" · permission config read/write (perm_get / perm_set)──────────
     Config key permcfg = { user:{14 bool keys}, teacher:{14 bool keys} }, whole-config overwrite semantics.
     Sole validation authority = roles.js's PERM_DEFAULTS (the key set must match it key by key; missing/extra/non-bool values are all rejected).
     🔴 The root tier is **structurally locked**: it is not part of the config shape and is rejected outright if passed — root is always all true.
     🔴 Fail closed: a failed write validation never partially writes; on the read side (roles.js action=perm) a broken config falls back to the entire default table.
     KV write volume: perm_set is 1 write per click (permcfg) + 1 audit = 2, the same order as role_set.
     perm_get is zero writes and 1 read. */
  if (action === 'perm_get') {
    /* Share one validator with /api/roles?action=perm: if the config is broken, both sides fall back to the full default table and never use it partially */
    const p = await loadPermCfg(kv);
    return json({
      ok: true,
      cfg: p.cfg,
      source: p.source,
      hasCfg: p.hasCfg,     // Distinguish "never saved" from "saved but broken, defaults currently in effect"
      defaults: PERM_DEFAULTS
    });
  }

  if (action === 'perm_set') {
    const incoming = body.cfg;
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
      return json({ ok: false, error: 'bad_cfg', msg: '配置形状不对（要 user/teacher 两档整份矩阵）' }, 400);
    }
    const clean = {};
    for (const r of ['user', 'teacher']) {
      const src = incoming[r];
      if (!src || typeof src !== 'object' || Array.isArray(src)) {
        return json({ ok: false, error: 'bad_cfg', msg: '缺少 ' + (r === 'user' ? '普通用户' : '机构教师') + ' 档' }, 400);
      }
      const dst = {};
      for (const k of Object.keys(PERM_DEFAULTS[r])) {
        if (typeof src[k] !== 'boolean') {
          return json({ ok: false, error: 'bad_cfg', msg: '权限点 ' + k + ' 的值必须是 开/关' }, 400);
        }
        dst[k] = src[k];
      }
      if (Object.keys(src).length !== Object.keys(PERM_DEFAULTS[r]).length) {
        return json({ ok: false, error: 'bad_cfg', msg: '权限点清单与系统口径不一致（有多/有少）' }, 400);
      }
      clean[r] = dst;
    }
    if (incoming.root !== undefined) {
      return json({ ok: false, error: 'root_locked', msg: '系统管理员档是锁死的，不能配置' }, 400);
    }
    await kv.put('permcfg', JSON.stringify(clean));
    /* Audit details: record a per-key diff (relative to the default table) so the audit page can show directly "what was changed" */
    const diffs = [];
    for (const r of ['user', 'teacher']) {
      for (const k of Object.keys(PERM_DEFAULTS[r])) {
        if (clean[r][k] !== PERM_DEFAULTS[r][k]) diffs.push(r + '.' + k + '=' + (clean[r][k] ? 'on' : 'off'));
      }
    }
    await audit(kv, 'perm_set', { diffs: diffs.join(','), n: diffs.length });
    return json({ ok: true, cfg: clean, source: 'config', changed: diffs.length });
  }

  /* ---------- operation audit list (10/5 P3)---------- */
  if (action === 'audit_list') {
    const keys = await listAll(kv, 'audit:');
    const list = [];
    for (const name of keys) {
      try {
        const v = JSON.parse((await kv.get(name)) || 'null');
        if (v && v.ts) list.push(v);
      } catch (e) {}
    }
    list.sort((a, b) => b.ts - a.ts);          // Newest first
    return json({ ok: true, audits: list.slice(0, 200) });   // Return at most 200 at a time, enough for her to review
  }

  /* ---------- feedback (10/2)----------
     ⚠️ Always whitelist the id before assembling a key: the id in fb:<id> comes from user input; only [0-9a-f-]{1,64} is allowed,
        blocking constructions like '../' or 'a:b' that would write the key into another namespace. */
  const fbId = () => {
    const s = String(body.id || '').trim();
    return /^[0-9a-f-]{1,64}$/i.test(s) ? s : '';
  };

  if (action === 'fb_list') {
    const keys = await listAll(kv, 'fb:');
    const list = [];
    for (const name of keys) {
      try {
        const v = JSON.parse((await kv.get(name)) || 'null');
        if (v && v.id) list.push(v);
      } catch (e) {}
    }
    list.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    return json({ ok: true, feedbacks: list, unread: list.filter((v) => !v.read).length });
  }

  if (action === 'fb_get') {
    const id = fbId();
    if (!id) return json({ ok: false, error: 'bad_id', msg: '缺少/非法 id' }, 400);
    let rec = null;
    try { rec = JSON.parse((await kv.get('fb:' + id)) || 'null'); } catch (e) {}
    if (!rec) return json({ ok: false, error: 'not_found', msg: '反馈不存在或已删除' }, 404);
    let imgs = [];
    if (rec.imgs) {
      try { imgs = JSON.parse((await kv.get('fbimg:' + id)) || '[]') || []; } catch (e) {}
    }
    return json({ ok: true, fb: rec, imgs: imgs });
  }

  if (action === 'fb_read') {
    const id = fbId();
    if (!id) return json({ ok: false, error: 'bad_id', msg: '缺少/非法 id' }, 400);
    let rec = null;
    try { rec = JSON.parse((await kv.get('fb:' + id)) || 'null'); } catch (e) {}
    if (!rec) return json({ ok: false, error: 'not_found', msg: '反馈不存在或已删除' }, 404);
    rec.read = body.read ? 1 : 0;
    await kv.put('fb:' + id, JSON.stringify(rec));
    return json({ ok: true, id: id, read: rec.read });
  }

  if (action === 'fb_del') {
    const id = fbId();
    if (!id) return json({ ok: false, error: 'bad_id', msg: '缺少/非法 id' }, 400);
    await kv.delete('fb:' + id);
    await kv.delete('fbimg:' + id);
    return json({ ok: true, id: id });
  }

  return json({ ok: false, error: 'bad_action', msg: '未知 action' }, 400);
}
