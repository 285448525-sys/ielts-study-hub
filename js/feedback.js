/* Feedback (approved by her on 10/2) — one shared sheet site-wide; entry: the big "Feedback" tab in the sidebar/drawer.
 *
 * Design trade-offs (confirmed during implementation):
 *  · This file is **included site-wide**, like data.js / common.js, rather than "jumping over from the settings page".
 *    Reason: the site uses soft navigation (in-site page changes don't reload the document); if this file were only included in settings.html,
 *    openFeedbackSheet would no longer exist after soft-navigating to another page; and a full page jump would lose the "current page path" —
 *    which is precisely the most critical piece for locating the issue. Direct entry reaches the same sheet, with identical behavior.
 *  · Submission is a **server-write-only** one-way action (POST /api/feedback); on failure **keep what the user has already typed**.
 *  · Images are compressed on the front end to ≤120KB each, at most 3; no study data is uploaded — only page path + screen + UA + login state.
 *
 * Added 10/2 (she approved): remove the feedback card on the settings page and the bottom "Add WeChat" bar entirely (there is already a standalone big tab),
 * with the site owner's WeChat **the only outlet site-wide** = the "Can't wait for a reply? Add the site owner on WeChat" link at the bottom of this sheet →
 * clicking expands the contact details **in place inside the sheet** (no new popup / no page jump / no loss of typed content).
 *
 * Coexists with the App Shell scroll lock (≤860px disables full-page vertical scrolling): the sheet is a fixed layer directly under body with its own internal scrolling,
 * so it doesn't take part in main.container's scroll system — the lock still applies and the sheet still scrolls.
 */
(function(){
  if (window.__fbReady) return;
  window.__fbReady = true;

  const MAX_TEXT = 1000;
  const MAX_IMGS = 3;
  const TARGET_KB = 120;          /* Compress each image to below this (backend hard limit 150KB, leave headroom) */
  const FB_WX = 'g285448525';     /* ⚠️ The WeChat ID is the only outlet site-wide — don't scatter it elsewhere again */

  let overlay = null;
  let submitting = false;
  let wxOpen = false;            /* Whether the contact block is expanded (reset to collapsed on every open) */

  const $ = s => document.querySelector(s);

  function esc(s){
    return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
      ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  }

  /* ---------- Image compression: long edge ≤1280, JPEG quality/size dual-ladder approaching 120KB ----------
   * The ladder alternates "lower quality first, then shrink dimensions". Noisy screenshots (misplaced pixels / pure color differences) are extremely hard to compress;
   * lowering quality alone to 0.42 often still leaves 130KB+, so it must shrink all the way to the 0.4 size step to settle.
   * Still over the limit after the full ladder = the image has essentially no compressible information (e.g. a photo of a scanned document); reject it with a prompt,
   * never push an oversized image to the backend (backend hard limit 150KB; exceeding it gets the whole feedback rejected with 400). */
  const LADDER = [
    { s: 1,    q: 0.82 }, { s: 1,    q: 0.72 }, { s: 1,    q: 0.62 },
    { s: 0.78, q: 0.72 }, { s: 0.78, q: 0.6  }, { s: 0.6,  q: 0.62 },
    { s: 0.6,  q: 0.5  }, { s: 0.45, q: 0.55 }, { s: 0.45, q: 0.42 },
    { s: 0.34, q: 0.45 },
  ];
  const kbOf = dataUrl => Math.floor(dataUrl.length * 3 / 4);

  async function compressImage(file){
    if (!/^image\//.test(file.type || '')) throw new Error('只能选图片文件');
    const bmp = await loadBitmap(file);
    const maxSide = 1280;
    let w = bmp.width, h = bmp.height;
    if (Math.max(w, h) > maxSide){
      const k = maxSide / Math.max(w, h);
      w = Math.max(1, Math.round(w * k));
      h = Math.max(1, Math.round(h * k));
    }
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff';                 /* Converting PNG transparent areas to JPEG turns them black, so lay down a white background first */
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();

    for (const step of LADDER){
      const tw = Math.max(1, Math.round(w * step.s));
      const th = Math.max(1, Math.round(h * step.s));
      let out = cv;
      if (step.s !== 1){
        out = document.createElement('canvas');
        out.width = tw; out.height = th;
        const c2 = out.getContext('2d');
        c2.fillStyle = '#fff'; c2.fillRect(0, 0, tw, th);
        c2.drawImage(cv, 0, 0, tw, th);
      }
      const dataUrl = out.toDataURL('image/jpeg', step.q);
      if (kbOf(dataUrl) <= TARGET_KB * 1024) return { mime: 'image/jpeg', b64: dataUrl.split(',')[1] || '' };
    }
    throw new Error('这张图压不到 120KB 以内，换一张或裁一下再传');
  }

  function loadBitmap(file){
    if (window.createImageBitmap){
      return createImageBitmap(file).catch(() => loadViaImg(file));
    }
    return loadViaImg(file);
  }
  function loadViaImg(file){
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); res(img); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('图片读取失败')); };
      img.src = url;
    });
  }

  /* ---------- Sheet ---------- */
  function ensureOverlay(){
    if (overlay && document.body.contains(overlay)) return overlay;
    /* 10/13 polish pass: sheet-specific styles are injected by this file itself (one .fb-greet rule) and common.css is untouched —
       feedback.js is referenced by 14 pages, so touching common.css would force a site-wide version-string bump; styles travel with the JS for zero bump (the sheet is only created by this file, so no FOUC). */
    if (!document.getElementById('fbStyle')){
      const st = document.createElement('style'); st.id = 'fbStyle';
      st.textContent = '.fb-greet{font-size:12.5px;color:var(--muted);line-height:1.7;margin:0 0 10px}'
        + '.fb-greet b{color:var(--ink-2);font-weight:600}'
        + '.fb-who{font-size:12.5px;line-height:1.7;color:var(--ink-2);background:var(--primary-50);border:1px solid #dcece9;border-radius:10px;padding:9px 12px;margin:0 0 2px}'
        + '.fb-who b{color:var(--primary);font-weight:600}'
        + '.fb-x{width:auto;height:auto;padding:6px 10px;font-size:13px;font-weight:600;line-height:1.2}'
        + '.fb-foot #fbSubmit{white-space:nowrap;flex-shrink:0}'
        + '.fb-done{display:none;flex-direction:column;align-items:center;text-align:center;padding:30px 22px 28px}'
        + '.fb-panel.fb-done-mode .fb-head,.fb-panel.fb-done-mode .fb-body,.fb-panel.fb-done-mode .fb-foot{display:none}'
        + '.fb-panel.fb-done-mode .fb-done{display:flex}'
        + '.fb-tick{width:44px;height:44px;border-radius:50%;background:var(--primary-50);border:1px solid #dcece9;display:flex;align-items:center;justify-content:center;margin-bottom:12px}'
        + '.fb-tick svg{width:22px;height:22px}'
        + '.fb-done h3{font-size:15px;margin:0 0 6px;color:var(--ink)}'
        + '.fb-done p{font-size:12.5px;color:var(--ink-2);line-height:1.7;margin:0 0 4px}'
        + '.fb-loop{margin-top:14px;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:11px 13px;font-size:12px;color:var(--ink-2);line-height:1.7;text-align:left}'
        + '.fb-loop b{color:var(--primary)}'
        + '.fb-again{border:1px solid var(--line);background:var(--surface);color:var(--ink-2);font-size:12.5px;padding:8px 16px;border-radius:9px;cursor:pointer;margin-top:16px;font-family:inherit}';
      document.head.appendChild(st);
    }
    overlay = document.createElement('div');
    overlay.id = 'fbOverlay';
    overlay.className = 'fb-overlay';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '许愿站');
    overlay.innerHTML =
      '<div class="fb-backdrop"></div>'
      + '<div class="fb-panel">'
      +   '<div class="fb-head"><b>许愿站</b><button class="fb-x" type="button" aria-label="关闭">关闭</button></div>'
      +   '<div class="fb-body">'
      /* 10/13 humanized-copy pass (her note: "make the copy and labels feel more human and considerate"):
         Mature rule of thumb (≥2 sources verified, searched 10/13): corebee.ai feedback template "Every response is read by a real person /
         even one sentence helps" + userguiding.com's five elements of a feedback sheet (clear, short copy / friendly design).
         Site owner speaks in first person + lower the bar (even one sentence is fine) + technical metadata moves to hover hints, no longer shoved in the user's face. */
      +     '<p class="fb-greet">想让这个站更好用？哪里别扭、还差什么、想要什么功能，许一句就行 —— 每一条<b>站长本人亲自看</b>。</p>'
      +     '<p class="fb-who"><b>站长自己也是雅思考生</b>，这个站就是我一边备考一边做的 —— 你踩的坑我多半也踩过，所以真话最有用，夸的、骂的都收。</p>'
      +     '<label class="fb-lbl" for="fbText">想提一句什么？</label>'
      +     '<textarea id="fbText" class="fb-text" rows="4" maxlength="' + MAX_TEXT + '" placeholder="一句话也行。比如：点「添加任务」没反应 / 口语页句子显示不全 / 想要个某某功能……"></textarea>'
      +     '<div class="fb-meta"><span id="fbCount">0 / ' + MAX_TEXT + '</span><span id="fbEnv" title=""></span></div>'
      /* 10/6 11:40 she asked: delete the yellow-background note on the settings page and instead **lightly mark one line inside the sheet**.
         Her words: "just note it lightly, at most 3 images, like that" + "if you want to send more screenshots, you can submit feedback a few more times".
         Why the limit is 3 (she asked): screenshots are stored in Cloudflare KV with a 1MB cap per record;
         each is compressed on the front end to ≈120KB, so 3 ≈380KB leaves plenty of headroom; over that and the server rejects with 413. */
      +     '<label class="fb-lbl">截图能帮我更快定位<span class="fb-req" style="color:var(--muted)">（最多 ' + MAX_IMGS + ' 张）</span></label>'
      +     '<div class="fb-picks" id="fbPicks"></div>'
      +     '<input id="fbFile" type="file" accept="image/*" multiple hidden />'
      +     '<button class="fb-add" id="fbAdd" type="button">＋ 添加截图</button>'
      +     '<div class="fb-hint">想多发几张？分多次反馈就行，一次一张也能回得准。</div>'
      +     '<label class="fb-lbl" for="fbContact">留个联系方式？（选填）</label>'
      +     '<input id="fbContact" class="fb-input" maxlength="60" placeholder="微信号 / 邮箱，方便我回你" />'
      +     '<div class="fb-err" id="fbErr"></div>'
      +     '<!-- 10/2 她拍板：急事出口。超链接 → 原位展开微信号（全站唯一出口，不新开弹窗、不丢已写内容） -->'
      +     '<div class="fb-wxwrap">'
      +       '<button class="fb-wxlink" id="fbWxLink" type="button" aria-expanded="false" aria-controls="fbWxBox">等不及回复？加站长微信</button>'
      +       '<div class="fb-wxbox" id="fbWxBox" hidden>'
      +         '<div class="fb-wxbox-lb">站长微信</div>'
      +         '<div class="fb-wxbox-id" id="fbWxId" role="button" tabindex="0" title="点一下复制">' + esc(FB_WX) + '</div>'
      +         '<div class="fb-wxbox-tip">备注来意（开通 / 支付 / bug / 严重问题）我都会通过。反馈表单我一般 1–2 天内看，微信当天回。</div>'
      +         '<button class="fb-wxcopy" id="fbWxCopy" type="button">复制微信号</button>'
      +       '</div>'
      +     '</div>'
      +   '</div>'
      +   '<div class="fb-foot">'
      +     '<span class="fb-tip">不用登录也能发；截图只用来定位问题，不会外传</span>'
      +     '<button class="btn btn-sm" id="fbSubmit" type="button">发给站长</button>'
      +   '</div>'
      +   '<div class="fb-done" id="fbDone">'
      +     '<div class="fb-tick"><svg viewBox="0 0 24 24" fill="none" stroke="#3a9a93" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></div>'
      +     '<h3>记下了，谢谢</h3>'
      +     '<p>这条已经进了「要改的清单」，我会和其它反馈一起看。</p>'
      +     '<div class="fb-loop"><b>你的这句我记下来了</b> —— 会和其它反馈一起归到「要改的清单」，重复的归一类、排先后；改好了会在「更新日志」里说一声。</div>'
      +     '<button class="fb-again" id="fbAgain" type="button">再提一句</button>'
      +   '</div>'
      + '</div>';
    document.body.appendChild(overlay);
    bind(overlay);
    return overlay;
  }

  function bind(el){
    el.querySelector('.fb-x').addEventListener('click', close);
    el.querySelector('.fb-backdrop').addEventListener('click', close);
    const ta = el.querySelector('#fbText');
    const cnt = el.querySelector('#fbCount');
    ta.addEventListener('input', () => { cnt.textContent = (ta.value || '').length + ' / ' + MAX_TEXT; });
    el.querySelector('#fbAdd').addEventListener('click', () => el.querySelector('#fbFile').click());
    el.querySelector('#fbFile').addEventListener('change', ev => { onPick(ev.target.files); ev.target.value = ''; });
    el.querySelector('#fbSubmit').addEventListener('click', submit);
    el.querySelector('#fbAgain').addEventListener('click', function(){
      el.querySelector('.fb-panel').classList.remove('fb-done-mode');
      const t = el.querySelector('#fbText'); if (t) t.focus();
    });
    /* Urgent-contact outlet: expand/collapse in place. After expanding, scroll it into view (the sheet has its own internal scrolling, unaffected by the App Shell lock) */
    el.querySelector('#fbWxLink').addEventListener('click', () => toggleWx(!wxOpen));
    el.querySelector('#fbWxCopy').addEventListener('click', copyWx);
    el.querySelector('#fbWxId').addEventListener('click', copyWx);
    el.querySelector('#fbWxId').addEventListener('keydown', ev => {
      if (ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); copyWx(); }
    });
    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape' && el.classList.contains('on')) close();
    });
  }

  function toggleWx(next){
    const el = ensureOverlay();
    wxOpen = !!next;
    const box = el.querySelector('#fbWxBox');
    const link = el.querySelector('#fbWxLink');
    box.hidden = !wxOpen;
    link.setAttribute('aria-expanded', wxOpen ? 'true' : 'false');
    link.classList.toggle('on', wxOpen);
    link.textContent = wxOpen ? '收起联系方式' : '等不及回复？加站长微信';
    if (wxOpen) setTimeout(() => { try { box.scrollIntoView({ block:'nearest' }); } catch(_){ box.scrollIntoView(); } }, 30);
  }

  function copyWx(){
    const done = () => { if (window.toast) window.toast('微信号已复制：' + FB_WX); };
    if (navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(FB_WX).then(done).catch(() => fallbackCopy(done));
    } else fallbackCopy(done);
  }
  function fallbackCopy(done){
    /* Non-https / older browsers without the clipboard API fall back to execCommand; if that fails too, toast the raw text so the user can type it manually */
    try{
      const ta = document.createElement('textarea');
      ta.value = FB_WX;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta);
      ta.select();
      const okk = document.execCommand('copy');
      document.body.removeChild(ta);
      if (okk) done();
      else if (window.toast) window.toast('微信号：' + FB_WX);
    }catch(_){
      if (window.toast) window.toast('微信号：' + FB_WX);
    }
  }

  function open(){
    const el = ensureOverlay();
    /* Environment info: only page path / screen / UA / login state, no study data at all.
       10/13 polish pass: details move to hover hints (title); the sheet uses plain language only — "page info is attached automatically",
       ordinary users don't need to see technical strings like settings.html · 1280×720 (still sent in full unchanged on submit; see submit()). */
    const logged = !!(window.authToken && window.authToken());
    const envDetail = '页面 ' + (location.pathname.split('/').pop() || 'index.html')
      + ' · ' + (window.innerWidth || 0) + '×' + (window.innerHeight || 0)
      + ' · ' + (logged ? '已登录' : '未登录');
    const envEl = el.querySelector('#fbEnv');
    envEl.textContent = '页面信息已自动附上';
    envEl.title = envDetail + '（已随反馈一起带上，不用自己描述）';
    /* Reset to collapsed on every open: contact details are a "quick glance" thing and shouldn't persist across opens */
    if (wxOpen) toggleWx(false);
    const _panel = el.querySelector('.fb-panel');
    if (_panel) _panel.classList.remove('fb-done-mode');
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add('on'));
    setTimeout(() => { const t = el.querySelector('#fbText'); if (t) t.focus(); }, 60);
  }

  function close(){
    if (!overlay) return;
    overlay.classList.remove('on');
    setTimeout(() => { if (overlay) overlay.hidden = true; }, 200);
  }

  const picks = [];   /* {mime,b64,bytes} — not cleared when the sheet closes (still there on reopen; failure doesn't lose the image) */

  async function onPick(fileList){
    const el = ensureOverlay();
    const err = el.querySelector('#fbErr');
    /* ⚠️ Must snapshot to an array first: a file input's FileList is a **live reference**; the very next
     * `ev.target.value=''` inside bind() clears it to 0 items, so reading files.length later can never get the real count. */
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const room = MAX_IMGS - picks.length;
    if (room <= 0){ err.textContent = '最多 ' + MAX_IMGS + ' 张截图'; return; }
    err.textContent = '正在压缩…';
    let added = 0, bad = '';
    for (const f of files.slice(0, room)){
      try {
        const r = await compressImage(f);
        picks.push({ mime: r.mime, b64: r.b64, bytes: Math.floor(r.b64.length * 3 / 4) });
        added++;
      } catch (e){
        bad = (e && e.message) || '有一张图读不出来，换一张试试';
      }
    }
    if (files.length > room) err.textContent = '只能加 ' + room + ' 张，已忽略多余的';
    else if (bad) err.textContent = bad;
    else err.textContent = '';
    renderPicks();
  }

  function renderPicks(){
    const el = ensureOverlay();
    const box = el.querySelector('#fbPicks');
    box.innerHTML = '';
    picks.forEach((p, i) => {
      const d = document.createElement('div');
      d.className = 'fb-pick';
      d.innerHTML = '<img alt="截图 ' + (i + 1) + '" src="data:' + p.mime + ';base64,' + p.b64 + '" />'
        + '<span class="fb-pick-kb">' + Math.max(1, Math.round(p.bytes / 1024)) + ' KB</span>'
        + '<button class="fb-pick-x" type="button" aria-label="删除这张">×</button>';
      d.querySelector('.fb-pick-x').addEventListener('click', () => { picks.splice(i, 1); renderPicks(); });
      box.appendChild(d);
    });
    el.querySelector('#fbAdd').textContent = picks.length ? ('＋ 再加截图（' + picks.length + '/' + MAX_IMGS + '）') : '＋ 添加截图';
  }

  async function submit(){
    if (submitting) return;
    const el = ensureOverlay();
    const err = el.querySelector('#fbErr');
    const ta = el.querySelector('#fbText');
    const contact = el.querySelector('#fbContact');
    const btn = el.querySelector('#fbSubmit');
    const text = (ta.value || '').trim();
    if (!text){ err.textContent = '请先写一下遇到的问题'; ta.focus(); return; }
    if (text.length > MAX_TEXT){ err.textContent = '文字太长了'; return; }

    submitting = true;
    btn.disabled = true; btn.textContent = '发送中…';
    err.textContent = '';
    const headers = { 'Content-Type': 'application/json' };
    const tok = (window.authToken && window.authToken()) || '';
    if (tok) headers['X-Session'] = tok;
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST', headers,
        body: JSON.stringify({
          text: text,
          imgs: picks.map(p => ({ mime: p.mime, b64: p.b64 })),
          contact: (contact.value || '').trim(),
          page: location.pathname.split('/').pop() || 'index.html',
          env: {
            w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1,
            ua: navigator.userAgent, dark: document.documentElement.getAttribute('data-theme') === 'dark',
            tz: (Intl.DateTimeFormat().resolvedOptions().timeZone || ''),
          },
        }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j || !j.ok){
        err.textContent = (j && j.msg) || ('提交失败（HTTP ' + res.status + '），请稍后再试');
        /* ⚠️ Never clear the user's input — half-typed text must not be lost because of a network issue */
        return;
      }
      ta.value = ''; contact.value = '';
      el.querySelector('#fbCount').textContent = '0 / ' + MAX_TEXT;
      picks.length = 0; renderPicks();
      const _panel = el.querySelector('.fb-panel');
      if (_panel) _panel.classList.add('fb-done-mode');
    } catch (e){
      err.textContent = '网络异常，提交没成功。你的文字还在——急事可点下面的「等不及回复？加站长微信」直接找我';
    } finally {
      submitting = false;
      btn.disabled = false; btn.textContent = '发给站长';
    }
  }

  window.openFeedbackSheet = open;
  window.closeFeedbackSheet = close;

  /* Entry buttons in the sidebar/drawer (common.js injects them with data-fb-open already; they go through the delegate here) */
  document.addEventListener('click', function(e){
    const t = e.target && e.target.closest ? e.target.closest('[data-fb-open]') : null;
    if (!t) return;
    e.preventDefault();
    open();
  });

  /* The "Write feedback" button on the settings page: carries data-fb-open directly in HTML and uses the same delegate above (no separate binding) */
  document.addEventListener('DOMContentLoaded', function(){
    /* Editing the address bar with ?fb=1 also opens it (in case she hand-builds the link / for a future "contact support" deep link) */
    if (/(?:^|[?&])fb=1(?:&|$)/.test(location.search || '')) setTimeout(open, 400);
  });

  /* ====== Contact site-owner card (P1-WX-EXPORT · added 10-27) ======
     Entry convention: add data-wx-open to any element on the page and one click opens this card — document-level delegation (bound unconditionally),
     so adding new entry points later only changes HTML, not JS.
     🔴 The WeChat ID is only the one FB_WX above; don't hard-code the real value here (only outlet site-wide, approved by her on 10/2). */
  let wxCard = null, wxCardBuilt = false;

  function ensureWxCard(){
    if (wxCardBuilt) return;
    wxCardBuilt = true;
    wxCard = document.createElement('div');
    wxCard.className = 'fb-wx-overlay';
    wxCard.setAttribute('aria-hidden', 'true');
    wxCard.innerHTML = '<div class="fb-wx-pop" role="dialog" aria-modal="true" aria-label="联系站长">'
      + '<button class="fb-wx-close" type="button" aria-label="关闭">\u00d7</button>'
      + '<h3>联系站长</h3>'
      + '<p class="fb-wx-sub">微信直接聊，急事优先处理；也可以继续写正式反馈</p>'
      + '<div class="fb-wx-row"><span class="fb-wx-id"></span></div>'
      + '<button class="fb-wx-btn fb-wx-btn-primary" type="button">一键复制微信号</button>'
      + '<button class="fb-wx-btn fb-wx-btn-ghost" type="button">写正式反馈</button>'
      + '<div class="fb-wx-foot">加微信时说一下来意，比如「会员支付问题」</div>'
      + '</div>';
    document.body.appendChild(wxCard);
    wxCard.querySelector('.fb-wx-id').textContent = FB_WX;

    wxCard.addEventListener('click', function(ev){ if (ev.target === wxCard) closeWxCard(); });
    wxCard.querySelector('.fb-wx-close').addEventListener('click', closeWxCard);
    wxCard.querySelector('.fb-wx-btn-primary').addEventListener('click', copyWxCard);
    wxCard.querySelector('.fb-wx-btn-ghost').addEventListener('click', function(){
      closeWxCard();
      if (typeof window.openFeedbackSheet === 'function') window.openFeedbackSheet();
    });
  }

  function openWxCard(){
    ensureWxCard();
    wxCard.classList.add('open');
    wxCard.setAttribute('aria-hidden', 'false');
    const btn = wxCard.querySelector('.fb-wx-btn-primary');
    if (btn) setTimeout(function(){ try { btn.focus(); } catch(_){} }, 20);
  }
  function closeWxCard(){
    if (!wxCard) return;
    wxCard.classList.remove('open');
    wxCard.setAttribute('aria-hidden', 'true');
  }
  function copyWxCard(){
    /* Toast copy follows the site's existing wording; window.toast is provided by common.js and degrades silently if missing (the copy itself still happens) */
    const done = function(){ if (window.toast) window.toast('微信号已复制：' + FB_WX); };
    if (navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(FB_WX).then(done).catch(function(){ fallbackCopy(done); });
    } else fallbackCopy(done);
  }

  /* Entry delegation: bound unconditionally on document */
  document.addEventListener('click', function(e){
    const t = e.target && e.target.closest ? e.target.closest('[data-wx-open]') : null;
    if (!t) return;
    e.preventDefault();
    openWxCard();
  });
  document.addEventListener('keydown', function(e){
    if (e.key === 'Escape' || e.keyCode === 27) closeWxCard();
  });
})();
