/* 全站首屏主题启动：必须在任何样式表之前同步执行。
   颜色不在本文件定义；这里只还原属性，最终色值唯一来源仍是 css/common.css。 */
(function () {
  try {
    var root = document.documentElement;
    var theme = 'light';
    try {
      var raw = localStorage.getItem('ielts_study_hub_v1');
      if (raw) {
        var data = JSON.parse(raw);
        theme = (data && data.settings && data.settings.theme) || 'light';
      }
    } catch (_) {}
    if (theme === 'auto') {
      theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    root.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');

    var scheme = null;
    try { scheme = localStorage.getItem('hub_theme_scheme'); } catch (_) {}
    if (scheme === 'cool' || scheme === 'warm') root.setAttribute('data-scheme', scheme);
    else root.removeAttribute('data-scheme');
  } catch (_) {}
})();
