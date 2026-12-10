/**
 * Q1148: declutter Needs Alan — live before / local after / deployed after.
 *   node scripts/playwright-q1148-declutter-needs-alan.mjs before
 *   node scripts/playwright-q1148-declutter-needs-alan.mjs after-local
 *   node scripts/playwright-q1148-declutter-needs-alan.mjs after
 * Read-only: non-GET APIs refused; local summary uses a write-blocked Supabase client.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';

const MODE = process.argv[2] || 'before';
const BASE = process.env.DASH_BASE || 'https://ai-geo-audit.vercel.app';
const OUT = path.resolve('outputs');
const ENV = Object.fromEntries(fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '').trim()]));
Object.assign(process.env, { SUPABASE_URL: ENV.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: ENV.SUPABASE_SERVICE_ROLE_KEY });
const LOCAL = MODE === 'after-local';
const SNAP = path.join(OUT, `q1148-needs-alan-${MODE}.json`);
const BEFORE = path.join(OUT, 'q1148-needs-alan-before.json');
const BLUR = '#mk-review-table td:first-child, #mk-cust-body, .mk-detail { filter: blur(6px) !important; }';
const FILES = ['marketing-delivery.js', 'marketing-schedule-model.js', 'marketing-schedule-list.js', 'marketing-channels-tile.js', 'marketing-service-mix.js', 'marketing-overview-tiles.js'];
const AUTO = ['gpt-8w-social-2026-11-27-fbig', 'gpt-revised-2026-11-29-fbig', 'gpt-8w-social-2026-12-01-fbig', 'gpt-8w-social-2026-12-02-li', 'gpt-8w-social-2026-12-04-fbig', 'gpt-dec-extra-2026-12-04-residential', 'gpt-commercial-2026-12-07-product', 'gpt-8w-social-2026-12-08-fbig', 'gpt-8w-social-2026-12-09-li'];
const STAY = ['gpt-8w-social-2026-11-30-fbig', 'gpt-commercial-2026-11-30-portrait', 'gpt-revised-2026-12-06-fbig', 'step|2026-12-07|Facebook + Instagram|2026-12-08', 'step|2026-12-07|LinkedIn|2026-12-09'];
const W = new Set(['insert', 'upsert', 'update', 'delete']);
const writes = [];
const refused = [];
const errors = [];
let api = { late_campaign: null, late: [], weekly: [], gbp_scheduled: null, step_status: null };

const inert = () => { const p = new Proxy(() => {}, { get: (_t, k) => (k === 'then' ? (ok) => ok({ data: null, error: { message: 'blocked' } }) : () => p), apply: () => p }); return p; };
function roClient() {
  const sb = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  return new Proxy(sb, {
    get: (t, k) => (k === 'from' ? (tb) => new Proxy(t.from(tb), { get: (x, m) => (W.has(m) ? () => { writes.push(`${tb}.${String(m)}`); return inert(); } : (typeof x[m] === 'function' ? x[m].bind(x) : x[m])) }) : (k === 'rpc' ? (n) => { writes.push(`rpc ${n}`); return inert(); } : (typeof t[k] === 'function' ? t[k].bind(t) : t[k])))
  });
}

const cache = {};
async function local(name) {
  if (cache[name]) return cache[name];
  const ro = roClient();
  if (name === 'board') {
    const { buildStatusBoard } = await import('../lib/marketing/delivery-status-board.mjs');
    cache[name] = JSON.stringify({ ok: true, ...(await buildStatusBoard(ro)) });
  }
  if (name === 'summary') {
    const { buildStrategySummary } = await import('../lib/strategy-summary.mjs');
    cache[name] = JSON.stringify({ ok: true, ...(await buildStrategySummary(ro, 'https://www.alanranger.com', { noBackfill: true, insights: true })) });
  }
  return cache[name];
}

async function openTab(page) {
  await page.addInitScript((k) => {
    sessionStorage.setItem('arp_admin_key', k);
    localStorage.setItem('mks-layout', 'list');
    localStorage.setItem('mks-lrange', '9');
    localStorage.setItem('mks-channel', 'all');
  }, ENV.ARP_ADMIN_KEY);
  await page.route('**/api/**', (route) => {
    if (route.request().method() === 'GET') return route.fallback();
    refused.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"dry_run":true}' });
  });
  if (LOCAL) {
    for (const f of FILES) {
      await page.route(`**/lib/${f}*`, (route) => route.fulfill({
        status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join('lib', f), 'utf8')
      }));
    }
    await page.route('**/api/aigeo/marketing*', async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('action') === 'delivery-status') return route.fulfill({ status: 200, contentType: 'application/json', body: await local('board') });
      return route.fallback();
    });
    await page.route('**/api/aigeo/strategy-summary*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: await local('summary') }));
  }
  await page.goto(`${BASE}/audit-dashboard.html#marketing`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const t = document.querySelector('#mk-overview-tiles');
    return t && t.querySelector('.mko-tile') && /Needs Alan/.test(t.innerText) && !/Loading the overview/.test(t.innerText);
  }, null, { timeout: 180000 });
  await page.waitForFunction(() => document.querySelectorAll('#mk-schedule .mkl-row, #mk-schedule .mkl-tasks li').length > 0, null, { timeout: 120000 });
  await page.waitForTimeout(2000);
  await page.addStyleTag({ content: BLUR });
}

async function pullApi(page) {
  return page.evaluate(async () => {
    const s = await window.stLoadStrategySummary();
    const b = await window.mkLoadDeliveryStatus(false);
    const c = s?.campaign || {};
    const late = [...(c.carried?.late || []), ...(c.weeks || []).flatMap((w) => w.steps || [])]
      .filter((x) => x.state?.status === 'late')
      .map((x) => ({ key: x.key || x.step_key, channel: x.channel, day: x.day || x.scheduled_day }));
    const weekly = (c.campaigns || []).filter((x) => x.kind === 'weekly_email').map((x) => ({
      key: x.campaign_key, send_day: x.send_day, audience: x.audience, covered_by: x.covered_by, stage: x.stage
    }));
    return { late_campaign: c.step_status?.late_campaign ?? null, late, weekly, gbp_scheduled: b?.gbp_scheduled || null, step_status: c.step_status || null };
  });
}

function capture(page) {
  return page.evaluate(() => {
    const txt = (el) => (el?.innerText || '').replace(/\s+/g, ' ').trim();
    const tiles = [...document.querySelectorAll('#mk-overview-tiles .mko-tile')].map((el) => ({
      n: el.querySelector('.mko-num')?.textContent?.trim() || '',
      title: el.querySelector('h3, .mko-title, strong')?.textContent?.trim() || txt(el).slice(0, 40),
      head: el.querySelector('.mko-head')?.textContent?.trim() || '',
      text: txt(el)
    }));
    const needs = tiles.find((t) => /Needs Alan/.test(t.title + t.text)) || null;
    const rows = [...document.querySelectorAll('#mk-schedule .mkl-row')].map((el) => ({
      id: el.getAttribute('data-mkl-item') || '',
      text: txt(el)
    }));
    const gbp = [...document.querySelectorAll('[data-mkch-row], .mkch-row')].map((el) => txt(el)).find((t) => /Google Business/.test(t)) || txt(document.querySelector('[data-mkch]'));
    return {
      needsAlan: needs, tiles: tiles.map((t) => ({ n: t.n, title: t.title, head: t.head, text: t.text.slice(0, 240) })),
      scheduleLv: rows.filter((r) => /localviking|LocalViking|Google Business: \d+ scheduled/i.test(`${r.id} ${r.text}`)).length,
      scheduleZoom: rows.some((r) => /Zoom workshop/.test(r.text)),
      gbpRow: (gbp || '').slice(0, 240),
      alert: txt(document.querySelector('#mk-overview-tiles .mko-alert, .mko-alert'))
    };
  });
}

function lateKeys() {
  return (api.late || []).map((x) => x.key);
}

function checkAfter(snap, before) {
  const late = lateKeys();
  const lvLate = late.filter((k) => String(k).startsWith('gpt-localviking-'));
  assert.equal(lvLate.length, 0, `LocalViking still late: ${lvLate.slice(0, 5)}`);
  assert.equal(snap.scheduleLv, 0, 'LocalViking still on the schedule');
  assert.equal(api.gbp_scheduled?.count ?? 0, 0, 'gbp_scheduled still counting bulk');
  for (const k of AUTO) assert.equal(late.includes(k), false, `${k} still late`);
  for (const k of STAY) {
    if ((before?.late_keys || []).includes(k)) assert.equal(late.includes(k), true, `${k} should stay late`);
  }
  assert.ok(late.some((k) => /\|Google Business\|/.test(k)), 'weekly GBP check missing from late');
  assert.ok(late.some((k) => /Outlook/.test(k)), 'Outlook note missing from late');
  const weeklyAsk = (snap.needsAlan?.text || '').match(/Choose the audience for the weekly email/g) || [];
  assert.equal(weeklyAsk.length, 0, `weekly email still asking: ${snap.needsAlan?.text}`);
  const notes = [];
  if (before) {
    notes.push(`late_campaign ${before.late_campaign} → ${api.late_campaign} (drop ${(before.late_campaign || 0) - (api.late_campaign || 0)})`);
    notes.push(`gbp_scheduled ${before.gbp_scheduled?.count} → ${api.gbp_scheduled?.count}`);
  }
  return notes;
}

const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1700, height: 1100 } });
page.on('pageerror', (e) => errors.push(e.message));
await openTab(page);
const snap = await capture(page);
api = await pullApi(page);
await page.screenshot({ path: path.join(OUT, `q1148-needs-alan-${MODE}.png`), fullPage: false });
await browser.close();

const late = lateKeys();
const out = {
  mode: MODE, late_campaign: api.late_campaign, late_keys: late, weekly: api.weekly,
  gbp_scheduled: api.gbp_scheduled, needsAlan: snap.needsAlan, alert: snap.alert,
  scheduleLv: snap.scheduleLv, gbpRow: snap.gbpRow, tiles: snap.tiles,
  auto_still_late: AUTO.filter((k) => late.includes(k)), stay_missing: STAY.filter((k) => !late.includes(k)),
  lv_late: late.filter((k) => String(k).startsWith('gpt-localviking-')),
  refused, writes: [...new Set(writes)], errors: errors.slice(0, 5)
};
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(SNAP, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ mode: MODE, late_campaign: out.late_campaign, needs: snap.needsAlan?.head || snap.needsAlan?.text?.slice(0, 120), scheduleLv: snap.scheduleLv, gbp_scheduled: out.gbp_scheduled, auto_still_late: out.auto_still_late, stay_missing: out.stay_missing, lv_late: out.lv_late.length, refused: refused.length, writes: writes.length, snap: SNAP }, null, 2));

if (MODE !== 'before') {
  const before = fs.existsSync(BEFORE) ? JSON.parse(fs.readFileSync(BEFORE, 'utf8')) : null;
  const notes = checkAfter(snap, before);
  notes.forEach((n) => console.log(n));
}
assert.equal(errors.length, 0, errors.join(' | '));
if (writes.length) console.log('blocked write attempts (not executed):', writes.join(', '));
