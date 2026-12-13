/**
 * Q1225: Survival Cockpit totals = live Booking Sheet (monthly_wide / ytd_actual);
 * Gift/PnM net MTD £75 YTD −£239; other commercial tiers unchanged.
 * Local HTML, live API. Read-only.
 *   node scripts/playwright-verify-q1225-cockpit-gift-pnm.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const ENV = Object.fromEntries(fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '').trim()]));
const BASE = process.env.DASH_BASE || 'https://ai-geo-audit.vercel.app';
const DRIVE = 'C:/Users/alan/Google Drive/Claude shared resources/Cursor Outputs for Claude/1225-revenue-cockpit';
const OUT = path.resolve('outputs/1225-revenue-cockpit');
for (const d of [DRIVE, OUT]) fs.mkdirSync(d, { recursive: true });

const gbp = (t) => Number(String(t || '').replace(/[£,\s]/g, '').replace(/[−–]/g, '-'));
const OTHER = {
  academy: { mtd: 79, ytd: 2132 },
  courses: { mtd: 150, ytd: 4240 },
  workshops_nonres: { mtd: 697, ytd: 10569 },
  workshops_residential: { mtd: 100, ytd: 15336 },
  services: { mtd: 0, ytd: 6790 },
  hire: { mtd: 0, ytd: 6089 }
};

const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1700, height: 1100 } });
await page.addInitScript((k) => sessionStorage.setItem('arp_admin_key', k), ENV.ARP_ADMIN_KEY);
await page.route('**/api/**', (r) => (r.request().method() === 'GET' ? r.fallback() : r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"dry_run":true}' })));
await page.route('**/audit-dashboard.html*', async (route) => {
  const res = await route.fetch();
  return route.fulfill({
    response: res,
    body: fs.readFileSync('audit-dashboard.html', 'utf8'),
    headers: { ...res.headers(), 'content-type': 'text/html; charset=utf-8' }
  });
});
await page.goto(`${BASE}/audit-dashboard.html#revenue-truth`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.querySelector('#rf-survival-tfoot td') && /£/.test(document.querySelector('#rf-survival-tfoot td:nth-child(2)')?.textContent || ''), null, { timeout: 240000 });
await page.waitForTimeout(2000);

const table = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('#rf-survival-tbody tr[data-tier]')].map((tr) => {
    const td = [...tr.querySelectorAll('td')].map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim());
    return { id: tr.getAttribute('data-tier'), label: td[0], mtd: td[1], ytd: td[6], ytdTgt: td[7] };
  });
  const tot = [...document.querySelectorAll('#rf-survival-tfoot td')].map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim());
  return { rows, totalMtd: tot[1], totalYtd: tot[6], totalYtdTgt: tot[7], html: document.querySelector('#rf-survival-table')?.innerText || '' };
});

const gift = table.rows.find((r) => r.id === 'gift_pnm');
assert.ok(gift, `gift_pnm row missing: ${JSON.stringify(table.rows.map((r) => r.id))}`);
assert.match(gift.label, /Gift Vouchers & Pick n Mix \(net\)/);
assert.equal(gbp(gift.mtd), 75, `gift MTD ${gift.mtd}`);
assert.equal(gbp(gift.ytd), -239, `gift YTD ${gift.ytd}`);
assert.doesNotMatch(gift.ytd, /k/);
assert.equal(gbp(table.totalMtd), 1101, `Total MTD ${table.totalMtd}`);
assert.equal(gbp(table.totalYtd), 44917, `Total YTD ${table.totalYtd}`);
assert.doesNotMatch(table.totalYtd, /k/);
assert.doesNotMatch(table.totalYtdTgt, /k/);
assert.ok(!table.rows.some((r) => r.id === 'unmapped'), 'Unmapped should be hidden when every category is mapped');

for (const [id, exp] of Object.entries(OTHER)) {
  const row = table.rows.find((r) => r.id === id);
  assert.ok(row, `missing ${id}`);
  assert.equal(gbp(row.mtd), exp.mtd, `${id} MTD ${row.mtd}`);
  assert.equal(gbp(row.ytd), exp.ytd, `${id} YTD ${row.ytd}`);
}

const shot = path.join(DRIVE, 'survival-cockpit.png');
await page.locator('#rt-tiers-cockpit').screenshot({ path: shot });
fs.copyFileSync(shot, path.join(OUT, 'survival-cockpit.png'));
await browser.close();
console.log(JSON.stringify({ ok: true, rows: table.rows, totalMtd: table.totalMtd, totalYtd: table.totalYtd, shot }, null, 2));
