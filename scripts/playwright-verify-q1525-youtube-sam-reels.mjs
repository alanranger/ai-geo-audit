/**
 * Q1525: 6b YouTube Shorts includes Sam-reel youtube_short placements.
 *   node scripts/playwright-verify-q1525-youtube-sam-reels.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const ENV = Object.fromEntries(fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '').trim()]));
const BASE = process.env.DASH_BASE || 'https://ai-geo-audit.vercel.app';
const DRIVE = 'C:/Users/alan/Google Drive/Claude shared resources/Cursor Outputs for Claude/1525-youtube-sam-reels';
fs.mkdirSync(DRIVE, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1700, height: 1100 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.addInitScript((k) => sessionStorage.setItem('arp_admin_key', k), ENV.ARP_ADMIN_KEY);
await page.route('**/lib/marketing-channels-tile.js*', (route) => route.fulfill({
  status: 200, contentType: 'application/javascript', body: fs.readFileSync('lib/marketing-channels-tile.js', 'utf8')
}));
await page.goto(`${BASE}/audit-dashboard.html#marketing`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => {
  const yt = document.querySelector('[data-mkch-row="youtube"]');
  const a = document.getElementById('mk-service-a');
  return yt && !/loading/i.test(yt.innerText) && a && !/Loading/.test(a.innerText);
}, { timeout: 180000 });

const thrown = errors.filter((t) => /TypeError|Cannot read properties of undefined/i.test(t));
assert.equal(thrown.length, 0, thrown.join('\n'));

const yt = (await page.locator('[data-mkch-row="youtube"]').innerText()).replace(/\s+/g, ' ').trim();
assert.match(yt, /YouTube Shorts/i);
assert.doesNotMatch(yt, /nothing after Tue 15 Dec/);
assert.ok(!/loading/i.test(yt), yt);

const sixD = await page.locator('#mk-service-b').innerText();
assert.match(sixD, /Pin/);

await page.locator('[data-mkch-row="youtube"]').screenshot({ path: path.join(DRIVE, 'tile-6b-youtube.png') });
await page.locator('#mk-service-b').screenshot({ path: path.join(DRIVE, 'tile-6d.png') });
await browser.close();
console.log(JSON.stringify({ ok: true, yt, thrown }, null, 2));
