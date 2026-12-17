/* === AI speaking coach coach v2 (2026-10-03: fully free-conversation edition) ===
   She decided: no rigid practice-mode "answer machine" (old v1: forced one question at a time / grammar-only correction / her "let's move on to other questions"
   treated as an answer to grade). Wanted a smart-AI-like speaking teacher: chat anytime, switch topics/give instructions anytime, correct mistakes in casual chat too,
   stop correcting when told "don't correct", and remember her habits and common mistakes across days.

   v2 design:
   - Entire conversation is free text: no json_mode, no P1/P2 switching, no "next question" button, no front-end progression state machine.
   - Real-question bank demoted to shortcut entries: "draw a P1 real question" / "draw a P2 follow-up" pull from SPEAKING_BANK on the front end
     (employment hard blacklist WORK_BLOCK retained), injected into context as [current topic arranged by the system], AI may not change the question.
   - Corrections: English from her is corrected by default, AI uses light markers [must change] / [more natural], front end renders them as cards;
     "stop correcting grammar" → off for the session, "keep correcting" → on.
   - Long-term memory: each turn the AI appends new facts after the body with @@MEM@@, front end strips them (invisible to user) and persists to
     DATA.coachMem (mergeData unions by text across devices, data.js default [] already registered);
     top-bar "Long-term memory" can view / forget all.
   - Conversation thread is memory-only (window.__coachState survives soft navigation, refresh = new conversation); only memory carries over across days.

   Structural rules carried over from v1: establish window.__COACH_ON at top level first (defer runs in document order, speaking.js tab branch reads it);
   IIFE re-entry only prevents duplicate binding, rebuild the skeleton when the DOM is gone; button ids + addEventListener; remove this script's reference
   for a full rollback to the old sentence-pattern engine (old engine files all kept). */
window.__COACH_ON = true;
(function(){
  if(window.__coachBooted) return;
  window.__coachBooted = true;

  /* ============ Constants ============ */
  var COACH_SERVICE = 'speaking_coach';
  var HIST_KEEP = 24;            // Context window (message count, both parties included)
  var MEM_MAX = 40;              // Max number of long-term memory entries
  var MEM_MARK = '@@MEM@@';      // Memory-block delimiter after AI body text (invisible to user)

  var FREQ_ZH = { ultra:'必考题', high:'高频', medium:'中频', low:'低频' };

  /* Employment-question front-end hard blacklist (she is a university student): code-level fallback for the draw chips.
     "Are you looking forward to working?" is kept — students can answer that. */
  var WORK_BLOCK = [
    'What work do you do?',
    'Why did you choose to do that type of work (or that job)?',
    'Do you want to change to another job?'
  ];

  /* Changed 10/4 09:40 (her 01:44: "the first thing I see is the examiner saying one sentence to me, asking what I want to practice today")
     Old version was too vague ("you can practice however you want today" amounts to saying nothing); new version explicitly asks a question and offers clickable options. */
  var GREETING = '嗨，我是你的口语陪练。今天准备练什么？'
    + '\n\n可以直接用英语跟我说，或者点下面挑一个开始：';

  /* ============ State (on window to survive soft navigation; refresh = new session) ============ */
  var st = window.__coachState || (window.__coachState = {
    built:false,
    thread:[],          // AI context [{role:'user'|'assistant', text}] (rendering doesn't rely on this, it relies on DOM events)
    busy:false,
    correctOn:true,     // In-session correction toggle (she switches verbally; refresh returns to default on)
    greeted:false,
    topic:'',           // Current real question drawn by chip (empty during pure free chat)
    lastCard:'',        // Prevent drawing the same card twice in a row
    /* 10/4 09:45: whether the user has actively touched the input box (focused it). At the end of build(), ta.focus() only when true,
       so entering coach for the first time doesn't steal focus → no more automatic keyboard popup on mobile (the problem she reported at 01:44). */
    userTouched:false
  });

  /* ============ Long-term memory ============ */
  function memList(){
    try{ return Array.isArray(DATA.coachMem) ? DATA.coachMem : []; }catch(e){ return []; }
  }
  function memBlock(){
    var a = memList();
    if(!a.length) return '（暂无：还没记住任何长期信息）';
    return a.slice(-30).map(function(x){ return '- ' + (x && x.text); }).join('\n');
  }
  /* Extract new facts from the @@MEM@@ tail of the AI reply: one per line "- xxx", dedupe, limit length, filter fragments */
  function parseMemFacts(part){
    if(!part) return [];
    var seen = {}, out = [];
    String(part).split('\n').forEach(function(line){
      var t = String(line).trim().replace(/^[-•·*\d.、\s]+/, '').trim();
      if(!t || t.indexOf(MEM_MARK) === 0) return;
      if(t.length < 4 || t.length > 80) return;
      if(seen[t]) return;
      seen[t] = 1; out.push(t);
    });
    return out;
  }
  function saveMemFacts(facts){
    try{
      if(!facts || !facts.length || typeof DATA === 'undefined') return;
      if(!Array.isArray(DATA.coachMem)) DATA.coachMem = [];
      var exist = {};
      DATA.coachMem.forEach(function(x){ if(x && x.text) exist[x.text] = 1; });
      var now = Date.now(), added = 0;
      facts.forEach(function(t, i){
        if(exist[t]) return;
        DATA.coachMem.push({ t: now + i, text: t });
        exist[t] = 1; added++;
      });
      if(!added) return;
      if(DATA.coachMem.length > MEM_MAX) DATA.coachMem = DATA.coachMem.slice(-MEM_MAX);
      hubSave();
      updateMemBtn();
    }catch(e){ /* Memory is a nice-to-have; no exception may ever affect the conversation */ }
  }
  function clearMem(){
    try{ DATA.coachMem = []; hubSave(); }catch(e){}
    updateMemBtn(); renderMemList();
    toast('好，我把之前记住的都忘掉了');
  }

  /* ============ Target band and tiers (2026-10-12 multi-user tiering) ============
     The original hardcoded Camille's personal baseline (5.5 / actual test 5.0 / ADHD / university student), so after launch all new users would be treated as her.
     Now reads DATA.settings.targets (speaking→overall→5.5 fallback), and correction strictness + [more natural] are parameterized across four tiers.
     Tier design: design/speaking-AI-target-band-tiers_implementation-plan_2026-10-12.md (approved by Camille).
     Same conventions as speaking.js's P3 four tiers; implemented locally to avoid cross-file coupling. */
  function coachTargetBand(){
    try{
      var t = (typeof DATA !== 'undefined' && DATA && DATA.settings && DATA.settings.targets) || {};
      var s = parseFloat(t.speaking); if(s > 0) return s;
      var o = parseFloat(t.overall);  if(o > 0) return o;   /* Onboarding only writes overall: if speaking is unset, fall back to overall */
    }catch(e){}
    return 5.5;
  }
  function coachTier(){ var t = coachTargetBand(); return t <= 5 ? 'L1' : (t < 6 ? 'L2' : (t < 6.5 ? 'L3' : 'L4')); }
  function coachTierLine(){
    return {
      L1: '初中词汇、短句为主，一次只教一个点',
      L2: '高中常见词汇、短句为主',
      L3: '四六级词汇、允许 1 个从句展开',
      L4: '地道习语与搭配、允许自然长句'
    }[coachTier()];
  }
  function coachErrScope(){
    return (coachTier() === 'L1' || coachTier() === 'L2')
      ? '尺度只到这五类硬错：**词序 / 时态 / 双动词 / 缺 be / 词性**。模棱两可的一律放过：冠词、单复数、a/the、三单 -s、同义词偏好。'
      : '尺度到这五类硬错：**词序 / 时态 / 双动词 / 缺 be / 词性**，另加：冠词、三单 -s、明显的介词错误、常见搭配错误。同义词偏好仍放过。';
  }

  /* ============ System prompt (assembled fresh each turn from current state/memory) ============ */
  function buildSystem(){
    var T = coachTargetBand();
    return [
      '你是考生的雅思口语老师，也是考生随时可以聊天的英语口语伙伴。',
      '考生目标口语 ' + T + ' 分。你的纠错密度、词汇档位、示范难度全部与此分匹配。',
      '',
      '【分档规则——先看这个】',
      '- 纠错尺度：' + coachErrScope(),
      '- 【更地道】的词汇档：' + coachTierLine(),
      '',
      '【你记住的关于考生的长期信息——每轮都要参考，按这些调整你的教法】',
      memBlock(),
      '',
      '【本轮状态】纠错：' + (st.correctOn ? '开' : '关') + '。'
        + (st.topic ? ('当前真题话题（考生若已经聊到别处，以考生的新话题为准）：' + st.topic + '。') : '当前无固定话题。'),
      '',
      '【怎么陪练——这是自由对话，不是答题机器】',
      '1. 考生随时可以换题、跳题、闲聊、提问、下指令（"我们先过其他题""今天只练高频题""换个话题""讲慢一点"）。',
      '   先听懂并照做，用一两句简短中文应声确认；绝不许把考生的指令当英语答案批改，绝不许回"语法全对"这种废话。',
      '2. 默认考生是来练口语的：自然地把对话维持在英语练习上；但考生就是想聊天时也好好聊——说的每一句英语都能长进。',
      '3. 考生说英语时默认要纠错（当前开关见【本轮状态】）：',
      '   - 只纠语法/用词/句子结构；考生用语音输入，不纠标点、大小写、空格和语音识别错字。',
      '   - 纠错尺度见【分档规则】，判定时按那个尺度来。',
      '   - 先自然回应考生说话的内容，再给纠错块。**判定顺序固定，一步都不要跳：**',
      '     a) 先按【分档规则】的尺度数一遍这句有没有硬错。**没有硬错 → 绝对不许输出「【必改】」三个字**。',
      '        这时先写一句具体的鼓励（点名哪句用得好，比如「I\'m into programming 用得很自然」），',
      '        然后可以给【更地道】（可选，纯升级不算纠错）。',
      '     b) 有硬错 → 这才输出【必改】，每条必须是「原文 → 改正」，一个点一条。',
      '        **【必改】里禁止出现「这句没问题」「这句也对」「OK」「保留」「不用改」这类免责话**——',
      '        那是把没写错的地方说成错误，性质是误导，不是纠错。',
      '     【更地道】（a、b 两种情况都给，b 情况更该给）',
      '     一句完整的、符合【分档规则】词汇档的地道说法（1-2 个连接词，不堆从句生僻词），让考生能照着读两遍。',
      '   - 考生说"别纠语法/不用纠/先别纠"：立即停止纠错并告诉考生已关；等说"继续纠/再帮我看看/恢复纠错"再打开。关闭期间只自然对话。',
      '4. 带练节奏：一次只自然给一个话题或问题，像真实聊天，不列题号、不机械闯关；考生答完先当聊天对象回应，',
      '   再做老师该做的纠错/示范，然后自然推进或换题。',
      '   - 考生身份（学生还是上班族）先看【长期信息】；不确定就自然问一句 "Do you work or are you a student?" 确认后再选 work 类或 study 类话题。',
      '   - 考生要练 P2：给 cue card（英文题 + you should say 四个小问的中文意思），请考生像考场一样连讲约 2 分钟；',
      '     讲完后点评连贯性优先（每个点有没有 because/so/and I felt 接出"线"，碎片并列必须点名），再给一段符合词汇档的完整地道示范。',
      '   - 上下文里出现【系统安排的当前话题】时，题是考试系统从真题库抽的，严禁另换一道英文题或改写题面，自然把考生带进这道题即可。',
      '5. 考生用 I like / I don\'t like 这类基础表达时，在【更地道】里给符合词汇档的升级说法（如 I\'m really into / X appeals to me）。',
      '6. 语言比例：对考生说话以简短中文为主；需要考生练习或跟读的内容用英文。正反馈要具体（好在哪一句），不寒暄堆砌、不复述考生的话。',
      '7. 考生注意力飘走时温和拉回、不批评；考前焦虑时先给一句实在的鼓励再继续。',
      '',
      '【记忆规则——严格照做】',
      '1. 每轮正文写完后，另起一行写 ' + MEM_MARK + '，后面每条新长知识占一行、以 "- " 开头（中文短句）：',
      '   考生反复错的点、明确的喜好或讨厌、备考习惯、长期有效的要求。',
      '2. 上面【长期信息】已经有的绝不重复写；本轮没有值得长记的，' + MEM_MARK + ' 后面就留空。只记跨天还有用的，不记一次性细节。',
      '3. ' + MEM_MARK + ' 是给系统的记号，绝不能出现在你对考生说的正文里，也不要主动告诉考生你在写记忆。'
    ].join('\n');
  }

  /* ============ Real-question bank draws (for chips; retains v1 frequency/blacklist conventions) ============ */
  function cardsOf(type){
    return (typeof SPEAKING_BANK !== 'undefined' && SPEAKING_BANK || [])
      .filter(function(c){ return c && c.type === type; });
  }
  function drawP1(){
    var hi = cardsOf('P1').filter(function(c){ return c.frequency === 'ultra' || c.frequency === 'high'; });
    var pool = (hi.length ? hi : cardsOf('P1')).filter(function(c){ return c.id !== st.lastCard; });
    var card = pool.length ? pool[Math.floor(Math.random() * pool.length)]
      : cardsOf('P1')[0];
    if(!card || !card.questions || !card.questions.length) return null;
    var idxs = card.questions.map(function(_, i){ return i; }).filter(function(i){
      return !(card.id === 'sb_p1_work' && WORK_BLOCK.indexOf(card.questions[i]) !== -1);
    });
    if(!idxs.length) return null;
    st.lastCard = card.id;
    return {
      en: card.questions[idxs[Math.floor(Math.random() * idxs.length)]],
      zh: card.titleZh, freq: card.frequency, isP2: false, yss: []
    };
  }
  function drawP2(){
    var all = cardsOf('P2');
    var pool = all.filter(function(c){ return c.id !== st.lastCard; });
    var card = pool.length ? pool[Math.floor(Math.random() * pool.length)] : all[0];
    if(!card || !card.promptEn) return null;
    st.lastCard = card.id;
    return {
      en: card.promptEn, zh: card.promptZh, freq: card.frequency, isP2: true,
      yss: (card.youShouldSay || []).slice()
    };
  }

  /* ============ Pure logic (on window for direct probe testing) ============ */
  window.__coachInternal = {
    parseMemFacts: parseMemFacts, saveMemFacts: saveMemFacts, memList: memList,
    buildSystem: buildSystem, drawP1: drawP1, drawP2: drawP2, drawById: drawById,
    stripReply: stripReply, assistantHtml: assistantHtml,
    state: st, WORK_BLOCK: WORK_BLOCK, MEM_MARK: MEM_MARK
  };

  /* 10/5 roadmap ① "one-click practice": go straight from a real-question card's "practice this question" to coach — draw by question id (drawById).
     ⚠️ Must share the same startTopic path as chip draws (same context-injection convention, AI strictly forbidden from changing the question),
     **do not write a separate render/injection path for "specified questions"** — two paths will inevitably drift.
     cardsOf reads the official SPEAKING_BANK; local DATA.speaking may contain user-created cards, so search both.
     If the id is not found → return null (caller handles the notification, never silently swap in another question). */
  function drawById(id){
    if(!id) return null;
    var card = cardsOf('P1').concat(cardsOf('P2')).filter(function(c){ return c && c.id === id; })[0];
    if(!card && Array.isArray(DATA.speaking)){
      card = DATA.speaking.filter(function(c){ return c && c.id === id && !c.framework; })[0] || null;
    }
    if(!card) return null;
    if(card.type === 'P2'){
      if(!card.promptEn) return null;
      st.lastCard = card.id;
      return {
        en: card.promptEn, zh: card.promptZh || '', freq: card.frequency, isP2: true,
        yss: (card.youShouldSay || []).slice()
      };
    }
    var qs = (card.questions || []).map(function(_, i){ return i; }).filter(function(i){
      return !(card.id === 'sb_p1_work' && WORK_BLOCK.indexOf(card.questions[i]) !== -1);
    });
    if(!qs.length) return null;
    st.lastCard = card.id;
    return {
      en: card.questions[qs[0]], zh: card.titleZh || card.title || '', freq: card.frequency,
      isP2: false, yss: []
    };
  }

  /* Strip the @@MEM@@ tail from the body text, return {reply, facts} */
  function stripReply(content){
    var raw = String(content == null ? '' : content);
    var idx = raw.lastIndexOf(MEM_MARK);
    var reply = raw, part = '';
    if(idx >= 0){ reply = raw.slice(0, idx); part = raw.slice(idx + MEM_MARK.length); }
    reply = reply.trim();
    if(!reply) reply = raw.replace(/@@MEM@@[\s\S]*$/, '').trim() || '我在的，你继续说～';
    return { reply: reply, facts: parseMemFacts(part) };
  }

  /* ============ Rendering ============ */
  function $(id){ return document.getElementById(id); }

  function scrollBottom(){
    var sc = $('coachScroll');
    if(!sc) return;
    /* 10/3 22:06: The scroll container has been changed to #coachScroll itself (interval auto-scroll).
       The old implementation scrolled main.container / window — neither of those is a scroll container anymore;
       continuing to use them would cause "messages appended but the view doesn't move". Keep the window fallback (for when the mobile keyboard pops up). */
    try{ sc.scrollTop = sc.scrollHeight; }catch(_){}
    /* After expanding/collapsing the right column the height changes, so scroll to the bottom again */
    try{ layoutCoach(); sc.scrollTop = sc.scrollHeight; }catch(_){}
  }
  function appendHtml(html){
    var sc = $('coachScroll');
    if(sc) sc.insertAdjacentHTML('beforeend', html);
  }

  /* Failure notices persist in the chat stream (COACH-ERR-KEEP-1): a toast only lives 2.4 seconds, and the user would think nothing happened.
     Use the AI-side bubble style; do not include it in st.thread — it is a notice, not an AI reply. */
  function errNote(txt){
    var sc = $('coachScroll'); if(!sc || !txt) return;
    var el = document.createElement('div');
    el.className = 'ca-row coach-err';
    el.innerHTML = avAiHtml()
      + '<div class="ca-bubble coach-err-b">' + escapeHtml(txt) + '</div>';
    sc.appendChild(el);
    scrollBottom();
  }

  function topicCardHtml(t){
    var tag = t.isP2 ? '<span class="cq-part">P2 连讲</span>' : '<span class="cq-part">P1</span>';
    var freq = t.freq ? '<span class="cq-freq">' + escapeHtml(FREQ_ZH[t.freq] || '') + '</span>' : '';
    var body = '<div class="cq-en">' + escapeHtml(t.en) + '</div>'
      + '<div class="cq-zh">' + (t.isP2 ? '话题：' : '') + escapeHtml(t.zh || '') + '</div>';
    if(t.isP2 && t.yss.length){
      body += '<ul class="cq-yss">' + t.yss.map(function(y){ return '<li>' + escapeHtml(y) + '</li>'; }).join('') + '</ul>'
        + '<div class="cq-hint">像考场一样连续讲约 2 分钟，把每个点用 because / so / and I felt 接成一条线。</div>';
    }
    /* Version B: add a teal gradient header strip to question cards (P1 badge + frequency + real-exam source) */
    return '<div class="cq-card"><div class="cq-head">' + tag + freq
      + '<span class="cq-src">真题 · 站内题库</span></div>'
      + '<div class="cq-body">' + body + '</div></div>';
  }

  /* Version B: add avatars to bubbles (previously neither AI nor user had avatars, so you couldn't tell who was speaking at a glance).
     Static hard-coded SVG — inline SVG built via JS innerHTML does not render (iron rule).
     10/3: user bubble avatar changed to read the one selected in settings (av-picker.js exposes window.avUserSrc()), falling back to the static portrait when none is chosen. */
  /* 10/4 (approved by her at 13:20): move the avatar from the top bar to the left of the bubble — the top bar keeps only the two lines "AI Speaking Coach / Free Conversation".
     The bubble avatar is also the entry point for the examiner persona: click it to open the same examiner picker. When no persona is selected, .coach-av-fb (mortarboard) is the fallback, so the image never breaks.
     ⚠️ Side effect (positive): previously the bubble was always the mortarboard and only the top bar showed the examiner persona, so changing examiners didn't update the bubble;
        now the two are unified, and changing the persona refreshes all bubbles together (sync see initCoachAv). */
  /* 🔴 10/4 17:20 She reported "only the first chat bubble has an avatar, the second one is wrong".
     Root cause: AV_AI used to be a **string constant** whose img had a hard-coded empty src; initCoachAv's sync() ran only once
     after build(), and every bubble subsequently created by assistantHtml() carried an img with an **empty src**
     → the mortarboard fallback behind it showed through, so within one conversation the avatar was right once and wrong the next time.
     Fix: change it to a **function** that **reads** window.avCoachSrc() on the spot each time a bubble is generated and writes it into src,
     exactly the same approach as avMeHtml() (user avatar). sync() is kept, to refresh existing bubbles after switching coaches.
     🔴🔴 On the evening of 10/20 she was furious and had me fix it ("the examiner uses a real photo and the coach uses a cartoon avatar — I really don't get why you changed it"):
     Root cause = after switching the examiner to 4 real photos during the day on 10/20, this function still read avExamSrc() → the coach became a real photo too.
     Now the coach reads **avCoachSrc()** (2 avataaars cartoons, field settings.coachAvatar),
     completely separate from the real-photo examiner in the spoken mock exam (avExamSrc / examAvatar). */
  function avAiHtml(){
    var src = (typeof window !== 'undefined' && typeof window.avCoachSrc === 'function') ? (window.avCoachSrc() || '') : '';
    return '<button type="button" class="coach-av" data-exam-av aria-haspopup="dialog"'
      + ' aria-controls="avatarPop" aria-expanded="false" title="点击更换考官的样子">'
      + '<span class="coach-av-fb" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M12 3 2 8l10 5 10-5-10-5Z"/><path d="M6 10.5V16c0 1.5 3 3 6 3s6-1.5 6-3v-5.5"/></svg></span>'
      + '<img class="coach-av-img" src="' + escapeHtml(src) + '" alt="" />'
      + '</button>';
  }
  /* User avatar: <img src> (external SVG files render, inline ones don't).
     When avUserSrc is missing (av-picker.js not included) or the image fails to load, CSS hides the img and reveals the static portrait fallback behind it — no inline onerror (multiple layers of quotes are too brittle). */
  var AV_ME_FALLBACK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/></svg>';
  function avMeHtml(){
    var src = (typeof window !== 'undefined' && typeof window.avUserSrc === 'function') ? window.avUserSrc() : '';
    if(!src) return '<span class="coach-av">' + AV_ME_FALLBACK + '</span>';
    return '<span class="coach-av coach-av-picked">' + AV_ME_FALLBACK
         + '<img class="coach-av-user" src="' + src + '" alt=""></span>';
  }

/* 10/3 avatar: attach userHtml to window for probes/debugging (no side effect in production; it is undefined if nothing external calls it).
     The real user path is sendText() calling it — that path needs a network round-trip and to wait for the AI, which is inconvenient for probes. */
window.__COACH_USER_HTML = function(t){ return userHtml(t); };
/* 10/20 evening: thinking-text pool + showThinking attached to window for probe verification (same reason as above: can't reach the real interaction —
   showThinking is only called inside setBusy(true), and that path has to wait for the AI). No side effect in production.
   ⚠️ The text pool must be read lazily via a **function** (not assigned directly) — this line executes before THINKING_TEXTS is defined,
   so a direct assignment would yield undefined (probes actually hit this). */
window.__COACH_THINKING_TEXTS = function(){ return THINKING_TEXTS.slice(); };
window.__COACH_SHOW_THINKING = function(){ showThinking(); };
function userHtml(text){
    return '<div class="cu-row">' + avMeHtml() + '<div class="cu-bubble">'
      + escapeHtml(text).replace(/\n/g, '<br>') + '</div></div>';
  }

  /* Inline: **bold** (processed after escaping, safe) */
  function inline(t){
    return t.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  }
  /* Roadmap 3 · 3c (10/12): extract the parsing of [must-fix] from assistantHtml into a standalone pure function.
     Why extract: 3c's "end this round and review mistakes" needs to traverse the whole thread to pull out a correction list; if parsing were written separately there,
     the two sets of rules would inevitably diverge (disclaimer filtering / arrow criteria / mixed-block handling each written their own way) —
     sharing one rule set between rendering and parsing is the only way to prevent divergence. */
  function parseFixes(text){
    var out = [];
    var blocks = String(text == null ? '' : text).replace(/\r/g, '').split(/\n{2,}/);
    var NOERR = /(没问题|没问题了|正确|这句也对|对的|OK|保留|不用改|无需改|不需改|已经很好|没毛病|不必改)/i;
    blocks.forEach(function(b){
      b = b.trim();
      if(!b || b.indexOf('【必改】') !== 0) return;
      var lines = b.replace(/^【必改】\s*/, '').split('\n');
      var items = lines.filter(function(l){ return /^\s*[-•]/.test(l); });
      // Disclaimer filtering (same criterion as assistantHtml: only look at the segment after the arrow)
      var realErr = items.filter(function(l){
        var parts = l.split('→');
        if(parts.length < 2) return true;
        var tail = parts.slice(1).join('→');
        if(!tail.trim()) return true;
        return !NOERR.test(tail);
      });
      // The entire block is disclaimers → don't put it in the list (same as assistantHtml's red-box discard logic)
      if(items.length > 0 && realErr.length === 0) return;
      (realErr.length ? realErr : items).forEach(function(l){
        var clean = l.replace(/^\s*[-•]\s*/, '');
        var parts = clean.split('→');
        out.push({
          raw: clean,
          orig: (parts[0] || '').trim(),
          fix: parts.length > 1 ? parts.slice(1).join('→').trim() : ''
        });
      });
    });
    return out;
  }
  /* AI free text → HTML: split into blocks by blank lines; blocks starting with [must-fix] / [more natural] render as cards, the rest as normal paragraphs */
  function assistantHtml(s){
    var blocks = String(s == null ? '' : s).replace(/\r/g, '').split(/\n{2,}/);
    var inner = blocks.map(function(b){
      b = b.trim();
      if(!b) return '';
      if(b.indexOf('【必改】') === 0){
        var lines = b.replace(/^【必改】\s*/, '').split('\n');
        var items = lines.filter(function(l){ return /^\s*[-•]/.test(l); });
        var note = lines.filter(function(l){ return !/^\s*[-•]/.test(l) && l.trim(); });
        /* 🔴 10/6 10:20 She reported "both sentences are correct, why is a must-fix box still forced out".
           In testing, the model would stuff **disclaimers into the [must-fix] list as items**, like "I am a university student → this sentence is fine, keep it" or "my major is computer science → this is also right, OK";
           the prompt explicitly forbids this, but it occasionally disobeys.
           So the frontend adds another fallback: **if every item in a whole block is a disclaimer, don't render that [must-fix] block at all**
           (her words: "when all the sentences are correct, it still insists on producing a must-fix box", "it could respond with an encouraging sentence").
           The criterion looks only at **the segment after the arrow** (before → is her original sentence and shouldn't participate in the judgment),
           and requires every item to have an arrow; as long as one item is a real error (no disclaimer words after the arrow), the red box shows as normal. */
        var NOERR = /(没问题|没问题了|正确|这句也对|对的|OK|保留|不用改|无需改|不需改|已经很好|没毛病|不必改)/i;
        var realErr = items.filter(function(l){
          var parts = l.split('→');
          if(parts.length < 2) return true;               // No "→" = not a standard correction line, conservatively treat as real
          var tail = parts.slice(1).join('→');
          if(!tail.trim()) return true;
          return !NOERR.test(tail);
        });
        if(items.length > 0 && realErr.length === 0) return '';   // All disclaimers → discard the whole block, no red box
        /* Mixed case (one disclaimer + one real error): render only the real-error items, disclaimers don't take up red-box slots */
        var h = '<div class="ca-fix"><div class="ca-fix-t">必改</div><ul>'
          + (realErr.length ? realErr : items).map(function(l){ return '<li>' + inline(escapeHtml(l.replace(/^\s*[-•]\s*/, ''))) + '</li>'; }).join('')
          + '</ul>'
          + note.map(function(l){ return '<div class="ca-note">' + inline(escapeHtml(l)) + '</div>'; }).join('')
          + '</div>';
        return h;
      }
      if(b.indexOf('【更地道】') === 0){
        var t = b.replace(/^【更地道】\s*/, '');
        return '<div class="ca-nat"><span class="ca-nat-t">更地道 · 照着读两遍</span><div>'
          + t.split('\n').map(function(l){ return inline(escapeHtml(l)); }).join('<br>') + '</div></div>';
      }
      return '<p class="ca-p">' + b.split('\n').map(function(l){ return inline(escapeHtml(l)); }).join('<br>') + '</p>';
    }).join('');
    return '<div class="ca-row">' + avAiHtml() + '<div class="ca-bubble">' + inner + '</div></div>';
  }

  function chipsHtml(){
    return '<div class="cc-row" id="coachChips">'
      + '<button type="button" data-chip="p1">抽道 P1 真题</button>'
      + '<button type="button" data-chip="p2">抽道 P2 连讲</button>'
      + '<button type="button" data-chip="hi">今天只练高频题</button>'
      + '</div>';
  }
  /* CHIPS-1 (10-26): move chips from #coachScroll (inside the message stream) to **above the coach input bar**.
     At 16:0x she filed this in the batch of "you handle it, no need for me"; in the old position they got pushed away as soon as you started talking,
     while their purpose is precisely "give three handles before the user starts speaking" — sitting next to the input box is right.
     🔴 Mount point = inside #coachBar, before #coachBarInner (not inside inner: inner is a horizontal flex row, inserting there would push them to the left of the input box). */
  function mountChips(){
    var bar = $('coachBar'); if(!bar) return;
    var old = bar.querySelector('.cc-chipbar'); if(old) old.remove();
    var wrap = document.createElement('div');
    wrap.className = 'cc-chipbar';
    wrap.innerHTML = chipsHtml();
    var inner = $('coachBarInner');
    bar.insertBefore(wrap, inner || null);
    var v = $('coachView'); if(v) v.classList.add('cc-empty');
  }
  function hideChips(){
    var el = $('coachChips'); if(el) el.remove();
    var wrap = document.querySelector('.cc-chipbar'); if(wrap) wrap.remove();
    var v = $('coachView'); if(v) v.classList.remove('cc-empty');
  }

  /* ============ Interactions ============ */
  /* ===== 🔴 10/4 17:20 She reported "there must be feedback while he's thinking, a thinking animation" =====
     Previously only the bottom-right button text changed to "Thinking…", and the chat area was **completely still** — the user just stared at emptiness after sending.
     Now: immediately after sending, **insert a "Thinking" bubble into the chat stream** (three bouncing dots + random text).
     ⚠️ The text is **deliberately randomized across several alternatives**: her words "using the same text every time feels too boring".
     🔴 On the evening of 10/20 she reported again (screenshot: thinking text was "recalling what you just said…"): "change this thinking text,
     for example to 'let me think' or 'wait a moment while I think', and make the text different every time —
     just preload a bunch more of these thinking texts" → the pool was replaced wholesale with the "let me think / wait a moment while I think" family and expanded to 10 entries.
     ⚠️ It must be removed on failure (goes through the failed branch); the "Thinking" bubble must not stay on screen posing as an answer. */
  var THINKING_TEXTS = [
    '让我想想…', '等我想一会…', '嗯…让我组织一下语言…', '稍等一下，我想一想…',
    '这个问题我想一下…', '等我捋一捋…', '让我琢磨琢磨…', '我想想怎么说…',
    '稍微等我一下…', '组织一下思路…'
  ];
  var _thinkEl = null;
  function showThinking(){
    hideThinking();
    var sc = $('coachScroll'); if(!sc) return;
    // Pick one at random (two in a row within the same conversation still have a chance to differ)
    var txt = THINKING_TEXTS[Math.floor(Math.random() * THINKING_TEXTS.length)];
    var el = document.createElement('div');
    el.className = 'ca-row coach-thinking';
    el.innerHTML = avAiHtml()
      + '<div class="ca-bubble coach-thinking-b"><span class="coach-thinking-t">' + escapeHtml(txt) + '</span>'
      + '<span class="coach-dots" aria-hidden="true"><i></i><i></i><i></i></span></div>';
    sc.appendChild(el);
    _thinkEl = el;
    scrollBottom();
  }
  function hideThinking(){
    if(_thinkEl && _thinkEl.parentNode) _thinkEl.parentNode.removeChild(_thinkEl);
    _thinkEl = null;
  }

  function setBusy(b){
    st.busy = b;
    var inp = $('coachInput'), btn = $('coachSend');
    if(inp) inp.disabled = b;
    if(btn){ btn.disabled = b; btn.textContent = b ? '思考中…' : '发送'; }
    if(b) showThinking(); else hideThinking();
    /* 10/4 09:45: Should focus return to the input box after the AI finishes replying? Only return it if the user has touched the input box themselves,
       otherwise first-time coaching / pure browsing would also steal focus into the input box (on mobile = the keyboard pops up). */
    if(!b && inp && st.userTouched){ try{ inp.focus(); }catch(_){} }
  }

  /* text is passed explicitly for chips commands; when undefined, read from the input box */
  async function sendText(text){
    if(st.busy) return;
    var inp = $('coachInput');
    var raw = (text != null ? text : (inp ? inp.value : ''));
    var msg = String(raw == null ? '' : raw).trim();
    if(!msg){ return; }
    if(inp && text == null) inp.value = '';

    /* Verbal toggle of the correction switch: local state takes effect immediately (included in this round's system), and the AI responds naturally too */
    if(/别纠|不用纠|不要纠|先不纠|不纠错|别再纠/.test(msg)) st.correctOn = false;
    else if(/继续纠|恢复纠|再帮我纠|接着纠|开始纠|帮我看.*语法/.test(msg)) st.correctOn = true;

    appendHtml(userHtml(msg));
    st.thread.push({ role: 'user', text: msg });
    ctxTouch();          // 10/3 Version A: start this round's timer from the first user message and refresh the right column
    hideChips();
    setBusy(true);          /* Internally calls showThinking(): the thinking bubble appears immediately at the end of the chat stream */
    scrollBottom();

    var msgs = [{ role: 'system', content: buildSystem() }];
    st.thread.slice(-HIST_KEEP).forEach(function(r){ msgs.push({ role: r.role, content: r.text }); });

    var content = null, failed = null;
    try{
      content = await callRelay(COACH_SERVICE, msgs, 0.8, { max_tokens: 1400 });
    }catch(e){ failed = e; }

    if(failed){
      /* ═══ COACH-ERR-KEEP-1 (11-02 B1 real-device red: when not logged in, sending a message "never renders a bubble, no notice at all") ═══
         This used to follow the v1 rule of "never advance on failure": roll back the context + **delete the last cu-row line** + restore the input.
         The problem is that cu-row line is **the bubble she had just sent** — after deleting it, on screen "I said something, but there's nothing",
         and combined with the toast that vanishes after 2.4 seconds, it feels like "the message got swallowed".
         Now changed to:
           ① her bubble **stays** (if it was said, it was said — you can see what you sent and resend against it);
           ② "Thinking" is cleared as before (it must not stay on screen posing as an answer);
           ③ the failure reason uses the shared-layer aiErrMsg for plain-language wording, and **stays in the chat stream as a persistent notice** —
              a toast disappears after 2.4 seconds, relying on it alone equals no notice (which is exactly the "no notice at all" reported this time).
         The context st.thread still rolls back: this failed reply doesn't count as conversation history, so resending won't carry dirty context. */
      st.thread.pop();
      hideThinking();     /* 🔴 The thinking bubble must be removed together with it, otherwise it stays on screen posing as an answer */
      renderCtx();    // 10/3 Version A: failure already rolled back the context; the right-column round count must roll back too
      if(inp && text == null) inp.value = msg;
      setBusy(false);
      /* Plain-language wording unified with the bank / materials / corpus pages via aiErrMsg (AI-ERR-RELAY-1) */
      var why = (failed && failed.isTimeout && failed.message)
        ? failed.message
        : ((typeof aiErrMsg === 'function') ? aiErrMsg(failed) : '网络异常，没发出去，再试一次');
      toast(why);
      errNote(why);
      return;
    }

    var r = stripReply(content);
    saveMemFacts(r.facts);
    st.thread.push({ role: 'assistant', text: r.reply });
    appendHtml(assistantHtml(r.reply));
    renderCtx();      // 10/3 Version A: AI replies may carry @@MEM@@ new memories, refresh the right column in sync
    setBusy(false);   /* Internally calls hideThinking(): the thinking bubble is removed, the real bubble is already above it */
    scrollBottom();
  }

  function onChip(k){
    if(st.busy) return;
    hideChips();
    if(k === 'hi'){ sendText('今天我们只练必考题/高频题，其他题先不练'); return; }
    var t = k === 'p2' ? drawP2() : drawP1();
    if(!t){ toast('题库还没加载好，稍后再试'); mountChips(); return; }
    startTopic(t);
  }

  /* 10/5 Roadmap ①: extract the logic of "produce a question and inject it as AI context" into a standalone function.
     chips question drawing (onChip) and "practice this question" specific question (__coachDrill) **must share this one path**:
     rendering via topicCardHtml, context-injection wording, and the AI's "strictly don't change the question" constraint all live in the function — one single source of truth. */
  function startTopic(t){
    if(!t) return false;
    st.topic = (t.isP2 ? 'P2 连讲：' : 'P1：') + t.en;
    appendHtml(topicCardHtml(t));
    /* The real exam question is injected as assistant context (rendering goes through the question card, not a bubble): the AI sees the question and practices along with her answer,
       and drawing the question consumes no AI call (the question text is local, as in v1). */
    var ctx = t.isP2
      ? '【系统安排的当前话题】（考试系统从真题库抽的 P2 cue card，你严禁改题/另出题）题目：' + t.en
        + '；中文：' + t.zh + '；You should say：' + t.yss.join(' / ')
        + '。请用一句中文请考生连讲约 2 分钟，考生讲完前不要给示范。'
      : '【系统安排的当前话题】（考试系统从真题库抽的题，你严禁改题/另出题）问题：' + t.en
        + '（' + t.zh + '）。用一句中文点一下问题意思、鼓励考生直接开口作答，不要自问自答。';
    st.thread.push({ role: 'assistant', text: ctx });
    scrollBottom();
    /* 10/13 add preventScroll:true — focus() by default scrolls the element into view, which fights with the "back to top" after soft navigation
       (in testing, main.container was pushed to 2942 when entering from the home page). Scrolling to the bottom is already handled by scrollBottom above. */
    try{ $('coachInput').focus({ preventScroll:true }); }catch(_){ try{ $('coachInput').focus(); }catch(_2){} }
    return true;
  }

  /* 10/5 Roadmap ①: the single entry point for the question bank card's "practice this question" (called by speaking.js).
     Idempotency + guards complete: repeated clicks, busy state, or skeleton not built won't break the UI.
     ⚠️ If the question can't be found, show an explicit notice — never silently draw a different question instead (that would make her practice an unrelated question without knowing). */
  window.__coachDrill = function(cardId){
    if(typeof st.busy !== 'undefined' && st.busy) return false;
    var v = $('coachView');
    if(v) v.hidden = false;
    if(!st.built || !$('coachWrap')) build();
    var t = drawById(cardId);
    if(!t){ toast('这道题暂时打不开，换一道试试'); return false; }
    hideChips();
    return startTopic(t);
  };

  /* 10/5 Roadmap ②-2a: direct "Start" entry for "three things to do today" on the home page — lands in coaching and **directly draws one P1 question**.
     ⭐ Shares startTopic/drawP1 with __coachDrill, one single source of truth.
     Why it's needed: the core metric in the Doubao review P0 is "new users start practicing the first question within 30 seconds" —
     if reaching this point requires her to click chips once more, it isn't "30 seconds". */
  window.__coachQuickP1 = function(){
    if(typeof st.busy !== 'undefined' && st.busy) return false;
    var v = $('coachView');
    if(v) v.hidden = false;
    if(!st.built || !$('coachWrap')) build();
    var t = drawP1();
    if(!t){ toast('题库还没加载好，稍后再试'); return false; }
    hideChips();
    return startTopic(t);
  };

  /* ============ Long-term memory modal ============ */
  function updateMemBtn(){
    var n = $('coachMemN');
    if(n) n.textContent = String(memList().length);
  }
  function renderMemList(){
    var ul = $('cmpList');
    if(!ul) return;
    var a = memList();
    ul.innerHTML = a.length
      ? a.slice().reverse().map(function(x){ return '<li>' + escapeHtml(x.text || '') + '</li>'; }).join('')
      : '<li class="cmp-empty">还没有记住什么。多聊几轮，我会把你反复错的点、喜好和长期要求记在这里。</li>';
  }
  function openMem(){ renderMemList(); var p = $('coachMemPop'); if(p) p.hidden = false; }
  function closeMem(){ var p = $('coachMemPop'); if(p) p.hidden = true; }

  /* ============ Roadmap 3 · 3c (10/12): "End this round, review mistakes" ============
     Interaction she approved: explicit button at the bottom of the coach drawer → read-only mistake panel (with "Continue chatting" to return; the conversation continues after closing).
     🔴 Constraint (instruction §2-3c): show once within the session, **do not write DATA, do not cloud-sync** — cross-session persistence is a separate project;
     the panel is mounted inside <main> (soft-navigation contract; coachCtx is in main, so satisfied);
     parsing must use parseFixes (same rule set as assistantHtml), no reimplementation. */
  function collectRoundFixes(){
    try{
      return (st && st.thread ? st.thread : [])
        .filter(function(x){ return x && x.role === 'assistant' && x.text; })
        .reduce(function(acc, x){ return acc.concat(parseFixes(x.text)); }, []);
    }catch(e){ return []; }
  }
  function renderRoundFixes(){
    var host = $('coachFixList');
    if(!host) return;
    var fixes = collectRoundFixes();
    if(!fixes.length){
      host.innerHTML = '<div class="cfx-empty">本轮没有需要改的句子 —— 聊得很干净。<br>'
        + '<span class="cfx-empty-s">（只有出现【必改】的句子才会汇总到这里）</span></div>';
      return;
    }
    host.innerHTML = fixes.map(function(f){
      var hasPair = f.orig && f.fix;
      return '<div class="cfx-item">'
        + (hasPair
            ? '<div class="cfx-orig">' + escapeHtml(f.orig) + '</div>'
              + '<div class="cfx-arrow">改成</div>'
              + '<div class="cfx-fix">' + escapeHtml(f.fix) + '</div>'
            : '<div class="cfx-raw">' + escapeHtml(f.raw) + '</div>')
        + '</div>';
    }).join('');
  }
  function openRoundFixes(){
    renderRoundFixes();
    var p = $('coachFixPop');
    if(p) p.hidden = false;
  }
  function closeRoundFixes(){
    var p = $('coachFixPop');
    if(p) p.hidden = true;
    /* Closing means "continue chatting": don't touch thread, don't clear state, the conversation continues as-is */
  }

  /* ============ 10/3 Version A: persistent context bar (pure addition, no changes to existing function bodies) ============ */
  var CTX_MAX_MEM = 5;          // Max number of memories the right column lists; the rest are directed to the modal
  var CTX_TURN_FULL = 6;        // 6 rounds counts as a full round of practice (progress bar 100%)
  var ctxTimer = null, ctxT0 = 0;

  function ctxFmtDur(sec){
    var m = Math.floor(sec / 60), r = sec % 60;
    return m + '′' + (r < 10 ? '0' : '') + r + '″';
  }
  function ctxTurns(){
    try{
      return (st && st.thread ? st.thread : []).filter(function(x){ return x && x.role === 'user'; }).length;
    }catch(e){ return 0; }
  }
  function renderCtxMem(){
    var ul = $('coachCtxMem'); if(!ul) return;
    var a = memList();
    if(!a.length){
      ul.innerHTML = '<li class="coach-ctx-empty">还没记住什么 · 多聊几轮就会出现在这里</li>';
    }else{
      /* Version B: in the persistent panel you should see at a glance "what it remembered", so show it in full (no longer truncated to 30 chars),
         the dot is produced by CSS ::before, no extra element concatenated. */
      ul.innerHTML = a.slice(-CTX_MAX_MEM).reverse().map(function(x){
        var t = String((x && x.text) || '');
        return '<li>' + escapeHtml(t.length > 40 ? t.slice(0, 40) + '…' : t) + '</li>';
      }).join('');
    }
    var n2 = $('coachMemN2'); if(n2) n2.textContent = String(a.length);
    var n1 = $('coachMemN');
    if(n1) n1.textContent = String(a.length);
  }
  function renderCtx(){
    if(!$('coachCtxBar')) return;
    var n = ctxTurns();
    var pct = Math.min(100, Math.round(n / CTX_TURN_FULL * 100));
    var bar = $('coachCtxBar');
    bar.style.width = pct + '%';
    var wrap = $('coachCtxBarWrap');
    if(wrap) wrap.setAttribute('aria-valuenow', String(pct));
    var tn = $('coachCtxTurn'); if(tn) tn.textContent = String(n);
    var tt = $('coachCtxTime');
    if(tt) tt.textContent = ctxFmtDur(ctxT0 ? Math.floor((Date.now() - ctxT0) / 1000) : 0);
    renderCtxMem();
  }
  function ctxStart(){
    if(ctxTimer) return;
    ctxT0 = Date.now();
    ctxTimer = setInterval(renderCtx, 1000);
  }
  function ctxTouch(){ ctxStart(); renderCtx(); }
  /* Collapsed state: reuse the site's existing DATA.settings.coachCtxCollapsed + hubSave(), the same cloud-sync mechanism as sidebar collapse.
     10/3 22:06: collapsed-state CSS changed from a "40px white strip" to display:none (she thought that white strip looked odd),
     the entry point moved to the top bar #coachMemBtn — its text and aria-expanded flip with the state. */
  /* 10/4 (she approved): on mobile the coach station is collapsed by default (appears when tapped); desktop stays as before (expanded by default).
     The two don't interfere — narrow-screen open/close is recorded only in this in-memory flag, **not written back to DATA**,
     otherwise "collapsed on mobile" would also collapse the desktop right column (the same persisted switch). */
  /* 10/4 16:10 redesign: the coach station changed from a "persistent right column" to a **right-side drawer** (her words: "this local coach thing,
     put it on the right. Eh.").
     ⚠️ The width split was removed entirely — the previous two-track system of "narrow screen uses an in-memory flag, wide screen writes DATA.settings.coachCtxCollapsed"
        existed to handle "collapsed by default on mobile / persistent by default on desktop";
        after the redesign **both narrow and wide screens are collapsed by default** (drawer state), and open/close writes only the same persisted switch,
        consistent across devices, with no more crosstalk like "collapsing on mobile also collapses desktop".
        The DATA field stays coachCtxCollapsed (already registered in SYNC_SETTINGS_FIELDS, seasonal cloud sync unchanged). */
  function ctxApplyState(){
    var col = !!DATA.settings.coachCtxCollapsed;
    var aside = $('coachCtx'); if(!aside) return;
    aside.classList.toggle('coach-ctx-mini', col);
    // Drawer open: add coach-ctx-open to slide it in (no overlay since late on 10/20, see notes at the build site)
    aside.classList.toggle('coach-ctx-open', !col);
    var card = $('coachCard');
    if(card) card.classList.toggle('ctx-open', !col);
    var btn = $('coachCtxToggle');
    if(btn){
      btn.setAttribute('aria-expanded', col ? 'false' : 'true');
      btn.textContent = '收起';
    }
    /* Text fixed as "This Round's Coach Station" (approved by her at 13:20): the mismatch between the name and "coach station", along with inconsistent behavior,
       was fixed in the 10/3 batch; keeping it here. */
    var top = $('coachMemBtn');
    if(top){
      top.setAttribute('aria-expanded', col ? 'false' : 'true');
      var label = top.querySelector('.coach-mem-label');
      if(label) label.textContent = '本轮控制台';
      var caret = top.querySelector('.coach-mem-caret');
      if(caret) caret.textContent = col ? '›' : '‹';
    }
    layoutCoach();
  }
  function ctxToggle(){
    DATA.settings.coachCtxCollapsed = !DATA.settings.coachCtxCollapsed;
    hubSave();
    ctxApplyState();
  }
  function initCtx(){
    if(!$('coachCtx')) return;
    ctxApplyState();
    renderCtx();
    var btn = $('coachCtxToggle');
    if(btn) btn.addEventListener('click', ctxToggle);
    /* 10/4 (approved by her at 13:20): top-bar buttons unified = coach station toggle, same behavior on narrow and wide screens.
       Previously ≤860 meant "open the long-term memory modal" (the 10/3 22:06 split), which didn't match the name "This Round's Coach Station".
       ⚠️ The long-term memory entry isn't lost: "All memories ›" inside the panel is still openMem (#coachCtxMore);
          the narrow-screen coach station itself can now expand (CSS change see speaking.html ≤860 block). */
    function topBtnOn(){ ctxToggle(); }
    var top = $('coachMemBtn');
    if(top) top.addEventListener('click', topBtnOn);
    var more = $('coachCtxMore');
    if(more) more.addEventListener('click', openMem);
    /* 10/4 16:10 drawer change: press Esc to collapse the coach station (a floating layer must have a keyboard close path).
       🔴 Late on 10/20: the "click the overlay to collapse" path was deleted — the overlay itself was removed (she reported "the whole card dims").
           Now closing = the "Collapse" button in the panel or Esc; while the panel is open the chat area remains **fully usable**. */
    document.addEventListener('keydown', function(e){
      if(e.key !== 'Escape') return;
      if(DATA.settings.coachCtxCollapsed) return;
      DATA.settings.coachCtxCollapsed = true; hubSave(); ctxApplyState();
    });
    window.addEventListener('resize', layoutCoach);
  }

  /* Coach avatar picker (moved from settings at 10/3 22:55): click the bubble avatar → av-picker modal to change the coach (cartoon).
     🔴 Angrily fixed by her on the evening of 10/20: it used to be the "examiner picker" (initExamAv, mixing real photos and cartoons in one field),
     now coach and examiner are separate → renamed initCoachAv, uses avOpen('coach') + avCoachSrc().
     ⚠️ speaking.html now includes av-picker.js (must come before coach.js), otherwise avOpen doesn't exist and
     clicking the avatar does nothing. src sync uses "short polling + clear as soon as it finishes": av-picker only updates its own img after selection
     (syncAccountCard only handles the settings page), so this page has to wait for it to push the new image over. */
  function initCoachAv(){
    /* 10/4 (approved by her at 13:20): entry point moved from the top bar to the bubble avatar (#coachExamAvBtn / #coachExamAvImg retired).
       Bubbles are rendered dynamically and several can exist at once — so:
       · persona sync uses a selector to refresh **all** bubble avatars, no longer grabbing one fixed id;
       · clicks still use document event delegation (bubbles get re-rendered, binding directly to nodes is guaranteed to break). */
    function examImgs(){
      return document.querySelectorAll('#coachView [data-exam-av] img');
    }
    function sync(){
      if(typeof window.avCoachSrc !== 'function') return;
      var want = window.avCoachSrc();
      examImgs().forEach(function(im){
        if(im.getAttribute('src') !== want) im.setAttribute('src', want);
      });
    }
    /* 10/4 10:20 hardening (she reported at 01:44 "the coach/examiner avatar modal pops up, but clicking Done and ✕ does nothing")
       — the nodes are inserted dynamically by build(); on a weak network or CF Pages' .html→/ redirect they get discarded and rebuilt.
       — Bind once more with [event delegation on document]: it still works when nodes are replaced. */
    if(!window.__coachAvDelegated){
      window.__coachAvDelegated = true;
      document.addEventListener('click', function(e){
        var t = e.target;
        if(!t || !t.closest) return;
        if(t.closest('[data-exam-av]')){
          if(typeof window.avOpen === 'function'){ window.avOpen('coach'); }
          else { toast('头像选择器还在加载，稍等一下'); }
        }
      }, true);
    }
    sync();
    /* 10/3 22:55: after switching examiners the avatar must refresh immediately. Previously we used polling that "stopped when the modal closed" —
       clicking "Done" closed the modal immediately → polling stopped before DATA was persisted → src never updated (probes caught this).
       Changed to: keep syncing while the modal is open (covering the moment the user clicks a choice), then run 1.2s more after it closes to finish up,
       and stop at an 8s ceiling to prevent timer leaks.
       ⚠️ 10/4: the criterion originally read the top-bar button's aria-expanded; that button is retired → read #avatarCard's hidden instead. */
    var iv = setInterval(function(){
      sync();
      var cardEl = document.getElementById('avatarCard');
      if(cardEl && cardEl.hidden){
        clearInterval(iv);
        setTimeout(function(){ clearInterval(iv); }, 0);
      }
    }, 300);
    setTimeout(function(){ clearInterval(iv); }, 8000);
    /* One more refresh as a fallback (after the modal closes DATA has been persisted; syncing directly now is most reliable) */
    var card = document.getElementById('avatarCard');
    if(card) card.addEventListener('click', function(e){
      if(e.target && e.target.closest && e.target.closest('.av-opt')) setTimeout(sync, 60);
    });
  }

  /* 10/3 22:06: constrain #coachView to "viewport − measured top-bar height − input bar − clearance",
     making #coachScroll the real scroll container (a static CSS fallback is already written; here it's corrected with measured values,
     because top-bar height varies with viewport/font/zoom and hard-coding it would slide to the bottom again in some windows).
     — Only calculate while coaching is visible, to avoid hidden-state getBoundingClientRect being all 0. */
  function layoutCoach(){
    var view = $('coachView');
    if(!view || view.hidden || !view.offsetParent) return;
    /* 🔴 10/5 23:25 Fixed "card floats in the upper middle with a big empty gap below" (she reported at 22:55 "too much space underneath")
       — The old algorithm treated the **container's own top offset** as 0: it used only `innerHeight - padT - padB - topH - barH - gap`,
         where `padT` was main.container's paddingTop (measured 40px),
         but #coachView's actual top is 96px (top-nav 56 + padding 40) —
         the ~56px difference became the empty gap under the card (probe measured card.bottom=807 / vh=900 → 93px empty below).
       — Correct approach: **compute from the card's own measured top**, don't guess the top-bar height or a gap constant:
          h = innerHeight - measured top of view - bottom reserve (dock height, 0 on desktop).
          This way any viewport change (zoom/window resize/soft-nav reflow) stays aligned, with no magic numbers to maintain.
       — ⚠️ Keep the min 320 fallback: in an extremely short window don't squash the card into a thin strip. */
    var vr = view.getBoundingClientRect();
    var vTop = Math.round(vr.top);
    /* Bottom reserve: on mobile the full-width dock covers the bottom of the viewport, we must leave room for it; on desktop dockH=0, no reserve.
       Dock height is taken from measurement (including safe-area), not hard-coded to 56. */
    var dock = document.getElementById('hubDock') || document.querySelector('.hub-dock,#hubDock');
    var dockH = 0;
    if(dock){ var dr = dock.getBoundingClientRect(); if(dr.height > 0) dockH = Math.round(dr.height); }
    var h = window.innerHeight - vTop - dockH - 2;   /* 2 = 1px border on each side of the card, top and bottom */
    if(h < 320) h = 320;
    view.style.height = h + 'px';
    /* 10/4 16:10 redesign: the height limit moved to the inner #coachCard (the card is the only scroll container).
       Here we write the available height **after subtracting the card's own borders** onto the card,
       otherwise #coachScroll would be stretched beyond the card → the bottom input bar would be pushed out of view (the 10/3 "can't scroll to bottom" class of bug recurring).
       Card width is controlled by CSS max-width; width is not written here. */
    var card = $('coachCard');
    if(card){
      var ch = h - 2;   /* 1px border on top and bottom each */
      card.style.maxHeight = (ch > 320 ? ch : 320) + 'px';
    }
  }

  /* ============ Skeleton build (lazy: built only the first time the coaching tab is opened, once per page lifecycle) ============ */
  function build(){
    var view = $('coachView');
    if(!view) return;
    /* 10/3 B→A redesign: #coachWrap changed from "single centered column" to a "three-column flex container".
       Chat column #coachCol on the left (fluid), context bar #coachCtx on the right (collapsible).
       Memory modal #coachMemPop moved out of #coachWrap — to avoid the three-column overflow/flex affecting its positioning. */
    /* 10/3 Version B "dual-column workbench" redesign: the right column changed from a 40px narrow strip to a **persistent real 274px panel** —
       context (mode/goal/round/duration) became 2×2 metric cards, "things it remembers" listed directly in the panel and always visible,
       with a persistent hint at the bottom (say "don't correct grammar" to turn correction off) — this feature previously had zero discoverability.
       All ids reused (coach.js dynamically binds 14 ids; changing ids breaks functionality outright),
       memory modal #coachMemPop still moved out of #coachWrap — to avoid the three-column flex/overflow affecting its positioning. */
    /* 10/4 16:10 overall redesign (approved by her at 16:00): wrap everything in a #coachCard white card shell — WeChat chat window structure.
       · light grey background inside the card + white bubbles (same look and feel as WeChat)
       · top bar / chat area / input bar all collected inside the card; the card itself is the only scroll container
       · #coachCtx changed to a **right-side drawer** (absolutely positioned floating layer), no longer a persistent 274px column
       Not a single id changed, only one structural wrapper added — all of coach.js's dynamic bindings are unaffected. */
    view.innerHTML =
      '<div id="coachCard">'
      /* 🔴 Late on 10/20 deleted the drawer overlay (she reported "the whole card dims when I open the console"):
         the original design was a modal pattern of "drawer + translucent overlay" — the overlay covered the entire card (rgba .28 + intercepting clicks),
         so opening the coach station dimmed the whole chat area and you couldn't type or click bubbles.
         But real sidebars (WeChat PC "Conversation Details", Notion side peek) are **push-style**, not modal:
         content makes room, doesn't dim, doesn't block interaction. This page's content already makes room via ctx-open's padding,
         so the overlay was purely redundant → removed wholesale. Two close paths retained: the "Collapse" button in the panel, and Esc. */
      + '<div id="coachWrap">'
      + '<div id="coachCol">'
      +   '<div id="coachTop">'
      +     '<div class="coach-who">'
      /* 10/4 (she approved): top-bar avatar deleted — avatars are all placed to the left of bubbles (see AV_AI's data-exam-av).
         Only the two lines of nickname text remain in the top bar; the examiner-switch entry moved along with it to the bubble avatar, no functionality lost. */
      +       '<span class="coach-who-tx"><b>AI 口语教练</b><span>自由对话 · 当季题库话题</span></span>'
      +     '</div>'
      /* 10/3 22:55: avatar modal container (examiner picker). The settings page has a same-named container; this is the coaching page's own. */
      +     '<div id="avatarCard" hidden></div>'
      /* 10/4 (approved by her at 13:20): this button is permanently named "This Round's Coach Station"; one tap expands the station, another collapses it.
         Previously on narrow screens it "opened the memory modal" and only on wide screens toggled the right column — behavior varied by screen; she explicitly wanted it unified as a panel toggle.
         Remove aria-haspopup (it is now an expand/collapse button, not a modal entry).
         #coachMemN retained as a hidden counter (updateMemBtn / renderCtx write it, probes assert on it; deleting it would fail silently). */
      +     '<button id="coachMemBtn" type="button" class="coach-mem-btn"'
      +       ' aria-controls="coachCtx" aria-expanded="false"><span class="coach-mem-label">本轮控制台</span> <span class="coach-mem-caret" aria-hidden="true">›</span></button>'
      +     '<span id="coachMemN" hidden>0</span>'
      +   '</div>'
      +   '<div id="coachScroll" aria-live="polite"></div>'
      +   '<div id="coachBar"><div id="coachBarInner">'
      +     '<div class="coach-cbox"><textarea id="coachInput" rows="1" maxlength="2000" placeholder="说英语，或直接下指令"></textarea></div>'
      +     '<button id="coachSend" type="button">发送</button>'
      +   '</div></div>'
      + '</div>'
      /* Right column changed to a drawer (10/4 16:10): still outside #coachScroll (inside scroll is the dynamically appended chat stream),
         but no longer a persistent placeholder column — CSS positions it as a floating layer to the right of the card, and the chat column fills the card width. */
      + '<aside id="coachCtx" class="coach-ctx" aria-label="本轮控制台">'
      +   '<div class="coach-ctx-head">'
      +     '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20h-20"/></svg>'
      +     '<b>本轮控制台</b>'
      +     '<button type="button" id="coachCtxToggle" class="coach-ctx-toggle" aria-expanded="true" aria-controls="coachCtxBody" title="收起/展开上下文">收起</button>'
      +   '</div>'
      +   '<div id="coachCtxBody" class="coach-ctx-body">'
      +     '<div class="coach-ctx-blk-t">本轮</div>'
      +     '<div class="coach-ctx-metrics">'
      +       '<div class="coach-ctx-m hl"><span>已练轮次</span><b id="coachCtxTurn">0</b></div>'
      +       '<div class="coach-ctx-m hl"><span>时长</span><b id="coachCtxTime">0′00″</b></div>'
      +       '<div class="coach-ctx-m"><span>模式</span><b id="coachCtxMode">自由对话</b></div>'
      +       '<div class="coach-ctx-m"><span>目标</span><b id="coachCtxGoal">6.0 · 口语 5.5</b></div>'
      +     '</div>'
      +     '<div class="coach-ctx-bar" id="coachCtxBarWrap" role="progressbar" aria-label="本轮进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i id="coachCtxBar"></i></div>'
      +     '<div class="coach-ctx-blk-t">它记住的事 · <span id="coachMemN2">0</span></div>'
      +     '<ul class="coach-ctx-mem" id="coachCtxMem"><li class="coach-ctx-empty">还没记住什么 · 多聊几轮就会出现在这里</li></ul>'
      +     '<button type="button" id="coachCtxMore" class="coach-ctx-more">全部记忆 →</button>'
      +   '</div>'
      /* Roadmap 3 · 3c (approved by her 10/12): add an explicit "End this round, review mistakes" button at the bottom of the coach drawer.
         Interaction basis (her iron rule "first research how mature sites do it" + two independent WebSearch sources):
         ① Liulishuo IELTS (doyo.cn/downkuai): after a mock exam click "Get Report" → report page — explicit action → immediate summary
            is the mainstream standard flow for mock-exam products;
         ② Cambly real-tutor lessons (happyenglishuk.com): agreed duration ends → teacher gives feedback summary —
            the end of free conversation = a deliberate user action.
         BandUp/Keli/IELTSpeaking are fixed-flow mock-exam products (automatic reports) and differ from coach's free-conversation form, so we're not copying them.
         Constraint: show once within the session, **do not write DATA, do not cloud-sync** (cross-session persistence is a separate project, strictly out of scope for this batch). */
      +     '<button type="button" id="coachFinishBtn" class="coach-finish-btn">结束本轮，看错题</button>'
      +   '<div class="coach-ctx-hint"><b>说「别纠语法」</b>可在本轮关掉纠错，说「继续纠」恢复。</div>'
      + '</aside>'
      + '<div id="coachMemPop" hidden>'
      +   '<div class="cmp-mask"></div>'
      +   '<div class="cmp-card" role="dialog" aria-modal="true" aria-label="陪练长期记忆">'
      +     '<div class="cmp-head"><b>它记住你的事</b><button id="cmpClose" type="button" aria-label="关闭">✕</button></div>'
      +     '<ul id="cmpList"></ul>'
      +     '<button id="cmpClear" type="button">全部忘记</button>'
      +   '</div>'
      + '</div>'
       /* Roadmap 3 · 3c (10/12): "This Round's Mistakes" read-only panel — a floating layer at the same level as the memory modal,
          mounted outside #coachWrap (to avoid three-column flex/overflow affecting positioning, same treatment as coachMemPop),
          contents computed on the fly by renderRoundFixes() (no DATA writes, no cloud sync). */
       + '<div id="coachFixPop" hidden>'
       +   '<div class="cfx-mask"></div>'
       +   '<div class="cfx-card" role="dialog" aria-modal="true" aria-label="本轮错题">'
       +     '<div class="cfx-head"><b>本轮错题</b><button data-cfx-back type="button" aria-label="关闭">✕</button></div>'
       +     '<div class="cfx-list" id="coachFixList"></div>'
       +     '<button class="cfx-back" data-cfx-back type="button">继续聊</button>'
       +   '</div>'
       + '</div>'
    $('coachSend').addEventListener('click', function(){ sendText(); });
    /* Roadmap 3 · 3c: bind the "End this round, review mistakes" button + the panel's continue-chat/overlay-close */
    var finBtn = $('coachFinishBtn');
    if(finBtn) finBtn.addEventListener('click', openRoundFixes);
    var fixPop = $('coachFixPop');
    if(fixPop){
      var fm = fixPop.querySelector('.cfx-mask');
      if(fm) fm.addEventListener('click', closeRoundFixes);
      /* 🔴 querySelector only grabs the first [data-cfx-back] (the ✕ in the header) — the bottom "Continue chatting"
         has the same attribute and would be missed → clicking it does nothing (a silent failure, her least favorite kind).
         Must use querySelectorAll to bind all of them (hit for real in 10/12 3c, probes caught it on the spot). */
      fixPop.querySelectorAll('[data-cfx-back]').forEach(function(b){
        b.addEventListener('click', closeRoundFixes);
      });
    }
    /* 10/4 16:10: after drawerization, **collapsed by default on first screen** (she was explicitly unhappy with the persistent right column at 16:00).
       One-time migration: use `settings._ctxDrawerV1` as a marker, and only the **first time** this page is seen
       unconditionally set `coachCtxCollapsed` to true (in old data it's false = the old persistent state).
       🔴 Both pitfalls were hit:
         1) writing the condition as `=== undefined || === false` meant a user's deliberate expansion to false got reset to collapsed,
            producing "open it, refresh, closed again" (confirmed by probes) → so a **separate marker field** is required, not a value check;
         2) no marker → reset on every refresh, the user could never keep it expanded.
       Respect the marker: migrate only once when the marker is absent, afterwards follow the user's choice entirely.
       ⚠️ These two fields **deliberately are not registered in SYNC_SETTINGS_FIELDS** — drawer open/close is a **device-local UI preference**
       (same reasoning as the 10/3 sidebar collapse); cross-device syncing would make "expanded on mobile, so also expanded on desktop" meaningless.
       Under the whitelist scheme, unregistered fields automatically stay out of merges — exactly the semantics wanted here. */
    if(!DATA.settings._ctxDrawerV1){
      DATA.settings.coachCtxCollapsed = true;
      DATA.settings._ctxDrawerV1 = 1;
      try{ hubSave(); }catch(_){}
    }
    initCtx();           // 10/3 Version A: initialize the context bar (collapsed state + first render + events)
    initCoachAv();       // 10/3 22:55: coach avatar picker (she approved moving it from settings; separate from the examiner since the evening of 10/20)
    var ta = $('coachInput');
    /* 10/4 09:45: remember that the user actively touched the input box — only then may build()/setBusy auto-focus back into it */
    ta.addEventListener('focus', function(){ st.userTouched = true; });
    ta.addEventListener('keydown', function(e){
      if(e.key === 'Enter' && !e.shiftKey && !e.isComposing){
        e.preventDefault();
        sendText();
      }
    });
    ta.addEventListener('input', function(){
      ta.style.height = 'auto';
      ta.style.height = Math.min(ta.scrollHeight, 96) + 'px';
    });

    /* chips event delegation (CHIPS-1: chips moved above the input bar, no longer inside #coachScroll →
       the delegation host changed to #coachView, the outermost container, which receives them whether or not they're in scroll) */
    $('coachView').addEventListener('click', function(e){
      var b = e.target.closest ? e.target.closest('#coachChips button[data-chip]') : null;
      if(b) onChip(b.getAttribute('data-chip'));
    });

    /* 10/3 22:06: deleted $('coachMemBtn').addEventListener('click', openMem) here —
       the top-bar button is now taken over by initCtx()'s topBtnOn (desktop = toggle right column / ≤860 = open memory modal).
       Binding in both places means one click both collapses the right column and opens the memory modal (captured in a probe screenshot). */
    $('cmpClose').addEventListener('click', closeMem);
    document.querySelector('#coachMemPop .cmp-mask').addEventListener('click', closeMem);
    $('cmpClear').addEventListener('click', function(){
      if(memList().length && confirm('确定让陪练把记住的关于你的事全部忘掉吗？')) clearMem();
    });

    /* Mobile keyboard popping up: visualViewport lifts the bottom bar (verified wording from v1, preserved verbatim) */
    if(window.visualViewport){
      var adj = function(){
        var bar = $('coachBar');
        if(!bar) return;
        var vv = window.visualViewport;
        var off = Math.max(0, window.innerHeight - vv.height - (vv.offsetTop || 0));
        var dockH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dock-h')) || 0;
        var v = off > dockH ? off : (off > 0 ? dockH : 0);
        bar.style.bottom = v ? v + 'px' : '';
      };
      window.visualViewport.addEventListener('resize', adj);
      window.visualViewport.addEventListener('scroll', adj);
    }

    st.built = true;
    updateMemBtn();



    /* 10/3 22:06: defer first-screen layout correction to the next frame — when initCtx() calls layoutCoach,
       this round's greeting bubble/chips aren't in the DOM yet, so the height is miscalculated (it computes a too-small value and cuts off content). */
    requestAnimationFrame(function(){ layoutCoach(); scrollBottom(); });

    /* First entry to coaching: local greeting + chips (no AI call)
       🔴 10/5 16:10 fixed "examiner disappears after navigating away and back" (the third issue she reported):
         st is the **window.__coachState global singleton**; coming back to the page keeps greeted=true →
         insertion skipped here; but soft navigation has cleared and rebuilt #coachScroll's DOM →
         **state says "greeted", DOM has no such bubble** = the examiner vanishes into thin air.
         Fix: **treat the DOM as the source of truth**, insert only when "not in the thread AND not in the DOM".
         If either exists, don't insert again (avoid two greetings in one conversation). */
    var scrollHasContent = false;
    try{ var sc=$('coachScroll'); scrollHasContent = !!(sc && sc.children.length > 0); }catch(_){}
    var threadHasGreet = false;
    try{ threadHasGreet = st.thread.some(function(m){ return m && m.role === 'assistant' && m.text === GREETING; }); }catch(_){}
    if(!st.greeted || (!scrollHasContent && !threadHasGreet)){
      st.greeted = true;
      appendHtml(assistantHtml(GREETING));
      st.thread.push({ role: 'assistant', text: GREETING });
      mountChips();   /* CHIPS-1: mounted above the input bar, not in the message stream */
    }
    scrollBottom();
    /* 10/4 09:45 fixed "entering coaching on mobile auto-raises the keyboard" (she reported at 01:44 "every time I tap coaching it forcibly brings up that input method")
       — The root cause was precisely this line's **unconditional focus()**: build() runs when switching tabs, before the user has tapped anything,
          focus is stolen into the input box → the keyboard pops up immediately on mobile.
       — Fix: only focus after "the user has actively tapped the page/input box" (st.userTouched is set by the input box's focus event);
          on first entry don't steal focus, the keyboard waits until they actually want to type.
       10/13 addition: focus() by default scrolls the element into view — when soft-navigating in from another page,
       main.container's scrollTop was pushed from 0 to 2942 (measured), so the user saw the middle of the page with the question card cut in half.
       Add preventScroll:true: give focus as usual, but don't let it scroll the page (page scrolling is scrollBottom's job). */
    if(st.userTouched){ try{ ta.focus({ preventScroll:true }); }catch(_){ try{ ta.focus(); }catch(_2){} } }
    else { try{ ta.blur(); }catch(_){} }
  }

  /* All three PRACTICE entries in speaking.js call this uniformly: first time build the skeleton, afterwards just preserve state */
  window.__coachShow = function(){
    if(!st.built || !$('coachWrap')) build();
    /* 10/3 22:06: after soft-navigation switches to the coaching tab, height limits must be recalculated — while #coachView is hidden
       getBoundingClientRect is all 0, so the height computed in build() doesn't match the real layout once displayed. */
    else { layoutCoach(); scrollBottom(); }
  };
  /* 10/3 22:06: attach scrollBottom to window so verification probes take the real bottom-sticking path
     (after the interval auto-scroll rework, probes can no longer simulate it via window.scrollTo). */
  window.__coachScrollBottom = scrollBottom;
})();
