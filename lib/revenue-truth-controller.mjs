/**
 * Revenue Truth tab controller — browser entry (replaces inline IIFE).
 */
import { basisBadge } from './revenue-truth-ui-core.mjs';
import { readIncludeJlr, persistIncludeJlr, syncJlrCheckboxes } from './dashboard-jlr-preference.mjs';
import { renderNumbersSayHtml, buildExecSummary } from './revenue-truth-exec-summary.mjs';
import { buildPulseRescueActions } from './revenue-truth-current-month-pulse-ui.mjs';
import { renderPositionHtml } from './revenue-position.mjs?v=q0101-early-month-pace';
import { renderMoneyByTierHtml } from './money-pages-by-tier.mjs';
import { renderSection9Html } from './revenue-truth-section9-ui.mjs';
import { bindRtTableSorting } from './revenue-truth-table-sort.mjs';
import {
  renderMarketTable, renderCategoryTable,
  renderProductBreakdownTable, renderPageBreakdownTable, renderReconciliationPivotTable,
  renderFundingTable, renderMoversIntoGrid, visibleMonthKeys, renderFlagKeyHtml
} from './revenue-truth-tables-ui.mjs';
import { renderOpportunityStackHtml, bindOpportunityStack, setOpportunityLiveFacts, OPPORTUNITY_STACK } from './revenue-truth-opportunity-stack.mjs';
import { channelSignals, clientsSignals } from './revenue-truth-key-signals.mjs';
import { runBookingUploadRefresh, refreshStepLine, refreshSummaryLine, refreshFunnelSummary } from './booking-upload-refresh.mjs';
import { operatingCalendar } from './operating-calendar.mjs';

const PROPERTY_URL = 'https://www.alanranger.com';
const RT_TIER_OPTIONS = [
  ['courses_masterclasses', 'Courses / Masterclasses'],
  ['workshops_non_residential', 'Workshops Non Residential'],
  ['workshops_residential', 'Workshops Residential (volatile)'],
  ['pick_n_mix_inc', 'Pick n Mix Inc'],
  ['one_to_one_lessons', '1-2-1 Lessons'],
  ['gift_vouchers_inc', 'Gift Vouchers Inc'],
  ['prints_royalties', 'Prints & Royalties'],
  ['commissions', 'Commissions'],
  ['academy', 'Academy'],
  ['mentoring', 'Mentoring']
];

let rtData = null;
let rtPosBasis = 'rev';
let rtShowGp = false;
let rtWindowMode = 'rolling13';
let rtCategorySort = 'market';
let rtFindings = null;
let rtIncludeJlr = readIncludeJlr();
let rtFindingsWindow = operatingCalendar().findingsNewer;

function mountRtFindingsWindowRadios() {
  const host = document.getElementById('rt-findings-window-mount');
  if (!host) return;
  const cal = operatingCalendar();
  const pairs = [
    [cal.findingsOlder, cal.priorYear, cal.previousYear],
    [cal.findingsNewer, cal.previousYear, cal.currentYear]
  ];
  host.innerHTML = pairs.map(([val, a, b]) =>
    `<label class="rt-toggle"><input type="radio" name="rt-findings-window" value="${val}"${val === rtFindingsWindow ? ' checked' : ''}> ${a} &rarr; ${b}</label>`
  ).join('');
}
let rtProdTierFilter = '';
let rtPageTierFilter = '';
let rtProdSearch = '';
let rtPageSearch = '';
let rtDiagnosis = null;
let rtDiagWindowMonths = 12;
let rtDiagIncludeEvent = false;
let rtDiagShowNewPages = false;
const rtDiagBreakdownCache = new Map();
const rtDiagExpandedTiers = new Set();

function monthKeys() {
  return visibleMonthKeys(rtData?.monthly, rtWindowMode, rtData?.config?.now);
}

function jlrQuery() {
  return rtIncludeJlr ? 'true' : 'false';
}

function jlrBadgeHtml() {
  if (rtIncludeJlr) return basisBadge('jlr_incl');
  const j = rtData?.jlrSummary;
  const by = j?.by_year || {};
  const y = j?.year || rtData?.config?.now?.year || new Date().getUTCFullYear();
  const tip = j
    ? `JLR stripped: ${fmtJlr(j.ytd_total)} YTD across ${j.ytd_count} woodland walk booking(s) (Source = JLR). Historical: ${y - 1} ${fmtJlr(by[y - 1]?.total)} / ${y - 2} ${fmtJlr(by[y - 2]?.total)}.`
    : 'Non-JLR net — JLR woodland walk bookings stripped at source.';
  return `<span class="rt-basis-badge rt-jlr-badge" data-basis="nonjlr_net" title="${escapeAttr(tip)}">Non-JLR / Net</span>`;
}

function fmtJlr(n) {
  return '£' + (Number(n) || 0).toLocaleString('en-GB', { maximumFractionDigits: 0 });
}

function escapeAttr(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

async function loadRevenueTruth() {
  const url = '/api/aigeo/revenue-truth-summary?propertyUrl=' + encodeURIComponent(PROPERTY_URL)
    + '&includeJlr=' + jlrQuery();
  const cacheKey = 'rt_summary_cache_v1';
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
          ? AbortSignal.timeout(45000)
          : undefined
      });
      if (!res.ok) throw new Error('summary failed');
      const json = await res.json();
      try {
        sessionStorage.setItem(cacheKey, JSON.stringify({ t: Date.now(), data: json }));
      } catch (_e) { /* quota */ }
      return json;
    } catch (e) {
      lastErr = e;
      if (attempt < 2) await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  try {
    const raw = sessionStorage.getItem(cacheKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.data) {
        return { ...parsed.data, _staleCache: true, _cachedAt: parsed.t || null };
      }
    }
  } catch (_e) { /* ignore */ }
  throw lastErr || new Error('summary failed');
}

async function loadFindings() {
  const res = await fetch('/api/aigeo/revenue-truth-findings?propertyUrl=' + encodeURIComponent(PROPERTY_URL), { cache: 'no-store' });
  if (!res.ok) throw new Error('findings failed');
  return res.json();
}

async function loadDiagnosis() {
  const url = '/api/aigeo/revenue-funnel-diagnosis?propertyUrl=' + encodeURIComponent(PROPERTY_URL)
    + '&windowMonths=' + rtDiagWindowMonths
    + '&includeJlr=' + jlrQuery()
    + '&includeEvent=' + (rtDiagIncludeEvent ? 'true' : 'false')
    + '&includeAllPages=' + (rtDiagShowNewPages ? 'true' : 'false');
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error('diagnosis failed');
  return res.json();
}

async function loadProductBreakdown(slug) {
  const key = slug + '|' + (rtIncludeJlr ? '1' : '0') + '|' + rtDiagWindowMonths;
  if (rtDiagBreakdownCache.has(key)) return rtDiagBreakdownCache.get(key);
  const url = '/api/aigeo/revenue-funnel-product-breakdown?page=' + encodeURIComponent(slug)
    + '&includeJlr=' + jlrQuery() + '&windowMonths=' + rtDiagWindowMonths;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error('breakdown failed');
  const data = await res.json();
  rtDiagBreakdownCache.set(key, data);
  return data;
}

function rtProgressEls() {
  return {
    host: document.getElementById('rt-upload-progress'),
    step: document.getElementById('rt-upload-progress-step'),
    pct: document.getElementById('rt-upload-progress-pct'),
    fill: document.getElementById('rt-upload-progress-fill'),
    log: document.getElementById('rt-upload-progress-log')
  };
}

function rtProgressShow(step) {
  const els = rtProgressEls();
  if (!els.host) return;
  els.host.style.display = 'block';
  els.host.classList.remove('is-error', 'is-success');
  if (els.step) els.step.textContent = step || 'Starting…';
  if (els.pct) els.pct.textContent = '0%';
  if (els.fill) { els.fill.style.width = '0%'; els.fill.classList.add('is-indeterminate'); }
  if (els.log) els.log.innerHTML = '';
}

function rtProgressUpdate(pct, step) {
  const els = rtProgressEls();
  if (!els.host) return;
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  if (els.fill) { els.fill.classList.remove('is-indeterminate'); els.fill.style.width = clamped + '%'; }
  if (els.pct) els.pct.textContent = clamped + '%';
  if (step && els.step) els.step.textContent = step;
}

function rtProgressLog(message, kind) {
  const els = rtProgressEls();
  if (!els.log) return;
  const ts = new Date().toLocaleTimeString('en-GB', { hour12: false });
  const cls = kind === 'ok' ? 'rt-upload-log-ok' : (kind === 'err' ? 'rt-upload-log-err' : '');
  const line = document.createElement('div');
  line.className = cls;
  line.textContent = `[${ts}] ${message}`;
  els.log.appendChild(line);
  els.log.scrollTop = els.log.scrollHeight;
}

function rtProgressFinish(kind, summary) {
  const els = rtProgressEls();
  if (!els.host) return;
  if (els.fill) { els.fill.classList.remove('is-indeterminate'); els.fill.style.width = '100%'; }
  if (els.pct) els.pct.textContent = '100%';
  els.host.classList.add(kind === 'error' ? 'is-error' : 'is-success');
  if (summary && els.step) els.step.textContent = summary;
}

function rtFileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

function rtPickBookingFile() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xlsm,.xlsx';
    input.onchange = () => resolve(input.files?.[0] || null);
    input.click();
  });
}

async function rtRunBookingSheetUpload(file) {
  rtProgressLog(`Reading "${file.name}" (${Math.round(file.size / 1024)} KB)…`);
  const contentBase64 = await rtFileToBase64(file);
  rtProgressUpdate(25, 'Uploading and parsing workbook…');
  const res = await fetch('/api/aigeo/booking-sheet-upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, contentBase64, propertyUrl: PROPERTY_URL })
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(data?.error || ('HTTP ' + res.status));
  rtProgressUpdate(70, 'Refreshing Revenue Truth tables…');
  rtProgressLog(`Wrote ${data.category_rows_written} category + ${data.gp_rows_written || 0} GP + ${data.transaction_rows_written || 0} transaction rows.`, 'ok');
  return data;
}

async function rtRefreshRevenueTruthAfterUpload() {
  rtDiagBreakdownCache.clear();
  rtDiagnosis = null;
  const fresh = await loadRevenueTruth();
  if (fresh?._staleCache) throw new Error('revenue-truth-summary failed, cached copy not shown');
  rtData = fresh;
  rtFindings = await loadFindings();
  renderAllSections();
}

async function rtRefreshDiagnosisAfterUpload() {
  rtDiagnosis = null;
  await loadAndRenderDiagnosis();
  if (!rtDiagnosis) throw new Error('revenue-funnel-diagnosis failed');
}

async function rtRefreshSyncBanner() {
  if (typeof window.updateRevenueSyncBanner !== 'function') throw new Error('sync banner not loaded');
  await window.updateRevenueSyncBanner(PROPERTY_URL);
}

/** Everything a successful upload must re-read; the result window lists each refreshed section. */
async function rtRefreshAfterBookingUpload() {
  rtProgressUpdate(75, 'Refreshing every section on this tab…');
  const outcome = await runBookingUploadRefresh({
    'revenue-truth': rtRefreshRevenueTruthAfterUpload,
    diagnosis: rtRefreshDiagnosisAfterUpload,
    'funnel-summary': () => refreshFunnelSummary(window),
    'sync-banner': rtRefreshSyncBanner
  }, { onStep: (r) => rtProgressLog(refreshStepLine(r), r.ok ? 'ok' : 'err') });
  rtProgressFinish(outcome.failed.length ? 'error' : 'success', refreshSummaryLine(outcome));
  return outcome;
}

async function rtUploadBookingSheetOnly() {
  const btn = document.getElementById('rt-upload-booking-btn');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Picking file…'; }
  try {
    const file = await rtPickBookingFile();
    if (!file) return;
    rtProgressShow(`Booking Sheet upload — ${file.name}`);
    await rtRunBookingSheetUpload(file);
    await rtRefreshAfterBookingUpload();
  } catch (err) {
    rtProgressLog(err?.message || String(err), 'err');
    rtProgressFinish('error', 'Upload failed — see log above.');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '📋 Upload Booking Sheet'; }
  }
}

function updateGlobalBasisBadge() {
  const el = document.getElementById('rt-global-basis-badge');
  if (el) el.innerHTML = jlrBadgeHtml();
}

const GP_CHART_ORDERS = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

/** The month-by-month chart's input, from this tab's (JLR-aware) category rows and the Targets panel. */
function monthlyChartData(src = rtData) {
  const bt = src.businessTargets || {};
  const pos = bt.position || {};
  const flat = bt.flat_gp_monthly || {};
  return {
    gp_by_category: (src.categoryBreakdown || [])
      .filter((r) => GP_CHART_ORDERS.has(Number(r.category_order)) && Number(r.year) >= 2024)
      .map((r) => ({ period: `${r.year}-${String(r.month).padStart(2, '0')}`, category_order: r.category_order, gp: r.gpAmount, revenue: r.revenue })),
    survival_gp: flat.survival,
    stretch: { stretch1: flat.stretch1, stretch2: flat.stretch2 },
    cost_rise_by_year: bt.cost_rise_by_year,
    gp_target_base_year: bt.gp_target_base_year,
    as_of: String(src.asOf || '').slice(0, 10),
    targets: { target_mix_margin: pos.target_mix_margin, weighting: pos.seasonal_weighting, weighting_by_year: pos.seasonal_weighting_by_year || null, revenue_survival: src.config?.monthTargets || null }
  };
}

/** Strategy's "Why" fold: the same GP-vs-survival chart from the same Revenue data (read once if Revenue isn't open yet). */
window.rtMountMonthlyChart = async function rtMountMonthlyChart(section) {
  const mc = window.MonthlyChart;
  const host = section?.querySelector('.st-gp-host');
  if (!host || !mc) return false;
  const d = monthlyChartData(rtData || await loadRevenueTruth());
  host.innerHTML = mc.shell(d.survival_gp, d.stretch);
  mc.mount(section, d);
  return true;
};

function renderMonthlyChart() {
  const host = document.getElementById('rt-monthly-chart-host');
  const mc = window.MonthlyChart;
  if (!host || !rtData || !mc) return;
  const d = monthlyChartData();
  host.innerHTML = mc.shell(d.survival_gp, d.stretch);
  mc.mount(document.getElementById('rt-monthly-chart'), d);
}

function renderPosition() {
  const el = document.getElementById('rt-position-body');
  if (el) el.innerHTML = renderPositionHtml(rtData, rtPosBasis);
}

function execCtx() {
  return { summary: rtData, findings: rtFindings, diagnosis: rtDiagnosis, windowMonths: rtDiagWindowMonths };
}

/** Revenue's former "do next" lists as rows for the Strategy & Actions action list (S3). */
function tierSignals(pulse) {
  return (pulse?.tier_gaps || []).filter((t) => (t.gap_gbp || 0) < -100)
    .map((t) => ({ title: `Investigate ${t.label}`, detail: `£${Math.round(t.gap_gbp).toLocaleString('en-GB')} vs the same day last year` }));
}
function actionSources() {
  if (!rtData) return null;
  const pulse = rtData.currentMonthPulse;
  return {
    levers: OPPORTUNITY_STACK,
    rescue: pulse ? buildPulseRescueActions(rtDiagnosis, pulse, pulse.include_jlr) : [],
    investigate: buildExecSummary(execCtx()).bullets.investigate || [],
    signals: tierSignals(pulse)
  };
}
function renderMovedActions() {
  window.rtActionSources = actionSources;
  window.dispatchEvent(new CustomEvent('rt:sources'));
}

function renderCurrentMonthPulse() {
  renderPosition();
  renderMovedActions();
}

function renderExecSummary() {
  const el = document.getElementById('rt-exec-body');
  if (el) el.innerHTML = renderNumbersSayHtml(execCtx());
  renderMovedActions();
}

function renderOpportunityStack() {
  const body = document.getElementById('rt-opportunity-stack-body');
  if (!body) return;
  setOpportunityLiveFacts(rtDiagnosis, rtIncludeJlr);
  body.innerHTML = renderOpportunityStackHtml();
}

function populateTierSelects() {
  for (const id of ['rt-product-tier-filter', 'rt-page-tier-filter']) {
    const sel = document.getElementById(id);
    if (!sel || sel.dataset.populated === '1') continue;
    sel.innerHTML = ['<option value="">All tiers</option>']
      .concat(RT_TIER_OPTIONS.map(([v, l]) => `<option value="${v}">${l}</option>`)).join('');
    sel.dataset.populated = '1';
  }
}

function renderFindingsSection() {
  if (!rtFindings) return;
  renderCurrentMonthPulse();
  renderExecSummary();
  updateGlobalBasisBadge();
  const blocks = renderMoversIntoGrid(rtFindings, rtFindingsWindow, rtIncludeJlr);
  const el = (id) => document.getElementById(id);
  if (el('rt-findings-products-decline')) el('rt-findings-products-decline').innerHTML = blocks.productsDecline;
  if (el('rt-findings-pages-decline')) el('rt-findings-pages-decline').innerHTML = blocks.pagesDecline;
  if (el('rt-findings-products-growth')) el('rt-findings-products-growth').innerHTML = blocks.productsGrowth;
  const flagsEl = el('rt-findings-flags');
  if (flagsEl) {
    const f = rtFindings.flags || {};
    flagsEl.innerHTML = Object.entries(f).filter(([, rows]) => rows?.length).map(([k, rows]) => `${k}: ${rows.length}`).join(' · ') || 'None flagged.';
  }
  const prodWrap = document.querySelector('#rt-product-breakdown .rt-table-scroll');
  if (prodWrap) prodWrap.innerHTML = renderProductBreakdownTable(rtFindings, { tierFilter: rtProdTierFilter, search: rtProdSearch, includeJlr: rtIncludeJlr });
  const prodKey = document.getElementById('rt-product-flag-key');
  if (prodKey) prodKey.innerHTML = renderFlagKeyHtml();
  const pageWrap = document.querySelector('#rt-page-breakdown .rt-table-scroll');
  if (pageWrap) pageWrap.innerHTML = renderPageBreakdownTable(rtFindings, { tierFilter: rtPageTierFilter, search: rtPageSearch, includeJlr: rtIncludeJlr });
  const pageKey = document.getElementById('rt-page-flag-key');
  if (pageKey) pageKey.innerHTML = renderFlagKeyHtml();
  populateTierSelects();
  bindRtTableSorting(document.querySelector('section[data-panel="revenue-truth"]'));
}

function renderAllSections() {
  updateGlobalBasisBadge();
  const keys = monthKeys();
  renderOpportunityStack();
  renderMonthlyChart();
  const mktWrap = document.querySelector('#rt-market .rt-table-scroll');
  if (mktWrap && rtData) mktWrap.innerHTML = renderMarketTable(rtData.monthly, keys);
  const catWrap = document.querySelector('#rt-category .rt-table-scroll');
  if (catWrap && rtData) catWrap.innerHTML = renderCategoryTable(rtData.categoryBreakdown, keys, rtCategorySort);
  const chWrap = document.querySelector('#rt-channel-section .rt-table-scroll');
  if (chWrap && rtData) {
    chWrap.innerHTML = renderReconciliationPivotTable(rtData.channelMix, 'Channel', (r) => r.label, keys);
    const cs = document.getElementById('rt-channel-signals');
    if (cs) { cs.style.display = 'block'; cs.innerHTML = channelSignals(rtData.channelMix); }
  }
  const clWrap = document.querySelector('#rt-clients-section .rt-table-scroll');
  if (clWrap && rtData) {
    clWrap.innerHTML = renderReconciliationPivotTable(rtData.newVsExisting, 'Client type', (r) => r.label, keys);
    const cs = document.getElementById('rt-clients-signals');
    if (cs) { cs.style.display = 'block'; cs.innerHTML = clientsSignals(rtData.newVsExisting); }
  }
  const fuWrap = document.querySelector('#rt-funding-section .rt-table-scroll');
  if (fuWrap && rtData) fuWrap.innerHTML = renderFundingTable(rtData.fundingFees, keys);
  renderFindingsSection();
  renderCurrentMonthPulse();
  bindRtTableSorting(document.querySelector('section[data-panel="revenue-truth"]'));
}

async function applyGlobalJlrToggle() {
  rtDiagBreakdownCache.clear();
  rtDiagnosis = null;
  rtData = await loadRevenueTruth();
  renderAllSections();
  await loadAndRenderDiagnosis();
}

async function renderDiagnosis() {
  const listEl = document.getElementById('rt-diag-tier-list');
  const statusEl = document.getElementById('rt-diag-status');
  const diag = rtDiagnosis;
  if (!listEl || !diag) return;
  const hubProducts = new Map();
  for (const tierKey of rtDiagExpandedTiers) {
    const pages = (diag.diagnostics || []).filter((d) => d.tier_key === tierKey);
    for (const p of pages) {
      try { hubProducts.set(p.page_slug, await loadProductBreakdown(p.page_slug)); } catch (_) { /* skip */ }
    }
  }
  if (diag !== rtDiagnosis) return;
  const open = (diag.tier_rollup || []).filter((t) => rtDiagExpandedTiers.has(t.tier_key));
  const head = document.getElementById('rt-diag-detail-head');
  if (head) head.style.display = open.length ? '' : 'none';
  listEl.style.display = open.length ? '' : 'none';
  const s9 = renderSection9Html({ ...diag, tier_rollup: open }, {
    expandTiers: rtDiagExpandedTiers,
    windowMonths: rtDiagWindowMonths,
    hubProducts,
    includeJlr: rtIncludeJlr
  });
  if (statusEl) statusEl.innerHTML = s9.statusLine;
  listEl.innerHTML = '<div class="rt-diag-tier-list-header"><div>Tier</div><div>Revenue / Hub / Product</div><div>Page states</div></div>' + s9.tierRowsHtml;
  renderMoneyByTier();
}

/** Footnote (was a banner): pages whose visibility_loss flag is suppressed by an indexability policy. */
function suppressedNote() {
  const diagnostics = rtDiagnosis?.diagnostics || [];
  const n = diagnostics.filter((d) => d.policy_suppression_reason != null).length;
  return n ? `${n} of ${diagnostics.length} pages have visibility loss suppressed by an indexability policy (noindexed or retired on purpose)` : '';
}

function renderMoneyByTier() {
  const host = document.getElementById('rf-money-tier-summary');
  if (!host || !rtDiagnosis || !rtData) return;
  host.innerHTML = renderMoneyByTierHtml({
    diagnosis: rtDiagnosis,
    moneyPerf: window.rfLatestSummary?.money_page_performance || [],
    categoryBreakdown: rtData.categoryBreakdown,
    now: rtData.config.now,
    windowMonths: rtDiagWindowMonths,
    suppressedNote: suppressedNote()
  });
}

async function onMoneyTierRow(e) {
  const row = e.target?.closest?.('#rf-money-tier-table .mpt-row');
  if (!row) return;
  const keys = String(row.getAttribute('data-mpt-tier') || '').split(',').filter(Boolean);
  const opening = !keys.every((k) => rtDiagExpandedTiers.has(k));
  keys.forEach((k) => (opening ? rtDiagExpandedTiers.add(k) : rtDiagExpandedTiers.delete(k)));
  await renderDiagnosis();
  if (!opening) return;
  document.getElementById(`rt-diag-tier-${keys[0]}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function loadAndRenderDiagnosis(preloaded) {
  const listEl = document.getElementById('rt-diag-tier-list');
  if (listEl) listEl.innerHTML = '<div class="rt-loading">Loading diagnosis…</div>';
  try {
    // `preloaded` lets callers kick off the (slow) diagnosis fetch in parallel
    // with summary/findings so total wall time is max(fetches), not the sum.
    rtDiagnosis = await (preloaded || loadDiagnosis());
    await renderDiagnosis();
    renderCurrentMonthPulse();
    renderExecSummary();
    renderOpportunityStack();
  } catch (err) {
    if (listEl) listEl.innerHTML = '<div class="rt-error">' + err.message + '</div>';
  }
}

async function scrollToDiagTier(tierKey) {
  if (tierKey) rtDiagExpandedTiers.add(tierKey);
  await renderDiagnosis();
  const row = tierKey ? document.getElementById(`rt-diag-tier-${tierKey}`) : null;
  (row || document.getElementById('rt-diag-section'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** Sections that moved in from Pipeline & Funnel (cockpit, snapshot, revenue by source) are filled by its script. */
function loadMovedFunnelSections() {
  if (typeof window.renderRevenueFunnelTab === 'function') window.renderRevenueFunnelTab();
}

function revenueTabActive() {
  return !!document.querySelector('.aigeo-panel[data-panel="revenue-truth"].is-active, .aigeo-panel[data-panel="strategy"].is-active');
}

/** Revenue and Strategy need the Funnel script's data however the tab is opened (nav click, #hash, refresh). */
function watchFunnelFedPanels() {
  for (const p of ['revenue-truth', 'strategy']) {
    const panel = document.querySelector(`.aigeo-panel[data-panel="${p}"]`);
    if (!panel) continue;
    let wasActive = false;
    const check = () => {
      const active = panel.classList.contains('is-active');
      if (active && !wasActive) setTimeout(loadMovedFunnelSections, 0);
      wasActive = active;
    };
    new MutationObserver(check).observe(panel, { attributes: true, attributeFilter: ['class'] });
    check();
  }
}

function onPositionBasis(e) {
  const b = e.target?.closest?.('[data-pos-basis]');
  if (!b) return;
  rtPosBasis = b.getAttribute('data-pos-basis');
  renderPosition();
}

/** Links like "Month-by-month chart on Revenue →": switch tab, then scroll to the anchor. */
function onGotoPanel(e) {
  const a = e.target?.closest?.('a[data-goto-panel]');
  if (!a) return;
  e.preventDefault();
  document.querySelector(`.aigeo-nav-item[data-panel="${a.getAttribute('data-goto-panel')}"]`)?.click();
  setTimeout(() => document.getElementById(a.getAttribute('data-goto-anchor'))?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 400);
}

export async function initRevenueTruthTab() {
  mountRtFindingsWindowRadios();
  watchFunnelFedPanels();
  document.addEventListener('click', onPositionBasis);
  document.addEventListener('click', onGotoPanel);
  document.addEventListener('click', onMoneyTierRow);
  window.addEventListener('rf:summary', () => renderMoneyByTier());
  if (revenueTabActive()) setTimeout(loadMovedFunnelSections, 0);
  if (!window.MonthlyChart) window.addEventListener('load', () => renderMonthlyChart(), { once: true });
  persistIncludeJlr(rtIncludeJlr);
  syncJlrCheckboxes(rtIncludeJlr);
  try {
    // Fire all three (independent) loads in parallel. Diagnosis is the slow one
    // (~12–26s server-side); starting it up front means summary + findings can
    // paint as soon as they resolve instead of waiting behind diagnosis.
    const diagPromise = loadDiagnosis();
    diagPromise.catch(() => { /* handled in loadAndRenderDiagnosis */ });
    const findPromise = loadFindings().catch(() => rtFindings || null);
    rtData = await loadRevenueTruth();
    rtFindings = await findPromise;
    bindOpportunityStack(document.getElementById('rt-opportunity-stack'), scrollToDiagTier);
    renderAllSections();
    if (rtData?._staleCache) {
      const el = document.getElementById('rt-error-banner');
      if (el) {
        el.innerHTML = '<div class="rt-warn" style="background:#fff3cd;border-left:4px solid #f59e0b;padding:0.75rem 1rem;margin-bottom:1rem;color:#92400e;">Database temporarily unavailable — showing last cached Revenue Truth snapshot.</div>';
      }
    }
    await loadAndRenderDiagnosis(diagPromise);
    window.renderRevenueTruthTab = async () => {
      const diagP = loadDiagnosis();
      diagP.catch(() => { /* handled in loadAndRenderDiagnosis */ });
      const findP = loadFindings().catch(() => rtFindings || null);
      rtData = await loadRevenueTruth();
      rtFindings = await findP;
      renderAllSections();
      await loadAndRenderDiagnosis(diagP);
    };
    window.rtUploadBookingSheetOnly = rtUploadBookingSheetOnly;
  } catch (err) {
    const el = document.getElementById('rt-error-banner');
    if (el) el.innerHTML = '<div class="rt-error">' + err.message + '</div>';
  }

  document.getElementById('rt-upload-booking-btn')?.addEventListener('click', () => rtUploadBookingSheetOnly());

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!t) return;
    if (t.id === 'rt-show-gp') { rtShowGp = t.checked; renderAllSections(); return; }
    if (t.name === 'rt-window' && t.checked) { rtWindowMode = t.value; renderAllSections(); return; }
    if (t.name === 'rt-cat-sort' && t.checked) { rtCategorySort = t.value; renderAllSections(); return; }
    if (t.id === 'rt-include-jlr') {
      rtIncludeJlr = t.checked;
      persistIncludeJlr(rtIncludeJlr);
      if (typeof window.rfFetchSummary === 'function') window.rfFetchSummary();
      applyGlobalJlrToggle().catch((err) => {
        const el = document.getElementById('rt-error-banner');
        if (el) el.innerHTML = '<div class="rt-error">' + err.message + '</div>';
      });
      return;
    }
    if (t.name === 'rt-findings-window' && t.checked) { rtFindingsWindow = t.value; renderFindingsSection(); return; }
    if (t.id === 'rt-diag-include-event') { rtDiagIncludeEvent = t.checked; rtDiagnosis = null; loadAndRenderDiagnosis(); return; }
    if (t.id === 'rt-diag-show-new') { rtDiagShowNewPages = t.checked; rtDiagnosis = null; rtDiagBreakdownCache.clear(); loadAndRenderDiagnosis(); return; }
    if (t.name === 'rt-diag-window' && t.checked) { rtDiagWindowMonths = Number(t.value) || 12; rtDiagnosis = null; rtDiagBreakdownCache.clear(); loadAndRenderDiagnosis(); return; }
    if (t.id === 'rt-product-tier-filter') { rtProdTierFilter = t.value; renderFindingsSection(); return; }
    if (t.id === 'rt-page-tier-filter') { rtPageTierFilter = t.value; renderFindingsSection(); return; }
    if (t.id === 'rt-exec-collapse') {
      const box = document.getElementById('rt-exec-summary');
      if (box) box.style.display = box.style.display === 'none' ? '' : 'none';
    }
  });

  document.addEventListener('input', (e) => {
    if (e.target?.id === 'rt-product-search') { rtProdSearch = e.target.value; renderFindingsSection(); }
    if (e.target?.id === 'rt-page-search') { rtPageSearch = e.target.value; renderFindingsSection(); }
  });

  document.addEventListener('click', (e) => {
    const tierHead = e.target?.closest?.('.rt-diag-tier-head');
    if (tierHead) {
      e.preventDefault();
      const tierKey = tierHead.getAttribute('data-tier-head');
      if (!tierKey) return;
      if (rtDiagExpandedTiers.has(tierKey)) rtDiagExpandedTiers.delete(tierKey);
      else rtDiagExpandedTiers.add(tierKey);
      renderDiagnosis();
      return;
    }
    const scrollLink = e.target?.closest?.('a[data-rt-scroll]');
    if (scrollLink) {
      e.preventDefault();
      document.getElementById(scrollLink.getAttribute('data-rt-scroll'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const tierScroll = e.target?.closest?.('a[data-rt-tier-scroll]');
    if (tierScroll) {
      e.preventDefault();
      scrollToDiagTier(tierScroll.getAttribute('data-rt-tier-scroll'));
    }
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => initRevenueTruthTab());
else initRevenueTruthTab();
