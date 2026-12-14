/* 词书数据验收（12-14 适配当前卡片网格）：我的词库卡片的词数与掌握率对得上种子数据
   跑法：NODE_PATH=... node tests/_with_server.cjs tests/_probe_wbview_1023.cjs 9910
   判据：① 词数 = 种子 12 ② 已掌握 = 3/12 = 25% ③ 进度条宽度 = 25%（±2%）
        ④ 换一本书数字跟着换 ⑤ 375/390 不溢出 */
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:9910';
const EXE = process.env.PW_EXECUTABLE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok  ' + n + (x ? '  ' + x : '')); } else { fail++; console.log('  RED ' + n + (x ? '  ' + x : '')); } };
const asleep = ms => new Promise(r => setTimeout(r, ms));

const SEED_N = 12;
function seedWords(page) {
  return page.addInitScript((n) => {
    const t = new Date();
    const k = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
    const ws = [];
    for (let i = 0; i < n; i++) {
      ws.push({ id: 'w' + i, en: 'word' + i, cn: '释义' + i, level: i < 3 ? 5 : 1,
        cleared: i < 3,
        nextReview: i % 4 === 0 ? '2026-01-01' : k, ts: Date.now() });
    }
    try { localStorage.setItem('ielts_study_hub_v1', JSON.stringify({ words: ws, settings: {}, sessions: [] })); } catch (e) {}
  }, SEED_N);
}

async function openBooks(page) {
  await page.goto(BASE + '/practice.html#wb=books', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const grid = document.getElementById('wbBookGrid');
    return !!grid && !grid.closest('[data-wb-pane]').hidden && !!grid.querySelector('.wn-book[data-wb-book="custom"]');
  }, null, { timeout: 20000 }).catch(() => {});
  await asleep(700);
}

function readCustom() {
  const card = document.querySelector('#wbBookGrid .wn-book[data-wb-book="custom"]');
  if (!card) return null;
  const num = (card.querySelector('.wn-book-num') || {}).textContent || '';
  const bar = card.querySelector('.wn-book-bar');
  const fill = bar ? bar.querySelector('i') : null;
  const b = bar ? bar.getBoundingClientRect().width : 0;
  const f = fill ? fill.getBoundingClientRect().width : 0;
  return {
    name: (card.querySelector('h3') || {}).textContent || '',
    num: num.replace(/\s+/g, ' ').trim(),
    total: Number((num.match(/([\d,]+)\s*词/) || [])[1] ? (num.match(/([\d,]+)\s*词/) || [])[1].replace(/,/g, '') : 0),
    pctText: Number((num.match(/已掌握\s*(\d+)%/) || [])[1] || -1),
    barPct: b ? Math.round(f / b * 100) : -1,
    cur: card.classList.contains('cur')
  };
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, args: ['--proxy-server=direct://', '--proxy-bypass-list=*'] });

  // ========== A. 桌面 ==========
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await seedWords(page);
    await openBooks(page);
    console.log('\n===== A 桌面 1440 =====');
    const r = await page.evaluate(readCustom);
    ok('①1 我的词库词数 = 种子的 12 个', !!r && r.total === SEED_N, r ? r.name + ' · ' + r.num : 'no card');
    ok('①2 已掌握 = 种子里 cleared 的 3 个（25%）', !!r && r.pctText === 25, r ? r.pctText + '%' : '');
    ok('② 进度条宽度 = 掌握率（25% ±2）', !!r && Math.abs(r.barPct - 25) <= 2, r ? r.barPct + '%' : '');
    ok('③ 我的词库卡是当前书', !!r && r.cur);
    ok('④ 无页面报错', errs.length === 0, errs.slice(0, 2).join(' | '));
    await page.close();
  }

  // ========== B. 换书数字跟着换 ==========
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    await seedWords(page);
    await openBooks(page);
    console.log('\n===== B 换书 =====');
    const first = await page.evaluate(readCustom);
    const clicked = await page.evaluate(() => {
      const target = [...document.querySelectorAll('#wbBookGrid .wn-book:not(.add):not([data-wb-book="custom"])')][1];
      if (!target) return null;
      const id = target.getAttribute('data-wb-book');
      target.click();
      return id;
    });
    await asleep(700);
    const second = await page.evaluate((id) => {
      const card = document.querySelector('#wbBookGrid .wn-book[data-wb-book="' + id + '"]');
      if (!card) return null;
      return { name: (card.querySelector('h3') || {}).textContent || '', num: ((card.querySelector('.wn-book-num') || {}).textContent || '').replace(/\s+/g, ' ').trim(), cur: card.classList.contains('cur') };
    }, clicked);
    ok('⑤1 换书后书名变了', !!second && !!second.name && second.name !== first.name, (first ? first.name : '') + ' → ' + (second ? second.name : ''));
    ok('⑤2 换书后词数是真数（不是 0 也不是占位）', !!second && /\d/.test(second.num) && !/^0 词/.test(second.num), second ? second.num : '');
    ok('⑤3 换书后当前书唯一', !!second && second.cur);
    await page.close();
  }

  // ========== C. 手机 375 / 390 ==========
  for (const vw of [375, 390]) {
    const page = await browser.newPage({ viewport: { width: vw, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await seedWords(page);
    await openBooks(page);
    console.log('\n===== C 手机 ' + vw + ' =====');
    const r = await page.evaluate(() => {
      const card = document.querySelector('#wbBookGrid .wn-book[data-wb-book="custom"]');
      const k = card ? card.getBoundingClientRect() : null;
      return { w: k ? Math.round(k.width) : 0, left: k ? Math.round(k.left) : 0, right: k ? Math.round(k.right) : 0,
        scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth };
    });
    ok(vw + ' 我的词库卡在页且不出视口', r.w > vw * 0.7 && r.left >= 0 && r.right <= vw + 1, r.w + 'px ' + r.left + '~' + r.right);
    ok(vw + ' 无横向溢出', r.scrollW <= r.clientW + 1, r.scrollW + ' / ' + r.clientW);
    ok(vw + ' 无页面报错', errs.length === 0, errs.slice(0, 2).join(' | '));
    await page.close();
  }

  await browser.close();
  console.log('\n===== 共 ' + (pass + fail) + ' 项：' + pass + ' 过 / ' + fail + ' 红 =====');
  process.exit(fail ? 1 : 0);
})();
