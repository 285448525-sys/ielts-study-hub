/* RAG 核心：离线稀疏向量索引查询 + 关键词/意图重排 + 严格引用校验。
   ⚠️ 纯函数模块，不依赖 Node / Workers API；构建脚本 tests/rag_build_kb.cjs 与线上 functions/api/rag.js 共用。
   取舍：不新增 Workers AI / Vectorize 绑定（需要额外绑定与额度），也不买付费 embedding；
   离线把知识块切成词块权重，哈希到 256 维稀疏向量（带符号），查询端用同一套 tokenizer / hash 计算向量，
   配合关键词覆盖与意图重排。属于可解释、零边际成本的检索方案，不冒充语义大模型 embedding。 */

export const RAG_DIM = 256;
export const RAG_VERSION = '2026-12-22a';

/* 中文虚词/问句套话：先剔除再切 bigram，避免“怎么/哪个/可以”这类词把检索带偏。 */
const CN_STOP = [
  '这题','这道题','那道题','这个','那个','这些','那些','怎么答','怎么写','怎么','如何','什么','哪个','哪些',
  '可以','需要','应该','是否','一下','一个','一些','关于','还是','或者','以及','就是','因为','所以','如果',
  '帮我','请问','告诉我','给我','我想','我要','有没有','能不能','可不可以','怎么样','多少','吗','呢','啊','吧',
  '的','了','是','在','和','与','及','我','你','他','她','它','这','那','里','中','上','下','用','看','说',
  '雅思','考试'
];
/* 英文停用词：只挡纯语法词，保留 p1/p2/task/writing 等业务词。 */
const EN_STOP = new Set(['the','a','an','and','or','of','to','in','on','for','is','are','was','were','be','been','with',
  'how','what','which','why','can','could','do','does','did','i','you','it','this','that','these','those','me','my','we',
  'should','would','use','using','about','from','as','at','by','please','tell','give','want','need','ok','yes','no']);

const CN_STOP_RE = new RegExp(CN_STOP.sort((a, b) => b.length - a.length).join('|'), 'g');

export function normalizeQuery(q) {
  let s = String(q || '').toLowerCase();
  s = s.replace(/part\s*([123])/g, 'p$1').replace(/第二部分|第二题/g, 'p2').replace(/第一部分/g, 'p1').replace(/第三部分/g, 'p3');
  return s;
}

/* token：ASCII 词（含 p1/h2 等）+ 中文 bigram（单字保留）。 */
export function tokenize(text) {
  const raw = normalizeQuery(text).replace(CN_STOP_RE, ' ');
  const out = [];
  const re = /[a-z0-9]+|[\u4e00-\u9fff]+/g;
  let m;
  while ((m = re.exec(raw))) {
    const t = m[0];
    if (/^[a-z0-9]+$/.test(t)) {
      if (t.length >= 2 && !EN_STOP.has(t)) out.push(t);
    } else {
      if (t.length === 1) out.push(t);
      else for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
    }
  }
  return out;
}

function fnv1a(str, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function hashToken(tok) {
  const h = fnv1a(tok, 2166136261);
  return { dim: h % RAG_DIM, sign: (fnv1a(tok, 374761393) & 1) ? 1 : -1 };
}

function round4(n) { return Math.round(n * 10000) / 10000; }

/* 文档向量：tf-idf 权重 * 有符号哈希，截断 top 64 项并 L2 归一化，存成扁平数组 [dim,w,dim,w...]。 */
export function buildVector(tokens, idf, maxTerms) {
  const tf = Object.create(null);
  for (const t of tokens) tf[t] = (tf[t] || 0) + 1;
  const acc = new Map();
  for (const t in tf) {
    const w = (1 + Math.log(tf[t])) * (idf[t] || 1);
    const h = hashToken(t);
    acc.set(h.dim, (acc.get(h.dim) || 0) + h.sign * w);
  }
  let arr = [...acc.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, maxTerms || 64);
  let norm = 0;
  for (const [, v] of arr) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  const flat = [];
  for (const [d, v] of arr) { flat.push(d, round4(v / norm)); }
  return flat;
}

/* 查询向量：与文档同一 tokenizer / hash；不依赖线上 idf，按词频累加后归一化。 */
export function buildQueryVector(tokens) {
  const tf = Object.create(null);
  for (const t of tokens) tf[t] = (tf[t] || 0) + 1;
  const acc = new Map();
  for (const t in tf) {
    const h = hashToken(t);
    acc.set(h.dim, (acc.get(h.dim) || 0) + h.sign * tf[t]);
  }
  let norm = 0;
  for (const v of acc.values()) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  return { dims: acc, norm };
}

function dotSparse(q, flat) {
  if (!flat || !flat.length) return 0;
  let dot = 0;
  for (let i = 0; i < flat.length; i += 2) {
    const d = flat[i];
    const qv = q.dims.get(d);
    if (qv) dot += qv * flat[i + 1];
  }
  return dot / q.norm;
}

function tokensFromTitle(title) {
  return tokenize(String(title || '').replace(/[·/（）()]/g, ' '));
}

/* 意图识别：只用于给对应类型的知识块加权，不改变白名单/拒答逻辑。 */
export function detectIntent(query) {
  const q = normalizeQuery(query);
  if (/评分|标准|band|考官|四项|维度|扣分|几分|得分|tr\b|cc\b|lr\b|gra\b|流利|词汇丰富|语法多样/.test(q)) return 'rubric';
  if (/串题|万能素材|串素材|共用素材|一材多用/.test(q)) return 'chuan';
  if (/模板|task\s*[12]|大作文|小作文|动态图|静态图|地图|流程图|观点型|讨论型|优缺点|report|写作/.test(q)) return 'template';
  if (/单词|词库|词汇|词组|搭配|什么意思|意思|释义|翻译|怎么说|英文是|英语是|答案词|题干|阅读原文|听力原文|高频词|awl|学术词/.test(q)) return 'vocab';
  if (/p[123]|口语|话题|这题|这道题|怎么答|描述|人物|地点|事件|事物/.test(q)) return 'speaking';
  return 'general';
}

const WRITING_CATS = ['动态图', '静态图', '地图题', '地图', '流程图', '观点型', '讨论型', '优缺点型', '双问题型', 'report', '大作文', '小作文'];
const BANK_HINTS = [
  ['qstem', /题干|题面|高频词/], ['awl', /awl|学术词|学术阅读/], ['phr', /词组|搭配|固定搭配/],
  ['rdtext', /阅读原文/], ['lstext', /听力原文/], ['lstans', /听力答案|答案词/]
];

function bankHint(q) {
  for (const [id, re] of BANK_HINTS) if (re.test(q)) return id;
  return '';
}

/* 轻量索引缓存：同一个 KB 对象只建一次 Map。 */
const INDEX_CACHE = new WeakMap();
export function buildIndex(kb) {
  if (INDEX_CACHE.has(kb)) return INDEX_CACHE.get(kb);
  const byId = new Map();
  const chunks = (kb && kb.chunks) || [];
  for (const c of chunks) {
    const kw = new Map();
    if (Array.isArray(c.kw)) for (let i = 0; i < c.kw.length; i += 2) kw.set(c.kw[i], c.kw[i + 1]);
    byId.set(c.id, {
      c, kw,
      titleToks: new Set(tokensFromTitle((c.title || '') + ' ' + (c.ref || ''))),
      type: c.type || '', meta: c.meta || {}
    });
  }
  const idx = { byId, chunks: [...byId.values()] };
  INDEX_CACHE.set(kb, idx);
  return idx;
}

/* 检索：向量 top + 关键词/意图重排，输出 topK 候选和最终 finalK。 */
export function retrieve(kb, query, opts) {
  opts = opts || {};
  const t0 = Date.now();
  const idx = buildIndex(kb);
  const qNorm = normalizeQuery(query);
  const qTokens = [...new Set(tokenize(query))];
  const intent = detectIntent(query);
  const ctx = opts.context || {};
  const ctxIds = [];
  if (ctx.speakingId) ctxIds.push(String(ctx.speakingId));
  if (ctx.writingId) ctxIds.push(String(ctx.writingId));
  if (ctx.contextId) ctxIds.push(String(ctx.contextId));
  const qVec = buildQueryVector(qTokens);
  const qSet = new Set(qTokens);
  const catHit = WRITING_CATS.find(x => qNorm.includes(x.toLowerCase())) || '';
  const bHint = bankHint(qNorm);
  const contextual = /这题|这道|本题|当前/.test(qNorm) && ctxIds.length > 0;
  const lvMatch = (qNorm.match(/(\d(?:\.\d)?)\s*分/) || [])[1] || '';
  const qPart = (qNorm.match(/\bp([123])\b/) || [])[1] || '';
  const listGuideTpl = intent === 'template' && /有哪些|清单|全部|列表|分别|各有哪些/.test(qNorm);
  const wantsGuideTpl = (intent === 'template' && !catHit && !lvMatch && /哪个|哪些|怎么选|选什么|该用|推荐/.test(qNorm)) || listGuideTpl;

  const prelim = [];
  for (const item of idx.chunks) {
    const c = item.c;
    const vec = Math.max(0, dotSparse(qVec, c.v));
    let matched = 0, sumW = 0;
    for (const t of qTokens) {
      const w = item.kw.get(t);
      if (w != null) { matched++; sumW += Math.min(1, w); }
    }
    const coverage = qTokens.length ? matched / qTokens.length : 0;
    let titleHits = 0;
    for (const t of qSet) if (item.titleToks.has(t)) titleHits++;
    const titleCov = qTokens.length ? titleHits / qTokens.length : 0;
    let typeBoost = 0;
    if (intent === 'rubric' && c.type === 'rubric') typeBoost += 0.22;
    if (intent === 'chuan' && c.id === 'guide_p2_chuan') typeBoost += 0.24;
    if (intent === 'chuan' && c.type === 'speaking_p2') typeBoost += 0.08;
    if (intent === 'template' && c.type === 'writing_template') typeBoost += 0.13;
    if (intent === 'template' && c.id === 'guide_template_choice') typeBoost += 0.1;
    if (wantsGuideTpl && c.id === 'guide_template_choice') typeBoost += listGuideTpl ? 0.52 : 0.3;
    if (intent === 'template' && catHit && c.type === 'writing_template' && String((c.meta && c.meta.category) || '').toLowerCase().includes(catHit.toLowerCase())) typeBoost += 0.24;
    if (intent === 'template' && lvMatch && c.type === 'writing_template' && c.meta && String(c.meta.level || '') && Math.abs(Number(c.meta.level) - Number(lvMatch)) < 0.01) typeBoost += 0.26;
    if (intent === 'speaking' && String(c.type).startsWith('speaking_')) typeBoost += 0.1;
    if (qPart && c.meta && c.meta.part && String(c.meta.part).toUpperCase() === 'P' + qPart) typeBoost += 0.08;
    if (intent === 'speaking' && qPart && c.meta && c.meta.part && String(c.meta.part).toUpperCase() === 'P' + qPart) typeBoost += 0.05;
    if (intent === 'vocab' && c.type === 'wordbank') typeBoost += 0.14;
    if (bHint && c.type === 'wordbank' && c.id.indexOf('wb_' + bHint + '_') === 0) typeBoost += 0.24;
    if (intent === 'rubric' && c.id === 'rubric_writing' && /写作|作文|task|tr\b|ta\b/.test(qNorm)) typeBoost += 0.28;
    if (intent === 'rubric' && c.id === 'rubric_speaking' && /口语|speaking|p[123]\b/.test(qNorm)) typeBoost += 0.28;
    if (c.meta && c.meta.titleZh && qNorm.includes(String(c.meta.titleZh).toLowerCase())) typeBoost += 0.3;
    if (intent === 'rubric' && (c.type === 'writing_template' || String(c.type).startsWith('speaking_')) && /评分|标准|band|四项/.test((c.text || '').slice(0, 500))) typeBoost += 0.03;
    let ctxBoost = 0;
    if (ctxIds.length && ctxIds.includes(c.id)) ctxBoost = contextual ? 0.85 : 0.55;
    const score = 0.58 * vec + 0.27 * coverage + 0.08 * titleCov + typeBoost + ctxBoost;
    prelim.push({
      c, vec, coverage, titleCov, typeBoost, ctxBoost,
      score: Math.round(score * 10000) / 10000,
      matched: matched, qCount: qTokens.length
    });
  }
  prelim.sort((a, b) => b.score - a.score || b.vec - a.vec);
  const topK = Math.min(idx.chunks.length, opts.topK || 12);
  const candidates = prelim.slice(0, topK);
  /* 第三阶段：重排取 top finalK：给上下文命中与强标题匹配的块优先，仍按综合分排序。 */
  const finalK = Math.min(candidates.length, opts.finalK || 4);
  const hits = candidates.slice(0, finalK);
  const best = hits[0] || null;
  const ctxHit = hits.some(h => h.ctxBoost > 0.5);
  let strong = false;
  if (best) {
    /* 拒答闸必须看到“词面证据”：只靠哈希向量撞到高分（coverage/title_cov 全 0）不算命中 */
    const lexEvidence = best.coverage >= 0.25 || best.titleCov >= 0.25;
    if (ctxHit) strong = true;
    else if (lexEvidence && best.score >= 0.25) strong = true;
    else if (best.coverage >= 0.55) strong = true;
    else if (best.titleCov >= 0.4 && best.vec >= 0.1) strong = true;
    else if (best.vec >= 0.32 && best.coverage >= 0.25) strong = true;
  }
  if (!qTokens.length && !ctxHit) strong = false;
  return {
    intent,
    query_tokens: qTokens,
    candidates: candidates.map(slim),
    hits: hits.map(slim),
    strong,
    refuse: !strong,
    took_ms: Date.now() - t0
  };
}

function slim(h) {
  const c = h.c;
  return {
    id: c.id, type: c.type, ref: c.ref, title: c.title, subtitle: c.subtitle || '',
    link: c.link || '', score: h.score, vec: round4(h.vec), coverage: round4(h.coverage),
    title_cov: round4(h.titleCov), ctx: h.ctxBoost > 0, text: c.text || ''
  };
}

/* 给生成模型的消息：只给最终 top-k 片段，强制 JSON + 引用编号。 */
export function buildMessages(question, retrieval, context) {
  const ctxLine = context && (context.label || context.title)
    ? `【用户当前上下文】${String(context.label || context.title).slice(0, 120)}；入口页=${String(context.page || '').slice(0, 24)}\n`
    : '';
  const blocks = [];
  retrieval.hits.forEach((h, i) => {
    let body = String(h.text || '').replace(/\s+/g, ' ').trim();
    if (body.length > 1800) body = body.slice(0, 1800) + '…';
    blocks.push(`[${i + 1}] id=${h.id} | 类型=${h.type} | 出处=${h.ref || h.title}\n标题：${h.title}\n链接：${h.link}\n内容：${body}`);
  });
  const sys = [
    '你是雅思学习站「AI 答疑」助手，只能依据【知识片段】回答，不能使用片段外的知识编造。',
    '输出必须是严格 JSON：{"answer":"中文回答（可含简短英文示范，不要 Markdown 标题）","cited_ids":["片段 id"],"refused":false}。',
    '硬规则：',
    '1) 每个结论/事实必须能对应到片段；answer 中用 [1][2] 标注来源编号；cited_ids 只能填你实际使用的片段 id。',
    '2) 如果片段与问题无关、或片段不足以回答，refused=true，answer 必须以「知识库里没有」开头，并给用户站内入口（口语题库 speaking.html / 写作模板 writing.html?sub=tpl / 单词词库 practice.html）。',
    '3) 不许编题号、模板编号、模板名、分数、数量或任何片段里没有的数字；列表题如果片段只列出了部分，必须说「命中的几项包括…」而不是说「共 N 种 / 全部只有 N 个」；片段给全清单时才可列全。',
    '4) 评分标准：优先保留片段里的英文原话（加引号时必须是英文原文）；可以用中文解释，但不要用中文引号把自己的转述伪装成官方原话。',
    '5) 口语题怎么答：按题卡里的 questions 或 You should say 四条 bullet 给答题框架，并给 1–2 句不涉及个人真实经历的英文示范开头；结尾附原题链接。',
    '6) P2 怎么串题：说明用同一段真实经历适配多道题，按不同题的 4 个 bullet 调整细节，并列出可串的 P2 题卡；不要替用户编造个人经历。',
    '7) 写作模板：给出模板名、档位、适用题型和一句使用要点，并附链接；不要整篇照抄模板。',
    '8) 词库问题：词义/释义只能照抄片段里已经出现的中文词，禁止把英文词自行翻译成新的中文名称（片段没写的动物名/学名/别名/百科一律不写）；指出所属词库章节。',
    '回答一般控制在 280 字以内，列表题可放宽到 360 字；说人话、给下一步。'
  ].join('\n');
  const user = ctxLine + `问题：${String(question || '').trim()}\n\n【知识片段】\n` + blocks.join('\n\n');
  return [{ role: 'system', content: sys }, { role: 'user', content: user }];
}

/* 上游返回 JSON → 校验引用只能来自检索结果，必要时兜底。 */
export function validateAnswer(rawText, retrieval) {
  let obj = null;
  const text = String(rawText || '').trim();
  try { obj = JSON.parse(text); } catch (e) {
    const m = text.match(/```(?:json)?\s*([\s\S]*?)```/) || null;
    if (m) { try { obj = JSON.parse(m[1].trim()); } catch (e2) {} }
    if (!obj) {
      const a = text.indexOf('{'), b = text.lastIndexOf('}');
      if (a >= 0 && b > a) { try { obj = JSON.parse(text.slice(a, b + 1)); } catch (e3) {} }
    }
  }
  const validIds = new Set(retrieval.hits.map(h => h.id));
  let answer = '', cited = [], refused = false;
  if (obj && typeof obj === 'object') {
    answer = String(obj.answer || '').trim();
    refused = obj.refused === true || /^知识库里没有/.test(answer);
    cited = Array.isArray(obj.cited_ids) ? obj.cited_ids.map(String).filter(id => validIds.has(id)) : [];
  } else {
    answer = text;
    refused = /^知识库里没有/.test(answer);
  }
  if (!answer) answer = '知识库里没有找到可以直接回答这个问题的内容。';
  /* 回答正文里出现的 [1][2] 标记也映射到对应检索片段，避免「正文引了 [2] 但出处卡只有 1 张」 */
  if (!refused && answer) {
    const refRe = /\[([1-4])\]/g;
    let m;
    while ((m = refRe.exec(answer))) {
      const idx = parseInt(m[1], 10) - 1;
      if (retrieval.hits[idx]) cited.push(retrieval.hits[idx].id);
    }
  }
  /* 去重、限长 */
  cited = [...new Set(cited)].slice(0, 4);
  /* 回答必须附出处：非拒答且模型漏给 cited_ids 时，按片段编号兜底到最强命中（只附已检索片段，不编造）。 */
  if (!refused && !cited.length) cited = [retrieval.hits[0].id];
  if (refused) cited = [];
  return { answer, cited_ids: cited, refused };
}

export function citationsOf(retrieval, ids) {
  const set = new Set(ids || []);
  const out = [];
  retrieval.hits.forEach((h, i) => {
    if (!set.has(h.id)) return;
    out.push({
      id: h.id, type: h.type, ref: h.ref || '', title: h.title, subtitle: h.subtitle || '',
      link: h.link, index: i + 1, score: h.score
    });
  });
  return out;
}

/* 没检索到时的站内入口：按问题意图给最相关的 2–3 个页面。 */
export function fallbackLinks(query) {
  const intent = detectIntent(query);
  const L = {
    speaking: { label: '去口语题库搜索', href: 'speaking.html', desc: 'P1 / P2 / P3 题库与串题入口' },
    template: { label: '去写作模板库', href: 'writing.html?sub=tpl', desc: '42 套写作模板，按题型和档位筛' },
    vocab: { label: '去单词页词库', href: 'practice.html', desc: '官方词库：题干高频 / 阅读原文 / 词组 / 听力答案' },
    rubric: { label: '看写作评分标准', href: 'writing.html?sub=score', desc: '按官方四项标准评分' },
    chuan: { label: '去口语 P2 串题', href: 'speaking.html', desc: '打开 P2 题卡后用「AI 串题思路」' },
    general: { label: '去口语题库', href: 'speaking.html', desc: 'P1 / P2 / P3 题卡与答题入口' }
  };
  const out = [];
  const add = (k) => { if (L[k] && !out.some(x => x.href === L[k].href)) out.push(L[k]); };
  if (intent === 'template' || intent === 'rubric') { add('template'); if (intent === 'rubric') add('speaking'); }
  else if (intent === 'vocab') { add('vocab'); add('speaking'); }
  else if (intent === 'chuan' || intent === 'speaking') { add('speaking'); add('template'); }
  else { add('speaking'); add('template'); add('vocab'); }
  return out.slice(0, 3);
}
