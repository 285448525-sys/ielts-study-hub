/* 漏斗埋点最小验收：只打本地 /api/analytics 的 mock KV，绝不打线上。 */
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
  console.log('RESULT '+pass+' pass / '+fail+' fail');
  process.exit(fail?1:0);
})().catch(e=>{ console.error('FATAL', e); process.exit(1); });
