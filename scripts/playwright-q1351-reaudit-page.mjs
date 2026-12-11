/**
 * Live proof for Q1351: Re-audit page runs every check for one URL.
 * Usage: node scripts/playwright-q1351-reaudit-page.mjs <commit-prefix>
 */
import fs from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const BASE = process.env.AIGEO_BASE_URL || 'https://ai-geo-audit.vercel.app';
const OUT = 'C:/Users/alan/Google Drive/Claude shared resources/Cursor Outputs for Claude';
const ISSUE8 = 'https://www.alanranger.com/blog-on-photography/honest-photography-judgement';
const OTHER = 'https://www.alanranger.com/photography-courses';
const PROP = 'https://www.alanranger.com';
const commitPrefix = String(process.argv[2] || '').trim();

async function jsonGet(path) {
  const res = await fetch(`${BASE}${path}`);
  return res.json();
}

function pageRows(cache, url) {
  const rows = Array.isArray(cache?.evaluationRows) ? cache.evaluationRows : [];
  const needle = String(url || '').replace(/\/+$/, '').toLowerCase();
  return rows.filter((r) => String(r?.url || '').replace(/\/+$/, '').toLowerCase() === needle);
}

async function waitForBuild(page) {
  if (!commitPrefix) return page.locator('#gitVersion').innerText().catch(() => '');
  const deadline = Date.now() + 12 * 60 * 1000;
  while (Date.now() < deadline) {
    await page.goto(`${BASE}/audit-dashboard.html?cb=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForTimeout(4000);
    const v = await page.locator('#gitVersion').innerText().catch(() => '');
    if (v && v.startsWith(commitPrefix)) return v;
    await page.waitForTimeout(15000);
  }
  throw new Error(`deployed version never reached ${commitPrefix}`);
}

const beforeCache = await jsonGet(`/api/aigeo/traditional-seo-evaluation-cache?propertyUrl=${encodeURIComponent(PROP)}`);
const beforeRender = await jsonGet('/api/aigeo/traditional-seo-render');
const otherBefore = pageRows(beforeCache, OTHER);

const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
page.setDefaultTimeout(240000);
const log = {
  version: '',
  beforeRunning: beforeRender?.run || null,
  otherBeforeCount: otherBefore.length,
  otherBeforeSample: otherBefore.slice(0, 3),
  assertions: [],
  popup: {}
};

function assert(name, ok, detail) {
  log.assertions.push({ name, ok: Boolean(ok), detail: detail || '' });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

try {
  log.version = await waitForBuild(page);
  const deep = `${BASE}/audit-dashboard.html?seoPage=${encodeURIComponent(ISSUE8)}&reaudit=1&cb=${Date.now()}#traditional-seo`;
  await page.goto(deep, { waitUntil: 'domcontentloaded', timeout: 120000 });
  const btn = '#traditional-seo-page-modal-reaudit';
  await page.waitForSelector(btn, { state: 'visible', timeout: 180000 });
  await page.waitForFunction((s) => /Re-auditing/i.test(document.querySelector(s)?.textContent || ''), btn, { timeout: 180000 });
  await page.waitForFunction((s) => {
    const b = document.querySelector(s);
    return !!(b && !b.disabled && /Re-audit page/i.test(b.textContent || ''));
  }, btn, { timeout: 420000 });
  await page.waitForTimeout(1500);
  const rows = await page.$$eval('#traditional-seo-page-modal-body tr[data-rule-key]', (trs) => trs.map((tr) => {
    const tds = [...tr.querySelectorAll('td')].map((td) => (td.textContent || '').trim());
    return {
      key: tr.getAttribute('data-rule-key') || '',
      name: tds[0] || '',
      status: (tr.querySelector('[data-status]')?.getAttribute('data-status') || tds[2] || '').toLowerCase(),
      checked: tds[3] || '',
      note: tds[tds.length - 1] || ''
    };
  }));
  log.popup.rows = rows;
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
  const broken = byKey.broken_links_no_404;
  const schema = byKey.schema_present_core;
  const qa = byKey.schema_qa_gate_page;
  assert('broken_links_pass', String(broken?.status || '') === 'pass', JSON.stringify(broken));
  assert('schema_present_pass', String(schema?.status || '') === 'pass', JSON.stringify(schema));
  const qaNote = String(qa?.note || '').toLowerCase();
  assert(
    'schema_qa_real_finding',
    qa && !qaNote.includes('no saved schema check'),
    JSON.stringify(qa)
  );
  const nowYear = String(new Date().getUTCFullYear());
  const staleChecked = rows.filter((r) => r.checked && !r.checked.includes(nowYear) && !/—/.test(r.checked));
  assert('checked_on_fresh', staleChecked.length === 0, JSON.stringify(staleChecked.slice(0, 5)));
  const shot = resolve(OUT, 'q1351-reaudit-issue8-popup.png');
  await page.locator('#traditional-seo-page-modal .traditional-seo-page-modal').screenshot({ path: shot });
  log.screenshot = shot;
} finally {
  const afterCache = await jsonGet(`/api/aigeo/traditional-seo-evaluation-cache?propertyUrl=${encodeURIComponent(PROP)}`);
  const afterRender = await jsonGet('/api/aigeo/traditional-seo-render');
  const otherAfter = pageRows(afterCache, OTHER);
  const otherChanged = JSON.stringify(otherBefore) !== JSON.stringify(otherAfter);
  assert('other_url_unchanged', !otherChanged, `before=${otherBefore.length} after=${otherAfter.length}`);
  const runBefore = beforeRender?.run || null;
  const runAfter = afterRender?.run || null;
  if (runBefore?.status === 'running') {
    assert('full_run_id_same', runBefore.run_id === runAfter?.run_id, `${runBefore.run_id} vs ${runAfter?.run_id}`);
    assert('full_run_still_running', runAfter?.status === 'running', runAfter?.status);
  } else {
    assert('no_full_run_started', runAfter?.status !== 'running' || runAfter?.run_id === runBefore?.run_id, runAfter?.status);
  }
  log.afterRunning = runAfter;
  fs.writeFileSync(resolve(OUT, 'VERIFY-Q1351-reaudit-page.json'), JSON.stringify(log, null, 2));
  await browser.close();
}

const failed = log.assertions.filter((a) => !a.ok);
console.log(JSON.stringify({ version: log.version, failed: failed.length, assertions: log.assertions }, null, 2));
if (failed.length) process.exit(1);
