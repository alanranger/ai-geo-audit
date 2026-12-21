#!/usr/bin/env node
/**
 * Q2105: Traditional SEO dashboard must not show mass schema_qa_gate_page warns when QA snapshot is complete.
 *   node scripts/check-trad-seo-schema-qa-dashboard.mjs [--base URL] [--shot path.png]
 */
import { chromium } from 'playwright';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg('base', 'https://ai-geo-audit.vercel.app');
const PROP = 'https://www.alanranger.com';
const SHOT = arg('shot', '');
const fail = [];
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) fail.push(msg); };

const json = async (path) => (await fetch(`${BASE}${path}`, { cache: 'no-store' })).json();
const snaps = await json(`/api/aigeo/impl-snapshots?propertyUrl=${encodeURIComponent(PROP)}`);
const qaPayload = snaps?.data?.snapshots?.qa?.full?.payload || snaps?.data?.snapshots?.qa?.sample?.payload;
const qaRows = qaPayload?.data?.qaGate?.rows?.length || 0;
const qaPass = (qaPayload?.data?.qaGate?.rows || []).filter((r) => String(r?.status || '').toLowerCase() === 'pass').length;
console.log(`Server QA snapshot rows=${qaRows} pass=${qaPass}`);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } });
await page.goto(`${BASE}/audit-dashboard.html`, { waitUntil: 'domcontentloaded', timeout: 120000 });
await page.locator('.aigeo-nav-item[data-panel="traditional-seo"]').first().click();
await page.waitForFunction(
  () => document.querySelector('#traditional-seo-rules-body tr[data-rule-key]'),
  null,
  { timeout: 120000 }
).catch(() => {});
await page.waitForFunction(
  () => {
    const el = document.getElementById('traditional-seo-last-run');
    return el && /Last audit run|rules last run/i.test(el.textContent || '');
  },
  null,
  { timeout: 300000 }
).catch(() => {});

const warnCell = page.locator('#traditional-seo-rules-body tr[data-rule-key="schema_qa_gate_page"] .traditional-seo-rule-status');
const warnText = (await warnCell.textContent().catch(() => '')).trim().toLowerCase();
check(warnText === 'pass' || warnText === '', `schema_qa_gate_page rule column status: "${warnText || '(empty)'}"`);

const aggRow = page.locator('#traditional-seo-warn-fail-summary tbody tr').filter({ hasText: 'Schema QA gate (page)' });
const aggCount = aggRow.count();
if (await aggCount > 0) {
  const n = Number((await aggRow.locator('td').last().textContent()).trim());
  check(n === 0, `Warn/Fail table Schema QA gate (page) count=${n} (expected 0)`);
} else {
  check(true, 'Warn/Fail table has no Schema QA gate (page) row');
}

const drillWarn = Number((await page.locator('#traditional-seo-drilldown-tiles [data-status="warn"] .traditional-seo-drill-count').textContent().catch(() => '0')).trim());
if (qaPass >= qaRows && qaRows >= 400) {
  check(drillWarn < 50, `URL WARN drill tile=${drillWarn} with full server QA pass`);
}

if (SHOT) await page.locator('section[data-panel="traditional-seo"]').screenshot({ path: SHOT });
await browser.close();
process.exit(fail.length ? 1 : 0);