/**
 * Squarespace email-report collector (runs on Alan's PC, dedicated browser profile — never his everyday browser).
 *
 *   npm run marketing:collector-login      once: opens a window, Alan signs in to Squarespace himself (password is never
 *                                          typed or stored by this script); close the window when the dashboard shows
 *   npm run marketing:collector            daily (scheduled task): send meter + sent-campaign totals + recipient events
 *                                          for recent campaigns and any not yet complete (resumes where it stopped)
 *   npm run marketing:collector-backfill   every sent campaign's recipient events (checkpoint per campaign; re-runnable)
 *   npm run marketing:list-jobs            every 5 min (scheduled task): runs any "Load into Squarespace list" the
 *                                          dashboard queued — consent checked by the dashboard before and after —
 *                                          and an approved clean-up manifest (Squarespace opt-out, 25 per batch)
 *   npm run marketing:collector -- --scheduled   send meter + Squarespace's Scheduled tab only (also hourly from --jobs)
 *   add --dry to read without posting (prints counts only)
 *   live repair-queue test only (acts on "ARP | TEST |" lists, ignored for any other list):
 *     --jobs --test-abort-undo    stop after the after-check, before the load's own undo (as a crash would)
 *     --jobs --test-fail-repair   make this run's repair attempt fail before the opt-out (recorded; next run retries)
 *
 * Posts to /api/aigeo/marketing (action=collector) with the admin key from this machine's env files. Expired login,
 * a changed Squarespace response or an interrupted run is reported as a stale / failed run, never as zero.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { listDrafts, listScheduled, listSent, PAGE_HELPERS, readEventUsers, readMeter, readSummary } from './page-reads.mjs';
import { consentStatus, createList, csvSwitchedOn, optOut, readLists, subscribedTotal, uploadCsv } from './page-writes.mjs';
import { collectQueueJob } from '../../lib/marketing/collect-queue.mjs';
import { cleanupExecJob } from '../../lib/marketing/cleanup-runner.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PROFILE = path.join(process.env.LOCALAPPDATA || os.homedir(), 'AlanRanger', 'sqs-collector-profile');
const SITE = 'https://alan-ranger.squarespace.com/config/marketing/campaigns';
const API = `${process.env.MARKETING_API_BASE || 'https://ai-geo-audit.vercel.app'}/api/aigeo/marketing`;
const args = new Set(process.argv.slice(2));
const DRY = args.has('--dry');
const RECENT_DAYS = 45;
const EVENT_TYPES = ['DELIVERED', 'OPENED', 'CLICKED', 'UNSUBSCRIBED'];
const RELOGIN = 'Squarespace login expired: in the AI GEO Audit folder run "npm run marketing:collector-login", sign in with Google in the Chrome window, then close it';

function adminKey() {
  if (process.env.ARP_ADMIN_KEY) return process.env.ARP_ADMIN_KEY;
  for (const f of ['.env.local', '.env.vercel.prod']) {
    const file = path.join(ROOT, f);
    if (!fs.existsSync(file)) continue;
    const line = fs.readFileSync(file, 'utf8').split(/\r?\n/).find((l) => l.startsWith('ARP_ADMIN_KEY='));
    if (line) return line.slice('ARP_ADMIN_KEY='.length).replace(/^"|"$/g, '').trim();
  }
  throw new Error('ARP_ADMIN_KEY not found in env or .env files');
}

async function api(method, body, query = '') {
  if (DRY && method === 'POST') return { ok: true, dry: true };
  const r = await fetch(`${API}${query}`, { method, headers: { 'Content-Type': 'application/json', 'x-arp-admin-key': adminKey() }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error(`api ${r.status}: ${j.error || 'failed'}`);
  return j;
}
const post = (kindOf, data) => api('POST', { action: 'collector', kind_of: kindOf, data });

/** Same installed Chrome as the sign-in window (a profile written by one Chrome build must be read by the same build). */
async function openSite(headless) {
  fs.mkdirSync(PROFILE, { recursive: true });
  const ctx = await chromium.launchPersistentContext(PROFILE, { headless, channel: 'chrome', viewport: { width: 1280, height: 900 } }).catch((err) => {
    throw new Error(/lock|in use|already/i.test(String(err?.message)) ? 'PROFILE_IN_USE: close the Squarespace sign-in window, then run again' : `CHROME_LAUNCH: ${String(err?.message || err).split('\n')[0]}`);
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 90000 });
  return { ctx, page };
}

function installedChrome() {
  const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  return roots.map((r) => path.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe')).find((p) => fs.existsSync(p)) || null;
}

/**
 * Google refuses sign-in in a browser started under automation (Playwright adds --enable-automation / --no-sandbox and
 * sets navigator.webdriver). So the one-time sign-in opens Alan's normal installed Chrome on the collector's own profile
 * folder with no automation flags and nothing attached; the scheduled runs later reuse the session saved in that folder.
 */
function loginLaunch() {
  const exe = installedChrome();
  if (!exe) throw new Error('Google Chrome is not installed in the usual place');
  return { exe, args: [`--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check', SITE] };
}

async function login() {
  fs.mkdirSync(PROFILE, { recursive: true });
  const { exe, args } = loginLaunch();
  console.log('A normal Chrome window is opening on the collector\'s own profile (not your everyday Chrome).');
  console.log('Sign in to Squarespace there (Google sign-in is fine; this script never sees or types your password).');
  console.log('When the Email Campaigns page shows, close that Chrome window.');
  const child = spawn(exe, args, { stdio: 'ignore' });
  await new Promise((resolve) => child.on('exit', resolve));
  await new Promise((resolve) => setTimeout(resolve, 2000));
  const { ctx, page } = await openSite(true);
  const ok = await signedIn(page).catch(() => false);
  await ctx.close();
  console.log(ok ? 'Signed in: the session is saved for the nightly collector.' : 'Not signed in yet: run npm run marketing:collector-login again and finish the sign-in before closing the window.');
}

async function signedIn(page) {
  await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {});
  if (!/alan-ranger\.squarespace\.com\/config/.test(page.url())) return false;
  await page.evaluate(PAGE_HELPERS);
  return page.evaluate(() => window.__arpGet('/api/newsletters/v1.0/composer/billing/billing-state').then(() => true, () => false));
}

function pickEventTargets(sent, state, backfill) {
  const done = new Map(state.map((s) => [s.email_id, s]));
  const recent = Date.now() - RECENT_DAYS * 86400000;
  return sent.filter((c) => backfill ? !done.get(c.email_id)?.events_complete : (Date.parse(c.sent_on) >= recent || !done.get(c.email_id)?.events_complete))
    .sort((a, b) => String(b.sent_on).localeCompare(String(a.sent_on)));
}

async function campaignEvents(page, c, summary) {
  const rows = [];
  for (const type of EVENT_TYPES) rows.push(...await page.evaluate(readEventUsers, { emailId: c.email_id, type }));
  for (const u of summary.url_clicks) rows.push(...await page.evaluate(readEventUsers, { emailId: c.email_id, type: 'CLICKED', url: u.url }));
  const delivered = rows.filter((r) => r.event_type === 'DELIVERED').length;
  if (delivered !== summary.delivered) throw new Error(`INCOMPLETE delivered list for ${c.email_id}: ${delivered}/${summary.delivered}`);
  return rows;
}

async function postEvents(emailId, rows) {
  for (let i = 0; i < rows.length; i += 2000) await post('events', { email_id: emailId, events: rows.slice(i, i + 2000), complete: i + 2000 >= rows.length });
  if (!rows.length) await post('events', { email_id: emailId, events: [], complete: true });
}

const eta = (t0, done, total) => (done ? Math.round(((Date.now() - t0) / done) * (total - done) / 60000) : null);

/**
 * Squarespace's Scheduled tab (read-only), as its own run ("collector:scheduled"). Only a complete read is posted; a
 * failure is recorded on the run and nothing is sent to the dashboard, so no reservation is released.
 */
async function readScheduled(page) {
  const { run_id: runId } = DRY ? { run_id: null } : await post('run', { kind: 'collector:scheduled', host: os.hostname() });
  try {
    const read = await page.evaluate(listScheduled);
    const r = await post('scheduled', { ...read, run_id: runId });
    const summary = { scheduled: read.emails.length, read_at: read.read_at, ...(r.dry ? {} : r), drafts: await readDrafts(page, runId) };
    await post('run', { run_id: runId, status: 'ok', session_ok: true, summary });
    console.log(`scheduled: ${JSON.stringify(DRY ? read.emails.map((e) => ({ email_id: e.email_id, scheduled_for: e.scheduled_for, lists: e.mailing_list_ids.length, recipients: e.recipients, basis: e.recipients_basis })) : summary)}`);
    return summary;
  } catch (err) {
    const msg = String(err?.message || err);
    const expired = /SESSION_EXPIRED/.test(msg);
    await post('run', { run_id: runId, status: expired ? 'stale' : 'failed', session_ok: !expired, error: expired ? RELOGIN : msg }).catch(() => {});
    console.error(`scheduled read: ${expired ? RELOGIN : msg}`);
    return null;
  }
}

/** Squarespace Drafts (read-only) in the same run; a failure is noted on the run summary and nothing is posted. */
async function readDrafts(page, runId) {
  try {
    const read = await page.evaluate(listDrafts);
    const r = await post('drafts', { ...read, run_id: runId });
    if (DRY) console.log(`drafts: ${JSON.stringify(read.drafts.map((x) => ({ email_id: x.email_id, subject: x.subject, lists: x.mailing_list_ids.length })))}`);
    return r.dry ? { read: read.drafts.length } : r;
  } catch (err) {
    console.error(`drafts read: ${String(err?.message || err)}`);
    return { failed: String(err?.message || err).slice(0, 200) };
  }
}

/** Squarespace's Sent list + report totals for new campaigns and those sent in the last `days` (read-only). */
async function postSent(page, days) {
  const sent = await page.evaluate(listSent);
  const state = DRY ? [] : (await api('GET', null, '?action=collector-state')).campaigns;
  const known = new Set(state.map((s) => s.email_id));
  const summaries = new Map();
  const refresh = sent.filter((c) => !known.has(c.email_id) || Date.parse(c.sent_on) >= Date.now() - days * 86400000);
  for (const c of refresh) summaries.set(c.email_id, { ...c, ...(await page.evaluate(readSummary, c.email_id)) });
  for (let i = 0; i < refresh.length; i += 25) await post('campaigns', { campaigns: refresh.slice(i, i + 25).map((c) => summaries.get(c.email_id)) });
  return { sent, state, summaries, refresh };
}

async function collect(page, runId, backfill, maxMinutes) {
  const meter = await page.evaluate(readMeter);
  await post('meter', { ...meter, run_id: runId });
  const scheduled = await readScheduled(page);
  const { sent, state, summaries, refresh } = await postSent(page, RECENT_DAYS);
  const targets = pickEventTargets(sent, state, backfill);
  const t0 = Date.now();
  let done = 0;
  let events = 0;
  for (const c of targets) {
    if ((Date.now() - t0) / 60000 > maxMinutes) break;
    const summary = summaries.get(c.email_id) || { ...c, ...(await page.evaluate(readSummary, c.email_id)) };
    const rows = await campaignEvents(page, c, summary);
    await postEvents(c.email_id, rows);
    done += 1;
    events += rows.length;
    await post('run', { run_id: runId, items_done: done, items_total: targets.length, checkpoint: { last_email_id: c.email_id }, session_ok: true });
    console.log(`${done}/${targets.length} (${Math.round((done / targets.length) * 100)}%) · ${rows.length} events · ETA ${eta(t0, done, targets.length) ?? '?'} min`);
  }
  return { meter_used: meter.used, meter_quota: meter.quota, scheduled_read: scheduled ? scheduled.scheduled : 'failed', campaigns_listed: sent.length, summaries_refreshed: refresh.length, event_campaigns_done: done, event_campaigns_target: targets.length, events, complete: done === targets.length };
}

const csvCell = (v) => {
  const s = String(v ?? '').replace(/^[=+\-@\t\r]+/, '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const loadStep = (job, n, step) => api('POST', { action: 'list-load-progress', run_id: job.run_id, export_id: job.export_id, items_done: n, items_total: 4, step }).catch(() => {});

/** A list with this name already in Squarespace (any size) is a collision: refuse before anything is read or imported. */
async function assertNoList(page, name) {
  const same = (await page.evaluate(readLists)).find((l) => l.name === name);
  if (same) throw new Error(`NAME_COLLISION: a Squarespace list called "${name}" already exists (${same.count} contacts). Nothing was imported or changed. Next: cancel this snapshot and make a new one with a different list name, or rename / delete the old list in Squarespace yourself.`);
}
const targetList = (page, name) => page.evaluate(createList, name);

function testStop(flag, listName) {
  if (args.has(flag) && String(listName || '').startsWith('ARP | TEST |')) throw new Error(`${flag.slice(2).toUpperCase()}: test stop on a TEST list; the repair queue must pick this up`);
}

async function waitForCount(page, listId, want) {
  let seen = null;
  for (let i = 0; i < 36; i += 1) {
    seen = (await page.evaluate(readLists)).find((l) => l.id === listId)?.count ?? null;
    if (seen != null && seen >= want) return seen;
    await new Promise((ok) => setTimeout(ok, 5000));
  }
  return seen;
}

/** One "Load into Squarespace list" job: check → create list → import passed people → re-check (dashboard decides). */
async function runLoad(page, job) {
  await assertNoList(page, job.list_name);
  await loadStep(job, 1, 'Re-reading consent from Squarespace before the import');
  const pre = await api('POST', { action: 'list-load-precheck', export_id: job.export_id });
  if (!pre.import.length) throw new Error(`nobody passed the consent check (${JSON.stringify(pre.dropped)}); nothing imported`);
  const before = await page.evaluate(subscribedTotal);
  await loadStep(job, 2, `Creating list and importing ${pre.import.length} people`);
  const list = await targetList(page, job.list_name);
  const csv = ['Email Address,First Name,Last Name', ...pre.import.map((m) => [m.email, csvCell(m.first_name), csvCell(m.last_name)].join(','))].join('\n');
  const importStart = Date.now() - 60000;
  await page.evaluate(uploadCsv, { listId: list.id, csv, filename: `arp-${job.export_id.slice(0, 8)}.csv` });
  await loadStep(job, 3, 'Waiting for Squarespace to finish the import');
  const count = await waitForCount(page, list.id, pre.import.length);
  const after = await page.evaluate(subscribedTotal);
  await loadStep(job, 4, 'Re-reading consent after the import');
  const sw = await page.evaluate(csvSwitchedOn, { ids: pre.import.map((m) => m.profile_id).filter(Boolean), sinceMs: importStart });
  const post2 = await api('POST', { action: 'list-load-postcheck', export_id: job.export_id, list_id: list.id, list_count: count, all_subscribers_before: before, all_subscribers_after: after, switched_ids: sw.switched, unreadable: sw.unreadable.length });
  if (post2.fix_ids?.length) testStop('--test-abort-undo', job.list_name);
  const fix = post2.fix_ids?.length ? await undoFlips(page, job, list.id, post2.fix_ids) : null;
  return { list_id: list.id, imported: pre.import.length, dropped: pre.dropped, list_count: count, all_subscribers_before: before, all_subscribers_after: after, status: fix?.status || post2.status, flips: post2.flips, fixed: fix?.fixed ?? 0, all_subscribers_after_fix: fix?.all_subscribers ?? null };
}

/** The import switched these people on: opt them out again (Squarespace also drops them from the list), then confirm. */
async function undoFlips(page, job, listId, ids) {
  await loadStep(job, 4, `Setting ${ids.length} person(s) back to unsubscribed`);
  await page.evaluate(optOut, ids);
  await new Promise((ok) => setTimeout(ok, 15000));
  const count = (await page.evaluate(readLists)).find((l) => l.id === listId)?.count ?? null;
  const allSubs = await page.evaluate(subscribedTotal);
  const r = await api('POST', { action: 'list-load-fixed', export_id: job.export_id, list_count: count, all_subscribers_after_fix: allSubs });
  return { ...r, all_subscribers: allSubs };
}

/** "Sync Sam reel plan": read the live Drive xlsx on this PC (Vercel cannot). */
async function samReelSyncJob() {
  const { job } = await api('GET', null, '?action=sam-reel-sync-next');
  if (!job) return;
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, ['--env-file=.env.local', 'scripts/marketing/sam-reel-sync-job.mjs', `--run-id=${job.run_id}`], { cwd: ROOT, stdio: 'inherit' });
    child.on('exit', resolve);
  });
  if (code !== 0) throw new Error(`sam-reel-sync-job exited ${code}`);
}

/** "Re-read plan files" from the dashboard: read the Pick n Mix statements on this PC, then rebuild the customer view. */
async function planImportJob() {
  const { job } = await api('GET', null, '?action=plan-import-next');
  if (!job) return;
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, ['--env-file=.env.local', 'scripts/pnm-plans/import.mjs', `--run-id=${job.run_id}`], { cwd: ROOT, stdio: 'inherit' });
    child.on('exit', resolve);
  });
  if (code === 0) await api('POST', { action: 'sync', step: 'customers' }).catch((e) => console.error(e.message));
}

/** "Render" from the schedule's social panel (AR-social-v1): feed / Story / LinkedIn PNGs rendered on this PC. */
async function socialRenderJob() {
  await new Promise((resolve) => {
    const child = spawn(process.execPath, ['--env-file=.env.local', 'scripts/social-render/render-job.mjs', '--jobs'], { cwd: ROOT, stdio: 'inherit' });
    child.on('exit', resolve);
  });
}

/**
 * Repair queue: anyone a list import switched on and not yet confirmed unsubscribed again. Retried on every scheduled
 * run until the dashboard's fresh consent read confirms them (the list stays BLOCKED meanwhile).
 */
async function repairJob() {
  const { items } = await api('POST', { action: 'list-repair-next' });
  if (!items?.length) return;
  const site = await openSite(true);
  try {
    if (!(await signedIn(site.page))) throw new Error(RELOGIN);
    for (const it of items) {
      try {
        testStop('--test-fail-repair', it.list_name);
        await site.page.evaluate(optOut, it.profile_ids);
        await new Promise((ok) => setTimeout(ok, 15000));
        const count = (await site.page.evaluate(readLists)).find((l) => l.id === it.list_id)?.count ?? null;
        const r = await api('POST', { action: 'list-load-fixed', export_id: it.export_id, list_count: count, all_subscribers_after_fix: await site.page.evaluate(subscribedTotal) });
        console.log(`repair ${it.list_name}: ${r.fixed} of ${r.flipped} confirmed (${r.status})`);
      } catch (err) {
        await api('POST', { action: 'list-repair-failed', export_id: it.export_id, error: String(err?.message || err) }).catch(() => {});
      }
    }
  } finally {
    await site.ctx.close();
  }
}

async function signedInSite() {
  const site = await openSite(true);
  if (await signedIn(site.page)) return site;
  await site.ctx.close();
  throw new Error(RELOGIN);
}

/** Approved clean-up manifest (Squarespace opt-out, batches of 25, each person re-checked by the dashboard first). */
const cleanupJob = () => cleanupExecJob({ api, open: signedInSite, pageFns: { optOut, consentStatus, subscribedTotal }, dry: DRY });

/**
 * Status check (read-only): send meter, Scheduled + Drafts, and the Sent list with report totals for the last 3 days,
 * so a send is confirmed by Squarespace itself (never by the clock). `--scheduled`, and the status watch below.
 */
async function scheduleWatch() {
  const site = await signedInSite();
  try {
    await post('meter', await site.page.evaluate(readMeter));
    await readScheduled(site.page);
    await postSent(site.page, 3).catch((e) => console.error(`sent read: ${e.message}`));
  } finally {
    await site.ctx.close();
  }
}

/**
 * Status watch (every run of the 5-minute task): the dashboard decides (GET watch-due, read-only) — Squarespace every
 * 15 minutes 07:00–22:00 UK plus ~10 minutes after each release, never in the 05:00 hour (nightly run); Meta ~10 minutes
 * after a Facebook / Instagram release (the existing social collector, run on the server). A failed attempt is not
 * retried for 15 minutes, so an expired login doesn't open Chrome every 5 minutes.
 */
const WATCH_FILE = path.join(process.env.LOCALAPPDATA || os.homedir(), 'AlanRanger', 'sqs-schedule-watch.json');
/** Only while the dashboard can't answer watch-due (e.g. not deployed yet): the old hourly read, never in the 05:00 hour. */
async function hourlyFallback() {
  const last = fs.existsSync(WATCH_FILE) ? Date.parse(JSON.parse(fs.readFileSync(WATCH_FILE, 'utf8')).at || 0) : 0;
  const hour = Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/London' }));
  if (Date.now() - last < 60 * 60000 || hour === 5) return;
  fs.mkdirSync(path.dirname(WATCH_FILE), { recursive: true });
  fs.writeFileSync(WATCH_FILE, JSON.stringify({ at: new Date().toISOString() }));
  await scheduleWatch();
}

async function statusWatch() {
  if (DRY) return;
  const due = await api('GET', null, '?action=watch-due').catch(() => null);
  if (!due) return hourlyFallback();
  if (due.squarespace?.due) {
    console.log(`status watch: ${due.squarespace.reason}`);
    await scheduleWatch().catch((e) => console.error(`status watch: ${e.message}`));
  }
  if (due.youtube?.due) await api('POST', { action: 'status-youtube-check' }).then((r) => console.log(`youtube check: ${r.ok ? `${r.videos} videos` : r.error}`)).catch((e) => console.error(`youtube check: ${e.message}`));
  if (due.meta?.due) await api('POST', { action: 'status-meta-check' }).then((r) => console.log(`meta check: ${JSON.stringify(r.results || r.skipped || r)}`)).catch((e) => console.error(`meta check: ${e.message}`));
}

/** Scheduled every few minutes: opens the browser only for a queued job, a waiting repair, or the hourly schedule read. */
async function jobs() {
  await samReelSyncJob().catch((e) => console.error(`sam reel sync: ${e.message}`));
  await planImportJob().catch((e) => console.error(`plan import: ${e.message}`));
  await socialRenderJob().catch((e) => console.error(`social render: ${e.message}`));
  await repairJob().catch((e) => console.error(`repair queue: ${e.message}`));
  await cleanupJob().catch((e) => console.error(`clean-up: ${e.message}`));
  await collectQueueJob({ api, root: ROOT }).catch((e) => console.error(`collect queue: ${e.message}`));
  await listLoadJobs();
  await statusWatch().catch((e) => console.error(`status watch: ${e.message}`));
}

async function listLoadJobs() {
  for (let n = 0; n < 5; n += 1) {
    const { job } = await api('GET', null, '?action=list-load-next');
    if (!job) return;
    let ctx = null;
    try {
      const site = await openSite(true);
      ctx = site.ctx;
      if (!(await signedIn(site.page))) throw new Error('SESSION_EXPIRED');
      const summary = await runLoad(site.page, job);
      await api('POST', { action: 'list-load-finish', run_id: job.run_id, export_id: job.export_id, status: 'ok', summary });
      console.log(JSON.stringify(summary));
    } catch (err) {
      const msg = /SESSION_EXPIRED/.test(String(err?.message)) ? RELOGIN : String(err?.message || err);
      await api('POST', { action: 'list-load-finish', run_id: job.run_id, export_id: job.export_id, status: 'failed', error: msg }).catch(() => {});
      console.error(msg);
      process.exitCode = 1;
    } finally {
      if (ctx) await ctx.close();
    }
  }
}

const MODES = { '--login': login, '--print-login': () => console.log(JSON.stringify(loginLaunch())), '--jobs': jobs, '--scheduled': scheduleWatch };

async function main() {
  const mode = Object.keys(MODES).find((m) => args.has(m));
  if (mode) return MODES[mode]();
  const backfill = args.has('--backfill');
  const { run_id: runId } = DRY ? { run_id: null } : await post('run', { kind: backfill ? 'collector:backfill' : 'collector', host: os.hostname() });
  let ctx = null;
  try {
    const site = await openSite(true);
    ctx = site.ctx;
    const { page } = site;
    if (!(await signedIn(page))) throw new Error('SESSION_EXPIRED');
    const summary = await collect(page, runId, backfill, backfill ? 600 : 50);
    await post('run', { run_id: runId, status: summary.complete ? 'ok' : 'partial', session_ok: true, summary });
    console.log(JSON.stringify(summary));
  } catch (err) {
    const msg = String(err?.message || err);
    const expired = /SESSION_EXPIRED/.test(msg);
    await post('run', { run_id: runId, status: expired ? 'stale' : 'failed', session_ok: !expired, error: expired ? RELOGIN : msg }).catch(() => {});
    console.error(expired ? RELOGIN : msg);
    process.exitCode = 1;
  } finally {
    if (ctx) await ctx.close();
  }
}

main();
