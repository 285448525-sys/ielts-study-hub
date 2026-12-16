/* 微信支付 API v3 服务端工具：签名、验签、回调资源解密。
   密钥只从 context.env 读；本文件不记录原始请求体 / 签名串 / 私钥。 */

const enc = new TextEncoder();

function b64url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64ToBytes(s) {
  const b = atob(String(s).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

function hexToBytes(hex) {
  const s = String(hex || '').replace(/\s+/g, '');
  if (!/^[0-9a-fA-F]+$/.test(s) || s.length % 2) throw new Error('bad hex');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function pemToDer(pem) {
  const s = String(pem || '')
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  if (!s) throw new Error('empty pem');
  return b64ToBytes(s);
}

function randomNonce() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, v => v.toString(16).padStart(2, '0')).join('');
}

/* 商户 API 私钥签名：HTTP 方法 + URL 路径 + 时间戳 + 随机串 + body + '\n' */
export async function signRequest(env, method, urlPath, bodyText, timestamp, nonce) {
  const key = pemToDer(env.WECHAT_PRIVATE_KEY);
  const msg = [String(method).toUpperCase(), urlPath, timestamp, nonce, bodyText || '', ''].join('\n');
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8', key, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', cryptoKey, enc.encode(msg));
  return {
    timestamp: timestamp,
    nonce: nonce,
    signature: b64url(new Uint8Array(sig)),
  };
}

export function authHeader(env, serial, signed) {
  return 'WECHATPAY2-SHA256-RSA2048 ' +
    'mchid="' + env.WECHAT_MCHID + '",' +
    'nonce_str="' + signed.nonce + '",' +
    'signature="' + signed.signature + '",' +
    'timestamp="' + signed.timestamp + '",' +
    'serial_no="' + serial + '"';
}

/* 回调报文验签：微信平台证书公钥（RSA），原文 = timestamp + '\n' + nonce + '\n' + body + '\n' */
export async function verifyNotify(env, headers, rawBody) {
  const ts = String(headers.get('Wechatpay-Timestamp') || '');
  const nonce = String(headers.get('Wechatpay-Nonce') || '');
  const signature = String(headers.get('Wechatpay-Signature') || '');
  const serial = String(headers.get('Wechatpay-Serial') || '');
  if (!ts || !nonce || !signature || !serial) return false;
  /* 防重放：服务端时间与报文时间差超过 5 分钟视为无效。 */
  const skew = Math.abs(Date.now() - (parseInt(ts, 10) * 1000));
  if (!Number.isFinite(skew) || skew > 300000) return false;
  const certPem = await platformCertPem(env, serial);
  if (!certPem) return false;
  try {
    const key = await crypto.subtle.importKey(
      'spki', pemToDer(certPem), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const msg = [ts, nonce, rawBody, ''].join('\n');
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64ToBytes(signature), enc.encode(msg));
  } catch (e) { return false; }
}

/* 平台证书：优先读 KV 缓存（wxcert:<serial>），缺失/过期时按 API v3 下载并缓存。
   证书接口本身也要签名；下载响应解密后写入 KV，只存公钥证书，不存任何私钥。 */
async function platformCertPem(env, serial) {
  const kv = env.SYNC_KV;
  if (!kv) return '';
  let cached = '';
  try { cached = (await kv.get('wxcert:' + serial)) || ''; } catch (e) {}
  if (cached) return cached;
  if (!env.WECHAT_API_KEY_V3 || !env.WECHAT_PRIVATE_KEY || !env.WECHAT_CERT_SERIAL_NO) return '';
  const urlPath = '/v3/certificates';
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = randomNonce();
  const signed = await signRequest(env, 'GET', urlPath, '', ts, nonce);
  const res = await fetch('https://api.mch.weixin.qq.com' + urlPath, {
    headers: {
      'Authorization': authHeader(env, env.WECHAT_CERT_SERIAL_NO, signed),
      'Accept': 'application/json',
      'User-Agent': 'ielts-hub-wechatpay/1.0',
    },
  });
  if (!res.ok) return '';
  const data = await res.json();
  for (const row of (data && data.data) || []) {
    const rowSerial = String(row.serial_no || '');
    if (!rowSerial || !row.encrypt_certificate) continue;
    let plain;
    try { plain = await decryptResource(env, row.encrypt_certificate); } catch (e) { continue; }
    if (!plain || !plain.certificate) continue;
    try { await kv.put('wxcert:' + rowSerial, String(plain.certificate), { expirationTtl: 86400 }); } catch (e) {}
    if (rowSerial === serial) return String(plain.certificate);
  }
  return '';
}

/* 回调资源解密：AES-256-GCM，resource.nonce 为 IV，associated_data 为 AAD。 */
export async function decryptResource(env, resource) {
  const apiKey = String(env.WECHAT_API_KEY_V3 || '');
  if (!apiKey) throw new Error('missing API key');
  const ciphertext = b64ToBytes(resource.ciphertext);
  const nonce = b64ToBytes(resource.nonce);
  const aad = enc.encode(String(resource.associated_data || ''));
  const key = await crypto.subtle.importKey('raw', enc.encode(apiKey), { name: 'AES-GCM' }, false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad }, key, ciphertext);
  return JSON.parse(new TextDecoder().decode(plain));
}

export { b64url, hexToBytes, randomNonce };
