#!/usr/bin/env node
/**
 * scripts/check-health.mjs — site health probe (OBS-01)
 *
 * Purpose
 *   Periodically GET the site's /api/health to determine "page alive + KV readable". Fits self-built alerting pipelines
 *   alongside Cron, GitHub Actions, and UptimeRobot. Non-2xx, request failure, or ok !== true in the JSON
 *   are all treated as unhealthy; print the error and exit with a non-zero code so CI/cron can decide directly.
 *
 * Usage
 *   HEALTH_URL=https://yasihub.com/api/health node scripts/check-health.mjs
 *   HEALTH_URL=https://yasihub.com/api/health node scripts/check-health.mjs --timeout 5000 --retries 2
 *
 * Parameters
 *   --url <u>       Endpoint URL; defaults to the HEALTH_URL environment variable, then https://yasihub.com/api/health
 *   --timeout <ms>  Per-request timeout, default 10000
 *   --retries <n>   Number of retries after failure (extra attempts), default 0
 *   --help          Print this description
 *
 * Verdict
 *   Success: HTTP 2xx and JSON.ok === true. Outputs one line, without any request headers or response body details.
 *   Failure: network error / timeout / non-2xx / ok !== true → print the reason to stderr, exit code 1.
 *   Only outputs status, ok, kv, ts, url; never leaks version, error details, keys, or other sensitive info.
 *
 * Exit codes
 *   0 healthy; 1 unhealthy; 2 config/argument error; 130 interrupted by Ctrl-C.
 */

import process from 'node:process';

const DEFAULT_URL = 'https://yasihub.com/api/health';

function printUsage() {
  console.log(`用法: node scripts/check-health.mjs [--url <u>] [--timeout <ms>] [--retries <n>]

环境变量: HEALTH_URL（默认 ${DEFAULT_URL}）
退出码: 0 健康 / 1 不健康 / 2 参数错误`);
}

function fail(message, code = 2) {
  console.error(`[health] 错误：${message}`);
  process.exit(code);
}

function parseArgs(argv) {
  const opts = { url: '', timeout: 10_000, retries: 0, help: false };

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
    } else if (flag === '--url') {
      opts.url = takeValue().trim();
    } else if (flag === '--timeout') {
      const ms = Number(takeValue());
      if (!Number.isFinite(ms) || ms < 100 || ms > 120_000) fail('--timeout 需为 100–120000 的毫秒数');
      opts.timeout = ms;
    } else if (flag === '--retries') {
      const n = Number(takeValue());
      if (!Number.isInteger(n) || n < 0 || n > 10) fail('--retries 需为 0–10 的整数');
      opts.retries = n;
    } else {
      fail(`未知参数：${raw}（--help 查看用法）`);
    }
  }

  return opts;
}

async function probeOnce(url, timeoutMs) {
  let res;
  try {
    res = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const name = err && err.name ? err.name : 'error';
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new Error(`请求超时（>${timeoutMs}ms）`);
    }
    throw new Error(`网络请求失败（${name}）`);
  }

  const status = res.status;
  let body = '';
  try {
    body = await res.text();
  } catch {
    // If the response body can't be read, treat it as non-2xx rather than falsely reporting healthy.
  }

  if (status < 200 || status >= 300) {
    throw new Error(`HTTP ${status}`);
  }

  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error('响应不是 JSON');
  }

  if (!payload || payload.ok !== true) {
    // Only return the ok value (and the KV flag), not the response body content, to avoid leaking internal error details.
    throw new Error(`ok=${payload && payload.ok !== undefined ? String(payload.ok) : 'missing'}${payload && payload.kv !== undefined ? ` kv=${payload.kv}` : ''}`);
  }

  return { status, ok: payload.ok === true, kv: payload.kv === true, ts: payload.ts };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    return 0;
  }

  const url = (opts.url || process.env.HEALTH_URL || DEFAULT_URL).trim();
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    fail(`HEALTH_URL 不是合法 URL：${url}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    fail(`HEALTH_URL 只支持 http/https：${parsed.protocol}`);
  }

  // Strip query/hash from logs, so if someone puts a key in the URL it doesn't get written to logs.
  const logUrl = parsed.origin + parsed.pathname;
  let lastError = null;
  const attempts = opts.retries + 1;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const result = await probeOnce(url, opts.timeout);
      // Success: one line to stdout, for cron/CI and log collection.
      console.log(`[health] OK status=${result.status} ok=${result.ok} kv=${result.kv} ts=${result.ts} url=${logUrl}`);
      return 0;
    } catch (err) {
      lastError = err;
      const detail = `attempt=${attempt}/${attempts} ${err.message}`;
      console.error(`[health] FAIL ${detail} url=${logUrl}`);
      if (attempt < attempts) {
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
  }

  console.error(`[health] 判定为不健康：${lastError ? lastError.message : '未知原因'}`);
  return 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`[health] 未预期错误：${err && err.message ? err.message : err}`);
    process.exit(1);
  });
