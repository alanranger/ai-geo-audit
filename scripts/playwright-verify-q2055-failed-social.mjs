/**
 * Q2055: overdue scheduled → amber note; failed → red note; restore the test placement.
 *   node scripts/playwright-verify-q2055-failed-social.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { placementStatus } from '../lib/marketing/delivery-status.mjs';

const ENV = Object.fromEntries(fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '').trim()]));
const BASE = process.env.DASH_BASE || 'https://ai-geo-audit.vercel.app';
const DRIVE = 'C:/Users/alan/Google Drive/Claude shared resources/Cursor Outputs for Claude/2055-failed-social';
fs.mkdirSync(DRIVE, { recursive: true });
const sb = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const PROP = 'https://www.alanranger.com';
const KEY = { property_url: PROP, step_key: 'gpt-revised-2027-01-05-fbig', placement: 'instagram_feed' };
const FILES = ['marketing-channels-tile.js', 'marketing-overview-tiles.js', 'marketing-schedule-list.js', 'marketing-channel-defs.js'];

const { data: orig, error: loadErr } = await sb.from('marketing_social_placements').select('*').match(KEY).maybeSingle();
if (loadErr || !orig) throw new Error(`test placement missing: ${loadErr?.message || 'no row'}`);

async function restore() {
  const { error } = await sb.from('marketing_social_placements').update({
    stage: orig.stage, platform_state: orig.platform_state, planned_at: orig.planned_at,
    evidence: orig.evidence, assets: orig.assets, history: orig.history, set_by: orig.set_by, set_at: orig.set_at
  }).match(KEY);
  if (error) throw new Error(`restore failed: ${error.message}`);
}

async function setRow(patch) {
  const { error } = await sb.from('marketing_social_placements').update(patch).match(KEY);
  if (error) throw new Error(`update failed: ${error.message}`);
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1700, height: 1100 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));

async function openDash() {
  await page.addInitScript((k) => sessionStorage.setItem('arp_admin_key', k), ENV.ARP_ADMIN_KEY);
  for (const f of FILES) {
    await page.route(`**/lib/${f}*`, (route) => route.fulfill({
      status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join('lib', f), 'utf8')
    }));
  }
  await page.route('**/api/aigeo/marketing**', async (route) => {
    const req = route.request();
    if (req.method() !== 'GET' || !/action=delivery-status/.test(req.url())) return route.continue();
    const res = await route.fetch();
    const j = await res.json();
    if (Array.isArray(j.placements)) j.placements = j.placements.map((p) => ({ ...p, status: placementStatus(p) }));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(j) });
  });
  await page.goto(`${BASE}/audit-dashboard.html#marketing`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const ig = document.querySelector('[data-mkch-row="instagram"]');
    const h = [...document.querySelectorAll('.mko-title')].find((el) => /Data & alignment health/.test(el.textContent));
    return ig && !/loading/i.test(ig.innerText) && h && !/Loading/.test(h.parentElement?.innerText || '');
  }, { timeout: 180000 });
}

try {
  const threeHoursAgo = new Date(Date.now() - 3 * 3600000).toISOString();
  await setRow({
    stage: 'scheduled',
    platform_state: 'scheduled',
    planned_at: threeHoursAgo,
    evidence: [...(orig.evidence || []), { at: threeHoursAgo, by: 'Cursor Q2055', kind: 'q2055_test', text: 'overdue check' }]
  });
  await openDash();
  const ig1 = await page.locator('[data-mkch-row="instagram"]').innerText();
  assert.match(ig1, /not confirmed published/i);
  const health1 = await page.locator('.mko-tile', { hasText: 'Data & alignment health' }).innerText();
  assert.match(health1, /Social posts failed \/ not confirmed: \d+ \/ [1-9]\d*/);
  await page.locator('#mk-channels').screenshot({ path: path.join(DRIVE, 'tile-6b-unconfirmed.png') });
  await page.locator('.mko-tile', { hasText: 'Data & alignment health' }).screenshot({ path: path.join(DRIVE, 'health-unconfirmed.png') });

  await setRow({
    platform_state: 'failed',
    assets: { ...(orig.assets || {}), editorial: { ...(orig.assets?.editorial || {}), failed_at: threeHoursAgo, failed_reason: 'Failed to publish' } }
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const ig = document.querySelector('[data-mkch-row="instagram"]');
    return ig && /failed to publish/i.test(ig.innerText);
  }, { timeout: 180000 });
  const ig2 = await page.locator('[data-mkch-row="instagram"]').innerText();
  assert.match(ig2, /failed to publish/i);
  assert.doesNotMatch(ig2, /not confirmed published/i);
  const health2 = await page.locator('.mko-tile', { hasText: 'Data & alignment health' }).innerText();
  assert.match(health2, /Social posts failed \/ not confirmed: [1-9]\d* \/ \d+/);
  await page.locator('#mk-channels').screenshot({ path: path.join(DRIVE, 'tile-6b-failed.png') });
  await page.locator('.mko-tile', { hasText: 'Data & alignment health' }).screenshot({ path: path.join(DRIVE, 'health-failed.png') });

  const thrown = errors.filter((t) => /TypeError|Cannot read properties of undefined/i.test(t));
  assert.equal(thrown.length, 0, thrown.join('\n'));

  const recovered = ['alan-121-2026-12-09-coventry-ig', 'gpt-8w-social-2026-11-24-fbig', 'alan-121-2026-12-10-rps-ig'];
  const { data: three } = await sb.from('marketing_social_placements').select('step_key, placement, platform_state, assets').in('step_key', recovered);
  const stillSched = (three || []).filter((p) => ['facebook_feed', 'instagram_feed'].includes(p.placement) && p.assets?.editorial?.recovered_from_failure);
  assert.ok(stillSched.every((p) => p.platform_state === 'scheduled'), 'recovered GPT rows must stay scheduled, not failed');
} finally {
  await restore();
  await browser.close();
}

console.log(JSON.stringify({ ok: true, restored: KEY.step_key }, null, 2));
