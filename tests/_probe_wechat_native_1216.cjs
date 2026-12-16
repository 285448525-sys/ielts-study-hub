/* 微信 Native 支付最小回归：用内存 KV + 固定密钥跑通「未配置 / 下单 / 过期 / 回调」。
   不打线上、不读 .env、不写真实商户资料；monkey patch crypto 与 fetch 只在本探针进程内生效。 */
const fs = require('fs');
const vm = require('vm');
const cryptoNode = require('crypto');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra ? '  ' + JSON.stringify(extra) : '')); }
}

/* 固定 RSA 密钥对：商户私钥签名 → 平台公钥验签，回调全程不需要真实商户证书。 */
const keyPair = cryptoNode.generateKeyPairSync('rsa', { modulusLength: 2048 });
const merchantPem = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' });
const platformPem = keyPair.publicKey.export({ type: 'spki', format: 'pem' });
const API_KEY = '0123456789abcdef0123456789abcdef';
const ACCT = 'wechat-probe@example.com';
const TOKEN = 'a'.repeat(32);
const SERIAL = 'PROBE-CERT-001';

const store = Object.create(null);
const kv = {
  async get(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
  async put(k, v) { store[k] = String(v); },
  async delete(k) { delete store[k]; },
};
store['user:e:' + ACCT] = JSON.stringify({ email: ACCT });
store['sess:' + TOKEN] = JSON.stringify({ acct: ACCT, exp: 0, gen: 0 });

const request = (body) => ({
  method: 'POST',
  headers: { get: (k) => (k.toLowerCase() === 'x-session' ? TOKEN : null) },
  json: async () => body,
});

let fetched = [];
function keyObjForVerify(k) {
  if (k && k.__publicKey) return k.__publicKey;
  return k.key;
}
function keyObjForSign(k) {
  if (k && k.__privateKey) return k.__privateKey;
  return k.key;
}
const sandboxCrypto = {
  getRandomValues: (arr) => { cryptoNode.randomFillSync(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength)); return arr; },
  subtle: {
    importKey: async (fmt, keyData, alg, extractable, usages) => {
      const name = alg.name;
      if (name === 'RSASSA-PKCS1-v1_5') {
        const pem = Buffer.from(keyData).toString('utf8').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
        const der = Buffer.from(pem, 'base64');
        const keyObj = cryptoNode.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
        const spki = keyObj.export({ type: 'spki', format: 'der' });
        const key = cryptoNode.createPublicKey({ key: spki, format: 'der', type: 'spki' });
        return { usages, key: Buffer.alloc(0), __publicKey: key, __privateKey: keyObj, name };
      }
      return { usages, key: Buffer.from(keyData), name };
    },
    sign: async (alg, key, data) => {
      if (key.name !== 'RSASSA-PKCS1-v1_5') throw new Error('unexpected sign alg');
      const priv = keyObjForSign(key);
      const sig = cryptoNode.sign(alg.hash.toLowerCase().replace('-', ''), Buffer.from(data), priv);
      return sig.buffer.slice(sig.byteOffset, sig.byteOffset + sig.byteLength);
    },
    verify: async (alg, key, sig, data) => {
      if (key.name !== 'RSASSA-PKCS1-v1_5') throw new Error('unexpected verify alg');
      return cryptoNode.verify(alg.hash.toLowerCase().replace('-', ''),
        Buffer.from(data), keyObjForVerify(key), Buffer.from(sig));
    },
    decrypt: async (params, key, cipher) => {
      if (key.name !== 'AES-GCM') throw new Error('unexpected decrypt alg');
      const d = cryptoNode.createDecipheriv('aes-256-gcm', key.key, Buffer.from(params.iv));
      d.setAAD(Buffer.from(params.additionalData || ''));
      d.setAuthTag(Buffer.from(cipher).subarray(Buffer.from(cipher).length - 16));
      const body = Buffer.concat([d.update(Buffer.from(cipher).subarray(0, Buffer.from(cipher).length - 16)), d.final()]);
      return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
    },
  },
};
const sandboxFetch = async (url, opts) => {
  fetched.push({ url, opts });
  return {
    ok: true,
    status: 200,
    async json() { return { code_url: 'weixin://wxpay/bizpayurl?pr=PROBE' }; },
  };
};

function loadModule(rel, namedExports) {
  let src = fs.readFileSync(rel, 'utf8');
  src = src.replace(/^\s*import\s+[^;]+;[ \t]*$/gm, (line) => {
    if (/from ['"](?:\.\.|\.)\/order\.js['"]/.test(line)) return 'const { readOrder, saveOrder, TERMINAL_ORDER_STATUS, audit } = __probeOrder;';
    if (/from ['"]\.\.\/_wechat\.js['"]/.test(line)) return 'const { verifyNotify, decryptResource } = { verifyNotify: __probeVerifyNotify, decryptResource: __probeDecryptResource };';
    return '';
  }).replace(/\bexport\s+(?=(async\s+)?function|const|let|class)\b/g, '');
  const module = { exports: {} };
  const extra = arguments[2] || {};
  const sandbox = {
    exports: module.exports,
    module,
    crypto: sandboxCrypto,
    fetch: sandboxFetch,
    Response,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Object,
    Array,
    Map,
    Set,
    RegExp,
    parseInt,
    parseFloat,
    isFinite,
    setTimeout,
    clearTimeout,
    __probeOrder: extra.__probeOrder || global.__probeOrder || null,
    __probeVerifyNotify: async (env2, headers, rawBody) => {
      const ts = headers.get('wechatpay-timestamp');
      const nonce = headers.get('wechatpay-nonce');
      const sig = headers.get('wechatpay-signature');
      if (headers.get('wechatpay-serial') !== SERIAL) return false;
      const msg = [ts, nonce, rawBody, ''].join('\n');
      return cryptoNode.verify('sha256', Buffer.from(msg), keyPair.publicKey, Buffer.from(sig, 'base64'));
    },
    __probeDecryptResource: async (env2, resource) => {
      const iv = Buffer.from(resource.nonce, 'base64');
      const raw = Buffer.from(resource.ciphertext, 'base64');
      const d = cryptoNode.createDecipheriv('aes-256-gcm', Buffer.from(env2.WECHAT_API_KEY_V3), iv);
      d.setAAD(Buffer.from(resource.associated_data));
      d.setAuthTag(raw.subarray(raw.length - 16));
      return JSON.parse(Buffer.concat([d.update(raw.subarray(0, raw.length - 16)), d.final()]).toString('utf8'));
    },
    readSession: async () => ({ acct: ACCT, tok: TOKEN }),
    corsHeaders: () => ({}),
    preflight: () => new Response(null, { status: 204 }),
    checkAdmin: async () => ({ ok: false, error: 'forbidden', msg: 'forbidden', status: 403 }),
    planOf: (id) => ({ week: { id: 'week', name: '7 天卡', days: 7, price: 19 },
      month: { id: 'month', name: '30 天卡', days: 30, price: 69 },
      quarter: { id: 'quarter', name: '90 天卡', days: 90, price: 129 } })[String(id)],
    grantPlan: async (kv2, acct, plan, anchor) => {
      const anchorKey = 'granted:' + anchor;
      if (await kv2.get(anchorKey)) return { alreadyGranted: true, vip: JSON.parse(await kv2.get('vip:' + acct)) };
      await kv2.put(anchorKey, '1');
      const prev = JSON.parse((await kv2.get('vip:' + acct)) || 'null');
      const start = Math.max(Date.now(), prev && prev.expire ? prev.expire : 0);
      const vip = { plan, expire: start + 7 * 86400000, grantedAt: Date.now(), planDays: 7 };
      await kv2.put('vip:' + acct, JSON.stringify(vip));
      return { alreadyGranted: false, vip };
    },
    vipPublic: (v) => v,
    recordOrderEvent: async () => {},
    readOrderEvents: async () => [],
    signRequest: (env, method, path, body, ts, nonce) => {
      const msg = [method.toUpperCase(), path, ts, nonce, body || '', ''].join('\n');
      return { timestamp: ts, nonce, signature: cryptoNode.sign('sha256', Buffer.from(msg), keyPair.privateKey).toString('base64') };
    },
    authHeader: (env, serial, signed) => 'WECHATPAY2-SHA256-RSA2048 mchid="' + env.WECHAT_MCHID + '",nonce_str="' + signed.nonce + '",signature="' + signed.signature + '",timestamp="' + signed.timestamp + '",serial_no="' + serial + '"',
    randomNonce: () => cryptoNode.randomBytes(16).toString('hex'),

  };
  vm.createContext(sandbox);

  const exportList = rel.includes('order.js')
    ? 'onRequest, readOrder, saveOrder, audit, json, TERMINAL_ORDER_STATUS'
    : (namedExports || 'onRequest');
  vm.runInContext(src + '\n;module.exports = { ' + exportList + ' };', sandbox, { filename: rel });
  if (/api\/order\.js$/.test(rel)) global.__probeOrder = module.exports;
  return module.exports;
}

const sessionEnv = {
  SYNC_KV: kv,
  WECHAT_APPID: 'wx-probe-appid',
  WECHAT_MCHID: '1900000000',
  WECHAT_PRIVATE_KEY: merchantPem,
  WECHAT_CERT_SERIAL_NO: SERIAL,
  WECHAT_API_KEY_V3: API_KEY,
};

function resourceOf(payload) {
  const iv = cryptoNode.randomBytes(12);
  const cipher = cryptoNode.createCipheriv('aes-256-gcm', Buffer.from(API_KEY), iv);
  const aad = 'transaction';
  cipher.setAAD(Buffer.from(aad));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final(), cipher.getAuthTag()]);
  return {
    algorithm: 'AEAD_AES_256_GCM',
    nonce: iv.toString('base64'),
    associated_data: aad,
    ciphertext: encrypted.toString('base64'),
  };
}

function signedNotify(payload) {
  const body = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = 'probe-nonce';
  const msg = [ts, nonce, body, ''].join('\n');
  const sig = cryptoNode.sign('sha256', Buffer.from(msg), keyPair.privateKey).toString('base64');
  store['wxcert:' + SERIAL] = platformPem;
  return {
    method: 'POST',
    headers: {
      get: (k) => ({
        'wechatpay-timestamp': ts,
        'wechatpay-nonce': nonce,
        'wechatpay-signature': sig,
        'wechatpay-serial': SERIAL,
      })[k.toLowerCase()] || null,
    },
    text: async () => body,
  };
}

(async () => {
  const orderMod = loadModule('functions/api/order.js');
  const notifyMod = loadModule('functions/api/wechat/notify.js', null, { __probeOrder: orderMod });

  /* 1. 未配置 Secret：不得生成订单，前端按 pay_unconfigured 引导人工转账。 */
  const noSecrets = Object.assign({}, sessionEnv);
  delete noSecrets.WECHAT_APPID;
  const r0 = await orderMod.onRequest({ request: request({ action: 'create', plan: 'week', channel: 'wechat_native' }), env: noSecrets });
  const b0 = await bodyOf(r0);
  assertStatus(r0, 503, '未配置商户参数返回 503', { status: r0.status, body: b0 });
  ok('未配置商户参数返回 pay_unconfigured', b0.error === 'pay_unconfigured');

  /* 2. 正常下单：金额取后端 PLANS，二维码来自微信 API，code_url 单独短 TTL 保存。 */
  const r1 = await orderMod.onRequest({ request: request({ action: 'create', plan: 'week', channel: 'wechat_native' }), env: sessionEnv });
  const b1 = await bodyOf(r1);
  assertStatus(r1, 200, 'Native 下单成功', { status: r1.status, body: b1 });
  ok('订单金额来自后端套餐', b1.order && b1.order.amount === 19, b1.order && b1.order.amount);
  ok('下单请求金额以分为单位', fetched.some(x => JSON.parse(x.opts.body).amount.total === 1900));
  ok('下单接口返回 code_url', b1.codeUrl === 'weixin://wxpay/bizpayurl?pr=PROBE');
  const orderId = b1.order.id;
  ok('订单记录标记为 wechat_native', JSON.parse(store['order:' + orderId]).payChannel === 'wechat_native');
  ok('二维码短 TTL 缓存写入', store['wxqr:' + orderId] === b1.codeUrl);
  fetched = [];

  /* 3. Native 订单禁止手动 submit / cancel，防止重复走人工确认路径。 */
  const r2 = await orderMod.onRequest({ request: request({ action: 'submit', id: orderId }), env: sessionEnv });
  ok('Native 订单禁止人工提交', (await bodyOf(r2)).error === 'native_no_submit');
  const r3 = await orderMod.onRequest({ request: request({ action: 'cancel', id: orderId }), env: sessionEnv });
  ok('Native 订单禁止用户取消', (await bodyOf(r3)).error === 'native_no_cancel');

  /* 4–6. 回调：用固定 RSA 密钥对生成合法签名后，验证验签失败、金额不匹配、成功与幂等。 */
  const notifyEnv = sessionEnv;
  const goodPayload = {
    event_type: 'TRANSACTION.SUCCESS',
    resource: resourceOf({ state: 'SUCCESS', out_trade_no: orderId, transaction_id: 'WX-PROBE-001',
      amount: { total: 1900, currency: 'CNY' } }),
  };
  const signedGood = signedNotify(goodPayload);

  const badSigned = signedNotify(goodPayload);
  badSigned.headers.get = ((orig) => (k) => (k.toLowerCase() === 'wechatpay-signature' ? 'bad' : orig(k)))(badSigned.headers.get);
  const r4 = await notifyMod.onRequest({ request: badSigned, env: notifyEnv });
  ok('验签失败返回 401', r4.status === 401, { status: r4.status, body: await bodyOf(r4) });
  ok('验签失败不改订单状态', JSON.parse(store['order:' + orderId]).status === 'pending');

  const wrongPayload = {
    event_type: 'TRANSACTION.SUCCESS',
    resource: resourceOf({ state: 'SUCCESS', out_trade_no: orderId, transaction_id: 'WX-BAD',
      amount: { total: 1, currency: 'CNY' } }),
  };
  const r5 = await notifyMod.onRequest({ request: signedNotify(wrongPayload), env: notifyEnv });
  ok('金额不匹配返回 400', r5.status === 400, { status: r5.status, body: await bodyOf(r5) });
  ok('金额不匹配不改订单状态', JSON.parse(store['order:' + orderId]).status === 'pending');

  const r6 = await notifyMod.onRequest({ request: signedGood, env: notifyEnv });
  assertStatus(r6, 200, '正确回调返回成功', { status: r6.status, body: await bodyOf(r6) });
  ok('回调后订单为 paid', JSON.parse(store['order:' + orderId]).status === 'paid');
  const vipAfterFirst = store['vip:' + ACCT] ? JSON.parse(store['vip:' + ACCT]).expire : 0;
  ok('回调后会员到期时间已设置', vipAfterFirst > Date.now(), { expire: vipAfterFirst });

  const r7 = await notifyMod.onRequest({ request: signedNotify(goodPayload), env: notifyEnv });
  assertStatus(r7, 200, '重复回调返回成功', { status: r7.status, body: await bodyOf(r7) });
  const vipAfterSecond = store['vip:' + ACCT] ? JSON.parse(store['vip:' + ACCT]).expire : 0;
  ok('重复回调不重复发放会员', vipAfterFirst === vipAfterSecond, { first: vipAfterFirst, second: vipAfterSecond });

  /* 7. 二维码过期：get 把 pending 单据作废，前端不会继续展示扫不了的码。 */
  const r8 = await orderMod.onRequest({ request: request({ action: 'create', plan: 'week', channel: 'wechat_native' }), env: sessionEnv });
  const b8 = await bodyOf(r8);
  const expiredId = b8.order.id;
  delete store['wxqr:' + expiredId];
  const r9 = await orderMod.onRequest({ request: request({ action: 'get', id: expiredId }), env: sessionEnv });
  const b9 = await bodyOf(r9);
  ok('二维码过期标记 codeExpired', b9.order && b9.order.codeExpired === true, b9);
  ok('二维码过期后订单作废', JSON.parse(store['order:' + expiredId]).status === 'canceled');

  console.log('\nRESULT ' + pass + ' pass / ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('PROBE ERROR', e && e.stack || e);
  process.exit(1);
});

async function bodyOf(res) {
  try { return await res.json(); } catch (e) { return {}; }
}
function assertStatus(res, expected, name, extra) {
  ok(name, res.status === expected, extra);
}
