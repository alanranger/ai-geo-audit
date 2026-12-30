/**
 * Build CEO weekly metrics blob (READ-ONLY on dashboard tables).
 * Money headline = rolling 28d (vs prior 28d) — weekly CEO brief must show trend,
 * not last completed calendar month.
 */
import { DEFAULT_TIER_BANDS } from '../revenue-truth-ui-core.mjs';
import { resolveGpTargetsBundle } from '../targets-master.mjs';
import { computeDefcon } from '../revenue-truth-current-month-pulse.mjs';
import { aggregateDfsBacklinkTileStats } from '../dfs-domain-backlink-tile-aggregates.js';
import { DEFAULT_PROPERTY, fmtGbp, fmtNum, deltaArrow, moneyDeltaArrow, addDaysYmd } from './shared.js';
import { fetchAcquisitionMetrics, fetchAuditTabMetrics, fetchLlmMetrics } from './tabMetrics.js';
import {
  fetchClickMoversTop3,
  loadHighDaDofollowSnapshot,
  sectionSeoHealth,
  weekSnapWow
} from './defSections.js';
import { buildAcademyWeeklyMetrics } from './academy.js';
import { buildSectionG } from './sectionG.js';
import { buildStrategyBrief } from './strategyScorecard.js';
import { attachRedesign } from './redesign-data.js';
import { backlinkBasis, backlinksComparable, withheldWow } from './comparability.js';
import { loadBasisSnapshot } from './backlink-basis.js';
import { loadBriefReminders } from './ops-reminders.js';
import { briefAnswers, previousWeekSnapshot } from '../llm-visibility/run-plan.js';

const DA_BAND_ORDER = [
  { key: 'r80_100', label: '80–100 very strong' },
  { key: 'r50_79', label: '50–79 strong' },
  { key: 'r30_49', label: '30–49 moderate' },
  { key: 'r20_29', label: '20–29 weak' },
  { key: 'r_lt20', label: '<20 very weak' }
];

const CATEGORY_CANON = [
  [1, '1. Courses/masterclasses'],
  [2, '2. Workshops Non Residential'],
  [3, '3. Workshops Residential'],
  [6, '6. Mentoring'],
  [7, '7. 1-2-1'],
  [8, '8. Gift Vouchers Inc'],
  [10, '10. Prints & Royalties'],
  [11, '11 Commissions'],
  [12, '12. Academy']
];
// Pick n Mix Inc/Out + Gift Vouchers Out intentionally omitted from CEO email.

function num(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function londonParts(d = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day)
  };
}

function monthLabel(year, month) {
  return new Date(Date.UTC(year, month - 1, 15)).toLocaleString('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  });
}

/** Last completed calendar month in London. */
function lastCompletedMonth(d = new Date()) {
  const { year, month } = londonParts(d);
  if (month === 1) return { year: year - 1, month: 12 };
  return { year, month: month - 1 };
}

function ymdAdd(ymd, days) {
  return addDaysYmd(ymd, days);
}

function londonYmd(d = new Date()) {
  const { year, month, day } = londonParts(d);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

async function loadPriorSnapshot(supabase, weekStart) {
  const priorWeek = addDaysYmd(weekStart, -7);
  const { data } = await supabase
    .from('ceo_weekly_report_snapshots')
    .select('week_start, metrics, send_status')
    .eq('week_start', priorWeek)
    .maybeSingle();
  return data || null;
}

async function monthCategoryTotal(supabase, year, month) {
  const { data } = await supabase
    .from('booking_sheet_monthly_category')
    .select('category_order, category_label, revenue_amount')
    .eq('year', year)
    .eq('month', month);
  const byLabel = new Map();
  let total = 0;
  for (const r of data || []) {
    const amount = num(r.revenue_amount) || 0;
    byLabel.set(r.category_label, amount);
    total += amount;
  }
  return { total, byLabel, rows: data || [] };
}

async function txnSumNonJlr(supabase, startYmd, endYmdExclusive) {
  const { data, error } = await supabase
    .from('booking_sheet_transactions')
    .select('amount, is_jlr, txn_date, category_label')
    .gte('txn_date', startYmd)
    .lt('txn_date', endYmdExclusive)
    .limit(5000);
  if (error) throw new Error(error.message);
  let sum = 0;
  let count = 0;
  const byLabel = new Map();
  for (const t of data || []) {
    if (t.is_jlr === true) continue;
    const amount = num(t.amount) || 0;
    sum += amount;
    count += 1;
    const label = String(t.category_label || '').trim();
    if (label) byLabel.set(label, (byLabel.get(label) || 0) + amount);
  }
  return { sum, count, byLabel };
}

async function sectionRevenueTruth(supabase, prior) {
  const completed = lastCompletedMonth();
  const priorMonth = completed.month === 1
    ? { year: completed.year - 1, month: 12 }
    : { year: completed.year, month: completed.month - 1 };

  const curMonth = await monthCategoryTotal(supabase, completed.year, completed.month);
  const prevMonth = await monthCategoryTotal(supabase, priorMonth.year, priorMonth.month);

  const today = londonYmd();
  const rollStart = ymdAdd(today, -28);
  const priorRollStart = ymdAdd(today, -56);
  const roll = await txnSumNonJlr(supabase, rollStart, today);
  const priorRoll = await txnSumNonJlr(supabase, priorRollStart, rollStart);

  const gpBundle = await resolveGpTargetsBundle(supabase);
  const survivalGp = gpBundle.this_month.survival;
  const survivalSales = gpBundle.derived.survival_sales;
  const survival = survivalSales ?? survivalGp;
  const defcon = computeDefcon(roll.sum, survival);
  void prior;

  return {
    headline_mode: 'rolling_28d',
    completed_month: {
      year: completed.year,
      month: completed.month,
      label: monthLabel(completed.year, completed.month),
      amount: curMonth.total,
      wow: moneyDeltaArrow(curMonth.total, prevMonth.total)
    },
    rolling_4wk: {
      amount: roll.sum,
      txn_count: roll.count,
      start: rollStart,
      end: today,
      wow: moneyDeltaArrow(roll.sum, priorRoll.sum)
    },
    survival_gp: survivalGp,
    survival_sales_derived: survivalSales,
    margin_pct: gpBundle.derived.margin_pct,
    sales_needed_label: gpBundle.derived.sales_needed_label,
    gp_tiers: {
      survival: survivalGp,
      stretch1: gpBundle.this_month.stretch1,
      stretch2: gpBundle.this_month.stretch2
    },
    bills_line: gpBundle.bills_line,
    survival,
    gap_vs_survival: roll.sum - survival,
    defcon_level: defcon.level,
    defcon_status: defcon.status,
    defcon_colour: defcon.colour,
    defcon_pips: defcon.pip_display,
    pct_of_survival: defcon.pct_of_survival,
    under_survival: roll.sum < survival,
    mtd: roll.sum,
    wow: moneyDeltaArrow(roll.sum, priorRoll.sum),
    source: 'booking_sheet_transactions non-JLR rolling 28d vs derived sales for Survival GP'
  };
}

async function sectionRevenueByLine(supabase) {
  const today = londonYmd();
  const rollStart = ymdAdd(today, -28);
  const priorRollStart = ymdAdd(today, -56);
  const cur = await txnSumNonJlr(supabase, rollStart, today);
  const prev = await txnSumNonJlr(supabase, priorRollStart, rollStart);

  const lines = CATEGORY_CANON.map(([order, label]) => {
    const hasCur = cur.byLabel.has(label);
    const hasPrev = prev.byLabel.has(label);
    const amount = hasCur ? (cur.byLabel.get(label) || 0) : 0;
    const prevAmt = hasPrev ? (prev.byLabel.get(label) || 0) : 0;
    const wow = (!hasCur && !hasPrev)
      ? { delta: null, arrow: '→', label: 'n/a' }
      : moneyDeltaArrow(amount, prevAmt);
    return {
      category_order: order,
      category_label: label,
      short_label: label.replace(/^\d+\.?\s*/, ''),
      amount,
      wow
    };
  });
  const total = lines.reduce((s, l) => s + (l.amount || 0), 0);
  const withDelta = lines.filter((l) => l.wow?.delta != null);
  const biggest_drop = [...withDelta].sort((a, b) => (a.wow.delta || 0) - (b.wow.delta || 0))[0] || null;
  const biggest_rise = [...withDelta].filter((l) => l.wow.delta > 0).sort((a, b) => (b.wow.delta || 0) - (a.wow.delta || 0))[0] || null;
  return {
    mode: 'rolling_28d',
    start: rollStart,
    end: today,
    label: 'Rolling 28d',
    lines,
    biggest_drop,
    biggest_rise,
    total,
    wow: moneyDeltaArrow(total, prev.sum),
    source: 'booking_sheet_transactions by category — rolling 28d vs prior 28d'
  };
}

async function sectionFunnel(supabase, propertyUrl, prior) {
  const { data } = await supabase
    .from('ga4_site_metrics_28d')
    .select('*')
    .eq('property_url', propertyUrl)
    .order('captured_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const sessions = num(data?.attributed_sessions_28d ?? data?.sessions_28d);
  const pageViews = num(data?.attributed_page_views_28d ?? data?.page_views_28d);
  const enquiries = num(data?.attributed_enquiry_events_28d ?? data?.enquiry_events_28d);
  const moneyEnquiries = num(data?.money_page_enquiry_events_28d);
  const moneyConv = sessions && moneyEnquiries != null
    ? (moneyEnquiries / sessions) * 100
    : null;
  const p = prior?.metrics?.funnel || {};
  return {
    sessions_28d: sessions,
    page_views_28d: pageViews,
    enquiries_28d: enquiries,
    money_page_enquiries_28d: moneyEnquiries,
    money_conversion_pct: moneyConv,
    note: 'Unassigned GA4 channel excluded (attributed_* preferred)',
    wow: {
      sessions: deltaArrow(sessions, p.sessions_28d),
      page_views: deltaArrow(pageViews, p.page_views_28d),
      enquiries: deltaArrow(enquiries, p.enquiries_28d),
      money_enquiries: deltaArrow(moneyEnquiries, p.money_page_enquiries_28d),
      money_conversion: deltaArrow(moneyConv, p.money_conversion_pct)
    }
  };
}

async function rankingRowsForDate(supabase, propertyUrl, auditDate) {
  if (!auditDate) return [];
  const { filterTrackedRows } = await import('../keyword-ranking/tracked-set-v3.js');
  const { data: rows, error } = await supabase
    .from('keyword_rankings')
    .select('keyword, best_rank_group, best_url, segment, page_type')
    .eq('property_url', propertyUrl)
    .eq('audit_date', auditDate)
    .limit(2000);
  if (error) throw new Error(error.message);
  return filterTrackedRows(rows || []);
}

async function latestRankingRows(supabase, propertyUrl) {
  const { data: latestRows } = await supabase
    .from('keyword_rankings')
    .select('audit_date')
    .eq('property_url', propertyUrl)
    .order('audit_date', { ascending: false })
    .limit(1);
  const auditDate = latestRows?.[0]?.audit_date || null;
  const rows = await rankingRowsForDate(supabase, propertyUrl, auditDate);
  return { auditDate, rows };
}

async function priorRankingAuditDate(supabase, propertyUrl, currentAuditDate) {
  if (!currentAuditDate) return null;
  const { data } = await supabase
    .from('keyword_rankings')
    .select('audit_date')
    .eq('property_url', propertyUrl)
    .lt('audit_date', currentAuditDate)
    .order('audit_date', { ascending: false })
    .limit(1);
  return data?.[0]?.audit_date || null;
}

function summariseRankingRows(rows) {
  const buckets = { b1: 0, b2_3: 0, b4_10: 0, b11_20: 0, b21: 0, unranked: 0 };
  let tracked = 0;
  let rankSum = 0;
  let rankN = 0;
  let moneySum = 0;
  let moneyN = 0;
  for (const r of rows) {
    tracked += 1;
    const p = num(r.best_rank_group);
    const seg = String(r.segment || r.page_type || '').toLowerCase();
    const isMoney = /commercial|landing|product|event|money/.test(seg);
    // Rankings tab: null/0 = not ranked; #1 is exactly 1 (not <=1).
    if (p == null || p <= 0) buckets.unranked += 1;
    else if (p === 1) buckets.b1 += 1;
    else if (p <= 3) buckets.b2_3 += 1;
    else if (p <= 10) buckets.b4_10 += 1;
    else if (p <= 20) buckets.b11_20 += 1;
    else buckets.b21 += 1;
    if (p != null && p > 0) {
      rankSum += p;
      rankN += 1;
      if (isMoney) {
        moneySum += p;
        moneyN += 1;
      }
    }
  }
  return {
    buckets,
    page1: buckets.b1 + buckets.b2_3 + buckets.b4_10,
    tracked,
    avg_position: rankN ? rankSum / rankN : null,
    money_avg_position: moneyN ? moneySum / moneyN : null
  };
}

async function sectionRankings(supabase, propertyUrl, prior) {
  const { auditDate, rows } = await latestRankingRows(supabase, propertyUrl);
  const cur = summariseRankingRows(rows);

  // Prefer prior keyword_rankings audit (real ranking history); fall back to sent CEO snapshot.
  const priorAuditDate = await priorRankingAuditDate(supabase, propertyUrl, auditDate);
  let priorSum = null;
  if (priorAuditDate) {
    priorSum = summariseRankingRows(await rankingRowsForDate(supabase, propertyUrl, priorAuditDate));
  } else {
    const priorRk = prior?.metrics?.rankings || {};
    if (prior?.send_status === 'sent' && priorRk.page1 != null) {
      priorSum = {
        buckets: priorRk.buckets || {},
        page1: priorRk.page1,
        tracked: priorRk.tracked,
        avg_position: priorRk.avg_position,
        money_avg_position: priorRk.money_avg_position
      };
    }
  }
  const priorReady = priorSum != null && priorSum.page1 != null;

  const { data: audit } = await supabase
    .from('audit_results')
    .select('gsc_clicks, gsc_avg_position, audit_date')
    .ilike('property_url', '%alanranger.com%')
    .order('audit_date', { ascending: false })
    .limit(1)
    .maybeSingle();

  const priorRkSnap = prior?.send_status === 'sent' ? (prior?.metrics?.rankings || {}) : {};
  let clickMovers = { climbers: [], droppers: [], window: null };
  try {
    clickMovers = await fetchClickMoversTop3(propertyUrl);
  } catch (e) {
    clickMovers = { climbers: [], droppers: [], error: e.message };
  }

  const bucketWow = (key) => weekSnapWow(
    cur.buckets[key],
    priorReady ? priorSum.buckets?.[key] : null
  );

  return {
    audit_date: auditDate,
    prior_audit_date: priorAuditDate,
    buckets: cur.buckets,
    page1: cur.page1,
    tracked: cur.tracked,
    avg_position: cur.avg_position,
    money_avg_position: cur.money_avg_position,
    site_clicks: num(audit?.gsc_clicks),
    site_avg_position: num(audit?.gsc_avg_position),
    movers: {
      status: clickMovers.climbers?.length || clickMovers.droppers?.length ? 'ready' : 'empty',
      climbers: clickMovers.climbers || [],
      droppers: clickMovers.droppers || [],
      window: clickMovers.window || null,
      source: clickMovers.source || null,
      error: clickMovers.error || null
    },
    buckets_pending: !priorReady,
    wow: {
      page1: weekSnapWow(cur.page1, priorReady ? priorSum.page1 : null),
      tracked: weekSnapWow(cur.tracked, priorReady ? priorSum.tracked : null),
      site_clicks: weekSnapWow(num(audit?.gsc_clicks), priorRkSnap.site_clicks ?? null),
      avg_position: weekSnapWow(cur.avg_position, priorReady ? priorSum.avg_position : null),
      money_avg_position: weekSnapWow(cur.money_avg_position, priorReady ? priorSum.money_avg_position : null),
      b1: bucketWow('b1'),
      b2_3: bucketWow('b2_3'),
      b4_10: bucketWow('b4_10'),
      b11_20: bucketWow('b11_20'),
      b21: bucketWow('b21')
    }
  };
}

async function sectionBacklinks(supabase, prior) {
  const { data: cache } = await supabase
    .from('dfs_backlink_summary_cache')
    .select('rank, backlinks, referring_domains, backlinks_spam_score, crawled_pages, updated_at')
    .eq('domain_host', 'alanranger.com')
    .maybeSingle();
  const { data: hist } = await supabase
    .from('domain_rank_history')
    .select('rank, referring_domains, backlinks, created_at')
    .eq('domain', 'alanranger.com')
    .order('created_at', { ascending: false })
    .limit(8);
  const weeklyPoints = (hist || []).length;
  // Last week = its live-only basis snapshot when one was stored (same source + tag); else its sent metrics.
  const basisPrior = await loadBasisSnapshot(supabase, DEFAULT_PROPERTY, prior?.week_start);
  const priorBl = basisPrior
    ? { ...(prior?.metrics?.backlinks || {}), ...basisPrior.figures, index_basis: { tag: basisPrior.basis_tag, last_full_at: basisPrior.ingest_run_at } }
    : (prior?.metrics?.backlinks || {});
  const priorSent = prior?.send_status === 'sent' || !!basisPrior;
  // Headline + DA-band Δ only vs a prior *sent* Monday snapshot
  const priorBlReady = priorSent
    && (priorBl.referring_domains != null || priorBl.backlinks != null || priorBl.rank != null);
  const priorBandsReady = priorSent
    && Array.isArray(priorBl.da_bands)
    && priorBl.da_bands.length > 0;

  // Same scan as Backlinks dashboard "Dofollow by ref. domain rank band" tile.
  const tiles = await aggregateDfsBacklinkTileStats(supabase, 'alanranger.com');
  const dfBands = tiles?.rankBandsDofollow || {};
  const nfBands = tiles?.rankBandsNofollow || {};
  const priorBands = priorBandsReady ? priorBl.da_bands : [];
  const da_bands = DA_BAND_ORDER.map(({ key, label }) => {
    const dofollow = Number(dfBands[key]) || 0;
    const nofollow = Number(nfBands[key]) || 0;
    const priorRow = priorBands.find((b) => b.key === key);
    return {
      key,
      label,
      dofollow,
      nofollow,
      wow_dofollow: weekSnapWow(dofollow, priorBandsReady ? priorRow?.dofollow : null),
      wow_nofollow: weekSnapWow(nofollow, priorBandsReady ? priorRow?.nofollow : null)
    };
  });

  // Tile scan is the same source as the DA-band table — use it for counts so
  // backlinks === dofollow + nofollow (+ unknown). Cache rank/spam stay for DFS summary.
  const blTotal = tiles?.totalBacklinks ?? null;
  const blDf = tiles?.dofollow ?? null;
  const blNf = tiles?.nofollow ?? null;
  const blUn = tiles?.unknown ?? null;
  const blRd = tiles?.referringDomains ?? num(cache?.referring_domains);
  const spam = num(cache?.backlinks_spam_score);
  const followPct = blDf != null && blTotal
    ? Math.round((blDf / Math.max(blTotal, 1)) * 100)
    : (tiles?.followRatio != null ? Math.round(Number(tiles.followRatio) * (Number(tiles.followRatio) <= 1 ? 100 : 1)) : null);

  const priorForLinks = priorBlReady ? priorBl : {};
  let linkSnap = { high_da_dofollow_keys: [], new_links: { status: 'from_next_monday', items: [] } };
  try {
    linkSnap = await loadHighDaDofollowSnapshot(supabase, priorForLinks);
  } catch (e) {
    linkSnap = {
      high_da_dofollow_keys: priorBl.high_da_dofollow_keys || [],
      new_links: { status: 'error', items: [], note: e.message }
    };
  }

  const { data: ingestState } = await supabase.from('dfs_backlink_ingest_state')
    .select('filters_version, last_ingest_action, last_full_at').eq('domain_host', 'alanranger.com').maybeSingle();
  const basis = backlinkBasis(ingestState);
  const comparable = priorBlReady
    ? backlinksComparable({ basis, referring_domains: blRd, backlinks: blTotal }, priorBl)
    : { ok: true };
  const out = {
    rank: num(cache?.rank),
    backlinks: blTotal,
    referring_domains: blRd,
    spam_score: spam,
    spam_label: (spam ?? 99) <= 30 ? 'low' : 'watch',
    crawled_pages: num(cache?.crawled_pages),
    dofollow: blDf,
    nofollow: blNf,
    unknown_follow: blUn,
    follow_ratio: tiles?.followRatio ?? null,
    follow_pct: followPct,
    // Cache headline kept for audit only (must not drive the Backlinks row).
    dfs_summary_backlinks_cache: num(cache?.backlinks),
    counts_reconcile:
      blTotal != null && blDf != null && blNf != null
        ? blTotal === blDf + blNf + (blUn || 0)
        : null,
    da_bands,
    da_bands_source: 'aggregateDfsBacklinkTileStats (same as Backlinks tile)',
    high_da_dofollow_keys: linkSnap.high_da_dofollow_keys,
    new_links: linkSnap.new_links,
    new_lost_domains: weeklyPoints >= 2
      ? { status: 'ready', note: 'diff last two weekly history points on next cadence' }
      : { status: 'from_next_monday', note: 'needs ≥2 weekly domain_rank_history points' },
    wow: {
      referring_domains: weekSnapWow(blRd, priorBlReady ? priorBl.referring_domains : null),
      backlinks: weekSnapWow(blTotal, priorBlReady ? priorBl.backlinks : null),
      rank: weekSnapWow(num(cache?.rank), priorBlReady ? priorBl.rank : null),
      spam_score: weekSnapWow(spam, priorBlReady ? priorBl.spam_score : null),
      dofollow: weekSnapWow(blDf, priorBlReady ? priorBl.dofollow : null),
      nofollow: weekSnapWow(blNf, priorBlReady ? priorBl.nofollow : null)
    },
    index_basis: basis,
    comparable,
    prior_basis: basisPrior ? { week_start: basisPrior.week_start, tag: basisPrior.basis_tag } : null,
    // Spam score + DFS domain rank come from the DataForSEO summary cache, fetched on its own date.
    summary_as_of: cache?.updated_at || null
  };
  if (!comparable.ok) withholdBacklinkDeltas(out, comparable.reason);
  return out;
}

/** Count deltas across a changed index are meaningless — show "—". Rank and spam come from the DFS summary. */
function withholdBacklinkDeltas(out, reason) {
  for (const k of ['referring_domains', 'backlinks', 'dofollow', 'nofollow']) out.wow[k] = withheldWow(reason);
  for (const b of out.da_bands) {
    b.wow_dofollow = withheldWow(reason);
    b.wow_nofollow = withheldWow(reason);
  }
}

function parseProfitGbp(text) {
  const s = String(text || '');
  const m = s.match(/£\s*([\d,]+)\s*\/\s*mo\s*profit/i)
    || s.match(/~?£\s*([\d,]+)\s*\/\s*mo\s*profit/i)
    || s.match(/profit\s+at[^£]*£\s*([\d,]+)/i);
  if (!m) return null;
  return Number(String(m[1]).replace(/,/g, ''));
}

async function sectionOptimisation(supabase, prior) {
  const { data: tasks } = await supabase
    .from('optimisation_tasks')
    .select('id, status, updated_at, created_at')
    .limit(2000);
  const byStatus = {};
  let shippedWeek = 0;
  const weekAgo = Date.now() - 7 * 86400000;
  for (const t of tasks || []) {
    const s = String(t.status || 'unknown').toLowerCase();
    byStatus[s] = (byStatus[s] || 0) + 1;
    if (s === 'done' || s === 'shipped' || s === 'complete') {
      const u = t.updated_at ? Date.parse(t.updated_at) : 0;
      if (u >= weekAgo) shippedWeek += 1;
    }
  }
  const { data: prios } = await supabase
    .from('revenue_funnel_priorities')
    .select('id, title, status, estimated_lift, sort_order, description')
    .not('status', 'in', '(done,cancelled)')
    .order('sort_order', { ascending: true })
    .limit(5);

  const top_actions = (prios || []).map((p) => {
    const profit = parseProfitGbp(p.estimated_lift);
    return {
      title: p.title,
      status: p.status,
      estimated_lift: p.estimated_lift,
      profit_gbp_mo: profit
    };
  });
  const stakeOpen = top_actions.reduce((s, a) => s + (a.profit_gbp_mo || 0), 0);

  const { data: llmRows } = await supabase
    .from('llm_visibility_snapshots')
    .select('id, run_at, meta')
    .order('run_at', { ascending: false })
    .limit(8);
  const llm = llmRows?.[0] || null;
  const previousLlm = previousWeekSnapshot(llmRows || [], llm);
  const answerBrief = briefAnswers(llm, previousLlm);
  const namedAnswers = answerBrief.note ? null : num(llm?.meta?.engines?.chat_gpt?.named);

  return {
    tasks_by_status: byStatus,
    shipped_this_week: shippedWeek,
    open_profit_gbp_mo: stakeOpen,
    top_actions,
    ai_summary_likelihood: null,
    named_in_ai_answers: namedAnswers,
    named_in_ai_answers_text: answerBrief.text,
    ai_summary: llm || null,
    wow: {
      shipped: deltaArrow(shippedWeek, prior?.metrics?.optimisation?.shipped_this_week),
      open_profit: deltaArrow(stakeOpen, prior?.metrics?.optimisation?.open_profit_gbp_mo),
      ai_likelihood: { delta: null, arrow: '→', label: 'n/a' },
      named_answers: answerBrief.note
        ? { delta: null, arrow: '→', label: answerBrief.note }
        : deltaArrow(namedAnswers, prior?.metrics?.optimisation?.named_in_ai_answers)
    }
  };
}

function buildNarrative(metrics) {
  const good = [];
  const bad = [];
  const wins = [];
  const worries = [];
  const rt = metrics.revenue_truth || {};
  const roll = rt.rolling_4wk || {};
  const acq = metrics.acquisition || {};
  const surf = metrics.surfaces || {};
  const lines = metrics.revenue_by_line?.lines || [];
  const topLine = [...lines].sort((a, b) => (b.amount || 0) - (a.amount || 0))[0];
  const biggestDrop = metrics.revenue_by_line?.biggest_drop
    || [...lines].filter((l) => l.wow?.delta != null).sort((a, b) => (a.wow.delta || 0) - (b.wow.delta || 0))[0];
  const biggestRise = metrics.revenue_by_line?.biggest_rise || null;

  if (acq.google_organic?.wow?.pct != null && acq.google_organic.wow.pct > 0) {
    good.push(`Organic ${acq.google_organic.wow.label.replace(/^▲\s*/, '+')}`);
    wins.push(`Organic traffic ${acq.google_organic.wow.label}`);
  }
  if (metrics.chips?.brand?.wow?.delta > 0) {
    good.push(`Brand demand ${metrics.chips.brand.wow.label}`);
    wins.push(`Brand demand ${metrics.chips.brand.wow.label}`);
  }
  if (metrics.backlinks?.wow?.referring_domains?.delta > 0) {
    wins.push(`Referring domains ${metrics.backlinks.wow.referring_domains.label}`);
  }
  if (biggestRise?.wow?.delta > 0) {
    good.push(`${biggestRise.short_label || biggestRise.category_label.replace(/^\d+\.?\s*/, '')} ${biggestRise.wow.label}`);
    wins.push(`${biggestRise.short_label || biggestRise.category_label.replace(/^\d+\.?\s*/, '')} ${biggestRise.wow.label}`);
  } else if (topLine?.wow?.delta > 0) {
    good.push(`${topLine.category_label.replace(/^\d+\.?\s*/, '')} ${topLine.wow.label}`);
    wins.push(`${topLine.category_label.replace(/^\d+\.?\s*/, '')} ${topLine.wow.label}`);
  }

  if (roll.amount != null && roll.amount < rt.survival) {
    bad.push(`${fmtGbp(Math.abs(rt.gap_vs_survival || 0))} under survival`);
    worries.push(`Revenue 28d ${roll.wow?.label || ''}`.trim());
  }
  if (biggestDrop?.wow?.delta < 0) {
    worries.push(`${biggestDrop.short_label || biggestDrop.category_label.replace(/^\d+\.?\s*/, '')} ${biggestDrop.wow.label}`);
  }
  if (acq.direct?.wow?.pct != null && acq.direct.wow.pct < 0) {
    worries.push(`Direct traffic ${acq.direct.wow.label}`);
  }
  const aio = surf.ai_overview?.pct;
  const paa = surf.paa?.pct;
  if (aio != null && aio < 10) {
    bad.push(`0 answer surfaces (AIO ${aio}%, PAA ${paa ?? 0}%)`);
    worries.push('0 answer-surface presence');
  }
  if ((metrics.optimisation?.shipped_this_week || 0) === 0) {
    bad.push('0 tasks shipped');
  }

  const orgPct = acq.google_organic?.wow?.pct;
  const week_verdict = orgPct != null && orgPct > 0 && (roll.amount || 0) < (rt.survival || 0)
    ? 'organic demand and brand are climbing, but revenue fell and you\'re still invisible on answer surfaces — the growth isn\'t converting to sales.'
    : (roll.amount || 0) < (rt.survival || 0)
      ? 'revenue is under the survival line — focus on converting demand you already have.'
      : 'trading above survival — keep pressure on answer-surface visibility.';

  const brandWow = metrics.chips?.brand?.wow;
  const surfWow = metrics.chips?.surface_vis?.wow;
  const surfStale = !!metrics.chips?.surface_vis?.stale || !!surfWow?.stale;
  const websiteVerdict = (orgPct != null && orgPct > 5 && (acq.direct?.wow?.pct || 0) < -5)
    ? {
      word: 'MIXED',
      color: '#b25e09',
      bar: '#f59e0b',
      line: `Traffic up, health holding. Organic <b style="color:#067647;">${acq.google_organic?.wow?.label || ''}</b>${brandWow?.delta > 0 ? `, brand demand <b style="color:#067647;">${brandWow.label}</b>` : ''}${(!surfStale && surfWow?.delta != null && surfWow.delta < 0) ? `, but surface visibility <b style="color:#b42318;">${surfWow.label}</b>` : ''} and direct <b style="color:#b42318;">${acq.direct?.wow?.label || ''}</b>.`
    }
    : {
      word: 'STEADY',
      color: '#067647',
      bar: '#067647',
      line: `Attributed visits ${fmtNum(acq.attributed_visits)}. Organic <b style="color:${orgPct != null && orgPct < 0 ? '#b42318' : (orgPct != null && orgPct > 0 ? '#067647' : '#667085')};">${acq.google_organic?.wow?.label || '→'}</b>.`
    };

  const one21 = lines.find((l) => /1-2-1/i.test(l.category_label));
  const moneyWord = (roll.amount || 0) >= (rt.survival || DEFAULT_TIER_BANDS.survival) ? 'HEALTHY' : 'DECLINE';
  const underGap = Math.abs(rt.gap_vs_survival || 0);
  const underBit = (roll.amount || 0) < (rt.survival || DEFAULT_TIER_BANDS.survival)
    ? `, <b style="color:#b42318;">${fmtGbp(underGap)} under survival</b>`
    : `, <b style="color:#067647;">above survival</b>`;
  const trendBit = roll.wow?.label
    ? `. ${roll.wow.delta < 0 ? 'Down' : (roll.wow.delta > 0 ? 'Up' : 'Flat')} <b style="color:${roll.wow.delta < 0 ? '#b42318' : '#067647'};">${roll.wow.label}</b> vs prior 28d`
    : '';
  const dropBit = biggestDrop?.wow?.delta < 0
    ? ` — ${biggestDrop.short_label || biggestDrop.category_label.replace(/^\d+\.?\s*/, '')} <b style="color:#b42318;">${biggestDrop.wow.label}</b>`
    : '';
  const riseBit = biggestRise?.wow?.delta > 0
    ? ` Only ${biggestRise.short_label || biggestRise.category_label.replace(/^\d+\.?\s*/, '')} grew <b style="color:#067647;">${biggestRise.wow.label}</b>.`
    : (one21?.wow?.delta > 0 ? ` Only 1-2-1 grew <b style="color:#067647;">${one21.wow.label}</b>.` : '');
  const moneyVerdict = {
    word: moneyWord,
    color: moneyWord === 'HEALTHY' ? '#067647' : '#b42318',
    bar: moneyWord === 'HEALTHY' ? '#067647' : '#b42318',
    line: `${fmtGbp(roll.amount)} (28d)${underBit}${trendBit}${dropBit}.${riseBit}`
  };

  const llm = metrics.llm || {};
  const aiWord = (aio != null && aio >= 10) || (llm.prompts_named || 0) >= 5 ? 'PRESENT' : 'LOCKED OUT';
  const aiVerdict = {
    word: aiWord,
    color: aiWord === 'PRESENT' ? '#067647' : '#b42318',
    bar: aiWord === 'PRESENT' ? '#067647' : '#b42318',
    line: `AI Overview <b style="color:#b42318;">${aio ?? '—'}%</b>, People-Also-Ask <b style="color:#b42318;">${paa ?? 0}%</b>, named <b style="color:#b42318;">${llm.prompts_named ?? '—'}/${llm.prompts_total ?? 15}</b>.${acq.ai_assistant?.wow?.pct > 0 ? ` But AI-assistant visits growing <b style="color:#067647;">${acq.ai_assistant.wow.label}</b>.` : ''}`
  };

  const aca = metrics.academy || {};
  let academyVerdict = {
    word: 'N/A',
    color: '#98a2b3',
    bar: '#98a2b3',
    line: 'Academy metrics unavailable this week.'
  };
  if (aca.available) {
    const started = Number(aca.trials_started_7d || 0);
    const lost = Number(aca.lost_7d || 0);
    const converted = Number(aca.converted_7d || 0);
    const active = Number(aca.active_users_7d || 0);
    const word = converted > 0 || (started > 0 && lost <= started)
      ? 'ACTIVE'
      : (lost > started ? 'LEAKY' : 'QUIET');
    academyVerdict = {
      word,
      color: word === 'LEAKY' ? '#b42318' : (word === 'ACTIVE' ? '#067647' : '#b25e09'),
      bar: word === 'LEAKY' ? '#b42318' : (word === 'ACTIVE' ? '#067647' : '#f59e0b'),
      line: `${started} new trials · ${converted} converted · ${lost} ended without converting · ${active} active users (7d). ${aca.current_trials || 0} trials · ${aca.paid_total ?? ((Number(aca.annual_paid) || 0) + (Number(aca.monthly_paid) || 0))} Paid Academy members (${aca.annual_paid ?? aca.current_annual ?? 0} annual · ${aca.monthly_paid ?? 0} monthly).`
    };
    if (converted > 0) wins.push(`${converted} Academy trial→paid conversion(s)`);
    if (lost > started && started >= 0) worries.push(`Academy lost ${lost} trials (started ${started})`);
  }

  return {
    good_points: good.slice(0, 4),
    bad_points: bad.slice(0, 4),
    wins: wins.slice(0, 4),
    worries: worries.slice(0, 4),
    week_verdict,
    domain_cards: { website: websiteVerdict, money: moneyVerdict, ai: aiVerdict, academy: academyVerdict }
  };
}

function appBase() {
  return (
    process.env.CEO_WEEKLY_BASE_URL
    || (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`)
    || (process.env.VERCEL_URL && `https://${process.env.VERCEL_URL}`)
    || 'https://ai-geo-audit.vercel.app'
  ).replace(/\/$/, '');
}

/** Same Current Month Pulse tile as Revenue Truth (non-JLR worst-case projected). */
async function fetchCurrentMonthPulse() {
  const res = await fetch(`${appBase()}/api/aigeo/revenue-truth-summary?includeJlr=false`, {
    headers: { Accept: 'application/json' }
  });
  if (!res.ok) throw new Error(`revenue_truth_summary_${res.status}`);
  const json = await res.json();
  const pulse = json?.currentMonthPulse || json?.current_month_pulse || null;
  if (!pulse) return null;
  const defcon = pulse.defcon || {};
  return {
    month_label: pulse.month_label || null,
    days_remaining: pulse.days_remaining ?? null,
    days_elapsed: pulse.days_elapsed ?? null,
    booked_so_far: pulse.booked_nonjlr_so_far ?? null,
    projected_month_end: defcon.projected_month_end ?? pulse.projections?.worst_case_month_end ?? null,
    survival: defcon.survival_line ?? DEFAULT_TIER_BANDS.survival,
    miss_vs_survival: defcon.miss_vs_survival_gbp
      ?? (defcon.projected_month_end != null
        ? Math.round((DEFAULT_TIER_BANDS.survival - Number(defcon.projected_month_end)) * 100) / 100
        : null),
    pct_of_survival: defcon.pct_of_survival ?? null,
    defcon_level: defcon.level ?? null,
    defcon_status: defcon.status ?? null,
    source: 'revenue-truth-summary currentMonthPulse (same as dashboard tile)'
  };
}

/** Backlinks + SEO health vs last week's sent snapshot (with comparability), for the gate and previews. */
export async function weekOnWeekBlocks(supabase, weekStart) {
  const prior = await loadPriorSnapshot(supabase, weekStart);
  const backlinks = await sectionBacklinks(supabase, prior);
  let seo_health = null;
  try { seo_health = await sectionSeoHealth(supabase, prior); } catch (e) { seo_health = { error: e.message }; }
  return { backlinks, seo_health, prior_week_start: prior?.week_start || null };
}

export async function buildCeoWeeklyMetrics(supabase, opts = {}) {
  const propertyUrl = opts.propertyUrl || DEFAULT_PROPERTY;
  const weekStart = opts.weekStart;
  const prior = await loadPriorSnapshot(supabase, weekStart);

  const revenue_truth = await sectionRevenueTruth(supabase, prior);
  const revenue_by_line = await sectionRevenueByLine(supabase);
  const funnel = await sectionFunnel(supabase, propertyUrl, prior);
  const rankings = await sectionRankings(supabase, propertyUrl, prior);
  const backlinks = await sectionBacklinks(supabase, prior);
  const optimisation = await sectionOptimisation(supabase, prior);
  let seo_health = null;
  try { seo_health = await sectionSeoHealth(supabase, prior); } catch (e) { seo_health = { error: e.message }; }

  let acquisition = null;
  let auditTabs = null;
  let llm = null;
  let current_month_pulse = null;
  try { acquisition = await fetchAcquisitionMetrics(); } catch (e) { acquisition = { error: e.message }; }
  try { auditTabs = await fetchAuditTabMetrics(supabase, propertyUrl); } catch (e) { auditTabs = { error: e.message }; }
  try { llm = await fetchLlmMetrics(propertyUrl); } catch (e) { llm = { error: e.message }; }
  try { current_month_pulse = await fetchCurrentMonthPulse(); } catch (e) { current_month_pulse = { error: e.message }; }

  let academy = null;
  try { academy = await buildAcademyWeeklyMetrics(); } catch (e) { academy = { available: false, error: e.message }; }

  let section_g = null;
  try { section_g = await buildSectionG(supabase, { propertyUrl, asOf: opts.asOf || new Date() }); } catch (e) { section_g = { error: e.message }; }

  let strategy = null;
  try { strategy = await buildStrategyBrief(supabase, propertyUrl); } catch (e) { strategy = { error: e.message }; }
  const ops_reminders = await loadBriefReminders(supabase, weekStart);

  const asOfDate = opts.asOf ? new Date(opts.asOf) : new Date();
  const metrics = {
    week_start: weekStart,
    generated_at: asOfDate.toISOString(),
    prior_week_start: prior?.week_start || addDaysYmd(weekStart, -7),
    has_prior_snapshot: !!prior,
    property_url: propertyUrl,
    revenue_truth,
    revenue_by_line,
    current_month_pulse,
    funnel,
    rankings,
    backlinks,
    seo_health,
    optimisation,
    acquisition,
    academy,
    section_g,
    strategy,
    ops_reminders,
    chips: auditTabs?.chips || null,
    authority: auditTabs?.authority || null,
    money_pages: auditTabs?.money_pages || null,
    surfaces: auditTabs?.surfaces || null,
    ai_summary_score: auditTabs?.ai_summary_score ?? null,
    llm,
    definitions: {
      money_pages: 'pages_master / moneyRoleForUrl: headline = money_role commercial',
      revenue_lines: 'booking_sheet_transactions non-JLR — rolling 28d vs prior 28d',
      rankings: 'LOCKED keyword_rankings (filterTrackedRows) latest vs prior audit_date for bucket/avg Δ',
      acquisition: 'GET /api/aigeo/acquisition-channels',
      surfaces: 'LOCKED money-class won÷served (surfaceOutcomes) + commercial-pool demand % (national ≥50 · local/regional ≥10; same as Ranking tiles / ToP v4)',
      survival: 'Targets panel: this month\'s seasonal survival GP (annual survival × Booking Sheet weighting); sales line = that GP ÷ target-mix margin (category mix × category GP rates)',
      section_g: 'Profit levers scorecard — calendar MTD/prev/prev-2 live from booking_sheet_* (+ workshops when imported)',
      strategy: 'Strategy Scorecard + ACTION NEEDED from buildStrategySummary (GP/plans/beginners/returning + overdue quarter actions)',
      unassigned: 'dropped — attributed visits + bot footer',
      backlinks_da_delta: 'vs prior Monday ceo_weekly_report_snapshots.metrics.backlinks.da_bands',
      new_dofollow_da50: 'diff high_da_dofollow_keys vs prior snapshot — from next Monday until ≥2',
      click_movers: 'get-gsc-csv40d-click-movers (csv40d pair or latest dated gsc_page_metrics_28d runs)',
      seo_health: 'evaluation_cache + rules weighted score (hygiene); deep extractability deferred',
      academy: 'Academy Supabase: trials/paid + 7d engagement vs prior 7d'
    }
  };
  metrics.narrative = buildNarrative(metrics);
  try {
    await attachRedesign(supabase, metrics, { propertyUrl, weekStart, asOf: opts.asOf || null });
  } catch (e) {
    metrics.front = { error: e.message };
  }
  return metrics;
}
