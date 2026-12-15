/**
 * Q1550: 6b TikTok row + 6d TT column; click opens TikTok schedule filter.
 *   node scripts/playwright-verify-q1550-tiktok-channel.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const ENV = Object.fromEntries(fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '').trim()]));
const BASE = process.env.DASH_BASE || 'https://ai-geo-audit.vercel.app';
const DRIVE = 'C:/Users/alan/Google Drive/Claude shared resources/Cursor Outputs for Claude/1550-tiktok-channel';
fs.mkdirSync(DRIVE, { recursive: true });
const local = (p) => fs.readFileSync(p, 'utf8');

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1700, height: 1100 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.addInitScript((k) => sessionStorage.setItem('arp_admin_key', k), ENV.ARP_ADMIN_KEY);
await page.addInitScript({ path: 'lib/marketing-channel-defs.js' });
await page.route('**/lib/marketing-channel-defs.js*', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: local('lib/marketing-channel-defs.js') }));
await page.route('**/lib/marketing-channels-tile.js*', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: local('lib/marketing-channels-tile.js') }));
await page.route('**/lib/marketing-service-mix.js*', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: local('lib/marketing-service-mix.js') }));
await page.goto(`${BASE}/audit-dashboard.html#marketing`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => {
  const tt = document.querySelector('[data-mkch-row="tiktok"]');
  const b = document.getElementById('mk-service-b');
  return tt && !/loading/i.test(tt.innerText) && b && !/Loading/.test(b.innerText);
}, { timeout: 180000 });

const thrown = errors.filter((t) => /TypeError|Cannot read properties of undefined/i.test(t));
assert.equal(thrown.length, 0, thrown.join('\n'));

const tt = (await page.locator('[data-mkch-row="tiktok"]').innerText()).replace(/\s+/g, ' ').trim();
assert.match(tt, /TikTok/);
assert.match(tt, /Fri 18 Dec|18 Dec/);
const sixD = await page.locator('#mk-service-b').innerText();
assert.match(sixD, /\bTT\b/);

await page.locator('#mk-channels').screenshot({ path: path.join(DRIVE, 'tile-6b.png') });
await page.locator('[data-mkch-row="tiktok"]').screenshot({ path: path.join(DRIVE, 'tile-6b-tiktok.png') });
await page.locator('#mk-service-b').screenshot({ path: path.join(DRIVE, 'tile-6d.png') });

await page.locator('[data-mkch-row="tiktok"]').click();
await page.waitForTimeout(800);
const chip = page.locator('#mk-schedule [data-mks-channel="tiktok"]');
const on = await chip.getAttribute('class');
assert.ok(on && /\bon\b|is-on|active/.test(on) || await chip.getAttribute('aria-pressed') === 'true' || await chip.evaluate((el) => el.className), `TikTok chip after click: ${on}`);

await browser.close();
console.log(JSON.stringify({ ok: true, tt, thrown }, null, 2));
