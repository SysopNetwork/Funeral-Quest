// 26.12.15.6 07:26PM
// Headless browser walk-through of a running server: signs up a throwaway player, plays the
// newspaper, desk, a sale, the map and the cafe, screenshots each screen and reports console errors.
// Needs playwright-core (not a project dependency): npm i --no-save playwright-core, and a local Chrome.
// Usage: node TOOLS/ui-walk.mjs https://your-server.example BUILD/tmp/shots [mobile] [tour]
// 'tour' also visits every desk menu item and every map location.
// Optional CSS=<file> / JS=<file> swap in a locally built stylesheet / bundle to preview without deploying.
import { chromium } from 'playwright-core';
import { randomBytes } from 'node:crypto';

const base = process.argv[2];
const out = process.argv[3];
const mobile = process.argv.includes('mobile');
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
if (process.env.CSS) await page.route('**/app/*.css', (r) => r.fulfill({ path: process.env.CSS, contentType: 'text/css' }));
if (process.env.JS) await page.route('**/app/*.js', (r) => r.fulfill({ path: process.env.JS, contentType: 'text/javascript' }));
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
const shot = async (n) => { await page.waitForTimeout(700); await page.screenshot({ path: `${out}/${mobile ? 'm-' : ''}${n}.png`, fullPage: true }); };

await page.goto(base);
await page.waitForSelector('.logon-form');
await shot('01-logon');
await page.click('[data-new]');
const id = randomBytes(3).toString('hex');
const pw = randomBytes(12).toString('hex');
await page.fill('[name=displayName]', `Ui${id}`);
await page.check('[name=sex][value=f]');
await page.fill('[name=parlorName]', `Rest ${id}`);
await page.fill('[name=logonName]', `ui${id}`);
await page.fill('[name=password]', pw);
await page.fill('[name=password2]', pw);
await page.fill('[name=email]', `ui${id}@example.com`);
await shot('02-register');
await page.click('.register-form button[type=submit]');
await page.waitForSelector('.paper', { timeout: 15000 });
await shot('03-news');
const clickTab = async (label) => { await page.locator('.tab', { hasText: label }).first().click(); await page.waitForTimeout(600); };
await clickTab('Continue');
await shot('04-morning');
console.log('morning layers:', JSON.stringify(await page.locator('.stage img').evaluateAll((imgs) => imgs.map((i) => `${i.src.split(':')[0]} ${i.naturalWidth}px`))));
await clickTab('Continue');
await shot('05-desk');
await clickTab('Wait for customer');
await shot('06-customer');
// Random events are on, so a customer isn't guaranteed: sell only if one came in.
if (await page.locator('.tab', { hasText: 'Done' }).count()) { await clickTab('Done'); await shot('07-sold'); }
// back to the desk menu
for (let i = 0; i < 4 && !(await page.locator('.tab', { hasText: 'Town map' }).count()); i++) await page.locator('.tabs .tab').first().click().then(() => page.waitForTimeout(600));
await clickTab('Town map');
await shot('08-map');
await page.click('.spot[aria-label="Pale Horse Cafe"]');
await page.waitForSelector('.chatlog', { timeout: 8000 }).catch(() => undefined);
await page.waitForTimeout(1500);
if (await page.locator('.chatinput').count()) {
  await page.fill('.chatinput', 'Hello from the new client!');
  await page.press('.chatinput', 'Enter');
  await page.waitForTimeout(1500);
}
await shot('09-cafe');
// ── tour: every desk menu item and every map location ─────────────────────────
if (process.argv.includes('tour')) {
  const labels = async () => page.locator('.tabs .tab').allInnerTexts();
  const toDesk = async () => {
    for (let i = 0; i < 6; i++) {
      if (await page.locator('.popup').count()) { await page.locator('.popup .pen', { hasText: 'Cancel' }).click(); await page.waitForTimeout(600); continue; }
      const l = await labels();
      if (l.includes('Town map')) return true;
      const back = ['Funeral Home', 'Leave', 'Back', 'Continue', 'Go back', 'Done', 'Exit'].find((b) => l.includes(b)) ?? l[l.length - 1];
      if (!back) return false;
      await clickTab(back);
    }
    return false;
  };
  if (await page.locator('.chatinput').count()) await clickTab('Leave');
  await toDesk();
  for (const item of ['Inventory', 'Mail', 'Rankings', 'Read the paper']) {
    await toDesk();
    await clickTab(item);
    await shot(`t-desk-${item.replace(/\W+/g, '-').toLowerCase()}`);
  }
  for (const place of ["Yang's", 'Bank', 'Di-Mart', 'Spirit University', 'Competition', 'Hospital', 'Church']) {
    await toDesk();
    await clickTab('Town map');
    await page.click(`.spot[aria-label="${place}"]`);
    await page.waitForTimeout(800);
    await shot(`t-map-${place.replace(/\W+/g, '-').toLowerCase()}`);
  }
}

console.log('announce:', JSON.stringify((await page.locator('#announce').textContent().catch(() => null))?.slice(0, 120)));
console.log('player', `ui${id}`, 'errors:', JSON.stringify(errors));
await browser.close();
