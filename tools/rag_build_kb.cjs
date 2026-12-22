#!/usr/bin/env node
/* 生成 RAG 静态知识库与离线稀疏向量索引：
   - 89 条口语题卡（js/data-static.js SPEAKING_BANK；不改题库源数据）
   - 42 套写作模板（js/factory-writing.js WRITING）
   - 6 本官方真题词库（data/official-banks/*.json，按 sl 章节切块，不改词库源数据）
   - 站内评分锚点/使用说明（从 js/writing.js ANCHOR_TABLE_EN 与口语评分口径整理）
   运行：node tools/rag_build_kb.cjs
   产物：functions/api/_rag-kb.js（供 /api/rag 与 tools/rag_eval.cjs 共用） */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');

(async () => {
  const core = await import('../functions/api/_rag-core.js');
  const chunks = [];

  /* ---------- 1) 口语题库 89 条 ---------- */
  const staticCtx = { console: { log() {}, error() {}, warn() {} }, window: {} };
  vm.createContext(staticCtx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/data-static.js'), 'utf8'), staticCtx);
  const speaking = staticCtx.SPEAKING_BANK || [];
  if (speaking.length !== 89) throw new Error('SPEAKING_BANK 数量不是 89：' + speaking.length);
  const p1 = speaking.filter(x => x.type === 'P1');
  const p2 = speaking.filter(x => x.type === 'P2');
  speaking.forEach((s, i) => {
    const isP1 = s.type === 'P1';
    const idx = isP1 ? p1.indexOf(s) + 1 : p2.indexOf(s) + 1;
    const ref = (isP1 ? 'P1-' : 'P2-') + String(idx).padStart(2, '0');
    const titleZh = s.titleZh || s.promptZh || s.titleEn || s.id;
    const titleEn = s.titleEn || '';
    const freqMap = { ultra: '必考题', high: '高频', medium: '中频', low: '低频' };
    const freq = freqMap[s.frequency] || s.frequency || '';
    const lines = [];
    lines.push(`口语 ${s.type} 题卡 ${ref}：${titleZh}${titleEn ? ' / ' + titleEn : ''}。`);
    lines.push(`分类：${s.category || '未分类'}；考频：${freq}；题库期：${s.period || ''}。`);
    if (isP1) {
      lines.push('Part 1 话题问题清单：');
      (s.questions || []).forEach((q, qi) => lines.push(`${qi + 1}. ${q}`));
      lines.push('答题方式：围绕每个小问给 2–4 句直接回答 + 一个具体理由或例子，不要背长答案。');
    } else {
      if (s.promptEn) lines.push(`题目：${s.promptEn}`);
      if (s.cue) lines.push(`提示：${s.cue}`);
      if (Array.isArray(s.youShouldSay) && s.youShouldSay.length) {
        lines.push('You should say：');
        s.youShouldSay.forEach((b, bi) => lines.push(`${bi + 1}. ${b}`));
      }
      lines.push('Part 2 要求：准备 1 分钟后连续陈述约 2 分钟，按 You should say 四条 bullet 顺序展开，用具体细节把时间撑满。');
    }
    chunks.push({
      id: s.id, type: isP1 ? 'speaking_p1' : 'speaking_p2', ref,
      title: `${s.type} ${titleZh}${titleEn ? ' · ' + titleEn : ''}`,
      subtitle: `口语题库 · ${s.type} · ${s.category || ''} · ${freq}`,
      link: `speaking.html?open=${s.id}`,
      text: lines.join('\n'),
      meta: { source: 'SPEAKING_BANK', bank: 'speaking', part: s.type, category: s.category || '', frequency: s.frequency || '', titleZh: titleZh, order: i }
    });
  });

  /* ---------- 2) 写作模板 42 套 ---------- */
  const wCtx = {
    console: { log() {}, error() {}, warn() {} },
    DEFAULT_WRITING_TEMPLATES: [],
    DATA: {},
    window: { HUB_FACTORY: { markWritingReady() {}, markPhrasesReady() {} } }
  };
  wCtx.HUB_FACTORY = wCtx.window.HUB_FACTORY;
  vm.createContext(wCtx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/factory-writing.js'), 'utf8'), wCtx);
  const templates = wCtx.DEFAULT_WRITING_TEMPLATES || [];
  if (templates.length !== 42) throw new Error('写作模板数量不是 42：' + templates.length);
  const tplByCat = {};
  templates.forEach((t, i) => {
    const ref = '模板-' + String(i + 1).padStart(2, '0');
    const cat = t.category || '未分类';
    if (!tplByCat[cat]) tplByCat[cat] = [];
    tplByCat[cat].push({ id: t.id, title: t.title, level: t.level });
    const text = [
      `写作模板：${t.title || t.id}。`,
      `目标档位：${t.level || ''} 分；题型分类：${cat}；模板编号：${t.id}。`,
      t.skeleton ? '骨架：\n' + t.skeleton : '',
      t.tips ? '使用要点：' + t.tips : ''
    ].filter(Boolean).join('\n');
    chunks.push({
      id: t.id, type: 'writing_template', ref,
      title: `写作模板 · ${t.title || t.id}（${t.level || ''}分 / ${cat}）`,
      subtitle: `写作模板库 · ${cat} · 目标 ${t.level || ''} 分`,
      link: 'writing.html?sub=tpl',
      text,
      meta: { source: 'WRITING_TEMPLATES', bank: 'writing', category: cat, level: String(t.level || ''), order: i }
    });
  });

  /* ---------- 3) 官方真题词库：按 sl 章节切块 ---------- */
  const bankIndex = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/official-banks/_index.json'), 'utf8'));
  const bankFiles = {
    awl: 'awl.json', qstem: 'qstem.json', phr: 'phr.json',
    rdtext: 'rdtext.json', lstext: 'lstext.json', lstans: 'lstans.json'
  };
  let wordCount = 0;
  for (const bankId of Object.keys(bankFiles)) {
    const file = path.join(ROOT, 'data/official-banks', bankFiles[bankId]);
    if (!fs.existsSync(file)) continue;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const name = (data.meta && data.meta.name) || bankId;
    const shortName = (data.meta && data.meta.shortName) || name;
    const groups = new Map();
    (data.words || []).forEach(w => {
      wordCount++;
      const sl = w.sl != null ? w.sl : 1;
      if (!groups.has(sl)) groups.set(sl, []);
      groups.get(sl).push(w);
    });
    const sls = [...groups.keys()].sort((a, b) => a - b);
    sls.forEach((sl, gi) => {
      const words = groups.get(sl);
      const lines = [
        `官方真题词库：${name}；章节：第 ${sl} 章（共 ${sls.length} 章，本章 ${words.length} 词）。`,
        (data.meta && data.meta.desc) ? '词库说明：' + data.meta.desc : '',
        '词条（英文 — 中文释义）：',
        words.map(w => `${w.en} — ${w.cn || ''}${w.pos ? ' [' + w.pos + ']' : ''}`).join('；')
      ].filter(Boolean);
      chunks.push({
        id: `wb_${bankId}_${sl}`, type: 'wordbank', ref: `词库·${shortName}·第${sl}章`,
        title: `真题词库 · ${shortName} · 第 ${sl} 章`,
        subtitle: `${name} · 本章 ${words.length} 词`,
        link: 'practice.html',
        text: lines.join('\n'),
        meta: { source: 'official-banks/' + bankFiles[bankId], bank: bankId, section: sl, words: words.length, order: gi }
      });
    });
  }

  /* ---------- 4) 站内评分锚点与使用说明（来自现有页面文案/锚点，不新增题库） ---------- */
  const writingSrc = fs.readFileSync(path.join(ROOT, 'js/writing.js'), 'utf8');
  const anchorMatch = writingSrc.match(/const ANCHOR_TABLE_EN = (\[[\s\S]*?\])\.join\('\\n'\);/);
  let anchors = [];
  if (anchorMatch) anchors = vm.runInNewContext(anchorMatch[1]);
  const anchorText = anchors.join('\n');
  chunks.push({
    id: 'rubric_writing', type: 'rubric', ref: '评分标准·写作',
    title: '雅思写作四项评分标准（站内考官原话锚点）',
    subtitle: '写作评分 · TR/TA · CC · LR · GRA',
    link: 'writing.html?sub=score',
    text: [
      '雅思写作按四项标准评分：TR/TA（Task Response 任务回应 / Task Achievement 任务完成）、CC（Coherence & Cohesion 连贯与衔接）、LR（Lexical Resource 词汇资源）、GRA（Grammatical Range & Accuracy 语法多样性与准确性）。',
      '站内 AI 评分按以上四项给预估分，是预估分不是官方成绩。小作文对应 TA（任务完成），大作文对应 TR（任务回应）。',
      '站内保存的考官评分标准原话锚点（Band 4–7，引用时一字不改）：',
      anchorText
    ].join('\n'),
    meta: { source: 'js/writing.js ANCHOR_TABLE_EN + 评分说明', bank: 'rubric' }
  });
  chunks.push({
    id: 'rubric_speaking', type: 'rubric', ref: '评分标准·口语',
    title: '雅思口语四项评分维度与站内评分口径',
    subtitle: '口语评分 · FC · LR · GRA · 发音',
    link: 'speaking.html',
    text: [
      '雅思口语官方四维：FC（Fluency & Coherence 流利性与连贯性）、LR（Lexical Resource 词汇丰富度）、GRA（Grammatical Range & Accuracy 语法多样性与准确性）、Pronunciation（发音）。',
      '站内纯文本 AI 诊断只评语法（GRA）与词汇（LR）两项；流利度与发音必须听音频才能评，所以纯文本不给分，页面显示「待录音」。',
      '发音分在模考中取设置里的固定分（自填分），不做 AI 猜测。',
      '提分建议：P1 直接回答 + 理由/例子；P2 按 You should say 四条 bullet 讲满约 2 分钟；P3 先立场再解释举例。'
    ].join('\n'),
    meta: { source: 'js/sp-diag.js / js/mock.js / js/spt-tabs.js 站内口径', bank: 'rubric' }
  });
  const tplCats = Object.keys(tplByCat).map(c => {
    return `${c}：` + tplByCat[c].map(x => `${x.title}（${x.level}分）`).join('、');
  }).join('\n');
  chunks.push({
    id: 'guide_template_choice', type: 'guide', ref: '模板选择指南',
    title: '写作模板怎么选：题型分类与档位清单',
    subtitle: '写作模板库 · 选择指南',
    link: 'writing.html?sub=tpl',
    text: [
      '写作模板库共 42 套，按题型分类和目标档位（5.5 / 6.0 / 6.5 / 7.0）筛选。',
      'Task 1 小作文按图表类型选：动态图（线/柱带年份）、静态图、地图题、流程图。',
      'Task 2 大作文按提问方式选：观点型（同意否）、讨论型（双边讨论）、优缺点型、双问题型、Report。',
      '选模板步骤：先看题目属于哪个题型，再按目标分挑对应档位模板，先背骨架再默写。',
      '各分类模板清单（站内当前模板）：',
      tplCats
    ].join('\n'),
    meta: { source: 'WRITING_TEMPLATES 分类汇总', bank: 'guide' }
  });
  const p2Titles = p2.map((s, i) => `P2-${String(i + 1).padStart(2, '0')} ${s.titleZh || s.titleEn || s.id}（${s.promptEn || s.titleEn || ''}）`).join('；');
  chunks.push({
    id: 'guide_p2_chuan', type: 'guide', ref: 'P2 串题方法',
    title: 'P2 串题怎么做：一材多用与题卡清单',
    subtitle: '口语 P2 · 串题方法',
    link: 'speaking.html',
    text: [
      'P2 串题的核心：准备 1 段真实、细节丰富的核心经历（人物/地点/事件/物品），用同一段素材去适配多道 P2 题，而不是每题背一篇。',
      '操作步骤：1) 打开一道 P2 题，按 You should say 的四条 bullet 列出它要求回答的内容；2) 把核心经历里的时间、地点、人物、细节、感受映射到四条 bullet；3) 换题时保留核心事实，只调整开头点题句和每条 bullet 的侧重点；4) 开头直接回应题目，结尾补感受或影响。',
      '站内做法：口语页 → 打开 P2 题卡 → 用「AI 串题思路」生成串题逻辑，或到素材 tab 先写真实经历故事卡。',
      '注意：串题不是套假素材；素材要能自然回答新题的所有 bullet，不能硬套时换素材。',
      '站内 P2 题卡清单（可用来找可串的题）：' + p2Titles
    ].join('\n'),
    meta: { source: 'SPEAKING_BANK P2 + 口语页串题功能说明', bank: 'guide' }
  });

  /* ---------- 5) 计算 df/idf 与稀疏向量 ---------- */
  const tokenized = chunks.map(c => {
    const titleToks = core.tokenize(c.title + ' ' + c.ref);
    const bodyToks = core.tokenize(c.text);
    return { c, titleToks, bodyToks };
  });
  const df = Object.create(null);
  for (const t of tokenized) {
    const set = new Set([...t.titleToks, ...t.bodyToks]);
    for (const tok of set) df[tok] = (df[tok] || 0) + 1;
  }
  const N = chunks.length;
  const idf = Object.create(null);
  for (const tok in df) idf[tok] = Math.round((Math.log(1 + N / (1 + df[tok])) + 1) * 1000) / 1000;
  for (const t of tokenized) {
    const allToks = [...t.titleToks, ...t.titleToks, ...t.bodyToks];
    t.c.v = core.buildVector(allToks, idf, 64);
    const tf = Object.create(null);
    for (const tok of allToks) tf[tok] = (tf[tok] || 0) + 1;
    const top = Object.keys(tf).map(tok => [tok, (1 + Math.log(tf[tok])) * (idf[tok] || 1)])
      .sort((a, b) => b[1] - a[1]).slice(0, 44);
    const kw = [];
    for (const [tok, w] of top) { kw.push(tok, Math.round(w * 100) / 100); }
    t.c.kw = kw;
  }
  const stats = {};
  for (const c of chunks) stats[c.type] = (stats[c.type] || 0) + 1;
  const kb = {
    version: core.RAG_VERSION,
    built_at: new Date().toISOString(),
    dim: core.RAG_DIM,
    stats: Object.assign({ chunks: chunks.length, words_indexed: wordCount, templates: templates.length, speaking_cards: speaking.length }, stats),
    chunks
  };
  const out = path.join(ROOT, 'functions/api/_rag-kb.js');
  fs.writeFileSync(out, '/* 自动生成：node tools/rag_build_kb.cjs（请勿手改；改题库/模板后重跑） */\n' +
    'export const RAG_KB = ' + JSON.stringify(kb) + ';\nexport default RAG_KB;\n');
  const kbSize = fs.statSync(out).size;
  console.log('KB built:', JSON.stringify(kb.stats));
  console.log('output:', out, (kbSize / 1024).toFixed(1) + ' KB');
})();
