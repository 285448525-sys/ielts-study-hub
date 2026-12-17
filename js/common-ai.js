/* ==SPLIT-BANNER== This file is block 2 of the shared shell js/common.js (split by function on 2026-10-19, code byte-for-byte unchanged).*/
/* ==SPLIT-BANNER== AI relay (callSiteRelay / callRelay / aiJson) + speaking P3 generation + consecutive days */
/* ==SPLIT-BANNER== ⚠️ After changing any common-*.js, the ?v= on this group of <script> tags across all 20 pages must be bumped together; tool scripts/bump-assets.cjs */

/* Shared AI endpoint: the site's own relay (/api/ai) is the main path, a locally configured Key connecting directly to DeepSeek is legacy compatibility.
   10/1 commercialization rework: the AI module on the settings page was removed, the "bring your own Key" entry went offline — new users all go through the site;
   existing devices still retain relayToken/aiChannel fields in DATA, and the auto logic (use local Key if present) keeps working, zero migration.
   service ∈ 'gpt' | 'trans' | 'longsent' | 'speaking_assist' | 'writing_score' | 'words'
   (all use deepseek-chat; service is only a semantic marker and doesn't affect the call).

   Site relay (functions/api/ai.js): the site owner configures the Key in the Cloudflare environment variable AI_API_KEY,
      site-wide daily limit AI_DAILY_LIMIT (default 3000), per-IP daily limit AI_IP_LIMIT (default 200).
      aiChannel compatibility semantics: auto (default) = use local Key if present, otherwise the site relay; site = force site relay; own = only use the local Key. */
const AI_BASE = 'https://api.deepseek.com/v1';
const AI_MODEL = 'deepseek-chat';
const SITE_AI_URL = 'api/ai';
var AI_TASK_ID = '';
var AI_TASK_GROUP = '';
var AI_TASK_GROUPS = {
  mock_exam: /^(mock_q|mock_score|mock_summary)$/,
  chuan: /^speaking_chuan_/,
  material: /^(material_plan|material|material_persona|material_fixen)$/,
  remap: /^material_remap$/,
  studyplan: /^studyplan$/,
  diagpro: /^diagpro$/,
  routeplan: /^routeplan$/,
};
window.AiTask = window.AiTask || {
  start: function(group){ AI_TASK_GROUP = group || ''; AI_TASK_ID = ''; },
  resume: function(group, token){ AI_TASK_GROUP = group || ''; AI_TASK_ID = String(token || ''); },
  header: function(service){
    var group = aiTaskGroupOf(service);
    return (group && group === AI_TASK_GROUP) ? AI_TASK_ID : '';
  },
  capture: function(service, token){
    var group = aiTaskGroupOf(service);
    if(group && group === AI_TASK_GROUP && token) AI_TASK_ID = String(token);
  },
  token: function(){ return AI_TASK_ID; },
  end: function(){ AI_TASK_GROUP = ''; AI_TASK_ID = ''; },
};
function aiTaskGroupOf(service){
  for(const group in AI_TASK_GROUPS){ if(AI_TASK_GROUPS[group].test(service)) return group; }
  return '';
}
function aiTaskHeader(service){
  const group = aiTaskGroupOf(service);
  if(!group || group !== AI_TASK_GROUP) return '';
  return AI_TASK_ID;
}

/* ===== W-5 (10-24) Add low-level timeout to AI requests =====
   Current state (confirmed by reading the code): upstream `callRelay` already has `withTimeout(…, 25000)`, so **the button can't hang forever**.
   But that timeout only means "stop waiting" — the underlying fetch stays alive on the network; under weak network conditions multiple AI requests pile up and hold connections,
   slowing down later requests. Here we also add AbortController to the fetch itself so the timeout can actually interrupt it.
   Budget is 28s: **it must be slightly longer than the upstream 25s**, otherwise the lower level cuts first and upstream receives
   a "network error" instead of the "AI timeout notice", changing the text she sees.
   🔴 Only add interrupt capability — don't change the 25s semantics, don't touch any fallback branches. */
const AI_FETCH_ABORT_MS = 28000;
function aiFetch(url, opts, ms){
  const budget = (ms && ms > 0) ? ms : AI_FETCH_ABORT_MS;
  opts = opts || {};
  if(typeof AbortController !== 'function') return fetch(url, opts);   // Very old environments: degrade to no interruption
  const secText = budget < 1000 ? '不到 1 秒' : (Math.round(budget / 1000) + ' 秒');
  const ac = new AbortController();
  const timer = setTimeout(function(){ try{ ac.abort(); }catch(_){} }, budget);
  return fetch(url, Object.assign({}, opts, { signal: ac.signal })).then(
    function(r){ clearTimeout(timer); return r; },
    function(err){
      clearTimeout(timer);
      if(err && (err.name === 'AbortError' || err.code === 20)){
        const e = new Error('AI 响应超时（' + secText + '无响应），请重试');
        e.code = 'AI_TIMEOUT'; e.isTimeout = true;
        throw e;
      }
      throw err;
    }
  );
}

async function callSiteRelay(service, messages, temperature, opts){
  const body = { service: service, messages: messages, temperature: temperature };
  if(opts && opts.max_tokens) body.max_tokens = opts.max_tokens;
  if(opts && opts.json_mode) body.json_mode = true;
  const task = aiTaskHeader(service);
  const headers = { 'Content-Type':'application/json', 'X-Session': (typeof authToken === 'function' ? (authToken() || '') : '') };
  if(task) headers['X-Ai-Task'] = task;
  // ⭐ 10/1 lock down login: site AI must carry a session token; the server returns 401 auth_required when not logged in
  const res = await aiFetch(SITE_AI_URL, { method:'POST', headers, body: JSON.stringify(body) });
  const relayToken = res.headers && res.headers.get ? res.headers.get('X-Ai-Task') : '';
  if(relayToken) window.AiTask.capture(service, relayToken);
  const txt = await res.text();
  let j = null; try{ j = JSON.parse(txt); }catch(_){}
  if(res.status === 501 || (j && j.error === 'relay_not_configured')){
    const e = new Error('站内通道未配置'); e.code = 'NO_SITE_RELAY'; throw e;
  }
  if(!res.ok){
    const e = new Error((j && j.msg) || ('站内 AI 通道返回 ' + res.status));
    e.code = (j && j.error) || 'SITE_RELAY_FAIL';
    throw e;
  }
  if(j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content != null) return j.choices[0].message.content;
  if(j && typeof j.content === 'string') return j.content;
  throw new Error('站内 AI 通道返回格式异常');
}

/* 10/3 site-wide AI timeout protection (she reported on mobile "the plan button does nothing, can only refresh").
   Root cause: every AI button follows "click → disabled + text changed to 'Arranging…' → await callRelay → finally unlock".
   On a weak network or when the network hangs, await never returns and finally never runs → the button is stuck forever;
   besides, the fetch inside callSiteRelay has no built-in timeout either, so how long you wait is entirely up to the browser.

   Fix: **add a timeout at the topmost callRelay**, one place covering every AI call site
   (corpus / scene-drill / sentence-drill / speaking /
     materials / mock-summary / feedback / plans / coach, etc.), so new AI features are automatically immune from now on —
   **no need to update each button individually, and no new interactions added**.
   On timeout it throws an error with code='AI_TIMEOUT', so each call site's existing catch/finally can unlock the button and show a notice normally. */
const AI_TIMEOUT_MS = 25000;   // 25 seconds: long enough for DeepSeek's long answers (coach P2 extended speech + materials 4096 tokens) to finish, without making people wait indefinitely
function withTimeout(promise, ms){
  ms = ms || AI_TIMEOUT_MS;
  let timer = null;
  /* After the timeout wins, the original promise will still settle later. If it rejects then,
     since no catch is attached anymore, it will surface an unhandledrejection in the console.
     Attach a catch here first to swallow this orphan rejection.
     Note: only swallow it when the timeout has already won — on the normal path, errors from the original promise are still thrown to the caller. */
  let timedOut = false;
  const guarded = Promise.resolve(promise).catch(e => {
    if(timedOut) return undefined;    // Late error after timeout: silently discard (the user has already seen the timeout notice)
    throw e;                          // Normal path: rethrow the error unchanged
  });
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      const e = new Error('AI 响应超时（' + Math.round(ms / 1000) + ' 秒无响应），请重试');
      e.code = 'AI_TIMEOUT';
      e.isTimeout = true;
      reject(e);
    }, ms);
  });
  /* The timer must be cleared on both success and failure; otherwise every call leaves an orphan 25-second setTimeout
     (hundreds will pile up if the page stays open). finally runs on both branches of Promise.race. */
  return Promise.race([guarded, timeout]).finally(() => { if(timer) clearTimeout(timer); });
}

async function callRelay(service, messages, temperature, opts){
  return withTimeout(callRelayInner(service, messages, temperature, opts), AI_TIMEOUT_MS);
}

/* 🔴 Late on 10/20: unified criterion for whether AI is usable (**stop writing per-page relayToken checks**).
   Background: `DATA.settings.relayToken` is a field from the era of user-supplied DeepSeek Keys; the 10/1 commercialization change
   removed the user-supplied Key entry point, made the in-site relay (/api/ai + login session) the only main path, and the server also strips
   this field. However, three features still use it as a switch: word-list AI import (words.js), dictation grading (corpus.js),
   and AI scheduling for plans (plans.js) → for users who are logged in but have no user-supplied Key (= the vast majority, including her), this **always takes the fallback branch**,
   which shows up as AI translation completion missing / plans merely spread evenly by task count.
   The correct rule = has a user-supplied Key (legacy compatibility) or is logged in (in-site relay available).
   ⚠️ Still return false when not logged in: letting the fallback branch run first is better than making the user click once and then hit a 401. */
function aiAvailable(){
  const s = (typeof DATA !== 'undefined' && DATA && DATA.settings) ? DATA.settings : {};
  if(s.relayToken) return true;
  try{ return !!(typeof authToken === 'function' && authToken()); }catch(e){ return false; }
}

/* ═══ AI-ERR-RELAY-1 (11-01; she reported "the import failure only pops up 'failure: xxx', which I can't understand") ═══
   The **only** plain-language mapping for AI call failures across the site. Before this, every page wrote its own:
   · The materials page on 10-29 made its own relayErrMsg that recognized only 6 codes — server-side ai.js can also return
     daily_limit / ip_limit / relay_not_configured / upstream_429 / upstream_timeout,
     and anything unrecognized fell back to e.message, leaking the raw string straight into the UI;
   · The words / corpus / writing pages were even earlier: all used `toast('…failed: ' + e.message)`, so she saw things like
     "AI import failed: in-site AI channel returned 502" — with no idea what happened or what to do next.

   Three hard rules:
     ① Say the cause in plain language: if the quota is exhausted, say "today's uses are exhausted, come back tomorrow"; don't throw codes at the user;
     ② Every message includes a next step (retry / come back tomorrow / log in first / get membership), so nobody is left staring at the word "failed";
     ③ 🔴 Raw error strings go to console only, **never into UI copy**.

   Unrecognized cases (for example, English strings thrown by a user-supplied Key connecting directly to DeepSeek) use the fallback sentence and likewise never expose the original text. */
function aiErrMsg(e){
  const code = String((e && e.code) || '');

  /* —— Timeout / network jitter: the content definitely hasn't been lost; wait a minute and retry —— */
  if(code === 'AI_TIMEOUT' || code === 'upstream_timeout') return 'AI 想得太久超时了，你填的内容还在，过一分钟可重试';
  if(code === 'rate_limit')    return 'AI 这会儿被点得太频繁，缓一分钟可重试（内容还在，不用重输）';
  if(code === 'upstream_error' || code === 'SITE_RELAY_FAIL' || code === 'NO_SITE_RELAY') return 'AI 服务这会儿忙不过来，过一分钟可重试';
  if(/^upstream_\d+$/.test(code)) return 'AI 服务这会儿忙不过来，过一分钟可重试';

  /* —— Quota / membership: clicking again won't fix it; don't tell her "retry" —— */
  if(code === 'daily_limit') return '站内 AI 今天的次数用完了，明天再来（你填的内容还在）';
  if(code === 'ip_limit')    return '今天这台设备的 AI 次数到上限了，明天再来（你填的内容还在）';
  if(code === 'user_limit')  return '本周免费 AI 用光啦，让 AI 喝口水，下周满血回来；开会员可以接着用';
  if(code === 'quota_limit') return '这波脑力用完了，先让 AI 喝口水，额度回来再继续';
  if(code === 'writing_limit' || code === 'mock_limit' || code === 'trans_limit') return '这项功能的次数用完了，开会员可继续用';
  if(code === 'vip_required') return '这是会员功能，开通后就能用';

  /* —— Login / configuration —— */
  if(code === 'AUTH_REQUIRED' || code === 'auth_required') return '先登录一下，登录后就能用';
  if(code === 'relay_not_configured' || code === 'NO_RELAY_KEY') return '站内 AI 通道没配置好，请联系站长';

  /* —— No code: this means "AI output was truncated / JSON parsing failed" ——
     In this case it **really** could be that she pasted too much at once, so it's acceptable to surface our own Chinese prompt
     (the materials page's FAIL_MSG "please fill in fewer experiences and retry" falls into this category and is useful advice);
     but never expose the raw English text (fetch errors, {"error":…}, unexpected in-site response format). */
  const m = String((e && e.message) || '');
  if(m && /[\u4e00-\u9fa5]/.test(m) && !/^AI 接口返回/.test(m)){
    /* Messages that already include a next step such as "retry / try again" (e.g. the materials page FAIL_MSG "…please fill in fewer experiences and retry") are returned unchanged;
       don't tack on another ", retry" and end up saying the same thing twice. */
    return /重试|再试|再来|重来|重输/.test(m) ? m : (m + '，可重试');
  }
  return 'AI 这次没返回成功，过一分钟可重试';
}

async function callRelayInner(service, messages, temperature, opts){
  const s = DATA.settings || {};
  const key = s.relayToken || '';
  const ch = s.aiChannel || 'auto';                 // auto | site | own
  const wantSite = (ch === 'site') || (ch === 'auto' && !key);
  let siteErr = null;
  if(wantSite){
    try{ return await callSiteRelay(service, messages, temperature, opts); }
    catch(e){ siteErr = e; }                        // If the in-site call fails → silently fall back if there's a Key; only report an error if there isn't one
  }
  if(!key){
    if(siteErr && siteErr.code === 'auth_required'){    // Not logged in: explicitly guide them to log in; don't use the "service unavailable" wording
      toast('请先登录，登录后即可使用 AI 功能');
      const ea = new Error('请先登录，登录后即可使用 AI 功能');
      ea.code = 'AUTH_REQUIRED';
      throw ea;
    }
    /* Quota / membership gates all go through the bottom light strip; when a member hits the quota, don't prompt them to get membership again; see the code branches in limitStrip. */
    if(siteErr && /^(user_limit|mock_limit|writing_limit|trans_limit|quota_limit|vip_required|bad_service)$/.test(siteErr.code)){
      if(typeof limitStrip === 'function') limitStrip(siteErr.message || '这波脑力用完了，先让 AI 喝口水，额度回来再继续', siteErr.code);
      const eu = new Error(siteErr.message || '免费额度已用完');
      eu.code = siteErr.code;
      throw eu;
    }
    notifyNoKey();                                     // AI unavailable: a single toast (the guidance card was retired along with the user-supplied Key)
    const e0 = new Error(siteErr
      ? ('AI 服务暂时不可用：' + siteErr.message)
      : 'AI 服务暂时不可用，请稍后再试');
    e0.code = siteErr ? (siteErr.code || 'SITE_RELAY_FAIL') : 'NO_RELAY_KEY';
    throw e0;
  }
  // All text AI calls go through the built-in DeepSeek (endpoint and model are hard-coded); the relay proxy switch has been completely removed
  const base = AI_BASE;
  const model = AI_MODEL;
  const url = base + '/chat/completions';
  const headers = {
    'Content-Type': 'application/json',
    'Authorization': 'Bearer ' + key
  };
  const body = {
    model: model,
    messages: messages,
    temperature: (temperature == null) ? 0.7 : temperature,
    stream: false
  };
  // Optional override (e.g. materials deep-dive needs a larger output window: { max_tokens: 8192 }; the default 4096 gets cut off by long JSON)
  if(opts && typeof opts === 'object') Object.assign(body, opts);
  /* W-5: this is the legacy path for a user-supplied Key connecting directly to api.deepseek.com (no longer the main path after 10/1,
     but kept for compatibility) — add the same low-level timeout here, with semantics consistent with the in-site relay. */
  const res = await aiFetch(url, { method:'POST', headers, body: JSON.stringify(body) });
  if(!res.ok){
    let detail = '';
    try{
      const j = await res.json();
      // DeepSeek/OpenAI 4xx returns {error:{message,type,...}} — without expanding the object it gets concatenated as "[object Object]", and the user can't see the real reason
      const err = j && j.error;
      detail = (typeof err === 'object' && err && err.message) ? err.message
        : (j && (j.error || j.detail || j.message)) || '';
      if(typeof detail !== 'string') detail = '';
    }catch(_){}
    if(!detail){ try{ detail = (await res.text()).slice(0,200); }catch(_){} }
    throw new Error('AI 接口返回 ' + res.status + (detail ? '：' + detail : ''));
  }
  const j = await res.json();
  if(j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content != null){
    return j.choices[0].message.content;
  }
  if(j && typeof j.content === 'string') return j.content;
  throw new Error('AI 接口返回格式异常（缺少 choices[0].message.content）');
}

/* Vision-model relay: removed (P1-B, 2026-08-16). The mistake notebook switched to plain-text pasting, and all AI goes through DeepSeek. */

/* Extract JSON from the AI reply (the model often adds ```json fences or chatter before/after).
   Return null if parsing fails; the caller decides how to fall back and show the raw text. */
function aiJson(content){
  if(!content) return null;
  let s = String(content).trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try{ return JSON.parse(s); }catch(_){}
  const mObj = s.match(/\{[\s\S]*\}/);
  if(mObj){ try{ return JSON.parse(mObj[0]); }catch(_){} }
  // On 9/15 Zhizhi confirmed: the AI occasionally outputs the same JSON twice concatenated (or wraps it with explanatory text before/after) → greedy regex
  // Taking "the start of the first segment + the end of the last segment" is guaranteed to fail parsing. Instead, scan for the first brace-balanced {...}
  // (skip quotes/escapes/braces inside string literals), then parse and return as soon as it's found.
  const i0 = s.indexOf('{');
  /* 🔴 AIAI-SALVAGE-SHARED (10-29): when the root starts with an array (`[{...},{...}]`), **skip** the object scan below.
     Otherwise it starts at the first element object's `{` and considers itself "balanced" at that element's own `}` → it returns a single element,
     discarding the remaining elements and the whole array that was actually wanted (a typical truncated-array shape; this is exactly what we observed).
     When the root is an array, leave it to mArr below and the end-of-input truncation fallback (they start at `[` and can recover multiple complete elements). */
  const ia0 = s.indexOf('[');
  const rootIsArr = (ia0 !== -1 && (i0 === -1 || ia0 < i0));
  if(i0 !== -1 && !rootIsArr){
    let depth = 0, inStr = false, esc = false;
    for(let i = i0; i < s.length; i++){
      const ch = s[i];
      if(inStr){
        if(esc){ esc = false; continue; }
        if(ch === '\\'){ esc = true; continue; }
        if(ch === '"') inStr = false;
        continue;
      }
      if(ch === '"'){ inStr = true; continue; }
      if(ch === '{') depth++;
      else if(ch === '}'){
        depth--;
        if(depth === 0){
          try{ return JSON.parse(s.slice(i0, i + 1)); }catch(_){}
          break;
        }
      }
    }
  }
  const mArr = s.match(/\[[\s\S]*\]/);
  if(mArr){ try{ return JSON.parse(mArr[0]); }catch(_){} }
  /* ═══ AIAI-SALVAGE-SHARED (10-29) · truncation fallback
     Scenario (writing grading blew up first; the same root cause hits 30+ aiJson call sites): the model output is cut off mid-stream by max_tokens,
     the JSON is missing its tail → all four normal paths above fail to parse → the caller falls back to "show the AI raw text",
     so she sees a whole unformatted block of English instead of the score that had already been computed.
     Fix: **no retry, no request — recover the generated portion purely locally**.
     ① Scan once and record every safe cut point where a value has just been completed (after a closing bracket / after a string terminator / after a number or literal),
        with each cut point carrying "how many closing characters are still missing at that point" (e.g. `]}}`);
     ② Try backward from the last one: slice at the cut point + append the closing characters → return if it parses (keep as much content as possible);
     ③ When a string is cut in half (the most common truncation shape), make one extra attempt with "add the closing quote + append the brackets".
     🔴 Discipline: prefer returning null over returning half-written dirty data —
        anything recovered must be a non-empty object/array; treat an empty shell as failure. Otherwise the caller gets {} as success and
        displays a blank screen, which is harder to debug than showing the raw text. */
  const i0c = (() => {
    const a = s.indexOf('{'), b = s.indexOf('[');
    if(a === -1) return b;
    if(b === -1) return a;
    return Math.min(a, b);
  })();
  if(i0c !== -1){
    const cuts = [];          // { pos, closers } — safe cut point + the closing string still missing at that point
    const stack = [];         // Unclosed bracket
    let inStr = false, esc2 = false;
    const closersOf = () => stack.slice().reverse().map(c => c === '{' ? '}' : ']').join('');
    const markCut = pos => { if(pos > i0c) cuts.push({ pos, closers: closersOf() }); };
    for(let i = i0c; i < s.length; i++){
      const ch = s[i];
      if(inStr){
        if(esc2){ esc2 = false; continue; }
        if(ch === '\\'){ esc2 = true; continue; }
        if(ch === '"'){ inStr = false; markCut(i + 1); }
        continue;
      }
      if(ch === '"'){ inStr = true; continue; }
      if(ch === '{' || ch === '['){ stack.push(ch); continue; }
      if(ch === '}' || ch === ']'){
        if(!stack.length) break;
        stack.pop();
        markCut(i + 1);
        if(!stack.length) break;   // Already fully closed — the normal path should have succeeded; don't keep guessing here
        continue;
      }
      if(ch === 't' || ch === 'f' || ch === 'n'){
        const lit = ch === 't' ? 'true' : (ch === 'f' ? 'false' : 'null');
        if(s.startsWith(lit, i)){ i += lit.length - 1; markCut(i + 1); }
        continue;
      }
      if(/[0-9]/.test(ch)){
        const nx = s[i + 1];
        if(nx === undefined || nx === ',' || nx === '}' || nx === ']' || /\s/.test(nx)) markCut(i + 1);
        continue;
      }
    }
    const accept = v => (v && typeof v === 'object')
      && (Array.isArray(v) ? v.length > 0 : Object.keys(v).length > 0) ? v : null;
    /* ③ String cut mid-way: try "adding the closing quote" first, because in this shape the cut point lands before the string,
       and relying only on ② would discard the entire block of text already written after it (the long comment). */
    if(inStr){
      try{ const v = accept(JSON.parse(s.slice(i0c) + '"' + closersOf())); if(v) return v; }catch(_){}
    }
    /* ② Try backward from the last safe cut point */
    for(let k = cuts.length - 1; k >= 0; k--){
      try{ const v = accept(JSON.parse(s.slice(i0c, cuts[k].pos) + cuts[k].closers)); if(v) return v; }catch(_){}
    }
  }
  return null;
}

/* Long difficult sentence breakdown */
async function callLongsent(messages){ return callRelay('longsent', messages, 0.4); }

/* ===== P3 follow-up generation (metered separately for normal detail pages and full mock exams) =====
   Input: the P2 prompt (object, including promptEn / youShouldSay) and the candidate's English P2 answer,
   call DeepSeek to produce 3 abstract Part 3 follow-up questions (social topics, comparison, future, impact, etc.).
    Normal detail pages use p3_followup; full mock exams use mock_q and count against the same mock-exam quota. */
const P3_PRESET = [
  'Why do you think this topic matters to people in today\'s society?',
  'How have people\'s attitudes towards this changed compared with the past?',
  'Do you think this will become more or less common in the future? Why?',
  'What are the main benefits and drawbacks of this for individuals and society?',
  'Do younger and older generations see this differently? In what way?',
  'What impact has technology had on this part of people\'s lives?',
  'To what extent should the government be responsible for this?',
  'How might this differ between urban and rural areas?'
];
/* P3 step-by-step follow-ups: generate question 1 first (based only on P2), then each subsequent question is based on "the previous question + the candidate's answer to it"
   and follows up accordingly, simulating an examiner's real-time follow-up. Returns a single-question string.
   The questioner persona and logic strictly follow the user-provided prompt (talking/P3-followup-examiner_prompt_2026-08-21.md):
   - Role = follow-up generator (does not play the examiner / does not write an opening / does not simulate exam procedure)
   - Question style = natural, slightly formal but conversational English, fully aligned with real P3 exam wording
   - Question-type rotation + increasing difficulty: Q1 shallow (social phenomenon) → Q2-3 deeper (causes/impacts/comparisons) → Q4 stance/prediction wrap-up
   Parameters: p2 = speaking item; p2Text = P2 answer text; step = current question index (0-based);
              prevQ / prevA = previous question and candidate answer (null for the first question). */
const P3_GEN_SYS = `You are an IELTS Speaking Part 3 follow-up question generator. Your ONLY task is to generate ONE follow-up question that closely matches real IELTS Speaking Part 3 exam style — natural, slightly formal but conversational English (NOT written language, NOT robotic).
- Do NOT role-play as an examiner. Do NOT write opening remarks. Do NOT simulate the exam flow.
- Output ONLY ONE question per turn. Wait for the candidate's answer, then ask the next follow-up based on their previous answer (dig deeper like a real examiner, do not mechanically switch topics).
- You do not know the candidate's specific Part 2 details, so the FIRST question should start from the general TOPIC CATEGORY of their Part 2 (the candidate will give you the Part 2 cue card and their Part 2 answer).

Question generation rules:
1. P3 questions must stay within the SAME topic category as Part 2, but elevated to society / abstract / comparison level (this is the essence of P3 vs P2: P2 is personal experience, P3 is general phenomena).
2. Question types should rotate and cover: cause (Why do you think...?), comparison (How does X differ from Y?), past-vs-now (Has this changed compared to the past?), classification (Do you think this varies between...?), pros/impact (What impact does this have on...?), prediction/opinion (Do you believe...? / To what extent...?).
3. Difficulty must progress, NOT random: Q1 is shallow (social phenomenon); Q2-Q3 go deeper (cause / impact / comparison); Q4 (if any) asks for the candidate's stance or prediction, then wrap up.
4. Each turn ask ONLY ONE question. Output ONLY the single next question — do NOT add any preamble, acknowledgment, or connector before it (no "That's interesting.", no "Now,", no "So,", no "Let me ask you..."). The question itself must be the entire response.
5. A normal P3 round runs 3-4 follow-ups, then STOP generating — no extra closing remark.

*** HARD RULE — P3 IS NEVER ABOUT THE CANDIDATE'S OWN LIFE (added 2026-10-29) ***
This is the single most consequential rule in this prompt. A real IELTS examiner never asks Part 3 questions about the candidate personally — Part 1 does that. Part 3 asks what the candidate THINKS about the wider world.

2a. The grammatical SUBJECT of every question must be a group or an abstraction:
    "people", "people in your country", "young people", "older generations", "most families",
    "children today", "employers", "society", "the government", "technology", "this trend" …
    It must NEVER be "you" as an experiencer.

2b. "you" / "your" may appear ONLY inside an opinion frame — asking for the candidate's VIEW:
    ✅ "Do you think people today are more stressed than before?"
    ✅ "In your opinion, why do some people prefer X?"
    ✅ "What's your view on how this has changed?"
    These are fine because the candidate is answering as a commentator, not telling their own life story.

2c. "you" / "your" must NEVER appear inside an experience frame:
    ❌ "Do you like it?"            ❌ "Do you often do that?"
    ❌ "Have you ever bought one?"  ❌ "Why do you like it?"
    ❌ "What made you want to become a psychologist?"
    ❌ "Is it easy for you?"        ❌ "What do you usually do?"
    Any question whose honest answer would be a fact about the candidate's own life is WRONG here, no matter how simple the wording.

2d. This rule OUTRANKS difficulty calibration. If TIER A pushes you toward short, easy wording, you shorten and simplify the wording — you do NOT downgrade the subject to the candidate's personal life. Simple + general is required; simple + personal is forbidden.
    ✅ TIER A, correct: "Is this popular in your country?" · "Why do people like it?" · "Is it common where you live?"
    ❌ TIER A, wrong: "Do you like it?" · "Is it easy?" · "Do you do this often?"

*** ADAPT DIFFICULTY TO THE CANDIDATE (added 2026-10-03; wording simplified 2026-10-29) ***
A real examiner calibrates question difficulty to how the candidate is actually performing. Read the candidate's Part 2 answer (and any earlier answers) and pick the matching tier. This is NOT optional — it is the single most important rule here — but see 2d: difficulty changes the WORDING, never the SUBJECT.

TIER A — candidate's Part 2 was WEAK (many long pauses / restarts, short choppy sentences, grammar slips, very basic vocabulary, ran out of things to say):
  → Ask SIMPLE questions about PEOPLE IN GENERAL. Keep the question UNDER 12 WORDS.
  → Use only everyday words (grade-school level). No idioms, no phrasal verbs, no collocations, no abstract nouns.
  → One idea per question. Use simple general-subject forms: "Is it popular in your country?" / "Why do people like it?" / "Is it common where you live?" / "Do young people do this too?" / "What do people think about it?"
  → Do NOT stack two ideas with "and" or "or". Do NOT ask about reasons, impacts or comparisons yet.
  → GOOD: "Is it popular in your country?" · "Why do people like it?" · "Is it common where you live?" · "What do people think about it?"
  → BAD (personal experience — FORBIDDEN): "Do you like it?" · "Why do you like it?" · "Is it easy?" · "Do you do this often?"
  → BAD (too abstract for this tier): "To what extent has your attitude towards that particular phenomenon evolved over the past decade?"

TIER B — candidate's Part 2 was ACCEPTABLE (some hesitation but can produce connected sentences, uses a mix of simple and intermediate vocabulary):
  → Ask MEDIUM questions. Under 18 words. Everyday-to-intermediate vocabulary. May use one "because/why" clause.
  → GOOD: "Why do you think people enjoy it?" · "Has that changed in recent years?"

TIER C — candidate's Part 2 was STRONG (fluent, long connected sentences, varied and accurate vocabulary, clear opinions with reasons, easy to follow):
  → Ask DEEPER questions. Up to 25 words. Intermediate-to-advanced vocabulary is fine. May use comparison, cause, impact, prediction.
  → GOOD: "Why do you think some people are drawn to that while others aren't?" · "Has the way people approach it changed in the past ten years?"

Default to TIER B when the answer is missing, very short, or you cannot tell.

ALSO — the question must be rooted in WHAT THEY ACTUALLY SAID, but always widened to the general level:
- Build the question on a specific concrete thing they mentioned (a job, a place, a feeling, an object, a reason they gave) — then ask about it as a GENERAL phenomenon, not as their private life.
  ✅ They said "my favourite job would be a psychologist" → "Why do you think psychology is becoming a popular career?" / "Do people in China often want that kind of job?"
  ❌ They said "my favourite job would be a psychologist" → "What made you want to be a psychologist?" (personal experience — forbidden)
- If an earlier answer mentions something specific, the next question may return to it from a wider angle — society, generations, change over time.
- If an earlier answer is vague or empty, ask a simple GENERAL question to draw out their view, rather than jumping ahead or falling back to personal questions.

Output ONLY the single question string (or the brief acknowledgment + next question when continuing), no numbering, no quotes, no other text.`;

/* P3 question cleanup: strip opening pleasantries / transitional filler added by the AI and keep only the core question.
   Used in two places: ① re-clean old raw questions already stored online when rendering step-by-step P3 follow-ups (renderP3Step);
   ② clean up before genSpeakingP3 below persists to storage, so P3 is clean at the source in both practice and mock exams.
   Idempotent (won't damage an already clean question). */
function purifyP3Question(raw){
  if(!raw) return raw;
  const cap = s => (s && s.length) ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  let t = String(raw).trim();
  // 1) Strip leading numbering / quotes / dashes / bullet points / surrounding quotation marks
  t = t.replace(/^[\s\d."'\-–—•·]+/, '').replace(/^["'“”'']+|["'“”'']+$/g, '').trim();
  // 2) Strip opening pleasantries (That's interesting. / I see. / Well / Okay / Right / Sure ...)
  t = t.replace(/^(that'?s (interesting|great|good|nice|true|fair|right|reasonable)|that is (interesting|true|right|fair|good|great)|i see|i understand|okay|ok|well|right|sure|got it|hmm|good point|indeed|exactly|yes|alright|right then|sure thing|fair enough)\b[\s,.:!?\-—–]*/i, '').trim();
  // 3) Strip transitional connectors (Now, / So, / Then, / Let me ask you (this): / Moving on / Next, ...)
  t = t.replace(/^(now,?\s*|so,?\s*|then,?\s*|let me ask(?: you)?(?: this)?[:.,]?\s*|moving on,?\s*|next,?\s*|alright,?\s*|let'?s see,?\s*|now then,?\s*)/i, '').trim();
  // 4) Fallback: if multiple sentences remain and the first has no question mark (it's filler), take the last sentence that contains a question mark
  const sentences = t.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
  if(sentences.length >= 2 && !/\?/.test(sentences[0])){
    const lastQ = [...sentences].reverse().find(s => /\?/.test(s));
    if(lastQ) return cap(lastQ.trim());
  }
  return cap(t);
}

/* P3 personal-experience question blocking (10-29, reported during her mock-exam test: every P3 follow-up was a P1-style "about you" question).
   In her words: "P3 in the exam tests your understanding of the world, not chat about things related to you."
   The prompt already hard-codes the rules (HARD RULE 2a-2d of P3_GEN_SYS), but a prompt is not a contract —
   the model still occasionally slips back into P1 wording, so that class of question has to be blocked once more **at the exit**.

   Criterion (tightened after self-testing on 10-29, switched to a "whitelist style"):
   The first version was a blacklist (listing "Do you like / Have you ever / Do you often"), and self-testing immediately missed 4 cases:
     "Why do you like it?" — you isn't at the start → missed
     "What made you want to be a psychologist?" — asks about the person's own motivation → missed
     "Do you think you are good at it?" — a personal frame nested inside an opinion frame → missed
     "That's interesting. Do you like it?" — has a pleasantry prefix → missed
   Blacklists inherently miss things: the model has infinitely many ways to phrase personal questions. So judge it the other way round —
   **any occurrence of you / your in a sentence must fall within the "opinion frame" whitelist; otherwise treat it as a personal question.**
   The whitelist has only these forms (all correct P3 question forms are in it):
     · Do/Did/Would you think …?
     · In your opinion / In your view …
     · What's your view / opinion on …?
     · To what extent do you think/believe …?
     · What do you think about …? (followed by a group or abstract subject such as people/this; the inner layer judges further)
     · Does it seem to you …? (a rare natural phrasing)
   This lets "Do you think people…" through and blocks "Do you think you are good at it…",
   and any unseen personal phrasing automatically lands on the blocking side without having to enumerate everything. */
const P3_GENERAL_FALLBACK = [
  'Is this common among people in your country?',
  'Why do you think people feel that way about it?',
  'How has this changed compared with the past?',
  'Do younger and older people see this differently?',
  'What effect does this have on society?'
];
/* Allowed you/your forms (all correct P3 question forms are in here).
   Approach: **erase these whole forms**; if any you/your remains in the sentence afterwards, it's a personal frame → block it.
   That way we don't have to enumerate every personal phrasing the model invents — we only list the legitimate few. */
const P3_YOU_OK = [
  /\b(do|did|would|will|can|could)\s+you\s+(think|believe|feel|reckon|suppose|consider|agree|say)\b/gi,
  /\bto\s+what\s+extent\s+do\s+you\s+(think|believe|agree)\b/gi,
  /\bhow\s+do\s+you\s+(think|feel)\s+about\b/gi,
  /\bin\s+your\s+(opinion|view|eyes)\b/gi,
  /\byour\s+(opinion|view|take|thought)s?\b/gi,
  /\bdoes\s+it\s+seem\s+to\s+you\b/gi,
  /* "your country/city/region/generation" is a societal-level place/group reference, not personal experience —
     real examiners ask exactly this ("Is it popular in your country?" is a standard P3 question).
     ⚠️ Don't require in / people in immediately before it: "Do you think your country has changed?"
     is likewise a societal-level question and should always be allowed. */
  /\byour\s+(country|city|area|region|town|community|society|generation)\b/gi,
  /\bwhere\s+you\s+live\b/gi
];
function isPersonalP3Question(q){
  let t = String(q || '').trim().replace(/^[^\w(]+/, '');   // Trim quotes / numbering / dashes
  if(!t) return false;
  /* ① No you/your at all → must be a societal/abstract subject; allow */
  if(!/\b(you|your)\b/i.test(t)) return false;
  /* ② Erase legitimate you/your usages as whole spans, then see whether any remain */
  P3_YOU_OK.forEach(re => { t = t.replace(re, ' '); });
  return /\b(you|your)\b/i.test(t);
}
function sanitizeP3Question(q, step){
  const t = String(q || '').trim();
  if(!isPersonalP3Question(t)) return t;
  const fb = P3_GENERAL_FALLBACK[(step || 0) % P3_GENERAL_FALLBACK.length];
  try{ console.warn('[P3] 拦到个人经历题，已换成社会层问法：', t, '→', fb); }catch(e){}
  return fb;
}

async function genSpeakingP3(p2, p2Text, step, prevQ, prevA, service){
  step = step || 0;
  const isFirst = !prevQ && !prevA;
  const sys = P3_GEN_SYS
    + (service === 'mock_q' ? '\n\n[STATION_TASK:mock_exam]' : '')
    + '\n\n--- CURRENT TURN ---'
    + (isFirst
        ? "\nThis is the FIRST follow-up (Q1): base it on something SPECIFIC the candidate actually said in their Part 2 talk (a detail, a person, a place, a feeling or a reason they gave) - then widen it to a general angle. Difficulty must already match their tier: if their Part 2 was weak, Q1 must be under 12 words and elementary. ⚠️ 'widen it to a general angle' is not advice, it is a requirement: even a weak candidate gets a SOCIAL question, just in simpler words (rule 2d). The candidate's own life is never the subject."
        : "\nThis is a CONTINUING follow-up (Q" + (step + 1) + "): it must directly build on the candidate's PREVIOUS answer below - dig deeper (cause / impact / comparison / classification / prediction). Stay on the SAME tier as Q1 unless their new answer clearly shows they can handle more; if it got weaker, step DOWN. Do NOT introduce an unrelated new topic. ⚠️ 'Build on their answer' means build on the OPINION or EXAMPLE they gave and push it further into society / other people / the future — it does NOT mean asking them about themselves.")
    + '\nGenerate ONLY the single next question string now.';
  let user = 'Part 2 cue card (English): ' + (p2.promptEn || '') + '\nChinese: ' + (p2.promptZh || '')
    + '\nYou should say: ' + ((p2.youShouldSay || []).join('; '))
    + '\n\nThe candidate\'s Part 2 talk:\n' + (p2Text || '(no answer given)');
  /* 10/3 23:05 she reported "P3 difficulty doesn't change with my P2 performance": writing rules in system alone isn't enough;
     the user message must **explicitly provide level-assessment evidence** (length / number of sentences / signs of hesitation / word choice),
     otherwise the model has no objective yardstick and just defaults to TIER B. */
  if(p2Text){
    const words = p2Text.trim().split(/\s+/).filter(Boolean).length;
    const sents = p2Text.trim().split(/[.!?]+/).filter(s => s.trim()).length;
    const avgLen = sents ? Math.round(words / sents) : words;
    const fillers = (p2Text.match(/\b(um|uh|erm|er|like|you know|i mean|sort of|kind of)\b/gi) || []).length;
    user += '\n\n--- Candidate performance analysis (use this to pick the difficulty tier) ---'
      + '\nWord count: ' + words
      + '\nSentence count: ' + sents
      + '\nAverage sentence length: ' + avgLen + ' words'
      + '\nHesitation/filler markers (' + fillers + '): ' + (fillers >= 3 ? 'MANY → hesitant delivery' : (fillers > 0 ? 'a few' : 'none'))
      + '\nInterpret it as: WEAK if (words < 60 AND (fillers >= 3 OR avgLen < 7)) or avgLen < 7. '
      + 'STRONG if words >= 130 AND avgLen >= 11 AND fillers <= 1. Otherwise ACCEPTABLE.'
      + '\nThen apply the matching tier (A = under 12 words / elementary vocabulary / one idea; '
      + 'B = under 18 words / everyday-to-intermediate; C = up to 25 words / may use cause, impact, comparison).';
  }
  if(!isFirst){
    user += '\n\n--- Previous Part 3 exchange ---'
      + '\nExaminer asked: ' + (prevQ || '')
      + '\nCandidate answered: ' + (prevA || '(no answer given)')
      + '\n\nNow ask the NEXT follow-up question. It must grow out of a SPECIFIC opinion, reason or example the candidate '
      + 'just voiced — then take that idea UP to the general level (other people / society / the future / comparison across groups). '
      + 'Do NOT turn it into a question about the candidate\'s own life or habits: the subject must be people in general, '
      + 'and "you" may only appear in an opinion frame ("Do you think people...?" / "In your opinion, why...?"). '
      + 'Match the difficulty to their overall performance as analysed above — simpler WORDS for weaker candidates, never a personal SUBJECT.';
  }
  const content = await callRelay(service === 'p3_followup' ? 'p3_followup' : 'mock_q', [
    { role:'system', content:sys },
    { role:'user', content:user }
  ], 0.8);
  const q = String(content || '').replace(/^[\s\d."'\-]+/, '').replace(/["']+$/, '').trim();
  if(!q) throw new Error('AI 未返回有效的 P3 追问');
  /* Order matters: clean first (strip pleasantries/numbering), then block personal-experience questions —
     the other way round, "That's interesting. Do you like it?" would first be mistaken for an opinion-form question by the personal-question criterion and slip through. */
  return sanitizeP3Question(purifyP3Question(q), step);
}
/* Fallback: supply fixed questions by step (first / follow-up) when the AI fails.
   10/8 P3 expanded to 5 questions: the follow-up pool was filled out to 5 (all distinct within one session; (step-1)%5 gives no repeats). */
function presetSpeakingP3(step){
  step = step || 0;
  if(step === 0) return P3_PRESET[0];
  const cont = [
    'Why do you think that is the case?',
    'Can you give a reason or an example to support your point?',
    'Do you think this might change in the future? Why or why not?',
    'How do people in your country generally feel about this?',
    'What could be done to make this better in the future?'
  ];
  return cont[(step - 1) % cont.length];
}
/* Backward compatibility: the old API that fetched 3 questions at once (mock exams now advance one question at a time with P3_N=5 via genNext; this function is no longer used).
   gen3 still follows the "step-by-step follow-up" logic internally — first question based on P2, follow-ups based on the previous question (no candidate answer, so cue is used to continue). */
async function genSpeakingP3Three(p2, p2Text){
  const out = [];
  let prevQ = null, prevA = null;
  for(let i = 0; i < 3; i++){
    const q = await genSpeakingP3(p2, p2Text, i, prevQ, prevA, 'p3_followup');
    out.push(q);
    prevQ = q; prevA = ''; // Mock exams have no candidate answer, so follow-ups rely on cue to continue naturally
  }
  return out;
}
function presetSpeakingP3Three(){
  return [ P3_PRESET[0], 'Why do you think that is the case?', 'Do you think this might change in the future? Why or why not?' ];
}
window.MockGenP3 = {
  genNext: function(p2, p2Text, step, prevQ, prevA, service){
    return genSpeakingP3(p2, p2Text, step, prevQ, prevA, service || 'p3_followup');
  },
  presetNext: presetSpeakingP3,
  gen3: genSpeakingP3Three,
  preset3: presetSpeakingP3Three,
};
