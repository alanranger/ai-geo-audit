/**
 * Q2230: click real Sync Sam reel plan, wait for OK (PC job reads live Drive xlsx), assert DB.
 *   node --env-file=.env.vercel.prod scripts/playwright-verify-q2230-sam-reel-live-plan.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { plannedAtLondon } from '../lib/marketing/sam-reel-plan.mjs';

const ENV = Object.fromEntries(fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '').trim()]));
const BASE = process.env.DASH_BASE || 'https://ai-geo-audit.vercel.app';
const DRIVE = 'C:/Users/alan/Google Drive/Claude shared resources/Cursor Outputs for Claude/2230-sam-reel-live-plan';
const OUT = path.resolve('outputs/2230-sam-reel-live-plan');
for (const d of [DRIVE, OUT]) fs.mkdirSync(d, { recursive: true });
const sb = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const PROP = 'https://www.alanranger.com';
const WANT = { S01: '2026-12-28', O01: '2026-12-30', I01: '2027-01-01', R06: '2027-01-25' };

function stable(row) {
  return JSON.stringify(row, Object.keys(row).sort());
}

async function snap() {
  const [{ count: assetsOther }, { count: assetsSam }, { count: plOther }, { count: plSam }] = await Promise.all([
    sb.from('strategy_content_assets').select('*', { count: 'exact', head: true }).eq('property_url', PROP).not('asset_key', 'like', 'video|sam-reel|%'),
    sb.from('strategy_content_assets').select('*', { count: 'exact', head: true }).eq('property_url', PROP).like('asset_key', 'video|sam-reel|%'),
    sb.from('marketing_social_placements').select('*', { count: 'exact', head: true }).eq('property_url', PROP).not('step_key', 'like', 'sam-reel|%'),
    sb.from('marketing_social_placements').select('*', { count: 'exact', head: true }).eq('property_url', PROP).like('step_key', 'sam-reel|%')
  ]);
  return { assetsOther, assetsSam, plOther, plSam };
}

async function e01Rows() {
  const { data, error } = await sb.from('marketing_social_placements').select('*').eq('property_url', PROP).eq('step_key', 'sam-reel|E01').order('placement');
  if (error) throw new Error(error.message);
  return data || [];
}

function londonDay(iso) {
  return iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/London' }) : null;
}

function runJob() {
  const envFile = fs.existsSync('.env.local') ? '.env.local' : '.env.vercel.prod';
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [`--env-file=${envFile}`, 'scripts/marketing/sam-reel-sync-job.mjs'], { stdio: 'inherit' });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`sam-reel-sync-job exited ${code}`))));
  });
}

const before = await snap();
const e01Before = await e01Rows();
assert.equal(e01Before.length, 5);
assert.ok(e01Before.every((p) => p.stage === 'published' && p.provider_id), 'E01 is not published with native IDs');

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
await page.addInitScript((k) => {
  sessionStorage.setItem('arp_admin_key', k);
  localStorage.setItem('mks-layout', 'list');
  localStorage.setItem('mks-lrange', '4w');
  localStorage.setItem('mks-channel', 'sam_reels');
}, ENV.ARP_ADMIN_KEY);
await page.route('**/lib/marketing-schedule.js*', (route) => route.fulfill({
  status: 200, contentType: 'application/javascript', body: fs.readFileSync('lib/marketing-schedule.js', 'utf8')
}));
await page.goto(`${BASE}/audit-dashboard.html#marketing`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#mk-schedule [data-mks-sam-sync]', { timeout: 180000 });
await page.waitForTimeout(2500);

const sync = page.locator('#mk-schedule [data-mks-sam-sync]');
assert.equal(await sync.count(), 1, 'Sync Sam reel plan button missing');
await sync.click();
await page.waitForTimeout(1500);
await runJob();
await page.waitForFunction(() => /OK|FAILED|failed/i.test(document.querySelector('#mks-sam-prog')?.textContent || ''), null, { timeout: 180000 });
const prog = await page.locator('#mks-sam-prog').innerText();
assert.match(prog, /OK/i, `sync did not succeed: ${prog}`);

const after = await snap();
assert.equal(after.assetsOther, before.assetsOther, `other assets changed: ${before.assetsOther} → ${after.assetsOther}`);
assert.equal(after.plOther, before.plOther, `other placements changed: ${before.plOther} → ${after.plOther}`);
assert.equal(after.assetsSam, 145, `Sam reel assets: ${after.assetsSam}`);
assert.equal(after.plSam, 725, `Sam reel placements: ${after.plSam}`);

const e01After = await e01Rows();
assert.equal(e01After.length, 5);
assert.deepEqual(e01After.map(stable), e01Before.map(stable), 'E01 rows changed');

const { data: xmas } = await sb.from('marketing_social_placements').select('step_key, planned_at').eq('property_url', PROP).like('step_key', 'sam-reel|%').gte('planned_at', '2026-12-25T00:00:00Z').lt('planned_at', '2026-12-26T00:00:00Z');
assert.equal((xmas || []).length, 0, `Christmas Day rows: ${JSON.stringify(xmas)}`);

for (const [id, day] of Object.entries(WANT)) {
  const { data } = await sb.from('marketing_social_placements').select('planned_at').eq('property_url', PROP).eq('step_key', `sam-reel|${id}`);
  assert.equal(data.length, 5, `${id} placements`);
  const want = plannedAtLondon(day);
  assert.ok(data.every((r) => r.planned_at === want || londonDay(r.planned_at) === day), `${id} wanted ${day} 18:00 London, got ${JSON.stringify(data.map((r) => r.planned_at))}`);
}

await page.click('#mk-schedule [data-mks-channel="sam_reels"]');
await page.waitForTimeout(1500);
const shot = path.join(DRIVE, 'sam-reels-21dec-3jan.png');
await page.locator('#mk-schedule').screenshot({ path: shot });
fs.copyFileSync(shot, path.join(OUT, 'sam-reels-21dec-3jan.png'));

await browser.close();
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ ok: true, before, after, prog, e01Skipped: 5 }, null, 2));
console.log(JSON.stringify({ ok: true, before, after, prog, shot }, null, 2));
