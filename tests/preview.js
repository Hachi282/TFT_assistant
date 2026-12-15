// Click through the whole site in a simulated phone (and once on desktop) and save screenshots.
//
//   cd tests && npm install
//   SITE_PASSWORD=... node preview.js [url] [screenshot folder]
//
// url defaults to a local preview (python -m http.server 8765 --directory docs);
// screenshots go to build/shots. The password is never written in this file:
// the repository is public.
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');

const url = process.argv[2] || 'http://localhost:8765/';
const out = process.argv[3] || path.join(__dirname, '..', 'build', 'shots');
const PW = process.env.SITE_PASSWORD;
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
if (!PW) { console.error('set SITE_PASSWORD first'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });

const errors = [];
const watch = p => {
  p.on('pageerror', e => errors.push(String(e)));
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('dialog', d => d.accept());
};
const shot = (p, name, opts = {}) => p.screenshot({ path: path.join(out, `${name}.png`), ...opts });
const shotEl = async (p, sel, name) => (await p.$(sel)).screenshot({ path: path.join(out, `${name}.png`) });

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'dark' });
  const p = await phone.newPage();
  watch(p);

  // password gate
  await p.goto(url);
  await p.waitForSelector('#gate:not([hidden])');
  await p.fill('#pw', 'wrong password');
  await p.click('#gate-btn');
  await p.waitForFunction(() => document.querySelector('#gate-msg').textContent.includes('密碼不對'), null, { timeout: 20000 });
  await p.fill('#pw', PW);
  await p.click('#gate-btn');
  await p.waitForSelector('#app:not([hidden])', { timeout: 30000 });
  console.log('unlock: ok');

  // recommend: components, champions, results
  await p.click('[data-act="clear"]');
  const plus = n => p.click(`.stepper:has(.st-name:text-is("${n}")) .st-btn.plus`);
  const minus = n => p.click(`.stepper:has(.st-name:text-is("${n}")) .st-btn.minus`);
  await plus('暴風之劍'); await plus('暴風之劍'); await plus('暴風之劍'); await minus('暴風之劍');
  await plus('格鬥手套');
  await p.click('.stepper:has(.st-name:text-is("反曲弓")) .st-main');
  const counts = await p.$$eval('.stepper', els => els
    .map(e => [e.querySelector('.st-name').textContent, (e.querySelector('.badge') || {}).textContent || '0'])
    .filter(x => x[1] !== '0'));
  console.log('components:', JSON.stringify(counts));
  // early game: a few cheap champions picked from the cost tabs
  await p.click('[data-act="stage-me"][data-v="early"]');
  await p.click('[data-act="ctab"][data-v="1"]');
  for (const k of [0, 2, 4]) await p.click(`#myGrid .pick:not([hidden]) >> nth=${k}`);
  await p.click('[data-act="ctab"][data-v="2"]');
  for (const k of [1, 3]) await p.click(`#myGrid .pick:not([hidden]) >> nth=${k}`);
  console.log('picked:', JSON.stringify(await p.$$eval('.chips.sel [data-act="hminus"]', e => e.map(x => x.dataset.name))));
  console.log('visible in 2-cost tab:', await p.$$eval('#myGrid .pick', els => els.filter(e => !e.hidden).length));
  await p.fill('#myQ', '法師');
  console.log('search "法師" matches:', await p.$$eval('#myGrid .pick', els => els.filter(e => !e.hidden).length));
  await p.fill('#myQ', '');
  await p.dispatchEvent('#myQ', 'input');
  await p.waitForTimeout(1200);
  await shot(p, '1-recommend-pick');
  await p.click('.jump');
  await p.waitForTimeout(1000);
  await shot(p, '2-recommend-directions');
  console.log('trait directions shown:', await p.$$eval('.dir', e => e.length));
  await (await p.$('.rec')).scrollIntoViewIfNeeded();
  await shot(p, '2b-recommend-comps');
  console.log('top recommendation:', (await p.textContent('.rec .comp-title b')).trim());

  // comps: carousel priorities and board
  await p.click('.tabs-bottom button[data-tab="comps"]');
  await p.waitForTimeout(800);
  await shot(p, '3-comps');
  console.log('comps shown (TFT Academy):', await p.$$eval('.comp', e => e.length));
  await p.click('[data-act="cstyle"][data-v="reroll"]');
  console.log('reroll comps:', await p.$$eval('.comp', e => e.length));
  await shot(p, '3b-comps-reroll');
  await p.click('.comp-head >> nth=1');
  await p.waitForTimeout(1200);
  await shotEl(p, '.comp.open .comp-body', '4-comp-open');

  // items: champion builds, item lookup, ✕ close
  await p.click('.tabs-bottom button[data-tab="items"]');
  await p.click('#champGrid .pick >> nth=0');
  await p.waitForTimeout(800);
  await shot(p, '5-champion-builds');
  console.log('champion info shown:', await p.$$eval('.champ-meta .meta-pill', e => e.map(x => x.textContent.trim()).join(' / ')));
  await p.click('.close-x');
  console.log('champion list after ✕:', await p.$$eval('#champGrid .pick', e => e.length));
  await p.click('[data-act="imode"][data-v="item"]');
  await p.click('#itemGrid .pick >> nth=0');
  await p.waitForTimeout(800);
  await shot(p, '6-item-lookup', { fullPage: true });
  await p.click('.close-x');

  // augments
  await p.click('.tabs-bottom button[data-tab="augs"]');
  await p.waitForTimeout(800);
  await shot(p, '7-augments');
  console.log('augments with an expert tier (all stages):', await p.$$eval('.xt:not(.none)', e => e.length));

  // light mode, then remembered after reload
  await p.click('#theme');
  console.log('theme:', await p.textContent('#theme'));
  await p.click('.tabs-bottom button[data-tab="rec"]');
  await p.waitForTimeout(800);
  await shot(p, '8-light');
  await p.click('#theme');
  await p.reload();
  await p.waitForSelector('#app:not([hidden])');
  console.log('after reload: theme', await p.textContent('#theme'), '| components kept', await p.$$eval('.stepper.has', e => e.length));
  const broken = await p.evaluate(() => [...document.images].filter(i => i.complete && i.naturalWidth === 0).map(i => i.src));
  console.log('broken images:', JSON.stringify(broken));

  // desktop
  const desk = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const d = await desk.newPage();
  watch(d);
  await d.goto(url);
  await d.fill('#pw', PW);
  await d.click('#gate-btn');
  await d.waitForSelector('#app:not([hidden])', { timeout: 30000 });
  await d.waitForTimeout(800);
  await shot(d, '9-desktop');

  console.log('errors:', JSON.stringify(errors));
  console.log('screenshots in', out);
  await browser.close();
  process.exit(errors.length ? 1 : 0);
})().catch(e => { console.error('FAILED', e); process.exit(1); });
