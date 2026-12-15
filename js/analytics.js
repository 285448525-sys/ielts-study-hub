/* 轻量漏斗埋点：固定事件名，匿名访客 ID，只发服务端聚合接口。
   参考成熟做法：事件白名单 + 客户端 event_id 去重 + 上报失败静默，不打断用户。 */
(function(){
  if (window.__hubAnalytics) return;
  var SEEN_KEY = 'hub_funnel_seen_v1';
  var VISITOR_KEY = 'hub_funnel_visitor_v1';
  var LAST_KEY = 'hub_funnel_last_v1';
  var ALLOW = { home_view:1, exam_start:1, exam_submit:1, register_success:1, day_return:1,
    pricing_view:1, pay_click:1, register_start:1, login_success:1 }; // ANA-01 漏斗事件
  var QUEUE_MAX = 10, FLUSH_MS = 15000;   // KV-01：攒够 10 条或 15 秒批量上报（1 次写代替 N 次）
  var queue = [], flushTimer = null;

  function storageGet(key){
    try{ return localStorage.getItem(key) || ''; }catch(e){ return ''; }
  }
  function storageSet(key, value){
    try{ localStorage.setItem(key, value); }catch(e){}
  }
  function visitorId(){
    var id = storageGet(VISITOR_KEY);
    if (id) return id;
    id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    storageSet(VISITOR_KEY, id);
    return id;
  }
  function dayKey(ts){
    var d = new Date(ts);
    var p = function(n){ return String(n).padStart(2, '0'); };
    return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate());
  }
  function seenMap(){
    try{
      var o = JSON.parse(storageGet(SEEN_KEY) || '{}');
      return o && typeof o === 'object' ? o : {};
    }catch(e){ return {}; }
  }
  function eventId(event, ts){
    return dayKey(ts) + ':' + event + ':' + visitorId();
  }
  function send(payloads){
    try{
      var body = JSON.stringify({ events: payloads });
      if (navigator.sendBeacon && payloads.length === 1) {
        navigator.sendBeacon('api/analytics', new Blob([body], { type: 'application/json' }));
        return;
      }
      fetch('api/analytics', { method:'POST', headers:{ 'Content-Type':'application/json' }, body:body, keepalive:true }).catch(function(){});
    }catch(e){}
  }
  function flush(){
    if(!queue.length) return;
    var batch = queue;
    queue = [];
    if(flushTimer){ clearTimeout(flushTimer); flushTimer = null; }
    send(batch);
  }
  function track(event){
    if (!ALLOW[event]) return false;
    var ts = Date.now();
    var id = eventId(event, ts);
    var seen = seenMap();
    if (seen[event] === id) return false;
    seen[event] = id;
    storageSet(SEEN_KEY, JSON.stringify(seen));
    queue.push({ event:event, visitor:visitorId(), eid:id, ts:ts });
    if(queue.length >= QUEUE_MAX) flush();
    else if(!flushTimer){ flushTimer = setTimeout(flush, FLUSH_MS); }
    return true;
  }
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', function(){ if(document.hidden) flush(); });
  function trackReturn(){
    var last = storageGet(LAST_KEY);
    var today = dayKey(Date.now());
    if (last && last !== today) track('day_return');
    storageSet(LAST_KEY, today);
  }
  function markRegisterSuccess(){
    track('register_success');
  }
  window.__hubAnalytics = { track:track, trackReturn:trackReturn, markRegisterSuccess:markRegisterSuccess };
})();
