# 雅思备考 Hub（ielts-study-hub）

个人独立开发的雅思备考站，线上地址：<https://yasihub.com>。技术栈：Cloudflare Pages（静态多页 HTML/CSS/JS）+ Pages Functions + KV（`SYNC_KV`）。仓库 `main` 分支 push 后自动部署。

主要模块：落地页 / 首页、机经、口语、写作、单词、句子、计划、回顾、素材、设置、会员与后台管理。

## 本地开发

```bash
# 本地静态服务（默认 8778，仅静态页面；完整 /api 需要 Cloudflare 环境或代理）
npm run serve

# 静态门禁 / 语法检查
npm test
```

## AI 答疑（RAG 知识库问答）

入口在口语页与写作页顶部「问 AI」。登录后可用，回答只依据站内知识库，附出处卡片（题卡/模板/词库/评分锚点），检索不到会明确说「知识库里没有」并给站内入口。

- 知识库来源（只读，不改动原题库/模板/词库）：
  - 89 条口语题卡（`js/data-static.js` 的 `SPEAKING_BANK`：P1 37 + P2 52）
  - 42 套写作模板（`js/factory-writing.js` 的 `WRITING`）
  - 6 本官方真题词库（`data/official-banks/`：AWL / 题干高频 / 高频词组 / 阅读原文 / 听力原文 / 听力答案，合计 10,119 词，按章节切分为 176 块）
  - 2 块评分口径 + 2 块使用指南（从 `js/writing.js` 的考官原话锚点与口语评分口径整理）
- 检索：离线构建 311 个知识块，每块带 `id / 类型 / 题号或标题 / 站内链接`；256 维有符号哈希稀疏向量（离线 TF-IDF + 查询端同构哈希）+ 关键词覆盖 + 意图/上下文重排（top12 → top4）。
- 生成：`functions/api/rag.js` 复用站内已有 `AI_API_KEY / AI_BASE_URL / AI_MODEL` 上游，不新增付费服务；强制 JSON 输出、引用白名单校验、无可靠命中时服务端直接拒答（不调模型）。
- 文件：`functions/api/rag.js`（接口）、`_rag-core.js`（检索/重排/提示词/校验）、`_rag-kb.js`（生成的索引）、`css/rag-qa.css`、`js/rag-qa.js`。
- 可选环境变量：`AI_RAG_DAILY_LIMIT`（默认账户 80 次/天）、`AI_RAG_IP_LIMIT`（默认 IP 200 次/天）。

重建知识库 / 跑离线评测：

```bash
node tools/rag_build_kb.cjs   # 重新生成 functions/api/_rag-kb.js
node tools/rag_eval.cjs       # 30 条评测集检索/拒答评测 → data/rag-eval-offline.json
```

评测集与完整方案/指标/Bad Case/作品集文案见 [`docs/RAG答疑-方案与评测.md`](docs/RAG答疑-方案与评测.md)。

## 版本与缓存

`sw.js` 的 `CACHE` 版本修改时同步追加一行到 `sw-版本注记.md`；页面引用本地 CSS/JS 带 `?v=YYYYMMDDx`，同一资源全站版本需一致（`npm test` 会检查）。


作者作品集：<https://runzhi-product-portfolio.pages.dev/>（AI 应用与产品方向，含本项目的产品案例）
