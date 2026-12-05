/* 漏斗埋点最小验收：只打本地 /api/analytics 的 mock KV，绝不打线上。
   12-05 收口三笔：引用版本串、注册事件口径、KV 保留期，逐笔加断言。 */
const { chromium } = require('playwright-core');
const fs = require('fs');
const vm = require('vm');
const BASE = process.env.BASE || process.argv[2] || 'http://127.0.0.1:8791';
const EXE = process.env.PW_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

let pass = 0, fail = 0;
function ok(name, cond, extra){ cond ? (pass++, console.log('PASS  '+name)) : (fail++, console.log('FAIL  '+name+(extra?'  '+JSON.stringify(extra):''))); }

async function callHandler(payload){
  const src = fs.readFileSync('functions/api/analytics.js', 'utf8');
  const store = global.__funnelStore || (global.__funnelStore = {});
  const env = { SYNC_KV: {
    async get(k){ return store[k] || null; },
    async put(k,v){ store[k]=v; }
  } };
  const req = { method:'POST', json: async () => payload };
  const context = { request:req, env };
  const mod = { exports:{} };
  vm.runInNewContext(src.replace(/export async function onRequest/, 'async function onRequest') + '\nmodule.exports = onRequest;',
    { module:mod, exports:mod.exports, Response, Date, Set, JSON, Math, String, Object, console });
  const res = await mod.exports(context);
  let body = null;
  try{ body = await res.json(); }catch(e){}
  return { status:res.status, body };
}

(async()=>{
  global.__funnelStore = {};

  /* 12-05 第 1 笔：index.js / bank.js 在 c18daf0b 改了埋点却没升引用串，
     老缓存客户端按旧 ?v= 精确命中旧副本，埋点代码根本没上线。
     两页的引用串必须同步升到新值，且 bank.html 的 preload 与 defer 必须同串（防双下载）。 */
  const homeHtml = fs.readFileSync('home.html', 'utf8');
  const bankHtml = fs.readFileSync('bank.html', 'utf8');
  const verOf = (s, re) => { const m = s.match(re); return m ? m[1] : null; };
  const idxVer = verOf(homeHtml, /js\/index\.js\?v=([0-9a-z]+)/);
  const bankVers = [...bankHtml.matchAll(/js\/bank\.js\?v=([0-9a-z]+)/g)].map(m => m[1]);
  ok('home.html index.js 引用串已升', idxVer === '20261205a', idxVer);
  ok('bank.html bank.js 引用串已升', bankVers.length === 2 && bankVers.every(v => v === '20261205a'), bankVers);
  ok('bank.html preload 与 defer 同串', new Set(bankVers).size === 1, bankVers);

  const b = await chromium.launch({ executablePath:EXE, args:['--proxy-server=direct://','--proxy-bypass-list=*','--mute-audio'] });
  const ctx = await b.newContext({ viewport:{width:1280,height:800} });
  await ctx.addInitScript(()=>{ try{ localStorage.clear(); }catch(e){} });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(BASE + '/home.html', { waitUntil:'domcontentloaded', timeout:60000 });
  await p.waitForFunction(()=>!!window.__hubAnalytics, null, { timeout:10000 });
  const listed = await p.evaluate(()=>Object.keys(window.__hubAnalytics).sort().join(','));
  ok('analytics API 已加载', listed === 'markRegisterSuccess,track,trackReturn', listed);
  await p.waitForTimeout(300);
  ok('home 脚本无 pageerror', errs.length===0, errs);
  await b.close();

  const now = Date.now();
  const day = new Date(now).toISOString().slice(0,10).replace(/-/g,'');
  const base = { visitor:'probe-v1', ts:now };
  const first = await callHandler({ ...base, event:'home_view', eid:day+':home_view:probe-v1' });
  const dup = await callHandler({ ...base, event:'home_view', eid:day+':home_view:probe-v1' });
  const start = await callHandler({ ...base, event:'exam_start', eid:day+':exam_start:probe-v1' });
  const submit = await callHandler({ ...base, event:'exam_submit', eid:day+':exam_submit:probe-v1' });
  const reg = await callHandler({ ...base, event:'register_success', eid:day+':register_success:probe-v1' });
  const ret = await callHandler({ ...base, event:'day_return', eid:day+':day_return:probe-v1' });
  const bad = await callHandler({ ...base, event:'bad_event', eid:day+':bad_event:probe-v1' });
  ok('事件上报 200', [first,start,submit,reg,ret].every(r=>r.status===200 && r.body.ok), [first,start,submit,reg,ret]);
  ok('同日同事件去重', dup.status===200);
  ok('事件白名单拒绝', bad.status===400, bad);
  const raw = global.__funnelStore['funnel:'+day] || '{}';
  const stat = JSON.parse(raw);
  ok('KV 按天合并五个事件', ['home_view','exam_start','exam_submit','register_success','day_return'].every(k=>stat[k]===1), stat);
  ok('重复事件不重复计数', (stat.ids||[]).length===5, stat.ids);

  /* 12-05 第 2 笔：注册事件只能在注册成功处上报，登录进站不得计入。
     enterStation 同时服务登录与注册，原先埋点写在里面 → 普通登录被算成新注册。 */
  const loginHtml = fs.readFileSync('login.html', 'utf8');
  const enterBody = (loginHtml.match(/function enterStation\(acct, token\)\{([\s\S]*?)\n  \}/) || [,''])[1];
  const regBody = (loginHtml.match(/post\(\{ action:'email_register'[\s\S]*?\}\)\.then\(function\(r\)\{([\s\S]*?)\n    \}\)\.catch/) || [,''])[1];
  ok('enterStation 不再上报注册成功', !enterBody.includes('markRegisterSuccess'), enterBody.slice(0,120));
  ok('注册成功分支才上报注册成功', /r\.j\.ok[\s\S]*markRegisterSuccess/.test(regBody), regBody.slice(0,200));

  /* 12-05 第 3 笔：服务端键保留期必须覆盖站长面板读取的 7 天窗口。
     原实现「到当天结束 + 1 天」= 24~48 小时，第 3 天起键已过期，面板后 5 天恒为 0。
     用 mock KV 捕获 put 的 expirationTtl，断言至少 8 天（7 天窗口 + 1 天余量）。 */
  const analyticsSrc = fs.readFileSync('functions/api/analytics.js', 'utf8');
  const store2 = {};
  let capturedTtl = null;
  const env2 = { SYNC_KV: {
    async get(k){ return store2[k] || null; },
    async put(k,v,opts){ capturedTtl = opts && opts.expirationTtl; store2[k]=v; }
  } };
  const req2 = { method:'POST', json: async () => ({ ...base, event:'day_return', eid:day+':day_return:probe-ttl' }) };
  const mod2 = { exports:{} };
  vm.runInNewContext(analyticsSrc.replace(/export async function onRequest/, 'async function onRequest') + '\nmodule.exports = onRequest;',
    { module:mod2, exports:mod2.exports, Response, Date, Set, JSON, Math, String, Object, console });
  await mod2.exports({ request:req2, env:env2 });
  ok('漏斗键保留期覆盖面板 7 天窗口', capturedTtl >= 8 * 86400, capturedTtl);

  console.log('RESULT '+pass+' pass / '+fail+' fail');
  process.exit(fail?1:0);
})().catch(e=>{ console.error('FATAL', e); process.exit(1); });
