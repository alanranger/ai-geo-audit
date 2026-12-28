/**
 * Tab-sourced metrics for Monday CEO email (Acquisition, Surfaces, Money pages, Authority, LLM).
 */
import { computeSurfaceOutcomesRollup } from '../audit/surfaceOutcomes.js';
import { DEFAULT_PROPERTY, deltaArrow, fmtNum } from './shared.js';
import {
  GEO_METHOD_BREAK_NOTE,
  GOTO_RESOLVE_METHOD_NOTE,
  qualifyGotoResolveDelta,
  summarizeSerpCaptureCoverage,
} from '../keyword-ranking/dfs-serp-quality.js';
import { summarizeConfirmationCoverage } from '../keyword-ranking/rank-confirmation.js';
import { qualifyHistoricalScoreDelta } from '../audit/heroScoreComparability.js';
import { filterTrackedRows, lockedTrackedCount } from '../keyword-ranking/tracked-set-v3.js';
import { computeCommercialPoolDemandBands } from '../keyword-ranking/commercial-pool-demand.js';
import { dialScore, likeForLikeOf, withLikeForLike } from './dial-like-for-like.js';
import { briefAnswers, previousWeekSnapshot } from '../llm-visibility/run-plan.js';

function appBase() {
  return (
    process.env.CEO_WEEKLY_BASE_URL
    || (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`)
    || (process.env.VERCEL_URL && `https://${process.env.VERCEL_URL}`)
    || 'https://ai-geo-audit.vercel.app'
  ).replace(/\/$/, '');
}

function num(v) {
  // Number(null) === 0 in JS — treat null/undefined/'' as missing
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function pctDelta(curr, prev) {
  if (curr == null || prev == null || !Number.isFinite(Number(prev)) || Number(prev) === 0) {
    return { delta: null, arrow: '→', label: 'n/a', pct: null };
  }
  const pct = ((Number(curr) - Number(prev)) / Math.abs(Number(prev))) * 100;
  const arrow = pct > 0.05 ? '▲' : pct < -0.05 ? '▼' : '→';
  const abs = Math.abs(pct);
  // Match dashboard / mock: one decimal (e.g. ▲ 24.8%)
  const label = `${arrow} ${abs.toFixed(1)}%`;
  return { delta: pct, arrow, label, pct };
}

function tileByLabel(tiles, label) {
  return (tiles || []).find((t) => String(t.label || '').toLowerCase() === label.toLowerCase()) || null;
}

function lastNonNullScore(history, field) {
  for (const row of history || []) {
    const v = num(row?.[field]);
    if (v != null) return { value: v, audit_date: row.audit_date || null };
  }
  return { value: null, audit_date: null };
}

function chipFromHistory(history, field, weekAgoDate) {
  const curRow = history?.[0] || {};
  const curVal = num(curRow?.[field]);
  const stale = curVal == null;
  const display = stale ? lastNonNullScore(history, field) : { value: curVal, audit_date: curRow.audit_date || null };
  const prevRow = (history || []).find((r) => weekAgoDate && r.audit_date <= weekAgoDate) || history?.[1] || {};
  const prevVal = num(prevRow?.[field]);
  const vsDate = prevRow.audit_date || null;
  const curDate = display.audit_date || curRow.audit_date || null;
  // Surface/Top: date-only qualify (methods not on audit_results). Brand skips geo.
  const isSurfTop = field === 'surface_visibility_score' || field === 'top_of_page_score';
  const geoQ = isSurfTop
    ? qualifyHistoricalScoreDelta(vsDate, {
      currentDate: curDate,
      metric: field === 'top_of_page_score' ? 'top' : 'surface',
    })
    : { withhold: false };
  const geoBreak = !!geoQ.withhold;
  // Only ▲/▼ when BOTH current (non-stale) and prior are non-null and comparable
  let wow = (!stale && display.value != null && prevVal != null && !geoBreak)
    ? deltaArrow(display.value, prevVal)
    : { delta: null, arrow: '→', label: 'n/a', stale: true };
  if (geoBreak) {
    wow = { delta: null, arrow: '→', label: 'n/c', stale: false, withheld: true, note: geoQ.note || GEO_METHOD_BREAK_NOTE };
  }
  return {
    value: display.value,
    wow,
    stale,
    audit_date: display.audit_date,
    vs_audit_date: vsDate,
    withheld: !!geoBreak,
  };
}

function shortTitle(title, path) {
  const p = String(path || '').replace(/^\//, '');
  if (/free-online-photography-course/i.test(p)) return 'Free course';
  if (/photography-workshops/i.test(p)) return 'Workshops';
  if (/hire-a-professional-photographer/i.test(p)) return 'Hire a photographer';
  const t = String(title || '').replace(/&amp;/g, '&').replace(/&mdash;/g, '—').trim();
  if (t) {
    const cut = t.split(/[-—|]/)[0].trim();
    if (cut.length > 3 && cut.length < 42) return cut;
  }
  return p.replace(/-/g, ' ').slice(0, 36) || 'page';
}

export async function fetchAcquisitionMetrics() {
  const res = await fetch(`${appBase()}/api/aigeo/acquisition-channels?days=28`, {
    headers: { Accept: 'application/json' }
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`acquisition_channels_${res.status}`);
  const sections = json.sections || [];
  const visitsSec = sections.find((s) => s.key === 'ga4_visits') || {};
  const realSec = sections.find((s) => s.key === 'ga4_real_visits') || {};
  const gscSec = sections.find((s) => s.key === 'gsc') || {};
  const tiles = visitsSec.tiles || [];
  const pick = (label) => {
    const t = tileByLabel(tiles, label);
    if (!t) return { value: null, wow: { label: 'n/a', delta: null } };
    return { value: num(t.value), wow: pctDelta(t.value, t.prev), prev: num(t.prev) };
  };
  const totalTile = tileByLabel(realSec.tiles || [], 'Total visits')
    || { value: json.ga4?.attributed_sessions, prev: null };
  const organic = pick('Google organic');
  const direct = pick('Direct');
  const ai = pick('AI Assistant');
  const social = pick('Organic Social');
  const gscTiles = gscSec.tiles || [];
  const clicks = tileByLabel(gscTiles, 'Clicks');
  const impr = tileByLabel(gscTiles, 'Impressions');
  const ctr = tileByLabel(gscTiles, 'CTR');
  const attributed = num(json.ga4?.attributed_sessions) ?? num(totalTile.value);
  const unattributed = num(json.ga4?.unattributed_sessions);
  const attributedPct = num(json.ga4?.attributed_pct);
  const excludedPct = attributedPct != null ? Math.round(100 - attributedPct) : null;
  return {
    attributed_visits: attributed,
    attributed_wow: pctDelta(totalTile.value, totalTile.prev),
    google_organic: organic,
    direct,
    ai_assistant: ai,
    organic_social: social,
    gsc_clicks: { value: num(clicks?.value), wow: pctDelta(clicks?.value, clicks?.prev) },
    gsc_impressions: { value: num(impr?.value), wow: pctDelta(impr?.value, impr?.prev) },
    gsc_ctr: {
      value: ctr?.value != null ? Number(ctr.value) * (Number(ctr.value) <= 1 ? 100 : 1) : null,
      wow: pctDelta(ctr?.value, ctr?.prev)
    },
    bot_footer: unattributed != null && excludedPct != null
      ? `${fmtNum(unattributed)} automated sessions (${excludedPct}%) excluded as bots.`
      : null,
    source: 'GET /api/aigeo/acquisition-channels?days=28'
  };
}

export async function fetchAuditTabMetrics(supabase, propertyUrl = DEFAULT_PROPERTY) {
  // WoW chips = latest COMPLETE audit vs ~7 days prior (skip ranking_incomplete days)
  const { data: history } = await supabase
    .from('audit_results')
    .select('audit_date, surface_visibility_score, top_of_page_score, brand_score, ai_summary_score, money_pages_behaviour_score, authority_score, authority_behaviour_score, authority_ranking_score, authority_backlink_score, authority_review_score, ranking_incomplete, ranking_quality, ranking_quality_detail')
    .ilike('property_url', '%alanranger.com%')
    .order('audit_date', { ascending: false })
    .limit(21);
  const latestAny = history?.[0] || {};
  const completeHistory = (history || []).filter((r) => r.ranking_incomplete !== true);
  const cur = completeHistory[0] || {};
  const weekAgo = cur.audit_date
    ? new Date(Date.parse(`${cur.audit_date}T12:00:00Z`) - 7 * 86400000).toISOString().slice(0, 10)
    : null;
  const prev = completeHistory.find((r) => weekAgo && r.audit_date <= weekAgo) || completeHistory[1] || {};
  const rankingFallback = (latestAny.ranking_incomplete === true && cur.audit_date)
    ? {
        banner: (() => {
          const d = latestAny.ranking_quality_detail || {};
          const why = d.reason
            || (d.pack_mismatches
              ? `${d.pack_mismatches} pack mismatches`
              : `${d.null_stack ?? '?'} of ${d.n ?? '?'} missing`);
          return `Using ${cur.audit_date} — ${latestAny.audit_date} failed Ranking acceptance (${why})`;
        })(),
        incomplete_date: latestAny.audit_date,
        complete_date: cur.audit_date,
      }
    : null;

  const res = await fetch(
    `${appBase()}/api/supabase/get-latest-audit?propertyUrl=${encodeURIComponent(propertyUrl)}&preferRecent=true&requireGsc=true`,
    { headers: { Accept: 'application/json' } }
  );
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`get_latest_audit_${res.status}`);
  const d = json.data || json;
  const scores = d.scores || {};
  const components = scores.authorityComponents || {
    behaviour: cur.authority_behaviour_score,
    ranking: cur.authority_ranking_score,
    backlinks: cur.authority_backlink_score,
    reviews: cur.authority_review_score
  };
  const moneyRows = scores.moneyPagesMetrics?.rows || [];
  const behaviour = scores.moneyPagesMetrics?.behaviour || {};
  const upsidePages = moneyRows
    .map((r) => {
      const ctr = num(r.ctr) || 0;
      const impr = num(r.impressions) || 0;
      const upside = Math.round(impr * Math.max(0, 0.025 - ctr));
      const path = String(r.url || '').replace(/^https?:\/\/[^/]+/i, '');
      return {
        path,
        title: shortTitle(r.title, path),
        category: r.category,
        upside,
        ctr,
        impressions: impr
      };
    })
    .sort((a, b) => b.upside - a.upside)
    .slice(0, 3);
  const opp = scores.moneyPagesMetrics?.summaryByCategory || {};
  // LOCKED-v12 only — same membership as Ranking / Site AI Health / cron.
  const rankingRowsRaw = d.rankingAiData?.combinedRows || [];
  const rankingRows = filterTrackedRows(rankingRowsRaw);
  const trackedN = rankingRows.length || lockedTrackedCount();
  const surf = computeSurfaceOutcomesRollup(rankingRows);
  const demandBands = computeCommercialPoolDemandBands(rankingRows);
  const byKey = Object.fromEntries((surf.rows || []).map((r) => [r.key, r]));
  const surfacePct = (rows, key) => {
    const rollup = computeSurfaceOutcomesRollup(rows);
    const r = (rollup.rows || []).find((x) => x.key === key);
    return r?.overall?.pct ?? null;
  };

  let priorRankingRows = [];
  const prevAudit = prev.audit_date;
  if (prevAudit && supabase) {
    const { data: priorKr } = await supabase
      .from('keyword_rankings')
      .select('ai_engines, serp_features, serp_surface_stack')
      .eq('property_url', propertyUrl)
      .eq('audit_date', prevAudit);
    priorRankingRows = filterTrackedRows(priorKr || []);
  }
  const priorSurf = priorRankingRows.length ? computeSurfaceOutcomesRollup(priorRankingRows) : null;
  const priorByKey = priorSurf ? Object.fromEntries((priorSurf.rows || []).map((r) => [r.key, r])) : {};

  const surfaceWow = (key) => {
    const curPct = surfacePct(rankingRows, key);
    const prevPct = priorByKey[key]?.overall?.pct ?? null;
    const gotoQ = qualifyGotoResolveDelta(prevAudit, cur.audit_date);
    if (gotoQ.withhold) {
      return { delta: null, arrow: '→', label: 'n/c', withheld: true, note: GOTO_RESOLVE_METHOD_NOTE };
    }
    return pctDelta(curPct, prevPct);
  };

  const surface = (key) => {
    const r = byKey[key];
    if (!r) return { pct: null, owned: null, served: null, label: key, wow: surfaceWow(key) };
    return {
      key,
      label: r.label,
      pct: r.overall?.pct ?? null,
      owned: r.overall?.owned ?? null,
      served: r.overall?.served ?? null,
      wow: surfaceWow(key),
    };
  };

  const brandCur = num(cur.brand_score) ?? num(scores.brandOverlay?.score ?? scores.brandOverlay);
  const brandPrev = num(prev.brand_score);
  const authFromHist = chipFromHistory(completeHistory.length ? completeHistory : history, 'authority_score', weekAgo);
  const authScore = num(scores.authority?.score ?? scores.authority) ?? authFromHist.value;

  const confirmCov = summarizeConfirmationCoverage(rankingRows);
  const captureCov = summarizeSerpCaptureCoverage(rankingRows);
  const rankingProvisional = !!(captureCov.provisional || confirmCov.pending_or_unknown > 0);
  const dialLfl = likeForLikeOf(cur);
  const surfaceChip = withLikeForLike(chipFromHistory(completeHistory.length ? completeHistory : history, 'surface_visibility_score', weekAgo), dialLfl, 'surface_visibility_score');
  const topChip = withLikeForLike(chipFromHistory(completeHistory.length ? completeHistory : history, 'top_of_page_score', weekAgo), dialLfl, 'top_of_page_score');
  if (rankingProvisional) {
    surfaceChip.provisional = true;
    topChip.provisional = true;
    surfaceChip.confirmation = confirmCov;
    topChip.confirmation = confirmCov;
    if (!surfaceChip.withheld && surfaceChip.wow && !surfaceChip.wow.withheld) {
      surfaceChip.wow = { ...surfaceChip.wow, qualify: true, label: `${surfaceChip.wow.label || 'n/a'} · provisional` };
    }
    if (!topChip.withheld && topChip.wow && !topChip.wow.withheld) {
      topChip.wow = { ...topChip.wow, qualify: true, label: `${topChip.wow.label || 'n/a'} · provisional` };
    }
  }

  return {
    chips: {
      surface_vis: surfaceChip,
      top_of_page: topChip,
      brand: {
        value: brandCur,
        wow: (brandCur != null && brandPrev != null)
          ? deltaArrow(brandCur, brandPrev)
          : { delta: null, arrow: '→', label: 'n/a', stale: brandCur == null },
        stale: brandCur == null,
        vs_audit_date: prev.audit_date || null
      }
    },
    authority: {
      score: authScore,
      wow: authFromHist.wow,
      stale: authFromHist.stale,
      audit_date: authFromHist.audit_date,
      vs_audit_date: authFromHist.vs_audit_date,
      behaviour: num(components.behaviour),
      ranking: num(components.ranking),
      backlinks: num(components.backlinks),
      reviews: num(components.reviews)
    },
    money_pages: {
      behaviour_score: num(behaviour.score) ?? num(cur.money_pages_behaviour_score),
      site_ctr_pct: behaviour.siteCtr != null ? Number(behaviour.siteCtr) * 100 : null,
      top10_ctr_pct: behaviour.top10Ctr != null ? Number(behaviour.top10Ctr) * 100 : null,
      high_opportunity: opp.HIGH_OPPORTUNITY?.count ?? null,
      visibility_fix: opp.VISIBILITY_FIX?.count ?? null,
      top_upside: upsidePages
    },
    surfaces: {
      map_pack: surface('map_pack'),
      organic_top10: surface('organic_top10'),
      knowledge_panel: surface('knowledge_panel'),
      ai_overview: surface('ai_answer'),
      paa: surface('paa'),
      featured_snippet: surface('answer_boxes'),
      tracked_keywords: trackedN,
      demand: {
        rank1: demandBands.rank1,
        top10: demandBands.top10,
        strike: demandBands.strike,
      },
      surface_score: dialScore(surfaceChip, cur, 'surface_visibility_score'),
      top_of_page_score: dialScore(topChip, cur, 'top_of_page_score'),
      headline: 'You own classic surfaces, absent from answer surfaces.',
      measure_note:
        `LOCKED money-page set (${trackedN} keywords). Surface bars = won÷served on money-class SERPs. `
        + 'Rank demand = share of commercial-pool search volume (national ≥50 · local/regional ≥10; brand/edu out). '
        + 'Same rules as Ranking tiles / Site AI Health (ToP schema v4).',
    },
    ai_summary_score: num(cur.ai_summary_score),
    audit_date: cur.audit_date || null,
    ranking_fallback: rankingFallback,
    source: 'get-latest-audit + LOCKED filter + surfaceOutcomes + commercial-pool demand'
  };
}

export async function fetchLlmMetrics(propertyUrl = DEFAULT_PROPERTY) {
  const res = await fetch(
    `${appBase()}/api/aigeo/llm-visibility?propertyUrl=${encodeURIComponent(propertyUrl)}`,
    { headers: { Accept: 'application/json' } }
  );
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`llm_visibility_${res.status}`);
  const summary = json.summary || json.data?.summary || {};
  const history = (Array.isArray(json.history) ? json.history : []).map((h) => ({
    id: h.id,
    run_at: h.run_at,
    meta: { prompt_bank_version: h.prompt_bank_version, engines: h.engines }
  }));
  const latest = json.latest ? { id: json.latest.id, run_at: json.latest.run_at, meta: json.latest.meta } : history[0] || null;
  const previous = previousWeekSnapshot(history, latest);
  const brief = briefAnswers(latest, previous);
  return {
    prompts_named: num(summary.prompts_named),
    prompts_total: num(summary.prompts_total),
    score_line: brief.score_line,
    mentions: num(summary.mentions),
    text: brief.text,
    note: brief.note,
    engines: latest?.meta?.engines || {},
    engines_prev: previous?.meta?.engines || {},
    source: 'GET /api/aigeo/llm-visibility'
  };
}
