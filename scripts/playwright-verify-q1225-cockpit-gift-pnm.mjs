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
await page.addInitScript((k) => {
  sessionStorage.setItem('arp_admin_key', k);
  localStorage.removeItem('st-gp-chart-v1');
  localStorage.removeItem('st-gp-chart-v2');
}, ENV.ARP_ADMIN_KEY);
const LIVE = process.env.LIVE === '1';
if (!LIVE) {
  const localJs = {
    '/audit-dashboard.html': { file: 'audit-dashboard.html', type: 'text/html; charset=utf-8' },
    '/lib/monthly-chart.js': { file: 'lib/monthly-chart.js', type: 'application/javascript' },
    '/lib/revenue-truth-controller.mjs': { file: 'lib/revenue-truth-controller.mjs', type: 'application/javascript' },
    '/lib/revenue-position.mjs': { file: 'lib/revenue-position.mjs', type: 'application/javascript' }
  };
  await page.route('**/*', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (req.method() !== 'GET' && u.pathname.startsWith('/api/')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"dry_run":true}' });
    }
    const hit = Object.entries(localJs).find(([p]) => u.pathname === p);
    if (!hit) return route.fallback();
    const [, spec] = hit;
    return route.fulfill({ status: 200, contentType: spec.type, body: fs.readFileSync(spec.file, 'utf8') });
  });
}
await page.goto(`${BASE}/audit-dashboard.html#revenue-truth`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.querySelector('#rf-survival-tfoot td') && /£/.test(document.querySelector('#rf-survival-tfoot td:nth-child(2)')?.textContent || ''), null, { timeout: 240000 });
await page.waitForTimeout(2000);

const table = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('#rf-survival-tbody tr[data-tier]')].map((tr) => {
    const td = [...tr.querySelectorAll('td')].map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim());
    return { id: tr.getAttribute('data-tier'), label: td[0], mtd: td[1], ytd: td[6], ytdTgt: td[7], gp: td[9] };
  });
  const tot = [...document.querySelectorAll('#rf-survival-tfoot td')].map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim());
  return { rows, totalMtd: tot[1], totalYtd: tot[6], totalYtdTgt: tot[7], totalGp: tot[9], html: document.querySelector('#rf-survival-table')?.innerText || '' };
});

const gift = table.rows.find((r) => r.id === 'gift_pnm');
assert.ok(gift, `gift_pnm row missing: ${JSON.stringify(table.rows.map((r) => r.id))}`);
assert.match(gift.label, /Gift Vouchers & Pick n Mix \(net\)/);
assert.equal(gbp(gift.mtd), 75, `gift MTD ${gift.mtd}`);
assert.equal(gbp(gift.ytd), -239, `gift YTD ${gift.ytd}`);
assert.match(gift.gp, /\u2014|—/, `gift GP must be em dash, got ${gift.gp}`);
assert.doesNotMatch(gift.gp, /707/);
assert.doesNotMatch(gift.ytd, /k/);
assert.equal(gbp(table.totalMtd), 1101, `Total MTD ${table.totalMtd}`);
assert.equal(gbp(table.totalYtd), 44917, `Total YTD ${table.totalYtd}`);
assert.equal(gbp(table.totalYtdTgt), 58556, `Total YTD target ${table.totalYtdTgt} (sheet YTD Targ, full December)`);
assert.equal(gbp(table.totalGp), 31197, `Total GP ${table.totalGp}`);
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

await page.waitForSelector('#st-gp-canvas', { timeout: 120000 });
await page.click('#st-gp-view [data-v="bar"]');
await page.waitForTimeout(800);
const chartDec = await page.evaluate(() => {
  const chart = window.Chart?.getChart?.(document.querySelector('#st-gp-canvas'));
  if (!chart) return { err: 'no chart' };
  const i = chart.data.labels.length - 1;
  const bars = chart.data.datasets.filter((d) => d.stack === 's' || d.type === 'bar');
  const parts = bars.map((d) => ({ label: d.label, v: Number(d.data[i]) || 0 })).filter((p) => p.v);
  const total = parts.reduce((a, p) => a + p.v, 0);
  return { label: chart.data.labels[i], parts, total };
});
assert.equal(Math.round(chartDec.total), 1101, `chart Dec total ${JSON.stringify(chartDec)}`);
assert.ok(chartDec.parts.some((p) => /Gift/i.test(p.label) && Math.round(p.v) === 75), `gift missing from chart ${JSON.stringify(chartDec.parts)}`);

const box = await page.locator('#st-gp-canvas').boundingBox();
await page.mouse.move(box.x + box.width * 0.93, box.y + box.height * 0.42);
await page.waitForTimeout(600);
const chartShot = path.join(DRIVE, 'dec-chart-tooltip.png');
await page.locator('#rt-monthly-chart').screenshot({ path: chartShot });
fs.copyFileSync(chartShot, path.join(OUT, 'dec-chart-tooltip.png'));

const posPressed = await page.getAttribute('#rt-position-body [data-pos-basis="rev"]', 'aria-pressed');
const gpPressed = await page.getAttribute('#rt-position-body [data-pos-basis="gp"]', 'aria-pressed');
assert.equal(posPressed, 'true', 'Revenue must be the default Where we are now toggle');
assert.equal(gpPressed, 'false', 'GP must not be pressed on first paint');
const pos = await page.locator('#rt-position-body').innerText();
assert.match(pos.replace(/\s+/g, ' '), /Booked £1,101/);
assert.doesNotMatch(pos.replace(/\s+/g, ' '), /Booked £1,101 GP/);
const posShot = path.join(DRIVE, 'where-we-are-now-revenue.png');
await page.locator('#rt-position-body').screenshot({ path: posShot });
fs.copyFileSync(posShot, path.join(OUT, 'where-we-are-now-revenue.png'));

await browser.close();
console.log(JSON.stringify({ ok: true, rows: table.rows, totalMtd: table.totalMtd, totalYtd: table.totalYtd, chartDec, shot, chartShot, posShot }, null, 2));
