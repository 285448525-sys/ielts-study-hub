#!/usr/bin/env node
/* 离线检索评测：node tools/rag_eval.cjs [--verbose]
   只测真实可复现的检索命中与拒答闸门；生成质量用 --live 模式另测。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const verbose = process.argv.includes('--verbose');
(async () => {
  const core = await import('../functions/api/_rag-core.js');
  const { RAG_KB } = await import('../functions/api/_rag-kb.js');
  const set = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/rag-eval.json'), 'utf8'));
  const rows = []; let hit1 = 0, hit4 = 0, mrrSum = 0, ansTotal = 0, ansHit4 = 0, refTotal = 0, refCorrect = 0, ansRefused = 0, refAnswered = 0;
  for (const q of set.questions) {
    const r = core.retrieve(RAG_KB, q.question, { context: q.context || {} });
    const ids = r.hits.map(h => h.id), types = r.hits.map(h => h.type);
    let rank = 0;
    if (q.answerable) {
      ansTotal++;
      for (let i = 0; i < r.hits.length; i++) {
        const h = r.hits[i];
        if ((q.expect_ids || []).includes(h.id) || (q.expect_types || []).includes(h.type)) { rank = i + 1; break; }
      }
      if (rank === 1) hit1++;
      if (rank > 0 && rank <= 4) { hit4++; ansHit4++; }
      if (rank > 0) mrrSum += 1 / rank;
      if (r.refuse) ansRefused++;
    } else {
      refTotal++;
      if (r.refuse) refCorrect++; else refAnswered++;
    }
    rows.push({
      id: q.id, question: q.question, category: q.category, answerable: q.answerable,
      intent: r.intent, refused: r.refuse, strong: r.strong, hit_rank: q.answerable ? rank : null,
      top3: r.hits.slice(0, 3).map(h => ({ id: h.id, type: h.type, title: h.title, score: h.score, vec: h.vec, cov: h.coverage })),
      query_tokens: r.query_tokens, took_ms: r.took_ms
    });
    if (verbose) {
      console.log(`${q.id} ${q.answerable ? '应答' : '应拒'} rank=${rank || '-'} refuse=${r.refuse} intent=${r.intent} | ${q.question}`);
      console.log('   ', r.hits.slice(0, 3).map(h => `${h.id}(${h.type},${h.score}/vec${h.vec}/cov${h.coverage})`).join(' | '));
    }
  }
  const summary = {
    total: set.questions.length, answerable: ansTotal, refusal: refTotal,
    retrieval_hit_at_1: +(hit1 / ansTotal).toFixed(4),
    retrieval_hit_at_4: +(hit4 / ansTotal).toFixed(4),
    mrr_at_4: +(mrrSum / ansTotal).toFixed(4),
    refusal_accuracy: +(refCorrect / refTotal).toFixed(4),
    false_refusal_rate: +(ansRefused / ansTotal).toFixed(4),
    false_accept_rate: +(refAnswered / refTotal).toFixed(4)
  };
  console.log(JSON.stringify(summary, null, 2));
  const outPath = path.join(ROOT, 'data/rag-eval-offline.json');
  fs.writeFileSync(outPath, JSON.stringify({ version: set.version, generated_at: new Date().toISOString(), summary, rows }, null, 2) + '\n');
  console.log('written', outPath);
})();
