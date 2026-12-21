/* 落地页交互 · 2026-12-21
   只做移动导航、闭环 tab、FAQ 折叠与顶栏滚动阴影；不依赖任何第三方库。 */
(function () {
  'use strict';

  var nav = document.getElementById('siteNav');
  if (nav) {
    var setNavState = function () {
      nav.classList.toggle('is-scrolled', window.scrollY > 12);
    };
    setNavState();
    window.addEventListener('scroll', setNavState, { passive: true });
  }

  /* 移动端导航 */
  var toggle = document.querySelector('.nav-toggle');
  var panel = document.getElementById('mobileNav');
  if (toggle && panel) {
    var closeMenu = function () {
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', '打开页面导航');
      panel.classList.remove('is-open');
    };
    var openMenu = function () {
      toggle.setAttribute('aria-expanded', 'true');
      toggle.setAttribute('aria-label', '关闭页面导航');
      panel.classList.add('is-open');
    };
    toggle.addEventListener('click', function () {
      if (toggle.getAttribute('aria-expanded') === 'true') closeMenu();
      else openMenu();
    });
    panel.addEventListener('click', function (event) {
      if (event.target.closest('a')) closeMenu();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
        closeMenu();
        toggle.focus();
      }
    });
    document.addEventListener('click', function (event) {
      if (toggle.getAttribute('aria-expanded') !== 'true') return;
      if (!panel.contains(event.target) && !toggle.contains(event.target)) closeMenu();
    });
    window.addEventListener('resize', function () {
      if (window.innerWidth > 1120) closeMenu();
    });
  }

  /* 每日闭环 tab */
  var loop = document.querySelector('[data-loop]');
  if (loop) {
    var tabs = Array.prototype.slice.call(loop.querySelectorAll('[data-loop-tab]'));
    var panes = Array.prototype.slice.call(loop.querySelectorAll('.loop-pane'));
    var activate = function (index, moveFocus) {
      tabs.forEach(function (tab, i) {
        var selected = i === index;
        tab.setAttribute('aria-selected', selected ? 'true' : 'false');
        tab.tabIndex = selected ? 0 : -1;
        if (selected && moveFocus) tab.focus();
      });
      panes.forEach(function (pane, i) {
        var active = i === index;
        pane.hidden = !active;
        pane.classList.toggle('is-active', active);
      });
    };
    tabs.forEach(function (tab, i) {
      tab.addEventListener('click', function () { activate(i, false); });
      tab.addEventListener('keydown', function (event) {
        var next = -1;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (i + 1) % tabs.length;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (i - 1 + tabs.length) % tabs.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = tabs.length - 1;
        if (next < 0) return;
        event.preventDefault();
        activate(next, true);
      });
    });
  }

  /* FAQ 一次只展开一条 */
  var faqItems = Array.prototype.slice.call(document.querySelectorAll('.faq-list details'));
  faqItems.forEach(function (item) {
    item.addEventListener('toggle', function () {
      if (!item.open) return;
      faqItems.forEach(function (other) {
        if (other !== item && other.open) other.open = false;
      });
    });
  });

  /* 滚动进入：只做轻微位移，不隐藏内容；无脚本或减少动态时保持原样 */
  var prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if ('IntersectionObserver' in window && !prefersReduced) {
    var revealNodes = [];
    [
      '.stats-card', '.pain-list', '.loop-demo', '.module', '.outcome-grid',
      '.fit-strip', '.free-grid', '.faq-list', '.final-cta .wrap'
    ].forEach(function (selector) {
      Array.prototype.forEach.call(document.querySelectorAll(selector), function (el) {
        el.classList.add('reveal');
        revealNodes.push(el);
      });
    });
    if (revealNodes.length) {
      document.documentElement.classList.add('lp-motion');
      var revealObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-in');
          revealObserver.unobserve(entry.target);
        });
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
      revealNodes.forEach(function (el) { revealObserver.observe(el); });
    }
  }
})();