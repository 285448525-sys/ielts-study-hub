#!/usr/bin/env node
/* build-css.cjs — 从 css/common.css 生成两份发布副本（第1批：token 单源）
   为什么要有这支：
     · css/common.min.css   —— 21 页实际引用的压缩副本，以前是手工压缩，改了 common.css 容易忘同步；
     · css/common-theme.css —— 5 个独立页（404 / admin / errorbook / index / login）用的纯变量副本，
       头注释写着「自动生成」其实是手拷贝，common.css 改了 token 它不会跟着变。
   现在两份文件都只由本脚本生成，改颜色/变量只改 css/common.css，然后运行：
       node scripts/build-css.cjs          生成并写盘
       node scripts/build-css.cjs --check  只校验是否最新（不一致退出码 1）
   压缩规则保持保守：只去注释、压空白、删 { } ; , 两侧空白，不动 calc()/var()/引号内内容。 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'css', 'common.css');
const THEME_OUT = path.join(ROOT, 'css', 'common-theme.css');
const MIN_OUT = path.join(ROOT, 'css', 'common.min.css');

const THEME_HEADER = '/* 自动生成：颜色源码只改 css/common.css。本文件是供独立页使用的纯变量发布副本，不包含组件规则。生成：node scripts/build-css.cjs */';
const TOKEN_SELECTORS = new Set([
  ':root',
  '[data-theme="dark"]',
  ':root[data-scheme="cool"]:not([data-theme="dark"])',
  ':root[data-scheme="warm"]:not([data-theme="dark"])'
]);

/* 去掉 CSS 注释（引号内的 /* 不当注释；引号内的内容原样保留） */
function stripComments(css) {
  let out = '', i = 0, q = null;
  while (i < css.length) {
    const ch = css[i];
    if (q) {
      out += ch;
      if (ch === '\\') { out += css[i + 1] || ''; i += 2; continue; }
      if (ch === q) q = null;
      i++; continue;
    }
    if (ch === '"' || ch === "'") { q = ch; out += ch; i++; continue; }
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end < 0 ? css.length : end + 2;
      out += ' ';
      continue;
    }
    out += ch; i++;
  }
  return out;
}

/* 解析顶层规则块（跳过 @import 等无块语句）；返回 [{ prelude, body }] */
function topLevelRules(clean) {
  const rules = [];
  let i = 0, n = clean.length;
  while (i < n) {
    while (i < n && /\s/.test(clean[i])) i++;
    if (i >= n) break;
    let start = i, q = null;
    while (i < n) {
      const ch = clean[i];
      if (q) {
        if (ch === '\\') { i += 2; continue; }
        if (ch === q) q = null;
        i++; continue;
      }
      if (ch === '"' || ch === "'") { q = ch; i++; continue; }
      if (ch === '{' || ch === ';') break;
      i++;
    }
    if (i >= n) break;
    if (clean[i] === ';') { i++; continue; }
    const prelude = clean.slice(start, i).trim();
    let depth = 1, j = i + 1; q = null;
    while (j < n && depth > 0) {
      const ch = clean[j];
      if (q) {
        if (ch === '\\') { j += 2; continue; }
        if (ch === q) q = null;
      } else if (ch === '"' || ch === "'") q = ch;
      else if (ch === '{') depth++;
      else if (ch === '}') depth--;
      j++;
    }
    const body = clean.slice(i + 1, j - 1);
    rules.push({ prelude: prelude.replace(/\s+/g, ' '), body });
    i = j;
  }
  return rules;
}

/* 把一段声明体切成声明数组（按分号切，忽略括号/引号里的分号） */
function splitDecls(body) {
  const out = []; let cur = '', depth = 0, q = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (q) { cur += ch; if (ch === '\\') { cur += body[++i] || ''; continue; } if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ';' && depth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/* 纯自定义属性块 → 'prop:value;prop:value'（值内只压连续空白） */
function normalizeVarDecls(body) {
  const decls = splitDecls(body);
  if (!decls.length) return null;
  const out = [];
  for (const d of decls) {
    const m = /^(--[a-zA-Z0-9-]+)\s*:\s*([\s\S]+)$/.exec(d);
    if (!m) return null;                       // 出现非变量声明 → 不是纯变量块
    out.push(m[1] + ':' + m[2].replace(/\s+/g, ' ').trim());
  }
  return out.join(';');
}

/* 生成 css/common-theme.css：只抽顶层纯变量块（:root / 深色 / 冷色 / 暖灰），按源文件顺序 */
function generateThemeCSS(commonCss) {
  const clean = stripComments(commonCss);
  const lines = [];
  for (const r of topLevelRules(clean)) {
    if (!TOKEN_SELECTORS.has(r.prelude)) continue;
    const decls = normalizeVarDecls(r.body);
    if (!decls) continue;
    lines.push(r.prelude + '{' + decls + '}');
  }
  return THEME_HEADER + '\n' + lines.join('\n') + '\n';
}

/* 保守压缩：引号外压空白、删 { } ; , 两侧空白 */
function minifyCSS(css) {
  const noComments = stripComments(css);
  const parts = noComments.split(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g);
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (i % 2 === 1) { out += seg; continue; }      // 引号内原样
    out += seg.replace(/\s+/g, ' ').replace(/\s*([{};,])\s*/g, '$1');
  }
  return out.replace(/^\s+|\s+$/g, '') + '\n';
}

function main() {
  const common = fs.readFileSync(SRC, 'utf8');
  const theme = generateThemeCSS(common);
  const min = minifyCSS(common);
  if (process.argv.includes('--check')) {
    const curTheme = fs.existsSync(THEME_OUT) ? fs.readFileSync(THEME_OUT, 'utf8') : '';
    const curMin = fs.existsSync(MIN_OUT) ? fs.readFileSync(MIN_OUT, 'utf8') : '';
    const bad = [];
    if (curTheme !== theme) bad.push('css/common-theme.css');
    if (curMin !== min) bad.push('css/common.min.css');
    if (bad.length) { console.error('需要重新生成：' + bad.join('、') + '（运行 node scripts/build-css.cjs）'); process.exit(1); }
    console.log('CSS 产物是最新的。');
    return;
  }
  fs.writeFileSync(THEME_OUT, theme);
  fs.writeFileSync(MIN_OUT, min);
  console.log('已生成 css/common-theme.css（' + theme.split('\n').length + ' 行）与 css/common.min.css（' + Buffer.byteLength(min) + ' 字节）');
}

if (require.main === module) main();
module.exports = { stripComments, topLevelRules, generateThemeCSS, minifyCSS };