/* 词书页验收（12-14 适配当前卡片网格）：#wbBookGrid 的 .wn-book 书卡
   跑法：NODE_PATH=... node tests/_with_server.cjs tests/_probe_wbdeck_1023.cjs 9908
   判据：① 书卡在页、条数对、可点 ② 当前书标唯一 ③ 点卡能切当前书
        ④ 375/390 单列不溢出、卡高 ≥44 ⑤ 深色下标题与卡底对比 ≥4.5 */
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:9908';
const EXE = process.env.PW_EXECUTABLE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  RED ' + name + (extra ? '  ' + extra : '')); }
};
const asleep = ms => new Promise(r => setTimeout(r, ms));

function lum(rgb) {
  const m = String(rgb).match(/[\d.]+/g);
  if (!m) return null;
  const [r, g, b] = m.slice(0, 3).map(v => {
    const s = Number(v) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const la = lum(a), lb = lum(b);
  if (la == null || lb == null) return 0;
  const hi = Math.max(la, lb), lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

async function openBooks(page) {
  await page.addInitScript(() => {
    const t = new Date();
    const k = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
    const ws = [];
    for (let i = 0; i < 9; i++) ws.push({ id: 'w' + i, en: 'word' + i, cn: '释义' + i, level: 1,
      cleared: i === 0, nextReview: k, ts: Date.now() });
    try { localStorage.setItem('ielts_study_hub_v1', JSON.stringify({ words: ws, settings: {}, sessions: [] })); } catch (e) {}
  });
  await page.goto(BASE + '/practice.html#wb=books', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const grid = document.getElementById('wbBookGrid');
    return !!grid && !grid.closest('[data-wb-pane]').hidden && grid.querySelectorAll('.wn-book:not(.add)').length >= 3;
  }, null, { timeout: 20000 }).catch(() => {});
  await asleep(700);
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, args: ['--proxy-server=direct://', '--proxy-bypass-list=*'] });

  // ========== A. 桌面 1440 ==========
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await openBooks(page);
    console.log('\n===== A 桌面 1440 =====');
    const r = await page.evaluate(() => {
      const grid = document.getElementById('wbBookGrid');
      const cards = [...(grid ? grid.querySelectorAll('.wn-book:not(.add)') : [])];
      const box = el => { const k = el.getBoundingClientRect(); return { w: Math.round(k.width), h: Math.round(k.height) }; };
      return {
        cards: cards.map(x => ({ id: x.getAttribute('data-wb-book'), cur: x.classList.contains('cur'),
          t: (x.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 32),
          num: ((x.querySelector('.wn-book-num') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
          ...box(x) })),
        add: !!grid && !!grid.querySelector('.wn-book.add'),
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth
      };
    });
    ok('①1 书卡在页且有 3 本以上', r.cards.length >= 3, r.cards.length + ' 本');
    ok('①2 书卡都有宽度和可点高度（≥44）', r.cards.every(x => x.w > 120 && x.h >= 44),
      r.cards.map(x => x.w + '×' + x.h).slice(0, 4).join(' | '));
    ok('①3 有且仅有一本是当前书（.cur）', r.cards.filter(x => x.cur).length === 1, r.cards.filter(x => x.cur).map(x => x.t).join(''));
    ok('②1 每张书卡都显示词数', r.cards.every(x => /\d/.test(x.num) && !/^0 词/.test(x.num)),
      r.cards.map(x => x.num).slice(0, 3).join(' | '));
    ok('②2 有「导入我的词书」入口', r.add);
    ok('③1 桌面无横向溢出', r.scrollW <= r.clientW + 1, r.scrollW + ' / ' + r.clientW);

    const before = r.cards.find(x => x.cur);
    const clicked = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('#wbBookGrid .wn-book:not(.add)')];
      const target = cards.find(x => !x.classList.contains('cur'));
      if (!target) return null;
      const id = target.getAttribute('data-wb-book');
      target.click();
      return id;
    });
    await asleep(600);
    const after = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('#wbBookGrid .wn-book:not(.add)')];
      const cur = cards.filter(x => x.classList.contains('cur'));
      return { curCount: cur.length, curId: cur[0] ? cur[0].getAttribute('data-wb-book') : '' };
    });
    ok('③2 点另一本书 → 当前书切换且仍唯一', !!clicked && after.curCount === 1 && after.curId === clicked,
      (before ? before.id : '') + ' → ' + after.curId);
    ok('③3 无页面报错', errs.length === 0, errs.slice(0, 2).join(' | '));
    await page.close();
  }

  // ========== B. 手机 375 / 390 ==========
  for (const vw of [375, 390]) {
    const page = await browser.newPage({ viewport: { width: vw, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await openBooks(page);
    console.log('\n===== B 手机 ' + vw + ' =====');
    const r = await page.evaluate(() => {
      const grid = document.getElementById('wbBookGrid');
      const cards = [...(grid ? grid.querySelectorAll('.wn-book') : [])].map(x => {
        const k = x.getBoundingClientRect();
        return { w: Math.round(k.width), h: Math.round(k.height), left: Math.round(k.left), right: Math.round(k.right) };
      });
      const cols = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0;
      return { cards, cols, scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth };
    });
    ok(vw + ' 书卡单列', r.cols === 1, r.cols + ' 列');
    ok(vw + ' 书卡占满宽度且不出视口', r.cards.length > 0 && r.cards.every(x => x.w > vw * 0.7 && x.left >= 0 && x.right <= vw + 1),
      r.cards.length ? r.cards[0].w + 'px 首行' : '无书卡');
    ok(vw + ' 书卡高度 ≥44（可点）', r.cards.length > 0 && r.cards.every(x => x.h >= 44), r.cards.length ? r.cards[0].h + 'px' : '');
    ok(vw + ' 无横向溢出', r.scrollW <= r.clientW + 1, r.scrollW + ' / ' + r.clientW);
    ok(vw + ' 无页面报错', errs.length === 0, errs.slice(0, 2).join(' | '));
    await page.close();
  }

  // ========== C. 深色 ==========
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    await openBooks(page);
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'dark');
      if (window.applyTheme) { try { applyTheme('dark'); } catch (e) {} }
      try { localStorage.setItem('hub_theme', 'dark'); } catch (e) {}
    });
    await asleep(500);
    console.log('\n===== C 深色 =====');
    const r = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('#wbBookGrid .wn-book:not(.add)')];
      return cards.map(card => {
        const h3 = card.querySelector('h3');
        const bg = getComputedStyle(card).backgroundColor;
        return { name: h3 ? h3.textContent.trim() : '', bg, color: h3 ? getComputedStyle(h3).color : '' };
      });
    });
    const bad = r.filter(x => contrast(x.bg, x.color) < 4.5);
    ok('C1 深色下书卡标题与卡底对比 ≥4.5', r.length > 0 && bad.length === 0,
      r.length ? (r[0].bg + ' / ' + r[0].color + ' = ' + contrast(r[0].bg, r[0].color).toFixed(2) + ':1') : 'no card');
    ok('C2 深色下书卡书名照常显示', r.length > 0 && r.every(x => !!x.name), r.slice(0, 2).map(x => x.name).join(' | '));
    await page.close();
  }

  await browser.close();
  console.log('\n===== 共 ' + (pass + fail) + ' 项：' + pass + ' 过 / ' + fail + ' 红 =====');
  process.exit(fail ? 1 : 0);
})();
