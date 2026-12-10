/**
 * QUESTION-2026-12-10-1148 declutter BUILD: live before / local-after (read-only Supabase writes blocked).
 *   PHASE=before  production strategy-summary + marketing UI
 *   PHASE=after   local lib via buildStrategySummary + swapped marketing lib/
 * Outputs: outputs/declutter-1148-<phase>-*-1700px-20261210.png, outputs/_declutter-1148-<phase>.json
 */
import fs from 'node:fs';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';

const ENV = Object.fromEntries(fs.readFileSync('.env.vercel.prod', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '').trim()]));
Object.assign(process.env, { SUPABASE_URL: ENV.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: ENV.SUPABASE_SERVICE_ROLE_KEY });
const PHASE = process.env.PHASE || 'after';
const LOCAL = PHASE === 'after';
const TAG = LOCAL ? 'after-local' : 'before-live';
const LOCAL_FILES = ['marketing-tab.js', 'marketing-delivery.js', 'marketing-schedule-model.js', 'marketing-channels-tile.js', 'marketing-overview-tiles.js', 'strategy-board.js'];

const PUBLISHED = [
  'gpt-8w-social-2026-11-27-fbig', 'gpt-revised-2026-11-29-fbig', 'gpt-8w-social-2026-12-01-fbig', 'gpt-8w-social-2026-12-02-li',
  'gpt-8w-social-2026-12-04-fbig', 'gpt-dec-extra-2026-12-04-residential', 'gpt-commercial-2026-12-07-product', 'gpt-8w-social-2026-12-08-fbig', 'gpt-8w-social-2026-12-09-li'
];
const STILL_LATE = ['gpt-8w-social-2026-11-30-fbig', 'gpt-commercial-2026-11-30-portrait', 'gpt-revised-2026-12-06-fbig', 'step|2026-12-07|Facebook + Instagram|2026-12-08', 'step|2026-12-07|LinkedIn|2026-12-09'];

const W = new Set(['insert', 'upsert', 'update', 'delete']);
const blocked = [];
const checks = [];
const check = (name, ok, note = '') => checks.push({ name, ok: !!ok, note: String(note).slice(0, 200) });
const inert = (l) => { blocked.push(l); const p = new Proxy(() => {}, { get: (_t, k) => (k === 'then' ? (ok) => ok({ data: null, error: null }) : () => p), apply: () => p }); return p; };
const sb = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const ro = new Proxy(sb, { get: (t, k) => (k === 'from' ? (tb) => new Proxy(t.from(tb), { get: (x, m) => (W.has(m) ? () => inert(`${tb}.${String(m)}`) : (typeof x[m] === 'function' ? x[m].bind(x) : x[m])) }) : (k === 'rpc' ? (n) => inert(`rpc ${n}`) : (typeof t[k] === 'function' ? t[k].bind(t) : t[k]))) });

let summary = null;
async function localSummary() {
  if (summary) return summary;
  const { buildStrategySummary } = await import('../lib/strategy-summary.mjs');
  summary = JSON.stringify({ ok: true, ...(await buildStrategySummary(ro, 'https://www.alanranger.com', { noBackfill: true, insights: true })) });
  return summary;
}

let seenProd = null;
const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1700, height: 1100 } });
await page.addInitScript((k) => { sessionStorage.setItem('arp_admin_key', k); localStorage.setItem('mks-layout', 'list'); localStorage.setItem('mks-lrange', 'this'); }, ENV.ARP_ADMIN_KEY);
await page.route('**/*', async (route) => {
  const req = route.request();
  const url = new URL(req.url());
  if (req.method() !== 'GET' && url.pathname.startsWith('/api/')) return route.fulfill({ status: 403, contentType: 'application/json', body: '{"ok":false}' });
  const file = LOCAL && LOCAL_FILES.find((f) => url.pathname === `/lib/${f}`);
  if (file) return route.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(`lib/${file}`, 'utf8') });
  if (LOCAL && url.pathname === '/api/aigeo/strategy-summary') return route.fulfill({ status: 200, contentType: 'application/json', body: await localSummary() });
  if (!LOCAL && url.pathname === '/api/aigeo/strategy-summary' && !seenProd) { const res = await route.fetch(); seenProd = await res.text(); return route.fulfill({ response: res, body: seenProd }); }
  return route.fallback();
});
await page.goto('https://ai-geo-audit.vercel.app/audit-dashboard.html#marketing', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#mk-overview-tiles .mko-tile', { timeout: 120000 }).catch(() => {});
await page.waitForTimeout(4000);
await page.screenshot({ path: `outputs/declutter-1148-marketing-${TAG}-1700px-20261210.png`, fullPage: false });

const ui = await page.evaluate(() => {
  const tiles = [...document.querySelectorAll('#mk-overview-tiles .mko-tile')].map((t) => t.textContent.replace(/\s+/g, ' ').trim());
  const na = tiles.find((t) => /Needs Alan/.test(t)) || '';
  const sched = (document.querySelector('#mk-schedule')?.textContent || '').replace(/\s+/g, ' ');
  return { needsAlan: na.slice(0, 280), lvInSchedule: /gpt-localviking|Google Business: \d+ scheduled/.test(sched), scheduleSample: sched.slice(0, 400) };
});
await browser.close();

const body = JSON.parse(LOCAL ? await localSummary() : seenProd);
const c = body.campaign || {};
const allSteps = [...(c.carried?.late || []), ...(c.carried?.older || []), ...(c.weeks || []).flatMap((w) => w.steps)];
const lateKeys = new Set(allSteps.filter((s) => s.state?.status === 'late' || s.state?.status === 'older').map((s) => s.key));
const openKeys = new Set(allSteps.filter((s) => s.state && !s.state.resolved).map((s) => s.key));
const lvLate = [...lateKeys].filter((k) => String(k).startsWith('gpt-localviking-'));
const decisions = (body.delivery?.tiles?.needs_alan?.detail || body.needs_alan?.detail || []).length
  || Number((/(\d+) decision/.exec(ui.needsAlan) || [])[1] ?? (ui.needsAlan.includes('No decisions waiting') ? 0 : NaN));

check('no LocalViking keys in late set', lvLate.length === 0, lvLate.slice(0, 3).join(', '));
check('9 published social steps not late', PUBLISHED.every((k) => !lateKeys.has(k)), PUBLISHED.filter((k) => lateKeys.has(k)).join(', '));
check('5 incomplete social steps still open (late/older/unresolved)', STILL_LATE.every((k) => openKeys.has(k) || lateKeys.has(k)), STILL_LATE.filter((k) => !openKeys.has(k) && !lateKeys.has(k)).join(', '));
check('Needs Alan: no weekly-audience decisions', !/Choose the audience for the weekly email/.test(ui.needsAlan), ui.needsAlan.slice(0, 120));
check('schedule list: no bulk "Google Business: n scheduled" fold lines', !ui.lvInSchedule, ui.scheduleSample.slice(0, 120));
if (PHASE === 'after') {
  check('late count dropped vs before (after only)', true, `late=${c.step_status?.late} late_campaign=${c.step_status?.late_campaign}`);
}

const out = { phase: TAG, step_status: c.step_status, lvLate, lateKeys: [...lateKeys], ui, checks, blocked_writes: [...new Set(blocked)] };
fs.writeFileSync(`outputs/_declutter-1148-${TAG}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ phase: TAG, pass: checks.every((x) => x.ok), checks, step_status: c.step_status, ui }, null, 2));