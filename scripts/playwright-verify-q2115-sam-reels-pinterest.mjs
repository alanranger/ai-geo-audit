/**
 * Q2115: click the real Sync Sam reel plan button and the real Pinterest / Sam reels filters, then assert DB.
 *   node scripts/playwright-verify-q2115-sam-reels-pinterest.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';

const ENV = Object.fromEntries(fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '').trim()]));
const BASE = process.env.DASH_BASE || 'https://ai-geo-audit.vercel.app';
const DRIVE = 'C:/Users/alan/Google Drive/Claude shared resources/Cursor Outputs for Claude/2115-sam-reels-pinterest';
const OUT = path.resolve('outputs/2115-sam-reels-pinterest');
for (const d of [DRIVE, OUT]) fs.mkdirSync(d, { recursive: true });
const sb = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const PROP = 'https://www.alanranger.com';
const FILES = ['marketing-schedule-model.js', 'marketing-schedule-list.js', 'marketing-schedule.js', 'social-standard/schedule-social.js', 'marketing-waiting.js', 'marketing-channels-tile.js', 'marketing-results.js'];

async function snap() {
  const [{ count: assetsOther }, { count: assetsSam }, { count: plOther }, { count: plSam }] = await Promise.all([
    sb.from('strategy_content_assets').select('*', { count: 'exact', head: true }).eq('property_url', PROP).not('asset_key', 'like', 'video|sam-reel|%'),
    sb.from('strategy_content_assets').select('*', { count: 'exact', head: true }).eq('property_url', PROP).like('asset_key', 'video|sam-reel|%'),
    sb.from('marketing_social_placements').select('*', { count: 'exact', head: true }).eq('property_url', PROP).not('step_key', 'like', 'sam-reel|%'),
    sb.from('marketing_social_placements').select('*', { count: 'exact', head: true }).eq('property_url', PROP).like('step_key', 'sam-reel|%')
  ]);
  return { assetsOther, assetsSam, plOther, plSam };
}

async function openList(page) {
  await page.addInitScript((k) => {
    sessionStorage.setItem('arp_admin_key', k);
    localStorage.setItem('mks-layout', 'list');
    localStorage.setItem('mks-lrange', '9');
    localStorage.setItem('mks-channel', 'all');
  }, ENV.ARP_ADMIN_KEY);
  for (const f of FILES) {
    await page.route(`**/lib/${f}*`, (route) => route.fulfill({
      status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join('lib', f), 'utf8')
    }));
  }
  await page.goto(`${BASE}/audit-dashboard.html#marketing`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#mk-schedule .mks-filter, #mk-schedule [data-mks-sam-sync]', { timeout: 180000 });
  await page.waitForTimeout(3000);
}

const before = await snap();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
await openList(page);

const sync = page.locator('#mk-schedule [data-mks-sam-sync]');
assert.equal(await sync.count(), 1, 'Sync Sam reel plan button missing');
await sync.click();
await page.waitForFunction(() => /OK|FAILED|failed/i.test(document.querySelector('#mks-sam-prog')?.textContent || ''), null, { timeout: 180000 });
const prog = await page.locator('#mks-sam-prog').innerText();
assert.match(prog, /OK/i, `sync did not succeed: ${prog}`);
await page.click('#mk-schedule [data-mks-channel="all"]');
await page.waitForTimeout(2000);

const after = await snap();
assert.equal(after.assetsOther, before.assetsOther, `other assets changed: ${before.assetsOther} → ${after.assetsOther}`);
assert.equal(after.plOther, before.plOther, `other placements changed: ${before.plOther} → ${after.plOther}`);
assert.equal(after.assetsSam, 145, `Sam reel assets: ${after.assetsSam}`);
assert.equal(after.plSam, 725, `Sam reel placements: ${after.plSam}`);
await page.waitForFunction(() => !/Loading the week plan|Loading the list/.test(document.querySelector('#mk-schedule')?.textContent || ''), null, { timeout: 180000 });
await page.waitForSelector('#mk-schedule .mkl-row[data-mkl-item*="sam-reel"], #mk-schedule .mkl-row[data-mkl-item*="pinterest"]', { timeout: 180000 });

const { data: e01 } = await sb.from('marketing_social_placements').select('step_key, placement, stage, platform_state, provider_id, planned_at').eq('property_url', PROP).eq('step_key', 'sam-reel|E01');
assert.equal(e01.length, 5);
assert.ok(e01.every((p) => p.stage === 'prepare' && !p.platform_state && !p.provider_id), 'E01 invented native IDs or published without GPT evidence');
assert.ok(e01.some((p) => p.placement === 'pinterest_video_pin'));

async function filterChannel(key) {
  await page.click(`#mk-schedule [data-mks-channel="${key}"]`);
  await page.waitForTimeout(1200);
}
async function rowsOf() {
  return page.evaluate(() => [...document.querySelectorAll('#mk-schedule .mkl-row[data-mkl-item]')].map((el) => ({
    id: el.getAttribute('data-mkl-item') || '',
    text: el.innerText.replace(/\s+/g, ' ').trim()
  })));
}

const chips = await page.$$eval('#mk-schedule [data-mks-channel]', (els) => els.map((e) => [e.getAttribute('data-mks-channel'), e.textContent.trim()]));
assert.ok(chips.some(([k, l]) => k === 'pinterest' && l === 'Pinterest'), `Pinterest chip missing: ${JSON.stringify(chips)}`);
assert.ok(chips.some(([k, l]) => k === 'sam_reels' && l === 'Sam reels'), `Sam reels chip missing: ${JSON.stringify(chips)}`);

await filterChannel('pinterest');
const pinRows = await rowsOf();
assert.ok(pinRows.some((r) => r.id.includes('sam-reel|E01')), `E01 missing on Pinterest: ${JSON.stringify(pinRows.slice(0, 8))}`);
assert.ok(pinRows.every((r) => r.id.startsWith('pinterest|') || r.id.includes('sam-reel')), `Facebook leaked into Pinterest: ${JSON.stringify(pinRows.slice(0, 8))}`);
const pinShot = path.join(DRIVE, 'pinterest-row.png');
await page.locator('#mk-schedule').screenshot({ path: pinShot });
fs.copyFileSync(pinShot, path.join(OUT, 'pinterest-row.png'));

await filterChannel('sam_reels');
const samRows = await rowsOf();
assert.ok(samRows.some((r) => r.id.includes('sam-reel|E01')), `E01 missing on Sam reels: ${JSON.stringify(samRows.slice(0, 8))}`);
assert.ok(samRows.every((r) => r.id.includes('sam-reel')), `non-Sam leaked into Sam reels: ${JSON.stringify(samRows.slice(0, 8))}`);
const samShot = path.join(DRIVE, 'sam-reels-filter.png');
await page.locator('#mk-schedule').screenshot({ path: samShot });
fs.copyFileSync(samShot, path.join(OUT, 'sam-reels-filter.png'));

await browser.close();
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ ok: true, before, after, prog, pinRows: pinRows.length, samRows: samRows.length }, null, 2));
console.log(JSON.stringify({ ok: true, before, after, prog, pinShot, samShot }, null, 2));
