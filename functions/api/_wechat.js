/* WeChat Pay API v3 server-side utilities: signing, signature verification, and callback resource decryption.
   Secrets are read only from context.env; this file never logs the raw request body, signature string, or private key. */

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

/* Merchant API private-key signature: HTTP method + URL path + timestamp + nonce + body + '\n' */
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

/* Callback message signature verification: WeChat platform certificate public key (RSA), original text = timestamp + '\n' + nonce + '\n' + body + '\n' */
export async function verifyNotify(env, headers, rawBody) {
  const ts = String(headers.get('Wechatpay-Timestamp') || '');
  const nonce = String(headers.get('Wechatpay-Nonce') || '');
  const signature = String(headers.get('Wechatpay-Signature') || '');
  const serial = String(headers.get('Wechatpay-Serial') || '');
  if (!ts || !nonce || !signature || !serial) return false;
  /* Replay protection: if the difference between server time and message time exceeds 5 minutes, treat it as invalid. */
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

/* Platform certificate: prefer the KV cache (wxcert:<serial>); on miss/expiry, download via API v3 and cache it.
   The certificate endpoint itself also requires a signature; the decrypted download response is written to KV, storing only the public certificate and no private key. */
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

/* Callback resource decryption: AES-256-GCM, resource.nonce as IV, associated_data as AAD. */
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
