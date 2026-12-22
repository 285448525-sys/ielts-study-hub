/* Cloudflare Pages Function: /api/rag —— 雅思站「AI 答疑」RAG 接口
   流程：登录会话 → 限额 → 离线稀疏向量检索 top12 → 关键词/意图重排取 top4 → DeepSeek 生成 JSON → 引用校验。
   设计约束：
   - 不新增 Workers AI / Vectorize 绑定，也不买付费 embedding；知识库与 256 维稀疏向量离线生成在
     functions/api/_rag-kb.js（node tools/rag_build_kb.cjs 重建），检索逻辑在 _rag-core.js。
   - 只把检索到的块交给上游；模型必须带 cited_ids；没有可靠命中时服务端直接拒答（不调用上游），
     回答固定以「知识库里没有」开头并给站内入口。
   - 复用现有 AI_API_KEY / AI_BASE_URL / AI_MODEL 环境变量（与 /api/ai 同一套上游 Key），不新增付费服务。
   - KV 限额键：ragq:<acct>:<day>、ragqip:<ip>:<day>（默认账户 80/天、IP 200/天，可用 AI_RAG_DAILY_LIMIT /
     AI_RAG_IP_LIMIT 覆盖；成功响应前 await 落库，与 ai.js 同口径）。
   - 必须登录：未登录 401 auth_required（先于 Key 配置检查，避免泄露配置状态）。 */
import { readSession } from './auth.js';
import { corsHeaders, preflight } from './_cors.js';
import { RAG_KB } from './_rag-kb.js';
import { retrieve, buildMessages, validateAnswer, citationsOf, fallbackLinks, RAG_VERSION } from './_rag-core.js';

const CORS_OPTS = { methods: 'POST, OPTIONS', headers: 'Content-Type, X-Session' };
const DEFAULT_BASE = 'https://api.deepseek.com/v1';
const DEFAULT_MODEL = 'deepseek-chat';
const MAX_BODY_BYTES = 20000;
const UPSTREAM_TIMEOUT_MS = 45000;
const MAX_QUESTION = 500;

function json(obj, status, env) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    }, corsHeaders(env && env.__request, env || {}, CORS_OPTS))
  });
}

function dayKeyUTC() { return new Date().toISOString().slice(0, 10); }

function validBase(raw) {
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const local = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0'
      || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal');
    const priv = /^(10|127)\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)
      || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^(fc|fd|fe[89ab])/i.test(host);
    if (u.protocol !== 'https:' || local || priv) return null;
    return u;
  } catch (e) { return null; }
}

function cleanContext(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  if (typeof raw.page === 'string' && ['speaking', 'writing'].includes(raw.page)) out.page = raw.page;
  if (typeof raw.speakingId === 'string' && /^sb_p[123]_[a-z0-9_]{2,48}$/.test(raw.speakingId)) out.speakingId = raw.speakingId;
  if (typeof raw.writingId === 'string' && /^wt_[a-z0-9_]{1,16}$/.test(raw.writingId)) out.writingId = raw.writingId;
  if (typeof raw.label === 'string') out.label = raw.label.replace(/[\r\n]+/g, ' ').slice(0, 80);
  return out;
}

async function bumpCount(kv, key) {
  try {
    const n = parseInt((await kv.get(key)) || '0', 10) || 0;
    await kv.put(key, String(n + 1), { expirationTtl: 172800 });
  } catch (e) {}
}

export async function onRequest(context) {
  const { request } = context;
  const env = Object.assign({}, context.env, { __request: request });
  if (request.method === 'OPTIONS') return preflight(request, env, CORS_OPTS);
  if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed', msg: '只支持 POST' }, 405, env);
  if (!env.SYNC_KV) return json({ ok: false, error: 'kv_not_bound', msg: '云端存储未绑定（SYNC_KV）' }, 503, env);

  /* 登录闸在一切之前：未登录不给探出 Key 是否配置 */
  let sess = null;
  try { sess = await readSession(env.SYNC_KV, request); } catch (e) { sess = null; }
  const acct = sess && sess.acct ? String(sess.acct).toLowerCase() : '';
  if (!acct) return json({ ok: false, error: 'auth_required', msg: '先登录一下，登录后就能用 AI 答疑' }, 401, env);

  const declared = parseInt(request.headers.get('content-length') || '0', 10) || 0;
  if (declared > MAX_BODY_BYTES) return json({ ok: false, error: 'too_large', msg: '问题太长，精简一下再问' }, 413, env);
  let body = null;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'bad_json', msg: '请求格式不对' }, 400, env); }
  const question = String((body && body.question) || '').trim().slice(0, MAX_QUESTION);
  if (!question) return json({ ok: false, error: 'empty_question', msg: '先输入你的问题' }, 400, env);

  /* 限额：先读后写；成功响应（含拒答）才计数，错误/超时不扣额度 */
  const day = dayKeyUTC();
  const ip = String(request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown').split(',')[0].trim();
  const dailyLimit = parseInt(env.AI_RAG_DAILY_LIMIT || '80', 10) || 80;
  const ipLimit = parseInt(env.AI_RAG_IP_LIMIT || '200', 10) || 200;
  const acctKey = 'ragq:' + acct + ':' + day;
  const ipKey = 'ragqip:' + ip + ':' + day;
  let usedAcct = 0, usedIp = 0;
  try { usedAcct = parseInt((await env.SYNC_KV.get(acctKey)) || '0', 10) || 0; } catch (e) {}
  try { usedIp = parseInt((await env.SYNC_KV.get(ipKey)) || '0', 10) || 0; } catch (e) {}
  if (usedAcct >= dailyLimit) return json({ ok: false, error: 'rag_limit', msg: '今天的 AI 答疑次数用完了，明天再来' }, 429, env);
  if (usedIp >= ipLimit) return json({ ok: false, error: 'ip_limit', msg: '今天这台设备的 AI 答疑次数到上限了，明天再来' }, 429, env);

  const ctx = cleanContext(body && body.context);
  const t0 = Date.now();
  const retrieval = retrieve(RAG_KB, question, { context: ctx, topK: 12, finalK: 4 });
  const publicRetrieval = {
    top: retrieval.hits.map(h => ({ id: h.id, type: h.type, ref: h.ref, title: h.title, score: h.score })),
    took_ms: retrieval.took_ms,
    kb_version: RAG_KB.version
  };

  /* 拒答闸：没有词面证据 / 上下文命中就不调用模型，固定说「知识库里没有」并给站内入口 */
  if (retrieval.refuse) {
    await bumpCount(env.SYNC_KV, acctKey);
    await bumpCount(env.SYNC_KV, ipKey);
    return json({
      ok: true,
      refused: true,
      answer: '知识库里没有找到可以直接回答这个问题的内容。可以到站内对应入口继续找，或者换个问法再问我。',
      citations: [],
      suggestions: fallbackLinks(question),
      usage: null,
      model: null,
      latency_ms: Date.now() - t0,
      retrieval: publicRetrieval,
      version: RAG_VERSION
    }, 200, env);
  }

  const apiKey = String(env.AI_API_KEY || '');
  if (!apiKey) return json({ ok: false, error: 'relay_not_configured', msg: '站内 AI 通道未配置（缺 AI_API_KEY）' }, 501, env);
  const baseUrl = validBase(String(env.AI_BASE_URL || DEFAULT_BASE));
  if (!baseUrl) return json({ ok: false, error: 'bad_ai_base_url', msg: 'AI 上游地址配置无效' }, 500, env);
  const model = String(env.AI_MODEL || DEFAULT_MODEL);
  const messages = buildMessages(question, retrieval, ctx);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
  let upstream;
  try {
    upstream = await fetch(baseUrl.origin + baseUrl.pathname.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'authorization': 'Bearer ' + apiKey },
      body: JSON.stringify({
        model: model,
        messages: messages,
        temperature: 0.2,
        max_tokens: 800,
        stream: false,
        /* 12-22：站点上游已切到百炼 qwen3.x（默认开思考模式，reasoning_tokens 会拖到 25s+ 超时），
           与 functions/api/ai.js 同口径固定关闭思考，只让模型直接输出 JSON 答案。 */
        enable_thinking: false,
        response_format: { type: 'json_object' }
      }),
      signal: ctrl.signal
    });
  } catch (e) {
    clearTimeout(timer);
    const aborted = e && e.name === 'AbortError';
    return json({ ok: false, error: aborted ? 'upstream_timeout' : 'upstream_error', msg: aborted ? 'AI 想得太久超时了，过一分钟再试' : 'AI 服务暂时连接不上，过一分钟再试' }, aborted ? 504 : 502, env);
  }
  clearTimeout(timer);

  let upstreamText = '';
  try { upstreamText = await upstream.text(); } catch (e) { upstreamText = ''; }
  if (!upstream.ok) {
    const code = upstream.status === 429 ? 'rate_limit' : ('upstream_' + upstream.status);
    return json({ ok: false, error: code, msg: 'AI 服务这会儿忙不过来，过一分钟再试' }, upstream.status === 429 ? 429 : 502, env);
  }
  let upJson = null;
  try { upJson = JSON.parse(upstreamText); } catch (e) {}
  const raw = upJson && upJson.choices && upJson.choices[0] && upJson.choices[0].message
    ? String(upJson.choices[0].message.content || '') : '';
  const parsed = validateAnswer(raw, retrieval);
  const citations = citationsOf(retrieval, parsed.cited_ids);
  const usage = upJson && upJson.usage ? {
    prompt_tokens: Number(upJson.usage.prompt_tokens || 0),
    completion_tokens: Number(upJson.usage.completion_tokens || 0),
    total_tokens: Number(upJson.usage.total_tokens || 0)
  } : null;

  await bumpCount(env.SYNC_KV, acctKey);
  await bumpCount(env.SYNC_KV, ipKey);
  return json({
    ok: true,
    refused: parsed.refused,
    answer: parsed.refused
      ? (parsed.answer.startsWith('知识库里没有') ? parsed.answer : '知识库里没有找到能直接回答这个问题的内容。' + parsed.answer)
      : parsed.answer,
    citations: parsed.refused ? [] : citations,
    suggestions: parsed.refused ? fallbackLinks(question) : [],
    usage: usage,
    model: model,
    latency_ms: Date.now() - t0,
    retrieval: publicRetrieval,
    version: RAG_VERSION
  }, 200, env);
}
