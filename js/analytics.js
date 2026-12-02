/* 轻量漏斗埋点：固定事件名，匿名访客 ID，只发服务端聚合接口。
   参考成熟做法：事件白名单 + 客户端 event_id 去重 + 上报失败静默，不打断用户。 */
(function(){
  if (window.__hubAnalytics) return;
  var SEEN_KEY = 'hub_funnel_seen_v1';
  var VISITOR_KEY = 'hub_funnel_visitor_v1';
  var LAST_KEY = 'hub_funnel_last_v1';
  var ALLOW = { home_view:1, exam_start:1, exam_submit:1, register_success:1, day_return:1 };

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
  function send(payload){
    try{
      var body = JSON.stringify(payload);
      if (navigator.sendBeacon) {
        navigator.sendBeacon('api/analytics', new Blob([body], { type: 'application/json' }));
        return;
      }
      fetch('api/analytics', { method:'POST', headers:{ 'Content-Type':'application/json' }, body:body, keepalive:true }).catch(function(){});
    }catch(e){}
  }
  function track(event){
    if (!ALLOW[event]) return false;
    var ts = Date.now();
    var id = eventId(event, ts);
    var seen = seenMap();
    if (seen[event] === id) return false;
    seen[event] = id;
    storageSet(SEEN_KEY, JSON.stringify(seen));
    send({ event:event, visitor:visitorId(), eid:id, ts:ts });
    return true;
  }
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
