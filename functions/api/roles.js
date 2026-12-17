// Cloudflare Pages Function: /api/roles — three-tier role permissions (regular user / admin (institution teacher) / system administrator)
//
// ⭐ 2026-10-21 she approved (the mentor requires every system to have at least three permission tiers, with superiors able to assign and revoke subordinates):
//   Regular user = existing registered test takers (default when role is absent)
//   Admin (institution teacher) = assigned by the system administrator; can bind student accounts and read-only view students' learning data and practice submissions;
//                       does not take part in system configuration and cannot change any account's permissions
//   System administrator = existing owner console admin.html; can assign/revoke admins, grant/revoke membership, determine account identity, view the operations overview
//
// ⚠️ Roles **do not go into DATA**: DATA is uploaded to the cloud as a whole and can be overwritten by cloud sync (users can edit local data) → permissions must be stored server-side only.
//   Role writes happen only at the moment of granting/revoking in the owner console (role_set / bind_set in functions/api/admin.js);
//   this file is **read-only**, zero KV writes → adds no pressure on the 1000 writes/day limit.
//
// KV keys (SYNC_KV):
//   role:<email>       'teacher' | 'root'         — key absent = regular user
//   bind:<teacherEmail> ["student@x.com", ...]    — array of student emails bound to this admin
//
// Endpoints (auth rules identical to /api/sync: X-Session header → sess:<token> → email):
//   GET  /api/roles?action=me        → { ok, acct, role }
//   GET  /api/roles?action=students  → { ok, students:[{email,nickname,lastActive}] }
//        returns only email + last active time (nickname is always an empty string; since 10-22 the list no longer reads student blobs);
//        **never returns any learning data**.
//   GET  /api/roles?action=perm      → { ok, acct, role, mine:{...}, all:{ user:{...}, teacher:{...}, root:{...} }, source }
//        (11-14 batch 2 "identity rules") returns the **currently effective permission matrix** — 14 real action points in the owner console
//        × three roles. Configurable since 11-14 batch 3: reads KV config key permcfg (written by admin.js perm_set),
//        unreadable / corrupt / empty → fail closed, fall back wholesale to this table (PERM_DEFAULTS).
//   GET  /api/roles?view=<email>     → teacher views a student (read-only; must be in own bind list)
//        response carries only whitelisted fields: score records (score and time) / study duration (by module) / vocabulary mastery (word counts by level) /
//       raw speaking and writing submissions (needed for teaching feedback). **Never pass through DATA wholesale**, never return token / settings / relayToken.
//
// 🔴 Security iron rule (fail closed): no credentials, token parse failure, unreadable role, any uncaught exception → always treated as no permission;
//   never "allow if not found". This file contains no path that writes student data.
//
// Account format: directly reuse ACCT_RE and acctKey() from /api/auth (**do not rewrite the regex in this file**,
//   historically three copies drifted out of sync → 401 → token cleared).

import { ACCT_RE, acctKey, readSession } from './auth.js';
import { corsHeaders, preflight } from './_cors.js';

const CORS_OPTS = { methods: 'GET, POST, OPTIONS' };

/* Decode email from X-Session; any exception returns an empty string (fail closed) */
async function sessionEmail(request, env) {
  const sess = await readSession(env.SYNC_KV, request, null, false);
  return sess ? sess.acct : '';
}

/* Read role. Only two valid values recognized; anything else (including read failure) is treated as regular user — elevation requires an explicit write from the owner console, never inference */
async function roleOf(kv, email) {
  if (!email) return '';
  try {
    const r = String((await kv.get('role:' + email)) || '');
    return (r === 'teacher' || r === 'root') ? r : '';
  } catch (e) { return ''; }
}

/* Read bound student list (keep only valid emails, dedupe, cap at 50) */
async function bindOf(kv, email) {
  if (!email) return [];
  try {
    const arr = JSON.parse((await kv.get('bind:' + email)) || '[]');
    if (!Array.isArray(arr)) return [];
    const out = [];
    for (const x of arr) {
      const e = String(x || '').trim().toLowerCase();
      if (!ACCT_RE.test(e) || out.indexOf(e) >= 0) continue;
      out.push(e);
      if (out.length >= 50) break;
    }
    return out;
  } catch (e) { return []; }
}

/* Email account → cloud data key (same family as acctKey() in /api/auth; the data key is written by /api/sync) */
function syncKeyOf(email) { return 'sync:e:' + String(email || '').trim().toLowerCase(); }
function metaKeyOf(email) { return 'meta:e:' + String(email || '').trim().toLowerCase(); }

/* ── Default permission matrix (11-14 batch 2 "identity rules") ────────────────
   14 permission points = existing actions in functions/api/admin.js (of overview / probe_clean / invite_mint /
   invite_revoke / vip_grant / vip_revoke / price_set / price_clear / role_set / bind_set /
   audit_list / fb_list / fb_get / fb_read / judge_set / fb_del, the 14 actually exposed in the owner console UI,
   matching mockup ADMIN-PERM-3 one-to-one), zero inventions.
   Default policy (the three-tier definition she approved on 10-21 + the 11-14 mockup):
     user    = all off (least privilege, fail closed)
     teacher = read-only in three places: view overview / view operation audit / read feedback (consistent with teacher.html's read-only role,
               does not take part in system configuration, cannot change any account's permissions — price/role/vip/delete are all excluded)
     root    = all true (structurally locked; this tier cannot be changed in the config UI)
   🔴 This table is read-only, hardcoded, and not stored in KV — once later configurability (batch 3) lands in KV, this table downgrades to the fallback default;
      until then it is the sole authority. role_set / bind_set behavior is unchanged word for word.
      Since 11-14 batch 3 this table is exported for admin.js to reuse (perm_set validation / perm_get returning the default matrix),
      guaranteeing there is only one source for the "default policy". */
export const PERM_DEFAULTS = {
  user: {
    overview: false, probe_clean: false,
    invite_mint: false, invite_revoke: false,
    vip_grant: false, vip_revoke: false, price_set: false,
    role_set: false, bind_set: false,
    audit_list: false,
    fb_get: false, fb_read: false, judge_set: false, fb_del: false
  },
  teacher: {
    overview: true, probe_clean: false,
    invite_mint: false, invite_revoke: false,
    vip_grant: false, vip_revoke: false, price_set: false,
    role_set: false, bind_set: false,
    audit_list: true,
    fb_get: true, fb_read: false, judge_set: false, fb_del: false
  },
  root: {
    overview: true, probe_clean: true,
    invite_mint: true, invite_revoke: true,
    vip_grant: true, vip_revoke: true, price_set: true,
    role_set: true, bind_set: true,
    audit_list: true,
    fb_get: true, fb_read: true, judge_set: true, fb_del: true
  }
};

/* ── Permission config read and validation (11-14 batch 3 "both pages follow the rules") ────────────────────────
   Config key permcfg (written by admin.js perm_set) shape: { user:{14 keys bool}, teacher:{14 keys bool} }.
   🔴 Validation rules (fail closed; if any rule fails, discard the whole config → fall back to PERM_DEFAULTS):
     · not valid JSON / not an object → discard
     · missing the user or teacher tier → discard (config must be "complete"; a partial config is not used at all)
     · key set does not exactly match PERM_DEFAULTS (extra or missing keys are both bad) → discard
     · any value is not a boolean → discard
     · root is never in the config (structurally locked; ignored even if present)
   🔴 Unreadable (no key) is not an error — the default state of configurability is "no config has been written".
   ⚠️ Adds one KV read each time: only when the config key exists. KV reads have no daily hard limit (only writes do, 1000/day), so acceptable. */
const PERM_CFG_KEY = 'permcfg';
export function parsePermCfg(raw) {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    if (!o.user || !o.teacher || typeof o.user !== 'object' || typeof o.teacher !== 'object') return null;
    const out = {};
    for (const r of ['user', 'teacher']) {
      const src = o[r], dst = {};
      for (const k of Object.keys(PERM_DEFAULTS[r])) {
        if (typeof src[k] !== 'boolean') return null;      // Missing key / non-bool → discard whole config
        dst[k] = src[k];
      }
      if (Object.keys(src).length !== Object.keys(PERM_DEFAULTS[r]).length) return null;  // Extra key → discard whole config
      out[r] = dst;
    }
    return out;
  } catch (e) { return null; }
}
export async function loadPermCfg(kv) {
  let raw = null;
  try { raw = await kv.get(PERM_CFG_KEY); } catch (e) { raw = null; }   // Read failure also treated as no config (fail closed fallback)
  const cfg = parsePermCfg(raw);
  return { cfg: cfg, source: cfg ? 'config' : 'defaults', hasCfg: !!raw };
}
function effectiveMatrix(cfg) {
  return {
    user: cfg ? cfg.user : PERM_DEFAULTS.user,
    teacher: cfg ? cfg.teacher : PERM_DEFAULTS.teacher,
    root: PERM_DEFAULTS.root,                            // root is always all-true and never in config
  };
}

/* ── Whitelist view builder (teacher views student) ──────────────────────────────────────────
   Only these four categories are carried, every field listed explicitly — no Object.assign(data), no wholesale pass-through. */
function buildView(D) {
  const arr = (v) => Array.isArray(v) ? v : [];
  const num = (v) => (typeof v === 'number' && isFinite(v)) ? v : (isFinite(parseFloat(v)) ? parseFloat(v) : null);
  const day = (s) => String(s || '').slice(0, 10);

  /* ① Score records: mock exams (auto-recorded from the question bank + manual entries), AI writing grading */
  const mock = arr(D.mockRecords).filter(r => r && r.date).slice(0, 60).map(r => ({
    date: day(r.date),
    type: String(r.type || ''),
    granularity: String(r.granularity || ''),
    overall: (r.overall != null && isFinite(Number(r.overall))) ? Number(r.overall) : null,
    parts: arr(r.parts).slice(0, 8).map(p => ({
      label: String((p && p.label) || ''),
      correct: Number((p && p.correct) || 0),
      total: Number((p && p.total) || 0),
    })),
    usedSec: Number(r.usedSec || 0),
  }));
  const manual = arr(D.scores).filter(s => s && s.date).slice(0, 30).map(s => ({
    date: day(s.date),
    listening: num(s.listening), reading: num(s.reading), writing: num(s.writing), speaking: num(s.speaking),
  }));
  const writing = arr(D.writingScores).filter(w => w && w.date).slice(0, 40).map(w => {
    const res = (w.result && typeof w.result === 'object') ? w.result : null;
    return {
      date: day(w.date),
      title: String(w.tplTitle || w.topic || w.type || ''),
      overall: (res && res.overall != null && isFinite(Number(res.overall))) ? Number(res.overall) : null,
      hasEssay: !!(w.essay && String(w.essay).trim()),
    };
  });

  /* ② Study duration: aggregated by module + last-7-days total (sessions is the only source persisted from the timer) */
  const sessions = arr(D.sessions).filter(s => s && s.startTs);
  const byModule = {};
  let totalSec = 0;
  const nowMs = Date.now();
  let weekSec = 0;
  for (const s of sessions) {
    const sec = Number(s.durationSec || 0);
    if (!(sec > 0)) continue;
    const name = String(s.moduleName || s.moduleId || '其他').slice(0, 20);
    byModule[name] = (byModule[name] || 0) + sec;
    totalSec += sec;
    if (nowMs - Number(s.startTs || 0) <= 7 * 86400000) weekSec += sec;
  }
  const time = {
    totalMinutes: Math.round(totalSec / 60),
    weekMinutes: Math.round(weekSec / 60),
    byModule: Object.keys(byModule)
      .map(k => ({ module: k, minutes: Math.round(byModule[k] / 60) }))
      .filter(x => x.minutes > 0)
      .sort((a, b) => b.minutes - a.minutes)
      .slice(0, 12),
  };

  /* ③ Vocabulary mastery: **only per-level word count stats are sent, not word-by-word** (what she/the teacher wants is mastery, not the word list) */
  const words = arr(D.words).filter(w => w && w.en);
  const levelNames = ['0 新词', '1', '2', '3', '4', '5', '6', '7 长期'];
  const lv = [0, 0, 0, 0, 0, 0, 0, 0];
  let clearedN = 0, dueN = 0;
  const today = (function () {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  })();
  for (const w of words) {
    let L = Number(w.level);
    if (!isFinite(L)) L = 0;
    L = Math.max(0, Math.min(7, Math.round(L)));
    lv[L]++;
    if (w.cleared === true) clearedN++;
    if (w.nextReview && String(w.nextReview) <= today) dueN++;
  }
  const vocab = {
    total: words.length,
    cleared: clearedN,
    dueToday: dueN,
    levels: lv.map((count, i) => ({ level: i, name: levelNames[i], count: count })),
  };

  /* ④ Raw practice submissions: speaking (answer to each question-bank item) + writing (graded essays)
     ⚠️ These two contain raw text and are essential for teacher grading; nothing beyond them is given. */
  const subs = [];
  for (const s of arr(D.speaking)) {
    if (!s || !s.answers || typeof s.answers !== 'object') continue;
    const title = String(s.titleZh || s.titleEn || s.id || '').slice(0, 60);
    for (const k of Object.keys(s.answers)) {
      const a = s.answers[k];
      if (!a || typeof a !== 'object') continue;
      const text = String(a.text || '').trim();
      if (!text) continue;
      subs.push({
        kind: 'speaking',
        part: (k === 'p2') ? 'P2' : String(s.type || 'P1'),
        title: (k === 'p2') ? title : (title + ' · 第 ' + (parseInt(k, 10) + 1) + ' 题'),
        ts: Number(a.ts || 0),
        text: text.slice(0, 4000),
      });
    }
  }
  for (const w of arr(D.writingScores)) {
    if (!w) continue;
    const essay = String(w.essay || '').trim();
    if (!essay) continue;
    subs.push({
      kind: 'writing',
      part: String(w.mode === 'template' ? '模板' : (w.type || 'Task')),
      title: String(w.tplTitle || w.topic || '写作提交').slice(0, 60),
      ts: Date.parse(String(w.date || '').replace(/-/g, '/')) || 0,
      text: essay.slice(0, 8000),
    });
  }
  subs.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const submissions = subs.slice(0, 120);

  return { scores: { mock: mock, manual: manual, writing: writing }, time: time, vocab: vocab, submissions: submissions };
}

export async function onRequest(context) {
  const { request, env } = context;
  const json = (obj, status) => new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({
      'content-type': 'application/json; charset=utf-8',
      // 🔴 Roles must take effect immediately on revocation: if cached, the entry would linger after an admin is revoked → explicitly no-store
      'cache-control': 'no-store',
    }, corsHeaders(request, env, CORS_OPTS)),
  });
  if (request.method === 'OPTIONS') return preflight(request, env, CORS_OPTS);
  if (request.method !== 'GET' && request.method !== 'POST') {
    return json({ ok: false, error: 'method not allowed' }, 405);
  }

  try {
    if (!env || !env.SYNC_KV) return json({ ok: false, error: 'kv_not_bound', msg: '云端存储未绑定（SYNC_KV）' }, 503);

    const url = new URL(request.url);
    const acct = await sessionEmail(request, env);
    /* No credentials / token expired / parse failure → 401 (same rules as /api/sync; the frontend uses this to return to the login page) */
    if (!acct) return json({ ok: false, error: 'unauthorized', msg: '未登录或登录已过期，请重新登录' }, 401);

    const kv = env.SYNC_KV;
    const role = await roleOf(kv, acct);

    const action = String(url.searchParams.get('action') || '').trim();
    const viewEmail = String(url.searchParams.get('view') || '').trim().toLowerCase();

    /* ── Own role (used site-wide after login to decide which entry points show; regular users may call it too, returns role:'user') ── */
    if (action === 'me' || (!action && !viewEmail)) {
      return json({ ok: true, acct: acct, role: role || 'user' });
    }

    /* ── Permission matrix (added in 11-14 batch 2 / wired to config in batch 3): available to any logged-in user, returns "own tier + full matrix" ──
       Reads KV config key permcfg (written by admin.js perm_set) → validates → if broken/empty, falls back wholesale to PERM_DEFAULTS.
       The root tier is always all-true (structurally locked); source indicates whether the effective matrix comes from config or defaults. */
    if (action === 'perm') {
      const p = await loadPermCfg(kv);
      const mat = effectiveMatrix(p.cfg);
      return json({
        ok: true,
        acct: acct,
        role: role || 'user',
        mine: mat[role || 'user'] || mat.user,
        all: { user: mat.user, teacher: mat.teacher, root: mat.root },
        source: p.source
      });
    }

    /* Everything below requires teacher / root — regular users get 403 (fail closed; never allow just because the role couldn't be read) */
    if (!role) return json({ ok: false, error: 'forbidden', msg: '没有查看权限' }, 403);

    /* ── Bound student list: returns only email + last active, no learning data ──
       🔴 10-22 batch 2 (the "Recommendation ④" she approved): **the list does not read student cloud blobs**.
       The first version fetched each student's sync blob once to get the nickname (already MB-scale) → 50 students = 50 large IOs, guaranteed timeout.
       Now the list gives only "email + last active time"; the frontend displays the email prefix as the nickname;
       the real nickname is returned in view=<email> (which reads the full data anyway, so it comes for free).
       The meta / user keys are both tiny keys of a few dozen bytes; reading them is cheap. */
    if (action === 'students') {
      const list = await bindOf(kv, acct);
      const out = [];
      for (const e of list) {
        let lastActive = 0;
        try {
          const mRaw = await kv.get(metaKeyOf(e));
          if (mRaw) { const m = JSON.parse(mRaw); lastActive = Number(m && m.ts) || 0; }
        } catch (err) { /* Failure to read last active time doesn't affect the list */ }
        try {
          if (!lastActive) {
            /* No meta (never uploaded) → fall back to registration time so the list doesn't show "—" */
            const u = JSON.parse((await kv.get(acctKey(e))) || 'null');
            lastActive = Number(u && u.created) || 0;
          }
        } catch (err) {}
        out.push({ email: e, nickname: '', lastActive: lastActive });
      }
      return json({ ok: true, acct: acct, role: role, students: out });
    }

    /* ── Teacher views student (read-only) ── */
    if (viewEmail) {
      if (!ACCT_RE.test(viewEmail)) return json({ ok: false, error: 'bad_acct', msg: '学生账号格式不对' }, 400);
      const allowed = await bindOf(kv, acct);
      /* 🔴 Check the binding first: anyone not on own list gets 403, root included —
         "the more detailed the view, the lower the tier": the system administrator sees the operations overview, not students' raw text. */
      if (allowed.indexOf(viewEmail) < 0) {
        return json({ ok: false, error: 'forbidden', msg: '这个学生不在你的名单里' }, 403);
      }
      const raw = await kv.get(syncKeyOf(viewEmail));
      if (!raw) return json({ ok: false, error: 'no_data', msg: '这个学生还没有云端学习数据' }, 404);
      let D = null;
      try {
        const o = JSON.parse(raw);
        D = (o && o.data && typeof o.data === 'object') ? o.data : null;
      } catch (e) { D = null; }
      /* Unparseable = no trustworthy data → do not return a half-built view (fail closed) */
      if (!D) return json({ ok: false, error: 'bad_data', msg: '学生数据暂时读不出来，稍后再试' }, 502);

      const view = buildView(D);
      const nick = (D.settings && typeof D.settings.name === 'string') ? String(D.settings.name).slice(0, 40) : '';
      return json({
        ok: true,
        student: { email: viewEmail, nickname: nick },
        scores: view.scores,
        time: view.time,
        vocab: view.vocab,
        submissions: view.submissions,
        generatedAt: Date.now(),
      });
    }

    return json({ ok: false, error: 'bad_action', msg: '未知 action' }, 400);
  } catch (err) {
    /* 🔴 fail closed: any exception is treated as no permission; never "allow on error" */
    return json({ ok: false, error: 'forbidden', msg: '没有查看权限' }, 403);
  }
}
