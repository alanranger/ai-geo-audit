/**
 * Q1018: marketing schedule display faults — read-only live checks (non-GET APIs dry-run).
 *   node scripts/playwright-marketing-display-faults.mjs before
 *   node scripts/playwright-marketing-display-faults.mjs after-local   (live API + local schedule lib)
 *   node scripts/playwright-marketing-display-faults.mjs after         (deployed files)
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const MODE = process.argv[2] || 'before';
const BASE = process.env.DASH_BASE || 'https://ai-geo-audit.vercel.app';
const OUT = path.resolve('outputs');
const key = fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/).find((l) => l.startsWith('ARP_ADMIN_KEY=')).slice(14).replace(/^"|"$/g, '').trim();
const LOCAL_FILES = [
  'marketing-schedule-model.js', 'marketing-schedule-list.js', 'marketing-schedule.js',
  'marketing-channels-tile.js', 'social-standard/schedule-social.js'
];
const PNM = /Post Instagram Story:.*Pick n Mix Kick-Starter/i;
const CRITIQUE = /gpt-photo-critique-2026-12-/;
const PROPERTY = 'gpt-commercial-2026-12-14-property';
const PNM_STEP = 'gpt-8w-social-2026-12-14-fbig';
const keyOf = (row) => `${row.id}|${row.title}|${row.channel}|${row.badge}`;
let pnmBoard = [];

async function localRoutes(page) {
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
  await page.route('**/api/**', (r) => {
    if (r.request().method() === 'GET') return r.fallback();
    return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"dry_run":true}' });
  });
  if (MODE === 'after-local') await localRoutes(page);
  page.on('response', async (res) => {
    if (!/action=delivery-status/.test(res.url()) || !res.ok()) return;
    const j = await res.json().catch(() => null);
    if (j?.placements) pnmBoard = (j.placements || []).filter((p) => p.step_key === PNM_STEP);
  });
  await page.goto(`${BASE}/audit-dashboard.html#marketing`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#mk-schedule .mkl-row, #mk-schedule .mkl-tasks', { timeout: 150000 });
  await page.waitForFunction(() => !/Loading the week plan|Loading the list/.test(document.querySelector('#mk-schedule')?.textContent || ''), null, { timeout: 150000 });
  await page.waitForTimeout(6000);
}

async function cardSnapshot(page) {
  return page.evaluate(() => {
    const txt = (el, sel) => el.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() || '';
    const rows = [...document.querySelectorAll('#mk-schedule .mkl-row[data-mkl-item]')].map((el) => ({
      id: el.getAttribute('data-mkl-item') || '',
      title: txt(el, '.mkl-c b'),
      channel: txt(el, '.mkl-c small'),
      badge: txt(el, '.mkl-st'),
      when: el.querySelector('.mkl-w')?.innerText?.replace(/\s+/g, ' ').trim() || '',
      day: el.closest('.mkl-day')?.querySelector('.mkl-d')?.innerText?.replace(/\s+/g, ' ').trim() || ''
    }));
    const tasks = [...document.querySelectorAll('#mk-schedule .mkl-tasks li')].map((el) => el.innerText.replace(/\s+/g, ' ').trim());
    const scripts = [...document.querySelectorAll('script[src*="marketing-schedule"], script[src*="marketing-channels"], script[src*="schedule-social"]')].map((s) => s.getAttribute('src'));
    return { rows, tasks, scripts };
  });
}

function checkAfter(snap, before) {
  const notes = [];
  const property = snap.rows.filter((r) => r.id.includes(PROPERTY));
  const fbig = property.filter((r) => r.id.startsWith('fbig|') || /Facebook/.test(r.channel));
  const li = property.filter((r) => r.id.startsWith('linkedin|') || /^LinkedIn/.test(r.channel));
  assert.ok(fbig.some((r) => /4 JAN/i.test(r.day)), `property FB/IG on 4 Jan, got ${JSON.stringify(fbig)}`);
  assert.ok(li.some((r) => /14 DEC/i.test(r.day)), `property LinkedIn on 14 Dec, got ${JSON.stringify(li)}`);
  notes.push(`property fbig=${fbig.map((r) => r.day).join('|')} li=${li.map((r) => r.day).join('|')}`);

  const pnmTasks = snap.tasks.filter((t) => PNM.test(t));
  if (pnmTasks.length) notes.push(`PnM Kick-Starter story task still present (GPT cancel not landed): ${pnmTasks[0]}`);
  else notes.push('no PnM Kick-Starter story task');
  const pnmCards = snap.rows.filter((r) => r.id.includes(PNM_STEP));
  assert.equal(pnmCards.length, 0, `PnM campaign card still shown: ${JSON.stringify(pnmCards)}`);
  notes.push('no PnM 14 Dec campaign card');
  if (pnmBoard.length) {
    notes.push(`board ${pnmBoard.map((p) => `${p.placement}:${p.platform_state || 'no-platform_state'}/${p.status?.code}`).join(', ')}`);
    assert.ok(pnmBoard.every((p) => p.platform_state === 'cancelled' || p.status?.code === 'cancelled'), 'dashboard must see platform_state cancelled, not only stage');
  }

  const critique = snap.rows.filter((r) => CRITIQUE.test(r.id) && r.id.startsWith('fbig|'));
  assert.equal(critique.length, 5, `five critique FB/IG cards, got ${critique.length}: ${critique.map((r) => r.id).join(', ')}`);
  for (const r of critique) {
    assert.match(r.channel, /Facebook · Instagram/);
    assert.doesNotMatch(r.channel, / · Story/);
    const n = (r.when.match(/scheduled post/gi) || []).length;
    assert.equal(n, 2, `${r.id} links: ${r.when}`);
  }

  let unexpectedGone = [];
  let unexpectedAdded = [];
  if (before?.rows) {
    const beforeKeys = new Set(before.rows.map(keyOf));
    const afterKeys = new Set(snap.rows.map(keyOf));
    const gone = [...beforeKeys].filter((k) => !afterKeys.has(k));
    const added = [...afterKeys].filter((k) => !beforeKeys.has(k));
    notes.push(`gone=${gone.length} added=${added.length}`);
    unexpectedGone = gone.filter((k) => !/Kick-Starter|gpt-8w-social-2026-12-14-fbig|Story/.test(k) && !k.includes(PROPERTY) && !CRITIQUE.test(k));
    unexpectedAdded = added.filter((k) => !k.includes(PROPERTY) && !CRITIQUE.test(k) && !/Kick-Starter/.test(k));
    if (unexpectedGone.length || unexpectedAdded.length) {
      notes.push(`other-card drift gone=${JSON.stringify(unexpectedGone.slice(0, 8))} added=${JSON.stringify(unexpectedAdded.slice(0, 8))}`);
    }
  }
  return { pnmStillThere: pnmTasks.length > 0, notes, unexpectedGone, unexpectedAdded };
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1700, height: 1400 } });
page.on('pageerror', (e) => console.error('pageerror', e.message));
await openList(page);
const snap = await cardSnapshot(page);
fs.mkdirSync(OUT, { recursive: true });
const snapPath = path.join(OUT, `marketing-display-faults-${MODE}-snapshot.json`);
fs.writeFileSync(snapPath, JSON.stringify(snap, null, 2));
await page.locator('#mk-schedule').screenshot({ path: path.join(OUT, `marketing-display-faults-${MODE}-1700px.png`) }).catch(() => {});
console.log(`${MODE}: ${snap.rows.length} rows, ${snap.tasks.length} tasks → ${snapPath}`);
console.log('scripts', (snap.scripts || []).join(' | '));

if (MODE === 'after' || MODE === 'after-local') {
  const beforePath = path.join(OUT, 'q1035-schedule-before.json');
  const altBefore = path.join(OUT, 'marketing-display-faults-after-snapshot.json');
  const before = fs.existsSync(beforePath) ? JSON.parse(fs.readFileSync(beforePath, 'utf8'))
    : (fs.existsSync(altBefore) ? JSON.parse(fs.readFileSync(altBefore, 'utf8')) : null);
  const { pnmStillThere, notes } = checkAfter(snap, before);
  console.log(notes.join('\n'));
  if (pnmStillThere) {
    console.log('RERUN: GPT cancellation of PnM Kick-Starter rows has not landed yet.');
    process.exitCode = 2;
  }
}
await browser.close();
