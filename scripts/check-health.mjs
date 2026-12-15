#!/usr/bin/env node
/**
 * scripts/check-health.mjs — 站点健康探针（OBS-01）
 *
 * 用途
 *   定时 GET 站点 /api/health，判断「页面活 + KV 可读」。适合 Cron、GitHub Actions
 *   、UptimeRobot 之外的自建报警链路。非 2xx、请求失败、或 JSON 里 ok !== true
 *   都视为不健康，打印错误并以非零码退出，方便 CI/cron 直接判定。
 *
 * 用法
 *   HEALTH_URL=https://yasihub.com/api/health node scripts/check-health.mjs
 *   HEALTH_URL=https://yasihub.com/api/health node scripts/check-health.mjs --timeout 5000 --retries 2
 *
 * 参数
 *   --url <u>       接口地址，缺省读环境变量 HEALTH_URL，默认 https://yasihub.com/api/health
 *   --timeout <ms>  单次请求超时，默认 10000
 *   --retries <n>   失败后的重试次数（额外尝试次数），默认 0
 *   --help          打印本说明
 *
 * 判定
 *   成功：HTTP 2xx 且 JSON.ok === true。输出一行，不含任何请求头、响应体细节。
 *   失败：网络错误 / 超时 / 非 2xx / ok !== true → stderr 打印原因，退出码 1。
 *   仅输出 status、ok、kv、ts、url，不泄露版本、错误细节、密钥等敏感信息。
 *
 * 退出码
 *   0 健康；1 不健康；2 配置/参数错误；130 被 Ctrl-C 中断。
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
    // 读不到响应体就按非 2xx 处理，不误判为健康。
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
    // 只回 ok 值（以及 KV 标志），不回显响应体内容，避免泄露内部错误细节。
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

  // 日志里去掉 query/hash，避免有人把密钥拼在 URL 上时被写进日志。
  const logUrl = parsed.origin + parsed.pathname;
  let lastError = null;
  const attempts = opts.retries + 1;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const result = await probeOnce(url, opts.timeout);
      // 成功：一行 stdout，供 cron/CI 与日志采集。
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
