/* CI-01 静态门禁：只读源码做一致性/语法检查，不改任何运行时文件。
   为什么需要这支（12-15）：全站价格、静态资源版本号、Functions 语法这三件事历史上都是
   「人肉对齐」，漏一次就是线上事故——价格前后端对不上（用户看到的价和下单的价不同）、
   HTML 引用了不存在的资源（页面白屏/功能静默缺失）、functions/api/*.js 语法错（接口整页 500）。
   把这三件事钉成「不通过即阻断合入」的门禁，跑在 CI（见 .github/workflows/ci.yml）。

   三段检查：
   ① 定价一致性：js/pricing.js 的 VIP_PLANS 三档（week/month/quarter）的价格/天数/名称，
      必须与 functions/api/_vip.js 的 PLANS 完全一致。两端各是前端/服务端的价格真源
      （_vip.js 注释原文：「必须与 js/pricing.js 的 VIP_PLANS 一致……不一致 CI 直接红」）。
      解析用正则读源码，不 require（pricing.js 是浏览器脚本、_vip.js 是 ESM，require 会挂）。
   ② 静态资源版本一致性。先看本仓库的**实际约定**，规则以现状为准：
      · HTML 引用的公共 JS/CSS 用 `?v=YYYYMMDDx`（日期序列 + 小写后缀），按页单独升版；
      · sw.js 的 CACHE 是另一套计数（如 ielts-hub-v990），PRECORE/IDLE_PRECACHE 只登记
        **路径、不写 ?v=**（sw.js 头注释：缓存键一律去 ?v= 的 pathname）。
      → 所以「HTML 版本号 == sw.js 版本号」在这套约定下不成立，也不该做等值比较。
        可执行的三条规则：
        R1 必须存在：PRECORE/IDLE_PRECACHE 登记的本地文件、HTML 引用的本地 js/css 都要真存在；
        R2 版本号必须存在且格式合法（日期序列 8 位 + 0~2 位小写后缀），且同一页对同一资源
           只能有一个版本（同页双版本 = 缓存刷新不定 = 阻断）；
        R3 不能倒退：同一资源跨页版本不一致时取最新版本，比它旧的记「未对齐」——本仓库按页
           单独升版是既定约定（12-14 只给 home/materials/practice 升了 common.min.css），
           故跨页并存降级为 WARN 列出、不阻断；阻断的只有 R1/R2。
      · 附带：PRECORE 是 sw.js isKnownPage 的唯一名单（sw.js 注释：html 一条不许摘），
        故根目录每个 HTML 都必须在 PRECORE 里，漏登记 = 离线 503 退化成冒充首页 → 阻断。
   ③ API 语法：functions/api/*.js 逐个 node --check；Node 20 对无 type:module 的 .js 可能
      不认 ESM，故失败时回退用 stdin + --input-type=module 再检一次。sw.js 也顺带查一遍。

   用法（不需要起服务器、不联网）：node tests/_ci_static.cjs
   退出码：0 = 全绿；1 = 有阻断项（CI 门禁即以此为准）。 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/^﻿/, '');

let pass = 0, fail = 0, warn = 0;
const ok = (name, extra) => { pass++; console.log('  ok   ' + name + (extra !== undefined ? '  ' + extra : '')); };
const red = (name, extra) => { fail++; console.log('  RED  ' + name + (extra !== undefined ? '  ' + extra : '')); };
const warnLine = (name) => { warn++; console.log('  WARN ' + name); };

function section(title) { console.log('\n== ' + title + ' =='); }

/* 取对象字面量里的某个字段：兼容 '19' / 19 / 空串 */
function field(src, key) {
  const re = new RegExp('\\b' + key + "\\s*:\\s*(?:'([^']*)'|\"([^\"]*)\"|([^,}\\s]+))");
  const m = re.exec(src);
  if (!m) return undefined;
  return (m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);
}

function toNum(v) {
  if (v === undefined || v === null) return NaN;
  const s = String(v).trim();
  return s === '' ? 0 : Number(s);
}

/* ==========================================================================
   ① 定价一致性
   ========================================================================== */
section('① 定价一致性：js/pricing.js VIP_PLANS vs functions/api/_vip.js PLANS');
const PLAN_IDS = ['week', 'month', 'quarter'];
(function checkPricing() {
  const fe = readSrc('js/pricing.js');
  const be = readSrc('functions/api/_vip.js');

  /* 前端：每个套餐是一个不含嵌套花括号的对象字面量，带 id:'week' 这类标记 */
  const feMap = new Map();
  for (const m of fe.matchAll(/\{[^{}]*\bid\s*:\s*'(week|month|quarter)'[^{}]*\}/g)) {
    const body = m[0];
    const id = field(body, 'id');
    feMap.set(id, {
      name: field(body, 'name'),
      price: field(body, 'price'),
      orig: field(body, 'orig'),
      unit: field(body, 'unit'),
    });
  }

  /* 服务端：PLANS = { week: { ... }, month: { ... }, quarter: { ... } } */
  const beMap = new Map();
  const plansBlock = /PLANS\s*=\s*\{([\s\S]*?)\n\};/.exec(be);
  if (!plansBlock) {
    red('functions/api/_vip.js 里找不到 PLANS 对象字面量（解析失败）');
    return;
  }
  for (const m of plansBlock[1].matchAll(/\b(week|month|quarter)\s*:\s*\{([^{}]*)\}/g)) {
    const id = m[1];
    const body = m[2];
    beMap.set(id, {
      name: field(body, 'name'),
      days: field(body, 'days'),
      price: field(body, 'price'),
      orig: field(body, 'orig'),
    });
  }

  const feIds = [...feMap.keys()].sort().join(',');
  const beIds = [...beMap.keys()].sort().join(',');
  if (!feMap.size) { red('js/pricing.js 里解析不到任何 VIP_PLANS 套餐（week/month/quarter）'); return; }
  if (!beMap.size) { red('functions/api/_vip.js 里解析不到任何 PLANS 套餐（week/month/quarter）'); return; }
  (feMap.size === 3 && beIds === PLAN_IDS.slice().sort().join(','))
    ? ok('两端套餐集合完整：' + PLAN_IDS.join(' / '))
    : red('两端套餐集合不一致', 'pricing=[' + feIds + '] api=[' + beIds + ']');

  /* 12-15 审阅补充：只比两份套餐表还不够 —— 页面/脚本里残留的「周卡 ¥19 / 首购 ¥19 起」
     在改价后会继续显示旧价。扫描所有站点 HTML/JS（排除定价真源本身）里的这类营销文案，
     只要出现数字就必须与 VIP_PLANS.week.price 一致。admin.html 的示例备注不算用户报价，跳过。 */
  const weekPrice = String(toNum(feMap.get('week') ? feMap.get('week').price : NaN));
  const hardcoded = [];
  const sourceFiles = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'))
    .concat(fs.readdirSync(path.join(ROOT, 'js')).filter((f) => f.endsWith('.js')).map((f) => 'js/' + f));
  for (const rel of sourceFiles) {
    if (rel === 'js/pricing.js' || rel === 'admin.html') continue;
    const src = readSrc(rel);
    for (const m of src.matchAll(/(?:周卡[^\r\n¥]{0,12}¥|首购[^\r\n¥]{0,12}¥)(\d+(?:\.\d+)?)/g)) {
      if (m[1] !== weekPrice) hardcoded.push(rel + ' -> ' + m[0]);
    }
  }
  hardcoded.length
    ? red('页面/脚本写死周卡营销价，与定价真源不一致（真源 ¥' + weekPrice + '）', hardcoded.slice(0, 8).join(' · '))
    : ok('页面/脚本未发现与定价真源冲突的周卡营销价');

  for (const id of PLAN_IDS) {
    const a = feMap.get(id);
    const b = beMap.get(id);
    if (!a || !b) { red('套餐 ' + id + ' 只在' + (!a ? '服务端' : '前端') + '存在'); continue; }

    /* 前端天数来源：unit（如 '7 天'），没有就退回 name（如 '7 天卡'） */
    const unitDays = /(\d+)\s*天/.exec(String(a.unit || '')) || /(\d+)\s*天/.exec(String(a.name || ''));
    if (!a.unit) warnLine('套餐 ' + id + ' 的 unit 字段为空，天数改由 name 推断');
    if (!unitDays) { red('套餐 ' + id + ' 前端 unit/name 里推不出天数', JSON.stringify(a)); continue; }

    const feDays = Number(unitDays[1]);
    const beDays = toNum(b.days);
    const fePrice = toNum(a.price);
    const bePrice = toNum(b.price);
    const feOrig = toNum(a.orig);
    const beOrig = toNum(b.orig);   // 服务端没有 orig 时是 0，前端是空串 → toNum 后也是 0

    if (Number.isFinite(feDays) && feDays === beDays) ok('套餐 ' + id + ' 天数一致 = ' + beDays + ' 天');
    else red('套餐 ' + id + ' 天数不一致', '前端=' + feDays + ' 服务端=' + b.days);

    if (Number.isFinite(fePrice) && fePrice === bePrice) ok('套餐 ' + id + ' 价格一致 = ¥' + bePrice);
    else red('套餐 ' + id + ' 价格不一致', '前端=' + JSON.stringify(a.price) + ' 服务端=' + JSON.stringify(b.price));

    if (feOrig === beOrig) ok('套餐 ' + id + ' 原价一致 = ' + (beOrig ? '¥' + beOrig : '无原价'));
    else red('套餐 ' + id + ' 原价不一致', '前端=' + JSON.stringify(a.orig) + ' 服务端=' + JSON.stringify(b.orig));

    if (String(a.name) === String(b.name)) ok('套餐 ' + id + ' 名称一致 = ' + b.name);
    else red('套餐 ' + id + ' 名称不一致', '前端=' + JSON.stringify(a.name) + ' 服务端=' + JSON.stringify(b.name));
  }
})();

/* ==========================================================================
   ② 静态资源版本一致性
   ========================================================================== */
section('② 静态资源与 sw.js 版本一致性');
console.log('  规则：sw.js 的 PRECORE/IDLE_PRECACHE 只登记路径、不写 ?v=（缓存键去 ?v=），');
console.log('        HTML 用 ?v=YYYYMMDDx 且按页单独升版 —— 故不做 HTML↔sw 版本等值比较；');
console.log('        执行 R1 必须存在 / R2 版本号存在且格式合法、同页唯一 / R3 跨页未对齐仅 WARN。');

const swSrc = readSrc('sw.js');
const cacheMatch = /const\s+CACHE\s*=\s*'([^']+)'/.exec(swSrc);
if (cacheMatch) ok('sw.js CACHE 版本可解析 = ' + cacheMatch[1]);
else red('sw.js 找不到 CACHE 版本常量');

function readArr(name) {
  const s = swSrc.indexOf('const ' + name + ' = [');
  if (s < 0) return null;
  const e = swSrc.indexOf('];', s);
  if (e < 0) return null;
  /* 只取数组字面量那段，避免把注释里的示例条目当数据 */
  return [...swSrc.slice(s, e).matchAll(/'(\/[^']+)'/g)].map((m) => m[1]);
}

const pre = readArr('PRECORE');
const idle = readArr('IDLE_PRECACHE');
const externalOrBinary = /^(https?:)|\.(png|jpe?g|svg|ico|webmanifest|mp3|wav)$/i;

function checkArr(name, arr) {
  if (!arr) { red('sw.js 找不到 ' + name + ' 数组（或数组格式已变，需同步本脚本的解析）'); return; }
  const dup = [...new Set(arr.filter((v, i) => arr.indexOf(v) !== i))];
  dup.length
    ? red(name + ' 有重复条目', dup.join(' · '))
    : ok(name + ' 无重复条目（' + arr.length + ' 条）');

  const missing = arr.filter((f) => !externalOrBinary.test(f) && !fs.existsSync(path.join(ROOT, f.replace(/^\//, ''))));
  missing.length
    ? red(name + ' 登记了但仓库里不存在（死条目）', missing.join(' · '))
    : ok(name + ' 每条本地文件都真实存在');

  const badVersion = arr.filter((f) => /\?v=/.test(f));
  badVersion.length
    ? red(name + ' 条目里写了 ?v=（sw.js 约定只登记路径，缓存键去 ?v=）', badVersion.slice(0, 5).join(' · '))
    : ok(name + ' 条目均只含路径、未写 ?v=');
}
checkArr('PRECORE', pre);
checkArr('IDLE_PRECACHE', idle);

/* PRECORE 是 isKnownPage 唯一名单：根目录每个 HTML 都必须在里面 */
const htmlFiles = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'));
const notPrecached = htmlFiles.filter((f) => !(pre || []).includes('/' + f));
notPrecached.length
  ? red('根目录 HTML 未登记进 PRECORE（isKnownPage 依赖它，离线导航会退化成冒充首页）', notPrecached.join(' · '))
  : ok('根目录 ' + htmlFiles.length + ' 个 HTML 全部登记进 PRECORE');

/* 扫 HTML 引用：普通 src/href + data-late-src（逗号分隔的惰性加载串）。
   属性名左侧要求空白，避免把 data-late-src 误当成 src。 */
const refRe = /(?:^|\s)(?:src|href|data-late-src)\s*=\s*"([^"]+)"/g;
const byRes = new Map();   // path -> [{ page, version }]
let refCount = 0;
let localRefCount = 0;

for (const page of htmlFiles) {
  const html = readSrc(page);
  for (const m of html.matchAll(refRe)) {
    refCount++;
    for (const raw of m[1].split(',')) {
      const u = raw.trim();
      if (!/\.(js|css)(\?|$)/i.test(u)) continue;
      if (/^(https?:)?\/\//.test(u)) continue;   // 外链不归本仓管
      localRefCount++;
      const qIndex = u.indexOf('?');
      const p = u.slice(0, qIndex < 0 ? u.length : qIndex).replace(/^\//, '');
      const query = qIndex < 0 ? '' : u.slice(qIndex + 1);
      const vm = /^v=([0-9A-Za-z._-]+)$/.exec(query);
      /* 同页同一资源允许多次出现：例如 preload 与 defer 双引用，仍必须逐条校验版本，
         否则 seen 去重会把后面那条漏写 ?v= / 写错版本的情况直接吞掉（12-15 审阅发现）。 */

      if (!vm) {
        red('引用缺 ?v= 版本号', page + ' -> ' + u);
        continue;
      }
      const ver = vm[1];
      if (!/^\d{8}[a-z]{0,2}$/.test(ver)) {
        red('版本号格式非法（约定 YYYYMMDD + 0~2 位小写后缀）', page + ' -> ' + u);
      }
      if (!fs.existsSync(path.join(ROOT, p))) {
        red('引用文件不存在', page + ' -> ' + p);
      }
      if (!byRes.has(p)) byRes.set(p, []);
      byRes.get(p).push({ page, version: ver });
    }
  }
}
ok('扫描 ' + htmlFiles.length + ' 个 HTML：' + refCount + ' 条 src/href/data-late-src，其中本地 js/css ' + localRefCount + ' 处 / ' + byRes.size + ' 个资源');

/* R2 同页双版本（阻断） */
let samePageConflict = 0;
for (const [p, list] of byRes) {
  const perPage = new Map();
  for (const { page, version } of list) {
    if (!perPage.has(page)) perPage.set(page, new Set());
    perPage.get(page).add(version);
  }
  for (const [page, vers] of perPage) {
    if (vers.size > 1) {
      samePageConflict++;
      red('同一页对同一资源写了多个版本', page + ' -> ' + p + ' = ' + [...vers].join(' / '));
    }
  }
}
if (!samePageConflict) ok('同一页内没有「同资源多版本」的版本倒退');

/* R3 跨页未对齐（WARN，不阻断） */
const verKey = (v) => {
  const m = /^(\d{8})([a-z]*)$/.exec(v);
  return m ? Number(m[1]) * 1000 + (m[2] ? m[2].charCodeAt(0) : 0) : -1;
};
let drift = 0;
for (const [p, list] of byRes) {
  const vers = [...new Set(list.map((x) => x.version))];
  if (vers.length <= 1) continue;
  drift++;
  const latest = vers.slice().sort((a, b) => verKey(b) - verKey(a))[0];
  const behind = list.filter((x) => x.version !== latest);
  warnLine(p + ' 跨页版本未对齐：最新 ' + latest + '（' + list.filter((x) => x.version === latest).length + ' 页），'
    + behind.map((x) => x.page + '@' + x.version).join(' · '));
}
if (!drift) ok('每个资源在 HTML 里的版本全站一致');

/* ==========================================================================
   ③ Functions / sw.js 语法
   ========================================================================== */
section('③ 语法检查（node --check）');

function checkSyntax(file) {
  const abs = path.join(ROOT, file);
  const direct = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8', timeout: 30000 });
  if (direct.status === 0) return { ok: true, mode: 'file' };
  /* Node 20 对无 type:module 的 .js 可能按 CJS 解析 ESM → 用 stdin + input-type=module 再检一次 */
  const src = fs.readFileSync(abs, 'utf8');
  const viaStdin = spawnSync(process.execPath, ['--check', '--input-type=module'], {
    input: src, encoding: 'utf8', timeout: 30000,
  });
  if (viaStdin.status === 0) return { ok: true, mode: 'stdin(module)' };
  const err = String(viaStdin.stderr || direct.stderr || '').split('\n')
    .filter((l) => l.trim() && !/^\s*\^+\s*$/.test(l)).slice(0, 6).join(' | ');
  return { ok: false, mode: 'file+stdin', err };
}

const apiDir = path.join(ROOT, 'functions', 'api');
const apiFiles = fs.readdirSync(apiDir).filter((f) => f.endsWith('.js')).sort();
if (!apiFiles.length) {
  red('functions/api/ 下没有任何 .js 文件（路径或目录结构已变）');
} else {
  for (const f of apiFiles) {
    const r = checkSyntax(path.join('functions', 'api', f));
    r.ok
      ? ok('functions/api/' + f + (r.mode === 'file' ? '' : '（ESM 经 stdin 校验）'))
      : red('functions/api/' + f + ' 语法错误', r.err);
  }
}
/* 12-15 审阅补充：functions/ 根目录也有路由文件（如 audio.js），不能只查 api/ 子目录。 */
const rootFnFiles = fs.readdirSync(path.join(ROOT, 'functions')).filter((f) => f.endsWith('.js')).sort();
for (const f of rootFnFiles) {
  const r = checkSyntax(path.join('functions', f));
  r.ok ? ok('functions/' + f + ' 语法通过') : red('functions/' + f + ' 语法错误', r.err);
}
/* 12-15 审阅补充：node --check 只查语法，查不到 import './_vip.js' 指向的文件没入库。
   逐个解析相对 import 目标，缺失即阻断（比运行时 module-not-found 提前一步）。 */
const missingImports = [];
const scanImports = (dir, relDir) => {
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.js')) continue;
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    const rel = relDir + '/' + f;
    for (const m of src.matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
      const target = path.normalize(path.join(path.join(ROOT, relDir), m[1]));
      if (!fs.existsSync(target)) missingImports.push(rel + ' -> ' + m[1]);
    }
  }
};
scanImports(apiDir, 'functions/api');
scanImports(path.join(ROOT, 'functions'), 'functions');
missingImports.length
  ? red('functions 下的相对 import 目标不存在（模块未入库/路径写错）', missingImports.join(' · '))
  : ok('functions 下所有相对 import 目标均存在');
const swr = checkSyntax('sw.js');
swr.ok ? ok('sw.js 语法通过') : red('sw.js 语法错误', swr.err);

/* ==========================================================================
   ④ CSS 产物与 token 单源（2026-12-21 第1批）
   背景：common.min.css 与 common-theme.css 曾是手工副本，改了 common.css 容易忘同步；
   现在两份产物只由 scripts/build-css.cjs 生成，本段校验它们没有落后，并守住两条约定：
     · 页面样式 / 内联 <style> 不许在 :root 里覆盖全局 token（过渡期白名单见 ALLOW）；
     · 外观选择器不许写 html[data-scheme] 去压 [data-theme="dark"]（红线）。
   ========================================================================== */
section('④ CSS 产物与 token 单源（common.css → common-theme.css / common.min.css）');
(function checkCssSingleSource() {
  let builder;
  try { builder = require('../scripts/build-css.cjs'); }
  catch (e) { red('scripts/build-css.cjs 无法加载', String(e.message || e).slice(0, 160)); return; }
  const commonCss = read('css/common.css');
  builder.generateThemeCSS(commonCss) === read('css/common-theme.css')
    ? ok('css/common-theme.css 与 common.css 变量块一致（脚本产物）')
    : red('css/common-theme.css 落后：运行 node scripts/build-css.cjs');
  builder.minifyCSS(commonCss) === read('css/common.min.css')
    ? ok('css/common.min.css 与 common.css 压缩结果一致（脚本产物）')
    : red('css/common.min.css 落后：运行 node scripts/build-css.cjs');

  /* 全局 token 名：顶层 :root / 深色 / 两套外观块里定义的变量 */
  const globalTokens = new Set();
  for (const r of builder.topLevelRules(builder.stripComments(commonCss))) {
    if (!/^(:root|\[data-theme="dark"\]|:root\[data-scheme=)/.test(r.prelude)) continue;
    for (const m of r.body.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)) globalTokens.add(m[1]);
  }

  /* 过渡期白名单：同名但值不同、留到所属批次迁（admin 第5批，review 第4批） */
  const ALLOW = { 'admin.html': ['--ink', '--warn', '--ok'], 'review.html': ['--radius', '--shadow'] };
  const offenders = [];
  const scanRoot = (label, text) => {
    const clean = builder.stripComments(text);
    for (const m of clean.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      const sel = m[1].trim().replace(/\s+/g, ' ');
      if (!/^:root(\b|\[|$)/.test(sel)) continue;
      const hit = [...m[2].matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)].map(x => x[1]).filter(x => globalTokens.has(x));
      const bad = hit.filter(x => !(ALLOW[label] || []).includes(x));
      if (bad.length) offenders.push(label + ':' + bad.join(','));
    }
  };
  for (const f of fs.readdirSync(path.join(ROOT, 'css/p')).filter(x => x.endsWith('.css'))) scanRoot('css/p/' + f, read('css/p/' + f));
  const htmlFiles = fs.readdirSync(ROOT).filter(f => f.endsWith('.html')).sort();
  for (const h of htmlFiles) {
    for (const m of read(h).matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) scanRoot(h, m[1]);
  }
  offenders.length
    ? red('页面样式在 :root 里覆盖了全局 token（应直接用公共变量）', offenders.slice(0, 8).join(' · '))
    : ok('页面 CSS / 内联样式没有 :root 级全局 token 覆盖（白名单 2 页待所属批次清）');

  const redline = [];
  const scanRed = (label, text) => { if (/html\[data-scheme/.test(text)) redline.push(label); };
  for (const f of ['css/common.css', 'css/common-theme.css', ...fs.readdirSync(path.join(ROOT, 'css/p')).map(x => 'css/p/' + x)]) scanRed(f, read(f));
  for (const h of htmlFiles) scanRed(h, read(h));
  redline.length
    ? red('出现 html[data-scheme] 高优先级选择器（会压掉深色）', redline.join(' · '))
    : ok('外观/深色选择器红线未触碰（无 html[data-scheme]）');

  /* 已迁移页硬编码检查：第 1 批尚未迁移任何页面；第 3 批起逐页把页名加进列表后再启用 */
  const MIGRATED_PAGES = [];
  if (!MIGRATED_PAGES.length) ok('迁移页硬编码色值检查：第 1 批无迁移页，跳过');
})();

/* ==========================================================================
   汇总
   ========================================================================== */
console.log('\n结果：' + pass + ' 过 / ' + fail + ' 阻断 / ' + warn + ' 警告');
if (fail) {
  console.log('静态门禁未通过：先修上面的 RED 项（不要为此改本脚本的判据，除非约定本身变了）。');
  process.exit(1);
}
console.log('静态门禁通过。');