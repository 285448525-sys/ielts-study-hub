#!/usr/bin/env node
/**
 * scripts/backup-kv.mjs — Cloudflare KV 备份导出（DATA-01）
 *
 * 用途
 *   通过 Cloudflare REST API 把 KV 命名空间里指定前缀的键逐条导出为 JSONL，
 *   用于「误删、误改、账号丢失」后的回灌恢复。不依赖 wrangler，可在任意装了
 *   Node.js 20+ 的机器上跑。
 *
 * 用法
 *   # 1) 准备环境变量（只在当前 shell 里设置，绝不写进仓库/脚本）
 *   export CLOUDFLARE_ACCOUNT_ID=<32 位账号 ID>
 *   export CLOUDFLARE_API_TOKEN=<API Token，备份只需 KV:Read>
 *   export CLOUDFLARE_KV_NAMESPACE_ID=<KV namespace ID>
 *
 *   # 2) 全量（默认 8 个前缀）
 *   node scripts/backup-kv.mjs
 *
 *   # 3) 指定前缀 / 输出目录 / namespace（命令行参数优先于环境变量）
 *   node scripts/backup-kv.mjs --prefix user: --prefix sync: --out ~/kv-backups
 *   node scripts/backup-kv.mjs --prefix vip:,order: --namespace <id> --concurrency 2
 *
 * 参数
 *   --prefix <p>        可重复，也支持逗号分隔。缺省导出 user: sync: meta: vip:
 *                       order: inv: inv2e: invst: 八个前缀（会自动包含 user:e: 等变体）
 *   --out <dir>         输出目录，默认 ./backups/（脚本会创建）
 *   --namespace <id>    KV namespace ID；缺省读 CLOUDFLARE_KV_NAMESPACE_ID
 *   --concurrency <n>   并发 get 数，默认 4（免费版注意读配额，别开太大）
 *   --help              打印本说明
 *
 * 输出
 *   <out>/kv-backup-YYYY-MM-DDTHH-MM-SSZ.jsonl，每行一个键：
 *   {"key":"user:e:a@b.com","prefix":"user:","value":"...","metadata":{...},"expiration":...}
 *   value 原样保存（字符串）；含 metadata / expiration 时一并保留，供恢复时参考。
 *   文件权限固定 0600，且必须留在本机/加密介质——备份里有密码哈希与用户同步数据。
 *
 * 安全注意（务必读）
 *   - API Token 用最小权限：备份只要「Account → Workers KV Storage → Read」；
 *     恢复才需要 Edit。建议把 Token 限定到单个账号/单个 namespace。
 *   - 环境变量只放本机 shell 或密码管理器，不要写进 .env 后提交、不要贴聊天群、
 *     不要写进命令行历史（可用 `read -s` 或 CI secrets）。
 *   - 备份目录已在 .gitignore 中排除（/backups/、*.jsonl），仍请自己复核
 *     `git status`，任何情况下都不得把备份提交进 Git。
 *   - 脚本不打印 Token、不打印请求头；失败信息只含 HTTP 状态与 Cloudflare 错误码。
 *
 * 退出码
 *   0 成功；1 有键导出失败/配置错误；130 被 Ctrl-C 中断。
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
    // 不回显响应体，避免把内部错误细节写进备份日志。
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
  // 2026-12-15T03:12:45Z → 2026-12-15T03-12-45Z（filename 安全，保留 UTC 日期）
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