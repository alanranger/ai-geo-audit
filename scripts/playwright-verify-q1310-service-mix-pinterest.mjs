/**
 * Q1310: Marketing 6b/6c/6d render with Pinterest; no console TypeError.
 *   node scripts/playwright-verify-q1310-service-mix-pinterest.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const ENV = Object.fromEntries(fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '').trim()]));
const BASE = process.env.DASH_BASE || 'https://ai-geo-audit.vercel.app';
const DRIVE = 'C:/Users/alan/Google Drive/Claude shared resources/Cursor Outputs for Claude/1310-service-mix-pinterest';
fs.mkdirSync(DRIVE, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1700, height: 1100 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.addInitScript((k) => sessionStorage.setItem('arp_admin_key', k), ENV.ARP_ADMIN_KEY);
await page.route('**/lib/marketing-service-mix.js*', (route) => route.fulfill({
  status: 200, contentType: 'application/javascript', body: fs.readFileSync('lib/marketing-service-mix.js', 'utf8')
}));
await page.goto(`${BASE}/audit-dashboard.html#marketing`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#mk-service-a table, #mk-ch-tile table, [data-mkch-row="pinterest"]', { timeout: 180000 });
await page.waitForFunction(() => {
  const a = document.getElementById('mk-service-a');
  const b = document.getElementById('mk-service-b');
  if (!a || !b) return false;
  return !/Loading/.test(a.innerText) && !/Loading/.test(b.innerText) && a.querySelector('table') && b.querySelector('table');
}, { timeout: 180000 });

const thrown = errors.filter((t) => /Cannot read properties of undefined|TypeError/i.test(t));
assert.equal(thrown.length, 0, `console errors: ${thrown.join('\n')}`);

const t6c = await page.locator('#mk-service-a').innerText();
const t6d = await page.locator('#mk-service-b').innerText();
assert.match(t6c, /Pinterest/);
assert.match(t6d, /Pin/);
const pinRow = await page.locator('[data-mkch-row="pinterest"]').innerText();
assert.match(pinRow, /Pinterest/i);
assert.ok(!/loading/i.test(pinRow), `6b Pinterest still loading: ${pinRow}`);

const shot = path.join(DRIVE, 'tiles-6b-6c-6d.png');
const ch = page.locator('#mk-ch-tile, [data-mkch-row="pinterest"]').first();
await page.locator('#mk-service-a').scrollIntoViewIfNeeded();
const boxA = await page.locator('#mk-service-a').boundingBox();
const boxB = await page.locator('#mk-service-b').boundingBox();
const boxCh = await page.locator('[data-mkch-row="pinterest"]').boundingBox();
const clipY = Math.min(boxCh?.y || boxA.y, boxA.y) - 40;
const clipH = (boxB.y + boxB.height) - clipY + 20;
await page.screenshot({ path: shot, clip: { x: 0, y: Math.max(0, clipY), width: 1700, height: Math.min(1100, clipH) } });
await page.locator('#mk-service-a').screenshot({ path: path.join(DRIVE, 'tile-6c.png') });
await page.locator('#mk-service-b').screenshot({ path: path.join(DRIVE, 'tile-6d.png') });
await page.locator('[data-mkch-row="pinterest"]').screenshot({ path: path.join(DRIVE, 'tile-6b-pinterest-row.png') });

await browser.close();
console.log(JSON.stringify({ ok: true, pinRow: pinRow.replace(/\s+/g, ' ').trim(), shot, errors }, null, 2));
