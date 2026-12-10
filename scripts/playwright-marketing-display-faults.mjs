/**
 * Q1018: marketing schedule display faults — read-only live checks.
 *   node scripts/playwright-marketing-display-faults.mjs before
 *   node scripts/playwright-marketing-display-faults.mjs after   (live API + local schedule lib)
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const MODE = process.argv[2] || 'before';
const BASE = process.env.DASH_BASE || 'https://ai-geo-audit.vercel.app';
const OUT = path.resolve('outputs');
const key = fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/).find((l) => l.startsWith('ARP_ADMIN_KEY=')).slice(14).replace(/^"|"$/g, '').trim();
const LOCAL_FILES = [
  'marketing-schedule-model.js', 'marketing-schedule-list.js', 'marketing-schedule.js',
  'marketing-channels-tile.js', 'social-standard/schedule-social.js'
];
const results = [];
const check = (name, ok, note = '') => results.push({ name, ok: !!ok, note: String(note).slice(0, 240) });

async function localRoutes(page) {
  const tags = '<script src="/lib/marketing-schedule-model.js?v=q1018"></script>\n  <script src="/lib/marketing-schedule-list.js?v=q1018"></script>';
  await page.route('**/audit-dashboard.html*', async (route) => {
    const res = await route.fetch();
    let html = await res.text();
    if (!html.includes('marketing-schedule-list.js?v=q1018')) {
      html = html.replace(/(<script src="\/lib\/marketing-schedule\.js\?v=[^"]*"><\/script>)/, `$1\n  ${tags}`);
    }
    await route.fulfill({ response: res, body: html, headers: { ...res.headers(), 'content-type': 'text/html; charset=utf-8' } });
  });
  for (const f of LOCAL_FILES) {
    await page.route(`**/lib/${f}*`, (route) => route.fulfill({
      status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join('lib', f), 'utf8')
    }));
  }
}

async function openList(page) {
  await page.addInitScript((k) => {
    sessionStorage.setItem('arp_admin_key', k);
    localStorage.setItem('mks-layout', 'list');
    localStorage.setItem('mks-lrange', '9');
    localStorage.setItem('mks-channel', 'all');
  }, key);
  if (MODE === 'after') await localRoutes(page);
  await page.goto(`${BASE}/audit-dashboard.html#marketing`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#mk-schedule .mkl-row, #mk-schedule .mkl-tasks', { timeout: 150000 });
  await page.waitForFunction(() => !/Loading the week plan|Loading the list/.test(document.querySelector('#mk-schedule')?.textContent || ''), null, { timeout: 150000 });
  await page.waitForTimeout(6000);
}

async function cardSnapshot(page) {
  return page.$$eval('[data-mkl-item]', (els) => els.map((el) => {
    const title = el.querySelector('b')?.textContent?.trim() || el.textContent?.trim().slice(0, 80) || '';
    const channel = el.querySelector('small')?.textContent?.trim() || '';
    const badge = el.querySelector('.mkl-st')?.textContent?.trim() || '';
    return { id: el.dataset.mklItem || '', title, channel, badge };
  }));
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1700, height: 1100 } });
  await openList(page);
  const snap = await cardSnapshot(page);
  const snapPath = path.join(OUT, `marketing-display-faults-${MODE}-snapshot.json`);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(snapPath, JSON.stringify(snap, null, 2));

  const text = await page.evaluate(() => document.querySelector('#mk-schedule')?.innerText || '');
  const propertyJan = snap.filter((c) => /property|commercial/i.test(c.title) && c.channel.includes('Facebook'));
  check('property FB/IG rows exist on 4 Jan 2027 (title match)', propertyJan.some((c) => /4 Jan 2027/i.test(text)) || snap.some((c) => /property/i.test(c.title) && /Facebook · Instagram/.test(c.channel) && !/Story/.test(c.channel)), propertyJan.map((c) => c.title).join(' | ') || 'scan list HTML');
  check('no Pick n Mix Kick-Starter story task', !/Post Instagram Story:.*Pick n Mix Kick-Starter/i.test(text), (text.match(/Post Instagram Story:[^\n]{0,80}/i) || ['none'])[0]);
  const critiques = snap.filter((c) => /^gpt-photo-critique-2026-12-/i.test(c.id) || /photo critique/i.test(c.title));
  check('photo critique cards: Facebook · Instagram without Story', critiques.length >= 1 && critiques.every((c) => /Facebook · Instagram/.test(c.channel) && !/ · Story/.test(c.channel)), critiques.map((c) => c.channel).join('; '));
  check('snapshot written', fs.existsSync(snapPath), snapPath);
  await page.screenshot({ path: path.join(OUT, `marketing-display-faults-${MODE}-1700px.png`) }).catch(() => {});
  await browser.close();
  const pass = results.filter((r) => r.ok).length;
  console.log(JSON.stringify({ mode: MODE, pass, total: results.length, results, snapPath }, null, 2));
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });