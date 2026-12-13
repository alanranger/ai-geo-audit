/**
 * Q1140: filter the marketing schedule to TikTok and YouTube Short and screenshot each row.
 *   node scripts/playwright-verify-q1140-tiktok-youtube-short.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const ENV = Object.fromEntries(fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '').trim()]));
const BASE = process.env.DASH_BASE || 'https://ai-geo-audit.vercel.app';
const DRIVE = 'C:/Users/alan/Google Drive/Claude shared resources/Cursor Outputs for Claude/1140-tiktok-youtube-short';
const OUT = path.resolve('outputs/1140-tiktok-youtube-short');
for (const d of [DRIVE, OUT]) fs.mkdirSync(d, { recursive: true });

const FILES = ['marketing-schedule-model.js', 'marketing-schedule-list.js', 'marketing-schedule.js', 'social-standard/schedule-social.js', 'marketing-waiting.js'];
const TIKTOK = 'gpt-negative-space-tiktok-2026-12-14';
const YT = 'as-negative-space-yt-short-2026-12-11';

async function openList(page) {
  await page.addInitScript((k) => {
    sessionStorage.setItem('arp_admin_key', k);
    localStorage.setItem('mks-layout', 'list');
    localStorage.setItem('mks-lrange', '9');
    localStorage.setItem('mks-channel', 'all');
  }, ENV.ARP_ADMIN_KEY);
  await page.route('**/api/**', (r) => (r.request().method() === 'GET' ? r.fallback() : r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"dry_run":true}' })));
  for (const f of FILES) {
    await page.route(`**/lib/${f}*`, (route) => route.fulfill({
      status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join('lib', f), 'utf8')
    }));
  }
  await page.goto(`${BASE}/audit-dashboard.html#marketing`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#mk-schedule .mkl-row, #mk-schedule .mkl', { timeout: 180000 });
  await page.waitForFunction(() => !/Loading the week plan|Loading the list/.test(document.querySelector('#mk-schedule')?.textContent || ''), null, { timeout: 180000 });
  await page.waitForTimeout(4000);
}

async function filterChannel(page, key) {
  await page.click(`#mk-schedule [data-mks-channel="${key}"]`);
  await page.waitForTimeout(1200);
}

async function rowsOf(page) {
  return page.evaluate(() => [...document.querySelectorAll('#mk-schedule .mkl-row[data-mkl-item]')].map((el) => ({
    id: el.getAttribute('data-mkl-item') || '',
    text: el.innerText.replace(/\s+/g, ' ').trim()
  })));
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
await openList(page);

const chips = await page.$$eval('#mk-schedule [data-mks-channel]', (els) => els.map((e) => [e.getAttribute('data-mks-channel'), e.textContent.trim()]));
assert.ok(chips.some(([k, l]) => k === 'tiktok' && l === 'TikTok'), `TikTok chip missing: ${JSON.stringify(chips)}`);
assert.ok(chips.some(([k, l]) => k === 'youtube_short' && l === 'YouTube Short'), `YouTube Short chip missing: ${JSON.stringify(chips)}`);

await filterChannel(page, 'tiktok');
const tiktokRows = await rowsOf(page);
assert.ok(tiktokRows.some((r) => r.id.includes(TIKTOK)), `TikTok row missing: ${JSON.stringify(tiktokRows)}`);
assert.ok(tiktokRows.every((r) => r.id.startsWith('tiktok|') || r.id.includes(TIKTOK)), `Facebook leaked into TikTok: ${JSON.stringify(tiktokRows)}`);
const tiktokShot = path.join(DRIVE, 'tiktok-row.png');
await page.locator('#mk-schedule').screenshot({ path: tiktokShot });
fs.copyFileSync(tiktokShot, path.join(OUT, 'tiktok-row.png'));

await filterChannel(page, 'youtube_short');
const ytRows = await rowsOf(page);
assert.ok(ytRows.some((r) => r.id.includes(YT)), `YouTube Short row missing: ${JSON.stringify(ytRows)}`);
assert.ok(ytRows.every((r) => r.id.startsWith('youtube_short|') || r.id.includes(YT)), `content YouTube leaked into YouTube Short: ${JSON.stringify(ytRows)}`);
const ytShot = path.join(DRIVE, 'youtube-short-row.png');
await page.locator('#mk-schedule').screenshot({ path: ytShot });
fs.copyFileSync(ytShot, path.join(OUT, 'youtube-short-row.png'));

await browser.close();
console.log(JSON.stringify({ ok: true, tiktokRows, ytRows, tiktokShot, ytShot }, null, 2));
