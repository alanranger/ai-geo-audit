/**
 * Q1229: live Marketing schedule list — Facebook Story on today's row + Bluebell email Short public.
 *   node --env-file=.env.vercel.prod scripts/playwright-verify-q1229-facebook-story-short-live.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const ENV = Object.fromEntries(fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '').trim()]));
const BASE = process.env.DASH_BASE || 'https://ai-geo-audit.vercel.app';
const OUT = path.resolve('outputs/q1229-facebook-story-short-live');
const DRIVE = 'C:/Users/alan/Google Drive/Claude shared resources/Cursor Outputs for Claude/q1229-facebook-story-short-live';
for (const d of [OUT, DRIVE]) fs.mkdirSync(d, { recursive: true });

const LOCAL = [
  'marketing/delivery-content.mjs', 'marketing/delivery-status-board.mjs', 'marketing/delivery.mjs',
  'marketing-schedule-list.js', 'marketing-schedule.js', 'marketing-schedule-model.js',
  'social-standard/schedule-social.js', 'marketing/delivery-status.mjs', 'marketing/decision-state.mjs'
];
const routeLocal = async (page) => {
  for (const f of LOCAL) {
    await page.route(`**/lib/${f}*`, (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(`lib/${f}`, 'utf8') }));
  }
};

async function shot(page, name, width) {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
  const file = `${name}-${width}.png`;
  await page.screenshot({ path: path.join(OUT, file), fullPage: true });
  fs.copyFileSync(path.join(OUT, file), path.join(DRIVE, file));
  return file;
}

const browser = await chromium.launch();
const page = await browser.newPage();
await page.addInitScript((k) => {
  sessionStorage.setItem('arp_admin_key', k);
  localStorage.setItem('mks-layout', 'list');
  localStorage.setItem('mks-lrange', '1w');
  localStorage.setItem('mks-channel', 'all');
}, ENV.ARP_ADMIN_KEY);
await routeLocal(page);
await page.goto(`${BASE}/audit-dashboard.html#marketing`, { waitUntil: 'domcontentloaded', timeout: 180000 });
await page.waitForSelector('#mk-schedule [data-mkl-item]', { timeout: 180000 });
await page.waitForTimeout(4000);

const text = await page.locator('#mk-schedule').innerText();
assert.match(text, /Five photographs|2026-12-29|29 Dec/i, 'expected today social row');
assert.match(text, /FB Story scheduled|Facebook Story scheduled|FB Story published/i, 'Facebook Story missing from combined placement line');
assert.match(text, /Your 2027 photography year starts in the bluebells/i, 'Bluebell email row missing');
assert.match(text, /Short public ✓/, 'Bluebell email should show Short public');
assert.doesNotMatch(text, /6af3a13b5e0dfb058ec7bb55/, 'stale draft id should not appear on the board');

const shots = [];
shots.push(await shot(page, 'board', 1280));
shots.push(await shot(page, 'board', 390));
await browser.close();
console.log(JSON.stringify({ ok: true, shots }, null, 2));