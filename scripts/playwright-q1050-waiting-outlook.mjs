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
const BLUR = '#mk-review-table td:first-child, #mk-cust-body, .mk-detail, .mks-brief textarea, .mks-panel textarea { filter: blur(6px) !important; }';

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
  const h = document.getElementById('mk-waiting');
  return h && /Waiting on you/.test(h.textContent || '') && !h.querySelector('.mkw-skel');
}, null, { timeout: 180000 });
await page.waitForTimeout(1500);
await page.addStyleTag({ content: BLUR });

const snap = await page.evaluate((hayRe) => {
  const rows = [...document.querySelectorAll('#mk-waiting tbody tr')].map((tr) => {
    const tds = [...tr.querySelectorAll('td')];
    return {
      due: tds[0]?.innerText.replace(/\s+/g, ' ').trim() || '',
      what: tds[1]?.innerText.replace(/\s+/g, ' ').trim() || '',
      channel: tds[2]?.innerText.replace(/\s+/g, ' ').trim() || '',
      open: !!tr.querySelector('[data-mks-item]'),
      fallback: !!tr.querySelector('[data-mkw-go]')
    };
  });
  const hay = rows.find((r) => new RegExp(hayRe, 'i').test(r.what));
  return { count: rows.length, rows, hay };
}, HAY.source);

assert.ok(snap.hay, `Hay Woods missing from Waiting. rows=${snap.rows.map((r) => r.what).join(' | ')}`);
assert.match(snap.hay.due, /Mon 14 Dec/i);
assert.equal(snap.hay.open, true, 'Open · Done must bind data-mks-item (ready pack), not campaign-host fallback');

await page.locator('#mk-waiting').screenshot({ path: path.join(OUT, 'q1050-waiting-hay-woods.png') });

const hayBtn = page.locator('#mk-waiting tbody tr').filter({ hasText: HAY }).locator('[data-mks-item]');
await hayBtn.click();
await page.waitForSelector('.mks-brief textarea, .mks-panel textarea, textarea[readonly]', { timeout: 30000 });
const brief = await page.evaluate(() => {
  const ta = document.querySelector('.mks-brief textarea') || document.querySelector('.mks-panel textarea') || document.querySelector('textarea[readonly]');
  const t = ta?.value || '';
  return { subjects: (t.match(/^Subject:/gim) || []).length, ready: /APPROVED\s*\/\s*READY/i.test(t), len: t.length };
});
assert.equal(brief.subjects, 6, `six Subject lines, got ${brief.subjects}`);
assert.equal(brief.ready, true);

const extras = snap.rows.filter((r) => r.channel === 'Outlook' && !HAY.test(r.what)).map((r) => `${r.due} ${r.what}`);
const out = { count: snap.count, hay: snap.hay, brief: { subjects: brief.subjects, ready: brief.ready, len: brief.len }, extras, blocked, others: snap.rows.filter((r) => !HAY.test(r.what)).map((r) => ({ due: r.due, what: r.what, channel: r.channel })) };
fs.writeFileSync(path.join(OUT, 'q1050-waiting-hay-woods.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
if (blocked.length) console.log('blocked writes', blocked.join(', '));
await browser.close();
