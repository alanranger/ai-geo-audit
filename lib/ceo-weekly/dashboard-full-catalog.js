/**
 * Monday Full Refresh step catalog — mirrors audit-dashboard.html
 * globalRunStepCatalog() Full tier keys, endpoints, and bodies.
 *
 * Ranking AI uses dashboard-parity ticks (same SERP/AI batch sizes + params
 * as loadRankingAiData), not /api/cron/keyword-ranking-ai monolith.
 */

import { runDashboardParityRankingTick } from '../keyword-ranking/dashboard-parity-tick.js';
import { KE_PAIR_CHUNK, SCHEMA_QA_PAGE_CHUNK, TICK_TARGET_MS } from './monday-resilience.js';
import { isMonthlyFullSweep, selectGscInspectUrls } from './monday-coverage.js';
import { pageTypeOf } from '../fault-monitor/plan.js';
import { applyStepCompleteness, mergeSchemaQaGate } from './step-completeness.js';

export const DEFAULT_PROPERTY = 'https://www.alanranger.com';
export const DFS_DOMAIN = 'alanranger.com';

/** Full-tier revenue window: first day of month 12 months ago → today (dashboard). */
export function fullRevenueDateRange(today = new Date()) {
  const end = today.toISOString().slice(0, 10);
  const startDt = new Date(today.getFullYear(), today.getMonth() - 12, 1);
  return { start: startDt.toISOString().slice(0, 10), end };
}

/**
 * Ordered Full steps. Same keys as dashboard Full catalog (+ ceo_weekly_email).
 * dependsOn matches dashboard for skip-on-dep-failure behaviour.
 */
export function buildDashboardFullSteps(propertyUrl = DEFAULT_PROPERTY) {
  const q = encodeURIComponent(propertyUrl);
  const { start, end } = fullRevenueDateRange();
  const revenueBody = { propertyUrl, period_start: start, period_end: end };

  // Order: CEO-critical data (DFS, revenue) BEFORE Ranking — Ranking can burn
  // the whole Mon 00–04 UTC window and used to deadline-skip dfs_full_index.
  return [
    {
      key: 'sync_csv',
      label: 'Sync CSV',
      dependsOn: [],
      light: true,
      method: 'GET',
      path: '/api/sync-csv'
    },
    {
      key: 'audit_scan',
      label: 'GSC & Backlink Audit',
      dependsOn: [],
      light: false,
      method: 'GET',
      path: `/api/cron/daily-gsc-backlink?force=1&skipSchema=1&monday=1&propertyUrl=${q}`
    },
    {
      key: 'schema_qa',
      label: 'Schema QA gate (whole site)',
      dependsOn: [],
      light: false,
      kind: 'schema_qa'
    },
    {
      key: 'dfs_full_index',
      label: 'DataForSEO backlink full index',
      dependsOn: [],
      light: false,
      method: 'POST',
      path: '/api/aigeo/dataforseo-backlink-domain',
      body: { action: 'full', domain: DFS_DOMAIN }
    },
    {
      // Spam score + DFS domain rank on the same Monday as the index (one summary call, ~$0.024; approved 3 Nov).
      key: 'dfs_summary',
      label: 'DataForSEO backlink summary (spam score + domain rank)',
      dependsOn: ['dfs_full_index'],
      light: false,
      method: 'POST',
      path: '/api/aigeo/dataforseo-backlink-summary',
      body: { action: 'refresh', domain: DFS_DOMAIN, force: true }
    },
    {
      key: 'revenue_sync',
      label: 'Revenue sync (Squarespace + Stripe, 13mo)',
      dependsOn: [],
      light: true,
      kind: 'revenue_pair',
      bodies: [
        { path: '/api/aigeo/squarespace-revenue-sync', body: revenueBody },
        { path: '/api/aigeo/stripe-revenue-sync', body: revenueBody }
      ]
    },
    {
      key: 'ga4_sync',
      label: 'GA4 enquiry metrics (28d)',
      dependsOn: [],
      light: true,
      method: 'POST',
      path: '/api/aigeo/ga4-metrics',
      body: { propertyUrl, refresh: true }
    },
    {
      key: 'rf_summary',
      label: 'Revenue Funnel summary refresh',
      dependsOn: [],
      light: true,
      method: 'GET',
      path: `/api/aigeo/revenue-funnel-summary?propertyUrl=${q}&includeJlr=true`
    },
    {
      key: 'rf_trust_loop',
      label: 'Revenue Funnel trust loop',
      dependsOn: ['audit_scan'],
      light: true,
      method: 'GET',
      path: `/api/aigeo/revenue-funnel-trust-loop?propertyUrl=${q}`
    },
    {
      key: 'rf_seasonality',
      label: 'Revenue Funnel seasonality bands',
      dependsOn: [],
      light: true,
      method: 'GET',
      path: `/api/aigeo/revenue-funnel-seasonality?propertyUrl=${q}`
    },
    {
      key: 'ranking_ai',
      label: 'Ranking & AI scan (tracked keywords)',
      dependsOn: [],
      light: false,
      kind: 'ranking_parity'
    },
    {
      key: 'llm_visibility',
      label: 'ChatGPT / LLM visibility',
      dependsOn: ['ranking_ai'],
      light: false,
      kind: 'llm_visibility'
    },
    {
      key: 'scenario_auto_optimise',
      label: 'Scenario Planning Auto-Optimise',
      dependsOn: ['audit_scan'],
      light: false,
      method: 'GET',
      path: `/api/aigeo/revenue-funnel-auto-optimise?propertyUrl=${q}`
    },
    {
      key: 'scenario_cockpit',
      label: 'Scenario Planning cockpit refresh',
      dependsOn: [],
      light: true,
      kind: 'ui_noop',
      note: 'Dashboard re-renders charts from prior API data; no extra server write'
    },
    {
      key: 'money_pages',
      label: 'Reload Money Pages view',
      dependsOn: ['audit_scan'],
      light: true,
      kind: 'ui_noop',
      note: 'Dashboard reloads Money Pages from latest audit_results; data already persisted by audit_scan'
    },
    {
      // Restored 2 Nov 2026: e572c2ea (30 Oct) turned this step into the rendered ① and dropped it from Mondays.
      key: 'content_extractability_sync',
      label: 'Content extractability + schema QA sync (all tiers)',
      dependsOn: ['audit_scan', 'schema_qa'],
      light: false,
      kind: 'trad_seo_full'
    },
    {
      key: 'trad_seo_render',
      label: 'Traditional SEO rendered audit ① (weekly carry + monthly full)',
      dependsOn: ['audit_scan', 'schema_qa'],
      light: false,
      kind: 'trad_seo_render'
    },
    {
      key: 'trad_seo_broken_links',
      label: 'Traditional SEO broken-links job',
      dependsOn: ['trad_seo_render'],
      light: false,
      kind: 'trad_seo_broken_links'
    },
    {
      key: 'citation_consistency',
      label: 'Citation consistency refresh',
      dependsOn: [],
      light: true,
      method: 'GET',
      path: '/api/aigeo/citation-consistency?persist=1&domainsRaw=trustpilot.com%2Cyell.com%2Cyelp.co.uk%2Cyelp.com%2Cbark.com%2Ctripadvisor.com%2Cfacebook.com%2Clinkedin.com'
    },
    {
      key: 'mentions_baseline',
      label: 'Mentions baseline refresh',
      dependsOn: [],
      light: true,
      method: 'GET',
      path: '/api/aigeo/mentions-ingestion?persist=1&maxKeywords=30&perQueryLimit=3'
    },
    {
      key: 'ke_topup',
      label: 'Keywords Everywhere top-up (stale rows)',
      dependsOn: [],
      light: false,
      kind: 'ke_topup'
    },
    {
      key: 'gsc_url_inspection',
      label: 'GSC URL Inspection refresh (weekly priority + monthly full)',
      dependsOn: ['audit_scan'],
      light: false,
      kind: 'gsc_url_inspection'
    },
    {
      key: 'domain_strength',
      label: 'Domain Strength snapshot (all batches)',
      dependsOn: [],
      light: false,
      kind: 'domain_strength'
    },
    {
      key: 'acquisition_channels',
      label: 'Acquisition channels (AI mentions + YouTube + GA4)',
      dependsOn: [],
      light: true,
      kind: 'acquisition_channels'
    },
    {
      key: 'update_tasks',
      label: 'Update all tasks with latest data',
      dependsOn: ['audit_scan'],
      light: false,
      method: 'POST',
      path: `/api/optimisation/bulk-update?propertyUrl=${q}`
    },
    {
      key: 'academy_refresh',
      label: 'Academy Memberstack refresh + weekly metrics',
      dependsOn: [],
      light: false,
      kind: 'academy_refresh'
    },
    {
      key: 'silent_faults',
      label: 'Silent fault monitor (retired — folded into Traditional SEO)',
      dependsOn: [],
      light: true,
      kind: 'ui_noop',
      note: 'Retired 30 Oct 2026; render + health now live on Traditional SEO'
    },
    {
      key: 'ceo_brief_sense_check',
      label: 'CEO brief sense-check (holds the email if figures look wrong)',
      dependsOn: [],
      light: true,
      kind: 'brief_gate'
    },
    {
      key: 'ceo_weekly_email',
      label: 'CEO weekly HTML email',
      dependsOn: [],
      light: false,
      kind: 'email'
    }
  ];
}

export async function hit(base, path, opts = {}) {
  const method = opts.method || 'GET';
  const init = { method, headers: { ...(opts.headers || {}) } };
  if (method !== 'GET' && method !== 'HEAD') {
    init.headers['Content-Type'] = 'application/json';
    if (opts.body) init.body = JSON.stringify(opts.body);
  }
  const t0 = Date.now();
  const res = await fetch(`${base}${path}`, init);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text?.slice(0, 200) };
  }
  const softSkip = json?.status === 'skipped' || json?.status === 'deferred';
  return {
    ok: res.ok && !softSkip && json?.ok !== false && json?.status !== 'error',
    status: res.status,
    ms: Date.now() - t0,
    body: json,
    error: !res.ok || softSkip || json?.ok === false || json?.status === 'error'
      ? (json?.message || json?.error || (softSkip ? `soft_${json?.status}` : 'http_error'))
      : null
  };
}

async function runSchemaQaTick(base, propertyUrl, headers, progress = {}) {
  const t0 = Date.now();
  const st = progress.schema_qa || { offset: 0, pages: [] };
  const offset = Number(st.offset) || 0;
  const audit = await hit(
    base,
    `/api/schema-audit?mode=full&tier=all&limit=${SCHEMA_QA_PAGE_CHUNK}&offset=${offset}&refreshTiersSource=${offset === 0 ? 'true' : 'false'}`,
    {
      method: 'POST',
      headers,
      body: {
        mode: 'full',
        tier: 'all',
        limit: SCHEMA_QA_PAGE_CHUNK,
        offset,
        refreshTiersSource: offset === 0
      }
    }
  );
  if (!audit.ok) {
    return {
      ok: false,
      done: true,
      status: audit.status,
      ms: Date.now() - t0,
      body: audit.body,
      error: audit.error || 'schema_qa_failed',
      schema_qa: st
    };
  }
  const chunkPages = audit.body?.data?.pages || [];
  const chunkRows = audit.body?.data?.qaGate?.rows || [];
  const sel = audit.body?.meta?.selection || {};
  st.pages = (st.pages || []).concat(chunkPages);
  st.qaRows = (st.qaRows || []).concat(chunkRows);
  st.candidateTotal = Number(sel.chunkTotal || sel.candidateUrlCount || st.candidateTotal || 0);
  st.offset = Number(sel.nextOffset != null ? sel.nextOffset : offset + chunkPages.length);
  const total = st.candidateTotal;
  const done = sel.chunkDone === true || (total > 0 && st.offset >= total);
  if (!done) {
    return {
      ok: true,
      done: false,
      status: 200,
      ms: Date.now() - t0,
      body: { offset: st.offset, total, pages: st.pages.length },
      error: null,
      schema_qa: st
    };
  }
  const qaGate = mergeSchemaQaGate(audit.body?.data?.qaGate, st.qaRows);
  const save = await hit(base, '/api/aigeo/impl-snapshots', {
    method: 'POST',
    headers,
    body: {
      propertyUrl,
      snapshotKey: 'qa',
      mode: 'full',
      payload: {
        ...audit.body,
        data: { ...(audit.body?.data || {}), pages: st.pages, qaGate }
      }
    }
  });
  const body = {
    auditPages: st.pages.length,
    qaRowsSaved: qaGate.rows.length,
    candidateTotal: total,
    saved: save.body
  };
  let out = {
    ok: save.ok,
    done: true,
    status: save.ok ? 200 : save.status,
    ms: Date.now() - t0,
    body,
    error: save.error || null,
    schema_qa: null
  };
  out = applyStepCompleteness('schema_qa', out);
  return out;
}

function normEvalUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    const host = u.hostname.replace(/^www\./i, '').toLowerCase();
    const path = (u.pathname || '/').replace(/\/+$/, '') || '/';
    return `${host}${path.toLowerCase()}`;
  } catch {
    return String(raw || '').trim().toLowerCase().replace(/\/+$/, '');
  }
}

async function runTradSeoFull(base, propertyUrl, headers, progress = {}) {
  const t0 = Date.now();
  const phase = progress.trad_seo_full?.phase || 'extract';
  if (phase !== 'sync') {
    const extract = await hit(
      base,
      '/api/aigeo/content-extractability?tier=all&refreshTiersSource=true',
      { method: 'POST', headers, body: { tier: 'all' } }
    );
    if (!extract.ok) {
      return {
        ok: false,
        done: true,
        status: extract.status,
        ms: Date.now() - t0,
        body: extract.body,
        error: extract.error || 'extractability_failed',
        trad_seo_full: null
      };
    }
    return {
      ok: true,
      done: false,
      status: 200,
      ms: Date.now() - t0,
      body: { phase: 'extract' },
      error: null,
      trad_seo_full: { phase: 'sync' }
    };
  }
  const extract = { ok: true, body: { rows: [] } };
  const sync = await hit(base, '/api/aigeo/traditional-seo-sync-schema-qa', {
    method: 'POST',
    headers,
    body: { propertyUrl }
  });
  // Apply pageLifecycle from extract onto evaluation cache so CEO brief excludes redirected/gone.
  let lifecyclePatch = null;
  try {
    const extractRows = extract.body?.data?.rows || extract.body?.rows || [];
    const dead = new Set();
    for (const r of extractRows) {
      const life = String(r?.pageLifecycle || '').toLowerCase();
      if (life === 'redirected' || life === 'gone' || life === 'hidden') dead.add(normEvalUrl(r.url));
    }
    if (dead.size && extract.ok) {
      const cache = await hit(
        base,
        `/api/aigeo/traditional-seo-evaluation-cache?propertyUrl=${encodeURIComponent(propertyUrl)}`,
        { method: 'GET', headers }
      );
      const rows = Array.isArray(cache.body?.evaluationRows) ? cache.body.evaluationRows : [];
      let changed = 0;
      const next = rows.map((row) => {
        if (!dead.has(normEvalUrl(row?.url))) return row;
        if (String(row?.status || '').toLowerCase() === 'na') return row;
        changed += 1;
        return { ...row, status: 'na', page_lifecycle: 'redirected' };
      });
      if (changed && rows.length) {
        lifecyclePatch = await hit(base, '/api/aigeo/traditional-seo-evaluation-cache', {
          method: 'POST',
          headers,
          body: {
            propertyUrl,
            lastPropertyUrl: propertyUrl,
            evaluationRows: next,
            lastEvaluationAt: new Date().toISOString()
          }
        });
      } else {
        lifecyclePatch = { ok: true, body: { skipped: true, dead: dead.size, changed } };
      }
    }
  } catch (err) {
    lifecyclePatch = { ok: false, error: String(err?.message || err) };
  }
  return {
    ok: extract.ok && sync.ok,
    done: true,
    status: extract.ok && sync.ok ? 200 : 500,
    ms: Date.now() - t0,
    body: {
      extractability: extract.body,
      schemaQaSync: sync.body,
      lifecyclePatch,
      evalLastAt: sync.body?.last_evaluation_at,
      schemaAuditLastAt: sync.body?.qa_updated_at
    },
    error: !extract.ok || !sync.ok ? (extract.error || sync.error) : null,
    trad_seo_full: null
  };
}

async function runKeTopup(base, propertyUrl, headers, progress = {}) {
  const cache = await hit(
    base,
    `/api/aigeo/traditional-seo-evaluation-cache?propertyUrl=${encodeURIComponent(propertyUrl)}`,
    { method: 'GET', headers }
  );
  const rows = cache.body?.evaluationRows || [];
  const pairs = [];
  const seen = new Set();
  for (const row of rows) {
    const url = String(row?.page_url || row?.url || '').trim();
    const kw = String(row?.target_keyword || row?.keyword || '').trim();
    if (!url || !kw) continue;
    const key = `${url}||${kw}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({ url, keyword: kw });
  }
  if (!pairs.length) {
    return { ok: true, done: true, status: 200, ms: 0, body: { ok: true, skipped: 'no_eval_pairs' }, error: null, ke: null };
  }
  let idx = Number(progress.ke?.idx) || 0;
  const chunk = pairs.slice(idx, idx + KE_PAIR_CHUNK);
  const r = await hit(base, '/api/aigeo/keyword-target-metrics', {
    method: 'POST',
    headers,
    body: { action: 'refresh', pairs: chunk, force: false, propertyDomain: DFS_DOMAIN }
  });
  idx += chunk.length;
  const done = idx >= pairs.length || !r.ok;
  return {
    ok: r.ok,
    done,
    status: r.status,
    ms: r.ms,
    body: { idx, total: pairs.length, chunk: chunk.length },
    error: r.error,
    ke: done ? null : { idx }
  };
}

/** API rejects >5 URLs per request (gsc-url-inspection.js). Dashboard batches of 5. */
const GSC_INSPECT_BATCH = 5;
const GSC_TICK_BUDGET_MS = TICK_TARGET_MS;

async function runGscUrlInspection(base, propertyUrl, headers, progress = {}) {
  const t0 = Date.now();
  const cache = await hit(
    base,
    `/api/aigeo/traditional-seo-evaluation-cache?propertyUrl=${encodeURIComponent(propertyUrl)}`,
    { method: 'GET', headers }
  );
  const rows = cache.body?.evaluationRows || [];
  const all = [];
  const seen = new Set();
  for (const row of rows) {
    const u = String(row?.page_url || row?.url || '').trim();
    if (!u || seen.has(u) || !/^https?:\/\//i.test(u)) continue;
    seen.add(u);
    all.push(u);
  }
  const inspectCache = await hit(
    base,
    `/api/aigeo/gsc-url-inspection-cache?propertyUrl=${encodeURIComponent(propertyUrl)}`,
    { method: 'GET', headers }
  );
  const cacheByUrl = new Map();
  for (const row of inspectCache.body?.rows || []) {
    if (row?.page_url) cacheByUrl.set(row.page_url, row);
  }
  const fullSweep = progress?.force_full_sweep === true || isMonthlyFullSweep(progress?.week_start);
  const urls = selectGscInspectUrls(all, cacheByUrl, { fullSweep, nowMs: Date.now(), pageTypeOf });
  if (!urls.length) {
    return { ok: true, done: true, status: 200, ms: 0, body: { ok: true, skipped: 'no_urls', selected: 0, pool: all.length }, error: null, gsc: null };
  }

  let idx = Number(progress?.gsc?.urlIndex) || 0;
  if (idx < 0) idx = 0;
  let batches = 0;
  let lastError = null;
  let lastStatus = 200;

  while (idx < urls.length && Date.now() - t0 < GSC_TICK_BUDGET_MS) {
    const chunk = urls.slice(idx, idx + GSC_INSPECT_BATCH);
    const r = await hit(base, '/api/aigeo/gsc-url-inspection', {
      method: 'POST',
      headers,
      body: { propertyUrl, urls: chunk }
    });
    batches += 1;
    lastStatus = r.status;
    if (!r.ok) {
      lastError = r.error || `gsc_batch_failed@${idx}`;
      break;
    }
    idx += chunk.length;
  }

  const gsc = { urlIndex: idx, total: urls.length, batches, pool: all.length, fullSweep };
  const done = idx >= urls.length || !!lastError;
  return {
    ok: !lastError,
    done,
    status: lastStatus,
    ms: Date.now() - t0,
    body: { ok: !lastError, ...gsc },
    error: lastError,
    gsc: done && !lastError ? null : gsc
  };
}

async function runDomainStrengthTick(base, headers, progress) {
  const ds = progress.domain_strength || { batchCount: 0, remaining: 1 };
  const maxBatches = 20;
  if (ds.batchCount >= maxBatches) {
    return {
      ok: true,
      done: true,
      status: 200,
      ms: 0,
      body: { ok: true, capped: true, batchCount: ds.batchCount },
      error: null,
      domain_strength: ds
    };
  }
  const t0 = Date.now();
  const snap = await hit(base, '/api/domain-strength/snapshot', {
    method: 'POST',
    headers,
    body: { mode: 'run', domains: [], includePending: true, forceCompetitors: true }
  });
  ds.batchCount += 1;
  let remaining = 0;
  try {
    const pending = await hit(base, '/api/domain-strength/pending-count', { method: 'GET', headers });
    remaining = Number(pending.body?.count || 0);
  } catch {
    remaining = 0;
  }
  ds.remaining = remaining;
  const done = remaining <= 0 || ds.batchCount >= maxBatches;
  return {
    ok: snap.ok,
    done,
    status: snap.status,
    ms: Date.now() - t0,
    body: { ...(snap.body && typeof snap.body === 'object' ? snap.body : {}), remaining, capped: ds.batchCount >= maxBatches && remaining > 0 },
    error: snap.error,
    domain_strength: ds
  };
}

/**
 * Monday ①: the first call STARTS the full run (`start` joins a full ① that is already running, so there is never a
 * second one); later calls tick that run id until it is done. Ticking with no run id only ever answered "idle",
 * so between 30 Oct and 2 Nov the Monday ① never started.
 */
async function startTradSeoRender(base, headers, progress = {}) {
  const weeklyCarry = progress?.force_full_sweep !== true && !isMonthlyFullSweep(progress?.week_start);
  const s = await hit(base, '/api/aigeo/traditional-seo-render', {
    method: 'POST',
    headers,
    body: { action: 'start', source: 'trad_seo', weeklyCarry }
  });
  if (!s.ok || !s.body?.run_id) {
    return { ok: false, done: true, status: s.status, ms: s.ms, body: s.body, error: s.error || 'trad_seo_render_start_failed', trad_seo_render: null };
  }
  return { ok: true, done: false, status: 200, ms: s.ms, body: { run_id: s.body.run_id, resumed: !!s.body.resumed }, error: null, trad_seo_render: { runId: s.body.run_id } };
}

export async function runTradSeoRenderTick(base, headers, progress) {
  const runId = progress?.trad_seo_render?.runId || null;
  if (!runId) return startTradSeoRender(base, headers, progress);
  const r = await hit(base, '/api/aigeo/traditional-seo-render', {
    method: 'POST',
    headers,
    body: { action: 'tick', runId, source: 'trad_seo_monday', budgetMs: TICK_TARGET_MS }
  });
  if (!r.ok) {
    return { ok: false, done: true, status: r.status, ms: r.ms, body: r.body, error: r.error || 'trad_seo_render_failed', trad_seo_render: null };
  }
  const done = !!r.body?.done;
  const rid = r.body?.run_id || runId;
  return {
    ok: true,
    done,
    status: 200,
    ms: r.ms,
    body: { ...(r.body?.summary || r.body || {}), run_id: rid },
    error: null,
    trad_seo_render: done ? null : { runId: rid }
  };
}

export async function runTradSeoBrokenTick(base, headers, progress) {
  const runId = progress?.trad_seo_render_done_id || progress?.trad_seo_broken?.runId || null;
  const r = await hit(base, '/api/aigeo/traditional-seo-render', {
    method: 'POST',
    headers,
    body: { action: 'broken-tick', runId, budgetMs: TICK_TARGET_MS }
  });
  if (!r.ok) {
    return { ok: false, done: true, status: r.status, ms: r.ms, body: r.body, error: r.error || 'trad_seo_broken_failed', trad_seo_broken: null };
  }
  const done = !!r.body?.done;
  return {
    ok: true,
    done,
    status: 200,
    ms: r.ms,
    body: r.body,
    error: null,
    trad_seo_broken: done ? null : { runId: r.body?.run_id || runId }
  };
}

/** One monitor tick per cron tick; the run id rides in progress.silent_faults between ticks. */
async function runSilentFaultsTick(base, headers, progress) {
  const runId = progress?.silent_faults?.runId || null;
  const r = await hit(base, '/api/aigeo/silent-fault-monitor', {
    method: 'POST',
    headers,
    body: { action: 'tick', runId, source: 'monday_full_refresh_cron', budgetMs: TICK_TARGET_MS }
  });
  if (!r.ok) {
    return { ok: false, done: true, status: r.status, ms: r.ms, body: r.body, error: r.error || 'silent_faults_failed', silent_faults: null };
  }
  const done = !!r.body?.done;
  return {
    ok: true,
    done,
    status: 200,
    ms: r.ms,
    body: r.body?.summary || null,
    error: null,
    silent_faults: done ? null : { runId: r.body?.run_id || runId }
  };
}

async function runAcquisitionChannels(base, headers) {
  const t0 = Date.now();
  const results = await Promise.all([
    hit(base, '/api/cron/llm-mentions-sync', { method: 'POST', headers }),
    hit(base, '/api/cron/youtube-stats-sync', { method: 'POST', headers }),
    hit(base, '/api/cron/ga4-channels-sync', { method: 'POST', headers }),
    hit(base, '/api/cron/ga4-campaign-sync', { method: 'POST', headers })
  ]);
  const failed = results.find((r) => !r.ok);
  return {
    ok: !failed,
    status: failed ? failed.status : 200,
    ms: Date.now() - t0,
    body: { results: results.map((r) => ({ ok: r.ok, error: r.error })) },
    error: failed?.error || null
  };
}

async function runRevenuePair(step, { base, headers }) {
  const t0 = Date.now();
  const ss = await hit(base, step.bodies[0].path, { method: 'POST', headers, body: step.bodies[0].body });
  const st = await hit(base, step.bodies[1].path, { method: 'POST', headers, body: step.bodies[1].body });
  const ok = ss.ok && st.ok;
  return {
    ok,
    done: true,
    status: ok ? 200 : 500,
    ms: Date.now() - t0,
    body: { squarespace: ss.body, stripe: st.body },
    error: ok ? null : (ss.error || st.error)
  };
}

async function runRankingParity(step, ctx) {
  const tick = await runDashboardParityRankingTick({
    baseUrl: ctx.base,
    propertyUrl: ctx.propertyUrl,
    state: ctx.progress.ranking || null,
    headers: ctx.headers,
    budgetMs: ctx.rankingBudgetMs,
    serpBatchSize: ctx.rankingSerpBatchSize,
    aiBatchSize: ctx.rankingAiBatchSize,
    onProgress: typeof ctx.onRankingProgress === 'function' ? ctx.onRankingProgress : null
  });
  return {
    ok: tick.ok,
    done: tick.done,
    status: tick.ok ? 200 : 500,
    ms: null,
    body: tick.detail || null,
    error: tick.error || null,
    ranking: tick.state
  };
}

async function runAcademyRefresh(step, { base, headers }) {
  const r = await hit(base, '/api/aigeo/academy-weekly-refresh', {
    method: 'POST',
    headers,
    body: { refreshCache: true }
  });
  return {
    ok: r.ok,
    done: true,
    status: r.status || 200,
    ms: r.ms,
    body: r.body,
    error: r.ok ? null : (r.error || 'academy_refresh_soft_fail')
  };
}

async function runLlmVisibilityTick(step, ctx) {
  const r = await hit(ctx.base, '/api/aigeo/llm-visibility-collect', {
    method: 'POST',
    headers: ctx.headers,
    body: { budgetMs: TICK_TARGET_MS }
  });
  const body = r.body && typeof r.body === 'object' ? r.body : {};
  return {
    ok: r.ok && body.ok !== false,
    done: body.done === true,
    status: r.status,
    ms: r.ms,
    body,
    error: r.ok ? (body.ok === false ? body.error : null) : (r.error || 'llm_tick_failed')
  };
}

const doneAfter = (fn) => async (step, ctx) => ({ ...(await fn(ctx.base, ctx.propertyUrl, ctx.headers)), done: true });

/** Sense-check before the email. A hold is a successful step: the email step then sends only the short note. */
export async function runBriefGate(step, { base, headers, propertyUrl, progress }) {
  const r = await hit(base, '/api/aigeo/ceo-brief-gate', {
    method: 'POST', headers, body: { action: 'assess', propertyUrl, weekStart: progress?.week_start, steps: progress?.steps || [] }
  });
  const gate = r.body && typeof r.body === 'object' ? { held: r.body.held === true, failures: r.body.failures || [], hold_id: r.body.hold_id || null } : null;
  return { ok: r.ok && Boolean(gate), done: true, status: r.status, ms: r.ms, body: r.body, error: r.ok ? null : (r.error || 'brief_gate_failed'), brief_gate: gate };
}

export const STEP_RUNNERS = {
  ui_noop: async (step) => ({ ok: true, done: true, status: 200, ms: 0, body: { ok: true, mode: 'ui_noop', note: step.note }, error: null }),
  revenue_pair: runRevenuePair,
  ranking_parity: runRankingParity,
  llm_visibility: runLlmVisibilityTick,
  schema_qa: (step, ctx) => runSchemaQaTick(ctx.base, ctx.propertyUrl, ctx.headers, ctx.progress),
  trad_seo_full: (step, ctx) => runTradSeoFull(ctx.base, ctx.propertyUrl, ctx.headers, ctx.progress),
  trad_seo_render: (step, ctx) => runTradSeoRenderTick(ctx.base, ctx.headers, ctx.progress),
  trad_seo_broken_links: (step, ctx) => runTradSeoBrokenTick(ctx.base, ctx.headers, ctx.progress),
  ke_topup: (step, ctx) => runKeTopup(ctx.base, ctx.propertyUrl, ctx.headers, ctx.progress),
  gsc_url_inspection: (step, ctx) => runGscUrlInspection(ctx.base, ctx.propertyUrl, ctx.headers, ctx.progress),
  domain_strength: (step, ctx) => runDomainStrengthTick(ctx.base, ctx.headers, ctx.progress),
  acquisition_channels: async (step, ctx) => ({ ...(await runAcquisitionChannels(ctx.base, ctx.headers)), done: true }),
  silent_faults: (step, ctx) => runSilentFaultsTick(ctx.base, ctx.headers, ctx.progress),
  academy_refresh: runAcademyRefresh,
  brief_gate: runBriefGate
};

/**
 * Execute one Full step (or one ranking/domain_strength/silent_faults tick).
 * @returns {{ ok, done?, status, ms, body, error, ranking?, domain_strength?, silent_faults? }}
 */
export async function runFullStep(step, ctx) {
  const runner = STEP_RUNNERS[step.kind];
  let result;
  if (runner) result = await runner(step, ctx);
  else if (step.method && step.path) {
    const r = await hit(ctx.base, step.path, { method: step.method, headers: ctx.headers, body: step.body });
    result = { ...r, done: true };
  } else {
    result = { ok: false, done: true, status: 500, ms: 0, body: null, error: 'unknown_step_kind' };
  }
  return applyStepCompleteness(step.key, result);
}
