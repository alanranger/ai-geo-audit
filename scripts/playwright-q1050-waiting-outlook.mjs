/**
 * Q1050: Hay Woods Outlook note in Waiting on you (read-only; non-GET APIs dry-run).
 *   node scripts/playwright-q1050-waiting-outlook.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const BASE = process.env.DASH_BASE || 'https://ai-geo-audit.vercel.app';
const OUT = path.resolve('outputs');
const ENV = Object.fromEntries(fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '').trim()]));
const HAY = /Hay Woods/i;
const BLUR = '#mk-review-table td:first-child, #mk-cust-body, .mk-detail, .mks-brief textarea, #mks-panel textarea { filter: blur(6px) !important; }';

fs.mkdirSync(OUT, { recursive: true });
const blocked = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1700, height: 1100 } });
page.on('pageerror', (e) => console.error('pageerror', e.message));
await page.addInitScript((k) => sessionStorage.setItem('arp_admin_key', k), ENV.ARP_ADMIN_KEY);
await page.route('**/api/**', (r) => {
  if (r.request().method() === 'GET') return r.fallback();
  blocked.push(`${r.request().method()} ${new URL(r.request().url()).pathname}`);
  return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"dry_run":true}' });
});
await page.goto(`${BASE}/audit-dashboard.html#marketing`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => {
  const hay = [...document.querySelectorAll('#mk-waiting tbody tr')].find((tr) => /Hay Woods/i.test(tr.textContent || ''));
  return !!hay?.querySelector('[data-mks-item]');
}, null, { timeout: 180000 });
const STEP_KEY = 'step|2026-12-07|Outlook personal notes|2026-12-07';
await page.waitForFunction((key) => {
  const b = window.stStepControls?.(key)?.brief || '';
  return /APPROVED\s*\/\s*READY/i.test(b) && (b.match(/Subject:/gi) || []).length >= 6;
}, STEP_KEY, { timeout: 180000 });
await page.addStyleTag({ content: BLUR });

const snap = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('#mk-waiting tbody tr')].map((tr) => {
    const tds = [...tr.querySelectorAll('td')];
    return {
      due: tds[0]?.innerText.replace(/\s+/g, ' ').trim() || '',
      what: tds[1]?.innerText.replace(/\s+/g, ' ').trim() || '',
      channel: tds[2]?.innerText.replace(/\s+/g, ' ').trim() || '',
      open: !!tr.querySelector('[data-mks-item]')
    };
  });
  return { count: rows.length, rows, hay: rows.find((r) => /Hay Woods/i.test(r.what)) };
});

assert.ok(snap.hay, `Hay Woods missing. rows=${snap.rows.map((r) => r.what).join(' | ')}`);
assert.match(snap.hay.due, /Mon 14 Dec/i);
assert.equal(snap.hay.open, true, 'Open · Done must bind data-mks-item');
await page.locator('#mk-waiting').screenshot({ path: path.join(OUT, 'q1050-waiting-hay-woods.png') });

await page.locator('#mk-waiting tbody tr').filter({ hasText: HAY }).locator('[data-mks-item]').click();
await page.waitForSelector('#mks-panel .mks-brief textarea', { state: 'attached', timeout: 30000 });
const pack = await page.evaluate(() => {
  document.querySelectorAll('#mks-panel details').forEach((d) => { d.open = true; });
  const t = [...document.querySelectorAll('#mks-panel textarea')].map((ta) => ta.value || '').sort((a, b) => b.length - a.length)[0] || '';
  return { subjects: (t.match(/Subject:/gi) || []).length, ready: /APPROVED\s*\/\s*READY/i.test(t), len: t.length };
});
assert.equal(pack.subjects, 6, `six Subject lines, got ${pack.subjects}`);
assert.equal(pack.ready, true);
await page.locator('#mks-panel').screenshot({ path: path.join(OUT, 'q1050-waiting-hay-woods-open.png') });

const extras = snap.rows.filter((r) => r.channel === 'Outlook' && !HAY.test(r.what)).map((r) => `${r.due} ${r.what}`);
const out = { count: snap.count, hay: snap.hay, brief: pack, extras, blocked, others: snap.rows.filter((r) => !HAY.test(r.what)).map((r) => ({ due: r.due, what: r.what, channel: r.channel })) };
fs.writeFileSync(path.join(OUT, 'q1050-waiting-hay-woods.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
if (blocked.length) console.log('blocked writes', blocked.join(', '));
await browser.close();
