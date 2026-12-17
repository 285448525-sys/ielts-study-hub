#!/usr/bin/env node
/**
 * scripts/backup-kv.mjs — Cloudflare KV backup export (DATA-01)
 *
 * Purpose
 *   Export keys with the specified prefixes from a KV namespace one by one as JSONL via the Cloudflare REST API,
 *   for restore/re-import after "accidental deletion, accidental modification, or account loss". Doesn't depend on wrangler; runs on any machine with
 *   Node.js 20+ installed.
 *
 * Usage
 *   # 1) Prepare environment variables (set only in the current shell; never write them into the repo/scripts)
 *   export CLOUDFLARE_ACCOUNT_ID=<32-character account ID>
 *   export CLOUDFLARE_API_TOKEN=<API Token; backup only needs KV:Read>
 *   export CLOUDFLARE_KV_NAMESPACE_ID=<KV namespace ID>
 *
 *   # 2) Full export (default 8 prefixes)
 *   node scripts/backup-kv.mjs
 *
 *   # 3) Specify prefixes / output directory / namespace (command-line args take precedence over environment variables)
 *   node scripts/backup-kv.mjs --prefix user: --prefix sync: --out ~/kv-backups
 *   node scripts/backup-kv.mjs --prefix vip:,order: --namespace <id> --concurrency 2
 *
 * Parameters
 *   --prefix <p>        Repeatable, comma-separated also supported. Defaults to exporting user: sync: meta: vip:
 *                       order: inv: inv2e: invst: eight prefixes (automatically includes variants like user:e:)
 *   --out <dir>         Output directory, default ./backups/ (the script creates it)
 *   --namespace <id>    KV namespace ID; defaults to reading CLOUDFLARE_KV_NAMESPACE_ID
 *   --concurrency <n>   Number of concurrent gets, default 4 (watch read quota on the free plan; don't set it too high)
 *   --help              Print this description
 *
 * Output
 *   <out>/kv-backup-YYYY-MM-DDTHH-MM-SSZ.jsonl, one key per line:
 *   {"key":"user:e:a@b.com","prefix":"user:","value":"...","metadata":{...},"expiration":...}
 *   value is stored as-is (string); metadata / expiration are kept when present, for reference during restore.
 *   File permissions are fixed at 0600 and the file must stay on the local machine/encrypted media — the backup contains password hashes and user sync data.
 *
 * Security notes (must read)
 *   - Use a least-privilege API Token: backup only needs "Account → Workers KV Storage → Read";
 *     restore requires Edit. Prefer scoping the Token to a single account/single namespace.
 *   - Keep environment variables only in the local shell or a password manager; don't write them into .env and commit, don't paste them into chat groups,
 *     don't write them into command-line history (use `read -s` or CI secrets).
 *   - The backup directory is already excluded in .gitignore (/backups/, *.jsonl), but still double-check
 *     `git status`; under no circumstances commit backups to Git.
 *   - The script doesn't print the Token or request headers; failure messages contain only the HTTP status and Cloudflare error code.
 *
 * Exit codes
 *   0 success; 1 some key export failed/config error; 130 interrupted by Ctrl-C.
 */

import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

const API_BASE = 'https://api.cloudflare.com/client/v4';
const DEFAULT_PREFIXES = ['user:', 'sync:', 'meta:', 'vip:', 'order:', 'inv:', 'inv2e:', 'invst:'];
const LIST_LIMIT = 1000;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 3;

function printUsage() {
  console.log(`用法: node scripts/backup-kv.mjs [--prefix <p>]... [--out <dir>] [--namespace <id>] [--concurrency <n>]

环境变量: CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN / CLOUDFLARE_KV_NAMESPACE_ID
默认前缀: ${DEFAULT_PREFIXES.join(' ')}
输出目录: ./backups/（文件名带 UTC 日期时间）
备份含密码哈希与用户数据，绝不入 Git。`);
}

function fail(message, code = 1) {
  console.error(`[backup-kv] 错误：${message}`);
  process.exit(code);
}

function parseArgs(argv) {
  const opts = {
    prefixes: [],
    out: 'backups',
    namespace: '',
    concurrency: 4,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    const eq = raw.indexOf('=');
    const flag = eq >= 0 ? raw.slice(0, eq) : raw;
    const inline = eq >= 0 ? raw.slice(eq + 1) : null;
    const takeValue = () => {
      if (inline !== null) return inline;
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) fail(`${flag} 缺少取值`);
      i += 1;
      return next;
    };

    if (flag === '--help' || flag === '-h') {
      opts.help = true;
    } else if (flag === '--prefix') {
      const value = takeValue().trim();
      if (!value) fail('--prefix 不能为空（空前缀会导出整个 namespace）');
      opts.prefixes.push(...value.split(',').map((s) => s.trim()).filter(Boolean));
    } else if (flag === '--out') {
      opts.out = takeValue().trim();
      if (!opts.out) fail('--out 不能为空');
    } else if (flag === '--namespace') {
      opts.namespace = takeValue().trim();
    } else if (flag === '--concurrency') {
      const n = Number(takeValue());
      if (!Number.isInteger(n) || n < 1 || n > 50) fail('--concurrency 需为 1–50 的整数');
      opts.concurrency = n;
    } else {
      fail(`未知参数：${raw}（--help 查看用法）`);
    }
  }

  if (opts.prefixes.length === 0) opts.prefixes = [...DEFAULT_PREFIXES];
  opts.prefixes = [...new Set(opts.prefixes)];
  return opts;
}

function summarizeErrors(errors) {
  if (!Array.isArray(errors) || errors.length === 0) return '';
  return errors
    .slice(0, 3)
    .map((e) => (e && typeof e.code === 'number' ? `code=${e.code}` : 'unknown'))
    .join(',');
}

async function apiFetch(path, { token } = {}) {
  const url = API_BASE + path;
  let lastError = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    let res;
    try {
      res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      lastError = new Error(`网络请求失败（${err && err.name ? err.name : 'error'}）`);
      if (attempt < MAX_ATTEMPTS) {
        await sleep(500 * attempt);
        continue;
      }
      throw lastError;
    }

    if (res.status === 429 || res.status >= 500) {
      const retryAfter = Number(res.headers.get('retry-after'));
      lastError = new Error(`HTTP ${res.status}`);
      if (attempt < MAX_ATTEMPTS) {
        const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : 500 * 2 ** (attempt - 1);
        await sleep(waitMs);
        continue;
      }
    }

    return res;
  }

  throw lastError || new Error('请求失败');
}

async function listKeys(namespaceId, prefix, accountId, token) {
  const keys = [];
  let cursor = '';

  for (;;) {
    const qs = new URLSearchParams({ limit: String(LIST_LIMIT), prefix });
    if (cursor) qs.set('cursor', cursor);

    const path = `/accounts/${encodeURIComponent(accountId)}/storage/kv/namespaces/${encodeURIComponent(namespaceId)}/keys?${qs.toString()}`;
    const res = await apiFetch(path, { token });
    const text = await res.text();

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`list 响应不是 JSON（HTTP ${res.status}）`);
    }

    if (!res.ok || data.success !== true) {
      const detail = summarizeErrors(data.errors);
      throw new Error(`list 失败 HTTP ${res.status}${detail ? `（${detail}）` : ''}`);
    }

    const page = Array.isArray(data.result) ? data.result : [];
    keys.push(...page);

    const next = data.result_info && data.result_info.cursor;
    if (!next || next === cursor || page.length === 0) break;
    cursor = next;
  }

  return keys;
}

async function getValue(namespaceId, keyName, accountId, token) {
  const path = `/accounts/${encodeURIComponent(accountId)}/storage/kv/namespaces/${encodeURIComponent(namespaceId)}/values/${encodeURIComponent(keyName)}`;
  const res = await apiFetch(path, { token });
  if (!res.ok) {
    // Don't echo the response body, to avoid writing internal error details into the backup log.
    throw new Error(`get 失败 HTTP ${res.status}`);
  }
  return await res.text();
}

async function forEachLimit(items, limit, worker) {
  let nextIndex = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}

function utcStamp(date = new Date()) {
  // 2026-12-15T03:12:45Z → 2026-12-15T03-12-45Z (filename-safe, keeps the UTC date)
  return date.toISOString().replace(/:/g, '-').replace(/\.\d+Z$/, 'Z');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    return 0;
  }

  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const token = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
  const namespaceId = (opts.namespace || process.env.CLOUDFLARE_KV_NAMESPACE_ID || '').trim();

  if (!accountId) fail('缺少 CLOUDFLARE_ACCOUNT_ID');
  if (!token) fail('缺少 CLOUDFLARE_API_TOKEN');
  if (!namespaceId) fail('缺少 KV namespace ID（--namespace 或 CLOUDFLARE_KV_NAMESPACE_ID）');

  const outDir = resolve(opts.out);
  await mkdir(outDir, { recursive: true });

  const fileName = `kv-backup-${utcStamp()}.jsonl`;
  const filePath = join(outDir, fileName);

  const stream = createWriteStream(filePath, { flags: 'wx', mode: 0o600, encoding: 'utf8' });
  stream.on('error', (err) => {
    console.error(`[backup-kv] 写文件失败：${err.message}`);
    process.exit(1);
  });

  let interrupted = false;
  process.once('SIGINT', () => {
    interrupted = true;
    console.error('\n[backup-kv] 收到 Ctrl-C：停止取数，已写入的行仍然有效（这是不完整备份）。再按一次可强制退出。');
  });

  const failures = [];
  let totalKeys = 0;
  let totalExported = 0;

  console.log(`[backup-kv] namespace=${namespaceId} 输出=${filePath}`);
  console.log(`[backup-kv] 前缀=${opts.prefixes.join(' ')} 并发=${opts.concurrency}`);

  for (const prefix of opts.prefixes) {
    if (interrupted) break;

    let keys;
    try {
      keys = await listKeys(namespaceId, prefix, accountId, token);
    } catch (err) {
      failures.push({ prefix, key: '(list)', error: err.message });
      console.error(`[backup-kv] ${prefix} list 失败：${err.message}`);
      continue;
    }

    totalKeys += keys.length;
    let exported = 0;
    console.log(`[backup-kv] ${prefix} 列出 ${keys.length} 个键`);

    await forEachLimit(keys, opts.concurrency, async (item) => {
      if (interrupted) return;
      const keyName = item && item.name ? String(item.name) : '';
      if (!keyName) {
        failures.push({ prefix, key: '(empty)', error: 'list 返回了空键名' });
        return;
      }
      try {
        const value = await getValue(namespaceId, keyName, accountId, token);
        if (interrupted) return;
        const record = { key: keyName, prefix, value };
        if (item.metadata !== undefined) record.metadata = item.metadata;
        if (item.expiration !== undefined) record.expiration = item.expiration;
        stream.write(JSON.stringify(record) + '\n');
        exported += 1;
        totalExported += 1;
      } catch (err) {
        failures.push({ prefix, key: keyName, error: err.message });
      }
    });

    console.log(`[backup-kv] ${prefix} 导出 ${exported}/${keys.length}`);
  }

  await new Promise((res) => stream.end(res));

  console.log(`[backup-kv] 汇总：键总数=${totalKeys} 成功=${totalExported} 失败=${failures.length}`);
  console.log(`[backup-kv] 文件=${filePath} 大小=${stream.bytesWritten}B`);

  if (failures.length > 0) {
    console.error('[backup-kv] 以下键未能导出（仅本机输出，勿外传）：');
    for (const f of failures.slice(0, 20)) {
      console.error(`  - ${f.prefix} ${f.key}：${f.error}`);
    }
    if (failures.length > 20) console.error(`  …另有 ${failures.length - 20} 条，见上一步重跑。`);
  }

  if (interrupted) return 130;
  return failures.length > 0 ? 1 : 0;
}

main()
  .then((code) => {
    if (typeof code === 'number') process.exit(code);
    process.exit(Number(process.exitCode) || 0);
  })
  .catch((err) => {
    console.error(`[backup-kv] 未预期错误：${err && err.message ? err.message : err}`);
    process.exit(1);
  });